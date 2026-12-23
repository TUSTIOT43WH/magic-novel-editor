import { levels } from './bond';
// 字符矩阵以角色自己的像素为单位，黑边、腮红和高光都直接绘制在像素网格上。
export const sprites = [
  {
    size: [16, 14],
    palette: ['#ff74ba', '#ffb5dc', '#e5499b', '#a84bb6', '#ff407c', '#4df4ff'],
    rows: [
      '.....######.....',
      '...##llllll##...',
      '..#lwwwllpppp#..',
      '.#lwwlppppppps#.',
      '.#lwlpppppppps#.',
      '#llppppppppppps#',
      '#lpppppppppppps#',
      '#ppppppppppppps#',
      '#pprrpppppprrps#',
      '#ppppppppppppss#',
      '#lpppppppppppss#',
    ],
    ends: [
      ['#pssspppsspppsd#', '#sd##ssd##sss##.', '.##..###..###...'],
      ['#pppssppppsspps#', '#ss#ddsppsd#psd#', '.##.##.###..###.'],
    ],
    eyes: [4, 10, 5],
    mouth: [7, 8],
  },
  {
    size: [16, 12],
    palette: ['#38e6ed', '#8dffff', '#29afd2', '#6370ce', '#ff739b', '#fcf57c'],
    rows: [
      '.##......##.....',
      '.#l#....#l#.....',
      '.#wr####pr#.....',
      '.#llppsspp#.....',
      '#lwppppppps#....',
      '#lpppppppps#....',
      '#ppppwwppps#....',
      '#prrwwwwrrs#....',
      '.#pwwwwwws#.....',
      '.#sssaasss#.....',
      '.#lp#ww#ps#.....',
      '.####..####.....',
    ],
    tails: [
      ['.##.', '#aa#', '#pp#', '.#s#', '.#s#', '##s#', 'ps#.', '##..'],
      ['....', '....', '.##.', '#aa#', '#pp#', '##s#', 'ps#.', '##..'],
    ],
    eyes: [2, 8, 4],
    mouth: [5, 7],
  },
  {
    size: [14, 14],
    palette: ['#ffb53a', '#ffe976', '#f68335', '#c45437', '#fb637e', '#9cffdd'],
    rows: [
      '...#.....#....',
      '....#...#.....',
      '.....#.#......',
      '.###########..',
      '#lwwlllllpps#.',
      '#p########ps#.',
      '#p########la##',
      '#p########psd#',
      '#p########ps##',
      '#p########ps#.',
      '#ssppppppssd#.',
      '.###########..',
    ],
    ends: [
      ['..#s#...#s#...', '.####...####..'],
      ['.####...#s#...', '........####..'],
    ],
    eyes: [2, 7, 6],
    mouth: [5, 8],
  },
  {
    size: [20, 12],
    palette: ['#a286ff', '#cfb6ff', '#7964de', '#5944ad', '#ff90cc', '#80faff'],
    rows: [
      '.....######.........',
      '...##lllwll##.......',
      '..#lwwllppppp#......',
      '.#lwllppppappp#.....',
      '.#lppppppwwwpps#....',
      '#lppppppppwppps#....',
      '#pppppppppppppss####',
      '#ppprrppppppssssssd#',
      '#pppppsspppssddd###.',
      '.#wwwwww#sp#ww##....',
      '..#wawaww##ww#......',
      '...##########.......',
    ],
    tails: [
      ['#...#', '#l.#l', '#p#ps', '.#ps#', '..#s#'],
      ['.....', '.....', '##.##', '#p#l#', '.#ps#'],
    ],
    eyes: [3, 3, 4],
    mouth: [1, 7],
  },
];
export type Activity =
  | 'idle'
  | 'speaking'
  | 'listening'
  | 'thinking'
  | 'writing'
  | 'complete'
  | 'sleep'
  | 'drag'
  | 'error'
  | 'pat'
  | 'reading'
  | 'snack'
  | 'fetch'
  | 'trick'
  | 'greet'
  | 'typing'
  | 'gulp'
  | 'digest'
  | 'spit';
export function drawPet(
  ctx: CanvasRenderingContext2D,
  index: number,
  state: Activity,
  frame: number,
  gaze = 0,
  skin = 0,
  gear = 0,
  mood = '',
) {
  const pet = sprites[index] || sprites[0];
  const [width, height] = pet.size;
  const [p, l, s, d, r, a] = levels[skin]?.palette ?? pet.palette;
  const ink = '#211935',
    white = '#fffdfb';
  const colors: Record<string, string> = { '#': ink, p, l, s, d, r, a, w: white };
  const cat = index === 1,
    tv = index === 2,
    whale = index === 3,
    ghost = index === 0;
  const trick = state === 'trick';
  const playing = state === 'fetch' || trick;
  const eating = state === 'snack' || (trick && ghost);
  const joy = state === 'greet' || state === 'pat' || state === 'complete';
  const sleep = state === 'sleep',
    work = state === 'thinking' || state === 'reading' || state === 'writing';
  const glitch = ghost && (frame % 89 === 75 || (trick && frame % 4 === 0));
  const blink = sleep || frame % 43 === 35 || frame % 89 === 32;
  const t = frame * (whale ? 0.21 : 0.32);
  const phase = Math.floor(frame / (joy || playing || eating ? 2 : whale ? 6 : 4)) % 2;
  const n = ctx.canvas.width;
  const step = Math.max(1, Math.floor(n / (whale ? width : width + (n >= 52 ? 3 : 1))));
  const x = Math.round(
    (n - width * step) / 2 + (whale && !sleep ? Math.sin(t) * Math.min(step, (n - width * step) / 2) : 0),
  );
  const y = Math.round(
    (n - height * step) / 2 +
      (sleep
        ? step
        : joy
          ? -Math.abs(Math.sin(t * 2)) * step
          : ghost || whale
            ? Math.sin(whale ? t * 2 : t) * step
            : 0),
  );
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, n, n);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(step, step);
  function dot(x: number, y: number, color: string, w = 1, h = 1) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  function stamp(lines: string[], left = 0, top = 0) {
    lines.forEach((line, i) => {
      const dy = top + i;
      const dx = glitch && (dy === 4 || dy === 9) ? 1 : 0;
      for (let j = 0; j < line.length; j++) {
        const c = line[j];
        if (colors[c]) dot(j + left + dx, dy, colors[c]);
      }
    });
  }
  // 收起一行像素表现蓄力、打盹，保持脚底不动。
  const crouch = cat && (sleep || state === 'drag' || (playing && !phase) || frame % 65 === 59);
  if (crouch) stamp(pet.rows.slice(0, 4), 0, 1);
  stamp(pet.rows.slice(crouch ? 5 : 0), 0, crouch ? 5 : 0);
  if (pet.ends) stamp(pet.ends[tv && state === 'idle' ? 0 : phase], 0, pet.rows.length);
  if (pet.tails) stamp(pet.tails[phase], cat ? 11 : 15, cat ? 3 : 2);
  if (whale) {
    if (!phase) {
      dot(16, 2, ink);
      dot(18, 2, ink);
    }
    dot(19, 3, ink);
    if (phase === 0) dot(19, 4, ink);
    dot(10, 4, phase ? white : a);
    dot(8, 2, phase ? l : white);
    if (work) {
      for (let j = 0; j < 4; j++) {
        const angle = t + (j * Math.PI) / 2;
        dot(Math.round(10 + Math.cos(angle) * 9), Math.round(5 + Math.sin(angle) * 7), j % 2 ? a : white);
      }
    }
    if (work || phase) {
      dot(12, 5, white);
      dot(6, 3, a);
      dot(7, 6, white);
    }
  }
  const [left, right, eyeY] = pet.eyes;
  // 视线只偏移一个像素，留出脸颊和屏幕的边框。
  for (const anchor of new Set([left, right])) {
    const ex = !blink && !joy ? anchor + gaze : anchor;
    if (tv) {
      if (sleep) continue;
      if (blink) {
        dot(ex, eyeY + 1, a, 3);
        continue;
      }
      if (state === 'error') {
        dot(ex + 1, eyeY, r);
        dot(ex + 1, eyeY + 2, r);
        dot(ex + (ex === left ? 2 : 0), eyeY + 1, r);
        continue;
      }
      dot(ex + 1, eyeY, a);
      dot(ex, eyeY + 1, a);
      dot(ex + 2, eyeY + 1, a);
    } else if (blink) dot(ex - 1, eyeY + 1, ink, 3);
    else if (joy) {
      dot(ex, eyeY, ink);
      dot(ex - 1, eyeY + 1, ink);
      dot(ex + 1, eyeY + 1, ink);
    } else {
      dot(ex, eyeY, ink, 2, cat ? 2 : 3);
      dot(ex, eyeY, white);
      if (!cat) dot(ex + 1, eyeY + 2, '#4a315c');
    }
  }
  const [mx, my] = pet.mouth;
  const talking = state === 'speaking' && frame % 4 < 2;
  dot(mx, my, tv ? a : ink, whale ? 1 : 2, talking || (joy && !tv) ? 2 : 1);
  if (joy && !tv) dot(mx, my + 1, r, 2);
  if (eating && phase) {
    if (tv) stamp(['aaaa', '.aa.'], 4, 8);
    else stamp(['####', '#rr#', '.##.'], Math.max(1, mx - 1), my - 1);
  }
  if (state === 'gulp' || state === 'spit') {
    const open = state === 'gulp' || phase;
    stamp(
      open ? ['.###.', '#ddd#', '#drr#', '.###.'] : ['.##.', '#rr#', '.##.'],
      Math.max(0, mx - 2),
      my - 1,
    );
    if (cat) stamp(['.##.', '#ww#', '.##.'], 8, 7 + phase);
    if (tv) dot(2, 5 + (frame % 5), '#7afff685', 8);
    if (whale) dot(7 + phase, 5, white);
  }
  if (state === 'digest') {
    for (let j = 0; j < 3; j++) dot(4 + 2 * j, height - 4 + ((j + phase) % 2), j === phase ? a : white);
  }
  if (cat && trick && phase) stamp(['.##.', '#ww#', '#pl#', '#ps#', '.##.'], 0, 6);
  if (tv) {
    dot(11, 6, phase || work ? a : r);
    if (trick) {
      dot(2, 5, ink, 8, 5);
      for (let j = 0; j < 8; j++) {
        const bars = 1 + Math.round(2 + 2 * Math.sin(j * 1.8 + frame));
        dot(2 + j, 10 - bars, j % 2 ? a : l, 1, bars);
        dot(2 + j, 10 - bars, r);
      }
    }
    if (work) dot(2, 5 + (frame % 5), '#59ffca88', 8);
    if (sleep)
      for (let i = 0; i < 17; i++)
        dot(2 + ((i * 7 + frame) % 8), 5 + ((i * 3 + frame) % 5), i % 2 ? '#827592' : '#cfc4de');
    if (state === 'reading') stamp(['.###.', '#awa#', '#aa#.', '.##s#', '....#'], 8, 7);
  }
  if (cat && state === 'reading') stamp(['###########', '#waaa#waaa#', '.###..###..'], 1, 4);
  if (cat && state === 'thinking') stamp(['.##.', '#lw#', '#p#.', '##..'], 9, 3 + phase);
  if (cat && sleep) stamp(['...#######.', '..#aapppps#', '...#######.'], 2, 8);
  if (state === 'typing') {
    const kx = Math.round((width - 12) / 2) - (cat || whale ? 1 : 0);
    const ky = height - 3;
    stamp(['.##########.', '#wawawawawa#', '#awawawawaw#', '.##########.'], kx, ky);
    for (let i = 0; i < 2; i++) {
      const down = (frame + i) % 2;
      const col = kx + 1 + i * 6;
      stamp(['.##.', '#ll#', '.##.'], col, ky - 2 + down);
      if (down) dot(col + 1, ky + 2, r, 2);
    }
  }
  if (state === 'writing') {
    for (let j = 0; j < 3; j++) {
      const column = 2 + j * 4;
      const row = height - 2 - ((frame + j * 3) % 5);
      dot(column, row, phase ? a : white);
      if (j === phase) dot(column - 1, row + 1, a, 2);
    }
  }
  if (glitch) {
    dot(-1, 4, a, 3);
    dot(14, 9, r, 3);
  }
  if (state === 'listening') {
    for (let j = 0; j < 3; j++) {
      const h = 1 + ((j + frame) % 4);
      dot(width + j - 2, 5 - h, a, 1, h);
    }
  } else if (state === 'greet') {
    // 悬停时在原地打招呼，手和水花都留在精灵的像素画布内。
    if (ghost) {
      dot(2, 8, r, 3);
      dot(11, 8, r, 3);
      stamp(['.##.', '#wl#', '#lp#', '.##.'], 12, 7 + phase);
      stamp(['.a.', 'awa', '.a.'], 13, 2 - phase);
    } else if (cat) {
      stamp(['.##.', '#ww#', '#rr#', '#pl#', '.##.'], 9, 4 + phase * 2);
    } else if (tv) {
      dot(2, 5, ink, 8, 5);
      stamp(['.r..r.', 'rwrrrr', '.rrrr.', '..rr..'], 3, 5 + phase);
      dot(phase ? 3 : 9, 0, r);
    } else {
      stamp(['a..w..a', '.a.w.a.', '..awa..', '...a...'], 4, -4 + phase);
      dot(2, -1 + phase, a);
      dot(12, -1 + phase, a);
    }
  } else if (joy) {
    if (whale) stamp(['a..w..a', '.a.w.a.', '..awa..', '...a...'], 5, -4 + phase);
    else stamp(['.r.r.', 'rwlrr', '.rrr.', '..r..'], width - 5, -2 - phase);
  } else if (sleep) {
    stamp(['aaa', '..a', '.a.', 'aaa'], width - 3, -1 - phase);
  } else if (work) {
    for (let i = 0; i < 3; i++) {
      const theta = t * 2 + i * 2.094;
      dot(Math.round(width / 2 + Math.cos(theta) * 3), Math.round(-2 + Math.sin(theta)), [s, a, r][i]);
    }
  } else if (state === 'idle' && !tv && frame % 28 < 14) {
    const dx = whale ? width - 4 : cat ? width - 3 : width - 1;
    dot(dx, 1, a);
    if (!phase) {
      dot(dx, 0, a, 1, 3);
      dot(dx - 1, 1, a, 3);
      dot(dx, 1, white);
    }
  }
  // 随形态位置绘制发饰，留出眼睛和动作的空间。
  const mid = Math.floor(width / 2);
  if (skin === 1) stamp(['.##..##', '#aw##la#', '.###a##', '...#a#'], mid - 3, -1);
  if (skin === 2) stamp(['##...##', '#w#.#w#', '#raaar#', '#r#.#r#', '##...##'], whale ? mid - 3 : 1, 0);
  if (skin === 3) stamp(['a..a..a', 'awawawa', '.aaaaa.', '.#####.'], mid - 3, -1);
  if (state === 'idle' && mood) {
    if (mood === '开心') stamp(['.r.r.', 'rwlrr', '.rrr.', '..r..'], width - 5, -1);
    if (mood === '震惊') stamp(['aa', 'aa', 'aa', '..', 'aa'], width - 2, -1 + phase);
    if (mood === '难过') dot(mid - 3, Math.floor(height * 0.6) + phase, '#72dfff', 1, 3);
    if (mood === '害怕') stamp(['.a.', 'awa', 'aaa'], 1, phase);
  }
  if (gear === 1) stamp(['####.####', '#aw#####a#', '####.####'], mid - 4, Math.floor(height * 0.43));
  if (gear === 2) {
    dot(1, height - 3, '#e76725', width - 2, 2);
    dot(2, height - 3, '#ffca68', width - 4);
    dot(width - 5, height - 2, '#e76725', 2, 3);
  }
  if (gear === 3) stamp(['.#...#.', '#w#.#w#', '#r#.#r#', '#w#.#w#'], mid - 3, -2);
  if (gear === 4)
    for (let i = 0; i < 6; i++) {
      const angle = i * 1.047 + t;
      dot(
        Math.round(mid + Math.cos(angle) * width * 0.51),
        Math.round(height / 2 + Math.sin(angle) * height * 0.54),
        '#f6b633',
      );
    }
  // 在实际像素上叠一条半透明扫描线，避免缩放后出现灰边。
  if (step >= 3) {
    ctx.scale(1 / step, 1 / step);
    for (let i = 0; i < height; i++) {
      const row = pet.rows[i];
      if (!row) continue;
      const start = row.search(/[^.]/),
        end = row.replace(/\.+$/, '').length;
      if (start >= 0 && end - start > 5)
        dot((start + 1) * step, (i + 1) * step - 1, '#36173916', (end - start - 2) * step);
    }
  }
  ctx.restore();
}
