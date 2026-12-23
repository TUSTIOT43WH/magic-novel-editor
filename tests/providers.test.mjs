import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isolated } from './provider-loader.mjs';
const root = '../app/lib/providers/';
const r = isolated(root + 'provider-registry.ts');
const store = isolated(root + 'provider-storage.ts');
const router = isolated(root + 'model-router.ts');
const tools = isolated(root + 'provider-tools.ts');
const client = isolated(root + 'provider-client.ts');
const profile = (brand = 'deepseek', patch = {}) => ({
  ...r.newProfile(brand),
  key: 'private-test-key',
  ...patch,
});
const post = (data, host = 'localhost') =>
  new Request('http://' + host + '/api/generate', { method: 'POST', body: JSON.stringify(data) });
const generate = (fetcher) => isolated('../app/api/generate/route.ts', fetcher).POST;
const api = (fetcher) => isolated('../app/api/providers/route.ts', fetcher).POST;
const sse = (events) =>
  new Response(events.map((x) => 'data: ' + JSON.stringify(x) + '\n\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
function memory() {
  const data = new Map();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
    values: () => [...data.values()].join(' '),
  };
}
test('旧版两套连接完整迁移，密钥按配置选择是否持久化', () => {
  const storage = memory();
  storage.setItem(
    'mojing-local-model-connection-v1',
    JSON.stringify({ apiUrl: 'https://relay.invalid/v1/responses', apiKey: 'old-secret-key', model: 'demo' }),
  );
  storage.setItem(
    'mojing-local-text-models-v2',
    JSON.stringify({ activeId: 'deepseek', keys: { deepseek: 'secret1', kimi: 'secret2' } }),
  );
  const state = store.loadPreferences(storage);
  assert.equal(state.profiles.length, 3);
  assert.equal(router.route(state, 'a', 'summary').apiKey, 'secret1');
  assert.equal(state.profiles.at(-1).provider, 'custom-responses');
  store.persist(
    {
      ...state,
      profiles: state.profiles.map((p) => ({
        ...p,
        remember: false,
        options: { ...p.options, headers: '{"X-Test":"private"}' },
      })),
    },
    storage,
  );
  assert.doesNotMatch(storage.values(), /secret|private/);
  assert.ok(router.route(store.loadPreferences(storage), 'a', 'summary').unavailable);
});
test('同一供应商多账号、作品覆盖、任务覆盖、切换快照和公开工具元数据', () => {
  const a = profile(),
    b = profile('deepseek', { key: 'account-b-secret', model: 'deepseek-v4-pro', stars: ['deepseek-v4-pro'] });
  let s = { ...store.defaults(), profiles: [a, b], active: a.id };
  const snapshot = router.route(s, 'a', 'write');
  s = tools.switch_active_provider(s, b.id, 'a');
  assert.equal(snapshot.apiKey, a.key);
  assert.equal(router.route(s, 'b', 'write').apiKey, b.key);
  s = router.selectProfile(s, a, 'a');
  assert.equal(router.route(s, 'a', 'assistant').apiKey, a.key);
  const command = tools.command(s, 'a', '把审校模型换成我收藏的长上下文模型。');
  assert.equal(command.items.length, 1);
  assert.equal(command.task, 'audit');
  s = tools.set_task_model(s, command.task, command.items[0]);
  assert.equal(router.route(s, 'a', 'audit').apiKey, b.key);
  assert.equal(tools.command(s, 'a', '以后章节总结用便宜一点的模型。').task, 'summary');
  assert.match(tools.command(s, 'a', '现在用的是什么模型？').message, /deepseek-flash/);
  assert.doesNotMatch(
    JSON.stringify([
      tools.list_available_models(s),
      tools.get_active_model(s, 'a'),
      tools.list_configured_providers(s),
      command,
    ]),
    /private|secret|headers|apiKey|apiUrl/,
  );
  assert.throws(() => tools.switch_active_model(s, { id: 'missing', model: 'fake' }, 'a'));
  assert.equal(router.route(router.removeProfile(s, a.id), 'a', 'write').apiKey, b.key);
});
test('按协议和型号判定能力，手动模型不继承图文权限', () => {
  assert.equal(new Set(r.presets.map((x) => x.id)).size, r.presets.length);
  for (const b of r.presets.filter((p) => p.region === 'domestic' || p.region === 'international')) {
    const p = profile(b.id);
    r.validate(p);
    assert.ok(client.resolveConnection(post({}), r.connectionOf(p)).endpoint.startsWith('https://'));
  }
  const p = profile();
  assert.equal(r.capability(p).images, true);
  assert.equal(r.capability(p, 'deepseek-v4-pro').images, false);
  assert.equal(r.capability({ ...p, protocol: 'responses' }).images, true);
  assert.equal(r.capability({ ...profile('qwen'), protocol: 'responses' }).images, undefined);
  assert.equal(r.capability(p, 'unknown').tools, undefined);
});
test('拒绝错误预设、重定向目标、内网和转发头；仅本机能调用本机服务', () => {
  const c = r.connectionOf(profile());
  const req = post({});
  for (const apiUrl of [
    'https://evil.invalid/v1',
    'https://api.deepseek.com.evil.invalid',
    'http://127.0.0.1',
    'https://user:pw@api.deepseek.com',
    'https://api.deepseek.com/?key=123',
  ])
    assert.throws(() => client.resolveConnection(req, { ...c, apiUrl }));
  for (const apiUrl of [
    'http://localhost:3000',
    'https://127.0.0.1',
    'https://169.254.169.254',
    'https://[::1]',
    'https://metadata.google.internal',
  ])
    assert.throws(() =>
      client.resolveConnection(req, { ...c, provider: 'custom-chat', presetId: undefined, apiUrl }),
    );
  const local = r.connectionOf(profile('ollama', { key: '' }));
  assert.throws(() => client.resolveConnection(post({}, 'cloud.invalid'), local));
  assert.equal(client.resolveConnection(req, local).headers.Authorization, undefined);
  assert.throws(() =>
    client.resolveConnection(req, { ...c, options: { ...c.options, headers: '{"X-Forwarded-Host":"redirect"}' } }),
  );
  assert.throws(() =>
    client.resolveConnection(req, { ...c, options: { ...c.options, extra: '{"model":"other"}' } }),
  );
});
for (const protocol of ['chat', 'responses', 'anthropic']) {
  test(protocol + ' 真实请求适配，目录失败不阻断生成，SSE 与工具检查独立', async () => {
    const p = profile('custom-' + protocol, { url: 'https://model.invalid/v1', model: 'demo' });
    const connection = r.connectionOf(p);
    let count = 0;
    const result = await api(async (url, init) => {
      count++;
      assert.equal(init.redirect, 'manual');
      if (url.endsWith('/models')) return Response.json({}, { status: 403 });
      assert.equal(
        new Headers(init.headers).get(protocol === 'anthropic' ? 'x-api-key' : 'authorization'),
        (protocol === 'anthropic' ? '' : 'Bearer ') + p.key,
      );
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'demo');
      assert.ok((body.max_tokens || body.max_output_tokens) <= 96);
      if (body.stream)
        return sse(
          protocol === 'anthropic'
            ? [{ type: 'content_block_delta', delta: { text: 'OK' } }, { type: 'message_stop' }]
            : protocol === 'responses'
              ? [{ type: 'response.output_text.delta', delta: 'OK' }, { type: 'response.completed' }]
              : [{ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }],
        );
      if (body.tools) {
        const fn = { name: 'check_connection', arguments: '{"code":"OK"}' };
        return Response.json(
          protocol === 'anthropic'
            ? { content: [{ type: 'tool_use', name: fn.name, input: { code: 'OK' } }] }
            : protocol === 'responses'
              ? { output: [{ type: 'function_call', ...fn }] }
              : { choices: [{ message: { tool_calls: [{ function: fn }] } }] },
        );
      }
      return Response.json(
        protocol === 'anthropic'
          ? { content: [{ type: 'text', text: 'OK' }] }
          : protocol === 'responses'
            ? { output_text: 'OK' }
            : { choices: [{ message: { content: 'OK' } }] },
      );
    })(post({ action: 'test', connection, stream: true, tools: true }));
    const { report } = await result.json();
    assert.equal(count, 4);
    assert.equal(report.error, undefined);
    assert.match(report.list, /失败/);
    assert.equal(report.tools, '通过');
    assert.equal(report.stream, '通过');
    assert.ok(report.firstToken >= 0);
  });
}
test('真实网关对高级参数、非流式选择和上下文隔离生效', async () => {
  const p = profile();
  const conn = r.connectionOf(
    {
      ...p,
      options: {
        ...p.options,
        stream: false,
        maxTokens: 778,
        temperature: 0.5,
        topP: 0.8,
        headers: '{"X-Demo":"yes"}',
        extra: '{"seed":42}',
      },
    },
    'deepseek-v4-pro',
  );
  const result = await generate(async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    assert.equal(body.model, 'deepseek-v4-pro');
    assert.equal(body.stream, false);
    assert.equal(body.max_tokens, 778);
    assert.equal(body.temperature, 0.5);
    assert.equal(body.top_p, 0.8);
    assert.equal(body.seed, 42);
    assert.equal(init.headers['X-Demo'], 'yes');
    assert.doesNotMatch(init.body, /private-test-key/);
    return Response.json({ choices: [{ message: { content: '正文' } }] });
  })(post({ connection: conn, vibe: '测试' }));
  assert.equal((await result.json()).content, '正文');
});
test('Responses 工具历史回放和流式函数输出还原', async () => {
  const c = r.connectionOf(profile('custom-responses', { url: 'https://model.invalid/v1', model: 'demo' }));
  const fn = { name: 'search_chapters', arguments: '{"query":"雪"}' };
  const messages = [
    { role: 'user', content: '查书' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'prev', type: 'function', function: fn }] },
    { role: 'tool', content: '片段', tool_call_id: 'prev' },
  ];
  const res = await generate(async (url, init) => {
    const b = JSON.parse(init.body);
    assert.equal(b.tools.length, 7);
    assert.equal(b.input[1].type, 'function_call');
    assert.equal(b.input[2].call_id, 'prev');
    assert.equal(b.input[2].type, 'function_call_output');
    return sse([
      { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'new', ...fn } },
      { type: 'response.completed' },
    ]);
  })(post({ connection: c, task: 'assistant', tools: [{}], messages }));
  assert.equal(JSON.parse((await res.text()).trim()).toolCalls[0].id, 'new');
});
test('测试错误不回显密钥，空输出不冒充成功', async () => {
  for (const [code, msg, expect] of [
    [401, 'invalid', /Key/],
    [403, 'permission', /无权/],
    [429, 'quota', /频率/],
    [429, 'insufficient_quota', /额度/],
    [404, 'model not found', /模型/],
    [200, '', /未返回/],
  ]) {
    const result = await api(async () => Response.json({ message: msg + ' private-test-key' }, { status: code }))(
      post({ action: 'test', connection: r.connectionOf(profile()) }),
    );
    const data = await result.json();
    assert.match(data.report.error, expect);
    assert.doesNotMatch(JSON.stringify(data), /private-test-key/);
  }
});

test('模型回显的密钥在跨流式分片时仍被拦截，重定向不转发', async () => {
  const c = r.connectionOf(profile());
  const response = await generate(async () =>
    sse([
      { choices: [{ delta: { content: '测试private-test-' } }] },
      { choices: [{ delta: { content: 'key完成' }, finish_reason: 'stop' }] },
    ]),
  )(post({ connection: c }));
  assert.equal(await response.text(), '测试[已隐藏]完成');
  let n = 0;
  const redirect = await generate(async (url, init) => {
    n++;
    assert.equal(init.redirect, 'manual');
    return Response.redirect('https://other.invalid/', 307);
  })(post({ connection: c }));
  assert.match((await redirect.json()).error, /重定向/);
  assert.equal(n, 1);
});
test('语音接口只复用已授权的语音型号，分别发送表单和音频请求', async () => {
  const p = profile('gpt');
  const tts = 'gpt-4o-mini-tts';
  for (const mode of ['stt', 'tts']) {
    const model = mode === 'stt' ? 'gpt-transcribe' : tts;
    const connection = r.connectionOf(p, model);
    const body = new FormData();
    body.set('connection', JSON.stringify(connection));
    body.set('mode', mode);
    body.set('file', new Blob(['sample'], { type: 'audio/webm' }));
    body.set('language', 'zh-CN');
    body.set('text', '测试朗读');
    body.set('speed', '1.2');
    const action = isolated('../app/api/providers/audio/route.ts', async (url, init) => {
      assert.equal(init.headers.get('authorization'), 'Bearer ' + p.key);
      if (mode === 'stt') {
        assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
        assert.equal(init.headers.has('content-type'), false);
        assert.equal(init.body.get('model'), model);
        assert.deepEqual(init.body.getAll('languages[]'), ['zh']);
        assert.equal(init.body.has('language'), false);
        assert.equal(init.body.has('connection'), false);
        return Response.json({ text: '你好' });
      }
      assert.equal(url, 'https://api.openai.com/v1/audio/speech');
      const data = JSON.parse(init.body);
      assert.equal(data.input, '测试朗读');
      assert.equal(data.speed, 1.2);
      assert.equal(data.model, model);
      assert.equal(data.voice, 'alloy');
      assert.doesNotMatch(init.body, /private-test-key/);
      return new Response('sample', { headers: { 'content-type': 'audio/mpeg' } });
    }).POST;
    const result = await action(new Request('http://localhost/api/providers/audio', { method: 'POST', body }));
    assert.equal(result.status, 200);
    if (mode === 'stt') assert.equal((await result.json()).text, '你好');
    else assert.equal(await result.text(), 'sample');
    body.set('connection', JSON.stringify({ ...connection, apiUrl: 'https://other.invalid/v1' }));
    assert.equal(
      (await action(new Request('http://localhost/api/providers/audio', { method: 'POST', body }))).status,
      400,
    );
  }
});
test('无前端配置沿用服务端设置，未记住的账号不能静默退回服务器密钥', async () => {
  const env = {
    AI_API_URL: 'https://model.invalid/v1',
    AI_MODEL: 'server-model',
    AI_API_KEY: 'private-server-key',
  };
  let hits = 0;
  const action = isolated(
    '../app/api/generate/route.ts',
    async (url, init) => {
      hits++;
      assert.equal(url, env.AI_API_URL + '/chat/completions');
      assert.equal(JSON.parse(init.body).model, env.AI_MODEL);
      return Response.json({ choices: [{ message: { content: '测试' } }] });
    },
    env,
  ).POST;
  assert.equal((await action(post({}))).status, 200);
  assert.equal(
    (await action(post({ connection: { ...r.connectionOf(profile()), apiKey: '', unavailable: true } }))).status,
    400,
  );
  assert.equal(hits, 1);
});

test('自定义语音用途隔离，配置用途改变后不会误发录音或文字', async () => {
  const p = profile('speech', { url: 'https://speech.invalid/v1', model: 'voice1', audioKind: 'tts' });
  r.validate(p);
  assert.deepEqual(r.allModels(p, 'stt'), []);
  assert.deepEqual(r.allModels(p, 'tts'), ['voice1']);
  assert.deepEqual(r.allModels(p, 'write'), []);
  assert.throws(() => r.validate({ ...p, url: p.url + '/audio/transcriptions' }), /语音用途/);
  const t = { id: p.id, model: p.model };
  const s = { ...store.defaults(), profiles: [p], routes: { stt: t } };
  const rejected = router.route(s, 'book', 'stt');
  assert.equal(rejected.unavailable, true);
  assert.equal(rejected.apiKey, '');
  const form = new FormData();
  form.set('connection', JSON.stringify(r.connectionOf(p)));
  form.set('mode', 'stt');
  form.set('file', new Blob(['example'], { type: 'audio/webm' }));
  let called = false;
  const handle = isolated('../app/api/providers/audio/route.ts', async () => {
    called = true;
    return Response.json({ text: 'unexpected' });
  }).POST;
  assert.equal(
    (await handle(new Request('http://localhost/api/providers/audio', { method: 'POST', body: form }))).status,
    400,
  );
  assert.equal(called, false);
});
test('不同服务分别记住四个音色，删除账号后清理其绑定', () => {
  const p = profile('gpt'),
    t = { id: p.id, model: r.allModels(p, 'tts')[0] };
  let s = { ...store.defaults(), profiles: [p] };
  const browser = ['甲', '乙', '丙', '丁'],
    cloud = ['ash', 'alloy', 'coral', 'echo'];
  s.voice.voices = browser;
  s = router.assignTask(s, 'tts', t);
  assert.deepEqual(s.voice.voices, ['', '', '', '']);
  s.voice.voices = cloud;
  s = router.assignTask(s, 'tts');
  assert.deepEqual(s.voice.voices, browser);
  const mem = memory();
  store.persist(s, mem);
  s = router.assignTask(store.loadPreferences(mem), 'tts', t);
  assert.deepEqual(s.voice.voices, cloud);
  s = router.removeProfile(s, p.id);
  assert.deepEqual(s.voice.voices, browser);
  assert.equal(s.routes.tts, undefined);
  assert.deepEqual(s.voice.bindings, {});
});
test('硅基流动复用已有密钥，朗读按模型指定音色，禁止跨服务混用', async () => {
  const p = profile('siliconflow'),
    model = 'FunAudioLLM/CosyVoice2-0.5B';
  assert.deepEqual(r.allModels(p, 'tts'), [model]);
  assert.ok(!r.allModels(p, 'write').includes(model));
  const form = new FormData();
  form.set('connection', JSON.stringify(r.connectionOf(p, model)));
  form.set('text', '星空下的故事');
  form.set('mode', 'tts');
  form.set('speed', '1');
  let count = 0;
  const handle = isolated('../app/api/providers/audio/route.ts', async (url, init) => {
    count++;
    assert.equal(url, 'https://api.siliconflow.cn/v1/audio/speech');
    assert.equal(JSON.parse(init.body).voice, model + ':claire');
    assert.equal(init.headers.get('authorization'), 'Bearer ' + p.key);
    return new Response('audio', { headers: { 'content-type': 'audio/mpeg' } });
  }).POST;
  const req = () => handle(new Request('http://localhost/api/providers/audio', { method: 'POST', body: form }));
  assert.equal((await req()).status, 200);
  form.set('voice', 'alloy');
  assert.equal((await req()).status, 400);
  assert.equal(count, 1);
});

test('DeepSeek 三种官方协议实际路径、鉴权和非思考参数分别映射', async () => {
  for (const [protocol, path] of Object.entries({
    chat: '/chat/completions',
    responses: '/responses',
    anthropic: '/anthropic/v1/messages',
  })) {
    const p = profile('deepseek', { protocol });
    const c = r.connectionOf(p);
    const res = await generate(async (url, init) => {
      assert.equal(url, 'https://api.deepseek.com' + path);
      const h = new Headers(init.headers);
      const key = protocol === 'anthropic' ? 'x-api-key' : 'authorization';
      assert.equal(h.get(key), protocol === 'anthropic' ? p.key : 'Bearer ' + p.key);
      const payload = JSON.parse(init.body);
      if (protocol === 'responses') assert.equal(payload.reasoning.effort, 'none');
      else assert.equal(payload.thinking.type, 'disabled');
      return Response.json(
        protocol === 'chat'
          ? { choices: [{ message: { content: '正文' } }] }
          : protocol === 'anthropic'
            ? { content: [{ type: 'text', text: '正文' }] }
            : { output_text: '正文' },
      );
    })(post({ connection: c, vibe: '雨中' }));
    assert.equal((await res.json()).content, '正文');
    assert.equal(client.resolveConnection(post({}), c).base, 'https://api.deepseek.com');
  }
});
test('DeepSeek 语音接收单声道 PCM WAV，专用接口不传文本模型和推理参数', async () => {
  const { pcmWave } = isolated(root + 'voice-client.ts');
  const wave = pcmWave(new Float32Array([-1, 0, 1]));
  const view = new DataView(await wave.arrayBuffer());
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 6);
  assert.equal(view.getInt16(44, true), -32768);
  assert.equal(view.getInt16(48, true), 32767);
  const p = profile('deepseek', { protocol: 'anthropic' });
  for (const mode of ['stt', 'tts']) {
    const form = new FormData();
    form.set('mode', mode);
    form.set('connection', JSON.stringify(r.connectionOf(p, r.allModels(p, mode)[0])));
    form.set('file', wave);
    form.set('text', '朗读');
    form.set('speed', '1.2');
    form.set('voice', 'tide');
    const action = isolated('../app/api/providers/audio/route.ts', async (url, init) => {
      assert.equal(init.headers.get('Authorization'), 'Bearer ' + p.key);
      assert.equal(init.headers.has('x-api-key'), false);
      if (mode === 'stt') {
        assert.equal(url, 'https://api.deepseek.com/v1/tools/asr');
        assert.deepEqual([...init.body.keys()], ['file']);
        assert.equal(init.body.get('file').name, 'speech.wav');
        return Response.json({ text: '转写' });
      }
      assert.equal(url, 'https://api.deepseek.com/v1/tools/tts');
      assert.deepEqual(JSON.parse(init.body), { text: '朗读', voice_id: 'tide', format: 'wav' });
      return new Response(wave);
    }).POST;
    const response = await action(
      new Request('http://localhost/api/providers/audio', { method: 'POST', body: form }),
    );
    assert.equal(response.status, 200);
    if (mode === 'stt') assert.equal((await response.json()).text, '转写');
    else assert.equal(response.headers.get('content-type'), 'audio/wav');
  }
});

test('自定义模型只有当前实测通过的能力会出现在标签中', () => {
  const p = profile('custom-chat', {
    url: 'https://custom.invalid/v1',
    model: 'my-model',
    test: { model: 'my-model', stream: '通过', tools: '请求超时' },
  });
  assert.equal(r.capability(p).stream, true);
  assert.equal(r.capability(p).tools, undefined);
  assert.equal(r.capability(p, 'other').stream, undefined);
  assert.ok(r.labels(p).includes('工具调用未通过'));
  assert.ok(r.labels(p).includes('流式已通过'));
  assert.ok(r.labels(p, 'other').includes('能力未验证'));
});
test('Gemini 只在同一轮查书的工具消息上回传签名', async () => {
  const connection = r.connectionOf(profile('gemini'));
  const messages = [{ role: 'user', content: '主角在哪' }];
  const item = {
    id: 'tool-123',
    type: 'function',
    function: { name: 'search_chapters', arguments: '{"query":"山"}' },
    extra_content: { google: { thought_signature: 'opaque-signature' } },
  };
  const first = await generate(async () =>
    sse([{ choices: [{ delta: { tool_calls: [item] }, finish_reason: 'tool_calls' }] }]),
  )(post({ task: 'assistant', connection, messages, tools: [{}] }));
  const done = JSON.parse((await first.text()).trim());
  assert.deepEqual(done.toolCalls, [item]);
  messages.push(
    { role: 'assistant', content: '', tool_calls: done.toolCalls },
    { role: 'tool', tool_call_id: item.id, content: '山中' },
  );
  const next = await generate(async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body).messages[1].tool_calls[0], item);
    return Response.json({ choices: [{ message: { content: '主角在山中。' }, finish_reason: 'stop' }] });
  })(post({ task: 'assistant', connection, messages, tools: [{}] }));
  const text = await next.text();
  assert.match(text, /主角在山中/);
  assert.doesNotMatch(text, /opaque-signature/);
});

test('Whisper 保留原有语言参数，空识别结果提示检查声音', async () => {
  const body = new FormData();
  body.set('connection', JSON.stringify(r.connectionOf(profile('groq'), 'whisper-large-v3')));
  body.set('mode', 'stt');
  body.set('language', 'en-US');
  body.set('file', new Blob(['sample'], { type: 'audio/webm' }));
  const action = isolated('../app/api/providers/audio/route.ts', async (url, init) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(init.body.get('language'), 'en');
    assert.equal(init.body.has('languages[]'), false);
    return Response.json({ text: '  ' });
  }).POST;
  const result = await action(new Request('http://localhost/api/providers/audio', { method: 'POST', body }));
  assert.equal(result.status, 422);
  assert.match((await result.json()).error, /没有识别到说话声/);
});
