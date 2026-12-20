// Generates a made-up, DRM-free demo PDF book to test PDF ingest:
// bookmarks (outline), running header, page numbers, a "personal copy" watermark line on every page,
// and words hyphenated across lines. Usage: npx tsx scripts/make-demo-pdf.ts <out-dir>
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';

const outDir = process.argv[2] ?? 'examples/demo-content/library/books';
fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, 'demo-queues-handbook.pdf');

// Each paragraph is a list of visual lines, so line breaks (and hyphenation) are controlled exactly.
const chapters: { title: string; sections: { heading: string; paras: string[][] }[] }[] = [
  {
    title: 'Chapter 1 Message Queues',
    sections: [
      {
        heading: '1.1 Why queues exist',
        paras: [
          [
            'A message queue lets a producer hand work to a consumer without',
            'waiting for it. The producer writes a message and moves on; the',
            'consumer reads it when it has capacity. This decouples the two',
            'services in time, so a slow consumer no longer slows the producer.',
          ],
          [
            'Queues also absorb bursts. When traffic spikes, messages pile up',
            'in the queue instead of overwhelming the consumer, which keeps pro-',
            'cessing at its own steady pace until the backlog is drained.',
          ],
        ],
      },
      {
        heading: '1.2 Delivery guarantees',
        paras: [
          [
            'Most queues offer at-least-once delivery: a message is redelivered',
            'if the consumer does not acknowledge it in time. As a result, the',
            'same message can be processed twice, and consumers must be idem-',
            'potent to stay correct.',
          ],
          [
            'Exactly-once delivery is much harder to provide in a distri-',
            'buted system, because the acknowledgement itself can be lost.',
            'Systems that claim it usually combine at-least-once delivery with',
            'deduplication on the consumer side.',
          ],
        ],
      },
    ],
  },
  {
    title: 'Chapter 2 Backpressure',
    sections: [
      {
        heading: '2.1 When the queue keeps growing',
        paras: [
          [
            'A queue only helps if consumers eventually catch up. If messages',
            'arrive faster than they are processed for a long time, the queue',
            'grows without bound, latency rises, and memory runs out.',
          ],
          [
            'Backpressure is the signal that tells producers to slow down. It',
            'can be explicit, such as a rejected request, or implicit, such as',
            'a bounded buffer that blocks the producer when it is full.',
          ],
          [
            'Dropping work is sometimes the right answer: shedding low-priority',
            'requests keeps the system responsive for the requests that matter',
            'most, instead of failing slowly for everyone.',
          ],
        ],
      },
    ],
  },
];

const doc = new PDFDocument({ size: 'A5', margins: { top: 60, bottom: 60, left: 50, right: 50 }, bufferPages: true });
doc.info.Title = 'A Small Handbook of Queues (demo book)';
doc.pipe(fs.createWriteStream(file));

// Title page and a fake contents page (contents is skipped by ingest).
doc.font('Helvetica-Bold').fontSize(20).text('A Small Handbook of Queues', { align: 'center' });
doc.moveDown().font('Helvetica').fontSize(12).text('Demo Author (made up for tests)', { align: 'center' });
doc.addPage();
doc.outline.addItem('Contents');
doc.font('Helvetica-Bold').fontSize(16).text('Contents');
doc.font('Helvetica').fontSize(10);
for (const ch of chapters) doc.text(ch.title);

for (const ch of chapters) {
  doc.addPage();
  doc.outline.addItem(ch.title);
  doc.font('Helvetica-Bold').fontSize(16).text(ch.title);
  doc.moveDown(0.8);
  for (const sec of ch.sections) {
    doc.font('Helvetica-Bold').fontSize(12).text(sec.heading);
    doc.moveDown(0.4);
    doc.font('Helvetica').fontSize(10);
    for (const para of sec.paras) {
      if (doc.y > 480) doc.addPage();
      for (const line of para) doc.text(line, { lineGap: 2 });
      doc.moveDown(0.8);
    }
  }
}

// Running header, page number and per-copy watermark on every page except the title page.
const range = doc.bufferedPageRange();
for (let i = 1; i < range.count; i++) {
  doc.switchToPage(i);
  doc.font('Helvetica').fontSize(8);
  doc.text('A Small Handbook of Queues', 50, 30, { lineBreak: false });
  doc.text('Personal copy for Demo Reader (demo@example.com)', 50, 545, { lineBreak: false });
  doc.text(String(i + 1), 200, 560, { lineBreak: false });
}
doc.end();
console.log(`wrote ${file}`);
