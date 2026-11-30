import { useState } from 'react';
import { genreOptions, normalizeGenre } from '../logic/genres';
import type { Deck } from '../types';

const CUSTOM = '__custom__';

export default function GenreSelect({
  value,
  onChange,
  decks,
  id,
}: {
  id?: string;
  value: string | undefined;
  onChange: (g: string | undefined) => void;
  decks: Pick<Deck, 'genre'>[];
}) {
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState('');
  const current = normalizeGenre(value);
  const options = genreOptions(decks);
  if (current && !options.includes(current)) options.push(current);
  return (
    <div className="genre-field">
      <select
        id={id}
        aria-label="ジャンル"
        value={custom ? CUSTOM : (current ?? '')}
        onChange={(e) => {
          if (e.target.value === CUSTOM) {
            setCustom(true);
            setText('');
          } else {
            setCustom(false);
            onChange(normalizeGenre(e.target.value));
          }
        }}
      >
        <option value="">未分類</option>
        {options.map((g) => (
          <option key={g} value={g}>{g}</option>
        ))}
        <option value={CUSTOM}>その他の入力…</option>
      </select>
      {custom && (
        <input
          type="text"
          placeholder="ジャンル名を入力"
          aria-label="ジャンル名"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange(normalizeGenre(e.target.value));
          }}
        />
      )}
    </div>
  );
}