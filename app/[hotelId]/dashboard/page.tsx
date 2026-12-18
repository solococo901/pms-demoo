"use client";
// REG40FIX-20261216 — ton am hien "Thua N" dong bo lich, khong kep ve 0.
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE29FIX-20261214 — tra som dong bo lich/gan phong/nhan don kenh.
// EARLYOUT1 — app/[hotelId]/dashboard/page.tsx (Tong quan)
// Nhan/tra phong o Tong quan cung xep hang day ton Channex nhu
// chi tiet don / danh sach / lich phong (tra som mo lai dem con lai).

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { currentHotelId } from "@/lib/current-hotel";
import { markRoomsDirtyAfterCheckout } from "@/lib/checkout-housekeeping";
import { DEFAULT_LATE_CHECKOUT_POLICY, lateCheckoutLabel, lateCheckoutPolicyFromHotel, lateCheckoutWarnings, type LateCheckoutPolicy } from "@/lib/late-checkout"; // CASE23FIX-20261213
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  getChannelName,
  type FolioItem,
  type Reservation,
  type Room,
  type RoomHold,
} from "@/lib/mock-data";

import { STATUS_LABELS } from "@/components/ReservationBar";
import { IconCalendar } from "@/components/icons";
import {
  availabilityBreakdown,
  canCheckIn,
  validateFreshCheckout,
  channelDueAmount,
  folioExtrasTotal,
  isCancelledOrNoShow,
  terminalFolioTotals,
  folioServiceVatTotal,
  roomExclusiveAmount,
  roomExclusiveAmountWithItems, // CASE24FIX-20261213
  isHoldLive,
  releaseExpiredHolds,
  specialRequestText, // CASE9FIX-20261213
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
import ConfirmDialog from "@/components/ConfirmDialog";
import EarlyCheckoutDialog, { earlyCheckoutInfo, type EarlyCheckoutChoice, type EarlyCheckoutInfo } from "@/components/EarlyCheckoutDialog";
import { adjustedExtrasDue, syncAssignmentCheckout, adjustedServiceItems, applyShortenServiceAdjustment, deleteRetainedEarlyCheckoutLines, insertRetainedEarlyCheckoutLines, isRetainedEarlyCheckoutItem, rollbackRetainedEarlyCheckoutLines, withoutRetainedEarlyCheckoutItems } from "@/lib/early-checkout-services"; // CASE24FIX-20261213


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

// ---------- Lich chon ngay kieu Cloudbeds (khong dung o date mac dinh) ----------
// O date mac dinh cua trinh duyet xau va moi trinh duyet hien mot kieu,
// nen tu ve lich: nut dang vien thuoc (pill) + bang lich bat len khi bam,
// giong bang lich trong anh Cloudbeds (chon thang/nam, ngay hom nay
// vien xanh, ngay dang chon nen xanh dam).
type CalView = { y: number; m: number };

function monthCells(year: number, month: number) {
  const offset = (new Date(year, month, 1).getDay() + 6) % 7; // tuan bat dau tu Thu 2
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  const p = (n: number) => String(n).padStart(2, "0");
  for (let d = 1; d <= days; d++) cells.push(`${year}-${p(month + 1)}-${p(d)}`);
  return cells;
}

function CalendarPopup({ view, setView, dayClass, onDay, footer }: {
  view: CalView;
  setView: (v: CalView) => void;
  dayClass: (day: string) => string;
  onDay: (day: string) => void;
  footer?: ReactNode;
}) {
  const cells = monthCells(view.y, view.m);
  const todayISO = localISO(new Date());
  const shiftMonth = (d: number) => {
    const dt = new Date(view.y, view.m + d, 1);
    setView({ y: dt.getFullYear(), m: dt.getMonth() });
  };
  return (
    <div className="absolute right-0 z-50 mt-2 w-[304px] rounded-xl border border-line bg-surface p-3 shadow-xl">
      <div className="flex items-center justify-between gap-2">
        <button className="cb-btn-ghost px-2 py-1 text-sm" onClick={() => shiftMonth(-1)}>‹</button>
        <div className="flex gap-1">
          <select
            className="cb-input-pill px-2 py-1 text-sm" value={view.m}
            onChange={(e) => setView({ ...view, m: Number(e.target.value) })}
          >
            {MONTHS.map((label, i) => (<option key={label} value={i}>{label}</option>))}
          </select>
          <select
            className="cb-input-pill px-2 py-1 text-sm" value={view.y}
            onChange={(e) => setView({ ...view, y: Number(e.target.value) })}
          >
            {Array.from({ length: 9 }, (_, i) => 2024 + i).map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </div>
        <button className="cb-btn-ghost px-2 py-1 text-sm" onClick={() => shiftMonth(1)}>›</button>
      </div>
      <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted">
        {["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((d) => (<div key={d}>{d}</div>))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((day, i) =>
          day === null ? (
            <div key={`b-${i}`} />
          ) : (
            <button
              key={day}
              onClick={() => onDay(day)}
              className={`rounded-lg py-1.5 text-sm ${dayClass(day)} ${day === todayISO ? "ring-1 ring-primary" : ""}`}
            >
              {toDate(day).getDate()}
            </button>
          )
        )}
      </div>
      {footer && <div className="mt-3 border-t border-[var(--nui-bg)] pt-2">{footer}</div>}
    </div>
  );
}

// Chon 1 ngay (dung cho ngay xem Activity)
function DatePicker({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<CalView>(() => ({ y: toDate(value).getFullYear(), m: toDate(value).getMonth() }));
  const openPicker = () => {
    setView({ y: toDate(value).getFullYear(), m: toDate(value).getMonth() });
    setOpen(true);
  };
  return (
    <div className="relative">
      <button className="cb-input-pill inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium" onClick={() => (open ? setOpen(false) : openPicker())}>
        <IconCalendar className="h-4 w-4" /> {fmtDate(value)}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <CalendarPopup
            view={view} setView={setView}
            dayClass={(day) => (day === value ? "bg-primary font-bold text-white" : "hover:bg-[var(--nui-bg)]")}
            onDay={(day) => { onChange(day); setOpen(false); }}
            footer={
              <button className="cb-btn-ghost w-full py-1.5 text-sm" onClick={() => { onChange(localISO(new Date())); setOpen(false); }}>
                Hôm nay
              </button>
            }
          />
        </>
      )}
    </div>
  );
}

// Chon 1 khoang ngay (dung cho Forecast): bam ngay bat dau, roi ngay
// ket thuc — khoang giua to xanh nhat, 2 dau to xanh dam. Bam nguoc
// (ngay ket thuc truoc ngay bat dau) thi tu dao lai cho dung.
function DateRangePicker({ from, to, onChange }: { from: string; to: string; onChange: (f: string, t: string) => void }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<CalView>(() => ({ y: toDate(from).getFullYear(), m: toDate(from).getMonth() }));
  const [start, setStart] = useState<string | null>(null);
  const openPicker = () => {
    setView({ y: toDate(from).getFullYear(), m: toDate(from).getMonth() });
    setStart(null);
    setOpen(true);
  };
  const pick = (day: string) => {
    if (!start) { setStart(day); return; }
    const f = day < start ? day : start;
    const t = day < start ? start : day;
    onChange(f, t === f ? addDays(f, 1) : t);
    setStart(null);
    setOpen(false);
  };
  const dayClass = (day: string) => {
    if (start && day === start) return "bg-primary font-bold text-white";
    if (!start && (day === from || day === to)) return "bg-primary font-bold text-white";
    if (!start && day > from && day < to) return "bg-primary-soft";
    if (start && day > start) return "bg-primary-soft";
    return "hover:bg-[var(--nui-bg)]";
  };
  return (
    <div className="relative">
      <button className="cb-input-pill inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium" onClick={() => (open ? setOpen(false) : openPicker())}>
        <IconCalendar className="h-4 w-4" /> {fmtDate(from)} – {fmtDate(to)}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <CalendarPopup
            view={view} setView={setView}
            dayClass={dayClass}
            onDay={pick}
            footer={
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted">
                  {start ? `Đã chọn bắt đầu ${fmtDate(start)} — bấm tiếp ngày kết thúc` : "Bấm ngày bắt đầu, rồi ngày kết thúc"}
                </span>
                {start && (
                  <button className="cb-btn-ghost shrink-0 px-3 py-1 text-xs" onClick={() => setStart(null)}>Đặt lại</button>
                )}
              </div>
            }
          />
        </>
      )}
    </div>
  );
}

type TabKey =
  | "arrivals" | "departures" | "inhouse" | "stayovers"
  | "bookings" | "cancelations" | "overbookings";

type Block = { roomNumber: string; fromDate: string; toDate: string; kind: string };

const PAGE_DAYS = 14; // luoi Phong trong: 14 ngay / trang

function DashboardPage() {
  const { showToast } = useToast();
  // Khach san lay tu URL /h/[hotelId] khi co; neu khong thi dung khach san da luu theo tab.
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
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
  const [showAllArrivals, setShowAllArrivals] = useState(false);

  // Ngay xem Activity (mac dinh: hom nay that, khong phai ngay mau)
  const [selectedDate, setSelectedDate] = useState(() => localISO(new Date()));
  // Khoang ngay Forecast (mac dinh: 28 dem tu hom nay, nhu anh mau)
  const [fcFrom, setFcFrom] = useState(() => localISO(new Date()));
  const [fcTo, setFcTo] = useState(() => addDays(localISO(new Date()), 28));
  const [chartMode, setChartMode] = useState<"booked" | "available">("booked");
  const [availPage, setAvailPage] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  // Tien kenh dang no (So phai thu) + ngay tra phong that theo nhat ky
  // (de tinh Khach di cho don tra som) — tai kem trong loader.
  const [channelOutstanding, setChannelOutstanding] = useState(0);
  const [arOpenCount, setArOpenCount] = useState(0);
  const [checkoutDayByRes, setCheckoutDayByRes] = useState<Record<string, string>>({});

  const totalRooms = rooms.length;
  const outOfService = rooms.filter(
    (r) => r.housekeepingStatus === "out_of_order"
  ).length;
  const sellableUnits = Math.max(totalRooms - outOfService, 0);
  // Phong chua don + tien chua thu (hien tren Tong quan).
  const dirtyRooms = rooms.filter((r) => r.housekeepingStatus === "dirty").length;
  let unpaidTotal = 0;
  let unpaidCount = 0;
  for (const r of reservations) {
    // CASE6FIX-20261213: phi huy/no-show chua thu tinh vao chua thu.
    const bal = isCancelledOrNoShow(r) ? terminalFolioTotals(r, folioItems.filter((f) => f.reservationId === r.id)).balance : (r.totalAmount ?? 0) + (r.extrasTotal ?? 0) - (r.paidAmount ?? 0) - (r.transferredAmount ?? 0);
    if (bal > 0) { unpaidTotal += bal; unpaidCount++; }
  }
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
  useEffect(() => {
    (async () => {
      setLoading(true);
      void releaseExpiredHolds(HOTEL_ID, ACCOUNT_ID);
      const [hotelRes, roomsRes, resRes, blocksRes, typesRes, arRes, folioRes, holdsRes, auditRes] = await Promise.all([
        supabase.from("hotels").select("name, currency, check_in_time, check_out_time, profile").eq("id", HOTEL_ID).single(),
        pagedRows((from, to) => supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID).order("number", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("booked_at", { ascending: false }).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("room_types").select("id, name").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("ar_entries").select("id, reservation_id, amount, paid_amount, status, debtor_type").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("folio_items").select("*").eq("hotel_id", HOTEL_ID).order("date", { ascending: true }).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("audit_logs").select("id, entity_id, created_at").eq("hotel_id", HOTEL_ID).eq("action", "booking_checked_out").eq("entity_type", "reservation").gte("created_at", new Date(Date.now() - 90 * 86400000).toISOString()).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      ]);
      const err =
        hotelRes.error ?? roomsRes.error ?? resRes.error ?? blocksRes.error ?? typesRes.error;
      if (err) { setDbError(err.message); setLoading(false); return; }
      // reservation_rooms has no hotel_id column — fetch the room
      // assignments BY the reservation ids of this hotel instead.
      const resIdSet = new Set((resRes.data ?? []).map((r) => r.id));
      const rrRes = await pagedRows((from, to) =>
        supabase.from("reservation_rooms").select("reservation_id, room_number")
          .order("reservation_id", { ascending: true }).order("room_number", { ascending: true }).range(from, to),
      );
      if (rrRes.error) { setDbError(rrRes.error.message); setLoading(false); return; }
      const rrData = (rrRes.data as { reservation_id: string; room_number: string }[])
        .filter((rr) => resIdSet.has(rr.reservation_id));
      if (hotelRes.data) {
        setHotelName(hotelRes.data.name);
        if (hotelRes.data.currency) setCurrency(hotelRes.data.currency as string);
        if (hotelRes.data.check_in_time) setCheckInTime(String(hotelRes.data.check_in_time).slice(0, 5));
      if (hotelRes.data) setLatePolicy(lateCheckoutPolicyFromHotel(hotelRes.data)); // CASE23FIX-20261213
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
      const roomsByRes = new Map<string, string[]>();
      for (const rr of rrData ?? []) {
        const list = roomsByRes.get(rr.reservation_id) ?? [];
        list.push(rr.room_number);
        roomsByRes.set(rr.reservation_id, list);
      }
      const arMap = new Map<string, number>();
      const arChannelMap = new Map<string, number>();
      // FOLIOFIX2 B3: khoan AR da huy = XOA NO — tien da chuyen khoi folio
      // thi giu nguyen la da chuyen (folio van 0), khong quay lai folio.
      for (const row of arRes.data ?? []) {
        arMap.set(row.reservation_id, (arMap.get(row.reservation_id) ?? 0) + Number(row.amount));
        if (row.debtor_type === "channel") arChannelMap.set(row.reservation_id, (arChannelMap.get(row.reservation_id) ?? 0) + Number(row.amount));
      }
      // Kênh đang nợ (Sổ phải thu): các khoản còn mở, chưa nhận đủ.
      let chOut = 0;
      let chOpen = 0;
      for (const row of arRes.data ?? []) {
        if (row.status !== "open") continue;
        chOut += Number(row.amount) - Number(row.paid_amount ?? 0);
        chOpen++;
      }
      setChannelOutstanding(chOut);
      setArOpenCount(chOpen);
      // Ngày trả phòng thật theo nhật ký (đổi sang giờ địa phương, không lấy ngày UTC).
      const coMap: Record<string, string> = {};
      for (const row of auditRes.data ?? []) {
        const d = localISO(new Date(row.created_at));
        if (!coMap[row.entity_id] || d > coMap[row.entity_id]) coMap[row.entity_id] = d;
      }
      setCheckoutDayByRes(coMap);
      const folioByRes = new Map<string, FolioItem[]>();
      for (const f of folioRes.data ?? []) {
        const item: FolioItem = { id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label, amount: Number(f.amount), method: f.method ?? undefined, voided: f.voided ?? undefined, note: f.note ?? undefined, quantity: f.quantity ?? undefined, kind: f.kind ?? undefined, folioId: f.folio_id ?? undefined, invoiceId: f.invoice_id ?? undefined, createdAt: f.created_at ?? undefined, postedAt: f.posted_at ?? undefined, taxAmount: f.tax_amount ?? undefined, taxCode: f.tax_code ?? undefined, pendingMoves: Number(f.pending_moves ?? 0), transferId: f.transfer_id ?? undefined };
        const list = folioByRes.get(f.reservation_id) ?? [];
        list.push(item);
        folioByRes.set(f.reservation_id, list);
      }
      setFolioItems([...folioByRes.values()].flat());
      setReservations((resRes.data ?? []).map((row) => ({
        id: row.id, guestName: row.guest_name, guestPhone: row.guest_phone ?? "", channelCode: row.channel_code,
        paymentCollector: (row.payment_collector ?? "hotel_collect") as Reservation["paymentCollector"],
        roomTypeId: row.room_type_id, ratePlanId: row.rate_plan_id ?? "",
        roomNumbers: roomsByRes.get(row.id) ?? [],
        checkIn: row.check_in, checkOut: row.check_out, actualCheckOutDate: row.actual_check_out_date ?? undefined, earlyCheckout: row.early_checkout ?? undefined, // CASE29FIX-20261214
        guests: (row.adults ?? 1) + (row.children ?? 0),
        adults: row.adults ?? undefined, children: row.children ?? undefined,
        totalAmount: row.total_amount, paidAmount: row.paid_amount, transferredAmount: arMap.get(row.id) ?? 0, transferredChannelAmount: arChannelMap.get(row.id) ?? 0,
        splitStayId: row.split_stay_id ?? undefined, splitIndex: row.split_index ?? undefined,
        groupId: row.group_id ?? undefined, isLongStay: row.is_long_stay ?? undefined, lateCheckoutStatus: row.late_checkout_status ?? undefined, lateCheckoutTime: row.late_checkout_time ?? undefined, lateCheckoutFee: row.late_checkout_fee != null ? Number(row.late_checkout_fee) : undefined, lateCheckoutFolioItemId: row.late_checkout_folio_item_id ?? undefined, // CASE23FIX-20261213
        nightlyRates: (row.nightly_rates as Record<string, number> | null) ?? undefined,
        taxSnapshot: row.tax_snapshot ?? undefined, channexBookingId: row.channex_booking_id ?? undefined,
        // FIN2: so con no gom ca VAT10 dich vu (VAT8 chi tach dong, khong cong them).
        extrasTotal: folioExtrasTotal(folioByRes.get(row.id) ?? []) + folioServiceVatTotal(folioByRes.get(row.id) ?? []) + roomExclusiveAmountWithItems({ checkIn: row.check_in, checkOut: row.check_out, totalAmount: row.total_amount, nightlyRates: (row.nightly_rates as Record<string, number> | null) ?? undefined, taxSnapshot: row.tax_snapshot ?? undefined } as Reservation, folioByRes.get(row.id) ?? [], (hotelRes.data?.currency as string | undefined) ?? "VND"), // CASE24FIX-20261213
        channelDue: channelDueAmount(row.total_amount, folioByRes.get(row.id) ?? [], arChannelMap.get(row.id) ?? 0),
        status: row.status as Reservation["status"],
        // Ngay dat don theo gio dia phuong (truoc day cat ngay UTC nen don
        // tao sau nua dem gio Viet roi sang ngay hom truoc o tab "Don moi").
        createdAt: row.booked_at ? localISO(new Date(row.booked_at)) : "",
        note: row.note ?? undefined,
      })));
      // NIGHTAUDIT1 — tu dong chay kiem dem sau 2h sang khi mo app: chi
      // goi kiem tra (route tu quyet dinh co chay khong), khong chan
      // trang, loi thi thoi — admin chay tay o trang Kiem dem.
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
      setLoading(false);
    })();
  }, [refreshKey]);

  // Does this booking occupy rooms on the given night?
  const covers = (r: Reservation, day: string) =>
    (r.status === "confirmed" || r.status === "in_house") &&
    r.checkIn <= day &&
    day < r.checkOut;

  // Rooms blocked OUT OF ORDER (subtracted from sellable) on a night
  const oooRoomsOn = (day: string) => {
    const set = new Set<string>();
    blocks
      .filter((b) => b.kind === "out_of_order" && b.fromDate <= day && day <= b.toDate)
      .forEach((b) => set.add(b.roomNumber));
    // CASE18FIX-20261213: Ngung ban o Buong phong cung tru ton.
    rooms.filter((r) => r.housekeepingStatus === "out_of_order").forEach((r) => set.add(r.number));
    return set;
  };
  // REG40FIX-20261216: cung phep dem voi Lich phong/Lich gia; am = thua don.
  const roomsLeftOn = (day: string, typeId?: string) => {
    if (typeId) return availabilityBreakdown(availData, typeId, day).left;
    return [...new Set(rooms.map((r) => r.roomTypeId))].reduce((sum, tid) => sum + availabilityBreakdown(availData, tid, day).left, 0);
  };

  // ---------- occupancy donut (selected date) ----------
  const occupiedUnits = useMemo(() => {
    let n = 0;
    reservations
      .filter((r) => covers(r, selectedDate))
      .forEach((r) => { n += Math.max(r.roomNumbers.length, 1); });
    return Math.min(n, sellableUnits);
  }, [reservations, selectedDate, sellableUnits]);
  const occupancyPct =
    sellableUnits > 0 ? Math.round((occupiedUnits / sellableUnits) * 10000) / 100 : 0;
  const blockedDates = blocks.filter(
    (b) => b.fromDate <= selectedDate && selectedDate <= b.toDate
  ).length;
  const selDate = toDate(selectedDate);

  // ---------- Activity lists (selected date) ----------
  // SPLIT1: khach tach ky chi den 1 lan (doan dau), chi di 1 lan (doan
  // cuoi) — ngay den/di tinh theo CA ky o, khong theo tung doan.
  const arrivals = reservations.filter(
    (r) =>
      r.status === "confirmed" &&
      isFirstSegment(r, reservations) &&
      stayFirstCheckIn(r, reservations) === selectedDate
  );
  const arrivalsPlus = reservations.filter(
    (r) =>
      r.status === "confirmed" &&
      isFirstSegment(r, reservations) &&
      (stayFirstCheckIn(r, reservations) === selectedDate ||
        stayFirstCheckIn(r, reservations) === addDays(selectedDate, 1))
  );
  // "Dang o" chi tinh don dang o DUNG ngay dang xem: don cu thang 10 hay
  // don thang 12 chua toi deu khong duoc hien o ngay hom nay.
  const inHouse = reservations.filter(
    (r) => r.status === "in_house" && r.checkIn <= selectedDate && selectedDate <= r.checkOut
  );
  // "Khach di": tra dung ngay, tra som trong ngay (lay ngay tra that tu
  // nhat ky — ngay tra theo don o tuong lai), va don qua han chua tra.
  const departures = reservations.filter((r) => {
    if (!isLastSegment(r, reservations)) return false;
    const lastOut = stayLastCheckOut(r, reservations);
    if (r.status === "in_house") return lastOut <= selectedDate;
    if (r.status === "confirmed") return lastOut === selectedDate;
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
    list.reduce((s, r) => s + (r.guests || 1), 0);
  const TABS: { key: TabKey; label: string; value: number; badge?: number }[] = [
    { key: "arrivals", label: "Khách đến", value: arrivals.length, badge: sumGuests(arrivals) },
    { key: "departures", label: "Khách đi", value: departures.length, badge: sumGuests(departures) },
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
  const rows = listForTab[tab];

  const setStatus = async (id: string, status: Reservation["status"], earlyChoice?: EarlyCheckoutChoice) => {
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
    const pctSeries: number[] = [];
    const availSeries: number[] = [];
    for (const day of fcDays) {
      const ooo = oooRoomsOn(day);
      // CASE18FIX-20261213: ooo da gom Ngung ban, khong tru 2 lan.
      const sellableDay = Math.max(
        rooms.filter((rm) => !ooo.has(rm.number)).length, 0
      );
      let occupied = 0;
      reservations
        .filter((r) => covers(r, day))
        .forEach((r) => {
          const roomsCount = Math.max(r.roomNumbers.length, 1);
          occupied += roomsCount;
          roomNights += roomsCount;
          revenue += r.totalAmount / Math.max(nightsBetween(r.checkIn, r.checkOut), 1);
        });
      // CASE24FIX-20261213: doanh thu phong ghi Folio (dem chua o giu tien)
      // tinh vao ngay ghi dong, khong tinh them dem phong.
      revenue += folioItems.filter((f) => f.kind === "room_revenue" && !f.voided && !f.method && f.date === day).reduce((a, f) => a + f.amount, 0);
      pctSeries.push(sellableDay > 0 ? (Math.min(occupied, sellableDay) / sellableDay) * 100 : 0);
      availSeries.push(Math.max(sellableDay - occupied, 0));
    }
    const availableNights = Math.max(
      rooms.filter((rm) => true).length - outOfService, 0
    ) * fcNights;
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
  const donutDash = `${(occupancyPct / 100) * CIRC} ${CIRC}`;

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
            onClick={() => setRefreshKey((k) => k + 1)}
            title="Tải lại số liệu"
          >↻</button>
          <button className="cb-btn-ghost px-3 py-1.5 text-sm" onClick={() => setSelectedDate(addDays(selectedDate, -1))}>‹</button>
          <DatePicker value={selectedDate} onChange={setSelectedDate} />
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
              <div className="flex justify-between"><span className="text-muted">Phòng chưa dọn</span><b>{dirtyRooms > 0 ? <Link href={`/${HOTEL_ID}/housekeeping`} className="text-primary hover:underline">{dirtyRooms}</Link> : 0}</b></div>
              <div className="flex justify-between"><span className="text-muted">Ngày bị chặn</span><b>{blockedDates}</b></div>
            </div>
          </div>

          <div className="cb-card p-5">
            <span className="text-sm text-muted">Tiền chưa thu</span>
            <div className="mt-1 text-2xl font-bold text-ink">{fmtMoney(unpaidTotal + channelOutstanding)}</div>
            <div className="mt-2 space-y-1.5 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted">Trong Folio: {fmtMoney(unpaidTotal)} · {unpaidCount} đơn</span>
                <Link href={`/${HOTEL_ID}/reservations`} className="shrink-0 text-xs font-medium text-primary hover:underline">Xem đơn →</Link>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted">Kênh đang nợ: {fmtMoney(channelOutstanding)} · {arOpenCount} khoản</span>
                <Link href={`/${HOTEL_ID}/receivables`} className="shrink-0 text-xs font-medium text-primary hover:underline">Sổ phải thu →</Link>
              </div>
            </div>
          </div>
        </div>

        {/* ===== Activity ===== */}
        <div className="cb-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-ink">Hoạt động ngày {fmtDate(selectedDate)}</h2>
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
                return (
                  <tr key={r.id} className="border-b border-[var(--nui-bg)] align-top">
                    <td className="py-3 pr-2">
                      <span className="inline-flex items-center gap-1.5">
                        <Link href={`/${HOTEL_ID}/reservations/${r.id}`} className="font-semibold text-ink hover:text-primary hover:underline">{r.guestName}</Link>
                        {specialRequestText(r.note) && (
                          <span title={specialRequestText(r.note)} aria-label="Có yêu cầu đặc biệt" className="inline-flex text-warning">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                          </span>
                        )}
                      </span>
                      <div className="text-xs text-muted">{hotelName} – {r.id}</div>
                      {chip && <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] ${chip.cls}`}>{chip.label}</span>}
                      
                      {lateCheckoutLabel(r, currency) && <span className="mt-1 ml-1 inline-block rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">{lateCheckoutLabel(r, currency)}</span>} {/* CASE23FIX-20261213 */}
                    </td>
                    <td className="py-3 pr-2">
                      {r.roomNumbers.length > 0 ? (
                        <span>{r.roomNumbers.join(", ")} – {typeNameOf(r.roomTypeId)}</span>
                      ) : (
                        <span>{typeNameOf(r.roomTypeId)} <span className="text-muted">(chưa xếp phòng)</span></span>
                      )}
                    </td>
                    <td className="py-3 pr-2">
                      <div>{fmtDate(r.checkIn)} – {fmtDate(r.checkOut)}</div>
                      <div className="text-xs text-muted">
                        {nightsBetween(r.checkIn, r.checkOut)} đêm · {r.guests || 1} khách
                      </div>
                    </td>
                    <td className="py-3 pr-2">
                      <span
                        className="inline-block whitespace-nowrap rounded-full bg-surface-muted px-2.5 py-1 text-xs font-semibold text-muted"
                        title={r.paymentCollector === "channel_collect" ? "Kênh thu hộ tiền" : "Khách sạn thu tiền"}
                      >
                        {getChannelName(r.channelCode)}
                      </span>
                    </td>
                    <td className="py-3">
                      {tab === "arrivals" && (
                        <button className="cb-btn-primary rounded-full px-4 py-1.5 text-xs" onClick={() => setStatus(r.id, "in_house")}>Check-in</button>
                      )}
                      {/* Nut Check-out chi hien khi don dang o: tab Khach di
                          con giu ca don da tra trong ngay (de doi chieu) va
                          don cho xac nhan tra trong ngay — bam vao 2 loai
                          nay deu bao loi "Chi tra phong duoc don dang o". */}
                      {r.status === "in_house" && (
                        <button className="cb-btn-primary rounded-full px-4 py-1.5 text-xs" onClick={() => setStatus(r.id, "checked_out")}>Check-out</button>
                      )}
                      {tab !== "arrivals" && r.status !== "in_house" && (
                        <span className="text-xs text-muted">{STATUS_LABELS[r.status] ?? r.status}</span>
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
            <span className="text-sm text-muted">{showAllArrivals ? "Khách đến hôm nay + ngày mai: " : "Khách đến trong ngày: "}<b className="text-ink">{arrivalsShown.length} đơn · {sumGuests(arrivalsShown)} khách</b></span>
          </div>
        </div>
      </div>

      {/* ===== Forecast ===== */}
      <div className="cb-card mt-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-ink">Dự báo</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button className="cb-btn-ghost px-3 py-1.5 text-sm" onClick={() => shiftRange(-1)}>‹</button>
            <DateRangePicker from={fcFrom} to={fcTo} onChange={(f, t) => applyRange(f, t)} />
            <button className="cb-btn-ghost px-3 py-1.5 text-sm" onClick={() => shiftRange(1)}>›</button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {[
            { label: "Công suất", value: `${forecast.occupancy.toFixed(2)}%` },
            { label: "Đêm phòng", value: String(forecast.roomNights) },
            { label: "ADR", value: fmtMoney(forecast.adr) },
            { label: "RevPAR", value: fmtMoney(forecast.revpar) },
            { label: "Doanh thu", value: fmtMoney(forecast.revenue) },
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
