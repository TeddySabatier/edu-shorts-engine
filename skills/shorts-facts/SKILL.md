---
name: shorts-facts
description: Extract the facts (with exact book quotes) for one episode of the shorts pipeline. Use when the user asks for facts for an episode, e.g. "/shorts-facts 003".
---

# Facts for an episode

Goal: 3–6 atomic facts that cover the episode objective, each backed by an exact quote from an approved book. **Never invent or paraphrase a quote**: the quote check is done by code against the book text.

1. Read `episode.yaml` (objective), the subject's `canon.yaml`, and `lessons.md` (area: facts).
2. Retrieve passages locally, never whole books: run 3–5 searches with different phrasings of the objective and its key terms:
   `shorts books search "<query>" -s <subject> -k 8 --json`
3. Extraction with a cheap model: launch ONE subagent with `model: haiku`, giving it only the objective and the retrieved passages (key, locator, text). Ask it for candidate facts as YAML: `statement` (one checkable claim, ≤ 30 words, in plain English), `sources[]` with `key`, `locator` (use the passage locator) and `quote` copied **verbatim** from the passage (≤ 40 words; join non-contiguous parts with …), and `simplifies` when the statement leaves something out.
4. Prefer facts supported by 2+ books (add the second book's quote when it says the same thing). Drop facts that don't serve the objective.
5. Write `facts.yaml`, run `shorts check facts <ep>`. If a quote is "not found", re-search and copy the exact wording; after 3 failed tries remove that source rather than guess.
6. Manual-mode books: ask the user to paste the passage and page; use their text as the quote.
7. Stop there. Tell the user what is single-source or manual (they must look at those) and to approve in the app. Never approve gates yourself.
