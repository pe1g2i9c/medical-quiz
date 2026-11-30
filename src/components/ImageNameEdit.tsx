import { useState, type ReactNode } from 'react';

interface Props {
  name: string;
  onSave: (name: string) => Promise<void>;
  children: ReactNode;
}

/** 表示(children)+「名前変更」ボタン。押すと入力欄に切り替わる。Enterで保存、Escで取消。 */
export default function ImageNameEdit({ name, onSave, children }: Props) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [err, setErr] = useState('');

  const start = () => {
    setValue(name);
    setErr('');
    setEditing(true);
  };
  const cancel = () => {
    setEditing(false);
    setErr('');
  };
  const commit = async () => {
    const next = value.trim();
    if (!next) {
      setErr('名前を入力してください');
      return;
    }
    if (next !== name) await onSave(next);
    setEditing(false);
    setErr('');
  };

  if (!editing) {
    return (
      <>
        {children} <button type="button" onClick={start}>名前変更</button>
      </>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void commit();
      }}
    >
      <div className="row">
        <input
          type="text"
          value={value}
          autoFocus
          aria-label="画像の名前"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') cancel();
          }}
        />
        <button type="submit" className="primary">保存</button>
        <button type="button" onClick={cancel}>キャンセル</button>
      </div>
      {err && <p className="error">{err}</p>}
    </form>
  );
}
