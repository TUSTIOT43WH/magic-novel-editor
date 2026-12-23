import { IMAGE_CONNECTION_KEY, normalizeImageApiUrl } from '../book-covers';
import { normalizeEmbeddingApiUrl } from '../embeddings';
import { registry, trusted, urlBase } from './provider-registry';
import type { Preferences, ServiceKind, ServiceModel } from './provider-types';

export const serviceKeys = { embedding: 'mojing-local-embedding-connection-v1', image: IMAGE_CONNECTION_KEY };
export const custom = 'custom-chat';
// 只列出当前两个专用接口能处理的型号，文本模型列表不能直接用在这里。
export const catalog: Record<ServiceKind, Record<string, string[]>> = {
  embedding: {
    qwen: ['text-embedding-v4', 'text-embedding-v3'],
    glm: ['embedding-3'],
    siliconflow: ['BAAI/bge-m3', 'Qwen/Qwen3-Embedding-8B'],
    gpt: ['text-embedding-3-small', 'text-embedding-3-large'],
    [custom]: [],
  },
  image: {
    qwen: ['qwen-image-3.0', 'qwen-image-3.0-pro'],
    glm: ['glm-image'],
    doubao: ['doubao-seedream-5-5-261028', 'doubao-seedream-4-5-251128'],
    gpt: ['gpt-image-2', 'gpt-image-1.5', 'gpt-image-1-mini'],
    [custom]: [],
  },
};
export function serviceBase(kind: ServiceKind, url: string) {
  return url
    .trim()
    .replace(/\/+$/, '')
    .replace(kind === 'embedding' ? /\/embeddings$/ : /\/images\/generations$/, '');
}
export function createService(kind: ServiceKind, provider: string): ServiceModel {
  const brand = registry(provider);
  return {
    id: crypto.randomUUID(),
    provider,
    kind,
    name: provider === custom ? '自定义接口' : brand.name,
    apiKey: '',
    apiUrl: kind === 'image' && provider === 'qwen' ? brand.urls[1] : brand.urls[0],
    model: catalog[kind][provider][0] || '',
    remember: false,
  };
}
export function validateService(item: ServiceModel) {
  const { kind, provider } = item;
  const name = item.name.trim(),
    model = item.model.trim(),
    apiKey = item.apiKey.trim();
  if (!name || !apiKey || !model || !item.apiUrl.trim())
    throw Error('请填写配置名称、接口地址、API Key 和模型名称');
  if (model.length > 200 || apiKey.length > 2000 || /[\r\n]/.test(apiKey + model))
    throw Error('请检查模型名称或密钥格式');
  let url: URL;
  try {
    url = new URL(item.apiUrl.trim());
  } catch {
    throw Error('请输入完整的接口地址');
  }
  if (
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    (/\/(?:images\/generations|messages)\/?$/.test(url.pathname) && kind === 'embedding')
  )
    throw Error('请使用对应的接口地址，地址中不能带账号、密钥或参数');
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw Error('远程模型请使用 HTTPS 接口');
  const apiUrl = kind === 'embedding' ? normalizeEmbeddingApiUrl(item.apiUrl) : normalizeImageApiUrl(item.apiUrl);
  if (provider !== custom && !isServiceAddress(kind, provider, apiUrl))
    throw Error('请检查官方接口地址或业务空间 ID。第三方服务请单独添加自定义接口。');
  return { ...item, name, model, apiKey, apiUrl };
}
export function isServiceAddress(kind: ServiceKind, provider: string, apiUrl: string) {
  const base = serviceBase(kind, apiUrl);
  return (
    Object.hasOwn(catalog[kind], provider) &&
    provider !== custom &&
    base === urlBase(base) &&
    trusted(provider, base)
  );
}
// 所有专用连接独立选用。传给后端的对象只包括本次请求需要的四个字段。
export function serviceConnection(s: Preferences, kind: ServiceKind) {
  const p = s.services?.find((x) => x.kind === kind && x.id === s.selectedService?.[kind]);
  if (p?.apiKey) {
    try {
      const { apiUrl, model, apiKey } = validateService(p);
      return { apiUrl, model, apiKey, enabled: true };
    } catch {
      /* 无效配置保留在卡片上，等待作者编辑。 */
    }
  }
  return { apiUrl: '', apiKey: '', model: '', enabled: false };
}
export function saveService(s: Preferences, item: ServiceModel, activate: boolean) {
  const next = validateService(item);
  return {
    ...s,
    services: [next, ...(s.services || []).filter((p) => p.id !== next.id)],
    selectedService: activate ? { ...s.selectedService, [next.kind]: next.id } : s.selectedService,
  };
}
export function loadOldService(storage: Storage, kind: ServiceKind) {
  try {
    const value = JSON.parse(storage.getItem(serviceKeys[kind]) || 'null');
    if (
      !value ||
      !['apiUrl', 'apiKey', 'model'].every((key) => typeof value[key] === 'string' && value[key].trim())
    )
      return;
    const { apiUrl, apiKey, model } = value;
    const provider = Object.keys(catalog[kind]).find((id) => isServiceAddress(kind, id, apiUrl)) || custom;
    return validateService({ ...createService(kind, provider), apiUrl, apiKey, model, remember: true });
  } catch {
    return;
  }
}
