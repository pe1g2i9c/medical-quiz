// レコード <-> アプリの型(純粋関数。Amplify のランタイムに依存しない)
import type { AnswerFormat, AnswerRecord, Deck, ImageRecord, PublicDeckInfo, QuizMode } from '../types';
import { AUTHOR_NAME_MAX, DECK_NAME_MAX, IMAGE_NAME_MAX } from '../logic/limits';
import { normalizeGenre } from '../logic/genres';
import { parsePins } from '../logic/pins';
import { ownerSub } from '../logic/publicCheck';

const nn = <T>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);
/** コードポイント単位で切り詰める */
export const truncate = (s: string, n: number): string => {
  const a = [...s];
  return a.length <= n ? s : a.slice(0, n).join('');
};

export interface DeckRow {
  id: string;
  name: string;
  genre?: string | null;
  publishedDeckId?: string | null;
  createdMs: number;
}
export interface ImageRow {
  id: string;
  deckId: string;
  name: string;
  mimeType: string;
  storagePath: string;
  sizeBytes?: number | null;
  pins: unknown;
  createdMs: number;
}
export interface PublicImageRow {
  id: string;
  publicDeckId: string;
  name: string;
  mimeType: string;
  storagePath: string;
  pins: unknown;
  createdMs: number;
}
export interface AnswerRow {
  id: string;
  deckId: string;
  imageId: string;
  pinId: string;
  mode: string;
  format?: string | null;
  correct: boolean;
  timestamp: number;
  isPublicDeck?: boolean | null;
}
export interface PublicDeckRow {
  id: string;
  owner?: string | null;
  name: string;
  genre?: string | null;
  authorName: string;
  publishedAt: number;
  imageCount: number;
  pinCount: number;
}

export function toDeck(r: DeckRow): Deck {
  const g = normalizeGenre(nn(r.genre));
  const pub = nn(r.publishedDeckId);
  return { id: r.id, name: r.name, createdAt: r.createdMs, ...(g ? { genre: g } : {}), ...(pub ? { publishedDeckId: pub } : {}) };
}

export function toImageRecord(r: ImageRow): ImageRecord {
  return {
    id: r.id,
    deckId: r.deckId,
    name: r.name,
    mimeType: r.mimeType,
    pins: parsePins(r.pins).pins,
    createdAt: r.createdMs,
    storagePath: r.storagePath,
    ...(typeof r.sizeBytes === 'number' ? { sizeBytes: r.sizeBytes } : {}),
  };
}

/** 公開デッキの画像(他人のデータ。名前とピンを切り詰める) */
export function toPublicImageRecord(r: PublicImageRow): ImageRecord {
  return {
    id: r.id,
    deckId: r.publicDeckId,
    name: truncate(r.name, IMAGE_NAME_MAX),
    mimeType: r.mimeType,
    pins: parsePins(r.pins).pins,
    createdAt: r.createdMs,
    storagePath: r.storagePath,
    isPublic: true,
  };
}

export function toAnswer(r: AnswerRow): AnswerRecord {
  return {
    id: r.id,
    deckId: r.deckId,
    imageId: r.imageId,
    pinId: r.pinId,
    mode: r.mode as QuizMode,
    ...(r.format ? { format: r.format as AnswerFormat } : {}),
    correct: r.correct,
    timestamp: r.timestamp,
    ...(r.isPublicDeck ? { isPublicDeck: true } : {}),
  };
}

export function toPublicDeckInfo(r: PublicDeckRow): PublicDeckInfo {
  const owner = r.owner ?? '';
  const g = normalizeGenre(nn(r.genre));
  return {
    id: r.id,
    name: truncate(r.name, DECK_NAME_MAX),
    ...(g ? { genre: truncate(g, 50) } : {}),
    authorName: truncate(r.authorName, AUTHOR_NAME_MAX),
    publishedAt: r.publishedAt,
    imageCount: r.imageCount,
    pinCount: r.pinCount,
    owner,
    ownerSub: ownerSub(owner),
  };
}

/** 書き込み用のジャンル。空なら null(未分類) */
export const genreForWrite = (g: string | undefined | null): string | null => normalizeGenre(g) ?? null;
