// Deterministic checks of scenes.yaml (no rendering): schema, components and props, line coverage,
// word budgets, citations, custom escape hatch, and repetition against sibling episodes.
import { Collector, type CheckResult } from '../core/issues.ts';
import type { EpisodeDir } from '../core/content.ts';
import type { Scenes } from '../core/schemas.ts';
import { components, MAX_VISIBLE_WORDS } from './registry.ts';

export function checkScenes(ep: EpisodeDir): CheckResult {
  const c = new Collector('scenes');
  const scenes = c.guard(() => ep.scenes());
  if (!scenes) {
    if (!c.issues.length) c.error('missing', 'scenes.yaml does not exist yet (run "shorts scenes fallback" for a safe default)');
    return c.result();
  }
  const script = c.guard(() => ep.script());
  if (!script) {
    if (!c.issues.length) c.error('missing', 'script.yaml does not exist yet');
    return c.result();
  }
  const canonKeys = new Set((c.guard(() => ep.subject().canon())?.sources ?? []).map((s) => s.key));
  const lineIds = script.lines.map((l) => l.id);
  const known = new Set(lineIds);

  const ids = new Set<string>();
  for (const s of scenes.scenes) {
    const where = s.id;
    if (ids.has(s.id)) c.error('dup-scene', `Duplicate scene id ${s.id}`, where);
    ids.add(s.id);
    for (const l of s.lines) if (!known.has(l)) c.error('unknown-line', `Scene uses unknown line ${l}`, where);
    if (s.custom) c.review('custom', `Scene ${s.id} uses the custom escape hatch: look at it in the contact sheet`, where);
    const spec = components[s.component];
    if (!spec) {
      c.error('component', `Unknown component "${s.component}" (known: ${Object.keys(components).join(', ')})`, where);
      continue;
    }
    const r = spec.props.safeParse(s.props);
    if (!r.success) {
      for (const i of r.error.issues) c.error('props', `${s.component}.${i.path.join('.') || '(props)'}: ${i.message}`, where);
      continue;
    }
    const n = spec.words(r.data);
    if (n > spec.maxWords) c.error('words', `${s.component} shows ${n} words (max ${spec.maxWords})`, where);
    else if (n > MAX_VISIBLE_WORDS) c.warn('words', `${n} words on screen at once (aim for ≤${MAX_VISIBLE_WORDS})`, where);
    if (s.component === 'SourceCard' && !canonKeys.has((r.data as any).source)) c.error('source', `SourceCard cites "${(r.data as any).source}", which is not in canon.yaml`, where);
  }

  // every script line covered exactly once, in order
  const used = scenes.scenes.flatMap((s) => s.lines);
  const seen = new Map<string, number>();
  for (const l of used) seen.set(l, (seen.get(l) ?? 0) + 1);
  for (const l of lineIds) {
    const k = seen.get(l) ?? 0;
    if (k === 0) c.error('coverage', `Line ${l} is not covered by any scene`, l);
    if (k > 1) c.error('coverage', `Line ${l} is used by ${k} scenes`, l);
  }
  const order = used.filter((l) => known.has(l));
  const expected = lineIds.filter((l) => order.includes(l));
  if (order.join() !== expected.join() && [...seen.values()].every((k) => k === 1)) c.error('order', `Scenes cover lines out of order: ${order.join(' ')}`);

  // variety
  const seq = scenes.scenes.map((s) => s.component);
  const counts = new Map<string, number>();
  for (const x of seq) counts.set(x, (counts.get(x) ?? 0) + 1);
  for (const [k, n] of counts)
    if (seq.length >= 4 && n / seq.length > 0.6) c.warn('monotony', `${k} is ${n}/${seq.length} scenes (>60%): vary the visuals`);
  for (const other of ep.subject().episodes()) {
    if (other.folder === ep.folder || !other.has('scenes.yaml')) continue;
    let os: Scenes | undefined;
    try {
      os = other.scenes();
    } catch {
      continue;
    }
    if (!os) continue;
    const oseq = os.scenes.map((s) => s.component);
    const sim = similarity(seq, oseq);
    if (sim === 1) c.warn('repetition', `Same component sequence as ${other.folder}: ${seq.join(' → ')}`);
    else if (sim > 0.8) c.warn('repetition', `Component sequence is ${Math.round(sim * 100)}% the same as ${other.folder}`);
  }
  return c.result();
}

/** 1 - normalised edit distance between two sequences. */
export function similarity(a: string[], b: string[]) {
  const m = a.length;
  const n = b.length;
  if (!m && !n) return 1;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return 1 - d[m][n] / Math.max(m, n);
}
