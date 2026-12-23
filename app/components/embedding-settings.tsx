'use client';
import { useEffect, useRef, useState } from 'react';
import { clearEmbeddingCache, requestEmbeddings, type EmbeddingConnection } from '../lib/embeddings';
import './embedding-settings.css';

export type EmbeddingSettingsValue = EmbeddingConnection & { enabled: boolean };

export function EmbeddingSettings({ value, bookId }: { value: EmbeddingSettingsValue; bookId: string }) {
  const [notice, tell] = useState('');
  const [busy, wait] = useState(false);
  const ref = useRef<AbortController | null>(null);
  useEffect(() => () => ref.current?.abort(), []);
  async function run(test: boolean) {
    if (busy) return;
    const controller = new AbortController();
    ref.current = controller;
    wait(true);
    tell(test ? '正在发送固定测试短句…' : '正在清理缓存…');
    try {
      if (test) {
        const vectors = await requestEmbeddings(value, ['小说创作资料检索连接测试'], {
          signal: controller.signal,
        });
        tell('连接成功，返回 ' + vectors[0].length + ' 维向量。');
      } else {
        await clearEmbeddingCache(bookId);
        tell('本书向量缓存已清除，下次检索时重新建立。');
      }
    } catch (e) {
      tell(e instanceof Error ? e.message : '操作失败，请重试');
    } finally {
      wait(false);
    }
  }
  return (
    <div className="pm-stack">
      <small>
        在写作台勾选 Embedding
        检索后，检索或生成时会发送相关前文、设定和剧情意图。向量缓存在当前浏览器中。测试只发送固定短句，调用可能计费。
      </small>
      <div className="pm-row">
        <button disabled={!value.enabled || busy} onClick={() => run(true)}>
          测试 Embedding 连接
        </button>
        <button disabled={busy} onClick={() => run(false)}>
          清除本书向量缓存
        </button>
        {notice && <small role="status">{notice}</small>}
      </div>
    </div>
  );
}
