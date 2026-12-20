// Typed fetch helpers for the local API.
export type Level = 'error' | 'warn' | 'review';
export interface Issue {
  level: Level;
  code: string;
  message: string;
  where?: string;
}
export interface CheckResult {
  check: string;
  ok: boolean;
  issues: Issue[];
}
export interface Stage {
  id: string;
  label: string;
  who: string;
}
export interface GateInfo {
  state: 'open' | 'approved' | 'drifted';
  changed: string[];
  approvedAt?: string;
}
export interface GateDef {
  name: string;
  label: string;
  files: string[];
}
export interface EpisodeStatus {
  ref: string;
  id: string;
  title: string;
  stage: string;
  gates: Record<string, GateInfo>;
  flags: string[];
}
export interface SubjectStatus {
  id: string;
  title: string;
  gates: Record<string, GateInfo>;
  episodes: EpisodeStatus[];
}
export interface Board {
  root: string;
  channel: string;
  stages: Stage[];
  subjectGates: GateDef[];
  episodeGates: GateDef[];
  subjects: SubjectStatus[];
}
export interface SourceRef {
  key: string;
  locator: string;
  quote: string;
}
export interface Fact {
  id: string;
  statement: string;
  sources: SourceRef[];
  simplifies?: string;
}
export interface FactStatus {
  id: string;
  consensus: 'agreed' | 'single-source';
  quotes: { key: string; status: string }[];
}
export interface ScriptLine {
  id: string;
  text: string;
  display?: string;
  facts: string[];
  kind: 'hook' | 'body' | 'outro';
}
export interface Scene {
  id: string;
  lines: string[];
  component: string;
  props: Record<string, unknown>;
  custom: boolean;
}
export interface Question {
  id: string;
  fact: string;
  bloom: string;
  stem: string;
  options: string[];
  answer: number;
  explanation: string;
}
export interface Metadata {
  title: string;
  description: string;
  hashtags: string[];
  playlist?: string;
  pinnedComment: string;
  youtube?: { videoId: string; privacy: string; uploadedAt: string; url: string; captions: boolean };
}
export interface Take {
  exists: boolean;
  mtime: number;
  check?: CheckResult;
}
export interface RenderReport {
  ok?: boolean;
  needsReview?: boolean;
  issues?: Issue[];
  scenes?: unknown;
  contactSheet?: string;
  [k: string]: unknown;
}
export interface EpisodeData {
  ref: string;
  subject: string;
  folder: string;
  targets: { maxDurationSec: number; minWords: number; maxWords: number; factsMin: number; factsMax: number };
  stages: Stage[];
  gateDefs: GateDef[];
  status: EpisodeStatus;
  episode?: { id: string; title: string; objective: string; series: { name: string; number: number } };
  facts?: { facts: Fact[] };
  factStatuses?: FactStatus[];
  script?: { lines: ScriptLine[] };
  scenes?: { specVersion: number; scenes: Scene[] };
  quiz?: { questions: Question[] };
  metadata?: Metadata;
  readErrors: Record<string, string>;
  sources: string;
  simplifications: string;
  checks: Record<'facts' | 'script' | 'quiz' | 'metadata', CheckResult>;
  takes: Record<string, Take>;
  media: { video: number; contactSheet: number; voice: number; captions: number };
  renderReport?: RenderReport;
  audioReport?: Record<string, any>;
  feedback: string;
  running?: string;
}

async function asJson(r: Response) {
  const body = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 409) throw new Error(body.error ?? `${r.status} ${r.statusText}`);
  return body;
}
export const get = <T>(url: string): Promise<T> => fetch(url).then(asJson);
export const post = <T = any>(url: string, body: unknown): Promise<T> =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(asJson);

export const epUrl = (subject: string, folder: string) => `/api/episodes/${encodeURIComponent(subject)}/${encodeURIComponent(folder)}`;
export const mediaUrl = (subject: string, folder: string, rel: string, v?: number) =>
  `/media/${encodeURIComponent(subject)}/${encodeURIComponent(folder)}/${rel}${v ? `?v=${v}` : ''}`;

export const EXIT_MARK = '\u0000EXIT ';

/** POST that streams a text log; onChunk gets the accumulated text. Resolves with the exit code. */
export async function streamRun(url: string, onText: (text: string) => void): Promise<{ code: number; text: string }> {
  const r = await fetch(url, { method: 'POST' });
  if (!r.ok) {
    const b = await r.json().catch(() => ({}));
    const text = `✗ ${b.error ?? r.statusText}\n`;
    onText(text);
    return { code: -1, text };
  }
  const reader = r.body!.getReader();
  const dec = new TextDecoder();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
    onText(text.split(EXIT_MARK)[0]);
  }
  const i = text.lastIndexOf(EXIT_MARK);
  const code = i >= 0 ? Number(text.slice(i + EXIT_MARK.length).trim()) : -1;
  const clean = i >= 0 ? text.slice(0, i) : text;
  onText(clean);
  return { code, text: clean };
}

/** Find a JSON object in a CLI log. */
export function extractJson(out: string): any {
  const t = out.replace(/^\$ .*\n/, '').trim();
  try {
    return JSON.parse(t);
  } catch {}
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try {
      return JSON.parse(t.slice(a, b + 1));
    } catch {}
  }
  return undefined;
}
