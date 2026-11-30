// 純粋ロジックのテスト(ブラウザ・Amplify 不要)。実行: npm run test:logic
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AppError, CONFLICT_ERROR_TYPE, RejectedError, withRetry } from '../src/db/errors';
import { createWithClassification } from '../src/db/classify';
import { listAll } from '../src/db/paginate';
import { toPublicDeckInfo, toPublicImageRecord } from '../src/db/mappers';
import { normalizeGenre } from '../src/logic/genres';
import { findSameNameDeck } from '../src/logic/deckMatch';
import { buildImportPlan } from '../src/logic/importPlan';
import {
  buildCompletionRecord,
  canOfferLegacyDelete,
  isMigrationComplete,
  runMigration,
  type LegacyAnswer,
  type LegacyDeck,
  type LegacyImage,
  type LegacySource,
  type MigrationTarget,
  type NewAnswer,
  type NewDeck,
  type NewImage,
  type PutResult,
} from '../src/logic/migrate';
import { parsePins, sanitizePinsForImport, serializePins, validatePins } from '../src/logic/pins';
import { isMine, isValidPublicDeck, isValidPublicImage, ownerSub } from '../src/logic/publicCheck';
import { PUBLIC_NAME_DELETED, PUBLIC_NAME_UNKNOWN, resolvePublicDeckNames } from '../src/logic/publicNames';
import { computeOverall, perDeck, perGenre, weakPins } from '../src/logic/stats';
import { runUnpublish, type DeckRef, type UnpublishDeps } from '../src/logic/unpublishPlan';
import { validateHistoryRow, validateImportFile, validateNickname } from '../src/logic/validate';
import { mergeQuizItems } from '../src/logic/quizList';
import type { AnswerRecord, Deck, Pin, PublicDeckInfo } from '../src/types';

let passed = 0;
const tests: [string, () => void | Promise<void>][] = [];
const test = (name: string, fn: () => void | Promise<void>) => tests.push([name, fn]);

const throwsApp = (fn: () => unknown, re?: RegExp) =>
  assert.throws(fn, (e: unknown) => e instanceof AppError && (!re || re.test(e.message)));

// ---------------------------------------------------------------- pins
const fullPins: Pin[] = [
  { id: 'a', x: 0.5, y: 0.5, label: '右心房' },
  { id: 'b', x: 0.3, y: 0.4, label: '範囲', area: { x: 0.2, y: 0.3, w: 0.2, h: 0.2 } },
  { id: 'c', x: 0.5, y: 0.5, label: '矢印', note: '解説', span: { axis: 'v', from: 0.2, to: 0.8, at: 0.5 } },
  { id: 'd', x: 0.1, y: 0.1, label: '全部', note: 'n', area: { x: 0.05, y: 0.05, w: 0.1, h: 0.1 }, span: { axis: 'h', from: 0.1, to: 0.9, at: 0.3 } },
];

test('pins: 往復で全フィールドが保たれる', () => {
  const json = serializePins(fullPins);
  assert.deepEqual(validatePins(JSON.parse(json)), fullPins);
  const parsed = parsePins(json);
  assert.deepEqual(parsed.pins, fullPins);
  assert.equal(parsed.dropped, 0);
  // a.json() が二重エンコード/オブジェクトで返す場合
  assert.deepEqual(parsePins(JSON.stringify(json)).pins, fullPins);
  assert.deepEqual(parsePins(JSON.parse(json)).pins, fullPins);
});

test('pins: 不正は validatePins で throw、parsePins で捨てる', () => {
  throwsApp(() => validatePins('x'));
  throwsApp(() => validatePins([{ id: 'a', x: 0, y: 0, label: '' }]));
  throwsApp(() => validatePins([{ id: 'a', x: NaN, y: 0, label: 'a' }]));
  throwsApp(() => validatePins([{ id: 'a', x: 0, y: 0, label: 'a' }, { id: 'a', x: 0, y: 0, label: 'b' }]), /重複/);
  throwsApp(() => validatePins([{ id: 'a', x: 0, y: 0, label: 'a', span: { axis: 'z' } }]));
  throwsApp(() => validatePins(Array.from({ length: 201 }, (_, i) => ({ id: `p${i}`, x: 0, y: 0, label: 'a' }))), /上限200/);
  const r = parsePins([{ id: 'a', x: 0, y: 0, label: '' }, { id: 'b', x: 0.2, y: 2, label: 'ok', span: { axis: 'q' } }, 5]);
  assert.equal(r.dropped, 2);
  assert.deepEqual(r.pins, [{ id: 'b', x: 0.2, y: 1, label: 'ok' }]);
  assert.deepEqual(parsePins('not json'), { pins: [], dropped: 0 });
});

test('pins: シリアライズ後のバイト数上限', () => {
  const big = Array.from({ length: 150 }, (_, i) => ({ id: `p${i}`, x: 0, y: 0, label: 'a', note: 'あ'.repeat(2000) }));
  throwsApp(() => serializePins(big), /大きすぎ/);
  const small = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, x: 0, y: 0, label: 'a', note: 'あ'.repeat(2000) }));
  assert.ok(serializePins(small).length > 0);
});

test('N5: 読み取り時の切り詰め境界', () => {
  const many = Array.from({ length: 201 }, (_, i) => ({ id: `p${i}`, x: 0, y: 0, label: 'a' }));
  assert.equal(parsePins(many).pins.length, 200);
  assert.equal(parsePins(many).dropped, 1);
  assert.equal(parsePins(Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, x: 0, y: 0, label: 'a' }))).pins.length, 200);
  assert.equal(parsePins([{ id: 'a', x: 0, y: 0, label: 'a'.repeat(201) }]).pins[0].label.length, 200);
  assert.equal(parsePins([{ id: 'a', x: 0, y: 0, label: 'a'.repeat(200) }]).pins[0].label.length, 200);
  assert.equal(parsePins([{ id: 'a', x: 0, y: 0, label: 'a', note: 'n'.repeat(2001) }]).pins[0].note!.length, 2000);
  assert.equal(parsePins([{ id: 'a', x: 0, y: 0, label: 'a', note: 'n'.repeat(2000) }]).pins[0].note!.length, 2000);
  const base = { id: 'pub-u-1', owner: 'u::n', genre: null, publishedAt: 1, imageCount: 1, pinCount: 1 };
  assert.equal(toPublicDeckInfo({ ...base, name: 'n', authorName: 'あ'.repeat(21) }).authorName.length, 20);
  assert.equal(toPublicDeckInfo({ ...base, name: 'n', authorName: 'あ'.repeat(20) }).authorName.length, 20);
  assert.equal(toPublicDeckInfo({ ...base, name: 'd'.repeat(101), authorName: 'a' }).name.length, 100);
  assert.equal(toPublicDeckInfo({ ...base, name: 'd'.repeat(100), authorName: 'a' }).name.length, 100);
  const img = { id: 'x', publicDeckId: 'pub-u-1', mimeType: 'image/png', storagePath: 'published/i/pub-u-1/s', pins: [], createdMs: 1 };
  assert.equal(toPublicImageRecord({ ...img, name: 'i'.repeat(201) }).name.length, 200);
  assert.equal(toPublicImageRecord({ ...img, name: 'i'.repeat(200) }).name.length, 200);
  const info = toPublicDeckInfo({ ...base, name: 'n', authorName: 'a' });
  assert.equal(info.ownerSub, 'u');
});

// ---------------------------------------------------------------- stats
test('stats: locate 履歴も従来どおり集計し、pub- ID は自分のデッキと混ざらない', () => {
  const h: AnswerRecord[] = [
    { deckId: 'd1', imageId: 'i', pinId: 'p', mode: 'locate', correct: true, timestamp: 1 },
    { deckId: 'd1', imageId: 'i', pinId: 'p', mode: 'identify', format: 'typed', correct: false, timestamp: 2 },
    { deckId: 'pub-u-1', imageId: 'x', pinId: 'q', mode: 'identify', correct: false, timestamp: 3, isPublicDeck: true },
  ];
  assert.deepEqual(computeOverall(h), { correct: 1, total: 3, accuracy: 1 / 3 });
  const per = perDeck(h);
  assert.equal(per.get('d1')!.total, 2);
  assert.equal(per.get('pub-u-1')!.total, 1);
  const g = perGenre(h, (id) => (id === 'd1' ? '解剖学' : '未分類'));
  assert.equal(g.get('解剖学')!.total, 2);
  assert.equal(weakPins(h).length, 2);
});

// ---------------------------------------------------------------- listAll
test('listAll: 250 件 / 3 ページ、途中エラー、ページ上限', async () => {
  const all = Array.from({ length: 250 }, (_, i) => i);
  let calls = 0;
  const out = await listAll<number>(async (t) => {
    calls++;
    const start = t ? Number(t) : 0;
    const next = start + 100;
    return { data: all.slice(start, next), nextToken: next < 250 ? String(next) : null };
  });
  assert.deepEqual(out, all);
  assert.equal(calls, 3);
  await assert.rejects(
    listAll<number>(async (t) => (t ? { data: null, errors: [{ errorType: 'Boom', message: 'x' }] } : { data: [1], nextToken: 'n' })),
    (e: unknown) => e instanceof AppError,
  );
  await assert.rejects(
    listAll<number>(async () => ({ data: [1], nextToken: 'forever' }), 5),
    (e: unknown) => e instanceof AppError && e.message === '件数が多すぎて取得できません',
  );
});

test('withRetry: network は再試行、validation は再試行しない', async () => {
  let n = 0;
  const r = await withRetry(
    async () => {
      if (++n < 3) throw new TypeError('Failed to fetch');
      return 'ok';
    },
    { delays: [1, 1] },
  );
  assert.equal(r, 'ok');
  assert.equal(n, 3);
  let m = 0;
  await assert.rejects(withRetry(async () => { m++; throw new AppError('validation', 'x'); }, { delays: [1, 1] }));
  assert.equal(m, 1);
});

// ---------------------------------------------------------------- import
const sampleFiles = ['osteo-cervical-deck', 'heart-deck', 'wrist-deck'];
test('validateImportFile: サンプル 3 つが通る', () => {
  for (const n of sampleFiles) {
    const json = JSON.parse(readFileSync(new URL(`../samples/${n}.json`, import.meta.url), 'utf8'));
    const f = validateImportFile(json);
    assert.ok(f.decks.length > 0 && f.images.length > 0, n);
    const plan = buildImportPlan(f, (() => { let i = 0; return () => `new-${i++}`; })());
    assert.equal(plan.decks.length, f.decks.length);
    assert.equal(plan.images.length, f.images.length);
  }
});

const goodFile = () => ({
  version: 1,
  exportedAt: 1,
  decks: [{ id: 'd1', name: 'デッキ', createdAt: 1, genre: '骨学' }],
  images: [{ id: 'i1', deckId: 'd1', name: '画像', mimeType: 'image/png', pins: [{ id: 'p1', x: 0.5, y: 0.5, label: 'a' }], createdAt: 1, dataUrl: 'data:image/png;base64,AAAA' }],
  history: [{ deckId: 'd1', imageId: 'i1', pinId: 'p1', mode: 'identify', correct: true, timestamp: 5 }],
});

test('validateImportFile: 不正なファイルは拒否', () => {
  assert.ok(validateImportFile(goodFile()));
  const mut = (f: (o: ReturnType<typeof goodFile>) => void) => {
    const o = goodFile();
    f(o);
    return o;
  };
  throwsApp(() => validateImportFile(null));
  throwsApp(() => validateImportFile(mut((o) => { (o as { version: number }).version = 2; })));
  throwsApp(() => validateImportFile({ version: 1, decks: [], images: [] }));
  throwsApp(() => validateImportFile(mut((o) => { o.decks[0].name = 'あ'.repeat(101); })), /クイズ名/);
  throwsApp(() => validateImportFile(mut((o) => { o.images[0].name = 'あ'.repeat(201); })), /画像名/);
  throwsApp(() => validateImportFile(mut((o) => { o.images[0].mimeType = 'image/gif'; })));
  throwsApp(() => validateImportFile(mut((o) => { o.images[0].dataUrl = 'data:image/gif;base64,AAAA'; })));
  throwsApp(() => validateImportFile(mut((o) => { o.images[0].dataUrl = 'data:image/jpeg;base64,AAAA'; })), /一致/);
  throwsApp(() => validateImportFile(mut((o) => { o.images[0].pins = [{ id: 'p', x: 0, y: 0, label: '' }]; })));
  throwsApp(() => validateImportFile(mut((o) => { (o.history[0] as { mode: string }).mode = 'x'; })), /履歴/);
  throwsApp(() => validateImportFile(mut((o) => { o.images[0].dataUrl = 'data:image/png;base64,' + 'A'.repeat(14_000_000); })), /10MB/);
  // 不正な area/span は従来どおり捨てられる(ファイルは拒否されない)
  const f = mut((o) => { (o.images[0].pins[0] as Pin).span = { axis: 'v', from: 0.9, to: 0.1, at: 0.5 }; });
  assert.equal(validateImportFile(f).images[0].pins[0].span, undefined);
  assert.deepEqual(sanitizePinsForImport([{ id: 'a', x: 0, y: 0, label: 'a', area: { x: 2, y: 0, w: 1, h: 1 } }])[0].area, undefined);
  assert.equal(normalizeGenre('未分類'), undefined);
});

test('buildImportPlan: すべて新 ID、履歴は張り替え、対応のない履歴は落ちる', () => {
  const f = validateImportFile({
    ...goodFile(),
    history: [
      ...goodFile().history,
      { deckId: 'zz', imageId: 'i1', pinId: 'p1', mode: 'identify', correct: true, timestamp: 5 },
      { deckId: 'd1', imageId: 'i1', pinId: 'nope', mode: 'locate', correct: false, timestamp: 5 },
    ],
  });
  let n = 0;
  const plan = buildImportPlan(f, () => `n${n++}`);
  const ids = [...plan.decks.map((d) => d.id), ...plan.images.map((i) => i.id), ...plan.images.flatMap((i) => i.pins.map((p) => p.id))];
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((i) => i.startsWith('n')));
  assert.equal(plan.history.length, 1);
  assert.equal(plan.history[0].deckId, plan.decks[0].id);
  assert.equal(plan.history[0].imageId, plan.images[0].id);
  assert.equal(plan.history[0].pinId, plan.images[0].pins[0].id);
  assert.equal(plan.skippedHistory, 2);
});

test('nickname 検証', () => {
  assert.equal(validateNickname('  たろう '), 'たろう');
  throwsApp(() => validateNickname(''));
  throwsApp(() => validateNickname('あ'.repeat(21)));
  assert.equal(validateNickname('あ'.repeat(20)).length, 20);
  throwsApp(() => validateNickname('a@example.com'), /@/);
  throwsApp(() => validateNickname('a\u0007b'));
});

test('validateHistoryRow 境界', () => {
  const ok = { deckId: 'd', imageId: 'i', pinId: 'p', mode: 'identify', correct: true, timestamp: 1000 };
  const now = 1_000_000;
  assert.equal(validateHistoryRow({ ...ok, timestamp: 5 }, now), true);
  assert.equal(validateHistoryRow({ ...ok, mode: 'locate' }, now), true);
  assert.equal(validateHistoryRow({ ...ok, format: 'typed' }, now), true);
  assert.equal(validateHistoryRow({ ...ok, deckId: '' }, now), false);
  assert.equal(validateHistoryRow({ ...ok, deckId: 'a'.repeat(201) }, now), false);
  assert.equal(validateHistoryRow({ ...ok, deckId: 'a'.repeat(200) }, now), true);
  assert.equal(validateHistoryRow({ ...ok, mode: 'x' }, now), false);
  assert.equal(validateHistoryRow({ ...ok, format: 'y' }, now), false);
  assert.equal(validateHistoryRow({ ...ok, correct: 'true' }, now), false);
  assert.equal(validateHistoryRow({ ...ok, timestamp: now + 2 * 86_400_000 }, now), false);
  assert.equal(validateHistoryRow({ ...ok, timestamp: NaN }, now), false);
  assert.equal(validateHistoryRow(null, now), false);
});

// ---------------------------------------------------------------- public checks
test('isValidPublicDeck / isValidPublicImage / isMine', () => {
  const deck = { id: 'pub-sub1-uuid', owner: 'sub1::user' };
  assert.equal(ownerSub(deck.owner), 'sub1');
  assert.equal(isValidPublicDeck(deck), true);
  assert.equal(isValidPublicDeck({ id: 'pub-sub2-uuid', owner: 'sub1::user' }), false);
  assert.equal(isValidPublicDeck({ id: 'x', owner: 'sub1::user' }), false);
  const img = { id: 'pub-sub1-uuid-img1', owner: deck.owner, publicDeckId: deck.id, sourceImageId: 'img1', storagePath: 'published/ap:1/pub-sub1-uuid/img1' };
  assert.equal(isValidPublicImage(img, deck), true);
  assert.equal(isValidPublicImage({ ...img, owner: 'sub2::u' }, deck), false);
  assert.equal(isValidPublicImage({ ...img, id: 'other-img1' }, deck), false);
  assert.equal(isValidPublicImage({ ...img, publicDeckId: 'pub-sub1-zzz' }, deck), false);
  assert.equal(isValidPublicImage({ ...img, storagePath: 'published/ap:1/pub-sub1-uuid/other' }, deck), false);
  assert.equal(isValidPublicImage({ ...img, storagePath: 'private-images/ap:1/pub-sub1-uuid/img1' }, deck), false);
  assert.equal(isValidPublicImage({ ...img, storagePath: 'published/../x/pub-sub1-uuid/img1' }, deck), false);
  assert.equal(isMine({ ownerSub: 'sub1' }, 'sub1'), true);
  assert.equal(isMine({ ownerSub: 'sub1' }, 'sub2'), false);
});

test('N6: 統計の公開デッキ名の解決', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const fetched = new Map<string, { name: string } | undefined>([['a', { name: '心臓' }], ['b', undefined]]);
  const m = resolvePublicDeckNames(ids, fetched, 2);
  assert.equal(m.get('a')!.label, '「心臓」(公開クイズ)');
  assert.equal(m.get('b')!.label, PUBLIC_NAME_DELETED);
  assert.equal(m.get('c')!.label, PUBLIC_NAME_UNKNOWN);
  assert.equal(m.get('d')!.label, '公開クイズ(名前未取得)');
  // cap を超えた id は、たとえ fetched に入っていても削除済みとは表示しない
  const m2 = resolvePublicDeckNames(['x', 'y'], new Map([['y', undefined]]), 1);
  assert.equal(m2.get('y')!.status, 'unknown');
});

// ---------------------------------------------------------------- migration
const SUB = 'sub-1';
const blob = (n = 10) => new Blob([new Uint8Array(n)], { type: 'image/png' });

function legacyData() {
  const decks: LegacyDeck[] = [
    { id: 'd1', name: '心臓', createdAt: 1, genre: '解剖学' },
    { id: 'd2', name: '骨', createdAt: 2 },
  ];
  const images: LegacyImage[] = [
    { id: 'i1', deckId: 'd1', name: 'a.png', blob: blob(), mimeType: 'image/png', pins: fullPins, createdAt: 3 },
    { id: 'i2', deckId: 'd2', name: 'b.png', blob: blob(20), mimeType: 'image/png', pins: [{ id: 'q', x: 0.1, y: 0.1, label: 'x' }], createdAt: 4 },
  ];
  const history: LegacyAnswer[] = [
    { id: 1, deckId: 'd1', imageId: 'i1', pinId: 'a', mode: 'identify', format: 'choice', correct: true, timestamp: 10 },
    { id: 2, deckId: 'd1', imageId: 'i1', pinId: 'b', mode: 'locate', correct: false, timestamp: 11 },
  ];
  return { decks, images, history };
}

const makeSource = (d: ReturnType<typeof legacyData>): LegacySource => ({
  listDecks: async () => d.decks,
  listImageKeys: async () => d.images.map((i) => i.id),
  getImage: async (k) => d.images.find((i) => i.id === k),
  listHistory: async () => d.history,
});

class FakeTarget implements MigrationTarget {
  decks = new Map<string, NewDeck>();
  images = new Map<string, { meta: NewImage; blob: Blob }>();
  history = new Map<string, NewAnswer>();
  /** GSI の遅延を再現: listExistingIds は空を返す */
  lagging = false;
  failImage?: (m: NewImage) => unknown;
  /** create が失敗したときの分類 */
  conflictDecks = new Set<string>();
  async listExistingIds() {
    if (this.lagging) return { decks: new Set<string>(), images: new Set<string>(), history: new Set<string>() };
    return { decks: new Set(this.decks.keys()), images: new Set(this.images.keys()), history: new Set(this.history.keys()) };
  }
  async putDeck(d: NewDeck): Promise<PutResult> {
    if (this.conflictDecks.has(d.id)) throw new RejectedError('この ID は使用できません');
    if (this.decks.has(d.id)) return 'exists';
    this.decks.set(d.id, d);
    return 'created';
  }
  async putImage(meta: NewImage, b: Blob): Promise<PutResult> {
    const e = this.failImage?.(meta);
    if (e) throw e;
    if (this.images.has(meta.id)) return 'exists';
    this.images.set(meta.id, { meta, blob: b });
    return 'created';
  }
  async putAnswer(a: NewAnswer): Promise<PutResult> {
    if (this.history.has(a.id)) return 'exists';
    this.history.set(a.id, a);
    return 'created';
  }
}

test('migration (a)(b) 全件作成・ID・ピン全フィールド・2 回目は何も作らない', async () => {
  const d = legacyData();
  const t = new FakeTarget();
  const r = await runMigration(makeSource(d), t, SUB);
  assert.deepEqual(r.created, { decks: 2, images: 2, history: 2 });
  assert.equal(r.failures.length + r.rejected.length, 0);
  assert.ok([...t.decks.keys()].every((k) => k.startsWith(`${SUB}-`)));
  assert.deepEqual(t.images.get(`${SUB}-i1`)!.meta.pins, fullPins);
  assert.equal(t.images.get(`${SUB}-i2`)!.meta.sizeBytes, 20); // sizeBytes の伝播
  assert.equal(t.decks.get(`${SUB}-d1`)!.genre, '解剖学');
  assert.equal(t.decks.get(`${SUB}-d2`)!.genre, undefined);
  assert.equal(t.history.get(`${SUB}-h-2`)!.mode, 'locate');
  assert.equal(t.history.get(`${SUB}-h-1`)!.deckId, `${SUB}-d1`);
  assert.equal(isMigrationComplete(r), true);
  const r2 = await runMigration(makeSource(d), t, SUB);
  assert.deepEqual(r2.created, { decks: 0, images: 0, history: 0 });
  assert.deepEqual(r2.existing, { decks: 2, images: 2, history: 2 });
  assert.equal(t.decks.size, 2);
});

test('migration (c) 一時失敗 → 完了記録なし → 再実行で不足分だけ作る', async () => {
  const d = legacyData();
  const t = new FakeTarget();
  t.failImage = (m) => (m.id === `${SUB}-i2` ? new AppError('network', '通信に失敗しました') : undefined);
  const r = await runMigration(makeSource(d), t, SUB);
  assert.equal(r.failures.length, 1);
  assert.equal(r.rejected.length, 0);
  assert.equal(isMigrationComplete(r), false);
  assert.equal(canOfferLegacyDelete(r), false);
  t.failImage = undefined;
  const r2 = await runMigration(makeSource(d), t, SUB);
  assert.deepEqual(r2.created, { decks: 0, images: 1, history: 0 });
  assert.equal(isMigrationComplete(r2), true);
  assert.equal(buildCompletionRecord(r2, 5).images, 2);
});

test('migration (d) 別の sub では ID が衝突しない', async () => {
  const d = legacyData();
  const t = new FakeTarget();
  await runMigration(makeSource(d), t, 'a');
  await runMigration(makeSource(d), t, 'b');
  assert.equal(t.decks.size, 4);
  assert.equal(t.images.size, 4);
});

test('migration (e) 10MB 超・許可外 MIME・親デッキなしは rejected、他は進む', async () => {
  const d = legacyData();
  d.images.push(
    { id: 'big', deckId: 'd1', name: 'big', blob: new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]), mimeType: 'image/png', pins: [], createdAt: 1 },
    { id: 'gif', deckId: 'd1', name: 'gif', blob: blob(), mimeType: 'image/gif', pins: [], createdAt: 1 },
    { id: 'orphan', deckId: 'none', name: 'orphan', blob: blob(), mimeType: 'image/png', pins: [], createdAt: 1 },
  );
  const t = new FakeTarget();
  const r = await runMigration(makeSource(d), t, SUB);
  assert.equal(r.rejected.length, 3);
  assert.ok(r.rejected.every((x) => x.reason.length > 0));
  assert.equal(r.created.images, 2);
  assert.equal(isMigrationComplete(r), true);
  assert.equal(canOfferLegacyDelete(r), false);
  assert.equal(buildCompletionRecord(r, 1).rejected, 3);
});

test('migration (f) 孤立した履歴は skipped で完了を妨げない', async () => {
  const d = legacyData();
  d.history.push({ id: 3, deckId: 'gone', imageId: 'i1', pinId: 'a', mode: 'identify', correct: true, timestamp: 1 });
  d.history.push({ id: 4, deckId: 'd1', imageId: 'gone', pinId: 'a', mode: 'identify', correct: true, timestamp: 1 });
  d.history.push({ id: 5, deckId: 'd1', imageId: 'i1', pinId: 'a', mode: 'bad' as never, correct: true, timestamp: 1 });
  const t = new FakeTarget();
  const r = await runMigration(makeSource(d), t, SUB);
  assert.equal(r.skipped.history, 3);
  assert.equal(r.created.history, 2);
  assert.equal(isMigrationComplete(r), true);
  assert.equal(canOfferLegacyDelete(r), true);
});

test('migration (g) GSI が遅れて existing が空でも重複せず完了する', async () => {
  const d = legacyData();
  const t = new FakeTarget();
  await runMigration(makeSource(d), t, SUB);
  t.lagging = true;
  const r = await runMigration(makeSource(d), t, SUB);
  assert.deepEqual(r.created, { decks: 0, images: 0, history: 0 });
  assert.deepEqual(r.existing, { decks: 2, images: 2, history: 2 });
  assert.equal(isMigrationComplete(r), true);
  assert.equal(t.decks.size, 2);
});

test('migration (h) label 空のピンは当該ピンだけ捨てられ droppedPins に数える', async () => {
  const d = legacyData();
  d.images[0].pins = [{ id: 'ok', x: 0.1, y: 0.1, label: 'ok' }, { id: 'ng', x: 0.1, y: 0.1, label: '' }];
  const t = new FakeTarget();
  const r = await runMigration(makeSource(d), t, SUB);
  assert.equal(r.droppedPins, 1);
  assert.equal(r.created.images, 2);
  assert.deepEqual(t.images.get(`${SUB}-i1`)!.meta.pins.map((p) => p.id), ['ok']);
});

test('migration (i) 他人名義の先取りは rejected', async () => {
  const d = legacyData();
  const t = new FakeTarget();
  t.conflictDecks.add(`${SUB}-d1`);
  const r = await runMigration(makeSource(d), t, SUB);
  assert.equal(r.rejected.filter((x) => x.kind === 'deck').length, 1);
  assert.equal(r.failures.length, 0);
  assert.equal(t.decks.has(`${SUB}-d1`), false);
});

test('migration (j) 一時障害は rejected にならない(CONFLICT のときだけ get で分類)', async () => {
  assert.ok(CONFLICT_ERROR_TYPE.test('DynamoDB:ConditionalCheckFailedException'));
  assert.ok(!CONFLICT_ERROR_TYPE.test('Lambda:Unhandled'));
  const d = legacyData();
  const t = new FakeTarget();
  t.failImage = (m) => (m.id === `${SUB}-i1` ? new AppError('server', 'サーバーでエラーが発生しました', undefined, 'InternalFailure') : undefined);
  const r = await runMigration(makeSource(d), t, SUB);
  assert.equal(r.rejected.length, 0);
  assert.equal(r.failures.length, 1);
  assert.equal(isMigrationComplete(r), false);
  t.failImage = undefined;
  const r2 = await runMigration(makeSource(d), t, SUB);
  assert.equal(r2.created.images, 1);
  assert.equal(isMigrationComplete(r2), true);
});

test('migration: 画像のピンが 200 超は rejected、名前が長いだけなら切り詰め', async () => {
  const d = legacyData();
  d.images[0].pins = Array.from({ length: 201 }, (_, i) => ({ id: `p${i}`, x: 0, y: 0, label: 'a' }));
  d.decks[1].name = 'あ'.repeat(150);
  const t = new FakeTarget();
  const r = await runMigration(makeSource(d), t, SUB);
  assert.equal(r.rejected.length, 1);
  assert.equal([...t.decks.get(`${SUB}-d2`)!.name].length, 100);
});

test('createWithClassification: created / exists / rejected / 一時障害は throw', async () => {
  const ok = async () => ({ data: {} });
  const conflict = async () => ({ data: null, errors: [{ errorType: 'DynamoDB:ConditionalCheckFailedException', message: 'x' }] });
  const readable = async () => ({ data: { id: 'x' } });
  const unreadable = async () => ({ data: null, errors: [{ errorType: 'Unauthorized', message: 'x' }] });
  assert.equal(await createWithClassification(ok, readable), 'created');
  assert.equal(await createWithClassification(conflict, readable), 'exists');
  await assert.rejects(createWithClassification(conflict, unreadable), (e: unknown) => e instanceof RejectedError);
  await assert.rejects(createWithClassification(conflict, async () => ({ data: null })), (e: unknown) => e instanceof RejectedError);
  // 一時障害(ConditionalCheckFailed 以外)は get に進まず throw(rejected にならない)
  let gets = 0;
  await assert.rejects(
    createWithClassification(async () => ({ data: null, errors: [{ errorType: 'InternalFailure', message: 'x' }] }), async () => (gets++, { data: null })),
    (e: unknown) => e instanceof AppError && !(e instanceof RejectedError),
  );
  assert.equal(gets, 0);
});

// ---------------------------------------------------------------- unpublish ordering
const PUB = 'pub-me-uuid';
function makeDeps(opts: { failImageRecord?: boolean; failRemove?: () => boolean; failDeleteDeck?: boolean } = {}) {
  const calls: string[] = [];
  const st = {
    objects: [`published/ap:1/${PUB}/img1`, `published/ap:1/${PUB}/img2`],
    publicDeck: true,
    images: new Set([`${PUB}-img1`, `${PUB}-img2`, `${PUB}-gone`]),
    refs: [{ id: 'deck1', publishedDeckId: undefined, pendingPublicId: PUB } as DeckRef],
  };
  const deps: UnpublishDeps = {
    sub: 'me',
    listObjects: async () => (calls.push('listObjects'), [...st.objects]),
    getPublicDeck: async () => (calls.push('getPublicDeck'), st.publicDeck ? { id: PUB, owner: 'me::u' } : undefined),
    listImageIdsOfDecks: async () => ['img1'],
    listOwnedPublicImageIds: async () => [...st.images],
    deleteImageRecord: async (id) => {
      calls.push('deleteImage');
      if (opts.failImageRecord) throw new AppError('server', 'x');
      st.images.delete(id);
    },
    removeObject: async (p) => {
      calls.push('removeObject');
      if (opts.failRemove?.()) throw new AppError('storage', 'x');
      st.objects = st.objects.filter((o) => o !== p);
    },
    deletePublicDeck: async () => {
      calls.push('deletePublicDeck');
      if (opts.failDeleteDeck) throw new AppError('server', 'x');
      st.publicDeck = false;
    },
    listOwnDeckRefs: async () => (calls.push('listOwnDeckRefs'), st.refs.map((r) => ({ ...r }))),
    clearDeckRefs: async () => {
      calls.push('clearDeckRefs');
      st.refs = [];
    },
  };
  return { deps, st, calls };
}

test('M1: 取り消しの順序(S3 一覧が最初、参照クリアが最後)', async () => {
  const { deps, st, calls } = makeDeps();
  await runUnpublish(deps, PUB);
  assert.equal(calls[0], 'listObjects');
  const idx = (n: string) => calls.lastIndexOf(n);
  assert.ok(idx('deleteImage') < calls.indexOf('removeObject'));
  assert.ok(idx('removeObject') < calls.indexOf('deletePublicDeck'));
  assert.ok(calls.indexOf('deletePublicDeck') < calls.indexOf('clearDeckRefs'));
  assert.equal(calls[calls.length - 1], 'clearDeckRefs');
  assert.equal(st.objects.length, 0);
  assert.equal(st.images.size, 0);
  assert.equal(st.refs.length, 0);
});

test('M1: 画像レコード削除の失敗は S3 削除より前で止まる', async () => {
  const { deps, calls, st } = makeDeps({ failImageRecord: true });
  await assert.rejects(runUnpublish(deps, PUB));
  assert.ok(!calls.includes('removeObject'));
  assert.ok(!calls.includes('clearDeckRefs'));
  assert.equal(st.refs.length, 1);
});

test('M1/M2: S3 削除の失敗は PublicDeck 削除・参照クリアの前で止まり、再実行で 0 件になる', async () => {
  let fail = true;
  const { deps, calls, st } = makeDeps({ failRemove: () => fail });
  await assert.rejects(runUnpublish(deps, PUB));
  assert.ok(!calls.includes('deletePublicDeck'));
  assert.ok(!calls.includes('clearDeckRefs'));
  assert.equal(st.refs.length, 1); // UI はまだ公開中/中途半端と表示でき、再実行できる
  assert.equal(st.objects.length, 2);
  fail = false;
  await runUnpublish(deps, PUB);
  assert.equal(st.objects.length, 0);
  assert.equal(st.publicDeck, false);
  assert.equal(st.refs.length, 0);
});

test('M1: PublicDeck が既に無くても S3 と参照を片付ける。他人・不正な ID は拒否', async () => {
  const { deps, st } = makeDeps();
  st.publicDeck = false;
  await runUnpublish(deps, PUB);
  assert.equal(st.objects.length, 0);
  assert.equal(st.refs.length, 0);
  await assert.rejects(runUnpublish(deps, 'pub-other-uuid'));
  const other = makeDeps();
  other.deps.getPublicDeck = async () => ({ id: PUB, owner: 'someone::u' });
  await assert.rejects(runUnpublish(other.deps, PUB));
  assert.equal(other.st.objects.length, 2);
});

test('mergeQuizItems: 自分の公開コピーを除き、ジャンル→名前順に並べる', () => {
  const pubInfo = (id: string, name: string, ownerSubV: string, genre?: string): PublicDeckInfo => ({
    id, name, genre, authorName: 'みんな太郎', publishedAt: 1, imageCount: 1, pinCount: 3, owner: `${ownerSubV}::u`, ownerSub: ownerSubV,
  });
  const own: Deck[] = [
    { id: 'o1', name: 'b心臓', createdAt: 1, genre: '解剖学', publishedDeckId: 'pub-me-1' },
    { id: 'o2', name: 'a未分類', createdAt: 1 },
    { id: 'o3', name: 'a骨', createdAt: 1, genre: '骨学' },
  ];
  const pub = [pubInfo('pub-me-1', 'b心臓', 'me', '解剖学'), pubInfo('pub-x-1', 'a肺', 'x', '解剖学'), pubInfo('pub-me-2', '別コピー', 'me')];
  const r = mergeQuizItems(own, { o1: 2, o3: 1 }, pub, 'me');
  assert.deepEqual(r.map((i) => i.id), ['pub-x-1', 'o1', 'o3', 'o2']);
  assert.equal(r[0].isPublic, true);
  assert.equal(r[0].authorName, 'みんな太郎');
  assert.equal(r[0].pinCount, 3);
  assert.equal(r[1].isPublic, false);
  assert.equal(r[3].pinCount, 0);
  // publishedDeckId だけが手がかり(ownerSub 不一致)でも除外される
  assert.deepEqual(mergeQuizItems(own, {}, [pubInfo('pub-me-1', 'x', 'other')], 'zzz').map((i) => i.id).includes('pub-me-1'), false);
});

test('findSameNameDeck: 空白・全角半角を無視し、複数なら最古', () => {
  const ds = [
    { id: 'a', name: '心臓 ', createdAt: 5 },
    { id: 'b', name: '心臓', createdAt: 2 },
    { id: 'c', name: '骨1', createdAt: 1 },
  ];
  assert.equal(findSameNameDeck(ds, '心臓')?.id, 'b');
  assert.equal(findSameNameDeck(ds, '  心臓  ')?.id, 'b');
  assert.equal(findSameNameDeck(ds, '骨１')?.id, 'c');
  assert.equal(findSameNameDeck(ds, '肺'), undefined);
});
test('buildImportPlan: 同名の既存クイズへ追加(新クイズなし・createdAtは時刻+連番・履歴は既存IDへ)', () => {
  const f = validateImportFile({
    version: 1, exportedAt: 1,
    decks: [{ id: 'd1', name: '心臓', createdAt: 1 }, { id: 'd2', name: '肺', createdAt: 1 }],
    images: [
      { id: 'i1', deckId: 'd1', name: 'a', mimeType: 'image/png', pins: [{ id: 'p', x: 1, y: 1, label: 'x' }], createdAt: 999, dataUrl: 'data:image/png;base64,AA==' },
      { id: 'i2', deckId: 'd1', name: 'b', mimeType: 'image/png', pins: [], createdAt: 1, dataUrl: 'data:image/png;base64,AA==' },
      { id: 'i3', deckId: 'd2', name: 'c', mimeType: 'image/png', pins: [], createdAt: 7, dataUrl: 'data:image/png;base64,AA==' },
    ],
    history: [{ deckId: 'd1', imageId: 'i1', pinId: 'p', mode: 'identify', correct: true, timestamp: 1 }],
  });
  let n = 0;
  const plan = buildImportPlan(f, () => `n{n++}`, { find: (nm) => (nm === '心臓' ? { id: 'EX', name: '心臓' } : undefined), now: 1000 });
  assert.equal(plan.decks.length, 1);
  assert.equal(plan.decks[0].name, '肺');
  assert.deepEqual(plan.images.slice(0, 2).map((i) => [i.deckId, i.createdAt]), [['EX', 1000], ['EX', 1001]]);
  assert.equal(plan.images[2].createdAt, 7);
  assert.deepEqual(plan.merged, [{ deckId: 'EX', name: '心臓', images: 2 }]);
  assert.equal(plan.history.length, 1);
  assert.equal(plan.history[0].deckId, 'EX');
});
// ---------------------------------------------------------------- run
for (const [name, fn] of tests) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (e) {
    console.error(`FAIL ${name}\n  ${(e as Error).stack?.split('\n').slice(0, 6).join('\n  ')}`);
    process.exitCode = 1;
  }
}
console.log(`\n${passed}/${tests.length} passed`);
