import { isAiProvider, type AiProfile, type AiProvider } from '@/shared/aiConfig';
import { isChatFileRef, type ChatFileRef } from '@/shared/chat';
import { isLanguageTag } from '@/shared/languages';

export type BackupKind = 'learning' | 'usage';
export interface PortablePreferences {
  uiLanguage?: string;
  theme?: 'simple' | 'classic';
  active?: AiProvider;
  profiles?: Partial<Record<AiProvider, Pick<AiProfile,'model'|'reasoningEffort'|'serviceTier'>>>;
}

// Project only portable fields on both export and import, including nested provider profiles.
export function portablePreferences(value: PortablePreferences = {}): PortablePreferences {
  const result: PortablePreferences = {};
  if (typeof value.uiLanguage === 'string' && isLanguageTag(value.uiLanguage)) result.uiLanguage = value.uiLanguage;
  if (value.theme === 'classic' || value.theme === 'simple') result.theme = value.theme;
  if (isAiProvider(value.active)) result.active = value.active;
  for (const [id, p] of Object.entries(value.profiles ?? {})) {
    if (!isAiProvider(id) || !p || typeof p.model !== 'string' || !/^[^\s?#]{1,200}$/.test(p.model)) continue;
    (result.profiles ??= {})[id] = {
      model: p.model,
      ...(p.reasoningEffort && ['off','low','high','max'].includes(p.reasoningEffort) && {reasoningEffort:p.reasoningEffort}),
      ...(p.serviceTier && ['default','fast'].includes(p.serviceTier) && {serviceTier:p.serviceTier}),
    };
  }
  return result;
}

export const backupFile = '.peak-distance/backup.json';
export const identityFile = '.peak-distance/identity.json';
export const extrasFile = '.peak-distance/word-contexts.json';
export const deletedChatsFile = '.peak-distance/deleted-chats.json';

export function backupPath(path: string, kind: BackupKind) {
  if (path === identityFile) return true;
  if (kind === 'usage') return path === '偏好.md' || path === deletedChatsFile ||
    path === '.peak-distance/index.json' || /^(?:对话|材料)\//.test(path);
  return ['生词本.md','句子.md','知识点.md',extrasFile,'.peak-distance/records.json'].includes(path) ||
    /^(?:\.peak-distance\/legacy\/)?(?:词汇|句子)\//.test(path);
}

export interface BackupManifest {
  version: 1 | 2;
  files?: string[];
  kind: BackupKind;
  preferences?: PortablePreferences;
  chats?: string[];
  assets?: ChatFileRef[];
}

export function readManifest(text: string, kind: BackupKind): BackupManifest {
  const manifest = JSON.parse(text) as BackupManifest;
  if ((manifest?.version !== 1 && manifest?.version !== 2) || !['usage','learning'].includes(manifest.kind)) throw Error('不支持这个备份版本');
  if (manifest.kind !== kind) throw Error('请选择' + (kind === 'usage' ? '使用' : '学习') + '数据备份');
  if (manifest.version === 2 && (!Array.isArray(manifest.files) || !manifest.files.length ||
      !manifest.files.every(path => typeof path === 'string' && backupPath(path, kind)))) throw Error('备份文件清单无效');
  if (kind === 'usage' && (!Array.isArray(manifest.chats) ||
    !manifest.chats.every(id => typeof id === 'string' && id) || new Set(manifest.chats).size !== manifest.chats.length ||
    !Array.isArray(manifest.assets) || !manifest.assets.every(isChatFileRef) ||
    new Set(manifest.assets.map(f => f.id)).size !== manifest.assets.length)) throw Error('使用数据备份清单不完整');
  return manifest;
}
