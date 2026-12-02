import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = resolve(process.argv[2], 'player', 'subtitles.js');
await mkdir(dirname(output), { recursive: true });
await cp(
  resolve(root, 'public/subtitle-segmentation'),
  resolve(process.argv[2], 'ui/subtitle-segmentation'),
  { recursive: true },
);
await build({
  stdin: {
    contents: `
      export { parseJson3, buildSegmentedSubtitleViews, alignBlockTranslations } from './shared/cues';
      export { buildSubtitleUnits, platformLineForPart, joinSubtitleLines } from './shared/subtitleLines';
      export { captionTrackOf, normTrackKey } from './shared/subtitleTracker';
    `,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  format: 'iife',
  globalName: 'PeakVideoText',
  target: 'chrome100',
  legalComments: 'inline',
  outfile: output,
});
