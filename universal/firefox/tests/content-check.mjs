// Real browser selection, playback and touch-sized layout. Network responses,
// the YouTube player metadata and APK are controlled fixtures.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'esbuild';

const base = new URL('../content/', import.meta.url);
async function bundle(name) {
  const result = await build({ entryPoints:[fileURLToPath(new URL(name,base))], bundle:true, write:false, outfile:'content.js', format:'iife', target:'firefox142',external:['/brand/*'] });
  return result.outputFiles.find(f => f.path.endsWith('.js')).text;
}
const suites = {article:checkArticle, video:checkVideo, settings:checkSettings};
const selected = process.argv.length > 2 ? [...new Set(process.argv.slice(2))] : Object.keys(suites);
if (selected.some(name => !Object.hasOwn(suites,name))) throw Error('Expected article, video or settings');
const isolated = selected.some(name => name !== 'settings') ? await bundle('index.ts') : '';
const main = selected.includes('video') ? await bundle('youtube-main.ts') : '';
const browser = await chromium.launch({channel:'chrome'});
try {
  for (const name of selected) {
    const fixture = await fixturePage();
    try {
      await suites[name](fixture);
      assert.deepEqual(fixture.errors, []);
      console.log('PASS Firefox ' + name);
    } finally { await fixture.page.close(); }
  }
} finally { await browser.close(); }

async function fixturePage() {
  const page = await browser.newPage({viewport:{width:390,height:844}, hasTouch:true});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    // Expose the otherwise closed extension UI only to this test's locators.
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function(init) { return attach.call(this, {...init, mode:'open'}); };
    window.calls = [];
    window.bookmarks = [];
    window.prefs = {translation:true, autoPause:false, captionSize:15, targetLang:'zh-Hans', theme:'minimal',
      markingEnabled:true,translationMode:'regular',selectionTranslationMode:'regular'};
    window.browser = {storage:{onChanged:{addListener:fn=>{window.prefChanged=fn;}}},runtime:{
      sendMessage:async m => {
        calls.push(structuredClone(m));
        if (m.kind === 'videoPreferences') {
          const key = 'video-mode:' + m.item.videoId;
          if (m.item.mode) sessionStorage.setItem(key, m.item.mode);
          return {status:'ok',data:{...prefs,translationMode:sessionStorage.getItem(key) || prefs.translationMode}};
        }
        if (m.kind === 'preferences' || m.kind === 'setPreferences') {
          if (m.kind === 'setPreferences') Object.assign(prefs,m.item);
          return {status:'ok',data:{...prefs}};
        }
        if (['vocabIndex','state'].includes(m.kind) && (window.offline || window.unpaired))
          return {status:'error',message:'未连接学习库'};
        if (m.kind === 'vocabIndex') return {status:'ok',data:{enabled:true,items:[],theme:prefs.theme}};
        const key = JSON.stringify([m.item.word,m.item.text,m.item.url]);
        if (m.kind === 'state' && window.rejected) return {status:'error',queue:'failed',message:'该条收藏被拒绝'};
        if (m.kind === 'state') return {status:'ok',data:{context:bookmarks.includes(key), word:bookmarks.some(k=>m.item.word && JSON.parse(k)[0]===m.item.word),
          status:bookmarks.includes(key) ? window.learningStatus : null}};
        if (m.kind === 'lookup') {
          if (window.holdLookup) await new Promise(resolve=>{window.completeLookup=resolve;});
          if (m.item.trackLang==='fr' && !m.item.word && window.failTranslate) return {status:'error',message:'常规翻译暂不可用'};
          const translated = text => ({'Oui.':'是。','Dans la':'在','maison.':'屋里。','Dans la maison.':'在屋里。'}[text] || '测试译文');
          const ai = m.item.translationMode === 'ai';
          if (m.item.purpose === 'subtitle' && ai && window.missingKey) return {status:'error',message:'请先在 Firefox 扩展设置中配置 AI 服务',data:{error:'no-key'}};
          if (m.item.purpose === 'subtitle') return {status:'ok',data:{translations:m.item.items.map(row =>
            ({id:row.id,lines:row.parts.map(p => ai ? '智'+p.start : translated(p.text)),lineSources:row.parts.map(() => ai ? 'ai' : 'google-gtx'),
              ...(m.item.variant === 'B' && {full:translated(row.text),fullSource:ai ? 'ai' : 'google-gtx'})}))}};
          return m.item.word ? {status:'ok',data:{definition:'测试释义',source:'测试词典',
            ...(m.item.word === 'First' && {audioUrl:'https://dictionary.cambridge.org/media/example.mp3'})}} :
            {status:'ok',message:window.backfillNotice,data:{translation:ai ? 'AI 测试译文' : translated(m.item.text),source:ai ? 'DeepSeek' : 'Google 翻译',
              translationService:ai ? 'ai:deepseek' : 'google-gtx',targetLang:prefs.targetLang}};
        }
        if (m.kind === 'ask') return window.missingKey ? {status:'error',message:'请先在 Firefox 扩展设置中配置 AI 服务'} :
          {status:'ok',data:{answer:m.item.history.length ? '带上文的追问回答' : '带原文的回答',conversationId:'chat1',messageId:'turn1'}};
        if (m.kind.startsWith('save')) { if (window.offline || window.unpaired) return {status:'pending'};
          if (m.kind === 'savePoint' && window.deletedChat) return {status:'saved',data:{point:false}};
          bookmarks.push(key);
          return {status:'saved',data:{context:!!m.item.word,word:!!m.item.word,sentence:m.kind==='saveSentence',point:m.kind==='savePoint'}}; }
        throw Error(m.kind);
      }
    }};
  });
  const btn = name => page.getByRole('button', {name,exact:true});
  async function select(selector, text) {
    await page.evaluate(([s,t]) => {
      const node = document.querySelector(s).firstChild, i = node.data.indexOf(t);
      if (i < 0) throw Error('missing selection ' + t);
      const range = new Range();
      range.setStart(node,i); range.setEnd(node,i+t.length);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    }, [selector,text]);
    await page.getByRole('toolbar',{name:'选区操作'}).waitFor();
  }
  async function show(url, html, youtube = false) {
    await page.route(url, r => r.fulfill({contentType:'text/html;charset=utf-8',body:html}));
    await page.goto(url);
    if (youtube) await page.addScriptTag({content:main});
    await page.addScriptTag({content:isolated});
  }
  async function call(kind) {
    return page.evaluate(k => calls.filter(c => c.kind === k).at(-1)?.item, kind);
  }
  return {page, btn, call, select, show, errors};
}

async function checkArticle({page, btn, call, select, show}) {
  await show('https://article.example/read','<html lang="fr"><title>À Paris</title><p>Hier soir. Le monde avance. Encore une fois.</p></html>');
  await page.evaluate(()=>{window.unpaired=true;});
  await select('p','ond');
  await btn('查词').tap();
  await page.getByText('测试释义').waitFor();
  const {lookupId,...wordRequest} = await call('lookup');
  assert.ok(typeof lookupId === 'string' && lookupId.length > 0);
  assert.deepEqual(wordRequest, {title:'À Paris',url:'https://article.example/read',text:'Le monde avance.',lang:'fr',languageEvidence:'element',word:'monde',purpose:'selection',translationMode:'regular'});
  assert.equal(await btn('播放词语发音').count(), 0);
  await page.evaluate(()=>{window.unpaired=false;});
  await btn('收藏这个词和原句').tap();
  assert.equal((await call('saveWord')).lookupId,lookupId);
  await btn('已收藏词条').waitFor();
  assert.equal(await btn('已收藏词条').getAttribute('data-bookmark'),'saved');
  await page.evaluate(()=>{window.learningStatus='known'; window.prefChanged({'outbox:source':{oldValue:{command:{kind:'saveWord'}}}},'local');});
  await btn('已掌握词条').waitFor();
  await page.evaluate(()=>{window.bookmarks=[]; window.prefChanged({'outbox:source':{oldValue:{command:{kind:'saveWord'}}}},'local');});
  await page.waitForFunction(()=>document.querySelector('peak-distance-learning').shadowRoot.querySelector('.sheet .mark').getAttribute('aria-pressed')==='false');
  await btn('结合原文提问').tap();
  await page.evaluate(()=>{window.offline=true; window.missingKey=true;});
  await page.getByRole('textbox',{name:'问题'}).fill('解释这句话');
  assert.equal(await call('ask'), undefined);
  await btn('发送问题').tap();
  await page.getByText('请先在 Firefox 扩展设置中配置 AI 服务').waitFor();
  assert.equal(await page.getByRole('textbox',{name:'问题'}).inputValue(),'解释这句话');
  await page.evaluate(()=>{window.missingKey=false;});
  await btn('发送问题').tap();
  await page.getByText('带原文的回答').waitFor();
  assert.equal((await call('ask')).text,'Le monde avance.');
  await page.evaluate(()=>{window.deletedChat=true; window.offline=false;});
  await btn('保存这条回答为知识点').tap();
  const removedPoint = page.getByRole('button',{name:/学习库中没有这条收藏/});
  await removedPoint.waitFor();
  assert.equal(await removedPoint.getAttribute('aria-pressed'),'false');
  await page.evaluate(()=>{window.deletedChat=false;});
  await removedPoint.tap();
  assert.equal((await call('savePoint')).messageId,'turn1');
  await page.getByRole('textbox',{name:'问题'}).fill('这个词还能怎么用？');
  await btn('发送问题').tap();
  await page.getByText('带上文的追问回答').waitFor();
  assert.deepEqual((await call('ask')).history,[{role:'user',content:'解释这句话'},{role:'assistant',content:'带原文的回答'}]);
  await btn('关闭').tap();
  await select('p','Encore une fois.');
  await btn('翻译选区').tap();
  await page.getByText('测试译文').waitFor();
  assert.equal((await call('lookup')).text,'Encore une fois.');
  assert.equal((await call('lookup')).translationMode,'regular');
  const regularId = (await call('lookup')).lookupId;
  await page.getByLabel('选区翻译模式').focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.getByText('AI 测试译文').waitFor();
  assert.equal((await call('lookup')).translationMode,'ai');
  assert.notEqual((await call('lookup')).lookupId,regularId);
  await btn('收藏选区').tap();
  assert.equal((await call('saveSentence')).translation,'AI 测试译文');
  assert.equal((await call('saveSentence')).translationService,'ai:deepseek');
  assert.equal((await call('saveSentence')).targetLang,'zh-Hans');
  await btn('关闭').tap();
  await select('p','soir');
  const gap = await page.evaluate(()=>{
    const range = getSelection().getRangeAt(0).getBoundingClientRect();
    const pill = document.querySelector('peak-distance-learning').shadowRoot.querySelector('.pill').getBoundingClientRect();
    return pill.top - range.bottom;
  });
  assert.ok(gap>=47);
  const pill = page.getByRole('toolbar',{name:'选区操作'});
  const originalToolbar = await pill.boundingBox();
  await page.evaluate(()=>{window.offline=true;});
  await btn('收藏这个词和原句').tap();
  await btn('待同步').waitFor();
  assert.equal(await btn('待同步').getAttribute('aria-pressed'),'false');
  assert.equal(await btn('待同步').locator('circle').count(),1);
  assert.equal(await pill.textContent(),'');
  assert.deepEqual(await pill.boundingBox(),originalToolbar);
  await page.evaluate(()=>{
    window.offline=false;
    window.rejected=true;
    window.prefChanged({'outbox:source':{oldValue:{command:{kind:'saveWord'}},newValue:{failure:'该条收藏被拒绝'}}},'local');
  });
  const retry = pill.getByRole('button',{name:'重试收藏：该条收藏被拒绝'});
  await retry.waitFor();
  assert.ok(await retry.isEnabled());
  await page.evaluate(()=>{window.rejected=false;});
  await retry.tap();
  const confirmed = pill.getByRole('button',{name:'已收藏',exact:true});
  await confirmed.waitFor();
  assert.equal(await confirmed.getAttribute('aria-pressed'),'true');
  assert.equal(await confirmed.locator('svg').evaluate(s=>getComputedStyle(s).animationDuration),'0.18s');
  assert.deepEqual(await pill.boundingBox(),originalToolbar);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await confirmed.locator('svg').evaluate(s=>getComputedStyle(s).animationName),'none');
  await page.emulateMedia({reducedMotion:'no-preference'});

  await show('https://article.example/foreign','<html lang="zh"><p>This is an English quotation.</p></html>');
  await page.evaluate(()=>{window.holdLookup=true; window.backfillNotice='译文尚未补存，请先复制保留';});
  await select('p','This is an English quotation.');
  await btn('翻译选区').tap();
  await page.waitForFunction(()=>!!window.completeLookup);
  await btn('收藏选区').tap();
  assert.equal((await call('saveSentence')).lookupId,(await call('lookup')).lookupId);
  assert.equal((await call('saveSentence')).translation,undefined);
  await page.evaluate(()=>window.completeLookup());
  await page.getByText('测试译文').waitFor();
  await page.getByText('译文尚未补存，请先复制保留').waitFor();
  assert.equal((await call('lookup')).languageEvidence,'element');
  assert.equal((await call('lookup')).lang,'zh');
  await show('https://article.example/poem','<pre>Le jour se lève.\nLa ville dort encore.</pre>');
  await select('pre','Le jour se lève.\nLa ville dort encore.');
  await btn('翻译选区').tap();
  await page.getByText('测试译文').waitFor();
  assert.equal((await call('lookup')).languageEvidence,'heuristic');
  assert.equal((await call('lookup')).text,'Le jour se lève.\nLa ville dort encore.');

  const article = (id,user,body) => {
    const link = id === 10 ? '<a href="/' + user + '/status/' + id + '"><time>Today</time></a>' :
      '<a href="https://m.x.com/' + user + '/status/' + id + '?launch_app_store=true">See this post</a>';
    return '<article>' + link + '<div data-testid="User-Name">' + user +
      '</div><p id="post' + id + '" lang="en">' + body + '</p></article>';
  };
  await show('https://x.com/home','<title>X</title>' + article(10,'first','First post with the word peak.') + article(20,'second','A second peak rises.'));
  for (const id of [10,20]) {
    await select('#post'+id,'peak');
    await btn('查词').tap();
    await page.getByText('测试释义').waitFor();
    if (id===10) await btn('收藏这个词和原句').tap();
    else {
      assert.equal(await btn('已收藏词条').getAttribute('aria-pressed'),'true');
      await btn('保存这条原句').tap();
    }
    assert.equal((await call('saveWord')).url,'https://x.com/' + (id===10 ? 'first' : 'second') + '/status/' + id);
    await btn('关闭').tap();
  }
}

async function checkVideo({page, btn, call, show}) {
  const film = await readFile(new URL('../../demos/media/saturn.mp4',import.meta.url));
  const id = 'A1234567890';
  await page.route('**/clip.mp4', r => {
    const match = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range || '');
    if (!match) return r.fulfill({contentType:'video/mp4',headers:{'Accept-Ranges':'bytes'},body:film});
    const start = Number(match[1]), end = match[2] ? Number(match[2]) : film.length-1;
    return r.fulfill({status:206,contentType:'video/mp4',headers:{'Accept-Ranges':'bytes',
      'Content-Range':`bytes ${start}-${end}/${film.length}`},body:film.subarray(start,end+1)});
  });
  let limitedRequests = 0, platformRequests = 0;
  await page.route('**/api/timedtext?**', r => {
    const url = new URL(r.request().url()), translated = url.searchParams.has('tlang'), french = url.searchParams.get('lang')==='fr';
    if (translated) platformRequests++;
    if (french && translated) { limitedRequests++; return r.fulfill({status:429,headers:{'retry-after':'120'}}); }
    if (url.searchParams.has('nudge') && !url.searchParams.has('native')) return r.fulfill({body:''});
    const events = (french ? ['Oui. Oui.','Dans la','maison.'] : translated ? ['第一句。','第二句。','第三句。'] : ['First sentence.','Second sentence.','Third sentence.']).map((text,i) => ({
      tStartMs:i*2000,dDurationMs:2000,segs:[{utf8:text}]
    }));
    return r.fulfill({json:{events}});
  });
  await show('https://m.youtube.com/watch?v='+id,
    '<meta name="viewport" content="width=device-width"><title>Fixture - YouTube</title><style>body{margin:0}video{width:100%;height:220px;background:black}</style>' +
    '<div id="movie_player"><video muted playsinline src="/clip.mp4"></video><div class="ytp-caption-window-container"></div><button class="ytp-subtitles-button" aria-pressed="false">CC</button><button class="ytp-fullscreen-button" aria-label="YouTube 全屏">全屏</button></div><ytm-slim-video-metadata-section-renderer style="display:block"><h1>Video title</h1></ytm-slim-video-metadata-section-renderer><section id="recommendations">Recommended videos</section><script>window.ytInitialPlayerResponse={videoDetails:{videoId:"'+id+'",title:"Fixture"},' +
    'playabilityStatus:{status:"OK"},captions:{playerCaptionsTracklistRenderer:{captionTracks:[{languageCode:"en",baseUrl:"https://m.youtube.com/api/timedtext?v='+id+'&lang=en"}]}}};</script>',true);
  await page.evaluate(()=>{window.unpaired=true;});
  await btn('打开学习字幕').tap();
  const caption = page.getByLabel('当前字幕'), list = page.getByLabel('字幕列表',{exact:true});
  async function setVideoMode(key) {
    await btn('选择字幕译源').tap();
    await list.getByRole('button',{name:key==='End'?'AI':'常规',exact:true}).tap();
  }
  await caption.getByText('第一句。',{exact:true}).waitFor();
  assert.ok(await list.isHidden());
  assert.ok(await page.locator('h1 peak-distance-transcript-button').count());
  const browseTop=await page.locator('#recommendations').evaluate(n=>n.offsetTop);
  await btn('展开字幕列表').tap();
  await page.emulateMedia({colorScheme:'dark'});
  assert.equal(await list.evaluate(n=>getComputedStyle(n).backgroundColor),'rgb(34, 34, 36)');
  await page.emulateMedia({colorScheme:'light'});
  await page.waitForFunction(top => document.querySelector('#recommendations').offsetTop > top,browseTop);
  await btn('收起字幕列表').tap();
  await page.waitForFunction(top => document.querySelector('#recommendations').offsetTop === top,browseTop);
  assert.ok(await caption.isVisible());
  await page.locator('h1').evaluate(n=>{n.setAttribute('role','button');});
  await page.waitForFunction(()=>!document.querySelector('peak-distance-transcript-button'));
  assert.ok(await btn('展开字幕列表').isVisible());
  await btn('展开字幕列表').tap();
  const platformBeforeAi = platformRequests;
  await page.evaluate(()=>{window.missingKey=true;});
  await setVideoMode('End');
  await caption.getByText('请先在 Firefox 扩展设置中配置 AI 服务').waitFor();
  const paidRequests=await page.evaluate(()=>calls.filter(c=>c.kind==='lookup'&&c.item.translationMode==='ai').length);
  await page.evaluate(()=>{prefs.captionSize=17;prefChanged({captionSize:{newValue:17}},'local');});
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('peak-distance-learning').shadowRoot.querySelector('.caption')).fontSize==='17px');
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.kind==='lookup'&&c.item.translationMode==='ai').length),paidRequests);
  await page.evaluate(()=>{prefs.captionSize=15;prefChanged({captionSize:{newValue:15}},'local');});
  assert.equal(platformRequests,platformBeforeAi);
  assert.equal(await caption.getByText('第一句。',{exact:true}).count(),0);
  await page.evaluate(()=>{window.missingKey=false;});
  await setVideoMode('Home');
  await caption.getByText('第一句。',{exact:true}).waitFor();
  await page.evaluate(() => document.querySelector('video').play());
  await caption.getByRole('button',{name:'First',exact:true}).tap();
  await page.getByText('测试释义').waitFor();
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
  const word = await call('lookup');
  assert.ok(await btn('播放词语发音').isVisible());
  assert.equal(word.videoId,id); assert.equal(word.startMs,0); assert.equal(word.text,'First sentence.');
  assert.equal(word.uniqueLegacyCue,true);
  assert.doesNotMatch(word.trackId,/fmt=|pot=/);
  await btn('关闭').tap();
  assert.equal(await page.locator('video').evaluate(v=>v.paused),false);
  await page.locator('video').evaluate(v=>v.pause());
  await caption.getByRole('button',{name:'sentence',exact:true}).tap();
  await btn('关闭').tap();
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
  await page.evaluate(()=>{prefs.autoPause=true;window.dispatchEvent(new Event('pageshow'));});
  await page.locator('video').evaluate(async v=>{v.currentTime=1.6;await v.play();});
  await page.waitForFunction(()=>{const v=document.querySelector('video'); return v.paused&&v.currentTime>=1.95&&v.currentTime<2.4;});
  await btn('重播当前句').tap();
  assert.ok(await page.locator('video').evaluate(v=>v.currentTime<.55));
  await page.locator('video').evaluate(v=>v.pause());
  await list.locator('[data-row="0"]').getByRole('button',{name:'原句、翻译与收藏'}).tap();
  await btn('从这句开始选段').tap();
  await list.getByRole('button',{name:'Third sentence.',exact:true}).tap();
  await btn('就所选字幕提问').tap();
  await page.getByRole('textbox',{name:'问题'}).fill('比较三句');
  await btn('发送问题').tap();
  await page.getByText('带原文的回答').waitFor();
  const segment = await call('ask');
  assert.equal(segment.text,'First sentence. Second sentence. Third sentence.');
  assert.equal(segment.startMs,0);assert.equal(segment.endMs,6000);
  assert.equal(segment.cueCount,3);
  await btn('关闭').tap();
  await btn('YouTube 全屏').tap();
  await page.waitForFunction(()=>document.fullscreenElement?.contains(document.querySelector('peak-distance-learning')));
  await page.setViewportSize({width:844,height:390});
  assert.equal(await btn('关闭学习字幕').isVisible(),true);
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
  await btn('调整字幕字号').tap();
  await btn('缩小字幕').tap();
  await page.waitForFunction(()=>prefs.captionSize===14);
  assert.equal(await caption.evaluate(c=>getComputedStyle(c).fontSize),'14px');
  await btn('调整字幕字号').tap();
  await page.evaluate(()=>document.exitFullscreen());
  await page.setViewportSize({width:390,height:844});
  const pausedAt = await page.locator('video').evaluate(v=>v.currentTime);
  await page.evaluate(()=>history.pushState({},'', '/'));
  await page.waitForFunction(()=>document.querySelector('peak-distance-learning').shadowRoot.querySelector('.watch-chrome').hidden);
  await page.locator('video').evaluate(v=>{v.currentTime=4;});
  await page.goBack();
  await btn('关闭学习字幕').waitFor();
  await caption.getByRole('button',{name:'First',exact:true}).waitFor();
  assert.ok(Math.abs(await page.locator('video').evaluate(v=>v.currentTime)-pausedAt)<.25);
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
  await btn('关闭学习字幕').tap();
  assert.equal(await caption.isVisible(),false);
  assert.equal(await page.locator('.ytp-caption-window-container').evaluate(n=>n.style.visibility),'');
  await page.evaluate(() => {
    const tracks = ytInitialPlayerResponse.captions.playerCaptionsTracklistRenderer.captionTracks;
    const frenchUrl = tracks[0].baseUrl.replace('lang=en','lang=fr');
    tracks[0].baseUrl += '&name=probe&nudge=1';
    tracks.push({languageCode:'fr',baseUrl:frenchUrl});
    window.userTrack = null;
    window.ccWrites = [];
    const p = document.getElementById('movie_player');
    p.getOption = (_,key) => key==='track' ? userTrack : tracks;
    p.setOption = (_,key,track) => {
      ccWrites.push(track.languageCode||'off');
      window.userTrack = track.languageCode ? track : null;
      p.querySelector('.ytp-subtitles-button').setAttribute('aria-pressed',String(!!userTrack));
      if (userTrack) void fetch(tracks.find(t=>t.languageCode===track.languageCode).baseUrl + '&native=1').then(r=>r.text());
    };
    window.failTranslate = true;
  });
  // Empty direct URL triggers a native CC probe. Its original off state survives success.
  await btn('打开学习字幕').tap();
  await btn('展开字幕列表').tap();
  await caption.getByText('第一句。',{exact:true}).waitFor();
  await page.waitForFunction(()=>!userTrack && ccWrites.at(-1)==='off');
  assert.equal(await page.locator('.ytp-caption-window-container').evaluate(n=>n.style.visibility),'hidden');
  await caption.getByRole('button',{name:'First',exact:true}).tap();
  await page.getByText('测试释义').waitFor();
  // Changing the native track invalidates the stale card even before the next poll.
  const before = await page.evaluate(()=>calls.filter(m=>m.kind==='saveWord').length);
  await page.evaluate(()=>{
    const track = ytInitialPlayerResponse.captions.playerCaptionsTracklistRenderer.captionTracks[1];
    document.getElementById('movie_player').setOption('captions','track',track);
    document.dispatchEvent(new Event('peak-distance-track-check',{cancelable:true}));
  });
  await caption.getByRole('button',{name:'Oui',exact:true}).first().waitFor();
  await page.getByText(/YouTube 译文请求受限（429）/).waitFor();
  assert.equal(await page.getByRole('dialog').count(),0);
  assert.equal(await page.evaluate(()=>calls.filter(m=>m.kind==='saveWord').length),before);
  await caption.getByRole('button',{name:'Oui',exact:true}).first().tap();
  await page.getByText('测试释义').waitFor();
  assert.equal((await call('lookup')).uniqueLegacyCue,false);
  assert.equal((await call('lookup')).trackLang,'fr');
  await btn('关闭').tap();
  // Manual whole-sentence translation also fills the actual display parts; automatic
  // fallback fetches adjacent units without a second user action.
  await page.evaluate(()=>{window.failTranslate=false;});
  const spanning = list.locator('.row').filter({hasText:'Dans la maison.'});
  await spanning.getByRole('button',{name:'获取这句的译文'}).tap();
  await page.getByText('在屋里。',{exact:true}).first().waitFor();
  await btn('关闭').tap();
  await page.waitForFunction(()=>calls.some(c=>c.kind==='lookup' && c.item.trackLang==='fr' && c.item.items?.some(r=>r.parts.some(p=>p.text==='maison.')) && c.item.targetLang==='zh-Hans'));
  await page.locator('video').scrollIntoViewIfNeeded();
  await caption.getByText('是。是。',{exact:true}).waitFor();
  await page.locator('video').evaluate(v=>{v.currentTime=2.1;});
  await caption.getByText('在',{exact:true}).waitFor().catch(async error => {
    throw Error(error.message + '\n' + JSON.stringify(await page.evaluate(()=>({time:document.querySelector('video').currentTime,
      text:document.querySelector('peak-distance-learning').shadowRoot.querySelector('.caption').textContent,
      requests:calls.filter(c=>c.kind==='lookup' && c.item.trackLang==='fr').map(c=>c.item.text)}))));
  });
  await page.locator('video').evaluate(v=>{v.currentTime=4.1;});
  await caption.getByText('屋里。',{exact:true}).waitFor();
  await page.evaluate(()=>{window.unpaired=false; window.offline=true;});
  await setVideoMode('End');
  await caption.getByText('智4000',{exact:true}).waitFor();
  const aiBatch = await page.evaluate(()=>calls.find(c=>c.kind==='lookup' && c.item.purpose==='subtitle' && c.item.trackLang==='fr' && c.item.translationMode==='ai').item);
  assert.equal(aiBatch.trackLang,'fr');
  assert.equal(aiBatch.targetLang,'zh-Hans');
  assert.equal(aiBatch.videoId,id);
  assert.match(aiBatch.revision,/^[a-f0-9]{64}$/);
  assert.equal(aiBatch.items[0].text,'Dans la maison.');
  assert.deepEqual(aiBatch.items[0].parts.map(p=>[p.text,p.start,p.dur]),[['Dans la',2000,2000],['maison.',4000,2000]]);
  assert.equal(aiBatch.items[0].parts.some(p=>p.platformText),false);
  assert.equal(await page.evaluate(()=>prefs.translationMode),'regular');
  assert.equal(limitedRequests,1);
  await setVideoMode('Home');
  await caption.getByText('屋里。',{exact:true}).waitFor();
  assert.equal(limitedRequests,1);
  await btn('关闭学习字幕').tap();
  assert.equal(await page.locator('.ytp-subtitles-button').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.ytp-caption-window-container').evaluate(n=>n.style.visibility),'');
  await page.evaluate(()=>{
    window.ytInitialPlayerResponse.playabilityStatus={status:'LOGIN_REQUIRED',reason:'请登录后观看'};
  });
  await btn('打开学习字幕').tap();
  await caption.getByText('请登录后观看',{exact:true}).waitFor();

  await page.reload();
  await page.evaluate(()=>{prefs.translationMode='ai';});
  await page.addScriptTag({content:main});
  await page.addScriptTag({content:isolated});
  await btn('打开学习字幕').tap();
  await caption.getByText('第一句。',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>calls.some(c=>c.kind==='lookup' && c.item.translationMode==='ai')),false);
}

async function checkSettings({page, btn}) {
  const [settings, optionsHtml, pairing] = await Promise.all([bundle('../options-entry.ts'),
    readFile(new URL('../options.html',import.meta.url),'utf8'), readFile(new URL('../options.js',import.meta.url),'utf8')]);
  const settingsStyles = await readFile(new URL('../options.css',import.meta.url),'utf8');
  const brandIcon = await readFile(new URL('../../../public/brand/peak-icon.png',import.meta.url));
  const sharedStyles = (await build({entryPoints:[fileURLToPath(new URL('../options-entry.ts',import.meta.url))],outfile:'options-entry.js',
    bundle:true,write:false,external:['/brand/*']})).outputFiles.find(f=>f.path.endsWith('.css')).text;
  await page.route('https://settings.example/**', route => {
    const path = new URL(route.request().url()).pathname;
    const scripts = {'/options-entry.js':settings,'/options.js':pairing};
    if (path==='/icon.png') return route.fulfill({contentType:'image/png',body:brandIcon});
    if (path.endsWith('.js')) return route.fulfill({contentType:'application/javascript',body:scripts[path]});
    if (path.endsWith('.css')) return route.fulfill({contentType:'text/css',body:path==='/options.css'?settingsStyles:sharedStyles});
    return route.fulfill({contentType:'text/html;charset=utf-8',body:optionsHtml});
  });
  await page.addInitScript(()=> {
    if (location.hostname !== 'settings.example') return;
    window.config = JSON.parse(sessionStorage.getItem('fixture-config') || '{}');
    const listeners = [];
    browser.storage = {local:{
      get:async()=>structuredClone(config),
      set:async changes=>{Object.assign(config,structuredClone(changes)); sessionStorage.setItem('fixture-config',JSON.stringify(config)); listeners.forEach(fn=>fn(changes,'local'));},
      remove:async key=>{delete config[key];}
    },onChanged:{addListener:fn=>listeners.push(fn)}};
    browser.permissions = {request:async()=>true};
    prefs.captionSize=15;
    window.libraryOps=[];
    const libraryReply={paired:true,pending:1,failed:[{id:'failed-test',text:'actual',message:'未能保存'}]};
    const runtime = browser.runtime.sendMessage;
    browser.runtime.sendMessage = async message => {
      if (!['info','pair','disconnect','sync','discard'].includes(message.type)) return runtime(message);
      libraryOps.push(message.type);
      if (message.type==='pair') {
        if(message.token!=='p'.repeat(43)) return {status:'error',message:'配对码已失效'};
        libraryReply.paired=true;
      }
      if (message.type==='disconnect') libraryReply.paired=false;
      if (message.type==='sync') libraryReply.pending=0;
      if (message.type==='discard') libraryReply.failed=libraryReply.failed.filter(r=>r.id!==message.id);
      return {status:'ok',data:structuredClone(libraryReply)};
    };
  });
  await page.goto('https://settings.example/options.html');
  await page.locator('#sync-brief').filter({hasText:'1 条未保存'}).waitFor();
  for (const theme of ['classic','minimal']) {
    const colors = await page.evaluate(theme => {
      document.documentElement.dataset.pdTheme = theme;
      return [getComputedStyle(document.body).backgroundImage, getComputedStyle(document.querySelector('#settings')).backgroundColor,
        getComputedStyle(document.querySelector('.settings-card')).backgroundColor];
    }, theme);
    assert.deepEqual(colors,['none','rgb(246, 246, 247)','rgb(255, 255, 255)']);
  }
  await page.locator('#firefox-services > summary').click();
  await btn('添加服务').click();
  await page.locator('[data-edit=openai]').click();
  await page.getByLabel('API Key',{exact:true}).fill('fixture-only');
  const model = page.getByLabel('模型',{exact:true});
  await model.fill('invalid model');
  await btn('保存').click();
  await page.getByRole('alert').getByText('请填写有效的模型 ID').waitFor();
  await btn('选择模型').click();
  await btn('gpt-6.1-terra').click();
  await page.getByText('连接选项',{exact:true}).click();
  await page.getByLabel('推理强度').selectOption('max');
  await page.getByRole('checkbox',{name:/Fast/}).check();
  await btn('保存').click();
  await page.locator('[data-edit=openai]').waitFor();
  const profile = await page.evaluate(()=>config.aiServices.profiles.openai);
  assert.equal(profile.reasoningEffort,'max');
  assert.equal(profile.serviceTier,'fast');
  assert.equal(profile.apiKey,'fixture-only');
  assert.equal(profile.model,'gpt-6.1-terra');
  await btn('添加服务').click();
  await page.locator('[data-edit=deepseek]').click();
  assert.equal(await model.inputValue(),'deepseek-flash');
  await page.getByText('连接选项',{exact:true}).click();
  assert.equal(await page.getByRole('checkbox',{name:/Fast/}).count(),0);
  await btn('选择模型').click();
  assert.equal(await btn('gpt-6.1-terra').isVisible(),false);
  assert.equal(await page.locator('.service-state').isVisible(),false);
  await btn('deepseek-flash').click();
  await model.fill('deepseek-v4-pro');
  await page.getByLabel('API Key',{exact:true}).fill('second-fixture');
  await btn('保存').click();
  await page.locator('[data-edit=deepseek]').click();
  assert.equal(await model.inputValue(),'deepseek-v4-pro');
  assert.equal(await page.getByLabel('API Key',{exact:true}).inputValue(),'');
  assert.equal(await page.evaluate(()=>config.aiServices.active),'openai');
  await btn('设为默认').click();
  await page.waitForFunction(()=>config.aiServices.active==='deepseek');
  assert.deepEqual(await page.evaluate(()=>config.aiServices.profiles.openai),profile);
  await page.reload();
  await page.locator('#firefox-services > summary').click();
  await page.getByRole('button',{name:'DeepSeek 默认'}).click();
  assert.equal(await model.inputValue(),'deepseek-v4-pro');
  await page.getByText('连接选项',{exact:true}).click();
  await page.getByLabel('服务地址').fill('https://new-gateway.example/v1');
  await btn('保存').click();
  await page.getByRole('alert').getByText('为这个连接输入新的 API Key。').waitFor();
  await btn('返回服务列表').click();
  assert.equal(await page.evaluate(()=>config.aiServices.profiles.deepseek.baseUrl),'https://api.deepseek.com');
  await page.getByRole('radiogroup',{name:'默认字幕翻译'}).getByRole('radio',{name:'AI'}).check();
  await btn('放大字幕').click();
  assert.equal(await page.locator('#caption-size').textContent(),'16');
  const frames = await page.locator('#preferences > .settings-field :is(.stepper,.choices)').evaluateAll(nodes =>
    nodes.map(n => [n.offsetWidth,n.offsetHeight,n.getBoundingClientRect().right,getComputedStyle(n).borderRadius]));
  assert.deepEqual(frames[0],frames[1]);
  await page.locator('#extra summary').click();
  assert.equal(await page.locator('#extra summary:hover').evaluate(n=>getComputedStyle(n).backgroundColor),'rgba(0, 0, 0, 0)');
  await page.getByLabel('理解语言').selectOption('fr');
  await page.getByLabel('逐句暂停',{exact:true}).check();
  await page.waitForFunction(()=>prefs.translationMode==='ai' && prefs.targetLang==='fr' && prefs.autoPause);
  assert.equal(await page.evaluate(()=>JSON.stringify(calls).includes('fixture-only')),false);
  const fallback = page.getByRole('checkbox',{name:'无词典结果时自动使用 AI 查词'});
  assert.equal(await fallback.isChecked(),false);
  await fallback.check();
  await page.waitForFunction(()=>config.aiLookupFallback===true);
  assert.equal(await page.evaluate(()=>calls.some(m=>m.kind==='setPreferences' && 'aiLookupFallback' in m.item)),false);
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#aiLookupFallback').checked);
  await page.locator('#extra summary').click();
  await fallback.uncheck();
  await page.waitForFunction(()=>config.aiLookupFallback===false);
  assert.equal(await page.locator('#library').evaluate(el=>el.open),false);
  assert.equal(await page.locator('#library-signal').getAttribute('aria-label'),'已配对');
  assert.equal(await page.locator('#sync-brief').textContent(),'1 条未保存');
  await page.locator('#library > summary').click();
  await btn('解除与 Peak Distance 的配对').locator('svg').waitFor();
  await btn('解除与 Peak Distance 的配对').click();
  await page.getByText('解除后将暂停同步',{exact:true}).waitFor();
  await page.locator('#cancel-disconnect').click();
  assert.equal(await page.evaluate(()=>libraryOps.includes('disconnect')),false);
  await btn('解除与 Peak Distance 的配对').click();
  await page.locator('#confirm-disconnect').click();
  await page.locator('#library-signal[aria-label="未配对"]').waitFor();
  await btn('配对').click();
  await page.getByLabel('配对码',{exact:true}).fill('old');
  await btn('连接学习库').click();
  await page.getByText('配对码已失效').waitFor();
  await page.getByLabel('配对码',{exact:true}).fill('p'.repeat(43));
  await btn('连接学习库').click();
  await page.locator('#library-signal[aria-label="已配对"]').waitFor();
  assert.equal(await page.locator('#token').inputValue(),'');
  await btn('立即同步').click();
  assert.equal(await btn('移除记录 actual').isVisible(),false);
  await page.locator('#queue-issues > summary').click();
  await btn('移除记录 actual').click();
  assert.equal(await page.locator('#outbox').isHidden(),true);
  assert.equal(await page.locator('#library').evaluate(n=>n.offsetHeight),await page.locator('#library > summary').evaluate(n=>n.offsetHeight));
}
