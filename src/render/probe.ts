// Node side of the layout probe: turns the __LAYOUT__ console logs of sampled frames into issues.
import type { Collector } from '../core/issues.ts';
import { MAX_VISIBLE_WORDS, countWords } from './registry.ts';
import type { ProbeFrame, ProbeElement } from './remotion/Episode.tsx';

export const LAYOUT_PREFIX = '__LAYOUT__';

export function parseProbe(text: string): ProbeFrame | undefined {
  const i = text.indexOf(LAYOUT_PREFIX);
  if (i < 0) return undefined;
  try {
    return JSON.parse(text.slice(i + LAYOUT_PREFIX.length));
  } catch {
    return undefined;
  }
}

const inter = (a: ProbeElement, b: ProbeElement) => ({
  w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x),
  h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y),
});

/** Checks: overlaps (ignoring containment), safe zone, overflow, min font, visible word count. */
export function analyzeProbes(frames: ProbeFrame[], c: Collector) {
  const seen = new Set<string>();
  const once = (key: string, fn: () => void) => {
    if (!seen.has(key)) {
      seen.add(key);
      fn();
    }
  };
  const sorted = [...new Map(frames.map((f) => [f.frame, f])).values()].sort((a, b) => a.frame - b.frame);
  for (const f of sorted) {
    const where = `${f.scene} @frame ${f.frame} (${f.at})`;
    const s = f.safe;
    for (const e of f.els) {
      const out = e.x < s.x - 1 || e.y < s.y - 1 || e.x + e.w > s.x + s.w + 1 || e.y + e.h > s.y + s.h + 1;
      if (out) once(`safe:${e.id}`, () => c.error('safe-zone', `${e.id} leaves the safe zone (${e.x},${e.y} ${e.w}x${e.h})`, where));
      if (e.kind === 'box') continue;
      if (e.overflow) once(`ovf:${e.id}`, () => c.error('overflow', `${e.id} overflows its box: "${e.text}"`, where));
      if (e.fitFail) once(`fit:${e.id}`, () => c.error('text-fit', `${e.id} does not fit even at the minimum size ${e.min}px: "${e.text}" — shorten it`, where));
      if (e.font != null && e.min != null && e.font < e.min - 0.5) once(`font:${e.id}`, () => c.error('font-size', `${e.id} is ${e.font}px (< ${e.min}px)`, where));
    }
    for (let i = 0; i < f.els.length; i++)
      for (let j = i + 1; j < f.els.length; j++) {
        const a = f.els[i];
        const b = f.els[j];
        if (a.anc.includes(b.id) || b.anc.includes(a.id)) continue;
        const o = inter(a, b);
        if (o.w > 4 && o.h > 4) once(`ov:${a.id}|${b.id}`, () => c.error('overlap', `${a.id} overlaps ${b.id} (${o.w}x${o.h}px)`, where));
      }
    const words = f.els.filter((e) => e.kind === 'text').reduce((n, e) => n + countWords(e.text), 0);
    if (words > MAX_VISIBLE_WORDS) once(`words:${f.scene}`, () => c.warn('visible-words', `${words} words of text on screen (aim for ≤${MAX_VISIBLE_WORDS}, captions excluded)`, where));
  }
}
