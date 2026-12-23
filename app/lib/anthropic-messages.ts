import type { ModelMessage, ToolCall } from './assistant-types';

type AnthropicBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string };

export function anthropicHeaders(apiKey: string) {
  return { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
}

export function anthropicWriterContent(prompt: string, images: string[]): AnthropicBlock[] {
  const content: AnthropicBlock[] = [{ type: 'text', text: prompt }];
  for (const image of images) {
    const header = /^data:(image\/[^;]+);base64,/.exec(image);
    if (!header) continue;
    content.push({ type: 'image', source: { type: 'base64', media_type: header[1], data: image.slice(header[0].length) } });
  }
  return content;
}

function toolInput(call: ToolCall): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(call.function.arguments);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* 工具结果会向模型返回参数校验失败的信息。 */ }
  return {};
}

export function anthropicHistory(messages: ModelMessage[]) {
  const system: string[] = [];
  const history: { role: 'user' | 'assistant'; content: AnthropicBlock[] }[] = [];
  for (const message of messages) {
    if (message.role === 'system') { system.push(message.content); continue; }
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    const content: AnthropicBlock[] = [];
    if (message.role === 'tool') content.push({ type: 'tool_result', tool_use_id: message.tool_call_id!, content: message.content });
    else {
      if (message.content) content.push({ type: 'text', text: message.content });
      for (const call of message.tool_calls || []) content.push({ type: 'tool_use', id: call.id, name: call.function.name, input: toolInput(call) });
    }
    if (!content.length) continue;
    if (history.at(-1)?.role === role) history.at(-1)!.content.push(...content);
    else history.push({ role, content });
  }
  return { system: system.join('\n'), messages: history };
}

type AnthropicResponse = {
  content?: { type?: string; text?: string }[];
  delta?: { type?: string; text?: string; stop_reason?: string };
  type?: string;
};

export function anthropicText(value: unknown, json: boolean): string {
  if (!value || typeof value !== 'object') return '';
  const result = value as AnthropicResponse;
  if (json) return Array.isArray(result.content) ? result.content.map((part) => part.type === 'text' ? part.text || '' : '').join('') : '';
  return result.type === 'content_block_delta' && result.delta?.type === 'text_delta' ? result.delta.text || '' : '';
}
