import type { TextModelConnection } from '../text-model-presets';
import type { Voice } from './provider-types';

import { capability } from './provider-registry';

function audioService(c: TextModelConnection) {
  if (!c.provider) return;
  return capability({ provider: c.provider, url: c.apiUrl, protocol: c.protocol || 'chat', model: c.model })
    .audioService;
}

// 浏览器默认录制 WebM 或 MP4。仅对需要 PCM 的服务做本地解码、重采样和单声道编码。
export function pcmWave(samples: Float32Array) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buf);
  const tag = (offset: number, value: string) =>
    new Uint8Array(buf, offset, 4).set(new TextEncoder().encode(value));
  tag(0, 'RIFF');
  view.setUint32(4, buf.byteLength - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => {
    const x = Math.min(1, Math.max(-1, sample));
    view.setInt16(44 + i * 2, Math.round(x * (x < 0 ? 32768 : 32767)), true);
  });
  return new Blob([buf], { type: 'audio/wav' });
}
async function toWave(file: Blob) {
  try {
    const decoder = new OfflineAudioContext(1, 1, 16000);
    const decoded = await decoder.decodeAudioData(await file.arrayBuffer());
    return pcmWave(decoded.getChannelData(0));
  } catch {
    throw Error('无法转换录音，请重新录制或尝试其他浏览器。');
  }
}

async function audioRequest(c: TextModelConnection, voice: Voice, signal: AbortSignal, data: string | Blob) {
  if (!c.enabled) throw Error('请补充语音服务密钥');
  const body = new FormData();
  body.set('connection', JSON.stringify(c));
  body.set('language', voice.language);
  if (typeof data === 'string') {
    body.set('mode', 'tts');
    body.set('text', data);
    body.set('speed', String(voice.speed));
    body.set('voice', voice.voices[voice.form] || '');
  } else {
    body.set('mode', 'stt');
    const file = audioService(c) === 'asr' ? await toWave(data) : data;
    signal.throwIfAborted();
    body.set('file', file);
  }
  const r = await fetch('/api/providers/audio', { method: 'POST', body, signal });
  if (!r.ok)
    throw Error(
      ((await r.json().catch(() => ({}))) as { error?: string }).error ||
        '语音接口连接失败（' + r.status + '）',
    );
  return r;
}
export type SpeechPhase = 'starting' | 'listening' | 'transcribing';
type BrowserListener = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: () => void;
  onresult: (event: { results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } }> }) => void;
  onend: () => void;
  onerror: (event: { error: string }) => void;
};
export function browserListener() {
  const w = window as Window & {
    SpeechRecognition?: new () => BrowserListener;
    webkitSpeechRecognition?: new () => BrowserListener;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition;
}

const speechErrors: Record<string, string> = {
  'not-allowed': '麦克风权限被拒绝。请在地址栏的网站设置里允许使用麦克风。',
  'service-not-allowed': '浏览器未开放语音识别服务，请在「桌宠与语音」中指定语音识别接口。',
  'no-speech': '没有听到说话声，请检查输入设备并重试。',
  'audio-capture': '麦克风不可用，请检查输入设备或关闭占用麦克风的程序。',
  'language-not-supported': '浏览器不支持当前识别语言，请在「桌宠与语音」中切换语言。',
  network: '浏览器语音服务连接失败，请检查网络或在「桌宠与语音」中选择语音识别接口。',
  aborted: '听写已中断，请重试。',
};

// 两个入口共用录音生命周期。结束录音后继续等转写，取消或关闭则丢弃迟到的结果。
export function capture(
  c: TextModelConnection,
  voice: Voice,
  onText: (text: string) => void,
  onError: (msg: string) => void,
  done: () => void,
  change: (state: SpeechPhase, interim?: string) => void = () => {},
) {
  const controller = new AbortController();
  const { signal } = controller;
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let listener: BrowserListener | undefined;
  let timer = 0;
  let phase: SpeechPhase = 'starting';
  let heard = '';
  const release = () => stream?.getTracks().forEach((track) => track.stop());
  function abort() {
    if (signal.aborted) return;
    controller.abort();
    window.clearTimeout(timer);
    try {
      if (recorder?.state === 'recording') recorder.stop();
      listener?.abort();
    } catch {
      /* 设备可能已被系统释放。 */
    }
    release();
  }
  function finish(text: string, error?: string) {
    if (signal.aborted) return;
    abort();
    if (text.trim()) onText(text.trim());
    if (error || !text.trim()) onError(error || speechErrors['no-speech']);
    done();
  }
  function fail(message: string) {
    finish(heard, heard ? message + ' 已保留听到的内容，请核对。' : message);
  }
  function listening() {
    if (signal.aborted || phase !== 'starting') return;
    window.clearTimeout(timer);
    phase = 'listening';
    timer = window.setTimeout(stop, 60000);
    change(phase);
  }
  function stop() {
    if (signal.aborted || phase === 'transcribing') return;
    if (phase === 'starting' && !heard) {
      abort();
      done();
      return;
    }
    window.clearTimeout(timer);
    phase = 'transcribing';
    change(phase, heard);
    timer = window.setTimeout(() => fail('语音识别超时，请重试。'), listener ? 8000 : 90000);
    try {
      if (listener) listener.stop();
      else if (recorder?.state === 'recording') recorder.stop();
    } catch {
      fail('未能结束录音，请重新听写。');
    }
  }
  async function start() {
    if (c.unavailable || (c.profileId && !c.enabled))
      throw Error('请在「桌宠与语音」中检查语音识别模型和密钥。');
    if (!window.isSecureContext) throw Error('请通过 localhost 或 HTTPS 页面使用麦克风。');
    if (!c.profileId) {
      const API = browserListener();
      if (!API) throw Error('浏览器不支持听写，请在「桌宠与语音」中选择语音识别接口。');
      const api = new API();
      listener = api;
      api.lang = voice.language || 'zh-CN';
      api.interimResults = true;
      api.continuous = true;
      api.onstart = listening;
      // 连续识别返回当前会话的完整结果列表，同一条临时结果可能被多次更正。
      api.onresult = (event) => {
        if (signal.aborted) return;
        listening();
        const parts = Array.from(event.results, (r) => r[0]?.transcript || '');
        const text = parts.join(voice.language === 'en-US' ? ' ' : '').trim();
        if (text) heard = text;
        change(phase, heard);
      };
      api.onerror = (e) => fail(speechErrors[e.error] || '浏览器听写失败，请检查语音服务。');
      api.onend = () => finish(heard);
      api.start();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
      throw Error('当前浏览器无法录音，请换用支持录音的浏览器。');
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (signal.aborted) {
      release();
      return;
    }
    const rec = new MediaRecorder(stream);
    recorder = rec;
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    rec.onerror = () => fail('录音失败，请检查麦克风。');
    rec.onstop = async () => {
      release();
      if (signal.aborted) return;
      if (phase !== 'transcribing') stop();
      if (!chunks.length) {
        fail('没有录到声音，请等麦克风就绪再说话。');
        return;
      }
      try {
        const file = new Blob(chunks, { type: chunks[0].type || rec.mimeType || 'audio/webm' });
        const response = await audioRequest(c, voice, signal, file);
        const result = (await response.json()) as { text?: unknown };
        finish(typeof result.text === 'string' ? result.text : '');
      } catch (e) {
        fail(e instanceof Error ? e.message : '语音识别失败，请重试。');
      }
    };
    rec.start();
    listening();
  }
  change('starting');
  timer = window.setTimeout(() => fail('等待麦克风超时，请检查浏览器权限。'), 30000);
  void start().catch((e: unknown) => {
    if (e instanceof DOMException) {
      fail(e.name === 'NotAllowedError' ? speechErrors['not-allowed'] : speechErrors['audio-capture']);
    } else fail(e instanceof Error ? e.message : '无法开始听写。');
  });
  return { stop, abort };
}
export function speak(c: TextModelConnection, voice: Voice, text: string, done: (error?: string) => void) {
  if (c.unavailable) {
    done('请检查语音合成模型和密钥');
    return () => {};
  }
  const id = voice.voices[voice.form];
  if (!c.profileId) {
    if (!window.speechSynthesis) {
      done('浏览器不支持朗读');
      return () => {};
    }
    const line = new SpeechSynthesisUtterance(text);
    line.lang = voice.language;
    line.voice = window.speechSynthesis.getVoices().find((v) => v.voiceURI === id) || null;
    line.rate = voice.speed;
    line.pitch = voice.pitch;
    line.volume = voice.volume;
    line.onend = () => done();
    line.onerror = () => done('浏览器朗读失败');
    window.speechSynthesis.speak(line);
    return () => {
      line.onend = line.onerror = null;
      window.speechSynthesis.cancel();
    };
  }
  const controller = new AbortController();
  const player = new Audio();
  player.volume = voice.volume;
  let url = '';
  const cleanup = () => {
    player.onended = player.onerror = null;
    player.pause();
    if (url) URL.revokeObjectURL(url);
  };
  player.onerror = () => {
    cleanup();
    done('音频播放失败');
  };
  const parts = text.match(/[\s\S]{1,1600}/gu) || [];
  async function next() {
    const part = parts.shift();
    if (!part) {
      cleanup();
      done();
      return;
    }
    try {
      const blob = await (await audioRequest(c, voice, controller.signal, part)).blob();
      if (controller.signal.aborted) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      player.src = url;
      if (audioService(c) === 'tts') player.playbackRate = voice.speed;
      player.onended = next;
      await player.play();
    } catch (e) {
      cleanup();
      if (!controller.signal.aborted) done(e instanceof Error ? e.message : '语音合成失败');
    }
  }
  void next();
  return () => {
    controller.abort();
    cleanup();
  };
}
