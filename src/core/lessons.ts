// lessons.md: rules learned from your feedback. Never deleted; a replaced rule is marked "superseded".
// Every AI reviewer (script, scenes critic, quiz) reads this file.
import fs from 'node:fs';
import type { Content, EpisodeDir } from './content.ts';

export interface LessonInput {
  text: string;
  hard: boolean;
  area: string;
  episode?: string;
}

const HEADER = `# Lessons

Rules learned from feedback. HARD = always applies; SOFT = preference.
Never delete a rule: mark it ~~superseded~~ and add the new one.

`;

export function addLesson(content: Content, l: LessonInput) {
  const f = content.lessonsFile();
  if (!fs.existsSync(f)) fs.writeFileSync(f, HEADER);
  const n = (fs.readFileSync(f, 'utf8').match(/^- \*\*R\d+/gm) ?? []).length + 1;
  const date = new Date().toISOString().slice(0, 10);
  fs.appendFileSync(f, `- **R${n}** [${l.hard ? 'HARD' : 'SOFT'}] [${l.area}] ${l.text.trim()} _(${date}${l.episode ? `, from ${l.episode}` : ''})_\n`);
  return `R${n}`;
}

export function addFeedback(ep: EpisodeDir, text: string, stage: string) {
  const f = ep.f('feedback.md');
  if (!fs.existsSync(f)) fs.writeFileSync(f, `# Feedback\n`);
  fs.appendFileSync(f, `\n- ${new Date().toISOString().slice(0, 16).replace('T', ' ')} [${stage}] ${text.trim()}`);
}
