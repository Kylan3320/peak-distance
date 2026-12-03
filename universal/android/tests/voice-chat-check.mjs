// Exercise the production mountChat and real voice event handlers with controlled microphone and transport events.
import assert from 'node:assert/strict';
import http from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const web = fileURLToPath(new URL('../web/', import.meta.url));
const app = await build({
  entryPoints: [resolve(web,'chat.ts')], bundle: true, write: false, format: 'iife', globalName: 'chat',
  outfile: 'voice-test.js', alias: { '@': resolve(web,'../../..') }, external: ['brand/paper-tile.png'],
});
const js = app.outputFiles.find(f=>f.path.endsWith('.js')).text;
const css = app.outputFiles.find(f=>f.path.endsWith('.css')).text;
const server = http.createServer((req,res)=>{
  if(req.url==='/app.js') {res.setHeader('Content-Type','text/javascript');res.end(js);}
  else if(req.url==='/app.css'){res.setHeader('Content-Type','text/css');res.end(css);}
  else {res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><style>*{box-sizing:border-box}body{margin:0}#root,.pdc-page{height:100dvh}</style><link rel=stylesheet href="/app.css"><main id="root"></main><script src="/app.js"></script>');}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const browser=await chromium.launch({channel:'chrome'});
try {
  const page=await browser.newPage({viewport:{width:390,height:810}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  assert.deepEqual(errors,[]);
  await page.evaluate(async()=>{
    const w=window;
    const profiles={
      openai:{protocol:'openai',baseUrl:'https://api.openai.com/v1',model:'gpt-6.1-sol',configured:true},
      gemini:{protocol:'gemini',baseUrl:'https://generativelanguage.googleapis.com/v1beta',model:'gemini-3.8-flash',configured:true},
      deepseek:{protocol:'openai',baseUrl:'https://api.deepseek.com',model:'deepseek-flash',configured:true},
    };
    w.state={active:'openai',profiles};w.saved=[];w.calls=[];w.notes=[];w.mediaStops=0;w.audioStops=0;
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
      if(w.denyMic)throw new DOMException('denied','NotAllowedError');
      w.track={enabled:true,stop(){w.mediaStops++;}};
      return {getAudioTracks:()=>[w.track],getTracks:()=>[w.track]};
    }});
    w.RTCPeerConnection=class {
      addTrack(){} createDataChannel(){return w.dc={readyState:'connecting',send(){},close(){this.readyState='closed';}};}
      async createOffer(){return {sdp:'v=0 fake'};} async setLocalDescription(){}
      async setRemoteDescription(){w.dc.readyState='open';w.dc.onopen();}close(){}
    };
    w.WebSocket=class {
      static OPEN=1;readyState=1;bufferedAmount=0;
      constructor(){w.ws=this;setTimeout(()=>this.onopen(),0);}
      send(raw){w.calls.push(['ws',JSON.parse(raw)]);}
      close(){this.readyState=3;}
    };
    w.AudioContext=class {currentTime=0;audioWorklet={addModule:async()=>{}};destination={};
      async resume(){} async close(){} createMediaStreamSource(){return {connect(){}};}
      createGain(){return {gain:{},connect(){}};}createBuffer(){return {getChannelData(){return new Float32Array(2);},duration:.01};}
      createBufferSource(){return {connect(){},start(){},stop(){w.audioStops++;},disconnect(){}};}
    };
    w.AudioWorkletNode=class {port={close(){}};constructor(){w.capture=this;}connect(to){return to;}disconnect(){}};
    function setService(provider) {w.state.active=provider;document.dispatchEvent(new CustomEvent('learningserviceschange',{detail:w.state}));}
    w.setService=setService;w.sendRtc=e=>w.dc.onmessage({data:JSON.stringify(e)});
    w.sendWs=e=>w.ws.onmessage({data:JSON.stringify(e)});
    w.ui=w.chat.mountChat(document.querySelector('#root'),{
      async call(method,p){w.calls.push([method,p]);if(method==='learning.services')return w.state;
        if(method==='voice.offer')return {sdp:'v=0 test'};
        if(method==='voice.geminiToken')return {token:'auth_tokens/temporary'};
        if(method==='voice.transcribe')return '转写到了一个句子。';
        if(method==='voice.cancel')return true;throw Error(method);},
      notify(text){w.notes.push(text);},openSource(){},
      async openSettings(target){w.calls.push(['settings',target]);if(target?.provider)profiles[target.provider].configured=true;return true;},
      library:{ready:Promise.resolve(),hasPoint:()=>false,chatNotes:()=>'',listChats:()=>structuredClone(w.saved),getChat:id=>structuredClone(w.saved.find(c=>c.id===id)),
        async saveChat(r){const idx=w.saved.findIndex(x=>x.id===r.id);if(idx<0)w.saved.push(structuredClone(r));else w.saved[idx]=structuredClone(r);}}
    });
    await w.ui.ready;
  });
  const mic=page.getByRole('button',{name:'开始语音',exact:true});
  const mute=page.locator('[data-voice-control=mute]');
  const end=page.locator('[data-voice-control=end]');
  const status=page.locator('.pd-voice-status span');
  const waitStatus=value=>status.filter({hasText:value}).waitFor();
  await mic.click();await waitStatus('正在聆听');
  assert.equal(await page.locator('textarea').count(),0);
  assert.equal(await page.locator('.pd-voice-orb').count(),1);
  const centers=await page.locator('.pd-voice-dock').evaluate(d=>[d,d.querySelector('.pd-voice-status'),d.querySelector('.pd-voice-buttons')]
    .map(n=>{const r=n.getBoundingClientRect();return r.left+r.width/2;}));
  assert.ok(centers.every(x=>Math.abs(x-centers[0])<=1),String(centers));
  await mute.click();await waitStatus('麦克风已静音');assert.equal(await page.evaluate(()=>track.enabled),false);
  await mute.click();assert.equal(await page.evaluate(()=>track.enabled),true);
  await page.evaluate(()=>sendRtc({type:'response.output_audio_transcript.done',item_id:'greeting',transcript:'Hello?'}));
  await end.click();await mic.waitFor();assert.deepEqual(await page.evaluate(()=>saved),[]);
  assert.ok(!(await page.locator('body').innerText()).includes('开始实时语音练习'));

  await mic.click();await waitStatus('正在聆听');
  await page.evaluate(()=>{
    sendRtc({type:'input_audio_buffer.speech_started',item_id:'u1'});
    sendRtc({type:'response.output_audio_transcript.delta',item_id:'a1',delta:'Hello'});
    sendRtc({type:'conversation.item.input_audio_transcription.completed',item_id:'u1',transcript:'How do I greet someone?'});
    sendRtc({type:'response.output_audio_transcript.done',item_id:'a1',transcript:'Hello!'});
    sendRtc({type:'input_audio_buffer.speech_started',item_id:'u2'});
    sendRtc({type:'conversation.item.input_audio_transcription.delta',item_id:'u2',delta:'More formally?'});
    sendRtc({type:'response.output_audio_transcript.done',item_id:'a2',transcript:'Good morning.'});
  });
  assert.equal(await page.locator('.pd-voice-lines article').count(),4);
  await end.click();await page.waitForFunction(()=>saved[0]?.messages.length===4);
  const msgs=await page.evaluate(()=>saved[0].messages);
  assert.deepEqual(msgs.map(m=>[m.role,m.text]),[['user','How do I greet someone?'],['assistant','Hello!'],
    ['user','More formally?'],['assistant','Good morning.']]);
  assert.equal(msgs[0].turnId,msgs[1].turnId); assert.notEqual(msgs[1].turnId,msgs[2].turnId);
  await page.getByRole('button',{name:'新对话',exact:true}).click();
  await page.evaluate(()=>{denyMic=true;});await mic.click();
  await page.waitForFunction(()=>notes.some(n=>n.includes('麦克风权限')));assert.equal(await page.evaluate(()=>saved.length),1);
  await page.evaluate(()=>{denyMic=false;setService('deepseek');state.profiles.gemini.configured=false;});
  await mic.click();
  const typing=page.locator('textarea');
  await typing.fill('取消');await typing.press('Enter');await mic.waitFor();
  assert.equal(await page.evaluate(()=>calls.filter(c=>c[0]==='voice.geminiToken').length),0);
  await mic.click();await typing.fill('那就用 Google 吧');await typing.press('Enter');
  await page.waitForFunction(()=>window.ws?.onmessage);
  await page.evaluate(()=>sendWs({setupComplete:{}}));await waitStatus('正在聆听');
  assert.equal(await page.evaluate(()=>state.active),'deepseek');
  assert.ok(await page.evaluate(()=>calls.some(c=>c[0]==='settings'&&c[1].provider==='gemini')));
  assert.ok(!(await page.evaluate(()=>JSON.stringify(calls.filter(c=>c[0]==='ws')))).includes('greet someone'));
  await page.evaluate(()=>{
    sendWs({serverContent:{inputTranscription:{text:'Hallo'},modelTurn:{parts:[{inlineData:{data:'AQABAA==',mimeType:'audio/pcm;rate=24000'}}]},
      outputTranscription:{text:'Guten Tag'}}});
    sendWs({serverContent:{interrupted:true}});
    sendWs({serverContent:{turnComplete:true}});
    sendWs({serverContent:{inputTranscription:{text:'Weiter'}}});
  });
  assert.ok(await page.evaluate(()=>audioStops>0));await end.click();await mic.waitFor();
  assert.deepEqual(await page.evaluate(()=>saved[1].messages.map(m=>m.text)),['Hallo','Guten Tag','Weiter']);
  await mic.click();await page.getByRole('button',{name:'录音转文字',exact:true}).click();await waitStatus('正在录音');
  await page.evaluate(()=>capture.port.onmessage({data:new Int16Array([1000,2000,2500]).buffer}));
  await end.click();await page.waitForFunction(()=>document.querySelector('textarea')?.value==='转写到了一个句子。');
  assert.equal(await page.evaluate(()=>saved.length),2);
  assert.deepEqual(errors,[]);
  console.log('Android voice UI checks passed: quiet hangup, microphone permission, mute, centering, transcripts, vendor handoff, interruption and dictation.');
}finally{await browser.close();server.close();}
