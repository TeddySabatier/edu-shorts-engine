// Local web app: one process serving a JSON API over the content repo + the React client (Vite middleware).
// Bound to 127.0.0.1 only. Long-running module commands (render, audio, upload…) are run by spawning
// the CLI with cwd = content root, and their output is streamed to the browser as plain chunked text.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { Content, EpisodeDir } from '../core/content.ts';
import { STAGES, board, episodeStatus, subjectStatus } from '../core/status.ts';
import { EPISODE_GATES, SUBJECT_GATES, GateBlocked, approve, revoke } from '../core/gates.ts';
import * as K from '../core/checks.ts';
import type { CheckResult } from '../core/issues.ts';
import { addFeedback, addLesson } from '../core/lessons.ts';

const ENGINE_ROOT = path.resolve(import.meta.dirname, '..', '..');
const CLI = path.join(ENGINE_ROOT, 'bin', 'shorts.mjs');
const CLIENT_DIR = path.join(import.meta.dirname, 'client');
export const EXIT_MARK = '\u0000EXIT ';

export interface ServerOptions {
  port?: number;
  host?: string;
  contentRoot?: string;
}

// ---------- helpers ----------
const safeName = (s: string) => /^[A-Za-z0-9._-]+$/.test(s) && !s.startsWith('.');

function tryRead<T>(fn: () => T): { value?: T; error?: string } {
  try {
    return { value: fn() };
  } catch (e: any) {
    return { error: String(e?.message ?? e) };
  }
}

function readJsonFile(file: string): unknown {
  if (!fs.existsSync(file)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e: any) {
    return { parseError: String(e?.message ?? e) };
  }
}

/** Extract a JSON object from CLI stdout that may have other lines around it. */
export function extractJson(out: string): any {
  const t = out.trim();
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

const mtime = (f: string) => (fs.existsSync(f) ? Math.round(fs.statSync(f).mtimeMs) : 0);

class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

// ---------- server ----------
export async function startServer(opts: ServerOptions = {}) {
  const port = opts.port ?? 4321;
  const host = opts.host ?? '127.0.0.1';
  const contentRoot = path.resolve(opts.contentRoot ?? new Content().root);
  const content = () => new Content(contentRoot); // re-read config each request: cheap and never stale

  function episodeOf(req: Request): EpisodeDir {
    const { subject, folder } = req.params as Record<string, string>;
    if (!safeName(subject) || !safeName(folder)) throw new HttpError(400, 'Bad episode reference');
    const c = content();
    if (!c.subjects().includes(subject)) throw new HttpError(404, `Unknown subject ${subject}`);
    if (!c.subject(subject).episodeIds().includes(folder)) throw new HttpError(404, `Unknown episode ${subject}/${folder}`);
    return new EpisodeDir(c, subject, folder);
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  // Reject cross-site requests (a page on another origin poking a localhost server).
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (req.method !== 'GET' && origin && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin)) return res.status(403).json({ error: 'Cross-origin request refused' });
    next();
  });

  // ----- board -----
  app.get('/api/board', (_req, res) => {
    const c = content();
    res.json({
      root: c.root,
      channel: c.config.channel.name,
      stages: STAGES,
      subjectGates: SUBJECT_GATES.map((g) => ({ name: g.name, label: g.label, files: g.files })),
      episodeGates: EPISODE_GATES.map((g) => ({ name: g.name, label: g.label, files: g.files })),
      subjects: board(c),
    });
  });

  app.get('/api/subjects/:subject', (req, res) => {
    const c = content();
    const s = req.params.subject;
    if (!safeName(s) || !c.subjects().includes(s)) throw new HttpError(404, `Unknown subject ${s}`);
    const sd = c.subject(s);
    res.json({ status: subjectStatus(sd), checks: [K.checkCharter(sd), K.checkCanon(sd), K.checkMap(sd)] });
  });

  // ----- episode -----
  app.get('/api/episodes/:subject/:folder', (req, res) => {
    const ep = episodeOf(req);
    const c = ep.content;
    const episode = tryRead(() => ep.episode());
    const facts = tryRead(() => ep.facts());
    const script = tryRead(() => ep.script());
    const scenes = tryRead(() => ep.scenes());
    const quiz = tryRead(() => ep.quiz());
    const metadata = tryRead(() => ep.metadata());
    const statuses = facts.value ? tryRead(() => K.factStatuses(ep, facts.value!.facts)) : { value: undefined };
    const checks: Record<string, CheckResult> = {
      facts: K.checkFacts(ep),
      script: K.checkScript(ep),
      quiz: K.checkQuiz(ep),
      metadata: K.checkMetadata(ep),
    };
    const takes = Object.fromEntries(
      (script.value?.lines ?? []).map((l) => {
        const wav = ep.takeFile(l.id);
        const json = ep.f('audio', 'takes', `${l.id}.json`);
        return [l.id, { exists: fs.existsSync(wav), mtime: mtime(wav), check: readJsonFile(json) }];
      }),
    );
    const media = {
      video: mtime(ep.videoFile()),
      contactSheet: mtime(ep.f('render', 'contact-sheet.png')),
      voice: mtime(ep.f('audio', 'voice.wav')),
      captions: mtime(ep.f('audio', 'captions.srt')),
    };
    res.json({
      ref: ep.ref,
      subject: ep.subjectId,
      folder: ep.folder,
      targets: c.config.targets,
      stages: STAGES,
      gateDefs: EPISODE_GATES.map((g) => ({ name: g.name, label: g.label, files: g.files })),
      status: episodeStatus(ep),
      episode: episode.value,
      facts: facts.value,
      factStatuses: statuses.value,
      script: script.value,
      scenes: scenes.value,
      quiz: quiz.value,
      metadata: metadata.value,
      readErrors: Object.fromEntries(
        Object.entries({ episode, facts, script, scenes, quiz, metadata }).filter(([, v]) => v.error).map(([k, v]) => [k, v.error]),
      ),
      sources: tryRead(() => K.sourcesBlock(ep)).value ?? '',
      simplifications: tryRead(() => K.simplificationsBlock(ep)).value ?? '',
      checks,
      takes,
      media,
      renderReport: readJsonFile(ep.f('render', 'report.json')),
      audioReport: readJsonFile(ep.f('audio', 'report.json')),
      feedback: fs.existsSync(ep.f('feedback.md')) ? fs.readFileSync(ep.f('feedback.md'), 'utf8') : '',
      running: running.get(ep.ref)?.action,
    });
  });

  // ----- gates -----
  function gateTarget(body: any) {
    const c = content();
    const gate = String(body?.gate ?? '');
    const subject = String(body?.subject ?? '');
    if (!safeName(subject) || !c.subjects().includes(subject)) throw new HttpError(404, `Unknown subject ${subject}`);
    const sd = c.subject(subject);
    if (SUBJECT_GATES.some((g) => g.name === gate)) return { gate, dir: sd.dir, defs: SUBJECT_GATES, target: sd as unknown };
    if (!EPISODE_GATES.some((g) => g.name === gate)) throw new HttpError(400, `Unknown gate ${gate}`);
    const folder = String(body?.folder ?? '');
    if (!safeName(folder) || !sd.episodeIds().includes(folder)) throw new HttpError(404, `Unknown episode ${subject}/${folder}`);
    const ep = new EpisodeDir(c, subject, folder);
    return { gate, dir: ep.dir, defs: EPISODE_GATES, target: ep as unknown };
  }
  app.post('/api/approve', (req, res) => {
    const t = gateTarget(req.body);
    try {
      const r = approve(t.dir, t.defs, t.gate, t.target, req.body?.note || undefined);
      res.json({ ok: true, results: r.results, record: r.record });
    } catch (e) {
      if (e instanceof GateBlocked) return res.status(409).json({ ok: false, message: e.message, results: e.results });
      throw e;
    }
  });
  app.post('/api/revoke', (req, res) => {
    const t = gateTarget(req.body);
    revoke(t.dir, t.gate);
    res.json({ ok: true });
  });

  // ----- feedback & lessons -----
  app.post('/api/episodes/:subject/:folder/feedback', (req, res) => {
    const ep = episodeOf(req);
    const text = String(req.body?.text ?? '').trim();
    if (!text) throw new HttpError(400, 'Empty note');
    addFeedback(ep, text.replace(/\r?\n/g, ' '), String(req.body?.stage ?? 'general'));
    res.json({ ok: true });
  });
  const AREAS = ['visual', 'script', 'audio', 'facts', 'quiz', 'metadata'];
  app.post('/api/lessons', (req, res) => {
    const text = String(req.body?.text ?? '').trim();
    const area = String(req.body?.area ?? 'visual');
    if (!text) throw new HttpError(400, 'Empty lesson');
    if (!AREAS.includes(area)) throw new HttpError(400, `Area must be one of ${AREAS.join(', ')}`);
    const id = addLesson(content(), { text: text.replace(/\r?\n/g, ' '), hard: !!req.body?.hard, area, episode: req.body?.episode ? String(req.body.episode) : undefined });
    res.json({ ok: true, id });
  });
  app.get('/api/lessons', (_req, res) => {
    const f = content().lessonsFile();
    res.json({ markdown: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '' });
  });

  // ----- spawning the CLI -----
  const running = new Map<string, { action: string; child: ChildProcess }>();
  function runCli(args: string[]): ChildProcess {
    return spawn(process.execPath, [CLI, ...args], {
      cwd: contentRoot,
      env: { ...process.env, SHORTS_CONTENT: contentRoot, FORCE_COLOR: '0', NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  }
  function runCollect(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      const child = runCli(args);
      let stdout = '';
      let stderr = '';
      child.stdout!.on('data', (d) => (stdout += d));
      child.stderr!.on('data', (d) => (stderr += d));
      child.on('error', (e) => resolve({ code: -1, stdout, stderr: stderr + String(e) }));
      child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
    });
  }
  const unknownHint = (text: string) =>
    /unknown command|too many arguments/i.test(text) ? '\n⚠ This command is not available yet: its module may not be installed or built.\n' : '';

  const ACTIONS: Record<string, (ref: string) => string[]> = {
    'check-all': (r) => ['check', 'all', r],
    'scenes-check': (r) => ['scenes', 'check', r, '--json'],
    'scenes-fallback': (r) => ['scenes', 'fallback', r],
    render: (r) => ['render', r, '--json'],
    'audio-process': (r) => ['audio', 'process', r, '--json'],
    upload: (r) => ['upload', r],
    publish: (r) => ['publish', r],
  };

  app.post('/api/episodes/:subject/:folder/run/:action', (req, res) => {
    const ep = episodeOf(req);
    const action = String(req.params.action);
    const mk = ACTIONS[action];
    if (!mk) throw new HttpError(400, `Unknown action ${action}`);
    if (running.has(ep.ref)) throw new HttpError(409, `"${running.get(ep.ref)!.action}" is already running for ${ep.ref}`);
    const args = mk(ep.ref);
    res.status(200);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    res.write(`$ shorts ${args.join(' ')}\n`);
    const child = runCli(args);
    running.set(ep.ref, { action, child });
    let all = '';
    const pipe = (d: Buffer) => {
      const s = d.toString();
      all += s;
      res.write(s);
    };
    child.stdout!.on('data', pipe);
    child.stderr!.on('data', pipe);
    let done = false;
    const finish = (code: number) => {
      if (done) return;
      done = true;
      running.delete(ep.ref);
      res.end(`${unknownHint(all)}${EXIT_MARK}${code}\n`);
    };
    child.on('error', (e) => {
      res.write(`\n✗ ${e.message}\n`);
      finish(-1);
    });
    child.on('close', (code) => finish(code ?? -1));
    // Note: closing the browser tab does not kill the job (renders should finish).
  });

  // ----- take upload -----
  const uploadDir = path.join(os.tmpdir(), 'shorts-app-uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  const upload = multer({ dest: uploadDir, limits: { fileSize: 200 * 1024 * 1024 } });
  app.post('/api/episodes/:subject/:folder/takes/:line', upload.single('file'), async (req, res) => {
    const tmp = req.file?.path;
    try {
      const ep = episodeOf(req);
      const line = String(req.params.line);
      if (!/^L\d+$/.test(line)) throw new HttpError(400, 'Bad line id');
      if (!ep.script()?.lines.some((l) => l.id === line)) throw new HttpError(404, `No line ${line} in script.yaml`);
      if (!req.file || !tmp) throw new HttpError(400, 'No file uploaded (field "file")');
      const ext = (path.extname(req.file.originalname || '').toLowerCase().match(/^\.(webm|wav|ogg|mp4|m4a)$/) ?? ['.webm'])[0];
      const file = tmp + ext;
      fs.renameSync(tmp, file);
      const imp = await runCollect(['audio', 'import-take', ep.ref, line, file]);
      fs.rmSync(file, { force: true });
      let log = `$ shorts audio import-take ${ep.ref} ${line} <upload>\n${imp.stdout}${imp.stderr}`;
      log += unknownHint(imp.stdout + imp.stderr);
      let check: any;
      if (imp.code === 0 || fs.existsSync(ep.takeFile(line))) {
        const ck = await runCollect(['audio', 'check-take', ep.ref, line, '--json']);
        log += `\n$ shorts audio check-take ${ep.ref} ${line} --json\n${ck.stderr}`;
        check = extractJson(ck.stdout);
        if (!check) log += ck.stdout + unknownHint(ck.stdout + ck.stderr);
        else fs.writeFileSync(ep.f('audio', 'takes', `${line}.json`), JSON.stringify(check, null, 2));
      }
      res.json({ ok: imp.code === 0 && (check ? check.ok !== false : true), imported: fs.existsSync(ep.takeFile(line)), check, log });
    } finally {
      if (tmp) fs.rmSync(tmp, { force: true });
    }
  });

  app.post('/api/episodes/:subject/:folder/takes/:line/check', async (req, res) => {
    const ep = episodeOf(req);
    const line = String(req.params.line);
    if (!/^L\d+$/.test(line) || !fs.existsSync(ep.takeFile(line))) throw new HttpError(404, `No take for ${line}`);
    const ck = await runCollect(['audio', 'check-take', ep.ref, line, '--json']);
    const check = extractJson(ck.stdout);
    if (check) fs.writeFileSync(ep.f('audio', 'takes', `${line}.json`), JSON.stringify(check, null, 2));
    res.json({ ok: !!check && check.ok !== false, check, log: `$ shorts audio check-take ${ep.ref} ${line} --json\n${ck.stderr}${check ? '' : ck.stdout + unknownHint(ck.stdout + ck.stderr)}` });
  });

  // ----- media (render + audio files only, no traversal) -----
  app.get('/media/:subject/:folder/*rest', (req, res) => {
    const ep = episodeOf(req);
    const rest = (req.params as any).rest as string[] | string;
    const parts = Array.isArray(rest) ? rest : String(rest).split('/');
    if (!parts.length || !['render', 'audio'].includes(parts[0]) || parts.some((p) => !safeName(p))) throw new HttpError(404, 'Not found');
    const file = path.resolve(ep.dir, ...parts);
    if (!file.startsWith(path.resolve(ep.dir) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new HttpError(404, 'Not found');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(file); // handles Range requests (video seeking)
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API route' }));

  // ----- errors -----
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
    console.error(err);
    res.status(500).json({ error: String(err?.message ?? err) });
  });

  // ----- client: Vite in middleware mode (single process) -----
  const httpServer = http.createServer(app);
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: false,
    root: CLIENT_DIR,
    appType: 'spa',
    logLevel: 'warn',
    server: { middlewareMode: true, hmr: { server: httpServer } },
    oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
    optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
  });
  app.use(vite.middlewares);

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, () => resolve());
  });
  const url = `http://${host}:${port}/`;
  return {
    url,
    contentRoot,
    close: async () => {
      for (const r of running.values()) r.child.kill();
      await vite.close();
      await new Promise((r) => httpServer.close(() => r(null)));
    },
  };
}
