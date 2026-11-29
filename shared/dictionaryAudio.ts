/** Only Cambridge dictionary media can be played from saved lookup results. */
export function isDictionaryAudioUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.origin === 'https://dictionary.cambridge.org' && !url.username && !url.password &&
      url.pathname.startsWith('/media/') && /\.(mp3|ogg)$/.test(url.pathname);
  } catch {
    return false;
  }
}
