'use client';

import {
  useEffect,
  useImperativeHandle,
  type RefObject,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { PixelPet, FormPicker, PetScenery } from './pet/PixelPet';
import { useBond } from './pet/Bond';
import { PetPlay, PlayButtons } from './pet/PetPlay';
import { usePetEdit, type PetManuscript } from './pet/PetEdit';
import { streamWords } from '../lib/pet/word-flight';
import { editIntent } from '../lib/pet/edit';
import type { Play } from '../lib/pet/play';
import { forms } from '../lib/providers/provider-types';
import type { Activity } from '../lib/pet/sprites';
import { clampPetPosition, spokenChapterCount, usePetAppearance } from './pet-appearance';
import './writing-pet.css';
import { useProviders } from './providers/use-providers';
import { usePetModels } from './providers/PetModels';
import { capture, speak, browserListener, type SpeechPhase } from '../lib/providers/voice-client';

type PetMode = 'ask' | 'write' | 'edit';
type WritingPetProps = {
  gear?: number;
  mood?: string;
  onCreative?: (tab: '读者模式' | '装扮商店') => void;
  editor?: PetManuscript;
  editLauncher: RefObject<(() => void) | null>;
  enabled: boolean;
  remember: (on: boolean) => void;
  launchTool?: (tab: 'audit' | 'assistant', button: HTMLButtonElement) => void;
  reading?: boolean;
  auditing?: boolean;
  onAsk: (text: string) => Promise<string | void> | string | void;
  onWrite: (text: string, chapterCount: number) => Promise<void> | void;
  onStop: () => void;
  busy?: boolean;
  bookId?: string;
  chapterTitle?: string;
};

const CHAPTER_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8];
export function WritingPet({
  gear,
  mood,
  onCreative,
  enabled,
  editor,
  editLauncher,
  remember,
  launchTool,
  reading,
  auditing,
  onAsk,
  onWrite,
  onStop,
  busy = false,
  chapterTitle,
}: WritingPetProps) {
  const { appearance, update } = usePetAppearance();
  const pm = useProviders();
  const models = usePetModels();
  const stt = pm.forTask('stt'),
    tts = pm.forTask('tts');
  const settings = pm.state.voice;
  const mic = useRef<ReturnType<typeof capture> | null>(null);
  const playing = useRef<(() => void) | null>(null);
  const [moving, setMoving] = useState<{ x: number; y: number }>();
  const drag = useRef<{
    startX: number;
    startY: number;
    x: number;
    y: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const hold = useRef<number | undefined>(undefined);
  const [play, setPlay] = useState<Play>();
  const skipLauncherClick = useRef(false);
  const [complete, setComplete] = useState(false);
  const position = moving || appearance.position;
  const panelId = useId();
  const launcher = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [phase, setPhase] = useState<SpeechPhase>();
  const pointerStart = useRef<number | null>(null);

  const requestId = useRef(0);
  const [open, setOpen] = useState(false);
  const [voice, setVoice] = useState<'available' | 'insecure' | 'unsupported'>('unsupported');
  const [canSpeak, setCanSpeak] = useState(false);
  const [mode, setMode] = useState<PetMode>('ask');
  const [count, setCount] = useState(1);
  const [draft, setDraft] = useState('');
  const [interim, setInterim] = useState('');
  const [micIssue, setMicIssue] = useState(false);
  const recording = !!phase;
  const [speaking, setSpeaking] = useState(false);
  const [action, setAction] = useState<PetMode | null>(null);
  const [answer, setAnswer] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [patted, pat] = useState(false);
  const [resting, rest] = useState(false);
  const [choosing, choose] = useState(false);
  const bond = useBond(settings.form, appearance.animate);
  const revision = usePetEdit(
    editor,
    launcher,
    settings.form,
    appearance.animate,
    !enabled || busy || !!action,
    setError,
    () => setDraft(''),
    bond.earn,
  );
  const editorScope = editor?.scope;
  const manuscript = editor?.input;
  useEffect(() => {
    if (
      !enabled ||
      !busy ||
      action !== 'write' ||
      !appearance.animate ||
      !manuscript?.current ||
      !launcher.current ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    return streamWords(manuscript.current, launcher.current, settings.form);
  }, [enabled, busy, action, appearance.animate, manuscript, editorScope, settings.form]);
  if (!editor && mode === 'edit') setMode('ask');
  useImperativeHandle(editLauncher, () => () => {
    if (revision.inlinePreview) {
      setOpen(true);
      return;
    }
    if (!enabled || !editor || action || busy || recording || revision.active) return;
    revision.chooseRange(false);
    setPlay(undefined);
    rest(false);
    setError('');
    setNotice('');
    setMode('edit');
    setOpen(true);
  });
  const occupied = revision.active || busy || !!action || recording || speaking || !!auditing;
  const canPlay = enabled && !occupied;
  if (!canPlay && play) setPlay(undefined);
  useEffect(() => {
    function cancel() {
      window.clearTimeout(hold.current);
      drag.current = null;
      setMoving(undefined);
      setPlay(undefined);
    }
    if (!enabled) return;
    window.addEventListener('blur', cancel);
    return () => {
      window.clearTimeout(hold.current);
      window.removeEventListener('blur', cancel);
    };
  }, [enabled, occupied]);
  useEffect(() => {
    if (!patted) return;
    const timer = window.setTimeout(() => pat(false), 1200);
    return () => window.clearTimeout(timer);
  }, [patted]);
  useEffect(() => {
    if (!enabled || open || occupied || moving || reading || play || resting) return;
    const timer = window.setTimeout(() => rest(true), 90000);
    return () => window.clearTimeout(timer);
  }, [enabled, open, occupied, moving, reading, play, resting]);

  useEffect(() => {
    if (!complete) return;
    const timeout = window.setTimeout(() => setComplete(false), 1400);
    return () => window.clearTimeout(timeout);
  }, [complete]);

  useEffect(() => {
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) return;
      setVoice(!window.isSecureContext ? 'insecure' : browserListener() ? 'available' : 'unsupported');
      setCanSpeak('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window);
    });
    return () => {
      disposed = true;
      requestId.current += 1;

      playing.current?.();
      mic.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);

  function stopReading() {
    playing.current?.();
    playing.current = null;
    setSpeaking(false);
  }

  function cancelMic() {
    mic.current?.abort();
    mic.current = null;
    pointerStart.current = null;
    setPhase(undefined);
    setInterim('');
  }
  function toggleMic() {
    if (mic.current) {
      if (phase === 'transcribing' || phase === 'starting') cancelMic();
      else mic.current.stop();
      return;
    }
    if (busy || action) return;
    stopReading();
    setNotice('');
    setError('');
    setMicIssue(false);
    mic.current = capture(
      stt,
      settings,
      (text) => {
        setDraft((old) => [old.trimEnd(), text].filter(Boolean).join(' '));
        const requested = editIntent(text);
        if (mode === 'edit' && requested) revision.chooseOperation(requested);
      },
      (message) => {
        setMicIssue(true);
        setError(message);
      },
      () => {
        mic.current = null;
        pointerStart.current = null;
        setPhase(undefined);
        setInterim('');
      },
      (state, partial) => {
        setPhase(state);
        setInterim(partial || '');
      },
    );
  }
  const micKey = appearance.micKey ?? 'KeyM';
  const sendKey = appearance.sendKey ?? 'mod';
  const micHint = micKey === 'off' ? '' : 'Alt+' + micKey.slice(-1);
  const sendHint = sendKey === 'off' ? '' : sendKey === 'enter' ? 'Enter' : 'Ctrl/⌘+Enter';
  const canDictate = voice === 'available' || !!stt.profileId || !!stt.unavailable;
  // 听写可从正文唤起，发送只在桌宠输入框生效。
  useEffect(() => {
    if (!enabled || micKey === 'off') return;
    function listen(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat ||
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.code !== micKey
      )
        return;
      const target = event.target;
      if (
        document.querySelector('dialog[open], [aria-modal="true"]') ||
        (target instanceof HTMLElement &&
          !target.closest('.writing-pet') &&
          !target.matches('.manuscript-input') &&
          (target.isContentEditable || target.matches('textarea,input,select')))
      )
        return;
      if (busy || action || revision.active || phase === 'transcribing' || phase === 'starting') return;
      event.preventDefault();
      setOpen(true);
      setPlay(undefined);
      rest(false);
      input.current?.focus({ preventScroll: true });
      if (canDictate) toggleMic();
    }
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  });

  function pressMicrophone(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerStart.current = mic.current ? null : performance.now();
    toggleMic();
  }
  function releaseMicrophone() {
    const from = pointerStart.current;
    pointerStart.current = null;
    // 首次授权时，松开鼠标不应把还没开始的录音丢掉。
    if (from !== null && phase === 'listening' && performance.now() - from >= 420) mic.current?.stop();
  }
  function closePanel() {
    if (!revision.inlinePreview) revision.reset();
    cancelMic();
    models.clear();
    stopReading();
    choose(false);
    setOpen(false);
    launcher.current?.focus({ preventScroll: true });
  }

  function stopTask() {
    requestId.current += 1;
    onStop();
    setAction(null);
    setNotice('已请求停止，输入仍保留。');
  }

  async function submit() {
    const text = draft.trim();
    if ((!text && mode !== 'edit') || busy || action || recording || revision.active) return;
    const id = ++requestId.current;
    stopReading();
    setNotice('');
    setError('');
    setMicIssue(false);
    const operation = mode === 'edit' ? revision.operation : mode === 'ask' ? editIntent(text) : undefined;
    if (operation) {
      const explicit = mode === 'edit';
      setMode('edit');
      revision.begin(operation, text, explicit);
      return;
    }
    const continuation = mode === 'ask' && /^(?:请|帮我|请帮我)?(?:接着写|接着往下写|继续写|续写)/.test(text);
    setAction(continuation ? 'write' : mode);
    if (mode === 'ask') setAnswer('');
    try {
      if (mode === 'ask' && !continuation) {
        const reply = models.handle(text) || (await onAsk(text));
        if (requestId.current !== id) return;
        if (reply) setAnswer(reply);
      } else {
        const chapters = spokenChapterCount(text, continuation ? 1 : count);
        await onWrite(text, chapters);
        if (requestId.current !== id) return;
        if (chapters > 1) closePanel();
      }
      setComplete(true);
      setDraft('');
    } catch (cause) {
      if (requestId.current === id) setError(cause instanceof Error ? cause.message : '任务失败，请重试。');
    } finally {
      if (requestId.current === id) setAction(null);
    }
  }

  function readAnswer() {
    if (recording || !answer) return;
    if (speaking) {
      stopReading();
      return;
    }
    setSpeaking(true);
    playing.current = speak(tts, settings, answer, (error) => {
      if (error) setError(error);
      setSpeaking(false);
      playing.current = null;
    });
  }

  function petAction(): Exclude<Activity, 'typing' | 'greet' | 'gulp' | 'digest' | 'spit'> {
    if (moving) return 'drag';
    if (recording) return 'listening';
    if (speaking) return 'speaking';
    if (action) return action === 'write' ? 'writing' : 'thinking';
    if (play && canPlay) return play;
    if (error && open) return 'error';
    if (complete) return 'complete';
    if (patted) return 'pat';
    if (auditing || reading) return 'reading';
    if (busy) return 'writing';
    return resting && !open ? 'sleep' : 'idle';
  }
  const activity = petAction();
  const status = {
    idle: '待命',
    sleep: '休眠',
    complete: '已完成',
    listening: '正在聆听',
    writing: '正在准备草稿',
    thinking: '正在查阅与思考',
    speaking: '正在朗读',
    pat: '你好呀',
    trick: '表演中',
    snack: '吃星星糖',
    fetch: '追球中',
    drag: '移动中',
    error: '任务遇到了问题',
    reading: auditing ? '正在审校' : '正在阅读',
  }[activity];
  const form = settings.form;
  function showTool(tab: 'assistant' | 'audit') {
    if (!launcher.current) return;
    closePanel();
    launchTool?.(tab, launcher.current);
  }
  const voiceHelp =
    phase === 'starting'
      ? '正在启用麦克风，请确认浏览器权限。'
      : phase === 'listening'
        ? '正在听写，单击结束录音，长按时松开即可。'
        : phase === 'transcribing'
          ? '正在转写，完成后会填入输入框。'
          : stt.profileId
            ? '语音将发送到 ' +
              (stt.model === '/v1/tools/asr' ? 'DeepSeek' : stt.model) +
              ' 转写。单击启停或按住说话，最长 60 秒。'
            : voice === 'available'
              ? '单击启停或按住说话。浏览器可能使用在线语音识别。'
              : voice === 'insecure'
                ? '语音需要 HTTPS 或 localhost，可以直接输入文字。'
                : '浏览器不支持听写，可在「桌宠与语音」中选择语音识别接口。';

  const launcherStyle = {
    '--pet-size': appearance.size + 'px',
    '--pet-x': position ? position.x + 'px' : undefined,
    '--pet-y': position ? position.y + 'px' : undefined,
  } as CSSProperties;
  const pet = (
    <div
      className="writing-pet"
      data-expanded={open}
      data-activity={activity}
      data-play={canPlay ? play : undefined}
      data-enabled={enabled}
      data-free={Boolean(position)}
      data-open-left={!position || position.x > 420}
      data-motion={appearance.animate}
      style={launcherStyle}
    >
      {enabled && appearance.scenery && <PetScenery form={form} motion={appearance.animate} />}
      {models.popup(
        canPlay && (
          <>
            <h3 className="ink-play-title">
              和{forms[form]?.split(' · ')[1]}互动
              <small>长按也能摸头</small>
            </h3>
            <PlayButtons
              form={form}
              motion={appearance.animate}
              onPlay={(kind) => {
                models.show(undefined);
                if (open) closePanel();
                rest(false);
                bond.earn(kind);
                setPlay(kind);
                launcher.current?.focus({ preventScroll: true });
              }}
            />
          </>
        ),
        appearance.animate,
      )}
      {play && canPlay && (
        <PetPlay launcher={launcher} kind={play} form={form} motion={appearance.animate} onEnd={setPlay} />
      )}
      {enabled && bond.feedback}
      {revision.inlinePreview}
      {!open && revision.compactReview}
      {revision.progress}
      {enabled && open && !revision.progress && (
        <section
          id={panelId}
          className="writing-pet-panel"
          aria-label="写作小宠物"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              closePanel();
            }
          }}
        >
          <header className="writing-pet-header">
            <button
              className="ink-change"
              type="button"
              title="切换精灵形态"
              aria-label="切换精灵形态"
              aria-expanded={choosing}
              onClick={() => choose(!choosing)}
            >
              <PixelPet
                skin={bond.skin}
                gear={gear}
                mood={mood}
                form={form}
                activity={activity}
                size={52}
                motion={appearance.animate}
              />
            </button>
            <div>
              <h2>墨灵 · {forms[form]?.split(' · ')[1]}</h2>
              <p role="status">
                {status}
                {activity === 'idle' && mood ? ' · ' + mood : ''}
                {chapterTitle ? ' · ' + chapterTitle : ''}
              </p>
            </div>
            <button type="button" className="writing-pet-close" aria-label="收起小宠物" onClick={closePanel}>
              ×
            </button>
          </header>
          {revision.review || (
            <>
              {revision.undo}
              {bond.panel}
              {onCreative && (
                <div className="ink-tools">
                  <button
                    type="button"
                    disabled={occupied}
                    onClick={() => {
                      closePanel();
                      onCreative('读者模式');
                    }}
                  >
                    读者模式
                  </button>
                  <button
                    type="button"
                    disabled={occupied}
                    onClick={() => {
                      closePanel();
                      onCreative('装扮商店');
                    }}
                  >
                    装扮商店
                  </button>
                </div>
              )}
              {choosing && (
                <div className="ink-switch">
                  <FormPicker
                    compact
                    motion={appearance.animate}
                    onChoose={() => {
                      choose(false);
                      pat(true);
                    }}
                  />
                </div>
              )}
              {launchTool && (
                <div className="ink-tools">
                  <button type="button" onClick={() => showTool('audit')}>
                    连贯性审校
                  </button>
                  <button type="button" onClick={() => showTool('assistant')}>
                    提问助手
                  </button>
                </div>
              )}
              <form
                className="writing-pet-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <div className="writing-pet-modes" aria-label="任务类型" role="group">
                  <button
                    type="button"
                    aria-pressed={mode === 'ask'}
                    disabled={!!action || recording}
                    onClick={() => setMode('ask')}
                  >
                    问问题
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === 'write'}
                    disabled={!!action}
                    onClick={() => setMode('write')}
                  >
                    写草稿
                  </button>
                  {editor && (
                    <button
                      type="button"
                      aria-pressed={mode === 'edit'}
                      disabled={!!action || recording}
                      onClick={() => {
                        setMode('edit');
                        setError('');
                      }}
                    >
                      吞字改稿
                    </button>
                  )}
                </div>
                {mode === 'edit' && (
                  <>
                    {revision.controls}
                    <small className="writing-pet-help">
                      先选中正文，或选择光标所在段。改稿会先预览，删除需确认。
                    </small>
                  </>
                )}
                {mode === 'write' && (
                  <label className="writing-pet-count">
                    生成范围
                    <select
                      value={count}
                      disabled={!!action}
                      onChange={(event) => setCount(Number(event.target.value))}
                    >
                      {CHAPTER_COUNTS.map((value) => (
                        <option key={value} value={value}>
                          {value === 1 ? '本章' : `连续 ${value} 章`}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <textarea
                  ref={input}
                  aria-label={mode === 'edit' ? '改稿要求' : mode === 'ask' ? '想问的问题' : '写作要求'}
                  rows={4}
                  value={interim ? [draft.trimEnd(), interim].filter(Boolean).join(' ') : draft}
                  readOnly={recording}
                  disabled={!!action}
                  placeholder={
                    mode === 'edit'
                      ? '可选，例如让这一段更紧张，保留原来的对话。'
                      : mode === 'ask'
                        ? '比如：主角上次去码头时遇到了谁？'
                        : '比如：写两人在雨夜重逢，节奏慢一点。'
                  }
                  onKeyDown={(event) => {
                    if (
                      sendKey === 'off' ||
                      event.key !== 'Enter' ||
                      event.shiftKey ||
                      event.altKey ||
                      event.nativeEvent.isComposing ||
                      event.nativeEvent.keyCode === 229 ||
                      event.defaultPrevented
                    )
                      return;
                    if ((event.ctrlKey || event.metaKey) !== (sendKey === 'mod')) return;
                    event.preventDefault();
                    if (!event.repeat && !mic.current) void submit();
                  }}
                  onChange={(event) => setDraft(event.target.value)}
                />
                <div className="writing-pet-actions">
                  {canDictate && (
                    <button
                      className="writing-pet-mic"
                      title={micHint || undefined}
                      aria-keyshortcuts={micHint || undefined}
                      type="button"
                      aria-pressed={recording}
                      aria-label={phase === 'transcribing' ? '取消转写' : recording ? '停止听写' : '启动听写'}
                      disabled={busy || !!action}
                      onPointerDown={pressMicrophone}
                      onPointerUp={releaseMicrophone}
                      onPointerCancel={releaseMicrophone}
                      onClick={(event) => {
                        if (event.detail === 0) toggleMic();
                      }}
                    >
                      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                        <rect x="7" y="2.5" width="6" height="10" rx="3" />
                        <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v3m-2.5 0h5" />
                      </svg>
                      {phase === 'transcribing' ? '取消转写' : recording ? '结束录音' : '语音输入'}
                    </button>
                  )}
                  {action ? (
                    <button
                      key="stop"
                      type="button"
                      className="writing-pet-stop"
                      onClick={(event) => {
                        event.preventDefault();
                        stopTask();
                      }}
                    >
                      停止任务
                    </button>
                  ) : (
                    <button
                      key="send"
                      type="submit"
                      className="writing-pet-send"
                      title={sendHint || undefined}
                      aria-keyshortcuts={
                        sendKey === 'mod' ? 'Control+Enter Meta+Enter' : sendHint || undefined
                      }
                      disabled={(!draft.trim() && mode !== 'edit') || busy || recording}
                    >
                      {mode === 'edit'
                        ? revision.operation === '删除'
                          ? '预览删除'
                          : '吞字并' + revision.operation
                        : mode === 'ask'
                          ? '发送问题'
                          : count === 1
                            ? '生成本章草稿'
                            : '查看多章计划'}
                    </button>
                  )}
                </div>
                <p className="writing-pet-help" role="status">
                  {[
                    canDictate && micHint ? micHint + ' 听写' : '',
                    sendHint ? sendHint + ' 发送' : '',
                    sendKey === 'enter' ? 'Shift+Enter 换行' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  {((canDictate && micHint) || sendHint) && <br />}
                  {voiceHelp}
                </p>
                {((micIssue && error) || (voice !== 'available' && !stt.profileId)) && (
                  <button
                    type="button"
                    className="ink-voice-settings"
                    onClick={() => {
                      closePanel();
                      pm.settings('语音服务');
                    }}
                  >
                    检查语音识别设置
                  </button>
                )}
                {busy && !action && (
                  <button type="button" className="writing-pet-stop" onClick={stopTask}>
                    暂停当前任务
                  </button>
                )}
                {notice && (
                  <p className="writing-pet-help" role="status">
                    {notice}
                  </p>
                )}
                {error && (
                  <p className="writing-pet-error" role="alert">
                    {error}
                  </p>
                )}
              </form>
              {answer && mode === 'ask' && (
                <section className="writing-pet-reply" aria-label="小宠物回答">
                  <div>
                    <h3>回答</h3>
                    {(canSpeak || tts.profileId) && (
                      <button type="button" disabled={recording} onClick={readAnswer}>
                        {speaking ? '停止朗读' : '朗读回答'}
                      </button>
                    )}
                  </div>
                  <p>{answer}</p>
                  {models.candidates}
                </section>
              )}
              <footer className="writing-pet-footer">
                <details
                  className="writing-pet-preferences"
                  onToggle={(event) => {
                    if (event.currentTarget.open) {
                      const section = event.currentTarget.closest('section');
                      if (section) section.scrollTop = section.scrollHeight;
                    }
                  }}
                >
                  <summary>外观与语音</summary>
                  <label>
                    听写快捷键
                    <select
                      aria-label="听写快捷键"
                      value={micKey}
                      onChange={(e) => update({ micKey: e.target.value as typeof micKey })}
                    >
                      <option value="KeyM">Alt+M</option>
                      <option value="KeyJ">Alt+J</option>
                      <option value="off">关闭</option>
                    </select>
                  </label>
                  <label>
                    发送快捷键
                    <select
                      aria-label="发送快捷键"
                      value={sendKey}
                      onChange={(e) => update({ sendKey: e.target.value as typeof sendKey })}
                    >
                      <option value="mod">Ctrl/⌘+Enter</option>
                      <option value="enter">Enter</option>
                      <option value="off">关闭</option>
                    </select>
                  </label>
                  <label>
                    大小
                    <input
                      aria-label="小宠物大小"
                      type="range"
                      min="40"
                      max="144"
                      step="1"
                      value={appearance.size}
                      onChange={(e) => update({ size: Number(e.target.value) })}
                    />
                    {appearance.size} px
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      choose(true);
                      input.current?.closest('section')?.scrollTo({ top: 0 });
                    }}
                  >
                    切换形态
                  </button>
                  <label>
                    <input
                      type="checkbox"
                      checked={appearance.animate}
                      onChange={(event) => update({ animate: event.target.checked })}
                    />{' '}
                    宠物动画
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={appearance.scenery}
                      onChange={(e) => update({ scenery: e.target.checked })}
                    />
                    随时间变化的背景装饰
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      closePanel();
                      pm.settings('语音服务');
                    }}
                  >
                    模型与语音设置
                  </button>
                  <button type="button" onClick={() => update({ position: undefined })}>
                    恢复默认位置
                  </button>
                </details>
                <button
                  type="button"
                  onClick={() => {
                    if (action) stopTask();
                    closePanel();
                    remember(false);
                  }}
                >
                  停用小宠物
                </button>
              </footer>
            </>
          )}
        </section>
      )}
      <button
        ref={launcher}
        data-skin={bond.skin}
        data-gear={gear}
        title={
          enabled
            ? forms[form] + ' · 单击聊天，长按摸头，右键互动与变身，拖动停靠'
            : '启用墨灵 · 像素创作精灵'
        }
        onPointerEnter={() => rest(false)}
        onContextMenu={(e) => {
          e.preventDefault();
          if (drag.current) return;
          setPlay(undefined);
          models.show({ x: e.clientX, y: e.clientY });
        }}
        onKeyDown={(event) => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            const box = event.currentTarget.getBoundingClientRect();
            setPlay(undefined);
            models.show({ x: box.left, y: box.top });
          }
        }}
        className="writing-pet-launcher"
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={open ? '收起写作小宠物' : enabled ? '打开写作小宠物' : '启用写作小宠物'}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          skipLauncherClick.current = false;
          rest(false);
          if (!enabled) return;
          const rect = event.currentTarget.getBoundingClientRect();
          setPlay(undefined);
          drag.current = {
            startX: event.clientX,
            startY: event.clientY,
            x: rect.left,
            y: rect.top,
            moved: false,
            pointerId: event.pointerId,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
          // 按住不动才摸头，超过拖动阈值就交给原有停靠逻辑。
          if (canPlay)
            hold.current = window.setTimeout(() => {
              if (!drag.current || drag.current.moved) return;
              skipLauncherClick.current = true;
              bond.earn('pat');
              setPlay('pat');
            }, 420);
        }}
        onPointerMove={(event) => {
          const current = drag.current;
          if (!current || current.pointerId !== event.pointerId || skipLauncherClick.current) return;
          const dx = event.clientX - current.startX;
          const dy = event.clientY - current.startY;
          if (current.moved || Math.hypot(dx, dy) > 6) {
            window.clearTimeout(hold.current);
            current.moved = true;
            setMoving(clampPetPosition(current.x + dx, current.y + dy, appearance.size));
          }
        }}
        onPointerUp={(event) => {
          const current = drag.current;
          if (current?.pointerId !== event.pointerId) return;
          window.clearTimeout(hold.current);
          drag.current = null;
          if (current.moved) {
            skipLauncherClick.current = true;
            update({
              position: clampPetPosition(
                current.x + event.clientX - current.startX,
                current.y + event.clientY - current.startY,
                appearance.size,
                true,
              ),
            });
          }
          setMoving(undefined);
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.pointerId !== event.pointerId) return;
          window.clearTimeout(hold.current);
          drag.current = null;
          setPlay(undefined);
          setMoving(undefined);
        }}
        onClick={(event) => {
          if (skipLauncherClick.current && event.detail !== 0) {
            skipLauncherClick.current = false;
            return;
          }
          setPlay(undefined);
          pat(true);
          rest(false);
          if (open) {
            closePanel();
            return;
          }
          if (!enabled) remember(true);
          setOpen(true);
        }}
      >
        <PixelPet
          form={form}
          activity={enabled ? activity : 'idle'}
          skin={bond.skin}
          gear={gear}
          mood={mood}
          companion={enabled && !open}
          size={enabled ? appearance.size : 36}
          motion={enabled && appearance.animate}
        />
        {!enabled && <span>墨灵</span>}
      </button>
    </div>
  );
  return enabled ? createPortal(pet, document.body) : pet;
}
