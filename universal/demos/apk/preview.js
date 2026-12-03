import {installBackNavigation} from './interactions.js';

// This host runs only inside the browser prototype. The APK bundle and its
// IndexedDB, settings and chat controllers are built from their normal entry.
const $=s=>document.querySelector(s);
const profiles={openai:{protocol:'openai',baseUrl:'https://api.openai.com/v1',model:'gpt-6.1-terra',reasoningEffort:'low',configured:true}};
const services={active:'openai',profiles};
let receiver={running:true,paired:true,copied:true,connected:true};
const pending=new Map();
const examples=[
  ['before 和 ago 怎么区分？','Please call me before you leave.','before 可以接一个事件，表示「在这件事之前」。ago 通常跟在一段时间之后，从现在往回数，例如 two days ago。'],
  ['kindred spirit 指什么样的人？','Someone very dear? A kindred spirit?','kindred spirit 指和你志趣相投、相互理解的人，可以译成「知己」。这里是在追问，对方要找的是不是这样一位同伴。'],
  ['collide with 怎么用？','Fast particles collide with atoms of oxygen.','collide with 表示「与……碰撞」。这里 particles 是发生碰撞的粒子，with 后面接它们撞到的氧原子。']
];
function archive(i) {
  const [question,text,answer]=examples[i],id='preview-turn-'+i;
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject});
    window.PD.event(['firefoxCommand',{id,kind:'archiveTurn',item:{question,text,answer,title:'英语学习笔记',
      url:'https://example.org/reading',lang:'en',conversationId:'preview-chat-'+i,
      messageId:'preview-answer-'+i,createdAt:Date.now()-i*3600000}}]);
  });
}

async function launch() {
  const scene=new URLSearchParams(location.search).get('scene')||'history';
  installBackNavigation();
  if (scene === 'agent') {
    const example = new URLSearchParams(location.search).get('example');
    if (example === 'notebook') {
      $('.app-nav [data-page="book"]').click();
      const word = [...document.querySelectorAll('.book-expression')].find(b => b.textContent === 'crater');
      if (word && word.getAttribute('aria-expanded') !== 'true') word.click();
      const editor = $('.book-edit');
      if (editor) editor.open = true;
      return;
    }
    $('.app-nav [data-page="chat"]').click();
    if (example === 'services') {
      $('#book-page [aria-label="设置"]').click();
      $('[data-film=service]').closest('details').open = true;
    }
    return;
  }
  if (!localStorage.getItem('apk-preview-seeded')) {
    for(let i=examples.length-1;i>=0;i--) await archive(i);
    localStorage.setItem('apk-preview-seeded','1');
  }
  if(scene==='settings') {$('#book-page [aria-label="设置"]').click();return;}
  $('.app-nav [data-page="chat"]').click();
  $('.pdc-page [data-action="history"]').click();
  if(scene==='model'){
    const row=$('.pdc-history [data-session]');
    if(row) row.click(); else $('.pdc-history [data-action="close-history"]').click();
    $('.pdc-page [data-action="models"]').click();
  }
}
async function exportFolder(files) {
  if(!window.showDirectoryPicker) throw Error('请在支持文件夹选择的浏览器中导出');
  const parent=await window.showDirectoryPicker({mode:'readwrite'});
  const folder=await parent.getDirectoryHandle('Peak Distance '+Date.now(),{create:true});
  for(const [path,body] of Object.entries(files)){
    const parts=path.split('/');const name=parts.pop();let target=folder;
    for(const part of parts) target=await target.getDirectoryHandle(part,{create:true});
    const writer=await (await target.getFileHandle(name,{create:true})).createWritable();
    await writer.write(body);await writer.close();
  }
  return {folder:folder.name};
}
async function importFolder() {
  if(!window.showDirectoryPicker) throw Error('请在支持文件夹选择的浏览器中恢复');
  const root=await window.showDirectoryPicker(),files={};
  async function visit(dir,prefix){
    for await(const [name,entry] of dir.entries()){
      if(entry.kind==='directory') await visit(entry,prefix+name+'/');
      else files[prefix+name]=await (await entry.getFile()).text();
    }
  }
  await visit(root,'');return {files};
}
async function dispatch(method,p) {
  switch(method){
    case 'ready': queueMicrotask(()=>launch().catch(e=>console.error(e)));return 'launcher';
    case 'firefox.reply': {
      const ack=pending.get(p.id);pending.delete(p.id);
      if(ack) p.status==='saved'?ack.resolve():ack.reject(Error(p.message));
      return null;
    }
    case 'learning.services':return services;
    case 'learning.save':{
      const {protocol,model,baseUrl,reasoningEffort,serviceTier}=p.profile;
      profiles[p.provider]={protocol,model,baseUrl,reasoningEffort,serviceTier,configured:!!p.newKey||!!profiles[p.provider]?.configured};
      services.active=p.provider;return services;
    }
    case 'learning.clear':delete profiles[p.provider];return services;
    case 'learning.ask': {
      const question=JSON.stringify(p.body?.messages?.at(-1) ?? '');
      const match=examples.find(([q])=>question.toLowerCase().includes(q.split(' ')[0].toLowerCase()));
      if(!match) throw Error('此预览未连接在线模型');
      return {choices:[{message:{content:match[2]}}]};
    }
    case 'learning.cancel':return null;
    case 'firefox.status':return receiver;
    case 'firefox.stop':receiver.running=false;return receiver;
    case 'firefox.pairing':Object.assign(receiver,{running:true,paired:true});return receiver;
    case 'firefox.copy':await navigator.clipboard.writeText('D'.repeat(43));receiver.copied=true;return receiver;
    case 'firefox.revoke':receiver={running:false,paired:false,copied:false,connected:false};return receiver;
    case 'firefox.start':Object.assign(receiver,{running:true,connected:receiver.paired});window.open('https://m.youtube.com','_blank','noopener');return receiver;
    case 'firefox.open':window.open(p.url,'_blank','noopener');return null;
    case 'library.export':return exportFolder(p.files);
    case 'library.restore':return importFolder();
    case 'library.file.prune':return true;
    default:throw Error('未知操作 '+method);
  }
}
window.PeakHost={async request(id,method,raw){
  try{window.PD.reply([id,await dispatch(method,JSON.parse(raw)),null]);}
  catch(e){window.PD.reply([id,null,e.name==='AbortError'?'已取消':e.message]);}
}};
