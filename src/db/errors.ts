// Amplify に依存しない純粋なエラー処理(テスト可能にするため)
export type ErrorKind = 'validation' | 'auth' | 'network' | 'server' | 'storage';

export class AppError extends Error {
  kind: ErrorKind;
  errorType?: string;
  cause?: unknown;
  constructor(kind: ErrorKind, message: string, cause?: unknown, errorType?: string) {
    super(message);
    this.name = 'AppError';
    this.kind = kind;
    this.cause = cause;
    this.errorType = errorType;
  }
}

/** 認可違反でない重複 create のエラー種別。実際の文字列は verify-backend が確認する */
export const CONFLICT_ERROR_TYPE = /ConditionalCheckFailed/i;

/** 呼び出し側が「復旧できない恒久的な拒否」として扱うエラー(移行の rejected) */
export class RejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RejectedError';
  }
}

export interface GqlError {
  message?: string;
  errorType?: string;
}

export const MSG = {
  auth: 'サインインの有効期限が切れました。ログアウトして、もう一度サインインしてください。',
  network: '通信に失敗しました。接続を確認して、もう一度お試しください。',
  storage: '画像の保存/取得に失敗しました。',
  server: (t: string) => `サーバーでエラーが発生しました(コード: ${t || '不明'})。`,
};

const AUTH_RE = /Unauthorized|NotAuthorized/i;
const THROTTLE_RE = /Throttl|ProvisionedThroughput|TooManyRequests/i;

/** GraphQL の errors や例外を AppError に変換する */
export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (Array.isArray(e)) {
    const first = (e[0] ?? {}) as GqlError;
    const t = first.errorType ?? '';
    if (AUTH_RE.test(t) || AUTH_RE.test(first.message ?? '')) return new AppError('auth', MSG.auth, e, t);
    return new AppError('server', MSG.server(t), e, t);
  }
  const err = e as { name?: string; message?: string } | null;
  const name = err?.name ?? '';
  const message = err?.message ?? '';
  if (AUTH_RE.test(name) || /not authenticated|No current user|credentials/i.test(message)) {
    return new AppError('auth', MSG.auth, e, name);
  }
  if (name === 'TypeError' || /Network|Failed to fetch|timeout|ECONN/i.test(`${name} ${message}`)) {
    return new AppError('network', MSG.network, e, name);
  }
  if (/AccessDenied|NoSuchKey|EntityTooLarge|S3|Storage/i.test(`${name} ${message}`)) {
    return new AppError('storage', MSG.storage, e, name);
  }
  return new AppError('server', MSG.server(name), e, name);
}

export interface GqlResult<T> {
  data: T | null;
  errors?: GqlError[];
}

/** errors があれば throw し、無ければ data を返す */
export function unwrap<T>(r: GqlResult<T>): T | null {
  if (r.errors?.length) throw toAppError(r.errors);
  return r.data;
}

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

/** network / server(スロットリング等)のみ 500ms・1500ms で再試行する。validation / auth は再試行しない */
export async function withRetry<T>(fn: () => Promise<T>, opts: { retries?: number; delays?: number[] } = {}): Promise<T> {
  const retries = opts.retries ?? 2;
  const delays = opts.delays ?? [500, 1500];
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const ae = e instanceof AppError ? e : toAppError(e);
      const retryable = ae.kind === 'network' || (ae.kind === 'server' && THROTTLE_RE.test(ae.errorType ?? ''));
      if (!retryable || i === retries) throw ae;
      await sleep(delays[Math.min(i, delays.length - 1)]);
    }
  }
  throw lastErr;
}
