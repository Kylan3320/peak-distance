const frame=document.querySelector('iframe');
function selectScene() {
  const scene=['#history','#model','#settings'].includes(location.hash)?location.hash:'#history';
  const url=new URL('ui/index.html', location.href);
  url.searchParams.set('scene',scene.slice(1));
  frame.src=url.href;
}
window.addEventListener('hashchange',selectScene);
selectScene();
