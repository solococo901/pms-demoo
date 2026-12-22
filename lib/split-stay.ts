// AUDIT1253-20261222 — dong bo tien moi man hinh lien doi (quy tac Vos 2026-12-22).
// AUDIT1236-20261222 — gop doan: dem doan sau ap gia goi doan truoc, khong nhan ti le gia doan sau.
// CURR3-20261218 — chia tien tach ky + thong bao theo tien te khach san.
// FREEZE2-20261217 — Split Cloudbeds co ban: Quick Edit moi cua, Override, tra toan ky khong huy doan sau.
// QUICKEDIT4-20261217 — xuat gia da chot tung dem cho Quick Edit mot lan luu.
// REG40FIX-20261216 — doan dang o tra phong toan ky o chi tiet.
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE37FIX-20261215 — tien phong cho ghi khong khoa gia tach ky.
// CASE24FIX-20261213 — so du doan gom thue cong them tren doanh thu phong.
// CASE35FIX5-20261215 — Cloudbeds OTA: don kenh khong doi loai/tach trong PMS.
// CASE35FIX4-20261215 — Base/OTA only: doan sau theo goi cung kenh/loai; dang o khoa goi.
// SPLITFIX1 — lib/split-stay.ts (tach ky o + gop lai, kieu Cloudbeds)
// 1 ky o chia thanh nhieu doan noi ngay nhau, moi doan la 1 don rieng
// chung split_stay_id. Gia da chot snapshot tung dem (khong tinh lai
// theo gia goi hien tai); tien da thu chia theo tong phai thu day du
// cua doan 1, giu nguyen nguon tien kenh / tien quay (B4).

import { extraFeesPerNight, type BaseRatePeriod, type FolioItem, type Invoice, type RatePlan, type Reservation, type RoomType } from "@/lib/mock-data";
import {
  arrivalError,
  canEdit,
  departureError,
  folioExtrasTotal,
  folioServiceVatTotal,
  liveFolioItems,
  netPaidBySource,
  paymentBreakdown,
  nightsBetween,
  priceBreakdown,
  roomExclusiveAmountWithItems,
  roomFits,
  roomsLeftRange,
  channelRoomTypeChangeError,
  isTrueChannelBooking,
  splitNeighborsOf,
  stayLengthError,
  terminalFolioTotals,
  type AvailabilityData,
  type PriceBreakdown,
  type RuleResult,
  type StayRestrictions,
} from "@/lib/booking-rules";
import { stayDates } from "@/lib/channex-outbox";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218

const pass = (warnings: string[] = []): RuleResult => ({ ok: true, warnings });
const fail = (error: string): RuleResult => ({ ok: false, error, warnings: [] });
const fmtDateShort = (iso: string): string => iso.split("-").reverse().join("/");
const fmtMoney = (n: number, currency?: string): string => formatMoneyExact(n, currency);
const addDaysStr = (s: string, n: number): string => {
  const d = new Date(s + "T12:00:00");
  d.setDate(d.getDate() + n);
  const p = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export type SplitMode = "override" | "charge";

// Don kenh (OTA giu don): co ma Channex hoac kenh OTA — khong tach o PMS.
const OTA_CHANNEL_CODES = new Set(["agoda", "booking_com", "booking-com", "expedia", "airbnb", "ctrip"]);
export function isChannelBooking(r: Reservation): boolean {
  return !!r.channexBookingId || OTA_CHANNEL_CODES.has(r.channelCode);
}

// CASE35FIX4-20261215: co so chi co goi Base va goi OTA theo kenh.
// Goi ap dung doan sau = goi cung kenh + loai phong doan sau; gia tinh
// rieng khoang ngay doan sau trong splitPricing. Khong xet an sang/policy.
export function applicablePlansForSplit(allPlans: RatePlan[], originalPlan: RatePlan, newRoomTypeId: string): RatePlan[] {
  return allPlans.filter((p) => p.channelCode === originalPlan.channelCode && p.roomTypeId === newRoomTypeId);
}
export function equivalentPlanFor(allPlans: RatePlan[], originalPlan: RatePlan, newRoomTypeId: string): RatePlan | undefined {
  // AUDIT1253: cung thu tu chon goi chuan voi wizard/Lich gia (standardPlanFor):
  // cung bua an truoc, roi room_only, roi goi khong ke thua — Quick Edit khong
  // duoc chon khac goi wizard da dung khi co nhieu goi cung kenh/loai.
  const list = applicablePlansForSplit(allPlans, originalPlan, newRoomTypeId);
  const meal = originalPlan.mealPlan ?? "room_only";
  return (
    list.find((p) => !p.derivedFromId && (p.mealPlan ?? "room_only") === meal) ??
    list.find((p) => (p.mealPlan ?? "room_only") === meal) ??
    list.find((p) => !p.derivedFromId && p.mealPlan === "room_only") ??
    list.find((p) => !p.derivedFromId) ??
    list.find((p) => p.derivedFromId) ??
    list[0]
  );
}

// Ngay tach som nhat / muon nhat cho phep (de khoa o chon ngay).
export function minSplitDate(booking: Reservation, businessDate: string | null, today: string): string {
  const inside = addDaysStr(booking.checkIn, 1);
  if (booking.status !== "in_house") return inside;
  const floor = businessDate ?? today;
  return inside > floor ? inside : floor;
}
export function maxSplitDate(booking: Reservation): string {
  return addDaysStr(booking.checkOut, -1);
}

// ---------- gia da chot tung dem (S11) ----------

// Gia phong tung dem DA CHOT cua 1 don: dem da ghi so (folio kind room)
// va dem sua tay (nightlyRates) giu nguyen; dem con lai chia phan tien
// phong con thieu cua totalAmount theo ti le gia goi hien tai, nen
// tong luon bang totalAmount du gia goi da doi sau luc dat.
export function bookedNightlyRoomPrices(opts: {
  booking: Reservation;
  plan: RatePlan;
  allPlans: RatePlan[];
  overrides?: Record<string, number>;
  baseRatePeriods?: BaseRatePeriod[];
  folioItems?: FolioItem[];
  currency?: string;
}): { perNight: { date: string; price: number | null }[]; feesPerNight: number; preserved: boolean } {
  const { booking, plan } = opts;
  const dates = stayDates(booking.checkIn, booking.checkOut);
  const feesPerNight = extraFeesPerNight(plan, booking.adults ?? booking.guests, booking.children ?? 0).total;
  const current = priceBreakdown(plan, opts.allPlans, booking.checkIn, booking.checkOut, booking.adults ?? booking.guests, booking.children ?? 0, opts.overrides, opts.baseRatePeriods, opts.currency);
  const posted = new Map<string, number>();
  for (const f of liveFolioItems(opts.folioItems ?? []))
    if (f.reservationId === booking.id && f.kind === "room" && f.postedAt && !f.method) // CASE37FIX-20261215
      posted.set(f.date, (posted.get(f.date) ?? 0) + f.amount);
  const known = new Map<string, number>();
  for (const d of dates) {
    if (posted.has(d)) known.set(d, posted.get(d) as number);
    else {
      const manual = booking.nightlyRates?.[d];
      if (typeof manual === "number" && Number.isFinite(manual) && manual >= 0) known.set(d, manual);
    }
  }
  const targetRoom = booking.totalAmount - feesPerNight * dates.length;
  const knownSum = [...known.values()].reduce((a, b) => a + b, 0);
  const unknown = current.perNight.filter((n) => !known.has(n.date));
  const unknownCurrent = unknown.reduce((a, n) => a + (n.price ?? 0), 0);
  const residual = targetRoom - knownSum;
  const prices = new Map<string, number | null>(known);
  let preserved = true;
  if (unknown.length === 0) {
    preserved = knownSum === targetRoom;
  } else if (unknownCurrent > 0 && residual >= 0) {
    let assigned = 0;
    unknown.forEach((n, i) => {
      const v = i === unknown.length - 1 ? roundMoney(residual - assigned, opts.currency) : roundMoney(((n.price ?? 0) * residual) / unknownCurrent, opts.currency);
      prices.set(n.date, v);
      assigned += v;
    });
  } else if (residual >= 0) {
    // Dem chua co gia goi: chia deu phan con thieu (van giu tong da chot).
    let assigned = 0;
    unknown.forEach((n, i) => {
      const v = i === unknown.length - 1 ? roundMoney(residual - assigned, opts.currency) : roundMoney(residual / unknown.length, opts.currency);
      prices.set(n.date, v);
      assigned += v;
    });
  } else {
    // Dem da ghi so/sua tay da vuot tong don (du lieu lech): giu dem da
    // chot, dem con lai 0 — khong bia gia am, preserved = false de bao.
    preserved = false;
    for (const n of unknown) prices.set(n.date, 0);
  }
  return { perNight: dates.map((date) => ({ date, price: prices.get(date) ?? null })), feesPerNight, preserved };
}

const breakdownFrom = (perNight: { date: string; price: number | null }[], feesPerNight: number): PriceBreakdown => {
  const roomTotal = perNight.reduce((a, n) => a + (n.price ?? 0), 0);
  const feesTotal = feesPerNight * perNight.length;
  return { perNight, unpriced: perNight.filter((n) => n.price === null).map((n) => n.date), roomTotal, feesTotal, grandTotal: roomTotal + feesTotal };
};
const nightlyRecord = (bd: PriceBreakdown, feeDeltaPerNight = 0): Record<string, number> =>
  Object.fromEntries(bd.perNight.filter((n) => n.price !== null).map((n) => [n.date, (n.price as number) + feeDeltaPerNight]));

export type SplitPricing = {
  seg1: PriceBreakdown;
  seg2Charge: PriceBreakdown;
  seg2Override: PriceBreakdown;
  seg1Total: number;
  seg2TotalCharge: number;
  seg2TotalOverride: number;
  // Snapshot gia tung dem PHAI luu vao nightly_rates cua tung doan:
  // mo sua don sau nay tong khong nhay du gia goi doi. Override da
  // bu chenh phi khach phu giua goi cu va goi moi (goi luu la goi moi).
  seg1NightlyRates: Record<string, number>;
  seg2ChargeNightlyRates: Record<string, number>;
  seg2OverrideNightlyRates: Record<string, number>;
  bookedTotalPreserved: boolean; // seg1 + seg2Override == totalAmount cu
};

// Gia 2 doan: doan 1 + Override theo gia DA CHOT cua don goc (tong
// khong doi du gia goi hien tai da doi); +tien theo gia goi loai moi
// hien tai roi snapshot lai. Phi khach phu: doan 1/Override theo goi
// cu, +tien theo goi moi (khop goi se luu cho doan 2).
export function splitPricing(opts: {
  booking: Reservation;
  splitDate: string;
  plan: RatePlan;
  newPlan: RatePlan;
  allPlans: RatePlan[];
  overrides?: Record<string, number>;
  baseRatePeriods?: BaseRatePeriod[];
  folioItems?: FolioItem[];
  currency?: string;
}): SplitPricing {
  const { booking, splitDate, plan, newPlan, allPlans, overrides, baseRatePeriods } = opts;
  const adults = booking.adults ?? booking.guests;
  const children = booking.children ?? 0;
  const booked = bookedNightlyRoomPrices({ booking, plan, allPlans, overrides, baseRatePeriods, folioItems: opts.folioItems, currency: opts.currency });
  // Ca 2 doan theo gia DA CHOT tung dem cua don goc (khong tinh lai
  // doan 1 theo gia goi hom nay — gia goi doi sau luc dat khong duoc
  // lam nhay tien doan 1 va day doan 2 Override xuong am).
  const seg1PerNight = booked.perNight.filter((n) => n.date < splitDate);
  const seg1 = breakdownFrom(seg1PerNight, booked.feesPerNight);
  const seg2PerNight = booked.perNight.filter((n) => n.date >= splitDate);
  const seg2Override = breakdownFrom(seg2PerNight, booked.feesPerNight);
  const seg2Charge = priceBreakdown(newPlan, allPlans, splitDate, booking.checkOut, adults, children, overrides, baseRatePeriods, opts.currency);
  const newFees = extraFeesPerNight(newPlan, adults, children).total;
  return {
    seg1,
    seg2Charge,
    seg2Override,
    seg1Total: seg1.grandTotal,
    seg2TotalCharge: seg2Charge.grandTotal,
    seg2TotalOverride: seg2Override.grandTotal,
    seg1NightlyRates: nightlyRecord(seg1),
    seg2ChargeNightlyRates: nightlyRecord(seg2Charge),
    seg2OverrideNightlyRates: nightlyRecord(seg2Override, booked.feesPerNight - newFees),
    bookedTotalPreserved: booked.preserved && seg1.grandTotal + seg2Override.grandTotal === booking.totalAmount,
  };
}

// ---------- hoa don chan tach/gop (S6) ----------

export type InvoiceLike = Pick<Invoice, "id" | "reservationId" | "status" | "kind" | "lines"> & { number?: string };

/** Hoa don hieu luc phu cac dem tu fromDate tro di cua don nay (null = khong chan).
    Khong co lines thi coi nhu phu ca ky (chan cho chac). */
export function activeInvoiceBlock(
  reservationId: string,
  fromDate: string,
  invoices?: InvoiceLike[],
  folioItems?: FolioItem[],
): string | null {
  for (const inv of invoices ?? []) {
    if (inv.reservationId !== reservationId || inv.status === "voided" || inv.kind === "credit_note") continue;
    const covers = !inv.lines || inv.lines.length === 0 || inv.lines.some((l) => l.serviceDate >= fromDate);
    if (covers)
      return `Đơn đã xuất hoá đơn ${inv.number ?? inv.id} phủ các đêm từ ${fmtDateShort(fromDate)} — huỷ hoá đơn đó trước rồi mới tách/gộp, tránh xuất trùng cùng 1 đêm.`;
  }
  const locked = liveFolioItems(folioItems ?? []).find(
    (f) => f.reservationId === reservationId && f.invoiceId && f.date >= fromDate,
  );
  if (locked)
    return `Dòng folio đêm ${fmtDateShort(locked.date)} đã xuất hoá đơn — huỷ hoá đơn đó trước rồi mới tách/gộp, tránh xuất trùng cùng 1 đêm.`;
  return null;
}

export type SplitInput = {
  data: AvailabilityData;
  booking: Reservation;
  splitDate: string;
  newRoomTypeId: string;
  roomTypes: RoomType[];
  plan: RatePlan | undefined;
  newPlan: RatePlan | undefined;
  allPlans: RatePlan[];
  overrides?: Record<string, number>;
  baseRatePeriods?: BaseRatePeriod[];
  restrictions?: StayRestrictions;
  businessDate: string | null;
  today: string;
  invoices?: InvoiceLike[];
  folioItems?: FolioItem[];
  currency?: string;
};

// Kiem tra tach ky truoc khi luu (dung chung — khong man hinh nao tu kiem).
export function validateSplit(input: SplitInput): RuleResult & { pricing?: SplitPricing } {
  const { booking, splitDate } = input;
  const editable = canEdit(booking);
  if (!editable.ok) return editable;
  if (isTrueChannelBooking(booking)) {
    const typeErr = channelRoomTypeChangeError(booking, input.newRoomTypeId);
    if (!typeErr.ok) return typeErr;
    return fail(`Đơn kênh không tách kỳ trong PMS được. Hãy sửa kỳ ở/loại phòng trên extranet OTA hoặc để khách sửa trên cổng khách của kênh, rồi kéo revision về PMS; giá lấy theo revision của kênh. Trong PMS chỉ gán/đổi phòng vật lý cùng loại phòng.`);
  }
  if (booking.roomNumbers.length > 1)
    return fail("Đơn nhiều phòng chưa tách kỳ được — mỗi phòng cần là 1 đơn riêng rồi tách từng đơn.");
  const newType = input.roomTypes.find((t) => t.id === input.newRoomTypeId);
  if (!newType) return fail("Chưa chọn loại phòng cho đoạn 2.");
  if (newType.active === false) return fail(`Loại phòng ${newType.name} đang ngừng bán — chọn loại phòng khác.`);
  const adults = booking.adults ?? booking.guests;
  const children = booking.children ?? 0;
  if (adults + children > newType.maxOccupancy)
    return fail(`Loại phòng ${newType.name} tối đa ${newType.maxOccupancy} khách, đơn này ${adults + children} khách — không chuyển sang được.`);
  if (newType.maxAdults != null && adults > newType.maxAdults)
    return fail(`Loại phòng ${newType.name} tối đa ${newType.maxAdults} người lớn, đơn này ${adults} người lớn — không chuyển sang được.`);
  if (newType.maxChildren != null && children > newType.maxChildren)
    return fail(`Loại phòng ${newType.name} tối đa ${newType.maxChildren} trẻ em, đơn này ${children} trẻ em — không chuyển sang được.`);
  if (!splitDate || splitDate <= booking.checkIn)
    return fail(`Ngày tách phải sau ngày đến ${fmtDateShort(booking.checkIn)} — đoạn 1 cần ít nhất 1 đêm.`);
  if (splitDate >= booking.checkOut)
    return fail(`Ngày tách phải trước ngày đi ${fmtDateShort(booking.checkOut)} — đoạn 2 cần ít nhất 1 đêm.`);
  const minDate = minSplitDate(booking, input.businessDate, input.today);
  if (splitDate < minDate)
    return fail(`Ngày tách ${fmtDateShort(splitDate)} đã qua / đã chốt kiểm đêm — chọn từ ${fmtDateShort(minDate)} trở đi.`);
  if (!input.plan) return fail("Không tìm thấy gói giá của đơn này — không tính được tiền 2 đoạn.");
  if (!input.newPlan)
    return fail(`Kênh này chưa có gói giá cho loại phòng ${newType.name} — tạo gói giá ở Kênh bán rồi tách lại.`);
  const invoiceBlock = activeInvoiceBlock(booking.id, splitDate, input.invoices, input.folioItems);
  if (invoiceBlock) return fail(invoiceBlock);
  // Ton doan 2: tru chinh don dang tach (doan 1 khong chiem dem doan 2).
  const dataWithoutSelf: AvailabilityData = {
    ...input.data,
    reservations: input.data.reservations.filter((r) => r.id !== booking.id),
  };
  const { minLeft, worstDate } = roomsLeftRange(dataWithoutSelf, input.newRoomTypeId, splitDate, booking.checkOut, booking.channelCode);
  // CASE35FIX4-20261215: doan sau theo goi Base/OTA cung kenh + loai
  // phong, tinh rieng khoang ngay doan sau. Dang o: khoa goi, tach
  // chi de doi loai phong; giam/phat sinh dung Folio.
  if (input.newPlan.channelCode !== input.plan.channelCode || input.newPlan.roomTypeId !== input.newRoomTypeId)
    return fail("Gói đoạn 2 không áp dụng cho kênh/loại phòng đã chọn — chọn lại gói đoạn 2.");
  if (booking.status === "in_house" && input.newRoomTypeId === booking.roomTypeId)
    return fail("Gói giá đã khoá sau khi nhận phòng — tách kỳ chỉ để đổi phòng/loại phòng, không đổi gói giá. Giảm giá dùng Điều chỉnh (Adjustment), phát sinh dùng Thêm sản phẩm/dịch vụ và Thu tiền (Add Payment) trong Folio.");
  if (minLeft < 1)
    return fail(`Loại phòng ${newType.name} đã hết đêm ${worstDate ? fmtDateShort(worstDate) : ""} — không tách sang loại này được.`);
  const arrErr = arrivalError(input.restrictions, input.newPlan.id, splitDate);
  if (arrErr) return fail(arrErr);
  const depErr = departureError(input.restrictions, input.newPlan.id, booking.checkOut, booking.checkOut);
  if (depErr) return fail(depErr);
  // Min/max stay tren ca ky o (tu ngay den doan dau neu da tach truoc do).
  const stayStart = splitNeighborsOf(booking, input.data.reservations).segments[0]?.checkIn ?? booking.checkIn;
  const stayErr = stayLengthError(input.restrictions, input.newPlan.id, splitDate, nightsBetween(stayStart, booking.checkOut));
  if (stayErr) return fail(stayErr);
  const pricing = splitPricing({
    booking,
    splitDate,
    plan: input.plan,
    newPlan: input.newPlan,
    allPlans: input.allPlans,
    overrides: input.overrides,
    baseRatePeriods: input.baseRatePeriods,
    folioItems: input.folioItems,
    currency: input.currency,
  });
  // Override theo gia da chot luon co gia; +tien thieu gia thi man hinh chan rieng theo mode da chon.
  if (pricing.seg2Charge.unpriced.length > 0 && pricing.seg2Override.unpriced.length > 0)
    return { ...fail(`Chưa có giá đêm ${pricing.seg2Charge.unpriced.map(fmtDateShort).join(", ")} của đoạn 2 — nhập giá ở Lịch giá rồi tách lại.`), pricing };
  const warnings: string[] = [];
  if (booking.groupId) warnings.push("Đơn này thuộc đơn nhóm nhiều phòng — đoạn 2 phải giữ nguyên mã nhóm để tổng cả nhóm không thiếu tiền đoạn 2.");
  if (!pricing.bookedTotalPreserved) warnings.push("Giá các đêm đã ghi sổ/sửa tay đang lệch tổng đơn — kiểm tra lại folio trước khi tách, tổng Override có thể không bằng tổng cũ.");
  return { ...pass(warnings), pricing };
}

// ---------- chia tien da thu (S9) ----------

export type PaymentAllocation = {
  seg1Paid: number;
  seg2Paid: number;
  movedChannel: number;
  movedCounter: number;
  movedTotal: number;
  seg1Receivable: number; // tong phai thu day du cua doan 1 (phong + dich vu + VAT + thue cong them - da chuyen AR)
  channelPaid: number; // tien kenh rong (gom tien khong co dong folio)
  counterPaid: number; // tien quay rong (da tru hoan tien)
  unattributedPaid: number;
};

// Tien da thu bu doan 1 truoc theo TONG PHAI THU DAY DU cua doan 1
// (khong chi tien phong: dich vu/VAT o lai doan 1 thi tien bu cho
// chung cung o lai), thua chuyen sang doan 2. Tien kenh bu doan 1
// truoc tien quay de tien quay (hoan duoc) theo khach sang doan cuoi.
// items = toan bo folio cua don goc; thieu opts thi tu suy dich vu +
// VAT dich vu tu items. transferredAmount (AR) da tru khoi phai thu
// tien mat; writtenOffAmount la phan trong transferredAmount, khong tru 2 lan.
export function allocateSplitPayment(opts: {
  paidAmount: number;
  seg1Total: number;
  items: FolioItem[];
  seg1Receivable?: number;
  extrasTotal?: number;
  serviceVatTotal?: number;
  roomExclusiveTotal?: number;
  transferredAmount?: number;
  booking?: Reservation;
}): PaymentAllocation {
  const paid = Math.max(0, opts.paidAmount);
  const transferred = opts.transferredAmount ?? opts.booking?.transferredAmount ?? 0;
  const seg1Receivable = Math.max(
    0,
    opts.seg1Receivable ??
      opts.seg1Total +
        (opts.extrasTotal ?? folioExtrasTotal(opts.items)) +
        (opts.serviceVatTotal ?? folioServiceVatTotal(opts.items)) +
        (opts.roomExclusiveTotal ?? 0) -
        transferred,
  );
  const seg1Paid = Math.min(paid, seg1Receivable);
  const seg2Paid = paid - seg1Paid;
  const source = netPaidBySource(opts.items, paid);
  const channelPaid = source.channel + source.unattributed; // khong co dong folio != tien quay (B4)
  const channelKept = Math.min(channelPaid, seg1Paid);
  const movedChannel = Math.min(Math.max(0, channelPaid - channelKept), seg2Paid);
  const movedCounter = seg2Paid - movedChannel;
  return {
    seg1Paid,
    seg2Paid,
    movedChannel,
    movedCounter,
    movedTotal: seg2Paid,
    seg1Receivable,
    channelPaid,
    counterPaid: source.counter,
    unattributedPaid: source.unattributed,
  };
}

// Folio dang giu nhieu tien thu nhat (dong chuyen tien ra dat o folio do).
export function dominantPaymentFolioId(items: FolioItem[]): string | null {
  const sums = new Map<string, number>();
  for (const f of liveFolioItems(items)) {
    if (!f.method || isSplitTransferItem(f)) continue;
    const key = f.folioId ?? "default";
    sums.set(key, (sums.get(key) ?? 0) + f.amount);
  }
  let best: string | null = null;
  let bestSum = 0;
  for (const [key, sum] of sums) {
    if (sum > bestSum) { bestSum = sum; best = key === "default" ? null : key; }
  }
  return best;
}

// Hinh thuc thu cua dong chuyen tien: lay theo dong thu lon nhat cung nguon.
export function transferMethods(items: FolioItem[]): { channelMethod: string; counterMethod: string } {
  const live = liveFolioItems(items).filter((f) => f.kind === "payment" && f.method && !isSplitTransferItem(f) && f.amount > 0);
  const biggest = (list: FolioItem[]) => [...list].sort((a, b) => b.amount - a.amount)[0]?.method;
  return {
    channelMethod: biggest(live.filter((f) => f.label.startsWith("Kênh trả tiền"))) ?? "bank_transfer_custom",
    counterMethod: biggest(live.filter((f) => !f.label.startsWith("Kênh trả tiền"))) ?? "cash",
  };
}

// ---------- dong chuyen tien: danh tinh on dinh (S3/S10) ----------

// Nhan dong chuyen tien — tien kenh giu tien to "Kênh trả tiền" de
// channelPaidAmount / counterPaidAmount phan biet dung nguon tien.
// Nhan chi de hien thi; danh tinh cap la transferId.
export const splitTransferOutLabel = (toIndex: number, channel: boolean): string =>
  channel ? `Kênh trả tiền — Chuyển sang đoạn ${toIndex}` : `Chuyển sang đoạn ${toIndex}`;
export const splitTransferInLabel = (fromIndex: number, channel: boolean): string =>
  channel ? `Kênh trả tiền — Nhận từ đoạn ${fromIndex}` : `Nhận từ đoạn ${fromIndex}`;
export function isSplitTransferLabel(label: string): boolean {
  return label.includes("Chuyển sang đoạn") || label.includes("Nhận từ đoạn");
}
export function isSplitTransferItem(item: FolioItem): boolean {
  return (!!item.transferId && item.transferId !== "") || isSplitTransferLabel(item.label);
}
export const isChannelTransferItem = (item: FolioItem): boolean =>
  isSplitTransferItem(item) && item.label.startsWith("Kênh trả tiền");
export function splitTransferDirection(item: FolioItem): "out" | "in" | null {
  if (!isSplitTransferItem(item)) return null;
  if (item.label.includes("Chuyển sang đoạn")) return "out";
  if (item.label.includes("Nhận từ đoạn")) return "in";
  return item.amount < 0 ? "out" : "in";
}

/** Ma cap chuyen tien moi (1 ma cho 1 cap ra/vao cung nguon tien). */
export function makeSplitTransferId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return `split-transfer-${c.randomUUID()}`;
  return `split-transfer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Cac dong cung cap voi 1 dong chuyen tien (theo transferId; dong cu chua co ma thi khop nhan doi xung + so tien + ngay + nguon). */
export function transferPairItems(item: FolioItem, items: FolioItem[]): FolioItem[] {
  if (item.transferId) return items.filter((f) => f.transferId === item.transferId);
  if (!isSplitTransferItem(item)) return [item];
  const dir = splitTransferDirection(item);
  return items.filter(
    (f) =>
      f.id === item.id ||
      (isSplitTransferItem(f) &&
        !f.transferId &&
        f.reservationId !== item.reservationId &&
        splitTransferDirection(f) !== dir &&
        isChannelTransferItem(f) === isChannelTransferItem(item) &&
        f.amount === -item.amount &&
        f.date === item.date),
  );
}

export type TransferItemsBetween = {
  items: FolioItem[]; // dong chuyen tien giua 2 doan (de huy khi gop)
  matchedBy: "transferId" | "legacy" | "mixed" | "none";
  unmatched: FolioItem[]; // dong chuyen tren 2 doan khong khop cap nao (bao de kiem tra tay)
};

/** Dong chuyen tien giua doan first va second: uu tien transferId (cap co dong o ca 2 doan),
    dong cu chua co ma thi khop ra/vao theo so tien + nguon + ngay giua dung 2 doan nay. */
export function transferItemsBetween(firstId: string, secondId: string, items: FolioItem[]): TransferItemsBetween {
  const live = liveFolioItems(items).filter(isSplitTransferItem);
  const onPair = live.filter((f) => f.reservationId === firstId || f.reservationId === secondId);
  const matched = new Map<string, FolioItem>();
  let byId = false;
  let byLegacy = false;
  const groups = new Map<string, FolioItem[]>();
  for (const f of live) if (f.transferId) groups.set(f.transferId, [...(groups.get(f.transferId) ?? []), f]);
  for (const group of groups.values()) {
    if (group.some((f) => f.reservationId === firstId) && group.some((f) => f.reservationId === secondId)) {
      byId = true;
      for (const f of group) matched.set(f.id, f);
    }
  }
  const legacyOut = onPair.filter((f) => !f.transferId && f.reservationId === firstId && splitTransferDirection(f) === "out");
  const legacyIn = onPair.filter((f) => !f.transferId && f.reservationId === secondId && splitTransferDirection(f) === "in");
  const usedIn = new Set<string>();
  for (const out of legacyOut) {
    const inn = legacyIn.find(
      (f) => !usedIn.has(f.id) && f.amount === -out.amount && isChannelTransferItem(f) === isChannelTransferItem(out) && f.date === out.date,
    );
    if (inn) {
      byLegacy = true;
      usedIn.add(inn.id);
      matched.set(out.id, out);
      matched.set(inn.id, inn);
    }
  }
  return {
    items: [...matched.values()],
    matchedBy: byId && byLegacy ? "mixed" : byId ? "transferId" : byLegacy ? "legacy" : "none",
    unmatched: onPair.filter((f) => !matched.has(f.id)),
  };
}

/** Tong tien da chuyen ra khoi 1 doan con hieu luc (duong). */
export function fundedTransferOutAmount(items: FolioItem[], reservationId: string): number {
  return liveFolioItems(items)
    .filter((f) => f.reservationId === reservationId && splitTransferDirection(f) === "out")
    .reduce((a, f) => a - f.amount, 0);
}

/** Chan thao tac tren dong folio: dong chuyen tien khong huy/chuyen folio/sua ngay;
    khoan thu goc da tai tro chuyen tien khong huy vuot so tien con giu o doan nay. */
export function validateFolioItemMutation(
  item: FolioItem,
  action: "void" | "move" | "date",
  items: FolioItem[] = [],
  _opts?: { paidAmount?: number; currency?: string },
): RuleResult {
  if (isSplitTransferItem(item))
    return fail("Dòng chuyển tiền tách kỳ không huỷ / chuyển folio / sửa ngày trực tiếp — muốn bỏ tách thì bấm Gộp lại.");
  if (action !== "void") return pass();
  if (item.kind === "refund")
    return fail("Dòng hoàn tiền không huỷ được — ghi sai thì ghi nhận thanh toán bù lại đúng số đó.");
  if (item.kind === "payment" && item.amount > 0) {
    const transferredOut = fundedTransferOutAmount(items, item.reservationId);
    if (transferredOut > 0)
      return fail(`Đoạn này đã chuyển ${fmtMoney(transferredOut, _opts?.currency)} tiền đã thu sang đoạn sau (tách kỳ) — huỷ khoản thu gốc sẽ làm tổng tiền 2 đoạn lệch trong khi đoạn sau vẫn giữ tiền. Quick Edit Remove đoạn để đảo chuyển tiền trước, rồi mới huỷ khoản thu gốc.`);
  }
  return pass();
}
export const validateVoidFolioItem = (item: FolioItem, items: FolioItem[] = [], opts?: { paidAmount?: number; currency?: string }): RuleResult =>
  validateFolioItemMutation(item, "void", items, opts);

// ---------- cac doan cua 1 ky o ----------

export function splitSegmentsOf(booking: Reservation, all: Reservation[]): Reservation[] {
  if (!booking.splitStayId) return [booking];
  const list = all.filter((r) => r.splitStayId === booking.splitStayId);
  return (list.length > 0 ? list : [booking]).sort(
    (a, b) => (a.splitIndex ?? 0) - (b.splitIndex ?? 0) || a.checkIn.localeCompare(b.checkIn),
  );
}
export function activeSegmentsOf(booking: Reservation, all: Reservation[]): Reservation[] {
  return splitSegmentsOf(booking, all).filter((r) => r.status !== "cancelled" && r.status !== "no_show");
}
export function nextSegment(booking: Reservation, all: Reservation[]): Reservation | undefined {
  return splitNeighborsOf(booking, all).next;
}
export function prevSegment(booking: Reservation, all: Reservation[]): Reservation | undefined {
  return splitNeighborsOf(booking, all).prev;
}
export function isFirstSegment(booking: Reservation, all: Reservation[]): boolean {
  return splitNeighborsOf(booking, all).isFirst;
}
export function isLastSegment(booking: Reservation, all: Reservation[]): boolean {
  return splitNeighborsOf(booking, all).isLast;
}
export function stayFirstCheckIn(booking: Reservation, all: Reservation[]): string {
  const segs = activeSegmentsOf(booking, all);
  return segs.length > 0 ? segs[0].checkIn : booking.checkIn;
}
export function stayLastCheckOut(booking: Reservation, all: Reservation[]): string {
  const segs = activeSegmentsOf(booking, all);
  return segs.length > 0 ? segs[segs.length - 1].checkOut : booking.checkOut;
}

// Thong tin khach phai dong bo giua cac doan (sua 1 doan lan sang doan
// con lai). Khong gom so khach/ngay/loai phong (anh huong gia + ton).
export const GUEST_FIELDS_TO_PROPAGATE = [
  "guestName", "guestPhone", "guestEmail", "guestDob", "guestGender",
  "guestCountry", "guestAddress", "guestTaxId", "guestFirstName",
  "guestLastName", "guestMobile", "guestNationality", "guestStreet",
  "guestApt", "guestState", "guestCity", "guestPhotoUrl",
] as const;
export type GuestPatch = Partial<Pick<Reservation, (typeof GUEST_FIELDS_TO_PROPAGATE)[number]>>;
export function guestPatchForSegments(
  source: Reservation,
  segments: Reservation[],
): { segmentId: string; patch: GuestPatch }[] {
  const patch: GuestPatch = {};
  for (const key of GUEST_FIELDS_TO_PROPAGATE) {
    const value = source[key];
    if (value !== undefined) (patch as Record<string, unknown>)[key] = value;
  }
  return segments.filter((s) => s.id !== source.id).map((s) => ({ segmentId: s.id, patch: { ...patch } }));
}

/** Ke hoach huy/no-show 1 doan: tien dang nam o tung doan de UI canh bao + huy ca ky dung cach. */
export function splitCancelPlan(booking: Reservation, all: Reservation[], folioItems: FolioItem[] = []) {
  const segments = activeSegmentsOf(booking, all);
  return {
    isSplit: !!booking.splitStayId && segments.length > 1,
    segments,
    paidBySegment: segments.map((s) => ({ segmentId: s.id, paidAmount: s.paidAmount, balanceDue: segmentBalanceDue(s, folioItems) })),
    paidTotal: segments.reduce((a, s) => a + s.paidAmount, 0),
  };
}

// So con no cua 1 doan: phong + dich vu + VAT dich vu + thue cong them
// tren phong - da thu - da chuyen AR.
export function segmentBalanceDue(segment: Reservation, folioItems: FolioItem[], currency?: string): number {
  const items = folioItems.filter((f) => f.reservationId === segment.id);
  // CASE6FIX-20261213: doan huy/no-show con phi ghi tay thi van con no.
  if (segment.status === "cancelled" || segment.status === "no_show")
    return terminalFolioTotals(segment, items).balance;
  return (
    segment.totalAmount +
    folioExtrasTotal(items) +
    folioServiceVatTotal(items) +
    roomExclusiveAmountWithItems(segment, items, currency) -
    segment.paidAmount -
    (segment.transferredAmount ?? 0)
  );
}
export function combinedBalanceDue(segments: Reservation[], folioItems: FolioItem[], currency?: string): number {
  return roundMoney(segments.reduce((sum, s) => sum + segmentBalanceDue(s, folioItems, currency), 0), currency);
}

// Chan tra phong o Lich phong / danh sach / Tong quan (null = tra binh thuong).
export function splitCheckOutBlock(booking: Reservation, all: Reservation[], folioItems: FolioItem[], currency?: string): string | null {
  if (!booking.splitStayId) return null;
  const segs = activeSegmentsOf(booking, all);
  if (segs.length <= 1) return null;
  if (nextSegment(booking, all))
    return "Khách còn đoạn ở tiếp theo (tách kỳ) — vào chi tiết đơn để Chuyển phòng, hoặc Trả phòng toàn kỳ / Khách bỏ đi còn nợ ở đoạn đang ở.";
  // Chi no khach tai quay ca ky moi day sang chi tiet thu tien; tien
  // phong kenh thu ho khong chan, no khach chuyen AR cu khong tru.
  const deskDueOf = (seg: Reservation) => {
    const items = folioItems.filter((f) => f.reservationId === seg.id);
    const totalDue = seg.totalAmount + folioExtrasTotal(items) + folioServiceVatTotal(items) + roomExclusiveAmountWithItems(seg, items, currency);
    return paymentBreakdown(seg, totalDue, items, seg.transferredChannelAmount ?? 0, seg.transferredChannelAmount ?? 0, currency).deskCollectible;
  };
  const combined = segs.reduce((sum, seg) => sum + deskDueOf(seg), 0);
  const own = deskDueOf(booking);
  if (combined > 0 && combined > own)
    return `Kỳ ở tách đoạn khách còn nợ tại quầy ${fmtMoney(combined, currency)} (gồm đoạn khác) — vào trang chi tiết đơn để thu đủ tiền rồi trả phòng, không có ngoại lệ.`;
  return null;
}

// ---------- gop lai (S6/S7/S8) ----------

export type CombineOptions = {
  data?: AvailabilityData; // co thi kiem ton + phong da gan + dong ban cho khoang keo dai (loai tru doan sau)
  invoices?: InvoiceLike[];
  folioItems?: FolioItem[];
  restrictions?: StayRestrictions;
  plan?: RatePlan; // goi cua doan truoc (kiem min/max stay ca ky)
  roomTypeName?: string;
  // Du lieu rieng cua doan sau chua chuyen ve doan truoc (gop se lam mat):
  blockers?: { secondGuests?: number; secondNotes?: number; secondArEntries?: number; secondInvoices?: number };
};

export function combineBlockerErrors(opts?: CombineOptions): string[] {
  const b = opts?.blockers;
  if (!b) return [];
  const errors: string[] = [];
  if ((b.secondGuests ?? 0) > 0) errors.push(`Đoạn sau có ${b.secondGuests} khách đi cùng riêng — chuyển khách về đoạn trước trước khi gộp, gộp ngay sẽ mất danh sách khách.`);
  if ((b.secondNotes ?? 0) > 0) errors.push(`Đoạn sau có ${b.secondNotes} ghi chú riêng — chuyển ghi chú về đoạn trước trước khi gộp, gộp ngay ghi chú sẽ biến mất.`);
  if ((b.secondArEntries ?? 0) > 0) errors.push(`Đoạn sau có ${b.secondArEntries} khoản phải thu (AR) — xử lý/chuyển khoản phải thu về đoạn trước trước khi gộp, tránh thu 2 lần.`);
  if ((b.secondInvoices ?? 0) > 0) errors.push(`Đoạn sau có ${b.secondInvoices} hoá đơn hiệu lực — huỷ hoá đơn đó trước khi gộp.`);
  return errors;
}

// Gop 2 doan ke nhau thanh 1. Khach da chuyen sang doan sau thi khong
// gop nua. Co data thi kiem ton/phong/dong ban cua loai doan truoc tren
// cac dem doan sau (loai tru doan sau khoi phep dem).
export function validateCombine(first: Reservation, second: Reservation, opts?: CombineOptions): RuleResult {
  if (!first.splitStayId || first.splitStayId !== second.splitStayId)
    return fail("Hai đơn này không phải 2 đoạn của cùng 1 kỳ tách.");
  if (second.checkIn !== first.checkOut)
    return fail("Hai đoạn không nối ngày nhau — không gộp được.");
  if (["checked_out", "cancelled", "no_show"].includes(first.status))
    return fail("Đoạn trước đã trả phòng / đã huỷ — không gộp lại được.");
  if (["checked_out", "cancelled", "no_show"].includes(second.status))
    return fail("Đoạn sau đã trả phòng / đã huỷ — không gộp lại được.");
  if (second.status === "in_house")
    return fail("Khách đã chuyển sang đoạn sau — không gộp lại được nữa. Muốn khách về phòng cũ thì tách kỳ tiếp từ đoạn này.");
  const blocker = combineBlockerErrors(opts)[0];
  if (blocker) return fail(blocker);
  const invoiceBlock =
    activeInvoiceBlock(second.id, second.checkIn, opts?.invoices, opts?.folioItems) ??
    activeInvoiceBlock(first.id, second.checkIn, opts?.invoices, opts?.folioItems);
  if (invoiceBlock) return fail(invoiceBlock);
  const warnings: string[] = [];
  if (opts?.data) {
    const dataWithoutSecond: AvailabilityData = {
      ...opts.data,
      reservations: opts.data.reservations.filter((r) => r.id !== second.id),
    };
    const typeName = opts.roomTypeName ?? first.roomTypeId;
    const { minLeft, worstDate } = roomsLeftRange(dataWithoutSecond, first.roomTypeId, second.checkIn, second.checkOut, first.channelCode);
    if (minLeft < 1)
      return fail(`Loại phòng ${typeName} đã hết đêm ${worstDate ? fmtDateShort(worstDate) : ""} — gộp lại sẽ bán lố loại này. Giữ nguyên tách kỳ hoặc đổi loại đoạn sau trước.`);
    for (const n of first.roomNumbers) {
      const room = opts.data.rooms.find((rm) => rm.number === n);
      if (!room) continue;
      const fits = roomFits(dataWithoutSecond, room, first.roomTypeId, second.checkIn, second.checkOut, first.id);
      if (!fits.ok)
        return fail(`Phòng ${n} của đoạn trước không trống các đêm đoạn sau — ${fits.error ?? ""} Đổi phòng đoạn trước hoặc giữ nguyên tách kỳ.`);
      warnings.push(...fits.warnings);
    }
    if (first.roomNumbers.length === 0 && second.roomNumbers.length > 0)
      warnings.push(`Đoạn sau đang gán phòng ${second.roomNumbers.join(", ")} — gộp lại đoạn gộp sẽ chưa có phòng, cần gán lại.`);
  }
  if (opts?.restrictions && opts.plan) {
    const stayErr = stayLengthError(opts.restrictions, opts.plan.id, first.checkIn, nightsBetween(first.checkIn, second.checkOut));
    if (stayErr) return fail(stayErr);
  }
  return pass(warnings);
}

export type CombinePricing = {
  breakdown: PriceBreakdown;
  nightlyRates: Record<string, number>; // snapshot luu vao nightly_rates cua doan gop
  total: number;
  bookedTotalPreserved: boolean;
};

// Tong tien sau khi gop: dem doan truoc theo gia DA CHOT cua doan
// truoc; dem doan sau theo gia goi doan truoc hien tai (Apply new
// rate nhu Cloudbeds). AUDIT1236: khong neo theo ti le tong da chot
// doan sau / gia goi doan sau — doan sau tung Override gia thap thi
// dem gop bi keo xuong gia le (553.186) khong phai gia loai nao.
export function combinePricingDetailed(opts: {
  first: Reservation;
  second: Reservation;
  plan: RatePlan;
  secondPlan?: RatePlan;
  allPlans: RatePlan[];
  overrides?: Record<string, number>;
  baseRatePeriods?: BaseRatePeriod[];
  folioItems?: FolioItem[];
  currency?: string;
}): CombinePricing {
  const { first, second, plan, allPlans, overrides, baseRatePeriods } = opts;
  const adults = first.adults ?? first.guests;
  const children = first.children ?? 0;
  const bookedFirst = bookedNightlyRoomPrices({ booking: first, plan, allPlans, overrides, baseRatePeriods, folioItems: opts.folioItems, currency: opts.currency });
  const secondAtFirstPlan = priceBreakdown(plan, allPlans, second.checkIn, second.checkOut, adults, children, overrides, baseRatePeriods, opts.currency);
  let secondPerNight = secondAtFirstPlan.perNight;
  let preserved = bookedFirst.preserved;
  if (opts.secondPlan) {
    // Chi de bao tong co duoc giu nguyen khong; gia dem doan sau van
    // theo goi doan truoc o tren, khong nhan ti le.
    const bookedSecond = bookedNightlyRoomPrices({ booking: second, plan: opts.secondPlan, allPlans, overrides, baseRatePeriods, folioItems: opts.folioItems, currency: opts.currency });
    const bookedRoom = bookedSecond.perNight.reduce((a, n) => a + (n.price ?? 0), 0);
    const secondRoom = secondPerNight.reduce((a, n) => a + (n.price ?? 0), 0);
    preserved = preserved && bookedSecond.preserved && secondRoom === bookedRoom;
  }
  const breakdown = breakdownFrom([...bookedFirst.perNight, ...secondPerNight], bookedFirst.feesPerNight);
  return { breakdown, nightlyRates: nightlyRecord(breakdown), total: breakdown.grandTotal, bookedTotalPreserved: preserved };
}

export function combinePricing(opts: {
  first: Reservation;
  second: Reservation;
  plan: RatePlan;
  secondPlan?: RatePlan;
  allPlans: RatePlan[];
  overrides?: Record<string, number>;
  baseRatePeriods?: BaseRatePeriod[];
  folioItems?: FolioItem[];
  currency?: string;
}): PriceBreakdown {
  return combinePricingDetailed(opts).breakdown;
}
