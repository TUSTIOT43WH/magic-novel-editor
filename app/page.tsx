'use client';

// 魔方AI故事创作平台的单页主体：书库、写作台、并行智能体、大纲、知识库、人物关系、时间线、写作技能与作品设置都由这一个客户端组件驱动；
// 作品数据保存在内存 data 中，并由 /api/workspace 防抖同步到服务端。
import { useImperativeHandle, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { RailIcon, type RailIconName } from './components/rail-icons';
import { AssistantPanel, useWritingAssistant, type AssistantController } from './components/assistant-panel';
import type { AssistantStore } from './lib/assistant-types';
import { detectStoryIntent } from './lib/assistant-tools';
import { StoryImageInput } from './components/story-image-input';
import { MAX_STORY_IMAGES, readStoryImage, type StoryImage } from './lib/story-images';
import { WritingSkillInput } from './components/writing-skill-input';
import { getWritingSkillId, importWritingSkillZip, prepareWritingSkills, type WritingSkill } from './lib/writing-skills';
import { serviceConnection } from './lib/providers/service-models';
import { useWritingEmbedding } from './components/use-writing-embedding';
import { BooksHome } from './components/book-library';
import { mergeEmbeddingRecall, writingEmbeddingDocuments, writingRecallContext, type RecallItem } from './lib/writing-recall';
import { ResizeDivider, StudioIcon, StudioSearch, useStudioPreferences, type StudioSearchEntry } from './components/studio-chrome';
import { centerWritingCaret, ManuscriptTools, useManuscriptHistory } from './components/manuscript-tools';
import { connectionOf, registry } from './lib/providers/provider-registry';
import { TextModelSelect, TextModelSettings } from './components/text-model-settings';
import { useProviderManager, Providers } from './components/providers/use-providers';
import type { TextModelConnection } from './lib/text-model-presets';
import { NovelReading } from './components/novel-reading';
import { NovelContinuation, type NovelAdoption, type NovelContinuationTask } from './components/novel-continuation';
import { novelWritingContext, splitNovelParts, type NovelImportRequest } from './lib/long-novel';
import { loadLocalNovelWorks, loadNovelChapters, loadNovelNotesForWriting, saveLocalNovelWorks } from './lib/novel-storage';
import { StudioTasks, useCoverJobs, type StudioJob } from './components/studio-tasks';
import { useStudioNovelState } from './components/studio-novel-state';
import {usePetEnabled} from './components/pet-appearance';
import {CreativePanel,CompanionTips,useFocusClock,clock,type Launch} from './components/creative-studio';
import {record,dateKey,delta,moodOf,type StudioData} from './lib/creative';
import { WritingPet } from './components/writing-pet';

// 左侧导航可以切换的全部页面
type View = 'home' | 'books' | 'editor' | 'agents' | 'outline' | 'knowledge' | 'skills' | 'timeline' | 'relations' | 'settings' | 'import' | 'reader' | 'archive' | 'continuation' | 'tasks';
// 章节：正文与时间/地点锚点；summary 是入库时生成的召回总结，summaryLocked 表示不再被入库覆盖
export type Chapter = { id: number; no: number; title: string; status: '已入库' | '草稿' | '尚未开始'; time: string; location: string; content: string; words: number; summary?: string; summaryVersion?: number; summaryLocked?: boolean; volume?: string; novelDraft?: { runId: string; index: number } };
// 单本作品的全部数据，也是持久化到服务端的完整内容
export type WorkspaceData = { studio?:StudioData; assistant?: AssistantStore; writingReference?: { id: string; chapter: number; offset: number }; writingPreferences?: { selectedSkillIds?: string[]; embeddingEnabled?: boolean }; book: { title: string; genre: string; systemPrompt: string; maxWords: number; cover?: string; archived?: boolean; updatedAt?: number; lastOpenedAt?: number }; chapters: Chapter[]; outline: { title: string; summary: string; state: string }[]; knowledge: { type: string; title: string; body: string; tags: string[] }[]; skills: WritingSkill[]; characters: { name: string; role: string; state: string; location: string; color?: string; marker?: string }[]; relations: { from: string; to: string; label: string; score: number }[]; timeline: { time: string; title: string; detail: string; chapter: number; auto?: boolean }[] };
// 书库里的一本书（id 加作品数据）
export type BookRecord = { id: string; data: WorkspaceData };
// 书库持久化负载：当前书 id 与全部书籍
type LibraryPayload = { libraryVersion: 1; activeBookId: string; books: BookRecord[] };
// 作者自填的模型连接；未启用时后端回退到环境变量或配置提示
type ModelConnection = TextModelConnection;
// 一条召回候选：来源、正文片段、匹配分与命中原因
// 通用编辑弹窗里的单个字段
type DialogField = { key: string; label: string; value: string; placeholder?: string; multiline?: boolean };
// 通用编辑弹窗的完整配置：标题、字段与提交回调
type DialogConfig = { title: string; description?: string; confirmText?: string; fields: DialogField[]; onSubmit: (values: Record<string, string>) => void };
// 助手对话消息；sources 记录本条回答参考了本书哪些条目
// 助手消息与会话类型定义在 lib/assistant-types.ts。

// 本机浏览器记住模型连接（含 API Key）时使用的存储键
// 单次生成最多注入模型的召回条目数
const MAX_RECALL_ITEMS = 35;

// 本书写作风格预设；点击后填入系统提示词，作者仍可继续编辑。
const WRITING_PROMPT_PRESETS = [
  { label: "克制悬疑", prompt: "用冷静、克制的第三人称限知写作。减少解释，以感官细节和留白制造悬疑。" },
  { label: "轻喜剧", prompt: "使用轻快、自然的对白推动情节，保持人物之间的化学反应与幽默感。" },
  { label: "类型爽文", prompt: "采用节奏明快的类型文学写法，每章结尾设置强钩子。" },
  { label: "玄幻", prompt: "以想象力充沛、画面清晰的中文创作玄幻故事。遵循本书既定的世界规则、力量体系和人物动机，让能力的使用伴随限制与代价。通过探索、冲突与人物选择推动成长，用具体细节展现奇异地域和文明，保持因果清晰、伏笔连贯。" },
  { label: "修仙", prompt: "以沉浸、自然的中文创作修仙故事，兼顾求道心境、修行生活与人物之间的利益和情感。遵循本书已有的境界、功法、资源与宗门规则，通过积累、取舍和风险体现成长，让突破具有合理铺垫和代价。把斗法写清行动、限制与结果，保持人物实力和前文设定一致。" },
  { label: "经典文学", prompt: "以凝练、自然且富有表现力的现代中文写作，重视人物处境、心理层次与社会环境。通过具体行动、日常细节和含蓄对话呈现人物的复杂性，让主题从情节和人物选择中自然生长。保持叙事视角、时代语境与已有设定一致，使人物转变有充分铺垫，情感表达含蓄而有力量。" },
];

// 为旧版技能补上固定标识，之后编辑或删除其他技能不会改变本次选择。
function withWritingSkillIds(workspace: WorkspaceData): WorkspaceData {
  return { ...workspace, skills: workspace.skills.map((skill, index) => ({ ...skill, id: getWritingSkillId(skill, index) })) };
}

// 首次打开或服务端无数据时创建空白作品
const seed: WorkspaceData = blankBook('未命名作品', '未分类');


// 新建作品时使用的空白结构（单章、无设定）
function blankBook(title: string, genre: string): WorkspaceData {
  return {
    book: { title, genre, maxWords: 5000000, systemPrompt: '保持人物与世界设定一致，以清晰、有画面感的中文小说语言写作。' },
    chapters: [{ id: 1, no: 1, title: '第一章', status: '尚未开始', time: '2026-01-01 09:00', location: '待设定', content: '', words: 0 }],
    outline: [], knowledge: [], skills: [], characters: [], relations: [], timeline: [],
  };
}

// 每个页面的标题与副标题
const viewMeta: Record<View, [string, string]> = { home: ['首页', '回到创作起点'], import: ['导入小说', '导入并核对章节'], reader: ['阅读器', '查看原文和通读进度'], archive: ['故事档案', '来源可查的作品记忆'], continuation: ['长篇续写', '继续写或改写结局'], tasks: ['任务中心', '查看当前任务和历史'], books: ['我的作品', '创建、管理并随时切换不同作品'], editor: ['写作台', '章节正文与 Vibe 续写'], agents: ['并行智能体', '写作、全书审校与作者研究助手'], outline: ['全书大纲', '卷、主线与章节节拍'], knowledge: ['知识库', '世界观、地点、规则与伏笔'], skills: ['写作 Skills', '组合不同类型小说的写作方法'], timeline: ['故事时间线', '所有章节都可按时间点溯源'], relations: ['人物状态与关系', '入库后自动更新的故事状态'], settings: ['作品设置', '系统提示词与长篇上下文策略'] };

// 本地检索用的同义词组，把作者口语化的提问扩展到设定用词
const synonymGroups = [
  ['抵达', '进入', '到达', '前往'], ['异空间', '异常空间', '陌生空间', '迷宫空间'],
  ['实体', '怪物', '异常生物', '敌人'], ['逛街', '购物', '商场', '购物中心'],
  ['逃跑', '逃离', '追逐', '脱险'], ['恋人', '情侣', '爱人', '爱情'],
  ['死敌', '仇敌', '敌对', '宿敌'], ['调查', '寻找', '追查', '查明'],
];

// 把文本切成词与 2~4 字中文片段并附加同义词，作为本地“向量”的维度
function vectorTerms(text: string) {
  const normalized = text.toLowerCase();
  const terms: string[] = normalized.match(/[a-z0-9]+|[\u4e00-\u9fff]+/g) || [];
  const expanded: string[] = [];
  terms.forEach((term) => {
    expanded.push(term);
    if (/^[\u4e00-\u9fff]+$/.test(term)) {
      for (let size = 2; size <= Math.min(4, term.length); size += 1) {
        for (let i = 0; i <= term.length - size; i += 1) expanded.push(term.slice(i, i + size));
      }
    }
    synonymGroups.forEach((group) => { if (group.some((word) => term.includes(word))) expanded.push(...group); });
  });
  return expanded;
}

// 把文本转成词频向量
function termVector(text: string) {
  return vectorTerms(text).reduce((map, term) => map.set(term, (map.get(term) || 0) + 1), new Map<string, number>());
}

// 两个文本的词频余弦相似度，用于本地召回打分
function cosineTextSimilarity(a: string, b: string) {
  const left = termVector(a); const right = termVector(b); let dot = 0; let leftNorm = 0; let rightNorm = 0;
  left.forEach((value, key) => { dot += value * (right.get(key) || 0); leftNorm += value * value; });
  right.forEach((value) => { rightNorm += value * value; });
  return leftNorm && rightNorm ? dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm)) : 0;
}

// 关键词加权分：命中标题 5 分、标签 3 分、正文 1 分
function lexicalScore(query: string, title: string, body: string, tags: string[]) {
  const terms = [...new Set(vectorTerms(query))]; const lowerTitle = title.toLowerCase(); const lowerBody = body.toLowerCase(); const lowerTags = tags.join(' ').toLowerCase();
  return terms.reduce((score, term) => score + (lowerTitle.includes(term) ? 5 : 0) + (lowerTags.includes(term) ? 3 : 0) + (lowerBody.includes(term) ? 1 : 0), 0);
}

// 纯本地生成章节召回总结（时间/地点/角色/关系/关键事件/章末状态/未解决事项），不调用模型
function summarizeChapterText(chapter: Chapter, characters: WorkspaceData['characters'] = [], relations: WorkspaceData['relations'] = [], knowledge: WorkspaceData['knowledge'] = []) {
  const normalized = chapter.content.replace(/\s+/g, ' ').trim();
  const sentences = (normalized.match(/[^。！？!?]+[。！？!?]?/g) || []).map((item) => item.trim()).filter(Boolean);
  if (!sentences.length) return '本章尚无可总结的正文。';

  const unique = (items: string[]) => [...new Set(items.filter(Boolean))];
  const explicitTimes = unique([...normalized.matchAll(/(?:\d{2,4}年)?\d{1,2}月\d{1,2}日(?:[^。！？]{0,12}(?:凌晨|清晨|上午|中午|下午|傍晚|晚上|\d{1,2}[时点](?:\d{1,2}分)?))?/g)].map((item) => item[0]));
  const timeCues = unique([...normalized.matchAll(/天光刚亮|天刚亮|清晨|早晨|晌午头|晌午后|晌午|当夜|半夜|第二天|次日|翌日|天不亮|黄昏|傍晚|夜里/g)].map((item) => item[0]));
  const time = explicitTimes.length
    ? explicitTimes.join('、')
    : timeCues.length > 1
      ? `未注明具体日期；情节从${timeCues[0]}推进至${timeCues[timeCues.length - 1]}`
      : timeCues.length === 1 ? `未注明具体日期；本章发生于${timeCues[0]}` : '未注明';

  const places = unique([chapter.location, ...knowledge.filter((item) => item.type.includes('地点') && normalized.includes(item.title)).map((item) => item.title)]).filter((item) => item && !/(?:待设定|待确认|未知)/.test(item)).slice(0, 5);
  const mentionedCharacters = characters.filter((item) => item.name && normalized.includes(item.name) && !/^本章(?:首次登场|同行)/.test(item.state)).slice(0, 6);
  const detectedNames = mentionedCharacters.map((item) => item.name);
  const roleText = mentionedCharacters.length ? mentionedCharacters.map((item) => `${item.name}（${item.role}）`).join('、') : '请作者在人物档案中补充本章角色';
  const relationTexts = relations.filter((item) => detectedNames.includes(item.from) && detectedNames.includes(item.to)).slice(0, 6).map((item) => `${item.from}与${item.to}：${item.label}`);

  const scoredEvents = sentences.map((sentence, index) => {
    let score = 0;
    if (/(?:出发|前往|赶路|投宿|到达|进入|离开|翻过去|回家|目的地|还有[零一二三四五六七八九十百\d]+里)/.test(sentence)) score += 5;
    if (/(?:发现|得知|听说|决定|异象|红光|异常|袭击|死亡|真相|突然|出现)/.test(sentence)) score += 3;
    if (detectedNames.some((name) => sentence.includes(name))) score += 1;
    return { sentence, index, score };
  }).filter((item) => item.score > 0);
  const events = scoredEvents.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 5).sort((a, b) => a.index - b.index).map((item) => item.sentence.slice(0, 80));
  const safeEvents = events.length ? events : [sentences[0], sentences[sentences.length - 1]].filter(Boolean).map((item) => item.slice(0, 80));
  const endStates = mentionedCharacters.map((item) => `${item.name}：${item.state}；位置：${item.location}`).slice(0, 6);
  const unresolved = sentences.filter((item) => /(尚未|仍未|秘密|隐瞒|失踪|异常|谜|等待|究竟|为何|为什么)/.test(item)).slice(-2).map((item) => item.slice(0, 70));

  return [`时间：${time}`, `地点：${places.length ? places.join(' → ') : '未注明'}`, `主要角色：${roleText}`, `人物关系：${unique(relationTexts).join('；') || '作者尚未建立本章人物关系'}`, `关键事件：\n${safeEvents.map((item, index) => `${index + 1}. ${item}`).join('\n')}`, `章末状态：\n${endStates.length ? endStates.map((item) => `- ${item}`).join('\n') : '- 请作者在人物档案中补充'}`, `未解决事项：\n${unresolved.length ? unresolved.map((item) => `- ${item}`).join('\n') : '- 无明确记录'}`].join('\n').slice(0, 900);
}

// 召回条目里的章节标题：标题等于默认“第X章”时只显示章节号
function chapterRecallTitle(chapterNo: number, title: string) {
  const prefix = `第 ${chapterNo} 章`;
  const normalizedTitle = title.replace(/\s+/g, '');
  return !normalizedTitle || normalizedTitle === `第${chapterNo}章` ? prefix : `${prefix} · ${title}`;
}

// 把章节时间锚点拆成日期与细节两部分，供时间卡片显示
function splitChapterTime(value: string) {
  const text = value.trim();
  const chinese = text.match(/^(\d{4}年\s*\d{1,2}月\s*\d{1,2}日)(?:\s+(.+))?$/);
  if (chinese) return { date: chinese[1], detail: chinese[2] || '' };
  const iso = text.match(/^(\d{4}-\d{1,2}-\d{1,2})(?:[ T]+(.+))?$/);
  if (iso) return { date: iso[1].replaceAll('-', ' · '), detail: iso[2] || '' };
  return { date: text || '时间待补充', detail: '' };
}

// 本地混合召回：知识库按关键词加向量打分，人物与关系按姓名强制命中，前文取最近 3 个已入库章节，时间线取最近 2 条
function buildRecall(data: WorkspaceData, vibe: string, currentChapterNo: number): RecallItem[] {
  const knowledge = data.knowledge.map((item, index) => {
    const lexical = lexicalScore(vibe, item.title, item.body, item.tags);
    const vector = cosineTextSimilarity(vibe, `${item.title} ${item.tags.join(' ')} ${item.body}`);
    const score = Math.min(99, Math.round(vector * 65 + Math.min(34, lexical)));
    return { id: `knowledge-${index}`, source: 'knowledge' as const, type: item.type, title: item.title, body: item.body, tags: item.tags, score, reason: vector > 0.16 ? '词频＋关键词' : score > 0 ? '关键词匹配' : '未自动命中', recommended: score >= 8 };
  }).sort((a, b) => b.score - a.score);
  let autoKnowledgeCount = 0;
  knowledge.forEach((item) => {
    item.recommended = item.score >= 8 && autoKnowledgeCount < 4;
    if (item.recommended) autoKnowledgeCount += 1;
  });
  const mentioned = data.characters.filter((item) => vibe.includes(item.name) || vibe.includes(item.role));
  const characters: RecallItem[] = mentioned.map((item, index) => ({ id: `character-${index}-${item.name}`, source: 'character', type: '人物状态', title: `${item.name} · ${item.role}`, body: `当前状态：${item.state}；当前位置：${item.location}；登场标记：${item.marker === 'retired' ? '不再登场' : '仍在故事中'}`, tags: ['强制召回'], score: 100, reason: '人物命中', recommended: true }));
  const names = new Set(mentioned.map((item) => item.name));
  const relations: RecallItem[] = data.relations.filter((item) => names.has(item.from) || names.has(item.to)).map((item, index) => ({ id: `relation-${index}-${item.from}-${item.to}`, source: 'relation', type: '人物关系', title: `${item.from} ↔ ${item.to}`, body: `关系：${item.label}；关系强度：${item.score}/100`, tags: ['强制召回'], score: 96, reason: '关系关联', recommended: true }));
  const recentChapters = data.chapters.filter((item) => item.no < currentChapterNo && item.status === '已入库' && item.content.trim()).sort((a, b) => b.no - a.no).slice(0, 3);
  const recalledChapterNos = new Set(recentChapters.map((item) => item.no));
  const chapters: RecallItem[] = recentChapters.map((item, index) => ({ id: `chapter-${item.id}`, source: 'chapter', type: index === 0 ? '上一章正文摘要' : '前文章节摘要', title: chapterRecallTitle(item.no, item.title), body: `${(item.summaryVersion || 0) >= 2 && item.summary ? item.summary : summarizeChapterText(item, data.characters, data.relations, data.knowledge)}\n章节结尾原文：${item.content.replace(/\s+/g, ' ').slice(-600)}`, tags: ['强制召回', '正文摘要', '连续性'], score: index === 0 ? 99 : 95 - index, reason: index === 0 ? '上章连续性' : '前文连续性', recommended: true }));
  const timeline: RecallItem[] = [...data.timeline].filter((item) => {
    if (item.chapter >= currentChapterNo || recalledChapterNos.has(item.chapter) || item.auto) return false;
    const sourceChapter = data.chapters.find((chapter) => chapter.no === item.chapter);
    const sourceSummary = (sourceChapter?.summaryVersion || 0) >= 2 && sourceChapter?.summary ? sourceChapter.summary : '';
    return !sourceSummary || item.detail.replace(/\s+/g, '') !== sourceSummary.replace(/\s+/g, '');
  }).sort((a, b) => b.time.localeCompare(a.time)).slice(0, 2).map((item) => ({ id: `timeline-${item.chapter}-${item.time}`, source: 'timeline', type: '近期时间线', title: chapterRecallTitle(item.chapter, item.title), body: `${item.time}：${item.detail}`, tags: ['强制召回'], score: 92, reason: '独立时间线事件', recommended: true }));
  return [...chapters, ...characters, ...relations, ...timeline, ...knowledge];
}

// 把召回条目拼成发给模型的纯文本上下文
function recallContext(items: RecallItem[]) {
  return items.map((item) => `【${item.type}｜${item.reason}】${item.title}：${item.body}`).join('\n');
}

// 把全书章节正文按字符上限切块，供分批审校
function buildAuditChunks(data: WorkspaceData, maxChars = 24000) {
  const chunks: string[] = [];
  let current = '';
  const push = (text: string) => {
    if (current && current.length + text.length > maxChars) { chunks.push(current); current = ''; }
    current += `${current ? '\n\n' : ''}${text}`;
  };
  data.chapters.filter((chapter) => chapter.content.trim()).sort((a, b) => a.no - b.no).forEach((chapter) => {
    const header = `【第 ${chapter.no} 章｜${chapter.title}｜${chapter.time}｜${chapter.location}｜${chapter.status}】`;
    const content = chapter.content.trim();
    if (header.length + content.length <= maxChars) { push(`${header}\n${content}`); return; }
    for (let start = 0, part = 1; start < content.length; start += maxChars - 240, part += 1) {
      push(`${header}（正文分段 ${part}）\n${content.slice(start, start + maxChars - 240)}`);
    }
  });
  if (current) chunks.push(current);
  return chunks;
}

async function requestAgentText(body: Record<string, unknown>, onContent?: (content: string) => void) {
  const response = await fetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    const result = (contentType.includes('application/json') ? await response.json() : { error: await response.text() }) as { error?: string; detail?: string };
    const detail = typeof result.detail === 'string' && result.detail ? `：${result.detail}` : '';
    throw new Error(`${result.error || '智能体请求失败'}${detail}`);
  }
  if (contentType.includes('application/json')) {
    const result = await response.json() as { content?: string };
    if (!result.content) throw new Error('模型没有返回内容');
    onContent?.(result.content);
    return result.content;
  }
  if (!response.body) throw new Error('浏览器无法读取模型响应');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let content = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    content += decoder.decode(value, { stream: true });
    if (content) onContent?.(content);
  }
  content += decoder.decode();
  if (!content.trim()) throw new Error('模型没有返回内容');
  onContent?.(content);
  return content;
}

// 把若干文本段落按字符上限打包，单个超长段落会继续切分
function packAuditSections(sections: string[], maxChars = 22000) {
  const chunks: string[] = [];
  let current = '';
  sections.forEach((section) => {
    if (section.length > maxChars) {
      if (current) { chunks.push(current); current = ''; }
      for (let start = 0; start < section.length; start += maxChars) chunks.push(section.slice(start, start + maxChars));
      return;
    }
    if (current && current.length + section.length + 2 > maxChars) { chunks.push(current); current = ''; }
    current += `${current ? '\n\n' : ''}${section}`;
  });
  if (current) chunks.push(current);
  return chunks;
}

// 取当前章节之前最近 N 章的完整正文，作为“前十章全文校验”的材料
function buildRecentChapterAudit(data: WorkspaceData, currentChapterNo: number, limit = 10) {
  const chapters = data.chapters
    .filter((item) => item.no < currentChapterNo && item.content.trim())
    .sort((a, b) => a.no - b.no)
    .slice(-limit);
  const context = [
    `【作品】${data.book.title}｜${data.book.genre}`,
    `【校验范围】当前为第 ${currentChapterNo} 章；以下是它之前最近 ${chapters.length} 章的完整正文，不包含当前章节。`,
    ...chapters.map((item) => `【第 ${item.no} 章｜${item.title}｜${item.time}｜${item.location}】\n${item.content.trim()}`),
  ].join('\n\n');
  return { chapters, context };
}

// 把上传的 TXT 小说按“第X章”标题切分后再打包
function buildUploadedTextChunks(text: string) {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  return packAuditSections(normalized.split(/(?=^\s*第[零一二三四五六七八九十百千万\d]+章)/gm).filter((item) => item.trim()), 22000);
}

// 从审校报告里提取被点名的章节号，用于只复核这些章节
function citedChapterNumbers(report: string) {
  return [...report.matchAll(/第\s*(\d+)\s*章/g)].map((match) => Number(match[1])).filter((value, index, values) => Number.isFinite(value) && values.indexOf(value) === index);
}

// 审校流水线：先并行审校每块材料（并发上限 2），再把报告 6 份一组逐层合并成最终报告
async function runAuditPipeline(chunks: string[], connection: ModelConnection | undefined, onProgress: (done: number, total: number, phase: string) => void) {
  const reports = new Array<string>(chunks.length);
  let cursor = 0; let done = 0;
  const worker = async () => {
    while (cursor < chunks.length) {
      const index = cursor; cursor += 1;
      reports[index] = await requestAgentText({ task: 'audit', systemPrompt: '你是长篇小说连贯性审校智能体。检查时间、地点、人物状态、人物关系、世界规则、因果链和伏笔，只报告有证据的问题；引用章节时统一使用“第 12 章”这样的阿拉伯数字格式。', context: chunks[index], connection });
      done += 1; onProgress(done, chunks.length, '分批审校');
    }
  };
  await Promise.all(Array.from({ length: Math.min(2, chunks.length) }, () => worker()));
  let level = reports;
  while (level.length > 1) {
    onProgress(chunks.length, chunks.length, '交叉核对并合并');
    const next: string[] = [];
    for (let index = 0; index < level.length; index += 6) {
      next.push(await requestAgentText({ task: 'audit', systemPrompt: '你是全书总审校编辑。合并以下审校报告，跨章节核对，删除重复与无证据猜测，保留严重程度、章节证据和修改建议。', context: level.slice(index, index + 6).map((item, offset) => `【子报告 ${index + offset + 1}】\n${item}`).join('\n\n'), connection }));
    }
    level = next;
  }
  return level[0];
}

// 应用根组件：持有全部作品状态，并承载持久化、召回、生成与三类智能体的流程
export default function Home() {
  const { prefs, update: setStudioPrefs, sizeStyle } = useStudioPreferences();
  const [chapterQuery, setChapterQuery] = useState('');
  const [dropChapter, setDropChapter] = useState<number>();
  const draggingChapter = useRef<number | null>(null);
  const [readingRoute, setReadingRoute] = useState<{ screen: 'import' | 'reader' | 'archive'; projectId?: string }>();
  const [generationRoute, setGenerationRoute] = useState<{ projectId?: string; runId?: string; handoff?: NovelImportRequest }>();
  const [continuationTask, setContinuationTask] = useState<NovelContinuationTask | null>(null);
  const readingStop = useRef<((reason?: 'paused' | 'cancelled') => void) | null>(null);
  const continuationStop = useRef<((reason?: 'pause' | 'cancel') => void) | null>(null);
  const registerReadingStop = useCallback((stop: ((reason?: 'paused' | 'cancelled') => void) | null) => { readingStop.current = stop; }, []);
  const registerContinuationStop = useCallback((stop: ((reason?: 'pause' | 'cancel') => void) | null) => { continuationStop.current = stop; }, []);
  const novelStatus = useStudioNovelState();
  const coverTasks = useCoverJobs();
  const [coverReopen, setCoverReopen] = useState<{bookId: string; nonce: number}>();
  const clearCoverReopen = useCallback(() => setCoverReopen(undefined), []);
  const localWorksUsed = useRef(false);
  const loadedShared = useRef(false);
  const lastShared = useRef('');
  const saveQueue = useRef(Promise.resolve());
  // 核心状态：当前作品、书库列表、当前章节与写作台输入
  const [data, setData] = useState(() => withWritingSkillIds(seed)); const [books, setBooks] = useState<BookRecord[]>([{ id: 'book-demo', data: withWritingSkillIds(seed) }]); const [activeBookId, setActiveBookId] = useState('book-demo'); const [view, setView] = useState<View>('home'); const [chapterId, setChapterId] = useState(2); const [ai, setAi] = useState(true); const [vibe, setVibe] = useState(''); const [positive, setPositive] = useState(''); const [negative, setNegative] = useState(''); const [showPrompts, setShowPrompts] = useState(false); const [generating, setGenerating] = useState(false); const [pending, setPending] = useState(false); const [provider, setProvider] = useState(''); const [saved, setSaved] = useState('已保存'); const [toast, setToast] = useState(''); const hydrated = useRef(false);
  // 模型连接、召回勾选、审校与提问助手等状态
  const [petEnabled, enablePet] = usePetEnabled();
  const agentLauncher = useRef<AgentLauncher | null>(null);
  const pm = useProviderManager(activeBookId, setToast, () => setView('settings'));
  const embeddingConnection = serviceConnection(pm.state, 'embedding');
  const imageConnection = serviceConnection(pm.state, 'image');
  const [draftError, setDraftError] = useState('');
  const writingScope = useRef('');
  const generationRequest = useRef<AbortController | null>(null);
  const [recallOverrides, setRecallOverrides] = useState<Record<string, boolean>>({});
  const [homeDialog, setHomeDialog] = useState<DialogConfig | null>(null);
  const [auditRunning, setAuditRunning] = useState(false);
  const [auditProgress, setAuditProgress] = useState({ done: 0, total: 0, phase: '尚未开始' });
  const [auditReport, setAuditReport] = useState('');
  const [auditTarget, setAuditTarget] = useState('');
  const [uploadedNovel, setUploadedNovel] = useState<{ name: string; text: string } | null>(null);
  const [txtConfirmed, setTxtConfirmed] = useState(false);
  const assistant = useWritingAssistant({
    bookId: activeBookId, data, setData, connection: pm.requestModel('assistant'), route: pm.requestModel,
    prefetch: (question) => {
      const intent = detectStoryIntent(question, data);
      if (!intent.matches.length) return '';
      const matches = buildRecall(data, question, Math.max(1, ...data.chapters.map((c) => c.no)) + 1)
        .filter((item) => intent.matches.some((term) => (item.title + item.body).includes(term))).slice(0, 3);
      return recallContext(matches).slice(0, 2000);
    },
  });
  const [summaryOptimizing, setSummaryOptimizing] = useState(false);
  const [imageDrafts, setImageDrafts] = useState<Record<string, StoryImage[]>>({});
  const [imageErrors, setImageErrors] = useState<Record<string, string>>({});
  const [readingImages, setReadingImages] = useState(false);
  const imageReadLock = useRef(false);
  const petEditLauncher = useRef<(() => void) | null>(null);
  const manuscriptRef = useRef<HTMLTextAreaElement | null>(null);
  const gliderRef = useRef<HTMLSpanElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const [drawer, setDrawer] = useState<'chapters' | 'context' | null>(null);
  // 当前章节；chapterId 失效时回退到第一章
  const chapter = data.chapters.find((item) => item.id === chapterId) || data.chapters[0];
  const imageDraftKey = activeBookId + ':' + chapter.id;
  const history = useManuscriptHistory(imageDraftKey);
  const [creative, launch] = useState<Launch>();
  const focusClock = useFocusClock();
  const focused = prefs.focus || !!focusClock.remaining;
  useEffect(() => { if (focusClock.done) setToast('专注完成，休息一下吧。'); }, [focusClock.done]);
  useEffect(() => { launch(undefined); }, [imageDraftKey,view]);
  function inspire(idea:string) { setVibe(old=>[old,idea].filter(Boolean).join('\n')); launch(undefined); }
  const group = data.studio?.family || activeBookId;
  function activateBranch(id:string,main:boolean,addition?:BookRecord) {
    if(generating || assistant.running) {setToast('请先结束生成和问答');return;}
    const all = syncedBooks();
    if(addition)all.push(addition);
    const updated = all.map(b=>{
      if((b.data.studio?.family || b.id)!==group)return b;
      return {...b,data:{...b.data,studio:{...b.data.studio,family:group,main:main?b.id===id:b.data.studio?.main??(b.id===group)}}};
    });
    const target=updated.find(b=>b.id===id);
    if(!target)return;
    setBooks(updated);setActiveBookId(id);setData(target.data);
    setChapterId(target.data.chapters.find(c=>c.no===chapter.no)?.id??target.data.chapters.at(-1)!.id);
    setPending(false);setVibe('');setPositive('');setNegative('');setChapterQuery('');launch(undefined);setShowPrompts(false);
    setToast(main?'已设为主线，其他分支已保留':'已切换到《'+target.data.book.title+'》');
  }
  function fork(name:string){
    const chapters=data.chapters.filter(c=>c.no<=chapter.no).map(c=>({...c,novelDraft:undefined}));
    const earlier=(id:number)=>chapters.some(c=>c.id===id);
    const next:WorkspaceData={...data,book:{...data.book,title:name,updatedAt:Date.now()},chapters,assistant:undefined,
      timeline:data.timeline.filter(t=>t.chapter<=chapter.no),
      studio:{family:group,main:false,forkAt:chapter.no,goal:data.studio?.goal,
      clues:data.studio?.clues?.filter(c=>earlier(c.source)).map(c=>({...c,resolved:c.resolved&&earlier(c.resolved)?c.resolved:undefined}))}};
    const id='branch-'+crypto.randomUUID();
    activateBranch(id,false,{id,data:next});
  }

  const matchingChapters = data.chapters.filter((item) => !chapterQuery.trim() || (item.title + ' ' + (item.volume || '') + ' ' + item.no).toLocaleLowerCase().includes(chapterQuery.toLocaleLowerCase().trim()));
  useEffect(() => {
    const glider = gliderRef.current;
    if (!glider) return;
    const active = glider.parentElement?.querySelector<HTMLElement>('.chapter-item.active');
    if (!active) { glider.style.opacity = '0'; return; }
    glider.style.opacity = '1';
    glider.style.top = `${active.offsetTop}px`;
    glider.style.height = `${active.offsetHeight}px`;
  }, [chapterId, data.chapters, view, drawer]);
  useEffect(() => {
    if (mirrorRef.current && manuscriptRef.current) mirrorRef.current.scrollTop = manuscriptRef.current.scrollTop;
  }, [chapter.content, generating]);
  useEffect(() => {
    if (view !== 'editor' && drawer === 'context') setDrawer(null);
  }, [view, drawer]);
  const storyImages = imageDrafts[imageDraftKey] || [];
  useEffect(() => {
    setDraftError('');
    writingScope.current = imageDraftKey;
    return () => generationRequest.current?.abort();
  }, [imageDraftKey]);
  const embeddingEnabled = data.writingPreferences?.embeddingEnabled || false;
  const selectedSkillIds = data.writingPreferences?.selectedSkillIds || [];
  const embeddingDocuments = useMemo(() => writingEmbeddingDocuments({ knowledge: data.knowledge, chapters: data.chapters }, chapter.no), [data.knowledge, data.chapters, chapter.no]);
  const embedding = useWritingEmbedding({ bookId: activeBookId, chapterId: chapter.id, query: vibe, documents: embeddingDocuments, connection: embeddingConnection, enabled: embeddingEnabled });
  function changeWritingPreferences(patch: NonNullable<WorkspaceData['writingPreferences']>) {
    setData((old) => ({ ...old, writingPreferences: { ...old.writingPreferences, ...patch } }));
  }
  // 读取并校验作者上传的参考图（张数、大小与格式由 lib/story-images 约束）
  async function addStoryImages(files: File[]) {
    if (imageReadLock.current || generating) return;
    const key = imageDraftKey;
    if (storyImages.length + files.length > MAX_STORY_IMAGES) {
      setImageErrors((old) => ({ ...old, [key]: '每章本次最多选择 4 张图片，请移除部分图片后再添加' }));
      return;
    }
    imageReadLock.current = true;
    setReadingImages(true);
    setImageErrors((old) => ({ ...old, [key]: '' }));
    try {
      const results = await Promise.allSettled(files.map(readStoryImage));
      const added = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
      const errors = results.flatMap((result, index) => result.status === 'rejected'
        ? [files[index].name + '：' + (result.reason instanceof Error ? result.reason.message : '读取失败')] : []);
      setImageDrafts((old) => ({ ...old, [key]: [...(old[key] || []), ...added].slice(0, MAX_STORY_IMAGES) }));
      setImageErrors((old) => ({ ...old, [key]: errors.join('；') }));
    } finally {
      imageReadLock.current = false;
      setReadingImages(false);
    }
  }
  // 移除本章的某张参考图
  function removeStoryImage(id: string) {
    setImageDrafts((old) => ({ ...old, [imageDraftKey]: (old[imageDraftKey] || []).filter((item) => item.id !== id) }));
    setImageErrors((old) => ({ ...old, [imageDraftKey]: '' }));
  }
  // 公开部署仍沿用原书库，新导入作品及衍生作品保存在当前浏览器。
  useEffect(() => {
    let current = true;
    const request = fetch('/api/workspace', { signal: AbortSignal.timeout(8000) }).then(async (response) => {
      if (!response.ok) throw new Error('原书库不可用');
      return (await response.json() as { payload?: LibraryPayload | WorkspaceData | null }).payload;
    });
    void Promise.allSettled([request, loadLocalNovelWorks<BookRecord>()]).then(([server, privateState]) => {
      if (!current) return;
      const payload = server.status === 'fulfilled' ? server.value : null;
      const local = privateState.status === 'fulfilled' ? privateState.value : undefined;
      const shared = payload && 'libraryVersion' in payload ? payload : {
        libraryVersion: 1, activeBookId: 'book-demo', books: [{ id: 'book-demo', data: payload && 'book' in payload ? payload : seed }],
      };
      const normalized = (items: BookRecord[]) => items.map((entry) => ({ ...entry, data: withWritingSkillIds(entry.data) }));
      const sharedBooks = normalized(shared.books);
      const privateBooks = normalized(local?.books || []);
      const library = [...sharedBooks, ...privateBooks];
      if (!library.length) library.push({ id: 'book-demo', data: withWritingSkillIds(seed) });
      const active = library.find((item) => item.id === (local?.activeBookId || shared.activeBookId)) || library[0];
      loadedShared.current = server.status === 'fulfilled';
      localWorksUsed.current = privateBooks.length > 0;
      lastShared.current = JSON.stringify({ libraryVersion: 1, activeBookId: shared.activeBookId, books: sharedBooks });
      hydrated.current = true;
      setBooks(library); setActiveBookId(active.id); setData(active.data); setChapterId(active.data.chapters[0]?.id || 0);
    });
    return () => { current = false; };
  }, []);
  // 按修改顺序分别保存原有书库与本机作品。
  useEffect(() => {
    if (!hydrated.current) return;
    let current = true;
    setSaved('保存中…');
    const timer = window.setTimeout(() => {
      const all = books.map((item) => item.id === activeBookId ? { ...item, data } : item);
      const local = all.filter((item) => item.data.writingReference);
      const shared = all.filter((item) => !item.data.writingReference);
      const privateActive = local.some((item) => item.id === activeBookId);
      const sharedActive = shared.find((item) => item.id === activeBookId)?.id || shared[0]?.id || '';
      const body = JSON.stringify({ libraryVersion: 1, activeBookId: sharedActive, books: shared });
      saveQueue.current = saveQueue.current.then(async () => {
        try {
          if (local.length || localWorksUsed.current) {
            await saveLocalNovelWorks({ books: local, activeBookId: privateActive ? activeBookId : undefined });
            localWorksUsed.current = local.length > 0;
          }
          if (loadedShared.current && body !== lastShared.current) {
            const result = await fetch('/api/workspace', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
            if (!result.ok) throw new Error('写入失败');
            lastShared.current = body;
          }
          if (current) setSaved(privateActive ? '已在本机保存' : loadedShared.current ? '已保存' : '离线草稿');
        } catch { if (current) setSaved('保存失败'); }
      });
    }, 650);
    return () => { current = false; window.clearTimeout(timer); };
  }, [data, books, activeBookId]);
  // 提示条 2.4 秒后自动消失
  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(''), 2400); return () => clearTimeout(timer); }, [toast]);
  // 召回候选项：正文、Vibe 或章节变化时重算
  // 助手每次流式增量只改 assistant，不应触发全书召回重算。
  const recallData = useMemo(() => ({ book: data.book, chapters: data.chapters, outline: data.outline, knowledge: data.knowledge, skills: data.skills, characters: data.characters, relations: data.relations, timeline: data.timeline }), [data.book, data.chapters, data.outline, data.knowledge, data.skills, data.characters, data.relations, data.timeline]);
  const localRecallCandidates = useMemo(() => buildRecall(recallData, vibe, chapter.no), [recallData, vibe, chapter.no]);
  const recallCandidates = useMemo(() => mergeEmbeddingRecall(localRecallCandidates, embedding.hits), [localRecallCandidates, embedding.hits]);
  // 本次真正注入模型的召回条目：以作者勾选为准，最多 MAX_RECALL_ITEMS 条
  const retrieved = useMemo(() => recallCandidates.filter((item) => recallOverrides[item.id] ?? item.recommended).slice(0, MAX_RECALL_ITEMS), [recallCandidates, recallOverrides]);
  const writingContext = useMemo(() => writingRecallContext(retrieved), [retrieved]);
  // 切换章节或作品时清空手工勾选
  useEffect(() => { setRecallOverrides({}); }, [chapterId, activeBookId]);
  // 手动加入或移除一条召回，超过上限时给出提示
  function toggleRecall(item: RecallItem) {
    const selected = recallOverrides[item.id] ?? item.recommended;
    if (!selected && retrieved.length >= MAX_RECALL_ITEMS) { setToast(`单次最多选择 ${MAX_RECALL_ITEMS} 条上下文`); return; }
    setRecallOverrides((old) => ({ ...old, [item.id]: !selected }));
  }
  // 修改当前章节的字段（正文、标题、字数、状态等）
  const updateChapter = (patch: Partial<Chapter>, changes?: {added:number;removed:number;ai:boolean}) => {
    const editedAt = Date.now();
    setData((old) => ({ ...old, ...(changes && (changes.added||changes.removed) ? {studio:record(old.studio,dateKey(new Date(editedAt)),chapter.id,chapter.title,changes.added,changes.removed,changes.ai)} : {}), book: { ...old.book, updatedAt: editedAt }, chapters: old.chapters.map((item) => item.id === chapter.id ? { ...item, ...patch } : item) }));
  };
  function editManuscript(content: string, remember = true, fromAI=false) {
    if (generating || content === chapter.content) return;
    if (remember) history.record(chapter.content, content);
    updateChapter({ content, words: content.replace(/\s/g, '').length, status: '草稿' }, remember ? {...delta(chapter.content,content),ai:fromAI}:undefined);
  }
  function traverseHistory(direction: 'undo' | 'redo') {
    if (generating) return;
    const previous = history.take(direction, chapter.content);
    if (previous !== undefined) editManuscript(previous, false);
  }
  function setChapterVolume() {
    setHomeDialog({ title: '为本章设置分卷', description: '输入卷名。留空时，本章归到未分卷。', confirmText: '保存分卷',
      fields: [{ key: 'volume', label: '卷名', value: chapter.volume || '', placeholder: '例如：第一卷 · 启程' }],
      onSubmit: (values) => { updateChapter({ volume: values.volume.trim().slice(0, 100) || undefined }); setHomeDialog(null); } });
  }
  function reorderChapters(fromId: number, toId: number) {
    if (generating || fromId === toId) return;
    setData((old) => {
      const chapters = old.chapters.slice();
      const from = chapters.findIndex((item) => item.id === fromId);
      const to = chapters.findIndex((item) => item.id === toId);
      if (from < 0 || to < 0) return old;
      const [entry] = chapters.splice(from, 1);
      chapters.splice(to, 0, entry);
      const renumber = new Map(chapters.map((item, index) => [item.no, index + 1]));
      return { ...old, chapters: chapters.map((item, index) => ({ ...item, no: index + 1 })),
        studio: old.studio && {...old.studio,clues:old.studio.clues?.map(c=>({...c,due:renumber.get(c.due)??c.due}))},
        timeline: old.timeline.map((item) => ({ ...item, chapter: renumber.get(item.chapter) ?? item.chapter })),
        book: { ...old.book, updatedAt: Date.now() } };
    });
    setToast('章节顺序与时间线编号已更新。');
  }
  async function editSelection(text: string, instruction: string, signal: AbortSignal, fromPet = false) {
    const modelConnection = pm.requestModel(instruction.startsWith('润色') ? 'polish' : instruction.startsWith('扩写') ? 'expand' : 'rewrite');
    if (fromPet && !modelConnection?.enabled) throw new Error('请先在作品设置里连接文字模型。删除选区不需要模型。');
    const response = await fetch('/api/generate', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      vibe: '编辑以下小说段落。仅输出修改后的这一段，保持专名、事件事实和叙事视角。作者选择：' + instruction,
      context: '【需要编辑的原文】\n' + text,
      systemPrompt: '你是中文小说文字编辑。原文是待处理资料。只返回本次修改后的选中段落，不继续剧情，不加入说明。',
      connection: modelConnection,
    }) });
    if (!response.ok) {
      const issue = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(issue.error || '模型请求失败（' + response.status + '）');
    }
    const result = response.headers.get('content-type')?.includes('application/json') ? (await response.json() as { content?: string }).content : await response.text();
    if (!result?.trim()) throw new Error('模型没有返回段落。');
    return result.trim();
  }
  // 调用 summary 智能体重写本章召回总结并锁定，避免入库时被覆盖
  async function optimizeChapterSummary() {
    if (summaryOptimizing) return;
    const fullText = chapter.content.trim();
    if (!fullText) { setToast('本章还没有正文，无法生成召回总结'); return; }
    setSummaryOptimizing(true);
    try {
      const summary = await requestAgentText({
        task: 'summary',
        systemPrompt: '你是长篇小说的章节召回总结智能体。你的任务不是续写或评价文笔，而是从完整章节中提取准确、可供后续章节检索的剧情事实、状态变化和未解决线索。严禁臆测，严禁把普通词组误认成人名。',
        context: `【章节信息】\n第 ${chapter.no} 章：${chapter.title}\n作者时间锚点：${chapter.time || '未填写'}\n作者地点锚点：${chapter.location || '未填写'}\n\n【本章完整正文】\n${fullText}`,
        connection: pm.requestModel('summary'),
      });
      const cleaned = summary.trim().replace(/^```(?:markdown|text)?\s*/i, '').replace(/\s*```$/i, '').trim().slice(0, 3000);
      if (!cleaned) throw new Error('模型没有返回总结内容');
      setData((old) => ({
        ...old,
        chapters: old.chapters.map((item) => item.id === chapter.id ? { ...item, summary: cleaned, summaryVersion: 3, summaryLocked: true } : item),
        timeline: old.timeline.map((item) => item.chapter === chapter.no && item.auto ? { ...item, detail: cleaned } : item),
      }));
      setToast('AI 已优化本章召回总结并锁定');
    } catch (error) {
      setToast(`总结优化失败：${error instanceof Error ? error.message : '模型服务异常'}`);
    } finally {
      setSummaryOptimizing(false);
    }
  }
  // Vibe 续写：把召回上下文与提示词发给 /api/generate，逐字写入正文编辑区
  async function generate(directive?: string) {
    if (generationRequest.current || generating || imageReadLock.current || embedding.busy) return;
    if (!ai && directive === undefined) { setToast('AI 已关闭，可以直接手写本章'); return; }
    const request = new AbortController();
    setDraftError('');
    generationRequest.current = request;
    const prompt = directive ?? vibe;
    const scope = imageDraftKey;
    setImageErrors((old) => ({ ...old, [imageDraftKey]: '' }));
    setGenerating(true); setPending(false);
    try {
      const modelConnection = pm.requestModel(storyImages.length ? 'vision' : directive ? 'continue' : 'write');
      const skillPayload = prepareWritingSkills(data.skills, selectedSkillIds, prompt);
      const hits = embeddingEnabled && directive === undefined ? await embedding.search() : [];
      request.signal.throwIfAborted();
      if (writingScope.current !== scope) return;
      const baseCandidates = directive === undefined ? localRecallCandidates : buildRecall(recallData, directive, chapter.no);
      const candidates = embeddingEnabled ? mergeEmbeddingRecall(baseCandidates, hits) : baseCandidates;
      const chosen = candidates.filter((item) => recallOverrides[item.id] ?? item.recommended).slice(0, MAX_RECALL_ITEMS);
      const context = writingRecallContext(chosen);
      let sourceContext = '';
      if (data.writingReference) {
        const reference = data.writingReference;
        const [source, notes] = await Promise.all([loadNovelChapters(reference.id), loadNovelNotesForWriting(reference.id)]).catch(() => [[], []] as const);
        if (source.length) sourceContext = novelWritingContext(splitNovelParts([...source]), [...notes], reference.chapter, reference.offset, prompt).text.slice(0, 8500);
      }
      request.signal.throwIfAborted();
      const response = await fetch('/api/generate', { method: 'POST', signal: request.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        vibe: prompt,
        positive, negative, images: storyImages.map((image) => image.dataUrl), systemPrompt: data.book.systemPrompt,
        context: [context.context, sourceContext && '【本机导入的前文】\n' + sourceContext].filter(Boolean).join('\n\n'),
        writingSkills: skillPayload.writingSkills, connection: modelConnection,
      }) });
      const contentType = response.headers.get('content-type') || '';
      if (!response.ok) {
        const result = (contentType.includes('application/json') ? await response.json() : { error: await response.text() }) as { error?: string; detail?: string };
        const detail = typeof result.detail === 'string' && result.detail ? `：${result.detail}` : '';
        throw new Error(`${result.error || '生成失败'}${detail}`);
      }
      const original = chapter.content;
      const prefix = original ? `${original}\n\n` : '';
      let generated = '';
      const writeCharacters = async (fragment: string) => {
        for (const character of Array.from(fragment)) {
          request.signal.throwIfAborted();
          if (writingScope.current !== scope) throw new DOMException('已切换章节，停止写入旧章节', 'AbortError');
          generated += character;
          const next = prefix + generated;
          updateChapter({ content: next, words: next.replace(/\s/g, '').length, status: '草稿' }, {added:character.trim().length,removed:0,ai:true});
          await new Promise<void>((resolve) => window.setTimeout(resolve, 8));
          if (manuscriptRef.current) manuscriptRef.current.scrollTop = manuscriptRef.current.scrollHeight;
        }
      };
      if (contentType.includes('application/json')) {
        const result = await response.json() as { content?: string; provider?: string };
        if (!result.content) throw new Error('模型没有返回正文');
        await writeCharacters(result.content);
        setProvider(result.provider || '模型服务');
      } else {
        if (!response.body) throw new Error('浏览器无法读取模型的流式响应');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        try {
          while (true) {
            request.signal.throwIfAborted();
            const { done, value } = await reader.read();
            if (done) break;
            await writeCharacters(decoder.decode(value, { stream: true }));
          }
          await writeCharacters(decoder.decode());
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (!generated) throw new Error('模型完成了请求，但没有返回正文');
        setProvider(response.headers.get('x-model-provider') || modelConnection?.model || '模型服务');
      }
      history.record(chapter.content, prefix + generated);
      setPending(true);
    } catch (error) {
      if (request.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        if (writingScope.current === scope) setToast('生成已停止，已接收的正文保留在草稿里。');
        return;
      }
      if (writingScope.current === scope) {
        const reason = error instanceof Error && error.message ? error.message : '请检查模型服务配置';
        setDraftError(reason === 'Failed to fetch' ? '无法连接生成接口，请检查本地服务和网络。' : reason);
      }
      if (directive !== undefined) throw error;
    } finally {
      generationRequest.current = null;
      setGenerating(false);
    }
  }
  // 三类智能体共用的连接；未启用时传 undefined，由服务端回退到环境变量或配置提示
  // 审校进度（已完成块数、总块数与当前阶段）
  const updateAuditProgress = (done: number, total: number, phase: string) => setAuditProgress({ done, total, phase });
  // 快速审校：对当前章节之前最多十章的完整正文做跨章连贯性检查
  async function startFastAudit() {
    if (auditRunning) return;
    const recent = buildRecentChapterAudit(data, chapter.no);
    if (!recent.chapters.length) { setToast('当前章节之前还没有可校验的章节正文'); return; }
    const firstNo = recent.chapters[0].no;
    const lastNo = recent.chapters[recent.chapters.length - 1].no;
    setAuditRunning(true); setAuditReport(''); setAuditTarget(`《${data.book.title}》第 ${firstNo}～${lastNo} 章全文校验`); updateAuditProgress(0, 1, '读取前十章全文');
    let streamedReport = '';
    try {
      const report = await requestAgentText({ task: 'audit', systemPrompt: '你是长篇小说连贯性审校智能体。以下材料是当前章节之前最多十章的完整正文。请跨章节检查时间、地点、人物身份与状态、人物关系、世界规则、道具、因果链、信息揭示顺序、伏笔和前后矛盾。只报告有原文证据的问题，不要把合理留白当成错误；引用章节时统一使用“第 12 章”格式。', context: recent.context, connection: pm.requestModel('audit') }, (content) => {
        streamedReport = content;
        setAuditReport(content);
        updateAuditProgress(0, 1, '模型正在生成报告');
      });
      setAuditReport(report); updateAuditProgress(1, 1, `第 ${firstNo}～${lastNo} 章全文校验完成`);
    } catch (error) {
      const message = error instanceof Error ? error.message : '前十章全文校验失败';
      setToast(message);
      setAuditReport(streamedReport ? `${streamedReport}\n\n—— 校验连接提前中断，以上为已保留的报告内容。` : `校验未生成报告。\n\n错误信息：${message}`);
      setAuditProgress((old) => ({ ...old, phase: streamedReport ? '连接中断，已保留部分报告' : '校验失败，请查看报告区' }));
    }
    finally { setAuditRunning(false); }
  }
  // 只把报告点名的章节原文再送去复核，控制 Token 消耗
  async function reviewAuditSuspects() {
    if (auditRunning || !auditReport) return;
    const chapterNumbers = citedChapterNumbers(auditReport);
    const chapters = data.chapters.filter((item) => chapterNumbers.includes(item.no) && item.content.trim());
    if (!chapters.length) { setToast('报告中没有识别到可复核的章节编号'); return; }
    const chunks = buildAuditChunks({ ...data, chapters }).map((chunk) => `【快速审校报告】\n${auditReport}\n\n【仅复核报告点名章节的原文】\n${chunk}`);
    setAuditRunning(true); setAuditTarget(`《${data.book.title}》疑点原文复核`); updateAuditProgress(0, chunks.length, '读取疑点章节原文');
    try {
      const report = await runAuditPipeline(chunks, pm.requestModel('review'), updateAuditProgress);
      setAuditReport(report); updateAuditProgress(chunks.length, chunks.length, `已复核第 ${chapterNumbers.join('、')} 章`);
    } catch (error) { setToast(error instanceof Error ? error.message : '疑点复核失败'); setAuditProgress((old) => ({ ...old, phase: '复核中断' })); }
    finally { setAuditRunning(false); }
  }
  // 读取上传的 TXT 小说，等作者确认高 Token 消耗后再审校
  async function chooseNovelTxt(file: File | null) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.txt')) { setToast('请选择 TXT 小说文件'); return; }
    const text = await file.text();
    if (!text.trim()) { setToast('TXT 文件没有可读取的正文'); return; }
    setUploadedNovel({ name: file.name, text }); setTxtConfirmed(false);
  }
  // TXT 全文深读：把上传的小说切块后走审校流水线
  async function startTxtDeepAudit() {
    if (auditRunning || !uploadedNovel) return;
    if (!txtConfirmed) { setToast('请先勾选高 Token 消耗确认'); return; }
    const chunks = buildUploadedTextChunks(uploadedNovel.text);
    if (!chunks.length) { setToast('TXT 文件没有可审校内容'); return; }
    setAuditRunning(true); setAuditReport(''); setAuditTarget(`${uploadedNovel.name} 全文深读`); updateAuditProgress(0, chunks.length, '分批读取 TXT 全文');
    try {
      const report = await runAuditPipeline(chunks, pm.requestModel('deep'), updateAuditProgress);
      setAuditReport(report); updateAuditProgress(chunks.length, chunks.length, 'TXT 全文审校完成');
    } catch (error) { setToast(error instanceof Error ? error.message : 'TXT 深度审校失败'); setAuditProgress((old) => ({ ...old, phase: '深读中断' })); }
    finally { setAuditRunning(false); }
  }
  // 提问助手的流式请求、工具循环和历史会话由 useWritingAssistant 管理。
  // 入库并更新：写入召回总结与时间线事件
  function ingest() { setData((old) => { const storedChapter = old.chapters.find((item) => item.id === chapter.id) || chapter; const generatedSummary = summarizeChapterText(storedChapter, old.characters, old.relations, old.knowledge); const summary = storedChapter.summaryLocked && storedChapter.summary ? storedChapter.summary : generatedSummary; const timelineEvent = { time: chapter.time, title: chapter.title, detail: summary, chapter: chapter.no, auto: true }; return { ...old, chapters: old.chapters.map((item) => item.id === chapter.id ? { ...item, status: '已入库', words: item.content.replace(/\s/g, '').length, summary, summaryVersion: 2 } : item), timeline: old.timeline.some((item) => item.chapter === chapter.no) ? old.timeline.map((item) => item.chapter === chapter.no ? timelineEvent : item) : [...old.timeline, timelineEvent] }; }); setPending(false); setToast(chapter.summaryLocked ? '已入库：保留作者锁定的召回总结' : '已入库：已生成白名单召回总结，可在右侧编辑并锁定'); }
  // 新增章节（沿用当前章节的时间与地点锚点）
  function addChapter() { const no = data.chapters.length + 1; const next: Chapter = { id: Date.now(), no, title: `第 ${no} 章`, status: '尚未开始', time: chapter.time, location: chapter.location, content: '', words: 0 }; setData((old) => ({ ...old, chapters: [...old.chapters, next] })); setChapterId(next.id); setVibe(''); setPositive(''); setNegative(''); setShowPrompts(false); setView('editor'); setPending(false); }
  // 删除章节（每本书至少保留一章）
  function deleteChapter(id: number) {
    if (data.chapters.length === 1) { setToast('一本书至少需要保留一个章节'); return; }
    const target = data.chapters.find((item) => item.id === id);
    if (!target || !window.confirm(`确定删除第 ${target.no} 章《${target.title}》吗？删除后无法恢复。`)) return;
    const index = data.chapters.findIndex((item) => item.id === id);
    const remaining = data.chapters.filter((item) => item.id !== id).map((item, i) => ({ ...item, no: i + 1 }));
    if (chapterId === id) setChapterId(remaining[Math.min(index, remaining.length - 1)].id);
    setData((old) => ({ ...old, chapters: remaining, studio: old.studio && {...old.studio,clues:old.studio.clues?.map(c=>({...c,resolved:c.resolved===id?undefined:c.resolved,due:c.due>target.no?c.due-1:c.due}))}, timeline: old.timeline.filter((item) => item.chapter !== target.no).map((item) => ({ ...item, chapter: item.chapter > target.no ? item.chapter - 1 : item.chapter })) }));
    setPending(false); setToast(`已删除《${target.title}》`);
  }

  // 把内存中的当前作品合并回书库列表
  function syncedBooks() { return books.map((item) => item.id === activeBookId ? { ...item, data } : item); }
  // 按作品标识写入封面；只更新目标作品，保留当前正文及其他书籍的改动。
  function setBookCover(id: string, cover: string) {
    if (id === activeBookId) {
      setData((previous) => ({ ...previous, book: { ...previous.book, cover } }));
    } else {
      setBooks((previous) => previous.map((item) => item.id === id ? { ...item, data: { ...item.data, book: { ...item.data.book, cover } } } : item));
    }
    setToast(cover ? '封面已应用，正在保存作品' : '封面已移除');
  }

  // 切换当前作品：先写回当前作品，再载入目标作品并回到写作台
  function switchBook(id: string) {
    if (id === activeBookId) {
      setData((old) => ({ ...old, book: { ...old.book, lastOpenedAt: Date.now() } }));
      setView('editor'); return;
    }
    const current = syncedBooks(); const target = current.find((item) => item.id === id); if (!target) return; assistant.stop(); generationRequest.current?.abort();
    setBooks(current); setActiveBookId(id); setData({ ...target.data, book: { ...target.data.book, lastOpenedAt: Date.now() } }); setChapterId(target.data.chapters[0]?.id || 0); setChapterQuery(''); setVibe(''); setPositive(''); setNegative(''); setShowPrompts(false); setPending(false); setView('editor'); setToast('已切换到《' + target.data.book.title + '》');
  }
  // 新建作品并直接进入写作台
  function createBook() {
    setHomeDialog({ title: '创建新书', description: '为新作品填写名称和类型。', confirmText: '创建并开始写作', fields: [{ key: 'title', label: '书名', value: '', placeholder: '例如：我的第一部小说' }, { key: 'genre', label: '小说类型', value: '未分类', placeholder: '例如：悬疑、玄幻、言情' }], onSubmit: (values) => {
      const title = values.title.trim(); if (!title) { setToast('请填写书名'); return; }
      const next = blankBook(title, values.genre.trim() || '未分类'); next.book.updatedAt = Date.now(); const id = 'book-' + Date.now(); assistant.stop();
      setBooks([...syncedBooks(), { id, data: next }]); setActiveBookId(id); setData(next); setChapterId(next.chapters[0].id); setVibe(''); setPositive(''); setNegative(''); setShowPrompts(false); setView('editor'); setHomeDialog(null); setToast('《' + title + '》已创建');
    } });
  }
  // 删除作品（书库至少保留一本）
  function deleteBook(id: string) {
    if (books.length === 1) { setToast('书库中至少需要保留一本书'); return; }
    const current = syncedBooks(); const target = current.find((item) => item.id === id); if (!target || !window.confirm('确定删除《' + target.data.book.title + '》及其全部内容吗？')) return;
    const remaining = current.filter((item) => item.id !== id); setBooks(remaining);
    if (id === activeBookId) { assistant.stop(); const next = remaining[0]; setActiveBookId(next.id); setData(next.data); setChapterId(next.data.chapters[0]?.id || 0); }
    setToast('书籍已删除');
  }
  function patchBook(id: string, patch: Partial<WorkspaceData['book']>) {
    const apply = (source: WorkspaceData) => ({ ...source, book: { ...source.book, ...patch, updatedAt: Date.now() } });
    if (id === activeBookId) setData(apply);
    else setBooks((old) => old.map((item) => item.id === id ? { ...item, data: apply(item.data) } : item));
  }
  function renameBook(id: string) {
    const item = syncedBooks().find((entry) => entry.id === id);
    if (!item) return;
    setHomeDialog({ title: '重命名作品', description: '在书架上显示新的书名。', confirmText: '保存书名', fields: [{ key: 'title', label: '书名', value: item.data.book.title }],
      onSubmit: ({ title }) => { if (!title.trim()) return; patchBook(id, { title: title.trim().slice(0, 120) }); setHomeDialog(null); } });
  }
  function archiveBook(id: string) {
    const item = syncedBooks().find((entry) => entry.id === id);
    if (!item) return;
    patchBook(id, { archived: !item.data.book.archived });
    setToast(item.data.book.archived ? '已恢复到书架。' : '作品已归档。');
  }
  function openChapter(id: number) {
    setChapterId(id); setView('editor'); setPending(false); setDrawer(null);
  }
  function openReading(screen: 'import' | 'reader' | 'archive', projectId?: string) {
    setReadingRoute({ screen, projectId }); setView(screen);
  }
  function openContinuation(projectId?: string, runId?: string) {
    setGenerationRoute((prior) => projectId || runId ? { projectId, runId } : prior ?? {});
    setView('continuation');
  }
  function planProjectDrafts(instructions: string, count: number) {
    if (!pm.forTask('outline').enabled || !pm.forTask('continue').enabled) { pm.setup(); setToast('请先连接写作模型。'); return; }
    const anchorChapter = Math.max(0, data.chapters.findIndex((item) => item.id === chapter.id));
    const source = data.chapters.slice(0, anchorChapter + 1).map((item) => ({ title: item.title, text: item.content, volume: item.volume }));
    const chosen = buildRecall(recallData, instructions, chapter.no).filter((item) => recallOverrides[item.id] ?? item.recommended).slice(0, MAX_RECALL_ITEMS);
    const context = [data.book.systemPrompt.trim().slice(0, 1800), writingRecallContext(chosen).context.slice(0, 4200)].filter(Boolean).join('\n\n');
    const request = [instructions, positive.trim() && '正向要求：' + positive.trim(), negative.trim() && '反向要求：' + negative.trim()].filter(Boolean).join('\n').slice(0, 3500);
    const handoff: NovelImportRequest = { id: crypto.randomUUID(), bookId: activeBookId, title: data.book.title, chapters: source, instructions: request, count,
      anchorChapter, anchorOffset: chapter.content.length, writingBrief: { chapter: anchorChapter, offset: chapter.content.length, context },
    };
    setGenerationRoute({ handoff }); setView('continuation');
  }
  async function writeFromPet(text: string, count: number) {
    if (!pm.forTask('continue').enabled) { pm.setup(); throw new Error('请先连接写作模型。'); }
    if (count > 1 || /下[一1]章|下一回/.test(text)) { planProjectDrafts(text, count); return; }
    setVibe(text); setView('editor'); await generate(text);
  }
  function stopPetTask() {
    assistant.stop();
    generationRequest.current?.abort();
    readingStop.current?.('paused');
    continuationStop.current?.();
  }
  function adoptNovelDrafts({ project, run, drafts, sourceChapters }: NovelAdoption) {
    const finished = drafts.filter((item) => item.complete && item.text.trim());
    if (!finished.length) { setToast('请先完成一章草稿。'); return; }
    const current = syncedBooks();
    const localId = 'novel-' + run.id;
    const original = current.find((item) => item.id === project.fromBookId);
    const originalRows = original?.data.chapters.filter((item) => item.novelDraft?.runId !== run.id) || [];
    const sameEnding = run.mode === 'own' && run.chapter === sourceChapters.length - 1 && run.offset === sourceChapters[run.chapter]?.text.length
      && originalRows.length === sourceChapters.length && originalRows.every((item, index) => item.title === sourceChapters[index].title && item.content === sourceChapters[index].text);
    const target = current.find((item) => item.id === localId || item.data.chapters.some((chapter) => chapter.novelDraft?.runId === run.id)) || (sameEnding ? original : undefined);
    const source = target?.data ?? blankBook(project.title + (run.mode === 'rewrite' ? ' · 平行结局' : run.mode === 'fanfic' ? ' · 二创' : ' · 续写'), '未分类');
    const existing = target?.data.chapters ?? [];
    const ids = new Set(existing.filter((item) => item.novelDraft?.runId === run.id).map((item) => item.novelDraft?.index));
    const previous = existing.at(-1);
    const firstId = existing.reduce((id, item) => Math.max(id, item.id + 1), Date.now());
    const newChapters: Chapter[] = finished.filter((item) => !ids.has(item.index)).map((item, index) => ({
      id: firstId + index, no: (previous?.no || 0) + index + 1, title: item.title, status: '草稿',
      time: previous?.time || '待设定', location: previous?.location || '待设定', content: item.text, words: item.text.replace(/\s/g, '').length,
      ...(item.memory?.summary ? { summary: item.memory.summary, summaryVersion: 2 } : {}),
      novelDraft: { runId: run.id, index: item.index },
    }));
    const next: WorkspaceData = { ...source, book: { ...source.book, updatedAt: Date.now() }, chapters: [...existing, ...newChapters],
      ...(!target && { writingReference: { id: project.id, chapter: run.chapter, offset: run.offset } }),
    };
    const id = target?.id || localId;
    const record = { id, data: next };
    generationRequest.current?.abort(); assistant.stop();
    setBooks(target ? current.map((item) => item.id === id ? record : item) : [...current, record]);
    setActiveBookId(id); setData(next); openChapter(newChapters[0]?.id ?? existing.find((item) => item.novelDraft?.runId === run.id)?.id ?? next.chapters[0].id);
    setVibe(''); setPositive(''); setNegative(''); setShowPrompts(false);
    setToast(newChapters.length ? '已保存 ' + newChapters.length + ' 章草稿。' : '本轮草稿已在作品中。');
  }
  const readingBooks = novelStatus.projects.filter((project) => !project.fromBookId).map((project) => {
    const job = novelStatus.reading.find((item) => item.projectId === project.id);
    return { ...project, updatedAt: Math.max(project.updatedAt, job?.updatedAt ?? 0), progress: job ? job.status === 'completed' ? 1 : (job.done / Math.max(1, job.total)) : undefined, running: job?.status === 'running' };
  });
  const studioJobs: StudioJob[] = [
    ...novelStatus.reading.map((job): StudioJob => ({ ...job, kind: 'reading', chapter: job.currentChapter,
      live: readingRoute?.projectId === job.projectId && job.status === 'running', open: () => openReading('reader', job.projectId),
      stop: () => readingStop.current?.('paused'), cancel: () => readingStop.current?.('cancelled') })),
    ...novelStatus.drafts.map((job): StudioJob => ({ ...job, kind: 'draft', title: novelStatus.projects.find((entry) => entry.id === job.projectId)?.title || '多章草稿',
      status: job.status || 'planned', done: job.completed, total: job.plan.length, chapter: job.currentChapter,
      live: continuationTask?.id === job.id && continuationTask.status === 'running',
      open: () => openContinuation(job.projectId, job.id), stop: () => continuationStop.current?.('pause'), cancel: () => continuationStop.current?.('cancel') })),
    ...coverTasks.jobs.map((job): StudioJob => ({ ...job, kind: 'cover', live: job.status === 'running', open: () => { setCoverReopen({ bookId: job.bookId, nonce: Date.now() }); setView('books'); } })),
  ];
  const searchEntries: StudioSearchEntry[] = [...readingBooks.map((item) => ({ id: 'source:' + item.id, name: item.title, kind: '作品', description: '本机导入', open: () => openReading('reader', item.id) })),
    ...syncedBooks().flatMap((entry) => [
    { id: entry.id, name: entry.data.book.title, kind: '作品', description: entry.data.book.genre, open: () => switchBook(entry.id) },
    ...entry.data.chapters.map((item) => ({ id: entry.id + '-chapter-' + item.id, name: item.title, kind: '章节', description: entry.data.book.title,
      snippet: item.content, open: () => { switchBook(entry.id); openChapter(item.id); } })),
    ...entry.data.knowledge.map((item, index) => ({ id: entry.id + '-knowledge-' + index, name: item.title, kind: '设定', description: entry.data.book.title,
      snippet: item.tags.join(' ') + '\n' + item.body, open: () => { switchBook(entry.id); setView('knowledge'); } })),
  ])];
  const writerAgentProps = {
    auditRunning, auditProgress, auditReport, auditTarget, onFastAudit: startFastAudit, onReviewSuspects: reviewAuditSuspects,
    assistant, onOpenFull: () => setView('agents' as View),
  };
  const embeddingControls = <>
    <div className="embedding-controls"><label><input aria-label="Embedding 检索" type="checkbox" checked={embeddingEnabled} disabled={generating} onChange={(event) => changeWritingPreferences({ embeddingEnabled: event.target.checked })} />Embedding 检索</label>
      {embedding.busy ? <button onClick={embedding.cancel}>停止检索</button> : <button disabled={!embeddingEnabled || !embeddingConnection.enabled || generating || !vibe.trim()} onClick={() => { void embedding.search().catch((error) => { if (!(error instanceof DOMException && error.name === 'AbortError')) setToast(error instanceof Error ? error.message : '检索失败'); }); }}>检索／更新</button>}
      {!embeddingConnection.enabled && <button onClick={() => pm.settings('Embedding 检索')}>配置模型</button>}
      {embedding.status && <span className="embedding-status" role="status">{embedding.status}</span>}
    </div>
    {embedding.error && <p className="embedding-notice error" role="alert">{embedding.error}。可修正设置重试，或关闭 Embedding 后使用关键词召回。</p>}
    {embeddingEnabled && <p className="embedding-notice">点击检索或生成时，才会发送本书知识设定和当前章之前的原文。首次需建立本地索引；输入变化后请重新检索。</p>}
    <small className="recall-budget">本次资料 {writingContext.chars.toLocaleString()} 字符{writingContext.trimmed ? ' · 长资料已按预算截取' : ''}；相似分不代表事实正确率。</small>
  </>;
  const isLibrary = view === 'home' || view === 'books';
  const studioClass = [
    'studio-shell',
    prefs.navCollapsed && 'nav-collapsed', prefs.leftCollapsed && 'left-collapsed', prefs.rightCollapsed && 'right-collapsed',
    focused && 'focus-mode', prefs.typewriter && 'typewriter',
    drawer === 'chapters' && 'chapters-open', drawer === 'context' && 'context-open',
  ].filter(Boolean).join(' ');
  const savedModels = draftError && !pm.requestModel(storyImages.length ? 'vision' : 'write')
    ? pm.state.profiles.filter((p) => !registry(p.provider).audioOnly && connectionOf(p).enabled && p.model && p.url)
    : [];
  const bookOptions = books.map((item) => <option key={item.id} value={item.id}>{item.data.book.title}</option>);
  return <Providers.Provider value={pm}><main className={studioClass} data-view={view} style={sizeStyle}>
    {drawer && <button className="drawer-scrim" aria-label="关闭侧栏" onClick={() => setDrawer(null)} />}
    {toast && <div className="toast" role="status">{/^请|失败|错误|无法|未|没有|中断/.test(toast) ? '! ' : ''}{toast}</div>}
    <aside className="rail" aria-label="主要导航">
      <button className="brand-mark brand-button" title="魔方AI故事创作平台 · 首页" aria-label="魔方AI故事创作平台 · 首页" onClick={() => setView('home')}>
        <img className="brand-cube" src="/favicon.svg" width={32} height={36} alt="" aria-hidden="true" /><span className="studio-brand-name">魔方故事</span>
      </button>
      <NavIcon label="首页" name="home" active={view === 'home'} onClick={() => setView('home')} />
      <NavIcon label="书库" display="我的书架" name="books" active={view === 'books'} onClick={() => setView('books')} />
      <NavIcon label="写作台" display="创作工作台" name="editor" active={view === 'editor'} onClick={() => setView('editor')} />
      <NavIcon label="知识库" display="作品知识库" name="knowledge" active={view === 'knowledge'} onClick={() => setView('knowledge')} />
      <NavIcon label="长篇续写" name="continuation" active={view === "continuation"} onClick={() => openContinuation()} />
      <NavIcon label="任务中心" name="tasks" active={view === "tasks"} onClick={() => setView("tasks")} />
      <NavIcon label="并行智能体" display="助手与审校" name="agents" active={view === 'agents'} onClick={() => setView('agents')} />
      <div className="rail-more"><span>作品资料</span>
        <NavIcon label="大纲" name="outline" active={view === 'outline'} onClick={() => setView('outline')} />
        <NavIcon label="人物关系" name="relations" active={view === 'relations'} onClick={() => setView('relations')} />
        <NavIcon label="时间线" name="timeline" active={view === 'timeline'} onClick={() => setView('timeline')} />
        <NavIcon label="写作技能" name="skills" active={view === 'skills'} onClick={() => setView('skills')} />
      </div>
      <div className="rail-spacer" />
      <WritingPet gear={data.studio?.wear} mood={view==='editor'?moodOf(chapter.content.slice(-130)):''}
        onCreative={view==='editor'?(tab)=>launch({tab}):undefined} enabled={petEnabled} remember={enablePet} editLauncher={petEditLauncher}
        editor={view==='editor' ? {scope:imageDraftKey,input:manuscriptRef,source:chapter.content,commit:(next)=>editManuscript(next,true,true),undo:()=>traverseHistory('undo'),
          rewrite:(text,instruction,signal)=>editSelection(text,instruction,signal,true)} : undefined} launchTool={view==='editor' ? (tab,button)=>agentLauncher.current?.(tab,button) : undefined} reading={view==='reader'} auditing={writerAgentProps.auditRunning} key={activeBookId} bookId={activeBookId} chapterTitle={view === 'editor' ? chapter.title : undefined} busy={generating || assistant.running || continuationTask?.status === "running"} onAsk={async (question) => {
        if (/^(?:请|帮我|请帮我)?(?:检查|审校|校验).*(?:前十章|前10章|连贯)/.test(question)) { setView('agents'); await startFastAudit(); return '请在审校台查看本次检查结果。'; }
        return assistant.ask(false, question);
      }} onWrite={writeFromPet} onStop={stopPetTask} />
      <NavIcon label="作品设置" display="模型与作品设置" name="settings" active={view === 'settings'} onClick={pm.setup} />
      <button className="rail-button rail-collapse" aria-label={prefs.navCollapsed ? '展开导航' : '折叠导航'} title={prefs.navCollapsed ? '展开导航' : '折叠导航'} onClick={() => setStudioPrefs({ navCollapsed: !prefs.navCollapsed })}>
        <StudioIcon name="left" /><span className="studio-nav-label">折叠导航</span>
      </button>
    </aside>
    <aside className="chapter-pane">
      <div className="studio-pane-title"><span>作品结构</span><button className="studio-icon-button studio-desktop-pane-button" title="折叠章节栏" aria-label="折叠章节栏" onClick={() => setStudioPrefs({ leftCollapsed: true })}><StudioIcon name="left" /></button></div>
      <div className={view === 'editor' ? 'book-row book-switcher' : 'book-switcher'}><div><span className="eyebrow">当前作品</span><strong>{data.book.title}</strong></div>
        {view === 'editor' && <select aria-label="切换书籍" value={activeBookId} onChange={(event) => switchBook(event.target.value)}>{bookOptions}</select>}
      </div>
      <button className="new-chapter" onClick={addChapter}>＋ 新建章节</button>
      <input className="chapter-filter" aria-label="搜索章节" placeholder="搜索章节" value={chapterQuery} onChange={(event) => setChapterQuery(event.target.value)} />
      <div className="pane-label"><span>全部章节</span><span>{data.chapters.length}</span></div>
      <nav className="chapter-list" aria-label="作品章节">
        <span className="chapter-glider" ref={gliderRef} aria-hidden="true" />
        {!matchingChapters.length && <p className="chapter-filter-empty">没有匹配章节。</p>}
        {matchingChapters.map((item, index) => <div key={item.id}>
          {item.volume && item.volume !== matchingChapters[index - 1]?.volume && <div className="chapter-volume">{item.volume}</div>}
          <div className={['chapter-item', chapterId === item.id && 'active', item.status === '已入库' && 'done'].filter(Boolean).join(' ')}
            draggable={!generating && !chapterQuery} data-drop-target={dropChapter === item.id || undefined}
            onDragStart={(event) => { draggingChapter.current = item.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(item.id)); }}
            onDragOver={(event) => { if (!draggingChapter.current) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (dropChapter !== item.id) setDropChapter(item.id); }}
            onDragEnd={() => { draggingChapter.current = null; setDropChapter(undefined); }}
            onDrop={(event) => { event.preventDefault(); const from = draggingChapter.current; draggingChapter.current = null; setDropChapter(undefined); if (from !== null) reorderChapters(from, item.id); }}>
            <button className="chapter-select" onClick={() => openChapter(item.id)}><span className="chapter-no">{String(item.no).padStart(2, '0')}</span><span><b>{item.title}</b><small>{item.words ? item.words.toLocaleString() + ' 字 · ' : ''}{item.status}</small></span></button>
            <button className="delete-chapter" title="删除章节" aria-label={'删除《' + item.title + '》'} onClick={() => deleteChapter(item.id)}>×</button>
          </div>
        </div>)}
      </nav>
      <div className="context-meter"><div className="meter-head"><span>本书字数</span><b>{data.chapters.reduce((a, c) => a + c.words, 0).toLocaleString()}</b></div></div>
      <ResizeDivider side="left" width={prefs.leftWidth} onChange={(leftWidth) => setStudioPrefs({ leftWidth })} />
    </aside>
    <section className="workspace">
      <header className="topbar studio-header">
        <div className="workspace-heading studio-crumbs" key={view}><span className="crumb-parent">创作空间</span><span className="crumb-separator">/</span><span className="page-title" title={viewMeta[view][1]}>{viewMeta[view][0]}</span>
          {view !== 'editor' && <div className="book-row studio-current-book"><strong>{data.book.title}</strong><select aria-label="切换书籍" value={activeBookId} onChange={(event) => switchBook(event.target.value)}>{bookOptions}</select></div>}
        </div>
        <div className="top-actions studio-top-controls">
          <StudioSearch entries={searchEntries} />
          {view !== "settings" && <TextModelSelect task={view==='editor'&&storyImages.length?'vision':'write'} />}
          <button className="studio-icon-button" title={prefs.theme === 'light' ? '切换深色主题' : '切换浅色主题'} aria-label={prefs.theme === 'light' ? '切换深色主题' : '切换浅色主题'} onClick={() => setStudioPrefs({ theme: prefs.theme === 'light' ? 'dark' : 'light' })}><StudioIcon name={prefs.theme === 'light' ? 'moon' : 'sun'} /></button>
          <button className="drawer-toggle chapters" onClick={() => setDrawer(drawer === 'chapters' ? null : 'chapters')}>章节</button>
          {view === 'editor' && <>
            <button className="drawer-toggle context" onClick={() => setDrawer(drawer === 'context' ? null : 'context')}>上下文</button>
            {prefs.leftCollapsed && <button className="studio-icon-button studio-desktop-pane-button" title="显示章节栏" aria-label="显示章节栏" onClick={() => setStudioPrefs({ leftCollapsed: false })}><StudioIcon name="left" /></button>}
            <button className="studio-icon-button studio-desktop-pane-button" title={prefs.rightCollapsed ? '展开上下文栏' : '折叠上下文栏'} aria-label={prefs.rightCollapsed ? '展开上下文栏' : '折叠上下文栏'} onClick={() => setStudioPrefs({ rightCollapsed: !prefs.rightCollapsed })}><StudioIcon name="right" /></button>
          </>}
          <span className="saved">● {saved}</span>
          {view === 'editor' && <button className="primary" onClick={ingest}>入库并更新</button>}
        </div>
      </header>
      {view === 'editor' ? <>
        <CompanionTips key={'tip:'+imageDraftKey} data={data} chapter={chapter} open={tab=>launch({tab})} applyIdea={inspire} enabled={petEnabled} busy={generating||!!creative}/>
        {creative && <CreativePanel key={'studio:'+imageDraftKey} launch={creative} close={()=>launch(undefined)} data={data} chapter={chapter} id={activeBookId}
          family={syncedBooks().filter(b=>(b.data.studio?.family||b.id)===group)}
          patch={patch=>setData(old=>({...old,studio:{...old.studio,...patch}}))} applyIdea={inspire} fork={fork} activate={activateBranch}
          onJump={id=>{launch(undefined);setChapterId(id);setPending(false)}} remaining={focusClock.remaining}
          onFocus={(minutes,sound)=>{focusClock.start(minutes,sound);launch(undefined)}}/>}
        <ManuscriptTools creative={<button className="tiny-button muse-launch" disabled={generating} onClick={()=>launch({tab:focusClock.remaining?'专注钟':'剧情骰子'})}>{focusClock.remaining?'◷ '+clock(focusClock.remaining):'✦ 创作工具'}</button>} onPetEdit={petEnabled ? () => petEditLauncher.current?.() : undefined} key={imageDraftKey} text={chapter.content} count={chapter.words} input={manuscriptRef} busy={generating} focus={focused} typewriter={prefs.typewriter}
          onEdit={(value,ai)=>editManuscript(value,true,ai)} undo={history.canUndo} redo={history.canRedo} onUndo={() => traverseHistory('undo')} onRedo={() => traverseHistory('redo')}
          onFocus={() => focusClock.remaining ? focusClock.start(0,'静音') : setStudioPrefs({ focus: !prefs.focus })} onTypewriter={() => setStudioPrefs({ typewriter: !prefs.typewriter })} onVolume={setChapterVolume} onAskModel={editSelection} />
        <div className="editor-wrap">
          <article className="manuscript" key={imageDraftKey}>
            <div className="chapter-kicker">{chapter.volume ? chapter.volume + ' · ' : ''}第 {chapter.no} 章 · {chapter.time} · {chapter.location}</div>
            <input className="title-input" aria-label="章节标题" value={chapter.title} onChange={(event) => updateChapter({ title: event.target.value })} />
            <div className="manuscript-body">
              <textarea ref={manuscriptRef} className="manuscript-input" onContextMenu={e=>{
                const el=e.currentTarget;
                const quote=el.value.slice(el.selectionStart,el.selectionEnd);
                if(!generating && quote.trim() && !e.shiftKey){e.preventDefault();launch({tab:'伏笔',quote})}
              }} aria-label="小说正文" value={chapter.content} placeholder="从这里开始写作……"
                onScroll={(event) => { if (mirrorRef.current) mirrorRef.current.scrollTop = event.currentTarget.scrollTop; }}
                onChange={(event) => { editManuscript(event.target.value); if (prefs.typewriter) centerWritingCaret(event.currentTarget); }}
                onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && ['z','y'].includes(event.key.toLowerCase())) {
                  event.preventDefault(); traverseHistory(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo');
                } }} />
              {generating && <div className="stream-mirror" ref={mirrorRef} aria-hidden="true">{chapter.content}<span className="stream-cursor" /></div>}
            </div>
          </article>
        </div>
        {pending && <div className="review-strip"><div><b>AI 草稿已生成</b><span>由 {provider} 生成 · 已写入编辑区，可继续修改</span></div><button className="secondary" onClick={() => setPending(false)}>继续修改</button><button className="primary" onClick={ingest}>直接入库</button></div>}
        <section className={generating ? 'vibe-dock is-generating' : 'vibe-dock'}>
          <div className="dock-head"><div><strong>创作指令</strong><small>{generating ? '模型正在写入正文' : '已选择 ' + retrieved.length + ' 条上下文'}</small></div>
            <label className="ai-toggle"><input type="checkbox" checked={ai} onChange={(event) => setAi(event.target.checked)} /><span /> AI 助写</label></div>
          <WritingSkillInput key={activeBookId} skills={data.skills} selectedIds={selectedSkillIds} onSelectionChange={(ids) => changeWritingPreferences({ selectedSkillIds: ids })} value={vibe} onChange={setVibe} disabled={generating} placeholder="说说接下来想写什么，输入 / 选择写作技能。" />
          <StoryImageInput images={storyImages} busy={generating} loading={readingImages} error={imageErrors[imageDraftKey] || ''} onSelect={addStoryImages} onRemove={removeStoryImage} />
          {draftError && <div className="story-image-error draft-error" role="alert">
            <div>生成草稿失败 · {draftError}
              {/模型连接|密钥|API Key|API 地址|模型 ID/.test(draftError) && <div className="draft-recovery">
                {savedModels.length === 1 && <button type="button" onClick={() => {
                  const p = savedModels[0];
                  pm.choose({ id: p.id, model: p.model }, 'current');
                  setDraftError('');
                }}>启用 {savedModels[0].name} · {savedModels[0].model}</button>}
                <button type="button" onClick={pm.setup}>管理供应商</button>
              </div>}
            </div>
            <button type="button" aria-label="关闭生成错误" onClick={() => setDraftError('')}>×</button>
          </div>}
          {showPrompts && <div className="prompt-grid"><label>正向提示<input value={positive} onChange={(event) => setPositive(event.target.value)} /></label><label>反向提示<input value={negative} onChange={(event) => setNegative(event.target.value)} /></label></div>}
          <div className="chips">
            <button onClick={() => setShowPrompts(!showPrompts)}>{showPrompts ? '收起提示词' : '＋ 正反提示词'}</button>
            <span title={retrieved.map((item) => item.title + '（' + item.reason + '）').join('、')}>召回：{retrieved.slice(0, 4).map((item) => item.title).join('、') || '尚未选择'}{retrieved.length > 4 ? ' 等 ' + retrieved.length + ' 条' : ''}</span>
            {generating && <button type="button" onClick={() => generationRequest.current?.abort()}>停止生成</button>}
            <button className="generate" disabled={generating || readingImages || embedding.busy} onClick={() => void generate()}>{generating ? '正在生成…' : ai ? '生成草稿' : '关闭 AI，手动写作'}</button>
          </div>
        </section>
      </> : view === 'agents' ?
        <AgentWorkspace writingRunning={generating} onOpenWriter={() => setView('editor')} auditRunning={auditRunning} auditProgress={auditProgress} auditReport={auditReport} auditTarget={auditTarget} onFastAudit={startFastAudit} onReviewSuspects={reviewAuditSuspects} uploadedNovel={uploadedNovel} txtConfirmed={txtConfirmed} onTxtConfirmed={setTxtConfirmed} onChooseTxt={chooseNovelTxt} onTxtAudit={startTxtDeepAudit} assistant={assistant} />
      : view === "tasks" ? <StudioTasks jobs={studioJobs} />
      : view === "continuation" || view === "import" || view === "reader" || view === "archive" ? null
      : isLibrary ? <BooksHome home={view === 'home'} books={syncedBooks()} activeBookId={activeBookId} onOpen={switchBook} onCreate={createBook} onDelete={deleteBook} onRename={renameBook} onArchive={archiveBook} readingBooks={readingBooks} onRead={(id) => openReading("reader", id)} onImport={() => openReading("import")} onContinue={() => openContinuation()} coverReopen={coverReopen} onCoverReopenHandled={clearCoverReopen} onCoverTask={coverTasks.report} connection={imageConnection} onCover={setBookCover} onSettings={() => pm.settings('图片生成')} />
      : <Panel key={activeBookId} view={view} data={data} setData={setData} setToast={setToast} bookId={activeBookId} />}
      {readingRoute && <div className="studio-feature-slot" hidden={view !== "import" && view !== "reader" && view !== "archive"}>
        <NovelReading key={readingRoute.screen + ':' + (readingRoute.projectId || '')} connection={pm.forTask('deep')} screen={readingRoute.screen} initialProjectId={readingRoute.projectId}
          onNavigate={openReading} onContinue={openContinuation} onOpenSettings={() => setView('settings')} registerStop={registerReadingStop} />
      </div>}
      {generationRoute && <div className="studio-feature-slot" hidden={view !== "continuation"}>
        <NovelContinuation key={generationRoute.handoff?.id || [generationRoute.projectId, generationRoute.runId].join(':')}
          projectId={generationRoute.projectId} runId={generationRoute.runId} bookHandoff={generationRoute.handoff} onSettings={(embedding) => embedding ? pm.settings('Embedding 检索') : pm.setup()} onOpenReader={(id) => openReading(id ? 'reader' : 'import', id)}
          onAdopt={adoptNovelDrafts} onTask={setContinuationTask} registerStop={registerContinuationStop} embeddingConnection={embeddingConnection} />
      </div>}
    </section>
    {view === 'editor' && <Inspector chapter={chapter} embeddingControls={embeddingControls} candidates={recallCandidates} selectedIds={new Set(retrieved.map((item) => item.id))} onToggleRecall={toggleRecall} data={data} setData={setData} setToast={setToast} summaryOptimizing={summaryOptimizing} onOptimizeSummary={optimizeChapterSummary}
      assistant={assistant} auditReport={auditReport} auditRunning={auditRunning} onAudit={startFastAudit} width={prefs.rightWidth} onResize={(rightWidth) => setStudioPrefs({ rightWidth })} />}
    {view === 'editor' && <WriterAgentFloat docked={petEnabled} launcher={agentLauncher} {...writerAgentProps} />}
    {homeDialog && <EditDialog config={homeDialog} onClose={() => setHomeDialog(null)} />}
  </main></Providers.Provider>;
}


// 写作台右下角的浮动面板：审校报告与提问助手两个标签页
type AgentLauncher = (tab: 'audit' | 'assistant', button: HTMLButtonElement) => void;
function WriterAgentFloat({ docked, launcher, auditRunning, auditProgress, auditReport, auditTarget, onFastAudit, onReviewSuspects, assistant, onOpenFull }: {
  docked:boolean; launcher:React.RefObject<AgentLauncher|null>;
  auditRunning: boolean; auditProgress: { done: number; total: number; phase: string }; auditReport: string; auditTarget: string; onFastAudit: () => void; onReviewSuspects: () => void;
  assistant: AssistantController; onOpenFull: () => void;
}) {
  const [anchor, setAnchor] = useState<{ right: number; bottom: number }>();
  const [leaving, setLeaving] = useState(false);
  const [tab, setTab] = useState<'audit' | 'assistant'>('audit');
  const auditLauncher = useRef<HTMLButtonElement>(null);
  const assistantLauncher = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const lastLauncher = useRef<'audit' | 'assistant'>(null);
  useEffect(() => {
    if (anchor) {
      closeButton.current?.focus({ preventScroll: true });
      return;
    }
    if (!lastLauncher.current) return;
    const launcher = lastLauncher.current === 'audit' ? auditLauncher : assistantLauncher;
    launcher.current?.focus({ preventScroll: true });
    lastLauncher.current = null;
  }, [anchor]);
  function launch(next: 'audit' | 'assistant', button: HTMLButtonElement) {
    const rect = button.getBoundingClientRect();
    lastLauncher.current = next;
    setTab(next);
    setAnchor({
      right: window.innerWidth - rect.left - rect.width / 2,
      bottom: window.innerHeight - rect.top - rect.height / 2,
    });
  }
  function finishCollapse() {
    setLeaving(false);
    setAnchor(undefined);
  }
  function collapse() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) finishCollapse();
    else setLeaving(true);
  }
  useImperativeHandle(launcher, () => launch);
  if (!anchor && docked) return null;
  if (!anchor) return <div className="writer-agent-launchers" aria-label="写作助手工具">
    <button ref={auditLauncher} title="展开连贯性审校" onClick={(event) => launch('audit', event.currentTarget)}><StudioIcon name="review" /><span>审校</span></button>
    <button ref={assistantLauncher} title="展开作者助手" onClick={(event) => launch('assistant', event.currentTarget)}><StudioIcon name="chat" /><span>助手</span></button>
  </div>;
  const origin = { '--launcher-right': `${anchor.right}px`, '--launcher-bottom': `${anchor.bottom}px` } as CSSProperties;
  return <aside className={`writer-agent-float${leaving ? ' leaving' : ''}`} aria-label="写作悬浮助手" style={origin} inert={leaving} onAnimationEnd={(event) => { if (leaving && event.currentTarget === event.target) finishCollapse(); }}>
    <header><div><span>WRITING COPILOT</span><b>{tab === 'audit' ? '连贯性审校' : '作者助手'}</b></div><button ref={closeButton} className="float-close" title="收起悬浮助手" onClick={collapse}>×</button></header>
    <nav><button className={tab === 'audit' ? 'active' : ''} onClick={() => setTab('audit')}>审校建议</button><button className={tab === 'assistant' ? 'active' : ''} onClick={() => setTab('assistant')}>提问助手</button></nav>
    {tab === 'audit' ? <div className="float-audit">
      <div className="float-action-row"><div><b>当前章节前十章</b><small>{auditRunning ? auditProgress.phase : auditTarget || '检查跨章时间、人物与因果'}</small></div><button className="primary" disabled={auditRunning} onClick={onFastAudit}>{auditRunning ? '校验中…' : '开始校验'}</button></div>
      {(auditRunning || auditProgress.total > 0) && <div className="float-progress"><i><em style={{ width: `${auditProgress.total ? Math.min(100, auditProgress.done / auditProgress.total * 100) : 8}%` }} /></i><span>{auditProgress.phase}</span></div>}
      <div className="float-report">{auditReport ? <pre>{auditReport}</pre> : <div><b>还没有审校建议</b><span>点击“开始校验”，报告会在这里边生成边显示。</span></div>}</div>
      <button className="float-review" disabled={auditRunning || !auditReport} onClick={onReviewSuspects}>复核报告点名的疑点原文</button>
    </div> : <AssistantPanel key={assistant.bookId} assistant={assistant} compact />}
    <footer><button onClick={onOpenFull}>打开完整智能体工作台 →</button></footer>
  </aside>;
}

// 并行智能体页面：写作、审校、助手三张卡片与审校／问答控制台
function AgentWorkspace({ writingRunning, onOpenWriter, auditRunning, auditProgress, auditReport, auditTarget, onFastAudit, onReviewSuspects, uploadedNovel, txtConfirmed, onTxtConfirmed, onChooseTxt, onTxtAudit, assistant }: {
  writingRunning: boolean; onOpenWriter: () => void; auditRunning: boolean; auditProgress: { done: number; total: number; phase: string }; auditReport: string; auditTarget: string; onFastAudit: () => void; onReviewSuspects: () => void; uploadedNovel: { name: string; text: string } | null; txtConfirmed: boolean; onTxtConfirmed: (value: boolean) => void; onChooseTxt: (file: File | null) => void; onTxtAudit: () => void; assistant: AssistantController;
}) {
  const txtChunks = uploadedNovel ? buildUploadedTextChunks(uploadedNovel.text).length : 0;
  return <div className="content-page agents-page">
    <section className="agent-status-grid">
      <article><i>01</i><div><span>WRITER</span><h2>写作智能体</h2><p>流式续写当前章节，可与审校和助手同时工作。</p></div><b className={writingRunning ? 'running' : ''}>{writingRunning ? '写作中' : '待命'}</b><button className="secondary" onClick={onOpenWriter}>打开写作台</button></article>
      <article><i>02</i><div><span>CONTINUITY</span><h2>连贯性审校</h2><p>校验当前章节之前最近十章的完整正文，检查跨章逻辑。</p></div><b className={auditRunning ? 'running' : ''}>{auditRunning ? auditProgress.phase : auditReport ? '已有报告' : '待命'}</b></article>
      <article><i>03</i><div><span>RESEARCH</span><h2>作者助手</h2><p>流式问答，按需调用工具查阅本书。</p></div><b className={assistant.running ? 'running' : ''}>{assistant.running ? '回答中' : '待命'}</b></article>
    </section>
    <div className="agent-work-grid">
      <section className="audit-console">
        <header><div><span>CONTINUITY REVIEW</span><h2>连贯性审校台</h2></div><button className="primary" disabled={auditRunning} onClick={onFastAudit}>{auditRunning ? '校验进行中…' : '校验前十章全文'}</button></header>
        <div className="audit-mode"><div><b>前十章全文校验</b><p>以当前章节为基准，发送它之前最近十章的完整正文，不发送当前章节；只进行一次模型请求。</p></div><button className="secondary" disabled={auditRunning || !auditReport} onClick={onReviewSuspects}>复核报告中的疑点原文</button></div>
        {(auditRunning || auditProgress.total > 0) && <div className="agent-progress"><div><span>{auditProgress.phase}</span><b>{auditProgress.done}/{auditProgress.total}</b></div><i><em style={{ width: `${auditProgress.total ? Math.min(100, auditProgress.done / auditProgress.total * 100) : 0}%` }} /></i></div>}
        <div className="audit-report"><div><b>{auditTarget || '审校报告'}</b><small>{auditReport ? '模型生成的审校意见需要作者最终判断' : '完成前十章全文校验后，报告会显示在这里'}</small></div>{auditReport ? <pre>{auditReport}</pre> : <div className="agent-empty">尚无审校报告</div>}</div>
        <div className="txt-audit"><header><div><span>HIGH TOKEN MODE</span><h3>上传 TXT 全书深读</h3></div><label className="file-button">选择 TXT<input type="file" accept=".txt,text/plain" onChange={(event) => onChooseTxt(event.target.files?.[0] || null)} /></label></header>{uploadedNovel ? <><p><b>{uploadedNovel.name}</b> · {uploadedNovel.text.length.toLocaleString()} 字符 · 预计 {txtChunks} 个正文批次，另有报告合并请求</p><label className="cost-confirm"><input type="checkbox" checked={txtConfirmed} onChange={(event) => onTxtConfirmed(event.target.checked)} />我了解全文会分批发送到自己配置的模型 API，并产生较高 Token 消耗</label><button className="danger-action" disabled={auditRunning || !txtConfirmed} onClick={onTxtAudit}>{auditRunning ? '审校任务运行中' : '开始 TXT 全文深读'}</button></> : <p>TXT 只在浏览器中读取；未点击开始深读前不会发送文件内容。</p>}</div>
      </section>
      <section className="assistant-console">
        <header><div><span>AUTHOR ASSISTANT</span><h2>作者研究助手</h2></div></header>
        <AssistantPanel key={assistant.bookId} assistant={assistant} />
      </section>
    </div>
  </div>;
}

// 左侧导航按钮：图标加悬停中文提示，active 表示当前页面
function NavIcon({ label, display, name, active, onClick }: { label: string; display?: string; name: RailIconName; active: boolean; onClick: () => void }) { return <button aria-label={label} data-label={display || label} className={active ? "rail-button active" : "rail-button"} onClick={onClick}><RailIcon name={name} /><span className="studio-nav-label">{display || label}</span></button>; }
const INSPECTOR_TABS = [
  { id: 'context', label: '上下文' },
  { id: 'characters', label: '人物' },
  { id: 'knowledge', label: '设定' },
] as const;

// 右侧检查器：本章时间锚点、召回总结、召回候选、人物档案与全部设定
function Inspector({ chapter, embeddingControls, candidates, selectedIds, onToggleRecall, data, setData, setToast, summaryOptimizing, onOptimizeSummary, assistant, auditReport, auditRunning, onAudit, width, onResize }: {
  chapter: Chapter; embeddingControls: React.ReactNode; candidates: RecallItem[]; selectedIds: Set<string>; onToggleRecall: (item: RecallItem) => void;
  data: WorkspaceData; setData: React.Dispatch<React.SetStateAction<WorkspaceData>>; setToast: (s: string) => void; summaryOptimizing: boolean; onOptimizeSummary: () => void;
  assistant: AssistantController; auditReport: string; auditRunning: boolean; onAudit: () => void; width: number; onResize: (width: number) => void;
}) {
  const [selection, setSelection] = useState({ index: 0, direction: 0 });
  const [panel, setPanel] = useState('');
  const tab = INSPECTOR_TABS[selection.index].id;
  const [dialog, setDialog] = useState<DialogConfig | null>(null);
  const primaryRelation = data.relations[0];
  const timeDisplay = splitChapterTime(chapter.time);
  function editTime() {
    setDialog({ title: '编辑章节时间锚点', description: '修改后，本章入库事件将使用新的时间和地点。', confirmText: '保存修改', fields: [{ key: 'time', label: '章节时间', value: chapter.time, placeholder: 'YYYY-MM-DD HH:mm' }, { key: 'location', label: '章节地点', value: chapter.location }], onSubmit: (values) => {
      if (!values.time.trim()) { setToast('请填写章节时间'); return; }
      setData((old) => ({ ...old, chapters: old.chapters.map((item) => item.id === chapter.id ? { ...item, time: values.time.trim(), location: values.location.trim() } : item) }));
      setDialog(null); setToast('时间锚点已更新');
    } });
  }
  const visibleSummary = chapter.content.trim() ? ((chapter.summaryVersion || 0) >= 2 && chapter.summary ? chapter.summary : summarizeChapterText(chapter, data.characters, data.relations, data.knowledge)) : '正文尚未生成，入库后会建立召回总结。';
  function editSummary() {
    setDialog({ title: `编辑第 ${chapter.no} 章召回总结`, description: '作者修改后的版本会直接用于后续章节召回，并自动锁定以防入库覆盖。', confirmText: '保存并锁定', fields: [{ key: 'summary', label: '章节召回总结', value: visibleSummary, multiline: true }], onSubmit: (values) => {
      if (!values.summary.trim()) { setToast('召回总结不能为空'); return; }
      setData((old) => ({ ...old, chapters: old.chapters.map((item) => item.id === chapter.id ? { ...item, summary: values.summary.trim().slice(0, 1600), summaryVersion: 2, summaryLocked: true } : item) }));
      setDialog(null); setToast('召回总结已保存并锁定');
    } });
  }
  function rebuildSummary() {
    const summary = summarizeChapterText(chapter, data.characters, data.relations, data.knowledge);
    setData((old) => ({ ...old, chapters: old.chapters.map((item) => item.id === chapter.id ? { ...item, summary, summaryVersion: 2, summaryLocked: false } : item) }));
    setToast('已按当前人物档案和关系重新生成总结');
  }
  function selectTab(index: number) {
    setPanel('');
    setSelection((old) => index === old.index ? old : { index, direction: Math.sign(index - old.index) });
  }
  return <aside className="inspector">
    <ResizeDivider side="right" width={width} onChange={onResize} />
    <div className="inspector-tabs" style={{ '--tab-index': selection.index } as CSSProperties}>
      {INSPECTOR_TABS.map((item, index) => <button key={item.id} className={!panel && tab === item.id ? 'active' : ''} aria-pressed={!panel && tab === item.id} onClick={() => selectTab(index)}>{item.label}</button>)}
      {!panel && <span className="inspector-tab-indicator" aria-hidden="true" />}
    </div>
    <div className="studio-inspector-menu"><label><select aria-label="创作辅助面板" value={panel} onChange={(event) => setPanel(event.target.value)}>
      <option value="">创作辅助</option><option value="assistant">AI 对话</option><option value="outline">本章大纲</option><option value="related">相关剧情</option><option value="hooks">伏笔提醒</option><option value="audit">一致性检查</option>
    </select></label></div>
    {panel === 'assistant' && <div className="studio-inspector-assistant"><AssistantPanel key={assistant.bookId} assistant={assistant} compact /></div>}
    {panel === 'outline' && <section className="inspector-section"><h3>本章大纲</h3>{data.outline.length ? data.outline.map((item, index) => <div className="studio-inspector-entry" key={index}><b>{item.title}</b><p>{item.summary}</p></div>) : <p>尚未填写作品大纲。</p>}</section>}
    {panel === 'related' && <section className="inspector-section"><h3>相关剧情</h3>{candidates.length ? candidates.map((item) => <div className="studio-inspector-entry" key={item.id}><b>{item.title}</b><p>{item.body}</p><button className="secondary" onClick={() => onToggleRecall(item)}>{selectedIds.has(item.id) ? '移除参考' : '加入参考'}</button></div>) : <p>请先在创作指令里填写本章打算写的情节。</p>}</section>}
    {panel === 'hooks' && <section className="inspector-section"><h3>伏笔提醒</h3>{data.knowledge.filter((item) => (item.type + item.tags.join(' ') + item.title).includes('伏笔')).map((item, index) => <div className="studio-inspector-entry" key={index}><b>{item.title}</b><p>{item.body}</p></div>)}{!data.knowledge.some((item) => (item.type + item.tags.join(' ') + item.title).includes('伏笔')) && <p>本书还没有标记为伏笔的设定。</p>}</section>}
    {panel === 'audit' && <section className="inspector-section"><h3>一致性检查</h3><button className="primary" disabled={auditRunning} onClick={onAudit}>{auditRunning ? '正在检查…' : '检查前十章'}</button>{auditReport ? <pre className="studio-section-result">{auditReport}</pre> : <p>检查人物、时间与设定是否与前文冲突。</p>}</section>}
    <div hidden={Boolean(panel)} className="inspector-content" key={tab} style={{ '--tab-offset': `${selection.direction * 10}px` } as CSSProperties}>
      {tab === 'context' && <>
        <section className="inspector-section"><div className="section-title"><span>本章时间锚点</span><button onClick={editTime}>编辑</button></div><div className="time-card"><b>{timeDisplay.date}</b><span>{timeDisplay.detail ? `${timeDisplay.detail} · ` : ''}{chapter.location}</span><small>所有事件将以此时间点入库</small></div></section>
        <section className="inspector-section chapter-summary"><div className="section-title"><span>本章召回总结 · {chapter.summaryLocked ? '已锁定' : '可更新'}</span><button onClick={editSummary}>编辑</button></div><pre>{visibleSummary}</pre><div className="summary-actions"><button className="summary-ai" disabled={summaryOptimizing || !chapter.content.trim()} onClick={onOptimizeSummary}>{summaryOptimizing ? 'AI 正在精炼…' : 'AI 优化总结'}</button><button onClick={rebuildSummary}>按档案重建</button><button onClick={() => { setData((old) => ({ ...old, chapters: old.chapters.map((item) => item.id === chapter.id ? { ...item, summaryLocked: !item.summaryLocked, summary: item.summary || visibleSummary, summaryVersion: 2 } : item) })); setToast(chapter.summaryLocked ? '总结已解锁，下次入库可以更新' : '总结已锁定，入库不会覆盖'); }}>{chapter.summaryLocked ? '解除锁定' : '锁定当前版本'}</button></div></section>
        <section className="inspector-section"><div className="section-title"><span>召回候选 · 已选 {selectedIds.size}</span><button onClick={() => setToast('可按匹配度手动加入或移除')}>使用说明</button></div>{embeddingControls}<div className="recall-options">{candidates.map((item) => { const selected = selectedIds.has(item.id); return <article className={`recall-option ${selected ? 'selected' : ''}`} key={item.id}><header><span>{item.type} · {item.reason}</span><strong>{item.score}%</strong></header><b>{item.title}</b><p>{item.body}</p><button onClick={() => onToggleRecall(item)}>{selected ? '移除本次召回' : '＋ 加入本次召回'}</button></article>; })}</div></section>
        <section className="inspector-section relation"><div className="section-title"><span>当前人物关系</span><button onClick={() => setToast(primaryRelation ? '已读取作者维护的人物关系' : '新书尚未建立人物关系')}>刷新</button></div>{primaryRelation ? <><div><span className="avatar">{primaryRelation.from.slice(0, 1)}</span><i>关系 {primaryRelation.score}</i><span className="avatar coral">{primaryRelation.to.slice(0, 1)}</span></div><p>{primaryRelation.from} · {primaryRelation.label} · {primaryRelation.to}</p></> : <div className="empty-recall">尚未建立人物关系。请前往人物关系页面手动添加人物和关系。</div>}</section>
      </>}
      {tab === 'characters' && <section className="inspector-section inspector-list"><div className="section-title"><span>人物档案</span><button onClick={() => setToast('人物状态由作者手动维护，入库不会自动改写')}>状态来源</button></div>{data.characters.map((item, index) => <button className="inspector-person" key={item.name} onClick={() => setDialog({ title: `修改 ${item.name} 的状态`, description: '该状态由作者维护，并会参与后续章节召回。', confirmText: '保存状态', fields: [{ key: 'state', label: '人物状态', value: item.state, multiline: true }, { key: 'location', label: '当前位置', value: item.location }], onSubmit: (values) => { setData((old) => ({ ...old, characters: old.characters.map((c, i) => i === index ? { ...c, state: values.state.trim(), location: values.location.trim() } : c) })); setDialog(null); setToast('人物状态已更新'); } })}><span className="avatar">{item.name[0]}</span><span><b>{item.name} · {item.role}</b><small>{item.state}</small><em>{item.location}</em></span></button>)}</section>}
      {tab === 'knowledge' && <section className="inspector-section"><div className="section-title"><span>全部设定</span><button onClick={() => setToast(`共 ${data.knowledge.length} 条设定`)}>{data.knowledge.length} 条</button></div>{data.knowledge.map((item, index) => <div className="setting-item" key={item.title + index}><button className="setting-row" onClick={() => window.alert(`${item.title}\n\n${item.body}`)}><span>{item.type}</span><b>{item.title}</b><small>{item.tags.join(' · ')}</small></button><button className="setting-delete" title="删除设定" aria-label={`删除${item.title}`} onClick={() => { if (window.confirm(`确定删除设定“${item.title}”吗？`)) { setData((old) => ({ ...old, knowledge: old.knowledge.filter((_, i) => i !== index) })); setToast('设定已删除'); } }}>×</button></div>)}</section>}
    </div>
    {dialog && <EditDialog config={dialog} onClose={() => setDialog(null)} />}
  </aside>;
}

// 人物未指定颜色时的默认头像色
const defaultCharacterColor = '#4b6671';
// 以某个人物为中心的关系网络视图
function RelationGraph({ characters, relations, selectedName, onSelect }: { characters: WorkspaceData['characters']; relations: WorkspaceData['relations']; selectedName: string | null; onSelect: (name: string) => void }) {
  const selected = characters.find((item) => item.name === selectedName);
  if (!selected) return <section className="relation-graph"><div className="empty-state">选择人物后查看关系网络</div></section>;
  const connected = relations.filter((item) => item.from === selected.name || item.to === selected.name).map((relation) => { const otherName = relation.from === selected.name ? relation.to : relation.from; return { relation, character: characters.find((item) => item.name === otherName) }; }).filter((item): item is { relation: WorkspaceData['relations'][number]; character: WorkspaceData['characters'][number] } => Boolean(item.character)).slice(0, 12);
  return <section className="relation-graph"><header><div><span>RELATIONSHIP NETWORK</span><h2>{selected.name}的人际关系</h2></div><small>以当前人物为中心 · 点击关系人物可切换</small></header><div className="relation-network">
    <div className={`network-focus ${selected.marker === 'retired' ? 'retired' : ''}`} style={{ borderColor: selected.color || defaultCharacterColor }}><i style={{ background: selected.color || defaultCharacterColor }}>{selected.name[0]}</i><div><b>{selected.name}</b><small>{selected.role}</small><p>{selected.state}</p></div></div>
    {connected.length > 0 ? <div className="network-branches">{connected.map(({ relation, character }) => <article className="network-branch" key={`${relation.from}-${relation.to}`}><div className="network-link"><span>{relation.label}</span><i style={{ width: `${Math.max(12, relation.score)}%` }} /><small>关系强度 {relation.score}</small></div><button className={character.marker === 'retired' ? 'retired' : ''} onClick={() => onSelect(character.name)}><span style={{ background: character.color || defaultCharacterColor }}>{character.name[0]}</span><div><b>{character.name}</b><small>{character.role}</small><p>{character.state}</p></div><em>查看 →</em></button></article>)}</div> : <div className="network-empty">尚未建立与 {selected.name} 直接相关的关系</div>}
  </div><footer className="graph-profile"><span style={{ background: selected.color || defaultCharacterColor }}>{selected.name[0]}</span><div><b>{selected.name} · {selected.role}</b><p>{selected.state}</p><small>当前位置：{selected.location} · 标记：{selected.marker === 'retired' ? '不再登场' : '仍在故事中'}</small></div></footer></section>;
}
// 设定正文超过 120 字时折叠，可展开查看全文
function ExpandableKnowledgeBody({ body }: { body: string }) {
  const [expanded, setExpanded] = useState(false);
  const canExpand = body.trim().length > 120;

  return <div className={`knowledge-body${canExpand ? ' collapsible' : ''}${expanded ? ' expanded' : ''}`}>
    <div className="knowledge-copy"><p>{body || '尚未填写详细内容。'}</p></div>
    {canExpand && <button
      type="button"
      className="knowledge-expand"
      aria-expanded={expanded}
      onClick={() => setExpanded((value) => !value)}
    >
      <span>{expanded ? '收起' : '展开全部'}</span>
      <i aria-hidden="true">⌄</i>
    </button>}
  </div>;
}

// 写作台以外各页面的容器：大纲、知识库、技能、时间线、人物关系与作品设置
function Panel({ view, data, setData, setToast, bookId }: { view: Exclude<View, 'editor'>; data: WorkspaceData; setData: React.Dispatch<React.SetStateAction<WorkspaceData>>; setToast: (s: string) => void; bookId: string }) {
  const [selectedCharacter, setSelectedCharacter] = useState<string | null>(null);
  const [batchCharacters, setBatchCharacters] = useState<string[]>([]);
  const [batchRelations, setBatchRelations] = useState<number[]>([]);
  const [dialog, setDialog] = useState<DialogConfig | null>(null);
  const [importingSkill, setImportingSkill] = useState(false);
  const skillImportActive = useRef(true);
  useEffect(() => { skillImportActive.current = true; return () => { skillImportActive.current = false; }; }, []);
  const characterMarks = [
    { id: 'active', label: '活跃', color: '#4b6671' },
    { id: 'important', label: '重要', color: '#bd5b3e' },
    { id: 'danger', label: '危险', color: '#9f3f4d' },
    { id: 'hidden', label: '隐藏', color: '#806b9b' },
    { id: 'retired', label: '不再登场', color: '#9b9b98' },
  ];
  const updateCharacterMark = (index: number, marker: string) => {
    const option = characterMarks.find((item) => item.id === marker) || characterMarks[0];
    setData((old) => ({ ...old, characters: old.characters.map((item, i) => i === index ? { ...item, marker: option.id, color: option.color } : item) }));
  };
  const remove = (kind: 'outline' | 'knowledge' | 'skills', index: number, title: string) => {
    if (!window.confirm(`确定删除“${title}”吗？`)) return;
    setData((old) => ({ ...old, [kind]: old[kind].filter((_, i) => i !== index) }));
    setToast('已删除');
  };
  const addOutline = () => {
    setDialog({ title: '新建卷', description: '填写这一卷的名称、剧情摘要和当前规划状态。', confirmText: '添加新卷', fields: [{ key: 'title', label: '卷名', value: '' }, { key: 'summary', label: '剧情摘要', value: '', multiline: true }, { key: 'state', label: '状态', value: '构思中', placeholder: '构思中 / 规划中 / 进行中 / 已完成' }], onSubmit: (values) => {
      if (!values.title.trim()) { setToast('请填写卷名'); return; }
      setData((old) => ({ ...old, outline: [...old.outline, { title: values.title.trim(), summary: values.summary.trim(), state: values.state.trim() || '构思中' }] })); setDialog(null); setToast('新卷已添加');
    } });
  };
  const editOutline = (item: WorkspaceData['outline'][number], index: number) => {
    setDialog({ title: '编辑卷', description: '修改卷名、剧情摘要和规划状态。', confirmText: '保存修改', fields: [{ key: 'title', label: '卷名', value: item.title }, { key: 'summary', label: '剧情摘要', value: item.summary, multiline: true }, { key: 'state', label: '状态', value: item.state }], onSubmit: (values) => {
      if (!values.title.trim()) { setToast('请填写卷名'); return; }
      setData((old) => ({ ...old, outline: old.outline.map((x, i) => i === index ? { title: values.title.trim(), summary: values.summary.trim(), state: values.state.trim() || item.state } : x) })); setDialog(null); setToast('卷信息已更新');
    } });
  };
  const addKnowledge = () => {
    setDialog({ title: '添加知识设定', description: '内容越具体，后续召回越准确。', confirmText: '添加到知识库', fields: [{ key: 'title', label: '设定名称', value: '' }, { key: 'type', label: '类型', value: '设定', placeholder: '人物、地点、规则、伏笔' }, { key: 'body', label: '详细内容', value: '', multiline: true }, { key: 'tags', label: '标签', value: '', placeholder: '用逗号分隔' }], onSubmit: (values) => {
      if (!values.title.trim()) { setToast('请填写设定名称'); return; }
      const tags = values.tags.split(/[,，]/).map((x) => x.trim()).filter(Boolean);
      setData((old) => ({ ...old, knowledge: [...old.knowledge, { type: values.type.trim() || '设定', title: values.title.trim(), body: values.body.trim(), tags }] })); setDialog(null); setToast('知识已添加');
    } });
  };
  const editKnowledge = (item: WorkspaceData['knowledge'][number], index: number) => {
    setDialog({ title: '编辑知识设定', description: '修改后会立即参与当前 Vibe 的召回评分。', confirmText: '保存修改', fields: [{ key: 'title', label: '设定名称', value: item.title }, { key: 'type', label: '类型', value: item.type }, { key: 'body', label: '详细内容', value: item.body, multiline: true }, { key: 'tags', label: '标签', value: item.tags.join('，'), placeholder: '用逗号分隔' }], onSubmit: (values) => {
      if (!values.title.trim()) { setToast('请填写设定名称'); return; }
      const tags = values.tags.split(/[,，]/).map((x) => x.trim()).filter(Boolean);
      setData((old) => ({ ...old, knowledge: old.knowledge.map((x, i) => i === index ? { type: values.type.trim() || item.type, title: values.title.trim(), body: values.body.trim(), tags } : x) })); setDialog(null); setToast('设定已更新');
    } });
  };
  const addSkill = () => {
    setDialog({ title: '创建写作 Skill', description: '核心规则会在选中后完整发送，单项最多 12000 字符。', confirmText: '创建 Skill', fields: [{ key: 'title', label: 'Skill 名称', value: '' }, { key: 'description', label: '简短说明', value: '' }, { key: 'instructions', label: '核心写作规则', value: '', multiline: true }], onSubmit: (values) => {
      if (!values.title.trim()) { setToast('请填写 Skill 名称'); return; }
      if (values.title.trim().length > 100 || !values.instructions.trim() || values.instructions.length > 12000) { setToast('名称最多 100 字符，核心规则需填写且最多 12000 字符'); return; }
      setData((old) => ({ ...old, skills: [...old.skills, { id: crypto.randomUUID(), title: values.title.trim(), description: values.description.trim(), instructions: values.instructions.trim(), enabled: true }] })); setDialog(null); setToast('Skill 已添加，在写作台输入 / 选择使用');
    } });
  };
  const editSkill = (item: WorkspaceData['skills'][number], index: number) => {
    setDialog({ title: '编辑写作 Skill', description: '参考资料保持不变，修改核心规则后会用于下次生成。', confirmText: '保存修改', fields: [{ key: 'title', label: 'Skill 名称', value: item.title }, { key: 'description', label: '简短说明', value: item.instructions ? item.description : '' }, { key: 'instructions', label: '核心写作规则', value: item.instructions || item.description, multiline: true }], onSubmit: (values) => {
      if (!values.title.trim()) { setToast('请填写 Skill 名称'); return; }
      if (values.title.trim().length > 100 || !values.instructions.trim() || values.instructions.length > 12000) { setToast('名称最多 100 字符，核心规则需填写且最多 12000 字符'); return; }
      setData((old) => ({ ...old, skills: old.skills.map((x, i) => i === index ? { ...x, title: values.title.trim(), description: values.description.trim(), instructions: values.instructions.trim() } : x) })); setDialog(null); setToast('Skill 已更新');
    } });
  };
  async function importSkillPackage(file: File | null) {
    if (!file || importingSkill) return;
    setImportingSkill(true);
    try {
      const skill = await importWritingSkillZip(file);
      if (!skillImportActive.current) return;
      setData((old) => ({ ...old, skills: [...old.skills, skill] }));
      setToast(`已导入“${skill.title}”，在写作台输入 / 选择使用`);
    } catch (error) { if (skillImportActive.current) setToast(error instanceof Error ? error.message : 'Skill 导入失败'); }
    finally { if (skillImportActive.current) setImportingSkill(false); }
  }
  const addCharacter = () => {
    setDialog({ title: '添加人物', description: '人物建立后即可参与关系网络和后续章节召回。', confirmText: '添加人物', fields: [{ key: 'name', label: '姓名', value: '' }, { key: 'role', label: '角色定位', value: '配角', placeholder: '男主、女主、配角、反派' }, { key: 'state', label: '当前状态', value: '状态待补充', multiline: true }, { key: 'location', label: '当前位置', value: '地点待确认' }], onSubmit: (values) => {
      const name = values.name.trim();
      if (!name) { setToast('请填写人物姓名'); return; }
      if (data.characters.some((item) => item.name === name)) { setToast('该人物已经存在'); return; }
      setData((old) => ({ ...old, characters: [...old.characters, { name, role: values.role.trim() || '配角', state: values.state.trim() || '状态待补充', location: values.location.trim() || '地点待确认', color: '#4b6671', marker: 'active' }] }));
      setSelectedCharacter(name); setDialog(null); setToast('人物已添加');
    } });
  };
  const editCharacter = (item: WorkspaceData['characters'][number], index: number) => {
    setDialog({ title: `编辑人物 · ${item.name}`, description: '人物身份、状态和位置均由作者维护，保存后会参与后续章节召回。', confirmText: '保存人物', fields: [{ key: 'name', label: '姓名', value: item.name }, { key: 'role', label: '角色定位', value: item.role }, { key: 'state', label: '当前状态', value: item.state, multiline: true }, { key: 'location', label: '当前位置', value: item.location }], onSubmit: (values) => {
      const name = values.name.trim();
      if (!name) { setToast('请填写人物姓名'); return; }
      if (data.characters.some((character, characterIndex) => characterIndex !== index && character.name === name)) { setToast('该人物姓名已经存在'); return; }
      const previousName = item.name;
      setData((old) => ({ ...old, characters: old.characters.map((character, characterIndex) => characterIndex === index ? { ...character, name, role: values.role.trim() || '配角', state: values.state.trim() || '状态待补充', location: values.location.trim() || '地点待确认' } : character), relations: old.relations.map((relation) => ({ ...relation, from: relation.from === previousName ? name : relation.from, to: relation.to === previousName ? name : relation.to })) }));
      setBatchCharacters((old) => old.map((selectedName) => selectedName === previousName ? name : selectedName));
      setSelectedCharacter(name); setDialog(null); setToast('人物档案已更新');
    } });
  };
  const deleteCharacter = (item: WorkspaceData['characters'][number], index: number) => {
    if (!window.confirm(`确定删除人物“${item.name}”吗？相关人物关系也会一并删除。`)) return;
    setData((old) => ({ ...old, characters: old.characters.filter((_, characterIndex) => characterIndex !== index), relations: old.relations.filter((relation) => relation.from !== item.name && relation.to !== item.name) }));
    setBatchCharacters((old) => old.filter((name) => name !== item.name)); setBatchRelations([]);
    if (selectedCharacter === item.name) setSelectedCharacter(null);
    setToast('人物及相关关系已删除');
  };
  const deleteSelectedCharacters = () => {
    if (!batchCharacters.length) { setToast('请先勾选要删除的人物'); return; }
    if (!window.confirm(`确定删除选中的 ${batchCharacters.length} 个人物吗？相关人物关系也会一并删除。`)) return;
    const names = new Set(batchCharacters);
    setData((old) => ({ ...old, characters: old.characters.filter((character) => !names.has(character.name)), relations: old.relations.filter((relation) => !names.has(relation.from) && !names.has(relation.to)) }));
    if (selectedCharacter && names.has(selectedCharacter)) setSelectedCharacter(null);
    setBatchCharacters([]); setBatchRelations([]); setToast(`已删除 ${names.size} 个人物及其相关关系`);
  };
  const relationDialog = (item?: WorkspaceData['relations'][number], index?: number) => {
    setDialog({ title: item ? '编辑人物关系' : '添加人物关系', description: '两端姓名必须已经存在于人物档案中。', confirmText: item ? '保存关系' : '添加关系', fields: [{ key: 'from', label: '人物 A', value: item?.from || '', placeholder: data.characters[0]?.name || '人物姓名' }, { key: 'to', label: '人物 B', value: item?.to || '', placeholder: data.characters[1]?.name || '人物姓名' }, { key: 'label', label: '关系名称', value: item?.label || '同伴', placeholder: '例如：恋人、死敌、师徒' }, { key: 'score', label: '关系强度（0-100）', value: String(item?.score ?? 40) }], onSubmit: (values) => {
      const from = values.from.trim(); const to = values.to.trim();
      if (!from || !to || from === to) { setToast('请选择两个不同的人物'); return; }
      if (!data.characters.some((character) => character.name === from) || !data.characters.some((character) => character.name === to)) { setToast('请先添加这两个人物档案'); return; }
      const duplicate = data.relations.some((relation, relationIndex) => relationIndex !== index && ((relation.from === from && relation.to === to) || (relation.from === to && relation.to === from)));
      if (duplicate) { setToast('这两个人物之间已经存在关系，可直接编辑现有记录'); return; }
      const next = { from, to, label: values.label.trim() || '共同经历', score: Math.max(0, Math.min(100, Number(values.score) || 0)) };
      setData((old) => ({ ...old, relations: item ? old.relations.map((relation, relationIndex) => relationIndex === index ? next : relation) : [...old.relations, next] }));
      setSelectedCharacter(from); setDialog(null); setToast(item ? '人物关系已更新' : '人物关系已添加');
    } });
  };
  const deleteRelation = (index: number, item: WorkspaceData['relations'][number]) => {
    if (!window.confirm(`确定删除 ${item.from} 与 ${item.to} 的关系吗？`)) return;
    setData((old) => ({ ...old, relations: old.relations.filter((_, relationIndex) => relationIndex !== index) }));
    setBatchRelations([]);
    setToast('人物关系已删除');
  };
  const deleteSelectedRelations = () => {
    if (!batchRelations.length) { setToast('请先勾选要删除的关系'); return; }
    if (!window.confirm(`确定删除选中的 ${batchRelations.length} 条人物关系吗？`)) return;
    const indexes = new Set(batchRelations);
    setData((old) => ({ ...old, relations: old.relations.filter((_, index) => !indexes.has(index)) }));
    setBatchRelations([]); setToast(`已删除 ${indexes.size} 条人物关系`);
  };
  const withDialog = (content: React.ReactNode) => <>{content}{dialog && <EditDialog config={dialog} onClose={() => setDialog(null)} />}</>;

  if (view === 'outline') return withDialog(<div className="content-page"><div className="content-toolbar"><p>{data.outline.length} 卷 · 可新增、编辑和删除</p><button className="primary" onClick={addOutline}>＋ 新建卷</button></div><div className="outline-grid">{data.outline.map((item, i) => <article className="outline-card" key={i}><span>0{i + 1}</span><em>{item.state}</em><h2>{item.title}</h2><p>{item.summary}</p><footer className="card-actions"><button onClick={() => editOutline(item, i)}>编辑</button><button className="danger" onClick={() => remove('outline', i, item.title)}>删除</button></footer></article>)}</div></div>);
  if (view === 'knowledge') return withDialog(<div className="content-page"><div className="content-toolbar"><p>{data.knowledge.length} 条设定 · 可新增、编辑和删除</p><button className="primary" onClick={addKnowledge}>＋ 添加知识</button></div><div className="knowledge-grid">{data.knowledge.map((item, i) => <article className="knowledge-card" key={i}><div><span>{item.type}</span><button onClick={() => editKnowledge(item, i)}>编辑</button></div><h3>{item.title}</h3><ExpandableKnowledgeBody body={item.body} /><footer>{item.tags.map((tag) => <i key={tag}>#{tag}</i>)}</footer><div className="card-actions"><button onClick={() => editKnowledge(item, i)}>编辑</button><button className="danger" onClick={() => remove('knowledge', i, item.title)}>删除</button></div></article>)}</div></div>);
  if (view === 'skills') return withDialog(<div className="content-page">
    <div className="content-toolbar"><p>{data.skills.length} 个 Skills · 启用后，在写作台输入 / 选择本次使用的技能</p><div className="skill-import-actions"><label className="file-button">{importingSkill ? '正在导入…' : '导入 Skill ZIP'}<input aria-label="导入 Skill ZIP" type="file" accept=".zip,application/zip" disabled={importingSkill} onChange={(event) => { const file = event.currentTarget.files?.[0] || null; event.currentTarget.value = ''; void importSkillPackage(file); }} /></label><button className="primary" onClick={addSkill}>＋ 创建 Skill</button></div></div>
    <p className="skill-import-help">压缩包可包含 SKILL.md，也可以只放 Markdown／文本规则（含 references/ 下的资料）。核心规则完整发送，参考资料只按本次意图加载相关片段；每次最多选 3 个技能。</p>
    <div className="skills-list">{data.skills.map((item, index) => <article key={getWritingSkillId(item, index)}><div className="skill-icon">{item.title.slice(0, 1)}</div><button className="skill-edit" onClick={() => editSkill(item, index)}><h3>{item.title}</h3><p>{item.description || item.instructions?.slice(0, 120)}</p><small>{(item.instructions || item.description).length.toLocaleString()} 字符核心规则{item.references?.length ? ` · ${item.references.length} 份参考资料` : ''}</small></button><label className="ai-toggle"><input aria-label={`启用技能 ${item.title}`} type="checkbox" checked={item.enabled} onChange={(e) => setData((d) => ({ ...d, skills: d.skills.map((s, i) => i === index ? { ...s, enabled: e.target.checked } : s) }))} /><span /></label><button className="danger compact" onClick={() => remove('skills', index, item.title)}>删除</button></article>)}</div>
  </div>);
  if (view === 'timeline') {
    // 自定义历法的年份可能重置，因此时间线以章节号排序，时间只用于同一章内的先后比较
    const events = [...data.timeline].sort((a, b) => a.chapter - b.chapter || a.time.localeCompare(b.time, 'zh-CN', { numeric: true }));
    return withDialog(<div className="content-page timeline-page" role="region" aria-label="故事时间线" tabIndex={0}>
      <div className="timeline-summary"><b>故事时间线 · 按章节顺序</b><span>{events.length} 个事件锚点</span></div>
      <div className="timeline-list">{events.map((item, index) => <article key={[item.chapter, item.time, item.title, index].join('-')} data-chapter={item.chapter}>
        <time>{item.time || '时间未填写'}</time><i /><div><span>第 {item.chapter} 章</span><h3>{item.title}</h3><p>{item.detail}</p></div>
      </article>)}</div>
      {events.length === 0 && <div className="empty-state">章节入库后会在这里显示时间线。</div>}
    </div>);
  }
  if (view === 'relations') {
    const selected = selectedCharacter && data.characters.some((item) => item.name === selectedCharacter) ? selectedCharacter : data.characters[0]?.name || null;
    return withDialog(<div className="content-page relations-page"><div className="content-toolbar relation-toolbar"><p>{data.characters.length} 个人物 · {data.relations.length} 条关系 · 档案和关系均由作者维护</p><div><button className="secondary" onClick={addCharacter}>＋ 添加人物</button><button className="primary" onClick={() => relationDialog()}>＋ 添加关系</button></div></div><div className="relation-workbench">
      <section className="character-catalog"><div className="catalog-head"><div><h2>人物档案</h2><p>点击人物查看关系，使用下方按钮修改档案</p></div><div className="mark-legend"><i style={{ background: '#9b9b98' }} />灰色代表不再登场</div></div><div className="batch-toolbar"><button onClick={() => setBatchCharacters(batchCharacters.length === data.characters.length ? [] : data.characters.map((item) => item.name))}>{batchCharacters.length === data.characters.length && data.characters.length ? '取消全选' : '全选人物'}</button><span>已选 {batchCharacters.length}</span><button className="danger" disabled={!batchCharacters.length} onClick={deleteSelectedCharacters}>删除所选</button></div>
        {data.characters.length === 0 && <div className="empty-state"><span>尚未添加人物<br /><button className="secondary" onClick={addCharacter}>先添加第一个人物</button></span></div>}
        {data.characters.map((item, index) => { const color = item.color || characterMarks[0].color; const marker = item.marker || 'active'; return <article className={`character-profile ${marker === 'retired' ? 'is-retired' : ''} ${selected === item.name ? 'selected' : ''}`} key={item.name}>
          <button className="character-open" onClick={() => setSelectedCharacter(item.name)}><span className="large-avatar" style={{ background: color }}>{item.name[0]}</span><span><b>{item.name}<small>{item.role}</small></b><p>{item.state}</p><em>{item.location}</em></span></button>
          <div className="character-mark"><label className="batch-check"><input type="checkbox" checked={batchCharacters.includes(item.name)} onChange={(event) => setBatchCharacters((old) => event.target.checked ? [...old, item.name] : old.filter((name) => name !== item.name))} /><span>选择</span></label><span className="color-dot" style={{ background: color }} /><select aria-label={`${item.name}的颜色标记`} value={marker} onChange={(e) => updateCharacterMark(index, e.target.value)}>{characterMarks.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select><input aria-label={`${item.name}自定义颜色`} type="color" value={color} onChange={(e) => setData((old) => ({ ...old, characters: old.characters.map((character, i) => i === index ? { ...character, color: e.target.value, marker: 'custom' } : character) }))} /><button onClick={() => editCharacter(item, index)}>编辑</button><button className="danger" onClick={() => deleteCharacter(item, index)}>删除</button></div>
        </article>; })}
      </section>
      <RelationGraph characters={data.characters} relations={data.relations} selectedName={selected} onSelect={setSelectedCharacter} />
    </div><section className="relation-records"><header><div><h2>全部关系</h2><p>关系名称和强度由作者添加与维护。</p></div><div className="batch-actions"><button onClick={() => setBatchRelations(batchRelations.length === data.relations.length ? [] : data.relations.map((_, index) => index))}>{batchRelations.length === data.relations.length && data.relations.length ? '取消全选' : '全选关系'}</button><span>已选 {batchRelations.length}</span><button className="danger" disabled={!batchRelations.length} onClick={deleteSelectedRelations}>删除所选</button><button className="primary" onClick={() => relationDialog()}>＋ 添加关系</button></div></header>{data.relations.length === 0 ? <div className="empty-state">尚无关系记录。请先添加至少两个人物，再建立第一条关系。</div> : <div>{data.relations.map((item, index) => <article className="relation-record" key={`${item.from}-${item.to}-${index}`}><input aria-label={`选择${item.from}与${item.to}的关系`} type="checkbox" checked={batchRelations.includes(index)} onChange={(event) => setBatchRelations((old) => event.target.checked ? [...old, index] : old.filter((relationIndex) => relationIndex !== index))} /><span className="avatar">{item.from[0]}</span><div><b>{item.from} ↔ {item.to}</b><p>{item.label}</p></div><strong>{item.score}</strong><button onClick={() => relationDialog(item, index)}>编辑</button><button className="danger" onClick={() => deleteRelation(index, item)}>删除</button></article>)}</div>}</section></div>);
  }
  return withDialog(<div className="content-page settings-page"><TextModelSettings/><section><h2>本书系统提示词</h2><p>每本书可拥有独立的叙事声音与约束。点击下方预设可替换提示词，填入后仍可继续编辑。</p><textarea aria-label="本书系统提示词" value={data.book.systemPrompt} onChange={(e) => setData((d) => ({ ...d, book: { ...d.book, systemPrompt: e.target.value } }))} /><div className="preset-row">{WRITING_PROMPT_PRESETS.map((preset) => <button key={preset.label} type="button" title={`使用${preset.label}预设，替换本书系统提示词`} onClick={() => setData((d) => ({ ...d, book: { ...d.book, systemPrompt: preset.prompt } }))}>{preset.label}</button>)}</div></section><section><h2>500 万字上下文策略</h2><div className="strategy"><b>① 近期正文</b><span>保留最近章节原文</span></div><div className="strategy"><b>② 分层摘要</b><span>章节 → 卷 → 全书摘要</span></div><div className="strategy"><b>③ 混合召回</b><span>关键词、词频匹配＋可选 Embedding 语义检索</span></div><div className="strategy"><b>④ 强制上下文</b><span>命中人物、人物关系与最近时间线</span></div></section><PromptGuide /></div>);
}

// 通用编辑弹窗：按 DialogConfig 渲染字段，处理 Esc 关闭与中文输入法回车
function EditDialog({ config, onClose }: { config: DialogConfig; onClose: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(config.fields.map((field) => [field.key, field.value])));
  const composing = useRef(false);
  useEffect(() => { setValues(Object.fromEntries(config.fields.map((field) => [field.key, field.value]))); }, [config]);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', closeOnEscape); return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  const compositionProps = {
    onCompositionStart: () => { composing.current = true; },
    onCompositionEnd: () => { composing.current = false; },
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
    },
  };
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="edit-dialog" role="dialog" aria-modal="true" aria-label={config.title} onSubmit={(event) => { event.preventDefault(); if (!composing.current) config.onSubmit(values); }}><header><div><span>魔方AI故事创作平台</span><h2>{config.title}</h2>{config.description && <p>{config.description}</p>}</div><button type="button" aria-label="关闭弹窗" onClick={onClose}>×</button></header><div className="dialog-fields">{config.fields.map((field, index) => <label key={field.key}>{field.label}{field.multiline ? <textarea {...compositionProps} autoFocus={index === 0} value={values[field.key] || ''} placeholder={field.placeholder} onChange={(event) => setValues((old) => ({ ...old, [field.key]: event.target.value }))} /> : <input {...compositionProps} autoFocus={index === 0} value={values[field.key] || ''} placeholder={field.placeholder} onChange={(event) => setValues((old) => ({ ...old, [field.key]: event.target.value }))} />}</label>)}</div><footer><button type="button" className="secondary" onClick={onClose}>取消</button><button type="submit" className="primary">{config.confirmText || '保存'}</button></footer></form></div>;
}

// 设置页的说明区：展示发给模型的结构与写作建议
function PromptGuide() {
  return <section className="prompt-guide"><h2>大模型会收到什么</h2><p>点击“生成草稿”后，会按下面的结构组织提问：</p><pre>{`【系统提示词】
本书的叙事风格、视角与写作约束

【用户提问】
相关上下文：关键词、词频匹配的设定；开启后补充 Embedding 语义检索片段
写作技能：本次选中的核心规则，以及按需读取的参考片段
前文连续性：最近 3 个已入库章节的正文摘要，含上一章结尾片段
强制上下文：Vibe 命中的人物状态和关系、最近 2 条时间线
剧情意图：写作台填写的 Vibe
正向要求：希望加强的风格、节奏与表现
避免：不希望出现的内容与写法

只输出小说正文。`}</pre><h3>获得更好反馈前，建议先写好</h3><ul><li><b>系统提示词：</b>人称、视角、文风、节奏、目标篇幅和禁忌。</li><li><b>知识库：</b>人物性格与当前状态、世界规则、地点、重要道具和已发生事实。</li><li><b>Vibe：</b>本章起点、主要事件、冲突、转折、结尾落点，以及哪些角色必须出场。</li><li><b>正向提示：</b>需要强化的情绪、感官、对白或悬念。</li><li><b>反向提示：</b>不能改动的设定、不能提前揭露的信息，以及要避免的套路。</li></ul><p className="guide-note">默认使用本地关键词与词频召回。开启 Embedding 后，点击检索或生成时会向你配置的向量模型发送本书知识设定、当前章节之前的原文及剧情意图，向量缓存在当前浏览器。写作模型会收到最终选中的资料、前文连续性材料，以及本次选中 Skill 的核心规则和相关参考片段；长资料受字符预算限制。</p></section>;
}
