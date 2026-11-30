import { useCallback, useEffect, useState } from 'react';
import type { DragEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import AsyncState from '../components/AsyncState';
import GenreSelect from '../components/GenreSelect';
import ImageNameEdit from '../components/ImageNameEdit';
import PublishPanel from '../components/PublishPanel';
import { addImage, deleteImage, getDeck, listDecks, listImages, renameImage, updateDeck } from '../db/db';
import { getPublishState, type PublishState } from '../db/publish';
import { distinctLabels } from '../logic/choices';
import { loadFormat } from '../logic/format';
import { ALLOWED_IMAGE_TYPES } from '../logic/limits';
import { useImageUrl } from '../hooks/useImageUrl';
import type { Deck, ImageRecord } from '../types';

const ACCEPT = [...ALLOWED_IMAGE_TYPES];

function Thumb({ rec }: { rec: ImageRecord }) {
  const { url } = useImageUrl(rec);
  return url ? <img src={url} alt="" className="thumb" /> : <div className="thumb" />;
}

export default function DeckPage() {
  const { deckId = '' } = useParams();
  const [deck, setDeck] = useState<Deck | null | undefined>();
  const [allDecks, setAllDecks] = useState<Deck[]>([]);
  const [images, setImages] = useState<ImageRecord[]>([]);
  const [weak, setWeak] = useState(false);
  const [msgs, setMsgs] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pub, setPub] = useState<PublishState | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  // 作成直後だけ表示する案内。履歴の state は消して、再読み込みでは出さない
  const [justCreated, setJustCreated] = useState(() => (location.state as { justCreated?: boolean } | null)?.justCreated === true);
  useEffect(() => {
    if ((location.state as { justCreated?: boolean } | null)?.justCreated) navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);

  const load = useCallback(async () => {
    try {
      const d = await getDeck(deckId);
      setDeck(d ?? null);
      if (d) {
        setAllDecks(await listDecks());
        setImages(await listImages(deckId));
        // 公開状態は見出しの表示用。取得できなくても他の表示は続ける(公開パネル側にエラーが出る)
        setPub((await getPublishState(deckId).catch(() => null)) ?? null);
      }
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [deckId]);
  useEffect(() => {
    void load();
  }, [load]);

  const upload = async (files: File[]) => {
    const results: string[] = [];
    setBusy(true);
    for (const f of files) {
      try {
        await addImage(deckId, f);
      } catch (e) {
        results.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    setBusy(false);
    setMsgs(results);
    await load();
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void upload([...e.dataTransfer.files]);
  };

  const remove = async (i: ImageRecord) => {
    if (!confirm(`画像「${i.name}」を削除しますか? ピンと学習履歴も削除されます。`)) return;
    try {
      await deleteImage(i.id);
      setMsgs([]);
    } catch (e) {
      setMsgs([`削除に失敗しました: ${(e as Error).message}`]);
    }
    await load();
  };

  if (loadError) return <AsyncState loading={false} error={loadError} onReload={() => void load()} />;
  if (deck === undefined) return <p>読み込み中…</p>;
  if (deck === null) return <p>クイズが見つかりません。<Link to="/mypage">マイページへ</Link></p>;

  const pins = images.flatMap((i) => i.pins);
  const labels = distinctLabels(pins).length;
  const format = loadFormat();
  const q = `?format=${format}${weak ? '&weak=1' : ''}`;
  const canStart = format === 'typed' ? pins.length >= 1 : labels >= 2;
  const ready = images.length > 0 && pins.length > 0;
  const pubChip = pub?.pendingPublicId && !pub.publishedDeckId ? '公開が中途半端' : pub?.publishedDeckId || deck.publishedDeckId ? '公開中' : '未公開';

  return (
    <div className="deck-page">
      <p><Link to="/mypage">← マイページ</Link></p>
      <h2>{deck.name}</h2>
      {justCreated && (
        <div className="banner banner-success" role="status">
          <p>クイズ「{deck.name}」を作成しました。次は画像を追加しましょう。</p>
          <button type="button" className="linklike" onClick={() => setJustCreated(false)}>閉じる</button>
        </div>
      )}
      <div className="row">
        <span className="muted">ジャンル</span>
        <GenreSelect
          value={deck.genre}
          decks={allDecks}
          onChange={async (genre) => {
            try {
              await updateDeck({ ...deck, genre });
              setMsgs([]);
            } catch (e) {
              setMsgs([`ジャンルを変更できませんでした: ${(e as Error).message}`]);
            }
            await load();
          }}
        />
      </div>

      <section className="step-card" aria-labelledby="deck-step1">
        <div className="step-head">
          <span className="step-num" aria-hidden="true">1</span>
          <div className="grow">
            <h3 id="deck-step1">画像を追加</h3>
            <p className="step-help">解剖図や標本の写真をドラッグ&ドロップ、またはファイルを選択</p>
          </div>
          <span className={'tag status-chip' + (images.length === 0 ? ' pending' : '')}>{images.length === 0 ? '未追加' : `画像 ${images.length}枚`}</span>
        </div>
        <div
          className={'drop' + (over ? ' over' : '')}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <p>ここに画像をドラッグ&ドロップ(png / jpg / webp / svg、10MBまで)</p>
          <label className="btn">
            ファイルを選択
            <input
              type="file"
              hidden
              multiple
              accept={ACCEPT.join(',')}
              onChange={(e) => {
                void upload([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
          </label>
        </div>
        {busy && <p className="progress" role="status">アップロード中…</p>}
        {msgs.length > 0 && (
          <div className="error" role="alert">
            <p>追加できなかった項目があります:</p>
            <ul>{msgs.map((m, i) => <li key={i}>{m}</li>)}</ul>
          </div>
        )}
      </section>

      <section className="step-card" aria-labelledby="deck-step2">
        <div className="step-head">
          <span className="step-num" aria-hidden="true">2</span>
          <div className="grow">
            <h3 id="deck-step2">ピンを置いて問題にする</h3>
            <p className="step-help">画像を開いて、答えさせたい場所をタップして名前を入力します。範囲ツールで範囲も指定できます</p>
          </div>
          <span className={'tag status-chip' + (pins.length === 0 ? ' pending' : '')}>{pins.length === 0 ? '未作成' : `ピン ${pins.length}個`}</span>
        </div>
        {images.length === 0 && <p className="muted">先にステップ1で画像を追加してください。</p>}
        <ul className="cards">
          {images.map((i) => (
            <li key={i.id} className="card">
              <Thumb rec={i} />
              <div className="grow">
                <ImageNameEdit
                  name={i.name}
                  onSave={async (n) => {
                    await renameImage(i.id, n);
                    await load();
                  }}
                >
                  <Link to={`/deck/${deckId}/image/${i.id}`} className="card-title">{i.name}</Link>
                </ImageNameEdit>
                <div className="muted">ピン {i.pins.length} 個</div>
              </div>
              <Link className="btn primary" to={`/deck/${deckId}/image/${i.id}`}>ピンを編集</Link>
              <button type="button" className="danger" onClick={() => remove(i)}>削除</button>
            </li>
          ))}
        </ul>
      </section>

      <section className="step-card" aria-labelledby="deck-step3">
        <div className="step-head">
          <span className="step-num" aria-hidden="true">3</span>
          <div className="grow">
            <h3 id="deck-step3">公開<span className="step-optional">任意</span></h3>
            <p className="step-help">友人と共有したいときだけ。自分だけで使うならスキップできます</p>
          </div>
          <span className={'tag status-chip' + (pubChip === '公開が中途半端' ? ' pending' : '')}>{pubChip}</span>
        </div>
        <PublishPanel deckId={deckId} embedded onChanged={() => void load()} />
      </section>

      {ready && (
        <section className="start-area" aria-label="このクイズを解く">
          <label className="check">
            <input type="checkbox" checked={weak} onChange={(e) => setWeak(e.target.checked)} />
            苦手・未回答を優先
          </label>
          {canStart ? (
            <Link className="btn primary start-btn" to={`/deck/${deckId}/quiz/identify${q}`}>このクイズを解く</Link>
          ) : (
            <button type="button" className="btn primary start-btn" disabled>このクイズを解く</button>
          )}
          <p className="muted">解答形式: {format === 'typed' ? '自分で解答(入力)' : '選択問題(4択)'}(クイズ選択ページで変更できます)</p>
          {!canStart && <p className="muted">{format === 'typed' ? '出題するにはピンが1個以上必要です。' : '選択問題には名前の異なるピンが2種類以上必要です。'}</p>}
        </section>
      )}
    </div>
  );
}