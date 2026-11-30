import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import ImageStage, { type AreaOverlay, type Marker, type SpanOverlay } from '../components/ImageStage';
import ImageNameEdit from '../components/ImageNameEdit';
import { getImage, newId, renameImage, updateImage } from '../db/db';
import { useImageUrl } from '../hooks/useImageUrl';
import { withSpan } from '../logic/span';
import type { ImageRecord, Pin } from '../types';

export default function PinEditorPage() {
  const { deckId = '', imageId = '' } = useParams();
  const [rec, setRec] = useState<ImageRecord | null | undefined>();
  const [draft, setDraft] = useState<Pin | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [tool, setTool] = useState<'pin' | 'span'>('pin');
  const [error, setError] = useState('');
  const { url, error: imgError } = useImageUrl(rec || undefined);

  useEffect(() => {
    getImage(imageId)
      .then((r) => setRec(r ?? null))
      .catch((e: Error) => setError(`読み込みに失敗しました: ${e.message}`));
  }, [imageId]);

  if (rec === undefined) return error ? <p className="error">{error}</p> : <p>読み込み中…</p>;
  if (rec === null) return <p>画像が見つかりません。<Link to={`/deck/${deckId}`}>クイズへ</Link></p>;

  const persist = async (pins: Pin[]) => {
    const next = { ...rec, pins };
    try {
      await updateImage(next);
      setRec(next);
      setError('');
      return true;
    } catch (e) {
      setError(`保存に失敗しました: ${(e as Error).message}`);
      return false;
    }
  };

  const save = async () => {
    if (!draft || !draft.label.trim()) return;
    const clean: Pin = { ...draft, label: draft.label.trim(), note: draft.note?.trim() || undefined };
    // 保存に失敗したら編集中のドラフトを閉じない
    if (await persist(isNew ? [...rec.pins, clean] : rec.pins.map((p) => (p.id === clean.id ? clean : p)))) setDraft(null);
  };

  const remove = async () => {
    if (!draft) return;
    if (!isNew) {
      if (!confirm(`${draft.span || draft.area ? '範囲' : 'ピン'}「${draft.label}」を削除しますか?`)) return;
      if (!(await persist(rec.pins.filter((p) => p.id !== draft.id)))) return;
    }
    setDraft(null);
  };

  const select = (id: string) => {
    const p = rec.pins.find((x) => x.id === id);
    if (p) {
      setDraft({ ...p });
      setIsNew(false);
    }
  };

  const markers: Marker[] = [];
  const areas: AreaOverlay[] = [];
  const spans: SpanOverlay[] = [];
  rec.pins.forEach((p, i) => {
    const text = `${i + 1}. ${p.label}`;
    if (p.span) {
      if (draft?.id !== p.id) spans.push({ id: p.id, span: p.span, kind: 'default', text });
    } else if (p.area) {
      areas.push({ id: p.id, area: p.area, kind: draft?.id === p.id ? 'selected' : 'default', text });
    } else {
      markers.push({ id: p.id, x: p.x, y: p.y, text: String(i + 1), kind: draft?.id === p.id ? 'selected' : 'default' });
    }
  });
  if (draft && isNew && !draft.span && !draft.area) markers.push({ id: draft.id, x: draft.x, y: draft.y, text: '+', kind: 'selected' });

  return (
    <>
      <p><Link to={`/deck/${deckId}`}>← クイズに戻る</Link></p>
      <h2>
        <ImageNameEdit
          name={rec.name}
          onSave={async (n) => {
            await renameImage(rec.id, n);
            setRec({ ...rec, name: n });
          }}
        >
          ピン編集: {rec.name}
        </ImageNameEdit>
      </h2>
      <div className="chips" role="group" aria-label="ツール">
        <button type="button" className={'chip' + (tool === 'pin' ? ' active' : '')} aria-pressed={tool === 'pin'} onClick={() => setTool('pin')}>ピン</button>
        <button type="button" className={'chip' + (tool === 'span' ? ' active' : '')} aria-pressed={tool === 'span'} onClick={() => setTool('span')}>範囲</button>
      </div>
      <p className="muted">
        {tool === 'pin'
          ? '画像をタップして、答えさせたい場所にピンを置きます。置いたピンをタップすると編集できます。'
          : '画像上で始点から終点までドラッグして、矢印で範囲を指定します(縦か横のうち大きく動かした向きに描かれます)。離すと名前と解説を入力できます。矢印のラベルか一覧から選ぶと、端のハンドルで長さを、矢印本体のドラッグで位置を調整できます。'}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <ImageStage
        src={url}
        error={imgError}
        markers={markers}
        areas={areas}
        spans={spans}
        onClickPoint={
          tool === 'pin'
            ? (x, y) => {
                setDraft({ id: newId(), x, y, label: '', note: '' });
                setIsNew(true);
              }
            : undefined
        }
        onDrawSpan={
          tool === 'span'
            ? (s) => {
                setDraft(withSpan({ id: newId(), x: 0, y: 0, label: '', note: '' }, s));
                setIsNew(true);
              }
            : undefined
        }
        editSpan={
          draft?.span
            ? { span: draft.span, label: draft.label || undefined, onChange: (s) => setDraft((d) => (d ? withSpan(d, s) : d)) }
            : undefined
        }
        onClickMarker={select}
        onClickArea={select}
        onClickSpan={select}
      />

      {draft && (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h3>{isNew ? (draft.span ? '新しい範囲' : '新しいピン') : draft.span ? '範囲を編集' : draft.area ? '範囲(旧・矩形)を編集' : 'ピンを編集'}</h3>
          {draft.area && !draft.span && (
            <p className="muted">旧形式(矩形)の範囲です。位置・大きさは変更できません。矢印で描き直す場合は、削除して「範囲」ツールで作り直してください。</p>
          )}
          <label>
            構造の名前(必須)
            <input value={draft.label} autoFocus onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="例: 右心房" />
          </label>
          <label>
            解説(任意)
            <textarea rows={3} value={draft.note ?? ''} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </label>
          <div className="row">
            <button type="submit" className="primary" disabled={!draft.label.trim()}>保存</button>
            <button type="button" onClick={() => setDraft(null)}>キャンセル</button>
            {!isNew && <button type="button" className="danger" onClick={remove}>削除</button>}
          </div>
        </form>
      )}

      <h3>ピン・範囲一覧</h3>
      {rec.pins.length === 0 && <p className="muted">ピン・範囲がありません。</p>}
      <ol className="pinlist">
        {rec.pins.map((p) => (
          <li key={p.id}>
            <button type="button" className="linklike" onClick={() => select(p.id)}>{p.label}</button>
            {p.span ? <> <span className="tag">範囲(矢印)</span></> : p.area ? <> <span className="tag">範囲(矩形)</span></> : null}
            {p.note && <span className="muted"> — {p.note}</span>}
          </li>
        ))}
      </ol>
    </>
  );
}
