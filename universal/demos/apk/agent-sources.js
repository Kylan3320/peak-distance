import { esc } from '../../android/web/icons';
import { glyph } from './agent-controls';

const linkPattern = /(?:\(\s*)?\[([^\]\n]+)\]\(((?:[^()\s]|\((?:[^()\s]|\([^()\s]*\))*\))+)\)|https?:\/\/(?:[^\s()<>\[\]，。！？、；]|\([^\s()]*\))+|\[(\d+)\]/gi;

function source(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password)
      return { url: url.href, domain: url.hostname.replace(/^www\./, '') };
  } catch { /* Non-web destinations render as text. */ }
}

export function richAnswer(text, annotations = []) {
  const used = new Map();
  let html = '', plain = '', end = 0;
  for (const match of text.matchAll(linkPattern)) {
    if (match.index < end) continue;
    const gap = text.slice(end, match.index);
    html += esc(gap);
    plain += gap;
    let [token, label, href, number] = match;
    end = match.index + token.length;
    if (token.startsWith('(')) {
      if (text[end] === ')') end++;
      else { html += '('; plain += '('; }
    }
    if (!label && !number) {
      href = token.replace(/[.,;:!?]+$/, '');
      end -= token.length - href.length;
    }
    const item = source(number ? annotations[Number(number) - 1]?.url : href);
    if (!item) {
      html += esc(label || token);
      plain += label || token;
      continue;
    }
    const info = annotations.find((a) => source(a?.url)?.url === item.url);
    const citation = info || number || !label || label === item.domain || label === new URL(item.url).hostname;
    const name = citation ? item.domain : label;
    html += '<a class="' + (citation ? 'agent-cite' : 'agent-link') + '" href="' + esc(item.url) +
      '" target="_blank" rel="noopener noreferrer">' + esc(name) + (citation ? '' : glyph('external')) + '</a>';
    plain += name;
    if (citation) {
      used.set(item.url, { ...item, title: info?.title || label || item.domain });
      const adjacent = text.slice(end).match(/^\s*\[(\d+)\]/);
      if (adjacent && (!annotations[+adjacent[1] - 1] || source(annotations[+adjacent[1] - 1]?.url)?.url === item.url))
        end += adjacent[0].length;
    }
  }
  html += esc(text.slice(end));
  plain += text.slice(end);
  const sources = used.size ? '<details class="agent-sources"><summary>' + glyph('globe') +
    '来源' + glyph('chevron') + '</summary><ul>' + Array.from(used.values(), (s) =>
      '<li><a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer"><span><strong>' +
      esc(s.title) + '</strong><small>' + esc(s.domain) + '</small></span>' + glyph('external') + '</a></li>'
    ).join('') + '</ul></details>' : '';
  const links = [...used.keys()];
  return { html, sources, plain, copyText: [plain, ...links].join('\n') };
}
