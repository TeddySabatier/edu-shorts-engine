// Pure timing helpers shared by the Remotion composition and the Node-side checks.
import type { Scenes, Timing } from '../core/schemas.ts';

export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;

export interface SceneRange {
  id: string;
  component: string;
  from: number; // frame (inclusive)
  to: number; // frame (exclusive)
  speechStart: number; // seconds
  speechEnd: number;
}

export const totalFrames = (timing: Timing) => Math.max(1, Math.round(timing.total * FPS));

/** Each scene spans its lines' speech; boundaries are pulled a little early so visuals lead speech, with no gaps. */
export function sceneRanges(scenes: Scenes, timing: Timing): SceneRange[] {
  const byId = new Map(timing.lines.map((l) => [l.id, l]));
  const total = totalFrames(timing);
  const raw = scenes.scenes.map((s) => {
    const ls = s.lines.map((id) => byId.get(id)).filter((l): l is NonNullable<typeof l> => !!l);
    const speechStart = ls.length ? Math.min(...ls.map((l) => l.start)) : 0;
    const speechEnd = ls.length ? Math.max(...ls.map((l) => l.end)) : 0;
    return { id: s.id, component: s.component, speechStart, speechEnd };
  });
  const froms = raw.map((r, i) => (i === 0 ? 0 : Math.max(0, Math.round((r.speechStart - 0.1) * FPS))));
  for (let i = 1; i < froms.length; i++) froms[i] = Math.min(total - 1, Math.max(froms[i], froms[i - 1] + 1));
  return raw.map((r, i) => ({ ...r, from: froms[i], to: i + 1 < raw.length ? froms[i + 1] : total }));
}

/** Frames where the layout probe measures: after the entrance, the midpoint, and just before the end. */
export function sampleFrames(ranges: SceneRange[], enterFrames: number, stagger: number) {
  const out: { frame: number; scene: string; at: 'enter' | 'mid' | 'end' }[] = [];
  for (const r of ranges) {
    const mid = Math.floor((r.from + r.to) / 2);
    const enter = Math.min(mid - 1, r.from + enterFrames + 3 * stagger);
    const end = r.to - 3;
    if (enter > r.from) out.push({ frame: enter, scene: r.id, at: 'enter' });
    out.push({ frame: mid, scene: r.id, at: 'mid' });
    if (end > mid) out.push({ frame: end, scene: r.id, at: 'end' });
  }
  return out;
}

export interface CaptionChunk {
  line: string;
  start: number;
  end: number;
  words: { text: string; start: number; end: number }[];
}

const endsClause = (w: string) => /[.,;:!?…]$/.test(w);

/** 2–4 words per chunk; break after punctuation, never leave a single trailing word. */
export function captionChunks(timing: Timing): CaptionChunk[] {
  const chunks: CaptionChunk[] = [];
  for (const line of timing.lines) {
    const ws = line.words;
    const groups: (typeof ws)[] = [];
    let cur: typeof ws = [];
    ws.forEach((w, i) => {
      cur.push(w);
      const left = ws.length - i - 1;
      const next = ws[i + 1];
      // break after punctuation; else once the chunk is long enough to read (≥0.9s at 3 words), never stranding one word
      const dur = (next ? next.start : line.end) - cur[0].start;
      const brk =
        (cur.length >= 2 && endsClause(w.text)) ||
        cur.length >= 4 ||
        (cur.length >= 3 && dur >= 0.9 && left !== 1 && !(next && endsClause(next.text))) ||
        (cur.length >= 2 && dur >= 1.4 && left !== 1);
      if (brk && left !== 0) {
        groups.push(cur);
        cur = [];
      }
    });
    if (cur.length) groups.push(cur);
    // merge a lone word into its neighbour
    for (let i = 0; i < groups.length; i++) {
      if (groups[i].length === 1 && groups.length > 1) {
        const prev = groups[i - 1];
        const nxt = groups[i + 1];
        if (prev && prev.length < 4) prev.push(...groups[i]);
        else if (nxt && nxt.length < 4) nxt.unshift(...groups[i]);
        else if (prev) {
          groups[i].unshift(prev.pop()!); // rebalance 4+1 -> 3+2
          continue;
        } else continue;
        groups.splice(i, 1);
        i--;
      }
    }
    groups.forEach((g, i) => {
      chunks.push({ line: line.id, start: g[0].start, end: i + 1 < groups.length ? groups[i + 1][0].start : line.end, words: g });
    });
  }
  return chunks;
}
