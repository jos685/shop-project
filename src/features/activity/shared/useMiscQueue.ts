// features/activity/shared/useMiscQueue.ts
// Offline-queued requests + expenses, refreshed whenever the queue size changes.

import { useEffect, useState } from "react";
import { useNetwork } from "../../../context/NetworkContext";
import { getMiscQueue, type QueuedRequest, type QueuedExpense } from "../../../lib/offlineQueue";

export function useMiscQueue() {
  const { pendingCount } = useNetwork();
  const [items, setItems] = useState<(QueuedRequest | QueuedExpense)[]>([]);

  useEffect(() => {
    const all = getMiscQueue();
    setItems(all.map(i => {
      const { kind: _k, ...rest } = i as any;
      return rest as QueuedRequest | QueuedExpense;
    }));
  }, [pendingCount]);

  return items;
}