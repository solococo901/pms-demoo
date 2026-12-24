// AUDIT1269-20261224 — luat an toan gia dung chung moi man hinh sua gia.
export const PRICE_HORIZON_DAYS = 550;
export const PRICE_DEVIATION_CONFIRM_PCT = 30;

export type PriceGuard = { min?: number; max?: number };

export function priceSafetyError(price: number, guard?: PriceGuard): string | null {
  if (!Number.isFinite(price) || price <= 0) return "Giá phải lớn hơn 0. Muốn ngừng bán hãy dùng Đóng bán, không nhập giá 0.";
  if (guard?.min !== undefined && price < guard.min) return `Giá thấp hơn giá sàn ${guard.min}.`;
  if (guard?.max !== undefined && price > guard.max) return `Giá cao hơn giá trần ${guard.max}.`;
  return null;
}

export function priceDeviationPct(oldPrice: number | undefined, newPrice: number): number | null {
  if (oldPrice === undefined || oldPrice <= 0 || !Number.isFinite(newPrice)) return null;
  return Math.abs(newPrice - oldPrice) / oldPrice * 100;
}

export function needsPriceDeviationConfirm(oldPrice: number | undefined, newPrice: number): boolean {
  const pct = priceDeviationPct(oldPrice, newPrice);
  return pct !== null && pct > PRICE_DEVIATION_CONFIRM_PCT;
}

export function addDaysIso(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function horizonDates(today: string, days = PRICE_HORIZON_DAYS): string[] {
  return Array.from({ length: days }, (_, i) => addDaysIso(today, i));
}

export type BasePeriodLike = { roomTypeId: string; from: string; to: string; price: number };

export function baseCoverage(periods: BasePeriodLike[], roomTypeId: string, today: string) {
  const horizonEnd = addDaysIso(today, PRICE_HORIZON_DAYS - 1);
  const relevant = periods.filter((p) => p.roomTypeId === roomTypeId && p.price > 0 && p.to >= today).sort((a, b) => a.from.localeCompare(b.from));
  let coveredUntil = addDaysIso(today, -1);
  for (const p of relevant) {
    if (p.from > addDaysIso(coveredUntil, 1)) break;
    if (p.to > coveredUntil) coveredUntil = p.to;
    if (coveredUntil >= horizonEnd) break;
  }
  const coveredDays = coveredUntil < today ? 0 : Math.min(PRICE_HORIZON_DAYS, Math.round((Date.parse(coveredUntil) - Date.parse(today)) / 86400000) + 1);
  return { horizonEnd, coveredUntil: coveredDays ? coveredUntil : null, coveredDays, missingDays: PRICE_HORIZON_DAYS - coveredDays, ok: coveredDays >= PRICE_HORIZON_DAYS };
}
