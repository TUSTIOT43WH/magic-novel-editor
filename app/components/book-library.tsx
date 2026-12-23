'use client';

/* eslint-disable @next/next/no-img-element -- 封面已压缩为浏览器内嵌 JPEG，直接展示同一份持久化图片。 */

import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { COVER_SIZES, prepareBookCover, requestBookCover, type ImageConnection } from '../lib/book-covers';
import { StudioIcon } from './studio-chrome';
import type { CoverJobState } from './studio-tasks';
import { readStoryImage } from '../lib/story-images';
import './book-covers.css';

type LibraryBook = { id: string; data: { book: { title: string; genre: string; cover?: string; archived?: boolean; updatedAt?: number; lastOpenedAt?: number }; chapters: { words: number }[] } };
export type ReadingShelfBook = { id: string; title: string; chapterCount: number; wordCount?: number; progress?: number; updatedAt: number; running?: boolean };
type Props = {
  books: LibraryBook[];
  activeBookId: string;
  connection: ImageConnection;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string) => void;
  onArchive: (id: string) => void;
  onCover: (id: string, cover: string) => void;
  onSettings: () => void;
  home?: boolean;
  readingBooks?: ReadingShelfBook[];
  onRead?: (id: string) => void;
  onImport?: () => void;
  onContinue?: () => void;
  coverReopen?: { bookId: string; nonce: number };
  onCoverReopenHandled?: () => void;
  onCoverTask?: (job: CoverJobState) => void;
};

export function BooksHome({ books, activeBookId, connection, onOpen, onCreate, onDelete, onRename, onArchive, onCover, onSettings, home, readingBooks = [], onRead, onImport, onContinue, coverReopen, onCoverReopenHandled, onCoverTask }: Props) {
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; ox: number; oy: number } | null>(null);
  const [coverId, setCoverId] = useState<string | null>(null);
  useEffect(() => { if (coverReopen) { setCoverId(coverReopen.bookId); onCoverReopenHandled?.(); } }, [coverReopen, onCoverReopenHandled]);
  const [reveal, setReveal] = useState<{ id: string; previousCover?: string } | null>(null);
  const coverFile = useRef<HTMLInputElement>(null);
  const uploadBook = useRef<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<{busy: boolean; error: string}>({ busy: false, error: '' });
  const [filter, setFilter] = useState<'all' | 'recent' | 'writing' | 'reading' | 'archive'>('all');
  const current = books.find((item) => item.id === activeBookId && !item.data.book.archived) ?? books.find((item) => !item.data.book.archived);
  const menuBook = books.find((item) => item.id === menu?.id);
  const visibleBooks = books.filter((item) => filter === 'archive' ? item.data.book.archived : filter !== 'reading' && filter !== 'recent' && !item.data.book.archived);
  if (filter === 'writing') visibleBooks.sort((a, b) => (b.data.book.lastOpenedAt ?? b.data.book.updatedAt ?? 0) - (a.data.book.lastOpenedAt ?? a.data.book.updatedAt ?? 0));
  const visibleReading = filter === 'archive' || filter === 'writing' ? [] : readingBooks.filter((item) => filter !== 'reading' || item.running);
  if (filter === 'recent') visibleReading.sort((a, b) => b.updatedAt - a.updatedAt);
  useEffect(() => {
    if (!reveal) return;
    const timer = setTimeout(() => setReveal(null), 950);
    return () => clearTimeout(timer);
  }, [reveal]);
  const menuRef = useRef<HTMLDivElement>(null);
  const target = books.find((book) => book.id === coverId);
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    const close = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      setMenu(null);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' || event.key === 'Tab') setMenu(null); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('wheel', close, { passive: true });
    window.addEventListener('touchmove', close, { passive: true });
    window.addEventListener('resize', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('wheel', close);
      window.removeEventListener('touchmove', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', key);
    };
  }, [menu]);
  function openMenu(id: string, x: number, y: number) {
    const left = Math.max(8, Math.min(x, window.innerWidth - 218));
    const top = Math.max(8, Math.min(y, window.innerHeight - 245));
    setMenu({ id, x: left, y: top, ox: x - left, oy: y - top });
  }
  function heroParallax(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty('--hx', ((event.clientX - bounds.left) / bounds.width - 0.5).toFixed(3));
    event.currentTarget.style.setProperty('--hy', ((event.clientY - bounds.top) / bounds.height - 0.5).toFixed(3));
  }
  function heroReset(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.style.setProperty('--hx', '0');
    event.currentTarget.style.setProperty('--hy', '0');
  }
  async function importCover(file?: File) {
    const id = uploadBook.current;
    uploadBook.current = null;
    if (!file || !id) return;
    setUploadStatus({ busy: true, error:'' });
    try {
      const source = await readStoryImage(file);
      const cover = await prepareBookCover(source.dataUrl);
      const previousCover = books.find((book) => book.id === id)?.data.book.cover;
      setReveal({ id, previousCover });
      onCover(id, cover);
      setUploadStatus({ busy: false, error:'' });
    } catch (error) {
      setUploadStatus({ busy: false, error: error instanceof Error ? error.message : '读取图片失败。' });
    }
  }
  return <div className="content-page books-home library-editorial"><div className="library-editorial-inner">
    <input ref={coverFile} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => { void importCover(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
    {home ? <>
      <div className="library-hero" onPointerMove={heroParallax} onPointerLeave={heroReset}>
        <div className="hero-copy"><h1>故事从这里开始</h1><p>写下新的世界，或回到还没讲完的故事。</p>
          <div className="library-actions">
            <button className="primary" onClick={onCreate}><StudioIcon name="plus" />创建原创作品</button>
            {onImport && <button className="secondary" onClick={onImport}><StudioIcon name="import" />导入小说</button>}
            {onContinue && <button className="secondary" onClick={onContinue}><StudioIcon name="fork" />续写或改写结局</button>}
          </div>
        </div>
        <div className="hero-side"><HeroArt /></div>
      </div>
      {current && <section className="library-continue"><div><h2>继续创作</h2><p>《{current.data.book.title}》 · {current.data.chapters.length} 章</p></div>
        <button className="secondary" onClick={() => onOpen(current.id)}>打开写作台<StudioIcon name="arrow" /></button></section>}
    </> : <div className="library-collection-head"><h1 className="library-editorial-title">我的书架</h1><div className="library-actions">
      <button className="primary" onClick={onCreate}><StudioIcon name="plus" />创建新书</button>
      {onImport && <button className="secondary" onClick={onImport}><StudioIcon name="import" />导入小说</button>}
    </div></div>}
    <div className="library-collection-head"><h2>作品集</h2><nav className="library-filters" aria-label="书架分类">
      {([['all','全部作品'],['recent','最近阅读'],['writing','继续创作'],['reading','正在分析'],['archive','归档']] as const).map(([value,label]) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
    </nav></div>
    {!(visibleBooks.length || visibleReading.length) && <p className="library-empty">{filter === 'reading' ? '目前没有正在通读的作品。' : filter === 'archive' ? '目前没有归档作品。' : '这里暂时没有作品。'}</p>}
    {uploadStatus.busy && <p role="status">正在准备封面图片…</p>}
    {uploadStatus.error && <p className="library-empty" role="alert">{uploadStatus.error}</p>}
    <div className="book-grid">{visibleBooks.map((item) => {
      const cover = item.data.book.cover;
      const currentReveal = reveal?.id === item.id ? reveal : null;
      return <article className={item.id === activeBookId ? 'active' : ''} key={item.id} onContextMenu={(event) => { event.preventDefault(); openMenu(item.id, event.clientX, event.clientY); }}>
        <button className={`book-cover${cover ? ' has-generated-cover' : ''}`} aria-label={`打开作品《${item.data.book.title}》`} onClick={() => onOpen(item.id)}>
          {currentReveal?.previousCover && <img className="book-cover-previous" src={currentReveal.previousCover} alt="" />}
          {cover && <img className={`book-cover-image${currentReveal ? ' cover-reveal' : ''}`} src={cover} alt="" />}
          <i className="book-cover-spine" aria-hidden="true" />
          <span>{item.data.book.genre}</span><b>{item.data.book.title}</b><small>{item.data.chapters.length} 章 · {item.data.chapters.reduce((sum, chapter) => sum + chapter.words, 0).toLocaleString()} 字</small>
        </button>
        {currentReveal && <span className="cover-stars" aria-hidden="true"><i /><i /><i /></span>}
        <footer><button onClick={() => onOpen(item.id)}>{item.id === activeBookId ? '继续写作' : '打开作品'}</button><button aria-label={`《${item.data.book.title}》封面选项`} aria-haspopup="menu" onClick={(event) => { const bounds = event.currentTarget.getBoundingClientRect(); openMenu(item.id, bounds.left, bounds.bottom); }}>···</button></footer>
        {item.data.book.updatedAt && <small className="library-edited">编辑于 {new Date(item.data.book.updatedAt).toLocaleDateString('zh-CN')}</small>}
      </article>;
    })}{visibleReading.map((item) => <article key={item.id}><button className="book-cover" onClick={() => onRead?.(item.id)} aria-label={'阅读《' + item.title + '》'}>
      <span>导入原文</span><b>{item.title}</b><small>{item.chapterCount} 章{typeof item.wordCount === 'number' ? ' · ' + item.wordCount.toLocaleString() + ' 字' : ''}</small>
    </button><footer><button onClick={() => onRead?.(item.id)}>打开阅读器</button>{typeof item.progress === 'number' && <small>{Math.round(item.progress * 100)}%</small>}</footer>
    <small className="library-edited">更新于 {new Date(item.updatedAt).toLocaleDateString('zh-CN')}</small></article>)}</div>
    {menu && createPortal(<div ref={menuRef} className="book-cover-menu" role="menu" aria-label="作品封面操作" style={{ left: menu.x, top: menu.y, transformOrigin: `${menu.ox}px ${menu.oy}px` }}>
      <button role="menuitem" onClick={() => { setCoverId(menu.id); setMenu(null); }}>生成小说封面</button>
      <button role="menuitem" disabled={uploadStatus.busy} onClick={() => { uploadBook.current = menu.id; coverFile.current?.click(); setMenu(null); }}>上传封面图片</button>
      {menuBook?.data.book.cover && <button role="menuitem" onClick={() => { onCover(menu.id, ''); setMenu(null); }}>移除当前封面</button>}
      <button role="menuitem" onClick={() => { onRename(menu.id); setMenu(null); }}>重命名作品</button>
      <button role="menuitem" onClick={() => { onArchive(menu.id); setMenu(null); }}>{menuBook?.data.book.archived ? '恢复到书架' : '归档作品'}</button>
      <button role="menuitem" onClick={() => { onDelete(menu.id); setMenu(null); }}>删除作品</button>
    </div>, document.body)}
    {target && <CoverDialog key={target.id} book={target} connection={connection} onCoverTask={onCoverTask} onClose={() => setCoverId(null)} onApply={(image) => {
      setReveal({ id: target.id, previousCover: target.data.book.cover });
      onCover(target.id, image);
      setCoverId(null);
    }} onSettings={onSettings} />}
  </div></div>;
}

// 头图原创插画：摊开的书、飞出的稿纸与星光；分层供视差位移。
function HeroArt() {
  return <svg className="hero-art" viewBox="0 0 260 170" aria-hidden="true" focusable="false">
    <g className="hero-glow">
      <circle cx="192" cy="62" r="46" fill="#8fade0" opacity=".16" />
      <circle cx="66" cy="112" r="34" fill="#a89ee2" opacity=".14" />
      <circle cx="140" cy="34" r="18" fill="#8f83d3" opacity=".10" />
      <circle cx="30" cy="40" r="2.4" fill="#b9c6ea" />
      <circle cx="238" cy="120" r="2" fill="#c9d8ef" />
      <circle cx="112" cy="66" r="1.8" fill="#a89ee2" />
    </g>
    <g className="hero-book">
      <path d="M46 150 C74 144 104 148 130 162 C156 148 186 144 214 150 L214 157 C186 151 156 155 130 169 C104 155 74 151 46 157 Z" fill="#5b84c4" opacity=".32" />
      <path d="M130 128 C104 112 74 108 48 114 L48 148 C74 142 104 146 130 160 Z" fill="#ffffff" stroke="#b9c6ea" strokeWidth="2" />
      <path d="M130 128 C156 112 186 108 212 114 L212 148 C186 142 156 146 130 160 Z" fill="#ffffff" stroke="#b9c6ea" strokeWidth="2" />
      <path d="M130 128 L130 160" stroke="#8fade0" strokeWidth="2" />
      <path d="M60 122 C82 118 104 120 120 130 M60 132 C82 128 104 130 120 140 M140 130 C156 120 178 118 200 122 M140 140 C156 130 178 128 200 132" fill="none" stroke="#c9d8ef" strokeWidth="1.5" strokeLinecap="round" />
    </g>
    <g className="hero-pages">
      <path className="hero-paper-trail" d="M96 98 C110 106 120 114 128 124 M160 70 C150 84 140 100 132 116" fill="none" stroke="#a89ee2" strokeWidth="1.4" strokeDasharray="3 5" opacity=".75" />
      <g className="hero-paper hero-paper-left" transform="rotate(-14 90 70)">
        <rect x="70" y="44" width="40" height="52" rx="4" fill="#ffffff" stroke="#c9d8ef" strokeWidth="1.5" />
        <path d="M78 56 h24 M78 66 h24 M78 76 h16" stroke="#c9d8ef" strokeWidth="1.5" strokeLinecap="round" />
      </g>
      <g className="hero-paper hero-paper-center" transform="rotate(10 160 45)">
        <rect x="142" y="22" width="36" height="46" rx="4" fill="#ffffff" stroke="#c9d8ef" strokeWidth="1.5" />
        <path d="M149 33 h22 M149 43 h22 M149 53 h14" stroke="#c9d8ef" strokeWidth="1.5" strokeLinecap="round" />
      </g>
      <g className="hero-paper hero-paper-right" transform="rotate(-6 205 94)">
        <rect x="190" y="74" width="30" height="40" rx="4" fill="#ffffff" stroke="#c9d8ef" strokeWidth="1.5" />
        <path d="M196 84 h18 M196 93 h18 M196 102 h12" stroke="#c9d8ef" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    </g>
    <g className="hero-stars">
      <g transform="translate(52 32)"><path className="twinkle" d="M0 -7 L1.8 -1.8 L7 0 L1.8 1.8 L0 7 L-1.8 1.8 L-7 0 L-1.8 -1.8 Z" fill="#8f83d3" /></g>
      <g transform="translate(234 44) scale(.8)"><path className="twinkle" d="M0 -7 L1.8 -1.8 L7 0 L1.8 1.8 L0 7 L-1.8 1.8 L-7 0 L-1.8 -1.8 Z" fill="#5b84c4" /></g>
      <g transform="translate(120 14) scale(.6)"><path className="twinkle" d="M0 -7 L1.8 -1.8 L7 0 L1.8 1.8 L0 7 L-1.8 1.8 L-7 0 L-1.8 -1.8 Z" fill="#a89ee2" /></g>
    </g>
  </svg>;
}

function CoverDialog({ book, connection, onClose, onApply, onSettings, onCoverTask }: {
  book: LibraryBook; connection: ImageConnection; onClose: () => void; onApply: (cover: string) => void; onSettings: () => void; onCoverTask?: (job: CoverJobState) => void;
}) {
  const jobRef = useRef<CoverJobState | null>(null);
  const reportRef = useRef(onCoverTask);
  reportRef.current = onCoverTask;
  function finishCoverTask(status: 'cancelled' | 'completed' | 'failed', error?: string) {
    if (!jobRef.current) return;
    reportRef.current?.({ ...jobRef.current, status, error, updatedAt: Date.now() });
    jobRef.current = null;
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const descriptionInput = useRef<HTMLTextAreaElement>(null);
  const flight = useRef<AbortController | null>(null);
  const [description, setDescription] = useState('');
  const [size, setSize] = useState<string>('auto');
  const [preview, setPreview] = useState<{ image: string; revision: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    descriptionInput.current?.focus();
    return () => { flight.current?.abort(); finishCoverTask('cancelled'); element?.close(); };
  }, []);
  function stop() {
    flight.current?.abort();
    finishCoverTask('cancelled');
    flight.current = null;
    setBusy(false);
  }
  async function generate() {
    if (flight.current || !connection.enabled || !description.trim()) return;
    const operation = new AbortController();
    const job: CoverJobState = { id: crypto.randomUUID(), bookId: book.id, title: book.data.book.title, status: 'running', updatedAt: Date.now() };
    jobRef.current = job;
    onCoverTask?.(job);
    flight.current = operation;
    setBusy(true);
    setError('');
    // 只加入作品名称、类型和本次描述，不自动附带整部小说或聊天记录。
    const prompt = `为小说《${book.data.book.title.slice(0, 200)}》设计封面插画。作品类型：${book.data.book.genre.slice(0, 100)}。\n作者的封面描述：\n${description.trim()}\n\n采用适合竖版小说封面的构图，不添加水印、书名或其他文字。`;
    try {
      const image = await requestBookCover(connection,prompt,size,operation.signal);
      if (flight.current === operation) { setPreview((current) => ({ image, revision: (current?.revision ?? 0) + 1 })); finishCoverTask('completed'); }
    } catch (failure) {
      if (!operation.signal.aborted && flight.current === operation) {
        const message = failure instanceof Error ? failure.message : '封面生成失败，请重试';
        setError(message);
        finishCoverTask('failed', message);
      }
    } finally {
      if (flight.current === operation) { flight.current = null; setBusy(false); }
    }
  }
  const previewImage = preview?.image || book.data.book.cover;
  return createPortal(<dialog ref={dialog} className="cover-dialog" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header><div><span>AI COVER STUDIO</span><h2 id={titleId}>为《{book.data.book.title}》生成封面</h2><p>描述想要的画面，预览满意后再应用到作品卡片。</p></div><button className="cover-close" aria-label="关闭封面窗口" onClick={onClose}>×</button></header>
    <div className="cover-dialog-body"><div className="cover-form">
      <label htmlFor={titleId + '-prompt'}>封面描述 <small>必填</small></label>
      <textarea ref={descriptionInput} id={titleId + '-prompt'} value={description} maxLength={5000} disabled={busy} onChange={(event) => setDescription(event.target.value)} placeholder="例如：雨夜中的古城，一位背剑少年站在石桥上，远处灯火朦胧；水墨风格，冷蓝与暖金配色，画面带悬念。" />
      <small className="cover-hint">可描述人物、场景、色调和画风。书名由卡片叠加展示。</small>
      <label htmlFor={titleId + '-size'}>生成尺寸</label>
      <select id={titleId + '-size'} value={size} disabled={busy} onChange={(event) => setSize(event.target.value)}>{COVER_SIZES.filter(value=>!(/^gpt-image-1/.test(connection.model)&&value==='1024x1792')&&(!/^doubao-seedream-4-5/.test(connection.model)||value==='auto')).map((value) => <option key={value} value={value}>{value === 'auto' ? '自动选择封面尺寸' : value}</option>)}</select>
      <p className="cover-hint">{connection.enabled && <strong>当前模型 · {connection.model}　</strong>}生成时发送书名、类型和上述描述。保存时会裁成竖版并压缩为封面尺寸。</p>
      {!connection.enabled && <div className="cover-config-note"><p>请先在作品设置中启用图片生成模型。</p><button className="secondary" onClick={() => { onClose(); onSettings(); }}>去配置图片模型</button></div>}
      {error && <p role="alert" className="cover-error">{error}</p>}
      {busy && <p role="status" className="cover-notice">正在生成封面，通常需要一些时间…</p>}
    </div><div className="cover-preview" aria-label="封面预览">
      {previewImage ? <img key={preview?.revision ?? 0} className={preview ? 'cover-preview-new' : undefined} src={previewImage} alt="小说封面预览" /> : <div className="cover-placeholder"><span>✦</span><b>让故事有一张封面</b><p>生成结果会显示在这里</p></div>}
      {busy && <div className="cover-shimmer-over" aria-hidden="true" />}
      {busy && <span className="cover-busy-tag" role="status">生成中…</span>}
      {previewImage && <b className="cover-preview-title">{book.data.book.title}</b>}
    </div></div>
    <footer><button className="secondary" onClick={onClose}>取消</button>{busy ? <button className="secondary" onClick={stop}>停止生成</button> : <button className="secondary" disabled={!connection.enabled || !description.trim()} onClick={generate}>{preview ? '重新生成' : '开始生成'}</button>}<button className="primary" disabled={busy || !preview} onClick={() => { if (preview) onApply(preview.image); }}>使用此封面</button></footer>
  </dialog>, document.body);
}
