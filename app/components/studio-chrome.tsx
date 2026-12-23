'use client';

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type IconName = 'search' | 'sun' | 'moon' | 'left' | 'right' | 'focus' | 'exit' | 'undo' | 'redo' | 'edit' | 'type' | 'enter' | 'close' | 'plus' | 'import' | 'fork' | 'arrow' | 'book' | 'chat' | 'review';
const ICONS: Record<IconName, ReactNode> = {
  search: <><circle cx="10.8" cy="10.8" r="5.8" /><path d="m15.1 15.1 4 4" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" /></>,
  moon: <path d="M20.6 14.3A8.1 8.1 0 0 1 9.7 3.4a8.2 8.2 0 1 0 10.9 10.9Z" />,
  left: <><rect x="3.2" y="4.5" width="17.6" height="15" rx="2.5" /><path d="M9.2 4.5v15" /></>,
  right: <><rect x="3.2" y="4.5" width="17.6" height="15" rx="2.5" /><path d="M14.8 4.5v15" /></>,
  focus: <path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M9 12h6" />,
  exit: <path d="M4 8h4V4m12 4h-4V4M4 16h4v4m12-4h-4v4" />,
  undo: <path d="M9 6 4.5 10 9 14M4.5 10h9.2a4.5 4.5 0 1 1 0 9H12" />,
  redo: <path d="m15 6 4.5 4-4.5 4m4.5-4h-9.2a4.5 4.5 0 1 0 0 9H12" />,
  edit: <path d="m14.8 4.8 4.4 4.4M4 20l4.7-1 11-11a3.1 3.1 0 0 0-4.4-4.4l-11 11L4 20Z" />,
  type: <path d="M4 6h16M4 10h16M4 14h16m-12 4h8m-4-2v5" />,
  enter: <path d="M19 5v7a3 3 0 0 1-3 3H5m4-4-4 4 4 4" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  import: <path d="M12 3v12m-4-4 4 4 4-4M5 15v5h14v-5" />,
  fork: <path d="M7 20v-8a5 5 0 0 1 5-5h7m-4-4 4 4-4 4M7 15h6a5 5 0 0 0 5 5" />,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
  book: <path d="M12 6c-2.5-1.8-5.5-2.2-9-1.2v14c3.5-1 6.5-.6 9 1.2 2.5-1.8 5.5-2.2 9-1.2v-14c-3.5-1-6.5-.6-9 1.2Zm0 0v14" />,
  chat: <path d="M6 5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2.5 4h7m-7 3h5" />,
  review: <path d="M8 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M8 5V4h8v4H8V5Zm.5 8.5 2.5 2.5 4.5-4.5" />,
};

export function StudioIcon({ name }: { name: IconName }) {
  return <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{ICONS[name]}</svg>;
}

type Preferences = { theme: 'light' | 'dark'; navCollapsed: boolean; leftCollapsed: boolean; rightCollapsed: boolean; leftWidth: number; rightWidth: number; focus: boolean; typewriter: boolean };
const initialPreferences: Preferences = { theme: 'light', navCollapsed: false, leftCollapsed: false, rightCollapsed: false, leftWidth: 236, rightWidth: 306, focus: false, typewriter: false };
const preferenceKey = 'mojing-studio-layout-v2';
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export function useStudioPreferences() {
  const [prefs, setPrefs] = useState(initialPreferences);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(preferenceKey) || '{}') as Partial<Preferences>;
      setPrefs({ ...initialPreferences, ...stored,
        theme: stored.theme === 'dark' ? 'dark' : 'light',
        leftWidth: Number.isFinite(stored.leftWidth) ? clamp(stored.leftWidth!, 185, 320) : initialPreferences.leftWidth,
        rightWidth: Number.isFinite(stored.rightWidth) ? clamp(stored.rightWidth!, 240, 415) : initialPreferences.rightWidth,
      });
    } catch {}
    setReady(true);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.studioTheme = prefs.theme;
    if (ready) { try { localStorage.setItem(preferenceKey, JSON.stringify(prefs)); } catch {} }
  }, [prefs, ready]);
  const update = (patch: Partial<Preferences>) => setPrefs((prior) => ({ ...prior, ...patch }));
  const sizeStyle = { '--chapter-width': prefs.leftWidth + 'px', '--panel-width': prefs.rightWidth + 'px' } as CSSProperties;
  return { prefs, update, sizeStyle };
}

export function ResizeDivider({ side, width, onChange }: { side: 'left' | 'right'; width: number; onChange: (width: number) => void }) {
  const motion = useRef<{ start: number; width: number } | undefined>(undefined);
  const limits = side === 'left' ? [185, 320] : [240, 415];
  const label = side === 'left' ? '调整章节栏宽度' : '调整上下文栏宽度';
  function resize(delta: number, initial: number) { onChange(clamp(initial + (side === 'left' ? delta : -delta), limits[0], limits[1])); }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    motion.current = { start: event.clientX, width };
  }
  function key(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    resize(event.key === 'ArrowRight' ? 12 : -12, width);
  }
  return <div className={'studio-resize ' + side} role="separator" aria-label={label} aria-orientation="vertical" aria-valuenow={width}
    aria-valuemin={limits[0]} aria-valuemax={limits[1]} tabIndex={0} onPointerDown={start}
    onPointerMove={(event) => { if (motion.current) resize(event.clientX - motion.current.start, motion.current.width); }}
    onLostPointerCapture={() => { motion.current = undefined; }} onKeyDown={key} />;
}

export type StudioSearchEntry = { id: string; name: string; kind: string; description?: string; snippet?: string; open: () => void };
export function StudioSearch({ entries }: { entries: StudioSearchEntry[] }) {
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const search = query.toLocaleLowerCase().trim();
  const matches = (search ? entries.filter((item) => [item.name, item.kind, item.description, item.snippet].some((text) => text?.toLocaleLowerCase().includes(search))) : entries.filter((item) => item.kind === '作品')).slice(0, 18);
  useEffect(() => {
    const hotkey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setOpened(true); }
    };
    window.addEventListener('keydown', hotkey);
    return () => window.removeEventListener('keydown', hotkey);
  }, []);
  useEffect(() => {
    if (!opened || !dialog.current) return;
    const element = dialog.current;
    element.showModal();
    element.querySelector('input')?.focus();
  }, [opened]);
  function close() { setOpened(false); setQuery(''); }
  function choose(entry: StudioSearchEntry) { close(); entry.open(); }
  return <>
    <button className="studio-search-trigger" type="button" title="全局搜索 · Ctrl+K" onClick={() => setOpened(true)}>
      <StudioIcon name="search" /><span>全局搜索</span><kbd>Ctrl K</kbd>
    </button>
    {opened && createPortal(<dialog ref={dialog} className="studio-search-dialog" aria-label="全局搜索" onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === dialog.current) close(); }}>
      <div className="studio-search-box">
        <div className="studio-search-input"><StudioIcon name="search" /><input aria-label="搜索作品、章节或设定" placeholder="搜索作品、章节或设定" value={query} onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && matches[0]) choose(matches[0]); }} /><button type="button" className="studio-icon-button" aria-label="关闭搜索" onClick={close}><StudioIcon name="close" /></button></div>
        <div className="studio-search-results">{matches.length ? matches.map((entry) => <button type="button" key={entry.id} onClick={() => choose(entry)}>
          <span>{entry.kind}</span><strong>{entry.name}</strong>{entry.description && <small>{entry.description}</small>}<StudioIcon name="enter" />
        </button>) : <p>没有找到匹配内容。</p>}</div>
      </div>
    </dialog>, document.body)}
  </>;
}
