import type { AiProfile, AiProvider } from '@/shared/aiConfig';
import { isSearchSuggestions, type ChatCompletionMessage, type ChatSourceRef } from '@/shared/chat';

export interface AgentFile { id: string; name: string; mime: string; base64: string }
export type AgentSource = ChatSourceRef;
export type AgentMode = 'auto' | 'search' | 'analysis' | 'image' | 'materials';
export interface AgentInput {
  id: string;
  provider: AiProvider;
  profile: Omit<AiProfile, 'apiKey'> & { configured?: boolean };
  messages: ChatCompletionMessage[];
  files?: AgentFile[];
  mode?: AgentMode;
  permissions: { web: boolean; library: boolean; chats: boolean };
}
export interface AgentHooks {
  call(method: string, payload: Record<string, unknown>): Promise<any>;
  signal: AbortSignal;
  onStatus?(text: string): void;
  onText?(text: string): void;
  lookup?(scope: 'library' | 'chats', query: string): Promise<{ source: AgentSource; text: string }[]>;
}
export interface AgentResult {
  text: string;
  model: string;
  sources: AgentSource[];
  artifacts: AgentFile[];
  searchSuggestions?: string;
  handoff?: { mode: 'image' | 'analysis' | 'live'; reason: string };
}

// Both providers send heterogeneous objects. Keep wire data out of persisted chat records.
export type Wire = Record<string, any>;
export const fileLimit = 12 * 1024 * 1024;
export function sizeOf(base64: string) {
  return Math.floor(base64.length / 4) * 3 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
}

export function addArtifact(result: AgentResult, name: string, mime: string, base64: unknown) {
  if (typeof base64 !== 'string' || !base64.length) throw Error('服务商返回了空文件');
  const total = result.artifacts.reduce((size, f) => size + sizeOf(f.base64), sizeOf(base64));
  if (total > fileLimit) throw Error('本次生成文件超过手机接收上限 12 MiB');
  const clean = name.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f]/g, '').slice(0, 180);
  result.artifacts.push({ id: crypto.randomUUID(), name: clean || '生成文件', mime, base64 });
}

function webSource(result: AgentResult, url: unknown, title: unknown, end?: number) {
  if (typeof url !== 'string') return;
  let target: URL;
  try { target = new URL(url); } catch { return; }
  if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) return;
  if (result.sources.some(s => s.url === url && s.end === end)) return;
  result.sources.push({ kind: 'web', id: url, title: typeof title === 'string' && title || target.hostname, url, end });
}

export function responseResult(json: Wire, result: AgentResult) {
  const downloads: { container: string; file: string; name: string }[] = [];
  let searched = false;
  let calculated = false;
  for (const item of json.output || []) {
    if (item.type === 'web_search_call') {
      if (item.status === 'failed') throw Error('服务商网页检索失败，请重试');
      searched ||= item.status === 'completed';
    } else if (item.type === 'code_interpreter_call') calculated ||= item.status === 'completed';
    else if (item.type === 'image_generation_call' && item.result)
      addArtifact(result, '生成图片.png', 'image/png', item.result);
    if (item.type !== 'message') continue;
    for (const part of item.content || []) {
      if (part.type === 'refusal') throw Error(part.refusal || '服务商拒绝了本次请求');
      if (part.type !== 'output_text' || typeof part.text !== 'string') continue;
      const start = result.text.length;
      result.text += part.text;
      const points = Array.from(part.text as string);
      for (const a of part.annotations || []) {
        if (a.type === 'url_citation') {
          const end = Number.isInteger(a.end_index) ? start + points.slice(0, a.end_index).join('').length : undefined;
          webSource(result, a.url, a.title, end);
        } else if (a.type === 'container_file_citation' && a.container_id && a.file_id &&
            !downloads.some(d => d.container === a.container_id && d.file === a.file_id))
          downloads.push({ container: a.container_id, file: a.file_id, name: a.filename || '分析结果' });
      }
    }
  }
  return { downloads, searched, calculated };
}

export function googleResult(candidate: Wire, result: AgentResult) {
  const parts = (candidate.content?.parts || []) as Wire[];
  const offsets: number[] = [];
  let calculated = false;
  for (const p of parts) {
    offsets.push(result.text.length);
    if (p.thought) continue;
    if (typeof p.text === 'string') result.text += p.text;
    if (p.codeExecutionResult?.outcome === 'OUTCOME_OK') calculated = true;
    if (p.inlineData?.data) {
      const mime = String(p.inlineData.mimeType || 'application/octet-stream');
      const extension = /^image\/(png|jpeg|webp)$/.exec(mime)?.[1] || 'bin';
      addArtifact(result, p.inlineData.displayName || ('生成结果.' + extension), mime, p.inlineData.data);
    }
  }
  // Segment offsets in GenerateContent are UTF-8 bytes within a particular part.
  const ground = candidate.groundingMetadata;
  const chunks = ground?.groundingChunks || [];
  for (const support of ground?.groundingSupports || []) {
    const segment = support.segment || {};
    const idx = segment.partIndex ?? 0;
    const text = parts[idx]?.text;
    let end: number | undefined;
    if (typeof text === 'string' && Number.isInteger(segment.endIndex))
      end = offsets[idx]! + new TextDecoder().decode(new TextEncoder().encode(text).subarray(0, segment.endIndex)).length;
    for (const index of support.groundingChunkIndices || []) {
      const web = chunks[index]?.web;
      if (web) webSource(result, web.uri, web.title, end);
    }
  }
  const suggestions = ground?.searchEntryPoint?.renderedContent;
  if (suggestions) {
    if (!isSearchSuggestions(suggestions)) throw Error('Google 返回的搜索建议超过手机展示限制');
    result.searchSuggestions = suggestions;
  }
  return { calculated, searched: !!ground?.webSearchQueries?.length || chunks.length > 0 };
}

export function localCitations(result: AgentResult, refs: Map<string, AgentSource>) {
  const cuts: { start: number; length: number }[] = [];
  const used: AgentSource[] = [];
  let removed = 0;
  result.text = result.text.replace(/\[([FL]\d+)(?:\|([^\]\n]{1,80}))?\]/g,
    (match: string, label: string, location: string | undefined, index: number) => {
      const ref = refs.get(label);
      if (!ref) return match;
      cuts.push({ start: index, length: match.length });
      used.push({ ...ref, ...(location && ref.kind === 'file' && { location }), end: index - removed });
      removed += match.length;
      return '';
    });
  for (const source of result.sources) {
    if (source.end !== undefined) {
      const end = source.end;
      source.end -= cuts.reduce((n, cut) => n + Math.min(cut.length, Math.max(0, end - cut.start)), 0);
    }
  }
  result.sources.push(...used);
}
