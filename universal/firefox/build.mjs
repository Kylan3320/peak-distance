import { build } from 'esbuild';
import { cp, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = resolve(here, '../..');
const folder = join(repo, '.output/firefox-android');
await mkdir(folder, { recursive: true });
// This is also the source directory accepted by web-ext for temporary installations.
const stage = join(folder, 'extension');
await mkdir(stage, { recursive: true });
if (await realpath(stage) !== join(await realpath(repo), '.output', 'firefox-android', 'extension'))
  throw Error('Unexpected extension build directory');
await rm(stage, { recursive: true });
await mkdir(stage);
const files = ['manifest.json', 'wire.js', 'background.js', 'options.html', 'options.css', 'options.js'];
await Promise.all(files.map(f => cp(join(here, f), join(stage, f))));
const assets = [
  ['shared/tokens.css', 'tokens.css'], ['public/brand/peak-icon.png', 'icon.png'],
  ['public/brand/paper-tile.png', 'brand/paper-tile.png'],
  ['public/subtitle-segmentation', 'subtitle-segmentation'], ['public/THIRD_PARTY_NOTICES.txt','THIRD_PARTY_NOTICES.txt'],
  ['universal/firefox/content/predictor.html','predictor.html'],
];
for (const [source, dest] of assets) await cp(join(repo, source), join(stage, dest), { recursive: true });
const review = process.argv.includes('--review-source');
const content = await build({
  metafile: review,
  absWorkingDir: repo, entryPoints: {
    content: join(here, 'content/index.ts'), 'youtube-main': join(here, 'content/youtube-main.ts'),
    predictor: join(here, 'content/predictor.ts'), 'options-entry': join(here, 'options-entry.ts'),
  },
  outdir: stage, bundle: true, format: 'iife', target: 'firefox142', alias: { '@': repo },
  charset: 'utf8', legalComments: 'inline', external: ['/brand/*'],
});
const learning = await build({
  metafile: review,
  absWorkingDir: repo, entryPoints: [join(here, 'learning.ts')], outfile: join(stage, 'learning.js'),
  globalName: 'firefoxLearning', bundle: true, format: 'iife', target: 'firefox142', alias: { '@': repo },
  charset: 'utf8', legalComments: 'inline',
});
const manifest = JSON.parse(await readFile(join(stage, 'manifest.json'), 'utf8'));
const name = 'PeakDistance-Firefox-Android-' + manifest.version + '-unsigned.xpi';
execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c',
  'from pathlib import Path\nimport zipfile,sys\nroot=Path(sys.argv[1])\nwith zipfile.ZipFile(sys.argv[2], "w", zipfile.ZIP_DEFLATED) as z:\n for f in sorted(root.rglob("*")):\n  if f.is_file(): z.write(f, f.relative_to(root).as_posix())', stage, join(folder, name)]);
console.log('Firefox source directory:', stage);
console.log('Unsigned extension:', join(folder, name));
if (review) {
  // esbuild qualifies a path when one bundle imports it both as CSS and as shadow-root text.
  const contentFiles = Object.keys(content.metafile.inputs).map(name => name.split(' with {')[0]);
  const inputs = [...contentFiles, ...Object.keys(learning.metafile.inputs),
    ...files.map(f => 'universal/firefox/' + f), ...assets.map(([source]) => source),
    'universal/firefox/build.mjs', 'universal/firefox/review-source.py',
    'package.json', 'package-lock.json', 'LICENSE', 'docs/REFERENCES.md'];
  const archive = join(folder, 'PeakDistance-Firefox-Android-' + manifest.version + '-source.zip');
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    join(here,'review-source.py'), repo, archive,
  ], {input:JSON.stringify([...new Set(inputs.filter(path => !path.startsWith('node_modules/')))])});
  console.log('Mozilla review source:', archive);
}
