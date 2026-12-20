// The closed set of scene components: prop schemas, word budgets and one-line descriptions.
// Pure data (zod only) so Node checks and the Remotion bundle share it. The React side lives in
// remotion/components.tsx (`componentMap`), keyed by the same names.
import { z, type ZodTypeAny } from 'zod';

/** Max words of non-caption text visible at once (Mayer: keep the screen sparse). */
export const MAX_VISIBLE_WORDS = 7;

export const countWords = (s: string | undefined) => (s ?? '').trim().split(/\s+/).filter(Boolean).length;

const short = (max: number) => z.string().min(1).describe(`≤${max}w`).refine((s) => countWords(s) <= max, `at most ${max} words`);

export const HookTitleProps = z
  .object({
    title: short(7).describe('Big statement'),
    kicker: short(3).optional().describe('Small label above the title (topic name)'),
  })
  .strict();

export const KeyPointProps = z
  .object({
    text: short(7).describe('One short statement'),
    emphasis: z.string().optional().describe('A word/phrase of text shown in the accent colour'),
  })
  .strict()
  .refine((p) => !p.emphasis || p.text.toLowerCase().includes(p.emphasis.toLowerCase()), { message: 'emphasis must appear in text', path: ['emphasis'] });

export const DiagramNode = z
  .object({
    id: z.string().regex(/^[a-z0-9_-]+$/),
    label: short(2),
    kind: z.string().describe('client | service | database | cache | queue | external (colour from brand.kinds)'),
    col: z.number().int().min(0).max(2),
    row: z.number().int().min(0).max(4),
  })
  .strict();
export const DiagramEdge = z.object({ from: z.string(), to: z.string(), label: short(2).optional() }).strict();
export const DiagramProps = z
  .object({
    nodes: z.array(DiagramNode).min(2).max(6),
    edges: z.array(DiagramEdge).max(6).default([]).describe('In narration order: a data-flow dot travels each edge in turn'),
    highlight: z.array(z.string()).default([]).describe('Node ids drawn with the accent outline'),
  })
  .strict()
  .superRefine((p, ctx) => {
    const ids = new Set<string>();
    const cells = new Set<string>();
    p.nodes.forEach((n, i) => {
      if (ids.has(n.id)) ctx.addIssue({ code: 'custom', message: `duplicate node id ${n.id}`, path: ['nodes', i, 'id'] });
      ids.add(n.id);
      const cell = `${n.col},${n.row}`;
      if (cells.has(cell)) ctx.addIssue({ code: 'custom', message: `two nodes on cell col ${n.col} row ${n.row}`, path: ['nodes', i] });
      cells.add(cell);
    });
    const pairs = new Set<string>();
    p.edges.forEach((e, i) => {
      for (const k of ['from', 'to'] as const)
        if (!ids.has(e[k])) ctx.addIssue({ code: 'custom', message: `unknown node ${e[k]}`, path: ['edges', i, k] });
      if (e.from === e.to) ctx.addIssue({ code: 'custom', message: 'self edge', path: ['edges', i] });
      const key = `${e.from}>${e.to}`;
      if (pairs.has(key) && e.label) ctx.addIssue({ code: 'custom', message: `repeated edge ${key}: give the label only once`, path: ['edges', i, 'label'] });
      pairs.add(key);
    });
    p.highlight.forEach((h, i) => {
      if (!ids.has(h)) ctx.addIssue({ code: 'custom', message: `unknown node ${h}`, path: ['highlight', i] });
    });
  });

export const ComparisonProps = z
  .object({
    left: z.object({ title: short(2), items: z.array(short(3)).min(1).max(3) }).strict(),
    right: z.object({ title: short(2), items: z.array(short(3)).min(1).max(3) }).strict(),
    winner: z.enum(['left', 'right']).optional().describe('Side drawn with the accent colour'),
  })
  .strict();

export const SourceCardProps = z
  .object({
    source: z.string().describe('Canon source key'),
    locator: z.string().min(1).describe('chapter / section / page'),
    claim: short(6).optional().describe('What the source backs, ≤6 words'),
  })
  .strict();

export const OutroProps = z
  .object({
    next: short(4).optional().describe('Next episode teaser, e.g. "Write-through"'),
  })
  .strict();

export interface ComponentSpec {
  props: ZodTypeAny;
  maxWords: number;
  describe: string;
  /** Words of on-screen text the props produce (excluding captions, series tag, citations). */
  words: (props: any) => number;
}

export const components: Record<string, ComponentSpec> = {
  HookTitle: {
    props: HookTitleProps,
    maxWords: 7,
    describe: 'Opening statement in big type, optional small kicker. Use for the hook line.',
    words: (p) => countWords(p.title) + countWords(p.kicker),
  },
  KeyPoint: {
    props: KeyPointProps,
    maxWords: 7,
    describe: 'One short takeaway sentence; one word/phrase emphasised in accent.',
    words: (p) => countWords(p.text),
  },
  Diagram: {
    props: DiagramProps,
    maxWords: 7,
    describe: 'System diagram on a 3x5 grid (col 0-2, row 0-4); edges animate in order with a data-flow dot; highlight nodes.',
    words: (p) => p.nodes.reduce((a: number, n: any) => a + countWords(n.label), 0) + p.edges.reduce((a: number, e: any) => a + countWords(e.label), 0),
  },
  Comparison: {
    props: ComparisonProps,
    maxWords: 8,
    describe: 'Two columns (title + ≤3 short items each); optional winner side in accent.',
    words: (p) => [p.left, p.right].reduce((a: number, s: any) => a + countWords(s.title) + s.items.reduce((b: number, i: string) => b + countWords(i), 0), 0),
  },
  SourceCard: {
    props: SourceCardProps,
    maxWords: 6,
    describe: 'Citation card: book title, authors (from canon) and locator, with an optional short claim.',
    words: (p) => countWords(p.claim),
  },
  Outro: {
    props: OutroProps,
    maxWords: 4,
    describe: 'Closing card: series name + part number (automatic) and optional next-episode teaser.',
    words: (p) => countWords(p.next) + (p.next ? 1 : 0),
  },
};

/** Compact, token-efficient summary of a zod schema, e.g. `{title:str, kicker?:str}`. */
export function zodSummary(s: ZodTypeAny): string {
  const d: any = s._def;
  switch (d.typeName) {
    case 'ZodEffects': {
      const inner = d.schema._def;
      if (inner.typeName === 'ZodString' && /^≤\d+w$/.test(inner.description ?? '')) return `str${inner.description}`;
      return zodSummary(d.schema);
    }
    case 'ZodOptional':
      return zodSummary(d.innerType);
    case 'ZodDefault':
      return zodSummary(d.innerType);
    case 'ZodString':
      return 'str';
    case 'ZodNumber': {
      const min = d.checks.find((c: any) => c.kind === 'min')?.value;
      const max = d.checks.find((c: any) => c.kind === 'max')?.value;
      const int = d.checks.some((c: any) => c.kind === 'int');
      return (int ? 'int' : 'num') + (min != null || max != null ? `${min ?? ''}-${max ?? ''}` : '');
    }
    case 'ZodBoolean':
      return 'bool';
    case 'ZodEnum':
      return d.values.map((v: string) => `'${v}'`).join('|');
    case 'ZodArray': {
      const lim = d.maxLength ? `≤${d.maxLength.value}` : '';
      return `${zodSummary(d.type)}[${lim}]`;
    }
    case 'ZodObject': {
      const shape = d.shape();
      const parts = Object.entries(shape).map(([k, v]: [string, any]) => {
        const opt = v.isOptional() ? '?' : '';
        const desc = v.description ?? v._def?.innerType?.description;
        return `${k}${opt}:${zodSummary(v)}${desc ? ` /*${desc}*/` : ''}`;
      });
      return `{${parts.join(', ')}}`;
    }
    default:
      return String(d.typeName ?? 'any').replace(/^Zod/, '').toLowerCase();
  }
}
