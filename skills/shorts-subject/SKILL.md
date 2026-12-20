---
name: shorts-subject
description: Set up a new subject for the shorts pipeline - charter, vetted book list (canon), state-of-the-art survey and episode map. Use when the user wants to start a new subject or edit its charter, canon or map.
---

# New subject

Work in the content repo. Read `lessons.md` first. Write files under `subjects/<id>/`; the user approves each in the app (charter → canon → map gates). Never approve gates yourself.

1. **Charter** `subject.yaml`: ask the user for audience, goals, scope in/out and series name if not given. Keep goals to 1–3 "can do" statements.
2. **Canon** `canon.yaml`: research on the web (subagents, in parallel) for candidate references:
   - syllabi/reading lists of top university courses,
   - books practitioners repeatedly recommend (talks, well-known engineers' lists),
   - curated community lists (awesome-lists, primers).
   For each candidate record the evidence URLs in `evidence.syllabi / practitioners / lists`. Keep a source only with evidence of **at least 2 of the 3 kinds** (the check enforces it). Use lateral reading: what do others say about this book? Note contested books in `why`.
   Fill edition, year, ISBN. Set `mode: auto` + `file:` only if the user has a DRM-free EPUB or a copyable PDF in `library/books/`; otherwise `mode: manual`. Never help remove DRM.
3. Ask the user to put the EPUB/PDF files in `library/books/`, then run `shorts books ingest`.
4. **Landscape** `landscape.md`: what existing channels/courses already cover (links), the gaps, the angle for this series. Short.
5. **Map** `map.yaml`: concepts with prerequisites (no cycles) and an ordered episode backlog. One objective per episode, phrased "After watching, you can …". Number episodes as a series from 001. Use the books' chapter titles (`library/index/<key>/meta.json`) to ground the map.
6. Run `shorts check subject <id>` and fix every error. Then tell the user to review and approve in the app (`shorts app`).
