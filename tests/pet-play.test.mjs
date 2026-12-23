import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { isolated } from './provider-loader.mjs';
const require = createRequire(import.meta.url);
const { chase, drawPlay, playTimes } = isolated('../app/lib/pet/play.ts');

test('追球轨迹 · 抛出、接球、回到原位，靠近顶部时限制跳跃高度', () => {
  const path = (t) => chase(t, 2, 0.86);
  assert.equal(path(0).travel, 0);
  assert.ok(path(0.125).ballY < path(0.325).ballY);
  assert.equal(path(0.5).travel, 1.7);
  assert.equal(path(0.5).ballX, 2);
  assert.equal(path(1).travel, 0);
  for (let i = 0; i <= 100; i++) {
    const point = chase(i / 100, 2, 0.08);
    assert.ok(point.hop <= 0.08);
    assert.ok(point.travel >= 0 && point.travel <= 1.7);
  }
});
test('关闭动画时每个动作都有静态图标，角色不位移、不旋转', () => {
  const pixels = [];
  const ctx = {
    canvas: { width: 224, height: 128 },
    fillRect(...rect) {
      pixels.push(rect);
    },
    clearRect() {
      pixels.length = 0;
    },
  };
  for (let form = 0; form < 4; form++)
    for (const play of Object.keys(playTimes)) {
      const pose = drawPlay(ctx, play, form, 0.3, -1, 2, 0.8, true);
      assert.deepEqual(pose, { x: 0, y: 0, angle: 0, squash: 0, flip: false });
      assert.ok(pixels.length > 0);
      const pattern = pixels.slice();
      drawPlay(ctx, play, form, 0.9, -1, 2, 0.8, true);
      assert.deepEqual(pixels, pattern);
    }
});
test(
  '桌宠互动 · 长按、互动菜单、四个专属动作、拖动、追球往返、写作和减少动态效果',
  { skip: !process.env.PLAYWRIGHT_MODULE, timeout: 60000 },
  async () => {
    const browser = await require(process.env.PLAYWRIGHT_MODULE).chromium.launch({
      channel: 'msedge',
      headless: true,
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.setDefaultTimeout(5000);
    const home = process.env.WRITING_FEATURES_TEST_URL || 'http://localhost:3000/';
    const data = {
      book: { title: '互动测试', genre: '测试', systemPrompt: '', maxWords: 5000000 },
      chapters: [
        {
          id: 1,
          no: 1,
          title: '测试',
          content: '一场雨。',
          status: '草稿',
          words: 4,
          time: '',
          location: '',
        },
      ],
      characters: [],
      knowledge: [],
      relations: [],
      outline: [],
      timeline: [],
      skills: [],
    };
    const payload = { activeBookId: 'pet', books: [{ id: 'pet', data }], libraryVersion: 1 };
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
    const pet = page.locator('.writing-pet-launcher');
    const menu = page.locator('.pm-pet-pop');
    const effect = page.locator('.ink-play-effects');
    const active = () => page.locator('.writing-pet').getAttribute('data-play');
    const position = () => page.evaluate(() => localStorage.getItem('mojing-pet-appearance'));
    const shots = process.env.PROVIDER_QA;
    async function shot(name) {
      if (shots)
        await page.screenshot({
          path: shots + '/interact-' + name + '.png',
          clip: { x: 1090, y: 710, width: 350, height: 250 },
        });
    }
    const rightClick = () => pet.click({ button: 'right' });
    async function start(name, kind) {
      await rightClick();
      await menu.getByRole('button', { name, exact: true }).click();
      await effect.waitFor();
      assert.equal(await active(), kind);
      assert.equal(await effect.evaluate((c) => getComputedStyle(c).pointerEvents), 'none');
    }
    const end = async () => {
      await page.clock.fastForward(3200);
      await effect.waitFor({ state: 'detached' });
      assert.equal(await active(), null);
    };
    try {
      if (shots) await mkdir(shots, { recursive: true });
      await page.addInitScript(() => {
        localStorage.setItem('magic-novel-writing-pet-enabled', '1');
        localStorage.setItem(
          'mojing-pet-appearance',
          JSON.stringify({ size: 96, position: { x: 1290, y: 820 } }),
        );
      });
      await page.clock.install({ time: new Date('2026-01-01T04:00:00Z') });
      await page.goto(home, { waitUntil: 'domcontentloaded' });
      await page.locator('.book-row strong').filter({ hasText: '互动测试' }).waitFor();
      await page.getByLabel('写作台', { exact: true }).click();
      const input = page.getByLabel('小说正文', { exact: true });
      await input.waitFor();
      await page.clock.pauseAt(new Date('2026-01-01T04:00:20Z'));
      const original = await pet.boundingBox();
      const stored = await position();
      const moveToPet = () =>
        page.mouse.move(original.x + original.width / 2, original.y + original.height / 2);
      await moveToPet();
      await page.mouse.down();
      await page.clock.runFor(480);
      await effect.waitFor();
      await page.mouse.up();
      await page.clock.runFor(580);
      assert.equal(await active(), 'pat');
      assert.equal(await pet.getAttribute('aria-expanded'), 'false');
      await shot('pat');
      await end();
      await pet.press('Shift+F10');
      await menu.waitFor();
      if (shots) await menu.screenshot({ path: shots + '/interact-menu.png' });
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      for (const [form, name] of ['墨幽', '字节猫', '校对机', '星墨鲸'].entries()) {
        await rightClick();
        await button('变身为' + name).click();
        await moveToPet();
        await page.clock.runFor(670);
        assert.equal(await pet.locator('canvas').getAttribute('data-pose'), 'greet');
        await shot('hello-' + form);
        await start(['偷吃标点', '扑蝴蝶', '节拍舞', '星空翻滚'][form], 'trick');
        await page.clock.runFor([650, 880, 700, 865][form]);
        assert.equal(await pet.locator('canvas').getAttribute('data-form'), String(form));
        await shot('trick-' + form);
        await end();
      }
      await start('喂星星糖', 'snack');
      await page.clock.runFor(490);
      await shot('snack');
      await end();
      await start('抛球', 'fetch');
      await page.clock.runFor(1300);
      assert.ok((await pet.boundingBox()).x < original.x - 65);
      await shot('fetch');
      await end();
      assert.deepEqual(await pet.boundingBox(), original);
      assert.equal(await position(), stored);
      assert.equal(await input.inputValue(), '一场雨。');
      await input.fill('一场雨。远处传来脚步声。');
      await page.clock.runFor(230);
      assert.ok(await input.evaluate((el) => document.activeElement === el));
      assert.equal(await pet.locator('canvas').getAttribute('data-pose'), 'typing');
      await shot('typing');
      await page.clock.runFor(850);
      assert.equal(await pet.locator('canvas').getAttribute('data-pose'), 'idle');
      await start('抛球', 'fetch');
      await page.clock.runFor(720);
      await input.click();
      await effect.waitFor({ state: 'detached' });
      assert.equal(await input.inputValue(), '一场雨。远处传来脚步声。');
      assert.deepEqual(await pet.boundingBox(), original);
      await moveToPet();
      await page.mouse.down();
      await page.mouse.move(56, 58, { steps: 5 });
      await page.clock.runFor(560);
      await page.mouse.up();
      assert.equal(await active(), null);
      assert.equal(await pet.getAttribute('aria-expanded'), 'false');
      const docked = await pet.boundingBox();
      assert.equal(docked.x, 8);
      await start('抛球', 'fetch');
      await page.clock.runFor(1200);
      assert.ok((await pet.boundingBox()).x > docked.x + 65);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.clock.runFor(120);
      await effect.waitFor({ state: 'detached' });
      await start('抛球', 'fetch');
      await page.clock.runFor(620);
      assert.deepEqual(await pet.boundingBox(), docked);
      await end();
      await pet.click();
      await button('收起小宠物').click();
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
