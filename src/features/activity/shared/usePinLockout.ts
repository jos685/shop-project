// features/activity/shared/usePinLockout.ts
//
// Client-side mirror of the server's PER-AGENT lockout. The real lockout
// lives in the database (verify_shop_agent_pin); this hook just tracks
// who is locked so the keypad can show a countdown.
//
// Locking Mary must NOT lock John, so everything is keyed by the
// shop_agents row id (selectedAgent.id).
//
// Call this ONCE in the parent (PosRequests) and pass it down as `lockout`.

import { useCallback, useEffect, useState } from "react";

interface Entry { fails: number; lockedUntil: number }

export function usePinLockout(maxFails = 5, baseLockSeconds = 30) {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [now, setNow] = useState(() => Date.now());

  // Tick only while somebody is actually locked.
  const anyLocked = Object.values(entries).some(e => e.lockedUntil > now);
  useEffect(() => {
    if (!anyLocked) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [anyLocked]);

  /** A wrong PIN for this agent (local mirror of the server's counter). */
  const recordFail = useCallback((agentKey: string) => {
    const t = Date.now();
    setEntries(prev => {
      const fails = (prev[agentKey]?.fails ?? 0) + 1;
      const secs = fails >= maxFails
        ? Math.min(baseLockSeconds * 2 ** (fails - maxFails), 900)
        : 0;
      return { ...prev, [agentKey]: { fails, lockedUntil: secs ? t + secs * 1000 : 0 } };
    });
    setNow(t);
  }, [maxFails, baseLockSeconds]);

  /** The server said this agent is locked: show its countdown. */
  const lockFor = useCallback((agentKey: string, seconds: number) => {
    const t = Date.now();
    setEntries(prev => ({
      ...prev,
      [agentKey]: { fails: maxFails, lockedUntil: t + Math.max(1, seconds) * 1000 },
    }));
    setNow(t);
  }, [maxFails]);

  /**
   * Clear one agent after a correct PIN. Called without a key it does
   * nothing: closing a modal must not clear anyone's lock.
   */
  const reset = useCallback((agentKey?: string) => {
    if (!agentKey) return;
    setEntries(prev => {
      if (!(agentKey in prev)) return prev;
      const next = { ...prev };
      delete next[agentKey];
      return next;
    });
  }, []);

  /** Lock status for one agent. */
  const forAgent = useCallback((agentKey: string) => {
    const e = entries[agentKey];
    const countdown = e && e.lockedUntil > now ? Math.ceil((e.lockedUntil - now) / 1000) : 0;
    // After a lock expires the server re-locks on the very next miss, so show
    // "1 attempt left" rather than "0".
    const fails = e ? (countdown > 0 ? e.fails : Math.min(e.fails, maxFails - 1)) : 0;
    return { fails, countdown, isLocked: countdown > 0 };
  }, [entries, now, maxFails]);

  return { maxFails, forAgent, recordFail, lockFor, reset };
}

export type PinLockout = ReturnType<typeof usePinLockout>;