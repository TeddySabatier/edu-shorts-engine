---
name: shorts-script
description: Write and fact-check the ~30-second narration script for one episode of the shorts pipeline. Use after the facts gate is approved, e.g. "/shorts-script 003".
---

# Script for an episode

Requires the facts gate approved (`shorts episode-status <ep>`). Read `episode.yaml`, `facts.yaml`, `lessons.md` (area: script) and 1–2 scripts of earlier episodes of the series for voice consistency.

Write `script.yaml` (format: `lines[]` with `id` L1…, `text`, optional `display`, `facts[]`, `kind`):
- 70–90 words total (~30 s). One idea: the episode objective, nothing else.
- L1 `kind: hook`: ≤ 12 words, a question/tension the viewer feels in 2 seconds. No "In this video…".
- Body lines: one sentence each, ≤ 20 words, every one tagged with the fact ids it states. Nothing factual without a fact.
- Written to be **spoken by the user**: contractions, short words, no digits (write "ten K"; put "10K" in `display`), acronyms as said.
- Last line `kind: outro`: a payoff or series teaser, ≤ 10 words.

Then:
1. `shorts check script <ep>`; fix all errors.
2. Independent fact-check: launch a fresh subagent (default model) with ONLY facts.yaml and script.yaml. For each line it answers SUPPORTED / OVERSTATED / UNSUPPORTED with one sentence why. Rewrite any line not SUPPORTED. Save its verdicts to `review/script-factcheck.md`.
3. Tell the user to read it aloud once and lock it in the app.
