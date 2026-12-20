---
name: shorts-metadata
description: Write the YouTube title, description, hashtags and pinned comment for one episode. Use after the script is locked, e.g. "/shorts-metadata 003".
---

# Metadata for an episode

Read `episode.yaml`, `script.yaml`, `facts.yaml`, `lessons.md` (area: metadata), and the metadata of the previous episodes for consistency.

Write `metadata.yaml`:
- `title`: ≤ 60 characters, the search keyword first, honest (no clickbait the video doesn't pay off).
- `description`: 2–3 sentences, keyword in the first line, mentions the series and part number. No links (not clickable in Shorts). Do NOT write sources: they are generated from the facts (`shorts sources <ep>`).
- `hashtags`: 3–5, specific (#systemdesign style).
- `playlist`: the series name.
- `pinnedComment`: one line saying it's simplified for 30 seconds and inviting corrections; the simplifications and sources are appended automatically.
Run `shorts check metadata <ep>`. Show the user the final description with `shorts sources <ep>`.
