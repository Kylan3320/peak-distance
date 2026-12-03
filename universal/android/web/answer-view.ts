import type { ChatMessageRecord, ChatSourceRef } from '@/shared/chat';
import { uiIcon } from '@/shared/uiControls';
import { esc, icon } from './icons';
import './answer-view.css';

const linkPattern =
  /(?:\(\s*)?\[([^\]\n]+)\]\(((?:[^()\s]|\((?:[^()\s]|\([^()\s]*\))*\))+)\)|https?:\/\/(?:[^\s()<>\[\]，。！？、；]|\([^\s()]*\))+|\[(\d+)\]/gi;
export function webAddress(raw?: string) {
  if (!raw || /[\\\x00-\x20\x7f]/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url;
  } catch {
    /* Invalid destinations remain plain text. */
  }
}
function sourceName(s: ChatSourceRef) {
  return s.kind === 'web'
    ? webAddress(s.url)?.hostname.replace(/^www\./, '') || s.title
    : s.kind === 'file'
      ? [s.title, s.location].filter(Boolean).join(' · ')
      : s.title;
}

export function formatAnswer(message: ChatMessageRecord, renderText: (s: string) => string = esc) {
  const annotations = message.sources ?? [],
    sources: ChatSourceRef[] = [],
    html: string[] = [],
    plain: string[] = [];
  const indexes = new Map<string, number>();
  const references: ChatSourceRef[] = [];
  let plainLength = 0;
  function appendPlain(text: string) { plain.push(text); plainLength += text.length; }

  function indexOf(s: ChatSourceRef) {
    if (s.kind === 'web' && !webAddress(s.url)) return -1;
    const key =
      s.kind === 'web' ? 'web:' + webAddress(s.url)!.href : JSON.stringify([s.kind, s.id, s.location]);
    if (!indexes.has(key)) {
      indexes.set(key, sources.length);
      sources.push(s);
    }
    return indexes.get(key)!;
  }
  const positions = annotations
    .filter((s) => Number.isInteger(s.end) && s.end! >= 0 && s.end! <= message.text.length)
    .sort((a, b) => a.end! - b.end!);
  let offset = 0,
    next = 0;
  function citation(s: ChatSourceRef, label = sourceName(s), named = false, decoration = true) {
    const i = indexOf(s);
    if (i < 0) return renderText(label);
    return (
      '<button type="button" class="' +
      (named ? 'pd-answer-link' : 'pd-inline-source') +
      (decoration ? '" data-excerpt-decoration' : '"') + ' data-source-index="' +
      i +
      '" data-mid="' +
      esc(message.id) +
      '" aria-label="查看来源 ' +
      esc(s.title) +
      '">' +
      esc(label) +
      (named ? icon('external') : '') +
      '</button>'
    );
  }
  function textUntil(end: number, following?: ChatSourceRef) {
    while (next < positions.length && positions[next]!.end! <= end) {
      const s = positions[next++]!,
        at = s.end!;
      if (at < offset) continue;
      html.push(renderText(message.text.slice(offset, at)));
      appendPlain(message.text.slice(offset, at));
      references.push({...s, end:plainLength});
      if (!following || message.text.slice(at,end).trim() || indexOf(s) !== indexOf(following))
        html.push(citation(s));
      offset = at;
    }
    html.push(renderText(message.text.slice(offset, end)));
    appendPlain(message.text.slice(offset, end));
    offset = end;
  }
  for (const match of message.text.matchAll(linkPattern)) {
    if (match.index! < offset) continue;
    const [token, label, href, number] = match;
    const annotated = number ? annotations[Number(number) - 1] : undefined;
    const raw = href || (!number ? token.replace(/[.,;:!?]+$/, '') : undefined);
    const url = webAddress(annotated?.url || raw);
    let ref = annotated;
    if (url && !ref)
      ref = annotations.find((s) => s.kind === 'web' && webAddress(s.url)?.href === url.href) || {
        kind: 'web',
        id: url.href,
        url: url.href,
        title: label || url.hostname,
      };
    if (!ref || (ref.kind === 'web' && !url)) {
      if (label) {
        textUntil(match.index!);
        html.push(renderText(label));
        appendPlain(label);
        offset = match.index! + token.length;
      }
      continue;
    }
    const start = match.index!;
    textUntil(start, ref);
    offset = start + (href || number ? token.length : raw!.length);
    if (token.startsWith('(') && message.text[offset] === ')') offset++;
    const named =
      !!label &&
      label !== url?.hostname &&
      !annotations.some((s) => s.kind === 'web' && webAddress(s.url)?.href === url?.href);
    const display = named ? label! : sourceName(ref);
    html.push(citation(ref, display, named, false));
    appendPlain(display);
    references.push({...ref, end:plainLength});
    const adjacent = message.text.slice(offset).match(/^\s*\[(\d+)\]/);
    if (
      adjacent &&
      annotations[+adjacent[1]! - 1] &&
      indexOf(annotations[+adjacent[1]! - 1]!) === indexOf(ref)
    )
      offset += adjacent[0].length;
    while (next < positions.length && positions[next]!.end! <= offset) {
      const inside = positions[next++]!;
      if (indexOf(inside) !== indexOf(ref)) {
        html.push(citation(inside));
        references.push({...inside, end:plainLength});
      }
    }
  }
  textUntil(message.text.length);
  for (const s of annotations) indexOf(s);
  const urls = sources.filter((s) => s.kind === 'web').map((s) => s.url!);
  return {
    html: html.join(''),
    plain: plain.join(''),
    sources,
    references,
    copyText: [plain.join(''), ...urls].join('\n'),
  };
}

export interface AnswerRange { start: number; end: number }

export function selectedAnswerRange(body: HTMLElement): AnswerRange | undefined {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!body.contains(range.commonAncestorContainer)) throw Error('请在这条回答内选择要收藏的文字');
  function textOf(part: Range) {
    const copy = part.cloneContents();
    copy.querySelectorAll('[data-excerpt-decoration]').forEach(node => node.remove());
    return copy.textContent || '';
  }
  function offset(node: Node, at: number) {
    const prefix = document.createRange();
    prefix.selectNodeContents(body);
    prefix.setEnd(node, at);
    return textOf(prefix).length;
  }
  const start = offset(range.startContainer, range.startOffset);
  const end = offset(range.endContainer, range.endOffset);
  if (end <= start) throw Error('请选择回答中的正文');
  return {start,end};
}

export function createSourceSheet(
  open: (s: ChatSourceRef) => Promise<void>,
  report: (message: string) => void,
) {
  const sheet = document.createElement('dialog');
  sheet.className = 'pdc-dialog pd-answer-sources';
  sheet.setAttribute('aria-label', '来源');
  sheet.innerHTML =
    '<header><h2>来源</h2><button type="button" aria-label="关闭来源" autofocus>' +
    icon('close') +
    '</button></header><ul></ul>';
  document.body.append(sheet);
  let opener: HTMLElement | null = null,
    startY: number | undefined;
  const close = () => {
    if (sheet.open) sheet.close();
  };
  sheet.querySelector('button')!.onclick = close;
  sheet.addEventListener('close', () => {
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  });
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) close();
  });
  const header = sheet.querySelector('header')!;
  header.onpointerdown = (e) => {
    if (e.isPrimary && !(e.target as Element).closest('button')) {
      startY = e.clientY;
      header.setPointerCapture(e.pointerId);
    }
  };
  header.onpointerup = (e) => {
    if (startY !== undefined && e.clientY - startY > 50) close();
    startY = undefined;
  };
  header.onpointercancel = () => {
    startY = undefined;
  };
  return {
    show(sources: ChatSourceRef[], button: HTMLElement) {
      const list = sheet.querySelector('ul')!;
      list.replaceChildren();
      for (const s of sources) {
        const row = document.createElement('li'),
          link = document.createElement('button');
        const type = { web: '网页', chat: '历史对话', library: '学习库', file: '文件' }[s.kind];
        link.type = 'button';
        link.innerHTML =
          '<i>' +
          uiIcon(s.kind === 'web' ? 'globe' : s.kind === 'library' ? 'library' : 'article') +
          '</i><span><small>' +
          esc(
            s.kind === 'web'
              ? sourceName(s)
              : [type, s.kind === 'file' && s.location].filter(Boolean).join(' · '),
          ) +
          '</small><strong>' +
          esc(s.title) +
          '</strong></span>' +
          icon('external');
        link.onclick = () => {
          close();
          void open(s).catch((e) => report(e instanceof Error ? e.message : String(e)));
        };
        row.append(link);
        list.append(row);
      }
      opener = button;
      sheet.showModal();
    },
    back() {
      if (!sheet.open) return false;
      close();
      return true;
    },
  };
}

export function isKeyError(reason = '', classified?: boolean) {
  if (classified !== undefined) return classified;
  if (/\b403\b/.test(reason) && !/invalid[_ -]?(?:api[_ -]?)?key|incorrect api key/i.test(reason))
    return false;
  return /(?:invalid[_ -]?(?:api[_ -]?)?key|incorrect api key|unauthenticated|unauthorized|\b401\b|密钥.{0,8}(?:错误|无效|未通过)|请先配置.{0,40}API Key)/i.test(
    reason,
  );
}

export async function copyAnswer(text: string, button: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    field.value = text;
    (button.closest('dialog') || document.body).append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    button.focus({ preventScroll: true });
    if (!copied) {
      const body = button.closest('article')?.querySelector('p');
      if (body) {
        const range = document.createRange();
        range.selectNodeContents(body);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
      }
    }
    return copied;
  }
}
