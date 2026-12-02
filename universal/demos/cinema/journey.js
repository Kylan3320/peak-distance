/* Cinema-only entry points. The video clock and word book remain shared with the other prototypes. */
window.createCinemaJourney = function ({
  app,
  lesson,
  icon,
  btn,
  esc,
  clock,
  video,
  getCue,
  getPage,
  wasReading,
  closeWord,
  play,
  openSample,
  goToPage,
  drawList,
  notify,
}) {
  const catalog = window.cinemaCatalog;
  const cues = lesson.cues,
    content = app.querySelector('#content-page'),
    list = app.querySelector('#list');
  // The system Back action dismisses the top sheet before it leaves the video.
  const layers = [];
  function enterLayer(name, onClose) {
    history.pushState({ ...history.state, cinemaLayer: name }, '');
    layers.push({ name, onClose, closing: false });
  }
  function leaveLayer(name) {
    const top = layers.at(-1);
    if (!top || top.name !== name || top.closing) return;
    top.closing = true;
    history.back();
  }
  window.addEventListener(
    'popstate',
    (event) => {
      const top = layers.at(-1);
      if (!top || event.state?.cinemaLayer === top.name) return;
      event.stopImmediatePropagation();
      layers.pop();
      top.onClose();
    },
    true,
  );
  const service = createCinemaServices({ app, icon, esc, enterLayer, leaveLayer });
  const progressKey = 'peak-distance:cinema-progress:' + lesson.id;
  let position = 0,
    resumeQuestion = false,
    pick = null,
    nativeRef = null,
    nativeWasPlaying = false;
  function savedPosition(id) {
    try {
      return Number(localStorage.getItem('peak-distance:cinema-progress:' + id)) || 0;
    } catch {
      return 0;
    }
  }
  position = savedPosition(lesson.id);
  const home = document.createElement('section');
  home.id = 'cinema-home';
  home.setAttribute('aria-label', '选片');
  content.prepend(home);
  const bar = document.createElement('div');
  bar.id = 'cinema-range';
  bar.hidden = true;
  list.before(bar);
  const conversation = createCinemaConversation({
    app,
    lesson,
    icon,
    btn,
    esc,
    clock,
    service,
    getCue: () =>
      home.hidden
        ? getCue()
        : Math.max(
            0,
            cues.findLastIndex(([time]) => time <= position),
          ),
    hasCurrentVideo: () => home.hidden || position > 0,
    getPage,
    notify,
    enterLayer,
    leaveLayer,
    onReturn(restore) {
      if (restore && resumeQuestion && getPage() === 'content' && !content.hasAttribute('data-library'))
        play();
      resumeQuestion = false;
    },
    onOrigin(i, id) {
      const film = catalog.find(id);
      openFilm(film.id, film.cues[i][0]);
    },
  });
  const B = (action, glyph, label) =>
    `<button type="button" class="icon-btn" data-film="${action}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
  function bounds(from, to, word) {
    return {
      from,
      to,
      word,
      text: cues
        .slice(from, to + 1)
        .map((c) => c[1])
        .join('\n'),
    };
  }
  function remember() {
    if (content.hasAttribute('data-library') || video.readyState < 1) return;
    position = video.ended || video.currentTime >= lesson.duration - 0.25 ? 0 : video.currentTime;
    try {
      localStorage.setItem(progressKey, String(position));
    } catch {}
  }
  function openVideo(t, autoplay = true, record = true) {
    posToStart = null;
    if (record && content.hasAttribute('data-library') && getPage() === 'content')
      history.pushState({ peakPage: 'content', cinemaWatch: true, fromFilmHome: true }, '');
    delete content.dataset.library;
    home.hidden = true;
    goToPage('content');
    if (video.readyState >= 1) openSample(t, autoplay);
    else posToStart = { t, autoplay };
  }
  let posToStart = null;
  video.addEventListener('loadedmetadata', () => {
    if (posToStart !== null) {
      const { t, autoplay } = posToStart;
      posToStart = null;
      openSample(t, autoplay);
    }
  });
  video.addEventListener('pause', remember);
  video.addEventListener('ended', remember);
  window.addEventListener('pagehide', remember);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && !home.hidden) {
      results(home.querySelector('#film-search')?.value || '');
      matchFilmSurface();
    }
  });
  window.addEventListener('resize', matchFilmSurface);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) remember();
  });
  function openHome(navigate = true) {
    stopSelecting(false);
    closeWord(false, false);
    remember();
    video.pause();
    content.dataset.library = '';
    home.hidden = false;
    if (navigate) {
      goToPage('content');
      const url = new URL(location.href);
      url.hash = '';
      history.pushState({ peakPage: 'content', cinemaWatch: false }, '', url.href);
    }
    drawHome(history.state?.filmSearch || false, history.state?.filmQuery || '');
  }
  function drawHome(searching, query = '') {
    const searchControl = searching
      ? `${B('end-search', 'back', '返回选片')}<label class="film-query"><input id="film-search" type="search" placeholder="搜索视频或字幕" aria-label="搜索视频或字幕" autocomplete="off"></label>`
      : B('search', 'search', '搜索视频或字幕');
    home.innerHTML = `<header class="film-bar${searching ? '' : ' film-tools'}"><h1 class="visually-hidden">${searching ? '搜索视频' : '看视频'}</h1>
      ${searchControl}${btn('settings', 'settings', '设置')}</header><div id="film-results"></div>`;
    const input = home.querySelector('#film-search');
    if (input) input.value = query;
    results(query);
    const list = home.querySelector('#film-results');
    list.scrollTop = history.state?.filmScroll || 0;
    if (!searching) {
      list.addEventListener('scroll', matchFilmSurface, { passive: true });
      matchFilmSurface();
    }
  }
  function matchFilmSurface() {
    const tools = home.querySelector('.film-tools');
    if (!tools || home.hidden || getPage() !== 'content') return;
    // Sample beside the buttons; drop the scrim only while their full height is over the text row.
    const { left, top, bottom } = tools.getBoundingClientRect();
    const beneath = document.elementFromPoint(left - 1, top);
    if (!beneath?.closest('#film-results')) return;
    const info = beneath.closest('.film-choice-info');
    tools.classList.toggle('on-paper', !!info && info.getBoundingClientRect().bottom >= bottom);
  }
  function rememberFilmScroll() {
    history.replaceState(
      { ...history.state, filmScroll: home.querySelector('#film-results').scrollTop },
      '',
    );
  }
  function startSearch() {
    rememberFilmScroll();
    history.pushState(
      {
        ...history.state,
        peakPage: 'content',
        cinemaWatch: false,
        filmSearch: true,
        filmQuery: '',
        filmScroll: 0,
      },
      '',
    );
    drawHome(true);
    home.querySelector('#film-search').focus({ preventScroll: true });
  }
  function sharedClip(text) {
    try {
      const url = new URL(text),
        hash = new URLSearchParams(url.hash.slice(1));
      const film = catalog.find(hash.get('video')),
        time = Number(hash.get('t') || 0);
      if (
        url.origin === location.origin &&
        url.pathname === location.pathname &&
        film &&
        Number.isFinite(time)
      )
        return { film, time: Math.max(0, Math.min(time, film.duration - 0.1)) };
    } catch {
      /* Ordinary search terms are not URLs. */
    }
    return null;
  }
  function openFilm(id, time) {
    if (id === lesson.id) {
      openVideo(time);
      return;
    }
    const url = new URL(location.href);
    url.searchParams.set('film', id);
    url.hash = new URLSearchParams({ video: id, t: time, play: '1', from: getPage() });
    location.assign(url.href);
  }
  function filmCard(film, progress, time) {
    return `<button class="film-choice" data-open-film="${time}" data-film-id="${film.id}" aria-label="${progress ? '继续观看' : '播放'}：${esc(film.chinese)}">
      <span class="film-thumb"><img src="${film.poster}" alt=""><time>${clock(Math.round(film.duration))}</time>
      ${progress > 0 ? '<progress value="' + progress + '" max="' + film.duration + '" aria-label="观看进度"></progress>' : ''}</span>
      <span class="film-choice-info"><img class="film-avatar" src="../../public/brand/peak-icon.png" alt=""><span><strong>${esc(film.chinese)}</strong>
      <small>Peak Distance · ${progress > 1 ? '上次看到 ' + clock(progress) : '英语旁白'}</small></span></span></button>`;
  }
  function results(input) {
    const q = input.trim().toLowerCase(),
      clip = sharedClip(input.trim()),
      cards = [],
      lines = [];
    for (const film of catalog.films) {
      const progress = savedPosition(film.id);
      if (!q || clip?.film === film || (film.title + film.chinese + film.id).toLowerCase().includes(q))
        cards.push(filmCard(film, progress, clip?.time ?? progress));
      if (q && !clip)
        for (const [time, en, zh] of film.cues) {
          if ((en + zh).toLowerCase().includes(q))
            lines.push(
              `<button class="chapter" data-open-film="${time}" data-film-id="${film.id}"><time>${clock(time)}</time><span lang="en">${esc(en)}<small>${esc(film.chinese)}</small></span>${icon('play')}</button>`,
            );
        }
    }
    home.querySelector('#film-results').innerHTML =
      cards.join('') +
      (lines.length ? '<h2>匹配的字幕</h2>' + lines.join('') : '') +
      (!cards.length && !lines.length ? '<p class="empty">没有找到相关视频或字幕。</p>' : '');
  }
  function ask(reference) {
    const r = reference,
      restore = pick ? pick.resume : nativeRef ? nativeWasPlaying : wasReading();
    stopSelecting(false);
    clearNative(false);
    closeWord(false, false);
    video.pause();
    resumeQuestion = getPage() === 'content' && restore;
    conversation.openAt(r);
  }
  function askAt(i, word) {
    ask(bounds(i, i, word));
  }
  function renderBar() {
    bar.hidden = !pick && !nativeRef;
    if (pick) {
      const count = pick.first === null ? 0 : Math.abs((pick.last ?? pick.first) - pick.first) + 1;
      bar.innerHTML =
        B('cancel', 'close', '取消选段') +
        '<span>' +
        (pick.first === null
          ? '点选起始句'
          : pick.last === null
            ? '可再点一句作为结尾'
            : '已选 ' + count + ' 句') +
        '</span><button type="button" class="film-primary" data-film="use-range" aria-label="就所选字幕提问" title="就所选字幕提问" ' +
        (count ? '' : 'disabled') +
        '>' +
        icon('chat') +
        '</button>';
    } else if (nativeRef) {
      bar.innerHTML =
        B('native-cancel', 'close', '取消选区') +
        '<span lang="en">' +
        esc(nativeRef.focus || nativeRef.text) +
        '</span><button type="button" class="film-primary" data-film="native-ask" aria-label="就选区提问" title="就选区提问">' +
        icon('chat') +
        '</button>';
    }
  }
  function startSelecting() {
    clearNative(true);
    const resume = wasReading();
    closeWord(false, false);
    video.pause();
    pick = { first: null, last: null, resume };
    drawList();
    renderBar();
  }
  function stopSelecting(restore) {
    if (!pick) return;
    const resume = pick.resume;
    pick = null;
    drawList();
    renderBar();
    if (restore && resume) play();
  }
  function pickedRows() {
    if (!pick) return null;
    const low = Math.min(pick.first, pick.last ?? pick.first),
      high = Math.max(pick.first, pick.last ?? pick.first);
    return cues
      .map(
        ([t, en], i) =>
          `<button class="pick-line" data-pick-cue="${i}" aria-pressed="${pick.first !== null && i >= low && i <= high}"><time>${clock(t)}</time><span lang="en">${esc(en)}</span><i>${icon('done')}</i></button>`,
      )
      .join('');
  }
  function clearNative(restore) {
    if (!nativeRef) return;
    const resume = nativeWasPlaying;
    nativeRef = null;
    nativeWasPlaying = false;
    window.getSelection()?.removeAllRanges();
    renderBar();
    if (restore && resume) play();
  }
  function captureSelection() {
    if (
      pick ||
      conversation.open ||
      app.querySelector('dialog[open]') ||
      getPage() !== 'content' ||
      !home.hidden
    )
      return;
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) {
      if (nativeRef) clearNative(true);
      return;
    }
    const range = sel.getRangeAt(0);
    const zone = content.querySelector('.caption-band').contains(range.commonAncestorContainer)
      ? content.querySelector('.caption-band')
      : list.contains(range.commonAncestorContainer)
        ? list
        : null;
    if (!zone) return;
    const pieces = [];
    for (const p of zone.querySelectorAll('.original,.line-text p[lang="en"]')) {
      if (!range.intersectsNode(p)) continue;
      const clipped = range.cloneRange(),
        whole = new Range();
      whole.selectNodeContents(p);
      if (clipped.compareBoundaryPoints(Range.START_TO_START, whole) < 0)
        clipped.setStart(whole.startContainer, whole.startOffset);
      if (clipped.compareBoundaryPoints(Range.END_TO_END, whole) > 0)
        clipped.setEnd(whole.endContainer, whole.endOffset);
      const text = clipped.toString().trim();
      if (text) pieces.push({ text, i: Number(p.closest('[data-row]')?.dataset.row ?? getCue()) });
    }
    if (!pieces.length) return;
    if (!nativeRef) {
      nativeWasPlaying = !video.paused;
      video.pause();
    }
    const from = pieces[0].i,
      to = pieces.at(-1).i,
      text = pieces.map((p) => p.text).join('\n');
    const partial = from === to && text !== cues[from][1];
    nativeRef = { from, to, text: partial ? cues[from][1] : text, focus: partial ? text : undefined };
    renderBar();
  }
  document.addEventListener('selectionchange', captureSelection);
  bar.addEventListener('pointerdown', (e) => {
    if (nativeRef && e.target.closest('button')) e.preventDefault();
  });
  const rangeToggle = `<button type="button" class="icon-btn" data-film="range" aria-label="选段" aria-pressed="false" title="选择一段字幕提问">${icon('selectLines')}</button>`;
  function rowActions(i, bookmark) {
    return `<div class="line-actions"><button class="icon-btn" data-ask-row="${i}" title="问这句" aria-label="问 ${clock(cues[i][0])} 的字幕">${icon('chat')}</button>${bookmark}</div>`;
  }
  function controls() {
    const heading = content.querySelector('.watch-title');
    heading.innerHTML = `<div class="watch-heading">${B('home', 'back', '返回选片')}<h1>${esc(lesson.chinese)}</h1></div>
      <div class="watch-actions" role="group" aria-label="视频操作">
        ${B('ask', 'chat', '问这句')}${btn('replay', 'replay', '重听当前句')}${B('share', 'share', '分享片段，复制链接')}${btn('settings', 'settings', '设置')}
      </div>`;
    app.querySelector('[data-page=content] span').textContent = '看视频';
    content
      .querySelector('.player-row [data-act=fullscreen]')
      .insertAdjacentHTML(
        'beforebegin',
        '<button class="icon-btn fullscreen-ask" data-film="ask" aria-label="问这句" title="问这句">' +
          icon('chat') +
          '</button>',
      );
    content.querySelector('.side-tabs .locate').insertAdjacentHTML('beforebegin', rangeToggle);
    service.refresh();
  }
  app.addEventListener('input', (e) => {
    if (e.target.id === 'film-search') {
      results(e.target.value);
      home.querySelector('#film-results').scrollTop = 0;
      history.replaceState({ ...history.state, filmQuery: e.target.value, filmScroll: 0 }, '');
    }
  });
  app.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.openFilm !== undefined) {
      rememberFilmScroll();
      openFilm(d.filmId, Number(d.openFilm));
      return;
    }
    if (d.askRow !== undefined) {
      const i = Number(d.askRow),
        film = catalog.find(d.filmId) || lesson;
      ask({ filmId: film.id, from: i, to: i, text: film.cues[i][1], word: d.refWord || undefined });
      return;
    }
    if (d.pickCue !== undefined) {
      const i = Number(d.pickCue);
      if (pick.first === null) pick.first = i;
      else pick.last = i;
      drawList();
      renderBar();
      return;
    }
    if (d.page || d.tab || d.act === 'settings') {
      stopSelecting(false);
      clearNative(false);
    }
    switch (d.film) {
      case 'search':
        startSearch();
        break;
      case 'end-search':
        history.back();
        break;
      case 'home':
        if (history.state?.fromFilmHome) history.back();
        else openHome();
        break;
      case 'ask':
        askAt(getCue());
        break;
      case 'range':
        if (pick) stopSelecting(true);
        else startSelecting();
        break;
      case 'cancel':
        stopSelecting(true);
        break;
      case 'use-range':
        if (pick && pick.first !== null) {
          const end = pick.last ?? pick.first;
          ask(bounds(Math.min(pick.first, end), Math.max(pick.first, end)));
        }
        break;
      case 'native-cancel':
        clearNative(true);
        break;
      case 'native-ask':
        if (nativeRef) ask(nativeRef);
        break;
      case 'service':
        service.toggleInline(() => leaveLayer('settings'));
        break;
      case 'share': {
        const u = new URL(location.href);
        u.hash = new URLSearchParams({ video: lesson.id, t: video.currentTime.toFixed(2) });
        navigator.clipboard?.writeText(u.href).then(
          () => notify('已复制片段链接'),
          () => window.prompt('复制片段链接', u.href),
        );
        if (!navigator.clipboard) window.prompt('复制片段链接', u.href);
        break;
      }
    }
  });
  app.addEventListener(
    'click',
    (e) => {
      if (nativeRef && e.target.closest('[data-word]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && e.target.id === 'film-search') {
        e.preventDefault();
        history.back();
        return;
      }
      if (e.key === 'Escape' && (pick || nativeRef)) {
        stopSelecting(true);
        clearNative(true);
        e.preventDefault();
      }
    },
    true,
  );
  function init() {
    controls();
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get('video') === lesson.id || h.has('t')) {
      home.hidden = true;
      if (h.get('play') === '1') {
        const url = new URL(location.href);
        const from = h.get('from');
        h.delete('play');
        h.delete('from');
        url.hash = h;
        history.replaceState({ ...history.state, fromFilmHome: from === 'content' }, '', url);
        openVideo(Number(h.get('t')) || 0, true, false);
      }
    } else if (history.state?.cinemaWatch) {
      home.hidden = true;
      if (getPage() === 'content') openVideo(position, false, false);
    } else openHome(false);
    // Reload restores the page, while transient sheets start closed.
    history.replaceState({ ...history.state, cinemaWatch: home.hidden, cinemaLayer: null }, '');
  }
  window.addEventListener('hashchange', () => {
    const clip = sharedClip(location.href);
    if (clip && clip.film.id !== lesson.id) location.reload();
    else if (clip) openVideo(clip.time, false, false);
  });
  window.addEventListener('popstate', (e) => {
    if (e.state?.peakPage && e.state.peakPage !== 'content') return;
    if (e.state?.cinemaWatch ?? sharedClip(location.href) !== null) {
      home.hidden = true;
      delete content.dataset.library;
    } else if (home.hidden) openHome(false);
    else if (!!e.state?.filmSearch !== !!home.querySelector('#film-search')) {
      drawHome(!!e.state?.filmSearch, e.state?.filmQuery || '');
      home.querySelector('#film-search, [data-film=search]')?.focus({ preventScroll: true });
    }
  });
  return {
    conversation,
    init,
    openFilm,
    askAt,
    pickedRows,
    rowActions,
    refreshProvider: service.refresh,
    openedSettings(onClose) {
      enterLayer('settings', () => {
        service.finishInline();
        onClose();
      });
    },
    closeSettings() {
      leaveLayer('settings');
    },
    openHome,
    showPlayer() {
      home.hidden = true;
      delete content.dataset.library;
    },
    get modalOpen() {
      return conversation.open || !!app.querySelector('#cinema-service[open]');
    },
    updateTab(tab) {
      const b = content.querySelector('[data-film="range"]');
      if (b) {
        b.hidden = tab !== '字幕';
        b.setAttribute('aria-pressed', String(!!pick));
      }
    },
    get picking() {
      return !!pick;
    },
  };
};
