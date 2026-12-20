// Builds two small, made-up, DRM-free EPUBs for the demo content (no real book text is shipped).
// Usage: npx tsx scripts/make-demo-epub.ts <out-dir>
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

interface Book {
  file: string;
  title: string;
  author: string;
  chapters: { title: string; paras: (string | { h: string })[] }[];
}

const BOOKS: Book[] = [
  {
    file: 'demo-caching-notes.epub',
    title: 'Notes on Caching (demo book)',
    author: 'Demo Author',
    chapters: [
      {
        title: 'Chapter 1: Why Caches Exist',
        paras: [
          'Reading from main storage is slow compared with reading from memory. A cache keeps a copy of frequently used data close to the code that needs it, so that most reads never touch the slower store.',
          { h: 'Hit and miss' },
          'When the requested item is in the cache we call it a hit. When it is absent we call it a miss, and the application must fetch the item from the underlying store.',
        ],
      },
      {
        title: 'Chapter 2: The Cache-Aside Pattern',
        paras: [
          'In the cache-aside pattern the application, not the cache, is responsible for loading data. On a read, the application first looks in the cache. On a miss it reads the item from the database, then writes it into the cache before returning it.',
          { h: 'Writes and invalidation' },
          'On a write, the application updates the database and then invalidates the cached entry, so the next read loads the fresh value. Deleting the entry is usually safer than updating it in place.',
          { h: 'Trade-offs' },
          'Cache-aside only caches data that is actually requested, which keeps the cache small. The price is that the first read of every item is a miss and pays the full cost of the database call.',
        ],
      },
    ],
  },
  {
    file: 'demo-systems-handbook.epub',
    title: 'A Small Systems Handbook (demo book)',
    author: 'Another Demo Author',
    chapters: [
      {
        title: 'Chapter 5: Caching Strategies',
        paras: [
          'Several strategies exist for keeping a cache in front of a database. With lazy loading, also called cache-aside, data is placed in the cache only after a miss, when the application has read it from the database.',
          'Because nothing is loaded in advance, a cold cache produces a burst of misses, and each miss adds latency to that request.',
          { h: 'Stale data' },
          'Any cache can serve stale data. Setting a time to live on every entry bounds how long a stale value can survive, even if an invalidation is lost.',
        ],
      },
    ],
  },
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

async function build(b: Book, out: string) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  const items = b.chapters.map((_, i) => `<item id="c${i + 1}" href="c${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const spine = b.chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('');
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${b.file}</dc:identifier><dc:title>${esc(b.title)}</dc:title><dc:creator>${esc(b.author)}</dc:creator><dc:language>en</dc:language></metadata><manifest>${items}</manifest><spine>${spine}</spine></package>`);
  b.chapters.forEach((c, i) => {
    const body = c.paras.map((p) => (typeof p === 'string' ? `<p>${esc(p)}</p>` : `<h2>${esc(p.h)}</h2>`)).join('\n');
    zip.file(`OEBPS/c${i + 1}.xhtml`, `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${esc(c.title)}</title></head><body><h1>${esc(c.title)}</h1>\n${body}</body></html>`);
  });
  fs.writeFileSync(path.join(out, b.file), await zip.generateAsync({ type: 'nodebuffer' }));
}

const out = process.argv[2] ?? '.';
fs.mkdirSync(out, { recursive: true });
for (const b of BOOKS) await build(b, out);
console.log(`Wrote ${BOOKS.length} demo EPUBs to ${out}`);
