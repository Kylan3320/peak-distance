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
  };
  const value = text.trim().toLowerCase();
  if (/不要|不用|别用|不想|区别|比较|哪个好/.test(value)) return;
  const matches = Object.entries(names).filter(([name]) =>
    answer
      ? new RegExp(
          '^(?:(?:这次|本次|那就|还是|请|我|就|想|用|选|选择|使用|改用|换用|换成|切换到)\\s*)*' +
            name +
            '(?:吧|好了|来|帮我|继续|执行|完成|进行|生成|画|做|[。！，,!.\\s]|$)',
        ).test(value)
      : new RegExp(
          '^(?:(?:这次|本次|请|麻烦|我想|帮我)[，, ]*)*(?:用|选|选择|使用|让|换成|换用|切换到)\\s*' +
            name +
            '(?=[^a-z]|$)',
        ).test(value),
  );
  const providers = [...new Set(matches.map(([, id]) => id))];
  return providers.length === 1 ? providers[0] : undefined;
}
export function inferMode(text: string, selected: Mode): Mode {
  if (/只(?:根据|按|用|参考).*(?:材料|附件|文件)|不要联网|不用联网/.test(text)) return 'materials';
  if (selected !== 'auto') return selected;
  if (/(?:实时|开始|进行|打开|切换到).{0,4}(?:语音|通话)|语音陪练/.test(text)) return 'live';
  if (
    /(?:画|生成|绘制|做|改|编辑).{0,12}(?:张图|图片|插画|海报|配图|词卡图)|(?:改|编辑|修改).{0,5}(?:上张|上一张|这张)图/.test(
      text,
    )
  )
    return 'image';
  if (/(?:上网|联网|网上)(?:查|搜)|搜索网页/.test(text)) return 'search';
  return 'auto';
}
export function linkedBody(message: ChatMessageRecord, render: (slice: string) => string) {
  const sources = message.sources || [],
    html: string[] = [];
  let offset = 0;
  const sorted = sources
    .map((s, i) => ({ s, i }))
    .filter(
      ({ s }) => s.end != null && Number.isInteger(s.end) && s.end! >= 0 && s.end! <= message.text.length,
    )
    .sort((a, b) => a.s.end! - b.s.end!);
  for (const { s, i } of sorted) {
    html.push(render(message.text.slice(offset, s.end)), sourceButton(message, i, true));
    offset = s.end!;
  }
  html.push(render(message.text.slice(offset)));
  return html.join('');
}
function sourceButton(m: ChatMessageRecord, index: number, inline = false) {
  const s = m.sources![index]!,
    label = s.title + (s.location && s.kind === 'file' ? ' · ' + s.location : '');
  return `<button type="button" class="${inline ? 'pd-inline-source' : 'pd-source'}" data-source-index="${index}" data-mid="${esc(m.id)}" aria-label="查看来源 ${esc(label)}" title="${esc(label)}">${inline ? '[' + (index + 1) + ']' : uiIcon(s.kind === 'web' ? 'globe' : s.kind === 'library' ? 'library' : 'article') + esc(label)}</button>`;
}
export function resultsMarkup(m: ChatMessageRecord) {
  const html = (m.sources || []).map((_, i) => sourceButton(m, i)).join('');
  return (
    (html ? '<div class="pd-sources">' + html + '</div>' : '') +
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
