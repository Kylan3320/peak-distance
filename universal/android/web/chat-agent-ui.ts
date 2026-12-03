import type { AiProvider } from '@/shared/aiConfig';
import { AI_PRESETS } from '@/shared/aiConfig';
import type { ChatAgentTurn, ChatMessageRecord, ChatFileRef } from '@/shared/chat';
import { uiIcon } from '@/shared/uiControls';
import { esc } from './icons';

export const modeLabels = {
  auto: '',
  search: '搜索网页',
  materials: '只用材料',
  image: '生成图片',
  analysis: '分析数据',
  library: '查学习库',
  live: '实时语音',
  dictation: '语音输入',
};
export type Mode = keyof typeof modeLabels;
export function namedProvider(text: string, answer = false): AiProvider | undefined {
  const names: Record<string, AiProvider> = {
    openai: 'openai',
    'open ai': 'openai',
    deepseek: 'deepseek',
    google: 'gemini',
    gemini: 'gemini',
    谷歌: 'gemini',
    深度求索: 'deepseek',
    anthropic: 'anthropic',
    claude: 'anthropic',
    智谱: 'glm',
    glm: 'glm',
    月之暗面: 'kimi',
    kimi: 'kimi',
    自定义服务: 'custom',
  };
  const value = text.trim().toLowerCase();
  for (const [name, provider] of Object.entries(names)) {
    // A handoff carries the previous task and its files. Accept a complete choice only.
    const pattern = answer
      ? '^(?:(?:这次|本次|那就|还是|请|我想|就|用|选|选择|使用|改用|换用|换成|切换到)\\s*)*' + name + '\\s*(?:吧|好了|继续)?[。！!.]?$'
      : '^(?:(?:这次|本次|请|麻烦|我想|帮我)[，, ]*)*(?:用|选|选择|使用|让|换成|换用|切换到)\\s*' + name +
        '\\s*(?:来|帮我)?(?:回答|解释|翻译|分析|生成|画|制作|搜索|联网搜索|查找|总结|朗读|计算|处理)';
    if (new RegExp(pattern).test(value)) return provider;
  }
}
export function inferMode(text: string, selected: Mode): Mode {
  if (/只(?:根据|按|用|参考).*(?:材料|附件|文件)|不要联网|不用联网/.test(text)) return 'materials';
  return selected;
}
export function resultsMarkup(m: ChatMessageRecord) {
  return (
    (m.files || [])
      .map(
        (
          f,
          i,
        ) => `<div class="pd-file-result">${m.role === 'assistant' && /^image\/(png|jpeg|webp|gif)$/.test(f.mime) ? `<img data-image-id="${esc(f.id)}" alt="${esc(f.name)}" loading="lazy">` : ''}
      <button type="button" data-file-index="${i}" data-mid="${esc(m.id)}">${uiIcon('article')}<span>${esc(f.name)}</span></button><button type="button" data-save-index="${i}" data-mid="${esc(m.id)}" aria-label="另存 ${esc(f.name)}">${uiIcon('folder')}</button></div>`,
      )
      .join('')
  );
}
export function offerText(
  operation: NonNullable<ChatAgentTurn['handoff']>,
  current: AiProvider,
  choices: AiProvider[],
  files: ChatFileRef[],
) {
  const what = modeLabels[operation],
    where = choices.map((p) => AI_PRESETS[p].label.replace('Google · Gemini', 'Google')).join(' 或 ');
  const material =
    operation === 'live'
      ? '本次练习要求和通话音频'
      : '本次要求' + (files.length ? '和' + files.map((f) => '「' + f.name + '」').join('、') : '');
  return where
    ? `这次${what}可以用 ${where}，需要发送${material}。你想用哪家？${operation === 'live' && current === 'deepseek' ? ' 也可以留在 DeepSeek 录音转文字。' : ''}`
    : '当前没有支持这项操作的服务商。';
}
