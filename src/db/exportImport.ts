import { buildImportPlan } from '../logic/importPlan';
import { IMPORT_FILE_MAX_BYTES } from '../logic/limits';
import { findSameNameDeck } from '../logic/deckMatch';
import { pool } from '../logic/pool';
import { dataUrlBytes, validateImportFile } from '../logic/validate';
import type { ExportFile } from '../types';
import { createAnswer, createDeck, createImage, deleteAnswer, deleteDeckRecordOnly, deleteImage, listAllImages, listDecks, listHistory, newId } from './db';
import { AppError, toAppError } from './errors';
import { fetchImageBlob } from './storage';

export interface Progress {
  label: string;
  done: number;
  total: number;
}

export interface ImportResult {
  /** 新しく作ったクイズの数 */
  decks: number;
  /** 新しいクイズに入れた画像の数 */
  images: number;
  /** 既存のクイズに追加した画像の数 */
  merged: { deckId: string; name: string; images: number }[];
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function dataUrlToBlob(url: string): Promise<Blob> {
  return (await fetch(url)).blob();
}

/** アカウントのデータを従来の形式で書き出す。画像 1 枚でも取得に失敗したら全体を失敗にする */
export async function exportAll(onProgress: (p: Progress) => void = () => {}): Promise<ExportFile> {
  try {
    const [decks, images, history] = await Promise.all([listDecks(), listAllImages(), listHistory()]);
    const out: ExportFile['images'] = [];
    for (const i of images) {
      onProgress({ label: '画像', done: out.length, total: images.length });
      const dataUrl = await blobToDataUrl(await fetchImageBlob(i));
      out.push({ id: i.id, deckId: i.deckId, name: i.name, mimeType: i.mimeType, pins: i.pins, createdAt: i.createdAt, dataUrl });
    }
    onProgress({ label: '画像', done: images.length, total: images.length });
    return {
      version: 1,
      exportedAt: Date.now(),
      decks: decks.map(({ id, name, createdAt, genre }) => ({ id, name, createdAt, ...(genre ? { genre } : {}) })),
      images: out,
      // 公開デッキの履歴は取り込めないため除外する
      history: history
        .filter((h) => !h.isPublicDeck)
        .map(({ deckId, imageId, pinId, mode, format, correct, timestamp }) => ({ deckId, imageId, pinId, mode, ...(format ? { format } : {}), correct, timestamp })),
    };
  } catch (e) {
    throw new AppError('server', `書き出しに失敗しました: ${toAppError(e).message}`, e);
  }
}

/**
 * 既存データを残したままアカウントに追加する。ID はすべて新しく採番する(同じファイルを 2 回読むと重複する)。
 * 検証・変換が終わるまで何も書き込まない。書き込み中に失敗したら、今回作ったデータを取り消す。
 */
export async function importMerge(
  fileJson: unknown,
  onProgress: (p: Progress) => void = () => {},
  mergeIntoSameName = false,
): Promise<ImportResult> {
  const file = validateImportFile(fileJson);
  let mergeInto: Parameters<typeof buildImportPlan>[2];
  if (mergeIntoSameName) {
    let existing;
    try {
      existing = await listDecks();
    } catch (e) {
      throw new AppError('server', `読み込みに失敗しました(アカウントのデータは変更されていません): ${toAppError(e).message}`, e);
    }
    mergeInto = { find: (name) => findSameNameDeck(existing, name), now: Date.now() };
  }
  const plan = buildImportPlan(file, newId, mergeInto);

  // 先にすべて Blob へ変換して種類・サイズを確認する(失敗したら何も書かない)
  const blobs = new Map<string, Blob>();
  for (const i of plan.images) {
    if (dataUrlBytes(i.dataUrl) > 10 * 1024 * 1024) throw new AppError('validation', '画像は10MB以下にしてください');
    const b = await dataUrlToBlob(i.dataUrl);
    if (b.size > 10 * 1024 * 1024) throw new AppError('validation', '画像は10MB以下にしてください');
    blobs.set(i.id, new Blob([b], { type: i.mimeType }));
  }

  const createdDecks: string[] = [];
  const createdImages: string[] = [];
  const createdAnswers: string[] = [];
  try {
    let done = 0;
    const total = plan.decks.length + plan.images.length + plan.history.length;
    const tick = (label: string) => onProgress({ label, done: ++done, total });
    await pool(plan.decks, 8, async (d) => {
      await createDeck({ id: d.id, name: d.name, genre: d.genre, createdMs: d.createdAt });
      createdDecks.push(d.id);
      tick('クイズ');
    });
    await pool(plan.images, 3, async (i) => {
      const blob = blobs.get(i.id)!;
      await createImage(
        { id: i.id, deckId: i.deckId, name: i.name, mimeType: i.mimeType, pins: i.pins, createdMs: i.createdAt, sizeBytes: blob.size },
        blob,
      );
      createdImages.push(i.id);
      tick('画像');
    });
    await pool(plan.history, 8, async (h) => {
      const id = newId();
      await createAnswer({ id, deckId: h.deckId, imageId: h.imageId, pinId: h.pinId, mode: h.mode, format: h.format, correct: h.correct, timestamp: h.timestamp });
      createdAnswers.push(id);
      tick('履歴');
    });
  } catch (e) {
    // ベストエフォートで今回作ったものを取り消す
    await Promise.allSettled(createdAnswers.map((id) => deleteAnswer(id)));
    await Promise.allSettled(createdImages.map((id) => deleteImage(id)));
    await Promise.allSettled(createdDecks.map((id) => deleteDeckRecordOnly(id)));
    throw new AppError('server', `読み込みに失敗しました(途中まで作成されたデータは取り消しました): ${toAppError(e).message}`, e);
  }
  const mergedImages = plan.merged.reduce((s, m) => s + m.images, 0);
  return { decks: plan.decks.length, images: plan.images.length - mergedImages, merged: plan.merged };
}

export { IMPORT_FILE_MAX_BYTES };
