// FOLIOFIX4-20261216 — Folio/hoa don/AR dung formatMoneyExact, khong lam tron nghin.
// CASE37FIX-20261215 — formatMoneyExact cho o nhap/thu tien (khong lam tron nghin).
// FIN1 — lib/money.ts (tien te gom ve 1 cho)
// VND hien thi lam tron nghin nhu applyFormula; USD 2 so thap phan.

export function formatMoney(amount: number, currency?: string | null): string {
  const code = (currency ?? "VND").toUpperCase();
  if (code === "VND") return `${(Math.round(amount / 1000) * 1000).toLocaleString("vi-VN")}₫`;
  if (code === "USD") return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${code}`;
}

// So tien chinh xac de thu/doi chieu: VND khong lam tron nghin (385.500
// khong hien thanh 386.000 roi thu mac dinh lech 500).
export function formatMoneyExact(amount: number, currency?: string | null): string {
  const code = (currency ?? "VND").toUpperCase();
  if (code === "VND") return `${Math.round(amount).toLocaleString("vi-VN")}₫`;
  return formatMoney(amount, code);
}
