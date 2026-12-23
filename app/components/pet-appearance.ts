'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

export type PetAppearance = {
  micKey?: 'KeyM' | 'KeyJ' | 'off';
  sendKey?: 'mod' | 'enter' | 'off';
  size: number;
  animate: boolean;
  scenery: boolean;
  position?: { x: number; y: number };
};
const KEY = 'mojing-pet-appearance';
const ENABLED = 'magic-novel-writing-pet-enabled';
const defaults: PetAppearance = { size: 64, animate: true, scenery: true };

const UPDATED = 'mojing-pet-enabled-change';
let fallback: boolean | undefined;
function hydrate(cb: () => void) {
  window.addEventListener('storage', cb);
  window.addEventListener(UPDATED, cb);
  return () => {
    window.removeEventListener('storage', cb);
    window.removeEventListener(UPDATED, cb);
  };
}
function readEnabled() {
  if (fallback !== undefined) return fallback;
  try {
    return localStorage.getItem(ENABLED) === '1';
  } catch {
    return false;
  }
}
export function usePetEnabled() {
  const stored = useSyncExternalStore(hydrate, readEnabled, () => false);

  function toggle(value: boolean) {
    try {
      localStorage.setItem(ENABLED, value ? '1' : '0');
      fallback = undefined;
    } catch {
      fallback = value;
    }
    window.dispatchEvent(new Event(UPDATED));
  }
  return [stored, toggle] as const;
}
export function clampPetPosition(x: number, y: number, size = 64, snap = false) {
  const endX = Math.max(8, window.innerWidth - size - 8),
    endY = Math.max(8, window.innerHeight - size - 8);
  function axis(v: number, end: number) {
    if (snap && v < 24) return 8;
    if (snap && v > end - 16) return end;
    return Math.round(Math.max(8, Math.min(end, v)));
  }
  return { x: axis(x, endX), y: axis(y, endY) };
}
function load(): PetAppearance {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    const size = Number.isFinite(raw.size)
      ? Math.min(144, Math.max(40, Math.round(raw.size)))
      : raw.size === 'small'
        ? 40
        : raw.size === 'large'
          ? 96
          : 64;
    const p = raw.position;
    return {
      size,
      micKey: raw.micKey === 'off' || raw.micKey === 'KeyJ' ? raw.micKey : 'KeyM',
      sendKey: raw.sendKey === 'off' || raw.sendKey === 'enter' ? raw.sendKey : 'mod',
      animate: raw.animate !== false,
      scenery: raw.scenery !== false,
      position: Number.isFinite(p?.x) && Number.isFinite(p?.y) ? clampPetPosition(p.x, p.y, size) : undefined,
    };
  } catch {
    return defaults;
  }
}
export function usePetAppearance() {
  const [appearance, set] = useState(defaults);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) set(load());
    });
    function resize() {
      set((old) =>
        old.position ? { ...old, position: clampPetPosition(old.position.x, old.position.y, old.size) } : old,
      );
    }
    window.addEventListener('resize', resize);
    return () => {
      active = false;
      window.removeEventListener('resize', resize);
    };
  }, []);
  function update(patch: Partial<PetAppearance>) {
    const next = { ...appearance, ...patch };
    if (next.position) next.position = clampPetPosition(next.position.x, next.position.y, next.size);
    set(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* 保留本页设置。 */
    }
  }
  return { appearance, update };
}

export function spokenChapterCount(text: string, configured: number) {
  const match = /(?:续写|继续写|接着写|生成|写|后面|连续|接下来)\s*([一二两三四五六七八1-8])\s*章/.exec(text);
  const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8 };
  return match ? digits[match[1]] || Number(match[1]) : configured;
}
