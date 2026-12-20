// Make an uploaded, approved episode public; and compare what is on YouTube with the local files.
import fs from 'node:fs';
import YAML from 'yaml';
import type { EpisodeDir } from '../core/content.ts';
import { Collector, type CheckResult } from '../core/issues.ts';
import { EPISODE_GATES, gateState } from '../core/gates.ts';
import { call, youtube } from './auth.ts';
import { buildDescription, buildPinnedComment, findOrCreatePlaylist, writeYoutubeMeta } from './upload.ts';

/** metadata.youtube including the engine's bookkeeping keys the schema does not list (playlistId, commentId). */
function rawYoutube(ep: EpisodeDir): Record<string, any> {
  return (YAML.parse(fs.readFileSync(ep.f('metadata.yaml'), 'utf8')) ?? {}).youtube ?? {};
}

export const studioUrl = (id: string) => `https://studio.youtube.com/video/${id}/edit`;

export async function publishEpisode(ep: EpisodeDir, log: (s: string) => void = console.log) {
  const fin = gateState(ep.dir, EPISODE_GATES.find((g) => g.name === 'final')!);
  if (fin.state !== 'approved')
    throw new Error(`The final gate is ${fin.state}${fin.changed.length ? ` (${fin.changed.join(', ')} changed)` : ''}. Watch the unlisted video, then: shorts approve ${ep.ref} final`);
  const m = ep.metadata();
  const raw = rawYoutube(ep);
  if (!m?.youtube?.videoId) throw new Error(`Not uploaded yet: shorts upload ${ep.ref}`);
  const videoId = m.youtube.videoId;
  const yt = await youtube(ep.content);

  // 1. privacy -> public (videos.update replaces the whole status part, so send it back complete)
  const cur = await call(() => yt.videos.list({ part: ['status'], id: [videoId] }));
  const status = cur.data.items?.[0]?.status;
  if (!status) throw new Error(`Video ${videoId} not found on your channel (deleted?).`);
  if (status.privacyStatus !== 'public') {
    await call(() =>
      yt.videos.update({
        part: ['status'],
        requestBody: {
          id: videoId,
          status: {
            privacyStatus: 'public',
            selfDeclaredMadeForKids: false,
            containsSyntheticMedia: status.containsSyntheticMedia ?? false,
            embeddable: status.embeddable ?? true,
            license: status.license ?? 'youtube',
            publicStatsViewable: status.publicStatsViewable ?? true,
          },
        },
      }),
    );
    const after = await call(() => yt.videos.list({ part: ['status'], id: [videoId] }));
    const now = after.data.items?.[0]?.status?.privacyStatus;
    if (now !== 'public')
      throw new Error(
        `YouTube kept the video "${now}". Projects whose API use has not been audited can be locked to private uploads: switch visibility to Public in Studio (${studioUrl(videoId)}). See docs/youtube-setup.md.`,
      );
    log('✓ video is public');
  } else log('✓ video was already public');
  writeYoutubeMeta(ep, { privacy: 'public' });

  // 2. comment to pin (posted once)
  let commentId: string | undefined = raw.commentId;
  if (!commentId) {
    const r = await call(() =>
      yt.commentThreads.insert({ part: ['snippet'], requestBody: { snippet: { videoId, topLevelComment: { snippet: { textOriginal: buildPinnedComment(ep, m) } } } } }),
    );
    commentId = r.data.id ?? undefined;
    writeYoutubeMeta(ep, { commentId });
    log('✓ comment posted (sources and simplifications)');
  } else log('✓ comment already posted');

  // 3. playlist
  if (m.playlist && !m.youtube.playlistItem) {
    try {
      const playlistId = raw.playlistId ?? (await findOrCreatePlaylist(ep, m.playlist));
      const r = await call(() => yt.playlistItems.insert({ part: ['snippet'], requestBody: { snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId } } } }));
      writeYoutubeMeta(ep, { playlistId, playlistItem: r.data.id });
      log(`✓ added to playlist "${m.playlist}"`);
    } catch (e: any) {
      log(`! could not add to playlist "${m.playlist}": ${e.message}`);
    }
  }

  log(`
Left for you in YouTube Studio (the API cannot do these):
  1. Pin the comment: open ${m.youtube.url} (or Studio > Comments), on your comment click ⋮ > Pin.
  2. Related video: ${studioUrl(videoId)} > "Related video" > pick the next/previous episode or the long-form video.
  3. Check the captions track "English" is published under Subtitles.`);
}

export async function checkOnline(ep: EpisodeDir): Promise<CheckResult> {
  const c = new Collector('youtube');
  const m = ep.metadata();
  if (!m?.youtube?.videoId) {
    c.error('not-uploaded', `Not uploaded yet: shorts upload ${ep.ref}`);
    return c.result();
  }
  const id = m.youtube.videoId;
  const yt = await youtube(ep.content);
  const r = await call(() => yt.videos.list({ part: ['snippet', 'status', 'processingDetails', 'contentDetails'], id: [id] }));
  const v = r.data.items?.[0];
  if (!v) {
    c.error('missing', `Video ${id} is not on your channel (deleted, or another account is signed in)`);
    return c.result();
  }
  const want = { title: m.title.replace(/</g, '‹').replace(/>/g, '›').slice(0, 100), description: buildDescription(ep, m) };
  if (v.snippet?.title !== want.title) c.warn('title', `Title differs online: "${v.snippet?.title}" (local: "${want.title}")`);
  if ((v.snippet?.description ?? '').trim() !== want.description.trim()) c.warn('description', 'Description differs from metadata.yaml + sources (edited in Studio, or facts/script changed since upload)');
  const privacy = v.status?.privacyStatus;
  if (privacy !== m.youtube.privacy) c.warn('privacy', `Privacy is "${privacy}" online, "${m.youtube.privacy}" in metadata.yaml`);
  const up = v.status?.uploadStatus;
  if (up === 'rejected' || up === 'failed') c.error('upload', `Upload ${up}: ${v.status?.rejectionReason ?? v.status?.failureReason ?? ''}`);
  const proc = v.processingDetails?.processingStatus;
  if (proc && proc !== 'succeeded') c.warn('processing', `Processing: ${proc}${proc === 'processing' ? ' (try again in a few minutes)' : ''}`);
  if (v.status?.madeForKids) c.warn('kids', 'YouTube marks this video as made for kids (comments disabled)');
  const caps = await call(() => yt.captions.list({ part: ['snippet'], videoId: id }));
  const en = caps.data.items?.find((x) => x.snippet?.language?.startsWith('en') && x.snippet?.trackKind !== 'asr');
  if (!en) c.warn('captions', 'No uploaded English caption track (only automatic ones)');
  else if (en.snippet?.status && en.snippet.status !== 'serving') c.warn('captions', `Caption track status: ${en.snippet.status}`);
  const dur = v.contentDetails?.duration; // PT31S
  const sec = dur ? Number(/(\d+)S/.exec(dur)?.[1] ?? 0) + 60 * Number(/(\d+)M/.exec(dur)?.[1] ?? 0) : undefined;
  if (sec != null && sec > 180) c.error('duration', `Video is ${sec}s: too long to be a Short`);
  return c.result();
}
