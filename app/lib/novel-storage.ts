import type { NovelChapter, NovelDraft, NovelNote, NovelProject, NovelRun } from './long-novel';
import type { NovelEvidence, NovelReadingJob, ReadingNote } from './novel-reading-engine';

export const NOVEL_READING_EVENT = 'mojing-novel-reading';
export type StoredNovelProject = NovelProject & { wordCount?: number; bytes?: number; fileName?: string };
export type StoredNovelChapter = NovelChapter & { volume?: string };
type ProjectArchive = { projectId: string; overrides: Record<string, NovelEvidence | null>; items: NovelEvidence[];
  summaries?: { book?: string; volumes?: Record<number, string>; chapters?: Record<number, string> } };

type ChapterRow = StoredNovelChapter & { projectId: string; index: number };
type NoteRow = ReadingNote & { projectId: string };
type DraftRow = NovelDraft & { runId: string };
type Store = 'projects' | 'chapters' | 'notes' | 'runs' | 'drafts' | 'reading-jobs' | 'story-archive';
type LocalWorkspace<T> = { activeBookId?: string; books: T[] };
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  if (database) return database;
  database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mojing-novel-studio', 3);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion < 1) {
        db.createObjectStore('projects', { keyPath: 'id' });
        db.createObjectStore('chapters', { keyPath: ['projectId', 'index'] }).createIndex('projectId', 'projectId');
        db.createObjectStore('notes', { keyPath: ['projectId', 'index'] }).createIndex('projectId', 'projectId');
        db.createObjectStore('runs', { keyPath: 'id' }).createIndex('projectId', 'projectId');
        db.createObjectStore('drafts', { keyPath: ['runId', 'index'] }).createIndex('runId', 'runId');
      }
      if (event.oldVersion < 2) db.createObjectStore('local-works');
      db.createObjectStore('reading-jobs', { keyPath: 'projectId' });
      db.createObjectStore('story-archive', { keyPath: 'projectId' });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); database = undefined; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error('无法打开本机的续写资料库。'));
  }).catch((error) => { database = undefined; throw error; });
  return database;
}

function resultOf<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('本机存储未完成，请检查可用空间。'));
  });
}

async function list<T>(store: Store, scope?: { index: string; id: string }) {
  const source = (await openDatabase()).transaction(store, 'readonly').objectStore(store);
  return await resultOf(scope ? source.index(scope.index).getAll(scope.id) : source.getAll()) as T[];
}

async function get<T>(store: Store, key: IDBValidKey) {
  const source = (await openDatabase()).transaction(store, 'readonly').objectStore(store);
  return await resultOf(source.get(key)) as T | undefined;
}

async function put(store: Store, value: DraftRow | NoteRow | NovelRun | NovelReadingJob | ProjectArchive) {
  const transaction = (await openDatabase()).transaction(store, 'readwrite');
  const completion = committed(transaction);
  transaction.objectStore(store).put(value);
  await completion;
}

const readingUpdated = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(NOVEL_READING_EVENT)); };
export const listNovelProjects = () => list<StoredNovelProject>('projects').then((rows) => rows.sort((a, b) => b.updatedAt - a.updatedAt));
export const loadNovelChapters = (id: string) => list<ChapterRow>('chapters', { index: 'projectId', id }).then((rows) => rows.sort((a, b) => a.index - b.index));
export const loadNovelNotes = (id: string) => list<NoteRow>('notes', { index: 'projectId', id }).then((rows) => rows.sort((a, b) => a.index - b.index));
export const listNovelRuns = (id: string) => list<NovelRun>('runs', { index: 'projectId', id }).then((rows) => rows.sort((a, b) => b.updatedAt - a.updatedAt));
export const loadNovelDrafts = (id: string) => list<DraftRow>('drafts', { index: 'runId', id }).then((rows) => rows.sort((a, b) => a.index - b.index));
export const saveNovelNote = (id: string, note: NovelNote) => put('notes', { ...note, projectId: id });
export const saveNovelRun = (run: NovelRun) => put('runs', run);
export const saveNovelDraft = (id: string, draft: NovelDraft) => put('drafts', { ...draft, runId: id });
export const listNovelReadingJobs = () => list<NovelReadingJob>('reading-jobs').then((rows) => rows.sort((a, b) => b.updatedAt - a.updatedAt));
export const loadNovelReadingJob = (id: string) => get<NovelReadingJob>('reading-jobs', id);
export const loadNovelArchive = (id: string) => get<ProjectArchive>('story-archive', id).then((data) => data || { projectId: id, overrides: {}, items: [] });
export const saveNovelArchive = (archive: ProjectArchive) => put('story-archive', archive);

// 作者修订覆盖供后续创作读取的副本，原 AI 通读检查点继续保留以支持重试。
export async function loadNovelNotesForWriting(id: string) {
  const [notes, archive] = await Promise.all([loadNovelNotes(id), loadNovelArchive(id)]);
  const seen = new Set<number>();
  return notes.map((note) => {
    const chapter = note.chapter;
    const first = chapter !== undefined && !seen.has(chapter);
    if (chapter !== undefined) seen.add(chapter);
    const revisedSummary = chapter !== undefined ? archive.summaries?.chapters?.[chapter] : undefined;
    const evidence = [...(note.evidence || []).flatMap((item) => {
      const override = archive.overrides[item.id];
      return override === undefined ? [item] : override ? [override] : [];
    }), ...(first ? archive.items.filter((item) => item.chapter === chapter) : [])];
    const authorFacts = evidence.filter((item) => item.basis === 'author').map((item) => item.name + '：' + item.text);
    return { ...note, evidence, summary: [
      revisedSummary === undefined ? note.summary : first ? revisedSummary : '',
      authorFacts.length ? '作者整理｜' + authorFacts.join('；') : '',
    ].filter(Boolean).join('\n') };
  });
}

export async function saveReadingCheckpoint(job: NovelReadingJob, note?: ReadingNote) {
  if (!note) await put('reading-jobs', job);
  else {
    const transaction = (await openDatabase()).transaction(['notes', 'reading-jobs'], 'readwrite');
    const completion = committed(transaction);
    transaction.objectStore('notes').put({ ...note, projectId: job.projectId });
    transaction.objectStore('reading-jobs').put(job);
    await completion;
  }
  readingUpdated();
}

export async function loadLocalNovelWorks<T>() {
  const source = (await openDatabase()).transaction('local-works', 'readonly').objectStore('local-works');
  return await resultOf(source.get('library')) as LocalWorkspace<T> | undefined;
}

export async function saveLocalNovelWorks<T>(workspace: LocalWorkspace<T>) {
  const transaction = (await openDatabase()).transaction('local-works', 'readwrite');
  const completion = committed(transaction);
  transaction.objectStore('local-works').put(workspace, 'library');
  await completion;
}

export async function saveNovelProject(project: StoredNovelProject, chapters: StoredNovelChapter[]) {
  const transaction = (await openDatabase()).transaction(['projects', 'chapters'], 'readwrite');
  const completion = committed(transaction);
  transaction.objectStore('projects').add(project);
  const store = transaction.objectStore('chapters');
  chapters.forEach((chapter, index) => store.add({ ...chapter, projectId: project.id, index }));
  await completion;
  readingUpdated();
}

function deleteScope(store: IDBObjectStore, index: string, id: string) {
  const request = store.index(index).openKeyCursor(IDBKeyRange.only(id));
  request.onsuccess = () => {
    const cursor = request.result;
    if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
  };
}

export async function deleteNovelProject(projectId: string) {
  const db = await openDatabase();
  const transaction = db.transaction(['projects', 'chapters', 'notes', 'runs', 'drafts', 'reading-jobs', 'story-archive'], 'readwrite');
  const completion = committed(transaction);
  transaction.objectStore('projects').delete(projectId);
  transaction.objectStore('reading-jobs').delete(projectId);
  transaction.objectStore('story-archive').delete(projectId);
  for (const store of ['chapters', 'notes'] as const) deleteScope(transaction.objectStore(store), 'projectId', projectId);
  const runs = transaction.objectStore('runs');
  const request = runs.index('projectId').openKeyCursor(IDBKeyRange.only(projectId));
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    deleteScope(transaction.objectStore('drafts'), 'runId', String(cursor.primaryKey));
    runs.delete(cursor.primaryKey);
    cursor.continue();
  };
  await completion;
  readingUpdated();
}
