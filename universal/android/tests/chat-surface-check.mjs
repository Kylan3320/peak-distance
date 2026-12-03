import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = new URL('../../../', import.meta.url);
const build = fileURLToPath(new URL('universal/demos/apk/build.mjs',root));
for (const flags of [[], ['--agent']]) execFileSync(process.execPath,[build,...flags]);
const browser = await chromium.launch({channel:'chrome'});
try {
  const context = await browser.newContext({viewport:{width:390,height:800},reducedMotion:'reduce'});
  async function inspect(dir) {
    const page = await context.newPage();
    await page.goto(new URL('.output/'+dir+'/ui/index.html?scene=agent',root).href);
    const chat = page.locator('#chat-page .pdc-page'), input = chat.locator('.pdc-shell textarea');
    await input.waitFor();
    const measure = () => chat.evaluate(root => {
      const box = selector => {
        const b = root.querySelector(selector).getBoundingClientRect();
        return [b.x,b.y,b.width,b.height].map(Math.round);
      };
      return {head:box('.pdc-head'), hero:box('.pdc-log h2'), composer:box('.pdc-shell'), voice:box('[aria-label=开始语音]')};
    });
    const atRest = await measure();
    assert.equal(await input.getAttribute('placeholder'),'问点什么…');
    await input.focus(); await input.fill('测试输入\n第二行');
    const expanded = await measure();
    assert.equal(await input.getAttribute('placeholder'),'');
    assert.ok(await chat.locator('[data-action=models]').isVisible());
    await chat.locator('[data-action=tools]').click();
    const tools = await chat.locator('.pdc-menu button').allTextContents();
    await page.keyboard.press('Escape');
    await input.fill(''); await chat.locator('.pdc-head').click({position:{x:100,y:18}});
    await chat.getByRole('button',{name:'历史对话'}).click();
    const drawer = page.getByRole('dialog',{name:'历史对话'});
    await drawer.locator('footer button').click();
    await page.locator('#settings[open]').waitFor();
    await page.close();
    return {atRest,expanded,tools};
  }
  const demo = await inspect('apk-agent-demo'), apk = await inspect('apk-interface-demo');
  assert.deepEqual(apk.tools,demo.tools);
  for(const state of ['atRest','expanded']) for(const k of Object.keys(demo[state])) {
    const expected=demo[state][k], actual=apk[state][k];
    assert.ok(actual.every((value,i)=>Math.abs(value-expected[i])<=2),
      state+' '+k+' differs: demo '+expected+' vs APK '+actual);
  }
  console.log('Packaged chat matches the demo: landing, compact/expanded composer, tools and history settings.');
} finally { await browser.close(); }
