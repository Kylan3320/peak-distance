// From the repository root: node universal/demos/apk/build.mjs
import {execFileSync} from 'node:child_process';
import {cp, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join, resolve} from 'node:path';
import {build} from 'esbuild';

const here=fileURLToPath(new URL('.',import.meta.url)), repo=resolve(here,'../../..');
const agent = process.argv.includes('--agent');
const out=join(repo,'.output',agent ? 'apk-agent-demo' : 'apk-interface-demo'), ui=join(out,'ui');
execFileSync(process.execPath,[join(repo,'universal/android/build-web.mjs'),out],{stdio:'inherit'});
if (agent) {
  const web = join(repo, 'universal/android/web');
  await build({
    entryPoints: [join(web, 'main.ts')], outfile: join(ui, 'app.js'), bundle: true, format: 'iife',
    target: 'chrome100', alias: { '@': repo }, external: ['brand/paper-tile.png'], charset: 'utf8',
    loader: {'.jpg':'dataurl'},
    plugins: [{ name: 'agent-demo', setup(builder) {
      builder.onResolve({ filter: /^\.\/permission-key$/ }, () => ({ path: join(here, 'settings-keys.js') }));
      builder.onResolve({ filter: /^\.\/chat$/ }, ({importer}) =>
        resolve(importer) === join(web, 'main.ts') ? { path: join(here, 'agent-chat.js') } : undefined);
      builder.onLoad({ filter: /[\\/]android[\\/]web[\\/]library\.ts$/ }, async ({path}) => ({
        contents: (await readFile(path, 'utf8')).replace("'peak-distance-mobile-library'", "'peak-distance-agent-preview'"),
        loader: 'ts', resolveDir: web,
      }));
    }}],
  });
}
await build({entryPoints:[join(here,'preview.js')],outfile:join(ui,'preview.js'),
  format:'iife',target:'chrome100',bundle:true,alias:{'@':repo}});
let html=await readFile(join(ui,'index.html'),'utf8');
if (agent) html=html.replace("img-src 'self'", "img-src 'self' data:");
await writeFile(join(ui,'index.html'),html.replace('<title>Peak Distance</title>','<title>Peak Distance</title><link rel="icon" href="brand/peak-icon.png">').replace('<script src="app.js"',
  '<script defer src="preview.js"></script><script src="app.js"'));
await cp(join(repo,'public/brand/peak-icon.png'),join(ui,'brand/peak-icon.png'));
const frame = await readFile(join(here,'index.html'),'utf8');
await writeFile(join(out,'index.html'), agent ? frame.replace('<iframe title=', '<iframe data-scene="agent" title=') : frame);
if (agent) for (const example of ['sources', 'error', 'services', 'notebook']) {
  await writeFile(join(out, example + '.html'), frame.replace('<iframe title=', '<iframe data-scene="agent" data-example="' + example + '" title='));
}
await cp(join(here,'frame.js'),join(out,'frame.js'));
console.log(out);
