// CURR3-20261218 — phan bo tien phong theo so le tien te.
// FREEZE1-20261217 — code freeze fixes (see delivery notes).
// CASE37FIX-20261215 — tien phong tung dem theo folio (Cloudbeds Move Transactions).
// Dong cho ghi chua co folio_items thi nam Folio 1; chuyen lan dau tao dong
// kind=room posted_at=null de luu folio + pending_moves, kiem dem ghi de len.
import type { Folio, FolioItem } from "@/lib/mock-data";
import { roundMoney } from "@/lib/money"; // CURR3-20261218

export type RoomNightCharge = { date: string; price: number | null };

// Phan bo totalAmount da chot theo ti le gia tung dem (tong luon khop don,
// ke ca don kenh giu tong cu khi gia goi hien tai da doi).
export function allocateRoomCharges(totalAmount: number, nights: RoomNightCharge[], currency?: string): RoomNightCharge[] {
  if (nights.length === 0) return [];
  const weights = nights.map((n) => Math.max(0, n.price ?? 0));
  const weightTotal = weights.reduce((a, b) => a + b, 0);
  if (weightTotal === totalAmount) return nights;
  let assigned = 0;
  return nights.map((n, i) => {
    const last = i === nights.length - 1;
    const price = last
      ? roundMoney(totalAmount - assigned, currency)
      : weightTotal > 0
        ? roundMoney((totalAmount * weights[i]) / weightTotal, currency)
        : roundMoney(totalAmount / nights.length, currency);
    assigned += price;
    return { date: n.date, price };
  });
}

export const pendingRoomChargeId = (reservationId: string, date: string) =>
  `fi-na-${reservationId}-${date}`;

export function storedRoomCharge(items: FolioItem[], date: string): FolioItem | undefined {
  return items.find((f) => f.kind === "room" && !f.voided && f.date === date);
}

export function roomChargeFolioId(items: FolioItem[], date: string, defaultFolioId: string): string {
  return storedRoomCharge(items, date)?.folioId ?? defaultFolioId;
}

export function roomChargeTotalForFolio(
  nights: RoomNightCharge[],
  items: FolioItem[],
  folioId: string,
  defaultFolioId: string,
): number {
  return nights
    .filter((n) => roomChargeFolioId(items, n.date, defaultFolioId) === folioId)
    .reduce((a, n) => a + (n.price ?? 0), 0);
}

// FREEZE1-20261217: Folio goc = ten "Folio 1" truoc, roi created_at som
// nhat, roi id — mot dinh nghia duy nhat cho moi man hinh.
export type FolioLike = Pick<Folio, "id" | "name"> & { createdAt?: string };
export function sortFolios<T extends FolioLike>(folios: T[]): T[] {
  return [...folios].sort((a, b) =>
    (a.name === "Folio 1" ? 0 : 1) - (b.name === "Folio 1" ? 0 : 1)
    || String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? ""))
    || a.id.localeCompare(b.id));
}
export function firstFolioOf<T extends FolioLike>(folios: T[]): T | undefined {
  return sortFolios(folios)[0];
}
