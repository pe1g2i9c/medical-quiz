import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthenticator } from '@aws-amplify/ui-react';
import AsyncState from '../components/AsyncState';
import MigrationBanner from '../components/MigrationBanner';
import NewQuizForm from '../components/NewQuizForm';
import StatsSection, { loadStats } from '../components/StatsSection';
import { deleteDeck, listAllImages, listDecks, listHistory } from '../db/db';
import { useAsync } from '../hooks/useAsync';
import { distinctLabels } from '../logic/choices';
import { loadFormat } from '../logic/format';
import { filterDecksByGenre, genreCounts, genreLabel, groupDecksByGenre, isSameSelection, type GenreSelection } from '../logic/genres';
import type { Deck } from '../types';

async function load() {
  const [history, decks, images] = await Promise.all([listHistory(), listDecks(), listAllImages()]);
  const stats = await loadStats(history, decks, images);
  const counts = new Map<string, { images: number; pins: number; labels: number }>();
  for (const d of decks) {
    const mine = images.filter((i) => i.deckId === d.id);
    const pins = mine.flatMap((i) => i.pins);
    counts.set(d.id, { images: mine.length, pins: pins.length, labels: distinctLabels(pins).length });
  }
  return { stats, decks, counts, totals: { decks: decks.length, images: images.length, pins: images.reduce((n, i) => n + i.pins.length, 0) } };
}

export default function MyPage() {
  const { user, signOut } = useAuthenticator((c) => [c.user]);
  const { data, error, loading, reload } = useAsync(load);
  const email = user?.signInDetails?.loginId ?? '';
  const format = loadFormat();
  const [genre, setGenre] = useState<string | undefined>();
  const [filter, setFilter] = useState<GenreSelection>({ all: true });
  const [actionError, setActionError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const navigate = useNavigate();
  const showForm = formOpen || (!!data && data.decks.length === 0);

  const decks = data?.decks ?? [];
  const chips = genreCounts(decks);
  // 選択中のジャンルのクイズが無くなった場合は「すべて」に戻す
  const activeFilter: GenreSelection = chips.some((c) => isSameSelection(filter, c.all ? { all: true } : { genre: c.genre })) ? filter : { all: true };
  const allView = 'all' in activeFilter;

  const remove = async (d: Deck) => {
    if (!confirm(`クイズ「${d.name}」を削除しますか? 画像・ピン・学習履歴も削除されます。`)) return;
    try {
      await deleteDeck(d.id);
      setActionError('');
    } catch (err) {
      setActionError((err as Error).message);
    }
    await reload();
  };

  return (
    <>
      <h2>マイページ</h2>
      <section>
        <h3>アカウント</h3>
        <div className="row">
          <span className="muted">メールアドレス</span>
          <span>{email || '(取得できません)'}</span>
          <button type="button" onClick={signOut}>ログアウト</button>
        </div>
      </section>

      <MigrationBanner onDone={() => void reload()} />

      {!data ? (
        <AsyncState loading={loading} error={error} onReload={() => void reload()} />
      ) : (
        <>
          <section>
            <h3>自分のクイズ</h3>
            <p className="muted">クイズ {data.totals.decks} 個 / 画像 {data.totals.images} 枚 / ピン(問題) {data.totals.pins} 個</p>
            {data.decks.length > 0 && !showForm && (
              <div className="row">
                <button type="button" className="primary" aria-expanded={false} onClick={() => setFormOpen(true)}>＋ 新しいクイズを作る</button>
              </div>
            )}
            {showForm && (
              <div className={'step-card new-quiz-card' + (data.decks.length === 0 ? ' step-empty' : '')}>
                {data.decks.length === 0 ? (
                  <>
                    <p>まだクイズがありません。最初のクイズを作りましょう。</p>
                    <p className="step-help"><Link to="/data">サンプルを読み込む</Link></p>
                  </>
                ) : (
                  <h4 className="new-quiz-title">新しいクイズを作る</h4>
                )}
                <NewQuizForm
                  decks={data.decks}
                  genre={genre}
                  onGenreChange={setGenre}
                  onCreated={(d) => navigate(`/deck/${d.id}`, { state: { justCreated: true } })}
                  onError={setActionError}
                  onCancel={data.decks.length > 0 ? () => setFormOpen(false) : undefined}
                  autoFocus={data.decks.length > 0}
                />
              </div>
            )}
            {actionError && <p className="error" role="alert">{actionError}</p>}
            {data.decks.length > 0 && (
              <>
                <div className="chips">
                  {chips.map((c) => {
                    const sel: GenreSelection = c.all ? { all: true } : { genre: c.genre };
                    const active = isSameSelection(activeFilter, sel);
                    return (
                      <button
                        key={c.label}
                        type="button"
                        className={'chip' + (active ? ' active' : '')}
                        aria-pressed={active}
                        onClick={() => {
                          setFilter(sel);
                          if (!c.all && c.genre) setGenre(c.genre);
                        }}
                      >
                        {c.label}<span className="count">{c.count}</span>
                      </button>
                    );
                  })}
                </div>
                {groupDecksByGenre(filterDecksByGenre(data.decks, activeFilter)).map((g) => (
                  <div key={g.label}>
                    {allView && <h4 className="genre-heading">{g.label} <span className="muted">{g.decks.length}</span></h4>}
                    <ul className="cards">
                      {g.decks.map((d) => {
                        const c = data.counts.get(d.id)!;
                        const t = data.stats.perDeck.get(d.id);
                        const canStart = format === 'typed' ? c.pins >= 1 : c.labels >= 2;
                        return (
                          <li key={d.id} className="card">
                            <Link to={`/deck/${d.id}`} className="card-title">{d.name}</Link>
                            <span className="tag">{genreLabel(d)}</span>
                            {d.publishedDeckId && <span className="tag">公開中</span>}
                            <span className="muted">画像 {c.images} 枚 / ピン {c.pins} 個</span>
                            <span className="muted">
                              正答率: {t ? `${Math.round(t.accuracy * 100)}%(${t.correct}/${t.total})` : '未回答'}
                            </span>
                            {c.images === 0 ? (
                              <Link className="next-hint" to={`/deck/${d.id}`}>画像を追加する</Link>
                            ) : c.pins === 0 ? (
                              <Link className="next-hint" to={`/deck/${d.id}`}>ピンを置いて問題を作る</Link>
                            ) : null}
                            {canStart ? (
                              <Link className="btn" to={`/deck/${d.id}/quiz/identify?format=${format}`}>このクイズを解く</Link>
                            ) : (
                              <span className="muted">出題にはピンが足りません</span>
                            )}
                            <Link className="btn primary-outline" to={`/deck/${d.id}`}>画像と問題を編集</Link>
                            <button type="button" className="danger" onClick={() => remove(d)}>削除</button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </>
            )}
          </section>

          <section>
            <h3>正答率</h3>
            <StatsSection data={data.stats} />
          </section>
        </>
      )}
    </>
  );
}
