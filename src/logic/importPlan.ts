import type { AnswerRecord, Deck, ExportFile, ExportImage, Pin } from '../types';

export interface ImportPlan {
  decks: Deck[];
  images: (Omit<ExportImage, 'dataUrl'> & { dataUrl: string })[];
  history: AnswerRecord[];
  skippedHistory: number;
  /** 既存の同名クイズに追加する画像(decks には含まれない) */
  merged: { deckId: string; name: string; images: number }[];
}

/**
 * 検証済みの取り込みファイルに新しい ID を採番する(純粋)。
 * デッキ・画像・ピンのすべてを新 ID にし、履歴は対応表で張り替える。対応のない履歴は落とす。
 */
export function buildImportPlan(
  file: ExportFile,
  newId: () => string,
  /** 同名の既存クイズを探す関数と取り込み時刻。指定すると、見つかったクイズへ画像を追加する */
  mergeInto?: { find: (name: string) => { id: string; name: string } | undefined; now: number },
): ImportPlan {
  const deckMap = new Map<string, string>();
  const mergedMap = new Map<string, { deckId: string; name: string; images: number }>();
  const decks: Deck[] = [];
  for (const d of file.decks) {
    const target = mergeInto?.find(d.name);
    if (target) {
      deckMap.set(d.id, target.id);
      if (!mergedMap.has(target.id)) mergedMap.set(target.id, { deckId: target.id, name: target.name, images: 0 });
      continue;
    }
    const id = newId();
    deckMap.set(d.id, id);
    decks.push({ ...d, id });
  }
  const mergedDeckIds = new Set(mergedMap.keys());
  let mergedIndex = 0;
  const imageMap = new Map<string, string>();
  const pinMap = new Map<string, string>(); // `${旧画像ID}:${旧ピンID}` → 新ピンID
  const images: ImportPlan['images'] = [];
  for (const i of file.images) {
    const deckId = deckMap.get(i.deckId);
    if (!deckId) continue; // 親クイズがない画像は取り込まない
    const id = newId();
    imageMap.set(i.id, id);
    const pins: Pin[] = i.pins.map((p) => {
      const pid = newId();
      pinMap.set(`${i.id}:${p.id}`, pid);
      return { ...p, id: pid };
    });
    if (mergeInto && mergedDeckIds.has(deckId)) {
      // 既存の画像より下に並べるため、作成日時は取り込み時刻+連番にする(ファイル内の順を保つ)
      images.push({ ...i, id, deckId, pins, createdAt: mergeInto.now + mergedIndex++ });
      mergedMap.get(deckId)!.images++;
    } else {
      images.push({ ...i, id, deckId, pins });
    }
  }
  let skippedHistory = 0;
  const history: AnswerRecord[] = [];
  for (const h of file.history) {
    const deckId = deckMap.get(h.deckId);
    const imageId = imageMap.get(h.imageId);
    const pinId = pinMap.get(`${h.imageId}:${h.pinId}`);
    if (!deckId || !imageId || !pinId) {
      skippedHistory++;
      continue;
    }
    history.push({ ...h, deckId, imageId, pinId });
  }
  return { decks, images, history, skippedHistory, merged: [...mergedMap.values()] };
}
