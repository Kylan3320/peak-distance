import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
const project = fileURLToPath(new URL('.', import.meta.url)),
  repo = resolve(project, '../..');
const assets = resolve(process.argv[2]),
  ui = join(assets, 'ui');
await mkdir(join(ui, 'styles'), { recursive: true });
await mkdir(join(ui, 'brand'), { recursive: true });
for (const [from, to] of [
  ['universal/android/web/index.html', 'index.html'],
  ['shared/tokens.css', 'styles/tokens.css'],
  ['shared/theme.css', 'styles/theme.css'],
  ['shared/controls.css', 'styles/controls.css'],
  ['universal/demos/cinema/connection.css', 'styles/connection.css'],
  ['universal/demos/workspace.css', 'styles/workspace.css'],
  ['universal/demos/cinema/journey.css', 'styles/journey.css'],
  ['public/brand/paper-tile.png', 'brand/paper-tile.png'],
  ['public/THIRD_PARTY_NOTICES.txt', 'THIRD_PARTY_NOTICES.txt'],
])
  await cp(join(repo, from), join(ui, to));
await build({
  absWorkingDir: repo,
  entryPoints: ['universal/android/web/main.ts'],
  outfile: join(ui, 'app.js'),
  bundle: true,
  format: 'iife',
  target: 'chrome100',
  external: ['brand/paper-tile.png'],
  alias: { '@': repo },
  charset: 'utf8',
  minify: true,
  legalComments: 'inline',
});
execFileSync(process.execPath, [join(project, 'player-build.mjs'), assets], { stdio: 'inherit' });
