import type { Area } from '../types';

/** 外部入力を検証する。不正なら undefined(例外は投げない) */
export function sanitizeArea(v: unknown): Area | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const { x, y, w, h } = o;
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
  const [ax, ay, aw, ah] = [x, y, w, h] as number[];
  if (ax < 0 || ax > 1 || ay < 0 || ay > 1 || aw <= 0 || ah <= 0) return undefined;
  const cw = Math.min(aw, 1 - ax);
  const ch = Math.min(ah, 1 - ay);
  if (cw <= 0 || ch <= 0) return undefined;
  return { x: ax, y: ay, w: cw, h: ch };
}
