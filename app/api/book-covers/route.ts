import { COVER_SIZES, MAX_COVER_PROMPT, isArkImageApi, normalizeImageApiUrl } from '../../lib/book-covers';
import { MAX_STORY_IMAGE_BYTES, validateStoryImages } from '../../lib/story-images';

// 只向界面返回本站定义的提示，避免透传上游正文、密钥或带签名的图片链接。
class CoverError extends Error {}

// 限制模型响应和下载体积，避免兼容服务返回过大的图片或错误页。
async function boundedBytes(response: Response, limit: number, signal: AbortSignal) {
  if (!response.body) throw new CoverError('图片服务没有返回内容');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) throw new CoverError('图片服务返回内容过大，请选择更小的生成尺寸');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

function imageData(base64: string) {
  if (base64.length > Math.ceil(MAX_STORY_IMAGE_BYTES / 3) * 4) {
    throw new CoverError('生成图片超过 5 MB，请选择更小的生成尺寸');
  }
  try {
    const header = atob(base64.slice(0, 32));
    const mime = header.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png' : header.startsWith('\xff\xd8\xff') ? 'image/jpeg' : 'image/webp';
    return validateStoryImages([`data:${mime};base64,${base64}`])[0];
  } catch {
    throw new CoverError('图片服务返回的图片数据无效，需要 PNG、JPEG 或 WebP 图片');
  }
}

// 下载服务商返回的临时图片时，不携带 API Key，也不跟随重定向。
function publicImageUrl(raw: string) {
  let url: URL;
  const invalidAddress = '图片服务返回了不可下载的地址，请使用返回 Base64 图片的服务';
  try { url = new URL(raw); } catch { throw new CoverError(invalidAddress); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost') || host.endsWith('.internal') || host.includes(':')) {
    throw new CoverError(invalidAddress);
  }
  if (/^\d+(?:\.\d+){3}$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    if ([0, 10, 127].includes(a) || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) {
      throw new CoverError(invalidAddress);
    }
  }
  return url.toString();
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 20000) return Response.json({ error: '封面请求过长' }, { status: 413 });
    body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
  } catch { return Response.json({ error: '封面请求格式无效' }, { status: 400 }); }
  const connection = body.connection as Record<string, unknown> | undefined;
  if (!connection || typeof connection.apiUrl !== 'string' || typeof connection.apiKey !== 'string' || typeof connection.model !== 'string' || !connection.apiKey.trim() || !connection.model.trim() || connection.apiKey.length > 2000 || connection.apiUrl.length > 2000 || connection.model.length > 200) {
    return Response.json({ error: '请先配置图片生成 API 地址、API Key 和模型名称' }, { status: 400 });
  }
  if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > MAX_COVER_PROMPT || !COVER_SIZES.includes(body.size as typeof COVER_SIZES[number])) {
    return Response.json({ error: '请填写 1～6000 字符的封面描述，并选择有效尺寸' }, { status: 400 });
  }
  let apiUrl: string;
  try { apiUrl = normalizeImageApiUrl(connection.apiUrl); }
  catch (error) {
    const message = error instanceof Error && !(error instanceof TypeError) ? error.message : '请填写有效的图片生成接口地址（/images/generations）';
    return Response.json({ error: message }, { status: 400 });
  }
  const model = connection.model.trim();
  const prompt = body.prompt.trim();
  const endpoint = new URL(apiUrl);
  const ark = isArkImageApi(endpoint);
  const glmImage = endpoint.hostname === 'open.bigmodel.cn' && model === 'glm-image';
  const qwenImage = endpoint.hostname.endsWith('.maas.aliyuncs.com') && model.startsWith('qwen-image-');
  const seedream55 = ark && /^doubao-seedream-5-5(?:-|$)/i.test(model);
  const size = body.size !== 'auto' ? body.size : seedream55 ? '1K' : glmImage ? '1056x1568' : undefined;
  // 方舟单图接口不需要 n。5.5 直接返回 1K JPEG，封面压缩后仍清晰，也省去临时链接下载。
  const options = ark
    ? { response_format: 'b64_json', ...(seedream55 ? { output_format: 'jpeg' } : {}) }
    : glmImage ? {} : qwenImage ? { n: 1, response_format: 'b64_json' } : { n: 1 };
  const abort = new AbortController();
  const cancel = () => abort.abort();
  request.signal.addEventListener('abort', cancel, { once: true });
  if (request.signal.aborted) cancel();
  const timeout = setTimeout(cancel, 180000);
  let failureMessage = '本站未能连接图片生成 API，请检查运行本站的设备能否访问这个地址';
  try {
    const upstream = await fetch(apiUrl, {
      method: 'POST', signal: abort.signal, redirect: 'manual',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + connection.apiKey.trim() },
      body: JSON.stringify({ model, prompt, ...options, ...(size ? { size } : {}) }),
    });
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      if (upstream.status >= 300 && upstream.status < 400) {
        throw new CoverError('图片接口发生跳转，请填写服务商提供的完整图片生成地址');
      }
      const hint = [401, 403].includes(upstream.status) ? '请检查图片 API Key 和模型权限' : upstream.status === 404 ? '请检查图片接口路径和模型名称' : upstream.status === 429 ? '请求过于频繁或余额不足' : '请检查该模型支持的图片尺寸和接口格式';
      return Response.json({ error: `图片服务返回 ${upstream.status}：${hint}` }, { status: 502 });
    }
    failureMessage = '收到图片服务响应，但读取失败，请检查网络后重试';
    const raw = await boundedBytes(upstream, 7500000, abort.signal);
    failureMessage = '图片 API 返回的内容不是 JSON，请核对是否填写了生图接口';
    const result = JSON.parse(new TextDecoder().decode(raw)) as { error?: unknown; data?: { b64_json?: unknown; url?: unknown; error?: unknown }[] };
    const item = result?.data?.[0];
    let dataUrl: string;
    if (typeof item?.b64_json === 'string' && item.b64_json) {
      dataUrl = imageData(item.b64_json);
    } else if (typeof item?.url === 'string') {
      failureMessage = '图片服务已生成结果，但本站无法下载临时图片。请检查网络或改用直接返回图片数据的接口。';
      const image = await fetch(publicImageUrl(item.url), { signal: abort.signal, redirect: 'manual', credentials: 'omit' });
      if (!image.ok) {
        await image.body?.cancel().catch(() => {});
        throw new CoverError(`图片已生成，但下载返回 ${image.status}，请重试`);
      }
      const bytes = await boundedBytes(image, MAX_STORY_IMAGE_BYTES, abort.signal);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      dataUrl = imageData(btoa(binary));
    } else {
      throw new CoverError(result?.error || item?.error
        ? '图片服务报告生成未成功，请检查模型权限、尺寸或封面描述'
        : '图片服务响应里没有图片，请核对模型是否支持文生图');
    }
    return Response.json({ dataUrl });
  } catch (error) {
    const message = abort.signal.aborted ? '封面生成已取消或超过三分钟，请重试' : error instanceof CoverError ? error.message : failureMessage;
    return Response.json({ error: message }, { status: 502 });
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener('abort', cancel);
  }
}
