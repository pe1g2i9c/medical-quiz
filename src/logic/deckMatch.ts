import type { Deck } from '../types';

/** クイズ名の比較用に、前後の空白を除き Unicode NFKC で正規化する */
export function normalizeDeckName(name: string): string {
  return name.trim().normalize('NFKC');
}

/** 名前(正規化後)が同じ既存クイズのうち、作成日時が最も古いものを返す。なければ undefined(純粋) */
export function findSameNameDeck(decks: Pick<Deck, 'id' | 'name' | 'createdAt'>[], name: string): Pick<Deck, 'id' | 'name' | 'createdAt'> | undefined {
  const key = normalizeDeckName(name);
  let best: Pick<Deck, 'id' | 'name' | 'createdAt'> | undefined;
  for (const d of decks) {
    if (normalizeDeckName(d.name) !== key) continue;
    if (!best || d.createdAt < best.createdAt) best = d;
  }
  return best;
}
