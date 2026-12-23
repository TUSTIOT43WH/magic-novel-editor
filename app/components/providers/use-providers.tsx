'use client';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { defaults, loadPreferences, persist } from '../../lib/providers/provider-storage';
import { activeTarget, route, selectProfile } from '../../lib/providers/model-router';
import type { Preferences, Profile, Target, Task } from '../../lib/providers/provider-types';

export function useProviderManager(book: string, notify: (message: string) => void, setup: () => void) {
  const [state, setState] = useState(defaults);
  const [tab, open] = useState('供应商管理');
  function settings(name: string) {
    open(name);
    setup();
  }
  const current = useRef(state);
  const [warning, warn] = useState('');
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const s = loadPreferences();
        current.current = s;
        setState(s);
      } catch {
        warn('本机连接设置未能读取，请检查浏览器存储权限或旧版配置。');
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  function change(fn: (s: Preferences) => Preferences) {
    const next = fn(current.current);
    try {
      persist(next);
      warn('');
    } catch {
      warn('无法写入本机存储，当前更改仅在本页生效。');
    }
    current.current = next;
    setState(next);
  }
  function save(p: Profile, activate = false) {
    change((s) => ({
      ...s,
      profiles: s.profiles.some((x) => x.id === p.id)
        ? s.profiles.map((x) => (x.id === p.id ? p : x))
        : [p, ...s.profiles],
      active: activate ? p.id : s.active,
    }));
    notify(p.name + (activate ? ' 连接已启用' : ' 配置已保存'));
  }
  function choose(target: Target, scope: 'global' | 'book' | 'current' = 'global') {
    change((s) =>
      selectProfile(s, target, scope === 'book' || (scope === 'current' && s.books[book]) ? book : undefined),
    );
    notify('已切换到 ' + target.model);
  }
  function forTask(task: Task) {
    return route(state, book, task);
  }
  function requestModel(task: Task) {
    const c = forTask(task);
    return c.enabled || c.unavailable ? c : undefined;
  }
  return {
    state,
    book,
    change,
    choose,
    forTask,
    requestModel,
    save,
    tab,
    open,
    settings,
    setup: () => settings('供应商管理'),
    warning,
    active: activeTarget(state, book),
  };
}
export const Providers = createContext<ReturnType<typeof useProviderManager> | null>(null);
export function useProviders() {
  const value = useContext(Providers);
  if (!value) throw Error('缺少供应商管理上下文');
  return value;
}
