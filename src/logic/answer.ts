/** 表記ゆれを吸収するための正規化(NFKC・空白/記号/括弧の除去・小文字化・カタカナ→ひらがな・鉧→鉤) */
export function normalizeAnswer(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[\s・.,、。\-()]/g, '')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/鉧/g, '鉤');
}

/** 正解ラベルから、全体・括弧の外・括弧の中の各候補を作る */
function candidates(label: string): string[] {
  const s = label.normalize('NFKC');
  const inner: string[] = [];
  const outer = s.replace(/\(([^)]*)\)/g, (_, m: string) => {
    inner.push(m);
    return '';
  });
  return [s, outer, ...inner].map(normalizeAnswer).filter((c) => c !== '');
}

/** 入力がラベル(または括弧の内側/外側の別名)と一致すれば真。空入力は偽 */
export function isCorrectAnswer(input: string, label: string): boolean {
  const a = normalizeAnswer(input);
  if (a === '') return false;
  return candidates(label).includes(a);
}
