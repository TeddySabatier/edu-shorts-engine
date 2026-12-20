# edu-shorts-engine

A reusable, **source-grounded** pipeline for ~30-second educational videos (YouTube Shorts): vetted books → facts with exact quotes → script → your own voice → animated video → quiz → upload. Any subject; AI does the heavy lifting, you approve at a few gates.

- **Grounded**: every sentence of the script points to a fact, every fact to an exact quote that code finds in the book.
- **Guided**: a local app walks you through each stage, with a teleprompter for recording.
- **Safe by default**: automatic checks at every stage, human gates with file fingerprints, a lessons file the AI reads every time.
- **No lock-in**: plain YAML files are the source of truth; the renderer sits behind our own scene format.

See [process/process.md](process/process.md) for every stage and safeguard.

## Quick start

Requirements: Node 22+, ffmpeg, git. Windows, macOS or Linux.

```bash
git clone <this repo> edu-shorts-engine && cd edu-shorts-engine && npm install
node bin/shorts.mjs init-content ../my-shorts-content --name "My channel"
cd ../my-shorts-content && npm install
npx shorts doctor
npx shorts app          # http://127.0.0.1:4321
```

Then in Claude Code, inside the content repo: `/shorts-subject` to set up a subject, `/shorts-facts 001`, `/shorts-script 001`, … The app shows the next command at each stage.

Try the demo (made-up books):

```bash
cd examples/demo-content
npx tsx ../../scripts/make-demo-epub.ts library/books
npx tsx ../../scripts/make-demo-pdf.ts library/books
node ../../bin/shorts.mjs books ingest
node ../../bin/shorts.mjs status
```

## Commands (main ones)

| Command | What it does |
|---|---|
| `shorts status` | Board of subjects and episodes, with flags |
| `shorts app` | Guided local app |
| `shorts books ingest` / `books search "<q>"` | Prepare books locally / find passages |
| `shorts check <facts\|script\|quiz\|metadata\|all> <ep>` · `check subject <s>` | Automatic checks |
| `shorts approve <ep\|subject> <gate>` | Human approval (records file fingerprints) |
| `shorts scenes check\|fallback\|catalog`, `shorts render <ep>` | Scenes and rendering |
| `shorts audio process <ep>` | Audio cleanup, loudness, timing, captions |
| `shorts youtube auth`, `shorts upload <ep>`, `shorts publish <ep>` | YouTube ([setup](docs/youtube-setup.md)) |
| `shorts lesson "<rule>" --area visual [--hard]` | Add a rule to lessons.md |

## Licence

MIT. Rendering uses Remotion, which has its own licence (free for individuals and companies up to 3 people): see [NOTICE.md](NOTICE.md).
