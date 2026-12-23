import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeNovelText, importNovelFile, splitNovelLines } from '../app/lib/novel-import.ts';

test('reads legacy Chinese text and splits standard Chinese chapter headings', async () => {
  assert.equal(decodeNovelText(Uint8Array.of(0xd5, 0xc2, 0xbd, 0xda)), '章节');
  const file = new File(['楔子\r\n走在河边。\r\n第 ２ 章 相见\r\n看见灯火。'], '寒川.txt');
  const book = await importNovelFile(file);
  assert.equal(book.title, '寒川');
  assert.equal(book.format, 'txt');
  assert.deepEqual(book.chapters.map(({ title, text }) => [title, text]), [['楔子', '走在河边。'], ['第 ２ 章 相见', '看见灯火。']]);
});

test('Markdown uses the book title and ignores headings inside fenced material', async () => {
  const file = new File(['# 寒川\n\n## 入夜\n\n第一艘船来了。\n~~~md\n## 例子\n~~~\n## 河对岸\n\n她回来。'], '导出.markdown');
  const book = await importNovelFile(file);
  assert.equal(book.title, '寒川');
  assert.deepEqual(book.chapters.map((chapter) => chapter.title), ['入夜', '河对岸']);
  assert.match(book.chapters[0].text, /## 例子/);
});

test('uses source page references across chapter boundaries and preserves undivided prose', async () => {
  const { chapters } = splitNovelLines([{ text: '第1章 归来', page: 2 }, { text: '灯火明灭。', page: 2 }, { text: '她将信收起。', page: 3 }]);
  assert.equal(chapters[0].source, '第 2–3 页');
  const text = '雪夜'.repeat(12_500);
  const book = await importNovelFile(new File([text], '无目录.txt'));
  assert.equal(book.chapters.map((chapter) => chapter.text).join(''), text);
  assert.equal(book.chapters.length, 3);
});

test('rejects unsupported, empty, and cancelled imports', async () => {
  await assert.rejects(importNovelFile(new File(['内容'], '假文件.exe')), /TXT/);
  await assert.rejects(importNovelFile(new File([], '空文档.txt')), /文件为空/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(importNovelFile(new File(['内容'], '作品.txt'), { signal: controller.signal }), { name: 'AbortError' });
});
