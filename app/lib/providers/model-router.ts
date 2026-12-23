import { emptyTextModelConnection, type TextModelConnection } from '../text-model-presets';
import { allModels, connectionOf, registry } from './provider-registry';
import type { Preferences, Target, Task } from './provider-types';

export function activeTarget(s: Preferences, book?: string): Target | undefined {
  if (book && s.books[book]) return s.books[book];
  const p = s.profiles.find((p) => p.id === s.active);
  if (p) return { id: p.id, model: p.model };
}
export function resolveTarget(s: Preferences, book: string, task: Task) {
  if (task === 'stt' || task === 'tts') return s.routes[task];
  return (s.advanced && s.routes[task]) || activeTarget(s, book);
}
export function route(s: Preferences, book: string, task: Task): TextModelConnection {
  const target = resolveTarget(s, book, task);
  if (!target) return emptyTextModelConnection;
  const p = s.profiles.find((p) => p.id === target.id);
  if (!p) return { ...emptyTextModelConnection, unavailable: true };
  if ((task === 'tts' || task === 'stt') && !allModels(p, task).includes(target.model))
    return { ...emptyTextModelConnection, profileId: p.id, unavailable: true };
  return connectionOf(p, target.model);
}
export function selectProfile(s: Preferences, target: Target, book?: string): Preferences {
  const p = s.profiles.find((p) => p.id === target.id);
  if (!p || registry(p.provider).audioOnly || !connectionOf(p).enabled) throw Error('请先补充该配置的密钥');
  if (book) return { ...s, books: { ...s.books, [book]: target } };
  return {
    ...s,
    active: p.id,
    profiles: s.profiles.map((x) =>
      x === p && x.model !== target.model ? { ...p, model: target.model, test: undefined } : x,
    ),
  };
}
// 音色 ID 由具体服务定义。切换时保留该账户下的独立音色，避免把旧服务的参数发给新服务。
export function assignTask(s: Preferences, task: Task, target?: Target): Preferences {
  const routes = { ...s.routes };
  if (target) routes[task] = target;
  else delete routes[task];
  if (task !== 'tts') return { ...s, routes };
  const key = (t?: Target) => (t ? t.id + ':' + t.model : 'browser');
  const prev = key(s.routes.tts),
    next = key(target);
  if (prev === next) return s;
  const bindings = { ...s.voice.bindings, [prev]: s.voice.voices };
  const voices = bindings[next] || ['', '', '', ''];
  delete bindings[next];
  return { ...s, routes, voice: { ...s.voice, voices, bindings } };
}
export function removeProfile(state: Preferences, id: string) {
  const s = state.routes.tts?.id === id ? assignTask(state, 'tts') : state;
  const bindings = Object.fromEntries(
    Object.entries(s.voice.bindings || {}).filter(([key]) => !key.startsWith(id + ':')),
  );
  const without = (map: Record<string, Target>) =>
    Object.fromEntries(Object.entries(map).filter(([, v]) => v.id !== id));
  return {
    ...s,
    voice: { ...s.voice, bindings },
    profiles: s.profiles.filter((p) => p.id !== id),
    active: s.active === id ? undefined : s.active,
    books: without(s.books),
    routes: without(s.routes),
  };
}
