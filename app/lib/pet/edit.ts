export const editOptions = ['改写', '润色', '扩写', '缩写', '删除'] as const;
export type Operation = (typeof editOptions)[number];

export function editIntent(text: string): Operation | undefined {
  const clean = text
    .trim()
    .replace(/^(?:请你?|帮我|麻烦你?|能不能|给我|替我|小墨|墨灵|一下|先|，|,|\s)+/, '');
  if (/^(?:怎么|如何|能否|为什么|要不要|是否)|[?？]$/.test(clean)) return;
  const match = clean.match(
    /^(?:(?:把|将)?(?:选中(?:的)?|这一?|当前|光标所在)(?:一?段|部分|几段|句话?|些|文字|内容|选区|正文|话|文|的|都|再|，|、|\s)*)?(改写|重写|润色|扩写|缩写|精简|删掉|删除|去掉|吃掉|吞掉|改成|改得|改一下)/,
  );
  if (!match) return;
  const verb = match[1];
  if (['删除', '删掉', '去掉', '吃掉', '吞掉'].includes(verb)) return '删除';
  if (verb === '精简') return '缩写';
  return verb === '扩写' || verb === '润色' || verb === '缩写' ? verb : '改写';
}

export function textRange(source: string, start: number, end: number, allowParagraph: boolean) {
  if (start === end) {
    if (!allowParagraph) throw Error('请先选中要处理的正文，或把光标放进一段正文。');
    start = start ? source.lastIndexOf('\n', start - 1) + 1 : 0;
    const next = source.indexOf('\n', end);
    end = next < 0 ? source.length : next;
  }
  const text = source.slice(start, end);
  if (!text.trim()) throw Error('这里没有正文，请重新选择文字。');
  if (text.length > 8500) throw Error('一次最多处理 8500 个字符，请缩小选区。');
  return { start, end, text };
}

export function wordGroups(value: string) {
  const letters = Array.from(
    new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(value),
    (p) => p.segment,
  );
  const step = Math.max(1, Math.ceil(letters.length / 96));
  const chunks: string[] = [];
  for (let i = 0; i < letters.length; i += step) chunks.push(letters.slice(i, i + step).join(''));
  return chunks;
}
