import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import AsyncState from '../components/AsyncState';
import { getSession } from '../db/amplify';
import { listAllImages, listDecks } from '../db/db';
import { listPublicDecks, listPublicImages } from '../db/publish';
import { useAsync } from '../hooks/useAsync';
import { distinctLabels } from '../logic/choices';
import { loadFormat, saveFormat } from '../logic/format';
import { filterDecksByGenre, genreCounts, genreLabel, isSameSelection, type GenreSelection } from '../logic/genres';
import { mergeQuizItems } from '../logic/quizList';
import type { AnswerFormat, Pin } from '../types';

export default function QuizStartPage() {
  const own = useAsync(async () => {
    const [d, imgs] = await Promise.all([listDecks(), listAllImages()]);
    const m: Record<string, Pin[]> = {};
    for (const i of imgs) (m[i.deckId] ??= []).push(...i.pins);
    return { decks: d, pinsByDeck: m };
  });
  // 公開クイズの一覧は別に取得する(失敗しても自分のクイズは使える)
  const pub = useAsync(async () => {
    const [list, s] = await Promise.all([listPublicDecks(), getSession()]);
    return { list, sub: s.sub };
  });
  const [filter, setFilter] = useState<GenreSelection>({ all: true });
  const [selected, setSelected] = useState<Set<string>>(new Set()); // 既定は未チェック
  const [pubPins, setPubPins] = useState<Record<string, Pin[]>>({});
  const [loadingPub, setLoadingPub] = useState(0);
  const [weak, setWeak] = useState(false);
  const [format, setFormat] = useState<AnswerFormat>(loadFormat);

  const ownData = own.data;
  const pubData = pub.data;
  const items = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const [id, p] of Object.entries(ownData?.pinsByDeck ?? {})) counts[id] = p.length;
    return mergeQuizItems(ownData?.decks ?? [], counts, pubData?.list ?? [], pubData?.sub ?? '');
  }, [ownData, pubData]);
  const publicIds = useMemo(() => new Set(items.filter((i) => i.isPublic).map((i) => i.id)), [items]);

  // 選択された公開クイズのピンは選択時に遅延取得してキャッシュする
  useEffect(() => {
    const missing = [...selected].filter((id) => publicIds.has(id) && !(id in pubPins));
    if (missing.length === 0) return;
    let alive = true;
    setLoadingPub((n) => n + 1);
    void Promise.all(missing.map(async (id) => [id, (await listPublicImages(id)).flatMap((i) => i.pins)] as const))
      .then((r) => alive && setPubPins((p) => ({ ...p, ...Object.fromEntries(r) })))
      .catch(() => alive && setPubPins((p) => ({ ...p, ...Object.fromEntries(missing.map((id) => [id, [] as Pin[]])) })))
      .finally(() => setLoadingPub((n) => n - 1));
    return () => {
      alive = false;
    };
  }, [selected, publicIds, pubPins]);

  const chips = useMemo(() => genreCounts(items), [items]);

  if (!ownData) return <AsyncState loading={own.loading} error={own.error} onReload={() => void own.reload()} />;

  const shown = filterDecksByGenre(items, filter);
  const startable = (list: typeof items) => list.filter((i) => i.pinCount > 0).map((i) => i.id);
  const pickGenre = (sel: GenreSelection) => {
    setFilter(sel);
    setSelected(new Set(startable(filterDecksByGenre(items, sel))));
  };
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allSelected = startable(shown).every((id) => selected.has(id));
  const chosen = shown.filter((i) => selected.has(i.id));
  const ids = chosen.filter((i) => !i.isPublic).map((i) => i.id);
  const pubIds = chosen.filter((i) => i.isPublic).map((i) => i.id);
  const pins = [...ids.flatMap((id) => ownData.pinsByDeck[id] ?? []), ...pubIds.flatMap((id) => pubPins[id] ?? [])];
  const labels = distinctLabels(pins).length;
  const q = `?decks=${ids.join(',')}${pubIds.length ? `&pub=${pubIds.join(',')}` : ''}${weak ? '&weak=1' : ''}&format=${format}`;
  const pubReady = loadingPub === 0 && pubIds.every((id) => id in pubPins);
  const canStart = pubReady && (format === 'typed' ? pins.length >= 1 : labels >= 2);

  const chosenCount = ids.length + pubIds.length;
  const formatLabel = format === 'typed' ? '自分で解答' : '選択問題';
  const reason = canStart
    ? ''
    : chosenCount === 0
      ? '出題するクイズを選んでください。'
      : !pubReady
        ? '公開クイズを読み込み中です…'
        : format === 'typed'
          ? '出題するにはピンが1個以上必要です。'
          : '選択問題には名前の異なるピンが2種類以上必要です。';
  const startButton = canStart ? (
    <Link className="btn primary start-btn" to={`/quiz/identify${q}`}>クイズを始める</Link>
  ) : (
    <button type="button" className="btn primary start-btn" disabled>クイズを始める</button>
  );
  const summary = `選択中: ${chosenCount}個のクイズ · 合計 ${pins.length}問 · 解答形式: ${formatLabel}`;
  const reasonView = !canStart && (
    <p className="start-reason" role="status">
      {chosenCount === 0 && <span aria-hidden="true">↑ まずステップ1でクイズを選んでください<br /></span>}
      {reason}
    </p>
  );

  return (
    <div className="quiz-start">
      <h2>クイズ</h2>
      <p className="muted">3つの手順ですぐに始められます。</p>
      {pub.error && (
        <p className="muted" role="status">
          公開クイズを読み込めませんでした。<button type="button" className="linklike" onClick={() => void pub.reload()}>再読み込み</button>
        </p>
      )}
      {pub.loading && <p className="muted">公開クイズを読み込み中…</p>}
      {items.length === 0 && !pub.loading ? (
        <section className="step-card step-empty">
          <p>まだクイズがありません。</p>
          <p className="muted">マイページでクイズを作成しましょう。</p>
          <div className="row">
            <Link className="btn primary" to="/mypage">クイズを作成する(マイページ)</Link>
          </div>
        </section>
      ) : (
        <>
          <section className="step-card" aria-labelledby="step1">
            <div className="step-head">
              <span className="step-num" aria-hidden="true">1</span>
              <div>
                <h3 id="step1">クイズを選ぶ</h3>
                <p className="step-help">出題したいクイズにチェックを入れます。ジャンルを押すと、そのジャンルの出題できるクイズをまとめて選べます。</p>
              </div>
            </div>
            <div className="chips" aria-label="ジャンル">
              {chips.map((c) => {
                const sel: GenreSelection = c.all ? { all: true } : { genre: c.genre };
                const active = isSameSelection(filter, sel);
                return (
                  <button key={c.label} type="button" className={'chip' + (active ? ' active' : '')} aria-pressed={active} onClick={() => pickGenre(sel)}>
                    {c.label}<span className="count">{c.count}</span>
                  </button>
                );
              })}
            </div>
            {shown.length === 0 && <p className="muted">このジャンルのクイズはありません。</p>}
            {shown.length > 0 && (
              <button
                type="button"
                className="linklike"
                onClick={() => setSelected((s) => {
                  const n = new Set(s);
                  for (const id of startable(shown)) {
                    if (allSelected) n.delete(id);
                    else n.add(id);
                  }
                  return n;
                })}
              >
                {allSelected ? '解除' : 'ジャンル内すべて選択'}
              </button>
            )}
            <div className="quiz-list">
              {shown.map((d) => (
                <label key={d.id} className={'check quiz-row' + (selected.has(d.id) ? ' selected' : '') + (d.pinCount === 0 ? ' disabled' : '')}>
                  <input type="checkbox" checked={selected.has(d.id)} disabled={d.pinCount === 0} onChange={() => toggle(d.id)} />
                  <span className="quiz-row-main">
                    <strong className="quiz-name">{d.name}</strong>
                    <span className="quiz-meta">
                      <span className="tag">{genreLabel(d)}</span>
                      <span className="tag">{d.isPublic ? `みんな · ${d.authorName}` : '自分'}</span>
                    </span>
                  </span>
                  <span className="muted quiz-count">{d.pinCount === 0 ? 'ピンなし' : `問題数 ${d.pinCount}`}</span>
                </label>
              ))}
            </div>
          </section>

          <section className="step-card" aria-labelledby="step2">
            <div className="step-head">
              <span className="step-num" aria-hidden="true">2</span>
              <div>
                <h3 id="step2">解答形式を選ぶ</h3>
                <p className="step-help">答え方を選びます。選んだ形式は次回も使われます。</p>
              </div>
            </div>
            <div className="format-options" role="group" aria-label="解答形式">
              {([
                ['choice', '選択問題(4択)', '4つの選択肢から選ぶ'],
                ['typed', '自分で解答(入力)', '名称を入力する'],
              ] as const).map(([f, label, desc]) => (
                <button
                  key={f}
                  type="button"
                  className={'format-card' + (format === f ? ' active' : '')}
                  aria-pressed={format === f}
                  onClick={() => {
                    setFormat(f);
                    saveFormat(f);
                  }}
                >
                  <span className="format-title">{label}</span>
                  <span className="format-desc">{desc}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="step-card" aria-labelledby="step3">
            <div className="step-head">
              <span className="step-num" aria-hidden="true">3</span>
              <div>
                <h3 id="step3">オプション<span className="step-optional">任意</span></h3>
                <p className="step-help">必要なときだけ設定します。</p>
              </div>
            </div>
            <label className="check">
              <input type="checkbox" checked={weak} onChange={(e) => setWeak(e.target.checked)} />
              <span>
                苦手・未回答を優先
                <span className="step-help block">間違えた問題や、まだ答えていない問題を先に出題します。</span>
              </span>
            </label>
          </section>

          <section className="start-area" aria-label="出題の開始">
            <p className="start-summary">{summary}</p>
            {startButton}
            {reasonView}
          </section>

          <div className="start-bar">
            <div className="start-bar-inner">
              <div className="start-bar-text">
                <p className="start-summary">{summary}</p>
                {!canStart && <p className="start-reason compact">{reason}</p>}
              </div>
              {startButton}
            </div>
          </div>
        </>
      )}
    </div>
  );
}