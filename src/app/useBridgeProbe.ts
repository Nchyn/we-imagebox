import { useCallback, useEffect, useState } from 'react';
import { detectBridge, type BridgeConnection } from '../core/bridge/client';
import { loadBridgeAddress } from '../core/settings';
import type { BridgeState } from './BridgeProvider';

/**
 * 探测本地剪贴板服务。完全可选：失败静默降级，不打断任何功能。
 * 只在页面可见时探测，避免无谓的循环请求。
 */
export function useBridgeProbe() {
  const [state, setState] = useState<BridgeState>('checking');
  const [connection, setConnection] = useState<BridgeConnection | null>(null);

  const refresh = useCallback(async () => {
    setState('checking');
    const preferred = loadBridgeAddress();
    const found = await detectBridge(preferred || undefined);
    if (found) {
      setConnection(found);
      setState('online');
    } else {
      setConnection(null);
      setState('offline');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    detectBridge(loadBridgeAddress() || undefined).then((found) => {
      if (cancelled) return;
      setConnection(found);
      setState(found ? 'online' : 'offline');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { state, connection, refresh };
}
