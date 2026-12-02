(() => {
  'use strict';
  const lesson = window.peakLesson;
  const cues = lesson.cues;
  const icons = {
    home: '<path d="m2.5 10 9.5-7.5 9.5 7.5-1.5 0v11h-6v-7h-4v7H4V10z"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5z"/>',
    book: '<path d="M3 5.5c3.5-1.5 6-1 9 1 3-2 5.5-2.5 9-1v14c-3.5-1.5-6-1-9 1-3-2-5.5-2.5-9-1z"/><path d="M12 6.5v13"/>',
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
    export: '<path d="M12 15V3m-4 4 4-4 4 4M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
    restore: '<path d="M12 3v12m-4-4 4 4 4-4M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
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
  const clock = (t) =>
    Math.floor(Math.max(0, t) / 60) + ':' + String(Math.floor(Math.max(0, t)) % 60).padStart(2, '0');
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
  const storageKey = 'peak-distance:cinema-prefs:v1';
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
  const catalog = window.cinemaCatalog;
  const transferred = urlState.has('marks')
    ? urlState.get('marks').split(',')
    : catalog.getMarks(lesson);
  const marks = new Set((Array.isArray(transferred) ? transferred : []).filter(validMark));
  const theme = urlState.get('theme') || prefs.theme;
  document.documentElement.dataset.pdTheme = theme === 'classic' ? 'classic' : 'simple';
  let index = 0,
    tab = '字幕',
    opened = null,
    sourceButton = null,
    resumeOnClose = false,
    autoPause = prefs.autoPause === true,
    bilingualOn = prefs.bilingualOn !== false,
    showTranslation = prefs.showTranslation !== false,
    following = true,
    boundary = -1,
    frame = 0;
  const $ = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];
  let stopAt = null;
  const startTime = Math.min(lesson.duration - 0.12, Math.max(0, Number(urlState.get('t')) || 0));
  const app = $('#app');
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
    <section id="workspace" aria-label="当前视频学习内容">
      <div class="side-tabs"><div class="tabs" aria-label="视频学习内容"></div>
        <button class="locate icon-btn" data-act="follow" title="跟随当前句" aria-label="跟随当前句">${icon('locate')}</button></div>
      <div id="list" tabindex="0" aria-label="字幕、词语或收藏列表"></div>
    </section>
  </section>
  <section class="app-page" id="book-page" aria-label="生词本" hidden></section>
  <section class="app-page" id="chat-page" aria-label="对话" hidden></section>
  <nav class="app-nav" aria-label="主导航">
    <button data-page="content" aria-current="page">${icon('home')}<span>看视频</span></button>
    <button data-page="book">${icon('book')}<span>生词本</span></button>
    <button data-page="chat">${icon('chat')}<span>对话</span></button>
  </nav>
  <dialog id="settings" aria-labelledby="settings-title"><div class="sheet-grip"></div>
    <div class="dialog-heading"><h2 id="settings-title">设置</h2>${btn('settings-close', 'close', '关闭设置')}</div>
    <div class="settings-body">
      <section class="settings-group" aria-labelledby="preferences-title">
        <h3 id="preferences-title">观看偏好</h3>
        <div class="settings-list">
          <button type="button" role="switch" aria-checked="false" class="settings-row" data-act="translation">显示译文<i class="switch" aria-hidden="true"></i></button>
          <button type="button" role="switch" aria-checked="false" class="settings-row" data-act="auto">逐句暂停<i class="switch" aria-hidden="true"></i></button>
          <div class="settings-row"><span id="appearance-title">外观</span><div class="theme-options" role="group" aria-labelledby="appearance-title">
            <button type="button" data-appearance="simple">简约</button><button type="button" data-appearance="classic">经典</button>
          </div></div>
        </div>
      </section>
      <section class="settings-group" aria-labelledby="services-title">
        <h3 id="services-title">服务与数据</h3>
        <div class="settings-list">
          <details name="settings-disclosure">
            <summary class="settings-row" data-film="service"><span>AI 服务</span><span class="service-state"></span>${icon('chevron')}</summary>
            <div class="settings-detail" id="settings-connection"></div>
          </details>
          <details name="settings-disclosure" class="vault-setting">
            <summary class="settings-row"><span>学习库</span>${icon('chevron')}</summary>
            <div class="settings-detail"><div class="vault-actions"><button type="button" data-vault="export">${icon('export')}导出整库</button><button type="button" data-vault="restore">${icon('restore')}从文件夹恢复</button></div>
              <p class="vault-status" role="status" hidden></p></div>
          </details>
        </div>
      </section>
    </div></dialog>
  <dialog id="word-sheet" aria-label="词义"><div class="sheet-grip"></div><div id="sheet-card"></div></dialog>
  <div id="notice" role="status" aria-live="polite"></div>`;
  const video = $('#movie'),
    list = $('#list'),
    sheet = $('#word-sheet');
  let currentPage = 'content',
    ignoreWordBack = false;
  window.addEventListener(
    'popstate',
    (e) => {
      if (ignoreWordBack) {
        ignoreWordBack = false;
        e.stopImmediatePropagation();
        return;
      }
      if (opened && !e.state?.wordSheet) {
        e.stopImmediatePropagation();
        closeWord();
        return;
      }
      if (document.fullscreenElement && !e.state?.filmFullscreen) {
        e.stopImmediatePropagation();
        void document.exitFullscreen();
      }
    },
    true,
  );
  const cinema = window.createCinemaJourney({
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
    conversation: cinema.conversation,
    catalog,
    icon,
    btn,
    esc,
    clock,
    notify,
    onJump(i, filmId) {
      pages.rememberBook();
      if (filmId && filmId !== lesson.id) {
        const film = catalog.find(filmId);
        cinema.openFilm(filmId, film.cues[i][0], film.cues[i + 1]?.[0] ?? film.duration);
        return;
      }
      cinema.showPlayer();
      goToPage('content');
      history.replaceState({ ...history.state, fromBook: true }, '');
      jump(i);
      stopAt = endOf(i);
    },
    onFindWords(type) {
      cinema.showPlayer();
      goToPage('content');
      tab = type === 'sentences' ? '字幕' : '词语';
      draw();
      list.scrollTop = 0;
    },
    onRemove(i, word, filmId) {
      if (filmId !== lesson.id) {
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
      if (name === 'book' && !record) pages.restoreBook(history.state?.bookView);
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
      pages.restoreBook(record ? undefined : history.state?.bookView);
    }
    if (name === 'chat') pages.showChat(index, historyView);
    const heading =
      name === 'content' && !$('#content-page').hasAttribute('data-library')
        ? $('.watch-title h1')
        : $('#' + name + '-page h1');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    if (record)
      history.pushState(
        {
          peakPage: name,
          cinemaWatch: !$('#content-page').hasAttribute('data-library'),
        },
        '',
      );
  }
  window.addEventListener('popstate', (event) => {
    if ($('#settings').open) setSettings(false, false);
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
      ${marks.has(keyOf(i, word)) ? btn('saved-word', 'save', '查看已收藏的词条', 'mark-btn marked') : saveButton(i, word)}${btn('word-close', 'close', '关闭词卡')}</div>
      <p class="word-meaning"><small>${esc(pos)}</small> ${esc(meaning)}</p>
      <button class="ask-word" data-act="ask-cue">${icon('chat')}结合原句问这个词</button>
      <details class="word-example"><summary>原句与详情</summary>
        ${ipa ? '<p class="ipa">' + esc(ipa) + '</p>' : ''}
        <p lang="en">${esc(cues[i][1])}</p><small>${esc(cues[i][2])}</small>
        <button class="icon-btn" data-jump="${i}" title="听原句" aria-label="听原句">${icon('replay')}</button>
      </details></article>`;
  }
  function drawFocus() {
    const c = cues[index];
    $('.caption-band').hidden = !bilingualOn;
    $('.focus-lines').innerHTML =
      '<p class="original" lang="en">' +
      words(c[1], index) +
      '</p>' +
      (showTranslation ? '<p class="translation">' + esc(c[2]) + '</p>' : '');
    const subtitleSwitch = $('[data-act=bilingual]');
    subtitleSwitch.setAttribute('aria-pressed', String(bilingualOn));
    subtitleSwitch.title = bilingualOn ? '关闭双语字幕' : '打开双语字幕';
    subtitleSwitch.setAttribute('aria-label', subtitleSwitch.title);
    $('#settings [data-act=translation]').setAttribute('aria-checked', String(showTranslation));
    $('#settings [data-act=auto]').setAttribute('aria-checked', String(autoPause));
    for (const b of all('[data-appearance]'))
      b.setAttribute(
        'aria-pressed',
        String(b.dataset.appearance === document.documentElement.dataset.pdTheme),
      );
    $('.film-wrap').classList.toggle('is-playing', !video.paused);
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
    cinema.updateTab(tab);
    if (tab === '字幕') {
      list.innerHTML =
        cinema.pickedRows() ??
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
              cinema.rowActions(i, saveButton(i)) +
              '</article>',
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
    list.scrollTop = prevTop;
  }
  function draw() {
    drawFocus();
    drawList();
    $('#sheet-card').innerHTML = opened ? wordCard() : '';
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
    if (document.hidden) return;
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
    if (!video.paused && !video.seeking && stopAt !== null && t >= stopAt - 0.032) {
      video.pause();
      video.currentTime = Math.max(0, stopAt - 0.04);
      stopAt = null;
    } else if (!video.paused && !video.seeking && autoPause && t >= endOf(index) - 0.032) {
      video.pause();
      video.currentTime = Math.max(starts[index], endOf(index) - 0.05);
      boundary = index;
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
    if (sheet.open) {
      sheet.close();
      if (history.state?.wordSheet) {
        const { wordSheet, ...previous } = history.state;
        if (restoreFocus) {
          ignoreWordBack = true;
          history.back();
        } else history.replaceState(previous, '');
      }
    }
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
    opened = { word, i };
    draw();
    if (!sheet.open) {
      sheet.showModal();
      history.pushState({ ...history.state, wordSheet: true }, '');
    }
    const card = sheet.querySelector('.word-card');
    card.querySelector('[data-act=word-close]')?.focus({ preventScroll: true });
  }
  function jump(i) {
    if (!cues[i]) return;
    closeWord(false, false);
    following = true;
    seek(starts[i]);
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
    if (!catalog.setMarks(lesson, marks)) notify('收藏已更新，仅在本次打开时保留');
    draw();
    if (currentPage === 'book') pages.showBook();
    if (opened) document.querySelector('.word-card [data-save]')?.focus({ preventScroll: true });
  }
  function openSample(t, autoplay = true, cueEnd = null) {
    stopAt = cueEnd;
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
    cinema.refreshProvider();
  }
  let settingsResume = false;
  function finishSettings() {
    $('#settings').close();
    $('.vault-setting').open = false;
    if (settingsResume && currentPage === 'content') play();
    settingsResume = false;
  }
  function setSettings(open, resume = true) {
    const dialog = $('#settings');
    if (open && !dialog.open) {
      cinema.refreshProvider();
      settingsResume = currentPage === 'content' && (!video.paused || resumeOnClose);
      closeWord(false, false);
      video.pause();
      drawFocus();
      dialog.showModal();
      cinema.openedSettings(finishSettings);
    } else if (!open && dialog.open) {
      if (!resume) settingsResume = false;
      cinema.closeSettings();
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      settingsResume = false;
      resumeOnClose = false;
    }
  });
  let idleTimer = 0;
  function showControls() {
    const wrap = $('.film-wrap');
    wrap.classList.add('awake');
    clearTimeout(idleTimer);
    if (!video.paused) idleTimer = setTimeout(() => wrap.classList.remove('awake'), 2200);
  }
  window.mountCinemaVault(app);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') document.body.classList.add('keyboard-nav');
  });
  document.addEventListener('pointerdown', () => document.body.classList.remove('keyboard-nav'), true);
  const actions = {
    play: () => {
      closeWord(false, false);
      if (video.paused) play();
      else video.pause();
    },
    replay: () => jump(index),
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
      storePrefs();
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
      cinema.askAt(context.cue, context.word);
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
      if (!opened) return;
      const word = opened.word;
      goToPage('book');
      pages.openBookEntry(word);
    },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('button');
    if (!el) return;
    const d = el.dataset;
    if (d.act === 'clear-search') {
      const input = el.closest('.query-field').querySelector('input');
      input.value = '';
      input.focus({ preventScroll: true });
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (d.appearance) {
      changeTheme(d.appearance);
      return;
    }
    if (d.page) {
      goToPage(d.page);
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
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'scrub') {
      closeWord(false, false);
      following = true;
      stopAt = null;
      seek(Number(e.target.value));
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
  for (const [dialog, close] of [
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
    if (e.key !== 'Escape' || sheet.open || $('#settings').open || cinema.modalOpen) return;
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
    if (urlState.has('marks')) catalog.setMarks(lesson, marks);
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
  cinema.init();
  function refreshLibrary() {
    marks.clear();
    for (const mark of catalog.getMarks(lesson)) marks.add(mark);
    draw();
    if (currentPage === 'book') pages.showBook();
    if (currentPage === 'chat') pages.showChat();
  }
  app.addEventListener('libraryrestored', refreshLibrary);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) refreshLibrary();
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
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement && !history.state?.filmFullscreen) {
      history.pushState({ ...history.state, filmFullscreen: true }, '');
    } else if (
      !document.fullscreenElement &&
      history.state?.filmFullscreen &&
      !sheet.open &&
      !cinema.modalOpen
    ) {
      history.back();
    }
    sizePreview();
  });
  sizePreview();
})();
