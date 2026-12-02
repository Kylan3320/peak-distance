window.peakInstallStudyPlayer = function installStudyPlayer(videoId, targetLanguage) {
  if (window.peakWatch?.videoId === videoId) return;
  if (location.pathname !== '/watch' || new URL(location.href).searchParams.get('v') !== videoId) return;
  const text = PeakVideoText;
  const player = () => document.getElementById('movie_player');
  const video = () => player()?.querySelector('video') || document.querySelector('#player video');
  const current = () => new URL(location.href).searchParams.get('v') === videoId;
  const ad = () => player()?.classList.contains('ad-showing');
  const data = () => {
    const live = player()?.getPlayerResponse?.();
    return (
      [live, window.ytInitialPlayerResponse].find((value) => value?.videoDetails?.videoId === videoId) ||
      (current() && !window.ytInitialPlayerResponse?.videoDetails
        ? window.ytInitialPlayerResponse
        : null)
    );
  };

  // Keep YouTube's own player, controls, errors and ads together inside the host's video area.
  const style = document.createElement('style');
  style.textContent = [
    'html.peak-watch,html.peak-watch body{overflow:hidden!important;background:#000!important}',
    '.peak-watch body{visibility:hidden}',
    '.peak-watch #player-container-id{visibility:visible;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;z-index:1000000!important}',
    '.peak-watch #player{visibility:visible;position:absolute!important;inset:0!important;width:100%!important;height:100%!important}',
    '.peak-watch #movie_player{width:100%!important;height:100%!important}',
    '.peak-watch #movie_player video{width:100%!important;height:100%!important;top:0!important;left:0!important;object-fit:contain!important}',
  ].join('\n');
  document.head.append(style);

  let generation = 0,
    controller,
    deadline,
    lastProbe,
    chosenTrack,
    source,
    phase,
    started;
  let pendingPacket,
    packetCursor = 0,
    lastMeta = '',
    lastTime = '',
    lastProblem = '';
  let lastFetchIssue = '',
    attempts,
    ownRequests,
    requestedSelection,
    inFlight;
  let pendingSeek = null,
    commandedPosition = null,
    pendingPlay = null,
    stopAt = -1,
    frame = 0;
  let seekSerial = 0,
    stoppedAt = -1;
  let suspended = false;
  let fullscreenClick = false;
  document.addEventListener(
    'click',
    (event) => {
      const button = event.target.closest?.('button,[role="button"]');
      if (!button || !button.closest('#player-container-id,#movie_player')) return;
      const fullscreen = /full[- ]?screen|全[屏螢]|全螢幕/.test(
        (button.className + ' ' + (button.getAttribute('aria-label') || '')).toLowerCase(),
      );
      if (fullscreen && event.isTrusted) {
        event.preventDefault();
        event.stopImmediatePropagation();
        fullscreenClick = true;
      }
    },
    true,
  );
  function packet(status, extra = {}) {
    phase = status;
    pendingPacket = { status, trackId: '', trackLang: '', trackKind: '', cues: [], ...extra };
    packetCursor = 0;
  }
  function reset() {
    controller?.abort();
    controller = new AbortController();
    generation++;
    started = Date.now();
    deadline = started + 30000;
    lastProbe = 0;
    lastFetchIssue = '';
    attempts = new Set();
    ownRequests = new Set();
    requestedSelection = false;
    inFlight = false;
    chosenTrack = null;
    source = null;
    packet('loading');
  }
  function captionUrl(value) {
    if (!value) return null;
    let url;
    try {
      url = new URL(value, location.href);
    } catch {
      return null;
    }
    return url.protocol === 'https:' &&
      ['www.youtube.com', 'm.youtube.com', 'youtube.com'].includes(url.hostname) &&
      url.pathname === '/api/timedtext' &&
      url.searchParams.get('v') === videoId
      ? url
      : null;
  }
  function playerTracks(response) {
    const list = response?.captions?.playerCaptionsTracklistRenderer;
    const raw = list?.captionTracks || player()?.getOption?.('captions', 'tracklist') || [];
    const tracks = raw
      .map((item) => {
        const track = text.captionTrackOf(item);
        return track && { ...track, translatable: item.isTranslatable !== false };
      })
      .filter(Boolean);
    const audio = list?.audioTracks?.[list.defaultAudioTrackIndex || 0];
    const first = raw[audio?.defaultCaptionTrackIndex ?? audio?.captionTrackIndices?.[0] ?? 0];
    const lang = first?.languageCode?.toLowerCase() || tracks[0]?.lang;
    return {
      tracks,
      preferred:
        tracks.find((t) => t.lang === lang && t.kind === 'manual') ||
        tracks.find((t) => t.lang === lang) ||
        tracks[0],
      translations: list?.translationLanguages,
    };
  }
  function observedUrl(track) {
    // The mobile site may attach additional parameters when its controls request CC.
    // Accept only the matching video's own, unmodified subtitle resource.
    const resources = performance.getEntriesByType('resource');
    for (let i = resources.length - 1; i >= 0; i--) {
      if (!resources[i].name.includes('/api/timedtext') || ownRequests.has(resources[i].name)) continue;
      const url = captionUrl(resources[i].name);
      if (
        url &&
        !url.searchParams.has('tlang') &&
        url.searchParams.get('lang')?.toLowerCase() === track.lang &&
        (url.searchParams.get('kind') === 'asr' ? 'asr' : 'manual') === track.kind &&
        (url.searchParams.get('name') || '') === track.name &&
        (url.searchParams.get('xtags') || '') === track.xtags
      )
        return url;
    }
    return null;
  }
  async function readTrack(url, signal, askedUrls) {
    const request = new URL(url);
    request.searchParams.set('fmt', 'json3');
    askedUrls.add(request.href);
    const deadline = new AbortController();
    const abort = () => deadline.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, 12000);
    let body;
    try {
      if (signal.aborted) abort();
      const res = await fetch(request, { credentials: 'include', signal: deadline.signal });
      if (!res.ok) throw new Error('字幕请求失败（HTTP ' + res.status + '）');
      body = await res.text();
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    }
    if (!body.trim()) throw new Error('YouTube 返回了空字幕');
    let json;
    try {
      json = JSON.parse(body);
    } catch {
      throw new Error('YouTube 返回的字幕格式无法读取');
    }
    const blocks = text.parseJson3(json);
    if (!blocks.length) throw new Error('轨道中没有可读取的字幕');
    return blocks;
  }
  function identity(url) {
    const canonical = new URL(url);
    canonical.hostname = 'www.youtube.com';
    return text.normTrackKey(canonical.href);
  }
  function publish(translated, translationSource, platformPending = false) {
    const { blocks, views, partsByCue, unitsByBlock, track, url } = source;
    const matched = translated ? text.alignBlockTranslations(blocks, translated) : [];
    const lineFor = (part) => text.platformLineForPart(part, blocks, matched);
    const cues = views.cues.map((cue, i) => {
      const parts = partsByCue[i],
        lines = parts.map(lineFor);
      return {
        startMs: cue.start,
        endMs: cue.start + cue.dur,
        from: cue.from,
        to: cue.to,
        segmentationFallback: !!cue.segmentationFallback,
        text: cue.text,
        ...(lines.length && lines.every(Boolean)
          ? { translation: text.joinSubtitleLines(lines, targetLanguage) }
          : {}),
      };
    });
    const units = unitsByBlock.flatMap((group, blockIndex) =>
      group
        .filter((u) => u.dur > 0)
        .map((u) => {
          const lines = u.parts.map((ref) => lineFor(partsByCue[ref.cue][ref.part]));
          return {
            startMs: u.start,
            endMs: u.start + u.dur,
            text: u.text,
            cueIndex: u.parts[0]?.cue ?? -1,
            from: u.from,
            to: u.to,
            segmentationFallback: u.parts.some((ref) => views.cues[ref.cue].segmentationFallback),
            blockStartMs: blocks[blockIndex].start,
            blockEndMs: Math.min(
              blocks[blockIndex].start + blocks[blockIndex].dur,
              blocks[blockIndex + 1]?.start ?? Infinity,
            ),
            ...(lines.length && lines.every(Boolean)
              ? { translation: text.joinSubtitleLines(lines, targetLanguage) }
              : {}),
          };
        }),
    );
    packet('ready', {
      trackId: identity(url),
      trackLang: track.lang,
      trackKind: track.kind,
      cues,
      units,
      translationSource,
      revision: generation,
      targetLanguage,
      platformPending,
      rawBlocks: views.segmentationFallback ? (matched.length ? matched : blocks) : [],
    });
  }
  async function translate(info, token) {
    const { url, track } = source;
    const target = targetLanguage.toLowerCase();
    if (target === track.lang) return;
    const available = info.tracks.filter(
      (t) =>
        t.lang === target ||
        (target === 'zh-hans' ? /^(zh|zh-cn)$/.test(t.lang) : t.lang === target.split('-')[0]),
    );
    const native = available.find((t) => t.kind === 'manual') || available[0];
    const candidates = [];
    if (native) {
      const direct = observedUrl(native) || captionUrl(native.url);
      if (direct) candidates.push({ url: direct, label: 'youtube-track' });
    }
    if (
      track.translatable &&
      (!info.translations ||
        info.translations.some(
          (t) =>
            t.languageCode?.toLowerCase() === target ||
            t.languageCode?.toLowerCase() === target.split('-')[0],
        ))
    ) {
      const automatic = new URL(url);
      automatic.searchParams.set('tlang', targetLanguage);
      candidates.push({ url: automatic, label: 'youtube-translation' });
    }
    for (const candidate of candidates) {
      try {
        const rows = await readTrack(candidate.url, controller.signal, ownRequests);
        if (token !== generation || !current()) return;
        if (text.alignBlockTranslations(source.blocks, rows).some((row) => row.zh)) {
          publish(rows, candidate.label);
          return;
        }
      } catch {
        // Original stays visible; the learning UI can request its regular per-line translation.
        if (token !== generation) return;
      }
    }
    if (token === generation && current()) publish(null, '');
  }
  function probe(response) {
    if (phase !== 'loading') return;
    if (Date.now() >= deadline) {
      controller.abort();
      packet('error', { message: lastFetchIssue || '字幕加载超时，可重试' });
      return;
    }
    if (Date.now() - lastProbe < 500 || !response || inFlight) return;
    lastProbe = Date.now();
    const status = response.playabilityStatus?.status;
    if (status && status !== 'OK') {
      packet('error', { message: '当前播放页面未提供可读取的字幕' });
      return;
    }
    const info = playerTracks(response);
    const track = chosenTrack || info.preferred;
    if (!track) {
      if (status === 'OK' && response.videoDetails?.videoId === videoId && Date.now() - started > 3000)
        packet('none');
      return;
    }
    chosenTrack = track;
    if (!requestedSelection && player()?.setOption) {
      player().loadModule?.('captions');
      player().setOption('captions', 'track', track.native);
      requestedSelection = true;
    }
    const options = [observedUrl(track), captionUrl(track.url)];
    const url = options.find((item) => item && !attempts.has(item.href));
    if (!url) return;
    attempts.add(url.href);
    const token = generation,
      signal = controller.signal;
    inFlight = true;
    readTrack(url, signal, ownRequests)
      .then(async (blocks) => {
        if (token !== generation || signal.aborted || !current()) return;
        // The page returns a provisional transcript. Model inference runs in the
        // private learning WebView and never exposes an application bridge here.
        const views = await text.buildSegmentedSubtitleViews(
          blocks,
          track.kind,
          track.lang,
          async () => [],
        );
        if (token !== generation || signal.aborted || !current()) return;
        const layout = text.buildSubtitleUnits(
          blocks,
          views.blockRanges,
          views.cues,
          track.lang,
          targetLanguage,
        );
        source = { blocks, views, ...layout, track, url };
        publish(null, '', track.lang !== targetLanguage.toLowerCase());
        void translate(info, token);
      })
      .catch((error) => {
        if (token === generation)
          lastFetchIssue = error instanceof TypeError ? '字幕网络请求失败' : error.message;
      })
      .finally(() => {
        if (token === generation) inFlight = false;
      });
  }
  // Chunks bound each WebView callback even for a multi-hour transcript.
  function takePacket() {
    if (!pendingPacket) return null;
    const { cues, units = [], rawBlocks = [], ...header } = pendingPacket;
    const offset = packetCursor;
    packetCursor += 100;
    const last = packetCursor >= Math.max(cues.length, units.length, rawBlocks.length);
    if (last) pendingPacket = null;
    return {
      ...header,
      offset,
      last,
      cues: cues.slice(offset, packetCursor),
      units: units.slice(offset, packetCursor),
      rawBlocks: rawBlocks.slice(offset, packetCursor),
    };
  }
  function checkStop() {
    frame = 0;
    const v = video();
    if (!v || stopAt < 0 || !current()) return;
    if (!ad() && !v.seeking && !v.paused && v.currentTime >= stopAt) {
      stoppedAt = stopAt;
      v.pause();
      stopAt = -1;
    }
    if (stopAt >= 0 && !v.paused) frame = requestAnimationFrame(checkStop);
  }
  document.addEventListener(
    'seeking',
    (e) => {
      if (e.target !== video()) return;
      seekSerial++;
      stoppedAt = -1;
      if (commandedPosition === null) stopAt = -1;
    },
    true,
  );
  document.addEventListener(
    'seeked',
    (e) => {
      if (e.target === video()) commandedPosition = null;
    },
    true,
  );
  document.addEventListener(
    'play',
    (e) => {
      if (suspended && e.target === video()) e.target.pause();
    },
    true,
  );
  function flushControls() {
    const v = video(),
      p = player();
    if (pendingPlay === false && (v || p?.pauseVideo)) {
      p?.pauseVideo?.();
      v?.pause();
      pendingPlay = null;
    }
    if (
      !ad() &&
      pendingSeek !== null &&
      v?.readyState >= 1 &&
      Number.isFinite(v.duration) &&
      (typeof p?.seekTo === 'function' || v.seekable.length)
    ) {
      commandedPosition = Math.min(v.duration, pendingSeek);
      if (typeof p?.seekTo === 'function') p.seekTo(commandedPosition, true);
      else v.currentTime = commandedPosition;
      pendingSeek = null;
    }
    if (pendingPlay === true && !suspended && (p?.playVideo || v?.currentSrc || v?.srcObject)) {
      pendingPlay = null;
      if (p?.playVideo) p.playVideo();
      else
        v.play().catch((error) => {
          if (error.name !== 'AbortError') lastProblem = '请轻点 YouTube 播放键以继续';
        });
    }
    if (!frame && stopAt >= 0 && v && !v.paused) frame = requestAnimationFrame(checkStop);
  }
  function command(action, seconds) {
    if (!current()) return;
    if (action === 'retry') reset();
    if (action === 'play') pendingPlay = true;
    if (action === 'pause') pendingPlay = false;
    if (action === 'seek') {
      pendingSeek = Math.max(0, seconds);
      stopAt = -1;
    }
    if (action === 'stopAt') stopAt = seconds;
    flushControls();
  }
  let reportedProblem = '';
  function sample() {
    if (!current()) return {};
    const result = {},
      v = video(),
      response = data(),
      details = response?.videoDetails;
    if (fullscreenClick) {
      result.fullscreen = {};
      fullscreenClick = false;
    }
    const problem = response?.playabilityStatus;
    if (problem?.status && problem.status !== 'OK')
      lastProblem =
        problem.reason ||
        problem.errorScreen?.playerErrorMessageRenderer?.reason?.simpleText ||
        'YouTube 无法播放此视频（' + problem.status + '）';
    if (v?.error) lastProblem = 'YouTube 媒体播放失败（' + v.error.code + '）';
    const title =
      details?.title ||
      document.querySelector('meta[property="og:title"]')?.content ||
      (/ - YouTube$/.test(document.title) ? document.title.replace(/ - YouTube$/, '') : '');
    if (title) {
      const meta = {
        title,
        channel: details?.author || '',
        duration:
          Number(details?.lengthSeconds) || (!ad() && Number.isFinite(v?.duration) ? v.duration : 0),
      };
      if (JSON.stringify(meta) !== lastMeta) {
        lastMeta = JSON.stringify(meta);
        result.meta = meta;
      }
    }
    if (lastProblem && reportedProblem !== lastProblem) {
      result.error = {
        message: lastProblem,
        unavailable: !!v?.error || (!!problem?.status && problem.status !== 'OK'),
      };
      reportedProblem = lastProblem;
    }
    document.documentElement.classList.toggle('peak-watch', !!player());
    flushControls();
    if (v && !ad() && v.readyState >= 1 && Number.isFinite(v.currentTime)) {
      if (!v.paused) stoppedAt = -1;
      const time = {
        seconds: v.currentTime,
        playing: !v.paused && !v.ended,
        seekSerial,
        stoppedAt,
        duration: Number.isFinite(v.duration) ? v.duration : 0,
      };
      if (JSON.stringify(time) !== lastTime) {
        lastTime = JSON.stringify(time);
        result.time = time;
      }
    }
    try {
      probe(response);
    } catch (error) {
      lastFetchIssue = '播放器未能提供字幕轨道';
      if (Date.now() >= deadline) packet('error', { message: lastFetchIssue });
    }
    const captions = takePacket();
    if (captions) result.captions = captions;
    return result;
  }
  reset();
  window.peakWatch = {
    videoId,
    sample,
    command,
    suspend(value) {
      suspended = value;
      if (value) command('pause', 0);
    },
    language(tag) {
      if (tag !== targetLanguage) {
        targetLanguage = tag;
        reset();
      }
    },
  };
};
