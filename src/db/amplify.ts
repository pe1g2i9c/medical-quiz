import { fetchAuthSession, getCurrentUser } from 'aws-amplify/auth';
import { generateClient } from 'aws-amplify/data';
import { Hub } from 'aws-amplify/utils';
import type { Schema } from '../../amplify/data/resource';
import { AppError, MSG, toAppError, type GqlError } from './errors';

type Client = ReturnType<typeof generateClient<Schema>>;

let client: Client | null = null;
/** Amplify.configure の後に呼ばれるため、初回利用時に生成する */
export function getClient(): Client {
  client ??= generateClient<Schema>();
  return client;
}

export interface Session {
  sub: string;
  identityId: string;
}

let session: Promise<Session> | null = null;
const resetListeners = new Set<() => void>();

/** サインイン/サインアウト時に破棄したいキャッシュを登録する */
export function onSessionReset(fn: () => void): void {
  resetListeners.add(fn);
}

export function resetSession(): void {
  session = null;
  for (const fn of resetListeners) fn();
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  Hub.listen('auth', ({ payload }) => {
    if (payload.event === 'signedIn' || payload.event === 'signedOut') resetSession();
  });
}

/** 自分の Cognito sub と identityId(メモ化) */
export function getSession(): Promise<Session> {
  listen();
  session ??= (async () => {
    try {
      const [{ userId }, auth] = await Promise.all([getCurrentUser(), fetchAuthSession()]);
      if (!auth.identityId) throw new AppError('auth', MSG.auth);
      return { sub: userId, identityId: auth.identityId };
    } catch (e) {
      session = null;
      throw toAppError(e);
    }
  })();
  return session;
}

/** セッション(トークン)が有効か確認する。無ければ auth エラー */
export async function ensureSession(): Promise<void> {
  try {
    const s = await fetchAuthSession();
    if (!s.tokens?.idToken) throw new AppError('auth', MSG.auth);
  } catch (e) {
    throw toAppError(e);
  }
}

/** get の結果: data があれば返す。null かつ認可エラーのときはセッションを確認し、有効なら undefined(見つからない) */
export async function getOrUndefined<T>(r: { data: T | null; errors?: GqlError[] }): Promise<T | undefined> {
  if (r.data) return r.data;
  if (r.errors?.length) {
    const ae = toAppError(r.errors);
    if (ae.kind !== 'auth') throw ae;
    await ensureSession(); // 期限切れなら auth エラーを throw
  }
  return undefined;
}
