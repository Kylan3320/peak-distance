import type { AiServices } from '../../../shared/aiConfig';

const settingsKey = 'peak-distance:cinema-ai:v2';
const oldKey = 'peak-distance:cinema-provider:v1';

export function storedSettings(): { aiServices?: AiServices; readError?: boolean } {
  try {
    const current = localStorage.getItem(settingsKey);
    if (current) return { aiServices: JSON.parse(current) };
    const previous = localStorage.getItem(oldKey);
    if (!previous) return {};
    const saved = JSON.parse(previous);
    // The original demo stored connection details, with no keys, under v1.
    for (const profile of Object.values(saved.profiles || {}) as { apiKey?: string }[])
      profile.apiKey = '';
    return { aiServices: saved };
  } catch {
    return { readError: true };
  }
}

// Bundled into this demo only. The webpage uses its own origin's storage and CORS.
export const browser = {
  storage: {
    local: {
      get: async () => storedSettings(),
      set: async ({ aiServices }: { aiServices: AiServices }) => {
        localStorage.setItem(settingsKey, JSON.stringify(aiServices));
      },
      // The extension can remove a legacy standalone deepseekApiKey. The demo never had one.
      remove: async () => {},
    },
    onChanged: {
      addListener(listener: (changes: { aiServices: boolean }, area: string) => void) {
        window.addEventListener('storage', (event) => {
          if (event.storageArea === localStorage && (event.key === settingsKey || event.key === null))
            listener({ aiServices: true }, 'local');
        });
      },
    },
  },
  permissions: {
    // No extension host-permission dialog on the web. The actual fetch remains subject to CORS.
    request: async ({ origins }: { origins: string[] }) =>
      origins.every((origin) => new URL(origin).protocol === 'https:'),
  },
};
