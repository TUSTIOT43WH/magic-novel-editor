'use client';
import { useEffect, useRef, useState } from 'react';
import { registry, urlBase } from '../../lib/providers/provider-registry';
import {
  catalog,
  custom,
  createService,
  isServiceAddress,
  saveService,
  serviceBase,
  serviceConnection,
} from '../../lib/providers/service-models';
import type { ServiceKind, ServiceModel } from '../../lib/providers/provider-types';
import { EmbeddingSettings } from '../embedding-settings';
import { ImageModelSettings } from '../image-model-settings';
import { useProviders } from './use-providers';
import { Logo } from './ModelSelector';

function ServiceDialog({ initial, close }: { initial: ServiceModel; close: (msg?: string) => void }) {
  const pm = useProviders();
  const ref = useRef<HTMLDialogElement>(null);
  const [p, set] = useState(initial);
  const [error, report] = useState('');
  const [cleared, alertKey] = useState(false);
  const { kind, provider } = p;
  const label = kind === 'embedding' ? 'Embedding' : '图片';
  const brand = registry(provider);
  const models = catalog[kind][provider];
  const [manual, enter] = useState(!models.includes(p.model));
  const base = serviceBase(kind, p.apiUrl);
  const [area, region] = useState(() =>
    provider === 'qwen' && base !== brand.urls[0] ? (base.includes('.ap-southeast-1.') ? 2 : 1) : 0,
  );
  const [workspace, space] = useState(() =>
    area && !base.includes('{') ? new URL(base).hostname.split('.')[0] : '',
  );
  const official = isServiceAddress(kind, provider, p.apiUrl);
  const shared = official
    ? pm.state.profiles.filter((x) => x.key && x.provider === provider && urlBase(x.url) === base)
    : [];
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  function patch(update: Partial<ServiceModel>) {
    report('');
    if (update.apiUrl !== undefined && update.apiUrl !== p.apiUrl) {
      if (p.apiKey) alertKey(true);
      update.apiKey = '';
    }
    set({ ...p, ...update });
  }
  function address(i: number, id: string) {
    region(i);
    space(id);
    patch({ apiUrl: brand.urls[i].replace('{WorkspaceId}', id) });
  }
  function save(active: boolean) {
    try {
      if (provider === 'qwen' && area && !/^[a-zA-Z0-9-]{1,80}$/.test(workspace))
        throw Error('请填写有效的业务空间 ID');
      pm.change((s) => saveService(s, p, active));
      close(active ? (kind === 'embedding' ? 'Embedding 连接已启用' : '图片连接已启用') : '配置已保存');
    } catch (e) {
      report(e instanceof Error ? e.message : '请核对连接设置');
    }
  }
  return (
    <dialog
      className="pm pm-dialog pm-service-dialog"
      aria-label={label + '供应商配置'}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="pm-row pm-head">
        <Logo id={provider} />
        <div className="pm-grow">
          <small>{label}模型</small>
          <h3>{provider === custom ? '自定义兼容接口' : brand.name}</h3>
        </div>
        {brand.keyUrl && (
          <a target="_blank" rel="noreferrer" href={brand.keyUrl}>
            获取 API Key ↗
          </a>
        )}
        <button onClick={() => close()} aria-label="关闭配置">
          ×
        </button>
      </div>
      <fieldset className="pm-body">
        {provider === 'qwen' && (
          <div className="pm-fields">
            <label>
              服务地域
              <select value={area} onChange={(e) => address(Number(e.target.value), '')}>
                {(kind === 'embedding' || area === 0) && <option value={0}>北京 · 默认兼容域名</option>}
                <option value={1}>北京 · 业务空间</option>
                <option value={2}>新加坡 · 业务空间</option>
              </select>
            </label>
            {area > 0 && (
              <label>
                业务空间 ID
                <input
                  value={workspace}
                  onChange={(e) => address(area, e.target.value.trim())}
                  placeholder="仅填写 WorkspaceId"
                />
              </label>
            )}
          </div>
        )}
        {provider === custom && (
          <label>
            {label} API 地址
            <input
              aria-label={label + ' API 地址'}
              value={p.apiUrl}
              onChange={(e) => patch({ apiUrl: e.target.value })}
              placeholder={kind === 'embedding' ? 'https://…/v1/embeddings' : 'https://…/v1/images/generations'}
              autoComplete="off"
            />
          </label>
        )}
        {models.length > 0 && (
          <label>
            选择模型
            <select
              aria-label={label + '预设模型'}
              value={manual ? '' : p.model}
              onChange={(e) => {
                enter(!e.target.value);
                patch({ model: e.target.value });
              }}
            >
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
              <option value="">手动填写模型或接入点 ID</option>
            </select>
          </label>
        )}
        {manual && (
          <label>
            模型名称
            <input
              aria-label={label + (kind === 'embedding' ? ' ' : '') + '模型名称'}
              value={p.model}
              onChange={(e) => patch({ model: e.target.value })}
              placeholder={provider === 'doubao' ? 'ep-… 或模型 ID' : '填写模型 ID'}
            />
          </label>
        )}
        <label>
          API Key
          <input
            aria-label={label + ' API Key'}
            type="password"
            autoComplete="new-password"
            value={p.apiKey}
            onChange={(e) => patch({ apiKey: e.target.value })}
            placeholder="粘贴该服务的 API Key"
          />
        </label>
        {cleared && !p.apiKey && <small>地址已变更，请重新输入密钥。</small>}
        {shared.length > 0 && (
          <div className="pm-row">
            {shared.map((x) => (
              <button key={x.id} onClick={() => patch({ apiKey: x.key })}>
                使用「{x.name}」的密钥
              </button>
            ))}
            <small>仅复制一次，不随文本配置更新。</small>
          </div>
        )}
        <label className="pm-check">
          <input type="checkbox" checked={p.remember} onChange={(e) => patch({ remember: e.target.checked })} />
          在本机记住密钥
        </label>
        <small>
          {p.remember
            ? '密钥以明文保存在当前浏览器，请勿在公共设备上勾选。'
            : '刷新后保留配置，需要重新输入密钥。'}{' '}
          保存不会发起模型请求。
        </small>
        <details>
          <summary>高级设置</summary>
          <label>
            配置名称
            <input value={p.name} maxLength={60} onChange={(e) => patch({ name: e.target.value })} />
          </label>
          {provider !== custom && (
            <small className="pm-service-address">
              接口地址　{base}
              {kind === 'embedding' ? '/embeddings' : '/images/generations'}
            </small>
          )}
          <small>
            {provider === custom ? '请使用可信的兼容接口。' : '使用第三方地址时，请另行添加自定义接口。'}
          </small>
        </details>
        {error && (
          <div role="alert" className="bad">
            {error}
          </div>
        )}
      </fieldset>
      <div className="pm-row pm-foot">
        <button onClick={() => close()}>取消</button>
        <span className="pm-grow" />
        <button onClick={() => save(false)}>仅保存</button>
        <button className="pm-main" onClick={() => save(true)}>
          保存并启用
        </button>
      </div>
    </dialog>
  );
}

export function ServiceSettings({ kind }: { kind: ServiceKind }) {
  const pm = useProviders();
  const { state, change } = pm;
  const [dialog, edit] = useState<ServiceModel>();
  const [deleting, confirm] = useState('');
  const [revision, bump] = useState(0);
  const [query, search] = useState('');
  const [notice, tell] = useState('');
  const list = state.services?.filter((p) => p.kind === kind) || [];
  const active = list.find((p) => p.id === state.selectedService?.[kind]);
  const connection = serviceConnection(state, kind);
  const embedding = kind === 'embedding';
  const title = embedding ? 'Embedding 模型设置' : '图片生成模型设置';
  const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const saved = list.filter((x) =>
    matches([x.name, x.model, registry(x.provider).english, registry(x.provider).name].join(' ')),
  );
  const available = Object.entries(catalog[kind]).filter(([id, models]) =>
    matches([id, registry(id).name, registry(id).english, ...models].join(' ')),
  );
  function select(p?: ServiceModel) {
    change((s) => ({ ...s, selectedService: { ...s.selectedService, [kind]: p?.id } }));
    tell(p ? '已切换到 ' + p.model : '已停用，配置仍保留');
  }
  function remove(p: ServiceModel) {
    change((s) => ({
      ...s,
      services: s.services?.filter((x) => x.id !== p.id),
      selectedService: active?.id === p.id ? { ...s.selectedService, [kind]: undefined } : s.selectedService,
    }));
    confirm('');
    tell('已删除该配置');
  }
  return (
    <div role="region" aria-label={title} className="pm-service">
      <div className="pm-row pm-active">
        {active && <Logo id={active.provider} />}
        <div className="pm-grow">
          <h3>
            {active
              ? active.name + ' · ' + active.model
              : embedding
                ? '为语义检索选择向量模型'
                : '为作品封面选择生图模型'}
          </h3>
          <small>
            {active
              ? connection.enabled
                ? '已启用 · ' + (active.remember && !pm.warning ? '本机已记住' : '本次会话')
                : '待补密钥或检查配置'
              : '选择下方供应商，使用预设模型或自定义接口。'}
          </small>
        </div>
        {active && (
          <>
            <button onClick={() => edit(active)}>编辑当前配置</button>
            <button onClick={() => select()}>停用</button>
          </>
        )}
      </div>
      {notice && (
        <div role="status" className="pm-service-notice">
          {notice}
        </div>
      )}
      {embedding ? (
        <EmbeddingSettings key={active?.id + String(revision)} value={connection} bookId={pm.book} />
      ) : (
        <ImageModelSettings key={active?.id + String(revision)} value={connection} />
      )}
      <div className="pm-row pm-toolbar">
        <input
          aria-label="搜索专用模型"
          placeholder="搜索供应商或模型"
          type="search"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      {saved.length > 0 && (
        <>
          <h4>已配置</h4>
          <div className="pm-cards">
            {saved.map((p) => (
              <article key={p.id} className={'pm-card ' + (active === p ? 'selected' : '')}>
                <div className="pm-row">
                  <Logo id={p.provider} />
                  <div className="pm-grow">
                    <b>{p.name}</b>
                    <span className="pm-name" title={p.model}>
                      {p.model}
                    </span>
                  </div>
                </div>
                <small>
                  {p.apiKey ? (p.remember && !pm.warning ? '本机已记住' : '本次会话') : '待补密钥'} ·{' '}
                  {new URL(p.apiUrl).hostname}
                </small>
                {deleting === p.id ? (
                  <div className="pm-row">
                    <small>删除这份配置和密钥？</small>
                    <button onClick={() => confirm('')}>取消</button>
                    <button className="bad" onClick={() => remove(p)}>
                      确认删除
                    </button>
                  </div>
                ) : (
                  <div className="pm-row pm-actions">
                    <button
                      disabled={active === p && connection.enabled}
                      onClick={() => (p.apiKey ? select(p) : edit(p))}
                    >
                      {!p.apiKey ? '补充密钥' : active === p ? '当前使用' : '切换'}
                    </button>
                    <button onClick={() => edit(p)}>编辑</button>
                    <button onClick={() => confirm(p.id)}>删除</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </>
      )}
      {available.length > 0 && (
        <>
          <h4>添加供应商</h4>
          <div className="pm-cards">
            {available.map(([id, models]) => {
              const name = id === custom ? '自定义接口' : registry(id).name;
              return (
                <button
                  className="pm-blank"
                  key={id}
                  aria-label={name}
                  onClick={() => edit(createService(kind, id))}
                >
                  <Logo id={id} />
                  <span className="pm-grow">
                    <b>{name}</b>
                    <small>{models[0] || (embedding ? 'Embeddings API' : 'Images API')}</small>
                  </span>
                  <small>＋</small>
                </button>
              );
            })}
          </div>
        </>
      )}
      {!available.length && !saved.length && <small>没有匹配的供应商或模型。</small>}
      {dialog && (
        <ServiceDialog
          initial={dialog}
          close={(msg) => {
            edit(undefined);
            if (msg) {
              bump((x) => x + 1);
              tell(msg);
              search('');
              confirm('');
            }
          }}
        />
      )}
    </div>
  );
}
