// The React side of the component registry (see ../registry.ts for schemas and word budgets).
// Every component lays itself out inside the stage region by construction (no free pixel coordinates
// in props) and tags its boxes/text with data-lint="<sceneId>:<role>" for the layout probe.
import React from 'react';
import { interpolate, useCurrentFrame, Easing } from 'remotion';
import type { z } from 'zod';
import type { ComparisonProps, DiagramProps, HookTitleProps, KeyPointProps, OutroProps, SourceCardProps } from '../registry.ts';
import { FitText, MIN_FONT, enterStyle, useEnter, useTheme, type Box } from './theme.tsx';

export interface SceneProps<P> {
  id: string;
  props: P;
  duration: number; // frames
}

const abs = (b: Box): React.CSSProperties => ({ position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h });

/** Very slow upward drift (px) so held scenes are never frozen frames; never widens content. */
const useDrift = (duration: number) => {
  const frame = useCurrentFrame();
  return interpolate(frame, [0, Math.max(1, duration)], [0, -14], { extrapolateRight: 'clamp' });
};

// ---------------- HookTitle ----------------
export const HookTitle: React.FC<SceneProps<z.infer<typeof HookTitleProps>>> = ({ id, props, duration }) => {
  const { brand, r } = useTheme();
  const s = r.stage;
  const k = useEnter(0);
  const t = useEnter(1);
  const bar = useEnter(2);
  const drift = useDrift(duration);
  return (
    <div style={{ ...abs(s), display: 'flex', flexDirection: 'column', justifyContent: 'center', transform: `translateY(${drift}px)` }}>
      {props.kicker && (
        <div style={enterStyle(k)}>
          <FitText lint={`${id}:kicker`} text={props.kicker} color={brand.colors.accent} fit={{ width: s.w, maxLines: 1, maxSize: 52, minSize: MIN_FONT.body, fontWeight: 700, letterSpacing: '0.08em', uppercase: true }} />
        </div>
      )}
      <div style={{ ...enterStyle(t), marginTop: props.kicker ? 28 : 0 }}>
        <FitText lint={`${id}:title`} text={props.title} color={brand.colors.text} lineHeight={1.08} fit={{ width: s.w, maxLines: 4, maxSize: 136, minSize: 72, fontFamily: brand.fonts.heading, fontWeight: 800 }} />
      </div>
      <div style={{ marginTop: 44, height: 10, width: 140 * bar, background: brand.colors.accent, borderRadius: 5 }} />
    </div>
  );
};

// ---------------- KeyPoint ----------------
export const KeyPoint: React.FC<SceneProps<z.infer<typeof KeyPointProps>>> = ({ id, props, duration }) => {
  const { brand, r } = useTheme();
  const s = r.stage;
  const p = useEnter(0);
  const bar = useEnter(1);
  const drift = useDrift(duration);
  const pad = 48;
  return (
    <div style={{ ...abs(s), display: 'flex', alignItems: 'center' }}>
      <div style={{ position: 'relative', paddingLeft: pad, transform: `translateY(${drift}px)` }}>
        <div style={{ position: 'absolute', left: 0, top: 8, bottom: 8, width: 10, borderRadius: 5, background: brand.colors.accent, transform: `scaleY(${bar})`, transformOrigin: 'top' }} />
        <div style={enterStyle(p)}>
          <FitText lint={`${id}:text`} text={props.text} emphasis={props.emphasis} accent={brand.colors.accent} color={brand.colors.text} lineHeight={1.12} fit={{ width: s.w - pad, maxLines: 4, maxSize: 112, minSize: 60, fontFamily: brand.fonts.heading, fontWeight: 800 }} />
        </div>
      </div>
    </div>
  );
};

// ---------------- Diagram ----------------
type DP = z.infer<typeof DiagramProps>;
const NODE_W = 280;
const NODE_H = 180;

function clipToRect(from: { x: number; y: number }, to: { x: number; y: number }, hw: number, hh: number) {
  // point where the segment from the centre `from` towards `to` leaves the rect (half sizes hw, hh)
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: from.x + dx * t, y: from.y + dy * t };
}

export const Diagram: React.FC<SceneProps<DP>> = ({ id, props, duration }) => {
  const { brand, r } = useTheme();
  const frame = useCurrentFrame();
  const s = r.stage;
  const C = brand.colors;
  const usedRows = props.nodes.map((n) => n.row);
  const minR = Math.min(...usedRows);
  const maxR = Math.max(...usedRows);
  // spread the used rows over the stage (a grid cell is at least s.h/5, at most 300px)
  const rowH = maxR > minR ? Math.min(300, Math.max(s.h / 5, (s.h - NODE_H) / (maxR - minR))) : s.h / 5;
  const blockH = (maxR - minR) * rowH + NODE_H;
  const top = s.y + (s.h - blockH) / 2 + NODE_H / 2 - minR * rowH;
  const colW = s.w / 3;
  const pos = new Map(props.nodes.map((n) => [n.id, { x: s.x + colW * (n.col + 0.5), y: top + n.row * rowH }]));

  const { enterFrames, stagger } = brand.motion;
  const nodesDone = enterFrames + stagger * props.nodes.length;
  const edgeSpan = Math.max(1, duration - nodesDone - 8);
  const slot = edgeSpan / Math.max(1, props.edges.length);
  const hl = new Set(props.highlight);
  const pairs = new Set(props.edges.map((e) => `${e.from}>${e.to}`));

  const edges = props.edges.map((e, i) => {
    const a = pos.get(e.from)!;
    const b = pos.get(e.to)!;
    const len0 = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len0;
    const ny = (b.x - a.x) / len0;
    const paired = pairs.has(`${e.to}>${e.from}`);
    const off = paired ? 24 : 0;
    const A = { x: a.x + nx * off, y: a.y + ny * off };
    const B = { x: b.x + nx * off, y: b.y + ny * off };
    const m = 14;
    const p0 = clipToRect(A, B, NODE_W / 2 + m, NODE_H / 2 + m);
    const p1 = clipToRect(B, A, NODE_W / 2 + m, NODE_H / 2 + m);
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const t0 = nodesDone + i * slot;
    const draw = interpolate(frame, [t0, t0 + Math.min(slot * 0.45, 24)], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
    const active = frame >= t0 && (frame < t0 + slot || i === props.edges.length - 1);
    // dot: travels with the drawing head, then loops along the active edge
    const loop = Math.max(18, Math.round(len / 22));
    const dotT = draw < 1 ? draw : ((frame - t0) % loop) / loop;
    const label = e.label
      ? { x: (p0.x + p1.x) / 2 + nx * (paired ? 62 : 0), y: (p0.y + p1.y) / 2 + ny * (paired ? 62 : 0) }
      : undefined;
    return { e, i, p0, p1, len, draw, active, dotT, label };
  });

  const ux = (q: { p0: any; p1: any; len: number }) => ({ x: (q.p1.x - q.p0.x) / (q.len || 1), y: (q.p1.y - q.p0.y) / (q.len || 1) });

  return (
    <>
      <svg width={1080} height={1920} style={{ position: 'absolute', left: 0, top: 0 }}>
        {edges.map((q) => {
          if (q.draw <= 0) return null;
          const col = q.active ? C.accent : C.muted;
          const u = ux(q);
          const hx = q.p0.x + u.x * q.len * q.draw;
          const hy = q.p0.y + u.y * q.len * q.draw;
          const ah = 26;
          const aw = 15;
          const tip = { x: hx, y: hy };
          const base = { x: hx - u.x * ah, y: hy - u.y * ah };
          const dx = q.p0.x + u.x * q.len * q.dotT;
          const dy = q.p0.y + u.y * q.len * q.dotT;
          return (
            <g key={q.i}>
              <line x1={q.p0.x} y1={q.p0.y} x2={base.x} y2={base.y} stroke={col} strokeWidth={q.active ? 7 : 5} strokeLinecap="round" />
              <polygon points={`${tip.x},${tip.y} ${base.x - u.y * aw},${base.y + u.x * aw} ${base.x + u.y * aw},${base.y - u.x * aw}`} fill={col} />
              {q.active && <circle cx={dx} cy={dy} r={13} fill={C.text} stroke={C.accent} strokeWidth={5} />}
            </g>
          );
        })}
      </svg>
      {props.nodes.map((n, i) => {
        const p = pos.get(n.id)!;
        const ent = useEnterLike(frame, i, enterFrames, stagger);
        const kindCol = brand.colors.kinds[n.kind] ?? C.muted;
        const isHl = hl.has(n.id);
        return (
          <div
            key={n.id}
            data-lint={`${id}:node:${n.id}`}
            data-lint-kind="box"
            style={{
              position: 'absolute',
              left: p.x - NODE_W / 2,
              top: p.y - NODE_H / 2,
              width: NODE_W,
              height: NODE_H,
              boxSizing: 'border-box',
              borderRadius: 24,
              background: C.surface,
              border: `${isHl ? 6 : 4}px solid ${isHl ? C.accent : kindCol}`,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              ...enterStyle(ent, 30),
            }}
          >
            <div style={{ width: 44, height: 8, borderRadius: 4, background: kindCol, marginBottom: 14 }} />
            <FitText lint={`${id}:node:${n.id}:label`} text={n.label} color={C.text} align="center" fit={{ width: NODE_W - 36, maxLines: 1, maxSize: 64, minSize: MIN_FONT.body, fontWeight: 700 }} />
          </div>
        );
      })}
      {edges.map((q) =>
        q.label && q.e.label ? (
          <div
            key={`l${q.i}`}
            data-lint={`${id}:edge:${q.i}`}
            data-lint-kind="box"
            style={{
              position: 'absolute',
              left: q.label.x,
              top: q.label.y,
              transform: 'translate(-50%, -50%)',
              padding: '6px 20px',
              borderRadius: 999,
              background: C.background,
              border: `3px solid ${q.active ? C.accent : C.muted}`,
              opacity: interpolate(q.draw, [0, 0.3], [0, 1], { extrapolateRight: 'clamp' }),
            }}
          >
            <FitText lint={`${id}:edge:${q.i}:label`} text={q.e.label} color={q.active ? C.accent : C.text} align="center" fit={{ width: NODE_W, maxLines: 1, maxSize: 46, minSize: MIN_FONT.label, fontWeight: 700 }} />
          </div>
        ) : null,
      )}
    </>
  );
};


function useEnterLike(frame: number, i: number, enterFrames: number, stagger: number) {
  return interpolate(frame - i * stagger, [0, enterFrames], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
}

// ---------------- Comparison ----------------
export const Comparison: React.FC<SceneProps<z.infer<typeof ComparisonProps>>> = ({ id, props }) => {
  const { brand, r } = useTheme();
  const s = r.stage;
  const C = brand.colors;
  const gap = 36;
  const w = (s.w - gap) / 2;
  const sides = [
    ['left', props.left],
    ['right', props.right],
  ] as const;
  const enters = [useEnter(0), useEnter(1)];
  return (
    <div style={{ ...abs(s), display: 'flex', alignItems: 'center', gap }}>
      {sides.map(([side, col], k) => {
        const win = props.winner === side;
        return (
          <div
            key={side}
            data-lint={`${id}:${side}`}
            data-lint-kind="box"
            style={{ width: w, boxSizing: 'border-box', padding: '40px 28px', borderRadius: 28, background: C.surface, border: `4px solid ${win ? C.accent : C.surface}`, ...enterStyle(enters[k]) }}
          >
            <FitText lint={`${id}:${side}:title`} text={col.title} color={win ? C.accent : C.text} align="center" fit={{ width: w - 56, maxLines: 1, maxSize: 64, minSize: 48, fontFamily: brand.fonts.heading, fontWeight: 800 }} />
            <div style={{ height: 4, background: win ? C.accent : C.muted, opacity: 0.6, margin: '28px 0 12px', borderRadius: 2 }} />
            {col.items.map((it, i) => (
              <div key={i} style={{ marginTop: 26 }}>
                <FitText lint={`${id}:${side}:item${i}`} text={it} color={C.text} align="center" fit={{ width: w - 56, maxLines: 2, maxSize: 50, minSize: MIN_FONT.body, fontWeight: 600 }} />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
};

// ---------------- SourceCard ----------------
export const SourceCard: React.FC<SceneProps<z.infer<typeof SourceCardProps>>> = ({ id, props, duration }) => {
  const { brand, r, props: ep } = useTheme();
  const s = r.stage;
  const C = brand.colors;
  const src = ep.sources?.find((x) => x.key === props.source);
  const a = useEnter(0);
  const b = useEnter(1);
  const drift = useDrift(duration);
  const inner = s.w - 2 * 44;
  return (
    <div style={{ ...abs(s), display: 'flex', flexDirection: 'column', justifyContent: 'center', transform: `translateY(${drift}px)` }}>
      {props.claim && (
        <div style={{ ...enterStyle(a), marginBottom: 56 }}>
          <FitText lint={`${id}:claim`} text={props.claim} color={C.text} lineHeight={1.1} fit={{ width: s.w, maxLines: 3, maxSize: 96, minSize: 56, fontFamily: brand.fonts.heading, fontWeight: 800 }} />
        </div>
      )}
      <div data-lint={`${id}:card`} data-lint-kind="box" style={{ ...enterStyle(b), boxSizing: 'border-box', width: s.w, padding: 44, borderRadius: 28, background: C.surface, borderLeft: `10px solid ${C.accent}` }}>
        <FitText lint={`${id}:label`} kind="meta" text="Source" color={C.accent} fit={{ width: inner, maxLines: 1, maxSize: 34, minSize: MIN_FONT.meta, fontWeight: 700, letterSpacing: '0.12em', uppercase: true }} />
        <div style={{ height: 20 }} />
        <FitText lint={`${id}:title`} kind="citation" text={src?.title ?? `Unknown source: ${props.source}`} color={C.text} lineHeight={1.15} fit={{ width: inner, maxLines: 3, maxSize: 54, minSize: MIN_FONT.citation, fontWeight: 700 }} />
        <div style={{ height: 16 }} />
        <FitText lint={`${id}:authors`} kind="citation" text={(src?.authors ?? []).join(', ') + (src?.year ? ` · ${src.year}` : '')} color={C.muted} fit={{ width: inner, maxLines: 2, maxSize: 42, minSize: MIN_FONT.citation, fontWeight: 500 }} />
        <div style={{ height: 24 }} />
        <FitText lint={`${id}:locator`} kind="citation" text={props.locator} color={C.text} fit={{ width: inner, maxLines: 2, maxSize: 40, minSize: MIN_FONT.citation, fontFamily: brand.fonts.mono, fontWeight: 500 }} />
      </div>
    </div>
  );
};

// ---------------- Outro ----------------
export const Outro: React.FC<SceneProps<z.infer<typeof OutroProps>>> = ({ id, props, duration }) => {
  const { brand, r, props: ep } = useTheme();
  const s = r.stage;
  const C = brand.colors;
  const a = useEnter(0);
  const b = useEnter(1);
  const c = useEnter(2);
  const drift = useDrift(duration);
  const series = ep.episode.series;
  return (
    <div style={{ ...abs(s), display: 'flex', flexDirection: 'column', justifyContent: 'center', transform: `translateY(${drift}px)` }}>
      <div style={enterStyle(a)}>
        <FitText lint={`${id}:series`} kind="meta" text={`${series.name} · part ${series.number}`} color={C.muted} fit={{ width: s.w, maxLines: 2, maxSize: 48, minSize: MIN_FONT.body, fontWeight: 600 }} />
      </div>
      {props.next && (
        <>
          <div style={{ ...enterStyle(b), marginTop: 64 }}>
            <FitText lint={`${id}:nextLabel`} text="Next" color={C.accent} fit={{ width: s.w, maxLines: 1, maxSize: 52, minSize: MIN_FONT.body, fontWeight: 700, letterSpacing: '0.08em', uppercase: true }} />
          </div>
          <div style={{ ...enterStyle(c), marginTop: 20 }}>
            <FitText lint={`${id}:next`} text={props.next} color={C.text} lineHeight={1.08} fit={{ width: s.w, maxLines: 3, maxSize: 128, minSize: 72, fontFamily: brand.fonts.heading, fontWeight: 800 }} />
          </div>
        </>
      )}
      <div style={{ marginTop: 52, height: 10, width: 140 * c, background: C.accent, borderRadius: 5 }} />
    </div>
  );
};

export const componentMap: Record<string, React.FC<SceneProps<any>>> = { HookTitle, KeyPoint, Diagram, Comparison, SourceCard, Outro };
