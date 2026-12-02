import { isDictionaryAudioUrl } from '../../../shared/dictionaryAudio';
import { shortPartOfSpeech } from '../../../shared/vocab';
import { action, el, pressed } from './ui';
import { command, type Item, type ReplyData } from './context';

export class LearningCard {
  readonly sheet = el('section', 'sheet');
  private owner?: Item;
  private audio?: HTMLAudioElement;
  private say?: SpeechSynthesisUtterance;
  private refreshState?: () => void;
  private conversationId?: string;
  private draft = '';
  private messages: { question: string; answer: string; id?: string; item: Item; chat?: string }[] = [];
  private pendingAsk = false;
  private session = 0;
  private broadcast = '';
  private redrawChat?: () => void;
  constructor(private app: HTMLElement, private onOpen: () => void, private onClose: (resume: boolean) => void,
      private onTranslation: (item: Item) => void) {
    this.sheet.hidden = true;
    this.sheet.setAttribute('role', 'dialog');
    app.append(this.sheet);
  }
  get open() { return !!this.owner; }
  refresh() { this.refreshState?.(); }
  close(resume = true) {
    if (!this.owner) return;
    this.owner = undefined;
    this.refreshState = undefined;
    this.redrawChat = undefined;
    this.sheet.replaceChildren();
    this.sheet.hidden = true;
    this.stopSound();
    this.onClose(resume);
  }
  reset() {
    this.close(false);
    this.conversationId = undefined;
    this.draft = '';
    this.messages = [];
    this.pendingAsk = false;
    this.broadcast = '';
    this.session++;
  }
  private stopSound() {
    this.audio?.pause();
    this.audio = undefined;
    if (this.say) window.speechSynthesis?.cancel();
    this.say = undefined;
  }
  private head(item: Item, name: string) {
    if (!this.owner) this.onOpen();
    this.stopSound();
    this.owner = item;
    this.refreshState = undefined;
    this.redrawChat = undefined;
    this.sheet.replaceChildren();
    this.sheet.hidden = false;
    this.sheet.setAttribute('aria-label', name);
    const header = el('header', 'heading');
    const close = action('close', '关闭', () => this.close());
    header.append(el('h2', '', name), close);
    this.sheet.append(header);
    return { header, close };
  }
  private bookmark(item: Item, word: boolean, notice: HTMLElement, toolbar: HTMLElement) {
    let version = 0, pending = false, saved = false, exists = false;
    const paint = () => {
      pressed(glyph,word ? exists : saved);
      const label = word ? (exists ? '已收藏词条' : '收藏这个词和原句') : (saved ? '已收藏选区' : '收藏选区');
      glyph.title = label;
      glyph.setAttribute('aria-label',label);
      append.hidden = !word || !exists || saved;
    };
    const save = async () => {
      if (pending || saved) return;
      pending = true;
      version++;
      append.disabled = glyph.disabled = true;
      const result = await command(word ? 'saveWord' : 'saveSentence', item);
      pending = false;
      if (this.owner !== item) return;
      append.disabled = glyph.disabled = false;
      saved = result.status === 'saved';
      if (saved) exists = true;
      paint();
      notice.textContent = saved ? '已收藏' : result.status === 'pending' ? '待同步' : result.message || '收藏失败，请重试';
    };
    const glyph = action('save', word ? '收藏这个词和原句' : '收藏选区', () => {
      if (word && exists) {
        const details = this.sheet.querySelector('details');
        if (details) details.open = true;
        notice.textContent = saved ? '词条和这条原句均已收藏' : '词条已收藏，可补存这条原句';
      } else void save();
    }, 'mark');
    const append = el('button','','保存这条原句');
    append.type = 'button';
    append.hidden = true;
    append.onclick = e => { if (e.isTrusted) void save(); };
    toolbar.append(append);
    this.refreshState = async () => {
      const n = ++version;
      const result = await command('state', item);
      if (this.owner !== item || n !== version || pending) return;
      if (result.status === 'pending') { notice.textContent = '待同步'; return; }
      const data = result.data;
      if (!data || result.status === 'error') return;
      this.app.classList.toggle('classic', data.theme === 'classic');
      saved = !!(word ? data.context : data.sentence);
      exists = !!data.word || saved;
      paint();
      notice.textContent = [data.status === 'known' && word ? '已掌握' : saved ? '已收藏' : '', data.note].filter(Boolean).join(' · ');
    };
    this.refresh();
    return glyph;
  }
  inspect(item: Item, translate = false) {
    if (this.owner?.word && item.word && this.owner.word === item.word && this.owner.text === item.text &&
        this.owner.url === item.url && this.owner.from === item.from && !this.redrawChat) { this.close(); return; }
    const {header, close} = this.head(item, item.word || '选区');
    const notice = el('p', 'notice');
    notice.setAttribute('role', 'status');
    const meaning = el('p', 'meaning', item.definition || item.translation || '');
    const meta = el('small', 'muted');
    const details = el('details'), senses = el('div');
    details.append(el('summary', '', '原句与详情'), el('blockquote', '', item.text), senses);
    const toolbar = el('div', 'tools');
    let hit: ReplyData | undefined;
    if (item.word) {
      header.insertBefore(action('volume', '播放词语发音', () => {
        this.stopSound();
        if (isDictionaryAudioUrl(hit?.audioUrl)) {
          this.audio = new Audio(hit.audioUrl);
          void this.audio.play().catch(() => { notice.textContent = '发音播放失败'; });
        } else if (window.speechSynthesis && typeof SpeechSynthesisUtterance === 'function') {
          this.say = new SpeechSynthesisUtterance(item.word);
          this.say.lang = item.trackLang || item.lang || '';
          this.say.onerror = () => { if (this.owner === item) notice.textContent = '此语言的设备朗读不可用'; };
          window.speechSynthesis.speak(this.say);
        } else notice.textContent = '此语言暂无可用发音';
      }), close);
    }
    header.insertBefore(this.bookmark(item, !!item.word, notice, toolbar), close);
    const lookup = async () => {
      retry.disabled = true;
      meaning.textContent = item.word ? '正在查词…' : '正在翻译…';
      const reply = await command('lookup', item);
      if (this.owner !== item || !meaning.isConnected) return;
      hit = reply.data;
      retry.disabled = false;
      const value = item.word ? hit?.definition : hit?.translation;
      if (typeof value !== 'string' || !value) {
        meaning.textContent = reply.message || '暂未取得结果，可重试';
        retry.hidden = false;
        return;
      }
      meaning.textContent = value;
      meta.textContent = [hit?.phonetic, hit?.source].filter(Boolean).join(' · ');
      if (item.word) { item.definition = value; item.result = hit?.result; }
      else { item.translation = value; item.translationSource = hit?.source; this.onTranslation(item); }
      const result = hit?.result;
      if (result?.kind === 'dictionary') {
        senses.replaceChildren(...result.entry.senses.map(s => {
          const group = el('div');
          group.append(el('p', '', [shortPartOfSpeech(s.partOfSpeech), s.definition].filter(Boolean).join(' ')));
          if (s.example) group.append(el('p', 'muted', s.example));
          if (s.exampleTranslation) group.append(el('small', '', s.exampleTranslation));
          return group;
        }));
      }
      retry.hidden = true;
    };
    const retry = action(item.word ? 'search' : 'translate', item.word ? '重新查词' : '翻译选区', lookup);
    toolbar.append(retry, action('chat', '结合原文提问', () => this.ask(item)));
    if (!item.word) this.sheet.append(el('blockquote', '', item.text));
    this.sheet.append(meaning, meta, toolbar, notice);
    if (item.word) this.sheet.append(details);
    if (item.word || (translate && !item.translation)) void lookup();
    close.focus({preventScroll:true});
  }
  ask(item: Item) {
    this.head(item, '问答');
    const excerpt = el('details');
    excerpt.append(el('summary', '', item.word || item.text.slice(0, 72)), el('blockquote', '', item.text), el('small', '', item.title));
    const log = el('div', 'chat-log');
    const field = el('textarea');
    field.rows = 1;
    field.placeholder = '结合原文提问';
    field.setAttribute('aria-label', '问题');
    field.value = this.draft;
    field.oninput = () => { this.draft = field.value; };
    const note = el('p', 'notice', this.broadcast);
    note.setAttribute('role', 'status');
    const submit = action('send', '发送问题', async () => {
      const question = field.value.trim();
      if (!question || this.pendingAsk) return;
      const session = this.session;
      this.pendingAsk = true;
      submit.disabled = true;
      this.broadcast = '正在等待回答…';
      note.textContent = this.broadcast;
      const r = await command('ask', { ...item, question, conversationId: this.conversationId });
      if (session !== this.session) return;
      this.pendingAsk = false;
      if (r.data?.conversationId) this.conversationId = r.data.conversationId;
      if (r.data?.answer) {
        this.messages.push({question, answer:r.data.answer, id:r.data.messageId, item:{...item}, chat:this.conversationId});
        if (this.draft.trim() === question) this.draft = '';
        this.broadcast = '';
      } else this.broadcast = r.message || (r.data?.draft ? '问题草稿已保存在手机，配置 AI 后可发送' : '未收到回答，请重试');
      this.redrawChat?.();
    });
    this.redrawChat = () => {
      submit.disabled = this.pendingAsk;
      field.value = this.draft;
      note.textContent = this.broadcast;
      log.replaceChildren();
      for (const turn of this.messages) {
        log.append(el('p', 'question', turn.question), el('p', 'answer', turn.answer));
        if (!turn.id || !turn.chat) continue;
        const bookmark = action('save', '保存这条回答为知识点', async () => {
          bookmark.disabled = true;
          const response = await command('savePoint', {...turn.item, conversationId:turn.chat, messageId:turn.id});
          bookmark.disabled = response.status === 'saved';
          pressed(bookmark, response.status === 'saved');
          note.textContent = response.status === 'saved' ? '已保存知识点' : response.status === 'pending' ? '知识点待同步' : response.message || '保存失败';
        }, 'mark');
        log.append(bookmark);
      }
      log.scrollTop = log.scrollHeight;
    };
    const compose = el('div', 'compose');
    compose.append(field, submit);
    this.sheet.append(excerpt, log, compose, note);
    this.redrawChat();
    field.focus({preventScroll:true});
  }
}
