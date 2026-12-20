import { useCallback, useEffect, useState } from 'react';
import { get, epUrl, type EpisodeData } from './api.ts';
import { FactsPanel, ScriptPanel, ScenesPanel, AudioPanel, RenderPanel, PackagePanel, UploadPanel, FinalPanel, PublishedPanel } from './panels.tsx';
import { Teleprompter } from './Teleprompter.tsx';
import { NotesBox } from './ui.tsx';

export function EpisodeView({ subject, folder, stage }: { subject: string; folder: string; stage?: string }) {
  const [ep, setEp] = useState<EpisodeData | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(
    () =>
      get<EpisodeData>(epUrl(subject, folder)).then(
        (d) => (setEp(d), setErr('')),
        (e) => setErr(e.message),
      ),
    [subject, folder],
  );
  useEffect(() => {
    load();
  }, [load]);
  if (err) return <p className="error-text">✗ {err}</p>;
  if (!ep) return <p className="muted">Loading…</p>;

  const current = ep.status.stage;
  const curIdx = ep.stages.findIndex((s) => s.id === current);
  const sel = stage && ep.stages.some((s) => s.id === stage) ? stage : current;
  const go = (id: string) => (location.hash = `#/ep/${encodeURIComponent(subject)}/${encodeURIComponent(folder)}/${id}`);
  const props = { ep, reload: load };

  return (
    <div className="page">
      <div className="ep-head">
        <a href="#/" className="muted small">
          ← Board
        </a>
        <h1>
          <span className="muted">{ep.folder.slice(0, 3)}</span> {ep.episode?.title ?? ep.folder}
        </h1>
        {ep.episode ? <p className="muted">🎯 {ep.episode.objective}</p> : null}
        {ep.status.flags.map((f, i) => (
          <div key={i} className="flag">
            ⚠ {f}
          </div>
        ))}
        {Object.entries(ep.readErrors).map(([k, v]) => (
          <div key={k} className="flag error-text">
            ✗ {k}: {v}
          </div>
        ))}
      </div>
      <ol className="stepper">
        {ep.stages.map((s, i) => (
          <li
            key={s.id}
            className={`step ${i < curIdx ? 'done' : ''} ${s.id === current ? 'current' : ''} ${s.id === sel ? 'selected' : ''}`}
            onClick={() => go(s.id)}
            title={s.who}
          >
            <span className="step-dot">{i < curIdx ? '✓' : i + 1}</span>
            <span className="step-label">
              {s.who.startsWith('you') ? '✋ ' : ''}
              {s.label}
            </span>
          </li>
        ))}
      </ol>
      <section className="panel">
        <h2>
          {ep.stages.find((s) => s.id === sel)?.label}
          {sel === current ? <span className="badge badge-current">current step</span> : null}
        </h2>
        {sel === 'facts' && <FactsPanel {...props} />}
        {sel === 'script' && <ScriptPanel {...props} />}
        {sel === 'scenes' && <ScenesPanel {...props} />}
        {sel === 'record' && <Teleprompter {...props} />}
        {sel === 'audio' && <AudioPanel {...props} />}
        {sel === 'render' && <RenderPanel {...props} />}
        {sel === 'package' && <PackagePanel {...props} />}
        {sel === 'upload' && <UploadPanel {...props} />}
        {sel === 'final' && <FinalPanel {...props} />}
        {sel === 'published' && <PublishedPanel {...props} />}
        {sel !== 'final' ? <NotesBox ep={ep} stage={sel} /> : null}
      </section>
    </div>
  );
}
