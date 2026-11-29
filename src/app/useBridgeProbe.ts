import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { detectBridge, type BridgeConnection } from '../core/bridge/client';
import { loadBridgeAddress } from '../core/settings';
import type { BridgeState } from './BridgeProvider';

/**
 * 心跳间隔。服务端用「最后一次 /api/health 距今 < 35s」判断网页是否还在线，
 * 因此这里必须勤于探测：既让 exe 的界面知道我们在，也能及时发现自己掉线。
 */
const HEARTBEAT_MS = 10_000;

/**
 * 探测本地剪贴板服务。完全可选：失败静默降级，不打断任何功能。
 * 页面隐藏时暂停探测，避免后台标签无谓轮询。
 */
export function useBridgeProbe() {
  const [state, setState] = useState<BridgeState>('checking');
  const [connection, setConnection] = useState<BridgeConnection | null>(null);
  /** 记住上次成功的连接，心跳优先复用它，省去重新扫端口 */
  const connectionRef = useRef<BridgeConnection | null>(null);

  const apply = useCallback((found: BridgeConnection | null) => {
    connectionRef.current = found;
    setConnection(found);
    setState(found ? 'online' : 'offline');
  }, []);

  const refresh = useCallback(async () => {
    setState('checking');
    const preferred = connectionRef.current?.baseUrl || loadBridgeAddress() || undefined;
    const found = await detectBridge(preferred);
    apply(found);
  }, [apply]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const beat = async () => {
      const preferred = connectionRef.current?.baseUrl || loadBridgeAddress() || undefined;
      const found = await detectBridge(preferred);
      if (cancelled) return;
      apply(found);
      schedule();
    };

    const schedule = () => {
      if (cancelled) return;
      timer = setTimeout(() => {
        // 页面在后台时不探测；回到前台立刻补一次
        if (document.visibilityState === 'visible') void beat();
        else schedule();
      }, HEARTBEAT_MS);
    };

    void beat();

    // 切回前台立即探一次，让界面状态尽快追上
    const onVisible = () => {
      if (document.visibilityState === 'visible') void beat();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [apply]);

  // 返回稳定引用：调用方常把它放进 effect 依赖里，
  // 每次渲染给新对象会让依赖永远变化，引发无限重渲染。
  return useMemo(() => ({ state, connection, refresh }), [state, connection, refresh]);
}
