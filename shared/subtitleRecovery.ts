import type { SubtitleTranslationFailure } from './messages';

export type SubtitleIssue = 'budget' | 'cooldown' | 'reconnecting' | 'reload' | 'setup' | 'retry' | 'unavailable';

export function subtitleIssue(failure?: SubtitleTranslationFailure): SubtitleIssue {
  if (!failure) return 'retry';
  if (failure.detail === 'line-budget') return 'budget';
  if (failure.error === 'extension-context-invalidated') return 'reload';
  if (['restricted','rate-limit'].includes(failure.error)) return 'cooldown';
  if (['no-key','auth','invalid-config','permission'].includes(failure.error)) return 'setup';
  if (failure.error === 'bad-payload' || (failure.httpStatus && failure.httpStatus >= 400 &&
      failure.httpStatus < 500 && failure.httpStatus !== 408)) return 'unavailable';
  return 'retry';
}

export function subtitleIssueLabel(issue: SubtitleIssue): string {
  switch (issue) {
    case 'budget': return '这部分译文超出本屏字数';
    case 'cooldown': return '翻译服务限流，稍后自动恢复';
    case 'reconnecting': return '翻译连接中断，稍后自动重试';
    case 'reload': return '无法连接扩展，请刷新页面';
    case 'setup': return '请检查 AI 翻译设置';
    case 'retry': return '翻译暂不可用';
    case 'unavailable': return '这部分暂无译文';
  }
}
