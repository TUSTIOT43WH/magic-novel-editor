import type { TextModelConnection, TextModelProtocol } from '../text-model-presets';

export type Protocol = TextModelProtocol;
export type Region = 'domestic' | 'international' | 'local' | 'custom';
export type Capabilities = {
  stream?: boolean;
  tools?: boolean;
  images?: boolean;
  structured?: boolean;
  stt?: boolean;
  tts?: boolean;
  fast?: boolean;
  reasoning?: boolean;
  context?: number;
};
export type ModelInfo = Capabilities & {
  id: string;
  protocol: Protocol;
  audioService?: 'asr' | 'tts';
  displayName?: string;
  voices?: { id: string; name: string }[];
  notice?: string;
  options?: Record<string, unknown>;
  tokenField?: 'max_completion_tokens';
};
export type Preset = {
  id: string;
  name: string;
  english: string;
  region: Region;
  color: string;
  logo?: string;
  site: string;
  keyUrl: string;
  docs: string;
  urls: string[];
  paths?: Partial<Record<Protocol, string>>;
  protocol: Protocol;
  auth: 'bearer' | 'x-api-key' | 'api-key' | 'optional';
  list: boolean;
  models: ModelInfo[];
  note: string;
  workspace?: boolean;
  audioOnly?: boolean;
};
export type Tuning = {
  stream: boolean;
  timeout: number;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  headers: string;
  extra: string;
};
export type TestReport = {
  at: number;
  model: string;
  elapsed: number;
  error?: string;
  firstToken?: number;
  list?: string;
  stream?: string;
  tools?: string;
  responseModel?: string;
};
export type Profile = {
  id: string;
  provider: string;
  name: string;
  url: string;
  protocol: Protocol;
  key: string;
  remember: boolean;
  model: string;
  manual?: string[];
  cache: string[];
  stars: string[];
  aliases: Record<string, string>;
  favorite: boolean;
  options: Tuning;
  test?: TestReport;
  needsKey?: boolean;
  audioKind?: 'stt' | 'tts';
};
export type Target = { id: string; model: string };
export const tasks = {
  write: '正文生成',
  continue: '剧情续写',
  rewrite: '正文改写',
  polish: '正文润色',
  expand: '剧情扩写',
  summary: '章节总结',
  outline: '大纲生成',
  character: '人物分析',
  knowledge: '知识库整理',
  audit: '连贯性审校',
  review: '疑点复核',
  deep: 'TXT 全书深读',
  assistant: '提问助手',
  pet: '桌宠日常对话',
  petTools: '桌宠工具调用',
  vision: '图文共同创作',
  stt: '语音识别',
  tts: '语音合成',
} as const;
export type Task = keyof typeof tasks;
export const forms = ['GLITCH · 墨幽', 'BYTE · 字节猫', 'CRT · 校对机', 'VOID · 星墨鲸'];
export type Voice = {
  form: number;
  voices: string[];
  bindings?: Record<string, string[]>;
  language: string;
  speed: number;
  pitch: number;
  volume: number;
};
export type ServiceKind = 'embedding' | 'image';
export type ServiceModel = {
  id: string;
  kind: ServiceKind;
  provider: string;
  name: string;
  apiKey: string;
  apiUrl: string;
  model: string;
  remember: boolean;
};
export type Preferences = {
  services?: ServiceModel[];
  selectedService?: Partial<Record<ServiceKind, string>>;
  profiles: Profile[];
  active?: string;
  advanced: boolean;
  routes: Partial<Record<Task, Target>>;
  books: Record<string, Target>;
  voice: Voice;
};
export type Managed = TextModelConnection & {
  profileId: string;
  provider: string;
  options: Tuning;
  protocol: Protocol;
  audioKind?: 'stt' | 'tts';
  unavailable?: boolean;
};
