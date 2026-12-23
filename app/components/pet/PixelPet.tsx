'use client';
import { useEffect, useRef } from 'react';
import { drawScenery, localHour, scenePhase } from '../../lib/pet/scenery';
import { drawPet, type Activity } from '../../lib/pet/sprites';
import { forms } from '../../lib/providers/provider-types';
import { useProviders } from '../providers/use-providers';
import './pixel-pet.css';

// 同一页面所有预览共用低帧率时钟，窗口隐藏时停止绘制。
const painters = new Set<(tick: number) => void>();
let timer: number | undefined;
function syncClock() {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined;
  if (!document.hidden && painters.size) {
    timer = window.setInterval(() => {
      const t = Math.floor(performance.now() / 110);
      painters.forEach((fn) => fn(t));
    }, 110);
  }
}
function subscribe(paint: (n: number) => void) {
  painters.add(paint);
  if (painters.size === 1) {
    document.addEventListener('visibilitychange', syncClock);
    syncClock();
  }
  return () => {
    painters.delete(paint);
    if (!painters.size) {
      document.removeEventListener('visibilitychange', syncClock);
      syncClock();
    }
  };
}
// 静态模式仍在整分钟更新当地光照，重新回到页面时立即同步。
function watchFrames(draw: (tick: number) => void, motion: boolean, timed: boolean) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let off: (() => void) | undefined;
  let minuteTimer: number | undefined;
  function update() {
    off?.();
    off = undefined;
    window.clearTimeout(minuteTimer);
    if (document.hidden) return;
    const animated = motion && !reduce.matches;
    draw(animated ? Math.floor(performance.now() / 110) : 0);
    if (animated) off = subscribe(draw);
    else if (timed) minuteTimer = window.setTimeout(update, 60000 - (Date.now() % 60000) + 30);
  }
  update();
  reduce.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  return () => {
    off?.();
    window.clearTimeout(minuteTimer);
    reduce.removeEventListener('change', update);
    document.removeEventListener('visibilitychange', update);
  };
}

export function PetScenery({
  form,
  motion,
  previewHour,
  wide = false,
}: {
  form: number;
  motion: boolean;
  previewHour?: number;
  wide?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let lastFrame = 0;
    const draw = (tick: number) => {
      lastFrame = tick;
      const hour = previewHour ?? localHour(new Date());
      const phase = scenePhase(hour);
      if (canvas.dataset.phase !== phase) canvas.dataset.phase = phase;
      drawScenery(ctx, form, hour, tick, wide);
    };
    const stop = watchFrames(draw, motion, previewHour === undefined);
    const observer = wide
      ? new ResizeObserver(([entry]) => {
          const { width, height } = entry.contentRect;
          if (!height || !width) return;
          const cols = Math.round((width * 48) / height);
          if (canvas.width !== cols) {
            canvas.width = cols;
            draw(lastFrame);
          }
        })
      : undefined;
    observer?.observe(canvas);
    return () => {
      stop();
      observer?.disconnect();
    };
  }, [form, motion, previewHour, wide]);
  return (
    <canvas
      aria-hidden="true"
      ref={ref}
      width={wide ? 116 : 60}
      height={48}
      data-form={form}
      className="ink-scenery"
    />
  );
}

export function PixelPet({
  form,
  activity = 'idle',
  size = 64,
  motion = true,
  companion = false,
  skin = 0,
  gear = 0,
  mood = '',
}: {
  form: number;
  activity?: Activity;
  companion?: boolean;
  skin?: number;
  gear?: number;
  mood?: string;
  size?: number;
  motion?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    // 仅浮动精灵响应鼠标和正文输入。复用现有帧时钟，不读取按键或正文。
    const follow = companion && motion && (activity === 'idle' || activity === 'sleep');
    let pointer: { x: number; y: number } | undefined;
    let typingUntil = 0;
    let hoverAt = 0;
    let gaze = 0;
    function move(e: PointerEvent) {
      if (e.pointerType !== 'mouse' || e.buttons) return leave();
      pointer = { x: e.clientX, y: e.clientY };
    }
    function leave() {
      pointer = undefined;
      hoverAt = gaze = 0;
    }
    function type(e: Event) {
      if (
        e.target instanceof HTMLTextAreaElement &&
        e.target.matches('.manuscript-input') &&
        !(e as InputEvent).isComposing
      )
        typingUntil = performance.now() + 680;
    }
    if (follow) {
      window.addEventListener('pointermove', move, { passive: true });
      document.documentElement.addEventListener('pointerleave', leave);
      document.addEventListener('input', type);
    }
    const stop = watchFrames(
      (t) => {
        let pose = t && typingUntil > performance.now() ? 'typing' : activity;
        if (t && pointer && pose === 'idle') {
          const rect = ctx.canvas.getBoundingClientRect();
          const dx = pointer.x - rect.left - size / 2;
          const dy = pointer.y - rect.top - size / 2;
          const distance = Math.hypot(dx, dy);
          gaze = Math.abs(dx) > size * 0.12 && distance < 200 ? Math.sign(dx) : 0;
          hoverAt = distance <= size * 0.44 ? hoverAt || t : 0;
          pointer = undefined;
        }
        if (pose === 'idle' && hoverAt && t - hoverAt >= 3 && t - hoverAt < 13) pose = 'greet';
        if (ctx.canvas.dataset.pose !== pose) ctx.canvas.dataset.pose = pose;
        drawPet(ctx, form, pose, t, pose === 'idle' ? gaze : 0, skin, gear, mood);
      },
      motion,
      false,
    );
    return () => {
      stop();
      window.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', leave);
      document.removeEventListener('input', type);
    };
  }, [form, activity, motion, size, companion, skin, gear, mood]);
  return (
    <canvas
      ref={ref}
      className="ink-sprite"
      data-form={form}
      data-action={activity}
      data-skin={skin}
      aria-hidden="true"
      width={size}
      height={size}
    />
  );
}
export function FormPicker({
  compact = false,
  previewHour,
  onChoose,
  motion = true,
}: {
  compact?: boolean;
  previewHour?: number;
  onChoose?: () => void;
  motion?: boolean;
}) {
  const pm = useProviders();
  const current = pm.state.voice.form;
  return (
    <div role="group" aria-label="精灵形态" className={'ink-forms' + (compact ? ' compact' : '')}>
      {forms.map((name, i) => {
        const [label, cn] = name.split(' · ');
        return (
          <button
            type="button"
            key={name}
            title={name}
            aria-label={'变身为' + cn}
            aria-pressed={current === i}
            onClick={() => {
              pm.change((s) => ({ ...s, voice: { ...s.voice, form: i } }));
              onChoose?.();
            }}
          >
            <span className="ink-land">
              {!compact && <PetScenery form={i} motion={motion} previewHour={previewHour} wide />}
              <PixelPet form={i} size={compact ? 46 : 86} motion={motion} />
            </span>
            <span>{cn}</span>
            {!compact && <small>{label}</small>}
          </button>
        );
      })}
    </div>
  );
}
