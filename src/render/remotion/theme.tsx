// Brand tokens -> layout regions, animation helpers and text fitting. Nothing visual is hard-coded
// outside the brand except the structural grid (regions derived from brand.safeZone).
import React, { createContext, useContext } from 'react';
import { spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { measureText } from '@remotion/layout-utils';
import type { Brand, Episode, Script, Scenes, Timing } from '../../core/schemas.ts';
import { HEIGHT, WIDTH } from '../timeline.ts';

export interface SourceInfo {
  key: string;
  title: string;
  authors: string[];
  year?: number;
}

export interface EpisodeProps extends Record<string, unknown> {
  brand: Brand;
  script: Script;
  scenes: Scenes;
  timing: Timing;
  episode: Episode;
  sources?: SourceInfo[];
  audio?: string; // staticFile name (Studio only; renders mux audio with ffmpeg)
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Minimum font sizes (px at 1080x1920). Below these the text fails instead of shrinking. */
export const MIN_FONT = { body: 42, caption: 52, label: 38, citation: 38, meta: 26 } as const;

export function regions(brand: Brand) {
  const sz = brand.safeZone;
  const safe: Box = { x: WIDTH * sz.left, y: HEIGHT * sz.top, w: WIDTH * (1 - sz.left - sz.right), h: HEIGHT * (1 - sz.top - sz.bottom) };
  const tag: Box = { x: safe.x, y: safe.y, w: safe.w, h: 56 };
  const captions: Box = { x: safe.x, y: safe.y + safe.h - 190, w: safe.w, h: 190 };
  const stage: Box = { x: safe.x, y: tag.y + tag.h + 50, w: safe.w, h: captions.y - 60 - (tag.y + tag.h + 50) };
  return { safe, tag, captions, stage };
}

export interface Theme {
  brand: Brand;
  props: EpisodeProps;
  r: ReturnType<typeof regions>;
}
const Ctx = createContext<Theme | null>(null);
export const ThemeProvider = Ctx.Provider;
export const useTheme = () => {
  const t = useContext(Ctx);
  if (!t) throw new Error('ThemeProvider missing');
  return t;
};

/** 0→1 entrance progress for the i-th element of a scene (motion tokens). */
export function useEnter(index = 0, delay = 0) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { brand } = useTheme();
  const { enterFrames, stagger } = brand.motion;
  return spring({ frame: frame - delay - index * stagger, fps, durationInFrames: enterFrames, config: { damping: 200 } });
}

export const enterStyle = (p: number, dy = 40): React.CSSProperties => ({ opacity: p, transform: `translateY(${(1 - p) * dy}px)` });

// ---------------- text fitting ----------------
export interface FitOpts {
  width: number;
  maxLines: number;
  maxSize: number;
  minSize: number;
  fontFamily: string;
  fontWeight?: number;
  letterSpacing?: string;
  uppercase?: boolean;
}
export interface FitResult {
  fontSize: number;
  lines: string[];
  ok: boolean;
  width: number; // widest line
}

const measure = (text: string, size: number, o: FitOpts) =>
  measureText({ text, fontFamily: o.fontFamily, fontSize: size, fontWeight: o.fontWeight ?? 400, letterSpacing: o.letterSpacing, textTransform: o.uppercase ? 'uppercase' : undefined }).width;

function wrap(words: string[], size: number, width: number, o: FitOpts): string[] | null {
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (measure(next, size, o) <= width) cur = next;
    else {
      if (!cur) return null; // a single word is wider than the box
      lines.push(cur);
      cur = w;
      if (measure(cur, size, o) > width) return null;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Largest font size in [minSize, maxSize] at which text wraps into ≤maxLines within width; lines balanced. */
export function fitLines(text: string, o: FitOpts): FitResult {
  const words = text.trim().split(/\s+/).filter(Boolean);
  let start = o.maxSize;
  // prefer fewer lines: accept up to ~20% smaller type if it saves a line
  const first = (() => {
    for (let size = o.maxSize; size >= o.minSize; size -= 2) {
      const l = wrap(words, size, o.width, o);
      if (l && l.length <= o.maxLines) return { size, n: l.length };
    }
  })();
  if (first && first.n > 1) {
    for (let size = first.size - 2; size >= Math.max(o.minSize, first.size * 0.8); size -= 2) {
      const l = wrap(words, size, o.width, o);
      if (l && l.length < first.n) {
        start = size;
        break;
      }
    }
  }
  for (let size = first ? Math.min(start, first.size) : o.maxSize; size >= o.minSize; size -= 2) {
    const lines = wrap(words, size, o.width, o);
    if (lines && lines.length <= o.maxLines) {
      // balance: narrow the box while the line count stays the same
      let lo = o.width * 0.5;
      let hi = o.width;
      let best = lines;
      for (let k = 0; k < 8 && lines.length > 1; k++) {
        const mid = (lo + hi) / 2;
        const l2 = wrap(words, size, mid, o);
        if (l2 && l2.length === lines.length) {
          best = l2;
          hi = mid;
        } else lo = mid;
      }
      return { fontSize: size, lines: best, ok: true, width: Math.max(...best.map((l) => measure(l, size, o))) };
    }
  }
  const lines = wrap(words, o.minSize, 1e9, o) ?? [text];
  return { fontSize: o.minSize, lines, ok: false, width: o.width };
}

/** Text block fitted to its box. Carries data-lint attributes for the layout probe. */
export const FitText: React.FC<{
  lint: string;
  text: string;
  fit: Omit<FitOpts, 'fontFamily'> & { fontFamily?: string };
  color: string;
  lineHeight?: number;
  align?: 'left' | 'center';
  kind?: 'text' | 'caption' | 'meta' | 'citation';
  emphasis?: string;
  accent?: string;
  style?: React.CSSProperties;
}> = ({ lint, text, fit, color, lineHeight = 1.15, align = 'left', kind = 'text', emphasis, accent, style }) => {
  const { brand } = useTheme();
  const o: FitOpts = { fontFamily: brand.fonts.body, fontWeight: 700, ...fit };
  const r = fitLines(text, o);
  const emph = new Set((emphasis ?? '').toLowerCase().split(/\s+/).filter(Boolean).map((w) => w.replace(/[^\p{L}\p{N}-]/gu, '')));
  return (
    <div
      data-lint={lint}
      data-lint-kind={kind}
      data-min={o.minSize}
      data-fit-fail={r.ok ? undefined : '1'}
      style={{
        // tight box (widest line) so the probe measures the real text; capped at the allowed width
        width: Math.min(o.width, Math.ceil(r.width) + 2),
        marginLeft: align === 'center' ? 'auto' : undefined,
        marginRight: align === 'center' ? 'auto' : undefined,
        overflow: 'visible',
        fontFamily: o.fontFamily,
        fontWeight: o.fontWeight,
        fontSize: r.fontSize,
        lineHeight,
        letterSpacing: o.letterSpacing,
        textTransform: o.uppercase ? 'uppercase' : undefined,
        color,
        textAlign: align,
        ...style,
      }}
    >
      {r.lines.map((line, i) => (
        <div key={i} style={{ whiteSpace: 'nowrap' }}>
          {emph.size
            ? line.split(' ').map((w, j) => (
                <span key={j} style={{ color: emph.has(w.toLowerCase().replace(/[^\p{L}\p{N}-]/gu, '')) ? accent : undefined }}>
                  {j ? ' ' : ''}
                  {w}
                </span>
              ))
            : line}
        </div>
      ))}
    </div>
  );
};
