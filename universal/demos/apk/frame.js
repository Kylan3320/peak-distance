const frame=document.querySelector('iframe');
function selectScene() {
  const originalScene = ['#history','#model','#settings'].includes(location.hash) ? location.hash.slice(1) : 'history';
  const scene = frame.dataset.scene || originalScene;
  const url=new URL('ui/index.html', location.href);
  url.searchParams.set('scene',scene);
  if (frame.dataset.example) url.searchParams.set('example', frame.dataset.example);
  frame.src=url.href;
}
window.addEventListener('hashchange',selectScene);
selectScene();
