import { entryKeyOf, inheritedLanguage } from '../../../shared/languages';
import { buildMarkBuckets, scanMarkHits, type MarkBucket } from '../../../shared/marker';
import type { VocabIndexItem } from '../../../shared/vocab';
import './marks.css';

type Buckets = Map<string, MarkBucket>;
type IndexReply = { status: string; data?: { items: Omit<VocabIndexItem,'key'>[]; enabled: boolean; theme: string } };
const skip = 'head,script,style,noscript,template,code,pre,input,textarea,select,button,[hidden],[aria-hidden="true"],[contenteditable]:not([contenteditable="false"]),[role="textbox"],peak-distance-learning';
const limit = 4000;

// CSS highlights leave selection ranges, copy, links and the site's own DOM intact.
class PageMarks {
  private highlights = { saved: new Highlight(), known: new Highlight() };
  private ranges = new Map<Text, Range[]>();
  private names: {saved:string; known:string};
  private observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'childList') record.addedNodes.forEach(node => this.dirty.add(node));
      else this.dirty.add(record.target);
    }
    this.schedule();
  });
  private dirty = new Set<Node>();
  private timer = 0;
  private revision = 0;
  constructor(private buckets: Buckets, classic: boolean) {
    const prefix = classic ? 'peak-distance-classic-' : 'peak-distance-';
    this.names = { saved:prefix + 'saved', known:prefix + 'known' };
    CSS.highlights.set(this.names.saved, this.highlights.saved);
    CSS.highlights.set(this.names.known, this.highlights.known);
    this.observer.observe(document.documentElement, { subtree:true, childList:true, characterData:true,
      attributes:true, attributeFilter:['lang','hidden','aria-hidden','contenteditable'] });
    if (document.body) this.dirty.add(document.body);
    this.schedule();
  }
  private forget(node: Text) {
    for (const range of this.ranges.get(node) || []) {
      this.highlights.saved.delete(range);
      this.highlights.known.delete(range);
    }
    this.ranges.delete(node);
  }
  private paint(text: Text) {
    this.forget(text);
    const parent = text.parentElement, raw = text.data;
    if (!parent || !raw.trim() || raw.length > 20000 || parent.closest(skip)) return;
    const ranges = [];
    for (const hit of scanMarkHits(raw, this.buckets, inheritedLanguage(parent))) {
      if (this.highlights.saved.size + this.highlights.known.size >= limit) break;
      const range = document.createRange();
      range.setStart(text, hit.start);
      range.setEnd(text, hit.end);
      this.highlights[hit.key === 'known' ? 'known' : 'saved'].add(range);
      ranges.push(range);
    }
    if (ranges.length) this.ranges.set(text, ranges);
  }
  private schedule() {
    if (this.timer) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      for (const node of this.ranges.keys()) if (!node.isConnected) this.forget(node);
      const targets = this.dirty;
      this.dirty = new Set();
      const work: TreeWalker[] = [];
      for (const root of targets) {
        if (!root.isConnected) continue;
        let parent = root.parentNode;
        while (parent && !targets.has(parent)) parent = parent.parentNode;
        if (parent) continue;
        if (root instanceof Text) this.paint(root);
        else if (root instanceof Element) work.push(document.createTreeWalker(root, NodeFilter.SHOW_TEXT));
      }
      const revision = this.revision;
      const scan = () => {
        if (revision !== this.revision) return;
        let budget = 400;
        while (work.length && budget-- > 0) {
          const text = work[work.length - 1]!.nextNode() as Text | null;
          if (!text) work.pop();
          else if (text.isConnected) this.paint(text);
        }
        if (work.length) setTimeout(scan, 16);
      };
      scan();
    }, 60);
  }
  stop() {
    this.revision++;
    this.observer.disconnect();
    clearTimeout(this.timer);
    CSS.highlights.delete(this.names.saved);
    CSS.highlights.delete(this.names.known);
    this.ranges.clear();
  }
}

export class FirefoxMarks {
  private buckets: Buckets = new Map();
  private index = '';
  private revision = 0;
  private page?: PageMarks;
  private captions = new Map<HTMLElement, {text:string; language:string}>();
  private pruning = false;
  constructor(private options: {markPage:boolean}) {}

  async refresh() {
    const revision = ++this.revision;
    let reply: IndexReply | undefined;
    try {
      reply = await browser.runtime.sendMessage({ type:'pd-command', kind:'vocabIndex', item:{title:'', text:''} }) as IndexReply;
    } catch { /* A closed receiver or reloaded extension invalidates the previous index. */ }
    if (revision !== this.revision) return;
    const data = reply?.status === 'ok' && reply.data?.enabled ? reply.data : undefined;
    const next = data ? JSON.stringify([data.items, data.theme]) : '';
    if (next === this.index) return;
    this.index = next;
    this.buckets = buildMarkBuckets((data?.items || []).map(item =>
      ({ ...item, key: entryKeyOf(item.language ?? 'und', item.expression) })));
    this.page?.stop();
    this.page = this.options.markPage && this.buckets.size ? new PageMarks(this.buckets, data?.theme === 'classic') : undefined;
    for (const [host, cue] of this.captions) {
      if (host.isConnected) this.paintSubtitle(host, cue.text, cue.language);
      else this.captions.delete(host);
    }
  }

  subtitle(host: HTMLElement, text: string, language: string) {
    this.captions.set(host, {text, language});
    this.paintSubtitle(host, text, language);
    // The transcript builds each row while detached, then appends the completed batch.
    if (this.pruning) return;
    this.pruning = true;
    queueMicrotask(() => {
      this.pruning = false;
      for (const node of this.captions.keys()) if (!node.isConnected) this.captions.delete(node);
    });
  }
  private paintSubtitle(host: HTMLElement, text: string, language: string) {
    const hits = scanMarkHits(text, this.buckets, language);
    let offset = 0, index = 0;
    for (const node of host.childNodes) {
      const end = offset + (node.textContent?.length || 0);
      while (index < hits.length && hits[index]!.end <= offset) index++;
      if (node instanceof HTMLButtonElement && node.classList.contains('word')) {
        const hit = hits[index];
        if (hit && hit.start < end && hit.end > offset) {
          node.dataset.vocabStatus = hit.key;
          node.style.textDecoration = 'underline var(--accent)';
          node.style.backgroundColor = 'color-mix(in srgb,var(--accent) 12%,transparent)';
        } else {
          delete node.dataset.vocabStatus;
          node.style.removeProperty('text-decoration');
          node.style.removeProperty('background-color');
        }
      }
      offset = end;
    }
  }
}
