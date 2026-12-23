'use client';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { textRange, editOptions, type Operation } from '../../lib/pet/edit';
import { wordStage } from '../../lib/pet/word-flight';
import './pet-edit.css';

export type PetManuscript = {
  scope: string;
  input: RefObject<HTMLTextAreaElement | null>;
  source: string;
  commit: (next: string) => void;
  undo: () => void;
  rewrite: (text: string, instruction: string, signal: AbortSignal) => Promise<string>;
};
type Snapshot = ReturnType<typeof textRange> & {
  scope: string;
  source: string;
  op: Operation;
  prompt: string;
  input: HTMLTextAreaElement;
};
type Proposal = { item: Snapshot; result: string };
const phases = { swallow: '正在吞入原文', digest: '正在消化剧情', spit: '正在吐出新文字' };

export function usePetEdit(
  editor: PetManuscript | undefined,
  launcher: RefObject<HTMLButtonElement | null>,
  form: number,
  motion: boolean,
  blocked: boolean,
  report: (message: string) => void,
  clearDraft: () => void,
  onSwallow: (count: number) => void,
) {
  const [operation, setOperation] = useState<Operation>('改写');
  const [paragraph, setParagraph] = useState(false);
  const [proposal, propose] = useState<Proposal>();
  const [phase, setPhase] = useState<keyof typeof phases>();
  const [receipt, setReceipt] = useState<{ scope: string; next: string; description: string }>();
  const job = useRef<{ controller: AbortController; skip?: () => void } | null>(null);
  const current = useRef(editor);
  const rewarded = useRef(new WeakSet<Snapshot>());
  const source = editor?.source;
  const scope = editor?.scope;
  useLayoutEffect(() => {
    current.current = editor;
  });
  useLayoutEffect(() => {
    return () => {
      job.current?.controller.abort();
    };
  }, [scope, source, blocked]);

  const valid = (item: Snapshot) => {
    const actual = current.current;
    return (
      !!actual &&
      actual.scope === item.scope &&
      actual.source === item.source &&
      actual.input.current === item.input &&
      item.input.isConnected &&
      item.input.value === item.source
    );
  };
  if (proposal && (blocked || proposal.item.source !== source || proposal.item.scope !== scope))
    propose(undefined);
  if (receipt && (receipt.scope !== scope || receipt.next !== source)) setReceipt(undefined);

  // 预览沿用编辑器的排版和滚动位置，只有采用时才改动正文和撤销历史。
  const preview = proposal && proposal.item.op !== '删除' ? proposal : undefined;
  const previewItem = preview?.item;
  const paper = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!previewItem || !paper.current) return;
    const input = previewItem.input;
    const animation = input.parentElement?.querySelector('.ink-word-mirror');
    paper.current.scrollTop = animation?.scrollTop ?? input.scrollTop;
    paper.current.scrollLeft = animation?.scrollLeft ?? input.scrollLeft;
  }, [previewItem]);

  const inlinePreview =
    preview &&
    preview.item.input.parentElement &&
    createPortal(
      <div
        ref={paper}
        className="stream-mirror ink-word-preview"
        role="region"
        aria-label="正文改稿预览"
        tabIndex={0}
      >
        {preview.item.source.slice(0, preview.item.start)}
        <span className="ink-word-target">{preview.result}</span>
        {preview.item.source.slice(preview.item.end)}
      </div>,
      preview.item.input.parentElement,
    );

  function reset() {
    job.current?.controller.abort();
    job.current = null;
    setPhase(undefined);
    propose(undefined);
  }
  function commit(item: Snapshot, result: string) {
    if (!valid(item) || blocked) {
      reset();
      report('正文已经变化，请重新选择。');
      return;
    }
    const next = item.source.slice(0, item.start) + result + item.source.slice(item.end);
    const scrollTop = paper.current?.scrollTop;
    reset();
    if (next === item.source) {
      report('改稿与原文相同，正文未变。');
      return;
    }
    current.current!.commit(next);
    setReceipt({
      scope: item.scope,
      next,
      description:
        item.op === '删除'
          ? '已删除 ' + item.text.replace(/\s/g, '').length + ' 字'
          : '已采用' + item.op + '稿',
    });
    clearDraft();
    requestAnimationFrame(() => {
      if (item.input.isConnected && item.input.value === next) {
        item.input.setSelectionRange(item.start, item.start + result.length);
        if (scrollTop !== undefined) item.input.scrollTop = scrollTop;
      }
    });
  }
  async function run(item: Snapshot) {
    if (job.current || blocked || !editor || !valid(item)) {
      report('请重新选择要处理的正文。');
      return;
    }
    const controller = new AbortController();
    const task: { controller: AbortController; skip?: () => void } = { controller, skip: undefined };
    const { signal } = controller;
    job.current = task;
    propose(undefined);
    setPhase('swallow');
    report('');
    const remove = item.op === '删除';
    try {
      const stage =
        motion && launcher.current && !matchMedia('(prefers-reduced-motion: reduce)').matches
          ? wordStage(item.input, launcher.current, form, item.start, item.end, signal)
          : undefined;
      task.skip = stage?.finish;
      const result = remove
        ? Promise.resolve('')
        : editor.rewrite(item.text, item.op + '。' + item.prompt, signal);
      const [output] = await Promise.all([
        result,
        (async () => {
          await stage?.animate(item.text, false);
          if (signal.aborted || remove) return;
          stage?.digest();
          setPhase('digest');
        })(),
      ]);
      signal.throwIfAborted();
      if (!valid(item)) throw Error('正文已经变化，本次改稿已取消。');
      if (!remove) {
        if (!output.trim() || output.length > 30000) throw Error('改稿为空或篇幅过长，请缩小选区后重试。');
        setPhase('spit');
        await stage?.animate(output, true);
      }
      await stage?.back();
      signal.throwIfAborted();
      if (!valid(item)) throw Error('正文已经变化，本次改稿已取消。');
      // 同一选区的重新改写沿用原快照，只给首次成功的吞字计分。
      if (!rewarded.current.has(item)) {
        rewarded.current.add(item);
        onSwallow(Array.from(item.text.replace(/\s/g, '')).length);
      }
      if (remove) commit(item, '');
      else {
        // 先挂载正文中的改稿，再移除飞字图层，避免露出一帧原文。
        flushSync(() => propose({ item, result: output }));
      }
    } catch (e) {
      if (!signal.aborted) report(e instanceof Error ? e.message : '编辑失败，原文已保留。');
      // 模型先失败时，同时阻止等待吞字结束的分支重新进入消化状态。
      controller.abort();
    } finally {
      task.skip?.();
      if (job.current === task) {
        job.current = null;
        setPhase(undefined);
      }
    }
  }
  function begin(op: Operation, prompt: string, explicit: boolean) {
    if (!editor?.input.current) {
      report('请在写作台选择一段正文。');
      return;
    }
    const input = editor.input.current;
    try {
      const selected = textRange(
        input.value,
        input.selectionStart,
        explicit && paragraph ? input.selectionStart : input.selectionEnd,
        (explicit && paragraph) || /这(一)?段|当前段|本段|光标所在段/.test(prompt),
      );
      const item = { ...selected, input, scope: editor.scope, source: editor.source, op, prompt };
      setReceipt(undefined);
      setOperation(op);
      if (input.selectionStart === input.selectionEnd) setParagraph(true);
      if (op === '删除') propose({ item, result: '' });
      else void run(item);
    } catch (e) {
      report(e instanceof Error ? e.message : '请重新选择正文。');
    }
  }
  const controls = (
    <div className="ink-edit-choices">
      <select
        aria-label="吞字范围"
        value={paragraph ? 'paragraph' : 'selection'}
        onChange={(e) => setParagraph(e.target.value === 'paragraph')}
      >
        <option value="selection">选中文字</option>
        <option value="paragraph">光标所在段</option>
      </select>
      <select
        aria-label="吞字操作"
        value={operation}
        onChange={(e) => setOperation(e.target.value as Operation)}
      >
        {editOptions.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
    </div>
  );
  const progress = phase && (
    <div className="ink-edit-progress" role="status">
      <span>{phases[phase]}…</span>
      {motion && phase !== 'digest' && (
        <button type="button" onClick={() => job.current?.skip?.()}>
          跳过动画
        </button>
      )}
      <button type="button" onClick={reset}>
        取消
      </button>
    </div>
  );
  const accept = preview && (
    <button
      type="button"
      className="primary"
      disabled={!preview.result.trim()}
      onClick={() => commit(preview.item, preview.result)}
    >
      采用改稿
    </button>
  );
  const compactReview = preview && (
    <div className="ink-edit-progress">
      <span>改稿预览 · 尚未写入</span>
      {accept}
      <button type="button" onClick={reset}>
        保留原文
      </button>
    </div>
  );
  const review = proposal && (
    <div className="ink-edit-review">
      <strong>{proposal.item.op === '删除' ? '确认删除这段正文？' : '改稿预览 · 尚未写入'}</strong>
      <details open={!proposal.result}>
        <summary>原文 · {proposal.item.text.length} 字符</summary>
        <p>{proposal.item.text}</p>
      </details>
      {proposal.item.op !== '删除' && (
        <textarea
          aria-label="桌宠改稿预览"
          rows={6}
          value={proposal.result}
          onChange={(e) => propose({ ...proposal, result: e.target.value })}
        />
      )}
      <div>
        {proposal.item.op === '删除' ? (
          <button type="button" className="primary" onClick={() => void run(proposal.item)}>
            确认吞字删除
          </button>
        ) : (
          <>
            {accept}
            <button type="button" onClick={() => void run(proposal.item)}>
              重新改写
            </button>
          </>
        )}
        <button type="button" onClick={reset}>
          {proposal.item.op === '删除' ? '取消' : '保留原文'}
        </button>
      </div>
    </div>
  );
  const undo = receipt && (
    <div className="ink-edit-receipt" role="status">
      {receipt.description}
      <button
        type="button"
        disabled={blocked}
        onClick={() => {
          editor?.undo();
          setReceipt(undefined);
        }}
      >
        撤销本次修改
      </button>
    </div>
  );
  return {
    operation,
    chooseOperation: setOperation,
    chooseRange: setParagraph,
    begin,
    controls,
    progress,
    inlinePreview,
    compactReview,
    review,
    reset,
    undo,
    active: !!phase || !!proposal,
  };
}
