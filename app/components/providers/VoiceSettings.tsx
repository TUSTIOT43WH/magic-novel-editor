'use client';
import { useEffect, useRef, useState } from 'react';
import { capture, speak, type SpeechPhase } from '../../lib/providers/voice-client';
import { capability } from '../../lib/providers/provider-registry';
import { usePetEnabled } from '../pet-appearance';
import { sceneTimes } from '../../lib/pet/scenery';
import { FormPicker } from '../pet/PixelPet';
import { forms, type Voice } from '../../lib/providers/provider-types';
import { useProviders } from './use-providers';
import { Assignment } from './ModelAssignment';

export function VoiceSettings({ add }: { add: () => void }) {
  const { state, change, forTask } = useProviders();
  const [petEnabled, enablePet] = usePetEnabled();
  const [preview, setPreview] = useState('');
  const v = state.voice;
  const patch = (updates: Partial<Voice>) => change((s) => ({ ...s, voice: { ...s.voice, ...updates } }));
  const [voices, set] = useState<SpeechSynthesisVoice[]>([]);
  const [note, show] = useState('');
  const [busy, work] = useState('');
  const [micPhase, setMicPhase] = useState<SpeechPhase>();
  const mic = useRef<ReturnType<typeof capture> | null>(null);
  const cancel = useRef<(() => void) | undefined>(undefined);
  const stt = forTask('stt'),
    tts = forTask('tts');
  useEffect(() => {
    const refresh = () => set(window.speechSynthesis?.getVoices() || []);
    refresh();
    window.speechSynthesis?.addEventListener('voiceschanged', refresh);
    return () => {
      cancel.current?.();
      mic.current?.abort();
      window.speechSynthesis?.removeEventListener('voiceschanged', refresh);
    };
  }, []);
  function test() {
    if (mic.current) {
      if (micPhase === 'transcribing') {
        mic.current.abort();
        mic.current = null;
        setMicPhase(undefined);
        work('');
        show('已取消转写');
      } else mic.current.stop();
      return;
    }
    work('mic');
    mic.current = capture(
      stt,
      v,
      show,
      show,
      () => {
        mic.current = null;
        work('');
      },
      (phase, interim) => {
        setMicPhase(phase);
        show(
          phase === 'starting'
            ? '正在启用麦克风…'
            : phase === 'transcribing'
              ? '正在转写…'
              : interim || '正在听写…',
        );
      },
    );
  }
  const source = state.profiles.find((p) => p.id === stt.profileId);
  const automatic = source && capability(source, stt.model).audioService === 'asr';
  const profile = state.profiles.find((p) => p.id === tts.profileId);
  const meta = profile && capability(profile, tts.model);
  const options = tts.profileId
    ? (meta?.voices || []).map((x) => [x.id, x.name])
    : voices.map((x) => [x.voiceURI, x.name]);
  return (
    <div className="pm-stack">
      <div className="pm-row">
        <h3 className="pm-grow">墨灵 · 像素创作精灵</h3>
        {petEnabled ? (
          <small>已启用 · 拖动可更换位置</small>
        ) : (
          <button className="pm-main" onClick={() => enablePet(true)}>
            开启桌宠
          </button>
        )}
      </div>
      <div className="pm-row">
        <small className="pm-grow">
          单击聊天，长按摸头，右键可喂糖、抛球或表演专属动作。切换形态会同步切换音色。背景跟随本地时间，预览只影响下方卡片。
        </small>
        <label className="ink-time-preview">
          时段预览
          <select aria-label="时段预览" value={preview} onChange={(e) => setPreview(e.target.value)}>
            <option value="">跟随本地时间</option>
            {sceneTimes.map((t) => (
              <option key={t.hour} value={t.hour}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <FormPicker previewHour={preview ? Number(preview) : undefined} />
      <small>
        默认使用浏览器语音，可能需要联网。可复用支持语音的已有授权，或添加兼容接口。开启云端后将把录音或朗读文字发给所选服务，测试和调用可能计费。
      </small>
      <Assignment task="stt" />
      <Assignment task="tts" />
      {meta?.notice && <small className="bad">{meta.notice}</small>}
      <div className="pm-row">
        <button onClick={add}>＋ 自定义语音服务</button>
        <label>
          识别语言{' '}
          <select
            aria-label="识别语言"
            disabled={automatic}
            value={automatic ? 'auto' : v.language}
            onChange={(e) => patch({ language: e.target.value })}
          >
            {automatic && <option value="auto">自动识别</option>}
            <option value="zh-CN">普通话</option>
            <option value="en-US">英语</option>
          </select>
        </label>
      </div>
      <div className="pm-fields">
        {forms.map((name, i) => (
          <label key={name}>
            {name}
            {meta?.voices ? (
              <select
                aria-label={name + '音色'}
                value={v.voices[i]}
                onChange={(e) => patch({ voices: v.voices.map((x, j) => (i === j ? e.target.value : x)) })}
              >
                <option value="">默认 · {meta.voices[0].name}</option>
                {options.map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <input
                  aria-label={name + '音色'}
                  list={'voice-' + i}
                  value={v.voices[i]}
                  onChange={(e) => patch({ voices: v.voices.map((x, j) => (i === j ? e.target.value : x)) })}
                  placeholder={tts.profileId ? '输入音色 ID，留空默认 alloy' : '浏览器默认'}
                />
                <datalist id={'voice-' + i}>
                  {options.map(([id, title]) => (
                    <option key={id} value={id}>
                      {title}
                    </option>
                  ))}
                </datalist>
              </>
            )}
          </label>
        ))}
      </div>
      <div className="pm-row">
        <label>
          当前音色绑定
          <select
            aria-label="当前音色绑定"
            value={v.form}
            onChange={(e) => patch({ form: Number(e.target.value) })}
          >
            {forms.map((f, i) => (
              <option key={f} value={i}>
                {f}
              </option>
            ))}
          </select>
        </label>
        {(['speed', 'pitch', 'volume'] as const).map((key, i) => (
          <label key={key}>
            {['语速', '音调', '音量'][i]} · {v[key]}
            <input
              type="range"
              min={i === 2 ? 0 : 0.5}
              max={i === 2 ? 1 : 2}
              step={0.1}
              value={v[key]}
              disabled={!!tts.profileId && key === 'pitch'}
              onChange={(e) => patch({ [key]: Number(e.target.value) })}
            />
          </label>
        ))}
      </div>
      {tts.profileId && <small>使用 AI 合成语音。音调由服务商控制，仅浏览器语音支持独立调节。</small>}
      <div className="pm-row">
        <button
          disabled={busy === 'mic'}
          onClick={() => {
            if (busy === 'play') {
              cancel.current?.();
              work('');
              return;
            }
            work('play');
            show('');
            cancel.current = speak(tts, v, '你好，我是你的创作精灵。今天的故事从哪里开始？', (msg) => {
              work('');
              show(msg || '试听结束');
            });
          }}
        >
          {busy === 'play' ? '停止试听' : '试听音色'}
        </button>
        <button disabled={busy === 'play'} onClick={test}>
          {busy === 'mic' ? (micPhase === 'transcribing' ? '取消转写' : '结束录音') : '测试语音识别'}
        </button>
        <span role="status">{note}</span>
      </div>
    </div>
  );
}
