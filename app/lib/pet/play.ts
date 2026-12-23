// 动画坐标以精灵中心为原点，一个单位为精灵的显示宽度。
export const playTimes = { pat: 1500, snack: 1900, fetch: 2650, trick: 2050 };
export type Play = keyof typeof playTimes;
export const trickNames = ['偷吃标点', '扑蝴蝶', '节拍舞', '星空翻滚'];
const heart = ['.##.##.', '#pp#pp#', '#pwppp#', '#ppppr#', '.#ppr#.', '..#r#..', '...#...'];
const candy = [
  '....#....',
  '...#y#...',
  '...#w#...',
  '###wyy###',
  '#wyyyyyy#',
  '.#yyoyo#.',
  '..#yoy#..',
  '..#o#o#..',
  '..##.##..',
];
const ball = ['..###..', '.#wwc#.', '#wwwcc#', '#cccvv#', '#vvvww#', '.#vww#.', '..###..'];
const butterfly = ['##...##', '#p#.#p#', '#yp#py#', '.#v#v#.', '#v#.#v#', '.#...#.'];
const note = ['..####', '..#cc#', '..####', '..#..#', '.##.##', '###.##', '.#....'];
const mark = ['###', '#w#', '#p#', '#p#', '###', '...', '###', '#c#', '###'];
const sparkle = ['..c..', '..c..', 'ccwcc', '..c..', '..c..'];
const star = ['..o..', '..y..', 'oywyo', '..y..', '..o..'];
const colors: Record<string, string> = {
  '#': '#322348',
  w: '#fffdf6',
  p: '#ff80bb',
  r: '#e74080',
  y: '#ffe674',
  o: '#ff9e2f',
  c: '#4ae3eb',
  v: '#a182ff',
};
function icon(play: Play, form: number) {
  return play === 'pat'
    ? heart
    : play === 'snack'
      ? candy
      : play === 'fetch'
        ? ball
        : [mark, butterfly, note, sparkle][form];
}
function stamp(ctx: CanvasRenderingContext2D, pattern: string[], x: number, y: number, scale = 1) {
  const left = Math.round(x - (pattern[0].length * scale) / 2);
  const top = Math.round(y - (pattern.length * scale) / 2);
  pattern.forEach((row, i) => {
    for (let j = 0; j < row.length; j++) {
      const color = colors[row[j]];
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(left + j * scale, top + i * scale, scale, scale);
      }
    }
  });
}
export function drawIcon(ctx: CanvasRenderingContext2D, play: Play, form: number) {
  ctx.clearRect(0, 0, 24, 24);
  const picture =
    play === 'trick' && form === 0
      ? [
          '..###..',
          '###w###',
          '#p#p#c#',
          '#p#p#c#',
          '###p###',
          '..###..',
          '.#...#.',
          '..###..',
          '..#p#..',
          '..###..',
        ]
      : icon(play, form);
  stamp(ctx, picture, 12, 12, picture.length <= 7 ? 3 : 2);
}

function progress(time: number, from: number, to: number) {
  return Math.max(0, Math.min(1, (time - from) / (to - from)));
}
function ease(t: number) {
  return t * t * (3 - 2 * t);
}
function arc(u: number) {
  return 4 * u * (1 - u);
}

// 先往空间较大的一侧抛，球弹两次，精灵追上后衔球返回。短跳和球使用相同的时间轴。
export function chase(t: number, distance: number, lift: number) {
  const out = progress(t, 0.12, 0.5);
  const back = progress(t, 0.58, 0.95);
  const run = ease(out) - ease(back);
  const travel = (distance - 0.3) * run;
  const hop = Math.abs(Math.sin(3 * Math.PI * (out + back))) * Math.min(0.21, lift);
  const toss = progress(t, 0, 0.5);
  const bounce =
    arc(progress(toss, 0, 0.5)) + 0.42 * arc(progress(toss, 0.5, 0.8)) + 0.18 * arc(progress(toss, 0.8, 1));
  const ballX = toss < 1 ? 0.3 + (distance - 0.3) * toss : travel + 0.3 - 0.6 * ease(progress(t, 0.51, 0.59));
  const ballY = toss < 1 ? 0.12 + 0.12 * Math.sin(Math.PI * toss) - bounce * (lift + 0.38) : 0.12 - hop;
  return { travel, hop, ballX, ballY };
}

export function drawPlay(
  ctx: CanvasRenderingContext2D,
  play: Play,
  form: number,
  t: number,
  dir: number,
  distance: number,
  lift: number,
  still: boolean,
) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  let x = 0,
    y = 0,
    angle = 0,
    squash = 0,
    flip = false;
  function put(pic: string[], dx: number, dy: number, alpha = 1, scale = 1) {
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    stamp(ctx, pic, width / 2 + 32 * dx, height / 2 + 32 * dy, scale);
    ctx.globalAlpha = 1;
  }
  function burst(u: number, cx: number, cy: number, count = 7) {
    if (u <= 0 || u >= 1) return;
    for (let i = 0; i < count; i++) {
      const a = (i * Math.PI * 2) / count + u * 0.8;
      const radius = 0.24 + 0.48 * u;
      put(i % 2 ? star : sparkle, cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, 1 - u * u);
    }
  }
  const wave = Math.sin(Math.PI * t);
  if (still) {
    put(icon(play, form), dir * 0.44, -0.31, 1, 1);
  } else if (play === 'pat') {
    const bounce = Math.sin(6 * Math.PI * t) * wave;
    squash = 0.13 * bounce;
    y = 0.06 * bounce;
    angle = wave * 8 * Math.sin(4 * Math.PI * t);
    for (let j = 0; j < 4; j++) {
      const u = progress(t, j * 0.14, j * 0.14 + 0.58);
      const offset = j % 2 ? -0.26 : 0.25;
      put(
        heart,
        offset + 0.09 * Math.sin(u * 7 + j),
        -0.23 - (0.32 + lift * 0.74) * u,
        Math.sin(u * Math.PI),
      );
    }
  } else if (play === 'snack') {
    const u = ease(progress(t, 0, 0.52));
    const mouth = [0, -0.1, -0.06, -0.37][form];
    if (t < 0.54) {
      const foodX = dir * 0.63 * (1 - u) + mouth * u;
      const foodY = -0.17 + 0.25 * u - (lift + 0.1) * arc(u);
      put(star, foodX + dir * 0.2, foodY - 0.06, 1 - u);
      put(candy, foodX, foodY, 1 - progress(t, 0.44, 0.54), t < 0.36 ? 2 : 1);
    }
    const chew = progress(t, 0.45, 0.92);
    squash = 0.15 * Math.sin(chew * 6 * Math.PI) * Math.sin(chew * Math.PI);
    y = 0.08 * squash - 0.08 * arc(u);
    burst(progress(t, 0.49, 1), mouth, 0);
  } else if (play === 'fetch') {
    const path = chase(t, distance, lift);
    x = dir * path.travel;
    y = -path.hop;
    const facing = t < 0.55 ? dir : -dir;
    flip = facing > 0 && (form === 3 || form === 1) && t > 0.06 && t < 0.95;
    angle = facing * path.hop * 38;
    put(ball, dir * path.ballX, path.ballY, 1 - progress(t, 0.92, 1));
    burst(progress(t, 0.49, 0.67), dir * distance, 0.12, 5);
    if (t > 0.94) put(heart, x, -0.44, arc(progress(t, 0.94, 1)));
  } else if (form === 0) {
    // 标点只是临时像素图案，和编辑区文本没有关联。
    for (let i = 0; i < 3; i++) {
      const u = progress(t, 0.12 * i, 0.12 * i + 0.36);
      put(
        i === 1 ? star : mark,
        dir * (1 - u) * 0.97,
        0.04 - arc(u) * (i === 1 ? 0.45 : 0.24),
        Math.sin(u * Math.PI),
      );
    }
    x = 0.08 * wave * Math.sin(t * 8 * Math.PI);
    squash = 0.19 * wave * Math.sin(t * 10 * Math.PI);
    const puff = progress(t, 0.62, 1);
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5;
      put(
        [i % 2 ? 'pp' : 'cc'],
        dir * 0.68 * puff + 0.21 * puff * Math.cos(a),
        0.04 - 0.52 * puff + 0.21 * puff * Math.sin(a),
        Math.sin(puff * Math.PI),
      );
    }
  } else if (form === 1) {
    const jump = progress(t, 0.23, 0.65);
    const pounce = arc(jump);
    x = dir * Math.min(distance * 0.5, 0.82) * (ease(jump) - ease(progress(t, 0.68, 1)));
    y = -lift * 0.75 * pounce;
    squash = 0.22 * arc(progress(t, 0, 0.23)) - 0.09 * pounce;
    flip = (dir > 0 && t < 0.68) || (dir < 0 && t >= 0.68 && t < 0.98);
    angle = dir * 15 * pounce;
    const flee = progress(t, 0.48, 1);
    put(
      Math.floor(t * 16) % 2 ? butterfly : ['.#.#.', '.p#p.', '.y#y.', '.v#v.'],
      dir * (1.03 + Math.sin(t * 13) * 0.1 + 0.6 * flee),
      -0.3 - lift * (0.56 + 0.12 * Math.sin(16 * t) + flee * 0.4),
      1 - flee * flee,
    );
    burst(progress(t, 0.46, 0.73), x + 0.21 * dir, y - 0.15, 4);
  } else if (form === 2) {
    const beat = Math.sin(Math.PI * 6 * t);
    x = 0.17 * wave * beat;
    y = -Math.abs(beat) * Math.min(lift, 0.23);
    angle = beat * wave * 17;
    for (let i = 0; i < 5; i++) {
      const u = progress(t, i * 0.14, i * 0.14 + 0.44);
      put(
        i % 2 ? star : note,
        x + (i % 2 ? 1 : -1) * (0.38 + 0.32 * u),
        -0.1 - (0.33 + lift * 0.58) * u,
        Math.sin(u * Math.PI),
      );
    }
  } else {
    const roll = ease(progress(t, 0.08, 0.92));
    x = dir * 0.43 * wave;
    y = -lift * 0.8 * wave;
    angle = dir * 360 * roll;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + roll * 3;
      put(
        i % 3 ? sparkle : star,
        x + Math.cos(a) * 0.63,
        y + Math.sin(a) * 0.49,
        wave * (0.8 + 0.2 * Math.cos(a * 6)),
      );
    }
  }
  return { x, y, angle, squash, flip };
}
