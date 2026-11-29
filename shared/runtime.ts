import { panelTransportFailure } from './panel';

/** Content-script requests can outlive an extension update. Keep the failure actionable. */
export async function sendRuntime<T>(message: unknown): Promise<T> {
  try {
    return await browser.runtime.sendMessage(message) as T;
  } catch (error) {
    return { ok: false, error: panelTransportFailure(error) } as T;
  }
}

export function sendPanelRequest<T>(msg: unknown): Promise<T> {
  return new Promise((resolve) => {
    const failed = (error: unknown) => {
      console.warn('[pd] panel transport failed', { type: (msg as {type?:string}).type, reason: panelTransportFailure(error) });
      resolve(undefined as T);
    };
    try {
      const pending = browser.runtime.sendMessage(msg, (r: unknown) => {
        const error = browser.runtime.lastError;
        if (error) failed(error.message); else resolve(r as T);
      }) as unknown as Promise<unknown> | undefined;
      void pending?.catch(failed);
    } catch (error) { failed(error); }
  });
}

export function tabSend<T>(tabId: number, msg: unknown): Promise<T | null> {
  return new Promise((resolve) => {
    browser.tabs.sendMessage(tabId, msg, (r: unknown) => {
      void browser.runtime.lastError;
      resolve((r as T) ?? null);
    });
  });
}
