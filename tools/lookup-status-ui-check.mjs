// Exercise the real lookup component with a legacy entry and controlled dictionary response.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';

const code = (await build({stdin:{contents:"export {createLookupPopup} from './shared/lookupPopup';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'iife',globalName:'LookupTest',plugins:[{
  name:'inline-css',setup(b){b.onResolve({filter:/\.css\?inline$/},a=>({path:resolve(a.resolveDir,a.path.replace('?inline','')),namespace:'inline-css'}));b.onLoad({filter:/.*/,namespace:'inline-css'},async a=>({contents:await readFile(a.path,'utf8'),loader:'text'}));}
}]})).outputFiles[0].text;
const browser = await chromium.launch({executablePath:process.env.BLC_CHROME||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
try {
  const page=await browser.newPage({viewport:{width:800,height:800}});
  await page.setContent('<!doctype html><html lang="zh-CN"><body></body></html>');
  await page.evaluate(()=>{window.browser={runtime:{getURL:()=>'',onMessage:{addListener(){}},sendMessage:async()=>({ok:true,settings:{appearanceTheme:'minimal'}})}};});
  await page.addScriptTag({content:code});
  await page.evaluate(()=>{
    window.statusWrites=[];
    window.lookupCalls=0;
    window.lookupEntry={key:'en::pragmatic',status:'learning',contexts:[{id:1,url:'https://example.com',sentence:'Uh they’re so they’re quite pragmatic'}]};
    const lookup=LookupTest.createLookupPopup({send:async m=>{
      if(m.type==='getEntry')return {ok:true,entry:window.firstVisit?null:window.lookupEntry,vaultId:null};
      if(m.type==='viewVocabEntry'){ window.viewed=m.key;return {ok:true}; }
      if(m.type==='deleteVocabContext'){
        if(window.failRemove)return {ok:false,error:'io'};
        window.lookupEntry.contexts=window.lookupEntry.contexts.filter(c=>c.id!==m.contextId);
        return {ok:true};
      }
      if(m.type==='lookup')return {ok:true,result:{kind:'dictionary',entry:{source:'youdao',expression:'pragmatic',headword:'pragmatic',phonetic:'præɡˈmætɪk',url:'https://example.com',senses:[{partOfSpeech:'adj.',definition:'讲求实际的，务实的',example:'Robin took a pragmatic look at her situation.',exampleTranslation:'罗宾从务实的角度看待她的状况。'},{definition:'实际的'}]}}};
      if(m.type==='setStatus'){window.statusWrites.push(m.status);window.lookupEntry.status=m.status;}
      if(m.type==='save'){
        window.firstVisit=false;window.lookupCalls++;
        await new Promise(resolve=>setTimeout(resolve,80));
        if(window.failSave)return {ok:false,error:'io'};
        const id=window.lookupEntry.contexts.length+1;
        window.lookupEntry.contexts.push({id,url:m.snapshot.url,sentence:m.snapshot.sentence});
        window.lookupEntry.status=m.status??window.lookupEntry.status;
        return {ok:true,key:'en::pragmatic',contextId:id,status:window.lookupEntry.status,appended:true};
      }
      return {ok:true};
    }});
    window.lookup=lookup;
    lookup.open({snapshot:{source:'web',expression:'pragmatic',sentence:"Uh they’re so they’re quite pragmatic",url:'https://example.com',title:'Example',lang:'en'},subLine:'YouTube · 28:00 · en',onContinueAsk:()=>{}});
  });
  const card=page.locator('#blc-lookup-popup .card');
  const status=card.locator('.save.is-saved');
  await status.waitFor();
  assert.equal(await card.locator('.ctx,.example').count(),0);
  await card.locator('#blc-details').click();
  await card.locator('.example').waitFor();
  await card.locator('#blc-sense-1').click();
  assert.equal(await card.locator('.example').count(),0);
  await card.locator('#blc-back').click();
  assert.match(await card.locator('.gloss').innerText(),/实际的/);
  assert.ok(await status.evaluate(el=>el.closest('.actions').querySelector('button')===el));
  assert.equal(await card.locator('.save-complete').count(),0);
  assert.equal(await status.getAttribute('aria-label'),'已收藏，查看词条');
  assert.ok(await card.locator('.usage').isHidden());
  assert.equal(await status.isEnabled(),true);
  for(const width of [800,320]) {
    await page.setViewportSize({width,height:800});
    const geometry=await card.evaluate(el=>{const row=el.querySelector('.actions').getBoundingClientRect(),close=el.querySelector('.close').getBoundingClientRect();return {rightGap:row.right-close.right,overflow:el.scrollWidth>el.clientWidth};});
    assert.ok(Math.abs(geometry.rightGap)<1 && !geometry.overflow,JSON.stringify(geometry));
    if(width===800) await card.screenshot({path:join(tmpdir(),'pd-lookup-status.png')});
  }
  await card.locator('.close').click();
  await page.locator('#blc-lookup-popup').waitFor({state:'detached'});

  const open=sentence=>page.evaluate(sentence=>window.lookup.open({snapshot:{source:'web',expression:'pragmatic',sentence,url:'https://example.com',title:'Example',lang:'en'},onContinueAsk:()=>{}}),sentence);
  await page.evaluate(()=>{window.lookupEntry.status='known';});
  await open('A new pragmatic approach.');
  await card.locator('#blc-more').click();
  const usage=card.locator('.usage');
  assert.equal(await status.count(),1);
  assert.equal(await usage.getAttribute('aria-pressed'),'false');
  assert.ok(await usage.evaluate(el=>el.parentElement.firstElementChild===el));
  await page.evaluate(()=>{window.failSave=true;});
  await usage.click();
  await card.getByRole('button',{name:'保存失败，请重试。'}).waitFor();
  assert.equal(await usage.getAttribute('aria-pressed'),'false');
  await page.evaluate(()=>{window.failSave=false;});
  await usage.evaluate(el=>{el.click();el.click();});
  await card.locator('.usage[aria-pressed=true]:enabled').waitFor();
  assert.equal(await page.evaluate(()=>window.lookupCalls),2);
  assert.equal(await page.evaluate(()=>window.lookupEntry.status),'known');
  assert.deepEqual(await page.evaluate(()=>window.statusWrites),[]);
  await page.evaluate(()=>window.lookup.close());
  await open('A new pragmatic approach.');
  await card.locator('#blc-more').click();
  await card.locator('.usage[aria-pressed=true]').waitFor();
  await page.evaluate(()=>{window.failRemove=true;});
  await usage.click();
  await card.getByRole('button',{name:'移除失败，请重试。'}).waitFor();
  await page.evaluate(()=>{window.failRemove=false;});
  await usage.click();
  await card.locator('.usage[aria-pressed=false]').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.lookupEntry.contexts.map(c=>c.id)),[1]);
  await status.click();
  await page.locator('#blc-lookup-popup').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.viewed),'en::pragmatic');
  await page.evaluate(()=>{window.firstVisit=true;});
  await page.emulateMedia({reducedMotion:'reduce'});
  await open('Another pragmatic approach.');
  const firstBookmark=card.locator('.save:not(.is-saved):enabled');
  await firstBookmark.waitFor();
  assert.equal(await usage.count(),0);
  await firstBookmark.click();
  await card.locator('.save.is-saved.save-complete').waitFor();
  assert.equal(await usage.getAttribute('aria-pressed'),'true');
  assert.equal(await status.locator('svg').evaluate(el=>getComputedStyle(el).animationName),'none');
  console.log('PASS first-slot bookmark, collection-only state, failed save/retry, duplicate click, new-context save, independent removal, open entry and narrow layout');
} finally {await browser.close();}
