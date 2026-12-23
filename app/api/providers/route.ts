import { resolveConnection } from '../../lib/providers/provider-client';
import { listModels, testProvider } from '../../lib/providers/provider-test';

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    connection?: import('../../lib/text-model-presets').TextModelConnection;
    action: string;
    stream?: boolean;
    tools?: boolean;
  } | null;
  if (!body?.connection?.provider || !['list', 'test'].includes(body.action))
    return Response.json({ error: '请选择模型配置' }, { status: 400 });
  let target;
  try {
    target = resolveConnection(request, body.connection, body.action === 'list');
    if (target.brand?.audioOnly) throw Error('请在语音服务中测试语音模型');
  } catch (e) {
    return Response.json(
      { error: e instanceof Error && e.constructor === Error ? e.message : '配置格式无效' },
      { status: 400 },
    );
  }
  try {
    const result =
      body.action === 'list'
        ? { models: await listModels(target, request.signal) }
        : await testProvider(target, request.signal, body.stream === true, body.tools === true);
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json(
      { error: '暂时无法读取模型目录，可继续使用内置列表或手动输入模型 ID。' },
      { status: 502 },
    );
  }
}
