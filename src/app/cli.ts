// `shorts app`: the local web app (board + step-by-step episode pages).
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Command } from 'commander';

function openBrowser(url: string) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: process.platform === 'win32' }).unref();
  } catch {
    /* no browser: the URL is printed anyway */
  }
}

export function register(program: Command) {
  program
    .command('app')
    .description('Start the local web app (board, episode steps, teleprompter)')
    .option('-p, --port <port>', 'port', '4321')
    .option('--content <path>', 'content repo (default: SHORTS_CONTENT or the current folder)')
    .option('--no-open', 'do not open the browser')
    .action(async (o: { port: string; content?: string; open: boolean }) => {
      if (o.content) process.env.SHORTS_CONTENT = path.resolve(o.content);
      const { startServer } = await import('./server.ts');
      const s = await startServer({ port: Number(o.port), contentRoot: o.content ? path.resolve(o.content) : undefined });
      console.log(`Shorts app: ${s.url}\nContent: ${s.contentRoot}\nCtrl+C to stop.`);
      if (o.open) openBrowser(s.url);
      const stop = async () => {
        await s.close().catch(() => {});
        process.exit(0);
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
}
