import type { AnswerRecord, Deck, ImageRecord } from '../types';
import { validateDeckName, validateGenre, validateHistoryRow, validateImageFile, validateImageName } from '../logic/validate';
import { serializePins } from '../logic/pins';
import { pool } from '../logic/pool';
import type { NewAnswer, NewDeck, NewImage } from '../logic/migrate';
import { getClient, getOrUndefined, getSession } from './amplify';
import { AppError, unwrap } from './errors';
import { genreForWrite, toAnswer, toDeck, toImageRecord, truncate } from './mappers';
import { DEFAULT_PAGE_LIMIT, listAll } from './paginate';
import { unpublishDeck } from './publish';
import { privatePath, removeObject, uploadImage } from './storage';
import { IMAGE_NAME_MAX } from '../logic/limits';

export const newId = () => crypto.randomUUID();

const models = () => getClient().models;
const sub = async () => (await getSession()).sub;

// ---- デッキ ----
export async function listDecks(): Promise<Deck[]> {
  const userKey = await sub();
  const rows = await listAll((nextToken) => models().Deck.listDecksByUser({ userKey }, { limit: DEFAULT_PAGE_LIMIT, nextToken }));
  return rows.map(toDeck).sort((a, b) => a.createdAt - b.createdAt);
}

export async function getDeck(id: string): Promise<Deck | undefined> {
  const r = await getOrUndefined(await models().Deck.get({ id }));
  return r ? toDeck(r) : undefined;
}

export async function addDeck(name: string, genre?: string): Promise<Deck> {
  const n = validateDeckName(name);
  const g = validateGenre(genre);
  const userKey = await sub();
  const id = newId();
  const createdMs = Date.now();
  unwrap(await models().Deck.create({ id, userKey, name: n, ...(g ? { genre: g } : {}), createdMs }));
  return { id, name: n, createdAt: createdMs, ...(g ? { genre: g } : {}) };
}

export async function updateDeck(deck: Deck): Promise<void> {
  const name = validateDeckName(deck.name);
  const genre = validateGenre(deck.genre);
  // publishedDeckId は publish.ts だけが書く
  unwrap(await models().Deck.update({ id: deck.id, name, genre: genreForWrite(genre) }));
}

/** 公開デッキの取り消し→画像・履歴→デッキの順に消す(親を最後)。途中で失敗しても再実行できる */
export async function deleteDeck(id: string): Promise<void> {
  await unpublishDeck(id);
  const images = await listImages(id);
  await pool(images, 8, (i) => deleteImageRecordAndObject(i));
  const userKey = await sub();
  const history = await listAll((nextToken) =>
    models().AnswerRecord.listAnswersByUserAndDeck({ userKey, deckId: { eq: id } }, { limit: DEFAULT_PAGE_LIMIT, nextToken, selectionSet: ['id'] }),
  );
  await pool(history, 8, async (h) => void unwrap(await models().AnswerRecord.delete({ id: h.id })));
  unwrap(await models().Deck.delete({ id }));
}

/** 公開処理を伴わないデッキ削除(取り込みの取り消し用) */
export async function deleteDeckRecordOnly(id: string): Promise<void> {
  unwrap(await models().Deck.delete({ id }));
}

// ---- 画像 ----
export async function listImages(deckId: string): Promise<ImageRecord[]> {
  const rows = await listAll((nextToken) => models().ImageItem.listImageItemsByDeck({ deckId }, { limit: DEFAULT_PAGE_LIMIT, nextToken }));
  return rows.map(toImageRecord).sort((a, b) => a.createdAt - b.createdAt);
}

export async function listAllImages(): Promise<ImageRecord[]> {
  const userKey = await sub();
  const rows = await listAll((nextToken) => models().ImageItem.listImageItemsByUser({ userKey }, { limit: DEFAULT_PAGE_LIMIT, nextToken }));
  return rows.map(toImageRecord);
}

export async function getImage(id: string): Promise<ImageRecord | undefined> {
  const r = await getOrUndefined(await models().ImageItem.get({ id }));
  return r ? toImageRecord(r) : undefined;
}

/** id・ピン指定でアップロード+レコード作成(取り込み・移行共通)。レコード作成に失敗したらオブジェクトを消す */
export async function createImage(meta: NewImage, blob: Blob): Promise<void> {
  const { sub: userKey, identityId } = await getSession();
  const path = privatePath(identityId, meta.id);
  await uploadImage(path, blob, meta.mimeType);
  try {
    unwrap(
      await models().ImageItem.create({
        id: meta.id,
        userKey,
        deckId: meta.deckId,
        name: meta.name,
        mimeType: meta.mimeType,
        storagePath: path,
        sizeBytes: blob.size,
        pins: serializePins(meta.pins),
        createdMs: meta.createdMs,
      }),
    );
  } catch (e) {
    await removeObject(path).catch(() => undefined);
    throw e;
  }
}

export async function addImage(deckId: string, file: File): Promise<ImageRecord> {
  validateImageFile(file);
  const name = validateImageName(truncate(file.name.trim(), IMAGE_NAME_MAX) || '画像');
  const meta: NewImage = { id: newId(), deckId, name, mimeType: file.type, pins: [], createdMs: Date.now(), sizeBytes: file.size };
  await createImage(meta, file);
  const { identityId } = await getSession();
  return { id: meta.id, deckId, name, mimeType: meta.mimeType, pins: [], createdAt: meta.createdMs, storagePath: privatePath(identityId, meta.id), sizeBytes: file.size };
}

export async function updateImage(rec: ImageRecord): Promise<void> {
  const name = validateImageName(rec.name);
  unwrap(await models().ImageItem.update({ id: rec.id, name, pins: serializePins(rec.pins) }));
}

export async function renameImage(id: string, name: string): Promise<void> {
  unwrap(await models().ImageItem.update({ id, name: validateImageName(name) }));
}

async function deleteImageRecordAndObject(rec: ImageRecord): Promise<void> {
  const userKey = await sub();
  const answers = await listAll((nextToken) =>
    models().AnswerRecord.listAnswersByUserAndDeck(
      { userKey, deckId: { eq: rec.deckId } },
      { limit: DEFAULT_PAGE_LIMIT, nextToken, selectionSet: ['id', 'imageId'] },
    ),
  );
  for (const a of answers.filter((x) => x.imageId === rec.id)) unwrap(await models().AnswerRecord.delete({ id: a.id }));
  unwrap(await models().ImageItem.delete({ id: rec.id }));
  // S3 の削除失敗は非致命(private-images は本人以外に読めない)
  await removeObject(rec.storagePath).catch((e) => console.warn('画像ファイルの削除に失敗しました', (e as AppError).kind));
}

export async function deleteImage(id: string): Promise<void> {
  const rec = await getImage(id);
  if (!rec) return;
  await deleteImageRecordAndObject(rec);
}

// ---- 履歴 ----
export async function createAnswer(a: NewAnswer): Promise<void> {
  const userKey = await sub();
  unwrap(
    await models().AnswerRecord.create({
      id: a.id,
      userKey,
      deckId: a.deckId,
      imageId: a.imageId,
      pinId: a.pinId,
      mode: a.mode,
      ...(a.format ? { format: a.format } : {}),
      correct: a.correct,
      timestamp: a.timestamp,
    }),
  );
}

export async function addAnswer(a: Omit<AnswerRecord, 'id'>): Promise<void> {
  if (!validateHistoryRow(a)) throw new AppError('validation', '履歴の形式が正しくありません');
  const userKey = await sub();
  unwrap(
    await models().AnswerRecord.create({
      id: newId(),
      userKey,
      deckId: a.deckId,
      imageId: a.imageId,
      pinId: a.pinId,
      mode: a.mode,
      ...(a.format ? { format: a.format } : {}),
      correct: a.correct,
      timestamp: a.timestamp,
      ...(a.isPublicDeck ? { isPublicDeck: true } : {}),
    }),
  );
}

export async function deleteAnswer(id: string): Promise<void> {
  unwrap(await models().AnswerRecord.delete({ id }));
}

/** 常に自分のパーティション(userKey = 自分の sub)だけを読む */
export async function listHistory(deckId?: string): Promise<AnswerRecord[]> {
  const userKey = await sub();
  const key = deckId ? { userKey, deckId: { eq: deckId } } : { userKey };
  const rows = await listAll((nextToken) => models().AnswerRecord.listAnswersByUserAndDeck(key, { limit: DEFAULT_PAGE_LIMIT, nextToken }));
  return rows.map(toAnswer);
}

export async function createDeck(d: NewDeck): Promise<void> {
  const userKey = await sub();
  unwrap(await models().Deck.create({ id: d.id, userKey, name: d.name, ...(d.genre ? { genre: d.genre } : {}), createdMs: d.createdMs }));
}
