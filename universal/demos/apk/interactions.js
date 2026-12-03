export function installBackNavigation(){
  const layer=()=>document.querySelector('dialog[open],.pdc-model-menu:not(.menuEcho),.agent-tools:not(.menuEcho)');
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
    if(layer())window.PD.back();
    sync();
  });
  new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['open'],subtree:true,childList:true});
}
