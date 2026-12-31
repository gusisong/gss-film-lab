import { useCallback, useEffect, useState } from "react";
import {
  RollProxyPrepState,
  getRollProxyPrepState,
  prepareRollLinearProxies,
  subscribeRollProxyPrep,
} from "../engine/proxyMemoryCache";

const EMPTY_READY_STATE = (rollId: string): RollProxyPrepState => ({
  rollId,
  status: "ready",
  ready: 0,
  total: 0,
  failed: 0,
  error: null,
});

/**
 * Coordinates persistent CacheStorage pre-loading of 1200px `.flp3.gz` linear
 * proxies for a roll and reports real-time readiness so DEV / RE-ROLL stays
 * gated until all frames are cached locally.
 */
export function useRollProxyPreparation(
  rollId: string | null | undefined,
  enabled: boolean,
  isDemoMode = false
): {
  state: RollProxyPrepState;
  isReady: boolean;
  retry: () => void;
} {
  const active = Boolean(enabled && rollId && !isDemoMode);
  const [state, setState] = useState<RollProxyPrepState>(() =>
    rollId && active ? getRollProxyPrepState(rollId) : EMPTY_READY_STATE(rollId ?? "")
  );

  useEffect(() => {
    if (!active || !rollId) {
      setState(EMPTY_READY_STATE(rollId ?? ""));
      return;
    }
    const unsubscribe = subscribeRollProxyPrep(rollId, setState);
    void prepareRollLinearProxies(rollId);
    return unsubscribe;
  }, [active, rollId]);

  const retry = useCallback(() => {
    if (!active || !rollId) return;
    void prepareRollLinearProxies(rollId, { forceRetry: true });
  }, [active, rollId]);

  return {
    state,
    isReady: !active || state.status === "ready",
    retry,
  };
}
