'use client';
import { FormPicker } from '../pet/PixelPet';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  command,
  get_active_model,
  list_available_models,
  list_configured_providers,
  set_task_model,
  switch_active_model,
  switch_active_provider,
  type Candidate,
} from '../../lib/providers/provider-tools';
import { tasks, type Task } from '../../lib/providers/provider-types';
import { useProviders } from './use-providers';

export function usePetModels() {
  const pm = useProviders();
  const [menu, show] = useState<{ x: number; y: number }>();
  const [selection, select] = useState<{ items: Candidate[]; task?: Task }>();
  function handle(text: string) {
    const result = command(pm.state, pm.book, text);
    select(result?.items?.length ? { items: result.items, task: result.task } : undefined);
    return result?.message;
  }
  function choose(item: Candidate, task?: Task, provider = false) {
    if (!list_available_models(pm.state).some((p) => p.id === item.id && p.model === item.model)) {
      select(undefined);
      pm.setup();
      return;
    }
    pm.change((s) =>
      task
        ? set_task_model(s, task, item)
        : provider
          ? switch_active_provider(s, item.id, pm.book)
          : switch_active_model(s, item, pm.book),
    );
    select(undefined);
    show(undefined);
  }
  const current = get_active_model(pm.state, pm.book);
  const list = menu ? list_available_models(pm.state) : [];
  const profiles = list_configured_providers(pm.state);
  const choices = (items: Candidate[], task?: Task, provider = false) =>
    items.map((item) => (
      <button type="button" key={item.id + '-' + item.model} onClick={() => choose(item, task, provider)}>
        {item.star ? '★ ' : ''}
        {item.name} · {item.model}
      </button>
    ));
  const popupRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (menu) popupRef.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [menu]);
  const popup = (actions: ReactNode, motion: boolean) =>
    menu &&
    createPortal(
      <div
        className="pm-pet-mask"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) show(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') show(undefined);
        }}
      >
        <div
          ref={popupRef}
          className="pm pm-pet-pop"
          style={{
            left: Math.max(8, Math.min(menu.x, window.innerWidth - 320)),
            top: Math.max(8, Math.min(menu.y, window.innerHeight - 400)),
          }}
        >
          {actions}
          <h3>{actions ? '切换形态' : '墨灵 · 切换形态'}</h3>
          <FormPicker compact motion={motion} onChoose={() => show(undefined)} />
          <details onMouseEnter={(e) => (e.currentTarget.open = true)}>
            <summary>切换模型　›</summary>
            <small>当前 · {current ? current.name + ' / ' + current.model : '未选择'}</small>
            <h4>已配置的供应商</h4>
            {choices(
              list.filter((item) => profiles.some((x) => x.id === item.id && x.model === item.model)),
              undefined,
              true,
            )}
            <h4>收藏模型</h4>
            {choices(list.filter((x) => x.star))}
            {!list.some((x) => x.star) && <small>可在编辑配置时收藏模型</small>}
          </details>
          <button
            type="button"
            onClick={() => {
              show(undefined);
              pm.setup();
            }}
          >
            打开供应商管理
          </button>
        </div>
      </div>,
      document.body,
    );
  return {
    handle,
    popup,
    show,
    clear: () => {
      show(undefined);
      select(undefined);
    },
    candidates: selection && (
      <div className="pm pm-pet-options">
        <small>{selection.task ? tasks[selection.task] + ' · 确认后启用高级模式' : '选择目标模型'}</small>
        {choices(selection.items, selection.task)}
      </div>
    ),
  };
}
