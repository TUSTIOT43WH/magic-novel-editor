import { readFileSync } from 'node:fs';
import ts from 'typescript';

// 在隔离的模块图中传入测试专用 fetch，禁止读取开发机上的凭据。
export function isolated(
  path,
  fetcher = () => {
    throw Error('Unexpected network request');
  },
  env = {},
) {
  const modules = new Map();
  function read(url) {
    if (modules.has(url.href)) return modules.get(url.href);
    const source = ts.transpileModule(readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const module = { exports: {} };
    modules.set(url.href, module.exports);
    new Function('require', 'module', 'exports', 'fetch', 'process', source)(
      (name) => {
        if (!name.startsWith('.')) throw Error('Unexpected import ' + name);
        return read(new URL(name + '.ts', url));
      },
      module,
      module.exports,
      fetcher,
      { env },
    );
    return module.exports;
  }
  return read(new URL(path, import.meta.url));
}
