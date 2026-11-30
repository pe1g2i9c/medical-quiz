import type { Pin, Span } from '../types';

type P = { x: number; y: number };

/** これより短い範囲は無視する(軸方向、画像比) */
export const MIN_SPAN = 0.02;
/** 矢印を画像の端から離す距離(画像比) */
export const AT_MARGIN = 0.012;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const clampAt = (v: number) => Math.min(1 - AT_MARGIN, Math.max(AT_MARGIN, v));

/** 画面上のピクセル距離で縦横を判定する。aspect = 表示幅 / 表示高さ */
export function dominantAxis(p0: P, p1: P, aspect: number): 'v' | 'h' {
  const dy = Math.abs(p1.y - p0.y);
  const dx = Math.abs(p1.x - p0.x) * (aspect || 1);
  return dy > dx ? 'v' : 'h';
}

/** ドラッグから範囲を作る。短すぎれば null */
export function spanFromDrag(p0: P, p1: P, aspect: number): Span | null {
  const a = { x: clamp01(p0.x), y: clamp01(p0.y) };
  const b = { x: clamp01(p1.x), y: clamp01(p1.y) };
  const axis = dominantAxis(a, b, aspect);
  const c0 = axis === 'v' ? a.y : a.x;
  const c1 = axis === 'v' ? b.y : b.x;
  const from = Math.min(c0, c1);
  const to = Math.max(c0, c1);
  if (to - from < MIN_SPAN) return null;
  return { axis, from, to, at: clampAt(axis === 'v' ? a.x : a.y) };
}

export function spanCenter(s: Span): P {
  const m = (s.from + s.to) / 2;
  return s.axis === 'v' ? { x: s.at, y: m } : { x: m, y: s.at };
}

/** 端点を動かす。最小の長さを保ち、反転しない */
export function setSpanEnd(s: Span, which: 'from' | 'to', v: number): Span {
  const c = clamp01(v);
  if (which === 'from') {
    if (s.to - MIN_SPAN < 0) return s;
    return { ...s, from: Math.max(0, Math.min(c, s.to - MIN_SPAN)) };
  }
  if (s.from + MIN_SPAN > 1) return s;
  return { ...s, to: Math.min(1, Math.max(c, s.from + MIN_SPAN)) };
}

export function setSpanAt(s: Span, at: number): Span {
  return { ...s, at: clampAt(at) };
}

/** 外部入力を検証する。不正なら undefined(例外は投げない) */
export function sanitizeSpan(v: unknown): Span | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (o.axis !== 'v' && o.axis !== 'h') return undefined;
  const { from, to, at } = o;
  if (![from, to, at].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) return undefined;
  if ((from as number) >= (to as number)) return undefined;
  return { axis: o.axis, from: from as number, to: to as number, at: at as number };
}

/** x,y を範囲の中心に保つ唯一の入口 */
export function withSpan(pin: Pin, span: Span): Pin {
  const c = spanCenter(span);
  return { ...pin, span, x: c.x, y: c.y };
}
