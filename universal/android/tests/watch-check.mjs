// Exercise the installed learning UI and its packaged local sentence predictor in Chrome.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { chromium } from 'playwright-core';

const app = fileURLToPath(new URL('../', import.meta.url)),
  scratch = await mkdtemp(join(tmpdir(), 'peak-watch-'));
execFileSync(process.execPath, [join(app, 'build-web.mjs'), scratch]);
const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.replace(/^\/+/, '');
  if (!name.startsWith('ui/') || name.includes('..')) {
    res.writeHead(404).end();
    return;
  }
  try {
    const mime = name.endsWith('.js')
      ? 'text/javascript'
      : name.endsWith('.html')
        ? 'text/html'
        : name.endsWith('.css')
          ? 'text/css'
          : 'application/octet-stream';
    res.setHeader('content-type', mime);
    res.end(await readFile(join(scratch, name)));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    window.calls = [];
    window.done = false;
    window.PeakHost = {
      request(id, method, raw) {
        const p = JSON.parse(raw);
        calls.push({ method, ...p });
        const result =
          method === 'library.restore'
            ? {
                files: {
                  '.peak-distance/identity.json': '{"vaultId":"language-check","formatVersion":1}',
                  '偏好.md': '默认理解语言: zh-Hans\n' + window.testPreference,
                },
              }
            : method === 'learning.services'
              ? { active: 'openai', profiles: {} }
              : method === 'learning.reference'
                ? { status: 200, body: JSON.stringify([[['译文']]]) }
                : method === 'ready' ? (window.incomingVideo ? 'share' : 'launcher') : true;
        const reply = () => {
          PD.reply([id, result, null]);
          if (method === 'ready') {
            window.done = true;
            if (window.incomingVideo)
              PD.event(['selected', { videoId: window.incomingVideo, entry: 'share', seconds: 4 }]);
          }
        };
        if (
          method === 'learning.reference' &&
          new URL(p.url).searchParams.get('q') === window.delayedWord
        )
          window.finishLookup = reply;
        else setTimeout(reply, 0);
      },
    };
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/ui/index.html');
  await page.waitForFunction(() => window.done);
  const nav = page.getByRole('navigation', { name: '主导航' });
  await page.locator('#exit-browse').waitFor();
  assert.ok(await page.evaluate(() => calls.some(c => c.method === 'browse')));
  assert.equal(await nav.count(), 0);
  await page.locator('#exit-browse').click();
  assert.equal(await page.locator('.film-choice').count(), 0);
  for (const tab of ['book', 'chat', 'content']) {
    const button = nav.locator('[data-page=' + tab + ']');
    await button.click();
    assert.equal(await button.getAttribute('aria-current'), 'page');
    assert.equal(await button.locator('svg').evaluate(el => el.getBoundingClientRect().width), 24);
  }
  await page.getByRole('button', { name: '搜索 YouTube', exact: true }).click();
  await page.locator('#film-search').fill('skiing');
  await page.locator('#film-search').press('Enter');
  await page.waitForFunction(() => calls.some(c => c.method === 'search' && c.query === 'skiing'));
  assert.equal(await nav.count(), 0);
  await page.locator('#exit-browse').click();
  const id = 'A1234567890';
  const send = (type, p) => page.evaluate(([t, d]) => PD.event([t, d]), [type, { videoId: id, ...p }]);
  const cmd = () => page.evaluate(() => calls.filter((c) => c.method === 'control'));
  const clear = () =>
    page.evaluate(() => {
      calls.length = 0;
    });
  const open = async (at = 0) => {
    await send('selected', { entry: 'home', seconds: at });
    await send('meta', { title: 'Two sentences', duration: 4 });
  };
  const base = {
    status: 'ready',
    trackKind: 'manual',
    trackLang: 'en',
    trackId: 'track-en',
    targetLanguage: 'zh-Hans',
  };
  const rows = [
    { startMs: 0, endMs: 2000, text: 'First.', translation: '第一。', from: 0, to: 6 },
    { startMs: 2000, endMs: 4000, text: 'Second.', translation: '第二。', from: 7, to: 14 },
  ];
  const units = rows.map((r, i) => ({
    ...r,
    cueIndex: i,
    blockStartMs: r.startMs,
    blockEndMs: r.endMs,
  }));
  async function restorePreference(value) {
    await page.evaluate((v) => {
      window.testPreference = v;
    }, value);
    await page.locator('[data-watch=settings]').click();
    await page.locator('details.vault-setting summary').click();
    await page.locator('[data-vault=restore]').click();
    await page.waitForFunction(
      () => document.querySelector('.vault-status')?.textContent === '学习库已恢复',
    );
    await page.locator('[data-act=settings-close]').click();
  }
  await open();
  await restorePreference('en -> fr\n');
  await send('captions', { ...base, cues: rows, units });
  await send('time', { seconds: 0.5, playing: true });
  assert.equal(
    await page.evaluate(() => calls.filter((c) => c.method === 'language').at(-1).language),
    'fr',
  );
  assert.doesNotMatch(await page.locator('.focus-lines').innerText(), /第一/);
  const frRows = rows.map((r) => ({ ...r, translation: 'Français.' })),
    frUnits = units.map((r) => ({ ...r, translation: 'Français.' }));
  await send('captions', { ...base, targetLanguage: 'fr', cues: frRows, units: frUnits });
  assert.match(await page.locator('.focus-lines').innerText(), /Français/);
  await restorePreference('');
  await open();
  await send('captions', { ...base, cues: rows, units });
  await send('time', { seconds: 0.2, playing: true });
  await clear();
  await page.locator('[data-watch=settings]').click();
  await page.locator('[data-act=settings-close]').click();
  await page.waitForFunction(() => calls.some((c) => c.action === 'play'));
  await send('time', { seconds: 0.3, playing: true });
  await page.locator('[data-watch=settings]').click();
  await page.evaluate(() => PD.event(['background', {}]));
  await clear();
  await page.locator('[data-act=settings-close]').click();
  await page.waitForTimeout(50);
  assert.ok(!(await cmd()).some((c) => c.action === 'play'));
  await page.locator('[data-watch=settings]').click();
  await page.locator('#settings [data-act=auto]').click();
  await page.locator('[data-act=settings-close]').click();
  await send('time', { seconds: 1.2, playing: true });
  await clear();
  await send('time', { seconds: 2.01, playing: false });
  assert.match(await page.locator('.focus-lines').innerText(), /First/);
  await page.locator('[data-watch=replay]').click();
  assert.equal((await cmd()).find((c) => c.action === 'seek').seconds, 0);
  await send('time', { seconds: 1.3, playing: true });
  await clear();
  await send('time', { seconds: 0.5, playing: true, seekSerial: 1 });
  assert.ok((await cmd()).some((c) => c.action === 'stopAt' && c.seconds === 2));
  await open(500);
  assert.ok((await cmd()).some((c) => c.action === 'seek' && c.seconds > 3 && c.seconds <= 4));
  await send('time', { seconds: 3.85, playing: false });
  await page.locator('[data-watch=share]').click();
  assert.equal(
    await page.evaluate(() => calls.findLast((c) => c.method === 'copy').url.split('&t=')[1]),
    '3s',
  );
  await open();
  await send('captions', {
    ...base,
    cues: rows,
    units: [{ ...units[0], text: 'First. Second.', endMs: 4000, to: 14 }],
  });
  await send('time', { seconds: 1, playing: true });
  await page.locator('.focus-lines [data-word="Second"]').click();
  assert.match(await page.locator('#word-sheet .word-example').textContent(), /Second\./);
  await page.locator('[data-watch=save-word]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-watch=save-word]')?.getAttribute('aria-pressed') === 'true',
  );
  await page.locator('[data-watch=save-word]').click();
  assert.match(await page.locator('#book-page').innerText(), /Second\./);
  await page.locator('.app-nav [data-page=content]').click();
  await page.locator('[data-watch=range]').click();
  await page.locator('[data-pick="0"]').click();
  await page.locator('[data-pick="1"]').click();
  await page.locator('[data-watch=range-ask]').click();
  assert.equal(await page.locator('dialog[open]').count(), 1);
  await page.evaluate(() => PD.back());
  await page.evaluate(() => PD.back());
  const raw = ['did you lock the', 'door we missed', 'the train should', 'we walk'].map((text, i) => ({
    text,
    start: i * 1000,
    dur: 1000,
    lastOff: i * 1000,
  }));
  const early = raw.map((r, i) => ({
    text: r.text,
    startMs: r.start,
    endMs: r.start + r.dur,
    from: i * 20,
    to: i * 20 + r.text.length,
    segmentationFallback: true,
  }));
  await send('captions', {
    ...base,
    trackKind: 'asr',
    revision: 2,
    cues: early,
    units: [],
    rawBlocks: raw,
  });
  await page.waitForFunction(
    () => !document.querySelector('#watch')?.innerText.includes('正在整理句界'),
    {},
    { timeout: 25000 },
  );
  const sentences = await page.locator('#list .line-text > p:first-child').allTextContents();
  assert.equal(sentences.join(' '), raw.map((r) => r.text).join(' '));
  assert.notDeepEqual(
    sentences,
    raw.map((r) => r.text),
  );
  assert.ok(sentences.includes('did you lock the door'));
  // Make the old ID through the app's public save action, then re-open the range-aware track.
  await send('captions', { ...base, cues: [{ text: 'Again.', startMs: 0, endMs: 1000 }], units: [] });
  await page.locator('[data-watch=sentence]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-watch=sentence]')?.getAttribute('aria-pressed') === 'true',
  );
  const ranged = { text: 'Again.', startMs: 0, endMs: 1000, from: 0, to: 6 };
  await send('captions', { ...base, cues: [ranged], units: [] });
  assert.equal(await page.locator('[data-watch=sentence]').getAttribute('aria-pressed'), 'true');
  await send('captions', { ...base, cues: [ranged, { ...ranged, from: 7, to: 13 }], units: [] });
  assert.deepEqual(
    await page
      .locator('[data-watch=sentence]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('aria-pressed'))),
    ['false', 'false'],
  );
  await send('captions', { ...base, cues: [ranged], units: [] });
  await page.locator('[data-watch=sentence]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-watch=sentence]')?.getAttribute('aria-pressed') === 'false',
  );
  for (const [word, remove] of [
    ['novembre', false],
    ['decembre', true],
  ]) {
    await open();
    const french = {
      text: word + '.',
      translation: '月份。',
      startMs: 0,
      endMs: 2000,
      from: 0,
      to: word.length + 1,
    };
    await send('captions', {
      ...base,
      trackLang: 'fr',
      trackId: 'track-fr',
      cues: [french],
      units: [{ ...french, cueIndex: 0, blockStartMs: 0, blockEndMs: 2000 }],
    });
    await send('time', { seconds: 1.86, playing: true });
    await page.evaluate((w) => {
      window.delayedWord = w;
      window.finishLookup = null;
    }, word);
    await page.locator('.focus-lines .token').click();
    await page.waitForFunction(() => !!window.finishLookup);
    await page.locator('[data-watch=save-word]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-watch=save-word]')?.getAttribute('aria-pressed') === 'true',
    );
    await clear();
    await page.locator('[data-watch=close]').click();
    assert.ok(
      (await cmd()).some((c) => c.action === 'play'),
      'a user lookup at 1.86s still owns its pause',
    );
    await page.locator('.app-nav [data-page=book]').click();
    const saved = page
      .locator('.book-entry')
      .filter({ has: page.getByRole('button', { name: word, exact: true }) });
    const savedContext = saved.getByRole('button', { name: '移除这条原句' });
    if (remove) {
      await savedContext.click();
      await savedContext.waitFor({ state: 'detached' });
    }
    await page.evaluate(() => window.finishLookup());
    if (remove) {
      await page.waitForTimeout(80);
      assert.equal(await savedContext.count(), 0);
      assert.equal(await saved.locator('.book-meaning').count(), 0);
    } else await saved.getByText('译文', { exact: true }).waitFor();
    await page.locator('.app-nav [data-page=content]').click();
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const entryUrl = page.url();
  await page.addInitScript(() => {
    if (location.search === '?resume') {
      localStorage.setItem('video-history', JSON.stringify({
        A1234567890: { videoId: 'A1234567890', title: 'Two sentences', seconds: 2, seen: 1 },
      }));
    } else if (location.search === '?share') {
      localStorage.removeItem('video-history');
      window.incomingVideo = 'A1234567890';
    }
  });
  await page.goto(entryUrl + '?resume');
  await page.locator('.film-choice').getByText('Two sentences').waitFor();
  assert.equal(await page.locator('.film-choice').count(), 1);
  assert.ok(!await page.evaluate(() => calls.some(c => c.method === 'browse')));
  await page.goto(entryUrl + '?share');
  await page.waitForFunction(() => calls.some(c => c.method === 'open' && c.videoId === 'A1234567890'));
  assert.ok(!await page.evaluate(() => calls.some(c => c.method === 'browse')));
  console.log(
    '390px watch UI passed: block-end replay, native seek rearm, bounded resume, second-sentence word, range question, legacy bookmarks, late word fill/removal, near-boundary pause and real local ASR prediction.',
    sentences,
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(scratch, { recursive: true, force: true });
}
