import { AppError } from '../db/errors';
import type { AnswerRecord, Deck, ExportFile, ExportImage } from '../types';
import { normalizeGenre } from './genres';
import {
  ALLOWED_IMAGE_TYPES,
  DECK_NAME_MAX,
  GENRE_MAX,
  HISTORY_FUTURE_MS,
  HISTORY_ID_MAX,
  IMAGE_MAX_BYTES,
  IMAGE_NAME_MAX,
  IMPORT_DECKS_MAX,
  IMPORT_HISTORY_MAX,
  IMPORT_IMAGES_MAX,
  NICKNAME_MAX,
} from './limits';
import { sanitizePinsForImport } from './pins';

const bad = (msg: string) => new AppError('validation', msg);
const cpLen = (s: string) => [...s].length;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateDeckName(name: unknown): string {
  const n = typeof name === 'string' ? name.trim() : '';
  if (cpLen(n) < 1 || cpLen(n) > DECK_NAME_MAX) throw bad(`クイズ名は1〜${DECK_NAME_MAX}文字で入力してください`);
  return n;
}

/** 正規化したジャンル(未分類は undefined)。長すぎれば throw */
export function validateGenre(genre: unknown): string | undefined {
  if (genre !== undefined && genre !== null && typeof genre !== 'string') throw bad('ジャンルが正しくありません');
  const g = normalizeGenre(genre as string | undefined | null);
  if (g && cpLen(g) > GENRE_MAX) throw bad(`ジャンルは${GENRE_MAX}文字以内にしてください`);
  return g;
}

export function validateImageName(name: unknown): string {
  const n = typeof name === 'string' ? name.trim() : '';
  if (cpLen(n) < 1 || cpLen(n) > IMAGE_NAME_MAX) throw bad(`画像名は1〜${IMAGE_NAME_MAX}文字で入力してください`);
  return n;
}

export function isAllowedImageType(t: string): boolean {
  return (ALLOWED_IMAGE_TYPES as readonly string[]).includes(t);
}

export function validateImageFile(f: { type: string; size: number }): void {
  if (!isAllowedImageType(f.type)) throw bad('対応していない形式です(png/jpg/webp/svgのみ)');
  if (f.size > IMAGE_MAX_BYTES) throw bad('画像は10MB以下にしてください');
  if (f.size <= 0) throw bad('空のファイルは追加できません');
}

export function validateNickname(nick: unknown): string {
  const n = typeof nick === 'string' ? nick.trim() : '';
  if (cpLen(n) < 1 || cpLen(n) > NICKNAME_MAX) throw bad(`ニックネームは1〜${NICKNAME_MAX}文字で入力してください`);
  if (/[\u0000-\u001f\u007f]/.test(n)) throw bad('ニックネームに制御文字は使えません');
  if (n.includes('@')) throw bad('ニックネームに「@」は使えません(メールアドレスを入力していませんか?)');
  return n;
}

/** 履歴の 1 行が妥当か(取り込み JSON と旧 IndexedDB の移行で共通) */
export function validateHistoryRow(row: unknown, now: number = Date.now()): row is Omit<AnswerRecord, 'id'> & { id?: unknown } {
  if (!isObj(row)) return false;
  const idOk = (v: unknown) => typeof v === 'string' && v.length >= 1 && v.length <= HISTORY_ID_MAX;
  if (!idOk(row.deckId) || !idOk(row.imageId) || !idOk(row.pinId)) return false;
  if (row.mode !== 'identify' && row.mode !== 'locate') return false;
  if (row.format !== undefined && row.format !== 'choice' && row.format !== 'typed') return false;
  if (typeof row.correct !== 'boolean') return false;
  const t = row.timestamp;
  if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > now + HISTORY_FUTURE_MS) return false;
  return true;
}

const DATA_URL_RE = /^data:([a-z0-9.+/-]+);base64,/i;

/** dataUrl のおおよその復号後サイズ(バイト) */
export function dataUrlBytes(url: string): number {
  const i = url.indexOf(',');
  const b64 = url.slice(i + 1);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

/**
 * 取り込み JSON の検証(何も書き込まない)。不正ならファイル全体を拒否(AppError)。
 * 返す値は整形済み(ジャンル正規化・ピンの整形)。
 */
export function validateImportFile(f: unknown): ExportFile {
  const o = isObj(f) ? f : null;
  if (!o || o.version !== 1 || !Array.isArray(o.decks) || !Array.isArray(o.images) || !Array.isArray(o.history)) {
    throw bad('ファイルの形式が正しくありません');
  }
  if (o.decks.length > IMPORT_DECKS_MAX) throw bad(`クイズが多すぎます(上限${IMPORT_DECKS_MAX}件)`);
  if (o.images.length > IMPORT_IMAGES_MAX) throw bad(`画像が多すぎます(上限${IMPORT_IMAGES_MAX}枚)`);
  if (o.history.length > IMPORT_HISTORY_MAX) throw bad(`履歴が多すぎます(上限${IMPORT_HISTORY_MAX}件)`);

  const decks: Deck[] = o.decks.map((d: unknown) => {
    if (!isObj(d) || typeof d.id !== 'string' || d.id.length < 1 || d.id.length > HISTORY_ID_MAX) throw bad('クイズの形式が正しくありません');
    const createdAt = typeof d.createdAt === 'number' && Number.isFinite(d.createdAt) ? d.createdAt : Date.now();
    const genre = validateGenre(d.genre);
    return { id: d.id, name: validateDeckName(d.name), createdAt, ...(genre ? { genre } : {}) };
  });

  const images: ExportImage[] = o.images.map((i: unknown) => {
    if (!isObj(i) || typeof i.id !== 'string' || i.id.length < 1 || i.id.length > HISTORY_ID_MAX || typeof i.deckId !== 'string' || typeof i.dataUrl !== 'string') {
      throw bad('画像の形式が正しくありません');
    }
    const m = DATA_URL_RE.exec(i.dataUrl);
    if (!m || !isAllowedImageType(m[1].toLowerCase())) throw bad('画像の種類が対応していません(png/jpg/webp/svgのみ)');
    const mime = m[1].toLowerCase();
    if (typeof i.mimeType !== 'string' || i.mimeType !== mime) throw bad('画像の種類が一致しません');
    if (dataUrlBytes(i.dataUrl) > IMAGE_MAX_BYTES) throw bad('画像は10MB以下にしてください');
    const createdAt = typeof i.createdAt === 'number' && Number.isFinite(i.createdAt) ? i.createdAt : Date.now();
    return {
      id: i.id,
      deckId: i.deckId,
      name: validateImageName(i.name),
      mimeType: mime,
      pins: sanitizePinsForImport(i.pins),
      createdAt,
      dataUrl: i.dataUrl,
    };
  });

  const history: AnswerRecord[] = o.history.map((h: unknown) => {
    if (!validateHistoryRow(h)) throw bad('履歴の形式が正しくありません');
    const { deckId, imageId, pinId, mode, format, correct, timestamp } = h;
    return { deckId, imageId, pinId, mode, ...(format ? { format } : {}), correct, timestamp };
  });

  return { version: 1, exportedAt: typeof o.exportedAt === 'number' ? o.exportedAt : Date.now(), decks, images, history };
}
