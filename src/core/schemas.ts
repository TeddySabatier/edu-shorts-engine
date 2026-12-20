// File formats of a content repo. Every file a stage produces is YAML/JSON validated here.
// Bump SPEC_VERSION when a format changes incompatibly, and add a migration in migrations.ts.
import { z } from 'zod';

export const SPEC_VERSION = 1;

const id = (re: RegExp, what: string) => z.string().regex(re, `${what} must match ${re}`);

// ---------- content repo config (shorts.config.yaml) ----------
export const Config = z.object({
  channel: z.object({ name: z.string().default('My channel') }).default({}),
  brand: z.string().default('brand/brand.json'),
  youtube: z
    .object({
      clientSecret: z.string().default('.secrets/client_secret.json'),
      token: z.string().default('.secrets/youtube-token.json'),
      uploadPrivacy: z.enum(['private', 'unlisted']).default('unlisted'),
      categoryId: z.string().default('27'), // Education
    })
    .default({}),
  render: z
    .object({
      browserExecutable: z.string().optional(), // use an installed Chrome if the headless download is blocked
      concurrency: z.number().int().positive().optional(),
    })
    .default({}),
  targets: z
    .object({
      maxDurationSec: z.number().default(35),
      minWords: z.number().default(70),
      maxWords: z.number().default(90),
      factsMin: z.number().default(3),
      factsMax: z.number().default(6),
    })
    .default({}),
});
export type Config = z.infer<typeof Config>;

// ---------- brand (brand/brand.json) ----------
export const Brand = z.object({
  name: z.string(),
  colors: z.object({
    background: z.string(),
    surface: z.string(),
    text: z.string(),
    muted: z.string(),
    accent: z.string(),
    kinds: z.record(z.string()).default({}), // node kind -> colour (client, service, database, queue, cache, external…)
  }),
  fonts: z.object({ heading: z.string(), body: z.string(), mono: z.string() }),
  motion: z.object({ enterFrames: z.number().int().default(12), stagger: z.number().int().default(4) }).default({}),
  safeZone: z
    .object({ top: z.number().default(0.08), bottom: z.number().default(0.2), left: z.number().default(0.06), right: z.number().default(0.14) })
    .default({}),
});
export type Brand = z.infer<typeof Brand>;

// ---------- subject level ----------
export const Subject = z.object({
  id: id(/^[a-z0-9-]+$/, 'subject id'),
  title: z.string(),
  audience: z.string(),
  goals: z.array(z.string()).min(1),
  scope: z.object({ in: z.array(z.string()).min(1), out: z.array(z.string()).default([]) }),
  series: z.string().describe('Series / playlist name shown on YouTube'),
});
export type Subject = z.infer<typeof Subject>;

export const CanonSource = z.object({
  key: id(/^[a-z0-9-]+$/, 'source key'),
  title: z.string(),
  authors: z.array(z.string()).min(1),
  year: z.number().int().optional(),
  edition: z.string().optional(),
  publisher: z.string().optional(),
  isbn: z.string().optional(),
  url: z.string().optional(),
  evidence: z.object({
    syllabi: z.array(z.string()).default([]),
    practitioners: z.array(z.string()).default([]),
    lists: z.array(z.string()).default([]),
  }),
  // 'auto' = DRM-free EPUB or copyable PDF in library/books/<file>, quotes checked by code.
  // 'manual' = you paste passages; quotes are confirmed by you at the facts gate.
  mode: z.enum(['auto', 'manual']).default('auto'),
  file: z.string().optional(),
  why: z.string().optional(),
});
export type CanonSource = z.infer<typeof CanonSource>;
export const Canon = z.object({ sources: z.array(CanonSource).min(1) });
export type Canon = z.infer<typeof Canon>;

export const EpisodePlan = z.object({
  id: id(/^\d{3}$/, 'episode id'),
  slug: id(/^[a-z0-9-]+$/, 'slug'),
  title: z.string(),
  objective: z.string().describe('One learning objective: "After watching, you can …"'),
  concepts: z.array(z.string()).default([]),
  prerequisites: z.array(z.string()).default([]), // episode ids
});
export const SubjectMap = z.object({
  concepts: z.array(z.object({ id: z.string(), title: z.string(), prerequisites: z.array(z.string()).default([]) })).default([]),
  episodes: z.array(EpisodePlan).min(1),
});
export type SubjectMap = z.infer<typeof SubjectMap>;

// ---------- episode level ----------
export const Episode = z.object({
  id: id(/^\d{3}$/, 'episode id'),
  slug: z.string(),
  subject: z.string(),
  title: z.string(),
  objective: z.string(),
  series: z.object({ name: z.string(), number: z.number().int().positive() }),
});
export type Episode = z.infer<typeof Episode>;

export const SourceRef = z.object({
  key: z.string(),
  locator: z.string().describe('chapter / section / page'),
  quote: z.string().min(1).describe('Exact passage from the book (short). Use … to join non-contiguous parts.'),
});
export const Fact = z.object({
  id: id(/^F\d+$/, 'fact id'),
  statement: z.string().min(5),
  sources: z.array(SourceRef).min(1),
  simplifies: z.string().optional().describe('What this statement leaves out, for the pinned comment'),
});
export type Fact = z.infer<typeof Fact>;
export const Facts = z.object({ facts: z.array(Fact).min(1) });
export type Facts = z.infer<typeof Facts>;

export const ScriptLine = z.object({
  id: id(/^L\d+$/, 'line id'),
  text: z.string().min(1).describe('What you say, numbers and acronyms written as spoken ("ten K")'),
  display: z.string().optional().describe('On-screen/caption version when it differs ("10K")'),
  facts: z.array(z.string()).default([]),
  kind: z.enum(['hook', 'body', 'outro']).default('body'),
});
export type ScriptLine = z.infer<typeof ScriptLine>;
export const Script = z.object({ lines: z.array(ScriptLine).min(2) });
export type Script = z.infer<typeof Script>;

export const Scene = z.object({
  id: z.string(),
  lines: z.array(z.string()).min(1),
  component: z.string(),
  props: z.record(z.unknown()).default({}),
  custom: z.boolean().default(false).describe('true = escape hatch, always flagged for review'),
});
export type Scene = z.infer<typeof Scene>;
export const Scenes = z.object({ specVersion: z.literal(SPEC_VERSION), scenes: z.array(Scene).min(1) });
export type Scenes = z.infer<typeof Scenes>;

export const Word = z.object({ text: z.string(), start: z.number(), end: z.number() });
export const Timing = z.object({
  source: z.enum(['proportional', 'whisper']),
  total: z.number(),
  lines: z.array(z.object({ id: z.string(), start: z.number(), end: z.number(), words: z.array(Word) })),
});
export type Timing = z.infer<typeof Timing>;

export const Question = z.object({
  id: id(/^Q\d+$/, 'question id'),
  fact: z.string(),
  bloom: z.enum(['remember', 'understand', 'apply', 'analyze', 'evaluate']),
  stem: z.string(),
  options: z.array(z.string()).min(3).max(5),
  answer: z.number().int().min(0),
  explanation: z.string(),
});
export type Question = z.infer<typeof Question>;
export const Quiz = z.object({ questions: z.array(Question).min(1) });
export type Quiz = z.infer<typeof Quiz>;

export const Metadata = z.object({
  title: z.string(),
  description: z.string().describe('Human part only; sources are appended automatically'),
  hashtags: z.array(z.string()),
  playlist: z.string().optional(),
  pinnedComment: z.string().describe('Must mention what is simplified; sources are appended automatically'),
  youtube: z
    .object({
      videoId: z.string(),
      privacy: z.enum(['private', 'unlisted', 'public']),
      uploadedAt: z.string(),
      url: z.string(),
      captions: z.boolean().default(false),
      playlistItem: z.string().optional(),
      playlistId: z.string().optional(),
      commentId: z.string().optional(),
    })
    .optional(),
});
export type Metadata = z.infer<typeof Metadata>;

// ---------- gates (gates.yaml, written by the engine only) ----------
export const GateRecord = z.object({
  approvedAt: z.string(),
  files: z.record(z.string()), // relative path -> sha256
  note: z.string().optional(),
});
export const Gates = z.record(GateRecord);
export type Gates = z.infer<typeof Gates>;
