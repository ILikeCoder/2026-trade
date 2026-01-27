type MoneyInput = string | number | null | undefined | { toString(): string }; // ✅ 关键

export function normalizeMoney(val: MoneyInput, scale = 2): number {
  if (val === null || val === undefined) return 0;

  // Decimal / BigNumber / string / number 全兼容
  const num = Number(val.toString());
  if (Number.isNaN(num)) return 0;

  return Number(num.toFixed(scale));
}
