// SPLITFIX1 — guard doan tach, netPaidBySource, chan nhan som/huy le/gia han doan giua.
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
    return fail(`Ngày đến của đoạn này là ngày chuyển phòng chung với đoạn trước (${fmtDateShort(booking.checkIn)}) — không đổi riêng được. Muốn đổi ngày chuyển thì Gộp lại rồi tách lại, hoặc huỷ cả kỳ.`);
  if (nb.next && newCheckOut !== booking.checkOut && newCheckOut !== nb.next.checkIn)
    return fail(`Ngày đi của đoạn này là ngày chuyển phòng chung với đoạn sau (${fmtDateShort(booking.checkOut)}) — không đổi riêng được, gia hạn cũng chỉ cho đoạn cuối. Muốn đổi ngày chuyển thì Gộp lại rồi tách lại.`);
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
 *   phong ban duoc = phong cua loai - phong hong dem do
 *   da dung = phong da gan thuoc loai + 1 cho moi don chua gan cua loai
 *   kenh bi dong ban loai nay dem nay -> 0
 * Am nghia la thua (don thua ra), phai hien so am de thay ro.
 */
export function roomsLeftOn(
  data: AvailabilityData,
  roomTypeId: string,
  date: string,
  channelCode: string,
): number {
  const { rooms, reservations, blocks, invBlocks, holds } = data;
  if (inventoryBlockOn(invBlocks, channelCode, roomTypeId, date)) return 0;
  const roomsOfType = rooms.filter((r) => r.roomTypeId === roomTypeId);
  const sellable = roomsOfType.filter(
    (r) => !roomBlockOn(blocks, r.number, date, "out_of_order"),
  ).length;
  const held = roomsOfType.filter((r) => holdOn(holds, r.number, date)).length;
  let used = 0;
  for (const r of reservations) {
    if (!isActiveBooking(r)) continue;
    if (!(r.checkIn <= date && date < r.checkOut)) continue;
    const assignedInType = r.roomNumbers.filter(
      (n) => rooms.find((rm) => rm.number === n)?.roomTypeId === roomTypeId,
    ).length;
    if (assignedInType > 0) used += assignedInType;
    else if (r.roomNumbers.length === 0 && r.roomTypeId === roomTypeId) used += 1;
  }
  return sellable - held - used;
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
 *   - khong hong dem nao trong ky o (CHAN)
 *   - khong trung don khac dang giu phong do (CHAN)
 *   - phong chua don xong / tam dong: chi CANH BAO, de nguoi quyet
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
  const dates = stayDates(checkIn, checkOut);
  for (const d of dates) {
    const blk = roomBlockOn(data.blocks, room.number, d, "out_of_order");
    if (blk)
      return fail(`Phòng ${room.number} đang hỏng (${blk.reason}) đêm ${fmtDateShort(d)}.`);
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
  const oos = dates
    .map((d) => roomBlockOn(data.blocks, room.number, d, "out_of_service"))
    .find(Boolean);
  if (oos) warnings.push(`Phòng ${room.number} đang tạm đóng (${oos.reason}) trong kỳ ở.`);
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
  if (adults < 1) return fail("Phải có ít nhất 1 người lớn.");
  if (adults + children > maxOccupancy)
    return fail(`Loại phòng này tối đa ${maxOccupancy} khách, đã nhập ${adults + children} khách.`);
  return pass();
}

// ---------- gia ----------

export type PriceBreakdown = {
  perNight: { date: string; price: number | null }[];
  unpriced: string[];
  roomTotal: number;
  feesTotal: number;
  grandTotal: number;
};

/** Gia that tung dem + phu thu them khach. Dem chua co gia -> price null, vao danh sach unpriced. */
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
): PriceBreakdown {
  const dates = stayDates(checkIn, checkOut);
  const perNight = dates.map((date) => {
    const price = resolvePlanPrice(plan, date, allPlans, overrides, baseRatePeriods, currency);
    return { date, price: price === undefined ? null : price };
  });
  const unpriced = perNight.filter((n) => n.price === null).map((n) => n.date);
  const roomTotal = perNight.reduce((s, n) => s + (n.price ?? 0), 0);
  const feesTotal = extraFeesPerNight(plan, adults, children).total * dates.length;
  return { perNight, unpriced, roomTotal, feesTotal, grandTotal: roomTotal + feesTotal };
}

/** Ap gia tung dem da sua tay cua 1 don len bang gia tinh tu goi.
 * Chi doi nhung dem co trong ban do — dem moi khi gia han/doi ngay
 * van tinh theo gia goi. Gia sua phai la so >= 0, khong thi giu gia goi. */
export function applyNightlyRates(bd: PriceBreakdown, nightlyRates?: Record<string, number> | null): PriceBreakdown {
  if (!nightlyRates) return bd;
  const perNight = bd.perNight.map((n) => {
    const edited = nightlyRates[n.date];
    return { date: n.date, price: typeof edited === "number" && Number.isFinite(edited) && edited >= 0 ? edited : n.price };
  });
  const unpriced = perNight.filter((n) => n.price === null).map((n) => n.date);
  const roomTotal = perNight.reduce((s, n) => s + (n.price ?? 0), 0);
  return { perNight, unpriced, roomTotal, feesTotal: bd.feesTotal, grandTotal: roomTotal + bd.feesTotal };
}

// ---------- o toi thieu / toi da ----------

/** Han che o toi thieu / toi da theo goi gia + ngay (tu rate_prices). Khoa: `${planId}|${date}`. */
export type StayRestriction = { minStay?: number; maxStay?: number; cta?: boolean; ctd?: boolean };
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
    ),
    input.nightlyRates,
  );
  if (breakdown.unpriced.length > 0)
    return {
      ...fail(
        `Chưa có giá đêm ${breakdown.unpriced.map(fmtDateShort).join(", ")} — nhập giá ở Lịch giá rồi tạo lại đơn.`,
      ),
      breakdown,
    };
  if (breakdown.grandTotal + (input.extrasTotal ?? 0) <= 0)
    return { ...fail("Tổng đơn đang là 0₫ — kiểm tra lại giá các đêm ở Lịch giá."), breakdown };
  const stayErr = stayLengthError(input.restrictions, input.plan.id, input.checkIn, nightsBetween(input.checkIn, input.checkOut));
  if (stayErr) return { ...fail(stayErr), breakdown };
  const arrErr = arrivalError(input.restrictions, input.plan.id, input.checkIn, input.existingCheckIn);
  if (arrErr) return { ...fail(arrErr), breakdown };
  const depErr = departureError(input.restrictions, input.plan.id, input.checkOut, input.existingCheckOut);
  if (depErr) return { ...fail(depErr), breakdown };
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
  const splitErr = validateSplitDateChange(input.booking, input.checkIn, input.checkOut, input.data.reservations);
  if (!splitErr.ok) return splitErr;
  const dataWithoutSelf: AvailabilityData = {
    ...input.data,
    reservations: input.data.reservations.filter((r) => r.id !== input.booking.id),
  };
  // Buffer dai han chi cho doan dau (dem truoc doan sau khach dang o doan truoc).
  const isLongStay = !!input.isLongStay && isFirstSplitSegment(input.booking, input.data.reservations);
  return validateCreate({ ...input, data: dataWithoutSelf, isLongStay, existingCheckIn: input.booking.checkIn, existingCheckOut: input.booking.checkOut });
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

/** Goi chuan cua 1 kenh + 1 loai phong. Co mealPlan thi uu tien cung bua an (khong am tham ha goi an sang xuong chi phong); khong co thi uu tien chi phong nhu cu. */
export function standardPlanFor(allPlans: RatePlan[], channelCode: string, roomTypeId: string, mealPlan?: RatePlan["mealPlan"]): RatePlan | undefined {
  const list = allPlans.filter((p) => p.channelCode === channelCode && p.roomTypeId === roomTypeId);
  const meal = mealPlan ?? "room_only";
  return (
    list.find((p) => !p.derivedFromId && (p.mealPlan ?? "room_only") === meal) ??
    list.find((p) => (p.mealPlan ?? "room_only") === meal) ??
    list.find((p) => !p.derivedFromId && p.mealPlan === "room_only") ??
    list.find((p) => !p.derivedFromId) ??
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
  opts?: { all?: Reservation[]; currency?: string },
): RuleResult & { addedTotal?: number; blockers?: Reservation[] } {
  if (!["pending", "confirmed", "in_house"].includes(booking.status))
    return fail("Chỉ gia hạn được đơn đang chờ, đã xác nhận hoặc đang ở.");
  // Tach ky: chi doan CUOI gia han duoc (doan giua gia han se chong dem doan sau).
  const nb = splitNeighborsOf(booking, opts?.all ?? data.reservations);
  if (booking.splitStayId && !nb.known)
    return fail("Đoạn này thuộc kỳ tách nhưng chưa tải được các đoạn còn lại — tải lại trang rồi gia hạn.");
  if (nb.next)
    return fail("Đoạn này còn đoạn ở tiếp theo (tách kỳ) — chỉ gia hạn được đoạn cuối. Muốn khách ở thêm ở loại phòng này thì Gộp lại rồi tách lại, hoặc gia hạn đoạn cuối.");
  if (nightsBetween(booking.checkOut, newCheckOut) <= 0)
    return fail("Ngày đi mới phải sau ngày đi hiện tại.");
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
  );
  if (breakdown.unpriced.length > 0)
    return fail(
      `Chưa có giá đêm ${breakdown.unpriced.map(fmtDateShort).join(", ")} — nhập giá ở Lịch giá rồi gia hạn.`,
    );
  // Min/max stay tinh tren ca ky o (tu ngay den doan dau), khong rieng doan cuoi.
  const stayStart = nb.segments[0]?.checkIn ?? booking.checkIn;
  const stayErr = stayLengthError(restrictions, plan.id, stayStart, nightsBetween(stayStart, newCheckOut));
  if (stayErr) return fail(stayErr);
  const depErr = departureError(restrictions, plan.id, newCheckOut);
  if (depErr) return fail(depErr);
  if (booking.roomNumbers.length > 0) {
    for (const n of booking.roomNumbers) {
      const room = data.rooms.find((rm) => rm.number === n);
      if (!room) continue;
      const fits = roomFits(data, room, booking.roomTypeId, booking.checkOut, newCheckOut, booking.id);
      if (!fits.ok)
        return { ...fits, blockers: blockingReservations(data, n, booking.checkOut, newCheckOut, booking.id) };
    }
  } else {
    const { minLeft, worstDate } = roomsLeftRange(
      data,
      booking.roomTypeId,
      booking.checkOut,
      newCheckOut,
      channelCode,
    );
    if (minLeft < 1)
      return fail(
        `Loại phòng này đã hết đêm ${worstDate ? fmtDateShort(worstDate) : ""} — không gia hạn được.`,
      );
  }
  return { ok: true, warnings: [], addedTotal: breakdown.grandTotal };
}

// ---------- chuyen trang thai ----------

/** Nhan phong: don da xac nhan + da gan phong + phong khong hong + phong da don. Phong chua don: chan.
    Tach ky: doan khong-dau chi nhan qua Chuyen phong (opts.viaSplitMove) khi doan truoc dang o;
    nhan som rieng se lam ca 2 doan cung dang o va ket trang thai. */
export function canCheckIn(
  data: AvailabilityData,
  booking: Reservation,
  opts?: { viaSplitMove?: boolean; all?: Reservation[] },
): RuleResult {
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
  for (const n of booking.roomNumbers) {
    const room = data.rooms.find((rm) => rm.number === n);
    if (!room) continue;
    for (const d of stayDates(booking.checkIn, booking.checkOut)) {
      const blk = roomBlockOn(data.blocks, n, d, "out_of_order");
      if (blk) return fail(`Phòng ${n} đang hỏng (${blk.reason}) — đổi phòng khác rồi nhận phòng.`);
    }
    if (["dirty", "in_progress"].includes(room.housekeepingStatus))
      return fail(`Phòng ${n} chưa dọn xong — dọn phòng xong rồi nhận phòng.`);
  }
  return pass();
}

/** Tra phong: chi don dang o. Con no: chan — thu tien truoc khi tra phong. Rieng don kenh thu ho: tien do kenh no khach san, khach khong no gi o quay nen khong chan. */
export function canCheckOut(booking: Reservation, balance?: number, channelDue?: number, all?: Reservation[]): RuleResult {
  if (booking.status !== "in_house") return fail("Chỉ trả phòng được đơn đang ở.");
  if (all && splitNeighborsOf(booking, all).next)
    return fail("Khách còn đoạn ở tiếp theo (tách kỳ) — vào trang chi tiết đơn để Chuyển phòng, không trả phòng ở đây.");
  const due = balance ?? (booking.totalAmount - booking.paidAmount - (booking.transferredAmount ?? 0));
  if (due <= 0) return pass();
  if (booking.paymentCollector !== "channel_collect")
    return fail(`Khách còn nợ ${due.toLocaleString("vi-VN")}₫ — thu tiền trước khi trả phòng.`);
  // Don kenh thu ho: tach ro no kenh (tien phong) / no khach (dich vu them) de bao dung viec can lam.
  const chDue = Math.max(0, channelDue ?? due);
  const guestDue = Math.max(0, due - chDue);
  const vnd = (n: number) => `${n.toLocaleString("vi-VN")}₫`;
  if (chDue > 0 && guestDue > 0)
    return fail(`Kênh còn nợ ${vnd(chDue)} tiền phòng, khách còn nợ ${vnd(guestDue)} tiền dịch vụ — ghi tiền kênh trả / chuyển sang phải thu và thu tiền dịch vụ trước khi trả phòng.`);
  if (guestDue > 0)
    return fail(`Khách còn nợ ${vnd(guestDue)} tiền dịch vụ — thu tiền trước khi trả phòng.`);
  return fail(`Kênh còn nợ ${vnd(chDue)} — ghi tiền kênh trả hoặc chuyển sang phải thu trước khi trả phòng.`);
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
): { taxAmount: number; taxCode: string | null } {
  const ids = new Set(productAssignments.filter((p) => p.productCode === productCode).map((p) => p.taxId));
  const applicable = taxes.filter((t) => t.active && t.amountType === "percent" && t.category === "exclusive" && ids.has(t.id));
  if (applicable.length === 0) return { taxAmount: 0, taxCode: null };
  const total = applicable.reduce((sum, t) => sum + Math.round((amount * t.amount) / 100), 0);
  return { taxAmount: total, taxCode: applicable.map((t) => t.code).join("+") };
}

// VAT dich vu da luu tren dong (FIN2) — chi dong dich vu (khong phai tien
// phong / doanh thu phong: 2 loai nay chi tach VAT8, khong cong them).
// Dong cu (taxAmount NULL, truoc FIN2) -> 0. Dong da huy khong tinh.
export function folioServiceVatTotal(items: FolioItem[]): number {
  return liveFolioItems(items)
    .filter((f) => !f.method && f.kind !== "room" && f.kind !== "room_revenue")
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
}): TaxLines {
  const incRate = roomVatRateOf(opts.booking);
  const excRate = roomExclusiveVatRateOf(opts.booking);
  const storedRoom = new Map<string, FolioItem>();
  for (const f of liveFolioItems(opts.items))
    if (f.kind === "room" && !storedRoom.has(f.date)) storedRoom.set(f.date, f);
  let vatInclusive = 0;
  let roomExclusive = 0;
  let roomTotal = 0;
  for (const n of opts.nightlyPrices) {
    if (n.price == null) continue;
    roomTotal += n.price;
    const stored = storedRoom.get(n.date);
    if (stored) {
      // Dem da chot: VAT lay tu so da luu — khong tinh lai khi thue doi.
      vatInclusive += stored.taxAmount ?? Math.round((stored.amount * incRate) / (100 + incRate));
      roomExclusive += Math.round((stored.amount * excRate) / 100);
    } else {
      vatInclusive += Math.round((n.price * incRate) / (100 + incRate));
      roomExclusive += Math.round((n.price * excRate) / 100);
    }
  }
  // Doanh thu phong them tay: VAT8 tach ra da luu tren dong (dong cu -> 8/108).
  for (const f of liveFolioItems(opts.items).filter((x) => !x.method && x.kind === "room_revenue"))
    vatInclusive += f.taxAmount ?? Math.round((f.amount * incRate) / (100 + incRate));
  const vatService = folioServiceVatTotal(opts.items);
  return { vatInclusive, vatInclusiveNet: roomTotal - vatInclusive, vatService, roomExclusive, roomTotal };
}

// Tong phai tra cua don (ham chung): tien phong + dich vu + VAT dich vu
// + thue cong them tren phong. VAT goc trong gia (VAT8) KHONG cong them.
export function folioTotalsWithTax(
  booking: Reservation,
  items: FolioItem[],
  nightlyPrices: { date: string; price: number | null }[],
): { totalDue: number; tax: TaxLines } {
  const tax = computeTaxLines({ booking, items, nightlyPrices });
  const totalDue = booking.totalAmount + folioExtrasTotal(items) + tax.vatService + tax.roomExclusive;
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
}): { vat8: number; vat10: number } {
  const incRate = roomVatRateOf(opts.booking);
  const storedRoom = new Map<string, FolioItem>();
  for (const f of liveFolioItems(opts.selectedItems))
    if (f.kind === "room" && !storedRoom.has(f.date)) storedRoom.set(f.date, f);
  let vat8 = 0;
  for (const n of opts.selectedRoomNights) {
    if (n.price == null) continue;
    const stored = storedRoom.get(n.date);
    vat8 += stored
      ? stored.taxAmount ?? Math.round((stored.amount * incRate) / (100 + incRate))
      : Math.round((n.price * incRate) / (100 + incRate));
  }
  for (const f of liveFolioItems(opts.selectedItems).filter((x) => !x.method && x.kind === "room_revenue"))
    vat8 += f.taxAmount ?? Math.round((f.amount * incRate) / (100 + incRate));
  const vat10 = folioServiceVatTotal(opts.selectedItems);
  return { vat8, vat10 };
}

// Tai bang thue + bang gan cua khach san (dung chung cho wizard / dat
// online / keo don kenh). Bang nao chua co (chua chay SQL FIN2) thi
// loaded = false va dung gia tri mac dinh — khong bao gio nem loi.
// Neu bang da co nhung trong (admin xoa het thue) thi loaded = true
// va danh sach trong la that — khong tu phuc hoi thue seed.
export async function loadTaxTables(hotelId: string): Promise<{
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
      supabase.from("taxes_fees").select("*").eq("hotel_id", hotelId),
      supabase.from("reservation_source_taxes").select("*").eq("hotel_id", hotelId),
      supabase.from("product_taxes").select("*").eq("hotel_id", hotelId),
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
  return liveFolioItems(items).filter((f) => f.method && f.label.startsWith("Kênh trả tiền")).reduce((a, f) => a + f.amount, 0);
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

/** Thue cong them tren tien phong cua 1 don (tu snapshot): tinh tung dem neu co gia tung dem da chot, khong thi tren tong tien phong. Seed = 0. */
export function roomExclusiveAmount(booking: Reservation): number {
  const rate = roomExclusiveVatRateOf(booking);
  if (rate <= 0) return 0;
  const nightly = booking.nightlyRates
    ? Object.entries(booking.nightlyRates).filter(([d, v]) => booking.checkIn <= d && d < booking.checkOut && typeof v === "number" && v >= 0)
    : [];
  if (nightly.length > 0 && nightly.length >= nightsBetween(booking.checkIn, booking.checkOut))
    return nightly.reduce((a, [, v]) => a + Math.round((v * rate) / 100), 0);
  return Math.round((booking.totalAmount * rate) / 100);
}

/**
 * Tien khach tra that tai quay (don kenh thu ho): cong truc tiep cac dong
 * thu tien khong phai tien kenh, tru cac dong hoan (amount dong hoan luu
 * am nen cong truc tiep). Khong suy ra tu paidAmount vi tien kenh dong
 * bo tu Channex co the vao paidAmount ma khong de lai dong folio.
 */
export function counterPaidAmount(items: FolioItem[]): number {
  const live = liveFolioItems(items);
  const paid = live.filter((f) => f.kind === "payment" && !f.label.startsWith("Kênh trả tiền")).reduce((a, f) => a + f.amount, 0);
  const refunded = live.filter((f) => f.kind === "refund" && !f.label.startsWith("Kênh trả tiền")).reduce((a, f) => a + f.amount, 0);
  return Math.max(0, paid + refunded);
}

/**
 * So tien chuyen sang phai thu duoc (kieu Cloudbeds): phan tien phong
 * kenh chua tra, khong vuot so con no tren folio. Chi don kenh thu ho;
 * tien dich vu khach dung them khong chuyen (khach tra o quay).
 */
export function transferableAmount(booking: Reservation, items: FolioItem[], transferred: number): number {
  if (booking.paymentCollector !== "channel_collect") return 0;
  const extras = folioExtrasTotal(items);
  const balance = booking.totalAmount + extras - booking.paidAmount - transferred;
  const channelUnpaid = booking.totalAmount + folioRoomRevenueTotal(items) - channelPaidAmount(items);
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
  const fits = roomFits(data, room, typeId ?? booking.roomTypeId, booking.checkIn, booking.checkOut, booking.id);
  if (!fits.ok) return fits;
  if (booking.isLongStay && isFirstSplitSegment(booking, data.reservations)) {
    const bufferDay = longStayBufferDay(booking.checkIn);
    const buffer = roomFits(data, room, typeId ?? booking.roomTypeId, bufferDay, booking.checkIn, booking.id);
    if (!buffer.ok) return fail(`Đơn dài hạn cần phòng ${room.number} trống 1 ngày trước khi nhận (${fmtDateShort(bufferDay)}) — ${buffer.error ?? ""}`);
  }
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
): RuleResult {
  if (["checked_out", "cancelled", "no_show"].includes(booking.status))
    return fail("Không kéo được đơn đã trả phòng / đã huỷ / khách không đến.");
  if (nightsBetween(newCheckIn, newCheckOut) <= 0) return fail("Ngày đi phải sau ngày đến.");
  if (isPastDate(newCheckIn, today)) return fail("Không kéo đơn về ngày quá khứ.");
  // Don dang o: khach da nhan phong roi nen khong doi duoc ngay den
  // (chi doi phong duoc) — keo ngay den di thi phong cu hien trong
  // trong khi khach van dang o do.
  if (booking.status === "in_house" && newCheckIn !== booking.checkIn)
    return fail("Đơn đang ở không đổi được ngày đến — chỉ đổi phòng được.");
  const nightErr = channelNightChangeError(booking, newCheckIn, newCheckOut);
  if (!nightErr.ok) return nightErr;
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
  // Kiem tra ton theo loai cua phong dich, khong theo loai cu cua don.
  const target = roomFits(data, room, room.roomTypeId, newCheckIn, newCheckOut, booking.id);
  if (!target.ok) return target;
  // Don nhieu phong: cac phong con lai giu nguyen phong nhung doi ngay
  // theo — kiem tra ca chung tren ngay moi (khong chi phong dich).
  const warnings = [...(target.warnings ?? [])];
  for (const n of booking.roomNumbers) {
    if (n === targetRoomNumber) continue;
    const other = data.rooms.find((rm) => rm.number === n);
    if (!other) return fail(`Không tìm thấy phòng ${n}.`);
    const c = roomFits(data, other, booking.roomTypeId, newCheckIn, newCheckOut, booking.id);
    if (!c.ok) return c;
    warnings.push(...(c.warnings ?? []));
  }
  // Don dai han (chi doan dau neu tach ky): phong dich phai trong ngay truoc khi nhan.
  if (booking.isLongStay && isFirstSplitSegment(booking, data.reservations)) {
    const bufferDay = longStayBufferDay(newCheckIn);
    const movedRooms = [targetRoomNumber, ...booking.roomNumbers.filter((n) => n !== targetRoomNumber)];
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
  if (!from || !to || to < from) return fail("Ngày giữ chưa đúng (ngày cuối phải sau ngày đầu).");
  for (const d of stayDates(from, to)) {
    const blk = roomBlockOn(data.blocks, room.number, d, "out_of_order");
    if (blk) return fail(`Phòng ${room.number} đang hỏng (${blk.reason}) đêm ${fmtDateShort(d)} — không giữ được.`);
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
    if (!isHoldLive(h)) continue;
    if (from <= h.to && h.from <= to)
      return fail(`Phòng ${room.number} đã được giữ cho ${h.guestName || "khách"} (${fmtDateShort(h.from)} → ${fmtDateShort(h.to)}).`);
  }
  return pass();
}

export function validatePayment(amount: number, balance: number): RuleResult {
  if (!(amount > 0)) return fail("Số tiền thu phải lớn hơn 0.");
  if (amount > balance)
    return fail(`Chỉ còn nợ ${balance.toLocaleString("vi-VN")}₫ — không thu quá số nợ.`);
  return pass();
}

// Hoan tien (FOLIO1, kieu Cloudbeds): chi hoan trong so da thu (tru so da hoan truoc do).
export function validateRefund(amount: number, paidAmount: number): RuleResult {
  if (!(amount > 0)) return fail("Số tiền hoàn phải lớn hơn 0.");
  if (amount > paidAmount)
    return fail(`Chỉ đã thu ${paidAmount.toLocaleString("vi-VN")}₫ — không hoàn quá số đã thu.`);
  return pass();
}
