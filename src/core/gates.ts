// Human approval gates. An approval records a sha256 of each approved file;
// if a file changes afterwards the gate is "drifted" and the stage reopens.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Gates } from './schemas.ts';
import { readYamlIf, writeYaml, type EpisodeDir, type SubjectDir } from './content.ts';
import { Collector, type CheckResult } from './issues.ts';
import * as K from './checks.ts';

export interface GateDef {
  name: string;
  label: string;
  files: string[]; // relative to the subject/episode folder
  checks: (target: any) => CheckResult[];
}

export const SUBJECT_GATES: GateDef[] = [
  { name: 'charter', label: 'Approve the charter', files: ['subject.yaml'], checks: (s: SubjectDir) => [K.checkCharter(s)] },
  { name: 'canon', label: 'Approve the book list', files: ['canon.yaml'], checks: (s: SubjectDir) => [K.checkCanon(s)] },
  { name: 'map', label: 'Approve the episode order', files: ['map.yaml'], checks: (s: SubjectDir) => [K.checkMap(s)] },
];

export const EPISODE_GATES: GateDef[] = [
  { name: 'facts', label: 'Approve the facts', files: ['facts.yaml'], checks: (e: EpisodeDir) => [subjectReady(e), K.checkFacts(e)] },
  { name: 'script', label: 'Lock the script', files: ['facts.yaml', 'script.yaml'], checks: (e: EpisodeDir) => [K.checkScript(e)] },
  {
    name: 'final',
    label: 'Final watch: approve video, quiz and publishing',
    files: ['facts.yaml', 'script.yaml', 'scenes.yaml', 'quiz.yaml', 'metadata.yaml', 'render/video.mp4'],
    checks: (e: EpisodeDir) => [K.checkQuiz(e), K.checkMetadata(e)],
  },
];

/** Facts can only be approved once the subject's book list and episode order are approved. */
function subjectReady(e: EpisodeDir): CheckResult {
  const c = new Collector('subject gates');
  const sd = e.subject();
  for (const g of SUBJECT_GATES) {
    const st = gateState(sd.dir, g);
    if (st.state !== 'approved') c.error('subject-gate', `Subject gate "${g.name}" is ${st.state}: approve it first`);
  }
  return c.result();
}

export function sha256(file: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const gatesFile = (dir: string) => path.join(dir, 'gates.yaml');
export function readGates(dir: string): Gates {
  return readYamlIf(gatesFile(dir), Gates) ?? {};
}

export type GateState = 'open' | 'approved' | 'drifted';
export function gateState(dir: string, def: GateDef): { state: GateState; changed: string[]; approvedAt?: string } {
  const rec = readGates(dir)[def.name];
  if (!rec) return { state: 'open', changed: [] };
  const changed = Object.entries(rec.files).filter(([f, h]) => !fs.existsSync(path.join(dir, f)) || sha256(path.join(dir, f)) !== h).map(([f]) => f);
  return { state: changed.length ? 'drifted' : 'approved', changed, approvedAt: rec.approvedAt };
}

export class GateBlocked extends Error {
  constructor(public results: CheckResult[], msg: string) {
    super(msg);
  }
}

/** Approve a gate: refuses if a check has errors or a file is missing. Earlier gates must be approved. */
export function approve(dir: string, defs: GateDef[], name: string, target: unknown, note?: string) {
  const idx = defs.findIndex((d) => d.name === name);
  if (idx < 0) throw new Error(`Unknown gate ${name}. Gates: ${defs.map((d) => d.name).join(', ')}`);
  const def = defs[idx];
  for (const prev of defs.slice(0, idx)) {
    const st = gateState(dir, prev);
    if (st.state !== 'approved') throw new GateBlocked([], `Gate "${prev.name}" must be approved first (${st.state}${st.changed.length ? `: ${st.changed.join(', ')} changed` : ''})`);
  }
  const missing = def.files.filter((f) => !fs.existsSync(path.join(dir, f)));
  if (missing.length) throw new GateBlocked([], `Missing files: ${missing.join(', ')}`);
  const results = def.checks(target);
  if (results.some((r) => !r.ok)) throw new GateBlocked(results, `Checks have errors; fix them before approving "${name}"`);
  const gates = readGates(dir);
  gates[name] = { approvedAt: new Date().toISOString(), files: Object.fromEntries(def.files.map((f) => [f, sha256(path.join(dir, f))])), ...(note ? { note } : {}) };
  writeYaml(gatesFile(dir), gates);
  return { results, record: gates[name] };
}

export function revoke(dir: string, name: string) {
  const gates = readGates(dir);
  delete gates[name];
  writeYaml(gatesFile(dir), gates);
}
