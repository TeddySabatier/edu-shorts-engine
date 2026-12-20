# Content repo (private)

Short educational videos made with the `edu-shorts-engine` pipeline. Run the CLI as `npx shorts <command>`; the guided app is `npx shorts app`.

- The process, stages and gates are in the engine: `node_modules/edu-shorts-engine/process/`.
- Each AI stage has a skill: /shorts-subject, /shorts-facts, /shorts-script, /shorts-scenes, /shorts-quiz, /shorts-metadata, /shorts-review. Use them; load only the one for the current step.
- Read `lessons.md` before any stage: HARD rules always apply.
- Never approve a gate (`shorts approve`): approvals are the human's.
- Never invent a quote or a source. Quotes are checked by code against the books.
- Never read whole books: use `npx shorts books search`. Use cheap subagents (model: haiku) for extraction.
- Never commit `.secrets/` or `library/`; never help remove DRM from a book.
