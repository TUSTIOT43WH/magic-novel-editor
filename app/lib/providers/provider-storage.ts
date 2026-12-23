import { serviceKeys, loadOldService } from './service-models';
import { inferTextModelProtocol, TEXT_MODEL_PRESETS } from '../text-model-presets';
import { newProfile, registry, urlBase } from './provider-registry';
import type { Preferences, Profile } from './provider-types';

const storageKey = 'magic-novel.providers.v3';
const oldKeys = ['mojing-local-text-models-v2', 'mojing-local-model-connection-v1'];
export function defaults(): Preferences {
  return {
    profiles: [],
    advanced: false,
    routes: {},
    books: {},
    voice: { form: 0, voices: ['', '', '', ''], language: 'zh-CN', speed: 1, pitch: 1, volume: 1 },
  };
}

// 仅在新格式写入并读回成功后移除旧密钥，书库和导出流程均不参与。
export function persist(state: Preferences, storage: Storage = localStorage) {
  const profiles = state.profiles.map((p) =>
    p.remember
      ? p
      : {
          ...p,
          key: '',
          needsKey: Boolean(p.key || p.needsKey || registry(p.provider).auth !== 'optional'),
          options: { ...p.options, headers: '', extra: '' },
          test: undefined,
          cache: [],
        },
  );
  const services = state.services?.map((p) => (p.remember ? p : { ...p, apiKey: '' }));
  const value = JSON.stringify({ ...state, profiles, services });
  storage.setItem(storageKey, value);
  if (storage.getItem(storageKey) !== value) throw Error('配置未能保存');
}
export function loadPreferences(storage: Storage = localStorage) {
  const state = loadTextPreferences(storage);
  const obsolete: string[] = [];
  for (const kind of ['embedding', 'image'] as const) {
    if (state.services?.some((p) => p.kind === kind)) continue;
    const p = loadOldService(storage, kind);
    if (!p) continue;
    state.services = [...(state.services || []), p];
    state.selectedService = { ...state.selectedService, [kind]: p.id };
    obsolete.push(serviceKeys[kind]);
  }
  if (obsolete.length) {
    try {
      persist(state, storage);
      for (const key of obsolete) storage.removeItem(key);
    } catch {
      /* 写入失败时保留旧配置。 */
    }
  }
  return state;
}
function loadTextPreferences(storage: Storage) {
  const state = defaults();
  const saved = storage.getItem(storageKey);
  if (saved) {
    const pref = JSON.parse(saved) as Preferences;
    if (!Array.isArray(pref.profiles)) throw Error('本机设置读取失败');
    for (const p of pref.profiles) {
      if (registry(p.provider).audioOnly && !p.audioKind)
        p.audioKind = pref.routes.tts?.id === p.id || /\/audio\/speech\/?$/.test(p.url) ? 'tts' : 'stt';
    }
    return pref;
  }
  const previous = JSON.parse(storage.getItem(oldKeys[0]) || '{}');
  const legacy = JSON.parse(storage.getItem(oldKeys[1]) || 'null');
  for (const old of TEXT_MODEL_PRESETS) {
    const key = previous.keys?.[old.id];
    if (typeof key !== 'string' || !key.trim()) continue;
    const p = newProfile(old.id === 'meta-llama' ? 'openrouter' : old.id);
    // 旧预设的模型不随推荐项变更而变化。
    state.profiles.push({
      ...p,
      key,
      remember: true,
      model: old.model,
      url: urlBase(old.endpoint),
      name: old.name,
    });
    if (previous.activeId === old.id) state.active = p.id;
  }
  for (const old of [previous.customConnection, legacy]) {
    if (!old?.apiUrl || !old.model || !old.apiKey) continue;
    if (
      state.profiles.some(
        (p) => urlBase(p.url) === urlBase(old.apiUrl) && p.key === old.apiKey && p.model === old.model,
      )
    )
      continue;
    const p: Profile = {
      ...newProfile('custom-' + (old.protocol || inferTextModelProtocol(old.apiUrl))),
      name: '自定义供应商 · ' + old.model,
      model: old.model,
      url: old.apiUrl,
      key: old.apiKey,
      remember: true,
    };
    state.profiles.push(p);
    if (old === previous.customConnection ? previous.activeId === 'custom' : !storage.getItem(oldKeys[0]))
      state.active = p.id;
  }
  if (state.profiles.length) {
    // 无法写回时仍允许当前页面使用旧配置，不删除原值。
    try {
      persist(state, storage);
      for (const key of oldKeys) storage.removeItem(key);
    } catch {
      return state;
    }
  }
  return state;
}
