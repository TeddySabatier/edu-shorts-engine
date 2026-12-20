// Upload a rendered episode as unlisted (or private): video, captions, metadata.youtube.
// Nothing is public until `shorts publish`, which needs the final gate.
import fs from 'node:fs';
import YAML from 'yaml';
import type { EpisodeDir } from '../core/content.ts';
import type { Metadata } from '../core/schemas.ts';
import { checkMetadata, simplificationsBlock, sourcesBlock } from '../core/checks.ts';
import { EPISODE_GATES, gateState } from '../core/gates.ts';
import { authedClient, call, youtube } from './auth.ts';

export const MAX_DESCRIPTION = 5000;

/** YouTube rejects < and > in titles and descriptions. */
const clean = (s: string) => s.replace(/</g, '‹').replace(/>/g, '›');

/** description + simplifications + sources, hashtags last (YouTube shows the first three above the title). */
export function buildDescription(ep: EpisodeDir, m: Metadata): string {
  const tags = m.hashtags.join(' ');
  const body = [m.description.trim(), simplificationsBlock(ep), sourcesBlock(ep)].filter(Boolean).join('\n\n');
  const room = MAX_DESCRIPTION - tags.length - 2;
  const cut = body.length > room ? body.slice(0, room - 1).replace(/\s+\S*$/, '') + '…' : body;
  return clean(`${cut}\n\n${tags}`);
}

export function buildPinnedComment(ep: EpisodeDir, m: Metadata): string {
  return clean([m.pinnedComment.trim(), simplificationsBlock(ep), sourcesBlock(ep)].filter(Boolean).join('\n\n')).slice(0, 10000);
}

export function videoBody(ep: EpisodeDir, m: Metadata) {
  const cfg = ep.content.config.youtube;
  return {
    snippet: {
      title: clean(m.title).slice(0, 100),
      description: buildDescription(ep, m),
      tags: m.hashtags.map((h) => h.replace(/^#/, '')),
      categoryId: cfg.categoryId,
      defaultLanguage: 'en',
      defaultAudioLanguage: 'en',
    },
    status: {
      privacyStatus: cfg.uploadPrivacy,
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: false, // own voice, own animation: no realistic AI-generated people or events
      embeddable: true,
      license: 'youtube',
    },
  };
}

/** Write metadata.youtube while keeping the rest of metadata.yaml (comments, order) untouched. */
export function writeYoutubeMeta(ep: EpisodeDir, patch: Record<string, unknown>) {
  const f = ep.f('metadata.yaml');
  const doc = YAML.parseDocument(fs.readFileSync(f, 'utf8'));
  const cur = (doc.get('youtube') as any)?.toJSON?.() ?? {};
  doc.set('youtube', { ...cur, ...patch });
  fs.writeFileSync(f, doc.toString({ lineWidth: 0 }));
}

/** Everything that would stop an upload. */
export function uploadBlockers(ep: EpisodeDir, opts: { force?: boolean } = {}): string[] {
  const b: string[] = [];
  if (!fs.existsSync(ep.videoFile())) b.push(`No rendered video at render/video.mp4: run shorts render ${ep.ref}`);
  const mc = checkMetadata(ep);
  for (const i of mc.issues.filter((i) => i.level === 'error')) b.push(`metadata.yaml: ${i.message}`);
  const script = gateState(ep.dir, EPISODE_GATES.find((g) => g.name === 'script')!);
  if (script.state !== 'approved') b.push(`The script gate is ${script.state}${script.changed.length ? ` (${script.changed.join(', ')} changed)` : ''}: approve it first (shorts approve ${ep.ref} script)`);
  if (!ep.has('audio', 'captions.srt')) b.push(`No audio/captions.srt: run shorts audio process ${ep.ref}`);
  const yt = ep.metadata()?.youtube;
  if (yt && !opts.force) b.push(`Already uploaded as ${yt.url} (${yt.privacy}). Use --force to upload a new copy (delete the old one in Studio).`);
  return b;
}

// ---------- resumable upload ----------
const CHUNK = 8 * 1024 * 1024; // multiple of 256 KiB
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function resumableUpload(ep: EpisodeDir, body: object, onProgress: (sent: number, total: number) => void): Promise<{ id: string }> {
  const auth = await authedClient(ep.content);
  const token = async () => (await auth.getAccessToken()).token!;
  const file = ep.videoFile();
  const total = fs.statSync(file).size;
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await token()}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(total),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify(body),
  });
  if (!init.ok) throw new Error(`Upload could not start (${init.status}): ${await init.text()}`);
  const session = init.headers.get('location');
  if (!session) throw new Error('Upload could not start: no session URL returned');

  const fd = fs.openSync(file, 'r');
  try {
    let offset = 0;
    let failures = 0;
    for (;;) {
      const len = Math.min(CHUNK, total - offset);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, offset);
      let res: Response;
      try {
        res = await fetch(session, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${await token()}`, 'Content-Length': String(len), 'Content-Range': `bytes ${offset}-${offset + len - 1}/${total}` },
          body: buf,
        });
      } catch (e) {
        res = new Response(null, { status: 599 }); // network error: ask where we are and resume
      }
      if (res.status === 200 || res.status === 201) {
        onProgress(total, total);
        return (await res.json()) as { id: string };
      }
      if (res.status === 308 || res.status >= 500) {
        if (res.status >= 500) {
          if (++failures > 6) throw new Error(`Upload failed after retries (last status ${res.status})`);
          await sleep(Math.min(32000, 1000 * 2 ** failures));
          const st = await fetch(session, { method: 'PUT', headers: { Authorization: `Bearer ${await token()}`, 'Content-Range': `bytes */${total}` } }).catch(() => undefined);
          if (st && (st.status === 200 || st.status === 201)) return (await st.json()) as { id: string };
          res = st ?? res;
          if (res.status !== 308) continue;
        } else failures = 0;
        const range = res.headers.get('range'); // "bytes=0-12345"
        offset = range ? Number(range.split('-')[1]) + 1 : 0;
        onProgress(offset, total);
        continue;
      }
      throw new Error(`Upload failed (${res.status}): ${await res.text()}`);
    }
  } finally {
    fs.closeSync(fd);
  }
}

export interface UploadResult {
  dryRun: boolean;
  blockers: string[];
  requests: { name: string; body: unknown }[];
  videoId?: string;
  url?: string;
}

export async function uploadEpisode(ep: EpisodeDir, opts: { dryRun?: boolean; force?: boolean; log?: (s: string) => void } = {}): Promise<UploadResult> {
  const log = opts.log ?? (() => {});
  const blockers = uploadBlockers(ep, opts);
  const m = ep.metadata();
  const requests: UploadResult['requests'] = [];
  if (m) {
    const size = fs.existsSync(ep.videoFile()) ? fs.statSync(ep.videoFile()).size : undefined;
    requests.push({ name: `videos.insert (resumable, part=snippet,status, file render/video.mp4${size ? `, ${(size / 1e6).toFixed(1)} MB` : ' — missing'})`, body: videoBody(ep, m) });
    requests.push({
      name: 'captions.insert (part=snippet, file audio/captions.srt)',
      body: { snippet: { videoId: '<new video id>', language: 'en', name: 'English', isDraft: false } },
    });
    if (m.playlist)
      requests.push({
        name: `playlist "${m.playlist}" — find among your playlists or create (public); the video is added at publish time so the playlist never shows unreviewed videos`,
        body: { playlists_insert_if_missing: { snippet: { title: m.playlist, defaultLanguage: 'en' }, status: { privacyStatus: 'public' } } },
      });
  }
  if (opts.dryRun || blockers.length) return { dryRun: !!opts.dryRun, blockers, requests };
  if (!m) throw new Error('metadata.yaml missing');

  const yt = await youtube(ep.content);
  log(`Uploading ${ep.ref} (${ep.content.config.youtube.uploadPrivacy}) …`);
  let last = -1;
  const video = await resumableUpload(ep, videoBody(ep, m), (sent, total) => {
    const pct = Math.floor((sent / total) * 100);
    if (pct !== last) log(`  ${pct} %  (${(sent / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB)`);
    last = pct;
  });
  const videoId = video.id;
  const url = `https://youtube.com/shorts/${videoId}`;
  // record immediately so a later failure never leads to a duplicate upload
  writeYoutubeMeta(ep, { videoId, privacy: ep.content.config.youtube.uploadPrivacy, uploadedAt: new Date().toISOString(), url, captions: false });
  log(`  uploaded: ${url}`);

  try {
    await call(() =>
      yt.captions.insert({
        part: ['snippet'],
        requestBody: { snippet: { videoId, language: 'en', name: 'English', isDraft: false } },
        media: { mimeType: 'application/octet-stream', body: fs.createReadStream(ep.f('audio', 'captions.srt')) },
      }),
    );
    writeYoutubeMeta(ep, { captions: true });
    log('  captions uploaded');
  } catch (e: any) {
    log(`  ! captions failed (${e.message}); upload audio/captions.srt in Studio > Subtitles, or retry later`);
  }
  if (m.playlist) {
    try {
      const id = await findOrCreatePlaylist(ep, m.playlist);
      writeYoutubeMeta(ep, { playlistId: id });
      log(`  playlist "${m.playlist}" ready (video is added when you publish)`);
    } catch (e: any) {
      log(`  ! playlist step failed (${e.message}); it will be retried at publish`);
    }
  }
  return { dryRun: false, blockers: [], requests, videoId, url };
}

export async function findOrCreatePlaylist(ep: EpisodeDir, title: string): Promise<string> {
  const yt = await youtube(ep.content);
  let pageToken: string | undefined;
  do {
    const r = await call(() => yt.playlists.list({ part: ['snippet'], mine: true, maxResults: 50, pageToken }));
    const hit = r.data.items?.find((p) => p.snippet?.title?.trim().toLowerCase() === title.trim().toLowerCase());
    if (hit?.id) return hit.id;
    pageToken = r.data.nextPageToken ?? undefined;
  } while (pageToken);
  const r = await call(() =>
    yt.playlists.insert({ part: ['snippet', 'status'], requestBody: { snippet: { title: clean(title).slice(0, 150), defaultLanguage: 'en' }, status: { privacyStatus: 'public' } } }),
  );
  return r.data.id!;
}
