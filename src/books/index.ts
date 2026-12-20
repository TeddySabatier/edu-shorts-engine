// Book preparation, done once per book, locally and for free:
//  EPUB or PDF -> chapters as plain text -> passages -> local full-text index.
// Copy-protected EPUBs and copy-restricted/password-protected PDFs are refused (never unlocked):
// use mode "manual" for those.
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { parse } from 'node-html-parser';
import MiniSearch from 'minisearch';
import type { Content } from '../core/content.ts';
import { readPdf, PAGE_MARK_RE } from './pdf.ts';
export { PdfProtectedError } from './pdf.ts';

export interface Chapter {
  n: number;
  title: string;
  text: string;
}
export interface Passage {
  id: string;
  chapter: number;
  chapterTitle: string;
  section: string;
  para: number;
  /** Printed page label (PDF only) where the passage starts. */
  page?: string;
  text: string;
}
export interface BookMeta {
  key: string;
  file: string;
  title?: string;
  format: 'epub' | 'pdf';
  pages?: number;
  chapters: { n: number; title: string; words: number; firstPage?: string }[];
  words: number;
  ingestedAt: string;
}

// Encryption algorithms that only obfuscate embedded fonts (not DRM).
const FONT_OBFUSCATION = ['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'];

export class DrmError extends Error {}

async function readEpub(file: string): Promise<{ title?: string; chapters: Chapter[] }> {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const enc = await zip.file('META-INF/encryption.xml')?.async('string');
  if (enc) {
    const algos = [...enc.matchAll(/Algorithm="([^"]+)"/g)].map((m) => m[1]);
    if (algos.some((a) => !FONT_OBFUSCATION.includes(a)) || (await zip.file('META-INF/rights.xml')))
      throw new DrmError(`${path.basename(file)} is copy-protected (DRM). It can't be read automatically: set mode: manual for this source and paste passages instead.`);
  }
  const container = await zip.file('META-INF/container.xml')!.async('string');
  const opfPath = /full-path="([^"]+)"/.exec(container)![1];
  const opf = parse(await zip.file(opfPath)!.async('string'));
  const base = path.posix.dirname(opfPath);
  const title = opf.querySelector('dc\\:title, title')?.text?.trim();
  const manifest = new Map<string, string>();
  for (const it of opf.querySelectorAll('item')) manifest.set(it.getAttribute('id')!, it.getAttribute('href')!);
  const chapters: Chapter[] = [];
  for (const ref of opf.querySelectorAll('itemref')) {
    const href = manifest.get(ref.getAttribute('idref')!);
    if (!href) continue;
    const f = zip.file(path.posix.normalize(path.posix.join(base, decodeURIComponent(href))));
    if (!f) continue;
    const doc = parse(await f.async('string'));
    doc.querySelectorAll('script,style,nav').forEach((n) => n.remove());
    const body = doc.querySelector('body') ?? doc;
    const heading = body.querySelector('h1,h2,h3')?.text?.replace(/\s+/g, ' ').trim();
    const text = body.structuredText.replace(/\u00ad/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (text.split(/\s+/).length < 40) continue; // covers, blank pages
    chapters.push({ n: chapters.length + 1, title: heading || `Part ${chapters.length + 1}`, text });
  }
  return { title, chapters };
}

function toPassages(chapters: Chapter[]): Passage[] {
  const out: Passage[] = [];
  for (const ch of chapters) {
    let section = ch.title;
    let buf: string[] = [];
    let para = 0;
    let page: string | undefined;
    let bufPage: string | undefined;
    const flush = () => {
      if (!buf.length) return;
      para++;
      out.push({ id: `${ch.n}.${para}`, chapter: ch.n, chapterTitle: ch.title, section, para, ...(bufPage ? { page: bufPage } : {}), text: buf.join('\n') });
      buf = [];
    };
    for (const line of ch.text.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const mark = PAGE_MARK_RE.exec(line);
      if (mark) {
        page = mark[1];
        continue;
      }
      if (!buf.length) bufPage = page;
      const isHeading = line.length < 80 && !/[.:;,?!]$/.test(line) && line.split(' ').length <= 10;
      if (isHeading) {
        flush();
        section = line;
        continue;
      }
      buf.push(line);
      if (buf.join(' ').split(/\s+/).length > 180) flush();
    }
    flush();
  }
  return out;
}

export async function ingestBook(content: Content, key: string, file: string): Promise<BookMeta> {
  const abs = path.isAbsolute(file) ? file : path.join(content.booksDir(), file);
  const isPdf = /\.pdf$/i.test(abs);
  const book = isPdf ? await readPdf(abs) : { ...(await readEpub(abs)), pages: undefined };
  const passages = toPassages(book.chapters);
  // Page markers only serve toPassages: the saved chapter text (used by the quote check) has none.
  const firstPage = (c: Chapter) => c.text.split('\n').map((l) => PAGE_MARK_RE.exec(l)?.[1]).find(Boolean);
  const chapters = book.chapters.map((c) => ({ ...c, firstPage: firstPage(c), text: c.text.split('\n').filter((l) => !PAGE_MARK_RE.test(l)).join('\n') }));
  const title = book.title;
  const dir = content.indexDir(key);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'chapters.json'), JSON.stringify(chapters));
  fs.writeFileSync(path.join(dir, 'passages.json'), JSON.stringify(passages));
  const meta: BookMeta = {
    key,
    file: path.relative(content.root, abs),
    title,
    format: isPdf ? 'pdf' : 'epub',
    ...(book.pages ? { pages: book.pages } : {}),
    chapters: chapters.map((c) => ({ n: c.n, title: c.title, words: c.text.split(/\s+/).length, ...(c.firstPage ? { firstPage: c.firstPage } : {}) })),
    words: chapters.reduce((s, c) => s + c.text.split(/\s+/).length, 0),
    ingestedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  return meta;
}

export function isIngested(content: Content, key: string) {
  return fs.existsSync(path.join(content.indexDir(key), 'passages.json'));
}
function passages(content: Content, key: string): Passage[] {
  return JSON.parse(fs.readFileSync(path.join(content.indexDir(key), 'passages.json'), 'utf8'));
}

export interface Hit extends Passage {
  key: string;
  score: number;
  locator: string;
}
/** Local full-text search across one or more books: only these passages are ever sent to an AI. */
export function searchBooks(content: Content, keys: string[], query: string, limit = 10): Hit[] {
  const all: (Passage & { key: string; uid: string })[] = [];
  for (const k of keys) if (isIngested(content, k)) for (const p of passages(content, k)) all.push({ ...p, key: k, uid: `${k}:${p.id}` });
  const ms = new MiniSearch({ idField: 'uid', fields: ['text', 'section', 'chapterTitle'], storeFields: ['uid'] });
  ms.addAll(all);
  const byId = new Map(all.map((p) => [p.uid, p]));
  return ms
    .search(query, { boost: { section: 2, chapterTitle: 1.5 }, fuzzy: 0.15, prefix: true, combineWith: 'OR' })
    .slice(0, limit)
    .map((r) => {
      const p = byId.get(r.id as string)!;
      return { ...p, score: Math.round(r.score * 10) / 10, locator: `"${p.chapterTitle}", § "${p.section}"${p.page ? `, p. ${p.page}` : ''}` };
    });
}

export function normalize(s: string) {
  return s
    .normalize('NFKC') // ligatures (ﬁ, ﬂ) from PDFs
    .toLowerCase()
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u00ad/g, '')
    .replace(/-\s*\n\s*/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

let cache = new Map<string, string>();
function fullText(content: Content, key: string) {
  if (!cache.has(key)) {
    const ch: Chapter[] = JSON.parse(fs.readFileSync(path.join(content.indexDir(key), 'chapters.json'), 'utf8'));
    cache.set(key, compact(ch.map((c) => c.text).join('\n')));
  }
  return cache.get(key)!;
}

/** Normalized text without spaces: tolerant of PDF line breaks, split words and broken hyphens. */
const compact = (s: string) => normalize(s).replace(/ /g, '');

/** Plain-code quote check: every part of the quote (split on …) must appear, in order, in the book. */
export function quoteFound(content: Content, key: string, quote: string): boolean {
  const text = fullText(content, key);
  let from = 0;
  for (const part of quote.split(/\.\.\.|…|\[\.\.\.\]/).map(compact).filter((p) => p.length > 0)) {
    const at = text.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}
