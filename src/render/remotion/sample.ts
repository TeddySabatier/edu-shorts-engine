// Minimal default props so the composition opens in Studio without input props.
import type { EpisodeProps } from './theme.tsx';

const words = (text: string, start: number, end: number) => {
  const ws = text.split(' ');
  const d = (end - start) / ws.length;
  return ws.map((t, i) => ({ text: t, start: start + i * d, end: start + (i + 1) * d }));
};

export const sampleProps: EpisodeProps = {
  brand: {
    name: 'Sample',
    colors: { background: '#0F1117', surface: '#1A1D27', text: '#F5F6FA', muted: '#8A90A2', accent: '#FFB020', kinds: { client: '#4C8DFF', cache: '#F97316', database: '#22C55E' } },
    fonts: { heading: 'Segoe UI, sans-serif', body: 'Segoe UI, sans-serif', mono: 'Consolas, monospace' },
    motion: { enterFrames: 12, stagger: 4 },
    safeZone: { top: 0.08, bottom: 0.2, left: 0.06, right: 0.14 },
  },
  episode: { id: '000', slug: 'sample', subject: 'sample', title: 'Sample', objective: 'Sample', series: { name: 'Sample series', number: 1 } },
  script: { lines: [{ id: 'L1', text: 'A sample hook line.', facts: [], kind: 'hook' }, { id: 'L2', text: 'Client reads the cache.', facts: [], kind: 'body' }] },
  scenes: {
    specVersion: 1,
    scenes: [
      { id: 'S1', lines: ['L1'], component: 'HookTitle', props: { kicker: 'Sample', title: 'A sample hook line' }, custom: false },
      { id: 'S2', lines: ['L2'], component: 'Diagram', props: { nodes: [{ id: 'c', label: 'Client', kind: 'client', col: 0, row: 1 }, { id: 'k', label: 'Cache', kind: 'cache', col: 2, row: 1 }], edges: [{ from: 'c', to: 'k', label: 'read' }], highlight: ['k'] }, custom: false },
    ],
  },
  timing: {
    source: 'proportional',
    total: 6,
    lines: [
      { id: 'L1', start: 0.1, end: 2.5, words: words('A sample hook line.', 0.1, 2.5) },
      { id: 'L2', start: 2.7, end: 5.9, words: words('Client reads the cache.', 2.7, 5.9) },
    ],
  },
};
