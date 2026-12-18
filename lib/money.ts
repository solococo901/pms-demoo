// CURR3-20261218 — tien te cua khach san: chi chon VND/USD, nguon duy
// nhat la hotels.currency. VND 0 so le, USD 2 so le, lam tron nua len.
// Ma cu khac (EUR/JPY...) van hien dung so le cua ma do, khong vo man hinh.

export const SELECTABLE_CURRENCIES = ["VND", "USD"] as const;
export type SelectableCurrency = (typeof SELECTABLE_CURRENCIES)[number];
export const isSelectableCurrency = (c?: string | null): c is SelectableCurrency =>
  c === "VND" || c === "USD";
export const currencyLabel = (c?: string | null): string =>
  c === "VND" ? "VND — Việt Nam đồng (₫)" : c === "USD" ? "USD — Đô la Mỹ ($)" : `${c ?? "VND"} (mã cũ — đổi sang VND hoặc USD khi sẵn sàng)`;

// So le theo ISO 4217 cho cac ma PMS tung cho chon; ma la -> 2.
const ZERO_DECIMAL = new Set(["VND", "JPY", "KRW", "CLP", "ISK", "UGX"]);
const THREE_DECIMAL = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);
export function currencyDecimals(currency?: string | null): number {
  const code = (currency ?? "VND").toUpperCase();
  if (ZERO_DECIMAL.has(code)) return 0;
  if (THREE_DECIMAL.has(code)) return 3;
  return 2;
}

// Lam tron nua len (half-up) theo so le cua tien te, ke ca so am:
// roundMoney(-1.005, "USD") = -1.01 (Math.round thuong cho -1.00).
export function roundMoney(amount: number, currency?: string | null): number {
  if (!Number.isFinite(amount)) return 0;
  const f = 10 ** currencyDecimals(currency);
  const scaled = Math.abs(amount) * f;
  const rounded = Math.round(scaled + 1e-9) / f;
  return amount < 0 ? -rounded : rounded;
}

// Gia hien thi: VND tron nghin nhu applyFormula (890.000), USD 2 so le.
export function formatMoney(amount: number, currency?: string | null): string {
  const code = (currency ?? "VND").toUpperCase();
  if (code === "VND") return `${(Math.round(amount / 1000) * 1000).toLocaleString("vi-VN")}₫`;
  return formatMoneyExact(amount, code);
}

// So tien chinh xac de thu/doi chieu: khong tron nghin, dung so le cua ma.
export function formatMoneyExact(amount: number, currency?: string | null): string {
  const code = (currency ?? "VND").toUpperCase();
  const d = currencyDecimals(code);
  const value = roundMoney(amount, code);
  if (code === "VND") return `${value.toLocaleString("vi-VN")}₫`;
  if (code === "USD") return `$${value.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  return `${value.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })} ${code}`;
}
