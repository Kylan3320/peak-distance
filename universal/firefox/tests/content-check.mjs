// Real browser selection, playback and touch-sized layout. Network responses,
// the YouTube player metadata and APK are controlled fixtures.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'esbuild';

const base = new URL('../content/', import.meta.url);
async function bundle(name) {
  const result = await build({ entryPoints:[fileURLToPath(new URL(name,base))], bundle:true, write:false, outfile:'content.js', format:'iife', target:'firefox142' });
  return result.outputFiles.find(f => f.path.endsWith('.js')).text;
}
const [isolated, main, film] = await Promise.all([bundle('index.ts'), bundle('youtube-main.ts'),
  readFile(new URL('../../demos/media/saturn.mp4', import.meta.url))]);
const browser = await chromium.launch({channel:'chrome'});
try {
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
    window.browser = {runtime:{
      onMessage:{addListener:fn => { window.libraryChange = fn; }},
      sendMessage:async m => {
        calls.push(structuredClone(m));
        if (m.kind === 'vocabIndex') return {status:'ok',data:{enabled:true,items:[],theme:'simple'}};
        const key = JSON.stringify([m.item.word,m.item.text,m.item.url]);
        if (m.kind === 'state') return {status:'ok',data:{context:bookmarks.includes(key), word:bookmarks.some(k=>m.item.word && JSON.parse(k)[0]===m.item.word),
          status:bookmarks.includes(key) ? window.learningStatus : null,
          theme:'minimal', translation:true, targetLang:'zh-Hans'}};
        if (m.kind === 'lookup') {
          if (m.item.trackLang==='fr' && !m.item.word && window.failTranslate) return {status:'error',message:'常规翻译暂不可用'};
          const translation = {'Oui.':'是。','Dans la':'在','maison.':'屋里。','Dans la maison.':'在屋里。'}[m.item.text] || '测试译文';
          return m.item.word ? {status:'ok',data:{definition:'测试释义',source:'测试词典',
            ...(m.item.word === 'First' && {audioUrl:'https://dictionary.cambridge.org/media/example.mp3'})}} : {status:'ok',data:{translation,source:'测试翻译'}};
        }
        if (m.kind === 'ask') return {status:'ok',data:{answer:'带原文的回答',conversationId:'chat1',messageId:'turn1'}};
        if (m.kind.startsWith('save')) { if (window.offline) return {status:'pending'}; bookmarks.push(key); return {status:'saved'}; }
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
  await show('https://article.example/read','<html lang="fr"><title>À Paris</title><p>Hier soir. Le monde avance. Encore une fois.</p></html>');
  await select('p','ond');
  await btn('查词').tap();
  await page.getByText('测试释义').waitFor();
  assert.deepEqual(await call('lookup'), {title:'À Paris',url:'https://article.example/read',text:'Le monde avance.',lang:'fr',word:'monde'});
  assert.equal(await btn('播放词语发音').count(), 0);
  await btn('收藏这个词和原句').tap();
  await btn('已收藏词条').waitFor();
  assert.equal(await btn('已收藏词条').getAttribute('data-bookmark'),'saved');
  await page.evaluate(()=>{window.learningStatus='known'; window.libraryChange({type:'pd-library-change'});});
  await btn('已掌握词条').waitFor();
  await page.evaluate(()=>{window.bookmarks=[]; window.libraryChange({type:'pd-library-change'});});
  await page.waitForFunction(()=>document.querySelector('peak-distance-learning').shadowRoot.querySelector('.sheet .mark').getAttribute('aria-pressed')==='false');
  await btn('结合原文提问').tap();
  await page.getByRole('textbox',{name:'问题'}).fill('解释这句话');
  assert.equal(await call('ask'), undefined);
  await btn('发送问题').tap();
  await page.getByText('带原文的回答').waitFor();
  assert.equal((await call('ask')).text,'Le monde avance.');
  await btn('保存这条回答为知识点').tap();
  assert.equal((await call('savePoint')).messageId,'turn1');
  await btn('关闭').tap();
  await select('p','Encore une fois.');
  await btn('翻译选区').tap();
  await page.getByText('测试译文').waitFor();
  assert.equal((await call('lookup')).text,'Encore une fois.');
  await btn('收藏选区').tap();
  assert.equal((await call('saveSentence')).translation,'测试译文');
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
    const m=calls.filter(m=>m.kind==='saveWord').at(-1).item;
    bookmarks.push(JSON.stringify([m.word,m.text,m.url]));
    window.offline=false;
    window.libraryChange({type:'pd-library-change'});
  });
  const confirmed = pill.getByRole('button',{name:'已收藏',exact:true});
  await confirmed.waitFor();
  assert.equal(await confirmed.getAttribute('aria-pressed'),'true');
  assert.equal(await confirmed.locator('svg').evaluate(s=>getComputedStyle(s).animationDuration),'0.18s');
  assert.deepEqual(await pill.boundingBox(),originalToolbar);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await confirmed.locator('svg').evaluate(s=>getComputedStyle(s).animationName),'none');
  await page.emulateMedia({reducedMotion:'no-preference'});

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
  const id = 'A1234567890';
  await page.route('**/clip.mp4', r => {
    const match = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range || '');
    if (!match) return r.fulfill({contentType:'video/mp4',headers:{'Accept-Ranges':'bytes'},body:film});
    const start = Number(match[1]), end = match[2] ? Number(match[2]) : film.length-1;
    return r.fulfill({status:206,contentType:'video/mp4',headers:{'Accept-Ranges':'bytes',
      'Content-Range':`bytes ${start}-${end}/${film.length}`},body:film.subarray(start,end+1)});
  });
  await page.route('**/api/timedtext?**', r => {
    const url = new URL(r.request().url()), translated = url.searchParams.has('tlang'), french = url.searchParams.get('lang')==='fr';
    if ((french && translated) || (url.searchParams.has('nudge') && !url.searchParams.has('native'))) return r.fulfill({body:''});
    const events = (french ? ['Oui. Oui.','Dans la','maison.'] : translated ? ['第一句。','第二句。','第三句。'] : ['First sentence.','Second sentence.','Third sentence.']).map((text,i) => ({
      tStartMs:i*2000,dDurationMs:2000,segs:[{utf8:text}]
    }));
    return r.fulfill({json:{events}});
  });
  await show('https://m.youtube.com/watch?v='+id,
    '<meta name="viewport" content="width=device-width"><title>Fixture - YouTube</title><style>body{margin:0}video{width:100%;height:220px;background:black}</style>' +
    '<div id="movie_player"><video muted playsinline src="/clip.mp4"></video><div class="ytp-caption-window-container"></div><button class="ytp-subtitles-button" aria-pressed="false">CC</button></div><script>window.ytInitialPlayerResponse={videoDetails:{videoId:"'+id+'",title:"Fixture"},' +
    'playabilityStatus:{status:"OK"},captions:{playerCaptionsTracklistRenderer:{captionTracks:[{languageCode:"en",baseUrl:"https://m.youtube.com/api/timedtext?v='+id+'&lang=en"}]}}};</script>',true);
  await btn('打开学习字幕').tap();
  const caption = page.getByLabel('当前字幕'), list = page.getByLabel('字幕列表',{exact:true});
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
  await btn('逐句暂停').tap();
  await page.locator('video').evaluate(async v=>{v.currentTime=1.6;await v.play();});
  await page.waitForFunction(()=>{const v=document.querySelector('video'); return v.paused&&v.currentTime>=1.95&&v.currentTime<2.4;});
  await btn('重播当前句').tap();
  assert.ok(await page.locator('video').evaluate(v=>v.currentTime<.55));
  await page.locator('video').evaluate(v=>v.pause());
  await btn('选择连续字幕').tap();
  await list.getByRole('button',{name:'First sentence.',exact:true}).tap();
  await list.getByRole('button',{name:'Third sentence.',exact:true}).tap();
  await btn('就所选字幕提问').tap();
  await page.getByRole('textbox',{name:'问题'}).fill('比较三句');
  await btn('发送问题').tap();
  await page.getByText('带原文的回答').waitFor();
  const segment = await call('ask');
  assert.equal(segment.text,'First sentence. Second sentence. Third sentence.');
  assert.equal(segment.startMs,0);assert.equal(segment.endMs,6000);
  await btn('关闭').tap();
  await btn('切换学习全屏').tap();
  await page.waitForFunction(()=>document.fullscreenElement?.contains(document.querySelector('peak-distance-learning')));
  await page.setViewportSize({width:844,height:390});
  assert.equal(await btn('关闭学习字幕').isVisible(),true);
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
  await page.evaluate(()=>document.exitFullscreen());
  const pausedAt = await page.locator('video').evaluate(v=>v.currentTime);
  await page.evaluate(()=>history.pushState({},'', '/'));
  await page.waitForFunction(()=>document.querySelector('peak-distance-learning').shadowRoot.querySelector('.launcher').hidden);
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
  await page.waitForFunction(()=>calls.some(c=>c.kind==='lookup' && c.item.trackLang==='fr' && c.item.text==='maison.' && c.item.targetLang==='zh-Hans'));
  await caption.getByText('是。是。',{exact:true}).waitFor();
  await page.locator('video').evaluate(v=>{v.currentTime=2.1;});
  await caption.getByText('在',{exact:true}).waitFor().catch(async error => {
    throw Error(error.message + '\n' + JSON.stringify(await page.evaluate(()=>({time:document.querySelector('video').currentTime,
      text:document.querySelector('peak-distance-learning').shadowRoot.querySelector('.caption').textContent,
      requests:calls.filter(c=>c.kind==='lookup' && c.item.trackLang==='fr').map(c=>c.item.text)}))));
  });
  await page.locator('video').evaluate(v=>{v.currentTime=4.1;});
  await caption.getByText('屋里。',{exact:true}).waitFor();
  await btn('关闭学习字幕').tap();
  assert.equal(await page.locator('.ytp-subtitles-button').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.ytp-caption-window-container').evaluate(n=>n.style.visibility),'');
  await page.evaluate(()=>{
    window.ytInitialPlayerResponse.playabilityStatus={status:'LOGIN_REQUIRED',reason:'请登录后观看'};
  });
  await btn('打开学习字幕').tap();
  await page.getByText('请登录后观看',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('Firefox content fixtures passed: article, X timeline, source snapshots, ask/save, bilingual captions, pause ownership, replay, selection, fullscreen.');
} finally { await browser.close(); }
