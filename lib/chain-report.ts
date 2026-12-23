// AUDIT1260-20261224 — Bao cao chuoi quy USD ve VND co dinh 26.500, tong 1 VND.
// AUDIT1258-20261224 — lib/chain-report.ts: dinh nghia OCC + doanh thu
// phong dung chung Bao cao chuoi (/chain), Tong quan va Bao cao 1 toa.
// OCC = dem phong da ban (confirmed/in_house/checked_out) / dem phong
// ban duoc (tru Ngung ban HK + Blocked Dates + Out of Service).
// Doanh thu = gia tung dem da chot (nightly_rates) cat theo khoang ngay.

import { roundMoney } from "./money";

export const CHAIN_SENTINEL = "AUDIT1260-20261224";
export const CHAIN_USD_VND_RATE = 26500;
export const chainRevenueVnd = (amount: number, currency: string): number =>
  roundMoney((currency || "VND").toUpperCase() === "USD" ? amount * CHAIN_USD_VND_RATE : amount, "VND");

export const CHAIN_CHANNELS = [
  { key: "agoda", label: "Agoda" },
  { key: "ctrip", label: "Trip.com / CTrip" },
  { key: "expedia", label: "Expedia" },
  { key: "traveloka", label: "Traveloka" },
  { key: "booking_com", label: "Booking.com" },
  { key: "other", label: "Khác" },
] as const;
export type ChainChannelKey = (typeof CHAIN_CHANNELS)[number]["key"];

export const SOLD_STATUSES = ["confirmed", "in_house", "checked_out"] as const;
export const isSoldStatus = (status: string | null | undefined): boolean =>
  status === "confirmed" || status === "in_house" || status === "checked_out";

// Bo dau + chi giu chu/so de "Booking.com", "booking_com", "BOOKING-COM"
// va "CTrip / Trip.com" deu ve 1 dang so sanh duoc.
const squash = (v: string | null | undefined): string =>
  (v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

// Nhan dien 1 chuoi nguon/kenh. Tra null khi la nguon chung (website,
// le tan, di bo toi...) de nguon con lai duoc xet tiep; Airbnb la kenh
// xac dinh nen ve "other" ngay, khong bi nguon khac ghi de.
function matchChannel(raw: string | null | undefined): ChainChannelKey | null {
  const s = squash(raw);
  if (!s) return null;
  if (s.includes("agoda") || s.includes("priceline")) return "agoda";
  if (s.includes("ctrip") || s.includes("tripcom") || s === "trip") return "ctrip";
  if (s.includes("expedia")) return "expedia";
  if (s.includes("traveloka")) return "traveloka";
  if (s.includes("booking")) return "booking_com";
  if (s.includes("airbnb")) return "other";
  return null;
}

// Kenh OTA xac dinh thang nguon ghi lech (nhu bookingSourceLabel);
// don truc tiep (channel chung) thi xet nguon dat phong (vd Traveloka
// ghi tay o Sources). Khong nhan ra thi "Khac" (gom Airbnb/Website/
// Le tan/dai ly...), khong bao gio mat doanh thu.
export function normalizeChainChannel(
  channelCode?: string | null,
  sourceCode?: string | null,
  sourceName?: string | null,
): ChainChannelKey {
  return (
    matchChannel(channelCode) ??
    matchChannel(sourceCode) ??
    matchChannel(sourceName) ??
    "other"
  );
}

// ---------- Ngay (ISO yyyy-mm-dd, tinh theo UTC de khong lech mui gio) ----------
const DAY_MS = 86_400_000;
export const isISODate = (v: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(v + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
};
export const addDaysISO = (iso: string, n: number): string =>
  new Date(Date.parse(iso + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);
export const nightsBetweenISO = (from: string, toExclusive: string): number =>
  Math.round((Date.parse(toExclusive + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY_MS);
// Thang "yyyy-mm" -> [ngay 1, ngay 1 thang sau). Sai dinh dang tra null.
export function monthRangeISO(month: string): { from: string; toExclusive: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const from = `${m[1]}-${m[2]}-01`;
  const toExclusive = mo === 12 ? `${y + 1}-01-01` : `${m[1]}-${String(mo + 1).padStart(2, "0")}-01`;
  return { from, toExclusive };
}

// ---------- Kieu du lieu vao ----------
export type ChainHotel = { id: string; name: string; currency: string };
export type ChainRoom = { hotelId: string; number: string; housekeepingStatus: string };
export type ChainBlock = {
  hotelId: string;
  roomNumber: string;
  fromDate: string; // dem dau bi chan
  toDate: string; // dem cuoi bi chan (tinh ca dem nay)
  kind: string; // out_of_order (Blocked Dates) | out_of_service
};
export type ChainReservation = {
  id: string;
  hotelId: string;
  status: string;
  checkIn: string;
  checkOut: string;
  channelCode?: string | null;
  sourceCode?: string | null;
  sourceName?: string | null;
  totalAmount: number;
  nightlyRates?: Record<string, number> | null;
  roomCount: number; // so phong vat ly da gan (0 = chua gan, tinh 1)
};

// Doanh thu phong 1 dem: gia da chot tung dem; don cu thieu snapshot
// moi chia deu tong don (fallback=true de man hinh bao ro, khong im lang).
export function nightlyRevenueForDate(
  r: Pick<ChainReservation, "checkIn" | "checkOut" | "totalAmount" | "nightlyRates">,
  date: string,
): { amount: number; fallback: boolean } {
  const v = r.nightlyRates?.[date];
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return { amount: v, fallback: false };
  const nights = Math.max(nightsBetweenISO(r.checkIn, r.checkOut), 1);
  const total = Number.isFinite(r.totalAmount) ? r.totalAmount : 0;
  return { amount: total / nights, fallback: true };
}

// Phong khong ban duoc 1 dem: Ngung ban o Buong phong (HK out_of_order)
// + ca 2 loai chan theo ngay. Set de 1 phong khong bi tru 2 lan.
export function unsellableRoomNumbersOn(
  rooms: Pick<ChainRoom, "number" | "housekeepingStatus">[],
  blocks: Pick<ChainBlock, "roomNumber" | "fromDate" | "toDate">[],
  date: string,
): Set<string> {
  const known = new Set(rooms.map((r) => String(r.number).trim()));
  const out = new Set<string>();
  for (const r of rooms) {
    if (r.housekeepingStatus === "out_of_order") out.add(String(r.number).trim());
  }
  for (const b of blocks) {
    const n = String(b.roomNumber).trim();
    // Chan tro phong khong con ton tai thi khong tru ton ao.
    if (known.has(n) && b.fromDate <= date && date <= b.toDate) out.add(n);
  }
  return out;
}

export type ChainHotelRow = {
  hotel: ChainHotel;
  totalRooms: number;
  soldRoomNights: number;
  sellableRoomNights: number;
  unsellableRoomNights: number;
  occupancyPct: number | null; // null khi khong co phong ban duoc; >100 khi ban vuot ton
  revenueByChannel: Record<ChainChannelKey, number>;
  totalRevenue: number;
  fallbackNights: number;
};

const emptyRevenue = (): Record<ChainChannelKey, number> => ({
  agoda: 0, ctrip: 0, expedia: 0, traveloka: 0, booking_com: 0, other: 0,
});

// Tinh cho tung toa da tao (toa chua co phong/don van co 1 dong 0).
// Khoang [from, toExclusive): dem cuoi tinh la ngay truoc toExclusive.
export function computeChainReport(
  hotels: ChainHotel[],
  rooms: ChainRoom[],
  blocks: ChainBlock[],
  reservations: ChainReservation[],
  from: string,
  toExclusive: string,
): ChainHotelRow[] {
  const nights = Math.max(nightsBetweenISO(from, toExclusive), 0);
  return hotels.map((hotel) => {
    const hotelRooms = rooms.filter((r) => r.hotelId === hotel.id);
    const hotelBlocks = blocks.filter((b) => b.hotelId === hotel.id);
    let sellableRoomNights = 0;
    let unsellableRoomNights = 0;
    for (let i = 0; i < nights; i++) {
      const day = addDaysISO(from, i);
      const unsellable = unsellableRoomNumbersOn(hotelRooms, hotelBlocks, day).size;
      unsellableRoomNights += unsellable;
      sellableRoomNights += Math.max(hotelRooms.length - unsellable, 0);
    }

    let soldRoomNights = 0;
    let fallbackNights = 0;
    const revenueByChannel = emptyRevenue();
    for (const r of reservations) {
      if (r.hotelId !== hotel.id || !isSoldStatus(r.status)) continue;
      const clipFrom = r.checkIn > from ? r.checkIn : from;
      const clipTo = r.checkOut < toExclusive ? r.checkOut : toExclusive;
      const clipped = nightsBetweenISO(clipFrom, clipTo);
      if (clipped <= 0) continue;
      soldRoomNights += clipped * Math.max(1, Math.floor(r.roomCount) || 1);
      const channel = normalizeChainChannel(r.channelCode, r.sourceCode, r.sourceName);
      for (let i = 0; i < clipped; i++) {
        const rev = nightlyRevenueForDate(r, addDaysISO(clipFrom, i));
        revenueByChannel[channel] += rev.amount;
        if (rev.fallback) fallbackNights++;
      }
    }
    for (const k of Object.keys(revenueByChannel) as ChainChannelKey[]) {
      revenueByChannel[k] = chainRevenueVnd(revenueByChannel[k], hotel.currency);
    }
    const totalRevenue = roundMoney(
      CHAIN_CHANNELS.reduce((a, c) => a + revenueByChannel[c.key], 0),
      "VND",
    );
    return {
      hotel,
      totalRooms: hotelRooms.length,
      soldRoomNights,
      sellableRoomNights,
      unsellableRoomNights,
      occupancyPct: sellableRoomNights > 0 ? (soldRoomNights / sellableRoomNights) * 100 : null,
      revenueByChannel,
      totalRevenue,
      fallbackNights,
    };
  });
}

export type ChainTotal = {
  hotelCount: number;
  soldRoomNights: number;
  sellableRoomNights: number;
  occupancyPct: number | null;
  revenueByChannel: Record<ChainChannelKey, number>;
  totalRevenue: number;
};

// Tong chuoi duy nhat VND; doanh thu tung toa da quy USD o computeChainReport.
export function chainTotal(rows: ChainHotelRow[]): ChainTotal {
  const t: ChainTotal = {
    hotelCount: rows.length, soldRoomNights: 0, sellableRoomNights: 0,
    occupancyPct: null, revenueByChannel: emptyRevenue(), totalRevenue: 0,
  };
  for (const row of rows) {
    t.soldRoomNights += row.soldRoomNights;
    t.sellableRoomNights += row.sellableRoomNights;
    for (const c of CHAIN_CHANNELS) t.revenueByChannel[c.key] += row.revenueByChannel[c.key];
    t.totalRevenue += row.totalRevenue;
  }
  t.occupancyPct = t.sellableRoomNights > 0 ? (t.soldRoomNights / t.sellableRoomNights) * 100 : null;
  for (const c of CHAIN_CHANNELS) t.revenueByChannel[c.key] = roundMoney(t.revenueByChannel[c.key], "VND");
  t.totalRevenue = roundMoney(t.totalRevenue, "VND");
  return t;
}
