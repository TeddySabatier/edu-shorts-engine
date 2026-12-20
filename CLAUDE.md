# edu-shorts-engine (public)

Reusable pipeline for short educational videos. TypeScript run through tsx (no build). CLI: `node bin/shorts.mjs` (`shorts` when installed).

- `src/core`: file formats (schemas.ts), content repo access, checks, gates (sha256 approvals), status (derived from files), lessons.
- `src/books`: EPUB/PDF ingest (pdf.ts: PDF.js, page numbers, header/watermark removal), local search, quote check. `src/render`: Remotion + scene checks + render checks. `src/audio`: takes, processing, timing. `src/youtube`: auth/upload/publish. `src/app`: local guided web app. `src/setup`: init-content, doctor.
- `skills/`: Claude Code skills copied into content repos. `process/process.md`: the process and its safeguards — update it when a stage changes.
- Test against `examples/demo-content` (made-up books and data only). Never put real book text, secrets or private content in this repo.
- Modules add CLI commands via `register(program)` in `src/<module>/cli.ts`.
