// Where is each episode? Derived from the files and gates, never stored, so it can't go stale.
import fs from 'node:fs';
import type { Content, EpisodeDir, SubjectDir } from './content.ts';
import { EPISODE_GATES, SUBJECT_GATES, gateState } from './gates.ts';

export const STAGES = [
  { id: 'facts', label: 'Facts', who: 'you approve' },
  { id: 'script', label: 'Script', who: 'you lock' },
  { id: 'scenes', label: 'Scene plan', who: 'automatic' },
  { id: 'record', label: 'Recording', who: 'you read' },
  { id: 'audio', label: 'Audio processing', who: 'automatic' },
  { id: 'render', label: 'Render', who: 'automatic' },
  { id: 'package', label: 'Quiz & metadata', who: 'automatic' },
  { id: 'upload', label: 'Upload (unlisted)', who: 'automatic' },
  { id: 'final', label: 'Final watch & publish', who: 'you approve' },
  { id: 'published', label: 'Published', who: '' },
] as const;
export type StageId = (typeof STAGES)[number]['id'];

const mtime = (f: string) => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0);

export interface EpisodeStatus {
  ref: string;
  id: string;
  title: string;
  stage: StageId;
  gates: Record<string, { state: string; changed: string[]; approvedAt?: string }>;
  flags: string[];
}

export function episodeStatus(ep: EpisodeDir): EpisodeStatus {
  const flags: string[] = [];
  let title = ep.folder;
  try {
    title = ep.episode().title;
  } catch (e: any) {
    flags.push(`episode.yaml invalid: ${e.message.split('\n')[0]}`);
  }
  const gates = Object.fromEntries(EPISODE_GATES.map((g) => [g.name, gateState(ep.dir, g)]));
  for (const [n, g] of Object.entries(gates)) if (g.state === 'drifted') flags.push(`Gate "${n}" changed since approval: ${g.changed.join(', ')}`);
  const stage = ((): StageId => {
    if (gates.facts.state !== 'approved') return 'facts';
    if (gates.script.state !== 'approved') return 'script';
    if (!ep.has('scenes.yaml')) return 'scenes';
    const script = ep.script()!;
    if (script.lines.some((l) => !fs.existsSync(ep.takeFile(l.id)))) return 'record';
    const voice = ep.f('audio', 'voice.wav');
    const newestTake = Math.max(...script.lines.map((l) => mtime(ep.takeFile(l.id))));
    if (!ep.has('audio', 'timing.json') || mtime(voice) < newestTake) return 'audio';
    if (!ep.has('render', 'video.mp4') || mtime(ep.videoFile()) < Math.max(mtime(voice), mtime(ep.f('scenes.yaml')))) return 'render';
    if (!ep.has('quiz.yaml') || !ep.has('metadata.yaml')) return 'package';
    const yt = ep.metadata()?.youtube;
    if (!yt) return 'upload';
    if (gates.final.state !== 'approved') return 'final';
    return yt.privacy === 'public' ? 'published' : 'final';
  })();
  const report = ep.f('render', 'report.json');
  if (fs.existsSync(report)) {
    try {
      const r = JSON.parse(fs.readFileSync(report, 'utf8'));
      if (r.needsReview) flags.push('Render needs your review (see render/report.json)');
    } catch {}
  }
  return { ref: ep.ref, id: ep.folder, title, stage, gates, flags };
}

export function subjectStatus(sd: SubjectDir) {
  const gates = Object.fromEntries(SUBJECT_GATES.map((g) => [g.name, gateState(sd.dir, g)]));
  let title = sd.id;
  try {
    title = sd.subject().title;
  } catch {}
  return { id: sd.id, title, gates, episodes: sd.episodes().map(episodeStatus) };
}

export function board(content: Content) {
  return content.subjects().map((s) => subjectStatus(content.subject(s)));
}
