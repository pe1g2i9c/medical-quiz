import { useEffect, useState } from 'react';
import { getImageUrl } from '../db/storage';

/** 画像の署名付き URL を解決する。アンマウント後は state を更新しない */
export function useImageUrl(rec?: { storagePath: string }): { url?: string; error?: string } {
  const path = rec?.storagePath;
  const [state, setState] = useState<{ path?: string; url?: string; error?: string }>({});
  useEffect(() => {
    if (!path) return;
    let alive = true;
    getImageUrl({ storagePath: path })
      .then((url) => alive && setState({ path, url }))
      .catch(() => alive && setState({ path, error: '画像を読み込めませんでした' }));
    return () => {
      alive = false;
    };
  }, [path]);
  if (!path || state.path !== path) return {};
  return { url: state.url, error: state.error };
}
