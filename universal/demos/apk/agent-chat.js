import '../../android/web/chat.css';
import './agent-chat.css';
import { esc } from '../../android/web/icons';
import { captureModelMenu, enableHistorySwipe } from '../../android/web/chat-motion';
import {
  glyph as icon,
  modelMenu,
  modelChoices,
  profile,
  updateModel,
  levels,
  supportsAiFast,
} from './agent-controls';
import { sampleWord, prompts, handouts, providers, summarize, picture, download } from './agent-fixtures';
import { readDemo, saveDemo, connection, mountAgentSettings } from './agent-settings';

const button = (act, label, glyph = '') =>
  '<button type="button" data-do="' +
  act +
  '" aria-label="' +
  esc(label) +
  '">' +
  (glyph ? icon(glyph) : esc(label)) +
  '</button>';
const modes = {
  search: ['搜索网页', 'globe', '想查什么？'],
  image: ['生成图片', 'image', '描述你想生成的图片'],
  library: ['查学习库', 'book', '想找哪个词或句子？'],
};
const $ = (s) => document.querySelector(s);

export function mountChat(host, context) {
  const state = readDemo(),
    { library, notify } = context;
  const page = document.createElement('div');
  page.className = 'pdc-page agent-page';
  host.append(page);
  const dialog = document.createElement('dialog');
  dialog.className = 'pdc-dialog pdc-history agent-history';
  dialog.setAttribute('aria-label', '历史对话');
  document.body.append(dialog);
  const current = () => state.threads.find((t) => t.id === state.active);
  const messages = () => current()?.messages || [];
  let pending,
    attachment,
    speaking,
    permissionTask,
    draft = '';
  let menu = '',
    expanded = false,
    mode = '',
    inspected = null,
    targetConnection = null;
  const upload = document.createElement('input');
  upload.type = 'file';
  upload.accept = '.csv,.txt,.md';
  upload.hidden = true;
  host.append(upload);
  enableHistorySwipe(dialog, () => page.querySelector('[data-do=history]')?.focus({ preventScroll: true }));
  const accessSettings = mountAgentSettings(state, context, render);
  function add(role, text, extra = {}) {
    if (!current()) {
      state.active = crypto.randomUUID();
      state.threads.push({ id: state.active, messages: [] });
    }
    current().messages.push({ role, text, ...extra });
    saveDemo(state);
  }
  const say = (text, extra) => add('assistant', text, extra);
  function clearTask() {
    speaking = undefined;
    pending = undefined;
    attachment = undefined;
    permissionTask = undefined;
    draft = '';
    menu = '';
    mode = '';
    expanded = false;
    inspected = null;
  }
  function history() {
    const recent = state.threads.slice().reverse();
    dialog.innerHTML = `<header><label>${icon('search')}<input type="search" aria-label="搜索历史对话" placeholder="搜索对话"></label>${button('close', '关闭', 'close')}</header>
      <button class="agent-new" data-do="new">${icon('compose')}新对话</button>
      <div class="agent-recent"></div><footer><button data-do="settings">${icon('settings')}设置</button></footer>`;
    const list = dialog.querySelector('.agent-recent');
    function filter(value = '') {
      const rows = recent.filter((t) =>
        t.messages.some((m) => m.text.toLowerCase().includes(value.trim().toLowerCase())),
      );
      list.innerHTML = rows.length
        ? '<h2>最近对话</h2>' +
          rows
            .map(
              (t) =>
                `<div class="agent-history-row"><button data-thread="${esc(t.id)}" aria-current="${t.id === state.active}">${esc(t.messages[0]?.text || '新对话')}</button><button data-delete="${esc(t.id)}" aria-label="删除这段对话">${icon('trash')}</button></div>`,
            )
            .join('')
        : '<p>' + (value ? '没有匹配的对话' : '还没有历史对话') + '</p>';
    }
    filter();
    dialog.querySelector('input').oninput = (e) => filter(e.target.value);
    if (!dialog.open) dialog.showModal();
  }
  function renderMessage(m, i) {
    if (m.role === 'user') return '<div class="pdc-user"><p>' + esc(m.text) + '</p></div>';
    let details = '';
    if (m.kind === 'search')
      details =
        '<a class="agent-source" href="https://science.nasa.gov/moon/" target="_blank" rel="noopener">NASA · Earth’s Moon ↗</a>';
    if (m.kind === 'library') details = button('origin', '查看学习库原句');
    if (m.kind === 'example') details = button('collect', '收藏这句话', 'save');
    if (m.kind === 'config' && pending?.provider === m.provider && i === messages().length - 1)
      details = button('config', '配置 ' + m.provider);
    if (m.kind === 'voice-options' && pending?.kind === 'voice' && i === messages().length - 1)
      details = button('recorded', '录音转写与朗读');
    if (m.kind === 'permission' && i === messages().length - 1)
      details = button('access', '打开 AI 访问权限');
    if (m.kind === 'file' && m.file) details = button('document', '打开 ' + m.file.name);
    if (m.kind === 'compare') details = handouts.map((f, i) => button('handout-' + i, f.name)).join('');
    if (m.kind === 'retry' && i === messages().length - 1) details = button('retry', '重试本次请求');
    if (m.kind === 'chart' && Array.isArray(m.rows)) {
      const max = Math.max(1, ...m.rows.map((r) => Number(r[1])));
      details =
        '<figure class="agent-chart"><figcaption>复习次数</figcaption>' +
        m.rows
          .map(
            ([k, v]) =>
              '<div><span>' +
              esc(k) +
              '</span><meter min="0" max="' +
              Number(max) +
              '" value="' +
              Number(v) +
              '"></meter><b>' +
              Number(v) +
              '</b></div>',
          )
          .join('') +
        '</figure>' +
        button('document', '查看 ' + m.file.name) +
        button('result', '保存分析结果', 'export');
    }
    if (m.kind === 'image')
      details =
        '<canvas width="800" height="480" aria-label="月面词卡"></canvas>' +
        button('save-image', '保存图片', 'export') +
        button('edit-image', '换成浅色词卡', 'compose');
    if (inspected?.i === i)
      details +=
        '<div class="agent-preview"><strong>' +
        esc(inspected.file.name) +
        '</strong><pre>' +
        esc(inspected.file.text) +
        '</pre></div>';
    return (
      '<article class="pdc-answer" data-message="' +
      i +
      '"><small>' +
      esc(m.provider || '') +
      '</small><p>' +
      esc(m.text) +
      '</p>' +
      details +
      '</article>'
    );
  }
  function syncComposer() {
    const composer = page.querySelector('.pdc-composer');
    if (!composer) return;
    const open = expanded || !!draft.trim() || !!attachment || !!mode || !!menu;
    const shell = composer.querySelector('.pdc-shell'),
      resized = composer.classList.contains('expanded') !== open;
    const before = resized ? shell.getBoundingClientRect().height : 0;
    composer.classList.toggle('expanded', open);
    composer.classList.toggle('has-draft', !!draft.trim());
    const sendButton = composer.querySelector('.pdc-send');
    sendButton.hidden = !draft.trim();
    composer.querySelector('.agent-speak').hidden = !!draft.trim();
    composer.querySelector('.pdc-model-button').hidden = !open;
    composer.querySelector('[data-do=fast]').hidden = !open || !supportsAiFast(profile(state));
    composer.querySelector('[data-do=tools]').setAttribute('aria-expanded', String(menu === 'tools'));
    composer.querySelector('[data-do=models]').setAttribute('aria-expanded', String(menu === 'models'));
    if (resized && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      shell
        .getAnimations()
        .filter((a) => a.id === 'composer-size')
        .forEach((a) => a.cancel());
      const after = shell.getBoundingClientRect().height;
      if (before && after !== before)
        shell.animate(
          [
            { height: before + 'px', overflow: 'clip' },
            { height: after + 'px', overflow: 'clip' },
          ],
          { id: 'composer-size', duration: 165, easing: 'cubic-bezier(.2,.72,.28,1)' },
        );
    }
  }
  function drawMenu(next, focus = false) {
    const composer = page.querySelector('.pdc-composer');
    if (!composer) return;
    composer.querySelectorAll('.menuEcho').forEach((el) => el.remove());
    const settle = captureModelMenu(page);
    const previous = composer.querySelector('.pdc-menu:not(.menuEcho)');
    previous?.remove();
    if (
      !next &&
      previous?.classList.contains('agent-tools') &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      previous.inert = true;
      previous.classList.add('menuEcho');
      previous.setAttribute('aria-hidden', 'true');
      composer.prepend(previous);
      const exit = previous.animate(
        [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'translateY(4px) scale(.98)' },
        ],
        { duration: 100 },
      );
      exit.finished.then(
        () => previous.remove(),
        () => previous.remove(),
      );
    }
    menu = next;
    if (menu === 'models') composer.insertAdjacentHTML('afterbegin', modelMenu(state));
    if (menu === 'tools') {
      const items = [
        ['upload', '添加文件', 'clip'],
        ['image', '生成图片', 'image'],
        ['search', '搜索网页', 'globe'],
        ['library', '查学习库', 'book'],
      ];
      composer.insertAdjacentHTML(
        'afterbegin',
        `<div class="pdc-menu agent-tools" aria-label="附件与工具">${items.map(([id, label, symbol]) => `<button type="button" data-tool="${id}">${icon(symbol)}<span>${label}</span></button>`).join('')}</div>`,
      );
    }
    syncComposer();
    settle();
    if (focus) composer.querySelector('.pdc-menu:not(.menuEcho) button')?.focus({ preventScroll: true });
  }
  function refreshModel() {
    const p = profile(state);
    const label = modelChoices(state).find(([id]) => id === p.model)?.[1] || p.model;
    page.querySelector('[data-do=models]').innerHTML =
      '<span>' +
      esc(label) +
      '</span>' +
      (p.reasoningEffort ? '<small>· ' + levels[p.reasoningEffort] + '</small>' : '') +
      icon('expand');
    page.querySelector('[data-do=fast]').setAttribute('aria-pressed', String(!!state.fast[state.current]));
  }
  function render() {
    const rows = messages(),
      showingHistory = dialog.open;
    const oldLog = page.querySelector('.pdc-log');
    const scrollTop =
      oldLog && oldLog.scrollHeight - oldLog.scrollTop - oldLog.clientHeight > 60 ? oldLog.scrollTop : null;
    menu = '';
    page.innerHTML = `<header class="pdc-head">${button('history', '历史对话', 'sidebar')}<h1>${rows.length ? esc(rows[0].text) : ''}</h1>
      ${rows.length ? button('new', '新对话', 'compose') : button('settings', '设置', 'settings')}</header>
      <div class="pdc-log ${rows.length ? '' : 'agent-empty'}" role="log" aria-label="对话记录">${
        rows.length
          ? rows.map(renderMessage).join('')
          : `<div class="agent-start"><h2>有什么可以帮你？</h2><div class="agent-suggestions"><button data-prompt="library">${icon('book')}找一句学过的原句</button><button data-prompt="voice">${icon('wave')}练一句口语</button></div></div>`
      }</div>
      <form class="pdc-composer">${speaking ? voiceBar() : ''}
      <div class="pdc-shell">${attachment || mode ? `<div class="agent-chip">${icon(attachment ? 'article' : modes[mode][1])}<span>${esc(attachment?.name || modes[mode]?.[0])}</span>${button('remove', '移除', 'close')}</div>` : ''}
      <button type="button" data-do="tools" data-action="tools" class="pdc-icon" aria-label="附件与工具" aria-expanded="false">${icon('add')}</button>
      <textarea rows="1" aria-label="输入问题" placeholder="${pending ? '回复…' : mode ? modes[mode][2] : '发消息'}">${esc(draft)}</textarea>
      <button type="button" data-do="models" data-action="models" class="pdc-model-button" aria-label="调整模型与推理强度" aria-expanded="false"></button>
      <button type="button" data-do="fast" data-action="fast" aria-label="Fast 高速模式" title="Fast 高速模式">${icon('bolt')}</button>
      <button type="button" data-do="voice" class="agent-speak" aria-label="开始语音">${icon('wave')}</button>
      <button type="submit" class="pdc-send" aria-label="发送">${icon('send')}</button></div></form>`;
    refreshModel();
    syncComposer();
    const log = page.querySelector('.pdc-log');
    log.scrollTop = scrollTop ?? log.scrollHeight;
    if (showingHistory) history();
    for (const tile of page.querySelectorAll('canvas')) {
      const m = rows[Number(tile.closest('article').dataset.message)];
      picture(m.alternate)
        .then((canvas) => tile.getContext('2d').drawImage(canvas, 0, 0))
        .catch((e) => notify(e.message));
    }
  }
  function voiceBar() {
    const phrases = [
      'A crater is a hollow on the Moon.',
      '你想接着问什么？',
      'CRAY-ter。重音在第一个音节。',
    ];
    return `<div class="agent-voice" role="group" aria-label="实时语音"><div class="voice-title">${icon('wave')}<strong>${esc(speaking.provider)} 语音</strong>${button('hang', '结束通话', 'close')}</div>
      <p>${phrases[speaking.step]}</p>${speaking.step < 2 ? button('interrupt', speaking.step ? '接着问发音' : '打断回答') : ''}</div>`;
  }
  function voiceView(provider) {
    speaking = { provider, step: 0 };
  }
  function endVoice() {
    if (!speaking) return;
    say(
      speaking.step === 2
        ? '通话转写：你问了 crater 的发音。重音在第一音节，CRAY-ter。'
        : '通话转写：练习了 “A crater is a hollow on the Moon.”',
      { provider: speaking.provider },
    );
    speaking = undefined;
    render();
  }
  function detect(text) {
    if (/只根据|只按|只用.*材料/.test(text)) return attachment ? 'file' : 'plain';
    if (/比较.*讲义|讲义.*区别/.test(text)) return 'compare';
    if (/过去的对话|历史对话|上次聊/.test(text)) return 'history';
    if (/语音|通话|陪练/.test(text)) return 'voice';
    if (/画.*图|词卡|生图|浅色/.test(text) && !/统计|表格|复习记录/.test(text)) return 'image';
    if (
      attachment ||
      /表格|两个月|复习记录|上个月|这份文件|那份文件/.test(text) ||
      (/只看最后|只看最近/.test(text) && messages().some((m) => m.kind === 'chart'))
    )
      return 'file';
    if (/学过|收藏过|我的原句/.test(text)) return 'library';
    if (/NASA|官网|上网|联网|查网页/i.test(text)) return 'search';
    return 'plain';
  }
  function execute(task, provider) {
    if (!state.configured.includes(provider)) {
      pending = { ...task, provider };
      say('要用 ' + provider + ' 完成这次操作，先配置它。回来后可以接着做。', { kind: 'config', provider });
      return;
    }
    pending = undefined;
    const need = { search: 'web', library: 'library', history: 'history' }[task.kind];
    if (need && !state.access[need]) {
      permissionTask = task;
      say('这次需要的访问权限已关闭。你可以更改设置，也可以直接附上要讨论的材料。', { kind: 'permission' });
      return;
    }
    if (
      task.sourceProvider &&
      task.sourceProvider !== provider &&
      !task.shareConfirmed &&
      provider !== 'DeepSeek'
    ) {
      pending = { ...task, shareConfirmed: true };
      say(
        '上一张图由 ' +
          task.sourceProvider +
          ' 生成。继续修改需要发送这张图和修改要求。你想用 ' +
          task.sourceProvider +
          ' 继续，还是用 ' +
          provider +
          '？',
      );
      return;
    }
    if (
      provider === 'DeepSeek' &&
      (['image', 'voice'].includes(task.kind) ||
        (task.kind === 'file' && task.file?.name.toLowerCase().endsWith('.csv')))
    ) {
      pending = task;
      const payload =
        task.kind === 'image'
          ? '词卡描述' + (task.alternate ? '和上一张图' : '')
          : task.kind === 'voice'
            ? '这段通话的音频和练习内容'
            : '本次分析的表格';
      say(
        '这次' +
          { image: '画图', voice: '实时口语练习', file: '执行表格计算' }[task.kind] +
          '可以用 OpenAI 或 Google。只会发送' +
          payload +
          '。你想用哪家？' +
          (task.kind === 'voice' ? ' 也可以留在 DeepSeek 使用录音转写与朗读。' : ''),
        { provider, kind: task.kind === 'voice' ? 'voice-options' : 'choice' },
      );
      return;
    }
    switch (task.kind) {
      case 'image':
        say(task.alternate ? '已改成浅色版本。' : '做好了，这张词卡把 crater 和它的意思放在一起。', {
          kind: 'image',
          provider,
          alternate: !!task.alternate,
        });
        break;
      case 'compare':
        say(
          '两份讲义分别从形状和成因解释 crater。A 讲形状，像碗状凹陷；B 讲成因，物体撞击表面可形成撞击坑。',
          { kind: 'compare', files: handouts, provider },
        );
        break;
      case 'search':
        say('NASA 的月球专题汇集了探月任务和科学进展。打开下面的官方来源可以查看当前内容。', {
          kind: 'search',
          provider,
        });
        break;
      case 'library':
        if (library.hasWord(sampleWord))
          say('你在 Reading the Moon 的这句里学过 crater：\n“' + sampleWord.text + '”', {
            kind: 'library',
            provider,
          });
        else say('学习库中没有找到这条原句。', { provider });
        break;
      case 'history': {
        const other = state.threads.find((t) => t.id !== state.active && t.messages.length);
        say(
          other ? '另一段对话中，你问过：“' + other.messages[0].text + '”' : '没有找到其他已保存的对话。',
          { provider },
        );
        break;
      }
      case 'file': {
        const file = task.file;
        if (!file) {
          say('点加号添加要分析的文件。', { provider });
          break;
        }
        if (!file.name.toLowerCase().endsWith('.csv')) {
          say('文件中的原文：\n' + file.text.slice(0, 400), { kind: 'file', file, provider });
          break;
        }
        const rows = summarize(file, task.lastOnly);
        say('按月份汇总，' + rows.map(([k, v]) => k + '复习 ' + v + ' 次').join('，') + '。', {
          kind: 'chart',
          file,
          rows,
          provider,
        });
        break;
      }
      case 'voice':
        voiceView(provider);
        break;
      case 'plain':
        say(
          /affect|effect/i.test(task.text)
            ? 'affect 常作动词，effect 常作名词。比如：Sleep affects memory. The effect is noticeable.'
            : '可以用这句练习 crater：\n“' + sampleWord.text + '”',
          { kind: /affect|effect/i.test(task.text) ? 'text' : 'example', provider },
        );
        break;
    }
  }
  function send(text, kind, extra = {}) {
    text = text.trim();
    if (!text) return;
    const previous = messages().findLast((m) => m.file);
    const lastImage = messages().findLast((m) => m.kind === 'image');
    if (!kind && mode) kind = mode;
    speaking = undefined;
    mode = '';
    menu = '';
    expanded = false;
    inspected = null;
    add('user', text);
    draft = '';
    if (!pending && text === prompts.timeout) {
      pending = { kind: 'search', text: prompts.search, failed: true };
      say('搜索超时了。要再试一次，还是换一家服务商？', { kind: 'retry', provider: state.current });
    } else if (pending?.kind === 'voice' && /录音|转写|朗读/.test(text)) {
      pending = undefined;
      say('语音转写：“How do you say crater?” 回答：CRAY-ter，重音在第一个音节。', {
        kind: 'recorded',
        provider: 'DeepSeek',
      });
    } else if (pending?.failed && /重试/.test(text)) {
      execute({ ...pending, failed: false }, state.current);
    } else if (pending && /取消|算了|不用/.test(text)) {
      pending = undefined;
      say('好，已取消这次操作。');
    } else if (pending) {
      const picked = providers.find(
        (p) => text.toLowerCase().includes(p.toLowerCase()) || (p === 'Google' && /谷歌/.test(text)),
      );
      if (picked) execute({ ...pending, shareConfirmed: true }, picked);
      else say('可以直接告诉我服务商名称，也可以取消这次操作。');
    } else {
      const task = {
        kind: kind || detect(text),
        text,
        file: attachment || previous?.file,
        lastOnly: /只看最后|只看最近|去掉上个月/.test(text),
        ...extra,
      };
      attachment = undefined;
      if (task.kind === 'image' && lastImage && /改|换成|上.*图/.test(text)) {
        task.alternate = true;
        task.sourceProvider = lastImage.provider;
      }
      const explicit = providers.find((p) => text.toLowerCase().includes(p.toLowerCase()));
      execute(task, explicit || state.current);
    }
    render();
  }
  function prompt(id) {
    if (dialog.open) dialog.close();
    send(prompts[id], id);
  }
  function configure(selected) {
    targetConnection = selected;
    context.openSettings();
    const disclosure = document.querySelector('[data-film=service]').closest('details');
    disclosure.open = true;
    disclosure.scrollIntoView({ block: 'nearest' });
  }
  function closeMenu(focus = false) {
    const opener = menu;
    drawMenu('');
    if (focus && opener) page.querySelector('[data-do="' + opener + '"]')?.focus({ preventScroll: true });
  }
  upload.onchange = async () => {
    const file = upload.files[0];
    if (!file) return;
    try {
      if (file.size > 64000) throw Error('请选择 64 KB 以内的 CSV 或文本文件');
      attachment = { name: file.name, text: await file.text() };
      mode = '';
      expanded = true;
      render();
      page.querySelector('textarea').focus();
    } catch (error) {
      notify(error.message);
    } finally {
      upload.value = '';
    }
  };
  async function click(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.prompt) {
      prompt(b.dataset.prompt);
      return;
    }
    if (b.dataset.tool) {
      const tool = b.dataset.tool;
      closeMenu();
      if (tool === 'upload') {
        upload.click();
        return;
      }
      mode = tool;
      expanded = true;
      render();
      page.querySelector('textarea').focus();
      return;
    }
    if (b.dataset.model || b.dataset.effort !== undefined || b.dataset.do === 'custom-model') {
      try {
        if (b.dataset.effort !== undefined) state.efforts[state.current] = b.dataset.effort;
        else
          updateModel(
            state,
            state.current,
            b.dataset.model || page.querySelector('.pdc-model-list input').value,
          );
        saveDemo(state);
        refreshModel();
        drawMenu('models');
      } catch (error) {
        page.querySelector('.pdc-model-error').textContent = error.message;
      }
      return;
    }
    if (b.dataset.thread) {
      state.active = b.dataset.thread;
      clearTask();
      saveDemo(state);
      dialog.close();
      render();
      return;
    }
    if (b.dataset.delete) {
      state.threads = state.threads.filter((t) => t.id !== b.dataset.delete);
      if (!current()) {
        state.active = '';
        clearTask();
      }
      saveDemo(state);
      history();
      render();
      return;
    }
    const m = messages()[Number(b.closest('[data-message]')?.dataset.message)];
    switch (b.dataset.do) {
      case 'history':
        history();
        break;
      case 'new':
        state.active = '';
        clearTask();
        saveDemo(state);
        dialog.close();
        render();
        break;
      case 'settings':
        if (dialog.open) dialog.close();
        context.openSettings();
        break;
      case 'access':
        accessSettings();
        break;
      case 'models':
      case 'tools':
        expanded = true;
        drawMenu(menu === b.dataset.do ? '' : b.dataset.do, e.detail === 0);
        break;
      case 'fast': {
        const settle = captureModelMenu(page);
        state.fast[state.current] = !state.fast[state.current];
        saveDemo(state);
        refreshModel();
        settle();
        break;
      }
      case 'close':
        dialog.close();
        break;
      case 'handout-0':
      case 'handout-1': {
        const f = handouts[Number(b.dataset.do.slice(-1))];
        toggleDocument(b, f);
        break;
      }
      case 'retry':
        send('重试');
        break;
      case 'remove':
        attachment = undefined;
        mode = '';
        render();
        page.querySelector('textarea').focus();
        break;
      case 'voice':
        prompt('voice');
        break;
      case 'recorded':
        send('用录音转写与朗读');
        break;
      case 'config':
        configure(pending.provider);
        break;
      case 'origin':
        if (library.hasWord(sampleWord)) {
          $('.app-nav [data-page="book"]').click();
          library.openWord(sampleWord);
        } else notify('这条收藏已移除');
        break;
      case 'collect':
        await library.saveSelection(sampleWord, 'zh');
        notify('已收藏到学习库');
        break;
      case 'edit-image':
        send('换成浅色词卡', 'image', { alternate: true, sourceProvider: m.provider });
        break;
      case 'save-image':
        (await picture(m.alternate)).toBlob((blob) => download('crater.png', blob));
        break;
      case 'result':
        download(
          '复习统计.csv',
          '月份,次数\n' + m.rows.map((r) => r.join(',')).join('\n'),
          'text/csv;charset=utf-8',
        );
        break;
      case 'document':
        toggleDocument(b, m.file);
        break;
      case 'interrupt':
        speaking.step++;
        render();
        break;
      case 'hang':
        endVoice();
        break;
    }
  }
  for (const el of [page, dialog])
    el.addEventListener('click', (e) => click(e).catch((error) => notify(error.message)));
  function toggleDocument(b, file) {
    const i = Number(b.closest('article').dataset.message);
    inspected = inspected?.i === i && inspected.file.name === file.name ? null : { i, file };
    render();
    if (inspected) page.querySelector('.agent-preview')?.scrollIntoView({ block: 'nearest' });
  }
  page.oninput = (e) => {
    if (e.target.tagName === 'TEXTAREA') {
      draft = e.target.value;
      syncComposer();
    }
  };
  page.addEventListener('focusin', (e) => {
    if (e.target.tagName === 'TEXTAREA') {
      expanded = true;
      if (menu) closeMenu();
      syncComposer();
    }
  });
  page.onsubmit = (e) => {
    e.preventDefault();
    try {
      send(draft);
    } catch (error) {
      say(error.message);
      render();
    }
  };
  page.onkeydown = (e) => {
    if (
      menu &&
      ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) &&
      e.target.closest('.pdc-menu') &&
      !e.target.matches('input')
    ) {
      const items = [...e.target.closest('.pdc-menu').querySelectorAll('button, summary')].filter(
        (el) => el.getClientRects().length,
      );
      const i = items.indexOf(e.target),
        last = items.length - 1;
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? last
            : (i + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      items[next]?.focus();
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && menu) {
      e.preventDefault();
      closeMenu(true);
      return;
    }
    if (e.key === 'Enter' && e.target.matches('.pdc-model-list input')) {
      e.preventDefault();
      page.querySelector('[data-do=custom-model]').click();
      return;
    }
    if (e.key === 'Enter' && e.target.tagName === 'TEXTAREA' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      page.querySelector('form').requestSubmit();
    }
  };
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!page.contains(e.target) || !e.target.closest('.pdc-composer')) {
        if (menu) closeMenu();
        expanded = false;
        syncComposer();
      } else if (menu && !e.target.closest('.pdc-menu,[data-do=models],[data-do=tools]')) closeMenu();
    },
    true,
  );
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog && e.clientX > dialog.getBoundingClientRect().right) dialog.close();
  });
  $('#settings').addEventListener('close', () => {
    targetConnection = null;
    if (
      permissionTask &&
      state.access[{ search: 'web', library: 'library', history: 'history' }[permissionTask.kind]]
    ) {
      const task = permissionTask;
      permissionTask = undefined;
      execute(task, state.current);
    }
    render();
  });
  const ready = library.ready.then(async () => {
    if (!state.seeded) {
      await library.saveWord(sampleWord);
      state.seeded = true;
      saveDemo(state);
    }
    render();
  });
  return {
    ready,
    show: render,
    serviceLabel: () => state.current,
    ask(item) {
      $('.app-nav [data-page="chat"]').click();
      attachment = { name: item.title + '.txt', text: item.text };
      render();
    },
    back() {
      if (menu) {
        closeMenu(true);
        return true;
      }
      if (dialog.open) {
        dialog.close();
        return true;
      }
      if (speaking) {
        endVoice();
        return true;
      }
      if (expanded) {
        expanded = false;
        page.querySelector('textarea')?.blur();
        syncComposer();
        return true;
      }
      return false;
    },
    mountSettings(el) {
      const target = targetConnection;
      targetConnection = null;
      connection(el, state, {
        target,
        once: !!target,
        onCancel() {
          document.querySelector('[data-act=settings-close]').click();
        },
        onSave(name) {
          document.dispatchEvent(new Event('learningserviceschange'));
          if (target && pending?.provider === name) {
            document.querySelector('[data-act=settings-close]').click();
            execute(pending, name);
          }
          render();
        },
      });
    },
    unmountSettings(el) {
      el.replaceChildren();
    },
  };
}
