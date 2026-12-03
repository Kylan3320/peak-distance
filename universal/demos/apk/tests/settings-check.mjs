import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const build = fileURLToPath(new URL('../build.mjs', import.meta.url));
for (const args of [[], ['--agent']]) execFileSync(process.execPath, [build, ...args]);
const output = new URL('../../../../.output/', import.meta.url);
const browser = await chromium.launch({ channel: 'chrome' });

async function settings(url) {
  const page = await browser.newPage({ viewport: {width: 360, height: 780}, reducedMotion: 'reduce' });
  try {
    await page.goto(new URL(url, output).href);
    const frame = page.frameLocator('iframe');
    const row = selector => frame.locator(selector);
    const surfaces = await row('#settings').evaluate(el => [getComputedStyle(el).backgroundColor,
      ...Array.from(el.querySelectorAll('.settings-list'), group => getComputedStyle(group).backgroundColor)]);
    assert.deepEqual(surfaces,['rgb(246, 246, 247)', ...Array(3).fill('rgb(255, 255, 255)')]);
    const language = row('.languageSetting summary');
    await language.hover();
    await page.mouse.down();
    try {
      assert.equal(await language.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    } finally { await page.mouse.up(); }
    const chosenLanguage = row('.languageList button[aria-pressed=true]');
    await chosenLanguage.waitFor();
    assert.equal(await chosenLanguage.locator('svg').count(), 1);
    assert.equal(await chosenLanguage.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    await chosenLanguage.press('Escape');
    assert.equal(await language.evaluate(el => document.activeElement === el && getComputedStyle(el.lastElementChild).outlineStyle === 'solid'), true);
    await row('.firefox-setting summary').click();
    await row('#receiver-status[data-signal=receiving]').waitFor();
    const receiver = frame.getByRole('switch', {name:'接收收藏'});
    const pairing = await receiver.evaluate(button => {
      const track = button.querySelector('.settings-switch').getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      if (track.top < rect.top || track.bottom > rect.bottom || track.right > rect.right) throw Error('接收开关越出所在行');
      return { extraThumb: getComputedStyle(button, '::after').content, trackWidth: track.width,
        rows: [...button.closest('.pair-panel').querySelectorAll('button')].filter(b=>b.getClientRects().length).map(b=>b.textContent.trim()) };
    });
    assert.deepEqual(pairing,{extraThumb:'none',trackWidth:36,rows:['接收收藏','管理配对']});
    await receiver.click();
    await row('#receiver-status[data-signal=pause]').waitFor();
    await row('.access-setting summary').click();
    const access = await row('.access-choice input').evaluateAll(inputs => inputs.map(input => {
      const style = getComputedStyle(input), thumb = getComputedStyle(input, '::before');
      return [input.name, input.checked, style.width, style.height, style.backgroundColor, thumb.width, thumb.transform];
    }));
    assert.deepEqual(access.map(a=>a.slice(0,4)), [
      ['web',true,'36px','22px'], ['library',true,'36px','22px'], ['chats',false,'36px','22px'],
    ]);
    await frame.getByRole('switch', {name:'联网搜索'}).click();
    await row('.backup-setting summary').click();
    const actions = await row('.backup-setting button').evaluateAll(buttons => buttons.map(button =>
      [button.getAttribute('aria-label'), button.closest('[data-kind]').dataset.kind, button.dataset.vault, button.textContent.trim()]));
    assert.deepEqual(actions, [
      ['导出学习数据','learning','export',''], ['恢复学习数据','learning','restore',''],
      ['导出使用数据','usage','export',''], ['恢复使用数据','usage','restore',''],
    ]);
    assert.equal(await row('.service-settings .settings-list > details').count(), 3);
    await page.reload();
    await row('.access-setting summary').click();
    assert.equal(await frame.getByRole('switch', {name:'联网搜索'}).isChecked(),false);
    return {access, actions};
  } finally { await page.close(); }
}
try {
  const packaged = await settings('apk-interface-demo/index.html#settings');
  const demo = await settings('apk-agent-demo/services.html');
  assert.deepEqual(demo, packaged);
  console.log('Settings match in packaged Android UI and agent demo: receiver, permissions and independent backup rows.');
} finally { await browser.close(); }
