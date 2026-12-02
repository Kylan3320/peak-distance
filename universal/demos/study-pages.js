/* Local notebook and conversation pages share the video's actual marks and cue times. */
window.createStudyPages = function ({
  lesson,
  marks,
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
  const chat = document.querySelector('#chat-page');
  const cues = lesson.cues;
  const rows = catalog && window.createCinemaBookRows({ book, catalog, icon, esc, clock, notify });
  let bookTab = 'words',
    query = '',
    openEntry = '';
  let currentCue = 0,
    historyVisible = false;
  const chatKey = 'peak-distance:moon-conversations:v1';
  let sessions = [],
    activeId = '';
  try {
    const saved = JSON.parse(localStorage.getItem(chatKey) || '{}');
    sessions = saved.sessions || [];
    activeId = saved.activeId || '';
  } catch {
    /* A new session can still be used without local storage. */
  }
  function persist() {
    const submitted = sessions.filter((s) => s.messages.length).map((s) => ({ ...s, draft: '' }));
    try {
      localStorage.setItem(
        chatKey,
        JSON.stringify({
          sessions: submitted,
          activeId: submitted.some((s) => s.id === activeId) ? activeId : '',
        }),
      );
    } catch {
      notify('当前环境仅在本次打开时保留对话');
    }
  }
  function active() {
    return sessions.find((session) => session.id === activeId);
  }
  function newSession(context = null) {
    sessions = sessions.filter((s) => s.messages.length);
    const session = {
      id: Array.from(crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(36)).join('-'),
      context,
      draft: '',
      messages: [],
    };
    activeId = session.id;
    sessions.unshift(session);
    historyVisible = false;
    persist();
    return session;
  }
  const tool = (action, symbol, label) =>
    `<button type="button" class="icon-btn" data-study="${action}" aria-label="${label}" title="${label}">${icon(symbol)}</button>`;
  function jumpButton(i, film) {
    return `<button class="return-cue" data-origin="${i}" data-film-id="${film.id}">${icon('replay')}<span>${esc(film.chinese)}</span><time>${clock(film.cues[i][0])}</time></button>`;
  }
  function showBook() {
    book.innerHTML = `<header class="screen-head"><h1>生词本</h1>${btn('settings', 'settings', '设置')}</header>
      <div class="book-controls"><label class="search-field">${icon('search')}<input type="search" id="book-search" aria-label="搜索收藏" placeholder="${bookTab === 'points' ? '搜索知识点' : '搜索词条或原句'}" value="${esc(query)}"></label>
      <div class="tabs" aria-label="收藏类型"><button data-book-tab="words" aria-pressed="${bookTab === 'words'}">${rows ? '词语' : '生词'}</button><button data-book-tab="sentences" aria-pressed="${bookTab === 'sentences'}">${rows ? '句子' : '整句'}</button>${rows ? '<button data-book-tab="points" aria-pressed="' + (bookTab === 'points') + '">知识点</button>' : ''}</div></div>
      <div class="book-results screen-scroll"></div>`;
    drawBookEntries();
  }
  function drawBookEntries() {
    rows?.stop();
    if (bookTab === 'points') {
      book.querySelector('.book-results').innerHTML = rows.points(query);
      return;
    }
    const groups = new Map(),
      q = query.trim().toLowerCase();
    for (const film of catalog?.films || [lesson]) {
      const entries = catalog ? catalog.getMarks(film) : [...marks];
      for (const mark of entries.reverse()) {
        const [num, word] = mark.split('|'),
          i = Number(num);
        if (Boolean(word) !== (bookTab === 'words')) continue;
        const group = word || (catalog ? film.id + '-' + i : mark);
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
      .map(([group, { word, sources }]) => {
        const expanded = openEntry === group;
        if (rows) return rows.row(group, { word, sources }, expanded);
        const first = sources[0],
          cue = first.film.cues[first.i];
        const main = word || cue[1],
          label = word ? first.film.words[word][1] : cue[2];
        const contexts = expanded
          ? sources
              .map(
                ({
                  film,
                  i,
                }) => `<div class="book-context"><p lang="en">${esc(film.cues[i][1])}</p><small>${esc(film.cues[i][2])}</small><div>${jumpButton(i, film)}
            ${conversation ? '<button class="icon-btn" data-ask-row="' + i + '" data-ref-word="' + esc(word) + '" data-film-id="' + film.id + '" title="带原句提问" aria-label="带原句提问">' + icon('chat') + '</button>' : ''}
            <button class="icon-btn mark-btn marked" title="取消这条收藏" aria-label="取消这条收藏" data-remove-mark="${esc(word)}" data-cue="${i}" data-film-id="${film.id}">${icon('save')}</button></div></div>`,
              )
              .join('')
          : '';
        return `<article class="book-entry"><button class="entry-summary" data-entry="${esc(group)}" aria-expanded="${expanded}"><span><b lang="en">${esc(main)}</b><small>${esc(label)}</small></span>${icon('chevron')}</button>${contexts}</article>`;
      })
      .join('');
  }
  book.addEventListener('input', (e) => {
    if (e.target.id === 'book-search') {
      query = e.target.value;
      drawBookEntries();
    }
  });
  book.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.bookTab) {
      bookTab = d.bookTab;
      openEntry = '';
      showBook();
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

  if (conversation)
    return {
      showBook,
      stopAudio: rows.stop,
      openBookEntry(word) {
        bookTab = 'words';
        query = '';
        openEntry = word;
        showBook();
        book.querySelector('[aria-expanded=true]')?.scrollIntoView({ block: 'nearest' });
      },
      showChat: conversation.showChat,
      startChat: (context) => conversation.startChat(context),
    };

  function titleFor(s) {
    return s.messages[0]?.q || s.draft.trim() || (s.context?.word ? s.context.word : '新对话');
  }
  function localReply(question, context) {
    const text = question.toLowerCase();
    const requested = text
      .match(/[a-z]+(?:’[a-z]+)?/g)
      ?.find((word) => Object.hasOwn(lesson.words, word));
    const i = context?.cue,
      cue = cues[i];
    if (requested || (context?.word && /词|用法|意思|meaning/.test(text))) {
      const w = requested || context.word,
        [pos, meaning] = lesson.words[w];
      const from = cue?.[1].toLowerCase().includes(w)
        ? cue
        : cues.find((c) => c[1].toLowerCase().includes(w));
      return (
        w +
        '（' +
        pos +
        '）在这里指“' +
        meaning +
        '”。' +
        (from ? '\n\n' + from[1] + '\n' + from[2] : '')
      );
    }
    if (!cue) return '可以输入样片里的英文单词查它的意思，也可以引用一句字幕，查看对应的译文和讲解。';
    if (/译|translate/.test(text)) return cue[2];
    if (/用词|词义|单词|词汇/.test(text)) {
      const keys = Object.keys(lesson.words).filter(
        (w) =>
          lesson.words[w][2] &&
          cue[1]
            .toLowerCase()
            .split(/[^a-z’]+/)
            .includes(w),
      );
      return keys.map((w) => w + '　' + lesson.words[w][1]).join('\n') || cue[2];
    }
    if (/解释|理解|语法|为什么|讲讲|意思|explain/.test(text)) return lesson.explanations[i];
    return '这个离线样片支持译文、句子讲解和片中词义。可以问“解释原句”，或输入想了解的英文单词。';
  }
  function attachHtml(context) {
    if (!context)
      return `<button class="attach-cue" data-study="attach">${icon('captions')}引用当前字幕</button>`;
    return `<div class="attached"><button data-origin="${context.cue}" title="回到引用的原句">${icon('captions')}<span>${esc(context.word || cues[context.cue][1])}</span><time>${clock(cues[context.cue][0])}</time></button>${tool('detach', 'close', '移除引用')}</div>`;
  }
  function renderChat() {
    const s = active() || newSession();
    if (historyVisible) {
      const saved = sessions.filter((row) => row.messages.length);
      chat.innerHTML = `<header class="screen-head">${tool('back-chat', 'back', '返回对话')}<h1>历史对话</h1>${tool('new', 'compose', '新对话')}</header><div class="screen-scroll history-list">${saved.length ? saved.map((row) => `<button data-session="${esc(row.id)}">${icon('chat')}<span><b>${esc(titleFor(row))}</b><small>${row.messages.length ? row.messages.length + ' 次问答' : '草稿'}</small></span>${icon('arrow')}</button>`).join('') : '<p class="empty">发出第一个问题后，可以在这里找回。</p>'}</div>`;
      return;
    }
    const messages = s.messages
      .map(
        (message) =>
          `<div class="turn"><p class="question">${esc(message.q)}</p>${message.context ? '<button class="source-link" data-origin="' + message.context.cue + '">' + icon('captions') + esc(message.context.word || lesson.chinese) + ' · ' + clock(cues[message.context.cue][0]) + '</button>' : ''}<p class="answer">${esc(message.a)}</p></div>`,
      )
      .join('');
    const suggestions = s.context
      ? `<div class="suggestions">${(s.context.word ? ['解释这个词', '翻译原句'] : ['解释原句', '讲讲用词']).map((q) => '<button data-prompt="' + q + '">' + q + icon('arrow') + '</button>').join('')}</div>`
      : '';
    chat.innerHTML = `<header class="screen-head"><h1>对话</h1>${tool('history', 'history', '历史对话')}${tool('new', 'compose', '新对话')}</header>
      <div class="chat-log screen-scroll" role="log" aria-label="对话记录">${messages || `<div class="chat-start">${icon('chat')}<h2>${s.context ? '想问这句什么？' : '新对话'}</h2>${s.context ? '<blockquote lang="en">' + esc(cues[s.context.cue][1]) + '</blockquote>' : '<p>可以直接提问，也可以带上正在听的那句字幕。</p>'}${suggestions}</div>`}</div>
      <form class="composer" id="chat-form">${attachHtml(s.context)}<div class="compose-row"><textarea rows="1" aria-label="输入问题" placeholder="输入问题…" maxlength="2000">${esc(s.draft)}</textarea><button type="submit" class="send-button" title="发送" aria-label="发送" ${s.draft.trim() ? '' : 'disabled'}>${icon('send')}</button></div><small>离线演示 · 仅使用样片讲解</small></form>`;
    const log = chat.querySelector('.chat-log');
    log.scrollTop = log.scrollHeight;
  }
  function send(question) {
    const q = question.trim(),
      s = active();
    if (!s || !q) return;
    s.messages.push({ q, a: localReply(q, s.context), context: s.context ? { ...s.context } : null });
    s.draft = '';
    persist();
    renderChat();
  }
  chat.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.origin !== undefined) {
      onJump(Number(d.origin));
      return;
    }
    if (d.prompt) {
      send(d.prompt);
      return;
    }
    if (d.session) {
      activeId = d.session;
      historyVisible = false;
      history.replaceState({ peakPage: 'chat' }, '');
      persist();
      renderChat();
      return;
    }
    const s = active();
    switch (d.study) {
      case 'new':
        newSession();
        history.replaceState({ peakPage: 'chat' }, '');
        renderChat();
        break;
      case 'history':
        historyVisible = true;
        history.pushState({ peakPage: 'chat', chatHistory: true }, '');
        renderChat();
        break;
      case 'back-chat':
        history.back();
        break;
      case 'attach':
        s.context = { cue: currentCue };
        persist();
        renderChat();
        break;
      case 'detach':
        s.context = null;
        persist();
        renderChat();
        break;
    }
  });
  chat.addEventListener('input', (e) => {
    if (!e.target.matches('textarea')) return;
    active().draft = e.target.value;
    chat.querySelector('.send-button').disabled = !e.target.value.trim();
  });
  chat.addEventListener('submit', (e) => {
    e.preventDefault();
    send(chat.querySelector('textarea').value);
  });
  chat.addEventListener('keydown', (e) => {
    if (e.target.matches('textarea') && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(e.target.value);
    }
  });
  return {
    showBook,
    showChat(i, historyView = false) {
      currentCue = i;
      historyVisible = historyView;
      renderChat();
    },
    startChat(context) {
      newSession(context);
      renderChat();
    },
  };
};
