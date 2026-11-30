import type { Deck } from '../types';

export const UNCATEGORIZED = '未分類';
export const PRESET_GENRES = ['解剖学', '骨学', '組織学', '生理学', '病理学', '生化学', 'その他'] as const;
export const ALL_GENRES = 'すべて';

type G = Pick<Deck, 'genre'>;
export type GenreSelection = { all: true } | { genre: string | undefined };

/** 前後の空白を除去し、空文字・「未分類」は undefined にする。 */
export function normalizeGenre(g: string | undefined | null): string | undefined {
  const t = g?.trim();
  return !t || t === UNCATEGORIZED ? undefined : t;
}

export const genreLabel = (deck: G): string => normalizeGenre(deck.genre) ?? UNCATEGORIZED;

/** 選択肢: プリセット(固定順) → 既存デッキで使われている独自ジャンル(五十音順)。 */
export function genreOptions(decks: G[]): string[] {
  const presets: string[] = [...PRESET_GENRES];
  const custom = new Set<string>();
  for (const d of decks) {
    const g = normalizeGenre(d.genre);
    if (g && !presets.includes(g)) custom.add(g);
  }
  return [...presets, ...[...custom].sort((a, b) => a.localeCompare(b, 'ja'))];
}

/** デッキのあるジャンルのみ、genreOptions の順で。未分類は最後。 */
export function groupDecksByGenre<T extends G>(decks: T[]): { genre: string | undefined; label: string; decks: T[] }[] {
  const out: { genre: string | undefined; label: string; decks: T[] }[] = [];
  for (const g of genreOptions(decks)) {
    const list = decks.filter((d) => normalizeGenre(d.genre) === g);
    if (list.length) out.push({ genre: g, label: g, decks: list });
  }
  const none = decks.filter((d) => normalizeGenre(d.genre) === undefined);
  if (none.length) out.push({ genre: undefined, label: UNCATEGORIZED, decks: none });
  return out;
}

/** チップ用: 先頭が「すべて」、続いてデッキのあるジャンル。 */
export function genreCounts(decks: G[]): { label: string; genre: string | undefined; all?: boolean; count: number }[] {
  return [
    { label: ALL_GENRES, genre: undefined, all: true, count: decks.length },
    ...groupDecksByGenre(decks).map((g) => ({ label: g.label, genre: g.genre, count: g.decks.length })),
  ];
}

export function filterDecksByGenre<T extends G>(decks: T[], sel: GenreSelection): T[] {
  if ('all' in sel) return decks;
  return decks.filter((d) => normalizeGenre(d.genre) === normalizeGenre(sel.genre));
}

export const isSameSelection = (a: GenreSelection, b: GenreSelection): boolean =>
  'all' in a || 'all' in b ? 'all' in a && 'all' in b : normalizeGenre(a.genre) === normalizeGenre(b.genre);