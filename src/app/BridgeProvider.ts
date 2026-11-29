import { createContext, useContext } from 'react';
import type { BridgeConnection } from '../core/bridge/client';

export type BridgeState = 'checking' | 'online' | 'offline';

export interface BridgeContextValue {
  state: BridgeState;
  connection: BridgeConnection | null;
  refresh: () => Promise<void>;
}

export const BridgeContext = createContext<BridgeContextValue>({
  state: 'offline',
  connection: null,
  refresh: async () => {},
});

export function useBridge(): BridgeContextValue {
  return useContext(BridgeContext);
}
