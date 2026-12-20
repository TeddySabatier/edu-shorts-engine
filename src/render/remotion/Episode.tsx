// The "Episode" composition: scenes over the timeline, always-on captions + series tag, and the
// layout probe (measures data-lint elements on sampled frames and logs them for the renderer).
import React, { useEffect, useMemo } from 'react';
import { AbsoluteFill, Audio, Sequence, continueRender, delayRender, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { captionChunks, sampleFrames, sceneRanges, FPS } from '../timeline.ts';
import { componentMap } from './components.tsx';
import { FitText, MIN_FONT, ThemeProvider, regions, useTheme, type EpisodeProps } from './theme.tsx';

export const LAYOUT_PREFIX = '__LAYOUT__';

export const Episode: React.FC<EpisodeProps> = (props) => {
  const { brand, scenes, timing } = props;
  const r = useMemo(() => regions(brand), [brand]);
  const ranges = useMemo(() => sceneRanges(scenes, timing), [scenes, timing]);
  const samples = useMemo(() => new Map(sampleFrames(ranges, brand.motion.enterFrames, brand.motion.stagger).map((s) => [s.frame, s])), [ranges, brand]);
  const frame = useCurrentFrame();
  useLayoutProbe(frame, samples, r.safe);

  return (
    <ThemeProvider value={{ brand, props, r }}>
      <AbsoluteFill style={{ background: brand.colors.background, fontFamily: brand.fonts.body }}>
        {ranges.map((rg) => {
          const scene = scenes.scenes.find((s) => s.id === rg.id)!;
          const C = componentMap[scene.component];
          const dur = rg.to - rg.from;
          return (
            <Sequence key={rg.id} from={rg.from} durationInFrames={dur} name={`${rg.id} ${scene.component}`}>
              <SceneFade duration={dur}>
                {C ? <C id={rg.id} props={scene.props} duration={dur} /> : <Missing name={scene.component} />}
              </SceneFade>
            </Sequence>
          );
        })}
        <SeriesTag />
        <Captions />
        {props.audio ? <Audio src={staticFile(props.audio)} /> : null}
      </AbsoluteFill>
    </ThemeProvider>
  );
};

const SceneFade: React.FC<{ duration: number; children: React.ReactNode }> = ({ duration, children }) => {
  const frame = useCurrentFrame();
  const out = interpolate(frame, [duration - 5, duration], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return <AbsoluteFill style={{ opacity: out }}>{children}</AbsoluteFill>;
};

const Missing: React.FC<{ name: string }> = ({ name }) => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', color: 'red', fontSize: 60 }}>Unknown component {name}</AbsoluteFill>
);

// ---------------- series tag ----------------
const SeriesTag: React.FC = () => {
  const { brand, r, props } = useTheme();
  const s = props.episode.series;
  return (
    <div style={{ position: 'absolute', left: r.tag.x, top: r.tag.y, height: r.tag.h, display: 'flex', alignItems: 'center', gap: 16 }}>
      <div style={{ width: 14, height: 14, borderRadius: 7, background: brand.colors.accent }} />
      <FitText lint="chrome:tag" kind="meta" text={`${s.name} · ${s.number}`} color={brand.colors.muted} fit={{ width: r.tag.w - 40, maxLines: 1, maxSize: 32, minSize: MIN_FONT.meta, fontWeight: 600, letterSpacing: '0.06em', uppercase: true }} />
    </div>
  );
};

// ---------------- captions ----------------
const Captions: React.FC = () => {
  const { brand, r, props } = useTheme();
  const frame = useCurrentFrame();
  const t = frame / FPS;
  const chunks = useMemo(() => captionChunks(props.timing), [props.timing]);
  const chunk = chunks.find((c) => t >= c.start && t < c.end);
  if (!chunk) return null;
  const current = chunk.words.findIndex((w) => t >= w.start && t < w.end);
  const text = chunk.words.map((w) => w.text).join(' ');
  const appear = interpolate(t - chunk.start, [0, 0.12], [0.6, 1], { extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: r.captions.x, top: r.captions.y, width: r.captions.w, height: r.captions.h, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div data-lint="captions:box" data-lint-kind="box" style={{ padding: '18px 34px', borderRadius: 24, background: brand.colors.surface, opacity: appear }}>
        <FitText
          lint="captions:chunk"
          kind="caption"
          text={text}
          emphasis={current >= 0 ? chunk.words[current].text : undefined}
          accent={brand.colors.accent}
          color={brand.colors.text}
          align="center"
          fit={{ width: r.captions.w - 68, maxLines: 1, maxSize: 66, minSize: MIN_FONT.caption, fontWeight: 800 }}
        />
      </div>
    </div>
  );
};

// ---------------- layout probe ----------------
export interface ProbeElement {
  id: string;
  kind: string;
  anc: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  font?: number;
  min?: number;
  overflow?: boolean;
  fitFail?: boolean;
  text?: string;
  opacity: number;
}
export interface ProbeFrame {
  frame: number;
  scene: string;
  at: string;
  safe: { x: number; y: number; w: number; h: number };
  els: ProbeElement[];
}

function useLayoutProbe(frame: number, samples: Map<number, { scene: string; at: string }>, safe: ProbeFrame['safe']) {
  useEffect(() => {
    const s = samples.get(frame);
    if (!s) return;
    const handle = delayRender(`layout probe ${frame}`);
    requestAnimationFrame(() => {
      try {
        const els: ProbeElement[] = [];
        document.querySelectorAll<HTMLElement>('[data-lint]').forEach((el) => {
          const rect = el.getBoundingClientRect();
          let opacity = 1;
          const anc: string[] = [];
          for (let n: HTMLElement | null = el; n; n = n.parentElement) {
            opacity *= Number(getComputedStyle(n).opacity || 1);
            if (n !== el && n.dataset.lint) anc.push(n.dataset.lint);
          }
          if (opacity < 0.05 || rect.width === 0) return;
          const kind = el.dataset.lintKind ?? 'box';
          const isText = kind !== 'box';
          const cs = getComputedStyle(el);
          els.push({
            id: el.dataset.lint!,
            kind,
            anc,
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            w: Math.round(rect.width),
            h: Math.round(rect.height),
            opacity: Math.round(opacity * 100) / 100,
            ...(isText
              ? {
                  font: parseFloat(cs.fontSize),
                  min: el.dataset.min ? Number(el.dataset.min) : undefined,
                  // horizontal only: glyph ink above/below line boxes is not an overflow
                  overflow: el.scrollWidth > el.clientWidth + 1,
                  fitFail: el.dataset.fitFail === '1',
                  text: el.innerText.replace(/\s+/g, ' ').trim(),
                }
              : {}),
          });
        });
        const out: ProbeFrame = { frame, scene: s.scene, at: s.at, safe, els };
        console.log(LAYOUT_PREFIX + JSON.stringify(out));
      } finally {
        continueRender(handle);
      }
    });
  }, [frame, samples, safe]);
}
