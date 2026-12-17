// SPLITREMOVE1-20261217 — Quick Edit Remove segment: gop doan sau ve doan truoc.
// Theo Cloudbeds: Remove doan khong can, tra dem ve doan con lai, Save Updates.

import type { BaseRatePeriod, FolioItem, RatePlan, Reservation } from "@/lib/mock-data";
import {
  computeTaxLines, departureError, folioExtrasTotal, folioServiceVatTotal,
  isTrueChannelBooking, nightsBetween, roomFits, roomsLeftRange, stayLengthError,
  type AvailabilityData, type StayRestrictions,
} from "@/lib/booking-rules";
import {
  activeInvoiceBlock, combinePricingDetailed, isSplitTransferItem,
  transferItemsBetween, validateCombine, type InvoiceLike,
} from "@/lib/split-stay";
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { writeAuditLog } from "@/lib/audit-log";
import { fetchAllPages } from "@/lib/paged-query";
import { supabase } from "@/lib/supabase";

export type CombinePreview = {
  oldTotal: number; newTotal: number; paid: number; balance: number;
  combined: Reservation; removedIds: string[]; warnings: string[];
};
export type CombineResult = CombinePreview & {
  reservations: Reservation[]; folioItems: FolioItem[];
};

type Opts = {
  hotelId: string; accountId: string; segments: Reservation[]; removedIds: string[];
  plans: RatePlan[]; overrides: Record<string, number>; basePeriods: BaseRatePeriod[];
  restrictions: StayRestrictions; availData: AvailabilityData; currency: string;
  typeNames: Record<string, string>; folioItems: FolioItem[]; invoices: InvoiceLike[];
};

const fmtD = (d: string) => d.split("-").reverse().join("/");

function pairsToCombine(segments: Reservation[], removedIds: string[]) {
  const removed = new Set(removedIds);
  const pairs: { first: Reservation; second: Reservation }[] = [];
  let first = segments[0];
  for (const second of segments.slice(1)) {
    if (!removed.has(second.id)) { first = second; continue; }
    pairs.push({ first, second });
    first = { ...first, checkOut: second.checkOut };
  }
  return pairs;
}

export function previewCombineSplit(opts: Opts): CombinePreview & { error?: string } {
  const { segments, removedIds } = opts;
  const oldTotal = segments.reduce((a, s) => a + s.totalAmount, 0);
  const paid = segments.reduce((a, s) => a + s.paidAmount, 0);
  const base: CombinePreview = {
    oldTotal, newTotal: oldTotal, paid, balance: oldTotal - paid,
    combined: segments[0], removedIds, warnings: [],
  };
  if (segments.length < 2) return { ...base, error: "Đơn này không còn đoạn tách kỳ để gộp." };
  if (removedIds.length === 0) return { ...base, error: "Bấm Remove ở đoạn không muốn tách nữa, các đêm sẽ trả về đoạn trước." };
  if (removedIds.includes(segments[0].id))
    return { ...base, error: "Giữ đoạn đầu làm đoạn còn lại — bấm Remove ở đoạn sau để trả các đêm về đoạn trước." };
  if (segments.some((s) => s.roomNumbers.length > 1))
    return { ...base, error: "Đoạn nhiều phòng chưa gộp trên Lịch phòng được — mở trang chi tiết đơn để kiểm tra từng phòng." };
  if (segments.some((s) => isTrueChannelBooking(s)))
    return { ...base, error: "Đơn kênh OTA không gộp/sửa tách kỳ trong PMS — sửa trên kênh rồi kéo revision về." };
  const pairs = pairsToCombine(segments, removedIds);
  let combined = segments[0];
  let newTotal = segments.filter((s) => !removedIds.includes(s.id)).reduce((a, s) => a + s.totalAmount, 0);
  const warnings: string[] = [];
  // Mo phong tung cap: doan truoc keo dai, gia neo tong da chot 2 doan.
  const simulated = new Map(segments.map((s) => [s.id, { ...s }]));
  for (const pair of pairs) {
    const first = simulated.get(pair.first.id) ?? pair.first;
    const second = pair.second;
    const plan = opts.plans.find((p) => p.id === first.ratePlanId);
    const secondPlan = opts.plans.find((p) => p.id === second.ratePlanId);
    if (!plan) return { ...base, error: "Không tìm thấy gói giá của đoạn còn lại — không tính được tiền sau khi gộp." };
    const check = validateCombine(first, second, {
      data: opts.availData, invoices: opts.invoices, folioItems: opts.folioItems,
      restrictions: opts.restrictions, plan, roomTypeName: opts.typeNames[first.roomTypeId],
    });
    if (!check.ok) return { ...base, error: check.error };
    warnings.push(...check.warnings);
    const depErr = departureError(opts.restrictions, plan.id, second.checkOut, first.checkOut);
    if (depErr) return { ...base, error: depErr };
    const stayErr = stayLengthError(opts.restrictions, plan.id, first.checkIn, nightsBetween(first.checkIn, second.checkOut));
    if (stayErr) return { ...base, error: stayErr };
    const pricing = combinePricingDetailed({
      first, second, plan, secondPlan, allPlans: opts.plans,
      overrides: opts.overrides, baseRatePeriods: opts.basePeriods,
      folioItems: opts.folioItems, currency: opts.currency,
    });
    if (pricing.breakdown.perNight.some((n) => n.date >= second.checkIn && n.price === null))
      return { ...base, error: `Chưa có giá các đêm từ ${fmtD(second.checkIn)} theo gói đoạn còn lại — nhập giá ở Lịch giá rồi gộp lại.` };
    newTotal += pricing.total - first.totalAmount;
    combined = {
      ...first, checkOut: second.checkOut, totalAmount: pricing.total,
      nightlyRates: pricing.nightlyRates, paidAmount: first.paidAmount + second.paidAmount,
      transferredAmount: (first.transferredAmount ?? 0) + (second.transferredAmount ?? 0),
      transferredChannelAmount: (first.transferredChannelAmount ?? 0) + (second.transferredChannelAmount ?? 0),
    };
    simulated.set(first.id, combined);
  }
  const keptItems = opts.folioItems.filter((f) => segments.some((s) => s.id === f.reservationId));
  const extras = folioExtrasTotal(keptItems) + folioServiceVatTotal(keptItems);
  const keptSegments = [...simulated.values()].filter((seg) => !removedIds.includes(seg.id));
  const roomExclusive = keptSegments.reduce((sum, seg) => sum + computeTaxLines({
    booking: seg, items: keptItems.filter((f) => f.reservationId === seg.id),
    nightlyPrices: Object.entries(seg.nightlyRates ?? {}).map(([date, price]) => ({ date, price })),
  }).roomExclusive, 0);
  const transferred = segments.reduce((a, s) => a + (s.transferredAmount ?? 0), 0);
  return {
    oldTotal, newTotal, paid, removedIds, warnings,
    balance: newTotal + extras + roomExclusive - paid - transferred,
    combined,
  };
}

type Row = Record<string, unknown>;
const errText = (e: unknown) => {
  if (!e) return "";
  if (typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
};

async function combinePair(opts: Opts, firstIn: Reservation, second: Reservation, allSegments: Reservation[]) {
  const first = firstIn;
  const plan = opts.plans.find((p) => p.id === first.ratePlanId);
  const secondPlan = opts.plans.find((p) => p.id === second.ratePlanId);
  if (!plan) throw new Error("Không tìm thấy gói giá của đoạn còn lại.");
  // Doc lai du lieu moi nhat cua 2 doan truoc khi ghi.
  const [folioRes, invRes, guestsRes, firstGuestsRes, notesRes, arRes, foliosRes, firstFoliosRes, roomsRes] = await Promise.all([
    fetchAllPages((from, to) => supabase.from("folio_items").select("*").in("reservation_id", [first.id, second.id]).order("id").range(from, to)),
    fetchAllPages((from, to) => supabase.from("invoices").select("*").in("reservation_id", [first.id, second.id]).order("id").range(from, to)),
    fetchAllPages((from, to) => supabase.from("reservation_guests").select("*").eq("reservation_id", second.id).order("id").range(from, to)),
    fetchAllPages((from, to) => supabase.from("reservation_guests").select("*").eq("reservation_id", first.id).order("id").range(from, to)),
    fetchAllPages((from, to) => supabase.from("reservation_notes").select("id").eq("reservation_id", second.id).order("id").range(from, to)),
    fetchAllPages((from, to) => supabase.from("ar_entries").select("id, amount, debtor_type").eq("reservation_id", second.id).order("id").range(from, to)),
    fetchAllPages((from, to) => supabase.from("folios").select("id, name, created_at").eq("reservation_id", second.id).order("id").range(from, to)),
    fetchAllPages((from, to) => supabase.from("folios").select("id, name, created_at").eq("reservation_id", first.id).order("id").range(from, to)),
    fetchAllPages((from, to) => supabase.from("reservation_rooms").select("room_number, locked, check_in_date, check_out_date").eq("reservation_id", second.id).order("room_number").range(from, to)),
  ]);
  const loadErr = [folioRes, invRes, guestsRes, firstGuestsRes, notesRes, arRes, foliosRes, firstFoliosRes, roomsRes]
    .map((x) => x.error).find(Boolean);
  if (loadErr) throw new Error("Không đọc được dữ liệu đoạn sau nên chưa gộp: " + errText(loadErr));
  const folioItems: FolioItem[] = (folioRes.data as Row[]).map((f) => ({
    id: String(f.id), reservationId: String(f.reservation_id), date: String(f.date), label: String(f.label),
    amount: Number(f.amount), method: (f.method as string | null) ?? undefined,
    voided: (f.voided as boolean | null) ?? undefined, kind: (f.kind as FolioItem["kind"]) ?? undefined,
    folioId: (f.folio_id as string | null) ?? undefined, invoiceId: (f.invoice_id as string | null) ?? undefined,
    postedAt: (f.posted_at as string | null) ?? undefined, taxAmount: (f.tax_amount as number | null) ?? undefined,
    taxCode: (f.tax_code as string | null) ?? undefined, transferId: (f.transfer_id as string | null) ?? undefined,
    paymentSource: (f.payment_source as FolioItem["paymentSource"]) ?? undefined,
    quantity: (f.quantity as number | null) ?? undefined,
  }));
  const invoices: InvoiceLike[] = (invRes.data as Row[]).map((i) => ({
    id: String(i.id), reservationId: String(i.reservation_id), number: String(i.number ?? i.id),
    kind: i.kind as InvoiceLike["kind"], status: i.status as InvoiceLike["status"],
    lines: (i.lines as InvoiceLike["lines"]) ?? [],
  }));
  const invBlock = activeInvoiceBlock(second.id, second.checkIn, invoices, folioItems)
    ?? activeInvoiceBlock(first.id, second.checkIn, invoices, folioItems);
  if (invBlock) throw new Error(invBlock);
  const check = validateCombine(first, second, {
    data: opts.availData, invoices, folioItems, restrictions: opts.restrictions,
    plan, roomTypeName: opts.typeNames[first.roomTypeId],
  });
  if (!check.ok) throw new Error(check.error ?? "Không gộp được.");
  const dataWithoutSecond: AvailabilityData = {
    ...opts.availData, reservations: opts.availData.reservations.filter((r) => r.id !== second.id),
  };
  const left = roomsLeftRange(dataWithoutSecond, first.roomTypeId, second.checkIn, second.checkOut, first.channelCode);
  if (left.minLeft < 1)
    throw new Error(`Loại phòng ${opts.typeNames[first.roomTypeId] ?? first.roomTypeId} đã hết đêm ${left.worstDate ? fmtD(left.worstDate) : ""} — gộp lại sẽ bán lố.`);
  for (const roomNumber of first.roomNumbers) {
    const room = opts.availData.rooms.find((rm) => rm.number === roomNumber);
    if (!room) continue;
    const fits = roomFits(dataWithoutSecond, room, first.roomTypeId, first.checkIn, second.checkOut, first.id);
    if (!fits.ok) throw new Error(`Phòng ${roomNumber} không trống hết kỳ sau khi gộp: ${fits.error ?? "trùng phòng/chặn phòng"}`);
  }
  const pricing = combinePricingDetailed({
    first, second, plan, secondPlan, allPlans: opts.plans, overrides: opts.overrides,
    baseRatePeriods: opts.basePeriods, folioItems, currency: opts.currency,
  });
  if (pricing.breakdown.perNight.some((n) => n.date >= second.checkIn && n.price === null))
    throw new Error("Chưa có giá các đêm đoạn sau theo gói đoạn còn lại — nhập giá ở Lịch giá rồi gộp lại.");
  const pair = transferItemsBetween(first.id, second.id, folioItems);
  const toVoid = pair.items.filter((f) => !f.voided);
  const secondItems = folioItems.filter((f) => f.reservationId === second.id);
  const otherTransfers = secondItems.filter((f) => !f.voided && isSplitTransferItem(f) && !toVoid.some((v) => v.id === f.id));
  if (otherTransfers.length > 0)
    throw new Error("Đoạn sau còn dòng chuyển tiền không khớp cặp với đoạn trước — gộp từ đoạn cuối về trước hoặc kiểm tra ở trang chi tiết.");
  const toMove = secondItems.filter((f) => !toVoid.some((v) => v.id === f.id) && !isSplitTransferItem(f));
  const secondGuests = guestsRes.data as Row[];
  const firstGuests = firstGuestsRes.data as Row[];
  const guestKey = (g: Row) => [g.first_name, g.last_name, g.email, String(g.phone ?? "").replace(/\D/g, "")]
    .map((x) => String(x ?? "").trim().toLowerCase()).join("|");
  const firstKeys = new Set(firstGuests.map(guestKey));
  const guestsToMove = secondGuests.filter((g) => !firstKeys.has(guestKey(g)));
  const guestsToDelete = secondGuests.filter((g) => !guestsToMove.some((m) => m.id === g.id));
  const noteIds = (notesRes.data as Row[]).map((r) => String(r.id));
  const arIds = (arRes.data as Row[]).map((r) => String(r.id));
  const secondFolios = foliosRes.data as { id: string; name: string }[];
  const firstFolios = firstFoliosRes.data as { id: string; name: string }[];
  const secondInvoices = (invRes.data as Row[]).filter((i) => i.reservation_id === second.id);
  const secondRooms = roomsRes.data as Row[];
  if (secondRooms.some((r) => r.locked))
    throw new Error(`Phòng ${secondRooms.filter((r) => r.locked).map((r) => r.room_number).join(", ")} của đoạn sau đang khoá — mở khoá phòng đó trước rồi mới Remove/gộp.`);
  const needsFirstFolio = firstFolios.length === 0 && secondFolios.length > 0;
  const createdFirstFolioId = needsFirstFolio ? `fo-${Date.now()}-splitremove` : null;
  const firstDefaultFolioId = firstFolios[0]?.id ?? createdFirstFolioId;
  const firstNullLines = folioItems.filter((f) => f.reservationId === first.id && !f.folioId);
  const remaining = allSegments.filter((x) => x.id !== second.id);
  const stillSplit = remaining.length > 1;
  const paidCombined = first.paidAmount + second.paidAmount;
  const transferredCombined = (first.transferredAmount ?? 0) + (second.transferredAmount ?? 0);
  const done: string[] = [];
  const compensate = async () => {
    const errs: string[] = [];
    const run = async (label: string, q: PromiseLike<{ error: unknown }>) => {
      const { error } = await q;
      if (error) errs.push(`${label}: ${errText(error)}`);
    };
    if (done.includes("secondPatch"))
      await run("trả đoạn sau", supabase.from("reservations").update({ status: second.status, split_stay_id: second.splitStayId ?? null, split_index: second.splitIndex ?? null }).eq("id", second.id));
    if (done.includes("firstPatch"))
      await run("trả đoạn trước", supabase.from("reservations").update({ check_out: first.checkOut, total_amount: first.totalAmount, paid_amount: first.paidAmount, nightly_rates: first.nightlyRates ?? null, split_stay_id: first.splitStayId ?? null, split_index: first.splitIndex ?? null }).eq("id", first.id));
    if (done.includes("rooms") && secondRooms.length > 0)
      await run("gán lại phòng đoạn sau", supabase.from("reservation_rooms").insert(secondRooms.map((r) => ({
        reservation_id: second.id, room_number: r.room_number, locked: !!r.locked,
        check_in_date: r.check_in_date ?? second.checkIn, check_out_date: r.check_out_date ?? second.checkOut,
      }))));
    if (done.includes("firstRoomDates") && first.roomNumbers.length > 0)
      await run("trả ngày phòng đoạn trước", supabase.from("reservation_rooms").update({ check_out_date: first.checkOut }).eq("reservation_id", first.id));
    if (done.includes("voidTransfers") && toVoid.length > 0)
      await run("mở lại chuyển tiền", supabase.from("folio_items").update({ voided: false }).in("id", toVoid.map((f) => f.id)));
    if (done.includes("folioLines"))
      for (const f of toMove)
        await run("trả dòng Folio", supabase.from("folio_items").update({ reservation_id: second.id, folio_id: f.folioId ?? null }).eq("id", f.id));
    if (done.includes("folios") && secondFolios.length > 0)
      await run("trả Folio đoạn sau", supabase.from("folios").update({ reservation_id: second.id }).in("id", secondFolios.map((f) => f.id)));
    if (done.includes("firstFolioLines") && firstNullLines.length > 0)
      await run("trả dòng Folio đoạn trước", supabase.from("folio_items").update({ folio_id: null }).in("id", firstNullLines.map((f) => f.id)));
    if (done.includes("firstFolio") && createdFirstFolioId)
      await run("xoá Folio 1 vừa tạo", supabase.from("folios").delete().eq("id", createdFirstFolioId));
    if (done.includes("invoices") && secondInvoices.length > 0)
      await run("trả hoá đơn", supabase.from("invoices").update({ reservation_id: second.id }).in("id", secondInvoices.map((i) => String(i.id))));
    if (done.includes("ar") && arIds.length > 0)
      await run("trả phải thu", supabase.from("ar_entries").update({ reservation_id: second.id }).in("id", arIds));
    if (done.includes("notes") && noteIds.length > 0)
      await run("trả ghi chú", supabase.from("reservation_notes").update({ reservation_id: second.id }).in("id", noteIds));
    if (done.includes("guestsMove") && guestsToMove.length > 0)
      await run("trả khách đi cùng", supabase.from("reservation_guests").update({ reservation_id: second.id }).in("id", guestsToMove.map((g) => String(g.id))));
    return errs;
  };
  const step = async (key: string, q: PromiseLike<{ error: unknown }>): Promise<string | null> => {
    const { error } = await q;
    if (error) return errText(error);
    done.push(key);
    return null;
  };
  let err: string | null = null;
  if (createdFirstFolioId)
    err = await step("firstFolio", supabase.from("folios").insert({ id: createdFirstFolioId, reservation_id: first.id, hotel_id: opts.hotelId, account_id: opts.accountId, name: "Folio 1" }));
  if (!err && createdFirstFolioId && firstNullLines.length > 0)
    err = await step("firstFolioLines", supabase.from("folio_items").update({ folio_id: createdFirstFolioId }).in("id", firstNullLines.map((f) => f.id)));
  if (!err && guestsToMove.length > 0)
    err = await step("guestsMove", supabase.from("reservation_guests").update({ reservation_id: first.id }).in("id", guestsToMove.map((g) => String(g.id))));
  if (!err && noteIds.length > 0)
    err = await step("notes", supabase.from("reservation_notes").update({ reservation_id: first.id }).in("id", noteIds));
  if (!err && arIds.length > 0)
    err = await step("ar", supabase.from("ar_entries").update({ reservation_id: first.id }).in("id", arIds));
  if (!err && secondInvoices.length > 0)
    err = await step("invoices", supabase.from("invoices").update({ reservation_id: first.id }).in("id", secondInvoices.map((i) => String(i.id))));
  if (!err)
    for (const fo of secondFolios) {
      const name = firstFolios.some((x) => x.name === fo.name) ? `${fo.name} (đoạn sau)` : fo.name;
      err = await step("folios", supabase.from("folios").update({ reservation_id: first.id, name }).eq("id", fo.id));
      if (err) break;
    }
  if (!err && toMove.length > 0) {
    const nullLines = toMove.filter((f) => !f.folioId);
    const folioLines = toMove.filter((f) => f.folioId);
    if (nullLines.length > 0)
      err = await step("folioLines", supabase.from("folio_items").update({ reservation_id: first.id, folio_id: firstDefaultFolioId }).in("id", nullLines.map((f) => f.id)));
    if (!err && folioLines.length > 0)
      err = await step("folioLines", supabase.from("folio_items").update({ reservation_id: first.id }).in("id", folioLines.map((f) => f.id)));
  }
  if (!err && toVoid.length > 0)
    err = await step("voidTransfers", supabase.from("folio_items").update({ voided: true }).in("id", toVoid.map((f) => f.id)));
  if (!err && secondRooms.length > 0)
    err = await step("rooms", supabase.from("reservation_rooms").delete().eq("reservation_id", second.id));
  if (!err && first.roomNumbers.length > 0)
    err = await step("firstRoomDates", supabase.from("reservation_rooms").update({ check_out_date: second.checkOut }).eq("reservation_id", first.id));
  if (!err) {
    const { data, error } = await supabase.from("reservations").update({
      check_out: second.checkOut, total_amount: pricing.total, paid_amount: paidCombined,
      nightly_rates: pricing.nightlyRates,
      ...(stillSplit ? {} : { split_stay_id: null, split_index: null }),
    }).eq("id", first.id).eq("status", first.status).eq("check_in", first.checkIn)
      .eq("check_out", first.checkOut).eq("paid_amount", first.paidAmount)
      .eq("total_amount", first.totalAmount).select("id");
    if (error) err = error.message;
    else if (!data?.length) err = "Đoạn trước vừa bị sửa ở tab/máy khác — tải lại Lịch phòng rồi gộp lại.";
    else done.push("firstPatch");
  }
  if (!err) {
    const { data, error } = await supabase.from("reservations").update({
      status: "cancelled", split_stay_id: null, split_index: null,
    }).eq("id", second.id).eq("status", second.status).eq("check_in", second.checkIn)
      .eq("check_out", second.checkOut).eq("paid_amount", second.paidAmount)
      .eq("total_amount", second.totalAmount).select("id");
    if (error) err = error.message;
    else if (!data?.length) err = "Đoạn sau vừa bị sửa ở tab/máy khác — tải lại Lịch phòng rồi gộp lại.";
    else done.push("secondPatch");
  }
  if (!err && guestsToDelete.length > 0) {
    const { error } = await supabase.from("reservation_guests").delete().in("id", guestsToDelete.map((g) => String(g.id)));
    if (error) err = "xoá bản sao khách đi cùng: " + error.message;
  }
  if (err) {
    const errs = await compensate();
    throw new Error(err + (errs.length ? ` Hoàn lại chưa trọn (${errs.join("; ")}) — kiểm tra 2 đoạn trước khi thao tác tiếp.` : " Đã hoàn lại nguyên trạng 2 đoạn."));
  }
  const combined: Reservation = {
    ...first, checkOut: second.checkOut, totalAmount: pricing.total, paidAmount: paidCombined,
    nightlyRates: pricing.nightlyRates, transferredAmount: transferredCombined,
    transferredChannelAmount: (first.transferredChannelAmount ?? 0) + (second.transferredChannelAmount ?? 0),
    ...(stillSplit ? {} : { splitStayId: undefined, splitIndex: undefined }),
  };
  const updatedFolio = folioItems.map((f) => {
    if (createdFirstFolioId && firstNullLines.some((m) => m.id === f.id)) return { ...f, folioId: createdFirstFolioId };
    if (toMove.some((m) => m.id === f.id)) return { ...f, reservationId: first.id, folioId: f.folioId ?? firstDefaultFolioId ?? undefined };
    if (toVoid.some((m) => m.id === f.id)) return { ...f, voided: true };
    return f;
  });
  queueChannexDates(stayDates(first.checkIn, second.checkOut));
  const summary = `Gộp lại kỳ tách ${first.guestName}: ${fmtD(first.checkIn)} → ${fmtD(second.checkOut)} (${opts.typeNames[first.roomTypeId] ?? first.roomTypeId}), tổng tiền phòng ${pricing.total.toLocaleString("vi-VN")}`;
  const details = {
    reservationId: first.id, splitStayId: first.splitStayId, firstId: first.id, secondId: second.id,
    via: "quick_edit_remove_split", oldCombinedTotal: first.totalAmount + second.totalAmount,
    newTotal: pricing.total, paidCombined, movedFolioLines: toMove.length,
    movedGuests: guestsToMove.length, movedNotes: noteIds.length, movedAr: arIds.length,
  };
  await writeAuditLog({ hotelId: opts.hotelId, accountId: opts.accountId, action: "booking_combined", entityType: "reservation", entityId: first.id, summary, details });
  await writeAuditLog({ hotelId: opts.hotelId, accountId: opts.accountId, action: "booking_combined", entityType: "reservation", entityId: second.id, summary, details: { ...details, reservationId: second.id } });
  return { combined, folioItems: updatedFolio, warnings: check.warnings };
}

export async function combineSplitSegments(opts: Opts): Promise<CombineResult> {
  const preview = previewCombineSplit(opts);
  if (preview.error) throw new Error(preview.error);
  let segments = opts.segments.map((s) => ({ ...s }));
  let folioItems = opts.folioItems;
  const pairs = pairsToCombine(segments, opts.removedIds);
  for (const pair of pairs) {
    const first = segments.find((s) => s.id === pair.first.id) ?? pair.first;
    const result = await combinePair({ ...opts, folioItems }, first, pair.second, segments);
    segments = segments
      .filter((s) => s.id !== pair.second.id)
      .map((s) => s.id === result.combined.id ? result.combined : s);
    const byId = new Map(folioItems.map((f) => [f.id, f]));
    for (const f of result.folioItems) byId.set(f.id, f);
    folioItems = [...byId.values()];
  }
  // Danh so lai cac doan con lai 1..n (2 buoc tranh trung khoa duy nhat neu co).
  if (segments.length > 1) {
    for (let i = 0; i < segments.length; i++)
      await supabase.from("reservations").update({ split_index: 1000 + i + 1 }).eq("id", segments[i].id);
    for (let i = 0; i < segments.length; i++) {
      const { error } = await supabase.from("reservations").update({ split_index: i + 1 }).eq("id", segments[i].id);
      if (error) throw new Error("Đã gộp nhưng đánh số lại đoạn lỗi: " + error.message);
      segments[i] = { ...segments[i], splitIndex: i + 1 };
    }
  }
  const finalPreview = previewCombineSplit({ ...opts, segments: opts.segments, folioItems });
  return {
    ...preview, combined: segments[0], reservations: segments,
    folioItems, balance: finalPreview.balance,
  };
}
