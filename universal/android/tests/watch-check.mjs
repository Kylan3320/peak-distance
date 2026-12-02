// Exercise the packaged Android notebook UI with its native receiver and service boundary simulated.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { chromium } from 'playwright-core';

const app = fileURLToPath(new URL('../', import.meta.url)),
  scratch = await mkdtemp(join(tmpdir(), 'peak-notebook-'));
execFileSync(process.execPath, [join(app, 'build-web.mjs'), scratch]);
const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.replace(/^\/+/, '');
  if (!name.startsWith('ui/') || name.includes('..')) {
    res.writeHead(404).end();
    return;
  }
  try {
    const mime = name.endsWith('.js')
      ? 'text/javascript'
      : name.endsWith('.html')
        ? 'text/html'
        : name.endsWith('.css')
          ? 'text/css'
          : 'application/octet-stream';
    res.setHeader('content-type', mime);
    res.end(await readFile(join(scratch, name)));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    window.calls = [];
    window.done = false;
    let state = {paired: false, running: false};
    window.PeakHost = {
      request(id, method, raw) {
        const p = JSON.parse(raw);
        window.calls.push({method, ...p});
        let result = true;
        switch (method) {
          case 'learning.services':
            result = { active: 'openai', profiles: localStorage.getItem('configured') ? {
              openai: {configured:true,model:'gpt-4.1-mini', protocol:'openai',baseUrl:'https://api.openai.com/v1'}
            } : {} };
            break;
          case 'learning.ask':
            result = {choices:[{message:{content:'An explanation [p1]'}}]};
            break;
          case 'learning.reference':
            result = {status:200,body:JSON.stringify([[['语境释义']]])};
            break;
          case 'firefox.status': result = state; break;
          case 'firefox.pairing': state = {paired:true, running:true}; result = {...state,token:'test-only'}; break;
          case 'firefox.stop': state.running = false; break;
          case 'firefox.revoke': state = {paired:false, running:false}; break;
          case 'library.export': window.files = p.files; result = {folder:'test'}; break;
          case 'ready': window.done = true; result = 'launcher'; break;
        }
        setTimeout(() => PD.reply([id,result,null]), 0);
      },
    };
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/ui/index.html');
  await page.waitForFunction(() => window.done);
  const button = (name) => page.getByRole('button',{name,exact:true});
  const nav = page.getByRole('navigation',{name:'主导航'});
  assert.equal(await nav.locator('[aria-current=page]').innerText(), '生词本');
  await nav.getByRole('button',{name:'去 Firefox 学习'}).click();
  await button('复制配对码').click();
  await page.waitForFunction(() => calls.some(c=>c.method==='firefox.copy'));
  await button('停止接收').click();
  await page.waitForFunction(() => calls.some(c=>c.method==='firefox.stop'));
  await page.locator('[data-receiver=open]').click();
  await page.waitForFunction(() => calls.some(c=>c.method==='firefox.start'));
  await button('撤销配对').click();
  await button('确认撤销配对').click();
  await page.waitForFunction(() => calls.some(c=>c.method==='firefox.revoke'));
  await button('关闭设置').click();
  let seq = 0;
  async function command(kind,item,id='check-' + ++seq) {
    return page.evaluate(async ({kind,item,id}) => {
      const at = calls.length;
      PD.event(['firefoxCommand',{id,kind,item}]);
      for (let n=0; n<250; n++) {
        const reply = calls.slice(at).find(c => c.method === 'firefox.reply' && c.id === id);
        if (reply) return reply;
        await new Promise(r=>setTimeout(r,20));
      }
      throw Error('missing reply for '+kind);
    },{kind,item,id});
  }
  const article = {lang:'fr',word:'chat',text:'Le chat dort.',url:'https://example.org/test#part',title:'Article'};
  const post = {...article,text:'Le chat regarde.',url:'https://x.com/example/status/12345678901234',title:'Un post'};
  const video = {videoId:'0123456789A',trackLang:'fr',trackId:'fr-track',trackKind:'manual',startMs:5000,endMs:6800,from:4,to:14,title:'Un film',text:'Le chat joue.'};
  assert.equal((await command('state',{text:'',url:article.url,title:'Article'})).data.targetLang,'zh-Hans');
  assert.equal((await command('saveWord',{...article,word:''},'article-once')).status,'error');
  assert.equal((await command('saveWord',article,'article-once')).data.context,true);
  await command('saveWord',post);
  assert.equal((await command('lookup',article)).data.definition,'语境释义');
  await button('原句复习').click();
  const card = page.getByRole('dialog',{name:'原句复习'});
  await card.getByRole('button',{name:'显示单词'}).click();
  assert.equal(await card.getByRole('button',{name:'隐藏单词'}).innerText(),'chat');
  await button('结束复习').click();
  await button('chat').click();
  assert.equal(await page.locator('.book-context').count(),2);
  await button('Article').click();
  assert.match(await page.evaluate(()=>calls.filter(c=>c.method==='firefox.open').at(-1).url),/#part:~:text=Le%20chat%20dort\./);
  await page.getByText('笔记与复习',{exact:true}).click();
  await page.getByLabel('我的笔记',{exact:true}).fill('这句的主语');
  await page.getByLabel('参与原句复习').uncheck();
  await button('保存修改').click();
  assert.equal((await command('state',article)).data.note,'这句的主语');
  assert.equal((await command('state',article)).data.status,'known');
  const index = (await command('vocabIndex',{})).data;
  assert.deepEqual(index.items,[{expression:'chat',language:'fr',status:'known',forms:[]}]);
  await button('设置').click();
  await page.getByRole('switch',{name:'标记已收藏词语'}).click();
  assert.deepEqual((await command('vocabIndex',{})).data.items,[]);
  await page.getByRole('switch',{name:'标记已收藏词语'}).click();
  await button('关闭设置').click();
  await button('原句复习').click();
  assert.ok((await page.getByRole('dialog',{name:'原句复习'}).innerText()).includes('没有参与复习'));
  await button('结束复习').click();
  await page.locator('.book-context').filter({hasText:'Le chat dort.'}).getByRole('button',{name:'移除这条原句'}).click();
  await page.reload(); await page.waitForFunction(()=>window.done);
  assert.equal((await command('saveWord',article,'article-once')).data.context,false);
  assert.equal((await command('state',post)).data.context,true);
  const excerpt = {...post,word:undefined,translation:'猫在看。'};
  assert.equal((await command('saveSentence',excerpt)).data.sentence,true);
  await button('知识点').click();
  await page.locator('.notebook-point summary').click();
  await button('Un post').click();
  assert.match(await page.evaluate(()=>calls.filter(c=>c.method==='firefox.open').at(-1).url),/^https:\/\/x\.com\/example\/status\/12345678901234#:~:text=/);
  assert.equal((await command('saveSentence',video)).data.sentence,true);
  await button('句子').click();
  await page.locator('.book-source').click();
  assert.match(await page.evaluate(()=>calls.filter(c=>c.method==='firefox.open').at(-1).url),/watch\?v=0123456789A&t=5s$/);
  const ask = {...post,question:'Pourquoi ?'};
  const draft = await command('ask',ask,'question-draft');
  assert.equal(draft.data.draft,true);
  assert.equal(await page.evaluate(()=>calls.some(c=>c.method==='learning.ask')),false);
  await page.evaluate(()=>localStorage.setItem('configured','1'));
  await page.reload(); await page.waitForFunction(()=>window.done);
  await nav.getByRole('button',{name:'对话'}).click();
  await button('历史对话').click();
  await button('草稿 · Pourquoi ?').click();
  assert.equal(await page.getByRole('textbox',{name:'输入问题'}).inputValue(),'Pourquoi ?');
  await button('发送').click();
  await page.getByText('An explanation',{exact:false}).waitFor();
  const reply = await command('ask',{...ask,question:'Et ensuite ?',conversationId:draft.data.conversationId},'question-ask');
  assert.equal(reply.data.answer,'An explanation [p1]');
  assert.equal((await command('ask',{...ask,conversationId:draft.data.conversationId},'question-ask')).data.messageId, reply.data.messageId);
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='learning.ask').length),2);
  assert.equal((await command('savePoint',{...post,conversationId:reply.data.conversationId,messageId:reply.data.messageId})).data.point,true);
  await nav.getByRole('button',{name:'生词本'}).click();
  await button('设置').click();
  await page.locator('.vault-setting summary').click();
  await button('导出整库').click();
  await page.waitForFunction(()=>!!window.files);
  const files = await page.evaluate(()=>window.files);
  assert.equal(Object.keys(files).filter(f=>f.startsWith('对话/')).length,1);
  assert.ok(!Object.keys(files).some(f=>f.includes('firefoxReceipts')));
  assert.match(files['知识点.md'],/x:12345678901234/);
  assert.match(files['知识点.md'],/An explanation/);
  assert.match(files['生词本.md'],/这句的主语/);
  assert.match(files['句子.md'],/0123456789A/);
  console.log('Packaged Android UI: pairing controls, notebook, timed and web sources, context replay after deletion, review state and notes, private drafts, cited follow-up and exported points passed.');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(scratch, { recursive: true, force: true });
}
