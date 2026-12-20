// OAuth for the YouTube Data API, as a "Desktop app" client:
//   - client JSON downloaded from Google Cloud -> config.youtube.clientSecret
//   - consent in your browser, redirected to a one-shot server on 127.0.0.1 (random port), with PKCE
//   - refresh token stored in config.youtube.token (inside .secrets/, never committed) and refreshed automatically
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { google, type Auth } from 'googleapis';
import type { Content } from '../core/content.ts';

export const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.force-ssl', // captions, comments, playlists, privacy changes
];

export const EXPIRED_MSG =
  'YouTube token expired — likely your OAuth app is in Testing mode (7-day tokens); set it to In production (see docs/youtube-setup.md) and run shorts youtube auth';

interface ClientFile {
  client_id: string;
  client_secret: string;
}

const secretPath = (c: Content) => c.p(c.config.youtube.clientSecret);
const tokenPath = (c: Content) => c.p(c.config.youtube.token);

function readClient(c: Content): ClientFile {
  const f = secretPath(c);
  if (!fs.existsSync(f))
    throw new Error(`No OAuth client file at ${f}.\nCreate a "Desktop app" OAuth client in Google Cloud and save its JSON there (see docs/youtube-setup.md).`);
  const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  const k = raw.installed ?? raw.web;
  if (!k?.client_id || !k?.client_secret) throw new Error(`${f} is not an OAuth client JSON (expected an "installed" section; choose application type "Desktop app").`);
  if (!raw.installed) console.warn('! This client is a "Web application"; a "Desktop app" client is expected (loopback redirects may be rejected).');
  return k;
}

function ensureSecretsDir(file: string) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const gi = path.join(dir, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, '*\n'); // belt and braces: never commit tokens
}

export function openBrowser(url: string) {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url.replace(/&/g, '^&')]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    const p = spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: process.platform === 'win32' });
    p.on('error', () => {});
    p.unref();
  } catch {
    /* the URL is printed anyway */
  }
}

/** Interactive consent. Saves the refresh token. */
export async function authorize(c: Content, log = console.log): Promise<Auth.OAuth2Client> {
  const client = readClient(c);
  const state = crypto.randomBytes(16).toString('hex');
  const server = http.createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const redirect = `http://127.0.0.1:${port}`;
  const oauth = new google.auth.OAuth2(client.client_id, client.client_secret, redirect);
  const { codeVerifier, codeChallenge } = await oauth.generateCodeVerifierAsync();
  const url = oauth.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // always return a refresh token
    scope: SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256' as any,
  });
  log('Opening your browser to sign in to Google. If it does not open, paste this URL into it:\n\n' + url + '\n');
  log('Choose the Google account that owns your YouTube channel (or the brand account of the channel).');
  if (!process.env.SHORTS_NO_BROWSER) openBrowser(url);

  const code = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out after 5 minutes waiting for the browser sign-in.')), 5 * 60_000);
    server.on('request', (req, res) => {
      const u = new URL(req.url ?? '/', redirect);
      if (u.pathname !== '/') return void res.writeHead(404).end();
      const err = u.searchParams.get('error');
      const done = (msg: string) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta charset="utf-8"><p style="font:16px system-ui">${msg}</p>`);
      };
      if (u.searchParams.get('state') !== state) return done('Unexpected sign-in response (state mismatch). Close this tab and retry.');
      clearTimeout(timer);
      if (err) {
        done(`Sign-in cancelled (${err}). You can close this tab.`);
        return reject(new Error(`Google sign-in failed: ${err}`));
      }
      done('Signed in. You can close this tab and go back to the terminal.');
      resolve(u.searchParams.get('code') ?? '');
    });
  }).finally(() => server.close());

  const { tokens } = await oauth.getToken({ code, codeVerifier, redirect_uri: redirect });
  if (!tokens.refresh_token) throw new Error('Google did not return a refresh token. Remove the app at https://myaccount.google.com/permissions and run shorts youtube auth again.');
  const missing = SCOPES.filter((s) => !(tokens.scope ?? '').split(' ').includes(s));
  if (missing.length) throw new Error(`Some permissions were not granted: ${missing.join(', ')}. Run shorts youtube auth again and tick every box.`);
  saveToken(c, tokens);
  oauth.setCredentials(tokens);
  return oauth;
}

function saveToken(c: Content, tokens: Auth.Credentials) {
  const f = tokenPath(c);
  ensureSecretsDir(f);
  const prev = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  fs.writeFileSync(f, JSON.stringify({ ...prev, ...tokens, refresh_token: tokens.refresh_token ?? prev.refresh_token }, null, 2), { mode: 0o600 });
}

export function isInvalidGrant(e: any) {
  return /invalid_grant/.test(String(e?.message ?? '') + JSON.stringify(e?.response?.data ?? ''));
}

/** An authorized client, refreshed if needed. Throws a plain-English error if the token is gone or expired. */
export async function authedClient(c: Content): Promise<Auth.OAuth2Client> {
  const client = readClient(c);
  const f = tokenPath(c);
  if (!fs.existsSync(f)) throw new Error('Not signed in to YouTube yet: run shorts youtube auth');
  const tokens = JSON.parse(fs.readFileSync(f, 'utf8')) as Auth.Credentials;
  const oauth = new google.auth.OAuth2(client.client_id, client.client_secret);
  oauth.setCredentials(tokens);
  oauth.on('tokens', (t) => saveToken(c, t));
  try {
    await oauth.getAccessToken(); // refreshes when expired
  } catch (e) {
    if (isInvalidGrant(e)) throw new Error(EXPIRED_MSG);
    if (/invalid_client|unauthorized_client/.test(String((e as any)?.message)))
      throw new Error(`Google rejected the OAuth client in ${secretPath(c)} (deleted or replaced?). Download the Desktop app client JSON again and run shorts youtube auth.`);
    throw e;
  }
  return oauth;
}

export async function youtube(c: Content) {
  return google.youtube({ version: 'v3', auth: await authedClient(c) });
}

/** Wrap an API call so an expired token mid-run gives the same clear message. */
export async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e: any) {
    if (isInvalidGrant(e)) throw new Error(EXPIRED_MSG);
    const reason = e?.errors?.[0]?.reason ?? e?.response?.data?.error?.errors?.[0]?.reason;
    if (reason === 'quotaExceeded') throw new Error('YouTube API daily quota exceeded (resets at midnight Pacific time). See docs/youtube-setup.md, "Quota".');
    throw e;
  }
}
