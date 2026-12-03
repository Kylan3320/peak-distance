// Exercise the packaged Android notebook UI with its native receiver and service boundary simulated.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { chromium } from 'playwright-core';
import { checkAnswers } from './answer-check.mjs';

const checks = {startup, pairing, services, notebook, backup, legacy:legacyChat, routing, answers:() => checkAnswers(browser,url,installHost), voice};
const groups = Object.keys(checks);
const requested = process.argv.slice(2);
for (const name of requested) if (!groups.includes(name)) throw Error('未知场景 ' + name + '，可选 ' + groups.join(', '));
const selected = requested.length ? requested : groups;
const app = fileURLToPath(new URL('../', import.meta.url)),
  scratch = await mkdtemp(join(tmpdir(), 'peak-notebook-'));
const apk = process.env.PD_CHECK_APK;
const assets = apk ? join(scratch,'assets') : scratch;
if (apk) {
  execFileSync('jar',['xf',resolve(apk),'assets/ui'],{cwd:scratch});
  const bundle = await readFile(join(assets,'ui/app.js'),'utf8');
  assert.ok(!bundle.includes('试用示例') && !bundle.includes('peak-distance-agent-demo-v1'), 'APK contains the demo runtime');
} else execFileSync(process.execPath, [join(app, 'build-web.mjs'), scratch]);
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
    res.end(await readFile(join(assets, name)));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: 'chrome' });
const article = {lang:'fr',word:'chat',text:'Le chat dort.',url:'https://example.org/test#part',title:'Article'};
const post = {...article,text:'Le chat regarde.',url:'https://x.com/example/status/12345678901234',title:'Un post'};
const video = {videoId:'0123456789A',trackLang:'fr',trackId:'fr-track',trackKind:'manual',startMs:5000,endMs:6800,from:4,to:14,title:'Un film',text:'Le chat joue.'};
const url = 'http://127.0.0.1:' + server.address().port + '/ui/index.html';
try {
  for (const name of selected) {
    if (['answers','routing','voice'].includes(name)) await checks[name]();
    else {
      const page = await browser.newPage({viewport:{width:390,height:844}});
      try { await checks[name](await openPage(name,page)); }
      finally { await page.close(); }
    }
    console.log('Android UI passed · ' + name);
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(scratch, {recursive:true,force:true});
}

function installHost() {
  window.calls = [];
  window.done = false;
  if (!localStorage.getItem('appearance-playback')) localStorage.setItem('appearance-playback',
    JSON.stringify({theme:'simple',markingEnabled:false,autoPause:true,translation:false}));
  let state = JSON.parse(localStorage.getItem('test-receiver') || '{"paired":false,"running":false,"copied":false,"connected":false}');
  const services = { active:'openai', profiles:localStorage.getItem('configured') ? {
    openai:{configured:true, model:'gpt-6.1-terra', protocol:'openai', baseUrl:'https://api.openai.com/v1'},
  } : {} };
  window.connectFirefox = () => {
    state.connected = true;
    localStorage.setItem('test-receiver',JSON.stringify(state));
    PD.event(['firefoxStatus',state]);
  };
  window.PeakHost = {
    request(id, method, raw) {
      const p = JSON.parse(raw);
      window.calls.push({method, ...p});
      let result = true;
      switch (method) {
        case 'learning.services':
          result = services;
          break;
        case 'learning.save':
          services.profiles[p.provider] = {...p.profile, configured:true};
          if (p.makeDefault !== false) services.active = p.provider;
          result = services;
          break;
        case 'learning.clear':
          services.profiles[p.provider].configured = false;
          result = services;
          break;
        case 'learning.agent':
          if(p.operation==='respond') {
            const search=p.body.tool_choice?.type==='web_search' || p.body.tools?.length===1&&p.body.tools[0].type==='web_search';
            result={status:'completed',output:[
              ...(search?[{type:'web_search_call',status:'completed'}]:[]),
              {type:'message',content:[{type:'output_text',text:search?'Actual source from fixture':'An explanation [p1]',
                annotations:search?[{type:'url_citation',url:'https://example.org/news',title:'新闻原文',end_index:6}]:[]}]}
            ]};
          }
          break;
        case 'learning.progress': result={};break;
        case 'learning.ask':
          result = {choices:[{message:{content:'An explanation [p1]'}}]};
          break;
        case 'firefox.status': result = state; break;
        case 'firefox.pairing': Object.assign(state,{paired:true,running:true}); result = state; break;
        case 'firefox.copy': state.copied = true; break;
        case 'firefox.start': state.running = true; break;
        case 'firefox.stop': state.running = false; break;
        case 'firefox.revoke': state = {paired:false, running:false, copied:false, connected:false}; break;
        case 'library.restore': result = {files:window.restoreFiles}; break;
        case 'learning.restorePreferences': result = {active:p.active,profiles:p.profiles}; break;
        case 'library.export': window.files = p.files; result = {folder:'test'}; break;
        case 'ready': window.done = true; result = 'launcher'; break;
      }
      if (method.startsWith('firefox.')) localStorage.setItem('test-receiver', JSON.stringify(state));
      setTimeout(() => PD.reply([id,result,null]), 0);
    },
  };
}

async function openPage(group,page) {
  if (group === 'startup') {
    await page.addInitScript({content:'('+installHost.toString()+')();('+function() {
      const request = PeakHost.request;
      window.configDown = true;
      PeakHost.request = (id,method,raw) => method === 'learning.services' && window.configDown
        ? PD.reply([id,null,'无法读取手机上保存的 AI 配置']) : request(id,method,raw);
    }.toString()+')()'});
  } else await page.addInitScript(installHost);
  await page.goto(url);
  await page.waitForFunction(() => window.done);
  const button = (name) => page.getByRole('button',{name,exact:true});
  const nav = page.getByRole('navigation',{name:'主导航'});
  assert.equal(await nav.locator('[aria-current=page]').innerText(), '生词本');
  async function checkEmptyReview() {
    await button('原句复习').click();
    assert.equal(await page.locator('.book-review').evaluate(dialog => dialog.open),false);
    assert.equal(await page.locator('#notice.shown').innerText(),'当前没有参与复习的原句');
  }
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
  return {page,button,nav,command,checkEmptyReview};
}

async function startup({page,command}) {
  assert.equal((await command('saveWord',article)).data.context,true);
  await page.getByRole('button',{name:'chat',exact:true}).waitFor();
  await page.evaluate(() => { window.configDown = false; });
  await page.locator('[data-page=chat]').click();
  await page.waitForFunction(() => calls.some(c => c.method === 'learning.services'));
}

async function pairing({page,button,nav}) {
  await button('设置').click();
  await page.locator('.firefox-setting summary').click();
  await page.getByRole('switch',{name:'接收收藏'}).waitFor();
  await button('管理配对').waitFor();
  assert.match(await page.locator('#pair-hint').innerText(),/首次使用/);
  await button('返回学习库').click();
  await nav.getByRole('button',{name:'去 Firefox 学习'}).click();
  await button('复制配对码').click();
  await page.waitForFunction(() => calls.some(c=>c.method==='firefox.copy'));
  await button('打开 Firefox 完成配对').waitFor();
  assert.equal(await button('管理配对').isVisible(),false);
  await button('返回连接设置').click();
  await button('管理配对').waitFor();
  assert.match(await page.locator('#pair-hint').innerText(),/等待 Firefox 连接/);
  await page.reload();
  await page.waitForFunction(()=>window.done);
  await nav.getByRole('button',{name:'去 Firefox 学习'}).click();
  await button('打开 Firefox 完成配对').click();
  await page.waitForFunction(() => calls.some(c=>c.method==='firefox.start'));
  await page.evaluate(()=>connectFirefox());
  const receive = page.getByRole('switch',{name:'接收收藏'});
  await receive.waitFor();
  assert.equal(await page.locator('#pair-hint').isVisible(),false);
  assert.equal(await page.locator('#receiver-status').getAttribute('data-signal'),'receiving');
  const readDot = () => page.locator('#receiver-status').evaluate(el => {
    const dot = getComputedStyle(el,'::before');
    return { size:[dot.width,dot.height], color:dot.backgroundColor, icons:el.querySelectorAll('svg').length };
  });
  const runningDot = await readDot();
  assert.deepEqual(runningDot.size,['7px','7px']);
  assert.equal(runningDot.icons,0);
  assert.equal(await receive.locator('.settings-switch').count(),1);
  assert.equal(await receive.evaluate(el=>getComputedStyle(el,'::after').content),'none');
  assert.equal(await button('复制配对码').isVisible(),false);
  await receive.click();
  await page.waitForFunction(()=>document.querySelector('#toggle-receiver').getAttribute('aria-checked')==='false');
  await page.reload(); await page.waitForFunction(()=>window.done);
  await button('设置').click();
  await page.locator('.firefox-setting summary').click();
  assert.equal(await receive.getAttribute('aria-checked'),'false');
  assert.equal(await page.locator('#receiver-status').getAttribute('data-signal'),'pause');
  const pausedDot = await readDot();
  assert.deepEqual(pausedDot.size,runningDot.size);
  assert.notEqual(pausedDot.color,runningDot.color);
  assert.equal(pausedDot.color,'rgb(174, 87, 82)');
  await receive.click();
  await page.waitForFunction(()=>document.querySelector('#toggle-receiver').getAttribute('aria-checked')==='true');
  await button('管理配对').click();
  const unlink = button('撤销配对');
  assert.equal(await unlink.locator('svg').count(),1);
  assert.equal(await unlink.innerText(),'');
  assert.equal(await unlink.evaluate(el=>el.offsetTop),await button('复制配对码').evaluate(el=>el.offsetTop));
  await button('撤销配对').click();
  await button('取消').click();
  assert.equal(await page.evaluate(()=>calls.some(c=>c.method==='firefox.revoke')),false);
  await button('撤销配对').click();
  await button('确认撤销配对').click();
  await page.waitForFunction(() => calls.some(c=>c.method==='firefox.revoke'));
  await button('复制配对码').waitFor();
  assert.equal(await button('打开 Firefox 完成配对').isVisible(),false);
}
async function services({page,button}) {
  await button('设置').click();
  await page.locator('.firefox-setting summary').click();
  // The installed WebView also runs on versions without native details groups.
  await page.locator('#settings details[name]').evaluateAll(rows => rows.forEach(row => row.removeAttribute('name')));
  await page.locator('.access-setting summary').click();
  await page.waitForFunction(()=>!document.querySelector('.firefox-setting').open);
  assert.equal(await page.getByRole('switch',{name:'联网搜索'}).isChecked(),true);
  assert.equal(await page.getByRole('switch',{name:'读取学习库'}).isChecked(),true);
  assert.equal(await page.getByRole('switch',{name:'参考其他对话'}).isChecked(),false);
  await page.getByRole('switch',{name:'联网搜索'}).click();
  await page.locator('[data-film=service]').click();
  const connection = page.locator('#settings-connection');
  const editor = connection.locator('form');
  await button('添加服务').click();
  assert.deepEqual(await connection.locator('[data-edit]').evaluateAll(rows=>rows.map(row=>row.dataset.edit)),
    ['openai','deepseek','gemini','anthropic','glm','kimi','custom']);
  await connection.locator('[data-edit=deepseek]').click();
  await editor.getByLabel('API Key').fill('test-only');
  await button('保存').click();
  await page.waitForFunction(()=>calls.some(c=>c.method==='learning.save' && c.provider==='deepseek' && c.makeDefault===false));
  await connection.locator('[data-edit=deepseek]').waitFor();
  assert.equal(await connection.locator('[data-edit]').count(), 1);
  await button('添加服务').click();
  await connection.locator('[data-edit=openai]').click();
  await editor.getByLabel('API Key').fill('test-only');
  await button('保存').click();
  await connection.locator('[data-edit=openai] small').waitFor();
  assert.equal(await connection.locator('.service-item').first().getAttribute('data-edit'), 'openai');
  await connection.locator('[data-edit=deepseek]').click();
  await editor.getByLabel('模型').fill('deepseek-v4-pro');
  await button('设为默认').click();
  await connection.locator('[data-edit=deepseek] small').waitFor();
  assert.equal(await connection.locator('.service-item').first().getAttribute('data-edit'), 'deepseek');
  const savedDefault = await page.evaluate(()=>calls.findLast(c=>c.method==='learning.save'));
  assert.equal(savedDefault.makeDefault,true);
  assert.equal(savedDefault.newKey,'');
  assert.equal(savedDefault.profile.model,'deepseek-v4-pro');
  await button('添加服务').click();
  await connection.locator('[data-edit=custom]').click();
  await editor.getByLabel('服务地址').fill('https://fixture.invalid/v1/');
  await editor.getByLabel('API Key').fill('test-only');
  await editor.getByLabel('模型').fill('fixture-v1');
  await editor.getByText('连接选项',{exact:true}).click();
  await editor.getByLabel('接口格式').selectOption('anthropic');
  await button('保存').click();
  await connection.locator('[data-edit=custom]').click();
  await editor.getByLabel('服务地址').fill('https://different.invalid/v1');
  await button('保存').click();
  await editor.getByText('为这个连接输入新的 API Key。',{exact:true}).waitFor();
  const savedCustom = await page.evaluate(()=>calls.findLast(c=>c.method==='learning.save' && c.provider==='custom'));
  assert.equal(savedCustom.profile.protocol,'anthropic');
  assert.equal(savedCustom.profile.baseUrl,'https://fixture.invalid/v1');
  assert.equal(savedCustom.profile.apiKey,undefined);
  assert.equal(savedCustom.makeDefault,false);
  await editor.getByLabel('服务地址').fill('https://fixture.invalid/v1');
  await editor.getByText('连接选项',{exact:true}).click();
  await editor.getByLabel('接口格式').selectOption('gemini');
  await button('保存').click();
  await editor.getByText('为这个连接输入新的 API Key。',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='learning.save' && c.provider==='custom').length),1);
  await button('清除已保存的密钥').click();
  await editor.getByRole('button',{name:'取消'}).click();
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='learning.clear').length),0);
  await button('清除已保存的密钥').click();
  await editor.getByRole('button',{name:'确认清除'}).click();
  await editor.getByPlaceholder('输入密钥').waitFor();
  await button('返回学习库').click();
}
async function notebook({page,button,command,checkEmptyReview}) {
  await checkEmptyReview();
  const tabs = page.getByRole('group',{name:'收藏类型'});
  const tabMotion = await tabs.evaluate(group => {
    const buttons = [...group.querySelectorAll('button')];
    buttons[1].click();
    buttons[2].click();
    return {
      current: group.querySelector('[aria-pressed=true]').textContent,
      transitions: document.querySelector('.book-results').getAnimations().length,
      underline: getComputedStyle(group, '::after').content,
    };
  });
  assert.equal(tabMotion.current, '知识点');
  assert.equal(tabMotion.transitions, 0);
  assert.equal(tabMotion.underline, 'none');
  await page.waitForFunction(() => {
    const selected = document.querySelector('.notebook-bar [aria-pressed=true]');
    return getComputedStyle(selected).backgroundColor !== 'rgba(0, 0, 0, 0)' &&
      getComputedStyle(selected, '::after').content === 'none';
  });
  await page.emulateMedia({reducedMotion:'reduce'});
  await button('词语').click();
  assert.equal(await page.locator('.book-results').evaluate(el=>el.getAnimations().length),0);
  assert.equal(await tabs.evaluate(el=>getComputedStyle(el,'::after').transitionDuration),'0s');
  await page.emulateMedia({reducedMotion:'no-preference'});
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
  await button('编辑词语').click();
  assert.equal(await button('保存修改').isDisabled(),true);
  await page.getByLabel('我的笔记',{exact:true}).fill('这句的主语');
  await button('保存修改').click();
  await page.getByText('修改已保存',{exact:true}).waitFor();
  await button('选择条目').click();
  await page.locator('[data-pick]').click();
  await page.getByLabel('调整所选词语的复习状态').click();
  await button('暂停原句复习').click();
  await page.getByText('已更新 1 个词语',{exact:true}).waitFor();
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
}
async function backup({page,button,nav,command}) {
  await command('saveWord',post);
  await command('saveSentence',{...post,word:undefined,translation:'猫在看。',translationService:'ai:openai'});
  await command('saveSentence',{...video,translation:'猫在玩。',translationSource:'AI · OpenAI'});
  const turn = {...post,question:'Pourquoi ?',answer:'Firefox answer [p2]',conversationId:'firefox-chat',messageId:'answer1',createdAt:1700000000000};
  assert.equal((await command('ask',turn)).status,'error');
  assert.equal((await command('savePoint',turn,'answer-point')).status,'error');
  await Promise.all(['archive1', 'archive2'].map(async id =>
    assert.equal((await command('archiveTurn',turn,id)).status,'saved')));
  assert.equal((await command('archiveTurn',turn,'archive1')).status,'saved');
  assert.equal((await command('savePoint',turn,'answer-point')).data.point,true);
  assert.equal(await page.evaluate(()=>calls.some(c=>['learning.ask','learning.reference'].includes(c.method))),false);
  const followup = {...turn,...video,word:undefined,messageId:'answer2',question:'Et ensuite ?',answer:'Timed answer [p1]',createdAt:turn.createdAt+1};
  assert.equal((await command('archiveTurn',followup)).status,'saved');
  assert.equal((await command('savePoint',followup)).data.point,true);
  await nav.getByRole('button',{name:'生词本'}).click();
  await button('设置').click();
  await page.locator('.backup-setting summary').click();
  await button('导出使用数据').click();
  await page.waitForFunction(()=>!!window.files);
  const usage = await page.evaluate(()=>window.files);
  assert.equal(Object.keys(usage).filter(f=>f.startsWith('对话/')).length,1);
  assert.equal(usage['生词本.md'],undefined);
  assert.ok(!JSON.stringify(usage).includes('test-only'));
  assert.equal(await page.locator('.backup-setting[open] .backup-row').count(),2);
  await button('导出学习数据').click();
  await page.waitForFunction(()=>!!window.files['知识点.md']);
  const files = await page.evaluate(()=>window.files);
  assert.ok(!Object.keys(files).some(f=>f.includes('firefoxReceipts') || f.startsWith('对话/')));
  assert.match(files['知识点.md'],/x:12345678901234/);
  assert.match(files['知识点.md'],/Firefox answer/);
  assert.match(files['知识点.md'],/Timed answer/);
  assert.match(files['知识点.md'],/ai:openai/);
  const exportedChat = Object.entries(usage).find(([path,body]) => path.startsWith('对话/') && body.includes('id: firefox-chat'))[1];
  assert.equal(exportedChat.match(/^## 消息 \d+ · /gm).length,4);
  assert.match(exportedChat,/标识：answer1/);
  assert.match(exportedChat,/标识：answer2/);
  assert.match(files['生词本.md'],/Le chat regarde/);
  assert.match(files['句子.md'],/0123456789A/);
  assert.match(files['句子.md'],/AI · OpenAI/);
  const migrated = await browser.newPage({ viewport: { width: 360, height: 740 } });
  await migrated.addInitScript(installHost);
  await migrated.addInitScript(backup => {window.restoreFiles = backup;}, usage);
  await migrated.goto(page.url());
  await migrated.waitForFunction(()=>window.done);
  await migrated.getByRole('button',{name:'设置',exact:true}).click();
  await migrated.locator('.backup-setting summary').click();
  await migrated.getByRole('button',{name:'恢复使用数据',exact:true}).click();
  const confirm = migrated.getByRole('button',{name:'确认此设备的权限'});
  await confirm.waitFor();
  assert.equal(await migrated.getByRole('switch',{name:'联网搜索'}).isChecked(),true);
  assert.equal(await migrated.getByRole('switch',{name:'参考其他对话'}).isChecked(),false);
  assert.ok(await migrated.evaluate(()=>JSON.parse(localStorage.getItem('agent-access-v1')).pending));
  await migrated.getByRole('switch',{name:'联网搜索'}).click();
  await confirm.click();
  const local = await migrated.evaluate(()=>JSON.parse(localStorage.getItem('agent-access-v1')));
  assert.ok(local.reviewed && !local.pending && !local.choices.web);
  assert.equal(await migrated.evaluate(()=>calls.filter(c=>c.method==='learning.restorePreferences').length),1);
  await migrated.close();
}
async function legacyChat({page,button,nav}) {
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
  await page.getByRole('textbox',{name:'输入问题'}).focus();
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
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='learning.agent' && c.operation==='respond').length),1);
}
async function routing() {
  // A one-off image task must not change the default or disclose other turns.
  const routed = await browser.newPage({viewport:{width:390,height:844}});
  await routed.addInitScript({content:'('+installHost.toString()+')();('+function(){
    const fallback=window.PeakHost.request.bind(window.PeakHost);
    window.wire=[];
    const profile={active:'deepseek',profiles:{
      deepseek:{configured:true,protocol:'openai',baseUrl:'https://api.deepseek.com',model:'deepseek-flash'},
      openai:{configured:true,protocol:'openai',baseUrl:'https://api.openai.com/v1',model:'gpt-4.1-mini'}}};
    window.PeakHost.request=(id,method,raw)=>{
      const p=JSON.parse(raw);let result;
      if(method==='learning.services')result=profile;
      else if(method==='learning.agent'){
        window.wire.push(p);
        const tool=p.body?.tools?.[0]?.type;
        const img=tool==='image_generation';
        const prompt=p.body.input.filter(m=>m.role==='user').at(-1)?.content;
        const propose = p.provider==='deepseek' && p.body.tools?.some(t=>t.name==='request_operation') && prompt==='帮我画一张图';
        const web=p.body.tools?.some(t=>t.type==='web_search') && typeof prompt==='string' && prompt.includes('联网搜索这个公开问题');
        result=propose ? {status:'completed',output:[{type:'function_call',name:'request_operation',call_id:'image',arguments:JSON.stringify({mode:'image',reason:'用户要求画图'})}]} :
          {status:'completed',output:[...(img?[{type:'image_generation_call',result:'YWJj'}]:[]),
          ...(web?[{type:'web_search_call',status:'completed'}]:[]),
          {type:'message',content:[{type:'output_text',text:img?'词卡已生成':web?'公开网页答复':'普通答复',annotations:web?[{type:'url_citation',url:'https://example.org/public',title:'可核对来源',end_index:3}]:[]}]}]};
      }else if(method==='library.file.store')result={id:'a'.repeat(64),name:p.name,mime:p.mime,size:3};
      else if(method==='library.file.read')result={base64:'YWJj'};
      else return fallback(id,method,raw);
      queueMicrotask(()=>PD.reply([id,result,null]));
    };
  }.toString()+')()'});
  await routed.goto(url);await routed.waitForFunction(()=>window.done);
  const chat=routed.locator('.pdc-page'), input=chat.locator('textarea');
  async function ask(text){await input.fill(text);await chat.getByRole('button',{name:'发送',exact:true}).click();}
  await routed.locator('[data-page=chat]').click();
  await ask('此前敏感内容 PRIVATE_FIRST_TURN');await chat.getByText('普通答复',{exact:true}).waitFor();
  await ask('帮我画一张图');await chat.getByText(/你想用哪家/).waitFor();
  const before=await routed.evaluate(()=>wire.length);
  await ask('OpenAI 有什么优势？');
  await routed.locator('#notice.shown').getByText(/你想用哪家/).waitFor();
  assert.equal(await routed.evaluate(()=>wire.length),before);
  await ask('取消');await chat.getByText('好，已取消这次操作。').waitFor();
  assert.equal(await routed.evaluate(()=>wire.length),before);
  await ask('不要生成图片，只解释这个单词');
  await routed.waitForFunction(()=>wire.at(-1)?.body?.input.at(-1)?.content==='不要生成图片，只解释这个单词');
  assert.ok(!(await routed.evaluate(()=>wire.at(-1).body.tools)).some(t=>t.type==='image_generation'));
  await chat.getByText('普通答复',{exact:true}).last().waitFor();
  await ask('帮我画一张图');await chat.getByText(/你想用哪家/).last().waitFor();await ask('OpenAI');await chat.getByText('词卡已生成',{exact:true}).waitFor();
  const imageCall=await routed.evaluate(()=>wire.findLast(c=>c.operation==='respond'));
  assert.equal(imageCall.provider,'openai');assert.ok(!JSON.stringify(imageCall.body).includes('PRIVATE_FIRST_TURN'));
  await ask('如何使用 OpenAI 的函数调用？');await routed.waitForFunction(()=>wire.at(-1)?.provider==='deepseek');
  assert.equal(await routed.evaluate(()=>wire.at(-1).provider),'deepseek');
  await routed.waitForFunction(()=>!document.querySelector('.pdc-page [data-action=stop]'));
  await ask('用 OpenAI 联网搜索这个公开问题');await chat.locator('.pd-inline-source').last().waitFor();
  await chat.locator('.pd-inline-source').last().click();
  assert.ok(await routed.evaluate(()=>calls.some(c=>c.method==='open.link' && c.url==='https://example.org/public')));
  await routed.reload();await routed.waitForFunction(()=>window.done);
  await routed.locator('[data-page=chat]').click();await routed.getByRole('button',{name:'历史对话',exact:true}).click();
  await routed.locator('[data-session]').filter({hasText:'PRIVATE_FIRST_TURN'}).click();
  assert.equal(await chat.locator('.pd-inline-source').count(),1);assert.equal(await chat.locator('.pd-file-result img').count(),1);
  // Resume a Firefox conversation with known, different, and unknown providers on the same source.
  for (const [idx,provider] of ['deepseek','openai',undefined].entries()) {
    const commandId = 'history-'+idx;
    await routed.evaluate(({commandId,idx,provider}) => {
      PD.event(['firefoxCommand',{id:commandId,kind:'archiveTurn',item:{title:'Page',text:'One sentence.',
        lang:'en',url:'https://example.org/p',conversationId:'archive-context',messageId:commandId,
        question:'Firefox history '+idx,answer:'ARCHIVED_'+idx,provider,createdAt:100+idx}}]);
    },{commandId,idx,provider});
    await routed.waitForFunction(id=>calls.some(c=>c.method==='firefox.reply' && c.id===id && c.status==='saved'),commandId);
  }
  await chat.getByRole('button',{name:'历史对话',exact:true}).click();
  await routed.locator('[data-session="archive-context"]').click();
  await ask('接着说');
  await routed.waitForFunction(()=>wire.at(-1)?.body?.input.some(m=>m.content==='ARCHIVED_0'));
  const continued = JSON.stringify(await routed.evaluate(()=>wire.at(-1).body.input));
  assert.doesNotMatch(continued,/ARCHIVED_[12]/);
  await chat.locator('[data-legacy-history]').check();
  await ask('把旧问答也接上');
  await routed.waitForFunction(()=>wire.at(-1)?.body?.input.some(m=>m.content==='ARCHIVED_2'));
  assert.doesNotMatch(JSON.stringify(await routed.evaluate(()=>wire.at(-1).body.input)),/ARCHIVED_1/);
  await routed.close();
}
async function voice() {
  const voicePage = await browser.newPage({viewport:{width:390,height:800}});
  try {
    await voicePage.addInitScript({content:
      "localStorage.setItem('configured','true');(" + installHost.toString() + ")();" +
      "Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>new Promise(()=>{})});"});
    await voicePage.goto(url);
    await voicePage.getByRole('navigation').getByRole('button',{name:'对话',exact:true}).click();
    await voicePage.getByRole('button',{name:'开始语音'}).click();
    const dock = voicePage.locator('.pd-voice-dock');
    await dock.waitFor();
    for (const width of [320,390,430]) {
      await voicePage.setViewportSize({width,height:800});
      const offsets = await dock.evaluate(el => ['.pd-voice-status','.pd-voice-buttons'].map(selector => {
        const r = el.querySelector(selector).getBoundingClientRect();
        return Math.abs(r.left + r.width/2 - innerWidth/2);
      }));
      assert.ok(offsets.every(offset=>offset<=1),'Voice controls should center in the phone viewport: '+offsets);
    }
    assert.equal(await dock.getByRole('button').count(),2);
    await voicePage.getByRole('navigation').getByRole('button',{name:'生词本',exact:true}).click();
    assert.equal(await dock.count(),0);
  } finally { await voicePage.close(); }
}
