'use client';

import { useEffect, useState } from 'react';
import { StudioIcon } from './studio-chrome';

export type StudioJob = { id: string; title: string; kind: 'reading' | 'draft' | 'cover'; status: string; done?: number; total?: number; chapter?: number;
  updatedAt: number; inputTokens?: number; outputTokens?: number; error?: string; live?: boolean; open: () => void; stop?: () => void; cancel?: () => void };

const KIND = { reading: '智能通读', draft: '连续创作', cover: '封面生成' };
const STATUS: Record<string, string> = { running: '运行中', planned: '待确认', paused: '已暂停', cancelled: '已取消', failed: '失败', error: '失败', completed: '已完成', complete: '已完成' };
export function StudioTasks({ jobs }: { jobs: StudioJob[] }) {
  const [filter, setFilter] = useState<'all' | 'working' | 'history'>('all');
  const ordered = jobs.slice().sort((a,b) => b.updatedAt - a.updatedAt);
  const history = (job: StudioJob) => ['completed','complete','cancelled'].includes(job.status);
  const visible = ordered.filter((item) => filter === 'all' || (filter === 'history' ? history(item) : !history(item)));
  return <div className="content-page studio-tasks">
    <header><h1>任务中心</h1><p>查看通读、创作与封面生成进度。</p></header>
    <nav className="library-filters" aria-label="任务筛选">
      {([['all','全部'],['working','待处理'],['history','历史']] as const).map(([value,label]) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
    </nav>
    {visible.length === 0 ? <p className="library-empty">这里还没有符合条件的任务。</p> : <section className="studio-task-list" aria-label="任务列表">
      {visible.map((job) => <article key={job.kind + ':' + job.id}>
        <div className="studio-task-icon"><StudioIcon name={job.kind === 'reading' ? 'book' : job.kind === 'draft' ? 'edit' : 'plus'} /></div>
        <div className="studio-task-body">
          <div><h2>{job.title}</h2><span className="studio-task-status" data-error={job.status === 'error' || job.status === 'failed'}>{job.status === 'running' && !job.live ? '可恢复' : STATUS[job.status] || job.status}</span></div>
          <p>{KIND[job.kind]} · {new Date(job.updatedAt).toLocaleString('zh-CN')}{job.chapter != null ? ' · 第 ' + (job.chapter + 1) + ' 章' : ''}</p>
          {job.total != null && job.total > 0 && <label className="studio-task-progress"><progress value={job.done || 0} max={job.total} />{job.done || 0}/{job.total}</label>}
          <small>{job.inputTokens != null || job.outputTokens != null ? '已报告 Token · 输入 ' + (job.inputTokens?.toLocaleString() ?? '未知') + ' / 输出 ' + (job.outputTokens?.toLocaleString() ?? '未知') : '服务商用量暂不可统计'}</small>
          {job.error && <p className="studio-task-error" role="status">{job.error}</p>}
        </div>
        <div className="studio-task-actions">{job.stop && job.live && <button className="secondary" onClick={job.stop}>暂停</button>}
          {job.cancel && job.live && <button className="secondary" onClick={job.cancel}>取消任务</button>}
          <button className="secondary" onClick={job.open}>{history(job) ? '查看详情' : '打开任务'}</button></div>
      </article>)}
    </section>}
  </div>;
}

export type CoverJobState = { id: string; bookId: string; title: string; status: 'running' | 'completed' | 'cancelled' | 'failed'; updatedAt: number; error?: string };
const COVER_LOG = 'mojing-cover-task-log';
export function useCoverJobs() {
  const [jobs, setJobs] = useState<CoverJobState[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(COVER_LOG) || '[]') as CoverJobState[];
      if (Array.isArray(saved)) setJobs(saved.map((job) => job.status === 'running' ? { ...job, status:'cancelled' } : job));
    } catch {}
  }, []);
  function report(job: CoverJobState) {
    setJobs((current) => {
      const next = [job,...current.filter((item) => item.id !== job.id)].slice(0, 60);
      try { localStorage.setItem(COVER_LOG, JSON.stringify(next)); } catch {}
      return next;
    });
  }
  return { jobs, report };
}
