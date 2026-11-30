import { CONFLICT_ERROR_TYPE, RejectedError, toAppError, withRetry, type GqlError } from './errors';

interface Res {
  data: unknown;
  errors?: GqlError[];
}

/**
 * 作成結果を create のエラー種別で分類する(Amplify 非依存)。
 * - 成功 → 'created'
 * - ConditionalCheckFailed のとき get に進み、読めれば自分のレコード('exists')、読めなければ他人の ID(RejectedError)
 * - それ以外のエラーは throw(一時的な失敗。呼び出し側が failures として扱う)
 */
export async function createWithClassification(create: () => Promise<Res>, get: () => Promise<Res>): Promise<'created' | 'exists'> {
  const r = await withRetry(async () => {
    const x = await create();
    if (x.errors?.length && !CONFLICT_ERROR_TYPE.test(x.errors[0].errorType ?? '')) throw toAppError(x.errors);
    return x;
  });
  if (!r.errors?.length) return 'created';
  const g = await withRetry(async () => {
    const x = await get();
    if (x.errors?.length && toAppError(x.errors).kind !== 'auth') throw toAppError(x.errors);
    return x;
  });
  if (g.data) return 'exists';
  throw new RejectedError('この ID は使用できません');
}
