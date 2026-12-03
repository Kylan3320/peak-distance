import moonImage from './moon-example.jpg';
import { presets } from './agent-controls';

// Fixed inputs for the browser review. None of these actions calls a provider.
export const sampleWord = {
  word: 'crater',
  lang: 'en',
  text: 'A crater is a bowl-shaped depression on the surface.',
  definition: '陨石坑；环形山',
  title: 'Reading the Moon',
  url: 'https://science.nasa.gov/moon/',
};
// Two excerpts from the Sintel lesson used elsewhere in the prototype.
export async function seedNotebook(library) {
  const video = {title:'Sintel', videoId:'eRsGyueVLvQ', trackId:'en', trackLang:'en', trackKind:'manual'};
  const excerpts = [
    {text:'I’m searching for someone.', translation:'我在找一个人。', startMs:135000, endMs:138000},
    {text:'Someone very dear? A kindred spirit?', translation:'一个很亲近的人？一个知己？', startMs:138000, endMs:143400},
  ];
  for (const [i, line] of excerpts.entries()) {
    const item = {...video,...line};
    await library.saveSentence(item,'notebook-example-sentence-' + i);
    await library.saveSelection(item,'zh','notebook-example-point-' + i);
  }
  await library.saveWord({...video,...excerpts[1],word:'kindred',definition:'志趣相投的'},'notebook-example-word');
}
export const prompts = {
  timeout: '重现搜索超时',
  auth: '重现密钥错误',
  search: 'NASA 现在在哪里发布月球探索的消息？',
  library: '我在哪里学过 crater？',
  file: '比较两个月的复习记录，画一张图。',
  image: '把 crater 做成一张月面词卡。',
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
export const providers = Object.keys(presets);
export const moonSource = { url: 'https://science.nasa.gov/moon/', title: 'Moon · NASA Science' };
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
      throw Error('请使用两列 CSV，第一列为月份，第二列为次数。');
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
