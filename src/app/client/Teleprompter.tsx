// Recording = teleprompter. One line at a time, raw mic (no browser processing), each take uploaded and checked.
// Keys: Space record/stop · R retake · Enter accept & next · ←/→ move between lines.
import { useCallback, useEffect, useRef, useState } from 'react';
import { epUrl, mediaUrl, type CheckResult, type EpisodeData, type Issue } from './api.ts';
import { Badge, IssueList } from './ui.tsx';

type P = { ep: EpisodeData; reload: () => void };
type Result = { ok: boolean; check?: CheckResult; log: string; localUrl?: string; error?: string };

const HINTS: [RegExp, string][] = [
  [/misread|mismatch|transcri|word/i, 'You did not read the line as written: press R to retake'],
  [/clip|loud|peak/i, 'Too loud: lower the input gain or move back a little, then retake'],
  [/quiet|low|level|rms/i, 'Too quiet: move closer or raise the input gain, then retake'],
  [/silen|empty/i, 'Nothing heard: check the selected microphone'],
  [/noise|floor/i, 'Background noise: find a quieter spot or turn off fans'],
  [/long|fast|slow|pace|rate|duration/i, 'Pace is off: read at a natural speed and retake'],
];
const hintFor = (i: Issue) => (i.level === 'error' || i.level === 'warn' ? HINTS.find(([re]) => re.test(i.code) || re.test(i.message))?.[1] : undefined);

const DEVICE_KEY = 'shorts.micDevice';
const dB = (x: number) => (x > 0 ? 20 * Math.log10(x) : -100);

export function Teleprompter({ ep, reload }: P) {
  const lines = ep.script?.lines ?? [];
  const firstTodo = Math.max(0, lines.findIndex((l) => !ep.takes[l.id]?.exists));
  const [idx, setIdx] = useState(firstTodo === -1 ? 0 : firstTodo);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>(() => localStorage.getItem(DEVICE_KEY) ?? '');
  const [micError, setMicError] = useState('');
  const [state, setState] = useState<'idle' | 'recording' | 'uploading'>('idle');
  const [results, setResults] = useState<Record<string, Result>>({});
  const [elapsed, setElapsed] = useState(0);
  const [levelText, setLevelText] = useState<{ cls: string; text: string }>({ cls: 'ok', text: '' });

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const discardRef = useRef(false);
  const barRef = useRef<HTMLDivElement>(null);
  const peakRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const startedAt = useRef(0);

  // ---- microphone + level meter ----
  const openMic = useCallback(async () => {
    setMicError('');
    streamRef.current?.getTracks().forEach((t) => t.stop());
    await ctxRef.current?.close().catch(() => {});
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
      streamRef.current = stream;
      setDevices((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput'));
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const an = ctx.createAnalyser();
      an.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      let peakHold = -100;
      let peakAt = 0;
      let lastText = 0;
      const tick = () => {
        if (ctxRef.current !== ctx) return;
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        let peak = 0;
        for (const v of buf) {
          sum += v * v;
          peak = Math.max(peak, Math.abs(v));
        }
        const rms = dB(Math.sqrt(sum / buf.length));
        const pk = dB(peak);
        const now = performance.now();
        if (pk > peakHold || now - peakAt > 1500) (peakHold = pk), (peakAt = now);
        const pct = (d: number) => Math.max(0, Math.min(100, ((d + 60) / 60) * 100));
        const cls = pk > -1 ? 'loud' : rms > -9 ? 'loud' : rms < -42 ? 'quiet' : 'ok';
        if (barRef.current) {
          barRef.current.style.width = `${pct(rms)}%`;
          barRef.current.className = `meter-bar ${cls}`;
        }
        if (peakRef.current) peakRef.current.style.left = `${pct(peakHold)}%`;
        if (now - lastText > 250) {
          lastText = now;
          setLevelText({ cls, text: cls === 'loud' ? 'Too loud / clipping' : cls === 'quiet' ? 'Too quiet (or silence)' : 'Good level' });
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch (e: any) {
      setMicError(e?.name === 'NotAllowedError' ? 'Microphone permission denied: allow it in the browser and retry.' : String(e?.message ?? e));
    }
  }, [deviceId]);

  useEffect(() => {
    openMic();
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      const c = ctxRef.current;
      ctxRef.current = null;
      c?.close().catch(() => {});
    };
  }, [openMic]);

  useEffect(() => {
    if (state !== 'recording') return;
    const t = setInterval(() => setElapsed((performance.now() - startedAt.current) / 1000), 100);
    return () => clearInterval(t);
  }, [state]);

  const line = lines[idx];

  // ---- recording ----
  const upload = async (lineId: string, blob: Blob, localUrl: string) => {
    setState('uploading');
    const fd = new FormData();
    fd.append('file', blob, `${lineId}.${blob.type.includes('ogg') ? 'ogg' : blob.type.includes('mp4') ? 'mp4' : 'webm'}`);
    try {
      const r = await fetch(`${epUrl(ep.subject, ep.folder)}/takes/${lineId}`, { method: 'POST', body: fd });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? r.statusText);
      setResults((s) => ({ ...s, [lineId]: { ok: body.ok, check: body.check, log: body.log, localUrl } }));
    } catch (e: any) {
      setResults((s) => ({ ...s, [lineId]: { ok: false, log: '', error: e.message, localUrl } }));
    } finally {
      setState('idle');
      reload();
    }
  };

  const start = async () => {
    if (!streamRef.current || state !== 'idle' || !line) return;
    await ctxRef.current?.resume();
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    const rec = new MediaRecorder(streamRef.current, mime ? { mimeType: mime, audioBitsPerSecond: 256000 } : undefined);
    chunksRef.current = [];
    discardRef.current = false;
    const lineId = line.id;
    rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
    rec.onstop = () => {
      recRef.current = null;
      if (discardRef.current) return setState('idle');
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
      upload(lineId, blob, URL.createObjectURL(blob));
    };
    recRef.current = rec;
    startedAt.current = performance.now();
    setElapsed(0);
    rec.start();
    setState('recording');
  };
  const stop = (discard = false) => {
    discardRef.current = discard;
    recRef.current?.stop();
  };
  const retake = () => {
    if (state === 'recording') {
      stop(true);
      setTimeout(start, 150);
    } else if (state === 'idle') start();
  };
  const play = () => {
    if (!line || !audioRef.current) return;
    const local = results[line.id]?.localUrl;
    const take = ep.takes[line.id];
    const src = local ?? (take?.exists ? mediaUrl(ep.subject, ep.folder, `audio/takes/${line.id}.wav`, take.mtime) : '');
    if (!src) return;
    audioRef.current.src = src;
    audioRef.current.play();
  };
  const recheck = async () => {
    if (!line || state !== 'idle') return;
    const lineId = line.id;
    setState('uploading');
    try {
      const r = await fetch(`${epUrl(ep.subject, ep.folder)}/takes/${lineId}/check`, { method: 'POST' });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? r.statusText);
      setResults((s) => ({ ...s, [lineId]: { ok: body.ok, check: body.check, log: body.log, localUrl: s[lineId]?.localUrl } }));
    } catch (e: any) {
      setResults((s) => ({ ...s, [lineId]: { ok: false, log: '', error: e.message } }));
    } finally {
      setState('idle');
      reload();
    }
  };
  const next = () => setIdx((i) => Math.min(lines.length - 1, i + 1));
  const prev = () => setIdx((i) => Math.max(0, i - 1));

  // ---- keyboard ----
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.code === 'Space') {
      e.preventDefault();
      state === 'recording' ? stop() : start();
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      retake();
    } else if (e.key === 'Enter' && state === 'idle') {
      e.preventDefault();
      next();
    } else if (e.key === 'ArrowRight' && state === 'idle') next();
    else if (e.key === 'ArrowLeft' && state === 'idle') prev();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, []);

  if (!ep.script) return <p className="muted">No script yet: write and lock the script first.</p>;
  const done = lines.filter((l) => ep.takes[l.id]?.exists).length;
  const res = line ? results[line.id] : undefined;
  const stored = line ? ep.takes[line.id] : undefined;
  const check = res?.check ?? stored?.check;
  const lineStatus = (id: string) => {
    const c = results[id]?.check ?? ep.takes[id]?.check;
    if (results[id] && !results[id].ok) return 'bad';
    if (c && !c.ok) return 'bad';
    return ep.takes[id]?.exists ? 'good' : 'todo';
  };

  return (
    <div className="prompter">
      {ep.status.gates.script?.state !== 'approved' ? <p className="flag">⚠ The script is not locked yet: lock it before recording, or your takes may not match.</p> : null}
      <div className="row wrap prompter-top">
        <label className="small">
          🎙{' '}
          <select
            value={deviceId}
            onChange={(e) => {
              setDeviceId(e.target.value);
              localStorage.setItem(DEVICE_KEY, e.target.value);
            }}
            disabled={state !== 'idle'}
          >
            <option value="">Default microphone</option>
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || d.deviceId.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        <div className="meter" title="Input level (RMS) with peak hold">
          <div ref={barRef} className="meter-bar ok" />
          <div ref={peakRef} className="meter-peak" />
        </div>
        <span className={`level-text ${levelText.cls}`}>{levelText.text}</span>
        <span className="sep" />
        <span className="muted">
          {done}/{lines.length} lines recorded
        </span>
      </div>
      {micError ? (
        <p className="error-text">
          ✗ {micError}{' '}
          <button className="btn small" onClick={openMic}>
            Retry
          </button>
        </p>
      ) : null}
      <div className="progress-pills">
        {lines.map((l, i) => (
          <button key={l.id} className={`pill ${lineStatus(l.id)} ${i === idx ? 'cur' : ''}`} onClick={() => state === 'idle' && setIdx(i)} title={l.text}>
            {l.id}
          </button>
        ))}
      </div>

      <div className={`stage-lines ${state === 'recording' ? 'rec' : ''}`}>
        <div className="pline prev">{lines[idx - 1]?.text ?? ''}</div>
        <div className="pline current">
          <div className="pline-meta">
            {line?.id} · {line?.kind}
            {state === 'recording' ? <span className="rec-dot"> ● REC {elapsed.toFixed(1)}s</span> : null}
          </div>
          {line?.text}
          {line?.display && line.display !== line.text ? <div className="pline-display">on screen: {line.display}</div> : null}
        </div>
        <div className="pline next">{lines[idx + 1]?.text ?? ''}</div>
      </div>

      <div className="row controls">
        {state === 'recording' ? (
          <button className="btn rec big" onClick={() => stop()}>
            ■ Stop <kbd>Space</kbd>
          </button>
        ) : (
          <button className="btn rec big" disabled={state !== 'idle' || !!micError} onClick={start}>
            ● Record <kbd>Space</kbd>
          </button>
        )}
        <button className="btn big" disabled={state !== 'idle' || !(res?.localUrl || stored?.exists)} onClick={play}>
          ▶ Play
        </button>
        <button className="btn big" disabled={state === 'uploading' || !!micError} onClick={retake}>
          ↺ Retake <kbd>R</kbd>
        </button>
        <button className="btn big primary" disabled={state !== 'idle' || idx >= lines.length - 1} onClick={next}>
          Next <kbd>Enter</kbd>
        </button>
        <audio ref={audioRef} />
      </div>

      <div className="take-result">
        {state === 'uploading' ? <p className="spinner">⟳ Checking the take…</p> : null}
        {res?.error ? <p className="error-text">✗ {res.error}</p> : null}
        {check ? (
          <>
            <h4>
              Take {line?.id} {check.ok ? <Badge kind="ok">✓ passes checks</Badge> : <Badge kind="error">✗ retake needed</Badge>}
            </h4>
            <IssueList issues={check.issues} empty="Take looks good" hint={hintFor} />
          </>
        ) : stored?.exists && !res ? (
          <p className="muted">A take exists for this line (not checked in the app yet).</p>
        ) : null}
        {stored?.exists && state === 'idle' ? (
          <button className="btn small" onClick={recheck}>
            Check this take
          </button>
        ) : null}
        {res?.log ? (
          <details>
            <summary className="small muted">log</summary>
            <pre>{res.log}</pre>
          </details>
        ) : null}
      </div>
      <p className="muted small">Keys: Space record/stop · R retake · Enter accept &amp; next · ←/→ move. Browser processing (echo cancellation, noise suppression, auto gain) is off.</p>
    </div>
  );
}
