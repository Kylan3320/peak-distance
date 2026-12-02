/* The static demo can round-trip its own folders. The Android host owns general vault import. */
window.mountCinemaVault = function (app) {
  const codec = PeakCinemaProtocol.vaultFormat,
    catalog = window.cinemaCatalog;
  const bookKey = 'peak-distance:cinema-book:v1',
    chatKey = 'peak-distance:cinema-conversations:v2';
  const details = app.querySelector('.vault-setting'),
    status = details.querySelector('.vault-status');
  const memo = '.peak-distance/mobile-demo.json';
  const idFile = '.peak-distance/identity.json';
  function current() {
    const book = Object.fromEntries(catalog.films.map((f) => [f.id, catalog.getMarks(f)]));
    book.points = catalog.points();
    const chat = JSON.parse(
      localStorage.getItem(chatKey) ||
        localStorage.getItem('peak-distance:moon-conversations:v1') ||
        '{}',
    );
    const exchange = JSON.parse(localStorage.getItem(bookKey) || '{}').exchange || {};
    return { book, exchange, sessions: (chat.sessions || []).filter((s) => s.messages?.length) };
  }
  function occupied() {
    const { book, sessions } = current();
    return sessions.length || Object.values(book).some((list) => list.length);
  }
  function scene(film, i) {
    const cue = film.cues[i],
      base = film.offset || 0,
      videoId = film.youtubeId || film.id;
    const video = {
      videoId,
      trackId: 'en',
      trackKind: 'manual',
      trackLang: 'en',
      startMs: Math.round((base + cue[0]) * 1000),
    };
    const endMs = Math.round((base + (film.cues[i + 1]?.[0] ?? film.duration)) * 1000);
    const url =
      catalog.shareUrl(film, cue[0]) ||
      new URL('cinema.html#video=' + film.id + '&t=' + cue[0], location.href).href;
    const source = { sourceKey: 'yt:' + videoId, sourceType: 'youtube', video, title: film.title, url };
    return {
      cue,
      source,
      video,
      endMs,
      block: { id: 'p1', text: cue[1], startMs: video.startMs, endMs },
    };
  }
  function project(data, identity) {
    const files = new Map(),
      vocab = new Map(),
      sentences = [],
      knowledge = [],
      index = {};
    const at = identity.createdAt;
    const notes = data.exchange?.notes || {};
    for (const film of catalog.films) {
      for (const key of data.book[film.id] || []) {
        const [n, word] = key.split('|'),
          { cue, video, endMs, source } = scene(film, Number(n));
        if (word) {
          const id = codec.entryKeyOf('en', word);
          if (!vocab.has(id))
            vocab.set(id, {
              id,
              language: 'en',
              expression: word,
              status: notes.vocab?.[id]?.status || 'saved',
              note: notes.vocab?.[id]?.note || '',
              forms: [],
              contexts: [],
              createdAt: at,
              updatedAt: at,
            });
          vocab.get(id).contexts.push({
            sentence: cue[1],
            url: source.url,
            title: film.title,
            sourceType: 'video',
            video,
            createdAt: at,
            definition: film.words[word][1],
          });
        } else
          sentences.push({
            id: codec.sentenceId(video, cue[1]),
            language: 'en',
            text: cue[1],
            translation: cue[2],
            video,
            endMs,
            title: film.title,
            createdAt: at,
          });
      }
    }
    for (const point of data.book.points) {
      const { source, block } = scene(catalog.find(point.filmId), point.i);
      const parts = point.id.split('/');
      knowledge.push({
        id: point.id,
        title: point.title,
        body: point.text,
        language: 'en',
        source,
        quotes: [block],
        origin: { type: 'answer', chatId: parts[0], messageId: parts[0] + ':a' + (parts[1] || 0) },
        createdAt: at,
        updatedAt: at,
      });
    }
    function collection(kind, records, encode) {
      const doc = codec.emptyCollection(kind);
      doc.documents = records.map((r) => {
        const retained = notes[kind]?.[r.id]?.document;
        if (!retained) return encode(r);
        const text =
          kind === 'vocab'
            ? codec.applyVocabToDocument(r, retained)
            : codec.applySentenceToDocument(r, retained);
        if (typeof text !== 'string') throw Error('无法保留学习笔记');
        return text;
      });
      const meta =
        kind === 'knowledge'
          ? { deletedKnowledge: [] }
          : { [kind]: Object.fromEntries(records.map((r) => [r.id, r])) };
      doc.metadata = JSON.stringify(meta).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
      files.set(codec.COLLECTION_FILES[kind], codec.serializeCollection(doc, kind));
    }
    collection('vocab', [...vocab.values()], codec.serializeVocabRecord);
    collection('sentence', sentences, codec.serializeSentenceRecord);
    collection('knowledge', knowledge, codec.serializeKnowledge);
    for (const session of data.sessions) {
      const snapshots = [],
        messages = [];
      session.messages.forEach((m, n) => {
        const time = m.at || at,
          turnId = session.id + ':' + n;
        const user = { id: session.id + ':q' + n, role: 'user', turnId, text: m.q, at: time };
        if (m.ref) {
          const film = catalog.find(m.ref.filmId || 'reading-the-moon'),
            r = m.ref,
            version = snapshots.length + 1;
          const blocks = film.cues
            .slice(r.from, r.to + 1)
            .map((_, j) => ({ ...scene(film, r.from + j).block, id: 'p' + (j + 1) }));
          const snap = {
            version,
            createdAt: time,
            label: film.title,
            source: scene(film, r.from).source,
            blocks,
          };
          snapshots.push(snap);
          user.snapshotVersion = version;
          user.quote = { blockIds: blocks.map((b) => b.id), expression: r.word || r.focus };
          const materialId = codec.materialIdOf(session.id, version);
          index[materialId] = '材料/' + session.id + '-v' + version + '.md';
          files.set(index[materialId], codec.serializeMaterialSnapshot(session.id, snap));
        }
        messages.push(user, {
          id: session.id + ':a' + n,
          role: 'assistant',
          turnId,
          text: m.a || '',
          state: m.status === 'pending' ? 'interrupted' : m.status || 'done',
          at: time,
        });
      });
      const source = snapshots.at(-1)?.source || null;
      const title = session.messages[0].q;
      const safeTitle =
        title
          .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
          .trim()
          .slice(0, 32) || '对话';
      index[session.id] = '对话/' + safeTitle + '-' + session.id + '.md';
      files.set(
        index[session.id],
        codec.serializeChatRecord(
          {
            id: session.id,
            title,
            source,
            sourceKey: source?.sourceKey || null,
            updatedAt: messages.at(-1).at,
            activeSnapshotVersion: snapshots.at(-1)?.version || null,
            snapshots,
            messages,
          },
          notes.chat?.[session.id],
        ),
      );
    }
    files.set(
      '偏好.md',
      codec.serializePreferenceRecord({ defaultComprehensionLang: 'zh-CN', comprehensionOverrides: {} }),
    );
    files.set('.peak-distance/index.json', JSON.stringify(index));
    files.set(idFile, JSON.stringify(identity));
    return files;
  }
  function validate(data) {
    if (!data?.book || !Array.isArray(data.sessions) || !Array.isArray(data.book.points))
      throw Error('无法读取学习库');
    for (const [id, marks] of Object.entries(data.book)) {
      if (id === 'points') continue;
      const f = catalog.find(id);
      if (
        !f ||
        !Array.isArray(marks) ||
        !marks.every((key) => {
          if (typeof key !== 'string') return false;
          const [i, w] = key.split('|');
          return /^\d+$/.test(i) && f.cues[i] && (w === '' || Object.hasOwn(f.words, w));
        })
      )
        throw Error('学习记录包含无法识别的来源');
    }
    for (const p of data.book.points)
      if (
        !catalog.find(p.filmId)?.cues[p.i] ||
        ![p.id, p.title, p.text].every((v) => typeof v === 'string' && v)
      )
        throw Error('无法读取知识点');
    for (const s of data.sessions) {
      if (!/^[\w-]+$/.test(s.id) || !Array.isArray(s.messages) || !s.messages.length)
        throw Error('无法读取对话');
      for (const m of s.messages) {
        if (typeof m.q !== 'string' || typeof m.a !== 'string') throw Error('无法读取对话');
        if (m.ref) {
          const f = catalog.find(m.ref.filmId || 'reading-the-moon');
          if (
            !Number.isInteger(m.ref.from) ||
            !Number.isInteger(m.ref.to) ||
            m.ref.to < m.ref.from ||
            !f?.cues[m.ref.from] ||
            !f.cues[m.ref.to]
          )
            throw Error('无法读取对话引用');
        }
      }
    }
  }
  async function fileAt(root, path, create = false) {
    const parts = path.split('/');
    for (const part of parts.slice(0, -1)) root = await root.getDirectoryHandle(part, { create });
    return root.getFileHandle(parts.at(-1), { create });
  }
  async function readFile(root, path) {
    return (await (await (await fileAt(root, path)).getFile()).text()).replace(/\r\n/g, '\n');
  }
  async function exportLibrary(parent) {
    const data = current();
    const identity = data.exchange.identity || {
      vaultId: crypto.randomUUID(),
      formatVersion: codec.VAULT_FORMAT_VERSION,
      createdAt: Date.now(),
    };
    if (!data.exchange.identity) {
      data.exchange.identity = identity;
      const book = JSON.parse(localStorage.getItem(bookKey) || '{}');
      localStorage.setItem(bookKey, JSON.stringify({ ...book, exchange: data.exchange }));
    }
    validate(data);
    const files = project(data, identity);
    const root = await parent.getDirectoryHandle('Peak Distance-' + crypto.randomUUID().slice(0, 8), {
      create: true,
    });
    for await (const _ of root.keys()) throw Error('目标文件夹已有内容，请重新选择位置');
    // The restore marker is last, so an interrupted export cannot be accepted as complete.
    files.set(memo, JSON.stringify({ version: 1, data }));
    for (const [path, text] of files) {
      const stream = await (await fileAt(root, path, true)).createWritable();
      await stream.write(text);
      await stream.close();
    }
    return '已导出至 ' + root.name;
  }
  function readNotes(path, before, after, notes) {
    if (path.startsWith('对话/')) {
      const old = codec.parseChatDocument(before),
        edited = codec.parseChatDocument(after);
      if ('error' in old || 'error' in edited) return false;
      const { notes: oldNotes, ...oldChat } = old,
        { notes: changed, ...newChat } = edited;
      if (JSON.stringify(oldChat) !== JSON.stringify(newChat)) return false;
      (notes.chat ??= {})[old.id] = changed;
      return true;
    }
    const kind =
      path === codec.COLLECTION_FILES.vocab
        ? 'vocab'
        : path === codec.COLLECTION_FILES.sentence
          ? 'sentence'
          : null;
    if (!kind) return false;
    const base = codec.parseCollection(before, kind),
      edited = codec.parseCollection(after, kind);
    if (
      base.metadata !== edited.metadata ||
      base.prefix !== edited.prefix ||
      base.documents.length !== edited.documents.length
    )
      return false;
    const parse = kind === 'vocab' ? codec.parseVocabDocument : codec.parseSentenceDocument;
    const entries = (notes[kind] ??= {});
    for (let i = 0; i < base.documents.length; i++) {
      const old = parse(base.documents[i]),
        next = parse(edited.documents[i]);
      if ('error' in next || 'error' in old || !next.id || next.id !== old.id) return false;
      const { unknown: oldExtra, status: oldStatus, note: oldNote, ...oldFields } = old;
      const { unknown: newExtra, status, note, ...newFields } = next;
      if (
        JSON.stringify(oldFields) !== JSON.stringify(newFields) ||
        (kind === 'vocab' && !['saved', 'learning', 'known'].includes(status))
      )
        return false;
      entries[next.id] = { document: edited.documents[i], status, note };
    }
    return true;
  }
  async function restoreLibrary(root) {
    let info, identity;
    try {
      info = JSON.parse(await readFile(root, memo));
      identity = JSON.parse(await readFile(root, idFile));
    } catch {
      throw Error('请选择此版本导出的完整学习库文件夹');
    }
    if (info.version !== 1 || identity.formatVersion !== codec.VAULT_FORMAT_VERSION)
      throw Error('暂不支持这个学习库版本');
    validate(info.data);
    // Do not silently discard external edits made since this demo folder was exported.
    const expectedFiles = project(info.data, identity);
    const notes = structuredClone(info.data.exchange?.notes || {});
    for (const [path, expected] of expectedFiles) {
      const actual = await readFile(root, path);
      if (actual !== expected && !readNotes(path, expected, actual, notes))
        throw Error('学习库有无法合并的改动，未恢复');
    }
    async function checkExtraRecords(dir, prefix) {
      for await (const item of dir.values()) {
        const path = prefix + item.name;
        if (item.kind === 'directory') await checkExtraRecords(item, path + '/');
        else if (path.toLowerCase().endsWith('.md') && !expectedFiles.has(path))
          throw Error('学习库中有新增记录，未恢复学习库');
      }
    }
    for await (const child of root.values()) {
      if (child.kind === 'directory' && ['对话', '材料'].includes(child.name))
        await checkExtraRecords(child, child.name + '/');
    }
    if (occupied()) throw Error('恢复需要空学习库，现有记录已保留');
    const previousBook = localStorage.getItem(bookKey);
    localStorage.setItem(bookKey, JSON.stringify({ ...info.data.book, exchange: { identity, notes } }));
    try {
      localStorage.setItem(chatKey, JSON.stringify({ sessions: info.data.sessions, activeId: '' }));
    } catch (error) {
      if (previousBook === null) localStorage.removeItem(bookKey);
      else localStorage.setItem(bookKey, previousBook);
      throw error;
    }
    return '学习库已恢复';
  }
  const report = (message) => {
    status.hidden = !message;
    status.textContent = message;
  };
  details.addEventListener('toggle', () => {
    if (!details.open) report('');
  });
  details.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-vault]');
    if (!button || details.getAttribute('aria-busy') === 'true') return;
    const restoring = button.dataset.vault === 'restore';
    if (restoring && occupied()) {
      report('恢复需要空学习库，现有记录已保留');
      return;
    }
    if (!window.showDirectoryPicker) {
      report('请在支持文件夹选择的 Chrome 或 Edge 中打开');
      return;
    }
    details.setAttribute('aria-busy', 'true');
    try {
      const directory = await window.showDirectoryPicker({ mode: restoring ? 'read' : 'readwrite' });
      report(restoring ? '正在恢复…' : '正在导出…');
      const message = restoring ? await restoreLibrary(directory) : await exportLibrary(directory);
      report(message);
      if (restoring) app.dispatchEvent(new Event('libraryrestored'));
    } catch (error) {
      report(
        error.name === 'AbortError'
          ? ''
          : error.name === 'Error'
            ? error.message
            : '无法读写所选文件夹，请重试',
      );
    } finally {
      details.removeAttribute('aria-busy');
    }
  });
};
