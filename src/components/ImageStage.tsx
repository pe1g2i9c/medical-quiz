import { useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { setSpanAt, setSpanEnd, spanFromDrag } from '../logic/span';
import type { Area, Span } from '../types';

export interface Marker {
  id: string;
  x: number;
  y: number;
  kind?: 'default' | 'selected' | 'highlight' | 'correct' | 'wrong';
  text?: string;
}

export interface AreaOverlay {
  id: string;
  area: Area;
  kind?: 'default' | 'selected' | 'highlight' | 'correct';
  text?: string;
}

export interface SpanOverlay {
  id: string;
  span: Span;
  kind?: 'default' | 'selected' | 'highlight' | 'correct' | 'preview';
  text?: string;
}

interface Props {
  /** 画像の URL(署名付き URL)。未解決の間は空の枠を表示する */
  src?: string;
  /** 画像の読み込みエラー表示 */
  error?: string;
  markers?: Marker[];
  onClickPoint?: (x: number, y: number) => void;
  onClickMarker?: (id: string) => void;
  onAspect?: (aspect: number) => void;
  disabled?: boolean;
  /** 旧形式の矩形範囲の表示(読み取り専用) */
  areas?: AreaOverlay[];
  onClickArea?: (id: string) => void;
  /** 矢印範囲の表示 */
  spans?: SpanOverlay[];
  onClickSpan?: (id: string) => void;
  /** 指定すると範囲の描画モード(ドラッグで矢印を作る) */
  onDrawSpan?: (span: Span) => void;
  /** 編集中の範囲(端のハンドルで長さ、本体のドラッグで位置) */
  editSpan?: { span: Span; label?: string; onChange: (s: Span) => void };
}

interface Gesture {
  kind: 'draw' | 'from' | 'to' | 'at';
  pointerId: number;
  start: { x: number; y: number };
  startSpan?: Span;
}

const pct = (a: Area) => ({ left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%` });

function spanGeometry(s: Span) {
  const len = (s.to - s.from) * 100;
  const band: CSSProperties =
    s.axis === 'v'
      ? { left: 0, width: '100%', top: `${s.from * 100}%`, height: `${len}%` }
      : { top: 0, height: '100%', left: `${s.from * 100}%`, width: `${len}%` };
  const arrow: CSSProperties =
    s.axis === 'v'
      ? { left: `${s.at * 100}%`, top: `${s.from * 100}%`, height: `${len}%` }
      : { top: `${s.at * 100}%`, left: `${s.from * 100}%`, width: `${len}%` };
  return { band, arrow };
}

/** ラベルはステージ内に収まるよう、矢印の内側へ寄せる */
function chipStyle(s: Span): CSSProperties {
  const mid = ((s.from + s.to) / 2) * 100;
  if (s.axis === 'v') {
    const base: CSSProperties = { top: `clamp(11px, ${mid}%, calc(100% - 11px))`, transform: 'translateY(-50%)' };
    return s.at > 0.5
      ? { ...base, right: `calc(${(1 - s.at) * 100}% + 8px)`, maxWidth: `calc(${s.at * 100}% - 14px)` }
      : { ...base, left: `calc(${s.at * 100}% + 8px)`, maxWidth: `calc(${(1 - s.at) * 100}% - 14px)` };
  }
  const base: CSSProperties = {
    top: `${s.at * 100}%`,
    maxWidth: '100%',
    transform: s.at >= 0.12 ? 'translateY(calc(-100% - 6px))' : 'translateY(6px)',
  };
  return mid <= 50 ? { ...base, left: `${s.from * 100}%` } : { ...base, right: `${(1 - s.to) * 100}%` };
}

function SpanView({ o, onClickSpan }: { o: SpanOverlay; onClickSpan?: (id: string) => void }) {
  const g = spanGeometry(o.span);
  return (
    <div className={`span span-${o.span.axis} span-${o.kind ?? 'default'}`}>
      <div className="span-band" style={g.band} />
      <div className="span-arrow" style={g.arrow}>
        <i className="span-head span-head-a" />
        <i className="span-head span-head-b" />
        <i className="span-tick span-tick-a" />
        <i className="span-tick span-tick-b" />
      </div>
      {o.text &&
        (onClickSpan ? (
          <button
            type="button"
            className="span-chip"
            style={chipStyle(o.span)}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onClickSpan(o.id);
            }}
          >
            {o.text}
          </button>
        ) : (
          <span className="span-chip" style={chipStyle(o.span)}>{o.text}</span>
        ))}
    </div>
  );
}

export default function ImageStage({
  src: url,
  error,
  markers = [],
  onClickPoint,
  onClickMarker,
  onAspect,
  disabled,
  areas = [],
  onClickArea,
  spans = [],
  onClickSpan,
  onDrawSpan,
  editSpan,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const aspectRef = useRef(1);
  const gestureRef = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<Span | null>(null);

  const toNorm = (e: PointerEvent<HTMLDivElement>) => {
    if (!ref.current) return null;
    const r = ref.current.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
      aspect: r.width / r.height,
    };
  };

  const endGesture = () => {
    gestureRef.current = null;
    setPreview(null);
  };

  const handleDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    const p = toNorm(e);
    if (!p) return;
    const handle = target.closest<HTMLElement>('[data-drag]');
    const d = handle?.dataset.drag;
    let g: Gesture | null = null;
    if (d && editSpan && (d === 'from' || d === 'to' || d === 'at')) {
      g = { kind: d, pointerId: e.pointerId, start: p, startSpan: editSpan.span };
    } else if (onDrawSpan) {
      g = { kind: 'draw', pointerId: e.pointerId, start: p };
    }
    if (!g) return;
    gestureRef.current = g;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const handleMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const cur = toNorm(e);
    if (!cur) return;
    if (g.kind === 'draw') {
      setPreview(spanFromDrag(g.start, cur, cur.aspect));
      return;
    }
    const s = g.startSpan;
    if (!s || !editSpan) return;
    if (g.kind === 'at') {
      const d = s.axis === 'v' ? cur.x - g.start.x : cur.y - g.start.y;
      editSpan.onChange(setSpanAt(s, s.at + d));
    } else {
      editSpan.onChange(setSpanEnd(s, g.kind, s.axis === 'v' ? cur.y : cur.x));
    }
  };

  const handleUp = (e: PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g) {
      if (g.pointerId !== e.pointerId) return;
      const cur = toNorm(e);
      if (g.kind === 'draw' && cur) {
        const s = spanFromDrag(g.start, cur, cur.aspect);
        if (s) onDrawSpan?.(s);
      }
      endGesture();
      return;
    }
    if (disabled || !onClickPoint || !ref.current) return;
    const p = toNorm(e);
    if (p) onClickPoint(p.x, p.y);
  };

  const drawing = !!onDrawSpan && !disabled;
  const es = editSpan?.span;

  return (
    <div
      className={'stage' + (onClickPoint && !disabled ? ' clickable' : '') + (drawing ? ' drawing' : '')}
      ref={ref}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={endGesture}
      onLostPointerCapture={endGesture}
    >
      {url && (
        <img
          src={url}
          alt="解剖図"
          draggable={false}
          onLoad={(e) => {
            const im = e.currentTarget;
            aspectRef.current = im.naturalWidth && im.naturalHeight ? im.naturalWidth / im.naturalHeight : 1;
            onAspect?.(aspectRef.current);
          }}
        />
      )}
      {!url && error && <p className="error stage-error">{error}</p>}
      {areas.map((a) => (
        <div key={a.id} className={`area area-${a.kind ?? 'default'}`} style={pct(a.area)}>
          {a.text && onClickArea && (
            <button
              type="button"
              className="area-chip"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onClickArea(a.id);
              }}
            >
              {a.text}
            </button>
          )}
        </div>
      ))}
      {spans.map((o) => (
        <SpanView key={o.id} o={o} onClickSpan={onClickSpan} />
      ))}
      {preview && <SpanView o={{ id: 'preview', span: preview, kind: 'preview' }} />}
      {editSpan && es && (
        <>
          <SpanView o={{ id: 'edit', span: es, kind: 'selected', text: editSpan.label }} />
          <div className={`span-edit span-${es.axis}`}>
            <div
              className="span-grab"
              data-drag="at"
              style={
                es.axis === 'v'
                  ? { left: `calc(${es.at * 100}% - 14px)`, width: 28, top: `${es.from * 100}%`, height: `${(es.to - es.from) * 100}%` }
                  : { top: `calc(${es.at * 100}% - 14px)`, height: 28, left: `${es.from * 100}%`, width: `${(es.to - es.from) * 100}%` }
              }
            />
            {(['from', 'to'] as const).map((k) => (
              <span
                key={k}
                className="span-handle"
                data-drag={k}
                style={es.axis === 'v' ? { left: `${es.at * 100}%`, top: `${es[k] * 100}%` } : { top: `${es.at * 100}%`, left: `${es[k] * 100}%` }}
              />
            ))}
          </div>
        </>
      )}
      {markers.map((m) => (
        <button
          key={m.id}
          type="button"
          className={`pin pin-${m.kind ?? 'default'}`}
          style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%` }}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onClickMarker?.(m.id);
          }}
          tabIndex={onClickMarker ? 0 : -1}
          aria-label={m.text ?? 'ピン'}
        >
          <span>{m.text}</span>
        </button>
      ))}
    </div>
  );
}
