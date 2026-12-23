import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

// 隔离真实模型，所有上游响应只来自本文件里的模拟函数。
function loadTs(path, dependencies = {}, fetcher = () => { throw new Error('Unexpected provider call'); }) {
  const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'fetch', compiled)((name) => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  }, module, module.exports, fetcher);
  return module.exports;
}
const covers = loadTs('../app/lib/book-covers.ts');
const images = loadTs('../app/lib/story-images.ts');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9l8AAAAASUVORK5CYII=';
const connection = { apiUrl: 'https://image.invalid/v1', apiKey: 'unit-test-only', model: 'test-image' };
const ark = { ...connection, apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/images/generations', model: 'doubao-seedream-5-5-261028' };
const body = { connection, prompt: '测试封面：湖边的一座城', size: 'auto' };
const req = (value, signal) => new Request('http://localhost/api/book-covers', { method: 'POST', body: JSON.stringify(value), signal });
const route = (fetcher) => loadTs('../app/api/book-covers/route.ts', { '../../lib/book-covers': covers, '../../lib/story-images': images }, fetcher).POST;

test('image endpoints normalize roots and compatible paths, rejecting chat endpoints and credentials', () => {
  for (const [value, expected] of [
    ['https://image.invalid', 'https://image.invalid/v1/images/generations'],
    ['https://image.invalid/compatible-mode/v1/', 'https://image.invalid/compatible-mode/v1/images/generations'],
    ['https://image.invalid/v1/images/generations', 'https://image.invalid/v1/images/generations'],
    ['https://image.invalid/v1/images/generations/', 'https://image.invalid/v1/images/generations'],
    ['https://ark.cn-beijing.volces.com', ark.apiUrl],
    ['https://ark.cn-beijing.volces.com/api/v3/', ark.apiUrl],
    [ark.apiUrl, ark.apiUrl],
  ]) assert.equal(covers.normalizeImageApiUrl(value), expected);
  for (const value of ['https://u:p@image.invalid', 'file:///etc/a', 'https://image.invalid/v1/chat/completions', 'https://image.invalid/v1/embeddings', 'https://image.invalid/?key=secret']) assert.throws(() => covers.normalizeImageApiUrl(value));
});

test('Seedream 5.5 uses the Ark single image request and no temporary image download', async () => {
  for (const [size, expectedSize] of [['auto', '1K'], ['1024x1536', '1024x1536']]) {
    let calls = 0;
    const POST = route(async (url, options) => {
      calls++;
      assert.equal(url, ark.apiUrl);
      assert.equal(options.redirect, 'manual');
      assert.deepEqual(JSON.parse(options.body), {
        model: ark.model, prompt: body.prompt, size: expectedSize, response_format: 'b64_json', output_format: 'jpeg',
      });
      return Response.json({ data: [{ b64_json: png }] });
    });
    const response = await POST(req({ ...body, connection: ark, size }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).dataUrl, 'data:image/png;base64,' + png);
    assert.equal(calls, 1);
  }
});

test('cover generation forwards only supplied prompt and independent connection, returns embedded image', async () => {
  let called = 0;
  const POST = route(async (url, options) => {
    called++;
    assert.equal(url, 'https://image.invalid/v1/images/generations');
    assert.equal(options.headers.Authorization, 'Bearer unit-test-only');
    assert.deepEqual(JSON.parse(options.body), { model: connection.model, prompt: body.prompt, n: 1 });
    return Response.json({ data: [{ b64_json: png }] });
  });
  const response = await POST(req({ ...body, novel: 'should not be forwarded', chatHistory: ['also ignored'] }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).dataUrl, 'data:image/png;base64,' + png);
  assert.equal(called, 1);
});

test('invalid configuration, blank prompts and invalid sizes never call a provider', async () => {
  const POST = route(() => { throw new Error('Unexpected provider call'); });
  for (const bad of [{}, { ...body, prompt: ' ' }, { ...body, prompt: 'a'.repeat(6001) }, { ...body, size: 'wrong' }, { ...body, connection: { ...connection, apiKey: '' } }]) {
    assert.equal((await POST(req(bad))).status, 400);
  }
});

test('remote image result is downloaded without credentials or redirects', async () => {
  const seen = [];
  const POST = route(async (url, options) => {
    seen.push(url);
    if (seen.length === 1) {
      assert.equal(JSON.parse(options.body).size, '1024x1536');
      return Response.json({ data: [{ url: 'https://cdn.image.invalid/result.png' }] });
    }
    assert.equal(options.headers, undefined);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    return new Response(Buffer.from(png, 'base64'));
  });
  const response = await POST(req({ ...body, size: '1024x1536' }));
  assert.equal(response.status, 200);
  assert.equal(seen.length, 2);
});

test('private download addresses, malformed images and oversized image results fail explicitly', async () => {
  for (const data of [{ url: 'http://127.0.0.1/result.png' }, { url: 'https://192.168.1.2/result.png' }, { b64_json: 'AAAA' }, { b64_json: 'A'.repeat(7100000) }, {}]) {
    let count = 0;
    const response = await route(async () => { count++; return Response.json({ data: [data] }); })(req(body));
    assert.equal(response.status, 502);
    assert.equal(count, 1);
  }
});

test('provider errors do not reveal API keys or echo prompts', async () => {
  const response = await route(async () => new Response('unit-test-only ' + body.prompt, { status: 401 }))(req(body));
  const error = await response.text();
  assert.equal(response.status, 502);
  assert.match(error, /401/);
  assert.ok(!error.includes(connection.apiKey));
  assert.ok(!error.includes(body.prompt));
});

test('proxy diagnostics identify the failure stage without echoing upstream content', async () => {
  const failure = () => { throw new TypeError('unit-test-only https://image.invalid/private'); };
  const cases = [
    [failure, /未能连接图片生成 API/],
    [() => new Response('<html>unit-test-only</html>'), /不是 JSON/],
    [() => Response.json({ data: [{ b64_json: 'AAAA' }] }), /图片数据无效/],
    [() => Response.json({ error: { message: 'unit-test-only' } }), /报告生成未成功/],
    [() => Response.redirect('https://image.invalid/private', 307), /接口发生跳转/],
    [(url) => url.includes('cdn.') ? failure() : Response.json({ data: [{ url: 'https://cdn.image.invalid/result.png' }] }), /无法下载临时图片/],
  ];
  for (const [fetcher, expected] of cases) {
    const response = await route(fetcher)(req(body));
    assert.equal(response.status, 502);
    const { error } = await response.json();
    assert.match(error, expected);
    assert.ok(!error.includes(connection.apiKey));
    assert.ok(!error.includes('image.invalid'));
  }
});

test('cancelling the cover request aborts the provider request', async () => {
  const controller = new AbortController();
  let signal;
  const response = await route(async (_url, options) => {
    signal = options.signal;
    controller.abort();
    options.signal.throwIfAborted();
  })(req(body, controller.signal));
  assert.equal(response.status, 502);
  assert.equal(signal.aborted, true);
});

test('千问和智谱生图预设使用各自支持的参数',async()=>{
  for(const [host,model,expected] of [
    ['sample.cn-beijing.maas.aliyuncs.com/compatible-mode/v1','qwen-image-3.0',{n:1,response_format:'b64_json'}],
    ['open.bigmodel.cn/api/paas/v4','glm-image',{size:'1056x1568'}]
  ]){
    const apiUrl='https://'+host+'/images/generations';
    const POST=route(async(url,options)=>{
      assert.equal(url,apiUrl);
      assert.deepEqual(JSON.parse(options.body),{prompt:body.prompt,model,...expected});
      return Response.json({data:[{b64_json:png}]});
    });
    assert.equal((await POST(req({...body,connection:{...connection,apiUrl,model}}))).status,200);
  }
});
