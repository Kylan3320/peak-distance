(() => {
  'use strict';
  const lesson = window.peakLesson;
  const cues = lesson.cues;
  const layout = document.body.dataset.layout;
  const layouts = {
    reader: ['字幕伴读', 'index.html', 'list'],
    cinema: ['画面优先', 'cinema.html', 'screen'],
    practice: ['逐句精听', 'practice.html', 'listen'],
  };
  const icons = {
    list: '<path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="3"/>',
    screen: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
    listen:
      '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="12" width="4" height="7" rx="2"/><rect x="17" y="12" width="4" height="7" rx="2"/>',
    search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>',
    theme:
      '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/>',
    play: '<path d="m8 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
    pause: '<path d="M8 5v14m8-14v14" stroke-width="3.2"/>',
    prev: '<path d="m16 6-7 6 7 6M5 6v12"/>',
    next: '<path d="m8 6 7 6-7 6M19 6v12"/>',
    replay: '<path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/>',
    loop: '<path d="m16 3 3 3-3 3M5 11V9a3 3 0 0 1 3-3h11M8 21l-3-3 3-3m11-2v2a3 3 0 0 1-3 3H5"/>',
    save: '<path d="M6 4h12v17l-6-4-6 4z"/>',
    done: '<path d="m4 12 5 5L20 6"/>',
    volume: '<path d="m3 9 4 0 5-4v14l-5-4H3zM16 8a5 5 0 0 1 0 8m3-11a9 9 0 0 1 0 14"/>',
    muted: '<path d="m3 9 4 0 5-4v14l-5-4H3zM16 9l6 6m0-6-6 6"/>',
    expand: '<path d="M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>',
    locate:
      '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.6"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
    chevron: '<path d="m8 10 4 4 4-4"/>',
    translate:
      '<path d="M2 6h12M8 3v3m4 0c-.8 5-5.1 9-9 10m2-7c1.2 2.4 3.3 4.7 6 6m2 6 4-10 4 10m-6.6-3h5.2"/>',
    step: '<path d="M4 18h5v-6h5V6h6"/>',
  };
  const icon = (name) =>
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' +
    icons[name] +
    '</svg>';
  const btn = (act, symbol, label, extra = '') =>
    '<button type="button" class="icon-btn ' +
    extra +
    '" data-act="' +
    act +
    '" title="' +
    label +
    '" aria-label="' +
    label +
    '">' +
    icon(symbol) +
    '</button>';
  const esc = (value) =>
    String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const clock = (t) => '0:' + String(Math.floor(Math.max(0, t))).padStart(2, '0');
  const starts = cues.map((c) => c[0]);
  const cueAt = (t) =>
    Math.max(
      0,
      starts.findLastIndex((start) => start <= t),
    );
  const endOf = (i) => starts[i + 1] ?? lesson.duration;
  const unique = (s) => [...new Set(s)];
  const keyOf = (i, word = '') => i + '|' + word;
  const storageKey = 'peak-distance:moon-demo:v1';
  const urlState = new URLSearchParams(location.hash.slice(1));
  let prefs;
  try {
    prefs = JSON.parse(localStorage.getItem(storageKey) || '{}') || {};
  } catch {
    prefs = {};
  }
  const validMark = (key) => {
    const [n, w] = String(key).split('|');
    return !!cues[n] && (w === '' || Object.hasOwn(lesson.words, w));
  };
  const transferred = urlState.has('marks') ? urlState.get('marks').split(',') : prefs.marks;
  const marks = new Set((Array.isArray(transferred) ? transferred : []).filter(validMark));
  const theme = urlState.get('theme') || prefs.theme;
  document.documentElement.dataset.pdTheme = theme === 'classic' ? 'classic' : 'simple';
  let index = 0,
    tab = '字幕',
    opened = null,
    sourceButton = null,
    resumeOnClose = false,
    autoPause = false,
    loop = false,
    showTranslation = true,
    blind = false,
    revealed = false,
    following = true,
    boundary = -1,
    frame = 0;
  const $ = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];
  const startTime = Math.min(lesson.duration - 0.12, Math.max(0, Number(urlState.get('t')) || 0));
  const app = $('#app');
  const nav = Object.entries(layouts)
    .map(
      ([id, [name, url, symbol]]) =>
        '<a href="' +
        url +
        '" class="variant" data-variant="' +
        id +
        '" ' +
        (id === layout ? 'aria-current="page"' : '') +
        '>' +
        icon(symbol) +
        '<span>' +
        name +
        '</span></a>',
    )
    .join('');
  app.innerHTML = `
  <header class="topbar"><div class="top-inner">
    <div class="brand"><img src="../../public/brand/peak-icon.png" alt=""><strong>Peak Distance</strong></div>
    <nav aria-label="比较演示版本" class="variants">${nav}</nav>
    <div class="top-actions">${btn('theme', 'theme', '切换主题')}<button type="button" class="pick" data-act="library">${icon('search')}<span>选片</span></button></div>
  </div></header>
  <div class="page"><header class="lesson-head"><div><h1>${lesson.chinese}</h1><p><span lang="en">${lesson.title}</span><span class="dot">·</span>英语原声<span class="dot">·</span>6 句</p></div><span class="sample-note">本地样片</span></header>
  <div class="desk">
    <section class="stage-panel" aria-label="视频播放器"><div class="film-wrap"><div class="film">
      <video id="movie" playsinline preload="auto" poster="media/moon-cover.jpg" aria-label="读懂月球表面，英语旁白"></video>
      <button class="film-hit" data-act="play" aria-label="播放视频"><span>${icon('play')}</span></button>
      <div class="full-caption"></div></div>
      <div class="transport">${btn('play', 'play', '播放视频')}<span class="time"><span id="elapsed">0:00</span> / 0:28</span><input id="scrub" type="range" min="0" max="${lesson.duration}" step="0.01" value="0" aria-label="视频进度">${btn('volume', 'volume', '静音')}${btn('fullscreen', 'expand', '全屏播放')}</div>
    </div><p class="media-error" hidden>当前浏览器未能播放样片。<a href="media/reading-the-moon.mp4">打开视频文件</a></p></section>
    <section class="focus-panel" aria-label="当前字幕"><div class="focus-top"><span class="section-label" id="focus-name"></span><span class="cue-count"></span></div><div class="focus-lines"></div><div class="focus-actions"></div><div class="practice-tools"></div><div id="focus-card"></div></section>
    <section class="side-panel" aria-label="字幕与收藏"><div class="side-tabs"><div class="tabs" aria-label="视频学习内容"></div><button class="locate" data-act="follow" title="跟随当前句" aria-label="跟随当前句">${icon('locate')}</button></div>
      <div class="sidebar-card"></div><div id="list" tabindex="0" aria-label="字幕、词语或收藏列表"></div></section>
  </div></div>
  <dialog id="word-sheet" aria-label="词义"><div class="sheet-grip"></div><div id="sheet-card"></div></dialog>
  <dialog id="library" aria-labelledby="lib-title"><div class="dialog-heading"><h2 id="lib-title">选片</h2>${btn('library-close', 'close', '关闭选片')}</div>
  <div class="library-tabs"><button data-act="search-mode" class="active">搜索样片</button><button data-act="share-mode">模拟分享</button></div>
  <div id="library-content"></div></dialog>
  <div id="notice" role="status" aria-live="polite"></div>`;
  const video = $('#movie'),
    list = $('#list'),
    lib = $('#library'),
    sheet = $('#word-sheet');
  function notify(message) {
    const n = $('#notice');
    n.textContent = message;
    n.classList.add('shown');
    clearTimeout(n.timer);
    n.timer = setTimeout(() => n.classList.remove('shown'), 1900);
  }
  function storePrefs() {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ theme: document.documentElement.dataset.pdTheme, marks: [...marks] }),
      );
    } catch {
      notify('当前环境仅在本次打开时保留收藏');
    }
  }
  function words(text, i) {
    return text
      .split(/([A-Za-z]+(?:[’'][A-Za-z]+)?)/g)
      .map((piece, j) => {
        if (!(j % 2)) return esc(piece);
        const word = piece.toLowerCase();
        const cls =
          (marks.has(keyOf(i, word)) ? 'marked ' : '') +
          (opened?.word === word && opened.i === i ? 'chosen' : '');
        return (
          '<button type="button" lang="en" class="token ' +
          cls +
          '" data-word="' +
          esc(word) +
          '" data-i="' +
          i +
          '">' +
          esc(piece) +
          '</button>'
        );
      })
      .join('');
  }
  function saveButton(i, word = '') {
    const on = marks.has(keyOf(i, word)),
      label = word ? '词条' : '整句';
    return (
      '<button type="button" class="icon-btn mark-btn ' +
      (on ? 'marked' : '') +
      '" data-save="' +
      esc(word) +
      '" data-i="' +
      i +
      '" aria-pressed="' +
      on +
      '" aria-label="' +
      (on ? '取消收藏' : '收藏') +
      label +
      '" title="' +
      (on ? '取消收藏' : '收藏') +
      label +
      '">' +
      icon('save') +
      '</button>'
    );
  }
  function wordCard() {
    if (!opened) return '';
    const { i, word } = opened,
      [pos, meaning, ipa] = lesson.words[word];
    return (
      '<article class="word-card"><div class="card-head"><strong lang="en">' +
      esc(word) +
      '</strong>' +
      saveButton(i, word) +
      btn('word-close', 'close', '关闭词卡') +
      '</div><p class="word-meaning"><small>' +
      esc(pos) +
      '</small> ' +
      esc(meaning) +
      '</p>' +
      (ipa ? '<p class="ipa">' + esc(ipa) + '</p>' : '') +
      '<div class="word-example"><p lang="en">' +
      esc(cues[i][1]) +
      '</p><small>' +
      esc(cues[i][2]) +
      '</small></div><button class="text-action" data-jump="' +
      i +
      '">' +
      icon('replay') +
      '听原句 <time>' +
      clock(starts[i]) +
      '</time></button></article>'
    );
  }
  const focusName = { reader: '当前字幕', cinema: '正在播放', practice: '逐句精听' };
  function drawFocus() {
    const c = cues[index];
    $('#focus-name').textContent = focusName[layout];
    $('.cue-count').textContent = '第 ' + (index + 1) + ' / ' + cues.length + ' 句';
    const hidden = layout === 'practice' && blind && !revealed;
    if (layout === 'practice') $('.side-panel').hidden = hidden;
    $('.focus-lines').innerHTML = hidden
      ? '<button class="reveal" data-act="reveal">' + icon('eye') + '显示本句字幕</button>'
      : '<p class="original" lang="en">' +
        words(c[1], index) +
        '</p>' +
        (showTranslation ? '<p class="translation">' + esc(c[2]) + '</p>' : '');
    $('.full-caption').textContent = hidden ? '' : c[1] + (showTranslation ? '　' + c[2] : '');
    $('.focus-actions').innerHTML =
      btn('prev', 'prev', '上一句') +
      '<button class="replay-btn" data-act="replay">' +
      icon('replay') +
      '重听本句</button>' +
      btn('next', 'next', '下一句') +
      '<span class="spacer"></span>' +
      saveButton(index);
    $('[data-act=prev]').disabled = index === 0;
    $('[data-act=next]').disabled = index === cues.length - 1;
    const toggle = (act, symbol, label, pressed) =>
      '<button class="setting" type="button" data-act="' +
      act +
      '" aria-pressed="' +
      pressed +
      '">' +
      icon(symbol) +
      label +
      '</button>';
    $('.practice-tools').innerHTML =
      toggle('translation', 'translate', '译文', showTranslation) +
      toggle('auto', 'step', '逐句暂停', autoPause) +
      (layout === 'practice'
        ? toggle('blind', 'listen', '先听后看', blind) + toggle('loop', 'loop', '循环本句', loop)
        : '');
    $('.film-wrap').classList.toggle('is-playing', !video.paused);
    $('#focus-card').innerHTML = layout === 'practice' ? wordCard() : '';
  }
  function drawList() {
    const prevTop = list.scrollTop;
    const names = ['字幕', '词语', '已收藏'];
    $('.tabs').innerHTML = names
      .map(
        (name) =>
          '<button type="button" data-tab="' +
          name +
          '" aria-pressed="' +
          (name === tab) +
          '">' +
          name +
          (name === '已收藏' && marks.size ? ' <small>' + marks.size + '</small>' : '') +
          '</button>',
      )
      .join('');
    $('.locate').hidden = tab !== '字幕';
    $('.locate').setAttribute('aria-pressed', String(following));
    $('.sidebar-card').innerHTML = '';
    if (tab === '字幕') {
      list.innerHTML = cues
        .map(
          ([time, en, zh], i) =>
            '<article class="line ' +
            (i === index ? 'current' : '') +
            '" data-row="' +
            i +
            '" ' +
            (i === index ? 'aria-current="true"' : '') +
            '><button class="stamp" data-jump="' +
            i +
            '" title="从这句播放" aria-label="从 ' +
            clock(time) +
            ' 播放">' +
            clock(time) +
            '</button><div class="line-text"><p lang="en">' +
            words(en, i) +
            '</p>' +
            (showTranslation ? '<p class="translation">' + esc(zh) + '</p>' : '') +
            '</div>' +
            saveButton(i) +
            '</article>' +
            (layout === 'reader' && opened?.i === i ? wordCard() : ''),
        )
        .join('');
    } else if (tab === '词语') {
      const items = cues.flatMap(([, en], i) =>
        unique(en.toLowerCase().match(/[a-z]+(?:’[a-z]+)?/g) || [])
          .filter((w) => lesson.words[w]?.[2])
          .map((w) => [i, w]),
      );
      list.innerHTML = items
        .map(
          ([i, w]) =>
            '<div class="vocab-row"><button class="vocab-word" data-word="' +
            w +
            '" data-i="' +
            i +
            '"><b lang="en">' +
            w +
            '</b><small>' +
            esc(lesson.words[w][1]) +
            '</small></button><button data-jump="' +
            i +
            '" class="stamp" title="回到原句">' +
            clock(starts[i]) +
            '</button></div>',
        )
        .join('');
    } else {
      list.innerHTML = marks.size
        ? [...marks]
            .map((key) => {
              const [idx, w] = key.split('|'),
                i = Number(idx);
              return (
                '<article class="saved-row"><button class="saved-open" data-jump="' +
                i +
                '"><strong lang="en">' +
                esc(w || cues[i][1]) +
                '</strong><span>' +
                esc(w ? lesson.words[w][1] : cues[i][2]) +
                '</span>' +
                (w ? '<small lang="en">' + esc(cues[i][1]) + '</small>' : '') +
                '<time>' +
                icon('replay') +
                '回到原句 · ' +
                clock(starts[i]) +
                '</time></button>' +
                saveButton(i, w) +
                '</article>'
              );
            })
            .join('')
        : '<p class="empty">' + icon('save') + '还没有收藏。点字幕里的单词，或用行尾书签收藏整句。</p>';
    }
    if (layout === 'reader' && tab !== '字幕') $('.sidebar-card').innerHTML = wordCard();
    list.scrollTop = prevTop;
  }
  function draw() {
    drawFocus();
    drawList();
    if (layout === 'cinema') $('#sheet-card').innerHTML = wordCard();
    updateTransport();
  }
  function follow() {
    if (!following || tab !== '字幕') return;
    const row = list.querySelector('[data-row="' + index + '"]');
    if (!row) return;
    const area = list.getBoundingClientRect(),
      box = row.getBoundingClientRect();
    if (box.top < area.top + 1 || box.bottom > area.bottom - 1)
      list.scrollTop += box.top - area.top - 10;
  }
  function updateIndex(i) {
    if (index !== i) {
      index = i;
      revealed = false;
      draw();
      follow();
    }
  }
  function updateTransport() {
    const playing = !video.paused && !video.ended;
    const button = $('.transport [data-act=play]');
    button.innerHTML = icon(playing ? 'pause' : 'play');
    button.setAttribute('aria-label', playing ? '暂停视频' : '播放视频');
    button.title = button.getAttribute('aria-label');
    $('.film-hit').setAttribute('aria-label', button.title);
    $('.film-wrap').classList.toggle('is-playing', playing);
    const vol = $('[data-act=volume]');
    vol.innerHTML = icon(video.muted ? 'muted' : 'volume');
    vol.setAttribute('aria-label', video.muted ? '打开声音' : '静音');
    vol.title = vol.getAttribute('aria-label');
    const t = video.currentTime || 0,
      scrub = $('#scrub');
    scrub.value = t;
    scrub.style.setProperty('--progress', (t / lesson.duration) * 100 + '%');
    $('#elapsed').textContent = clock(t);
    scrub.setAttribute('aria-valuetext', clock(t));
  }
  function play() {
    if (video.ended || video.currentTime >= lesson.duration - 0.08) {
      seek(0);
    }
    if (boundary === index) {
      const next = index + 1;
      boundary = -1;
      if (next < cues.length) seek(starts[next] + 0.008);
      else seek(0);
    }
    video.play().catch(() => notify('播放器未能开始播放，请点视频重试'));
  }
  function seek(t) {
    boundary = -1;
    video.currentTime = Math.min(lesson.duration - 0.02, Math.max(0, t));
    updateIndex(cueAt(video.currentTime));
    updateTransport();
  }
  function tick() {
    cancelAnimationFrame(frame);
    const t = video.currentTime;
    if (!video.paused && !video.seeking && (autoPause || loop) && t >= endOf(index) - 0.032) {
      if (loop) {
        seek(starts[index]);
      } else {
        video.pause();
        video.currentTime = Math.max(starts[index], endOf(index) - 0.05);
        boundary = index;
      }
    } else if (!video.seeking) {
      updateIndex(cueAt(t));
    }
    const seconds = clock(t);
    if ($('#elapsed').textContent !== seconds) $('#elapsed').textContent = seconds;
    const scrub = $('#scrub');
    scrub.value = t;
    scrub.style.setProperty('--progress', (t / lesson.duration) * 100 + '%');
    if (!video.paused) frame = requestAnimationFrame(tick);
  }
  function closeWord(resume = true, restoreFocus = true) {
    if (!opened) return;
    const shouldPlay = resume && resumeOnClose;
    const old = sourceButton;
    opened = null;
    sourceButton = null;
    resumeOnClose = false;
    if (sheet.open) sheet.close();
    draw();
    if (restoreFocus && old) {
      const dest = all('[data-word]').find(
        (el) => el.dataset.word === old.word && Number(el.dataset.i) === old.i,
      );
      dest?.focus({ preventScroll: true });
    }
    if (shouldPlay) play();
  }
  function openWord(word, i) {
    if (!Object.hasOwn(lesson.words, word)) return;
    if (opened?.i === i && opened?.word === word) {
      closeWord();
      return;
    }
    if (!opened) resumeOnClose = !video.paused;
    video.pause();
    sourceButton = { word, i };
    opened = { word, i };
    draw();
    if (layout === 'cinema' && !sheet.open) sheet.showModal();
    const card = document.querySelector('.word-card');
    if (!card) return;
    if (layout === 'reader' && tab === '字幕') {
      const rect = card.getBoundingClientRect(),
        lr = list.getBoundingClientRect();
      if (rect.bottom > lr.bottom || rect.top < lr.top) list.scrollTop += rect.top - lr.top - 8;
    } else if (layout === 'practice') card.scrollIntoView({ block: 'nearest' });
    card.querySelector('[data-act=word-close]')?.focus({ preventScroll: true });
  }
  function jump(i) {
    if (!cues[i]) return;
    closeWord(false, false);
    following = true;
    seek(starts[i]);
    revealed = false;
    drawFocus();
    follow();
    play();
  }
  function toggleMark(i, word) {
    const key = keyOf(i, word);
    if (marks.has(key)) {
      marks.delete(key);
      notify('已从收藏移除');
    } else {
      marks.add(key);
      notify(word ? '已收藏词条和原句' : '已收藏整句');
    }
    storePrefs();
    draw();
    if (opened) document.querySelector('.word-card [data-save]')?.focus({ preventScroll: true });
  }
  let libraryResume = false;
  function setLibrary(mode) {
    all('.library-tabs button').forEach((el) =>
      el.classList.toggle('active', el.dataset.act === mode + '-mode'),
    );
    if (mode === 'share') {
      $('#library-content').innerHTML =
        '<form id="share-form"><label for="share-time">从官方 App 分享时的播放位置（秒）</label><input id="share-time" type="number" min="0" max="27" step="1" value="9"><p class="hint">此入口模拟接收同一条样片。正式版由安卓分享菜单传入视频链接和时间。</p><button class="action-button" type="submit">' +
        icon('play') +
        '从该位置打开</button></form>';
    } else {
      $('#library-content').innerHTML =
        '<label class="search-field">' +
        icon('search') +
        '<input id="search" type="search" aria-label="搜索本地样片" placeholder="搜索片名、原句或单词"></label><div id="results"></div>';
      searchResults('');
      $('#search').focus();
    }
  }
  function searchResults(query) {
    const q = query.trim().toLowerCase();
    const titleHit = !q || (lesson.title + lesson.chinese + ' 月球 英语').toLowerCase().includes(q);
    const matches = q
      ? cues.map((c, i) => [i, c]).filter(([, c]) => (c[1] + c[2]).toLowerCase().includes(q))
      : [];
    $('#results').innerHTML =
      (titleHit
        ? '<button class="result-card" data-open-time="0"><img src="media/moon-cover.jpg" alt=""><span><b>' +
          lesson.chinese +
          '</b><small>本地样片 · 英语 · 0:28</small></span>' +
          icon('play') +
          '</button>'
        : '') +
      matches
        .map(
          ([i, c]) =>
            '<button class="result-line" data-open-time="' +
            c[0] +
            '"><time>' +
            clock(c[0]) +
            '</time><span lang="en">' +
            esc(c[1]) +
            '</span></button>',
        )
        .join('') +
      (!titleHit && !matches.length ? '<p class="hint">没有匹配的本地样片或字幕。</p>' : '');
  }
  function closeLib(restore = true) {
    if (lib.open) lib.close();
    const back = libraryResume;
    libraryResume = false;
    if (restore && back) play();
  }
  function openSample(t) {
    closeLib(false);
    following = true;
    tab = '字幕';
    seek(t);
    draw();
    follow();
    play();
  }
  function changeTheme() {
    document.documentElement.dataset.pdTheme =
      document.documentElement.dataset.pdTheme === 'classic' ? 'simple' : 'classic';
    storePrefs();
    notify(
      document.documentElement.dataset.pdTheme === 'classic' ? '已切换为经典主题' : '已切换为简约主题',
    );
  }
  const actions = {
    play: () => {
      closeWord(false, false);
      if (video.paused) play();
      else video.pause();
    },
    replay: () => jump(index),
    prev: () => jump(index - 1),
    next: () => jump(index + 1),
    volume: () => {
      video.muted = !video.muted;
      updateTransport();
    },
    fullscreen: async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await $('.film-wrap').requestFullscreen();
      } catch {
        notify('当前环境不支持全屏播放');
      }
    },
    translation: () => {
      showTranslation = !showTranslation;
      draw();
    },
    auto: () => {
      autoPause = !autoPause;
      if (autoPause) loop = false;
      drawFocus();
    },
    loop: () => {
      loop = !loop;
      if (loop) autoPause = false;
      drawFocus();
    },
    blind: () => {
      blind = !blind;
      revealed = false;
      drawFocus();
    },
    reveal: () => {
      revealed = true;
      drawFocus();
    },
    follow: () => {
      following = true;
      follow();
      drawList();
    },
    outline: () => {
      const isOpen = document.body.classList.toggle('outline-open');
      const b = $('[data-act=outline]');
      b.innerHTML = icon('list') + (isOpen ? '收起字幕列表' : '查看字幕列表');
      b.setAttribute('aria-expanded', String(isOpen));
      if (isOpen) follow();
    },
    'word-close': () => closeWord(),
    theme: changeTheme,
    library: () => {
      libraryResume = !video.paused || resumeOnClose;
      closeWord(false, false);
      video.pause();
      lib.showModal();
      setLibrary('search');
    },
    'library-close': () => closeLib(),
    'search-mode': () => setLibrary('search'),
    'share-mode': () => setLibrary('share'),
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('button,a[data-variant]');
    if (!el) return;
    const d = el.dataset;
    if (d.variant) {
      const hash = new URLSearchParams({
        t: video.currentTime.toFixed(2),
        marks: [...marks].join(','),
        theme: document.documentElement.dataset.pdTheme,
      });
      el.href = layouts[d.variant][1] + '#' + hash;
      return;
    }
    if (d.act) {
      actions[d.act]?.();
      return;
    }
    if (d.word) {
      openWord(d.word, Number(d.i));
      return;
    }
    if (d.save !== undefined) {
      toggleMark(Number(d.i), d.save);
      return;
    }
    if (d.jump !== undefined) {
      jump(Number(d.jump));
      return;
    }
    if (d.tab) {
      closeWord(false, false);
      tab = d.tab;
      drawList();
      list.scrollTop = 0;
      if (tab === '字幕') follow();
      return;
    }
    if (d.openTime !== undefined) openSample(Number(d.openTime));
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'search') searchResults(e.target.value);
    if (e.target.id === 'scrub') {
      closeWord(false, false);
      following = true;
      seek(Number(e.target.value));
    }
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id === 'share-form') {
      e.preventDefault();
      openSample(Number($('#share-time').value));
    }
  });
  sheet.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeWord();
  });
  lib.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeLib();
  });
  for (const [dialog, close] of [
    [lib, closeLib],
    [sheet, closeWord],
  ])
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return;
      const b = dialog.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
        close();
    });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && opened && !sheet.open) {
      e.preventDefault();
      closeWord();
    }
  });
  for (const ev of ['touchmove', 'wheel'])
    list.addEventListener(
      ev,
      () => {
        following = false;
        $('.locate').setAttribute('aria-pressed', 'false');
      },
      { passive: true },
    );
  video.addEventListener('loadedmetadata', () => {
    if (startTime) seek(startTime);
    updateTransport();
  });
  video.addEventListener('play', () => {
    updateTransport();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tick);
  });
  video.addEventListener('pause', () => {
    cancelAnimationFrame(frame);
    updateTransport();
  });
  video.addEventListener('seeked', () => {
    updateIndex(cueAt(video.currentTime));
    updateTransport();
  });
  video.addEventListener('ended', () => {
    updateTransport();
  });
  video.addEventListener('error', () => {
    $('.media-error').hidden = false;
  });
  draw();
  if (urlState.has('marks') || urlState.has('theme')) {
    storePrefs();
    const clean = new URL(location.href);
    clean.hash = startTime ? 't=' + startTime : '';
    history.replaceState(null, '', clean.href);
  }
  async function loadSample() {
    const path = 'media/reading-the-moon.mp4';
    // A local blob also supports seeking on static servers without byte ranges.
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      try {
        const response = await fetch(path);
        if (response.ok) {
          video.src = URL.createObjectURL(await response.blob());
          return;
        }
      } catch {
        /* The native player handles fallback and reports media errors. */
      }
    }
    video.src = path;
  }
  void loadSample();
  if (layout === 'cinema') {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'outline-toggle';
    toggle.dataset.act = 'outline';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.innerHTML = icon('list') + '查看字幕列表';
    $('.focus-panel').append(toggle);
  }
})();
