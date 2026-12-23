export type Clue = {
  id: string;
  source: number;
  quote: string;
  note: string;
  due: number;
  resolved?: number;
};
export type Day = { manual: number; ai: number; removed: number; chapters: Record<number, string> };
export type StudioData = {
  clues?: Clue[];
  journal?: Record<string, Day>;
  goal?: number;
  idle?: boolean;
  remind?: boolean;
  conversations?: { name: string; lines: { q: string; a: string }[] }[];
  gear?: number[];
  wear?: number;
  family?: string;
  main?: boolean;
  forkAt?: number;
};
export const count = (text: string) => text.replace(/\s/g, '').length;
export const dateKey = (d = new Date()) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
    '-',
  );
export function delta(before: string, after: string) {
  let i = 0,
    j = 0;
  const n = Math.min(before.length, after.length);
  while (i < n && before[i] === after[i]) i++;
  while (j < n - i && before[before.length - 1 - j] === after[after.length - 1 - j]) j++;
  return {
    added: count(after.slice(i, after.length - j)),
    removed: count(before.slice(i, before.length - j)),
  };
}
export function record(
  studio: StudioData = {},
  day: string,
  id: number,
  title: string,
  added: number,
  removed: number,
  ai: boolean,
) {
  const journal = studio.journal || {};
  const old = journal[day] || { manual: 0, ai: 0, removed: 0, chapters: {} };
  return {
    ...studio,
    journal: {
      ...journal,
      [day]: {
        ...old,
        manual: old.manual + (ai ? 0 : added),
        ai: old.ai + (ai ? added : 0),
        removed: old.removed + removed,
        chapters: { ...old.chapters, [id]: title },
      },
    },
  };
}
export const goods = [
  ['原装', 0],
  ['星光眼镜', 5],
  ['琥珀围巾', 15],
  ['月兔耳朵', 30],
  ['萤火星环', 50],
] as const;
export const moodOf = (s: string) =>
  /恐怖|害怕|惊恐|阴森|颤抖|恐惧/.test(s)
    ? '害怕'
    : /震惊|突然|竟然|不敢相信|！/.test(s)
      ? '震惊'
      : /眼泪|悲伤|难过|哭泣|离世|泪水/.test(s)
        ? '难过'
        : /笑|快乐|开心|高兴|欢喜/.test(s)
          ? '开心'
          : '';
export function parseIdeas(text: string) {
  const parts = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi, ''));
  if (!Array.isArray(parts) || parts.length !== 3 || !parts.every((s) => typeof s === 'string' && s.trim()))
    throw Error('模型没有返回三个完整方向，请重新掷骰。');
  return parts as string[];
}
