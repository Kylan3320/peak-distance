const $=s=>document.querySelector(s);
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const easing='cubic-bezier(.2,.75,.25,1)';
function move(node,frames,duration=190){
  if(node && !reduced.matches) return node.animate(frames,{duration,easing});
}

export function installSettings(icon){
  const settings=$('#settings'), head=settings.querySelector('.dialog-heading');
  const back=head.querySelector('button');
  back.innerHTML=icon('back');back.setAttribute('aria-label','返回学习库');back.title='返回学习库';
  head.prepend(back);$('#preferences-title').textContent='学习偏好';
  const preferences=$('#preferences-title').closest('section'), body=settings.querySelector('.settings-body');
  body.prepend(preferences);
  const receiver=$('#receiver-status');
  const status=()=>receiver.dataset.running=String(receiver.textContent==='正在接收');
  new MutationObserver(status).observe(receiver,{childList:true,subtree:true,characterData:true});
  status();
  const select=$('#target-language'), old=select.closest('label');
  const language=document.createElement('details');
  language.className='languageSetting';language.name='settings-disclosure';
  language.innerHTML='<summary class="settings-row"><span>释义和译文的默认语言</span><span class="languageValue"></span>'+icon('expand')+'</summary>'+
    '<div class="languageBody"><p>收藏内容没有指定目标语言时使用。</p><label class="languageSearch">'+icon('search')+
    '<input type="search" placeholder="搜索语言" aria-label="搜索语言" autocomplete="off"></label><div class="languageList" role="group" aria-label="选择语言"></div></div>';
  old.replaceWith(language);language.after(select);select.hidden=true;
  const search=language.querySelector('input'), list=language.querySelector('.languageList');
  const chinese=new Intl.DisplayNames('zh-Hans',{type:'language'});
  const label=tag=>tag==='zh'?'中文（不限简繁）':chinese.of(tag);
  const autonym=tag=>new Intl.DisplayNames(tag,{type:'language'}).of(tag);
  function display(){
    const value=select.value;
    language.querySelector('.languageValue').textContent=value?label(value):'';
    if(!language.open) return;
    const term=search.value.trim().toLocaleLowerCase();
    const options=[...select.options].map(o=>o.value);
    const primary=['zh-Hans','zh-Hant','en','ja','ko','fr','de'];
    const sorted=[...new Set([value,...primary,...options.filter(o=>o!=='zh'),'zh'])].filter(o=>options.includes(o));
    const matching=sorted.filter(tag=>[label(tag),autonym(tag),tag].some(x=>x.toLocaleLowerCase().includes(term)));
    const nodes=matching.map(tag=>{
      const b=document.createElement('button');
      b.type='button';b.dataset.lang=tag;b.setAttribute('aria-pressed',String(tag===value));
      const name=document.createElement('span');name.textContent=label(tag);
      b.append(name);
      if(!tag.startsWith('zh')){
        const local=document.createElement('small');local.lang=tag;local.textContent=autonym(tag);
        b.append(local);
      }
      if(tag===value)b.insertAdjacentHTML('beforeend',icon('check'));
      return b;
    });
    list.replaceChildren(...nodes);
    if(!nodes.length){const empty=document.createElement('p');empty.textContent='没有找到匹配的语言';list.append(empty);}
  }
  let choosing='';
  list.onclick=e=>{
    const button=e.target.closest('[data-lang]');if(!button || select.disabled)return;
    choosing=button.dataset.lang;select.value=choosing;
    select.dispatchEvent(new Event('change',{bubbles:true}));
  };
  new MutationObserver(()=>{
    if(choosing && !select.disabled){
      if(select.value===choosing){language.open=false;language.querySelector('summary').focus({preventScroll:true});}
      choosing='';
    }
    display();
  }).observe(select,{childList:true,attributes:true,attributeFilter:['disabled']});
  language.addEventListener('toggle',()=>{
    search.value='';display();list.scrollTop=0;
  });
  search.oninput=()=>{display();list.scrollTop=0;};
  language.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&language.open){
      e.preventDefault();e.stopPropagation();language.open=false;
      language.querySelector('summary').focus();
    }
  });
  settings.addEventListener('close',()=>language.open=false);
  settings.addEventListener('cancel',e=>{
    if(language.open){
      e.preventDefault();e.stopImmediatePropagation();
      language.open=false;language.querySelector('summary').focus();
    }
  },true);
  display();
  installDrawerGesture($('.pdc-history'));
  installBackNavigation(language);
}

function installDrawerGesture(drawer){
  drawer.tabIndex=-1;drawer.autofocus=true;
  let start=null,dragged=false;
  function settle(close=false){
    start=null;
    drawer.classList.remove('dragging');
    if(close)drawer.close();
    drawer.style.removeProperty('--drag-x');
    drawer.style.removeProperty('--shade');
  }
  drawer.addEventListener('pointerdown',e=>{
    dragged=false;start=null;
    if(!e.isPrimary||e.button!==0||e.clientX>drawer.getBoundingClientRect().right||e.target.closest('input'))return;
    start={id:e.pointerId,x:e.clientX,y:e.clientY};
  });
  drawer.addEventListener('pointermove',e=>{
    if(!start||e.pointerId!==start.id)return;
    const dx=Math.min(0,e.clientX-start.x),dy=Math.abs(e.clientY-start.y);
    if(!dragged && dy>10 && dy>-dx){start=null;return;}
    if(!dragged && -dx<10)return;
    if(!dragged){dragged=true;drawer.setPointerCapture(e.pointerId);drawer.classList.add('dragging');}
    drawer.style.setProperty('--drag-x',dx+'px');
    drawer.style.setProperty('--shade',Math.max(0,1+dx/drawer.clientWidth));
  });
  drawer.addEventListener('pointerup',e=>{
    if(start?.id===e.pointerId)settle(dragged && start.x-e.clientX>drawer.clientWidth*.23);
  });
  drawer.addEventListener('pointercancel',()=>settle());
  drawer.addEventListener('close',()=>{
    settle();
    if(document.activeElement===document.body && !document.querySelector('dialog[open]'))
      $('.pdc-page [data-action=history]')?.focus({preventScroll:true});
  });
  drawer.addEventListener('click',e=>{if(dragged){e.preventDefault();e.stopImmediatePropagation();dragged=false;}},true);
}

function installBackNavigation(language){
  const layer=()=>document.querySelector('dialog[open],.pdc-model-menu:not(.menuEcho)');
  // The browser's Back gesture should unwind the active layer as Android's
  // WebView back callback would. Keep at most one guard entry in this frame.
  let unwinding=false;
  function sync(){
    if(unwinding)return;
    if(layer()&&!history.state?.layer)history.pushState({layer:true},'');
    else if(!layer()&&history.state?.layer){unwinding=true;history.back();}
  }
  window.addEventListener('popstate',()=>{
    if(unwinding){unwinding=false;sync();return;}
    if(language.open){language.open=false;language.querySelector('summary').focus();}
    else if(layer())window.PD.back();
    sync();
  });
  new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['open'],subtree:true,childList:true});
}

export function animateControls(){
  const chat=$('.pdc-page');
  let previous=null,clicked='',speedButton=null,restoreModelFocus=false;
  chat.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&previous)restoreModelFocus=true;
  },true);
  chat.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(b?.dataset.action==='fast')speedButton=b;
    clicked=b?.dataset.model!==undefined?'[data-model][aria-pressed=true]':
      b?.dataset.effort!==undefined?'[data-effort][aria-pressed=true]':'';
  },true);
  function marker(parent,button,from,vertical){
    if(!parent||!button)return;
    const indicator=document.createElement('i');indicator.className='selectionInk';indicator.ariaHidden='true';
    parent.prepend(indicator);
    const dest=vertical?button.offsetTop:button.offsetLeft;
    Object.assign(indicator.style,{left:button.offsetLeft+'px',top:button.offsetTop+'px',width:button.offsetWidth+'px',height:button.offsetHeight+'px'});
    if(Number.isFinite(from)&&from!==dest)
      move(indicator,[{transform:(vertical?'translateY(':'translateX(')+(from-dest)+'px)'},{transform:'none'}],220);
    return dest;
  }
  const draw=()=>{
    if(speedButton&&!speedButton.isConnected){
      const next=chat.querySelector('[data-action=fast]');
      move(next?.querySelector('svg'),[{transform:'scale(.78) rotate(-9deg)'},{transform:'scale(1.1)'},{transform:'none'}],205);
      if(next)next.focus({preventScroll:true});speedButton=null;
    }
    const menu=chat.querySelector('.pdc-model-menu:not(.menuEcho)');
    if(menu===previous?.node||(!menu&&!previous))return;
    if(!menu){
      if(chat.getClientRects().length && !reduced.matches && !document.querySelector('dialog[open]')){
        const echo=previous.node;echo.classList.add('menuEcho');echo.inert=true;echo.ariaHidden='true';
        chat.querySelector('.pdc-composer')?.prepend(echo);
        move(echo,[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(5px) scale(.985)'}],115)?.finished.then(()=>echo.remove(),()=>echo.remove());
      }
      previous=null;
      if(restoreModelFocus){chat.querySelector('[data-action=models]')?.focus({preventScroll:true});restoreModelFocus=false;}
      return;
    }
    const list=menu.querySelector('.pdc-model-list'),active=list.querySelector('[data-model][aria-pressed=true]');
    const effort=menu.querySelector('[data-effort][aria-pressed=true]');
    if(previous)list.scrollTop=previous.scroll;
    const modelPos=marker(list,active,previous?.modelPos,true);
    const effortPos=marker(effort?.parentElement,effort,previous?.effortPos,false);
    if(!previous){
      move(menu,[{opacity:0,transform:'translateY(7px) scale(.975)'},{opacity:1,transform:'none'}],180);
      if(active && active.offsetTop+active.offsetHeight>list.clientHeight)list.scrollTop=active.offsetTop-list.clientHeight+active.offsetHeight;
    }
    previous={node:menu,modelPos,effortPos,scroll:list.scrollTop};
    list.onscroll=()=>{if(previous?.node===menu)previous.scroll=list.scrollTop;};
    if(clicked){menu.querySelector(clicked)?.focus({preventScroll:true});clicked='';}
  };
  new MutationObserver(draw).observe(chat,{childList:true,subtree:true});
  const resize=new ResizeObserver(()=>{
    if(!previous)return;
    const menu=previous.node;
    for(const marker of menu.querySelectorAll('.selectionInk')){
      const active=marker.parentElement.querySelector('[aria-pressed=true]');if(!active)continue;
      Object.assign(marker.style,{left:active.offsetLeft+'px',top:active.offsetTop+'px',width:active.offsetWidth+'px',height:active.offsetHeight+'px'});
    }
  });
  resize.observe(chat);
}
