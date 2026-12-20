// `shorts` command line. Core commands live here; each module (render, audio, youtube, app)
// adds its own commands through a `register(program)` export.
import fs from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { Content, writeYaml } from '../core/content.ts';
import { formatResult, type CheckResult } from '../core/issues.ts';
import * as K from '../core/checks.ts';
import { EPISODE_GATES, SUBJECT_GATES, GateBlocked, approve, revoke } from '../core/gates.ts';
import { STAGES, board, episodeStatus } from '../core/status.ts';
import { ingestBook, searchBooks } from '../books/index.ts';
import * as lessons from '../core/lessons.ts';

export const program = new Command('shorts').description('Source-grounded short educational videos').showHelpAfterError();

const content = () => new Content();
const print = (rs: CheckResult[]) => {
  for (const r of rs) console.log(formatResult(r));
  if (rs.some((r) => !r.ok)) process.exitCode = 1;
};

program
  .command('status')
  .description('Board: every subject and episode with its stage and flags')
  .option('--json')
  .action((o) => {
    const b = board(content());
    if (o.json) return console.log(JSON.stringify(b, null, 2));
    for (const s of b) {
      const g = Object.entries(s.gates).map(([n, x]) => `${n}:${x.state}`).join(' ');
      console.log(`\n■ ${s.title} (${s.id})  [${g}]`);
      for (const e of s.episodes) {
        const st = STAGES.find((x) => x.id === e.stage)!;
        console.log(`  ${e.id.padEnd(34)} ${st.label}${st.who ? ` (${st.who})` : ''}`);
        for (const f of e.flags) console.log(`      ⚠ ${f}`);
      }
    }
  });

const check = program.command('check').description('Run the automatic checks of a stage');
check.command('subject <subject>').action((s) => {
  const sd = content().subject(s);
  print([K.checkCharter(sd), K.checkCanon(sd), K.checkMap(sd)]);
});
for (const [name, fn] of Object.entries({ facts: K.checkFacts, script: K.checkScript, quiz: K.checkQuiz, metadata: K.checkMetadata })) {
  check.command(`${name} <episode>`).action((e) => print([fn(content().episode(e))]));
}
check
  .command('all <episode>')
  .description('All text checks of an episode')
  .action((e) => {
    const ep = content().episode(e);
    print([K.checkFacts(ep), K.checkScript(ep), K.checkQuiz(ep), K.checkMetadata(ep)]);
  });

program
  .command('approve <target> <gate>')
  .description(`Record a human approval. Episode gates: ${EPISODE_GATES.map((g) => g.name).join(', ')}; subject gates: ${SUBJECT_GATES.map((g) => g.name).join(', ')}`)
  .option('-n, --note <note>')
  .action((target, gate, o) => {
    const c = content();
    const isSubject = SUBJECT_GATES.some((g) => g.name === gate);
    try {
      const r = isSubject ? approve(c.subject(target).dir, SUBJECT_GATES, gate, c.subject(target), o.note) : approve(c.episode(target).dir, EPISODE_GATES, gate, c.episode(target), o.note);
      print(r.results);
      console.log(`✓ ${gate} approved`);
    } catch (e) {
      if (e instanceof GateBlocked) {
        print(e.results);
        console.error(`✗ ${e.message}`);
        process.exitCode = 1;
      } else throw e;
    }
  });
program.command('revoke <target> <gate>').action((target, gate) => {
  const c = content();
  revoke(SUBJECT_GATES.some((g) => g.name === gate) ? c.subject(target).dir : c.episode(target).dir, gate);
  console.log(`${gate} reopened`);
});

program
  .command('new-episode <subject> <id>')
  .description('Create an episode folder from the subject map (map.yaml)')
  .action((s, id) => {
    const c = content();
    const sd = c.subject(s);
    const plan = sd.map()?.episodes.find((e) => e.id === id);
    if (!plan) throw new Error(`Episode ${id} is not in ${s}/map.yaml`);
    const dir = path.join(sd.dir, 'episodes', `${plan.id}-${plan.slug}`);
    if (fs.existsSync(dir)) throw new Error(`${dir} already exists`);
    const subj = sd.subject();
    writeYaml(path.join(dir, 'episode.yaml'), { id: plan.id, slug: plan.slug, subject: s, title: plan.title, objective: plan.objective, series: { name: subj.series, number: Number(plan.id) } });
    fs.writeFileSync(path.join(dir, 'feedback.md'), `# Feedback: ${plan.title}\n`);
    console.log(`Created ${path.relative(c.root, dir)}`);
  });

program
  .command('sources <episode>')
  .description('Print the generated sources and simplifications blocks')
  .action((e) => {
    const ep = content().episode(e);
    console.log([K.sourcesBlock(ep), K.simplificationsBlock(ep)].filter(Boolean).join('\n\n'));
  });

const books = program.command('books').description('Prepare and search books locally');
books
  .command('ingest [key]')
  .description('Prepare one book (or all auto-mode books of all subjects)')
  .action(async (key) => {
    const c = content();
    const srcs = c.subjects().flatMap((s) => c.subject(s).canon()?.sources ?? []);
    const todo = srcs.filter((s) => s.mode === 'auto' && s.file && (!key || s.key === key));
    if (!todo.length) throw new Error(key ? `No auto-mode source with key ${key}` : 'No auto-mode sources');
    for (const s of todo) {
      try {
        const m = await ingestBook(c, s.key, s.file!);
        console.log(`✓ ${s.key}: ${m.chapters.length} chapters, ${m.words.toLocaleString()} words`);
      } catch (e: any) {
        console.error(`✗ ${s.key}: ${e.message}`);
        process.exitCode = 1;
      }
    }
  });
books
  .command('search <query>')
  .description('Find the passages relevant to a question (only these are given to the AI)')
  .option('-s, --subject <subject>')
  .option('-b, --books <keys>', 'comma-separated keys')
  .option('-k, --limit <n>', 'max passages', '10')
  .option('--json')
  .action((q, o) => {
    const c = content();
    const keys = o.books ? o.books.split(',') : (o.subject ? [o.subject] : c.subjects()).flatMap((s: string) => c.subject(s).canon()?.sources.map((x) => x.key) ?? []);
    const hits = searchBooks(c, keys, q, Number(o.limit));
    if (o.json) return console.log(JSON.stringify(hits, null, 2));
    for (const h of hits) console.log(`\n── [${h.key}] ${h.locator}  (score ${h.score})\n${h.text}`);
  });

program
  .command('lesson <text>')
  .description('Add a rule to lessons.md')
  .option('--hard', 'a rule that always applies (default: soft preference)')
  .option('-a, --area <area>', 'visual | script | audio | facts | quiz | metadata', 'visual')
  .option('-e, --episode <ref>')
  .action((text, o) => {
    lessons.addLesson(content(), { text, hard: !!o.hard, area: o.area, episode: o.episode });
    console.log('Added to lessons.md');
  });

// Optional modules
for (const mod of ['../render/cli.ts', '../audio/cli.ts', '../youtube/cli.ts', '../app/cli.ts', '../setup/cli.ts']) {
  try {
    const m = await import(mod);
    m.register?.(program);
  } catch (e: any) {
    if (e?.code !== 'ERR_MODULE_NOT_FOUND' || !String(e.message).includes(mod.split('/')[1])) throw e;
  }
}

program.command('episode-status <episode>').option('--json').action((e, o) => {
  const s = episodeStatus(content().episode(e));
  console.log(o.json ? JSON.stringify(s, null, 2) : s);
});

await program.parseAsync(process.argv);
