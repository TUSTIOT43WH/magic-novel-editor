import { resolveConnection, errorMessage } from '../../../lib/providers/provider-client';
import { trusted } from '../../../lib/providers/provider-registry';

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const mode = form?.get('mode');
  if (!form || !['tts', 'stt'].includes(String(mode)))
    return Response.json({ error: '语音参数无效' }, { status: 400 });
  let target: ReturnType<typeof resolveConnection>;
  try {
    const c = JSON.parse(String(form.get('connection')));
    target = resolveConnection(request, c);
    if (
      !target.brand ||
      (target.brand.audioOnly && c.audioKind !== mode) ||
      (!target.brand.audioOnly &&
        (!trusted(target.brand.id, c.apiUrl) ||
          !target.brand.models.some((m) => m.id === target.model && (mode === 'tts' ? m.tts : m.stt))))
    )
      throw Error();
  } catch {
    return Response.json({ error: '请检查语音模型、密钥和服务地址' }, { status: 400 });
  }
  const { model, base, headers, options } = target;
  const audio = target.brand.models.find((m) => m.id === model && (mode === 'tts' ? m.tts : m.stt));
  // 专用语音服务的地址只能来自注册表。自定义服务使用兼容接口。
  const endpoint = audio?.audioService
    ? target.brand.urls[0] + audio.id
    : base + (mode === 'tts' ? '/audio/speech' : '/audio/transcriptions');
  const send = new Headers(headers);
  let body: string | FormData;
  if (mode === 'stt') {
    const file = form.get('file');
    if (!(file instanceof Blob) || !file.size || file.size > 12000000 || !/^audio\//.test(file.type))
      return Response.json({ error: '请提供 12 MB 以内的录音' }, { status: 400 });
    if (audio?.audioService === 'asr' && (file.type !== 'audio/wav' || file.size > 8 * 1024 * 1024))
      return Response.json({ error: '语音识别需要 8 MB 以内的 WAV 录音' }, { status: 400 });
    body = new FormData();
    body.set(
      'file',
      file,
      file.type === 'audio/wav'
        ? 'speech.wav'
        : 'speech.' + (file.type.includes('mp4') ? 'mp4' : file.type.includes('ogg') ? 'ogg' : 'webm'),
    );
    if (!audio?.audioService) {
      body.set('model', model);
      body.set(
        model === 'gpt-transcribe' ? 'languages[]' : 'language',
        form.get('language') === 'en-US' ? 'en' : 'zh',
      );
    }
    send.delete('Content-Type');
  } else {
    const input = String(form.get('text') || '');
    const voices = audio?.voices;
    const voice = String(form.get('voice') || voices?.[0]?.id || 'alloy');
    if (voices && !voices.some((x) => x.id === voice))
      return Response.json({ error: '请为当前语音模型重新选择音色' }, { status: 400 });
    const speed = Number(form.get('speed'));
    if (!input || input.length > 4000 || voice.length > 120 || !(speed >= 0.5 && speed <= 2))
      return Response.json({ error: '请检查朗读内容、音色和语速' }, { status: 400 });
    body = JSON.stringify(
      audio?.audioService === 'tts'
        ? { text: input, voice_id: voice, format: 'wav' }
        : { model, input, voice, speed, response_format: 'mp3' },
    );
  }
  try {
    const result = await fetch(endpoint, {
      method: 'POST',
      body,
      headers: send,
      redirect: 'manual',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(options.timeout * 1000)]),
    });
    if (!result.ok)
      return Response.json({ error: errorMessage(result.status, await result.text()) }, { status: 502 });
    if (mode === 'stt') {
      const data = (await result.json()) as { text?: string };
      if (typeof data.text !== 'string' || (target.key && data.text.includes(target.key))) throw Error();
      if (!data.text.trim())
        return Response.json({ error: '没有识别到说话声，请检查输入设备并重试。' }, { status: 422 });
      return Response.json({ text: data.text }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (
      !result.body ||
      !/^audio\/|^application\/octet-stream/i.test(result.headers.get('content-type') || '')
    )
      throw Error();
    return new Response(result.body, {
      headers: {
        'Content-Type': audio?.audioService === 'tts' ? 'audio/wav' : 'audio/mpeg',
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return Response.json({ error: '语音接口未返回有效结果，请检查网络或语音模型权限' }, { status: 502 });
  }
}
