import type { ImageRecord, PublicDeckInfo } from '../types';
import { PUBLISH_BYTES_MAX, PUBLISH_DECKS_MAX, PUBLISH_IMAGES_MAX } from '../logic/limits';
import { serializePins } from '../logic/pins';
import { pool } from '../logic/pool';
import { isValidPublicDeck, isValidPublicImage, ownerSub } from '../logic/publicCheck';
import { runUnpublish, type DeckRef, type UnpublishDeps } from '../logic/unpublishPlan';
import { validateNickname } from '../logic/validate';
import { getClient, getOrUndefined, getSession } from './amplify';
import { AppError, CONFLICT_ERROR_TYPE, toAppError, unwrap } from './errors';
import { genreForWrite, toImageRecord, toPublicDeckInfo, toPublicImageRecord } from './mappers';
import { DEFAULT_PAGE_LIMIT, listAll } from './paginate';
import { copyToPublished, listAllObjects, publishedPrefix, removeObject } from './storage';

const models = () => getClient().models;

const CONFLICT_MSG = '公開 ID が競合しました。取り消してからもう一度公開してください';
const CLEANUP_FAILED_MSG = '公開に失敗しました。もう一度「公開を取り消す」を実行してください';

const nicknameKey = (sub: string) => `anatomy-quiz:nickname:${sub}`;
export const loadNickname = (sub: string): string => {
  try {
    return localStorage.getItem(nicknameKey(sub)) ?? '';
  } catch {
    return '';
  }
};
const saveNickname = (sub: string, n: string) => {
  try {
    localStorage.setItem(nicknameKey(sub), n);
  } catch {
    /* 保存できなくても公開は成功扱い */
  }
};

// ---- 自分の Deck の公開参照(M3) ----
const nn = (v: string | null | undefined) => v ?? undefined;

/** 内部ヘルパー: 自分のデッキの公開参照(publishedDeckId / pendingPublicId)を一覧する */
export async function listOwnDeckRefs(): Promise<DeckRef[]> {
  const { sub: userKey } = await getSession();
  const rows = await listAll((nextToken) =>
    models().Deck.listDecksByUser(
      { userKey },
      { limit: DEFAULT_PAGE_LIMIT, nextToken, selectionSet: ['id', 'publishedDeckId', 'pendingPublicId'] },
    ),
  );
  return rows.map((r) => ({ id: r.id, publishedDeckId: nn(r.publishedDeckId), pendingPublicId: nn(r.pendingPublicId) }));
}

export interface PublishState {
  publishedDeckId?: string;
  pendingPublicId?: string;
}

/** PublishPanel 用: デッキの公開状態(pending を含む)。Deck 型には pendingPublicId を出さない */
export async function getPublishState(deckId: string): Promise<PublishState | undefined> {
  const r = await getOrUndefined(
    await models().Deck.get({ id: deckId }, { selectionSet: ['id', 'publishedDeckId', 'pendingPublicId'] }),
  );
  return r ? { publishedDeckId: nn(r.publishedDeckId), pendingPublicId: nn(r.pendingPublicId) } : undefined;
}

// ---- 取り消し ----
async function realDeps(): Promise<UnpublishDeps> {
  const { sub, identityId } = await getSession();
  return {
    sub,
    listObjects: (pubId) => listAllObjects(publishedPrefix(identityId, pubId)),
    getPublicDeck: async (pubId) => {
      const r = await getOrUndefined(await models().PublicDeck.get({ id: pubId }));
      return r ? { id: r.id, owner: r.owner ?? '' } : undefined;
    },
    listImageIdsOfDecks: async (deckIds) => {
      const out: string[] = [];
      for (const deckId of deckIds) {
        const rows = await listAll((nextToken) =>
          models().ImageItem.listImageItemsByDeck({ deckId }, { limit: DEFAULT_PAGE_LIMIT, nextToken, selectionSet: ['id'] }),
        );
        out.push(...rows.map((r) => r.id));
      }
      return out;
    },
    listOwnedPublicImageIds: async (pubId, pd) => {
      const rows = await listAll((nextToken) =>
        models().PublicImage.listPublicImagesByDeck({ publicDeckId: pubId }, { limit: DEFAULT_PAGE_LIMIT, nextToken }),
      );
      return rows
        .filter((r) => r.owner && ownerSub(r.owner) === sub && isValidPublicImage({ ...r, owner: r.owner }, { id: pubId, owner: pd?.owner ?? r.owner }))
        .map((r) => r.id);
    },
    deleteImageRecord: async (id) => {
      const r = await getOrUndefined(await models().PublicImage.get({ id }));
      if (!r || !r.owner || ownerSub(r.owner) !== sub) return; // 無い / 他人名義のものは触らない
      unwrap(await models().PublicImage.delete({ id }));
    },
    removeObject,
    deletePublicDeck: async (id) => {
      unwrap(await models().PublicDeck.delete({ id }));
    },
    listOwnDeckRefs,
    clearDeckRefs: async (deckId) => {
      unwrap(await models().Deck.update({ id: deckId, publishedDeckId: null, pendingPublicId: null }));
    },
  };
}

/** 公開 ID を指定した取り消し(厳格・再実行可。M1)。S3 の失敗も致命 */
export async function unpublishPublicDeck(pubId: string): Promise<void> {
  try {
    await runUnpublish(await realDeps(), pubId);
  } catch (e) {
    throw toAppError(e);
  }
}

/** デッキの公開(または公開の途中状態)を取り消す。公開も pending も無ければ何もしない */
export async function unpublishDeck(deckId: string): Promise<void> {
  const st = await getPublishState(deckId);
  const pubId = st?.publishedDeckId ?? st?.pendingPublicId;
  if (!pubId) return;
  await unpublishPublicDeck(pubId);
}

// ---- 公開 ----
export async function publishDeck(deckId: string, nickname: string, onProgress: (done: number, total: number) => void = () => {}): Promise<void> {
  const nick = validateNickname(nickname);
  const { sub } = await getSession();
  const deckRow = await getOrUndefined(
    await models().Deck.get({ id: deckId }, { selectionSet: ['id', 'name', 'genre', 'publishedDeckId', 'pendingPublicId'] }),
  );
  if (!deckRow) throw new AppError('validation', 'クイズが見つかりません');

  const imageRows = await listAll((nextToken) => models().ImageItem.listImageItemsByDeck({ deckId }, { limit: DEFAULT_PAGE_LIMIT, nextToken }));
  const images: ImageRecord[] = imageRows.map(toImageRecord);
  const pinCount = images.reduce((n, i) => n + i.pins.length, 0);
  if (images.length < 1 || pinCount < 1) throw new AppError('validation', '画像とピンが1つ以上あるクイズだけ公開できます');
  if (images.length > PUBLISH_IMAGES_MAX) throw new AppError('validation', `公開できる画像は${PUBLISH_IMAGES_MAX}枚までです`);
  if (images.reduce((n, i) => n + (i.sizeBytes ?? 0), 0) > PUBLISH_BYTES_MAX) throw new AppError('validation', '画像の合計サイズが100MBを超えています');
  if (!deckRow.publishedDeckId) {
    const refs = await listOwnDeckRefs();
    if (refs.filter((r) => r.publishedDeckId).length >= PUBLISH_DECKS_MAX) {
      throw new AppError('validation', `公開できるクイズは${PUBLISH_DECKS_MAX}個までです`);
    }
  }

  // 公開 ID の予約(最初の書き込み)。クラッシュ後の再実行は同じ ID を使う
  let pubId = deckRow.publishedDeckId ?? deckRow.pendingPublicId ?? '';
  if (!pubId) {
    pubId = `pub-${sub}-${crypto.randomUUID()}`;
    unwrap(await models().Deck.update({ id: deckId, pendingPublicId: pubId }));
    const again = await getOrUndefined(await models().Deck.get({ id: deckId }, { selectionSet: ['id', 'pendingPublicId'] }));
    pubId = again?.pendingPublicId ?? pubId; // 別端末が先に予約していたらそちらを採用
  }
  const existing = await getOrUndefined(await models().PublicDeck.get({ id: pubId }));
  const firstTime = !existing; // 既存の公開コピーがあるときは、失敗しても生きたコピーを消さない(M2)

  try {
    await publishWork({ deckId, deckName: deckRow.name, genre: deckRow.genre ?? undefined, pubId, nick, images, pinCount, sub, onProgress });
    saveNickname(sub, nick);
  } catch (e) {
    if (!firstTime) throw toAppError(e);
    try {
      await unpublishPublicDeck(pubId); // 成功するまで pendingPublicId は残る
    } catch (cleanupErr) {
      console.error('公開の後始末に失敗しました', (cleanupErr as AppError).kind);
      throw new AppError('server', CLEANUP_FAILED_MSG, e);
    }
    throw toAppError(e);
  }
}

interface WorkArgs {
  deckId: string;
  deckName: string;
  genre?: string;
  pubId: string;
  nick: string;
  images: ImageRecord[];
  pinCount: number;
  sub: string;
  onProgress: (done: number, total: number) => void;
}

async function publishWork(a: WorkArgs): Promise<void> {
  const { pubId, images, sub } = a;
  const { identityId } = await getSession();
  const prefix = publishedPrefix(identityId, pubId);
  let done = 0;
  a.onProgress(0, images.length);

  await pool(images, 3, async (img) => {
    const path = await copyToPublished(img.id, pubId);
    const id = `${pubId}-${img.id}`;
    const fields = { name: img.name, mimeType: img.mimeType, storagePath: path, pins: serializePins(img.pins), createdMs: img.createdAt };
    const cur = await getOrUndefined(await models().PublicImage.get({ id }));
    if (cur) {
      if (!cur.owner || ownerSub(cur.owner) !== sub) throw new AppError('server', CONFLICT_MSG);
      unwrap(await models().PublicImage.update({ id, ...fields }));
    } else {
      const r = await models().PublicImage.create({ id, publicDeckId: pubId, sourceImageId: img.id, ...fields });
      if (r.errors?.length) {
        if (CONFLICT_ERROR_TYPE.test(r.errors[0].errorType ?? '')) throw new AppError('server', CONFLICT_MSG);
        throw toAppError(r.errors);
      }
    }
    a.onProgress(++done, images.length);
  });

  // 古い公開画像の掃除(再公開で画像が減った場合)。S3 は強い一貫性の一覧で、失敗は非致命
  const keepObjects = new Set(images.map((i) => `${prefix}${i.id}`));
  try {
    for (const o of await listAllObjects(prefix)) if (!keepObjects.has(o)) await removeObject(o);
  } catch (e) {
    console.warn('古い公開画像(S3)の掃除に失敗しました', (e as AppError).kind);
  }
  const keepIds = new Set(images.map((i) => `${pubId}-${i.id}`));
  const listed = await listAll((nextToken) =>
    models().PublicImage.listPublicImagesByDeck({ publicDeckId: pubId }, { limit: DEFAULT_PAGE_LIMIT, nextToken }),
  );
  for (const r of listed) {
    if (r.owner && ownerSub(r.owner) === sub && !keepIds.has(r.id) && isValidPublicImage({ ...r, owner: r.owner }, { id: pubId, owner: r.owner })) {
      unwrap(await models().PublicImage.delete({ id: r.id }));
    }
  }

  // コミット点: PublicDeck
  const deckFields = {
    name: a.deckName,
    authorName: a.nick,
    publishedAt: Date.now(),
    imageCount: images.length,
    pinCount: a.pinCount,
  };
  const g = genreForWrite(a.genre);
  const curDeck = await getOrUndefined(await models().PublicDeck.get({ id: pubId }));
  if (curDeck) {
    if (!curDeck.owner || ownerSub(curDeck.owner) !== sub) throw new AppError('server', CONFLICT_MSG);
    unwrap(await models().PublicDeck.update({ id: pubId, ...deckFields, genre: g }));
  } else {
    const r = await models().PublicDeck.create({ id: pubId, ...deckFields, ...(g ? { genre: g } : {}) });
    if (r.errors?.length) {
      if (CONFLICT_ERROR_TYPE.test(r.errors[0].errorType ?? '')) throw new AppError('server', CONFLICT_MSG);
      throw toAppError(r.errors);
    }
  }
  unwrap(await models().Deck.update({ id: a.deckId, publishedDeckId: pubId, pendingPublicId: null }));
}

// ---- 公開側の読み取り(他人のデータ。所有者照合を通ったものだけ) ----
export async function listPublicDecks(): Promise<PublicDeckInfo[]> {
  const rows = await listAll((nextToken) => models().PublicDeck.list({ limit: DEFAULT_PAGE_LIMIT, nextToken }));
  return rows
    .filter((r) => r.owner && isValidPublicDeck({ id: r.id, owner: r.owner }))
    .map(toPublicDeckInfo)
    .sort((a, b) => b.publishedAt - a.publishedAt);
}

export async function getPublicDeck(id: string): Promise<PublicDeckInfo | undefined> {
  const r = await getOrUndefined(await models().PublicDeck.get({ id }));
  if (!r || !r.owner || !isValidPublicDeck({ id: r.id, owner: r.owner })) return undefined;
  return toPublicDeckInfo(r);
}

export async function listPublicImages(publicDeckId: string): Promise<ImageRecord[]> {
  const deck = await getPublicDeck(publicDeckId);
  if (!deck) return [];
  const rows = await listAll((nextToken) =>
    models().PublicImage.listPublicImagesByDeck({ publicDeckId }, { limit: DEFAULT_PAGE_LIMIT, nextToken }),
  );
  return rows
    .filter((r) => r.owner && isValidPublicImage({ ...r, owner: r.owner }, { id: deck.id, owner: deck.owner }))
    .map(toPublicImageRecord)
    .sort((a, b) => a.createdAt - b.createdAt);
}
