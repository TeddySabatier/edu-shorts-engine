# The process

A subject-agnostic pipeline for ~30-second educational Shorts, sourced from vetted books, with quizzes.
✋ = human gate. Approving records a sha256 of each approved file (`gates.yaml`); if a file changes afterwards the gate is **drifted** and the stage reopens. Status is always derived from the files, never stored.

Issue levels: **error** blocks · **warn** shown · **review** must be looked at by you at the next gate.

## Foundations
- **Two repos**: public engine (this) and a private content repo (`shorts init-content`). The content repo depends on the engine; the engine never references content.
  - Secret-scan pre-commit hook in both repos; secrets, books and indexes are git-ignored.
- **Renderer**: Remotion behind our own compact scene file (`scenes.yaml`, `specVersion`), a closed component catalog with schemas, plus an escape hatch (`custom: true`, always reviewed).
- **Files are the source of truth**; the app (`shorts app`) is only a view and a set of buttons.
- **AI cost**: cheap model (Haiku) for bulk extraction; stronger model only for judgement (script fact-check, scene critic). Skills are short and loaded per stage.
- **`lessons.md`**: rules from your feedback, HARD/SOFT + area; never deleted, only superseded; read by every AI step.

## Once per subject  (`/shorts-subject`)
| Stage | Output | Safeguards | Who |
|---|---|---|---|
| Charter | `subject.yaml` | schema complete | ✋ `charter` |
| Book list | `canon.yaml` | each book has evidence of ≥ 2 of 3 kinds (university syllabi, practitioner recommendations, curated lists); edition/ISBN; readable source: DRM-free EPUB or copyable PDF (`auto`, quotes checked by code) or `manual` (you paste passages); copy-protected EPUBs and copy-restricted or password-protected PDFs are refused, never unlocked | ✋ `canon` |
| Book preparation | `library/index/` | `shorts books ingest`: EPUB or PDF → chapters (PDF bookmarks) → passages with page numbers (PDF) → local index, free, no AI; PDF running headers, page numbers and per-copy watermark lines are removed | automatic |
| Landscape | `landscape.md` | links checked | you read |
| Map | `map.yaml` | one objective per episode; prerequisites earlier; no cycles; numbered series | ✋ `map` |

## Per episode
| # | Stage | Output | Safeguards | Who |
|---|---|---|---|---|
| 1 | Facts (`/shorts-facts`) | `facts.yaml` | only retrieved passages go to the AI (`shorts books search`); quote found verbatim in the book **by code**; ≥ 2 books = agreed, else `single-source` (review); manual quotes (review); 3–6 facts; atomic statements; subject gates approved first | ✋ `facts` |
| 2 | Script (`/shorts-script`) | `script.yaml` | 70–90 words; hook first (≤ 12 words); every body line carries approved facts; no digits (spoken form + `display`); independent AI fact-check per line (`review/script-factcheck.md`) | ✋ `script` |
| 3 | Scene plan (`/shorts-scenes`) | `scenes.yaml` | schema + component props; every line covered in order; ≤ 7 words on screen; repetition vs previous episodes; custom scenes → review | automatic |
| 4 | Recording (app teleprompter) | `audio/takes/L*.wav` | per line: clipping, level, noise floor, pace (wpm), misread check (speech-to-text vs script, when whisper is installed) → retake prompt | 🎙 you read |
| 5 | Audio processing | `audio/voice.wav`, `timing.json`, `captions.srt` | trim, denoise, concat, loudness −14 LUFS / TP −1 measured; total ≤ 35 s; captions = script; **your voice sets the timing** | automatic |
| 6 | Render | `render/video.mp4`, `report.json`, `contact-sheet.png` | video length = audio length; no blank/frozen frames; layout probe at key frames (overlap, overflow, safe zones, min font, words on screen); caption reading speed; AI critic on the contact sheet vs brand + lessons; fix loop ≤ 5 tries → safe fallback template; failed attempts kept in `render/attempts/`; you're pulled in only if it still fails or for custom scenes | automatic |
| 7 | Quiz (`/shorts-quiz`) | `quiz.yaml` | 3–5 questions, each tied to a used fact, Bloom level; one correct answer; item-writing-flaw lint (all/none of the above, length cue, negative stem, duplicates, answer position) | approved at 9 |
| 8 | Metadata (`/shorts-metadata`) + upload | `metadata.yaml`, unlisted video | title ≤ 60 chars keyword first; 3–5 hashtags; no links; pinned comment states simplifications; **sources and simplifications generated from the facts used**; uploaded **unlisted** with captions and playlist; remote = local check | automatic |
| 9 | Final watch & publish | `gates.yaml` (`final`) | you watch the unlisted video on your phone, approve each quiz question, write notes (→ `feedback.md`, one click → `lessons.md`); approve → public + comment posted | ✋ `final` |
| — | Manual in Studio (~1 min) | | set "Related video", pin the comment | you |
| 10 | Review (+7 days, `/shorts-review`) | `review.md` | engaged views, viewed-vs-swiped vs your own earlier Shorts; quiz results; lessons only with your OK; judge the series after ~10 episodes / 30 days | you decide |

**Corrections**: if a fact is found wrong after publishing: mark it in `feedback.md`, post a pinned correction, fix the quiz, add a lesson.

**Inauthentic-content safety (YouTube monetization policy)**: a distinct idea per episode, your real voice, the repetition check, and the gate records as evidence of human editing.
