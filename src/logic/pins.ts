import { AppError } from '../db/errors';
import type { Pin } from '../types';
import { sanitizeArea } from './area';
import { sanitizeSpan } from './span';
import { PINS_MAX, PINS_MAX_BYTES, PIN_ID_MAX, PIN_LABEL_MAX, PIN_NOTE_MAX } from './limits';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const bad = (msg: string) => new AppError('validation', msg);

/** 厳格な検証。不正なら AppError(validation) を throw。既知のキーだけを残して返す */
export function validatePins(input: unknown): Pin[] {
  if (!Array.isArray(input)) throw bad('ピンの形式が正しくありません');
  if (input.length > PINS_MAX) throw bad(`ピンが多すぎます(上限${PINS_MAX}個)`);
  const seen = new Set<string>();
  return input.map((p) => {
    if (!isObj(p)) throw bad('ピンの形式が正しくありません');
    const { id, x, y, label, note, area, span } = p;
    if (typeof id !== 'string' || id.length < 1 || id.length > PIN_ID_MAX) throw bad('ピンのIDが正しくありません');
    if (seen.has(id)) throw bad('ピンのIDが重複しています');
    seen.add(id);
    if (!isNum(x) || !isNum(y)) throw bad('ピンの座標が正しくありません');
    if (typeof label !== 'string') throw bad('ピンの名前が正しくありません');
    const l = label.trim();
    if (l.length < 1 || l.length > PIN_LABEL_MAX) throw bad(`ピンの名前は1〜${PIN_LABEL_MAX}文字で入力してください`);
    if (note !== undefined && typeof note !== 'string') throw bad('ピンの解説が正しくありません');
    if (typeof note === 'string' && note.length > PIN_NOTE_MAX) throw bad(`ピンの解説は${PIN_NOTE_MAX}文字以内にしてください`);
    const a = area === undefined ? undefined : sanitizeArea(area);
    if (area !== undefined && !a) throw bad('範囲(矩形)の形式が正しくありません');
    const s = span === undefined ? undefined : sanitizeSpan(span);
    if (span !== undefined && !s) throw bad('範囲(矢印)の形式が正しくありません');
    const out: Pin = { id, x: clamp01(x), y: clamp01(y), label: l };
    if (typeof note === 'string' && note !== '') out.note = note;
    if (a) out.area = a;
    if (s) out.span = s;
    return out;
  });
}

/** 取り込みファイル用: area/span の不正値は(従来どおり)捨ててから厳格に検証する */
export function sanitizePinsForImport(input: unknown): Pin[] {
  if (!Array.isArray(input)) throw bad('ピンの形式が正しくありません');
  const cleaned = input.map((p) => {
    if (!isObj(p)) return p;
    const { area, span, ...rest } = p;
    const a = sanitizeArea(area);
    const s = sanitizeSpan(span);
    return { ...rest, ...(a ? { area: a } : {}), ...(s ? { span: s } : {}) };
  });
  return validatePins(cleaned);
}

function parseJsonDeep(raw: unknown): unknown {
  let v = raw;
  for (let i = 0; i < 2 && typeof v === 'string'; i++) {
    try {
      v = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  return v;
}

/**
 * 寛容な読み取り。不正なピンは捨て、有効なものだけ返す(例外を投げない)。
 * ピンは先頭 200 個、label は 200 文字、note は 2000 文字に切り詰める。
 */
export function parsePins(raw: unknown): { pins: Pin[]; dropped: number } {
  const v = parseJsonDeep(raw);
  if (!Array.isArray(v)) return { pins: [], dropped: 0 };
  const pins: Pin[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const p of v) {
    if (pins.length >= PINS_MAX) {
      dropped++;
      continue;
    }
    if (!isObj(p)) {
      dropped++;
      continue;
    }
    const { id, x, y, label, note, area, span } = p;
    if (typeof id !== 'string' || id.length < 1 || id.length > PIN_ID_MAX || seen.has(id) || !isNum(x) || !isNum(y) || typeof label !== 'string') {
      dropped++;
      continue;
    }
    const l = label.trim().slice(0, PIN_LABEL_MAX);
    if (!l) {
      dropped++;
      continue;
    }
    seen.add(id);
    const out: Pin = { id, x: clamp01(x), y: clamp01(y), label: l };
    if (typeof note === 'string' && note !== '') out.note = note.slice(0, PIN_NOTE_MAX);
    const a = sanitizeArea(area);
    const s = sanitizeSpan(span);
    if (a) out.area = a;
    if (s) out.span = s;
    pins.push(out);
  }
  return { pins, dropped };
}

export const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/** 書き込み用の JSON 文字列。検証し、250,000 バイト以下であること */
export function serializePins(pins: unknown): string {
  const clean = validatePins(pins);
  const json = JSON.stringify(clean);
  if (utf8Bytes(json) > PINS_MAX_BYTES) throw bad('ピンのデータが大きすぎます');
  return json;
}
