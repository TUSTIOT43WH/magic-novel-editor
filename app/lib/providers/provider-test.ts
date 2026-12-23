import { errorMessage, type Resolved } from './provider-client';
import { validModel } from './provider-registry';
import type { TestReport } from './provider-types';

async function send(c: Resolved, signal: AbortSignal, body?: object) {
  const abort = AbortSignal.any([signal, AbortSignal.timeout(Math.min(c.options.timeout, 45) * 1000)]);
  const r = await fetch(body ? c.endpoint : c.base + '/models', {
    headers: c.headers,
    method: body ? 'POST' : 'GET',
    redirect: 'manual',
    signal: abort,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw Error(errorMessage(r.status, await r.text()));
  return r;
}
export async function listModels(c: Resolved, signal: AbortSignal) {
  if (!c.brand?.list) throw Error('当前接口没有可用的模型目录');
  const result = (await (await send(c, signal)).json()) as { data?: { id?: string }[] };
  if (!Array.isArray(result.data)) throw Error('模型目录格式不兼容');
  const ids = [...new Set(result.data.map((m) => m?.id).filter(validModel))]
    .filter((id) => !c.key || !id.includes(c.key))
    .slice(0, 1000);
  if (!ids.length) throw Error('没有读到可选模型');
  return ids;
}
const probe = {
  name: 'check_connection',
  description: '验证接口，只返回确认编号。',
  parameters: {
    type: 'object',
    properties: { code: { type: 'string', enum: ['OK'] } },
    required: ['code'],
    additionalProperties: false,
  },
};
function probePayload(c: Resolved, stream: boolean, tools: boolean) {
  const prompt = tools ? 'Call check_connection with code OK.' : 'Reply only OK.';
  const { model, params, preset } = c;
  const base = { ...params, model, stream };
  const messages = [{ role: 'user', content: prompt }];
  if (c.protocol === 'anthropic')
    return {
      ...base,
      messages,
      max_tokens: tools ? 96 : 48,
      ...(tools
        ? {
            tools: [{ name: probe.name, description: probe.description, input_schema: probe.parameters }],
            tool_choice: { type: 'tool', name: probe.name },
          }
        : {}),
    };
  if (c.protocol === 'responses')
    return {
      ...base,
      input: prompt,
      max_output_tokens: tools ? 96 : 48,
      store: false,
      ...(tools ? { tools: [{ type: 'function', ...probe }], tool_choice: 'required' } : {}),
    };
  return {
    ...preset?.chatOptions,
    ...base,
    messages,
    [preset?.tokenField || 'max_tokens']: tools ? 96 : 48,
    ...(tools ? { tools: [{ type: 'function', function: probe }], tool_choice: 'auto' } : {}),
  };
}
function failure(e: unknown) {
  if (e instanceof Error && ['AbortError', 'TimeoutError'].includes(e.name)) return '请求超时或已取消';
  if (e instanceof SyntaxError) return '接口协议不兼容，响应格式无效';
  return e instanceof Error &&
    e.constructor === Error &&
    /^(余额|API Key|账号|请求频率|模型|接口|没有|未|当前|响应)/.test(e.message)
    ? e.message
    : '网络连接失败，请检查地址或网络';
}
async function probeOnce(c: Resolved, signal: AbortSignal, kind: 'text' | 'stream' | 'tools') {
  const start = Date.now();
  const r = await send(c, signal, probePayload(c, kind === 'stream', kind === 'tools'));
  if (kind === 'stream') {
    if (!r.body || !r.headers.get('content-type')?.includes('text/event-stream')) throw Error('接口未返回 SSE 流');
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let first: number | undefined,
      tail = '',
      terminal = false;
    const consume = (line: string) => {
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data) return;
      if (data === '[DONE]') {
        terminal = true;
        return;
      }
      const v = JSON.parse(data);
      if (v.error || ['error', 'response.failed', 'response.incomplete'].includes(v.type))
        throw Error('模型在流式测试中返回错误');
      const text =
        c.protocol === 'anthropic'
          ? v.delta?.text
          : c.protocol === 'responses'
            ? v.type === 'response.output_text.delta' && v.delta
            : v.choices?.[0]?.delta?.content;
      if (typeof text === 'string' && text.length && first === undefined) first = Date.now() - start;
      terminal ||= !!v.choices?.[0]?.finish_reason || ['message_stop', 'response.completed'].includes(v.type);
    };
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        tail += chunk.value;
        if (tail.length > 1000000) throw Error('响应过长');
        const lines = tail.split(/\r?\n/);
        tail = lines.pop() || '';
        lines.forEach(consume);
      }
      if (tail) consume(tail);
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (first === undefined || !terminal) throw Error('未收到完整的流式正文');
    return { first };
  }
  const data = (await r.json()) as {
    error?: unknown;
    model?: string;
    choices?: {
      message?: { content?: string; tool_calls?: { function?: { name: string; arguments: string } }[] };
    }[];
    output?: { type: string; name?: string; arguments?: string; content?: { text?: string }[] }[];
    output_text?: string;
    content?: { name?: string; type: string; text?: string; input?: unknown }[];
  };
  if (data.error) throw Error(errorMessage(400, JSON.stringify(data.error)));
  const msg = data.choices?.[0]?.message;
  if (kind === 'tools') {
    const block = data.content?.find((b) => b.type === 'tool_use');
    const fn =
      c.protocol === 'responses'
        ? data.output?.find((b) => b.type === 'function_call')
        : msg?.tool_calls?.[0]?.function;
    const args = c.protocol === 'anthropic' ? block?.input : JSON.parse(fn?.arguments || '{}');
    if ((c.protocol === 'anthropic' ? block?.name : fn?.name) !== probe.name || args?.code !== 'OK')
      throw Error('未返回指定工具和正确参数');
  } else {
    const text =
      c.protocol === 'anthropic'
        ? data.content?.find((b) => b.type === 'text')?.text
        : c.protocol === 'responses'
          ? data.output_text || data.output?.flatMap((b) => b.content || []).find((b) => b.text)?.text
          : msg?.content;
    if (typeof text !== 'string' || !text.trim()) throw Error('模型未返回正文，请检查协议、模型权限或推理模式');
  }
  return {
    responseModel: validModel(data.model) && (!c.key || !data.model.includes(c.key)) ? data.model : undefined,
  };
}
export async function testProvider(c: Resolved, signal: AbortSignal, stream: boolean, tools: boolean) {
  const report: TestReport = { model: c.model, at: Date.now(), elapsed: 0 };
  let models: string[] | undefined;
  if (c.brand?.list) {
    try {
      models = await listModels(c, signal);
      report.list = '可读取 ' + models.length + ' 个模型';
    } catch {
      report.list = '目录获取失败，保留内置与手动模型';
    }
  }
  const start = Date.now();
  try {
    report.responseModel = (await probeOnce(c, signal, 'text')).responseModel;
  } catch (e) {
    report.error = failure(e);
  }
  report.elapsed = Date.now() - start;
  if (!report.error && stream && !signal.aborted) {
    try {
      report.firstToken = (await probeOnce(c, signal, 'stream')).first;
      report.stream = '通过';
    } catch (e) {
      report.stream = failure(e);
    }
  }
  if (!report.error && tools && !signal.aborted) {
    try {
      await probeOnce(c, signal, 'tools');
      report.tools = '通过';
    } catch (e) {
      report.tools = failure(e);
    }
  }
  report.at = Date.now();
  return { report, models };
}
