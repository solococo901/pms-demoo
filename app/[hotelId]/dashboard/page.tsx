"use client";
// AUDIT1266-20261224 — Activity: qua han tra van Dang o + Khach di; qua han den/no-show o dau Khach den, dem cung mot mang.
// AUDIT1265-20261224 — popup don BookingDrawer giong het Dat phong/Lich phong (trang thai/sua/gia han qua chi tiet).
// AUDIT1264-20261224 — du lieu dung chung lib/reservation-data, khop danh sach/chi tiet don.
// AUDIT1263-20261224 — Dashboard kieu Cloudbeds + BookingDrawer phai, search/group, balance, Add Payment offline dung chung RPC.
// AUDIT1258-20261224 — OCC/doanh thu dem dong bo dinh nghia Bao cao chuoi (lib/chain-report): ban = confirmed/in_house/checked_out, ban duoc tru Ngung ban HK + ca 2 loai chan, doanh thu gia tung dem da chot.
// AUDIT1256-20261223 — dashboard.view + checkin/checkout + an tien khi thieu folio.view.
// AUDIT1230-20261222 — bo lich rieng o Tong quan, dung DatePicker dung chung (bam ngoai/Esc dong khong chon).
// REG40FIX-20261216 — ton am hien "Thua N" dong bo lich, khong kep ve 0.
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE29FIX-20261214 — tra som dong bo lich/gan phong/nhan don kenh.
// EARLYOUT1 — app/[hotelId]/dashboard/page.tsx (Tong quan)
// Nhan/tra phong o Tong quan cung xep hang day ton Channex nhu
// chi tiet don / danh sach / lich phong (tra som mo lai dem con lai).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { currentHotelId } from "@/lib/current-hotel";
import { useHotelPermissions } from "@/lib/current-role"; // AUDIT1256-20261223
import { markRoomsDirtyAfterCheckout } from "@/lib/checkout-housekeeping";
import { DEFAULT_LATE_CHECKOUT_POLICY, lateCheckoutLabel, lateCheckoutPolicyFromHotel, lateCheckoutWarnings, type LateCheckoutPolicy } from "@/lib/late-checkout"; // CASE23FIX-20261213
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  type FolioItem,
  type Reservation,
  type Room,
  type RoomHold, type PaymentMethod,
} from "@/lib/mock-data";

import { DatePicker, DateRangePicker } from "@/components/DatePicker"; // AUDIT1230-20261222
import {
  availabilityBreakdown,
  canCheckIn,
  validateFreshCheckout,
  folioExtrasTotal,
  isCancelledOrNoShow,
  folioServiceVatTotal,
  isHoldLive,
  releaseExpiredHolds,
  specialRequestText, validatePayment, // AUDIT1263
  type AvailabilityData,
} from "@/lib/booking-rules";
import {
  isFirstSegment,
  isLastSegment,
  prevSegment,
  splitCheckOutBlock,
  stayFirstCheckIn,
  stayLastCheckOut,
} from "@/lib/split-stay";
import { useToast } from "@/components/Toast";
import { writeAuditLog } from "@/lib/audit-log";
import { formatMoney, formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import { isSoldStatus, nightlyRevenueForDate, unsellableRoomNumbersOn } from "@/lib/chain-report"; // AUDIT1258-20261224
import ConfirmDialog from "@/components/ConfirmDialog";
import BookingDrawer from "@/components/BookingDrawer"; // AUDIT1263
import AddPaymentDrawer, { offlinePaymentMethods } from "@/components/AddPaymentDrawer"; // AUDIT1263
import { callFolioRpc, folioIdempotencyKey } from "@/lib/folio-rpc"; // AUDIT1263
import EarlyCheckoutDialog, { earlyCheckoutInfo, type EarlyCheckoutChoice, type EarlyCheckoutInfo } from "@/components/EarlyCheckoutDialog";
import { adjustedExtrasDue, syncAssignmentCheckout, adjustedServiceItems, applyShortenServiceAdjustment, deleteRetainedEarlyCheckoutLines, insertRetainedEarlyCheckoutLines, isRetainedEarlyCheckoutItem, rollbackRetainedEarlyCheckoutLines, withoutRetainedEarlyCheckoutItems } from "@/lib/early-checkout-services"; // CASE24FIX-20261213
import {
  addPaymentCapFor, arEntryFromRow, arTotalsByReservation, baseRatePeriodsFromRows,
  channelDisplayName, folioBalanceFor, folioItemsFromRows, folioListFor, foliosFromRows,
  guestTotalOf, localDateOfTimestamp, paymentMethodsFromRows, priceOverridesFromRows,
  ratePlansFromRows, reservationFromRow, reservationMarkers, reservationStatusLabel,
  reservationTagsFor, reservationTotals, roomsByReservation, sourceLabelForReservation,
  sourceNamesFromRows, tagsMapFromRows, unpaidAggregate,
  type ArEntryLike, type FolioLikeFull, type PricingContext,
} from "@/lib/reservation-data"; // AUDIT1264-20261224


const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

// SPLITFIX1: lay het trang Supabase (toi da 1000 dong/lan), build phai
// co ORDER BY on dinh.
async function pagedRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  try {
    const out = (await (fetchAllPages as (b: typeof build) => Promise<unknown>)(build)) as
      | T[]
      | { data?: T[] | null; error?: { message: string } | null };
    if (Array.isArray(out)) return { data: out, error: null };
    return { data: out?.data ?? [], error: out?.error ?? null };
  } catch (e) {
    return { data: [], error: { message: e instanceof Error ? e.message : String(e) } };
  }
}

// ---------- small date/money helpers ----------
const DAY_MS = 24 * 60 * 60 * 1000;
const toDate = (iso: string) => new Date(iso + "T12:00:00");
const localISO = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const addDays = (iso: string, n: number) =>
  localISO(new Date(toDate(iso).getTime() + n * DAY_MS));
const nightsBetween = (a: string, b: string) =>
  Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY_MS);
const fmtDate = (iso: string) => {
  const d = toDate(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
};
const WEEKDAYS = [
  "Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy",
];
const MONTHS = [
  "Tháng 1", "Tháng 2", "Tháng 3", "Tháng 4", "Tháng 5", "Tháng 6",
  "Tháng 7", "Tháng 8", "Tháng 9", "Tháng 10", "Tháng 11", "Tháng 12",
];
const WEEKDAYS_SHORT = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];


const HK_CHIP: Record<string, { label: string; cls: string }> = {
  dirty: { label: "Chưa dọn", cls: "bg-danger-soft text-danger" },
  in_progress: { label: "Đang dọn", cls: "bg-warning-soft text-warning" },
  out_of_order: { label: "Ngừng bán", cls: "bg-surface-muted text-muted" },
};

type TabKey =
  | "arrivals" | "departures" | "inhouse" | "stayovers"
  | "bookings" | "cancelations" | "overbookings";

type Block = { roomNumber: string; fromDate: string; toDate: string; kind: string };

const PAGE_DAYS = 14; // luoi Phong trong: 14 ngay / trang

function DashboardPage() {
  const { showToast } = useToast();
  const router = useRouter(); // AUDIT1263
  // Khach san lay tu URL /h/[hotelId] khi co; neu khong thi dung khach san da luu theo tab.
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perm = useHotelPermissions(HOTEL_ID); // AUDIT1256-20261223
  const canMoney = perm.can("folio.view"); // AUDIT1256: an so tien khi khong co quyen Folio
  const permTitle = (ok: boolean, label: string) => (ok ? undefined : `Vai của bạn không có quyền ${label} ở tòa này`);
  // FIN1 — tien te doc tu hotels.currency (khong gan cung theo ten KS).
  const [currency, setCurrency] = useState("VND");
  const fmtMoney = (n: number) => formatMoneyExact(n, currency); // CURR3: so chinh xac, giu xu USD
  // Bat dau RONG — khong dung du lieu mau lam nen (lo #31: man hinh
  // tung hien so lieu cua khach san mau MARK truoc khi tai xong).
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [folioItems, setFolioItems] = useState<FolioItem[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [holds, setHolds] = useState<RoomHold[]>([]);
  const [hotelName, setHotelName] = useState("");
  const [checkInTime, setCheckInTime] = useState("14:00"); // CASE14FIX-20261213
  const [latePolicy, setLatePolicy] = useState<LateCheckoutPolicy>(DEFAULT_LATE_CHECKOUT_POLICY); // CASE23FIX-20261213
  const [typeNames, setTypeNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState("");
// Hop xac nhan dung chung (thay cho confirm() cua trinh duyet).
  const [earlyReq, setEarlyReq] = useState<{ reservation: Reservation; info: EarlyCheckoutInfo; extrasDue: number; extrasDueKeep: number; onChoose: (c: EarlyCheckoutChoice) => void } | null>(null);
  const [confirmReq, setConfirmReq] = useState<{ message: string; confirmLabel: string; resolve: (ok: boolean) => void } | null>(null);
  function askConfirm(message: string, confirmLabel = "Xác nhận") {
    return new Promise<boolean>((resolve) => setConfirmReq({ message, confirmLabel, resolve }));
  }
  const [tab, setTab] = useState<TabKey>("arrivals");
  const [selectedId, setSelectedId] = useState<string | null>(null); // AUDIT1263
  const [activitySearch, setActivitySearch] = useState(""); // AUDIT1263
  const [groupReservations, setGroupReservations] = useState(false); // AUDIT1263
  const [payMethods, setPayMethods] = useState<PaymentMethod[]>([]);
  const [allFolios, setAllFolios] = useState<FolioLikeFull[]>([]);
  const [sourceNames, setSourceNames] = useState<Map<string, string>>(new Map()); // AUDIT1264
  const [arEntries, setArEntries] = useState<ArEntryLike[]>([]); // AUDIT1264
  const [pricing, setPricing] = useState<PricingContext>({}); // AUDIT1264: trong so gia tung dem nhu chi tiet
  const [extensionLinks, setExtensionLinks] = useState<Record<string, string>>({}); // AUDIT1264
  const [businessDate, setBusinessDate] = useState<string | null>(null);
  const [payOpen, setPayOpen] = useState(false); const [payBusy, setPayBusy] = useState(false);
  const [payFolioId, setPayFolioId] = useState("default"); const [payRoom, setPayRoom] = useState("");
  const [payAmount, setPayAmount] = useState(0); const [payAmountText, setPayAmountText] = useState("");
  const [payMethod, setPayMethod] = useState(""); const [payNote, setPayNote] = useState("");
  const [payDate, setPayDate] = useState(() => localISO(new Date()));
  const [paySource, setPaySource] = useState<"channel"|"counter">("counter");
  const payIntentKey = useRef(""); const statusBusyRef = useRef<Set<string>>(new Set());
  const [showAllArrivals, setShowAllArrivals] = useState(false);

  // Ngay xem Activity (mac dinh: hom nay that, khong phai ngay mau)
  const [selectedDate, setSelectedDate] = useState(() => localISO(new Date()));
  // Khoang ngay Forecast (mac dinh: 28 dem tu hom nay, nhu anh mau)
  const [fcFrom, setFcFrom] = useState(() => localISO(new Date()));
  const [fcTo, setFcTo] = useState(() => addDays(localISO(new Date()), 28));
  const [chartMode, setChartMode] = useState<"booked" | "available">("booked");
  const [availPage, setAvailPage] = useState(0);
  const loadSeqRef = useRef(0); // AUDIT1264: tai lai nhanh khong de ket qua cu de len moi
  // Tien kenh dang no (So phai thu) + ngay tra phong that theo nhat ky
  // (de tinh Khach di cho don tra som) — tai kem trong loader.
  const [checkoutDayByRes, setCheckoutDayByRes] = useState<Record<string, string>>({});

  const totalRooms = rooms.length;
  const outOfService = rooms.filter(
    (r) => r.housekeepingStatus === "out_of_order"
  ).length;
  // AUDIT1258-20261224: phong ban duoc cua ngay dang xem = tong phong
  // tru Ngung ban (HK) va ca 2 loai chan phong dem do (khop /chain).
  const sellableUnits = Math.max(
    totalRooms - unsellableRoomNumbersOn(rooms, blocks, selectedDate).size, 0);
  // Phong chua don + tien chua thu (hien tren Tong quan).
  const dirtyRooms = rooms.filter((r) => r.housekeepingStatus === "dirty").length;
  // AUDIT1264: chua thu = so du Folio (computeTaxLines) + AR con mo; rieng kenh loc debtor_type.
  const unpaidAgg = unpaidAggregate(reservations, folioItems, arEntries, { currency, pricing: { ...pricing, currency } });
  const unpaidTotal = unpaidAgg.folioUnpaidTotal;
  const unpaidCount = unpaidAgg.folioUnpaidCount;
  const channelOutstanding = unpaidAgg.arChannelOpenTotal;
  const arOpenCount = unpaidAgg.arChannelOpenCount;
  const roomTypeOf = useMemo(() => {
    const m = new Map<string, string>();
    rooms.forEach((r) => m.set(r.number, r.roomTypeId));
    return m;
  }, [rooms]);
  const roomStatusOf = useMemo(() => {
    const m = new Map<string, string>();
    rooms.forEach((r) => m.set(r.number, r.housekeepingStatus));
    return m;
  }, [rooms]);

  // Ten loai phong lay tu DB (khong dung ten mau); chua tai xong thi hien ma loai.
  const typeNameOf = (tid: string) => typeNames[tid] ?? tid;

  // Du lieu dung chung cho bo kiem tra khi doi trang thai (Check-in /
  // Check-out): phong + don + chan phong (doi ve dung hinh dang
  // RoomBlock cua bo kiem tra). Khong can dong ban theo kenh o day.
  const availData: AvailabilityData = useMemo(
    () => ({
      rooms,
      reservations,
      blocks: blocks.map((b, i) => ({
        id: `blk-${i}`,
        roomNumber: b.roomNumber,
        from: b.fromDate,
        to: b.toDate,
        kind: b.kind as "out_of_order" | "out_of_service",
        reason: "",
      })),
      invBlocks: [],
      holds,
      checkInTime,
    }),
    [rooms, reservations, blocks, holds, checkInTime],
  );

  // ----- LOAD this hotel's rooms + reservations + blocks -----
  // AUDIT1264: nap du tags/nguon/gia goi/AR/folio nhu danh sach + chi tiet;
  // loi folio/AR/gia thi bao loi (khong hien so 0 gia), tai lai co seq chong race.
  const loadDashboard = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    setLoading(true);
    void releaseExpiredHolds(HOTEL_ID, ACCOUNT_ID);
    const [hotelRes, roomsRes, resRes, blocksRes, typesRes, arRes, folioRes, holdsRes, pmRes, foliosRes, auditRes, gpRes, srcRes, plansRes, baseRes, extRes] = await Promise.all([
      supabase.from("hotels").select("name, currency, check_in_time, check_out_time, profile, business_date").eq("id", HOTEL_ID).single(),
      pagedRows((from, to) => supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID).order("number", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("booked_at", { ascending: false }).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("room_types").select("id, name").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("ar_entries").select("id, reservation_id, amount, paid_amount, status, debtor_type, folio_id, folio_name, created_at").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("folio_items").select("*").eq("hotel_id", HOTEL_ID).order("date", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("payment_methods").select("code, name, kind, active, display_pms, display_booking, is_default, sort_order").eq("hotel_id", HOTEL_ID).order("sort_order", { ascending: true }).order("code", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("folios").select("id, reservation_id, name, created_at").eq("hotel_id", HOTEL_ID).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("audit_logs").select("id, entity_id, created_at").eq("hotel_id", HOTEL_ID).eq("action", "booking_checked_out").eq("entity_type", "reservation").gte("created_at", new Date(Date.now() - 90 * 86400000).toISOString()).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("guest_profiles").select("key, tags").eq("hotel_id", HOTEL_ID).order("key", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("reservation_sources").select("id, name").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
      supabase.from("reservations").select("id, extension_of_id").eq("hotel_id", HOTEL_ID).not("extension_of_id", "is", null),
    ]);
    if (stale()) return;
    const err =
      hotelRes.error ?? roomsRes.error ?? resRes.error ?? blocksRes.error ?? typesRes.error
      ?? arRes.error ?? folioRes.error ?? plansRes.error ?? baseRes.error;
    if (err) { setDbError(err.message); setLoading(false); return; }
    setDbError("");
    const resIdSet = new Set((resRes.data ?? []).map((r) => r.id));
    const rrRes = await pagedRows((from, to) =>
      supabase.from("reservation_rooms").select("reservation_id, room_number, locked")
        .order("reservation_id", { ascending: true }).order("room_number", { ascending: true }).range(from, to),
    );
    if (stale()) return;
    if (rrRes.error) { setDbError(rrRes.error.message); setLoading(false); return; }
    let priceRows: Record<string, unknown>[] = [];
    if ((plansRes.data ?? []).length > 0) {
      const priceRes = await pagedRows((from, to) =>
        supabase.from("rate_prices").select("rate_plan_id, date, price")
          .in("rate_plan_id", (plansRes.data ?? []).map((plan) => plan.id))
          .order("rate_plan_id", { ascending: true }).order("date", { ascending: true }).range(from, to),
      );
      if (stale()) return;
      if (priceRes.error) { setDbError(priceRes.error.message); setLoading(false); return; }
      priceRows = priceRes.data as Record<string, unknown>[];
    }
    const hotelCurrency = (hotelRes.data?.currency as string | undefined) ?? "VND";
    const basePeriods = baseRatePeriodsFromRows(baseRes.data as Record<string, unknown>[]);
    const ratePlans = ratePlansFromRows(plansRes.data as Record<string, unknown>[], priceRows);
    const pricingCtx: PricingContext = {
      ratePlans, baseRatePeriods: basePeriods,
      priceOverrides: priceOverridesFromRows(ratePlans, priceRows, basePeriods, hotelCurrency),
      currency: hotelCurrency,
    };
    if (hotelRes.data) {
      setHotelName(hotelRes.data.name);
      if (hotelRes.data.currency) setCurrency(hotelRes.data.currency as string);
      if (hotelRes.data.check_in_time) setCheckInTime(String(hotelRes.data.check_in_time).slice(0, 5));
      setLatePolicy(lateCheckoutPolicyFromHotel(hotelRes.data)); // CASE23FIX-20261213
    }
    const tnames: Record<string, string> = {};
    for (const t of typesRes.data ?? []) tnames[t.id] = t.name;
    setTypeNames(tnames);
    setRooms((roomsRes.data ?? []).map((r) => ({
      number: r.number, roomTypeId: r.room_type_id,
      housekeepingStatus: (r.housekeeping_status ?? "clean") as Room["housekeepingStatus"],
    })));
    setBlocks((blocksRes.data ?? []).map((b) => ({
      roomNumber: b.room_number, fromDate: b.from_date,
      toDate: b.to_date, kind: b.kind,
    })));
    setHolds(
      (holdsRes.data ?? []).map((h) => ({
        id: h.id,
        roomNumber: h.room_number,
        from: h.from_date,
        to: h.to_date,
        guestName: h.guest_name ?? "",
        guestPhone: h.guest_phone ?? "",
        reason: h.reason ?? "",
        expiresAt: h.expires_at,
        status: h.status,
      })).filter((h) => isHoldLive(h)),
    );
    const { roomsMap, lockedMap } = roomsByReservation(rrRes.data as Record<string, unknown>[], resIdSet);
    const arList = (arRes.data ?? []).map((row) => arEntryFromRow(row as Record<string, unknown>));
    const arByRes = arTotalsByReservation(arList);
    setArEntries(arList);
    // Ngay tra phong that theo nhat ky (gio dia phuong, khong lay ngay UTC).
    const coMap: Record<string, string> = {};
    for (const row of auditRes.data ?? []) {
      const d = localDateOfTimestamp(row.created_at);
      if (!coMap[row.entity_id] || d > coMap[row.entity_id]) coMap[row.entity_id] = d;
    }
    setCheckoutDayByRes(coMap);
    const folioList = folioItemsFromRows(folioRes.data as Record<string, unknown>[]);
    const folioByRes = new Map<string, FolioItem[]>();
    for (const item of folioList) {
      const list = folioByRes.get(item.reservationId) ?? [];
      list.push(item);
      folioByRes.set(item.reservationId, list);
    }
    setFolioItems(folioList);
    setPayMethods(paymentMethodsFromRows(pmRes.data as Record<string, unknown>[]));
    setAllFolios(foliosFromRows(foliosRes.data as Record<string, unknown>[]));
    setSourceNames(sourceNamesFromRows(srcRes.error ? [] : srcRes.data as Record<string, unknown>[]));
    setPricing(pricingCtx);
    if (!extRes.error && extRes.data) {
      const links: Record<string, string> = {};
      for (const row of extRes.data as { id: string; extension_of_id: string }[]) links[row.id] = row.extension_of_id;
      setExtensionLinks(links);
    }
    if ((hotelRes.data as any)?.business_date) setBusinessDate(String((hotelRes.data as any).business_date));
    const tagsMap = tagsMapFromRows(gpRes.error ? [] : gpRes.data as Record<string, unknown>[]);
    setReservations((resRes.data ?? []).map((row) => {
      const ar = arByRes.get(row.id);
      return reservationFromRow(row as Record<string, unknown>, {
        roomNumbers: roomsMap.get(row.id) ?? [],
        lockedRooms: lockedMap.get(row.id) ?? [],
        tags: reservationTagsFor(row as Record<string, unknown>, tagsMap),
        transferredAmount: ar?.transferred ?? 0,
        transferredChannelAmount: ar?.transferredChannel ?? 0,
        writtenOffAmount: ar?.writtenOff ?? 0,
        folioItems: folioByRes.get(row.id) ?? [],
        currency: hotelCurrency,
        pricing: pricingCtx,
      });
    }));
    // NIGHTAUDIT1 — tu dong chay kiem dem sau 2h sang khi mo app.
    void (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        await fetch("/api/night-audit/run", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ hotelId: HOTEL_ID, auto: true }),
        });
      } catch {
        // Loi mang / chua cai khoa service_role: bo qua, khong bao gi.
      }
    })();
    if (!stale()) setLoading(false);
  }, [HOTEL_ID]);
  useEffect(() => { void loadDashboard(); }, [loadDashboard]);

  // Does this booking occupy rooms on the given night?
  const covers = (r: Reservation, day: string) =>
    (r.status === "confirmed" || r.status === "in_house") &&
    r.checkIn <= day &&
    day < r.checkOut;

  // AUDIT1258-20261224: phong khong ban duoc 1 dem (Ngung ban HK +
  // Blocked Dates + Out of Service), dung chung dinh nghia /chain.
  const unsellableRoomsOn = (day: string) => unsellableRoomNumbersOn(rooms, blocks, day);
  // REG40FIX-20261216: cung phep dem voi Lich phong/Lich gia; am = thua don.
  const roomsLeftOn = (day: string, typeId?: string) => {
    if (typeId) return availabilityBreakdown(availData, typeId, day).left;
    return [...new Set(rooms.map((r) => r.roomTypeId))].reduce((sum, tid) => sum + availabilityBreakdown(availData, tid, day).left, 0);
  };

  // ---------- occupancy donut (selected date) ----------
  const occupiedUnits = useMemo(() => {
    let n = 0;
    // AUDIT1258-20261224: dem da ban gom ca don da tra phong (OCC thuc
    // te cua dem do), khong kep o so phong ban duoc — ban vuot ton thi
    // OCC tren 100% nhu /chain. covers() van giu cho kiem tra con phong.
    reservations
      .filter((r) => isSoldStatus(r.status) && r.checkIn <= selectedDate && selectedDate < r.checkOut)
      .forEach((r) => { n += Math.max(r.roomNumbers.length, 1); });
    return n;
  }, [reservations, selectedDate]);
  const occupancyPct =
    sellableUnits > 0 ? Math.round((occupiedUnits / sellableUnits) * 10000) / 100 : 0;
  const blockedDates = blocks.filter(
    (b) => b.fromDate <= selectedDate && selectedDate <= b.toDate
  ).length;
  const selDate = toDate(selectedDate);

  // ---------- Activity lists (selected date) ----------
  // SPLIT1: khach tach ky chi den 1 lan (doan dau), chi di 1 lan (doan
  // cuoi) — ngay den/di tinh theo CA ky o, khong theo tung doan.
  const todayISO = localISO(new Date());
  // AUDIT1266: don confirmed da qua ngay den ma chua nhan phong khong
  // duoc bien mat khoi Activity. No nam o dau tab Khach den (qua han
  // den; het ky o thi can xu ly no-show), dem chung vao tab/badge/footer.
  // Moc qua han khong vuot hom nay: xem ngay mai thi khach den hom nay
  // chua phai qua han.
  const overdueArrivalBefore = selectedDate < todayISO ? selectedDate : todayISO;
  const arrivalsOverdue = reservations
    .filter(
      (r) =>
        r.status === "confirmed" &&
        isFirstSegment(r, reservations) &&
        stayFirstCheckIn(r, reservations) < overdueArrivalBefore
    )
    .sort((a, b) => stayFirstCheckIn(a, reservations).localeCompare(stayFirstCheckIn(b, reservations)));
  const arrivalsDue = reservations.filter(
    (r) =>
      r.status === "confirmed" &&
      isFirstSegment(r, reservations) &&
      stayFirstCheckIn(r, reservations) === selectedDate
  );
  const arrivals = [...arrivalsOverdue, ...arrivalsDue];
  const arrivalsPlus = [
    ...arrivals,
    ...reservations.filter(
      (r) =>
        r.status === "confirmed" &&
        isFirstSegment(r, reservations) &&
        stayFirstCheckIn(r, reservations) === addDays(selectedDate, 1)
    ),
  ];
  // AUDIT1266: khach da nhan phong ma qua ngay tra van dang o that —
  // hien o ca Dang o lan Khach di (qua han tra) cho den khi tra phong.
  // Xem ngay tuong lai: don chua qua han tra thi khong keo vao Dang o.
  const inHouse = reservations.filter(
    (r) =>
      r.status === "in_house" &&
      r.checkIn <= selectedDate &&
      (selectedDate <= r.checkOut || r.checkOut < todayISO)
  );
  // "Khach di": tra dung ngay, tra som trong ngay (lay ngay tra that tu
  // nhat ky — ngay tra theo don o tuong lai), va don qua han chua tra.
  const departures = reservations.filter((r) => {
    if (!isLastSegment(r, reservations)) return false;
    const lastOut = stayLastCheckOut(r, reservations);
    if (r.status === "in_house") return lastOut <= selectedDate;
    // AUDIT1266: confirmed chua nhan phong khong phai Khach di — no o
    // tab Khach den dang qua han den/no-show ke ca khi da toi ngay tra.
    if (r.status === "checked_out") {
      const day = checkoutDayByRes[r.id];
      return day ? day === selectedDate : lastOut === selectedDate;
    }
    return false;
  });
  const stayovers = inHouse.filter(
    (r) =>
      stayFirstCheckIn(r, reservations) < selectedDate &&
      stayLastCheckOut(r, reservations) > selectedDate
  );
  const bookingsToday = reservations.filter(
    (r) =>
      r.createdAt === selectedDate &&
      r.status !== "cancelled" &&
      isFirstSegment(r, reservations)
  );
  const cancelations = reservations.filter((r) => r.status === "cancelled");

  // An unassigned booking is an OVERBOOKING only when no room of
  // its type is free for the whole stay.
  const canFit = (b: Reservation) => {
    const nights = Array.from({ length: nightsBetween(b.checkIn, b.checkOut) },
      (_, i) => addDays(b.checkIn, i));
    return rooms.filter(
      (room) => room.roomTypeId === b.roomTypeId &&
        room.housekeepingStatus !== "out_of_order"
    ).some((room) =>
      nights.every(
        (night) =>
          !reservations.some(
            (other) =>
              other.id !== b.id &&
              covers(other, night) &&
              other.roomNumbers.includes(room.number)
          )
      )
    );
  };
  const overbookings = reservations.filter(
    (r) => r.status === "confirmed" && r.roomNumbers.length === 0 && !canFit(r)
  );

  const sumGuests = (list: Reservation[]) =>
    list.reduce((s, r) => s + guestTotalOf(r), 0); // AUDIT1264: khong tu cong 1 khach
  const departuresOverdue = departures.filter(
    (r) => r.status === "in_house" && stayLastCheckOut(r, reservations) < selectedDate
  );
  const TABS: { key: TabKey; label: string; value: number; badge?: number; alert?: number }[] = [
    { key: "arrivals", label: "Khách đến", value: arrivals.length, badge: sumGuests(arrivals), alert: arrivalsOverdue.length },
    { key: "departures", label: "Khách đi", value: departures.length, badge: sumGuests(departures), alert: departuresOverdue.length },
    { key: "inhouse", label: "Đang ở", value: inHouse.length },
    { key: "stayovers", label: "Ở tiếp", value: stayovers.length },
    { key: "bookings", label: "Đơn mới", value: bookingsToday.length },
    { key: "cancelations", label: "Huỷ", value: cancelations.length },
    { key: "overbookings", label: "Bán lố", value: overbookings.length },
  ];
  const listForTab: Record<TabKey, Reservation[]> = {
    arrivals: showAllArrivals ? arrivalsPlus : arrivals,
    departures,
    inhouse: inHouse,
    stayovers,
    bookings: bookingsToday,
    cancelations,
    overbookings,
  };
  const arrivalsShown = showAllArrivals ? arrivalsPlus : arrivals;
  const q = activitySearch.trim().toLowerCase();
  const searchedRows = q ? listForTab[tab].filter((r) => [perm.can("guests.view") ? r.guestName : "", r.id, perm.can("guests.view") ? r.guestPhone : "", r.roomNumbers.join(" "), typeNameOf(r.roomTypeId)].join(" ").toLowerCase().includes(q)) : listForTab[tab];
  const rows = groupReservations ? [...searchedRows].sort((a,b)=>(a.groupId??a.id).localeCompare(b.groupId??b.id)) : searchedRows;
  const selected = reservations.find((r)=>r.id===selectedId) ?? null;
  const totalsOf = (r: Reservation) => reservationTotals(r, folioItems, { currency, pricing: { ...pricing, currency } });
  const balanceOf = (r: Reservation) => totalsOf(r).balance;
  // AUDIT1264 Add Payment: cap/so du folio/trong so dem dung chung voi danh sach + chi tiet.
  const payDetail = selected; const payItems = payDetail ? folioItems.filter((f)=>f.reservationId===payDetail.id) : [];
  const payTotals = payDetail ? totalsOf(payDetail) : null;
  const payFolios = payDetail ? folioListFor(payDetail.id, allFolios) : [];
  const payFirstFolioId = payFolios[0]?.id ?? "default";
  const payRoomNights = payTotals?.roomNights ?? [];
  const payFolioCtx = payDetail ? { reservation: payDetail, items: payItems, folios: payFolios, arEntries, currency, pricing: { ...pricing, currency }, totals: payTotals ?? undefined } : null;
  const folioBalance = (fid:string) => payFolioCtx ? folioBalanceFor(payFolioCtx, fid) : 0;
  const payBreakdown = payTotals?.breakdown ?? null;
  const isChannelPay = payDetail?.paymentCollector==="channel_collect" && !isCancelledOrNoShow(payDetail);
  const payIsChannel = !!isChannelPay && paySource!=="counter";
  const payCapFor = (fid:string,source:"channel"|"counter") => payDetail && payBreakdown
    ? addPaymentCapFor({ reservation: payDetail, breakdown: payBreakdown, folioBalance: folioBalance(fid), source }) : 0;
  const payCap = payCapFor(payFolioId,paySource); const offlinePayMethods = offlinePaymentMethods(payMethods,payIsChannel);
  function openAddPayment(){ if(!perm.can("folio.payment")){showToast("Vai của bạn không có quyền thu tiền ở tòa này.","error");return;} if(!payDetail)return; const source=isChannelPay?"channel":"counter"; const fid=payFolios.find((f)=>payCapFor(f.id,source)>0.005)?.id??payFolios.find((f)=>folioBalance(f.id)>0)?.id??payFirstFolioId; setPayFolioId(fid);setPaySource(source);setPayRoom(payDetail.roomNumbers[0]??""); const cap=payCapFor(fid,source); setPayAmount(cap);setPayAmountText(cap?String(cap):"");setPayMethod("");setPayNote("");setPayDate(businessDate??localISO(new Date()));payIntentKey.current=folioIdempotencyKey();setPayOpen(true); }
  async function submitAddPayment(){ if(!payDetail||payBusy)return; if(!perm.can("folio.payment")){showToast("Vai của bạn không có quyền thu tiền ở tòa này.","error");return;} const check=validatePayment(payAmount,payCap,currency); if(!check.ok){showToast(check.error??"Có lỗi xảy ra.","error");return;} if(!offlinePayMethods.some((m)=>m.code===payMethod)){showToast("Chọn Payment method offline (tiền mặt/chuyển khoản) — Add Payment không trừ thẻ.","error");return;} if(payDate>localISO(new Date())){showToast("Ngày ghi không được sau hôm nay.","error");return;} if(businessDate&&payDate<businessDate){showToast(`Ngày ghi đã chốt kiểm đêm — chọn ngày làm việc ${fmtDate(businessDate)}.`,"error");return;} const recentSame=payItems.some((f)=>!f.voided&&!f.transferId&&f.amount>0&&(f.kind==="payment"||(!f.kind&&f.method))&&(f.folioId??payFirstFolioId)===payFolioId&&Math.abs(f.amount-payAmount)<0.01&&f.method===payMethod&&f.date===payDate&&(f.paymentSource??(f.label.startsWith("Kênh trả tiền")?"channel":"counter"))===(payIsChannel?"channel":"counter")&&(f.note??"").trim()===payNote.trim()&&f.createdAt&&Date.now()-new Date(f.createdAt).getTime()<10000); if(recentSame&&!(await askConfirm(`Vừa ghi khoản thu giống hệt ${fmtMoney(payAmount)} chưa đầy 10 giây. Ghi thêm một khoản nữa?`,"Đúng, ghi thêm")))return; setPayBusy(true); try{ const {result,error}=await callFolioRpc("folio_post_payment_atomic",{idempotencyKey:payIntentKey.current,reservationId:payDetail.id,folioId:payFolioId,amount:payAmount,method:payMethod,source:payIsChannel?"channel":"counter",date:payDate,note:payNote.trim()||null,roomNights:payRoomNights.map((n)=>({date:n.date,price:n.price}))}); if(error||!result){showToast("Ghi nhận thanh toán không thành công: "+(error??"không có kết quả"),"error");return;} const items=[...(result.item?[result.item]:[]),...(result.items??[])]; if(items.length)setFolioItems((prev)=>{const byId=new Map(prev.map((f)=>[f.id,f]));items.forEach((it)=>byId.set(it.id,it));return [...byId.values()];}); if(typeof result.paidAmount==="number")setReservations((prev)=>prev.map((r)=>r.id===payDetail.id?{...r,paidAmount:result.paidAmount as number}:r)); setPayOpen(false); showToast(`Đã ghi nhận thanh toán ${fmtMoney(payAmount)}.`,"success"); } finally{setPayBusy(false);} }

  const setStatus = async (id: string, status: Reservation["status"], earlyChoice?: EarlyCheckoutChoice) => {
    if (statusBusyRef.current.has(id)) return; statusBusyRef.current.add(id);
    try { await setStatusInner(id,status,earlyChoice); } finally { statusBusyRef.current.delete(id); }
  };
  const setStatusInner = async (id: string, status: Reservation["status"], earlyChoice?: EarlyCheckoutChoice) => {
    // AUDIT1256-20261223: chan o handler, khong chi an nut.
    if (status === "in_house" && !perm.can("reservations.checkin")) { showToast("Vai của bạn không có quyền nhận phòng ở tòa này.", "error"); return; }
    if (status === "checked_out" && !perm.can("reservations.checkout")) { showToast("Vai của bạn không có quyền trả phòng ở tòa này.", "error"); return; }
    if (status !== "in_house" && status !== "checked_out" && !perm.can("reservations.edit")) { showToast("Vai của bạn không có quyền sửa đơn ở tòa này.", "error"); return; }
    const r = reservations.find((x) => x.id === id);
    if (!r) return;
    // Chay qua bo kiem tra dung chung truoc khi doi trang thai
    // (giong trang Dat phong / Lich phong): nhan phong chan khi
    // chua gan phong, phong hong hoac phong chua don; tra phong chan khi con no.
    // Chi cap nhat man hinh sau khi luu xong (khong cap nhat truoc).
    if (status === "in_house") {
      const prev = prevSegment(r, reservations);
      if (prev && prev.status !== "checked_out") {
        showToast("Đây là đoạn sau của kỳ tách — khách chỉ vào đoạn này bằng nút Chuyển phòng ở trang chi tiết đơn, không nhận phòng riêng ở Tổng quan.", "error");
        return;
      }
      const check = canCheckIn(availData, r, { all: reservations });
      if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
      if (check.warnings.length > 0 && !(await askConfirm(`Cảnh báo nhận phòng:\n${check.warnings.join("\n")}\n\nNhân viên xác nhận cho khách nhận phòng?`, "Xác nhận nhận phòng"))) return;
    } else if (status === "checked_out") {
      const splitBlock = splitCheckOutBlock(r, reservations, folioItems, currency);
      if (splitBlock) { showToast(splitBlock, "error"); return; }
      const early = earlyCheckoutInfo(r, localISO(new Date()), currency);
      if (early && !earlyChoice) { setEarlyReq({ reservation: r, info: early, extrasDue: adjustedExtrasDue(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id), Math.max(1, nightsBetween(r.checkIn, early.actualCheckOut)), currency), extrasDueKeep: folioExtrasTotal(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id)) + folioServiceVatTotal(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id)), onChoose: (c) => void setStatus(id, status, c) }); return; }
      const effectiveTotal = early && earlyChoice === "shorten" ? early.newTotal : r.totalAmount;
      const ownItems = withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id);
      const extrasDue = early && earlyChoice === "shorten" ? adjustedExtrasDue(ownItems, Math.max(1, nightsBetween(r.checkIn, early.actualCheckOut)), currency) : folioExtrasTotal(ownItems) + folioServiceVatTotal(ownItems);
      const check = await validateFreshCheckout(HOTEL_ID, r.id, early && earlyChoice === "shorten" ? { shorten: early } : undefined);
      if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
      const lateWarnings = lateCheckoutWarnings(r, latePolicy, reservations, new Date(), currency); const allWarnings = [...check.warnings, ...lateWarnings]; if (allWarnings.length > 0 && !(await askConfirm(`Cảnh báo trả phòng:\n${allWarnings.join("\n")}\n\nNhân viên xác nhận cho khách trả phòng?`, "Xác nhận trả phòng"))) return;
    }
    const early = status === "checked_out" ? earlyCheckoutInfo(r, localISO(new Date()), currency) : null;
    const shorten = !!(early && earlyChoice === "shorten");
    const keepMoney = !!(early && !early.isChannel && earlyChoice === "keep"); // CASE24FIX-20261213
    const directEarly = !!(early && !early.isChannel);
    let retained: Awaited<ReturnType<typeof insertRetainedEarlyCheckoutLines>> | null = null;
    if (keepMoney) {
      retained = await insertRetainedEarlyCheckoutLines(HOTEL_ID, ACCOUNT_ID, r, early!, currency);
      if (retained.error) { showToast("Chưa ghi được doanh thu phòng đêm chưa ở nên chưa trả phòng: " + retained.error, "error"); return; }
    } else if (shorten) {
      const del = await deleteRetainedEarlyCheckoutLines(id, early!);
      if (del.error) { showToast("Chưa gỡ được dòng giữ tiền cũ nên chưa trả phòng: " + del.error, "error"); return; }
    }
    const actualCheckOutDate = status === "checked_out" ? (early?.actualCheckOut ?? localISO(new Date())) : undefined; // CASE29FIX-20261214
    const assignmentSync = status === "checked_out" ? await syncAssignmentCheckout(r, actualCheckOutDate!) : null;
    if (assignmentSync?.error) { if (retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds); showToast("Chưa đồng bộ được ngày kết thúc phòng đã gán nên chưa trả phòng: " + assignmentSync.error, "error"); return; }
    const { data: updatedRows, error } = await supabase.from("reservations").update(shorten || keepMoney ? { status, check_out: early!.actualCheckOut, total_amount: early!.newTotal, nightly_rates: early!.trimmedNightlyRates, actual_check_out_date: actualCheckOutDate, early_checkout: true } : directEarly ? { status, check_out: early!.actualCheckOut, actual_check_out_date: actualCheckOutDate, early_checkout: true } : status === "checked_out" ? { status, actual_check_out_date: actualCheckOutDate, early_checkout: !!early } : { status })
      .eq("id", id).eq("status", r.status).eq("check_in", r.checkIn).eq("check_out", r.checkOut)
      .select("id");
    if (error) { await assignmentSync?.rollback(); if (retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds); return setDbError(error.message); }
    if (!updatedRows || updatedRows.length === 0) {
      await assignmentSync?.rollback();
      if (retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds);
      showToast("Đơn này vừa bị sửa ở tab/máy khác — tải lại trang rồi làm lại. Chưa ghi gì thêm.", "error");
      return;
    }
    if (retained) setFolioItems((prev) => [...prev.filter((f) => !retained!.items.some((x) => x.id === f.id)), ...retained!.items]);
    if (shorten) setFolioItems((prev) => prev.filter((f) => !isRetainedEarlyCheckoutItem(f, id)));
    if (shorten) { const svc = await applyShortenServiceAdjustment(HOTEL_ID, ACCOUNT_ID, id, r.guestName, Math.max(1, nightsBetween(r.checkIn, early!.actualCheckOut)), currency); if (svc.error) showToast("Đã trả phòng nhưng chưa rút ngắn được dịch vụ theo đêm: " + svc.error, "error"); else setFolioItems((prev) => adjustedServiceItems(prev.filter((f) => f.reservationId === id), Math.max(1, nightsBetween(r.checkIn, early!.actualCheckOut)), currency).concat(prev.filter((f) => f.reservationId !== id))); }
    setReservations((prev) =>
      prev.map((x) => (x.id === id ? { ...x, status, ...(status === "checked_out" ? { actualCheckOutDate, earlyCheckout: !!early } : {}), ...(shorten || keepMoney ? { checkOut: early!.actualCheckOut, totalAmount: early!.newTotal, nightlyRates: early!.trimmedNightlyRates, extrasTotal: (x.extrasTotal ?? 0) + (keepMoney && !folioItems.some((f) => isRetainedEarlyCheckoutItem(f, id)) ? early!.retainedTotal : 0) } : directEarly ? { checkOut: early!.actualCheckOut } : {}) } : x))
    );
    // EARLYOUT1: tra phong som thi dem con lai phai mo lai tren OTA.
    queueChannexDates(stayDates(r.checkIn, r.checkOut), HOTEL_ID);
    // Ghi log doi trang thai (nhu trang Dat phong / Chi tiet don).
    const dShort = (d: string) => d.split("-").reverse().join("/");
    await writeAuditLog({
      hotelId: HOTEL_ID,
      accountId: ACCOUNT_ID,
      action: status === "in_house" ? "booking_checked_in" : "booking_checked_out",
      entityType: "reservation",
      entityId: id,
      summary: `${status === "in_house" ? "Nhận phòng" : "Trả phòng"} ${r.guestName} · ${dShort(r.checkIn)} → ${dShort(r.checkOut)}${r.roomNumbers.length > 0 ? ` · phòng ${r.roomNumbers.join(", ")}` : ""}`,
      details: { reservationId: id, guestName: r.guestName, checkIn: r.checkIn, checkOut: directEarly ? early!.actualCheckOut : r.checkOut, oldCheckOut: r.checkOut, earlyCheckout: !!early, earlyChoice: earlyChoice ?? null, roomNumbers: r.roomNumbers, oldStatus: r.status, newStatus: status, totalAmount: r.totalAmount, roomTotalAmount: shorten || keepMoney ? early!.newTotal : r.totalAmount, retainedTotal: keepMoney ? early!.retainedTotal : 0, oldTotalAmount: r.totalAmount },
    });
    // Tra phong xong: phong dang Sach tu chuyen Chua don. Doi ket qua va
    // bao ngay neu khong chuyen duoc (truoc day loi bi nuot lang).
    showToast(status === "in_house" ? `Đã nhận phòng ${r.guestName}.` : `Đã trả phòng ${r.guestName}.`, "success");
    if (status === "checked_out") {
      const hk = await markRoomsDirtyAfterCheckout(HOTEL_ID, r.roomNumbers);
      if (hk.error) showToast(`Đã trả phòng nhưng chưa chuyển phòng ${r.roomNumbers.join(", ")} sang Chưa dọn: ${hk.error} — chạy file SQL 22 trong Supabase rồi đổi tay ở trang Buồng phòng.`, "error");
      else if (r.roomNumbers.length > 0 && hk.flipped === 0 && r.roomNumbers.some((n) => roomStatusOf.get(n) === "clean")) showToast(`Đã trả phòng nhưng phòng ${r.roomNumbers.join(", ")} vẫn đang Sạch — kiểm tra lại ở trang Buồng phòng.`, "error");
    }
  };

  // ---------- Forecast (selected range) ----------
  const fcNights = Math.max(nightsBetween(fcFrom, fcTo), 1);
  const fcDays = useMemo(
    () => Array.from({ length: fcNights }, (_, i) => addDays(fcFrom, i)),
    [fcFrom, fcNights]
  );
  const forecast = useMemo(() => {
    let roomNights = 0;
    let revenue = 0;
    let availableNights = 0;
    const pctSeries: number[] = [];
    const availSeries: number[] = [];
    for (const day of fcDays) {
      // AUDIT1258-20261224: ban duoc tru ca 2 loai chan + Ngung ban HK.
      const unsellable = unsellableRoomsOn(day);
      const sellableDay = Math.max(
        rooms.filter((rm) => !unsellable.has(rm.number)).length, 0
      );
      availableNights += sellableDay;
      let occupied = 0;
      reservations
        .filter((r) => isSoldStatus(r.status) && r.checkIn <= day && day < r.checkOut)
        .forEach((r) => {
          const roomsCount = Math.max(r.roomNumbers.length, 1);
          occupied += roomsCount;
          roomNights += roomsCount;
          // AUDIT1258-20261224: gia tung dem da chot, khong chia deu tong don.
          revenue += nightlyRevenueForDate(r, day).amount;
        });
      // CASE24FIX-20261213: doanh thu phong ghi Folio (dem chua o giu tien)
      // tinh vao ngay ghi dong, khong tinh them dem phong.
      revenue += folioItems.filter((f) => f.kind === "room_revenue" && !f.voided && !f.method && f.date === day).reduce((a, f) => a + f.amount, 0);
      pctSeries.push(sellableDay > 0 ? (Math.min(occupied, sellableDay) / sellableDay) * 100 : 0);
      availSeries.push(Math.max(sellableDay - occupied, 0));
    }
    return {
      pctSeries, availSeries, roomNights, revenue,
      occupancy: availableNights > 0 ? (roomNights / availableNights) * 100 : 0,
      adr: roomNights > 0 ? revenue / roomNights : 0,
      revpar: availableNights > 0 ? revenue / availableNights : 0,
    };
  }, [reservations, fcDays, fcNights, rooms, outOfService, blocks, folioItems]);

  // Line chart geometry (SVG, dynamic length)
  const chartValues =
    chartMode === "booked" ? forecast.pctSeries : forecast.availSeries;
  const chartMax =
    chartMode === "booked" ? 100 : Math.max(...forecast.availSeries, 1);
  // Vach chia truc dung: che do % thi 0-100%, che do phong trong
  // thi dem theo so phong (toi da 12 vach, khong thi thua mau).
  const gridSteps =
    chartMode === "booked"
      ? [0, 25, 50, 75, 100]
      : chartMax <= 12
        ? Array.from({ length: chartMax + 1 }, (_, i) => i)
        : [0, Math.round(chartMax / 4), Math.round(chartMax / 2), Math.round((chartMax * 3) / 4), chartMax];
  // Bieu do full chieu rong cua the: ban cu dung width co dinh 720px
  // nen trong the rong bieu do chi chiem 1 ben trai. Ban moi dung
  // viewBox lon + w-full de SVG tu gian theo khung.
  const CW = 1200, CH = 160, ML = 44, MR = 16, MT = 10, MB = 24;
  const plotW = CW - ML - MR;
  const plotH = CH - MT - MB;
  const chartX = (i: number) =>
    fcNights <= 1 ? ML + plotW / 2 : ML + (i * plotW) / (fcNights - 1);
  const chartY = (v: number) => MT + plotH - (v / chartMax) * plotH;
  const points = chartValues.map((v, i) => `${chartX(i)},${chartY(v)}`).join(" ");
  const areaPoints =
    `${ML},${MT + plotH} ${points} ${chartX(chartValues.length - 1)},${MT + plotH}`;
  // Nhan truc ngay: khoang dai thi hien cach ngay de khoi chong chu
  const labelStep = fcNights > 14 ? Math.ceil(fcNights / 14) : 1;

  // Availability grid: one page of PAGE_DAYS inside the range
  const totalAvailPages = Math.max(Math.ceil(fcNights / PAGE_DAYS), 1);
  const safeAvailPage = Math.min(availPage, totalAvailPages - 1);
  const availDays = fcDays.slice(
    safeAvailPage * PAGE_DAYS, safeAvailPage * PAGE_DAYS + PAGE_DAYS
  );
  const typeIds = useMemo(() => {
    const seen = new Set<string>();
    rooms.forEach((r) => seen.add(r.roomTypeId));
    return [...seen];
  }, [rooms]);
  const shiftRange = (dir: 1 | -1) => {
    setFcFrom(addDays(fcFrom, dir * fcNights));
    setFcTo(addDays(fcTo, dir * fcNights));
    setAvailPage(0);
  };
  const applyRange = (from: string, to: string) => {
    setFcFrom(from);
    setFcTo(to <= from ? addDays(from, 1) : to);
    setAvailPage(0);
  };

  // Donut geometry
  const CIRC = 2 * Math.PI * 54;
  const donutDash = `${(Math.min(occupancyPct, 100) / 100) * CIRC} ${CIRC}`; // AUDIT1258: vong tron kep 100%, so % van hien thuc te

  if (perm.loading) return <p className="p-6 text-sm text-muted">Đang tải quyền của bạn ở tòa này...</p>;
  if (!perm.can("dashboard.view")) return (
    <div className="cb-card mt-10 p-6 text-center">
      <h1 className="text-xl font-bold text-ink">Vai của bạn không có quyền xem Tổng quan</h1>
      <p className="mt-2 text-sm text-muted">Tổng quan cần quyền “Xem Tổng quan” ở tòa này. Buồng phòng làm việc ở trang Buồng phòng.</p>
    </div>
  );
  if (loading) return <p className="p-6 text-sm text-muted">Đang tải dashboard...</p>;

  return (
    <div>
      {dbError && <p className="mb-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Lỗi cơ sở dữ liệu: {dbError}</p>}
      {/* ===== Header: date navigation ===== */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink">Tổng quan</h1>
        <div className="flex items-center gap-2">
          <button
            className="cb-btn-ghost px-3 py-1.5 text-sm"
            onClick={() => void loadDashboard()}
            title="Tải lại số liệu"
          >↻</button>
          <button className="cb-btn-ghost px-3 py-1.5 text-sm" onClick={() => setSelectedDate(addDays(selectedDate, -1))}>‹</button>
          <DatePicker value={selectedDate} onChange={setSelectedDate} variant="chip" />
          <button className="cb-btn-ghost px-4 py-1.5 text-sm" onClick={() => setSelectedDate(localISO(new Date()))}>Hôm nay</button>
          <button className="cb-btn-ghost px-3 py-1.5 text-sm" onClick={() => setSelectedDate(addDays(selectedDate, 1))}>›</button>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[280px_1fr]">
        {/* ===== Left column: date + occupancy ===== */}
        <div className="space-y-5">
          <div className="cb-card p-5">
            <div className="text-sm text-muted">{WEEKDAYS[selDate.getDay()]}</div>
            <div className="text-6xl font-light leading-tight text-muted">{selDate.getDate()}</div>
            <div className="text-sm text-muted">{MONTHS[selDate.getMonth()]} {selDate.getFullYear()}</div>
            <div className="mt-3 text-xs text-muted">{hotelName}</div>
          </div>

          <div className="cb-card p-5">
            <div className="flex justify-center">
              <svg width="150" height="150" viewBox="0 0 150 150">
                <circle cx="75" cy="75" r="54" fill="none" stroke="var(--nui-border)" strokeWidth="14" />
                <circle
                  cx="75" cy="75" r="54" fill="none" stroke="var(--nui-success)" strokeWidth="14"
                  strokeDasharray={donutDash} strokeLinecap="round"
                  transform="rotate(-90 75 75)"
                />
                <text x="75" y="72" textAnchor="middle" fontSize="24" fontWeight="bold" fill="var(--nui-text)">
                  {occupancyPct.toFixed(2)}%
                </text>
                <text x="75" y="92" textAnchor="middle" fontSize="11" fill="var(--nui-text-muted)">Công suất</text>
              </svg>
            </div>
            <div className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted">Tổng phòng có thể bán</span><b>{sellableUnits}</b></div>
              <div className="flex justify-between"><span className="text-muted">Phòng đã đặt</span><b>{occupiedUnits}</b></div>
              <div className="flex justify-between"><span className="text-muted">Phòng còn trống</span><b>{Math.max(sellableUnits - occupiedUnits, 0)}</b></div>
              <div className="flex justify-between"><span className="text-muted">Ngừng bán</span><b>{outOfService}</b></div>
              <div className="flex justify-between"><span className="text-muted">Phòng chưa dọn</span><b>{dirtyRooms > 0 && perm.can("housekeeping.view") ? <Link href={`/${HOTEL_ID}/housekeeping`} className="text-primary hover:underline">{dirtyRooms}</Link> : dirtyRooms}</b></div>
              <div className="flex justify-between"><span className="text-muted">Ngày bị chặn</span><b>{blockedDates}</b></div>
            </div>
          </div>

          {canMoney && (
          <div className="cb-card p-5">
            <span className="text-sm text-muted">Tiền chưa thu</span>
            <div className="mt-1 text-2xl font-bold text-ink">{fmtMoney(unpaidAgg.totalUnpaid)}</div>
            <div className="mt-2 space-y-1.5 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted">Trong Folio: {fmtMoney(unpaidTotal)} · {unpaidCount} đơn</span>
                {perm.can("reservations.view") && <Link href={`/${HOTEL_ID}/reservations`} className="shrink-0 text-xs font-medium text-primary hover:underline">Xem đơn →</Link>}
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted">Kênh đang nợ: {fmtMoney(channelOutstanding)} · {arOpenCount} khoản</span>
                {perm.can("receivables.view") && <Link href={`/${HOTEL_ID}/receivables`} className="shrink-0 text-xs font-medium text-primary hover:underline">Sổ phải thu →</Link>}
              </div>
            </div>
          </div>
          )}
        </div>

        {/* ===== Activity ===== */}
        <div className="cb-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-ink">Activity · {fmtDate(selectedDate)}</h2>
            <div className="flex items-center gap-2"><input value={activitySearch} onChange={(e)=>setActivitySearch(e.target.value)} placeholder="Search" className="rounded-full border border-line px-3 py-1.5 text-sm outline-none transition hover:border-primary/60 focus:border-primary" /><label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={groupReservations} onChange={(e)=>setGroupReservations(e.target.checked)} />Group reservations</label></div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`rounded-xl border p-3 text-left ${tab === t.key ? "border-primary ring-1 ring-primary" : "border-line"}`}
              >
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xl font-bold text-ink">{t.value}</span>
                  {t.badge !== undefined && (
                    <span className="rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-bold text-white">{t.badge}</span>
                  )}
                  {!!t.alert && (
                    <span title="Quá hạn chưa xử lý" className="rounded-full bg-danger px-1.5 py-0.5 text-[11px] font-bold text-white">{t.alert} quá hạn</span>
                  )}
                </div>
                <div className="text-xs text-muted">{t.label}</div>
              </button>
            ))}
          </div>

          <div className="mt-4 max-h-[400px] overflow-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="sticky top-0">
              <tr className="border-b border-line bg-surface text-left text-muted">
                <th className="bg-surface py-2 pr-2 font-medium">Khách</th>
                <th className="bg-surface py-2 pr-2 font-medium">Phòng</th>
                <th className="bg-surface py-2 pr-2 font-medium">Lưu trú</th>
                <th className="bg-surface py-2 pr-2 font-medium">Nguồn</th>
                <th className="bg-surface py-2 font-medium">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const firstRoom = r.roomNumbers[0];
                const hk = firstRoom ? roomStatusOf.get(firstRoom) : undefined;
                const chip = hk && hk !== "clean" ? HK_CHIP[hk] : undefined;
                const markers = reservationMarkers(r, reservations); // AUDIT1264
                const rowBalance = balanceOf(r);
                return (
                  <tr key={r.id} onClick={()=>{ if (perm.can("reservations.view")) setSelectedId(r.id); }} className={`${perm.can("reservations.view") ? "cursor-pointer" : ""} border-b border-[var(--nui-bg)] align-top transition hover:bg-surface-muted`}>
                    <td className="py-3 pr-2">
                      <span className="inline-flex items-center gap-1.5">
                        { <button type="button" onClick={(e)=>{e.stopPropagation();if (perm.can("reservations.view")) setSelectedId(r.id);}} className="font-semibold text-ink transition hover:text-primary hover:underline active:scale-[0.98]">{markers.isGroup ? "+ " : ""}{perm.can("guests.view") ? r.guestName : "Khách"}</button>}
                        {perm.can("guests.view") && specialRequestText(r.note) && (
                          <span title={specialRequestText(r.note)} aria-label="Có yêu cầu đặc biệt" className="inline-flex text-warning">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                          </span>
                        )}
                      </span>
                      <div className="text-xs text-muted">{hotelName} – {r.id}{markers.isSplit ? ` · Tách kỳ đoạn ${markers.splitIndex}/${markers.splitCount}` : ""}{markers.isGroup ? ` · Nhóm ${markers.groupIndex}/${markers.groupCount}` : ""}{markers.isLongStay ? " · Dài hạn" : ""}{canMoney ? (rowBalance > 0.005 ? ` · Còn nợ ${fmtMoney(rowBalance)}` : rowBalance < -0.005 ? ` · Thừa ${fmtMoney(-rowBalance)}` : " · Đã đủ tiền") : ""}</div>
                      {chip && <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] ${chip.cls}`}>{chip.label}</span>}
                      {r.status === "confirmed" && stayFirstCheckIn(r, reservations) < overdueArrivalBefore && (
                        <span className="mt-1 ml-1 inline-block rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-semibold text-danger">
                          {stayLastCheckOut(r, reservations) <= todayISO
                            ? `Chưa đến · quá hạn ${nightsBetween(stayFirstCheckIn(r, reservations), todayISO)} ngày · cần xử lý no-show`
                            : `Quá hạn đến ${nightsBetween(stayFirstCheckIn(r, reservations), todayISO)} ngày`}
                        </span>
                      )}
                      {r.status === "in_house" && stayLastCheckOut(r, reservations) < selectedDate && (
                        <span className="mt-1 ml-1 inline-block rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-semibold text-danger">
                          Quá hạn trả {nightsBetween(stayLastCheckOut(r, reservations), selectedDate)} ngày · vẫn đang ở
                        </span>
                      )}
                      
                      {canMoney && lateCheckoutLabel(r, currency) && <span className="mt-1 ml-1 inline-block rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">{lateCheckoutLabel(r, currency)}</span>} {/* CASE23FIX-20261213 */}
                    </td>
                    <td className="py-3 pr-2">
                      {r.roomNumbers.length > 0 ? (
                        <span>{r.roomNumbers.join(", ")} – {typeNameOf(r.roomTypeId)}{(r.lockedRooms ?? []).length > 0 ? <span className="text-muted"> · Đã khoá {(r.lockedRooms ?? []).join(", ")}</span> : null}</span>
                      ) : (
                        <span>{typeNameOf(r.roomTypeId)} <span className="text-muted">(chưa xếp phòng)</span></span>
                      )}
                    </td>
                    <td className="py-3 pr-2">
                      <div>{fmtDate(r.checkIn)} – {fmtDate(r.checkOut)}</div>
                      <div className="text-xs text-muted">
                        {nightsBetween(r.checkIn, r.checkOut)} đêm · {guestTotalOf(r)} khách
                      </div>
                    </td>
                    <td className="py-3 pr-2">
                      <span
                        className="inline-block whitespace-nowrap rounded-full bg-surface-muted px-2.5 py-1 text-xs font-semibold text-muted"
                        title={r.paymentCollector === "channel_collect" ? "Kênh thu hộ tiền" : "Khách sạn thu tiền"}
                      >
                        {sourceLabelForReservation(r, sourceNames)}
                      </span>
                    </td>
                    <td className="py-3">
                      <div className="mb-1 text-xs text-muted">{reservationStatusLabel(r.status)}</div>
                      {tab === "arrivals" && (
                        <button className="cb-btn-primary rounded-full px-4 py-1.5 text-xs disabled:opacity-50" disabled={!perm.can("reservations.checkin") || selectedDate !== todayISO || r.checkIn > todayISO || stayLastCheckOut(r, reservations) <= todayISO} title={!perm.can("reservations.checkin") ? permTitle(false, "nhận phòng") : stayLastCheckOut(r, reservations) <= todayISO ? "Đơn đã hết kỳ ở mà chưa nhận phòng — xử lý no-show/huỷ hoặc sửa ngày trước khi nhận phòng" : undefined} onClick={(e) => {e.stopPropagation(); void setStatus(r.id, "in_house");}}>Check-in</button>
                      )}
                      {/* Nut Check-out chi hien khi don dang o: tab Khach di
                          con giu ca don da tra trong ngay (de doi chieu) va
                          don cho xac nhan tra trong ngay — bam vao 2 loai
                          nay deu bao loi "Chi tra phong duoc don dang o". */}
                      {r.status === "in_house" && (
                        <button className="cb-btn-primary rounded-full px-4 py-1.5 text-xs disabled:opacity-50" disabled={!perm.can("reservations.checkout") || selectedDate !== localISO(new Date())} title={permTitle(perm.can("reservations.checkout"), "trả phòng")} onClick={(e) => {e.stopPropagation(); void setStatus(r.id, "checked_out");}}>Check-out</button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={5} className="py-6 text-center text-sm text-muted">Không có dữ liệu cho mục này trong ngày đã chọn.</td></tr>
              )}
            </tbody>
          </table>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--nui-bg)] px-3 py-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={showAllArrivals}
                onChange={(e) => setShowAllArrivals(e.target.checked)}
              />
              Xem cả khách đến ngày mai
            </label>
            <span className="text-sm text-muted">{showAllArrivals ? "Quá hạn đến + khách đến hôm nay + ngày mai: " : "Quá hạn đến + khách đến trong ngày: "}<b className="text-ink">{arrivalsShown.length} đơn · {sumGuests(arrivalsShown)} khách</b>{arrivalsOverdue.length > 0 && <span className="font-semibold text-danger"> · {arrivalsOverdue.length} quá hạn chưa nhận phòng</span>}</span>
          </div>
        </div>
      </div>

      {/* ===== Forecast ===== */}
      <div className="cb-card mt-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-ink">Dự báo</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button className="cb-btn-ghost px-3 py-1.5 text-sm" onClick={() => shiftRange(-1)}>‹</button>
            <DateRangePicker from={fcFrom} to={fcTo} onChange={(f, t) => applyRange(f, t)} variant="chip" />
            <button className="cb-btn-ghost px-3 py-1.5 text-sm" onClick={() => shiftRange(1)}>›</button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {[
            { label: "Công suất", value: `${forecast.occupancy.toFixed(2)}%` },
            { label: "Đêm phòng", value: String(forecast.roomNights) },
            ...(canMoney ? [
              { label: "ADR", value: fmtMoney(forecast.adr) },
              { label: "RevPAR", value: fmtMoney(forecast.revpar) },
              { label: "Doanh thu", value: fmtMoney(forecast.revenue) },
            ] : []),
          ].map((k) => (
            <div key={k.label} className="rounded-xl border border-line px-4 py-2">
              <div className="text-base font-bold text-ink">{k.value}</div>
              <div className="text-xs text-muted">{k.label}</div>
            </div>
          ))}
        </div>

        <div className="mt-5 flex gap-5 border-b border-line text-sm">
          <button
            className={`pb-2 font-semibold ${chartMode === "booked" ? "border-b-2 border-primary text-primary" : "text-muted"}`}
            onClick={() => setChartMode("booked")}
          >Đã đặt & bị chặn</button>
          <button
            className={`pb-2 font-semibold ${chartMode === "available" ? "border-b-2 border-primary text-primary" : "text-muted"}`}
            onClick={() => setChartMode("available")}
          >Phòng trống</button>
        </div>

        {chartMode === "booked" ? (
          <div className="mt-4">
            <svg viewBox={`0 0 ${CW} ${CH}`} className="h-auto w-full">
              {gridSteps.map((g) => (
                <g key={g}>
                  <line x1={ML} x2={CW - MR} y1={chartY(g)} y2={chartY(g)} stroke="var(--nui-border)" strokeDasharray="4 4" />
                  <text x={ML - 8} y={chartY(g) + 4} textAnchor="end" fontSize="12" fill="var(--nui-text-muted)">{chartMode === "booked" ? `${g}%` : g}</text>
                </g>
              ))}
              <polygon points={areaPoints} fill="var(--nui-primary)" opacity="0.08" />
              <polyline points={points} fill="none" stroke="var(--nui-primary)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
              {chartValues.map((v, i) => (
                <circle key={i} cx={chartX(i)} cy={chartY(v)} r="3.5" fill="var(--nui-primary)" stroke="#fff" strokeWidth="1.5">
                  <title>{fmtDate(fcDays[i])}: {chartMode === "booked" ? `${v.toFixed(1)}%` : `${v} phòng trống`}</title>
                </circle>
              ))}
              {fcDays.map((d, i) =>
                i % labelStep === 0 || i === fcNights - 1 ? (
                  <text key={d} x={chartX(i)} y={CH - 8} textAnchor="middle" fontSize="11" fill="var(--nui-text-muted)">
                    {toDate(d).getDate()}/{toDate(d).getMonth() + 1}
                  </text>
                ) : null
              )}
            </svg>
            <p className="mt-1 text-xs text-muted">Di chuột lên chấm để xem công suất từng ngày (chấm = % phòng bán được đã có khách đêm đó).</p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="text-muted">
                  <th className="py-2 pr-2 text-left font-medium">Loại phòng</th>
                  {availDays.map((d) => (
                    <th key={d} className="px-1 py-2 text-center font-medium">
                      <div className="text-[11px]">{WEEKDAYS_SHORT[toDate(d).getDay()]}</div>
                      <div>{toDate(d).getDate()}</div>
                    </th>
                  ))}
                </tr>
                <tr className="text-muted">
                  <td className="py-1 pr-2 text-xs">Tổng còn trống</td>
                  {availDays.map((d) => (
                    <td key={d} className="px-1 py-1 text-center">
                      <span className="rounded-full border border-line px-2 py-0.5 text-xs">
                        {roomsLeftOn(d) < 0 ? `Thừa ${-roomsLeftOn(d)}` : roomsLeftOn(d)}
                      </span>
                    </td>
                  ))}
                </tr>
              </thead>
              <tbody>
                {typeIds.map((t) => (
                  <tr key={t} className="border-t border-[var(--nui-bg)]">
                    <td className="py-2 pr-2 font-medium text-ink">{typeNameOf(t)}</td>
                    {availDays.map((d) => {
                      const left = roomsLeftOn(d, t);
                      return (
                        <td key={d} className="px-1 py-2 text-center">
                          <span title={left < 0 ? "Thừa đơn: đơn chưa gán (kể cả Channex) vẫn giữ tồn; Channex nhận tồn 0 và PMS chặn bán thêm." : undefined} className={`inline-block min-w-[28px] rounded-full px-2 py-0.5 text-xs ${left <= 0 ? "bg-danger-soft text-danger" : "text-ink"}`}>
                            {left < 0 ? `Thừa ${-left}` : left}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {typeIds.length === 0 && (
                  <tr><td colSpan={availDays.length + 1} className="py-6 text-center text-sm text-muted">Chưa có phòng nào cho khách sạn này.</td></tr>
                )}
              </tbody>
            </table>
            <div className="mt-3 flex items-center gap-2">
              <button className="cb-btn-ghost px-4 py-1.5 text-sm disabled:opacity-40" disabled={safeAvailPage === 0} onClick={() => setAvailPage(safeAvailPage - 1)}>Prev</button>
              <span className="text-sm text-muted">Trang {safeAvailPage + 1}/{totalAvailPages} · {fmtDate(fcFrom)} – {fmtDate(fcTo)}</span>
              <button className="cb-btn-ghost px-4 py-1.5 text-sm disabled:opacity-40" disabled={safeAvailPage >= totalAvailPages - 1} onClick={() => setAvailPage(safeAvailPage + 1)}>Next</button>
            </div>
          </div>
        )}
      </div>
{selected && perm.can("reservations.view") && <BookingDrawer reservation={selected} allReservations={reservations} folioItems={folioItems} folios={allFolios} arEntries={arEntries} sourceNames={sourceNames} paymentMethods={payMethods} pricing={{ ...pricing, currency }} extensionLinks={extensionLinks} businessDate={businessDate} roomTypeName={typeNameOf(selected.roomTypeId)} currency={currency} hotelId={HOTEL_ID} accountId={ACCOUNT_ID} permissions={{canViewReservation:perm.can("reservations.view"),canViewMoney:canMoney,canViewGuest:perm.can("guests.view"),canCheckIn:perm.can("reservations.checkin"),canCheckOut:perm.can("reservations.checkout"),canAddPayment:perm.can("folio.payment"),canAddNote:perm.can("reservations.edit"),canAddGuestNote:perm.can("guests.edit"),canViewActivity:perm.can("audit.view"),canOpenDetail:perm.can("reservations.view"),canEdit:perm.can("reservations.edit"),canCancel:perm.can("reservations.cancel"),canAssignRoom:perm.can("reservations.assign_room"),canMoveRoom:perm.can("reservations.move_room"),canTransferAr:perm.can("receivables.record")}} onClose={()=>setSelectedId(null)} onCheckIn={(r)=>setStatus(r.id,"in_house")} onCheckOut={(r)=>setStatus(r.id,"checked_out")} onAddPayment={openAddPayment} onApprove={(r)=>setStatus(r.id,"confirmed")} onEdit={(r)=>router.push(`/${HOTEL_ID}/reservations/${r.id}`)} onExtend={(r)=>router.push(`/${HOTEL_ID}/reservations/${r.id}`)} onQuickEdit={(r)=>router.push(`/${HOTEL_ID}/calendar?reservation=${r.id}`)} onAssignRoom={(r)=>router.push(`/${HOTEL_ID}/calendar?reservation=${r.id}`)} onUnassignRoom={(r)=>router.push(`/${HOTEL_ID}/calendar?reservation=${r.id}`)} onToggleLock={(room)=>router.push(`/${HOTEL_ID}/calendar?reservation=${selected.id}`)} onShowSplit={(r)=>{const segs=reservations.filter((x)=>x.splitStayId&&x.splitStayId===r.splitStayId&&x.status!=="cancelled"&&x.status!=="no_show");const i=segs.findIndex((x)=>x.id===r.id);const next=segs[i+1]??segs[0];if(next)setSelectedId(next.id);}} onStatusChange={(r,st)=>setStatus(r.id,st)} canStatusChange={(st)=>perm.can(st==="in_house"?"reservations.checkin":st==="checked_out"?"reservations.checkout":st==="cancelled"||st==="no_show"?"reservations.cancel":"reservations.edit")} onSelectReservation={(r)=>setSelectedId(r.id)} onOpenDetail={(r)=>router.push(`/${HOTEL_ID}/reservations/${r.id}`)} onRefresh={loadDashboard} />}
      {payOpen && payDetail && <AddPaymentDrawer canRecord={perm.can("folio.payment")} guestName={payDetail.guestName} reservationId={payDetail.id} rooms={(payDetail.roomNumbers.length?payDetail.roomNumbers:[""]).map((n)=>({value:n,label:n||"Chưa xếp phòng"}))} roomValue={payRoom} onRoomChange={setPayRoom} folios={payFolios} folioId={payFolioId} onFolioChange={(fid)=>{setPayFolioId(fid);const cap=payCapFor(fid,paySource);setPayAmount(cap);setPayAmountText(cap?String(cap):"");}} balanceDue={folioBalance(payFolioId)} cap={payCap} capHint={payIsChannel?`Kênh còn ghi nhận được tối đa ${fmtMoney(payCap)}.`:`Thu tối đa ${fmtMoney(payCap)}.`} amount={payAmount} amountText={payAmountText} onAmountChange={(a,t)=>{setPayAmount(a);setPayAmountText(t);}} methods={offlinePayMethods} method={payMethod} onMethodChange={setPayMethod} note={payNote} onNoteChange={setPayNote} date={payDate} businessDate={businessDate} onDateChange={setPayDate} currency={currency} busy={payBusy} source={isChannelPay?{value:paySource,channelLabel:`Tiền kênh ${channelDisplayName(payDetail.channelCode)} trả`,counterLabel:"Tiền khách trả tại quầy (phát sinh)",onChange:(v)=>{setPaySource(v);const cap=payCapFor(payFolioId,v);setPayAmount(cap);setPayAmountText(cap?String(cap):"");}}:null} onClose={()=>setPayOpen(false)} onSave={()=>void submitAddPayment()} />}
      {earlyReq && <EarlyCheckoutDialog reservation={earlyReq.reservation} info={earlyReq.info} extrasDue={earlyReq.extrasDue} extrasDueKeep={earlyReq.extrasDueKeep} folioItems={withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === earlyReq.reservation.id), earlyReq.reservation.id)} currency={currency} onCancel={() => setEarlyReq(null)} onChoose={(c) => { const f=earlyReq.onChoose; setEarlyReq(null); f(c); }} />}
      {confirmReq && (
        <ConfirmDialog
          message={confirmReq.message}
          confirmLabel={confirmReq.confirmLabel}
          onConfirm={() => { const r = confirmReq.resolve; setConfirmReq(null); r(true); }}
          onCancel={() => { const r = confirmReq.resolve; setConfirmReq(null); r(false); }}
        />
      )}
    </div>
  );
}

// Wrapper: dashboard chi render sau khi mount (client-only). Ly do:
// dashboard khoi tao state bang new Date() ("hom nay that") — neu
// render o server, Next 16 bao loi "unstable value" va ngay co the
// lech do mui gio server/client. Gate o day sua mot lan cho moi
// cho dung new Date() trong file (state ngay + todayISO), khong
// can doi tung cho, va du lieu chi nap 1 lan voi ngay that.
export default function DashboardPageWrapper() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  if (!mounted) {
    return <p className="p-6 text-sm text-muted">Đang tải dashboard...</p>;
  }
  return <DashboardPage />;
}
