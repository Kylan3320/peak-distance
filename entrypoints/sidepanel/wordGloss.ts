import { message, setText, setLocalizedAttribute } from '@/shared/i18n';
import { isDictionaryAudioUrl } from '@/shared/dictionaryAudio';
import { sendPanelRequest } from '@/shared/runtime';
import { shadowSelection } from '@/shared/selection';
import { detectTextLanguage, segmentWords, sentenceContaining } from '@/shared/tokenize';
import { generalMeaning, shortPartOfSpeech } from '@/shared/vocab';
import type { OnlineLookupResult } from '@/shared/messages';

export function appendGlossText(parent: HTMLElement, text: string, lang = 'und') {
  const fragment = document.createDocumentFragment();
  let end = 0;
  for (const part of segmentWords(text, lang)) {
    fragment.append(text.slice(end, part.start));
    const word = document.createElement('span');
    word.className = 'panel-word';
    word.textContent = part.text;
    fragment.append(word);
    end = part.end;
  }
  fragment.append(text.slice(end));
  parent.append(fragment);
  parent.dataset.glossLang = lang;
  parent.tabIndex = 0;
}

export function bindPanelGloss(onOpen: (word: HTMLElement) => (() => void) | undefined) {
  const tip = document.createElement('div');
  tip.id = 'panel-word-gloss';
  tip.hidden = true;
  const pos = document.createElement('small'), meaning = document.createElement('span');
  meaning.setAttribute('role','status');
  tip.append(pos, meaning);
  document.body.append(tip);
  let active: HTMLElement | null = null, cursor: HTMLElement | null = null, pending = '';
  let frame: HTMLIFrameElement | undefined;
  let release: (() => void) | undefined;
  const observer = new MutationObserver(() => { if (active && (document.body.inert || !active.isConnected || !active.getClientRects().length)) close(); });
  function close() {
    observer.disconnect();
    release?.(); release=undefined;
    if (pending) void sendPanelRequest({type:'cancelOnline',requestId:pending});
    pending = '';
    frame?.remove(); frame = undefined;
    active?.classList.remove('panel-word-active');
    active?.removeAttribute('aria-describedby');
    active = null; tip.hidden = true;
  }
  function place() {
    if (!active?.getClientRects().length) { close(); return; }
    const r = active.getBoundingClientRect();
    tip.style.left = Math.max(4, Math.min(r.left, innerWidth-tip.offsetWidth-4))+'px';
    tip.style.top = (r.top >= tip.offsetHeight+8 ? r.top-tip.offsetHeight-4 : Math.max(4,Math.min(innerHeight-tip.offsetHeight-4,r.bottom+4)))+'px';
  }
  function setCursor(word: HTMLElement) {
    cursor?.classList.remove('panel-word-cursor');
    cursor=word;word.classList.add('panel-word-cursor');
  }
  async function open(word: HTMLElement) {
    close(); setCursor(word); active=word;word.classList.add('panel-word-active');
    word.setAttribute('aria-describedby',tip.id);
    release=onOpen(word);
    const root = word.getRootNode();
    const block = word.closest<HTMLElement>('[data-gloss-lang]')!;
    const expression = word.textContent!;
    const offset = document.createRange();
    offset.selectNodeContents(block); offset.setEndBefore(word);
    const start = offset.toString().length;
    const sentence = sentenceContaining(block.textContent ?? '', start, start+expression.length) ?? expression;
    const lang = block.dataset.glossLang;
    const id = pending = crypto.randomUUID();
    setText(pos,'');setText(meaning,message('正在查询…')); setLocalizedAttribute(tip,'title','');
    tip.hidden=false; place();
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','inert']});
    if(root instanceof ShadowRoot) observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
    let sourceLang = lang && lang !== 'und' ? lang : detectTextLanguage(expression) ?? 'und';
    if ((!lang || lang==='und') && sourceLang==='en') {
      const detected = await browser.i18n.detectLanguage(/[\u3400-\u9fff]/u.test(sentence) ? expression : sentence).catch(()=>null);
      if(pending!==id)return;
      if(detected?.isReliable && detected.languages[0])sourceLang=detected.languages[0].language;
    }
    const reply = await sendPanelRequest<OnlineLookupResult>({type:'lookup',snapshot:{source:'panel',expression,sentence,lang:sourceLang},intent:'active',requestId:id});
    if(pending!==id)return;
    pending='';
    if(reply?.ok) {
      const result=reply.result;
      if(result.kind==='dictionary') {
        setText(pos, shortPartOfSpeech(result.entry.senses[0]?.partOfSpeech));
        setLocalizedAttribute(tip,'title',message(result.entry.source==='cambridge'?'剑桥英汉':'有道'));
        if(isDictionaryAudioUrl(result.entry.audioUrl)) {
          frame=document.createElement('iframe');
          frame.src=browser.runtime.getURL('/dictionary-audio.html')+'?src='+encodeURIComponent(result.entry.audioUrl);
          setLocalizedAttribute(frame,'title',message('播放 {word} 的发音',{word:expression}));
          tip.append(frame);
        }
      } else {
        setText(pos,message(result.kind==='translation'?'翻译':'AI 释义'));
        if(result.kind==='translation') setLocalizedAttribute(tip,'title',message(result.source==='browser-native'?'浏览器内置翻译':'翻译 · Google'));
      }
      setText(meaning,generalMeaning(result)?.split('\n')[0] || message('未查到该表达'));
    } else setText(meaning,message(reply?.error==='extension-context-invalidated'?'扩展已更新，请刷新当前网页':reply?.error==='not-found'?'未查到该表达':'暂时无法查询'));
    place();
  }
  function blockOf(e: Event) {
    return e.composedPath().find(n=>n instanceof HTMLElement && n.hasAttribute('data-gloss-lang')) as HTMLElement | undefined;
  }
  document.addEventListener('pointerdown',e=>{if(!e.composedPath().includes(tip))close();},true);
  document.addEventListener('click',e=>{
    const block=blockOf(e);
    if(!block || e.composedPath().some(n=>n instanceof Element && n.matches('button,a,input,textarea')))return;
    const root=block.getRootNode();
    const sel=getSelection();
    const range=root instanceof ShadowRoot ? shadowSelection(root)?.range : sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
    let word=(e.composedPath()[0] as Element)?.closest<HTMLElement>('.panel-word,.w');
    if(range) {
      const text=range.toString().trim();
      word=Array.from(block.querySelectorAll<HTMLElement>('.panel-word,.w')).find(n=>n.textContent===text && range.intersectsNode(n.firstChild!)) ?? null;
    }
    if(word) void open(word);
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && active){e.preventDefault();e.stopImmediatePropagation();close();return;}
    const block=blockOf(e);
    if(!block || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.composedPath()[0]!==block)return;
    const words=Array.from(block.querySelectorAll<HTMLElement>('.panel-word,.w'));
    const index=cursor?words.indexOf(cursor):-1;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight') {
      const next=words[Math.min(words.length-1,Math.max(0,index+(e.key==='ArrowLeft'?-1:1)))];
      if(next){e.preventDefault();close();setCursor(next);next.scrollIntoView({block:'nearest'});}
    } else if(e.key==='Enter' || e.key===' ') {
      const word=words[Math.max(0,index)];if(word){e.preventDefault();void open(word);}
    } else if(e.key==='Tab' && active && frame){e.preventDefault();frame.focus();}
  },true);
  window.addEventListener('message',e=>{if(frame && e.source===frame.contentWindow && e.data?.type==='pd-audio-close'){active?.closest<HTMLElement>('[data-gloss-lang]')?.focus({preventScroll:true});close();}});
  document.addEventListener('scroll',close,true);
  window.addEventListener('resize',close);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)close();});
  return close;
}
