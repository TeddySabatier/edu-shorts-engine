import React from 'react';
import { Composition, type CalculateMetadataFunction } from 'remotion';
import { z } from 'zod/v4';
import { Episode } from './Episode.tsx';
import { sampleProps } from './sample.ts';
import type { EpisodeProps } from './theme.tsx';
import { FPS, HEIGHT, WIDTH, totalFrames } from '../timeline.ts';

// Explicit loose schema: stops Studio from inferring one from the props (its inferred colour
// fields come from @remotion/zod-types, which breaks with the project's zod 3). Validation of the
// real formats happens in Node (core/schemas.ts + checkScenes) before rendering.
const schema = z.object({
  brand: z.any(),
  script: z.any(),
  scenes: z.any(),
  timing: z.any(),
  episode: z.any(),
  sources: z.any().optional(),
  audio: z.string().optional(),
});

const calculateMetadata: CalculateMetadataFunction<EpisodeProps> = ({ props }) => ({
  durationInFrames: totalFrames(props.timing),
  fps: FPS,
  width: WIDTH,
  height: HEIGHT,
});

export const Root: React.FC = () => (
  <Composition
    id="Episode"
    component={Episode}
    width={WIDTH}
    height={HEIGHT}
    fps={FPS}
    durationInFrames={totalFrames(sampleProps.timing)}
    schema={schema as any}
    defaultProps={sampleProps}
    calculateMetadata={calculateMetadata}
  />
);
