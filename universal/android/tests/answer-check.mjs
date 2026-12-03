import assert from 'node:assert/strict';

export async function checkAnswers(browser, url, installHost) {
  function serviceFixture() {
    const fallback = PeakHost.request.bind(PeakHost);
    const publicState = {
      active: 'openai',
      profiles: {
        openai: {
          configured: true,
          protocol: 'openai',
          model: 'gpt-4.1-mini',
          baseUrl: 'https://api.openai.com/v1',
        },
        deepseek: {
          configured: true,
          protocol: 'openai',
          model: 'deepseek-flash',
          baseUrl: 'https://api.deepseek.com',
        },
      },
    };
    window.queue = [];
    window.wire = [];
    window.saves = [];
    window.reads = [];
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value,...args) {
      const request = put.call(this,value,...args);
      if (this.name === 'chats' && window.failWrite && value.messages.some(m => m.state === 'done' && m.text === window.failWrite)) {
        window.failWrite = null;
        this.transaction.abort();
      }
      return request;
    };
    window.PeakHost.request = (id, method, raw) => {
      const p = JSON.parse(raw);
      let result, error;
      if (method === 'learning.services') result = publicState;
      else if (method === 'learning.save') {
        saves.push(p.provider);
        result = publicState;
      } else if (method === 'learning.agent' && p.operation === 'respond') {
        wire.push({ provider: p.provider, input: p.body.input });
        const reply = queue.shift();
        if (!reply || reply.error) error = reply?.error || 'Unexpected additional request';
        else
          result = {
            status: 'completed',
            output: [
              ...(reply.image ? [{ type: 'image_generation_call', result: reply.image }] : []),
              {
                type: 'message',
                content: [{ type: 'output_text', text: reply.text, annotations: reply.sources || [] }],
              },
            ],
          };
      } else if (method === 'library.file.store') {
        const key = (p.base64 === 'YQ==' ? 'a' : 'b').repeat(64);
        localStorage.setItem(key, p.base64);
        result = { id: key, mime: p.mime, name: p.name, size: 1 };
      } else if (method === 'library.file.read') {
        reads.push(p.id);
        result = { base64: localStorage.getItem(p.id) };
      } else if (method === 'library.file.open') {
        reads.push(p.id);
        result = {};
      } else return fallback(id, method, raw);
      queueMicrotask(() => PD.reply([id, result, error]));
    };
  }
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    reducedMotion: 'reduce',
  });
  try {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await ctx.addInitScript({
      content: '(' + installHost.toString() + ')();(' + serviceFixture.toString() + ')();',
    });
    const p = await ctx.newPage();
    await p.goto(url);
    await p.waitForFunction(() => window.done);
    const chat = p.locator('#chat-page .pdc-page'),
      answers = chat.locator('.pdc-answer');
    const queue = (reply) => p.evaluate((reply) => window.queue.push(reply), reply);
    async function send(question, reply) {
      await queue(reply);
      await chat.locator('textarea').fill(question);
      await chat.getByRole('button', { name: '发送', exact: true }).click();
    }
    const done = () =>
      p.waitForFunction(
        () => !document.querySelector('#chat-page [data-action=stop]') && !window.queue.length,
      );
    const first = answers.first();
    await p.locator('[data-page=chat]').click();
    const original =
      '版本一给出 [词典](https://example.org/one) [1]。危险链接 [无效](javascript:alert(1))。';
    await send('请解释同一个原句。', {
      text: original,
      image: 'YQ==',
      sources: [{ type: 'url_citation', title: '词典', url: 'https://example.org/one' }],
    });
    await first.getByRole('button', { name: '复制回答' }).waitFor();
    const readable = await first.locator('p').first().innerText();
    assert.doesNotMatch(readable, /https?:|\[词典\]|javascript:|\[1\]/);
    await first.getByRole('button', { name: '复制回答' }).click();
    assert.match(await p.evaluate(() => navigator.clipboard.readText()), /https:\/\/example\.org\/one/);
    await first.getByRole('button', { name: '来源', exact: true }).click();
    const sheet = p.getByRole('dialog', { name: '来源' });
    assert.equal(await sheet.locator('li').count(), 1);
    const box = await sheet.boundingBox();
    assert.equal(Math.round(box.y + box.height), 800);
    await sheet.getByRole('button', { name: /词典/ }).click();
    assert.ok(
      await p.evaluate(() =>
        calls.some((c) => c.method === 'open.link' && c.url === 'https://example.org/one'),
      ),
    );
    await send('后续问题 SECRET_FUTURE', { text: '只有原会话才有的后续回答。' });
    await done();
    await queue({ text: '第二版。', image: 'Yg==' });
    await p.evaluate(() => { window.failWrite = '第二版。'; });
    await first.getByRole('button', { name: '重新生成回答' }).click();
    await done();
    await chat.getByRole('button',{name:'回答尚未写入本机，重新保存'}).click();
    await chat.locator('[data-action=persist]').waitFor({state:'detached'});
    await first.getByText('2 / 2', { exact: true }).waitFor();
    assert.equal(await answers.count(), 2);
    const wire = await p.evaluate(() => window.wire);
    assert.deepEqual(wire[0], wire[2]);
    assert.ok(!JSON.stringify(wire[2]).includes('SECRET_FUTURE'));
    await first.getByRole('button', { name: '上一版回答' }).click();
    await first.getByText('1 / 2', { exact: true }).waitFor();
    await first.locator('.answer-more summary').click();
    await first.getByRole('button', { name: '从这里新建分支' }).click();
    await chat.locator('h1').filter({ hasText: '分支 ·' }).waitFor();
    assert.equal(await answers.count(), 1);
    assert.equal(await chat.getByText(/SECRET_FUTURE/).count(), 0);
    await first.locator('[data-file-index]').click();
    assert.equal((await p.evaluate(() => reads)).at(-1), 'a'.repeat(64));
    await send('仅分支内的问题', { text: '分支里的回答' });
    await done();
    const branchWire = JSON.stringify(await p.evaluate(() => wire.at(-1)));
    assert.match(branchWire, /版本一/);
    assert.doesNotMatch(branchWire, /SECRET_FUTURE|第二版/);
    await chat.getByRole('button', { name: '历史对话' }).click();
    const history = p.getByRole('dialog', { name: '历史对话' });
    await history
      .locator('[data-session]')
      .filter({ hasText: /^请解释同一个原句/ })
      .click();
    await first.getByText('1 / 2', { exact: true }).waitFor();
    assert.equal(await chat.getByText('分支里的回答').count(), 0);
    await first.getByRole('button', { name: '下一版回答' }).click();
    await first.getByText('2 / 2', { exact: true }).waitFor();
    await send('用 DeepSeek 回答这个问题。', {error:{httpStatus:401,code:'invalid_api_key',message:'服务商未能验证 API Key'}});
    await done();
    const last = answers.last();
    await last.getByRole('button', { name: '更换密钥' }).click();
    const form = p.locator('#settings .agent-connection');
    assert.match(await form.locator('header').innerText(), /DeepSeek/);
    assert.equal(await form.locator('[name=key]').getAttribute('required'), '');
    await form.locator('[name=key]').fill('test-fixture');
    await queue({ text: '已更换配置并继续' });
    await form.getByRole('button', { name: '保存', exact: true }).click();
    await last.getByText('已更换配置并继续').waitFor();
    const repaired = await p.evaluate(() => wire.slice(-2));
    assert.deepEqual(repaired[0], repaired[1]);
    assert.equal(repaired[1].provider, 'deepseek');
    await send('同一普通问题', { error: '服务商响应超时，请重试' });
    await done();
    await queue({ text: '这次成功了。' });
    await last.getByRole('button', { name: '重试', exact: true }).click();
    await last.getByText('这次成功了。').waitFor();
    const retried = await p.evaluate(() => wire.slice(-2));
    assert.deepEqual(retried[0], retried[1]);
    assert.equal(retried[0].provider, 'openai');
    await p.locator('[data-page=book]').click();
    await p.getByRole('button', { name: '设置', exact: true }).click();
    await p.locator('.backup-setting summary').click();
    await p.getByRole('button', { name: '导出使用数据' }).click();
    await p.waitForFunction(() => window.files?.['.peak-distance/backup.json']);
    const files = await p.evaluate(() => window.files);
    assert.equal(JSON.parse(files['.peak-distance/backup.json']).assets.length, 2);
    const docs = Object.entries(files)
      .filter(([name]) => name.startsWith('对话/'))
      .map(([, v]) => v);
    assert.equal(docs.length, 2);
    assert.equal(docs.filter((s) => s.includes('版本一') && s.includes('第二版')).length, 1);
    assert.equal(
      docs.filter(
        (s) => s.includes('版本一') && !s.includes('SECRET_FUTURE') && s.includes('仅分支内的问题'),
      ).length,
      1,
    );
    const restored = await browser.newPage({ viewport: { width: 390, height: 800 } });
    await restored.addInitScript(installHost);
    await restored.addInitScript((backup) => {
      window.restoreFiles = backup;
    }, files);
    await restored.goto(url);
    await restored.waitForFunction(() => window.done);
    await restored.getByRole('button', { name: '设置', exact: true }).click();
    await restored.locator('.backup-setting summary').click();
    await restored.getByRole('button', { name: '恢复使用数据' }).click();
    await restored.getByRole('button', { name: '确认此设备的权限' }).click();
    await restored.locator('[data-act=settings-close]').click();
    await restored.locator('[data-page=chat]').click();
    await restored.getByRole('button', { name: '历史对话' }).click();
    await restored
      .locator('[data-session]')
      .filter({ hasText: /^请解释同一个原句/ })
      .click();
    const restoredFirst = restored.locator('.pdc-page .pdc-answer').first();
    await restoredFirst.getByText('2 / 2', { exact: true }).waitFor();
    await restoredFirst.getByRole('button', { name: '上一版回答' }).click();
    await restoredFirst.getByRole('button', { name: '来源', exact: true }).click();
    assert.match(await restored.getByRole('dialog', { name: '来源' }).innerText(), /词典/);
    await restored.close();

    await p.locator('[data-act=settings-close]').click();
    await p.locator('[data-page=chat]').click();
    await send('模型访问受限', {error:{httpStatus:403,code:'permission_denied',message:'服务商拒绝访问，请检查模型或账号权限'}});
    await done();
    await last.getByRole('button',{name:'重试',exact:true}).waitFor();
    assert.equal(await last.getByRole('button',{name:'更换密钥'}).count(),0);

    const line = 'Same line.';
    await send('两个例句', {text:line+' '+line,sources:[
      {type:'url_citation',url:'https://one.example',title:'First',end_index:10},
      {type:'url_citation',url:'https://two.example',title:'Second',end_index:21},
    ]});
    await done();
    for (const n of [0,1]) {
      await last.locator('p').first().evaluate((body,n) => {
        const node = [...body.childNodes].filter(x => x.nodeType === Node.TEXT_NODE && x.textContent.includes('Same line.'))[n];
        const start = node.textContent.indexOf('Same line.');
        const range = document.createRange();
        range.setStart(node,start); range.setEnd(node,start+10);
        getSelection().removeAllRanges(); getSelection().addRange(range);
      },n);
      await last.locator('[data-action=point]').click();
      await p.waitForFunction(() => !document.querySelector('.pdc-answer:last-of-type [data-action=point]:disabled'));
    }
    const saved = await p.evaluate(async () => {
      const db = await new Promise(ok => { const op=indexedDB.open('peak-distance-mobile-library'); op.onsuccess=()=>ok(op.result); });
      const row = await new Promise(ok => { const op=db.transaction('books').objectStore('books').get('current'); op.onsuccess=()=>ok(op.result); });
      db.close();
      return [...row.knowledge.values()].filter(k=>k.body==='Same line.').map(k=>k.source.url);
    });
    assert.deepEqual(saved,['https://one.example','https://two.example']);
  } finally {
    await ctx.close();
  }
}
