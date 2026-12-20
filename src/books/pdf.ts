// PDF -> chapters of plain text, with page markers, for the same passages/index/quote pipeline as EPUB.
// Uses Mozilla PDF.js. Copy-restricted or password-protected PDFs are refused (never unlocked).
import fs from 'node:fs';
import path from 'node:path';
import { getDocument, PermissionFlag } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Chapter } from './index.ts';

export class PdfProtectedError extends Error {}

/** Marker line put in chapter text at each page start; toPassages reads it, and it is stripped before saving. */
export const PAGE_MARK = '\u27E6p:';
export const pageMark = (label: string) => `${PAGE_MARK}${label}\u27E7`;
export const PAGE_MARK_RE = /^\u27E6p:(.*)\u27E7$/;

interface Line {
  text: string;
  y: number;
  x0: number;
  x1: number;
  h: number;
}

type TextItem = { str: string; transform: number[]; width: number; height: number; hasEOL: boolean };

/** Group positioned text items into visual lines (top to bottom). */
function toLines(items: TextItem[]): Line[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    const x = it.transform[4];
    const y = it.transform[5];
    const h = Math.abs(it.transform[3]) || it.height || 10;
    if (cur && Math.abs(cur.y - y) <= h * 0.5) {
      const gap = x - cur.x1;
      const sep = cur.text && !cur.text.endsWith(' ') && !it.str.startsWith(' ') && gap > h * 0.15 ? ' ' : '';
      cur.text += sep + it.str;
      cur.x1 = Math.max(cur.x1, x + it.width);
      cur.h = Math.max(cur.h, h);
    } else {
      if (cur && cur.text.trim()) lines.push(cur);
      cur = { text: it.str, y, x0: x, x1: x + it.width, h };
    }
  }
  if (cur && cur.text.trim()) lines.push(cur);
  for (const l of lines) l.text = l.text.replace(/\s+/g, ' ').trim();
  // PDF y grows upwards: sort top to bottom
  return lines.filter((l) => l.text).sort((a, b) => b.y - a.y || a.x0 - b.x0);
}

/** Lines that repeat on many pages (running headers/footers, "personal copy for …" watermarks, page numbers). */
const shape = (s: string) => s.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
function repeatedShapes(pages: Line[][]): Set<string> {
  const edge = new Map<string, number>();
  const anywhere = new Map<string, number>();
  for (const lines of pages) {
    const seenEdge = new Set<string>();
    const seenAny = new Set<string>();
    lines.forEach((l, i) => {
      const s = shape(l.text);
      if (i < 2 || i >= lines.length - 2) seenEdge.add(s);
      seenAny.add(s);
    });
    for (const s of seenEdge) edge.set(s, (edge.get(s) ?? 0) + 1);
    for (const s of seenAny) anywhere.set(s, (anywhere.get(s) ?? 0) + 1);
  }
  const n = pages.length;
  const out = new Set<string>();
  if (n < 3) return out;
  for (const [s, c] of edge) if (c >= Math.max(3, n * 0.3)) out.add(s);
  for (const [s, c] of anywhere) if (c >= Math.max(3, n * 0.5) && s.length < 120) out.add(s);
  return out;
}

/** Join a page's visual lines into paragraphs (one paragraph per output line). */
function toParagraphs(lines: Line[]): string[] {
  if (!lines.length) return [];
  const gaps = lines.slice(1).map((l, i) => lines[i].y - l.y).filter((g) => g > 0).sort((a, b) => a - b);
  const lineGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : lines[0].h * 1.2;
  const right = Math.max(...lines.map((l) => l.x1));
  const left = Math.min(...lines.map((l) => l.x0));
  const width = right - left || 1;
  const paras: string[] = [];
  let buf = '';
  lines.forEach((l, i) => {
    const prev = lines[i - 1];
    let brk = !prev;
    if (prev) {
      const gap = prev.y - l.y;
      const prevShort = prev.x1 < left + width * 0.85;
      const indented = l.x0 > left + l.h * 0.8 && l.x0 - left < width * 0.3;
      const sizeChange = Math.abs(prev.h - l.h) > 0.5;
      brk = gap > lineGap * 1.35 || sizeChange || (prevShort && /[.:?!"')\]]$/.test(prev.text)) || (indented && /[.:?!"')\]]$/.test(prev.text));
      if (prevShort && !/[.:;,?!-]$/.test(prev.text) && prev.text.split(' ').length <= 12) brk = true; // heading line
    }
    if (brk) {
      if (buf) paras.push(buf);
      buf = l.text;
    } else if (/[a-z]-$/.test(buf) && /^[a-z]/.test(l.text)) {
      buf = buf.slice(0, -1) + l.text; // de-hyphenate a word broken across lines
    } else {
      buf += ' ' + l.text;
    }
  });
  if (buf) paras.push(buf);
  return paras;
}

const SKIP_TITLES = /^(contents|table of contents|index|bibliography|references|list of figures|list of tables)$/i;

export async function readPdf(file: string): Promise<{ title?: string; chapters: Chapter[]; pages: number }> {
  const data = new Uint8Array(fs.readFileSync(file));
  const name = path.basename(file);
  const task = getDocument({ data, verbosity: 0, disableFontFace: true, useSystemFonts: false });
  let doc;
  try {
    doc = await task.promise;
  } catch (e: any) {
    if (e?.name === 'PasswordException')
      throw new PdfProtectedError(`${name} is password-protected. It can't be read automatically: set mode: manual for this source and paste passages instead.`);
    throw e;
  }
  const perms = await doc.getPermissions();
  if (perms && !perms.has(PermissionFlag.COPY))
    throw new PdfProtectedError(`${name} forbids copying text (copy-restricted PDF). It can't be read automatically: set mode: manual for this source and paste passages instead.`);

  const meta = await doc.getMetadata().catch(() => null);
  const title = ((meta?.info as any)?.Title as string | undefined)?.trim() || undefined;
  const labels = (await doc.getPageLabels().catch(() => null)) as string[] | null;
  const label = (i: number) => labels?.[i]?.trim() || String(i + 1);

  const pageLines: Line[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    pageLines.push(toLines(tc.items as TextItem[]));
    page.cleanup();
  }
  const drop = repeatedShapes(pageLines);
  const isNoise = (t: string) => drop.has(shape(t)) || /^[\divxlc]+$/i.test(t.trim());
  // Running headers that change per section ("7.2. CONSISTENCY MODELS 397"): a top or bottom line
  // that starts or ends with the page's own number.
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isRunningHead = (t: string, i: number, n: number, pageNo: string) =>
    (i < 2 || i >= n - 2) && new RegExp(`^${esc(pageNo)}\\b|\\b${esc(pageNo)}$`).test(t.trim());
  const pageParas = pageLines.map((lines, p) =>
    toParagraphs(lines.filter((l, i) => !isNoise(l.text) && !isRunningHead(l.text, i, lines.length, label(p)))),
  );

  // Chapter starts: top-level outline (bookmarks) when present, else blocks of 20 pages.
  let starts: { title: string; page: number }[] = [];
  const outline = await doc.getOutline().catch(() => null);
  if (outline?.length) {
    for (const o of outline) {
      try {
        const dest = typeof o.dest === 'string' ? await doc.getDestination(o.dest) : o.dest;
        if (!dest || typeof dest[0] !== 'object') continue;
        const page = await doc.getPageIndex(dest[0] as any);
        starts.push({ title: o.title.replace(/\s+/g, ' ').trim(), page });
      } catch {
        /* unresolved bookmark: skip */
      }
    }
    starts.sort((a, b) => a.page - b.page);
    // Letter bookmarks (A, B, … in an index or glossary) belong to the part before them,
    // and several bookmarks on one page share that page: keep the first.
    starts = starts.filter((s) => s.title.length > 2);
    starts = starts.filter((s, i) => i === 0 || s.page !== starts[i - 1].page);
  }
  if (!starts.length) for (let p = 0; p < doc.numPages; p += 20) starts.push({ title: `Pages ${label(p)}–${label(Math.min(p + 19, doc.numPages - 1))}`, page: p });

  const chapters: Chapter[] = [];
  starts.forEach((s, i) => {
    if (SKIP_TITLES.test(s.title)) return;
    const end = i + 1 < starts.length ? starts[i + 1].page : doc.numPages;
    const parts: string[] = [];
    let words = 0;
    for (let p = s.page; p < Math.max(end, s.page + 1) && p < doc.numPages; p++) {
      parts.push(pageMark(label(p)));
      for (const para of pageParas[p]) {
        parts.push(para);
        words += para.split(/\s+/).length;
      }
    }
    if (words < 40) return; // cover, blank or image-only pages
    chapters.push({ n: chapters.length + 1, title: s.title, text: parts.join('\n') });
  });
  if (!chapters.length)
    throw new Error(`${name}: no text found. It may be a scanned (image-only) PDF; set mode: manual for this source.`);
  const pages = doc.numPages;
  await task.destroy();
  return { title, chapters, pages };
}
