// Optional speech recognition with whisper.cpp (via @remotion/install-whisper-cpp).
// Everything in the audio module works without it: timing falls back to proportional, and the
// misread check is skipped. Installed per content repo in <content>/.cache/whisper.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Content } from '../core/content.ts';
import { ffmpeg } from './ffmpeg.ts';

export const WHISPER_VERSION = '1.7.6';
export const WHISPER_MODEL = 'base.en' as const;

const dirOf = (c: Content) => c.p('.cache', 'whisper');
const markerOf = (c: Content) => path.join(dirOf(c), 'installed.json');

interface Installed {
  version: string;
  model: typeof WHISPER_MODEL;
  whisperPath: string;
  modelFolder: string;
}

async function lib() {
  try {
    return await import('@remotion/install-whisper-cpp');
  } catch {
    return undefined;
  }
}

/** The installed whisper, or undefined (never throws). Set SHORTS_NO_WHISPER=1 to ignore it. */
export function whisperInstalled(c: Content): Installed | undefined {
  if (process.env.SHORTS_NO_WHISPER) return undefined;
  try {
    const m = JSON.parse(fs.readFileSync(markerOf(c), 'utf8')) as Installed;
    return findExe(m.whisperPath) && fs.existsSync(path.join(m.modelFolder, `ggml-${m.model}.bin`)) ? m : undefined;
  } catch {
    return undefined;
  }
}

const TLS_HINT =
  'The download was blocked or failed. On a network with TLS inspection (corporate proxy/antivirus), Node may refuse the certificate:\n' +
  '  - retry with NODE_EXTRA_CA_CERTS=<path to your proxy root CA .pem> shorts audio setup-whisper, or\n' +
  '  - download manually: https://github.com/ggml-org/whisper.cpp/releases (whisper-bin-x64.zip, unzip into <content>/.cache/whisper/whisper.cpp)\n' +
  '    and https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin (into <content>/.cache/whisper/models), then run this command again.\n' +
  'Whisper is optional: without it timing is proportional and the misread check is skipped.';

export async function setupWhisper(c: Content, log = console.log): Promise<Installed> {
  const L = await lib();
  if (!L) throw new Error('@remotion/install-whisper-cpp is not installed in the engine (npm install @remotion/install-whisper-cpp@4.0.550).');
  const dir = dirOf(c);
  const whisperDir = path.join(dir, 'whisper.cpp');
  const modelFolder = path.join(dir, 'models');
  fs.mkdirSync(modelFolder, { recursive: true });
  try {
    log(`Installing whisper.cpp ${WHISPER_VERSION} into ${whisperDir} …`);
    if (!findExe(whisperDir)) {
      if (fs.existsSync(whisperDir)) fs.rmSync(whisperDir, { recursive: true, force: true }); // half-finished earlier attempt
      await L.installWhisperCpp({ version: WHISPER_VERSION, to: whisperDir, printOutput: true });
    }
    if (!findExe(whisperDir)) throw new Error(`whisper.cpp was downloaded but no whisper-cli/main binary was found in ${whisperDir}`);
    log(`Downloading model ${WHISPER_MODEL} into ${modelFolder} …`);
    let lastPct = -10;
    await L.downloadWhisperModel({
      model: WHISPER_MODEL,
      folder: modelFolder,
      printOutput: false,
      onProgress: (done: number, total: number) => {
        const pct = Math.floor((done / total) * 100);
        if (pct >= lastPct + 10) log(`  ${(lastPct = pct)} %`);
      },
    });
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    const tls = /certificate|self[- ]signed|UNABLE_TO|ECONNRESET|fetch failed|ENOTFOUND|ETIMEDOUT|Invoke-WebRequest|SSL|TLS/i.test(msg + (e?.cause?.message ?? ''));
    throw new Error(`Whisper setup failed: ${msg}\n\n${tls ? TLS_HINT : 'Whisper is optional; everything works without it (proportional timing).'}`);
  }
  const inst: Installed = { version: WHISPER_VERSION, model: WHISPER_MODEL, whisperPath: whisperDir, modelFolder };
  fs.writeFileSync(markerOf(c), JSON.stringify(inst, null, 2));
  return inst;
}

export interface WWord {
  text: string;
  start: number;
  end: number;
}

/** whisper.cpp's command-line binary inside the install folder (layout differs between releases/platforms). */
function findExe(root: string): string | undefined {
  const names = process.platform === 'win32' ? ['whisper-cli.exe', 'main.exe'] : ['whisper-cli', 'main'];
  for (const name of names) {
    const stack = [root];
    while (stack.length) {
      const d = stack.pop()!;
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(d, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (e.isFile() && e.name === name) return path.join(d, e.name);
        if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'models') stack.push(path.join(d, e.name));
      }
    }
  }
  return undefined;
}

/**
 * Word-level transcription (seconds). Returns undefined when whisper is not installed.
 * We call the whisper.cpp binary ourselves: the library's transcribe() expects a different folder layout
 * than the Windows release zip it installs, and writes temp files into the current folder.
 */
export async function transcribeWords(c: Content, file: string): Promise<WWord[] | undefined> {
  const inst = whisperInstalled(c);
  const exe = inst && findExe(inst.whisperPath);
  if (!inst || !exe) return undefined;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shorts-whisper-'));
  const wav16 = path.join(tmp, 'in.wav');
  try {
    await ffmpeg(['-i', file, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav16]);
    const model = path.join(inst.modelFolder, `ggml-${inst.model}.bin`);
    await new Promise<void>((resolve, reject) => {
      const p = spawn(exe, ['-m', model, '-f', wav16, '-l', 'en', '-oj', '-ojf', '-ml', '1', '-sow', '-np', '-dtw', inst.model, '-of', path.join(tmp, 'out')], { cwd: path.dirname(exe), windowsHide: true });
      let err = '';
      p.stderr.on('data', (d: Buffer) => (err += d.toString()));
      p.stdout.resume();
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`whisper exited with ${code}: ${err.split('\n').slice(-4).join(' ')}`))));
    });
    type Seg = { text: string; offsets: { from: number; to: number }; tokens?: { text: string; t_dtw?: number }[] };
    const json = JSON.parse(fs.readFileSync(path.join(tmp, 'out.json'), 'utf8')) as { transcription: Seg[] };
    const segs = json.transcription.filter((x) => x.text.trim() && !/^[\[(].*[\])]$/.test(x.text.trim()));
    // Word onsets from DTW token alignment when available (more precise than segment offsets).
    const onset = (x: Seg) => {
      const t = x.tokens?.find((k) => !k.text.startsWith('[') && k.text.trim() && (k.t_dtw ?? -1) >= 0);
      return t ? t.t_dtw! / 100 : x.offsets.from / 1000;
    };
    const starts = segs.map(onset);
    return segs.map((x, i) => {
      const start = starts[i];
      const next = i + 1 < segs.length ? starts[i + 1] : x.offsets.to / 1000;
      return { text: x.text.trim(), start, end: Math.max(start + 0.02, Math.min(next, start + 1.5)) };
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------- text comparison ----------
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
export function numberToWords(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + numberToWords(n % 100) : '');
  for (const [v, name] of [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']] as const)
    if (n >= v) return numberToWords(Math.floor(n / v)) + ' ' + name + (n % v ? ' ' + numberToWords(n % v) : '');
  return String(n);
}

/** Lower case, no punctuation, digits spelled out, "10K" -> "ten k", "cache-aside" -> "cache aside". */
export function normalizeWords(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/%/g, ' percent ')
    .replace(/&/g, ' and ')
    .replace(/(\d+)(?:\.(\d+))?/g, (_, a: string, b?: string) => ` ${numberToWords(Number(a))}${b ? ' point ' + [...b].map((d) => ONES[+d]).join(' ') : ''} `)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Word error rate of hyp against ref, plus a word alignment (ref index -> hyp index or -1). */
export function align(ref: string[], hyp: string[]): { wer: number; map: number[] } {
  const R = ref.length;
  const H = hyp.length;
  const d = Array.from({ length: R + 1 }, (_, i) => Array.from({ length: H + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= R; i++)
    for (let j = 1; j <= H; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
  const map = new Array<number>(R).fill(-1);
  let i = R;
  let j = H;
  while (i > 0 && j > 0) {
    if (d[i][j] === d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)) {
      map[i - 1] = j - 1; // match or substitution: keep the time anyway
      i--;
      j--;
    } else if (d[i][j] === d[i - 1][j] + 1) i--;
    else j--;
  }
  return { wer: R ? d[R][H] / R : H ? 1 : 0, map };
}

/**
 * Loose word key for the misread check. Audio cannot tell homophones apart ("cache"/"cash", "write"/"right"),
 * and small inflections ("fixes"/"fix") are not misreads, so compare a rough sound skeleton.
 */
export function stem(w: string): string {
  let k = w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w;
  k = k
    .replace(/^wr/, 'r')
    .replace(/^kn/, 'n')
    .replace(/gh/g, '')
    .replace(/ph/g, 'f')
    .replace(/(sh|ch|tch)/g, 'x')
    .replace(/[cqk]/g, 'k')
    .replace(/z/g, 's')
    .replace(/[aeiouy]+/g, 'a')
    .replace(/(.)\1+/g, '$1');
  return k.length > 1 ? k.replace(/a$/, '') : k;
}
