// `shorts audio …` commands.
import fs from 'node:fs';
import path from 'node:path';
import type { Command } from 'commander';
import { Content } from '../core/content.ts';
import { formatResult } from '../core/issues.ts';
import { duration } from './ffmpeg.ts';
import { audioFiles, processEpisode, type AudioReport } from './process.ts';
import { checkTake, normalizeTake, type TakeCheck } from './takes.ts';
import { setupWhisper, whisperInstalled } from './whisper.ts';

function printTake(r: TakeCheck, json?: boolean) {
  if (json) return console.log(JSON.stringify(r, null, 2));
  console.log(formatResult(r));
  const m = r.measure;
  if (m)
    console.log(
      `     speech ${m.speechSec}s of ${m.duration}s · ${m.wpm ?? '–'} wpm · ${m.loudnessLufs} LUFS · peak ${m.peakDb} dBFS · noise ${m.noiseDb} dBFS` +
        (m.wer != null ? ` · WER ${Math.round(m.wer * 100)} %` : ''),
    );
  if (!r.ok) process.exitCode = 1;
}

export function register(program: Command) {
  const audio = program.command('audio').description('Voice takes: checks, processing, timing');
  const content = () => new Content();

  audio
    .command('check-take <episode> <lineId>')
    .description('Check one recorded line (level, clipping, noise, pace, and wording if whisper is installed)')
    .option('--json')
    .option('--no-whisper', 'skip the transcription check')
    .action(async (e, lineId, o) => printTake(await checkTake(content().episode(e), lineId, { whisper: o.whisper }), o.json));

  audio
    .command('import-take <episode> <lineId> <file>')
    .description('Convert a recording (webm, wav, mp3, m4a…) to the take for a line, then check it')
    .option('--json')
    .action(async (e, lineId, file, o) => {
      const ep = content().episode(e);
      const out = await normalizeTake(ep, path.resolve(file), lineId);
      if (!o.json) console.log(`Saved ${path.relative(ep.content.root, out)}`);
      printTake(await checkTake(ep, lineId), o.json);
    });

  audio
    .command('process <episode>')
    .description('Build audio/voice.wav, timing.json, captions.srt and report.json from the takes')
    .option('--json')
    .action(async (e, o) => {
      const ep = content().episode(e);
      if (!o.json) console.log(`Processing ${ep.ref}${whisperInstalled(ep.content) ? ' (whisper: on)' : ' (whisper: not installed, proportional timing)'}`);
      const r = await processEpisode(ep, o.json ? undefined : console.log);
      if (o.json) console.log(JSON.stringify(r, null, 2));
      else {
        for (const c of r.checks) console.log(formatResult(c));
        console.log(`\n${r.ok ? '✓' : '✗'} voice.wav ${r.total.toFixed(2)} s · ${r.loudness.I} LUFS · true peak ${r.loudness.TP} dBTP · timing: ${r.timingSource}`);
      }
      if (!r.ok) process.exitCode = 1;
    });

  audio
    .command('setup-whisper')
    .description('Optional: install whisper.cpp and an English model into <content>/.cache/whisper')
    .action(async () => {
      const c = content();
      const have = whisperInstalled(c);
      if (have) return console.log(`whisper.cpp ${have.version} with model ${have.model} is already installed.`);
      try {
        const inst = await setupWhisper(c);
        console.log(`✓ whisper.cpp ${inst.version} + ${inst.model} installed. Take checks now compare what you said with the script; timing uses word times.`);
      } catch (e: any) {
        console.error(`✗ ${e.message}`);
        process.exitCode = 1;
      }
    });

  audio
    .command('status <episode>')
    .description('Takes recorded, processed voice track, report')
    .option('--json')
    .action(async (e, o) => {
      const ep = content().episode(e);
      const script = ep.script();
      if (!script) throw new Error(`${ep.ref} has no script.yaml`);
      const F = audioFiles(ep);
      const takes = [];
      for (const l of script.lines) {
        const f = ep.takeFile(l.id);
        const has = fs.existsSync(f);
        takes.push({ id: l.id, recorded: has, duration: has ? Math.round((await duration(f)) * 100) / 100 : undefined, newerThanVoice: has && fs.existsSync(F.voice) && fs.statSync(f).mtimeMs > fs.statSync(F.voice).mtimeMs });
      }
      const report: AudioReport | undefined = fs.existsSync(F.report) ? JSON.parse(fs.readFileSync(F.report, 'utf8')) : undefined;
      const s = {
        episode: ep.ref,
        whisper: whisperInstalled(ep.content) ? 'installed' : 'not installed',
        takes,
        voice: fs.existsSync(F.voice),
        stale: takes.some((t) => t.newerThanVoice),
        report: report && { ok: report.ok, total: report.total, loudness: report.loudness, timingSource: report.timingSource, createdAt: report.createdAt },
      };
      if (o.json) return console.log(JSON.stringify(s, null, 2));
      console.log(`${ep.ref}  (whisper ${s.whisper})`);
      for (const t of takes) console.log(`  ${t.recorded ? '✓' : '·'} ${t.id.padEnd(4)} ${t.recorded ? `${t.duration}s${t.newerThanVoice ? '  (re-recorded since processing)' : ''}` : 'not recorded'}`);
      const n = takes.filter((t) => t.recorded).length;
      console.log(`  ${n}/${takes.length} takes recorded`);
      if (!s.voice) console.log(n === takes.length ? '  → run: shorts audio process ' + e : '  voice track: not built yet');
      else if (s.report)
        console.log(`  voice.wav ${s.report.total}s · ${s.report.loudness.I} LUFS · TP ${s.report.loudness.TP} · timing ${s.report.timingSource} · report ${s.report.ok ? 'ok' : 'HAS ERRORS'}${s.stale ? ' · STALE: re-run shorts audio process' : ''}`);
    });
}
