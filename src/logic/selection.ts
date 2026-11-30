import type { AnswerRecord } from '../types';
import { pinStats } from './stats';
import { shuffle } from './choices';

/** 苦手・未回答を優先する場合、未回答 → 正答率の低い順(同順位はランダム)。 */
export function pickQuestions<T extends { id: string }>(
  items: T[],
  history: AnswerRecord[],
  opts: { count: number; prioritizeWeak: boolean },
  rng: () => number = Math.random,
): T[] {
  const shuffled = shuffle(items, rng);
  if (!opts.prioritizeWeak) return shuffled.slice(0, opts.count);
  const stats = pinStats(history);
  const score = (id: string) => {
    const t = stats.get(id);
    return t ? 1 - t.accuracy : 2;
  };
  return shuffled
    .map((item, i) => ({ item, i }))
    .sort((a, b) => score(b.item.id) - score(a.item.id) || a.i - b.i)
    .slice(0, opts.count)
    .map((x) => x.item);
}
