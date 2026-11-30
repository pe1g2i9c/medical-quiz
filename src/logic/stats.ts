import type { AnswerRecord } from '../types';

export interface Tally {
  correct: number;
  total: number;
  accuracy: number;
}

const tally = (list: AnswerRecord[]): Tally => {
  const correct = list.filter((a) => a.correct).length;
  return { correct, total: list.length, accuracy: list.length ? correct / list.length : 0 };
};

export const computeOverall = (h: AnswerRecord[]): Tally => tally(h);

export function perDeck(h: AnswerRecord[]): Map<string, Tally> {
  const groups = new Map<string, AnswerRecord[]>();
  for (const a of h) groups.set(a.deckId, [...(groups.get(a.deckId) ?? []), a]);
  return new Map([...groups].map(([k, v]) => [k, tally(v)]));
}

/** ジャンル別の集計。genreOf はデッキIDからジャンル名(未分類を含む)を返す。 */
export function perGenre(h: AnswerRecord[], genreOf: (deckId: string) => string): Map<string, Tally> {
  const groups = new Map<string, AnswerRecord[]>();
  for (const a of h) {
    const g = genreOf(a.deckId);
    groups.set(g, [...(groups.get(g) ?? []), a]);
  }
  return new Map([...groups].map(([k, v]) => [k, tally(v)]));
}
export function pinStats(h: AnswerRecord[]): Map<string, Tally> {
  const groups = new Map<string, AnswerRecord[]>();
  for (const a of h) groups.set(a.pinId, [...(groups.get(a.pinId) ?? []), a]);
  return new Map([...groups].map(([k, v]) => [k, tally(v)]));
}

export const WEAK_THRESHOLD = 0.7;

/** 1回以上回答があり正答率が70%未満のピン(正答率の昇順)。 */
export function weakPins(h: AnswerRecord[]): { pinId: string; tally: Tally }[] {
  return [...pinStats(h)]
    .filter(([, t]) => t.accuracy < WEAK_THRESHOLD)
    .map(([pinId, t]) => ({ pinId, tally: t }))
    .sort((a, b) => a.tally.accuracy - b.tally.accuracy);
}
