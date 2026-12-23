import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../app/lib/long-novel.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const { appendNovelText, continueNovelQueue, novelEmbeddingCandidates, novelWritingContext, parseNovelPlan, splitNovelParts } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

test('novel context recalls early evidence and excludes the later part of the anchor chapter', () => {
  const chapters = [
    { title: '早期伏笔', text: '小甲把黄铜钥匙藏在小镇旧站。' },
    ...Array.from({ length: 6 }, (_, index) => ({ title: '旅程' + index, text: '旅行者走过一片松林。' })),
    { title: '改写起点', text: '小甲停在大门外。真实旧结局从这里开始。' },
    { title: '旧尾声', text: '整座港口消失，这是旧作后续。' },
  ];
  const parts = splitNovelParts(chapters);
  const notes = parts.map((part) => ({ index: part.index, summary: part.text, timeline: '', characters: '', hooks: '', style: '' }));
  const result = novelWritingContext(parts, notes, 7, '小甲停在大门外。'.length, '让小甲用黄铜钥匙打开旧站');
  assert.match(result.text, /小甲停在大门外/);
  assert.match(result.text, /黄铜钥匙藏在小镇旧站/);
  assert.doesNotMatch(result.text, /真实旧结局|港口消失/);
  assert.match(result.sources[0], /早期伏笔/);
});

test('novel chunks preserve Unicode boundaries and source offsets', () => {
  const text = '甲'.repeat(7799) + '📚' + '乙'.repeat(7900);
  const parts = splitNovelParts([{ title: '长章', text }]);
  assert.equal(parts.map((part) => part.text).join(''), text);
  for (const part of parts) {
    assert.equal(text.slice(part.offset, part.offset + part.text.length), part.text);
    assert.doesNotMatch(part.text, /[\uD800-\uDBFF]$/);
  }
});

test('semantic recall includes historical hits without sending anchor spoilers to either model', () => {
  const chapters = [
    {title:'海边', text:'爷爷将木箱藏在礁石下面。'},
    ...Array.from({ length: 5 }, () => ({title:'过场', text:'她一直走到天黑。'})),
    {title:'分歧章', text:'她停下脚步。分歧点处的秘密。'},
    {title:'原作尾声', text:'这一章包含不能泄漏的内容。'},
  ];
  const parts = splitNovelParts(chapters);
  const offset = '她停下脚步。'.length;
  const candidates = novelEmbeddingCandidates(parts, [], 6, offset, '找到遗失的家传物');
  assert.ok(candidates.some(({body}) => body.includes('木箱')));
  assert.doesNotMatch(JSON.stringify(candidates), /分歧点处的秘密|不能泄漏/);
  const hit = novelWritingContext(parts, [], 6, offset, '找到遗失的家传物', [], undefined, ['7', '0']);
  assert.match(hit.text, /木箱藏在礁石下面/);
  assert.doesNotMatch(hit.text, /分歧点处的秘密|不能泄漏/);
  assert.equal(hit.sources.filter((source) => source.includes('海边')).length, 1);
});

test('continuing a partial draft keeps its original text and removes repeated seam text', () => {
  const seam = '港口边那盏灯又亮了起来，小甲慢慢推开仓库的大门。';
  assert.equal(appendNovelText('上一段。\n' + seam, seam + '风吹响了门铃。'), '上一段。\n' + seam + '风吹响了门铃。');
  assert.equal(appendNovelText('小甲把钥匙', '塞进口袋。'), '小甲把钥匙塞进口袋。');
  assert.throws(() => parseNovelPlan('{"chapters":[{"title":"小巷","beat":"抵达旧站"}]}', 2), /章数不符/);
});

test('volume and book synopses from after a fork are not sent to the novel model', () => {
  const chapters = [{ title: '第一卷', text: '刚刚到海港。' }, { title: '第二卷', text: '依次登船并送出密电。' }];
  const overview = {
    bookSummary: '全书剧透是小甲留在外岛。',
    volumes: [{ title: '海港前卷', firstChapter: 0, lastChapter: 0, summary: '来到码头' }, { title: '第二卷', firstChapter: 1, lastChapter: 1, summary: '密电传完' }],
  };
  const parts = splitNovelParts(chapters);
  const fork = novelWritingContext(parts, [], 1, '依次登船'.length, '新结局', [], overview);
  assert.match(fork.text, /海港前卷/);
  assert.doesNotMatch(fork.text, /密电传完|全书剧透/);
  assert.match(novelWritingContext(parts, [], 1, chapters[1].text.length, '接写', [], overview).text, /密电传完|全书剧透/);
});

test('an author correction covering the entire anchor chapter is withheld from a partial fork', () => {
  const text = '锚点此前。' + '甲'.repeat(7796) + '锚点之后。';
  const parts = splitNovelParts([{ title: '重写章', text }]);
  const notes = parts.map((part) => ({
    index: part.index, summary: '作者修订包含后来才出现的红伞。', timeline: '', characters: '', hooks: '', style: '',
  }));
  const context = novelWritingContext(parts, notes, 0, 7801, '寻找红伞').text;
  assert.doesNotMatch(context, /后来才出现/);
});

test('a paused queue opens the same draft and only regenerates the missing continuation', async () => {
  const phaseOne = new AbortController();
  const saved = new Map();
  const requestLog = [];
  const progress = () => {};
  const first = '小甲走过旧仓库，找到一枚孔雀形状的古老钥匙。';
  const partial = '小甲等在桥头，直到钟声敲响之后才推开木门。';
  const care = '{"summary":"小甲已经找到钥匙。","characters":"她停在桥头。","timeline":"","hooks":"仍未打开木门。","style":""}';
  const run = { mode: 'own', targetWords: 1800, instructions: '找钥匙',
    plan: [{ title: '第一章', beat: '取得钥匙' }, { title: '第二章', beat: '进门' }] };
  const job = (signal, request) => continueNovelQueue({
    run, existing: [...saved.values()], signal, request, save: async (draft) => { saved.set(draft.index, draft); },
    progress,
    assemble(beat, previous) {
      assert.equal(beat.title === '第二章' ? previous[0]?.memory.summary : '', beat.title === '第二章' ? '小甲已经找到钥匙。' : '');
      return '已检查的前文';
    },
  });
  await assert.rejects(job(phaseOne.signal, async (task, _, ask, context, __, signal, stream) => {
    requestLog.push(task);
    if (task === 'novel-analysis') return care;
    if (ask.includes('章名：第一章')) return first;
    stream(partial);
    phaseOne.abort();
    signal.throwIfAborted();
  }), { name: 'AbortError' });
  assert.equal(saved.get(1).text, partial);
  assert.equal(saved.get(1).complete, false);
  requestLog.length = 0;
  const result = await job(new AbortController().signal, async (task, _, ask) => {
    requestLog.push(task);
    if (task === 'novel-analysis') return care;
    assert.match(ask, /章名：第二章/);
    assert.match(ask, /推开木门/);
    return partial + '灯亮了。';
  });
  assert.deepEqual(requestLog, ['novel-write', 'novel-analysis']);
  assert.equal(result.length, 2);
  assert.equal(result[1].text, partial + '灯亮了。');
  assert.equal(result[1].complete, true);
});

test('retrying a failed memory request preserves the finished chapter and does not rewrite it', async () => {
  const saved = new Map();
  const taskCalls = [];
  const run = { mode: 'own', instructions: '续写', plan: [{ title: '桥边', beat: '相遇' }] };
  async function attempt(request) {
    return continueNovelQueue({ run, existing: [...saved.values()], signal: new AbortController().signal, request,
      assemble: () => '', save: async (draft) => { saved.set(draft.index, draft); }, progress: () => {}, });
  }
  await assert.rejects(attempt(async (kind) => {
    if (kind === 'novel-write') return '他在桥边见到了她。';
    throw new Error('记忆请求失败');
  }), /记忆请求失败/);
  assert.equal(saved.get(0).complete, true);
  assert.equal(saved.get(0).memory, undefined);
  const drafts = await attempt(async (kind) => {
    taskCalls.push(kind);
    return '{"summary":"他们见面。"}';
  });
  assert.deepEqual(taskCalls, ['novel-analysis']);
  assert.equal(drafts[0].text, '他在桥边见到了她。');
});
