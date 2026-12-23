'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  continueNovelQueue, MAX_NOVEL_DRAFTS, NOVEL_MODES, NOVEL_PLAN_PROMPT,
  novelContextWithAuthorBrief, novelEmbeddingCandidates, novelWritingContext, parseNovelPlan, requestNovelText, splitNovelParts,
  type NovelChapter, type NovelDraft, type NovelImportRequest, type NovelMode, type NovelNote, type NovelProject,
  type NovelRun, type NovelRunStatus,
} from '../lib/long-novel';
import {
  listNovelProjects, listNovelRuns, loadNovelArchive, loadNovelChapters, loadNovelDrafts, loadNovelNotesForWriting, loadNovelReadingJob,
  saveNovelDraft, saveNovelProject, saveNovelRun,
} from '../lib/novel-storage';
import { volumeGroups } from '../lib/novel-reading-engine';
import { TextModelSelect } from './text-model-settings';
import { useProviders } from './providers/use-providers';
import { searchEmbeddings, type EmbeddingConnection } from '../lib/embeddings';
import './novel-continuation.css';

export const CONTINUATION_TASK_EVENT = 'mojing:continuation-task';
export type NovelAdoption = { project: NovelProject; run: NovelRun; drafts: NovelDraft[]; sourceChapters: NovelChapter[] };
export type NovelContinuationTask = {
  id: string; projectId: string; title: string; status: NovelRunStatus; completed: number; total: number;
  currentChapter?: number; error?: string; updatedAt: number;
};
type Props = {
  onSettings: (embedding?:boolean) => void;
  onOpenReader: (projectId?: string) => void;
  onAdopt: (result: NovelAdoption) => void;
  bookHandoff?: NovelImportRequest;
  projectId?: string;
  runId?: string;
  onTask?: (task: NovelContinuationTask | null) => void;
  registerStop?: (stop: ((reason?: 'pause' | 'cancel') => void) | null) => void;
  embeddingConnection: EmbeddingConnection & { enabled: boolean };
};
type Form = { mode: NovelMode; chapter: number; offset: number; instructions: string; count: number; targetWords: number; semanticRecall: boolean };
const initialForm: Form = { mode: 'own', chapter: 0, offset: 0, instructions: '', count: 1, targetWords: 1800, semanticRecall: false };
const modes = Object.entries(NOVEL_MODES) as [NovelMode, string][];
const writingStatus: Record<NovelRunStatus, string> = {
  planned: '待确认', running: '进行中', paused: '已暂停', cancelled: '已取消', error: '等待重试', complete: '已完成',
};

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : '本次操作未完成，请重试。';
}

function anchorFor(chapters: NovelChapter[], chapter?: number, offset?: number) {
  const at = Math.max(0, Math.min(chapters.length - 1, chapter ?? chapters.length - 1));
  const length = chapters[at]?.text.length || 0;
  return { chapter: at, offset: Math.max(0, Math.min(length, offset ?? length)) };
}

function notifyChange() {
  window.dispatchEvent(new Event(CONTINUATION_TASK_EVENT));
}

function taskSnapshot(project: NovelProject, run: NovelRun): NovelContinuationTask {
  return {
    id: run.id, projectId: project.id, title: project.title, status: run.status || 'planned',
    completed: run.completed || 0, total: run.plan.length, currentChapter: run.currentChapter, error: run.error, updatedAt: run.updatedAt,
  };
}

async function handoffProject(handoff: NovelImportRequest, known: NovelProject[]) {
  const existing = known.find((item) => item.id === handoff.id);
  if (existing) return existing;
  const project: NovelProject = {
    id: handoff.id, title: handoff.title, format: '创作快照', fromBookId: handoff.bookId,
    chapterCount: handoff.chapters.length, updatedAt: Date.now(), writingBrief: handoff.writingBrief,
  };
  try { await saveNovelProject(project, handoff.chapters); }
  catch (error) {
    const existing = (await listNovelProjects()).some((item) => item.id === project.id);
    if (!existing) throw error;
  }
  notifyChange();
  return project;
}

export function NovelContinuation({ onSettings, onOpenReader, onAdopt, bookHandoff, projectId, runId, onTask, registerStop, embeddingConnection }: Props) {
  const [projects, setProjects] = useState<NovelProject[]>([]);
  const [project, setProject] = useState<NovelProject>();
  const [chapters, setChapters] = useState<NovelChapter[]>([]);
  const [notes, setNotes] = useState<NovelNote[]>([]);
  const [runs, setRuns] = useState<NovelRun[]>([]);
  const [run, setRun] = useState<NovelRun>();
  const [drafts, setDrafts] = useState<NovelDraft[]>([]);
  const [live, setLive] = useState<NovelDraft>();
  const [draftIndex, setDraftIndex] = useState(0);
  const [form, setForm] = useState(initialForm);
  const pm = useProviders();
  const task = (run?.mode || form.mode) === 'rewrite' ? 'rewrite' : 'continue';
  const value = pm.forTask(task);
  const planner = pm.forTask('outline');
  const [activity, setActivity] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [references, setReferences] = useState<string[]>([]);
  const [semanticNotice, setSemanticNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const anchorInput = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<AbortController | null>(null);
  const cancelFlag = useRef(false);
  const editing = useRef(Promise.resolve());
  const selection = useRef(0);
  const latest = useRef({ onTask, registerStop });
  useEffect(() => { latest.current = { onTask, registerStop }; }, [onTask, registerStop]);
  const parts = useMemo(() => splitNovelParts(chapters), [chapters]);
  const chapter = chapters[form.chapter];
  const currentDraft = live?.index === draftIndex ? live : drafts.find((draft) => draft.index === draftIndex);
  const modeled = drafts.filter((draft) => draft.complete && draft.memory).length;
  const available = drafts.filter((draft) => draft.complete && draft.text.trim());
  const blocked = loading || Boolean(activity);

  function applyRun(next: NovelRun | undefined, restored: NovelDraft[]) {
    // 刷新时上一标签页可能没有来得及保存最终状态，已保存的草稿可直接恢复。
    setRun(next?.status === 'running' ? { ...next, status: 'paused' } : next);
    setDrafts(restored);
    setLive(undefined);
    setReferences([]);
    setSemanticNotice('');
    setDraftIndex(restored.find((draft) => !draft.complete)?.index ?? restored.at(-1)?.index ?? 0);
    if (next) setForm({
      mode: next.mode, chapter: next.chapter, offset: next.offset, instructions: next.instructions,
      count: next.plan.length, targetWords: next.targetWords || initialForm.targetWords, semanticRecall: Boolean(next.semanticRecall),
    });
  }

  async function applyProject(selected: NovelProject, wantedRun?: string) {
    const version = ++selection.current;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const [source, analysis, history] = await Promise.all([
        loadNovelChapters(selected.id), loadNovelNotesForWriting(selected.id), listNovelRuns(selected.id),
      ]);
      const next = history.find((item) => item.id === wantedRun) || history[0];
      const restored = next ? await loadNovelDrafts(next.id) : [];
      if (selection.current !== version) return;
      const handoff = selected.id === bookHandoff?.id ? bookHandoff : undefined;
      setForm({ ...initialForm, ...anchorFor(source, handoff?.anchorChapter, handoff?.anchorOffset),
        ...(handoff && { instructions: handoff.instructions, count: Math.max(1, Math.min(MAX_NOVEL_DRAFTS, handoff.count)), targetWords: handoff.targetWords || initialForm.targetWords }),
      });
      setProject(selected);
      setChapters(source);
      setNotes(analysis);
      setRuns(history);
      applyRun(next, restored);
    } catch (cause) {
      if (selection.current === version) setError(errorMessage(cause));
    } finally {
      if (selection.current === version) setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    async function open() {
      try {
        const local = await listNovelProjects();
        const selected = bookHandoff && !projectId ? await handoffProject(bookHandoff, local)
          : local.find((item) => item.id === projectId) || local[0];
        if (!active) return;
        setProjects(selected && !local.some((item) => item.id === selected.id) ? [selected, ...local] : local);
        if (selected) await applyProject(selected, runId);
        else setLoading(false);
      } catch (cause) { if (active) { setError(errorMessage(cause)); setLoading(false); } }
    }
    void open();
    return () => { active = false; selection.current++; pending.current?.abort(); };
    // 只在外部定位发生变更时载入；编辑过程中的状态变化不应覆盖当前表单。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, runId, bookHandoff?.id]);

  useEffect(() => {
    latest.current.registerStop?.((reason) => {
      if (reason === 'cancel' && pending.current) cancelFlag.current = true;
      pending.current?.abort();
    });
    return () => { pending.current?.abort(); latest.current.registerStop?.(null); };
  }, []);

  function updateForm(patch: Partial<Form>) { setForm((previous) => ({ ...previous, ...patch })); }

  async function refreshMemory(projectId: string, signal: AbortSignal) {
    const [currentNotes, reading, archive] = await Promise.all([loadNovelNotesForWriting(projectId), loadNovelReadingJob(projectId), loadNovelArchive(projectId)]);
    signal.throwIfAborted();
    const volumeSummaries = new Map(reading?.volumes.map((item) => [item.firstChapter, item.summary]));
    const volumes = volumeGroups(chapters).flatMap((volume) => {
      const summary = archive.summaries?.volumes?.[volume.firstChapter] ?? volumeSummaries.get(volume.firstChapter);
      return summary ? [{ ...volume, summary }] : [];
    });
    const currentOverview = { volumes, bookSummary: archive.summaries?.book ?? reading?.bookSummary };
    setNotes(currentNotes);
    return { currentNotes, currentOverview };
  }

  async function semanticSources(workId: string, enabled: boolean | undefined, notesForWriting: NovelNote[], anchor: Pick<Form, 'chapter' | 'offset'>, query: string, signal: AbortSignal) {
    if (!enabled) return [];
    if (!embeddingConnection.enabled) {
      setSemanticNotice('Embedding 模型未启用，本轮使用关键词召回。');
      return [];
    }
    const documents = novelEmbeddingCandidates(parts, notesForWriting, anchor.chapter, anchor.offset, query);
    if (!documents.length) return [];
    try {
      const result = await searchEmbeddings({ bookId: 'novel:' + workId, documents, connection: embeddingConnection, query: query.slice(0, 2000), signal, limit: 3,
        onProgress: ({ stage, completed, total }) => { if (stage === 'indexing') setSemanticNotice('整理候选片段向量 ' + completed + ' / ' + total); },
      });
      setSemanticNotice(result.hits.length ? '语义召回补充了 ' + result.hits.length + ' 条前文。' : '语义检索未找到相关前文，本轮使用关键词召回。');
      return result.hits.map((hit) => hit.documentId);
    } catch {
      signal.throwIfAborted();
      setSemanticNotice('Embedding 检索失败，本轮使用关键词召回。');
      return [];
    }
  }

  async function persist(next: NovelRun, work: NovelProject, version = selection.current) {
    await saveNovelRun(next);
    if (selection.current === version) {
      setRun(next);
      setRuns((items) => [next, ...items.filter(({ id }) => id !== next.id)]);
    }
    latest.current.onTask?.(taskSnapshot(work, next));
    notifyChange();
  }

  async function perform(label: string, work: NovelProject, operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    const version = selection.current;
    pending.current = controller;
    cancelFlag.current = false;
    setActivity(label);
    setError('');
    setNotice('');
    try {
      const execute = () => operation(controller.signal);
      if (navigator.locks) {
        await navigator.locks.request('mojing-novel-' + work.id, { ifAvailable: true }, async (lock) => {
          if (!lock) throw new Error('这份书稿正在另一个标签页处理。');
          controller.signal.throwIfAborted();
          await execute();
        });
      } else await execute();
    } catch (cause) {
      if (selection.current === version) {
        if (controller.signal.aborted) setNotice(cancelFlag.current ? '任务已取消。已保存的草稿仍可查看。' : '任务已暂停。可以从上次进度继续。');
        else setError(errorMessage(cause));
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setActivity('');
        setLive(undefined);
      }
    }
  }

  function makePlan() {
    if (!project || !chapter || !planner.enabled || !form.instructions.trim()) return;
    const work = project;
    const { count, mode, targetWords, semanticRecall } = form;
    const instructions = form.instructions.trim();
    const anchor = mode === 'sequel' ? anchorFor(chapters) : anchorFor(chapters, form.chapter, form.offset);
    const version = selection.current;
    void perform('拟定分章计划', work, async (signal) => {
      const { currentNotes, currentOverview } = await refreshMemory(work.id, signal);
      const matches = await semanticSources(work.id, semanticRecall, currentNotes, anchor, instructions, signal);
      const context = novelWritingContext(parts, currentNotes, anchor.chapter, anchor.offset, instructions, [], currentOverview, matches);
      const prompt = '模式：' + NOVEL_MODES[mode] + '\n需要 ' + count + ' 章，每章约 ' + targetWords + ' 字。'
        + '\n衔接点为第 ' + (anchor.chapter + 1) + ' 章的第 ' + anchor.offset + ' 个字符之后。'
        + '\n作者要求：' + instructions;
      const reply = await requestNovelText('novel-plan', NOVEL_PLAN_PROMPT, prompt, novelContextWithAuthorBrief(context.text, work, mode, anchor.chapter, anchor.offset), planner, signal);
      const next: NovelRun = {
        id: crypto.randomUUID(), projectId: work.id, mode, ...anchor, instructions, plan: parseNovelPlan(reply, count),
        targetWords, semanticRecall, updatedAt: Date.now(), status: 'planned', completed: 0,
      };
      await persist(next, work, version);
      if (selection.current !== version) return;
      applyRun(next, []);
      setReferences(context.sources);
      setNotice('请核对分章计划，再确认生成。');
    });
  }

  function editBeat(index: number, field: 'title' | 'beat', text: string) {
    if (!run || run.confirmedAt || blocked) return;
    setRun({ ...run, plan: run.plan.map((item, at) => at === index ? { ...item, [field]: text } : item) });
  }

  function saveBeat() {
    if (!run || run.confirmedAt || blocked) return;
    const entry = run;
    editing.current = editing.current.then(() => saveNovelRun(entry)).catch((cause) => setError(errorMessage(cause)));
  }

  function startRun() {
    if (!project || !run || !value.enabled || run.status === 'complete' || run.status === 'cancelled' ||
      run.plan.some((beat) => !beat.title.trim() || !beat.beat.trim())) return;
    const work = project;
    const version = selection.current;
    let status: NovelRun = { ...run, confirmedAt: run.confirmedAt || Date.now(), status: 'running', error: undefined, updatedAt: Date.now() };
    void perform('准备生成', work, async (signal) => {
      await editing.current;
      const previous = await loadNovelDrafts(status.id);
      const { currentNotes, currentOverview } = await refreshMemory(work.id, signal);
      const staged = new Map<number, NovelDraft>(previous.map((draft) => [draft.index, draft]));
      const completeCount = () => [...staged.values()].filter((draft) => draft.complete && draft.memory).length;
      let stageKey = '';
      let track = Promise.resolve();
      let trackingError: unknown;
      await persist({ ...status, completed: completeCount() }, work, version);
      try {
        const result = await continueNovelQueue({
          run: status, existing: previous, signal, connection: value, summaryConnection: pm.requestModel('summary'),
          async assemble(beat, written) {
            const query = status.instructions + '\n' + beat.beat;
            const matches = await semanticSources(work.id, status.semanticRecall, currentNotes, status, query, signal);
            const context = novelWritingContext(parts, currentNotes, status.chapter, status.offset, query, written, currentOverview, matches);
            if (selection.current === version) setReferences(context.sources);
            return novelContextWithAuthorBrief(context.text, work, status.mode, status.chapter, status.offset);
          },
          async save(draft) {
            await saveNovelDraft(status.id, draft);
            staged.set(draft.index, draft);
            if (selection.current === version) setDrafts([...staged.values()]);
          },
          progress(index, phase, current) {
            if (selection.current === version) setLive(current);
            const key = index + ':' + phase;
            if (key === stageKey) return;
            stageKey = key;
            if (selection.current === version) {
              setDraftIndex(index);
              setActivity(phase === 'write' ? '生成「' + current.title + '」' : '整理「' + current.title + '」的剧情记忆');
            }
            const snapshot = { ...status, currentChapter: index, completed: completeCount(), updatedAt: Date.now() };
            status = snapshot;
            track = track.then(() => persist(snapshot, work, version)).catch((cause) => { trackingError = cause; });
          },
        });
        await track;
        if (trackingError) throw trackingError;
        if (selection.current === version) setDrafts(result);
        await persist({ ...status, status: 'complete', completed: result.length, currentChapter: undefined, updatedAt: Date.now() }, work, version);
        if (selection.current === version) setNotice('草稿与本轮剧情记忆已保存。可继续编辑，或送回写作台。');
      } catch (cause) {
        await track;
        await persist({ ...status, status: signal.aborted ? cancelFlag.current ? 'cancelled' : 'paused' : 'error',
          completed: completeCount(), error: signal.aborted ? undefined : errorMessage(cause), updatedAt: Date.now() }, work, version);
        throw cause;
      }
    });
  }

  async function selectRun(id: string) {
    if (blocked) return;
    const version = ++selection.current;
    setLoading(true);
    try {
      const next = runs.find((item) => item.id === id);
      await editing.current;
      const saved = next ? await loadNovelDrafts(next.id) : [];
      if (selection.current === version) applyRun(next, saved);
    } catch (cause) { if (selection.current === version) setError(errorMessage(cause)); }
    finally { if (selection.current === version) setLoading(false); }
  }

  function saveEdit(draft: NovelDraft, text: string) {
    if (!run || !project || blocked || !text.trim() || text === draft.text) return;
    const id = run.id;
    const version = selection.current;
    const updated = { ...draft, text, memory: undefined };
    editing.current = editing.current.then(async () => {
      await saveNovelDraft(id, updated);
      if (selection.current === version) setDrafts((items) => items.map((item) => item.index === draft.index ? updated : item));
      if (draft.memory && run.status !== 'cancelled') {
        const stored = await loadNovelDrafts(id);
        const completed = stored.filter((item) => item.complete && item.memory).length;
        await persist({ ...run, status: 'paused', completed, updatedAt: Date.now() }, project, version);
      }
    }).catch((cause) => { if (selection.current === version) setError(errorMessage(cause)); });
  }

  async function adopt() {
    if (!project || !run || !available.length) return;
    try {
      await editing.current;
      const current = (await loadNovelDrafts(run.id)).filter((draft) => draft.complete && draft.text.trim());
      onAdopt({ project, run, drafts: current, sourceChapters: chapters });
    } catch (cause) { setError(errorMessage(cause)); }
  }

  return <div className="content-page novel-studio novel-continuation">
    <header className="novel-studio-hero">
      <div><h1>续写工作台</h1><p>确定从哪里接写，编辑分章计划，再逐章生成草稿。</p></div>
      <button type="button" className="secondary" disabled={blocked} onClick={() => onOpenReader(project?.id)}>{project ? '查看原稿与阅读记录' : '从导入开始'}</button>
    </header>
    <div className="novel-toolbar">
      <label>参考书稿<select aria-label="本机书稿" value={project?.id || ''} disabled={blocked} onChange={(event) => { const next = projects.find((item) => item.id === event.target.value); if (next) void applyProject(next); }}>
        <option value="" disabled>选择一份已导入书稿</option>
        {projects.map((item) => <option value={item.id} key={item.id}>{item.title} · {item.chapterCount} 章</option>)}
      </select></label>
      <div className="novel-model"><small>分章计划 · {planner.model || "待配置"}</small><TextModelSelect task={task} />{!planner.enabled && <button type="button" className="secondary" onClick={() => onSettings()}>设置计划模型</button>}</div>
    </div>
    {error && <p className="novel-feedback error" role="alert">{error}</p>}
    {notice && <p className="novel-feedback" role="status">{notice}</p>}
    {loading && <p role="status">正在打开本机书稿…</p>}
    {activity && <section className="novel-progress">
      <div><strong role="status">正在{activity}</strong>{run?.confirmedAt && <><small>{modeled} / {run.plan.length} 章</small><progress value={modeled} max={run.plan.length} aria-label="草稿完成进度" /></>}</div>
      <div className="novel-actions"><button type="button" className="secondary" onClick={() => pending.current?.abort()}>暂停任务</button>
        <button type="button" className="secondary" onClick={() => { if (pending.current) { cancelFlag.current = true; pending.current.abort(); } }}>取消任务</button></div>
    </section>}
    {!loading && !project && <section className="novel-step"><h2>还没有参考书稿</h2><p>导入并整理一份原稿，也可以从写作台选择当前作品续写。</p><button type="button" className="primary" onClick={() => onOpenReader()}>导入小说</button></section>}
    {project && <>
      <section className="novel-step novel-request">
        <h2>创作方向</h2>
        {parts.length > notes.length && !project.fromBookId && <p>已整理 {notes.length} / {parts.length} 段记忆。整理完成后能召回更多前文。</p>}
        <div className="novel-fields novel-choices">
          <label>续写方式<select aria-label="续写方式" value={form.mode} disabled={blocked} onChange={(event) => {
            const mode = event.target.value as NovelMode;
            updateForm({ mode, ...(mode === 'rewrite' && { offset: 0 }) });
          }}>{modes.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>生成章数<select aria-label="生成章数" value={form.count} disabled={blocked} onChange={(event) => updateForm({ count: Number(event.target.value) })}>
            {Array.from({ length: MAX_NOVEL_DRAFTS }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1} 章</option>)}</select></label>
          <label>每章目标字数<input aria-label="每章目标字数" type="number" min="200" max="6000" step="100" value={form.targetWords} disabled={blocked}
            onChange={(event) => updateForm({ targetWords: Number(event.target.value) })} onBlur={() => updateForm({ targetWords: Math.min(6000, Math.max(200, form.targetWords)) })} /></label>
        </div>
        {form.mode !== 'sequel' && chapter && <div className="novel-anchor">
          <label>衔接章节<select aria-label="衔接章节" value={form.chapter} disabled={blocked} onChange={(event) => { const index = Number(event.target.value); updateForm({ chapter: index, offset: form.mode === 'rewrite' ? 0 : chapters[index].text.length }); }}>
            {chapters.map((item, index) => <option value={index} key={index}>{index + 1}. {item.title}</option>)}
          </select></label>
          <small>{form.offset === 0 ? '从本章开头接写' : form.offset === chapter.text.length ? '从本章结尾接写' : '从第 ' + form.offset + ' 个字符后接写'}</small>
          <details><summary>选择章内断点</summary>
            <textarea key={form.chapter} ref={anchorInput} readOnly aria-label="断点原文" value={chapter.text} />
            <div className="novel-actions">
              <button type="button" className="secondary" disabled={blocked} onClick={() => updateForm({ offset: anchorInput.current?.selectionEnd ?? 0 })}>从光标位置接写</button>
              <button type="button" className="secondary" disabled={blocked} onClick={() => updateForm({ offset: 0 })}>章首</button>
              <button type="button" className="secondary" disabled={blocked} onClick={() => updateForm({ offset: chapter.text.length })}>章尾</button>
            </div>
          </details>
        </div>}
        <label>写作要求<textarea aria-label="续写要求" value={form.instructions} maxLength={3500} disabled={blocked}
          placeholder="想保留哪些人物和设定？接下来希望发生什么？" onChange={(event) => updateForm({ instructions: event.target.value })} /></label>
        <div className="novel-recall-option"><label><input type="checkbox" checked={form.semanticRecall} disabled={blocked || !embeddingConnection.enabled} onChange={(event) => updateForm({ semanticRecall: event.target.checked })} />补充 Embedding 语义召回</label>
          {embeddingConnection.enabled ? <small>使用候选前文片段和本次写作要求，复用已缓存的向量。</small> : <button type="button" className="secondary" onClick={() => onSettings(true)}>配置 Embedding</button>}
          {semanticNotice && <small role="status">{semanticNotice}</small>}
        </div>
        <div className="novel-actions"><button type="button" className="primary" disabled={blocked || !planner.enabled || !chapter || !form.instructions.trim() || form.targetWords < 200 || form.targetWords > 6000} onClick={makePlan}>拟定分章计划</button></div>
      </section>
      {runs.length > 0 && <section className="novel-step">
        <header><h2>分章计划</h2>{run && <small className="novel-state">{writingStatus[run.status || 'planned']}</small>}</header>
        <label>续写记录<select aria-label="续写记录" value={run?.id || ''} disabled={blocked} onChange={(event) => void selectRun(event.target.value)}>
          <option value="">选择计划</option>{runs.map((item) => <option key={item.id} value={item.id}>{new Date(item.updatedAt).toLocaleString('zh-CN')} · {NOVEL_MODES[item.mode]} · {item.plan.length} 章</option>)}
        </select></label>
        {run && <>
          <p>{NOVEL_MODES[run.mode]} · 在第 {run.chapter + 1} 章衔接 · {run.plan.length} 章</p>
          {run.error && !activity && <p className="novel-feedback error">{run.error}</p>}
          <ol className="novel-plan">{run.plan.map((beat, index) => <li key={index}>
            <input aria-label={'第 ' + (index + 1) + ' 章计划标题'} value={beat.title} maxLength={100} readOnly={blocked || Boolean(run.confirmedAt)}
              onChange={(event) => editBeat(index, 'title', event.target.value)} onBlur={saveBeat} />
            <textarea aria-label={'第 ' + (index + 1) + ' 章计划内容'} value={beat.beat} maxLength={900} readOnly={blocked || Boolean(run.confirmedAt)}
              onChange={(event) => editBeat(index, 'beat', event.target.value)} onBlur={saveBeat} />
          </li>)}</ol>
          {run.status !== 'complete' && run.status !== 'cancelled' && <div className="novel-actions"><button type="button" className="primary"
            disabled={blocked || !value.enabled || run.plan.some((beat) => !beat.title.trim() || !beat.beat.trim())}
            onClick={startRun}>{run.confirmedAt ? '从上次进度继续' : '确认计划并开始生成'}</button></div>}
          {references.length > 0 && <details className="novel-sources"><summary>本次召回的前文章节</summary><ul>{references.map((item) => <li key={item}>{item}</li>)}</ul></details>}
          {(drafts.length > 0 || live) && <div className="novel-results">
            <h2>草稿</h2>
            <div className="novel-draft-tabs">{run.plan.map((beat, index) => {
              const saved = drafts.find((item) => item.index === index);
              return <button type="button" className="secondary" key={index} aria-pressed={draftIndex === index} disabled={!saved && live?.index !== index}
                onClick={() => setDraftIndex(index)}>{beat.title}{saved && !saved.complete ? ' · 未完成' : ''}</button>;
            })}</div>
            {currentDraft && (live?.index === currentDraft.index
              ? <pre className="novel-live" aria-label="正文生成中">{currentDraft.text || '等待模型返回正文…'}</pre>
              : <textarea key={run.id + ':' + currentDraft.index} className="novel-manuscript" aria-label="草稿正文" readOnly={blocked}
                defaultValue={currentDraft.text} onBlur={(event) => saveEdit(currentDraft, event.currentTarget.value)} />)}
            {currentDraft?.memory && <details className="novel-sources"><summary>本章更新的剧情记忆</summary><p>{currentDraft.memory.summary}</p><p>{currentDraft.memory.characters}</p><p>{currentDraft.memory.hooks}</p></details>}
            <div className="novel-actions"><button type="button" className="secondary" disabled={blocked || !available.length} onClick={() => void adopt()}>送回写作台</button>
              <small>{run.mode === 'own' ? '生成内容作为可编辑草稿保存。' : '衍生草稿保存到独立作品。'} 写作流暂未提供实际 Token 数据。</small></div>
          </div>}
        </>}
      </section>}
    </>}
  </div>;
}
