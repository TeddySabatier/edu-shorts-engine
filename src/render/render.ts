// Render an episode with Remotion, then check the result:
//  layout probe (overlaps, safe zone, overflow, font size, word count), duration, black/frozen frames,
//  audio, caption reading speed; contact sheet of scene midpoints; render/report.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Collector, type Issue } from '../core/issues.ts';
import type { EpisodeDir } from '../core/content.ts';
import { checkScenes } from './checkScenes.ts';
import { analyzeProbes, parseProbe } from './probe.ts';
import { captionChunks, sampleFrames, sceneRanges, FPS } from './timeline.ts';
import type { EpisodeProps } from './remotion/theme.tsx';
import type { ProbeFrame } from './remotion/Episode.tsx';

export const ENGINE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ENTRY = path.join(ENGINE_ROOT, 'src', 'render', 'remotion', 'index.ts');
const MAX_CAPTION_WPS = 4;
const log = (m: string) => console.error(`[render] ${m}`);

export interface RenderReport {
  ok: boolean;
  needsReview: boolean;
  issues: Issue[];
  scenes: { id: string; component: string; start: number; end: number }[];
  contactSheet?: string;
  video?: string;
  renderSeconds?: number;
  browser?: string;
  stillOnly?: boolean;
  createdAt: string;
}

// ---------------- props ----------------
export function buildProps(ep: EpisodeDir): EpisodeProps {
  const scenes = ep.scenes();
  const script = ep.script();
  const timing = ep.timing();
  if (!scenes) throw new Error('scenes.yaml missing');
  if (!script) throw new Error('script.yaml missing');
  if (!timing) throw new Error('audio/timing.json missing: record and process the audio first');
  const canon = ep.subject().canon();
  return {
    brand: ep.content.brand(),
    script,
    scenes,
    timing,
    episode: ep.episode(),
    sources: (canon?.sources ?? []).map((s) => ({ key: s.key, title: s.title, authors: s.authors, year: s.year })),
  };
}

// ---------------- bundle (cached by source hash) ----------------
function hashSources(): string {
  const h = crypto.createHash('sha256');
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, n.name);
      if (n.isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(n.name)) files.push(p);
    }
  };
  walk(path.join(ENGINE_ROOT, 'src', 'render'));
  files.push(path.join(ENGINE_ROOT, 'src', 'core', 'schemas.ts'));
  for (const f of files.sort()) h.update(f).update(fs.readFileSync(f));
  try {
    h.update(fs.readFileSync(path.join(ENGINE_ROOT, 'node_modules', 'remotion', 'package.json')));
  } catch {}
  return h.digest('hex').slice(0, 16);
}

export async function getBundle(): Promise<string> {
  const dir = path.join(os.tmpdir(), 'shorts-remotion-bundle', hashSources());
  if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
  const { bundle } = await import('@remotion/bundler');
  log('bundling the Remotion project (cached afterwards)…');
  const t = Date.now();
  const out = await bundle({ entryPoint: ENTRY, outDir: dir, rootDir: ENGINE_ROOT, publicDir: null, enableCaching: true });
  log(`bundled in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  return out;
}

// ---------------- browser ----------------
const INSTALLED = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

export async function resolveBrowser(configured?: string): Promise<{ browserExecutable: string | null; chromeMode: 'headless-shell' | 'chrome-for-testing'; label: string }> {
  if (configured) return { browserExecutable: configured, chromeMode: 'chrome-for-testing', label: `configured ${configured}` };
  const { ensureBrowser } = await import('@remotion/renderer');
  try {
    const r: any = await ensureBrowser({ logLevel: 'error' } as any);
    return { browserExecutable: null, chromeMode: 'headless-shell', label: `Remotion headless shell${r?.path ? ` (${r.path})` : ''}` };
  } catch (e: any) {
    const hit = INSTALLED.find((p) => fs.existsSync(p));
    if (!hit) throw new Error(`Could not download Chrome Headless Shell (${e.message}) and no installed Chrome/Edge found. Set render.browserExecutable in shorts.config.yaml.`);
    log(`Chrome Headless Shell download failed (${String(e.message).split('\n')[0]}); using installed browser ${hit}`);
    return { browserExecutable: hit, chromeMode: 'chrome-for-testing', label: `installed ${hit}` };
  }
}

// ---------------- ffmpeg helpers ----------------
const ff = (args: string[]) => spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const probeJson = (file: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { encoding: 'utf8' }));

function postChecks(video: string, props: EpisodeProps, c: Collector) {
  const info = probeJson(video);
  const dur = Number(info.format?.duration);
  if (!(Math.abs(dur - props.timing.total) <= 0.1)) c.error('duration', `Video is ${dur.toFixed(2)}s, timing says ${props.timing.total.toFixed(2)}s`);
  const audio = (info.streams ?? []).find((s: any) => s.codec_type === 'audio');
  if (!audio) c.error('audio', 'Video has no audio track');
  else {
    const v = ff(['-i', video, '-vn', '-af', 'volumedetect', '-f', 'null', '-']);
    const max = Number(/max_volume:\s*(-?[\d.]+)/.exec(v.stderr)?.[1] ?? -91);
    if (max < -40) c.error('audio', `Audio track is silent (max ${max} dB)`);
  }
  const vf = ff(['-i', video, '-an', '-vf', 'blackdetect=d=0.5:pic_th=0.995:pix_th=0.06,freezedetect=n=-60dB:d=2.5', '-f', 'null', '-']);
  for (const m of vf.stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)) c.review('black', `Black frames from ${m[1]}s to ${m[2]}s`);
  for (const m of vf.stderr.matchAll(/freeze_start:\s*([\d.]+)[\s\S]*?freeze_duration:\s*([\d.]+)/g)) c.review('frozen', `Picture frozen for ${Number(m[2]).toFixed(1)}s from ${m[1]}s`);
}

function captionChecks(props: EpisodeProps, c: Collector) {
  for (const ch of captionChunks(props.timing)) {
    const d = ch.end - ch.start;
    const wps = ch.words.length / Math.max(0.01, d);
    if (wps > MAX_CAPTION_WPS) c.warn('caption-speed', `"${ch.words.map((w) => w.text).join(' ')}" shown ${d.toFixed(2)}s (${wps.toFixed(1)} words/s > ${MAX_CAPTION_WPS})`, ch.line);
  }
  const timed = new Set(props.timing.lines.map((l) => l.id));
  for (const l of props.script.lines) if (!timed.has(l.id)) c.error('timing', `Line ${l.id} has no timing: re-run the audio step`, l.id);
}

// ---------------- attempts ----------------
function archivePrevious(renderDir: string) {
  const rep = path.join(renderDir, 'report.json');
  if (!fs.existsSync(rep)) return;
  let prev: RenderReport | undefined;
  try {
    prev = JSON.parse(fs.readFileSync(rep, 'utf8'));
  } catch {}
  if (prev && prev.ok) return;
  const dest = path.join(renderDir, 'attempts', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dest, { recursive: true });
  for (const f of ['video.mp4', 'report.json', 'contact-sheet.png']) {
    const p = path.join(renderDir, f);
    if (fs.existsSync(p)) fs.renameSync(p, path.join(dest, f));
  }
  log(`previous failed attempt kept in ${path.relative(renderDir, dest)}`);
}

// ---------------- main ----------------
export async function renderEpisode(ep: EpisodeDir, opts: { stillOnly?: boolean; onProgress?: (p: number) => void } = {}): Promise<RenderReport> {
  const t0 = Date.now();
  const c = new Collector('render');
  const renderDir = ep.f('render');
  fs.mkdirSync(renderDir, { recursive: true });
  const finish = (r: Omit<RenderReport, 'ok' | 'needsReview' | 'issues' | 'createdAt'>): RenderReport => {
    const report: RenderReport = {
      ok: !c.issues.some((i) => i.level === 'error'),
      needsReview: c.issues.some((i) => i.level === 'review'),
      issues: c.issues,
      ...r,
      renderSeconds: Math.round((Date.now() - t0) / 100) / 10,
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(renderDir, 'report.json'), JSON.stringify(report, null, 2));
    return report;
  };

  archivePrevious(renderDir);
  const sc = checkScenes(ep);
  c.issues.push(...sc.issues);
  if (!sc.ok) return finish({ scenes: [] });
  const props = c.guard(() => buildProps(ep));
  if (!props) return finish({ scenes: [] });
  const ranges = sceneRanges(props.scenes, props.timing);
  const scenesOut = ranges.map((r) => ({ id: r.id, component: r.component, start: +(r.from / FPS).toFixed(3), end: +(r.to / FPS).toFixed(3) }));
  captionChecks(props, c);
  const voice = ep.f('audio', 'voice.wav');
  if (!opts.stillOnly && !fs.existsSync(voice)) {
    c.error('audio', 'audio/voice.wav missing');
    return finish({ scenes: scenesOut });
  }

  const R = await import('@remotion/renderer');
  const serveUrl = await getBundle();
  const browser = await resolveBrowser(ep.content.config.render.browserExecutable);
  log(`browser: ${browser.label}`);
  const instance = await R.openBrowser('chrome', { browserExecutable: browser.browserExecutable, chromeMode: browser.chromeMode, logLevel: 'error' });
  const probes: ProbeFrame[] = [];
  const onBrowserLog = (l: { text: string }) => {
    const p = parseProbe(l.text);
    if (p) probes.push(p);
  };
  const common = { serveUrl, inputProps: props, puppeteerInstance: instance, browserExecutable: browser.browserExecutable, chromeMode: browser.chromeMode, logLevel: 'error' as const };
  try {
    const composition = await R.selectComposition({ ...common, id: 'Episode' });
    const stillsDir = path.join(renderDir, 'stills');
    fs.rmSync(stillsDir, { recursive: true, force: true });
    fs.mkdirSync(stillsDir, { recursive: true });
    const samples = sampleFrames(ranges, props.brand.motion.enterFrames, props.brand.motion.stagger);
    const still = (frame: number, output: string) => R.renderStill({ ...common, composition, frame, output, imageFormat: 'png', onBrowserLog, overwrite: true });

    let video: string | undefined;
    if (opts.stillOnly) {
      for (const s of samples) await still(s.frame, path.join(stillsDir, `f${String(s.frame).padStart(5, '0')}.png`));
    } else {
      const silent = path.join(renderDir, 'video.silent.mp4');
      let last = -1;
      await R.renderMedia({
        ...common,
        composition,
        codec: 'h264',
        crf: 18,
        muted: true,
        outputLocation: silent,
        overwrite: true,
        concurrency: ep.content.config.render.concurrency ?? null,
        onBrowserLog,
        onProgress: ({ progress }) => {
          const pct = Math.floor(progress * 10);
          if (pct !== last) {
            last = pct;
            opts.onProgress?.(progress);
            log(`${pct * 10}%`);
          }
        },
      });
      video = ep.videoFile();
      const mux = ff(['-y', '-i', silent, '-i', voice, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-af', 'apad', '-t', String(props.timing.total), '-movflags', '+faststart', video]);
      if (mux.status !== 0) throw new Error(`ffmpeg mux failed: ${mux.stderr.slice(-800)}`);
      fs.rmSync(silent, { force: true });
      postChecks(video, props, c);
    }

    // contact sheet: one still per scene midpoint
    const mids = ranges.map((r) => Math.floor((r.from + r.to) / 2));
    for (let i = 0; i < mids.length; i++) await still(mids[i], path.join(stillsDir, `mid${String(i).padStart(3, '0')}.png`));
    const cols = Math.min(4, mids.length);
    const rows = Math.ceil(mids.length / cols);
    const sheet = path.join(renderDir, 'contact-sheet.png');
    const bg = props.brand.colors.surface.replace('#', '0x');
    const t = ff(['-y', '-start_number', '0', '-i', path.join(stillsDir, 'mid%03d.png'), '-vf', `scale=360:640,tile=${cols}x${rows}:padding=12:margin=12:color=${bg}`, '-frames:v', '1', '-update', '1', sheet]);
    if (t.status !== 0) c.warn('contact-sheet', `Could not build the contact sheet: ${t.stderr.slice(-300)}`);

    if (!probes.length) c.error('layout-probe', 'The layout probe reported nothing: layout was not checked');
    analyzeProbes(probes, c);
    return finish({ scenes: scenesOut, contactSheet: fs.existsSync(sheet) ? sheet : undefined, video, browser: browser.label, stillOnly: !!opts.stillOnly });
  } finally {
    await instance.close({ silent: true }).catch(() => {});
  }
}
