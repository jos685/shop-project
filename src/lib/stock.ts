export function isLowStock(item: { allocated: number; remaining: number }) {
  const allocated = Number(item.allocated) || 0;
  const remaining = Number(item.remaining) || 0;
  if (remaining <= 0) return false; // that's "out of stock"
  const pct = allocated > 0 ? Math.round((remaining / allocated) * 100) : 0;
  return remaining <= 5 || pct <= 20;
}