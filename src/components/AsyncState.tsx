interface Props {
  loading: boolean;
  error?: string;
  onReload: () => void;
}

/** 読み込み中/失敗の表示。どちらでもなければ何も描画しない */
export default function AsyncState({ loading, error, onReload }: Props) {
  if (error) {
    return (
      <div className="error" role="alert">
        <p>読み込みに失敗しました: {error}</p>
        <button type="button" onClick={onReload}>再読み込み</button>
      </div>
    );
  }
  if (loading) return <p className="muted">読み込み中…</p>;
  return null;
}
