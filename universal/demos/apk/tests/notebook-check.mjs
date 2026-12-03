import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = new URL('../../../../', import.meta.url);
execFileSync(process.execPath,[fileURLToPath(new URL('universal/demos/apk/build.mjs',root)),'--agent']);
const demo = new URL('.output/apk-agent-demo/notebook.html',root);
const browser = await chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage({viewport:{width:360,height:760},hasTouch:true,reducedMotion:'reduce'});
  await page.goto(demo.href);
  const f = page.frameLocator('iframe');
  const el = s => f.locator(s), button = name => f.getByRole('button',{name,exact:true});
  const cdp = await page.context().newCDPSession(page);
  async function holdFirst() {
    const rect = await el('.book-entry').first().boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:rect.x+40,y:rect.y+20}]});
    await f.getByRole('heading',{name:'已选 1 项'}).waitFor();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.equal(await el('[data-pick][aria-pressed=true]').count(),1);
  }
  const expected = {};
  const extraFields = {词语:'definition',句子:'translation',知识点:'title'};
  for (const [kind,key] of [['词语','note'],['句子','note'],['知识点','body']]) {
    await button(kind).click();
    assert.ok(await el('.book-entry').count()>=2);
    await button('编辑'+kind).first().click();
    assert.equal(await button('保存修改').locator('svg').count(),1);
    assert.equal(await button('保存修改').innerText(),'');
    await button('取消编辑').click();
    await holdFirst();
    await el('[data-pick][aria-pressed=false]').first().click();
    await button('编辑所选条目').click();
    const inputs=el('[data-field='+key+']');
    assert.equal(await inputs.count(),2);
    const values=['第一条 '+kind+'\n## 笔记','第二条 '+kind];
    for(let i=0;i<2;i++) await inputs.nth(i).fill(values[i]);
    await el('[data-field='+extraFields[kind]+']').first().fill('自定义'+kind);
    expected[kind]=values;
    await button('保存修改').click();
    await f.getByText('批量修改已保存',{exact:true}).waitFor();
    await button('选择条目').click(); await button('全选').click(); await button('编辑所选条目').click();
    assert.deepEqual((await inputs.evaluateAll(es=>es.map(e=>e.value))).sort(),values.slice().sort());
    await button('取消编辑').click(); await button('退出多选').click();
  }
  await button('词语').click();
  await holdFirst(); await button('全选').click(); await f.getByLabel('调整所选词语的复习状态').click(); await button('暂停原句复习').click();
  await f.getByText('已更新 2 个词语',{exact:true}).waitFor();
  await el('#book-page [aria-label=设置]').click(); await el('.backup-setting summary').click();
  await el('body').evaluate(()=>{const old=window.PeakHost.request;window.PeakHost.request=(id,m,raw)=>{
    if(m==='library.export'){window.reviewFiles=JSON.parse(raw).files;return window.PD.reply([id,{folder:'测试'},null]);}
    return old(id,m,raw);};});
  await button('导出学习数据').click();
  await el('[data-kind=learning] .vault-status').filter({hasText:'测试'}).waitFor();
  const files=await el('body').evaluate(()=>window.reviewFiles);
  const restored=await browser.newPage({viewport:{width:320,height:720}});
  await restored.addInitScript(()=>{if(location.search.includes('scene=agent'))localStorage.setItem('peak-distance-agent-demo-v1',JSON.stringify({
    current:'OpenAI',models:{},configured:['OpenAI'],threads:[],seeded:true,seededNotebook:true
  }));});
  await restored.goto(demo.href);
  const rf=restored.frameLocator('iframe'), re=s=>rf.locator(s), rb=name=>rf.getByRole('button',{name,exact:true});
  await re('#book-page [aria-label=设置]').click();await re('.backup-setting summary').click();
  await re('body').evaluate((_,files)=>{const old=window.PeakHost.request;window.PeakHost.request=(id,m,raw)=>m==='library.restore'
    ? window.PD.reply([id,{files},null]):old(id,m,raw);},files);
  await rb('恢复学习数据').click();
  await re('[data-kind=learning]:not([aria-busy]) .vault-status:not([hidden])').waitFor();
  assert.equal(await re('[data-kind=learning] .vault-status').innerText(),'学习数据已恢复');
  await re('[data-act=settings-close]').click();
  for (const [kind,key] of [['词语','note'],['句子','note'],['知识点','body']]) {
    await rb(kind).click(); await rb('选择条目').click(); await rb('全选').click(); await rb('编辑所选条目').click();
    assert.deepEqual((await re('[data-field='+key+']').evaluateAll(es=>es.map(e=>e.value))).sort(),expected[kind].slice().sort());
    assert.ok((await re('[data-field='+extraFields[kind]+']').evaluateAll(es=>es.map(e=>e.value))).includes('自定义'+kind));
    assert.ok(await re('body').evaluate(e=>e.scrollWidth<=e.clientWidth));
    await rb('取消编辑').click(); await rb('退出多选').click();
  }
  console.log('Single-tap editing, touch long-press multi-edit, review selection and learning backup round-trip passed for all three collections.');
} finally { await browser.close(); }
