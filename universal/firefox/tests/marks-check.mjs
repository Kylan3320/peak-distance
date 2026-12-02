import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const bundle = await build({
  absWorkingDir:root, stdin:{contents:"import {FirefoxMarks} from './universal/firefox/content/marks'; window.FixtureMarks = FirefoxMarks;", resolveDir:root},
  alias:{'@':root}, bundle:true, write:false, format:'iife', outfile:'content.js',
});
const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'});
try {
  const page = await browser.newPage();
  await page.setContent('<article lang="en"><p id="article">They take off before dawn.</p><textarea>take off</textarea></article><section id="timeline"></section><section id="subtitles"></section>');
  await page.addScriptTag({content:bundle.outputFiles.find(file=>file.path.endsWith('.js')).text});
  await page.addStyleTag({content:bundle.outputFiles.find(file=>file.path.endsWith('.css')).text});
  await page.evaluate(async () => {
    const items = [
      {language:'en-US',expression:'take off',status:'learning',forms:[]},
      {language:'en',expression:'dawn',status:'known',forms:['dawns']},
      {language:'fr',expression:'prendre',status:'saved',forms:['prends']},
    ];
    window.data = {enabled:true,theme:'simple',items};
    window.requests = [];
    window.browser = { runtime: {sendMessage: async message => {
      requests.push(message); return {status:'ok', data:structuredClone(data)};
    } } };
    window.marks = new FixtureMarks({markPage:true});
    const original = document.getElementById('article').firstChild;
    const selection = document.createRange();
    selection.setStart(original,5); selection.setEnd(original,13);
    document.getSelection().addRange(selection);
    await marks.refresh();
    window.painted = key => [...(CSS.highlights.get('peak-distance-'+key) || [])].map(r=>r.toString());
    // The production transcript builds word buttons before attaching the whole row.
    const caption = document.createElement('div');
    window.row = caption;
    for (const [i,word] of ['take','off','dawns'].entries()) {
      if (i) caption.append(' ');
      const b = document.createElement('button');
      b.className = 'word'; b.textContent = word; caption.append(b);
    }
    marks.subtitle(caption,'take off dawns','en');
    document.getElementById('subtitles').append(caption);
  });
  await page.waitForFunction(()=>painted('known').includes('dawn'));
  assert.equal(await page.evaluate(()=>getSelection().toString()),'take off');
  assert.deepEqual(await page.evaluate(()=>painted('saved')),['take off']);
  assert.deepEqual(await page.evaluate(()=>[...row.children].map(b=>b.dataset.vocabStatus)),['saved','saved','known']);
  await page.evaluate(() => {
    timeline.innerHTML = '<article><div data-testid="tweetText" lang="fr">Je prends le train.</div></article><article><p lang="de">dawns</p><p lang="en" id="dynamic">dawns</p></article><pre lang="en">dawns</pre><p>dawns</p>';
  });
  await page.waitForFunction(()=>painted('saved').includes('prends') && painted('known').includes('dawns'));
  assert.equal(await page.evaluate(()=>painted('known').filter(s=>s==='dawns').length),1);
  await page.evaluate(()=>{ document.querySelector('#dynamic').lang='de'; });
  await page.waitForFunction(()=>!painted('known').includes('dawns'));
  assert.equal(await page.evaluate(()=>requests.length),1);
  await page.evaluate(async () => {
    data.items = data.items.filter(i=>i.language !== 'en-US');
    data.items[0].status = 'saved';
    await marks.refresh();
  });
  await page.waitForFunction(()=>painted('saved').includes('dawn') && !painted('saved').includes('take off'));
  assert.deepEqual(await page.evaluate(()=>[...row.children].map(b=>b.dataset.vocabStatus||null)),[null,null,'saved']);
  await page.evaluate(async()=>{ data.enabled=false; await marks.refresh(); });
  assert.deepEqual(await page.evaluate(()=>[CSS.highlights.has('peak-distance-saved'), ...[...row.children].map(b=>b.hasAttribute('data-vocab-status'))]),[false,false,false,false]);
  assert.deepEqual(await page.evaluate(()=>requests.map(m=>m.kind)),['vocabIndex','vocabIndex','vocabIndex']);
  console.log('Firefox vocabulary marking passed: one index read, source languages, forms, longest phrases, native selection, X mutations, subtitle states and preference changes.');
} finally { await browser.close(); }
