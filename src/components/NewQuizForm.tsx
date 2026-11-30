import { useState } from 'react';
import type { FormEvent } from 'react';
import GenreSelect from './GenreSelect';
import { addDeck } from '../db/db';
import { DECK_NAME_MAX } from '../logic/limits';
import type { Deck } from '../types';

interface Props {
  decks: Deck[];
  genre: string | undefined;
  onGenreChange: (g: string | undefined) => void;
  onCreated: (deck: Deck) => void | Promise<void>;
  onError: (message: string) => void;
  /** 指定すると「キャンセル」ボタンを表示する */
  onCancel?: () => void;
  autoFocus?: boolean;
}

/** 新しいクイズ(名前 + ジャンル)を作成する、ラベル付きの縦型フォーム */
export default function NewQuizForm({ decks, genre, onGenreChange, onCreated, onError, onCancel, autoFocus }: Props) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    try {
      const deck = await addDeck(n, genre);
      setName('');
      onError('');
      await onCreated(deck);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="new-quiz-form" onSubmit={create}>
      <div className="form-field">
        <label htmlFor="new-quiz-name">クイズ名</label>
        <input
          id="new-quiz-name"
          type="text"
          value={name}
          maxLength={DECK_NAME_MAX}
          required
          autoFocus={autoFocus}
          onChange={(e) => setName(e.target.value)}
          placeholder="例: 心臓"
        />
      </div>
      <div className="form-field">
        <label htmlFor="new-quiz-genre">ジャンル</label>
        <GenreSelect id="new-quiz-genre" value={genre} onChange={onGenreChange} decks={decks} />
        <p className="step-help">あとで変更できます</p>
      </div>
      <div className="row">
        <button type="submit" className="primary" disabled={!name.trim() || busy}>作成して画像を追加する</button>
        {onCancel && <button type="button" onClick={onCancel}>キャンセル</button>}
      </div>
    </form>
  );
}
