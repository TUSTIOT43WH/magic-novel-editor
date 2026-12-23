export type ImageConnection = { apiUrl: string; apiKey: string; model: string; enabled: boolean };
export const EMPTY_IMAGE_CONNECTION: ImageConnection = { apiUrl: '', apiKey: '', model: '', enabled: false };
export const IMAGE_CONNECTION_KEY = 'mojing-local-image-connection-v1';
export const COVER_SIZES = ['auto', '1024x1536', '1024x1792', '1024x1024'] as const;
export const MAX_COVER_PROMPT = 6000;

function isArkHost(url: URL) {
  return /^ark\.[a-z0-9-]+\.volces\.com$/.test(url.hostname);
}

export function isArkImageApi(url: URL) {
  return isArkHost(url) && url.pathname === '/api/v3/images/generations';
}

export function normalizeImageApiUrl(value: string) {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('图片 API 地址须为不带账号、查询参数的 http 或 https 地址');
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (/\/(?:chat\/completions|responses|embeddings|messages)$/.test(path)) {
    throw new Error('请填写图片生成接口，不能使用聊天或向量接口');
  }
  if (isArkHost(url)) {
    if (url.protocol !== 'https:' || !['', '/api/v3', '/api/v3/images/generations'].includes(path)) {
      throw new Error('火山方舟请使用 HTTPS 地址，接口路径为 /api/v3/images/generations');
    }
    url.pathname = '/api/v3/images/generations';
  } else {
    url.pathname = !path ? '/v1/images/generations' : path.endsWith('/images/generations') ? path : path + '/images/generations';
  }
  return url.toString();
}

// 封面以小尺寸 JPEG 随作品保存，避免反复保存整库时携带原始大图。
export async function prepareBookCover(dataUrl: string, signal?: AbortSignal) {
  const image = new Image();
  image.src = dataUrl;
  try { await image.decode(); }
  catch { throw new Error('图片服务已返回结果，但浏览器无法解码这张图片。请重试或换一个尺寸。'); }
  signal?.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 600;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前浏览器无法处理封面图片');
  const ratio = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
  const width = image.naturalWidth * ratio;
  const height = image.naturalHeight * ratio;
  context.fillStyle = '#f7f1e8';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  for (const quality of [0.84, 0.68, 0.5]) {
    const cover = canvas.toDataURL('image/jpeg', quality);
    if (cover.length <= 160000) return cover;
  }
  throw new Error('生成图片细节过多，封面压缩失败，请重新生成');
}

export async function requestBookCover(connection:ImageConnection, prompt:string, size:string, signal:AbortSignal){
 const response = await fetch('/api/book-covers', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connection, prompt, size }) });
 const result = await response.json().catch(() => null) as { dataUrl?: unknown; error?: unknown } | null;
 if (!response.ok || typeof result?.dataUrl !== 'string') {
   throw new Error(typeof result?.error === 'string' ? result.error : '本站封面接口未返回有效图片，请刷新页面后重试');
 }
 return prepareBookCover(result.dataUrl,signal);
}
