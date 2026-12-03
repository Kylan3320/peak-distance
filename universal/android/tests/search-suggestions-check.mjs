// Run with an optional Google cookbook renderedContent fixture path for reference-panel parity.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL('../web/search-suggestions.ts', import.meta.url))],
  bundle: true, format: 'iife', globalName: 'suggestions', write: false, alias: { '@': root } });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const app = await context.newPage();
  const unexpected = [];
  await app.route('https://**/*', route => { unexpected.push(route.request().url()); return route.abort(); });
  await app.setContent('<main id="host"></main>');
  await app.addScriptTag({ content: outputFiles[0].text });
  const isolated = await context.newPage();
  await isolated.setContent('<main id="host"></main>');

  const example = process.argv[2] ? await readFile(process.argv[2], 'utf8') :
    '<style>.chips{display:flex;align-items:center;gap:8px;padding:8px}.chip{padding:4px 8px;border:1px solid #123;border-radius:16px;color:#123}@media (prefers-color-scheme: dark){.chip{color:#ffe}}</style>' +
    '<div class="chips"><svg width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="5" fill="#146ae4"></circle></svg>' +
    '<a class="chip" href="https://www.google.com/search?q=verbs">verbs</a></div>';
  // The supplied fixture is displayed as original HTML only in a separate reference page without the app/bridge.
  await isolated.evaluate(markup => { document.querySelector('#host').innerHTML = markup; }, example);
  await app.evaluate(markup => {
    window.opened = [];
    window.suggestions.mountSearchSuggestions(document.querySelector('#host'), markup, url => window.opened.push(url));
  }, example);
  const metrics = page => page.evaluate(() => {
    const host = document.querySelector('#host');
    return [...(host.shadowRoot || host).querySelectorAll('*:not(style)')].map(el => {
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return [el.localName, r.x, r.y, r.width, r.height, s.color, s.backgroundImage, s.backgroundColor,
        s.boxShadow, s.transform, s.font, s.border, s.display, s.fill, el.getAttribute('d'), el.getAttribute('viewBox')];
    });
  });
  for (const colorScheme of ['light', 'dark']) {
    await app.emulateMedia({ colorScheme });
    await isolated.emulateMedia({ colorScheme });
    assert.deepEqual(await metrics(app), await metrics(isolated));
  }
  const originalLink = await isolated.locator('a').first().getAttribute('href');
  await app.locator('a').first().click();
  assert.deepEqual(await app.evaluate(() => window.opened), [originalLink]);

  await app.evaluate(() => {
    const payload = '<style>@import "https://example.invalid/s.css"; :host{display:none}.chip{background:url(https://example.invalid/pixel)}</style>' +
      '<iframe src="https://example.invalid/frame"></iframe><img src="https://example.invalid/asset" onerror="window.ran=true">' +
      '<div onclick="window.ran=true"><svg><foreignObject><iframe></iframe></foreignObject></svg><script>window.ran=true</script>' +
      '<a href="https://example.invalid/">foreign</a><a href="javascript:window.ran=true">script</a>' +
      '<a class="chip" href="https://www.google.com/search?q=safe" onclick="window.ran=true" data-action="delete">safe</a></div>';
    window.suggestions.mountSearchSuggestions(document.querySelector('#host'), payload, url => window.opened.push(url));
  });
  const chip = app.locator('a');
  assert.equal(await chip.count(), 1);
  assert.equal(await chip.getAttribute('data-action'), null);
  assert.equal(await chip.getAttribute('onclick'), null);
  assert.equal(await chip.evaluate(el => getComputedStyle(el).backgroundImage), 'none');
  assert.equal(await app.locator('iframe,script,img,foreignObject').count(), 1); // Only the test's trusted loader.
  await chip.click();
  assert.equal(await app.evaluate(() => !!window.ran), false);
  assert.deepEqual(unexpected, []);
  console.log('Google Search Suggestions checks passed (light, dark, SVG, links and isolation)');
} finally { await browser.close(); }
