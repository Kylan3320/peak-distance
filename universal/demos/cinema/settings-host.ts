import { openAiModels, sameEndpoint, withModel } from '../../../shared/aiSettingsView';
import {
  AI_PRESETS,
  aiReasoningOptions,
  validateAiProfile,
  defaultAiProfile,
  supportsAiFast,
  type AiProfile,
  type AiServices,
  type AiReasoningEffort,
} from '../../../shared/aiConfig';

const settingsKey = 'peak-distance:cinema-ai:v2';
const oldKey = 'peak-distance:cinema-provider:v1';
const previewKey = 'peak-distance:cinema-model:v1';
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
function savePreview({ model, reasoningEffort, serviceTier }: AiProfile) {
  localStorage.setItem(previewKey, JSON.stringify({ model, reasoningEffort, serviceTier }));
}
function selection() {
  const services = storedSettings().aiServices;
  const configured = services?.profiles[services.active];
  return {
    services,
    live: !!configured?.apiKey,
    profile: configured?.apiKey ? configured : previewProfile(),
  };
}
export function modelControls() {
  const { profile } = selection();
  const preset = Object.values(AI_PRESETS).find((p) => p.baseUrl && sameEndpoint(p, profile));
  const models: [string, string][] =
    preset === AI_PRESETS.openai ? openAiModels.map(([id, label]) => [id, label]) : [];
  if (preset) models.push([preset.model, preset.model]);
  if (!models.some(([id]) => id === profile.model)) models.unshift([profile.model, profile.model]);
  return {
    model: profile.model,
    effort: profile.reasoningEffort || '',
    fast: profile.serviceTier === 'fast',
    supportsFast: supportsAiFast(profile),
    levels: Object.keys(aiReasoningOptions(profile)),
    models,
  };
}
type Change = { model: string } | { effort: AiReasoningEffort | '' } | { toggleFast: true };
export async function updateModel(change: Change) {
  await navigator.locks.request('peak-distance-ai-services', () => {
    const { profile, services, live } = selection();
    const next = 'model' in change ? withModel(profile, change.model.trim()) : { ...profile };
    if ('effort' in change) next.reasoningEffort = change.effort || undefined;
    if ('toggleFast' in change && supportsAiFast(next))
      next.serviceTier = next.serviceTier === 'fast' ? 'default' : 'fast';
    const error = validateAiProfile({ ...next, apiKey: next.apiKey || 'preview' });
    if (error) throw Error(error);
    if (live && services) {
      services.profiles[services.active] = next;
      localStorage.setItem(settingsKey, JSON.stringify(services));
    } else savePreview(next);
  });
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
