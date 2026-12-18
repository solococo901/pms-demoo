// CURR3-20261218 — rut ngan dich vu/thue dem giu tien theo tien te.
// CASE39FIX3-20261215
// CASE29FIX3-20261214 — nhan tra som: ngay thuc te + ngay kenh giu nguyen.
// CASE24FIX-20261213 — tra som giu tien: dem chua o thanh doanh thu phong Folio.
import { supabase } from "@/lib/supabase";
import { writeAuditLog } from "@/lib/audit-log";
import { folioExtrasTotal, folioServiceVatTotal, roomVatCodeOf, roomVatRateOf } from "@/lib/booking-rules";
import type { FolioItem, Reservation } from "@/lib/mock-data";
import { roundMoney } from "@/lib/money"; // CURR3-20261218

const perNight = (label: string) => {
  // Nhan wizard: "An sang — 1 × 3 dem"; cung nhan x3 dem / 3 nights.
  const all = [...label.matchAll(/(\d+)\s*(?:đêm|dem|nights?)/gi)];
  return all.length > 0 ? Number(all[all.length - 1][1]) : null;
};
const adjustable = (f: FolioItem, usedNights: number) => {
  const n = perNight(f.label);
  return !f.voided && !f.method && f.kind !== "room" && f.kind !== "adjustment" && !f.invoiceId && n !== null && n > usedNights && f.amount > 0;
};
export function adjustedServiceItems(items: FolioItem[], usedNights: number, currency?: string): FolioItem[] {
  return items.map((f) => {
    if (!adjustable(f, usedNights)) return f;
    const n = perNight(f.label)!;
    return { ...f, amount: roundMoney(f.amount * usedNights / n, currency), taxAmount: f.taxAmount ? roundMoney(f.taxAmount * usedNights / n, currency) : f.taxAmount, label: f.label.replace(/(\d+)(\s*(?:đêm|dem|nights?))/i, `${usedNights}$2`) };
  });
}
export const adjustedExtrasDue = (items: FolioItem[], usedNights: number, currency?: string) => {
  const adj = adjustedServiceItems(items, usedNights, currency);
  return folioExtrasTotal(adj) + folioServiceVatTotal(adj);
};
export async function applyShortenServiceAdjustment(hotelId: string, accountId: string, reservationId: string, guestName: string, usedNights: number, currency?: string) {
  const { data, error } = await supabase.from("folio_items").select("id,label,amount,method,voided,kind,invoice_id,posted_at,tax_amount,tax_code,date,reservation_id").eq("reservation_id", reservationId);
  if (error) return { error: error.message, adjusted: 0 };
  const items: FolioItem[] = (data ?? []).map((f: any) => ({ id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label, amount: Number(f.amount), method: f.method ?? undefined, voided: f.voided ?? undefined, kind: f.kind ?? undefined, invoiceId: f.invoice_id ?? undefined, postedAt: f.posted_at ?? undefined, taxAmount: f.tax_amount ?? undefined, taxCode: f.tax_code ?? undefined }));
  const adj = adjustedServiceItems(items, usedNights, currency);
  let adjusted = 0;
  for (let i = 0; i < items.length; i++) {
    if (adj[i].amount === items[i].amount && adj[i].label === items[i].label) continue;
    const { data: upRows, error: upErr } = await supabase.from("folio_items").update({ amount: adj[i].amount, tax_amount: adj[i].taxAmount ?? null, label: adj[i].label }).eq("id", items[i].id).is("invoice_id", null).select("id");
    if (upErr) return { error: upErr.message, adjusted };
    if (!upRows || upRows.length === 0) return { error: `Không cập nhật được dòng dịch vụ ${items[i].label} (có thể đã xuất hoá đơn).`, adjusted };
    adjusted++;
    await writeAuditLog({ hotelId, accountId, action: "booking_updated", entityType: "reservation", entityId: reservationId, summary: `Rút ngắn dịch vụ theo đêm cho ${guestName}: ${items[i].label} ${items[i].amount} → ${adj[i].label} ${adj[i].amount}`, details: { reservationId, folioItemId: items[i].id, oldLabel: items[i].label, newLabel: adj[i].label, oldAmount: items[i].amount, newAmount: adj[i].amount, oldTaxAmount: items[i].taxAmount ?? null, newTaxAmount: adj[i].taxAmount ?? null, usedNights } });
  }
  return { adjusted };
}

const OTA_CHANNELS = ["booking_com", "expedia", "airbnb", "agoda"];
export const isChannelEarlyCheckout = (r: Reservation) =>
  r.status === "checked_out" && !!r.earlyCheckout && (!!r.channexBookingId || OTA_CHANNELS.includes(r.channelCode));
export const earlyCheckoutLabel = (r: Reservation) => { // CASE29FIX3-20261214
  if (r.status !== "checked_out" || !r.earlyCheckout || !r.actualCheckOutDate) return "";
  const short = (iso: string) => iso.slice(8, 10) + "/" + iso.slice(5, 7);
  return isChannelEarlyCheckout(r)
    ? `Đã trả sớm ${short(r.actualCheckOutDate)} · ngày kênh tới ${short(r.checkOut)} giữ nguyên`
    : `Đã trả sớm ${short(r.actualCheckOutDate)}`;
};
// CASE29FIX-20261214: reservation_rooms truoc day chi co so phong, khong co ngay ket thuc
// rieng nen thanh lich co the keo dai theo ngay cu. Ghi ngay thuc te vao
// tung dong gan phong TRUOC khi doi don; loi thi khong tra phong.
export async function syncAssignmentCheckout(reservation: Reservation, actualCheckOut: string) {
  if (reservation.roomNumbers.length === 0) return { error: undefined as string | undefined, rollback: async () => {} };
  const { data, error } = await supabase.from("reservation_rooms")
    .update({ check_in_date: reservation.checkIn, check_out_date: actualCheckOut })
    .eq("reservation_id", reservation.id).select("room_number");
  if (error) return { error: error.message, rollback: async () => {} };
  if (!data || data.length !== reservation.roomNumbers.length)
    return { error: "Không đồng bộ đủ ngày kết thúc cho phòng đã gán — tải lại rồi thử lại.", rollback: async () => {} };
  return { error: undefined as string | undefined, rollback: async () => {
    await supabase.from("reservation_rooms")
      .update({ check_in_date: reservation.checkIn, check_out_date: reservation.checkOut })
      .eq("reservation_id", reservation.id);
  } };
}

export type RetainedEarlyCheckoutInfo = {
  actualCheckOut: string; retainedTotal: number;
  retainedNights: { date: string; amount: number }[];
};
export const retainedEarlyCheckoutItemId = (reservationId: string, date: string) => `fi-early-keep-${reservationId}-${date}`;
// Ghi dong doanh thu phong cho dem chua o TRUOC khi doi don; loi thi
// khong tra phong. ID co dinh + doi chieu tong de bam lai khong ghi trung.
export async function insertRetainedEarlyCheckoutLines(
  hotelId: string, accountId: string, reservation: Reservation, info: RetainedEarlyCheckoutInfo, currency?: string,
): Promise<{ items: FolioItem[]; insertedIds: string[]; error?: string }> {
  if (info.retainedTotal <= 0) return { items: [], insertedIds: [] };
  const rate = roomVatRateOf(reservation); const code = roomVatCodeOf(reservation);
  const fmtDate = (d: string) => d.split("-").reverse().join("/");
  const wanted: FolioItem[] = info.retainedNights.filter((n) => n.amount > 0).map((n) => ({
    id: retainedEarlyCheckoutItemId(reservation.id, n.date), reservationId: reservation.id,
    date: info.actualCheckOut,
    label: `Doanh thu phòng — đêm chưa ở ${fmtDate(n.date)} (trả sớm, giữ tiền)`,
    amount: n.amount, kind: "room_revenue", quantity: 1, folioId: null,
    note: `Giữ tiền ${info.retainedNights.length} đêm chưa ở, trả phòng ${fmtDate(info.actualCheckOut)} thay vì ${fmtDate(reservation.checkOut)}`,
    taxAmount: roundMoney((n.amount * rate) / (100 + rate), currency), taxCode: code,
  }));
  if (wanted.reduce((a, f) => a + f.amount, 0) !== info.retainedTotal)
    return { items: [], insertedIds: [], error: "Phân bổ tiền các đêm chưa ở không khớp tổng giữ tiền — chưa ghi gì, tải lại trang rồi thử lại." };
  const ids = wanted.map((f) => f.id);
  const { data: existing, error: readErr } = await supabase.from("folio_items")
    .select("id,reservation_id,date,label,amount,method,voided,kind,note,quantity,folio_id,invoice_id,created_at,posted_at,tax_amount,tax_code")
    .in("id", ids);
  if (readErr) return { items: [], insertedIds: [], error: readErr.message };
  const existingById = new Map((existing ?? []).map((f: any) => [String(f.id), f]));
  for (const f of wanted) {
    const old = existingById.get(f.id);
    if (old && (old.voided || old.reservation_id !== reservation.id || Number(old.amount) !== f.amount || old.kind !== "room_revenue"))
      return { items: [], insertedIds: [], error: `Dòng giữ tiền đêm ${fmtDate(f.date)} đã tồn tại nhưng không khớp — kiểm tra Folio trước khi trả phòng để không ghi trùng.` };
  }
  const missing = wanted.filter((f) => !existingById.has(f.id));
  let insertedIds: string[] = [];
  if (missing.length > 0) {
    const { error } = await supabase.from("folio_items").insert(missing.map((f) => ({
      id: f.id, reservation_id: f.reservationId, hotel_id: hotelId, account_id: accountId,
      date: f.date, label: f.label, amount: f.amount, note: f.note ?? null, quantity: 1,
      kind: "room_revenue", folio_id: null, tax_amount: f.taxAmount ?? 0, tax_code: f.taxCode ?? null,
    })));
    if (error) return { items: [], insertedIds: [], error: error.message };
    insertedIds = missing.map((f) => f.id);
  }
  const items = wanted.map((f) => {
    const old = existingById.get(f.id);
    return old ? { ...f, createdAt: old.created_at ?? undefined, postedAt: old.posted_at ?? undefined, invoiceId: old.invoice_id ?? undefined } : f;
  });
  if (insertedIds.length > 0) await writeAuditLog({
    hotelId, accountId, action: "room_revenue_added", entityType: "reservation", entityId: reservation.id,
    summary: `Trả sớm giữ tiền ${reservation.guestName}: ghi doanh thu phòng ${info.retainedTotal} cho ${info.retainedNights.length} đêm chưa ở`,
    details: { reservationId: reservation.id, actualCheckOut: info.actualCheckOut, oldCheckOut: reservation.checkOut, retainedTotal: info.retainedTotal, retainedNights: info.retainedNights, folioItemIds: insertedIds },
  });
  return { items, insertedIds };
}
export async function rollbackRetainedEarlyCheckoutLines(insertedIds: string[]): Promise<void> {
  if (insertedIds.length === 0) return;
  await supabase.from("folio_items").delete().in("id", insertedIds).is("invoice_id", null);
}
export const isRetainedEarlyCheckoutItem = (f: FolioItem, reservationId: string) =>
  f.id.startsWith(`fi-early-keep-${reservationId}-`);
export const withoutRetainedEarlyCheckoutItems = (items: FolioItem[], reservationId: string) =>
  items.filter((f) => !isRetainedEarlyCheckoutItem(f, reservationId));
// Chon rut ngan sau 1 lan giu tien loi: go dong giu tien chua xuat hoa don.
export async function deleteRetainedEarlyCheckoutLines(reservationId: string, info: RetainedEarlyCheckoutInfo): Promise<{ error?: string }> {
  const ids = info.retainedNights.map((n) => retainedEarlyCheckoutItemId(reservationId, n.date));
  if (ids.length === 0) return {};
  const { data, error } = await supabase.from("folio_items").select("id,invoice_id").in("id", ids);
  if (error) return { error: error.message };
  if ((data ?? []).some((f: any) => f.invoice_id)) return { error: "Dòng giữ tiền đêm chưa ở đã xuất hoá đơn — huỷ hoá đơn trước khi rút ngắn kỳ ở." };
  const { error: delErr } = await supabase.from("folio_items").delete().in("id", ids).is("invoice_id", null);
  return delErr ? { error: delErr.message } : {};
}
