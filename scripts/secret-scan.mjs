#!/usr/bin/env node
// Pre-commit safety net: blocks commits that contain secrets, book files or private folders.
// Installed as .githooks/pre-commit in both repos (git config core.hooksPath .githooks).
// For a stronger scan you can also install gitleaks; this one has no dependencies.
import { execSync } from 'node:child_process';

const staged = execSync('git diff --cached --name-only --diff-filter=ACMR', { encoding: 'utf8' }).split('\n').filter(Boolean);

const BLOCKED_PATHS = [
  [/(^|\/)\.secrets\//, 'secrets folder'],
  [/client_secret.*\.json$/i, 'OAuth client secret'],
  [/(token|credentials).*\.json$/i, 'token/credentials file'],
  [/(^|\/)\.env(\.|$)/, '.env file'],
  [/\.(epub|mobi|azw3?|pdf)$/i, 'book file (keep books in library/books, never committed)'],
  [/(^|\/)library\/(books|index)\//, 'book library (private)'],
];
const SECRET_PATTERNS = [
  [/AIza[0-9A-Za-z_\-]{35}/, 'Google API key'],
  [/ya29\.[0-9A-Za-z_\-]{20,}/, 'Google OAuth access token'],
  [/"refresh_token"\s*:\s*"[^"]{10,}"/, 'OAuth refresh token'],
  [/"client_secret"\s*:\s*"[^"]{10,}"/, 'OAuth client secret'],
  [/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, 'private key'],
  [/sk-ant-[0-9A-Za-z_\-]{20,}/, 'Anthropic API key'],
  [/sk-[A-Za-z0-9]{32,}/, 'API key'],
  [/gh[pousr]_[A-Za-z0-9]{30,}/, 'GitHub token'],
];

const problems = [];
for (const f of staged.filter((f) => !f.endsWith('/.gitkeep'))) {
  for (const [re, what] of BLOCKED_PATHS) if (re.test(f)) problems.push(`${f}: ${what}`);
  if (/\.(png|jpe?g|mp4|wav|webm|mp3|zip)$/i.test(f)) continue;
  let text = '';
  try {
    text = execSync(`git show ":${f}"`, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  } catch {
    continue;
  }
  for (const [re, what] of SECRET_PATTERNS) if (re.test(text)) problems.push(`${f}: looks like a ${what}`);
}

if (problems.length) {
  console.error('✗ Commit blocked by secret-scan:\n  ' + problems.join('\n  ') + '\nUnstage these (git restore --staged <file>, or git rm --cached <file> before the first commit). If it is a false positive, rename/adjust and retry.');
  process.exit(1);
}
