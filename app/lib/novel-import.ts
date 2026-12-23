export const NOVEL_IMPORT_ACCEPT = '.txt,.md,.markdown,.pdf,.docx,.epub';
const MAX_FILE_BYTES = 60 * 1024 * 1024;
const MAX_NOVEL_CHARACTERS = 12_000_000;
const FALLBACK_CHAPTER_CHARACTERS = 12_000;
const MAX_CHAPTERS = 4_000;

export type NovelImportFormat = 'txt' | 'md' | 'pdf' | 'docx' | 'epub';
export type ImportedChapter = { title: string; text: string; source?: string };
export type ImportedNovel = { title: string; chapters: ImportedChapter[]; format: NovelImportFormat; warnings?: string[] };
export type NovelImportProgress = { phase: 'reading' | 'splitting'; completed: number; total: number; detail?: string };
export type NovelImportOptions = { signal?: AbortSignal; onProgress?: (progress: NovelImportProgress) => void };
export type NovelLine = { text: string; level?: number; page?: number };

const CHINESE_NUMBER = '0-9０-９零〇○Ｏ一二两兩三四五六七八九十百千万萬億亿壹贰貳叁參肆伍陆陸柒捌玖拾佰仟点點';
const numberedChapter = new RegExp(`^(?:第[ \\t]*[${CHINESE_NUMBER}]+[ \\t]*[章节節回集话話]|(?:Chapter|Episode)[ \\t]+[0-9IVXLCDM]+\\b)`, 'i');
const specialChapter = /^(?:序章|序言|楔子|前言|引子|尾声|尾聲|终章|終章|后记|後記|番外|外传|外傳|Prologue|Epilogue)(?:$|[\s·：:、.（(—-]|[一二三四五六七八九十0-9]|篇|章)/i;
const volumeHeading = new RegExp(`^(?:第[ \\t]*[${CHINESE_NUMBER}]+[ \\t]*[卷部]|卷[ \\t]*[${CHINESE_NUMBER}]+|(?:Volume|Book|Part)[ \\t]+[0-9IVXLCDM]+\\b)`, 'i');

const markdownHeading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/;
const markdownFence = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const blankLine = /^\s*$/;

export function novelTitle(text: string) {
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
}

export function decodeNovelText(bytes: ArrayBuffer | Uint8Array): string {
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (raw[0] === 0xff && raw[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true }).decode(raw);
  if (raw[0] === 0xfe && raw[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true }).decode(raw);
  if (raw.subarray(0, 4096).includes(0)) throw new Error('无法识别文件文本编码，请另存为 UTF-8 后重试。');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(raw); }
  catch {
    try { return new TextDecoder('gb18030', { fatal: true }).decode(raw); }
    catch { throw new Error('无法解码文本，请使用 UTF-8、UTF-16 或 GB18030 编码。'); }
  }
}

export function novelLines(text: string, page?: number): NovelLine[] {
  return text.replace(/\r\n?|\u2028|\u2029/g, '\n').split('\n').map((value) => ({ text: value, page }));
}

type Heading = { index: number; title: string; level?: number; kind: 'chapter' | 'volume' | 'structured' };

function findHeadings(lines: NovelLine[], markdown: boolean) {
  const headings: Heading[] = [];
  let fence: { symbol: string; length: number } | undefined;
  for (const [index, line] of lines.entries()) {
    if (markdown) {
      const delimiter = line.text.match(markdownFence);
      if (delimiter) {
        const marker = delimiter[1];
        if (!fence) fence = { symbol: marker[0], length: marker.length };
        else if (fence.symbol === marker[0] && marker.length >= fence.length && !delimiter[2].trim()) fence = undefined;
        continue;
      }
      if (fence) continue;
    }

    const marked = markdown ? line.text.match(markdownHeading) : null;
    const title = (marked ? marked[2].replace(/[ \t]+#+[ \t]*$/, '') : line.text).trim();
    if (!title || title.length > 120) continue;
    const level = marked ? marked[1].length : line.level;
    const kind = numberedChapter.test(title) || specialChapter.test(title)
      ? 'chapter'
      : volumeHeading.test(title) ? 'volume' : level ? 'structured' : undefined;
    if (kind) headings.push({ index, title: novelTitle(title), level, kind });
  }
  return headings;
}

function pageSource(lines: NovelLine[]) {
  let first: number | undefined;
  let last: number | undefined;
  for (const line of lines) {
    if (!line.page || !line.text.trim()) continue;
    first ??= line.page;
    last = line.page;
  }
  if (!first) return undefined;
  return first === last ? `第 ${first} 页` : `第 ${first}–${last} 页`;
}

function fallbackChapters(lines: NovelLine[], source?: string): ImportedChapter[] {
  const chapters: ImportedChapter[] = [];
  let current: NovelLine[] = [];
  let length = 0;
  const appendChapter = () => {
    const text = current.map((line) => line.text).join('\n').trim();
    if (text) chapters.push({ title: `正文 ${chapters.length + 1}`, text, source: pageSource(current) ?? source });
    current = [];
    length = 0;
  };
  for (const line of lines) {
    if (length >= FALLBACK_CHAPTER_CHARACTERS * 0.7 && (length + line.text.length > FALLBACK_CHAPTER_CHARACTERS || blankLine.test(line.text))) appendChapter();
    if (line.text.length > FALLBACK_CHAPTER_CHARACTERS) {
      for (let start = 0; start < line.text.length;) {
        let end = Math.min(start + FALLBACK_CHAPTER_CHARACTERS, line.text.length);
        if (end !== line.text.length && /[\uD800-\uDBFF]/.test(line.text[end - 1])) end--;
        current.push({ ...line, text: line.text.slice(start, end) });
        appendChapter();
        start = end;
      }
      continue;
    }
    current.push(line);
    length += line.text.length + 1;
  }
  if (current.length) appendChapter();
  if (chapters.length === 1) chapters[0].title = '正文';
  return chapters;
}

export function splitNovelLines(lines: NovelLine[], { markdown = false, fallbackSource, bookHeading = true }: { markdown?: boolean; fallbackSource?: string; bookHeading?: boolean } = {}) {
  const headings = findHeadings(lines, markdown);
  const firstNonblank = lines.findIndex((line) => !blankLine.test(line.text));
  const first = headings[0];
  const declaredTitle = bookHeading && first?.level === 1 && first.kind === 'structured' && first.index === firstNonblank
    && !headings.slice(1).some((heading) => heading.level === 1 && heading.kind === 'structured') ? first : undefined;
  const available = headings.filter((heading) => heading !== declaredTitle);
  const novelChapters = available.filter((heading) => heading.kind === 'chapter');
  const volumes = available.filter((heading) => heading.kind === 'volume');
  const minLevel = available.reduce((minimum, heading) => Math.min(minimum, heading.level || Infinity), Infinity);
  const boundaries = novelChapters.length ? novelChapters : volumes.length ? volumes : available.filter((heading) => heading.level === minLevel);
  const start = declaredTitle ? declaredTitle.index + 1 : 0;
  if (!boundaries.length) return { title: declaredTitle?.title, chapters: fallbackChapters(lines.slice(start), fallbackSource) };

  const chapters: ImportedChapter[] = [];
  const append = (title: string, from: number, to: number, headingLine?: NovelLine) => {
    const body = lines.slice(from, to);
    const text = body.map((line) => line.text).join('\n').trim();
    if (text) chapters.push({ title, text, source: pageSource(headingLine ? [headingLine, ...body] : body) ?? fallbackSource });
  };
  append('卷首', start, boundaries[0].index);
  boundaries.forEach((heading, index) => append(heading.title, heading.index + 1, boundaries[index + 1]?.index ?? lines.length, lines[heading.index]));
  return { title: declaredTitle?.title, chapters };
}

export async function importNovelFile(file: File, options: NovelImportOptions = {}): Promise<ImportedNovel> {
  const extension = file.name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  const format = extension === 'markdown' ? 'md' : extension;
  if (format !== 'txt' && format !== 'md' && format !== 'pdf' && format !== 'docx' && format !== 'epub') {
    throw new Error('请选择 TXT、Markdown、PDF、DOCX 或 EPUB 文件。');
  }
  if (!file.size) throw new Error('文件为空，请选择有正文的文件。');
  if (file.size > MAX_FILE_BYTES) throw new Error('单个文件不能超过 60 MB，请先分卷后再导入。');
  options.signal?.throwIfAborted();
  options.onProgress?.({ phase: 'reading', completed: 0, total: 1 });

  const filenameTitle = novelTitle(file.name.slice(0, file.name.lastIndexOf('.'))) || '导入作品';
  let result: { title?: string; chapters: ImportedChapter[]; warnings?: string[] };
  if (format === 'pdf') {
    const { readNovelPdf } = await import('./novel-import-pdf');
    result = await readNovelPdf(file, options);
  } else if (format === 'docx' || format === 'epub') {
    const { readNovelArchive } = await import('./novel-import-archive');
    result = await readNovelArchive(file, format, options);
  } else {
    const text = decodeNovelText(await file.arrayBuffer());
    if (text.length > MAX_NOVEL_CHARACTERS) throw new Error('正文过长，请先分卷后再导入。');
    options.onProgress?.({ phase: 'splitting', completed: 0, total: 1 });
    result = splitNovelLines(novelLines(text), { markdown: format === 'md' });
  }
  options.signal?.throwIfAborted();
  const { chapters, warnings } = result;
  if (!chapters.length) throw new Error('未读到可导入的小说正文。');
  if (chapters.length > MAX_CHAPTERS || chapters.reduce((sum, chapter) => sum + chapter.text.length, 0) > MAX_NOVEL_CHARACTERS) {
    throw new Error('正文过长或章节数过多，请先分卷后再导入。');
  }
  options.onProgress?.({ phase: 'splitting', completed: 1, total: 1 });
  return { title: result.title || filenameTitle, chapters, format, warnings };
}
