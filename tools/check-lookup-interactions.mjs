// Built MV3 extension and real word card; disposable profile, controlled services, no real AI calls.
// Run: npm run build && node tools/check-lookup-interactions.mjs
import { extensionPath as extension } from './extension-path.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const profile = await mkdtemp(join(tmpdir(), 'pd-lookup-interactions-'));
const context = await chromium.launchPersistentContext(profile, {
  ...(process.env.BLC_CHROME ? { executablePath: process.env.BLC_CHROME } : { channel: 'chromium' }),
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
context.setDefaultTimeout(8000);
const errors = [];
context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const control = await context.newPage();
  await control.goto(`${base}/options.html`);
  await worker.evaluate(async () => {
    await chrome.storage.local.set({ displayLanguage: 'zh-Hans', deepseekApiKey: 'disposable-test-key', aiLookupFallback: true });
    globalThis.lookupMode = 'ai';
    globalThis.aiCalls = 0;
    globalThis.fetch = async url => {
      const address = String(url);
      if (lookupMode === 'dictionary' && address.includes('cambridge')) {
        const response = new Response('<div class="entry-body"><div class="entry-body__el"><span class="headword">steady</span><span class="ipa">ˈsted.i</span><div class="def-block"><span class="trans dtrans">稳定的</span></div></div></div>');
        Object.defineProperty(response, 'url', { value: address });
        return response;
      }
      if (lookupMode === 'dictionary' && address.includes('youdao')) {
        return Response.json({ec:{word:[{'return-phrase':{l:{i:'steady'}},trs:[{tr:[{l:{i:['adj. 平稳的']}}]}]}]}});
      }
      if (address.includes('youdao')) return new Response('{}', { status: lookupMode === 'dictionary-failure' ? 429 : 200 });
      if (address.includes('cambridge')) return new Response('<html></html>', { status: lookupMode === 'dictionary-failure' ? 429 : 200 });
      if (address.includes('translate.googleapis.com')) return Response.json([[['受控免费译文']]]);
      if (address.includes('/chat/completions')) {
        globalThis.aiCalls++;
        return lookupMode === 'ai-failed' ? new Response('{}', { status: 503 }) : Response.json({ choices: [{ message: { content: '释义：受控 AI 释义\n语境：保持健康的能力' }, finish_reason: 'stop' }] });
      }
      throw new Error(`Unexpected service: ${address}`);
    };
  });
  await context.route('https://example.com/lookup**', route => {
    const word = new URL(route.request().url()).searchParams.get('word');
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="en"><body><p id="sentence">Being ${word} is a skill.</p></body></html>` });
  });
  const page = await context.newPage();
  async function openWord(word) {
    await page.goto(`https://example.com/lookup?word=${word}`);
    await page.locator('html[data-blc-web]').waitFor();
    await page.locator('#sentence').evaluate((element, word) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node, offset;
      while ((node = walker.nextNode()) && (offset = node.textContent.indexOf(word)) < 0) {}
      if (!node) throw new Error('Word missing from the fixture');
      const range = document.createRange(); range.setStart(node, offset); range.setEnd(node, offset + word.length);
      getSelection().removeAllRanges(); getSelection().addRange(range); document.dispatchEvent(new Event('selectionchange'));
    }, word);
    await page.getByRole('button', { name: '查词', exact: true }).click();
  }
  const card = page.locator('#blc-lookup-popup .card');
  await openWord('fit');
  await card.getByText('受控 AI 释义', { exact: false }).waitFor();
  assert.equal(await worker.evaluate(() => aiCalls), 1);
  const bookmark = card.locator('.save');
  await bookmark.click();
  await card.locator('.save.is-saved:enabled').waitFor();
  await openWord('fit');
  await card.locator('#blc-more').click();
  await card.locator('.usage[aria-pressed=true]:enabled').click();
  await card.locator('.usage[aria-pressed=false]:enabled').waitFor();
  assert.equal(await card.locator('.save.is-saved').count(),1);
  await openWord('fit');
  await card.locator('#blc-more').click();
  await card.locator('.usage[aria-pressed=false]:enabled').waitFor();
  assert.equal(await card.locator('.save.is-saved').count(),1);
  const entry = await control.evaluate(() => chrome.runtime.sendMessage({type:'getEntry',key:'en::fit'}));
  assert.equal(entry.entry.contexts.length, 0);
  assert.ok((await control.evaluate(()=>chrome.runtime.sendMessage({type:'vocabIndex'}))).items.some(e=>e.key==='en::fit'));
  console.log('PASS removing the last usage preserves the saved word, bookmark and marker index');
  await openWord('fit');
  await card.getByText('受控 AI 释义', { exact: false }).waitFor();
  assert.equal(await worker.evaluate(() => aiCalls), 1);
  assert.ok((await card.innerText()).includes('保持健康的能力'));
  assert.ok(!(await card.innerText()).includes('正在查词'));
  console.log('PASS first and cached AI definitions render the same answer with one AI fixture call');
  for (const [mode, word, notice] of [
    ['dictionary-failure', 'fitdictionary', '词典暂不可用，当前显示免费译文'],
    ['ai-failed', 'fitaifailed', 'AI 释义失败，当前显示免费译文'],
    ['ai-unconfigured', 'fitunconfigured', '尚未配置 AI，当前显示免费译文'],
  ]) {
    await worker.evaluate(async mode => { globalThis.lookupMode = mode; if (mode === 'ai-unconfigured') await chrome.storage.local.set({ deepseekApiKey: '' }); }, mode);
    const calls = await worker.evaluate(() => aiCalls);
    await openWord(word);
    await card.getByText(notice, { exact: true }).waitFor();
    assert.ok((await card.innerText()).includes('受控免费译文'));
    if (mode !== 'ai-failed') assert.equal(await worker.evaluate(() => aiCalls), calls);
    await openWord(word);
    await card.getByText(notice, { exact: true }).waitFor();
    console.log(`PASS ${mode}: free translation retains the failure reason and AI authorization boundary`);
  }
  await worker.evaluate(async () => { globalThis.lookupMode = 'ai'; await chrome.storage.local.set({ deepseekApiKey: 'disposable-test-key' }); });
  await openWord('fitunconfigured');
  await card.getByText('受控 AI 释义', { exact: false }).waitFor();
  console.log('PASS cached free translation does not bypass newly configured AI fallback');

  await worker.evaluate(async () => {
    globalThis.lookupMode = 'dictionary';
    await chrome.storage.local.set({panelMode:'floating',primaryDictionary:'cambridge'});
  });
  const initialAiCalls = await worker.evaluate(() => aiCalls);
  await openWord('steady');
  const dictionary = card.locator('#blc-dictionary-trigger');
  const menu = card.locator('#blc-dictionary-menu');
  await card.getByText('稳定的', {exact:true}).waitFor();
  await card.locator('#blc-details').click();
  assert.equal(await dictionary.innerText(), '剑桥英汉');
  assert.equal(await dictionary.evaluate(node=>getComputedStyle(node).borderTopWidth), '0px');
  await dictionary.click();
  assert.equal(await menu.locator('[value=default]').getAttribute('aria-pressed'), 'true');
  assert.match(await menu.getByRole('link',{name:'词典原页'}).getAttribute('href'),/dictionary\.cambridge\.org/);
  await menu.getByRole('button',{name:'有道'}).click();
  await card.getByText('平稳的',{exact:false}).waitFor();
  assert.equal(await dictionary.innerText(),'有道');
  assert.equal(await worker.evaluate(() => aiCalls),initialAiCalls);
  assert.equal(await card.locator('#blc-explanation').isVisible(),false);
  await card.locator('#blc-back').click();
  await card.locator('#blc-more').click();
  await card.getByRole('button',{name:'解释原句',exact:true}).click();
  const explanation=card.locator('#blc-explanation');
  await explanation.getByText('保持健康的能力',{exact:false}).waitFor();
  assert.equal(await explanation.evaluate(node=>node.previousElementSibling.matches('.ctx')),true);
  await card.locator('#blc-more').click();
  await card.getByRole('button',{name:'收起原句解释'}).click();
  await card.locator('#blc-more').click();
  await card.getByRole('button',{name:'查看原句解释'}).press('Enter');
  await explanation.waitFor();
  assert.equal(await worker.evaluate(() => aiCalls),initialAiCalls+1);
  await card.locator('#blc-more').click();
  await card.getByRole('button',{name:'带原句提问'}).click();
  const chat=page.frameLocator('#pd-floating-panel iframe');
  await chat.locator('#chat-attachment-summary').filter({hasText:'steady'}).waitFor();
  await chat.locator('#chat-input').evaluate(node=>{
    if(document.activeElement!==node) throw new Error('Input did not receive focus');
  });
  assert.equal(await worker.evaluate(() => aiCalls),initialAiCalls+1);
  assert.equal(await chat.locator('#chat-list .msg').count(),0);
  console.log('PASS compact dictionary menu, one-click explanation alongside the sentence, and one-click attach with focus and no send');

  await openWord('steady');
  await card.getByText('稳定的',{exact:true}).waitFor();
  await card.locator('#blc-details').click();
  assert.deepEqual(errors, []);
  await control.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 0); });
  // Runtime reload invalidates an already-open card. Waiting for that boundary is intentional.
  await page.waitForTimeout(250);
  await dictionary.click();
  await menu.getByRole('button',{name:'剑桥英汉'}).click();
  await card.getByText('扩展已更新，请刷新当前网页', { exact: true }).waitFor();
  assert.equal(await card.getByRole('button', { name: '重试', exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS real extension reload: stale word card requests a page refresh instead of an ineffective retry');
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}
