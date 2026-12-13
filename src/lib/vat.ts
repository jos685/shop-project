/** VAT contained in a VAT-inclusive total. */
export function vatBreakdown(total: number, rate: number) {
  const vat = Math.round((total * rate / (100 + rate)) * 100) / 100;
  return { vat, taxable: Math.round((total - vat) * 100) / 100 };
}