export const TRANSLATION_TIMEOUT_MS = 12000;

export function retryAfter(response: Response) {
  const now = Date.now();
  const header = response.headers.get('retry-after')?.trim();
  const seconds = header ? Number(header) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return now + seconds * 1000;
  const date = header ? Date.parse(header) : NaN;
  return date > now ? date : now + 60_000;
}

/** Some browser capability promises have no AbortSignal parameter. */
export function untilTranslationAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
    signal.addEventListener('abort', abort, {once:true});
    if (signal.aborted) abort();
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
