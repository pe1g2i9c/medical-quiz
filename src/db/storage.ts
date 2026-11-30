import { copy, downloadData, getUrl, list, remove, uploadData } from 'aws-amplify/storage';
import { getSession, onSessionReset } from './amplify';
import { AppError, toAppError, withRetry } from './errors';
import { MAX_PAGES } from './paginate';

const URL_TTL_SEC = 900;
const URL_MARGIN_MS = 60_000;

const urlCache = new Map<string, { url: string; expiresAt: number }>();
const inflight = new Map<string, Promise<string>>();
onSessionReset(() => {
  urlCache.clear();
  inflight.clear();
});

const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await withRetry(fn);
  } catch (e) {
    const ae = toAppError(e);
    // S3 側の失敗は「画像の保存/取得に失敗しました」にまとめる(認証切れは除く)
    if (ae.kind === 'auth' || ae.kind === 'network') throw ae;
    throw new AppError('storage', '画像の保存/取得に失敗しました。', e, ae.errorType);
  }
};

export const privatePath = (identityId: string, imageId: string) => `private-images/${identityId}/${imageId}`;
export const publishedPrefix = (identityId: string, publicDeckId: string) => `published/${identityId}/${publicDeckId}/`;

export async function uploadImage(path: string, blob: Blob, mimeType: string): Promise<void> {
  await wrap(() => uploadData({ path, data: blob, options: { contentType: mimeType } }).result);
}

/** 非公開画像を公開用の場所へコピーする(source の identityId は URI エンコード) */
export async function copyToPublished(imageId: string, publicDeckId: string): Promise<string> {
  const { identityId } = await getSession();
  const destination = `${publishedPrefix(identityId, publicDeckId)}${imageId}`;
  await wrap(() =>
    copy({
      source: { path: `private-images/${encodeURIComponent(identityId)}/${imageId}` },
      destination: { path: destination },
    }),
  );
  return destination;
}

export async function removeObject(path: string): Promise<void> {
  await wrap(async () => remove({ path }));
}

/** prefix 配下の全オブジェクトのパス。nextToken が空になるまで繰り返す(options.listAll は使わない) */
export async function listAllObjects(prefix: string): Promise<string[]> {
  const out: string[] = [];
  let nextToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await wrap(() => list({ path: prefix, options: { nextToken } }));
    for (const i of r.items) if (i.path && !i.path.endsWith('/')) out.push(i.path);
    if (!r.nextToken) return out;
    nextToken = r.nextToken;
  }
  throw new AppError('server', '件数が多すぎて取得できません');
}

/** 署名付き URL(期限の 60 秒前まで再利用。同じパスの同時要求は 1 つにまとめる) */
export function getImageUrl(rec: { storagePath: string }): Promise<string> {
  const path = rec.storagePath;
  const hit = urlCache.get(path);
  if (hit && hit.expiresAt - URL_MARGIN_MS > Date.now()) return Promise.resolve(hit.url);
  const pending = inflight.get(path);
  if (pending) return pending;
  const p = wrap(() => getUrl({ path, options: { expiresIn: URL_TTL_SEC } }))
    .then((r) => {
      const url = r.url.toString();
      urlCache.set(path, { url, expiresAt: r.expiresAt.getTime() });
      return url;
    })
    .finally(() => inflight.delete(path));
  inflight.set(path, p);
  return p;
}

/** エクスポート専用: 画像本体を Blob で取得する */
export async function fetchImageBlob(rec: { storagePath: string }): Promise<Blob> {
  return wrap(async () => {
    const { body } = await downloadData({ path: rec.storagePath }).result;
    return body.blob();
  });
}
