"use client";
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE24FIX-20261213 — hop tra som; giu tien tach dem thuc o + dem giu tien.
import { useEffect } from "react";
import type { FolioItem, Reservation } from "@/lib/mock-data";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import { folioExtrasTotal, folioServiceVatTotal, paymentBreakdown, roomExclusiveAmount, roomExclusiveAmountWithItems } from "@/lib/booking-rules";

export type EarlyCheckoutChoice = "shorten" | "keep";
export type EarlyCheckoutInfo = {
  actualCheckOut: string; unusedNights: number; newTotal: number;
  trimmedNightlyRates: Record<string, number>; isChannel: boolean;
  retainedTotal: number; retainedNights: { date: string; amount: number }[];
};
const DAY = 86400000;
const time = (d: string) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => new Date(time(d) + n * DAY).toISOString().slice(0, 10);
const nights = (a: string, b: string) => Math.round((time(b) - time(a)) / DAY);
const fmt = (d: string) => d.split("-").reverse().join("/");
export const OTA_CHANNELS = ["booking_com", "expedia", "airbnb", "agoda"];

export function earlyCheckoutInfo(r: Reservation, today: string, currency?: string): EarlyCheckoutInfo | null {
  if (r.status !== "in_house" || !today || today >= r.checkOut) return null;
  const minOut = addDays(r.checkIn, 1);
  const actualCheckOut = today > minOut ? today : minOut;
  if (actualCheckOut >= r.checkOut) return null;
  const totalNights = Math.max(1, nights(r.checkIn, r.checkOut));
  const usedNights = Math.max(1, nights(r.checkIn, actualCheckOut));
  let newTotal: number;
  const usedDates = Array.from({ length: usedNights }, (_, i) => addDays(r.checkIn, i));
  const unusedDates = Array.from({ length: totalNights - usedNights }, (_, i) => addDays(actualCheckOut, i));
  const rawOf = (d: string) => {
    const v = r.nightlyRates?.[d];
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : r.totalAmount / totalNights;
  };
  if (r.nightlyRates && Object.keys(r.nightlyRates).length > 0) {
    const knownEntries = usedDates.filter((d) => typeof r.nightlyRates?.[d] === "number");
    const known = knownEntries.reduce((s, d) => s + Number(r.nightlyRates?.[d] || 0), 0);
    newTotal = roundMoney(known + (usedNights - knownEntries.length) * (r.totalAmount / totalNights), currency);
  } else newTotal = roundMoney(r.totalAmount * usedNights / totalNights, currency);
  newTotal = Math.max(0, Math.min(r.totalAmount, newTotal));
  const allocate = (dates: string[], target: number) => {
    const raw = dates.map(rawOf); const sum = raw.reduce((a, b) => a + b, 0); let assigned = 0;
    return dates.map((date, i) => {
      const amount = i === dates.length - 1 ? Math.max(0, roundMoney(target - assigned, currency))
        : sum > 0 ? roundMoney(raw[i] * target / sum, currency) : roundMoney(target / dates.length, currency);
      assigned += amount; return { date, amount };
    });
  };
  const retainedTotal = Math.max(0, r.totalAmount - newTotal);
  return {
    actualCheckOut, unusedNights: totalNights - usedNights, newTotal,
    trimmedNightlyRates: Object.fromEntries(allocate(usedDates, newTotal).map((n) => [n.date, n.amount])),
    retainedTotal, retainedNights: allocate(unusedDates, retainedTotal),
    isChannel: !!r.channexBookingId || OTA_CHANNELS.includes(r.channelCode),
  };
}

const usedNightsLabel = (info: EarlyCheckoutInfo) => `${Object.keys(info.trimmedNightlyRates).length} đêm`;

export default function EarlyCheckoutDialog({ reservation: r, info, extrasDue, extrasDueKeep, folioItems, currency, onChoose, onCancel }: {
  reservation: Reservation; info: EarlyCheckoutInfo; extrasDue: number; extrasDueKeep?: number; folioItems?: FolioItem[]; currency?: string;
  onChoose: (choice: EarlyCheckoutChoice) => void; onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  // extrasDue = dich vu + VAT10 (man hinh truyen vao, cung cach tinh voi chan tra phong);
  // thue phong cong them tinh lai theo tong sau rut ngan / tong cu de 4 man hinh ra cung 1 so.
  // No khach chuyen AR (du lieu cu) khong tru vao no quay; chi phan kenh.
  const transferredChannel = r.transferredChannelAmount ?? 0;
  const balanceAfterShorten = info.newTotal + extrasDue + roomExclusiveAmount({ ...r, checkOut: info.actualCheckOut, totalAmount: info.newTotal, nightlyRates: info.trimmedNightlyRates }, currency) - r.paidAmount - transferredChannel;
  const balanceKeep = r.totalAmount + (extrasDueKeep ?? extrasDue) + roomExclusiveAmount(r, currency) - r.paidAmount - transferredChannel;
  // Don kenh thu ho: chi phat sinh tai quay chan tra phong, tien phong
  // kenh chua ve khong chan. Tinh dung paymentBreakdown nhu guard cuoi.
  const ownItems = folioItems ?? [];
  const deskDueKeep = paymentBreakdown(r, r.totalAmount + folioExtrasTotal(ownItems) + folioServiceVatTotal(ownItems) + roomExclusiveAmountWithItems(r, ownItems, currency), ownItems, transferredChannel, transferredChannel, currency).deskCollectible;
  const money = (v: number) => formatMoneyExact(v, currency);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-transparent p-4" onClick={onCancel}>
      <div className="w-full max-w-lg rounded-xl border border-line bg-surface p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-bold text-ink">Trả phòng sớm — {r.guestName}</h2>
        <div className="mt-3 space-y-1.5 text-sm text-ink">
          <p>Ngày đi dự kiến <b>{fmt(r.checkOut)}</b> → thực tế <b>{fmt(info.actualCheckOut)}</b> · còn <b>{info.unusedNights} đêm</b> chưa ở.</p>
          <p>Tổng tiền phòng cũ <b>{money(r.totalAmount)}</b>{info.isChannel ? "" : <> → nếu rút ngắn <b>{money(info.newTotal)}</b></>} · đã thu <b>{money(r.paidAmount)}</b>.</p>
          {!info.isChannel && <p>{balanceAfterShorten > 0 ? <>Sau rút ngắn còn nợ <b>{money(balanceAfterShorten)}</b>.</> : balanceAfterShorten < 0 ? <>Sau rút ngắn cần hoàn/trả lại khoảng <b>{money(-balanceAfterShorten)}</b> (ghi hoàn tiền trong Folio).</> : "Sau rút ngắn không còn nợ."}</p>}
          {info.isChannel && <p className="rounded-lg bg-warning-soft px-3 py-2 text-warning">Đơn kênh: giữ nguyên ngày và tổng tiền trên OTA. PMS chỉ check-out và mở lại tồn {info.unusedNights} đêm; hoàn tiền/hoa hồng xử lí trên OTA.</p>}
          {(info.isChannel ? deskDueKeep : Math.min(balanceAfterShorten, balanceKeep)) > 0 && <p className="rounded-lg bg-danger-soft px-3 py-2 font-semibold text-danger">Khách còn nợ tại quầy {money(info.isChannel ? deskDueKeep : Math.min(balanceAfterShorten, balanceKeep))} — thu đủ tiền mới trả phòng được, không có ngoại lệ.{info.isChannel && r.paymentCollector === "channel_collect" ? " Tiền phòng kênh thu hộ không chặn trả phòng." : ""}</p>}
          {!info.isChannel && <p className="text-muted">Giữ nguyên tiền: Folio ghi {money(info.newTotal)} tiền {usedNightsLabel(info)} thực ở + {money(info.retainedTotal)} doanh thu phòng {info.unusedNights} đêm chưa ở.{balanceKeep > 0 ? ` Khách còn nợ ${money(balanceKeep)}.` : ""}</p>}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button onClick={onCancel} className="cb-btn-ghost px-4 py-2 text-sm">Huỷ</button>
          {!info.isChannel && <button disabled={balanceKeep > 0} onClick={() => onChoose("keep")} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">Giữ nguyên tiền và trả phòng</button>}
          <button disabled={(info.isChannel ? deskDueKeep : balanceAfterShorten) > 0} onClick={() => onChoose(info.isChannel ? "keep" : "shorten")} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">
            {info.isChannel ? "Check-out và mở lại tồn" : "Rút ngắn kỳ ở và trả phòng"}
          </button>
        </div>
      </div>
    </div>
  );
}
