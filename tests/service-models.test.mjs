import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isolated } from './provider-loader.mjs';
const api = isolated('../app/lib/providers/service-models.ts');
const store = isolated('../app/lib/providers/provider-storage.ts');
const { sprites } = isolated('../app/lib/pet/sprites.ts');
const memory = () => {
  const map = new Map();
  return {
    setItem: (k, v) => map.set(k, v),
    getItem: (k) => map.get(k) ?? null,
    removeItem: (k) => map.delete(k),
  };
};
test('四种精灵的原始矩阵和动作帧均在指定尺寸内', () => {
  const sizes = [
    [16, 14],
    [16, 12],
    [14, 14],
    [20, 12],
  ];
  for (const [i, pet] of sprites.entries()) {
    assert.deepEqual(pet.size, sizes[i]);
    for (const frame of pet.ends || [[]]) {
      assert.equal(pet.rows.length + frame.length, pet.size[1]);
      for (const row of [...pet.rows, ...frame]) assert.equal(row.length, pet.size[0], row);
    }
  }
});
test('已有供应商设置时两个旧版连接也会分别迁移，保留自定义型号和原接口', () => {
  const storage = memory();
  store.persist(store.defaults(), storage);
  storage.setItem(
    api.serviceKeys.image,
    JSON.stringify({
      apiKey: 'test-image-key',
      model: 'ep-unit-test',
      apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/images/generations',
    }),
  );
  storage.setItem(
    api.serviceKeys.embedding,
    JSON.stringify({
      apiKey: 'test-vector-key',
      model: 'local-model',
      apiUrl: 'https://compatible.invalid/api/v1/embeddings',
    }),
  );
  const state = store.loadPreferences(storage);
  assert.ok(!storage.getItem(api.serviceKeys.image) && !storage.getItem(api.serviceKeys.embedding));
  assert.equal(state.services.length, 2);
  assert.equal(state.services.find((p) => p.kind === 'image').provider, 'doubao');
  assert.equal(state.services.find((p) => p.kind === 'embedding').provider, api.custom);
  const restored = store.loadPreferences(storage);
  assert.equal(api.serviceConnection(restored, 'image').model, 'ep-unit-test');
  assert.equal(api.serviceConnection(restored, 'embedding').apiKey, 'test-vector-key');
  assert.equal(restored.profiles.length, 0);
});
test('迁移未写入时保留旧连接，当前会话仍可用', () => {
  const storage = memory();
  storage.setItem(
    api.serviceKeys.embedding,
    JSON.stringify({ apiKey: 'test-key', model: 'test', apiUrl: 'https://compatible.invalid/api/v1' }),
  );
  storage.setItem = () => {
    throw Error('无法写入');
  };
  const state = store.loadPreferences(storage);
  assert.ok(storage.getItem(api.serviceKeys.embedding));
  assert.equal(api.serviceConnection(state, 'embedding').enabled, true);
});
test('预设固定接口、用途独立，不记住密钥时重载不发请求，也不改用其他账号', () => {
  const storage = memory();
  let state = store.defaults();
  for (const kind of ['embedding', 'image']) {
    for (const provider of Object.keys(api.catalog[kind])) {
      const item = { ...api.createService(kind, provider), apiKey: 'test-service-key' };
      if (provider === api.custom) {
        item.apiUrl = 'https://example.invalid/v1';
        item.model = 'custom-model';
      } else assert.throws(() => api.validateService({ ...item, apiUrl: 'https://example.invalid/v1' }));
      if (item.apiUrl.includes('{WorkspaceId}'))
        item.apiUrl = item.apiUrl.replace('{WorkspaceId}', 'my-workspace');
      state = api.saveService(state, item, true);
      const c = api.serviceConnection(state, kind);
      assert.ok(c.enabled);
      assert.ok(c.apiUrl.endsWith(kind === 'image' ? '/images/generations' : '/embeddings'));
      assert.deepEqual(Object.keys(c).sort(), ['apiKey', 'apiUrl', 'enabled', 'model']);
    }
  }
  store.persist(state, storage);
  assert.doesNotMatch(storage.getItem('magic-novel.providers.v3'), /test-service-key/);
  for (const kind of ['embedding', 'image'])
    assert.equal(api.serviceConnection(store.loadPreferences(storage), kind).enabled, false);
});
test('自定义连接校验会拒绝错误用途、含密钥的 URL 和不加密的外网地址', () => {
  const item = { ...api.createService('embedding', api.custom), apiKey: 'test-key', model: 'embed' };
  for (const apiUrl of [
    'https://example.invalid/v1/images/generations',
    'https://example.invalid/v1/chat/completions',
    'https://example.invalid/?token=key',
    'http://example.invalid/v1',
  ])
    assert.throws(() => api.validateService({ ...item, apiUrl }));
});
