import type { MigrationTarget } from '../logic/migrate';
import { getClient, getSession } from './amplify';
import { createWithClassification } from './classify';
import { serializePins } from '../logic/pins';
import { DEFAULT_PAGE_LIMIT, listAll } from './paginate';
import { privatePath, removeObject, uploadImage } from './storage';

const models = () => getClient().models;

/** 移行の書き込み先(Amplify 実装)。create のエラー種別で created / exists / rejected / failure に分類する */
export function createMigrationTarget(): MigrationTarget {
  return {
    async listExistingIds() {
      const { sub: userKey } = await getSession();
      const ids = (rows: { id: string }[]) => new Set(rows.map((r) => r.id));
      const page = { limit: DEFAULT_PAGE_LIMIT, selectionSet: ['id'] as ['id'] };
      const [decks, images, history] = await Promise.all([
        listAll((nextToken) => models().Deck.listDecksByUser({ userKey }, { ...page, nextToken })),
        listAll((nextToken) => models().ImageItem.listImageItemsByUser({ userKey }, { ...page, nextToken })),
        listAll((nextToken) => models().AnswerRecord.listAnswersByUserAndDeck({ userKey }, { ...page, nextToken })),
      ]);
      return { decks: ids(decks), images: ids(images), history: ids(history) };
    },

    async putDeck(d) {
      const { sub: userKey } = await getSession();
      return createWithClassification(
        () => models().Deck.create({ id: d.id, userKey, name: d.name, ...(d.genre ? { genre: d.genre } : {}), createdMs: d.createdMs }),
        () => models().Deck.get({ id: d.id }),
      );
    },

    async putImage(meta, blob) {
      const { sub: userKey, identityId } = await getSession();
      const path = privatePath(identityId, meta.id);
      await uploadImage(path, blob, meta.mimeType); // 同じキーへの上書きなので再実行しても安全
      try {
        return await createWithClassification(
          () =>
            models().ImageItem.create({
              id: meta.id,
              userKey,
              deckId: meta.deckId,
              name: meta.name,
              mimeType: meta.mimeType,
              storagePath: path,
              sizeBytes: meta.sizeBytes,
              pins: serializePins(meta.pins),
              createdMs: meta.createdMs,
            }),
          () => models().ImageItem.get({ id: meta.id }),
        );
      } catch (e) {
        // 他人の ID と衝突した場合のみ、アップロードしたものを片付ける(既存の自分の画像は消さない)
        if ((e as Error).name === 'RejectedError') await removeObject(path).catch(() => undefined);
        throw e;
      }
    },

    async putAnswer(a) {
      const { sub: userKey } = await getSession();
      return createWithClassification(
        () =>
          models().AnswerRecord.create({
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
        () => models().AnswerRecord.get({ id: a.id }),
      );
    },
  };
}
