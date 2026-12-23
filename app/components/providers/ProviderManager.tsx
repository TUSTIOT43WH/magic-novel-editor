'use client';
import { useState } from 'react';
import { connectionOf, newProfile, presets, protocols, registry } from '../../lib/providers/provider-registry';
import { removeProfile } from '../../lib/providers/model-router';
import type { Profile } from '../../lib/providers/provider-types';
import { ProviderConfigDialog } from './ProviderConfigDialog';
import { ModelAssignment } from './ModelAssignment';
import { VoiceSettings } from './VoiceSettings';
import { Logo, Report, Tags } from './ModelSelector';
import { useProviders } from './use-providers';
import { ServiceSettings } from './ServiceSettings';
import './providers.css';

function status(p: Profile) {
  if (!connectionOf(p).enabled) return '待补密钥';
  if (p.test?.error)
    return /Key/.test(p.test.error)
      ? '密钥无效'
      : /模型不存在|无权/.test(p.test.error)
        ? '模型不可用'
        : '连接失败';
  return p.test ? '连接正常' : '已配置 · 未实测';
}
const tabs = ['供应商管理', '模型分配', 'Embedding 检索', '图片生成', '语音服务', '高级设置'];
const filters = {
  all: '全部',
  domestic: '国内',
  international: '海外',
  local: '本地',
  custom: '自定义',
  favorite: '已收藏',
};
export function ProviderManager() {
  const pm = useProviders();
  const { state, change } = pm;
  const { tab, open } = pm;
  const [dialog, edit] = useState<{ p?: Profile }>();
  const [query, search] = useState('');
  const [filter, show] = useState('all');
  const [more, menu] = useState('');
  const [deleting, confirm] = useState('');
  const active = state.profiles.find((p) => p.id === state.active);
  const match = (id: string, p?: Profile) => {
    const b = registry(id);
    return (
      (filter === 'all' || filter === b.region || (filter === 'favorite' && p?.favorite)) &&
      [id, b.name, b.english, p?.name, p?.model].join(' ').toLowerCase().includes(query.trim().toLowerCase())
    );
  };
  const saved = state.profiles
    .filter((p) => match(p.provider, p))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite));
  const others = presets.filter((b) => match(b.id) && !state.profiles.some((p) => p.provider === b.id));
  function move(from: string, to: string) {
    change((s) => {
      const list = [...s.profiles],
        i = list.findIndex((x) => x.id === from),
        j = list.findIndex((x) => x.id === to);
      if (i < 0 || j < 0 || i === j) return s;
      list.splice(j, 0, list.splice(i, 1)[0]);
      return { ...s, profiles: list };
    });
  }
  return (
    <section className="pm pm-manager text-model-settings" aria-label="模型与供应商">
      <div className="pm-row">
        <h2 className="pm-grow">模型与供应商</h2>
        {tab === '供应商管理' && (
          <button className="pm-main" onClick={() => edit({})}>
            ＋ 添加供应商
          </button>
        )}
      </div>
      <div className="pm-row pm-tabs">
        {tabs.map((name, i) => (
          <button key={i} aria-pressed={tab === name} onClick={() => open(name)}>
            {name === '语音服务' ? '桌宠与语音' : name}
          </button>
        ))}
      </div>
      {pm.warning && (
        <p role="alert" className="bad">
          {pm.warning}
        </p>
      )}
      {tab === '供应商管理' && (
        <>
          <div className="pm-row pm-active">
            {active ? (
              <>
                <Logo id={active.provider} />
                <div className="pm-grow">
                  <small>全局模型 · {status(active)}</small>
                  <h3>
                    {active.name}　{active.model}
                  </h3>
                </div>
                <Report result={active.test} />
                <button onClick={() => edit({ p: active })}>编辑</button>
              </>
            ) : (
              <div className="pm-grow">
                <h3>选择创作模型</h3>
                <small>选择下方供应商，填写密钥即可开始。未指定时沿用服务端环境配置。</small>
              </div>
            )}
          </div>
          {state.books[pm.book] && (
            <small>当前作品单独使用 {state.books[pm.book].model}，可在模型分配中恢复跟随。</small>
          )}
          <div className="pm-row pm-toolbar">
            <input
              type="search"
              aria-label="搜索供应商"
              placeholder="搜索供应商或模型"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {Object.entries(filters).map(([id, name]) => (
              <button key={id} aria-pressed={filter === id} onClick={() => show(id)}>
                {name}
              </button>
            ))}
          </div>
          {!!saved.length && (
            <div className="pm-cards">
              {saved.map((p) => {
                const current = p.id === state.active;
                return (
                  <article
                    key={p.id}
                    className={'pm-card' + (current ? ' selected' : '')}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('application/x-profile', p.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      move(e.dataTransfer.getData('application/x-profile'), p.id);
                    }}
                  >
                    <div className="pm-row">
                      <Logo id={p.provider} />
                      <b className="pm-grow">{p.name}</b>
                      <button
                        aria-label="收藏供应商"
                        aria-pressed={p.favorite}
                        onClick={() =>
                          change((s) => ({
                            ...s,
                            profiles: s.profiles.map((x) => (x.id === p.id ? { ...x, favorite: !x.favorite } : x)),
                          }))
                        }
                      >
                        {p.favorite ? '★' : '☆'}
                      </button>
                    </div>
                    <div className="pm-name" title={p.model}>
                      {p.aliases[p.model] || p.model}
                    </div>
                    <small>
                      {registry(p.provider).audioOnly ? '语音 API' : protocols[p.protocol]} · {status(p)}{' '}
                      {p.test && ' · ' + p.test.elapsed + ' ms'}
                    </small>
                    <Tags p={p} />
                    <div className="pm-row pm-actions">
                      {!registry(p.provider).audioOnly && (
                        <button
                          disabled={current || !connectionOf(p).enabled}
                          onClick={() => pm.choose({ id: p.id, model: p.model })}
                        >
                          {current ? '使用中' : '切换'}
                        </button>
                      )}
                      <button onClick={() => edit({ p })}>编辑</button>
                      <button
                        aria-label="更多操作"
                        onClick={() => {
                          menu(more === p.id ? '' : p.id);
                          confirm('');
                        }}
                      >
                        •••
                      </button>
                    </div>
                    {more === p.id && (
                      <div className="pm-row">
                        {deleting === p.id ? (
                          <>
                            <small>删除后相关任务将恢复默认，后续可能由其他服务计费。确认删除？</small>
                            <button onClick={() => confirm('')}>取消</button>
                            <button
                              className="bad"
                              onClick={() => {
                                change((s) => removeProfile(s, p.id));
                                menu('');
                              }}
                            >
                              确认删除
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => {
                                menu('');
                                edit({
                                  p: { ...p, id: crypto.randomUUID(), name: p.name + ' 副本', test: undefined },
                                });
                              }}
                            >
                              复制配置
                            </button>
                            <button className="bad" onClick={() => confirm(p.id)}>
                              删除配置
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          {others.length > 0 && (
            <>
              <h4>可添加的供应商</h4>
              <div className="pm-cards">
                {others.map((b) => (
                  <button
                    key={b.id}
                    className="pm-blank"
                    aria-label={b.name}
                    onClick={() => edit({ p: newProfile(b.id) })}
                  >
                    <Logo id={b.id} />
                    <span className="pm-grow">
                      <b>{b.name}</b>
                      <small>{b.models[0]?.id || b.english}</small>
                    </span>
                    <small>未配置 ＋</small>
                  </button>
                ))}
              </div>
            </>
          )}
          {!others.length && !saved.length && <p>没有匹配的供应商，试试其他名称或筛选条件。</p>}
        </>
      )}
      {tab === '模型分配' && <ModelAssignment />}
      {tab === 'Embedding 检索' && <ServiceSettings kind="embedding" />}
      {tab === '图片生成' && <ServiceSettings kind="image" />}
      {tab === '语音服务' && <VoiceSettings add={() => edit({ p: newProfile('speech') })} />}
      {tab === '高级设置' && (
        <div className="pm-stack">
          <h3>本机数据与请求</h3>
          <small>
            每个配置可独立决定是否记住密钥。切换地址或协议会清空待提交的密钥和附加请求头。移除本机密钥后，当前页面仍可使用，刷新后需重新输入。
          </small>
          <button
            onClick={() =>
              change((s) => ({
                ...s,
                services: s.services?.map((p) => ({ ...p, remember: false })),
                profiles: s.profiles.map((p) => ({ ...p, remember: false })),
              }))
            }
          >
            不再记住所有密钥
          </button>
          <button
            onClick={() => change((s) => ({ ...s, profiles: s.profiles.map((p) => ({ ...p, cache: [] })) }))}
          >
            清除模型列表缓存
          </button>
          <small>
            接口地址、协议、采样参数和超时可在每张卡片的「编辑 →
            高级设置」里调整。拖动已配置卡片可排序，收藏的配置优先显示。
          </small>
          {state.profiles.map((p) => (
            <button key={p.id} onClick={() => edit({ p })}>
              {p.name} · {p.remember ? '本机记住' : '本页密钥'} · 编辑
            </button>
          ))}
        </div>
      )}
      {dialog && <ProviderConfigDialog initial={dialog.p} close={() => edit(undefined)} />}
    </section>
  );
}
