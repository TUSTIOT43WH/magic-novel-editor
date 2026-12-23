import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { isolated } from './provider-loader.mjs';
const require = createRequire(import.meta.url);
const { editIntent, wordGroups, textRange } = isolated('../app/lib/pet/edit.ts');
test('吞字命令 · 区分问题、修改和删除，按段定位，字形分组不截断表情', () => {
  assert.equal(editIntent('把这一段删掉。'), '删除');
  assert.equal(editIntent('请帮我把这段改得更加阴森一点'), '改写');
  assert.equal(editIntent('帮我润色选中文字'), '润色');
  assert.equal(editIntent('如何润色人物对话？'), undefined);
  assert.equal(editIntent('怎么删除作品'), undefined);
  assert.equal(textRange('前文\n一行文字\n末尾', 5, 5, true).text, '一行文字');
  assert.throws(() => textRange('首行', 0, 0, false));
  assert.equal(textRange('abc\ndef', 1, 5, false).text, 'bc\nd');
  const line = '星👩‍🚀光'.repeat(800);
  const groups = wordGroups(line);
  assert.ok(groups.length <= 96);
  assert.equal(groups.join(''), line);
  assert.deepEqual(wordGroups('👩‍🚀é'), ['👩‍🚀', 'é']);
});

const home = process.env.WRITING_FEATURES_TEST_URL || 'http://localhost:3000/';
const selected = '窗边的灯闪了两下。\n她抬头，望向长街。';
const original = '无关的开头。\n' + selected + '\n无关的结尾。';
const changed = '窗边灯影一颤。\n她抬眼时，长街已经空了。';
const shots = process.env.PROVIDER_QA;
async function run(browser, scenario, cloud = false) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [],
    requests = [],
    audio = [];
  page.setDefaultTimeout(7000);
  page.on('pageerror', (e) => errors.push(e.message));
  const data = {
    book: { title: '吞吐测试', genre: '测试', systemPrompt: '', maxWords: 5000000 },
    chapters: [
      {
        id: 1,
        no: 1,
        title: '一盏灯',
        content: original,
        status: '草稿',
        words: original.length,
        time: '',
        location: '',
      },
      {
        id: 2,
        no: 2,
        title: '第二盏灯',
        content: '第二章独立正文',
        status: '草稿',
        words: 7,
        time: '',
        location: '',
      },
    ],
    characters: [{ name: '小林', role: '主角', location: '南城', state: '正常' }],
    knowledge: [],
    relations: [],
    outline: [],
    timeline: [],
    skills: [],
  };
  let payload = { activeBookId: 'one', books: [{ id: 'one', data }], libraryVersion: 1 };
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== new URL(home).origin) return route.abort();
    if (url.pathname === '/api/workspace') {
      if (req.method() === 'PUT') payload = req.postDataJSON();
      return route.fulfill({ json: req.method() === 'GET' ? { payload } : { ok: true } });
    }
    if (url.pathname === '/api/generate') {
      const body = req.postDataJSON();
      requests.push(body);
      if (body.systemPrompt?.includes('稳健发展'))
        return route.fulfill({ json: { content: JSON.stringify(['一', '二', '三']) } });
      if (body.vibe.includes('模拟失败')) return route.fulfill({ status: 502, json: { error: '模拟失败' } });
      if (body.vibe.includes('等待取消')) await new Promise((resolve) => setTimeout(resolve, 2400));
      return route.fulfill({
        contentType: 'text/plain;charset=utf-8',
        body: body.vibe.includes('继续剧情') ? '远处的列车缓缓开出站台。'.repeat(20) : changed,
      });
    }
    if (url.pathname === '/api/providers/audio') {
      const form = await new Response(req.postDataBuffer(), {
        headers: { 'content-type': req.headers()['content-type'] },
      }).formData();
      audio.push(form.get('file'));
      return route.fulfill({ json: { text: '云端听写回填' } });
    }
    if (url.pathname.startsWith('/api/')) {
      errors.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  const profile = {
    ...isolated('../app/lib/providers/provider-registry.ts').newProfile('deepseek'),
    key: 'test-stub',
    remember: true,
  };
  const state = isolated('../app/lib/providers/provider-storage.ts').defaults();
  state.profiles = [profile];
  state.active = profile.id;
  if (cloud) state.routes.stt = { id: profile.id, model: '/v1/tools/asr' };
  await page.addInitScript((state) => {
    localStorage.setItem('magic-novel.providers.v3', JSON.stringify(state));
    localStorage.setItem('magic-novel-writing-pet-enabled', '1');
    window.SpeechRecognition = class {
      start() {
        window.speech = this;
        this.onstart();
      }
      abort() {
        this.onend();
      }
      stop() {
        this.onend();
      }
    };
  }, state);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const label = (name) => page.getByLabel(name, { exact: true });
  const input = label('小说正文');
  const select = () =>
    input.evaluate((el, str) => {
      el.focus();
      const i = el.value.indexOf(str);
      el.setSelectionRange(i, i + str.length);
    }, selected);
  const shot = async (name) => {
    if (shots) await page.screenshot({ path: shots + '/pet-' + name + '.png' });
  };
  try {
    if (shots) await mkdir(shots, { recursive: true });
    await page.goto(home, { waitUntil: 'domcontentloaded' });
    await page.locator('.book-row strong').filter({ hasText: '吞吐测试' }).waitFor();
    await label('写作台').click();
    await input.waitFor();
    await scenario({ page, select, input, button, label, requests, audio, shot });
    assert.deepEqual(errors, []);
  } catch (error) {
    await shot('edit-error');
    throw error;
  } finally {
    await page.close();
  }
}
const ui = (title, fn, cloud = false) =>
  test(title, { skip: !process.env.PLAYWRIGHT_MODULE, timeout: 60000 }, async () => {
    const browser = await require(process.env.PLAYWRIGHT_MODULE).chromium.launch({
      channel: 'msedge',
      headless: true,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    });
    try {
      await run(browser, fn, cloud);
    } finally {
      await browser.close();
    }
  });
ui(
  '桌宠吞吐 · 选区定位、改稿预览、采用与撤销、删除确认、失败回滚、取消、续写',
  async ({ page, select, input, button, label, requests, shot }) => {
    await select();
    await button('桌宠吞字').click();
    await label('改稿要求').fill('紧张一些');
    await shot('edit-open');
    await button('吞字并改写').click();
    await page.locator('.ink-word-flight[data-phase="swallow"]').waitFor();
    await page.waitForTimeout(570);
    await shot('swallow');
    await page.locator('.ink-word-flight[data-phase="spit"]').waitFor();
    await page.waitForTimeout(410);
    await shot('spit');
    await button('采用改稿').waitFor();
    await shot('edit-review');
    assert.equal(await input.inputValue(), original);
    assert.equal(await label('桌宠改稿预览').inputValue(), changed);
    assert.equal(requests.length, 1);
    assert.ok(requests[0].context.endsWith(selected));
    assert.doesNotMatch(requests[0].context, /无关/);
    await button('采用改稿').click();
    assert.equal(await input.inputValue(), original.replace(selected, changed));
    await button('撤销本次修改').click();
    assert.equal(await input.inputValue(), original);
    await select();
    await label('吞字操作').selectOption('删除');
    await button('预览删除').click();
    assert.equal(await input.inputValue(), original);
    await button('确认吞字删除').click();
    await button('撤销本次修改').waitFor();
    assert.equal(await input.inputValue(), original.replace(selected, ''));
    assert.equal(requests.length, 1);
    await button('撤销本次修改').click();
    await select();
    await label('吞字操作').selectOption('润色');
    await label('改稿要求').fill('模拟失败');
    await button('吞字并润色').click();
    await page.locator('.writing-pet-error').waitFor();
    assert.equal(await input.inputValue(), original);
    assert.equal(await page.locator('.ink-word-mirror').count(), 0);
    await label('改稿要求').fill('等待取消');
    await button('吞字并润色').click();
    await button('取消').click();
    assert.equal(await input.inputValue(), original);
    assert.equal(await page.locator('.ink-word-flight').count(), 0);
    await input.fill(original + '我自己的补充。');
    await select();
    await label('改稿要求').fill('换个写法');
    await button('吞字并润色').click();
    await button('跳过动画').click();
    await button('采用改稿').waitFor();
    assert.equal(await page.locator('.ink-word-preview .ink-word-target').textContent(), changed);
    await button('撤销').click();
    assert.equal(await button('采用改稿').count(), 0);
    assert.equal(await input.inputValue(), original);
    await button('写草稿').click();
    await label('写作要求').fill('继续剧情');
    await button('生成本章草稿').click();
    await page.locator('.ink-word-flight[data-phase="stream"]').waitFor();
    await page.waitForTimeout(410);
    await shot('pet-stream');
    await page.getByText('AI 草稿已生成', { exact: true }).waitFor({ timeout: 15000 });
    assert.match(await input.inputValue(), /远处的列车/);
  },
);
ui(
  '浏览器听写 · 临时结果、连续修正、无声音、网络中断、语音改稿与迟到结果',
  async ({ page, input, select, label, button, requests, shot }) => {
    await select();
    await button('打开写作小宠物').click();
    const prompt = label('想问的问题');
    await button('启动听写').click();
    await page.evaluate(() => {
      window.speech.onresult({ results: [[{ transcript: '把这' }]] });
      window.speech.onresult({ results: [[{ transcript: '把这段' }], [{ transcript: '改得更阴森一点' }]] });
    });
    assert.equal(await prompt.inputValue(), '把这段改得更阴森一点');
    await button('停止听写').click();
    assert.equal(await prompt.inputValue(), '把这段改得更阴森一点');
    await shot('dictate');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button('发送问题').click();
    await button('采用改稿').waitFor();
    assert.equal(requests.length, 1);
    assert.ok(requests[0].context.endsWith(selected));
    assert.equal(await page.locator('.ink-word-flight').count(), 0);
    assert.ok(await page.locator('.ink-word-preview').isVisible());
    await button('保留原文').click();
    assert.equal(await page.locator('.ink-word-preview').count(), 0);
    await button('问问题').click();
    await prompt.fill('原输入');
    await button('启动听写').click();
    await button('停止听写').click();
    await page.getByText(/没有听到说话声/).waitFor();
    assert.equal(await prompt.inputValue(), '原输入');
    await button('启动听写').click();
    await page.evaluate(() => window.speech.onerror({ error: 'network' }));
    await page.getByText(/浏览器语音服务连接失败/).waitFor();
    await button('检查语音识别设置').waitFor();
    await button('启动听写').click();
    await page.evaluate(() => {
      window.speech.onresult({ results: [[{ transcript: '已识别片段' }]] });
      window.speech.onerror({ error: 'network' });
    });
    assert.equal(await prompt.inputValue(), '原输入 已识别片段');
    await prompt.fill('原输入');
    await button('启动听写').click();
    await button('收起小宠物').click();
    await page.evaluate(() => window.speech.onresult({ results: [[{ transcript: '过期结果' }]] }));
    await button('打开写作小宠物').click();
    assert.equal(await prompt.inputValue(), '原输入');
    assert.equal(await input.inputValue(), original);
  },
);
ui(
  '接口听写 · 虚拟麦克风实际录制、WAV 转换和结果回填',
  async ({ page, label, button, audio }) => {
    await button('打开写作小宠物').click();
    await button('启动听写').click();
    await page.getByText(/正在听写，单击结束录音/).waitFor();
    await page.waitForTimeout(950);
    await button('停止听写').click();
    await page.waitForFunction(
      () => document.querySelector('.writing-pet-form textarea')?.value === '云端听写回填',
    );
    assert.equal(audio.length, 1);
    assert.equal(audio[0].type, 'audio/wav');
    assert.ok(audio[0].size > 44);
    assert.equal(await label('想问的问题').inputValue(), '云端听写回填');
  },
  true,
);

ui(
  '修改途中切换章节不会写入，光标段落和滚动选区按真实位置处理',
  async ({ page, button, label, input, select, requests }) => {
    await select();
    await button('桌宠吞字').click();
    await label('改稿要求').fill('等待取消');
    await button('吞字并改写').click();
    await page.locator('.ink-word-flight').waitFor();
    await page.locator('.chapter-item').filter({ hasText: '第二盏灯' }).click();
    await page.locator('.ink-word-flight').waitFor({ state: 'detached' });
    await page.locator('.ink-edit-progress').waitFor({ state: 'detached' });
    assert.equal(await input.inputValue(), '第二章独立正文');
    assert.equal(await button('采用改稿').count(), 0);
    const long = '雾里的一盏灯。\n'.repeat(65) + selected + '\n还有下文。';
    await input.fill(long);
    await select();
    await input.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      el.closest('.editor-wrap').scrollTop = el.closest('.editor-wrap').scrollHeight;
    });
    await label('改稿要求').fill('精炼');
    await button('吞字并改写').click();
    await page.locator('.ink-word-flight').waitFor();
    assert.equal(await page.locator('.ink-word-target').textContent(), selected);
    await button('跳过动画').click();
    await button('保留原文').click();
    await input.evaluate((el) => el.setSelectionRange(el.value.length - 1, el.value.length - 1));
    await label('吞字范围').selectOption('paragraph');
    await button('吞字并改写').click();
    await button('跳过动画').click();
    await button('采用改稿').waitFor();
    assert.ok(requests.at(-1).context.endsWith('还有下文。'));
    await button('保留原文').click();
    assert.equal(await input.inputValue(), long);
  },
);

ui(
  '吐字后新稿留在正文原位，编辑预览和收起面板不丢稿，采用后才写回',
  async ({ page, input, select, button, label, shot }) => {
    await select();
    await button('桌宠吞字').click();
    await button('吞字并改写').click();
    await button('采用改稿').waitFor();
    await page.waitForTimeout(850);
    const preview = page.locator('.manuscript-body .ink-word-preview');
    assert.ok(await preview.isVisible(), '动画结束后正文区应继续显示新稿');
    assert.equal(await preview.textContent(), original.replace(selected, changed));
    assert.equal(await input.inputValue(), original);
    const edited = changed + '风停了。';
    await label('桌宠改稿预览').fill(edited);
    assert.equal(await preview.textContent(), original.replace(selected, edited));
    await button('收起小宠物').click();
    await shot('edit-collapsed');
    assert.ok(await preview.isVisible());
    assert.equal(await input.inputValue(), original);
    await button('打开写作小宠物').click();
    assert.equal(await label('桌宠改稿预览').inputValue(), edited);
    await button('采用改稿').click();
    await page.waitForTimeout(850);
    assert.equal(await preview.count(), 0);
    assert.equal(await input.inputValue(), original.replace(selected, edited));
    await button('撤销本次修改').click();
    assert.equal(await input.inputValue(), original);
  },
);

ui(
  '桌宠改稿 · 预览不写入书库，收起面板采用后刷新仍保留修改',
  async ({ page, input, select, button, label }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const saved = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/workspace') {
        saved.push(request.postDataJSON().books[0].data.chapters[0].content);
      }
    });
    await select();
    await button('桌宠吞字').click();
    await button('吞字并改写').click();
    const edited = changed + '灯熄了。';
    await label('桌宠改稿预览').fill(edited);
    await button('收起小宠物').click();
    // 等过书库 650 毫秒的自动保存间隔，确认预览不会被提前保存。
    await page.waitForTimeout(950);
    assert.ok(saved.every((content) => content === original));
    const written = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/workspace' && response.request().method() === 'PUT',
    );
    await button('采用改稿').click();
    assert.ok((await written).ok());
    const expected = original.replace(selected, edited);
    assert.equal(saved.at(-1), expected);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.book-row strong').filter({ hasText: '吞吐测试' }).waitFor();
    await label('写作台').click();
    assert.equal(await input.inputValue(), expected);
    assert.equal(await page.locator('.ink-word-preview').count(), 0);
  },
);

const { rank, parseBond, reward, emptyBond } = isolated('../app/lib/pet/bond.ts');
test('好感度 · 四档边界、每日互动、异常存档与锁定皮肤', () => {
  assert.deepEqual([0, 99, 100, 499, 500, 1499, 1500, 99999].map(rank), [0, 0, 1, 1, 2, 2, 3, 3]);
  let b = emptyBond;
  for (const mode of ['pat', 'snack', 'fetch', 'trick']) {
    b = reward(b, mode, 'day1');
    assert.equal(reward(b, mode, 'day1'), b);
  }
  assert.equal(b.score, 20);
  assert.equal(reward(b, 'pat', 'day2').score, 25);
  assert.equal(parseBond('oops').score, 0);
  assert.equal(parseBond(JSON.stringify({ ...b, skin: 3 })).skin, 0);
});
ui('桌宠好感度 · 吞字解锁皮肤，重试不重复计分，刷新保留穿戴', async ({ page, input, button }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const paragraph = '月落乌啼霜满天，江枫渔火对愁眠。'.repeat(8);
  await input.fill(paragraph + '   ');
  await input.selectText();
  await button('桌宠吞字').click();
  const summary = page.locator('.ink-bond summary');
  await summary.click();
  assert.ok(await button('皮肤 · 薄荷芽').isDisabled());
  await button('吞字并改写').click();
  await button('重新改写').click();
  await button('保留原文').click();
  assert.match(await summary.textContent(), new RegExp(paragraph.length + ' / 500'));
  await summary.click();
  await button('皮肤 · 薄荷芽').click();
  assert.equal(await page.locator('.writing-pet-launcher .ink-sprite').getAttribute('data-skin'), '1');
  if (process.env.PROVIDER_QA)
    await page.locator('.writing-pet-panel').screenshot({ path: process.env.PROVIDER_QA + '/bond.png' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.book-row strong').filter({ hasText: '吞吐测试' }).waitFor();
  await button('打开写作小宠物').click();
  await summary.click();
  assert.equal(await button('皮肤 · 薄荷芽').getAttribute('aria-pressed'), 'true');
  assert.ok(await button('皮肤 · 落樱结').isDisabled());
  await button('皮肤 · 原色').click();
  assert.equal(await page.locator('.writing-pet-launcher .ink-sprite').getAttribute('data-skin'), '0');
});

ui(
  '写作台 · 接口拒绝时显示持续提示，原稿完整，重试成功清除提示',
  async ({ page, input, button, requests }) => {
    const prompt = page.locator('.vibe-dock textarea').first();
    await prompt.fill('模拟失败');
    await button('生成草稿').click();
    const alert = page.locator('.vibe-dock .draft-error');
    await alert.waitFor();
    await page.waitForTimeout(2600);
    assert.ok(await alert.isVisible());
    assert.match(await alert.textContent(), /模拟失败/);
    assert.equal(await input.inputValue(), original);
    await prompt.fill('夜幕降临');
    await button('生成草稿').click();
    await page.getByText('AI 草稿已生成', { exact: true }).waitFor();
    assert.equal(requests.length, 2);
    assert.equal(await alert.count(), 0);
    assert.equal(await input.inputValue(), original + '\n\n' + changed);
  },
);

ui(
  '桌宠快捷键 · 正文唤起、结束听写、换行、发送和本机偏好',
  async ({ page, input, label, button, requests }) => {
    await input.focus();
    await page.keyboard.press('Alt+m');
    await button('停止听写').waitFor();
    await page.evaluate(() => window.speech.onresult({ results: [[{ transcript: '继续剧情' }]] }));
    await page.keyboard.press('Alt+m');
    const prompt = label('想问的问题');
    assert.equal(await prompt.inputValue(), '继续剧情');
    await prompt.press('Enter');
    assert.equal(await prompt.inputValue(), '继续剧情\n');
    await button('写草稿').click();
    await label('写作要求').fill('夜色降临');
    await label('写作要求').press('Control+Enter');
    await page.getByText('AI 草稿已生成', { exact: true }).waitFor();
    assert.equal(requests.length, 1);
    await page.locator('.writing-pet-preferences summary').click();
    await label('听写快捷键').selectOption('KeyJ');
    await label('发送快捷键').selectOption('enter');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.book-row strong').filter({ hasText: '吞吐测试' }).waitFor();
    await label('写作台').click();
    await input.focus();
    await page.keyboard.press('Alt+m');
    assert.equal(await prompt.count(), 0);
    await page.keyboard.press('Alt+j');
    await button('停止听写').waitFor();
    await page.keyboard.press('Alt+j');
    await button('写草稿').click();
    await label('写作要求').fill('第二天');
    await label('写作要求').press('Enter');
    await page.getByText('AI 草稿已生成', { exact: true }).waitFor();
    assert.equal(requests.length, 2);
  },
);

const creative = isolated('../app/lib/creative.ts');
test('创作统计分别记录手写、改写、删除和 AI 新增，骰子校验三条方向', () => {
  assert.deepEqual(creative.delta('甲乙丙', '甲丁 戊丙'), { added: 2, removed: 1 });
  const d = creative.record({}, 'today', 1, '一', 20, 4, false);
  const next = creative.record(d, 'today', 1, '一', 12, 0, true);
  assert.deepEqual(next.journal.today, { manual: 20, ai: 12, removed: 4, chapters: { 1: '一' } });
  assert.equal(d.journal.today.ai, 0);
  assert.deepEqual(creative.parseIdeas('["a","b","c"]'), ['a', 'b', 'c']);
  assert.throws(() => creative.parseIdeas('[]'));
  assert.equal(creative.moodOf('她笑了'), '开心');
  assert.equal(creative.moodOf('泪水'), '难过');
});
ui(
  '创作工具 · 骰子、读者、角色对话、装扮、伏笔、分支隔离与专注',
  async ({ page, input, select, button, label, shot, requests }) => {
    const open = () => page.locator('.muse-launch').click(),
      tab = (t) => page.locator('.muse nav button').filter({ hasText: t }).click(),
      close = () => button('关闭创作工具').click();
    await input.fill(original + '她笑了。'.repeat(40));
    await open();
    await shot('studio');
    await button('⚄ 掷剧情骰子').click();
    await page.locator('.muse article button').first().click();
    assert.equal(await page.locator('.vibe-dock textarea').first().inputValue(), '一');
    await open();
    await tab('读者');
    await button('请桌宠读本章').click();
    await page.locator('.muse article').filter({ hasText: '窗边灯影一颤' }).waitFor();
    assert.equal(requests.at(-1).task, 'reader');
    assert.ok(requests.at(-1).context.includes('她笑了。'));
    await tab('角色');
    await label('问角色').fill('你好');
    await button('发送给小林').click();
    await page.locator('.muse-log article').filter({ hasText: '窗边灯影一颤' }).waitFor();
    assert.equal(requests.at(-1).task, 'role-chat');
    assert.equal(requests.at(-1).vibe, '你好');
    assert.ok(requests.at(-1).context.includes('小林'));
    await tab('日历');
    await shot('calendar');
    await tab('商店');
    await page.locator('.muse button').filter({ hasText: '眼镜' }).click();
    await button('兑换并穿戴').click();
    await close();
    await select();
    await input.dispatchEvent('contextmenu');
    await button('埋下伏笔').click();
    await button('本章已回收').click();
    await tab('分支');
    await label('分支名').fill('新故事');
    await button('从本章创建分支').click();
    await input.fill('平行世界');
    await open();
    await tab('分支');
    await shot('branch');
    await button('切换作品').click();
    assert.match(await input.inputValue(), /她笑了/);
    await open();
    await tab('专注');
    await page.locator('select[aria-label="环境音"]').selectOption('静音');
    await button('开始专注').click();
    await open();
    await button('结束专注').click();
    assert.equal(requests.length, 3);
    await page.waitForTimeout(1000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.book-row strong').filter({ hasText: '吞吐测试' }).waitFor();
    await label('写作台').click();
    await open();
    await tab('角色');
    assert.match(await page.locator('.muse-log').textContent(), /你好/);
    await tab('伏笔');
    await button('重新打开').waitFor();
    await tab('分支');
    assert.match(await page.locator('.muse-pair').textContent(), /平行世界/);
    await button('设为主线并打开').click();
    assert.equal(await input.inputValue(), '平行世界');
  },
);
ui('桌宠 · 停笔灵感、催更、番茄钟到时与目标达成', async ({ page, button, input, requests }) => {
  await page.clock.install();
  await input.fill('第一段');
  await page.clock.fastForward(91000);
  await button('填入创作指令').click();
  assert.ok(await page.locator('.vibe-dock textarea').first().inputValue());
  await page.clock.fastForward(510000);
  await button('查看专注钟').click();
  await page.locator('select[aria-label="环境音"]').selectOption('静音');
  await button('开始专注').click();
  await page.clock.fastForward(1501000);
  await page.getByText(/专注完成，休息一下吧/).waitFor();
  await input.fill('甲'.repeat(1000));
  await page.getByText(/今日目标达成/).waitFor();
  assert.equal(requests.length, 0);
});

ui('读者和角色 · 出错后可以重试，失败不进会话，追问带上上一轮对话', async ({ page, button, label, requests }) => {
  await page.locator('.muse-launch').click();
  const tab = (text) => page.locator('.muse nav button').filter({ hasText: text }).click();
  const alert = page.locator('.muse [role=alert]');
  await tab('读者');
  await page.route('**/api/generate', (route) => route.fulfill({ status: 502, json: { error: '读者回复中断' } }), { times: 1 });
  await button('请桌宠读本章').click();
  await alert.waitFor();
  assert.equal(await alert.innerText(), '读者回复中断');
  assert.equal(await page.locator('.muse article').count(), 0);
  await button('请桌宠读本章').click();
  await page.locator('.muse article').waitFor();
  assert.equal(await alert.count(), 0);
  await tab('角色');
  const question = label('问角色');
  const submit = button('发送给小林');
  const log = page.locator('.muse-log article');
  await question.fill('模拟失败');
  await submit.click();
  await alert.waitFor();
  assert.equal(await question.inputValue(), '模拟失败');
  assert.equal(await log.count(), 0);
  await question.fill('你在哪里？');
  await submit.click();
  await log.waitFor();
  assert.equal(await alert.count(), 0);
  assert.equal(await question.inputValue(), '');
  await question.fill('还会回去吗？');
  await submit.click();
  await log.nth(1).waitFor();
  assert.match(requests.at(-1).context, /你在哪里/);
  assert.doesNotMatch(requests.at(-1).context, /模拟失败/);
});
