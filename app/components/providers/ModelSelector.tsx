'use client';
import { useState } from 'react';
import { allModels, capability, connectionOf, labels, registry } from '../../lib/providers/provider-registry';
import type { Profile, TestReport, Task } from '../../lib/providers/provider-types';
import { useProviders } from './use-providers';

export function Logo({ id }: { id: string }) {
  const brand = registry(id);
  return (
    <span className="pm-logo" style={{ color: brand.color }}>
      {brand.logo ? (
        <span
          style={{
            display: 'block',
            width: 24,
            height: 24,
            background: 'url(/model-brands/' + brand.logo + '.svg) center / contain no-repeat',
          }}
        />
      ) : (
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path fill="currentColor" opacity=".15" d="M16 0 31 8v16l-15 8-15-8V8z" />
          <text x="16" y="22" textAnchor="middle" fontSize="17" fontWeight="700" fill="currentColor">
            {brand.english[0]}
          </text>
        </svg>
      )}
    </span>
  );
}
export function Tags({ p }: { p: Profile }) {
  return (
    <div className="pm-tags">
      {labels(p).map((x) => (
        <span key={x}>{x}</span>
      ))}
    </div>
  );
}
export function Report({ result: r }: { result?: TestReport }) {
  if (!r) return <small>此模型未实测</small>;
  return (
    <div className={'pm-report' + (r.error ? ' bad' : '')} role="status">
      <b>
        {r.error || '文本连接成功'} · {r.elapsed} ms
      </b>
      　{new Date(r.at).toLocaleString()}
      <div>
        请求 {r.model}
        {r.responseModel && r.responseModel !== r.model ? ' · 返回 ' + r.responseModel : ''}　{r.list}
      </div>
      <div>
        流式 {r.stream || '未测'}
        {r.firstToken !== undefined ? ' · 首字 ' + r.firstToken + ' ms' : ''}　工具 {r.tools || '未测'}
      </div>
    </div>
  );
}
export function ModelSelector({ p, update }: { p: Profile; update: (patch: Partial<Profile>) => void }) {
  const [query, setQuery] = useState('');
  const models = allModels(p).filter((id) =>
    (id + ' ' + (p.aliases[id] || '')).toLowerCase().includes(query.toLowerCase()),
  );
  const starred = p.stars.includes(p.model);
  const known = capability(p);
  return (
    <>
      <div className="pm-row">
        <label className="pm-grow">
          模型
          <input
            type="search"
            aria-label="搜索模型"
            placeholder="搜索模型或别名"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      <div className="pm-row">
        <select
          className="pm-grow"
          aria-label="模型"
          value={models.includes(p.model) ? p.model : ''}
          onChange={(e) => {
            update({ model: e.target.value });
            setQuery('');
          }}
        >
          <option disabled value="">
            {models.length ? '选择模型' : '未找到，可手动添加'}
          </option>
          {models.map((id) => (
            <option key={id} value={id}>
              {p.stars.includes(id) ? '★ ' : ''}
              {p.aliases[id] ? p.aliases[id] + ' · ' : ''}
              {id}
              {id === registry(p.provider).models[0]?.id ? ' · 推荐' : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!p.model}
          aria-label="收藏模型"
          aria-pressed={starred}
          onClick={() => update({ stars: starred ? p.stars.filter((x) => x !== p.model) : [...p.stars, p.model] })}
        >
          {starred ? '★' : '☆'}
        </button>
      </div>
      <Tags p={p} />
      <small>
        {known.context ? '上下文 ' + known.context.toLocaleString() + ' Token　' : ''}
        {known.tools === false ? '不支持工具调用' : known.tools === undefined ? '工具调用未验证' : ''}
        {known.images === false ? ' · 不支持图片输入' : known.images === undefined ? ' · 图片输入未验证' : ''}
      </small>
    </>
  );
}
export function TextModelSelect({ task = 'write' }: { task?: Task }) {
  const pm = useProviders();
  const c = pm.forTask(task);
  const profiles = pm.state.profiles.filter((p) => !registry(p.provider).audioOnly && connectionOf(p).enabled);
  if (!profiles.length)
    return (
      <button type="button" className="tiny-button" onClick={pm.setup}>
        {c.unavailable ? '补充模型密钥' : '配置写作模型'}
      </button>
    );
  const assigned = pm.state.advanced && pm.state.routes[task];
  return (
    <label className="text-model-quick-select">
      <span>{assigned ? '任务模型' : pm.state.books[pm.book] ? '本书模型' : '写作模型'}</span>
      <select
        aria-label="写作模型"
        title={c.model}
        value={JSON.stringify([c.profileId, c.model])}
        onChange={(e) => {
          if (e.target.value === 'settings') {
            pm.setup();
            return;
          }
          const [id, model] = JSON.parse(e.target.value);
          if (assigned) pm.change((s) => ({ ...s, routes: { ...s.routes, [task]: { id, model } } }));
          else pm.choose({ id, model }, 'current');
        }}
      >
        {!c.enabled && (
          <option disabled value={JSON.stringify([c.profileId, c.model])}>
            {c.unavailable ? '需补充密钥' : '选择模型'}
          </option>
        )}
        {profiles.map((p) => (
          <optgroup key={p.id} label={p.name}>
            {allModels(p, task).map((id) => (
              <option key={id} value={JSON.stringify([p.id, id])}>
                {p.name} · {p.aliases[id] || id}
              </option>
            ))}
          </optgroup>
        ))}
        <option value="settings">管理供应商…</option>
      </select>
    </label>
  );
}
