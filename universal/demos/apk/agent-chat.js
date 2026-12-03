import '../../android/web/chat.css';
import './agent-chat.css';
import { esc } from '../../android/web/icons';
import { answerPoint } from '../../android/web/chat-record';
import { captureModelMenu, enableHistorySwipe } from '../../android/web/chat-motion';
import { controlFeedback } from '../../android/web/control-motion';
import {
  glyph as icon,
  modelMenu,
  modelChoices,
  profile,
  updateModel,
  levels,
  supportsAiFast,
} from './agent-controls';
import { createSourceSheet, richAnswer } from './agent-sources';
import { voiceSession } from './agent-voice';
import { sampleWord, moonSource, seedNotebook, prompts, handouts, providers, summarize, picture, download } from './agent-fixtures';
import { readAgentPermissions } from '../../android/web/agent-settings';
import { example, readDemo, saveDemo, connection, mountAgentSettings } from './agent-settings';

const button = (act, label, glyph = '') =>
  '<button type="button" data-do="' +
  act +
  '" aria-label="' +
  esc(label) +
  '" title="' + esc(label) + '">' +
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
  const sourceSheet = createSourceSheet();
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
    speaking?.close();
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
    dialog.innerHTML = `<header><label>${icon('search')}<input type="search" aria-label="搜索历史对话" placeholder="搜索对话"></label>${button('close', '关闭', 'close')}</header>
      <button class="agent-new" data-do="new">${icon('compose')}新对话</button>
      <div class="agent-recent"></div><footer><button data-do="settings">${icon('settings')}设置</button></footer>`;
    const list = dialog.querySelector('.agent-recent');
    function filter(value = '') {
      const rows = state.threads.slice().reverse().filter((t) =>
        [t.title || '', ...t.messages.map((m) => m.text)].some((line) => line.toLowerCase().includes(value.trim().toLowerCase())),
      );
      list.innerHTML = rows.length
        ? '<h2>最近对话</h2>' +
          rows
            .map(
              (t) =>
                `<div class="pdc-history-row"><button data-thread="${esc(t.id)}" aria-current="${t.id === state.active}">${esc(t.title || t.messages[0]?.text || '新对话')}</button><button data-delete="${esc(t.id)}" class="history-remove" aria-label="删除这段对话">${icon('trash')}</button></div>`,
            )
            .join('')
        : '<p>' + (value ? '没有匹配的对话' : '还没有历史对话') + '</p>';
    }
    filter();
    dialog.querySelector('input').oninput = (e) => filter(e.target.value);
    if (!dialog.open) dialog.showModal();
  }
  function originalRequest(m, i) {
    if (m.request) return m.request;
    const kind = { example: 'plain', text: 'plain', search: 'search', library: 'library',
      file: 'file', chart: 'file', compare: 'compare', image: 'image' }[m.kind];
    const question = kind && messages().slice(0, i).findLast((turn) => turn.role === 'user');
    if (question) return { kind, text: question.text, file: m.file, alternate: m.alternate,
      lastOnly: /只看最后|只看最近|去掉上个月/.test(question.text) };
  }
  function bookmarkId(m, i) {
    return 'reply-' + i + '-v' + (m.version || 0);
  }
  function bookmark(m, i) {
    const id = bookmarkId(m, i);
    const question = messages().slice(0, i).findLast((turn) => turn.role === 'user');
    const record = { id: state.active, title: current().title || messages()[0].text, snapshots: [],
      messages: [{ role: 'user', text: question?.text || '语音对话', turnId: id },
        { role: 'assistant', state: 'done', turnId: id, id, text: richAnswer(m.text, m.sources).plain,
          sources: m.sources, at: Date.now() }] };
    const point = answerPoint(record, id);
    return library.hasPoint(point.id) ? library.removePoint(point.id) : library.savePoint(point);
  }
  function renderMessage(m, i) {
    if (m.role === 'user') return '<div class="pdc-user"><p>' + esc(m.text) + '</p></div>';
    if (m.kind === 'error' || m.kind === 'retry') {
      const auth = m.code === 'invalid_api_key';
      return `<article class="agent-error" data-message="${i}"><p>${icon('warning')}<span>${auth ? esc(m.provider) + ' 密钥未通过验证。' : '这次搜索超时了。'}</span></p>
        <button type="button" data-do="${auth ? 'fix-key' : 'retry'}">${auth ? '更换密钥' : '重新搜索'}${icon(auth ? 'next' : 'retry')}</button></article>`;
    }
    const body = richAnswer(m.text, m.sources || (m.kind === 'search' ? [moonSource] : []));
    let details = '';
    if (m.kind === 'library') details = button('origin', '查看学习库原句');
    if (m.kind === 'config' && pending?.provider === m.provider && i === messages().length - 1)
      details = button('config', '配置 ' + m.provider);
    if (m.kind === 'voice-options' && m.provider === 'DeepSeek' && pending?.kind === 'voice' && i === messages().length - 1)
      details = button('recorded', '录音转写与朗读');
    if (m.kind === 'permission' && i === messages().length - 1)
      details = button('access', '打开 AI 访问权限');
    if (m.kind === 'file' && m.file) details = button('document', '打开 ' + m.file.name);
    if (m.kind === 'compare') details = handouts.map((f, i) => button('handout-' + i, f.name)).join('');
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
    const actions = !['config', 'permission', 'choice', 'voice-options'].includes(m.kind);
    const tools = actions ? `<div class="answer-tools" role="group" aria-label="回答操作">
      ${button('copy', '复制回答', 'copy')}${originalRequest(m, i) ? button('regenerate', '重新生成回答', 'retry') : ''}
      <button type="button" data-do="bookmark" aria-label="收藏回答" aria-pressed="${library.hasPoint('answer-' + state.active + '-' + bookmarkId(m, i))}">${icon('save')}</button>
      <details class="answer-more"><summary aria-label="更多回答操作">${icon('more')}</summary><div><button type="button" data-do="branch">${icon('branch')}从这里新建分支</button>${m.kind === 'example' ? '<button type="button" data-do="collect">' + icon('book') + '收藏学习原句</button>' : ''}</div></details>
      ${body.sources.length ? '<button type="button" class="answer-sources" data-do="sources" aria-haspopup="dialog">' + icon('globe') + '来源</button>' : ''}
      ${m.versions?.length ? '<div class="answer-versions">' + versionButton(-1, m) + '<span>' + (m.version + 1) + ' / ' + m.versions.length + '</span>' + versionButton(1, m) + '</div>' : ''}
      </div>` : '';
    return `<article class="pdc-answer" data-message="${i}"><p>${body.html}</p>${details}${tools}</article>`;
  }
  function versionButton(step, m) {
    const next = m.version + step;
    return `<button type="button" data-version="${next}" aria-label="${step < 0 ? '上一版回答' : '下一版回答'}" ${next < 0 || next >= m.versions.length ? 'disabled' : ''}>${icon(step < 0 ? 'back' : 'next')}</button>`;
  }
  function syncComposer() {
    const composer = page.querySelector('.pdc-composer');
    if (!composer || speaking) return;
    const open = expanded || !!draft.trim() || !!attachment || !!mode || !!menu;
    const shell = composer.querySelector('.pdc-shell'),
      resized = composer.classList.contains('expanded') !== open;
    const before = resized ? shell.getBoundingClientRect().height : 0;
    composer.classList.toggle('expanded', open);
    composer.classList.toggle('has-draft', !!draft.trim());
    const input = composer.querySelector('textarea');
    input.placeholder = document.activeElement === input ? '' : pending ? '回复…' :
      mode ? modes[mode][2] : !messages().length ? '问点什么…' : '';
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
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
    const rows = messages();
    const oldLog = page.querySelector('.pdc-log');
    const scrollTop =
      oldLog && oldLog.scrollHeight - oldLog.scrollTop - oldLog.clientHeight > 60 ? oldLog.scrollTop : null;
    menu = '';
    page.innerHTML = `<header class="pdc-head">${button('history', '历史对话', 'sidebar')}<h1>${rows.length ? esc(current()?.title || rows[0].text) : ''}</h1>
      ${rows.length ? button('new', '新对话', 'compose') : button('settings', '设置', 'settings')}</header>
      <div class="pdc-log ${rows.length ? '' : 'agent-empty'}" role="log" aria-label="对话记录">${
        rows.length
          ? rows.map(renderMessage).join('')
          : speaking ? '<div class="voice-welcome" aria-hidden="true"></div>' : '<h2 class="agent-welcome">有什么可以帮你？</h2>'
      }</div>
      <form class="pdc-composer">${speaking ? voiceBar() : `<div class="pdc-shell">${attachment || mode ? `<div class="agent-chip">${icon(attachment ? 'article' : modes[mode][1])}<span>${esc(attachment?.name || modes[mode]?.[0])}</span>${button('remove', '移除', 'close')}</div>` : ''}
      <button type="button" data-do="tools" data-action="tools" class="pdc-icon" aria-label="附件与工具" aria-expanded="false">${icon('add')}</button>
      <textarea rows="1" aria-label="输入问题" placeholder="${pending ? '回复…' : mode ? modes[mode][2] : ''}">${esc(draft)}</textarea>
      <button type="button" data-do="models" data-action="models" class="pdc-model-button" aria-label="调整模型与推理强度" aria-expanded="false"></button>
      <button type="button" data-do="fast" data-action="fast" aria-label="Fast 高速模式" title="Fast 高速模式">${icon('bolt')}</button>
      <button type="button" data-do="voice" class="agent-speak" aria-label="开始语音">${icon('wave')}</button>
      <button type="submit" class="pdc-send" aria-label="发送">${icon('send')}</button></div>`}</form>`;
    if (!speaking) refreshModel();
    else syncVoice();
    syncComposer();
    const log = page.querySelector('.pdc-log');
    log.scrollTop = scrollTop ?? log.scrollHeight;
    for (const tile of page.querySelectorAll('canvas')) {
      const m = rows[Number(tile.closest('article').dataset.message)];
      picture(m.alternate)
        .then((canvas) => tile.getContext('2d').drawImage(canvas, 0, 0))
        .catch((e) => notify(e.message));
    }
  }
  function voiceBar() {
    return `<div class="call-dock" role="group" aria-label="语音对话">
      <div class="call-status" role="status"><i aria-hidden="true"><b></b><b></b><b></b><b></b><b></b></i><span></span></div>
      <div class="call-buttons">${button('mute', '静音', 'mic')}${button('hang', '结束语音', 'close')}</div>
      <button type="button" class="call-example" data-do="voice-sample" hidden>试用示例</button>
      <button type="button" class="call-example" data-do="record-utterance" hidden>开始说话</button></div>`;
  }
  function syncVoice() {
    const dock = page.querySelector('.call-dock');
    if (!dock || !speaking) return;
    const { phase, muted, caption, local } = speaking;
    dock.dataset.phase = phase;
    const label = { opening: '正在连接', listening: '正在聆听', ready: '轮到你说', answer: '正在回答',
      muted: '麦克风已静音', sample: speaking.issue || '语音已就绪' }[phase];
    const line = dock.querySelector('.call-status span');
    if (line.textContent !== (caption || label)) line.textContent = caption || label;
    const mic = dock.querySelector('[data-do=mute]');
    if (mic.getAttribute('aria-pressed') !== String(muted)) {
      mic.setAttribute('aria-pressed', String(muted));
      mic.title = muted ? '打开麦克风' : '静音';
      mic.setAttribute('aria-label', mic.title);
      mic.innerHTML = icon(muted ? 'muted' : 'mic');
    }
    dock.querySelector('[data-do=voice-sample]').hidden = local || muted || phase !== 'sample';
    dock.querySelector('[data-do=record-utterance]').hidden = !local || muted || phase !== 'ready';
  }
  function voiceView(provider, recorded = false) {
    speaking?.close();
    speaking = voiceSession(syncVoice, (text) => {
      add('user', text);
      const task = { kind: 'spoken', text };
      const reply = answerFor(task, provider);
      add('assistant', reply.text, reply);
      render();
      return reply.text;
    }, recorded);
    speaking.start();
  }
  function endVoice() {
    speaking?.close();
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
    const need = { search: 'web', library: 'library', history: 'chats' }[task.kind];
    if (need && !readAgentPermissions()[need]) {
      permissionTask = task;
      say('这次需要的访问权限已关闭。你可以更改设置，也可以直接附上要讨论的材料。', { kind: 'permission' });
      return;
    }
    if (
      task.sourceProvider &&
      task.sourceProvider !== provider &&
      !task.shareConfirmed &&
      ['OpenAI', 'Google'].includes(provider)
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
      !['OpenAI', 'Google'].includes(provider) &&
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
          (task.kind === 'voice' && provider === 'DeepSeek' ? ' 也可以留在 DeepSeek 使用录音转写与朗读。' : ''),
        { provider, kind: task.kind === 'voice' ? 'voice-options' : 'choice' },
      );
      return;
    }
    if (task.kind === 'voice') return voiceView(provider);
    const reply = answerFor(task, provider);
    say(reply.text, reply);
  }
  function answerFor(task, provider, alternate = false) {
    const answer = (text, extra = {}) => ({ role: 'assistant', text, provider, request: task, ...extra });
    switch (task.kind) {
      case 'image':
        return answer(task.alternate ? '已改成浅色版本。' : '这张月面词卡可以用来复习 crater。', {
          kind: 'image', alternate: !!task.alternate,
        });
      case 'compare':
        return answer(alternate ? 'A 讲的是坑的形状，B 补充了撞击形成坑的过程。' : '讲义 A 把 crater 描述为碗状凹陷。讲义 B 解释了成因：物体撞击表面会形成撞击坑。', { kind: 'compare', files: handouts });
      case 'search': {
        const citation = '([science.nasa.gov](' + moonSource.url + ')) [1]';
        return answer((alternate ? '可以从 NASA 的月球专题进入探月任务和科学资料。' : 'NASA 把月球科学资料和探月任务收在同一个专题里。') + citation,
          { kind: 'search', sources: [moonSource] });
      }
      case 'library':
        return library.hasWord(sampleWord)
          ? answer((alternate ? '在 Reading the Moon 里，你收藏过这句：' : '你在 Reading the Moon 里学过 crater：') + '\n“' + sampleWord.text + '”', { kind: 'library' })
          : answer('学习库中没有找到这条原句。');
      case 'history': {
        const other = state.threads.find((t) => t.id !== state.active && t.messages.length);
        return answer(other ? '另一段对话中，你问过：“' + other.messages[0].text + '”' : '没有找到其他已保存的对话。');
      }
      case 'file': {
        const file = task.file;
        if (!file) return answer('点加号添加要分析的文件。');
        if (!file.name.toLowerCase().endsWith('.csv'))
          return answer('文件中的原文：\n' + file.text.slice(0, 400), { kind: 'file', file });
        const rows = summarize(file, task.lastOnly);
        return answer((alternate ? '每月的复习次数如下：' : '按月份汇总，') + rows.map(([k, v]) => k + '复习 ' + v + ' 次').join('，') + '。', { kind: 'chart', file, rows });
      }
      case 'spoken':
        if (/发音|读|念/.test(task.text)) return answer(alternate ? '把重音放在开头：CRAY-ter。' : '读作 CRAY-ter，重音在第一个音节。试着把结尾读轻一点。');
        if (/造句|句子/.test(task.text)) return answer('可以说 “We saw a crater on the Moon.”，意思是“我们看到了月球上的一个陨石坑”。');
        return answer('我们可以练习 crater 的发音，也可以用它造句。你想先试哪个？');
      default:
        return /affect|effect/i.test(task.text)
          ? answer(alternate ? '记这一对：Stress affects sleep. Stress has an effect on sleep. 两句都表示压力会影响睡眠。' : 'affect 常作动词，effect 常作名词。比如：Sleep affects memory. The effect is noticeable.', { kind: 'text' })
          : answer((alternate ? '把 crater 放回原句里读一遍：' : '可以用这句练习 crater：') + '\n“' + sampleWord.text + '”', { kind: 'example' });
    }
  }
  function regenerate(m, index) {
    const task = originalRequest(m, index);
    const need = { search: 'web', library: 'library', history: 'chats' }[task.kind];
    if (need && !readAgentPermissions()[need]) {
      notify('请先在 AI 访问权限中开启此项');
      accessSettings();
      return;
    }
    const { versions, version, ...base } = m;
    const alternatives = versions ? [...versions] : [base];
    const fresh = answerFor(task, m.provider, alternatives.length % 2 === 1);
    alternatives.push(fresh);
    messages()[index] = { ...fresh, versions: alternatives, version: alternatives.length - 1 };
    saveDemo(state);
    render();
    const retry = page.querySelector('[data-message="' + index + '"] [data-do=regenerate]');
    retry?.focus({ preventScroll: true });
    controlFeedback(retry?.querySelector('svg'), 'retry');
  }
  function recover(m, index) {
    const task = m.request || { kind: 'search', text: prompts.search };
    pending = undefined;
    if (!readAgentPermissions().web) {
      notify('请先允许联网搜索');
      accessSettings();
      return;
    }
    messages()[index] = answerFor(task, m.provider || state.current);
    saveDemo(state);
    render();
  }
  function send(text, kind, extra = {}) {
    text = text.trim();
    if (!text) return;
    const previous = messages().findLast((m) => m.file);
    const lastImage = messages().findLast((m) => m.kind === 'image');
    if (!kind && mode) kind = mode;
    speaking?.close();
    speaking = undefined;
    mode = '';
    menu = '';
    expanded = false;
    inspected = null;
    add('user', text);
    draft = '';
    if (!pending && [prompts.timeout, prompts.auth].includes(text)) {
      showFailure(text === prompts.auth ? 'invalid_api_key' : 'timeout');
    } else if (pending?.kind === 'voice' && state.current === 'DeepSeek' && /录音|转写|朗读/.test(text)) {
      pending = undefined;
      voiceView('DeepSeek', true);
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
        lastOnly: /只看最后|只看最近|去掉上个月/.test(text),
        ...extra,
      };
      if (task.kind === 'file') task.file = attachment || previous?.file;
      attachment = undefined;
      if (task.kind === 'image' && lastImage && /改|换成|上.*图/.test(text)) {
        task.alternate = true;
        task.sourceProvider = lastImage.provider;
      }
      const explicit = providers.find((p) => new RegExp('(?:请用|使用|用|切换到)\\s*' + p + '(?:\\s|来|帮|画|搜|查|生成|分析|回答|$)', 'i').test(text));
      execute(task, explicit || state.current);
    }
    render();
  }
  function showFailure(code) {
    say('', { kind: 'error', code, provider: state.current, request: { kind: 'search', text: prompts.search } });
  }
  let keyRepair;
  function configure(selected) {
    targetConnection = selected;
    context.openSettings();
    const disclosure = document.querySelector('[data-film=service]').closest('details');
    if (disclosure.open) showDemoConnection(demoConnection);
    else disclosure.open = true;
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
      const row = b.closest('.pdc-history-row');
      row.inert = true;
      state.threads = state.threads.filter((t) => t.id !== b.dataset.delete);
      if (!current()) {
        state.active = '';
        clearTask();
      }
      saveDemo(state);
      render();
      const beat = controlFeedback(b.querySelector('svg'), 'remove');
      if (beat) await beat.finished.catch(() => {});
      if (row.isConnected && dialog.open) {
        const search = dialog.querySelector('input');
        const next = row.nextElementSibling || row.previousElementSibling;
        const nextId = next?.querySelector('[data-thread]')?.dataset.thread;
        search.dispatchEvent(new Event('input'));
        if (e.detail === 0) (dialog.querySelector('[data-thread="' + CSS.escape(nextId || '') + '"]') || search).focus();
      }
      return;
    }
    const index = Number(b.closest('[data-message]')?.dataset.message);
    const m = messages()[index];
    if (m && b.dataset.version !== undefined) {
      const n = Number(b.dataset.version);
      messages()[index] = { ...m.versions[n], versions: m.versions, version: n };
      saveDemo(state);
      render();
      page.querySelector('[data-message="' + index + '"] .answer-versions button:not(:disabled)')?.focus({ preventScroll: true });
      return;
    }
    switch (b.dataset.do) {
      case 'sources':
        sourceSheet.open(richAnswer(m.text, m.sources || (m.kind === 'search' ? [moonSource] : [])).sources);
        break;
      case 'history':
        if (speaking) endVoice();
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
        if (speaking) endVoice();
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
        recover(m, index);
        break;
      case 'fix-key':
        keyRepair = { thread: state.active, index };
        configure(m.provider || state.current);
        break;
      case 'copy': {
        let copied = false;
        try {
          await navigator.clipboard.writeText(richAnswer(m.text, m.sources).copyText);
          copied = true;
        } catch {
          const range = document.createRange(), selection = getSelection();
          range.selectNodeContents(b.closest('article').querySelector('p'));
          selection.removeAllRanges();
          selection.addRange(range);
          if (document.execCommand('copy')) { selection.removeAllRanges(); copied = true; }
          else notify('已选中回答，可使用系统复制');
        }
        if (copied) {
          b.innerHTML = icon('check');
          const check = b.firstElementChild;
          controlFeedback(check);
          setTimeout(() => { if (check.isConnected) b.innerHTML = icon('copy'); }, 1200);
          notify('已复制回答');
        }
        break;
      }
      case 'bookmark':
        await bookmark(m, index);
        b.setAttribute('aria-pressed', String(library.hasPoint('answer-' + state.active + '-' + bookmarkId(m, index))));
        controlFeedback(b.querySelector('svg'));
        notify(b.getAttribute('aria-pressed') === 'true' ? '已收藏到学习库' : '已取消收藏');
        break;
      case 'regenerate':
        regenerate(m, index);
        break;
      case 'branch': {
        const title = current().title || messages()[0].text || '语音对话';
        const branch = { id: crypto.randomUUID(), title: '分支 · ' + title.replace(/^分支 · /, ''), messages: structuredClone(messages().slice(0, index + 1)) };
        clearTask();
        state.threads.push(branch);
        state.active = branch.id;
        saveDemo(state);
        render();
        notify('已在新分支中继续');
        break;
      }
      case 'remove':
        attachment = undefined;
        mode = '';
        render();
        page.querySelector('textarea').focus();
        break;
      case 'voice':
        execute({ kind: 'voice', text: '' }, state.current);
        render();
        break;
      case 'recorded':
        pending = undefined;
        voiceView('DeepSeek', true);
        render();
        break;
      case 'record-utterance':
        speaking?.record();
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
      case 'mute':
        speaking?.mute();
        break;
      case 'voice-sample':
        speaking?.sample();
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
  document.querySelector('.app-nav').addEventListener('click', (e) => {
    if (speaking && e.target.closest('[data-page]')?.dataset.page !== 'chat') endVoice();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && speaking) endVoice(); });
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
    if (e.key === 'Escape' && page.querySelector('.answer-more[open]')) {
      const more = page.querySelector('.answer-more[open]');
      more.open = false;
      more.querySelector('summary').focus();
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
      for (const more of page.querySelectorAll('.answer-more[open]')) if (!more.contains(e.target)) more.open = false;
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
    keyRepair = null;
    if (
      permissionTask &&
      readAgentPermissions()[{ search: 'web', library: 'library', history: 'chats' }[permissionTask.kind]]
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
    if (example === 'notebook' && !state.seededNotebook) {
      await seedNotebook(library);
      state.seededNotebook = true;
      saveDemo(state);
    }
    if (!state.openedExample && (example === 'sources' || example === 'error')) {
      add('user', prompts.search);
      if (example === 'error') showFailure('invalid_api_key');
      else {
        execute({ kind: 'search', text: prompts.search }, state.current);
        send('我在哪里学过 crater？');
      }
      state.openedExample = true;
      saveDemo(state);
    }
    render();
  });
  const nativeConnection = $('#settings-connection');
  nativeConnection.hidden = true;
  const demoConnection = document.createElement('div');
  nativeConnection.after(demoConnection);
  const disclosure = nativeConnection.closest('details');
  disclosure.addEventListener('toggle', () => {
    if (disclosure.open) showDemoConnection(demoConnection);
    else demoConnection.replaceChildren();
  });
  function showDemoConnection(el) {
    const target = targetConnection;
    targetConnection = null;
    connection(el, state, {
      target,
      once: !!target,
      needsKey: !!keyRepair,
      onCancel() {
        document.querySelector('[data-act=settings-close]').click();
      },
      onSave(name) {
        document.dispatchEvent(new Event('learningserviceschange'));
        if (target && keyRepair?.thread === state.active) {
          const i = keyRepair.index;
          keyRepair = null;
          document.querySelector('[data-act=settings-close]').click();
          recover(messages()[i], i);
        } else if (target && pending?.provider === name) {
          document.querySelector('[data-act=settings-close]').click();
          execute(pending, name);
        }
        render();
      },
    });
  }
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
      if (sourceSheet.back()) return true;
      if (menu) {
        closeMenu(true);
        return true;
      }
      const more = page.querySelector('.answer-more[open]');
      if (more) { more.open = false; return true; }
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
  };
}
