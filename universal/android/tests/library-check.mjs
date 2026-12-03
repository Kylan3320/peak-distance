// Cross-client exchange through the production Android library and desktop directory reader.
// Run with node universal/android/tests/library-check.mjs (Chrome, or set CHROME_PATH).
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { outputFiles } = await build({
  stdin: {
    contents:
      "import * as mobile from './universal/android/web/library'; import { answerPoint } from './universal/android/web/chat-record'; import { createFirefoxHandler } from './universal/android/web/firefox-commands'; import * as desktop from './lib/vault/fs'; Object.assign(window,{mobile,desktop,createFirefoxHandler,answerPoint});",
    resolveDir: root,
  },
  bundle: true,
  alias: { '@': root },
  loader: { '.css': 'empty' },
  format: 'iife',
  write: false,
  logLevel: 'silent',
});
const styles = await Promise.all(
  [
    '../../../shared/tokens.css',
    '../../demos/workspace.css',
    '../../demos/cinema/journey.css',
    '../web/library.css',
  ].map((p) => readFile(new URL(p, import.meta.url), 'utf8')),
);
const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(
    '<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width"><style>' +
      styles.join('\n') +
      '</style><div id="app"><main class="app-page"></main></div>',
  );
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  async function start(oldFiles) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript({ content: outputFiles[0].text });
    const page = await ctx.newPage();
    await page.goto('http://127.0.0.1:' + server.address().port);
    if (oldFiles) await page.evaluate(async (files) => {
      const old = mobile.readLibraryFiles(files);
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('peak-distance-mobile-library', 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('books').put({...old, chats: new Map()}, 'current');
          const chats = request.result.createObjectStore('chats', {keyPath:'id'});
          for (const chat of old.chats.values()) chats.put(chat);
        };
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
    }, oldFiles);
    await mount(page);
    return page;
  }
  async function mount(p) {
    await p.evaluate(async () => {
      window.lib = mobile.mountLibrary(document.querySelector('main'), {
        openSettings() {},
        openSource(item) {
          window.opened = item;
        },
        ask() {},
        notify() {},
        async call(method, payload) {
          if (method === 'library.file.prune') return {};
          if (method === 'library.file.store') {
            const bytes = Uint8Array.from(atob(payload.base64), char => char.charCodeAt(0));
            const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
            const id = Array.from(hash, b => b.toString(16).padStart(2,'0')).join('');
            (window.assets ??= {})[id] = payload.base64;
            return {id,name:payload.name,mime:payload.mime,size:bytes.length};
          }
          if (method === 'library.file.read') return {base64:window.assets[payload.id]};
          if (method === 'library.file.save') return {saved:!!window.assets[payload.id]};
          if (method === 'library.export') {
            window.files = payload.files;
            return { folder: 'test' };
          }
          if (window.newSave) await lib.saveSentence(window.newSave);
          return window.files ? { files: window.files } : {};
        },
      });
      await lib.ready;
      lib.show();
    });
  }
  const a = await start();
  assert.match(await a.locator('main').innerText(), /还没有收藏生词/);
  const lesson = {
    title: 'Library test',
    videoId: '1234567890a',
    trackId: 'track-en',
    trackLang: 'en',
    trackKind: 'manual',
  };
  const first = {
    ...lesson,
    startMs: 3500,
    endMs: 6200,
    text: 'A word in context.',
    word: 'word',
    definition: '词',
    translation: '语境中的词。',
  };
  const other = { ...first, startMs: 8100, endMs: 10400, text: 'The second word.' };
  await a.evaluate(
    async ([one, two]) => {
      await Promise.all([lib.saveWord(one), lib.saveSentence(one), lib.saveWord(two)]);
      await lib.saveWord(one);
      const source = {
        sourceType: 'youtube',
        sourceKey: 'yt:' + one.videoId,
        title: one.title,
        url: 'https://www.youtube.com/watch?v=' + one.videoId,
        video: { videoId: one.videoId, trackId: one.trackId, trackLang: 'en', trackKind: 'manual' },
      };
      const blocks = [{ id: 'p1', text: one.text, startMs: one.startMs, endMs: one.endMs }];
      const messages = [
        {
          id: 'q',
          role: 'user',
          text: 'Why?',
          turnId: 'turn',
          snapshotVersion: 1,
          quote: { blockIds: ['p1'] },
          at: 1000,
        },
        {
          id: 'a',
          role: 'assistant',
          text: 'A recorded explanation [p1]',
          turnId: 'turn',
          state: 'done',
          at: 2000,
        },
      ];
      await lib.saveChat({
        id: 'chat1',
        title: 'A question',
        source,
        sourceKey: source.sourceKey,
        activeSnapshotVersion: 1,
        snapshots: [{ source, blocks, version: 1, createdAt: 1000, label: 'Timed cue' }],
        messages,
        updatedAt: 2000,
      });
      await lib.savePoint({
        id: 'chat1:a',
        title: 'Why?',
        body: messages[1].text,
        source,
        language: 'en',
        quotes: blocks,
        origin: { chatId: 'chat1', messageId: 'a' },
        createdAt: 2000,
        updatedAt: 2000,
      });
      await lib.setPreference({ defaultComprehensionLang: 'fr', comprehensionOverrides: { ja: 'en' } });
    },
    [first, other],
  );
  await a.reload();
  await mount(a);
  assert.equal(await a.evaluate((item) => lib.hasWord(item) && lib.hasSentence(item), first), true);
  assert.equal(await a.evaluate((id) => lib.forVideo(id).length, lesson.videoId), 3);
  await a.getByRole('button', { name: 'word', exact: true }).click();
  assert.equal(await a.locator('.book-context').count(), 2);
  assert.equal(await a.getByRole('button', { name: '播放词语发音' }).count(), 0);
  assert.equal(
    await a.locator('.book-expression').evaluate((el) => getComputedStyle(el).fontSize),
    '22px',
  );
  await a.getByRole('button', { name: /Library test.*0:03/ }).click();
  assert.equal(await a.evaluate(() => window.opened.endMs), 6200);
  await a.getByRole('button', { name: '搜索收藏' }).click();
  await a.getByRole('searchbox').fill('unmatched search');
  assert.match(await a.locator('main').innerText(), /没有匹配的收藏/);
  await a.getByRole('button', { name: '收起搜索' }).click();
  assert.equal(await a.locator('.book-context').count(), 2);
  const files = await a.evaluate(async () => {
    await lib.exportLibrary();
    return window.files;
  });
  assert.equal(Object.keys(files).filter((p) => p.startsWith('对话/')).length, 1);
  assert.match(Object.entries(files).find(([p]) => p.startsWith('对话/'))[1], /\[材料 v1\]\(/);
  assert.ok(
    await a.evaluate(async () => {
      try {
        await lib.restoreLibrary();
      } catch (e) {
        return e.message.includes('空学习库');
      }
    }),
  );
  // Edit in Obsidian, then let the actual desktop scanner read the Android folder through OPFS.
  files['生词本.md'] = files['生词本.md']
    .replace('status: saved', 'status: known\ncustom: retained')
    .replace('### 我的笔记\n', '### 我的笔记\n外部词条笔记\n');
  files['句子.md'] += '\n### 我的笔记\n外部原句笔记\n';
  const chat = Object.keys(files).find((p) => p.startsWith('对话/'));
  files[chat] += '\n外部对话笔记\n';
  const renamed = '对话/2026/' + chat.slice(3);
  files[renamed] = files[chat];
  delete files[chat];
  const desktopRead = await a.evaluate(async (files) => {
    const root = await navigator.storage.getDirectory();
    for (const [path, text] of Object.entries(files)) {
      const parts = path.split('/');
      let dir = root;
      for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name, { create: true });
      const fh = await dir.getFileHandle(parts.at(-1), { create: true }),
        out = await fh.createWritable();
      await out.write(text);
      await out.close();
    }
    const s = await desktop.scanVault(root);
    return {
      broken: s.broken,
      words: s.vocab,
      sentences: s.sentences,
      points: s.knowledge,
      materials: s.materials.length,
      chats: s.chats.length,
      pref: s.preference,
    };
  }, files);
  assert.deepEqual(desktopRead.broken, []);
  assert.equal(desktopRead.words[0].record.contexts.length, 2);
  assert.equal(desktopRead.words[0].record.status, 'known');
  assert.equal(desktopRead.words[0].note, '外部词条笔记');
  assert.equal(desktopRead.sentences[0].record.endMs, 6200);
  assert.equal(desktopRead.points[0].record.origin.messageId, 'a');
  assert.deepEqual([desktopRead.materials, desktopRead.chats], [1, 1]);
  assert.equal(desktopRead.pref.defaultComprehensionLang, 'fr');
  const upgraded = await start(files);
  const existing = await upgraded.evaluate(async (item) => {
    const before = lib.wordRecord(item);
    await lib.saveWord(item, 'upgrade-resend');
    await lib.removeWord(item);
    await lib.saveWord(item, 'upgrade-resend');
    return {
      status: before.status, note: before.note, conversations: lib.listChats().length,
      context: lib.hasWordContext(item), sibling: lib.wordRecord(item).contexts.length,
      language: lib.preference().defaultComprehensionLang,
    };
  }, first);
  assert.deepEqual(existing, { status:'known', note:'外部词条笔记', conversations:1, context:false, sibling:1, language:'fr' });
  async function legacySentences(ids) {
    const selectedFiles = ids ? await a.evaluate(({ files, ids }) => {
      const old = mobile.readLibraryFiles(files);
      const [original] = old.sentence.values(), note = old.documents.sentence.get(original.id);
      old.sentence.clear();
      old.documents.sentence.clear();
      for (const id of ids) {
        old.sentence.set(id, { ...original, id });
        old.documents.sentence.set(id, note);
      }
      return mobile.writeLibraryFiles(old);
    }, {files, ids}) : files;
    return start(selectedFiles);
  }
  for (const oldIds of [null, ['user-defined-sentence'], ['first-custom', 'second-custom']]) {
    const page = await legacySentences(oldIds);
    const result = await page.evaluate(async (item) => {
      const handle = createFirefoxHandler(lib);
      const snapshot = { ...item, from:0, to:item.text.length, uniqueLegacyCue:true };
      const send = (id,kind,item) => handle({id,kind,item});
      const savedIds = () => lib.forVideo(item.videoId).filter(i => !i.word).map(i => i.id);
      const beforeIds = savedIds();
      const read = (await send('query','state',snapshot)).data.sentence;
      const ambiguous = (await send('other','state',{...snapshot,uniqueLegacyCue:false})).data.sentence;
      const unrelated = await Promise.all([{trackId:'different'}, {startMs:9}, {text:'Different.'}].map(
        async (override,n) => (await send('different-' + n,'state',{...snapshot,...override})).data.sentence));
      const receipt = await send('save-old','saveSentence',{...snapshot,translation:'新译文'});
      const afterIds = savedIds();
      await lib.exportLibrary();
      const text = window.files['句子.md'];
      await lib.removeSentence(snapshot);
      const repeated = await send('save-old','saveSentence',snapshot);
      return {beforeIds,afterIds,read,ambiguous,unrelated,status:receipt.status,text,replayed:repeated.data.sentence};
    }, first);
    const unique = !oldIds || oldIds.length === 1;
    assert.equal(result.read,unique);
    assert.equal(result.ambiguous,false);
    assert.deepEqual(result.unrelated,[false,false,false]);
    assert.equal(result.status,'saved');
    if (unique) assert.deepEqual(result.afterIds,result.beforeIds);
    else assert.equal(result.afterIds.length,result.beforeIds.length+1);
    assert.match(result.text,/外部原句笔记/);
    assert.match(result.text,/新译文/);
    assert.equal(result.replayed,false);
    await page.context().close();
  }
  const b = await start();
  assert.equal(await b.evaluate(() => lib.restoreLibrary()), '');
  const material = Object.keys(files).find((p) => p.startsWith('材料/'));
  const incomplete = { ...files };
  delete incomplete[material];
  assert.match(
    await b.evaluate(async (f) => {
      window.files = f;
      try {
        await lib.restoreLibrary();
      } catch (e) {
        return e.message;
      }
    }, incomplete),
    /材料/,
  );
  assert.equal(await b.evaluate(() => lib.listChats().length), 0);
  assert.equal(
    await b.evaluate(async (f) => {
      window.files = f;
      return lib.restoreLibrary();
    }, files),
    '学习库已恢复',
  );
  const restored = await b.evaluate(
    (id) => ({
      source: lib.forVideo(id).find((i) => i.word && i.startMs === 3500),
      chat: lib.listChats()[0],
      note: lib.chatNotes('chat1'),
      point: lib.hasPoint('chat1:a'),
      pref: lib.preference(),
    }),
    lesson.videoId,
  );
  assert.equal(restored.source.endMs, first.endMs);
  assert.equal(restored.source.translation, first.translation);
  assert.equal(restored.chat.snapshots[0].blocks[0].text, first.text);
  assert.equal(restored.chat.messages[0].quote.blockIds[0], 'p1');
  assert.equal(restored.note, '外部对话笔记');
  assert.equal(restored.pref.comprehensionOverrides.ja, 'en');
  assert.equal(restored.point, true);
  await b.getByRole('button', { name: '句子', exact: true }).click();
  assert.match(await b.locator('main').innerText(), /外部原句笔记/);
  const projected = await b.evaluate(async () => {
    await lib.exportLibrary();
    return window.files;
  });
  assert.match(projected['生词本.md'], /custom: retained/);
  assert.match(projected['句子.md'], /外部原句笔记/);
  assert.match(projected[renamed], /外部对话笔记/);
  assert.match(projected[renamed], /\(\.\.\/\.\.\//);
  assert.equal(
    JSON.parse(projected['.peak-distance/identity.json']).vaultId,
    JSON.parse(files['.peak-distance/identity.json']).vaultId,
  );
  const kept = await b.evaluate(
    async ([one, two]) => {
      await lib.removeWord(one);
      const oneLeft = lib.hasWord(one) && !lib.hasWordContext(one) && lib.hasWordContext(two);
      await lib.removeWord(two);
      await lib.exportLibrary();
      const word = mobile.readLibraryFiles(window.files).vocab.get('en::word');
      return {
        oneLeft,
        any: lib.hasWord(two),
        contexts: word.contexts.length,
        status: word.status,
        note: word.note,
        points: lib.pointsForVideo(one.videoId),
        otherPoints: lib.pointsForVideo('alternate'),
      };
    },
    [first, other],
  );
  assert.equal(kept.oneLeft, true);
  assert.equal(kept.any, true);
  assert.deepEqual([kept.contexts, kept.status, kept.note], [0, 'known', '外部词条笔记']);
  assert.deepEqual(
    [kept.points[0].id, kept.points[0].item.startMs, kept.points[0].item.endMs, kept.otherPoints.length],
    ['chat1:a', 3500, 6200, 0],
  );
  await b.evaluate((item) => lib.openWord(item), first);
  assert.match(await b.locator('main').innerText(), /外部词条笔记/);
  await b.getByRole('button', { name: '删除词条', exact: true }).click();
  await b.getByRole('button', { name: '保留', exact: true }).click();
  assert.equal(await b.evaluate((item) => lib.hasWord(item), first), true);
  await b.getByRole('button', { name: '删除词条', exact: true }).click();
  await b.getByRole('button', { name: '确认删除', exact: true }).click();
  await b.waitForFunction((item) => !lib.hasWord(item), first);
  const rangeIds = await b.evaluate(async (item) => {
    const a = { ...item, from: 0, to: 4, uniqueLegacyCue:false },
      b = { ...item, from: 5, to: 9, uniqueLegacyCue:false };
    const legacyUnique = lib.matchSentences([a])[0];
    const ambiguous = lib.matchSentences([a, b]);
    await Promise.all([lib.saveSentence(a), lib.saveSentence(b)]);
    const saved = lib.matchSentences([a, b]);
    const positions = lib
      .forVideo(item.videoId)
      .filter((i) => i.from !== undefined)
      .map((i) => [i.from, i.to, i.id]);
    const both = [lib.hasSentence(a), lib.hasSentence(b)];
    await lib.removeSentence(a);
    return {
      legacyUnique,
      ambiguous,
      saved,
      both,
      positions,
      remaining: [lib.hasSentence(a), lib.hasSentence(b), lib.hasSentence(item)],
    };
  }, first);
  assert.ok(rangeIds.legacyUnique);
  assert.deepEqual(rangeIds.ambiguous, [null, null]);
  assert.deepEqual(rangeIds.both, [true, true]);
  assert.deepEqual(rangeIds.remaining, [false, true, true]);
  assert.notEqual(rangeIds.saved[0], rangeIds.saved[1]);
  assert.deepEqual(
    rangeIds.positions.sort((a, b) => a[0] - b[0]),
    [
      [0, 4, rangeIds.saved[0]],
      [5, 9, rangeIds.saved[1]],
    ],
  );
  const late = await b.evaluate(async (original) => {
    const item = { ...original, word: 'later', definition: undefined };
    const result = { kind: 'translation', source: 'google-gtx', text: '迟到的释义' };
    const filled = { ...item, result, definition: result.text };
    const hasResult = () =>
      lib.forVideo(item.videoId).find((s) => s.word === 'later')?.result?.text ?? null;
    await lib.saveWord(item);
    await lib.fillWord(filled, 'previous-library');
    const unrelated = hasResult();
    await lib.fillWord(filled, lib.identity());
    const same = hasResult();
    await lib.removeWord(item);
    await lib.fillWord(filled, lib.identity());
    return [unrelated, same, lib.hasWordContext(item), lib.hasWord(item)];
  }, first);
  assert.deepEqual(late, [null, '迟到的释义', false, true]);
  // Restore a vault created by the desktop writer itself, with no Android metadata.
  const fromDesktop = await a.evaluate(async () => {
    const parent = await navigator.storage.getDirectory();
    const root = await parent.getDirectoryHandle('desktop-only', { create: true });
    await desktop.ensureVault(root);
    await desktop.writeVocabToVault(root, {
      id: 'en::read',
      language: 'en',
      expression: 'read',
      status: 'learning',
      forms: ['reading'],
      createdAt: 10,
      updatedAt: 11,
      note: '网页笔记',
      contexts: [
        {
          sentence: 'We read a paper.',
          url: 'https://example.org/read',
          title: 'Paper',
          sourceType: 'web',
          video: null,
          createdAt: 10,
          definition: '阅读',
        },
      ],
    });
    const files = {};
    async function list(dir, prefix) {
      for await (const [name, h] of dir) {
        if (h.kind === 'directory') await list(h, prefix + name + '/');
        else files[prefix + name] = await (await h.getFile()).text();
      }
    }
    await list(root, '');
    return files;
  });
  const d = await start();
  fromDesktop['对话/个人备忘.md'] = '# 今天的备忘\n';
  assert.equal(
    await d.evaluate(async (f) => {
      window.files = f;
      return lib.restoreLibrary();
    }, fromDesktop),
    '学习库已恢复',
  );
  assert.deepEqual(
    await d.evaluate(async () => {
      await lib.exportLibrary();
      return [lib.listChats().length, window.files['对话/个人备忘.md']];
    }),
    [0, '# 今天的备忘\n'],
  );
  await d.getByRole('button', { name: 'read', exact: true }).click();
  assert.match(await d.locator('main').innerText(), /网页笔记/);
  await d.getByRole('button', { name: 'Paper', exact: true }).click();
  assert.equal(await d.evaluate(() => window.opened.url), 'https://example.org/read');
  // A collection made while the SAF chooser is open survives a concurrent restore.
  const c = await start();
  const outcome = await c.evaluate(
    async ({ files, item }) => {
      window.files = files;
      window.newSave = item;
      try {
        await lib.restoreLibrary();
      } catch (e) {
        return [e.message, lib.hasSentence(item), lib.listChats().length];
      }
    },
    { files, item: other },
  );
  assert.match(outcome[0], /空学习库/);
  assert.deepEqual(outcome.slice(1), [true, 0]);

  const archive = await start();
  const turn = {...first, conversationId:'ff-1', messageId:'late', question:'Late?', answer:'Second answer [p2]', createdAt:400};
  const history = await archive.evaluate(async item => {
    const handle = createFirefoxHandler(lib);
    const send = (id,kind,item) => handle({id,kind,item});
    await send('late','archiveTurn',item);
    const stale = lib.listChats()[0];
    const earlier = {...item,messageId:'early',question:'First?',answer:'First answer [p1]',createdAt:300,
      word:undefined,text:'Another cue',startMs:1000,endMs:2600};
    const duplicates = await Promise.all(['early1','early2'].map(id => send(id,'archiveTurn',earlier)));
    let staleError = '';
    try { await lib.saveChat(stale); } catch (e) { staleError = e.message; }
    await send('late-point','savePoint',item);
    await lib.exportLibrary();
    const copy = mobile.readLibraryFiles(window.files);
    const chat = copy.chats.get(item.conversationId);
    const active = chat.snapshots.find(s => s.version === chat.activeSnapshotVersion);
    const questions = chat.messages.filter(m => m.role === 'user');
    const point = [...copy.knowledge.values()][0];
    return {
      title:chat.title,answers:chat.messages.filter(m => m.role === 'assistant').map(m => [m.id,m.text,m.at]),
      references:questions.map(q => chat.snapshots.find(s => s.version === q.snapshotVersion).blocks.map(b => [b.id,b.text,b.startMs])),
      quotes:point.quotes.map(q => [q.id,q.text,q.startMs]),active:active.blocks[0].text,
      duplicateStatus:duplicates.map(r => r.status),staleError,
    };
  },turn);
  assert.deepEqual(history.answers,[['early','First answer [p1]',300],['late','Second answer [p2]',400]]);
  assert.equal(history.title,'First?');
  assert.equal(history.active,first.word);
  assert.deepEqual(history.references,[[['p1','Another cue',1000]],[['p1',first.word,3500],['p2',first.text,3500]]]);
  assert.deepEqual(history.quotes,history.references[1]);
  assert.deepEqual(history.duplicateStatus,['saved','saved']);
  assert.match(history.staleError,/对话已更新/);
  const deletedFiles = await archive.evaluate(async item => {
    await lib.removePoint('answer-ff-1-late');
    const handle = createFirefoxHandler(lib);
    const save = await handle({id:'late-point',kind:'savePoint',item});
    if (save.status !== 'saved' || save.data.point) throw Error('Deleted point reappeared');
    const newSave = await handle({id:'deliberate-new-save',kind:'savePoint',item});
    if (!newSave.data.point) throw Error('Could not save point again');
    await lib.removePoint('answer-ff-1-late');
    await lib.removeChat(item.conversationId);
    await lib.exportLibrary();
    return window.files;
  },turn);
  const afterRestore = await start(deletedFiles);
  for (const page of [archive,afterRestore]) {
    const replay = await page.evaluate(async item => {
      const handle = createFirefoxHandler(lib);
      const replies = await Promise.all(['late','resent','followup'].map(id => handle({
        id,kind:'archiveTurn',item:{...item,messageId:id === 'followup' ? 'new-followup' : item.messageId},
      })));
      const point = await handle({id:'other-save',kind:'savePoint',item});
      return [lib.listChats().length,replies.map(r => r.status),point.status,point.data.point];
    },turn);
    assert.deepEqual(replay,[0,['saved','saved','saved'],'saved',false]);
  }
  const detected = await afterRestore.evaluate(async () => {
    const handle = createFirefoxHandler(lib);
    const item = {title:'混合语言',url:'https://example.org/mixed',text:'Weather changes.',lang:'zh-Hans',targetLang:'zh-Hans',languageEvidence:'element'};
    const send = (id,data,kind = 'saveSentence') => handle({id,kind,item:data});
    await send('original-only',item);
    const original = lib.selectionPoint(item,item.targetLang);
    const result = {...item,detectedLang:'en',translation:'天气会变。',translationService:'ai:openai'};
    const mismatches = await Promise.all([
      {text:'Different.'},{url:'https://example.org/another'},{targetLang:'fr'},
    ].map((different,i) => send('other-' + i,{...result,...different},'enrichSelection')));
    await send('with-translation',result,'enrichSelection');
    const updated = lib.selectionPoint(item,item.targetLang);
    const legacy = {...item,languageEvidence:undefined};
    await send('old-client',legacy);
    await lib.exportLibrary();
    const copy = mobile.readLibraryFiles(window.files);
    await lib.removePoint(updated.id);
    const replays = await Promise.all(['with-translation','after-deletion'].map(id => send(id,result,'enrichSelection')));
    const post = {...item,url:'https://x.com/u/status/12345'};
    await send('post',post);
    await send('post-fill',{...post,translation:'帖子译文',translationService:'google-gtx'},'enrichSelection');
    return {
      idMatches:original.id === updated.id, count:copy.knowledge.size, mode:updated.origin.sourceMode,
      service:updated.origin.service,language:updated.language,translation:updated.origin.translation,
      legacy:lib.selectionPoint(legacy,item.targetLang).origin.sourceMode,
      skipped:[...mismatches,...replays].every(r => r.status === 'saved' && !r.data.sentence),
      post:lib.selectionPoint(post,post.targetLang).origin.translation,
    };
  });
  assert.deepEqual(detected,{idMatches:true,count:2,mode:'auto',service:'ai:openai',language:'en',
    translation:'天气会变。',legacy:'zh-Hans',skipped:true,post:'帖子译文'});
  const origin = await start(files);
  const pair = await origin.evaluate(async () => {
    const file = await lib.storeFile({name:'sales.csv',mime:'text/csv',base64:btoa('name,amount\nA,41')});
    const plot = await lib.storeFile({name:'plot.png',mime:'image/png',base64:'iVBORw0KGgo='});
    const chat = {id:'plain', title:'实际计算', source:null, sourceKey:null, activeSnapshotVersion:null,
      snapshots:[], updatedAt:444, messages:[
        {id:'question',role:'user',turnId:'t',at:443,text:'Compare figures.',files:[file],agent:{mode:'analysis',provider:'openai',fileIds:[file.id]}},
        {id:'answer',role:'assistant',state:'done',turnId:'t',at:444,text:'A rose by 41. Private rest of the conversation.',
          files:[plot],sources:[{kind:'file',id:file.id,title:file.name,location:'A2'}],
          searchSuggestions:'<style>li{display:block}</style>\n<a href="https://example.org/search">Search</a>'},
      ]};
    await lib.saveChat(chat);
    const point = answerPoint(chat,'answer',{start:0,end:'A rose by 41.'.length});
    await lib.savePoint(point);
    const words = await lib.lookup('library', '外部词条笔记', 'plain');
    const hits = await lib.lookup('chats', 'figures', 'chat1');
    const own = await lib.lookup('chats', 'figures', 'plain');
    const opened = lib.openLearning(words[0].source.id) && document.querySelector('.book-expression[aria-expanded=true]')?.textContent === 'word';
    await lib.exportLibrary('usage', {active:'openai', theme:'classic', uiLanguage:'ja',apiKey:'key-PRIVATE',
      grants:{web:true},pairingCode:'pair-PRIVATE',profiles:{openai:{model:'chosen',apiKey:'key-PRIVATE',baseUrl:'https://private.test',reasoningEffort:'high'},custom:{model:'bad?value'}}});
    const usage = window.files;
    await lib.removeChat('plain');
    await lib.exportLibrary('learning');
    return {learning:window.files,usage,pointId:point.id,assets:window.assets,file,plot,opened,own,hits};
  });
  assert.equal(pair.opened,true);
  assert.deepEqual(pair.own,[]);
  assert.deepEqual(pair.hits[0].source,{kind:'chat',id:'question',title:'实际计算',location:'plain',quote:'Compare figures.'});
  assert.match(pair.learning['知识点.md'],/A rose by 41\./);
  assert.match(pair.learning['知识点.md'],/Compare figures\./);
  assert.match(pair.learning['知识点.md'],/sales\.csv · A2/);
  assert.doesNotMatch(JSON.stringify(pair.learning),/Private rest|对话\/|材料\/|iVBOR|偏好\.md/);
  assert.doesNotMatch(JSON.stringify(pair.usage),/key-PRIVATE|pair-PRIVATE|private\.test|grants|bad\?value|生词本\.md|知识点\.md|外部词条笔记/);
  const desktopLearning = await origin.evaluate(async files => {
    const root = await navigator.storage.getDirectory();
    for (const [path,text] of Object.entries(files)) {
      const parts = path.split('/');
      let dir = root;
      for (const name of parts.slice(0,-1)) dir = await dir.getDirectoryHandle(name,{create:true});
      const handle = await dir.getFileHandle(parts.at(-1),{create:true});
      const out = await handle.createWritable(); await out.write(text); await out.close();
    }
    const scan = await desktop.scanVault(root);
    return {broken:scan.broken, points:scan.knowledge.map(k => k.record), chats:scan.chats.length};
  },pair.learning);
  assert.deepEqual(desktopLearning.broken,[]);
  assert.equal(desktopLearning.chats,0);
  assert.equal(desktopLearning.points.find(k => k.id === pair.pointId).source.sourceType,'chat');
  const apply = (p,kind,backup) => p.evaluate(async ([kind,backup]) => {
    window.files = backup;
    try { return await lib.restoreLibrary(kind); } catch (error) { return error.message; }
  }, [kind,backup]);
  const target = await start();
  assert.match(await apply(target,'usage',pair.learning),/使用数据备份/);
  const missingContexts = {...pair.learning};
  delete missingContexts['.peak-distance/word-contexts.json'];
  assert.match(await apply(target,'learning',missingContexts),/备份缺少文件.*word-contexts/);
  assert.equal(await target.evaluate(() => lib.listChats().length),0);
  const before = await target.evaluate(async item => {await lib.saveSentence(item); return lib.identity();},other);
  const corrupted = structuredClone(pair.usage);
  delete corrupted[Object.keys(corrupted).find(path => path.startsWith('对话/') && corrupted[path].includes('id: plain'))];
  assert.match(await apply(target,'usage',corrupted),/备份缺少文件/);
  assert.equal(await target.evaluate(() => lib.pendingPreferences()),null);
  assert.equal(await target.evaluate(() => lib.listChats().length),0);
  assert.equal(await apply(target,'usage',pair.usage),'使用数据已恢复');
  assert.match(await apply(target,'usage',pair.usage),/现有记录已保留/);
  const recovered = await target.evaluate(async ({assets,file,item}) => {
    window.assets = assets;
    const chat = lib.listChats().find(c => c.id === 'plain');
    const copy = await lib.readFile(chat.messages[0].files[0].id);
    const saved = await lib.saveFile(chat.messages[1].files[0].id);
    return {copy, saved, file, refs:chat.messages[1].sources, widget:chat.messages[1].searchSuggestions, op:chat.messages[0].agent,
      prefs:lib.pendingPreferences(), learned:lib.hasSentence(item),vault:lib.identity()};
  },{assets:pair.assets,file:pair.file,item:other});
  assert.equal(recovered.copy.base64,pair.assets[pair.file.id]);
  assert.equal(recovered.saved,true);
  assert.equal(recovered.refs[0].id,pair.file.id);
  assert.equal(recovered.widget,'<style>li{display:block}</style>\n<a href="https://example.org/search">Search</a>');
  assert.deepEqual(recovered.op.fileIds,[pair.file.id]);
  assert.equal(recovered.learned,true);
  assert.equal(recovered.vault,before);
  assert.deepEqual(recovered.prefs,{active:'openai',theme:'classic',uiLanguage:'ja',profiles:{openai:{model:'chosen',reasoningEffort:'high'}}});
  // Recover a committed but not yet applied preference update after web process interruption.
  await target.reload(); await mount(target);
  assert.deepEqual(await target.evaluate(() => lib.pendingPreferences()),recovered.prefs);
  await target.evaluate(() => lib.confirmPreferencesApplied());
  assert.equal(await target.evaluate(() => lib.pendingPreferences()),null);

  const split = await start();
  // Choose one category of the real pre-split exchange folder, including renamed conversation and notes.
  assert.equal(await apply(split,'usage',files),'使用数据已恢复');
  const oldChats = await split.evaluate(() => lib.listChats());
  assert.equal(oldChats.length,1);
  assert.equal(await split.evaluate(item => lib.hasWord(item),first),false);
  const v1 = {...pair.learning};
  v1['.peak-distance/backup.json'] = JSON.stringify({version:1,kind:'learning'});
  assert.equal(await apply(split,'learning',v1),'学习数据已恢复');
  assert.deepEqual(await split.evaluate(() => lib.listChats()),oldChats);
  assert.equal(await split.evaluate(id => lib.hasPoint(id),pair.pointId),true);
  assert.match(await apply(split,'learning',files),/现有记录已保留/);
  assert.equal(await split.evaluate(() => lib.preference().defaultComprehensionLang),'fr');
  const racing = await start();
  await racing.evaluate(item => { window.newSave = item; },other);
  assert.match(await apply(racing,'learning',files),/现有记录已保留/);
  assert.equal(await racing.evaluate(item => lib.hasSentence(item),other),true);
  assert.equal(await racing.evaluate(item => lib.hasWord(item),first),false);
  const learnOnly = await start();
  assert.equal(await apply(learnOnly,'learning',files),'学习数据已恢复');
  assert.equal(await learnOnly.evaluate(item => lib.hasWordContext(item),first),true);
  assert.equal(await learnOnly.evaluate(() => lib.listChats().length),0);
  console.log('Android library: desktop exchange, old database migration, independent backups, interrupted restores, scoped lookups, message files, excerpts and Firefox replay passed.');
} finally {
  await browser?.close();
  server.close();
}
