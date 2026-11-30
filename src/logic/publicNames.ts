export const PUBLIC_NAME_UNKNOWN = '公開クイズ(名前未取得)';
export const PUBLIC_NAME_DELETED = '削除された公開クイズ';

export interface PublicNameInfo {
  label: string;
  status: 'ok' | 'deleted' | 'unknown';
}

/**
 * 統計に出す公開デッキ名の解決(純粋)。
 * ids の先頭 cap 件だけが fetched を持つ。cap を超えた分と取得できなかった分は「名前未取得」。
 * 「削除された公開デッキ」にするのは、取得して undefined が返った場合だけ。
 */
export function resolvePublicDeckNames(
  ids: string[],
  fetched: Map<string, { name: string } | undefined>,
  cap: number,
): Map<string, PublicNameInfo> {
  const out = new Map<string, PublicNameInfo>();
  ids.forEach((id, i) => {
    if (i >= cap || !fetched.has(id)) {
      out.set(id, { label: PUBLIC_NAME_UNKNOWN, status: 'unknown' });
      return;
    }
    const d = fetched.get(id);
    out.set(id, d ? { label: `「${d.name}」(公開クイズ)`, status: 'ok' } : { label: PUBLIC_NAME_DELETED, status: 'deleted' });
  });
  return out;
}
