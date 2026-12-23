import { anthropicHeaders } from '../anthropic-messages';
import {
  findTextModelPreset,
  inferTextModelProtocol,
  isTextModelProtocol,
  normalizeCustomModelEndpoint,
  type TextModelConnection,
  type TextModelPreset,
} from '../text-model-presets';
import {
  capability,
  defaultOptions,
  parseOptions,
  registry,
  trusted,
  urlBase,
  validModel,
} from './provider-registry';
import type { ModelMessage } from '../assistant-types';

export function checkDestination(request: Request, url: URL, official: boolean, local: boolean) {
  const source = new URL(request.url);
  const origin = request.headers.get('origin');
  const reqLocal = ['localhost', '127.0.0.1', '[::1]'].includes(source.hostname);
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.username || url.password || url.hash || url.search || !['http:', 'https:'].includes(url.protocol))
    throw Error('接口地址格式错误，不能附带凭据或查询参数');
  if (
    origin &&
    origin !== source.origin &&
    (!reqLocal || !['http://localhost:' + source.port, 'http://127.0.0.1:' + source.port].includes(origin))
  )
    throw Error('不允许跨站调用模型接口');
  if (local) {
    if (!reqLocal || !official) throw Error('本地推理服务仅允许在本机使用预设回环地址');
    return;
  }
  if (official) return;
  // 公网部署的自定义目标必须由部署者逐项允许。拒绝 IP、特殊网络名和任意端口的内网目标。
  const allowed = (process.env.AI_ALLOWED_ORIGINS || '').split(',').map((x) => x.trim());
  if (
    url.protocol !== 'https:' ||
    !host.includes('.') ||
    /^[\d.]+$|:|(^|\.)(local|localhost|internal|localdomain|home|lan|arpa|onion|nip\.io|sslip\.io)$/.test(host) ||
    (!reqLocal && !allowed.includes(url.origin))
  )
    throw Error('自定义服务需使用公网 HTTPS 域名，远程部署需设置 AI_ALLOWED_ORIGINS');
}
export function resolveConnection(request: Request, c?: Partial<TextModelConnection>, listing = false) {
  if (c?.unavailable) throw Error('当前配置未记住密钥，请重新输入 API Key');
  if (c?.protocol !== undefined && !isTextModelProtocol(c.protocol)) throw Error('不支持该接口协议');
  const managed = !!c?.provider;
  const brand = managed ? registry(c!.provider!) : undefined;
  const pinned = !managed && c?.presetId ? findTextModelPreset(c.presetId) : undefined;
  if (!managed && c?.presetId && !pinned) throw Error('请选择有效的模型预设');
  const raw = pinned?.endpoint || c?.apiUrl?.trim() || (!c ? process.env.AI_API_URL : '');
  const key = (c ? c.apiKey : process.env.AI_API_KEY)?.trim() || '';
  const model = pinned?.model || (c ? c.model : process.env.AI_MODEL)?.trim() || '';
  if (!c && (!raw || !key || (!listing && !validModel(model))))
    throw Error('未选择写作模型，请先配置并启用模型连接，或从顶部选择已保存的模型。');
  if (!raw) throw Error('当前模型缺少 API 地址，请编辑供应商配置。');
  if (!key && brand?.auth !== 'optional') throw Error('当前配置缺少 API Key，请补充后保存并启用。');
  if (!listing && !validModel(model)) throw Error('当前模型 ID 为空或无效，请重新选择模型。');
  if (key.length > 8192 || /[\r\n]/.test(key)) throw Error('密钥格式无效');
  if (key && model.includes(key) && key.length >= 6) throw Error('模型 ID 不能包含密钥');
  const protocol = pinned?.protocol || c?.protocol || inferTextModelProtocol(raw);
  const official = brand ? trusted(brand.id, raw) : !!pinned;
  if (brand && c?.presetId && (!official || c.presetId !== brand.id)) throw Error('预设和目标地址不匹配');
  const officialPath = official && brand?.paths?.[protocol];
  const endpoint = brand?.audioOnly
    ? raw
    : officialPath && brand
      ? brand.urls[0] + officialPath
      : !managed &&
          !pinned &&
          !c?.protocol &&
          protocol === 'chat' &&
          new URL(raw).pathname.replace(/\/+$/, '') &&
          !new URL(raw).pathname.replace(/\/+$/, '').endsWith('/v1')
        ? raw
        : normalizeCustomModelEndpoint(raw, protocol);
  const url = new URL(endpoint);
  checkDestination(request, url, official || !c, brand?.region === 'local');
  const base = officialPath && brand ? brand.urls[0] : brand?.audioOnly ? urlBase(raw) : urlBase(endpoint);
  const meta = brand ? capability({ provider: brand.id, url: raw, protocol, model }) : undefined;
  const options = managed ? c?.options || defaultOptions : defaultOptions;
  const { headers, extra } = parseOptions(options);
  const auth: Record<string, string> =
    protocol === 'anthropic'
      ? anthropicHeaders(key)
      : {
          'Content-Type': 'application/json',
          ...(key ? (brand?.auth === 'api-key' ? { 'api-key': key } : { Authorization: 'Bearer ' + key }) : {}),
        };
  const preset: TextModelPreset | undefined = brand
    ? {
        id: brand.id,
        name: brand.name,
        docs: brand.docs,
        region: brand.region === 'domestic' ? 'domestic' : 'international',
        endpoint,
        model,
        protocol,
        images: meta?.images !== false,
        tools: meta?.tools !== false,
        chatOptions: meta?.options,
        tokenField: meta?.tokenField,
      }
    : pinned;
  const params = {
    ...(protocol !== 'chat' ? meta?.options : {}),
    ...extra,
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    ...(options.topP !== undefined ? { top_p: options.topP } : {}),
  };
  return {
    base,
    brand,
    endpoint,
    protocol,
    key,
    model,
    preset,
    options,
    headers: { ...headers, ...auth },
    params,
    managed,
  };
}
export type Resolved = ReturnType<typeof resolveConnection>;
export function errorMessage(status: number, raw: string) {
  if (status >= 300 && status < 400) return '接口地址发生重定向，已阻止转发密钥';
  if (/insufficient_quota|quota.exceeded|balance|payment|额度|余额|欠费|credit[s ]/i.test(raw) || status === 402)
    return '余额不足或额度受限';
  if (status === 401 || /invalid[_ ]?api[_ ]?key|unauthenticated/i.test(raw)) return 'API Key 无效或已过期';
  if (status === 403 || /permission|not authorized|无权限/i.test(raw)) return '账号无权访问该模型或服务';
  if (status === 429) return '请求频率受限，请稍后重试';
  if (status === 408 || status === 504) return '模型请求超时';
  if (/model.{0,60}(not found|not exist|invalid|unavailable|不存在|不可用)|invalid.model/i.test(raw))
    return '模型不存在或不可用，请检查模型 ID';
  if (status === 404 || status === 405) return '接口地址错误或模型不存在，请核对路径和模型 ID';
  if ([400, 415, 422].includes(status)) return '接口协议或请求参数不兼容';
  return '模型服务请求失败（HTTP ' + status + '）';
}
export function responsesHistory(messages: ModelMessage[]) {
  const input: Record<string, unknown>[] = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'tool')
      input.push({ type: 'function_call_output', call_id: m.tool_call_id, output: m.content });
    else {
      if (m.content) input.push({ role: m.role, content: m.content });
      for (const call of m.tool_calls || [])
        input.push({
          type: 'function_call',
          call_id: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
        });
    }
  }
  return input;
}

// 某些中转服务会回显鉴权字段。跨分片保留可能构成密钥的后缀，避免泄露到书稿或问答历史。
export function protectText(key: string, emit: (text: string) => void) {
  let suffix = '';
  return (text: string, final = false) => {
    if (!key || key.length < 4) {
      if (text) emit(text);
      return;
    }
    const safe = (suffix + text).replaceAll(key, '[已隐藏]');
    let n = 0;
    if (!final) {
      let start = safe.indexOf(key[0], Math.max(0, safe.length - key.length + 1));
      while (start !== -1) {
        if (key.startsWith(safe.slice(start))) {
          n = safe.length - start;
          break;
        }
        start = safe.indexOf(key[0], start + 1);
      }
    }
    suffix = n ? safe.slice(-n) : '';
    if (safe.length > n) emit(safe.slice(0, safe.length - n));
  };
}
