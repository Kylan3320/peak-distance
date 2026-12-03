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
    if (!localStorage.getItem('appearance-playback')) localStorage.setItem('appearance-playback',
      JSON.stringify({theme:'simple',markingEnabled:false,autoPause:true,translation:false}));
    let state = {paired: false, running: false};
    window.PeakHost = {
      request(id, method, raw) {
        const p = JSON.parse(raw);
        window.calls.push({method, ...p});
        let result = true;
        switch (method) {
          case 'learning.services':
            result = { active: 'openai', profiles: localStorage.getItem('configured') ? {
              openai: {configured:true,model:'gpt-6.1-terra', protocol:'openai',baseUrl:'https://api.openai.com/v1'}
            } : {} };
            break;
          case 'learning.save':
            result = {active:p.provider, profiles:{[p.provider]:{...p.profile,configured:true}}};
            break;
          case 'learning.ask':
            result = {choices:[{message:{content:'An explanation [p1]'}}]};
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
  async function checkEmptyReview() {
    await button('原句复习').click();
    assert.equal(await page.locator('.book-review').evaluate(dialog => dialog.open),false);
    assert.equal(await page.locator('#notice.shown').innerText(),'当前没有参与复习的原句');
  }
  await checkEmptyReview();
  const tabs = page.getByRole('group',{name:'收藏类型'});
  const tabMotion = await tabs.evaluate(group => {
    const buttons = [...group.querySelectorAll('button')];
    buttons[1].click();
    buttons[2].click();
    return {
      current: group.querySelector('[aria-pressed=true]').textContent,
      transitions: document.querySelector('.book-results').getAnimations().length,
      underline: getComputedStyle(group, '::after').transitionProperty,
    };
  });
  assert.equal(tabMotion.current, '知识点');
  assert.equal(tabMotion.transitions, 1);
  assert.match(tabMotion.underline, /transform/);
  await page.waitForFunction(() => {
    const group = document.querySelector('.notebook-bar .tabs');
    const position = new DOMMatrixReadOnly(getComputedStyle(group,'::after').transform).m41;
    return Math.abs(position - group.querySelector('[aria-pressed=true]').offsetLeft) < .5;
  });
  await page.emulateMedia({reducedMotion:'reduce'});
  await button('词语').click();
  assert.equal(await page.locator('.book-results').evaluate(el=>el.getAnimations().length),0);
  assert.equal(await tabs.evaluate(el=>getComputedStyle(el,'::after').transitionDuration),'0s');
  await page.emulateMedia({reducedMotion:'no-preference'});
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
  await button('返回学习库').click();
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
  assert.deepEqual((await command('state',{text:'',url:article.url,title:'Article'})).data,{});
  assert.equal((await command('saveWord',{...article,word:''},'article-once')).status,'error');
  assert.equal((await command('saveWord',article,'article-once')).data.context,true);
  await command('saveWord',post);
  assert.equal((await command('lookup',article)).status,'error');
  assert.equal((await command('enrichWord',{...post,definition:'语境释义'})).data.context,true);
  await button('原句复习').click();
  const card = page.getByRole('dialog',{name:'原句复习'});
  for (const [width,height] of [[320,568],[844,390],[390,844]]) {
    await page.setViewportSize({width,height});
    const rect=await card.boundingBox();
    assert.ok(rect && rect.x>=15 && rect.y>=15);
    assert.ok(Math.abs(2*rect.x+rect.width-width)<=1 && Math.abs(2*rect.y+rect.height-height)<=1,
      'review card must be centered within the viewport');
  }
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
  await page.getByText('词条已更新', {exact:true}).waitFor();
  assert.equal((await command('state',article)).data.note,'这句的主语');
  assert.equal((await command('state',article)).data.status,'known');
  const index = (await command('vocabIndex',{})).data;
  assert.deepEqual(index.items,[{expression:'chat',language:'fr',status:'known',forms:[]}]);
  await button('设置').click();
  assert.equal(await page.getByRole('switch',{name:/标记已收藏词语|逐句暂停|显示译文/}).count(),0);
  await page.getByRole('heading',{name:'学习偏好'}).waitFor();
  await page.waitForFunction(()=>document.querySelector('#settings[open]').getBoundingClientRect().x===0);
  await page.locator('.languageSetting summary').click();
  await page.getByLabel('搜索语言').fill('Deutsch');
  assert.equal(await page.locator('.languageList button').count(),1);
  await page.locator('[data-lang=de]').click();
  await page.waitForFunction(()=>!document.querySelector('.languageSetting').open && document.querySelector('.languageValue').textContent==='德语');
  await page.locator('.languageSetting summary').click();
  assert.ok(await page.evaluate(()=>PD.back()));
  assert.ok(await page.locator('#settings').evaluate(d=>d.open));
  assert.ok(!await page.locator('.languageSetting').evaluate(d=>d.open));
  await page.locator('.languageSetting summary').click();
  await page.locator('[data-lang="zh-Hans"]').click();
  await page.waitForFunction(()=>document.querySelector('.languageValue').textContent==='简体中文');
  await button('经典').click();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('appearance-playback'))),
    {theme:'classic',markingEnabled:false,autoPause:true,translation:false});
  assert.deepEqual((await command('vocabIndex',{})).data,index);
  await button('返回学习库').click();
  await checkEmptyReview();
  await page.locator('.book-context').filter({hasText:'Le chat dort.'}).getByRole('button',{name:'移除这条原句'}).click();
  await page.reload(); await page.waitForFunction(()=>window.done);
  assert.equal((await command('saveWord',article,'article-once')).data.context,false);
  assert.equal((await command('enrichWord',{...article,definition:'迟到的释义'})).data.context,false);
  assert.equal((await command('state',post)).data.context,true);
  const excerpt = {...post,word:undefined,translation:'猫在看。',translationService:'ai:openai'};
  assert.equal((await command('saveSentence',excerpt)).data.sentence,true);
  await button('知识点').click();
  await page.locator('.notebook-point summary').click();
  await button('Un post').click();
  assert.match(await page.evaluate(()=>calls.filter(c=>c.method==='firefox.open').at(-1).url),/^https:\/\/x\.com\/example\/status\/12345678901234#:~:text=/);
  assert.equal((await command('saveSentence',{...video,translation:'猫在玩。',translationSource:'AI · OpenAI'})).data.sentence,true);
  await button('句子').click();
  await page.locator('.book-source').click();
  assert.match(await page.evaluate(()=>calls.filter(c=>c.method==='firefox.open').at(-1).url),/watch\?v=0123456789A&t=5s$/);
  const turn = {...post,question:'Pourquoi ?',answer:'Firefox answer [p2]',conversationId:'firefox-chat',messageId:'answer1',createdAt:1700000000000};
  assert.equal((await command('ask',turn)).status,'error');
  assert.equal((await command('savePoint',turn,'answer-point')).status,'error');
  await Promise.all(['archive1', 'archive2'].map(async id =>
    assert.equal((await command('archiveTurn',turn,id)).status,'saved')));
  assert.equal((await command('archiveTurn',turn,'archive1')).status,'saved');
  assert.equal((await command('savePoint',turn,'answer-point')).data.point,true);
  assert.equal(await page.evaluate(()=>calls.some(c=>['learning.ask','learning.reference'].includes(c.method))),false);
  // A previous APK stored Firefox drafts locally. Its own service can still send them after upgrade.
  await page.evaluate(async item => {
    localStorage.setItem('configured','1');
    await new Promise((resolve,reject) => {
      const request = indexedDB.open('peak-distance-mobile-library');
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction('chats','readwrite');
        tx.objectStore('chats').put({
          id:'old-local',title:'Ancienne question',source:null,sourceKey:null,activeSnapshotVersion:null,
          snapshots:[],messages:[],updatedAt:15,localDraft:{question:'Ancienne question',item},
        });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });
  }, post);
  await page.reload(); await page.waitForFunction(()=>window.done);
  await nav.getByRole('button',{name:'对话'}).click();
  await button('历史对话').click();
  await page.waitForFunction(()=>document.querySelector('.pdc-history[open]').getBoundingClientRect().left===0);
  const drawer=await page.locator('.pdc-history').boundingBox();
  assert.ok(drawer.width>250 && drawer.width<390);
  await page.mouse.move(225,350); await page.mouse.down();
  await page.mouse.move(58,349,{steps:10}); await page.mouse.up();
  await page.waitForFunction(()=>!document.querySelector('.pdc-history').open);
  await button('调整模型与推理强度').click();
  // Make two selections before the first native save replies.
  await page.evaluate(()=>{
    document.querySelector('[data-model="gpt-6.1-sol"]').click();
    document.querySelector('[data-effort=high]').click();
  });
  await page.waitForFunction(()=>
    document.querySelector('[data-model="gpt-6.1-sol"]').getAttribute('aria-pressed')==='true' &&
    document.querySelector('[data-effort=high]').getAttribute('aria-pressed')==='true');
  assert.equal(await page.locator('.pdc-model-menu .selectionInk').count(),2);
  assert.ok(await page.evaluate(()=>PD.back()));
  await button('历史对话').click();
  await button('草稿 · Ancienne question').click();
  assert.equal(await page.getByRole('textbox',{name:'输入问题'}).inputValue(),'Ancienne question');
  await button('发送').click();
  await page.getByText('An explanation',{exact:false}).waitFor();
  assert.equal((await command('ask',turn)).status,'error');
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='learning.ask').length),1);
  const followup = {...turn,...video,word:undefined,messageId:'answer2',question:'Et ensuite ?',answer:'Timed answer [p1]',createdAt:turn.createdAt+1};
  assert.equal((await command('archiveTurn',followup)).status,'saved');
  assert.equal((await command('savePoint',followup)).data.point,true);
  await nav.getByRole('button',{name:'生词本'}).click();
  await button('设置').click();
  await page.locator('.vault-setting summary').click();
  await button('导出整库').click();
  await page.waitForFunction(()=>!!window.files);
  const files = await page.evaluate(()=>window.files);
  assert.equal(Object.keys(files).filter(f=>f.startsWith('对话/')).length,2);
  assert.ok(!Object.keys(files).some(f=>f.includes('firefoxReceipts')));
  assert.match(files['知识点.md'],/x:12345678901234/);
  assert.match(files['知识点.md'],/Firefox answer/);
  assert.match(files['知识点.md'],/Timed answer/);
  assert.match(files['知识点.md'],/ai:openai/);
  const exportedChat = Object.entries(files).find(([path,body]) => path.startsWith('对话/') && body.includes('id: firefox-chat'))[1];
  assert.equal(exportedChat.match(/^## 消息 \d+ · /gm).length,4);
  assert.match(exportedChat,/标识：answer1/);
  assert.match(exportedChat,/标识：answer2/);
  assert.match(files['生词本.md'],/这句的主语/);
  assert.match(files['句子.md'],/0123456789A/);
  assert.match(files['句子.md'],/AI · OpenAI/);
  console.log('Packaged Android UI: pairing, source navigation, review, private legacy draft, local-only service, Firefox archive and cited export passed.');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(scratch, { recursive: true, force: true });
}
