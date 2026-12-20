import { useEffect, useState } from 'react';
import { get, post, type Board, type CheckResult, type SubjectStatus } from './api.ts';
import { Badge, CheckView } from './ui.tsx';

function SubjectGates({ s, board, reload }: { s: SubjectStatus; board: Board; reload: () => void }) {
  const [msg, setMsg] = useState<{ text: string; results?: CheckResult[] } | null>(null);
  const act = async (url: string, gate: string) => {
    setMsg(null);
    try {
      const r = await post(url, { subject: s.id, gate });
      if (r.ok === false) setMsg({ text: r.message, results: r.results });
    } catch (e: any) {
      setMsg({ text: e.message });
    }
    reload();
  };
  return (
    <div className="subject-gates">
      {board.subjectGates.map((g) => {
        const st = s.gates[g.name];
        return (
          <div key={g.name} className={`sgate gate-${st?.state}`}>
            <span title={g.files.join(', ')}>✋ {g.name}</span>
            {st?.state === 'approved' ? (
              <>
                <Badge kind="ok">approved</Badge>
                <button className="btn small ghost" onClick={() => act('/api/revoke', g.name)}>
                  Reopen
                </button>
              </>
            ) : (
              <>
                {st?.state === 'drifted' ? <Badge kind="warn">changed: {st.changed.join(', ')}</Badge> : <Badge kind="open">open</Badge>}
                <button className="btn small primary" onClick={() => act('/api/approve', g.name)}>
                  {g.label}
                </button>
              </>
            )}
          </div>
        );
      })}
      {msg ? (
        <div className="gate-msg">
          <p className="error-text">✗ {msg.text}</p>
          {msg.results?.map((r) => <CheckView key={r.check} result={r} />)}
        </div>
      ) : null}
    </div>
  );
}

export function BoardView() {
  const [board, setBoard] = useState<Board | null>(null);
  const [err, setErr] = useState('');
  const load = () => get<Board>('/api/board').then(setBoard, (e) => setErr(e.message));
  useEffect(() => {
    load();
  }, []);
  if (err) return <p className="error-text">✗ {err}</p>;
  if (!board) return <p className="muted">Loading…</p>;
  return (
    <div className="page">
      <p className="muted small">
        {board.channel} · content: <code>{board.root}</code>
      </p>
      {board.subjects.length === 0 ? <p>No subjects yet. Create one with the /shorts-subject skill in Claude Code.</p> : null}
      {board.subjects.map((s) => (
        <section key={s.id} className="subject">
          <h2>
            {s.title} <span className="muted small">({s.id})</span>
          </h2>
          <SubjectGates s={s} board={board} reload={load} />
          <div className="kanban">
            {board.stages.map((st) => {
              const eps = s.episodes.filter((e) => e.stage === st.id);
              return (
                <div key={st.id} className={`kcol ${eps.length ? '' : 'empty'}`}>
                  <div className="kcol-head">
                    {st.who.startsWith('you') ? '✋ ' : ''}
                    {st.label}
                    <span className="count">{eps.length}</span>
                  </div>
                  {eps.map((e) => (
                    <a key={e.ref} className="card" href={`#/ep/${encodeURIComponent(s.id)}/${encodeURIComponent(e.id)}`}>
                      <div className="card-id">{e.id.slice(0, 3)}</div>
                      <div className="card-title">{e.title}</div>
                      {st.who ? <div className="muted small">{st.who}</div> : null}
                      {e.flags.map((f, i) => (
                        <div key={i} className="flag">
                          ⚠ {f}
                        </div>
                      ))}
                    </a>
                  ))}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
