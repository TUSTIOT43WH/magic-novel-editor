import { BlobReader, ZipReader, type FileEntry } from '@zip.js/zip.js';
import { decodeNovelText, novelLines, novelTitle, splitNovelLines, type ImportedChapter, type NovelImportOptions, type NovelLine } from './novel-import';

const MAX_ENTRIES = 10_000;
const MAX_XML_BYTES = 30 * 1024 * 1024;
const MAX_TOTAL_TEXT_BYTES = 48 * 1024 * 1024;

type Archive = ReturnType<typeof openArchive>;

function openArchive(entries: Map<string, FileEntry>, signal?: AbortSignal) {
  let totalBytes = 0;
  return {
    has: (path: string) => entries.has(path),
    async xml(path: string) {
      signal?.throwIfAborted();
      const entry = entries.get(path);
      if (!entry) throw new Error('文档缺少必要内容，请确认文件完整。');
      if (entry.encrypted) throw new Error('此文件包含加密内容，请先解除加密。');
      if (entry.uncompressedSize > MAX_XML_BYTES || totalBytes + entry.uncompressedSize > MAX_TOTAL_TEXT_BYTES) {
        throw new Error('文档解压后的文字部分过大，请先分卷后导入。');
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      const sink = new WritableStream<Uint8Array>({
        write(chunk) {
          size += chunk.length;
          totalBytes += chunk.length;
          if (size > entry.uncompressedSize || size > MAX_XML_BYTES || totalBytes > MAX_TOTAL_TEXT_BYTES) throw new Error('文档声明的解压体积不正确或超过限制。');
          chunks.push(chunk.slice());
        },
      });
      await entry.getData(sink, { checkSignature: true, signal });
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return parseXml(decodeNovelText(bytes));
    },
  };
}

function parseXml(text: string) {
  // 使用独立 XML 文档读取文字，不挂载文件提供的脚本、HTML、图片和样式。
  if (/<!ENTITY\b/i.test(text)) throw new Error('文档使用了不支持的 XML 实体声明。');
  const entityDecoder = document.createElement('textarea');
  const entities = new Map<string, string>();
  const safeText = text
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/&([a-z][a-z0-9]{1,31});/gi, (entity, name: string) => {
      if (['amp', 'lt', 'gt', 'apos', 'quot'].includes(name)) return entity;
      const cached = entities.get(entity);
      if (cached) return cached;
      // 实体名称仅由字母和数字构成，转为数字实体后也不会变成 XML 标记。
      entityDecoder.innerHTML = entity;
      const encoded = Array.from(entityDecoder.value, (character) => `&#${character.codePointAt(0)};`).join('');
      if (entities.size < 1_000) entities.set(entity, encoded);
      return encoded;
    });
  const xml = new DOMParser().parseFromString(safeText, 'application/xml');
  if (xml.getElementsByTagNameNS('*', 'parsererror').length) throw new Error('文档结构无法解析，请尝试另存或转换为 TXT。');
  return xml;
}

function elements(parent: Element | Document, name: string) {
  return Array.from(parent.getElementsByTagNameNS('*', name));
}

function child(parent: Element, name: string) {
  return Array.from(parent.children).find((item) => item.localName === name);
}

function attr(element: Element | undefined, name: string) {
  return element ? Array.from(element.attributes).find((item) => item.localName === name)?.value : undefined;
}

function wordParagraph(paragraph: Element) {
  const parts: string[] = [];
  const stack = Array.from(paragraph.children).reverse();
  while (stack.length) {
    const element = stack.pop()!;
    if (element.localName === 't') parts.push(element.textContent || '');
    else if (element.localName === 'tab') parts.push('\t');
    else if (['br', 'cr'].includes(element.localName)) parts.push('\n');
    else if (!['pPr', 'del', 'instrText', 'p'].includes(element.localName)) {
      for (let index = element.children.length - 1; index >= 0; index--) stack.push(element.children[index]);
    }
  }
  return parts.join('');
}

function headingLevel(value?: string) {
  return Number(value?.match(/(?:heading|标题|標題)[\s_-]*([1-6])\b/i)?.[1]) || undefined;
}

async function readDocx(archive: Archive, options: NovelImportOptions) {
  if (!archive.has('word/document.xml')) throw new Error('无法识别 Word 正文，请转换为标准 .docx 文件。');
  options.onProgress?.({ phase: 'reading', completed: 0, total: 1, detail: '读取 Word 正文' });
  const styles = new Map<string, number>();
  if (archive.has('word/styles.xml')) {
    const styleDocument = await archive.xml('word/styles.xml');
    for (const style of elements(styleDocument, 'style')) {
      const id = attr(style, 'styleId');
      const level = headingLevel(attr(child(style, 'name'), 'val')) ?? headingLevel(id);
      if (id && level) styles.set(id, level);
    }
  }
  const word = await archive.xml('word/document.xml');
  const body = elements(word, 'body')[0];
  if (!body) throw new Error('Word 文件中没有正文。');
  const lines: NovelLine[] = [];
  for (const paragraph of elements(body, 'p')) {
    const text = wordParagraph(paragraph);
    const settings = child(paragraph, 'pPr');
    const style = settings && attr(child(settings, 'pStyle'), 'val');
    const outlineLevel = settings && attr(child(settings, 'outlineLvl'), 'val');
    const level = (style && (styles.get(style) ?? headingLevel(style))) || (outlineLevel && /^[0-5]$/.test(outlineLevel) ? Number(outlineLevel) + 1 : undefined);
    const paragraphLines = novelLines(text);
    if (level && paragraphLines.length === 1) paragraphLines[0].level = level;
    for (const line of paragraphLines) lines.push(line);
    lines.push({ text: '' });
  }
  const result = splitNovelLines(lines);
  const coreTitle = archive.has('docProps/core.xml') ? elements(await archive.xml('docProps/core.xml'), 'title')[0]?.textContent : undefined;
  return { ...result, title: coreTitle ? novelTitle(coreTitle) || result.title : result.title };
}

function archivePath(href: string | undefined, base = '') {
  if (!href) return undefined;
  try {
    const origin = 'https://imported-book.invalid';
    const encodedBase = base.split('/').map(encodeURIComponent).join('/');
    const url = new URL(href, origin + '/' + encodedBase);
    if (url.origin !== origin || url.username || url.password) return undefined;
    const path = decodeURIComponent(url.pathname.slice(1));
    return path && !/[\\\u0000]/.test(path) && !path.split('/').some((part) => part === '..' || part === '.') ? path : undefined;
  } catch { return undefined; }
}

const BLOCKS = new Set(['p', 'li', 'section', 'article', 'blockquote', 'div', 'dt', 'dd', 'tr', 'pre', 'address']);
const SKIP_ELEMENTS = new Set(['script', 'style', 'svg', 'img', 'image', 'picture', 'audio', 'video', 'iframe', 'object', 'head', 'nav']);

function epubLines(body: Element) {
  const result: NovelLine[] = [];
  let text = '';
  let level: number | undefined;
  const flush = () => {
    if (text.trim()) result.push({ text: text.trim(), level });
    text = '';
    level = undefined;
  };
  const stack = [{ node: body as Node, ending: false }];
  while (stack.length) {
    const { node, ending } = stack.pop()!;
    if (node.nodeType === 3 || node.nodeType === 4) {
      text += node.nodeValue?.replace(/[ \t\r\n]+/g, ' ') || '';
      continue;
    }
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    const name = element.localName.toLowerCase();
    if (SKIP_ELEMENTS.has(name)) continue;
    const heading = /^[hH][1-6]$/.test(name) ? Number(name[1]) : undefined;
    if (heading || BLOCKS.has(name) || name === 'br') flush();
    if (ending) {
      if (BLOCKS.has(name) && result.at(-1)?.text) result.push({ text: '' });
      continue;
    }
    if (heading) level = heading;
    if (heading || BLOCKS.has(name)) stack.push({ node, ending: true });
    for (let index = node.childNodes.length - 1; index >= 0; index--) stack.push({ node: node.childNodes[index], ending: false });
  }
  flush();
  return result;
}

async function readEpub(archive: Archive, options: NovelImportOptions) {
  if (archive.has('META-INF/encryption.xml')) {
    const encryption = await archive.xml('META-INF/encryption.xml');
    const protectedFile = elements(encryption, 'EncryptedData').some((item) => {
      const method = elements(item, 'EncryptionMethod')[0]?.getAttribute('Algorithm') || '';
      const path = elements(item, 'CipherReference')[0]?.getAttribute('URI') || '';
      // EPUB 字体混淆不影响文字提取。带 DRM 的正文直接报告无法导入。
      return !['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'].includes(method) || !/\.(?:ttf|otf|woff2?)$/i.test(path);
    });
    if (protectedFile) throw new Error('此 EPUB 使用 DRM 或内容加密，请使用无 DRM 的文件。');
  }
  const container = await archive.xml('META-INF/container.xml');
  const rootPath = archivePath(elements(container, 'rootfile')[0]?.getAttribute('full-path') || undefined);
  if (!rootPath) throw new Error('EPUB 缺少有效目录。');
  const packageDocument = await archive.xml(rootPath);
  const metadata = elements(packageDocument, 'metadata')[0];
  const title = metadata && novelTitle(elements(metadata, 'title')[0]?.textContent || '');
  const manifest = new Map(elements(packageDocument, 'item').map((item) => [item.getAttribute('id'), item]));
  const spine = elements(packageDocument, 'itemref');
  if (!spine.length) throw new Error('EPUB 的阅读顺序为空。');
  const chapters: ImportedChapter[] = [];
  for (const [index, entry] of spine.entries()) {
    options.signal?.throwIfAborted();
    options.onProgress?.({ phase: 'reading', completed: index + 1, total: spine.length, detail: `读取 EPUB 第 ${index + 1} 部分` });
    const item = manifest.get(entry.getAttribute('idref'));
    if (!item || item.getAttribute('properties')?.split(/\s+/).includes('nav')) continue;
    const mime = item.getAttribute('media-type');
    if (mime !== 'application/xhtml+xml' && mime !== 'text/html') continue;
    const path = archivePath(item.getAttribute('href') || undefined, rootPath);
    if (!path || !archive.has(path)) throw new Error(`EPUB 的第 ${index + 1} 部分缺少本地正文文件。`);
    const part = await archive.xml(path);
    const body = elements(part, 'body')[0];
    if (!body) continue;
    const lines = epubLines(body);
    const documentTitle = novelTitle(elements(part, 'title')[0]?.textContent || '');
    const { chapters: sections } = splitNovelLines(lines, { bookHeading: false, fallbackSource: `EPUB 第 ${index + 1} 部分` });
    if (sections.length === 1 && sections[0].title === '正文') sections[0].title = documentTitle || `第 ${index + 1} 部分`;
    for (const chapter of sections) chapters.push(chapter);
  }
  return { title, chapters };
}

export async function readNovelArchive(file: File, format: 'docx' | 'epub', options: NovelImportOptions) {
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false });
  try {
    const files = new Map<string, FileEntry>();
    let count = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      options.signal?.throwIfAborted();
      if (++count > MAX_ENTRIES) throw new Error('文档内文件过多，请先分卷后导入。');
      if (entry.directory) continue;
      if (files.has(entry.filename)) throw new Error('文档中有重复的文件条目，请重新打包。');
      files.set(entry.filename, entry);
    }
    const archive = openArchive(files, options.signal);
    if (format === 'docx') return await readDocx(archive, options);
    return await readEpub(archive, options);
  } catch (error) {
    options.signal?.throwIfAborted();
    if (error instanceof Error && /[\u3400-\u9fff]/.test(error.message)) throw error;
    throw new Error(format === 'epub' ? '无法读取 EPUB，请检查文件是否损坏或加密。' : '无法读取 DOCX，请检查文件是否损坏或加密。', { cause: error });
  } finally {
    await reader.close();
  }
}
