import { useCallback, useEffect, useState } from 'react';
import { getSession } from '../db/amplify';
import { getPublishState, loadNickname, publishDeck, unpublishDeck, type PublishState } from '../db/publish';
import { validateNickname } from '../logic/validate';

/** DeckPage の「公開」セクション。公開コピー方式(公開すると別のコピーが作られる) */
export default function PublishPanel({ deckId, onChanged, embedded }: { deckId: string; onChanged: () => void; embedded?: boolean }) {
  const [state, setState] = useState<PublishState | null>(null);
  const [nickname, setNickname] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try {
      setState((await getPublishState(deckId)) ?? {});
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [deckId]);

  useEffect(() => {
    void load();
    void getSession().then((s) => setNickname((n) => n || loadNickname(s.sub))).catch(() => undefined);
  }, [load]);

  if (loadError) return <p className="error">公開状態を読み込めませんでした: {loadError} <button type="button" onClick={() => void load()}>再読み込み</button></p>;
  if (!state) return <p className="muted">公開状態を読み込み中…</p>;

  const published = !!state.publishedDeckId;
  const pending = !published && !!state.pendingPublicId;

  let nickError = '';
  try {
    validateNickname(nickname);
  } catch (e) {
    nickError = (e as Error).message;
  }
  const canPublish = !busy && agreed && !nickError;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      setAgreed(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setProgress('');
      await load();
      onChanged();
    }
  };

  const doPublish = () => run(() => publishDeck(deckId, nickname, (d, t) => setProgress(`${d} / ${t} 枚`)));
  const doUnpublish = (message: string) => {
    if (!confirm(message)) return Promise.resolve();
    return run(() => unpublishDeck(deckId));
  };

  const form = (label: string) => (
    <>
      <div className="warn-box">
        <strong>著作権にご注意ください。</strong>
        公開できるのは、自作の画像、またはライセンス上公開が許可されている画像だけです。教科書・スライド・ウェブ上の画像は、通常は公開できません。患者さんを特定できる画像や情報はアップロードしないでください。公開すると、ログインしている全員がこのクイズの画像とピンを見られます(メールアドレスは表示されません)。
      </div>
      <label>
        公開用ニックネーム(1〜20文字。メールアドレスは入力しないでください)
        <input value={nickname} maxLength={40} onChange={(e) => setNickname(e.target.value)} placeholder="例: たろう" />
      </label>
      {nickname && nickError && <p className="error">{nickError}</p>}
      <label className="check">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        上記を理解し、これらの画像を公開する権利があります
      </label>
      <div className="row">
        <button type="button" className="primary" disabled={!canPublish} onClick={() => void doPublish()}>{label}</button>
      </div>
    </>
  );

  const Wrap = embedded ? 'div' : 'section';
  return (
    <Wrap>
      {!embedded && <h3>公開</h3>}
      {pending && (
        <div className="warn-box" role="alert">
          <p><strong>公開が中途半端です</strong></p>
          <p>前回の公開が完了していません。公開途中の画像がほかのユーザーから見える可能性があるため、取り消してください。</p>
          <div className="row">
            <button type="button" className="danger" disabled={busy} onClick={() => void doUnpublish('公開を取り消しますか?')}>公開を取り消す</button>
          </div>
        </div>
      )}
      {published ? (
        <>
          <p>
            <span className="tag">公開中</span> クイズ選択ページに「みんな」バッジ付きで表示されています。
          </p>
          <p className="muted">公開されているのは公開時点のコピーです。変更を反映するには再公開してください。</p>
          {form('公開内容を更新(再公開)')}
          <div className="row">
            <button type="button" className="danger" disabled={busy} onClick={() => void doUnpublish('公開を取り消しますか? 公開コピーは削除されます(元のクイズは残ります)。')}>公開を取り消す</button>
          </div>
        </>
      ) : (
        !pending && form('公開する')
      )}
      {busy && <p className="progress" role="status">処理中… {progress}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </Wrap>
  );
}
