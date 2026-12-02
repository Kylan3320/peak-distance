window.createCinemaBookRows = function ({ book, catalog, icon, esc, clock, notify }) {
  const recordings = new Set([
    'dragon',
    'robotics',
    'lava',
    'stretch',
    'collide',
    'curtain',
    'orbit',
    'craters',
    'surface',
    'highlands',
    'atmosphere',
    'solid',
  ]);
  let playing;
  function stop() {
    if (!playing) return;
    const { audio, button, label } = playing;
    playing = null;
    audio.onpause = audio.onended = audio.onerror = null;
    audio.pause();
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = icon('volume');
  }
  function listen(button) {
    const same = playing?.button === button;
    stop();
    if (same) return;
    const word = button.dataset.pronounce;
    const film = catalog.find(button.dataset.filmId),
      i = Number(button.dataset.listenCue);
    const audio = new Audio(
      word ? 'media/pronunciation/' + word + '.mp3' : 'media/sentences/' + film.id + '/' + i + '.m4a',
    );
    const state = { audio, button, label: button.title };
    playing = state;
    function fail() {
      if (playing === state) {
        stop();
        notify('音频加载失败');
      }
    }
    audio.onended = audio.onpause = () => {
      if (playing === state) stop();
    };
    audio.onerror = fail;
    button.setAttribute('aria-pressed', 'true');
    button.setAttribute('aria-label', '停止播放');
    button.title = '停止播放';
    button.innerHTML = icon('pause');
    void audio.play().catch(fail);
  }
  function control(attributes, label, glyph, cls = '') {
    return `<button type="button" class="book-icon ${cls}" ${attributes} aria-label="${esc(label)}" title="${esc(label)}">${icon(glyph)}</button>`;
  }
  const audioButton = (attrs, label) =>
    control(attrs + ' aria-pressed="false"', label, 'volume', 'book-speaker');
  function source(film, i) {
    const time = clock(film.cues[i][0]);
    return `<button type="button" class="book-source" data-origin="${i}" data-film-id="${film.id}" aria-label="回到视频《${esc(film.chinese)}》${time}">
      ${icon('screen')}<span>${esc(film.chinese)}</span><time>${time}</time></button>`;
  }
  function bookmark(film, i, word) {
    return control(
      `data-film-id="${film.id}" data-remove-mark="${esc(word)}" data-cue="${i}"`,
      '取消这条收藏',
      'save',
      'is-saved',
    );
  }
  function actions(film, i, word, withBookmark = true) {
    const id = `data-film-id="${film.id}"`;
    return (
      control(`${id} data-ask-row="${i}" data-ref-word="${esc(word)}"`, '带原句提问', 'chat') +
      (withBookmark ? bookmark(film, i, word) : '')
    );
  }
  function clip(film, i) {
    if (film.audioCues && !film.audioCues.includes(i)) return '';
    return audioButton(`data-listen-cue="${i}" data-film-id="${film.id}"`, '播放原句');
  }
  function row(group, { word, sources }, expanded) {
    const { film, i } = sources[0],
      cue = film.cues[i];
    if (!word)
      return `<article class="book-entry notebook-sentence">
      <p class="book-original" lang="en"><span>${esc(cue[1])}</span>${clip(film, i)}</p><p class="book-meaning">${esc(cue[2])}</p>
      <div class="book-meta">${source(film, i)}${actions(film, i, '')}</div></article>`;
    const toggle = `data-entry="${esc(group)}" aria-expanded="${expanded}"`;
    return `<article class="book-entry notebook-word"><div class="book-word-head">
      <button class="book-expression" type="button" ${toggle} lang="en">${esc(word)}</button>
      ${recordings.has(word) ? audioButton(`data-pronounce="${esc(word)}"`, '播放 ' + word + ' 的发音') : ''}
      <span class="book-spacer"></span>${sources.length === 1 ? bookmark(film, i, word) : ''}
      ${control(`data-expand-entry="${esc(group)}" aria-expanded="${expanded}"`, expanded ? '收起原句与详情' : '展开原句与详情', 'chevron', 'book-expand')}</div>
      <p class="book-meaning">${esc(film.words[word][1])}</p>
      ${
        expanded
          ? sources
              .map(
                ({
                  film,
                  i,
                }) => `<div class="book-context"><p class="book-original" lang="en"><span>${esc(film.cues[i][1])}</span>${clip(film, i)}</p>
        <p class="book-meaning">${esc(film.cues[i][2])}</p><div class="book-meta">${source(film, i)}${actions(film, i, word, sources.length > 1)}</div></div>`,
              )
              .join('')
          : ''
      }</article>`;
  }
  function points(query) {
    const title = query.trim().toLowerCase();
    const filtered = catalog
      .points()
      .filter((p) => (p.title + p.text + catalog.find(p.filmId).chinese).toLowerCase().includes(title));
    return (
      filtered
        .map((p) => {
          const film = catalog.find(p.filmId);
          return `<details class="book-entry notebook-point" data-point-id="${esc(p.id)}"><summary><span>${esc(p.title)}</span>${icon('chevron')}<small>${esc(film.chinese)}</small></summary>
        <p>${esc(p.text)}</p><div class="book-meta">${source(film, p.i)}${control(`data-remove-point="${esc(p.id)}"`, '取消收藏知识点', 'save', 'is-saved')}</div></details>`;
        })
        .join('') ||
      `<div class="page-empty">${icon(title ? 'search' : 'book')}<h2>${title ? '没有匹配的知识点' : '还没有收藏知识点'}</h2></div>`
    );
  }
  book.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pronounce],[data-listen-cue]');
    if (b) listen(b);
    else stop();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
  });
  window.addEventListener('pagehide', stop);
  return { row, points, stop };
};
