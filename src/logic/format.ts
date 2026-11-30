import type { AnswerFormat } from '../types';

const KEY = 'anatomy-quiz-answer-format';

export function parseFormat(v: string | null | undefined): AnswerFormat {
  return v === 'typed' ? 'typed' : 'choice';
}

export function loadFormat(): AnswerFormat {
  try {
    return parseFormat(localStorage.getItem(KEY));
  } catch {
    return 'choice';
  }
}

export function saveFormat(f: AnswerFormat): void {
  try {
    localStorage.setItem(KEY, f);
  } catch {
    // 保存できなくても動作には影響しない
  }
}

/** クイズURLに付けるクエリ片(先頭に & は付けない) */
export function formatQuery(f: AnswerFormat): string {
  return `format=${f}`;
}
