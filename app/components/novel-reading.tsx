'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { importNovelFile, NOVEL_IMPORT_ACCEPT, type ImportedNovel, type NovelImportProgress } from '../lib/novel-import';
import { splitNovelParts } from '../lib/long-novel';
import { getTextModelMetadata, type TextModelConnection } from '../lib/text-model-presets';
import {
  addReadingUsage, chapterPrompt, EVIDENCE_CATEGORIES, estimatedReadingWork, fetchReadingAnalysis,
  parseReadingNote, parseReadingSummary, readingCost, readingSample, READING_MODES, summaryPrompt, volumeGroups,
  type EvidenceCategory, type NovelEvidence, type NovelReadingJob, type ReadingMode, type ReadingNote,
} from '../lib/novel-reading-engine';
import {
  deleteNovelProject, listNovelProjects, loadNovelArchive, loadNovelChapters, loadNovelNotes, loadNovelReadingJob,
  NOVEL_READING_EVENT, saveNovelArchive, saveNovelProject, saveReadingCheckpoint, type StoredNovelChapter, type StoredNovelProject,
} from '../lib/novel-storage';
import './novel-reading.css';

export type ReadingScreen = 'import' | 'reader' | 'archive';
type Props = {
  connection: TextModelConnection;
  screen: ReadingScreen;
  initialProjectId?: string;
  onNavigate: (screen: ReadingScreen, projectId?: string) => void;
  onContinue: (id: string) => void;
  onOpenSettings: () => void;
  registerStop?: (stop: ((reason?: 'paused' | 'cancelled') => void) | null) => void;
};
type Archive = Awaited<ReturnType<typeof loadNovelArchive>>;
const emptyArchive = (projectId = ''): Archive => ({ projectId, overrides: {}, items: [] });
const LABELS = { paused: '已暂停', running: '正在通读', cancelled: '已取消', failed: '等待重试', completed: '已完成' } as const;
const provenance = { source: '原文可定位', inference: 'AI 推断', author: '作者设定' };
const categories = Object.entries(EVIDENCE_CATEGORIES) as [EvidenceCategory, string][];
const fileSize = (bytes: number) => bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / (1024 * 1024)).toFixed(1) + ' MB';
const characters = (chapters: readonly { text: string }[]) => chapters.reduce((sum, item) => sum + item.text.replace(/\s/g, '').length, 0);
const formatMoney = (amount: number, currency: string) => new Intl.NumberFormat('zh-CN', { style: 'currency', currency, maximumFractionDigits: 4 }).format(amount);
const errorText = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。';

export function NovelReading(props: Props) {
  return props.screen === 'import' ? <NovelImportWizard onFinish={(id) => props.onNavigate('reader', id)} />
    : <NovelReader key={props.screen + ':' + (props.initialProjectId || '')} {...props} />;
}

function NovelImportWizard({ onFinish }: { onFinish: (id: string) => void }) {
  const [file, setFile] = useState<File>();
  const [parsed, setParsed] = useState<ImportedNovel>();
  const [step, setStep] = useState(1);
  const [selected, setSelected] = useState(0);
  const [progress, setProgress] = useState<NovelImportProgress>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const running = useRef<AbortController | undefined>(undefined);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const active = parsed?.chapters[selected];
  const words = useMemo(() => parsed ? characters(parsed.chapters) : 0, [parsed]);
  useEffect(() => () => running.current?.abort(), []);

  async function parse(next: File | undefined) {
    if (!next || running.current || saving) return;
    const controller = new AbortController();
    running.current = controller;
    setFile(next);
    setError('');
    setParsed(undefined);
    setStep(2);
    setProgress({ phase: 'reading', completed: 0, total: 0 });
    try {
      const result = await importNovelFile(next, { signal: controller.signal, onProgress: setProgress });
      controller.signal.throwIfAborted();
      setParsed(result);
      setSelected(0);
      setStep(3);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorText(cause));
      setStep(1);
    } finally {
      running.current = undefined;
      setProgress(undefined);
    }
  }

  function updateChapter(update: Partial<StoredNovelChapter>) {
    setParsed((old) => old && { ...old, chapters: old.chapters.map((chapter, index) => index === selected ? { ...chapter, ...update } : chapter) });
  }
  function split() {
    if (!parsed || !active || !textArea.current) return;
    const offset = textArea.current.selectionEnd;
    if (offset < 1 || offset >= active.text.length) { setError('请先把光标放到正文中要拆分的位置。'); return; }
    const before = active.text.slice(0, offset).trim();
    const after = active.text.slice(offset).trim();
    if (!before || !after) { setError('拆出的两部分都要有正文。'); return; }
    setParsed({ ...parsed, chapters: [...parsed.chapters.slice(0, selected), { ...active, text: before },
      { ...active, title: active.title + '（续）', text: after }, ...parsed.chapters.slice(selected + 1)] });
    setSelected(selected + 1);
    setError('');
  }
  function combine() {
    if (!parsed || !active || selected === 0) return;
    const left = parsed.chapters[selected - 1];
    setParsed({ ...parsed, chapters: [...parsed.chapters.slice(0, selected - 1),
      { ...left, text: left.text + '\n\n' + active.text, source: [...new Set([left.source, active.source].filter(Boolean))].join('、') || undefined },
      ...parsed.chapters.slice(selected + 1)] });
    setSelected(selected - 1);
    setError('');
  }

  async function confirmImport() {
    if (!parsed || !file || saving) return;
    const chapters = parsed.chapters.map((chapter, index) => ({ ...chapter, title: chapter.title.trim() || '第 ' + (index + 1) + ' 章', text: chapter.text.trim() })).filter((chapter) => chapter.text);
    if (!parsed.title.trim() || !chapters.length) { setError('请填写作品名称，并保留至少一个有正文的章节。'); return; }
    setSaving(true);
    setError('');
    try {
      const id = crypto.randomUUID();
      await saveNovelProject({ id, title: parsed.title.trim(), format: parsed.format, updatedAt: Date.now(), chapterCount: chapters.length,
        bytes: file.size, wordCount: characters(chapters), fileName: file.name }, chapters);
      onFinish(id);
    } catch (cause) { setError(errorText(cause)); setSaving(false); }
  }

  return <article className="content-page novel-reading-page">
    <header className="reading-hero"><div><small>原文保留在本机</small><h1>导入一部小说</h1><p>先核对章节，再决定何时让 AI 通读原文。</p></div><span className="reading-folio" aria-hidden="true">01</span></header>
    <ol className="reading-steps">{['选择文件', '解析文件', '核对章节', '确认导入', '智能通读'].map((label, i) => <li key={label} aria-current={step === i + 1 ? 'step' : undefined} data-done={step > i + 1}><span>{String(i + 1).padStart(2, '0')}</span>{label}</li>)}</ol>
    {error && <p className="reading-error" role="alert">{error}</p>}
    {progress ? <section className="reading-card"><p role="status">{progress.detail || '正在解析 ' + (file?.name || '文件')}</p>
      {progress.total > 0 ? <progress max={progress.total} value={progress.completed} /> : <progress />}
      <button className="secondary" onClick={() => running.current?.abort()}>取消解析</button></section>
      : !parsed ? <label className="reading-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
        event.preventDefault(); void parse(event.dataTransfer.files[0]);
      }}>
        <strong>选择文件或拖到这里</strong><span>TXT · Markdown · 文字版 PDF · DOCX · 无 DRM 的 EPUB</span>
        <input aria-label="选择小说文件" type="file" accept={NOVEL_IMPORT_ACCEPT} onChange={(event) => {
          void parse(event.currentTarget.files?.[0]); event.currentTarget.value = '';
        }} />
      </label>
      : <>
        <div className="reading-card reading-import-info"><div><strong>{file?.name}</strong><small>{fileSize(file?.size || 0)} · {parsed.format.toUpperCase()} · {parsed.chapters.length} 章 · {words.toLocaleString()} 字</small></div>
          <button className="secondary" disabled={saving} onClick={() => { setStep(1); setParsed(undefined); }}>重新选择</button></div>
        {parsed.warnings?.map((warning) => <p className="reading-note" key={warning}>{warning}</p>)}
        <section className="reading-card reading-import-editor"><div className="reading-field">
          <label>作品名称<input value={parsed.title} maxLength={150} onChange={(event) => setParsed({ ...parsed, title: event.target.value })} /></label>
          <label>选择章节<select value={selected} onChange={(event) => setSelected(Number(event.target.value))}>{parsed.chapters.map((item, i) => <option key={i} value={i}>{i + 1}. {item.title}</option>)}</select></label>
          <label>章节标题<input value={active?.title || ''} maxLength={160} onChange={(event) => updateChapter({ title: event.target.value })} /></label>
          <label>所属卷（可选）<input value={(active as StoredNovelChapter | undefined)?.volume || ''} maxLength={100} onChange={(event) => updateChapter({ volume: event.target.value })} /></label>
        </div><label>正文预览<textarea ref={textArea} value={active?.text || ''} onChange={(event) => updateChapter({ text: event.target.value })} /></label>
        <div className="reading-actions"><button className="secondary" onClick={split}>从光标处分章</button>
          <button className="secondary" disabled={!selected} onClick={combine}>并入上一章</button><span>{active?.source}</span></div></section>
        {step === 4 && <p className="reading-note">确认后会将原文分章保存在当前浏览器。只有启动通读后，才会把正文分批交给选定模型。</p>}
        <div className="reading-actions">{step === 3
          ? <button className="primary" onClick={() => setStep(4)}>准备导入</button>
          : <><button className="primary" disabled={saving} onClick={() => void confirmImport()}>{saving ? '正在保存…' : '确认导入'}</button>
            <button className="secondary" disabled={saving} onClick={() => setStep(3)}>返回核对</button></>}</div>
      </>}
  </article>;
}

function NovelReader({ connection, screen, initialProjectId, onNavigate, onOpenSettings, onContinue, registerStop }: Props) {
  const [projects, setProjects] = useState<StoredNovelProject[]>([]);
  const [chapters, setChapters] = useState<StoredNovelChapter[]>([]);
  const [notes, setNotes] = useState<ReadingNote[]>([]);
  const [job, setJob] = useState<NovelReadingJob>();
  const [archive, setArchive] = useState<Archive>(emptyArchive);
  const [mode, setMode] = useState<ReadingMode>('standard');
  const [selected, selectChapter] = useState(0);
  const [activeQuote, setActiveQuote] = useState<NovelEvidence>();
  const [view, setView] = useState<EvidenceCategory | 'book' | 'story'>('book');
  const [active, setActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const current = useRef<{ controller: AbortController; stop: 'paused' | 'cancelled' } | undefined>(undefined);
  const quoteTarget = useRef<HTMLElement>(null);
  const readableProjects = projects.filter((item) => !item.fromBookId || item.id === initialProjectId);
  const project = readableProjects.find((item) => item.id === initialProjectId) || readableProjects[0];
  const projectId = project?.id;
  const parts = useMemo(() => splitNovelParts(chapters), [chapters]);
  const volumes = useMemo(() => volumeGroups(chapters), [chapters]);
  const estimate = useMemo(() => estimatedReadingWork(parts, volumes.length, mode), [parts, volumes.length, mode]);
  const metadata = getTextModelMetadata(connection);
  const price = metadata?.price;
  const chapterParts = useMemo(() => parts.filter((part) => part.chapter === selected), [parts, selected]);
  const byChapter = useMemo(() => {
    const byIndex = new Map(parts.map((part) => [part.index, part.chapter]));
    const result = new Map<number, ReadingNote[]>();
    notes.forEach((note) => {
      const chapter = note.chapter ?? byIndex.get(note.index);
      if (chapter === undefined) return;
      const group = result.get(chapter) || [];
      group.push(note);
      result.set(chapter, group);
    });
    return result;
  }, [notes, parts]);
  const completedChapters = useMemo(() => {
    const done = new Set(notes.filter((note) => note.mode === (job?.mode || mode)).map((note) => note.index));
    const state = new Map<number, boolean>();
    for (const part of parts) state.set(part.chapter, state.get(part.chapter) !== false && done.has(part.index));
    return new Set([...state].filter((entry) => entry[1]).map(([chapter]) => chapter));
  }, [job?.mode, mode, notes, parts]);
  const evidence = useMemo(() => [...notes.flatMap((note) => note.evidence || []).flatMap((item) =>
    Object.hasOwn(archive.overrides, item.id) ? archive.overrides[item.id] ? [archive.overrides[item.id]!] : [] : [item]), ...archive.items], [notes, archive]);
  const excerpt = chapters[selected]?.text || '';
  const located = activeQuote?.chapter === selected && activeQuote.quote && activeQuote.offset !== undefined && excerpt.startsWith(activeQuote.quote, activeQuote.offset);

  useEffect(() => {
    let alive = true;
    const refresh = () => { void listNovelProjects().then((value) => { if (alive) setProjects(value); }).catch((cause) => { if (alive) { setLoading(false); setError(errorText(cause)); } }); };
    refresh();
    window.addEventListener(NOVEL_READING_EVENT, refresh);
    return () => { alive = false; window.removeEventListener(NOVEL_READING_EVENT, refresh); };
  }, []);
  useEffect(() => {
    if (!projectId) { setLoading(false); return; }
    let alive = true;
    setLoading(true);
    selectChapter(0); setActiveQuote(undefined); setError('');
    setChapters([]); setNotes([]); setJob(undefined); setArchive(emptyArchive(projectId));
    void Promise.all([loadNovelChapters(projectId), loadNovelNotes(projectId), loadNovelReadingJob(projectId), loadNovelArchive(projectId)])
      .then(([bookChapters, storedNotes, storedJob, localArchive]) => {
        if (!alive) return;
        setChapters(bookChapters); setNotes(storedNotes); setJob(storedJob); setArchive(localArchive);
        if (storedJob) setMode(storedJob.mode);
      }).catch((cause) => { if (alive) setError(errorText(cause)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; current.current?.controller.abort(); };
    // The same project object is refreshed whenever its job saves. Loading depends on its stable id.
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (located) quoteTarget.current?.scrollIntoView({ block: 'center' }); }, [activeQuote, located]);
  useEffect(() => {
    if (!registerStop || screen !== 'reader') return;
    registerStop((reason = 'paused') => {
      if (current.current) { current.current.stop = reason; current.current.controller.abort(); }
    });
    return () => registerStop(null);
  }, [registerStop, screen]);

  function stop(reason: 'paused' | 'cancelled') {
    if (!current.current) return;
    current.current.stop = reason;
    current.current.controller.abort();
  }

  async function start(targetChapter?: number) {
    if (!project || current.current || !parts.length) return;
    if (!connection.enabled) { onOpenSettings(); return; }
    const control = { controller: new AbortController(), stop: 'paused' as 'paused' | 'cancelled' };
    current.current = control;
    setActive(true);
    setError('');
    const { signal } = control.controller;
    const model = metadata?.model || connection.model || '已配置模型';
    async function execute() {
      const stored = await loadNovelReadingJob(project!.id);
      const chapterNotes = await loadNovelNotes(project!.id);
      const keepNotes = new Map<number, ReadingNote>(chapterNotes.filter((note) => note.mode === mode).map((note) => [note.index, note]));
      const rerun = new Set(stored?.mode === mode ? stored.pendingPartIds || [] : []);
      if (targetChapter !== undefined) for (const part of parts) if (part.chapter === targetChapter) rerun.add(part.index);
      let snapshot: NovelReadingJob = stored?.mode === mode ? { ...stored, status: 'running', error: undefined } : {
        id: project!.id, projectId: project!.id, title: project!.title, mode, status: 'running', phase: 'chapters', done: 0, total: estimate.batches,
        startedAt: Date.now(), updatedAt: Date.now(), volumes: [], model,
      };
      if (stored?.model && stored.model !== model && stored.mode === mode) snapshot.model = '多个模型';
      if (rerun.size) {
        const changed = parts.filter((part) => rerun.has(part.index)).map((part) => part.chapter);
        snapshot = { ...snapshot, phase: 'chapters', bookSummary: undefined, volumes: snapshot.volumes.filter((volume) =>
          !changed.some((chapter) => chapter >= volume.firstChapter && chapter <= volume.lastChapter)) };
      }
      async function checkpoint(update: Partial<NovelReadingJob>, note?: ReadingNote) {
        snapshot = { ...snapshot, ...update, updatedAt: Date.now() };
        await saveReadingCheckpoint(snapshot, note);
        setJob(snapshot);
        if (note) setNotes((old) => [...old.filter((entry) => entry.index !== note.index), note].sort((a, b) => a.index - b.index));
      }
      const done = () => keepNotes.size - [...rerun].filter((index) => keepNotes.has(index)).length + snapshot.volumes.length + (snapshot.bookSummary ? 1 : 0);
      await checkpoint({ total: estimate.batches, done: done(), pendingPartIds: [...rerun] });
      try {
        for (const part of parts) {
          if (keepNotes.has(part.index) && !rerun.has(part.index)) continue;
          signal.throwIfAborted();
          await checkpoint({ currentChapter: part.chapter, phase: 'chapters' });
          const sampled = readingSample(part, mode);
          const result = await fetchReadingAnalysis({ systemPrompt: chapterPrompt, connection, signal, source: sampled.text,
            vibe: '阅读强度：' + READING_MODES[mode].label + '。第 ' + (part.chapter + 1) + ' 章「' + part.title + '」中的一段。' +
              (mode === 'quick' ? '本段可能为抽样，仅整理看到的事实，减少条目。' : mode === 'deep' ? '另外检查叙事结构、对话、情感和战斗写法，以及本段不一致的线索。' : '整理本段全部可核对的信息。'),
          });
          const note = parseReadingNote(part, mode, result.text);
          keepNotes.set(note.index, note);
          rerun.delete(note.index);
          snapshot = addReadingUsage(snapshot, result.usage);
          await checkpoint({ done: done(), pendingPartIds: [...rerun] }, note);
        }
        await checkpoint({ phase: 'volumes', currentChapter: undefined });
        for (const volume of volumes) {
          if (snapshot.volumes.some((entry) => entry.firstChapter === volume.firstChapter && entry.lastChapter === volume.lastChapter)) continue;
          signal.throwIfAborted();
          const source = [...keepNotes.values()].filter((note) => note.chapter !== undefined && note.chapter >= volume.firstChapter && note.chapter <= volume.lastChapter)
            .map((note) => '第 ' + (note.chapter! + 1) + ' 章｜' + note.summary.slice(0, 300) + (note.hooks ? '；伏笔 ' + note.hooks.slice(0, 120) : '')).join('\n').slice(0, 26000);
          const result = await fetchReadingAnalysis({ systemPrompt: summaryPrompt, vibe: '汇总' + volume.title + '的剧情和设定。', source, connection, signal });
          snapshot = addReadingUsage(snapshot, result.usage);
          const summary = parseReadingSummary(result.text);
          snapshot.volumes = [...snapshot.volumes, { ...volume, summary }].sort((a, b) => a.firstChapter - b.firstChapter);
          await checkpoint({ done: done() });
        }
        if (!snapshot.bookSummary) {
          signal.throwIfAborted();
          await checkpoint({ phase: 'book' });
          const maxPerVolume = Math.max(100, Math.min(2000, Math.floor(24000 / Math.max(1, snapshot.volumes.length))));
          const source = snapshot.volumes.map((volume) => volume.title + '｜' + volume.summary.slice(0, maxPerVolume)).join('\n').slice(0, 28000);
          const result = await fetchReadingAnalysis({ systemPrompt: summaryPrompt, vibe: '汇总全书梗概、全局设定和悬而未决的线索。', source, connection, signal });
          snapshot = addReadingUsage(snapshot, result.usage);
          snapshot.bookSummary = parseReadingSummary(result.text);
        }
        await checkpoint({ status: 'completed', done: done() });
      } catch (cause) {
        if (signal.aborted) await checkpoint({ status: control.stop, done: done() });
        else {
          await checkpoint({ status: 'failed', error: errorText(cause), done: done() });
          throw cause;
        }
      }
    }
    try {
      if (navigator.locks) await navigator.locks.request('mojing-reading-' + project.id, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error('这本书正在另一个标签页通读。');
        await execute();
      });
      else await execute();
    } catch (cause) { if (!signal.aborted) setError(errorText(cause)); }
    finally { if (current.current === control) { current.current = undefined; setActive(false); } }
  }

  function openEvidence(item: NovelEvidence) {
    setActiveQuote(item);
    selectChapter(item.chapter);
  }
  async function updateArchive(next: Archive) {
    try { await saveNovelArchive(next); setArchive(next); }
    catch (cause) { setError(errorText(cause)); }
  }
  const allRows = evidence.filter((item) => view === item.category && (!query || (item.name + item.text + (item.quote || '')).includes(query)));
  const thisChapter = evidence.filter((item) => item.chapter === selected);
  const resume = job && job.mode === mode && job.status !== 'completed';
  const statsPrice = price && job?.model === (metadata?.model || connection.model || '已配置模型') ? price : undefined;
  if (!project) return <article className="content-page novel-reading-page"><header className="reading-hero"><div><h1>{screen === 'archive' ? '作品档案' : '通读工作台'}</h1><p>{loading ? '正在打开本机书库…' : '导入作品后，可以查看原文和整理档案。'}</p></div>
    <button className="primary" onClick={() => onNavigate('import')}>导入小说</button></header>{error && <p role="alert" className="reading-error">{error}</p>}</article>;

  return <article className="content-page novel-reading-page">
    <header className="reading-hero"><div><small>{screen === 'archive' ? '作品档案' : '通读工作台'}</small><h1>{project.title}</h1>
      <p>{project.chapterCount.toLocaleString()} 章{project.wordCount !== undefined ? ' · ' + project.wordCount.toLocaleString() + ' 字' : ''} · {project.format.toUpperCase()}</p></div>
      <div className="reading-actions"><button className="secondary" onClick={() => onNavigate(screen === 'archive' ? 'reader' : 'archive', project.id)}>{screen === 'archive' ? '打开原文' : '查看档案'}</button>
        <button className="primary" onClick={() => onContinue(project.id)}>用这部作品续写</button></div></header>
    <div className="reading-selector"><label>当前作品<select aria-label="切换导入作品" value={project.id} onChange={(event) => onNavigate(screen, event.target.value)}>{readableProjects.map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}</select></label>
      <button className="secondary" onClick={() => onNavigate('import')}>导入另一部</button></div>
    {error && <p className="reading-error" role="alert">{error}</p>}
    {screen === 'reader' && <section className="reading-card"><header className="reading-row"><div><h2>智能通读</h2><p>逐批交给模型，已完成的结果保存在当前浏览器。</p></div>{job && <span className="reading-pill">{job.status === 'running' && !active ? '可恢复' : LABELS[job.status]}</span>}</header>
      {!active && <details className="reading-options" open={!job}><summary>阅读模式及消耗估算</summary><div className="reading-modes">{(Object.keys(READING_MODES) as ReadingMode[]).map((key) =>
        <button type="button" className="secondary" key={key} aria-pressed={mode === key} onClick={() => setMode(key)}><strong>{READING_MODES[key].label}</strong><small>{READING_MODES[key].description}</small></button>)}</div>
        <p>预计 {estimate.batches.toLocaleString()} 批 · 输入约 {estimate.inputTokens.toLocaleString()} Token · 输出约 {estimate.outputTokens.toLocaleString()} Token
          {price ? ' · 费用约 ' + formatMoney(readingCost(estimate.inputTokens, estimate.outputTokens, price), price.currency) : ' · 暂无可确认价格，费用无法估算'}</p>
        {metadata?.contextTokens && <small>当前模型上下文约 {metadata.contextTokens.toLocaleString()} Token。此处 Token 为估算。</small>}</details>}
      {job && <div className="reading-job-info"><progress max={job.total || 1} value={job.done} aria-label="通读任务进度" /><span>{job.done} / {job.total} 批</span>
        <small>{completedChapters.size} / {chapters.length} 章 · {job.phase === 'book' ? '全书汇总' : job.phase === 'volumes' ? '分卷汇总' : job.currentChapter !== undefined ? '第 ' + (job.currentChapter + 1) + ' 章' : '逐段阅读'}
          {' · '}累计 {job.requestsWithUsage ? ((job.inputTokens || 0) + (job.outputTokens || 0)).toLocaleString() + ' Token（' + job.requestsWithUsage + '/' + job.requestsCompleted + ' 批已回传）' : 'Token 未回传'}
          {statsPrice && job.requestsWithUsage ? ' · 已回传 Token 计价约 ' + formatMoney(readingCost(job.inputTokens || 0, job.outputTokens || 0, statsPrice), statsPrice.currency) : ' · API 费用不可统计'}</small></div>}
      {job?.error && job.error !== error && <p className="reading-error" role="alert">{job.error}</p>}
      <div className="reading-actions">{active ? <><button className="secondary" onClick={() => stop('paused')}>暂停</button><button className="secondary" onClick={() => stop('cancelled')}>取消本次运行</button></>
        : <button className="primary" disabled={loading || !parts.length || (job?.status === 'completed' && job.mode === mode)}
          onClick={() => void start()}>{!connection.enabled ? '设置阅读模型' : resume ? job.status === 'failed' ? '重试失败批次' : '继续通读' : '开始通读'}</button>}</div>
    </section>}

    {screen === 'reader' ? <div className="reading-layout">
      <nav className="reading-directory" aria-label="小说目录"><h2>章节目录</h2>{chapters.map((chapter, i) =>
        <button key={i} className={i === selected ? 'active' : ''} title={chapter.title} onClick={() => { selectChapter(i); setActiveQuote(undefined); }}><span>{String(i + 1).padStart(2, '0')}</span><b>{chapter.title}</b><small>{completedChapters.has(i) ? '已整理' : byChapter.has(i) ? '部分完成' : ''}</small></button>)}</nav>
      <section className="reading-manuscript"><small>{chapters[selected]?.source || (chapters.length ? '第 ' + (selected + 1) + ' 章' : '')}</small><h2>{chapters[selected]?.title || '正在读取章节'}</h2>
        <div className="reading-body">{located && activeQuote?.quote && activeQuote.offset !== undefined
          ? <>{excerpt.slice(0, activeQuote.offset)}<mark ref={quoteTarget}>{activeQuote.quote}</mark>{excerpt.slice(activeQuote.offset + activeQuote.quote.length)}</> : excerpt}</div></section>
      <aside className="reading-insights"><div className="reading-row"><h2>章节分析</h2>{chapterParts.length > 0 && byChapter.has(selected) && <button className="secondary" disabled={active} onClick={() => void start(selected)}>重读本章</button>}</div>
        {(byChapter.get(selected) || []).map((note) => <p key={note.index}>{note.summary}</p>)}
        {!byChapter.has(selected) && <p>通读完成这章后，这里会显示剧情摘要和出处。</p>}
        {!!thisChapter.length && <EvidenceList items={thisChapter} onOpen={openEvidence} />}</aside>
    </div> : <section className="reading-card reading-archive">
      <nav aria-label="档案分类" className="reading-archive-tabs">{([['book', '全书梗概'], ['story', '分卷与剧情'], ...categories] as typeof categories | [typeof view, string][]).map(([id, label]) =>
        <button key={id} className="secondary" type="button" aria-pressed={view === id} onClick={() => { setView(id); setQuery(''); }}>{label}</button>)}</nav>
      {view === 'book' ? <div className="reading-summary"><h2>全书梗概</h2><SummaryEditor value={archive.summaries?.book ?? job?.bookSummary ?? ''} authored={archive.summaries?.book !== undefined} placeholder="完成通读后，将在这里汇总全书剧情与设定。"
        onSave={(book) => updateArchive({ ...archive, summaries: { ...archive.summaries, book } })} /></div>
        : view === 'story' ? <div className="reading-summary"><h2>分卷与分章</h2>{volumes.map((volume) => <details key={volume.firstChapter}>
          <summary>{volume.title} · 第 {volume.firstChapter + 1}–{volume.lastChapter + 1} 章</summary>
          <SummaryEditor value={archive.summaries?.volumes?.[volume.firstChapter] ?? job?.volumes.find((entry) => entry.firstChapter === volume.firstChapter)?.summary ?? ''} authored={archive.summaries?.volumes?.[volume.firstChapter] !== undefined} placeholder="分卷尚未汇总。"
            onSave={(summary) => updateArchive({ ...archive, summaries: { ...archive.summaries, volumes: { ...archive.summaries?.volumes, [volume.firstChapter]: summary } } })} />
          {chapters.slice(volume.firstChapter, volume.lastChapter + 1).map((chapter, index) => {
            const chapterNo = volume.firstChapter + index;
            return <div key={index}><h3>{chapter.title}</h3><SummaryEditor value={archive.summaries?.chapters?.[chapterNo] ?? byChapter.get(chapterNo)?.map((note) => note.summary).join('\n') ?? ''}
              authored={archive.summaries?.chapters?.[chapterNo] !== undefined} placeholder="尚未整理"
              onSave={(summary) => updateArchive({ ...archive, summaries: { ...archive.summaries, chapters: { ...archive.summaries?.chapters, [chapterNo]: summary } } })} /></div>;
          })}</details>)}</div>
        : <><div className="reading-selector"><label>搜索{EVIDENCE_CATEGORIES[view]}<input aria-label="搜索档案" value={query} onChange={(event) => setQuery(event.target.value)} /></label></div>
          {view === 'relation' && <RelationMap records={allRows} onSelect={openEvidence} />}
          <EditableEvidence items={allRows} category={view} numberOfChapters={chapters.length}
            onSave={(item) => void updateArchive(item.id.startsWith('author-') ? { ...archive, items: [...archive.items.filter((previous) => previous.id !== item.id), item] }
              : { ...archive, overrides: { ...archive.overrides, [item.id]: item } })}
            onDelete={(item) => void updateArchive(item.id.startsWith('author-') ? { ...archive, items: archive.items.filter((previous) => previous.id !== item.id) }
              : { ...archive, overrides: { ...archive.overrides, [item.id]: null } })}
            onOpen={openEvidence} />
          {activeQuote && <article className="reading-source"><h3>第 {activeQuote.chapter + 1} 章 · {chapters[selected]?.title}</h3>
            <blockquote>{located && activeQuote.quote ? activeQuote.quote : excerpt.slice(0, 2000) || '没有可定位的原文章节。'}</blockquote></article>}</>}
    </section>}
    <footer className="reading-footer"><button className="secondary" disabled={active} onClick={async () => {
      if (!window.confirm('删除这份本机原文、通读结果与续写记录？')) return;
      try { await deleteNovelProject(project.id); onNavigate('import'); } catch (cause) { setError(errorText(cause)); }
    }}>删除本机作品资料</button></footer>
  </article>;
}

function SummaryEditor({ value, authored, placeholder, onSave }: { value: string; authored: boolean; placeholder: string; onSave: (text: string) => Promise<void> }) {
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  if (draft === undefined) return <><p>{value || placeholder}</p>{authored && <small>作者整理</small>}
    <button type="button" className="reading-link" onClick={() => setDraft(value)}>修改摘要</button></>;
  return <form className="reading-summary-edit" onSubmit={async (event) => {
    event.preventDefault(); setSaving(true);
    try { await onSave(draft.trim()); setDraft(undefined); } finally { setSaving(false); }
  }}>
    <label>编辑摘要<textarea maxLength={5000} value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
    <div className="reading-actions"><button className="primary" disabled={saving} type="submit">保存摘要</button>
      <button className="secondary" disabled={saving} type="button" onClick={() => setDraft(undefined)}>取消</button></div></form>;
}

function EvidenceList({ items, onOpen }: { items: NovelEvidence[]; onOpen: (item: NovelEvidence) => void }) {
  return <ul className="reading-evidence">{items.map((item) => <li key={item.id}><div><strong>{item.name}</strong><small>{EVIDENCE_CATEGORIES[item.category]} · {provenance[item.basis]}</small></div>
    <p>{item.text}</p>{item.quote && <button className="reading-link" onClick={() => onOpen(item)}>定位原文</button>}</li>)}</ul>;
}

function EditableEvidence({ category, items, numberOfChapters, onSave, onDelete, onOpen }: {
  category: EvidenceCategory; items: NovelEvidence[]; numberOfChapters: number;
  onSave: (record: NovelEvidence) => void; onDelete: (record: NovelEvidence) => void; onOpen: (record: NovelEvidence) => void;
}) {
  const [form, setForm] = useState<NovelEvidence>();
  useEffect(() => { setForm(undefined); }, [category]);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form?.name.trim() || !form.text.trim()) return;
    onSave({ ...form, name: form.name.trim(), text: form.text.trim() });
    setForm(undefined);
  }
  return <div className="reading-records"><button className="secondary" onClick={() => setForm({ id: 'author-' + crypto.randomUUID(), category,
    chapter: 0, name: '', text: '', basis: 'author', ...(category === 'hook' ? { status: 'open' } : {}) })}>新增条目</button>
    {form && <form className="reading-card reading-record-form" onSubmit={submit}>
      <label>名称<input value={form.name} maxLength={90} required onChange={(event) => setForm({ ...form, name: event.target.value, basis: 'author' })} /></label>
      <label>内容<textarea value={form.text} maxLength={1300} required onChange={(event) => setForm({ ...form, text: event.target.value, basis: 'author' })} /></label>
      <label>章节<input value={form.chapter + 1} min={1} max={Math.max(1, numberOfChapters)} type="number" onChange={(event) => setForm({ ...form, chapter: Math.max(0, Math.min(numberOfChapters - 1, Number(event.target.value) - 1)), quote: undefined, offset: undefined, basis: 'author' })} /></label>
      {form.category === 'hook' && <label>伏笔状态<select value={form.status || 'open'} onChange={(event) => setForm({ ...form, status: event.target.value as NovelEvidence['status'] })}><option value="open">已埋设</option><option value="pending">待回收</option><option value="resolved">已回收</option></select></label>}
      <div className="reading-actions"><button type="submit" className="primary">保存条目</button><button type="button" className="secondary" onClick={() => setForm(undefined)}>取消</button></div>
    </form>}
    {!items.length && <p>这一类还没有档案。</p>}
    <ul className="reading-evidence">{items.map((item) => <li key={item.id}><div><strong>{item.name}</strong>
      <small>{provenance[item.basis]} · 第 {item.chapter + 1} 章
        {item.status ? ' · ' + ({ open: '已埋设', pending: '待回收', resolved: '已回收' })[item.status] : ''}</small></div><p>{item.text}</p>
      {item.quote && <blockquote>{item.quote}</blockquote>}
      <div className="reading-actions"><button className="reading-link" onClick={() => onOpen(item)}>查看出处</button>
        <button className="reading-link" onClick={() => setForm(item)}>编辑</button>
        <button className="reading-link" onClick={() => { if (window.confirm('删除这条作品档案？')) onDelete(item); }}>删除</button></div></li>)}</ul>
  </div>;
}

function RelationMap({ records, onSelect }: { records: NovelEvidence[]; onSelect: (record: NovelEvidence) => void }) {
  const edges = records.map((entry) => ({ entry, nodes: entry.name.split(/\s*(?:—+|–|↔|→|与|和|—)\s*/).filter(Boolean).slice(0, 2) })).filter((entry) => entry.nodes.length === 2).slice(0, 24);
  const nodes = [...new Set(edges.flatMap(({ nodes: ended }) => ended))];
  const [selected, setSelected] = useState('');
  const [zoom, setZoom] = useState(1);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; x0: number; y0: number } | undefined>(undefined);
  if (!nodes.length) return null;
  const coords = new Map(nodes.map((name, index) => {
    const angle = index * Math.PI * 2 / nodes.length - Math.PI / 2;
    return [name, { x: 255 + Math.cos(angle) * 175, y: 145 + Math.sin(angle) * 92 }] as const;
  }));
  function start(event: PointerEvent<SVGSVGElement>) {
    if (event.target !== event.currentTarget) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: origin.x, y: origin.y, x0: event.clientX, y0: event.clientY };
  }
  return <section className="reading-relations" aria-label="人际关系图">
    <div className="reading-actions"><button type="button" className="secondary" onClick={() => setZoom((scale) => Math.min(2, scale + .2))}>放大</button>
      <button type="button" className="secondary" onClick={() => setZoom((scale) => Math.max(.5, scale - .2))}>缩小</button>
      <button type="button" className="secondary" onClick={() => { setOrigin({ x: 0, y: 0 }); setZoom(1); setSelected(''); }}>复位</button></div>
    <svg viewBox="0 0 510 295" onPointerDown={start} onPointerUp={() => { drag.current = undefined; }} onLostPointerCapture={() => { drag.current = undefined; }}
      onPointerMove={(event) => { if (drag.current) setOrigin({ x: drag.current.x + event.clientX - drag.current.x0, y: drag.current.y + event.clientY - drag.current.y0 }); }}>
      <g transform={'translate(' + origin.x + ' ' + origin.y + ') translate(255 145) scale(' + zoom + ') translate(-255 -145)'}>
        {edges.map(({ entry, nodes: endpoints }) => <line key={entry.id} x1={coords.get(endpoints[0])!.x} y1={coords.get(endpoints[0])!.y}
          x2={coords.get(endpoints[1])!.x} y2={coords.get(endpoints[1])!.y} className={endpoints.includes(selected) ? 'selected' : ''} />)}
        {nodes.map((name) => <g key={name} role="button" tabIndex={0} aria-label={name} transform={'translate(' + coords.get(name)!.x + ' ' + coords.get(name)!.y + ')'}
          className={name === selected ? 'selected' : ''} onClick={() => setSelected(name)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(name); } }}>
          <circle r="16" /><text y="4" textAnchor="middle">{Array.from(name)[0]}</text><text y="34" textAnchor="middle">{name.slice(0, 10)}</text></g>)}
      </g></svg>
    {selected && <ul className="reading-evidence">{edges.filter(({ nodes: endpoints }) => endpoints.includes(selected)).map(({ entry }) => <li key={entry.id}>
      <strong>{entry.name}</strong><p>{entry.text}</p><button className="reading-link" onClick={() => onSelect(entry)}>查看出处</button></li>)}</ul>}
  </section>;
}
