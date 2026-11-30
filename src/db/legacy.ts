// 旧 IndexedDB(アカウント制より前のデータ)の読み取り専用モジュール。移行と「旧データを削除」でのみ使う
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { LegacyAnswer, LegacyDeck, LegacyImage, LegacySource } from '../logic/migrate';

interface LegacyDB extends DBSchema {
  decks: { key: string; value: LegacyDeck };
  images: { key: string; value: LegacyImage; indexes: { byDeck: string } };
  history: { key: number; value: LegacyAnswer; indexes: { byDeck: string; byPin: string } };
}

const DB_NAME = 'anatomy-quiz';

/** 旧 DB が無ければ upgrade で abort して作らない(null を返す) */
async function openExisting(): Promise<IDBPDatabase<LegacyDB> | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    return await openDB<LegacyDB>(DB_NAME, 1, {
      upgrade(_db, oldVersion, _newVersion, tx) {
        if (oldVersion === 0) tx.abort();
      },
    });
  } catch {
    return null;
  }
}

export interface LegacySummary {
  decks: number;
  images: number;
  history: number;
}

/** 旧データの件数。DB が無い、または 3 つとも 0 件なら null */
export async function getLegacySummary(): Promise<LegacySummary | null> {
  const db = await openExisting();
  if (!db) return null;
  try {
    if (!db.objectStoreNames.contains('decks') || !db.objectStoreNames.contains('images') || !db.objectStoreNames.contains('history')) return null;
    const [decks, images, history] = await Promise.all([db.count('decks'), db.count('images'), db.count('history')]);
    return decks + images + history === 0 ? null : { decks, images, history };
  } finally {
    db.close();
  }
}

export interface OpenLegacy extends LegacySource {
  close(): void;
}

export async function openLegacySource(): Promise<OpenLegacy> {
  const db = await openExisting();
  if (!db) throw new Error('旧データが見つかりません');
  return {
    listDecks: () => db.getAll('decks'),
    listImageKeys: async () => (await db.getAllKeys('images')) as string[],
    getImage: (key) => db.get('images', key),
    listHistory: () => db.getAll('history'),
    close: () => db.close(),
  };
}

/** 旧データの削除(利用者が確認ダイアログで承認したときだけ呼ぶ) */
export function deleteLegacyDatabase(): Promise<'deleted' | 'blocked'> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve('deleted');
    req.onblocked = () => resolve('blocked');
    req.onerror = () => reject(req.error);
  });
}
