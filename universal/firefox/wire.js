// A stopped receiver leaves its port available to other apps. Authenticate the reply
// and encrypt the command before sending anything to that port.
const learningWire = (() => {
  const utf8 = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
  function encode(bytes) {
    let raw = '';
    for (let i = 0; i < bytes.length; i += 8192)
      raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }
  function decode(text) {
    if (typeof text !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(text)) throw Error('无效的加密消息');
    return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  }
  function key(token) {
    return crypto.subtle.importKey('raw', decode(token), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async function seal(key, object, purpose) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(purpose) },
      key, utf8.encode(JSON.stringify(object)));
    return { iv: encode(iv), box: encode(new Uint8Array(cipher)) };
  }
  async function open(key, envelope, purpose) {
    const iv = decode(envelope.iv);
    if (iv.length !== 12) throw Error('无效的加密消息');
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(purpose) },
      key, decode(envelope.box));
    return JSON.parse(decoder.decode(bytes));
  }
  return { key, seal, open };
})();
