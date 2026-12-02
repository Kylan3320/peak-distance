const $ = selector => document.querySelector(selector);
const tabs = [...document.querySelectorAll('[role="tab"]')];
const card = $('.card');
const reading = $('.reading');
const original = $('.original');
const translation = $('.translation');
const entry = $('.entry');
const gloss = $('.gloss');
const statusLine = $('#status');
const words = [];
const translatedLines = [];
const saved = new Set();
let mode = 'align';
let selected = null;
let keyboardWord = null;
let readingTop = 0;
let returnTop = null;
let markedLine = null;
let copyTimer = 0;

// Keep the same symbols as shared/uiControls.ts and the translation popup.
const paths = {
  folder: '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  pin: '<path d="m16 3 5 5-4 1-3 5-1 4-3-3-6 6 6-6-3-3 4-1 5-3z"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  expand: '<path d="m6 9 6 6 6-6"/>',
  back: '<path d="M19 12H5m7-7-7 7 7 7"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2"/>',
  bookmark: '<path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4z"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
};
function drawIcon(node, name) {
  node.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + paths[name] + '</svg>';
}
document.querySelectorAll('[data-icon]').forEach(node => drawIcon(node, node.dataset.icon));

function occurrenceOffset(text, part, occurrence) {
  let at = text.indexOf(part);
  for (let n = 0; n < occurrence && at >= 0; n++) at = text.indexOf(part, at + part.length);
  return at;
}

for (const [line, sample] of sentences.entries()) {
  if (line) {
    original.append(' ');
    translation.append(' ');
  }
  const occurrences = new Map();
  let end = 0;
  for (const match of sample.en.matchAll(/[A-Za-z]+(?:[-’'][A-Za-z]+)*/g)) {
    original.append(sample.en.slice(end, match.index));
    const text = match[0];
    const key = text.toLowerCase();
    const nth = occurrences.get(key) ?? 0;
    occurrences.set(key, nth + 1);
    const pair = sample.pairs.find(([word, , , occurrence = 0]) => word === key && occurrence === nth);
    const node = document.createElement('span');
    node.className = 'word';
    node.id = 'word-' + words.length;
    node.lang = 'en';
    node.setAttribute('role', 'option');
    node.setAttribute('aria-selected', 'false');
    node.dataset.index = String(words.length);
    node.textContent = text;
    const sense = sample.senses?.[key]?.[nth] ?? senses[key];
    words.push({ node, text, key, line, start: match.index, pair, sense });
    original.append(node);
    end = match.index + text.length;
  }
  original.append(sample.en.slice(end));
  const translated = document.createElement('span');
  translated.lang = 'zh-CN';
  translated.textContent = sample.zh;
  translatedLines.push(translated);
  translation.append(translated);
}

function highlight(container, text, start, length) {
  const mark = document.createElement('mark');
  mark.textContent = text.slice(start, start + length);
  container.replaceChildren(text.slice(0, start), mark, text.slice(start + length));
  return mark;
}
function showMeaning(container, word) {
  container.querySelector('.pos').textContent = word.sense[0];
  container.querySelector('.definition').textContent = word.sense[1];
}
function showEntry(word) {
  const sample = sentences[word.line];
  entry.querySelector('h1').textContent = word.text;
  showMeaning(entry, word);
  highlight(entry.querySelector('.example [lang="en"]'), sample.en, word.start, word.text.length);
  entry.querySelector('.example-translation').textContent = sample.zh;
}

function positionGloss() {
  if (gloss.hidden || !selected || card.hidden) return;
  const anchor = selected.node.getBoundingClientRect();
  const bounds = card.getBoundingClientRect();
  const clip = reading.getBoundingClientRect();
  const visible = anchor.bottom > clip.top && anchor.top < clip.bottom;
  gloss.style.visibility = visible ? 'visible' : 'hidden';
  const x = Math.max(8, Math.min(anchor.left - bounds.left, bounds.width - gloss.offsetWidth - 8));
  const above = anchor.top - bounds.top - gloss.offsetHeight - 4;
  gloss.style.left = x + 'px';
  gloss.style.top = (above >= 4 ? above : anchor.bottom - bounds.top + 4) + 'px';
}
new ResizeObserver(positionGloss).observe(card);
reading.addEventListener('scroll', positionGloss, { passive: true });

function label(button, value) {
  button.title = value;
  button.setAttribute('aria-label', value);
}
function saveKey() {
  return entry.hidden ? 'paragraph' : selected.key;
}
function footerState() {
  const isSaved = saved.has(saveKey());
  const target = entry.hidden ? '原文' : '词条';
  const save = $('#save');
  save.setAttribute('aria-pressed', String(isSaved));
  label(save, (isSaved ? '取消收藏' : '收藏') + target + '（演示）');
  label($('#copy'), entry.hidden ? '复制译文' : '复制词义');
  clearTimeout(copyTimer);
  $('#copy').classList.remove('done');
  drawIcon($('#copy i'), 'copy');
}

function render(word, { reveal = false } = {}) {
  if (markedLine !== null) {
    translatedLines[markedLine].textContent = sentences[markedLine].zh;
    markedLine = null;
  }
  selected?.node.classList.remove('active');
  selected?.node.setAttribute('aria-selected', 'false');
  selected = word;
  const detail = Boolean(word && mode === 'entry');
  const wasReading = !reading.hidden;
  if (wasReading && detail) readingTop = reading.scrollTop;
  reading.hidden = detail;
  entry.hidden = !detail;
  $('#card-title').hidden = detail;
  $('#back').hidden = !detail;
  if (!wasReading && !detail) reading.scrollTop = readingTop;
  gloss.hidden = true;
  let instruction = '点选英文单词，看它在译文中对应哪一处。';
  if (mode === 'near') instruction = '点选英文单词，在原词旁查看简释。';
  if (mode === 'entry') instruction = detail ? '点「返回翻译」或按 Esc，回到刚才读到的位置。' : '点选英文单词，在这张卡里查看词义和原句。';
  if (word) {
    setKeyboardWord(word.node);
    word.node.classList.add('active');
    word.node.setAttribute('aria-selected', 'true');
    if (detail) {
      showEntry(word);
    } else if (mode === 'align' && word.pair) {
      const [, part, occurrence = 0] = word.pair;
      const text = sentences[word.line].zh;
      const at = occurrenceOffset(text, part, occurrence);
      const mark = highlight(translatedLines[word.line], text, at, part.length);
      markedLine = word.line;
      if (reveal) revealMatch(mark);
    } else {
      showMeaning(gloss, word);
      gloss.hidden = false;
      positionGloss();
      if (mode === 'align') instruction = '这个词在译文里没有单独对应的表达，原词旁显示简释。';
    }
  }
  if (word && !detail) instruction += ' Esc 收起。';
  $('#hint').textContent = instruction;
  statusLine.textContent = word ? word.text + '，' + word.sense.join(' ') : '';
  footerState();
}
function revealMatch(mark) {
  const bounds = reading.getBoundingClientRect();
  const rect = mark.getBoundingClientRect();
  if (rect.bottom <= bounds.bottom && rect.top >= bounds.top) return;
  returnTop = reading.scrollTop;
  reading.scrollTop += rect.top - bounds.top - (bounds.height - rect.height) / 2;
}
function restoreReadingTop() {
  if (returnTop !== null) reading.scrollTop = returnTop;
  returnTop = null;
}
function setKeyboardWord(node) {
  keyboardWord?.classList.remove('keyboard-word');
  keyboardWord = node;
  node.classList.add('keyboard-word');
  original.setAttribute('aria-activedescendant', node.id);
}
function lookup(node) {
  returnTop = null;
  render(words[Number(node.dataset.index)], { reveal: true });
  if (!entry.hidden) $('#back').focus({ preventScroll: true });
}
function dismiss(restoreFocus) {
  render(null);
  restoreReadingTop();
  if (restoreFocus) original.focus({ preventScroll: true });
}

// Native paragraph selections stay available for copying. A complete single-word drag also looks up the word.
function selectedWord() {
  const selection = window.getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!original.contains(range.commonAncestorContainer)) return null;
  const text = selection.toString().trim();
  return words.find(word => word.text === text && range.intersectsNode(word.node.firstChild))?.node;
}
original.addEventListener('click', event => {
  const selection = window.getSelection();
  const node = selection.isCollapsed ? event.target.closest('.word') : selectedWord();
  if (!node) return;
  lookup(node);
});
original.addEventListener('keydown', event => {
  const node = keyboardWord;
  if (!node) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    lookup(node);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    const index = Number(node.dataset.index) + (event.key === 'ArrowLeft' ? -1 : 1);
    const next = words[index]?.node;
    if (next) {
      setKeyboardWord(next);
      next.scrollIntoView({ block: 'nearest' });
    }
  }
});
$('#back').addEventListener('click', () => dismiss(true));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && selected && !card.hidden) {
    event.preventDefault();
    window.getSelection().removeAllRanges();
    dismiss(true);
  }
});
card.addEventListener('click', event => {
  if (!selected || !entry.hidden || !window.getSelection().isCollapsed) return;
  if (!event.target.closest('.word, button, .gloss')) dismiss(false);
});
function switchMode(tab) {
  restoreReadingTop();
  mode = tab.dataset.mode;
  for (const item of tabs) {
    item.setAttribute('aria-selected', String(item === tab));
    item.tabIndex = item === tab ? 0 : -1;
  }
  $('#preview').setAttribute('aria-labelledby', tab.id);
  card.hidden = false;
  $('#reopen').hidden = true;
  $('#hint').hidden = false;
  render(selected);
}
for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => switchMode(tab));
  tab.addEventListener('keydown', event => {
    const destinations = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 };
    const next = tabs[destinations[event.key]];
    if (!next) return;
    event.preventDefault();
    next.focus();
    switchMode(next);
  });
}
$('#close').addEventListener('click', () => {
  dismiss(false);
  card.hidden = true;
  $('#hint').hidden = true;
  $('#reopen').hidden = false;
  $('#reopen').focus();
});
$('#reopen').addEventListener('click', () => {
  switchMode(tabs.find(tab => tab.dataset.mode === mode));
  original.focus({ preventScroll: true });
});
$('#save').addEventListener('click', () => {
  const key = saveKey();
  if (saved.has(key)) saved.delete(key);
  else saved.add(key);
  footerState();
});
$('#copy').addEventListener('click', async () => {
  const text = entry.hidden ? translation.textContent : selected.text + ' · ' + selected.sense.join(' ');
  try {
    await navigator.clipboard.writeText(text);
    drawIcon($('#copy i'), 'check');
    $('#copy').classList.add('done');
    statusLine.textContent = '已复制';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(footerState, 1200);
  } catch {
    $('#hint').textContent = '复制失败，可选中文字后按 Ctrl+C 复制。';
  }
});

render(words.find(word => word.key === 'method'));
