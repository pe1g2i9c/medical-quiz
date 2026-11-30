import { AppError, toAppError, type GqlError } from './errors';

export interface Page<T> {
  data: T[] | null;
  nextToken?: string | null;
  errors?: GqlError[];
}

export const DEFAULT_PAGE_LIMIT = 500;
export const MAX_PAGES = 2000;

/**
 * nextToken が空になるまで全ページを取得する(純粋。Amplify 非依存)。
 * ページの errors は throw。ページ上限に達したら黙って切り捨てず throw する。
 */
export async function listAll<T>(
  fetchPage: (nextToken?: string) => Promise<Page<T>>,
  maxPages: number = MAX_PAGES,
): Promise<T[]> {
  const out: T[] = [];
  let token: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const r = await fetchPage(token);
    if (r.errors?.length) throw toAppError(r.errors);
    out.push(...(r.data ?? []));
    if (!r.nextToken) return out;
    token = r.nextToken;
  }
  throw new AppError('server', '件数が多すぎて取得できません');
}
