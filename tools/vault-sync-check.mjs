// Real browser IndexedDB and production sync code share a disposable disk directory.
// Only the directory handle boundary is adapted here; OPFS handles and settings UI are covered by m11-vault-e2e.mjs.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
const modes = ['--vocab-note-only', '--dictionary-forms-only', '--collection-publication-only', '--chat-notes-only', '--chat-conflict-only', '--duplicate-chat-only', '--chat-deletion-and-ownership-only', '--preference-only', '--translation-only'];
const args = process.argv.slice(2);
const [mode] = args;
if (args.length > 1 || mode && !modes.includes(mode)) {
  const help = args.length === 1 && mode === '--help';
  console[help ? 'log' : 'error']('Usage: node tools/vault-sync-check.mjs [' + modes.join(' | ') + ']');
  process.exit(help ? 0 : 2);
}
const root = resolve(import.meta.dirname, "..");
const workspace = mkdtempSync(join(tmpdir(), "pd-vault-sync-"));
const directory = join(workspace, "shared");
mkdirSync(directory);
const contexts = [];
let editLegacyDuringBackup = false;
let editChatDuringDeletion = false;
let failDiskWritePath = null;
let editChatDuringMaterialWrite = null;
let diskWrites = [];
let afterDiskWrite = null;
let beforeDiskRead = null;
const bundle = await build({
  absWorkingDir: root,
  stdin: { contents: "export * from './lib/vault/sync'; export * from './lib/vault/records'; export * as db from './lib/db'; export * as format from './lib/vault/format'; export * as chatFormat from './lib/vault/chatFormat'; export * as files from './lib/vault/fs'; export {emptyChat} from './shared/chat'; export * as knowledge from './shared/knowledge';", resolveDir: root },
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  globalName: "Vault",
  plugins: [{ name: "directory-handle-boundary", setup(builder) {
    builder.onResolve({ filter: /^@\/lib\/db$/ }, (args) => /[/\\]vault[/\\](sync|fs)\.ts$/.test(args.importer) ? { path: args.path, namespace: "handle" } : void 0);
    builder.onLoad({ filter: /.*/, namespace: "handle" }, () => ({
      contents: `export * from ${JSON.stringify(join(root, "lib/db.ts").replace(/\\/g, "/"))}; export const getVaultHandle = async () => globalThis.__vaultDirectory;`,
      loader: "ts",
      resolveDir: root
    }));
  } }]
});
const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html><title>Vault sync check</title>");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
async function open(kind) {
  const executablePath = kind === "chrome" ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  const channel = kind === 'edge' && existsSync('/Applications/Microsoft Edge.app') ? 'msedge' : 'chromium';
  const context = await chromium.launchPersistentContext(join(workspace, kind), { ...(process.platform === 'win32' ? { executablePath } : { channel }), headless: true });
  console.log(`Browser profile ${kind}: ${process.platform === 'win32' ? executablePath : channel}`);
  contexts.push(context);
  const page = await context.newPage();
  await page.exposeBinding("__vaultDisk", async (_source, operation, parts, value) => {
    const target = resolve(directory, ...parts);
    assert.ok(target === directory || target.startsWith(directory + sep));
    if (!existsSync(target)) {
      if (operation === "directory" && value) mkdirSync(target, { recursive: true });
      else if (operation === "file" && value) writeFileSync(target, "");
      else return { missing: true };
    }
    if (operation === "directory") {
      assert.ok(statSync(target).isDirectory());
      return true;
    }
    if (operation === "file") {
      assert.ok(statSync(target).isFile());
      return true;
    }
    if (operation === "read") {
      await beforeDiskRead?.(parts.join('/'));
      return readFileSync(target, "utf8");
    }
    if (operation === "write") {
      if (parts.join('/') === failDiskWritePath) { failDiskWritePath = null; throw Error('Controlled file write failure'); }
      diskWrites.push(parts.join('/'));
      writeFileSync(target, String(value));
      await afterDiskWrite?.(parts.join('/'));
      if (editChatDuringMaterialWrite && parts[0] === '材料') {
        const chatId = editChatDuringMaterialWrite;
        editChatDuringMaterialWrite = null;
        const chatDir = join(directory, '对话');
        const name = readdirSync(chatDir).find(name => readFileSync(join(chatDir, name), 'utf8').includes('id: ' + chatId + '\n'));
        const path = join(chatDir, name);
        writeFileSync(path, readFileSync(path, 'utf8') + '\nREMOTE CHANGE DURING MATERIAL WRITE\n');
      }
      if (editChatDuringDeletion && parts.at(-1) === 'deleted-chats.json') {
        editChatDuringDeletion = false;
        const chatDir = join(directory, '对话');
        const name = readdirSync(chatDir).find(name => readFileSync(join(chatDir, name), 'utf8').includes('id: delete-during-write\n'));
        const path = join(chatDir, name);
        writeFileSync(path, readFileSync(path, 'utf8') + '\nREMOTE UPDATE DURING DELETE\n');
      }
      if (editLegacyDuringBackup && parts.join('/') === '.peak-distance/legacy/词汇/en/race.md') {
        editLegacyDuringBackup = false;
        const legacyPath = join(directory, '词汇/en/race.md');
        writeFileSync(legacyPath, readFileSync(legacyPath, 'utf8') + '\nLATEST USER NOTE\n');
      }
      return true;
    }
    if (operation === "remove") {
      rmSync(target);
      return true;
    }
    if (operation === "list") return readdirSync(target, { withFileTypes: true }).map((item) => [item.name, item.isDirectory() ? "directory" : "file"]);
    throw Error(`Unknown disk operation ${operation}`);
  });
  await page.goto(`http://127.0.0.1:${address.port}`);
  await page.evaluate(() => {
    const globals = window;
    globals.__permission = "granted";
    const local = {};
    globals.browser = { storage: { local: {
      get: async (keys) => Object.fromEntries((keys ?? Object.keys(local)).filter((key) => key in local).map((key) => [key, local[key]])),
      set: async (items) => Object.assign(local, items)
    } } };
    async function disk(operation, parts, value) {
      const result = await globals.__vaultDisk(operation, parts, value);
      if (result?.missing) throw new DOMException("Missing file", "NotFoundError");
      return result;
    }
    function handle(parts = []) {
      return {
        kind: "directory",
        name: "shared",
        queryPermission: async () => globals.__permission,
        requestPermission: async () => { globals.__permissionRequests=(globals.__permissionRequests??0)+1; return globals.__permission=globals.__permissionDecision; },
        getDirectoryHandle: async (name, options) => {
          const path = [...parts, name];
          await disk("directory", path, !!options?.create);
          return handle(path);
        },
        getFileHandle: async (name, options) => {
          const path = [...parts, name];
          await disk("file", path, !!options?.create);
          return { kind: "file", getFile: async () => ({ text: () => disk("read", path) }), createWritable: async () => {
            let text = "";
            return { write: async (value) => {
              text = value;
            }, close: () => disk("write", path, text), abort: async () => {
            } };
          } };
        },
        removeEntry: (name) => disk("remove", [...parts, name]),
        async *[Symbol.asyncIterator]() {
          for (const [name, kind2] of await disk("list", parts)) yield [name, kind2 === "directory" ? handle([...parts, name]) : { kind: kind2 }];
        }
      };
    }
    globals.__vaultDirectory = handle();
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(() => window.Vault.db.setVaultHandle("shared-test-directory"));
  return page;
}
async function addTurn(page, id, label, material = null, streaming = false) {
  return page.evaluate(async ({ id, label, material, streaming }) => {
    const current = await Vault.db.getChat(id, () => true) ?? Vault.emptyChat();
    const context = material ? { ...current, source:material.source, sourceKey:material.source.sourceKey, snapshots:[...current.snapshots,material], activeSnapshotVersion:material.version } : current;
    const requestId = crypto.randomUUID();
    await Vault.db.appendChatTurn({ chatId:id, turnId:requestId, requestId, question:label, quote:material?{blockIds:['p1']}:null, snapshotVersion:material?.version??0, segmentIndex:0, scopeLabel:'Test', context, create:!current.id });
    if (!streaming) await Vault.db.saveAssistantProgress({ chatId:id, requestId, text:`Answer ${label}`, state:'done' });
    return requestId;
  }, { id, label, material, streaming });
}

const chatFile = id => join(directory, '对话', readdirSync(join(directory, '对话'), {withFileTypes:true})
  .find(item => item.isFile() && readFileSync(join(directory, '对话', item.name), 'utf8').includes('id: '+id+'\n')).name);

async function checkChatConflicts(chrome, edge, cases = [false, true]) {
  for (const readDuringGeneration of cases) {
    const id = readDuringGeneration ? 'streaming-chat' : 'stale-chat';
    await addTurn(edge, id, 'Base');
    assert.equal((await edge.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    await chrome.evaluate(() => Vault.syncFromVault());
    const base = await chrome.evaluate(id => Vault.db.getSyncSnapshot('chat:'+id), id);
    assert.ok(base);
    const requestId = readDuringGeneration ? await addTurn(chrome, id, 'Local continuation', null, true) : null;
    await addTurn(edge, id, 'Remote continuation');
    assert.equal((await edge.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    const remoteChat = readFileSync(chatFile(id), 'utf8');
    assert.ok(remoteChat.includes('Answer Remote continuation'));
    if (readDuringGeneration) {
      const read = await chrome.evaluate(async id => {
        await Vault.syncFromVault();
        return {
          base: await Vault.db.getSyncSnapshot('chat:'+id),
          state: (await Vault.db.getChat(id, () => true)).messages.at(-1).state,
        };
      }, id);
      assert.equal(read.state, 'streaming');
      assert.equal(read.base, base, 'declining the remote import must preserve the shared base');
      await chrome.evaluate(({id,requestId}) => Vault.db.saveAssistantProgress({
        chatId:id, requestId, text:'Answer Local continuation', state:'done',
      }), { id, requestId });
    } else {
      await addTurn(chrome, id, 'Local continuation');
    }
    const after = await chrome.evaluate(async id => ({
      flushed: await Vault.flushVaultWrites(),
      local: await Vault.db.getChat(id, () => true),
      conflict: await Vault.db.getVaultRaw('conflict:chat:'+id),
      pending: (await Vault.db.listVaultQueue()).find(write => write.recordId === id),
    }), id);
    assert.equal(after.flushed.error, 'conflict');
    assert.equal(readFileSync(chatFile(id), 'utf8'), remoteChat);
    assert.equal(after.local.messages.at(-1).text, 'Answer Local continuation');
    assert.equal(after.conflict.local.messages.at(-1).text, 'Answer Local continuation');
    assert.ok(after.conflict.remote.some(file => file.text.includes('Answer Remote continuation')));
    assert.equal(after.pending.payload.messages.at(-1).text, 'Answer Local continuation');
    console.log(`PASS ${readDuringGeneration ? 'readback during generation' : 'stale continuation'} preserves both chat branches`);
  }
}

async function checkChatMaterialDeletion(page) {
  const id = 'edited-material';
  const material = { version:1, label:'Excerpt', createdAt:1, blocks:[{id:'p1',text:'Original paragraph'}],
    source:{sourceType:'article',sourceKey:'web:excerpt',url:'https://example.com/excerpt',title:'Excerpt'} };
  await addTurn(page, id, 'Question', material);
  assert.equal((await page.evaluate(() => Vault.flushVaultWrites())).failed, 0);
  const chat = chatFile(id);
  const path = join(directory, JSON.parse(readFileSync(join(directory,'.peak-distance/index.json'),'utf8'))[id+'::v1']);
  const original = readFileSync(path, 'utf8');
  const edited = original.replace('Original paragraph', 'Edited outside the extension');
  assert.notEqual(edited, original);
  await page.evaluate(id => Vault.db.clearChat(id), id);
  for (const duringDeletion of [false, true]) {
    writeFileSync(path, duringDeletion ? original : edited);
    afterDiskWrite = file => {
      if (duringDeletion && file === '.peak-distance/deleted-chats.json') {
        afterDiskWrite = null;
        writeFileSync(path, edited);
      }
    };
    const result = await page.evaluate(async id => ({
      flush: await Vault.flushVaultWrites(),
      pending: (await Vault.db.listVaultQueue()).some(w => w.kind === 'chat' && w.recordId === id && w.payload === null),
      conflict: await Vault.db.getVaultRaw('conflict:chat:'+id),
      deleted: (await Vault.files.scanVault(__vaultDirectory)).deletedChats,
    }), id);
    afterDiskWrite = null;
    assert.equal(result.flush.error, 'conflict');
    assert.ok(result.pending && result.conflict.remote.some(f => f.text === edited));
    assert.ok(!result.deleted.includes(id) && existsSync(chat));
    assert.equal(readFileSync(path, 'utf8'), edited);
  }
  writeFileSync(path, original);
  assert.equal((await page.evaluate(() => Vault.flushVaultWrites())).failed, 0);
  assert.ok(!existsSync(chat) && !existsSync(path));
  console.log('PASS external edits before and during deletion preserve the chat, material and pending deletion; restoring the base permits retry');
}

async function checkChatRequestOwnership(writer, reader) {
  const id = 'shared-answer';
  await addTurn(writer, id, 'Previous answer');
  assert.equal((await writer.evaluate(() => Vault.flushVaultWrites())).failed, 0);
  const requestId = await addTurn(writer, id, 'Still generating', null, true);
  await writer.evaluate(async id => {
    const chat = await Vault.db.getChat(id, () => true);
    await Vault.db.setChatRetained(id, chat.messages[1].id, true);
  }, id);
  assert.equal((await writer.evaluate(() => Vault.flushVaultWrites())).failed, 0);
  assert.equal((await reader.evaluate(() => Vault.syncFromVault())).broken, 0);
  const read = async () => reader.evaluate(async id => {
    const chat = await Vault.db.getChat(id, () => false);
    return { answer:chat.messages.at(-1), pending:(await Vault.db.listVaultQueue()).length };
  }, id);
  const partial = await read();
  assert.equal(partial.answer.state, 'streaming');
  assert.equal(partial.pending, 0);
  assert.equal(await writer.evaluate(({id,requestId}) => Vault.db.saveAssistantProgress({
    chatId:id, requestId, text:'Finished on the writer', state:'done',
  }), {id,requestId}), true);
  assert.equal((await writer.evaluate(() => Vault.flushVaultWrites())).failed, 0);
  assert.equal((await reader.evaluate(() => Vault.syncFromVault())).broken, 0);
  const finished = await read();
  assert.equal(finished.answer.state, 'done');
  assert.equal(finished.answer.text, 'Finished on the writer');
  assert.equal(finished.pending, 0);
  await addTurn(writer, id, 'Worker stopped', null, true);
  const interrupted = await writer.evaluate(async id => (await Vault.db.getChat(id, () => false)).messages.at(-1).state, id);
  assert.equal(interrupted, 'interrupted');
  console.log('PASS a reader never interrupts a shared answer and receives its terminal text; the writer still recovers its own stopped worker');
}

try {
  const chrome = await open("chrome");
  const edge = await open("edge");
  if (mode === '--vocab-note-only') {
    const checked = await chrome.evaluate(async () => {
      const {db} = Vault;
      await Vault.adoptVault();
      await db.importVaultEntry({ key:'gift', expression:'gift', language:'en', kind:'word', status:'known', createdAt:1, updatedAt:1 }, []);
      const saved = await db.saveSnapshot({ source:'web', expression:'Gift', lang:'de', sentence:'Das Gift.', url:'https://example.com', title:'DE' }, {});
      const note = 'Bedeutung\n## Beispiel\nDas ist Gift.';
      await db.setEntryNote(saved.key,note);
      const flush = await Vault.flushVaultWrites();
      return {key:saved.key,note,after:(await db.getEntry('de::gift')).note,old:(await db.getEntry('gift')).status,flush};
    });
    assert.equal(checked.flush.failed,0);
    assert.equal(checked.key,'de::gift');
    assert.equal(checked.old,'known');
    assert.equal(checked.after,checked.note);
    await edge.evaluate(() => Vault.adoptVault());
    assert.equal(await edge.evaluate(async () => (await Vault.db.getEntry('de::gift')).note),checked.note);
    console.log('PASS scoped save and multiline note survive publication and second-browser import');
  } else if (mode === '--collection-publication-only') {
    assert.ok((await chrome.evaluate(() => Vault.adoptVault())).ok);
    assert.ok((await edge.evaluate(() => Vault.adoptVault())).ok);
    const key = 'en::publication';
    await chrome.evaluate(async () => {
      await Vault.db.saveSnapshot({source:'web',expression:'publication',lang:'en',sentence:'Fixture sentence.',url:'https://example.com/fixture',title:'Fixture'}, {});
      await Vault.db.setEntryNote('en::publication', 'Old note');
      await Vault.flushVaultWrites();
    });
    const path = join(directory, '生词本.md');
    const modern = readFileSync(path, 'utf8');
    const footer = /\n<!-- peak-distance:records\n([^<>]+)\n-->\n$/;
    writeFileSync(join(directory, '.peak-distance', 'records.json'), footer.exec(modern)[1].replaceAll('\n', ''));
    writeFileSync(path, modern.replace('collection vocab v6', 'collection vocab').replace(footer, ''));
    await edge.evaluate(() => Vault.syncFromVault());
    assert.equal((await edge.evaluate(key => Vault.db.getEntry(key), key)).note, 'Old note');
    await chrome.evaluate(async key => {
      const ctx = (await Vault.db.getEntry(key)).contexts[0];
      await Vault.db.backfillResult(ctx.id, undefined, {kind:'ai-context',source:'ai',text:'New explanation -->',sentence:ctx.sentence});
      await Vault.db.setEntryNote(key, 'New note');
    }, key);
    const previous = readFileSync(path, 'utf8');
    failDiskWritePath = '生词本.md';
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'io');
    assert.equal(readFileSync(path, 'utf8'), previous);
    assert.ok((await chrome.evaluate(() => Vault.db.listVaultQueue())).some(write => write.recordId === key));
    await edge.evaluate(() => Vault.syncFromVault());
    const old = await edge.evaluate(key => Vault.db.getEntry(key), key);
    assert.equal(old.note, 'Old note');
    assert.equal(old.contexts[0].explanation, undefined);
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    await edge.evaluate(() => Vault.syncFromVault());
    const next = await edge.evaluate(key => Vault.db.getEntry(key), key);
    assert.equal(next.note, 'New note');
    assert.equal(next.contexts[0].explanation.text, 'New explanation -->');
    assert.ok(!(await chrome.evaluate(() => Vault.db.listVaultQueue())).some(write => write.recordId === key));
    console.log('PASS an interrupted collection publication exposes only the complete old version; retry exposes the complete new version');
  } else if (mode === '--chat-notes-only') {
    assert.ok((await chrome.evaluate(() => Vault.adoptVault())).ok);
    assert.ok((await edge.evaluate(() => Vault.adoptVault())).ok);
    const id = 'chat-notes';
    const material = {
      version:1, label:'Fixture', createdAt:1, blocks:[{id:'p1',text:'Source text'}],
      source:{sourceType:'article',sourceKey:'web:notes',url:'https://example.com/notes',title:'Fixture'},
    };
    await addTurn(chrome, id, 'First question', material);
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    const path = chatFile(id);
    const marker = '\n<!-- peak-distance:chat-notes -->\n';
    const oldMarkdown = readFileSync(path, 'utf8').split(marker)[0] + '\n## 我的笔记\nThis heading was part of the original answer.\n';
    const parse = (page, markdown) => page.evaluate(text => Vault.chatFormat.parseChatDocument(text), markdown);
    const original = await parse(chrome, oldMarkdown);
    assert.match(original.messages[1].text, /This heading was part of the original answer/);
    assert.deepEqual(original.messages[0].quote.blockIds, ['p1']);
    const notes = '## 我的笔记\n\nUser note with an example:\n  indented\n## 消息 99 · assistant\nThis is still a personal note.\n';
    writeFileSync(path, oldMarkdown + marker + notes);
    assert.equal((await edge.evaluate(() => Vault.syncFromVault())).broken, 0);
    assert.deepEqual((await edge.evaluate(id => Vault.db.getChat(id), id)).messages, original.messages);
    await addTurn(edge, id, 'Follow-up');
    assert.equal((await edge.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    const published = await parse(edge, readFileSync(path,'utf8'));
    assert.equal(published.notes, notes);
    assert.deepEqual(published.messages.slice(0,2), original.messages);
    assert.equal(published.messages.length, 4);
    assert.equal(published.messages[3].text, 'Answer Follow-up');
    console.log('PASS legacy heading remains part of the reply; external notes and old citations survive readback and continuation');
  } else if (mode === '--dictionary-forms-only') {
    await chrome.evaluate(() => Vault.adoptVault());
    await edge.evaluate(() => Vault.adoptVault());
    const forms = await chrome.evaluate(async () => {
      const {db} = Vault;
      const snapshot = (expression, lang='en') => ({source:'web',lang,expression,sentence:expression,url:'https://example.org/',title:'Article'});
      const result = (headword, forms) => ({kind:'dictionary',entry:{source:'youdao',headword,expression:headword,url:'https://dict.youdao.com/',forms,senses:[{definition:'Fixture'}]}});
      await db.saveSnapshot(snapshot('walking'), {});
      await db.saveSnapshot(snapshot('walked','de'), {});
      await db.saveSnapshot(snapshot('walk'), {result:result('walk',['walk','walked','walking'])});
      const late = await db.saveSnapshot(snapshot('run'), {});
      await db.backfillResult(late.contextId, result('run',['ran','walked']));
      return {walk:(await db.getEntry('en::walk')).forms, run:(await db.getEntry('en::run')).forms};
    });
    assert.deepEqual(forms,{walk:['walked'],run:['ran']});
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).failed,0);
    await edge.evaluate(() => Vault.syncFromVault());
    assert.deepEqual(await edge.evaluate(async()=>Promise.all(['en::walked','en::walking','de::walked','en::ran'].map(async key=>(await Vault.db.getEntry(key)).key))),
      ['en::walk','en::walking','de::walked','en::run']);
    console.log('PASS first save and late dictionary results share scoped forms across browsers and preserve existing owners');
  } else if (mode === '--duplicate-chat-only') {
    await chrome.evaluate(() => Vault.adoptVault());
    await edge.evaluate(() => Vault.adoptVault());
    const id = 'duplicate-chat';
    await addTurn(chrome, id, 'Original');
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).failed, 0);
    await edge.evaluate(() => Vault.syncFromVault());
    const original = chatFile(id);
    const subdir = join(directory, '对话', 'Backup');
    mkdirSync(subdir);
    const copy = join(subdir, 'Copy.md');
    const before = readFileSync(original, 'utf8');
    const other = before.replace(/updatedAt: (\d+)/, (_, time) => 'updatedAt: '+(Number(time)+10)).replace('Answer Original','Different history');
    writeFileSync(copy, other);
    const pull = await edge.evaluate(() => Vault.syncFromVault());
    assert.equal(pull.broken, 1);
    assert.ok(pull.formatDiagnostic.reason.includes('Backup/Copy.md'));
    assert.equal(await edge.evaluate(async id => (await Vault.db.getChat(id)).messages.at(-1).text,id), 'Answer Original');
    await addTurn(chrome, id, 'Continuation');
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'conflict');
    await chrome.evaluate(id => Vault.db.clearChat(id), id);
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'conflict');
    assert.equal(readFileSync(copy,'utf8'), other);
    assert.equal(readFileSync(original,'utf8'), before);
    rmSync(copy);
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).failed, 0);
    assert.ok(!existsSync(original));
    console.log('PASS duplicate chat IDs preserve both paths, block import, continuation and deletion, and allow retry after resolution');
  } else if (mode === '--chat-deletion-and-ownership-only') {
    assert.ok((await chrome.evaluate(() => Vault.adoptVault())).ok);
    assert.ok((await edge.evaluate(() => Vault.adoptVault())).ok);
    await checkChatMaterialDeletion(chrome);
    await checkChatRequestOwnership(chrome, edge);
    await checkChatConflicts(chrome, edge, [true]);
  } else if (mode === '--chat-conflict-only') {
    assert.ok((await chrome.evaluate(() => Vault.adoptVault())).ok);
    assert.ok((await edge.evaluate(() => Vault.adoptVault())).ok);
    const id = 'moved-chat';
    await addTurn(chrome, id, 'Original question');
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    const original = chatFile(id);
    const subdirectory = join(directory, '对话', 'Archive');
    mkdirSync(subdirectory);
    const moved = join(subdirectory, 'Renamed.md');
    writeFileSync(moved, readFileSync(original, 'utf8'));
    rmSync(original);
    assert.equal((await edge.evaluate(() => Vault.syncFromVault())).broken, 0);
    await addTurn(edge, id, 'After moving the file');
    assert.equal((await edge.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    assert.ok(readFileSync(moved, 'utf8').includes('Answer After moving the file'));
    assert.ok(!existsSync(original));
    assert.deepEqual(readdirSync(join(directory, '对话')), ['Archive']);
    assert.equal(JSON.parse(readFileSync(join(directory, '.peak-distance/index.json'), 'utf8'))[id], '对话/Archive/Renamed.md');
    await checkChatConflicts(chrome, edge);
  } else if (mode === '--preference-only') {
    assert.ok((await chrome.evaluate(() => Vault.adoptVault())).ok);
    const prefPath = join(directory, '偏好.md');
    writeFileSync(prefPath, '默认理解语言: fr\nen -> de\nja -> en\n');
    await chrome.evaluate(() => Vault.syncFromVault());
    const record = await chrome.evaluate(async () => {
      const owner = (await Vault.db.getDataVaultIdentity()).vaultId;
      const saved = await Vault.db.saveTranslationKnowledge({text:'Keep this excerpt.', url:'https://example.com/saved', title:'Saved'}, 'en', 'fr', owner, 'Conservez cet extrait.', 'en', 'browser-native');
      await Vault.synchronizeVault();
      return saved.record;
    });
    assert.ok((await edge.evaluate(() => Vault.adoptVault())).ok);
    const read = page => page.evaluate(() => browser.storage.local.get(['defaultComprehensionLang','comprehensionOverrides']));
    assert.deepEqual(await read(edge), {defaultComprehensionLang:'fr',comprehensionOverrides:{en:'de',ja:'en'}});
    await edge.evaluate(async () => {
      await browser.storage.local.set({defaultComprehensionLang:'zh-Hans'});
      await Vault.enqueuePreferenceWrite();
      await Vault.synchronizeVault();
    });
    await chrome.evaluate(() => Vault.syncFromVault());
    assert.deepEqual(await read(chrome), {defaultComprehensionLang:'zh-Hans',comprehensionOverrides:{en:'de',ja:'en'}});
    assert.equal(readFileSync(prefPath,'utf8'), '默认理解语言: zh-Hans\nen -> de\nja -> en\n');
    for (const page of [chrome,edge]) assert.deepEqual(await page.evaluate(() => Vault.db.listKnowledge()), [record]);
    console.log('PASS Chrome/Edge preference file round trip preserves legacy entries and saved knowledge while syncing the shared target');
  } else if (mode === '--translation-only') {
    // Keep this mode limited to the new source and its existing collection lifecycle.
    const snapshot={text:'US policy\nCafé!',url:'https://example.com/translation#section',title:'Translation'};
    const first=await chrome.evaluate(async snapshot=>{
      const saved=await Vault.db.saveTranslationKnowledge(snapshot,'auto','zh-Hans',null,'美国政策\n咖啡！','en');
      const duplicate=await Vault.db.saveTranslationKnowledge(snapshot,'auto','zh-Hans',null,'Must not overwrite','en');
      const source=Vault.knowledge.selectionSource(snapshot);
      const chat={...Vault.emptyChat(),id:'legacy-answer',snapshots:[{source,version:1,createdAt:1,label:'Source',blocks:[]}],messages:[{id:'q',role:'user',turnId:'t',text:'AI question',snapshotVersion:1,at:1},{id:'a',role:'assistant',turnId:'t',text:'AI body',state:'done',at:2}]};
      await Vault.db.upsertChatRecordFromVault(chat);await Vault.db.saveAnswerKnowledge(chat.id,'a','AI title','AI body',null);await Vault.db.clearChat(chat.id);
      return {saved,duplicate};
    },snapshot);
    assert.equal(first.saved.record.id,first.duplicate.record.id);assert.equal(first.duplicate.record.body,'US policy\nCafé!\n\n美国政策\n咖啡！');
    // Begin with an earlier supported identity; adoption upgrades the same vault.
    mkdirSync(join(directory,'.peak-distance'),{recursive:true});
    writeFileSync(join(directory,'.peak-distance/identity.json'),JSON.stringify({vaultId:'translation-vault',formatVersion:3,createdAt:1}));
    const adopted=await chrome.evaluate(()=>Vault.adoptVault());assert.ok(adopted.ok,JSON.stringify(adopted));
    assert.equal(JSON.parse(readFileSync(join(directory,'.peak-distance/identity.json'),'utf8')).formatVersion,6);
    const oldReader=(await build({absWorkingDir:root,stdin:{contents:"export {ensureVault} from './lib/vault/fs';",resolveDir:root},bundle:true,write:false,platform:'browser',format:'iife',globalName:'OldVault',plugins:[{name:'version-3-reader',setup(builder){builder.onLoad({filter:/[/\\]shared[/\\]vault\.ts$/},({path})=>({contents:readFileSync(path,'utf8').replace(/VAULT_FORMAT_VERSION = \d+/, 'VAULT_FORMAT_VERSION = 3'),loader:'ts',resolveDir:root}));}}]})).outputFiles[0].text;
    await chrome.addScriptTag({content:oldReader});
    await assert.rejects(chrome.evaluate(()=>OldVault.ensureVault(__vaultDirectory)),/format: identity/);
    const disk=readFileSync(join(directory,'知识点.md'),'utf8');assert.ok(disk.includes('US policy'));assert.ok(disk.includes('美国政策'));assert.ok(disk.includes('AI body'));
    assert.ok((await edge.evaluate(()=>Vault.adoptVault())).ok);
    const independent=await edge.evaluate(()=>Vault.db.listKnowledge());assert.equal(independent.length,2);assert.deepEqual(independent.find(k=>k.id===first.saved.record.id),first.saved.record);
    const receipt=await chrome.evaluate(async snapshot=>Vault.db.translationKnowledgeState(Vault.knowledge.translationIdentity(snapshot,'auto','zh-Hans'),'translation-vault'),snapshot);assert.equal(receipt.written,true);
    await chrome.evaluate(async id=>Vault.db.updateKnowledge(id,'Edited translation','User edited body','translation-vault'),first.saved.record.id);
    const pending=await chrome.evaluate(async snapshot=>Vault.db.translationKnowledgeState(Vault.knowledge.translationIdentity(snapshot,'auto','zh-Hans'),'translation-vault'),snapshot);assert.equal(pending.written,false);
    await chrome.evaluate(()=>Vault.synchronizeVault());await edge.evaluate(()=>Vault.syncFromVault());
    assert.equal((await edge.evaluate(()=>Vault.db.listKnowledge())).find(k=>k.id===first.saved.record.id).body,'User edited body');
    await chrome.evaluate(async id=>Vault.db.deleteKnowledge(id,true,undefined,'translation-vault'),first.saved.record.id);await chrome.evaluate(()=>Vault.synchronizeVault());await edge.evaluate(()=>Vault.syncFromVault());
    assert.ok(!(await edge.evaluate(()=>Vault.db.listKnowledge())).some(k=>k.id===first.saved.record.id));
    const newRecord=await chrome.evaluate(async snapshot=>Vault.db.saveTranslationKnowledge(snapshot,'auto','zh-Hans','translation-vault'),snapshot);assert.notEqual(newRecord.record.id,first.saved.record.id);
    await chrome.evaluate(()=>Vault.synchronizeVault());await edge.evaluate(()=>Vault.syncFromVault());assert.equal((await edge.evaluate(()=>Vault.db.listKnowledge())).length,2);
    console.log('PASS translation-only: offline/duplicate saving, directory upgrade, mixed AI + translation real disk collection, independent browser readback, exact-revision receipt, edit/delete propagation and explicit resave identity (adapted directory handles)');
  } else {
  const firstKnowledge = await chrome.evaluate(async () => {
    const {db,emptyChat}=Vault;
    const source={sourceType:'article',sourceKey:'web:https://example.com/knowledge',title:'Original A',url:'https://example.com/knowledge'};
    const chat={...emptyChat(),id:'knowledge-chat',source:{...source,title:'New B'},snapshots:[{source,version:1,createdAt:1,label:'A',blocks:[{id:'p1',text:'An independently saved quotation.'},{id:'p2',text:'Do not copy the whole article.'}]}],messages:[
      {id:'question',role:'user',turnId:'one',text:'Same question',snapshotVersion:1,at:1},
      {id:'answer',role:'assistant',turnId:'one',text:'Original answer [p1]',state:'stopped',at:2},
      {id:'question2',role:'user',turnId:'two',text:'Same question',snapshotVersion:1,at:3},
      {id:'answer2',role:'assistant',turnId:'two',text:'Different answer [p2]',state:'done',at:4},
    ]};
    await db.upsertChatRecordFromVault(chat);
    const first=await db.saveAnswerKnowledge(chat.id,'answer','Edited title','Edited body [p1]',null);
    const duplicate=await db.saveAnswerKnowledge(chat.id,'answer','Must not overwrite','Must not overwrite',null);
    const second=await db.saveAnswerKnowledge(chat.id,'answer2','Same question','Different answer [p2]',null);
    await db.deleteKnowledge(second.record.id);
    await db.clearChat(chat.id);
    return {first,duplicate,second,chat:await db.getChat(chat.id),records:await db.listKnowledge()};
  });
  assert.equal(firstKnowledge.chat,null);
  assert.equal(firstKnowledge.duplicate.existing,true);
  assert.equal(firstKnowledge.duplicate.record.body,'Edited body [p1]');
  assert.notEqual(firstKnowledge.first.record.id,firstKnowledge.second.record.id);
  assert.equal(firstKnowledge.records[0].source.title,'Original A');
  assert.equal(firstKnowledge.records[0].quotes.length,1);
  const knowledgeId=firstKnowledge.first.record.id;
  await chrome.evaluate(async () => {
    const { db } = window.Vault;
    await db.saveSnapshot({ source: "web", expression: "engineer", sentence: "A senior engineer.", url: "https://example.com/one", title: "One", lang: "en" }, {
      result: { kind: "dictionary", selectedSense: 1, entry: { source: "youdao", expression: "engineer", headword: "engineer", url: "https://dict.youdao.com/engineer", senses: [{ definition: "工程师" }, { definition: "设计师", example: "A senior engineer." }] } }
    });
    await db.saveSentence({
      id: "shared-sentence",
      language: "en",
      text: "A senior engineer.",
      zh: "一位资深工程师。",
      translationSource: "google-gtx",
      title: "Video",
      createdAt: 123,
      video: { videoId: "abcdefghijk", trackId: "en-track", trackKind: "manual", trackLang: "en", startMs: 1e3 },
      endMs: 3500
    });
  });
  await edge.evaluate(() => window.Vault.db.saveSnapshot({ source: "web", expression: "speculation", sentence: "Pure speculation.", url: "https://example.com/two", title: "Two", lang: "en" }, {}));
  assert.ok((await chrome.evaluate(() => window.Vault.adoptVault())).ok);
  assert.ok((await edge.evaluate(() => window.Vault.adoptVault())).ok);
  for(const page of [chrome,edge]) {
    const records=await page.evaluate(()=>Vault.db.listKnowledge());
    assert.equal(records.length,1);assert.equal(records[0].body,'Edited body [p1]');assert.equal(records[0].quotes[0].text,'An independently saved quotation.');
    assert.equal(await page.evaluate(()=>Vault.db.getChat('knowledge-chat')),null);
  }
  assert.equal(JSON.parse(readFileSync(join(directory,'.peak-distance/identity.json'),'utf8')).formatVersion,6);
  console.log('PASS offline independent knowledge survives original chat deletion, first connection and complete readback in another browser; duplicate saves preserve edits');
  assert.equal((await chrome.evaluate(() => window.Vault.synchronizeVault())).error, void 0);
  for (const page of [chrome, edge]) {
    assert.equal((await page.evaluate(() => window.Vault.db.listEntries())).length, 2);
    const sentence = (await page.evaluate(() => window.Vault.db.listSentences()))[0];
    assert.equal(sentence.video.startMs, 1e3);
    assert.equal(sentence.endMs, 3500);
    assert.equal(sentence.zh, "一位资深工程师。");
    const entry = await page.evaluate(() => window.Vault.db.getEntry("en::engineer"));
    assert.equal(entry.contexts[0].result.entry.senses.length, 2);
    assert.equal(entry.contexts[0].result.selectedSense, 1);
    assert.ok(entry.createdAt > 0);
  }
  assert.equal((await chrome.evaluate(() => window.Vault.synchronizeVault())).committed, 0);
  console.log("PASS two browser profiles exchange vocabulary, complete dictionary data and video sentences; unchanged sync is idempotent");
  await chrome.evaluate(() => window.Vault.db.setEntryNote("en::engineer", "在原句里理解。"));
  await edge.evaluate(() => window.Vault.db.setStatus("en::engineer", "learning"));
  await edge.evaluate(() => window.Vault.synchronizeVault());
  await chrome.evaluate(() => window.Vault.synchronizeVault());
  await edge.evaluate(() => window.Vault.synchronizeVault());
  const merged = await edge.evaluate(() => window.Vault.db.getEntry("en::engineer"));
  assert.equal(merged.status, "learning");
  assert.equal(merged.note, "在原句里理解。");
  console.log("PASS different-field changes merge across browsers without losing notes or state");

  for (const [writer, reader] of [[chrome, edge], [edge, chrome]]) {
    const expression = writer === chrome ? 'bookmarking' : 'bookmark';
    const key = 'en::' + expression;
    const removed = { source: 'video', expression, sentence: 'Remove this video context.', title: 'Video', lang: 'en',
      video: { videoId: 'abcdefghijk', trackId: 'en-track', trackKind: 'manual', trackLang: 'en', startMs: 2000 } };
    const retained = { source: 'web', expression, sentence: 'Keep this web context.', url: 'https://example.com/keep', title: 'Web', lang: 'en' };
    const newer = { ...retained, url: 'https://example.com/new', sentence: 'Added in the other browser.' };
    const saved = await writer.evaluate(async ({removed,retained}) => {
      const {db} = Vault;
      const saved = await db.saveSnapshot(removed,{status:'known'});
      await db.saveSnapshot(retained,{});
      await db.setEntryNote(saved.key,'Keep this note');
      return saved;
    }, {removed,retained});
    for (const page of [writer,reader]) assert.equal((await page.evaluate(() => Vault.synchronizeVault())).error, undefined);
    assert.equal(await writer.evaluate(id=>Vault.db.backfillDefinition(id,'Definition after first publish'),saved.contextId),true);
    const retainedId = await reader.evaluate(async key=>(await Vault.db.getEntry(key)).contexts.find(c=>!c.video).id,key);
    const deleted = await writer.evaluate(async ({key,id}) => {
      const {db} = Vault;
      const state = await db.getEntryState(key);
      return [await db.deleteVocabContext(id,'different-library'), await db.deleteVocabContext(id,state.vaultId),
        await db.backfillDefinition(id,'Late definition')];
    }, {key,id:saved.contextId});
    assert.deepEqual(deleted,[false,true,false]);
    await reader.evaluate(async ({key,removed,newer}) => {
      const {db} = Vault;
      const entry = await db.getEntry(key);
      const old = entry.contexts.find(c=>c.sentence===removed.sentence);
      if (!await db.backfillDefinition(old.id,'Late definition on the other browser')) throw new Error('Missing saved context');
      await db.saveSnapshot(newer,{});
    }, {key,removed,newer});
    const first = writer === chrome ? reader : writer;
    const second = first === writer ? reader : writer;
    for (const page of [first,second,first,second]) assert.equal((await page.evaluate(() => Vault.synchronizeVault())).error, undefined);
    for (const page of [chrome,edge]) {
      const entry = await page.evaluate(key=>Vault.db.getEntry(key),key);
      assert.deepEqual(entry.contexts.map(c=>c.sentence).sort(),[newer.sentence,retained.sentence].sort());
      assert.equal(entry.note,'Keep this note');
      assert.equal(entry.status,'known');
    }
    assert.equal(await reader.evaluate(async ({key,retained}) =>
      (await Vault.db.getEntry(key)).contexts.find(c=>c.sentence===retained.sentence).id,{key,retained}),retainedId);
    await writer.evaluate(async ({key}) => {
      const {db} = Vault;
      const state = await db.getEntryState(key);
      for (const c of state.entry.contexts) if (!await db.deleteVocabContext(c.id,state.vaultId)) throw new Error('Failed to remove context');
    }, {key});
    for (const page of [writer,reader]) assert.equal((await page.evaluate(() => Vault.synchronizeVault())).error, undefined);
    assert.equal(await reader.evaluate(async key=>(await Vault.db.listIndex()).some(e=>e.key===key),key),true);
    assert.equal((await writer.evaluate(removed=>Vault.db.saveSnapshot(removed,{}),removed)).appended,true);
    for (const page of [writer,reader,writer]) assert.equal((await page.evaluate(() => Vault.synchronizeVault())).error, undefined);
    const entry = await reader.evaluate(key=>Vault.db.getEntry(key),key);
    assert.deepEqual(entry.contexts.map(c=>c.sentence),[removed.sentence]);
    assert.equal(entry.note,'Keep this note');
    assert.equal(entry.status,'known');
  }
  console.log('PASS unsaving a vocabulary context propagates from Chrome to Edge and back, preserves notes, status and concurrent additions, and allows explicit re-saving');

  async function seedForms(id) {
    await chrome.evaluate(async id => {
      const record = { id, language:'en', expression:id.slice(4), status:'saved', forms:['old-form','keep-form'], note:'', createdAt:1, updatedAt:1, contexts:[] };
      await Vault.files.writeVocabToVault(__vaultDirectory, record);
    }, id);
    for (const page of [chrome, edge]) assert.equal((await page.evaluate(() => Vault.syncFromVault())).error, undefined);
  }
  async function addForm(page, id, form) {
    await page.evaluate(async ({id,form}) => {
      const api=Vault, previous=api.entryViewToVaultRecord(await api.db.getEntry(id));
      const next={...previous,forms:[...previous.forms,form],updatedAt:Date.now()};
      const {entry,contexts}=api.vaultRecordToEntry(next,next.note);
      if(!await api.db.importVaultEntry(entry,contexts,previous))throw Error('Expected an idle record for the local form addition');
      await api.db.enqueueVaultWrite({id:`vocab:${id}`,kind:'vocab',recordId:id,payload:next,queuedAt:Date.now()});
    }, {id,form});
  }
  async function assertFormsEverywhere(id, expected) {
    for(const page of [chrome,edge]) {
      const forms=await page.evaluate(async id=>(await Vault.db.getEntry(id)).forms,id);
      assert.deepEqual(forms.slice().sort(),expected.slice().sort());
    }
    const disk=await chrome.evaluate(async id=>(await Vault.files.scanVault(__vaultDirectory)).vocab.find(item=>item.record.id===id).record.forms,id);
    assert.deepEqual(disk.slice().sort(),expected.slice().sort());
  }
  const removedFormsId='en::forms-remove';
  await seedForms(removedFormsId);
  assert.equal(await chrome.evaluate(id=>Vault.db.removeForm(id,'old-form'),removedFormsId),true);
  assert.equal((await chrome.evaluate(()=>Vault.synchronizeVault())).error,undefined);
  assert.equal((await edge.evaluate(()=>Vault.synchronizeVault())).error,undefined);
  await assertFormsEverywhere(removedFormsId,['keep-form']);
  assert.equal(await edge.evaluate(id=>Vault.db.removeForm(id,'keep-form'),removedFormsId),true);
  for(const page of [edge,chrome,edge])assert.equal((await page.evaluate(()=>Vault.synchronizeVault())).error,undefined);
  await assertFormsEverywhere(removedFormsId,[]);
  for(const first of [chrome,edge]) {
    const id=first===chrome?'en::forms-chrome-first':'en::forms-edge-first';
    await seedForms(id);
    await addForm(chrome,id,'chrome-new');
    assert.equal(await chrome.evaluate(id=>Vault.db.removeForm(id,'old-form'),id),true);
    await addForm(edge,id,'edge-new');
    const second=first===chrome?edge:chrome;
    for(const page of [first,second,first,second])assert.equal((await page.evaluate(()=>Vault.synchronizeVault())).error,undefined);
    await assertFormsEverywhere(id,['keep-form','chrome-new','edge-new']);
    assert.equal((await first.evaluate(()=>Vault.synchronizeVault())).committed,0);
  }
  console.log('PASS form removals propagate in both directions, including clearing all forms; concurrent additions from both browsers survive either publish order without resurrecting removals');

  const sentenceBook = join(directory, '句子.md');
  writeFileSync(sentenceBook, readFileSync(sentenceBook, 'utf8') + '\n### 我的笔记\nKEEP THIS PERSONAL NOTE\n');
  await chrome.evaluate(async () => {
    const api = window.Vault;
    const sentence = (await api.db.listSentences())[0];
    const captured = api.sentenceToVaultRecord(sentence);
    await api.db.saveSentence({ ...sentence, zh: '保留笔记的新译文。' });
    await api.db.enqueueVaultWrite({ id: 'sentence:shared-sentence', kind: 'sentence', recordId: 'shared-sentence', payload: captured, queuedAt: Date.now() });
  });
  assert.equal((await chrome.evaluate(() => window.Vault.db.listVaultQueue()))[0].payload.translation, '保留笔记的新译文。');
  await chrome.evaluate(() => window.Vault.synchronizeVault());
  assert.ok(readFileSync(sentenceBook, 'utf8').includes('KEEP THIS PERSONAL NOTE'));
  assert.ok(readFileSync(sentenceBook, 'utf8').includes('保留笔记的新译文。'));
  console.log('PASS stale sentence save is rejected; translation update preserves external personal notes');

  const revisionGuard = await chrome.evaluate(async () => {
    const api = window.Vault;
    const original = api.entryViewToVaultRecord(await api.db.getEntry('en::engineer'));
    const write = { id: 'vocab:en::engineer', kind: 'vocab', recordId: 'en::engineer', payload: original, queuedAt: Date.now() };
    await api.db.enqueueVaultWrite(write);
    const old = (await api.db.listVaultQueue()).find(item => item.recordId === write.recordId);
    await api.db.setEntryNote('en::engineer', 'NEWER LOCAL NOTE');
    const newer = api.entryViewToVaultRecord(await api.db.getEntry('en::engineer'));
    await api.db.enqueueVaultWrite({ ...write, payload: newer });
    await api.db.enqueueVaultWrite(write);
    await api.db.removeVaultWrite(old);
    await api.db.markVaultWriteAttempt(old, 'old failure');
    return (await api.db.listVaultQueue()).find(item => item.recordId === write.recordId);
  });
  assert.equal(revisionGuard.payload.note, 'NEWER LOCAL NOTE');
  assert.equal(revisionGuard.attempts, undefined);
  await chrome.evaluate(() => window.Vault.synchronizeVault());
  console.log('PASS stale captured save and old completion cannot replace or remove a newer pending edit');
  const rejectedSentenceImport = await chrome.evaluate(async () => {
    const api = window.Vault;
    const captured = (await api.db.listSentences())[0];
    await api.db.deleteSentence("shared-sentence");
    return api.db.upsertVaultSentence(captured, null);
  });
  assert.equal(rejectedSentenceImport, false);
  await chrome.evaluate(() => window.Vault.syncFromVault());
  assert.equal((await chrome.evaluate(() => window.Vault.db.listSentences())).length, 0);
  await chrome.evaluate(() => window.Vault.synchronizeVault());
  await edge.evaluate(() => window.Vault.synchronizeVault());
  assert.equal((await edge.evaluate(() => window.Vault.db.listSentences())).length, 0);
  console.log("PASS collection deletion propagates and does not resurrect the saved sentence");

  const deleted = await chrome.evaluate(async () => {
    const api = window.Vault;
    const captured = api.entryViewToVaultRecord(await api.db.getEntry('en::engineer'));
    await api.db.deleteEntry('en::engineer');
    await api.db.enqueueVaultWrite({ id: 'vocab:en::engineer', kind: 'vocab', recordId: captured.id, payload: captured, queuedAt: Date.now() });
    await api.syncFromVault();
    const mapped = api.vaultRecordToEntry(captured, captured.note ?? '');
    const imported = await api.db.importVaultEntry(mapped.entry, mapped.contexts, null);
    return { imported, entry: await api.db.getEntry('en::engineer'), pending: (await api.db.listVaultQueue()).find(item => item.recordId === captured.id) };
  });
  assert.equal(deleted.imported, false); assert.equal(deleted.entry, null); assert.equal(deleted.pending.payload, null);
  await chrome.evaluate(() => window.Vault.synchronizeVault());
  await edge.evaluate(() => window.Vault.syncFromVault());
  assert.equal(await edge.evaluate(() => window.Vault.db.getEntry('en::engineer')), null);
  console.log('PASS vocabulary deletion and tombstone commit atomically; readback/old captured save do not resurrect it');

  const preservedNote = await edge.evaluate(async () => {
    const api = window.Vault;
    const captured = api.entryViewToVaultRecord(await api.db.getEntry('en::speculation'));
    await api.db.setEntryNote(captured.id, 'SAVED DURING READBACK');
    const removed = await api.db.deleteEntry(captured.id, false, captured);
    return { removed, entry: await api.db.getEntry(captured.id) };
  });
  assert.equal(preservedNote.removed, false); assert.equal(preservedNote.entry.note, 'SAVED DURING READBACK');
  await edge.evaluate(() => window.Vault.synchronizeVault());
  console.log('PASS remote deletion cannot erase a local note saved after the readback snapshot');

  const bookPath = join(directory, '生词本.md');
  const intact = readFileSync(bookPath, 'utf8');
  const before = (await edge.evaluate(() => window.Vault.db.listEntries())).length;
  writeFileSync(bookPath, intact.replaceAll('<!-- peak-distance:vocab -->', ''));
  const broken = await edge.evaluate(() => window.Vault.syncFromVault());
  assert.equal(broken.error, 'format'); assert.equal(broken.deleted, 0);
  assert.equal((await edge.evaluate(() => window.Vault.db.listEntries())).length, before);
  writeFileSync(bookPath, intact);
  console.log('PASS broken collection separators report format failure and preserve the running vocabulary');
  await chrome.evaluate(async () => {
    const record={id:'en::permission-recovery',language:'en',expression:'permission-recovery',status:'saved',forms:[],note:'Permission recovery keeps this note',createdAt:1,updatedAt:1,contexts:[]};
    const mapped=Vault.vaultRecordToEntry(record,record.note);
    await Vault.db.importVaultEntry(mapped.entry,mapped.contexts,null);
    await Vault.enqueueVocabWrite(record);
    window.__permission = 'prompt';
  });
  const refused = await chrome.evaluate(() => Vault.synchronizeVault());
  assert.equal(refused.error, 'no-permission');
  const blocked = await chrome.evaluate(() => Vault.inspectVaultAccess());
  assert.equal(blocked.permission, 'prompt');
  assert.ok(blocked.pendingCount > 0);
  assert.equal(blocked.lastError, null, 'permission is reported independently from historical write failures');
  await chrome.evaluate(() => { window.__permissionDecision = 'denied'; });
  assert.equal(await chrome.evaluate(() => Vault.files.authorizeVaultInPage()), 'denied');
  assert.equal((await chrome.evaluate(() => Vault.inspectVaultAccess())).permission, 'denied');
  await chrome.evaluate(() => { window.__permission = 'prompt'; window.__permissionDecision = 'granted'; });
  assert.equal(await chrome.evaluate(() => Vault.files.authorizeVaultInPage()), 'granted');
  assert.equal((await chrome.evaluate(() => Vault.inspectVaultAccess())).permission, 'granted');
  assert.equal((await chrome.evaluate(() => Vault.synchronizeVault())).error, undefined);
  assert.equal((await chrome.evaluate(() => Vault.inspectVaultAccess())).pendingCount, 0);
  await edge.evaluate(() => Vault.syncFromVault());
  assert.equal((await edge.evaluate(() => Vault.db.getEntry('en::permission-recovery'))).note, 'Permission recovery keeps this note');
  assert.equal(await chrome.evaluate(() => window.__permissionRequests), 2);
  await chrome.evaluate(async()=>{await Vault.db.deleteEntry('en::permission-recovery');await Vault.synchronizeVault();});
  await edge.evaluate(()=>Vault.syncFromVault());
  await chrome.evaluate(async () => {
    window.showDirectoryPicker=async()=>{throw new DOMException('cancelled','AbortError');};
    if(await Vault.files.pickVaultDirectoryInPage()!==false)throw Error('cancel should be harmless');
    window.showDirectoryPicker=async()=>{throw new DOMException('blocked context','SecurityError');};
    try {await Vault.files.pickVaultDirectoryInPage();throw Error('security error was swallowed');}
    catch(error){if(error.name!=='SecurityError')throw error;}
  });
  console.log('PASS permission prompt/denial/regrant preserves queued data, resumes sync to the other browser, and distinguishes cancellation from a blocked picker');
  const legacy = await chrome.evaluate(() => window.Vault.format.serializeVocabRecord({ id: "en::legacy", language: "en", expression: "legacy", status: "saved", forms: [], note: "保留旧笔记", createdAt: 1, updatedAt: 1, contexts: [] }));
  mkdirSync(join(directory, "词汇/en"), { recursive: true });
  writeFileSync(join(directory, "词汇/en/legacy.md"), legacy);
  await edge.evaluate(() => window.Vault.synchronizeVault());
  assert.equal((await edge.evaluate(() => window.Vault.db.getEntry("en::legacy"))).note, "保留旧笔记");
  assert.ok(existsSync(join(directory, ".peak-distance/legacy/词汇/en/legacy.md")));
  assert.ok(!existsSync(join(directory, "词汇/en/legacy.md")));
  assert.equal(readdirSync(directory).filter((name) => name.endsWith(".md")).length, 3);
  console.log("PASS legacy records consolidate into two Markdown collections with verified backups");

  const completeChat = await chrome.evaluate(async () => {
    const api = window.Vault;
    const article = { sourceType: 'article', sourceKey: 'web:original', title: 'Original article', url: 'https://example.com/original' };
    const video = { sourceType: 'youtube', sourceKey: 'yt:abcdefghijk', title: 'Video', url: 'https://www.youtube.com/watch?v=abcdefghijk', video: { videoId: 'abcdefghijk', trackId: 'stable-track', trackKind: 'asr', trackLang: 'ja' } };
    const snapshots = [
      { version: 1, source: article, label: 'Original article', createdAt: 1, blocks: [{ id: 'p1', text: 'Original text' }] },
      { version: 2, source: video, label: 'Video subtitle', createdAt: 2, blocks: [{ id: 'p1', text: '日本語の原文', startMs: 1000, endMs: 2000 }] },
    ];
    const id = 'reliability-chat';
    for (let i = 0; i < 3; i++) {
      const source = i < 2 ? snapshots[i].source : null;
      const context = { ...api.emptyChat(), id, source, sourceKey: source?.sourceKey ?? null, snapshots: snapshots.slice(0, i + 1), activeSnapshotVersion: i < 2 ? i + 1 : null };
      await api.db.appendChatTurn({ chatId: id, turnId: `turn-${i}`, requestId: `request-${i}`, question: `Question ${i}`, quote: i < 2 ? { blockIds: ['p1'], expression: 'test', definition: 'Saved meaning\nSecond line' } : null, snapshotVersion: i < 2 ? i + 1 : 0, segmentIndex: 0, scopeLabel: 'Scope', context, create: i === 0 });
      await api.db.saveAssistantProgress({ chatId: id, requestId: `request-${i}`, text: `Answer ${i} [p1]`, state: ['done','error','stopped'][i], errorKind: i === 1 ? 'network' : undefined });
    }
    const record = await api.db.getChat(id);
    await api.db.setChatRetained(id, record.messages[1].id, true);
    await api.flushVaultWrites();
    return api.db.getChat(id);
  });
  await edge.evaluate(() => window.Vault.syncFromVault());
  const restoredChat = await edge.evaluate(() => window.Vault.db.getChat('reliability-chat'));
  assert.deepEqual(restoredChat.snapshots, completeChat.snapshots);
  assert.deepEqual(restoredChat.messages, JSON.parse(JSON.stringify(completeChat.messages)));
  assert.equal(restoredChat.activeSnapshotVersion, null);
  assert.equal(restoredChat.source, null);
  assert.equal(restoredChat.sourceKey, null);
  console.log('PASS complete chat/material readback retains per-snapshot sources, video positions, message identities, quotes, retention and terminal states');
  const materialPath = readdirSync(join(directory, '材料')).find(name => name.includes('--v1'));
  const materialText = readFileSync(join(directory, '材料', materialPath), 'utf8');
  rmSync(join(directory, '材料', materialPath));
  await edge.evaluate(() => window.Vault.db.clearChat('reliability-chat', false));
  assert.equal((await edge.evaluate(() => window.Vault.syncFromVault())).error, 'format');
  assert.equal(await edge.evaluate(() => window.Vault.db.getChat('reliability-chat')), null);
  writeFileSync(join(directory, '材料', materialPath), materialText);
  await edge.evaluate(() => window.Vault.syncFromVault());
  assert.equal((await edge.evaluate(() => window.Vault.db.getChat('reliability-chat'))).snapshots.length, 2);
  console.log('PASS missing material reports an incomplete restore; fixing the file permits a full retry');
  await chrome.evaluate(async () => {
    await window.Vault.db.clearChat('reliability-chat');
    await window.Vault.syncFromVault();
  });
  assert.equal(await chrome.evaluate(record => window.Vault.db.upsertChatRecordFromVault(record), restoredChat), 'kept-local');
  assert.equal(await chrome.evaluate(() => window.Vault.db.getChat('reliability-chat')), null);
  await chrome.evaluate(() => window.Vault.flushVaultWrites());
  await edge.evaluate(() => window.Vault.syncFromVault());
  assert.equal(await edge.evaluate(() => window.Vault.db.getChat('reliability-chat')), null);
  assert.equal(readdirSync(join(directory, '材料')).length, 0);
  assert.equal(readdirSync(join(directory, '对话')).length, 0);
  await edge.evaluate(async record => {
    await window.Vault.db.upsertChatRecordFromVault(record);
    await window.Vault.db.setChatRetained(record.id, record.messages[1].id, false);
  }, restoredChat);
  assert.equal((await edge.evaluate(() => window.Vault.flushVaultWrites())).error, 'conflict');
  assert.ok(await edge.evaluate(() => window.Vault.db.getChat('reliability-chat')));
  assert.equal(readdirSync(join(directory, '材料')).length, 0);
  await edge.evaluate(async () => { await window.Vault.db.clearChat('reliability-chat'); await window.Vault.flushVaultWrites(); });
  console.log('PASS chat deletion is atomic, removes owned files, propagates to another browser and blocks stale cached writes without losing the conflicting local copy');

  const prefPath = join(directory, '偏好.md');
  writeFileSync(prefPath, '默认理解语言: en\nja -> zh-Hans\n');
  await chrome.evaluate(() => window.Vault.syncFromVault());
  await edge.evaluate(() => window.Vault.syncFromVault());
  assert.equal((await chrome.evaluate(() => browser.storage.local.get(['defaultComprehensionLang']))).defaultComprehensionLang, 'en');
  await chrome.evaluate(async () => {
    await browser.storage.local.set({ defaultComprehensionLang: 'de', displayLanguage: 'fr', deepseekApiKey: 'private-sentinel' });
    await window.Vault.enqueuePreferenceWrite();
  });
  writeFileSync(prefPath, '默认理解语言: en\nja -> zh-Hans\nru -> en\n');
  await chrome.evaluate(() => window.Vault.synchronizeVault());
  await edge.evaluate(() => window.Vault.syncFromVault());
  const mergedPreference = await edge.evaluate(() => browser.storage.local.get(['defaultComprehensionLang','comprehensionOverrides']));
  assert.deepEqual(mergedPreference, { defaultComprehensionLang: 'de', comprehensionOverrides: { ja:'zh-Hans',ru:'en' } });
  assert.ok(!readFileSync(prefPath, 'utf8').includes('private-sentinel'));
  writeFileSync(prefPath, '默认理解语言: fr\nja -> zh-Hans\nru -> en\n');
  await chrome.evaluate(() => window.Vault.syncFromVault());
  assert.equal((await chrome.evaluate(() => browser.storage.local.get(['defaultComprehensionLang']))).defaultComprehensionLang, 'fr');
  await chrome.evaluate(async () => { await browser.storage.local.set({ defaultComprehensionLang:'es' }); await window.Vault.enqueuePreferenceWrite(); });
  writeFileSync(prefPath, '默认理解语言: it\nja -> zh-Hans\nru -> en\n');
  assert.equal((await chrome.evaluate(() => window.Vault.synchronizeVault())).error, 'conflict');
  assert.ok(readFileSync(prefPath,'utf8').includes('it'));
  assert.equal((await chrome.evaluate(() => browser.storage.local.get(['defaultComprehensionLang']))).defaultComprehensionLang, 'es');
  await chrome.evaluate(async () => { await browser.storage.local.set({ defaultComprehensionLang:'it' }); await window.Vault.enqueuePreferenceWrite(); });
  assert.equal((await chrome.evaluate(() => window.Vault.synchronizeVault())).error, undefined);
  console.log('PASS preferences update in both directions, merge independent rules, preserve conflicting values and exclude credentials');

  const prefWithNote='默认理解语言: it\r\n\r\n# 用户自定义说明\r\nja -> zh-Hans\r\nru -> en\r\n';
  writeFileSync(prefPath,prefWithNote);
  await chrome.evaluate(async () => { await browser.storage.local.set({defaultComprehensionLang:'de'});await Vault.enqueuePreferenceWrite(); });
  let prefReads=0;
  beforeDiskRead=async path=>{
    if(path!=='偏好.md'||++prefReads!==2)return;
    beforeDiskRead=null;
    writeFileSync(prefPath,prefWithNote+'外部并发改动\r\n');
  };
  assert.equal((await chrome.evaluate(()=>Vault.flushVaultWrites())).error,'conflict');
  assert.equal(readFileSync(prefPath,'utf8'),prefWithNote+'外部并发改动\r\n');
  assert.ok((await chrome.evaluate(()=>Vault.db.listVaultQueue())).some(w=>w.kind==='preference'));
  assert.equal((await chrome.evaluate(()=>Vault.flushVaultWrites())).error,undefined);
  assert.equal(readFileSync(prefPath,'utf8'),prefWithNote.replace('语言: it','语言: de')+'外部并发改动\r\n');

  const knowledgeBook=join(directory,'知识点.md');
  const updateKnowledge=(page,title,body)=>page.evaluate(async({knowledgeId,title,body})=>Vault.db.updateKnowledge(knowledgeId,title,body,(await Vault.db.getDataVaultIdentity()).vaultId),{knowledgeId,title,body});
  await updateKnowledge(chrome,'Local title','Edited body [p1]');
  writeFileSync(knowledgeBook,readFileSync(knowledgeBook,'utf8').replace('Edited body [p1]','External body'));
  assert.equal((await chrome.evaluate(()=>Vault.synchronizeVault())).error,undefined);
  await edge.evaluate(()=>Vault.synchronizeVault());
  let savedKnowledge=(await edge.evaluate(()=>Vault.db.listKnowledge()))[0];
  assert.equal(savedKnowledge.title,'Local title');assert.equal(savedKnowledge.body,'External body');
  await updateKnowledge(chrome,'Conflicting local title','External body');
  writeFileSync(knowledgeBook,readFileSync(knowledgeBook,'utf8').replace('title: "Local title"','title: "Remote title"'));
  assert.equal((await chrome.evaluate(()=>Vault.synchronizeVault())).error,'conflict');
  const knowledgeConflict=await chrome.evaluate(id=>Vault.db.getVaultRaw(`conflict:knowledge:${id}`),knowledgeId);
  assert.equal(knowledgeConflict.local.title,'Conflicting local title');assert.equal(knowledgeConflict.remote.title,'Remote title');
  await updateKnowledge(chrome,'Remote title','External body');
  await chrome.evaluate(()=>Vault.synchronizeVault());
  assert.equal(await chrome.evaluate(id=>Vault.db.getVaultRaw(`conflict:knowledge:${id}`),knowledgeId),null);
  console.log('PASS external Markdown and local knowledge changes merge by field; same-field conflict preserves both and clears after resolution');

  const beforeAtomic=await chrome.evaluate(()=>Vault.db.listKnowledge());
  const atomic=await chrome.evaluate(async id=>{
    const original=IDBObjectStore.prototype.put;
    let failed=false;
    IDBObjectStore.prototype.put=function(...args){if(this.name==='vaultQueue')throw Error('Controlled queue failure');return original.apply(this,args);};
    try{await Vault.db.updateKnowledge(id,'Must roll back','Must roll back',(await Vault.db.getDataVaultIdentity()).vaultId);}catch{failed=true;}finally{IDBObjectStore.prototype.put=original;}
    return {failed,records:await Vault.db.listKnowledge(),queue:await Vault.db.listVaultQueue()};
  },knowledgeId);
  assert.equal(atomic.failed,true);assert.deepEqual(atomic.records,beforeAtomic);assert.equal(atomic.queue.length,0);
  await updateKnowledge(chrome,'Remote title','Pending local body');
  failDiskWritePath='知识点.md';
  assert.equal((await chrome.evaluate(()=>Vault.flushVaultWrites())).error,'io');
  assert.ok((await chrome.evaluate(()=>Vault.db.listVaultQueue())).some(w=>w.kind==='knowledge'));
  assert.ok(readFileSync(knowledgeBook,'utf8').includes('External body'));
  assert.equal((await chrome.evaluate(()=>Vault.flushVaultWrites())).error,undefined);
  const staleReceipt=await chrome.evaluate(async id=>{
    const owner=(await Vault.db.getDataVaultIdentity()).vaultId;
    await Vault.db.updateKnowledge(id,'Remote title','First queued',owner);
    const old=(await Vault.db.listVaultQueue()).find(w=>w.kind==='knowledge');
    await Vault.db.updateKnowledge(id,'Remote title','Newest queued',owner);
    await Vault.db.removeVaultWrite(old);await Vault.db.markVaultWriteAttempt(old,'old error');
    return (await Vault.db.listVaultQueue()).find(w=>w.kind==='knowledge');
  },knowledgeId);
  assert.equal(staleReceipt.payload.body,'Newest queued');
  await chrome.evaluate(()=>Vault.synchronizeVault());await edge.evaluate(()=>Vault.syncFromVault());
  await updateKnowledge(edge,'Remote title','Other browser body');
  assert.equal((await edge.evaluate(()=>Vault.flushVaultWrites())).error,undefined);
  await updateKnowledge(chrome,'Captured title','Newest queued');
  afterDiskWrite=async path=>{
    if(path!=='知识点.md')return;
    afterDiskWrite=null;
    await updateKnowledge(chrome,'Revised title','Newest queued');
  };
  assert.equal((await chrome.evaluate(()=>Vault.flushVaultWrites())).error,undefined);
  assert.equal((await chrome.evaluate(()=>Vault.flushVaultWrites())).error,undefined);
  await edge.evaluate(()=>Vault.syncFromVault());
  savedKnowledge=(await edge.evaluate(()=>Vault.db.listKnowledge()))[0];
  assert.equal(savedKnowledge.title,'Revised title');
  assert.equal(savedKnowledge.body,'Other browser body');
  await updateKnowledge(chrome,'Remote title','Newest queued');
  assert.equal((await chrome.evaluate(()=>Vault.flushVaultWrites())).error,undefined);
  await edge.evaluate(()=>Vault.syncFromVault());
  const healthyKnowledge=readFileSync(knowledgeBook,'utf8');
  writeFileSync(knowledgeBook,healthyKnowledge.replace('<!-- peak-distance:knowledge -->',''));
  assert.ok((await edge.evaluate(()=>Vault.syncFromVault())).broken>0);
  assert.equal((await edge.evaluate(()=>Vault.db.listKnowledge())).length,1);
  writeFileSync(knowledgeBook,healthyKnowledge);
  console.log('PASS knowledge queue failure rolls back the record, disk failure preserves pending work, old receipts retain newer edits, and malformed collections never become empty libraries');

  const switched = await chrome.evaluate(async () => {
    const api = window.Vault;
    const a = window.__vaultDirectory;
    const b = await a.getDirectoryHandle('other-vault', { create:true });
    const bIdentity = await api.files.ensureVault(b);
    const record = { id:'en::cross-vault-target',language:'en',expression:'cross-vault-target',status:'saved',forms:[],createdAt:1,updatedAt:1,contexts:[] };
    await api.files.writeVocabToVault(b, record);
    await api.db.saveSnapshot({ source:'web',expression:record.expression,lang:'en',sentence:'Keep it.',url:'https://example.com',title:'Test' },{});
    await api.flushVaultWrites();
    const aIdentity = await api.db.getVaultIdentity();
    window.__permission='denied';
    await api.db.deleteEntry(record.id);
    await api.flushVaultWrites();
    await api.disconnectVault();
    window.__permission='granted';window.__vaultDirectory=b;
    await api.db.setVaultHandle('B');
    await api.adoptVault();
    const inB = (await api.files.scanVault(b)).vocab.map(v=>v.record.id);
    const pendingInB = await api.db.listVaultQueue();
    await api.disconnectVault();window.__vaultDirectory=a;await api.db.setVaultHandle('A');
    const pendingInA = await api.db.listVaultQueue(); // Disconnected work is invisible until the matching identity is restored.
    await api.adoptVault();
    return { a:aIdentity.vaultId,b:bIdentity.vaultId,inB,pendingInB,pendingInA,afterA:(await api.files.scanVault(a)).vocab.map(v=>v.record.id),afterB:(await api.files.scanVault(b)).vocab.map(v=>v.record.id) };
  });
  assert.notEqual(switched.a, switched.b);
  assert.deepEqual(switched.inB, ['en::cross-vault-target']);
  assert.equal(switched.pendingInB.length,0);
  assert.ok(!switched.afterA.includes('en::cross-vault-target'));
  assert.deepEqual(switched.afterB,['en::cross-vault-target']);
  console.log('PASS failed deletion stays with vault A; connecting B imports no A records, preserves its matching record, and reconnecting A commits only A work');


  const isolation = await chrome.evaluate(async () => {
    const api=Vault, a=__vaultDirectory;
    const b=await a.getDirectoryHandle('isolated-vault',{create:true});
    const source={source:'web',lang:'en',url:'https://example.com/a',title:'A'};
    await api.db.saveSnapshot({...source,expression:'a-private',sentence:'A only original sentence.'},{});
    await api.db.saveSnapshot({...source,expression:'owner',sentence:'A version.'},{});
    await api.db.setEntryNote('en::owner','A note');
    await browser.storage.local.set({defaultComprehensionLang:'fr',comprehensionOverrides:{ja:'en'}});
    await api.enqueuePreferenceWrite();await api.synchronizeVault();
    await api.db.putVaultRaw('conflict:scoped',{owner:'A'});
    const knowledge=(await api.db.listKnowledge())[0];
    const knowledgeOwner=(await api.db.getDataVaultIdentity()).vaultId;
    const other={id:'en::owner',language:'en',expression:'owner',status:'known',note:'B note',forms:[],createdAt:1,updatedAt:2,contexts:[]};
    await api.files.ensureVault(b);await api.files.writeVocabToVault(b,other);
    const edit=await api.files.editCollection(b,'knowledge');edit.set({...knowledge,body:'B independent body'});await edit.commit();
    await api.files.writePreferenceToVault(b,{defaultComprehensionLang:'de',comprehensionOverrides:{}});
    await api.disconnectVault();__vaultDirectory=b;await api.db.setVaultHandle('B');await api.adoptVault();
    const inB={keys:(await api.db.listEntries()).map(e=>e.key),note:(await api.db.getEntry(other.id)).note,
      staleEdit:await api.db.setEntryNote('en::a-private','Must not copy A'),knowledge:(await api.db.listKnowledge())[0].body,conflict:await api.db.getVaultRaw('conflict:scoped'),preference:await browser.storage.local.get(['defaultComprehensionLang'])};
    try {await api.db.updateKnowledge(knowledge.id,'Stale A title','Stale A body',knowledgeOwner);inB.staleKnowledgeRejected=false;}catch{inB.staleKnowledgeRejected=true;}
    inB.staleStatus=await api.db.setStatus(other.id,'saved',knowledgeOwner);
    inB.staleNote=await api.db.setEntryNote(other.id,'Stale A note',knowledgeOwner);
    await api.db.setEntryNote(other.id,'B revised note');await api.synchronizeVault();
    await api.disconnectVault();__vaultDirectory=a;await api.db.setVaultHandle('A');await api.adoptVault();
    const inA={keys:(await api.db.listEntries()).map(e=>e.key),knowledge:(await api.db.listKnowledge())[0].body,note:(await api.db.getEntry(other.id)).note,conflict:await api.db.getVaultRaw('conflict:scoped'),preference:await browser.storage.local.get(['defaultComprehensionLang','comprehensionOverrides'])};
    return {inB,inA,bFile:(await api.files.scanVault(b)).vocab.map(v=>({id:v.record.id,note:v.note}))};
  });
  assert.deepEqual(isolation.inB.keys,['en::owner']);assert.equal(isolation.inB.note,'B note');
  assert.equal(isolation.inB.staleEdit,false);assert.equal(isolation.inB.conflict,null);
  assert.equal(isolation.inB.knowledge,'B independent body');assert.equal(isolation.inB.staleKnowledgeRejected,true);assert.equal(isolation.inA.knowledge,'Newest queued');
  assert.equal(isolation.inB.staleStatus,false);assert.equal(isolation.inB.staleNote,false);
  assert.equal(isolation.inB.preference.defaultComprehensionLang,'de');
  assert.ok(isolation.inA.keys.includes('en::a-private'));assert.equal(isolation.inA.note,'A note');
  assert.deepEqual(isolation.inA.conflict,{owner:'A'});
  assert.deepEqual(isolation.inA.preference,{defaultComprehensionLang:'fr',comprehensionOverrides:{ja:'en'}});
  assert.deepEqual(isolation.bFile,[{id:'en::owner',note:'B revised note'}]);
  console.log('PASS switching libraries isolates running records, same-ID values, preferences and conflicts; returning restores the original library without copying data');

  await chrome.evaluate(async()=>{
    const api=Vault,source={source:'web',lang:'en',url:'https://example.com',title:'Offline'};
    await api.db.saveSnapshot({...source,expression:'offline-note',sentence:'Offline note.'},{});
    await api.db.saveSnapshot({...source,expression:'offline-delete',sentence:'Offline delete.'},{});
    await api.synchronizeVault();await api.disconnectVault();
    await api.db.setEntryNote('en::offline-note','Saved while disconnected');
    await api.db.deleteEntry('en::offline-delete');
    await api.db.saveSnapshot({...source,expression:'offline-new',sentence:'Offline new.'},{});
  });
  // Reload the modules so reconnect cannot depend on worker memory.
  await chrome.addScriptTag({content:bundle.outputFiles[0].text});
  const offline=await chrome.evaluate(async()=>{
    const api=Vault;await api.db.setVaultHandle('A');const adoption=await api.adoptVault();
    const scan=await api.files.scanVault(__vaultDirectory);
    return {ok:adoption.ok,note:scan.vocab.find(v=>v.record.id==='en::offline-note')?.note,
      newSaved:scan.vocab.some(v=>v.record.id==='en::offline-new'),deletedFile:!scan.vocab.some(v=>v.record.id==='en::offline-delete'),
      deletedLocal:!await api.db.getEntry('en::offline-delete'),pending:await api.db.listVaultQueue()};
  });
  assert.equal(offline.ok,true);assert.equal(offline.note,'Saved while disconnected');assert.equal(offline.newSaved,true);
  assert.equal(offline.deletedFile,true);assert.equal(offline.deletedLocal,true);assert.equal(offline.pending.length,0);
  console.log('PASS disconnected additions, edits and deletions survive module restart and commit on reconnect without resurrection');

  await chrome.evaluate(async id=>{
    await Vault.disconnectVault();const owner=(await Vault.db.getDataVaultIdentity()).vaultId;
    await Vault.db.updateKnowledge(id,'Offline knowledge title','Offline knowledge body',owner);
    await Vault.db.setVaultHandle('A');await Vault.adoptVault();
  },knowledgeId);
  await edge.evaluate(()=>Vault.syncFromVault());
  assert.equal((await edge.evaluate(()=>Vault.db.listKnowledge()))[0].body,'Offline knowledge body');
  await updateKnowledge(edge,'Stale pending title','Offline knowledge body');
  await chrome.evaluate(id=>Vault.db.deleteKnowledge(id),knowledgeId);
  failDiskWritePath='知识点.md';
  assert.equal((await chrome.evaluate(()=>Vault.flushVaultWrites())).error,'io');
  assert.ok(readFileSync(knowledgeBook,'utf8').includes(knowledgeId));
  assert.ok((await chrome.evaluate(()=>Vault.db.listVaultQueue())).some(w=>w.recordId===knowledgeId));
  assert.equal((await chrome.evaluate(()=>Vault.flushVaultWrites())).error,undefined);
  const deletedKnowledge = await chrome.evaluate(() => Vault.files.scanVault(__vaultDirectory));
  assert.ok(!deletedKnowledge.knowledge.some(({record}) => record.id === knowledgeId));
  assert.ok(deletedKnowledge.deletedKnowledge.includes(knowledgeId));
  assert.ok(!(await chrome.evaluate(()=>Vault.db.listKnowledge())).length);
  await edge.evaluate(()=>Vault.synchronizeVault());
  assert.ok(!(await edge.evaluate(()=>Vault.db.listKnowledge())).length);
  const staleKnowledgeConflict=await edge.evaluate(id=>Vault.db.getVaultRaw(`conflict:knowledge:${id}`),knowledgeId);
  assert.equal(staleKnowledgeConflict.local.title,'Stale pending title');assert.equal(staleKnowledgeConflict.remote,null);
  assert.match((await edge.evaluate(()=>Vault.db.getVaultStatus())).lastError,/conflict/);
  await chrome.evaluate(record=>Vault.enqueueKnowledgeWrite(record),firstKnowledge.first.record);
  assert.ok(!(await chrome.evaluate(()=>Vault.db.listVaultQueue())).some(w=>w.kind==='knowledge'));
  const resavedKnowledge=await chrome.evaluate(async record=>{
    const {db,emptyChat}=Vault,owner=(await db.getDataVaultIdentity()).vaultId;
    const chat={...emptyChat(),id:record.origin.chatId,snapshots:[{source:record.source,version:1,createdAt:1,label:'A',blocks:record.quotes}],messages:[{id:'q',role:'user',turnId:'t',text:record.title,snapshotVersion:1,at:1},{id:record.origin.messageId,role:'assistant',turnId:'t',text:record.body,state:'done',at:2}]};
    await db.upsertChatRecordFromVault(chat);
    const saved=await db.saveAnswerKnowledge(chat.id,record.origin.messageId,record.title,record.body,owner);
    await db.clearChat(chat.id);await Vault.flushVaultWrites();return saved;
  },firstKnowledge.first.record);
  assert.notEqual(resavedKnowledge.record.id,knowledgeId);assert.equal(resavedKnowledge.existing,false);
  await edge.evaluate(()=>Vault.syncFromVault());
  assert.equal((await edge.evaluate(()=>Vault.db.listKnowledge()))[0].id,resavedKnowledge.record.id);
  console.log('PASS knowledge retains ownership while disconnected and across libraries; deletion reaches stale pending copies without resurrection, and explicit resave gets a new ID');

  const conflictLifecycle=await chrome.evaluate(async()=>{
    const api=Vault,id='en::conflict-cleanup';
    await api.db.saveSnapshot({source:'web',expression:'conflict-cleanup',lang:'en',sentence:'Conflict.',url:'https://example.com',title:'Conflict'},{});
    await api.flushVaultWrites();const original=api.entryViewToVaultRecord(await api.db.getEntry(id));
    await api.db.setStatus(id,'known');await api.files.writeVocabToVault(__vaultDirectory,{...original,status:'learning'});
    const failed=await api.synchronizeVault();const conflict=await api.db.getVaultRaw('conflict:'+id);
    await api.db.setStatus(id,'learning');await api.synchronizeVault();const resolved=await api.db.getVaultRaw('conflict:'+id);
    await api.db.putVaultRaw('conflict:'+id,conflict);await api.db.deleteEntry(id);await api.flushVaultWrites();
    return {failed:failed.error,existed:!!conflict,resolved,deleted:await api.db.getVaultRaw('conflict:'+id)};
  });
  assert.equal(conflictLifecycle.failed,'conflict');assert.equal(conflictLifecycle.existed,true);
  assert.equal(conflictLifecycle.resolved,null);assert.equal(conflictLifecycle.deleted,null);
  console.log('PASS successful conflict resolution and record deletion remove obsolete conflict copies');

  await chrome.evaluate(async()=>{
    const api=Vault,id='newer-remote-chat';
    await api.db.appendChatTurn({chatId:id,turnId:'local-turn',requestId:'local-request',question:'Local question',quote:null,snapshotVersion:0,segmentIndex:0,scopeLabel:'Plain',context:api.emptyChat(),create:true});
    await api.db.saveAssistantProgress({chatId:id,requestId:'local-request',text:'Local answer',state:'done'});await api.flushVaultWrites();
  });
  await edge.evaluate(() => Vault.syncFromVault());
  await edge.evaluate(async()=>{
    const api=Vault,id='newer-remote-chat';
    await api.db.appendChatTurn({chatId:id,turnId:'remote-turn',requestId:'remote-request',question:'New remote question',quote:null,snapshotVersion:0,segmentIndex:0,scopeLabel:'Plain'});
    await api.db.saveAssistantProgress({chatId:id,requestId:'remote-request',text:'New remote answer',state:'done'});await api.flushVaultWrites();
  });
  const protectedDelete=await chrome.evaluate(async()=>{
    const api=Vault,id='newer-remote-chat';await api.db.clearChat(id);const result=await api.flushVaultWrites();
    const scan=await api.files.scanVault(__vaultDirectory);
    const file=scan.chats.map(c=>api.files.parseChatDocument(c.text)).find(c=>c.id===id);
    return {result,messages:file.messages.map(m=>m.text),tombstoned:scan.deletedChats.includes(id),conflict:await api.db.getVaultRaw('conflict:chat:'+id),pending:(await api.db.listVaultQueue()).filter(w=>w.recordId===id)};
  });
  assert.equal(protectedDelete.result.error,'conflict');assert.equal(protectedDelete.tombstoned,false);
  assert.ok(protectedDelete.messages.includes('New remote answer'));assert.ok(protectedDelete.conflict);assert.equal(protectedDelete.pending.length,1);
  console.log('PASS deleting from an older browser preserves newer remote messages and records a durable conflict without a deletion marker');

  await chrome.evaluate(async()=>{
    const api=Vault,id='delete-during-write';
    await api.db.appendChatTurn({chatId:id,turnId:'race-turn',requestId:'race-request',question:'Race question',quote:null,snapshotVersion:0,segmentIndex:0,scopeLabel:'Plain',context:api.emptyChat(),create:true});
    await api.db.saveAssistantProgress({chatId:id,requestId:'race-request',text:'Race answer',state:'done'});await api.flushVaultWrites();
    await api.db.clearChat(id);
  });
  editChatDuringDeletion=true;
  const racedDelete=await chrome.evaluate(async()=>{
    const api=Vault,id='delete-during-write';const result=await api.flushVaultWrites(),scan=await api.files.scanVault(__vaultDirectory);
    return {error:result.error,tombstoned:scan.deletedChats.includes(id),file:scan.chats.find(c=>c.text.includes('id: '+id+'\n'))?.text,
      conflict:await api.db.getVaultRaw('conflict:chat:'+id)};
  });
  assert.equal(racedDelete.error,'conflict');assert.equal(racedDelete.tombstoned,false);
  assert.ok(racedDelete.file.includes('REMOTE UPDATE DURING DELETE'));
  assert.ok(racedDelete.conflict.remote.some(file=>file.text.includes('REMOTE UPDATE DURING DELETE')));
  console.log('PASS external edits during deletion roll back the new deletion marker and retain a recoverable conflict');

  // These deletion conflicts have been asserted; isolate the following independent cases.
  await chrome.evaluate(async () => { for (const write of await Vault.db.listVaultQueue()) if (write.kind === 'chat' && write.payload === null) await Vault.db.removeVaultWrite(write); });

  await chrome.evaluate(async () => {
    for (let i = 0; i < 20; i++) await Vault.db.saveSnapshot({ source:'web', expression:`batch${i}`, sentence:`Batch sentence ${i}.`, url:'https://example.com/batch', title:'Batch', lang:'en' }, {});
    for (let i = 0; i < 3; i++) await Vault.db.saveSentence({ id:`batch-sentence-${i}`, language:'en', text:`Sentence ${i}`, video:{videoId:'batch-video',trackId:'en',trackKind:'manual',trackLang:'en',startMs:i}, endMs:i+1, title:'Batch', createdAt:i });
  });
  diskWrites = [];
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
  assert.equal(diskWrites.filter(path => path === '生词本.md').length, 1);
  assert.equal(diskWrites.filter(path => path === '句子.md').length, 1);
  await edge.evaluate(() => Vault.syncFromVault());
  assert.equal((await edge.evaluate(() => Vault.db.listEntries('batch'))).length, 20);
  console.log('PASS a mixed batch publishes each collection once and restores all records in the other profile');

  await chrome.evaluate(async () => { for (let i = 0; i < 4; i++) await Vault.db.setEntryNote(`en::batch${i}`, 'RETRY THIS BATCH'); });
  failDiskWritePath = '生词本.md';
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'io');
  assert.equal((await chrome.evaluate(() => Vault.db.listVaultQueue())).filter(w => w.recordId.startsWith('en::batch')).length, 4);
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
  await edge.evaluate(() => Vault.syncFromVault());
  assert.equal((await edge.evaluate(() => Vault.db.getEntry('en::batch0'))).note, 'RETRY THIS BATCH');
  console.log('PASS a failed collection publish retains every pending revision and retries without losing notes');

  await chrome.evaluate(async () => { for (let i = 0; i < 2; i++) await Vault.db.setEntryNote(`en::batch${i}`, 'CAPTURED BATCH'); });
  afterDiskWrite = async path => {
    if (path !== '生词本.md') return;
    afterDiskWrite = null;
    await chrome.evaluate(() => Vault.db.setEntryNote('en::batch0', 'NEWER LOCAL EDIT'));
  };
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
  const newerPending = (await chrome.evaluate(() => Vault.db.listVaultQueue())).find(w => w.recordId === 'en::batch0');
  assert.equal(newerPending.payload.note, 'NEWER LOCAL EDIT');
  assert.equal((await chrome.evaluate(() => Vault.db.getEntry('en::batch0'))).note, 'NEWER LOCAL EDIT');
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
  console.log('PASS publishing a captured batch cannot replace or dequeue a newer local edit');

  for (const [number,first] of [[8,chrome],[9,edge]]) {
    const id=`en::batch${number}`;
    await chrome.evaluate(async id=>{
      const context=(await Vault.db.getEntry(id)).contexts[0];
      await Vault.db.backfillResult(context.id,{kind:'translation',source:'google-gtx',text:'Ordinary translation'});
    },id);
    await edge.evaluate(async id=>{
      const context=(await Vault.db.getEntry(id)).contexts[0];
      await Vault.db.backfillResult(context.id,undefined,{kind:'ai-context',source:'ai',text:'AI explanation',sentence:context.sentence});
    },id);
    const second=first===chrome?edge:chrome;
    assert.equal((await first.evaluate(()=>Vault.flushVaultWrites())).error,undefined);
    assert.equal((await second.evaluate(()=>Vault.flushVaultWrites())).error,undefined);
    await first.evaluate(()=>Vault.syncFromVault());
    for(const page of [chrome,edge]) {
      const context=(await page.evaluate(id=>Vault.db.getEntry(id),id)).contexts[0];
      assert.equal(context.result.text,'Ordinary translation');
      assert.equal(context.explanation.text,'AI explanation');
    }
  }

  for (const [id, loseReceipt, latest] of [['en::batch4', false, 'known'], ['en::batch5', true, 'saved']]) {
    await edge.evaluate(id => Vault.db.setEntryNote(id, 'OTHER BROWSER NOTE'), id);
    assert.equal((await edge.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    await chrome.evaluate(id => Vault.db.setStatus(id, 'learning'), id);
    afterDiskWrite = async path => {
      if (path !== '生词本.md') return;
      afterDiskWrite = null;
      await chrome.evaluate(({ id, latest }) => Vault.db.setStatus(id, latest), { id, latest });
      if (loseReceipt) throw Error('Controlled loss of publish acknowledgement');
    };
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, loseReceipt ? 'io' : undefined);
    if (loseReceipt) await chrome.addScriptTag({content:bundle.outputFiles[0].text});
    assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    await edge.evaluate(() => Vault.syncFromVault());
    const actual = await edge.evaluate(id => Vault.db.getEntry(id), id);
    assert.equal(actual.status, latest);
    assert.equal(actual.note, 'OTHER BROWSER NOTE');
  }

  for (const [id, deleteFirst] of [['en::batch6', false], ['en::batch7', true]]) {
    await chrome.evaluate(id => Vault.db.deleteEntry(id), id);
    await edge.evaluate(id => Vault.db.setEntryNote(id, 'KEEP NOTE OR REPORT CONFLICT'), id);
    const [first, second] = deleteFirst ? [chrome, edge] : [edge, chrome];
    assert.equal((await first.evaluate(() => Vault.flushVaultWrites())).error, undefined);
    assert.equal((await second.evaluate(() => Vault.flushVaultWrites())).error, 'conflict');
    const conflict = await second.evaluate(id => Vault.db.getVaultRaw('conflict:'+id), id);
    assert.equal((deleteFirst ? conflict.local : conflict.remote).note, 'KEEP NOTE OR REPORT CONFLICT');
    assert.equal(deleteFirst ? conflict.remote : conflict.local, null);
    await second.evaluate(async id => {
      const write = (await Vault.db.listVaultQueue()).find(w => w.recordId === id);
      if (!write) throw Error('Missing pending conflict');
      await Vault.db.removeVaultWrite(write);
    }, id);
  }
  await chrome.evaluate(() => Vault.db.deleteSentence('batch-sentence-1'));
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
  const stale = await edge.evaluate(async () => (await Vault.db.listSentences()).find(s => s.id === 'batch-sentence-1'));
  await edge.evaluate(sentence => Vault.db.saveSentence({...sentence, zh: 'stale translation'}), stale);
  assert.equal((await edge.evaluate(() => Vault.flushVaultWrites())).error, 'conflict');
  assert.ok(!readFileSync(join(directory, '句子.md'), 'utf8').includes('batch-sentence-1'));
  await chrome.evaluate(sentence => Vault.db.saveSentence(sentence), stale);
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
  assert.ok(readFileSync(join(directory, '句子.md'), 'utf8').includes('batch-sentence-1'));
  await edge.evaluate(async sentence => {
    const write = (await Vault.db.listVaultQueue()).find(w => w.recordId === sentence.id);
    if (!write) throw Error('Missing stale sentence conflict');
    await Vault.db.removeVaultWrite(write);
    await Vault.syncFromVault();
  }, stale);

  await chrome.evaluate(async () => {
    await Vault.db.deleteEntry('en::batch1');
    await Vault.db.setEntryNote('en::batch2', 'MIXED UPDATE');
  });
  failDiskWritePath = '生词本.md';
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'io');
  const hasBatchOne = () => chrome.evaluate(async () => (await Vault.files.scanVault(__vaultDirectory)).vocab
    .some(({record}) => record.id === 'en::batch1'));
  assert.equal(await hasBatchOne(), true);
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
  assert.equal(await hasBatchOne(), false);
  await edge.evaluate(() => Vault.syncFromVault());
  assert.equal(await edge.evaluate(() => Vault.db.getEntry('en::batch1')), null);
  assert.equal((await edge.evaluate(() => Vault.db.getEntry('en::batch2'))).note, 'MIXED UPDATE');
  console.log('PASS a mixed update/deletion batch retains recovery data until visible deletion succeeds');

  await chrome.evaluate(() => Vault.db.setEntryNote('en::batch3', 'LOCAL NOTE AFTER EXTERNAL EDIT'));
  let bookReads = 0;
  beforeDiskRead = async path => {
    if (path !== '生词本.md' || ++bookReads !== 2) return;
    beforeDiskRead = null;
    const book = join(directory,'生词本.md');
    writeFileSync(book,readFileSync(book,'utf8')+'\n### 外部笔记\nEXTERNAL COLLECTION NOTE\n');
  };
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'conflict');
  assert.ok((await chrome.evaluate(() => Vault.db.listVaultQueue())).some(w => w.recordId === 'en::batch3'));
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
  assert.ok(readFileSync(join(directory,'生词本.md'),'utf8').includes('EXTERNAL COLLECTION NOTE'));
  console.log('PASS external collection changes stop publication; retry preserves the external note');

  const material = text => ({ version:1, source:{sourceType:'article',sourceKey:'web:quality',title:'Source',url:'https://example.com/quality'}, label:'Quality material', createdAt:1, blocks:[{id:'p1',text}] });

  await addTurn(chrome, 'write-receipt', 'Committed before receipt');
  failDiskWritePath = '.peak-distance/index.json';
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'io');
  assert.ok((await chrome.evaluate(() => Vault.db.listVaultQueue())).some(w => w.recordId === 'write-receipt'));
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, undefined);
  assert.equal((await chrome.evaluate(() => Vault.db.listVaultQueue())).length, 0);
  console.log('PASS chat publication is idempotent after a durable file write loses its index receipt');

  await addTurn(chrome, 'material-race', 'Base');
  await chrome.evaluate(() => Vault.flushVaultWrites());
  await addTurn(chrome, 'material-race', 'Local continuation', material('Local material'));
  editChatDuringMaterialWrite = 'material-race';
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'conflict');
  assert.ok(readFileSync(chatFile('material-race'), 'utf8').includes('REMOTE CHANGE DURING MATERIAL WRITE'));
  assert.ok(await chrome.evaluate(() => Vault.db.getVaultRaw('conflict:chat:material-race')));
  console.log('PASS an external edit during material publication prevents replacing the chat and preserves a conflict');

  await checkChatConflicts(chrome, edge);

  await addTurn(edge, 'material-collision', 'Base');
  await edge.evaluate(() => Vault.flushVaultWrites());
  await chrome.evaluate(() => Vault.syncFromVault());
  const remoteMaterial = await edge.evaluate(snapshot => Vault.chatFormat.serializeMaterialSnapshot('material-collision', snapshot), material('REMOTE MATERIAL'));
  const collisionPath = '材料/collision-v1.md';
  writeFileSync(join(directory, collisionPath), remoteMaterial);
  const indexPath = join(directory, '.peak-distance/index.json');
  writeFileSync(indexPath, JSON.stringify({ ...JSON.parse(readFileSync(indexPath,'utf8')), 'material-collision::v1':collisionPath }));
  const baseChat = readFileSync(chatFile('material-collision'), 'utf8');
  await addTurn(chrome, 'material-collision', 'Question on local material', material('LOCAL MATERIAL'));
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'conflict');
  assert.equal(readFileSync(chatFile('material-collision'), 'utf8'), baseChat);
  assert.equal(readFileSync(join(directory, collisionPath), 'utf8'), remoteMaterial);
  const materialConflict = await chrome.evaluate(() => Vault.db.getVaultRaw('conflict:chat:material-collision'));
  assert.equal(materialConflict.local.snapshots[0].blocks[0].text, 'LOCAL MATERIAL');
  assert.ok(materialConflict.remote.some(file => file.text.includes('REMOTE MATERIAL')));
  console.log('PASS an existing material version must match its content before any referencing chat is published');
  writeFileSync(join(directory, collisionPath), 'Broken material');
  assert.ok((await chrome.evaluate(() => Vault.db.listVaultQueue())).some(w => w.recordId === 'material-collision'));
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'format');
  assert.equal(readFileSync(chatFile('material-collision'), 'utf8'), baseChat);
  writeFileSync(join(directory, collisionPath), remoteMaterial);

  await addTurn(edge, 'unknown-base-chat', 'Remote base');
  await edge.evaluate(() => Vault.flushVaultWrites());
  const withoutBase = await edge.evaluate(() => Vault.db.getChat('unknown-base-chat', () => true));
  await chrome.evaluate(record => Vault.db.upsertChatRecordFromVault(record), withoutBase);
  await addTurn(chrome, 'unknown-base-chat', 'Local change without base');
  const unknownBaseFile = readFileSync(chatFile('unknown-base-chat'), 'utf8');
  assert.equal((await chrome.evaluate(() => Vault.flushVaultWrites())).error, 'conflict');
  assert.equal(readFileSync(chatFile('unknown-base-chat'), 'utf8'), unknownBaseFile);
  assert.ok(await chrome.evaluate(() => Vault.db.getVaultRaw('conflict:chat:unknown-base-chat')));
  console.log('PASS malformed materials report format errors; a local copy without a shared base cannot overwrite remote history');

  const raced = legacy.replaceAll('en::legacy', 'en::race').replaceAll('expression: legacy', 'expression: race');
  writeFileSync(join(directory, '词汇/en/race.md'), raced);
  editLegacyDuringBackup = true;
  await assert.rejects(edge.evaluate(() => window.Vault.syncFromVault()), /conflict: legacy file changed/);
  assert.ok(readFileSync(join(directory, '词汇/en/race.md'), 'utf8').includes('LATEST USER NOTE'));
  console.log('PASS legacy changes during backup are retained and migration stops with a conflict');
  }
} finally {
  await Promise.all(contexts.map((context) => context.close()));
  await new Promise((done) => server.close(() => done()));
  assert.ok(resolve(workspace).startsWith(resolve(tmpdir()) + sep) && workspace.includes("pd-vault-sync-"));
  rmSync(workspace, { recursive: true, force: true });
}
