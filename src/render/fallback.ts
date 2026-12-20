// Deterministic, always-valid scene plan from the script: the floor after failed AI attempts.
// HookTitle for the hook, one KeyPoint per body line, one Outro.
import type { EpisodeDir } from '../core/content.ts';
import { SPEC_VERSION, type Scenes, type ScriptLine } from '../core/schemas.ts';
import { countWords } from './registry.ts';

const MAXW = 6;

/** A short on-screen phrase from a spoken line: its first sentence if short, else its first words
 *  cut at a clause boundary when that keeps ≥4 words, else with an ellipsis. */
export function shortPhrase(text: string, max = MAXW): string {
  const strip = (x: string) => x.replace(/[.,:;!?—]+$/, '');
  const sentence = text.trim().split(/(?<=[.!?])\s+/)[0];
  if (countWords(sentence) <= max + 1) return strip(sentence);
  const ws = sentence.split(/\s+/).slice(0, max);
  for (let n = ws.length; n >= 4; n--) if (/[,:;—]$/.test(ws[n - 1])) return strip(ws.slice(0, n).join(' '));
  return strip(ws.join(' ')) + '…';
}

export function fallbackScenes(ep: EpisodeDir): Scenes {
  const script = ep.script();
  if (!script) throw new Error('script.yaml does not exist yet');
  const episode = ep.episode();
  const nextPlan = (() => {
    try {
      const eps = ep.subject().map()?.episodes ?? [];
      const i = eps.findIndex((e) => e.id === episode.id);
      return i >= 0 ? eps[i + 1] : undefined;
    } catch {
      return undefined;
    }
  })();
  const lines = script.lines;
  const hook = lines.find((l) => l.kind === 'hook') ?? lines[0];
  const outro = lines.filter((l) => l.kind === 'outro' && l !== hook);
  const body = lines.filter((l) => l !== hook && !outro.includes(l));
  const scenes: Scenes['scenes'] = [];
  const say = (l: ScriptLine) => l.display ?? l.text;
  scenes.push({ id: 'S1', lines: [hook.id], component: 'HookTitle', props: { title: shortPhrase(say(hook), 7) }, custom: false });
  for (const l of body) scenes.push({ id: `S${scenes.length + 1}`, lines: [l.id], component: 'KeyPoint', props: { text: shortPhrase(say(l)) }, custom: false });
  if (outro.length) {
    const next = nextPlan ? shortPhrase(nextPlan.title, 4).replace(/…$/, '') : undefined;
    scenes.push({ id: `S${scenes.length + 1}`, lines: outro.map((l) => l.id), component: 'Outro', props: next ? { next } : {}, custom: false });
  }
  // keep script order (hook may not be first)
  const pos = new Map(lines.map((l, i) => [l.id, i]));
  scenes.sort((a, b) => pos.get(a.lines[0])! - pos.get(b.lines[0])!);
  scenes.forEach((s, i) => (s.id = `S${i + 1}`));
  return { specVersion: SPEC_VERSION as 1, scenes };
}
