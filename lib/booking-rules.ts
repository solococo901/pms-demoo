// AUDIT1278-20261225 — gia dem <=0/sai/duoi san khong ban duoc; tren tran van ban sau canh bao o man nhap o tao/sua/gia han (dem cu da chot khong bi chan nguoc).
// AUDIT1255-20261222 — dong bo gia/dong ban/in/VAT/kiem dem/tien/nhat ky.
// AUDIT1252-20261222 — Courtesy Hold chi trung khi cung phong; phong khac cung ngay van giu duoc.
// AUDIT1251-20261222 — chan phong ca 2 loai (Blocked Dates/Phòng hỏng + Out of Service/Tạm đóng) deu tru ton + chan gan/nhan/giu nhu Cloudbeds.
// AUDIT1223-20261221 — ban booking-rules dong bo wizard: co stopSellError + arrival/departureError.
// STOPSYN1-20261219 — dong ban theo goi (rate_prices.stop_sell) chan tao/sua/gia han/keo-tha; don cu giu nguyen dem cu khong bi chan nguoc.
// CURR3-20261218 — thue/chia tien/thong bao tien theo tien te khach san (VND nguyen, USD 2 le nua len).
// MVP1B-20261218 — tien kenh ghi du ca khi dieu chinh giam lam thua (so du am cho xu ly), phat sinh sau tra phong, lien ket don gia han.
// FREEZE2-20261217 — Split Cloudbeds co ban: Quick Edit moi cua, Override, tra toan ky khong huy doan sau.
// FOLIOFIX4-20261216 — dieu chinh giam VAT dung phan, hoa don co thue cong them tren phong.
// REG40FIX-20261216 — tra phong toan ky tu doan dang o, ton am giai thich duoc.
// CASE40FIX2-20261215 — khach bo di con no: admin xac nhan, AR khach, phong Chua don; tra phong thuong van chan no tuyet doi.
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE38FIX2-20261215 — cap tien kenh/quay khong vuot so con no.
// CASE37FIX-20261215 — dong tien phong cho ghi khong tinh nhu da chot thue.
// CASE28FIX-20261214 — gia han phong khac cung loai + don kenh tach don truc tiep.
// CASE27FIX2-20261214 — don dang o keo doi phong cung ngay khong bi chan ngay den qua khu.
// CASE20FIX2-20261213 — gia han trung phong vat ly: kiem tra truc tiep DB truoc khi ghi.
// CASE20FIX-20261213 — gia han/sua ngay kiem tra phong vat ly da gan + ton + han che tren du lieu moi.
// ============================================================
// lib/booking-rules.ts — BO KIEM TRA DUNG CHUNG (quy tac rang buoc)
//
// Quy tac chot 2026-11-17 theo yeu cau cua Vos: moi thao tac tao /
// sua / gia han / keo-tha / gan phong / nhan-tra / huy don deu
// phai chay qua cac ham o day TRUOC KHI LUU — khong man hinh nao
// tu tinh ton, tu kiem tra rieng nua. Chi co 1 cach tinh ton
// (quy chung: phong ban duoc - don dang giu), nen khong the lech
// nhau dan toi overbooking.
//
// Ket qua tra ve: { ok, error?, warnings[] }
//   - ok = false  -> CHAN, hien error cho nguoi dung, khong luu.
//   - ok = true + warnings -> cho luu nhung hien canh bao truoc
//     (vi du: phong chua don xong, khach con no khi tra phong).
//
// Buoc Payment (thu tien / coc) CHUA lam o vong nay — ham
// validatePayment de san o cuoi file, giao dien Payment se goi
// no khi chen buoc 5 vao wizard tao don moi.
// ============================================================

import {
  addonProductCode,
  CHANNEL_FORMULA,
  DEFAULT_TAXES,
  defaultProductAssignments,
  extraFeesPerNight,
  getChannelName,
  inventoryBlockOn,
  resolvePlanPrice,
  roomBlockOn,
  type BaseRatePeriod,
  type FolioItem,
  type InventoryBlock,
  type ProductTaxAssignment,
  type RatePlan,
  type Reservation,
  type Room,
  type RoomBlock,
  type RoomHold,
  type SourceTaxAssignment,
  type TaxFee,
  type TaxSnapshot,
} from "@/lib/mock-data";
import { stayDates } from "@/lib/channex-outbox";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import { priceSafetyError, type PriceGuard } from "@/lib/pricing-safety"; // AUDIT1269-20261224
export type { PriceGuard };


// CASE9FIX-20261213 — cot note tung chua ca metadata kenh (ma OTA, don test,
// "Qua Channex"...). Chi text yeu cau that cua khach moi la Special Requests.
const CHANNEL_META_PATTERNS = [
  /^đơn test\b/i, /^mã ota\s*:/i, /^qua channex\b/i,
  /^đơn gồm \d+ phòng \(channex\)/i, /^phòng \d+\/\d+$/i,
  /^(listing base price|total paid amount|guest paid|payment due|ota commission)\s*:/i,
];
export function specialRequestText(note: string | null | undefined): string {
  if (!note) return "";
  const parts = note.split(/[\n·]/).map((s) => s.trim()).filter(Boolean)
    .filter((s) => !CHANNEL_META_PATTERNS.some((re) => re.test(s)));
  return [...new Set(parts)].join("\n");
}

export type RuleResult = { ok: boolean; error?: string; warnings: string[] };
const pass = (warnings: string[] = []): RuleResult => ({ ok: true, warnings });
const fail = (error: string, warnings: string[] = []): RuleResult => ({ ok: false, error, warnings });

const fmtDateShort = (iso: string): string => iso.split("-").reverse().join("/");

// ---------- ngay thang ----------

/** So dem o: checkOut - checkIn. Tra 0 neu ngay sai. */
export const nightsBetween = (checkIn: string, checkOut: string): number => {
  const t0 = new Date(`${checkIn}T00:00:00Z`).getTime();
  const t1 = new Date(`${checkOut}T00:00:00Z`).getTime();
  if (Number.isNaN(t0) || Number.isNaN(t1)) return 0;
  return Math.round((t1 - t0) / 86_400_000);
};

export const isPastDate = (date: string, today: string): boolean => date < today;

// Dai han: nguong goi y (chi de nhac le tan o tab Dat thuong). Quy tac chan
// khong theo so dem nua ma theo dau "dai han" cua don (tab Dai han luc tao).
export const LONG_STAY_NIGHTS = 20;
/** Cong/tru ngay tren chuoi YYYY-MM-DD. */
const addDaysStr = (s: string, n: number): string => {
  const d = new Date(s + "T12:00:00");
  d.setDate(d.getDate() + n);
  const p = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
/** Ngay dem truoc khi nhan phong (ngay phong phai trong doi voi don dai han). */
export const longStayBufferDay = (checkIn: string): string => addDaysStr(checkIn, -1);

// ---------- du lieu dung chung cho moi phep tinh ton ----------

export type AvailabilityData = {
  rooms: Room[];
  reservations: Reservation[];
  blocks: RoomBlock[];
  invBlocks: InventoryBlock[];
  holds: RoomHold[];
  // CASE14FIX-20261213: gio nhan chuan cua KS (hotels.check_in_time).
  checkInTime?: string;
};

/** Lan giu phong tam con hieu luc (chua het han, chua huy/chuyen don). */
export const isHoldLive = (h: RoomHold): boolean =>
  h.status === "active" && new Date(h.expiresAt).getTime() > Date.now();

/** Lan giu phong tam cua 1 phong vao 1 dem (het han thi coi nhu khong co). */
export function holdOn(holds: RoomHold[], roomNumber: string, date: string): RoomHold | undefined {
  return holds.find((h) => isHoldLive(h) && h.roomNumber === roomNumber && h.from <= date && date <= h.to);
}

/** Nha cac giu phong tam da het han (ghi released vao DB, khong nem loi).
    Goi luc tai Lich phong + luc tao don. Giu het han van bi bo qua khi
    tinh ton (holdOn kiem tra han) ke ca khi cau ghi nay chua chay. */
export async function releaseExpiredHolds(hotelId: string, accountId: string): Promise<void> {
  try {
    await supabase
      .from("room_holds")
      .update({ status: "released" })
      .eq("hotel_id", hotelId)
      .eq("account_id", accountId)
      .eq("status", "active")
      .lt("expires_at", new Date().toISOString());
  } catch {
    // im lang
  }
}

/** Don dang "giu phong": chua huy, khach khong phai khong den, chua tra phong. */
export const isActiveBooking = (r: Reservation): boolean =>
  !["cancelled", "no_show", "checked_out"].includes(r.status);

// CASE20FIX-20261213: tai lai ton/phong/don ngay truoc khi ghi gia han
// hoac sua ngay. Du lieu luc mo trang co the cu (tab/may khac vua tao don
// chiem phong 104) — kiem tra tren du lieu cu se tao trung phong.
export async function loadFreshAvailabilityData(
  hotelId: string,
  checkInTime?: string,
): Promise<{ data?: AvailabilityData; error?: string }> {
  const page = async <T,>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) =>
    fetchAllPages(build);
  const [res, rr, roomsRes, blocksRes, invRes, holdsRes] = await Promise.all([
    page<Record<string, any>>((from, to) => supabase.from("reservations")
      .select("id, guest_name, guest_phone, channel_code, channex_booking_id, payment_collector, room_type_id, rate_plan_id, check_in, check_out, adults, children, total_amount, nightly_rates, group_id, is_long_stay, split_stay_id, split_index, paid_amount, status, booked_at, note, late_checkout_status, late_checkout_time, late_checkout_fee, late_checkout_folio_item_id")
      .eq("hotel_id", hotelId).order("id", { ascending: true }).range(from, to)),
    page<Record<string, any>>((from, to) => supabase.from("reservation_rooms")
      .select("reservation_id, room_number, locked")
      .order("reservation_id", { ascending: true }).order("room_number", { ascending: true }).range(from, to)),
    page<Record<string, any>>((from, to) => supabase.from("rooms")
      .select("number, room_type_id, housekeeping_status")
      .eq("hotel_id", hotelId).order("number", { ascending: true }).range(from, to)),
    page<Record<string, any>>((from, to) => supabase.from("room_blocks")
      .select("id, room_number, from_date, to_date, kind, reason")
      .eq("hotel_id", hotelId).order("id", { ascending: true }).range(from, to)),
    page<Record<string, any>>((from, to) => supabase.from("inventory_blocks")
      .select("id, scope, channel_code, room_type_id, from_date, to_date, reason")
      .eq("hotel_id", hotelId).order("id", { ascending: true }).range(from, to)),
    page<Record<string, any>>((from, to) => supabase.from("room_holds")
      .select("id, room_number, from_date, to_date, guest_name, guest_phone, guest_email, reason, expires_at, status")
      .eq("hotel_id", hotelId).order("id", { ascending: true }).range(from, to)),
  ]);
  const err = res.error ?? rr.error ?? roomsRes.error ?? blocksRes.error ?? invRes.error ?? holdsRes.error;
  if (err) return { error: (err as { message?: string })?.message ?? "Không tải lại được tồn phòng mới nhất." };
  const roomsMap = new Map<string, string[]>();
  const lockedMap = new Map<string, string[]>();
  for (const row of rr.data) {
    roomsMap.set(String(row.reservation_id), [...(roomsMap.get(String(row.reservation_id)) ?? []), String(row.room_number).trim()]);
    if (row.locked) lockedMap.set(String(row.reservation_id), [...(lockedMap.get(String(row.reservation_id)) ?? []), String(row.room_number).trim()]);
  }
  return { data: {
    rooms: roomsRes.data.map((r) => ({ number: String(r.number).trim(), roomTypeId: r.room_type_id, housekeepingStatus: r.housekeeping_status as Room["housekeepingStatus"] })),
    reservations: res.data.map((r) => ({
      id: r.id, guestName: r.guest_name, guestPhone: r.guest_phone ?? "",
      channelCode: r.channel_code, channexBookingId: r.channex_booking_id ?? undefined,
      paymentCollector: r.payment_collector, roomNumbers: roomsMap.get(r.id) ?? [],
      lockedRooms: lockedMap.get(r.id) ?? [], roomTypeId: r.room_type_id,
      ratePlanId: r.rate_plan_id ?? "", checkIn: String(r.check_in).slice(0, 10), checkOut: String(r.check_out).slice(0, 10),
      guests: (r.adults ?? 0) + (r.children ?? 0), adults: r.adults, children: r.children,
      totalAmount: Number(r.total_amount ?? 0), nightlyRates: r.nightly_rates ?? undefined,
      groupId: r.group_id ?? undefined, isLongStay: r.is_long_stay ?? undefined, lateCheckoutStatus: r.late_checkout_status ?? undefined, lateCheckoutTime: r.late_checkout_time ?? undefined, lateCheckoutFee: r.late_checkout_fee != null ? Number(r.late_checkout_fee) : undefined, lateCheckoutFolioItemId: r.late_checkout_folio_item_id ?? undefined, // CASE23FIX-20261213
      splitStayId: r.split_stay_id ?? undefined, splitIndex: r.split_index ?? undefined,
      paidAmount: Number(r.paid_amount ?? 0), status: r.status,
      createdAt: String(r.booked_at ?? "").slice(0, 10), note: r.note ?? undefined,
    })),
    blocks: blocksRes.data.map((b) => ({ id: b.id, roomNumber: b.room_number, from: b.from_date, to: b.to_date, kind: b.kind, reason: b.reason ?? "" })),
    invBlocks: invRes.data.map((b) => ({ id: b.id, scope: b.scope, channelCode: b.channel_code ?? undefined, roomTypeId: b.room_type_id, from: b.from_date, to: b.to_date, reason: b.reason ?? undefined })),
    holds: holdsRes.data.map((h) => ({ id: h.id, roomNumber: h.room_number, from: h.from_date, to: h.to_date, guestName: h.guest_name ?? "", guestPhone: h.guest_phone ?? "", guestEmail: h.guest_email ?? "", reason: h.reason ?? "", expiresAt: h.expires_at, status: h.status })),
    checkInTime,
  } };
}

// ---------- tach ky (SPLITFIX1): doan anh em + khoa ngay bien chung ----------
// 1 ky tach = nhieu don chung splitStayId noi ngay nhau. Ngay bien
// chung giua 2 doan chi doi qua Tach/Gop/Chuyen phong — sua/keo/gia
// han 1 doan khong duoc pha noi ngay (chong dem / ho dem trong).

export type SplitNeighbors = {
  segments: Reservation[]; // doan con hieu luc (bo huy/khong den), xep theo thu tu
  prev?: Reservation;
  next?: Reservation;
  isFirst: boolean;
  isLast: boolean;
  known: boolean; // false = don co splitStayId nhung danh sach truyen vao khong co doan nao cua ky
};

export function splitNeighborsOf(booking: Reservation, all?: Reservation[]): SplitNeighbors {
  if (!booking.splitStayId)
    return { segments: [booking], isFirst: true, isLast: true, known: true };
  const pool = (all ?? []).filter((r) => r.splitStayId === booking.splitStayId);
  const known = pool.length > 0;
  const segments = pool.filter((r) => r.status !== "cancelled" && r.status !== "no_show");
  if (!segments.some((r) => r.id === booking.id) && booking.status !== "cancelled" && booking.status !== "no_show")
    segments.push(booking);
  segments.sort((a, b) => (a.splitIndex ?? 0) - (b.splitIndex ?? 0) || a.checkIn.localeCompare(b.checkIn));
  const idx = segments.findIndex((r) => r.id === booking.id);
  return {
    segments,
    prev: idx > 0 ? segments[idx - 1] : undefined,
    next: idx >= 0 ? segments[idx + 1] : undefined,
    isFirst: idx === 0,
    isLast: idx >= 0 && idx === segments.length - 1,
    known,
  };
}
export const isFirstSplitSegment = (booking: Reservation, all?: Reservation[]): boolean =>
  splitNeighborsOf(booking, all).isFirst;
export const isLastSplitSegment = (booking: Reservation, all?: Reservation[]): boolean =>
  splitNeighborsOf(booking, all).isLast;

/** Doi ngay 1 doan: ngay bien chung khoa cung; chi sua loi noi ngay san co moi duoc doi ve dung ngay bien cua doan ke. */
export function validateSplitDateChange(
  booking: Reservation,
  newCheckIn: string,
  newCheckOut: string,
  all?: Reservation[],
): RuleResult {
  if (!booking.splitStayId) return pass();
  if (newCheckIn === booking.checkIn && newCheckOut === booking.checkOut) return pass();
  const nb = splitNeighborsOf(booking, all);
  if (!nb.known)
    return fail("Đoạn này thuộc kỳ tách nhưng chưa tải được các đoạn còn lại — tải lại trang rồi sửa ngày, tránh làm đứt nối ngày giữa các đoạn.");
  if (nb.prev && newCheckIn !== booking.checkIn && newCheckIn !== nb.prev.checkOut)
    return fail(`Ngày đến của đoạn này là ngày chuyển phòng chung với đoạn trước (${fmtDateShort(booking.checkIn)}) — không đổi riêng được. Muốn đổi ngày chuyển thì mở Quick Edit chuyển đêm giữa các đoạn, hoặc huỷ cả kỳ.`);
  if (nb.next && newCheckOut !== booking.checkOut && newCheckOut !== nb.next.checkIn)
    return fail(`Ngày đi của đoạn này là ngày chuyển phòng chung với đoạn sau (${fmtDateShort(booking.checkOut)}) — không đổi riêng được, gia hạn cũng chỉ cho đoạn cuối. Muốn đổi ngày chuyển thì mở Quick Edit chuyển đêm giữa các đoạn.`);
  return pass();
}

/** Huy / khong den 1 doan le: chan khi ky con doan hieu luc khac (tien da chia se ket tren doan huy). */
export function validateCancelSegment(booking: Reservation, all?: Reservation[]): RuleResult {
  if (!booking.splitStayId) return pass();
  const nb = splitNeighborsOf(booking, all);
  if (!nb.known)
    return fail("Đoạn này thuộc kỳ tách nhưng chưa tải được các đoạn còn lại — tải lại trang rồi huỷ, tránh kẹt tiền đã chia giữa các đoạn.");
  if (nb.segments.length > 1)
    return fail("Không huỷ riêng 1 đoạn của kỳ tách — tiền đã thu đã chia giữa các đoạn, huỷ 1 đoạn sẽ kẹt tiền. Huỷ cả kỳ ở trang chi tiết đơn, hoặc Gộp lại thành 1 đoạn rồi huỷ.");
  return pass();
}

/** Cac doan can huy khi huy CA ky tach (chi khi moi doan deu chua nhan phong). */
export function segmentsForWholeStayCancel(
  booking: Reservation,
  all: Reservation[],
): RuleResult & { segments: Reservation[] } {
  const nb = splitNeighborsOf(booking, all);
  if (booking.splitStayId && !nb.known)
    return { ...fail("Chưa tải được các đoạn của kỳ tách — tải lại trang rồi huỷ cả kỳ."), segments: [] };
  const blocked = nb.segments.find((r) => !["pending", "confirmed"].includes(r.status));
  if (blocked)
    return {
      ...fail(`Không huỷ cả kỳ được: đoạn ${fmtDateShort(blocked.checkIn)} → ${fmtDateShort(blocked.checkOut)} đang ở trạng thái không huỷ được. Xử lý đoạn đó trước (trả phòng / chuyển phòng).`),
      segments: [],
    };
  return { ...pass(), segments: nb.segments };
}

/**
 * Phong con trong cua 1 loai phong trong 1 dem (quy chung cho moi kenh):
 *   phong ban duoc = phong cua loai - phong bi chan dem do (ca 2 loai chan)
 *   da dung = phong da gan thuoc loai + 1 cho moi don chua gan cua loai
 *   kenh bi dong ban loai nay dem nay -> 0
 * Am nghia la thua (don thua ra), phai hien so am de thay ro.
 */
export type AvailabilityBreakdown = {
  sellable: number; held: number; assignedUsed: number;
  unassignedUsed: number; used: number; left: number; overbooked: number;
};
/** REG40FIX-20261216: 1 phep dem ton duy nhat cho lich + luat ban.
    Don Channex chua gan phong van giu 1 phong cua loai da dat; neu so
    don vuot phong ban duoc thi left am = ban lo that, khong phai loi
    hien thi. Man hinh phai noi "thua N don" kem cac thanh phan nay. */
export function availabilityBreakdown(
  data: AvailabilityData,
  roomTypeId: string,
  date: string,
): AvailabilityBreakdown {
  const { rooms, reservations, blocks, holds } = data;
  const roomsOfType = rooms.filter((r) => r.roomTypeId === roomTypeId);
  const sellable = roomsOfType.filter(
    (r) => r.housekeepingStatus !== "out_of_order" && !roomBlockOn(blocks, r.number, date), // AUDIT1251: Blocked Dates + Out of Service deu tru ton nhu Cloudbeds
  ).length;
  const held = roomsOfType.filter((r) => holdOn(holds, r.number, date)).length;
  let assignedUsed = 0;
  let unassignedUsed = 0;
  for (const r of reservations) {
    if (!isActiveBooking(r)) continue;
    if (!(r.checkIn <= date && date < r.checkOut)) continue;
    const assignedInType = r.roomNumbers.filter(
      (n) => rooms.find((rm) => rm.number === n)?.roomTypeId === roomTypeId,
    ).length;
    if (assignedInType > 0) assignedUsed += assignedInType;
    else if (r.roomNumbers.length === 0 && r.roomTypeId === roomTypeId) unassignedUsed += 1;
  }
  const used = assignedUsed + unassignedUsed;
  const left = sellable - held - used;
  return { sellable, held, assignedUsed, unassignedUsed, used, left, overbooked: Math.max(0, -left) };
}
export function roomsLeftOn(
  data: AvailabilityData,
  roomTypeId: string,
  date: string,
  channelCode: string,
): number {
  if (inventoryBlockOn(data.invBlocks, channelCode, roomTypeId, date)) return 0;
  return availabilityBreakdown(data, roomTypeId, date).left;
}

/** Phong con it nhat trong ca ky o + dem kem nhat (de bao loi dung dem). */
export function roomsLeftRange(
  data: AvailabilityData,
  roomTypeId: string,
  checkIn: string,
  checkOut: string,
  channelCode: string,
): { minLeft: number; worstDate: string | null } {
  const dates = stayDates(checkIn, checkOut);
  if (dates.length === 0) return { minLeft: 0, worstDate: null };
  let minLeft = Number.POSITIVE_INFINITY;
  let worstDate: string | null = null;
  for (const d of dates) {
    const left = roomsLeftOn(data, roomTypeId, d, channelCode);
    if (left < minLeft) {
      minLeft = left;
      worstDate = d;
    }
  }
  return { minLeft, worstDate };
}

/**
 * 1 phong cu the co gan duoc cho don nay khong:
 *   - phai thuoc dung loai phong cua don
 *   - khong bi chan dem nao trong ky o, ca 2 loai chan (CHAN)
 *   - khong trung don khac dang giu phong do (CHAN)
 *   - phong chua don xong: chi CANH BAO, de nguoi quyet
 */
export function roomFits(
  data: AvailabilityData,
  room: Room,
  roomTypeId: string,
  checkIn: string,
  checkOut: string,
  excludeReservationId?: string,
): RuleResult {
  const warnings: string[] = [];
  if (room.roomTypeId !== roomTypeId)
    return fail(`Phòng ${room.number} không thuộc loại phòng đã chọn.`);
  // CASE18FIX-20261213: phong Ngung ban (Buong phong) khong gan/keo/
  // doi duoc — chan o luat dung chung cho moi cua vao.
  if (room.housekeepingStatus === "out_of_order")
    return fail(`Phòng ${room.number} đang Ngừng bán — mở bán lại ở trang Buồng phòng hoặc chọn phòng khác.`);
  const dates = stayDates(checkIn, checkOut);
  for (const d of dates) {
    const blk = roomBlockOn(data.blocks, room.number, d);
    if (blk)
      return fail(`Phòng ${room.number} đang ${blk.kind === "out_of_order" ? "hỏng" : "tạm đóng"} (${blk.reason}) đêm ${fmtDateShort(d)} — mở chặn hoặc chọn phòng khác.`);
    const hold = holdOn(data.holds, room.number, d);
    if (hold)
      return fail(`Phòng ${room.number} đang được giữ cho ${hold.guestName || "khách"} (${fmtDateShort(hold.from)} → ${fmtDateShort(hold.to)}).`);
  }
  for (const other of data.reservations) {
    if (other.id === excludeReservationId) continue;
    if (!isActiveBooking(other)) continue;
    if (!other.roomNumbers.includes(room.number)) continue;
    if (other.checkIn < checkOut && checkIn < other.checkOut)
      return fail(
        `Phòng ${room.number} đã có khách ${other.guestName} (${fmtDateShort(other.checkIn)} → ${fmtDateShort(other.checkOut)}).`,
      );
  }
  if (["dirty", "in_progress"].includes(room.housekeepingStatus))
    warnings.push(`Phòng ${room.number} chưa dọn xong.`);
  return pass(warnings);
}

/** Danh sach phong gan duoc (cho o chon phong), sap theo so phong. */
export function fittingRooms(
  data: AvailabilityData,
  roomTypeId: string,
  checkIn: string,
  checkOut: string,
  excludeReservationId?: string,
): Room[] {
  return data.rooms
    .filter((rm) => rm.roomTypeId === roomTypeId)
    .filter((rm) => roomFits(data, rm, roomTypeId, checkIn, checkOut, excludeReservationId).ok)
    .sort((a, b) => a.number.localeCompare(b.number));
}

// ---------- ngay + so khach ----------

/** Ngay di sau ngay den, ngay den khong o qua khu, du suc chua, it nhat 1 nguoi lon. */
export function validateStay(
  checkIn: string,
  checkOut: string,
  adults: number,
  children: number,
  maxOccupancy: number,
  today: string,
): RuleResult {
  if (!checkIn || !checkOut) return fail("Chưa chọn đủ ngày đến / ngày đi.");
  if (nightsBetween(checkIn, checkOut) <= 0) return fail("Ngày đi phải sau ngày đến.");
  if (isPastDate(checkIn, today)) return fail("Ngày đến đã qua — không đặt được đơn vào ngày quá khứ.");
  // CASE5FIX-20261213: 0 nguoi lon (ke ca NaN khi xoa trang o nhap)
  // bi chan o luat dung chung — khong am tham chuan hoa thanh 1.
  if (!Number.isFinite(adults) || adults < 1) return fail("Phải có ít nhất 1 người lớn.");
  if (!Number.isFinite(children) || children < 0) return fail("Số trẻ em không âm.");
  if (adults + children > maxOccupancy)
    return fail(`Loại phòng này tối đa ${maxOccupancy} khách, đã nhập ${adults + children} khách.`);
  return pass();
}

// ---------- gia ----------

export type PriceBreakdown = {
  perNight: { date: string; price: number | null }[];
  unpriced: string[];
  // AUDIT1278: dem CO gia nhung gia khong ban duoc (<=0/NaN/duoi san; tren tran van ban),
  // la tap con cua unpriced. Optional de cac cho dung breakdown tu gia da
  // chot (split-stay) khong phai khai lai.
  invalid?: string[];
  roomTotal: number;
  feesTotal: number;
  grandTotal: number;
};

// AUDIT1278: 1 dem chi ban duoc khi gia huu han, > 0 va khong duoi san
// (neu noi goi truyen san/tran cua loai phong). San/tran hong cung chan.
export function isSellableNightPrice(price: number | undefined, guard?: PriceGuard): price is number {
  if (price === undefined) return false;
  if ((guard?.min !== undefined && (!Number.isFinite(guard.min) || guard.min < 0)) ||
      (guard?.max !== undefined && (!Number.isFinite(guard.max) || guard.max < 0))) return false;
  return priceSafetyError(price, guard) === null;
}

/** Gia that tung dem + phu thu them khach. Dem chua co gia hoac gia khong
 * ban duoc (<=0/NaN/duoi san) -> price null, vao unpriced (gia sai
 * con vao invalid) de moi noi kiem tra ban deu chan, ke ca khi dem khac/
 * phu thu lam tong > 0. */
export function priceBreakdown(
  plan: RatePlan,
  allPlans: RatePlan[],
  checkIn: string,
  checkOut: string,
  adults: number,
  children: number,
  overrides?: Record<string, number>,
  baseRatePeriods?: BaseRatePeriod[],
  currency = "VND",
  priceGuard?: PriceGuard,
  exemptPriceDates?: string[],
): PriceBreakdown {
  const dates = stayDates(checkIn, checkOut);
  const exempt = new Set(exemptPriceDates ?? []);
  const invalid: string[] = [];
  const perNight = dates.map((date) => {
    const price = resolvePlanPrice(plan, date, allPlans, overrides, baseRatePeriods, currency);
    // Dem da chot cua don cu (validateEdit danh dau) giu gia cu trong tong,
    // khong bi chan nguoc; dem moi khong bao gio nam trong danh sach nay.
    if (isSellableNightPrice(price, priceGuard) || (price !== undefined && Number.isFinite(price) && exempt.has(date))) return { date, price };
    if (price !== undefined) invalid.push(date);
    return { date, price: null };
  });
  const unpriced = perNight.filter((n) => n.price === null).map((n) => n.date);
  const roomTotal = roundMoney(perNight.reduce((s, n) => s + (n.price ?? 0), 0), currency);
  const feesTotal = roundMoney(extraFeesPerNight(plan, adults, children).total * dates.length, currency);
  return { perNight, unpriced, invalid, roomTotal, feesTotal, grandTotal: roundMoney(roomTotal + feesTotal, currency) };
}

/** Ap gia tung dem da sua tay cua 1 don len bang gia tinh tu goi.
 * Chi doi nhung dem co trong ban do — dem moi khi gia han/doi ngay
 * van tinh theo gia goi. AUDIT1278: gia sua tay <=0/NaN/duoi san
 * la dem khong ban duoc (price null + invalid), khong am tham giu gia
 * goi de ban tiep voi gia khac gia da nhap. */
export function applyNightlyRates(bd: PriceBreakdown, nightlyRates?: Record<string, number> | null, priceGuard?: PriceGuard, exemptPriceDates?: string[]): PriceBreakdown {
  if (!nightlyRates) return bd;
  const exempt = new Set(exemptPriceDates ?? []);
  const invalid = new Set((bd.invalid ?? []).filter((d) => !exempt.has(d)));
  const perNight = bd.perNight.map((n) => {
    if (!(n.date in nightlyRates)) return n;
    const edited = nightlyRates[n.date];
    if (isSellableNightPrice(edited, priceGuard) || (typeof edited === "number" && Number.isFinite(edited) && exempt.has(n.date))) { invalid.delete(n.date); return { date: n.date, price: edited }; }
    invalid.add(n.date);
    return { date: n.date, price: null };
  });
  const unpriced = perNight.filter((n) => n.price === null).map((n) => n.date);
  const roomTotal = perNight.reduce((s, n) => s + (n.price ?? 0), 0);
  return { perNight, unpriced, invalid: [...invalid], roomTotal, feesTotal: bd.feesTotal, grandTotal: roomTotal + bd.feesTotal };
}

// CASE2FIX2-20261213 — don kenh that doi ngay cung so dem: giu nguyen
// tong tien kenh, chi dich phan bo tung dem sang ngay moi. Khong tinh
// lai theo goi gia PMS (goi BDC tung de len gia Airbnb lam tong tut).
const CASE2_OTA_CODES = new Set(["agoda", "booking_com", "booking-com", "expedia", "airbnb", "ctrip"]);
export function isTrueChannelBooking(booking: Reservation): boolean {
  // CASE2FIX2-20261213: Lich phong co the thieu channexBookingId tren
  // thanh vien keo ve, nhung don kenh thu ho van nhan dien duoc bang
  // kenh OTA + channel_collect. Don le tan tu tao nguon Airbnb thu
  // tien tai quay (hotel_collect) van la don noi bo.
  return !!booking.channexBookingId || (CASE2_OTA_CODES.has(booking.channelCode) && (booking.paymentCollector === "channel_collect" || !!booking.groupId));
}
// CASE35FIX5-20261215 — Cloudbeds OTA: doi loai phong don kenh that
// phai sua tren extranet OTA / cong khach roi keo revision ve; gia
// theo revision. PMS chi gan/doi phong vat ly cung loai.
export function channelRoomTypeChangeError(booking: Reservation, newRoomTypeId: string): RuleResult {
  if (!isTrueChannelBooking(booking) || newRoomTypeId === booking.roomTypeId) return pass();
  const label = getChannelName(booking.channelCode);
  return fail(`Đơn kênh ${label} không đổi loại phòng trong PMS được. Hãy sửa loại phòng trên extranet ${label} hoặc để khách sửa trên cổng khách của ${label}, rồi kéo revision về PMS; giá lấy theo revision của kênh. Trong PMS chỉ gán/đổi phòng vật lý cùng loại phòng.`);
}
export function channelSameNights(booking: Reservation, newCheckIn: string, newCheckOut: string): boolean {
  return isTrueChannelBooking(booking) && nightsBetween(booking.checkIn, booking.checkOut) === nightsBetween(newCheckIn, newCheckOut) && nightsBetween(newCheckIn, newCheckOut) > 0;
}
export function channelPreservedNightlyRates(
  booking: Reservation,
  newCheckIn: string,
  newCheckOut: string,
  fallback?: { date: string; price: number | null }[],
  feesTotal = 0,
  currency?: string,
): Record<string, number> | null {
  if (!channelSameNights(booking, newCheckIn, newCheckOut)) return null;
  const oldDates = stayDates(booking.checkIn, booking.checkOut);
  const newDates = stayDates(newCheckIn, newCheckOut);
  const manual = oldDates.map((d) => booking.nightlyRates?.[d]);
  const source = manual.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)
    ? (manual as number[])
    : newDates.map((_, i) => Math.max(0, fallback?.[i]?.price ?? 0));
  const target = Math.max(0, booking.totalAmount - feesTotal);
  const sum = source.reduce((a, b) => a + b, 0);
  let assigned = 0;
  const values = source.map((v, i) => {
    if (i === source.length - 1) return Math.max(0, roundMoney(target - assigned, currency));
    const value = sum > 0 ? roundMoney((v * target) / sum, currency) : roundMoney(target / source.length, currency);
    assigned += value;
    return value;
  });
  return Object.fromEntries(newDates.map((d, i) => [d, values[i]]));
}
// CASE3FIX-20261213 — nightly_rates la snapshot gia tung dem cua
// loai/goi/ngay HIEN TAI cua don (sau lan sua truoc no mang gia loai
// moi). Chi duoc ap lai khi ung vien dung loai + dung goi + dung
// ngay do; doi loai/goi/ngay thi moi loai tinh theo goi rieng cua
// no o ngay tim kiem, khong de snapshot cu de len tat ca ket qua.
export function editNightlyRatesFor(
  booking: Reservation,
  roomTypeId: string,
  planId: string,
  checkIn: string,
  checkOut: string,
): Record<string, number> | undefined {
  if (roomTypeId !== booking.roomTypeId || planId !== booking.ratePlanId) return undefined;
  if (checkIn !== booking.checkIn || checkOut !== booking.checkOut) return undefined;
  return booking.nightlyRates ?? undefined;
}
export function channelPreservedBreakdown(booking: Reservation, newCheckIn: string, newCheckOut: string, fallback?: PriceBreakdown, currency?: string): PriceBreakdown | null {
  const feesTotal = fallback?.feesTotal ?? 0;
  const rates = channelPreservedNightlyRates(booking, newCheckIn, newCheckOut, fallback?.perNight, feesTotal, currency);
  if (!rates) return null;
  const perNight = stayDates(newCheckIn, newCheckOut).map((date) => ({ date, price: rates[date] }));
  const roomTotal = perNight.reduce((s, n) => s + n.price, 0);
  return { perNight, unpriced: [], roomTotal, feesTotal, grandTotal: roomTotal + feesTotal };
}

// ---------- o toi thieu / toi da ----------

/** Han che o toi thieu / toi da theo goi gia + ngay (tu rate_prices). Khoa: `${planId}|${date}`. */
export type StayRestriction = { minStay?: number; maxStay?: number; cta?: boolean; ctd?: boolean; stopSell?: boolean }; // STOPSYN1-20261219
export type StayRestrictions = Record<string, StayRestriction>;

/** Kiem tra so dem theo han che cua ngay nhan phong. Tra ve loi neu vi pham. */
export function stayLengthError(
  restrictions: StayRestrictions | undefined,
  planId: string,
  checkIn: string,
  nights: number,
): string | undefined {
  const r = restrictions?.[`${planId}|${checkIn}`];
  if (!r) return undefined;
  if (r.minStay != null && nights < r.minStay)
    return `Ngày nhận phòng ${fmtDateShort(checkIn)} yêu cầu ở tối thiểu ${r.minStay} đêm — đơn này chỉ ${nights} đêm.`;
  if (r.maxStay != null && nights > r.maxStay)
    return `Ngày nhận phòng ${fmtDateShort(checkIn)} chỉ cho ở tối đa ${r.maxStay} đêm — đơn này ${nights} đêm.`;
  return undefined;
}

/** Ngay den da dong (CTA): khong nhan phong moi vao ngay nay (goi gia dang dat). Don da co giu nguyen ngay den thi khong chan. */
export function arrivalError(
  restrictions: StayRestrictions | undefined,
  planId: string,
  checkIn: string,
  existingCheckIn?: string,
): string | undefined {
  if (existingCheckIn === checkIn) return undefined;
  if (restrictions?.[`${planId}|${checkIn}`]?.cta)
    return `Ngày ${fmtDateShort(checkIn)} đã đóng ngày đến (CTA) — khách không được nhận phòng vào ngày này.`;
  return undefined;
}

/** Ngay di da dong (CTD): khong tra phong vao ngay nay (goi gia dang dat). Don da co giu nguyen ngay di thi khong chan. */
export function departureError(
  restrictions: StayRestrictions | undefined,
  planId: string,
  checkOut: string,
  existingCheckOut?: string,
): string | undefined {
  if (existingCheckOut === checkOut) return undefined;
  if (restrictions?.[`${planId}|${checkOut}`]?.ctd)
    return `Ngày ${fmtDateShort(checkOut)} đã đóng ngày đi (CTD) — khách không được trả phòng vào ngày này.`;
  return undefined;
}

/** STOPSYN1-20261219: dem nao cua goi dang dong ban (rate_prices.stop_sell) thi khong dat duoc dem do.
    Dem da nam trong don cu (existingCheckIn..existingCheckOut) khong chan nguoc — chi chan dem MOI,
    giong CTA/CTD: han che dat sau khi don da co khong lam don cu sai. */
export function stopSellError(
  restrictions: StayRestrictions | undefined,
  planId: string,
  checkIn: string,
  checkOut: string,
  existingCheckIn?: string,
  existingCheckOut?: string,
): string | undefined {
  if (!restrictions || !planId) return undefined;
  for (const d of stayDates(checkIn, checkOut)) {
    if (existingCheckIn && existingCheckOut && existingCheckIn <= d && d < existingCheckOut) continue;
    if (restrictions[`${planId}|${d}`]?.stopSell)
      return `Đêm ${fmtDateShort(d)} đang đóng bán theo gói giá này — mở bán lại ở Lịch giá / Chặn phòng & Đóng bán rồi đặt, hoặc chọn gói/kênh khác.`;
  }
  return undefined;
}

export function inventoryStopSellError(
  invBlocks: InventoryBlock[] | undefined,
  channelCode: string,
  roomTypeId: string,
  checkIn: string,
  checkOut: string,
): string | undefined {
  for (const d of stayDates(checkIn, checkOut)) {
    const b = inventoryBlockOn(invBlocks ?? [], channelCode, roomTypeId, d);
    if (b) return `Đêm ${fmtDateShort(d)} đang đóng bán ${b.scope === "channel" ? `trên kênh ${getChannelName(b.channelCode ?? channelCode)}` : "ở tất cả kênh"} — mở bán lại ở Lịch giá / Chặn phòng & Đóng bán rồi đặt, hoặc chọn kênh khác.`;
  }
  return undefined;
}

// ---------- tao don moi ----------

export type CreateInput = {
  data: AvailabilityData;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  maxOccupancy: number;
  roomTypeId: string;
  plan?: RatePlan; // goi gia cua kenh + loai phong nay (thieu -> chan)
  allPlans: RatePlan[];
  overrides?: Record<string, number>;
  nightlyRates?: Record<string, number>; // gia tung dem sua tay luc tao don — chi ap cho don nay
  baseRatePeriods?: BaseRatePeriod[];
  restrictions?: StayRestrictions;
  existingCheckIn?: string; // ngay den cua don dang sua (neu co) — CTA khong chan ngay den cu
  existingCheckOut?: string; // ngay di cua don dang sua (neu co) — CTD khong chan ngay di cu
  priceGuard?: PriceGuard; // AUDIT1269: san/tran cua loai phong (noi goi co du lieu thi truyen; thieu thi van chan gia <=0/sai)
  exemptPriceDates?: string[]; // AUDIT1269: chi validateEdit tu dat — dem da chot cua don cu khong bi chan nguoc gia
  channelCode: string;
  roomNumber?: string; // gan phong ngay (neu co)
  isLongStay?: boolean; // don dai han (tab Dai han luc tao) — phong phai trong 1 ngay truoc khi nhan
  extrasTotal?: number; // tong dich vu them + VAT10 cua chung (FIN2) — tong 0 van chan
  currency?: string; // tien te cua khach san (lam tron gia % dung tien te, mac dinh VND)
  today: string;
};

/** Tao don: ngay + khach -> gia du cac dem + tong > 0 -> con ton / phong gan duoc. */
export function validateCreate(
  input: CreateInput,
): RuleResult & { breakdown?: PriceBreakdown } {
  const stay = validateStay(
    input.checkIn,
    input.checkOut,
    input.adults,
    input.children,
    input.maxOccupancy,
    input.today,
  );
  if (!stay.ok) return stay;
  if (!input.plan)
    return fail("Kênh này chưa có gói giá cho loại phòng này — tạo gói giá ở Kênh bán rồi tạo lại đơn.");
  const breakdown = applyNightlyRates(
    priceBreakdown(
      input.plan,
      input.allPlans,
      input.checkIn,
      input.checkOut,
      input.adults,
      input.children,
      input.overrides,
      input.baseRatePeriods,
      input.currency,
      input.priceGuard,
      input.exemptPriceDates,
    ),
    input.nightlyRates,
    input.priceGuard,
    input.exemptPriceDates,
  );
  // AUDIT1269: dem moi thieu gia/gia <=0/sai/duoi san deu chan, ke
  // ca khi phu thu/dich vu/dem khac lam tong > 0. Dem da chot cua don cu
  // (validateEdit danh dau) da duoc priceBreakdown/applyNightlyRates giu
  // gia cu va khong dua vao unpriced; dem cu ma mat gia han (khong co so
  // nao de giu) van chan nhu cu.
  const blockingUnpriced = breakdown.unpriced;
  if (blockingUnpriced.length > 0) {
    const blockingInvalid = (breakdown.invalid ?? []).filter((d) => blockingUnpriced.includes(d));
    return {
      ...fail(
        blockingInvalid.length > 0
          ? `Giá đêm ${blockingInvalid.map(fmtDateShort).join(", ")} không bán được (giá phải lớn hơn 0 và không thấp hơn giá sàn) — sửa giá ở Lịch giá rồi tạo lại đơn. Muốn ngừng bán hãy dùng Đóng bán, không nhập giá 0.`
          : `Chưa có giá đêm ${blockingUnpriced.map(fmtDateShort).join(", ")} — nhập giá ở Lịch giá rồi tạo lại đơn.`,
      ),
      breakdown,
    };
  }
  if (breakdown.grandTotal + (input.extrasTotal ?? 0) <= 0)
    return { ...fail(`Tổng đơn đang là ${formatMoneyExact(0, input.currency)} — kiểm tra lại giá các đêm ở Lịch giá.`), breakdown };
  const stayErr = stayLengthError(input.restrictions, input.plan.id, input.checkIn, nightsBetween(input.checkIn, input.checkOut));
  if (stayErr) return { ...fail(stayErr), breakdown };
  const arrErr = arrivalError(input.restrictions, input.plan.id, input.checkIn, input.existingCheckIn);
  if (arrErr) return { ...fail(arrErr), breakdown };
  const depErr = departureError(input.restrictions, input.plan.id, input.checkOut, input.existingCheckOut);
  if (depErr) return { ...fail(depErr), breakdown };
  const stopErr = stopSellError(input.restrictions, input.plan.id, input.checkIn, input.checkOut, input.existingCheckIn, input.existingCheckOut); // STOPSYN1-20261219
  if (stopErr) return { ...fail(stopErr), breakdown };
  if (input.roomNumber) {
    const room = input.data.rooms.find((rm) => rm.number === input.roomNumber);
    if (!room) return { ...fail(`Không tìm thấy phòng ${input.roomNumber}.`), breakdown };
    const fits = roomFits(input.data, room, input.roomTypeId, input.checkIn, input.checkOut);
    if (!fits.ok) return { ...fits, breakdown };
    if (input.isLongStay) {
      const bufferDay = longStayBufferDay(input.checkIn);
      const buffer = roomFits(input.data, room, input.roomTypeId, bufferDay, input.checkIn);
      if (!buffer.ok) return { ...fail(`Đơn dài hạn cần phòng ${room.number} trống 1 ngày trước khi nhận (${fmtDateShort(bufferDay)}) — ${buffer.error ?? ""}`), breakdown };
    }
    return { ...pass(fits.warnings), breakdown };
  }
  // Don dai han: tinh ton ca dem truoc ngay nhan (phong phai trong 1 ngay truoc).
  const longStay = !!input.isLongStay;
  const rangeFrom = longStay ? longStayBufferDay(input.checkIn) : input.checkIn;
  const { minLeft, worstDate } = roomsLeftRange(
    input.data,
    input.roomTypeId,
    rangeFrom,
    input.checkOut,
    input.channelCode,
  );
  if (minLeft < 1)
    return {
      ...fail(
        longStay && worstDate === rangeFrom
          ? `Đơn dài hạn cần phòng trống 1 ngày trước khi nhận — loại phòng này đã hết đêm ${fmtDateShort(worstDate)}.`
          : `Loại phòng này đã hết đêm ${worstDate ? fmtDateShort(worstDate) : ""} — không tạo được đơn.`,
      ),
      breakdown,
    };
  return { ...pass(), breakdown };
}

// ---------- sua don ----------

/** Sua don: don phai sua duoc + chay lai toan bo kiem tra nhu tao moi (tru chinh don dang sua ra khoi phep dem ton). */
export function validateEdit(
  input: CreateInput & { booking: Reservation },
): RuleResult & { breakdown?: PriceBreakdown } {
  const editable = canEdit(input.booking);
  if (!editable.ok) return editable;
  const nightErr = channelNightChangeError(input.booking, input.checkIn, input.checkOut);
  if (!nightErr.ok) return nightErr;
  const channelTypeErr = channelRoomTypeChangeError(input.booking, input.roomTypeId); // CASE35FIX5-20261215
  if (!channelTypeErr.ok) return channelTypeErr;
  const splitErr = validateSplitDateChange(input.booking, input.checkIn, input.checkOut, input.data.reservations);
  if (!splitErr.ok) return splitErr;
  const dataWithoutSelf: AvailabilityData = {
    ...input.data,
    reservations: input.data.reservations.filter((r) => r.id !== input.booking.id),
  };
  // Buffer dai han chi cho doan dau (dem truoc doan sau khach dang o doan truoc).
  const isLongStay = !!input.isLongStay && isFirstSplitSegment(input.booking, input.data.reservations);
  // CASE2FIX-20261213: gia kiem tra cua don kenh cung so dem la tong
  // tien kenh da chot, khong phai gia goi PMS o ngay moi.
  const preserved = channelPreservedNightlyRates(input.booking, input.checkIn, input.checkOut, undefined, 0, input.currency);
  // CASE3FIX-20261213: bo snapshot nightly_rates cu khi doi loai/goi/
  // ngay — ke ca khi trang chi tiet/danh sach truyen thang vao day.
  const scoped = editNightlyRatesFor(input.booking, input.roomTypeId, input.plan?.id ?? "", input.checkIn, input.checkOut);
  // AUDIT1269: gia da chot cua don cu khong bi chan nguoc (vd dem khuyen
  // mai 0 cua kenh, san/tran doi sau khi dat) — nhung chi dung pham vi cu:
  // don kenh giu tong cung so dem thi ca ky moi la phan bo lai tong cu;
  // cung loai + cung goi thi chi cac dem cu, dem them van phai co gia ban
  // duoc. Doi loai/goi thi gia moi kiem tra day du nhu tao moi.
  const exemptPriceDates = preserved && input.roomTypeId === input.booking.roomTypeId
    ? stayDates(input.checkIn, input.checkOut)
    : input.roomTypeId === input.booking.roomTypeId && input.plan?.id === input.booking.ratePlanId
      ? stayDates(input.booking.checkIn, input.booking.checkOut)
      : [];
  const checked = validateCreate({ ...input, data: dataWithoutSelf, isLongStay, existingCheckIn: input.booking.checkIn, existingCheckOut: input.booking.checkOut, nightlyRates: preserved ?? scoped, exemptPriceDates });
  if (!checked.ok) return checked;
  // CASE20FIX-20261213: doi ngay/gia han ma giu loai phong thi phong
  // vat ly da gan van o lai don — ton loai con phong khac khong du,
  // chinh phong do phai trong/khong hong/khong ngung ban cac dem moi.
  const datesChanged = input.checkIn !== input.booking.checkIn || input.checkOut !== input.booking.checkOut;
  if (datesChanged && input.roomTypeId === input.booking.roomTypeId && input.booking.roomNumbers.length > 0) {
    const warnings = [...checked.warnings];
    for (const n of input.booking.roomNumbers) {
      const room = dataWithoutSelf.rooms.find((rm) => rm.number === n);
      if (!room) return { ...fail(`Không tìm thấy phòng ${n} đã gán cho đơn — tải lại trang rồi sửa.`), breakdown: checked.breakdown };
      const fits = roomFits(dataWithoutSelf, room, input.roomTypeId, input.checkIn, input.checkOut, input.booking.id);
      if (!fits.ok) return { ...fail(`${fits.error ?? `Phòng ${n} không dùng được các đêm mới.`}`), breakdown: checked.breakdown };
      warnings.push(...fits.warnings);
      if (isLongStay && input.checkIn !== input.booking.checkIn) {
        const bufferDay = longStayBufferDay(input.checkIn);
        const buffer = roomFits(dataWithoutSelf, room, input.roomTypeId, bufferDay, input.checkIn, input.booking.id);
        if (!buffer.ok) return { ...fail(`Đơn dài hạn cần phòng ${n} trống 1 ngày trước khi nhận (${fmtDateShort(bufferDay)}) — ${buffer.error ?? ""}`), breakdown: checked.breakdown };
      }
    }
    return { ...checked, warnings: [...new Set(warnings)] };
  }
  return checked;
}

/** Khong sua don da tra phong / da huy / khach khong den. */
export function canEdit(booking: Reservation): RuleResult {
  if (["checked_out", "cancelled", "no_show"].includes(booking.status))
    return fail("Không sửa được đơn đã trả phòng / đã huỷ / khách không đến.");
  return pass();
}

/** Don kenh (keo ve tu Channex): doi ngay giu nguyen so dem thi sua trong PMS duoc (TH1 — giai quyet voi khach, khong can bao OTA); doi so dem thi phai lam tren OTA (TH2 — doi tien) — sua o day roi lan keo sau revision moi tu kenh se de lai. */
export function channelNightChangeError(booking: Reservation, newCheckIn: string, newCheckOut: string): RuleResult {
  if (!booking.channexBookingId) return pass();
  const oldNights = nightsBetween(booking.checkIn, booking.checkOut);
  const newNights = nightsBetween(newCheckIn, newCheckOut);
  if (newNights === oldNights) return pass();
  const label = getChannelName(booking.channelCode);
  return fail(`Đơn này của ${label} — đổi số đêm (từ ${oldNights} đêm thành ${newNights} đêm) phải làm trên ${label}: khách request trên ${label}, không được thì lễ tân hỗ trợ request. Đổi ở đây rồi lần kéo đơn mới về, ${label} sẽ đè lại ngày cũ.`);
}

/** Goi chuan cua 1 kenh + 1 loai phong — ban dung chung duy nhat (AUDIT1269
 * thong nhat voi cach chon o Lich gia/bulk/wizard: goi suy ra chuan la goi
 * theo cong thuc % cua kenh). Co mealPlan thi uu tien cung bua an truoc
 * (khong am tham ha goi an sang xuong chi phong); khong co thi chi phong. */
export function standardPlanFor(allPlans: RatePlan[], channelCode: string, roomTypeId: string, mealPlan?: RatePlan["mealPlan"]): RatePlan | undefined {
  const list = allPlans.filter((p) => p.channelCode === channelCode && p.roomTypeId === roomTypeId);
  const meal = mealPlan ?? "room_only";
  const channelFormula = CHANNEL_FORMULA[channelCode];
  return (
    list.find((p) => !p.derivedFromId && (p.mealPlan ?? "room_only") === meal) ??
    list.find((p) => p.derivedFromId && p.formulaId === channelFormula && (p.mealPlan ?? "room_only") === meal) ??
    list.find((p) => (p.mealPlan ?? "room_only") === meal) ??
    list.find((p) => !p.derivedFromId && p.mealPlan === "room_only") ??
    list.find((p) => !p.derivedFromId) ??
    list.find((p) => p.derivedFromId && p.formulaId === channelFormula) ??
    list.find((p) => p.derivedFromId) ??
    list[0]
  );
}

/** Cac don dang chiem 1 phong vat ly trong khoang ngay (de hien cho le tan khi gia han bi chan). */
export function blockingReservations(
  data: AvailabilityData,
  roomNumber: string,
  checkIn: string,
  checkOut: string,
  excludeReservationId?: string,
): Reservation[] {
  return data.reservations.filter(
    (r) =>
      r.id !== excludeReservationId &&
      isActiveBooking(r) &&
      r.roomNumbers.includes(roomNumber) &&
      r.checkIn < checkOut &&
      checkIn < r.checkOut,
  );
}

// ---------- gia han ----------

// CASE20FIX2-20261213: kiem tra truc tiep reservation_rooms + reservations
// theo dung phong da gan, khong qua ban do ton tong hop. Fail-closed khi loi tai.
export async function assignedRoomConflictError(
  hotelId: string,
  bookingId: string,
  roomNumbers: string[],
  fromDate: string,
  toDate: string,
): Promise<string | null> {
  for (const rawRoom of roomNumbers) {
    const roomNumber = String(rawRoom).trim();
    const { data: links, error: linkErr } = await supabase
      .from("reservation_rooms").select("reservation_id, room_number").eq("room_number", roomNumber);
    if (linkErr) return `Không kiểm tra được phòng ${roomNumber} trên dữ liệu mới nhất (${linkErr.message}) — chưa gia hạn để tránh trùng phòng.`;
    const ids = [...new Set((links ?? []).map((x: any) => String(x.reservation_id)).filter((id: string) => id !== bookingId))];
    if (ids.length === 0) continue;
    const { data: others, error: resErr } = await supabase
      .from("reservations").select("id, guest_name, check_in, check_out, status")
      .eq("hotel_id", hotelId).in("id", ids)
      .lt("check_in", toDate).gt("check_out", fromDate);
    if (resErr) return `Không kiểm tra được đơn đang giữ phòng ${roomNumber} (${resErr.message}) — chưa gia hạn để tránh trùng phòng.`;
    const hit = (others ?? []).find((o: any) => !["cancelled", "no_show", "checked_out"].includes(String(o.status).toLowerCase()));
    if (hit) return `Phòng ${roomNumber} đã có khách ${hit.guest_name} (${fmtDateShort(String(hit.check_in).slice(0,10))} → ${fmtDateShort(String(hit.check_out).slice(0,10))}) — không gia hạn vào các đêm thêm được.`;
  }
  return null;
}


/** CASE28FIX-20261214: phong trong cung loai cho cac dem them khi phong hien tai da ban. */
export function extendAlternateRooms(data: AvailabilityData, booking: Reservation, newCheckOut: string): Room[] {
  if (booking.roomNumbers.length !== 1) return [];
  return data.rooms
    .filter((rm) => rm.roomTypeId === booking.roomTypeId && !booking.roomNumbers.includes(rm.number))
    .filter((rm) => roomFits(data, rm, booking.roomTypeId, booking.checkOut, newCheckOut, booking.id).ok)
    .sort((a, b) => a.number.localeCompare(b.number));
}

/** Gia han: ngay di moi phai sau ngay di cu; cac dem them phai con ton + co gia. */
export function validateExtend(
  data: AvailabilityData,
  booking: Reservation,
  newCheckOut: string,
  plan: RatePlan,
  allPlans: RatePlan[],
  overrides: Record<string, number> | undefined,
  channelCode: string,
  baseRatePeriods?: BaseRatePeriod[],
  restrictions?: StayRestrictions,
  opts?: { all?: Reservation[]; currency?: string; targetRoomNumbers?: string[]; priceGuard?: PriceGuard },
): RuleResult & { addedTotal?: number; blockers?: Reservation[]; alternateRooms?: Room[] } {
  if (!["pending", "confirmed", "in_house"].includes(booking.status))
    return fail("Chỉ gia hạn được đơn đang chờ, đã xác nhận hoặc đang ở.");
  // Tach ky: chi doan CUOI gia han duoc (doan giua gia han se chong dem doan sau).
  const nb = splitNeighborsOf(booking, opts?.all ?? data.reservations);
  if (booking.splitStayId && !nb.known)
    return fail("Đoạn này thuộc kỳ tách nhưng chưa tải được các đoạn còn lại — tải lại trang rồi gia hạn.");
  if (nb.next)
    return fail("Đoạn này còn đoạn ở tiếp theo (tách kỳ) — chỉ gia hạn được đoạn cuối. Muốn khách ở thêm ở loại phòng này thì mở Quick Edit chuyển đêm giữa các đoạn, hoặc gia hạn đoạn cuối.");
  if (nightsBetween(booking.checkOut, newCheckOut) <= 0)
    return fail("Ngày đi mới phải sau ngày đi hiện tại.");
  // CASE20FIX-20261213: goi gia phai dung loai phong cua don.
  if (plan.roomTypeId !== booking.roomTypeId)
    return fail("Gói giá không thuộc loại phòng của đơn — không gia hạn được.");
  const breakdown = priceBreakdown(
    plan,
    allPlans,
    booking.checkOut,
    newCheckOut,
    booking.adults ?? booking.guests,
    booking.children ?? 0,
    overrides,
    baseRatePeriods,
    opts?.currency,
    opts?.priceGuard,
  );
  // AUDIT1269: dem them thieu gia/gia <=0/sai/duoi san deu chan.
  if (breakdown.unpriced.length > 0)
    return fail(
      (breakdown.invalid ?? []).length > 0
        ? `Giá đêm ${(breakdown.invalid ?? []).map(fmtDateShort).join(", ")} không bán được (giá phải lớn hơn 0 và không thấp hơn giá sàn) — sửa giá ở Lịch giá rồi gia hạn. Muốn ngừng bán hãy dùng Đóng bán, không nhập giá 0.`
        : `Chưa có giá đêm ${breakdown.unpriced.map(fmtDateShort).join(", ")} — nhập giá ở Lịch giá rồi gia hạn.`,
    );
  // Min/max stay tinh tren ca ky o (tu ngay den doan dau), khong rieng doan cuoi.
  const stayStart = nb.segments[0]?.checkIn ?? booking.checkIn;
  const stayErr = stayLengthError(restrictions, plan.id, stayStart, nightsBetween(stayStart, newCheckOut));
  if (stayErr) return fail(stayErr);
  const depErr = departureError(restrictions, plan.id, newCheckOut);
  if (depErr) return fail(depErr);
  const stopErr = stopSellError(restrictions, plan.id, booking.checkOut, newCheckOut); // STOPSYN1-20261219: chi dem them
  if (stopErr) return fail(stopErr);
  if (breakdown.grandTotal <= 0)
    return fail(`Tiền các đêm thêm đang là ${formatMoneyExact(0, opts?.currency)} — kiểm tra lại giá ở Lịch giá rồi gia hạn.`);
  // CASE20FIX-20261213: dem them phai qua CA 2 lop — ton loai phong
  // (gom dong ban theo kenh, don chua gan, giu phong, phong hong/ngung
  // ban) VA tung phong vat ly da gan (trung don khac/chan phong/hold).
  // Don kenh gia han thanh don Le tan moi nen ton theo kenh Le tan.
  const effectiveChannel = isTrueChannelBooking(booking) || opts?.targetRoomNumbers?.length ? "front-desk" : channelCode; // CASE28FIX-20261214
  const targetRooms = (opts?.targetRoomNumbers?.length ? opts.targetRoomNumbers : booking.roomNumbers).map((x) => String(x).trim());
  const needed = Math.max(1, targetRooms.length);
  const { minLeft, worstDate } = roomsLeftRange(data, booking.roomTypeId, booking.checkOut, newCheckOut, effectiveChannel);
  if (minLeft < needed)
    return fail(
      `Loại phòng này đã hết đêm ${worstDate ? fmtDateShort(worstDate) : ""} — không gia hạn được.`,
    );
  const warnings: string[] = [];
  // CASE20FIX2-20261213: quet trung phong truc tiep, chuan hoa so phong/ngay/trang thai.
  for (const rawN of targetRooms) {
    const n = String(rawN).trim();
    const hit = data.reservations.find((o) => o.id !== booking.id &&
      !["cancelled", "no_show", "checked_out"].includes(String(o.status).toLowerCase()) &&
      o.roomNumbers.some((x) => String(x).trim() === n) &&
      String(o.checkIn).slice(0, 10) < newCheckOut && booking.checkOut < String(o.checkOut).slice(0, 10));
    if (hit) return { ...fail(`Phòng ${n} đã có khách ${hit.guestName} (${fmtDateShort(String(hit.checkIn).slice(0,10))} → ${fmtDateShort(String(hit.checkOut).slice(0,10))}) — không gia hạn vào các đêm thêm được.`), blockers: [hit], alternateRooms: extendAlternateRooms(data, booking, newCheckOut) };
  }
  for (const n of targetRooms) {
    const room = data.rooms.find((rm) => String(rm.number).trim() === String(n).trim());
    if (!room)
      return { ...fail(`Không tìm thấy phòng ${n} đã gán cho đơn — tải lại trang rồi gia hạn.`), blockers: [] };
    const fits = roomFits(data, room, booking.roomTypeId, booking.checkOut, newCheckOut, booking.id);
    if (!fits.ok)
      return {
        ...fail(`${fits.error ?? `Phòng ${n} không dùng được các đêm thêm.`}`),
        blockers: blockingReservations(data, n, booking.checkOut, newCheckOut, booking.id), alternateRooms: extendAlternateRooms(data, booking, newCheckOut),
      };
    warnings.push(...fits.warnings);
  }
  return { ok: true, warnings: [...new Set(warnings)], addedTotal: breakdown.grandTotal };
}

// ---------- chuyen trang thai ----------

/** Nhan phong: don da xac nhan + da gan phong + phong khong hong.
    CASE14FIX-20261213: nhan som truoc gio chuan / phong chua don chi
    CANH BAO de nhan vien xac nhan (warnings), khong chan cung, khong
    tu tinh phi. Phong hong + chua toi ngay den van chan.
    Tach ky: doan khong-dau chi nhan qua Chuyen phong (opts.viaSplitMove) khi doan truoc dang o;
    nhan som rieng se lam ca 2 doan cung dang o va ket trang thai. */
export function canCheckIn(
  data: AvailabilityData,
  booking: Reservation,
  opts?: { viaSplitMove?: boolean; all?: Reservation[]; today?: string; now?: Date },
): RuleResult {
  // CASE13FIX-20261213 — chua toi ngay den thi khong nhan phong: dem o them
  // chua nam trong don/tien. Den som trong ngay den van nhan duoc.
  const now = opts?.now ?? new Date();
  const pad = (v: number) => String(v).padStart(2, "0");
  const today = opts?.today ?? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (booking.checkIn > today)
    return fail(`Chưa tới ngày nhận phòng (${fmtDateShort(booking.checkIn)}) — không nhận phòng hôm nay được. Nếu khách đến sớm và ở thêm đêm nay, sửa ngày đến về hôm nay/thêm đêm và tính tiền trước, rồi nhận phòng.`);
  const nb = splitNeighborsOf(booking, opts?.all ?? data.reservations);
  if (booking.splitStayId && nb.prev && nb.prev.status !== "checked_out" && !opts?.viaSplitMove)
    return fail("Đoạn này không phải đoạn đầu của kỳ tách — khách chỉ nhận phòng đoạn này qua nút Chuyển phòng ở trang chi tiết đơn, không nhận riêng ở đây.");
  if (booking.status !== "confirmed" && !(opts?.viaSplitMove && booking.status === "pending" && nb.prev?.status === "in_house"))
    return fail(
      booking.status === "pending"
        ? "Đơn đang chờ xác nhận — bấm Duyệt / Xác nhận trước khi nhận phòng."
        : "Chỉ nhận phòng được đơn đã xác nhận.",
    );
  if (booking.roomNumbers.length === 0)
    return fail("Chưa gán phòng cho đơn này — gán phòng trên Lịch phòng rồi nhận phòng.");
  const warnings: string[] = [];
  // Nhan som trong ngay den (doan chuyen phong khong tinh: khach da o san).
  if (booking.checkIn === today && !opts?.viaSplitMove) {
    const parts = String(data.checkInTime ?? "14:00").slice(0, 5).split(":");
    const stdH = Number(parts[0]); const stdM = Number(parts[1] ?? 0);
    const valid = Number.isFinite(stdH) && Number.isFinite(stdM) && stdH >= 0 && stdH <= 23 && stdM >= 0 && stdM <= 59;
    const std = valid ? `${pad(stdH)}:${pad(stdM)}` : "14:00";
    const stdMin = valid ? stdH * 60 + stdM : 14 * 60;
    if (now.getHours() * 60 + now.getMinutes() < stdMin)
      warnings.push(`• Khách nhận phòng sớm: bây giờ ${pad(now.getHours())}:${pad(now.getMinutes())}, giờ nhận chuẩn ${std}.`);
  }
  for (const n of booking.roomNumbers) {
    const room = data.rooms.find((rm) => rm.number === n);
    if (!room) continue;
    if (room.housekeepingStatus === "out_of_order")
      return fail(`Phòng ${n} đang hỏng — đổi phòng khác rồi nhận phòng.`);
    for (const d of stayDates(booking.checkIn, booking.checkOut)) {
      const blk = roomBlockOn(data.blocks, n, d);
      if (blk) return fail(`Phòng ${n} đang ${blk.kind === "out_of_order" ? "hỏng" : "tạm đóng"} (${blk.reason}) — đổi phòng khác rồi nhận phòng.`);
    }
    if (room.housekeepingStatus === "dirty")
      warnings.push(`• Phòng ${n} chưa dọn.`);
    else if (room.housekeepingStatus === "in_progress")
      warnings.push(`• Phòng ${n} đang dọn, chưa xong.`);
  }
  return pass(warnings);
}

/** Tra phong: chi don dang o. CASE39FIX3: khach con no tai quay thi chan
    tuyet doi, khong ngoai le chuyen phai thu. Rieng tien phong kenh thu ho
    la khoan kenh no khach san, khong phai no khach nen khong chan; phat
    sinh khach dung them tai quay van chan nhu thuong. */
export function canCheckOut(booking: Reservation, balance?: number, channelDue?: number, all?: Reservation[], currency?: string): RuleResult {
  if (booking.status !== "in_house") return fail("Chỉ trả phòng được đơn đang ở.");
  if (all && splitNeighborsOf(booking, all).next)
    return fail("Khách còn đoạn ở tiếp theo (tách kỳ) — vào chi tiết đơn để Chuyển phòng, hoặc Trả phòng toàn kỳ ở đoạn đang ở.");
  // Chi phan da chuyen phai thu cua KENH moi tru; no khach da chuyen AR
  // (du lieu cu) khong mo duoc cua tra phong.
  const due = balance ?? (booking.totalAmount - booking.paidAmount - (booking.transferredChannelAmount ?? 0));
  if (due <= 0) return pass();
  if (booking.paymentCollector !== "channel_collect")
    return fail(`Khách còn nợ tại quầy ${formatMoneyExact(due, currency)} — thu đủ tiền mới trả phòng được, không có ngoại lệ.`);
  const chDue = Math.max(0, channelDue ?? due);
  const guestDue = Math.max(0, due - chDue);
  if (guestDue > 0)
    return fail(`Khách còn nợ ${formatMoneyExact(guestDue, currency)} tiền dịch vụ/phát sinh tại quầy — thu đủ tiền mới trả phòng được, không có ngoại lệ. Tiền phòng kênh thu hộ không chặn trả phòng.`);
  return pass();
}

// So hoa don tu tang theo khach san: HD-0001, HD-0002... (INVOICE1)
// FIN1: tien to + so bat dau doc tu finance_settings (mac dinh HD- / 1).
// So moi = prefix + (start + so hoa don da co) dem 4 so.
// FIN3: suffix them vao cuoi (mac dinh rong -> so hoa don khong doi).
export function formatInvoiceNumber(seq: number, prefix = "HD-", start = 1, suffix = ""): string {
  return `${prefix}${String(start + seq - 1).padStart(4, "0")}${suffix}`;
}
// Tong hoa don = tong (debit - credit) cac dong.
export function invoiceLinesTotal(lines: { debit: number; credit: number }[]): number {
  return lines.reduce((a, l) => a + l.debit - l.credit, 0);
}

// Dong folio con hieu luc — dong da huy (void, FOLIO1) khong tinh vao bat ki so tien nao.
export function liveFolioItems(items: FolioItem[]): FolioItem[] {
  return items.filter((f) => !f.voided);
}
// Tong tien them (dong khong phai thu tien, chua huy): dich vu + doanh thu phong + dieu chinh am.
// Dong tien phong da ghi (kind room, NIGHTAUDIT1) khong cong — tien phong
// da nam trong totalAmount cua don roi, cong nua se thanh 2 lan.
export function folioExtrasTotal(items: FolioItem[]): number {
  return liveFolioItems(items).filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
}
// Doanh thu phong them (dong kind room_revenue, chua huy) — tinh vao tien phong, khong phai tien dich vu.
export function folioRoomRevenueTotal(items: FolioItem[]): number {
  return liveFolioItems(items).filter((f) => !f.method && f.kind === "room_revenue").reduce((a, f) => a + f.amount, 0);
}

// CASE6FIX-20261213 — tien don da huy / khach khong den theo Cloudbeds:
// dong tien phong CHO GHI bi go, chi phi huy/no-show ghi tay + dong da
// ghi so con lai thanh con no thu duoc; don kenh bi huy con no ve 0.
export const isCancelledOrNoShow = (booking: Reservation): boolean =>
  booking.status === "cancelled" || booking.status === "no_show";
export function isCancellationFeeItem(f: FolioItem): boolean {
  return !f.method && (f.label.includes("Phí huỷ") || f.label.includes("Phí không đến"));
}
export function terminalChargeItems(items: FolioItem[]): FolioItem[] {
  return liveFolioItems(items).filter((f) => !f.method && (f.kind !== "room" || !!f.postedAt));
}
export function terminalFolioTotals(booking: Reservation, items: FolioItem[]): {
  isTerminal: boolean; isChannel: boolean; totalDue: number; balance: number;
  feeTotal: number; postedRoomTotal: number; chargeTotal: number; vatService: number;
} {
  const isTerminal = isCancelledOrNoShow(booking);
  const isChannel = isTrueChannelBooking(booking);
  const charges = terminalChargeItems(items);
  const feeTotal = charges.filter(isCancellationFeeItem).reduce((a, f) => a + f.amount, 0);
  const postedRoomTotal = charges.filter((f) => f.kind === "room").reduce((a, f) => a + f.amount, 0);
  const vatService = folioServiceVatTotal(charges);
  const chargeTotal = charges.reduce((a, f) => a + f.amount, 0) + vatService;
  if (!isTerminal) return { isTerminal, isChannel, totalDue: 0, balance: 0, feeTotal, postedRoomTotal, chargeTotal, vatService };
  if (isChannel) return { isTerminal, isChannel, totalDue: chargeTotal, balance: 0, feeTotal, postedRoomTotal, chargeTotal, vatService };
  return {
    isTerminal, isChannel, totalDue: chargeTotal,
    balance: chargeTotal - booking.paidAmount - (booking.transferredAmount ?? 0),
    feeTotal, postedRoomTotal, chargeTotal, vatService,
  };
}
export function channelCancelWarning(booking: Reservation): string {
  if (!isTrueChannelBooking(booking)) return "";
  return `\n\n⚠ Đơn này của kênh ${getChannelName(booking.channelCode)}: huỷ trong PMS không huỷ đơn trên kênh. Hãy huỷ trên ${getChannelName(booking.channelCode)} rồi kéo đơn về; chỉ huỷ trong PMS khi kênh đã huỷ mà đơn chưa cập nhật.`;
}
// CASE7FIX-20261213: danh dau khong den don kenh — PMS khong bao OTA,
// phi khong den/hoa hong do kenh xu li theo luat cua kenh.
export function channelNoShowWarning(booking: Reservation): string {
  if (!isTrueChannelBooking(booking)) return "";
  return `\n\n⚠ Đơn này của kênh ${getChannelName(booking.channelCode)}: đánh dấu không đến trong PMS không báo lên ${getChannelName(booking.channelCode)}/Channex. Hãy báo khách không đến trên ${getChannelName(booking.channelCode)} theo luật của kênh; chỉ đánh dấu trong PMS khi kênh đã xác nhận khách không đến.`;
}
// CASE11FIX-20261213 — thong tin khach: SDT chi gom chu so (VN/quoc te),
// ngay sinh khong tuong lai; sua khach don kenh khong dong bo OTA.
export function phoneError(phone: string, required = false): string {
  const v = phone.trim();
  if (!v) return required ? "Chưa nhập số điện thoại." : "";
  if (!/^\+?[0-9][0-9\s().-]*$/.test(v)) return "Số điện thoại chưa đúng — chỉ nhập chữ số, có thể bắt đầu bằng + và dùng khoảng trắng.";
  const digits = v.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return "Số điện thoại chưa đúng — cần 7 đến 15 chữ số (VD: 0901234567 hoặc +84 901 234 567).";
  return "";
}
export function dobError(dob: string, today: string): string {
  if (!dob) return "";
  if (dob < "1926-01-01") return "Ngày sinh chưa đúng — năm sinh sớm nhất chọn được là 1926.";
  if (dob > today) return "Ngày sinh không được ở tương lai.";
  return "";
}
export function channelGuestEditWarning(booking: Reservation): string {
  if (!isTrueChannelBooking(booking)) return "";
  return `Đơn này của kênh ${getChannelName(booking.channelCode)}: sửa thông tin khách trong PMS không đồng bộ lên ${getChannelName(booking.channelCode)}. Nếu kênh gửi bản sửa đổi mới rồi kéo về, thông tin kênh có thể ghi đè phần vừa sửa.`;
}
export function issuedInvoiceEditWarning(invoices: { number: string }[]): string {
  if (invoices.length === 0) return "";
  return `Đơn đã có hoá đơn còn hiệu lực (${invoices.map((i) => i.number).join(", ")}). Hoá đơn giữ nguyên số liệu lúc xuất; sửa đơn có thể làm tổng tiền/thông tin trên hoá đơn lệch với đơn hiện tại. Sau khi sửa, kiểm tra lại và huỷ hoá đơn cũ để xuất lại nếu cần.`;
}
// ---------- Thue VAT (FIN2) ----------
// 2 co che giu tien cu (Cloudbeds): (1) don chup thue tien phong luc tao
// (reservations.tax_snapshot) — sua/go/xoa thue chi anh huong don moi;
// (2) dong folio luu san VAT luc ghi dong (folio_items.tax_amount) —
// dong cu (NULL) khong co VAT10. Ham o day chi DOC 2 gia tri do, khong
// bao gio doc lai bang thue hien tai de tinh tien don cu.

// Ti le + ma thue goc trong gia trong 1 snapshot (dung cho route may chu
// chi co ban chup JSONB, khong co doi tuong Reservation day du).
export function roomVatOfSnapshot(snapshot: TaxSnapshot | null | undefined): { rate: number; code: string } {
  if (!snapshot) return { rate: 8, code: "VAT8" };
  const inc = snapshot.find((t) => t.category === "inclusive" && t.amountType === "percent");
  return inc ? { rate: inc.rate, code: inc.code } : { rate: 0, code: "VAT8" };
}

// Ti le thue goc trong gia tien phong trong snapshot (don cu: snapshot
// NULL -> 8% du phong; snapshot co nhung khong co thue goc trong gia -> 0).
export function roomVatRateOf(booking: Reservation): number {
  return roomVatOfSnapshot(booking.taxSnapshot).rate;
}

// Ma thue goc trong gia tien phong trong snapshot (don cu -> VAT8).
export function roomVatCodeOf(booking: Reservation): string {
  return roomVatOfSnapshot(booking.taxSnapshot).code;
}

// Ti le thue cong them tren tien phong trong snapshot (seed khong co — 0).
export function roomExclusiveVatRateOf(booking: Reservation): number {
  if (!booking.taxSnapshot) return 0;
  const exc = booking.taxSnapshot.find((t) => t.category === "exclusive" && t.amountType === "percent");
  return exc ? exc.rate : 0;
}

// Ban chup thue tien phong dang ap cho 1 nguon: chi thue % dang bat +
// da gan (applies_to=reservations). Nguon NULL (kenh khong map duoc) ->
// ban chup mac dinh VAT8 (luat du phong cho don kenh).
export function buildRoomTaxSnapshot(
  taxes: TaxFee[],
  assignments: SourceTaxAssignment[],
  sourceId: string | null,
): TaxSnapshot {
  if (!sourceId) return defaultRoomTaxSnapshot();
  const ids = new Set(assignments.filter((a) => a.sourceId === sourceId && a.appliesTo === "reservations").map((a) => a.taxId));
  return taxes
    .filter((t) => t.active && t.amountType === "percent" && ids.has(t.id))
    .map((t) => ({ taxId: t.id, code: t.code, title: t.title, rate: t.amount, category: t.category, amountType: t.amountType }));
}
export function defaultRoomTaxSnapshot(): TaxSnapshot {
  return [{ taxId: "seed-vat8", code: "VAT8", title: "8%", rate: 8, category: "inclusive", amountType: "percent" }];
}

// VAT cua 1 dong dich vu MOI (tinh luc tao dong, luu vao tax_amount):
// tong % cac thue san pham dang bat + da gan cho ma san pham nay.
// Khong co thue nao ap -> { taxAmount: 0 } (da dien, khac NULL cua dong cu).
export function serviceVatForNewLine(
  amount: number,
  productCode: string,
  taxes: TaxFee[],
  productAssignments: ProductTaxAssignment[],
  currency?: string,
): { taxAmount: number; taxCode: string | null } {
  const ids = new Set(productAssignments.filter((p) => p.productCode === productCode).map((p) => p.taxId));
  const applicable = taxes.filter((t) => t.active && t.amountType === "percent" && t.category === "exclusive" && ids.has(t.id));
  if (applicable.length === 0) return { taxAmount: 0, taxCode: null };
  const total = roundMoney(applicable.reduce((sum, t) => sum + roundMoney((amount * t.amount) / 100, currency), 0), currency);
  return { taxAmount: total, taxCode: applicable.map((t) => t.code).join("+") };
}

// VAT dich vu da luu tren dong (FIN2) — chi dong dich vu (khong phai tien
// phong / doanh thu phong: 2 loai nay chi tach VAT8, khong cong them).
// Dong cu (taxAmount NULL, truoc FIN2) -> 0. Dong da huy khong tinh.
export type AdjustmentTarget = "room" | "service" | "manual" | "cancel" | "noshow";
export function adjustmentTargetOf(f: Pick<FolioItem, "kind" | "label" | "adjustmentTarget">): AdjustmentTarget | null {
  if (f.kind !== "adjustment") return null;
  if (f.adjustmentTarget) return f.adjustmentTarget;
  if (f.label.startsWith("Điều chỉnh giảm — Tiền phòng")) return "room";
  if (f.label.startsWith("Điều chỉnh giảm — Dịch vụ")) return "service";
  if (f.label.startsWith("Điều chỉnh giảm — Doanh thu phòng")) return "manual";
  if (f.label.startsWith("Điều chỉnh giảm — Phí huỷ")) return "cancel";
  if (f.label.startsWith("Điều chỉnh giảm — Phí không đến")) return "noshow";
  return null;
}
export const isRoomAdjustment = (f: Pick<FolioItem, "kind" | "label" | "adjustmentTarget">): boolean => {
  const t = adjustmentTargetOf(f);
  return t === "room" || t === "manual" || t === "cancel" || t === "noshow";
};
// FOLIOFIX4: so nhap dieu chinh la tong khach duoc giam (da gom VAT/thue
// cong them). Dong luu amount = phan chua VAT, taxAmount = VAT bi giam
// (so am) de tong Folio va hoa don cung giam dung mot so.
export function splitAdjustmentGross(opts: {
  gross: number; target: AdjustmentTarget; booking: Reservation; serviceVatRate?: number; currency?: string;
}): { netAmount: number; taxAmount: number; taxCode: string | null; exclusiveTaxAmount: number } {
  const gross = Math.max(0, roundMoney(opts.gross, opts.currency));
  if (opts.target === "service") {
    const rate = opts.serviceVatRate ?? 10;
    const net = rate > 0 ? roundMoney(gross / (1 + rate / 100), opts.currency) : gross;
    return { netAmount: -net, taxAmount: -roundMoney(gross - net, opts.currency), taxCode: rate > 0 ? "VAT10" : null, exclusiveTaxAmount: 0 };
  }
  const excRate = roomExclusiveVatRateOf(opts.booking);
  const roomGross = excRate > 0 ? roundMoney(gross / (1 + excRate / 100), opts.currency) : gross;
  const incRate = roomVatRateOf(opts.booking);
  const vat = incRate > 0 ? roundMoney((roomGross * incRate) / (100 + incRate), opts.currency) : 0;
  return {
    netAmount: -roomGross,
    taxAmount: -vat,
    taxCode: roomVatCodeOf(opts.booking),
    exclusiveTaxAmount: -roundMoney(gross - roomGross, opts.currency),
  };
}
export function folioServiceVatTotal(items: FolioItem[]): number {
  return liveFolioItems(items)
    .filter((f) => !f.method && f.kind !== "room" && f.kind !== "room_revenue" && !isRoomAdjustment(f))
    .reduce((a, f) => a + (f.taxAmount ?? 0), 0);
}

export type TaxLines = {
  vatInclusive: number; // thue goc trong gia tien phong (VAT8) — chi tach dong, khong cong vao tong
  vatInclusiveNet: number; // tien phong chua thue = tong tien phong - vatInclusive
  vatService: number; // VAT dich vu (VAT10) — cong vao tong
  roomExclusive: number; // thue cong them tren tien phong (neu co) — cong vao tong
  roomTotal: number; // tong tien phong cac dem
};

// Tinh VAT cua 1 don theo snapshot + so VAT da luu (ham chung — moi man
// hinh dung ham nay). VAT8 tinh TUNG DEM roi cong (Per Row, mac dinh
// Cloudbeds): dem da chot lay tax_amount da luu luc Kiem dem ghi (hoac
// tinh lai theo snapshot neu dong ghi truoc FIN2); dem chua chot tinh
// theo ti le trong snapshot. Doanh thu phong them tay: VAT8 da luu tren
// dong room_revenue (dong cu -> tinh lai 8/108).
export function computeTaxLines(opts: {
  booking: Reservation;
  items: FolioItem[];
  nightlyPrices: { date: string; price: number | null }[];
  currency?: string;
}): TaxLines {
  const incRate = roomVatRateOf(opts.booking);
  const excRate = roomExclusiveVatRateOf(opts.booking);
  const storedRoom = new Map<string, FolioItem>();
  for (const f of liveFolioItems(opts.items))
    if (f.kind === "room" && f.postedAt && !storedRoom.has(f.date)) storedRoom.set(f.date, f); // CASE37FIX-20261215
  let vatInclusive = 0;
  let roomExclusive = 0;
  let roomTotal = 0;
  for (const n of opts.nightlyPrices) {
    if (n.price == null) continue;
    roomTotal += n.price;
    const stored = storedRoom.get(n.date);
    if (stored) {
      // Dem da chot: VAT lay tu so da luu — khong tinh lai khi thue doi.
      vatInclusive += stored.taxAmount ?? roundMoney((stored.amount * incRate) / (100 + incRate), opts.currency);
      roomExclusive += roundMoney((stored.amount * excRate) / 100, opts.currency);
    } else {
      vatInclusive += roundMoney((n.price * incRate) / (100 + incRate), opts.currency);
      roomExclusive += roundMoney((n.price * excRate) / 100, opts.currency);
    }
  }
  // Doanh thu phong them tay / dem giu tien tra som: VAT8 tach ra da luu
  // tren dong (dong cu -> 8/108); thue cong them tren phong tinh tren
  // doanh thu nay nhu tren tien phong thuc o (CASE24FIX-20261213).
  for (const f of liveFolioItems(opts.items).filter((x) => !x.method && x.kind === "room_revenue")) {
    vatInclusive += f.taxAmount ?? roundMoney((f.amount * incRate) / (100 + incRate), opts.currency);
    roomExclusive += roundMoney((f.amount * excRate) / 100, opts.currency);
  }
  // FOLIOFIX4: giam tien phong thi VAT trong gia va thue cong them cung giam.
  for (const f of liveFolioItems(opts.items).filter((x) => !x.method && isRoomAdjustment(x))) {
    vatInclusive += f.taxAmount ?? roundMoney((f.amount * incRate) / (100 + incRate), opts.currency);
    roomExclusive += roundMoney((f.amount * excRate) / 100, opts.currency);
  }
  const vatService = folioServiceVatTotal(opts.items);
  vatInclusive = roundMoney(vatInclusive, opts.currency); roomExclusive = roundMoney(roomExclusive, opts.currency); roomTotal = roundMoney(roomTotal, opts.currency);
  return { vatInclusive, vatInclusiveNet: roundMoney(roomTotal - vatInclusive, opts.currency), vatService: roundMoney(vatService, opts.currency), roomExclusive, roomTotal };
}

// Tong phai tra cua don (ham chung): tien phong + dich vu + VAT dich vu
// + thue cong them tren phong. VAT goc trong gia (VAT8) KHONG cong them.
export function folioTotalsWithTax(
  booking: Reservation,
  items: FolioItem[],
  nightlyPrices: { date: string; price: number | null }[],
  currency?: string,
): { totalDue: number; tax: TaxLines } {
  const tax = computeTaxLines({ booking, items, nightlyPrices, currency });
  const totalDue = roundMoney(booking.totalAmount + folioExtrasTotal(items) + tax.vatService + tax.roomExclusive, currency);
  return { totalDue, tax };
}

// VAT cho hoa don: chi tinh tren cac dong DUOC CHON (phong: tung dem duoc
// chon; dich vu: dong duoc chon). VAT8: dem da chot lay so da luu, dem
// chua chot tinh theo snapshot. VAT10: tong tax_amount da luu tren dong
// dich vu duoc chon.
export function computeInvoiceVat(opts: {
  booking: Reservation;
  selectedRoomNights: { date: string; price: number | null }[];
  selectedItems: FolioItem[];
  currency?: string;
}): { vat8: number; vat10: number; roomExclusive: number; vat8Rate: number; vat8Code: string; exclusiveRate: number } {
  const incRate = roomVatRateOf(opts.booking);
  const excRate = roomExclusiveVatRateOf(opts.booking);
  const storedRoom = new Map<string, FolioItem>();
  for (const f of liveFolioItems(opts.selectedItems))
    if (f.kind === "room" && f.postedAt && !storedRoom.has(f.date)) storedRoom.set(f.date, f);
  let vat8 = 0;
  let roomExclusive = 0;
  for (const n of opts.selectedRoomNights) {
    if (n.price == null) continue;
    const stored = storedRoom.get(n.date);
    const amount = stored?.postedAt ? stored.amount : n.price;
    vat8 += stored?.postedAt
      ? stored.taxAmount ?? roundMoney((amount * incRate) / (100 + incRate), opts.currency)
      : roundMoney((amount * incRate) / (100 + incRate), opts.currency);
    roomExclusive += roundMoney((amount * excRate) / 100, opts.currency);
  }
  for (const f of liveFolioItems(opts.selectedItems).filter((x) => !x.method && x.kind === "room_revenue")) {
    vat8 += f.taxAmount ?? roundMoney((f.amount * incRate) / (100 + incRate), opts.currency);
    roomExclusive += roundMoney((f.amount * excRate) / 100, opts.currency);
  }
  for (const f of liveFolioItems(opts.selectedItems).filter((x) => !x.method && isRoomAdjustment(x))) {
    vat8 += f.taxAmount ?? roundMoney((f.amount * incRate) / (100 + incRate), opts.currency);
    roomExclusive += roundMoney((f.amount * excRate) / 100, opts.currency);
  }
  const vat10 = folioServiceVatTotal(opts.selectedItems);
  return { vat8: roundMoney(vat8, opts.currency), vat10: roundMoney(vat10, opts.currency), roomExclusive: roundMoney(roomExclusive, opts.currency), vat8Rate: incRate, vat8Code: roomVatCodeOf(opts.booking), exclusiveRate: excRate };
}

// Tai bang thue + bang gan cua khach san (dung chung cho wizard / dat
// online / keo don kenh). Bang nao chua co (chua chay SQL FIN2) thi
// loaded = false va dung gia tri mac dinh — khong bao gio nem loi.
// Neu bang da co nhung trong (admin xoa het thue) thi loaded = true
// va danh sach trong la that — khong tu phuc hoi thue seed.
export async function loadTaxTables(hotelId: string, client: typeof supabase = supabase): Promise<{
  taxes: TaxFee[];
  sourceAssignments: SourceTaxAssignment[];
  productAssignments: ProductTaxAssignment[];
  loaded: boolean;
}> {
  const fallback = {
    taxes: DEFAULT_TAXES,
    sourceAssignments: [] as SourceTaxAssignment[],
    productAssignments: defaultProductAssignments(),
    loaded: false,
  };
  try {
    const [tRes, sRes, pRes] = await Promise.all([
      client.from("taxes_fees").select("*").eq("hotel_id", hotelId),
      client.from("reservation_source_taxes").select("*").eq("hotel_id", hotelId),
      client.from("product_taxes").select("*").eq("hotel_id", hotelId),
    ]);
    if (tRes.error || sRes.error || pRes.error) return fallback;
    const taxes: TaxFee[] = ((tRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      code: String(r.code ?? ""),
      title: String(r.title ?? ""),
      type: r.type === "fee" ? "fee" : "tax",
      category: r.category === "exclusive" ? "exclusive" : "inclusive",
      availableFor: (r.available_for as string[] | null) ?? [],
      classification: String(r.classification ?? "VAT"),
      amount: Number(r.amount ?? 0),
      amountType: r.amount_type === "fixed" ? "fixed" : "percent",
      onTopOfFees: r.on_top_of_fees === true,
      onTopOfTaxes: r.on_top_of_taxes === true,
      chargeBase: r.charge_base === "gross" ? "gross" : "net",
      active: r.active !== false,
    }));
    const sourceAssignments: SourceTaxAssignment[] = ((sRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      sourceId: String(r.source_id),
      taxId: String(r.tax_id),
      appliesTo: String(r.applies_to ?? "reservations"),
    }));
    const productAssignments: ProductTaxAssignment[] = ((pRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      taxId: String(r.tax_id),
      productCode: String(r.product_code),
    }));
    return { taxes, sourceAssignments, productAssignments, loaded: true };
  } catch {
    return fallback;
  }
}

// Ma san pham cua 1 dong folio dich vu (de tinh VAT10 luc tao dong).
// Dong add-on wizard: map theo ten mon; dong ghi tay: manual_service.
export const folioProductCode = (label: string): string => addonProductCode(label);

// Tien phong kenh con no: tong tien phong (+ doanh thu phong them) tru tien kenh da tra va da chuyen.
export function channelDueAmount(totalAmount: number, items: FolioItem[], transferred: number): number {
  return Math.max(0, totalAmount + folioRoomRevenueTotal(items) - channelPaidAmount(items) - transferred);
}

/** Tien kenh da tra RONG: cong cac dong co nhan "Kênh trả tiền" (thu +, chuyen ra -, nhan vao +, hoan tien kenh neu ghi nhan kenh thi -). */
export function channelPaidAmount(items: FolioItem[]): number {
  return liveFolioItems(items).filter((f) => f.method && f.method !== "direct_bill" && (f.paymentSource === "channel" || (!f.paymentSource && f.label.startsWith("Kênh trả tiền")))).reduce((a, f) => a + f.amount, 0);
}

export type NetPaidBySource = {
  channel: number; // tien kenh rong theo dong folio
  counter: number; // tien quay rong theo dong folio (da tru hoan tien quay)
  unattributed: number; // paidAmount khong co dong folio (dong bo kenh/cong) — KHONG phai tien quay (B4)
};

/** Doi chieu nguon tien theo dong folio voi paidAmount that cua don.
    Tien khong co dong folio xep vao unattributed (coi nhu tien kenh khi chia tien),
    khong bao gio thanh tien quay hoan duoc. Tong 3 phan = paidAmount (neu >= 0). */
export function netPaidBySource(items: FolioItem[], paidAmount: number): NetPaidBySource {
  const paid = Math.max(0, paidAmount);
  const channelRaw = Math.max(0, channelPaidAmount(items));
  const counterRaw = Math.max(0, counterPaidAmount(items));
  const channel = Math.min(channelRaw, paid);
  const counter = Math.min(counterRaw, paid - channel);
  return { channel, counter, unattributed: paid - channel - counter };
}

/** CASE24FIX-20261213: thue cong them tren phong thuc o + doanh thu phong (dem giu tien). */
export function roomExclusiveAmountWithItems(booking: Reservation, items: FolioItem[], currency?: string): number {
  const rate = roomExclusiveVatRateOf(booking);
  if (rate <= 0) return 0;
  return roundMoney(roomExclusiveAmount(booking, currency) + liveFolioItems(items)
    .filter((f) => !f.method && (f.kind === "room_revenue" || isRoomAdjustment(f)))
    .reduce((a, f) => a + roundMoney((f.amount * rate) / 100, currency), 0), currency);
}

/** Thue cong them tren tien phong cua 1 don (tu snapshot): tinh tung dem neu co gia tung dem da chot, khong thi tren tong tien phong. Seed = 0. */
export function roomExclusiveAmount(booking: Reservation, currency?: string): number {
  const rate = roomExclusiveVatRateOf(booking);
  if (rate <= 0) return 0;
  const nightly = booking.nightlyRates
    ? Object.entries(booking.nightlyRates).filter(([d, v]) => booking.checkIn <= d && d < booking.checkOut && typeof v === "number" && v >= 0)
    : [];
  if (nightly.length > 0 && nightly.length >= nightsBetween(booking.checkIn, booking.checkOut))
    return roundMoney(nightly.reduce((a, [, v]) => a + roundMoney((v * rate) / 100, currency), 0), currency);
  return roundMoney((booking.totalAmount * rate) / 100, currency);
}

/**
 * Tien khach tra that tai quay (don kenh thu ho): cong truc tiep cac dong
 * thu tien khong phai tien kenh, tru cac dong hoan (amount dong hoan luu
 * am nen cong truc tiep). Khong suy ra tu paidAmount vi tien kenh dong
 * bo tu Channex co the vao paidAmount ma khong de lai dong folio.
 */
export function counterPaidAmount(items: FolioItem[]): number {
  const live = liveFolioItems(items);
  const paid = live.filter((f) => f.kind === "payment" && f.method !== "direct_bill" && !(f.paymentSource === "channel" || (!f.paymentSource && f.label.startsWith("Kênh trả tiền")))).reduce((a, f) => a + f.amount, 0); // CASE40FIX2-20261215
  const refunded = live.filter((f) => f.kind === "refund" && f.method !== "direct_bill" && !(f.paymentSource === "channel" || (!f.paymentSource && f.label.startsWith("Kênh trả tiền")))).reduce((a, f) => a + f.amount, 0);
  return Math.max(0, paid + refunded);
}

export type PaymentBreakdown = {
  channelPaid: number; counterPaid: number; unattributedPaid: number;
  channelRoomDue: number; deskDue: number;
  channelCollectible: number; deskCollectible: number;
  // MVP1B-20261218: channelRoomGross = tien phong kenh sau dieu chinh;
  // channelRoomOriginal = truoc dieu chinh giam (so kenh thuc tra/VCC);
  // channelRecordable = con ghi nhan tien kenh duoc (ke ca vuot so con no
  // khi dieu chinh giam da ha tong — phan vuot thanh tien thua cho xu ly);
  // excess/channelExcess/counterExcess = tien thua theo nguon.
  channelRoomGross: number; channelRoomOriginal: number;
  channelRecordable: number; excess: number; channelExcess: number; counterExcess: number;
};
/** CASE38FIX-20261215: tach tien kenh/tien quay; quay chi thu phat sinh,
    khong thu lai tien phong kenh da thu ho. MVP1B: dieu chinh giam tien
    phong chi ghi PMS, kenh van tra du so goc — ghi nhan du tien kenh,
    phan thua hien so du am cho xu ly (chuyen don lien ket / tra lai kenh),
    khong chan ghi tien that da ve. */
export function paymentBreakdown(booking: Reservation, totalDue: number, items: FolioItem[], transferred = 0, transferredChannel = transferred, currency?: string): PaymentBreakdown {
  // CASE40FIX2-20261215: "Cong no" khong phai tien da thu, ke ca dong cu.
  const directBillNet = liveFolioItems(items).filter((f) => f.method === "direct_bill" && (f.kind === "payment" || f.kind === "refund")).reduce((a, f) => a + f.amount, 0);
  const effectivePaid = Math.max(0, booking.paidAmount - Math.max(0, directBillNet));
  const source = netPaidBySource(items, effectivePaid);
  const channelPaid = source.channel + source.unattributed;
  const balance = Math.max(0, totalDue - effectivePaid - transferred);
  const excess = Math.max(0, effectivePaid + transferred - totalDue);
  if (booking.paymentCollector !== "channel_collect" || isCancelledOrNoShow(booking)) {
    const deskDue = Math.max(0, totalDue - source.counter - transferred);
    return { channelPaid, counterPaid: source.counter, unattributedPaid: source.unattributed, channelRoomDue: 0, deskDue, channelCollectible: 0, deskCollectible: Math.min(balance, deskDue), channelRoomGross: 0, channelRoomOriginal: 0, channelRecordable: 0, excess, channelExcess: 0, counterExcess: excess };
  }
  const roomAdj = liveFolioItems(items).filter((f) => !f.method && isRoomAdjustment(f)).reduce((a, f) => a + f.amount, 0);
  const roomExc = roomExclusiveAmountWithItems(booking, items, currency);
  const excRate = roomExclusiveVatRateOf(booking);
  const roomAdjExc = liveFolioItems(items).filter((f) => !f.method && isRoomAdjustment(f)).reduce((a, f) => a + roundMoney((f.amount * excRate) / 100, currency), 0);
  const channelRoomOriginal = Math.max(0, booking.totalAmount + folioRoomRevenueTotal(items) + (roomExc - roomAdjExc));
  const channelRoomGross = Math.min(Math.max(0, totalDue), Math.max(0, channelRoomOriginal + roomAdj + roomAdjExc));
  const deskCharges = Math.max(0, totalDue - channelRoomGross);
  const rawChannelDue = Math.max(0, channelRoomGross - channelPaid - Math.max(0, transferredChannel));
  const rawDeskDue = Math.max(0, deskCharges - source.counter - Math.max(0, transferred - transferredChannel));
  // Cap tong 2 phan dung so con no: du lieu cu lech nguon tien khong duoc
  // lam tong thu duoc vuot balance (chia ti le neu ca hai cung vuot).
  const rawDue = rawChannelDue + rawDeskDue;
  const channelRoomDue = rawDue > balance && rawDue > 0 ? roundMoney((balance * rawChannelDue) / rawDue, currency) : rawChannelDue;
  const deskDue = rawDue > balance ? Math.max(0, balance - channelRoomDue) : rawDeskDue;
  const channelExcess = Math.min(excess, Math.max(0, channelPaid - channelRoomGross));
  return {
    channelPaid, counterPaid: source.counter, unattributedPaid: source.unattributed,
    channelRoomDue, deskDue,
    channelCollectible: Math.min(balance, channelRoomDue),
    deskCollectible: Math.min(balance - Math.min(balance, channelRoomDue), deskDue),
    channelRoomGross, channelRoomOriginal,
    channelRecordable: Math.max(0, channelRoomOriginal - channelPaid - Math.max(0, transferredChannel)),
    excess, channelExcess, counterExcess: excess - channelExcess,
  };
}

/** MVP1B-20261218: ma don goc neu don nay la don gia han truc tiep.
    Uu tien cot extension_of_id (SQL 57 + trigger tu ghi chu), khong co
    thi doc ghi chu "Gia han tu don X" ma wizard da ghi tu CASE28FIX. */
export function extensionSourceId(booking: { note?: string; extensionOfId?: string | null }): string | null {
  if (booking.extensionOfId) return booking.extensionOfId;
  const m = (booking.note ?? "").match(/Gia hạn từ đơn\s+(\S+)/);
  return m ? m[1] : null;
}

/** MVP1B-20261218: hai don duoc chuyen tien thua qua lai khi la cap gia
    han (don goc <-> don gia han) hoac hai doan cung ky tach. */
export function canTransferCreditBetween(
  a: { id: string; note?: string; extensionOfId?: string | null; splitStayId?: string | null },
  b: { id: string; note?: string; extensionOfId?: string | null; splitStayId?: string | null },
): boolean {
  if (a.id === b.id) return false;
  if (extensionSourceId(a) === b.id || extensionSourceId(b) === a.id) return true;
  return !!a.splitStayId && a.splitStayId === b.splitStayId;
}

export type FreshCheckoutGuard = RuleResult & { deskDue: number; channelDue: number; balance: number };
/** CASE39FIX3-20261215: doc lai don/Folio/AR ngay truoc khi tra phong.
    Du lieu tren man hinh co the cu (tab khac vua them dich vu/thu tien).
    Chi no khach tai quay chan (tuyet doi, ke ca no khach da chuyen AR
    tu du lieu cu); tien phong kenh thu ho chua ve khong chan. */
export async function validateFreshCheckout(
  hotelId: string,
  reservationId: string,
  opts?: { shorten?: { actualCheckOut: string; newTotal: number; trimmedNightlyRates: Record<string, number> }; walkOut?: boolean; wholeStayDeparture?: { actualCheckOut: string; newTotal: number; trimmedNightlyRates: Record<string, number>; includeRetainedFrom?: string; segmentTotals?: Record<string, { newTotal: number; checkOut: string; nightlyRates: Record<string, number> }> } },
): Promise<FreshCheckoutGuard> {
  const blocked = (error: string, deskDue = 0, channelDue = 0): FreshCheckoutGuard =>
    ({ ok: false, error, warnings: [], deskDue, channelDue, balance: deskDue + channelDue });
  const [{ data: row, error: rowErr }, { data: hotelRow }] = await Promise.all([
    supabase.from("reservations").select("*").eq("id", reservationId).eq("hotel_id", hotelId).maybeSingle(),
    supabase.from("hotels").select("currency").eq("id", hotelId).maybeSingle(), // CURR3
  ]);
  const currency = (hotelRow?.currency as string | undefined) ?? "VND";
  if (rowErr) return blocked("Chưa kiểm tra được số nợ mới nhất — chưa trả phòng. " + rowErr.message);
  if (!row) return blocked("Không tìm thấy đơn mới nhất — tải lại trang rồi thử lại.");
  if (row.status !== "in_house") return blocked("Đơn không còn ở trạng thái đang ở — tải lại trang rồi kiểm tra.");
  if (opts?.shorten && !opts.wholeStayDeparture && (opts.shorten.actualCheckOut >= String(row.check_out).slice(0, 10)))
    return blocked("Ngày trả phòng đã thay đổi — tải lại trang rồi trả phòng lại để tính đúng tiền.");

  let rows: Record<string, any>[] = [row];
  if (row.split_stay_id) {
    const { data, error } = await supabase.from("reservations").select("*")
      .eq("hotel_id", hotelId).eq("split_stay_id", row.split_stay_id)
      .order("split_index", { ascending: true });
    if (error) return blocked("Chưa kiểm tra được các đoạn tách kỳ — chưa trả phòng. " + error.message);
    rows = (data ?? []).filter((r: any) => !["cancelled", "no_show"].includes(r.status));
    const idx = rows.findIndex((r) => r.id === reservationId);
    if (idx < 0) return blocked("Không tìm thấy đoạn đang ở trong kỳ tách — tải lại trang.");
    if (idx < rows.length - 1 && !opts?.walkOut && !opts?.wholeStayDeparture)
      return blocked("Khách còn đoạn ở tiếp theo (tách kỳ) — vào chi tiết đơn để Chuyển phòng, hoặc Trả phòng toàn kỳ / Khách bỏ đi còn nợ ở đoạn đang ở.");
  }
  const ids = rows.map((r) => String(r.id));
  const [folioRes, arRes] = await Promise.all([
    fetchAllPages((from, to) => supabase.from("folio_items").select("*").in("reservation_id", ids)
      .order("id", { ascending: true }).range(from, to)),
    fetchAllPages((from, to) => supabase.from("ar_entries").select("reservation_id, amount, debtor_type")
      .eq("hotel_id", hotelId).in("reservation_id", ids).order("id", { ascending: true }).range(from, to)),
  ]);
  if (folioRes.error) return blocked("Chưa kiểm tra được Folio mới nhất — chưa trả phòng. " + ((folioRes.error as { message?: string }).message ?? ""));
  if (arRes.error) return blocked("Chưa kiểm tra được sổ phải thu mới nhất — chưa trả phòng. " + ((arRes.error as { message?: string }).message ?? ""));

  const items: FolioItem[] = folioRes.data.map((f: any) => ({
    id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label,
    amount: Number(f.amount), method: f.method ?? undefined, voided: f.voided ?? undefined,
    kind: f.kind ?? undefined, note: f.note ?? undefined, quantity: f.quantity ?? undefined,
    folioId: f.folio_id ?? undefined, invoiceId: f.invoice_id ?? undefined,
    createdAt: f.created_at ?? undefined, postedAt: f.posted_at ?? undefined,
    taxAmount: f.tax_amount != null ? Number(f.tax_amount) : undefined, taxCode: f.tax_code ?? undefined,
    transferId: f.transfer_id ?? undefined, pendingMoves: f.pending_moves ?? undefined, paymentSource: f.payment_source ?? undefined, originalItemId: f.original_item_id ?? undefined, adjustmentTarget: f.adjustment_target ?? undefined,
  })).filter((f) => {
    const prefix = `fi-early-keep-${f.reservationId}-`;
    if (!f.id.startsWith(prefix)) return true;
    const retainedDate = f.id.slice(prefix.length);
    return !!opts?.wholeStayDeparture?.includeRetainedFrom && retainedDate >= opts.wholeStayDeparture.includeRetainedFrom;
  });
  const transferredById = new Map<string, number>();
  const transferredChannelById = new Map<string, number>();
  for (const a of arRes.data as any[]) {
    transferredById.set(String(a.reservation_id), (transferredById.get(String(a.reservation_id)) ?? 0) + Number(a.amount));
    if (a.debtor_type === "channel") transferredChannelById.set(String(a.reservation_id), (transferredChannelById.get(String(a.reservation_id)) ?? 0) + Number(a.amount));
  }

  const adjusted = (list: FolioItem[], usedNights: number) => list.map((f) => {
    const matches = [...f.label.matchAll(/(\d+)\s*(?:đêm|dem|nights?)/gi)];
    const n = matches.length ? Number(matches[matches.length - 1][1]) : null;
    if (f.voided || f.method || f.kind === "room" || f.kind === "adjustment" || f.invoiceId || n === null || n <= usedNights || f.amount <= 0) return f;
    return { ...f, amount: roundMoney(f.amount * usedNights / n, currency), taxAmount: f.taxAmount ? roundMoney(f.taxAmount * usedNights / n, currency) : f.taxAmount };
  });

  let deskDue = 0;
  let channelDue = 0;
  for (const r of rows) {
    const own = items.filter((f) => f.reservationId === r.id);
    const shorten = opts?.wholeStayDeparture?.segmentTotals?.[r.id] ?? (r.id === reservationId ? (opts?.wholeStayDeparture ?? opts?.shorten) : undefined); // FREEZE2
    const booking: Reservation = {
      id: r.id, guestName: r.guest_name, guestPhone: r.guest_phone ?? "",
      channelCode: r.channel_code, channexBookingId: r.channex_booking_id ?? undefined,
      paymentCollector: r.payment_collector, roomNumbers: [], roomTypeId: r.room_type_id,
      ratePlanId: r.rate_plan_id ?? "", checkIn: String(r.check_in).slice(0, 10),
      checkOut: (shorten && "actualCheckOut" in shorten ? shorten.actualCheckOut : shorten?.checkOut) ?? String(r.check_out).slice(0, 10),
      guests: (r.adults ?? 0) + (r.children ?? 0), adults: r.adults, children: r.children,
      totalAmount: shorten?.newTotal ?? Number(r.total_amount ?? 0),
      nightlyRates: (shorten && "trimmedNightlyRates" in shorten ? shorten.trimmedNightlyRates : shorten?.nightlyRates) ?? r.nightly_rates ?? undefined,
      paidAmount: Number(r.paid_amount ?? 0), status: r.status,
      createdAt: String(r.booked_at ?? "").slice(0, 10), taxSnapshot: r.tax_snapshot ?? undefined,
      splitStayId: r.split_stay_id ?? undefined, splitIndex: r.split_index ?? undefined,
      transferredAmount: transferredById.get(String(r.id)) ?? 0,
      transferredChannelAmount: transferredChannelById.get(String(r.id)) ?? 0,
    };
    const usedNights = Math.max(1, nightsBetween(booking.checkIn, booking.checkOut));
    const dueItems = shorten ? adjusted(own, usedNights) : own;
    const totalDue = booking.totalAmount + folioExtrasTotal(dueItems) + folioServiceVatTotal(dueItems)
      + roomExclusiveAmountWithItems(booking, dueItems, currency);
    // Truyen transferred = phan cua kenh: no khach chuyen AR khong tru vao no quay.
    const part = paymentBreakdown(booking, totalDue, dueItems, booking.transferredChannelAmount ?? 0, booking.transferredChannelAmount ?? 0, currency);
    deskDue += part.deskCollectible;
    channelDue += part.channelCollectible;
  }
  const vnd = (n: number) => formatMoneyExact(n, currency); // CURR3
  if (deskDue > 0 && !opts?.walkOut)
    return blocked(`Khách còn nợ tại quầy ${vnd(deskDue)} — thu đủ tiền mới trả phòng được, không có ngoại lệ${channelDue > 0 ? ` (tiền phòng kênh thu hộ còn thiếu ${vnd(channelDue)} không chặn trả phòng)` : ""}.`, deskDue, channelDue);
  return { ok: true, warnings: [], deskDue, channelDue, balance: deskDue };
}

/**
 * So tien chuyen sang phai thu duoc: CHI phan tien phong kenh chua tra.
 * No khach tai quay khong bao gio chuyen duoc (CASE39FIX3) — khach phai
 * tra du moi tra phong.
 */
export function transferableAmount(booking: Reservation, items: FolioItem[], transferred: number): number {
  if (booking.paymentCollector !== "channel_collect") return 0;
  const extras = folioExtrasTotal(items);
  const balance = booking.totalAmount + extras - booking.paidAmount - transferred;
  const roomAdj = liveFolioItems(items).filter((f) => !f.method && isRoomAdjustment(f)).reduce((a, f) => a + f.amount, 0); // MVP1B-20261218
  const channelUnpaid = booking.totalAmount + folioRoomRevenueTotal(items) + roomAdj - channelPaidAmount(items);
  return Math.max(0, Math.min(channelUnpaid, balance));
}

/** Huy don: chi don cho xac nhan / da xac nhan (ke ca huy hang loat).
    Tach ky: khong huy rieng 1 doan (truyen all de biet ky con may doan;
    khong truyen thi doan tach bi chan cho toi khi tai du — huy ca ky dung
    segmentsForWholeStayCancel). */
export function canCancel(booking: Reservation, all?: Reservation[]): RuleResult {
  if (booking.status === "in_house")
    return fail("Đơn đang ở không huỷ được — làm thủ tục trả phòng trước.");
  if (booking.status === "checked_out") return fail("Đơn đã trả phòng không huỷ được.");
  if (!["pending", "confirmed"].includes(booking.status))
    return fail("Đơn này không huỷ được ở trạng thái hiện tại.");
  return validateCancelSegment(booking, all);
}

/** Khach khong den: cung luat voi huy (khong danh dau rieng 1 doan tach). */
export function canNoShow(booking: Reservation, all?: Reservation[]): RuleResult {
  if (!["pending", "confirmed"].includes(booking.status))
    return fail("Chỉ đánh dấu khách không đến cho đơn đang chờ / đã xác nhận.");
  const seg = validateCancelSegment(booking, all);
  if (!seg.ok)
    return fail("Không đánh dấu khách không đến riêng 1 đoạn của kỳ tách — tiền đã thu đã chia giữa các đoạn. Đánh dấu cả kỳ ở trang chi tiết đơn, hoặc Gộp lại thành 1 đoạn trước.");
  return pass();
}

// ---------- gan phong / keo-tha / chan phong ----------

/** Gan phong cho 1 don (tu lich hoac tu form): phong phai hop + trong. */
export function validateAssign(
  data: AvailabilityData,
  booking: Reservation,
  roomNumber: string,
  typeId?: string,
): RuleResult {
  const room = data.rooms.find((rm) => rm.number === roomNumber);
  if (!room) return fail(`Không tìm thấy phòng ${roomNumber}.`);
  const channelTypeErr = channelRoomTypeChangeError(booking, typeId ?? room.roomTypeId); // CASE35FIX5-20261215
  if (!channelTypeErr.ok) return channelTypeErr;
  if (room.roomTypeId !== (typeId ?? booking.roomTypeId))
    return fail(`Phòng ${roomNumber} không thuộc loại phòng đã chọn — chọn phòng cùng loại của đơn.`);
  const fits = roomFits(data, room, typeId ?? booking.roomTypeId, booking.checkIn, booking.checkOut, booking.id);
  if (!fits.ok) return fits;
  // CASE27FIX-20261214: khach da nhan phong thi ngay trong truoc khi
  // den da qua, khong dung de chan gan/doi phong trong ky o nua.
  if (booking.status !== "in_house" && booking.isLongStay && isFirstSplitSegment(booking, data.reservations)) {
    const bufferDay = longStayBufferDay(booking.checkIn);
    const buffer = roomFits(data, room, typeId ?? booking.roomTypeId, bufferDay, booking.checkIn, booking.id);
    if (!buffer.ok) return fail(`Đơn dài hạn cần phòng ${room.number} trống 1 ngày trước khi nhận (${fmtDateShort(bufferDay)}) — ${buffer.error ?? ""}`);
  }
  // CASE20FIX-20261213: phong trong nhung ton loai/ dong ban kenh
  // khong du thi van chan (don chua gan khac dang can phong loai nay).
  const effType = typeId ?? booking.roomTypeId;
  const dataWithoutSelf: AvailabilityData = { ...data, reservations: data.reservations.filter((r) => r.id !== booking.id) };
  const alreadyInType = booking.roomNumbers.filter((n) => data.rooms.find((rm) => rm.number === n)?.roomTypeId === effType).length;
  const left = roomsLeftRange(dataWithoutSelf, effType, booking.checkIn, booking.checkOut, booking.channelCode);
  if (left.minLeft < alreadyInType + 1)
    return fail(`Loại phòng này đã hết đêm ${left.worstDate ? fmtDateShort(left.worstDate) : ""} — không gán thêm phòng ${room.number} được.`);
  return fits;
}

/**
 * Keo-tha tren lich: don phai keo duoc + ngay moi khong o qua khu +
 * phong dich phai cung loai phong cua don (doi loai thi sua o trang
 * Dat phong de tinh lai gia) + phong trong cac dem moi.
 */
export function validateDrop(
  data: AvailabilityData,
  booking: Reservation,
  targetRoomNumber: string,
  newCheckIn: string,
  newCheckOut: string,
  today: string,
  restrictions?: StayRestrictions,
  sourceRoomNumber?: string,
): RuleResult {
  // CASE15FIX-20261213: phong nguon bi thay bang phong dich khi keo,
  // khong kiem tra/canh bao phong nguon nua.
  if (["checked_out", "cancelled", "no_show"].includes(booking.status))
    return fail("Không kéo được đơn đã trả phòng / đã huỷ / khách không đến.");
  if (nightsBetween(newCheckIn, newCheckOut) <= 0) return fail("Ngày đi phải sau ngày đến.");
  // CASE27FIX-20261214: don dang o chi doi phong, ngay den/di giu
  // nguyen thi ngay den hom nay/da qua khong phai keo ve qua khu.
  // Phong dich van qua roomFits ben duoi: trung don, phong hong va
  // Ngung ban deu bi chan; doi loai van theo Tach ky/Override o lich.
  // CASE27FIX2-20261214: bo dieu kien today < checkOut — khach o qua
  // ngay tra (chua tra phong) van doi phong cung ngay duoc.
  const roomOnlyMove =
    booking.status === "in_house" &&
    newCheckIn === booking.checkIn &&
    newCheckOut === booking.checkOut &&
    booking.checkIn <= today;
  if (!roomOnlyMove && isPastDate(newCheckIn, today)) return fail("Không kéo đơn về ngày quá khứ.");
  // Don dang o: khach da nhan phong roi nen khong doi duoc ngay den
  // (chi doi phong duoc) — keo ngay den di thi phong cu hien trong
  // trong khi khach van dang o do.
  if (booking.status === "in_house" && newCheckIn !== booking.checkIn)
    return fail("Đơn đang ở không đổi được ngày đến — chỉ đổi phòng được.");
  const nightErr = channelNightChangeError(booking, newCheckIn, newCheckOut);
  if (!nightErr.ok) return nightErr;
  const dropRoomForChannel = data.rooms.find((rm) => rm.number === targetRoomNumber); // CASE35FIX5-20261215
  if (dropRoomForChannel) {
    const channelTypeErr = channelRoomTypeChangeError(booking, dropRoomForChannel.roomTypeId);
    if (!channelTypeErr.ok) return channelTypeErr;
  }
  const splitErr = validateSplitDateChange(booking, newCheckIn, newCheckOut, data.reservations);
  if (!splitErr.ok) return splitErr;
  const room = data.rooms.find((rm) => rm.number === targetRoomNumber);
  if (!room) return fail(`Không tìm thấy phòng ${targetRoomNumber}.`);
  // Keo sang loai phong khac duoc phep (kieu Cloudbeds): cho goi keo
  // tinh lai gia theo loai moi roi hoi Override / + tien. Han che cua
  // goi cu khong chan nua — cho goi keo kiem tra lai theo goi moi.
  const crossType = room.roomTypeId !== booking.roomTypeId;
  // CTA/CTD chi chan ngay MOI (keo sang ngay khac) — don giu nguyen
  // ngay den/di cu thi khong chan (han che dat sau khi don da co).
  if (!crossType && newCheckIn !== booking.checkIn) {
    const arrErr = arrivalError(restrictions, booking.ratePlanId, newCheckIn);
    if (arrErr) return fail(arrErr);
  }
  if (!crossType && newCheckOut !== booking.checkOut) {
    const depErr = departureError(restrictions, booking.ratePlanId, newCheckOut);
    if (depErr) return fail(depErr);
  }
  // STOPSYN1-20261219: keo sang dem moi ma goi dang dong ban thi chan;
  // doi phong giu nguyen ngay (dem cu) khong chan. Keo sang loai khac:
  // goi dich chua biet o day nen khong kiem tra duoc (cho goi keo kiem tra lai).
  if (!crossType) {
    const stopErr = stopSellError(restrictions, booking.ratePlanId, newCheckIn, newCheckOut, booking.checkIn, booking.checkOut);
    if (stopErr) return fail(stopErr);
  }
  // Kiem tra ton theo loai cua phong dich, khong theo loai cu cua don.
  const target = roomFits(data, room, room.roomTypeId, newCheckIn, newCheckOut, booking.id);
  if (!target.ok) return target;
  // Don nhieu phong: cac phong con lai giu nguyen phong nhung doi ngay
  // theo — kiem tra ca chung tren ngay moi (khong chi phong dich).
  const warnings = [...(target.warnings ?? [])];
  for (const n of booking.roomNumbers) {
    if (n === targetRoomNumber || n === sourceRoomNumber) continue;
    const other = data.rooms.find((rm) => rm.number === n);
    if (!other) return fail(`Không tìm thấy phòng ${n}.`);
    const c = roomFits(data, other, booking.roomTypeId, newCheckIn, newCheckOut, booking.id);
    if (!c.ok) return c;
    // CASE15FIX-20261213: canh bao chua don chi cho phong dich.
    warnings.push(...(c.warnings ?? []).filter((w) => !w.includes("chưa dọn xong")));
  }
  // CASE20FIX-20261213: ton loai phong dich + loai cu (don nhieu phong)
  // phai du, gom dong ban theo kenh va don chua gan dang giu ton.
  {
    const dataWithoutSelf: AvailabilityData = { ...data, reservations: data.reservations.filter((r) => r.id !== booking.id) };
    const totalRooms = Math.max(1, booking.roomNumbers.length);
    const neededByType = new Map<string, number>();
    if (crossType) {
      neededByType.set(room.roomTypeId, 1);
      if (totalRooms > 1) neededByType.set(booking.roomTypeId, totalRooms - 1);
    } else neededByType.set(booking.roomTypeId, totalRooms);
    for (const [typeId, needed] of neededByType) {
      const left = roomsLeftRange(dataWithoutSelf, typeId, newCheckIn, newCheckOut, booking.channelCode);
      if (left.minLeft < needed)
        return fail(`Loại phòng này đã hết đêm ${left.worstDate ? fmtDateShort(left.worstDate) : ""} — không chuyển/gia hạn vào phòng ${targetRoomNumber} được.`);
    }
  }
  // Don dai han (chi doan dau neu tach ky): phong dich phai trong ngay truoc khi nhan.
  // CASE27FIX-20261214: doi phong khi dang o thi bo qua ngay dem da qua.
  if (!roomOnlyMove && booking.isLongStay && isFirstSplitSegment(booking, data.reservations)) {
    const bufferDay = longStayBufferDay(newCheckIn);
    const movedRooms = [targetRoomNumber, ...booking.roomNumbers.filter((n) => n !== targetRoomNumber && n !== sourceRoomNumber)];
    for (const n of movedRooms) {
      const rm = data.rooms.find((x) => x.number === n);
      if (!rm) return fail(`Không tìm thấy phòng ${n}.`);
      const b = roomFits(data, rm, rm.roomTypeId, bufferDay, newCheckIn, booking.id);
      if (!b.ok) return fail(`Đơn dài hạn cần phòng ${n} trống 1 ngày trước khi nhận (${fmtDateShort(bufferDay)}) — ${b.error ?? ""}`);
    }
  }
  return pass(warnings);
}

/** Chan phong (hong / tam dong): khong duoc chan phong dang co khach trong khoang chan. */
export function validateBlock(
  reservations: Reservation[],
  roomNumber: string,
  from: string,
  to: string,
  blocks: RoomBlock[] = [],
): RuleResult {
  if (!from || !to || to < from)
    return fail("Ngày chặn chưa đúng (ngày kết thúc phải sau ngày bắt đầu).");
  const clash = reservations.find(
    (r) =>
      isActiveBooking(r) &&
      r.roomNumbers.includes(roomNumber) &&
      r.checkIn <= to &&
      from < r.checkOut,
  );
  if (clash)
    return fail(
      `Phòng ${roomNumber} đang có khách ${clash.guestName} (${fmtDateShort(clash.checkIn)} → ${fmtDateShort(clash.checkOut)}) — chuyển khách đi trước rồi chặn phòng.`,
    );
  // Phong da co lan chan trung ngay thi khong chan them nua
  // (truoc day chi kiem tra khach, khong kiem tra lan chan cu).
  const dup = blocks.find(
    (b) => b.roomNumber === roomNumber && b.from <= to && from <= b.to,
  );
  if (dup)
    return fail(
      `Phòng ${roomNumber} đã bị chặn từ ${fmtDateShort(dup.from)} đến ${fmtDateShort(dup.to)} (${dup.kind === "out_of_order" ? "Phòng hỏng" : "Tạm đóng"}: ${dup.reason}) — xoá lần chặn cũ hoặc chọn ngày khác.`,
    );
  return pass();
}

// ---------- thanh toan (DUNG SAU, khi lam buoc Payment) ----------

/** Thu tien: so tien > 0 va khong qua so con no. */
/** Kiem tra truoc khi giu phong tam: phong ton tai, ngay hop le, khong hong /
    khong co khach / khong trung giu khac trong khoang ngay giu. */
export function validateHold(
  data: AvailabilityData,
  roomNumber: string,
  from: string,
  to: string,
  excludeHoldId?: string,
): RuleResult {
  const room = data.rooms.find((r) => r.number === roomNumber);
  if (!room) return fail("Chưa chọn phòng.");
  if (room.housekeepingStatus === "out_of_order")
    return fail(`Phòng ${room.number} đang Ngừng bán — không giữ được.`);
  if (!from || !to || to < from) return fail("Ngày giữ chưa đúng (ngày cuối phải sau ngày đầu).");
  for (const d of stayDates(from, to)) {
    const blk = roomBlockOn(data.blocks, room.number, d);
    if (blk) return fail(`Phòng ${room.number} đang ${blk.kind === "out_of_order" ? "hỏng" : "tạm đóng"} (${blk.reason}) đêm ${fmtDateShort(d)} — không giữ được.`);
  }
  for (const other of data.reservations) {
    if (!isActiveBooking(other)) continue;
    if (!other.roomNumbers.includes(room.number)) continue;
    if (from < other.checkOut && other.checkIn <= to)
      return fail(
        `Phòng ${room.number} đã có khách ${other.guestName} (${fmtDateShort(other.checkIn)} → ${fmtDateShort(other.checkOut)}).`,
      );
  }
  for (const h of data.holds) {
    if (h.id === excludeHoldId) continue;
    if (h.roomNumber !== room.number) continue; // AUDIT1252: giu phong khac khong chan phong nay
    if (!isHoldLive(h)) continue;
    if (from <= h.to && h.from <= to)
      return fail(`Phòng ${room.number} đã được giữ cho ${h.guestName || "khách"} (${fmtDateShort(h.from)} → ${fmtDateShort(h.to)}).`);
  }
  return pass();
}

// FOLIOFIX4: hoan chi theo dong thu goc trong dung Folio; tien kenh va
// dong chuyen tach ky khong phai tien quay hoan truc tiep.
export function refundableOriginalPayments(items: FolioItem[], folioId: string, firstFolioId: string): { item: FolioItem; remaining: number }[] {
  const live = liveFolioItems(items);
  return live
    .filter((f) => f.kind === "payment" && f.method && f.method !== "direct_bill" && !f.transferId
      && (f.folioId ?? firstFolioId) === folioId
      && !(f.paymentSource === "channel" || (!f.paymentSource && f.label.startsWith("Kênh trả tiền"))))
    .map((item) => {
      const refunded = -live.filter((f) => f.kind === "refund" && f.originalItemId === item.id).reduce((a, f) => a + f.amount, 0);
      return { item, remaining: Math.max(0, item.amount - refunded) };
    })
    .filter((x) => x.remaining > 0);
}

export function validatePayment(amount: number, balance: number, currency?: string): RuleResult {
  if (!(amount > 0)) return fail("Số tiền thu phải lớn hơn 0.");
  if (amount > balance)
    return fail(`Chỉ còn nợ ${formatMoneyExact(balance, currency)} — không thu quá số nợ.`);
  return pass();
}

// Hoan tien (FOLIO1, kieu Cloudbeds): chi hoan trong so da thu (tru so da hoan truoc do).
export function validateRefund(amount: number, paidAmount: number, currency?: string): RuleResult {
  if (!(amount > 0)) return fail("Số tiền hoàn phải lớn hơn 0.");
  if (amount > paidAmount)
    return fail(`Chỉ đã thu ${formatMoneyExact(paidAmount, currency)} — không hoàn quá số đã thu.`);
  return pass();
}
