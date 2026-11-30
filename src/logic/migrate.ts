import { RejectedError, toAppError } from '../db/errors';
import type { AnswerFormat, Pin, QuizMode } from '../types';
import { normalizeGenre } from './genres';
import { DECK_NAME_MAX, IMAGE_MAX_BYTES, IMAGE_NAME_MAX, PINS_MAX, PINS_MAX_BYTES } from './limits';
import { parsePins, utf8Bytes } from './pins';
import { pool } from './pool';
import { isAllowedImageType, validateHistoryRow } from './validate';

// ---- 旧データ(IndexedDB)の形 ----
export interface LegacyDeck {
  id: string;
  name: string;
  createdAt: number;
  genre?: string;
}
export interface LegacyImage {
  id: string;
  deckId: string;
  name: string;
  blob: Blob;
  mimeType: string;
  pins: unknown;
  createdAt: number;
}
export interface LegacyAnswer {
  id?: number;
  deckId: string;
  imageId: string;
  pinId: string;
  mode: QuizMode;
  format?: AnswerFormat;
  correct: boolean;
  timestamp: number;
}
export interface LegacySource {
  listDecks(): Promise<LegacyDeck[]>;
  listImageKeys(): Promise<string[]>;
  getImage(key: string): Promise<LegacyImage | undefined>;
  listHistory(): Promise<LegacyAnswer[]>;
}

// ---- 書き込み先 ----
export interface NewDeck {
  id: string;
  name: string;
  genre?: string;
  createdMs: number;
}
export interface NewImage {
  id: string;
  deckId: string;
  name: string;
  mimeType: string;
  pins: Pin[];
  createdMs: number;
  sizeBytes: number;
}
export interface NewAnswer {
  id: string;
  deckId: string;
  imageId: string;
  pinId: string;
  mode: QuizMode;
  format?: AnswerFormat;
  correct: boolean;
  timestamp: number;
}
export type PutResult = 'created' | 'exists';
export interface MigrationTarget {
  listExistingIds(): Promise<{ decks: Set<string>; images: Set<string>; history: Set<string> }>;
  putDeck(d: NewDeck): Promise<PutResult>;
  putImage(meta: NewImage, blob: Blob): Promise<PutResult>;
  putAnswer(a: NewAnswer): Promise<PutResult>;
}

export type ItemKind = 'deck' | 'image' | 'history';
export interface MigrationIssue {
  kind: ItemKind;
  name: string;
  reason: string;
}
export interface MigrationResult {
  created: { decks: number; images: number; history: number };
  existing: { decks: number; images: number; history: number };
  skipped: { history: number };
  rejected: MigrationIssue[];
  failures: MigrationIssue[];
  droppedPins: number;
}
export interface MigrationProgress {
  phase: 'decks' | 'images' | 'history';
  done: number;
  total: number;
  failures: number;
}

const cut = (s: string, n: number) => [...s].slice(0, n).join('');

export const migratedDeckId = (sub: string, legacyId: string) => `${sub}-${legacyId}`;
export const migratedImageId = (sub: string, legacyId: string) => `${sub}-${legacyId}`;
export const migratedHistoryId = (sub: string, legacyId: number | string) => `${sub}-h-${legacyId}`;

export async function runMigration(
  source: LegacySource,
  target: MigrationTarget,
  sub: string,
  onProgress: (p: MigrationProgress) => void = () => {},
): Promise<MigrationResult> {
  const result: MigrationResult = {
    created: { decks: 0, images: 0, history: 0 },
    existing: { decks: 0, images: 0, history: 0 },
    skipped: { history: 0 },
    rejected: [],
    failures: [],
    droppedPins: 0,
  };
  const existing = await target.listExistingIds();

  const report = (phase: MigrationProgress['phase'], done: number, total: number) =>
    onProgress({ phase, done, total, failures: result.failures.length });

  const fail = (kind: ItemKind, name: string, e: unknown) => {
    if (e instanceof RejectedError) result.rejected.push({ kind, name, reason: e.message });
    else result.failures.push({ kind, name, reason: toAppError(e).message });
  };

  // --- デッキ ---
  const legacyDecks = await source.listDecks();
  const expectedDecks = new Map<string, string>(); // 旧ID → 新ID
  const deckJobs: { legacy: LegacyDeck; id: string }[] = [];
  for (const d of legacyDecks) {
    const name = typeof d.name === 'string' ? d.name.trim() : '';
    if (!name) {
      result.rejected.push({ kind: 'deck', name: '(名前なし)', reason: 'クイズ名が空です' });
      continue;
    }
    const id = migratedDeckId(sub, d.id);
    expectedDecks.set(d.id, id);
    deckJobs.push({ legacy: d, id });
  }
  let done = 0;
  report('decks', 0, deckJobs.length);
  await pool(deckJobs, 8, async ({ legacy, id }) => {
    const name = cut(legacy.name.trim(), DECK_NAME_MAX);
    try {
      if (existing.decks.has(id)) {
        result.existing.decks++;
      } else {
        const g = normalizeGenre(legacy.genre);
        const r = await target.putDeck({
          id,
          name,
          ...(g ? { genre: g } : {}),
          createdMs: Number.isFinite(legacy.createdAt) ? legacy.createdAt : Date.now(),
        });
        if (r === 'created') result.created.decks++;
        else result.existing.decks++;
      }
    } catch (e) {
      fail('deck', name, e);
    }
    report('decks', ++done, deckJobs.length);
  });

  // --- 画像 ---
  const keys = await source.listImageKeys();
  const expectedImages = new Map<string, string>(); // 旧ID → 新ID
  done = 0;
  report('images', 0, keys.length);
  await pool(keys, 3, async (key) => {
    const id = migratedImageId(sub, key);
    let label = key;
    try {
      if (existing.images.has(id)) {
        expectedImages.set(key, id);
        result.existing.images++;
      } else {
        const img = await source.getImage(key);
        if (!img) throw new RejectedError('画像が読み込めません');
        label = typeof img.name === 'string' && img.name.trim() ? img.name : key;
        const parent = expectedDecks.get(img.deckId);
        if (!parent) throw new RejectedError('親クイズがありません');
        if (typeof img.name !== 'string' || !img.name.trim()) throw new RejectedError('画像名が空です');
        if (!isAllowedImageType(img.mimeType)) throw new RejectedError('対応していない画像形式です');
        if (!img.blob || img.blob.size > IMAGE_MAX_BYTES) throw new RejectedError('画像が10MBを超えています');
        if (Array.isArray(img.pins) && img.pins.length > PINS_MAX) throw new RejectedError(`ピンが${PINS_MAX}個を超えています`);
        const { pins, dropped } = parsePins(img.pins);
        if (utf8Bytes(JSON.stringify(pins)) > PINS_MAX_BYTES) throw new RejectedError('ピンのデータが大きすぎます');
        expectedImages.set(key, id);
        result.droppedPins += dropped;
        const r = await target.putImage(
          {
            id,
            deckId: parent,
            name: cut(img.name.trim(), IMAGE_NAME_MAX),
            mimeType: img.mimeType,
            pins,
            createdMs: Number.isFinite(img.createdAt) ? img.createdAt : Date.now(),
            sizeBytes: img.blob.size,
          },
          img.blob,
        );
        if (r === 'created') result.created.images++;
        else result.existing.images++;
      }
    } catch (e) {
      fail('image', label, e);
    }
    report('images', ++done, keys.length);
  });

  // --- 履歴 ---
  const legacyHistory = await source.listHistory();
  done = 0;
  report('history', 0, legacyHistory.length);
  await pool(legacyHistory, 8, async (h, index) => {
    const deckId = expectedDecks.get(h.deckId);
    const imageId = expectedImages.get(h.imageId);
    if (!validateHistoryRow(h) || !deckId || !imageId) {
      result.skipped.history++;
    } else {
      const id = migratedHistoryId(sub, h.id ?? `i${index}`);
      try {
        if (existing.history.has(id)) {
          result.existing.history++;
        } else {
          const r = await target.putAnswer({
            id,
            deckId,
            imageId,
            pinId: h.pinId,
            mode: h.mode,
            ...(h.format ? { format: h.format } : {}),
            correct: h.correct,
            timestamp: h.timestamp,
          });
          if (r === 'created') result.created.history++;
          else result.existing.history++;
        }
      } catch (e) {
        fail('history', `履歴 ${h.pinId}`, e);
      }
    }
    report('history', ++done, legacyHistory.length);
  });

  return result;
}

/** 完了とみなせるか(一時的な失敗が無い) */
export const isMigrationComplete = (r: MigrationResult): boolean => r.failures.length === 0;

/** 「旧データを削除」を出してよいか(完了かつ取り込めなかった項目が無い) */
export const canOfferLegacyDelete = (r: { failures: unknown[]; rejected: unknown[] }): boolean =>
  r.failures.length === 0 && r.rejected.length === 0;

export interface CompletionRecord {
  at: number;
  decks: number;
  images: number;
  history: number;
  rejected: number;
  skipped: number;
  droppedPins: number;
}

export function buildCompletionRecord(r: MigrationResult, at: number = Date.now()): CompletionRecord {
  return {
    at,
    decks: r.created.decks + r.existing.decks,
    images: r.created.images + r.existing.images,
    history: r.created.history + r.existing.history,
    rejected: r.rejected.length,
    skipped: r.skipped.history,
    droppedPins: r.droppedPins,
  };
}
