import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import ImageStage, { type AreaOverlay, type Marker, type SpanOverlay } from '../components/ImageStage';
import { addAnswer, listHistory, listImages } from '../db/db';
import { listPublicImages } from '../db/publish';
import { useImageUrl } from '../hooks/useImageUrl';
import { URL_IDS_MAX, URL_ID_RE } from '../logic/limits';
import { isCorrectAnswer } from '../logic/answer';
import { buildChoices, distinctLabels } from '../logic/choices';
import { loadFormat, parseFormat } from '../logic/format';
import { pickQuestions } from '../logic/selection';
import type { AnswerFormat, ImageRecord, Pin } from '../types';

const COUNT = 10;

/** URL のカンマ区切り ID を検証する(不正な ID は無視、最大 50 件) */
const parseIds = (v: string | null): string[] => (v ?? '').split(',').filter((s) => URL_ID_RE.test(s)).slice(0, URL_IDS_MAX);

interface Question {
  id: string; // pin id
  pin: Pin;
  image: ImageRecord;
}

interface Session {
  questions: Question[];
  allPins: Pin[];
}

function QuestionView({
  q,
  format,
  allPins,
  onDone,
  onRecordError,
}: {
  q: Question;
  format: AnswerFormat;
  allPins: Pin[];
  onDone: (correct: boolean) => void;
  onRecordError: () => void;
}) {
  const { url, error: imgError } = useImageUrl(q.image);
  const [choices] = useState(() => (format === 'choice' ? buildChoices(q.pin, allPins) : []));
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [typed, setTyped] = useState<string | null>(null); // 確定した入力(わからないは '')
  const [correct, setCorrect] = useState<boolean | null>(null);

  // 記録に失敗してもクイズは止めない(警告だけ表示する)
  const save = (ok: boolean) =>
    addAnswer({ deckId: q.image.deckId, imageId: q.image.id, pinId: q.pin.id, mode: 'identify', format, correct: ok, timestamp: Date.now(), ...(q.image.isPublic ? { isPublicDeck: true } : {}) }).catch((e) => {
      console.error('回答の記録に失敗しました', (e as { kind?: string }).kind);
      onRecordError();
    });

  // 判定した時点で1件だけ記録する(選択式・入力式とも)
  const recordChoice = async (ok: boolean) => {
    setCorrect(ok);
    await save(ok);
  };
  const submitTyped = (value: string) => {
    const ok = isCorrectAnswer(value, q.pin.label);
    setTyped(value);
    setCorrect(ok);
    void save(ok);
  };
  const giveUp = () => {
    setTyped('');
    setCorrect(false);
    void save(false);
  };

  const answered = correct !== null;
  const span = q.pin.span;
  const area = span ? undefined : q.pin.area;
  const markers: Marker[] = [];
  const areas: AreaOverlay[] = [];
  const spans: SpanOverlay[] = [];
  if (span) spans.push({ id: q.pin.id, span, kind: answered ? 'correct' : 'highlight', text: answered ? q.pin.label : undefined });
  else if (area) areas.push({ id: q.pin.id, area, kind: 'highlight' });
  else markers.push({ id: q.pin.id, x: q.pin.x, y: q.pin.y, kind: 'highlight' });

  return (
    <div>
      <p className="prompt">{span ? '矢印で示された範囲の構造は何?' : area ? '枠で示された構造は何?' : '印のついた構造は何?'}</p>
      <ImageStage src={url} error={imgError} markers={markers} areas={areas} spans={spans} disabled />
      {format === 'choice' && (
        <div className="choices">
          {choices.map((c) => {
            const cls = !answered ? '' : c === q.pin.label.trim() ? 'right' : c === picked ? 'wrong' : '';
            return (
              <button
                key={c}
                type="button"
                className={cls}
                disabled={answered}
                onClick={() => {
                  setPicked(c);
                  void recordChoice(c === q.pin.label.trim());
                }}
              >
                {c}
              </button>
            );
          })}
        </div>
      )}
      {format === 'typed' && !answered && (
        <div className="row">
          <input
            type="text"
            value={text}
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            aria-label="答え"
            placeholder="答えを入力"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              if (text.trim()) submitTyped(text);
            }}
          />
          <button type="button" className="primary" disabled={!text.trim()} onClick={() => submitTyped(text)}>回答</button>
          <button type="button" onClick={giveUp}>わからない</button>
        </div>
      )}
      {answered && (
        <div className={'feedback ' + (correct ? 'ok' : 'ng')} role="status">
          <strong>{correct ? '正解!' : '不正解'}</strong>
          <div>正解: {q.pin.label}</div>
          {format === 'typed' && <div>あなたの答え: {typed ? typed : '(わからない)'}</div>}
          {q.pin.note && <div className="note">{q.pin.note}</div>}
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() => onDone(correct)}
            >
              次へ
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
export default function QuizPage() {
  // 旧URL(/quiz/locate など)の :mode は無視し、常に「この構造は何?」として扱う
  const { deckId = '' } = useParams();
  const [sp] = useSearchParams();
  const ownIds = deckId ? (URL_ID_RE.test(deckId) ? [deckId] : []) : parseIds(sp.get('decks'));
  const pubIds = parseIds(sp.get('pub'));
  const deckKey = ownIds.join(',');
  const pubKey = pubIds.join(',');
  const fmtParam = sp.get('format');
  const format: AnswerFormat = fmtParam ? parseFormat(fmtParam) : loadFormat();
  const weak = sp.get('weak') === '1';
  const [session, setSession] = useState<Session | null>(null);
  const [loadError, setLoadError] = useState('');
  const [index, setIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [round, setRound] = useState(0);
  const [recordWarn, setRecordWarn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadError('');
    void (async () => {
      try {
        const own = deckKey ? deckKey.split(',') : [];
        const pub = pubKey ? pubKey.split(',') : [];
        const [images, history] = await Promise.all([
          Promise.all([...own.map((id) => listImages(id)), ...pub.map((id) => listPublicImages(id))]).then((r) => r.flat()),
          // 公開デッキの履歴も自分の AnswerRecord(deckId = 公開デッキID)
          Promise.all([...own, ...pub].map((id) => listHistory(id))).then((r) => r.flat()),
        ]);
        const all: Question[] = images.flatMap((image) => image.pins.map((pin) => ({ id: pin.id, pin, image })));
        const allPins = all.map((x) => x.pin);
        const usable = format === 'choice' && distinctLabels(allPins).length < 2 ? [] : all;
        const questions = pickQuestions(usable, history, { count: COUNT, prioritizeWeak: weak });
        if (!cancelled) {
          setSession({ questions, allPins });
          setIndex(0);
          setScore(0);
        }
      } catch (e) {
        if (!cancelled) setLoadError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deckKey, pubKey, format, weak, round]);

  if (loadError) {
    return (
      <>
        <p className="error" role="alert">読み込みに失敗しました: {loadError}</p>
        <button type="button" onClick={() => setRound((r) => r + 1)}>再読み込み</button>
      </>
    );
  }
  if (!session) return <p>読み込み中…</p>;
  const backTo = deckId ? `/deck/${deckId}` : '/quiz';
  const backLabel = deckId ? '← クイズへ戻る' : '← クイズ選択へ戻る';
  const back = <Link to={backTo}>{backLabel}</Link>;

  if (session.questions.length === 0) {
    return (
      <>
        <p>{back}</p>
        <p>出題できる問題がありません。画像にピンを追加してください(選択問題は名前の異なるピンが2種類以上必要です)。</p>
      </>
    );
  }
  if (index >= session.questions.length) {
    return (
      <>
        <h2>結果</h2>
        <p className="score">{session.questions.length} 問中 {score} 問正解({Math.round((score / session.questions.length) * 100)}%)</p>
        <div className="row">
          <button type="button" className="primary" onClick={() => setRound((r) => r + 1)}>もう一度</button>
          <Link className="btn" to={backTo}>{deckId ? 'クイズへ' : 'クイズ選択へ'}</Link>
          <Link className="btn" to="/mypage">マイページで正答率を見る</Link>
        </div>
      </>
    );
  }

  const q = session.questions[index];
  return (
    <>
      <p>{back}</p>
      <h2>この構造は何?({format === 'typed' ? '自分で解答' : '選択問題'}){weak ? '(苦手優先)' : ''}</h2>
      <p className="muted">{index + 1} / {session.questions.length}</p>
      {recordWarn && <p className="error" role="alert">回答の記録に失敗しました(成績に反映されない場合があります)</p>}
      <QuestionView
        key={`${round}-${index}`}
        q={q}
        format={format}
        allPins={session.allPins}
        onRecordError={() => setRecordWarn(true)}
        onDone={(ok) => {
          if (ok) setScore((s) => s + 1);
          setIndex((i) => i + 1);
        }}
      />
    </>
  );
}
