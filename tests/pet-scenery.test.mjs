import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { isolated } from './provider-loader.mjs';
const require = createRequire(import.meta.url);
const { localHour, scenePhase, skyAt } = isolated('../app/lib/pet/scenery.ts');

test('本地时段边界、跨午夜调色和渐变', () => {
  assert.equal(localHour(new Date(2026, 0, 1, 5, 30)), 5.5);
  assert.deepEqual([0, 4.99, 5, 7.99, 8, 16.99, 17, 18.99, 19, 23.99].map(scenePhase), [
    'night',
    'night',
    'dawn',
    'dawn',
    'day',
    'day',
    'dusk',
    'dusk',
    'night',
    'night',
  ]);
  assert.deepEqual(skyAt(23.99), skyAt(0));
  assert.equal(skyAt(12).dark, 0);
  assert.ok(skyAt(19).dark > 0 && skyAt(19).dark < 1);
  for (let m = 0; m < 1440; m++) assert.ok(skyAt(m / 60).colors.every((x) => /^#[0-9a-f]{6}$/.test(x)));
});

test(
  '桌宠布景 · 预览隔离、时间同步、鼠标穿透、静态模式和偏好记忆',
  { skip: !process.env.PLAYWRIGHT_MODULE, timeout: 60000 },
  async () => {
    const browser = await require(process.env.PLAYWRIGHT_MODULE).chromium.launch({
      channel: 'msedge',
      headless: true,
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(6500);
    const home = process.env.WRITING_FEATURES_TEST_URL || 'http://localhost:3000/';
    const data = {
      book: { title: '场景测试', genre: '测试', systemPrompt: '', maxWords: 5000000 },
      chapters: [{ id: 1, no: 1, title: '测试', content: '', status: '草稿', words: 0, time: '', location: '' }],
      characters: [],
      knowledge: [],
      relations: [],
      outline: [],
      timeline: [],
      skills: [],
    };
    const payload = { activeBookId: 'test', books: [{ id: 'test', data }], libraryVersion: 1 };
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== new URL(home).origin) return route.abort();
      if (url.pathname === '/api/workspace')
        return route.fulfill({ json: req.method() === 'GET' ? { payload } : { ok: true } });
      if (url.pathname.startsWith('/api/')) {
        errors.push(url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const target = page.locator('.writing-pet > .ink-scenery');
    const launcher = page.locator('.writing-pet-launcher');
    const formGroup = page.locator('.pm-manager .ink-forms');
    const shots = process.env.PROVIDER_QA;
    const at = (h, m = 0) => new Date(Date.UTC(2026, 5, 1, h - 8, m));
    try {
      if (shots) await mkdir(shots, { recursive: true });
      await page.clock.install({ time: at(6, 30) });
      await page.goto(home, { waitUntil: 'domcontentloaded' });
      await page.locator('.book-row strong').filter({ hasText: '场景测试' }).waitFor();
      await page.getByLabel('作品设置', { exact: true }).click();
      await button('桌宠与语音').click();
      await button('开启桌宠').click();
      await target.waitFor();
      assert.equal(await target.getAttribute('data-phase'), 'dawn');
      const preview = page.getByLabel('时段预览');
      for (const [index, phase] of ['dawn', 'day', 'dusk', 'night'].entries()) {
        await preview.selectOption({ index: index + 1 });
        await formGroup
          .locator('[data-phase="' + phase + '"]')
          .first()
          .waitFor();
        assert.equal(await formGroup.locator('[data-phase="' + phase + '"]').count(), 4);
        assert.equal(await target.getAttribute('data-phase'), 'dawn');
        if (shots) await formGroup.screenshot({ path: shots + '/pet-' + phase + '.png' });
      }
      await preview.selectOption({ index: 0 });
      const sig = () => target.evaluate((c) => c.toDataURL());
      const pixels = new Set();
      for (const [i, name] of ['墨幽', '字节猫', '校对机', '星墨鲸'].entries()) {
        await button('变身为' + name).click();
        if (i) await page.clock.fastForward([0, 7, 5, 4][i] * 60 * 60 * 1000);
        await page.locator('.writing-pet > [data-phase="' + ['dawn', 'day', 'dusk', 'night'][i] + '"]').waitFor();
        assert.equal(await target.getAttribute('data-form'), String(i));
        pixels.add(await sig());
        const b = await launcher.boundingBox();
        if (shots)
          await page.screenshot({
            path: shots + '/pet-floating-' + i + '.png',
            clip: { x: b.x - 28, y: b.y - 28, width: 108, height: 108 },
          });
      }
      assert.equal(pixels.size, 4);
      assert.equal(await target.evaluate((c) => getComputedStyle(c).pointerEvents), 'none');
      assert.equal(
        await launcher.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return document.elementFromPoint(x + width / 2, y + height / 2) === el;
        }),
        true,
      );
      await button('打开写作小宠物').click();
      await page.locator('.writing-pet-preferences summary').click();
      await page.getByLabel('宠物动画', { exact: true }).uncheck();
      await page.clock.pauseAt(at(22, 31));
      const still = await sig();
      await page.clock.fastForward(1200);
      assert.equal(await sig(), still);
      await page.clock.fastForward(9 * 60 * 60 * 1000);
      assert.equal(await target.getAttribute('data-phase'), 'dawn');
      assert.notEqual(await sig(), still);
      await page.clock.resume();
      await page.getByLabel('随时间变化的背景装饰').uncheck();
      assert.equal(await target.count(), 0);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await button('打开写作小宠物').click();
      await page.locator('.writing-pet-preferences summary').click();
      assert.equal(await target.count(), 0);
      await page.getByLabel('随时间变化的背景装饰').check();
      await target.waitFor();
      assert.equal(await target.getAttribute('data-form'), '3');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
