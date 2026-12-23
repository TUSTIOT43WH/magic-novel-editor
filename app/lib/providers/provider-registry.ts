import { presets } from './provider-presets';
import { normalizeCustomModelEndpoint } from '../text-model-presets';
import type { Managed, ModelInfo, Profile, Protocol, Task, Tuning } from './provider-types';

export { presets };
export const protocols = { chat: 'Chat Completions', responses: 'Responses API', anthropic: 'Anthropic Messages' };
export function registry(id: string) {
  const preset = presets.find((p) => p.id === id);
  if (!preset) throw Error('供应商不存在，请重新选择');
  return preset;
}
export const defaultOptions: Tuning = { stream: true, timeout: 180, headers: '', extra: '' };
export function newProfile(provider: string): Profile {
  const p = registry(provider);
  return {
    id: crypto.randomUUID(),
    ...(p.audioOnly ? { audioKind: 'stt' as const } : {}),
    provider,
    name: p.name,
    url: p.urls[0],
    protocol: p.protocol,
    key: '',
    remember: false,
    model: p.models[0]?.id || '',
    cache: [],
    stars: [],
    aliases: {},
    favorite: false,
    options: { ...defaultOptions },
  };
}
export function urlBase(url: string) {
  return url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(chat\/completions|messages|responses|audio\/speech|audio\/transcriptions)$/, '');
}
export function trusted(id: string, url: string) {
  const p = registry(id);
  if (p.region === 'custom') return false;
  const base = urlBase(url);
  return (
    (p.urls.includes(base) && !base.includes('{')) ||
    Boolean(
      p.workspace &&
        /^https:\/\/[\da-z-]{1,80}\.(cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com\/compatible-mode\/v1$/i.test(
          base,
        ),
    )
  );
}
export function capability(
  p: Pick<Profile, 'provider' | 'url' | 'protocol' | 'model' | 'test'>,
  model = p.model,
): ModelInfo {
  const item = registry(p.provider);
  const known =
    trusted(p.provider, p.url) &&
    item.models.find((m) => m.id === model && (m.protocol === p.protocol || m.tts || m.stt));
  const info = known || { id: model, protocol: p.protocol };
  const report = p.test;
  // 只把实际通过的附加测试作为本配置的补充能力。测试超时或失败并不代表不支持。
  if (!report || report.error || report.model !== model) return info;
  return {
    ...info,
    ...(report.tools === '通过' ? { tools: true } : {}),
    ...(report.stream === '通过' ? { stream: true } : {}),
  };
}
export function allModels(p: Profile, task?: Task) {
  const brand = registry(p.provider);
  if (task === 'tts' || task === 'stt') {
    if (brand.audioOnly) return p.audioKind === task && p.model ? [p.model] : [];
    return brand.models.filter((m) => m[task] && trusted(p.provider, p.url)).map((m) => m.id);
  }
  if (brand.audioOnly) return [];
  const ids = [
    ...new Set([
      p.model,
      ...brand.models.filter((m) => !m.tts && !m.stt).map((m) => m.id),
      ...p.cache,
      ...(p.manual || []),
      ...p.stars,
    ]),
  ].filter((id) => id && !brand.models.some((m) => m.id === id && (m.stt || m.tts)));
  const stars = new Set(p.stars);
  const rank = (id: string) => {
    const star = stars.has(id) ? 0 : 1;
    if (task !== 'vision' && task !== 'assistant' && task !== 'petTools') return star;
    const m = capability(p, id);
    const needed =
      task === 'vision' ? m.images : task === 'petTools' || task === 'assistant' ? m.tools : undefined;
    return (needed === true ? 0 : needed === false ? 4 : 2) + star;
  };
  return ids.sort((a, b) => rank(a) - rank(b));
}
export function labels(p: Profile, model = p.model) {
  if (registry(p.provider).audioOnly) return [p.audioKind === 'tts' ? '语音合成 · 未实测' : '语音识别 · 未实测'];
  const m = capability(p, model);
  const report = p.test?.model === model && !p.test.error ? p.test : undefined;
  const tags = [
    m.context && m.context >= 128000 && '长上下文',
    m.fast && '快速响应',
    m.reasoning && '深度推理',
    m.images && '多模态',
    report?.tools ? (report.tools === '通过' ? '工具调用已通过' : '工具调用未通过') : m.tools && '工具调用',
    m.structured && '结构化输出',
    report?.stream ? (report.stream === '通过' ? '流式已通过' : '流式未通过') : m.stream && '流式',
    m.tts && '语音合成',
    m.stt && '语音识别',
  ].filter(Boolean) as string[];
  return tags.length ? tags : ['能力未验证'];
}
export function validModel(s: unknown): s is string {
  return (
    typeof s === 'string' &&
    !!s.trim() &&
    s.length <= 256 &&
    !/[\x00-\x1f\x7f]/.test(s) &&
    !['__proto__', 'constructor', 'prototype'].includes(s)
  );
}
export function parseOptions(options: Tuning) {
  function obj(text: string) {
    if (typeof text !== 'string' || text.length > 8192) throw Error('附加配置过长');
    if (!text.trim()) return {};
    try {
      const data = JSON.parse(text);
      if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
    } catch {}
    throw Error('请求头和兼容参数请使用 JSON 对象');
  }
  const headers = obj(options.headers);
  for (const [k, v] of Object.entries(headers)) {
    if (
      !/^(x-[\w-]+|openai-organization|openai-project|anthropic-beta|http-referer|api-version)$/i.test(k) ||
      /^(x-(api-key|forwarded.*|real-ip|http-method.*|original.*|rewrite.*))$/i.test(k) ||
      typeof v !== 'string' ||
      /[^\x20-\x7e]/.test(v)
    )
      throw Error('请求头只允许自定义 X- 字段或服务商项目标识，不能覆盖鉴权或转发地址');
  }
  const extra = obj(options.extra);
  for (const key of Object.keys(extra))
    if (
      !/^[\w-]+$/.test(key) ||
      /^(model|input|messages|system|instructions|tools?|tool_choice|functions?|function_call|stream|n|best_of|max_.*|temperature|top_p|webhook.*|callback.*|store|background|metadata|previous_response_id|authorization|api_key|__proto__|constructor|prototype)$/i.test(
        key,
      )
    )
      throw Error('兼容参数不能覆盖模型、消息、工具、鉴权或输出设置');
  for (const [value, min, max] of [
    [options.timeout, 1, 600],
    [options.maxTokens, 1, 1000000],
    [options.temperature, 0, 2],
    [options.topP, 0, 1],
  ] as const)
    if (value !== undefined && (!Number.isFinite(value) || value < min || value > max))
      throw Error('超时或采样参数超出范围');
  if (
    !Number.isInteger(options.timeout) ||
    typeof options.stream !== 'boolean' ||
    (options.maxTokens !== undefined && !Number.isInteger(options.maxTokens))
  )
    throw Error('请检查超时、流式与输出上限');
  return { headers: headers as Record<string, string>, extra };
}
export function validate(p: Profile, listing = false) {
  const brand = registry(p.provider);
  if (!p.url || p.url.includes('{')) throw Error('请填写 API 地址或业务空间 ID');
  if ((brand.auth !== 'optional' && !p.key.trim()) || p.needsKey) throw Error('请填写此配置的 API Key');
  if (!listing && !validModel(p.model)) throw Error('请选择模型或输入模型 ID');
  if (brand.region === 'local' && !trusted(p.provider, p.url)) throw Error('仅允许预设本地地址');
  if (brand.audioOnly) {
    if (p.audioKind !== 'stt' && p.audioKind !== 'tts') throw Error('请指定语音服务用途');
    const path = new URL(p.url).pathname.replace(/\/+$/, '');
    if (path.endsWith(p.audioKind === 'stt' ? '/audio/speech' : '/audio/transcriptions'))
      throw Error('语音用途与接口地址不一致');
  } else if (!listing && brand.models.some((m) => m.id === p.model && (m.tts || m.stt))) {
    throw Error('请选择文本模型，语音模型在语音服务中单独分配');
  }
  if (!brand.audioOnly) normalizeCustomModelEndpoint(p.url, p.protocol);
  else if (!/^https?:\/\//i.test(p.url) || /[?#@]/.test(p.url)) throw Error('请填写有效的语音 API 地址');
  if (
    p.key &&
    [p.name, p.model, p.url, ...p.stars, ...p.cache, ...(p.manual || []), ...Object.values(p.aliases)].some(
      (x) => x.includes(p.key) && p.key.length >= 6,
    )
  )
    throw Error('请勿将密钥放入名称、地址或模型 ID');
  parseOptions(p.options);
}
export function connectionOf(p: Profile, model = p.model): Managed {
  const preset = registry(p.provider);
  const info = capability(p, model);
  const audio = !!(info.stt || info.tts);
  const unavailable = !!p.needsKey || (!p.key && preset.auth !== 'optional');
  return {
    profileId: p.id,
    ...(preset.audioOnly ? { audioKind: p.audioKind } : {}),
    provider: p.provider,
    presetId: trusted(p.provider, p.url) ? p.provider : undefined,
    protocol: (audio ? 'chat' : p.protocol) as Protocol,
    apiUrl: audio ? urlBase(p.url) : p.url,
    model,
    apiKey: p.key,
    options: { ...p.options },
    enabled: !unavailable,
    unavailable,
  };
}
