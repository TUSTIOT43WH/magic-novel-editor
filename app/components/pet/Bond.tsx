'use client';
import { useState, useEffect, useRef } from 'react';
import { emptyBond, levels, parseBond, rank, reward, type Bond } from '../../lib/pet/bond';
import type { Play } from '../../lib/pet/play';
import { PixelPet } from './PixelPet';
import './bond.css';

const key = 'magic-novel.pet-bond.v1';
function today() {
  return new Date().toLocaleDateString('sv-SE');
}
export function useBond(form: number, motion: boolean) {
  const [bond, show] = useState(emptyBond);
  const current = useRef(emptyBond);
  const [localOnly, warn] = useState(false);
  const [hint, notify] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    function load() {
      try {
        current.current = parseBond(localStorage.getItem(key));
        show(current.current);
      } catch {
        warn(true);
      }
    }
    function sync(e: StorageEvent) {
      if (e.key === key || e.key === null) load();
    }
    load();
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.clearTimeout(timer.current);
    };
  }, []);
  function save(value: Bond) {
    current.current = value;
    show(value);
    try {
      localStorage.setItem(key, JSON.stringify(value));
      warn(false);
    } catch {
      warn(true);
    }
  }
  function earn(action: Play | number) {
    const old = current.current;
    const next = reward(old, action, today());
    if (old.score === next.score) return;
    save(next);
    const unlock = levels.slice(rank(old.score) + 1, rank(next.score) + 1).map((l) => l.name);
    notify('♥ +' + (next.score - old.score) + (unlock.length ? ' · 解锁 ' + unlock.join('、') : ' 好感度'));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => notify(''), unlock.length ? 4500 : 2200);
  }
  const level = rank(bond.score);
  const next = levels[level + 1];
  const start = levels[level].min;
  const panel = (
    <details className="ink-bond">
      <summary aria-label="好感度与皮肤">
        <b>♥ {levels[level].title}</b>
        <span className="ink-meter">
          <i style={{ width: (next ? (100 * (bond.score - start)) / (next.min - start) : 100) + '%' }} />
        </span>
        <span>
          {bond.score}
          {next ? ' / ' + next.min : ' · 满级'}
        </span>
        <span>皮肤 ⌄</span>
      </summary>
      <div className="ink-wardrobe">
        {levels.map((l, i) => (
          <button
            key={l.name}
            type="button"
            disabled={i > level}
            aria-pressed={i === bond.skin}
            aria-label={'皮肤 · ' + l.name}
            title={l.title + ' · ' + l.min + ' 点好感度'}
            onClick={() => {
              if (i <= rank(current.current.score)) save({ ...current.current, skin: i });
            }}
          >
            <PixelPet form={form} size={48} motion={motion && i === bond.skin} skin={i} />
            <strong>{l.name}</strong>
            <small>{i === bond.skin ? '已穿戴' : i > level ? l.min + ' 点' : '穿戴'}</small>
          </button>
        ))}
      </div>
      <p>
        {next
          ? '再获得 ' + (next.min - bond.score) + ' 点，解锁「' + next.name + '」。'
          : '所有皮肤都解锁啦！'}
        吞字每字 +1，空白不计。每日首次摸头、投喂、抛球、特技各 +5。
      </p>
      <p>{localOnly ? '浏览器存储不可用，仅本次有效。' : '进度保存在本机浏览器，所有作品和形态共享。'}</p>
    </details>
  );
  return {
    skin: bond.skin,
    panel,
    earn,
    feedback: hint && (
      <span className="ink-bond-gain" role="status">
        {hint}
      </span>
    ),
  };
}
