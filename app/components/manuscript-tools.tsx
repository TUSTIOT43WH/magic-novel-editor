'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { StudioIcon } from './studio-chrome';

export function centerWritingCaret(input: HTMLTextAreaElement) {
  const style = getComputedStyle(input);
  const measure = document.createElement('div');
  Object.assign(measure.style, {
    position: 'fixed', top: '0', left: '-200vw', visibility: 'hidden', boxSizing: 'border-box',
    width: input.clientWidth + 'px', font: style.font, letterSpacing: style.letterSpacing,
    whiteSpace: 'pre-wrap', overflowWrap: style.overflowWrap, padding: style.padding,
  });
  const mark = document.createElement('span');
  mark.textContent = '\u200b';
  measure.appendChild(document.createTextNode(input.value.slice(0, input.selectionStart)));
  measure.appendChild(mark);
  document.body.appendChild(measure);
  input.scrollTop = Math.max(0, mark.offsetTop - input.clientHeight * .46);
  measure.remove();
}

type Stack = { undo: string[]; redo: string[] };
function appendBounded(stack: string[], value: string) {
  stack.push(value);
  let total = stack.reduce((sum, entry) => sum + entry.length, 0);
  while (stack.length > 1 && (stack.length > 38 || total > 1500000)) total -= stack.shift()!.length;
}

export function useManuscriptHistory(scope: string) {
  const current = useRef<{ scope: string; value: Stack }>({ scope, value: { undo: [], redo: [] } });
  if (current.current.scope !== scope) current.current = { scope, value: { undo: [], redo: [] } };
  const history = current.current.value;
  const [, refresh] = useState(0);
  function record(before: string, after: string) {
    if (before === after) return;
    appendBounded(history.undo, before);
    history.redo.length = 0;
    refresh((value) => value + 1);
  }
  function take(operation: keyof Stack, value: string) {
    const prior = history[operation].pop();
    if (prior === undefined) return;
    appendBounded(history[operation === 'undo' ? 'redo' : 'undo'], value);
    refresh((entry) => entry + 1);
    return prior;
  }
  return { record, take, canUndo: Boolean(history.undo.length), canRedo: Boolean(history.redo.length) };
}

type Props = {
  creative?:React.ReactNode;
  text: string; count: number; input: RefObject<HTMLTextAreaElement | null>; busy: boolean; focus: boolean; typewriter: boolean;
  onEdit: (text: string, ai?:boolean) => void; onUndo: () => void; onRedo: () => void; undo: boolean; redo: boolean;
  onFocus: () => void; onTypewriter: () => void; onVolume: () => void;
  onPetEdit?:()=>void;
  onAskModel: (text: string, instruction: string, signal: AbortSignal) => Promise<string>;
};

export function ManuscriptTools({ creative,text, count, input, busy, focus, typewriter, onEdit, onUndo, onRedo, undo, redo, onFocus, onTypewriter, onVolume, onAskModel, onPetEdit }: Props) {
  const [find, setFind] = useState(false);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [notice, setNotice] = useState('');
  const [selection, setSelection] = useState<{ start: number; end: number; text: string }>();
  const [action, setAction] = useState('润色');
  const [result, setResult] = useState('');
  const [editing, setEditing] = useState(false);
  const request = useRef<AbortController | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { if (find) findInput.current?.focus(); }, [find]);

  function nextResult() {
    const target = input.current;
    if (!target || !query) return;
    const offset = target.selectionEnd;
    const index = text.indexOf(query, offset);
    const next = index === -1 ? text.indexOf(query) : index;
    if (next === -1) { setNotice('没有找到匹配内容。'); return; }
    target.focus();
    target.setSelectionRange(next, next + query.length);
    setNotice((index === -1 && offset > 0) ? '已回到本章开头继续查找。' : '');
  }
  function replace(all: boolean) {
    if (!query || busy) return;
    const target = input.current;
    if (!target) return;
    if (all) {
      const parts = text.split(query);
      if (parts.length === 1) { setNotice('没有找到匹配内容。'); return; }
      onEdit(parts.join(replacement)); setNotice('已替换 ' + (parts.length - 1) + ' 处。'); return;
    }
    const start = target.selectionStart; const end = target.selectionEnd;
    if (text.slice(start,end) !== query) { nextResult(); return; }
    onEdit(text.slice(0,start) + replacement + text.slice(end)); setNotice('已替换当前匹配。');
    window.requestAnimationFrame(() => { target.focus(); target.setSelectionRange(start, start + replacement.length); });
  }
  function prepareEdit() {
    const target = input.current;
    if (!target) return;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const selected = text.slice(start,end);
    if (!selected.trim()) { setNotice('请先在正文选中一个段落。'); return; }
    if (selected.length > 8500) { setNotice('请把选区缩短到 8500 字符以内。'); return; }
    setSelection({ start, end, text: selected }); setResult(''); setNotice('');
  }
  async function runEdit() {
    if (!selection || editing) return;
    const controller = new AbortController();
    request.current = controller;
    setEditing(true); setNotice(''); setResult('');
    try {
      const response = await onAskModel(selection.text, action, controller.signal);
      if (!controller.signal.aborted) setResult(response);
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : '段落处理失败，请重试。');
    } finally {
      if (request.current === controller) { request.current = null; setEditing(false); }
    }
  }
  function closeEdit() {
    request.current?.abort();
    setSelection(undefined); setResult('');
  }
  return <>
    <div className="studio-editor-toolbar" aria-label="正文编辑工具">
      <button type="button" className="studio-icon-button" aria-label="撤销" title="撤销" disabled={busy || !undo} onClick={onUndo}><StudioIcon name="undo" /></button>
      <button type="button" className="studio-icon-button" aria-label="重做" title="重做" disabled={busy || !redo} onClick={onRedo}><StudioIcon name="redo" /></button>
      <button type="button" className="studio-icon-button" aria-label="查找与替换" title="查找与替换" aria-pressed={find} onClick={() => { setFind(!find); setNotice(''); }}><StudioIcon name="search" /></button>
      <button type="button" className="studio-icon-button" aria-label="打字机模式" title="打字机模式" aria-pressed={typewriter} onClick={onTypewriter}><StudioIcon name="type" /></button>
      <button type="button" className="studio-icon-button" aria-label={focus ? '退出专注模式' : '专注写作模式'} title={focus ? '退出专注模式' : '专注写作模式'} aria-pressed={focus} onClick={onFocus}><StudioIcon name={focus ? 'exit' : 'focus'} /></button>
      <button type="button" className="tiny-button" disabled={busy} onClick={prepareEdit}>AI 编辑选区</button>
      {onPetEdit && <button type="button" className="tiny-button" disabled={busy} onClick={onPetEdit}>桌宠吞字</button>}
      <button type="button" className="tiny-button" onClick={onVolume}>分卷</button>
      {creative}<span className="editor-metrics">{count.toLocaleString()} 字</span>
    </div>
    {find && <div className="studio-find-panel">
      <input ref={findInput} aria-label="查找文字" placeholder="查找" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') nextResult(); }} />
      <input aria-label="替换为" placeholder="替换为" value={replacement} onChange={(event) => setReplacement(event.target.value)} />
      <button className="secondary" onClick={nextResult}>查找下一个</button>
      <button className="secondary" disabled={busy} onClick={() => replace(false)}>替换当前</button>
      <button className="secondary" disabled={busy} onClick={() => replace(true)}>全部替换</button>
    </div>}
    {notice && <div className="studio-find-panel" role="status"><small>{notice}</small></div>}
    {selection && <div className="studio-find-panel studio-selection-panel">
      <label>编辑方式 <select aria-label="编辑方式" value={action} onChange={(event) => setAction(event.target.value)}><option>润色</option><option>改写</option><option>缩写</option><option>扩写</option><option>调整叙事节奏</option></select></label>
      <small>已选择 {selection.text.length} 字符。应用前可预览和修改结果。</small>
      {result && <textarea aria-label="段落编辑结果" value={result} onChange={(event) => setResult(event.target.value)} />}
      <button className="primary" disabled={editing} onClick={() => void runEdit()}>{editing ? '处理中…' : '生成修改稿'}</button>
      {result && <button className="secondary" disabled={!result.trim() || busy} onClick={() => {
        if (text.slice(selection.start,selection.end) !== selection.text) { setNotice('原文已变化，请重新选择段落。'); return; }
        onEdit(text.slice(0,selection.start) + result + text.slice(selection.end),true); closeEdit();
      }}>应用到正文</button>}
      <button className="secondary" onClick={closeEdit}>{editing ? '取消生成' : '关闭'}</button>
    </div>}
  </>;
}
