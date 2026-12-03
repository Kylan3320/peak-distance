import type { ChatMessageRecord } from '@/shared/chat';
import type { VaultChatRecord } from '@/shared/vault';

// Each version is an ordinary self-contained assistant message, including its own files and citations.
// The first assistant for a turn is the selected version. Older messages with no turn ID stay visible.
export function visibleMessages(messages: ChatMessageRecord[]) {
  const seen = new Set<string>();
  return messages.filter((m) => {
    if (m.role !== 'assistant' || !m.turnId) return true;
    if (seen.has(m.turnId)) return false;
    seen.add(m.turnId);
    return true;
  });
}

export function versionsOf(record: VaultChatRecord, answer: ChatMessageRecord) {
  return answer.turnId
    ? record.messages
        .filter((m) => m.role === 'assistant' && m.turnId === answer.turnId)
        .sort((a, b) => a.at - b.at)
    : [answer];
}

export function selectAnswer(record: VaultChatRecord, id: string) {
  const index = record.messages.findIndex((m) => m.id === id && m.role === 'assistant');
  const answer = record.messages[index];
  if (!answer?.turnId) return;
  const first = record.messages.findIndex((m) => m.role === 'assistant' && m.turnId === answer.turnId);
  if (first === index) return;
  record.messages.splice(index, 1);
  record.messages.splice(first, 0, answer);
  record.updatedAt = Date.now();
}

export function regenerateAnswer(record: VaultChatRecord, prior: ChatMessageRecord) {
  const versions = versionsOf(record, prior);
  const answer: ChatMessageRecord = {
    id: crypto.randomUUID(),
    role: 'assistant',
    turnId: prior.turnId,
    at: Math.max(Date.now(), versions.at(-1)!.at + 1),
    state: 'streaming',
    text: '',
    requestId: crypto.randomUUID(),
  };
  const first = record.messages.findIndex((m) => m.role === 'assistant' && m.turnId === prior.turnId);
  record.messages.splice(first, 0, answer);
  return answer;
}

export function branchAt(record: VaultChatRecord, id: string): VaultChatRecord {
  const messages = visibleMessages(record.messages);
  const end = messages.findIndex((m) => m.id === id && m.role === 'assistant');
  if (end < 0) throw Error('未找到分支起点');
  const prefix = messages.slice(0, end + 1);
  const question = prefix.find((m) => m.turnId === messages[end]!.turnId && m.role === 'user');
  const used = new Set(prefix.map((m) => m.snapshotVersion));
  const snapshots = record.snapshots.filter((s) => used.has(s.version));
  const material = snapshots.find((s) => s.version === question?.snapshotVersion);
  return structuredClone({
    id: crypto.randomUUID(),
    title: '分支 · ' + record.title.replace(/^分支 · /, ''),
    updatedAt: Date.now(),
    messages: prefix,
    snapshots,
    activeSnapshotVersion: material?.version ?? null,
    source: material?.source ?? null,
    sourceKey: material?.source.sourceKey ?? null,
  });
}
