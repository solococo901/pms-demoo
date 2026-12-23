"use client";
// AUDIT1256-20261223 — danh sach/panel don theo quyen toa.
// AUDIT1254-20261222 — + Thu tien mo Add Payment offline dung chung.
// AUDIT1226-20261221 — don tren 14 dem: gop thang thu gon mac dinh, bam moi mo tung dem (mau AUDIT1225).
// STOPLOAD1-20261219 — loader nap stop_sell theo goi, chan tao/sua/gia han/dat online dem dong ban.
// MVP1B-20261218 — tien thua theo nguon, lien ket don gia han, chuyen no khach phat sinh sau tra phong sang phai thu.
// FREEZE2-20261217 — Split Cloudbeds co ban: Quick Edit moi cua, Override, tra toan ky khong huy doan sau.
// FREEZE1-20261217 — code freeze fixes (see delivery notes).
// FOLIOFIX5-20261216 — AR kenh theo han muc may chu tinh, chi sau tra phong.
// FOLIOFIX4-20261216 — AR kenh theo Folio chi sau tra phong, tien chinh xac theo tien te khach san.
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE38FIX3-20261215 — helper theo han muc ben tra; sentinel chi trong comment.
// CASE38FIX-20261215 — nguon OTA + tach tien kenh/quay.
// CASE37FIX-20261215 — panel hien so du tung folio, tien phong dung folio.
// CASE29FIX-20261214 — tra som dong bo lich/gan phong/nhan don kenh.
// EDITRES1 — app/[hotelId]/reservations/page.tsx (Dat phong)
// Panel dung chung Edit Reservation voi chi tiet don. Nen FIX34.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CHANNELS,
  DEFAULT_PAYMENT_METHODS,
  bookingSourceLabel,
  getChannelName,
  guestKey,
  paymentMethodName,
  resolvePlanPrice,
  type BaseRatePeriod,
  type FolioItem,
  type InventoryBlock,
  type PaymentMethod,
  type RatePlan,
  type Reservation,
  type ReservationStatus,
  type Room,
  type RoomBlock,
  type RoomHold,
  type RoomType,
} from "@/lib/mock-data";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { useToast } from "@/components/Toast";
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { currentHotelId } from "@/lib/current-hotel";
import { markRoomsDirtyAfterCheckout } from "@/lib/checkout-housekeeping";
import { DEFAULT_LATE_CHECKOUT_POLICY, lateCheckoutLabel, lateCheckoutPolicyFromHotel, lateCheckoutWarnings, type LateCheckoutPolicy } from "@/lib/late-checkout"; // CASE23FIX-20261213
import { writeAuditLog } from "@/lib/audit-log";
import { allocateRoomCharges, firstFolioOf, roomChargeFolioId, roomChargeTotalForFolio, sortFolios } from "@/lib/room-charge-folio"; // CASE37FIX-20261215
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import { callFolioRpc, folioIdempotencyKey } from "@/lib/folio-rpc"; // FOLIOFIX4-20261216
import { useParams, useRouter } from "next/navigation";

// Round B: this page reads/writes the REAL database. Until the
// Auth step (Buoc 5), the app works as the demo account on the
// pilot hotel; after Auth these two constants come from the
// signed-in user instead.
const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";
import Link from "next/link";
import { STATUS_LABELS, STATUS_STYLES } from "@/components/ReservationBar";
import AlertDialog from "@/components/AlertDialog";
import ConfirmDialog from "@/components/ConfirmDialog";
import EarlyCheckoutDialog, { earlyCheckoutInfo, type EarlyCheckoutChoice, type EarlyCheckoutInfo } from "@/components/EarlyCheckoutDialog";
import { adjustedExtrasDue, earlyCheckoutLabel, syncAssignmentCheckout, adjustedServiceItems, applyShortenServiceAdjustment, deleteRetainedEarlyCheckoutLines, insertRetainedEarlyCheckoutLines, isRetainedEarlyCheckoutItem, rollbackRetainedEarlyCheckoutLines, withoutRetainedEarlyCheckoutItems } from "@/lib/early-checkout-services"; // CASE24FIX-20261213

import { DatePicker } from "@/components/DatePicker";
import { GuestTagChips } from "@/components/GuestTagChips";
import EditReservation, { type EditReservationDraft } from "@/components/EditReservation";
import AddPaymentDrawer, { offlinePaymentMethods } from "@/components/AddPaymentDrawer"; // AUDIT1254
import { useCurrentRole, useHotelPermissions } from "@/lib/current-role"; // AUDIT1256-20261223
import { IconDownload, IconFileText, IconLock, IconLockOpen, IconPrinter, IconReceipt, IconSearch, IconSliders } from "@/components/icons";
import {
  blockingReservations,
  canCancel,
  canCheckIn,
  validateFreshCheckout,
  canEdit,
  channelDueAmount,
  netPaidBySource,
  paymentBreakdown,
  folioExtrasTotal,
  isCancelledOrNoShow,
  channelCancelWarning,
  channelNoShowWarning,
  issuedInvoiceEditWarning, // CASE11FIX-20261213
  specialRequestText, // CASE9FIX-20261213
  terminalFolioTotals,
  folioServiceVatTotal,
  nightsBetween,
  roomExclusiveAmount,
  roomExclusiveAmountWithItems, // CASE24FIX-20261213
  isHoldLive,
  priceBreakdown,
  applyNightlyRates,
  channelPreservedNightlyRates,
  channelSameNights,
  releaseExpiredHolds,
  roomFits,
  standardPlanFor,
  transferableAmount,
  extensionSourceId, // MVP1B-20261218
  validateEdit,
  validatePayment, // AUDIT1254
  validateExtend,
  isTrueChannelBooking, // CASE28FIX-20261214
  assignedRoomConflictError, // CASE20FIX2-20261213
  loadFreshAvailabilityData, // CASE20FIX-20261213
  type AvailabilityData,
  type StayRestrictions,
} from "@/lib/booking-rules";
import {
  activeSegmentsOf,
  dominantPaymentFolioId,
  makeSplitTransferId,
  nextSegment,
  prevSegment,
  splitCheckOutBlock,
  splitTransferInLabel,
  splitTransferOutLabel,
  transferMethods,
} from "@/lib/split-stay";

const DAY_MS = 86_400_000;
const toTime = (d: string) => new Date(d + "T00:00:00Z").getTime();
const toISO = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => toISO(toTime(d) + n * DAY_MS);
const nightsOf = (r: Reservation) =>
  Math.round((new Date(r.checkOut + "T00:00:00Z").getTime() - new Date(r.checkIn + "T00:00:00Z").getTime()) / DAY_MS);
const fmt = (n: number) => n.toLocaleString("vi-VN");
const fmtDate = (d: string) => d.split("-").reverse().join("/");
const monthLabel = (d: string) => `Tháng ${Number(d.slice(5, 7))}/${d.slice(0, 4)}`; // AUDIT1226-20261221
function groupByMonth<T extends { date: string }>(rows: T[]): { key: string; label: string; rows: T[] }[] {
  const out: { key: string; label: string; rows: T[] }[] = [];
  for (const r of rows) {
    const k = r.date.slice(0, 7);
    const last = out[out.length - 1];
    if (last && last.key === k) last.rows.push(r);
    else out.push({ key: k, label: monthLabel(r.date), rows: [r] });
  }
  return out;
}

// Chu cai dau ten khach cho avatar tron (vd "le hong an" -> "LA").
const guestInitials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "";
  return (first + last).toUpperCase() || "?";
};
// Tat ca trang thai kieu Cloudbeds (tru trang thai hien tai) — vien trang thai bam ra doi duoc bat ky muc nao.
// Cac chuyen doi khong hop le van bi chan boi changeStatus (vd huy don da tra, nhan phong chua gan phong).
// Chi cho doi sang trang thai hop le (giong trang chi tiet don) — don da
// tra/huy/khong den thi khong con doi duoc nua.
const VALID_TRANSITIONS: Record<ReservationStatus, ReservationStatus[]> = {
  pending: ["confirmed", "cancelled", "no_show"],
  confirmed: ["in_house", "cancelled", "no_show"],
  in_house: ["checked_out"],
  checked_out: [],
  cancelled: [],
  no_show: [],
};
const statusOptions = (s: ReservationStatus): ReservationStatus[] => VALID_TRANSITIONS[s] ?? [];
// Buoc hien tai cua timeline: 0 = moi dat, 1 = da nhan phong, 2 = da tra phong.
const timelineStage = (s: ReservationStatus) => (s === "in_house" ? 1 : s === "checked_out" ? 2 : 0);
const HK_LABEL: Record<string, string> = { clean: "Sạch", dirty: "Chưa dọn", in_progress: "Đang dọn", out_of_order: "Ngừng bán" };
const HK_CHIP: Record<string, string> = { clean: "bg-success-soft text-success", dirty: "bg-danger-soft text-danger", in_progress: "bg-warning-soft text-warning", out_of_order: "bg-muted text-white" };
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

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
const missingTransferIdSql = (msg: string): boolean =>
  msg.includes("transfer_id") && (msg.includes("column") || msg.includes("schema cache") || msg.includes("does not exist"));
const TRANSFER_SQL_MSG =
  "Chưa chạy file SQL SPLITFIX1 (thiếu cột transfer_id) — chạy SQL đó trong Supabase rồi thử lại. Chưa ghi gì thêm để không mất danh tính cặp chuyển tiền.";
function adjustNightly(nights: { date: string; price: number | null }[], target: number, currency?: string): Record<string, number> {
  const priced = nights.map((n) => ({ date: n.date, price: n.price ?? 0 }));
  if (priced.length === 0) return {};
  const sum = priced.reduce((a, n) => a + n.price, 0);
  const last = priced[priced.length - 1];
  if (last.price + (target - sum) >= 0) last.price = roundMoney(last.price + target - sum, currency);
  else if (sum > 0) {
    let acc = 0;
    priced.forEach((n, i) => {
      if (i === priced.length - 1) n.price = Math.max(0, roundMoney(target - acc, currency));
      else { n.price = roundMoney((n.price * target) / sum, currency); acc += n.price; }
    });
  } else priced.forEach((n, i) => { n.price = i === priced.length - 1 ? target : 0; });
  return Object.fromEntries(priced.map((n) => [n.date, n.price]));
}

type SortKey = "guestName" | "checkIn" | "totalAmount" | "createdAt";
type Note = { id: string; author: string; body: string; createdAt: string };
type AuditLog = { id: string; actorName: string; action: string; summary: string; createdAt: string };
// dd/MM/yyyy HH:mm (gio dia phuong cua trinh duyet).
const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export default function ReservationsPage() {
  const { showToast } = useToast();
  const role = useCurrentRole();
  // Khach san lay tu URL /h/[hotelId] khi co; neu khong (duong dan cu)
  // thi dung khach san da luu theo tab.
  const params = useParams();
  const router = useRouter();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perm = useHotelPermissions(HOTEL_ID); // AUDIT1256-20261223
  const canEditRes = perm.can("reservations.edit");
  const canMoney = perm.can("folio.view");
  const canGuests = perm.can("guests.view");
  const permTitle = (ok: boolean, label: string) => (ok ? undefined : `Vai của bạn không có quyền ${label} ở tòa này`);
  const denyPerm = (ok: boolean, label: string) => { if (!ok) showToast(`Vai của bạn không có quyền ${label} ở tòa này.`, "error"); return !ok; };
  const statusPermOk = (st: ReservationStatus) => perm.can(st === "in_house" ? "reservations.checkin" : st === "checked_out" ? "reservations.checkout" : st === "cancelled" || st === "no_show" ? "reservations.cancel" : "reservations.edit");
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [roomTypeFilter, setRoomTypeFilter] = useState<string>("all");
  const [checkInFilter, setCheckInFilter] = useState<string>("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = useState<SortKey>("createdAt");
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [bulkAction, setBulkAction] = useState<"export" | "cancel">("export");
  const [showFilters, setShowFilters] = useState(true);

  // ---------- reservation detail + folio ----------
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"stay" | "folio" | "notes" | "activity">("stay");
  const [detailNotes, setDetailNotes] = useState<Note[]>([]);
  const [detailActivity, setDetailActivity] = useState<AuditLog[]>([]);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
// Hop xac nhan dung chung (thay cho confirm() cua trinh duyet).
  const [earlyReq, setEarlyReq] = useState<{ reservation: Reservation; info: EarlyCheckoutInfo; extrasDue: number; extrasDueKeep: number; onChoose: (c: EarlyCheckoutChoice) => void } | null>(null);
  const [confirmReq, setConfirmReq] = useState<{ message: string; confirmLabel: string; resolve: (ok: boolean) => void } | null>(null);
  function askConfirm(message: string, confirmLabel = "Xác nhận") {
    return new Promise<boolean>((resolve) => setConfirmReq({ message, confirmLabel, resolve }));
  }
  const statusMenuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!statusMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (statusMenuRef.current && !statusMenuRef.current.contains(e.target as Node)) setStatusMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [statusMenuOpen]);
  const [noteDraft, setNoteDraft] = useState("");
  const [folioItems, setFolioItems] = useState<FolioItem[]>([]);
  const [allFolios, setAllFolios] = useState<{ id: string; reservationId: string; name: string }[]>([]); // CASE37FIX-20261215
  // FIN1 — phuong thuc thanh toan (de hien ten thay cho code trong ngan chi tiet).
  const [payMethods, setPayMethods] = useState<PaymentMethod[]>([]);
  // FIN2 — ten nguon dat phong (de hien o cot Kênh).
  const [sourceNames, setSourceNames] = useState<Map<string, string>>(new Map());
  const [transferring, setTransferring] = useState(false);
  // AUDIT1254: Add Payment offline tu panel
  const [payOpen, setPayOpen] = useState(false);
  const [payFolioId, setPayFolioId] = useState("default");
  const [payRoom, setPayRoom] = useState("");
  const [payAmount, setPayAmount] = useState(0);
  const [payAmountText, setPayAmountText] = useState("");
  const [payMethod, setPayMethod] = useState("");
  const [payNote, setPayNote] = useState("");
  const [payDate, setPayDate] = useState("");
  const [paySource, setPaySource] = useState<"channel" | "counter">("channel");
  const [payBusy, setPayBusy] = useState(false);
  const [businessDate, setBusinessDate] = useState<string | null>(null);
  const payIntentKey = useRef("");
  const transferIntentKey = useRef(""); // FREEZE1-20261217
  const [currency, setCurrency] = useState("VND"); // FOLIOFIX4-20261216
  const [arEntries, setArEntries] = useState<{ id: string; reservationId: string; amount: number; status: string; debtorType?: string; folioId?: string; folioName?: string }[]>([]); // FOLIOFIX4-20261216
  const fmtM = (n: number) => (canMoney ? formatMoneyExact(n, currency) : "—"); // AUDIT1256 an tien khi thieu folio.view
  const segmentBusyRef = useRef(false);

  // Catalog cua khach san dang chon — nap tu DB cho form tao don
  const [catalog, setCatalog] = useState<{ roomTypes: RoomType[]; ratePlans: RatePlan[]; rooms: Room[] }>({
    roomTypes: [],
    ratePlans: [],
    rooms: [],
  });

  // Ngay hom nay that (tinh o client, sau khi mount) — dung cho kiem tra
  // ngay qua khu va ngay cua khoan dich vu them vao folio.
  const [todayStr, setTodayStr] = useState("");
  useEffect(() => {
    setTodayStr(localToday());
  }, []);

  // Chan phong (OOO tru khoi ton ban duoc) + dong ban theo kenh — phuc vu
  // bo kiem tra dung chung khi sua/gia han/doi trang thai.
  const [roomBlocks, setRoomBlocks] = useState<RoomBlock[]>([]);
  const [checkInTime, setCheckInTime] = useState("14:00"); // CASE14FIX-20261213
  const [latePolicy, setLatePolicy] = useState<LateCheckoutPolicy>(DEFAULT_LATE_CHECKOUT_POLICY); // CASE23FIX-20261213
  const [holds, setHolds] = useState<RoomHold[]>([]);
  const [invBlocks, setInvBlocks] = useState<InventoryBlock[]>([]);
  // Gia rieng cua goi ke thua (gia luu khac gia tinh theo cong thuc).
  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  const [baseRatePeriods, setBaseRatePeriods] = useState<BaseRatePeriod[]>([]);
  const [restrictions, setRestrictions] = useState<StayRestrictions>({});
  // AUDIT1256: vuot han che chi bo min/max + CTA/CTD; stop-sell van chan.
  const effectiveRestrictions: StayRestrictions = perm.can("reservations.override_restrictions")
    ? Object.fromEntries(Object.entries(restrictions).map(([k, v]) => [k, { stopSell: v.stopSell }]))
    : restrictions;

  // Du lieu dung chung cho bo kiem tra: phong + don + chan phong + dong ban.
  const availData: AvailabilityData = useMemo(
    () => ({ rooms: catalog.rooms, reservations, blocks: roomBlocks, invBlocks, holds, checkInTime }),
    [catalog.rooms, reservations, roomBlocks, invBlocks, holds, checkInTime],
  );

  // Ten loai phong that tu catalog (khong dung bang mau).
  const roomTypeName = (id: string) => catalog.roomTypes.find((t) => t.id === id)?.name ?? id;

  const detail = reservations.find((r) => r.id === detailId) ?? null;
  const detailRoom = detail && detail.roomNumbers.length > 0 ? catalog.rooms.find((x) => x.number === detail.roomNumbers[0]) : undefined;
  const detailNights = detail ? nightsOf(detail) : 0;
  const detailExtras = detail ? folioItems.filter((f) => f.reservationId === detail.id) : [];
  // Chi cong dich vu (dong thu tien co method thi khong cong — tien thu tru o paidAmount).
  const extrasTotal = folioExtrasTotal(detailExtras);
  // FIN2: tong phai tra gom ca VAT10 dich vu (VAT8 chi tach dong, khong cong them).
  const terminalTotals = detail ? terminalFolioTotals(detail, detailExtras) : null;
  const totalDue = detail ? (terminalTotals?.isTerminal ? terminalTotals.totalDue : detail.totalAmount + extrasTotal + folioServiceVatTotal(detailExtras) + roomExclusiveAmountWithItems(detail, detailExtras, currency)) : 0;
  const transferredAmount = detail?.transferredAmount ?? 0;
  // CASE6FIX-20261213: phi huy/no-show ghi tay van thu duoc.
  const balance = detail ? (terminalTotals?.isTerminal ? terminalTotals.balance : totalDue - detail.paidAmount - transferredAmount) : 0;
  const payBreakdown = detail ? paymentBreakdown(detail, totalDue, detailExtras, transferredAmount, detail.transferredChannelAmount ?? 0, currency) : null; // CASE38FIX-20261215
  const transferableChannel = detail ? (payBreakdown?.channelCollectible ?? 0) : 0; // FOLIOFIX5-20261216: RPC tinh lai han muc, khong de cong thuc cu an nut
  // CASE39FIX3: chi no kenh chuyen phai thu duoc; no khach tai quay
  // khong co duong vong — thu du moi tra phong.
  const transferable = transferableChannel;
  // MVP1B-20261218: lien ket gia han doc tu ghi chu don dem them.
  const detailExtensionOf = detail ? extensionSourceId(detail) : null;
  const detailExtensions = detail ? reservations.filter((r) => extensionSourceId(r) === detail.id && !isCancelledOrNoShow(r)) : [];
  const isChannelPay = detail?.paymentCollector === "channel_collect";
  // Ghi chu cu o cot note cua don (neu co) hien nhu 1 ghi chu dau tien.
  const detailAllNotes: Note[] = specialRequestText(detail?.note)
    ? [{ id: "legacy", author: "Yêu cầu đặc biệt", body: specialRequestText(detail?.note), createdAt: "" }, ...detailNotes]
    : detailNotes;

  // Mo panel chi tiet kieu Cloudbeds: ten khach -> tab Cho o,
  // icon Ghi chu / Folio o bang -> mo thang tab do.
  function openDetail(id: string, tab: "stay" | "folio" | "notes" | "activity") {
    // AUDIT1256: tab Folio can folio.view, tab Hoat dong can audit.view.
    if (tab === "folio" && !canMoney) tab = "stay";
    if (tab === "activity" && !perm.can("audit.view")) tab = "stay";
    setDetailId(id);
    setDetailTab(tab);
    setEditing(false);
    setExtending(false);
  }

  // Nap lai nhat ky hoat dong cua don dang mo trong panel (goi sau khi doi trang thai).
  async function loadDetailActivity(resId: string) {
    const { data: logs } = await supabase
      .from("audit_logs")
      .select("id, actor_name, action, summary, created_at")
      .eq("hotel_id", HOTEL_ID)
      .eq("entity_type", "reservation")
      .eq("entity_id", resId)
      .order("created_at", { ascending: false })
      .limit(100);
    setDetailActivity((logs ?? []).map((l) => ({ id: l.id, actorName: l.actor_name ?? "—", action: l.action, summary: l.summary, createdAt: l.created_at })));
  }

  // Ghi chu + nhat ky hoat dong cua don dang mo trong panel — nap khi doi don.
  useEffect(() => {
    setStatusMenuOpen(false);
    if (!detailId) { setDetailNotes([]); setDetailActivity([]); return; }
    (async () => {
      const { data } = await pagedRows((from, to) => supabase
        .from("reservation_notes")
        .select("id, author, body, created_at")
        .eq("reservation_id", detailId)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to));
      setDetailNotes((data ?? []).map((n) => ({ id: n.id, author: n.author, body: n.body, createdAt: n.created_at })));
      await loadDetailActivity(detailId);
    })();
  }, [detailId]);

  async function addDetailNote() {
    if (denyPerm(canEditRes, "sửa đơn / thêm ghi chú")) return; // AUDIT1256
    if (!detail || !noteDraft.trim()) return;
    const { data: userData } = await supabase.auth.getUser();
    const author = userData.user?.email ?? "Lễ tân";
    const { data, error } = await supabase
      .from("reservation_notes")
      .insert({ hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, reservation_id: detail.id, author, body: noteDraft.trim() })
      .select("id, author, body, created_at")
      .single();
    if (error || !data) { showToast("Lưu ghi chú không thành công: " + (error?.message ?? ""), "error"); return; }
    setDetailNotes((prev) => [...prev, { id: data.id, author: data.author, body: data.body, createdAt: data.created_at }]);
    setNoteDraft("");
  }
  // Gia that tung dem cua don dang mo (dung cho folio) — neu goi gia
  // khong con hoac co dem chua co gia thi folio dung cach chia deu cu.
  const detailPlan = detail ? catalog.ratePlans.find((p) => p.id === detail.ratePlanId) : undefined;
  const detailBreakdown =
    detail && detailPlan
      ? applyNightlyRates(priceBreakdown(detailPlan, catalog.ratePlans, detail.checkIn, detail.checkOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods, currency), detail.nightlyRates)
      : null;
  // Tien phong kieu Cloudbeds: dem nao chua toi (tu hom nay tro di) thi o muc
  // "Cho ghi (Pending)" — chua ghi so nhung van tinh vao tong phai thu / con no.
  const rawRoomNights: { date: string; price: number | null }[] =
    detail && detailBreakdown && detailBreakdown.unpriced.length === 0
      ? detailBreakdown.perNight.map((n) => ({ date: n.date, price: n.price }))
      : detail
        ? Array.from({ length: detailNights }, (_, i) => {
            const base = Math.floor(detail.totalAmount / Math.max(1, detailNights));
            const amount = i === detailNights - 1 ? detail.totalAmount - base * (detailNights - 1) : base;
            return { date: addDays(detail.checkIn, i), price: amount };
          })
        : [];
  const roomNights = detail ? allocateRoomCharges(detail.totalAmount, rawRoomNights, currency) : rawRoomNights; // CASE37FIX-20261215
  const detailFolios = detail ? allFolios.filter((f) => f.reservationId === detail.id) : []; // CASE37FIX-20261215
  const folioList = detailFolios.length > 0 ? sortFolios(detailFolios) : [{ id: "default", reservationId: detail?.id ?? "", name: "Folio 1" }]; // FREEZE1-20261217
  const firstFolioId = folioList[0].id;
  const folioNameOf = (fid: string) => folioList.find((f) => f.id === fid)?.name ?? "Folio 1";
  const folioBalance = (fid: string) => { // CASE37FIX-20261215
    if (!detail) return 0;
    const items = detailExtras.filter((f) => (f.folioId ?? firstFolioId) === fid && !f.voided);
    const paid = items.filter((f) => f.method && f.method !== "direct_bill").reduce((a, f) => a + f.amount, 0); // FOLIOFIX4-20261216
    const transferredHere = arEntries.filter((a) => a.reservationId === detail.id && (a.folioId ?? firstFolioId) === fid).reduce((sum, a) => sum + a.amount, 0); // FOLIOFIX4-20261216
    if (terminalTotals?.isTerminal) {
      if (terminalTotals.isChannel) return 0;
      const charges = items.filter((f) => !f.method && (f.kind !== "room" || !!f.postedAt));
      return charges.reduce((a, f) => a + f.amount, 0) + folioServiceVatTotal(charges) - paid - transferredHere; // FOLIOFIX4-20261216
    }
    const room = roomChargeTotalForFolio(roomNights, detailExtras, fid, firstFolioId);
    const charges = items.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
    const roomExcTotal = roomExclusiveAmountWithItems(detail, detailExtras, currency);
    const roomExc = fid === firstFolioId
      ? roomExcTotal - folioList.filter((f) => f.id !== firstFolioId).reduce((a, f) => a + (detail.totalAmount > 0 ? roundMoney((roomExcTotal * roomChargeTotalForFolio(roomNights, detailExtras, f.id, firstFolioId)) / detail.totalAmount, currency) : 0), 0)
      : detail.totalAmount > 0 ? roundMoney((roomExcTotal * room) / detail.totalAmount, currency) : 0;
    return room + charges + folioServiceVatTotal(items) + roomExc - paid - transferredHere; // FOLIOFIX4-20261216
  };
  // AUDIT1254: Add Payment offline — cung han muc/kiem tra/RPC voi Folio chi tiet.
  const payIsChannel = !!isChannelPay && paySource !== "counter";
  const payCapFor = (fid: string, source: "channel" | "counter") => isChannelPay && payBreakdown
    ? (source === "channel" ? payBreakdown.channelRecordable : Math.min(Math.max(0, folioBalance(fid)), payBreakdown.deskCollectible))
    : Math.max(0, folioBalance(fid));
  const payCap = payCapFor(payFolioId, paySource);
  const offlinePayMethods = offlinePaymentMethods(payMethods, payIsChannel);
  function openAddPayment() {
    if (denyPerm(perm.can("folio.payment"), "thu tiền / ghi nhận thanh toán")) return; // AUDIT1256
    if (!detail) return;
    const fid = folioList.find((f) => folioBalance(f.id) > 0)?.id ?? firstFolioId;
    const source = isChannelPay ? "channel" : "counter";
    setPayFolioId(fid); setPaySource(source); setPayRoom(detail.roomNumbers[0] ?? "");
    const cap = payCapFor(fid, source); setPayAmount(cap); setPayAmountText(cap ? String(cap) : "");
    setPayMethod(""); setPayNote(""); setPayDate(businessDate ?? (todayStr || localToday()));
    payIntentKey.current = folioIdempotencyKey(); setPayOpen(true);
  }
  async function submitAddPayment() {
    if (denyPerm(perm.can("folio.payment"), "thu tiền / ghi nhận thanh toán")) return; // AUDIT1256
    if (!detail || payBusy) return;
    const fb = folioBalance(payFolioId);
    const check = validatePayment(payAmount, payCap, currency);
    if (!check.ok) { showToast(`Folio ${folioNameOf(payFolioId)}: ${payIsChannel ? `Kênh còn ghi nhận được tối đa ${fmtM(payCap)}.` : check.error ?? "Có lỗi xảy ra."}`, "error"); return; }
    if (!offlinePayMethods.some((m) => m.code === payMethod)) { showToast("Chọn Payment method offline (tiền mặt/chuyển khoản) — Add Payment không trừ thẻ.", "error"); return; }
    if (payDate > (todayStr || localToday())) { showToast("Ngày ghi không được sau hôm nay.", "error"); return; }
    if (businessDate !== null && payDate < businessDate) { showToast(`Ngày ghi ${fmtDate(payDate)} đã chốt kiểm đêm — chọn ngày làm việc hiện tại ${fmtDate(businessDate)}.`, "error"); return; }
    if (payIsChannel && payAmount > fb && !(await askConfirm(`Ghi nhận tiền kênh ${fmtM(payAmount)} trong khi Folio chỉ còn nợ ${fmtM(Math.max(0, fb))}: phần thừa ${fmtM(payAmount - Math.max(0, fb))} sẽ hiện là tiền thừa chờ xử lý, không hoàn cho khách tại quầy. Tiếp tục?`, "Ghi đủ tiền kênh"))) return;
    if (isChannelPay && !payIsChannel && !(await askConfirm(`Thu tại quầy ${fmtM(payAmount)} — chỉ là tiền dịch vụ/phát sinh, KHÔNG phải tiền phòng (tiền phòng do ${getChannelName(detail.channelCode)} thu hộ). Đúng thì xác nhận.`, "Đúng, thu tiền phát sinh"))) return;
    const recentSame = detailExtras.some((f) => !f.voided && !f.transferId && f.amount > 0 && (f.kind === "payment" || (!f.kind && f.method))
      && (f.folioId ?? firstFolioId) === payFolioId && Math.abs(f.amount - payAmount) < 0.01 && f.method === payMethod && f.date === payDate
      && (f.paymentSource ?? (f.label.startsWith("Kênh trả tiền") ? "channel" : "counter")) === (payIsChannel ? "channel" : "counter")
      && (f.note ?? "").trim() === payNote.trim() && f.createdAt && Date.now() - new Date(f.createdAt).getTime() < 10_000);
    if (recentSame && !(await askConfirm(`Vừa ghi một khoản thu giống hệt ${fmtM(payAmount)} vào ${folioNameOf(payFolioId)} cách đây chưa đầy 10 giây. Ghi thêm một khoản nữa?`, "Đúng, ghi thêm khoản nữa"))) return;
    setPayBusy(true);
    try {
      const { result, error } = await callFolioRpc("folio_post_payment_atomic", {
        idempotencyKey: payIntentKey.current, reservationId: detail.id, folioId: payFolioId,
        amount: payAmount, method: payMethod, source: payIsChannel ? "channel" : "counter",
        date: payDate || localToday(), note: payNote.trim() || null,
        roomNights: roomNights.map((n) => ({ date: n.date, price: n.price })),
      });
      if (error || !result) { showToast("Ghi nhận thanh toán không thành công: " + (error ?? "không có kết quả"), "error"); return; }
      const items = [...(result.item ? [result.item] : []), ...(result.items ?? [])];
      if (items.length > 0) setFolioItems((prev) => { const byId = new Map(prev.map((f) => [f.id, f])); for (const it of items) byId.set(it.id, it); return [...byId.values()]; });
      if (typeof result.paidAmount === "number") setReservations((prev) => prev.map((r) => (r.id === detail.id ? { ...r, paidAmount: result.paidAmount as number } : r)));
      setPayOpen(false);
      showToast(payIsChannel ? `Đã ghi nhận tiền kênh trả ${fmtM(payAmount)} (${paymentMethodName(payMethods, payMethod)}).` : `Đã ghi nhận thanh toán ${fmtM(payAmount)} (${paymentMethodName(payMethods, payMethod)}).`, "success");
      await loadDetailActivity(detail.id);
    } finally { setPayBusy(false); }
  }
  const pendingNights = roomNights.filter((n) => n.date >= (todayStr || localToday()));
  const postedNights = roomNights.filter((n) => n.date < (todayStr || localToday()));
  const pendingTotal = pendingNights.reduce((a, n) => a + (n.price ?? 0), 0);
  const roomNightRow = (n: { date: string; price: number | null }) => (
    <div key={n.date} className="flex justify-between gap-3">
      <span className="text-muted">Tiền phòng — đêm {fmtDate(n.date)} · {folioNameOf(roomChargeFolioId(detailExtras, n.date, firstFolioId))}{(detail?.roomNumbers.length ?? 0) > 1 ? ` (${detail?.roomNumbers.length} phòng)` : ""}</span>
      <span className="font-medium text-ink">{n.price === null ? "Chưa có giá" : fmtM(n.price)}</span>
    </div>
  );
  // AUDIT1226-20261221 — tren 14 dem: tung muc Da ghi/Chờ ghi gop thang thu gon.
  const roomNightsBlock = (nights: { date: string; price: number | null }[]) =>
    roomNights.length <= 14 ? nights.map(roomNightRow) : groupByMonth(nights).map((g) => (
      <details key={g.key} className="group rounded-lg bg-surface-muted px-3 py-2">
        <summary className="flex cursor-pointer list-none items-baseline justify-between gap-2 font-semibold text-ink transition hover:opacity-80 active:opacity-60 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            {g.label} · {g.rows.length} đêm
            <span className="ml-2 text-xs font-normal text-muted group-open:hidden">Xem từng đêm ▾</span>
            <span className="ml-2 hidden text-xs font-normal text-muted group-open:inline">Thu gọn ▴</span>
          </span>
          <span className="shrink-0 whitespace-nowrap">{fmtM(g.rows.reduce((sum, n) => sum + (n.price ?? 0), 0))}</span>
        </summary>
        <div className="mt-2 space-y-1.5">{g.rows.map(roomNightRow)}</div>
      </details>
    ));

  // ---------- load everything from Supabase on open ----------
  useEffect(() => {
    (async () => {
      void releaseExpiredHolds(HOTEL_ID, ACCOUNT_ID);
      const [res, rr, folio, typesRes, roomsRes, plansRes, blocksRes, invRes, baseRes, arRes, gpRes, holdsRes, pmRes, srcRes, hotelRes, foliosRes] = await Promise.all([
        pagedRows((from, to) => supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("booked_at", { ascending: false }).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("reservation_rooms").select("reservation_id, room_number, locked").order("reservation_id", { ascending: true }).order("room_number", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("folio_items").select("*").eq("hotel_id", HOTEL_ID).order("date", { ascending: true }).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("room_types").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID).order("number", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("ar_entries").select("id, reservation_id, amount, paid_amount, status, debtor_type, folio_id, folio_name").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("guest_profiles").select("key, tags").eq("hotel_id", HOTEL_ID).order("key", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("payment_methods").select("code, name, kind, active, display_pms, display_booking, is_default, sort_order").eq("hotel_id", HOTEL_ID).order("sort_order", { ascending: true }).order("code", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("reservation_sources").select("id, name").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        supabase.from("hotels").select("check_in_time, check_out_time, profile, currency").eq("id", HOTEL_ID).maybeSingle(),
        pagedRows((from, to) => supabase.from("folios").select("id, reservation_id, name, created_at").eq("hotel_id", HOTEL_ID).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      ]);
      if (!hotelRes.error && hotelRes.data?.check_in_time) setCheckInTime(String(hotelRes.data.check_in_time).slice(0, 5));
      if (!hotelRes.error && (hotelRes.data as any)?.currency) setCurrency(String((hotelRes.data as any).currency)); // FOLIOFIX4-20261216
      setArEntries((arRes.data ?? []).map((row: any) => ({ id: row.id, reservationId: row.reservation_id, amount: Number(row.amount), status: row.status, debtorType: row.debtor_type ?? undefined, folioId: row.folio_id ?? undefined, folioName: row.folio_name ?? undefined }))); // FOLIOFIX4-20261216
      if (hotelRes.data) setLatePolicy(lateCheckoutPolicyFromHotel(hotelRes.data)); // CASE23FIX-20261213
      if (res.error || rr.error || folio.error) {
        setLoadError((res.error ?? rr.error ?? folio.error)?.message ?? "Không đọc được dữ liệu");
        setLoading(false);
        return;
      }
      const roomsMap = new Map<string, string[]>();
      const lockedMap = new Map<string, string[]>();
      for (const row of rr.data ?? []) {
        const list = roomsMap.get(row.reservation_id) ?? [];
        list.push(row.room_number);
        roomsMap.set(row.reservation_id, list);
        if (row.locked) {
          const lockedList = lockedMap.get(row.reservation_id) ?? [];
          lockedList.push(row.room_number);
          lockedMap.set(row.reservation_id, lockedList);
        }
      }
      const arMap = new Map<string, number>();
      const arChannelMap = new Map<string, number>();
      // FOLIOFIX2 B3: khoan AR da huy = XOA NO — tien da chuyen khoi folio
      // thi giu nguyen la da chuyen (folio van 0), khong quay lai folio.
      for (const row of arRes.data ?? []) {
        arMap.set(row.reservation_id, (arMap.get(row.reservation_id) ?? 0) + Number(row.amount));
        if (row.debtor_type === "channel") arChannelMap.set(row.reservation_id, (arChannelMap.get(row.reservation_id) ?? 0) + Number(row.amount));
      }
      const tagsMap = new Map<string, string[]>();
      for (const row of gpRes.data ?? []) tagsMap.set(row.key, row.tags ?? []);
      setReservations(
        (res.data ?? []).map((r) => ({
          id: r.id,
          guestName: r.guest_name,
          guestPhone: r.guest_phone ?? "",
          guestEmail: r.guest_email ?? undefined,
          guestDob: r.guest_dob ?? undefined,
          guestGender: r.guest_gender ?? undefined,
          guestCountry: r.guest_country ?? undefined,
          guestAddress: r.guest_address ?? undefined,
          guestTaxId: r.guest_tax_id ?? undefined,
          channelCode: r.channel_code,
          channexBookingId: r.channex_booking_id ?? undefined,
          sourceId: r.source_id ?? undefined,
          paymentCollector: r.payment_collector,
          roomNumbers: roomsMap.get(r.id) ?? [],
          lockedRooms: lockedMap.get(r.id) ?? [],
          roomTypeId: r.room_type_id,
          ratePlanId: r.rate_plan_id ?? "",
          checkIn: r.check_in,
          checkOut: r.check_out, actualCheckOutDate: r.actual_check_out_date ?? undefined, earlyCheckout: r.early_checkout ?? undefined, // CASE29FIX-20261214
          guests: (r.adults ?? 0) + (r.children ?? 0),
          adults: r.adults,
          children: r.children,
          totalAmount: r.total_amount,
          nightlyRates: (r.nightly_rates as Record<string, number> | null) ?? undefined,
          taxSnapshot: r.tax_snapshot ?? undefined,
          groupId: r.group_id ?? undefined,
          isLongStay: r.is_long_stay ?? undefined, lateCheckoutStatus: r.late_checkout_status ?? undefined, lateCheckoutTime: r.late_checkout_time ?? undefined, lateCheckoutFee: r.late_checkout_fee != null ? Number(r.late_checkout_fee) : undefined, lateCheckoutFolioItemId: r.late_checkout_folio_item_id ?? undefined, // CASE23FIX-20261213
          splitStayId: r.split_stay_id ?? undefined,
          splitIndex: r.split_index ?? undefined,
          paidAmount: r.paid_amount,
          transferredAmount: arMap.get(r.id) ?? 0, transferredChannelAmount: arChannelMap.get(r.id) ?? 0,
          tags: tagsMap.get(guestKey(r.guest_name, r.guest_phone ?? "")) ?? [],
          status: r.status,
          createdAt: String(r.booked_at).slice(0, 10),
          note: r.note ?? undefined,
        }))
      );
      setAllFolios((foliosRes.data ?? []).map((f) => ({ id: f.id, reservationId: f.reservation_id, name: f.name, createdAt: f.created_at ?? undefined }))); // FREEZE1-20261217
      setFolioItems(
        (folio.data ?? []).map((f) => ({ id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label, amount: f.amount, method: f.method ?? undefined, voided: f.voided ?? undefined, note: f.note ?? undefined, quantity: f.quantity ?? undefined, kind: f.kind ?? undefined, folioId: f.folio_id ?? undefined, invoiceId: f.invoice_id ?? undefined, createdAt: f.created_at ?? undefined, postedAt: f.posted_at ?? undefined, taxAmount: f.tax_amount ?? undefined, taxCode: f.tax_code ?? undefined, pendingMoves: Number(f.pending_moves ?? 0), transferId: f.transfer_id ?? undefined, paymentSource: f.payment_source ?? undefined, originalItemId: f.original_item_id ?? undefined, adjustmentTarget: f.adjustment_target ?? undefined }))
      );
      // FIN1 — chua chay SQL thi dung bo mac dinh de ten phuong thuc van hien dung.
      const pmRows: PaymentMethod[] = (pmRes.data ?? []).map((r) => ({
        code: r.code as string, name: r.name as string, kind: r.kind as PaymentMethod["kind"],
        active: !!r.active, displayPms: !!r.display_pms, displayBooking: !!r.display_booking,
        isDefault: !!r.is_default, sortOrder: Number(r.sort_order ?? 0),
      }));
      setPayMethods(pmRows.length > 0 ? pmRows : DEFAULT_PAYMENT_METHODS);
      supabase.from("hotels").select("business_date").eq("id", HOTEL_ID).maybeSingle().then(({ data }) => { if (data) setBusinessDate((data.business_date as string | null) ?? null); }); // AUDIT1254
      // FIN2 — ten nguon (chua chay SQL / chua co nguon thi map trong).
      if (!srcRes.error) {
        const map = new Map<string, string>();
        for (const row of (srcRes.data ?? []) as Record<string, unknown>[]) map.set(String(row.id), String(row.name ?? ""));
        setSourceNames(map);
      }
      // Chan phong + dong ban khong lam hong trang neu doc loi — chi mat kiem tra.
      setRoomBlocks((blocksRes.data ?? []).map((b) => ({
        id: b.id, roomNumber: b.room_number, from: b.from_date, to: b.to_date,
        kind: b.kind, reason: b.reason ?? "",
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
      setInvBlocks((invRes.data ?? []).map((b) => ({
        id: b.id, scope: b.scope, channelCode: b.channel_code ?? undefined,
        roomTypeId: b.room_type_id, from: b.from_date, to: b.to_date,
        reason: b.reason ?? undefined,
      })));
      // Catalog cho form tao don: loai phong / phong / goi gia + bang gia
      let priceRows: { rate_plan_id: string; date: string; price: number; min_stay: number | null; max_stay: number | null; cta: boolean | null; ctd: boolean | null; stop_sell: boolean | null }[] = [];
      if ((plansRes.data ?? []).length > 0) {
        const priceRes = await pagedRows((from, to) =>
          supabase.from("rate_prices")
            .select("rate_plan_id, date, price, min_stay, max_stay, cta, ctd, stop_sell") // STOPLOAD1-20261219
            .in("rate_plan_id", (plansRes.data ?? []).map((p) => p.id))
            .order("rate_plan_id", { ascending: true }).order("date", { ascending: true })
            .range(from, to),
        );
        if (priceRes.error) {
          setLoadError(priceRes.error.message);
          setLoading(false);
          return;
        }
        priceRows = priceRes.data as typeof priceRows;
      }
      const dbPlans: RatePlan[] = (plansRes.data ?? []).map((p) => {
        const prices: Record<string, number> = {};
        for (const pr of priceRows) if (pr.rate_plan_id === p.id && pr.price != null) prices[pr.date] = Number(pr.price);
        return {
          id: p.id, channelCode: p.channel_code, roomTypeId: p.room_type_id,
          name: p.name, publicName: p.public_name ?? undefined,
          mealPlan: p.meal_plan as RatePlan["mealPlan"],
          baseOccupancy: p.base_occupancy,
          extraAdultFee: p.extra_adult_fee, extraChildFee: p.extra_child_fee,
          cancellationPolicy: p.cancellation_policy as RatePlan["cancellationPolicy"],
          derivedFromId: p.derived_from_id ?? undefined,
          formulaId: p.formula_id ?? undefined, prices,
        };
      });
      // Giai doan gia goc (de tinh gia suy ra) + han che o toi thieu/toi da.
      const basePeriods: BaseRatePeriod[] = (baseRes.data ?? []).map((b) => ({
        id: b.id,
        roomTypeId: b.room_type_id,
        from: b.from_date,
        to: b.to_date,
        price: Number(b.price),
      }));
      setBaseRatePeriods(basePeriods);
      const restr: StayRestrictions = {};
      for (const row of priceRows) {
        if (row.min_stay != null || row.max_stay != null || row.cta || row.ctd || row.stop_sell) { // STOPLOAD1-20261219
          restr[`${row.rate_plan_id}|${row.date}`] = {
            minStay: row.min_stay ?? undefined,
            maxStay: row.max_stay ?? undefined,
            cta: row.cta ?? undefined,
            ctd: row.ctd ?? undefined,
            stopSell: row.stop_sell ?? undefined, // STOPLOAD1-20261219
          };
        }
      }
      setRestrictions(restr);
      // Gia rieng cua goi ke thua (gia luu khac gia tinh theo cong thuc).
      const dbOverrides: Record<string, number> = {};
      for (const row of priceRows) {
        // Gia NULL = dong chi co han che, khong khoa gia — khong dua vao overrides.
        if (row.price == null) continue;
        const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
        if (plan?.derivedFromId && resolvePlanPrice(plan, row.date, dbPlans, {}, basePeriods, (hotelRes.data?.currency as string | undefined) ?? "VND") !== Number(row.price)) {
          dbOverrides[`${row.rate_plan_id}|${row.date}`] = Number(row.price);
        }
      }
      setPriceOverrides(dbOverrides);
      setCatalog({
        roomTypes: (typesRes.data ?? []).map((t) => ({
          id: t.id, code: t.code ?? undefined, name: t.name,
          maxOccupancy: t.max_occupancy, maxAdults: t.max_adults,
          maxChildren: t.max_children, maxInfants: t.max_infants,
          bedConfig: t.bed_config ?? "", sizeM2: t.size_sqm ?? undefined,
          priceFloor: t.min_price ?? undefined, priceCeiling: t.max_price ?? undefined,
          descriptionVi: t.description_vi ?? undefined,
          descriptionEn: t.description_en ?? undefined, active: t.active,
        })),
        rooms: (roomsRes.data ?? []).map((r) => ({
          number: r.number, roomTypeId: r.room_type_id,
          housekeepingStatus: r.housekeeping_status as Room["housekeepingStatus"],
        })),
        ratePlans: dbPlans,
      });
      setLoading(false);
    })();
  }, []);

  // Save a change to a reservation: database first, screen after.
  async function patchReservation(
    id: string,
    patch: Partial<Reservation>,
    expected?: Partial<Reservation>,
  ): Promise<boolean> {
    const toDb = (src: Partial<Reservation>): Record<string, unknown> => {
      const db: Record<string, unknown> = {};
      if (src.status !== undefined) db.status = src.status;
      if (src.paidAmount !== undefined) db.paid_amount = src.paidAmount;
      if (src.guestName !== undefined) db.guest_name = src.guestName;
      if (src.guestPhone !== undefined) db.guest_phone = src.guestPhone;
      if (src.guestEmail !== undefined) db.guest_email = src.guestEmail;
      if (src.guestDob !== undefined) db.guest_dob = src.guestDob;
      if (src.guestGender !== undefined) db.guest_gender = src.guestGender;
      if (src.guestCountry !== undefined) db.guest_country = src.guestCountry;
      if (src.guestAddress !== undefined) db.guest_address = src.guestAddress;
      if (src.guestTaxId !== undefined) db.guest_tax_id = src.guestTaxId;
      if (src.checkIn !== undefined) db.check_in = src.checkIn;
      if (src.checkOut !== undefined) db.check_out = src.checkOut;
      if (src.actualCheckOutDate !== undefined) db.actual_check_out_date = src.actualCheckOutDate ?? null; // CASE29FIX-20261214
      if (src.earlyCheckout !== undefined) db.early_checkout = src.earlyCheckout;
      if (src.adults !== undefined) db.adults = src.adults;
      if (src.children !== undefined) db.children = src.children;
      if (src.roomTypeId !== undefined) db.room_type_id = src.roomTypeId;
      if (src.ratePlanId !== undefined) db.rate_plan_id = src.ratePlanId;
      if (src.totalAmount !== undefined) db.total_amount = src.totalAmount;
      if (src.nightlyRates !== undefined) db.nightly_rates = src.nightlyRates ?? null;
      if (src.splitStayId !== undefined) db.split_stay_id = src.splitStayId ?? null;
      if (src.splitIndex !== undefined) db.split_index = src.splitIndex ?? null;
      if (src.note !== undefined) db.note = src.note ?? null;
      if (src.taxSnapshot !== undefined) db.tax_snapshot = src.taxSnapshot ?? null;
      return db;
    };
    let query = supabase.from("reservations").update(toDb(patch)).eq("id", id);
    if (expected) {
      for (const [col, val] of Object.entries(toDb(expected))) {
        query = val === null ? query.is(col, null) : query.eq(col, val as string);
      }
    }
    const { data: updated, error } = await query.select("id");
    if (error) {
      showToast(missingTransferIdSql(error.message) ? TRANSFER_SQL_MSG : "Lưu xuống cơ sở dữ liệu không thành công: " + error.message, "error");
      return false;
    }
    if (expected && (!updated || updated.length === 0)) {
      showToast("Đơn này vừa bị sửa ở tab/máy khác — tải lại trang để xem dữ liệu mới nhất rồi làm lại. Chưa ghi gì thêm.", "error");
      return false;
    }
    setReservations((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    if (patch.status !== undefined || patch.checkIn !== undefined || patch.checkOut !== undefined) {
      const r = reservations.find((x) => x.id === id);
      if (r) {
        const dates = new Set([...stayDates(r.checkIn, r.checkOut), ...stayDates(patch.checkIn ?? r.checkIn, patch.checkOut ?? r.checkOut)]);
        queueChannexDates([...dates]);
      }
    }
    return true;
  }

  // ---------- SPLITFIX1: guard theo doan ----------
  function segEditBlock(r: Reservation, checkIn: string, checkOut: string): string | null {
    const segs = activeSegmentsOf(r, reservations);
    if (segs.length <= 1) return null;
    const prev = prevSegment(r, reservations);
    const next = nextSegment(r, reservations);
    if (prev && checkIn !== r.checkIn)
      return `Ngày đến của đoạn này nối với đoạn trước (đoạn trước đi ${fmtDate(prev.checkOut)}) — không đổi riêng được. Muốn đổi ngày chuyển phòng: mở trang chi tiết đơn, mở Quick Edit chuyển đêm giữa các đoạn.`;
    if (next && checkOut !== r.checkOut)
      return `Ngày đi của đoạn này nối với đoạn sau (đoạn sau đến ${fmtDate(next.checkIn)}) — không đổi riêng được. Muốn ở thêm thì gia hạn đoạn cuối; muốn đổi ngày chuyển phòng thì mở Quick Edit chuyển đêm giữa các đoạn.`;
    return null;
  }
  function segExtendBlock(r: Reservation): string | null {
    const next = nextSegment(r, reservations);
    if (!next) return null;
    return `Đoạn này còn đoạn sau (${fmtDate(next.checkIn)} → ${fmtDate(next.checkOut)}) — chỉ gia hạn được đoạn cuối của kỳ tách, gia hạn đoạn này sẽ chồng đêm với đoạn sau.`;
  }
  async function invoiceBlockFor(ids: string[], action: string, fromDate?: string): Promise<string | null> {
    const res = await pagedRows((from, to) =>
      supabase.from("invoices").select("id, number, reservation_id, kind, status, lines")
        .in("reservation_id", ids)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to),
    );
    if (res.error) return `Không kiểm tra được hoá đơn đã xuất (${res.error.message}) — chưa ${action} để tránh xuất trùng.`;
    const rows = (res.data as { number: string; kind?: string; status?: string; lines?: { serviceDate?: string }[] }[])
      .filter((i) => (i.kind ?? "invoice") === "invoice" && i.status !== "voided")
      .filter((i) => !fromDate || !i.lines || i.lines.length === 0 || i.lines.some((l) => (l.serviceDate ?? "") >= fromDate));
    if (rows.length > 0)
      return `Đã có hoá đơn còn hiệu lực (${rows.map((i) => i.number).join(", ")}) — huỷ hoá đơn trước (trang chi tiết đơn, tab Folio) rồi mới ${action}.`;
    return null;
  }
  async function renumberSegments(segs: Reservation[]): Promise<string | null> {
    if (segs.length <= 1) return null;
    for (const [i, seg] of segs.entries()) {
      if ((seg.splitIndex ?? 0) === i + 1) continue;
      const { error } = await supabase.from("reservations").update({ split_index: 1000 + i + 1 }).eq("id", seg.id);
      if (error) return error.message;
    }
    for (const [i, seg] of segs.entries()) {
      if ((seg.splitIndex ?? 0) === i + 1) continue;
      const { error } = await supabase.from("reservations").update({ split_index: i + 1 }).eq("id", seg.id);
      if (error) return error.message;
    }
    setReservations((prev) => prev.map((r) => {
      const idx = segs.findIndex((x) => x.id === r.id);
      return idx >= 0 ? { ...r, splitIndex: idx + 1 } : r;
    }));
    return null;
  }
  async function defaultFolioIdFor(reservationId: string): Promise<{ folioId: string | null; error?: string }> {
    const res = await pagedRows((from, to) =>
      supabase.from("folios").select("id, name, created_at").eq("reservation_id", reservationId)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to),
    );
    if (res.error) return { folioId: null, error: res.error.message };
    const rows = (res.data as { id: string; name: string; created_at?: string }[])
      .map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }));
    return { folioId: firstFolioOf(rows)?.id ?? null }; // FREEZE1-20261217
  }

  // Huy / khong den 1 doan: tien + phi chuyen sang doan con lai ke ben
  // (transfer_id), khong co doan nhan thi chan. true = da xu ly.
  async function cancelSegment(r: Reservation, status: "cancelled" | "no_show"): Promise<boolean> {
    if (!perm.can("reservations.cancel")) { showToast("Vai của bạn không có quyền huỷ đơn ở tòa này.", "error"); return false; } // AUDIT1256
    const segs = activeSegmentsOf(r, reservations);
    if (segs.length <= 1) return false;
    const idx = segs.findIndex((x) => x.id === r.id);
    const prev = idx > 0 ? segs[idx - 1] : undefined;
    const next = idx >= 0 ? segs[idx + 1] : undefined;
    const label = status === "cancelled" ? "Huỷ" : "Đánh dấu không đến";
    if (prev && next) {
      setAlertMsg(`Đây là đoạn giữa của kỳ tách (${fmtDate(r.checkIn)} → ${fmtDate(r.checkOut)}) — ${label.toLowerCase()} đoạn này sẽ tạo khoảng trống đêm. Mở trang chi tiết đơn để gộp đoạn này với đoạn kề trước, hoặc huỷ từ đoạn đầu/cuối.`);
      return true;
    }
    const receiver = next ?? prev;
    const amount = Math.max(0, r.paidAmount);
    if (!receiver || receiver.status === "checked_out") {
      setAlertMsg(amount > 0
        ? `Đoạn còn lại đã trả phòng nên không nhận được ${fmtM(amount)} tiền đã thu của đoạn này — hoàn tiền cho khách (hoặc gộp lại ở trang chi tiết) trước khi ${label.toLowerCase()} đoạn này.`
        : `Đoạn còn lại đã trả phòng — không ${label.toLowerCase()} đoạn này ở đây được.`);
      return true;
    }
    if ((r.transferredAmount ?? 0) > 0) {
      setAlertMsg(`Đoạn này còn ${fmtM(r.transferredAmount ?? 0)} đã chuyển sang sổ phải thu — xử lý khoản phải thu đó hoặc gộp lại trước khi ${label.toLowerCase()} đoạn này.`);
      return true;
    }
    const invBlock = await invoiceBlockFor([r.id], `${label.toLowerCase()} đoạn này`, r.checkIn);
    if (invBlock) { setAlertMsg(invBlock); return true; }
    const items = folioItems.filter((f) => f.reservationId === r.id);
    const chargeLines = items.filter((f) => !f.voided && !f.method && f.kind !== "room");
    if (chargeLines.some((f) => f.invoiceId)) {
      setAlertMsg("Đoạn này có dòng phí đã xuất hoá đơn — huỷ hoá đơn trước rồi mới huỷ đoạn.");
      return true;
    }
    const chargesTotal = folioExtrasTotal(items) + folioServiceVatTotal(items);
    const segNo = idx + 1;
    const recvNo = segs.findIndex((x) => x.id === receiver.id) + 1;
    const okConfirm = await askConfirm(
      `${label} đoạn ${segNo} (${fmtDate(r.checkIn)} → ${fmtDate(r.checkOut)}, ${roomTypeName(r.roomTypeId)}) của ${r.guestName}?\n` +
        (amount > 0 ? `Tiền đã thu ${fmtM(amount)} sẽ chuyển sang đoạn ${recvNo} (${fmtDate(receiver.checkIn)} → ${fmtDate(receiver.checkOut)}) bằng dòng chuyển tiền.\n` : "Đoạn này chưa thu tiền nào.\n") +
        (chargeLines.length > 0 ? `Phí dịch vụ/điều chỉnh ${fmtM(chargesTotal)} cũng chuyển sang đoạn ${recvNo}.\n` : "") +
        "Các đêm còn lại của kỳ vẫn giữ nguyên." +
        (status === "cancelled" ? channelCancelWarning(r) : channelNoShowWarning(r)),
      label === "Huỷ" ? "Huỷ đoạn này" : "Đánh dấu không đến",
    );
    if (!okConfirm || segmentBusyRef.current) return true;
    segmentBusyRef.current = true;
    const inserted: FolioItem[] = [];
    let claimed = false;
    let chargesMoved = false;
    const rollback = async () => {
      for (const f of inserted) await supabase.from("folio_items").delete().eq("id", f.id);
      if (chargesMoved && chargeLines.length > 0)
        await supabase.from("folio_items").update({ reservation_id: r.id }).in("id", chargeLines.map((f) => f.id));
      if (claimed)
        await supabase.from("reservations").update({ status: r.status, paid_amount: r.paidAmount }).eq("id", r.id).eq("status", status);
    };
    try {
      const destFolio = await defaultFolioIdFor(receiver.id);
      if (destFolio.error) { showToast("Không đọc được folio của đoạn nhận: " + destFolio.error, "error"); return true; }
      const { data: claimedRows, error: claimErr } = await supabase
        .from("reservations").update({ status, paid_amount: 0 })
        .eq("id", r.id).eq("status", r.status)
        .eq("check_in", r.checkIn).eq("check_out", r.checkOut)
        .eq("paid_amount", r.paidAmount).eq("total_amount", r.totalAmount)
        .select("id");
      if (claimErr) { showToast(`${label} đoạn không thành công: ` + claimErr.message, "error"); return true; }
      if (!claimedRows || claimedRows.length === 0) {
        showToast("Đoạn này vừa bị sửa ở tab/máy khác — tải lại trang rồi làm lại. Chưa ghi gì thêm.", "error");
        return true;
      }
      claimed = true;
      if (amount > 0) {
        const source = netPaidBySource(items, amount);
        const channelPart = Math.min(amount, source.channel + source.unattributed);
        const methods = transferMethods(items);
        const outFolioId = dominantPaymentFolioId(items);
        const date = todayStr || localToday();
        const mk = (reservationId: string, lbl: string, amt: number, method: string, folioId: string | null, transferId: string): FolioItem => ({
          id: `fi-splitfix-${Date.now()}-${inserted.length}-${Math.random().toString(36).slice(2, 7)}`,
          reservationId, date, label: lbl, amount: amt, method, kind: "payment",
          quantity: 1, createdAt: new Date().toISOString(), folioId, transferId,
        });
        const pairs: [number, boolean, string][] = [
          [channelPart, true, methods.channelMethod],
          [amount - channelPart, false, methods.counterMethod],
        ];
        for (const [part, isChannel, method] of pairs) {
          if (part <= 0) continue;
          const transferId = makeSplitTransferId();
          inserted.push(mk(r.id, splitTransferOutLabel(recvNo, isChannel), -part, method, outFolioId, transferId));
          inserted.push(mk(receiver.id, splitTransferInLabel(segNo, isChannel), part, method, destFolio.folioId, transferId));
        }
        for (const f of inserted) {
          const { error } = await supabase.from("folio_items").insert({
            id: f.id, reservation_id: f.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
            date: f.date, label: f.label, amount: f.amount, method: f.method, quantity: 1,
            kind: "payment", folio_id: f.folioId ?? null, transfer_id: f.transferId,
          });
          if (error) {
            await rollback();
            showToast(missingTransferIdSql(error.message) ? TRANSFER_SQL_MSG : `${label} đoạn không thành công (đã hoàn lại): ` + error.message, "error");
            return true;
          }
        }
      }
      if (chargeLines.length > 0) {
        const { error } = await supabase.from("folio_items")
          .update({ reservation_id: receiver.id, folio_id: destFolio.folioId })
          .in("id", chargeLines.map((f) => f.id));
        if (error) { await rollback(); showToast(`${label} đoạn không thành công (đã hoàn lại): ` + error.message, "error"); return true; }
        chargesMoved = true;
      }
      const remaining = segs.filter((x) => x.id !== r.id);
      const okRecv = await patchReservation(receiver.id, {
        paidAmount: receiver.paidAmount + amount,
        ...(remaining.length <= 1 ? { splitStayId: null, splitIndex: null } : {}),
      }, { status: receiver.status, paidAmount: receiver.paidAmount, checkIn: receiver.checkIn, checkOut: receiver.checkOut });
      if (!okRecv) { await rollback(); return true; }
      setReservations((prev) => prev.map((x) => (x.id === r.id ? { ...x, status, paidAmount: 0 } : x)));
      setFolioItems((prev) => [
        ...prev.map((f) => (chargeLines.some((c) => c.id === f.id)
          ? { ...f, reservationId: receiver.id, folioId: destFolio.folioId ?? undefined } : f)),
        ...inserted,
      ]);
      queueChannexDates(stayDates(r.checkIn, r.checkOut));
      const renumErr = await renumberSegments(remaining);
      const summary = `${label} đoạn ${segNo} kỳ tách ${r.guestName} (${fmtDate(r.checkIn)} → ${fmtDate(r.checkOut)})${amount > 0 ? `, chuyển ${fmtM(amount)} tiền đã thu sang đoạn ${recvNo}` : ""}${chargeLines.length > 0 ? `, chuyển phí ${fmtM(chargesTotal)} sang đoạn ${recvNo}` : ""}`;
      const details = {
        reservationId: r.id, splitStayId: r.splitStayId, segmentId: r.id, receiverId: receiver.id,
        movedAmount: amount, movedCharges: chargesTotal,
        transferIds: [...new Set(inserted.map((f) => f.transferId))],
        oldStatus: r.status, newStatus: status,
      };
      await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: status === "cancelled" ? "booking_cancelled" : "booking_updated", entityType: "reservation", entityId: r.id, summary, details });
      await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: status === "cancelled" ? "booking_cancelled" : "booking_updated", entityType: "reservation", entityId: receiver.id, summary, details: { ...details, reservationId: receiver.id } });
      if (renumErr) showToast(`Đã ${label.toLowerCase()} đoạn và chuyển tiền xong, nhưng đánh số lại đoạn lỗi: ${renumErr} — tải lại trang để kiểm tra.`, "error");
      else showToast(`Đã ${label.toLowerCase()} đoạn ${segNo}${amount > 0 ? ` và chuyển ${fmtM(amount)} sang đoạn ${recvNo}` : ""}.`, "success");
      if (detailId === r.id || detailId === receiver.id) await loadDetailActivity(detailId);
      return true;
    } finally {
      segmentBusyRef.current = false;
    }
  }

  async function transferToAr() {
    if (!detail || transferring) return;
    if (!perm.can("receivables.record")) { showToast("Chuyển nợ sang sổ phải thu cần quyền của FO Supervisor/Quản lý/Admin.", "error"); return; } // AUDIT1256
    if (detail.status !== "checked_out") { showToast("Chỉ chuyển nợ kênh sang phải thu sau khi khách đã trả phòng.", "error"); return; }
    if (detail.paymentCollector !== "channel_collect") { showToast("Đơn này không phải đơn kênh thu hộ tiền phòng.", "error"); return; }
    const channelAmount = transferableChannel;
    if (channelAmount <= 0) return;
    if (!(await askConfirm(`Admin chuyển ${fmtM(channelAmount)} nợ kênh ${getChannelName(detail.channelCode)} sang sổ phải thu theo từng Folio? Tiền kênh trả sau ghi trong Sổ phải thu. Nợ phát sinh tại quầy chuyển riêng bằng nút nợ khách bên dưới.`, "Chuyển sang phải thu"))) return;
    setTransferring(true);
    try {
      transferIntentKey.current ||= folioIdempotencyKey(); // FREEZE1-20261217
      const { result, error } = await callFolioRpc("ar_transfer_channel_atomic", {
        idempotencyKey: transferIntentKey.current,
        reservationId: detail.id,
        roomNights: roomNights.map((n) => ({ date: n.date, price: n.price })),
      });
      if (error || !result) { showToast("Chuyển sang phải thu không thành công: " + (error ?? "không có kết quả"), "error"); return; }
      const entries = (result.arEntries ?? []) as Record<string, unknown>[];
      setArEntries((prev) => [...prev, ...entries.map((row) => ({
        id: String(row.id), reservationId: String(row.reservation_id), amount: Number(row.amount),
        status: String(row.status), debtorType: row.debtor_type ? String(row.debtor_type) : undefined,
        folioId: row.folio_id ? String(row.folio_id) : undefined,
        folioName: row.folio_name ? String(row.folio_name) : undefined,
      }))]);
      setReservations((prev) => prev.map((r) => (r.id === detail.id ? {
        ...r,
        transferredAmount: typeof result.transferredAmount === "number" ? result.transferredAmount : r.transferredAmount,
        transferredChannelAmount: typeof result.transferredChannelAmount === "number" ? result.transferredChannelAmount : r.transferredChannelAmount,
      } : r)));
      transferIntentKey.current = "";
      showToast(`Đã chuyển ${fmtM(channelAmount)} sang sổ phải thu theo Folio.`, "success");
      await loadDetailActivity(detail.id);
    } finally {
      setTransferring(false);
    }
  }

  // MVP1B-20261218: no khach phat sinh sau tra phong -> So phai thu.
  async function transferGuestToAr() {
    if (!detail || transferring || !payBreakdown) return;
    if (!perm.can("receivables.record")) { showToast("Chuyển nợ khách sang sổ phải thu cần quyền của FO Supervisor/Quản lý/Admin.", "error"); return; } // AUDIT1256
    const amount = payBreakdown.deskCollectible;
    if (detail.status !== "checked_out" || amount <= 0) return;
    if (!(await askConfirm(`Admin chuyển ${fmtM(amount)} nợ khách ${detail.guestName} (phát sinh sau trả phòng) sang Sổ phải thu theo từng Folio?`, "Chuyển nợ khách sang phải thu"))) return;
    setTransferring(true);
    try {
      const { result, error } = await callFolioRpc("ar_transfer_guest_atomic", {
        reservationId: detail.id,
        roomNights: roomNights.map((n) => ({ date: n.date, price: n.price })),
        reason: "Phát sinh sau trả phòng",
      });
      if (error || !result) { showToast("Chuyển nợ khách sang phải thu không thành công: " + (error ?? "không có kết quả") + " (đã chạy SQL 57 MVP1B chưa?)", "error"); return; }
      const entries = (result.arEntries ?? []) as Record<string, unknown>[];
      setArEntries((prev) => [...prev, ...entries.map((row) => ({
        id: String(row.id), reservationId: String(row.reservation_id), amount: Number(row.amount),
        status: String(row.status), debtorType: row.debtor_type ? String(row.debtor_type) : undefined,
        folioId: row.folio_id ? String(row.folio_id) : undefined,
        folioName: row.folio_name ? String(row.folio_name) : undefined,
      }))]);
      setReservations((prev) => prev.map((r) => (r.id === detail.id ? {
        ...r,
        transferredAmount: typeof result.transferredAmount === "number" ? result.transferredAmount : r.transferredAmount,
      } : r)));
      showToast(`Đã chuyển ${fmtM(amount)} nợ khách sang Sổ phải thu.`, "success");
      await loadDetailActivity(detail.id);
    } finally { setTransferring(false); }
  }

  // ---------- sua don + gia han (mo trong drawer chi tiet) ----------
  const [editing, setEditing] = useState(false);
  const [editIssuedInvoices, setEditIssuedInvoices] = useState<{ number: string }[]>([]); // CASE11FIX-20261213
  const [extending, setExtending] = useState(false);
  const [extCheckOut, setExtCheckOut] = useState("");
  const [extError, setExtError] = useState("");
  const [extBlockers, setExtBlockers] = useState<Reservation[]>([]);
  const [extAltRooms, setExtAltRooms] = useState<string[]>([]); // CASE28FIX-20261214
  const [upgradingId, setUpgradingId] = useState<string | null>(null);

  async function openEdit() {
    if (denyPerm(canEditRes, "sửa đơn")) return; // AUDIT1256
    if (!detail) return;
    setEditIssuedInvoices([]);
    setEditing(true);
    const res = await pagedRows((from, to) => supabase.from("invoices").select("id, number, kind, status").eq("reservation_id", detail.id).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to));
    if (!res.error) setEditIssuedInvoices((res.data as { number: string; kind?: string; status?: string }[]).filter((i) => (i.kind ?? "invoice") === "invoice" && i.status !== "voided"));
  }

  async function saveEdit(draft: EditReservationDraft): Promise<string | null> {
    if (!canEditRes) return "Vai của bạn không có quyền sửa đơn ở tòa này."; // AUDIT1256
    if (draft.priceMode === "override" && !perm.can("reservations.override_rate")) return "Override giữ nguyên tổng cần quyền của FO Supervisor/Quản lý/Admin."; // AUDIT1256
    if (!detail) return "Chưa tải được đơn.";
    const editable = canEdit(detail);
    if (!editable.ok) return editable.error ?? "Không sửa được đơn này.";
    const segBlock = segEditBlock(detail, draft.checkIn, draft.checkOut);
    if (segBlock) return segBlock;
    const plan = catalog.ratePlans.find((p) => p.id === draft.ratePlanId);
    const editType = catalog.roomTypes.find((x) => x.id === draft.roomTypeId);
    // CASE20FIX-20261213: kiem tra tren ton/phong moi nhat, khong dung
    // du lieu luc mo trang (don khac vua chiem phong da gan).
    const fresh = await loadFreshAvailabilityData(HOTEL_ID, checkInTime);
    if (!fresh.data) return `Không kiểm tra được tồn phòng mới nhất (${fresh.error ?? "lỗi tải dữ liệu"}) — chưa lưu để tránh trùng phòng.`;
    const freshDetail = fresh.data.reservations.find((r) => r.id === detail.id);
    if (!freshDetail || freshDetail.checkIn !== detail.checkIn || freshDetail.checkOut !== detail.checkOut || freshDetail.roomNumbers.join(",") !== detail.roomNumbers.join(","))
      return "Đơn này vừa bị sửa/gán phòng ở tab/máy khác — tải lại trang rồi sửa lại. Chưa ghi gì thêm.";
    const check = validateEdit({
      data: fresh.data,
      checkIn: draft.checkIn,
      checkOut: draft.checkOut,
      adults: draft.adults,
      children: draft.children,
      maxOccupancy: editType?.maxOccupancy ?? 0,
      roomTypeId: draft.roomTypeId,
      plan,
      allPlans: catalog.ratePlans,
      overrides: priceOverrides,
      nightlyRates: detail.nightlyRates ?? undefined,
      baseRatePeriods,
      restrictions: effectiveRestrictions, // AUDIT1256
      channelCode: detail.channelCode,
      isLongStay: freshDetail.isLongStay,
      currency,
      today: perm.can("reservations.past_dates") && draft.checkIn < todayStr ? draft.checkIn : todayStr, // AUDIT1256 past_dates
      booking: freshDetail,
    });
    if (!check.ok) return check.error ?? "Không lưu được thay đổi.";
    // CASE20FIX2-20261213: Edit Reservation doi ngay giu loai phong cung kiem tra truc tiep phong da gan.
    if (draft.roomTypeId === detail.roomTypeId && detail.roomNumbers.length > 0) {
      const conflictErr = await assignedRoomConflictError(HOTEL_ID, detail.id, detail.roomNumbers, draft.checkIn, draft.checkOut);
      if (conflictErr) return conflictErr;
    }
    { // CASE11FIX-20261213: kiem tra lai hoa don o DB truoc khi ghi
      const invRes = await pagedRows((from, to) => supabase.from("invoices").select("id, number, kind, status").eq("reservation_id", detail.id).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to));
      if (invRes.error) return "Không kiểm tra được hoá đơn đã xuất — chưa lưu để tránh lệch hoá đơn.";
      const live = (invRes.data as { number: string; kind?: string; status?: string }[]).filter((i) => (i.kind ?? "invoice") === "invoice" && i.status !== "voided");
      const changed = draft.checkIn !== detail.checkIn || draft.checkOut !== detail.checkOut || draft.roomTypeId !== detail.roomTypeId || draft.ratePlanId !== detail.ratePlanId || draft.adults !== (detail.adults ?? detail.guests) || draft.children !== (detail.children ?? 0);
      if (live.length > 0 && changed && editIssuedInvoices.length === 0 && !(await askConfirm(`${issuedInvoiceEditWarning(live)}\n\nVẫn Save Updates?`, "Save Updates"))) return "Chưa lưu — kiểm tra hoá đơn đã xuất trước khi sửa đơn.";
    }
    if (check.warnings.length > 0 && !(await askConfirm(`${check.warnings.join("\n")}\nVẫn lưu thay đổi?`, "Save Updates"))) return "Chưa lưu — anh/chị đã huỷ ở bước cảnh báo.";
    if (!plan) return "Kênh này chưa có gói giá cho loại phòng đã chọn.";
    const typeChanged = draft.roomTypeId !== detail.roomTypeId;
    if (typeChanged && detail.status === "in_house")
      return "Đơn đang ở không đổi loại phòng cho cả kỳ được — mở trang chi tiết đơn, bấm Quick Edit để chuyển các đêm còn lại sang loại phòng mới (các đêm đã ở giữ nguyên).";
    const assigned = detail.roomNumbers.length > 0;
    if (typeChanged && assigned && !(await askConfirm("Đổi loại phòng sẽ huỷ các phòng đã gán cho đơn này — cần gán lại trên Lịch phòng. Vẫn đổi?", "Đổi loại phòng"))) return "Chưa lưu — phòng đã gán vẫn giữ nguyên.";
    if (typeChanged && assigned) {
      const { error } = await supabase.from("reservation_rooms").delete().eq("reservation_id", detail.id);
      if (error) return "Huỷ phòng đã gán không thành công: " + error.message;
    }
    const stayUnchanged =
      draft.checkIn === detail.checkIn && draft.checkOut === detail.checkOut &&
      draft.roomTypeId === detail.roomTypeId && plan.id === detail.ratePlanId &&
      draft.adults === (detail.adults ?? detail.guests) && draft.children === (detail.children ?? 0);
    // CASE2FIX-20261213: don kenh cung so dem giu tong tien kenh,
    // bat ke ban nhap chon goi nao; cung loai phong thi giu goi cu.
    const channelPreserved = channelSameNights(detail, draft.checkIn, draft.checkOut);
    const effectivePlanId = channelPreserved && !typeChanged ? detail.ratePlanId : plan.id;
    const finalEditTotal = stayUnchanged || channelPreserved || draft.priceMode === "override" ? detail.totalAmount : draft.computedTotal;
    const preservedNightly = channelPreserved ? channelPreservedNightlyRates(detail, draft.checkIn, draft.checkOut, draft.breakdown.perNight, draft.breakdown.feesTotal) : null;
    const ok = await patchReservation(detail.id, {
      checkIn: draft.checkIn, checkOut: draft.checkOut,
      adults: draft.adults, children: draft.children, guests: draft.adults + draft.children,
      roomTypeId: draft.roomTypeId, ratePlanId: effectivePlanId,
      totalAmount: finalEditTotal,
      ...(stayUnchanged ? {} : { nightlyRates: preservedNightly ?? adjustNightly(draft.breakdown.perNight, finalEditTotal, currency) }),
      ...(draft.taxMode === "recalculate" && draft.taxSnapshot ? { taxSnapshot: draft.taxSnapshot } : {}),
      ...(typeChanged && assigned ? { roomNumbers: [] as string[], lockedRooms: [] as string[] } : {}),
    }, { status: detail.status, checkIn: detail.checkIn, checkOut: detail.checkOut, totalAmount: detail.totalAmount, paidAmount: detail.paidAmount });
    if (!ok) return "Chưa lưu được — xem thông báo lỗi vừa hiện, tải lại trang nếu đơn vừa bị sửa ở tab/máy khác.";
    const dShort = (d: string) => d.split("-").reverse().join("/");
    await writeAuditLog({
      hotelId: HOTEL_ID,
      accountId: ACCOUNT_ID,
      action: "booking_updated",
      entityType: "reservation",
      entityId: detail.id,
      summary: `Edit Reservation ${detail.guestName} · ${dShort(draft.checkIn)} → ${dShort(draft.checkOut)}${typeChanged ? ` · đổi loại phòng ${roomTypeName(detail.roomTypeId)} → ${roomTypeName(draft.roomTypeId)}` : ""}${draft.priceMode === "override" ? " · Override giữ giá cũ" : ""}`,
      details: { reservationId: detail.id, guestName: detail.guestName, checkIn: draft.checkIn, checkOut: draft.checkOut, oldCheckIn: detail.checkIn, oldCheckOut: detail.checkOut, oldRoomTypeId: detail.roomTypeId, roomTypeId: draft.roomTypeId, oldTotalAmount: detail.totalAmount, totalAmount: finalEditTotal, priceMode: draft.priceMode, taxMode: draft.taxMode },
    });
    setEditing(false);
    showToast("Đã lưu Edit Reservation.", "success");
    return null;
  }

  // ---------- khoa / mo khoa phong (LOCK2) ----------
  async function toggleLock(roomNumber: string) {
    if (denyPerm(perm.can("reservations.assign_room"), "gán / khoá phòng")) return; // AUDIT1256
    if (!detail) return;
    const locked = (detail.lockedRooms ?? []).includes(roomNumber);
    const { error } = await supabase.from("reservation_rooms").update({ locked: !locked }).eq("reservation_id", detail.id).eq("room_number", roomNumber);
    if (error) { showToast("Đổi khoá phòng không thành công: " + error.message, "error"); return; }
    setReservations((prev) => prev.map((r) => (r.id === detail.id ? { ...r, lockedRooms: locked ? (r.lockedRooms ?? []).filter((n) => n !== roomNumber) : [...(r.lockedRooms ?? []), roomNumber] } : r)));
    showToast(locked ? `Đã mở khoá phòng ${roomNumber}.` : `Đã khoá phòng ${roomNumber}.`, "success");
  }

  async function changeStatus(id: string, status: ReservationStatus, earlyChoice?: EarlyCheckoutChoice) {
    if (!statusPermOk(status)) { showToast("Vai của bạn không có quyền làm thao tác này ở tòa này.", "error"); return; } // AUDIT1256
    const r = reservations.find((x) => x.id === id);
    if (!r) return;
    if (["checked_out", "cancelled", "no_show"].includes(r.status)) {
      setAlertMsg("Đơn đã trả phòng / đã huỷ / khách không đến không đổi trạng thái được.");
      return;
    }
    if (status === "in_house") {
      const check = canCheckIn(availData, r);
      if (!check.ok) { setAlertMsg(check.error ?? "Có lỗi xảy ra."); return; }
      if (check.warnings.length > 0 && !(await askConfirm(`Cảnh báo nhận phòng:\n${check.warnings.join("\n")}\n\nNhân viên xác nhận cho khách nhận phòng?`, "Xác nhận nhận phòng"))) return;
    } else if (status === "checked_out") {
      const splitBlock = splitCheckOutBlock(r, reservations, folioItems, currency);
      if (splitBlock) { setAlertMsg(splitBlock); return; }
      const early = earlyCheckoutInfo(r, todayStr || localToday(), currency);
      if (early && !earlyChoice) { const it = folioItems.filter((f) => f.reservationId === r.id); setEarlyReq({ reservation: r, info: early, extrasDue: adjustedExtrasDue(withoutRetainedEarlyCheckoutItems(it, r.id), Math.max(1, nightsBetween(r.checkIn, early.actualCheckOut)), currency), extrasDueKeep: folioExtrasTotal(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id)) + folioServiceVatTotal(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id)), onChoose: (c) => void changeStatus(id, status, c) }); return; }
      const items = withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id);
      const ex = early && earlyChoice === "shorten" ? adjustedExtrasDue(items, Math.max(1, nightsBetween(r.checkIn, early.actualCheckOut)), currency) - folioServiceVatTotal(items) : folioExtrasTotal(items);
      const chDue = channelDueAmount(r.totalAmount, items, r.transferredAmount ?? 0);
      // FIN2: so con no gom ca VAT10 dich vu.
      const check = await validateFreshCheckout(HOTEL_ID, r.id, early && earlyChoice === "shorten" ? { shorten: early } : undefined);
      if (!check.ok) { setAlertMsg(check.error ?? "Có lỗi xảy ra."); return; }
      const lateWarnings = lateCheckoutWarnings(r, latePolicy, reservations, new Date(), currency); const allWarnings = [...check.warnings, ...lateWarnings]; if (allWarnings.length > 0 && !(await askConfirm(`Cảnh báo trả phòng:\n${allWarnings.join("\n")}\n\nNhân viên xác nhận cho khách trả phòng?`, "Xác nhận trả phòng"))) return;
    } else if (status === "cancelled") {
      if (!["pending", "confirmed"].includes(r.status)) { setAlertMsg("Đơn này không huỷ được ở trạng thái hiện tại."); return; }
      if (await cancelSegment(r, "cancelled")) return;
      const check = canCancel(r, reservations);
      if (!check.ok) { setAlertMsg(check.error ?? "Có lỗi xảy ra."); return; }
      if (!(await askConfirm(`Huỷ đơn ${r.id} của ${r.guestName}?${channelCancelWarning(r)}`, "Huỷ đơn"))) return;
    } else if (status === "no_show") {
      if (r.status !== "confirmed") { setAlertMsg("Chỉ đánh dấu không đến cho đơn đã xác nhận."); return; }
      if (await cancelSegment(r, "no_show")) return;
      if (!(await askConfirm(`Đánh dấu khách không đến cho đơn ${r.id} của ${r.guestName}?${channelNoShowWarning(r)}`, "Đánh dấu không đến"))) return;
    } else if (status === "confirmed") {
      const pendingSegs = activeSegmentsOf(r, reservations).filter((x) => x.status === "pending");
      if (pendingSegs.length > 1) {
        for (const seg of pendingSegs) {
          const okSeg = await patchReservation(seg.id, { status: "confirmed" }, { status: "pending", checkIn: seg.checkIn, checkOut: seg.checkOut });
          if (!okSeg) return;
          await writeAuditLog({
            hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_updated", entityType: "reservation", entityId: seg.id,
            summary: `Xác nhận đoạn kỳ tách ${seg.guestName} · ${fmtDate(seg.checkIn)} → ${fmtDate(seg.checkOut)}`,
            details: { reservationId: seg.id, splitStayId: seg.splitStayId, oldStatus: "pending", newStatus: "confirmed" },
          });
        }
        showToast(`Đã xác nhận cả kỳ tách (${pendingSegs.length} đoạn).`, "success");
        if (detailId === id) await loadDetailActivity(id);
        return;
      }
    }
    const early = status === "checked_out" ? earlyCheckoutInfo(r, todayStr || localToday(), currency) : null;
    const shorten = !!(early && earlyChoice === "shorten");
    const keepMoney = !!(early && !early.isChannel && earlyChoice === "keep"); // CASE24FIX-20261213
    const directEarly = !!(early && !early.isChannel);
    let retained: Awaited<ReturnType<typeof insertRetainedEarlyCheckoutLines>> | null = null;
    if (keepMoney) {
      retained = await insertRetainedEarlyCheckoutLines(HOTEL_ID, ACCOUNT_ID, r, early!, currency);
      if (retained.error) { setAlertMsg("Chưa ghi được doanh thu phòng đêm chưa ở nên chưa trả phòng: " + retained.error); return; }
    } else if (shorten) {
      const del = await deleteRetainedEarlyCheckoutLines(id, early!);
      if (del.error) { setAlertMsg("Chưa gỡ được dòng giữ tiền cũ nên chưa trả phòng: " + del.error); return; }
    }
    const actualCheckOutDate = status === "checked_out" ? (early?.actualCheckOut ?? (todayStr || localToday())) : undefined; // CASE29FIX-20261214
    const assignmentSync = status === "checked_out" ? await syncAssignmentCheckout(r, actualCheckOutDate!) : null;
    if (assignmentSync?.error) { if (retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds); setAlertMsg("Chưa đồng bộ được ngày kết thúc phòng đã gán nên chưa trả phòng: " + assignmentSync.error); return; }
    const ok = await patchReservation(id, shorten || keepMoney ? { status, checkOut: early!.actualCheckOut, totalAmount: early!.newTotal, nightlyRates: early!.trimmedNightlyRates, actualCheckOutDate, earlyCheckout: true } : directEarly ? { status, checkOut: early!.actualCheckOut, actualCheckOutDate, earlyCheckout: true } : status === "checked_out" ? { status, actualCheckOutDate, earlyCheckout: !!early } : { status }, { status: r.status, checkIn: r.checkIn, checkOut: r.checkOut });
    if (!ok) await assignmentSync?.rollback();
    if (!ok && retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds);
    if (ok && retained) setFolioItems((prev) => [...prev.filter((f) => !retained!.items.some((x) => x.id === f.id)), ...retained!.items]);
    if (ok && shorten) setFolioItems((prev) => prev.filter((f) => !isRetainedEarlyCheckoutItem(f, id)));
    if (ok && shorten) { const svc = await applyShortenServiceAdjustment(HOTEL_ID, ACCOUNT_ID, id, r.guestName, Math.max(1, nightsBetween(r.checkIn, early!.actualCheckOut)), currency); if (svc.error) setAlertMsg("Đã trả phòng nhưng chưa rút ngắn được dịch vụ theo đêm: " + svc.error); else setFolioItems((prev) => adjustedServiceItems(prev.filter((f) => f.reservationId === id), Math.max(1, nightsBetween(r.checkIn, early!.actualCheckOut)), currency).concat(prev.filter((f) => f.reservationId !== id))); }
    if (ok) {
      // Ghi log doi trang thai don (AUDIT) roi nap lai tab Hoat dong cua panel (cho ghi xong moi nap de thay dong moi ngay).
      const logAction = status === "cancelled" ? "booking_cancelled" : status === "in_house" ? "booking_checked_in" : status === "checked_out" ? "booking_checked_out" : "booking_updated";
      const logLabel = status === "cancelled" ? "Huỷ đơn" : status === "in_house" ? "Nhận phòng" : status === "checked_out" ? "Trả phòng" : status === "no_show" ? "Đánh dấu không đến" : "Đổi trạng thái";
      const dShort = (d: string) => d.split("-").reverse().join("/");
      await writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: logAction,
        entityType: "reservation",
        entityId: id,
        summary: `${logLabel} ${r.guestName} · ${dShort(r.checkIn)} → ${dShort(r.checkOut)}${r.roomNumbers.length > 0 ? ` · phòng ${r.roomNumbers.join(", ")}` : ""}`,
        details: { reservationId: id, guestName: r.guestName, checkIn: r.checkIn, checkOut: directEarly ? early!.actualCheckOut : r.checkOut, oldCheckOut: r.checkOut, earlyCheckout: !!early, earlyChoice: earlyChoice ?? null, roomNumbers: r.roomNumbers, oldStatus: r.status, newStatus: status, totalAmount: r.totalAmount, roomTotalAmount: shorten || keepMoney ? early!.newTotal : r.totalAmount, retainedTotal: keepMoney ? early!.retainedTotal : 0, oldTotalAmount: r.totalAmount },
      });
      if (detailId === id) await loadDetailActivity(id);
    }
    // Tra phong xong: phong dang Sach tu chuyen Chua don. Doi ket qua va
    // bao ngay neu khong chuyen duoc (truoc day loi bi nuot lang).
    if (ok && status === "checked_out") {
      const hk = await markRoomsDirtyAfterCheckout(HOTEL_ID, r.roomNumbers);
      if (hk.error) setAlertMsg(`Đã trả phòng nhưng chưa chuyển phòng ${r.roomNumbers.join(", ")} sang Chưa dọn: ${hk.error} — chạy file SQL 22 trong Supabase rồi đổi tay ở trang Buồng phòng.`);
      else if (r.roomNumbers.length > 0 && hk.flipped === 0 && r.roomNumbers.some((n) => catalog.rooms.find((rm) => rm.number === n)?.housekeepingStatus === "clean")) setAlertMsg(`Đã trả phòng nhưng phòng ${r.roomNumbers.join(", ")} vẫn đang Sạch — kiểm tra lại ở trang Buồng phòng.`);
    }
  }

  function openExtend() {
    if (denyPerm(canEditRes, "sửa / gia hạn đơn")) return; // AUDIT1256
    if (!detail) return;
    const segBlock = segExtendBlock(detail);
    if (segBlock) return showToast(segBlock, "error");
    setExtCheckOut(addDays(detail.checkOut, 1));
    setExtError("");
    setExtBlockers([]);
    setExtAltRooms([]);
    setUpgradingId(null);
    setExtending(true);
  }

  const extNights = detail ? Math.max(0, Math.round((toTime(extCheckOut) - toTime(detail.checkOut)) / DAY_MS)) : 0;
  const extIsChannel = detail ? isTrueChannelBooking(detail) : false; // CASE28FIX-20261214
  const extPlan = detail ? (extIsChannel ? standardPlanFor(catalog.ratePlans, "frontdesk", detail.roomTypeId) : catalog.ratePlans.find((p) => p.id === detail.ratePlanId)) : undefined;
  const extAltPlan = detail ? standardPlanFor(catalog.ratePlans, "frontdesk", detail.roomTypeId) : undefined;
  const extAltAdded = detail && extAltPlan && extNights > 0 ? priceBreakdown(extAltPlan, catalog.ratePlans, detail.checkOut, extCheckOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods, currency).grandTotal : 0;
  // Tong moi = tong cu + tien cac dem them (gia goi theo ngay + phu thu khach them).
  const extAdded =
    detail && extPlan && Number.isFinite(extNights) && extNights > 0
      ? priceBreakdown(extPlan, catalog.ratePlans, detail.checkOut, extCheckOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods, currency).grandTotal
      : 0;
  const extTotal = detail ? detail.totalAmount + extAdded : 0;

  async function saveExtend(targetRoomNumber?: string) { // CASE28FIX-20261214
    if (denyPerm(canEditRes, "sửa / gia hạn đơn")) return; // AUDIT1256
    if (extIsChannel && denyPerm(perm.can("reservations.create"), "tạo đơn trực tiếp cho đêm thêm")) return; // AUDIT1256
    if (targetRoomNumber && denyPerm(perm.can("reservations.assign_room"), "gán / chuyển phòng")) return; // AUDIT1256
    if (!detail) return;
    if (!extCheckOut) return setExtError("Chưa chọn ngày đi mới.");
    if (!extPlan) return setExtError("Không tìm thấy gói giá của đơn này — không tính được tiền các đêm thêm.");
    const segBlock = segExtendBlock(detail);
    if (segBlock) return setExtError(segBlock);
    // Chi kiem tra cac dem them (khoang ngay cu don nay dang giu nguyen):
    // ngay di moi + con ton + co gia cac dem them.
    // CASE20FIX-20261213: tai lai ton/phong moi nhat truoc khi gia han.
    const fresh = await loadFreshAvailabilityData(HOTEL_ID, checkInTime);
    if (!fresh.data) return setExtError(`Không kiểm tra được tồn phòng mới nhất (${fresh.error ?? "lỗi tải dữ liệu"}) — chưa gia hạn để tránh trùng phòng.`);
    const freshDetail = fresh.data.reservations.find((r) => r.id === detail.id);
    if (!freshDetail || freshDetail.checkIn !== detail.checkIn || freshDetail.checkOut !== detail.checkOut || freshDetail.roomNumbers.join(",") !== detail.roomNumbers.join(","))
      return setExtError("Đơn này vừa bị sửa/gán phòng ở tab/máy khác — tải lại trang rồi gia hạn lại. Chưa ghi gì thêm.");
    const useAltRoom = !!targetRoomNumber && !detail.roomNumbers.includes(targetRoomNumber);
    const savePlan = useAltRoom ? extAltPlan : extPlan;
    if (!savePlan) return setExtError("Chưa có gói giá Lễ tân cho loại phòng này — không tính được tiền đêm thêm khi chuyển phòng.");
    const check = validateExtend(fresh.data, freshDetail, extCheckOut, savePlan, catalog.ratePlans, priceOverrides, detail.channelCode, baseRatePeriods, effectiveRestrictions, { currency, ...(targetRoomNumber ? { targetRoomNumbers: [targetRoomNumber] } : {}) }); // AUDIT1256
    if (!check.ok) {
      setExtBlockers(check.blockers ?? []);
      setExtAltRooms((check.alternateRooms ?? []).map((r) => r.number)); // CASE28FIX-20261214
      return setExtError(check.error ?? "Không gia hạn được.");
    }
    setExtBlockers([]);
    setExtAltRooms([]);
    // CASE20FIX2-20261213: chan trung phong vat ly bang truy van truc tiep truoc khi ghi.
    const conflictErr = await assignedRoomConflictError(HOTEL_ID, detail.id, targetRoomNumber ? [targetRoomNumber] : detail.roomNumbers, detail.checkOut, extCheckOut);
    if (conflictErr) return setExtError(conflictErr);
    if (check.warnings.length > 0 && !(await askConfirm(`${check.warnings.join("\n")}\nVẫn gia hạn?`, "Gia hạn"))) return;
    // Don kenh: dem them tao thanh don moi (nguon Le tan) — khong noi
    // dai don kenh vi tien dem them khong phai tien kenh thu.
    if (extIsChannel || useAltRoom) { // CASE28FIX-20261214: don kenh khong sua don goc; phong khac tao doan truc tiep rieng
      const okSeparate = await askConfirm(`${extIsChannel ? "Đơn kênh giữ nguyên ngày và tổng tiền; đêm thêm tạo đơn trực tiếp riêng nguồn Lễ tân." : "Đêm thêm tạo đoạn/đơn trực tiếp riêng, đơn gốc giữ nguyên."}${useAltRoom ? ` Khách chuyển từ phòng ${detail.roomNumbers[0] ?? ""} sang phòng ${targetRoomNumber} ngày ${fmtDate(detail.checkOut)}.` : ""} Tiền đêm thêm: ${`${fmtM(check.addedTotal ?? extAdded)}`}. Tiếp tục?`, "Tạo đơn gia hạn");
      if (!okSeparate) return;
      try {
        window.sessionStorage.setItem("pms-extend-to-booking", JSON.stringify({
          sourceBookingId: detail.id,
          guestName: detail.guestName,
          guestPhone: detail.guestPhone,
          guestEmail: detail.guestEmail ?? "",
          guestDob: detail.guestDob ?? "",
          guestGender: detail.guestGender ?? "",
          guestCountry: detail.guestCountry ?? "",
          guestAddress: detail.guestAddress ?? "",
          guestTaxId: detail.guestTaxId ?? "",
          roomTypeId: detail.roomTypeId,
          roomNumber: targetRoomNumber ?? detail.roomNumbers[0] ?? "",
          planId: savePlan.id,
          moveFromRoom: useAltRoom ? (detail.roomNumbers[0] ?? "") : "",
          sourceChannelCode: detail.channelCode,
          addedTotal: check.addedTotal ?? (useAltRoom ? extAltAdded : extAdded),
          checkIn: detail.checkOut,
          checkOut: extCheckOut,
          adults: detail.adults ?? detail.guests,
          children: detail.children ?? 0,
        }));
      } catch { /* bo qua */ }
      router.push(`/${HOTEL_ID}/reservations/new`);
      return;
    }
    const extNightly = adjustNightly(
      [...roomNights, ...priceBreakdown(extPlan, catalog.ratePlans, detail.checkOut, extCheckOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods, currency).perNight],
      extTotal, currency,
    );
    const ok = await patchReservation(detail.id, { checkOut: extCheckOut, totalAmount: extTotal, nightlyRates: extNightly },
      { status: detail.status, checkIn: detail.checkIn, checkOut: detail.checkOut, totalAmount: detail.totalAmount, paidAmount: detail.paidAmount });
    if (ok) setExtending(false);
  }

  // Chenh lech gia neu chuyen don b sang loai phong cua room (tong tien
  // loai moi tru tong tien hien tai); null khi chua tinh duoc gia.
  const upgradePriceDiff = (b: Reservation, room: Room): number | null => {
    const plan = standardPlanFor(catalog.ratePlans, b.channelCode, room.roomTypeId);
    if (!plan) return null;
    const bd = priceBreakdown(plan, catalog.ratePlans, b.checkIn, b.checkOut, b.adults ?? b.guests, b.children ?? 0, priceOverrides, baseRatePeriods, currency);
    if (bd.unpriced.length > 0) return null;
    return bd.grandTotal - b.totalAmount;
  };

  // Phong trong de nang hang 1 don: phong chua co ai trong toan bo ky o
  // cua don (moi loai phong deu duoc), tru phong don dang o; chi phong
  // da don xong, khong tam dong; chi loai co gia bang hoac cao hon.
  const upgradeCandidates = (b: Reservation) =>
    availData.rooms
      .filter((rm) => !b.roomNumbers.includes(rm.number) && (!isTrueChannelBooking(b) || rm.roomTypeId === b.roomTypeId)) // CASE35FIX5-20261215
      .map((rm) => {
        const fits = roomFits(availData, rm, rm.roomTypeId, b.checkIn, b.checkOut, b.id);
        if (!fits.ok || fits.warnings.length > 0) return null;
        const diff = upgradePriceDiff(b, rm);
        if (diff === null || diff < 0) return null;
        return { room: rm, diff };
      })
      .filter((x): x is { room: Room; diff: number } => x !== null)
      .sort((x, y) => x.diff - y.diff || x.room.number.localeCompare(y.room.number));

  // Nang hang don chan phong (vd don OTA chiem phong 103 dem nay): chuyen
  // don do sang phong trong loai khac, GIU NGUYEN goi gia + tong tien —
  // khach khong tra them, khach san chiu chenh lech. Chi don 1 phong,
  // chua nhan phong (pending/confirmed).
  async function upgradeBlockingBooking(b: Reservation, newRoomNumber: string, diff: number) {
    // AUDIT1256: nang hang don chan, khach giu gia, khach san chiu chenh = move + override.
    if (denyPerm(perm.can("reservations.move_room") && perm.can("reservations.override_rate"), "nâng hạng đơn khác giữ nguyên giá")) return;
    if (!detail) return;
    if (b.status === "in_house") return setExtError("Đơn đang ở không chuyển cả kỳ sang loại phòng khác được — mở đơn đó và bấm Quick Edit cho các đêm còn lại.");
    const room = availData.rooms.find((rm) => rm.number === newRoomNumber);
    if (!room) return setExtError("Không tìm thấy phòng này.");
    if (isTrueChannelBooking(b) && room.roomTypeId !== b.roomTypeId)
      return setExtError(`Đơn kênh ${getChannelName(b.channelCode)} không đổi loại phòng trong PMS được. Hãy sửa loại phòng trên extranet ${getChannelName(b.channelCode)} hoặc để khách sửa trên cổng khách của kênh, rồi kéo revision về PMS; giá lấy theo revision của kênh. Trong PMS chỉ gán/đổi phòng vật lý cùng loại phòng.`);
    const oldRoom = b.roomNumbers.find((n) => detail.roomNumbers.includes(n)) ?? b.roomNumbers[0];
    if (!oldRoom) return setExtError("Không xác định được phòng đang chặn.");
    const newType = room.roomTypeId;
    const okMove = await askConfirm(
      `Chuyển đơn ${b.guestName} (${getChannelName(b.channelCode)}) từ phòng ${oldRoom} (${roomTypeName(b.roomTypeId)}, ${fmtM(b.totalAmount)}) sang phòng ${newRoomNumber} (${roomTypeName(newType)})? Khách vẫn trả ${fmtM(b.totalAmount)}${diff > 0 ? `, khách sạn chịu thêm ${fmtM(diff)}` : ", giá không đổi"}.`,
      "Chuyển phòng",
    );
    if (!okMove) return;
    const { error: e1 } = await supabase.from("reservations").update({ room_type_id: newType }).eq("id", b.id);
    if (e1) return showToast("Chuyển phòng không thành công: " + e1.message, "error");
    const { error: e2 } = await supabase
      .from("reservation_rooms")
      .update({ room_number: newRoomNumber })
      .eq("reservation_id", b.id)
      .eq("room_number", oldRoom);
    if (e2) {
      await supabase.from("reservations").update({ room_type_id: b.roomTypeId }).eq("id", b.id);
      return showToast("Chuyển phòng không thành công: " + e2.message + " — đã trả lại loại phòng cũ.", "error");
    }
    const moved: Reservation = { ...b, roomNumbers: b.roomNumbers.map((n) => (n === oldRoom ? newRoomNumber : n)), roomTypeId: newType };
    setReservations((prev) => prev.map((r) => (r.id === b.id ? moved : r)));
    queueChannexDates(stayDates(b.checkIn, b.checkOut));
    await writeAuditLog({
      hotelId: HOTEL_ID,
      accountId: ACCOUNT_ID,
      action: "booking_upgraded",
      entityType: "reservation",
      entityId: b.id,
      summary: `Nâng hạng đơn ${b.guestName}: phòng ${oldRoom} → phòng ${newRoomNumber} (${roomTypeName(b.roomTypeId)} → ${roomTypeName(newType)}), giữ giá ${fmtM(b.totalAmount)}${diff > 0 ? ` — khách sạn chịu thêm ${fmtM(diff)}` : ""}`,
      details: { reservationId: b.id, oldRoom, newRoom: newRoomNumber, oldRoomTypeId: b.roomTypeId, newRoomTypeId: newType, totalAmount: b.totalAmount, absorbedDiff: diff },
    });
    showToast(`Đã chuyển đơn ${b.guestName} sang phòng ${newRoomNumber} — khách vẫn trả ${fmtM(b.totalAmount)}.`, "success");
    setUpgradingId(null);
    // Kiem tra lai gia han voi du lieu moi (phong da duoc giai phong).
    if (!extPlan) return;
    const newAvail: AvailabilityData = {
      ...availData,
      reservations: availData.reservations.map((r) => (r.id === b.id ? moved : r)),
    };
    const check = validateExtend(newAvail, detail, extCheckOut, extPlan, catalog.ratePlans, priceOverrides, detail.channelCode, baseRatePeriods, effectiveRestrictions, { currency }); // AUDIT1256
    if (!check.ok) {
      setExtBlockers(check.blockers ?? []);
      setExtError(check.error ?? "Không gia hạn được.");
    } else {
      setExtBlockers([]);
      setExtError("");
    }
  }


  // ---------- filtering + sorting ----------
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = reservations.filter((r) => {
      if (q && !`${r.guestName} ${r.guestPhone} ${r.id}`.toLowerCase().includes(q)) return false;
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (channelFilter !== "all" && r.channelCode !== channelFilter) return false;
      if (roomTypeFilter !== "all" && r.roomTypeId !== roomTypeFilter) return false;
      if (checkInFilter && r.checkIn !== checkInFilter) return false;
      return true;
    });
    list.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const cmp = typeof av === "number" ? av - (bv as number) : String(av).localeCompare(String(bv));
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [reservations, query, statusFilter, channelFilter, roomTypeFilter, checkInFilter, sortKey, sortAsc]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function resetFilters() {
    setQuery("");
    setStatusFilter("all");
    setChannelFilter("all");
    setRoomTypeFilter("all");
    setCheckInFilter("");
    setPage(1);
  }

  // ---------- CSV export (really downloads a file) ----------
  function exportCsv(rows: Reservation[]) {
    if (denyPerm(perm.can("reservations.export"), "xuất danh sách đơn")) return; // AUDIT1256 (file co SDT + tien)
    if (rows.length === 0) { showToast("Không có đơn nào để xuất.", "error"); return; }
    const q = (v: unknown) => `"${String(v ?? "").split('"').join('""')}"`;
    const header = ["Reservation", "Guest", "Phone", "Date Booked", "Rooms", "Room Type", "Check-In", "Check-Out", "Nights", "Total Due", "Paid", "Transferred AR", "Balance", "Currency", "Status", "Source"].map(q).join(",");
    const lines = rows.map((r) => {
      const items = folioItems.filter((f) => f.reservationId === r.id);
      const terminal = terminalFolioTotals(r, items);
      const total = terminal.isTerminal ? terminal.totalDue : r.totalAmount + folioExtrasTotal(items) + folioServiceVatTotal(items) + roomExclusiveAmountWithItems(r, items, currency);
      const transferred = r.transferredAmount ?? 0;
      const balanceDue = terminal.isTerminal ? terminal.balance : total - r.paidAmount - transferred;
      return [r.id, r.guestName, r.guestPhone, fmtDate(r.createdAt), r.roomNumbers.join(" ") || "-", roomTypeName(r.roomTypeId),
        fmtDate(r.checkIn), fmtDate(r.checkOut), nightsOf(r), total, r.paidAmount, transferred, balanceDue, currency, STATUS_LABELS[r.status], getChannelName(r.channelCode)
      ].map(q).join(",");
    });
    const blob = new Blob(["\ufeff" + [header, ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "reservations.csv";
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Đã xuất ${rows.length} đơn ra file CSV — kiểm tra thư mục tải về của trình duyệt.`, "success");
  }

  async function applyBulk() {
    if (bulkAction === "export" && denyPerm(perm.can("reservations.export"), "xuất danh sách đơn")) return; // AUDIT1256
    if (bulkAction === "cancel" && denyPerm(perm.can("reservations.cancel"), "huỷ đơn")) return; // AUDIT1256
    const rows = reservations.filter((r) => selected.has(r.id));
    if (rows.length === 0) { showToast("Chưa tick chọn đơn nào.", "error"); return; }
    if (bulkAction === "export") exportCsv(rows);
    else {
      // Chi huy duoc don cho xac nhan / da xac nhan va KHONG phai doan
      // tach ky (canCancel voi danh sach day du chan doan tach — huy
      // hang loat khong duoc qua mat chia lai tien tung doan).
      const okRows = rows.filter((r) => canCancel(r, reservations).ok);
      const splitSkipped = rows.filter((r) => activeSegmentsOf(r, reservations).length > 1).length;
      const skipped = rows.length - okRows.length;
      if (okRows.length === 0)
        { showToast(splitSkipped > 0
            ? "Không huỷ được đơn nào: đơn đoạn tách kỳ phải huỷ từng đoạn (có chia lại tiền) ở panel chi tiết / trang chi tiết đơn, không huỷ hàng loạt."
            : "Không huỷ được đơn nào trong các đơn đã chọn (chỉ huỷ được đơn chờ xác nhận / đã xác nhận).", "error"); return; }
      if (!(await askConfirm(`Huỷ ${okRows.length} đơn đã chọn?${okRows.some((r) => channelCancelWarning(r)) ? "\n\n⚠ Có đơn kênh trong danh sách: huỷ trong PMS không huỷ đơn trên kênh — hãy huỷ trên kênh rồi kéo đơn về." : ""}${skipped > 0 ? ` ${skipped} đơn sẽ được bỏ qua${splitSkipped > 0 ? ` (gồm ${splitSkipped} đoạn tách kỳ — huỷ từng đoạn để chia lại tiền)` : " (đang ở / đã trả phòng)"}.` : ""}`, "Huỷ đơn"))) return;
      const { data: updatedRows, error } = await supabase.from("reservations")
        .update({ status: "cancelled" })
        .in("id", okRows.map((r) => r.id))
        .in("status", ["pending", "confirmed"])
        .select("id");
      if (error) { showToast("Huỷ đơn trên cơ sở dữ liệu không thành công: " + error.message, "error"); return; }
      const updatedIds = new Set((updatedRows ?? []).map((r) => r.id as string));
      const doneRows = okRows.filter((r) => updatedIds.has(r.id));
      setReservations((prev) =>
        prev.map((r) => (updatedIds.has(r.id) ? { ...r, status: "cancelled" as ReservationStatus } : r))
      );
      const dShort = (d: string) => d.split("-").reverse().join("/");
      await Promise.all(doneRows.map((r) => writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: "booking_cancelled",
        entityType: "reservation",
        entityId: r.id,
        summary: `Huỷ đơn ${r.guestName} · ${dShort(r.checkIn)} → ${dShort(r.checkOut)}${r.roomNumbers.length > 0 ? ` · phòng ${r.roomNumbers.join(", ")}` : ""}`,
        details: { reservationId: r.id, guestName: r.guestName, checkIn: r.checkIn, checkOut: r.checkOut, roomNumbers: r.roomNumbers, oldStatus: r.status, newStatus: "cancelled", totalAmount: r.totalAmount },
      })));
      if (detailId && doneRows.some((r) => r.id === detailId)) await loadDetailActivity(detailId);
      queueChannexDates(doneRows.flatMap((r) => stayDates(r.checkIn, r.checkOut)));
      if (doneRows.length < okRows.length)
        showToast(`Đã huỷ ${doneRows.length}/${okRows.length} đơn — ${okRows.length - doneRows.length} đơn vừa đổi trạng thái ở tab/máy khác nên không huỷ nữa. Tải lại trang để xem mới nhất.`, "error");
      setSelected(new Set());
      if (doneRows.length === okRows.length) showToast(`Đã huỷ ${doneRows.length} đơn.`, "success");
    }
  }

  const filtersActive = statusFilter !== "all" || channelFilter !== "all" || roomTypeFilter !== "all" || checkInFilter !== "";
  const chipCls = "rounded-full border border-line bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink";
  const thCls = "whitespace-nowrap px-3 py-3 text-left text-xs font-semibold text-muted cursor-pointer select-none";

  // AUDIT1256-20261223: danh sach don can reservations.view.
  if (perm.loading) return <p className="mt-10 text-center text-sm text-muted">Đang tải quyền của bạn ở tòa này...</p>;
  if (!perm.can("reservations.view")) return (
    <div className="cb-card mt-10 p-6 text-center">
      <h1 className="text-xl font-bold text-ink">Vai của bạn không có quyền xem danh sách đơn</h1>
      <p className="mt-2 text-sm text-muted">Danh sách đơn cần quyền “Xem đơn và Lịch phòng” ở tòa này. Buồng phòng làm việc ở trang Buồng phòng.</p>
    </div>
  );
  return (
    <div>
      {/* header row — Cloudbeds: big bold title, square icon actions right.
          Khong co nut Tao dat phong o day — tao don chi bang dau + tren thanh tren
          (giong Cloudbeds), mo trang tao don 5 buoc. */}
      <div className="flex items-center justify-between">
        <h1 className="text-[28px] font-extrabold tracking-tight text-ink">Đặt phòng</h1>
        <div className="flex items-center gap-2 print:hidden">
          <button onClick={() => exportCsv(filtered)} disabled={!perm.can("reservations.export")} className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-base text-ink shadow-sm hover:bg-[var(--nui-bg)] disabled:cursor-not-allowed disabled:opacity-50" title={perm.can("reservations.export") ? "Xuất toàn bộ danh sách đang lọc ra file CSV" : "Xuất danh sách cần quyền của Quản lý tòa/Admin"}><IconDownload className="h-4 w-4" /></button>
          <button onClick={() => { if (denyPerm(perm.can("reservations.export"), "in / xuất danh sách đơn")) return; showToast("Đang mở hộp thoại in — chọn máy in rồi bấm In.", "success"); window.print(); }} disabled={!perm.can("reservations.export")} className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-base text-ink shadow-sm hover:bg-[var(--nui-bg)] disabled:cursor-not-allowed disabled:opacity-50" title={perm.can("reservations.export") ? "In danh sách" : "In danh sách cần quyền của Quản lý tòa/Admin"}><IconPrinter className="h-4 w-4" /></button>
        </div>
      </div>

      {loading && <p className="mt-4 text-sm text-muted">Đang tải dữ liệu từ Supabase...</p>}
      {loadError && <p className="mt-4 text-sm text-danger">Không đọc được dữ liệu từ Supabase: {loadError}</p>}

      <div className="cb-card mt-5 overflow-hidden border-t-4 border-t-primary p-5">
        {/* search — Cloudbeds: magnifier inside, clear button, filter toggle */}
        <div className="flex items-center gap-2">
          <div className="relative w-full max-w-md">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"><IconSearch className="h-4 w-4" /></span>
            <input
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              placeholder="Tìm theo tên khách, email, số điện thoại, mã đơn..."
              className="w-full rounded-lg border border-line py-2 pl-9 pr-8 text-sm text-ink outline-none focus:border-primary"
            />
            {query && (
              <button onClick={() => { setQuery(""); setPage(1); }} className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-xs text-muted hover:bg-[var(--nui-bg)]" title="Xoá tìm kiếm">✕</button>
            )}
          </div>
          <button onClick={() => setShowFilters((v) => !v)} className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-base text-ink shadow-sm hover:bg-[var(--nui-bg)]" title="Hiện / ẩn bộ lọc">
            <IconSliders className="h-4 w-4" />
            {filtersActive && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" />}
          </button>
        </div>

        {/* count + bulk action — Cloudbeds: bold count, blue Bulk Action pill */}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <span className="text-base font-bold text-ink">{filtered.length} đặt phòng</span>
          <span className="mx-1 hidden h-5 w-px bg-line sm:block" />
          <select value={bulkAction} onChange={(e) => setBulkAction(e.target.value as typeof bulkAction)} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-white outline-none">
            <option value="export">Bulk Action: Xuất file các đơn đã chọn</option>
          </select>
          <button onClick={applyBulk} disabled={!perm.can("reservations.export")} title={permTitle(perm.can("reservations.export"), "xuất danh sách đơn")} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">Thực hiện ({selected.size})</button>
        </div>

        {/* filter chips — Cloudbeds: one row of grey pills */}
        {showFilters && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={chipCls}>
              <option value="all">Trạng thái: Tất cả</option>
              {(Object.keys(STATUS_LABELS) as ReservationStatus[]).map((s) => (
                <option key={s} value={s}>{STATUS_LABELS[s]}</option>
              ))}
            </select>
            <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)} className={chipCls}>
              <option value="all">Nguồn: Tất cả</option>
              {CHANNELS.map((c) => (<option key={c.code} value={c.code}>{c.name}</option>))}
            </select>
            <select value={roomTypeFilter} onChange={(e) => setRoomTypeFilter(e.target.value)} className={chipCls}>
              <option value="all">Loại phòng: Tất cả</option>
              {catalog.roomTypes.map((t) => (<option key={t.id} value={t.id}>{t.name}</option>))}
            </select>
            <DatePicker value={checkInFilter} onChange={(v) => { setCheckInFilter(v); setPage(1); }} placeholder="Ngày đến" clearable variant="chip" />
            <button onClick={resetFilters} className="rounded-full bg-[var(--nui-bg)] px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted">Reset Filters</button>
          </div>
        )}

        {/* table — Cloudbeds: clean white header, grey semibold labels */}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[1050px] text-sm text-ink">
            <thead className="border-b-2 border-line bg-surface">
              <tr>
                <th className="px-3 py-3"><input type="checkbox" className="accent-primary" checked={pageRows.length > 0 && pageRows.every((r) => selected.has(r.id))} onChange={(e) => {
                  setSelected((prev) => {
                    const next = new Set(prev);
                    pageRows.forEach((r) => (e.target.checked ? next.add(r.id) : next.delete(r.id)));
                    return next;
                  });
                }} /></th>
                <th className={thCls}>Reservation</th>
                <th className={thCls} onClick={() => toggleSort("guestName")}>Tên khách ⇅</th>
                <th className={thCls} onClick={() => toggleSort("createdAt")}>Ngày đặt ⇅</th>
                <th className={thCls}>Số phòng</th>
                <th className={thCls}>Loại phòng</th>
                <th className={thCls} onClick={() => toggleSort("checkIn")}>Check-In ⇅</th>
                <th className={thCls}>Check-Out</th>
                <th className={thCls}>Đêm</th>
                <th className={thCls} onClick={() => toggleSort("totalAmount")}>Tổng tiền ⇅</th>
                <th className={thCls}>Trạng thái</th>
                <th className={thCls}>Nguồn</th>
                <th className={thCls}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.id} className="border-t border-[var(--nui-bg)] hover:bg-primary-soft">
                  <td className="px-3 py-3"><input type="checkbox" className="accent-primary" checked={selected.has(r.id)} onChange={() => toggleSelect(r.id)} /></td>
                  <td className="px-3 py-3 font-medium">
                    <span className={query.trim() && r.id.toLowerCase().includes(query.trim().toLowerCase()) ? "rounded bg-warning-soft px-1 py-0.5" : ""}>{r.id}</span>
                  </td>
                  <td className="px-3 py-3 font-medium text-primary cursor-pointer hover:underline" title="Bấm để mở bảng chi tiết" onClick={() => openDetail(r.id, "stay")}>{r.groupId && reservations.filter((x) => x.groupId === r.groupId).length > 1 ? "+ " : ""}{r.guestName}{r.splitStayId && reservations.some((x) => x.id !== r.id && x.splitStayId === r.splitStayId && x.status !== "cancelled" && x.status !== "no_show") && <span className="ml-1.5 whitespace-nowrap rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">Tách kỳ</span>}</td>
                  <td className="px-3 py-3">{fmtDate(r.createdAt)}</td>
                  <td className="px-3 py-3">
                    <span className="inline-flex items-center gap-1">
                      {(r.lockedRooms ?? []).length > 0 && <IconLock className="h-3 w-3 shrink-0 text-muted" />}
                      {r.roomNumbers.join(", ") || "—"}
                    </span>
                  </td>
                  <td className="px-3 py-3">{roomTypeName(r.roomTypeId)}</td>
                  <td className="px-3 py-3">{fmtDate(r.checkIn)}</td>
                  <td className="px-3 py-3">{fmtDate(r.checkOut)}</td>
                  <td className="px-3 py-3">{nightsOf(r)}</td>
                  <td className="px-3 py-3">
                    {fmtM(isCancelledOrNoShow(r) ? terminalFolioTotals(r, folioItems.filter((f) => f.reservationId === r.id)).totalDue : r.totalAmount + folioExtrasTotal(folioItems.filter((f) => f.reservationId === r.id)) + folioServiceVatTotal(folioItems.filter((f) => f.reservationId === r.id)) + roomExclusiveAmountWithItems(r, folioItems.filter((f) => f.reservationId === r.id), currency))}
                    {r.totalAmount === 0 && nightsOf(r) > 0 && !["cancelled", "no_show"].includes(r.status) && (
                      <span className="ml-1.5 whitespace-nowrap rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning" title={`Tổng ${fmtM(0)} — có thể do chưa nhập giá cho các đêm này ở Lịch giá. Kiểm tra giá theo kênh rồi sửa đơn.`}>⚠ chưa có giá</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <span className={`mr-1.5 inline-block h-2.5 w-2.5 rounded-full ${STATUS_STYLES[r.status].split(" ")[0]}`} />
                    {STATUS_LABELS[r.status]}
                  </td>
                  <td className="px-3 py-3 text-muted">
                    {getChannelName(r.channelCode)}
                    {["booking_com", "agoda", "expedia", "airbnb"].includes(r.channelCode) && (
                      <span className="text-muted"> ({r.paymentCollector === "channel_collect" ? "Channel Collect" : "Hotel Collect"})</span>
                    )}
                    {r.channelCode === "frontdesk" && <span className="text-muted"> (Walk-In)</span>}
                    {r.channelCode === "website" && <span className="text-muted"> (Booking Engine)</span>}
                    <div className="text-xs text-muted">Nguồn: {bookingSourceLabel(r.channelCode, r.sourceId ? sourceNames.get(r.sourceId) : null, r.channexBookingId)}</div> {/* CASE38FIX-20261215 */}
                  </td>
                  <td className="px-3 py-3">
                    <span className="flex gap-1">
                      <button onClick={() => openDetail(r.id, "notes")} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-sm hover:bg-[var(--nui-bg)]" title="Ghi chú — mở bảng chi tiết ở tab Ghi chú"><IconFileText className="h-4 w-4" /></button>
                      <button onClick={() => openDetail(r.id, "folio")} disabled={!canMoney} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-sm hover:bg-[var(--nui-bg)] disabled:cursor-not-allowed disabled:opacity-50" title={canMoney ? "Folio — mở bảng chi tiết ở tab Folio" : "Vai của bạn không có quyền xem Folio ở tòa này"}><IconReceipt className="h-4 w-4" /></button>
                    </span>
                  </td>
                </tr>
              ))}
              {pageRows.length === 0 && (
                <tr><td colSpan={13} className="px-3 py-10 text-center text-muted">Không có đơn nào khớp bộ lọc.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {/* pagination — Cloudbeds: "Showing X to Y of Z entries • View up to N" */}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--nui-bg)] pt-3 text-xs text-muted">
          <span>
            Hiển thị {filtered.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)} trong {filtered.length} đơn • Mỗi trang
          </span>
          <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-md border border-line bg-surface px-1.5 py-1 font-medium text-ink">
            {[5, 10, 20].map((n) => (<option key={n} value={n}>{n}</option>))}
          </select>
          <span className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface font-semibold text-primary">{currentPage}</span>
          <button disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface disabled:opacity-40">‹</button>
          <button disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface disabled:opacity-40">›</button>
        </div>
      </div>

      {/* ---------- reservation detail drawer + folio ---------- */}
      {detail && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => { setDetailId(null); setEditing(false); setExtending(false); }} />
          <div className="fixed inset-y-0 right-0 z-50 flex w-[26rem] max-w-[92vw] flex-col bg-surface shadow-2xl">
            <div className="border-b border-[var(--nui-bg)] p-5">
              <div className="flex items-start gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--nui-bg)] text-base font-bold text-ink">{guestInitials(detail.guestName)}</div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xl font-bold text-ink">{detail.guestName}</div>
                  <div className="truncate text-sm text-muted">{detail.id}</div>
                {(detail.tags ?? []).length > 0 && (
                  <div className="mt-1.5"><GuestTagChips tags={detail.tags ?? []} /></div>
                )}
                </div>
                <button onClick={() => { setDetailId(null); setEditing(false); setExtending(false); }} className="cb-btn-ghost flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm">✕</button>
              </div>
              <div ref={statusMenuRef} className="relative mt-3">
                {statusOptions(detail.status).length === 0 ? (
                  <div className="flex w-full items-center justify-between rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink">
                    <span className="flex items-center gap-2">
                      <span className={`inline-block h-2.5 w-2.5 rounded-full ${STATUS_STYLES[detail.status].split(" ")[0]}`} />
                      {STATUS_LABELS[detail.status]}
                    </span>
                  </div>
                ) : (
                  <button onClick={() => setStatusMenuOpen((v) => !v)} className="flex w-full items-center justify-between rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink">
                    <span className="flex items-center gap-2">
                      <span className={`inline-block h-2.5 w-2.5 rounded-full ${STATUS_STYLES[detail.status].split(" ")[0]}`} />
                      {STATUS_LABELS[detail.status]}
                    </span>
                    <span className="text-muted">▾</span>
                  </button>
                )}
                {statusMenuOpen && (
                  <div className="absolute left-0 right-0 top-full z-40 mt-1 rounded-xl border border-line bg-surface py-1 shadow-lg">
                    {statusOptions(detail.status).length === 0 ? (
                      <div className="px-4 py-2 text-sm text-muted">Đơn này không còn đổi trạng thái được.</div>
                    ) : (
                      statusOptions(detail.status).map((s) => (
                        <button key={s} onClick={() => { setStatusMenuOpen(false); changeStatus(detail.id, s); }} disabled={!statusPermOk(s)} title={statusPermOk(s) ? undefined : "Vai của bạn không có quyền làm thao tác này ở tòa này"} className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ink hover:bg-[var(--nui-bg)] disabled:cursor-not-allowed disabled:opacity-50">
                          <span className={`inline-block h-2.5 w-2.5 rounded-full ${STATUS_STYLES[s].split(" ")[0]}`} />
                          {STATUS_LABELS[s]}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              <Link href={`/${HOTEL_ID}/reservations/${detail.id}`} className="mt-2 inline-block text-sm font-medium text-primary hover:underline">Mở trang chi tiết ↗</Link>
            </div>
            {/* O khoa phong (LOCK2): duoi dau ngan keo. */}
            {/* O khoa phong chi co nghia khi don con hieu luc — don da tra /
                da huy / khong den thi keo da bi chan san nen khoa khong co tac dung. */}
            {["pending", "confirmed", "in_house"].includes(detail.status) && detail.roomNumbers.length > 0 && (
              <div className="space-y-2 border-b border-[var(--nui-bg)] p-4">
                {detail.roomNumbers.map((n) => {
                const locked = (detail.lockedRooms ?? []).includes(n);
                return (
                  <button
                    key={n}
                    onClick={() => toggleLock(n)}
                    disabled={!perm.can("reservations.assign_room")}
                    title={permTitle(perm.can("reservations.assign_room"), "gán / khoá phòng")}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-lg bg-surface-muted p-3 text-left disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface ${locked ? "text-primary" : "text-muted"}`}>
                      {locked ? <IconLock className="h-5 w-5" /> : <IconLockOpen className="h-5 w-5" />}
                    </span>
                    <span>
                      <span className="block text-sm font-semibold text-ink">
                        Phòng {n} — {locked ? "Đã khoá" : "Chưa khoá"}
                      </span>
                      <span className="block text-xs text-muted">
                        {locked ? "Bấm ổ khoá để mở khoá." : "Bấm ổ khoá để khoá, tránh kéo nhầm phòng."}
                      </span>
                    </span>
                  </button>
                );
              })}
              </div>
            )}

            {editing && (
              <div className="absolute inset-0 z-10 overflow-y-auto bg-surface p-5 text-sm">
                <EditReservation
                  hotelId={HOTEL_ID}
                  booking={detail}
                  accommodations={(() => {
                    const group = detail.groupId ? reservations.filter((r) => r.groupId === detail.groupId) : [];
                    const split = detail.splitStayId ? reservations.filter((r) => r.splitStayId === detail.splitStayId && r.status !== "cancelled" && r.status !== "no_show") : [];
                    return group.length > 1 ? group : split.length > 1 ? split : [detail];
                  })()}
                  roomTypes={catalog.roomTypes}
                  ratePlans={catalog.ratePlans}
                  availData={availData}
                  priceOverrides={priceOverrides}
                  baseRatePeriods={baseRatePeriods}
                  restrictions={restrictions}
                  folioItems={detailExtras}
                  allFolioItems={folioItems} // CASE6FIX2-20261213
                  issuedInvoices={editIssuedInvoices} // CASE11FIX-20261213
                  today={todayStr}
                  role={role}
                  formatMoney={(n) => fmtM(n)}
                  askConfirm={askConfirm}
                  compact
                  guestInfoHint="Thông tin khách sửa ở trang chi tiết đơn, tab Khách"
                  onSelectAccommodation={(item) => openDetail(item.id, "stay")}
                  onCancel={() => setEditing(false)}
                  onSave={saveEdit}
                />
              </div>
            )}

            {/* tab bar — Cloudbeds: panel chi tiet co tab, icon o bang mo thang tab */}
            <div className="flex gap-4 border-b border-[var(--nui-bg)] px-5 pt-3 text-sm">
              {(["stay", "folio", "notes", "activity"] as const).filter((t) => (t !== "folio" || canMoney) && (t !== "activity" || perm.can("audit.view"))).map((t) => (
                <button
                  key={t}
                  onClick={() => setDetailTab(t)}
                  className={`pb-2 font-semibold ${detailTab === t ? "border-b-2 border-primary text-primary" : "text-muted"}`}
                >
                  {t === "stay" ? "Chỗ ở" : t === "folio" ? "Folio" : t === "notes" ? `Ghi chú (${detailAllNotes.length})` : "Hoạt động"}
                </button>
              ))}
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
              {detailTab === "stay" && (
                <>
                  {/* Timeline — Cloudbeds: Da dat -> Nhan phong -> Tra phong */}
                  <div className="rounded-xl border border-line p-4">
                    <div className="relative">
                      <div className="absolute left-2 right-2 top-2 h-0.5 bg-line" />
                      <div className="absolute left-2 top-2 h-0.5 bg-primary" style={{ width: `calc(${(timelineStage(detail.status) / 2) * 100}% - ${(timelineStage(detail.status) / 2)}rem)` }} />
                      <div className="relative flex justify-between">
                        {[
                          { label: "Đã đặt", date: fmtDate(detail.createdAt), done: true },
                          { label: "Nhận phòng", date: fmtDate(detail.checkIn), done: timelineStage(detail.status) >= 1 },
                          { label: "Trả phòng", date: fmtDate(detail.checkOut), done: timelineStage(detail.status) >= 2 },
                        ].map((s, i) => (
                          <div key={s.label} className={`flex flex-col ${i === 0 ? "items-start" : i === 2 ? "items-end" : "items-center"}`}>
                            <span className={`flex h-4 w-4 items-center justify-center rounded-full border-2 ${s.done ? "border-primary bg-primary" : "border-line bg-surface"}`}>{s.done && <span className="text-[9px] font-bold text-white">✓</span>}</span>
                            <span className="mt-1.5 text-xs text-muted">{s.date}</span>
                            <span className="text-xs font-semibold text-ink">{s.label}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* The Kenh */}
                  <div className="rounded-xl border border-line p-4">
                    <div className="text-base font-bold text-ink">{getChannelName(detail.channelCode)}</div>
                    <div className="mt-0.5 text-xs text-muted">Mã đơn {detail.id}</div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <span className="rounded-full bg-[var(--nui-bg)] px-2.5 py-1 text-xs font-medium text-ink">{bookingSourceLabel(detail.channelCode, detail.sourceId ? sourceNames.get(detail.sourceId) : null, detail.channexBookingId)}</span>
                      <span className="rounded-full bg-[var(--nui-bg)] px-2.5 py-1 text-xs font-medium text-ink">{detail.paymentCollector === "channel_collect" ? "Kênh thu hộ tiền phòng" : "Khách sạn tự thu"}</span> {/* CASE38FIX-20261215 */}
                      <span className="rounded-full bg-[var(--nui-bg)] px-2.5 py-1 text-xs font-medium text-ink">{roomTypeName(detail.roomTypeId)}</span>
                    </div>
                    {canGuests && specialRequestText(detail.note) && (
                      <div className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
                        <span className="font-semibold">⚠ Yêu cầu đặc biệt: </span>{specialRequestText(detail.note)}
                      </div>
                    )}
                    {canMoney && lateCheckoutLabel(detail, currency) && <div className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs font-semibold text-warning">{lateCheckoutLabel(detail, currency)}</div>} {/* CASE23FIX-20261213 */}
                  </div>

                  {/* The Tien */}
                  <div className="rounded-xl border border-line p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-lg font-bold text-ink">{fmtM(Math.abs(balance))}</div>
                        <div className="text-xs text-muted">{balance < 0 ? "Thừa tiền chờ xử lý" : detail.status === "checked_out" && detail.paymentCollector === "channel_collect" && payBreakdown && payBreakdown.deskDue <= 0 && payBreakdown.channelRoomDue > 0 ? "Kênh còn phải trả" : "Còn nợ"} · Đã thu {fmtM(detail.paidAmount)} / Tổng {fmtM(totalDue)}</div>
                      </div>
                      <button onClick={openAddPayment} disabled={!perm.can("folio.payment")} title={permTitle(perm.can("folio.payment"), "thu tiền / ghi nhận thanh toán")} className="shrink-0 rounded-full border border-primary px-3 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary-soft active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-50">+ Thu tiền</button>
                    </div>
                  </div>

                  {/* The Phong */}
                  <div className="rounded-xl border border-line p-4">
                    {detail.roomNumbers.length > 0 ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-lg font-bold text-ink">{detail.roomNumbers[0]}</span>
                            {detailRoom && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${HK_CHIP[detailRoom.housekeepingStatus]}`}>{HK_LABEL[detailRoom.housekeepingStatus]}</span>}
                          </div>
                          {detail.roomNumbers.length > 1 && <span className="text-xs font-medium text-primary">+{detail.roomNumbers.length - 1} phòng</span>}
                        </div>
                        <div className="mt-1 text-sm text-muted">{roomTypeName(detail.roomTypeId)}</div>
                        <div className="text-xs text-muted">{catalog.ratePlans.find((p) => p.id === detail.ratePlanId)?.name ?? detail.ratePlanId}</div>
                      </>
                    ) : (
                      <div>
                        <div className="text-base font-bold text-ink">Chưa gán phòng</div>
                        <div className="mt-1 text-sm text-muted">Gán phòng trên Lịch phòng để nhận phòng được.</div>
                      </div>
                    )}
                  </div>

                  {/* Chi tiet */}
                  <div className="space-y-2">
                    {canGuests && (<>
                    <DetailRow label="Số điện thoại" value={detail.guestPhone || "—"} />
                    <DetailRow label="Email" value={detail.guestEmail || "—"} />
                    <DetailRow label="Ngày sinh" value={detail.guestDob ? fmtDate(detail.guestDob) : "—"} />
                    <DetailRow label="Giới tính" value={detail.guestGender || "—"} />
                    <DetailRow label="Quốc gia" value={detail.guestCountry || "—"} />
                    <DetailRow label="Địa chỉ" value={detail.guestAddress || "—"} />
                    <DetailRow label="Mã số thuế" value={detail.guestTaxId || "—"} />
                    </>)}
                    <DetailRow label="Ngày đến → đi" value={`${fmtDate(detail.checkIn)} → ${fmtDate(detail.checkOut)} (${detailNights} đêm)`} />
                    <DetailRow label="Số khách" value={`${detail.adults ?? detail.guests} người lớn${(detail.children ?? 0) > 0 ? `, ${detail.children} trẻ em` : ""}`} />
                    <DetailRow label="Ngày đặt" value={fmtDate(detail.createdAt)} />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {detail.status === "pending" && (
                      <button onClick={() => changeStatus(detail.id, "confirmed")} disabled={!canEditRes} title={permTitle(canEditRes, "sửa / duyệt đơn")} className="cb-btn-primary px-3 py-2 text-sm disabled:opacity-50">Duyệt đơn</button>
                    )}
                    {!["cancelled", "no_show", "checked_out"].includes(detail.status) && (
                      <button onClick={openEdit} disabled={!canEditRes} title={permTitle(canEditRes, "sửa đơn")} className="cb-btn-ghost px-3 py-2 text-sm disabled:opacity-50">Edit Reservation</button>
                    )}
                    {["pending", "confirmed", "in_house"].includes(detail.status) && (
                      <button onClick={openExtend} disabled={!canEditRes} title={permTitle(canEditRes, "sửa / gia hạn đơn")} className="cb-btn-ghost px-3 py-2 text-sm disabled:opacity-50">Gia hạn</button>
                    )}
                  </div>

              {["pending", "confirmed", "in_house"].includes(detail.status) && extending && (
                <div className="rounded-xl border border-line p-4">
                  <div className="font-semibold text-ink">Gia hạn — ngày đi hiện tại {fmtDate(detail.checkOut)}</div>
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <div>
                      <span className="text-xs text-muted">Ngày đi mới</span>
                      <div className="mt-0.5"><DatePicker value={extCheckOut} onChange={(v) => { setExtCheckOut(v); setExtAltRooms([]); setExtError(""); }} min={addDays(detail.checkOut, 1)} /></div>
                    </div>
                    {extIsChannel ? (
                      <span className="pb-2 text-sm">Đơn kênh giữ nguyên ngày/tiền. Thêm {extNights} đêm tạo đơn trực tiếp riêng (nguồn Lễ tân) · tiền đêm thêm {fmtM(extAdded)}.</span>
                    ) : (
                      <span className="pb-2 text-sm">Thêm {extNights} đêm · Tổng mới {fmtM(extTotal)} (hiện tại {fmtM(detail.totalAmount)})</span>
                    )}
                  </div>
                  {detail.roomNumbers.length > 0 && (
                    <p className="mt-2 text-xs text-muted">Trước khi lưu sẽ kiểm tra phòng {detail.roomNumbers.join(", ")} còn trống các đêm thêm.</p>
                  )}
                  {detail.roomNumbers.length === 0 && (
                    <p className="mt-2 text-xs text-muted">Đơn chưa gán phòng — trước khi lưu sẽ kiểm tra còn phòng trống loại {roomTypeName(detail.roomTypeId)} các đêm thêm.</p>
                  )}
                  {extError && <p className="mt-2 text-sm text-danger">{extError}</p>}
                  {extAltRooms.length > 0 && (<div className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning"><div className="font-semibold">Phòng hiện tại đã có khách đêm thêm — khách có thể chuyển sang phòng trống cùng loại:</div>{extAltRooms.map((rn) => (<button key={rn} onClick={() => saveExtend(rn)} disabled={!perm.can("reservations.assign_room")} title={permTitle(perm.can("reservations.assign_room"), "gán / chuyển phòng")} className="mt-2 block w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-ink disabled:cursor-not-allowed disabled:opacity-50">Gia hạn chuyển sang phòng {rn} · thêm {fmtM(extAltAdded)} · khách chuyển phòng ngày {fmtDate(detail.checkOut)}</button>))}</div>)}
                  {extBlockers.length > 0 && (
                    <div className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
                      <div className="font-semibold">Phòng đang bị đơn khác giữ — có thể nâng hạng đơn đó sang phòng trống để giải phóng phòng:</div>
                      {extBlockers.map((b) => {
                        const blockingRoom = b.roomNumbers.find((n) => detail.roomNumbers.includes(n)) ?? b.roomNumbers[0] ?? "?";
                        const canUpgrade = b.roomNumbers.length === 1 && ["pending", "confirmed"].includes(b.status);
                        const cands = canUpgrade ? upgradeCandidates(b) : [];
                        return (
                          <div key={b.id} className="mt-2 border-t border-line pt-2">
                            <div>{b.guestName} · {getChannelName(b.channelCode)} · {fmtDate(b.checkIn)} → {fmtDate(b.checkOut)} · {fmtM(b.totalAmount)} · đang giữ phòng {blockingRoom}</div>
                            {canUpgrade ? (
                              upgradingId === b.id ? (
                                <div className="mt-2 space-y-1">
                                  {cands.length === 0 && <div>Không có phòng trống phù hợp để nâng hạng (chỉ hiện phòng đã dọn xong, giá bằng hoặc cao hơn).</div>}
                                  {cands.map(({ room, diff }) => (
                                    <button key={room.number} onClick={() => upgradeBlockingBooking(b, room.number, diff)} disabled={!(perm.can("reservations.move_room") && perm.can("reservations.override_rate"))} title={permTitle(perm.can("reservations.move_room") && perm.can("reservations.override_rate"), "nâng hạng đơn khác giữ nguyên giá")} className="block w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-ink disabled:cursor-not-allowed disabled:opacity-50">
                                      Phòng {room.number} · {roomTypeName(room.roomTypeId)}{diff > 0 ? ` — khách vẫn trả ${fmtM(b.totalAmount)}, khách sạn chịu thêm ${fmtM(diff)}` : " — cùng giá, không phát sinh thêm"}
                                    </button>
                                  ))}
                                  <button onClick={() => setUpgradingId(null)} className="text-ink underline">Đóng</button>
                                </div>
                              ) : (
                                <button onClick={() => setUpgradingId(b.id)} className="mt-1 font-semibold text-ink underline">Chọn phòng khác cho đơn này</button>
                              )
                            ) : (
                              <div className="mt-1">Đơn này có nhiều phòng hoặc khách đã nhận phòng — chuyển phòng thủ công trên Lịch phòng.</div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="mt-3 flex gap-2">
                    <button onClick={() => saveExtend()} disabled={!canEditRes} title={permTitle(canEditRes, "sửa / gia hạn đơn")} className="cb-btn-primary px-3 py-2 text-sm disabled:opacity-50">{extIsChannel ? "Tạo đơn trực tiếp cho đêm thêm" : "Xác nhận gia hạn"}</button>
                    <button onClick={() => setExtending(false)} className="cb-btn-ghost px-3 py-2 text-sm">Huỷ</button>
                  </div>
                </div>
              )}

                </>
              )}
              {detailTab === "folio" && canMoney && (
              <div>
                <div className="text-sm font-bold text-ink">Folio — hoá đơn chi tiết</div>
                <div className="mt-2 space-y-1.5">
                  {terminalTotals?.isTerminal ? (<p className="text-xs text-muted">Tiền phòng chờ ghi đã gỡ (đơn huỷ/không đến) — chỉ phí ghi tay/dòng đã ghi sổ còn tính.</p>) : pendingNights.length === 0 ? (
                    roomNightsBlock(roomNights)
                  ) : (
                    <>
                      {postedNights.length > 0 && (
                        <>
                          <div className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">Đã ghi</div>
                          {roomNightsBlock(postedNights)}
                        </>
                      )}
                      <div className="flex justify-between gap-3 pt-1">
                        <span className="text-xs font-semibold uppercase tracking-wide text-muted">Chờ ghi (Pending) · {pendingNights.length} đêm</span>
                        <span className="text-xs font-semibold text-muted">{fmtM(pendingTotal)}</span>
                      </div>
                      {roomNightsBlock(pendingNights)}
                    </>
                  )}
                  {detailExtras.filter((f) => !f.method && f.kind !== "room").map((f) => (
                    <div key={f.id} className={`flex items-center justify-between gap-3 ${f.voided ? "rounded-lg bg-pink-100 px-2 py-1" : ""}`}>
                      <span className="text-muted">{f.label} — {fmtDate(f.date)}{f.voided ? " · Đã huỷ" : ""}</span>
                      <span className="font-medium text-ink">{fmtM(f.amount)}</span>
                    </div>
                  ))}
                  {detailExtras.filter((f) => f.method).map((f) => (
                    <div key={f.id} className={`flex items-center justify-between gap-3 ${f.voided ? "rounded-lg bg-pink-100 px-2 py-1" : ""}`}>
                      <span className="text-muted">{f.label} — {paymentMethodName(payMethods, f.method)} — {fmtDate(f.date)}{f.voided ? " · Đã huỷ" : ""}</span>
                      <span className="font-medium text-ink">{fmtM(f.amount)}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-3">
                  <button onClick={() => router.push(`/${HOTEL_ID}/reservations/${detail.id}`)} className="cb-btn-ghost px-3 py-2 text-sm">Mở Folio ở trang chi tiết →</button>
                  <p className="mt-1 text-xs text-muted">Thu tiền offline bằng nút + Thu tiền; hoàn tiền / điều chỉnh / doanh thu phòng làm ở trang chi tiết.</p>
                </div>

                <div className="mt-3 space-y-1.5 border-t border-[var(--nui-bg)] pt-3">
                  {folioList.map((fo) => (<div key={fo.id} className="flex justify-between"><span className="text-muted">{fo.name} còn nợ</span><span className="font-semibold text-ink">{fmtM(folioBalance(fo.id))}</span></div>))} {/* CASE37FIX-20261215 */}
                  <div className="flex justify-between"><span className="text-muted">Tổng phải thu (phòng + dịch vụ)</span><span className="font-semibold text-ink">{fmtM(totalDue)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">Đã thanh toán</span><span className="font-semibold text-ink">{fmtM(detail.paidAmount)}</span></div>
                  {detail.paymentCollector === "channel_collect" && payBreakdown && (<>
                    <div className="flex justify-between"><span className="pl-3 text-muted">Kênh đã trả (tiền phòng)</span><span className="font-semibold text-ink">{fmtM(payBreakdown.channelPaid)}</span></div>
                    <div className="flex justify-between"><span className="pl-3 text-muted">Khách trả tại quầy (phát sinh)</span><span className="font-semibold text-ink">{fmtM(payBreakdown.counterPaid)}</span></div>
                    <div className="flex justify-between"><span className="pl-3 text-muted">Tiền phòng kênh còn thiếu</span><span className="font-semibold text-ink">{fmtM(payBreakdown.channelRoomDue)}</span></div>
                    <div className="flex justify-between"><span className="pl-3 text-muted">Phát sinh còn thu tại quầy</span><span className="font-semibold text-ink">{fmtM(payBreakdown.deskDue)}</span></div>
                  </>)} {/* CASE38FIX-20261215 */}
                  {transferredAmount > 0 && (
                    <div className="flex justify-between"><span className="text-muted">Đã chuyển sang phải thu</span><span className="font-semibold text-ink">{fmtM(transferredAmount)}</span></div>
                  )}
                  <div className="flex justify-between"><span className="font-semibold text-ink">{balance < 0 ? "Thừa tiền chờ xử lý" : "Còn nợ"}</span><span className={`font-bold ${balance > 0 ? "text-danger" : "text-success"}`}>{balance !== 0 ? fmtM(Math.abs(balance)) : detail.status === "cancelled" || detail.status === "no_show" ? "Không còn nợ" : "Đã thanh toán đủ"}</span></div>
                  {payBreakdown && payBreakdown.excess > 0 && (
                    <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Tiền thừa {fmtM(payBreakdown.excess)}{payBreakdown.channelExcess > 0 ? ` (tiền kênh ${fmtM(payBreakdown.channelExcess)} — không hoàn tại quầy)` : ""}{payBreakdown.counterExcess > 0 ? ` (tiền quầy ${fmtM(payBreakdown.counterExcess)} — hoàn khách ở trang chi tiết)` : ""}. Mở trang chi tiết để chuyển sang đơn gia hạn/đoạn còn nợ hoặc FO Supervisor/Quản lý/Admin ghi trả lại kênh.</p>
                  )}
                  {(detailExtensionOf || detailExtensions.length > 0) && (
                    <p className="text-xs text-muted">{detailExtensionOf ? <>Đơn gia hạn từ đơn <button onClick={() => router.push(`/${HOTEL_ID}/reservations/${detailExtensionOf}`)} className="font-semibold text-ink underline">{detailExtensionOf}</button> — Folio riêng, xem tổng gộp ở trang chi tiết.</> : <>Đã có đơn gia hạn riêng: {detailExtensions.map((r) => (<button key={r.id} onClick={() => router.push(`/${HOTEL_ID}/reservations/${r.id}`)} className="font-semibold text-ink underline">{r.id}</button>))} — Folio riêng, xem tổng gộp ở trang chi tiết.</>}</p>
                  )}
                  {!terminalTotals?.isTerminal && pendingTotal > 0 && (
                    <p className="text-xs text-muted">Trong đó {fmtM(pendingTotal)} là tiền phòng các đêm chưa tới (chờ ghi) — vẫn tính vào tổng phải thu và còn nợ, như Cloudbeds.</p>
                  )}
                  {detail.totalAmount === 0 && detailNights > 0 && !["cancelled", "no_show"].includes(detail.status) && (
                    <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">⚠ Tổng đơn đang là {fmtM(0)} — có thể do chưa nhập giá cho các đêm này ở Lịch giá. Kiểm tra giá theo kênh rồi sửa đơn.</p>
                  )}
                </div>

                {transferable > 0 && detail.status === "checked_out" && detail.paymentCollector === "channel_collect" && (
                  <div className="mt-3">
                    <button onClick={transferToAr} disabled={transferring || !perm.can("receivables.record")} title={permTitle(perm.can("receivables.record"), "chuyển nợ sang sổ phải thu")} className="cb-btn-ghost px-3 py-2 text-sm disabled:opacity-50">{transferring ? "Đang chuyển..." : `Chuyển sang phải thu (${fmtM(transferable)})`}</button>
                    <p className="mt-1 text-xs text-muted">FO Supervisor/Quản lý/Admin chuyển nợ kênh sang sổ phải thu sau khi khách đã trả phòng, theo từng Folio.</p>
                  </div>
                )}
                {detail.status === "checked_out" && payBreakdown && payBreakdown.deskCollectible > 0 && (
                  <div className="mt-3">
                    <button onClick={transferGuestToAr} disabled={transferring || !perm.can("receivables.record")} title={permTitle(perm.can("receivables.record"), "chuyển nợ khách sang sổ phải thu")} className="cb-btn-ghost px-3 py-2 text-sm disabled:opacity-50">{transferring ? "Đang chuyển..." : `Chuyển nợ khách sang phải thu (${fmtM(payBreakdown.deskCollectible)})`}</button>
                    <p className="mt-1 text-xs text-muted">Phát sinh sau trả phòng khách chưa trả — FO Supervisor/Quản lý/Admin chuyển sang Sổ phải thu để theo dõi đòi sau, hoặc thu thêm ở trang chi tiết.</p>
                  </div>
                )}
                {detail.paymentCollector === "channel_collect" && (
                  <p className="mt-2 text-xs text-muted">Đơn này do kênh thu hộ tiền phòng — không thu lại tiền phòng tại quầy; quầy chỉ thu dịch vụ/phát sinh. Kênh trả bằng thẻ ảo (khách sạn tự trừ trên extranet của kênh) hoặc chuyển khoản; khi tiền đã về thì ghi nhận ở trang chi tiết (nút ADD/REFUND PAYMENT), hoặc chuyển sang phải thu rồi ghi trong Sổ phải thu.</p>
                )}
              </div>
              )}
              {detailTab === "notes" && (
                <div>
                  <div className="text-sm font-bold text-ink">Ghi chú ({detailAllNotes.length})</div>
                  {detailAllNotes.length === 0 ? (
                    <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Chưa có ghi chú nào cho đơn này.</p>
                  ) : (
                    <div className="mt-3 space-y-3">
                      {detailAllNotes.map((n) => (
                        <div key={n.id} className="rounded-xl border border-line px-4 py-3">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                            <b className="text-ink">{n.author}</b>
                            {n.createdAt && <span>{fmtDate(n.createdAt.slice(0, 10))}</span>}
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-ink">{n.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="mt-4">
                    <textarea
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Ghi chú cho ca sau: khách đến muộn, cần thêm khăn..."
                      rows={3}
                      className="w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
                    />
                    <button onClick={addDetailNote} disabled={!canEditRes} title={permTitle(canEditRes, "sửa đơn / thêm ghi chú")} className="cb-btn-primary mt-2 px-4 py-2 text-sm disabled:opacity-50">+ Thêm ghi chú</button>
                  </div>
                </div>
              )}
              {detailTab === "activity" && perm.can("audit.view") && (
                <div>
                  <div className="text-sm font-bold text-ink">Hoạt động của đơn</div>
                  {detailActivity.length === 0 ? (
                    <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Chưa có hoạt động nào cho đơn này.</p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {detailActivity.map((log) => (
                        <li key={log.id} className="flex gap-3">
                          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
                          <div className="min-w-0">
                            <div className="text-ink">{log.summary}</div>
                            <div className="mt-0.5 text-xs text-muted">
                              {log.actorName} · {fmtDateTime(log.createdAt)}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {payOpen && detail && (
        <AddPaymentDrawer canRecord={perm.can("folio.payment")}
          guestName={detail.guestName} reservationId={detail.id}
          rooms={detail.roomNumbers.length > 0 ? detail.roomNumbers.map((n) => ({ value: n, label: `${detail.guestName} - ${detail.id} · Phòng ${n}` })) : [{ value: "", label: `${detail.guestName} - ${detail.id} · Chưa gán phòng` }]}
          roomValue={payRoom}
          onRoomChange={(v) => { setPayRoom(v); const f = folioList.find((x) => x.name.includes(v)); if (v && f) { setPayFolioId(f.id); const cap = payCapFor(f.id, paySource); setPayAmount(cap); setPayAmountText(cap ? String(cap) : ""); } }}
          folios={folioList} folioId={payFolioId}
          onFolioChange={(v) => { setPayFolioId(v); const cap = payCapFor(v, paySource); setPayAmount(cap); setPayAmountText(cap ? String(cap) : ""); }}
          balanceDue={folioBalance(payFolioId)} cap={payCap}
          capHint={`Mặc định bằng ${isChannelPay && payBreakdown ? (payIsChannel ? "số tiền kênh còn ghi nhận được" : "phần phát sinh còn thu tại quầy") : "số còn nợ của folio"}: ${fmtM(payCap)}. Thu quá phần này thì bị chặn.`}
          amount={payAmount} amountText={payAmountText}
          onAmountChange={(a, t) => { setPayAmount(a); setPayAmountText(t); }}
          methods={offlinePayMethods} method={payMethod} onMethodChange={setPayMethod}
          note={payNote} onNoteChange={setPayNote}
          date={payDate} businessDate={businessDate} onDateChange={setPayDate}
          currency={currency} busy={payBusy}
          warning={isChannelPay && paySource === "counter" ? `Không thu tiền phòng tại quầy — ${getChannelName(detail.channelCode)} đã thu hộ. Chỉ thu dịch vụ/phát sinh.` : null}
          source={isChannelPay ? { value: paySource, channelLabel: `Kênh trả tiền phòng (chuyển khoản từ kênh) — ghi nhận được ${payBreakdown ? fmtM(payBreakdown.channelRecordable) : ""}`, counterLabel: `Khách trả tại quầy — chỉ dịch vụ/phát sinh, còn thu ${payBreakdown ? fmtM(payBreakdown.deskCollectible) : ""}`, onChange: (v) => { setPaySource(v); setPayMethod(""); const cap = payCapFor(payFolioId, v); setPayAmount(cap); setPayAmountText(cap ? String(cap) : ""); } } : null}
          onClose={() => setPayOpen(false)} onSave={() => void submitAddPayment()}
        />
      )}
      {alertMsg && <AlertDialog message={alertMsg} onClose={() => setAlertMsg(null)} />}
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

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted">{label}</span>
      <span className="text-right font-medium text-ink">{value}</span>
    </div>
  );
}
