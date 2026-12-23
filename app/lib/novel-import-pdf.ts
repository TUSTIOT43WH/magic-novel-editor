/// <reference types="vite/client" />
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { novelLines, novelTitle, splitNovelLines, type NovelImportOptions, type NovelLine } from './novel-import';

const PDF_PAGE_LIMIT = 3_000;
const PDF_TEXT_LIMIT = 12_000_000;
const CMAP_PATH = '/node_modules/pdfjs-dist/cmaps/';
const FONT_PATH = '/node_modules/pdfjs-dist/standard_fonts/';
const CMAPS = import.meta.glob<string>('/node_modules/pdfjs-dist/cmaps/*.bcmap', { query: '?url', import: 'default', eager: true });
const FONTS = import.meta.glob<string>('/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url', import: 'default', eager: true });

class NovelPdfAssets {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    const asset = kind === 'cMapUrl' ? CMAPS[CMAP_PATH + filename] : kind === 'standardFontDataUrl' ? FONTS[FONT_PATH + filename] : undefined;
    if (!asset) throw new Error('PDF 依赖的本地字体资源不可用。');
    const response = await fetch(asset, { credentials: 'same-origin', redirect: 'error' });
    if (!response.ok) throw new Error('无法读取 PDF 的本地字体资源。');
    return new Uint8Array(await response.arrayBuffer());
  }
}

type PdfTextItem = { str: string; width: number; height: number; transform: number[]; hasEOL: boolean };

function pageText(items: ({ type: string } | PdfTextItem)[]) {
  const lines: string[] = [];
  let line = '';
  let previous: PdfTextItem | undefined;
  for (const item of items) {
    if (!('str' in item)) continue;
    if (previous && Math.abs(previous.transform[5] - item.transform[5]) > Math.max(2, previous.height * .55)) {
      lines.push(line);
      line = '';
    }
    if (previous && /[a-z0-9]$/i.test(line) && /^[a-z0-9]/i.test(item.str) && item.transform[4] - previous.transform[4] - previous.width > Math.max(0.7, previous.height * .14)) {
      line += ' ';
    }
    line += item.str;
    if (item.hasEOL) {
      lines.push(line);
      line = '';
      previous = undefined;
    } else {
      previous = item;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

export async function readNovelPdf(file: File, options: NovelImportOptions) {
  options.signal?.throwIfAborted();
  const data = new Uint8Array(await file.arrayBuffer());
  options.signal?.throwIfAborted();
  GlobalWorkerOptions.workerSrc = workerUrl;
  const task = getDocument({
    data,
    useWorkerFetch: false,
    BinaryDataFactory: NovelPdfAssets,
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
    maxImageSize: 0,
  });
  const abort = () => { void task.destroy().catch(() => {}); };
  options.signal?.addEventListener('abort', abort, { once: true });
  const lines: NovelLine[] = [];
  try {
    const document = await task.promise;
    if (document.numPages > PDF_PAGE_LIMIT) throw new Error('PDF 页数超过 3000 页，请先分卷后导入。');
    let title: string | undefined;
    const metadata = await document.getMetadata().catch(() => undefined);
    const info = metadata?.info as { Title?: unknown } | undefined;
    if (typeof info?.Title === 'string') title = novelTitle(info.Title);
    let textLength = 0;
    let emptyPages = 0;
    for (let pageIndex = 1; pageIndex <= document.numPages; pageIndex++) {
      options.signal?.throwIfAborted();
      options.onProgress?.({ phase: 'reading', completed: pageIndex - 1, total: document.numPages, detail: `读取 PDF 第 ${pageIndex} 页` });
      const page = await document.getPage(pageIndex);
      try {
        const { items } = await page.getTextContent();
        const text = pageText(items);
        if (!text.replace(/[\s0-9０-９]+/g, '')) {
          emptyPages++;
          continue;
        }
        textLength += text.length;
        if (textLength > PDF_TEXT_LIMIT) throw new Error('PDF 正文过长，请先分卷后导入。');
        for (const line of novelLines(text, pageIndex)) lines.push(line);
        lines.push({ text: '', page: pageIndex });
      } finally { page.cleanup(); }
    }
    if (!lines.length) throw new Error('PDF 没有可提取的正文。扫描件请先做 OCR，再导入 PDF 或 TXT。');
    options.onProgress?.({ phase: 'splitting', completed: 0, total: 1 });
    return {
      title,
      chapters: splitNovelLines(lines).chapters,
      warnings: emptyPages ? [`有 ${emptyPages} 页没有读到正文。若这些页是扫描件，请先 OCR 再重新导入。`] : undefined,
    };
  } catch (error) {
    options.signal?.throwIfAborted();
    if (error instanceof Error && error.name === 'PasswordException') throw new Error('PDF 有打开密码，请解除密码保护后重试。');
    if (error instanceof Error && /[\u3400-\u9fff]/.test(error.message)) throw error;
    throw new Error('无法读取 PDF，请确认文件完整，或先另存为文本。', { cause: error });
  } finally {
    options.signal?.removeEventListener('abort', abort);
    await task.destroy().catch(() => {});
  }
}
