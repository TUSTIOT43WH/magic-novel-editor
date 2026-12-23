'use client';
import { useEffect, useRef, useState } from 'react';
import {
  connectionOf,
  newProfile,
  presets,
  protocols,
  registry,
  trusted,
  validate,
} from '../../lib/providers/provider-registry';
import type { Profile, Protocol, TestReport, Tuning } from '../../lib/providers/provider-types';
import { useProviders } from './use-providers';
import { Logo, ModelSelector, Report } from './ModelSelector';

export function ProviderConfigDialog({ initial, close }: { initial?: Profile; close: () => void }) {
  const pm = useProviders();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, search] = useState('');
  const [draft, set] = useState(initial);
  const [note, notice] = useState('');
  const [error, fail] = useState('');
  const [busy, work] = useState('');
  const [stream, checkStream] = useState(false);
  const [tools, checkTools] = useState(false);
  const request = useRef<AbortController | null>(null);
  const [endpoint, selectEndpoint] = useState('');
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => {
      d.close();
      request.current?.abort();
    };
  }, []);
  const p = draft;
  const b = p && registry(p.provider);
  const editing = pm.state.profiles.some((x) => x.id === p?.id);
  function choose(id: string) {
    const item = newProfile(id);
    const count = pm.state.profiles.filter((x) => x.provider === id).length;
    if (count) item.name += ' ' + (count + 1);
    set(item);
    selectEndpoint(item.url);
    notice('');
    fail('');
  }
  function update(patch: Partial<Profile>) {
    if (!p) return;
    fail('');
    notice('');
    const next = { ...p, ...patch };
    if (['model', 'url', 'protocol', 'key', 'options'].some((k) => k in patch)) next.test = undefined;
    if (next.url !== p.url || next.protocol !== p.protocol) {
      next.key = '';
      next.cache = [];
      next.manual = [];
      next.stars = [];
      next.aliases = {};
      next.options = { ...next.options, headers: '', extra: '' };
      if (p.key || p.options.headers) notice('地址或协议已变更。请重新填写该地址的密钥与请求头。');
    }
    if (patch.key !== undefined) {
      next.needsKey = false;
      next.cache = [];
    }
    set(next);
  }
  function options(patch: Partial<Tuning>) {
    if (p) update({ options: { ...p.options, ...patch } });
  }
  function save(activate: boolean) {
    if (!p || busy) return;
    try {
      const item = {
        ...p,
        name: p.name.trim() || registry(p.provider).name,
        key: p.key.trim(),
        url: p.url.trim(),
        model: p.model.trim(),
      };
      validate(item);
      if (!item.name || item.name.length > 80) throw Error('配置名称最多 80 字');
      if (!registry(item.provider).audioOnly && !registry(item.provider).models.some((m) => m.id === item.model))
        item.manual = [...new Set([...(item.manual || []), item.model])];
      pm.save(item, activate);
      close();
    } catch (e) {
      fail(e instanceof Error && !(e instanceof TypeError) ? e.message : '请检查配置格式');
    }
  }
  async function run(action: 'test' | 'list') {
    if (!p || busy) return;
    try {
      validate(p, action === 'list');
    } catch (e) {
      fail(e instanceof Error && !(e instanceof TypeError) ? e.message : '请检查接口地址');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    notice('');
    fail('');
    work(action);
    try {
      const r = await fetch('/api/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ action, connection: connectionOf(p), stream, tools }),
      });
      const data = (await r.json()) as { models?: string[]; report?: TestReport; error?: string };
      if (!r.ok || data.error) throw Error(data.error || '连接失败');
      if (action === 'test' && !data.report) throw Error('未收到测试报告');
      const next = {
        ...p,
        cache: data.models || p.cache,
        test: data.report || p.test,
        model: p.model || data.models?.[0] || '',
      };
      set(next);
      if (action === 'list') notice('已读取 ' + data.models?.length + ' 个模型。保存配置后可复用此列表。');
      if (
        editing &&
        initial &&
        p.key === initial.key &&
        p.model === initial.model &&
        p.protocol === initial.protocol &&
        p.url === initial.url &&
        p.options === initial.options
      )
        pm.change((s) => ({
          ...s,
          profiles: s.profiles.map((x) =>
            x.id === p.id && x.key === p.key && x.model === p.model && x.url === p.url
              ? { ...x, cache: next.cache, test: next.test }
              : x,
          ),
        }));
    } catch (e) {
      if (!controller.signal.aborted)
        fail(e instanceof Error && e.constructor === Error ? e.message : '网络连接失败，请检查本地服务');
    } finally {
      work('');
    }
  }
  const addresses = b?.urls || [];
  const template =
    endpoint || addresses.find((x) => x.includes('{') && p?.url.endsWith(x.split('}')[1])) || p?.url || '';
  return (
    <dialog
      ref={dialog}
      className="pm-dialog pm"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label="供应商配置"
    >
      <div className="pm-row pm-head">
        {p && <Logo id={p.provider} />}
        <h3 className="pm-grow">{b ? b.name : '添加供应商'}</h3>
        {p && !initial && (
          <button
            onClick={() => {
              set(undefined);
              search('');
            }}
          >
            重新选择
          </button>
        )}
        <button aria-label="关闭配置" onClick={close}>
          ×
        </button>
      </div>
      {!p || !b ? (
        <div className="pm-body">
          <input
            aria-label="查找供应商"
            placeholder="搜索名称，如千问、GPT 或本地模型"
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {(['domestic', 'international', 'local', 'custom'] as const).map((region, i) => {
            const list = presets.filter(
              (x) =>
                x.region === region &&
                (x.name + x.english + x.id + (i === 2 ? '本地' : ''))
                  .toLowerCase()
                  .includes(query.trim().toLowerCase()),
            );
            return list.length ? (
              <div key={region}>
                <h4>{['国内供应商', '海外供应商', '本地服务', '自定义接口'][i]}</h4>
                <div className="pm-grid">
                  {list.map((x) => (
                    <button key={x.id} onClick={() => choose(x.id)}>
                      <Logo id={x.id} />
                      {x.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : null;
          })}
        </div>
      ) : (
        <>
          <fieldset className="pm-body" disabled={!!busy}>
            <small>
              {b.note}　
              <a href={b.docs} target="_blank" rel="noreferrer">
                官方文档 ↗
              </a>
            </small>
            {b.workspace && (
              <label>
                服务地域
                <select
                  aria-label="服务地域"
                  value={
                    addresses.find(
                      (x) => x === template || (x.includes('{') && template.endsWith(x.split('}')[1])),
                    ) || ''
                  }
                  onChange={(e) => {
                    selectEndpoint(e.target.value);
                    update({ url: e.target.value });
                  }}
                >
                  <option value="" disabled>
                    自定义地址
                  </option>
                  {addresses.map((url, i) => (
                    <option value={url} key={url}>
                      {['北京 · 兼容地址', '北京 · 业务空间', '新加坡 · 业务空间'][i]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {b.workspace && template.includes('{') && (
              <label>
                业务空间 ID
                <input
                  placeholder="填写 WorkspaceId"
                  value={p.url.includes('{') ? '' : p.url.split('//')[1]?.split('.')[0] || ''}
                  onChange={(e) =>
                    update({
                      url: template.replace(
                        '{WorkspaceId}',
                        e.target.value.trim().replace(/[^\da-z-]/gi, '') || '{WorkspaceId}',
                      ),
                    })
                  }
                />
              </label>
            )}
            {b.region === 'custom' && (
              <label>
                API Base URL
                <input
                  type="url"
                  value={p.url}
                  placeholder="https://…/v1"
                  onChange={(e) => update({ url: e.target.value })}
                />
              </label>
            )}
            <div>
              <div className="pm-row">
                <label htmlFor="pm-key" className="pm-grow">
                  API Key {b.auth === 'optional' ? '（可选）' : ''}
                </label>
                {b.keyUrl && (
                  <a href={b.keyUrl} target="_blank" rel="noreferrer">
                    获取 API Key ↗
                  </a>
                )}
              </div>
              <input
                id="pm-key"
                aria-label="API Key"
                autoComplete="new-password"
                type="password"
                value={p.key}
                placeholder="粘贴此配置的密钥"
                onChange={(e) => update({ key: e.target.value })}
              />
            </div>
            {b.region !== 'custom' && !trusted(p.provider, p.url) && (
              <strong className="bad">当前地址不属于官方预设。请求将发送到 {p.url}</strong>
            )}
            {b.audioOnly ? (
              <>
                <label>
                  语音用途
                  <select
                    aria-label="语音用途"
                    value={p.audioKind}
                    onChange={(e) => update({ audioKind: e.target.value as Profile['audioKind'] })}
                  >
                    <option value="stt">语音识别 · 录音转文字</option>
                    <option value="tts">语音合成 · 文字转语音</option>
                  </select>
                </label>
                <small>保存后在「语音服务」中选用并测试。识别与合成使用不同模型时，可各添加一份配置。</small>
                <label>
                  语音模型 ID
                  <input
                    aria-label="语音模型 ID"
                    value={p.model}
                    onChange={(e) => update({ model: e.target.value })}
                  />
                </label>
              </>
            ) : (
              <>
                {p.protocol !== b.protocol &&
                  !b.paths?.[p.protocol] &&
                  !b.models.some((m) => m.id === p.model && m.protocol === p.protocol) &&
                  b.region !== 'custom' && (
                    <small className="bad">当前改用 {protocols[p.protocol]}，请确认服务商支持此接口。</small>
                  )}
                <ModelSelector p={p} update={update} />
                <div className="pm-row">
                  {b.list && (
                    <button onClick={() => run('list')}>{busy === 'list' ? '正在获取…' : '刷新模型列表'}</button>
                  )}
                  <button
                    onClick={() => {
                      const details = dialog.current?.querySelector('details');
                      if (details) {
                        details.open = true;
                        details.querySelector<HTMLInputElement>('[aria-label="手动模型 ID"]')?.focus();
                      }
                    }}
                  >
                    手动添加模型
                  </button>
                </div>
              </>
            )}
            <label className="pm-check">
              <input
                type="checkbox"
                checked={p.remember}
                onChange={(e) => update({ remember: e.target.checked })}
              />
              在本机记住密钥、附加参数和模型缓存
            </label>
            <small>
              {p.remember
                ? '将明文保存在此浏览器，同源脚本和能使用此浏览器的人可能读取。仅在私人设备勾选。'
                : '密钥和附加参数仅在本页使用，刷新后需要重新填写。'}
            </small>
            <details open={(b.region === 'custom' && !b.audioOnly) || undefined}>
              <summary>高级设置</summary>
              <div className="pm-fields">
                <label>
                  配置名称
                  <input value={p.name} maxLength={80} onChange={(e) => update({ name: e.target.value })} />
                </label>
                {b.region !== 'custom' && (
                  <label>
                    API Base URL
                    <input
                      value={p.url}
                      disabled={b.region === 'local'}
                      onChange={(e) => update({ url: e.target.value })}
                    />
                  </label>
                )}
                {!b.audioOnly && (
                  <>
                    <label>
                      接口协议
                      <select
                        value={p.protocol}
                        onChange={(e) => update({ protocol: e.target.value as Protocol })}
                      >
                        {Object.entries(protocols).map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      手动模型 ID
                      <input
                        aria-label="手动模型 ID"
                        value={p.model}
                        onChange={(e) => update({ model: e.target.value })}
                      />
                    </label>
                    <label>
                      当前模型别名
                      <input
                        disabled={!p.model}
                        value={p.aliases[p.model] || ''}
                        onChange={(e) => update({ aliases: { ...p.aliases, [p.model]: e.target.value } })}
                      />
                    </label>
                    <label className="pm-check">
                      <input
                        type="checkbox"
                        checked={p.options.stream}
                        onChange={(e) => options({ stream: e.target.checked })}
                      />
                      流式输出
                    </label>
                  </>
                )}
                {(['timeout', 'maxTokens', 'temperature', 'topP'] as const).map((key, i) =>
                  b.audioOnly && i ? null : (
                    <label key={key}>
                      {['超时（秒）', '最大输出 Token', 'Temperature', 'Top P'][i]}
                      <input
                        type="number"
                        min={[1, 1, 0, 0][i]}
                        max={[600, 1000000, 2, 1][i]}
                        step={i < 2 ? 1 : 0.05}
                        value={p.options[key] ?? ''}
                        placeholder="按任务默认"
                        onChange={(e) => options({ [key]: e.target.value ? Number(e.target.value) : undefined })}
                      />
                    </label>
                  ),
                )}
                <label>
                  自定义请求头 · JSON
                  <textarea
                    value={p.options.headers}
                    placeholder='{"X-Client":"writer"}'
                    onChange={(e) => options({ headers: e.target.value })}
                  />
                </label>
                {!b.audioOnly && (
                  <label>
                    兼容参数 · JSON
                    <textarea
                      value={p.options.extra}
                      placeholder='{"seed":42}'
                      onChange={(e) => options({ extra: e.target.value })}
                    />
                  </label>
                )}
              </div>
            </details>
            {!b.audioOnly && (
              <>
                <div className="pm-row">
                  <label className="pm-check">
                    <input type="checkbox" checked={stream} onChange={(e) => checkStream(e.target.checked)} />
                    加测流式
                  </label>
                  <label className="pm-check">
                    <input type="checkbox" checked={tools} onChange={(e) => checkTools(e.target.checked)} />
                    加测工具调用
                  </label>
                </div>
                <small>测试仅发送短提示，可能产生少量 API 费用。勾选加测项会增加请求次数。</small>
                <Report result={p.test} />
              </>
            )}
            {note && <small role="status">{note}</small>}
            {error && (
              <strong className="bad" role="alert">
                {error}
              </strong>
            )}
          </fieldset>
          <div className="pm-row pm-foot">
            {!b.audioOnly && (
              <button disabled={!!busy} onClick={() => run('test')}>
                {busy === 'test' ? '测试中…' : '测试连接'}
              </button>
            )}
            <span className="pm-grow" />
            <button disabled={!!busy} onClick={() => save(false)}>
              保存
            </button>
            {!b.audioOnly && (
              <button className="pm-main" disabled={!!busy} onClick={() => save(true)}>
                保存并启用
              </button>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}
