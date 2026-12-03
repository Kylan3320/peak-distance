import { isDictionaryAudioUrl } from '../../../shared/dictionaryAudio';
import { shortPartOfSpeech } from '../../../shared/vocab';
import { action, el, paintBookmark } from './ui';
import { command, preferences, type Item, type Reply, type ReplyData, type TranslationMode } from './context';

export class LearningCard {
  readonly sheet = el('section', 'sheet');
  private owner?: Item;
  private audio?: HTMLAudioElement;
  private refreshState?: () => void;
  private conversationId?: string;
  private draft = '';
  private messages: { question: string; answer: string; id?: string; item: Item; chat?: string }[] = [];
  private pendingAsk = false;
  private session = 0;
  private broadcast = '';
  private redrawChat?: () => void;
  constructor(private app: HTMLElement, private onOpen: () => void, private onClose: (resume: boolean) => void,
      private translateSubtitle: (item: Item) => Promise<Reply>) {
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
    this.releaseAnchor();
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
  }
  private head(item: Item, name: string) {
    if (!this.owner) this.onOpen();
    this.releaseAnchor();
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
  private releaseAnchor() {
    if (!this.sheet.classList.contains('compact-word')) return;
    this.sheet.classList.remove('compact-word');
    this.app.append(this.sheet);
  }
  private bookmark(item: Item, word: boolean, note: HTMLElement, toolbar: HTMLElement) {
    let revision = 0, busy = false, queued = false, saved = false, exists = false, known = false;
    let failure = '';
    const paint = (feedback = false) => {
      const stored = word ? exists : saved;
      const stage = busy ? 'saving' : queued ? 'pending' : failure ? 'error' : 'empty';
      const label = busy ? '正在收藏' : queued ? '待同步' : failure ? '重试收藏：' + failure : (word ? '收藏这个词和原句' : '收藏选区');
      paintBookmark(glyph, stored ? 'saved' : stage, stored ? (word ? (known ? '已掌握词条' : '已收藏词条') : '已收藏选区') : label, feedback);
      glyph.disabled = !stored && (busy || queued);
      append.hidden = !word || !exists || saved;
      if (!append.hidden) {
        paintBookmark(append, stage, stage === 'empty' ? '保存这条原句' : label, false, 'quotation');
        append.disabled = busy || queued;
      }
    };
    const save = async () => {
      if (busy || queued || saved) return;
      busy = true;
      revision++;
      paint();
      const reply = await command(word ? 'saveWord' : 'saveSentence', item);
      busy = false;
      if (this.owner !== item) return;
      saved = reply.status === 'saved';
      queued = reply.status === 'pending';
      failure = saved || queued ? '' : (reply.message || '保存失败');
      if (saved) exists = true;
      paint(true);
    };
    const glyph = action('save', word ? '收藏这个词和原句' : '收藏选区', () => {
      if (word && exists) {
        const details = this.sheet.querySelector('details');
        if (details) details.open = true;
      } else void save();
    }, 'mark');
    const append = action('save', '保存这条原句', () => void save(), 'mark');
    toolbar.append(append);
    paint();
    this.refreshState = async () => {
      if (busy) return;
      const sequence = ++revision;
      const reply = await command('state', item);
      if (this.owner !== item || sequence !== revision || busy) return;
      if (reply.status === 'pending') { queued = true; paint(); return; }
      if (reply.status !== 'ok' || !reply.data) return;
      const data = reply.data;
      saved = !!(word ? data.context : data.sentence);
      exists = !!data.word || saved;
      known = data.status === 'known'; queued = false; failure = '';
      paint();
      note.textContent = data.note || '';
      note.hidden = !data.note;
    };
    this.refresh();
    return glyph;
  }
  inspect(item: Item, translate = false, anchor?: HTMLElement, selectRange?: () => void) {
    if (this.owner?.word && item.word && this.owner.word === item.word && this.owner.text === item.text &&
        this.owner.url === item.url && this.owner.from === item.from && !this.redrawChat) { this.close(); return; }
    const {header, close} = this.head(item, item.word || '选区');
    if (anchor && item.word) {
      this.sheet.classList.add('compact-word');
      anchor.append(this.sheet);
      const more=action('more','展开词条详情',()=>{
        this.releaseAnchor();more.remove();
        const details=this.sheet.querySelector('details');if(details) details.open=true;
        close.focus({preventScroll:true});
      },'more-word');
      header.insertBefore(more,close);
    }
    const notice = el('p', 'notice');
    notice.setAttribute('role', 'status');
    const meaning = el('p', 'meaning', item.definition || item.translation || '');
    const meta = el('small', 'muted', item.word ? '' : item.translationSource);
    const details = el('details'), senses = el('div');
    const personalNote = el('p', 'muted');
    personalNote.hidden = true;
    details.append(el('summary', '', '原句与详情'), el('blockquote', '', item.text), senses, personalNote);
    const toolbar = el('div', 'tools');
    const selection = !item.word && !item.trackId;
    const mode = el('select');
    mode.setAttribute('aria-label', '选区翻译模式');
    mode.add(new Option('常规翻译','regular'));
    mode.add(new Option('AI 翻译','ai'));
    let hit: ReplyData | undefined;
    const pronunciation = action('volume', '播放词语发音', () => {
      if (!isDictionaryAudioUrl(hit?.audioUrl)) return;
      this.stopSound();
      this.audio = new Audio(hit.audioUrl);
      void this.audio.play().catch(() => { notice.textContent = '发音播放失败'; });
    });
    pronunciation.hidden = true;
    if (item.word) header.insertBefore(pronunciation, close);
    header.insertBefore(this.bookmark(item, !!item.word, personalNote, toolbar), close);
    let round = 0;
    const lookup = async () => {
      const sequence = ++round;
      if (selection || item.word) item.lookupId = crypto.getRandomValues(new Uint32Array(4)).join('-');
      retry.disabled = true;
      delete item.translationService;
      delete item.detectedLang;
      if (!item.word) { delete item.translation; delete item.translationSource; }
      meta.textContent = '';
      notice.textContent = '';
      meaning.textContent = item.word ? '正在查词…' : '正在翻译…';
      const reply = !item.word && item.trackId ? await this.translateSubtitle(item) :
        await command('lookup', {...item, purpose:'selection', translationMode:selection ? mode.value as TranslationMode : 'regular'});
      if (this.owner !== item || sequence !== round || !meaning.isConnected) return;
      hit = reply.data;
      pronunciation.hidden = !isDictionaryAudioUrl(hit?.audioUrl);
      retry.disabled = false;
      const value = item.word ? hit?.definition : hit?.translation;
      if (typeof value !== 'string' || !value) {
        meaning.textContent = reply.message || '暂未取得结果，可重试';
        retry.hidden = false;
        return;
      }
      meaning.textContent = value;
      if (reply.message) notice.textContent = reply.message;
      meta.textContent = [hit?.phonetic, hit?.source].filter(Boolean).join(' · ');
      if (item.word) { item.definition = value; item.result = hit?.result; }
      else {
        item.translation = value; item.translationSource = hit?.source; item.translationService = hit?.translationService;
        item.detectedLang = hit?.detectedLang;
        if (hit?.targetLang) item.targetLang = hit.targetLang;
      }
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
    if (selection) {
      toolbar.append(mode);
      mode.disabled = true;
      mode.onchange = async event => {
        if (!event.isTrusted) return;
        const value = mode.value as TranslationMode;
        mode.disabled = true;
        void lookup();
        const reply = await preferences({selectionTranslationMode:value});
        if (this.owner !== item || !mode.isConnected) return;
        mode.disabled = false;
        if (!reply.data) notice.textContent = [notice.textContent, reply.message || '本次翻译模式已切换，默认设置未能保存'].filter(Boolean).join('\n');
      };
    }
    toolbar.append(retry, action('chat', '结合原文提问', () => this.ask(item)));
    if(selectRange){
      const range=action('selectLines','从这句开始选段',()=>{this.close(false);selectRange();});
      range.append(el('span','','选段'));toolbar.append(range);
    }
    if (!item.word) this.sheet.append(el('blockquote', '', item.text));
    this.sheet.append(meaning, meta, toolbar, notice);
    if (item.word) this.sheet.append(details);
    if (selection) {
      retry.disabled = true;
      void preferences().then(reply => {
        if (this.owner !== item || !mode.isConnected) return;
        mode.disabled = retry.disabled = false;
        if (!reply.data) { notice.textContent = reply.message || '未能读取选区翻译模式'; return; }
        mode.value = reply.data.selectionTranslationMode;
        if (translate && !item.translation) void lookup();
      });
    } else if (item.word || (translate && !item.translation)) void lookup();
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
      const history = this.messages.slice(-6).flatMap(turn => [
        {role:'user' as const,content:turn.question}, {role:'assistant' as const,content:turn.answer}
      ]);
      const r = await command('ask', { ...item, question, conversationId: this.conversationId, history });
      if (session !== this.session) return;
      this.pendingAsk = false;
      if (r.data?.conversationId) this.conversationId = r.data.conversationId;
      if (r.data?.answer) {
        this.messages.push({question, answer:r.data.answer, id:r.data.messageId, item:{...item}, chat:this.conversationId});
        if (this.draft.trim() === question) this.draft = '';
        this.broadcast = r.message || '';
      } else this.broadcast = r.message || '未收到回答，问题已保留，可再次发送';
      this.redrawChat?.();
    });
    this.redrawChat = () => {
      submit.disabled = this.pendingAsk;
      field.value = this.draft;
      note.textContent = this.broadcast;
      log.replaceChildren();
      const refreshBookmarks: Array<() => void> = [];
      for (const turn of this.messages) {
        log.append(el('p', 'question', turn.question), el('p', 'answer', turn.answer));
        if (!turn.id || !turn.chat) continue;
        const point = {...turn.item, conversationId:turn.chat, messageId:turn.id};
        let revision = 0, saving = false;
        const bookmark = action('save', '保存这条回答为知识点', async () => {
          revision++;
          saving = true;
          bookmark.disabled = true;
          paintBookmark(bookmark,'saving','正在收藏');
          const response = await command('savePoint', point);
          saving = false;
          if (!bookmark.isConnected) return;
          const saved = response.status === 'saved', pending = response.status === 'pending';
          bookmark.disabled = saved || pending;
          paintBookmark(bookmark, saved ? 'saved' : pending ? 'pending' : 'error',
            saved ? '知识点已收藏' : pending ? '知识点待同步' : '重试保存知识点：' + (response.message || '保存失败'), true);
        }, 'mark');
        paintBookmark(bookmark,'empty','保存这条回答为知识点');
        refreshBookmarks.push(async () => {
          if (saving) return;
          const version = ++revision;
          const state = await command('state',point);
          if (version !== revision || !bookmark.isConnected) return;
          if (state.status !== 'pending' && state.status !== 'ok') return;
          const pending = state.status === 'pending', saved = !!state.data?.point;
          bookmark.disabled = saved || pending;
          paintBookmark(bookmark, saved ? 'saved' : pending ? 'pending' : 'empty',
            saved ? '知识点已收藏' : pending ? '知识点待同步' : '保存这条回答为知识点');
        });
        log.append(bookmark);
      }
      this.refreshState = () => refreshBookmarks.forEach(refresh => refresh());
      this.refresh();
      log.scrollTop = log.scrollHeight;
    };
    const compose = el('div', 'compose');
    compose.append(field, submit);
    this.sheet.append(excerpt, log, compose, note);
    this.redrawChat();
    field.focus({preventScroll:true});
  }
}
