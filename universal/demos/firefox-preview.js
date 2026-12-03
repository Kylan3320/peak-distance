(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const paths = {
    list:'M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1',
    link:'m9 15 6-6m-4-2 2-2a4.25 4.25 0 0 1 6 6l-2 2m-4 4-2 2a4.25 4.25 0 0 1-6-6l2-2',
    unlink:'M7 8H6a4 4 0 0 0 0 8h3m5-8h4a4 4 0 0 1 2.5 7.1M8 12h4m-9-9 18 18',
    bookmark:'M6 3h12v18l-6-4-6 4z',close:'m6 6 12 12M18 6 6 18',
    sound:'m11 5-5 4H3v6h3l5 4Zm4 4c2 1 2 5 0 6m3-9c4 3 4 9 0 12',
    tune:'M3 7h7m5 0h6M3 17h3m5 0h10 M15 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM11 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
    cc:'M3 5h18v14H3z M10 10c-4-2-4 6 0 4m7-4c-4-2-4 6 0 4',
    prev:'M5 5v14m14-14-9 7 9 7', next:'M19 5v14M5 5l9 7-9 7',
    replay:'M3 9h5M3 9V4m.8 4.7A8 8 0 1 1 4 16', play:'m7 4 13 8-13 8z',
    pause:'M8 5v14m8-14v14', expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
    collapse:'M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5',
    translate:'M2.5 6h12M8 3v3m4 0c-.6 5-3.7 9-8.5 11m2-8c1.3 2.6 3.4 4.7 6 6m1 5 4.2-10 4.3 10m-7.1-3h5.6',
    down:'m6 9 6 6 6-6', back:'m14 5-7 7 7 7',
    key:'M15.5 3.5a5 5 0 1 1-3.4 8.7L5 19.5H2.5v-3l7.9-7.6a5 5 0 0 1 5.1-5.4ZM17 7.5h.01',
    bolt:'m14 2-10 12h7l-1 8 10-13h-7z', reset:'M3 5v5h5M3.8 9a8 8 0 1 1 .4 7',
    book:'M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Zm0 0v14',
    locate:'M12 2v3m0 14v3M2 12h3m14 0h3m-2.5 0a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-5 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
    check:'m5 12 4.5 4.5L19 7'
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    const path = document.createElementNS(svg.namespaceURI,'path');
    for (const [key,value] of Object.entries({d:paths[name], fill:name==='play'?'currentColor':'none',stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round'})) path.setAttribute(key,value);
    svg.append(path);
    return svg;
  }
  $$('[data-icon]').forEach(el => el.prepend(icon(el.dataset.icon)));
  $$('[data-panel]').forEach(el => {
    el.setAttribute('aria-controls',el.dataset.panel);
    el.setAttribute('aria-expanded','false');
  });
  const film = $('#film'), stage = $('#player'), seek = $('#seek');
  const lesson = window.cinemaCatalog.find('aurora');
  const relatedVideos = $('#relatedVideos'), transcript = $('#transcript');
  for (const video of window.cinemaCatalog.featured) {
    const link=document.createElement('a');
    link.href='https://www.youtube.com/watch?v='+video.youtubeId;
    const cover=document.createElement('img');
    cover.alt='';
    cover.onerror=()=>{cover.hidden=true;};
    cover.src=video.poster;
    const title=document.createElement('strong'), channel=document.createElement('small');
    title.textContent=video.title; channel.textContent=video.channel;
    link.append(cover,title,channel); relatedVideos.append(link);
  }
  const aiLines = ['树梢上空，垂着一道绿色的光幕。','北极光起于高层大气。','高速粒子与氧原子相撞。','氧原子失去能量时便发出光。'];
  const reduced = matchMedia('(prefers-reduced-motion:reduce)');
  const smooth = () => reduced.matches ? 'instant' : 'smooth';
  const sizeKey = 'peak-distance:firefox-preview:subtitle-size';
  let size = 15;
  try {
    const stored = Number(localStorage.getItem(sizeKey));
    if (stored >= 12 && stored <= 25) size = stored;
  } catch {}
  let bilingual = true, pauseEnd = false, defaultSource = '常规', videoSource, selectionSource = '常规', current = 0, holding = false;
  let sourceOpen = false, idleTimer, full = false;
  let selectedWord='',resumeAfterGloss=false,pronunciation;
  const savedWords=new Set();
  const audioWords=new Set(['curtain','collide','atmosphere']);
  function wordState() {
    const b=$('[data-do=saveWord]'),saved=savedWords.has(selectedWord);
    b.setAttribute('aria-pressed',String(saved));b.setAttribute('aria-label',saved?'取消收藏':'收藏单词');
  }
  function closeGloss(resume=false) {
    if (!selectedWord) return;
    $('#gloss').hidden=true;selectedWord='';
    pronunciation?.pause();
    $$('#capEn [aria-expanded=true]').forEach(b=>b.setAttribute('aria-expanded','false'));
    if (resume && resumeAfterGloss) startPlayback();
    resumeAfterGloss=false;
  }
  function inspectWord(button,word) {
    if (selectedWord===word) {closeGloss(true);return;}
    if (!selectedWord) resumeAfterGloss=!film.paused;
    pronunciation?.pause();film.pause();
    $$('#capEn [aria-expanded=true]').forEach(b=>b.setAttribute('aria-expanded','false'));
    selectedWord=word; const [pos,meaning]=lesson.words[word];
    button.setAttribute('aria-expanded','true');$('#gloss strong').textContent=word;
    $('#gloss small').textContent=pos;$('#gloss .definition').textContent=meaning;
    $('[data-do=sound]').hidden=!audioWords.has(word);wordState();$('#gloss').hidden=false;
  }
  function captionText(text) {
    if ($('#capEn').dataset.text===text) return;
    closeGloss();$('#capEn').dataset.text=text;
    $('#capEn').replaceChildren(...text.split(/([A-Za-z]+)/).map(token=>{
      const word=token.toLowerCase();
      if (!lesson.words[word]) return document.createTextNode(token);
      const b=document.createElement('button');b.className='lexeme';b.textContent=token;
      b.setAttribute('aria-expanded','false');b.setAttribute('aria-label','查词 '+token);
      b.onclick=()=>inspectWord(b,word);return b;
    }));
  }
  const format = n => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2,'0');
  const cues = lesson.cues.map(([start,en],i) => {
    const row = document.createElement('button');
    row.className = 'cue';
    const time = document.createElement('time');
    time.textContent = format(start);
    const lines = document.createElement('span');
    const original = document.createElement('span');
    original.className = 'en'; original.lang = 'en'; original.textContent = en;
    const zh = document.createElement('span'); zh.className = 'zh';
    lines.append(original,zh); row.append(time,lines);
    row.onclick = () => go(i);
    $('.cues').append(row);
    return row;
  });
  function follow() {
    const outer = $('.cues');
    const delta = cues[current].getBoundingClientRect().top - outer.getBoundingClientRect().top;
    outer.scrollBy({top:delta,behavior:smooth()});
  }
  function locateVisibility() {
    const list = $('.cues').getBoundingClientRect(), active = cues[current].getBoundingClientRect();
    $('[data-do=follow]').hidden = active.bottom > list.top+16 && active.top < list.bottom-16;
  }
  function redrawCues() {
    const source = videoSource || defaultSource;
    $('#sourceName').textContent = source;
    cues.forEach((row,i) => {
      row.setAttribute('aria-current',String(i===current));
      row.querySelector('.zh').textContent = source==='AI' ? aiLines[i] : lesson.cues[i][2];
      row.querySelector('.zh').hidden = !bilingual;
    });
    captionText(lesson.cues[current][1]);
    $('#capZh').textContent = cues[current].querySelector('.zh').textContent;
    $('#capZh').hidden = !bilingual;
    $('[data-do=prev]').disabled = current === 0;
    $('[data-do=next]').disabled = current === cues.length-1;
    $$('[data-src]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.src===source)));
    $$('[data-default]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.default===defaultSource)));
    $$('[data-selection]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.selection===selectionSource)));
    locateVisibility();
  }
  function selectCue(i) {
    if (current!==i) {current=i; redrawCues();}
  }
  function drawClock() {
    const t = film.currentTime, duration = film.duration || lesson.duration;
    seek.max = duration;
    seek.value = t;
    seek.style.setProperty('--progress', (100*t/duration)+'%');
    $('#time').textContent = format(t)+' / '+format(Math.round(duration));
  }
  function go(index,play=false) {
    holding=false;
    const next = Math.min(cues.length-1,Math.max(0,index));
    selectCue(next);
    film.currentTime=lesson.cues[next][0]+.012;
    drawClock();
    if (play) startPlayback();
  }
  function startPlayback() {
    closeGloss();
    holding=false;
    film.play().catch(() => { $('[data-do=play]').setAttribute('aria-label','重试播放'); });
  }
  seek.oninput = () => {
    holding=false;
    film.currentTime=Number(seek.value);
    selectCue(Math.max(0,lesson.cues.findLastIndex(([start])=>start<=film.currentTime)));
    drawClock();
  };
  film.ontimeupdate = () => {
    drawClock();
    if (holding) return;
    const i=Math.max(0,lesson.cues.findLastIndex(([start])=>start<=film.currentTime));
    if (pauseEnd && !film.paused && i===current+1) {
      holding=true; film.pause(); return;
    }
    selectCue(i);
  };
  function wake() {
    clearTimeout(idleTimer);
    stage.classList.remove('quietPlay');
    if (!film.paused && $('.sizeTray').hidden) idleTimer=setTimeout(()=>stage.classList.add('quietPlay'),2400);
  }
  for (const event of ['play','pause','ended']) film.addEventListener(event,()=>{
    const button=$('[data-do=play]');
    button.replaceChildren(icon(film.paused?'play':'pause'));
    button.setAttribute('aria-label',film.paused?'播放':'暂停');
    wake();
  });
  stage.addEventListener('pointermove',wake);
  film.onclick=wake;
  $('.cues').onscroll=locateVisibility;
  function setSize() {
    document.documentElement.style.setProperty('--caption',size+'px');
    for (const o of $$('#sizeRead,#settingsSize')) o.textContent=size;
    $$('[data-do=smaller]').forEach(b=>b.disabled=size<=12);
    $$('[data-do=larger]').forEach(b=>b.disabled=size>=25);
  }
  function sizeTray(open) {
    $('.sizeTray').hidden=!open; $('[data-do=size]').setAttribute('aria-expanded',String(open)); wake();
  }
  function sourceTray(open) {
    sourceOpen=open;
    $('[data-do=source]').hidden=open; $('#sourceChoices').hidden=!open;
    $('[data-do=source]').setAttribute('aria-expanded',String(open));
    if (open) $('#sourceChoices [aria-pressed=true]').focus({preventScroll:true});
  }
  let browseScroll=0;
  function showTranscript(open) {
    const trigger=$('[data-do=openTranscript]');
    if (open) browseScroll=relatedVideos.scrollTop;
    sourceTray(false);
    relatedVideos.hidden=open;
    transcript.hidden=!open;
    trigger.hidden=open;
    trigger.setAttribute('aria-expanded',String(open));
    if (open) {
      const list=$('.cues');
      list.scrollTop+=cues[current].getBoundingClientRect().top-list.getBoundingClientRect().top;
      locateVisibility();
      $('[data-do=closeTranscript]').focus({preventScroll:true});
    } else {
      relatedVideos.scrollTop=browseScroll;
      trigger.focus({preventScroll:true});
    }
  }
  function fullUI(value) {
    full=value; stage.classList.toggle('immersive',full);
    const b=$('[data-do=full]'); b.replaceChildren(icon(full?'collapse':'expand'));
    b.setAttribute('aria-label',full?'退出全屏':'全屏'); sizeTray(false);
  }
  async function toggleFull() {
    if (full) {
      if (document.fullscreenElement===stage) await document.exitFullscreen();
      fullUI(false);
      return;
    }
    fullUI(true);
    try {
      await stage.requestFullscreen();
      if (matchMedia('(pointer:coarse)').matches) await screen.orientation?.lock?.('landscape');
    } catch { /* The expanded player also works in an embedded preview. */ }
  }
  document.addEventListener('fullscreenchange',()=>fullUI(document.fullscreenElement===stage));
  function route() {
    const settings=location.hash==='#settings';
    document.body.classList.toggle('settings',settings);
    if (settings) $('#settingsTitle').focus({preventScroll:true});
  }
  window.addEventListener('hashchange',route);
  const oriented=matchMedia('(orientation:landscape) and (max-height:550px) and (pointer:coarse)');
  oriented.addEventListener('change',()=>{if (!document.fullscreenElement) fullUI(oriented.matches && location.hash!=='#settings');});
  const providers = {
    OpenAI:{models:['gpt-6.1-terra','gpt-6.1-sol'],fast:true},
    DeepSeek:{models:['deepseek-flash','deepseek-v4-pro'],fast:false}
  };
  const levelsFor = model => model==='gpt-6.1-sol'?['默认','低','高','最高']:['默认','关闭','低','高','最高'];
  const profiles={ OpenAI:{model:'gpt-6.1-terra',level:3,fast:false,configured:true}, DeepSeek:{model:'deepseek-flash',level:0,fast:false,configured:false} };
  let provider='OpenAI',paired=true;
  function panel(id,open) {
    const button=$('[data-panel='+id+']');
    button.setAttribute('aria-expanded',String(open));
    if (id==='models') {
      $('#models').inert=!open;
      return;
    }
    $('#'+id).hidden=!open;
    if (id==='credentials') {
      $('#service').value=provider;
      $('#apiKey').value='';
      $('#keyState').textContent=profiles[provider].configured?'密钥已配置':'尚未配置密钥';
    }
  }
  function pairControls(confirming=false) {
    $('#confirm').inert= !confirming;
    $('.pairRest').inert=confirming;
    $('.libraryRow').classList.toggle('confirming',confirming);
    $('[data-do=disconnect]').hidden= !paired;
    $('[data-do=disconnect]').setAttribute('aria-expanded',String(confirming));
    $('[data-do=connect]').hidden=paired;
    $('[data-do=connect]').setAttribute('aria-expanded','false');
    $('#pairForm').hidden=true;
    $('#pairState').textContent=confirming?'解除后将暂停同步':paired?'已配对':'未配对';
    $('#pairState').classList.toggle('connected',paired && !confirming);
  }
  const effort = $('#effort'), rail = $('.effortRail'), slots = $('.effortSlots');
  function selectEffort(level) {
    profiles[provider].level = level;
    effort.value = level;
    effort.setAttribute('aria-valuetext', slots.children[level].textContent);
    rail.style.setProperty('--selected',level);
    [...slots.children].forEach((label,i) => label.classList.toggle('chosen',i===level));
  }
  function drawModel() {
    const profile = profiles[provider], levels = levelsFor(profile.model);
    $('#provider').textContent = provider;
    const name = $('#modelName');
    if (name.textContent!==profile.model) {
      name.textContent = profile.model;
      if (!reduced.matches) name.animate([{opacity:.3,transform:'translateY(2px)'},{opacity:1,transform:'translateY(0)'}],{duration:180,easing:'ease-out'});
    }
    $('[data-panel=models]').setAttribute('aria-label','选择模型，当前 '+profile.model);
    const fast = $('[data-do=fast]');
    fast.hidden = !providers[provider].fast;
    fast.setAttribute('aria-pressed',String(profile.fast));
    $('.modelOptions').replaceChildren(...providers[provider].models.map(model => {
      const button = document.createElement('button');
      button.textContent = model;
      button.append(icon('check'));
      button.setAttribute('aria-pressed',String(model===profile.model));
      button.onclick = () => {
        const chosen = levels[profile.level];
        profile.model = model;
        profile.level = Math.max(0,levelsFor(model).indexOf(chosen));
        panel('models',false);
        drawModel();
        $('[data-panel=models]').focus({preventScroll:true});
      };
      return button;
    }));
    effort.max = levels.length-1;
    rail.style.setProperty('--count',levels.length);
    slots.replaceChildren(...levels.map(text => {
      const label = document.createElement('span'); label.textContent = text; return label;
    }));
    selectEffort(profile.level);
  }
  effort.oninput = () => selectEffort(Number(effort.value));
  $('#service').onchange=e=>{
    $('#keyState').textContent=profiles[e.target.value].configured?'密钥已配置':'尚未配置密钥';
    $('#apiKey').value='';
  };
  $('#credentials').onsubmit=e=>{
    e.preventDefault();
    const chosen=$('#service').value;
    if (!profiles[chosen].configured && !$('#apiKey').value.trim()) {$('#keyState').textContent='请填写 API Key';$('#apiKey').focus();return;}
    provider=chosen;profiles[provider].configured=true;$('#apiKey').value='';
    panel('credentials',false);panel('models',false);drawModel();
  };
  $('#pairForm').onsubmit=e=>{e.preventDefault();paired=true;$('#pairCode').value='';pairControls();$('[data-do=disconnect]').focus({preventScroll:true});};
  document.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if (sourceOpen && !e.target.closest('.sourceControl')) sourceTray(false);
    if (!$('.sizeTray').hidden && !e.target.closest('.videoTools')) sizeTray(false);
    if (!b) return;
    if (b.dataset.panel) {panel(b.dataset.panel,b.getAttribute('aria-expanded')!=='true');return;}
    if (b.dataset.src) {videoSource=b.dataset.src;sourceTray(false);redrawCues();$('[data-do=source]').focus();return;}
    if (b.dataset.default) {defaultSource=b.dataset.default;redrawCues();return;}
    if (b.dataset.selection) {selectionSource=b.dataset.selection;redrawCues();return;}
    switch(b.dataset.do) {
      case 'openTranscript': showTranscript(true);break;
      case 'closeTranscript': showTranscript(false);break;
      case 'settings': location.hash='settings';route();break;
      case 'watch': location.hash='watch';$('[data-do=settings]').focus();break;
      case 'play': film.paused?startPlayback():film.pause();break;
      case 'prev': go(current-1);follow();break;
      case 'next': go(current+1);follow();break;
      case 'replay': go(current,true);follow();b.classList.remove('pulse');requestAnimationFrame(()=>b.classList.add('pulse'));break;
      case 'follow': follow();break;
      case 'full': void toggleFull();break;
      case 'size': sizeTray($('.sizeTray').hidden);break;
      case 'smaller': case 'larger':
        size=Math.min(25,Math.max(12,size+(b.dataset.do==='larger'?1:-1)));setSize();
        try{localStorage.setItem(sizeKey,String(size));}catch{} break;
      case 'bilingual':
        bilingual=!bilingual;
        $('[data-do=bilingual][role=switch]').setAttribute('aria-checked',String(bilingual));
        $('[data-do=bilingual].icon').setAttribute('aria-pressed',String(bilingual));redrawCues();break;
      case 'pauseEnd': pauseEnd=!pauseEnd;b.setAttribute('aria-checked',String(pauseEnd));break;
      case 'fallback': b.setAttribute('aria-checked',String(b.getAttribute('aria-checked')!=='true'));break;
      case 'source': sourceTray(!sourceOpen);break;
      case 'closeGloss': closeGloss(true);break;
      case 'sound': pronunciation?.pause();pronunciation=new Audio('media/pronunciation/'+selectedWord+'.mp3');void pronunciation.play().catch(()=>{});break;
      case 'saveWord': if(savedWords.has(selectedWord)) savedWords.delete(selectedWord);else savedWords.add(selectedWord);wordState();break;
      case 'fast': profiles[provider].fast=!profiles[provider].fast;b.setAttribute('aria-pressed',String(profiles[provider].fast));break;
      case 'connect': {
        const opening=$('#pairForm').hidden;
        $('#pairForm').hidden=!opening;
        b.setAttribute('aria-expanded',String(opening));
        if (opening) $('#pairCode').focus(); else $('#pairCode').value='';
        break;
      }
      case 'disconnect': pairControls(true);$('[data-do=cancel]').focus({preventScroll:true});break;
      case 'cancel': pairControls();$('[data-do=disconnect]').focus({preventScroll:true});break;
      case 'unlink': paired=false;pairControls();$('[data-do=connect]').focus({preventScroll:true});break;
    }
  });
  document.addEventListener('keydown',e=>{
    if (e.key!=='Escape') return;
    if (!sourceOpen && transcript.contains(document.activeElement)) {showTranscript(false);return;}
    if (!$('#confirm').inert) {pairControls();$('[data-do=disconnect]').focus({preventScroll:true});return;}
    if (!$('#models').inert) {panel('models',false);$('[data-panel=models]').focus({preventScroll:true});return;}
    if (!$('.sizeTray').hidden) sizeTray(false);
    else if (sourceOpen) {sourceTray(false);$('[data-do=source]').focus();}
    else if (full && !document.fullscreenElement) fullUI(false);
  });
  if(oriented.matches && location.hash!=='#settings') fullUI(true);
  route();setSize();drawModel();pairControls();redrawCues();
})();
