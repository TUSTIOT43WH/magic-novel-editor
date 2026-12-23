'use client';
import { allModels, capability, connectionOf, registry } from '../../lib/providers/provider-registry';
import { tasks, type Target, type Task } from '../../lib/providers/provider-types';
import { assignTask } from '../../lib/providers/model-router';
import { useProviders } from './use-providers';

export function Assignment({ task }: { task: Task | 'book' }) {
  const pm = useProviders();
  const { state, book } = pm;
  const audio = task === 'stt' || task === 'tts';
  const selected = task === 'book' ? state.books[book] : state.routes[task];
  function apply(target?: Target) {
    pm.change((s) => {
      if (task === 'book') {
        const books = { ...s.books };
        if (target) books[book] = target;
        else delete books[book];
        return { ...s, books };
      }
      return assignTask(s, task, target);
    });
  }
  const p = state.profiles.find((x) => x.id === selected?.id);
  const models = (id: string) => {
    const item = state.profiles.find((x) => x.id === id);
    return item ? allModels(item, task === 'book' ? undefined : task) : [];
  };
  const valid = state.profiles.filter((x) => models(x.id).length);
  const stale = !!selected && (!p || !models(p.id).includes(selected.model));
  const effective = selected || (!audio ? pm.active : undefined);
  const active = state.profiles.find((x) => x.id === effective?.id);
  const meta = active && capability(active, effective?.model);
  const failedTools =
    (task === 'assistant' || task === 'petTools') &&
    active?.test &&
    active.test.model === effective?.model &&
    active.test.tools &&
    active.test.tools !== '通过';
  const needed =
    task === 'vision' ? meta?.images : task === 'petTools' || task === 'assistant' ? meta?.tools : true;
  const label = task === 'book' ? '当前作品' : tasks[task];
  return (
    <div className="pm-assignment">
      <b>{label}</b>
      <select
        aria-label={label + '供应商'}
        value={selected?.id || ''}
        onChange={(e) => {
          const id = e.target.value;
          apply(id ? { id, model: models(id)[0] } : undefined);
        }}
      >
        <option value="">{audio ? '浏览器内置' : task === 'book' ? '跟随全局模型' : '跟随默认模型'}</option>
        {selected && !valid.some((x) => x.id === selected.id) && (
          <option disabled value={selected.id}>
            待重新分配
          </option>
        )}
        {valid.map((x) => (
          <option key={x.id} value={x.id} disabled={!connectionOf(x).enabled}>
            {x.name}
            {!connectionOf(x).enabled ? ' · 需密钥' : ''}
          </option>
        ))}
      </select>
      <select
        aria-label={label + '模型'}
        value={selected?.model || ''}
        disabled={!p}
        onChange={(e) => p && apply({ id: p.id, model: e.target.value })}
      >
        {stale && (
          <option disabled value={selected?.model}>
            原模型不可用
          </option>
        )}
        {!p ? (
          <option value="">{audio ? '浏览器默认' : effective?.model || '未配置'}</option>
        ) : (
          models(p.id).map((id) => (
            <option key={id} value={id}>
              {p.aliases[id] || capability(p, id).displayName || id}
              {registry(p.provider).audioOnly ? ' · 需实测' : ''}
            </option>
          ))
        )}
      </select>
      <button disabled={!selected} onClick={() => apply()}>
        恢复默认
      </button>
      {failedTools && <small className="bad">最近一次工具测试未通过，请在编辑配置中重新测试。</small>}
      {active && !failedTools && needed !== true && (
        <small className="bad">
          {needed === false ? '该模型不支持' : '暂未验证'}
          {task === 'vision' ? '图片输入' : '工具调用'}，请确认后使用。
        </small>
      )}
      {selected && (!p || !connectionOf(p).enabled || !models(p.id).includes(selected.model)) && (
        <small className="bad">此分配不可用，请重新选择或补充密钥。</small>
      )}
    </div>
  );
}
export function ModelAssignment() {
  const { state, change } = useProviders();
  return (
    <div className="pm-stack">
      <div className="pm-row">
        {['简单模式', '高级模式'].map((name, i) => (
          <button
            key={name}
            aria-pressed={state.advanced === !!i}
            onClick={() => change((s) => ({ ...s, advanced: !!i }))}
          >
            {name}
          </button>
        ))}
      </div>
      <small>
        默认按全局模型生成。当前作品可单独指定默认模型。高级模式下，单项任务分配优先于作品默认，仅影响新请求。
      </small>
      <Assignment task="book" />
      {state.advanced && (Object.keys(tasks) as Task[]).map((task) => <Assignment key={task} task={task} />)}
      <small>
        人物分析、知识库整理和大纲生成可在提问助手的任务菜单里选择。长篇续写会分别使用大纲、续写或改写、章节总结模型。
      </small>
      <small>语音服务单独授权，默认使用浏览器。修改一项任务不会自动启用其他收费接口。</small>
    </div>
  );
}
