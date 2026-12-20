// `shorts youtube …`, `shorts upload`, `shorts publish`. googleapis is loaded only when these run.
import type { Command } from 'commander';
import { Content } from '../core/content.ts';
import { formatResult } from '../core/issues.ts';

const content = () => new Content();
const fail = (e: any) => {
  console.error(`✗ ${e?.message ?? e}`);
  process.exitCode = 1;
};

export function register(program: Command) {
  const yt = program.command('youtube').description('YouTube account and checks');

  yt.command('auth')
    .description('Sign in to Google and store a refresh token in .secrets/ (see docs/youtube-setup.md)')
    .action(async () => {
      const { authorize } = await import('./auth.ts');
      const { google } = await import('googleapis');
      try {
        const auth = await authorize(content());
        const me = await google.youtube({ version: 'v3', auth }).channels.list({ part: ['snippet'], mine: true });
        const ch = me.data.items?.[0];
        console.log(ch ? `✓ Signed in. Channel: ${ch.snippet?.title} (${ch.id})` : '✓ Signed in, but this Google account has no YouTube channel: create one, or sign in with the channel\'s account.');
      } catch (e) {
        fail(e);
      }
    });

  yt.command('whoami')
    .description('Which channel the stored token uploads to')
    .action(async () => {
      try {
        const { youtube, call } = await import('./auth.ts');
        const api = await youtube(content());
        const r = await call(() => api.channels.list({ part: ['snippet', 'status'], mine: true }));
        const ch = r.data.items?.[0];
        if (!ch) return fail('Signed in, but the account has no YouTube channel.');
        console.log(`${ch.snippet?.title}  (${ch.id})  https://youtube.com/channel/${ch.id}`);
        if (ch.status?.longUploadsStatus) console.log(`long uploads: ${ch.status.longUploadsStatus}`);
      } catch (e) {
        fail(e);
      }
    });

  yt.command('check <episode>')
    .description('Compare the uploaded video (title, description, privacy, processing, captions) with the local files')
    .option('--json')
    .action(async (e, o) => {
      try {
        const { checkOnline } = await import('./publish.ts');
        const r = await checkOnline(content().episode(e));
        console.log(o.json ? JSON.stringify(r, null, 2) : formatResult(r));
        if (!r.ok) process.exitCode = 1;
      } catch (err) {
        fail(err);
      }
    });

  program
    .command('upload <episode>')
    .description('Upload the rendered video as unlisted with captions (needs the script gate, render/video.mp4, audio/captions.srt)')
    .option('--dry-run', 'print the request bodies, send and write nothing')
    .option('--force', 'upload again even if metadata.yaml already has a video')
    .action(async (e, o) => {
      try {
        const { uploadEpisode } = await import('./upload.ts');
        const ep = content().episode(e);
        const r = await uploadEpisode(ep, { dryRun: o.dryRun, force: o.force, log: console.log });
        if (o.dryRun) {
          console.log(`DRY RUN — nothing sent, nothing written (${ep.ref})\n`);
          for (const q of r.requests) console.log(`── ${q.name}\n${JSON.stringify(q.body, null, 2)}\n`);
        }
        if (r.blockers.length) {
          console.log(`${o.dryRun ? 'A real upload would stop here:' : '✗ Not uploaded:'}\n${r.blockers.map((b) => `  ✗ ${b}`).join('\n')}`);
          if (!o.dryRun) process.exitCode = 1;
        } else if (o.dryRun) console.log('✓ Ready to upload.');
        else console.log(`\n✓ Uploaded ${r.url}\nWatch it on your phone, then: shorts approve ${ep.ref} final && shorts publish ${ep.ref}`);
      } catch (err) {
        fail(err);
      }
    });

  program
    .command('publish <episode>')
    .description('Make the uploaded video public and post the sources comment (needs the final gate)')
    .action(async (e) => {
      try {
        const { publishEpisode } = await import('./publish.ts');
        await publishEpisode(content().episode(e));
      } catch (err) {
        fail(err);
      }
    });
}
