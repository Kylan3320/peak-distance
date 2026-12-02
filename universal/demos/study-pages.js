/* Local notebook and conversation pages share the video's actual marks and cue times. */
window.createStudyPages = function ({
  catalog,
  icon,
  btn,
  esc,
  clock,
  notify,
  onJump,
  onFindWords,
  onRemove,
  conversation,
}) {
  const book = document.querySelector('#book-page');
  const rows = window.createCinemaBookRows({ book, catalog, icon, esc, clock, notify });
  let bookTab = 'words',
    query = '',
    openEntry = '';
  let searchingBook = false,
    browseView;
  function showBook() {
    if (!book.firstElementChild) {
      book.innerHTML = `<header class="notebook-head"><h1 class="visually-hidden">生词本</h1>
        <div class="notebook-bar"><div class="tabs" role="group" aria-label="收藏类型">
          <button data-book-tab="words">词语</button><button data-book-tab="sentences">句子</button><button data-book-tab="points">知识点</button>
        </div><button type="button" class="icon-btn" data-study="book-search" aria-controls="book-query">${icon('search')}</button>${btn('settings', 'settings', '设置')}</div>
        <div class="query-field" id="book-query" hidden><input id="book-search" type="search" aria-label="搜索收藏" autocomplete="off">${btn('clear-search', 'close', '清空搜索')}</div></header>
        <div class="book-results screen-scroll"></div>`;
    }
    for (const tab of book.querySelectorAll('[data-book-tab]'))
      tab.setAttribute('aria-pressed', String(tab.dataset.bookTab === bookTab));
    const toggle = book.querySelector('[data-study=book-search]');
    toggle.setAttribute('aria-expanded', String(searchingBook));
    toggle.title = searchingBook ? '收起搜索' : '搜索收藏';
    toggle.setAttribute('aria-label', toggle.title);
    book.querySelector('#book-query').hidden = !searchingBook;
    const input = book.querySelector('#book-search');
    input.placeholder = { words: '搜索词语或原句', sentences: '搜索句子或译文', points: '搜索知识点' }[
      bookTab
    ];
    input.value = query;
    drawBookEntries();
  }
  function rememberBook() {
    const view = {
      tab: bookTab,
      entry: openEntry,
      openPoints: [...book.querySelectorAll('[data-point-id][open]')].map((el) => el.dataset.pointId),
      query,
      search: searchingBook,
      top: book.querySelector('.book-results').scrollTop,
    };
    if (!searchingBook) browseView = view;
    history.replaceState({ ...history.state, bookView: view }, '');
  }
  function restoreBook(view = browseView) {
    const closingSearch = searchingBook && !view?.search;
    bookTab = view?.tab || 'words';
    openEntry = view?.entry || '';
    query = view?.query || '';
    searchingBook = !!view?.search;
    showBook();
    if (view?.openPoints?.length) {
      for (const point of book.querySelectorAll('[data-point-id]'))
        point.open = view.openPoints.includes(point.dataset.pointId);
    }
    book.querySelector('.book-results').scrollTop = view?.top || 0;
    if (closingSearch) book.querySelector('[data-study=book-search]').focus({ preventScroll: true });
  }
  function toggleBookSearch() {
    rememberBook();
    if (searchingBook) {
      history.back();
      return;
    }
    const view = { ...browseView, search: true, top: 0 };
    history.pushState({ ...history.state, bookView: view }, '');
    restoreBook(view);
    book.querySelector('#book-search').focus({ preventScroll: true });
  }
  function drawBookEntries() {
    rows.stop();
    if (bookTab === 'points') {
      book.querySelector('.book-results').innerHTML = rows.points(query);
      return;
    }
    const groups = new Map(),
      q = query.trim().toLowerCase();
    for (const film of catalog.films) {
      const entries = catalog.getMarks(film);
      for (const mark of entries.reverse()) {
        const [num, word] = mark.split('|'),
          i = Number(num);
        if (Boolean(word) !== (bookTab === 'words')) continue;
        const group = word || film.id + '-' + i;
        if (!groups.has(group)) groups.set(group, { word, sources: [] });
        groups.get(group).sources.push({ film, i });
      }
    }
    const visible = [...groups].filter(([, { word, sources }]) =>
      sources.some(({ film, i }) =>
        [word, film.words[word]?.[1], ...film.cues[i].slice(1)].join(' ').toLowerCase().includes(q),
      ),
    );
    const results = book.querySelector('.book-results');
    if (!visible.length) {
      const missing = bookTab === 'words' ? '生词' : '整句';
      results.innerHTML = `<div class="page-empty">${icon(q ? 'search' : 'book')}<h2>${q ? '没有匹配的收藏' : '还没有收藏' + missing}</h2><p>${q ? '换个词或原句中的文字试试。' : bookTab === 'words' ? '点字幕里的单词，再点书签保存。' : '点字幕行右侧的书签即可保存原句。'}</p>
      ${q ? '' : '<button class="soft-button" data-study="find-marks">回到视频' + icon('arrow') + '</button>'}</div>`;
      return;
    }
    results.innerHTML = visible
      .map(([group, item]) => rows.row(group, item, openEntry === group))
      .join('');
  }
  book.addEventListener('input', (e) => {
    if (e.target.id === 'book-search') {
      query = e.target.value;
      drawBookEntries();
      book.querySelector('.book-results').scrollTop = 0;
      rememberBook();
    }
  });
  book.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.study === 'book-search') {
      toggleBookSearch();
    } else if (d.bookTab) {
      if (d.bookTab === bookTab) return;
      bookTab = d.bookTab;
      openEntry = '';
      showBook();
      book.querySelector('.book-results').scrollTop = 0;
      rememberBook();
    } else if (d.entry || d.expandEntry) {
      const key = d.entry || d.expandEntry;
      openEntry = openEntry === key ? '' : key;
      drawBookEntries();
    } else if (d.removePoint) {
      const point = catalog.points().find((p) => p.id === d.removePoint);
      if (point && !catalog.togglePoint(point)) notify('收藏已更新，仅在本次打开时保留');
      drawBookEntries();
    } else if (d.origin !== undefined) onJump(Number(d.origin), d.filmId);
    else if (d.removeMark !== undefined) onRemove(Number(d.cue), d.removeMark, d.filmId);
    else if (d.study === 'find-marks') onFindWords(bookTab);
  });
  book.addEventListener('keydown', (e) => {
    if (searchingBook && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      toggleBookSearch();
    }
  });

  return {
    showBook,
    rememberBook,
    restoreBook,
    stopAudio: rows.stop,
    openBookEntry(word) {
      bookTab = 'words';
      query = '';
      searchingBook = false;
      openEntry = word;
      showBook();
      book.querySelector('[data-entry][aria-expanded=true]')?.scrollIntoView({ block: 'nearest' });
      rememberBook();
    },
    showChat: conversation.showChat,
    startChat: (context) => conversation.startChat(context),
  };
};
