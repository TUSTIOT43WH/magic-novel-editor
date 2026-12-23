// 宠物和布景分层绘制。布景采用 48 行像素，中央留给角色，较宽的预览图向左右延伸。
export const sceneTimes = [
  { label: '清晨', hour: 6.5 },
  { label: '白天', hour: 13 },
  { label: '黄昏', hour: 18 },
  { label: '夜晚', hour: 22 },
];

export function localHour(date: Date) {
  return date.getHours() + date.getMinutes() / 60;
}

export function scenePhase(hour: number) {
  if (hour < 5 || hour >= 19) return 'night';
  if (hour < 8) return 'dawn';
  if (hour < 17) return 'day';
  return 'dusk';
}

// 相邻时段的颜色在交界处渐变。夜间的天空与星星跨过午夜保持连续。
const palettes = [
  ['#a29cde', '#ffcad6', '#ffebbd', '#fff1e9', '#bd8bbc', '#86639b'],
  ['#52b6ed', '#9ae1fa', '#fffad4', '#ffffff', '#72bad6', '#4686b8'],
  ['#7959ae', '#ff9196', '#ffd085', '#ffe7c7', '#bd6590', '#633b83'],
  ['#161639', '#373174', '#9770bf', '#c5bdfc', '#554691', '#29204f'],
];
const stops = [
  [0, 3],
  [4.5, 3],
  [5.75, 0],
  [7.25, 0],
  [9, 1],
  [16, 1],
  [17.75, 2],
  [18.25, 2],
  [19.75, 3],
  [24, 3],
];
function blend(from: string, to: string, t: number) {
  if (from === to || t === 0) return from;
  const a = parseInt(from.slice(1), 16),
    b = parseInt(to.slice(1), 16);
  const channel = (shift: number) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return '#' + (channel(16) * 65536 + channel(8) * 256 + channel(0)).toString(16).padStart(6, '0');
}
export function skyAt(hour: number) {
  const i = stops.findIndex(([time]) => hour <= time);
  const [end, b] = stops[i],
    [start, a] = stops[Math.max(0, i - 1)];
  const t = (hour - start) / (end - start || 1);
  const colors = palettes[a].map((color, index) => blend(color, palettes[b][index], t));
  return { colors, dark: (a === 3 ? 1 - t : 0) + (b === 3 ? t : 0) };
}

export function drawScenery(
  ctx: CanvasRenderingContext2D,
  form: number,
  hour: number,
  frame: number,
  wide = false,
) {
  const w = ctx.canvas.width,
    half = Math.floor(w / 2);
  const { colors, dark } = skyAt(hour);
  const [sky, mid, light, cloud, far, near] = colors;
  const tint = ['#ff82bd', '#42eacb', '#ff8a42', '#9266ff'][form];
  const phase = scenePhase(hour);
  const night = phase === 'night';
  const time = frame * 0.11;
  const edge = wide ? half + 1 : 27;
  const rect = (x: number, y: number, width: number, height: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x), Math.round(y), width, height);
  };
  function disc(x: number, y: number, r: number, color: string) {
    for (let i = -r; i <= r; i++) {
      const span = Math.round(Math.sqrt((r + 0.1) ** 2 - i ** 2));
      rect(x - span, y + i, 2 * span + 1, 1, color);
    }
  }
  function sparkle(x: number, y: number, color: string, long: boolean) {
    rect(x, y, 1, 1, color);
    if (long) {
      rect(x - 1, y, 3, 1, color);
      rect(x, y - 1, 1, 3, color);
      rect(x, y, 1, 1, '#fff');
    }
  }
  function puff(x: number, y: number, c: string) {
    rect(x - 6, y, 14, 1, c);
    rect(x - 4, y - 1, 10, 1, c);
    rect(x - 2, y - 2, 5, 1, c);
    rect(x - 1, y - 3, 3, 1, c);
  }
  ctx.save();
  ctx.clearRect(0, 0, w, 48);
  ctx.translate(half, 0);
  const gradient = ctx.createLinearGradient(0, 1, 0, 36);
  gradient.addColorStop(0, blend(sky, tint, 0.12));
  gradient.addColorStop(0.65, blend(mid, tint, 0.17));
  gradient.addColorStop(1, light);
  ctx.fillStyle = gradient;
  ctx.fillRect(-half, 0, w, wide ? 48 : 39);
  if (!wide) {
    // 常驻桌宠周围只留一层柔光，四角透明，没有卡片边框。
    ctx.save();
    ctx.scale(1, 0.79);
    ctx.globalCompositeOperation = 'destination-in';
    const fade = ctx.createRadialGradient(0, 31, 6, 0, 31, 30);
    fade.addColorStop(0, '#000');
    fade.addColorStop(0.48, '#000c');
    fade.addColorStop(1, '#0000');
    ctx.fillStyle = fade;
    ctx.fillRect(-half, 0, w, 64);
    ctx.restore();
  }
  if (dark > 0) {
    ctx.globalAlpha = dark;
    for (let i = 0; i < (wide ? 44 : 14); i++) {
      const sx = ((i * 37 + 7) % (edge * 2 - 4)) - edge + 2,
        sy = ((i * 13 + 3) % 27) + 2;
      sparkle(sx, sy, i % 3 ? '#fff7d8' : '#94deff', i % 3 === 0 && Math.sin(time * 1.9 + i) > 0.45);
    }
    ctx.globalAlpha = 1;
  }
  // 日月避开中心的角色轮廓，清晨和白天在左侧，晚霞和月牙在右侧。
  const progress = night ? ((hour + 5) % 24) / 10 : (hour - 5) / 14;
  const arc = Math.sin(progress * Math.PI);
  const sunX =
    (night || phase === 'dusk' ? 1 : -1) *
    Math.round(wide ? Math.min(edge - 8, Math.max(21, edge * (0.72 - 0.19 * arc))) : 19 + arc);
  const sunY = Math.round((wide ? 18 : 12) - (wide ? 10 : 5) * arc);
  const sunR = wide ? 6 : 4;
  if (night) {
    if (!wide) disc(sunX, sunY, sunR + 1, '#372c8270');
    for (let j = -sunR; j <= sunR; j++) {
      const outer = Math.round(Math.sqrt((sunR + 0.1) ** 2 - j * j));
      const offset = j + 2;
      const cut =
        offset > sunR
          ? outer + 1
          : Math.min(outer + 1, 3 - Math.round(Math.sqrt((sunR + 0.1) ** 2 - offset ** 2)));
      rect(sunX - outer, sunY + j, cut + outer, 1, '#fff3b9');
    }
    sparkle(sunX + 3, sunY - 2, '#fff9c7', true);
  } else {
    disc(sunX, sunY, sunR, '#ffb255');
    disc(sunX, sunY - 1, sunR - 1, '#fff7ba');
    if (form === 2 || phase === 'dusk') {
      rect(sunX - sunR, sunY + 1, sunR * 2 + 1, 1, mid);
      rect(sunX - sunR + 1, sunY + 3, sunR * 2 - 1, 1, mid);
    }
  }
  const drift = Math.round(Math.sin(time * 0.36) * 2);
  ctx.globalAlpha = night ? 0.42 : 0.88;
  puff(-edge + 7 + drift, 17, cloud);
  puff(edge - 11 + drift, wide ? 12 : 16, cloud);
  if (wide) {
    puff(-21 + drift, 10, cloud);
    puff(21 + drift, 19, cloud);
  }
  ctx.globalAlpha = 1;
  if (wide) {
    for (let x = -edge; x <= edge; x += 2) {
      const y = 29 + Math.round(Math.sin(x * 0.22) * 2 + Math.cos(x * 0.35) * 2);
      rect(x, y, 2, 12, far);
      rect(x, 33 + Math.round(Math.cos(x * 0.28) * 2), 2, 9, near);
    }
  }
  const shadow = blend('#604684', '#17132d', dark);
  const leaf = blend('#389880', '#2b5679', dark);
  const highlight = blend('#a8ef87', '#67dfcb', dark);
  const pool = wide ? edge : 23;
  // 墨幽在樱花云上漂浮，花瓣从两侧缓慢落下。
  if (form === 0) {
    const pink = blend('#ff9cbe', '#a95eac', dark),
      pale = blend('#ffe3ec', '#ffaedc', dark);
    for (const side of [-1, 1]) {
      const root = side * (edge - 7);
      for (let j = 0; j < 10; j++) rect(root + Math.floor(j / 3) * side, 36 - j, 2, 2, shadow);
      rect(root - 2, 30, 5, 1, shadow);
      for (const [dx, dy, r] of [
        [-4, 26, 3],
        [0, 26, 5],
        [5, 25, 3],
        [1, 22, 4],
        [-3, 23, 3],
      ]) {
        disc(root + dx, dy, r, pink);
        disc(root + dx, dy - 1, r - 1, pale);
        rect(root + dx - 1, dy - 2, 2, 1, '#fff1ea');
      }
    }
    for (let n = 0; n < 2; n++) {
      const tone = n ? pale : blend('#d07aae', '#734d9c', dark);
      rect(-pool, 37 - n, pool * 2, wide ? 13 : 5, tone);
      for (let x = -pool + 2; x < pool; x += 6) {
        disc(x, 37 - n + Math.round(Math.sin(x * 0.3)), 3 + (Math.abs(x) % 3), tone);
        if (n) puff(x, 36 + Math.round(Math.sin(x * 0.3)), cloud);
      }
    }
    for (let i = 0; i < 7; i++) {
      const f = (time * 0.13 + i / 7) % 1;
      const x = (i % 2 ? 1 : -1) * (14 + ((i * 7) % 9)) + 3 * Math.cos(9 * f + i);
      rect(x, 3 + f * 31, 2, 1, pink);
      rect(x + 1, 2 + f * 31, 1, 1, '#ffcfdd');
    }
  }
  // 字节猫的草地白天有花和蝴蝶，晚上亮起萤火虫。
  if (form === 1) {
    rect(-pool, 36, pool * 2, wide ? 12 : 5, leaf);
    rect(-pool + 3, 40, pool * 2 - 6, 3, shadow);
    for (let x = -pool; x < pool; x += 3) {
      const y = 34 + Math.round(Math.cos(x * 0.27) * 2);
      rect(x, y, 3, 6, leaf);
      rect(x, y, 3, 2, highlight);
      rect(x + 1, y - 1, 1, 2, highlight);
      rect(x, y + 4, 2, 1, '#64bd97');
    }
    for (const sign of [-1, 1]) {
      for (let j = 0; j < 3; j++) {
        const x = (edge - 5 - 4 * j) * sign,
          y = 28 + Math.round(Math.sin(j * 3.8 + sign) * 3);
        rect(x, y, 1, 36 - y, leaf);
        rect(x - 2, y + 3, 2, 1, highlight);
        rect(x + 1, y + 4, 2, 1, highlight);
        rect(x - 1, y, 3, 1, j === 1 ? '#ff99bf' : '#fff');
        rect(x, y - 1, 1, 3, j === 1 ? '#ff99bf' : '#fff');
        rect(x, y, 1, 1, '#ffb545');
      }
      const bx = sign * (edge - 7) + Math.cos(time * 1.4 + sign) * 3,
        by = 19 + Math.sin(time * 1.8 + sign) * 3;
      if (night) {
        for (let j = 0; j < 3; j++)
          sparkle(bx - sign * 3 * j, by - j * 4, '#f4ff7a', Math.sin(time * 2 + j) > 0.1);
      } else {
        const wing = frame % 6 < 3 ? 2 : 1;
        rect(bx - wing, by - 1, wing, 2, '#ff9b51');
        rect(bx + 1, by - 1, wing, 2, '#ffbd60');
        rect(bx, by, 1, 2, shadow);
      }
    }
  }
  // 校对机身后的迷你城市，窗灯与屋顶的信号点随夜色亮起。
  if (form === 2) {
    for (let x = -edge + 1; x < edge - 3; x += 5) {
      const y = 30 - Math.round(5 * Math.sin(x * 3.5) + 4 * Math.cos(x * 0.25));
      rect(x, y, 4, 38 - y, near);
      rect(x, y, 1, 38 - y, far);
      for (let j = y + 2; j < 35; j += 3) {
        rect(x + 1, j, 1, 1, dark > 0.2 ? '#fff6a4' : '#ffeac4');
        rect(x + 3, j, 1, 1, (x + j) % 3 ? '#82f3fd' : far);
      }
      if (y <= 26) {
        rect(x + 2, y - 5, 1, 5, near);
        rect(x + 2, y - 5, 1, 1, frame % 18 < 8 ? '#ff5572' : '#ffe7ac');
      }
    }
    rect(-pool - 1, 36, 2 * pool + 2, wide ? 12 : 6, shadow);
    for (const row of wide ? [36, 38, 41, 45] : [36, 38, 41])
      rect(-pool, row, 2 * pool, 1, row === 36 ? '#ffcd76' : '#bd66b4');
    for (let x = -pool; x < pool; x += 6)
      for (let y = 0; y < (wide ? 12 : 6); y++) rect(x * (1 + y * 0.03), 36 + y, 1, 1, '#e67aba');
    rect(-pool + (Math.floor(frame / 2) % (2 * pool - 4)), 36, 4, 1, '#fff4d5');
  }
  // 星墨鲸的星环、水面倒影与上升的气泡。
  if (form === 3) {
    const planetX = (sunX > 0 ? -1 : 1) * (edge - 8);
    disc(planetX, 17, 4, '#8b62db');
    disc(planetX - 1, 16, 3, '#dda3fb');
    for (let i = -6; i <= 6; i++) rect(planetX + i, 18 - i * 0.35, 1, 1, '#ffde9e');
    rect(-pool, 35, pool * 2, wide ? 13 : 7, blend('#399bdb', '#5146a7', dark));
    for (let x = -pool; x < pool; x += 2) {
      const y = Math.round(Math.sin(x * 0.5 + time * 1.7) * 1.3);
      rect(x, 34 + y, 2, 4, '#659ce3');
      rect(x, 34 + y, 2, 1, '#a4f3fc');
      if ((x + pool) % 6 === 0) rect(x, 39 - y, 3, 1, '#b2dfff');
    }
    for (let i = 0; i < 4; i++) {
      const f = (time * 0.16 + i / 4) % 1,
        x = (edge - 5) * (i % 2 ? -1 : 1) + Math.sin(time + i) * 2,
        y = 33 - f * 16;
      disc(x, y, 1, '#8ceaff');
      rect(x, y, 1, 1, '#fff');
      if (wide || i === 1) sparkle(-x, 14 * f + 5, '#ffe6b1', f < 0.45);
    }
  }
  // 收拢悬浮版底座的像素边缘，预览则保留横向延伸的景色。
  if (!wide) {
    for (const [y, width] of [
      [37, 25],
      [39, 23],
      [40, 21],
      [41, 18],
      [42, 13],
      [43, 7],
      [44, 0],
    ]) {
      ctx.clearRect(-half, y, half - width, 48 - y);
      ctx.clearRect(width, y, half - width, 48 - y);
    }
  }
  rect(-11, 37, 22, 1, '#20163840');
  rect(-8, 38, 16, 1, '#20163824');
  ctx.restore();
}
