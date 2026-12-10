// FIN1 — lib/money.ts (tien te gom ve 1 cho)
// 1 ham duy nhat dinh dang tien theo ma tien te cua khach san.
// VND lam tron nghin nhu applyFormula; USD 2 so thap phan.

export function formatMoney(amount: number, currency?: string | null): string {
  const code = (currency ?? "VND").toUpperCase();
  if (code === "VND") return `${(Math.round(amount / 1000) * 1000).toLocaleString("vi-VN")}₫`;
  if (code === "USD") return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${code}`;
}
