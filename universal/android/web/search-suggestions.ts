import { isSearchSuggestions } from '@/shared/chat';

const svg = 'http://www.w3.org/2000/svg';
const html = 'http://www.w3.org/1999/xhtml';
const textElements = new Set(['div', 'span', 'p', 'a', 'strong', 'b', 'small', 'br']);
const svgElements = new Set(['svg', 'g', 'path', 'circle', 'rect', 'ellipse', 'polygon', 'polyline',
  'line', 'defs', 'clipPath', 'linearGradient', 'radialGradient', 'stop', 'title', 'desc']);
const geometry = new Set(['viewBox', 'width', 'height', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry',
  'x1', 'x2', 'y1', 'y2', 'd', 'points', 'transform', 'fill-rule', 'clip-rule', 'stroke-width',
  'stroke-linecap', 'stroke-linejoin', 'fill-opacity', 'stroke-opacity', 'opacity', 'offset',
  'gradientUnits', 'gradientTransform', 'preserveAspectRatio']);

// Accept layout and paint, including Google's dark-mode and scrolling-chip styles.
// CSSOM parses values first. External resources, custom properties and document-level
// selectors never enter the live sheet, including via nested rules or escaped spellings.
const property = /^(?:align-[\w-]+|justify-[\w-]+|align-self|display|position|overflow(?:-[xy])?|scrollbar-width|white-space|word-break|text-[\w-]+|vertical-align|line-height|letter-spacing|font(?:-family|-size|-style|-weight)?|color|color-scheme|background(?:-color|-image|-position|-size|-repeat)?|border(?:-[\w-]+)?|box-sizing|box-shadow|flex(?:-[\w-]+)?|gap|row-gap|column-gap|padding(?:-[\w-]+)?|margin(?:-[\w-]+)?|(?:min-|max-)?(?:width|height)|top|right|bottom|left|inset|opacity|visibility|user-select|cursor|transform|direction|pointer-events|(?:-webkit-)?tap-highlight-color|-webkit-user-select|-ms-overflow-style|fill|stroke)$/;
const functions = new Set(['rgb','rgba','hsl','hsla','hwb','lab','lch','oklab','oklch','color','color-mix',
  'linear-gradient','radial-gradient','calc','min','max','clamp','translate','translateX','translateY','scale','rotate']);
function copyStyle(from: CSSStyleDeclaration, to: CSSStyleDeclaration) {
  for (const key of Array.from(from)) {
    if (!property.test(key)) continue;
    const val = from.getPropertyValue(key);
    if (/[\\@{};]/.test(val) || /\/\*/.test(val)) continue;
    if ([...val.matchAll(/([-\w]+)\s*\(/g)].some(match => !functions.has(match[1]!))) continue;
    to.setProperty(key, val, from.getPropertyPriority(key));
  }
}

function copyRules(rules: CSSRuleList, to: CSSStyleSheet | CSSMediaRule) {
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSMediaRule) {
      if (!/^\(prefers-color-scheme:\s*(dark|light)\)$/i.test(rule.conditionText)) continue;
      const idx = to.insertRule('@media ' + rule.conditionText + '{}', to.cssRules.length);
      copyRules(rule.cssRules, to.cssRules[idx] as CSSMediaRule);
    } else if (rule instanceof CSSStyleRule) {
      const selector = rule.selectorText;
      if (!/^[a-z\d\s#.*:,>+~()_-]+$/i.test(selector) || /:host|::slotted|::part|::view-transition/i.test(selector)) continue;
      const idx = to.insertRule(selector + '{}', to.cssRules.length);
      copyStyle(rule.style, (to.cssRules[idx] as CSSStyleRule).style);
    }
  }
}

function searchUrl(raw: string | null) {
  if (!raw) return;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    const google = /^(?:www\.)?google\.(?:com|[a-z]{2}|(?:co|com)\.[a-z]{2})$/.test(url.hostname);
    if ((google && url.pathname === '/search') ||
        (url.hostname === 'vertexaisearch.cloud.google.com' && url.pathname.startsWith('/grounding-api-redirect/'))) return url.href;
  } catch { /* A damaged backup can contain a non-URL. */ }
}

/** Rebuild the static presentation inside this answer. No provider markup is adopted into the app. */
export function mountSearchSuggestions(host: HTMLElement, markup: string, openLink: (url: string) => void) {
  if (!isSearchSuggestions(markup)) return;
  const inert = document.implementation.createHTMLDocument().createElement('template');
  inert.innerHTML = markup;
  const style = new CSSStyleSheet();
  const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
  const content = document.createDocumentFragment();
  let links = 0;
  function copy(node: Node, parent: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.appendChild(document.createTextNode(node.textContent || ''));
      return;
    }
    if (!(node instanceof Element)) return;
    const tag = node.localName;
    if (node.namespaceURI === html && tag === 'style') {
      const parsed = new CSSStyleSheet();
      parsed.replaceSync(node.textContent || '');
      copyRules(parsed.cssRules, style);
      return;
    }
    const isSvg = node.namespaceURI === svg;
    if (isSvg ? !svgElements.has(tag) : node.namespaceURI !== html || !textElements.has(tag)) return;
    const next = isSvg ? document.createElementNS(svg, tag) : document.createElement(tag);
    if (tag === 'a') {
      const target = searchUrl(node.getAttribute('href'));
      if (!target) return;
      next.setAttribute('href', target);
      next.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        openLink(target);
      });
      links++;
    }
    for (const attr of Array.from(node.attributes)) {
      const key = attr.name, value = attr.value;
      if (['class', 'id', 'title', 'aria-label', 'aria-hidden', 'dir', 'lang', 'role'].includes(key)) next.setAttribute(key, value);
      else if (isSvg && geometry.has(key) && /^[\da-z\s.,%()+-]+$/i.test(value)) next.setAttribute(key, value);
      else if (isSvg && ['fill','stroke','stop-color','clip-path'].includes(key) &&
        (/^[\da-z#.,%()\s-]+$/i.test(value) && !/url/i.test(value) || /^url\(#[\w-]+\)$/.test(value)))
        next.setAttribute(key, value);
    }
    if (node.hasAttribute('style'))
      copyStyle((node as HTMLElement | SVGElement).style, (next as HTMLElement | SVGElement).style);
    parent.appendChild(next);
    for (const child of Array.from(node.childNodes)) copy(child, next);
  }
  for (const child of Array.from(inert.content.childNodes)) copy(child, content);
  host.style.cssText = 'display:block;width:100%;max-width:100%;max-height:16rem;overflow:auto;contain:layout inline-size paint;isolation:isolate';
  if (!links) {
    shadow.textContent = 'Google 搜索建议暂时无法显示';
    shadow.adoptedStyleSheets = [];
    return;
  }
  shadow.replaceChildren(content);
  shadow.adoptedStyleSheets = [style];
}
