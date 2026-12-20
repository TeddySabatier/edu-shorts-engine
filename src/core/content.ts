// Locating and reading/writing a content repo. The engine never hard-codes a content path:
// it uses SHORTS_CONTENT, or walks up from the current folder to find shorts.config.yaml.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { z } from 'zod';
import * as S from './schemas.ts';

export const CONFIG_FILE = 'shorts.config.yaml';

export function findContentRoot(start = process.cwd()): string {
  if (process.env.SHORTS_CONTENT) return path.resolve(process.env.SHORTS_CONTENT);
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, CONFIG_FILE))) return dir;
    const up = path.dirname(dir);
    if (up === dir) throw new Error(`No ${CONFIG_FILE} found from ${start}. Run inside a content repo or set SHORTS_CONTENT.`);
    dir = up;
  }
}

export class ValidationError extends Error {
  constructor(public file: string, public issues: string[]) {
    super(`${file}:\n  - ${issues.join('\n  - ')}`);
  }
}

export function readYaml<T extends z.ZodTypeAny>(file: string, schema: T): z.infer<T> {
  const raw = YAML.parse(fs.readFileSync(file, 'utf8')) ?? {};
  const r = schema.safeParse(raw);
  if (!r.success) throw new ValidationError(file, r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`));
  return r.data;
}
export function readYamlIf<T extends z.ZodTypeAny>(file: string, schema: T): z.infer<T> | undefined {
  return fs.existsSync(file) ? readYaml(file, schema) : undefined;
}
export function writeYaml(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify(data, { lineWidth: 0 }));
}
export function readJson<T extends z.ZodTypeAny>(file: string, schema: T): z.infer<T> {
  const r = schema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!r.success) throw new ValidationError(file, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return r.data;
}

export class Content {
  readonly root: string;
  readonly config: S.Config;
  constructor(root = findContentRoot()) {
    this.root = root;
    this.config = readYaml(path.join(root, CONFIG_FILE), S.Config);
  }
  p(...parts: string[]) {
    return path.join(this.root, ...parts);
  }
  brand(): S.Brand {
    return readJson(this.p(this.config.brand), S.Brand);
  }
  lessonsFile() {
    return this.p('lessons.md');
  }
  booksDir() {
    return this.p('library', 'books');
  }
  indexDir(key: string) {
    return this.p('library', 'index', key);
  }
  subjects(): string[] {
    const d = this.p('subjects');
    if (!fs.existsSync(d)) return [];
    return fs.readdirSync(d).filter((n) => fs.existsSync(path.join(d, n, 'subject.yaml')));
  }
  subject(id: string) {
    return new SubjectDir(this, id);
  }
  /** Find an episode by "001", "001-slug" or "subject/001". */
  episode(ref: string): EpisodeDir {
    const [subj, ep] = ref.includes('/') ? ref.split('/') : [undefined, ref];
    for (const s of subj ? [subj] : this.subjects()) {
      const sd = this.subject(s);
      const hit = sd.episodeIds().find((e) => e === ep || e.startsWith(ep + '-'));
      if (hit) return new EpisodeDir(this, s, hit);
    }
    throw new Error(`Episode not found: ${ref}`);
  }
}

export class SubjectDir {
  constructor(public content: Content, public id: string) {}
  get dir() {
    return this.content.p('subjects', this.id);
  }
  f(name: string) {
    return path.join(this.dir, name);
  }
  subject() {
    return readYaml(this.f('subject.yaml'), S.Subject);
  }
  canon() {
    return readYamlIf(this.f('canon.yaml'), S.Canon);
  }
  map() {
    return readYamlIf(this.f('map.yaml'), S.SubjectMap);
  }
  episodeIds(): string[] {
    const d = this.f('episodes');
    if (!fs.existsSync(d)) return [];
    return fs.readdirSync(d).filter((n) => /^\d{3}-/.test(n)).sort();
  }
  episodes() {
    return this.episodeIds().map((e) => new EpisodeDir(this.content, this.id, e));
  }
}

export class EpisodeDir {
  constructor(public content: Content, public subjectId: string, public folder: string) {}
  get dir() {
    return this.content.p('subjects', this.subjectId, 'episodes', this.folder);
  }
  get ref() {
    return `${this.subjectId}/${this.folder}`;
  }
  f(...parts: string[]) {
    return path.join(this.dir, ...parts);
  }
  has(...parts: string[]) {
    return fs.existsSync(this.f(...parts));
  }
  subject() {
    return this.content.subject(this.subjectId);
  }
  episode() {
    return readYaml(this.f('episode.yaml'), S.Episode);
  }
  facts() {
    return readYamlIf(this.f('facts.yaml'), S.Facts);
  }
  script() {
    return readYamlIf(this.f('script.yaml'), S.Script);
  }
  scenes() {
    return readYamlIf(this.f('scenes.yaml'), S.Scenes);
  }
  quiz() {
    return readYamlIf(this.f('quiz.yaml'), S.Quiz);
  }
  metadata() {
    return readYamlIf(this.f('metadata.yaml'), S.Metadata);
  }
  timing(): S.Timing | undefined {
    return this.has('audio', 'timing.json') ? readJson(this.f('audio', 'timing.json'), S.Timing) : undefined;
  }
  takeFile(lineId: string) {
    return this.f('audio', 'takes', `${lineId}.wav`);
  }
  videoFile() {
    return this.f('render', 'video.mp4');
  }
}
