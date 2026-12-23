import { levels } from './bond';
import { drawPet, sprites, type Activity } from './sprites';
import { wordGroups } from './edit';

type Point = { x: number; y: number };
type Glyph = Point & { el: HTMLElement; label: string };
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));
const unit = (t: number) => clamp(t, 0, 1);
const ease = (t: number) => t * t * (3 - 2 * t);
function center(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// 只复制排版。正文始终保留在 textarea 里，直到作者确认修改。
function layout(input: HTMLTextAreaElement, start: number, end: number, replacement: string, spit: boolean) {
  const style = getComputedStyle(input);
  const mirror = document.createElement('div');
  mirror.className = 'ink-word-mirror';
  mirror.setAttribute('aria-hidden', 'true');
  Object.assign(mirror.style, {
    top: input.offsetTop + input.clientTop + 'px',
    left: input.offsetLeft + input.clientLeft + 'px',
    width: input.clientWidth + 'px',
    height: input.clientHeight + 'px',
    padding: style.padding,
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    wordSpacing: style.wordSpacing,
    whiteSpace: style.whiteSpace,
    overflowWrap: style.overflowWrap,
    wordBreak: style.wordBreak,
    textAlign: style.textAlign,
    textIndent: style.textIndent,
    tabSize: style.tabSize,
    color: style.color,
  });
  mirror.append(input.value.slice(0, start));
  const target = document.createElement('span');
  target.className = 'ink-word-target';
  const parts = wordGroups(replacement).map((chunk) => {
    const el = document.createElement('span');
    el.textContent = chunk;
    if (spit) el.style.visibility = 'hidden';
    target.appendChild(el);
    return el;
  });
  mirror.appendChild(target);
  mirror.append(input.value.slice(end) + '\u200b');
  input.insertAdjacentElement('afterend', mirror);
  mirror.scrollTop = input.scrollTop;
  mirror.scrollLeft = input.scrollLeft;
  const box = mirror.getBoundingClientRect();
  const viewport = input.closest('.editor-wrap')?.getBoundingClientRect();
  const top = Math.max(0, box.top, viewport?.top ?? 0),
    bottom = Math.min(innerHeight, box.bottom, viewport?.bottom ?? innerHeight);
  const visible = (r: DOMRect) =>
    r.width > 0 && r.bottom > top && r.top < bottom && r.right > box.left && r.left < box.right;
  if (!Array.from(target.getClientRects()).some(visible)) {
    const first = target.getBoundingClientRect();
    mirror.scrollTop += first.top - top - 40;
  }
  const glyphs: Glyph[] = [];
  for (const el of parts) {
    const rect = Array.from(el.getClientRects()).find(visible);
    if (rect && el.textContent?.trim()) glyphs.push({ ...center(rect), el, label: el.textContent.trim() });
    else if (spit) el.style.visibility = 'visible';
  }
  input.classList.add('ink-words-masked');
  return { mirror, glyphs, font: style.font || style.fontSize + ' ' + style.fontFamily, color: style.color };
}

// 独立透明画布不截获选区和按键，不为单字创建独立定时器。
function surface(form: number, size: number, skin: number, gear: number) {
  const layer = document.createElement('canvas');
  layer.className = 'ink-word-flight';
  layer.setAttribute('aria-hidden', 'true');
  layer.width = innerWidth;
  layer.height = innerHeight;
  const ctx = layer.getContext('2d');
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = size;
  const ink = sprite.getContext('2d');
  if (!ink || !ctx) return;
  document.body.appendChild(layer);
  const model = sprites[form];
  const [p, l, , d, r, a] = levels[skin]?.palette ?? model.palette;
  const accents = [p, a, r, l];
  const mouth = (pos: Point) => ({ x: pos.x + size * [0, -0.1, -0.05, -0.34][form], y: pos.y + size * 0.09 });
  function clear() {
    ctx!.clearRect(0, 0, layer.width, layer.height);
  }
  const actor = (pos: Point, pose: Activity, tick: number, full = 0) => {
    drawPet(ink, form, pose, Math.floor(tick / 100), 0, skin, gear);
    const w = size * (1 + full * 0.18),
      h = size * (1 - full * 0.04);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sprite, Math.round(pos.x - w / 2), Math.round(pos.y - h / 2), w, h);
    if (pose === 'digest') {
      ctx.fillStyle = a;
      for (let i = 0; i < 3; i++)
        ctx.fillRect(pos.x + (i - 1) * 9, pos.y - size * 0.48 - 3 * Math.sin(tick / 140 + i), 5, 5);
    }
  };
  const fly = (
    label: string,
    from: Point,
    to: Point,
    t: number,
    spit: boolean,
    index: number,
    color: string,
    font: string,
  ) => {
    const near = spit ? 1 - t : t;
    const bend = Math.sin(Math.PI * t);
    const x = from.x + (to.x - from.x) * t + bend * (index % 2 ? 7 : -7);
    const y =
      from.y + (to.y - from.y) * t - bend * Math.min(38 + (index % 4) * 12, Math.min(from.y, to.y) - 5);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(near * (index % 2 ? 1 : -1) * 1.6);
    const scale = 1 - 0.62 * near;
    ctx.scale(scale, scale);
    ctx.fillStyle = near > 0.3 ? d : color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font;
    if (near < 0.78) ctx.fillText(label, 0, 0, 52);
    for (let k = 0; k < 3; k++) {
      const angle = index + near * 6.28 + k * 2.1;
      const radius = (5 + near * 10) * bend;
      ctx.fillStyle = accents[(index + k) % 4];
      ctx.globalAlpha = bend;
      ctx.fillRect(Math.cos(angle) * radius, Math.sin(angle) * radius, 3 + near * 5, 3 + near * 5);
    }
    ctx.restore();
  };
  return { layer, clear, actor, fly, mouth };
}

function beside(at: Point, size: number) {
  const gap = size * 0.68 + 15;
  return {
    x: clamp(at.x + (at.x < innerWidth * 0.56 ? gap : -gap), size * 0.6, innerWidth - size * 0.6),
    y: clamp(at.y + (at.y > size * 1.5 ? -1 : 1) * size * 0.69, size * 0.56, innerHeight - size * 0.56),
  };
}

export function wordStage(
  input: HTMLTextAreaElement,
  button: HTMLButtonElement,
  form: number,
  start: number,
  end: number,
  signal: AbortSignal,
) {
  const home = button.getBoundingClientRect();
  const size = Math.round(clamp(home.width, 56, 102));
  const screen = surface(form, size, Number(button.dataset.skin) || 0, Number(button.dataset.gear) || 0);
  if (!screen) return;
  const origin = center(home);
  let point = origin;
  let frame = 0;
  let stopped = false;
  let mirror: HTMLDivElement | undefined;
  let resolveStep: (() => void) | undefined;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const scroll = input.scrollTop;
  const finish = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    mirror?.remove();
    input.classList.remove('ink-words-masked');
    button.parentElement?.classList.remove('ink-pet-away');
    screen.layer.remove();
    input.removeEventListener('input', finish);
    input.removeEventListener('compositionstart', finish);
    input.removeEventListener('scroll', checkScroll);
    window.removeEventListener('resize', finish);
    document.removeEventListener('visibilitychange', finish);
    reduce.removeEventListener('change', finish);
    signal.removeEventListener('abort', finish);
    resolveStep?.();
  };
  function checkScroll() {
    if (input.scrollTop !== scroll) finish();
  }
  input.addEventListener('input', finish);
  input.addEventListener('compositionstart', finish);
  input.addEventListener('scroll', checkScroll);
  window.addEventListener('resize', finish);
  document.addEventListener('visibilitychange', finish);
  reduce.addEventListener('change', finish);
  signal.addEventListener('abort', finish, { once: true });
  function run(ms: number, paint: (t: number, now: number) => void) {
    if (stopped) return Promise.resolve();
    cancelAnimationFrame(frame);
    return new Promise<void>((resolve) => {
      resolveStep = resolve;
      const from = performance.now();
      const step = (now: number) => {
        if (stopped) return;
        const t = unit((now - from) / ms);
        screen!.clear();
        paint(t, now);
        if (t < 1) frame = requestAnimationFrame(step);
        else {
          resolveStep = undefined;
          resolve();
        }
      };
      step(from);
    });
  }
  async function animate(text: string, spit: boolean) {
    if (stopped) return;
    mirror?.remove();
    input.classList.remove('ink-words-masked');
    const line = layout(input, start, end, text, spit);
    mirror = line.mirror;
    if (!line.glyphs.length) {
      finish();
      return;
    }
    button.parentElement?.classList.add('ink-pet-away');
    screen!.layer.dataset.phase = spit ? 'spit' : 'swallow';
    const to = beside(line.glyphs.at(-1)!, size);
    const prev = point;
    if (!spit) line.glyphs.reverse();
    const spans = line.glyphs;
    const rect = line.mirror.getBoundingClientRect();
    const lead = spit ? 0.1 : 0.24;
    await run(Math.min(2250, 930 + spans.length * 15), (t, now) => {
      const shift = mirror!.getBoundingClientRect();
      const dx = shift.left - rect.left,
        dy = shift.top - rect.top;
      const move = ease(unit(t / lead));
      point = {
        x: prev.x + (to.x + dx - prev.x) * move,
        y: prev.y + (to.y + dy - prev.y) * move - Math.sin(move * Math.PI) * 28,
      };
      const amount = unit((t - lead) / (1 - lead));
      screen!.actor(point, t < lead ? 'thinking' : spit ? 'spit' : 'gulp', now, spit ? 1 - amount : amount);
      spans.forEach((g, i) => {
        const u = (amount - (0.62 * i) / Math.max(1, spans.length - 1)) / 0.36;
        if (u < 0) return;
        g.el.style.visibility = spit && u >= 1 ? 'visible' : 'hidden';
        if (u >= 1) return;
        const page = { x: g.x + dx, y: g.y + dy };
        const mouth = screen!.mouth(point);
        screen!.fly(
          g.label,
          spit ? mouth : page,
          spit ? page : mouth,
          spit ? 1 - (1 - u) ** 2 : u * u,
          spit,
          i,
          line.color,
          line.font,
        );
      });
    });
  }
  const digest = () => {
    if (stopped) return;
    screen.layer.dataset.phase = 'digest';
    const wait = (now: number) => {
      if (stopped) return;
      screen.clear();
      screen.actor(point, 'digest', now, 1);
      frame = requestAnimationFrame(wait);
    };
    frame = requestAnimationFrame(wait);
  };
  async function back() {
    if (stopped) return;
    const dest = center(button.getBoundingClientRect());
    await run(360, (t, now) => {
      const u = ease(t);
      screen!.actor(
        {
          x: point.x + (dest.x - point.x) * u,
          y: point.y + (dest.y - point.y) * u - 24 * Math.sin(t * Math.PI),
        },
        'complete',
        now,
      );
    });
  }
  return { animate, digest, back, finish };
}

// 续写沿用原有流式请求，从已经到达正文的增量取样，飞向随排版移动的光标。
export function streamWords(input: HTMLTextAreaElement, button: HTMLButtonElement, form: number) {
  const cursor = input.parentElement?.querySelector<HTMLElement>('.stream-cursor');
  if (!cursor) return;
  const size = Math.round(clamp(button.offsetWidth, 56, 96));
  const screen = surface(form, size, Number(button.dataset.skin) || 0, Number(button.dataset.gear) || 0);
  if (!screen) return;
  const style = getComputedStyle(input);
  const color = style.color,
    font = style.font || style.fontSize + ' ' + style.fontFamily;
  const home = center(button.getBoundingClientRect());
  const letters: { at: number; text: string; index: number }[] = [];
  const scrollArea = input.closest<HTMLElement>('.editor-wrap');
  let follow = true;
  const releaseFollow = () => {
    follow = false;
  };
  scrollArea?.addEventListener('wheel', releaseFollow, { passive: true });
  scrollArea?.addEventListener('pointerdown', releaseFollow);
  let last = input.value.length;
  let frame = 0;
  let sample = 0;
  let pos = home;
  screen.layer.dataset.phase = 'stream';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const stop = () => {
    cancelAnimationFrame(frame);
    screen.layer.remove();
    button.parentElement?.classList.remove('ink-pet-away');
    document.removeEventListener('visibilitychange', stop);
    window.removeEventListener('resize', stop);
    reduce.removeEventListener('change', stop);
    scrollArea?.removeEventListener('wheel', releaseFollow);
    scrollArea?.removeEventListener('pointerdown', releaseFollow);
  };
  function draw(now: number) {
    frame = requestAnimationFrame(draw);
    if (now - sample < 45) return;
    sample = now;
    screen!.clear();
    const viewport = scrollArea?.getBoundingClientRect();
    let box = cursor!.getBoundingClientRect();
    if (follow && viewport && scrollArea && input.value.length > last && box.top > viewport.bottom - 38) {
      scrollArea.scrollTop += box.top - viewport.bottom + 74;
      box = cursor!.getBoundingClientRect();
    }
    const writing = input.getBoundingClientRect();
    const at = { x: box.left, y: box.top - 7 };
    if (
      !cursor!.isConnected ||
      at.y < Math.max(0, writing.top, viewport?.top ?? 0) ||
      at.y > Math.min(innerHeight, writing.bottom, viewport?.bottom ?? innerHeight)
    ) {
      button.parentElement?.classList.remove('ink-pet-away');
      return;
    }
    if (input.value.length > last) {
      const part = input.value.slice(last).trim();
      last = input.value.length;
      if (part) letters.push({ at: now, text: Array.from(part).slice(-3).join(''), index: last });
    }
    while (letters.length && now - letters[0].at > 350) letters.shift();
    const target = beside(at, size);
    // 尽量在下一行的空白处吐字，避免盖住刚写好的句子。
    if (at.y + size < (viewport?.bottom ?? innerHeight)) target.y = at.y + size * 0.68;
    pos = { x: pos.x + (target.x - pos.x) * 0.34, y: pos.y + (target.y - pos.y) * 0.34 };
    button.parentElement?.classList.add('ink-pet-away');
    screen!.actor(pos, letters.length ? 'spit' : 'thinking', now);
    for (const ch of letters) {
      const t = (now - ch.at) / 350;
      screen!.fly(ch.text, screen!.mouth(pos), at, t, true, ch.index, color, font);
    }
  }
  frame = requestAnimationFrame(draw);
  document.addEventListener('visibilitychange', stop);
  window.addEventListener('resize', stop);
  reduce.addEventListener('change', stop);
  return stop;
}
