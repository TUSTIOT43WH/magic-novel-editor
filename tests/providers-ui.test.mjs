import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
const require = createRequire(import.meta.url);
test(
  '供应商界面 · 保存两个独立账号、切换、状态保留、编辑地址、语音和桌宠指令',
  { skip: !process.env.PLAYWRIGHT_MODULE, timeout: 90000 },
  async () => {
    const browser = await require(process.env.PLAYWRIGHT_MODULE).chromium.launch({
      channel: 'msedge',
      headless: true,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 930 } });
    page.setDefaultTimeout(7000);
    const home = process.env.WRITING_FEATURES_TEST_URL || 'http://localhost:3000/';
    const errors = [],
      writes = [],
      requests = [];
    const audio = [];
    const testImages = [];
    const data = {
      book: { title: '测试项目', genre: '测试', systemPrompt: '系统提示', maxWords: 5000000 },
      chapters: [
        { id: 1, no: 1, title: '试写', content: '原文片段', status: '草稿', words: 4, time: '', location: '' },
      ],
      characters: [],
      knowledge: [],
      relations: [],
      outline: [],
      timeline: [],
      skills: [],
    };
    const payload = { activeBookId: 'qa', books: [{ id: 'qa', data }], libraryVersion: 1 };
    const btn = (s) => page.getByRole('button', { name: s, exact: true });
    const field = (s) => page.getByLabel(s, { exact: true });
    const shot = async (name) => {
      if (process.env.PROVIDER_QA) {
        await mkdir(process.env.PROVIDER_QA, { recursive: true });
        await page.screenshot({ path: process.env.PROVIDER_QA + '/' + name + '.png' });
      }
    };
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== new URL(home).origin) return route.abort();
      if (url.pathname === '/api/workspace') {
        if (req.method() !== 'GET') writes.push(req.postData());
        return route.fulfill({ json: req.method() === 'GET' ? { payload } : { ok: true } });
      }
      if (url.pathname === '/api/book-covers') {
        testImages.push(req.postDataJSON());
        return route.fulfill({
          json: {
            dataUrl:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9l8AAAAASUVORK5CYII=',
          },
        });
      }
      if (url.pathname === '/api/embeddings') {
        errors.push('不得自动调用专用模型');
        return route.abort();
      }
      if (url.pathname === '/api/providers/audio') {
        const form = await new Response(req.postDataBuffer(), {
          headers: { 'content-type': req.headers()['content-type'] },
        }).formData();
        const wav = form.get('file');
        audio.push({
          connection: JSON.parse(form.get('connection')),
          wave: new DataView(await wav.arrayBuffer()),
        });
        return route.fulfill({ json: { text: '测试音频已接收' } });
      }
      if (url.pathname === '/api/providers') {
        const b = req.postDataJSON();
        if (b.action === 'list') return route.fulfill({ status: 502, json: { error: '暂时无法读取模型目录' } });
        return route.fulfill({
          json: { report: { at: Date.now(), model: b.connection.model, elapsed: 25, tools: '通过' } },
        });
      }
      if (url.pathname === '/api/generate') {
        requests.push(req.postDataJSON());
        return route.fulfill({ json: { content: '章节正文' } });
      }
      return route.continue();
    });
    try {
      await page.goto(home, { waitUntil: 'domcontentloaded' });
      await page.locator('.book-row strong').filter({ hasText: '测试项目' }).waitFor();
      await field('作品设置').click();
      await btn('Embedding 检索').click();
      await btn('阿里云百炼 · 通义千问').click();
      assert.equal(await field('Embedding预设模型').inputValue(), 'text-embedding-v4');
      await field('Embedding API Key').fill('test-service-deleted');
      await page.locator('.pm-service-dialog select').first().selectOption('1');
      assert.equal(await field('Embedding API Key').inputValue(), '');
      await page.getByPlaceholder('仅填写 WorkspaceId').fill('test-space');
      await field('Embedding API Key').fill('test-service-vectors');
      await field('在本机记住密钥').check();
      await btn('保存并启用').click();
      await btn('智谱 GLM').click();
      await field('Embedding API Key').fill('test-service-alt');
      await btn('保存并启用').click();
      await btn('切换').click();
      await page.locator('.pm-active h3').filter({ hasText: 'text-embedding-v4' }).waitFor();
      await shot('vectors');
      await btn('图片生成').click();
      await btn('阿里云百炼 · 通义千问').click();
      await page.getByPlaceholder('仅填写 WorkspaceId').waitFor();
      await btn('取消').click();
      await btn('火山方舟 · 豆包').click();
      assert.equal(await field('图片预设模型').inputValue(), 'doubao-seedream-5-5-261028');
      await field('图片 API Key').fill('test-service-image');
      await shot('image-dialog');
      await btn('保存并启用').click();
      await page.getByRole('status').filter({ hasText: '图片连接已启用' }).waitFor();
      await shot('images');
      await btn('测试图片连接').click();
      await btn('确认生成测试图').waitFor();
      await btn('取消').click();
      assert.equal(testImages.length, 0);
      await btn('测试图片连接').click();
      await btn('确认生成测试图').click();
      await page.getByRole('img', { name: '图片服务测试结果' }).waitFor();
      assert.equal(testImages.length, 1);
      assert.equal(testImages[0].connection.apiKey, 'test-service-image');
      assert.equal(testImages[0].connection.apiUrl, 'https://ark.cn-beijing.volces.com/api/v3/images/generations');
      assert.doesNotMatch(testImages[0].prompt, /测试项目|原文片段/);
      const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('magic-novel.providers.v3')));
      assert.equal(prefs.services.length, 3);
      const active = prefs.services.find((p) => p.id === prefs.selectedService.embedding);
      assert.equal(active.apiUrl, 'https://test-space.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/embeddings');
      assert.equal(active.apiKey, 'test-service-vectors');
      assert.doesNotMatch(JSON.stringify(prefs), /test-service-(alt|image|deleted)/);
      await btn('Embedding 检索').click();
      await page
        .locator('article')
        .filter({ hasText: 'embedding-3' })
        .getByRole('button', { name: '删除' })
        .click();
      await btn('确认删除').click();
      assert.equal(await page.locator('.pm-service .pm-card').count(), 1);
      await btn('供应商管理').click();
      await btn('DeepSeek').click();
      await field('API Key').fill('only-test-secret1');
      await field('在本机记住密钥、附加参数和模型缓存').check();
      await btn('刷新模型列表').click();
      await page.getByText('暂时无法读取模型目录').waitFor();
      await btn('收藏模型').click();
      await btn('测试连接').click();
      await page.getByText(/文本连接成功/).waitFor();
      await shot('config');
      await btn('保存并启用').click();
      await btn('＋ 添加供应商').click();
      await shot('directory');
      await field('供应商配置').getByRole('button', { name: 'DeepSeek' }).click();
      assert.equal(await field('API Key').inputValue(), '');
      await field('API Key').fill('only-test-secret2');
      await field('模型').selectOption('deepseek-v4-pro');
      await btn('保存').click();
      await btn('切换').click();
      await shot('profiles');
      await btn('模型分配').click();
      await btn('高级模式').click();
      await field('章节总结供应商').selectOption({ label: 'DeepSeek 2' });
      await field('章节总结模型').selectOption('deepseek-v4-pro');
      await shot('tasks');
      await btn('桌宠与语音').click();
      await field('当前音色绑定').selectOption('2');
      const petVoice = field('CRT · 校对机音色');
      await petVoice.fill('浏览器音色三');
      await btn('＋ 自定义语音服务').click();
      await field('语音用途').selectOption('tts');
      await field('API Base URL').fill('https://speech.invalid/v1');
      await field('API Key').fill('only-test-secret3');
      await field('语音模型 ID').fill('test-voice');
      await btn('保存').click();
      assert.equal(
        await field('语音识别供应商').locator('option').filter({ hasText: '自定义语音接口' }).count(),
        0,
      );
      const speech = field('语音合成供应商');
      await speech.selectOption({ label: '自定义语音接口' });
      assert.equal(await petVoice.inputValue(), '');
      await petVoice.fill('cloud-voice-c');
      await speech.selectOption('');
      assert.equal(await petVoice.inputValue(), '浏览器音色三');
      await speech.selectOption({ label: '自定义语音接口' });
      assert.equal(await petVoice.inputValue(), 'cloud-voice-c');
      await speech.selectOption({ label: 'DeepSeek' });
      await petVoice.selectOption('tide');
      await field('语音识别供应商').selectOption({ label: 'DeepSeek 2' });
      assert.equal(await field('识别语言').inputValue(), 'auto');
      await btn('测试语音识别').click();
      // 使用浏览器虚拟音源，等待形成一段可解码的录音，不访问物理麦克风。
      await page.waitForTimeout(950);
      await btn('结束录音').click();
      await page.getByText('测试音频已接收').waitFor();
      assert.equal(audio.length, 1);
      assert.equal(audio[0].connection.apiKey, 'only-test-secret2');
      assert.equal(audio[0].wave.getUint32(24, true), 16000);
      assert.ok(audio[0].wave.byteLength > 44);
      await shot('voice');
      if (process.env.PROVIDER_QA)
        await page.locator('.pm-manager .ink-forms').screenshot({ path: process.env.PROVIDER_QA + '/forms.png' });
      await btn('开启桌宠').click();
      await btn('打开写作小宠物').click();
      await btn('停用小宠物').click();
      await btn('供应商管理').click();
      await page.locator('.pm-active').getByRole('button', { name: '编辑' }).click();
      await page.locator('.pm-dialog summary').click();
      await field('API Base URL').fill('https://relay.invalid/v1');
      assert.equal(await field('API Key').inputValue(), '');
      await btn('关闭配置').click();
      await field('写作台').click();
      const input = field('剧情意图');
      await input.fill('一场雨');
      await field('写作模型').selectOption({ label: 'DeepSeek · deepseek-flash' });
      assert.equal(await input.inputValue(), '一场雨');
      assert.match(await page.locator('.manuscript-input').inputValue(), /原文片段/);
      await page.locator('.generate').click();
      await page.getByText('AI 草稿已生成', { exact: true }).waitFor();
      assert.equal(requests.at(-1).connection.apiKey, 'only-test-secret1');
      await btn('AI 优化总结').click();
      await page
        .locator('.chapter-summary')
        .getByText(/已锁定/)
        .waitFor();
      assert.equal(requests.at(-1).task, 'summary');
      assert.equal(requests.at(-1).connection.apiKey, 'only-test-secret2');
      assert.equal(requests.at(-1).connection.model, 'deepseek-v4-pro');
      await btn('启用写作小宠物').click();
      await field('想问的问题').fill('现在用的是什么模型？');
      await btn('发送问题').click();
      await page
        .locator('.writing-pet-reply')
        .getByText(/deepseek-flash/)
        .waitFor();
      await field('想问的问题').fill('以后章节总结用便宜一点的模型。');
      await btn('发送问题').click();
      await page.locator('.pm-pet-options button').first().click();
      await page.locator('.writing-pet-launcher').click({ button: 'right' });
      await page.locator('.pm-pet-pop summary').hover();
      await page.locator('.pm-pet-pop').getByText('收藏模型').waitFor();
      const menu = page.locator('.pm-pet-pop');
      await menu.getByRole('button', { name: '变身为星墨鲸' }).click();
      const pet = page.locator('.writing-pet-launcher');
      const canvas = pet.locator('canvas');
      assert.equal(await canvas.getAttribute('data-form'), '3');
      const signatures = new Set();
      for (const [i, name] of ['墨幽', '字节猫', '校对机', '星墨鲸'].entries()) {
        await btn('切换精灵形态').click();
        await page
          .locator('.writing-pet-panel')
          .getByRole('button', { name: '变身为' + name })
          .click();
        assert.equal(await canvas.getAttribute('data-form'), String(i));
        const pixels = await canvas.evaluate((c) => {
          const a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          return [c.toDataURL(), a.filter((n, j) => j % 4 === 3 && n > 0).length];
        });
        assert.ok(pixels[1] > 200 && pixels[1] < 64 * 64);
        signatures.add(pixels[0]);
      }
      assert.equal(signatures.size, 4);
      await btn('收起小宠物').click();
      const box = await pet.boundingBox();
      assert.equal(box.width, 64);
      await page.mouse.move(box.x + 32, box.y + 32);
      await page.mouse.down();
      await page.mouse.move(54, 60, { steps: 7 });
      await page.mouse.up();
      await btn('打开写作小宠物').click();
      await page.locator('.writing-pet-panel').getByText('外观与语音').click();
      const slider = field('小宠物大小');
      await slider.press('End');
      assert.equal((await pet.boundingBox()).width, 144);
      const panel = await page.locator('.writing-pet-panel').boundingBox();
      assert.ok(panel.x >= 0 && panel.y >= 0 && panel.y + panel.height <= 930);
      const scene = await page.locator('.writing-pet > .ink-scenery').boundingBox();
      assert.ok(scene.x >= 0 && scene.y >= 0 && scene.x + scene.width <= 1440 && scene.y + scene.height <= 930);
      await shot('pet-move');
      await btn('收起小宠物').click({ trial: true });
      await slider.press('Home');
      assert.equal((await pet.boundingBox()).width, 40);
      await page.locator('.writing-pet-panel').getByRole('button', { name: '连贯性审校' }).click();
      await page.locator('.writer-agent-float').waitFor();
      await page.getByTitle('收起悬浮助手').click();
      await page.locator('.writer-agent-float').waitFor({ state: 'detached' });
      await btn('打开写作小宠物').click();
      await btn('停用小宠物').click();
      await page.locator('.writer-agent-launchers').waitFor();
      assert.doesNotMatch(writes.join(' '), /test-service-/);

      assert.equal(requests.length, 2);
      assert.doesNotMatch(writes.join(' '), /only-test-secret/);
      const stored = await page.evaluate(() => localStorage.getItem('magic-novel.providers.v3'));
      assert.match(stored, /only-test-secret1/);
      assert.doesNotMatch(stored, /only-test-secret[23]/);
      assert.deepEqual(errors, []);
    } finally {
      await shot('end');
      await browser.close();
    }
  },
);
