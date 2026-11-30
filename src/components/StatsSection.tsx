import { Link } from 'react-router-dom';
import { getPublicDeck, listPublicImages } from '../db/publish';
import { genreLabel, groupDecksByGenre, UNCATEGORIZED } from '../logic/genres';
import { resolvePublicDeckNames } from '../logic/publicNames';
import { computeOverall, perDeck, perGenre, weakPins, type Tally } from '../logic/stats';
import type { AnswerRecord, Deck, ImageRecord, PublicDeckInfo } from '../types';

/** 履歴にある公開デッキの名前を取得する上限 */
const PUBLIC_NAME_CAP = 30;
/** 苦手ピンの補完のために公開デッキの画像を取得する上限 */
const PUBLIC_PIN_CAP = 10;

interface WeakRow {
  pinId: string;
  deckId: string;
  imageId: string;
  label: string;
  deckName: string;
  /** 公開デッキのピン(リンクなし) */
  isPublic: boolean;
  tally: Tally;
}

interface DeckRow {
  id: string;
  name: string;
  genre: string;
  /** 「苦手優先で出題」のリンク先。無ければリンクなし */
  quizLink?: string;
  tally: Tally;
}

const pct = (t: Tally) => `${Math.round(t.accuracy * 100)}%`;

export async function loadStats(history: AnswerRecord[], decks: Deck[], images: ImageRecord[]) {
  const per = perDeck(history);

  // 履歴に現れる公開デッキ(重複排除)
  const pubIds = [...new Set(history.filter((h) => h.isPublicDeck).map((h) => h.deckId))];
  // 上限を超えた分は取得しない(「名前未取得」と表示し、削除済みとは言わない)
  const fetched = new Map<string, PublicDeckInfo | undefined>();
  await Promise.all(
    pubIds.slice(0, PUBLIC_NAME_CAP).map(async (id) => {
      try {
        fetched.set(id, await getPublicDeck(id));
      } catch {
        /* 取得できなかったものは「名前未取得」 */
      }
    }),
  );
  const names = resolvePublicDeckNames(pubIds, fetched, PUBLIC_NAME_CAP);

  const pinInfo = new Map<string, { deckId: string; imageId: string; label: string; isPublic: boolean }>();
  for (const i of images) for (const p of i.pins) pinInfo.set(p.id, { deckId: i.deckId, imageId: i.id, label: p.label, isPublic: false });
  // 公開デッキの苦手ピン補完(自分の画像に無いピンだけ。上限 10 デッキ。名前取得済みのデッキのみ)
  const backfill = pubIds.slice(0, PUBLIC_PIN_CAP).filter((id) => fetched.get(id));
  await Promise.all(
    backfill.map(async (id) => {
      try {
        for (const i of await listPublicImages(id)) {
          for (const p of i.pins) if (!pinInfo.has(p.id)) pinInfo.set(p.id, { deckId: id, imageId: i.id, label: p.label, isPublic: true });
        }
      } catch {
        /* 補完できなくても統計は表示する */
      }
    }),
  );

  const genreById = new Map<string, string>(decks.map((d) => [d.id, genreLabel(d)]));
  for (const id of pubIds) {
    const info = fetched.get(id);
    genreById.set(id, info ? genreLabel(info) : UNCATEGORIZED);
  }
  const perG = perGenre(history, (id) => genreById.get(id) ?? UNCATEGORIZED);
  const ordered = groupDecksByGenre([...decks, ...[...fetched.values()].filter((x): x is PublicDeckInfo => !!x)]).map((g) => g.label).filter((l) => perG.has(l));
  const genres = [...ordered, ...[...perG.keys()].filter((l) => !ordered.includes(l))].map((label) => ({ label, tally: perG.get(label)! }));

  const deckRows: DeckRow[] = [
    ...decks.filter((d) => per.has(d.id)).map((d) => ({
      id: d.id,
      name: d.name,
      genre: genreLabel(d),
      quizLink: `/deck/${d.id}/quiz/identify?weak=1`,
      tally: per.get(d.id)!,
    })),
    ...pubIds.filter((id) => per.has(id)).map((id) => {
      const n = names.get(id)!;
      return {
        id,
        name: n.label,
        genre: genreById.get(id) ?? UNCATEGORIZED,
        quizLink: n.status === 'ok' ? `/quiz/identify?pub=${id}&weak=1` : undefined,
        tally: per.get(id)!,
      };
    }),
  ];

  const deckName = (id: string) => decks.find((d) => d.id === id)?.name ?? names.get(id)?.label ?? '';
  const weak: WeakRow[] = weakPins(history).flatMap((w) => {
    const info = pinInfo.get(w.pinId);
    return info ? [{ pinId: w.pinId, deckId: info.deckId, imageId: info.imageId, label: info.label, isPublic: info.isPublic, tally: w.tally, deckName: deckName(info.deckId) }] : [];
  });

  return { overall: computeOverall(history), genres, decks: deckRows, weak, perDeck: per };
}

export type StatsData = Awaited<ReturnType<typeof loadStats>>;

export default function StatsSection({ data }: { data: StatsData }) {
  return (
    <>
      {data.overall.total === 0 ? (
        <p className="muted">まだ回答がありません。クイズに挑戦しましょう。</p>
      ) : (
        <>
          <p className="score">全体の正答率: {pct(data.overall)}({data.overall.correct}/{data.overall.total})</p>

          <h3>ジャンル別</h3>
          <table>
            <thead>
              <tr><th>ジャンル</th><th>正答率</th><th>回答数</th></tr>
            </thead>
            <tbody>
              {data.genres.map(({ label, tally }) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>{pct(tally)}</td>
                  <td>{tally.correct}/{tally.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>クイズ別</h3>
          <table>
            <thead>
              <tr><th>クイズ</th><th>正答率</th><th>回答数</th><th></th></tr>
            </thead>
            <tbody>
              {data.decks.map((d) => (
                <tr key={d.id}>
                  <td>{d.name} <span className="muted">{d.genre}</span></td>
                  <td>{pct(d.tally)}</td>
                  <td>{d.tally.correct}/{d.tally.total}</td>
                  <td>{d.quizLink && <Link to={d.quizLink}>苦手優先で出題</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>苦手なピン(正答率70%未満)</h3>
          {data.weak.length === 0 ? (
            <p className="muted">該当するピンはありません。</p>
          ) : (
            <table>
              <thead>
                <tr><th>構造</th><th>クイズ</th><th>正答率</th><th>回答数</th></tr>
              </thead>
              <tbody>
                {data.weak.map((w) => (
                  <tr key={w.pinId}>
                    <td>{w.isPublic ? w.label : <Link to={`/deck/${w.deckId}/image/${w.imageId}`}>{w.label}</Link>}</td>
                    <td>{w.deckName}</td>
                    <td>{pct(w.tally)}</td>
                    <td>{w.tally.correct}/{w.tally.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </>
  );
}
