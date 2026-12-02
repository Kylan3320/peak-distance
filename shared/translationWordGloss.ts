import { message, setLocalizedAttribute, setText } from './i18n';
import { glossAudio } from './glossAudio';
import type { OnlineLookupResult } from './messages';
import type { SelectionSnapshot } from './panel';
import { shadowSelection } from './selection';
import { segmentWords, sentenceContaining } from './tokenize';
import { generalMeaning, shortPartOfSpeech, type LookupSnapshot } from './vocab';

export const translationGlossStyles = `
  #original [role=option]{cursor:pointer}
  #original [role=option]:hover{text-decoration:underline;text-underline-offset:3px}
  #original:focus{outline:0}
  #original:focus-visible .word-focus{outline:2px solid var(--pd-blue);outline-offset:1px}
  #original [aria-selected=true]{background:var(--pd-blue);color:white}
  #word-gloss{position:absolute;z-index:1;width:max-content;max-width:calc(100% - 16px);padding:6px 10px;border-radius:6px;background:var(--pd-surface);box-shadow:var(--pd-menu-shadow);font-size:14px;line-height:1.6;overflow-wrap:anywhere}
  #word-gloss:not([hidden]){display:flex;align-items:center;gap:6px}
  #word-gloss:has(iframe){padding:1px 2px 1px 10px}
  #word-gloss iframe{border:0;width:34px;height:34px;flex:none}
  #word-gloss span{min-width:0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  #word-gloss small{color:var(--pd-muted);font-size:12px}
  #word-gloss small:empty{display:none}
`;

export function attachTranslationGloss(root: ShadowRoot, snapshot: SelectionSnapshot,
  targetLanguage: () => string, send: <T>(msg: unknown) => Promise<T>) {
  const original = root.getElementById('original')!;
  const card = root.querySelector<HTMLElement>('.card')!;
  const main = root.querySelector('main')!;
  const gloss = document.createElement('div');
  gloss.id = 'word-gloss';
  gloss.hidden = true;
  const prefix = document.createElement('small');
  const meaning = document.createElement('span');
  meaning.setAttribute('role', 'status');
  gloss.append(prefix, meaning);
  card.append(gloss);
  let language = '';
  let cursor: HTMLElement | null = null;
  let active: HTMLElement | null = null;
  let pending = '';
  let failed = false;
  const audio = glossAudio(gloss, () => {
    original.focus({preventScroll:true});
    close();
  });

  function close() {
    audio.clear();
    if (pending) void send({type:'cancelOnline', requestId:pending});
    pending = '';
    active?.setAttribute('aria-selected', 'false');
    active = null;
    gloss.hidden = true;
  }
  function focusWord(word: HTMLElement) {
    cursor?.classList.remove('word-focus');
    cursor = word;
    word.classList.add('word-focus');
    original.setAttribute('aria-activedescendant', word.id);
  }
  function setLanguage(lang: string) {
    if (language === lang) return;
    close();
    language = lang;
    const fragment = document.createDocumentFragment();
    const segments = segmentWords(snapshot.text, lang);
    let end = 0;
    for (let i = 0; i < segments.length; i++) {
      const start = segments[i]!.start;
      fragment.append(snapshot.text.slice(end, start));
      end = segments[i]!.end;
      // Keep compounds such as "long-term" and "ML-KEM" intact.
      while (i + 1 < segments.length && /^[-‐‑]$/u.test(snapshot.text.slice(end, segments[i + 1]!.start))) {
        end = segments[++i]!.end;
      }
      const word = document.createElement('span');
      word.id = 'word-' + start;
      word.dataset.start = String(start);
      word.setAttribute('role', 'option');
      word.setAttribute('aria-selected', 'false');
      word.textContent = snapshot.text.slice(start, end);
      fragment.append(word);
    }
    fragment.append(snapshot.text.slice(end));
    original.replaceChildren(fragment);
    original.lang = lang;
    const first = original.firstElementChild as HTMLElement | null;
    if (first) {
      original.tabIndex = 0;
      original.setAttribute('role', 'listbox');
      original.setAttribute('aria-orientation', 'horizontal');
      setLocalizedAttribute(original, 'aria-label', message('原文查词，左右方向键选词，回车查看释义'));
      focusWord(first);
    }
  }
  function place() {
    if (!active) return;
    const word = active.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    const clip = main.getBoundingClientRect();
    gloss.hidden = word.bottom <= clip.top || word.top >= clip.bottom;
    if (gloss.hidden) return;
    const x = Math.max(8, Math.min(word.left - bounds.left, bounds.width - gloss.offsetWidth - 8));
    const above = word.top - bounds.top - gloss.offsetHeight - 4;
    gloss.style.left = x + 'px';
    gloss.style.top = (above >= 4 ? above : word.bottom - bounds.top + 4) + 'px';
  }
  async function lookup(word: HTMLElement) {
    if (active === word && !failed) return;
    close();
    active = word;
    failed = false;
    focusWord(word);
    word.setAttribute('aria-selected', 'true');
    setText(prefix, '');
    setText(meaning, message('正在查询…'));
    setLocalizedAttribute(gloss, 'title', '');
    place();
    const expression = word.textContent!;
    const start = Number(word.dataset.start);
    const sentence = sentenceContaining(snapshot.text, start, start + expression.length) ?? expression;
    const context = { expression, sentence, lang:language, title:snapshot.title };
    const source: LookupSnapshot = snapshot.position
      ? { ...context, source:'video', video:snapshot.position }
      : { ...context, source:'web', url:snapshot.url };
    const id = pending = crypto.randomUUID();
    const reply = await send<OnlineLookupResult>({type:'lookup', snapshot:source, intent:'active', targetLang:targetLanguage(), requestId:id});
    if (pending !== id) return;
    pending = '';
    if (reply?.ok) {
      const result = reply.result;
      if (result.kind === 'dictionary') {
        audio.show(result.entry.audioUrl, expression);
        setText(prefix, shortPartOfSpeech(result.entry.senses[0]?.partOfSpeech));
        setLocalizedAttribute(gloss, 'title', message(result.entry.source === 'cambridge' ? '剑桥英汉' : '有道'));
      } else {
        setText(prefix, message(result.kind === 'ai-definition' ? 'AI 释义' : '翻译'));
        if (result.kind === 'translation') setLocalizedAttribute(gloss, 'title', message(result.source === 'browser-native' ? '浏览器内置翻译' : '翻译 · Google'));
      }
      setText(meaning, generalMeaning(result)?.split('\n')[0] || message('未查到该表达'));
    } else {
      failed = true;
      setText(meaning, message(reply?.error === 'extension-context-invalidated' ? '扩展已更新，请刷新当前网页'
        : reply?.error === 'not-found' ? '未查到该表达' : '暂时无法查询'));
    }
    place();
  }
  original.addEventListener('click', event => {
    const selection = shadowSelection(root);
    let word = (event.target as Element).closest<HTMLElement>('[data-start]');
    if (selection) {
      // Chromium can place the range endpoints in the spaces adjacent to the word.
      const matches = Array.from(original.children).find(node => node.textContent === selection.text
        && selection.range.intersectsNode(node.firstChild!));
      word = matches instanceof HTMLElement ? matches : null;
    }
    if (word) void lookup(word);
    else close();
  });
  original.addEventListener('keydown', e => {
    if (!cursor || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'Tab' && !gloss.hidden && audio.focus()) {
      e.preventDefault();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      void lookup(cursor);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = e.key === 'ArrowLeft' ? cursor.previousElementSibling : cursor.nextElementSibling;
      if (next instanceof HTMLElement) {
        close();
        focusWord(next);
        next.scrollIntoView({block:'nearest'});
      }
    }
  });
  card.addEventListener('pointerdown', e => {
    if (!e.composedPath().includes(original) && !e.composedPath().includes(gloss)) close();
  });
  main.addEventListener('scroll', () => {
    place();
    if (active && gloss.hidden) close();
  }, {passive:true});
  return { setLanguage, place, close, isOpen: () => !!active };
}
