---
name: shorts-quiz
description: Write the 3-5 question quiz for one episode of the shorts pipeline. Use after the script is locked, e.g. "/shorts-quiz 003".
---

# Quiz for an episode

Read `facts.yaml`, `script.yaml` (only facts actually used), `lessons.md` (area: quiz).

Write `quiz.yaml`: 3–5 questions, each `fact` = one used fact id, `bloom` level (mix: at least one `apply` or higher), `stem`, 3–4 `options`, `answer` (index), `explanation` (one sentence, cites the idea).
Item-writing rules: one clearly correct answer; distractors are **real misconceptions** about this topic, same length and grammar as the answer; no "all/none of the above", no "both", no negative stems, no trick wording; vary the answer position.
Run `shorts check quiz <ep>` and fix every error and warning you can. The user approves each question at the final watch.
