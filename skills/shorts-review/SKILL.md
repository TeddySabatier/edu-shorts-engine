---
name: shorts-review
description: Review a published episode about a week after release - performance, quiz results, feedback - and propose lessons. Use e.g. "/shorts-review 003".
---

# Review an episode

Ask the user for the YouTube Studio numbers of this Short (engaged views, "viewed vs swiped away" %, average % viewed, subscribers gained) and any comments with corrections. Compare with the previous episodes' `review.md` files, not with generic benchmarks.
Write `review.md` in the episode: numbers, comparison, what the comments say, any factual correction needed (if so: mark it in feedback.md and propose a pinned correction).
Propose at most 3 lessons, each tagged HARD/SOFT and an area. Add them only after the user agrees: `shorts lesson "<text>" --area <area> [--hard] -e <ep>`.
Judge the whole series only after ~10 episodes or 30 days.
