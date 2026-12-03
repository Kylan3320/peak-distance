import assert from 'node:assert/strict';
import { defaultAiProfile, type AiProvider } from '../../../shared/aiConfig';
import { agentCapabilities, runAgentTurn, type AgentInput, type AgentHooks } from '../web/agent-provider';

type Wire = Record<string, any>;
function input(provider: AiProvider, extra: Partial<AgentInput> = {}): AgentInput {
  return {
    id: crypto.randomUUID(), provider, profile: defaultAiProfile(provider),
    permissions: { web: true, library: true, chats: false },
    messages: [{ role: 'user', content: '请回答问题' }], ...extra,
  };
}
function hooks(call: AgentHooks['call'], extra: Partial<AgentHooks> = {}): AgentHooks {
  return { call, signal: new AbortController().signal, ...extra };
}
const message = (text: string, annotations: Wire[] = []) => ({
  type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations }],
});
const requested = (mode: string) => ({
  type: 'function_call', call_id: 'r', name: 'request_operation', arguments: JSON.stringify({ mode, reason: '需要专用工具' }),
});
const teacher = { kind: 'library' as const, id: 'entry-A', title: '收藏原句' };
const csv = { id: 'csv1', name: '记录.csv', mime: 'text/csv', base64: btoa('count\n3\n2') };
const receipt = { id: 'receipt1', name: '收据.pdf', mime: 'application/pdf', base64: btoa('%PDF') };

for (const provider of ['openai', 'deepseek'] as const) {
  const q = input(provider, { mode: 'search' });
  const result = await runAgentTurn(q, hooks(async (method, raw) => {
    const p = raw as Wire;
    assert.equal(method, 'learning.agent');
    assert.equal(p.provider, provider);
    assert.equal(p.operation, 'respond');
    assert.equal(p.body.stream, true);
    assert.deepEqual(p.body.tools.map((t: Wire) => t.type), provider === 'deepseek'
      ? ['deepseek_web_search', 'deepseek_read_url'] : ['web_search']);
    return { output: [{ type: 'web_search_call', status: 'completed' }, message('查😀证通过', [
      { type: 'url_citation', url: 'https://example.org/source', end_index: 3, title: '出处' },
      { type: 'url_citation', url: 'javascript:alert(1)', end_index: 3 },
    ])] };
  }));
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0]!.end, '查😀证'.length);
}
await assert.rejects(() => runAgentTurn(input('openai', { mode: 'search', permissions: { web: false, library: true, chats: false } }),
  hooks(async () => assert.fail('联网关闭时不应发出请求'))), /联网搜索已关闭/);
await assert.rejects(() => runAgentTurn(input('deepseek', { mode: 'search' }),
  hooks(async () => ({ output: [message('猜测结果')] }))), /未返回可核实/);

let round = 0;
const searched = await runAgentTurn(input('deepseek'), hooks(async (_method, raw) => {
  const p = raw as Wire;
  if (++round === 1) {
    assert.equal(p.body.tools.some((t: Wire) => t.name === 'search_library'), true);
    assert.equal(p.body.tools.some((t: Wire) => t.name === 'search_chats'), false);
    assert.ok(!JSON.stringify(p.body).includes('PRIVATE_HIT'));
    return { output: [{ type: 'function_call', name: 'search_library', call_id: 'lc', arguments: '{"query":"affect"}' }] };
  }
  assert.deepEqual(p.body.input.at(-1), { type: 'function_call_output', call_id: 'lc',
    output: JSON.stringify({ matches: [{ label: 'L1', title: teacher.title, text: 'PRIVATE_HIT' }] }) });
  return { output: [message('原句见这里[L1]。')] };
}, { async lookup(scope, query) { assert.equal(scope, 'library'); assert.equal(query, 'affect'); return [{ source: teacher, text: 'PRIVATE_HIT' }]; } }));
assert.deepEqual(searched.sources, [{ ...teacher, end: 5 }]);
assert.equal(searched.text, '原句见这里。');

round = 0;
await runAgentTurn(input('deepseek', { mode: 'materials' }), hooks(async (_method, raw) => {
  const p = raw as Wire;
  assert.ok(!p.body.tools.some((t: Wire) => t.type.includes('web') || t.name === 'search_library' || t.name === 'search_chats'));
  if (++round === 1) return { output: [{ type: 'function_call', name: 'search_library', call_id: 'bad', arguments: '{"query":"x"}' }] };
  assert.match(p.body.input.at(-1).output, /没有该读取权限/);
  return { output: [message('使用本次材料')] };
}, { async lookup() { return assert.fail('禁止读取时不应查询'); } }));

const deepCalls: string[] = [];
const offered = await runAgentTurn(input('deepseek'), hooks(async (_method, p) => {
  deepCalls.push(String(p.provider));
  return { output: [requested('image')] };
}));
assert.equal(offered.handoff?.mode, 'image');
assert.deepEqual(deepCalls, ['deepseek']);
const cancelled = new AbortController();
const cancelCalls: string[] = [];
await assert.rejects(() => runAgentTurn(input('openai'), hooks(async (method, p) => {
  cancelCalls.push(method);
  if (method === 'learning.cancel') return true;
  cancelled.abort();
  return { output: [requested('analysis')] };
}, { signal: cancelled.signal })), /abort/i);
assert.deepEqual(cancelCalls, ['learning.agent', 'learning.cancel']);

round = 0;
const google = await runAgentTurn(input('gemini'), hooks(async (_method, raw) => {
  const p = raw as Wire;
  if (++round === 1) {
    assert.ok(p.body.tools[0].functionDeclarations.some((t: Wire) => t.name === 'request_operation'));
    return { chunks: [{ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'request_operation', args: { mode: 'search', reason: '核实近况' } } }] }, finishReason: 'STOP' }] }] };
  }
  assert.deepEqual(p.body.tools, [{ googleSearch: {} }]);
  assert.equal(p.stream, false);
  return { candidates: [{ content: { parts: [{ text: '字😀' }, { text: '中文答案' }] },
    groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.org', title: '来源' } }],
      groundingSupports: [{ segment: { partIndex: 1, endIndex: 6 }, groundingChunkIndices: [0] }] }, finishReason: 'STOP' }] };
}));
assert.equal(google.sources[0]!.end, '字😀中文'.length);

round = 0;
await runAgentTurn(input('gemini', { permissions: { web: false, library: false, chats: true } }),
  hooks(async (_method, raw) => {
    const p = raw as Wire;
    if (++round === 1) {
      const tools = p.body.tools[0].functionDeclarations;
      assert.ok(tools.some((t: Wire) => t.name === 'search_chats'));
      assert.ok(!tools.some((t: Wire) => t.name === 'search_library'));
      assert.ok(!tools.at(-1).parameters.properties.mode.enum.includes('search'));
      return { candidates: [{ content: { role: 'model', parts: [{ thoughtSignature: 'sig', functionCall: { id: 'cid', name: 'search_chats', args: { query: 'jazz' } } }] } }] };
    }
    assert.equal(p.body.contents.at(-2).parts[0].thoughtSignature, 'sig');
    assert.equal(p.body.contents.at(-1).parts[0].functionResponse.id, 'cid');
    return { candidates: [{ content: { role: 'model', parts: [{ text: '没有命中' }] } }] };
  }, { async lookup(scope) { assert.equal(scope, 'chats'); return []; } }));

const uploaded: string[] = [];
const removed: string[] = [];
const analysis = await runAgentTurn(input('openai', { mode: 'analysis', files: [csv, receipt] }),
  hooks(async (_method, raw) => {
    const p = raw as Wire;
    switch (p.operation) {
      case 'upload': uploaded.push(p.attachment.name); return { id: 'file-' + uploaded.length };
      case 'deleteUpload': removed.push(p.file); return {};
      case 'download': assert.equal(p.file, 'cfile_1'); return { base64: btoa('actual-chart-bytes'), mime: 'application/octet-stream' };
      default:
        assert.deepEqual(p.body.tools, [{ type: 'code_interpreter', container: { type: 'auto', file_ids: ['file-1', 'file-2'] } }]);
        assert.equal(p.body.tool_choice, 'required');
        return { output: [{ type: 'code_interpreter_call', status: 'completed' }, message('统计为 5[F1]。见第二份材料[F2|第2页]。', [
          { type: 'container_file_citation', file_id: 'cfile_1', container_id: 'cntr_1', filename: 'result.png' },
        ])] };
    }
  }));
assert.deepEqual(uploaded, [csv.name, receipt.name]);
assert.deepEqual(removed, ['file-1', 'file-2']);
assert.equal(analysis.artifacts[0]!.mime, 'image/png');
assert.deepEqual(analysis.sources.map(s => [s.id, s.location]), [['csv1', undefined], ['receipt1', '第2页']]);
await assert.rejects(() => runAgentTurn(input('openai', { mode: 'analysis' }), hooks(async () => ({ output: [message('心算的数字')] }))), /未完成实际计算/);

for (const provider of ['gemini', 'openai'] as const) {
  const image = { ...csv, name: 'old.png', mime: 'image/png', base64: btoa('prior-image') };
  const reply = await runAgentTurn(input(provider, { mode: 'image', files: [image] }), hooks(async (_method, raw) => {
    const p = raw as Wire;
    assert.equal(p.provider, provider);
    assert.ok(JSON.stringify(p.body).includes(image.base64));
    return provider === 'openai' ? { output: [{ type: 'image_generation_call', result: btoa('new-image') }] }
      : { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: btoa('new-image') } }] }, finishReason: 'STOP' }] };
  }));
  assert.equal(reply.artifacts[0]?.base64, btoa('new-image'));
}
assert.equal(agentCapabilities('openai', { ...defaultAiProfile('openai'), baseUrl: 'https://example.org' }).image, false);
const legacy = await runAgentTurn(input('anthropic'), hooks(async (method, p) => {
  assert.equal(method, 'learning.ask'); assert.equal(p.provider, 'anthropic');
  return { content: [{ type: 'text', text: '旧服务可用' }] };
}));
assert.equal(legacy.text, '旧服务可用');
console.log('Android agent provider checks passed');
