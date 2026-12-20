// One take = one script line, recorded in the teleprompter. Checks run right after recording so a bad
// take is redone while you are still at the microphone.
import fs from 'node:fs';
import path from 'node:path';
import type { EpisodeDir } from '../core/content.ts';
import { Collector, type CheckResult } from '../core/issues.ts';
import { wpm } from '../core/timing.ts';
import { analyse, decode, ffmpeg, loudness, r1, type Analysis, type Loudness } from './ffmpeg.ts';
import { align, normalizeWords, stem, transcribeWords, whisperInstalled } from './whisper.ts';

export const TAKE_RATE = 48000;

/** Thresholds, in one place so they are easy to tune. */
export const LIMITS = {
  clipPeakDb: -1, // sample peak at or above -> error
  quietErrorLufs: -40,
  quietWarnLufs: -30,
  noiseWarnDb: -50, // room noise above -> warn
  snrWarnDb: 30,
  snrErrorDb: 18,
  minSpeechSec: 0.4,
  wpmMin: 110,
  wpmMax: 200,
  werError: 0.15,
};

export interface TakeMeasure {
  duration: number;
  speechStart?: number;
  speechEnd?: number;
  speechSec: number;
  peakDb: number;
  loudnessLufs: number;
  speechRmsDb: number;
  noiseDb: number;
  wpm?: number;
  transcript?: string;
  wer?: number;
}

export interface TakeCheck extends CheckResult {
  line: string;
  measure?: TakeMeasure;
}

export function lineOf(ep: EpisodeDir, lineId: string) {
  const script = ep.script();
  if (!script) throw new Error(`${ep.ref} has no script.yaml`);
  const line = script.lines.find((l) => l.id === lineId);
  if (!line) throw new Error(`${lineId} is not a line of ${ep.ref}/script.yaml (lines: ${script.lines.map((l) => l.id).join(', ')})`);
  return line;
}

export async function measureTake(file: string): Promise<{ a: Analysis; loud: Loudness }> {
  const [samples, loud] = await Promise.all([decode(file, TAKE_RATE), loudness(file)]);
  return { a: analyse(samples, TAKE_RATE), loud };
}

export async function checkTake(ep: EpisodeDir, lineId: string, opts: { whisper?: boolean } = {}): Promise<TakeCheck> {
  const c = new Collector(`take ${lineId}`);
  const line = c.guard(() => lineOf(ep, lineId));
  const file = ep.takeFile(lineId);
  const done = (measure?: TakeMeasure): TakeCheck => ({ ...c.result(), line: lineId, measure });
  if (!line) return done();
  if (!fs.existsSync(file)) {
    c.error('missing', `No take recorded for ${lineId} yet`, lineId);
    return done();
  }
  let m: { a: Analysis; loud: Loudness };
  try {
    m = await measureTake(file);
  } catch (e: any) {
    c.error('unreadable', `Could not read the take: ${e.message}`, lineId);
    return done();
  }
  const { a, loud } = m;
  const speechSec = a.speech ? a.speech.end - a.speech.start : 0;
  const measure: TakeMeasure = {
    duration: Math.round(a.duration * 100) / 100,
    speechStart: a.speech?.start,
    speechEnd: a.speech?.end,
    speechSec: Math.round(speechSec * 100) / 100,
    peakDb: r1(Math.max(-120, a.peakDb)),
    loudnessLufs: r1(loud.I),
    speechRmsDb: r1(a.speechRmsDb),
    noiseDb: r1(a.noiseDb),
  };

  if (a.duration < 0.3 || !a.speech || a.peakDb < -60) {
    c.error('empty', 'No speech found in this take (silent or empty file). Check the microphone is selected and unmuted, then retake.', lineId);
    return done(measure);
  }
  if (speechSec < LIMITS.minSpeechSec) {
    c.error('too-short', `Only ${speechSec.toFixed(2)} s of speech: the take was probably cut off. Retake the whole line.`, lineId);
    return done(measure);
  }

  // level
  if (a.peakDb >= LIMITS.clipPeakDb || a.clippedRuns > 0)
    c.error(
      'clipping',
      `Peaks hit ${a.peakDb.toFixed(1)} dBFS${a.clippedRuns ? ` (${a.clippedRuns} clipped spot${a.clippedRuns > 1 ? 's' : ''})` : ''}: the recording is distorted. Lower the input gain (about 6 dB) or move back a little, then retake.`,
      lineId,
    );
  if (!(loud.I > LIMITS.quietErrorLufs))
    c.error('too-quiet', `Very quiet (${r1(loud.I)} LUFS): raising it would also raise the noise. Move closer to the microphone or raise the input gain, then retake.`, lineId);
  else if (loud.I < LIMITS.quietWarnLufs)
    c.warn('quiet', `Quiet (${r1(loud.I)} LUFS, aim for -26 to -18). Move closer or raise the gain a little next time.`, lineId);

  // noise
  const snr = a.speechRmsDb - a.noiseDb;
  if (snr < LIMITS.snrErrorDb)
    c.error('noisy', `Your voice is only ${r1(snr)} dB above the background noise. Find a quieter room (turn off fans), move closer to the microphone, then retake.`, lineId);
  else if (a.noiseDb > LIMITS.noiseWarnDb || snr < LIMITS.snrWarnDb)
    c.warn('noise', `Background noise is high (${r1(a.noiseDb)} dBFS, voice ${r1(snr)} dB above it). It will be reduced, but a quieter room or closer mic sounds better.`, lineId);

  // edges: a take should start and end in silence
  if (a.speech.start < 0.04) c.warn('cut-start', 'Speech starts right at the beginning: the first syllable may be cut. Wait half a second before speaking.', lineId);
  if (a.duration - a.speech.end < 0.04) c.warn('cut-end', 'Speech runs to the very end: the last word may be cut. Pause half a second before stopping.', lineId);

  // pace
  const pace = wpm(line.text, speechSec);
  measure.wpm = Math.round(pace);
  if (pace < LIMITS.wpmMin) c.warn('slow', `Pace ${Math.round(pace)} words/min (aim ${LIMITS.wpmMin}–${LIMITS.wpmMax}): a bit slow for a Short; speak more briskly or shorten pauses.`, lineId);
  if (pace > LIMITS.wpmMax) c.warn('fast', `Pace ${Math.round(pace)} words/min (aim ${LIMITS.wpmMin}–${LIMITS.wpmMax}): hard to follow; slow down slightly.`, lineId);

  // what was said (whisper, optional)
  if (opts.whisper !== false && whisperInstalled(ep.content)) {
    try {
      const words = await transcribeWords(ep.content, file);
      if (words) {
        const ref = normalizeWords(line.text).map(stem);
        const hyp = normalizeWords(words.map((w) => w.text).join(' ')).map(stem);
        const { wer } = align(ref, hyp);
        measure.transcript = words.map((w) => w.text).join(' ');
        measure.wer = Math.round(wer * 100) / 100;
        const wrong = Math.round(wer * ref.length);
        if (wer > LIMITS.werError && wrong >= 2)
          c.error('misread', `Possible misread, retake: heard "${measure.transcript}" (${Math.round(wer * 100)} % of words differ from the script).`, lineId);
        else if (wrong >= 1 && wer > LIMITS.werError / 2)
          c.warn('wording', `Check the wording: heard "${measure.transcript}" (speech recognition can also mishear).`, lineId);
      }
    } catch (e: any) {
      c.warn('whisper', `Could not transcribe to check the wording: ${e.message}`, lineId);
    }
  }
  return done(measure);
}

/** Convert any upload (browser webm/opus, mp3, m4a, wav…) to the take format: 48 kHz mono WAV. */
export async function normalizeTake(ep: EpisodeDir, input: string, lineId: string): Promise<string> {
  lineOf(ep, lineId);
  if (!fs.existsSync(input)) throw new Error(`File not found: ${input}`);
  const out = ep.takeFile(lineId);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = out + '.tmp.wav';
  try {
    await ffmpeg(['-i', input, '-vn', '-ac', '1', '-ar', String(TAKE_RATE), '-c:a', 'pcm_s24le', tmp]);
    fs.renameSync(tmp, out);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return out;
}
