import { useState } from 'react';
import { exportAll, importMerge, type Progress } from '../db/exportImport';
import { IMPORT_FILE_MAX_BYTES } from '../logic/limits';

export default function DataPage() {
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [mergeSame, setMergeSame] = useState(true);

  const doExport = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const data = await exportAll(setProgress);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      const a = document.createElement('a');
      const d = new Date();
      const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      a.href = url;
      a.download = `anatomy-quiz-${ymd}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setMsg({ text: '書き出しました。', ok: true });
    } catch (e) {
      setMsg({ text: (e as Error).message, ok: false });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const doMerge = async (file: File) => {
    if (file.size > IMPORT_FILE_MAX_BYTES) {
      setMsg({ text: 'ファイルが大きすぎます(100MBまで)。', ok: false });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      let json: unknown;
      try {
        json = JSON.parse(await file.text());
      } catch {
        throw new Error('JSONファイルとして読み込めません');
      }
      const r = await importMerge(json, setProgress, mergeSame);
      const parts = [
        ...r.merged.map((m) => `既存のクイズ「${m.name}」に画像 ${m.images}枚`),
        ...(r.decks > 0 || r.merged.length === 0 ? [`新しいクイズ ${r.decks}件・画像 ${r.images}枚`] : []),
      ];
      setMsg({ text: `追加しました(${parts.join('、')})`, ok: true });
    } catch (e) {
      setMsg({ text: `読み込みに失敗しました(アカウントのデータは変更されていません): ${(e as Error).message}`, ok: false });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <>
      <h2>データの書き出し・読み込み</h2>
      <p>アカウントのデータ(クイズ・画像・ピン・学習履歴)をJSONファイルとして書き出し、追加読み込みできます。サンプル(samples フォルダのJSON)もここから読み込めます。</p>
      <section>
        <button type="button" className="primary" disabled={busy} onClick={() => void doExport()}>書き出し</button>
      </section>
      <section>
        <label className="btn">
          追加読み込み(既存データは残す)
          <input
            type="file"
            hidden
            disabled={busy}
            accept="application/json,.json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void doMerge(f);
            }}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={mergeSame} disabled={busy} onChange={(e) => setMergeSame(e.target.checked)} />
          同じ名前のクイズがある場合は、そのクイズに画像を追加する
        </label>
        <p className="muted">オフにすると、常に新しいクイズとして作成します。</p>
        <p className="muted">読み込むたびに新しいクイズ・画像として作成されます。同じファイルを2回読み込むと、クイズや画像が重複して追加されます。画像は10MBまで、ファイルは100MBまでです。</p>
      </section>
      {busy && progress && <p className="progress" role="status">{progress.label} {progress.done} / {progress.total}</p>}
      {msg && <p className={msg.ok ? 'success' : 'error'} role="status">{msg.text}</p>}
      <p className="muted">画像は、ご自身に利用権のあるもの(自作、ライセンス許諾済みなど)のみ使用してください。</p>
    </>
  );
}
