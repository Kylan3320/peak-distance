// node universal/android/tests/player-check.mjs [--live]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright-core';

const android = fileURLToPath(new URL('../', import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), 'peak-player-'));
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--autoplay-policy=no-user-gesture-required'],
});
try {
  execFileSync(process.execPath, [join(android, 'player-build.mjs'), scratch]);
  const scripts = join(android, 'app/src/main/assets/player');
  const shared = await readFile(join(scratch, 'player/subtitles.js'), 'utf8');
  const watch = await readFile(join(scripts, 'watch.js'), 'utf8');
  const search = await readFile(join(scripts, 'search.js'), 'utf8');
  const install = (page, id) =>
    page.evaluate(shared + '\n;' + watch + '\n;window.peakInstallStudyPlayer(' + JSON.stringify(id) + ',"zh-Hans")');
  const sample = (page) => page.evaluate(() => window.peakWatch.sample());
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 220 },
  });
  const page = await context.newPage();
  const media = await readFile(join(android, '../demos/media/reading-the-moon.mp4'));
  const id = 'A1234567890';
  let kind = 'manual',
    hasTracks = true,
    fail = false;
  const track = (lang, asr) => ({
    languageCode: lang,
    kind: asr ? 'asr' : '',
    baseUrl: 'https://m.youtube.com/api/timedtext?v=' + id + '&lang=' + lang + (asr ? '&kind=asr' : ''),
    isTranslatable: true,
  });
  const row = (start, text) => ({ tStartMs: start, dDurationMs: 2000, segs: [{ utf8: text }] });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/watch') {
      const tracks = !hasTracks
        ? []
        : kind === 'manual'
          ? [track('en', false), track('zh-Hans', false)]
          : [track('en', true)];
      const response = {
        videoDetails: { videoId: id, title: 'Clock fixture', author: 'Fixture', lengthSeconds: 16 },
        playabilityStatus: { status: 'OK' },
        captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } },
      };
      await route.fulfill({
        contentType: 'text/html',
        body:
          '<meta name="viewport" content="width=device-width"><div id="player-container-id"><div id="player"><div id="movie_player"><video muted controls preload="auto" src="/clip.mp4"></video></div></div><button style="position:absolute;z-index:5;right:0" aria-label="Enter fullscreen">Full</button></div><script>window.ytInitialPlayerResponse=' +
          JSON.stringify(response) +
          '</script>',
      });
    } else if (url.pathname === '/clip.mp4') {
      const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
      if (range) {
        const from = Number(range[1]),
          to = range[2] ? Number(range[2]) : media.length - 1;
        await route.fulfill({
          status: 206,
          contentType: 'video/mp4',
          body: media.subarray(from, to + 1),
          headers: {
            'accept-ranges': 'bytes',
            'content-range': 'bytes ' + from + '-' + to + '/' + media.length,
          },
        });
      } else
        await route.fulfill({
          contentType: 'video/mp4',
          headers: { 'accept-ranges': 'bytes' },
          body: media,
        });
    } else if (url.pathname === '/api/timedtext') {
      const chinese = url.searchParams.get('lang') === 'zh-Hans' || !!url.searchParams.get('tlang');
      await route.fulfill({
        contentType: 'application/json',
        body: fail
          ? ''
          : JSON.stringify({
              events: [
                row(0, chinese ? '第一句。' : 'The first line.'),
                row(2000, chinese ? '第二句。' : 'The second line.'),
              ],
            }),
      });
    } else await route.abort();
  });
  async function openFixture() {
    await page.goto('https://m.youtube.com/watch?v=' + id);
    await install(page, id);
  }
  async function collect(until) {
    const end = Date.now() + 7000;
    let last;
    while (Date.now() < end) {
      const packet = await sample(page);
      if (Object.keys(packet).length) last = packet;
      if (until(packet)) return packet;
      await page.waitForTimeout(50);
    }
    throw new Error('Timed out waiting for fixture packet; last was ' + JSON.stringify(last));
  }
  for (kind of ['manual', 'asr']) {
    await openFixture();
    const { captions } = await collect((p) => p.captions?.cues[0]?.translation);
    assert.equal(captions.trackKind, kind);
    assert.equal(captions.trackLang, 'en');
    assert.equal(
      captions.translationSource,
      kind === 'manual' ? 'youtube-track' : 'youtube-translation',
    );
    assert.deepEqual(
      captions.cues.map((c) => [c.startMs, c.endMs, c.text, c.translation]),
      [
        [0, 2000, 'The first line.', '第一句。'],
        [2000, 4000, 'The second line.', '第二句。'],
      ],
    );
    assert.deepEqual(
      captions.units.map((u) => [u.blockEndMs, u.cueIndex]),
      [
        [2000, 0],
        [4000, 1],
      ],
    );
  }
  assert.deepEqual(await page.locator('#player-container-id').boundingBox(), {
    x: 0,
    y: 0,
    width: 390,
    height: 220,
  });
  await page.getByRole('button', { name: 'Enter fullscreen' }).click();
  assert.ok((await sample(page)).fullscreen);
  assert.equal(await page.evaluate(() => !!document.fullscreenElement), false);
  await page.evaluate(() => {
    const w = window.peakWatch;
    w.command('seek', 6.1);
    w.command('play', 0);
    w.command('stopAt', 6.6);
  });
  await collect((p) => p.time?.playing && p.time.seconds >= 6.1);
  const paused = await collect((p) => p.time && !p.time.playing && p.time.seconds >= 6.6);
  assert.ok(paused.time.seconds < 6.75);
  // A seek originating in the real media element follows the same clock as host commands.
  await page.evaluate(() => {
    document.querySelector('video').currentTime = 9.5;
  });
  await collect((p) => p.time && Math.abs(p.time.seconds - 9.5) < 0.05);
  await page.evaluate(async () => {
    window.peakWatch.suspend(true);
    await document
      .querySelector('video')
      .play()
      .catch(() => {});
    window.peakWatch.suspend(false);
  });
  assert.equal(await page.locator('video').evaluate((v) => v.paused), true);
  hasTracks = false;
  await openFixture();
  await collect((p) => p.captions?.status === 'none');
  hasTracks = true;
  fail = true;
  await openFixture();
  await sample(page);
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + 31000;
  });
  const failed = await collect((p) => p.captions?.status === 'error');
  assert.match(failed.captions.message, /空字幕/);
  fail = false;
  await page.evaluate(() => window.peakWatch.command('retry', 0));
  await collect((p) => p.captions?.status === 'ready');
  await context.close();
  console.log(
    'Fixtures passed: manual/ASR, both translation routes, source blocks, seek, stopAt, fullscreen, absent track and retry.',
  );

  if (process.argv.includes('--live')) {
    const live = await browser.newContext({ ...devices['Pixel 7'] });
    const results = await live.newPage();
    await results.goto('https://m.youtube.com/results?search_query=Blender+Sintel', {
      waitUntil: 'domcontentloaded',
    });
    await results.evaluate(search);
    const first = results.locator('a[href^="/watch?v="]').first();
    const selected = new URL(await first.getAttribute('href'), results.url()).searchParams.get('v');
    await first.click();
    await results.waitForURL((url) => url.searchParams.get('v') === selected);
    console.log('Live search opened', selected);
    // Use the same packaged adapter. Report what this network actually makes available.
    for (const videoId of ['eRsGyueVLvQ', 'R6MlUcmOul8', 'TLkA0RELQ1g']) {
      await results.goto('https://m.youtube.com/watch?v=' + videoId, { waitUntil: 'domcontentloaded' });
      await install(results, videoId);
      const end = Date.now() + 32000;
      let status,
        message,
        count = 0,
        clock = false,
        previous = 0;
      await results.evaluate(() => window.peakWatch.command('play', 0));
      while (Date.now() < end) {
        const p = await sample(results);
        if (p.error) message = p.error.message;
        if (p.time) {
          clock ||= p.time.playing && p.time.seconds > previous;
          previous = p.time.seconds;
        }
        if (p.captions) {
          status = p.captions.status;
          count += p.captions.cues.length;
        }
        if (message || (clock && status === 'ready')) break;
        await results.waitForTimeout(160);
      }
      console.log(
        'Live watch',
        JSON.stringify({ videoId, clock, captions: status, receivedRows: count, message }),
      );
    }
    await live.close();
  }
} finally {
  await browser.close();
  await rm(scratch, { recursive: true, force: true });
}
