import { allModels, capability, connectionOf, registry } from './provider-registry';
import { activeTarget, selectProfile } from './model-router';
import { tasks, type Preferences, type Target, type Task } from './provider-types';

// 配置工具只在本页执行。只读结果逐项构造，写操作需要作者点选明确的目标。
export function list_configured_providers(s: Preferences) {
  return s.profiles
    .filter((p) => !registry(p.provider).audioOnly && connectionOf(p).enabled)
    .map((p) => ({ id: p.id, name: p.name, brand: registry(p.provider).name, model: p.model }));
}
export function get_active_model(s: Preferences, book: string) {
  const t = activeTarget(s, book);
  const p = list_configured_providers(s).find((x) => x.id === t?.id);
  return p && t ? { ...p, model: t.model } : undefined;
}
export function list_available_models(s: Preferences) {
  return list_configured_providers(s).flatMap((item) => {
    const p = s.profiles.find((x) => x.id === item.id)!;
    return allModels(p).map((model) => ({
      ...item,
      model,
      alias: p.aliases[model] || '',
      star: p.stars.includes(model),
      context: capability(p, model).context,
    }));
  });
}
export type Candidate = ReturnType<typeof list_available_models>[number];
function allowed(s: Preferences, target: Target) {
  if (!list_available_models(s).some((x) => x.id === target.id && x.model === target.model))
    throw Error('目标配置已变化，请重新选择');
}
export function switch_active_provider(s: Preferences, id: string, book: string) {
  const p = list_configured_providers(s).find((x) => x.id === id);
  if (!p) throw Error('找不到该配置');
  return switch_active_model(s, p, book);
}
export function switch_active_model(s: Preferences, t: Target, book: string) {
  allowed(s, t);
  return selectProfile(s, { id: t.id, model: t.model }, s.books[book] ? book : undefined);
}
export function set_task_model(s: Preferences, task: Task, t: Target) {
  allowed(s, t);
  if (!Object.hasOwn(tasks, task) || task === 'tts' || task === 'stt') throw Error('请在语音服务中指定语音模型');
  return { ...s, advanced: true, routes: { ...s.routes, [task]: { id: t.id, model: t.model } } };
}
export function command(
  s: Preferences,
  book: string,
  input: string,
): { message: string; items?: Candidate[]; task?: Task } | undefined {
  const text = input.toLowerCase().replace(/\s/g, '');
  const current = get_active_model(s, book);
  const names = list_configured_providers(s);
  const list = list_available_models(s);
  if (!/切换|换成|改用|改成|以后|换到/.test(text)) {
    if (/(现在|当前|正[在用]).*(什么|哪个|哪家|用的).*(模型|供应商|ai)|^(当前|现在)(模型|供应商)/.test(text)) {
      const assigned = (task: Task) => {
        const target = s.advanced && s.routes[task];
        return target ? '，' + tasks[task] + '使用 ' + target.model : '';
      };
      return {
        message: current
          ? '当前默认使用 ' + current.name + ' · ' + current.model + assigned('pet') + assigned('petTools')
          : '当前没有可用的本机默认连接。',
      };
    }
    if (/(列出|查看|哪些|可用|收藏).*(模型|供应商)|供应商列表/.test(text))
      return { message: '已配置的模型', items: list.filter((x) => !text.includes('收藏') || x.star) };
    return;
  }
  const matches = names.filter((x) =>
    [
      x.name,
      x.brand,
      registry(s.profiles.find((p) => p.id === x.id)!.provider).english,
      ...x.brand.split(/[ ·]+/),
    ].some((name) => name && text.includes(name.toLowerCase())),
  );
  if (
    !matches.length &&
    !/模型|供应商|ai|总结|审校/.test(text) &&
    !list.some((x) => text.includes(x.model.toLowerCase()))
  )
    return;
  const task: Task | undefined = /总结|摘要/.test(text)
    ? 'summary'
    : /复核/.test(text)
      ? 'review'
      : /审校|校验/.test(text)
        ? 'audit'
        : /正文|写作/.test(text)
          ? 'write'
          : /续写/.test(text)
            ? 'continue'
            : /助手/.test(text)
              ? 'assistant'
              : /桌宠/.test(text)
                ? 'pet'
                : undefined;
  let items = matches.length ? list.filter((x) => matches.some((y) => y.id === x.id)) : list;
  if (text.includes('收藏')) items = items.filter((x) => x.star);
  if (text.includes('长上下文')) items = items.filter((x) => x.context && x.context >= 128000);
  const exact = items.filter(
    (x) => text.includes(x.model.toLowerCase()) || (x.alias && text.includes(x.alias.toLowerCase())),
  );
  if (exact.length) items = exact;
  const note = /便宜|省钱|低价/.test(text) ? '没有实时价格，请按账户费率选择。' : '';
  return {
    task,
    items,
    message:
      note +
      (items.length
        ? '请选择' + (task ? tasks[task] : '当前默认') + '模型，后续调用可能计费。'
        : '没有符合要求的模型，请先在设置中配置或收藏。'),
  };
}
