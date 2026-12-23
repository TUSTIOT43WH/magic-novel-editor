'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { drawIcon, drawPlay, playTimes, trickNames, type Play } from '../../lib/pet/play';

export function PlayButtons({
  form,
  motion,
  onPlay,
}: {
  form: number;
  motion: boolean;
  onPlay: (kind: Play) => void;
}) {
  const names = { pat: '摸摸头', snack: '喂星星糖', fetch: '抛球', trick: trickNames[form] };
  return (
    <div className="ink-play" data-motion={motion} role="group" aria-label="和精灵互动">
      {(Object.keys(names) as Play[]).map((kind) => (
        <button key={kind} type="button" onClick={() => onPlay(kind)}>
          <canvas
            aria-hidden="true"
            width={24}
            height={24}
            ref={(node) => {
              const ctx = node?.getContext('2d');
              if (ctx) drawIcon(ctx, kind, form);
            }}
          />
          {names[kind]}
        </button>
      ))}
    </div>
  );
}

type PetPlayProps = {
  launcher: RefObject<HTMLButtonElement | null>;
  kind: Play;
  form: number;
  motion: boolean;
  onEnd: (value: undefined) => void;
};

// 只有互动期间才申请动画帧。直接移动按钮，拖动命中区跟着角色走，停靠坐标始终不变。
export function PetPlay({ launcher, kind, form, motion, onEnd }: PetPlayProps) {
  const layer = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const button = launcher.current;
    const ctx = layer.current?.getContext('2d');
    if (!button || !ctx) return;
    const rect = button.getBoundingClientRect();
    const size = rect.width;
    const room = Math.max(rect.left, window.innerWidth - rect.right);
    const dir = rect.left > window.innerWidth - rect.right ? -1 : 1;
    const distance = Math.min(2.25, Math.max(1.55, 128 / size), (room - 6) / size);
    const lift = Math.min(0.86, Math.max(0, (rect.top - 6) / size));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const still = !motion || reduced.matches;
    let frame = 0;
    const start = performance.now();
    const finish = () => onEnd(undefined);
    const paint = (t: number) => {
      const { x, y, angle, squash, flip } = drawPlay(ctx, kind, form, t, dir, distance, lift, still);
      if (still) return;
      const dx = Math.round(x * size),
        dy = Math.round(y * size);
      const sx = (flip ? -1 : 1) * (1 + squash);
      button.style.setProperty(
        'transform',
        `translate(${dx}px,${dy}px) rotate(${angle}deg) scale(${sx},${1 - squash})`,
      );
    };
    function step(now: number) {
      const t = (now - start) / playTimes[kind];
      if (t >= 1) return finish();
      paint(Math.max(0, t));
      frame = requestAnimationFrame(step);
    }
    paint(0);
    const timer = still ? window.setTimeout(finish, 1200) : undefined;
    if (!still) frame = requestAnimationFrame(step);
    // 点击别处或开始组词时立刻让出编辑区，不截获输入。
    document.addEventListener('pointerdown', finish);
    document.addEventListener('compositionstart', finish);
    document.addEventListener('input', finish);
    window.addEventListener('resize', finish);
    document.addEventListener('visibilitychange', finish);
    reduced.addEventListener('change', finish);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      button.style.removeProperty('transform');
      document.removeEventListener('pointerdown', finish);
      document.removeEventListener('compositionstart', finish);
      document.removeEventListener('input', finish);
      window.removeEventListener('resize', finish);
      document.removeEventListener('visibilitychange', finish);
      reduced.removeEventListener('change', finish);
    };
  }, [launcher, kind, form, motion, onEnd]);
  return <canvas aria-hidden="true" className="ink-play-effects" ref={layer} width={224} height={128} />;
}
