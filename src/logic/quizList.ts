import type { Deck, PublicDeckInfo } from '../types';
import { genreOptions, normalizeGenre } from './genres';
import { isMine } from './publicCheck';

/** トップページで一覧にする「解けるクイズ」(自分のもの + 他人が公開したもの) */
export interface QuizItem {
  id: string;
  name: string;
  genre?: string;
  pinCount: number;
  /** 公開クイズ(他人のもの)のとき true */
  isPublic: boolean;
  authorName?: string;
}

/**
 * 自分のクイズと他人の公開クイズを1つの一覧にまとめる(純粋)。
 * 自分が公開したクイズは非公開の元と公開コピーの2件があるため、公開コピーは除く
 * (所有者 sub が自分、または自分のクイズの publishedDeckId に一致するもの)。
 * 並びは ジャンル(選択肢の順、未分類は最後) → 名前(五十音順)。
 */
export function mergeQuizItems(own: Deck[], pinsByDeck: Record<string, number>, pub: PublicDeckInfo[], sub: string): QuizItem[] {
  const ownPublished = new Set(own.map((d) => d.publishedDeckId).filter((v): v is string => !!v));
  const items: QuizItem[] = [
    ...own.map((d) => ({ id: d.id, name: d.name, genre: d.genre, pinCount: pinsByDeck[d.id] ?? 0, isPublic: false })),
    ...pub
      .filter((d) => !isMine(d, sub) && !ownPublished.has(d.id))
      .map((d) => ({ id: d.id, name: d.name, genre: d.genre, pinCount: d.pinCount, isPublic: true, authorName: d.authorName })),
  ];
  const order = genreOptions(items);
  const rank = (g: string | undefined) => {
    const n = normalizeGenre(g);
    return n === undefined ? order.length : order.indexOf(n);
  };
  return items.sort((a, b) => rank(a.genre) - rank(b.genre) || a.name.localeCompare(b.name, 'ja'));
}
