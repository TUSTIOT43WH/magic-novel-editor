import { errorMessage, responsesHistory, protectText, type Resolved } from './providers/provider-client';
import { ASSISTANT_TOOLS } from './assistant-tools';
import type { AssistantEvent, ModelMessage, ToolCall } from './assistant-types';
import { anthropicHeaders, anthropicHistory, anthropicText } from './anthropic-messages';
import type { TextModelPreset, TextModelProtocol } from './text-model-presets';

type GatewayBody = { messages?: ModelMessage[]; tools?: unknown[]; toolChoice?: 'auto' | 'none' };
export async function assistantGateway(request: Request, body: GatewayBody, apiUrl: string, apiKey: string, model: string, preset?: TextModelPreset, protocol?: TextModelProtocol, target?: Resolved) {
  // 服务端只开放本站七个只读工具，不透传任意工具参数定义。
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 80 || JSON.stringify(body.messages).length > 220000) {
    return Response.json({ error: '助手对话过长或格式无效，请新建会话' }, { status: 400 });
  }
  const messages: ModelMessage[] = [];
  for (const m of body.messages) {
    if (!m || !['system', 'user', 'assistant', 'tool'].includes(m.role) || typeof m.content !== 'string' || (m.tool_calls && (!Array.isArray(m.tool_calls) || m.tool_calls.length > 8 || m.tool_calls.some((c) => !c || typeof c.id !== 'string' || c.type !== 'function' || typeof c.function?.name !== 'string' || typeof c.function?.arguments !== 'string')))) {
      return Response.json({ error: '助手消息格式无效' }, { status: 400 });
    }
    if (m.role === 'tool' && typeof m.tool_call_id !== 'string') return Response.json({ error: '缺少工具调用编号' }, { status: 400 });
    messages.push({ role: m.role, content: m.content, ...(m.role === 'assistant' && m.tool_calls ? { tool_calls: m.tool_calls } : {}), ...(m.role === 'assistant' && typeof m.reasoning_content === 'string' ? { reasoning_content: m.reasoning_content } : {}), ...(m.role === 'tool' ? { tool_call_id: m.tool_call_id } : {}) });
  }
  const responses = protocol ? protocol === 'responses' : new URL(apiUrl).pathname.replace(/\/+$/, '').endsWith('/responses');
  const anthropic = (protocol || preset?.protocol) === 'anthropic';
  if (((responses && !target?.managed) || preset?.tools === false) && body.tools?.length) return Response.json({ error: '当前模型接口暂不支持本助手的工具调用', code: 'TOOLS_UNSUPPORTED' }, { status: 400 });
  const withTools = Boolean(body.tools?.length);
  const abort = new AbortController();
  const abortUpstream = () => abort.abort();
  request.signal.addEventListener('abort', abortUpstream, { once: true });
  if (request.signal.aborted) abort.abort();
  const timeout = setTimeout(abortUpstream, (target?.options.timeout||180)*1000);
  const cleanup = () => { clearTimeout(timeout); request.signal.removeEventListener('abort', abortUpstream); };
  let upstream: Response;
  try {
    upstream = await fetch(apiUrl, {
      method: 'POST', signal: abort.signal, redirect:'manual',
      headers: target?.headers ?? (anthropic ? anthropicHeaders(apiKey) : { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey }),
      body: JSON.stringify({ ...target?.params,...(anthropic
        ? { model, ...anthropicHistory(messages), stream: target?.options.stream??true, max_tokens: target?.options.maxTokens??6144, ...(withTools ? { tools: ASSISTANT_TOOLS.map(({ function: definition }) => ({ name: definition.name, description: definition.description, input_schema: definition.parameters })), tool_choice: { type: body.toolChoice === 'none' ? 'none' : 'auto' } } : {}) }
        : responses
          ? { model, instructions: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n'), input: responsesHistory(messages), store:false, ...(withTools?{tools:ASSISTANT_TOOLS.map(t=>({type:'function',...t.function})),tool_choice:body.toolChoice||'auto'}:{}), stream: target?.options.stream??true, max_output_tokens: target?.options.maxTokens??6144 }
          : { model, messages, stream: target?.options.stream??true, [preset?.tokenField || 'max_tokens']: target?.options.maxTokens??6144, ...(withTools ? { tools: ASSISTANT_TOOLS, tool_choice: body.toolChoice === 'none' ? 'none' : 'auto' } : {}), ...(/(^|\.)deepseek\.com$/i.test(new URL(apiUrl).hostname) ? { thinking: { type: 'disabled' } } : {}), ...preset?.chatOptions,...target?.params })}),
    });
  } catch {
    cleanup();
    return Response.json({ error: abort.signal.aborted ? '请求已停止或超时，请缩短问题后重试' : '无法连接模型服务，请检查网络与 API 地址' }, { status: 502 });
  }
  if (!upstream.ok) {
    const raw = (await upstream.text().catch(()=>'' )).slice(0, 1500);
    cleanup();
    // 只有明确的工具能力错误才允许降级，不掩盖认证、限流或路径错误。
    const unsupported = withTools && [400, 404, 422].includes(upstream.status) && /tool|function[_ -]?call/i.test(raw) && /not support|unsupported|not allowed|unknown|unrecognized|不支持|不允许/i.test(raw);
    return Response.json({ error: errorMessage(upstream.status,raw), code: unsupported ? 'TOOLS_UNSUPPORTED' : 'PROVIDER_ERROR' }, { status: 502 });
  }
  const encoder = new TextEncoder();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: AssistantEvent) => { if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); };
      let reasoning = ''; let finishReason = ''; let terminal = false; let textCount = 0;
      const calls = new Map<number, ToolCall>();
      const anthropicIndices = new Map<number, number>();
      const addText = protectText(apiKey,(text: string) => { textCount += text.length; emit({ type: 'delta', text }); });
      const addCall = (index: number, part: { id?: string; name?: string; arguments?: string; signature?: string }) => {
        if (!Number.isInteger(index) || index < 0 || index >= 8) throw new Error('单轮工具调用超过8个，请缩小问题范围');
        const call = calls.get(index) || { id: '', type: 'function' as const, function: { name: '', arguments: '' } };
        if (part.id) call.id = part.id;
        if (part.name) call.function.name += part.name;
        // Gemini 兼容接口需要在下一轮原样带回工具签名。签名只留在本轮工具消息里。
        if (part.signature && typeof part.signature === 'string') {
          if (part.signature.length > 65536) throw new Error('工具签名过长');
          call.extra_content = { google: { thought_signature: part.signature } };
        }
        if (part.arguments) call.function.arguments += part.arguments;
        if (call.function.arguments.length > 12000) throw new Error('工具参数过长');
        calls.set(index, call);
      };
      const consume = (value: Record<string, unknown>, json = false) => {
        if (value.error || value.type === 'error' || value.type === 'response.failed') throw new Error('模型在生成过程中返回错误，请稍后重试');
        if (anthropic) {
          const text = anthropicText(value, json);
          if (text) addText(text);
          if (json) {
            const blocks = Array.isArray(value.content) ? value.content : [];
            for (const block of blocks) if (block?.type === 'tool_use') addCall(calls.size, { id: block.id, name: block.name, arguments: JSON.stringify(block.input ?? {}) });
            if (typeof value.stop_reason === 'string') finishReason = value.stop_reason;
            terminal = true;
          } else {
            const block = value.content_block as { type?: string; id?: string; name?: string } | undefined;
            if (value.type === 'content_block_start' && block?.type === 'tool_use' && typeof value.index === 'number') {
              const index = calls.size;
              addCall(index, { id: block.id, name: block.name });
              anthropicIndices.set(value.index, index);
            }
            const delta = value.delta as { type?: string; partial_json?: string; stop_reason?: string } | undefined;
            if (value.type === 'content_block_delta' && delta?.type === 'input_json_delta' && typeof value.index === 'number') {
              const index = anthropicIndices.get(value.index);
              if (index !== undefined) addCall(index, { arguments: delta.partial_json });
            }
            if (value.type === 'message_delta' && delta?.stop_reason) finishReason = delta.stop_reason;
            if (value.type === 'message_stop') terminal = true;
          }
          if (finishReason === 'max_tokens') finishReason = 'length';
          if (finishReason === 'tool_use') finishReason = 'tool_calls';
          return;
        }
        if (responses) {
          // 只在条目完成时拼入函数，避免把参数增量和最终值重复计算。
          const items=json?value.output:value.type==='response.output_item.done'?[value.item]:[];
          if(Array.isArray(items))for(const item of items)if(item?.type==='function_call'){
            addCall(calls.size,{id:item.call_id,name:item.name,arguments:item.arguments});
            finishReason='tool_calls';
          }
          if (value.type === 'response.output_text.delta' && typeof value.delta === 'string') addText(value.delta);
          if (value.type === 'response.completed' || value.type === 'response.incomplete') { terminal = true; if (value.type === 'response.incomplete') finishReason = 'length'; }
          if (json) {
            const output = value as { output_text?: string; output?: { content?: { text?: string }[] }[]; status?: string };
            const text = output.output_text || output.output?.flatMap((x) => x.content || []).map((x) => x.text || '').join('') || '';
            if (text) addText(text); terminal = true;
            if (output.status === 'incomplete') finishReason = 'length';
          }
          return;
        }
        const choices = value.choices as { index?: number; delta?: Record<string, unknown>; message?: Record<string, unknown>; finish_reason?: string }[] | undefined;
        const choice = choices?.find((c) => c.index === undefined || c.index === 0);
        if (!choice) return;
        if (choice.finish_reason) { terminal = true; finishReason = choice.finish_reason; }
        const delta = (json ? choice.message : choice.delta) || {};
        if (typeof delta.content === 'string') addText(delta.content);
        if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
        if (Array.isArray(delta.tool_calls)) for (let i = 0; i < delta.tool_calls.length; i++) {
          const part = delta.tool_calls[i] as { index?: number; id?: string; extra_content?: ToolCall['extra_content']; function?: { name?: string; arguments?: string } };
          const index = part.index ?? i;
          addCall(index, { id: part.id, name: part.function?.name, arguments: part.function?.arguments, signature: part.extra_content?.google?.thought_signature });
        }
        if (json) terminal = true;
      };
      try {
        if ((upstream.headers.get('content-type') || '').includes('application/json')) {
          consume(await upstream.json() as Record<string, unknown>, true);
        } else {
          if (!upstream.body) throw new Error('模型没有返回内容');
          reader = upstream.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
          const line = (input: string) => {
            if (!input.startsWith('data:')) return;
            const raw = input.slice(5).trim(); if (raw === '[DONE]') { terminal = true; return; }
            if (!raw) return;
            let parsed: Record<string, unknown>;
            try { parsed = JSON.parse(raw); } catch { return; }
            consume(parsed);
          };
          while (!cancelled) {
            const chunk = await reader.read(); if (chunk.done) break;
            buffer += decoder.decode(chunk.value, { stream: true });
            if (buffer.length > 1000000) throw new Error('模型事件过长');
            const lines = buffer.split(/\r?\n/); buffer = lines.pop() || ''; lines.forEach(line);
          }
          buffer += decoder.decode(); if (buffer) line(buffer);
        }
        addText('',true);
        if (!terminal) throw new Error('模型连接提前结束，已保留收到的内容，请重试');
        if (!textCount && !calls.size) throw new Error('模型没有返回内容，请检查模型配置或重试');
        const toolCalls = [...calls.values()];
        if (anthropic) for (const call of toolCalls) if (!call.function.arguments) call.function.arguments = '{}';
        if (toolCalls.some((c) => !c.id || !c.function.name)) throw new Error('模型返回了不完整的工具调用');
        if(apiKey && JSON.stringify({toolCalls,reasoning,finishReason}).includes(apiKey))throw Error('模型返回了敏感信息，已中断');
        emit({ type: 'done', toolCalls, reasoning, finishReason });
      } catch (error) {
        emit({ type: 'error', error: abort.signal.aborted ? '请求已停止或超时' : error instanceof Error&&error.constructor===Error&&/^(模型|单轮|工具)/.test(error.message) ? error.message : '流式回答中断' });
      } finally { cleanup(); if (reader) { try { await reader.cancel(); } catch {} reader.releaseLock(); } if (!cancelled) controller.close(); }
    },
    cancel() { cancelled = true; abort.abort(); void reader?.cancel().catch(() => {}); cleanup(); },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
}
