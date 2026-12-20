// Thin wrappers around ffmpeg/ffprobe (must be on PATH) and the analysis we do on decoded samples.
import { spawn } from 'node:child_process';

export interface RunResult {
  stdout: Buffer;
  stderr: string;
}

export function run(bin: 'ffmpeg' | 'ffprobe', args: string[]): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    const out: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', (e: any) =>
      reject(e?.code === 'ENOENT' ? new Error(`${bin} not found on PATH. Install ffmpeg (https://ffmpeg.org) and retry.`) : e),
    );
    p.on('close', (code) => {
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr: err });
      else reject(new Error(`${bin} ${args.join(' ')} failed (exit ${code}):\n${err.split('\n').slice(-8).join('\n')}`));
    });
  });
}

export const ffmpeg = (args: string[]) => run('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args]);

export async function duration(file: string): Promise<number> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  const d = Number(stdout.toString().trim());
  if (!Number.isFinite(d)) throw new Error(`Could not read the duration of ${file}`);
  return d;
}

/** Decode to mono float samples. */
export async function decode(file: string, rate = 48000): Promise<Float32Array> {
  const { stdout } = await run('ffmpeg', ['-hide_banner', '-nostats', '-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-']);
  const buf = Buffer.from(stdout); // own, aligned copy
  return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
}

export interface Loudness {
  I: number; // integrated loudness, LUFS
  TP: number; // true peak, dBFS
  LRA: number;
}
export async function loudness(file: string, filter?: string): Promise<Loudness> {
  const { stderr } = await ffmpeg(['-i', file, '-af', `${filter ? filter + ',' : ''}ebur128=peak=true:framelog=quiet`, '-f', 'null', '-']);
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  const num = (re: RegExp) => {
    const m = summary.match(re);
    return m ? Number(m[1]) : NaN;
  };
  return { I: num(/I:\s+(-?[\d.]+|-inf)\s+LUFS/), TP: num(/Peak:\s+(-?[\d.]+|-inf)\s+dBFS/), LRA: num(/LRA:\s+(-?[\d.]+)\s+LU/) };
}

export const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
export const r1 = (n: number) => Math.round(n * 10) / 10;

export interface Analysis {
  duration: number;
  peakDb: number; // sample peak, dBFS
  clippedRuns: number; // runs of >= 3 consecutive samples at (near) full scale
  windowSec: number;
  envelope: number[]; // RMS dBFS per window
  noiseDb: number; // noise floor estimate (quiet windows outside speech)
  threshold: number; // speech / silence threshold used
  speech?: { start: number; end: number }; // first and last speech, seconds
  speechRmsDb: number; // RMS over speech windows only
}

/** Envelope-based analysis: works for any level, unlike a fixed silencedetect threshold. */
export function analyse(samples: Float32Array, rate = 48000, windowSec = 0.02): Analysis {
  const n = samples.length;
  let peak = 0;
  let clippedRuns = 0;
  let run = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    if (a >= 0.999) {
      run++;
      if (run === 3) clippedRuns++;
    } else run = 0;
  }
  const w = Math.max(1, Math.round(rate * windowSec));
  const env: number[] = [];
  for (let s = 0; s + w <= n; s += w) {
    let sum = 0;
    for (let i = s; i < s + w; i++) sum += samples[i] * samples[i];
    env.push(Math.max(-120, db(Math.sqrt(sum / w))));
  }
  const sorted = [...env].sort((a, b) => a - b);
  const pct = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : -120);
  const quiet = pct(0.1);
  const loud = pct(0.95);
  // Speech threshold: well above the room, well below the voice.
  const threshold = Math.max(quiet + 10, Math.min(loud - 30, quiet + 25), -70);
  const active = env.map((e) => e > threshold);
  // ignore isolated blips (clicks) shorter than 3 windows
  let first = -1;
  let last = -1;
  for (let i = 0; i < active.length; i++) {
    if (active[i] && active[i + 1] && active[i + 2]) {
      if (first < 0) first = i;
    }
    if (active[i] && active[i - 1] && active[i - 2]) last = i;
  }
  const speech = first >= 0 && last >= first ? { start: first * windowSec, end: (last + 1) * windowSec } : undefined;
  const speechWins = env.filter((e, i) => active[i] && speech && i >= first && i <= last);
  const pow = (arr: number[]) => (arr.length ? db(Math.sqrt(arr.reduce((s, e) => s + Math.pow(10, e / 10), 0) / arr.length)) : -120);
  // Noise: windows outside the speech span, else the quietest 10 %.
  const outside = speech ? env.filter((_, i) => i < first - 5 || i > last + 5) : [];
  const noiseDb = outside.length >= 10 ? pow(outside.sort((a, b) => a - b).slice(0, Math.ceil(outside.length * 0.8))) : quiet;
  return {
    duration: n / rate,
    peakDb: db(peak),
    clippedRuns,
    windowSec,
    envelope: env,
    noiseDb,
    threshold,
    speech,
    speechRmsDb: pow(speechWins),
  };
}
