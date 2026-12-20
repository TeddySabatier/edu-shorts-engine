// Shared UI pieces: issue lists, badges, copy-able commands, streamed run logs, gate bars, notes box.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { post, streamRun, extractJson, epUrl, type CheckResult, type Issue, type GateInfo, type EpisodeData } from './api.ts';

export function Badge({ kind, children, title }: { kind: string; children: ReactNode; title?: string }) {
  return (
    <span className={`badge badge-${kind}`} title={title}>
      {children}
    </span>
  );
}

const LEVEL_ICON: Record<string, string> = { error: '✗', warn: '!', review: '👁' };
export function IssueList({ issues, empty = 'No issues', hint }: { issues?: Issue[]; empty?: string; hint?: (i: Issue) => string | undefined }) {
  if (!issues?.length) return <p className="ok-line">✓ {empty}</p>;
  const order = { error: 0, review: 1, warn: 2 } as Record<string, number>;
  return (
    <ul className="issues">
      {[...issues]
        .sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3))
        .map((i, n) => (
          <li key={n} className={`issue issue-${i.level}`}>
            <span className="issue-icon">{LEVEL_ICON[i.level] ?? '•'}</span>
            <span className="issue-code">{i.code}</span>
            <span className="issue-msg">
              {i.message}
              {i.where ? <span className="muted"> ({i.where})</span> : null}
              {hint?.(i) ? <span className="issue-hint">→ {hint(i)}</span> : null}
            </span>
          </li>
        ))}
    </ul>
  );
}

export function CheckView({ result, title }: { result?: CheckResult; title?: string }) {
  if (!result) return null;
  return (
    <div className="check">
      <h4>
        {result.ok ? <Badge kind="ok">✓ {title ?? result.check}</Badge> : <Badge kind="error">✗ {title ?? result.check}</Badge>}
      </h4>
      <IssueList issues={result.issues} />
    </div>
  );
}

export function CopyCmd({ cmd, label }: { cmd: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copycmd">
      {label ? <span className="muted">{label}</span> : null}
      <code>{cmd}</code>
      <button
        className="btn small"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(cmd);
          } catch {
            const ta = document.createElement('textarea');
            ta.value = cmd;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
          }
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

/** The Claude Code skill to run for an AI-driven stage. */
export function SkillHint({ skill, ep, what }: { skill: string; ep: EpisodeData; what: string }) {
  return (
    <div className="skill-hint">
      <span>🤖 {what} in Claude Code:</span>
      <CopyCmd cmd={`/${skill} ${ep.folder}`} />
    </div>
  );
}

export function useRun(ep: EpisodeData, onDone: () => void) {
  const [log, setLog] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [code, setCode] = useState<number | null>(null);
  const run = async (action: string) => {
    setBusy(action);
    setCode(null);
    setLog('');
    try {
      const r = await streamRun(`${epUrl(ep.subject, ep.folder)}/run/${action}`, setLog);
      setCode(r.code);
      return r;
    } catch (e: any) {
      setLog((l) => l + `\n✗ ${e.message}`);
      setCode(-1);
      return { code: -1, text: '' };
    } finally {
      setBusy(null);
      onDone();
    }
  };
  return { log, busy, code, run };
}

export function RunLog({ log, busy, code, issues = true }: { log: string; busy: string | null; code: number | null; issues?: boolean }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [log]);
  if (!log && !busy) return null;
  const json = !busy ? extractJson(log) : undefined;
  return (
    <div className="runlog">
      <div className="runlog-head">
        {busy ? <span className="spinner">⟳ running {busy}…</span> : code === 0 ? <Badge kind="ok">exit 0</Badge> : <Badge kind="error">exit {code}</Badge>}
      </div>
      {issues && json && Array.isArray(json.issues) ? <IssueList issues={json.issues} /> : null}
      <pre ref={ref}>{log}</pre>
    </div>
  );
}

export function GateBar({
  ep,
  gate,
  label,
  info,
  disabled,
  disabledReason,
  onChange,
}: {
  ep: EpisodeData;
  gate: string;
  label: string;
  info?: GateInfo;
  disabled?: boolean;
  disabledReason?: string;
  onChange: () => void;
}) {
  const [msg, setMsg] = useState<{ text: string; results?: CheckResult[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (url: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await post(url, { subject: ep.subject, folder: ep.folder, gate });
      if (r.ok === false) setMsg({ text: r.message, results: r.results });
      onChange();
    } catch (e: any) {
      setMsg({ text: e.message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`gatebar gate-${info?.state ?? 'open'}`}>
      <div className="gatebar-row">
        <span className="gate-label">✋ {label}</span>
        {info?.state === 'approved' ? (
          <>
            <Badge kind="ok">approved {info.approvedAt ? new Date(info.approvedAt).toLocaleString() : ''}</Badge>
            <button className="btn small ghost" disabled={busy} onClick={() => act('/api/revoke')}>
              Reopen
            </button>
          </>
        ) : (
          <>
            {info?.state === 'drifted' ? <Badge kind="warn">changed since approval: {info.changed.join(', ')}</Badge> : null}
            <button className="btn primary" disabled={busy || disabled} title={disabled ? disabledReason : undefined} onClick={() => act('/api/approve')}>
              {label}
            </button>
            {disabled && disabledReason ? <span className="muted small">{disabledReason}</span> : null}
          </>
        )}
      </div>
      {msg ? (
        <div className="gate-msg">
          <p className="error-text">✗ {msg.text}</p>
          {msg.results?.map((r) => <CheckView key={r.check} result={r} />)}
        </div>
      ) : null}
    </div>
  );
}

export const AREAS = ['visual', 'script', 'audio', 'facts', 'quiz', 'metadata'] as const;
const STAGE_AREA: Record<string, string> = { facts: 'facts', script: 'script', scenes: 'visual', record: 'audio', audio: 'audio', render: 'visual', package: 'quiz', final: 'visual' };

export function NotesBox({ ep, stage, defaultOpen }: { ep: EpisodeData; stage: string; defaultOpen?: boolean }) {
  const [text, setText] = useState('');
  const [hard, setHard] = useState(false);
  const [area, setArea] = useState(STAGE_AREA[stage] ?? 'visual');
  const [status, setStatus] = useState('');
  useEffect(() => setArea(STAGE_AREA[stage] ?? 'visual'), [stage]);
  const save = async (lesson: boolean) => {
    if (!text.trim()) return;
    try {
      if (lesson) {
        const r = await post('/api/lessons', { text, hard, area, episode: ep.ref });
        setStatus(`Saved as lesson ${r.id} in lessons.md`);
      } else {
        await post(`${epUrl(ep.subject, ep.folder)}/feedback`, { text, stage });
        setStatus('Saved to feedback.md');
      }
      setText('');
    } catch (e: any) {
      setStatus(`✗ ${e.message}`);
    }
  };
  return (
    <details className="notes" open={defaultOpen}>
      <summary>📝 Notes</summary>
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="What should change? e.g. “the diagram arrows are too thin”" rows={3} />
      <div className="row wrap">
        <button className="btn" disabled={!text.trim()} onClick={() => save(false)}>
          Save note
        </button>
        <span className="sep" />
        <div className="toggle">
          <button className={`btn small ${hard ? '' : 'active'}`} onClick={() => setHard(false)}>
            SOFT
          </button>
          <button className={`btn small ${hard ? 'active hard' : ''}`} onClick={() => setHard(true)}>
            HARD
          </button>
        </div>
        <select value={area} onChange={(e) => setArea(e.target.value)}>
          {AREAS.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
        <button className="btn" disabled={!text.trim()} onClick={() => save(true)}>
          Save as lesson
        </button>
        {status ? <span className="muted small">{status}</span> : null}
      </div>
    </details>
  );
}

/** Tiny markdown renderer for lessons.md / feedback.md (headings, lists, bold, italic, strike, code). */
export function Markdown({ text }: { text: string }) {
  const inline = (s: string, k: number): ReactNode[] => {
    const out: ReactNode[] = [];
    const re = /(\*\*[^*]+\*\*|~~[^~]+~~|_[^_]+_|\*[^*]+\*|`[^`]+`)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let i = 0;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      const t = m[0];
      const key = `${k}-${i++}`;
      if (t.startsWith('**')) out.push(<strong key={key}>{t.slice(2, -2)}</strong>);
      else if (t.startsWith('~~')) out.push(<del key={key}>{t.slice(2, -2)}</del>);
      else if (t.startsWith('`')) out.push(<code key={key}>{t.slice(1, -1)}</code>);
      else out.push(<em key={key}>{t.slice(1, -1)}</em>);
      last = m.index + t.length;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  };
  const blocks: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={`ul${blocks.length}`}>{list}</ul>);
    list = [];
  };
  text.split(/\r?\n/).forEach((line, n) => {
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) {
      flush();
      const H = `h${Math.min(h[1].length + 1, 5)}` as 'h2';
      blocks.push(<H key={n}>{inline(h[2], n)}</H>);
    } else if (/^\s*[-*]\s+/.test(line)) {
      const body = line.replace(/^\s*[-*]\s+/, '');
      const cls = /\[HARD\]/.test(body) ? 'lesson-hard' : /\[SOFT\]/.test(body) ? 'lesson-soft' : undefined;
      list.push(
        <li key={n} className={cls}>
          {inline(body, n)}
        </li>,
      );
    } else if (line.trim()) {
      flush();
      blocks.push(<p key={n}>{inline(line, n)}</p>);
    } else flush();
  });
  flush();
  return <div className="markdown">{blocks}</div>;
}
