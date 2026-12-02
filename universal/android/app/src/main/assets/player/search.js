(() => {
  if (window.peakSearchInstalled) return;
  window.peakSearchInstalled = true;
  // Force a normal top-level navigation so the Android client receives SPA selections too.
  document.addEventListener(
    'click',
    (event) => {
      const link = event.target.closest?.('a[href]');
      if (!link || !event.isTrusted) return;
      const url = new URL(link.href, location.href);
      if (
        !['m.youtube.com', 'www.youtube.com', 'youtube.com'].includes(url.hostname) ||
        url.protocol !== 'https:' ||
        url.pathname !== '/watch' ||
        !/^[\w-]{11}$/.test(url.searchParams.get('v') || '')
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      location.assign(url.href);
    },
    true,
  );
})();
