// Setup commands: create a content repo, install the skills into it, and check the machine.
import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { Content } from '../core/content.ts';

const ENGINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEMPLATE = path.join(ENGINE, 'templates', 'content');

function copyDir(src: string, dst: string, overwrite: boolean) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name.replace(/^_/, '.')); // _gitignore -> .gitignore (npm strips dotfiles)
    if (e.isDirectory()) copyDir(s, d, overwrite);
    else if (overwrite || !fs.existsSync(d)) fs.copyFileSync(s, d);
  }
}

export function installSkills(root: string) {
  copyDir(path.join(ENGINE, 'skills'), path.join(root, '.claude', 'skills'), true);
}

export function installHooks(root: string) {
  const hooks = path.join(root, '.githooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.copyFileSync(path.join(ENGINE, 'scripts', 'secret-scan.mjs'), path.join(hooks, 'secret-scan.mjs'));
  fs.writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\nnode "$(git rev-parse --show-toplevel)/.githooks/secret-scan.mjs"\n');
  if (fs.existsSync(path.join(root, '.git'))) execSync('git config core.hooksPath .githooks', { cwd: root });
}

export function register(program: Command) {
  program
    .command('init-content <dir>')
    .description('Create a new private content repo (config, brand, lessons, skills, safety hooks)')
    .option('--name <channel>', 'channel name', 'My channel')
    .action((dir, o) => {
      const root = path.resolve(dir);
      if (fs.existsSync(path.join(root, 'shorts.config.yaml'))) throw new Error(`${root} already has a shorts.config.yaml`);
      copyDir(TEMPLATE, root, false);
      const cfg = path.join(root, 'shorts.config.yaml');
      fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace('My channel', o.name));
      const pkg = path.join(root, 'package.json');
      const rel = path.relative(root, ENGINE).split(path.sep).join('/');
      fs.writeFileSync(pkg, fs.readFileSync(pkg, 'utf8').replace('__ENGINE__', `file:${rel}`));
      if (!fs.existsSync(path.join(root, '.git'))) execSync('git init -q', { cwd: root });
      installSkills(root);
      installHooks(root);
      console.log(`✓ Content repo created at ${root}\nNext:\n  cd ${dir}\n  npm install\n  npx shorts doctor\n  npx shorts app`);
    });

  program
    .command('skills-install')
    .description('Copy/update the Claude Code skills into the content repo (.claude/skills)')
    .action(() => {
      const c = new Content();
      installSkills(c.root);
      installHooks(c.root);
      console.log('✓ Skills and git hooks installed');
    });

  program
    .command('doctor')
    .description('Check the machine and the content repo')
    .action(() => {
      const ok = (b: boolean, msg: string, hint = '') => console.log(`${b ? '✓' : '✗'} ${msg}${!b && hint ? `\n    → ${hint}` : ''}`);
      const has = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: 'utf8' }).status === 0;
      ok(Number(process.versions.node.split('.')[0]) >= 22, `Node ${process.versions.node}`, 'Install Node 22 or newer');
      ok(has('ffmpeg', ['-version']), 'ffmpeg on PATH', 'winget install Gyan.FFmpeg (or download from gyan.dev)');
      ok(has('ffprobe', ['-version']), 'ffprobe on PATH');
      const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
      ok(!!chrome, `Local browser for rendering fallback${chrome ? `: ${chrome}` : ''}`, 'Only needed if the Chrome Headless Shell download is blocked');
      let c: Content | undefined;
      try {
        c = new Content();
      } catch (e: any) {
        return ok(false, 'Content repo', e.message);
      }
      ok(true, `Content repo: ${c.root}`);
      ok(fs.existsSync(c.p(c.config.brand)), `Brand file ${c.config.brand}`);
      ok(fs.existsSync(c.p(c.config.youtube.clientSecret)), 'YouTube OAuth client secret', 'See docs/youtube-setup.md (only needed for upload)');
      ok(fs.existsSync(c.p(c.config.youtube.token)), 'YouTube login token', 'Run: shorts youtube auth (only needed for upload)');
      ok(fs.existsSync(c.p('.claude', 'skills', 'shorts-facts', 'SKILL.md')), 'Claude skills installed', 'Run: shorts skills-install');
      const hooksPath = spawnSync('git', ['config', 'core.hooksPath'], { cwd: c.root, encoding: 'utf8' }).stdout.trim();
      ok(hooksPath === '.githooks', 'Secret-scan git hook active', 'Run: shorts skills-install');
      const ignored = (p: string) => spawnSync('git', ['check-ignore', '-q', p], { cwd: c!.root }).status === 0;
      ok(ignored('.secrets/x.json') && ignored('library/books/x.epub'), 'Secrets and books are git-ignored', 'Check .gitignore');
    });
}
