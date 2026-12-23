'use client';
import { useState, useEffect, useRef } from 'react';
import { requestBookCover, type ImageConnection } from '../lib/book-covers';

export function ImageModelSettings({ value }: { value: ImageConnection }) {
  const [confirm, ask] = useState(false);
  const [busy, wait] = useState(false);
  const [image, show] = useState('');
  const [notice, tell] = useState('');
  const flight = useRef<AbortController | null>(null);
  useEffect(() => () => flight.current?.abort(), []);
  async function test() {
    if (!value.enabled || flight.current) return;
    const op = new AbortController();
    flight.current = op;
    ask(false);
    wait(true);
    show('');
    tell('正在生成测试图…');
    try {
      const result = await requestBookCover(
        value,
        '一座白色灯塔立在蓝色海边，晴天，简约竖版插画，不含文字。',
        'auto',
        op.signal,
      );
      if (!op.signal.aborted) {
        show(result);
        tell('连接成功，测试图仅供预览。');
      }
    } catch (error) {
      if (!op.signal.aborted) tell(error instanceof Error ? error.message : '图片测试失败，请检查配置。');
    } finally {
      flight.current = null;
      wait(false);
    }
  }
  return (
    <div className="pm-stack">
      <small>在「我的书架」右键点击作品卡片，填写封面描述。生成时会发送书名、类型和描述，可能产生费用。</small>
      <div className="pm-row">
        {confirm ? (
          <>
            <b>将用 {value.model} 生成一张灯塔插画，可能计费。测试不会发送书稿。</b>
            <button onClick={() => ask(false)}>取消</button>
            <button className="pm-main" onClick={test}>
              确认生成测试图
            </button>
          </>
        ) : busy ? (
          <button
            onClick={() => {
              flight.current?.abort();
              tell('已停止等待，服务商可能已计费。');
            }}
          >
            停止测试
          </button>
        ) : (
          <button disabled={!value.enabled} onClick={() => ask(true)}>
            测试图片连接
          </button>
        )}
        {image && (
          <span
            role="img"
            aria-label="图片服务测试结果"
            style={{ width: 60, height: 90, borderRadius: 6, background: 'center / cover url("' + image + '")' }}
          />
        )}
        {notice && <small role="status">{notice}</small>}
      </div>
    </div>
  );
}
