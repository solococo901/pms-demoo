// AUDIT1264-20261224 — nguon du lieu don dung chung: mapper/tong/folio/nguon/trang thai.
// Dashboard/BookingDrawer chi hien thi theo cung su that cua danh sach + chi tiet don.
import {
  DEFAULT_PAYMENT_METHODS,
  getChannelName,
  guestKey,
  paymentMethodName,
  resolvePlanPrice,
  type AdditionalGuest,
  type BaseRatePeriod,
  type Folio,
  type FolioItem,
  type PaymentMethod,
  type RatePlan,
  type Reservation,
  type ReservationStatus,
  type TaxSnapshot,
} from "@/lib/mock-data";
import {
  applyNightlyRates,
  channelDueAmount,
  channelPaidAmount,
  computeTaxLines,
  counterPaidAmount,
  extensionSourceId,
  folioExtrasTotal,
  folioServiceVatTotal,
  isCancelledOrNoShow,
  isRoomAdjustment,
  paymentBreakdown,
  priceBreakdown,
  specialRequestText,
  terminalChargeItems,
  terminalFolioTotals,
  type PaymentBreakdown,
  type TaxLines,
} from "@/lib/booking-rules";
import { allocateRoomCharges, pendingRoomChargeId, roomChargeFolioId, roomChargeTotalForFolio, sortFolios, type RoomNightCharge } from "@/lib/room-charge-folio";
import { roundMoney } from "@/lib/money";
import { activeSegmentsOf, splitSegmentsOf } from "@/lib/split-stay";

export const RESERVATION_DATA_SENTINEL = "AUDIT1264-20261224";

export type DbRow = Record<string, any>;
export type PricingContext = {
  ratePlans?: RatePlan[];
  priceOverrides?: Record<string, number>;
  baseRatePeriods?: BaseRatePeriod[];
  currency?: string;
};
export type ArEntryLike = {
  id: string;
  reservationId?: string;
  amount: number;
  paidAmount?: number;
  status?: string;
  debtorType?: string;
  debtorName?: string;
  folioId?: string;
  folioName?: string;
  createdAt?: string;
};
export type FolioLikeFull = Pick<Folio, "id" | "name"> & { reservationId?: string; createdAt?: string };
export type ReservationNoteLike = { id: string; author: string; body: string; createdAt: string };
export type GuestNoteLike = { id: string; body: string; archived: boolean; createdAt: string };
export type ActivityLogLike = { id: string; actorName: string; action: string; summary: string; createdAt: string; details?: Record<string, unknown> };

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const optNum = (v: unknown): number | undefined => (v == null ? undefined : num(v));
const optStr = (v: unknown): string | undefined => (v == null || v === "" ? undefined : String(v));

// Ngay dia phuong cua 1 moc thoi gian; booked_at luu UTC nen cat slice se lech ngay.
export function localDateOfTimestamp(value?: string | null): string {
  if (!value) return "";
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export const localTodayISO = (): string => localDateOfTimestamp(new Date().toISOString());
const addDaysISO = (iso: string, n: number): string => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const nightsBetweenISO = (a: string, b: string): number =>
  Math.max(0, Math.round((new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) / 86400000));

// ---------- nguon / kenh / trang thai ----------
const CHANNEL_NAMES: Record<string, string> = {
  website: "Website",
  frontdesk: "Front Desk",
  "front-desk": "Front Desk",
  booking_com: "Booking.com",
  "booking-com": "Booking.com",
  bookingcom: "Booking.com",
  expedia: "Expedia",
  airbnb: "Airbnb",
  agoda: "Agoda",
  ctrip: "CTrip / Trip.com",
  trip_com: "CTrip / Trip.com",
  "trip-com": "CTrip / Trip.com",
  tripcom: "CTrip / Trip.com",
  trip: "CTrip / Trip.com",
  traveloka: "Traveloka",
};
export function channelDisplayName(code?: string | null): string {
  if (!code) return "—";
  return CHANNEL_NAMES[String(code).toLowerCase()] ?? getChannelName(String(code));
}
export function isOtaChannel(code?: string | null): boolean {
  return ["booking_com", "booking-com", "bookingcom", "agoda", "expedia", "airbnb", "ctrip", "trip_com", "trip-com", "tripcom", "trip", "traveloka"]
    .includes(String(code ?? "").toLowerCase());
}
// Don OTA luon hien ten kenh (ke ca source_id cu ghi lech); don truc tiep hien ten nguon.
export function reservationSourceLabel(channelCode: string, sourceName?: string | null, channexBookingId?: string | null): string {
  if (isOtaChannel(channelCode)) return `${channelDisplayName(channelCode)} (OTA)`;
  if (sourceName) return sourceName;
  if (channexBookingId) return `Kênh (${channelDisplayName(channelCode)})`;
  if (channelCode === "website") return "Website";
  if (channelCode === "frontdesk" || channelCode === "front-desk") return "Lễ tân";
  return channelDisplayName(channelCode);
}
export function sourceLabelForReservation(
  r: Pick<Reservation, "channelCode" | "sourceId" | "channexBookingId">,
  sourceNames?: Map<string, string> | Record<string, string> | null,
): string {
  const sourceName = r.sourceId
    ? sourceNames instanceof Map ? sourceNames.get(r.sourceId) : sourceNames?.[r.sourceId]
    : null;
  return reservationSourceLabel(r.channelCode, sourceName ?? null, r.channexBookingId);
}
export const RESERVATION_STATUS_LABELS: Record<ReservationStatus, string> = {
  pending: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
  in_house: "Đang ở",
  checked_out: "Đã trả phòng",
  cancelled: "Đã huỷ",
  no_show: "Khách không đến",
};
export const reservationStatusLabel = (status: string): string =>
  RESERVATION_STATUS_LABELS[status as ReservationStatus] ?? status;

export const guestTotalOf = (r: Pick<Reservation, "guests" | "adults" | "children">): number =>
  r.guests ?? ((r.adults ?? 0) + (r.children ?? 0));
// Nhan so khach nhu panel danh sach: nguoi lon truoc, tre em sau.
export function guestCountLabel(r: Pick<Reservation, "guests" | "adults" | "children">): string {
  return `${r.adults ?? guestTotalOf(r)} người lớn${(r.children ?? 0) > 0 ? `, ${r.children} trẻ em` : ""}`;
}
export const roomNumbersLabel = (r: Pick<Reservation, "roomNumbers">): string =>
  r.roomNumbers.length > 0 ? r.roomNumbers.join(", ") : "Chưa gán phòng";

// ---------- nhom / tach ky / dai han ----------
const groupOrder = (id: string): number => {
  const m = id.match(/-(\d+)$/);
  return m ? Number(m[1]) : 0;
};
export function groupMembersOf(r: Reservation, all: Reservation[]): Reservation[] {
  if (!r.groupId) return [];
  return all.filter((x) => x.groupId === r.groupId).sort((a, b) => groupOrder(a.id) - groupOrder(b.id));
}
export type ReservationMarkers = {
  isGroup: boolean; groupCount: number; groupIndex: number;
  isSplit: boolean; splitCount: number; splitIndex: number;
  isLongStay: boolean;
};
export function reservationMarkers(r: Reservation, all: Reservation[]): ReservationMarkers {
  const group = groupMembersOf(r, all);
  const active = r.splitStayId ? activeSegmentsOf(r, all) : [];
  return {
    isGroup: group.length > 1,
    groupCount: group.length,
    groupIndex: group.findIndex((x) => x.id === r.id) + 1,
    isSplit: active.length > 1,
    splitCount: active.length,
    splitIndex: active.findIndex((x) => x.id === r.id) + 1 || (r.splitIndex ?? 0),
    isLongStay: !!r.isLongStay,
  };
}
export { splitSegmentsOf, activeSegmentsOf };
export const extensionOfReservation = (
  r: Pick<Reservation, "id" | "note">,
  links?: Record<string, string> | null,
): string | null => links?.[r.id] ?? extensionSourceId(r);

// ---------- mapper dong DB ----------
export function folioItemFromRow(f: DbRow): FolioItem {
  return {
    id: String(f.id), reservationId: String(f.reservation_id ?? f.reservationId ?? ""),
    date: String(f.date ?? ""), label: String(f.label ?? ""), amount: num(f.amount),
    method: optStr(f.method), voided: f.voided ?? undefined, note: f.note ?? undefined,
    quantity: f.quantity == null ? undefined : num(f.quantity), kind: f.kind ?? undefined,
    folioId: f.folio_id ?? f.folioId ?? undefined, invoiceId: f.invoice_id ?? f.invoiceId ?? undefined,
    createdAt: f.created_at ?? f.createdAt ?? undefined, postedAt: f.posted_at ?? f.postedAt ?? undefined,
    taxAmount: f.tax_amount == null ? (f.taxAmount == null ? undefined : num(f.taxAmount)) : num(f.tax_amount),
    taxCode: f.tax_code ?? f.taxCode ?? undefined, pendingMoves: num(f.pending_moves ?? f.pendingMoves ?? 0),
    transferId: f.transfer_id ?? f.transferId ?? undefined,
    paymentSource: f.payment_source ?? f.paymentSource ?? undefined,
    originalItemId: f.original_item_id ?? f.originalItemId ?? undefined,
    adjustmentTarget: f.adjustment_target ?? f.adjustmentTarget ?? undefined,
  };
}
export const folioItemsFromRows = (rows: DbRow[] | null | undefined): FolioItem[] => (rows ?? []).map(folioItemFromRow);

export function arEntryFromRow(row: DbRow): ArEntryLike {
  return {
    id: String(row.id), reservationId: optStr(row.reservation_id ?? row.reservationId),
    amount: num(row.amount), paidAmount: num(row.paid_amount ?? row.paidAmount ?? 0),
    status: optStr(row.status), debtorType: optStr(row.debtor_type ?? row.debtorType),
    debtorName: optStr(row.debtor_name ?? row.debtorName),
    folioId: optStr(row.folio_id ?? row.folioId), folioName: optStr(row.folio_name ?? row.folioName),
    createdAt: optStr(row.created_at ?? row.createdAt),
  };
}
export type ArTotals = {
  transferred: number; transferredChannel: number; writtenOff: number;
  openTotal: number; openCount: number; openChannelTotal: number; openChannelCount: number;
};
const emptyArTotals = (): ArTotals => ({ transferred: 0, transferredChannel: 0, writtenOff: 0, openTotal: 0, openCount: 0, openChannelTotal: 0, openChannelCount: 0 });
// transferred gom MOI khoan AR (ke ca da xoa no: folio van 0); open chi khoan con mo.
export function arTotalsFor(entries: ArEntryLike[]): ArTotals {
  const t = emptyArTotals();
  for (const e of entries) {
    t.transferred += e.amount;
    if (e.debtorType === "channel") t.transferredChannel += e.amount;
    if (e.status === "void") t.writtenOff += Math.max(0, e.amount - (e.paidAmount ?? 0));
    if (e.status === "open") {
      const remaining = e.amount - (e.paidAmount ?? 0);
      t.openTotal += remaining; t.openCount++;
      // Nhu So phai thu: ben no khong phai khach = kenh (khoan cu chua co debtor_type).
      if (e.debtorType !== "guest") { t.openChannelTotal += remaining; t.openChannelCount++; }
    }
  }
  return t;
}
export function arTotalsByReservation(entries: ArEntryLike[]): Map<string, ArTotals> {
  const byRes = new Map<string, ArEntryLike[]>();
  for (const e of entries) {
    if (!e.reservationId) continue;
    const list = byRes.get(e.reservationId) ?? [];
    list.push(e); byRes.set(e.reservationId, list);
  }
  return new Map([...byRes.entries()].map(([id, list]) => [id, arTotalsFor(list)]));
}

export function roomsByReservation(rows: DbRow[] | null | undefined, validIds?: Set<string>): { roomsMap: Map<string, string[]>; lockedMap: Map<string, string[]> } {
  const roomsMap = new Map<string, string[]>();
  const lockedMap = new Map<string, string[]>();
  for (const row of rows ?? []) {
    const rid = String(row.reservation_id ?? "");
    if (validIds && !validIds.has(rid)) continue;
    const list = roomsMap.get(rid) ?? [];
    list.push(String(row.room_number));
    roomsMap.set(rid, list);
    if (row.locked) {
      const locked = lockedMap.get(rid) ?? [];
      locked.push(String(row.room_number));
      lockedMap.set(rid, locked);
    }
  }
  return { roomsMap, lockedMap };
}
export function tagsMapFromRows(rows: DbRow[] | null | undefined): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const row of rows ?? []) map.set(String(row.key), Array.isArray(row.tags) ? row.tags : []);
  return map;
}
export function sourceNamesFromRows(rows: DbRow[] | null | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of rows ?? []) map.set(String(row.id), String(row.name ?? ""));
  return map;
}
export function paymentMethodsFromRows(rows: DbRow[] | null | undefined): PaymentMethod[] {
  const methods = (rows ?? []).map((r) => ({
    code: String(r.code), name: String(r.name), kind: r.kind as PaymentMethod["kind"],
    active: !!r.active, displayPms: !!r.display_pms, displayBooking: !!r.display_booking,
    isDefault: !!r.is_default, sortOrder: num(r.sort_order),
  }));
  return methods.length > 0 ? methods : DEFAULT_PAYMENT_METHODS;
}
export function paymentMethodLabel(methods: PaymentMethod[] | null | undefined, code?: string | null): string {
  if (!code) return "—";
  const list = methods && methods.length > 0 ? methods : DEFAULT_PAYMENT_METHODS;
  return paymentMethodName(list, code);
}
export function foliosFromRows(rows: DbRow[] | null | undefined): FolioLikeFull[] {
  return (rows ?? []).map((f) => ({
    id: String(f.id), reservationId: optStr(f.reservation_id ?? f.reservationId),
    name: String(f.name ?? "Folio 1"), createdAt: optStr(f.created_at ?? f.createdAt),
  }));
}

export type ReservationMapperContext = {
  roomNumbers?: string[];
  lockedRooms?: string[];
  tags?: string[];
  transferredAmount?: number;
  transferredChannelAmount?: number;
  writtenOffAmount?: number;
  folioItems?: FolioItem[];
  currency?: string;
  pricing?: PricingContext;
};
// Mapper day du nhat (chi tiet don): GUEST2 + khoa phong + tags + AR/xoa no + ngay dat dia phuong.
export function reservationFromRow(row: DbRow, ctx: ReservationMapperContext = {}): Reservation {
  const adults = row.adults == null ? undefined : num(row.adults);
  const children = row.children == null ? undefined : num(row.children);
  const reservation: Reservation = {
    id: String(row.id),
    guestName: String(row.guest_name ?? ""),
    guestPhone: String(row.guest_phone ?? ""),
    guestEmail: optStr(row.guest_email),
    guestDob: optStr(row.guest_dob),
    guestGender: optStr(row.guest_gender),
    guestCountry: optStr(row.guest_country),
    guestAddress: optStr(row.guest_address),
    guestTaxId: optStr(row.guest_tax_id),
    guestFirstName: optStr(row.guest_first_name),
    guestLastName: optStr(row.guest_last_name),
    guestMobile: optStr(row.guest_mobile),
    guestNationality: optStr(row.guest_nationality),
    guestStreet: optStr(row.guest_street),
    guestApt: optStr(row.guest_apt),
    guestState: optStr(row.guest_state),
    guestCity: optStr(row.guest_city),
    guestPhotoUrl: optStr(row.guest_photo_url),
    channelCode: String(row.channel_code ?? ""),
    channexBookingId: optStr(row.channex_booking_id),
    sourceId: optStr(row.source_id),
    taxSnapshot: (row.tax_snapshot as TaxSnapshot | null) ?? undefined,
    paymentCollector: (row.payment_collector ?? "hotel_collect") as Reservation["paymentCollector"],
    roomNumbers: ctx.roomNumbers ?? [],
    lockedRooms: ctx.lockedRooms ?? [],
    roomTypeId: String(row.room_type_id ?? ""),
    ratePlanId: String(row.rate_plan_id ?? ""),
    checkIn: String(row.check_in ?? ""),
    checkOut: String(row.check_out ?? ""),
    actualCheckOutDate: optStr(row.actual_check_out_date),
    earlyCheckout: row.early_checkout ?? undefined,
    guests: (adults ?? 0) + (children ?? 0),
    adults,
    children,
    totalAmount: num(row.total_amount),
    nightlyRates: (row.nightly_rates as Record<string, number> | null) ?? undefined,
    groupId: optStr(row.group_id),
    isLongStay: row.is_long_stay ?? undefined,
    lateCheckoutStatus: row.late_checkout_status ?? undefined,
    lateCheckoutTime: optStr(row.late_checkout_time),
    lateCheckoutFee: optNum(row.late_checkout_fee),
    lateCheckoutFolioItemId: row.late_checkout_folio_item_id ?? undefined,
    splitStayId: row.split_stay_id ?? undefined,
    splitIndex: row.split_index ?? undefined,
    paidAmount: num(row.paid_amount),
    transferredAmount: ctx.transferredAmount ?? 0,
    transferredChannelAmount: ctx.transferredChannelAmount ?? 0,
    writtenOffAmount: ctx.writtenOffAmount ?? 0,
    tags: ctx.tags ?? [],
    status: row.status as Reservation["status"],
    createdAt: localDateOfTimestamp(row.booked_at ? String(row.booked_at) : ""),
    note: row.note ?? undefined,
  };
  if (ctx.folioItems) {
    const totals = reservationTotals(reservation, ctx.folioItems, { currency: ctx.currency, pricing: ctx.pricing });
    reservation.extrasTotal = totals.extrasTotal;
    reservation.channelDue = totals.channelDue;
  }
  return reservation;
}
export const reservationTagsFor = (row: DbRow, tagsMap: Map<string, string[]>): string[] =>
  tagsMap.get(guestKey(String(row.guest_name ?? ""), String(row.guest_phone ?? ""))) ?? [];

// ---------- gia tung dem (trong so goi gia nhu chi tiet don) ----------
export function baseRatePeriodsFromRows(rows: DbRow[] | null | undefined): BaseRatePeriod[] {
  return (rows ?? []).map((b) => ({
    id: String(b.id), roomTypeId: String(b.room_type_id),
    from: String(b.from_date), to: String(b.to_date), price: num(b.price),
  }));
}
export function ratePlansFromRows(planRows: DbRow[] | null | undefined, priceRows: DbRow[] | null | undefined): RatePlan[] {
  const plans: RatePlan[] = (planRows ?? []).map((row) => ({
    id: String(row.id), channelCode: String(row.channel_code ?? ""), roomTypeId: String(row.room_type_id ?? ""),
    name: String(row.name ?? ""), cancellationPolicy: row.cancellation_policy as RatePlan["cancellationPolicy"],
    prices: {}, publicName: optStr(row.public_name), mealPlan: row.meal_plan as RatePlan["mealPlan"],
    baseOccupancy: row.base_occupancy == null ? undefined : num(row.base_occupancy),
    extraAdultFee: num(row.extra_adult_fee), extraChildFee: num(row.extra_child_fee),
    derivedFromId: optStr(row.derived_from_id), formulaId: optStr(row.formula_id),
  }));
  for (const row of priceRows ?? []) {
    if (row.price == null) continue; // gia NULL = chi han che, khong khoa gia
    const plan = plans.find((p) => p.id === row.rate_plan_id);
    if (plan && !plan.derivedFromId) plan.prices[String(row.date)] = num(row.price);
  }
  return plans;
}
export function priceOverridesFromRows(
  plans: RatePlan[], priceRows: DbRow[] | null | undefined,
  baseRatePeriods: BaseRatePeriod[], currency?: string,
): Record<string, number> {
  const overrides: Record<string, number> = {};
  for (const row of priceRows ?? []) {
    if (row.price == null) continue;
    const plan = plans.find((p) => p.id === row.rate_plan_id);
    if (plan?.derivedFromId && resolvePlanPrice(plan, String(row.date), plans, {}, baseRatePeriods, currency ?? "VND") !== num(row.price)) {
      overrides[`${row.rate_plan_id}|${row.date}`] = num(row.price);
    }
  }
  return overrides;
}
// Dem phong: gia goi tung dem (da ap gia sua tay) neu du gia; khong thi chia deu nhu chi tiet.
export function roomNightsForReservation(r: Reservation, pricing: PricingContext = {}): RoomNightCharge[] {
  const currency = pricing.currency;
  const plan = pricing.ratePlans?.find((p) => p.id === r.ratePlanId);
  const breakdown = plan
    ? applyNightlyRates(
        priceBreakdown(plan, pricing.ratePlans ?? [], r.checkIn, r.checkOut, r.adults ?? r.guests, r.children ?? 0, pricing.priceOverrides, pricing.baseRatePeriods, currency ?? "VND"),
        r.nightlyRates,
      )
    : null;
  const nights = nightsBetweenISO(r.checkIn, r.checkOut);
  const raw: RoomNightCharge[] = breakdown && breakdown.unpriced.length === 0
    ? breakdown.perNight.map((n) => ({ date: n.date, price: n.price }))
    : Array.from({ length: nights }, (_, i) => {
        const base = Math.floor(r.totalAmount / Math.max(1, nights));
        return { date: addDaysISO(r.checkIn, i), price: i === nights - 1 ? r.totalAmount - base * (nights - 1) : base };
      });
  return allocateRoomCharges(r.totalAmount, raw, currency);
}

// ---------- tong tien 1 don (computeTaxLines nhu chi tiet) ----------
export type ReservationTotals = {
  roomNights: RoomNightCharge[];
  folioExtras: number;
  vatService: number;
  roomExclusive: number;
  extrasTotal: number; // folioExtras + VAT dich vu + thue cong them tren phong
  totalDue: number;
  balance: number;
  transferred: number;
  transferredChannel: number;
  writtenOff: number;
  channelDue: number;
  taxLines: TaxLines;
  terminal: ReturnType<typeof terminalFolioTotals>;
  breakdown: PaymentBreakdown;
};
export function reservationTotals(
  r: Reservation,
  items: FolioItem[],
  opts: { currency?: string; pricing?: PricingContext; roomNights?: RoomNightCharge[] } = {},
): ReservationTotals {
  const currency = opts.currency ?? opts.pricing?.currency;
  const own = items.filter((f) => f.reservationId === r.id);
  const roomNights = opts.roomNights ?? roomNightsForReservation(r, { ...opts.pricing, currency });
  const terminal = terminalFolioTotals(r, own);
  const taxLines = computeTaxLines({
    booking: r,
    items: terminal.isTerminal ? terminalChargeItems(own) : own,
    nightlyPrices: terminal.isTerminal
      ? roomNights.filter((n) => own.some((f) => f.kind === "room" && !f.voided && f.postedAt && f.date === n.date))
      : roomNights,
    currency,
  });
  const folioExtras = folioExtrasTotal(own);
  const extrasTotal = folioExtras + taxLines.vatService + taxLines.roomExclusive;
  const totalDue = terminal.isTerminal ? terminal.totalDue : r.totalAmount + extrasTotal;
  const transferred = r.transferredAmount ?? 0;
  const transferredChannel = r.transferredChannelAmount ?? 0;
  const balance = terminal.isTerminal ? terminal.balance : totalDue - r.paidAmount - transferred;
  return {
    roomNights, folioExtras, vatService: taxLines.vatService, roomExclusive: taxLines.roomExclusive,
    extrasTotal, totalDue, balance, transferred, transferredChannel,
    writtenOff: r.writtenOffAmount ?? 0,
    channelDue: channelDueAmount(r.totalAmount, own, transferredChannel),
    taxLines, terminal,
    breakdown: paymentBreakdown(r, totalDue, own, transferred, transferredChannel, currency),
  };
}
export function aggregateReservationTotals(
  reservations: Reservation[], folioItems: FolioItem[],
  opts: { currency?: string; pricing?: PricingContext } = {},
): { totalDue: number; balance: number; count: number } {
  let totalDue = 0;
  let balance = 0;
  const byRes = new Map<string, FolioItem[]>();
  for (const f of folioItems) { const list = byRes.get(f.reservationId) ?? []; list.push(f); byRes.set(f.reservationId, list); }
  for (const r of reservations) {
    const t = reservationTotals(r, byRes.get(r.id) ?? [], opts);
    totalDue += t.totalDue;
    balance += t.balance;
  }
  return { totalDue: roundMoney(totalDue, opts.currency), balance: roundMoney(balance, opts.currency), count: reservations.length };
}
export function balanceState(balance: number, r?: Pick<Reservation, "status">): "due" | "excess" | "settled" | "terminal_settled" {
  if (balance > 0.005) return "due";
  if (balance < -0.005) return "excess";
  return r && isCancelledOrNoShow(r as Reservation) ? "terminal_settled" : "settled";
}

// ---------- folio: danh sach, so du tung folio, tom tat, dong hien thi ----------
export type FolioContext = {
  reservation: Reservation;
  items: FolioItem[];
  folios?: FolioLikeFull[];
  arEntries?: ArEntryLike[];
  currency?: string;
  pricing?: PricingContext;
  roomNights?: RoomNightCharge[];
  taxLines?: TaxLines;
  totals?: ReservationTotals;
};
export function folioListFor(reservationId: string, folios?: FolioLikeFull[] | null): FolioLikeFull[] {
  const own = (folios ?? []).filter((f) => !f.reservationId || f.reservationId === reservationId);
  return own.length > 0 ? sortFolios(own) : [{ id: "default", reservationId, name: "Folio 1" }];
}
type NormalizedFolioContext = {
  r: Reservation; items: FolioItem[]; folioList: FolioLikeFull[]; firstFolioId: string;
  arEntries: ArEntryLike[]; roomNights: RoomNightCharge[]; totals: ReservationTotals; currency?: string;
};
function normalizeFolioContext(ctx: FolioContext): NormalizedFolioContext {
  const r = ctx.reservation;
  const items = ctx.items.filter((f) => f.reservationId === r.id);
  const folioList = folioListFor(r.id, ctx.folios);
  const totals = ctx.totals ?? reservationTotals(r, items, { currency: ctx.currency, pricing: ctx.pricing, roomNights: ctx.roomNights });
  return {
    r, items, folioList, firstFolioId: folioList[0]?.id ?? "default",
    arEntries: (ctx.arEntries ?? []).filter((a) => !a.reservationId || a.reservationId === r.id),
    roomNights: totals.roomNights, totals, currency: ctx.currency,
  };
}
const folioItemsOf = (n: NormalizedFolioContext, fid: string): FolioItem[] =>
  n.items.filter((f) => (f.folioId ?? n.firstFolioId) === fid);
const transferredHereOf = (n: NormalizedFolioContext, fid: string): number =>
  n.arEntries.filter((a) => (a.folioId ?? n.firstFolioId) === fid).reduce((sum, a) => sum + a.amount, 0);
function roomExclusiveForFolio(n: NormalizedFolioContext, fid: string): number {
  const total = n.totals.taxLines.roomExclusive;
  if (total === 0) return 0;
  const roomFor = (id: string) => roomChargeTotalForFolio(n.roomNights, n.items, id, n.firstFolioId);
  if (fid !== n.firstFolioId) {
    return n.r.totalAmount > 0 ? roundMoney((total * roomFor(fid)) / n.r.totalAmount, n.currency) : 0;
  }
  // Folio dau nhan phan le lam tron de tong cac folio khop ca don.
  return total - n.folioList.filter((f) => f.id !== n.firstFolioId).reduce((a, f) => a + roomExclusiveForFolio(n, f.id), 0);
}
export function folioChargeTotalFor(ctx: FolioContext, folioId: string): number {
  const n = normalizeFolioContext(ctx);
  if (n.totals.terminal.isTerminal) return terminalFolioTotals(n.r, folioItemsOf(n, folioId)).totalDue;
  const items = folioItemsOf(n, folioId).filter((f) => !f.voided);
  const charges = items.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
  return roomChargeTotalForFolio(n.roomNights, n.items, folioId, n.firstFolioId)
    + charges + folioServiceVatTotal(items) + roomExclusiveForFolio(n, folioId);
}
export function folioBalanceFor(ctx: FolioContext, folioId: string): number {
  const n = normalizeFolioContext(ctx);
  if (n.totals.terminal.isTerminal) {
    if (n.totals.terminal.isChannel) return 0;
    const tItems = folioItemsOf(n, folioId);
    const paidLines = tItems.filter((f) => !f.voided && f.method && f.method !== "direct_bill").reduce((a, f) => a + f.amount, 0);
    return terminalFolioTotals(
      { ...n.r, paidAmount: paidLines, transferredAmount: transferredHereOf(n, folioId) }, tItems,
    ).balance;
  }
  const items = folioItemsOf(n, folioId).filter((f) => !f.voided);
  const paid = items.filter((f) => f.method && f.method !== "direct_bill").reduce((a, f) => a + f.amount, 0);
  return folioChargeTotalFor(ctx, folioId) - paid - transferredHereOf(n, folioId);
}
export type FolioSummary = {
  folio: FolioLikeFull; balance: number; totalDue: number; paid: number;
  channelPaid: number; counterPaid: number; refundIssued: number; transferred: number; writtenOff: number;
  roomTotal: number; roomAdjust: number; roomRevenue: number; serviceNet: number; serviceVat: number;
  roomExclusive: number; tax: TaxLines;
};
export function folioSummaryFor(ctx: FolioContext, folioId: string): FolioSummary {
  const n = normalizeFolioContext(ctx);
  const folio = n.folioList.find((f) => f.id === folioId) ?? n.folioList[0];
  const items = folioItemsOf(n, folioId);
  const live = items.filter((f) => !f.voided);
  const tax = computeTaxLines({
    booking: n.r,
    items: n.totals.terminal.isTerminal ? terminalChargeItems(items) : items,
    nightlyPrices: n.roomNights.filter((night) => roomChargeFolioId(n.items, night.date, n.firstFolioId) === folioId),
    currency: n.currency,
  });
  return {
    folio,
    balance: folioBalanceFor(ctx, folioId),
    totalDue: folioChargeTotalFor(ctx, folioId),
    paid: live.filter((f) => f.method && f.method !== "direct_bill").reduce((a, f) => a + f.amount, 0),
    channelPaid: channelPaidAmount(items),
    counterPaid: counterPaidAmount(items),
    refundIssued: -live.filter((f) => f.kind === "refund").reduce((a, f) => a + f.amount, 0),
    transferred: transferredHereOf(n, folioId),
    writtenOff: n.arEntries
      .filter((a) => (a.folioId ?? n.firstFolioId) === folioId && a.status === "void")
      .reduce((sum, a) => sum + Math.max(0, a.amount - (a.paidAmount ?? 0)), 0),
    roomTotal: n.totals.terminal.isTerminal
      ? live.filter((f) => f.kind === "room" && f.postedAt).reduce((a, f) => a + f.amount, 0)
      : roomChargeTotalForFolio(n.roomNights, n.items, folioId, n.firstFolioId),
    roomAdjust: live.filter((f) => isRoomAdjustment(f)).reduce((a, f) => a + f.amount, 0),
    roomRevenue: live.filter((f) => f.kind === "room_revenue").reduce((a, f) => a + f.amount, 0),
    serviceNet: live
      .filter((f) => !f.method && f.kind !== "room" && f.kind !== "room_revenue" && !isRoomAdjustment(f))
      .reduce((a, f) => a + f.amount, 0),
    serviceVat: folioServiceVatTotal(live),
    roomExclusive: roomExclusiveForFolio(n, folioId),
    tax,
  };
}
export const folioSummariesFor = (ctx: FolioContext): FolioSummary[] =>
  folioListFor(ctx.reservation.id, ctx.folios).map((f) => folioSummaryFor(ctx, f.id));

export type DisplayFolioRow = {
  key: string; serviceDate: string; name: string; room: string; type: string; notes: string;
  qty: number; debit: number; credit: number; signedAmount: number; unpriced: boolean;
  status: "posted" | "pending"; voided: boolean;
  kind: "room" | "service" | "room_revenue" | "payment" | "refund" | "adjustment" | "transfer";
  itemId?: string; createdAt?: string; invoiceId?: string; method?: string;
  pendingMoves?: number; transferId?: string; folioId?: string; taxAmount?: number;
  postedAt?: string | null; paymentSource?: "channel" | "counter" | null;
  arStatus?: string; debtorType?: string;
};
const folioRowType = (kind: DisplayFolioRow["kind"]): string =>
  kind === "room" ? "Tiền phòng" : kind === "room_revenue" ? "Doanh thu phòng"
    : kind === "payment" ? "Thanh toán" : kind === "refund" ? "Hoàn tiền"
      : kind === "adjustment" ? "Điều chỉnh" : kind === "transfer" ? "Chuyển phải thu" : "Dịch vụ";
// Dong hien thi 1 folio nhu bang Folio chi tiet: dem phong ao/da ghi, VAT dich vu
// gom vao debit, direct_bill khong tinh credit, dong cu thieu kind suy theo method/dau tien, dong AR rieng.
export function folioRowsForFolio(
  ctx: FolioContext, folioId: string,
  opts: { today?: string; businessDate?: string | null; invoiceIdForRoom?: (date: string, itemId?: string) => string | undefined } = {},
): DisplayFolioRow[] {
  const n = normalizeFolioContext(ctx);
  const today = opts.today ?? localTodayISO();
  const terminal = n.totals.terminal.isTerminal;
  const storedRoomByDate = new Map<string, FolioItem>();
  for (const f of n.items) {
    if (f.kind === "room" && !f.voided && !storedRoomByDate.has(f.date)) storedRoomByDate.set(f.date, f);
  }
  const roomRowName = (date: string) =>
    `Tiền phòng — đêm ${date.split("-").reverse().join("/")}${n.r.roomNumbers.length > 1 ? ` (${n.r.roomNumbers.length} phòng)` : ""}`;
  const storedRoomRow = (f: FolioItem): DisplayFolioRow => {
    const debit = f.postedAt ? f.amount : (n.roomNights.find((night) => night.date === f.date)?.price ?? f.amount);
    return {
      key: f.id, serviceDate: f.date, name: f.label, room: n.r.roomNumbers.join(", "),
      type: "Tiền phòng", notes: f.note ?? "", qty: f.quantity ?? 1,
      debit, credit: 0, signedAmount: debit, unpriced: false,
      status: f.postedAt || f.date < today ? "posted" : "pending",
      voided: false, kind: "room", itemId: f.id, createdAt: f.createdAt,
      invoiceId: f.invoiceId ?? opts.invoiceIdForRoom?.(f.date, f.id),
      pendingMoves: f.pendingMoves ?? 0, folioId: f.folioId ?? n.firstFolioId,
      taxAmount: f.taxAmount ?? 0, postedAt: f.postedAt ?? null, method: f.method,
      paymentSource: f.paymentSource,
    };
  };
  const roomRows: DisplayFolioRow[] = terminal
    ? [...storedRoomByDate.values()]
        .filter((f) => !!f.postedAt && (f.folioId ?? n.firstFolioId) === folioId)
        .map(storedRoomRow)
    : [
        ...n.roomNights
          .filter((night) => roomChargeFolioId(n.items, night.date, n.firstFolioId) === folioId)
          .map((night): DisplayFolioRow => {
            const stored = storedRoomByDate.get(night.date);
            if (stored) return storedRoomRow(stored);
            const virtualId = pendingRoomChargeId(n.r.id, night.date);
            const debit = night.price ?? 0;
            return {
              key: `room-${night.date}`, serviceDate: night.date, name: roomRowName(night.date),
              room: n.r.roomNumbers.join(", "), type: "Tiền phòng", notes: "", qty: 1,
              debit, credit: 0, signedAmount: debit, unpriced: night.price === null,
              status: night.date >= today ? "pending" : "posted",
              voided: false, kind: "room", itemId: virtualId,
              invoiceId: opts.invoiceIdForRoom?.(night.date, virtualId),
              pendingMoves: 0, folioId,
            };
          }),
        ...[...storedRoomByDate.values()]
          .filter((f) => !n.roomNights.some((night) => night.date === f.date) && (f.folioId ?? n.firstFolioId) === folioId)
          .map(storedRoomRow),
      ];
  const itemRows: DisplayFolioRow[] = folioItemsOf(n, folioId)
    .filter((f) => f.kind !== "room")
    .map((f): DisplayFolioRow => {
      const kind = (f.kind ?? (f.method ? (f.amount < 0 ? "refund" : "payment") : "service")) as DisplayFolioRow["kind"];
      const debit = kind === "service" || (kind === "adjustment" && !isRoomAdjustment(f))
        ? f.amount + (f.taxAmount ?? 0)
        : kind === "adjustment" || kind === "room_revenue" ? f.amount : 0;
      const credit = kind === "payment" || kind === "refund"
        ? (f.method === "direct_bill" ? 0 : f.amount) : 0;
      return {
        key: f.id, serviceDate: f.date, name: f.label, room: n.r.roomNumbers.join(", "),
        type: folioRowType(kind), notes: f.note ?? "", qty: f.quantity ?? 1,
        debit, credit, signedAmount: debit - credit, unpriced: false,
        status: f.postedAt ? "posted" : f.date <= (opts.businessDate ?? today) ? "posted" : "pending",
        voided: f.voided ?? false, kind, itemId: f.id, createdAt: f.createdAt,
        invoiceId: f.invoiceId ?? undefined, method: f.method,
        pendingMoves: f.pendingMoves ?? 0, transferId: f.transferId ?? undefined,
        folioId: f.folioId ?? n.firstFolioId, taxAmount: f.taxAmount ?? 0,
        postedAt: f.postedAt ?? null, paymentSource: f.paymentSource,
      };
    });
  const arRows: DisplayFolioRow[] = n.arEntries
    .filter((a) => (a.folioId ?? n.firstFolioId) === folioId)
    .map((a): DisplayFolioRow => ({
      key: `ar-${a.id}`,
      serviceDate: a.createdAt ? localDateOfTimestamp(a.createdAt) : today,
      name: a.debtorType === "guest"
        ? `Chuyển sang phải thu (khách bỏ đi${a.folioName ? ` · ${a.folioName}` : ""})`
        : "Chuyển sang phải thu (kênh)",
      room: n.r.roomNumbers.join(", "), type: "Chuyển phải thu",
      notes: a.status === "void" ? "Đã xoá nợ — vẫn trừ khỏi Folio" : "",
      qty: 1, debit: 0, credit: a.amount, signedAmount: -a.amount, unpriced: false,
      status: "posted", voided: false, kind: "transfer", createdAt: a.createdAt,
      folioId: a.folioId ?? n.firstFolioId, arStatus: a.status, debtorType: a.debtorType,
    }));
  return [...roomRows, ...itemRows, ...arRows].sort((a, b) =>
    a.serviceDate < b.serviceDate ? -1 : a.serviceDate > b.serviceDate ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

// ---------- Add Payment cap / hien nut ----------
export function addPaymentCapFor(opts: {
  reservation: Reservation; breakdown: PaymentBreakdown; folioBalance: number;
  source: "channel" | "counter";
}): number {
  const isChannelPay = opts.reservation.paymentCollector === "channel_collect"
    && !isCancelledOrNoShow(opts.reservation);
  if (isChannelPay && opts.source === "channel") return Math.max(0, opts.breakdown.channelRecordable);
  if (isChannelPay) return Math.min(Math.max(0, opts.folioBalance), Math.max(0, opts.breakdown.deskCollectible));
  return Math.max(0, opts.folioBalance);
}
export function maxAddPaymentCap(opts: {
  reservation: Reservation; breakdown: PaymentBreakdown; folioBalances: number[];
}): number {
  return Math.max(0, ...opts.folioBalances.flatMap((folioBalance) => [
    addPaymentCapFor({ ...opts, folioBalance, source: "channel" }),
    addPaymentCapFor({ ...opts, folioBalance, source: "counter" }),
  ]));
}
export const canShowAddPayment = (opts: {
  reservation: Reservation; breakdown: PaymentBreakdown; folioBalances: number[];
}): boolean => maxAddPaymentCap(opts) > 0.005;

// ---------- chua thu tong hop (dashboard) ----------
export function unpaidAggregate(
  reservations: Reservation[], folioItems: FolioItem[], arEntries: ArEntryLike[],
  opts: { currency?: string; pricing?: PricingContext } = {},
): {
  folioUnpaidTotal: number; folioUnpaidCount: number;
  arOpenTotal: number; arOpenCount: number;
  arChannelOpenTotal: number; arChannelOpenCount: number;
  totalUnpaid: number;
} {
  let folioUnpaidTotal = 0;
  let folioUnpaidCount = 0;
  const byRes = new Map<string, FolioItem[]>();
  for (const f of folioItems) { const list = byRes.get(f.reservationId) ?? []; list.push(f); byRes.set(f.reservationId, list); }
  for (const r of reservations) {
    const balance = reservationTotals(r, byRes.get(r.id) ?? [], opts).balance;
    if (balance > 0) { folioUnpaidTotal += balance; folioUnpaidCount++; }
  }
  const ar = arTotalsFor(arEntries);
  return {
    folioUnpaidTotal, folioUnpaidCount,
    arOpenTotal: ar.openTotal, arOpenCount: ar.openCount,
    arChannelOpenTotal: ar.openChannelTotal, arChannelOpenCount: ar.openChannelCount,
    totalUnpaid: folioUnpaidTotal + ar.openTotal,
  };
}

// ---------- ghi chu / khach di cung / nhat ky ----------
export const reservationNoteFromRow = (row: DbRow): ReservationNoteLike => ({
  id: String(row.id), author: String(row.author ?? ""), body: String(row.body ?? ""),
  createdAt: String(row.created_at ?? row.createdAt ?? ""),
});
export const guestNoteFromRow = (row: DbRow): GuestNoteLike => ({
  id: String(row.id), body: String(row.note ?? row.body ?? ""),
  archived: !!(row.archived ?? false), createdAt: String(row.created_at ?? row.createdAt ?? ""),
});
export const activityLogFromRow = (row: DbRow): ActivityLogLike => ({
  id: String(row.id), actorName: String(row.actor_name ?? row.actorName ?? "—"),
  action: String(row.action ?? ""), summary: String(row.summary ?? ""),
  createdAt: String(row.created_at ?? row.createdAt ?? ""),
  details: (row.details ?? undefined) as Record<string, unknown> | undefined,
});
// Dem ghi chu don nhu chi tiet: yeu cau dac biet cu + reservation_notes; ghi chu khach dem rieng.
export function reservationNotesWithSpecial(
  r: Pick<Reservation, "note"> | null | undefined, notes: ReservationNoteLike[],
): ReservationNoteLike[] {
  const special = specialRequestText(r?.note);
  return special
    ? [{ id: "legacy", author: "Yêu cầu đặc biệt", body: special, createdAt: "" }, ...notes]
    : notes;
}
export const activeGuestNotes = (notes: GuestNoteLike[]): GuestNoteLike[] => notes.filter((n) => !n.archived);
export const archivedGuestNotes = (notes: GuestNoteLike[]): GuestNoteLike[] => notes.filter((n) => n.archived);
export function additionalGuestFromRow(g: DbRow): AdditionalGuest {
  return {
    id: String(g.id), reservationId: String(g.reservation_id ?? g.reservationId ?? ""),
    firstName: String(g.first_name ?? g.firstName ?? ""), lastName: String(g.last_name ?? g.lastName ?? ""),
    email: optStr(g.email), phone: optStr(g.phone), mobile: optStr(g.mobile),
    dob: optStr(g.dob), gender: optStr(g.gender), nationality: optStr(g.nationality),
    taxId: optStr(g.tax_id ?? g.taxId), street: optStr(g.street), apt: optStr(g.apt),
    country: optStr(g.country), state: optStr(g.state), city: optStr(g.city),
    roomNumber: optStr(g.room_number ?? g.roomNumber), photoUrl: optStr(g.photo_url ?? g.photoUrl),
    isBooker: g.is_booker ?? g.isBooker ?? false,
    notes: Array.isArray(g.notes) ? (g.notes as AdditionalGuest["notes"]) : [],
    createdAt: optStr(g.created_at ?? g.createdAt),
  };
}
export const additionalGuestName = (g: Pick<AdditionalGuest, "firstName" | "lastName">): string =>
  [g.lastName, g.firstName].filter(Boolean).join(" ") || "Khách đi cùng";
