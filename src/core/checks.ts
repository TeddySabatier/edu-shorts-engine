// Deterministic checks (no AI) for each stage. AI reviews are run by the skills; these are the floor.
import fs from 'node:fs';
import { Collector, type CheckResult } from './issues.ts';
import type { Content, EpisodeDir, SubjectDir } from './content.ts';
import { isIngested, quoteFound } from '../books/index.ts';
import type { Fact } from './schemas.ts';

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

// ---------------- subject ----------------
export function checkCharter(sd: SubjectDir): CheckResult {
  const c = new Collector('charter');
  c.guard(() => sd.subject());
  return c.result();
}

export function checkCanon(sd: SubjectDir): CheckResult {
  const c = new Collector('canon');
  const canon = c.guard(() => sd.canon());
  if (!canon) {
    if (!c.issues.length) c.error('missing', 'canon.yaml does not exist yet');
    return c.result();
  }
  const keys = new Set<string>();
  for (const s of canon.sources) {
    if (keys.has(s.key)) c.error('dup-key', `Duplicate source key ${s.key}`);
    keys.add(s.key);
    const kinds = (['syllabi', 'practitioners', 'lists'] as const).filter((k) => s.evidence[k].length > 0);
    if (kinds.length < 2) c.error('evidence', `"${s.title}" has evidence of ${kinds.length}/3 kinds (needs 2 of: university syllabi, practitioner recommendations, curated lists)`, s.key);
    if (!s.isbn && !s.url) c.warn('reference', `"${s.title}" has no ISBN or URL`, s.key);
    if (!s.edition && !s.year) c.warn('reference', `"${s.title}" has no edition/year`, s.key);
    if (s.mode === 'auto') {
      if (!s.file) c.error('readable', `"${s.title}" is mode auto but has no book file (EPUB or PDF)`, s.key);
      else if (!fs.existsSync(sd.content.p('library', 'books', s.file))) c.error('readable', `Book file missing: library/books/${s.file}`, s.key);
      else if (!isIngested(sd.content, s.key)) c.error('ingest', `Not prepared yet: run "shorts books ingest ${s.key}"`, s.key);
    } else c.review('manual', `"${s.title}" is manual: its quotes will be confirmed by you`, s.key);
  }
  return c.result();
}

export function checkMap(sd: SubjectDir): CheckResult {
  const c = new Collector('map');
  const map = c.guard(() => sd.map());
  if (!map) {
    if (!c.issues.length) c.error('missing', 'map.yaml does not exist yet');
    return c.result();
  }
  const order = new Map(map.episodes.map((e, i) => [e.id, i]));
  map.episodes.forEach((e, i) => {
    if (/\b(and|also)\b.*\b(and|also)\b/i.test(e.objective) || e.objective.split(/[;]/).length > 1)
      c.warn('one-objective', `Episode ${e.id} objective may contain several objectives`, e.id);
    for (const p of e.prerequisites) {
      if (!order.has(p)) c.error('prereq', `Episode ${e.id} needs unknown episode ${p}`, e.id);
      else if (order.get(p)! >= i) c.error('prereq-order', `Episode ${e.id} needs ${p}, which comes later`, e.id);
    }
  });
  // cycle check on concepts
  const g = new Map(map.concepts.map((k) => [k.id, k.prerequisites]));
  const state = new Map<string, number>();
  const visit = (n: string, trail: string[]): void => {
    if (state.get(n) === 2) return;
    if (state.get(n) === 1) return void c.error('cycle', `Circular prerequisites: ${[...trail, n].join(' → ')}`);
    state.set(n, 1);
    for (const m of g.get(n) ?? []) visit(m, [...trail, n]);
    state.set(n, 2);
  };
  for (const k of g.keys()) visit(k, []);
  return c.result();
}

// ---------------- episode ----------------
export interface FactStatus {
  id: string;
  consensus: 'agreed' | 'single-source';
  quotes: { key: string; status: 'found' | 'not-found' | 'manual' | 'not-ingested' | 'unknown-source' }[];
}

export function factStatuses(ep: EpisodeDir, facts: Fact[]): FactStatus[] {
  const canon = ep.subject().canon();
  const byKey = new Map((canon?.sources ?? []).map((s) => [s.key, s]));
  return facts.map((f) => ({
    id: f.id,
    consensus: new Set(f.sources.map((s) => s.key)).size >= 2 ? 'agreed' : 'single-source',
    quotes: f.sources.map((s) => {
      const src = byKey.get(s.key);
      if (!src) return { key: s.key, status: 'unknown-source' as const };
      if (src.mode === 'manual') return { key: s.key, status: 'manual' as const };
      if (!isIngested(ep.content, s.key)) return { key: s.key, status: 'not-ingested' as const };
      return { key: s.key, status: quoteFound(ep.content, s.key, s.quote) ? ('found' as const) : ('not-found' as const) };
    }),
  }));
}

export function checkFacts(ep: EpisodeDir): CheckResult {
  const c = new Collector('facts');
  const t = ep.content.config.targets;
  const data = c.guard(() => ep.facts());
  if (!data) {
    if (!c.issues.length) c.error('missing', 'facts.yaml does not exist yet');
    return c.result();
  }
  const facts = data.facts;
  if (facts.length < t.factsMin || facts.length > t.factsMax) c.warn('count', `${facts.length} facts (target ${t.factsMin}–${t.factsMax})`);
  const ids = new Set<string>();
  for (const f of facts) {
    if (ids.has(f.id)) c.error('dup-id', `Duplicate fact id ${f.id}`);
    ids.add(f.id);
    if (words(f.statement) > 35) c.warn('atomic', `${f.id} is long (${words(f.statement)} words): is it one single statement?`, f.id);
    if (/\b(and also|as well as|in addition)\b/i.test(f.statement)) c.warn('atomic', `${f.id} may combine several statements`, f.id);
    for (const s of f.sources) if (words(s.quote) > 60) c.warn('quote-length', `${f.id} quote from ${s.key} is long; keep quotes short`, f.id);
  }
  for (const st of factStatuses(ep, facts)) {
    for (const q of st.quotes) {
      if (q.status === 'unknown-source') c.error('source', `${st.id} cites "${q.key}", which is not in the subject's book list`, st.id);
      if (q.status === 'not-found') c.error('quote', `${st.id}: quote not found in ${q.key}. Fix the quote (exact wording) or the source`, st.id);
      if (q.status === 'not-ingested') c.error('ingest', `${st.id}: ${q.key} is not prepared; run "shorts books ingest ${q.key}"`, st.id);
      if (q.status === 'manual') c.review('manual-quote', `${st.id}: confirm the quote from ${q.key} yourself`, st.id);
    }
    if (st.consensus === 'single-source') c.review('single-source', `${st.id} is backed by one book only: keep, present as debated, or drop`, st.id);
  }
  return c.result();
}

const NUMBER_RE = /\d/;
export function checkScript(ep: EpisodeDir): CheckResult {
  const c = new Collector('script');
  const t = ep.content.config.targets;
  const script = c.guard(() => ep.script());
  if (!script) {
    if (!c.issues.length) c.error('missing', 'script.yaml does not exist yet');
    return c.result();
  }
  const facts = new Set((ep.facts()?.facts ?? []).map((f) => f.id));
  const total = script.lines.reduce((s, l) => s + words(l.text), 0);
  if (total < t.minWords || total > t.maxWords) c.error('length', `${total} words (target ${t.minWords}–${t.maxWords})`);
  if (script.lines[0].kind !== 'hook') c.error('hook', 'The first line must be the hook (kind: hook)', 'L1');
  else if (words(script.lines[0].text) > 16) c.warn('hook', `Hook is ${words(script.lines[0].text)} words; aim for ≤ 12 so it lands in 2–3 seconds`, script.lines[0].id);
  const ids = new Set<string>();
  for (const l of script.lines) {
    if (ids.has(l.id)) c.error('dup-id', `Duplicate line id ${l.id}`);
    ids.add(l.id);
    if (NUMBER_RE.test(l.text)) c.error('spoken-form', `${l.id} contains digits: write them as spoken ("ten K") and put "10K" in display`, l.id);
    if (/\b[A-Z]{2,}\b/.test(l.text) && !l.display) c.warn('acronym', `${l.id} has an acronym: check the spoken text is how you say it`, l.id);
    if (l.kind === 'body' && l.facts.length === 0) c.error('untraced', `${l.id} is a body line with no fact attached. Every factual sentence needs a fact id`, l.id);
    for (const f of l.facts) if (!facts.has(f)) c.error('fact', `${l.id} uses ${f}, which is not in facts.yaml`, l.id);
    if (words(l.text) > 25) c.warn('line-length', `${l.id} is long for one teleprompter line; consider splitting`, l.id);
  }
  const used = new Set(script.lines.flatMap((l) => l.facts));
  for (const f of facts) if (!used.has(f)) c.warn('unused-fact', `${f} is not used in the script`, f);
  return c.result();
}

const BAD_OPTIONS = /\b(all|none) of the above\b/i;
export function checkQuiz(ep: EpisodeDir): CheckResult {
  const c = new Collector('quiz');
  const quiz = c.guard(() => ep.quiz());
  if (!quiz) {
    if (!c.issues.length) c.error('missing', 'quiz.yaml does not exist yet');
    return c.result();
  }
  const facts = new Set((ep.facts()?.facts ?? []).map((f) => f.id));
  if (quiz.questions.length < 3 || quiz.questions.length > 5) c.warn('count', `${quiz.questions.length} questions (target 3–5)`);
  for (const q of quiz.questions) {
    if (!facts.has(q.fact)) c.error('fact', `${q.id} tests ${q.fact}, which is not in facts.yaml`, q.id);
    if (q.answer >= q.options.length) c.error('answer', `${q.id} answer index ${q.answer} is out of range`, q.id);
    const norm = q.options.map((o) => o.trim().toLowerCase());
    if (new Set(norm).size !== norm.length) c.error('duplicate-option', `${q.id} has duplicate options`, q.id);
    if (q.options.some((o) => BAD_OPTIONS.test(o))) c.error('all-none', `${q.id} uses "all/none of the above"`, q.id);
    if (/\b(NOT|EXCEPT)\b|\bnot\b/.test(q.stem)) c.warn('negative', `${q.id} stem is negatively worded`, q.id);
    const lens = q.options.map((o) => o.length);
    const ans = lens[q.answer] ?? 0;
    const others = lens.filter((_, i) => i !== q.answer);
    if (others.length && ans > Math.max(...others) * 1.4) c.warn('length-cue', `${q.id}: the correct option is much longer than the others (a giveaway)`, q.id);
    if (q.options.some((o) => /^(both|either)\b/i.test(o))) c.warn('combined-option', `${q.id} has a combined option ("both…")`, q.id);
    if (!q.explanation.trim()) c.error('explanation', `${q.id} has no explanation`, q.id);
  }
  const answers = quiz.questions.map((q) => q.answer);
  if (answers.length >= 3 && new Set(answers).size === 1) c.warn('answer-pattern', 'All correct answers are in the same position');
  return c.result();
}

export function checkMetadata(ep: EpisodeDir): CheckResult {
  const c = new Collector('metadata');
  const m = c.guard(() => ep.metadata());
  if (!m) {
    if (!c.issues.length) c.error('missing', 'metadata.yaml does not exist yet');
    return c.result();
  }
  if (m.title.length > 100) c.error('title', `Title is ${m.title.length} chars (YouTube max 100)`);
  else if (m.title.length > 60) c.warn('title', `Title is ${m.title.length} chars; only ~60 show on mobile`);
  if (m.hashtags.length < 3 || m.hashtags.length > 5) c.warn('hashtags', `${m.hashtags.length} hashtags (target 3–5)`);
  for (const h of m.hashtags) if (!/^#[\p{L}\p{N}_]+$/u.test(h)) c.error('hashtags', `Invalid hashtag "${h}"`);
  if (/https?:\/\//.test(m.description)) c.warn('links', 'Links in Shorts descriptions are not clickable; use the Related video field instead');
  if (!/simplif/i.test(m.pinnedComment)) c.error('pinned', 'The pinned comment must say what this video simplifies');
  if (m.description.split(/\s+/).length > 80) c.warn('description', 'Description is long for a Short; keep 2–3 sentences');
  return c.result();
}

/** Builds the "Sources" block from the facts actually used in the script. */
export function sourcesBlock(ep: EpisodeDir): string {
  const canon = ep.subject().canon();
  const facts = ep.facts()?.facts ?? [];
  const used = new Set((ep.script()?.lines ?? []).flatMap((l) => l.facts));
  const keys = new Map<string, Set<string>>();
  for (const f of facts.filter((f) => used.has(f.id))) for (const s of f.sources) (keys.get(s.key) ?? keys.set(s.key, new Set()).get(s.key)!).add(s.locator);
  const lines = [...keys].map(([k, locs]) => {
    const s = canon?.sources.find((x) => x.key === k);
    const who = s ? `${s.authors.join(', ')}, "${s.title}"${s.edition ? `, ${s.edition}` : ''}${s.year ? ` (${s.year})` : ''}` : k;
    return `• ${who}: ${[...locs].join('; ')}`;
  });
  return lines.length ? `Sources:\n${lines.join('\n')}` : '';
}

export function simplificationsBlock(ep: EpisodeDir): string {
  const used = new Set((ep.script()?.lines ?? []).flatMap((l) => l.facts));
  const s = (ep.facts()?.facts ?? []).filter((f) => used.has(f.id) && f.simplifies).map((f) => `• ${f.simplifies}`);
  return s.length ? `What this simplifies:\n${s.join('\n')}` : '';
}
