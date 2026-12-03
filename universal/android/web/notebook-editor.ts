import { icon } from './icons';
import type { CollectionKind } from '@/lib/vault/collectionFormat';

export type EntryField = 'note' | 'definition' | 'translation' | 'title' | 'body';
export type EditEntry = { id: string; caption: string; contextKey?: string; values: Partial<Record<EntryField,string>> };
export type EntryChange = { entry: EditEntry; key: EntryField; value: string };
const labels: Record<EntryField,string> = {note:'我的笔记', definition:'释义', translation:'译文', title:'标题', body:'正文'};
const names = {vocab:'词语', sentence:'句子', knowledge:'知识点'};

function tool(name: string, glyph: string, action: () => void) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'book-tool';
  b.title = name;
  b.setAttribute('aria-label', name);
  b.innerHTML = icon(glyph);
  b.onclick = action;
  return b;
}

export function mountNotebookEditor(header: HTMLElement, list: HTMLElement, actions: {
  kind(): CollectionKind;
  entry(id: string): EditEntry | undefined;
  save(changes: EntryChange[]): Promise<void>;
  review(ids: string[], include: boolean): Promise<void>;
  refresh(): void;
  notify(message: string): void;
}) {
  const bar = document.createElement('div'), work = document.createElement('div');
  bar.className = 'book-workbar';
  work.className = 'book-work screen-scroll';
  header.after(bar);
  list.after(work);
  let mode: 'read' | 'select' | 'edit' = 'read', busy = false;
  let selected = new Set<string>(), origin = '', listTop = 0;
  const heading = document.createElement('h2');
  heading.setAttribute('aria-live','polite');
  function display(next: typeof mode) {
    if (mode === 'read' && next !== 'read') listTop = list.scrollTop;
    mode = next;
    header.hidden = list.hidden = next !== 'read';
    work.hidden = bar.hidden = next === 'read';
    work.replaceChildren();
    bar.replaceChildren();
    work.scrollTop = 0;
  }
  function finish() {
    if (busy) return;
    display('read');
    selected.clear();
    actions.refresh();
    list.scrollTop = listTop;
    list.querySelector<HTMLElement>('[data-entry="' + CSS.escape(origin) + '"] .book-pencil')?.focus({preventScroll:true});
  }
  function back() {
    if (mode === 'read') return false;
    const menu = bar.querySelector<HTMLDetailsElement>('details[open]');
    if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); return true; }
    if (!busy) {
      if (mode === 'edit' && selected.size) select();
      else finish();
    }
    return true;
  }
  async function commit(action: () => Promise<void>, message: string) {
    if (busy) return;
    busy = true;
    work.inert = bar.inert = true;
    try {
      await action();
    } catch (error) {
      actions.notify(error instanceof Error ? error.message : String(error));
      return;
    } finally { busy = false; work.inert = bar.inert = false; }
    finish();
    actions.notify(message);
  }
  function edit(ids: string[], field?: EntryField) {
    if (!ids.length) return;
    const entries = ids.map(actions.entry);
    if (entries.some(r => !r)) { actions.notify('条目已变更，请重新选择'); finish(); return; }
    if (mode === 'read') origin = ids[0]!;
    display('edit');
    const changes = new Map<HTMLTextAreaElement, EntryChange>();
    const save = tool('保存修改','done', () => {
      if (work.querySelector('textarea:invalid')) {
        work.querySelector<HTMLTextAreaElement>('textarea:invalid')!.reportValidity();
        return;
      }
      void commit(() => actions.save([...changes.values()]), ids.length > 1 ? '批量修改已保存' : '修改已保存');
    });
    save.disabled = true;
    save.classList.add('book-commit');
    heading.textContent = ids.length > 1 ? '编辑 ' + ids.length + ' 项' : '编辑' + names[actions.kind()];
    bar.append(tool('取消编辑','close',back), heading, save);
    for (const entry of entries as EditEntry[]) {
      const section = document.createElement('section'), title = document.createElement('h3');
      title.textContent = entry.caption;
      if (entry.values.title === undefined) section.append(title);
      for (const key of Object.keys(entry.values) as EntryField[]) {
        const label = document.createElement('label'), input = document.createElement('textarea');
        label.textContent = labels[key];
        input.dataset.field = key;
        input.rows = key === 'body' ? 4 : key === 'title' ? 1 : 2;
        input.required = key === 'title' || key === 'body';
        input.placeholder = key === 'note' ? '写下你的笔记…' : '填写' + labels[key];
        input.value = entry.values[key]!;
        input.oninput = () => {
          const value = input.value.trim();
          if (value === entry.values[key]!.trim()) changes.delete(input);
          else changes.set(input,{entry,key,value});
          input.setCustomValidity(input.required && !value ? '请填写' + labels[key] : '');
          save.disabled = changes.size === 0;
        };
        label.append(input);
        section.append(label);
      }
      work.append(section);
    }
    const first = work.querySelector<HTMLTextAreaElement>(field ? '[data-field="' + field + '"]' : 'textarea');
    first?.focus({preventScroll:true});
  }
  function select(id?: string) {
    if (mode === 'read') { origin = id || ''; selected = new Set(id ? [id] : []); }
    display('select');
    const rows = [...list.querySelectorAll<HTMLElement>('.book-entry[data-entry]')];
    const editSelected = tool('编辑所选条目','compose',() => edit([...selected]));
    const all = tool('全选','selectLines',() => {
      selected = selected.size === rows.length ? new Set() : new Set(rows.map(r=>r.dataset.entry!));
      sync();
    });
    bar.append(tool('退出多选','close',finish), heading, all);
    const review = document.createElement('details');
    if (actions.kind() === 'vocab') {
      const summary = document.createElement('summary'), menu = document.createElement('div');
      summary.textContent = '复习';
      summary.setAttribute('aria-label','调整所选词语的复习状态');
      for (const [label, include] of [['加入原句复习',true],['暂停原句复习',false]] as const) {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = label;
        b.onclick = () => { const ids = [...selected]; void commit(() => actions.review(ids,include), '已更新 ' + ids.length + ' 个词语'); };
        menu.append(b);
      }
      review.append(summary,menu); bar.append(review);
    }
    bar.append(editSelected);
    for (const row of rows) {
      const key = row.dataset.entry!, entry = actions.entry(key);
      if (!entry) continue;
      const b = document.createElement('button'), mark = document.createElement('i'), name = document.createElement('span');
      b.type = 'button'; b.className = 'book-pick'; b.dataset.pick = key;
      mark.innerHTML = icon('done'); name.textContent = entry.caption;
      b.append(mark,name);
      b.onclick = () => { if (selected.has(key)) selected.delete(key); else selected.add(key); sync(); };
      work.append(b);
    }
    function sync() {
      heading.textContent = '已选 ' + selected.size + ' 项';
      editSelected.disabled = !selected.size;
      review.hidden = !selected.size;
      all.setAttribute('aria-pressed',String(!!rows.length && selected.size === rows.length));
      for (const b of work.querySelectorAll<HTMLButtonElement>('[data-pick]'))
        b.setAttribute('aria-pressed',String(selected.has(b.dataset.pick!)));
    }
    sync();
    const first = work.querySelector<HTMLElement>('[data-pick="' + CSS.escape(origin) + '"]') || work.querySelector<HTMLElement>('button');
    first?.focus({preventScroll:true});
    first?.scrollIntoView({block:'nearest'});
  }
  display('read');
  let timer = 0, startX = 0, startY = 0, suppressTap = false;
  const cancelHold = () => window.clearTimeout(timer);
  list.addEventListener('pointerdown', e => {
    cancelHold();
    const row = (e.target as Element).closest<HTMLElement>('[data-entry]');
    if (!row || e.button !== 0 || !e.isPrimary) return;
    startX = e.clientX; startY = e.clientY;
    timer = window.setTimeout(() => { suppressTap = true; select(row.dataset.entry); }, 480);
  });
  list.addEventListener('pointermove', e => { if (Math.hypot(e.clientX-startX,e.clientY-startY)>8) cancelHold(); });
  for (const event of ['pointercancel','pointerleave','scroll']) list.addEventListener(event,cancelHold);
  window.addEventListener('pointerup',cancelHold,true);
  list.addEventListener('contextmenu', e => {
    const row = (e.target as Element).closest<HTMLElement>('[data-entry]');
      if (row) { e.preventDefault(); cancelHold(); if (mode === 'read') select(row.dataset.entry); }
  });
  work.addEventListener('pointerdown',() => {
    suppressTap = false;
    const menu = bar.querySelector<HTMLDetailsElement>('details[open]');
    if (menu) menu.open = false;
  });
  work.addEventListener('click', e => {
    if (suppressTap && e.detail) { e.stopImmediatePropagation(); e.preventDefault(); suppressTap = false; }
  },true);
  header.parentElement?.addEventListener('keydown', e => {
    if (e.key === 'Escape' && back()) { e.preventDefault(); e.stopPropagation(); }
  });
  return { edit, select, back, dismiss:finish, active: () => mode !== 'read' };
}
