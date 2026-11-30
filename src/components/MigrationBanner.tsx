import { useEffect, useState } from 'react';
import { getSession } from '../db/amplify';
import { deleteLegacyDatabase, getLegacySummary, openLegacySource, type LegacySummary } from '../db/legacy';
import { createMigrationTarget } from '../db/migrateTarget';
import {
  buildCompletionRecord,
  canOfferLegacyDelete,
  isMigrationComplete,
  runMigration,
  type CompletionRecord,
  type MigrationIssue,
  type MigrationProgress,
} from '../logic/migrate';

const migratedKey = (sub: string) => `anatomy-quiz:migrated:${sub}`;
const dismissedKey = (sub: string) => `anatomy-quiz:migration-dismissed:${sub}`;
const PHASE: Record<MigrationProgress['phase'], string> = { decks: 'クイズ', images: '画像', history: '履歴' };

function readRecord(sub: string): CompletionRecord | null {
  try {
    const v = localStorage.getItem(migratedKey(sub));
    return v ? (JSON.parse(v) as CompletionRecord) : null;
  } catch {
    return null;
  }
}

/** 旧 IndexedDB のデータをアカウントへ取り込むバナー(マイページ上部) */
export default function MigrationBanner({ onDone }: { onDone: () => void }) {
  const [sub, setSub] = useState<string>();
  const [summary, setSummary] = useState<LegacySummary | null>(null);
  const [record, setRecord] = useState<CompletionRecord | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<MigrationProgress | null>(null);
  const [failures, setFailures] = useState<MigrationIssue[]>([]);
  const [rejected, setRejected] = useState<MigrationIssue[]>([]);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const s = await getSession();
        const legacy = await getLegacySummary();
        if (!alive) return;
        setSub(s.sub);
        setSummary(legacy);
        setRecord(readRecord(s.sub));
        setDismissed(!!localStorage.getItem(dismissedKey(s.sub)));
      } catch {
        /* 旧データの確認に失敗しても、マイページは使えるようにする */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (!sub || !summary || dismissed) return null;

  const run = async () => {
    setRunning(true);
    setMsg('');
    setFailures([]);
    let source: Awaited<ReturnType<typeof openLegacySource>> | undefined;
    try {
      source = await openLegacySource();
      const r = await runMigration(source, createMigrationTarget(), sub, setProgress);
      setFailures(r.failures);
      setRejected(r.rejected);
      if (isMigrationComplete(r)) {
        const rec = buildCompletionRecord(r);
        localStorage.setItem(migratedKey(sub), JSON.stringify(rec));
        setRecord(rec);
      }
      if (r.droppedPins > 0) setMsg(`形式が不正だったピン ${r.droppedPins} 個は取り込まれませんでした。`);
      onDone();
    } catch (e) {
      setMsg(`取り込みに失敗しました: ${(e as Error).message}`);
    } finally {
      source?.close();
      setRunning(false);
    }
  };

  const removeLegacy = async () => {
    if (!confirm('このブラウザの旧データを削除します。アカウントに取り込み済みですが、この操作は取り消せません。よろしいですか?')) return;
    try {
      const r = await deleteLegacyDatabase();
      if (r === 'blocked') setMsg('他のタブでこのアプリを開いている場合は閉じてからもう一度お試しください。');
      else setSummary(await getLegacySummary());
    } catch (e) {
      setMsg(`削除に失敗しました: ${(e as Error).message}`);
    }
  };

  const issueList = (list: MigrationIssue[]) => (
    <ul>
      {list.map((f, i) => (
        <li key={i}>{f.name}: {f.reason}</li>
      ))}
    </ul>
  );

  const rejectedCount = record?.rejected ?? rejected.length;

  return (
    <div className="banner" role="region" aria-label="旧データの取り込み">
      {!record ? (
        <>
          <p>このブラウザに保存されている旧データがあります。アカウントに取り込みますか?</p>
          <p className="muted">クイズ {summary.decks} / 画像 {summary.images} / 履歴 {summary.history}</p>
          <div className="row">
            <button type="button" className="primary" disabled={running} onClick={() => void run()}>
              {failures.length > 0 ? 'もう一度取り込む' : '取り込む'}
            </button>
          </div>
          {running && progress && (
            <p className="progress" role="status">進捗 {progress.done} / {progress.total}({PHASE[progress.phase]})</p>
          )}
          {failures.length > 0 && (
            <div className="error">
              <p>{failures.length} 件を取り込めませんでした(通信エラーなど)。</p>
              {issueList(failures)}
            </div>
          )}
        </>
      ) : (
        <>
          <p>取り込みが完了しました。</p>
          {canOfferLegacyDelete({ failures: [], rejected: Array.from({ length: rejectedCount }) }) ? (
            <div className="row">
              <button type="button" className="danger" onClick={() => void removeLegacy()}>旧データを削除</button>
            </div>
          ) : (
            <>
              <p className="error">{rejectedCount} 件は取り込めませんでした。旧データは(取り込めなかった項目のために)このブラウザに残しています。</p>
              {rejected.length > 0 && issueList(rejected)}
              <div className="row">
                <button
                  type="button"
                  onClick={() => {
                    localStorage.setItem(dismissedKey(sub), '1');
                    setDismissed(true);
                  }}
                >
                  閉じる
                </button>
              </div>
            </>
          )}
        </>
      )}
      {msg && <p className="muted" role="status">{msg}</p>}
    </div>
  );
}
