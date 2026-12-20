// One panel per stage of an episode.
import { useState } from 'react';
import { post, mediaUrl, type EpisodeData, type Issue } from './api.ts';
import { Badge, CheckView, GateBar, IssueList, NotesBox, RunLog, SkillHint, useRun } from './ui.tsx';

type P = { ep: EpisodeData; reload: () => void };

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const QUOTE_KIND: Record<string, string> = { found: 'ok', manual: 'review', 'not-found': 'error', 'not-ingested': 'error', 'unknown-source': 'error' };

function ReviewChecklist({ items, ticked, setTicked }: { items: Issue[]; ticked: Set<number>; setTicked: (s: Set<number>) => void }) {
  if (!items.length) return null;
  return (
    <div className="review-list">
      <h4>👁 Needs your eyes before approving</h4>
      {items.map((i, n) => (
        <label key={n} className="review-item">
          <input
            type="checkbox"
            checked={ticked.has(n)}
            onChange={(e) => {
              const s = new Set(ticked);
              e.target.checked ? s.add(n) : s.delete(n);
              setTicked(s);
            }}
          />
          <span>
            <b>{i.where}</b> {i.message}
          </span>
        </label>
      ))}
    </div>
  );
}

// ---------------- Facts ----------------
export function FactsPanel({ ep, reload }: P) {
  const check = ep.checks.facts;
  const reviews = check.issues.filter((i) => i.level === 'review');
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const st = new Map((ep.factStatuses ?? []).map((s) => [s.id, s]));
  const allTicked = reviews.every((_, n) => ticked.has(n));
  const gate = ep.status.gates.facts;
  return (
    <>
      <SkillHint skill="shorts-facts" ep={ep} what="Draft or revise the facts" />
      {ep.facts ? (
        <table className="facts">
          <thead>
            <tr>
              <th>ID</th>
              <th>Statement</th>
              <th>Sources</th>
              <th>Consensus</th>
              <th>Simplifies</th>
            </tr>
          </thead>
          <tbody>
            {ep.facts.facts.map((f) => {
              const s = st.get(f.id);
              return (
                <tr key={f.id}>
                  <td className="mono">{f.id}</td>
                  <td>{f.statement}</td>
                  <td>
                    {f.sources.map((src, i) => {
                      const q = s?.quotes[i]?.status ?? '?';
                      return (
                        <div key={i} className="source">
                          <div>
                            <b>{src.key}</b> <span className="muted">{src.locator}</span> <Badge kind={QUOTE_KIND[q] ?? 'open'}>{q}</Badge>
                          </div>
                          <blockquote>“{src.quote}”</blockquote>
                        </div>
                      );
                    })}
                  </td>
                  <td>{s ? <Badge kind={s.consensus === 'agreed' ? 'ok' : 'review'}>{s.consensus}</Badge> : null}</td>
                  <td className="small">{f.simplifies ?? <span className="muted">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="muted">No facts.yaml yet.</p>
      )}
      <CheckView result={check} title="Fact checks" />
      {gate?.state !== 'approved' ? <ReviewChecklist items={reviews} ticked={ticked} setTicked={setTicked} /> : null}
      <GateBar
        ep={ep}
        gate="facts"
        label="Approve facts"
        info={gate}
        disabled={!check.ok || !allTicked}
        disabledReason={!check.ok ? 'Fix the errors first' : !allTicked ? 'Tick every review item first' : undefined}
        onChange={reload}
      />
    </>
  );
}

// ---------------- Script ----------------
export function ScriptPanel({ ep, reload }: P) {
  const check = ep.checks.script;
  const factMap = new Map((ep.facts?.facts ?? []).map((f) => [f.id, f.statement]));
  const total = (ep.script?.lines ?? []).reduce((s, l) => s + words(l.text), 0);
  const t = ep.targets;
  const inRange = total >= t.minWords && total <= t.maxWords;
  return (
    <>
      <SkillHint skill="shorts-script" ep={ep} what="Write or revise the script" />
      {ep.script ? (
        <>
          <p>
            <Badge kind={inRange ? 'ok' : 'error'}>
              {total} words
            </Badge>{' '}
            <span className="muted">
              target {t.minWords}–{t.maxWords} (≈ {Math.round(total / 2.6)} s spoken)
            </span>
          </p>
          <ol className="script-lines">
            {ep.script.lines.map((l) => {
              const lineIssues = check.issues.filter((i) => i.where === l.id);
              return (
                <li key={l.id} className={`script-line kind-${l.kind}`}>
                  <span className="mono muted">{l.id}</span>
                  <span className={`kind kind-${l.kind}`}>{l.kind}</span>
                  <div className="line-body">
                    <div>{l.text}</div>
                    {l.display ? <div className="muted small">on screen: {l.display}</div> : null}
                    {lineIssues.map((i, n) => (
                      <div key={n} className={`issue-inline issue-${i.level}`}>
                        {i.message}
                      </div>
                    ))}
                  </div>
                  <span className="tags">
                    {l.facts.map((f) => (
                      <span key={f} className="tag" title={factMap.get(f) ?? 'Unknown fact'}>
                        {f}
                      </span>
                    ))}
                    <span className="muted small">{words(l.text)}w</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <p className="muted">No script.yaml yet.</p>
      )}
      <CheckView result={check} title="Script checks" />
      <GateBar ep={ep} gate="script" label="Lock script" info={ep.status.gates.script} disabled={!check.ok} disabledReason={!check.ok ? 'Fix the errors first' : undefined} onChange={reload} />
    </>
  );
}

// ---------------- Scene plan ----------------
export function ScenesPanel({ ep, reload }: P) {
  const { log, busy, code, run } = useRun(ep, reload);
  return (
    <>
      <SkillHint skill="shorts-scenes" ep={ep} what="Generate the scene plan" />
      {ep.scenes ? (
        <ol className="scenes">
          {ep.scenes.scenes.map((s) => (
            <li key={s.id} className={s.custom ? 'custom' : ''}>
              <div>
                <b>{s.id}</b> <span className="tag">{s.component}</span> <span className="muted small">lines {s.lines.join(', ')}</span>{' '}
                {s.custom ? <Badge kind="review">custom: review</Badge> : null}
              </div>
              <div className="muted small">{ep.script?.lines.filter((l) => s.lines.includes(l.id)).map((l) => l.display ?? l.text).join(' ')}</div>
              <details>
                <summary className="small muted">props</summary>
                <pre>{JSON.stringify(s.props, null, 2)}</pre>
              </details>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">No scenes.yaml yet.</p>
      )}
      <div className="row">
        <button className="btn" disabled={!!busy} onClick={() => run('scenes-check')}>
          Check
        </button>
        <button className="btn" disabled={!!busy} onClick={() => run('scenes-fallback')}>
          Use safe fallback
        </button>
      </div>
      <RunLog log={log} busy={busy} code={code} />
    </>
  );
}

// ---------------- Audio ----------------
function ReportView({ report, title }: { report?: Record<string, any>; title: string }) {
  if (!report) return <p className="muted">No {title} yet.</p>;
  return (
    <div className="check">
      <h4>
        {title} {report.ok === false ? <Badge kind="error">errors</Badge> : report.ok ? <Badge kind="ok">ok</Badge> : null}{' '}
        {report.needsReview ? <Badge kind="review">needs your review</Badge> : null}
      </h4>
      {Array.isArray(report.issues) ? <IssueList issues={report.issues} /> : null}
      <details>
        <summary className="small muted">raw report</summary>
        <pre>{JSON.stringify(report, null, 2)}</pre>
      </details>
    </div>
  );
}

export function AudioPanel({ ep, reload }: P) {
  const { log, busy, code, run } = useRun(ep, reload);
  return (
    <>
      <p className="muted">Joins your takes into voice.wav, levels them, and times every word for captions.</p>
      <button className="btn primary" disabled={!!busy} onClick={() => run('audio-process')}>
        {ep.media.voice ? 'Re-process audio' : 'Process audio'}
      </button>
      <RunLog log={log} busy={busy} code={code} />
      {ep.media.voice ? <audio controls src={mediaUrl(ep.subject, ep.folder, 'audio/voice.wav', ep.media.voice)} /> : null}
      <ReportView report={ep.audioReport} title="Audio report" />
    </>
  );
}

// ---------------- Render ----------------
function Video({ ep }: { ep: EpisodeData }) {
  if (!ep.media.video) return <p className="muted">No video rendered yet.</p>;
  return <video className="video" controls playsInline src={mediaUrl(ep.subject, ep.folder, 'render/video.mp4', ep.media.video)} />;
}

export function RenderPanel({ ep, reload }: P) {
  const { log, busy, code, run } = useRun(ep, reload);
  const rep = ep.renderReport;
  return (
    <>
      <button className="btn primary" disabled={!!busy} onClick={() => run('render')}>
        {ep.media.video ? 'Re-render' : 'Render'}
      </button>
      <RunLog log={log} busy={busy} code={code} issues={false} />
      <div className="media-row">
        <Video ep={ep} />
        {ep.media.contactSheet ? (
          <a href={mediaUrl(ep.subject, ep.folder, 'render/contact-sheet.png', ep.media.contactSheet)} target="_blank" rel="noreferrer">
            <img className="contact" src={mediaUrl(ep.subject, ep.folder, 'render/contact-sheet.png', ep.media.contactSheet)} alt="contact sheet" />
          </a>
        ) : null}
      </div>
      <ReportView report={rep} title="Render report" />
    </>
  );
}

// ---------------- Quiz & metadata ----------------
function QuizReview({ ep, ticked, setTicked }: { ep: EpisodeData; ticked?: Set<string>; setTicked?: (s: Set<string>) => void }) {
  if (!ep.quiz) return <p className="muted">No quiz.yaml yet.</p>;
  const factMap = new Map((ep.facts?.facts ?? []).map((f) => [f.id, f.statement]));
  return (
    <div className="quiz">
      {ep.quiz.questions.map((q) => {
        const issues = ep.checks.quiz.issues.filter((i) => i.where === q.id);
        return (
          <div key={q.id} className="question">
            <div className="q-head">
              {ticked && setTicked ? (
                <input
                  type="checkbox"
                  checked={ticked.has(q.id)}
                  onChange={(e) => {
                    const s = new Set(ticked);
                    e.target.checked ? s.add(q.id) : s.delete(q.id);
                    setTicked(s);
                  }}
                  title="I reviewed this question"
                />
              ) : null}
              <b>{q.id}</b> {q.stem}
              <span className="tag" title={factMap.get(q.fact)}>
                {q.fact}
              </span>
              <span className="muted small">{q.bloom}</span>
            </div>
            <ol className="options" type="A">
              {q.options.map((o, i) => (
                <li key={i} className={i === q.answer ? 'answer' : ''}>
                  {o} {i === q.answer ? '✓' : ''}
                </li>
              ))}
            </ol>
            <p className="small">💡 {q.explanation}</p>
            {issues.length ? <IssueList issues={issues} /> : null}
          </div>
        );
      })}
      {ep.checks.quiz.issues.filter((i) => !i.where).length ? <IssueList issues={ep.checks.quiz.issues.filter((i) => !i.where)} /> : null}
    </div>
  );
}

function MetadataPreview({ ep }: { ep: EpisodeData }) {
  const m = ep.metadata;
  if (!m) return <p className="muted">No metadata.yaml yet.</p>;
  const description = [m.description, ep.simplifications, ep.sources].filter(Boolean).join('\n\n');
  const pinned = [m.pinnedComment, ep.simplifications, ep.sources].filter(Boolean).join('\n\n');
  return (
    <div className="meta">
      <div className="meta-title">
        {m.title} <Badge kind={m.title.length > 100 ? 'error' : m.title.length > 60 ? 'warn' : 'ok'}>{m.title.length}/100</Badge>
      </div>
      <h4>Description (as published)</h4>
      <pre className="meta-desc">{description}</pre>
      <div className="row wrap">
        {m.hashtags.map((h) => (
          <span key={h} className="tag">
            {h}
          </span>
        ))}
        {m.playlist ? <span className="muted small">playlist: {m.playlist}</span> : null}
      </div>
      <h4>Pinned comment</h4>
      <pre className="meta-desc">{pinned}</pre>
      <IssueList issues={ep.checks.metadata.issues} empty="Metadata checks pass" />
    </div>
  );
}

export function PackagePanel({ ep }: P) {
  return (
    <>
      <SkillHint skill="shorts-quiz" ep={ep} what="Write the quiz" />
      <SkillHint skill="shorts-metadata" ep={ep} what="Write title, description and pinned comment" />
      <div className="cols">
        <div>
          <h3>Quiz</h3>
          <CheckView result={ep.checks.quiz} title="Quiz checks" />
          <QuizReview ep={ep} />
        </div>
        <div>
          <h3>Metadata</h3>
          <MetadataPreview ep={ep} />
        </div>
      </div>
    </>
  );
}

// ---------------- Upload ----------------
function YouTubeLink({ ep }: { ep: EpisodeData }) {
  const yt = ep.metadata?.youtube;
  if (!yt) return null;
  return (
    <div className="yt">
      📱 Open on your phone:{' '}
      <a href={yt.url} target="_blank" rel="noreferrer">
        <code>{yt.url}</code>
      </a>{' '}
      <Badge kind={yt.privacy === 'public' ? 'ok' : 'open'}>{yt.privacy}</Badge>
      <span className="muted small"> uploaded {new Date(yt.uploadedAt).toLocaleString()}</span>
    </div>
  );
}

function UploadButton({ ep, run, busy }: { ep: EpisodeData; run: (a: string) => void; busy: string | null }) {
  if (ep.metadata?.youtube) return null;
  return (
    <button className="btn primary" disabled={!!busy || !ep.media.video || !ep.metadata} onClick={() => run('upload')} title={!ep.media.video ? 'Render first' : undefined}>
      Upload (unlisted)
    </button>
  );
}

export function UploadPanel({ ep, reload }: P) {
  const { log, busy, code, run } = useRun(ep, reload);
  return (
    <>
      <p className="muted">Uploads the video as unlisted so you can watch it on your phone before publishing.</p>
      <YouTubeLink ep={ep} />
      <UploadButton ep={ep} run={run} busy={busy} />
      <RunLog log={log} busy={busy} code={code} />
    </>
  );
}

// ---------------- Final watch ----------------
export function FinalPanel({ ep, reload }: P) {
  const { log, busy, code, run } = useRun(ep, reload);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<string>('');
  const qs = ep.quiz?.questions ?? [];
  const allTicked = qs.every((q) => ticked.has(q.id));
  const checksOk = ep.checks.quiz.ok && ep.checks.metadata.ok;
  const uploaded = !!ep.metadata?.youtube;
  const published = ep.metadata?.youtube?.privacy === 'public';
  const gate = ep.status.gates.final;
  const reason = !ep.media.video ? 'Render the video first' : !uploaded ? 'Upload (unlisted) and watch it on your phone first' : !checksOk ? 'Fix quiz/metadata errors first' : !allTicked ? 'Tick every quiz question' : '';
  const approveAndPublish = async () => {
    setMsg('');
    if (gate?.state !== 'approved') {
      const r = await post('/api/approve', { subject: ep.subject, folder: ep.folder, gate: 'final' }).catch((e) => ({ ok: false, message: e.message }));
      if (r.ok === false) {
        setMsg(`✗ ${r.message}${r.results ? ': ' + r.results.flatMap((x: any) => x.issues.filter((i: Issue) => i.level === 'error').map((i: Issue) => i.message)).join('; ') : ''}`);
        reload();
        return;
      }
    }
    await run('publish');
  };
  return (
    <>
      <div className="cols">
        <div>
          <Video ep={ep} />
          <YouTubeLink ep={ep} />
          <UploadButton ep={ep} run={run} busy={busy} />
        </div>
        <div>
          <h3>Quiz review</h3>
          <QuizReview ep={ep} ticked={ticked} setTicked={setTicked} />
        </div>
      </div>
      <h3>Metadata preview</h3>
      <MetadataPreview ep={ep} />
      <NotesBox ep={ep} stage="final" defaultOpen />
      <div className={`gatebar gate-${gate?.state ?? 'open'}`}>
        <div className="gatebar-row">
          <span className="gate-label">✋ Final watch</span>
          {gate?.state === 'approved' ? <Badge kind="ok">approved</Badge> : gate?.state === 'drifted' ? <Badge kind="warn">changed: {gate.changed.join(', ')}</Badge> : null}
          {published ? (
            <Badge kind="ok">published</Badge>
          ) : (
            <button className="btn primary" disabled={!!busy || !!reason} title={reason} onClick={approveAndPublish}>
              Approve & publish
            </button>
          )}
          {reason && !published ? <span className="muted small">{reason}</span> : null}
        </div>
        {msg ? <p className="error-text">{msg}</p> : null}
      </div>
      <RunLog log={log} busy={busy} code={code} />
    </>
  );
}

export function PublishedPanel({ ep }: P) {
  return (
    <>
      <p>🎉 Published.</p>
      <YouTubeLink ep={ep} />
      <Video ep={ep} />
    </>
  );
}
