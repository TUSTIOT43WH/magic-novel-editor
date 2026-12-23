import type { Play } from './play';

export const levels = [
  { min: 0, title: '初遇', name: '原色', palette: null },
  {
    min: 100,
    title: '熟悉',
    name: '薄荷芽',
    palette: ['#5dddaf', '#caffda', '#26b99c', '#237a79', '#ff8496', '#eaff79'],
  },
  {
    min: 500,
    title: '亲密',
    name: '落樱结',
    palette: ['#ff9394', '#ffe3c6', '#ef666c', '#a54262', '#ec376d', '#ffd754'],
  },
  {
    min: 1500,
    title: '挚友',
    name: '星夜冠',
    palette: ['#697bea', '#c1e2ff', '#5055c4', '#39357d', '#ff90ce', '#ffdb5d'],
  },
];
export type Bond = { score: number; skin: number; day: string; played: Play[] };
export const emptyBond: Bond = { score: 0, skin: 0, day: '', played: [] };
export function rank(score: number) {
  return levels.filter((l) => l.min <= score).length - 1;
}
export function parseBond(raw: string | null): Bond {
  try {
    const v = JSON.parse(raw || 'null');
    if (!Number.isSafeInteger(v?.score) || v.score < 0) return emptyBond;
    return {
      score: v.score,
      skin: Number.isInteger(v.skin) && v.skin >= 0 && v.skin <= rank(v.score) ? v.skin : 0,
      day: typeof v.day === 'string' ? v.day : '',
      played: ['pat', 'snack', 'fetch', 'trick'].filter(
        (p) => Array.isArray(v.played) && v.played.includes(p),
      ) as Play[],
    };
  } catch {
    return emptyBond;
  }
}
export function reward(b: Bond, action: Play | number, day: string): Bond {
  const played = b.day === day ? b.played : [];
  if (typeof action === 'number') return { ...b, score: b.score + action };
  if (played.includes(action)) return b;
  return { ...b, score: b.score + 5, day, played: [...played, action] };
}
