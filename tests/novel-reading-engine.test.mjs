import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const code = await readFile(new URL('../app/lib/novel-reading-engine.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const { readingSample, parseReadingNote, volumeGroups, estimatedReadingWork, addReadingUsage } =
  await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

const opening = '她在港口送出了一枚青铜印。';
const ending = '旅人在旧钟楼下发现同样的印记。';
const hidden = '这是抽样中不能引用的细节。';
const part = { index: 2, chapter: 1, offset: 33, text: opening + '中段。'.repeat(900) + hidden + '正文。'.repeat(800) + ending };

test('quick mode samples chapter edges while standard/deep keep all source', () => {
  assert.match(readingSample(part, 'quick').text, /中段未抽样/);
  assert.doesNotMatch(readingSample(part, 'quick').text, new RegExp(hidden));
  assert.equal(readingSample(part, 'standard').text, part.text);
  assert.equal(readingSample(part, 'deep').text, part.text);
  assert.ok(estimatedReadingWork([part], 1, 'standard').inputTokens > estimatedReadingWork([part], 1, 'quick').inputTokens);
});

test('citations are matched against the provided range at original chapter offsets', () => {
  const result = parseReadingNote(part, 'quick', JSON.stringify({ summary: '送出一枚印章', evidence: [
    { category: 'item', name: '印章', text: '在港口出现', quote: opening },
    { category: 'hook', name: '旧塔印记', text: '回收待确认', quote: ending, status: 'pending' },
    { category: 'event', name: '不可见的细节', text: '未经核实', quote: hidden },
    { category: 'timeline', name: '错误引文', text: '未经核实', quote: '没有出现在原文里的片段。' },
    { category: 'unexpected', name: '未知', text: '忽略' },
  ] }));
  assert.deepEqual(result.evidence.map((entry) => entry.basis), ['source', 'source', 'inference', 'inference']);
  assert.equal(result.evidence[0].offset, part.offset);
  assert.equal(result.evidence[1].offset, part.offset + part.text.indexOf(ending));
  assert.equal(result.evidence[1].status, 'pending');
  assert.throws(() => parseReadingNote(part, 'standard', '{"evidence":[]}'), /摘要/);
});

test('volume grouping and reported usage remain grounded in source and responses', () => {
  assert.deepEqual(volumeGroups([{ title: '第一卷 港口' }, { title: '抵岸' }, { title: '第二卷 车站' }]).map((item) => [item.firstChapter, item.lastChapter]), [[0, 1], [2, 2]]);
  const noUsage = addReadingUsage({ requestsCompleted: 0 });
  assert.equal(noUsage.requestsWithUsage, undefined);
  assert.deepEqual(addReadingUsage(noUsage, { inputTokens: 1000, outputTokens: 200, totalTokens: 1200 }),
    { inputTokens: 1000, outputTokens: 200, requestsCompleted: 2, requestsWithUsage: 1 });
});
