---
name: shorts-scenes
description: Plan the scenes (compact scene file) for one episode and run the render self-correction loop. Use after the script is locked, e.g. "/shorts-scenes 003".
---

# Scenes for an episode

Read `script.yaml`, `facts.yaml`, `lessons.md` (area: visual) and the component catalog: `shorts scenes catalog` (names, props, limits). Look at the component sequence of the previous 3 episodes (their `scenes.yaml`) and **vary the layout** (the check flags repetition).

Write `scenes.yaml` (`specVersion: 1`, `scenes[]`: `id`, `lines[]`, `component`, `props`). Rules: every script line covered once, in order; ≤ 7 words of on-screen text besides captions; prefer a Diagram for any flow; show a SourceCard for the main book once. `custom: true` only if no component fits (it always goes to the user).

Loop (max 5 attempts):
1. `shorts scenes check <ep>` → fix errors.
2. If `audio/voice.wav` exists: `shorts render <ep> --json`. Otherwise stop after step 1 and say rendering waits for the recording.
3. Read `render/report.json`; open `render/contact-sheet.png` and critique it against the brand and `lessons.md` HARD rules: overlaps, crowding, contrast, hierarchy, does each frame show what the line says?
4. Fix the scene file and repeat. Feed the exact error text back into your fix.
After 5 failed attempts run `shorts scenes fallback <ep> --force`, render, and tell the user. Previous failed attempts are kept in `render/attempts/`.
Only involve the user if it still fails, or for custom scenes; describe the problem in one line and point to the frame.
