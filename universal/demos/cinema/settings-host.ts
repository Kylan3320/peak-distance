import {
  defaultAiProfile,
  supportsAiFast,
  type AiProfile,
  type AiServices,
} from '../../../shared/aiConfig';

const settingsKey = 'peak-distance:cinema-ai:v2';
const oldKey = 'peak-distance:cinema-provider:v1';
const previewKey = 'peak-distance:cinema-model:v1';
let modelPanel = false;
// The shared component enables its quick controls for configured profiles. This token
// exists only inside that view. The transport reads storedSettings(), never panelSettings().
const viewToken = String(crypto.getRandomValues(new Uint32Array(4)));
export function previewProfile(): AiProfile {
  let prefs: Partial<AiProfile> = {};
  try {
    prefs = JSON.parse(localStorage.getItem(previewKey) || '{}') || {};
  } catch (error) {
    console.warn('无法读取模型偏好', error);
  }
  return {
    ...defaultAiProfile('openai'),
    model: prefs.model ?? 'gpt-6.1-sol',
    reasoningEffort: Object.hasOwn(prefs, 'model') ? prefs.reasoningEffort : 'high',
    serviceTier: prefs.serviceTier,
  };
}
export function useModelPanel(value: boolean) {
  modelPanel = value;
}
function savePreview({ model, reasoningEffort, serviceTier }: AiProfile) {
  localStorage.setItem(previewKey, JSON.stringify({ model, reasoningEffort, serviceTier }));
}
export async function toggleFast() {
  await navigator.locks.request('peak-distance-ai-services', () => {
    const services = storedSettings().aiServices;
    const live = services?.profiles[services.active];
    const profile = live?.apiKey ? live : previewProfile();
    if (!supportsAiFast(profile)) return;
    profile.serviceTier = profile.serviceTier === 'fast' ? 'default' : 'fast';
    if (live?.apiKey) localStorage.setItem(settingsKey, JSON.stringify(services));
    else savePreview(profile);
  });
}
export function panelSettings() {
  const stored = storedSettings();
  const real = stored.aiServices;
  if (!modelPanel || real?.profiles[real.active]?.apiKey) return stored;
  return {
    ...stored,
    aiServices: {
      active: 'openai' as const,
      profiles: { openai: { ...previewProfile(), apiKey: viewToken } },
    },
  };
}

export function storedSettings(): { aiServices?: AiServices; readError?: boolean } {
  try {
    const current = localStorage.getItem(settingsKey);
    if (current) return { aiServices: JSON.parse(current) };
    const previous = localStorage.getItem(oldKey);
    if (!previous) return { aiServices: { active: 'openai', profiles: { openai: previewProfile() } } };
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
      get: async () => panelSettings(),
      set: async ({ aiServices }: { aiServices: AiServices }) => {
        const profile = aiServices.profiles[aiServices.active];
        if (profile?.apiKey === viewToken) {
          savePreview(profile);
          return;
        }
        localStorage.setItem(settingsKey, JSON.stringify(aiServices));
      },
      // The extension can remove a legacy standalone deepseekApiKey. The demo never had one.
      remove: async () => {},
    },
    onChanged: {
      addListener(listener: (changes: { aiServices: boolean }, area: string) => void) {
        window.addEventListener('storage', (event) => {
          if (
            event.storageArea === localStorage &&
            (event.key === settingsKey || event.key === previewKey || event.key === null)
          )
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
