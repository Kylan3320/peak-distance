import '../../android/web/chat.css';
import './agent-chat.css';
import { icon, esc } from '../../android/web/icons';
import {
  sampleWord,
  prompts,
  exampleCsv,
  handouts,
  providers,
  summarize,
  picture,
  download,
} from './agent-fixtures';
import { readDemo, saveDemo, connection, mountAgentSettings } from './agent-settings';

const button = (act, label, glyph = '') =>
  '<button type="button" data-do="' +
  act +
  '" aria-label="' +
  esc(label) +
  '">' +
  (glyph ? icon(glyph) : esc(label)) +
  '</button>';
const labels = {
  search: '搜索网页',
  library: '查我的原句',
  file: '分析表格',
  image: '生成图片',
  voice: '实时语音',
};
const glyphs = { search: 'search', library: 'book', file: 'review', image: 'screen', voice: 'listen' };
const $ = (s) => document.querySelector(s);

export function mountChat(host, context) {
  const state = readDemo(),
    { library, notify } = context;
  const page = document.createElement('div');
  page.className = 'pdc-page agent-page';
  host.append(page);
  const dialog = document.createElement('dialog');
  dialog.className = 'pdc-dialog pdc-question agent-sheet';
  document.body.append(dialog);
  const current = () => state.threads.find((t) => t.id === state.active);
  const messages = () => current()?.messages || [];
  let pending,
    attachment,
    speaking,
    permissionTask,
    draft = '';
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
    pending = undefined;
    attachment = undefined;
    permissionTask = undefined;
    draft = '';
  }
  function sheet(title, html) {
    dialog.innerHTML =
      '<header class="pdc-head"><h2>' +
      esc(title) +
      '</h2>' +
      button('close', '关闭', 'close') +
      '</header><div class="agent-sheet-body">' +
      html +
      '</div>';
    if (!dialog.open) dialog.showModal();
  }
  function history() {
    sheet(
      '对话历史',
      button('new', '新对话') +
        state.threads
          .slice()
          .reverse()
          .map(
            (t) =>
              '<div class="agent-history-row"><button data-thread="' +
              esc(t.id) +
              '">' +
              esc(t.messages[0]?.text || '新对话') +
              '</button><button data-delete="' +
              esc(t.id) +
              '" aria-label="删除这段对话">' +
              icon('close') +
              '</button></div>',
          )
          .join(''),
    );
  }
  function renderMessage(m, i) {
    if (m.role === 'user') return '<div class="pdc-user"><p>' + esc(m.text) + '</p></div>';
    let details = '';
    if (m.kind === 'search')
      details =
        '<a class="agent-source" href="https://science.nasa.gov/moon/" target="_blank" rel="noopener">NASA · Earth’s Moon ↗</a>';
    if (m.kind === 'library') details = button('origin', '查看学习库原句');
    if (m.kind === 'example') details = button('collect', '收藏这句话');
    if (m.kind === 'config' && pending?.provider === m.provider && i === messages().length - 1)
      details = button('config', '配置 ' + m.provider);
    if (m.kind === 'voice-options' && pending?.kind === 'voice' && i === messages().length - 1)
      details = button('recorded', '试用录音转写与朗读');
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
        button('result', '保存分析结果');
    }
    if (m.kind === 'image')
      details =
        '<canvas width="800" height="480" aria-label="月面词卡示例图"></canvas>' +
        button('save-image', '保存图片') +
        button('edit-image', '换成浅色词卡');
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
  function render() {
    const rows = messages();
    page.innerHTML =
      '<header class="pdc-head">' +
      button('history', '对话历史', 'history') +
      '<h1>对话</h1>' +
      button('settings', '设置', 'settings') +
      '</header><div class="pdc-log" role="log" aria-label="对话记录">' +
      (rows.length
        ? rows.map(renderMessage).join('')
        : '<div class="agent-start"><h2>想从哪里开始？</h2><p>选择示例或直接提问。演示使用固定资料。</p>' +
          Object.entries(labels)
            .map(
              ([id, label]) =>
                '<button data-prompt="' +
                id +
                '">' +
                icon(glyphs[id]) +
                '<span>' +
                label +
                '</span>' +
                icon('chevron') +
                '</button>',
            )
            .join('') +
          '</div>') +
      '</div><form class="pdc-composer">' +
      (attachment
        ? '<div class="agent-chip">' +
          esc(attachment.name) +
          button('remove', '移除附件', 'close') +
          '</div>'
        : '') +
      '<div class="pdc-shell"><textarea rows="1" aria-label="输入问题" placeholder="' +
      (pending ? '回复服务商名称，或说取消' : '发消息') +
      '">' +
      esc(draft) +
      '</textarea>' +
      '<button type="button" data-do="tools" data-action="tools" class="pdc-icon" aria-label="附件与示例">' +
      icon('more') +
      '</button>' +
      '<button type="button" data-do="models" class="pdc-model-button" aria-label="选择服务商">' +
      esc(state.current) +
      icon('chevron') +
      '</button>' +
      '<button type="button" data-do="voice" class="agent-mic" aria-label="开始语音">' +
      icon('listen') +
      '</button>' +
      '<button type="submit" class="pdc-send" aria-label="发送" ' +
      (draft.trim() ? '' : 'disabled') +
      '>' +
      icon('send') +
      '</button></div></form>';
    const log = page.querySelector('.pdc-log');
    log.scrollTop = log.scrollHeight;
    for (const tile of page.querySelectorAll('canvas')) {
      const m = rows[Number(tile.closest('article').dataset.message)];
      picture(m.alternate)
        .then((canvas) => tile.getContext('2d').drawImage(canvas, 0, 0))
        .catch((e) => notify(e.message));
    }
  }
  function voiceView(provider) {
    speaking = { provider, step: 0 };
    function draw() {
      const phrases = [
        '正在示范：“A crater is a hollow on the Moon.”',
        '你已打断。可以继续问刚才那个词。',
        'crater 的重音在第一音节，读作 CRAY-ter。',
      ];
      sheet(
        '实时语音 · ' + provider,
        '<div class="agent-voice">' +
          icon('listen') +
          '<p>' +
          phrases[speaking.step] +
          '</p><small>模拟通话 · 使用示例转写</small></div>' +
          (speaking.step < 2 ? button('interrupt', speaking.step ? '接着问发音' : '打断回答') : '') +
          button('hang', '结束通话'),
      );
    }
    speaking.draw = draw;
    draw();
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
    dialog.close();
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
        else say('学习库中没有找到这条示例原句。', { provider });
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
          say('请选择要讨论的文件，或从附件菜单使用示例表格。', { provider });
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
    add('user', text);
    draft = '';
    if (pending?.kind === 'voice' && /录音|转写|朗读/.test(text)) {
      pending = undefined;
      say('模拟录音转写：“How do you say crater?” 回答：CRAY-ter，重音在第一个音节。', {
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
    send(prompts[id], id, id === 'file' ? { file: exampleCsv } : {});
  }
  function configure(selected, once) {
    sheet('服务配置', '<div class="agent-connection"></div>');
    connection(dialog.querySelector('.agent-connection'), state, selected, () => {
      dialog.close();
      if (once && pending) execute(pending, selected);
      else state.current = selected;
      saveDemo(state);
      render();
    });
  }
  function toolsMenu() {
    sheet(
      '附件与示例',
      '<label class="agent-upload">' +
        icon('restore') +
        '选择 CSV 或文本文件<input type="file" accept=".csv,.txt,.md"></label>' +
        Object.entries(labels)
          .map(([id, label]) => '<button data-prompt="' + id + '">' + label + '</button>')
          .join('') +
        button('handouts', '比较两份示例讲义') +
        button('timeout', '体验请求超时'),
    );
    dialog.querySelector('input').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 64000) {
        notify('此演示可读 64 KB 以内的 CSV 或文本文件。');
        return;
      }
      attachment = { name: file.name, text: await file.text() };
      draft = '帮我看看这份文件';
      dialog.close();
      render();
    };
  }
  async function click(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.prompt) {
      prompt(b.dataset.prompt);
      return;
    }
    if (b.dataset.provider) {
      const p = b.dataset.provider;
      if (state.configured.includes(p)) {
        state.current = p;
        saveDemo(state);
        dialog.close();
        render();
      } else configure(p, false);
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
        context.openSettings();
        break;
      case 'access':
        accessSettings();
        break;
      case 'models':
        sheet(
          '默认服务商',
          providers
            .map(
              (p) =>
                '<button data-provider="' +
                p +
                '">' +
                p +
                '<small>' +
                (state.configured.includes(p) ? (state.current === p ? '当前' : '已配置') : '待配置') +
                '</small></button>',
            )
            .join(''),
        );
        break;
      case 'close':
        if (speaking) endVoice();
        else dialog.close();
        break;
      case 'tools':
        toolsMenu();
        break;
      case 'handouts':
        dialog.close();
        send('比较这两份讲义', 'compare');
        break;
      case 'handout-0':
      case 'handout-1': {
        const f = handouts[Number(b.dataset.do.slice(-1))];
        sheet(f.name, '<pre>' + esc(f.text) + '</pre>');
        break;
      }
      case 'timeout':
        dialog.close();
        add('user', prompts.search);
        pending = { kind: 'search', text: prompts.search, failed: true };
        say('这次搜索超时了。可以用当前服务商重试，或告诉我这一次想用哪家；只会发送这个公开问题。', {
          kind: 'retry',
          provider: state.current,
        });
        render();
        break;
      case 'retry':
        send('重试');
        break;
      case 'remove':
        attachment = undefined;
        render();
        break;
      case 'voice':
        prompt('voice');
        break;
      case 'recorded':
        send('用录音转写与朗读');
        break;
      case 'config':
        configure(pending.provider, true);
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
        sheet(m.file.name, '<pre>' + esc(m.file.text) + '</pre>');
        break;
      case 'interrupt':
        speaking.step++;
        speaking.draw();
        break;
      case 'hang':
        endVoice();
        break;
    }
  }
  for (const el of [page, dialog])
    el.addEventListener('click', (e) => click(e).catch((error) => notify(error.message)));
  page.oninput = (e) => {
    if (e.target.tagName === 'TEXTAREA') {
      draft = e.target.value;
      page.querySelector('[type=submit]').disabled = !draft.trim();
    }
  };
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
    if (e.key === 'Enter' && e.target.tagName === 'TEXTAREA' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      page.querySelector('form').requestSubmit();
    }
  };
  dialog.oncancel = (e) => {
    if (speaking) {
      e.preventDefault();
      endVoice();
    }
  };
  $('#settings').addEventListener('close', () => {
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
      if (!dialog.open) return false;
      if (speaking) endVoice();
      else dialog.close();
      return true;
    },
    mountSettings(el, done) {
      connection(el, state, state.current, done);
    },
    unmountSettings(el) {
      el.replaceChildren();
    },
  };
}
