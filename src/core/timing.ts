// Timing helpers shared by audio (producer) and renderer (consumer).
// Line durations come from your recording. Inside a line, words are spread proportionally to their
// length unless a speech aligner (whisper) refined them.
import type { Script, Timing } from './schemas.ts';

export function captionWords(line: { text: string; display?: string }) {
  return (line.display ?? line.text).trim().split(/\s+/).filter(Boolean);
}

/** lineDurations: seconds of speech per line (after trimming); gap: pause inserted between lines. */
export function proportionalTiming(script: Script, lineDurations: Record<string, number>, gap = 0.15, lead = 0.1): Timing {
  let t = lead;
  const lines = script.lines.map((l, i) => {
    const dur = lineDurations[l.id];
    if (dur == null) throw new Error(`No duration for ${l.id}`);
    const start = t;
    const ws = captionWords(l);
    const weights = ws.map((w) => Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, '').length) + 1);
    const sum = weights.reduce((a, b) => a + b, 0);
    let w0 = start;
    const words = ws.map((text, j) => {
      const d = (dur * weights[j]) / sum;
      const w = { text, start: round(w0), end: round(w0 + d) };
      w0 += d;
      return w;
    });
    t = start + dur + (i < script.lines.length - 1 ? gap : 0);
    return { id: l.id, start: round(start), end: round(start + dur), words };
  });
  return { source: 'proportional', total: round(t + lead), lines };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Words per minute of a take, for pace checks. */
export function wpm(text: string, seconds: number) {
  return (text.trim().split(/\s+/).length / seconds) * 60;
}
