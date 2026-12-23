export type TextModelProtocol = 'chat' | 'responses' | 'anthropic';
export type TextModelPrice = { currency: 'CNY' | 'USD'; inputPerMillion: number; outputPerMillion: number; note?: string };
export type TextModelPreset = {
  id: string;
  name: string;
  region: 'domestic' | 'international';
  model: string;
  endpoint: string;
  protocol: TextModelProtocol;
  images: boolean;
  tools: boolean;
  docs: string;
  contextTokens?: number;
  price?: TextModelPrice;
  chatOptions?: Record<string, unknown>;
  tokenField?: 'max_completion_tokens';
  legacyModels?: readonly string[];
};

// 只收录能以平台 API Key 调用的通用预设。目录变更不需要迁移书稿。
export const TEXT_MODEL_PRESETS: readonly TextModelPreset[] = [
  { id: 'doubao', name: '豆包', region: 'domestic', model: 'doubao-seed-2-1-pro-260915', contextTokens: 1048576, endpoint: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions', protocol: 'chat', images: true, tools: true, docs: 'https://docs.volcengine.com/docs/ark/api-key' },
  { id: 'qwen', name: '千问', region: 'domestic', model: 'qwen-plus', endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', protocol: 'chat', images: false, tools: true, contextTokens: 1000000, docs: 'https://help.aliyun.com/en/model-studio/qwen-plus', chatOptions: { enable_thinking: false } },
  { id: 'deepseek', name: 'DeepSeek', region: 'domestic', model: 'deepseek-flash', endpoint: 'https://api.deepseek.com/chat/completions', protocol: 'chat', images: true, tools: true, contextTokens: 1000000, price: { currency: 'USD', inputPerMillion: 0.3, outputPerMillion: 1.2, note: '按峰时且输入缓存未命中估算' }, docs: 'https://api-docs.deepseek.com/quick_start/pricing/', chatOptions: { thinking: { type: 'disabled' } }, legacyModels: ['deepseek-chat', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'] },
  { id: 'kimi', name: 'Kimi', region: 'domestic', model: 'kimi-k2.6', endpoint: 'https://api.moonshot.cn/v1/chat/completions', protocol: 'chat', images: true, tools: true, contextTokens: 256000, price: { currency: 'CNY', inputPerMillion: 6.5, outputPerMillion: 27 }, docs: 'https://platform.kimi.com/docs/api/chat', tokenField: 'max_completion_tokens', chatOptions: { thinking: { type: 'disabled' } } },
  { id: 'glm', name: 'GLM', region: 'domestic', model: 'glm-5.1', endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', protocol: 'chat', images: false, tools: true, docs: 'https://docs.bigmodel.cn/cn/guide/start/model-overview' },
  { id: 'hunyuan', name: '混元', region: 'domestic', model: 'hy4-flash', endpoint: 'https://tokenhub.tencentmaas.com/v1/chat/completions', protocol: 'chat', images: true, tools: true, contextTokens: 1024000, price: { currency: 'CNY', inputPerMillion: 0.5, outputPerMillion: 2 }, docs: 'https://cloud.tencent.com/tokenhub/hy4-flash' },
  { id: 'minimax', name: 'MiniMax', region: 'domestic', model: 'MiniMax-M3', contextTokens: 1000000, endpoint: 'https://api.minimax.cn/v1/chat/completions', protocol: 'chat', images: false, tools: true, docs: 'https://platform.minimax.cn/docs/api-reference/text-openai-api', tokenField: 'max_completion_tokens', chatOptions: { reasoning_split: true, thinking: { type: 'disabled' } } },
  { id: 'mimo', name: 'MiMo', region: 'domestic', model: 'mimo-v2.6-pro', contextTokens: 1048576, endpoint: 'https://api.xiaomimimo.com/v1/chat/completions', protocol: 'chat', images: true, tools: true, docs: 'https://mimo.mi.com/docs/zh-CN/quick-start/summary/first-api-call' },
  { id: 'gpt', name: 'GPT', region: 'international', model: 'gpt-5.4-mini', endpoint: 'https://api.openai.com/v1/chat/completions', protocol: 'chat', images: true, tools: true, contextTokens: 400000, price: { currency: 'USD', inputPerMillion: 0.75, outputPerMillion: 4.5 }, docs: 'https://developers.openai.com/api/docs/models/gpt-5.4-mini', tokenField: 'max_completion_tokens', chatOptions: { reasoning_effort: 'none' }, legacyModels: ['gpt-5-mini'] },
  { id: 'claude', name: 'Claude', region: 'international', model: 'claude-sonnet-4-6', endpoint: 'https://api.anthropic.com/v1/messages', protocol: 'anthropic', images: true, tools: true, contextTokens: 1000000, price: { currency: 'USD', inputPerMillion: 3, outputPerMillion: 15 }, docs: 'https://platform.claude.com/docs/en/models/sonnet-4-6/overview' },
  { id: 'gemini', name: 'Gemini', region: 'international', model: 'gemini-3.8-flash', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', protocol: 'chat', images: true, tools: true, contextTokens: 1048576, docs: 'https://aistudio.google.com/docs/models/gemini-3.8-flash' },
  { id: 'grok', name: 'Grok', region: 'international', model: 'grok-4.7', endpoint: 'https://api.x.ai/v1/chat/completions', protocol: 'chat', images: true, tools: true, contextTokens: 500000, price: { currency: 'USD', inputPerMillion: 2, outputPerMillion: 6, note: '单次输入低于 20 万 Token 的标准费率' }, docs: 'https://docs.x.ai/developers/models/grok-4.7' },
  { id: 'meta-llama', name: 'Meta Llama（OpenRouter 托管）', region: 'international', model: 'meta-llama/llama-3.3-70b-instruct', endpoint: 'https://openrouter.ai/api/v1/chat/completions', protocol: 'chat', images: false, tools: false, contextTokens: 131072, docs: 'https://openrouter.ai/meta-llama/llama-3.3-70b-instruct' },
];

// 旧接口使用的字段继续兼容。新预设仅由 ID 和密钥完成身份识别。
export type TextModelConnection = {
  presetId?: string;
  apiUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
  protocol?: TextModelProtocol;
  verifiedAt?: number;
  profileId?: string; provider?: string; options?: import("./providers/provider-types").Tuning; unavailable?: boolean;
};

export const emptyTextModelConnection: TextModelConnection = { apiUrl: '', apiKey: '', model: '', enabled: false };

export function findTextModelPreset(id: string | undefined): TextModelPreset | undefined {
  return TEXT_MODEL_PRESETS.find((preset) => preset.id === id);
}

export function getTextModelMetadata(connection?: Pick<TextModelConnection, 'presetId' | 'model'>) {
  const preset = findTextModelPreset(connection?.presetId);
  return connection?.model && preset?.model !== connection.model ? undefined : preset;
}

const protocolPath: Record<TextModelProtocol, string> = { chat: '/chat/completions', responses: '/responses', anthropic: '/messages' };

export function isTextModelProtocol(value: unknown): value is TextModelProtocol {
  return value === 'chat' || value === 'responses' || value === 'anthropic';
}

export function inferTextModelProtocol(address: string): TextModelProtocol {
  try {
    const path = new URL(address).pathname.replace(/\/+$/, '');
    if (path.endsWith('/responses')) return 'responses';
    if (path.endsWith('/messages')) return 'anthropic';
  } catch {}
  return 'chat';
}

export function normalizeCustomModelEndpoint(address: string, protocol: TextModelProtocol) {
  const url = new URL(address.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.search) {
    throw new Error('请输入不含账号、密码或查询参数的 HTTP(S) API 地址');
  }
  const path = url.pathname.replace(/\/+$/, '');
  const suffix = protocolPath[protocol];
  if (Object.values(protocolPath).some((known) => path.endsWith(known)) && !path.endsWith(suffix)) {
    throw new Error('API 地址的末尾路径与所选接口格式不一致');
  }
  if (!path.endsWith(suffix)) url.pathname = (path || '/v1') + suffix;
  return url.toString();
}
