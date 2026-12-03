import { command, type Item, type Reply, type ReplyData } from './context';
import { action, paintBookmark, type BookmarkState } from './ui';

type Save = 'saveWord' | 'saveSentence' | 'savePoint';
const field = {saveWord:'context', saveSentence:'sentence', savePoint:'point'} as const;

export function bookmarkActions(kind: Save, item: Item, current: () => boolean,
    paint: (stage: BookmarkState, data: ReplyData | undefined, failure: string, feedback: boolean) => void) {
  let stage: BookmarkState = 'empty';
  let revision = 0;
  let data: ReplyData | undefined;
  function apply(reply: Reply, saving: boolean) {
    let failure = '';
    if (reply.status === 'pending') stage = 'pending';
    else if (reply.status === 'saved' || reply.status === 'ok') {
      data = reply.data;
      if (data?.[field[kind]]) stage = 'saved';
      else if (saving) {
        stage = 'error';
        failure = reply.message || '学习库中没有这条收藏，原记录可能已删除';
      } else stage = 'empty';
    } else if (saving || reply.queue === 'failed') {
      stage = 'error';
      failure = reply.message || '学习库未能保存这条记录';
    } else if (reply.queue === 'absent' && (stage === 'pending' || stage === 'error')) stage = 'empty';
    else return;
    paint(stage, data, failure, saving);
  }
  return {
    async save() {
      if (!current() || stage === 'saving' || stage === 'pending' || stage === 'saved') return;
      ++revision;
      stage = 'saving';
      paint(stage, data, '', false);
      const reply = await command(kind, item);
      if (current()) apply(reply, true);
    },
    async refresh() {
      if (stage === 'saving') return;
      const version = ++revision;
      const reply = await command('state', item);
      if (current() && version === revision) apply(reply, false);
    },
  };
}

export function bookmarkButton(kind: Save, item: Item, label: string, savedLabel: string,
    current: () => boolean, beforeSave?: () => void) {
  const button = action('save', label, () => { beforeSave?.(); void binding.save(); }, 'mark');
  const binding = bookmarkActions(kind, item, () => current() && button.isConnected,
    (stage, _data, failure, feedback) => {
      button.disabled = stage === 'saved' || stage === 'saving' || stage === 'pending';
      const name = stage === 'pending' ? '待同步' : stage === 'saving' ? '正在收藏' :
        stage === 'saved' ? savedLabel : stage === 'error' ? '重试收藏：' + failure : label;
      paintBookmark(button, stage, name, feedback);
    });
  paintBookmark(button, 'empty', label);
  return {button, refresh:binding.refresh};
}
