// AUDIT1278-20261225 — san/0 chan cung, tran chi canh bao xac nhan, lech >30% xac nhan.
export const PRICE_HORIZON_DAYS = 550;
export const PRICE_DEVIATION_CONFIRM_PCT = 30;

export type PriceGuard = { min?: number; max?: number };

export function priceSafetyError(price: number, guard?: PriceGuard): string | null {
  if (!Number.isFinite(price) || price <= 0) return "Giá phải lớn hơn 0. Muốn ngừng bán hãy dùng Đóng bán, không nhập giá 0.";
  if (guard?.min !== undefined && price < guard.min) return `Giá thấp hơn giá sàn ${guard.min}.`;
  return null;
}

export function priceCeilingWarning(price: number, guard?: PriceGuard): string | null {
  if (!Number.isFinite(price) || guard?.max === undefined || !Number.isFinite(guard.max) || guard.max <= 0 || price <= guard.max) return null;
  return `Giá cao hơn giá trần ${guard.max}.`;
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
