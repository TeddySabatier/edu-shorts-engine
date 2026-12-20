import { useEffect, useState } from 'react';
import { get } from './api.ts';
import { Markdown } from './ui.tsx';

export function LessonsView() {
  const [md, setMd] = useState<string | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    get<{ markdown: string }>('/api/lessons').then((r) => setMd(r.markdown), (e) => setErr(e.message));
  }, []);
  if (err) return <p className="error-text">✗ {err}</p>;
  if (md === null) return <p className="muted">Loading…</p>;
  return (
    <div className="page narrow">
      <p className="muted small">lessons.md: every AI reviewer reads these rules. Add new ones from the Notes box of an episode.</p>
      {md.trim() ? <Markdown text={md} /> : <p className="muted">No lessons yet.</p>}
    </div>
  );
}
