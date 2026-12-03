// From the repository root: node universal/demos/apk/build.mjs
import {execFileSync} from 'node:child_process';
import {cp, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join, resolve} from 'node:path';
import {build} from 'esbuild';

const here=fileURLToPath(new URL('.',import.meta.url)), repo=resolve(here,'../../..');
const out=join(repo,'.output','apk-interface-demo'), ui=join(out,'ui');
execFileSync(process.execPath,[join(repo,'universal/android/build-web.mjs'),out],{stdio:'inherit'});
await build({entryPoints:[join(here,'preview.js')],outfile:join(ui,'preview.js'),
  format:'iife',target:'chrome100',bundle:true,alias:{'@':repo}});
const html=await readFile(join(ui,'index.html'),'utf8');
await writeFile(join(ui,'index.html'),html.replace('<title>Peak Distance</title>','<title>Peak Distance</title><link rel="icon" href="brand/peak-icon.png">').replace('<script src="app.js"',
  '<link rel="stylesheet" href="preview.css"><script defer src="preview.js"></script><script src="app.js"'));
await cp(join(here,'preview.css'),join(ui,'preview.css'));
await cp(join(repo,'public/brand/peak-icon.png'),join(ui,'brand/peak-icon.png'));
await cp(join(here,'index.html'),join(out,'index.html'));
await cp(join(here,'frame.js'),join(out,'frame.js'));
console.log(out);
