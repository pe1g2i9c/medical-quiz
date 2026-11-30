import { useCallback, useEffect, useRef, useState } from 'react';

export interface AsyncResult<T> {
  data?: T;
  error?: string;
  loading: boolean;
  reload: () => Promise<void>;
}

/** 非同期の読み込み。reload で再取得できる。最新のリクエストの結果だけを反映する */
export function useAsync<T>(fn: () => Promise<T>): AsyncResult<T> {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    try {
      const data = await fnRef.current();
      if (alive.current && n === seq.current) setState({ data, loading: false });
    } catch (e) {
      if (alive.current && n === seq.current) setState((s) => ({ data: s.data, loading: false, error: (e as Error).message || '不明なエラー' }));
    }
  }, []);

  // 初回(StrictMode の二重実行でも最新の結果だけを使う)
  useEffect(() => {
    void reload();
  }, [reload]);

  return { ...state, reload };
}
