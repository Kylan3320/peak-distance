// The origin is the extension's own document so the local WASM and model work
// independently of the video's content security policy.
window.addEventListener('message', event => {
  const sourceAllowed = event.source === parent || event.source === null;
  const originAllowed = /^https:\/\/(?:m\.|www\.)?youtube\.com$/.test(event.origin) || event.origin === location.origin;
  if (!sourceAllowed || !originAllowed) return;
  const port = event.ports[0], passages: unknown = event.data;
  if (!port || !Array.isArray(passages) || !passages.length || passages.length > 20_000 ||
      passages.some(p => typeof p !== 'string') || passages.reduce((n, p) => n + p.length, 0) > 2_000_000) return;
  const worker = new Worker('subtitle-segmentation/worker.js');
  const stop = () => { worker.terminate(); port.close(); };
  port.onmessage = stop;
  worker.onmessage = e => { port.postMessage(e.data.results ?? []); stop(); };
  worker.onerror = () => { port.postMessage([]); stop(); };
  worker.postMessage(passages);
}, { once: true });
