import type { Pin } from '../types';

export function shuffle<T>(arr: T[], rng: () => number = Math.random): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function distinctLabels(pins: Pin[]): string[] {
  return [...new Set(pins.map((p) => p.label.trim()).filter(Boolean))];
}

/** 正解を含む2〜4個の選択肢(シャッフル済み)。ラベルが足りなければ少なくなる。 */
export function buildChoices(pin: Pin, allPins: Pin[], rng: () => number = Math.random): string[] {
  const correct = pin.label.trim();
  const others = distinctLabels(allPins).filter((l) => l !== correct);
  return shuffle([correct, ...shuffle(others, rng).slice(0, 3)], rng);
}
