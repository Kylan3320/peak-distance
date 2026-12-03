import moonImage from './moon-example.jpg';

// Fixed inputs for the browser review. None of these actions calls a provider.
export const sampleWord = {
  word: 'crater',
  lang: 'en',
  text: 'A crater is a bowl-shaped depression on the surface.',
  definition: '陨石坑；环形山',
  title: 'Reading the Moon · 演示原句',
  url: 'https://science.nasa.gov/moon/',
};
export const prompts = {
  search: 'NASA 现在在哪里发布月球探索的消息？',
  library: '我在哪里学过 crater？',
  file: '比较两个月的复习记录，画一张图。',
  image: '把 crater 做成一张月面词卡。',
  voice: '用实时语音陪我练 crater 这个词。',
};
export const handouts = [
  {
    name: '讲义 A · crater.txt',
    text: 'A crater is a bowl-shaped depression. This note focuses on shape.',
  },
  {
    name: '讲义 B · impact.txt',
    text: 'An impact crater forms when an object hits a surface. This note focuses on cause.',
  },
];
export const permissions = [
  ['web', '联网搜索', true],
  ['library', '读取学习库', true],
  ['history', '参考其他对话', false],
];
export const providers = ['OpenAI', 'DeepSeek', 'Google'];
export const exampleCsv = { name: '复习记录.csv', text: '月份,次数\n10月,12\n10月,6\n11月,15\n11月,9' };
export function summarize(file, lastOnly = false) {
  const rows = file.text.trim().split(/\r?\n/).slice(1);
  const sums = new Map();
  for (const row of rows) {
    const fields = row.split(',');
    const value = Number(fields[1]);
    if (
      fields.length !== 2 ||
      !fields[0].trim() ||
      !fields[1].trim() ||
      !Number.isFinite(value) ||
      value < 0
    )
      throw Error('演示支持两列 CSV：月份、次数。你也可以使用内置的复习记录。');
    sums.set(fields[0].trim(), (sums.get(fields[0].trim()) || 0) + value);
  }
  if (!sums.size) throw Error('文件中没有可计算的数据行。');
  return lastOnly ? [...sums].slice(-1) : [...sums];
}
export function download(name, data, type = 'application/json') {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
export async function picture(alternate) {
  const source = new Image();
  source.src = moonImage;
  await source.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = alternate ? '#eae5d6' : '#182824';
  ctx.fillRect(0, 0, 800, 480);
  ctx.drawImage(source, 0, 0, 800, 312);
  ctx.fillStyle = alternate ? '#23342c' : '#f4f2df';
  ctx.font = '54px Georgia';
  ctx.fillText('crater', 32, 389);
  ctx.font = '24px sans-serif';
  ctx.fillText('环形山  ·  a hollow on the surface of the Moon', 32, 444);
  return canvas;
}
