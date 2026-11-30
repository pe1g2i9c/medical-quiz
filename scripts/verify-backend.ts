// バックエンド(AppSync / S3 / Cognito)の認可検証スクリプト。実行: npm run verify:backend
//
// 前提: `npx ampx sandbox --once` で amplify_outputs.json が生成済みであること。
// 動作: 一時テストユーザー A・B を AWS CLI で作成し、本物の sandbox に対して認可を検証し、
//       最後にテストデータとテストユーザーを必ず削除する(finally)。
// パスワードは crypto.randomBytes で生成し、表示しない。結果は PASS / FAIL の行で出力する。
// 注意: この環境のレビュー工程では実行しない(型検査のみ)。実行は deploy-verify 工程で行う。
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Amplify } from 'aws-amplify';
import { fetchAuthSession, getCurrentUser, signIn, signOut } from 'aws-amplify/auth';
import { generateClient } from 'aws-amplify/data';
import { copy, downloadData, getUrl, list, remove, uploadData } from 'aws-amplify/storage';
import type { Schema } from '../amplify/data/resource';
import { CONFLICT_ERROR_TYPE } from '../src/db/errors';
import { isValidPublicDeck, isValidPublicImage, ownerSub } from '../src/logic/publicCheck';
import { runUnpublish, type UnpublishDeps } from '../src/logic/unpublishPlan';

// ---------------------------------------------------------------- 準備
const outputs = JSON.parse(readFileSync(new URL('../amplify_outputs.json', import.meta.url), 'utf8'));
const poolId: string | undefined = outputs?.auth?.user_pool_id;
const region: string | undefined = outputs?.auth?.aws_region;
if (!poolId || !region) {
  console.error('amplify_outputs.json に auth.user_pool_id がありません。先に `npx ampx sandbox --once` を実行してください。');
  process.exit(2);
}
Amplify.configure(outputs);
const client = generateClient<Schema>();
const M = client.models;

const RUN = randomBytes(4).toString('hex');
const emailA = `test-a+anatomyquiz-${RUN}@example.com`;
const emailB = `test-b+anatomyquiz-${RUN}@example.com`;
const pwA = randomBytes(12).toString('base64url') + 'aA1!';
const pwB = randomBytes(12).toString('base64url') + 'aA1!';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures.push(name);
};
const info = (msg: string) => console.log(`INFO ${msg}`);

type Errs = { errorType?: string; message?: string }[] | undefined;
type R = { data?: unknown; errors?: Errs };
const blocked = (r: R) => !r.data; // 取得不可(null か errors)
const hasErrors = (r: R) => !!r.errors?.length;
const errType = (r: R) => r.errors?.[0]?.errorType ?? '(なし)';

/** 例外または errors/null になれば「拒否された」とみなす */
async function denied(fn: () => Promise<unknown>): Promise<boolean> {
  try {
    const r = (await fn()) as R | undefined;
    if (r && typeof r === 'object' && 'errors' in r && r.errors?.length) return true;
    if (r && typeof r === 'object' && 'data' in r) return !r.data;
    return false;
  } catch {
    return true;
  }
}

const aws = (args: string[]) => execFileSync('aws', [...args, '--region', region!, '--output', 'json'], { encoding: 'utf8' });

function createUser(email: string, pw: string) {
  aws(['cognito-idp', 'admin-create-user', '--user-pool-id', poolId!, '--username', email, '--user-attributes', `Name=email,Value=${email}`, 'Name=email_verified,Value=true', '--message-action', 'SUPPRESS']);
  aws(['cognito-idp', 'admin-set-user-password', '--user-pool-id', poolId!, '--username', email, '--password', pw, '--permanent']);
}
function deleteUser(email: string) {
  try {
    aws(['cognito-idp', 'admin-delete-user', '--user-pool-id', poolId!, '--username', email]);
  } catch (e) {
    console.log(`WARN テストユーザーの削除に失敗: ${email}(手動で admin-delete-user してください)`);
    void e;
  }
}
function userExists(email: string): boolean {
  const out = JSON.parse(aws(['cognito-idp', 'list-users', '--user-pool-id', poolId!, '--filter', `email = "${email}"`]));
  return (out.Users?.length ?? 0) > 0;
}

interface Me {
  email: string;
  pw: string;
  sub: string;
  identityId: string;
}
const A: Me = { email: emailA, pw: pwA, sub: '', identityId: '' };
const B: Me = { email: emailB, pw: pwB, sub: '', identityId: '' };

async function login(u: Me) {
  try {
    await signOut();
  } catch {
    /* 未サインインでも続行 */
  }
  await signIn({ username: u.email, password: u.pw });
  u.sub = (await getCurrentUser()).userId;
  const s = await fetchAuthSession();
  if (!s.identityId) throw new Error('identityId が取得できません');
  u.identityId = s.identityId;
}

async function listAll<T>(page: (token?: string) => Promise<{ data: T[]; nextToken?: string | null; errors?: Errs }>): Promise<T[]> {
  const out: T[] = [];
  let token: string | undefined;
  do {
    const r = await page(token);
    if (r.errors?.length) throw new Error(`list errors: ${r.errors[0].errorType}`);
    out.push(...r.data);
    token = r.nextToken ?? undefined;
  } while (token);
  return out;
}

async function listObjects(prefix: string): Promise<string[]> {
  const out: string[] = [];
  let nextToken: string | undefined;
  do {
    const r = await list({ path: prefix, options: { nextToken } });
    out.push(...r.items.map((i) => i.path).filter((p) => !p.endsWith('/')));
    nextToken = r.nextToken;
  } while (nextToken);
  return out;
}

// 1x1 PNG
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const pngBlob = () => new Blob([PNG], { type: 'image/png' });

const PINS = [
  { id: 'p1', x: 0.5, y: 0.5, label: '点' },
  { id: 'p2', x: 0.3, y: 0.3, label: '矩形', area: { x: 0.2, y: 0.2, w: 0.2, h: 0.2 } },
  { id: 'p3', x: 0.5, y: 0.6, label: '矢印', note: '解説あり', span: { axis: 'v', from: 0.4, to: 0.8, at: 0.5 } },
];
const parsePinsJson = (v: unknown): unknown => {
  let x = v;
  for (let i = 0; i < 2 && typeof x === 'string'; i++) x = JSON.parse(x);
  return x;
};

// ---------------------------------------------------------------- 公開/取り消しの手順(src/db/publish.ts と同じ呼び出しをスクリプト側に書く)
async function newDeckWithImages(u: Me, n: number): Promise<{ deckId: string; imageIds: string[] }> {
  const deckId = randomUUID();
  const d = await M.Deck.create({ id: deckId, userKey: u.sub, name: `検証デッキ${RUN}`, genre: '解剖学', createdMs: Date.now() });
  if (d.errors?.length) throw new Error(`Deck.create: ${errType(d)}`);
  const imageIds: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = randomUUID();
    const path = `private-images/${u.identityId}/${id}`;
    await uploadData({ path, data: pngBlob(), options: { contentType: 'image/png' } }).result;
    const r = await M.ImageItem.create({ id, userKey: u.sub, deckId, name: `img${i}.png`, mimeType: 'image/png', storagePath: path, sizeBytes: PNG.length, pins: JSON.stringify(PINS), createdMs: Date.now() + i });
    if (r.errors?.length) throw new Error(`ImageItem.create: ${errType(r)}`);
    imageIds.push(id);
  }
  return { deckId, imageIds };
}

let copyEncoded: boolean | null = null; // copy の source を URI エンコードするか(実測)

async function copyOne(u: Me, imageId: string, pubId: string): Promise<string> {
  const dest = `published/${u.identityId}/${pubId}/${imageId}`;
  const encodedSrc = `private-images/${encodeURIComponent(u.identityId)}/${imageId}`;
  const rawSrc = `private-images/${u.identityId}/${imageId}`;
  if (copyEncoded !== false) {
    try {
      await copy({ source: { path: encodedSrc }, destination: { path: dest } });
      copyEncoded = true;
      return dest;
    } catch (e) {
      if (copyEncoded === true) throw e;
    }
  }
  await copy({ source: { path: rawSrc }, destination: { path: dest } });
  copyEncoded = false;
  return dest;
}

interface PublishOpts {
  pubId?: string;
  /** コピーと PublicImage 作成の後、PublicDeck 作成の前に呼ぶ(失敗注入用) */
  beforePublicDeck?: () => Promise<void>;
}

async function publishFlow(u: Me, deckId: string, imageIds: string[], opts: PublishOpts = {}): Promise<string> {
  const pubId = opts.pubId ?? `pub-${u.sub}-${randomUUID()}`;
  await M.Deck.update({ id: deckId, pendingPublicId: pubId });
  for (const imageId of imageIds) {
    const path = await copyOne(u, imageId, pubId);
    const id = `${pubId}-${imageId}`;
    const fields = { name: `img-${imageId.slice(0, 4)}`, mimeType: 'image/png', storagePath: path, pins: JSON.stringify(PINS), createdMs: Date.now() };
    const cur = await M.PublicImage.get({ id });
    const r = cur.data ? await M.PublicImage.update({ id, ...fields }) : await M.PublicImage.create({ id, publicDeckId: pubId, sourceImageId: imageId, ...fields });
    if (r.errors?.length) throw new Error(`PublicImage: ${errType(r)}`);
  }
  // 古い公開画像の掃除(再公開で画像が減った場合)
  const prefix = `published/${u.identityId}/${pubId}/`;
  const keepObjs = new Set(imageIds.map((i) => `${prefix}${i}`));
  for (const o of await listObjects(prefix)) if (!keepObjs.has(o)) await remove({ path: o });
  const keepIds = new Set(imageIds.map((i) => `${pubId}-${i}`));
  const rows = await listAll((t) => M.PublicImage.listPublicImagesByDeck({ publicDeckId: pubId }, { nextToken: t }));
  for (const r of rows) if (!keepIds.has(r.id) && r.owner && ownerSub(r.owner) === u.sub) await M.PublicImage.delete({ id: r.id });

  await opts.beforePublicDeck?.();

  const fields = { name: `検証デッキ${RUN}`, genre: '解剖学', authorName: 'テスター', publishedAt: Date.now(), imageCount: imageIds.length, pinCount: imageIds.length * PINS.length };
  const cur = await M.PublicDeck.get({ id: pubId });
  const r = cur.data ? await M.PublicDeck.update({ id: pubId, ...fields }) : await M.PublicDeck.create({ id: pubId, ...fields });
  if (r.errors?.length) throw new Error(`PublicDeck: ${errType(r)}`);
  await M.Deck.update({ id: deckId, publishedDeckId: pubId, pendingPublicId: null });
  return pubId;
}

function unpublishDeps(u: Me, hooks: { removeObject?: (path: string) => Promise<void> } = {}): UnpublishDeps {
  const must = (r: R, what: string) => {
    if (r.errors?.length) throw new Error(`${what}: ${errType(r)}`);
  };
  return {
    sub: u.sub,
    listObjects: (pubId) => listObjects(`published/${u.identityId}/${pubId}/`),
    getPublicDeck: async (pubId) => {
      const r = await M.PublicDeck.get({ id: pubId });
      return r.data ? { id: r.data.id, owner: r.data.owner ?? '' } : undefined;
    },
    listImageIdsOfDecks: async (deckIds) => {
      const out: string[] = [];
      for (const deckId of deckIds) out.push(...(await listAll((t) => M.ImageItem.listImageItemsByDeck({ deckId }, { nextToken: t, selectionSet: ['id'] }))).map((r) => r.id));
      return out;
    },
    listOwnedPublicImageIds: async (pubId, pd) => {
      const rows = await listAll((t) => M.PublicImage.listPublicImagesByDeck({ publicDeckId: pubId }, { nextToken: t }));
      return rows.filter((r) => r.owner && ownerSub(r.owner) === u.sub && isValidPublicImage({ ...r, owner: r.owner }, { id: pubId, owner: pd?.owner ?? r.owner })).map((r) => r.id);
    },
    deleteImageRecord: async (id) => {
      const r = await M.PublicImage.get({ id });
      if (!r.data || !r.data.owner || ownerSub(r.data.owner) !== u.sub) return;
      must(await M.PublicImage.delete({ id }), 'PublicImage.delete');
    },
    removeObject: async (path) => {
      if (hooks.removeObject) return hooks.removeObject(path);
      await remove({ path });
    },
    deletePublicDeck: async (id) => must(await M.PublicDeck.delete({ id }), 'PublicDeck.delete'),
    listOwnDeckRefs: async () =>
      (await listAll((t) => M.Deck.listDecksByUser({ userKey: u.sub }, { nextToken: t, selectionSet: ['id', 'publishedDeckId', 'pendingPublicId'] }))).map((r) => ({
        id: r.id,
        publishedDeckId: r.publishedDeckId ?? undefined,
        pendingPublicId: r.pendingPublicId ?? undefined,
      })),
    clearDeckRefs: async (deckId) => must(await M.Deck.update({ id: deckId, publishedDeckId: null, pendingPublicId: null }), 'Deck.update'),
  };
}

async function deckRefs(u: Me, deckId: string) {
  const r = await M.Deck.get({ id: deckId }, { selectionSet: ['id', 'publishedDeckId', 'pendingPublicId'] });
  return { published: r.data?.publishedDeckId ?? null, pending: r.data?.pendingPublicId ?? null, exists: !!r.data };
}

/** サインイン中のユーザーが所有するテストデータを全部消す(テストユーザーは新規なので全件がテスト用) */
async function sweep(u: Me) {
  const note = (what: string, e: unknown) => console.log(`WARN クリーンアップ失敗(${what}): ${(e as Error).message}`);
  try {
    for (const r of await listAll((t) => M.PublicImage.list({ nextToken: t }))) if (r.owner && ownerSub(r.owner) === u.sub) await M.PublicImage.delete({ id: r.id });
    for (const r of await listAll((t) => M.PublicDeck.list({ nextToken: t }))) if (r.owner && ownerSub(r.owner) === u.sub) await M.PublicDeck.delete({ id: r.id });
    for (const r of await listAll((t) => M.AnswerRecord.listAnswersByUserAndDeck({ userKey: u.sub }, { nextToken: t, selectionSet: ['id'] }))) await M.AnswerRecord.delete({ id: r.id });
    for (const r of await listAll((t) => M.ImageItem.listImageItemsByUser({ userKey: u.sub }, { nextToken: t, selectionSet: ['id'] }))) await M.ImageItem.delete({ id: r.id });
    for (const r of await listAll((t) => M.Deck.listDecksByUser({ userKey: u.sub }, { nextToken: t, selectionSet: ['id'] }))) await M.Deck.delete({ id: r.id });
  } catch (e) {
    note('レコード', e);
  }
  for (const prefix of [`private-images/${u.identityId}/`, `published/${u.identityId}/`]) {
    try {
      for (const o of await listObjects(prefix)) await remove({ path: o });
    } catch (e) {
      note(prefix, e);
    }
  }
}

// ---------------------------------------------------------------- 本体
async function section(name: string, fn: () => Promise<void>) {
  console.log(`\n== ${name}`);
  try {
    await fn();
  } catch (e) {
    check(`${name}: 例外なく完了する`, false, (e as Error).message);
  }
}

const state = {
  deckA: '',
  imageA: '',
  imageA2: '',
  pubId: '',
  pubImageIds: [] as string[],
};

async function main() {
  createUser(A.email, A.pw);
  createUser(B.email, B.pw);
  info(`テストユーザーを作成しました(実行ID ${RUN})`);

  // ---------- A: 自分のデータ
  await section('A: 自分の Deck / ImageItem / AnswerRecord / S3', async () => {
    await login(A);
    const { deckId, imageIds } = await newDeckWithImages(A, 2);
    state.deckA = deckId;
    [state.imageA, state.imageA2] = imageIds;
    check('Deck.get', !!(await M.Deck.get({ id: deckId })).data);
    const decks = await listAll((t) => M.Deck.listDecksByUser({ userKey: A.sub }, { nextToken: t }));
    check('Deck 一覧(索引)に自分のデッキがある', decks.some((d) => d.id === deckId));
    const owner = decks.find((d) => d.id === deckId)?.owner ?? '';
    check('Deck.owner が自分の sub で始まり、@ を含まない', owner.startsWith(A.sub) && !owner.includes('@'));
    check('Deck.update', !(await M.Deck.update({ id: deckId, name: `更新${RUN}` })).errors?.length);
    const img = await M.ImageItem.get({ id: state.imageA });
    check('ImageItem.pins が往復で全フィールド保たれる(area / span / note)', isDeepStrictEqual(parsePinsJson(img.data?.pins), PINS)); // AWSJSON はキー順を保たないので順不同で比較
    const ts = Date.now();
    const ans = await M.AnswerRecord.create({ id: randomUUID(), userKey: A.sub, deckId, imageId: state.imageA, pinId: 'p1', mode: 'locate', correct: true, timestamp: ts });
    check('AnswerRecord.create(mode=locate、timestamp=ms)', !ans.errors?.length);
    const byDeck = await listAll((t) => M.AnswerRecord.listAnswersByUserAndDeck({ userKey: A.sub, deckId: { eq: deckId } }, { nextToken: t }));
    check('履歴をデッキ別(ソートキー条件)で取得でき、timestamp が往復する', byDeck.length === 1 && byDeck[0].timestamp === ts);
    const all = await listAll((t) => M.AnswerRecord.listAnswersByUserAndDeck({ userKey: A.sub }, { nextToken: t }));
    check('履歴を全件(ソートキー省略)で取得できる', all.length >= 1);
    // 重複 create のエラー種別(移行の rejected 判定の根拠)
    const dup = await M.Deck.create({ id: deckId, userKey: A.sub, name: 'dup', createdMs: 1 });
    info(`重複 create の errorType = ${errType(dup)}`);
    check('重複 create の errorType が CONFLICT_ERROR_TYPE にマッチする', CONFLICT_ERROR_TYPE.test(errType(dup)), errType(dup));
    check('重複 create の後も自分の get は非 null', !!(await M.Deck.get({ id: deckId })).data);
    // 公開デッキ ID(pub-…)の履歴は各自のパーティションに入る
    await M.AnswerRecord.create({ id: randomUUID(), userKey: A.sub, deckId: `pub-shared-${RUN}`, imageId: 'x', pinId: 'p', mode: 'identify', correct: true, timestamp: Date.now(), isPublicDeck: true });
    // S3
    const p = `private-images/${A.identityId}/${state.imageA}`;
    const dl = await downloadData({ path: p }).result;
    check('A: private-images のアップロード/ダウンロード', (await dl.body.blob()).size === PNG.length);
    check('A: private-images の list', (await listObjects(`private-images/${A.identityId}/`)).includes(p));
  });

  // ---------- B: A の非公開データ
  await section('B: A の非公開データは見えない・触れない', async () => {
    await login(B);
    check('B: A の Deck.get が null/拒否', blocked(await M.Deck.get({ id: state.deckA })));
    check('B: A の ImageItem.get が null/拒否', blocked(await M.ImageItem.get({ id: state.imageA })));
    const arecs = await M.AnswerRecord.listAnswersByUserAndDeck({ userKey: A.sub });
    check('B: userKey=A の履歴クエリが 0 件か拒否', !arecs.data?.length);
    const decksOfA = await M.Deck.listDecksByUser({ userKey: A.sub });
    check('B: listDecksByUser(userKey=A) に A のデッキがない', !decksOfA.data?.some((d) => d.id === state.deckA));
    const allDecks = await listAll((t) => M.Deck.list({ nextToken: t }));
    check('B: Deck.list に A のデッキがない', !allDecks.some((d) => d.id === state.deckA));
    check('B: A の Deck.update が拒否', await denied(() => M.Deck.update({ id: state.deckA, name: 'hack' })));
    check('B: A の Deck.delete が拒否', await denied(() => M.Deck.delete({ id: state.deckA })));
    check('B: A の ImageItem.update が拒否', await denied(() => M.ImageItem.update({ id: state.imageA, name: 'hack' })));
    const dupB = await M.Deck.create({ id: state.deckA, userKey: B.sub, name: 'squat', createdMs: 1 });
    check('B: A の Deck ID での create の errorType が CONFLICT にマッチ', hasErrors(dupB) && CONFLICT_ERROR_TYPE.test(errType(dupB)), errType(dupB));
    check('B: その後の B の get は null/拒否(= rejected 判定の根拠)', blocked(await M.Deck.get({ id: state.deckA })));
    // なりすまし(他人名義で作成)
    const spoof = await denied(() => (M.Deck.create as unknown as (v: unknown) => Promise<R>)({ id: randomUUID(), userKey: B.sub, name: 'spoof', createdMs: 1, owner: `${A.sub}::${A.sub}` }));
    check('B: owner に A を入れた Deck.create が拒否', spoof);
    // S3
    const p = `private-images/${A.identityId}/${state.imageA}`;
    check('B: A の private-images の downloadData が拒否', await denied(() => downloadData({ path: p }).result));
    const signed = await getUrl({ path: p, options: { expiresIn: 120 } }).catch(() => null);
    if (signed) check('B: A の private-images の署名付き URL が 403', (await fetch(signed.url.toString())).status === 403);
    else check('B: A の private-images の getUrl が拒否', true);
    check('B: A の private-images への uploadData が拒否', await denied(() => uploadData({ path: p, data: pngBlob(), options: { contentType: 'image/png' } }).result));
    check('B: A の private-images の remove が拒否', await denied(async () => remove({ path: p })));
    check('B: A の private-images の list が拒否または空', await denied(async () => ({ data: (await listObjects(`private-images/${A.identityId}/`)).length ? 1 : null })));
    // B 自身の履歴は A の履歴と混ざらない
    await M.AnswerRecord.create({ id: randomUUID(), userKey: B.sub, deckId: `pub-shared-${RUN}`, imageId: 'x', pinId: 'p', mode: 'identify', correct: false, timestamp: Date.now(), isPublicDeck: true });
    const mine = await listAll((t) => M.AnswerRecord.listAnswersByUserAndDeck({ userKey: B.sub, deckId: { eq: `pub-shared-${RUN}` } }, { nextToken: t }));
    check('B: 同じ pub- デッキの履歴は自分の分だけ返る', mine.length === 1 && mine[0].correct === false);
  });

  await section('A: B の操作後も A のデータは無傷', async () => {
    await login(A);
    check('A: Deck が残っている', (await M.Deck.get({ id: state.deckA })).data?.name === `更新${RUN}`);
    check('A: private-images のオブジェクトが残っている', (await listObjects(`private-images/${A.identityId}/`)).length >= 2);
    const mine = await listAll((t) => M.AnswerRecord.listAnswersByUserAndDeck({ userKey: A.sub, deckId: { eq: `pub-shared-${RUN}` } }, { nextToken: t }));
    check('A: 同じ pub- デッキの履歴は自分の分だけ返る', mine.length === 1 && mine[0].correct === true);
  });

  // ---------- 公開
  await section('A: 公開(PublicDeck / PublicImage / published/ へのコピー)', async () => {
    await login(A);
    state.pubId = await publishFlow(A, state.deckA, [state.imageA, state.imageA2]);
    state.pubImageIds = [state.imageA, state.imageA2];
    info(`copy の source は URI エンコード${copyEncoded ? 'あり(既定どおり)' : 'なし(フォールバック)'}で成功`);
    check('A: copy が成功した', copyEncoded !== null);
    const pd = await M.PublicDeck.get({ id: state.pubId });
    check('A: PublicDeck が作られ owner 照合を満たす', !!pd.data && isValidPublicDeck({ id: pd.data.id, owner: pd.data.owner ?? '' }));
    const imgs = await listAll((t) => M.PublicImage.listPublicImagesByDeck({ publicDeckId: state.pubId }, { nextToken: t }));
    check('A: PublicImage が 2 件', imgs.length === 2);
    const json = JSON.stringify({ pd: pd.data, imgs });
    check('公開レコード(PublicDeck / PublicImage)の JSON 全文に @ が含まれない', !json.includes('@'));
    const refs = await deckRefs(A, state.deckA);
    check('A: Deck.publishedDeckId が設定され pending が空', refs.published === state.pubId && !refs.pending);
  });

  await section('B: 公開コピーは読める・変更できない', async () => {
    await login(B);
    const all = await listAll((t) => M.PublicDeck.list({ nextToken: t }));
    check('B: PublicDeck.list に A の公開デッキがある', all.some((d) => d.id === state.pubId));
    const pd = (await M.PublicDeck.get({ id: state.pubId })).data;
    check('B: PublicDeck.get が成功し authorName はニックネームのみ', !!pd && pd.authorName === 'テスター' && !JSON.stringify(pd).includes('@'));
    const imgs = await listAll((t) => M.PublicImage.listPublicImagesByDeck({ publicDeckId: state.pubId }, { nextToken: t }));
    check('B: PublicImage を索引で取得できる', imgs.length === 2);
    const pimg = imgs[0];
    const u = await getUrl({ path: pimg.storagePath, options: { expiresIn: 120 } });
    const res = await fetch(u.url.toString());
    const bytes = new Uint8Array(await res.arrayBuffer());
    check('B: 公開画像をダウンロードできる(署名付き URL / 200)', res.status === 200 && bytes.length === PNG.length);
    check('B: 公開画像を downloadData でも取得できる', !(await denied(() => downloadData({ path: pimg.storagePath }).result)));
    check('B: A の PublicDeck.update が拒否', await denied(() => M.PublicDeck.update({ id: state.pubId, name: 'hack' })));
    check('B: A の PublicDeck.delete が拒否', await denied(() => M.PublicDeck.delete({ id: state.pubId })));
    check('B: A の PublicImage.update が拒否', await denied(() => M.PublicImage.update({ id: pimg.id, name: 'hack' })));
    check('B: A の PublicImage.delete が拒否', await denied(() => M.PublicImage.delete({ id: pimg.id })));
    check('B: A の published/ への uploadData が拒否', await denied(() => uploadData({ path: pimg.storagePath, data: pngBlob(), options: { contentType: 'image/png' } }).result));
    check('B: A の published/ の remove が拒否', await denied(async () => remove({ path: pimg.storagePath })));
    const dupPd = await M.PublicDeck.create({ id: state.pubId, name: 'squat', authorName: 'b', publishedAt: 1, imageCount: 0, pinCount: 0 });
    check('B: 既存の公開デッキ ID での create が拒否(CONFLICT)', hasErrors(dupPd) && CONFLICT_ERROR_TYPE.test(errType(dupPd)), errType(dupPd));
    check('B: A の非公開デッキの内容は取れない(公開コピーだけ見える)', blocked(await M.ImageItem.get({ id: state.imageA })));
  });

  // ---------- 差し込み・先取り
  await section('B の差し込み・先取りは照合で無害化される', async () => {
    await login(B);
    const fakeImg = await M.PublicImage.create({ id: `${state.pubId}-fake`, publicDeckId: state.pubId, sourceImageId: 'fake', name: 'fake', mimeType: 'image/png', storagePath: `published/${B.identityId}/${state.pubId}/fake`, pins: '[]', createdMs: 1 });
    info(`B の偽 PublicImage create: ${hasErrors(fakeImg) ? `拒否(${errType(fakeImg)})` : '成功(照合で無視される)'}`);
    const squat = await M.PublicDeck.create({ id: `pub-${A.sub}-squat`, name: 'squat', authorName: 'b', publishedAt: 1, imageCount: 0, pinCount: 0 });
    info(`B の偽 PublicDeck create: ${hasErrors(squat) ? `拒否(${errType(squat)})` : '成功(照合で無視される)'}`);
    await login(A);
    const pd = (await M.PublicDeck.get({ id: state.pubId })).data!;
    const deckLike = { id: pd.id, owner: pd.owner ?? '' };
    const rows = await listAll((t) => M.PublicImage.listPublicImagesByDeck({ publicDeckId: state.pubId }, { nextToken: t }));
    const valid = rows.filter((r) => r.owner && isValidPublicImage({ ...r, owner: r.owner }, deckLike));
    check('A の公開画像一覧(照合後)に B の偽 PublicImage が出ない', valid.length === 2 && !valid.some((r) => r.id.endsWith('-fake')));
    const decks = await listAll((t) => M.PublicDeck.list({ nextToken: t }));
    const validDecks = decks.filter((d) => d.owner && isValidPublicDeck({ id: d.id, owner: d.owner }));
    check('照合後の公開デッキ一覧に偽の PublicDeck(pub-<A の sub>-squat、owner=B)が出ない', !validDecks.some((d) => d.id === `pub-${A.sub}-squat`));
    // 先取りがあっても A の初回公開は成功する(ID は UUID)
    const second = await newDeckWithImages(A, 1);
    const pub2 = await publishFlow(A, second.deckId, second.imageIds);
    check('先取りされた状態でも A の別デッキの初回公開が成功する', !!(await M.PublicDeck.get({ id: pub2 })).data);
    // 再公開(画像を 1 枚減らす)
    const rep = await publishFlow(A, state.deckA, [state.imageA], { pubId: state.pubId });
    check('再公開で pubId が変わらない', rep === state.pubId);
    const cnt = await listAll((t) => M.PublicDeck.list({ nextToken: t }));
    check('再公開しても PublicDeck は 1 件(内容は最新)', cnt.filter((d) => d.id === state.pubId).length === 1 && cnt.find((d) => d.id === state.pubId)?.imageCount === 1);
    check('再公開で減らした画像の S3 オブジェクトが残らない', (await listObjects(`published/${A.identityId}/${state.pubId}/`)).length === 1);
    const rows2 = await listAll((t) => M.PublicImage.listPublicImagesByDeck({ publicDeckId: state.pubId }, { nextToken: t }));
    check('再公開で減らした画像の PublicImage が消える(B の偽レコードは残る)', rows2.filter((r) => r.owner && ownerSub(r.owner) === A.sub).length === 1);
    await runUnpublish(unpublishDeps(A), pub2);
    // 取り消し(B の偽レコードは変更も削除もされない)
    await runUnpublish(unpublishDeps(A), state.pubId);
    check('取り消しで S3 の published/ が 0 件', (await listObjects(`published/${A.identityId}/${state.pubId}/`)).length === 0);
    check('取り消しで PublicDeck が消える', blocked(await M.PublicDeck.get({ id: state.pubId })));
    const refs = await deckRefs(A, state.deckA);
    check('取り消しで Deck の publishedDeckId / pending が消え、Deck は残る', refs.exists && !refs.published && !refs.pending);
    check('取り消し後も ImageItem と private-images が残る', !!(await M.ImageItem.get({ id: state.imageA })).data && (await listObjects(`private-images/${A.identityId}/`)).length >= 2);
    await login(B);
    check('B の偽 PublicImage は A の取り消しで消されない', !!(await M.PublicImage.get({ id: `${state.pubId}-fake` })).data || hasErrors(fakeImg));
    const unpubB = await runUnpublish(unpublishDeps(B), state.pubId).then(() => false, () => true);
    check('B が A の公開デッキを取り消そうとすると拒否される', unpubB);
  });

  // ---------- 失敗注入(M2)
  await section('失敗注入: copy 後・PublicDeck 作成前に失敗 → 後始末で S3 が 0 件', async () => {
    await login(A);
    const d = await newDeckWithImages(A, 1);
    let pubId = '';
    let pubIdSeen = '';
    try {
      await publishFlow(A, d.deckId, d.imageIds, {
        beforePublicDeck: async () => {
          pubIdSeen = (await deckRefs(A, d.deckId)).pending ?? '';
          // この時点で B が published/ を列挙できる(S3 の公開オブジェクトは PublicDeck 作成前でも発見可能)
          await login(B);
          const seen = await listObjects(`published/${A.identityId}/${pubIdSeen}/`);
          check('B は PublicDeck 作成前でも published/ のオブジェクトを列挙できる(後始末が必須な理由)', seen.length === 1);
          await login(A);
          throw new Error('注入した失敗');
        },
      });
      check('失敗が注入された', false);
    } catch (e) {
      check('失敗が注入された', (e as Error).message === '注入した失敗');
    }
    pubId = pubIdSeen;
    const before = await listObjects(`published/${A.identityId}/${pubId}/`);
    check('注入直後は S3 にコピーが残っている', before.length === 1);
    const mid = await deckRefs(A, d.deckId);
    check('注入直後は pendingPublicId が残っている(UI は「公開が中途半端です」)', mid.pending === pubId && !mid.published);
    await runUnpublish(unpublishDeps(A), pubId); // publishDeck の catch が呼ぶ後始末と同じ
    check('後始末後、S3 の published/<identity>/<pubId>/ が 0 件', (await listObjects(`published/${A.identityId}/${pubId}/`)).length === 0);
    const rows = await listAll((t) => M.PublicImage.listPublicImagesByDeck({ publicDeckId: pubId }, { nextToken: t }));
    check('後始末後、PublicImage が 0 件', rows.length === 0);
    const after = await deckRefs(A, d.deckId);
    check('後始末後、Deck の参照が消えている', !after.pending && !after.published);
  });

  // ---------- 取り消しの再実行(M1)
  await section('取り消しの再実行: S3 削除失敗 → 参照が残り、再実行で 0 件', async () => {
    await login(A);
    const d = await newDeckWithImages(A, 2);
    const pubId = await publishFlow(A, d.deckId, d.imageIds);
    let failed = false;
    const flaky = unpublishDeps(A, {
      removeObject: async (path) => {
        if (!failed) {
          failed = true;
          throw new Error('注入した S3 失敗');
        }
        await remove({ path });
      },
    });
    const threw = await runUnpublish(flaky, pubId).then(() => false, () => true);
    check('S3 削除の失敗で取り消しが throw する', threw);
    const refs = await deckRefs(A, d.deckId);
    check('失敗後も Deck.publishedDeckId が残る(UI から再実行できる)', refs.published === pubId);
    check('失敗後も PublicDeck が残る(S3 削除より後に消すため)', !!(await M.PublicDeck.get({ id: pubId })).data);
    await runUnpublish(unpublishDeps(A), pubId);
    check('再実行で S3 が 0 件', (await listObjects(`published/${A.identityId}/${pubId}/`)).length === 0);
    check('再実行で PublicDeck が消え、Deck の参照が消える', blocked(await M.PublicDeck.get({ id: pubId })) && !(await deckRefs(A, d.deckId)).published);
  });

  // ---------- 孤立コピー(参照なし)の取り消し
  await section('参照なしの孤立コピーも ownerSub で取り消せる', async () => {
    await login(A);
    const d = await newDeckWithImages(A, 2);
    const pubId = await publishFlow(A, d.deckId, d.imageIds);
    await M.Deck.update({ id: d.deckId, publishedDeckId: null, pendingPublicId: null }); // 参照を消して孤立を再現
    const pd = (await M.PublicDeck.get({ id: pubId })).data!;
    check('孤立コピーでも ownerSub が自分(isMine 相当)', ownerSub(pd.owner ?? '') === A.sub);
    await M.ImageItem.delete({ id: d.imageIds[0] }); // 元画像を先に削除
    await runUnpublish(unpublishDeps(A), pubId);
    check('孤立コピーを取り消すと S3 が 0 件', (await listObjects(`published/${A.identityId}/${pubId}/`)).length === 0);
    const rows = await listAll((t) => M.PublicImage.listPublicImagesByDeck({ publicDeckId: pubId }, { nextToken: t }));
    check('元画像が削除済みでも PublicImage 行が残らない', rows.length === 0);
  });

  // ---------- 未認証
  await section('未認証(ゲスト)は何もできない', async () => {
    await signOut();
    const s = await fetchAuthSession();
    check('サインアウト後は identityId / credentials が無い', !s.identityId && !s.credentials);
    check('未認証の Deck.list(identityPool)が拒否', await denied(() => M.Deck.list({ authMode: 'identityPool' })));
    check('未認証の Deck.list(userPool)が拒否', await denied(() => M.Deck.list({ authMode: 'userPool' })));
    check('未認証の S3 list が拒否', await denied(async () => ({ data: (await listObjects('published/')).length ? 1 : null })));
    const url: string | undefined = outputs?.data?.url;
    if (url) {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ __typename }' }) });
      check('認証なしの AppSync リクエストが 401', res.status === 401, String(res.status));
    }
    const bucket: string | undefined = outputs?.storage?.bucket_name;
    if (bucket) {
      const res = await fetch(`https://${bucket}.s3.${region}.amazonaws.com/published/${A.identityId}/x`);
      check('署名なしの S3 GET が 403', res.status === 403, String(res.status));
    }
    check('amplify_outputs.json の未認証 ID が無効', outputs?.auth?.unauthenticated_identities_enabled === false);
  });
}

try {
  await main();
} catch (e) {
  check('スクリプト全体', false, (e as Error).message);
} finally {
  console.log('\n== クリーンアップ');
  for (const u of [A, B]) {
    if (!u.sub) continue;
    try {
      await login(u);
      await sweep(u);
    } catch (e) {
      console.log(`WARN ${u.email} のデータ削除に失敗: ${(e as Error).message}`);
    }
  }
  try {
    await signOut();
  } catch {
    /* 続行 */
  }
  deleteUser(A.email);
  deleteUser(B.email);
  let remaining = -1;
  try {
    remaining = [A.email, B.email].filter(userExists).length;
  } catch {
    /* 確認できなかった */
  }
  check('テストユーザーが 0 件(admin-delete-user 済み)', remaining === 0, remaining < 0 ? '確認不能' : `残り ${remaining}`);
  console.log(`\n結果: ${failures.length === 0 ? '全て PASS' : `FAIL ${failures.length} 件`}`);
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(failures.length === 0 ? 0 : 1);
}
