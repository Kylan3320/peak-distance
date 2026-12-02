(() => {
  'use strict';
  const lesson = window.peakLesson;
  const cues = lesson.cues;
  const layout = document.body.dataset.layout;
  const cinemaEntry = layout === 'cinema' && typeof window.createCinemaJourney === 'function';
  const layouts = {
    reader: ['字幕伴读', 'index.html', 'list'],
    cinema: ['画面优先', 'cinema.html', 'screen'],
    practice: ['逐句精听', 'practice.html', 'listen'],
  };
  const icons = {
    book: '<path d="M3 5.5c3.5-1.5 6-1 9 1 3-2 5.5-2.5 9-1v14c-3.5-1.5-6-1-9 1-3-2-5.5-2.5-9-1zM12 6.5v14"/>',
    chat: '<path d="M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-6 4v-4H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z"/><path d="M7.5 9h9m-9 4h6"/>',
    compose:
      '<path d="M13 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M10 14l.5-3.5L18 3l3 3-7.5 7.5z"/>',
    history: '<path d="M3 5v5h5M3.5 9a9 9 0 1 1 0 7M12 7v5l3 2"/>',
    send: '<path d="m5 12 7-7 7 7m-7-7v15"/>',
    arrow: '<path d="M4 12h15m-5-5 5 5-5 5"/>',
    share:
      '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.7 7.6-4.4m-7.6 7 7.6 4.4"/>',
    back: '<path d="m14 5-7 7 7 7"/>',
    more: '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    captions:
      '<rect class="caption-frame" x="2" y="4" width="20" height="16" rx="1"/><path class="caption-glyph" d="M5 9h8M9 7v2m3 0c-1 3-3 5-6 6m.5-4.5c.8 1.7 2.1 3 4 4M13 17l3-7 3 7m-5-2h4"/>',
    settings:
      '<path d="M3 6h6m4 0h8M3 12h11m4 0h3M3 18h2m4 0h12"/><circle cx="11" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="7" cy="18" r="2"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="3"/>',
    selectLines: '<path d="M7 4H4v4m13-4h3v4M4 16v4h3m13-4v4h-3M8 9h8m-8 5h6"/>',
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
  const sharedPrefs = 'peak-distance:moon-demo:v1';
  const storageKey = cinemaEntry ? 'peak-distance:cinema-prefs:v1' : sharedPrefs;
  const urlState = new URLSearchParams(location.hash.slice(1));
  let prefs;
  try {
    prefs =
      JSON.parse(localStorage.getItem(storageKey) || localStorage.getItem(sharedPrefs) || '{}') || {};
  } catch {
    prefs = {};
  }
  const validMark = (key) => {
    const [n, w] = String(key).split('|');
    return !!cues[n] && (w === '' || Object.hasOwn(lesson.words, w));
  };
  const catalog = cinemaEntry ? window.cinemaCatalog : null;
  const transferred = urlState.has('marks')
    ? urlState.get('marks').split(',')
    : catalog
      ? catalog.getMarks(lesson)
      : prefs.marks;
  const marks = new Set((Array.isArray(transferred) ? transferred : []).filter(validMark));
  const theme = urlState.get('theme') || prefs.theme;
  document.documentElement.dataset.pdTheme = theme === 'classic' ? 'classic' : 'simple';
  let index = 0,
    tab = '字幕',
    opened = null,
    sourceButton = null,
    resumeOnClose = false,
    autoPause = prefs.autoPause === true,
    loop = false,
    bilingualOn = prefs.bilingualOn !== false,
    showTranslation = prefs.showTranslation !== false,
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
  <section class="page" id="content-page" aria-label="当前内容">
    <section class="stage-panel" aria-label="视频和双语字幕">
      <div class="film-wrap"><div class="film">
        <video id="movie" playsinline preload="auto" poster="${lesson.poster || 'media/moon-cover.jpg'}" aria-label="${esc(lesson.chinese)}，英语旁白"></video>
        <button class="film-hit" data-act="surface" aria-label="播放视频"><span>${icon('play')}</span></button>
        <div class="transport"><input id="scrub" type="range" min="0" max="${lesson.duration}" step="0.01" value="0" aria-label="视频进度">
          <div class="player-row"><span class="time"><span id="elapsed">0:00</span> / ${clock(Math.round(lesson.duration))}</span><span class="spacer"></span>
          ${btn('volume', 'volume', '静音')}${btn('bilingual', 'captions', '关闭双语字幕')}${btn('fullscreen', 'expand', '全屏播放')}</div>
        </div>
      </div></div>
      <div class="caption-band"><div class="focus-lines" aria-label="当前字幕"></div></div>
      <p class="media-error" hidden>无法播放此视频。<a href="${lesson.media || 'media/reading-the-moon.mp4'}">打开视频文件</a></p>
    </section>
    <div class="watch-title"><h1>${esc(lesson.chinese)}</h1><div class="context-actions">
      ${btn('ask-cue', 'compose', '就当前句新建对话')}${btn('settings', 'settings', '设置')}</div></div>
    <div id="focus-card"></div>
    <section id="workspace" aria-label="当前视频学习内容">
      <div class="side-tabs"><div class="tabs" aria-label="视频学习内容"></div>
        <button class="locate icon-btn" data-act="follow" title="跟随当前句" aria-label="跟随当前句">${icon('locate')}</button></div>
      <div class="sidebar-card"></div>
      <div id="list" tabindex="0" aria-label="字幕、词语或收藏列表"></div>
      <div class="focus-actions"></div>
    </section>
  </section>
  <section class="app-page" id="book-page" aria-label="生词本" hidden></section>
  <section class="app-page" id="chat-page" aria-label="对话" hidden></section>
  <nav class="app-nav" aria-label="主导航">
    <button data-page="content" aria-current="page">${icon('screen')}<span>当前内容</span></button>
    <button data-page="book">${icon('book')}<span>生词本</span></button>
    <button data-page="chat">${icon('chat')}<span>对话</span></button>
  </nav>
  <dialog id="settings" aria-labelledby="settings-title"><div class="sheet-grip"></div>
    <div class="dialog-heading"><h2 id="settings-title">设置</h2>${btn('settings-close', 'close', '关闭设置')}</div>
    <div class="settings-body">${
      cinemaEntry
        ? `
      <section class="connection-setting">
        <button type="button" data-film="service" aria-expanded="false" aria-controls="settings-connection">
          <span>AI 服务</span><span class="service-state"></span>${icon('chevron')}</button>
        <div id="settings-connection" hidden></div>
      </section>
      <section class="playback-settings" aria-labelledby="playback-title"><h3 id="playback-title">字幕与播放</h3>
        <button type="button" role="switch" aria-checked="false" class="setting" data-act="translation">显示译文<i class="switch" aria-hidden="true"></i></button>
        <button type="button" role="switch" aria-checked="false" class="setting" data-act="auto">逐句暂停<i class="switch" aria-hidden="true"></i></button>
      </section>
      <div class="appearance-setting"><span id="appearance-title">外观</span><div role="group" aria-labelledby="appearance-title">
        <button type="button" data-appearance="simple">简约</button><button type="button" data-appearance="classic">经典</button>
      </div></div>`
        : `<h3>字幕与播放</h3><div class="practice-tools"></div>
      <h3>观看方式</h3><nav class="variants" aria-label="学习视图">${nav}</nav>
      <div class="other-tools"><button data-act="theme">${icon('theme')}外观<span id="theme-name"></span></button><button data-act="library">${icon('search')}选片${icon('arrow')}</button></div>`
    }
    </div></dialog>
  <dialog id="word-sheet" aria-label="词义"><div class="sheet-grip"></div><div id="sheet-card"></div></dialog>
  <dialog id="library" aria-labelledby="lib-title"><div class="dialog-heading"><h2 id="lib-title">选片</h2>${btn('library-close', 'close', '关闭选片')}</div>
  <div class="library-tabs"><button data-act="search-mode" class="active">搜索</button><button data-act="share-mode">打开片段</button></div>
  <div id="library-content"></div></dialog>
  <div id="notice" role="status" aria-live="polite"></div>`;
  const video = $('#movie'),
    list = $('#list'),
    lib = $('#library'),
    sheet = $('#word-sheet');
  let currentPage = 'content';
  const cinema =
    cinemaEntry &&
    window.createCinemaJourney({
      app,
      lesson,
      icon,
      btn,
      esc,
      clock,
      video,
      getCue: () => index,
      getPage: () => currentPage,
      wasReading: () => !video.paused || resumeOnClose,
      closeWord,
      play,
      openSample,
      goToPage,
      drawList,
      notify,
    });
  const pages = window.createStudyPages({
    conversation: cinema?.conversation,
    catalog,
    lesson,
    marks,
    icon,
    btn,
    esc,
    clock,
    notify,
    onJump(i, filmId) {
      if (cinema && filmId && filmId !== lesson.id) {
        cinema.openFilm(filmId, catalog.find(filmId).cues[i][0]);
        return;
      }
      if (cinema) cinema.showPlayer();
      goToPage('content');
      jump(i);
    },
    onFindWords(type) {
      if (cinema) cinema.showPlayer();
      goToPage('content');
      tab = type === 'sentences' ? '字幕' : '词语';
      draw();
      list.scrollTop = 0;
    },
    onRemove(i, word, filmId) {
      if (catalog && filmId !== lesson.id) {
        const film = catalog.find(filmId);
        catalog.setMarks(
          film,
          catalog.getMarks(film).filter((mark) => mark !== keyOf(i, word)),
        );
        notify('已从收藏移除');
        pages.showBook();
        return;
      }
      toggleMark(i, word);
    },
  });
  function goToPage(name, record = true, historyView = false) {
    if (currentPage === name) {
      if (name === 'chat' && !record) pages.showChat(index, historyView);
      if (name === 'book' && cinema && !record) pages.restoreBook(history.state?.bookView);
      return;
    }
    if (currentPage === 'content') {
      closeWord(false, false);
      video.pause();
    }
    if (currentPage === 'book') {
      if (record) pages.rememberBook?.();
      pages.stopAudio?.();
    }
    const notice = $('#notice');
    clearTimeout(notice.timer);
    notice.classList.remove('shown');
    currentPage = name;
    for (const place of ['content', 'book', 'chat']) {
      $('#' + place + '-page').hidden = place !== name;
      const button = $('[data-page="' + place + '"]');
      if (place === name) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    if (name === 'book') {
      if (cinema) pages.restoreBook(record ? undefined : history.state?.bookView);
      else pages.showBook();
    }
    if (name === 'chat') pages.showChat(index, historyView);
    const heading =
      name === 'content' && cinema && !$('#content-page').hasAttribute('data-library')
        ? $('.watch-title h1')
        : $('#' + name + '-page h1');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    if (record)
      history.pushState(
        {
          peakPage: name,
          ...(cinema ? { cinemaWatch: !$('#content-page').hasAttribute('data-library') } : {}),
        },
        '',
      );
  }
  window.addEventListener('popstate', (event) => {
    if ($('#settings').open) setSettings(false, false);
    if (lib.open) closeLib(false);
    if (sheet.open) closeWord(false, false);
    const page = event.state?.peakPage;
    goToPage(['book', 'chat'].includes(page) ? page : 'content', false, !!event.state?.chatHistory);
  });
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
        JSON.stringify({
          theme: document.documentElement.dataset.pdTheme,
          ...(catalog ? {} : { marks: [...marks] }),
          autoPause,
          bilingualOn,
          showTranslation,
        }),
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
    return `<article class="word-card"><div class="card-head"><strong lang="en">${esc(word)}</strong>
      ${cinema && marks.has(keyOf(i, word)) ? btn('saved-word', 'save', '查看已收藏的词条', 'mark-btn marked') : saveButton(i, word)}${cinema ? '' : btn('ask-cue', 'chat', '就这个词新建对话')}${btn('word-close', 'close', '关闭词卡')}</div>
      <p class="word-meaning"><small>${esc(pos)}</small> ${esc(meaning)}</p>
      ${cinema ? '<button class="ask-word" data-act="ask-cue">' + icon('chat') + '结合原句问这个词</button>' : ''}
      <details class="word-example"><summary>原句与详情</summary>
        ${ipa ? '<p class="ipa">' + esc(ipa) + '</p>' : ''}
        <p lang="en">${esc(cues[i][1])}</p><small>${esc(cues[i][2])}</small>
        <button class="icon-btn" data-jump="${i}" title="听原句" aria-label="听原句">${icon('replay')}</button>
      </details></article>`;
  }
  function drawFocus() {
    const c = cues[index];
    $('.caption-band').hidden = !bilingualOn;
    const hidden = layout === 'practice' && blind && !revealed;
    list.hidden = hidden && tab === '字幕';
    $('.focus-lines').innerHTML = hidden
      ? btn('reveal', 'eye', '显示本句字幕', 'reveal')
      : '<p class="original" lang="en">' +
        words(c[1], index) +
        '</p>' +
        (showTranslation ? '<p class="translation">' + esc(c[2]) + '</p>' : '');
    const subtitleSwitch = $('[data-act=bilingual]');
    subtitleSwitch.setAttribute('aria-pressed', String(bilingualOn));
    subtitleSwitch.title = bilingualOn ? '关闭双语字幕' : '打开双语字幕';
    subtitleSwitch.setAttribute('aria-label', subtitleSwitch.title);
    const replay =
      '<button class="replay-action" data-act="replay">' + icon('replay') + '重听本句</button>';
    $('.focus-actions').innerHTML =
      btn('prev', 'prev', '上一句') + replay + btn('next', 'next', '下一句');
    $('.focus-actions').hidden = layout !== 'practice' || tab !== '字幕';
    $('[data-act=prev]').disabled = index === 0;
    $('[data-act=next]').disabled = index === cues.length - 1;
    const toggle = (act, symbol, label, pressed) =>
      '<button class="setting" type="button" data-act="' +
      act +
      '" aria-pressed="' +
      pressed +
      '">' +
      icon(symbol) +
      '<span>' +
      label +
      '</span><i class="switch" aria-hidden="true"></i></button>';
    if (cinemaEntry) {
      $('#settings [data-act=translation]').setAttribute('aria-checked', String(showTranslation));
      $('#settings [data-act=auto]').setAttribute('aria-checked', String(autoPause));
      for (const b of all('[data-appearance]'))
        b.setAttribute(
          'aria-pressed',
          String(b.dataset.appearance === document.documentElement.dataset.pdTheme),
        );
    } else {
      $('.practice-tools').innerHTML =
        toggle('translation', 'translate', '译文', showTranslation) +
        toggle('auto', 'step', '逐句暂停', autoPause) +
        (layout === 'practice'
          ? toggle('blind', 'listen', '先听后看', blind) + toggle('loop', 'loop', '循环本句', loop)
          : '');
      $('#theme-name').textContent =
        document.documentElement.dataset.pdTheme === 'classic' ? '经典' : '简约';
    }
    $('.film-wrap').classList.toggle('is-playing', !video.paused);
    $('#focus-card').innerHTML = opened && opened.placement === 'caption' ? wordCard() : '';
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
    cinema?.updateTab?.(tab);
    if (tab === '字幕') {
      list.innerHTML =
        cinema?.pickedRows?.() ??
        cues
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
              (cinema ? cinema.rowActions(i, saveButton(i)) : saveButton(i)) +
              '</article>' +
              (opened?.placement === 'list' && opened.i === i ? wordCard() : ''),
          )
          .join('');
    } else if (tab === '词语') {
      const items = cues.flatMap(([, en], i) =>
        unique(en.toLowerCase().match(/[a-z]+(?:’[a-z]+)?/g) || [])
          .filter((w) => Object.hasOwn(lesson.words, w))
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
    if (opened?.placement === 'list' && tab !== '字幕') $('.sidebar-card').innerHTML = wordCard();
    list.scrollTop = prevTop;
  }
  function draw() {
    drawFocus();
    drawList();
    $('#sheet-card').innerHTML = opened?.placement === 'sheet' ? wordCard() : '';
    updateTransport();
  }
  function follow() {
    if (currentPage !== 'content' || list.hidden || !following || tab !== '字幕') return;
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
    const surface = $('.film-hit');
    surface.setAttribute('aria-label', playing ? '显示控件或暂停视频' : '播放视频');
    surface.title = playing ? '暂停视频' : '播放视频';
    surface.firstElementChild.innerHTML = icon(playing ? 'pause' : 'play');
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
    video.play().catch((error) => {
      if (error.name !== 'AbortError' && currentPage === 'content')
        notify('播放器未能开始播放，请点视频重试');
    });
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
        (el) =>
          el.dataset.word === old.word &&
          Number(el.dataset.i) === old.i &&
          el.getClientRects().length &&
          !!el.closest('#workspace') === old.inPanel,
      );
      dest?.focus({ preventScroll: true });
    }
    if (shouldPlay) play();
  }
  function openWord(word, i, trigger) {
    if (!Object.hasOwn(lesson.words, word)) return;
    if (opened?.i === i && opened?.word === word) {
      closeWord();
      return;
    }
    if (!opened) resumeOnClose = !video.paused;
    video.pause();
    const inPanel = !!trigger.closest('#workspace');
    sourceButton = { word, i, inPanel };
    const placement =
      layout === 'cinema' || document.fullscreenElement
        ? 'sheet'
        : layout === 'reader' && inPanel
          ? 'list'
          : 'caption';
    opened = { word, i, placement };
    draw();
    if (placement === 'sheet' && !sheet.open) sheet.showModal();
    const card = document.querySelector('.word-card');
    if (!card) return;
    if (placement === 'list' && tab === '字幕') {
      const rect = card.getBoundingClientRect(),
        lr = list.getBoundingClientRect();
      if (rect.bottom > lr.bottom || rect.top < lr.top) list.scrollTop += rect.top - lr.top - 8;
    } else if (placement === 'caption') card.scrollIntoView({ block: 'nearest' });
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
    if (catalog) {
      if (!catalog.setMarks(lesson, marks)) notify('收藏已更新，仅在本次打开时保留');
    } else storePrefs();
    draw();
    if (currentPage === 'book') pages.showBook();
    if (opened) document.querySelector('.word-card [data-save]')?.focus({ preventScroll: true });
  }
  let libraryResume = false;
  function setLibrary(mode) {
    all('.library-tabs button').forEach((el) =>
      el.classList.toggle('active', el.dataset.act === mode + '-mode'),
    );
    if (mode === 'share') {
      $('#library-content').innerHTML =
        '<form id="share-form"><label for="share-time">起始时间（秒）</label><input id="share-time" type="number" min="0" max="27" step="1" value="9"><button class="action-button" type="submit">' +
        icon('play') +
        '从该位置打开</button></form>';
    } else {
      $('#library-content').innerHTML =
        '<label class="search-field">' +
        icon('search') +
        '<input id="search" type="search" aria-label="搜索视频" placeholder="搜索片名、原句或单词"></label><div id="results"></div>';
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
          '</b><small>英语 · 0:28</small></span>' +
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
      (!titleHit && !matches.length ? '<p class="hint">没有匹配的视频或字幕。</p>' : '');
  }
  function closeLib(restore = true) {
    if (lib.open) lib.close();
    const back = libraryResume;
    libraryResume = false;
    if (restore && back) play();
  }
  function openSample(t, autoplay = true) {
    closeLib(false);
    goToPage('content');
    following = true;
    tab = '字幕';
    seek(t);
    draw();
    follow();
    if (autoplay) play();
    else video.pause();
  }
  function changeTheme(
    theme = document.documentElement.dataset.pdTheme === 'classic' ? 'simple' : 'classic',
  ) {
    if (theme === document.documentElement.dataset.pdTheme) return;
    document.documentElement.dataset.pdTheme = theme;
    storePrefs();
    drawFocus();
    if (cinema) {
      cinema.refreshProvider();
      return;
    }
    notify(
      document.documentElement.dataset.pdTheme === 'classic' ? '已切换为经典主题' : '已切换为简约主题',
    );
  }
  let settingsResume = false;
  function finishSettings() {
    $('#settings').close();
    if (settingsResume && currentPage === 'content') play();
    settingsResume = false;
  }
  function setSettings(open, resume = true) {
    const dialog = $('#settings');
    if (open && !dialog.open) {
      cinema?.refreshProvider?.();
      settingsResume = currentPage === 'content' && (!video.paused || resumeOnClose);
      closeWord(false, false);
      video.pause();
      drawFocus();
      dialog.showModal();
      if (cinema) cinema.openedSettings(finishSettings);
    } else if (!open && dialog.open) {
      if (!resume) settingsResume = false;
      if (cinema) cinema.closeSettings();
      else finishSettings();
    }
  }
  let idleTimer = 0;
  function showControls() {
    const wrap = $('.film-wrap');
    wrap.classList.add('awake');
    clearTimeout(idleTimer);
    if (!video.paused) idleTimer = setTimeout(() => wrap.classList.remove('awake'), 2200);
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
        else await app.requestFullscreen();
      } catch {
        notify('当前环境不支持全屏播放');
      }
    },
    translation: () => {
      showTranslation = !showTranslation;
      storePrefs();
      draw();
    },
    auto: () => {
      autoPause = !autoPause;
      if (autoPause) loop = false;
      storePrefs();
      drawFocus();
    },
    loop: () => {
      loop = !loop;
      if (loop) autoPause = false;
      storePrefs();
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
    settings: () => setSettings(true),
    'settings-close': () => setSettings(false),
    'ask-cue': () => {
      const context = opened ? { cue: opened.i, word: opened.word } : { cue: index };
      if (cinema) {
        cinema.askAt(context.cue, context.word);
        return;
      }
      goToPage('chat');
      pages.startChat(context);
    },
    bilingual: () => {
      closeWord();
      bilingualOn = !bilingualOn;
      storePrefs();
      drawFocus();
      showControls();
    },
    surface: () => {
      if (!video.paused && !$('.film-wrap').classList.contains('awake')) showControls();
      else actions.play();
    },
    'word-close': () => closeWord(),
    'saved-word': () => {
      if (!cinema || !opened) return;
      const word = opened.word;
      goToPage('book');
      pages.openBookEntry(word);
    },
    theme: changeTheme,
    library: () => {
      libraryResume = !video.paused || resumeOnClose || settingsResume;
      setSettings(false, false);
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
    if (d.appearance) {
      changeTheme(d.appearance);
      return;
    }
    if (d.page) {
      goToPage(d.page);
      return;
    }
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
      openWord(d.word, Number(d.i), el);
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
      draw();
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
  $('#settings').addEventListener('cancel', (e) => {
    e.preventDefault();
    setSettings(false);
  });
  lib.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeLib();
  });
  for (const [dialog, close] of [
    [lib, closeLib],
    [sheet, closeWord],
    [$('#settings'), () => setSettings(false)],
  ])
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return;
      const b = dialog.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
        close();
    });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || sheet.open || lib.open || $('#settings').open || cinema?.modalOpen) return;
    if (opened) closeWord();
    else if (currentPage === 'chat' && history.state?.chatHistory) history.back();
    else if (currentPage !== 'content') goToPage('content');
    else return;
    e.preventDefault();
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
    showControls();
    updateTransport();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tick);
  });
  video.addEventListener('pause', () => {
    showControls();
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
    if (catalog && urlState.has('marks')) catalog.setMarks(lesson, marks);
    storePrefs();
    const clean = new URL(location.href);
    clean.hash = startTime ? 't=' + startTime : '';
    history.replaceState(null, '', clean.href);
  }
  async function loadSample() {
    const path = lesson.media || 'media/reading-the-moon.mp4';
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
  if (['book', 'chat'].includes(history.state?.peakPage))
    goToPage(history.state.peakPage, false, !!history.state.chatHistory);
  void loadSample();
  if (cinema) cinema.init();
  if (catalog)
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      marks.clear();
      for (const mark of catalog.getMarks(lesson)) marks.add(mark);
      draw();
      if (currentPage === 'book') pages.showBook();
      if (currentPage === 'chat') pages.showChat();
    });
  $('.film-wrap').addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') showControls();
  });
  $('.transport').addEventListener('input', showControls);
  function sizePreview() {
    const width = 412,
      height = 915,
      margin = 16;
    const desktop =
      matchMedia('(min-width: 640px) and (hover: hover) and (pointer: fine)').matches &&
      !document.fullscreenElement;
    const scale = desktop
      ? Math.min(1, (innerHeight - margin * 2) / height, (innerWidth - margin * 2) / width)
      : 1;
    const root = document.documentElement.style;
    root.setProperty('--device-width', width + 'px');
    root.setProperty('--device-height', height + 'px');
    root.setProperty('--preview-scale', scale);
    root.setProperty('--sheet-bottom', desktop ? (innerHeight - height * scale) / 2 + 'px' : '0px');
  }
  window.addEventListener('resize', sizePreview);
  document.addEventListener('fullscreenchange', sizePreview);
  sizePreview();
})();
