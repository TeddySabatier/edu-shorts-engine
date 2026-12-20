// Takes -> one finished voice track + timing + captions.
//   per line: trim silence, high-pass, gentle denoise
//   join with 0.15 s gaps and 0.1 s lead/tail, two-pass loudnorm to -14 LUFS / -1 dBTP
//   timing.json (line times exact from durations; word times proportional, refined by whisper if installed)
import fs from 'node:fs';
import path from 'node:path';
import type { EpisodeDir } from '../core/content.ts';
import { Collector, type CheckResult } from '../core/issues.ts';
import { Timing, type Script } from '../core/schemas.ts';
import { captionWords, proportionalTiming } from '../core/timing.ts';
import { analyse, decode, duration, ffmpeg, loudness, r1, type Loudness } from './ffmpeg.ts';
import { TAKE_RATE, checkTake, type TakeCheck } from './takes.ts';
import { align, normalizeWords, transcribeWords, whisperInstalled, type WWord } from './whisper.ts';

export const GAP = 0.15;
export const LEAD = 0.1;
export const TARGET = { I: -14, TP: -1, LRA: 7 };
const PAD_BEFORE = 0.04; // keep a little air before the first syllable
const PAD_AFTER = 0.1; // and after the last (soft endings fall under the threshold)

export interface AudioReport {
  createdAt: string;
  ok: boolean;
  total: number;
  loudness: Loudness;
  timingSource: Timing['source'];
  lines: { id: string; duration: number }[];
  checks: CheckResult[];
}

export const audioFiles = (ep: EpisodeDir) => ({
  voice: ep.f('audio', 'voice.wav'),
  timing: ep.f('audio', 'timing.json'),
  captions: ep.f('audio', 'captions.srt'),
  report: ep.f('audio', 'report.json'),
  work: ep.f('audio', 'work'),
});

async function processLine(take: string, out: string) {
  const a = analyse(await decode(take, TAKE_RATE), TAKE_RATE);
  if (!a.speech) throw new Error(`${path.basename(take)}: no speech found`);
  const start = Math.max(0, a.speech.start - PAD_BEFORE);
  const end = Math.min(a.duration, a.speech.end + PAD_AFTER);
  const len = end - start;
  const nf = Math.min(-20, Math.max(-80, Math.round(a.noiseDb))); // afftdn noise floor must be in [-80, -20]
  const af = [
    `atrim=start=${start.toFixed(4)}:end=${end.toFixed(4)}`,
    'asetpts=PTS-STARTPTS',
    'highpass=f=80',
    `afftdn=nr=10:nf=${nf}:tn=1`, // ~10 dB reduction, tracking the noise: audible cleanup without the "underwater" sound
    'afade=t=in:d=0.01',
    `afade=t=out:st=${Math.max(0, len - 0.03).toFixed(4)}:d=0.03`,
  ].join(',');
  await ffmpeg(['-i', take, '-af', af, '-ac', '1', '-ar', String(TAKE_RATE), '-c:a', 'pcm_f32le', out]);
  return duration(out);
}

function parseLoudnormJson(stderr: string) {
  const m = stderr.slice(stderr.lastIndexOf('{')).match(/\{[\s\S]*?\}/);
  if (!m) throw new Error('loudnorm did not print its measurements');
  return JSON.parse(m[0]) as Record<string, string>;
}

export async function processEpisode(ep: EpisodeDir, log: (s: string) => void = () => {}): Promise<AudioReport> {
  const script = ep.script();
  if (!script) throw new Error(`${ep.ref} has no script.yaml`);
  const missing = script.lines.filter((l) => !fs.existsSync(ep.takeFile(l.id))).map((l) => l.id);
  if (missing.length) throw new Error(`Missing takes: ${missing.join(', ')}. Record them first (shorts audio import-take ${ep.ref} <line> <file>).`);
  const F = audioFiles(ep);
  fs.mkdirSync(F.work, { recursive: true });

  // 1. per-line checks (shown in the report) and cleanup
  const takeChecks: TakeCheck[] = [];
  const durations: Record<string, number> = {};
  const parts: string[] = [];
  for (const l of script.lines) {
    log(`  ${l.id}: checking and cleaning`);
    takeChecks.push(await checkTake(ep, l.id));
    const out = path.join(F.work, `${l.id}.wav`);
    durations[l.id] = await processLine(ep.takeFile(l.id), out);
    parts.push(out);
  }

  // 2. join with silence (exact sample counts so timing matches the audio)
  log('  joining lines');
  const joined = path.join(F.work, 'joined.wav');
  const sil = (d: number) => ['-f', 'lavfi', '-t', d.toFixed(3), '-i', `anullsrc=r=${TAKE_RATE}:cl=mono`];
  const inputs: string[] = [...sil(LEAD)];
  const labels = ['[0:a]'];
  let k = 1;
  parts.forEach((p, i) => {
    inputs.push('-i', p);
    labels.push(`[${k++}:a]`);
    if (i < parts.length - 1) {
      inputs.push(...sil(GAP));
      labels.push(`[${k++}:a]`);
    }
  });
  inputs.push(...sil(LEAD));
  labels.push(`[${k++}:a]`);
  await ffmpeg([...inputs, '-filter_complex', `${labels.join('')}concat=n=${labels.length}:v=0:a=1[out]`, '-map', '[out]', '-c:a', 'pcm_f32le', joined]);

  // 3. two-pass loudness normalisation
  log('  loudness (two passes)');
  const ln = `loudnorm=I=${TARGET.I}:TP=${TARGET.TP}:LRA=${TARGET.LRA}`;
  const m = parseLoudnormJson((await ffmpeg(['-i', joined, '-af', `${ln}:print_format=json`, '-f', 'null', '-'])).stderr);
  const pass2 = `${ln}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true:print_format=summary`;
  await ffmpeg(['-i', joined, '-af', `${pass2},aresample=${TAKE_RATE}`, '-ac', '1', '-ar', String(TAKE_RATE), '-c:a', 'pcm_s24le', F.voice]);

  // 4. timing
  log('  timing');
  let timing = proportionalTiming(script, durations, GAP, LEAD);
  if (whisperInstalled(ep.content)) {
    log('  refining word times with whisper');
    try {
      const words = await transcribeWords(ep.content, F.voice);
      if (words?.length) timing = refineWithWhisper(script, timing, words);
    } catch (e: any) {
      log(`  whisper failed (${e.message}); keeping proportional timing`);
    }
  }
  const valid = Timing.parse(timing);
  fs.writeFileSync(F.timing, JSON.stringify(valid, null, 2) + '\n');
  fs.writeFileSync(F.captions, toSrt(valid));

  // 5. final checks
  log('  final checks');
  const loud = await loudness(F.voice);
  const total = await duration(F.voice);
  const fin = finalChecks(ep, script, valid, loud, total);
  const checks: CheckResult[] = [...takeChecks.map(({ check, ok, issues }) => ({ check, ok, issues })), fin];
  const report: AudioReport = {
    createdAt: new Date().toISOString(),
    ok: checks.every((c) => c.ok),
    total: Math.round(total * 1000) / 1000,
    loudness: { I: r1(loud.I), TP: r1(loud.TP), LRA: r1(loud.LRA) },
    timingSource: valid.source,
    lines: valid.lines.map((l) => ({ id: l.id, duration: Math.round((l.end - l.start) * 1000) / 1000 })),
    checks,
  };
  fs.writeFileSync(F.report, JSON.stringify(report, null, 2) + '\n');
  fs.rmSync(F.work, { recursive: true, force: true });
  return report;
}

function finalChecks(ep: EpisodeDir, script: Script, timing: Timing, loud: Loudness, total: number): CheckResult {
  const c = new Collector('voice track');
  if (!(Math.abs(loud.I - TARGET.I) <= 1)) c.error('loudness', `Integrated loudness ${r1(loud.I)} LUFS, expected ${TARGET.I} ± 1`);
  if (!(loud.TP <= TARGET.TP + 0.05)) c.error('true-peak', `True peak ${r1(loud.TP)} dBTP, must be ≤ ${TARGET.TP}`);
  const max = ep.content.config.targets.maxDurationSec;
  if (total > max) c.error('duration', `Voice track is ${total.toFixed(1)} s, over the ${max} s limit: tighten pauses or the script`);
  if (Math.abs(total - timing.total) > 0.05) c.error('timing', `timing.json total ${timing.total} s differs from the audio (${total.toFixed(3)} s)`);
  const expected = script.lines.flatMap((l) => captionWords(l));
  const got = timing.lines.flatMap((l) => l.words.map((w) => w.text));
  if (expected.join(' ') !== got.join(' ')) c.error('captions', `Caption words (${got.length}) do not match the script's display words (${expected.length})`);
  return c.result();
}

/**
 * Keep line boundaries (exact, from durations); move word times to whisper's where words align.
 * Display words that differ from the spoken text in count keep proportional times.
 */
export function refineWithWhisper(script: Script, base: Timing, words: WWord[]): Timing {
  let refined = 0;
  const lines = base.lines.map((bl) => {
    const sl = script.lines.find((l) => l.id === bl.id)!;
    const spoken = sl.text.trim().split(/\s+/);
    const display = captionWords(sl);
    if (spoken.length !== display.length) return bl;
    const inLine = words.filter((w) => w.end > bl.start - 0.05 && w.start < bl.end + 0.05);
    // normalise each spoken word separately so indices stay 1:1 with display words
    const refTokens: { word: number; tok: string }[] = [];
    spoken.forEach((w, i) => normalizeWords(w).forEach((tok) => refTokens.push({ word: i, tok })));
    const hypTokens: { w: WWord; tok: string }[] = [];
    inLine.forEach((w) => normalizeWords(w.text).forEach((tok) => hypTokens.push({ w, tok })));
    if (!hypTokens.length) return bl;
    const { wer, map } = align(refTokens.map((t) => t.tok), hypTokens.map((t) => t.tok));
    if (wer > 0.5) return bl;
    const times: ({ start: number; end: number } | undefined)[] = display.map(() => undefined);
    refTokens.forEach((t, ti) => {
      const h = map[ti];
      if (h < 0) return;
      const w = hypTokens[h].w;
      const cur = times[t.word];
      times[t.word] = cur ? { start: Math.min(cur.start, w.start), end: Math.max(cur.end, w.end) } : { start: w.start, end: w.end };
    });
    if (!times.some(Boolean)) return bl;
    refined++;
    // fill gaps from the proportional times, then clamp and keep monotonic
    const out = bl.words.map((pw, i) => ({ text: pw.text, start: times[i]?.start ?? pw.start, end: times[i]?.end ?? pw.end }));
    let prev = bl.start;
    for (const w of out) {
      w.start = Math.min(Math.max(w.start, prev), bl.end - 0.02);
      prev = w.start + 0.02;
    }
    out[0].start = bl.start; // the line (and its first caption) starts when the line starts
    out.forEach((w, i) => {
      const nextStart = i + 1 < out.length ? out[i + 1].start : bl.end;
      w.end = nextStart; // a word stays highlighted until the next one starts (whisper word ends are unreliable)
      w.start = round(w.start);
      w.end = round(w.end);
    });
    return { ...bl, words: out };
  });
  return refined ? { ...base, source: 'whisper', lines } : base;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

function srtTime(s: number) {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

/** Captions of about three words, never crossing a line, from the display text. */
export function toSrt(t: Timing, per = 3): string {
  const cues: string[] = [];
  for (const l of t.lines) {
    const n = l.words.length;
    const groups = Math.max(1, Math.round(n / per));
    for (let g = 0; g < groups; g++) {
      const ws = l.words.slice(Math.round((g * n) / groups), Math.round(((g + 1) * n) / groups));
      if (!ws.length) continue;
      const end = g === groups - 1 ? l.end : ws[ws.length - 1].end;
      cues.push(`${cues.length + 1}\n${srtTime(ws[0].start)} --> ${srtTime(end)}\n${ws.map((w) => w.text).join(' ')}\n`);
    }
  }
  return cues.join('\n');
}
