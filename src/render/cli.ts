// CLI of the render module: scenes check/fallback/catalog, render, studio.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Command } from 'commander';
import { Content, writeYaml } from '../core/content.ts';
import { formatResult } from '../core/issues.ts';
import { checkScenes } from './checkScenes.ts';
import { fallbackScenes } from './fallback.ts';
import { components, zodSummary } from './registry.ts';

export function register(program: Command) {
  const scenes = program.command('scenes').description('Scene plan (scenes.yaml): check, catalog, fallback');

  scenes
    .command('check <episode>')
    .option('--json')
    .action((e, o) => {
      const r = checkScenes(new Content().episode(e));
      console.log(o.json ? JSON.stringify(r, null, 2) : formatResult(r));
      if (!r.ok) process.exitCode = 1;
    });

  scenes
    .command('catalog')
    .description('Components available to scenes.yaml: name, purpose, word budget, props')
    .option('--json')
    .action((o) => {
      const list = Object.entries(components).map(([name, s]) => ({ name, describe: s.describe, maxWords: s.maxWords, props: zodSummary(s.props) }));
      if (o.json) return console.log(JSON.stringify(list));
      console.log('# scenes.yaml: {specVersion:1, scenes:[{id, lines:[L..], component, props, custom?}]}; lines in script order, each once; ≤7 words on screen; captions/series tag automatic');
      for (const c of list) console.log(`${c.name} (≤${c.maxWords}w): ${c.describe}\n  props ${c.props}`);
    });

  scenes
    .command('fallback <episode>')
    .description('Write a deterministic safe scenes.yaml from the script')
    .option('--force', 'overwrite an existing scenes.yaml')
    .action((e, o) => {
      const ep = new Content().episode(e);
      const file = ep.f('scenes.yaml');
      if (fs.existsSync(file) && !o.force) {
        console.error(`${path.relative(process.cwd(), file)} exists; use --force to overwrite`);
        process.exitCode = 1;
        return;
      }
      writeYaml(file, fallbackScenes(ep));
      const r = checkScenes(ep);
      console.log(`Wrote ${path.relative(process.cwd(), file)}\n${formatResult(r)}`);
      if (!r.ok) process.exitCode = 1;
    });

  program
    .command('render <episode>')
    .description('Render render/video.mp4, run the layout/video checks, write render/report.json and contact-sheet.png')
    .option('--json')
    .option('--still-only', 'only render the probe frames and the contact sheet (fast layout check)')
    .action(async (e, o) => {
      const { renderEpisode } = await import('./render.ts');
      const r = await renderEpisode(new Content().episode(e), { stillOnly: !!o.stillOnly });
      if (o.json) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(formatResult({ check: 'render', ok: r.ok, issues: r.issues }));
        if (r.video) console.log(`video: ${r.video}`);
        if (r.contactSheet) console.log(`contact sheet: ${r.contactSheet}`);
        console.log(`${r.renderSeconds}s${r.needsReview ? ' — needs your review' : ''}`);
      }
      if (!r.ok) process.exitCode = 1;
    });

  program
    .command('studio <episode>')
    .description('Open Remotion Studio on this episode (props in render/props.json)')
    .option('--port <port>')
    .option('--no-open', 'do not open a browser window')
    .action(async (e, o) => {
      const { buildProps, ENTRY, ENGINE_ROOT } = await import('./render.ts');
      const ep = new Content().episode(e);
      const props = buildProps(ep);
      const audioDir = ep.f('audio');
      if (fs.existsSync(path.join(audioDir, 'voice.wav'))) props.audio = 'voice.wav';
      const file = ep.f('render', 'props.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(props, null, 2));
      const cli = path.join(ENGINE_ROOT, 'node_modules', '@remotion', 'cli', 'remotion-cli.js');
      const args = [cli, 'studio', ENTRY, `--props=${file}`, `--public-dir=${audioDir}`, ...(o.port ? [`--port=${o.port}`] : []), ...(o.open === false ? ['--no-open'] : [])];
      console.log(`Props: ${file}\nStarting Remotion Studio…`);
      const child = spawn(process.execPath, args, { stdio: 'inherit', cwd: ENGINE_ROOT });
      await new Promise<void>((res) => child.on('exit', (code) => ((process.exitCode = code ?? 0), res())));
    });
}
