"use client";
// EMAIL3-20261216 — header/ACTIONS/tabs Cloudbeds + Email Messages, khong tra phong nhanh.
// REG40FIX-20261216 — doan dang o co Tra phong toan ky + Khach bo di.
// CASE40FIX3-20261215 — khach bo di: AR theo tung Folio, bu so du thua, khoa nguoi/ca hien tai.
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE38FIX3-20261215 — helper theo han muc ben tra; sentinel chi trong comment.
// CASE38FIX-20261215 — nguon OTA + chan thu trung tien phong kenh.
// CASE37FIX2-20261215 — hoa don tu dong bo tien thu folio, tung phan giu tay A3.
// CASE37FIX-20261215 — Move Transactions tien phong cho ghi theo tung dem.
// CASE36FIX-20261215 — Hoa don theo tung folio: mac dinh folio dang mo.
// CASE34FIX-20261215 — Dieu chinh: ly do bat buoc, canh bao hoa don, nhan don kenh.
// CASE33FIX-20261215 — Boi thuong/hong do co ghi chu + xac nhan khach.
// CASE32FIX-20261215 — Add Products co Giat ui/Minibar, VAT10 manual_service.
// CASE31FIX2-20261214 — Add Products kieu Cloudbeds: nhom/san pham/gan khach, dang tung dong theo ngay.
// CASE29FIX-20261214 — tra som dong bo lich/gan phong/nhan don kenh.
// CASE24FIX2-20261214 — nhan tien phong ky o tach khoi tong Folio giu tien.
// Edit Reservation dung chung, bo form sua gop thong tin khach. Nen FIX34.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  COUNTRIES,
  DEFAULT_PAYMENT_METHODS,
  DEFAULT_TAXES,
  bookingSourceLabel,
  getChannelName,
  guestDisplayName,
  guestKey,
  isChannelPayMethod,
  mergeInvoiceSettings,
  paymentMethodName,
  resolvePlanPrice,
  splitGuestName,
  type AdditionalGuest,
  type BaseRatePeriod,
  type Folio,
  type FolioItem,
  type Invoice,
  type InvoiceLine,
  type InventoryBlock,
  type PaymentMethod,
  type RatePlan,
  type Reservation,
  type ReservationStatus,
  type Room,
  type RoomBlock,
  type RoomHold,
  type RoomType,
  type SourceTaxAssignment,
  type TaxFee,
  type TaxSnapshot,
} from "@/lib/mock-data";
import { formatMoney, formatMoneyExact } from "@/lib/money"; // CASE37FIX-20261215
import { allocateRoomCharges, pendingRoomChargeId, roomChargeFolioId, roomChargeTotalForFolio } from "@/lib/room-charge-folio"; // CASE37FIX-20261215
import { allocateInvoicePayments, invoiceHasPaymentSyncMarker, invoiceLinesWithPaymentSyncMarker, invoicePaymentLabel } from "@/lib/invoice-payment-sync"; // CASE37FIX2-20261215
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { currentHotelId } from "@/lib/current-hotel";
import { markRoomsDirtyAfterCheckout } from "@/lib/checkout-housekeeping";
import { DEFAULT_LATE_CHECKOUT_POLICY, lateCheckoutChannelWarning, lateCheckoutConflictText, lateCheckoutFee, lateCheckoutLabel, lateCheckoutPolicyFromHotel, lateCheckoutWarnings, type LateCheckoutPolicy, type LateCheckoutStatus } from "@/lib/late-checkout"; // CASE23FIX-20261213
import { writeAuditLog } from "@/lib/audit-log";
import { useCurrentRole } from "@/lib/current-role";
import { STATUS_LABELS, STATUS_STYLES } from "@/components/ReservationBar";
import AlertDialog from "@/components/AlertDialog";
import ConfirmDialog from "@/components/ConfirmDialog";
import EarlyCheckoutDialog, { earlyCheckoutInfo, type EarlyCheckoutChoice, type EarlyCheckoutInfo } from "@/components/EarlyCheckoutDialog";
import { adjustedExtrasDue, earlyCheckoutLabel, syncAssignmentCheckout, adjustedServiceItems, applyShortenServiceAdjustment, deleteRetainedEarlyCheckoutLines, insertRetainedEarlyCheckoutLines, isRetainedEarlyCheckoutItem, rollbackRetainedEarlyCheckoutLines, withoutRetainedEarlyCheckoutItems } from "@/lib/early-checkout-services"; // CASE24FIX-20261213

import { useToast } from "@/components/Toast";
import { DatePicker } from "@/components/DatePicker";
import { GuestTagChips } from "@/components/GuestTagChips";
import EditReservation, { type EditReservationDraft } from "@/components/EditReservation";
import { EmailComposeModal, EmailMessagesTab, type EmailComposeMode } from "@/components/ReservationEmailPanel"; // EMAIL3-20261216
import { IconLock, IconLockOpen } from "@/components/icons";
import {
  blockingReservations,
  buildRoomTaxSnapshot,
  canCancel,
  canCheckIn,
  validateFreshCheckout,
  canEdit,
  channelDueAmount,
  netPaidBySource,
  paymentBreakdown,
  computeInvoiceVat,
  computeTaxLines,
  counterPaidAmount as counterPaidFromItems,
  defaultRoomTaxSnapshot,
  folioExtrasTotal,
  terminalChargeItems,
  isCancelledOrNoShow,
  channelCancelWarning,
  channelNoShowWarning, // CASE7FIX-20261213
  channelGuestEditWarning, dobError, issuedInvoiceEditWarning, phoneError, // CASE11FIX-20261213
  terminalFolioTotals,
  folioRoomRevenueTotal,
  folioServiceVatTotal,
  roomExclusiveAmount,
  roomExclusiveAmountWithItems, // CASE24FIX-20261213
  isHoldLive,
  liveFolioItems,
  loadTaxTables,
  serviceVatForNewLine, // CASE23FIX-20261213
  nightsBetween,
  priceBreakdown,
  applyNightlyRates,
  channelPreservedNightlyRates,
  channelSameNights,
  releaseExpiredHolds,
  roomFits,
  roomsLeftRange,
  departureError,
  stayLengthError,
  roomVatCodeOf,
  roomVatRateOf,
  standardPlanFor,
  validateEdit,
  validateExtend,
  isTrueChannelBooking, // CASE28FIX-20261214
  assignedRoomConflictError, // CASE20FIX2-20261213
  loadFreshAvailabilityData, // CASE20FIX-20261213
  validatePayment,
  formatInvoiceNumber,
  invoiceLinesTotal,
  validateRefund,
  specialRequestText, // CASE9FIX-20261213
  type AvailabilityData,
  type StayRestrictions,
} from "@/lib/booking-rules";
import {
  activeSegmentsOf,
  allocateSplitPayment,
  combinedBalanceDue,
  combinePricingDetailed,
  dominantPaymentFolioId,
  applicablePlansForSplit,
  equivalentPlanFor,
  isChannelBooking,
  isSplitTransferItem,
  makeSplitTransferId,
  transferItemsBetween,
  validateFolioItemMutation,
  maxSplitDate,
  minSplitDate,
  nextSegment,
  prevSegment,
  segmentBalanceDue,
  splitSegmentsOf,
  splitTransferInLabel,
  splitTransferOutLabel,
  transferMethods,
  validateCombine,
  validateSplit,
  type SplitMode,
} from "@/lib/split-stay";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

const DAY_MS = 86_400_000;
const toTime = (d: string) => new Date(d + "T00:00:00Z").getTime();
const toISO = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => toISO(toTime(d) + n * DAY_MS);
const nightsOf = (r: Reservation) =>
  Math.round((new Date(r.checkOut + "T00:00:00Z").getTime() - new Date(r.checkIn + "T00:00:00Z").getTime()) / DAY_MS);
const fmt = (n: number) => n.toLocaleString("vi-VN");
const fmtDate = (d: string) => d.split("-").reverse().join("/");
// Ngay dia phuong cua 1 moc thoi gian (created_at luu gio UTC — cat truc
// tiep se lech 1 ngay neu tao sau nua dem gio Viet Nam).
const localDateOf = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// SPLITFIX1: lay het trang (Supabase tra toi da 1000 dong/lan) — build
// nhan (from, to) va phai co ORDER BY on dinh o ben goi.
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
// Dong chuyen tien tach ky: nhan dien bang transfer_id (SPLITFIX1),
// dong cu chua co id thi lui ve nhan.
const isTransferItem = isSplitTransferItem;
const newTransferId = makeSplitTransferId;
const missingTransferIdSql = (msg: string): boolean =>
  msg.includes("transfer_id") && (msg.includes("column") || msg.includes("schema cache") || msg.includes("does not exist"));
const TRANSFER_SQL_MSG =
  "Chưa chạy file SQL SPLITFIX1 (thiếu cột transfer_id) — chạy SQL đó trong Supabase rồi thử lại. Chưa ghi gì thêm để không mất danh tính cặp chuyển tiền.";
// Chinh gia tung dem cho tong dung bang target (giu cac dem dau, dem
// cuoi nhan phan chenh; am thi chia lai theo ti le).
function adjustNightly(nights: { date: string; price: number | null }[], target: number): Record<string, number> {
  const priced = nights.map((n) => ({ date: n.date, price: n.price ?? 0 }));
  if (priced.length === 0) return {};
  const sum = priced.reduce((a, n) => a + n.price, 0);
  const last = priced[priced.length - 1];
  if (last.price + (target - sum) >= 0) {
    last.price += target - sum;
  } else if (sum > 0) {
    let acc = 0;
    priced.forEach((n, i) => {
      if (i === priced.length - 1) n.price = Math.max(0, target - acc);
      else { n.price = Math.floor((n.price * target) / sum); acc += n.price; }
    });
  } else {
    priced.forEach((n, i) => { n.price = i === priced.length - 1 ? target : 0; });
  }
  return Object.fromEntries(priced.map((n) => [n.date, n.price]));
}

type Note = { id: string; author: string; body: string; createdAt: string };
type AuditLog = { id: string; actorName: string; action: string; summary: string; createdAt: string; details?: Record<string, unknown> };
// dd/MM/yyyy HH:mm (gio dia phuong cua trinh duyet).
const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
type TabKey = "stay" | "folio" | "guest" | "credit_cards" | "notes" | "documents" | "activity" | "email"; // EMAIL3-20261216
const TABS: { key: TabKey; label: string }[] = [
  { key: "stay", label: "Accommodations" },
  { key: "folio", label: "Folio" },
  { key: "guest", label: "Guest Details" },
  { key: "credit_cards", label: "Credit Cards" },
  { key: "notes", label: "Notes" },
  { key: "documents", label: "Documents" },
  { key: "activity", label: "Reservation Activity" },
  { key: "email", label: "Email Messages" },
]; // EMAIL3-20261216
const STATUS_EN: Record<ReservationStatus, string> = {
  pending: "CONFIRMATION PENDING", confirmed: "CONFIRMED", in_house: "IN-HOUSE",
  checked_out: "CHECKED OUT", cancelled: "CANCELLED", no_show: "NO-SHOW",
};

type GuestNote = { id: string; body: string; archived: boolean; createdAt: string };

// Form sua thong tin khach trong tab Khach (GUEST2) — chi sua khach, khong
// dung den ngay/phong/gia/tong tien cua don (khac han wizard "Sua don").
type GuestForm = {
  firstName: string; lastName: string; email: string; phone: string; mobile: string;
  dob: string; gender: string; nationality: string; taxId: string;
  street: string; apt: string; country: string; state: string; city: string;
  roomNumber: string; photoUrl: string;
};
const EMPTY_GUEST_FORM: GuestForm = {
  firstName: "", lastName: "", email: "", phone: "", mobile: "", dob: "", gender: "",
  nationality: "", taxId: "", street: "", apt: "", country: "Vietnam", state: "",
  city: "", roomNumber: "", photoUrl: "",
};

export default function ReservationDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { showToast } = useToast();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const RES_ID = typeof params.id === "string" ? params.id : "";
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [todayStr, setTodayStr] = useState("");
  // Ngay lam viec dang mo (NIGHTAUDIT1) — null = khach san chua chay
  // kiem dem lan nao; ngay dich vu < ngay nay la ngay da chot (khoa).
  const [businessDate, setBusinessDate] = useState<string | null>(null);
  // FIN1 — phuong thuc thanh toan (bang payment_methods) + tien te + danh so hoa don.
  const [payMethods, setPayMethods] = useState<PaymentMethod[]>([]);
  const [currency, setCurrency] = useState("VND");
  const [checkInTime, setCheckInTime] = useState("14:00"); // CASE14FIX-20261213
  const [latePolicy, setLatePolicy] = useState<LateCheckoutPolicy>(DEFAULT_LATE_CHECKOUT_POLICY); // CASE23FIX-20261213
  const [invoicePrefix, setInvoicePrefix] = useState("HD-");
  const [invoiceStart, setInvoiceStart] = useState(1);
  // FIN3: hau to so hoa don + co cho xuat dong cho ghi khong.
  const [invoiceSuffix, setInvoiceSuffix] = useState("");
  const [allowPending, setAllowPending] = useState(true);
  const [acceptCards, setAcceptCards] = useState(true);
  const fmtM = (n: number) => formatMoney(n, currency);
  const [roomBlocks, setRoomBlocks] = useState<RoomBlock[]>([]);
  const [holds, setHolds] = useState<RoomHold[]>([]);
  const [invBlocks, setInvBlocks] = useState<InventoryBlock[]>([]);
  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  const [baseRatePeriods, setBaseRatePeriods] = useState<BaseRatePeriod[]>([]);
  const [restrictions, setRestrictions] = useState<StayRestrictions>({});
  const [catalog, setCatalog] = useState<{ roomTypes: RoomType[]; ratePlans: RatePlan[]; rooms: Room[] }>({
    roomTypes: [],
    ratePlans: [],
    rooms: [],
  });
  const [folioItems, setFolioItems] = useState<FolioItem[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  // Mo rong / thu gon hop Yeu cau dac biet (kieu Cloudbeds: SHOW MORE / SHOW LESS).
  const [reqExpanded, setReqExpanded] = useState(false);
  const [reqEditing, setReqEditing] = useState(false);
  const [reqDraft, setReqDraft] = useState("");
  const [reqSaving, setReqSaving] = useState(false);
  const [lateTimeDraft, setLateTimeDraft] = useState("16:00"); // CASE23FIX-20261213
  const [lateFeeDraft, setLateFeeDraft] = useState("");
  const [lateBusy, setLateBusy] = useState(false);
  const [activityLogs, setActivityLogs] = useState<AuditLog[]>([]);
  const [tab, setTab] = useState<TabKey>("stay");

  // Folio kieu Cloudbeds (FOLIO1): sidebar folio + drawer thu/hoan/dieu chinh/doanh thu.
  const [folios, setFolios] = useState<Folio[]>([]);
  const [folioId, setFolioId] = useState<string>("default");
  const [arEntries, setArEntries] = useState<{ id: string; amount: number; createdAt: string; status: string; debtorType?: string; folioId?: string; folioName?: string }[]>([]); // CASE40FIX3-20261215
  const [menuOpen, setMenuOpen] = useState<"" | "pay" | "charge">("");
  const [drawer, setDrawer] = useState<"" | "pay" | "refund" | "adjust" | "revenue" | "service" | "invoice">(""); // CASE31FIX2-20261214
  const [drawerBusy, setDrawerBusy] = useState(false);
  // FOLIOFIX B6: khoa dong bo chong bam luu 2 lan — state drawerBusy chi
  // doi sau render nen lan bam thu 2 trong cung 1 nhip van thay false.
  const busyRef = useRef(false);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invSel, setInvSel] = useState<string[]>([]);
  const [invFolioId, setInvFolioId] = useState<string>("default"); // CASE36FIX-20261215
  // FIN2 — bang thue (de tinh lai thue) + ten nguon dat phong + co tinh lai.
  const [taxes, setTaxes] = useState<TaxFee[]>(DEFAULT_TAXES);
  const [sourceAssigns, setSourceAssigns] = useState<SourceTaxAssignment[]>([]);
  const [taxTablesLoaded, setTaxTablesLoaded] = useState(false);
  const [sourceNames, setSourceNames] = useState<Map<string, string>>(new Map());
  const [taxBusy, setTaxBusy] = useState(false);
  const role = useCurrentRole();
  const [rowMenu, setRowMenu] = useState<{ row: FolioRow; x: number; y: number } | null>(null);
  const [rowMenuDate, setRowMenuDate] = useState(false);
  const [editDateVal, setEditDateVal] = useState("");
  const [dAmount, setDAmount] = useState<number>(0);
  const [dMethod, setDMethod] = useState("cash");
  // FOLIOFIX2 B4: nguon tien khi ghi thu tren don kenh — "channel" = tien
  // kenh tra (mac dinh, hanh vi cu), "counter" = khach tra them tai quay.
  const [dPaySource, setDPaySource] = useState<"channel" | "counter">("channel");
  const [dNote, setDNote] = useState("");
  const [dDate, setDDate] = useState("");
  const [dChargeType, setDChargeType] = useState("room");
  const [dRevType, setDRevType] = useState("manual");
  const [dServiceCategory, setDServiceCategory] = useState("room"); // CASE31FIX2-20261214
  const [dService, setDService] = useState("extra_bed|Giường phụ");
  const [dServiceGuest, setDServiceGuest] = useState("booker");
  const [dDamageConfirmed, setDDamageConfirmed] = useState(false); // CASE33FIX-20261215
  const [dServiceStart, setDServiceStart] = useState("");
  const [dServiceEnd, setDServiceEnd] = useState("");
  const [dServiceQty, setDServiceQty] = useState(1);
  const [dServiceVat, setDServiceVat] = useState(0);
  const [newFolioName, setNewFolioName] = useState("");
  const [renameId, setRenameId] = useState("");
  const [renameName, setRenameName] = useState("");
  const [moveSel, setMoveSel] = useState<string[]>([]);
  const [moveTo, setMoveTo] = useState("");
  const [fOpen, setFOpen] = useState(true);
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [fText, setFText] = useState("");
  const [fTx, setFTx] = useState<"all" | "posted" | "pending">("all");
  const [fAudit, setFAudit] = useState(true);
  const [fGroup, setFGroup] = useState<"none" | "date" | "type">("none");
  const [fApplied, setFApplied] = useState({ from: "", to: "", text: "", tx: "all" as "all" | "posted" | "pending", audit: true, group: "none" as "none" | "date" | "type" });
  // Ghi chu.
  const [noteBody, setNoteBody] = useState("");
  // Sua don + gia han.
  const [editing, setEditing] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [emailCompose, setEmailCompose] = useState<EmailComposeMode | null>(null); // EMAIL3-20261216
  const [emailRefresh, setEmailRefresh] = useState(0);
  const [emailInvoice, setEmailInvoice] = useState<{ id: string; number: string } | null>(null);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
// Hop xac nhan dung chung (thay cho confirm() cua trinh duyet).
  const [pendingChannex, setPendingChannex] = useState<{ revisionId: string; payload: Record<string, any> } | null>(null);
  const [channexReviewBusy, setChannexReviewBusy] = useState(false);
  const [earlyReq, setEarlyReq] = useState<{ reservation: Reservation; info: EarlyCheckoutInfo; extrasDue: number; extrasDueKeep: number; folioItems?: FolioItem[]; onChoose: (c: EarlyCheckoutChoice) => void } | null>(null);
  const [walkOut, setWalkOut] = useState<{ amount: number; reason: string; leftAt: string; shiftName: string; responsibleStaff: string; handoverTo: string; evidenceNote: string; collectionOwner: string; collectionDeadline: string; acknowledged: boolean; busy: boolean; staffOptions: string[] } | null>(null); // CASE40FIX3-20261215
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
  const [guestNotes, setGuestNotes] = useState<GuestNote[]>([]);
  const [guestNotesLoaded, setGuestNotesLoaded] = useState(false);
  const [guestDraft, setGuestDraft] = useState("");
  const [guestSending, setGuestSending] = useState(false);
  const [showArchivedNotes, setShowArchivedNotes] = useState(false);
  // GUEST2 — khach di cung + form sua khach trong tab (ban nhap giu theo
  // tung khach: doi khach khac roi quay lai van con, CANCEL moi xoa).
  const [additionalGuests, setAdditionalGuests] = useState<AdditionalGuest[]>([]);
  const [guestsLoaded, setGuestsLoaded] = useState(false);
  const [guestSel, setGuestSel] = useState("booker");
  const [guestDrafts, setGuestDrafts] = useState<Record<string, GuestForm>>({});
  const [guestSub, setGuestSub] = useState<"info" | "notes">("info");
  const [guestSaving, setGuestSaving] = useState(false);
  const [guestError, setGuestError] = useState("");
  const [guestNoteDrafts, setGuestNoteDrafts] = useState<Record<string, string>>({});
  const [extending, setExtending] = useState(false);
  const [extCheckOut, setExtCheckOut] = useState("");
  const [extError, setExtError] = useState("");
  const [extBlockers, setExtBlockers] = useState<Reservation[]>([]);
  const [extAltRooms, setExtAltRooms] = useState<string[]>([]); // CASE28FIX-20261214
  const [upgradingId, setUpgradingId] = useState<string | null>(null);
  // Tach ky (SPLIT1): hop tach + lua chon ngay / loai phong / gia.
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitDate, setSplitDate] = useState("");
  const [splitTypeId, setSplitTypeId] = useState("");
  const [splitPlanId, setSplitPlanId] = useState(""); // CASE35FIX4-20261215
  const [splitMode, setSplitMode] = useState<SplitMode>("charge");
  const [splitBusy, setSplitBusy] = useState(false);

  const detail = reservations.find((r) => r.id === RES_ID) ?? null;
  // Ngay dich vu thuoc ngay lam viec da chot kiem dem thi khoa (NIGHTAUDIT1).
  const isDateClosed = (d: string) => businessDate !== null && d < businessDate;
  const roomTypeName = (id: string) => catalog.roomTypes.find((t) => t.id === id)?.name ?? id;
  const detailNights = detail ? nightsOf(detail) : 0;
  const detailExtras = detail ? folioItems.filter((f) => f.reservationId === detail.id) : [];
  // GUEST2 — gioi han khach di cung theo so khach cua don (nguoi dat tinh la 1).
  const guestCapacity = detail ? (detail.adults ?? detail.guests) + (detail.children ?? 0) : 0;
  const guestTotal = 1 + additionalGuests.length;
  const guestOverLimit = guestTotal > guestCapacity;
  const canAddGuest = guestsLoaded && guestTotal < guestCapacity;
  const selectedGuest = guestSel !== "booker" && guestSel !== "new" ? additionalGuests.find((g) => g.id === guestSel) ?? null : null;
  // Chi cong dich vu (dong thu tien co method thi khong cong — tien thu tru o paidAmount).
  const extrasTotal = folioExtrasTotal(detailExtras);
  const roomRevTotal = folioRoomRevenueTotal(detailExtras);
  const servicesTotal = folioExtrasTotal(detailExtras) - roomRevTotal;
  // FOLIOFIX C4: dieu chinh loai "Tiền phòng" tru vao tien phong, khong
  // nam trong "Dịch vụ & điều chỉnh". Nhan dang bang nhan he thong
  // ("Điều chỉnh giảm — Tiền phòng") vi dong adjustment khong luu rieng loai.
  const roomAdjustTotal = liveFolioItems(detailExtras).filter((f) => f.kind === "adjustment" && f.label.startsWith("Điều chỉnh giảm — Tiền phòng")).reduce((a, f) => a + f.amount, 0);
  const transferredAmount = detail?.transferredAmount ?? 0;
  // FOLIOFIX2 B3: phan no AR da xoa (khong doi nua) — de hien rieng o tong ket.
  const writtenOffAmount = detail?.writtenOffAmount ?? 0;
  // Don nhom (loai A): cac don cung group_id — tong gop ca nhom (xep theo ma don: chinh truoc, -2, -3 sau).
  const groupOrder = (id: string) => { const m = id.match(/-(\d+)$/); return m ? Number(m[1]) : 0; };
  const groupMembers = (detail?.groupId ? reservations.filter((r) => r.groupId === detail.groupId) : []).sort((a, b) => groupOrder(a.id) - groupOrder(b.id));
  const isGroup = groupMembers.length > 1;
  // CASE6FIX-20261213: thanh vien huy/no-show chi tinh phi ghi tay +
  // dong da ghi so vao tong nhom; tien phong cho ghi bi go.
  const groupTotal = groupMembers.reduce((sum, m) => {
    const exItems = folioItems.filter((f) => f.reservationId === m.id);
    return sum + (isCancelledOrNoShow(m) ? terminalFolioTotals(m, exItems).totalDue : m.totalAmount + folioExtrasTotal(exItems) + folioServiceVatTotal(exItems));
  }, 0);
  const groupBalance = groupMembers.reduce((sum, m) => {
    const exItems = folioItems.filter((f) => f.reservationId === m.id);
    if (isCancelledOrNoShow(m)) return sum + terminalFolioTotals(m, exItems).balance;
    const ex = folioExtrasTotal(exItems);
    return sum + (m.totalAmount + ex + folioServiceVatTotal(exItems) - m.paidAmount - (m.transferredAmount ?? 0));
  }, 0);
  // Chi cho doi sang trang thai hop le tu trang thai hien tai — don da tra
  // phong / da huy / khong den thi khong doi duoc nua.
  const NEXT_STATUSES: Record<ReservationStatus, ReservationStatus[]> = {
    pending: ["confirmed", "cancelled", "no_show"],
    confirmed: ["in_house", "cancelled", "no_show"],
    in_house: ["checked_out"],
    checked_out: [],
    cancelled: [],
    no_show: [],
  };
  const statusOptions = (s: ReservationStatus): ReservationStatus[] => NEXT_STATUSES[s] ?? [];
  // Tach ky (SPLIT1): cac doan cua ky o nay + so no ca ky (tra phong
  // doan cuoi phai thu du ca ky, khong chi doan dang mo).
  const splitSegments = detail ? splitSegmentsOf(detail, reservations) : [];
  const activeSplitSegments = detail ? activeSegmentsOf(detail, reservations) : [];
  const isSplitStay = activeSplitSegments.length > 1;
  const nextSeg = detail ? nextSegment(detail, reservations) : undefined;
  const splitCombinedBalance = isSplitStay ? combinedBalanceDue(activeSplitSegments, folioItems) : 0;
  // CASE6FIX2-20261213: bang phong/doan cua don huy/no-show hien tong
  // HIEN TAI khop Folio (phi ghi tay + dong da ghi so, tien phong cho
  // ghi da go); tong phong truoc huy chi ghi chu nho ben duoi.
  const segmentCurrentTotal = (r: Reservation) =>
    isCancelledOrNoShow(r) ? terminalFolioTotals(r, folioItems.filter((f) => f.reservationId === r.id)).totalDue : r.totalAmount;
  const segmentOriginalNote = (r: Reservation) =>
    isCancelledOrNoShow(r) && r.totalAmount !== segmentCurrentTotal(r)
      ? <span className="block text-xs font-normal text-muted">trước {r.status === "cancelled" ? "huỷ" : "không đến"} {fmtM(r.totalAmount)}</span>
      : null;
  // CASE24FIX2-20261214: cot Accommodation chi la tien phong cac dem
  // trong ky o; tien dem chua o giu lai nam o Folio, ghi ro ngay duoi.
  const segmentKeepMoneyNote = (r: Reservation) => {
    const items = folioItems.filter((f) => f.reservationId === r.id);
    const retained = liveFolioItems(items)
      .filter((f) => isRetainedEarlyCheckoutItem(f, r.id))
      .reduce((a, f) => a + f.amount, 0);
    if (retained <= 0) return null;
    const folioTotal = isCancelledOrNoShow(r)
      ? terminalFolioTotals(r, items).totalDue
      : r.totalAmount + folioExtrasTotal(items) + folioServiceVatTotal(items)
        + roomExclusiveAmountWithItems(r, items);
    return <span className="block text-xs font-normal text-muted">+ giữ tiền đêm chưa ở {fmtM(retained)} · Tổng Folio {fmtM(folioTotal)}</span>;
  };
  const splitSegNo = detail ? activeSplitSegments.findIndex((s) => s.id === detail.id) + 1 : 0;
  // Ngay chuyen phong da toi chua (doan sau bat dau hom nay / da qua).
  const moveDue = !!detail && detail.status === "in_house" && !!nextSeg && nextSeg.checkIn <= (businessDate ?? (todayStr || localToday()));
  // Con doan sau thi menu trang thai khong co Tra phong (chuyen phong thay).
  const prevSeg = detail ? prevSegment(detail, reservations) : undefined;
  const headerStatusOptions = detail
    ? statusOptions(detail.status).filter(
        (st) => !(st === "in_house" && prevSeg && prevSeg.status !== "checked_out"), // REG40FIX-20261216
      )
    : [];
  // Hinh thuc thu tien theo ben thu ho (kieu Cloudbeds: tien kenh tra ghi rieng, khong tra trung).
  const isChannelPay = detail?.paymentCollector === "channel_collect";
  // FOLIOFIX2 B4: dong thu nay co phai tien kenh khong (chi khi ghi theo
  // nguon "channel" tren don kenh). Tien khach tra tai quay ghi nhan
  // "Thanh toán" de khong tron vao tien kenh.
  const payIsChannel = !!isChannelPay && dPaySource !== "counter";
  // FOLIOFIX3 B4: tien khach tra that tai quay tinh truc tiep tu dong
  // folio (thu tai quay tru hoan) — khong suy ra tu paidAmount vi tien
  // kenh dong bo tu Channex co the vao paidAmount ma khong co dong folio.
  const counterPaidAmount = detail ? counterPaidFromItems(detailExtras) : 0;
  // FIN1 — phuong thuc doc tu bang payment_methods (chi method dang bat
  // cho PMS); don kenh thu ho chi ghi bang the / chuyen khoan; tat
  // "Accept credit cards" o Finance thi an het hang the.
  const visiblePayMethods = payMethods.filter((m) => m.code !== "direct_bill" && m.name.trim().toLowerCase() !== "công nợ" && m.active && m.displayPms && (acceptCards || m.kind !== "card_brand") && (!isChannelPay || isChannelPayMethod(m))); // CASE40FIX2-20261215
  const methodName = (code?: string | null) => paymentMethodName(payMethods, code);
  useEffect(() => {
    if (!detail) return;
    const ids = [...new Set([detail.id, detail.groupId].filter(Boolean) as string[])];
    supabase.from("channex_revisions").select("revision_id, payload, processed_at")
      .eq("hotel_id", HOTEL_ID).eq("review_status", "pending").in("reservation_id", ids)
      .order("processed_at", { ascending: false }).limit(1)
      .then(({ data, error }) => {
        if (error || !data?.[0]?.payload) { setPendingChannex(null); return; }
        setPendingChannex({ revisionId: data[0].revision_id, payload: data[0].payload as Record<string, any> });
      });
  }, [detail?.id, detail?.groupId, HOTEL_ID]);

  async function reviewChannex(apply: boolean) {
    if (!detail || !pendingChannex || channexReviewBusy) return;
    setChannexReviewBusy(true);
    try {
      const payload = pendingChannex.payload;
      if (apply) {
        for (const item of (payload.patches ?? []) as any[]) {
          if (item.isNew) {
            const { error } = await supabase.from("reservations").insert({
              id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, ...item.patch,
              paid_amount: 0, status: item.patch.status ?? "confirmed", booked_at: new Date().toISOString(), channex_booking_id: null,
            });
            if (error) throw new Error(error.message);
          } else {
            const { error } = await supabase.from("reservations").update(item.patch).eq("id", item.reservationId);
            if (error) throw new Error(error.message);
          }
        }
        for (const mid of (payload.cancelExcessIds ?? []) as string[]) {
          const { error } = await supabase.from("reservations").update({ status: "cancelled" }).eq("id", mid);
          if (error) throw new Error(error.message);
        }
        const oldDates = (groupMembers.length ? groupMembers : [detail]).flatMap((m) => stayDates(m.checkIn, m.checkOut));
        queueChannexDates([...oldDates, ...stayDates(String(payload.checkIn), String(payload.checkOut))], HOTEL_ID);
      }
      const { error } = await supabase.from("channex_revisions")
        .update({ review_status: apply ? "applied" : "kept", reviewed_at: new Date().toISOString() })
        .eq("revision_id", pendingChannex.revisionId);
      if (error) throw new Error(error.message);
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_updated", entityType: "reservation", entityId: detail.id,
        summary: `${apply ? "Áp dụng" : "Giữ nguyên, không áp dụng"} sửa đổi kênh cho đơn ${detail.id}: ${String(payload.summary ?? "")}`,
        details: { reservationId: detail.id, revisionId: pendingChannex.revisionId, reviewStatus: apply ? "applied" : "kept", payload },
      });
      showToast(apply ? "Đã áp dụng sửa đổi kênh." : "Đã giữ nguyên đơn trong PMS.", "success");
      setPendingChannex(null);
      window.setTimeout(() => window.location.reload(), 2000);
    } catch (e) {
      showToast("Xử lí sửa đổi kênh không thành công: " + (e instanceof Error ? e.message : String(e)), "error");
    } finally { setChannexReviewBusy(false); }
  }

  const detailPlan = detail ? catalog.ratePlans.find((p) => p.id === detail.ratePlanId) : undefined;
  const detailBreakdown =
    detail && detailPlan
      ? applyNightlyRates(priceBreakdown(detailPlan, catalog.ratePlans, detail.checkIn, detail.checkOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods), detail.nightlyRates)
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
  // CASE37FIX-20261215: gia tung dem phan bo tu tong da chot de tong cac
  // folio luon khop tong don sau khi chuyen dem phong.
  const roomNights = detail ? allocateRoomCharges(detail.totalAmount, rawRoomNights) : rawRoomNights;
  const pendingNights = roomNights.filter((n) => n.date >= (todayStr || localToday()));
  const postedNights = roomNights.filter((n) => n.date < (todayStr || localToday()));
  const pendingTotal = pendingNights.reduce((a, n) => a + (n.price ?? 0), 0);
  // FIN2 — tong phai tra dung ham chung (tien phong + dich vu + VAT10 dich
  // vu + thue cong them tren phong; VAT8 chi tach dong, khong cong them).
  const terminalTotals = detail ? terminalFolioTotals(detail, detailExtras) : null;
  const isTerminal = !!terminalTotals?.isTerminal;
  const taxLines = detail ? computeTaxLines({ booking: detail, items: isTerminal ? terminalChargeItems(detailExtras) : detailExtras, nightlyPrices: isTerminal ? roomNights.filter((n) => detailExtras.some((f) => f.kind === "room" && !f.voided && f.postedAt && f.date === n.date)) : roomNights }) : null;
  const totalDue = detail ? (isTerminal ? (terminalTotals?.totalDue ?? 0) : detail.totalAmount + extrasTotal + (taxLines?.vatService ?? 0) + (taxLines?.roomExclusive ?? 0)) : 0;
  const balance = detail ? (isTerminal ? (terminalTotals?.balance ?? 0) : totalDue - detail.paidAmount - transferredAmount) : 0;
  const payBreakdown = detail ? paymentBreakdown(detail, totalDue, detailExtras, transferredAmount, detail.transferredChannelAmount ?? 0) : null; // CASE38FIX-20261215
  const roomNightRow = (n: { date: string; price: number | null }) => (
    <div key={n.date} className="flex justify-between gap-3">
      <span className="text-muted">Tiền phòng — đêm {fmtDate(n.date)}{(detail?.roomNumbers.length ?? 0) > 1 ? ` (${detail?.roomNumbers.length} phòng)` : ""}</span>
      <span className="font-medium text-ink">{n.price === null ? "Chưa có giá" : `${fmtM(n.price)}`}</span>
    </div>
  );

  const availData: AvailabilityData = useMemo(
    () => ({ rooms: catalog.rooms, reservations, blocks: roomBlocks, invBlocks, holds, checkInTime }),
    [catalog.rooms, reservations, roomBlocks, invBlocks, holds, checkInTime],
  );

  useEffect(() => {
    setTodayStr(localToday());
  }, []);
  useEffect(() => { // CASE23FIX2-20261213 — phí 0 cũ không được che phí chính sách mới.
    if (!detail) return;
    setLateTimeDraft(detail.lateCheckoutTime || latePolicy.lateTime);
    const savedFee = detail.lateCheckoutFee ?? 0;
    setLateFeeDraft(String(savedFee > 0 ? savedFee : lateCheckoutFee(latePolicy, detail)));
  }, [detail?.id, detail?.lateCheckoutTime, detail?.lateCheckoutFee, latePolicy]);

  // FIN2 — bang thue + ten nguon (de tinh lai thue + hien nguon dat phong).
  useEffect(() => {
    if (!HOTEL_ID) return;
    (async () => {
      const t = await loadTaxTables(HOTEL_ID);
      setTaxes(t.taxes);
      setSourceAssigns(t.sourceAssignments);
      setTaxTablesLoaded(t.loaded);
      try {
        const { data } = await pagedRows((from, to) => supabase.from("reservation_sources").select("id, name").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to));
        const map = new Map<string, string>();
        for (const row of (data ?? []) as Record<string, unknown>[]) map.set(String(row.id), String(row.name ?? ""));
        setSourceNames(map);
      } catch { /* bo qua — don cu hien "—" */ }
    })();
  }, [HOTEL_ID]);

  // ---------- load: don nay + toan bo du lieu can cho bo kiem tra ----------
  useEffect(() => {
    if (!HOTEL_ID || !RES_ID) return;
    (async () => {
      void releaseExpiredHolds(HOTEL_ID, ACCOUNT_ID);
      // SPLITFIX1 (S5): moi loader khong gioi han deu phan trang + thu tu on dinh.
      const [res, rr, folio, typesRes, roomsRes, plansRes, blocksRes, invRes, notesRes, logsRes, baseRes, arRes, gpRes, holdsRes, foliosRes, invoicesRes, hotelBdRes, pmRes, finRes, guestsRes] = await Promise.all([
        pagedRows((from, to) => supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("booked_at", { ascending: false }).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("reservation_rooms").select("reservation_id, room_number, locked").order("reservation_id", { ascending: true }).order("room_number", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("folio_items").select("*").eq("hotel_id", HOTEL_ID).order("date", { ascending: true }).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("room_types").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID).order("number", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("reservation_notes").select("id, author, body, created_at").eq("reservation_id", RES_ID).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
        supabase.from("audit_logs").select("id, actor_name, action, summary, created_at, details").eq("hotel_id", HOTEL_ID).eq("entity_type", "reservation").eq("entity_id", RES_ID).order("created_at", { ascending: false }).limit(100),
        pagedRows((from, to) => supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        // Bang moi (SQL 28) — chua chay SQL thi coi nhu chua chuyen gi (khong chan load trang).
        pagedRows((from, to) => supabase.from("ar_entries").select("id, reservation_id, amount, paid_amount, status, created_at, debtor_type, folio_id, folio_name").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("guest_profiles").select("key, tags").eq("hotel_id", HOTEL_ID).order("key", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("folios").select("id, reservation_id, name, created_at").eq("reservation_id", RES_ID).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
        pagedRows((from, to) => supabase.from("invoices").select("*").eq("reservation_id", RES_ID).order("created_at", { ascending: false }).order("id", { ascending: true }).range(from, to)),
        // Ngay lam viec (NIGHTAUDIT1) — chua chay SQL thi loi, bo qua (giu luat cu).
        supabase.from("hotels").select("business_date, currency, check_in_time, check_out_time, profile").eq("id", HOTEL_ID).single(),
        // Phuong thuc thanh toan + cai dat finance (FIN1) — chua chay SQL thi loi, bo qua (dung bo mac dinh).
        pagedRows((from, to) => supabase.from("payment_methods").select("code, name, kind, active, display_pms, display_booking, is_default, sort_order").eq("hotel_id", HOTEL_ID).order("sort_order", { ascending: true }).order("code", { ascending: true }).range(from, to)),
        supabase.from("finance_settings").select("invoice_prefix, invoice_start, accept_credit_cards, invoice_settings").eq("hotel_id", HOTEL_ID).maybeSingle(),
        // GUEST2 — khach di cung: chua chay SQL thi bang chua co, coi nhu chua co khach di cung.
        pagedRows((from, to) => supabase.from("reservation_guests").select("*").eq("reservation_id", RES_ID).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      ]);
      const err = res.error ?? rr.error ?? folio.error ?? typesRes.error ?? roomsRes.error ?? plansRes.error ?? blocksRes.error ?? invRes.error ?? notesRes.error ?? logsRes.error;
      if (err) {
        setLoadError(err.message);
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
      // FOLIOFIX2 B3: khoan AR da huy = XOA NO — tien da chuyen khoi folio
      // thi giu nguyen la da chuyen (folio van 0), khong quay lai folio.
      const arMap = new Map<string, number>();
      const arChannelMap = new Map<string, number>();
      const arVoidMap = new Map<string, number>();
      for (const row of arRes.data ?? []) {
        arMap.set(row.reservation_id, (arMap.get(row.reservation_id) ?? 0) + Number(row.amount));
        if (row.debtor_type === "channel") arChannelMap.set(row.reservation_id, (arChannelMap.get(row.reservation_id) ?? 0) + Number(row.amount));
        if (row.status === "void") arVoidMap.set(row.reservation_id, (arVoidMap.get(row.reservation_id) ?? 0) + Math.max(0, Number(row.amount) - Number(row.paid_amount ?? 0)));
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
          guestFirstName: r.guest_first_name ?? undefined,
          guestLastName: r.guest_last_name ?? undefined,
          guestMobile: r.guest_mobile ?? undefined,
          guestNationality: r.guest_nationality ?? undefined,
          guestStreet: r.guest_street ?? undefined,
          guestApt: r.guest_apt ?? undefined,
          guestState: r.guest_state ?? undefined,
          guestCity: r.guest_city ?? undefined,
          guestPhotoUrl: r.guest_photo_url ?? undefined,
          channelCode: r.channel_code,
          channexBookingId: r.channex_booking_id ?? undefined,
          sourceId: r.source_id ?? undefined,
          taxSnapshot: (r.tax_snapshot as TaxSnapshot | null) ?? undefined,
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
          groupId: r.group_id ?? undefined,
          isLongStay: r.is_long_stay ?? undefined, lateCheckoutStatus: r.late_checkout_status ?? undefined, lateCheckoutTime: r.late_checkout_time ?? undefined, lateCheckoutFee: r.late_checkout_fee != null ? Number(r.late_checkout_fee) : undefined, lateCheckoutFolioItemId: r.late_checkout_folio_item_id ?? undefined, // CASE23FIX-20261213
          splitStayId: r.split_stay_id ?? undefined,
          splitIndex: r.split_index ?? undefined,
          paidAmount: r.paid_amount,
          transferredAmount: arMap.get(r.id) ?? 0, transferredChannelAmount: arChannelMap.get(r.id) ?? 0,
          writtenOffAmount: arVoidMap.get(r.id) ?? 0,
          tags: tagsMap.get(guestKey(r.guest_name, r.guest_phone ?? "")) ?? [],
          status: r.status,
          createdAt: localDateOf(String(r.booked_at)),
          note: r.note ?? undefined,
        }))
      );
      // GUEST2 — khach di cung cua don nay (chi don nay, khong dung don nhom khac).
      if (!guestsRes.error) {
        setAdditionalGuests(
          (guestsRes.data ?? []).map((g) => ({
            id: g.id, reservationId: g.reservation_id,
            firstName: g.first_name ?? "", lastName: g.last_name ?? "",
            email: g.email ?? undefined, phone: g.phone ?? undefined, mobile: g.mobile ?? undefined,
            dob: g.dob ?? undefined, gender: g.gender ?? undefined, nationality: g.nationality ?? undefined,
            taxId: g.tax_id ?? undefined, street: g.street ?? undefined, apt: g.apt ?? undefined,
            country: g.country ?? undefined, state: g.state ?? undefined, city: g.city ?? undefined,
            roomNumber: g.room_number ?? undefined, photoUrl: g.photo_url ?? undefined,
            isBooker: g.is_booker ?? false,
            notes: Array.isArray(g.notes) ? (g.notes as AdditionalGuest["notes"]) : [],
            createdAt: g.created_at ?? undefined,
          }))
        );
      }
      setGuestsLoaded(true);
      setFolioItems(
        (folio.data ?? []).map((f) => ({ id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label, amount: f.amount, method: f.method ?? undefined, voided: f.voided ?? undefined, note: f.note ?? undefined, quantity: f.quantity ?? undefined, kind: f.kind ?? undefined, folioId: f.folio_id ?? undefined, invoiceId: f.invoice_id ?? undefined, createdAt: f.created_at ?? undefined, postedAt: f.posted_at ?? undefined, taxAmount: f.tax_amount ?? undefined, taxCode: f.tax_code ?? undefined, pendingMoves: Number(f.pending_moves ?? 0), transferId: f.transfer_id ?? undefined }))
      );
      // Ngay lam viec (NIGHTAUDIT1) — loi (chua chay SQL) thi giu null = luat cu.
      if (!hotelBdRes.error && hotelBdRes.data) setBusinessDate((hotelBdRes.data.business_date as string | null) ?? null);
      if (!hotelBdRes.error && hotelBdRes.data?.currency) setCurrency(hotelBdRes.data.currency as string);
      if (!hotelBdRes.error && hotelBdRes.data?.check_in_time) setCheckInTime(String(hotelBdRes.data.check_in_time).slice(0, 5));
      if (hotelBdRes.data) setLatePolicy(lateCheckoutPolicyFromHotel(hotelBdRes.data)); // CASE23FIX-20261213
      // FIN1 — chua chay SQL thi dung bo mac dinh de ngan ghi tien van mo duoc.
      const pmRows: PaymentMethod[] = (pmRes.data ?? []).map((r) => ({
        code: r.code as string, name: r.name as string, kind: r.kind as PaymentMethod["kind"],
        active: !!r.active, displayPms: !!r.display_pms, displayBooking: !!r.display_booking,
        isDefault: !!r.is_default, sortOrder: Number(r.sort_order ?? 0),
      }));
      setPayMethods(pmRows.length > 0 ? pmRows : DEFAULT_PAYMENT_METHODS);
      if (!finRes.error && finRes.data) {
        setInvoicePrefix(finRes.data.invoice_prefix ?? "HD-");
        setInvoiceStart(Number(finRes.data.invoice_start ?? 1));
        setAcceptCards(finRes.data.accept_credit_cards ?? true);
        // FIN3: hau to + cho xuat dong cho ghi — chua chay SQL thi giu mac dinh.
        const invSet = mergeInvoiceSettings((finRes.data as Record<string, unknown>).invoice_settings);
        setInvoiceSuffix(invSet.suffix);
        setAllowPending(invSet.allowPending);
      }
      // Folio tach: chua chay SQL FOLIO1 thi coi nhu chi co Folio 1 mac dinh (khong chan load trang).
      const loadedFolios: Folio[] = (foliosRes.data ?? []).map((fo) => ({ id: fo.id, reservationId: fo.reservation_id, name: fo.name, createdAt: fo.created_at ?? undefined }));
      setFolios(loadedFolios);
      if (loadedFolios.length > 0) setFolioId(loadedFolios[0].id);
      setArEntries(
        (arRes.data ?? []).filter((row) => row.reservation_id === RES_ID).map((row) => ({ id: row.id, amount: Number(row.amount), createdAt: row.created_at ?? "", status: row.status, debtorType: row.debtor_type ?? undefined, folioId: row.folio_id ?? undefined, folioName: row.folio_name ?? undefined }))
      );
      setInvoices(
        (invoicesRes.data ?? []).map((row) => ({ id: row.id, reservationId: row.reservation_id, number: row.number, kind: (row.kind ?? "invoice") as Invoice["kind"], status: (row.status ?? "open") as Invoice["status"], totalAmount: Number(row.total_amount ?? 0), paidAmount: Number(row.paid_amount ?? 0), lines: (row.lines ?? []) as InvoiceLine[], voidedInvoiceId: row.voided_invoice_id ?? undefined, createdAt: row.created_at ?? "", guestName: row.guest_name ?? undefined, guestTaxId: row.guest_tax_id ?? undefined }))
      );
      setNotes(
        (notesRes.data ?? []).map((n) => ({ id: n.id, author: n.author, body: n.body, createdAt: n.created_at }))
      );
      setActivityLogs(
        (logsRes.data ?? []).map((l) => ({ id: l.id, actorName: l.actor_name ?? "—", action: l.action, summary: l.summary, createdAt: l.created_at, details: (l.details ?? {}) as Record<string, unknown> }))
      );
      setRoomBlocks(
        (blocksRes.data ?? []).map((b) => ({ id: b.id, roomNumber: b.room_number, from: b.from_date, to: b.to_date, kind: b.kind, reason: b.reason ?? "" }))
      );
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
      setInvBlocks(
        (invRes.data ?? []).map((b) => ({
          id: b.id,
          scope: b.scope,
          channelCode: b.channel_code ?? undefined,
          roomTypeId: b.room_type_id,
          from: b.from_date,
          to: b.to_date,
          reason: b.reason ?? undefined,
        }))
      );
      const dbPlans: RatePlan[] = (plansRes.data ?? []).map((row) => ({
        id: row.id,
        channelCode: row.channel_code,
        roomTypeId: row.room_type_id,
        name: row.name,
        cancellationPolicy: row.cancellation_policy as RatePlan["cancellationPolicy"],
        prices: {},
        publicName: row.public_name ?? undefined,
        mealPlan: row.meal_plan as RatePlan["mealPlan"],
        baseOccupancy: row.base_occupancy,
        extraAdultFee: Number(row.extra_adult_fee),
        extraChildFee: Number(row.extra_child_fee),
        derivedFromId: row.derived_from_id ?? undefined,
        formulaId: row.formula_id ?? undefined,
      }));
      const planIds = new Set(dbPlans.map((p) => p.id));
      let priceRows: { rate_plan_id: string; date: string; price: number; min_stay: number | null; max_stay: number | null; cta: boolean | null; ctd: boolean | null }[] = [];
      if (planIds.size > 0) {
        const priceRes = await pagedRows((from, to) =>
          supabase
            .from("rate_prices")
            .select("rate_plan_id, date, price, min_stay, max_stay, cta, ctd")
            .in("rate_plan_id", [...planIds])
            .order("rate_plan_id", { ascending: true })
            .order("date", { ascending: true })
            .range(from, to),
        );
        if (priceRes.error) {
          setLoadError(priceRes.error.message);
          setLoading(false);
          return;
        }
        priceRows = priceRes.data as typeof priceRows;
      }
      for (const row of priceRows) {
        const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
        if (plan && !plan.derivedFromId && row.price != null) plan.prices[row.date] = Number(row.price);
      }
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
        if (row.min_stay != null || row.max_stay != null || row.cta || row.ctd) {
          restr[`${row.rate_plan_id}|${row.date}`] = {
            minStay: row.min_stay ?? undefined,
            maxStay: row.max_stay ?? undefined,
            cta: row.cta ?? undefined,
            ctd: row.ctd ?? undefined,
          };
        }
      }
      setRestrictions(restr);
      const dbOverrides: Record<string, number> = {};
      for (const row of priceRows) {
        // Gia NULL = dong chi co han che, khong khoa gia — khong dua vao overrides.
        if (row.price == null) continue;
        const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
        if (plan?.derivedFromId && resolvePlanPrice(plan, row.date, dbPlans, {}, basePeriods) !== Number(row.price)) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- luu thay doi: DB truoc, man hinh sau ----------
  // expected (SPLITFIX1 S4): chi ghi khi dong DB van dung gia tri luc mo
  // trang — tab khac da sua truoc thi 0 dong khop, dung lai bao tai lai.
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
      if (src.guestFirstName !== undefined) db.guest_first_name = src.guestFirstName;
      if (src.guestLastName !== undefined) db.guest_last_name = src.guestLastName;
      if (src.guestMobile !== undefined) db.guest_mobile = src.guestMobile;
      if (src.guestNationality !== undefined) db.guest_nationality = src.guestNationality;
      if (src.guestStreet !== undefined) db.guest_street = src.guestStreet;
      if (src.guestApt !== undefined) db.guest_apt = src.guestApt;
      if (src.guestState !== undefined) db.guest_state = src.guestState;
      if (src.guestCity !== undefined) db.guest_city = src.guestCity;
      if (src.guestPhotoUrl !== undefined) db.guest_photo_url = src.guestPhotoUrl;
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
      showToast(
        missingTransferIdSql(error.message)
          ? TRANSFER_SQL_MSG
          : "Lưu xuống cơ sở dữ liệu không thành công: " + error.message +
              (error.message.includes("split_") ? " — nếu báo thiếu cột split_stay_id thì chạy file SQL SPLIT1/SPLITFIX1 trước." : ""),
        "error",
      );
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

  // ---------- SPLITFIX1: guard theo doan dung chung trong trang ----------
  function segEditBlock(r: Reservation, checkIn: string, checkOut: string): string | null {
    const segs = activeSegmentsOf(r, reservations);
    if (segs.length <= 1) return null;
    const prev = prevSegment(r, reservations);
    const next = nextSegment(r, reservations);
    if (prev && checkIn !== r.checkIn)
      return `Ngày đến của đoạn này nối với đoạn trước (đoạn trước đi ${fmtDate(prev.checkOut)}) — không đổi riêng được, đổi sẽ tạo khoảng trống/chồng đêm. Muốn đổi ngày chuyển phòng: Gộp lại rồi tách lại ở ngày mới.`;
    if (next && checkOut !== r.checkOut)
      return `Ngày đi của đoạn này nối với đoạn sau (đoạn sau đến ${fmtDate(next.checkIn)}) — không đổi riêng được, đổi sẽ tạo khoảng trống/chồng đêm. Muốn đổi ngày chuyển phòng: Gộp lại rồi tách lại ở ngày mới; muốn ở thêm thì gia hạn đoạn cuối.`;
    return null;
  }
  function segExtendBlock(r: Reservation): string | null {
    const next = nextSegment(r, reservations);
    if (!next) return null;
    return `Đoạn này còn đoạn sau (${fmtDate(next.checkIn)} → ${fmtDate(next.checkOut)}) — chỉ gia hạn được đoạn cuối của kỳ tách, gia hạn đoạn này sẽ chồng đêm với đoạn sau.`;
  }
  function segCheckInBlock(r: Reservation): string | null {
    const prev = prevSegment(r, reservations);
    if (!prev || prev.status === "checked_out") return null;
    return `Đây là đoạn sau của kỳ tách — khách chỉ vào đoạn này bằng nút Chuyển phòng ở đoạn trước (${fmtDate(prev.checkIn)} → ${fmtDate(prev.checkOut)}), không nhận phòng riêng (sẽ thành 2 đoạn cùng đang ở).`;
  }
  // Hoa don con hieu luc cua cac doan (S6): doc thang DB, khong tin state.
  async function activeInvoicesFor(ids: string[], fromDate?: string): Promise<{ rows: { id: string; number: string; reservation_id: string }[]; error?: string }> {
    const res = await pagedRows((from, to) =>
      supabase.from("invoices").select("id, number, reservation_id, kind, status, lines")
        .in("reservation_id", ids)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to),
    );
    if (res.error) return { rows: [], error: res.error.message };
    const rows = (res.data as { id: string; number: string; reservation_id: string; kind?: string; status?: string; lines?: { serviceDate?: string }[] }[])
      .filter((i) => (i.kind ?? "invoice") === "invoice" && i.status !== "voided")
      .filter((i) => !fromDate || !i.lines || i.lines.length === 0 || i.lines.some((l) => (l.serviceDate ?? "") >= fromDate));
    return { rows };
  }
  async function invoiceBlockFor(ids: string[], action: string, fromDate?: string): Promise<string | null> {
    const inv = await activeInvoicesFor(ids, fromDate);
    if (inv.error)
      return `Không kiểm tra được hoá đơn đã xuất (${inv.error}) — chưa ${action} để tránh xuất trùng. Kiểm tra lại rồi thử lại.`;
    if (inv.rows.length > 0)
      return `Đã có hoá đơn còn hiệu lực (${inv.rows.map((i) => i.number).join(", ")}) phủ các đêm này — huỷ hoá đơn trước (tab Folio) rồi mới ${action}, không thì cùng 1 đêm xuất hoá đơn 2 lần.`;
    return null;
  }
  // Danh so lai cac doan con lai 1..n (qua moc tam +1000 de khong dung
  // rang buoc duy nhat split_stay_id+split_index neu SQL da tao).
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
  // Folio mac dinh that cua 1 don: co folio tuong minh thi dong moi vao
  // folio dau tien, chua co thi null (Folio 1 mac dinh).
  async function defaultFolioIdFor(reservationId: string): Promise<{ folioId: string | null; error?: string }> {
    if (reservationId === RES_ID) return { folioId: folios[0]?.id ?? null };
    const res = await pagedRows((from, to) =>
      supabase.from("folios").select("id").eq("reservation_id", reservationId)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to),
    );
    if (res.error) return { folioId: null, error: res.error.message };
    return { folioId: (res.data as { id: string }[])[0]?.id ?? null };
  }

  // Nap lai nhat ky hoat dong cua don (goi sau khi doi trang thai).
  async function loadActivityLogs() {
    const { data: logs } = await supabase
      .from("audit_logs")
      .select("id, actor_name, action, summary, created_at, details")
      .eq("hotel_id", HOTEL_ID)
      .eq("entity_type", "reservation")
      .eq("entity_id", RES_ID)
      .order("created_at", { ascending: false })
      .limit(100);
    setActivityLogs((logs ?? []).map((l) => ({ id: l.id, actorName: l.actor_name ?? "—", action: l.action, summary: l.summary, createdAt: l.created_at, details: (l.details ?? {}) as Record<string, unknown> })));
  }

  // ---------- doi trang thai: chay bo kiem tra dung chung truoc ----------
  // ---------- khoa / mo khoa phong (LOCK2) ----------
  // Chi khoa phong da gan: khoa chan keo-tha tren Lich phong.
  async function toggleLock(roomNumber: string) {
    if (!detail) return;
    const locked = (detail.lockedRooms ?? []).includes(roomNumber);
    const { error } = await supabase.from("reservation_rooms").update({ locked: !locked }).eq("reservation_id", detail.id).eq("room_number", roomNumber);
    if (error) { showToast("Đổi khoá phòng không thành công: " + error.message, "error"); return; }
    setReservations((prev) => prev.map((r) => (r.id === detail.id ? { ...r, lockedRooms: locked ? (r.lockedRooms ?? []).filter((n) => n !== roomNumber) : [...(r.lockedRooms ?? []), roomNumber] } : r)));
    showToast(locked ? `Đã mở khoá phòng ${roomNumber}.` : `Đã khoá phòng ${roomNumber}.`, "success");
  }


  // SPLITFIX1 (S2): huy / khong den 1 doan — tien da thu + phi dich vu
  // cua doan chuyen sang doan con hieu luc ke ben bang dong chuyen tien
  // co transfer_id; khong co doan nhan thi chan (hoan tien / gop truoc).
  // Tra ve true neu da xu ly xong (ke ca khi bi chan), false neu khong
  // phai ky tach (de luong huy thuong chay tiep).
  async function cancelSegment(r: Reservation, status: "cancelled" | "no_show", opts?: { skipConfirm?: boolean; receiverId?: string; receiverPaidBase?: number; onSuccess?: () => void }): Promise<boolean> { // REG40FIX-20261216
    const segs = activeSegmentsOf(r, reservations);
    if (segs.length <= 1) return false;
    const idx = segs.findIndex((x) => x.id === r.id);
    const prev = idx > 0 ? segs[idx - 1] : undefined;
    const next = idx >= 0 ? segs[idx + 1] : undefined;
    const label = status === "cancelled" ? "Huỷ" : "Đánh dấu không đến";
    if (prev && next && !opts?.receiverId) {
      setAlertMsg(
        `Đây là đoạn giữa của kỳ tách (${fmtDate(r.checkIn)} → ${fmtDate(r.checkOut)}) — ${label.toLowerCase()} đoạn này sẽ tạo khoảng trống đêm khách không có phòng. Cách làm: gộp đoạn này với đoạn kề trước, hoặc huỷ từ đoạn đầu/cuối của kỳ.`,
      );
      return true;
    }
    const receiver = (opts?.receiverId ? segs.find((x) => x.id === opts.receiverId) : undefined) ?? next ?? prev;
    const amount = Math.max(0, r.paidAmount);
    if (!receiver || receiver.status === "checked_out") {
      setAlertMsg(
        amount > 0
          ? `Đoạn còn lại đã trả phòng nên không nhận được ${fmtM(amount)} tiền đã thu của đoạn này — hoàn tiền cho khách (hoặc gộp lại) trước khi ${label.toLowerCase()} đoạn này, không thì tiền kẹt trên đoạn đã huỷ.`
          : `Đoạn còn lại đã trả phòng — không ${label.toLowerCase()} đoạn này ở đây được.`,
      );
      return true;
    }
    if ((r.transferredAmount ?? 0) > 0) {
      setAlertMsg(
        `Đoạn này còn ${fmtM(r.transferredAmount ?? 0)} đã chuyển sang sổ phải thu — xử lý khoản phải thu đó (thu/huỷ nợ ở Sổ phải thu) hoặc gộp lại trước khi ${label.toLowerCase()} đoạn này.`,
      );
      return true;
    }
    const invBlock = await invoiceBlockFor([r.id], `${label.toLowerCase()} đoạn này`, r.checkIn);
    if (invBlock) { setAlertMsg(invBlock); return true; }
    const items = folioItems.filter((f) => f.reservationId === r.id);
    const chargeLines = items.filter(
      (f) => !f.voided && !f.method && f.kind !== "room",
    );
    if (chargeLines.some((f) => f.invoiceId)) {
      setAlertMsg("Đoạn này có dòng phí đã xuất hoá đơn — huỷ hoá đơn trước rồi mới huỷ đoạn.");
      return true;
    }
    const chargesTotal = folioExtrasTotal(items) + folioServiceVatTotal(items);
    const segNo = idx + 1;
    const recvNo = segs.findIndex((x) => x.id === receiver.id) + 1;
    const okConfirm = opts?.skipConfirm ? true : await askConfirm(
      `${label} đoạn ${segNo} (${fmtDate(r.checkIn)} → ${fmtDate(r.checkOut)}, ${roomTypeName(r.roomTypeId)}) của ${r.guestName}?\n` +
        (amount > 0
          ? `Tiền đã thu ${fmtM(amount)} của đoạn này sẽ chuyển sang đoạn ${recvNo} (${fmtDate(receiver.checkIn)} → ${fmtDate(receiver.checkOut)}) bằng dòng chuyển tiền — khách không mất tiền, đoạn ${recvNo} hiện đủ số đã thu.\n`
          : "Đoạn này chưa thu tiền nào.\n") +
        (chargeLines.length > 0
          ? `Phí dịch vụ/điều chỉnh ${fmtM(chargesTotal)} của đoạn này cũng chuyển sang đoạn ${recvNo} để không mất khoản phải thu.\n`
          : "") +
        `Các đêm còn lại của kỳ vẫn giữ nguyên.` +
        (status === "cancelled" ? channelCancelWarning(r) : channelNoShowWarning(r)),
      label === "Huỷ" ? "Huỷ đoạn này" : "Đánh dấu không đến",
    );
    if (!okConfirm) return true;
    if (busyRef.current) return true;
    busyRef.current = true;
    setSplitBusy(true);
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
      // Giu cho bang cap nhat co dieu kien truoc (chong 2 tab cung huy).
      const { data: claimedRows, error: claimErr } = await supabase
        .from("reservations")
        .update({ status, paid_amount: 0 })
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
      // Dong chuyen tien: giu nguon kenh/quay, moi cap 1 transfer_id.
      if (amount > 0) {
        const source = netPaidBySource(items, amount);
        const channelPart = Math.min(amount, source.channel + source.unattributed);
        const counterPart = amount - channelPart;
        const methods = transferMethods(items);
        const outFolioId = dominantPaymentFolioId(items);
        const date = businessDate ?? (todayStr || localToday());
        const mk = (reservationId: string, lbl: string, amt: number, method: string, folioId: string | null, transferId: string): FolioItem => ({
          id: `fi-splitfix-${Date.now()}-${inserted.length}-${Math.random().toString(36).slice(2, 7)}`,
          reservationId, date, label: lbl, amount: amt, method, kind: "payment",
          quantity: 1, createdAt: new Date().toISOString(), folioId, transferId,
        });
        const pairs: [number, boolean, string][] = [
          [channelPart, true, methods.channelMethod],
          [counterPart, false, methods.counterMethod],
        ];
        for (const [part, isChannel, method] of pairs) {
          if (part <= 0) continue;
          const transferId = newTransferId();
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
            showToast(missingTransferIdSql(error.message) ? TRANSFER_SQL_MSG : `${label} đoạn không thành công (ghi dòng chuyển tiền lỗi, đã hoàn lại): ` + error.message, "error");
            return true;
          }
        }
      }
      if (chargeLines.length > 0) {
        const { error } = await supabase.from("folio_items")
          .update({ reservation_id: receiver.id, folio_id: destFolio.folioId })
          .in("id", chargeLines.map((f) => f.id));
        if (error) {
          await rollback();
          showToast(`${label} đoạn không thành công (chuyển phí lỗi, đã hoàn lại): ` + error.message, "error");
          return true;
        }
        chargesMoved = true;
      }
      const remaining = segs.filter((x) => x.id !== r.id);
      const receiverPatch: Partial<Reservation> = {
        paidAmount: (opts?.receiverPaidBase ?? receiver.paidAmount) + amount,
        ...(remaining.length <= 1 ? { splitStayId: null, splitIndex: null } : {}),
      };
      const okRecv = await patchReservation(receiver.id, receiverPatch, {
        status: receiver.status, paidAmount: opts?.receiverPaidBase ?? receiver.paidAmount, // REG40FIX-20261216
        checkIn: receiver.checkIn, checkOut: receiver.checkOut,
      });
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
      if (renumErr) {
        showToast(`Đã ${label.toLowerCase()} đoạn và chuyển tiền xong, nhưng đánh số lại đoạn lỗi: ${renumErr} — tải lại trang để kiểm tra thứ tự đoạn.`, "error");
      } else {
        showToast(`Đã ${label.toLowerCase()} đoạn ${segNo}${amount > 0 ? ` và chuyển ${fmtM(amount)} sang đoạn ${recvNo}` : ""}.`, "success");
      }
      if (r.id === RES_ID || receiver.id === RES_ID) void loadActivityLogs();
      opts?.onSuccess?.();
      return true;
    } finally {
      busyRef.current = false;
      setSplitBusy(false);
    }
  }

  // REG40FIX-20261216: khach roi han o doan dang o du con doan sau.
  // Doan tuong lai huy, tien da thu + phi chuyen ve doan dang o; neu giu
  // tien phong doan sau thi ghi doanh thu dem chua o tren doan dang o.
  type WholeStayDeparture = { info: EarlyCheckoutInfo | null; choice: EarlyCheckoutChoice; synthetic: Reservation; future: Reservation[] };
  const futureSegmentsOf = (r: Reservation) => {
    const segs = activeSegmentsOf(r, reservations);
    const idx = segs.findIndex((x) => x.id === r.id);
    return idx >= 0 ? segs.slice(idx + 1) : [];
  };
  const syntheticWholeStay = (r: Reservation, future: Reservation[]): Reservation => {
    const segs = [r, ...future];
    const nightlyRates: Record<string, number> = {};
    for (const seg of segs) {
      const dates = stayDates(seg.checkIn, seg.checkOut);
      let assigned = 0;
      dates.forEach((d, i) => {
        const raw = seg.nightlyRates?.[d];
        const amount = typeof raw === "number" ? raw : i === dates.length - 1 ? seg.totalAmount - assigned : Math.round(seg.totalAmount / Math.max(1, dates.length));
        nightlyRates[d] = amount;
        assigned += amount;
      });
    }
    return { ...r, checkOut: future[future.length - 1]?.checkOut ?? r.checkOut, totalAmount: segs.reduce((a, x) => a + x.totalAmount, 0), paidAmount: segs.reduce((a, x) => a + x.paidAmount, 0), nightlyRates };
  };
  async function consolidateFutureSegments(r: Reservation, future: Reservation[], retainFutureRoomMoney: boolean, actualDate: string): Promise<boolean> {
    if (future.length === 0) return true;
    if (future.some((x) => !["pending", "confirmed"].includes(x.status))) {
      setAlertMsg("Đoạn sau không còn ở trạng thái chờ/xác nhận nên chưa xử lý trả phòng toàn kỳ được — tải lại trang kiểm tra các đoạn.");
      return false;
    }
    let retainedIds: string[] = [];
    if (retainFutureRoomMoney) {
      for (const seg of future) {
        const synthetic = syntheticWholeStay(seg, []);
        const dates = stayDates(seg.checkIn, seg.checkOut);
        const retained = await insertRetainedEarlyCheckoutLines(HOTEL_ID, ACCOUNT_ID, r, {
          actualCheckOut: actualDate, retainedTotal: seg.totalAmount,
          retainedNights: dates.map((date) => ({ date, amount: synthetic.nightlyRates?.[date] ?? 0 })),
        });
        if (retained.error) { await rollbackRetainedEarlyCheckoutLines(retainedIds); setAlertMsg("Chưa ghi được tiền phòng đoạn sau nên chưa trả phòng toàn kỳ: " + retained.error); return false; }
        retainedIds = [...retainedIds, ...retained.insertedIds];
        if (retained.items.length > 0) setFolioItems((prev) => [...prev.filter((f) => !retained.items.some((x) => x.id === f.id)), ...retained.items]);
      }
    }
    let receiverPaidBase = r.paidAmount;
    for (const seg of [...future].reverse()) {
      let succeeded = false;
      await cancelSegment(seg, "cancelled", { skipConfirm: true, receiverId: r.id, receiverPaidBase, onSuccess: () => { succeeded = true; } });
      if (!succeeded) { await rollbackRetainedEarlyCheckoutLines(retainedIds); return false; }
      receiverPaidBase += Math.max(0, seg.paidAmount);
    }
    queueChannexDates(future.flatMap((x) => stayDates(x.checkIn, x.checkOut)));
    return true;
  }
  async function startWholeStayCheckout(r: Reservation) {
    const future = futureSegmentsOf(r);
    if (future.length === 0) { await changeStatus(r.id, "checked_out"); return; }
    if (isTrueChannelBooking(r)) { setAlertMsg("Đơn kênh không trả phòng toàn kỳ trong PMS khi còn đoạn sau — sửa trên OTA rồi kéo revision về."); return; }
    const synthetic = syntheticWholeStay(r, future);
    const today = todayStr || localToday();
    const info = earlyCheckoutInfo(synthetic, today);
    const ok = await askConfirm(
      `Trả phòng toàn kỳ cho ${r.guestName}?\nKhách đang ở đoạn ${fmtDate(r.checkIn)} → ${fmtDate(r.checkOut)} và còn ${future.length} đoạn sau tới ${fmtDate(synthetic.checkOut)}.\n` +
      `Đoạn sau sẽ huỷ, tiền đã thu và phí của đoạn sau chuyển về đoạn đang ở. Đây không phải Chuyển phòng.`,
      "Trả phòng toàn kỳ",
    );
    if (!ok) return;
    if (!info) {
      if (!(await consolidateFutureSegments(r, future, true, today))) return;
      await changeStatus(r.id, "checked_out", "keep", { info: null, choice: "keep", synthetic, future });
      return;
    }
    const allItems = folioItems.filter((f) => [r.id, ...future.map((x) => x.id)].includes(f.reservationId));
    const cleanItems = allItems.filter((f) => !isRetainedEarlyCheckoutItem(f, r.id));
    setEarlyReq({
      reservation: synthetic, info,
      extrasDue: adjustedExtrasDue(cleanItems, Math.max(1, nightsBetween(r.checkIn, info.actualCheckOut))),
      extrasDueKeep: folioExtrasTotal(cleanItems) + folioServiceVatTotal(cleanItems), folioItems: cleanItems,
      onChoose: (choice) => void (async () => {
        if (!(await consolidateFutureSegments(r, future, false, info.actualCheckOut))) return;
        await changeStatus(r.id, "checked_out", choice, { info, choice, synthetic, future });
      })(),
    });
  }

  async function changeStatus(id: string, status: ReservationStatus, earlyChoice?: EarlyCheckoutChoice, departure?: WholeStayDeparture) { // REG40FIX-20261216
    const r = reservations.find((x) => x.id === id);
    if (!r) return;
    if (["checked_out", "cancelled", "no_show"].includes(r.status)) {
      setAlertMsg("Đơn đã trả phòng / đã huỷ / khách không đến không đổi trạng thái được.");
      return;
    }
    if (status === "in_house") {
      const segBlock = segCheckInBlock(r);
      if (segBlock) { setAlertMsg(segBlock); return; }
      const check = canCheckIn(availData, r);
      if (!check.ok) { setAlertMsg(check.error ?? "Có lỗi xảy ra."); return; }
      if (check.warnings.length > 0 && !(await askConfirm(`Cảnh báo nhận phòng:\n${check.warnings.join("\n")}\n\nNhân viên xác nhận cho khách nhận phòng?`, "Xác nhận nhận phòng"))) return;
    } else if (status === "checked_out") {
      // Tach ky (SPLIT1): con doan tiep theo thi day la chuyen phong,
      // khong phai tra phong; doan cuoi thi thu du so no CA ky o.
      const nxt = nextSegment(r, reservations);
      if (nxt && !departure) { await startWholeStayCheckout(r); return; }
      const early = departure ? departure.info : earlyCheckoutInfo(r, todayStr || localToday());
      if (early && !earlyChoice && !departure) { const it = folioItems.filter((f) => f.reservationId === r.id); setEarlyReq({ reservation: r, info: early, extrasDue: adjustedExtrasDue(withoutRetainedEarlyCheckoutItems(it, r.id), Math.max(1, nightsBetween(r.checkIn, early.actualCheckOut))), extrasDueKeep: folioExtrasTotal(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id)) + folioServiceVatTotal(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id)), onChoose: (c) => void changeStatus(id, status, c) }); return; }
      const segs = activeSegmentsOf(r, reservations);
      const check = await validateFreshCheckout(HOTEL_ID, r.id, departure ? { wholeStayDeparture: { actualCheckOut: departure.info?.actualCheckOut ?? (todayStr || localToday()), newTotal: departure.info ? (departure.choice === "keep" ? departure.synthetic.totalAmount : departure.info.newTotal) : r.totalAmount, trimmedNightlyRates: departure.info?.trimmedNightlyRates ?? r.nightlyRates ?? {}, includeRetainedFrom: departure.info ? undefined : departure.future[0]?.checkIn } } : early && earlyChoice === "shorten" ? { shorten: early } : undefined);
      if (!check.ok) { setAlertMsg(check.error ?? "Có lỗi xảy ra."); return; }
      if (segs.length <= 1) { const lateWarnings = lateCheckoutWarnings(r, latePolicy, reservations); if (lateWarnings.length > 0 && !(await askConfirm(`Cảnh báo trả phòng:\n${lateWarnings.join("\n")}\n\nNhân viên xác nhận cho khách trả phòng?`, "Xác nhận trả phòng"))) return; }
      if (segs.length > 1) { const lateWarnings = lateCheckoutWarnings(r, latePolicy, reservations); if (lateWarnings.length > 0 && !(await askConfirm(`Cảnh báo trả phòng:\n${lateWarnings.join("\n")}\n\nNhân viên xác nhận cho khách trả phòng?`, "Xác nhận trả phòng"))) return; }
    } else if (status === "cancelled") {
      if (!["pending", "confirmed"].includes(r.status)) { setAlertMsg("Đơn này không huỷ được ở trạng thái hiện tại."); return; }
      // Huy 1 doan co chia lai tien (S2) — canCancel loi chan huy rieng
      // doan nen chi dung cho don khong tach.
      if (await cancelSegment(r, "cancelled")) return;
      const check = canCancel(r, reservations);
      if (!check.ok) { setAlertMsg(check.error ?? "Có lỗi xảy ra."); return; }
      if (!(await askConfirm(`Huỷ đơn ${r.id} của ${r.guestName}?${channelCancelWarning(r)}`, "Huỷ đơn"))) return;
    } else if (status === "no_show") {
      if (r.status !== "confirmed") { setAlertMsg("Chỉ đánh dấu không đến cho đơn đã xác nhận."); return; }
      if (await cancelSegment(r, "no_show")) return;
      if (!(await askConfirm(`Đánh dấu khách không đến cho đơn ${r.id} của ${r.guestName}?${channelNoShowWarning(r)}`, "Đánh dấu không đến"))) return;
    } else if (status === "confirmed") {
      // Xac nhan doan dau la xac nhan ca ky (doan sau pending se ket
      // chuyen phong / kiem dem neu de nguyen).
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
        if (id === RES_ID) await loadActivityLogs();
        return;
      }
    }
    const early = status === "checked_out" ? (departure ? departure.info : earlyCheckoutInfo(r, todayStr || localToday())) : null;
    const shorten = !!(early && earlyChoice === "shorten");
    const keepMoney = !!(early && !early.isChannel && earlyChoice === "keep"); // CASE24FIX-20261213
    const directEarly = !!(early && !early.isChannel);
    let retained: Awaited<ReturnType<typeof insertRetainedEarlyCheckoutLines>> | null = null;
    if (keepMoney) {
      retained = await insertRetainedEarlyCheckoutLines(HOTEL_ID, ACCOUNT_ID, departure?.synthetic ?? r, early!);
      if (retained.error) { setAlertMsg("Chưa ghi được doanh thu phòng đêm chưa ở nên chưa trả phòng: " + retained.error); return; }
    } else if (shorten) {
      const del = await deleteRetainedEarlyCheckoutLines(id, early!);
      if (del.error) { setAlertMsg("Chưa gỡ được dòng giữ tiền cũ nên chưa trả phòng: " + del.error); return; }
    }
    const actualCheckOutDate = status === "checked_out" ? (early?.actualCheckOut ?? (todayStr || localToday())) : undefined; // CASE29FIX-20261214
    const assignmentSync = status === "checked_out" ? await syncAssignmentCheckout(r, actualCheckOutDate!) : null;
    if (assignmentSync?.error) { if (retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds); setAlertMsg("Chưa đồng bộ được ngày kết thúc phòng đã gán nên chưa trả phòng: " + assignmentSync.error); return; }
    const ok = await patchReservation(id, departure ? { status, checkOut: early?.actualCheckOut ?? r.checkOut, totalAmount: early?.newTotal ?? r.totalAmount, nightlyRates: early?.trimmedNightlyRates ?? r.nightlyRates, paidAmount: departure.synthetic.paidAmount, actualCheckOutDate, earlyCheckout: !!early } : shorten || keepMoney ? { status, checkOut: early!.actualCheckOut, totalAmount: early!.newTotal, nightlyRates: early!.trimmedNightlyRates, actualCheckOutDate, earlyCheckout: true } : directEarly ? { status, checkOut: early!.actualCheckOut, actualCheckOutDate, earlyCheckout: true } : status === "checked_out" ? { status, actualCheckOutDate, earlyCheckout: !!early } : { status }, { status: r.status, checkIn: r.checkIn, checkOut: r.checkOut });
    if (!ok) await assignmentSync?.rollback();
    if (!ok && retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds);
    if (ok && retained) setFolioItems((prev) => [...prev.filter((f) => !retained!.items.some((x) => x.id === f.id)), ...retained!.items]);
    if (ok && shorten) setFolioItems((prev) => prev.filter((f) => !isRetainedEarlyCheckoutItem(f, id)));
    if (ok && shorten) { const svc = await applyShortenServiceAdjustment(HOTEL_ID, ACCOUNT_ID, id, r.guestName, Math.max(1, nightsBetween(r.checkIn, early!.actualCheckOut))); if (svc.error) setAlertMsg("Đã trả phòng nhưng chưa rút ngắn được dịch vụ theo đêm: " + svc.error); else setFolioItems((prev) => adjustedServiceItems(prev.filter((f) => f.reservationId === id), Math.max(1, nightsBetween(r.checkIn, early!.actualCheckOut))).concat(prev.filter((f) => f.reservationId !== id))); }
    if (ok) {
      // Ghi log doi trang thai don (AUDIT) roi nap lai tab Hoat dong (cho ghi xong moi nap de thay dong moi ngay).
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
        details: { reservationId: id, guestName: r.guestName, checkIn: r.checkIn, checkOut: directEarly ? early!.actualCheckOut : r.checkOut, oldCheckOut: r.checkOut, earlyCheckout: !!early, earlyChoice: earlyChoice ?? null, roomNumbers: r.roomNumbers, oldStatus: r.status, newStatus: status, totalAmount: r.totalAmount, roomTotalAmount: shorten || keepMoney ? early!.newTotal : r.totalAmount, retainedTotal: keepMoney ? early!.retainedTotal : 0, oldTotalAmount: r.totalAmount, wholeStayDeparture: !!departure, futureSegmentIds: departure?.future.map((x) => x.id) ?? [] },
      });
      if (id === RES_ID) await loadActivityLogs();
    }
    // Tra phong xong: phong dang Sach tu chuyen Chua don. Doi ket qua va
    // bao ngay neu khong chuyen duoc (truoc day loi bi nuot lang).
    if (ok && status === "checked_out") {
      const hk = await markRoomsDirtyAfterCheckout(HOTEL_ID, r.roomNumbers);
      if (hk.error) setAlertMsg(`Đã trả phòng nhưng chưa chuyển phòng ${r.roomNumbers.join(", ")} sang Chưa dọn: ${hk.error} — chạy file SQL 22 trong Supabase rồi đổi tay ở trang Buồng phòng.`);
      else if (r.roomNumbers.length > 0 && hk.flipped === 0 && r.roomNumbers.some((n) => catalog.rooms.find((rm) => rm.number === n)?.housekeepingStatus === "clean")) setAlertMsg(`Đã trả phòng nhưng phòng ${r.roomNumbers.join(", ")} vẫn đang Sạch — kiểm tra lại ở trang Buồng phòng.`);
    }
  }


  // CASE40FIX2-20261215: khach bo di con no — chi admin, khong phai ngoai le
  // cho nut Tra phong thuong. No khach chuyen AR rieng, phong Chua don.
  async function openWalkOut() {
    if (!detail || detail.status !== "in_house") return; // REG40FIX-20261216
    if (role !== "admin") { setAlertMsg("Chỉ admin mới xác nhận khách bỏ đi còn nợ."); return; }
    const check = await validateFreshCheckout(HOTEL_ID, detail.id, { walkOut: true });
    if (!check.ok) { setAlertMsg(check.error ?? "Chưa kiểm tra được số nợ."); return; }
    if (check.deskDue <= 0) { setAlertMsg("Khách không còn nợ tại quầy — dùng nút Trả phòng bình thường."); return; }
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const deadline = new Date(now.getTime() + 7 * 86400000).toISOString().slice(0, 10);
    // CASE40FIX3-20261215: khoa nhan vien phu trach theo nguoi dang dang
    // nhap va ca theo gio hien tai; ban giao/theo doi chon tu ho so tai khoan.
    const { data: authData } = await supabase.auth.getUser();
    const currentUser = authData.user;
    let responsibleStaff = currentUser?.email ?? "";
    let staffOptions: string[] = responsibleStaff ? [responsibleStaff] : [];
    if (currentUser) {
      const [{ data: ownProfile }, { data: profiles }] = await Promise.all([
        supabase.from("user_profiles").select("display_name").eq("user_id", currentUser.id).maybeSingle(),
        supabase.from("user_profiles").select("display_name").eq("account_id", ACCOUNT_ID).order("display_name", { ascending: true }),
      ]);
      responsibleStaff = ownProfile?.display_name?.trim() || responsibleStaff;
      staffOptions = [...new Set([responsibleStaff, ...(profiles ?? []).map((row) => String(row.display_name ?? "").trim())].filter(Boolean))];
    }
    const hour = now.getHours();
    const shiftLabel = hour >= 6 && hour < 14 ? "Ca sáng" : hour >= 14 && hour < 22 ? "Ca chiều" : "Ca đêm";
    const shiftName = `${shiftLabel} ${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}`;
    setWalkOut({ amount: check.deskDue, reason: "", leftAt: local, shiftName, responsibleStaff, handoverTo: "", evidenceNote: "", collectionOwner: "", collectionDeadline: deadline, acknowledged: false, busy: false, staffOptions });
  }

  async function submitWalkOut() {
    if (!detail || !walkOut || walkOut.busy) return;
    if (role !== "admin") { setAlertMsg("Chỉ admin mới xác nhận khách bỏ đi còn nợ."); return; }
    const reason = walkOut.reason.trim();
    const left = new Date(walkOut.leftAt);
    if (!reason) { showToast("Nhập lý do / tình trạng khách bỏ đi.", "error"); return; }
    const shiftName = walkOut.shiftName.trim(); const responsibleStaff = walkOut.responsibleStaff.trim();
    const handoverTo = walkOut.handoverTo.trim(); const evidenceNote = walkOut.evidenceNote.trim();
    const collectionOwner = walkOut.collectionOwner.trim();
    if (!shiftName || !responsibleStaff || !handoverTo || !evidenceNote || !collectionOwner || !walkOut.collectionDeadline) { showToast("Điền đủ ca trực, nhân viên phụ trách, người nhận bàn giao, bằng chứng, người theo dõi thu nợ và hạn thu.", "error"); return; }
    if (walkOut.collectionDeadline < new Date().toISOString().slice(0, 10)) { showToast("Hạn theo dõi thu nợ không được ở quá khứ.", "error"); return; }
    if (!walkOut.acknowledged) { showToast("Admin cần xác nhận đã cảnh báo checkout còn nợ và chịu trách nhiệm phê duyệt.", "error"); return; }
    if (!walkOut.leftAt || Number.isNaN(left.getTime()) || left.getTime() > Date.now()) { showToast("Thời điểm khách bỏ đi không hợp lệ hoặc ở tương lai.", "error"); return; }
    const actualDate = walkOut.leftAt.slice(0, 10);
    if (actualDate < detail.checkIn) { showToast("Thời điểm khách bỏ đi trước ngày nhận phòng.", "error"); return; }
    setWalkOut({ ...walkOut, busy: true });
    const future = futureSegmentsOf(detail);
    const futureItems = folioItems.filter((f) => future.some((x) => x.id === f.reservationId));
    const futureNet = future.reduce((a, x) => a + x.totalAmount - x.paidAmount, 0) + folioExtrasTotal(futureItems) + folioServiceVatTotal(futureItems);
    if (future.length > 0 && !(await consolidateFutureSegments(detail, future, true, actualDate))) { setWalkOut({ ...walkOut, busy: false }); return; }
    const check = await validateFreshCheckout(HOTEL_ID, detail.id, { walkOut: true, wholeStayDeparture: { actualCheckOut: actualDate, newTotal: detail.totalAmount, trimmedNightlyRates: detail.nightlyRates ?? {}, includeRetainedFrom: future[0]?.checkIn } });
    if (!check.ok || check.deskDue <= 0) {
      setWalkOut(null);
      setAlertMsg(check.ok ? "Số nợ vừa thay đổi và hiện không còn nợ tại quầy — tải lại rồi trả phòng bình thường." : (check.error ?? "Chưa kiểm tra được số nợ."));
      return;
    }
    const amount = check.deskDue;
    // CASE40FIX3-20261215: bu so du thua giua cac Folio truoc, roi tao AR
    // rieng theo tung Folio con no tai quay. Folio cong ty khong con du/no
    // lech; phan tien phong kenh (neu co) o lai Folio phong, khong thanh no khach.
    const balances = folioList.map((f) => ({ folio: f, balance: folioBalance(f.id) + (f.id === roomFolioId ? futureNet : 0) })); // REG40FIX-20261216
    const positiveTotal = balances.reduce((sum, x) => sum + Math.max(0, x.balance), 0);
    const surplusTotal = balances.reduce((sum, x) => sum + Math.max(0, -x.balance), 0);
    const offsetTotal = Math.min(positiveTotal, surplusTotal);
    const netByFolio = balances.map((x) => ({
      ...x,
      netDue: x.balance > 0 && positiveTotal > 0 ? Math.round(x.balance - (offsetTotal * x.balance) / positiveTotal) : 0,
    }));
    // Chinh tron so: tong netDue phai bang positiveTotal-offsetTotal.
    const netTarget = Math.max(0, positiveTotal - offsetTotal);
    let netDiff = netTarget - netByFolio.reduce((sum, x) => sum + x.netDue, 0);
    for (const x of netByFolio) {
      if (netDiff === 0) break;
      if (x.netDue > 0 || netDiff > 0) { const adj = netDiff > 0 ? netDiff : Math.max(netDiff, -x.netDue); x.netDue += adj; netDiff -= adj; }
    }
    // Uu tien Folio ngoai Folio phong (dich vu/cong ty) truoc; Folio phong
    // nhan phan con lai de tien kenh chua ve khong bi ghi thanh no khach.
    const ordered = [...netByFolio.filter((x) => x.folio.id !== roomFolioId), ...netByFolio.filter((x) => x.folio.id === roomFolioId)];
    let remainingAr = amount;
    const allocations = ordered.map((x) => {
      const allocated = Math.min(Math.max(0, x.netDue), remainingAr);
      remainingAr -= allocated;
      return { folio: x.folio, amount: allocated };
    }).filter((x) => x.amount > 0);
    if (remainingAr > 0) {
      const roomFolio = folioList.find((f) => f.id === roomFolioId) ?? folioList[0];
      const existing = allocations.find((x) => x.folio.id === roomFolio.id);
      if (existing) existing.amount += remainingAr;
      else allocations.push({ folio: roomFolio, amount: remainingAr });
    }
    const stamp = Date.now();
    const arRowsToInsert = allocations.map((x, i) => ({
      id: `ar-walkout-${stamp}-${i + 1}`, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, reservation_id: detail.id,
      debtor_type: "guest", debtor_name: detail.guestName, amount: x.amount, paid_amount: 0, status: "open",
      folio_id: x.folio.id === "default" ? null : x.folio.id, folio_name: x.folio.name,
      reason, left_at: left.toISOString(), shift_name: shiftName, responsible_staff: responsibleStaff,
      handover_to: handoverTo, evidence_note: evidenceNote, collection_owner: collectionOwner,
      collection_deadline: walkOut.collectionDeadline, compensation_decision: "pending_manager_decision",
    }));
    const arIds = arRowsToInsert.map((x) => x.id);
    // Dong bu so du: rut tien da thu thua khoi Folio du, cong sang Folio no.
    // Tong tien da thu cua don khong doi; chi doi Folio ghi nhan.
    const offsetItems: { id: string; reservation_id: string; hotel_id: string; account_id: string; date: string; label: string; amount: number; method: string; note: string; quantity: number; kind: string; folio_id: string | null; transfer_id: string }[] = [];
    if (offsetTotal > 0) {
      const surplusFolios = balances.filter((x) => x.balance < 0).map((x) => ({ folio: x.folio, left: -x.balance }));
      const dueFolios = balances.filter((x) => x.balance > 0).map((x) => ({ folio: x.folio, left: Math.round((offsetTotal * x.balance) / positiveTotal) }));
      let dueDiff = offsetTotal - dueFolios.reduce((sum, x) => sum + x.left, 0);
      for (const x of dueFolios) { if (dueDiff === 0) break; const adj = dueDiff > 0 ? dueDiff : Math.max(dueDiff, -x.left); x.left += adj; dueDiff -= adj; }
      let seq = 0;
      for (const due of dueFolios) {
        while (due.left > 0 && surplusFolios.length > 0) {
          const surplus = surplusFolios[0];
          const moved = Math.min(due.left, surplus.left);
          seq += 1;
          const transferId = `walkout-offset-${stamp}-${seq}`;
          offsetItems.push(
            { id: `fi-walkout-offset-${stamp}-${seq}-out`, reservation_id: detail.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, date: actualDate, label: `Bù số dư thừa sang ${due.folio.name} — khách bỏ đi`, amount: -moved, method: "cash", note: "Bù số dư thừa giữa Folio khi khách bỏ đi còn nợ", quantity: 1, kind: "payment", folio_id: surplus.folio.id === "default" ? null : surplus.folio.id, transfer_id: transferId },
            { id: `fi-walkout-offset-${stamp}-${seq}-in`, reservation_id: detail.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, date: actualDate, label: `Nhận bù số dư thừa từ ${surplus.folio.name} — khách bỏ đi`, amount: moved, method: "cash", note: "Bù số dư thừa giữa Folio khi khách bỏ đi còn nợ", quantity: 1, kind: "payment", folio_id: due.folio.id === "default" ? null : due.folio.id, transfer_id: transferId },
          );
          due.left -= moved; surplus.left -= moved;
          if (surplus.left <= 0) surplusFolios.shift();
        }
      }
    }
    const offsetIds = offsetItems.map((x) => x.id);
    const rollbackWalkOutRows = async () => {
      if (arIds.length > 0) await supabase.from("ar_entries").delete().in("id", arIds);
      if (offsetIds.length > 0) await supabase.from("folio_items").delete().in("id", offsetIds);
    };
    if (offsetItems.length > 0) {
      const { error: offsetError } = await supabase.from("folio_items").insert(offsetItems);
      if (offsetError) {
        setWalkOut({ ...walkOut, busy: false });
        setAlertMsg("Chưa bù được số dư thừa giữa các Folio nên chưa trả phòng: " + offsetError.message);
        return;
      }
    }
    const { error: arError } = await supabase.from("ar_entries").insert(arRowsToInsert);
    if (arError) {
      await rollbackWalkOutRows();
      setWalkOut({ ...walkOut, busy: false });
      setAlertMsg("Chưa chuyển được nợ khách sang sổ phải thu nên chưa trả phòng: " + arError.message + " — chạy SQL CASE40FIX3 trước.");
      return;
    }
    const assignmentSync = await syncAssignmentCheckout(detail, actualDate);
    if (assignmentSync?.error) {
      await rollbackWalkOutRows();
      setWalkOut({ ...walkOut, busy: false });
      setAlertMsg("Chưa đồng bộ được phòng đã gán nên chưa trả phòng: " + assignmentSync.error);
      return;
    }
    const ok = await patchReservation(detail.id, {
      status: "checked_out", actualCheckOutDate: actualDate,
      checkOut: actualDate < detail.checkOut ? actualDate : detail.checkOut,
      earlyCheckout: actualDate < detail.checkOut,
      transferredAmount: (detail.transferredAmount ?? 0) + amount,
      paidAmount: detail.paidAmount + future.reduce((a, x) => a + x.paidAmount, 0),
    }, { status: "in_house", checkIn: detail.checkIn, checkOut: detail.checkOut });
    if (!ok) {
      await assignmentSync?.rollback();
      await rollbackWalkOutRows();
      setWalkOut({ ...walkOut, busy: false });
      return;
    }
    const allocationText = allocations.map((x) => `${x.folio.name} ${fmtM(x.amount)}`).join(" · ");
    const summary = `Admin xác nhận khách bỏ đi còn nợ ${fmtM(amount)} — ${detail.guestName} · ${allocationText} · rời phòng ${walkOut.leftAt.replace("T", " ")} · ${reason}`;
    const details = { reservationId: detail.id, guestName: detail.guestName, amount, allocations: allocations.map((x) => ({ folioId: x.folio.id, folioName: x.folio.name, amount: x.amount })), offsetTotal, reason, leftAt: left.toISOString(), shiftName, responsibleStaff, handoverTo, evidenceNote, collectionOwner, collectionDeadline: walkOut.collectionDeadline, compensationDecision: "pending_manager_decision", roomNumbers: detail.roomNumbers, arEntryIds: arIds, channelDue: check.channelDue, futureSegmentIds: future.map((x) => x.id) };
    const log1 = await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "guest_walked_out_unpaid", entityType: "reservation", entityId: detail.id, summary, details });
    const log2 = log1.ok ? await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "ar_transferred", entityType: "ar_entry", entityId: arIds[0] ?? detail.id, summary: `Chuyển nợ khách bỏ đi ${fmtM(amount)} sang sổ phải thu theo Folio (${allocationText}) — ${detail.guestName} · đơn ${detail.id}`, details }) : log1;
    if (!log1.ok || !log2.ok) {
      await patchReservation(detail.id, { status: "in_house", actualCheckOutDate: undefined, checkOut: detail.checkOut, earlyCheckout: false, transferredAmount: detail.transferredAmount ?? 0, paidAmount: detail.paidAmount });
      await assignmentSync?.rollback();
      await rollbackWalkOutRows();
      setWalkOut({ ...walkOut, busy: false });
      setAlertMsg("Không ghi được nhật ký khách bỏ đi nên đã hoàn tác trả phòng và khoản phải thu.");
      return;
    }
    if (offsetItems.length > 0) setFolioItems((prev) => [...prev, ...offsetItems.map((x) => ({ id: x.id, reservationId: x.reservation_id, date: x.date, label: x.label, amount: x.amount, method: x.method, note: x.note, quantity: x.quantity, kind: "payment" as const, folioId: x.folio_id ?? undefined, transferId: x.transfer_id }))]);
    setArEntries((prev) => [...prev, ...allocations.map((x, i) => ({ id: arIds[i], amount: x.amount, createdAt: new Date().toISOString(), status: "open", debtorType: "guest", folioId: x.folio.id, folioName: x.folio.name }))]);
    setWalkOut(null);
    const hk = await markRoomsDirtyAfterCheckout(HOTEL_ID, detail.roomNumbers);
    if (hk.error) setAlertMsg(`Đã ghi nợ khách bỏ đi và trả phòng, nhưng chưa chuyển phòng ${detail.roomNumbers.join(", ")} sang Chưa dọn: ${hk.error} — đổi tay ở trang Buồng phòng.`);
    else showToast(`Đã xác nhận khách bỏ đi còn nợ ${fmtM(amount)}; nợ đã vào Sổ phải thu, phòng chuyển Chưa dọn.`, "success");
    await loadActivityLogs();
  }

  // ---------- folio kieu Cloudbeds (FOLIO1): drawer + folio tach ----------
  const dShort = (d: string) => d.split("-").reverse().join("/");
  const folioList: Folio[] = folios.length > 0 ? folios : [{ id: "default", reservationId: detail?.id ?? "", name: "Folio 1" }];
  const folioName = (id: string) => folioList.find((f) => f.id === id)?.name ?? "Folio 1";
  const roomFolioId = folioList[0]?.id ?? "default";
  const folioItemsOf = (fid: string) => detailExtras.filter((f) => (f.folioId ?? roomFolioId) === fid); // CASE37FIX-20261215
  const roomTotalForFolio = (fid: string) => roomChargeTotalForFolio(roomNights, detailExtras, fid, roomFolioId); // CASE37FIX-20261215
  const roomExclusiveForFolio = (fid: string): number => { // CASE37FIX-20261215
    const total = taxLines?.roomExclusive ?? 0;
    if (!detail || total === 0) return 0;
    if (fid !== roomFolioId) return detail.totalAmount > 0 ? Math.round((total * roomTotalForFolio(fid)) / detail.totalAmount) : 0;
    return total - folioList.filter((f) => f.id !== roomFolioId).reduce((a, f) => a + roomExclusiveForFolio(f.id), 0);
  };
  // So da hoan (de hien o khoi tong ket): dong hoan co so am nen doi dau.
  const refundIssued = -detailExtras.filter((f) => !f.voided && f.kind === "refund").reduce((a, f) => a + f.amount, 0);
  const folioBalance = (fid: string) => {
    if (!detail) return 0;
    // CASE6FIX-20261213: folio chua phi huy/no-show van thu duoc.
    if (isTerminal) {
      if (terminalTotals?.isChannel) return 0;
      const tItems = folioItemsOf(fid);
      const paidLines = tItems.filter((f) => !f.voided && f.method).reduce((a, f) => a + f.amount, 0);
      const transferredHere = arEntries.filter((a) => (a.folioId ?? roomFolioId) === fid).reduce((sum, a) => sum + a.amount, 0); // CASE40FIX3-20261215
      const t = terminalFolioTotals({ ...detail, paidAmount: paidLines, transferredAmount: transferredHere }, tItems);
      return t.balance;
    }
    const items = folioItemsOf(fid).filter((f) => !f.voided);
    // Dong tien phong da ghi (kind room, NIGHTAUDIT1) khong cong vao
    // phi them — tien phong da nam trong totalAmount cua don roi.
    const charges = items.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
    // FOLIOFIX A2: cong VAT10 cua tung dong dich vu trong folio nay +
    // thue cong them tren phong (folio phong) — khong thi so du folio
    // thieu VAT so voi so du ca don (balance o tren co VAT).
    const vat = folioServiceVatTotal(items);
    const paid = items.filter((f) => f.method).reduce((a, f) => a + f.amount, 0);
    const rooms = roomTotalForFolio(fid); // CASE37FIX-20261215
    const roomExc = roomExclusiveForFolio(fid); // CASE37FIX-20261215
    const transferred = arEntries.filter((a) => (a.folioId ?? roomFolioId) === fid).reduce((sum, a) => sum + a.amount, 0); // CASE40FIX3-20261215
    return rooms + charges + vat + roomExc - paid - transferred;
  };
  // FOLIOFIX C3: tong phi phai thu cua 1 folio — gioi han dieu chinh giam.
  // Dieu chinh cu da tru trong charges nen gioi han tu giam theo.
  const folioChargeTotal = (fid: string) => {
    if (!detail) return 0;
    if (isTerminal) return terminalFolioTotals(detail, folioItemsOf(fid)).totalDue;
    const items = folioItemsOf(fid).filter((f) => !f.voided);
    const charges = items.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
    const vat = folioServiceVatTotal(items);
    const rooms = roomTotalForFolio(fid); // CASE37FIX-20261215
    const roomExc = roomExclusiveForFolio(fid); // CASE37FIX-20261215
    return rooms + charges + vat + roomExc;
  };

  function openFolioDrawer(kind: "pay" | "refund" | "adjust" | "revenue" | "service") { // CASE31FIX2-20261214
    if (!detail) return;
    setMenuOpen("");
    // FOLIOFIX C10: khong co hinh thuc nao thi de trong (khong roi ve "cash" gia).
    setDMethod(visiblePayMethods[0]?.code ?? "");
    // FOLIOFIX2 B4: mo ngan moi thi ve nguon mac dinh la tien kenh (hanh vi cu).
    setDPaySource("channel");
    setDNote("");
    // Mac dinh ngay lam viec hien tai (ngay da chot kiem dem
    // thi khong ghi duoc nua — xem guard o cac ham submit ben duoi).
    setDDate(businessDate ?? (todayStr || localToday()));
    setDChargeType("room");
    setDRevType("manual");
    // CASE31FIX2-20261214: dich vu giua ky mac dinh tu ngay lam viec/hom
    // nay (khong truoc ngay den) toi ngay tra phong.
    const serviceStart = [businessDate ?? (todayStr || localToday()), detail.checkIn].sort()[1] ?? detail.checkIn;
    setDServiceCategory("room");
    setDService("extra_bed|Giường phụ");
    setDServiceGuest("booker");
    setDDamageConfirmed(false);
    setDServiceStart(serviceStart < detail.checkOut ? serviceStart : detail.checkIn);
    setDServiceEnd(detail.checkOut);
    setDServiceQty(1);
    setDServiceVat(0);
    // FOLIOFIX B1: mac dinh bang so no cua folio dang mo (khong phai ca don).
    setDAmount(kind === "pay" ? (isChannelPay && payBreakdown ? Math.min(Math.max(0, folioBalance(folioId)), payBreakdown.channelCollectible) : folioBalance(folioId)) : 0); // CASE38FIX-20261215
    setDrawer(kind);
  }

  async function submitPayment() {
    if (!detail || busyRef.current) return;
    // FOLIOFIX B1: kiem tra theo so no cua folio dich (khong phai ca don).
    const fb = folioBalance(folioId);
    const check = validatePayment(dAmount, fb);
    if (!check.ok) { showToast(`Folio ${folioName(folioId)}: ${check.error ?? "Có lỗi xảy ra."}${dAmount > 0 && dAmount <= balance ? ` Cả đơn còn nợ ${fmtM(balance)} — chọn folio khác hoặc chuyển dòng sang folio này.` : ""}`, "error"); return; }
    if (dMethod === "direct_bill") { showToast("“Công nợ” không phải tiền đã thu — không ghi thanh toán bằng hình thức này. Khách bỏ đi còn nợ: admin dùng nút riêng ở đầu đơn.", "error"); return; }
    // FOLIOFIX C10: khong co hinh thuc nao dang bat thi khong ghi duoc.
    if (!visiblePayMethods.some((m) => m.code === dMethod)) { showToast("Chưa có hình thức thanh toán đang bật — bật ở Finance → Payment Methods rồi ghi lại.", "error"); return; }
    if (dDate && dDate > (todayStr || localToday())) { showToast("Ngày ghi không được sau hôm nay — ngày tương lai (hẹn thu) để làm sau.", "error"); return; }
    // Khong ghi moi giao dich vao ngay lam viec da chot kiem
    // dem (ngay do tong da khoa). Loi nay phat hien luc test NIGHTAUDIT1.
    if (businessDate !== null && dDate && dDate < businessDate) { showToast(`Ngày ghi ${fmtDate(dDate)} đã chốt kiểm đêm — chọn ngày làm việc hiện tại ${fmtDate(businessDate)} để ghi.`, "error"); return; }
    // CASE38FIX-20261215: chan thu trung — quay chi thu phat sinh, kenh
    // chi ghi phan tien phong kenh con thieu.
    if (isChannelPay && payBreakdown && !payIsChannel && dAmount > payBreakdown.deskCollectible) { showToast(`Không thu tại quầy ${fmtM(dAmount)} được: tiền phòng do ${getChannelName(detail.channelCode)} thu hộ, quầy chỉ thu dịch vụ/phát sinh còn nợ ${fmtM(payBreakdown.deskCollectible)}. Thu thêm sẽ trùng tiền phòng kênh.`, "error"); return; }
    if (isChannelPay && payBreakdown && payIsChannel && dAmount > payBreakdown.channelCollectible) { showToast(`Tiền kênh còn thiếu chỉ ${fmtM(payBreakdown.channelCollectible)} — không ghi nhận tiền kênh ${fmtM(dAmount)} (phần còn lại là tiền khách trả tại quầy cho phát sinh).`, "error"); return; }
    if (isChannelPay && !payIsChannel && !(await askConfirm(`Thu tại quầy ${fmtM(dAmount)} — đây chỉ là tiền dịch vụ/phát sinh khách dùng thêm, KHÔNG phải tiền phòng (tiền phòng do ${getChannelName(detail.channelCode)} thu hộ). Đúng thì xác nhận.`, "Đúng, thu tiền phát sinh"))) return;
    busyRef.current = true;
    setDrawerBusy(true);
    try {
      // FOLIOFIX2 B4: tien khach tra tai quay ghi nhan "Thanh toán" — chi
      // tien kenh moi ghi nhan "Kênh trả tiền" (de khong tron 2 loai tien).
      const item: FolioItem = { id: `fi-pay-${Date.now()}`, reservationId: detail.id, date: dDate || localToday(), label: payIsChannel ? "Kênh trả tiền" : "Thanh toán", amount: dAmount, method: dMethod, kind: "payment", note: dNote.trim() || undefined, quantity: 1, createdAt: new Date().toISOString(), folioId: folioId === "default" ? null : folioId };
      const { error } = await supabase.from("folio_items").insert({
        id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        date: item.date, label: item.label, amount: item.amount, method: item.method, note: item.note ?? null, quantity: 1, kind: "payment", folio_id: item.folioId ?? null,
      });
      if (error) { showToast("Ghi nhận thanh toán không thành công: " + error.message, "error"); return; }
      const ok = await patchReservation(detail.id, { paidAmount: detail.paidAmount + dAmount });
      if (!ok) { await supabase.from("folio_items").delete().eq("id", item.id); return; }
      setFolioItems((prev) => [...prev, item]);
      setDrawer("");
      showToast(payIsChannel ? `Đã ghi nhận tiền kênh trả ${fmtM(dAmount)} (${methodName(dMethod)}).` : `Đã ghi nhận thanh toán ${fmtM(dAmount)} (${methodName(dMethod)}).`);
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "payment_added", entityType: "reservation", entityId: detail.id,
        summary: `${payIsChannel ? "Kênh trả" : "Thu tiền"} ${fmtM(dAmount)} (${methodName(dMethod)}) — ${detail.guestName} · ${dShort(detail.checkIn)} → ${dShort(detail.checkOut)}${detail.roomNumbers.length > 0 ? ` · phòng ${detail.roomNumbers.join(", ")}` : ""}`,
        details: { reservationId: detail.id, guestName: detail.guestName, amount: dAmount, method: dMethod, checkIn: detail.checkIn, checkOut: detail.checkOut, roomNumbers: detail.roomNumbers },
      });
    } finally {
      busyRef.current = false;
      setDrawerBusy(false);
    }
  }

  async function submitRefund() {
    if (!detail || busyRef.current) return;
    const check = validateRefund(dAmount, detail.paidAmount);
    if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
    // FOLIOFIX2 B4: don kenh thu ho chi hoan tien khach tra that tai quay
    // (Cloudbeds: tien kenh do kenh hoan lai cho khach, khach san khong
    // hoan truc tiep). Gioi han = da thu tru tien kenh da tra.
    if (detail.paymentCollector === "channel_collect" && dAmount > counterPaidAmount) { showToast(`Chỉ hoàn được tối đa ${fmtM(counterPaidAmount)} — tiền khách trả tại quầy. Tiền kênh do kênh hoàn lại cho khách.`, "error"); return; }
    if (dMethod === "direct_bill") { showToast("“Công nợ” không phải tiền đã thu — không ghi hoàn tiền bằng hình thức này.", "error"); return; }
    // FOLIOFIX C10: khong co hinh thuc nao dang bat thi khong ghi duoc.
    if (!visiblePayMethods.some((m) => m.code === dMethod)) { showToast("Chưa có hình thức thanh toán đang bật — bật ở Finance → Payment Methods rồi ghi lại.", "error"); return; }
    if (dDate && dDate > (todayStr || localToday())) { showToast("Ngày ghi không được sau hôm nay.", "error"); return; }
    // Khong ghi moi giao dich vao ngay lam viec da chot kiem dem.
    if (businessDate !== null && dDate && dDate < businessDate) { showToast(`Ngày ghi ${fmtDate(dDate)} đã chốt kiểm đêm — chọn ngày làm việc hiện tại ${fmtDate(businessDate)} để ghi.`, "error"); return; }
    // FOLIOFIX B6: khoa ngay truoc khi hien hop xac nhan — neu khong,
    // bam Save 2 lan se mo 2 hop xac nhan chong nhau.
    busyRef.current = true;
    try {
      if (!(await askConfirm(`Hoàn ${fmtM(dAmount)} (${methodName(dMethod)}) cho ${detail.guestName}? Dòng hoàn không xoá được — ghi sai thì ghi nhận thanh toán bù lại.`, "Xác nhận hoàn tiền"))) return;
      setDrawerBusy(true);
      // FOLIOFIX2 B4: hoan tien tren don kenh gio chi la tien khach tra
      // tai quay (da bi gioi han o tren) nen nhan luon la "Hoàn tiền".
      const item: FolioItem = { id: `fi-ref-${Date.now()}`, reservationId: detail.id, date: dDate || localToday(), label: "Hoàn tiền", amount: -dAmount, method: dMethod, kind: "refund", note: dNote.trim() || undefined, quantity: 1, createdAt: new Date().toISOString(), folioId: folioId === "default" ? null : folioId };
      const { error } = await supabase.from("folio_items").insert({
        id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        date: item.date, label: item.label, amount: item.amount, method: item.method, note: item.note ?? null, quantity: 1, kind: "refund", folio_id: item.folioId ?? null,
      });
      if (error) { showToast("Ghi hoàn tiền không thành công: " + error.message, "error"); return; }
      const ok = await patchReservation(detail.id, { paidAmount: detail.paidAmount - dAmount });
      if (!ok) { await supabase.from("folio_items").delete().eq("id", item.id); return; }
      setFolioItems((prev) => [...prev, item]);
      setDrawer("");
      showToast(`Đã ghi hoàn tiền ${fmtM(dAmount)} (${methodName(dMethod)}). Dòng hoàn không xoá được — ghi sai thì ghi nhận thanh toán bù lại.`);
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "payment_refunded", entityType: "reservation", entityId: detail.id,
        summary: `Hoàn tiền ${fmtM(dAmount)} (${methodName(dMethod)}) — ${detail.guestName} · ${dShort(detail.checkIn)} → ${dShort(detail.checkOut)}`,
        details: { reservationId: detail.id, guestName: detail.guestName, amount: dAmount, method: dMethod, checkIn: detail.checkIn, checkOut: detail.checkOut },
      });
    } finally {
      busyRef.current = false;
      setDrawerBusy(false);
    }
  }

  async function submitRoomRevenue() {
    if (!detail || busyRef.current) return;
    if (!(dAmount > 0)) { showToast("Số tiền cộng thêm phải lớn hơn 0.", "error"); return; }
    if (dDate && dDate > (todayStr || localToday())) { showToast("Ngày ghi không được sau hôm nay.", "error"); return; }
    // Khong ghi moi giao dich vao ngay lam viec da chot kiem dem.
    if (businessDate !== null && dDate && dDate < businessDate) { showToast(`Ngày ghi ${fmtDate(dDate)} đã chốt kiểm đêm — chọn ngày làm việc hiện tại ${fmtDate(businessDate)} để ghi.`, "error"); return; }
    const typeLabel = dRevType === "cancel" ? "Phí huỷ" : dRevType === "noshow" ? "Phí không đến" : "Thủ công";
    busyRef.current = true;
    setDrawerBusy(true);
    try {
      // FIN2: so go la so khach tra (da gom thue) — tach VAT8 theo ti le
      // trong snapshot cua don (don cu: 8%) roi luu san vao dong.
      const revRate = roomVatRateOf(detail);
      const revVat = Math.round((dAmount * revRate) / (100 + revRate));
      const revCode = roomVatCodeOf(detail);
      const item: FolioItem = { id: `fi-rev-${Date.now()}`, reservationId: detail.id, date: dDate || localToday(), label: `Doanh thu phòng — ${typeLabel}`, amount: dAmount, kind: "room_revenue", note: dNote.trim() || undefined, quantity: 1, createdAt: new Date().toISOString(), folioId: folioId === "default" ? null : folioId, taxAmount: revVat, taxCode: revCode };
      const { error } = await supabase.from("folio_items").insert({
        id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        date: item.date, label: item.label, amount: item.amount, note: item.note ?? null, quantity: 1, kind: "room_revenue", folio_id: item.folioId ?? null,
        tax_amount: revVat, tax_code: revCode,
      });
      if (error) { showToast("Thêm doanh thu phòng không thành công: " + error.message, "error"); return; }
      setFolioItems((prev) => [...prev, item]);
      setDrawer("");
      showToast(`Đã thêm doanh thu phòng ${fmtM(dAmount)} (${typeLabel}).`);
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "room_revenue_added", entityType: "reservation", entityId: detail.id,
        summary: `Thêm doanh thu phòng ${fmtM(dAmount)} (${typeLabel}) — ${detail.guestName} · ${dShort(detail.checkIn)} → ${dShort(detail.checkOut)}`,
        details: { reservationId: detail.id, guestName: detail.guestName, amount: dAmount, revType: dRevType },
      });
    } finally {
      busyRef.current = false;
      setDrawerBusy(false);
    }
  }


  // CASE31FIX2-20261214 — Add Products: moi ngay dang phi 1 dong service,
  // gia chua VAT, VAT10 luu tax_amount; tong chi tiet/danh sach/in dung
  // chung folioExtrasTotal + folioServiceVatTotal nen tu dong bo.
  const serviceNights = dServiceStart && dServiceEnd ? nightsBetween(dServiceStart, dServiceEnd) : 0;
  const serviceLineSubtotal = dAmount > 0 && dServiceQty > 0 ? dAmount * dServiceQty : 0;
  const serviceSubtotal = serviceLineSubtotal * Math.max(0, serviceNights);
  const servicePostingDates = dServiceStart && serviceNights > 0 ? Array.from({ length: serviceNights }, (_, i) => addDays(dServiceStart, i)) : [];
  useEffect(() => {
    if (drawer !== "service" || serviceLineSubtotal <= 0 || serviceNights <= 0) { setDServiceVat(0); return; }
    let live = true;
    void loadTaxTables(HOTEL_ID).then((t) => {
      // VAT tinh tung dong ngay dang phi roi cong lai (khong tinh tren tong gom).
      if (live) setDServiceVat(serviceVatForNewLine(serviceLineSubtotal, dService.split("|")[0], t.taxes, t.productAssignments).taxAmount * serviceNights);
    });
    return () => { live = false; };
  }, [drawer, serviceLineSubtotal, serviceNights, dService, HOTEL_ID]);

  async function submitService() {
    if (!detail || busyRef.current) return;
    const [productCode, productName] = dService.split("|");
    const minStart = [businessDate ?? (todayStr || localToday()), detail.checkIn].sort()[1] ?? detail.checkIn;
    if (!productCode || !productName) { showToast("Hãy chọn sản phẩm/dịch vụ.", "error"); return; }
    const isDamage = productName === "Bồi thường / hỏng đồ"; // CASE33FIX-20261215
    if (isDamage && !dNote.trim()) { showToast("Bồi thường/hỏng đồ: bắt buộc ghi rõ đồ bị hỏng/mất trong ghi chú.", "error"); return; }
    if (isDamage && !dDamageConfirmed) { showToast("Bồi thường/hỏng đồ: cần khách xác nhận (in Folio ký) trước khi ghi.", "error"); return; }
    if (!(dAmount > 0)) { showToast("Giá sản phẩm/dịch vụ phải lớn hơn 0.", "error"); return; }
    if (!Number.isInteger(dServiceQty) || dServiceQty < 1 || dServiceQty > 20) { showToast("Số lượng phải là số nguyên từ 1 đến 20.", "error"); return; }
    if (!dServiceStart || !dServiceEnd) { showToast("Hãy chọn ngày đăng phí và ngày trả.", "error"); return; }
    if (dServiceStart < minStart) { showToast(`Ngày bắt đầu không được trước ${fmtDate(minStart)} (hôm nay/ngày làm việc và ngày đến).`, "error"); return; }
    if (dServiceEnd <= dServiceStart) { showToast("Ngày kết thúc phải sau ngày bắt đầu ít nhất 1 đêm.", "error"); return; }
    if (dServiceEnd > detail.checkOut) { showToast(`Ngày kết thúc không được sau ngày trả phòng ${fmtDate(detail.checkOut)}.`, "error"); return; }
    if (detail.status === "checked_out" || detail.status === "cancelled" || detail.status === "no_show") { showToast("Đơn đã kết thúc — không thêm dịch vụ được nữa.", "error"); return; }
    busyRef.current = true;
    setDrawerBusy(true);
    try {
      const assignedGuest = dServiceGuest === "booker" ? null : additionalGuests.find((g) => g.id === dServiceGuest) ?? null;
      if (dServiceGuest !== "booker" && !assignedGuest) { showToast("Khách được gán không còn trong đơn — chọn lại khách.", "error"); return; }
      const assignedGuestName = assignedGuest ? [assignedGuest.lastName, assignedGuest.firstName].filter(Boolean).join(" ") : detail.guestName;
      const taxTables = await loadTaxTables(HOTEL_ID);
      const lineVat = serviceVatForNewLine(serviceLineSubtotal, productCode, taxTables.taxes, taxTables.productAssignments);
      const totalVat = lineVat.taxAmount * serviceNights;
      const channelNote = isTrueChannelBooking(detail) ? "Phí sản phẩm/dịch vụ thu tại quầy — chỉ ghi PMS, không đồng bộ OTA" : "";
      const note = [`Gán cho: ${assignedGuestName}`, channelNote, isDamage ? `Đồ hỏng/mất: ${dNote.trim()} · Khách đã xác nhận (ký Folio in)` : dNote.trim()].filter(Boolean).join(" · ");
      const createdAt = new Date().toISOString();
      // Cloudbeds Add Products: moi ngay dang phi la 1 dong Folio rieng,
      // so luong/gia/VAT cua ngay do; insert ca lo de loi thi khong ghi nua chung.
      const items: FolioItem[] = servicePostingDates.map((postingDate) => ({ id: crypto.randomUUID(), reservationId: detail.id, date: postingDate, label: productName, amount: serviceLineSubtotal, kind: "service", note, quantity: dServiceQty, createdAt, folioId: folioId === "default" ? null : folioId, taxAmount: lineVat.taxAmount, taxCode: lineVat.taxCode ?? undefined }));
      const { error } = await supabase.from("folio_items").insert(items.map((item) => ({
        id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        date: item.date, label: item.label, amount: item.amount, note: item.note ?? null, quantity: item.quantity, kind: "service", folio_id: item.folioId ?? null,
        tax_amount: item.taxAmount, tax_code: lineVat.taxCode,
      })));
      if (error) { showToast("Thêm sản phẩm/dịch vụ không thành công: " + error.message, "error"); return; }
      setFolioItems((prev) => [...prev, ...items]);
      setDrawer("");
      showToast(`Đã thêm ${productName} cho ${assignedGuestName}: ${serviceNights} dòng ngày đăng phí, ${fmtM(serviceSubtotal + totalVat)} gồm VAT. Ghi sai thì admin huỷ từng dòng ở menu ⋮.`);
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_updated", entityType: "reservation", entityId: detail.id,
        summary: `Thêm sản phẩm/dịch vụ ${productName} cho ${assignedGuestName} · ${serviceNights} ngày đăng phí ${fmtDate(dServiceStart)} → ${fmtDate(addDays(dServiceEnd, -1))} × ${dServiceQty} — ${fmtM(serviceSubtotal + totalVat)} gồm VAT`,
        details: { reservationId: detail.id, category: dServiceCategory, productCode, productName, assignedGuestId: assignedGuest?.id ?? null, assignedGuestName, postingDates: servicePostingDates, quantity: dServiceQty, unitPrice: dAmount, subtotal: serviceSubtotal, taxAmount: totalVat },
      });
    } finally {
      busyRef.current = false;
      setDrawerBusy(false);
    }
  }

  async function submitAdjust() {
    if (!detail || busyRef.current) return;
    if (!(dAmount > 0)) { showToast("Số tiền trừ phải lớn hơn 0.", "error"); return; }
    // CASE34FIX-20261215: dieu chinh giam (khieu nai/den bu) bat buoc ly do
    // — dong am khong ly do thi sau nay khong tra duoc ai giam, vi sao.
    if (!dNote.trim()) { showToast("Điều chỉnh giảm: bắt buộc ghi lý do (vd khách khiếu nại phòng ồn/bẩn/mất đồ) trước khi lưu.", "error"); return; }
    // FOLIOFIX C3: dieu chinh khong vuot tong phi phai thu cua folio dich
    // — neu khong, phi cua folio am dan den so du am (hien "Thừa" sai).
    const adjCap = folioChargeTotal(folioId);
    if (dAmount > adjCap) { showToast(`Điều chỉnh tối đa ${fmtM(adjCap)} — bằng tổng phí phải thu của ${folioName(folioId)}.`, "error"); return; }
    if (dDate && dDate > (todayStr || localToday())) { showToast("Ngày ghi không được sau hôm nay.", "error"); return; }
    // Khong ghi moi giao dich vao ngay lam viec da chot kiem dem.
    if (businessDate !== null && dDate && dDate < businessDate) { showToast(`Ngày ghi ${fmtDate(dDate)} đã chốt kiểm đêm — chọn ngày làm việc hiện tại ${fmtDate(businessDate)} để ghi.`, "error"); return; }
    const typeLabel = dChargeType === "room" ? "Tiền phòng" : dChargeType === "service" ? "Dịch vụ" : dChargeType === "manual" ? "Doanh thu phòng thủ công" : dChargeType === "cancel" ? "Phí huỷ" : "Phí không đến";
    // CASE34FIX-20261215: hoa don da xuat (chua huy) se lech Folio sau khi
    // giam — bat xac nhan se huy hoa don cu va xuat lai truoc khi ghi.
    const issuedInvoices = invoices.filter((inv) => inv.kind === "invoice" && inv.status !== "voided");
    const channelAdjust = isTrueChannelBooking(detail);
    busyRef.current = true;
    try {
      if (issuedInvoices.length > 0 && !(await askConfirm(`Đơn đã xuất hoá đơn ${issuedInvoices.map((inv) => inv.number).join(", ")}. Điều chỉnh giảm ${fmtM(dAmount)} sẽ làm Folio lệch hoá đơn đã xuất. Chỉ tiếp tục nếu sẽ huỷ hoá đơn cũ và xuất lại hoá đơn mới. Vẫn điều chỉnh?`, "Vẫn điều chỉnh — sẽ huỷ/xuất lại hoá đơn"))) return;
      setDrawerBusy(true);
      // FIN2: dieu chinh ghi theo tong tien (da gom VAT neu co) nen
      // khong luu them VAT (tax_amount = 0) — tong cuoi van dung nho ham
      // tong chung; neu tru dich vu thi nho nhap so da gom VAT10.
      // CASE34FIX-20261215: don kenh tu gan nhan chi ghi PMS, khong dong
      // bo OTA + huong dan hoan tai quay (tien kenh do kenh hoan).
      const adjustNote = [`Lý do: ${dNote.trim()}`, channelAdjust ? "Điều chỉnh chỉ ghi PMS, không đồng bộ OTA — tiền kênh giữ nguyên; thừa tiền khách trả tại quầy thì hoàn tại quầy, tiền kênh do kênh hoàn lại cho khách" : ""].filter(Boolean).join(" · ");
      const item: FolioItem = { id: `fi-adj-${Date.now()}`, reservationId: detail.id, date: dDate || localToday(), label: `Điều chỉnh giảm — ${typeLabel}`, amount: -dAmount, kind: "adjustment", note: adjustNote, quantity: 1, createdAt: new Date().toISOString(), folioId: folioId === "default" ? null : folioId, taxAmount: 0, taxCode: undefined };
      const { error } = await supabase.from("folio_items").insert({
        id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        date: item.date, label: item.label, amount: item.amount, note: item.note ?? null, quantity: 1, kind: "adjustment", folio_id: item.folioId ?? null,
        tax_amount: 0, tax_code: null,
      });
      if (error) { showToast("Điều chỉnh giảm không thành công: " + error.message, "error"); return; }
      setFolioItems((prev) => [...prev, item]);
      setDrawer("");
      showToast(`Đã điều chỉnh giảm ${fmtM(dAmount)} (${typeLabel}).${channelAdjust ? " Chỉ ghi PMS, không đồng bộ OTA — thừa tiền trả tại quầy thì hoàn tại quầy." : ""}${issuedInvoices.length > 0 ? " Nhớ huỷ hoá đơn cũ và xuất lại." : ""}`);
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "charge_adjusted", entityType: "reservation", entityId: detail.id,
        summary: `Điều chỉnh giảm ${fmtM(dAmount)} (${typeLabel}) — ${detail.guestName} · ${dShort(detail.checkIn)} → ${dShort(detail.checkOut)} · Lý do: ${dNote.trim()}`,
        details: { reservationId: detail.id, guestName: detail.guestName, amount: dAmount, chargeType: dChargeType, reason: dNote.trim(), channelAdjust, issuedInvoiceNumbers: issuedInvoices.map((inv) => inv.number) },
      });
    } finally {
      busyRef.current = false;
      setDrawerBusy(false);
    }
  }

  // FOLIOFIX C1: ly do khong huy duoc 1 dong — doi chieu dung cac dieu
  // kien trong voidFolioItem de nut "Huỷ giao dịch" mờ đúng.
  function voidBlockReason(r: FolioRow): string | null {
    // SPLIT1: dong chuyen tien tach ky la dong he thong — huy se lech
    // tien giua 2 doan. Muon bo tach thi Gop lai.
    if (r.transferId || r.name.includes("Chuyển sang đoạn") || r.name.includes("Nhận từ đoạn")) return "Dòng chuyển tiền tách kỳ không huỷ trực tiếp — muốn bỏ tách thì bấm Gộp lại / huỷ đoạn để chuyển tiền sang đoạn còn lại";
    // SPLITFIX1 (S10): khoan thu goc da tai tro chuyen tien sang doan
    // sau — huy se lam tien da thu doan nay am / an vao tien da chuyen.
    if (r.kind === "payment" && detail) {
      const transferredOut = -detailExtras.filter((f) => !f.voided && isTransferItem(f) && f.amount < 0).reduce((a, f) => a + f.amount, 0);
      if (transferredOut > 0)
        return `Đoạn này đã chuyển ${fmtM(transferredOut)} sang đoạn sau — huỷ khoản thu gốc sẽ làm lệch tổng tiền 2 đoạn. Gộp lại / huỷ đoạn để đảo chuyển tiền trước, hoặc dùng Hoàn tiền phần còn ở đoạn này (${fmtM(Math.max(0, detail.paidAmount))})`;
    }
    if (role !== "admin") return "Chỉ admin mới huỷ được giao dịch";
    if (r.kind === "refund") return "Dòng hoàn tiền không huỷ được — ghi sai thì ghi nhận thanh toán bù lại đúng số đó";
    if (r.invoiceId) return "Dòng này đã xuất hoá đơn — huỷ hoá đơn trước đã";
    if (r.kind === "room") return "Tiền phòng đã ghi không huỷ trực tiếp — dùng Điều chỉnh giảm để sửa giá đêm đó";
    if (r.kind === "payment") {
      if (r.method !== "cash") return "Khoản thanh toán bằng thẻ/chuyển khoản không huỷ được — ghi sai thì hoàn tiền hoặc điều chỉnh giảm";
      const cashOpen = businessDate !== null ? r.serviceDate >= businessDate : r.serviceDate === (todayStr || localToday());
      if (!cashOpen) return "Tiền mặt chỉ huỷ được khi ngày ghi còn trong ngày làm việc đang mở — ngày đã chốt kiểm đêm thì dùng Hoàn tiền";
    }
    if (isDateClosed(r.serviceDate)) return `Giao dịch ngày ${fmtDate(r.serviceDate)} đã chốt kiểm đêm — không huỷ được, dùng Điều chỉnh giảm / Hoàn tiền`;
    if (r.kind === "service" || r.kind === "room_revenue") {
      const postedAt = r.createdAt ? new Date(r.createdAt).getTime() : NaN;
      const within24h = Number.isFinite(postedAt) ? Date.now() - postedAt <= 24 * 60 * 60 * 1000 : r.serviceDate === (todayStr || localToday());
      if (!within24h) return "Khoản này ghi đã quá 24 giờ — không huỷ được, dùng Điều chỉnh giảm";
    }
    return null;
  }

  async function voidFolioItem(id: string) {
    if (!detail) return;
    const item = folioItems.find((f) => f.id === id);
    if (!item || item.voided) return;
    if (isTransferItem(item)) { showToast("Dòng chuyển tiền tách kỳ không huỷ trực tiếp — muốn bỏ tách thì bấm Gộp lại / huỷ đoạn để chuyển tiền sang đoạn còn lại.", "error"); return; }
    const mutCheck = validateFolioItemMutation(item, "void", folioItems, { paidAmount: detail.paidAmount });
    if (!mutCheck.ok) { showToast(mutCheck.error ?? "Không huỷ được dòng này.", "error"); return; }
    if (role !== "admin") { showToast("Chỉ admin mới huỷ được giao dịch.", "error"); return; }
    if (item.kind === "refund") { showToast("Dòng hoàn tiền không huỷ được — ghi sai thì ghi nhận thanh toán bù lại đúng số đó.", "error"); return; }
    if (item.invoiceId) { showToast("Dòng này đã xuất hoá đơn — huỷ hoá đơn trước đã.", "error"); return; }
    // NIGHTAUDIT1 — tien phong da ghi khong huy truc tiep (sua gia bang
    // Dieu chinh giam, von tinh dung vao so con no).
    if (item.kind === "room") { showToast("Tiền phòng đã ghi không huỷ trực tiếp — dùng Điều chỉnh giảm để sửa giá đêm đó.", "error"); return; }
    // Cloudbeds (19/02/2026): tien ghi tay khong huy — chi tien mat duoc huy trong ngay.
    if (item.kind === "payment") {
      if (item.method !== "cash") { showToast("Khoản thanh toán bằng thẻ/chuyển khoản không huỷ được — ghi sai thì hoàn tiền hoặc điều chỉnh giảm.", "error"); return; }
      // NIGHTAUDIT1: tien mat chi huy duoc khi ngay ghi con trong ngay lam
      // viec dang mo. Chua chay kiem dem lan nao thi giu luat cu: trong ngay.
      const cashOpen = businessDate !== null ? item.date >= businessDate : item.date === (todayStr || localToday());
      if (!cashOpen) { showToast("Tiền mặt chỉ huỷ được khi ngày ghi còn trong ngày làm việc đang mở — ngày đã chốt kiểm đêm thì dùng Hoàn tiền.", "error"); return; }
    }
    // NIGHTAUDIT1 — giao dich thuoc ngay da chot kiem dem thi khoa, khong
    // huy bang void thuong (sua theo co che dieu chinh / hoan tien).
    if (isDateClosed(item.date)) { showToast(`Giao dịch ngày ${fmtDate(item.date)} đã chốt kiểm đêm — không huỷ được, dùng Điều chỉnh giảm / Hoàn tiền.`, "error"); return; }
    // Cloudbeds: khoan phi/dich vu chi huy duoc trong 24 gio sau khi ghi.
    // createdAt chua co (chua chay SQL FOLIOTAB1) thi lui ve luat trong ngay.
    if (item.kind === "service" || item.kind === "room_revenue") {
      const postedAt = item.createdAt ? new Date(item.createdAt).getTime() : NaN;
      const within24h = Number.isFinite(postedAt) ? Date.now() - postedAt <= 24 * 60 * 60 * 1000 : item.date === (todayStr || localToday());
      if (!within24h) { showToast("Khoản này ghi đã quá 24 giờ — không huỷ được, dùng Điều chỉnh giảm.", "error"); return; }
    }
    if (!(await askConfirm(`Huỷ giao dịch "${item.label}" ${fmtM(item.amount)} (${fmtDate(item.date)})? Dòng này vẫn hiện màu hồng trong bảng và không tính vào số dư.`, "Huỷ giao dịch"))) return;
    const { error } = await supabase.from("folio_items").update({ voided: true }).eq("id", id);
    if (error) { showToast("Huỷ giao dịch không thành công: " + error.message, "error"); return; }
    setFolioItems((prev) => prev.map((f) => (f.id === id ? { ...f, voided: true } : f)));
    // FOLIOFIX A1: huỷ khoản thanh toán thì trừ lại tiền đã thu — neu
    // khong, số còn nợ ở tiêu đề/tổng kết/danh sách đều sai theo.
    // Patch lỗi thì hoàn lại voided: false như submitPayment đã làm.
    if (item.kind === "payment") {
      const ok = await patchReservation(detail.id, { paidAmount: detail.paidAmount - item.amount });
      if (!ok) {
        await supabase.from("folio_items").update({ voided: false }).eq("id", id);
        setFolioItems((prev) => prev.map((f) => (f.id === id ? { ...f, voided: false } : f)));
        showToast("Huỷ giao dịch không thành công (không trừ được tiền đã thu) — đã hoàn lại dòng này.", "error");
        return;
      }
    }
    showToast("Đã huỷ giao dịch (vẫn hiện trong bảng, không tính vào số dư).");
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "transaction_voided", entityType: "reservation", entityId: detail.id,
      summary: `Huỷ giao dịch ${fmtM(item.amount)} "${item.label}" — ${detail.guestName}`,
      details: { reservationId: detail.id, folioItemId: id, label: item.label, amount: item.amount },
    });
  }
  // Sua ngay dich vu (FOLIOTAB1, kieu Cloudbeds): doi ngay ap dung cua 1 dong,
  // khong doi ngay gio tao. Dong da huy / da xuat hoa don khong sua duoc.
  async function saveServiceDate(itemId: string, newDate: string) {
    if (!detail) return;
    const item = folioItems.find((f) => f.id === itemId);
    if (!item || !newDate || newDate === item.date) return;
    // NIGHTAUDIT1 — ngay dem phong gan voi ngay o, khong doi duoc; giao
    // dich thuoc ngay da chot kiem dem (cu hay moi) cung khong doi duoc.
    if (isTransferItem(item)) { showToast("Dòng chuyển tiền tách kỳ không sửa ngày dịch vụ được — ngày của cặp chuyển tiền phải khớp nhau.", "error"); return; }
    if (item.kind === "room") { showToast("Ngày đêm phòng gắn với ngày ở, không đổi được.", "error"); return; }
    if (isDateClosed(item.date) || isDateClosed(newDate)) { showToast("Không sửa ngày dịch vụ của giao dịch thuộc ngày đã chốt kiểm đêm.", "error"); return; }
    const { error } = await supabase.from("folio_items").update({ date: newDate }).eq("id", itemId);
    if (error) { showToast("Sửa ngày dịch vụ không thành công: " + error.message, "error"); return; }
    setFolioItems((prev) => prev.map((f) => (f.id === itemId ? { ...f, date: newDate } : f)));
    showToast("Đã sửa ngày dịch vụ.");
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "folio_date_edited", entityType: "reservation", entityId: detail.id,
      summary: `Sửa ngày dịch vụ "${item.label}" ${fmtDate(item.date)} → ${fmtDate(newDate)} — ${detail.guestName}`,
      details: { reservationId: detail.id, folioItemId: itemId, from: item.date, to: newDate },
    });
  }
  // Menu ⋮ tung dong folio: dat co dinh theo nut bam (kieu DatePicker) de khong
  // bi khung cuon ngang cua bang cat mat.
  function openRowMenu(e: { currentTarget: EventTarget & HTMLElement }, r: FolioRow) {
    const rect = e.currentTarget.getBoundingClientRect();
    const w = 256;
    const h = 220;
    const x = Math.max(8, Math.min(rect.right - w, window.innerWidth - w - 8));
    const y = rect.bottom + 4 + h > window.innerHeight ? Math.max(8, rect.top - h - 4) : rect.bottom + 4;
    setEditDateVal(r.serviceDate);
    setRowMenuDate(false);
    setRowMenu({ row: r, x, y });
  }

  async function addFolio() {
    if (!detail) return;
    // FOLIOFIX C9: chỉ admin được đổi cấu trúc folio (thêm/đổi tên/xoá).
    if (role !== "admin") { showToast("Chỉ admin mới được thêm folio.", "error"); return; }
    const name = newFolioName.trim();
    if (!name) { showToast("Nhập tên folio trước đã.", "error"); return; }
    let base = folios;
    if (base.length === 0) {
      const f1: Folio = { id: `fo-${Date.now()}`, reservationId: detail.id, name: "Folio 1" };
      const { error } = await supabase.from("folios").insert({ id: f1.id, reservation_id: f1.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, name: f1.name });
      if (error) { showToast("Tạo Folio 1 không thành công: " + error.message, "error"); return; }
      // FOLIOFIX C6: gán dòng cũ lỗi thì xoá folio vừa tạo (không thì
      // dòng folio_id = null biến mất khỏi mọi tab).
      const { error: assignErr } = await supabase.from("folio_items").update({ folio_id: f1.id }).eq("reservation_id", detail.id).is("folio_id", null);
      if (assignErr) {
        await supabase.from("folios").delete().eq("id", f1.id);
        showToast("Tạo Folio 1 không thành công (không gán được dòng cũ): " + assignErr.message, "error");
        return;
      }
      setFolioItems((prev) => prev.map((f) => (f.reservationId === detail.id && !f.folioId ? { ...f, folioId: f1.id } : f)));
      base = [f1];
      setFolios(base);
    }
    const nf: Folio = { id: `fo-${Date.now()}-n`, reservationId: detail.id, name };
    const { error } = await supabase.from("folios").insert({ id: nf.id, reservation_id: nf.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, name: nf.name });
    if (error) { showToast("Thêm folio không thành công: " + error.message, "error"); return; }
    setFolios([...base, nf]);
    setFolioId(nf.id);
    setNewFolioName("");
    showToast(`Đã thêm folio "${name}".`);
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "folio_updated", entityType: "reservation", entityId: detail.id,
      summary: `Thêm folio "${name}" — ${detail.guestName}`,
      details: { reservationId: detail.id, folioId: nf.id, folioName: name },
    });
  }

  async function saveRenameFolio() {
    if (!detail || !renameId) return;
    // FOLIOFIX C9: chỉ admin được đổi cấu trúc folio (thêm/đổi tên/xoá).
    if (role !== "admin") { showToast("Chỉ admin mới được đổi tên folio.", "error"); return; }
    const name = renameName.trim();
    if (!name) { showToast("Tên folio không được trống.", "error"); return; }
    const { error } = await supabase.from("folios").update({ name }).eq("id", renameId);
    if (error) { showToast("Đổi tên folio không thành công: " + error.message, "error"); return; }
    setFolios((prev) => prev.map((f) => (f.id === renameId ? { ...f, name } : f)));
    setRenameId("");
    showToast(`Đã đổi tên folio thành "${name}".`);
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "folio_updated", entityType: "reservation", entityId: detail.id,
      summary: `Đổi tên folio thành "${name}" — ${detail.guestName}`,
      details: { reservationId: detail.id, folioId: renameId, folioName: name },
    });
  }

  async function deleteFolio(id: string) {
    if (!detail) return;
    // FOLIOFIX C9: chỉ admin được đổi cấu trúc folio (thêm/đổi tên/xoá).
    if (role !== "admin") { showToast("Chỉ admin mới được xoá folio.", "error"); return; }
    if (folios.length <= 1) { showToast("Phải còn ít nhất 1 folio.", "error"); return; }
    // FOLIOFIX C5: chỉ tính dòng chưa huỷ — folio toàn dòng đã huỷ thì xoá được.
    if (folioItemsOf(id).filter((f) => !f.voided).length > 0 || roomNights.some((n) => roomChargeFolioId(detailExtras, n.date, roomFolioId) === id)) { showToast("Folio này còn giao dịch — chuyển hết sang folio khác trước rồi mới xoá.", "error"); return; } // CASE37FIX-20261215
    const name = folioName(id);
    if (!(await askConfirm(`Xoá folio "${name}"? Chỉ xoá được khi folio trống.`, "Xoá folio"))) return;
    const { error } = await supabase.from("folios").delete().eq("id", id);
    if (error) { showToast("Xoá folio không thành công: " + error.message, "error"); return; }
    setFolios((prev) => prev.filter((f) => f.id !== id));
    if (folioId === id) setFolioId(folios.find((f) => f.id !== id)?.id ?? "default");
    showToast(`Đã xoá folio "${name}".`);
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "folio_updated", entityType: "reservation", entityId: detail.id,
      summary: `Xoá folio "${name}" — ${detail.guestName}`,
      details: { reservationId: detail.id, folioId: id, folioName: name },
    });
  }

  async function moveFolioItems(ids: string[], destId: string) { // CASE37FIX-20261215
    if (!detail || ids.length === 0) return;
    const dest = destId === "default" ? null : destId;
    // Dem phong cho ghi chua co dong that: tao dong kind=room posted_at=null
    // o folio dich (pending_moves=1) roi moi chuyen cac dong con lai.
    const virtualRoomIds = ids.filter((id) => id === pendingRoomChargeId(detail.id, id.slice(-10)) && !folioItems.some((f) => f.id === id));
    const virtualDates = virtualRoomIds.map((id) => id.slice(-10));
    const invoicedVirtual = virtualDates.filter((date) => invoices.some((inv) => inv.kind === "invoice" && inv.status !== "voided" && inv.lines.some((l) => l.type === "Tiền phòng" && l.serviceDate === date)));
    if (invoicedVirtual.length > 0) showToast(`${invoicedVirtual.length} đêm tiền phòng đã xuất hoá đơn nên không chuyển được — huỷ hoá đơn trước đã.`, "error");
    const movableVirtualDates = virtualDates.filter((date) => !invoicedVirtual.includes(date));
    const insertedRoomItems: FolioItem[] = [];
    if (movableVirtualDates.length > 0) {
      const rows = movableVirtualDates.map((date) => {
        const night = roomNights.find((n) => n.date === date);
        const item: FolioItem = { id: pendingRoomChargeId(detail.id, date), reservationId: detail.id, date, label: `Tiền phòng — đêm ${fmtDate(date)}${detail.roomNumbers.length > 1 ? ` (${detail.roomNumbers.length} phòng)` : ""}`, amount: night?.price ?? 0, kind: "room", quantity: 1, folioId: dest, pendingMoves: date >= (todayStr || localToday()) ? 1 : 0, createdAt: new Date().toISOString() };
        insertedRoomItems.push(item);
        return { id: item.id, reservation_id: detail.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, date, label: item.label, amount: item.amount, quantity: 1, kind: "room", folio_id: dest, pending_moves: item.pendingMoves ?? 0 };
      });
      const { error } = await supabase.from("folio_items").insert(rows);
      if (error) { showToast("Chuyển tiền phòng không thành công: " + error.message, "error"); return; }
      setFolioItems((prev) => [...prev, ...insertedRoomItems]);
    }
    ids = ids.filter((id) => !virtualRoomIds.includes(id));
    if (ids.length === 0) {
      if (insertedRoomItems.length > 0) {
        showToast(`Đã chuyển ${insertedRoomItems.length} dòng sang ${folioName(destId)}.`);
        await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "folio_updated", entityType: "reservation", entityId: detail.id, summary: `Chuyển ${insertedRoomItems.length} giao dịch sang ${folioName(destId)} — ${detail.guestName}`, details: { reservationId: detail.id, folioItemIds: insertedRoomItems.map((f) => f.id), toFolioId: destId } });
      }
      return;
    }
    // FOLIOFIX C2: dòng đã xuất hoá đơn không chuyển được (khoa theo hoa don).
    // SPLITFIX1 (S10): dong chuyen tien tach ky cung khong chuyen folio.
    const transferBlocked = ids.filter((id) => { const f = folioItems.find((x) => x.id === id); return f ? isTransferItem(f) : false; });
    if (transferBlocked.length > 0) showToast(`${transferBlocked.length} dòng chuyển tiền tách kỳ không chuyển folio được — cặp chuyển tiền phải ở nguyên folio để đối chiếu.`, "error");
    const blocked = ids.filter((id) => folioItems.find((f) => f.id === id)?.invoiceId);
    const movable = ids.filter((id) => !folioItems.find((f) => f.id === id)?.invoiceId && !transferBlocked.includes(id));
    if (blocked.length > 0) showToast(`${blocked.length} dòng đã xuất hoá đơn nên không chuyển được — huỷ hoá đơn trước đã.`, "error");
    if (movable.length === 0) return;
    // FOLIOFIX2 C7: dong cho ghi chi chuyen duoc 1 lan (Cloudbeds); dong
    // posted chuyen bao nhieu lan cung duoc. Trang thai lay dung nhu bang
    // folio (pending = chua co postedAt va ngay dich vu > ngay lam viec).
    const rowById = new Map(folioRowsAll.filter((r) => r.itemId).map((r) => [r.itemId as string, r]));
    const pendingBlocked = movable.filter((id) => { const r = rowById.get(id); return r?.status === "pending" && (r.pendingMoves ?? 0) >= 1; });
    const pendingMovable = movable.filter((id) => { const r = rowById.get(id); return r?.status === "pending" && (r.pendingMoves ?? 0) < 1; });
    const postedMovable = movable.filter((id) => rowById.get(id)?.status !== "pending");
    if (pendingBlocked.length > 0) showToast(`${pendingBlocked.length} dòng chờ ghi đã chuyển 1 lần rồi nên không chuyển tiếp được — đợi kiểm đêm ghi xong rồi chuyển tiếp.`, "error");
    const toMove = [...postedMovable, ...pendingMovable];
    if (toMove.length === 0) return;
    // Dong pending: dong cho ghi nao cung dang o 0 lan (vi < 1 moi duoc
    // chuyen) nen tang chung len 1 trong 1 cau; lam truoc de loi thi chua
    // co dong nao bi chuyen.
    if (pendingMovable.length > 0) {
      const { error: pendErr } = await supabase.from("folio_items").update({ folio_id: dest, pending_moves: 1 }).in("id", pendingMovable);
      if (pendErr) { showToast("Chuyển giao dịch không thành công: " + pendErr.message, "error"); return; }
    }
    if (postedMovable.length > 0) {
      const { error } = await supabase.from("folio_items").update({ folio_id: dest }).in("id", postedMovable);
      if (error) { showToast("Chuyển giao dịch không thành công: " + error.message, "error"); return; }
    }
    setFolioItems((prev) => prev.map((f) => (toMove.includes(f.id) ? { ...f, folioId: dest ?? undefined, pendingMoves: pendingMovable.includes(f.id) ? 1 : f.pendingMoves } : f)));
    showToast(`Đã chuyển ${toMove.length + insertedRoomItems.length} dòng sang ${folioName(destId)}.`); // CASE37FIX-20261215
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "folio_updated", entityType: "reservation", entityId: detail.id,
      summary: `Chuyển ${toMove.length + insertedRoomItems.length} giao dịch sang ${folioName(destId)} — ${detail.guestName}`, // CASE37FIX-20261215
      details: { reservationId: detail.id, folioItemIds: [...toMove, ...insertedRoomItems.map((f) => f.id)], toFolioId: destId }, // CASE37FIX-20261215
    });
  }
  async function moveSelectedFolios() {
    if (!detail || moveSel.length === 0) return;
    const destId = moveTo || folioList.find((f) => f.id !== folioId)?.id || "";
    if (!destId) return;
    await moveFolioItems(moveSel, destId);
    setMoveSel([]);
    setMoveTo("");
  }

  // ---------- bang giao dich folio (FOLIO1) ----------
  type FolioRow = {
    key: string; serviceDate: string; name: string; room: string; type: string; notes: string;
    qty: number; debit: number; credit: number; unpriced: boolean;
    status: "posted" | "pending"; voided: boolean;
    kind: "room" | "service" | "room_revenue" | "payment" | "refund" | "adjustment" | "transfer";
    itemId?: string;
    createdAt?: string;
    invoiceId?: string;
    method?: string; // FOLIOFIX C1: hinh thuc thu tien — de nut Huỷ mờ đúng khi thanh toán thẻ/chuyển khoản
    pendingMoves?: number; // FOLIOFIX2 C7: so lan dong cho ghi da chuyen folio
    transferId?: string; // SPLITFIX1: cap dong chuyen tien tach ky
    folioId?: string; // CASE36FIX-20261215: folio cua dong de loc hoa don
  };
  const folioRowType = (f: FolioItem) =>
    f.kind === "room" ? "Tiền phòng" : f.kind === "room_revenue" ? "Doanh thu phòng" : f.kind === "payment" ? "Thanh toán" : f.kind === "refund" ? "Hoàn tiền" : f.kind === "adjustment" ? "Điều chỉnh" : "Dịch vụ";
  // Dong tien phong da ghi (NIGHTAUDIT1): dem nao da co dong luu that
  // (kind room) thi hien dong luu that (co menu ⋮), dem chua ghi thi hien
  // dong tinh ra nhu cu. Dong da huy thi bo qua — hien lai dong tinh ra.
  const storedRoomByDate = new Map<string, FolioItem>();
  for (const f of detailExtras) {
    if (f.kind === "room" && !f.voided && !storedRoomByDate.has(f.date)) storedRoomByDate.set(f.date, f);
  }
  const roomRowName = (date: string) => `Tiền phòng — đêm ${fmtDate(date)}${(detail?.roomNumbers.length ?? 0) > 1 ? ` (${detail?.roomNumbers.length} phòng)` : ""}`;
  const roomInvoiceId = (date: string, itemId?: string) => invoices.find((inv) => inv.kind === "invoice" && inv.status !== "voided" && inv.lines.some((l) => (itemId && l.folioItemId === itemId) || (!l.folioItemId && l.type === "Tiền phòng" && l.serviceDate === date)))?.id; // CASE37FIX-20261215
  const storedRoomRow = (f: FolioItem): FolioRow => ({ // CASE37FIX-20261215
    key: f.id,
    serviceDate: f.date,
    name: f.label,
    room: detail?.roomNumbers.join(", ") ?? "",
    type: "Tiền phòng",
    notes: f.note ?? "",
    qty: f.quantity ?? 1,
    debit: f.postedAt ? f.amount : (roomNights.find((n) => n.date === f.date)?.price ?? f.amount),
    credit: 0,
    unpriced: false,
    status: (f.postedAt || f.date < (todayStr || localToday()) ? "posted" : "pending") as "posted" | "pending",
    voided: false,
    kind: "room" as const,
    itemId: f.id,
    createdAt: f.createdAt ?? undefined,
    invoiceId: f.invoiceId ?? roomInvoiceId(f.date, f.id),
    pendingMoves: f.pendingMoves ?? 0,
    folioId: f.folioId ?? roomFolioId,
  });
  const roomRows: FolioRow[] = [ // CASE37FIX-20261215
    ...(isTerminal ? [...storedRoomByDate.values()].filter((f) => !!f.postedAt && (f.folioId ?? roomFolioId) === folioId).map((f) => storedRoomRow(f)) : []),
    ...(isTerminal ? [] : roomNights.filter((n) => roomChargeFolioId(detailExtras, n.date, roomFolioId) === folioId).map((n) => {
      const stored = storedRoomByDate.get(n.date);
      if (stored) return storedRoomRow(stored);
      const virtualId = detail ? pendingRoomChargeId(detail.id, n.date) : `room-${n.date}`;
      return {
        key: `room-${n.date}`,
        serviceDate: n.date,
        name: roomRowName(n.date),
        room: detail?.roomNumbers.join(", ") ?? "",
        type: "Tiền phòng",
        notes: "",
        qty: 1,
        debit: n.price ?? 0,
        credit: 0,
        unpriced: n.price === null,
        status: (n.date >= (todayStr || localToday()) ? "pending" : "posted") as "posted" | "pending",
        voided: false,
        kind: "room" as const,
        itemId: virtualId,
        invoiceId: roomInvoiceId(n.date, virtualId),
        pendingMoves: 0,
        folioId,
      };
    })),
    ...(isTerminal ? [] : [...storedRoomByDate.values()]
      .filter((f) => !roomNights.some((n) => n.date === f.date) && (f.folioId ?? roomFolioId) === folioId)
      .map((f) => storedRoomRow(f))),
  ];
  // Dong room luu that hien o roomRows ben tren, khong lap lai o day.
  const itemRows: FolioRow[] = folioItemsOf(folioId).filter((f) => f.kind !== "room").map((f) => ({
    key: f.id,
    serviceDate: f.date,
    name: f.label,
    room: detail?.roomNumbers.join(", ") ?? "",
    type: folioRowType(f),
    notes: f.note ?? "",
    qty: f.quantity ?? 1,
    debit: f.kind === "service" || f.kind === "room_revenue" || f.kind === "adjustment" ? f.amount : 0,
    credit: f.kind === "payment" || f.kind === "refund" ? f.amount : 0,
    unpriced: false,
    // NIGHTAUDIT1: da ghi so thi posted; chua co business date thi giu
    // luat cu (ngay dich vu <= hom nay = posted).
    status: (f.postedAt ? "posted" : f.date <= (businessDate ?? (todayStr || localToday())) ? "posted" : "pending") as "posted" | "pending",
    voided: f.voided ?? false,
    kind: (f.kind ?? "service") as "service" | "room_revenue" | "payment" | "refund" | "adjustment",
    itemId: f.id,
    createdAt: f.createdAt ?? undefined,
    invoiceId: f.invoiceId ?? undefined,
    method: f.method ?? undefined,
    pendingMoves: f.pendingMoves ?? 0,
    transferId: f.transferId ?? undefined,
    folioId: f.folioId ?? roomFolioId, // CASE37FIX-20261215
  }));
  const arRows: FolioRow[] = arEntries.filter((a) => (a.folioId ?? roomFolioId) === folioId).map((a) => ({ // CASE40FIX3-20261215
    key: `ar-${a.id}`,
    serviceDate: a.createdAt ? localDateOf(a.createdAt) : (todayStr || localToday()),
    name: a.debtorType === "guest" ? `Chuyển sang phải thu (khách bỏ đi${a.folioName ? ` · ${a.folioName}` : ""})` : "Chuyển sang phải thu (kênh)",
    room: detail?.roomNumbers.join(", ") ?? "",
    type: "Chuyển phải thu",
    notes: "",
    qty: 1,
    debit: 0,
    credit: a.amount,
    unpriced: false,
    status: "posted" as const,
    voided: false,
    kind: "transfer" as const,
    itemId: undefined,
    createdAt: a.createdAt,
  }));
  const folioRowsAll = [...roomRows, ...itemRows, ...arRows].sort((a, b) => (a.serviceDate < b.serviceDate ? -1 : a.serviceDate > b.serviceDate ? 1 : a.key < b.key ? -1 : 1));
  const folioRows = folioRowsAll.filter((r) => {
    if (fApplied.from && r.serviceDate < fApplied.from) return false;
    if (fApplied.to && r.serviceDate > fApplied.to) return false;
    if (fApplied.tx === "posted" && r.status !== "posted") return false;
    if (fApplied.tx === "pending" && r.status !== "pending") return false;
    if (!fApplied.audit && r.voided) return false;
    if (fApplied.text) {
      const q = fApplied.text.trim().toLowerCase();
      if (!`${r.name} ${r.notes} ${r.type}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });
  const folioDebitTotal = folioRows.filter((r) => !r.voided).reduce((a, r) => a + r.debit, 0);
  const folioCreditTotal = folioRows.filter((r) => !r.voided).reduce((a, r) => a + r.credit, 0);
  const folioGroups: { label: string; rows: FolioRow[] }[] =
    fApplied.group === "date"
      ? Array.from(new Set(folioRows.map((r) => r.serviceDate))).map((d) => ({ label: fmtDate(d), rows: folioRows.filter((r) => r.serviceDate === d) }))
      : fApplied.group === "type"
        ? Array.from(new Set(folioRows.map((r) => r.type))).map((t) => ({ label: t, rows: folioRows.filter((r) => r.type === t) }))
        : [{ label: "", rows: folioRows }];

  // ---------- hoa don (CASE36FIX-20261215): xuat theo tung folio ----------
  // Chi tinh hoa don con hieu luc (hoa don thuong, chua huy) — hoa don da huy thi
  // cac dong duoc mo khoa de xuat lai, phieu dieu chinh khong khoa dong nao.
  const liveInvoices = invoices.filter((inv) => inv.kind === "invoice" && inv.status !== "voided");
  const invoicedItemIds = new Set(liveInvoices.flatMap((inv) => inv.lines.map((l) => l.folioItemId).filter((x): x is string => !!x)));
  const invoicedRoomDates = new Set(liveInvoices.flatMap((inv) => inv.lines.filter((l) => !l.folioItemId && l.type === "Tiền phòng").map((l) => l.serviceDate)));
  const invoiceableAll: FolioRow[] = [
    // NIGHTAUDIT1: dem da ghi thi xuat theo dong luu that (khoa dong do
    // bang invoice_id); dem chua ghi thi xuat theo dong tinh ra nhu cu.
    ...roomNights.filter((n) => isTerminal ? !!storedRoomByDate.get(n.date)?.postedAt : (n.price !== null || storedRoomByDate.has(n.date))).map((n) => {
      const stored = storedRoomByDate.get(n.date);
      return {
        key: stored ? stored.id : `room-${n.date}`,
        serviceDate: n.date,
        name: stored ? stored.label : roomRowName(n.date),
        room: detail?.roomNumbers.join(", ") ?? "",
        type: "Tiền phòng",
        notes: "",
        qty: 1,
        debit: stored?.postedAt ? stored.amount : (n.price ?? 0), // CASE37FIX-20261215
        credit: 0,
        unpriced: false,
        // FIN3: trang thai that nhu bang folio — dem chua toi la pending.
        status: (n.date >= (todayStr || localToday()) ? "pending" : "posted") as "posted" | "pending",
        voided: false,
        kind: "room" as const,
        itemId: stored ? stored.id : (detail ? pendingRoomChargeId(detail.id, n.date) : undefined), // CASE37FIX-20261215
        folioId: roomChargeFolioId(detailExtras, n.date, roomFolioId), // CASE37FIX-20261215
      };
    }),
    ...detailExtras.filter((f) => !f.voided && !f.method && (f.kind === "service" || f.kind === "room_revenue" || f.kind === "adjustment")).map((f) => ({
      key: f.id,
      serviceDate: f.date,
      name: f.label,
      room: detail?.roomNumbers.join(", ") ?? "",
      type: folioRowType(f),
      notes: f.note ?? "",
      qty: f.quantity ?? 1,
      debit: f.amount,
      credit: 0,
      unpriced: false,
      // FIN3: trang thai that nhu bang folio — da chot hoac co postedAt la posted.
      status: (f.postedAt ? "posted" : f.date <= (businessDate ?? (todayStr || localToday())) ? "posted" : "pending") as "posted" | "pending",
      voided: false,
      kind: (f.kind ?? "service") as "service" | "room_revenue" | "adjustment",
      itemId: f.id,
      folioId: f.folioId ?? roomFolioId,
    })),
  ].filter((r) => (r.itemId ? !invoicedItemIds.has(r.itemId) : !invoicedRoomDates.has(r.serviceDate)));
  // CASE36FIX-20261215: chi dong cua folio dang chon trong ngan hoa don.
  const invoiceFolioId = folioList.some((f) => f.id === invFolioId) ? invFolioId : folioId;
  const invoiceableFolioRows = invoiceableAll.filter((r) => (r.folioId ?? roomFolioId) === invoiceFolioId);
  // FIN3: tat "Allow invoicing pending transactions" thi an dong cho ghi.
  const invoiceableRows: FolioRow[] = allowPending ? invoiceableFolioRows : invoiceableFolioRows.filter((r) => r.status === "posted");
  const hiddenPendingCount = invoiceableFolioRows.length - invoiceableRows.length;
  const invoiceFolioLabel = (inv: Invoice) => {
    const names = Array.from(new Set(inv.lines.map((l) => l.folioName).filter((x): x is string => !!x)));
    if (names.length > 0) return names.join(" + ");
    const ids = Array.from(new Set(inv.lines.map((l) => {
      if (l.folioId) return l.folioId;
      const item = l.folioItemId ? detailExtras.find((f) => f.id === l.folioItemId) : undefined;
      return item ? (item.folioId ?? roomFolioId) : roomFolioId;
    })));
    return ids.length === 1 ? folioName(ids[0]) : "Cả đơn";
  };
  // CASE37FIX2-20261215: tien thu/hoan/huy khoan thu cua folio phan bo
  // vao hoa don cu truoc; chua co tien phan bo thi hoa don tung phan
  // giu nut danh dau tay A3.
  const invoicePaymentStates = allocateInvoicePayments({
    invoices,
    items: detailExtras,
    folioIds: folioList.map((f) => f.id),
    firstFolioId: roomFolioId,
  });
  const invoiceSyncKey = liveInvoices.map((inv) => {
    const state = invoicePaymentStates.get(inv.id);
    return state?.autoAllocated ? `${inv.id}:${state.allocatedPaid}:${state.status}` : `${inv.id}:manual`;
  }).join("|");
  const invoiceSyncAttemptRef = useRef("");
  useEffect(() => {
    if (!detail || invoiceSyncAttemptRef.current === invoiceSyncKey) return;
    const updates = liveInvoices.flatMap((inv) => {
      const state = invoicePaymentStates.get(inv.id);
      if (!state?.autoAllocated) return [];
      const lines = invoiceLinesWithPaymentSyncMarker(inv, state.folioId, folioName(state.folioId), state.allocatedPaid > 1);
      if (Math.abs(inv.paidAmount - state.allocatedPaid) <= 1 && inv.status === state.status && invoiceHasPaymentSyncMarker(inv) === (state.allocatedPaid > 1)) return [];
      return [{ inv, state, lines }];
    });
    if (updates.length === 0) return;
    invoiceSyncAttemptRef.current = invoiceSyncKey;
    void (async () => {
      for (const { inv, state, lines } of updates) {
        const { error } = await supabase.from("invoices").update({ status: state.status, paid_amount: state.allocatedPaid, lines }).eq("id", inv.id);
        if (error) { showToast(`Đồng bộ thanh toán hoá đơn ${inv.number} không thành công: ${error.message}`, "error"); return; }
      }
      setInvoices((prev) => prev.map((inv) => {
        const state = invoicePaymentStates.get(inv.id);
        return state?.autoAllocated ? { ...inv, status: state.status, paidAmount: state.allocatedPaid, lines: invoiceLinesWithPaymentSyncMarker(inv, state.folioId, folioName(state.folioId), state.allocatedPaid > 1) } : inv;
      }));
    })();
    // invoicePaymentStates tinh lai moi render; invoiceSyncKey la khoa on dinh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id, invoiceSyncKey]);
  const unpricedNights = roomNights.filter((n) => n.price === null).length;
  // FIN2 — VAT cua cac dong dang chon (phong: tung dem duoc chon; dich vu:
  // dong duoc chon). VAT10 cong vao tong hoa don; VAT8 chi tach dong.
  const invSelectedRows = invoiceableRows.filter((r) => invSel.includes(r.key));
  const invVat = detail
    ? computeInvoiceVat({
        booking: detail,
        selectedRoomNights: roomNights.filter((n) => invSelectedRows.some((r) => r.type === "Tiền phòng" && r.serviceDate === n.date)),
        selectedItems: detailExtras.filter((f) => invSelectedRows.some((r) => r.itemId === f.id)),
      })
    : { vat8: 0, vat10: 0 };
  const invSelTotal = invoiceableRows.filter((r) => invSel.includes(r.key)).reduce((a, r) => a + r.debit - r.credit, 0) + invVat.vat10;
  const latestInvoice = invoices.find((inv) => inv.kind === "invoice" && inv.status !== "voided");

  function saveDrawer() {
    if (drawer === "pay") void submitPayment();
    else if (drawer === "refund") void submitRefund();
    else if (drawer === "adjust") void submitAdjust();
    else if (drawer === "revenue") void submitRoomRevenue();
    else if (drawer === "service") void submitService(); // CASE31FIX2-20261214
    else if (drawer === "invoice") void submitInvoice();
  }

  // Dong drawer bang Esc (kieu Cloudbeds: Cancel dong ma khong luu gi).
  useEffect(() => {
    if (drawer === "") return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawer(""); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  // Dong bo ngay ghi theo ngay lam viec khi mo ngan truoc luc businessDate tai xong.
  useEffect(() => {
    if (businessDate && drawer && drawer !== "invoice" && dDate && dDate < businessDate) setDDate(businessDate);
  }, [businessDate, drawer, dDate]);

  // ---------- ghi chu (mau BookingPopup) ----------
  // CASE9FIX-20261213: sua yeu cau dac biet ngay tren banner, dong bo moi noi doc note.
  async function saveSpecialRequest() {
    if (!detail) return;
    const value = specialRequestText(reqDraft);
    setReqSaving(true);
    const { error } = await supabase.from("reservations").update({ note: value || null }).eq("id", detail.id).eq("hotel_id", HOTEL_ID);
    setReqSaving(false);
    if (error) { showToast("Lưu yêu cầu đặc biệt không thành công: " + error.message, "error"); return; }
    setReservations((prev) => prev.map((r) => (r.id === detail.id ? { ...r, note: value || undefined } : r)));
    setReqEditing(false);
    showToast("Đã lưu yêu cầu đặc biệt.", "success");
  }

  // CASE23FIX-20261213 — duyệt trả muộn: phí ghi dòng dịch vụ Folio (VAT10),
  // không đổi ngày đi/tồn; miễn phí/không duyệt thì huỷ dòng phí chưa xuất hoá đơn.
  async function saveLateCheckout(status: LateCheckoutStatus) {
    if (!detail || lateBusy) return;
    // CASE23FIX2-20261213 — tải chính sách mới nhất trước khi duyệt, tránh
    // ô phí còn 0 do trang mở trước lúc lưu Policies.
    const { data: freshHotel, error: freshErr } = await supabase.from("hotels").select("check_out_time, profile").eq("id", HOTEL_ID).single();
    if (freshErr || !freshHotel) { showToast("Không tải được chính sách trả muộn mới nhất — chưa lưu, hãy thử lại.", "error"); return; }
    const freshPolicy = lateCheckoutPolicyFromHotel(freshHotel);
    setLatePolicy(freshPolicy);
    const time = lateTimeDraft || freshPolicy.lateTime;
    if (time <= freshPolicy.standardTime) { showToast(`Giờ trả muộn phải sau giờ trả chuẩn ${freshPolicy.standardTime}.`, "error"); return; }
    if (freshPolicy.offered && time > freshPolicy.lateTime) { showToast(`Giờ trả muộn tối đa theo chính sách là ${freshPolicy.lateTime}. Muộn hơn thì gia hạn thêm đêm.`, "error"); return; }
    const policyFee = lateCheckoutFee(freshPolicy, detail);
    const draftFee = Math.max(0, Math.round(Number(lateFeeDraft) || 0));
    if (status === "approved" && draftFee <= 0 && policyFee > 0) { setLateFeeDraft(String(policyFee)); showToast(`Phí trả muộn vừa được cập nhật theo chính sách mới nhất: ${fmtM(policyFee)}. Kiểm tra rồi bấm Duyệt có phí lại, hoặc bấm Duyệt miễn phí.`, "error"); return; }
    const fee = status === "approved" ? draftFee : 0;
    const conflict = lateCheckoutConflictText(detail, reservations);
    if ((status === "approved" || status === "free") && conflict) {
      const ok = await askConfirm(`⚠ Xung đột khách đến cùng phòng: ${conflict}.\nKhách trả muộn tới ${time} có thể làm khách mới chưa có phòng. Vẫn duyệt?`, "Vẫn duyệt trả muộn");
      if (!ok) return;
    }
    const oldItem = detail.lateCheckoutFolioItemId ? folioItems.find((f) => f.id === detail.lateCheckoutFolioItemId && !f.voided) : undefined;
    if (oldItem?.invoiceId) { showToast("Phí trả muộn đã xuất hoá đơn — huỷ hoá đơn trước khi đổi duyệt/miễn phí.", "error"); return; }
    setLateBusy(true);
    try {
      let newItem: FolioItem | null = null;
      if (oldItem) {
        const { error } = await supabase.from("folio_items").update({ voided: true }).eq("id", oldItem.id).is("invoice_id", null);
        if (error) { showToast("Không huỷ được dòng phí trả muộn cũ: " + error.message, "error"); return; }
      }
      if (status === "approved" && fee > 0) {
        const taxTables = await loadTaxTables(HOTEL_ID);
        const vat = serviceVatForNewLine(fee, "late_checkout", taxTables.taxes, taxTables.productAssignments);
        newItem = { id: crypto.randomUUID(), reservationId: detail.id, date: detail.checkOut, label: `Trả phòng muộn — tới ${time}`, amount: fee, kind: "service", note: lateCheckoutChannelWarning(detail) || undefined, quantity: 1, createdAt: new Date().toISOString(), folioId: null, taxAmount: vat.taxAmount, taxCode: vat.taxCode ?? undefined };
        const { error } = await supabase.from("folio_items").insert({ id: newItem.id, reservation_id: detail.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, date: newItem.date, label: newItem.label, amount: fee, note: newItem.note ?? null, quantity: 1, kind: "service", folio_id: null, tax_amount: vat.taxAmount, tax_code: vat.taxCode });
        if (error) { showToast("Ghi phí trả muộn vào Folio không thành công: " + error.message, "error"); return; }
      }
      const patch = { late_checkout_status: status, late_checkout_time: time, late_checkout_fee: fee, late_checkout_folio_item_id: newItem?.id ?? null };
      const { error } = await supabase.from("reservations").update(patch).eq("id", detail.id).eq("hotel_id", HOTEL_ID);
      if (error) {
        if (newItem) await supabase.from("folio_items").delete().eq("id", newItem.id);
        showToast("Lưu trả phòng muộn không thành công (đã chạy SQL CASE23FIX chưa?): " + error.message, "error");
        return;
      }
      setFolioItems((prev) => [...prev.map((f) => oldItem && f.id === oldItem.id ? { ...f, voided: true } : f), ...(newItem ? [newItem] : [])]);
      setReservations((prev) => prev.map((r) => r.id === detail.id ? { ...r, lateCheckoutStatus: status, lateCheckoutTime: time, lateCheckoutFee: fee, lateCheckoutFolioItemId: newItem?.id ?? null } : r));
      showToast(status === "requested" ? "Đã ghi yêu cầu trả phòng muộn." : status === "approved" ? `Đã duyệt trả muộn tới ${time}, phí ${fmtM(fee)} đã ghi Folio.` : status === "free" ? `Đã duyệt trả muộn miễn phí tới ${time}.` : "Đã ghi không duyệt trả phòng muộn.", "success");
      await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_updated", entityType: "reservation", entityId: detail.id, summary: `Trả phòng muộn ${status} tới ${time} — ${detail.guestName}`, details: { reservationId: detail.id, lateCheckoutStatus: status, lateCheckoutTime: time, lateCheckoutFee: fee } });
    } finally { setLateBusy(false); }
  }
  async function addNote() {
    if (!detail || !noteBody.trim()) return;
    const { data: userData } = await supabase.auth.getUser();
    const author = userData.user?.email ?? "Lễ tân";
    const { data, error } = await supabase
      .from("reservation_notes")
      .insert({ hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, reservation_id: detail.id, author, body: noteBody.trim() })
      .select("id, author, body, created_at")
      .single();
    if (error || !data) { showToast("Lưu ghi chú không thành công: " + (error?.message ?? ""), "error"); return; }
    setNotes((prev) => [...prev, { id: data.id, author: data.author, body: data.body, createdAt: data.created_at }]);
    setNoteBody("");
  }

  // ---------- sua don + gia han ----------
  // ---------- ghi chu khach (theo ho so khach — giong Cloudbeds: Guest Notes trong tab Khach) ----------
  async function loadGuestNotes() {
    if (!detail) return;
    const key = guestKey(detail.guestName, detail.guestPhone ?? "");
    const { data: gp } = await supabase.from("guest_profiles").select("id").eq("hotel_id", HOTEL_ID).eq("key", key).limit(1);
    if (!gp || gp.length === 0) { setGuestNotes([]); setGuestNotesLoaded(true); return; }
    const { data } = await pagedRows((from, to) => supabase.from("guest_notes").select("id, note, archived, created_at").eq("hotel_id", HOTEL_ID).eq("guest_profile_id", gp[0].id).order("created_at", { ascending: false }).order("id", { ascending: true }).range(from, to));
    setGuestNotes((data ?? []).map((n) => ({ id: n.id, body: n.note, archived: n.archived, createdAt: n.created_at })));
    setGuestNotesLoaded(true);
  }
  async function ensureGuestProfile(): Promise<string | null> {
    if (!detail) return null;
    const key = guestKey(detail.guestName, detail.guestPhone ?? "");
    const { data: gp } = await supabase.from("guest_profiles").select("id").eq("hotel_id", HOTEL_ID).eq("key", key).limit(1);
    if (gp && gp.length > 0) return gp[0].id;
    const { data: ins, error } = await supabase.from("guest_profiles").insert({ id: `gp-${Date.now()}`, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, key, name: detail.guestName, phone_digits: (detail.guestPhone ?? "").replace(/\D/g, ""), tags: detail.tags ?? [] }).select("id").single();
    if (error || !ins) {
      const { data: again } = await supabase.from("guest_profiles").select("id").eq("hotel_id", HOTEL_ID).eq("key", key).limit(1);
      return again && again.length > 0 ? again[0].id : null;
    }
    return ins.id;
  }
  async function sendGuestNote() {
    const body = guestDraft.trim();
    if (!body || guestSending) return;
    setGuestSending(true);
    const pid = await ensureGuestProfile();
    if (!pid) { setGuestSending(false); return; }
    const { error } = await supabase.from("guest_notes").insert({ id: `gn-${Date.now()}`, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, guest_profile_id: pid, note: body, archived: false });
    setGuestSending(false);
    if (error) { setAlertMsg("Không lưu được ghi chú: " + error.message); return; }
    setGuestNotes((prev) => [{ id: `gn-${Date.now()}`, body, archived: false, createdAt: new Date().toISOString() }, ...prev]);
    setGuestDraft("");
  }
  async function archiveGuestNote(noteId: string, archived: boolean) {
    const { error } = await supabase.from("guest_notes").update({ archived }).eq("id", noteId);
    if (error) { setAlertMsg("Không lưu được: " + error.message); return; }
    setGuestNotes((prev) => prev.map((n) => (n.id === noteId ? { ...n, archived } : n)));
  }

  // ---------- GUEST2: sua thong tin khach trong tab (khong dung den don) ----------
  // Form nguoi dat lay tu reservations; khach di cung lay tu reservation_guests.
  // Dia chi cu (guest_address, 1 chuoi) thi dua vao o Street de khong mat.
  function bookerForm(d: Reservation): GuestForm {
    const split = splitGuestName(d.guestName);
    return {
      firstName: d.guestFirstName ?? split.firstName,
      lastName: d.guestLastName ?? split.lastName,
      email: d.guestEmail ?? "", phone: d.guestPhone ?? "", mobile: d.guestMobile ?? "",
      dob: d.guestDob ?? "", gender: d.guestGender ?? "", nationality: d.guestNationality ?? "",
      taxId: d.guestTaxId ?? "", street: d.guestStreet ?? d.guestAddress ?? "", apt: d.guestApt ?? "",
      country: d.guestCountry ?? "Vietnam", state: d.guestState ?? "", city: d.guestCity ?? "",
      roomNumber: d.roomNumbers[0] ?? "", photoUrl: d.guestPhotoUrl ?? "",
    };
  }
  function additionalForm(g: AdditionalGuest): GuestForm {
    return {
      firstName: g.firstName, lastName: g.lastName, email: g.email ?? "", phone: g.phone ?? "",
      mobile: g.mobile ?? "", dob: g.dob ?? "", gender: g.gender ?? "", nationality: g.nationality ?? "",
      taxId: g.taxId ?? "", street: g.street ?? "", apt: g.apt ?? "", country: g.country ?? "Vietnam",
      state: g.state ?? "", city: g.city ?? "", roomNumber: g.roomNumber ?? "", photoUrl: g.photoUrl ?? "",
    };
  }
  // Ban nhap cua khach dang chon — chua luu thi lay du lieu da luu.
  function guestForm(key: string): GuestForm {
    const saved = guestDrafts[key];
    if (saved) return saved;
    if (key === "booker") return detail ? bookerForm(detail) : { ...EMPTY_GUEST_FORM };
    if (key === "new") return { ...EMPTY_GUEST_FORM };
    const g = additionalGuests.find((x) => x.id === key);
    return g ? additionalForm(g) : { ...EMPTY_GUEST_FORM };
  }
  function setGuestField(field: keyof GuestForm, value: string) {
    setGuestError("");
    setGuestDrafts((prev) => ({ ...prev, [guestSel]: { ...guestForm(guestSel), [field]: value } }));
  }
  function cancelGuestForm() {
    setGuestError("");
    setGuestDrafts((prev) => { const next = { ...prev }; delete next[guestSel]; return next; });
    if (guestSel === "new") setGuestSel("booker");
  }
  // Luu nguoi dat: chi ghi cac cot guest_* — KHONG dung den ngay/phong/
  // gia/tong tien (nen tong don, folio, so con no khong doi). Tra ve false
  // khi loi — ban nhap giu nguyen de le tan sua lai roi luu tiep.
  async function saveBookerGuest(f: GuestForm): Promise<boolean> {
    if (!detail) return false;
    const fullName = guestDisplayName(f.firstName.trim(), f.lastName.trim());
    const combinedAddress = [f.street.trim(), f.apt.trim(), f.state.trim(), f.city.trim()].filter(Boolean).join(", ");
    // SPLITFIX1 (S1): thong tin khach la cua ca ky — ghi cho moi doan
    // con hieu luc, khong chi doan dang mo.
    const guestSegIds = activeSegmentsOf(detail, reservations).map((x) => x.id);
    const { error } = await supabase.from("reservations").update({
      guest_name: fullName,
      guest_first_name: f.firstName.trim(),
      guest_last_name: f.lastName.trim(),
      guest_email: f.email.trim() || null,
      guest_phone: f.phone.trim(),
      guest_mobile: f.mobile.trim() || null,
      guest_dob: f.dob || null,
      guest_gender: f.gender || null,
      guest_nationality: f.nationality.trim() || null,
      guest_tax_id: f.taxId.trim() || null,
      guest_street: f.street.trim() || null,
      guest_apt: f.apt.trim() || null,
      guest_country: f.country.trim(),
      guest_state: f.state.trim() || null,
      guest_city: f.city.trim() || null,
      guest_photo_url: f.photoUrl.trim() || null,
      guest_address: combinedAddress || null,
    }).in("id", guestSegIds.length > 0 ? guestSegIds : [detail.id]);
    if (error) { showToast("Lưu thông tin khách không thành công: " + error.message, "error"); return false; }
    setReservations((prev) => prev.map((r) => (guestSegIds.includes(r.id) ? {
      ...r,
      guestName: fullName, guestFirstName: f.firstName.trim(), guestLastName: f.lastName.trim(),
      guestEmail: f.email.trim() || undefined, guestPhone: f.phone.trim(), guestMobile: f.mobile.trim() || undefined,
      guestDob: f.dob || undefined, guestGender: f.gender || undefined, guestNationality: f.nationality.trim() || undefined,
      guestTaxId: f.taxId.trim() || undefined, guestStreet: f.street.trim() || undefined, guestApt: f.apt.trim() || undefined,
      guestCountry: f.country.trim(), guestState: f.state.trim() || undefined, guestCity: f.city.trim() || undefined,
      guestPhotoUrl: f.photoUrl.trim() || undefined, guestAddress: combinedAddress || undefined,
    } : r)));
    return true;
  }
  async function saveGuestForm() {
    if (!detail || guestSaving) return;
    const f = guestForm(guestSel);
    const isBooker = guestSel === "booker";
    const isNew = guestSel === "new";
    if (!f.firstName.trim()) return setGuestError("Chưa nhập First Name (tên).");
    if (!f.lastName.trim()) return setGuestError("Chưa nhập Last Name (họ).");
    if (isBooker && !f.email.trim()) return setGuestError("Chưa nhập Email — người đặt phải có email.");
    if (f.email.trim() && !f.email.includes("@")) return setGuestError("Email chưa đúng định dạng — cần có @.");
    if (!f.country.trim()) return setGuestError("Chưa chọn Country (quốc gia).");
    const pErr = phoneError(f.phone, isBooker); if (pErr) return setGuestError(pErr); // CASE11FIX-20261213
    const mErr = phoneError(f.mobile); if (mErr) return setGuestError("Mobile: " + mErr);
    const dErr = dobError(f.dob, localToday()); if (dErr) return setGuestError(dErr);
    if (isBooker && liveInvoices.length > 0 && (guestDisplayName(f.firstName.trim(), f.lastName.trim()) !== detail.guestName || (f.taxId.trim() || undefined) !== (detail.guestTaxId ?? undefined))) {
      if (!(await askConfirm(`${issuedInvoiceEditWarning(liveInvoices)}\n\nTên/MST trên hoá đơn đã xuất sẽ không tự đổi theo. Vẫn lưu thông tin khách?`, "Lưu thông tin khách"))) return;
    }
    setGuestError("");
    setGuestSaving(true);
    const fullName = guestDisplayName(f.firstName.trim(), f.lastName.trim());
    const row = {
      first_name: f.firstName.trim(), last_name: f.lastName.trim(),
      email: f.email.trim() || null, phone: f.phone.trim() || null, mobile: f.mobile.trim() || null,
      dob: f.dob || null, gender: f.gender || null, nationality: f.nationality.trim() || null,
      tax_id: f.taxId.trim() || null, street: f.street.trim() || null, apt: f.apt.trim() || null,
      country: f.country.trim(), state: f.state.trim() || null, city: f.city.trim() || null,
      room_number: f.roomNumber || null, photo_url: f.photoUrl.trim() || null,
    };
    const logGuest = (summary: string) => writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_updated", entityType: "reservation", entityId: detail.id, summary, details: { reservationId: detail.id, guestName: fullName } });
    if (isBooker) {
      const ok = await saveBookerGuest(f);
      setGuestSaving(false);
      if (!ok) return;
      await logGuest(`Sửa thông tin khách ${fullName} — ${detail.id}`);
      setGuestDrafts((prev) => { const next = { ...prev }; delete next.booker; return next; });
      setGuestNotesLoaded(false);
      showToast("Đã lưu thông tin khách.", "success");
      return;
    }
    if (isNew) {
      const id = `rg-${Date.now()}`;
      const { error } = await supabase.from("reservation_guests").insert({ id, reservation_id: detail.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, ...row, is_booker: false, notes: [] });
      setGuestSaving(false);
      if (error) { showToast("Thêm khách đi cùng không thành công: " + error.message, "error"); return; }
      const g: AdditionalGuest = { id, reservationId: detail.id, firstName: row.first_name, lastName: row.last_name, email: f.email.trim() || undefined, phone: f.phone.trim() || undefined, mobile: f.mobile.trim() || undefined, dob: f.dob || undefined, gender: f.gender || undefined, nationality: f.nationality.trim() || undefined, taxId: f.taxId.trim() || undefined, street: f.street.trim() || undefined, apt: f.apt.trim() || undefined, country: f.country.trim(), state: f.state.trim() || undefined, city: f.city.trim() || undefined, roomNumber: f.roomNumber || undefined, photoUrl: f.photoUrl.trim() || undefined, isBooker: false, notes: [] };
      setAdditionalGuests((prev) => [...prev, g]);
      setGuestDrafts((prev) => { const next = { ...prev }; delete next.new; return next; });
      setGuestSel(id);
      await logGuest(`Thêm khách đi cùng ${fullName} — đơn ${detail.id}`);
      showToast("Đã thêm khách đi cùng.", "success");
      return;
    }
    // Khach di cung co san — chi sua dong cua don nay (loc ca id + reservation_id).
    const { error } = await supabase.from("reservation_guests").update(row).eq("id", guestSel).eq("reservation_id", detail.id);
    setGuestSaving(false);
    if (error) { showToast("Lưu thông tin khách không thành công: " + error.message, "error"); return; }
    setAdditionalGuests((prev) => prev.map((g) => (g.id === guestSel ? { ...g, firstName: row.first_name, lastName: row.last_name, email: f.email.trim() || undefined, phone: f.phone.trim() || undefined, mobile: f.mobile.trim() || undefined, dob: f.dob || undefined, gender: f.gender || undefined, nationality: f.nationality.trim() || undefined, taxId: f.taxId.trim() || undefined, street: f.street.trim() || undefined, apt: f.apt.trim() || undefined, country: f.country.trim(), state: f.state.trim() || undefined, city: f.city.trim() || undefined, roomNumber: f.roomNumber || undefined, photoUrl: f.photoUrl.trim() || undefined } : g)));
    setGuestDrafts((prev) => { const next = { ...prev }; delete next[guestSel]; return next; });
    await logGuest(`Sửa khách đi cùng ${fullName} — đơn ${detail.id}`);
    showToast("Đã lưu thông tin khách.", "success");
  }
  async function deleteAdditionalGuest(g: AdditionalGuest) {
    if (!detail) return;
    if (!(await askConfirm(`Xoá khách đi cùng ${guestDisplayName(g.firstName, g.lastName)} khỏi đơn này? Ghi chú của khách này cũng mất theo.`, "Xoá khách đi cùng"))) return;
    const { error } = await supabase.from("reservation_guests").delete().eq("id", g.id).eq("reservation_id", detail.id);
    if (error) { showToast("Xoá khách đi cùng không thành công: " + error.message, "error"); return; }
    setAdditionalGuests((prev) => prev.filter((x) => x.id !== g.id));
    setGuestDrafts((prev) => { const next = { ...prev }; delete next[g.id]; return next; });
    if (guestSel === g.id) setGuestSel("booker");
    await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_updated", entityType: "reservation", entityId: detail.id, summary: `Xoá khách đi cùng ${guestDisplayName(g.firstName, g.lastName)} — đơn ${detail.id}`, details: { reservationId: detail.id, guestName: guestDisplayName(g.firstName, g.lastName) } });
    showToast("Đã xoá khách đi cùng.", "success");
  }
  // Ghi chu cua khach di cung: luu trong reservation_guests.notes (chi
  // archive/khoi phuc, khong xoa) — khong dung chung ho so khach cua nguoi dat.
  async function saveAdditionalGuestNotes(g: AdditionalGuest, notes: AdditionalGuest["notes"]) {
    const { error } = await supabase.from("reservation_guests").update({ notes }).eq("id", g.id).eq("reservation_id", detail?.id ?? "");
    if (error) { showToast("Lưu ghi chú không thành công: " + error.message, "error"); return false; }
    setAdditionalGuests((prev) => prev.map((x) => (x.id === g.id ? { ...x, notes } : x)));
    return true;
  }
  async function addAdditionalGuestNote(g: AdditionalGuest) {
    const body = (guestNoteDrafts[g.id] ?? "").trim();
    if (!body) return;
    const note = { id: `agn-${Date.now()}`, body, archived: false, createdAt: new Date().toISOString() };
    if (!(await saveAdditionalGuestNotes(g, [note, ...g.notes]))) return;
    setGuestNoteDrafts((prev) => ({ ...prev, [g.id]: "" }));
  }
  async function archiveAdditionalGuestNote(g: AdditionalGuest, noteId: string, archived: boolean) {
    await saveAdditionalGuestNotes(g, g.notes.map((n) => (n.id === noteId ? { ...n, archived } : n)));
  }
  useEffect(() => {
    if (tab === "guest" && detail && !guestNotesLoaded) void loadGuestNotes();
    // Mo tab Hoat dong thi nap lai nhat ky — sua ngay dich vu, tao hoa don,
    // ghi tien... xong mo tab la thay dong moi ngay, khoi tai lai trang.
    if (tab === "activity" && detail) void loadActivityLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, detail?.id]);

  // ---------- tinh lai thue (FIN2) ----------
  // Chup lai snapshot theo bang gan hien tai: chi VAT cac dem CHUA chot
  // moi doi (tinh theo snapshot moi); dem da chot lay tax_amount da luu
  // nen giu nguyen. Ghi nhat ky de lan sau biet ai bam, luc nao.
  async function recalcTax() {
    if (!detail || taxBusy) return;
    if (!(await askConfirm("Tính lại thuế cho đơn này theo bảng gán hiện tại? Chỉ VAT các đêm chưa chốt mới đổi — đêm đã chốt (Kiểm đêm đã ghi) giữ nguyên.", "Tính lại thuế"))) return;
    setTaxBusy(true);
    const snap = taxTablesLoaded ? buildRoomTaxSnapshot(taxes, sourceAssigns, detail.sourceId ?? null) : defaultRoomTaxSnapshot();
    const { error } = await supabase.from("reservations").update({ tax_snapshot: snap }).eq("id", detail.id);
    setTaxBusy(false);
    if (error) { showToast("Tính lại thuế không thành công: " + error.message, "error"); return; }
    setReservations((prev) => prev.map((r) => (r.id === detail.id ? { ...r, taxSnapshot: snap } : r)));
    await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "tax_recalculated", entityType: "reservation", entityId: detail.id, summary: `Tính lại thuế đơn ${detail.id} — chỉ đổi VAT các đêm chưa chốt`, details: { reservationId: detail.id } });
    showToast("Đã tính lại thuế — các đêm chưa chốt dùng thuế mới, đêm đã chốt giữ nguyên.", "success");
  }

  // ---------- hoa don (INVOICE1) ----------
  function openInvoiceDrawer() {
    // CASE36FIX-20261215: mac dinh folio dang mo, chon san moi dong cua folio do.
    const fid = folioList.some((f) => f.id === folioId) ? folioId : roomFolioId;
    setInvFolioId(fid);
    setInvSel(invoiceableAll.filter((r) => (r.folioId ?? roomFolioId) === fid && (allowPending || r.status === "posted")).map((r) => r.key));
    setDrawer("invoice");
  }
  function changeInvoiceFolio(fid: string) {
    setInvFolioId(fid);
    setInvSel(invoiceableAll.filter((r) => (r.folioId ?? roomFolioId) === fid && (allowPending || r.status === "posted")).map((r) => r.key));
  }
  async function submitInvoice() {
    if (!detail || busyRef.current) return;
    const lines: InvoiceLine[] = invoiceableRows.filter((r) => invSel.includes(r.key)).map((r) => ({ folioItemId: r.itemId ?? null, folioId: invoiceFolioId, folioName: folioName(invoiceFolioId), serviceDate: r.serviceDate, name: r.name, room: r.room, type: r.type, notes: r.notes, quantity: r.qty, debit: r.debit, credit: r.credit })); // CASE36FIX-20261215
    if (lines.length === 0) { showToast("Chưa chọn dòng nào để xuất hoá đơn.", "error"); return; }
    // FIN2: dong VAT (anh chup — khong doi sau khi tao). VAT8 chi tach dong
    // (debit = credit) nen khong doi tong; VAT10 cong them vao tong.
    const vatServiceDate = invSelectedRows.find((r) => r.type !== "Tiền phòng")?.serviceDate ?? invSelectedRows[0]?.serviceDate ?? detail.checkIn;
    if (invVat.vat8 > 0) lines.push({ folioItemId: null, folioId: invoiceFolioId, folioName: folioName(invoiceFolioId), serviceDate: vatServiceDate, name: "VAT 8% (tiền phòng)", room: detail.roomNumbers.join(", "), type: "VAT 8%", notes: "Thuế trong giá phòng", quantity: 1, debit: invVat.vat8, credit: invVat.vat8 });
    if (invVat.vat10 > 0) lines.push({ folioItemId: null, folioId: invoiceFolioId, folioName: folioName(invoiceFolioId), serviceDate: vatServiceDate, name: "VAT 10% (dịch vụ)", room: detail.roomNumbers.join(", "), type: "VAT 10%", notes: "", quantity: 1, debit: invVat.vat10, credit: 0 });
    const total = invoiceLinesTotal(lines);
    // FOLIOFIX2 A3: hoa don moi luon Open, da thu = 0 — tien da thu la
    // cua ca don, khong phai cua rieng hoa don tung phan (Cloudbeds: Paid
    // status la nut bam tay, internal only). Le tan bam "Đánh dấu đã thanh
    // toán" khi thu du cho hoa don nay.
    const paid = 0;
    // FOLIOFIX B6: khoa dong bo truoc khi dem so hoa don (2 lan bam
    // lien tiep se dem cung 1 so roi chen 2 hoa don trung so).
    busyRef.current = true;
    setDrawerBusy(true);
    try {
    const { count } = await supabase.from("invoices").select("id", { count: "exact", head: true }).eq("hotel_id", HOTEL_ID);
    const inv: Invoice = { id: `inv-${Date.now()}`, reservationId: detail.id, number: formatInvoiceNumber((count ?? 0) + 1, invoicePrefix, invoiceStart, invoiceSuffix), kind: "invoice", status: "open", totalAmount: total, paidAmount: paid, lines, createdAt: new Date().toISOString(), guestName: detail.guestName, guestTaxId: detail.guestTaxId ?? undefined };
    const { error } = await supabase.from("invoices").insert({ id: inv.id, reservation_id: inv.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, number: inv.number, kind: inv.kind, status: inv.status, total_amount: inv.totalAmount, paid_amount: inv.paidAmount, lines: inv.lines, guest_name: detail.guestName, guest_tax_id: detail.guestTaxId ?? null });
    if (error) { showToast("Tạo hoá đơn không thành công: " + error.message, "error"); return; }
    const itemIds = lines.map((l) => l.folioItemId).filter((x): x is string => !!x);
    // CASE37FIX-20261215: dem phong cho ghi chua co dong that thi tao dong
    // de khoa invoice_id that (chuyen folio bi chan nhu dong da ghi).
    const missingRoomLines = lines.filter((l) => l.type === "Tiền phòng" && l.folioItemId && !detailExtras.some((f) => f.id === l.folioItemId));
    if (missingRoomLines.length > 0) {
      const { error: roomErr } = await supabase.from("folio_items").insert(missingRoomLines.map((l) => ({ id: l.folioItemId as string, reservation_id: detail.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, date: l.serviceDate, label: l.name, amount: l.debit, quantity: 1, kind: "room", folio_id: invoiceFolioId === "default" ? null : invoiceFolioId, pending_moves: 0, invoice_id: inv.id })));
      if (roomErr) { await supabase.from("invoices").delete().eq("id", inv.id); showToast("Khoá dòng tiền phòng hoá đơn không thành công: " + roomErr.message, "error"); return; }
      setFolioItems((prev) => [...prev, ...missingRoomLines.map((l) => ({ id: l.folioItemId as string, reservationId: detail.id, date: l.serviceDate, label: l.name, amount: l.debit, kind: "room" as const, quantity: 1, folioId: invoiceFolioId === "default" ? null : invoiceFolioId, pendingMoves: 0, invoiceId: inv.id }))]);
    }
    if (itemIds.length > 0) {
      const { error: upErr } = await supabase.from("folio_items").update({ invoice_id: inv.id }).in("id", itemIds);
      if (upErr) { await supabase.from("invoices").delete().eq("id", inv.id); showToast("Khoá dòng hoá đơn không thành công: " + upErr.message, "error"); return; }
      setFolioItems((prev) => prev.map((f) => (itemIds.includes(f.id) ? { ...f, invoiceId: inv.id } : f)));
    }
    await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "invoice_created", entityType: "reservation", entityId: detail.id, summary: `Tạo hoá đơn ${inv.number} · ${folioName(invoiceFolioId)} · ${fmtM(total)} — ${detail.guestName} · ${detail.id}`, details: { reservationId: detail.id, invoiceId: inv.id, number: inv.number, totalAmount: total, folioId: invoiceFolioId, folioName: folioName(invoiceFolioId) } });
    setInvoices((prev) => [inv, ...prev]);
    setDrawer("");
    setTab("folio");
    showToast(`Đã tạo hoá đơn ${inv.number} — bấm Xem/In trong mục Hoá đơn để in.`, "success");
    } finally {
      busyRef.current = false;
      setDrawerBusy(false);
    }
  }
  async function voidInvoice(inv: Invoice) {
    if (!detail || inv.kind !== "invoice" || inv.status === "voided") return;
    // FOLIOFIX B2: chỉ admin được huỷ hoá đơn (như huỷ giao dịch folio).
    if (role !== "admin") { showToast("Chỉ admin mới huỷ được hoá đơn.", "error"); return; }
    if (!(await askConfirm(`Huỷ hoá đơn ${inv.number} (${fmtM(inv.totalAmount)})? Hệ thống sẽ tạo phiếu điều chỉnh với số tiếp theo, các dòng được mở khoá để xuất lại.`, "Huỷ hoá đơn"))) return;
    const { count } = await supabase.from("invoices").select("id", { count: "exact", head: true }).eq("hotel_id", HOTEL_ID);
    const cn: Invoice = { id: `inv-${Date.now()}`, reservationId: detail.id, number: formatInvoiceNumber((count ?? 0) + 1, invoicePrefix, invoiceStart, invoiceSuffix), kind: "credit_note", status: "paid", totalAmount: -inv.totalAmount, paidAmount: 0, lines: inv.lines.filter((l) => l.type !== "__invoice_payment_sync__").map((l) => ({ ...l, debit: l.credit, credit: l.debit })), voidedInvoiceId: inv.id, createdAt: new Date().toISOString(), guestName: inv.guestName ?? detail.guestName, guestTaxId: inv.guestTaxId ?? detail.guestTaxId ?? undefined };
    const { error } = await supabase.from("invoices").insert({ id: cn.id, reservation_id: cn.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, number: cn.number, kind: cn.kind, status: cn.status, total_amount: cn.totalAmount, paid_amount: 0, lines: cn.lines, voided_invoice_id: cn.voidedInvoiceId, guest_name: inv.guestName ?? detail.guestName, guest_tax_id: inv.guestTaxId ?? detail.guestTaxId ?? null });
    if (error) { showToast("Tạo phiếu điều chỉnh không thành công: " + error.message, "error"); return; }
    const { error: upErr } = await supabase.from("invoices").update({ status: "voided", paid_amount: 0 }).eq("id", inv.id); // CASE37FIX2-20261215
    if (upErr) { await supabase.from("invoices").delete().eq("id", cn.id); showToast("Huỷ hoá đơn không thành công: " + upErr.message, "error"); return; }
    const { error: unlockErr } = await supabase.from("folio_items").update({ invoice_id: null }).eq("invoice_id", inv.id);
    if (unlockErr) showToast("Đã huỷ hoá đơn nhưng mở khoá dòng chưa xong — tải lại trang rồi kiểm tra lại.", "error");
    else setFolioItems((prev) => prev.map((f) => (f.invoiceId === inv.id ? { ...f, invoiceId: undefined } : f)));
    await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "invoice_voided", entityType: "reservation", entityId: detail.id, summary: `Huỷ hoá đơn ${inv.number} · phiếu điều chỉnh ${cn.number} — ${detail.guestName} · ${detail.id}`, details: { reservationId: detail.id, invoiceId: inv.id, creditNoteId: cn.id } });
    setInvoices((prev) => [cn, ...prev.map((x) => (x.id === inv.id ? { ...x, status: "voided" as const, paidAmount: 0 } : x))]); // CASE37FIX2-20261215
    showToast(`Đã huỷ hoá đơn ${inv.number} — phiếu điều chỉnh ${cn.number}.`, "success");
  }
  async function toggleInvoicePaid(inv: Invoice) {
    if (!detail || inv.kind !== "invoice" || inv.status === "voided") return;
    // FOLIOFIX B2: chỉ admin được đổi trạng thái đã/chưa thanh toán của hoá đơn.
    if (role !== "admin") { showToast("Chỉ admin mới được đổi trạng thái hoá đơn.", "error"); return; }
    if (invoicePaymentStates.get(inv.id)?.autoAllocated) { showToast("Hoá đơn này tự đồng bộ theo tiền thu của Folio — ghi thu/hoàn tiền ở Folio để đổi trạng thái.", "error"); return; } // CASE37FIX2-20261215
    const next = inv.status === "paid" ? "open" : "paid";
    // FOLIOFIX2 A3: trang in doc paidAmount de tinh con no — danh dau da
    // thanh toan thi paidAmount = toan bo hoa don, bo danh dau thi ve 0
    // (khong thi hoa don Paid lai in "Còn nợ" day du, sai tren giay).
    const nextPaid = next === "paid" ? inv.totalAmount : 0;
    const { error } = await supabase.from("invoices").update({ status: next, paid_amount: nextPaid }).eq("id", inv.id);
    if (error) { showToast("Đổi trạng thái không thành công: " + error.message, "error"); return; }
    await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "invoice_updated", entityType: "reservation", entityId: detail.id, summary: `${next === "paid" ? "Đánh dấu đã thanh toán" : "Đánh dấu chưa thanh toán"} hoá đơn ${inv.number} — ${detail.guestName} · ${detail.id}`, details: { reservationId: detail.id, invoiceId: inv.id, status: next } });
    setInvoices((prev) => prev.map((x) => (x.id === inv.id ? { ...x, status: next, paidAmount: nextPaid } : x)));
  }
  function printLatestInvoice() {
    if (!latestInvoice) { showToast("Chưa có hoá đơn nào — bấm Generate New Invoice trước đã.", "error"); return; }
    window.open(`/print/invoice/${latestInvoice.id}`, "_blank");
  }

  // EMAIL3-20261216 — Export/Print that trong ACTIONS, khong nut gia.
  function exportFolioXls() {
    if (!detail) return;
    const esc = (v: unknown) => String(v ?? "").split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;");
    const rows = folioRows.map((r) => `<tr><td>${esc(fmtDate(r.serviceDate))}</td><td>${esc(r.name)}</td><td>${esc(r.type)}</td><td>${r.debit || ""}</td><td>${r.credit || ""}</td><td>${esc(r.status)}</td></tr>`).join("");
    const html = `<html><head><meta charset="utf-8"></head><body><h2>Folio ${esc(detail.id)} — ${esc(detail.guestName)}</h2><table border="1"><tr><th>Date</th><th>Description</th><th>Type</th><th>Debit</th><th>Credit</th><th>Status</th></tr>${rows}<tr><td colspan="3"><b>Balance Due</b></td><td colspan="3"><b>${balance}</b></td></tr></table></body></html>`;
    const url = URL.createObjectURL(new Blob(["\ufeff" + html], { type: "application/vnd.ms-excel;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `folio-${detail.id}.xls`; a.click(); URL.revokeObjectURL(url);
  }
  function printConfirmation() { // EMAIL5FIX-20261216
    if (!detail) return;
    const w = window.open("", "_blank");
    if (!w) { showToast("Trình duyệt chặn cửa sổ in xác nhận đặt phòng.", "error"); return; }
    const esc = (v: unknown) => String(v ?? "").split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;").split(String.fromCharCode(34)).join("&quot;");
    const logo = `${window.location.origin}/cityhouse-booking-logo.png`;
    const discount = Math.min(0, roomAdjustTotal);
    const roomPrice = totalDue - discount;
    const payment = balance <= 0 ? "ĐÃ GHI NHẬN THANH TOÁN" : detail.paidAmount > 0 ? `ĐÃ THANH TOÁN MỘT PHẦN · CÒN ${fmtM(balance)}` : `CHƯA THANH TOÁN · CÒN ${fmtM(balance)}`;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>CityHouse Booking ${esc(detail.id)}</title><style>
      @page{size:A4;margin:18mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#17293e;margin:0}.wrap{max-width:760px;margin:auto}
      .logo{width:320px;max-width:80%;display:block}.kicker{margin-top:28px;color:#1e3a6e;font-weight:bold;letter-spacing:.08em;font-size:13px}
      h1{color:#1e3a6e;font-size:30px;margin:14px 0 10px}.muted{color:#68707a;line-height:1.6}.code{margin:26px 0;padding:18px;border:1px solid #dfe5ec;border-radius:10px}
      .label{color:#68707a;font-size:12px;font-weight:bold;letter-spacing:.06em}.code b{display:block;color:#1e3a6e;font-size:30px;margin-top:6px}
      .grid{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin:24px 0}.box{border-top:3px solid #1e3a6e;padding-top:12px}.big{font-size:20px;font-weight:bold;color:#1e3a6e}
      table{width:100%;border-collapse:collapse;margin:18px 0}td{padding:10px 0;border-bottom:1px solid #e5e9f0}td:last-child{text-align:right;font-weight:bold}
      .total{color:#1e3a6e;font-size:22px}.paid{margin:18px 0;padding:14px;background:#eef4ff;color:#1e3a6e;font-weight:bold;border-radius:8px}
      h2{color:#1e3a6e;font-size:16px;margin:24px 0 8px}.footer{margin-top:30px;border-top:1px solid #dfe5ec;padding-top:14px;color:#68707a;font-size:12px}
    </style></head><body><main class="wrap">
      <img class="logo" src="${esc(logo)}" alt="CityHouse Booking">
      <div class="kicker">XÁC NHẬN ĐẶT PHÒNG CHÍNH THỨC</div>
      <h1>Hẹn gặp Quý khách tại CityHouse.</h1>
      <p class="muted">Cảm ơn Quý khách đã lựa chọn CityHouse. Chúng tôi hân hạnh đón tiếp Quý khách.</p>
      <div class="code"><span class="label">MÃ XÁC NHẬN ĐẶT PHÒNG</span><b>${esc(detail.id)}</b></div>
      <div class="grid">
        <section class="box"><div class="label">NHẬN PHÒNG</div><div class="big">${esc(fmtDate(detail.checkIn))}</div><div class="muted">Từ ${esc(checkInTime)}</div></section>
        <section class="box"><div class="label">TRẢ PHÒNG</div><div class="big">${esc(fmtDate(detail.checkOut))}</div><div class="muted">${detailNights} đêm lưu trú | Giờ Việt Nam (UTC+7)</div></section>
      </div>
      <h2>THÔNG TIN LƯU TRÚ</h2>
      <table>
        <tr><td>Tên khách</td><td>${esc(detail.guestName)}</td></tr>
        <tr><td>Hạng phòng</td><td>${esc(roomTypeName(detail.roomTypeId))}${detail.roomNumbers.length ? ` · Phòng ${esc(detail.roomNumbers.join(", "))}` : ""}</td></tr>
        <tr><td>Gói giá</td><td>${esc(detailPlan?.name ?? detail.ratePlanId)}</td></tr>
        <tr><td>Số khách</td><td>${detail.guests}</td></tr>
      </table>
      <h2>CHI TIẾT THANH TOÁN</h2>
      <table>
        <tr><td>Giá phòng</td><td>${esc(fmtM(roomPrice))}</td></tr>
        ${discount < 0 ? `<tr><td>Ưu đãi</td><td>${esc(fmtM(discount))}</td></tr>` : ""}
        <tr><td class="total">TỔNG GIÁ TRỊ ĐẶT PHÒNG</td><td class="total">${esc(fmtM(totalDue))}</td></tr>
        <tr><td>Đã thanh toán</td><td>${esc(fmtM(detail.paidAmount))}</td></tr>
        <tr><td>Còn lại</td><td>${esc(fmtM(Math.max(0, balance)))}</td></tr>
      </table>
      <div class="paid">${esc(payment)}</div>
      <h2>CHUẨN BỊ NHẬN PHÒNG</h2>
      <p class="muted">Mang theo giấy tờ tùy thân hợp lệ và mã đặt phòng. Liên hệ cơ sở trước nếu có yêu cầu về giờ đến.</p>
      <div class="footer">Nền tảng đặt phòng CityHouse | Vui lòng lưu xác nhận để sử dụng khi nhận phòng.</div>
    </main><script>window.onload=function(){window.print()}</script></body></html>`);
    w.document.close();
  }

  function openEdit() {
    if (!detail) return;
    setEditing(true);
    setTab("stay");
  }

  async function saveEdit(draft: EditReservationDraft): Promise<string | null> {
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
      restrictions,
      channelCode: detail.channelCode,
      isLongStay: freshDetail.isLongStay,
      currency,
      today: todayStr,
      booking: freshDetail,
    });
    if (!check.ok) return check.error ?? "Không lưu được thay đổi.";
    // CASE20FIX2-20261213: Edit Reservation doi ngay giu loai phong cung kiem tra truc tiep phong da gan.
    if (draft.roomTypeId === detail.roomTypeId && detail.roomNumbers.length > 0) {
      const conflictErr = await assignedRoomConflictError(HOTEL_ID, detail.id, detail.roomNumbers, draft.checkIn, draft.checkOut);
      if (conflictErr) return conflictErr;
    }
    if (check.warnings.length > 0 && !(await askConfirm(`${check.warnings.join("\n")}\nVẫn lưu thay đổi?`, "Save Updates"))) return "Chưa lưu — anh/chị đã huỷ ở bước cảnh báo.";
    if (!plan) return "Kênh này chưa có gói giá cho loại phòng đã chọn.";
    const typeChanged = draft.roomTypeId !== detail.roomTypeId;
    if (typeChanged && detail.status === "in_house")
      return "Đơn đang ở không đổi loại phòng cho cả kỳ được — bấm Tách kỳ để chuyển các đêm còn lại sang loại phòng mới (các đêm đã ở giữ nguyên).";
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
      ...(stayUnchanged ? {} : { nightlyRates: preservedNightly ?? adjustNightly(draft.breakdown.perNight, finalEditTotal) }),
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

  function openExtend() {
    if (!detail) return;
    const segBlock = segExtendBlock(detail);
    if (segBlock) return showToast(segBlock, "error");
    setExtCheckOut(addDays(detail.checkOut, 1));
    setExtError("");
    setExtBlockers([]);
    setExtAltRooms([]);
    setUpgradingId(null);
    setExtending(true);
    setTab("stay");
  }

  const extNights = detail ? Math.max(0, Math.round((toTime(extCheckOut) - toTime(detail.checkOut)) / DAY_MS)) : 0;
  const extIsChannel = detail ? isTrueChannelBooking(detail) : false; // CASE28FIX-20261214
  const extPlan = detail ? (extIsChannel ? standardPlanFor(catalog.ratePlans, "frontdesk", detail.roomTypeId) : catalog.ratePlans.find((p) => p.id === detail.ratePlanId)) : undefined;
  const extAltPlan = detail ? standardPlanFor(catalog.ratePlans, "frontdesk", detail.roomTypeId) : undefined;
  const extAltAdded = detail && extAltPlan && extNights > 0 ? priceBreakdown(extAltPlan, catalog.ratePlans, detail.checkOut, extCheckOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods).grandTotal : 0;
  const extAdded =
    detail && extPlan && Number.isFinite(extNights) && extNights > 0
      ? priceBreakdown(extPlan, catalog.ratePlans, detail.checkOut, extCheckOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods).grandTotal
      : 0;
  const extTotal = detail ? detail.totalAmount + extAdded : 0;

  async function saveExtend(targetRoomNumber?: string) { // CASE28FIX-20261214
    if (!detail) return;
    if (!extCheckOut) return setExtError("Chưa chọn ngày đi mới.");
    if (!extPlan) return setExtError("Không tìm thấy gói giá của đơn này — không tính được tiền các đêm thêm.");
    const segBlock = segExtendBlock(detail);
    if (segBlock) return setExtError(segBlock);
    // CASE20FIX-20261213: tai lai ton/phong moi nhat truoc khi gia han.
    const fresh = await loadFreshAvailabilityData(HOTEL_ID, checkInTime);
    if (!fresh.data) return setExtError(`Không kiểm tra được tồn phòng mới nhất (${fresh.error ?? "lỗi tải dữ liệu"}) — chưa gia hạn để tránh trùng phòng.`);
    const freshDetail = fresh.data.reservations.find((r) => r.id === detail.id);
    if (!freshDetail || freshDetail.checkIn !== detail.checkIn || freshDetail.checkOut !== detail.checkOut || freshDetail.roomNumbers.join(",") !== detail.roomNumbers.join(","))
      return setExtError("Đơn này vừa bị sửa/gán phòng ở tab/máy khác — tải lại trang rồi gia hạn lại. Chưa ghi gì thêm.");
    const useAltRoom = !!targetRoomNumber && !detail.roomNumbers.includes(targetRoomNumber);
    const savePlan = useAltRoom ? extAltPlan : extPlan;
    if (!savePlan) return setExtError("Chưa có gói giá Lễ tân cho loại phòng này — không tính được tiền đêm thêm khi chuyển phòng.");
    const check = validateExtend(fresh.data, freshDetail, extCheckOut, savePlan, catalog.ratePlans, priceOverrides, detail.channelCode, baseRatePeriods, restrictions, targetRoomNumber ? { targetRoomNumbers: [targetRoomNumber] } : undefined);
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
      const okSeparate = await askConfirm(`${extIsChannel ? "Đơn kênh giữ nguyên ngày và tổng tiền; đêm thêm tạo đơn trực tiếp riêng nguồn Lễ tân." : "Đêm thêm tạo đoạn/đơn trực tiếp riêng, đơn gốc giữ nguyên."}${useAltRoom ? ` Khách chuyển từ phòng ${detail.roomNumbers[0] ?? ""} sang phòng ${targetRoomNumber} ngày ${fmtDate(detail.checkOut)}.` : ""} Tiền đêm thêm: ${fmtM(check.addedTotal ?? extAdded)}. Tiếp tục?`, "Tạo đơn gia hạn");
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
      [
        ...roomNights,
        ...priceBreakdown(extPlan, catalog.ratePlans, detail.checkOut, extCheckOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods).perNight,
      ],
      extTotal,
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
    const bd = priceBreakdown(plan, catalog.ratePlans, b.checkIn, b.checkOut, b.adults ?? b.guests, b.children ?? 0, priceOverrides, baseRatePeriods);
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
    if (!detail) return;
    if (b.status === "in_house") return setExtError("Đơn đang ở không chuyển cả kỳ sang loại phòng khác được — mở đơn đó và bấm Tách kỳ cho các đêm còn lại.");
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
    const check = validateExtend(newAvail, detail, extCheckOut, extPlan, catalog.ratePlans, priceOverrides, detail.channelCode, baseRatePeriods, restrictions);
    if (!check.ok) {
      setExtBlockers(check.blockers ?? []);
      setExtError(check.error ?? "Không gia hạn được.");
    } else {
      setExtBlockers([]);
      setExtError("");
    }
  }


  // ---------- tach ky / gop lai / chuyen phong (SPLIT1) ----------
  // CASE35FIX5-20261215: don kenh khong tach/doi loai trong PMS.
  // CASE35FIX4-20261215: Base/OTA only — goi doan sau cung kenh +
  // loai phong doan sau, gia tinh rieng khoang ngay doan sau.
  const splitPlanOptions = detail && detailPlan && splitTypeId
    ? applicablePlansForSplit(catalog.ratePlans, detailPlan, splitTypeId)
    : [];
  const splitDefaultPlan = detail && detailPlan && splitTypeId
    ? equivalentPlanFor(catalog.ratePlans, detailPlan, splitTypeId)
    : undefined;
  const splitNewPlan = splitPlanOptions.find((plan) => plan.id === splitPlanId)
    ?? splitPlanOptions.find((plan) => plan.id === splitDefaultPlan?.id)
    ?? splitPlanOptions[0];
  const splitCheck =
    detail && splitOpen
      ? validateSplit({
          data: availData,
          booking: detail,
          splitDate,
          newRoomTypeId: splitTypeId,
          roomTypes: catalog.roomTypes,
          plan: detailPlan,
          newPlan: splitNewPlan,
          allPlans: catalog.ratePlans,
          overrides: priceOverrides,
          baseRatePeriods,
          restrictions,
          businessDate,
          today: todayStr || localToday(),
          invoices,
          folioItems: detailExtras,
          currency,
        })
      : null;
  const splitPricingNow = splitCheck?.pricing;
  const splitSeg2Total = splitPricingNow
    ? splitMode === "charge"
      ? splitPricingNow.seg2TotalCharge
      : splitPricingNow.seg2TotalOverride
    : 0;
  const splitModeUnpriced = splitPricingNow
    ? splitMode === "charge"
      ? splitPricingNow.seg2Charge.unpriced
      : splitPricingNow.seg2Override.unpriced
    : [];
  // SPLITFIX1 (S9/S11): gia tu loi da giu gia da chot + snapshot tung
  // dem; chia tien theo tong phai thu day du doan 1.
  const splitSeg1Nights = splitPricingNow?.seg1.perNight ?? [];
  const splitSeg1Total = splitPricingNow?.seg1Total ?? 0;
  const splitSeg2OverrideTotal = splitPricingNow?.seg2TotalOverride ?? 0;
  const splitSeg2TotalEff = splitMode === "charge" ? splitSeg2Total : splitSeg2OverrideTotal;
  const splitSeg1Tax = detail && splitPricingNow
    ? computeTaxLines({ booking: detail, items: detailExtras, nightlyPrices: splitSeg1Nights })
    : null;
  const splitAlloc =
    detail && splitPricingNow
      ? allocateSplitPayment({
          paidAmount: detail.paidAmount,
          seg1Total: splitSeg1Total,
          items: detailExtras,
          extrasTotal,
          serviceVatTotal: splitSeg1Tax?.vatService ?? 0,
          roomExclusiveTotal: splitSeg1Tax?.roomExclusive ?? 0,
          transferredAmount,
          booking: detail,
        })
      : null;
  const splitSeg1Receivable = splitAlloc?.seg1Receivable ?? 0;

  function openSplit(prefill?: { splitDate?: string; splitTypeId?: string }) {
    if (!detail) return;
    if (!["pending", "confirmed", "in_house"].includes(detail.status)) {
      setAlertMsg("Đơn đã trả phòng / đã huỷ / khách không đến thì không tách kỳ được.");
      return;
    }
    if (isTrueChannelBooking(detail)) {
      setAlertMsg(
        `Đơn kênh ${getChannelName(detail.channelCode)} không tách kỳ/đổi loại phòng trong PMS được. Hãy sửa kỳ ở/loại phòng trên extranet ${getChannelName(detail.channelCode)} hoặc để khách sửa trên cổng khách của kênh, rồi kéo revision về PMS; giá lấy theo revision của kênh. Trong PMS chỉ gán/đổi phòng vật lý cùng loại phòng.`,
      );
      return;
    }
    const minD = minSplitDate(detail, businessDate, todayStr || localToday());
    const maxD = maxSplitDate(detail);
    if (minD > maxD) {
      setAlertMsg("Đơn này không còn đêm nào để tách (cần ít nhất 2 đêm, và ngày tách phải nằm giữa kỳ ở).");
      return;
    }
    const otherType = catalog.roomTypes.find((t) => t.active !== false && t.id !== detail.roomTypeId);
    setSplitDate(
      prefill?.splitDate && prefill.splitDate >= minD && prefill.splitDate <= maxD
        ? prefill.splitDate
        : minD,
    );
    setSplitTypeId(
      prefill?.splitTypeId && catalog.roomTypes.some((t) => t.id === prefill.splitTypeId)
        ? prefill.splitTypeId
        : otherType?.id ?? detail.roomTypeId,
    );
    setSplitPlanId("");
    setSplitMode("charge");
    setSplitOpen(true);
  }

  const newBookingCode = () =>
    Array.from(
      { length: 10 },
      () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)],
    ).join("");

  async function submitSplit() {
    if (!detail || splitBusy || busyRef.current) return;
    if (!splitCheck?.ok || !splitPricingNow || !splitAlloc || !splitNewPlan) {
      showToast(splitCheck?.error ?? "Chưa tách được — kiểm tra lại ngày tách và loại phòng.", "error");
      return;
    }
    if (splitModeUnpriced.length > 0) {
      showToast(
        `Chưa có giá đêm ${splitModeUnpriced.map(fmtDate).join(", ")} theo cách tính đã chọn — nhập giá ở Lịch giá hoặc chọn cách tính còn lại.`,
        "error",
      );
      return;
    }
    // S6: hoa don da xuat phu cac dem nay thi chan tach.
    const invBlock = await invoiceBlockFor([detail.id], "tách kỳ", splitDate);
    if (invBlock) { setAlertMsg(invBlock); return; }
    busyRef.current = true;
    setSplitBusy(true);
    const original = detail;
    const seg2Total = splitSeg2TotalEff;
    const seg1Total = splitSeg1Total;
    const seg2Id = newBookingCode();
    const splitStayId = original.splitStayId ?? `split-${original.id}`;
    const seg1Index = original.splitIndex ?? 1;
    const seg2Index = seg1Index + 1;
    const laterSegs = activeSplitSegments.filter((x) => (x.splitIndex ?? 0) > seg1Index);
    // Snapshot gia tung dem CA 2 doan (S11) — dem da chot giu gia da ghi.
    const seg1NightlyRates = splitPricingNow.seg1NightlyRates;
    const seg2NightlyRates = splitMode === "override"
      ? splitPricingNow.seg2OverrideNightlyRates
      : splitPricingNow.seg2ChargeNightlyRates;
    const transferItems: FolioItem[] = [];
    const copiedGuestIds: string[] = [];
    let renumbered = false;
    let claimed = false;
    let seg2Inserted = false;
    const restoreRenumber = async () => {
      if (!renumbered) return;
      for (const seg of laterSegs)
        await supabase.from("reservations").update({ split_index: 1000 + (seg.splitIndex ?? 0) }).eq("id", seg.id);
      for (const seg of laterSegs)
        await supabase.from("reservations").update({ split_index: seg.splitIndex ?? null }).eq("id", seg.id);
    };
    const rollback = async () => {
      for (const gid of copiedGuestIds) await supabase.from("reservation_guests").delete().eq("id", gid);
      for (const f of transferItems) await supabase.from("folio_items").delete().eq("id", f.id);
      if (seg2Inserted) await supabase.from("reservations").delete().eq("id", seg2Id);
      if (claimed)
        await supabase.from("reservations").update({
          check_out: original.checkOut, total_amount: original.totalAmount,
          paid_amount: original.paidAmount,
          nightly_rates: original.nightlyRates ?? null,
          split_stay_id: original.splitStayId ?? null,
          split_index: original.splitIndex ?? null,
        }).eq("id", original.id).eq("check_out", splitDate);
      await restoreRenumber();
    };
    try {
      // Day thu tu cac doan sau len 1 truoc (qua moc tam) de chen doan
      // moi khong dung rang buoc duy nhat; loi thi dung, chua ghi gi khac.
      if (laterSegs.length > 0) {
        for (const seg of laterSegs) {
          const { error } = await supabase.from("reservations")
            .update({ split_index: 1000 + (seg.splitIndex ?? 0) + 1 }).eq("id", seg.id);
          if (error) { await restoreRenumber(); showToast("Tách kỳ không thành công (đánh số đoạn lỗi): " + error.message, "error"); return; }
          renumbered = true;
        }
        for (const seg of laterSegs) {
          const { error } = await supabase.from("reservations")
            .update({ split_index: (seg.splitIndex ?? 0) + 1 }).eq("id", seg.id);
          if (error) { await rollback(); showToast("Tách kỳ không thành công (đánh số đoạn lỗi, đã hoàn lại): " + error.message, "error"); return; }
        }
      }
      // Giu cho doan 1 bang cap nhat co dieu kien (S4 chong 2 tab).
      const { data: claimRows, error: claimErr } = await supabase
        .from("reservations")
        .update({
          check_out: splitDate, total_amount: seg1Total,
          paid_amount: splitAlloc.seg1Paid, nightly_rates: seg1NightlyRates,
          split_stay_id: splitStayId, split_index: seg1Index,
        })
        .eq("id", original.id).eq("status", original.status)
        .eq("check_in", original.checkIn).eq("check_out", original.checkOut)
        .eq("paid_amount", original.paidAmount).eq("total_amount", original.totalAmount)
        .select("id");
      if (claimErr) {
        await restoreRenumber();
        showToast("Tách kỳ không thành công: " + claimErr.message +
          (claimErr.message.includes("split_") ? " — nếu báo thiếu cột split_stay_id thì chạy file SQL SPLIT1/SPLITFIX1 trước." : ""), "error");
        return;
      }
      if (!claimRows || claimRows.length === 0) {
        await restoreRenumber();
        showToast("Đơn này vừa bị sửa/tách ở tab/máy khác — tải lại trang rồi làm lại. Chưa ghi gì thêm.", "error");
        return;
      }
      claimed = true;
      const seg2Row: Record<string, unknown> = {
        id: seg2Id,
        hotel_id: HOTEL_ID,
        account_id: ACCOUNT_ID,
        split_stay_id: splitStayId,
        split_index: seg2Index,
        guest_name: original.guestName,
        guest_phone: original.guestPhone,
        guest_email: original.guestEmail ?? null,
        guest_dob: original.guestDob ?? null,
        guest_gender: original.guestGender ?? null,
        guest_country: original.guestCountry ?? null,
        guest_address: original.guestAddress ?? null,
        guest_tax_id: original.guestTaxId ?? null,
        channel_code: original.channelCode,
        payment_collector: original.paymentCollector,
        room_type_id: splitTypeId,
        rate_plan_id: splitNewPlan.id,
        check_in: splitDate,
        check_out: original.checkOut,
        adults: original.adults ?? original.guests,
        children: original.children ?? 0,
        total_amount: seg2Total,
        nightly_rates: seg2NightlyRates,
        paid_amount: splitAlloc.seg2Paid,
        status: original.status === "in_house" ? "confirmed" : original.status,
        note: original.note ?? null,
        booked_at: original.createdAt,
      };
      if (original.guestFirstName || original.guestLastName) {
        seg2Row.guest_first_name = original.guestFirstName ?? splitGuestName(original.guestName).firstName;
        seg2Row.guest_last_name = original.guestLastName ?? splitGuestName(original.guestName).lastName;
      }
      if (original.guestMobile) seg2Row.guest_mobile = original.guestMobile;
      if (original.guestNationality) seg2Row.guest_nationality = original.guestNationality;
      if (original.guestStreet) seg2Row.guest_street = original.guestStreet;
      if (original.guestApt) seg2Row.guest_apt = original.guestApt;
      if (original.guestState) seg2Row.guest_state = original.guestState;
      if (original.guestCity) seg2Row.guest_city = original.guestCity;
      if (original.guestPhotoUrl) seg2Row.guest_photo_url = original.guestPhotoUrl;
      if (original.sourceId) seg2Row.source_id = original.sourceId;
      if (original.taxSnapshot) seg2Row.tax_snapshot = original.taxSnapshot;
      // Doan 2 giu group_id (khong roi khoi don nhom); khong copy co dai
      // han (buffer dem truoc chi cho doan dau, doan sau bi chan oan).
      if (original.groupId) seg2Row.group_id = original.groupId;
      const { error: insErr } = await supabase.from("reservations").insert(seg2Row);
      if (insErr) {
        await rollback();
        showToast(
          "Tách kỳ không thành công (đã hoàn lại đoạn 1): " + insErr.message +
            " — nếu báo thiếu cột split_stay_id/group_id thì chạy file SQL SPLIT1/SPLITFIX1 trước.",
          "error",
        );
        return;
      }
      seg2Inserted = true;
      // Dong chuyen tien co transfer_id (S3) — thieu cot thi dung han,
      // khong ghi dong khong danh tinh.
      const transferDate = businessDate ?? (todayStr || localToday());
      const methods = transferMethods(detailExtras);
      const outFolioId = dominantPaymentFolioId(detailExtras);
      const mkTransfer = (
        reservationId: string, label: string, amount: number,
        method: string, folioId: string | null, transferId: string,
      ): FolioItem => ({
        id: `fi-split-${Date.now()}-${transferItems.length}-${Math.random().toString(36).slice(2, 7)}`,
        reservationId, date: transferDate, label, amount, method,
        kind: "payment", quantity: 1, createdAt: new Date().toISOString(), folioId, transferId,
      });
      if (splitAlloc.movedChannel > 0) {
        const tid = newTransferId();
        transferItems.push(mkTransfer(original.id, splitTransferOutLabel(seg2Index, true), -splitAlloc.movedChannel, methods.channelMethod, outFolioId, tid));
        transferItems.push(mkTransfer(seg2Id, splitTransferInLabel(seg1Index, true), splitAlloc.movedChannel, methods.channelMethod, null, tid));
      }
      if (splitAlloc.movedCounter > 0) {
        const tid = newTransferId();
        transferItems.push(mkTransfer(original.id, splitTransferOutLabel(seg2Index, false), -splitAlloc.movedCounter, methods.counterMethod, outFolioId, tid));
        transferItems.push(mkTransfer(seg2Id, splitTransferInLabel(seg1Index, false), splitAlloc.movedCounter, methods.counterMethod, null, tid));
      }
      for (const item of transferItems) {
        const { error } = await supabase.from("folio_items").insert({
          id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
          date: item.date, label: item.label, amount: item.amount, method: item.method,
          quantity: 1, kind: "payment", folio_id: item.folioId ?? null, transfer_id: item.transferId,
        });
        if (error) {
          await rollback();
          showToast(missingTransferIdSql(error.message) ? TRANSFER_SQL_MSG + " Đã hoàn lại toàn bộ lần tách." : "Tách kỳ không thành công (ghi dòng chuyển tiền lỗi, đã hoàn lại): " + error.message, "error");
          return;
        }
      }
      // Sao chep khach di cung — loi thi hoan lai ca lan tach, khong bao
      // thanh cong nua voi.
      for (const g of additionalGuests) {
        const gid = `rg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const { error } = await supabase.from("reservation_guests").insert({
          id: gid, reservation_id: seg2Id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
          first_name: g.firstName, last_name: g.lastName,
          email: g.email ?? null, phone: g.phone ?? null, mobile: g.mobile ?? null,
          dob: g.dob ?? null, gender: g.gender ?? null, nationality: g.nationality ?? null,
          tax_id: g.taxId ?? null, street: g.street ?? null, apt: g.apt ?? null,
          country: g.country ?? null, state: g.state ?? null, city: g.city ?? null,
          room_number: null, photo_url: g.photoUrl ?? null, is_booker: false, notes: g.notes ?? [],
        });
        if (error) {
          await rollback();
          showToast("Tách kỳ không thành công (sao chép khách đi cùng lỗi, đã hoàn lại): " + error.message, "error");
          return;
        }
        copiedGuestIds.push(gid);
      }
      const seg2: Reservation = {
        ...original,
        id: seg2Id,
        roomNumbers: [],
        lockedRooms: [],
        roomTypeId: splitTypeId,
        ratePlanId: splitNewPlan.id,
        checkIn: splitDate,
        checkOut: original.checkOut,
        totalAmount: seg2Total,
        nightlyRates: seg2NightlyRates,
        paidAmount: splitAlloc.seg2Paid,
        status: original.status === "in_house" ? "confirmed" : original.status,
        splitStayId,
        splitIndex: seg2Index,
        transferredAmount: 0,
        writtenOffAmount: 0,
        channexBookingId: undefined,
        isLongStay: undefined,
      };
      setSplitOpen(false);
      setReservations((prev) => [
        ...prev.map((r) => {
          if (r.id === original.id)
            return {
              ...r, checkOut: splitDate, totalAmount: seg1Total,
              paidAmount: splitAlloc.seg1Paid, nightlyRates: seg1NightlyRates,
              splitStayId, splitIndex: seg1Index,
            };
          const later = laterSegs.find((x) => x.id === r.id);
          return later ? { ...r, splitIndex: (r.splitIndex ?? 0) + 1 } : r;
        }),
        seg2,
      ]);
      setFolioItems((prev) => [...prev, ...transferItems]);
      queueChannexDates(stayDates(original.checkIn, original.checkOut));
      const splitSummary = `Tách kỳ ${original.guestName}: đoạn ${seg1Index} ${fmtDate(original.checkIn)} → ${fmtDate(splitDate)} (${roomTypeName(original.roomTypeId)}), đoạn ${seg2Index} ${fmtDate(splitDate)} → ${fmtDate(original.checkOut)} (${roomTypeName(splitTypeId)}), ${splitMode === "charge" ? "+ tiền" : "Override giữ giá cũ"}${splitAlloc.movedTotal > 0 ? `, chuyển ${fmtM(splitAlloc.movedTotal)} tiền đã thu sang đoạn ${seg2Index}` : ""}`;
      const splitDetails = {
        reservationId: original.id, splitStayId, seg1Id: original.id, seg2Id, splitDate,
        oldRoomTypeId: original.roomTypeId, newRoomTypeId: splitTypeId, oldRatePlanId: original.ratePlanId, newRatePlanId: splitNewPlan.id, mode: splitMode,
        seg1Total, seg2Total, seg1Receivable: splitSeg1Receivable,
        movedTotal: splitAlloc.movedTotal, movedChannel: splitAlloc.movedChannel,
        movedCounter: splitAlloc.movedCounter,
        transferIds: [...new Set(transferItems.map((f) => f.transferId))],
      };
      await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_split", entityType: "reservation", entityId: original.id, summary: splitSummary, details: splitDetails });
      await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_split", entityType: "reservation", entityId: seg2Id, summary: splitSummary, details: { ...splitDetails, reservationId: seg2Id } });
      showToast(
        `Đã tách kỳ: đoạn ${seg1Index} ${fmtDate(original.checkIn)} → ${fmtDate(splitDate)} (${roomTypeName(original.roomTypeId)}), đoạn ${seg2Index} ${fmtDate(splitDate)} → ${fmtDate(original.checkOut)} (${roomTypeName(splitTypeId)}).${splitAlloc.movedTotal > 0 ? ` Đã chuyển ${fmtM(splitAlloc.movedTotal)} tiền đã thu sang đoạn ${seg2Index}.` : ""}`,
        "success",
      );
      void loadActivityLogs();
    } finally {
      busyRef.current = false;
      setSplitBusy(false);
    }
  }

  async function combineWithNext() {
    if (!detail || !nextSeg || splitBusy || busyRef.current) return;
    const first = detail;
    const second = nextSeg;
    const check = validateCombine(first, second);
    if (!check.ok) { setAlertMsg(check.error ?? "Không gộp được."); return; }
    const plan = catalog.ratePlans.find((x) => x.id === first.ratePlanId);
    if (!plan) { setAlertMsg("Không tìm thấy gói giá của đoạn này — không tính được tiền sau khi gộp."); return; }
    // S6: hoa don con hieu luc o bat ky doan nao cung chan gop.
    const invBlock = await invoiceBlockFor([first.id, second.id], "gộp lại", second.checkIn);
    if (invBlock) { setAlertMsg(invBlock); return; }
    // S8: ton + phong da gan + dong ban/han che cho khoang keo dai,
    // loai tru doan sau (doan sau dang giu cac dem do).
    const dataWithoutSecond: AvailabilityData = {
      ...availData,
      reservations: availData.reservations.filter((r) => r.id !== second.id),
    };
    const left = roomsLeftRange(dataWithoutSecond, first.roomTypeId, second.checkIn, second.checkOut, first.channelCode);
    if (left.minLeft < 1) {
      setAlertMsg(`Loại phòng ${roomTypeName(first.roomTypeId)} đã hết đêm ${left.worstDate ? fmtDate(left.worstDate) : ""} — gộp lại sẽ bán lố. Giữ nguyên 2 đoạn hoặc đổi loại phòng đoạn sau trước.`);
      return;
    }
    for (const roomNumber of first.roomNumbers) {
      const room = catalog.rooms.find((rm) => rm.number === roomNumber);
      if (!room) continue;
      const fits = roomFits(dataWithoutSecond, room, first.roomTypeId, first.checkIn, second.checkOut, first.id);
      if (!fits.ok) {
        setAlertMsg(`Phòng ${roomNumber} đã gán cho đoạn này không trống hết kỳ sau khi gộp: ${fits.error ?? "trùng phòng/chặn phòng"} — đổi phòng đoạn này hoặc giữ nguyên 2 đoạn.`);
        return;
      }
    }
    const depErr = departureError(restrictions, plan.id, second.checkOut, first.checkOut);
    if (depErr) { setAlertMsg(depErr); return; }
    const stayErr = stayLengthError(restrictions, plan.id, first.checkIn, nightsBetween(first.checkIn, second.checkOut));
    if (stayErr) { setAlertMsg(stayErr); return; }
    const secondPlan = catalog.ratePlans.find((x) => x.id === second.ratePlanId);
    const pricing = combinePricingDetailed({
      first, second, plan, secondPlan, allPlans: catalog.ratePlans,
      overrides: priceOverrides, baseRatePeriods, folioItems, currency,
    });
    const bd = pricing.breakdown;
    const secondNightsBd = bd.perNight.filter((n) => n.date >= second.checkIn);
    if (secondNightsBd.some((n) => n.price === null)) {
      setAlertMsg(`Chưa có giá đêm ${secondNightsBd.filter((n) => n.price === null).map((n) => fmtDate(n.date)).join(", ")} theo gói đoạn này — nhập giá ở Lịch giá rồi gộp lại.`);
      return;
    }
    // S11: gia loi da neo theo tong da chot 2 doan + snapshot ca ky.
    const combinedTotal = pricing.total;
    const combinedNightly = pricing.nightlyRates;
    const oldCombined = first.totalAmount + second.totalAmount;
    const paidCombined = first.paidAmount + second.paidAmount;
    const firstItems = folioItems.filter((f) => f.reservationId === first.id);
    const secondItems = folioItems.filter((f) => f.reservationId === second.id);
    const extrasCombined = folioExtrasTotal(firstItems) + folioExtrasTotal(secondItems);
    const vatCombined = folioServiceVatTotal(firstItems) + folioServiceVatTotal(secondItems);
    const transferredCombined = (first.transferredAmount ?? 0) + (second.transferredAmount ?? 0);
    const taxCombined = computeTaxLines({
      booking: first, items: [...firstItems, ...secondItems],
      nightlyPrices: Object.entries(combinedNightly).map(([date, price]) => ({ date, price })),
    });
    const balanceAfter = combinedTotal + extrasCombined + vatCombined + taxCombined.roomExclusive - paidCombined - transferredCombined;
    // Cap chuyen tien giua dung 2 doan nay (transfer_id; dong cu khop
    // theo so tien/nguon/ngay). Dong chuyen con lai o doan sau la cap
    // voi doan khac — gop se dut cap nen chan.
    const pair = transferItemsBetween(first.id, second.id, folioItems);
    const toVoid = pair.items.filter((f) => !f.voided);
    const pairIds = [...new Set(toVoid.map((f) => f.transferId).filter((x): x is string => !!x))];
    const toMove = secondItems.filter((f) => !toVoid.some((v) => v.id === f.id) && !isTransferItem(f));
    const otherTransfers = secondItems.filter((f) => !f.voided && isTransferItem(f) && !toVoid.some((v) => v.id === f.id));
    if (otherTransfers.length > 0) {
      setAlertMsg("Đoạn sau còn dòng chuyển tiền không khớp cặp với đoạn này (cặp với đoạn khác hoặc dòng cũ trùng số tiền/ngày) — gộp theo thứ tự từ đoạn cuối về trước, hoặc chạy SQL SPLITFIX1 để gắn transfer_id rồi gộp lại.");
      return;
    }
    const okConfirm = await askConfirm(
      `Gộp đoạn ${second.splitIndex ?? ""} (${fmtDate(second.checkIn)} → ${fmtDate(second.checkOut)}, ${roomTypeName(second.roomTypeId)}) vào đoạn này?\n` +
        `Kỳ ở thành ${fmtDate(first.checkIn)} → ${fmtDate(second.checkOut)} ở ${roomTypeName(first.roomTypeId)}.\n` +
        `Tổng tiền phòng: ${fmtM(oldCombined)} → ${fmtM(combinedTotal)}${combinedTotal !== oldCombined ? ` (chênh ${fmtM(Math.abs(combinedTotal - oldCombined))})` : ""}. Đã thu ${fmtM(paidCombined)}${extrasCombined !== 0 || vatCombined !== 0 ? `, phí/VAT ${fmtM(extrasCombined + vatCombined)}` : ""}${transferredCombined > 0 ? `, đã chuyển phải thu ${fmtM(transferredCombined)}` : ""} — ${balanceAfter < 0 ? `thừa ${fmtM(-balanceAfter)}, hoàn lại cho khách sau khi gộp.` : balanceAfter > 0 ? `còn nợ ${fmtM(balanceAfter)}.` : "đủ tiền."}\n` +
        "Khách đi cùng, ghi chú, hoá đơn đã huỷ/phiếu điều chỉnh, phải thu và dòng folio của đoạn sau sẽ chuyển về đoạn này.",
      "Gộp lại",
    );
    if (!okConfirm) return;
    busyRef.current = true;
    setSplitBusy(true);
    // Du lieu doan sau can chuyen (doc thang DB + phan trang).
    const [guestsRes, notesRes, arRes, foliosRes, invoicesRes, roomsRes] = await Promise.all([
      pagedRows((from, to) => supabase.from("reservation_guests").select("*").eq("reservation_id", second.id).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("reservation_notes").select("id").eq("reservation_id", second.id).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("ar_entries").select("id").eq("reservation_id", second.id).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("folios").select("id, name, created_at").eq("reservation_id", second.id).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("invoices").select("*").eq("reservation_id", second.id).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      pagedRows((from, to) => supabase.from("reservation_rooms").select("room_number, locked").eq("reservation_id", second.id).order("room_number", { ascending: true }).range(from, to)),
    ]);
    const loadErr = guestsRes.error ?? notesRes.error ?? arRes.error ?? foliosRes.error ?? invoicesRes.error ?? roomsRes.error;
    if (loadErr) {
      busyRef.current = false; setSplitBusy(false);
      showToast("Không đọc được dữ liệu đoạn sau nên chưa gộp (tránh mất khách/ghi chú/phải thu): " + loadErr.message, "error");
      return;
    }
    type Row = Record<string, unknown>;
    const secondGuests = guestsRes.data as Row[];
    const secondNoteIds = (notesRes.data as Row[]).map((r) => String(r.id));
    const secondArIds = (arRes.data as Row[]).map((r) => String(r.id));
    const secondFolios = foliosRes.data as { id: string; name: string; created_at?: string }[];
    const secondInvoices = invoicesRes.data as Row[];
    const secondRooms = roomsRes.data as { room_number: string; locked?: boolean }[];
    // Khach di cung trung (da sao chep luc tach) thi bo ban o doan sau,
    // khach moi them sau tach thi chuyen ve.
    const guestKeyOf = (firstName: string, lastName: string, email?: string, phone?: string) =>
      `${firstName.trim().toLowerCase()}|${lastName.trim().toLowerCase()}|${(email ?? "").trim().toLowerCase()}|${(phone ?? "").replace(/\D/g, "")}`;
    const firstGuestKeys = new Set(additionalGuests.map((g) => guestKeyOf(g.firstName, g.lastName, g.email, g.phone)));
    const guestsToMove = secondGuests.filter((g) => !firstGuestKeys.has(guestKeyOf(String(g.first_name ?? ""), String(g.last_name ?? ""), g.email as string | undefined, g.phone as string | undefined)));
    const guestsToDelete = secondGuests.filter((g) => !guestsToMove.some((m) => m.id === g.id));
    // Doan truoc chua co folio tuong minh ma doan sau co: phai tao
    // Folio 1 that cho doan truoc, khong thi dong folio_id null cua ca
    // 2 doan bien mat khoi cac tab folio sau khi chuyen folio ve.
    const needsFirstFolio = folios.length === 0 && secondFolios.length > 0;
    const createdFirstFolioId = needsFirstFolio ? `fo-${Date.now()}-splitfix` : null;
    const firstDefaultFolioId = folios[0]?.id ?? createdFirstFolioId;
    const firstNullLines = firstItems.filter((f) => !f.folioId);
    const done: string[] = [];
    const compensate = async () => {
      // Hoan lai theo thu tu nguoc, tot nhat co the; loi bu tru thi bao ro.
      const errs: string[] = [];
      const run = async (label: string, q: PromiseLike<{ error: { message: string } | null }>) => {
        const { error } = await q;
        if (error) errs.push(`${label}: ${error.message}`);
      };
      if (done.includes("secondPatch"))
        await run("trả trạng thái đoạn sau", supabase.from("reservations").update({ status: second.status, split_stay_id: second.splitStayId ?? null, split_index: second.splitIndex ?? null }).eq("id", second.id));
      if (done.includes("firstPatch"))
        await run("trả đoạn trước", supabase.from("reservations").update({ check_out: first.checkOut, total_amount: first.totalAmount, paid_amount: first.paidAmount, nightly_rates: first.nightlyRates ?? null, split_stay_id: first.splitStayId ?? null, split_index: first.splitIndex ?? null }).eq("id", first.id));
      if (done.includes("rooms") && secondRooms.length > 0)
        await run("gán lại phòng đoạn sau", supabase.from("reservation_rooms").insert(secondRooms.map((r) => ({ reservation_id: second.id, room_number: r.room_number, locked: !!r.locked }))));
      if (done.includes("voidTransfers") && toVoid.length > 0)
        await run("mở lại dòng chuyển tiền", supabase.from("folio_items").update({ voided: false }).in("id", toVoid.map((f) => f.id)));
      if (done.includes("folioLines") && toMove.length > 0) {
        for (const f of toMove)
          await run("trả dòng folio", supabase.from("folio_items").update({ reservation_id: second.id, folio_id: f.folioId ?? null }).eq("id", f.id));
      }
      if (done.includes("folios") && secondFolios.length > 0)
        await run("trả folio đoạn sau", supabase.from("folios").update({ reservation_id: second.id }).in("id", secondFolios.map((f) => f.id)));
      if (done.includes("firstFolioLines") && firstNullLines.length > 0)
        await run("trả dòng folio đoạn trước", supabase.from("folio_items").update({ folio_id: null }).in("id", firstNullLines.map((f) => f.id)));
      if (done.includes("firstFolio") && createdFirstFolioId)
        await run("xoá Folio 1 vừa tạo", supabase.from("folios").delete().eq("id", createdFirstFolioId));
      if (done.includes("invoices") && secondInvoices.length > 0)
        await run("trả hoá đơn đoạn sau", supabase.from("invoices").update({ reservation_id: second.id }).in("id", secondInvoices.map((i) => String(i.id))));
      if (done.includes("ar") && secondArIds.length > 0)
        await run("trả phải thu đoạn sau", supabase.from("ar_entries").update({ reservation_id: second.id }).in("id", secondArIds));
      if (done.includes("notes") && secondNoteIds.length > 0)
        await run("trả ghi chú đoạn sau", supabase.from("reservation_notes").update({ reservation_id: second.id }).in("id", secondNoteIds));
      if (done.includes("guestsMove") && guestsToMove.length > 0)
        await run("trả khách đi cùng", supabase.from("reservation_guests").update({ reservation_id: second.id }).in("id", guestsToMove.map((g) => String(g.id))));
      // Khach trung da xoa khong khoi phuc duoc — chi xoa o buoc cuoi.
      return errs;
    };
    const failCombine = async (msg: string) => {
      const errs = await compensate();
      showToast(
        `Gộp lại không thành công: ${msg}` +
          (errs.length > 0 ? ` Hoàn lại chưa trọn (${errs.join("; ")}) — kiểm tra lại 2 đoạn trước khi thao tác tiếp.` : " Đã hoàn lại nguyên trạng 2 đoạn."),
        "error",
      );
    };
    try {
      const step = async (key: string, q: PromiseLike<{ error: { message: string } | null }>): Promise<string | null> => {
        const { error } = await q;
        if (error) return error.message;
        done.push(key);
        return null;
      };
      let err: string | null = null;
      if (createdFirstFolioId)
        err = await step("firstFolio", supabase.from("folios").insert({ id: createdFirstFolioId, reservation_id: first.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, name: "Folio 1" }));
      if (!err && createdFirstFolioId && firstNullLines.length > 0)
        err = await step("firstFolioLines", supabase.from("folio_items").update({ folio_id: createdFirstFolioId }).in("id", firstNullLines.map((f) => f.id)));
      if (!err && guestsToMove.length > 0)
        err = await step("guestsMove", supabase.from("reservation_guests").update({ reservation_id: first.id }).in("id", guestsToMove.map((g) => String(g.id))));
      if (!err && secondNoteIds.length > 0)
        err = await step("notes", supabase.from("reservation_notes").update({ reservation_id: first.id }).in("id", secondNoteIds));
      if (!err && secondArIds.length > 0)
        err = await step("ar", supabase.from("ar_entries").update({ reservation_id: first.id }).in("id", secondArIds));
      if (!err && secondInvoices.length > 0)
        err = await step("invoices", supabase.from("invoices").update({ reservation_id: first.id }).in("id", secondInvoices.map((i) => String(i.id))));
      if (!err && secondFolios.length > 0) {
        // Folio doan sau chuyen ve doan truoc (giu id that); trung ten thi them hau to.
        for (const fo of secondFolios) {
          const name = folios.some((x) => x.name === fo.name) ? `${fo.name} (đoạn sau)` : fo.name;
          err = await step("folios", supabase.from("folios").update({ reservation_id: first.id, name }).eq("id", fo.id));
          if (err) break;
        }
      }
      if (!err && toMove.length > 0) {
        // Dong folio_id null o doan sau vao folio mac dinh THAT cua doan
        // truoc; dong da co folio (vua chuyen ve) giu nguyen folio do.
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
      const remaining = activeSplitSegments.filter((x) => x.id !== second.id);
      const stillSplit = remaining.length > 1;
      if (!err) {
        const { data: rows, error } = await supabase.from("reservations").update({
          check_out: second.checkOut, total_amount: combinedTotal, paid_amount: paidCombined,
          nightly_rates: combinedNightly,
          ...(stillSplit ? {} : { split_stay_id: null, split_index: null }),
        }).eq("id", first.id).eq("status", first.status)
          .eq("check_in", first.checkIn).eq("check_out", first.checkOut)
          .eq("paid_amount", first.paidAmount).eq("total_amount", first.totalAmount)
          .select("id");
        if (error) err = error.message;
        else if (!rows || rows.length === 0) err = "Đoạn này vừa bị sửa ở tab/máy khác — tải lại trang rồi gộp lại.";
        else done.push("firstPatch");
      }
      if (!err) {
        const { data: rows, error } = await supabase.from("reservations").update({
          status: "cancelled", split_stay_id: null, split_index: null,
        }).eq("id", second.id).eq("status", second.status)
          .eq("check_in", second.checkIn).eq("check_out", second.checkOut)
          .eq("paid_amount", second.paidAmount).eq("total_amount", second.totalAmount)
          .select("id");
        if (error) err = error.message;
        else if (!rows || rows.length === 0) err = "Đoạn sau vừa bị sửa ở tab/máy khác — tải lại trang rồi gộp lại.";
        else done.push("secondPatch");
      }
      if (!err && guestsToDelete.length > 0) {
        // Buoc cuoi: xoa ban sao khach trung o doan sau (da co o doan truoc).
        const { error } = await supabase.from("reservation_guests").delete().in("id", guestsToDelete.map((g) => String(g.id)));
        if (error) err = "xoá bản sao khách đi cùng: " + error.message;
      }
      if (err) { await failCombine(err); return; }
      // Cap nhat man hinh sau khi DB xong het.
      setReservations((prev) => prev.map((r) => {
        if (r.id === first.id)
          return { ...r, checkOut: second.checkOut, totalAmount: combinedTotal, paidAmount: paidCombined, nightlyRates: combinedNightly, transferredAmount: transferredCombined, ...(stillSplit ? {} : { splitStayId: undefined, splitIndex: undefined }) };
        if (r.id === second.id)
          return { ...r, status: "cancelled" as ReservationStatus, roomNumbers: [], lockedRooms: [], splitStayId: undefined, splitIndex: undefined };
        return r;
      }));
      setFolioItems((prev) => prev.map((f) => {
        if (createdFirstFolioId && firstNullLines.some((m) => m.id === f.id))
          return { ...f, folioId: createdFirstFolioId };
        if (toMove.some((m) => m.id === f.id))
          return { ...f, reservationId: first.id, folioId: f.folioId ?? firstDefaultFolioId ?? undefined };
        if (toVoid.some((m) => m.id === f.id)) return { ...f, voided: true };
        return f;
      }));
      if (createdFirstFolioId || secondFolios.length > 0)
        setFolios((prev) => [...prev, ...(createdFirstFolioId ? [{ id: createdFirstFolioId, reservationId: first.id, name: "Folio 1" }] : []), ...secondFolios.map((fo) => ({
          id: fo.id, reservationId: first.id,
          name: prev.some((x) => x.name === fo.name) ? `${fo.name} (đoạn sau)` : fo.name,
          createdAt: fo.created_at,
        }))]);
      if (secondInvoices.length > 0)
        setInvoices((prev) => [
          ...secondInvoices.map((row) => ({
            id: String(row.id), reservationId: first.id, number: String(row.number),
            kind: (row.kind ?? "invoice") as Invoice["kind"], status: (row.status ?? "open") as Invoice["status"],
            totalAmount: Number(row.total_amount ?? 0), paidAmount: Number(row.paid_amount ?? 0),
            lines: (row.lines ?? []) as InvoiceLine[], voidedInvoiceId: (row.voided_invoice_id as string | null) ?? undefined,
            createdAt: String(row.created_at ?? ""), guestName: (row.guest_name as string | null) ?? undefined,
            guestTaxId: (row.guest_tax_id as string | null) ?? undefined,
          })),
          ...prev,
        ]);
      if (guestsToMove.length > 0)
        setAdditionalGuests((prev) => [...prev, ...guestsToMove.map((g) => ({
          id: String(g.id), reservationId: first.id,
          firstName: String(g.first_name ?? ""), lastName: String(g.last_name ?? ""),
          email: (g.email as string | null) ?? undefined, phone: (g.phone as string | null) ?? undefined,
          mobile: (g.mobile as string | null) ?? undefined, dob: (g.dob as string | null) ?? undefined,
          gender: (g.gender as string | null) ?? undefined, nationality: (g.nationality as string | null) ?? undefined,
          taxId: (g.tax_id as string | null) ?? undefined, street: (g.street as string | null) ?? undefined,
          apt: (g.apt as string | null) ?? undefined, country: (g.country as string | null) ?? undefined,
          state: (g.state as string | null) ?? undefined, city: (g.city as string | null) ?? undefined,
          roomNumber: (g.room_number as string | null) ?? undefined, photoUrl: (g.photo_url as string | null) ?? undefined,
          isBooker: false, notes: Array.isArray(g.notes) ? (g.notes as AdditionalGuest["notes"]) : [],
        }))]);
      queueChannexDates(stayDates(first.checkIn, second.checkOut));
      const renumErr = stillSplit ? await renumberSegments(remaining.map((x) => x.id === first.id ? { ...x, checkOut: second.checkOut } : x)) : null;
      const combineSummary = `Gộp lại kỳ tách ${first.guestName}: ${fmtDate(first.checkIn)} → ${fmtDate(second.checkOut)} (${roomTypeName(first.roomTypeId)}), tổng tiền phòng ${fmtM(combinedTotal)}`;
      const combineDetails = {
        reservationId: first.id, splitStayId: first.splitStayId, firstId: first.id, secondId: second.id,
        oldCombinedTotal: oldCombined, newTotal: combinedTotal, paidCombined,
        transferIds: pairIds, movedGuests: guestsToMove.length, movedNotes: secondNoteIds.length,
        movedAr: secondArIds.length, movedInvoices: secondInvoices.length, movedFolioLines: toMove.length,
      };
      await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_combined", entityType: "reservation", entityId: first.id, summary: combineSummary, details: combineDetails });
      await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_combined", entityType: "reservation", entityId: second.id, summary: combineSummary, details: { ...combineDetails, reservationId: second.id } });
      if (renumErr)
        showToast(`Đã gộp lại và chuyển đủ dữ liệu, nhưng đánh số lại đoạn lỗi: ${renumErr} — tải lại trang để kiểm tra thứ tự đoạn.`, "error");
      else
        showToast(`Đã gộp lại thành 1 kỳ ${fmtDate(first.checkIn)} → ${fmtDate(second.checkOut)} (${roomTypeName(first.roomTypeId)}), tổng tiền phòng ${fmtM(combinedTotal)}.`, "success");
      void loadActivityLogs();
    } finally {
      busyRef.current = false;
      setSplitBusy(false);
    }
  }

  async function moveToNextSegment() {
    if (!detail || !nextSeg || splitBusy || busyRef.current) return;
    const current = detail;
    const next = nextSeg;
    if (current.status !== "in_house") {
      setAlertMsg("Chỉ chuyển phòng khi khách đang ở đoạn này.");
      return;
    }
    const today = businessDate ?? (todayStr || localToday());
    if (next.checkIn > today) {
      setAlertMsg(
        `Chưa tới ngày chuyển phòng (${fmtDate(next.checkIn)}) — khách chuyển sang đoạn sau vào ngày đó.`,
      );
      return;
    }
    // Doan sau pending (tach tu don pending) van chuyen duoc — khach
    // dang o doan truoc la da xac nhan ca ky.
    const check = canCheckIn(availData, next, { viaSplitMove: true, all: reservations });
    if (!check.ok) {
      setAlertMsg(check.error ?? "Chưa chuyển phòng được.");
      return;
    }
    // CASE14FIX-20261213: 1 popup duy nhat gom canh bao + xac nhan chuyen.
    const okConfirm = await askConfirm(
      `${check.warnings.length > 0 ? `Cảnh báo nhận phòng:\n${check.warnings.join("\n")}\n\n` : ""}Chuyển ${current.guestName} từ phòng ${current.roomNumbers.join(", ") || "—"} (${roomTypeName(current.roomTypeId)}) sang phòng ${next.roomNumbers.join(", ")} (${roomTypeName(next.roomTypeId)})?\nĐoạn này kết thúc hôm nay, đoạn sau bắt đầu ${fmtDate(next.checkIn)} → ${fmtDate(next.checkOut)}. Tiền còn nợ (nếu có) thu ở đoạn cuối khi trả phòng.${check.warnings.length > 0 ? "\n\nNhân viên xác nhận cho khách nhận phòng?" : ""}`,
      check.warnings.length > 0 ? "Xác nhận nhận phòng" : "Chuyển phòng",
    );
    if (!okConfirm) return;
    busyRef.current = true;
    setSplitBusy(true);
    try {
      const assignmentSync = await syncAssignmentCheckout(current, today); // CASE29FIX-20261214
      if (assignmentSync.error) { setAlertMsg("Chưa đồng bộ được ngày kết thúc phòng đã gán nên chưa chuyển phòng: " + assignmentSync.error); return; }
      const okOut = await patchReservation(current.id, { status: "checked_out", actualCheckOutDate: today, earlyCheckout: false },
        { status: "in_house", checkIn: current.checkIn, checkOut: current.checkOut });
      if (!okOut) { await assignmentSync.rollback(); return; }
      const okIn = await patchReservation(next.id, { status: "in_house" },
        { status: next.status, checkIn: next.checkIn, checkOut: next.checkOut });
      if (!okIn) {
        await assignmentSync.rollback(); // CASE29FIX-20261214
        const reverted = await patchReservation(current.id, { status: "in_house", actualCheckOutDate: undefined, earlyCheckout: false },
          { status: "checked_out", checkIn: current.checkIn, checkOut: current.checkOut });
        showToast(reverted
          ? "Chuyển phòng không thành công — đã giữ nguyên trạng thái cũ."
          : "Chuyển phòng không thành công và chưa trả lại được trạng thái đoạn trước — tải lại trang, kiểm tra 2 đoạn rồi sửa tay trạng thái nếu cần.", "error");
        return;
      }
      const hk = await markRoomsDirtyAfterCheckout(HOTEL_ID, current.roomNumbers);
      if (hk.error)
        setAlertMsg(
          `Đã chuyển phòng nhưng chưa chuyển phòng ${current.roomNumbers.join(", ")} sang Chưa dọn: ${hk.error} — đổi tay ở trang Buồng phòng.`,
        );
      const moveSummary = `Chuyển phòng giữa kỳ ${current.guestName}: phòng ${current.roomNumbers.join(", ") || "—"} (${roomTypeName(current.roomTypeId)}) → phòng ${next.roomNumbers.join(", ")} (${roomTypeName(next.roomTypeId)}), đoạn sau ${fmtDate(next.checkIn)} → ${fmtDate(next.checkOut)}`;
      const moveDetails = {
        reservationId: current.id,
        splitStayId: current.splitStayId,
        fromId: current.id,
        toId: next.id,
        fromRooms: current.roomNumbers,
        toRooms: next.roomNumbers,
      };
      await writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: "room_moved",
        entityType: "reservation",
        entityId: current.id,
        summary: moveSummary,
        details: moveDetails,
      });
      await writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: "room_moved",
        entityType: "reservation",
        entityId: next.id,
        summary: moveSummary,
        details: { ...moveDetails, reservationId: next.id },
      });
      showToast(
        `Đã chuyển ${current.guestName} sang phòng ${next.roomNumbers.join(", ")} (${roomTypeName(next.roomTypeId)}).`,
        "success",
      );
      void loadActivityLogs();
    } finally {
      busyRef.current = false;
      setSplitBusy(false);
    }
  }

  // Keo don dang o sang loai khac tren Lich phong -> mo thang hop Tach ky
  // (Lich phong gui yeu cau qua sessionStorage, giong gia han don kenh).
  useEffect(() => {
    if (loading || !detail) return;
    try {
      const raw = window.sessionStorage.getItem("pms-split-prefill");
      if (!raw) return;
      window.sessionStorage.removeItem("pms-split-prefill");
      const pre = JSON.parse(raw) as {
        reservationId?: string;
        splitDate?: string;
        splitTypeId?: string;
      };
      if (pre.reservationId === detail.id)
        openSplit({ splitDate: pre.splitDate, splitTypeId: pre.splitTypeId });
    } catch {
      // Bo qua yeu cau tach loi — le tan van bam nut Tach ky duoc.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, detail?.id]);

  useEffect(() => {
    if (!splitOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSplitOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [splitOpen]);

  // Ghi chu cu o cot note cua don (neu co) hien nhu 1 ghi chu dau tien.
  const allNotes: Note[] = specialRequestText(detail?.note)
    ? [{ id: "legacy", author: "Yêu cầu đặc biệt", body: specialRequestText(detail?.note), createdAt: "" }, ...notes]
    : notes;

  const inputCls = "rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary";

  // GUEST2 — form cua khach dang chon trong tab Khach (tinh truoc khi ve).
  const gf = guestForm(guestSel);
  const gfIsBooker = guestSel === "booker";
  const gfIsNew = guestSel === "new";
  const gfStaleRoom = !gfIsBooker && !gfIsNew && gf.roomNumber !== "" && detail !== null && !detail.roomNumbers.includes(gf.roomNumber);
  const gfCountryOpts = (v: string) => (v !== "" && !COUNTRIES.includes(v) ? [v, ...COUNTRIES] : COUNTRIES);
  const gfNotesCount = gfIsBooker ? guestNotes.filter((n) => !n.archived).length : selectedGuest ? selectedGuest.notes.filter((n) => !n.archived).length : 0;

  if (loading) {
    return (
      <div>
        <p className="mt-10 text-sm text-muted">Đang tải chi tiết đơn...</p>
      </div>
    );
  }

  if (loadError || !detail) {
    return (
      <div>
        <Link href={`/${HOTEL_ID}/reservations`} className="text-sm font-medium text-primary hover:underline">← Về danh sách Đặt phòng</Link>
        <div className="cb-card mt-4 p-6 text-center">
          <h1 className="text-xl font-bold text-ink">Không tìm thấy đơn này</h1>
          <p className="mt-2 text-sm text-muted">{loadError || `Không có đơn ${RES_ID} ở khách sạn này.`}</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <Link href={`/${HOTEL_ID}/reservations`} className="text-sm font-medium text-primary hover:underline">← Về danh sách Đặt phòng</Link>

      {/* header — Cloudbeds: ten khach + trang thai + so con no + nut hanh dong chinh */}
      <div className="cb-card mt-3 border-t-4 border-t-primary p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-extrabold tracking-tight text-ink">{detail.guestName}</h1>
              {earlyCheckoutLabel(detail) && <span className="rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">{earlyCheckoutLabel(detail)}</span>} {/* CASE29FIX-20261214 */}
              {balance > 0 && (
                <span className="rounded-full bg-danger-soft px-3 py-1 text-xs font-semibold text-danger">Còn nợ {fmtM(balance)}</span>
              )}
              {balance < 0 && (
                <span className="rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">Cần hoàn khách {fmtM(-balance)}</span>
              )}
              {isGroup && (
                <span className="rounded-full bg-primary-soft px-3 py-1 text-xs font-semibold text-primary">Tổng cả nhóm {fmtM(groupTotal)} · Còn nợ cả nhóm {fmtM(groupBalance)}</span>
              )}
              {isSplitStay && (
                <span className="rounded-full bg-primary-soft px-3 py-1 text-xs font-semibold text-primary">
                  Tách kỳ · Đoạn {splitSegNo}/{activeSplitSegments.length} · {splitCombinedBalance > 0 ? `Còn nợ cả kỳ ${fmtM(splitCombinedBalance)}` : splitCombinedBalance < 0 ? `Thừa cả kỳ ${fmtM(-splitCombinedBalance)}` : "Cả kỳ đã đủ tiền"}
                </span>
              )}
              {detail.isLongStay && (
                <span className="rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">Dài hạn</span>
              )}
              {balance === 0 && totalDue > 0 && (
                <span className="rounded-full bg-success-soft px-3 py-1 text-xs font-semibold text-success">Đã thanh toán đủ</span>
              )}
            </div>
            <p className="mt-1 text-sm text-muted">
              {detail.id} · {roomTypeName(detail.roomTypeId)}{detail.roomNumbers.length > 0 ? ` · Phòng ${detail.roomNumbers.join(", ")}` : " · Chưa gán phòng"}
            </p>
            {(detail.tags ?? []).length > 0 && (
              <div className="mt-2"><GuestTagChips tags={detail.tags ?? []} /></div>
            )}
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="flex flex-wrap items-center justify-end gap-2">
              {headerStatusOptions.length > 0 ? (
                <div ref={statusMenuRef} className="relative">
                  <button onClick={() => setStatusMenuOpen((v) => !v)} className="flex items-center gap-1.5 rounded-full bg-[var(--nui-bg)] px-3 py-1 text-xs font-semibold text-ink">
                    <span className={`inline-block h-2 w-2 rounded-full ${STATUS_STYLES[detail.status].split(" ")[0]}`} />
                    {STATUS_EN[detail.status]}
                    <span className="text-muted">▾</span>
                  </button>
                  {statusMenuOpen && (
                    <div className="absolute left-0 top-full z-40 mt-1 w-56 rounded-xl border border-line bg-surface py-1 shadow-lg">
                      {headerStatusOptions.map((s) => (
                        <button key={s} onClick={() => { setStatusMenuOpen(false); changeStatus(detail.id, s); }} className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ink hover:bg-[var(--nui-bg)]">
                          <span className={`inline-block h-2.5 w-2.5 rounded-full ${STATUS_STYLES[s].split(" ")[0]}`} />
                          {STATUS_EN[s]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <span className="flex items-center gap-1.5 rounded-full bg-[var(--nui-bg)] px-3 py-1 text-xs font-semibold text-ink">
                  <span className={`inline-block h-2 w-2 rounded-full ${STATUS_STYLES[detail.status].split(" ")[0]}`} />
                  {STATUS_EN[detail.status]}
                </span>
              )}
            <div className="relative">
              <button onClick={() => setActionsOpen((v) => !v)} className="cb-btn-primary px-5 py-2 text-sm font-bold tracking-wide">ACTIONS ▾</button>
              {actionsOpen && (
                <>
                  <button className="fixed inset-0 z-10 cursor-default" onClick={() => setActionsOpen(false)} aria-label="Đóng menu" />
                  <div className="absolute right-0 top-11 z-20 max-h-[80vh] w-72 overflow-y-auto rounded-xl border border-line bg-surface py-1 shadow-lg">
                    <div className="px-4 pb-1 pt-2 text-xs font-bold tracking-wide text-muted">INVOICE</div>
                    <button onClick={() => { setActionsOpen(false); openInvoiceDrawer(); }} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99]">Generate New Invoice</button>
                    <button onClick={() => { setActionsOpen(false); setEmailInvoice(null); setEmailCompose("invoice"); }} disabled={!latestInvoice} title={!latestInvoice ? "Tạo hoá đơn trước rồi mới gửi email" : undefined} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99] disabled:opacity-50">Email Invoice{latestInvoice ? ` (${latestInvoice.number})` : ""}</button>
                    <div className="mx-4 my-1 border-t border-line" />
                    <div className="px-4 pb-1 pt-2 text-xs font-bold tracking-wide text-muted">EMAIL</div>
                    <button onClick={() => { setActionsOpen(false); setEmailCompose("folio"); }} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99]">Email Folio</button>
                    <button onClick={() => { setActionsOpen(false); setEmailCompose("custom"); }} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99]">Compose Message</button>
                    <button onClick={() => { setActionsOpen(false); setEmailCompose("confirmation"); }} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99]">Email Confirmation</button>
                    <button onClick={() => { setActionsOpen(false); setTab("email"); }} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99]">Email Messages</button>
                    <div className="mx-4 my-1 border-t border-line" />
                    <div className="px-4 pb-1 pt-2 text-xs font-bold tracking-wide text-muted">PRINT</div>
                    <button onClick={() => { setActionsOpen(false); window.open(`/print/folio/${detail.id}`, "_blank"); }} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99]">Print Folio</button>
                    <button onClick={() => { setActionsOpen(false); printConfirmation(); }} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99]">Print Confirmation</button>
                    <button onClick={() => { setActionsOpen(false); printLatestInvoice(); }} disabled={!latestInvoice} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99] disabled:opacity-50">Print Invoice{latestInvoice ? ` (${latestInvoice.number})` : ""}</button>
                    <div className="mx-4 my-1 border-t border-line" />
                    <div className="px-4 pb-1 pt-2 text-xs font-bold tracking-wide text-muted">EXPORT</div>
                    <button onClick={() => { setActionsOpen(false); exportFolioXls(); }} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99]">Export to XLS</button>
                    <button onClick={() => { setActionsOpen(false); window.open(`/print/folio/${detail.id}`, "_blank"); }} className="block w-full px-4 py-2.5 text-left text-sm transition hover:bg-[var(--nui-bg)] active:scale-[0.99]">Export to PDF</button>
                  </div>
                </>
              )}
            </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
            {detail.status === "pending" && (
              <button onClick={() => changeStatus(detail.id, "confirmed")} className="cb-btn-primary px-4 py-2 text-sm">Duyệt đơn</button>
            )}
            {detail.status === "confirmed" && (
              <button onClick={() => changeStatus(detail.id, "in_house")} className="cb-btn-primary px-4 py-2 text-sm">Nhận phòng</button>
            )}
            {detail.status === "in_house" && nextSeg && (
              <button onClick={moveToNextSegment} disabled={splitBusy} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">Chuyển phòng</button>
            )}
            {detail.status === "in_house" && (
              <button onClick={() => changeStatus(detail.id, "checked_out")} className={nextSeg ? "cb-btn-ghost px-4 py-2 text-sm" : "cb-btn-primary px-4 py-2 text-sm"}>{nextSeg ? "Trả phòng toàn kỳ" : "Trả phòng"}</button>
            )}
            {detail.status === "in_house" && (
              <button onClick={() => void openWalkOut()} disabled={role !== "admin"} title={role !== "admin" ? "Chỉ admin mới xác nhận khách bỏ đi còn nợ" : undefined} className="rounded-lg border border-danger px-4 py-2 text-sm font-semibold text-danger transition hover:bg-danger-soft active:scale-95 disabled:opacity-50">Khách bỏ đi còn nợ</button>
            )}
            {!["cancelled", "no_show", "checked_out"].includes(detail.status) && (
              <button onClick={openEdit} className="cb-btn-ghost px-4 py-2 text-sm">Edit Reservation</button>
            )}
            {["pending", "confirmed", "in_house"].includes(detail.status) && (
              <button onClick={() => openSplit()} className="cb-btn-ghost px-4 py-2 text-sm">Tách kỳ</button>
            )}
            {["pending", "confirmed", "in_house"].includes(detail.status) && (
              <button onClick={openExtend} className="cb-btn-ghost px-4 py-2 text-sm">Gia hạn</button>
            )}
            {detail.status === "confirmed" && (
              <button onClick={() => changeStatus(detail.id, "no_show")} className="cb-btn-ghost px-4 py-2 text-sm">Khách không đến</button>
            )}
            {["pending", "confirmed"].includes(detail.status) && (
              <button onClick={() => changeStatus(detail.id, "cancelled")} className="rounded-lg border border-danger px-4 py-2 text-sm font-semibold text-danger hover:bg-danger-soft">Huỷ đơn</button>
            )}
            {/* Nut khoa phong (LOCK2b): nut gon, cung hang voi cac nut hanh dong. */}
            {/* Nut khoa chi co nghia khi don con hieu luc (khoa de tranh keo
                nham tren Lich phong) — don da tra / da huy / khong den thi
                keo da bi chan san nen nut nay khong co tac dung. */}
            {["pending", "confirmed", "in_house"].includes(detail.status) && detail.roomNumbers.map((n) => {
              const locked = (detail.lockedRooms ?? []).includes(n);
              return (
                <button
                  key={n}
                  onClick={() => toggleLock(n)}
                  title={locked ? "Bấm để mở khoá phòng" : "Bấm để khoá phòng, tránh kéo nhầm trên Lịch phòng"}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-semibold ${locked ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink hover:bg-surface-muted"}`}
                >
                  {locked ? <IconLock className="h-4 w-4" /> : <IconLockOpen className="h-4 w-4" />}
                  {locked ? `Đã khoá ${n}` : `Khoá ${n}`}
                </button>
              );
            })}
            </div>
          </div>
        </div>
        {/* EMAIL3-20261216 — thanh thong tin Cloudbeds duoi header. */}
        <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4 text-sm sm:grid-cols-3 lg:grid-cols-9">
          {[
            ["Check-In", fmtDate(detail.checkIn)],
            ["Check-Out", fmtDate(detail.checkOut)],
            ["Nights", String(detailNights)],
            ["Reservation Date", fmtDate(detail.createdAt)],
            ["Guests", `${detail.adults ?? detail.guests} người lớn${detail.children ? ` · ${detail.children} trẻ em` : ""}`],
            ["ETA", "—"],
            ["Source", bookingSourceLabel(detail.channelCode, detail.sourceId ? sourceNames.get(detail.sourceId) : null, detail.channexBookingId)],
            ["Payment", detail.paymentCollector === "channel_collect" ? `${getChannelName(detail.channelCode)} thu hộ` : "Khách sạn thu"],
            ["Rate Plan", detailPlan?.name ?? detail.ratePlanId ?? "—"],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0"><div className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</div><div className="mt-0.5 truncate font-semibold text-ink" title={value}>{value}</div></div>
          ))}
        </div>
      </div>
      {pendingChannex && (
        <div className="mt-4 rounded-xl border border-warning bg-warning-soft p-4 text-sm text-ink">
          <p className="font-bold">Kênh đã sửa đơn đang ở/đã trả — chưa áp dụng</p>
          <p className="mt-1">{String(pendingChannex.payload.summary ?? "Kiểm tra sửa đổi từ kênh trước khi áp dụng.")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button disabled={channexReviewBusy} onClick={() => void reviewChannex(true)} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">Áp dụng sửa đổi</button>
            <button disabled={channexReviewBusy} onClick={() => void reviewChannex(false)} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">Giữ nguyên trong PMS</button>
          </div>
        </div>
      )}

      {isGroup && detail && (
        <div className="cb-card mt-4 p-5">
          <h2 className="text-base font-bold text-ink">Các phòng trong đơn</h2>
          <p className="mt-1 text-sm text-muted">Đơn nhóm {groupMembers.length} phòng — bấm 1 dòng để mở phòng đó.</p>
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-muted">
                <th className="py-2 pr-2">Phòng</th>
                <th className="py-2 pr-2">Loại phòng</th>
                <th className="py-2 pr-2">Ngày ở</th>
                <th className="py-2 pr-2">Khách</th>
                <th className="py-2 pr-2 text-right">Tiền phòng kỳ ở</th>
                <th className="py-2 text-right">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {groupMembers.map((m) => (
                <tr key={m.id} className="cursor-pointer border-t border-line hover:bg-primary-soft" onClick={() => router.push(`/${HOTEL_ID}/reservations/${m.id}`)}>
                  <td className="py-2 pr-2 font-medium">{m.roomNumbers.length > 0 ? m.roomNumbers.join(", ") : "Chưa gán"}</td>
                  <td className="py-2 pr-2">{roomTypeName(m.roomTypeId)}</td>
                  <td className="py-2 pr-2">{fmtDate(m.checkIn)} → {fmtDate(m.checkOut)}</td>
                  <td className="py-2 pr-2">{m.guests}</td>
                  <td className="py-2 pr-2 text-right">{fmtM(segmentCurrentTotal(m))}{segmentOriginalNote(m)}{segmentKeepMoneyNote(m)}</td>
                  <td className="py-2 text-right">{STATUS_LABELS[m.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {moveDue && nextSeg && (
        <div className="cb-card mt-4 p-5" style={{ borderLeft: "4px solid var(--nui-warning)" }}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink">
              <span className="font-bold">Hôm nay khách chuyển phòng:</span> sang {roomTypeName(nextSeg.roomTypeId)}
              {nextSeg.roomNumbers.length > 0 ? ` phòng ${nextSeg.roomNumbers.join(", ")}` : " (chưa gán phòng — gán trên Lịch phòng trước)"}
              {" "}({fmtDate(nextSeg.checkIn)} → {fmtDate(nextSeg.checkOut)}).
            </p>
            <button onClick={moveToNextSegment} disabled={splitBusy} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">Chuyển phòng</button>
          </div>
        </div>
      )}

      {isSplitStay && detail && (
        <div className="cb-card mt-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-ink">Kỳ ở gồm {activeSplitSegments.length} đoạn</h2>
              <p className="mt-1 text-sm text-muted">
                Khách chuyển phòng giữa kỳ — bấm 1 dòng để mở đoạn đó. Còn nợ cả kỳ:{" "}
                <span className="font-semibold text-ink">
                  {splitCombinedBalance > 0 ? fmtM(splitCombinedBalance) : splitCombinedBalance < 0 ? `Thừa ${fmtM(-splitCombinedBalance)}` : "Đã đủ tiền"}
                </span>
              </p>
            </div>
            {nextSeg && (
              <button onClick={combineWithNext} disabled={splitBusy} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">Gộp lại với đoạn sau</button>
            )}
          </div>
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-muted">
                <th className="py-2 pr-2">Đoạn</th>
                <th className="py-2 pr-2">Loại phòng</th>
                <th className="py-2 pr-2">Phòng</th>
                <th className="py-2 pr-2">Ngày ở</th>
                <th className="py-2 pr-2 text-right">Tiền phòng kỳ ở</th>
                <th className="py-2 pr-2 text-right">Còn nợ</th>
                <th className="py-2 text-right">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {splitSegments.map((s) => {
                const bal = segmentBalanceDue(s, folioItems);
                const activeIdx = activeSplitSegments.findIndex((x) => x.id === s.id);
                return (
                  <tr
                    key={s.id}
                    className={`border-t border-line ${s.id === detail.id ? "bg-primary-soft" : "cursor-pointer hover:bg-primary-soft"}`}
                    onClick={() => { if (s.id !== detail.id) router.push(`/${HOTEL_ID}/reservations/${s.id}`); }}
                  >
                    <td className="py-2 pr-2 font-medium">{activeIdx >= 0 ? `Đoạn ${activeIdx + 1}` : "Đã huỷ"}{s.id === detail.id ? " (đang mở)" : ""}</td>
                    <td className="py-2 pr-2">{roomTypeName(s.roomTypeId)}</td>
                    <td className="py-2 pr-2">{s.roomNumbers.length > 0 ? s.roomNumbers.join(", ") : "Chưa gán"}</td>
                    <td className="py-2 pr-2">{fmtDate(s.checkIn)} → {fmtDate(s.checkOut)}</td>
                    <td className="py-2 pr-2 text-right">{fmtM(segmentCurrentTotal(s))}{segmentOriginalNote(s)}{segmentKeepMoneyNote(s)}</td>
                    <td className="py-2 pr-2 text-right">{bal > 0 ? fmtM(bal) : bal < 0 ? `Thừa ${fmtM(-bal)}` : "—"}</td>
                    <td className="py-2 text-right">{STATUS_LABELS[s.status]}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Yeu cau dac biet — hop rieng tren tab, kieu Cloudbeds (SPECREQ2):
          luon hien, khong co ghi chu thi bao "chua co" de thay duoc hop. */}
      <div className="cb-card mt-4 p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-bold text-ink">Yêu cầu đặc biệt</h2>
          {!reqEditing && (
            <button onClick={() => { setReqDraft(specialRequestText(detail.note)); setReqEditing(true); }} className="cb-btn-ghost px-3 py-1 text-xs">Sửa</button>
          )}
        </div>
        {reqEditing ? (
          <div className="mt-2">
            <textarea value={reqDraft} onChange={(e) => setReqDraft(e.target.value)} rows={3} className="w-full rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary" placeholder="Tầng cao, phòng yên tĩnh, nhận sớm..." />
            <div className="mt-2 flex gap-2">
              <button onClick={() => void saveSpecialRequest()} disabled={reqSaving} className="cb-btn-primary px-3 py-1.5 text-xs disabled:opacity-50">{reqSaving ? "Đang lưu..." : "Lưu"}</button>
              <button onClick={() => setReqEditing(false)} className="cb-btn-ghost px-3 py-1.5 text-xs">Huỷ</button>
            </div>
          </div>
        ) : specialRequestText(detail.note) ? (
          <>
            <p className="mt-2 whitespace-pre-wrap text-sm text-muted">
              {reqExpanded || specialRequestText(detail.note).length <= 400 ? specialRequestText(detail.note) : `${specialRequestText(detail.note).slice(0, 400)}…`}
            </p>
            {specialRequestText(detail.note).length > 400 && (
              <div className="mt-3 text-center">
                <button onClick={() => setReqExpanded((v) => !v)} className="cb-btn-primary px-3 py-1 text-xs">
                  {reqExpanded ? "Thu gọn" : "Xem thêm"}
                </button>
              </div>
            )}
          </>
        ) : (
          <p className="mt-2 text-sm text-muted">Chưa có yêu cầu đặc biệt nào cho đơn này.</p>
        )}
      </div>

      {/* CASE23FIX2-20261213 — trả phòng muộn: yêu cầu/duyệt/miễn phí, phí Folio. */}
      {["pending", "confirmed", "in_house"].includes(detail.status) && (
        <div className="cb-card mt-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-ink">Trả phòng muộn</h2>
            {lateCheckoutLabel(detail) && <span className="rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">{lateCheckoutLabel(detail)}</span>}
          </div>
          <p className="mt-1 text-sm text-muted">
            Giờ trả chuẩn {latePolicy.standardTime}. {latePolicy.offered ? `Chính sách: trả muộn tới ${latePolicy.lateTime}, phí ${latePolicy.feeType === "percent" ? `${latePolicy.fee}% tổng tiền phòng` : fmtM(latePolicy.fee)}.` : "Khách sạn chưa bật chính sách trả muộn — nhân viên vẫn ghi yêu cầu và quyết định tại quầy."} Duyệt trả muộn không đổi ngày đi và không giữ thêm tồn phòng.
          </p>
          {lateCheckoutConflictText(detail, reservations) && <p className="mt-2 text-sm font-medium text-warning">⚠ {lateCheckoutConflictText(detail, reservations)} — duyệt trả muộn có thể làm khách mới chưa có phòng.</p>}
          {lateCheckoutChannelWarning(detail) && <p className="mt-2 text-sm text-muted">⚠ {lateCheckoutChannelWarning(detail)}</p>}
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-sm text-ink">Giờ trả muộn
              <input type="time" value={lateTimeDraft} onChange={(e) => setLateTimeDraft(e.target.value)} className="mt-1 block rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary" />
            </label>
            <label className="text-sm text-ink">Phí ({currency})
              <input type="number" min={0} value={lateFeeDraft} onChange={(e) => setLateFeeDraft(e.target.value)} className="mt-1 block w-40 rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary" />
            </label>
            <button disabled={lateBusy} onClick={() => void saveLateCheckout("requested")} className="cb-btn-ghost px-3 py-2 text-xs disabled:opacity-50">Ghi yêu cầu</button>
            <button disabled={lateBusy} onClick={() => void saveLateCheckout("approved")} className="cb-btn-primary px-3 py-2 text-xs disabled:opacity-50">Duyệt có phí</button>
            <button disabled={lateBusy} onClick={() => void saveLateCheckout("free")} className="cb-btn-ghost px-3 py-2 text-xs disabled:opacity-50">Duyệt miễn phí</button>
            <button disabled={lateBusy} onClick={() => void saveLateCheckout("declined")} className="cb-btn-ghost px-3 py-2 text-xs disabled:opacity-50">Không duyệt</button>
          </div>
        </div>
      )}

      {/* tab bar — 8 tab nhu Cloudbeds */}
      <div className="mt-4 flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`rounded-t-lg px-4 py-2.5 text-sm font-semibold ${
              tab === t.key
                ? "border-b-2 border-primary bg-surface text-primary"
                : "text-muted hover:bg-surface hover:text-ink"
            }`}
          >
            {t.label}
            {t.key === "notes" && allNotes.length > 0 ? ` (${allNotes.length})` : ""}
          </button>
        ))}
      </div>

      {/* ---------- tab Cho o ---------- */}
      {tab === "stay" && (
        <div className="cb-card mt-4 p-5 text-sm">
          {editing ? (
            <EditReservation
              hotelId={HOTEL_ID}
              booking={detail}
              accommodations={groupMembers.length > 1 ? groupMembers : activeSplitSegments.length > 1 ? activeSplitSegments : [detail]}
              roomTypes={catalog.roomTypes}
              ratePlans={catalog.ratePlans}
              availData={availData}
              priceOverrides={priceOverrides}
              baseRatePeriods={baseRatePeriods}
              restrictions={restrictions}
              folioItems={detailExtras}
              allFolioItems={folioItems}
              issuedInvoices={liveInvoices} // CASE11FIX-20261213
              today={todayStr}
              role={role}
              currency={currency}
              formatMoney={fmtM}
              askConfirm={askConfirm}
              onSelectAccommodation={(item) => router.push(`/${HOTEL_ID}/reservations/${item.id}`)}
              onCancel={() => setEditing(false)}
              onSave={saveEdit}
            />
          ) : (
            <div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="border-b-2 border-line">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted">Loại phòng</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted">Phòng</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted">Gói giá</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted">Ngày đến</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted">Ngày đi</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted">Khách</th>
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted">Đêm</th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-muted">Tiền phòng kỳ ở</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-t border-[var(--nui-bg)]">
                      <td className="px-3 py-3 font-medium">{roomTypeName(detail.roomTypeId)}</td>
                      <td className="px-3 py-3">{detail.roomNumbers.length ? detail.roomNumbers.join(", ") : "Chưa gán"}</td>
                      <td className="px-3 py-3">{detailPlan?.name ?? detail.ratePlanId}</td>
                      <td className="px-3 py-3">{fmtDate(detail.checkIn)}</td>
                      <td className="px-3 py-3">{fmtDate(detail.checkOut)}</td>
                      <td className="px-3 py-3">{detail.adults ?? detail.guests} người lớn{(detail.children ?? 0) > 0 ? `, ${detail.children} trẻ em` : ""}</td>
                      <td className="px-3 py-3">{detailNights}</td>
                      <td className="px-3 py-3 text-right font-semibold">{fmtM(segmentCurrentTotal(detail))}{segmentOriginalNote(detail)}{segmentKeepMoneyNote(detail)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="mt-4 space-y-2">
                <DetailRow label="Số điện thoại" value={detail.guestPhone || "—"} />
                <DetailRow label="Thu tiền bởi" value={detail.paymentCollector === "channel_collect" ? "Kênh thu hộ" : "Khách sạn tự thu"} />
                <DetailRow label="Nguồn đặt phòng" value={bookingSourceLabel(detail.channelCode, detail.sourceId ? sourceNames.get(detail.sourceId) : null, detail.channexBookingId)} /> {/* CASE38FIX-20261215 */}
                <DetailRow label="Ngày đặt" value={fmtDate(detail.createdAt)} />
              </div>
              {["pending", "confirmed", "in_house"].includes(detail.status) && extending && (
                <div className="mt-4 rounded-xl border border-line p-4">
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
                  {extAltRooms.length > 0 && (<div className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning"><div className="font-semibold">Phòng hiện tại đã có khách đêm thêm — khách có thể chuyển sang phòng trống cùng loại:</div>{extAltRooms.map((rn) => (<button key={rn} onClick={() => saveExtend(rn)} className="mt-2 block w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-ink">Gia hạn chuyển sang phòng {rn} · thêm {fmtM(extAltAdded)} · khách chuyển phòng ngày {fmtDate(detail.checkOut)}</button>))}</div>)}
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
                                    <button key={room.number} onClick={() => upgradeBlockingBooking(b, room.number, diff)} className="block w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-ink">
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
                    <button onClick={() => saveExtend()} className="cb-btn-primary px-3 py-2 text-sm">{extIsChannel ? "Tạo đơn trực tiếp cho đêm thêm" : "Xác nhận gia hạn"}</button>
                    <button onClick={() => setExtending(false)} className="cb-btn-ghost px-3 py-2 text-sm">Huỷ</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ---------- tab Folio (kieu Cloudbeds, FOLIO1) ---------- */}
      {tab === "folio" && (
        <div className="mt-4 flex gap-4">
          {/* Sidebar: danh sach folio */}
          <div className="w-52 shrink-0">
            <div className="cb-card p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-muted">Folios</span>
              </div>
              <div className="mt-2 space-y-1">
                {folioList.map((fo) => (
                  <div key={fo.id} className={`flex items-center gap-1 rounded-lg px-2 py-2 ${folioId === fo.id ? "bg-[var(--nui-bg)]" : ""}`}>
                    <button onClick={() => { setFolioId(fo.id); setMoveSel([]); }} className="min-w-0 flex-1 text-left">
                      <span className={`block truncate text-sm font-medium ${folioId === fo.id ? "text-ink" : "text-muted"}`}>{fo.name}</span>
                      <span className="block text-xs text-muted">{folioBalance(fo.id) > 0 ? `Còn nợ ${fmtM(folioBalance(fo.id))}` : folioBalance(fo.id) < 0 ? `Thừa ${fmtM(-folioBalance(fo.id))}` : "Đã thanh toán đủ"}</span>
                    </button>
                    {folios.length > 0 && fo.id !== "default" && (
                      <>
                        <button onClick={() => { setRenameId(fo.id); setRenameName(fo.name); }} disabled={role !== "admin"} className="text-muted hover:text-ink disabled:opacity-40" title={role !== "admin" ? "Chỉ admin mới được đổi tên folio" : "Đổi tên folio"}>✎</button>
                        <button onClick={() => deleteFolio(fo.id)} disabled={role !== "admin"} className="text-danger disabled:opacity-40" title={role !== "admin" ? "Chỉ admin mới được xoá folio" : "Xoá folio"}>✕</button>
                      </>
                    )}
                  </div>
                ))}
              </div>
              {renameId && (
                <div className="mt-2 flex gap-1">
                  <input value={renameName} onChange={(e) => setRenameName(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-line px-2 py-1 text-sm outline-none focus:border-primary" />
                  <button onClick={saveRenameFolio} className="cb-btn-primary px-2 py-1 text-xs">Lưu</button>
                  <button onClick={() => setRenameId("")} className="cb-btn-ghost px-2 py-1 text-xs">Huỷ</button>
                </div>
              )}
              <div className="mt-3 flex gap-1">
                <input value={newFolioName} onChange={(e) => setNewFolioName(e.target.value)} disabled={role !== "admin"} title={role !== "admin" ? "Chỉ admin mới được thêm folio" : undefined} placeholder="Tên folio mới" className="min-w-0 flex-1 rounded-lg border border-line px-2 py-2 text-sm outline-none focus:border-primary disabled:opacity-50" />
                <button onClick={addFolio} disabled={role !== "admin"} title={role !== "admin" ? "Chỉ admin mới được thêm folio" : undefined} className="cb-btn-ghost px-2 py-2 text-xs font-semibold disabled:opacity-50">+ ADD FOLIO</button>
              </div>
              <p className="mt-2 text-xs text-muted">Folio 1 giữ tiền phòng. Tạo thêm folio khi có bên khác trả (công ty, đại lý): chuyển dòng sang folio đó. Hoá đơn xuất theo từng folio — mở ngăn hoá đơn sẽ mặc định folio đang xem.</p>
            </div>
          </div>

          {/* Cot chinh */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-2">
              <div className="relative">
                <button onClick={() => setMenuOpen(menuOpen === "pay" ? "" : "pay")} className="rounded-full px-4 py-2 text-sm font-semibold text-white" style={{ background: "#1db584" }}>ADD/REFUND PAYMENT ▾</button>
                {menuOpen === "pay" && (
                  <>
                    <button className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen("")} aria-label="Đóng menu" />
                    <div className="absolute left-0 top-11 z-20 w-56 overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
                      <button onClick={() => openFolioDrawer("pay")} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Add Payment</button>
                      <button onClick={() => openFolioDrawer("refund")} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Refund Payment</button>
                    </div>
                  </>
                )}
              </div>
              <div className="relative">
                <button onClick={() => setMenuOpen(menuOpen === "charge" ? "" : "charge")} className="rounded-full px-4 py-2 text-sm font-semibold text-white" style={{ background: "#1db584" }}>ADD/ADJUST CHARGE ▾</button>
                {menuOpen === "charge" && (
                  <>
                    <button className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen("")} aria-label="Đóng menu" />
                    <div className="absolute left-0 top-11 z-20 w-56 overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
                      <button onClick={() => openFolioDrawer("adjust")} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Adjust Charge</button>
                      <button onClick={() => openFolioDrawer("revenue")} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Add Room Revenue</button>
                      <button onClick={() => openFolioDrawer("service")} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Thêm sản phẩm/dịch vụ</button>
                    </div>
                  </>
                )}
              </div>
              <button onClick={openInvoiceDrawer} className="rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink">Tạo hoá đơn</button>
            </div>
            {moveSel.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-[var(--nui-bg)] px-3 py-2 text-sm">
                <span>Đã chọn {moveSel.length} dòng — chuyển sang</span>
                <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm outline-none">
                  <option value="">Chọn folio đích…</option>
                  {folioList.filter((f) => f.id !== folioId).map((f) => (<option key={f.id} value={f.id}>{f.name}</option>))}
                </select>
                <button onClick={moveSelectedFolios} className="cb-btn-primary px-3 py-1.5 text-xs">Chuyển</button>
                <button onClick={() => { setMoveSel([]); setMoveTo(""); }} className="cb-btn-ghost px-3 py-1.5 text-xs">Bỏ chọn</button>
              </div>
            )}

            {/* Bo loc */}
            <div className="cb-card mt-3 p-4">
              <button onClick={() => setFOpen((v) => !v)} className="flex w-full items-center justify-between text-sm font-bold text-ink">
                <span>Filter</span><span className="text-muted">{fOpen ? "▴" : "▾"}</span>
              </button>
              {fOpen && (
                <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
                  <label className="text-xs text-muted">Từ ngày
                    <input type="date" value={fFrom} onChange={(e) => setFFrom(e.target.value)} className="mt-1 w-full rounded-lg border border-line px-2 py-2 text-sm text-ink outline-none" />
                  </label>
                  <label className="text-xs text-muted">Đến ngày
                    <input type="date" value={fTo} onChange={(e) => setFTo(e.target.value)} className="mt-1 w-full rounded-lg border border-line px-2 py-2 text-sm text-ink outline-none" />
                  </label>
                  <label className="text-xs text-muted">Tìm theo mô tả
                    <input value={fText} onChange={(e) => setFText(e.target.value)} placeholder="Tên, ghi chú, loại..." className="mt-1 w-full rounded-lg border border-line px-2 py-2 text-sm text-ink outline-none" />
                  </label>
                  <label className="text-xs text-muted">Giao dịch
                    <select value={fTx} onChange={(e) => setFTx(e.target.value as "all" | "posted" | "pending")} className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2 text-sm text-ink outline-none">
                      <option value="all">Tất cả</option>
                      <option value="posted">Đã ghi</option>
                      <option value="pending">Chờ ghi</option>
                    </select>
                  </label>
                  <label className="text-xs text-muted">Gom theo
                    <select value={fGroup} onChange={(e) => setFGroup(e.target.value as "none" | "date" | "type")} className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-2 text-sm text-ink outline-none">
                      <option value="none">Không gom</option>
                      <option value="date">Theo ngày</option>
                      <option value="type">Theo loại</option>
                    </select>
                  </label>
                  <label className="flex items-end gap-2 pb-2 text-sm text-ink"><input type="checkbox" checked={fAudit} onChange={(e) => setFAudit(e.target.checked)} /> Hiện dòng đã huỷ (Audit Trail)</label>
                  <div className="flex items-end gap-2">
                    <button onClick={() => setFApplied({ from: fFrom, to: fTo, text: fText, tx: fTx, audit: fAudit, group: fGroup })} className="cb-btn-primary px-4 py-2 text-sm">APPLY</button>
                    <button onClick={() => { setFFrom(""); setFTo(""); setFText(""); setFTx("all"); setFAudit(true); setFGroup("none"); setFApplied({ from: "", to: "", text: "", tx: "all", audit: true, group: "none" }); }} className="cb-btn-ghost px-4 py-2 text-sm">CLEAR</button>
                  </div>
                </div>
              )}
            </div>

            {/* Bang giao dich */}
            <div className="cb-card mt-3 overflow-x-auto p-4">
              <div className="mb-2 text-base font-bold text-ink">Folio — {folioName(folioId)}</div>
              <table className="w-full min-w-[880px] text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                    <th className="w-8 py-2 pr-2 font-semibold">
                      <input type="checkbox" checked={folioRows.filter((r) => r.itemId && !r.invoiceId && !(r.status === "pending" && (r.pendingMoves ?? 0) >= 1)).length > 0 && folioRows.filter((r) => r.itemId && !r.invoiceId && !(r.status === "pending" && (r.pendingMoves ?? 0) >= 1)).every((r) => moveSel.includes(r.itemId!))} onChange={(e) => { const ids = folioRows.filter((r) => r.itemId && !r.invoiceId && !(r.status === "pending" && (r.pendingMoves ?? 0) >= 1)).map((r) => r.itemId!); setMoveSel(e.target.checked ? Array.from(new Set([...moveSel, ...ids])) : moveSel.filter((x) => !ids.includes(x))); }} aria-label="Chọn tất cả" />
                    </th>
                    <th className="py-2 pr-2 font-semibold">Ngày dịch vụ</th>
                    <th className="py-2 pr-2 font-semibold">Ngày giờ tạo</th>
                    <th className="py-2 pr-2 font-semibold">Tên</th>
                    <th className="py-2 pr-2 font-semibold">Phòng</th>
                    <th className="py-2 pr-2 font-semibold">Loại</th>
                    <th className="py-2 pr-2 font-semibold">Ghi chú</th>
                    <th className="py-2 pr-2 text-right font-semibold">Số lượng</th>
                    <th className="py-2 pr-2 text-right font-semibold">Debit</th>
                    <th className="py-2 pr-2 text-right font-semibold">Credit</th>
                    <th className="w-10 py-2 font-semibold"></th>
                  </tr>
                </thead>
                {folioGroups.map((g) => (
                  <tbody key={g.label || "all"}>
                    {g.label && (<tr className="bg-[var(--nui-bg)]"><td colSpan={11} className="px-2 py-1.5 text-xs font-bold text-ink">{g.label}</td></tr>)}
                    {g.rows.map((r) => (
                      <tr key={r.key} className={`border-b border-line ${r.voided ? "bg-pink-100" : r.kind === "transfer" ? "bg-yellow-100" : r.status === "pending" ? "opacity-70" : ""}`}>
                        <td className="py-2 pr-2">{r.itemId ? (<input type="checkbox" disabled={!!r.invoiceId || (r.status === "pending" && (r.pendingMoves ?? 0) >= 1)} title={r.invoiceId ? "Dòng đã xuất hoá đơn — huỷ hoá đơn trước đã" : r.status === "pending" && (r.pendingMoves ?? 0) >= 1 ? "Dòng chờ ghi chỉ chuyển được 1 lần — dòng này đã chuyển 1 lần rồi" : undefined} checked={moveSel.includes(r.itemId)} onChange={(e) => setMoveSel((prev) => (e.target.checked ? [...prev, r.itemId!] : prev.filter((x) => x !== r.itemId)))} aria-label={`Chọn dòng ${r.name}`} />) : null}</td>
                        <td className="py-2 pr-2 whitespace-nowrap">{fmtDate(r.serviceDate)}</td>
                        <td className="py-2 pr-2 whitespace-nowrap text-muted">{r.createdAt ? fmtDateTime(r.createdAt) : "—"}</td>
                        <td className="py-2 pr-2">{r.name}{r.voided ? (<span className="text-danger"> · Đã huỷ</span>) : null}{r.status === "pending" ? (<span className="text-muted"> · Chờ ghi</span>) : null}</td>
                        <td className="py-2 pr-2">{r.room}</td>
                        <td className="py-2 pr-2">{r.type}</td>
                        <td className="py-2 pr-2 text-muted">{r.notes}</td>
                        <td className="py-2 pr-2 text-right">{r.qty}</td>
                        <td className={`py-2 pr-2 text-right font-medium ${r.debit < 0 ? "text-danger" : "text-ink"}`}>{r.unpriced ? "Chưa có giá" : r.debit !== 0 ? `${fmtM(r.debit)}` : ""}</td>
                        <td className={`py-2 pr-2 text-right font-medium ${r.kind === "refund" ? "text-danger" : "text-ink"}`}>{r.credit !== 0 ? `${fmtM(r.credit)}` : ""}</td>
                        <td className="py-2 text-right">{r.itemId && !r.voided ? (<button onClick={(e) => openRowMenu(e, r)} className="rounded px-1.5 py-0.5 text-lg leading-none text-muted hover:bg-[var(--nui-bg)] hover:text-ink" title="Hành động">⋮</button>) : null}</td>
                      </tr>
                    ))}
                  </tbody>
                ))}
                <tfoot>
                  <tr className="font-bold text-ink">
                    <td colSpan={8} className="py-2 text-right">TOTAL</td>
                    <td className="py-2 pr-2 text-right">{fmtM(folioDebitTotal)}</td>
                    <td className="py-2 pr-2 text-right">{fmtM(folioCreditTotal)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
              {folioRows.length === 0 && (<p className="mt-3 text-sm text-muted">Không có giao dịch nào khớp bộ lọc.</p>)}
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                <span><span className="text-danger">●</span> Hoàn tiền (số đỏ ở cột Credit)</span>
                <span><span className="text-muted">●</span> Chờ ghi (mờ) — tiền phòng các đêm chưa tới</span>
                <span><span className="text-warning">●</span> Đã chuyển phải thu (vàng)</span>
                <span><span className="text-danger">●</span> Đã huỷ (hồng) — vẫn hiện, không tính vào số dư</span>
              </div>
              <p className="mt-2 text-xs text-muted">TOTAL là tổng các dòng đang hiện (đổi theo bộ lọc). Còn nợ ở khối tổng kết bên dưới tính trên toàn bộ giao dịch, không đổi theo bộ lọc. Bấm ⋮ ở mỗi dòng để huỷ (chỉ admin), chuyển folio hoặc sửa ngày dịch vụ.</p>
            </div>

            {/* Tong ket */}
            <div className="cb-card mt-3 p-4">
              <div className="text-base font-bold text-ink">Transaction Summary</div>
              <div className="mt-2 space-y-1.5 text-sm">
                <div className="flex justify-between"><span className="text-muted">Tiền phòng (chưa thuế)</span><span className="font-semibold text-ink">{fmtM((isTerminal ? (terminalTotals?.postedRoomTotal ?? 0) : detail.totalAmount) + roomAdjustTotal + roomRevTotal - (taxLines?.vatInclusive ?? 0))}</span></div>
                {roomAdjustTotal !== 0 && (<div className="flex justify-between"><span className="pl-3 text-muted">Trong đó điều chỉnh giảm tiền phòng</span><span className="font-semibold text-danger">{fmtM(roomAdjustTotal)}</span></div>)}
                {roomRevTotal > 0 && (<div className="flex justify-between"><span className="pl-3 text-muted">Trong đó doanh thu phòng thêm (đã gồm VAT)</span><span className="font-semibold text-ink">{fmtM(roomRevTotal)}</span></div>)}
                {taxLines && taxLines.vatInclusive > 0 && (<div className="flex justify-between"><span className="text-muted">VAT 8% (tiền phòng)</span><span className="font-semibold text-ink">{fmtM(taxLines.vatInclusive)}</span></div>)}
                {servicesTotal - roomAdjustTotal !== 0 && (<div className="flex justify-between"><span className="text-muted">Dịch vụ & điều chỉnh (chưa thuế)</span><span className="font-semibold text-ink">{fmtM(servicesTotal - roomAdjustTotal)}</span></div>)}
                {taxLines && taxLines.vatService > 0 && (<div className="flex justify-between"><span className="text-muted">VAT 10% (dịch vụ)</span><span className="font-semibold text-ink">{fmtM(taxLines.vatService)}</span></div>)}
                {taxLines && taxLines.roomExclusive > 0 && (<div className="flex justify-between"><span className="text-muted">Thuế cộng thêm (tiền phòng)</span><span className="font-semibold text-ink">{fmtM(taxLines.roomExclusive)}</span></div>)}
                <div className="flex justify-between"><span className="text-muted">Tổng tiền (Grand Total)</span><span className="font-semibold text-ink">{fmtM(totalDue)}</span></div>
                <div className="flex justify-between"><span className="text-muted">Đã thanh toán</span><span className="font-semibold text-ink">{fmtM(detail.paidAmount)}</span></div>
                {detail.paymentCollector === "channel_collect" && payBreakdown && (<>
                  <div className="flex justify-between"><span className="pl-3 text-muted">Trong đó kênh đã trả (tiền phòng)</span><span className="font-semibold text-ink">{fmtM(payBreakdown.channelPaid)}</span></div>
                  <div className="flex justify-between"><span className="pl-3 text-muted">Trong đó khách trả tại quầy (phát sinh)</span><span className="font-semibold text-ink">{fmtM(payBreakdown.counterPaid)}</span></div>
                  <div className="flex justify-between"><span className="pl-3 text-muted">Tiền phòng kênh còn thiếu</span><span className="font-semibold text-ink">{fmtM(payBreakdown.channelRoomDue)}</span></div>
                  <div className="flex justify-between"><span className="pl-3 text-muted">Phát sinh còn thu tại quầy</span><span className="font-semibold text-ink">{fmtM(payBreakdown.deskDue)}</span></div>
                </>)} {/* CASE38FIX-20261215 */}
                {refundIssued > 0 && (<div className="flex justify-between"><span className="text-muted">Đã hoàn (Refund Issued)</span><span className="font-semibold text-danger">{fmtM(refundIssued)}</span></div>)}
                {transferredAmount > 0 && (<div className="flex justify-between"><span className="text-muted">Đã chuyển sang phải thu</span><span className="font-semibold text-ink">{fmtM(transferredAmount)}</span></div>)}
                {writtenOffAmount > 0 && (<div className="flex justify-between"><span className="text-muted">Đã xoá nợ kênh (trong số đã chuyển)</span><span className="font-semibold text-ink">{fmtM(writtenOffAmount)}</span></div>)}
                <div className="flex justify-between border-t border-line pt-1.5"><span className="font-semibold text-ink">Còn nợ (Balance Due)</span><span className={`font-bold ${balance > 0 ? "text-danger" : balance < 0 ? "text-warning" : "text-success"}`}>{balance > 0 ? fmtM(balance) : balance < 0 ? `Cần hoàn khách ${fmtM(-balance)}` : "Đã thanh toán đủ"}</span></div>
                {isTerminal ? (<p className="text-xs text-muted">Đơn đã huỷ/khách không đến: tiền phòng chờ ghi đã được gỡ như Cloudbeds; chỉ phí huỷ/không đến ghi tay và dòng đã ghi sổ còn tính vào còn nợ{terminalTotals?.isChannel ? " — đơn kênh còn nợ tự về 0" : ""}.</p>) : pendingTotal > 0 && (<p className="text-xs text-muted">Trong đó {fmtM(pendingTotal)} là tiền phòng các đêm chưa tới (chờ ghi) — vẫn tính vào tổng phải thu và còn nợ, như Cloudbeds.</p>)}
                {detail.totalAmount === 0 && detailNights > 0 && !["cancelled", "no_show"].includes(detail.status) && (<p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">⚠ Tổng đơn đang là {formatMoney(0, currency)} — có thể do chưa nhập giá cho các đêm này ở Lịch giá. Kiểm tra giá theo kênh rồi sửa đơn.</p>)}
                {["pending", "confirmed", "in_house"].includes(detail.status) && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                    <button onClick={() => void recalcTax()} disabled={taxBusy} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">{taxBusy ? "Đang tính lại..." : "Tính lại thuế"}</button>
                    <span className="text-xs text-muted">Chụp lại thuế theo bảng gán hiện tại — chỉ đổi VAT các đêm chưa chốt, đêm đã chốt giữ nguyên.</span>
                  </div>
                )}
              </div>
              {detail.paymentCollector === "channel_collect" && (<p className="mt-2 text-xs text-muted">Đơn này do kênh thu hộ tiền phòng — không thu lại tiền phòng tại quầy; quầy chỉ thu dịch vụ/phát sinh khách dùng thêm. Kênh trả bằng thẻ ảo (khách sạn tự trừ trên extranet của kênh) hoặc chuyển khoản; khi tiền đã về thì ghi nhận ở nút ADD/REFUND PAYMENT.</p>)}
            </div>
            <div className="cb-card mt-4 p-5 text-sm">
              <div className="flex items-center justify-between">
                <div className="text-base font-bold text-ink">Hoá đơn</div>
                <span className="text-xs text-muted">{invoices.length} hoá đơn</span>
              </div>
              {invoices.length === 0 ? (
                <p className="mt-2 text-muted">Chưa xuất hoá đơn nào cho đơn này. Bấm “Tạo hoá đơn” ở trên để xuất.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {invoices.map((inv) => (
                    <div key={inv.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2">
                      <span className="font-semibold text-ink">{inv.number}</span>
                      <span className="text-xs text-muted">{inv.kind === "credit_note" ? "Phiếu điều chỉnh" : "Hoá đơn"} · {invoiceFolioLabel(inv)} · {inv.createdAt ? fmtDate(localDateOf(inv.createdAt)) : ""}</span>
                      <span className={`rounded-full bg-[var(--nui-bg)] px-2 py-0.5 text-xs font-semibold ${inv.status === "paid" ? "text-success" : inv.status === "voided" ? "text-danger" : "text-warning"}`}>{invoicePaymentLabel(inv)}</span>
                      {inv.kind === "invoice" && inv.status !== "voided" && <span className="text-xs text-muted">Đã thu {fmtM(inv.paidAmount)} · còn {fmtM(Math.max(0, inv.totalAmount - inv.paidAmount))}</span>}
                      <span className="ml-auto font-semibold text-ink">{fmtM(inv.totalAmount)}</span>
                      <button onClick={() => window.open(`/print/invoice/${inv.id}`, "_blank")} className="text-sm text-muted underline hover:text-ink">Xem/In</button>
                      {inv.kind === "invoice" && inv.status !== "voided" && (
                        <button onClick={() => void toggleInvoicePaid(inv)} disabled={role !== "admin" || !!invoicePaymentStates.get(inv.id)?.autoAllocated} title={invoicePaymentStates.get(inv.id)?.autoAllocated ? "Tự đồng bộ theo tiền thu của Folio" : role !== "admin" ? "Chỉ admin mới được đổi trạng thái hoá đơn" : undefined} className="text-sm text-muted underline hover:text-ink disabled:opacity-50">{inv.status === "paid" ? "Đánh dấu chưa thanh toán" : "Đánh dấu đã thanh toán"}</button>
                      )}
                      {inv.kind === "invoice" && inv.status !== "voided" && (
                        <button onClick={() => void voidInvoice(inv)} disabled={role !== "admin"} title={role !== "admin" ? "Chỉ admin mới huỷ được hoá đơn" : undefined} className="text-sm text-danger underline hover:text-danger disabled:opacity-50">Huỷ</button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-2 text-xs text-muted">Hoá đơn xuất theo từng folio. Dòng đã xuất sẽ khoá lại — huỷ hoá đơn thì mở khoá để xuất lại.</p>
            </div>
          </div>
        </div>
      )}

      {/* ---------- drawer folio (FOLIO1) ---------- */}
      {drawer !== "" && detail && (
        <div className="fixed inset-0 z-[70]">
          <button className="absolute inset-0 cursor-default bg-black/30" onClick={() => setDrawer("")} aria-label="Đóng" />
          <div className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-surface shadow-xl">
            <div className="flex items-start justify-between border-b border-line px-5 py-4">
              <div>
                <div className="text-lg font-bold text-ink">{drawer === "pay" ? "Add Payment" : drawer === "refund" ? "Refund Payment" : drawer === "adjust" ? "Adjust Charge" : drawer === "invoice" ? "Tạo hoá đơn" : drawer === "service" ? "Thêm sản phẩm/dịch vụ" : "Add Room Revenue"}</div>
                <div className="mt-0.5 text-sm text-muted">{detail.guestName} · {detail.id}{drawer === "pay" ? ` · Folio còn nợ: ${formatMoneyExact(folioBalance(folioId), currency)}` : ""}</div>
              </div>
              <button onClick={() => setDrawer("")} className="text-xl text-muted hover:text-ink" aria-label="Đóng">✕</button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
              {drawer === "invoice" ? (
                <>
                  <p className="text-muted">Chọn folio rồi chọn các dòng chưa xuất của folio đó. Dòng đã xuất sẽ khoá lại, không huỷ được.</p>
                  <label className="block">
                    <span className="font-medium text-ink">Folio xuất hoá đơn *</span>
                    <select value={invoiceFolioId} onChange={(e) => changeInvoiceFolio(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                      {folioList.map((f) => (<option key={f.id} value={f.id}>{f.name}</option>))}
                    </select>
                  </label>
                  {unpricedNights > 0 && (<p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Có {unpricedNights} đêm chưa có giá nên không xuất được — nhập giá cho đêm đó trước đã.</p>)}
                  {invoiceableRows.length === 0 ? (
                    <p className="rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Folio này không còn dòng nào chưa xuất hoá đơn.</p>
                  ) : (
                    <div className="space-y-2">
                      {invoiceableRows.map((r) => (
                        <label key={r.key} className="flex items-start gap-2 rounded-lg border border-line px-3 py-2">
                          <input type="checkbox" checked={invSel.includes(r.key)} onChange={(e) => setInvSel(e.target.checked ? [...invSel, r.key] : invSel.filter((k) => k !== r.key))} className="mt-1" />
                          <span className="min-w-0 flex-1"><span className="block font-medium text-ink">{r.name}</span><span className="block text-xs text-muted">{fmtDate(r.serviceDate)} · {r.type}{r.room ? ` · Phòng ${r.room}` : ""}</span></span>
                          <span className="font-semibold text-ink">{fmtM(r.debit - r.credit)}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="flex justify-between border-t border-line pt-2"><span className="font-semibold text-ink">Tổng hoá đơn</span><span className="font-bold text-ink">{fmtM(invSelTotal)}</span></div>
                  {invVat.vat10 > 0 && (<p className="text-xs text-muted">VAT 10% (dịch vụ): {fmtM(invVat.vat10)} — cộng trên giá dịch vụ chưa thuế.</p>)}
                  {invVat.vat8 > 0 && (<p className="text-xs text-muted">VAT 8% (tiền phòng): {fmtM(invVat.vat8)} — tiền phòng chưa thuế cộng VAT bằng tổng tiền phòng.</p>)}
                  <p className="text-xs text-muted">Folio {folioName(invoiceFolioId)} còn nợ {formatMoneyExact(Math.max(0, folioBalance(invoiceFolioId)), currency)}. Số hoá đơn tự tăng theo tiền tố {invoicePrefix} (số bắt đầu {invoiceStart}){invoiceSuffix ? ` + hậu tố ${invoiceSuffix}` : ""}.</p>
                  {hiddenPendingCount > 0 && (<p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Đang ẩn {hiddenPendingCount} dòng chờ ghi (đêm chưa tới / dịch vụ chưa chốt) — bật “Allow invoicing pending transactions” ở Finance → Invoices and documents để chọn được các dòng này.</p>)}
                </>
              ) : (
                <>
              <div className="flex justify-between"><span className="text-muted">Người trả</span><span className="font-medium text-ink">{detail.guestName}</span></div>
              <div className="flex justify-between"><span className="text-muted">Phòng</span><span className="font-medium text-ink">{detail.roomNumbers.length > 0 ? detail.roomNumbers.join(", ") : "Chưa gán phòng"}</span></div>
              <label className="block">
                <span className="font-medium text-ink">Folio *</span>
                <select value={folioId} onChange={(e) => { setFolioId(e.target.value); if (drawer === "pay") setDAmount(isChannelPay && payBreakdown ? Math.min(Math.max(0, folioBalance(e.target.value)), payIsChannel ? payBreakdown.channelCollectible : payBreakdown.deskCollectible) : Math.max(0, folioBalance(e.target.value))); }} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                  {folioList.map((f) => (<option key={f.id} value={f.id}>{f.name}</option>))}
                </select>
              </label>
              <label className="block">
                <span className="font-medium text-ink">{drawer === "service" ? "Giá mỗi ngày *" : "Số tiền *"}</span>
                <input type="text" inputMode="numeric" value={dAmount ? fmt(dAmount) : ""} onChange={(e) => setDAmount(Number(e.target.value.replace(/\D/g, "")) || 0)} placeholder="0" className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary" />
                {drawer === "pay" && <span className="mt-1 block text-xs text-muted">Mặc định bằng {isChannelPay && payBreakdown ? (payIsChannel ? "phần tiền phòng kênh còn thiếu" : "phần dịch vụ/phát sinh còn thu tại quầy") : "số còn nợ của folio"}: {formatMoneyExact(isChannelPay && payBreakdown ? Math.min(Math.max(0, folioBalance(folioId)), payIsChannel ? payBreakdown.channelCollectible : payBreakdown.deskCollectible) : Math.max(0, folioBalance(folioId)), currency)} (chính xác, không làm tròn nghìn). Thu quá phần này thì bị chặn.</span>}
                {drawer === "refund" && (detail.paymentCollector === "channel_collect"
                  ? <span className="mt-1 block text-xs text-muted">Chỉ hoàn được tiền khách trả tại quầy: {fmtM(counterPaidAmount)} — tiền kênh do kênh hoàn lại cho khách.</span>
                  : <span className="mt-1 block text-xs text-muted">Đã thu {fmtM(detail.paidAmount)} — không hoàn quá số đã thu.</span>)}
                {drawer === "adjust" && <span className="mt-1 block text-xs text-muted">Số tiền TRỪ đi — ghi dòng âm ở cột Debit.</span>}
                {drawer === "adjust" && dChargeType === "service" && <span className="mt-1 block text-xs text-muted">Trừ dịch vụ thì nhập số đã gồm VAT (vd trừ món 50.000₫ thì nhập 55.000₫ gồm VAT 10%) để tổng cuối đúng.</span>}
                {drawer === "revenue" && <span className="mt-1 block text-xs text-muted">Số tiền CỘNG thêm vào tiền phòng.</span>}
                {drawer === "service" && <span className="mt-1 block text-xs text-muted">Giá chưa gồm VAT — hệ thống cộng VAT dịch vụ theo cấu hình thuế.</span>}
              </label>
              {drawer === "pay" && folioBalance(folioId) <= 0 && (<p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Folio này không còn nợ — chọn folio khác hoặc không cần ghi thêm.</p>)}
              {drawer === "pay" && isChannelPay && (
                <div>
                  <span className="font-medium text-ink">Tiền của ai *</span>
                  <label className="mt-1 flex items-center gap-2"><input type="radio" checked={dPaySource === "channel"} onChange={() => { setDPaySource("channel"); if (payBreakdown) setDAmount(Math.min(Math.max(0, folioBalance(folioId)), payBreakdown.channelCollectible)); }} /> Kênh trả tiền phòng (thẻ ảo / chuyển khoản từ kênh) — còn thiếu {payBreakdown ? fmtM(payBreakdown.channelCollectible) : ""}</label>
                  <label className="mt-1 flex items-center gap-2"><input type="radio" checked={dPaySource === "counter"} onChange={() => { setDPaySource("counter"); if (payBreakdown) setDAmount(Math.min(Math.max(0, folioBalance(folioId)), payBreakdown.deskCollectible)); }} /> Khách trả tại quầy — chỉ dịch vụ/phát sinh, còn thu {payBreakdown ? fmtM(payBreakdown.deskCollectible) : ""}</label>
                  {dPaySource === "counter" && <p className="mt-1 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Không thu tiền phòng tại quầy — {getChannelName(detail.channelCode)} đã thu hộ. Thu quá phần phát sinh sẽ bị chặn để tránh trùng tiền.</p>}
                </div>
              )}
              {(drawer === "pay" || drawer === "refund") && (
                <label className="block">
                  <span className="font-medium text-ink">Phương thức thanh toán *</span>
                  <select value={dMethod} onChange={(e) => setDMethod(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                    {visiblePayMethods.map((m) => (<option key={m.code} value={m.code}>{m.name}</option>))}
                  </select>
                  {isChannelPay && <span className="mt-1 block text-xs text-muted">{drawer === "pay" ? (dPaySource === "counter" ? "Tiền khách trả tại quầy — ghi nhãn \"Thanh toán\"." : "Đơn kênh thu hộ: chỉ Thẻ / Chuyển khoản, ghi nhãn \"Kênh trả tiền\".") : "Tiền kênh không hoàn tại quầy — dòng hoàn ghi nhãn \"Hoàn tiền\"."}</span>}
                </label>
              )}
              {(drawer === "pay" || drawer === "refund") && visiblePayMethods.length === 0 && (<p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Chưa có hình thức thanh toán đang bật — bật ở Finance → Payment Methods rồi ghi lại.</p>)}
              {drawer === "refund" && (
                <div>
                  <span className="font-medium text-ink">Loại hoàn tiền</span>
                  <label className="mt-1 flex items-center gap-2"><input type="radio" checked readOnly /> Ghi nhận hoàn tiền đã trả ngoài (chỉ ghi sổ)</label>
                  <label className="mt-1 flex items-center gap-2 opacity-50"><input type="radio" disabled /> Hoàn qua cổng thanh toán (cần cổng — làm ở GĐ5)</label>
                </div>
              )}
              {drawer === "adjust" && isTrueChannelBooking(detail) && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Đơn kênh: điều chỉnh giảm chỉ ghi trong PMS, không đồng bộ OTA và không đổi tiền kênh. Thừa tiền khách trả tại quầy thì hoàn tại quầy; tiền kênh do kênh hoàn lại cho khách.</p>}
              {drawer === "adjust" && liveInvoices.length > 0 && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Đơn đã xuất hoá đơn {liveInvoices.map((inv) => inv.number).join(", ")} — điều chỉnh giảm sẽ làm Folio lệch hoá đơn. Khi lưu hệ thống sẽ hỏi xác nhận huỷ hoá đơn cũ và xuất lại.</p>}
              {drawer === "adjust" && (
                <label className="block">
                  <span className="font-medium text-ink">Loại điều chỉnh *</span>
                  <select value={dChargeType} onChange={(e) => setDChargeType(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                    <option value="room">Tiền phòng</option>
                    <option value="service">Dịch vụ</option>
                    <option value="manual">Doanh thu phòng thủ công</option>
                    <option value="cancel">Phí huỷ</option>
                    <option value="noshow">Phí không đến</option>
                  </select>
                </label>
              )}
              {drawer === "revenue" && (
                <label className="block">
                  <span className="font-medium text-ink">Loại doanh thu</span>
                  <select value={dRevType} onChange={(e) => setDRevType(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                    <option value="manual">Doanh thu phòng thủ công</option>
                    <option value="cancel">Phí huỷ</option>
                    <option value="noshow">Phí không đến</option>
                  </select>
                </label>
              )}
              {drawer === "service" ? (
                <>
                  <label className="block">
                    <span className="font-medium text-ink">Nhóm sản phẩm *</span>
                    <select value={dServiceCategory} onChange={(e) => { const category = e.target.value; setDServiceCategory(category); setDService(category === "food" ? "breakfast|Ăn sáng" : category === "room_service" ? "manual_service|Giặt ủi" : category === "transport" ? "airport_transfer|Đưa đón sân bay" : category === "other" ? "manual_service|Bồi thường / hỏng đồ" : "extra_bed|Giường phụ"); }} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                      <option value="room">Phòng ở</option>
                      <option value="room_service">Dịch vụ phòng</option>
                      <option value="food">Ăn uống</option>
                      <option value="transport">Di chuyển</option>
                      <option value="other">Khác</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-ink">Sản phẩm/dịch vụ *</span>
                    <select value={dService} onChange={(e) => setDService(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                      {dServiceCategory === "room" && <><option value="extra_bed|Giường phụ">Giường phụ</option><option value="manual_service|Nôi em bé">Nôi em bé</option></>}
                      {dServiceCategory === "room_service" && <><option value="manual_service|Giặt ủi">Giặt ủi</option><option value="manual_service|Minibar">Minibar</option></>}
                      {dServiceCategory === "food" && <option value="breakfast|Ăn sáng">Ăn sáng</option>}
                      {dServiceCategory === "transport" && <option value="airport_transfer|Đưa đón sân bay">Đưa đón sân bay</option>}
                      {dServiceCategory === "other" && <><option value="manual_service|Bồi thường / hỏng đồ">Bồi thường / hỏng đồ</option><option value="manual_service|Dịch vụ khác">Dịch vụ khác</option></>}
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-ink">Gán cho khách *</span>
                    <select value={dServiceGuest} onChange={(e) => setDServiceGuest(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                      <option value="booker">{detail.guestName} (khách chính)</option>
                      {additionalGuests.map((g) => (<option key={g.id} value={g.id}>{[g.lastName, g.firstName].filter(Boolean).join(" ")} (khách đi cùng)</option>))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block"><span className="font-medium text-ink">Ngày đăng phí từ *</span><div className="mt-1"><DatePicker value={dServiceStart} onChange={setDServiceStart} min={[businessDate ?? (todayStr || localToday()), detail.checkIn].sort()[1]} max={detail.checkOut} fullWidth /></div></label>
                    <label className="block"><span className="font-medium text-ink">Đến ngày trả *</span><div className="mt-1"><DatePicker value={dServiceEnd} onChange={setDServiceEnd} min={dServiceStart || detail.checkIn} max={detail.checkOut} fullWidth /></div></label>
                  </div>
                  <p className="text-xs text-muted">Mỗi đêm trong khoảng này đăng 1 dòng Folio riêng theo ngày{servicePostingDates.length > 0 ? `: ${servicePostingDates.map((d) => fmtDate(d)).join(", ")}` : ""}.</p>
                  <label className="block"><span className="font-medium text-ink">Số lượng mỗi ngày *</span><input type="number" min={1} max={20} step={1} value={dServiceQty} onChange={(e) => setDServiceQty(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary" /></label>
                  {isTrueChannelBooking(detail) && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Đơn kênh: phí sản phẩm/dịch vụ thu tại quầy, chỉ ghi trong PMS, không đồng bộ OTA và không đổi tiền kênh.</p>}
                  {dService === "manual_service|Bồi thường / hỏng đồ" && (<div className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning"><p>Bắt buộc ghi rõ đồ bị hỏng/mất ở ô Ghi chú bên dưới. In Folio để khách ký xác nhận cùng lễ tân.</p><label className="mt-2 flex items-center gap-2 font-medium text-ink"><input type="checkbox" checked={dDamageConfirmed} onChange={(e) => setDDamageConfirmed(e.target.checked)} /> Khách đã xác nhận khoản bồi thường này *</label></div>)}
                  <div className="rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-sm">
                    <div className="flex justify-between"><span>{serviceNights > 0 ? `${serviceNights} đêm × ${dServiceQty || 0} × ${fmtM(dAmount)}` : "Chưa đủ ngày/giá"}</span><span>{fmtM(serviceSubtotal)}</span></div>
                    <div className="mt-1 flex justify-between text-muted"><span>VAT dịch vụ</span><span>{fmtM(dServiceVat)}</span></div>
                    <div className="mt-2 flex justify-between border-t border-line pt-2 font-bold text-ink"><span>Tổng cộng vào Folio</span><span>{fmtM(serviceSubtotal + dServiceVat)}</span></div>
                  </div>
                  <p className="text-xs text-muted">Ghi sai: admin bấm menu ⋮ ở từng dòng ngày đăng phí → Huỷ giao dịch (trong 24 giờ, chưa xuất hoá đơn).</p>
                </>
              ) : (
              <label className="block">
                <span className="font-medium text-ink">Ngày ghi</span>
                <div className="mt-1"><DatePicker value={dDate} onChange={setDDate} min={businessDate ?? undefined} fullWidth /></div>
                <span className="mt-1 block text-xs text-muted">Mặc định ngày làm việc hiện tại{businessDate ? ` (${fmtDate(businessDate)})` : ""}. Ngày đã chốt kiểm đêm không chọn được; ngày tương lai (hẹn thu) để làm sau.</span>
              </label>
              )}
              <label className="block">
                <span className="font-medium text-ink">{drawer === "pay" || drawer === "refund" ? "Ghi chú thanh toán" : drawer === "adjust" ? "Lý do điều chỉnh *" : drawer === "service" && dService === "manual_service|Bồi thường / hỏng đồ" ? "Đồ bị hỏng/mất *" : "Ghi chú"}</span>
                <input value={dNote} onChange={(e) => setDNote(e.target.value)} placeholder={drawer === "refund" ? "Ví dụ: khách huỷ, hoàn lại tiền đặt cọc" : drawer === "adjust" ? "Ví dụ: khách khiếu nại phòng ồn, đền bù giảm tiền phòng" : drawer === "service" && dService === "manual_service|Bồi thường / hỏng đồ" ? "Ví dụ: vỡ ly, mất khăn tắm, hỏng điều khiển" : ""} className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary" />
              </label>
              </>)}
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-5 py-4">
              <button onClick={() => setDrawer("")} className="cb-btn-ghost px-4 py-2 text-sm">Huỷ</button>
              <button onClick={saveDrawer} disabled={drawerBusy || (drawer === "pay" && folioBalance(folioId) <= 0) || ((drawer === "pay" || drawer === "refund") && visiblePayMethods.length === 0) || (drawer === "invoice" && invSel.length === 0)} className="cb-btn-primary px-4 py-2 text-sm">{drawerBusy ? "Đang lưu..." : drawer === "refund" ? "Tiếp theo" : drawer === "invoice" ? "Tạo hoá đơn" : "Lưu"}</button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- menu ⋮ tung dong folio (FOLIOTAB1) ---------- */}
      {rowMenu && detail && (
        <>
          <button className="fixed inset-0 z-[70] cursor-default" onClick={() => setRowMenu(null)} aria-label="Đóng menu" />
          <div className="fixed z-[80] w-64 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-xl" style={{ left: rowMenu.x, top: rowMenu.y }}>
            {!rowMenuDate ? (
              <>
                <button
                  onClick={() => { const r = rowMenu.row; setRowMenu(null); if (r.itemId) void voidFolioItem(r.itemId); }}
                  disabled={voidBlockReason(rowMenu.row) !== null}
                  className="block w-full px-4 py-2.5 text-left text-sm text-danger hover:bg-[var(--nui-bg)] disabled:opacity-50"
                  title={voidBlockReason(rowMenu.row) ?? undefined}
                >Huỷ giao dịch</button>
                <div className="px-4 pb-1 pt-2 text-xs font-bold tracking-wide text-muted">CHUYỂN SANG FOLIO</div>
                {rowMenu.row.invoiceId ? (
                  <div className="px-4 py-2 text-sm text-muted">Dòng đã xuất hoá đơn — huỷ hoá đơn trước đã.</div>
                ) : rowMenu.row.status === "pending" && (rowMenu.row.pendingMoves ?? 0) >= 1 ? (
                  <div className="px-4 py-2 text-sm text-muted">Dòng chờ ghi chỉ chuyển được 1 lần — dòng này đã chuyển 1 lần rồi. Đợi kiểm đêm ghi xong rồi chuyển tiếp.</div>
                ) : folioList.length <= 1 ? ( // CASE37FIX-20261215
                  <div className="px-4 py-2 text-sm text-muted">Chỉ có 1 folio.</div>
                ) : (
                  folioList.filter((f) => f.id !== folioId).map((f) => (
                    <button key={f.id} onClick={() => { const id = rowMenu.row.itemId; setRowMenu(null); if (id) void moveFolioItems([id], f.id); }} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">{f.name}</button>
                  ))
                )}
                <div className="mx-4 my-1 border-t border-line" />
                <button
                  onClick={() => { setEditDateVal(rowMenu.row.serviceDate); setRowMenuDate(true); }}
                  disabled={!!rowMenu.row.invoiceId || rowMenu.row.kind === "room" || isDateClosed(rowMenu.row.serviceDate)}
                  className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)] disabled:opacity-50"
                  title={rowMenu.row.invoiceId ? "Dòng đã xuất hoá đơn — huỷ hoá đơn trước đã" : rowMenu.row.kind === "room" ? "Ngày đêm phòng gắn với ngày ở, không đổi được" : isDateClosed(rowMenu.row.serviceDate) ? "Giao dịch ngày đã chốt kiểm đêm không sửa ngày được" : undefined}
                >Sửa ngày dịch vụ</button>
              </>
            ) : (
              <div className="px-4 py-3">
                <div className="text-sm font-semibold text-ink">Sửa ngày dịch vụ</div>
                <p className="mt-0.5 text-xs text-muted">{rowMenu.row.name} — đang là {fmtDate(rowMenu.row.serviceDate)}</p>
                <div className="mt-2"><DatePicker value={editDateVal} onChange={setEditDateVal} min={businessDate ?? undefined} /></div>
                <div className="mt-3 flex justify-end gap-2">
                  <button onClick={() => { setRowMenuDate(false); setRowMenu(null); }} className="cb-btn-ghost px-3 py-1.5 text-xs">Huỷ</button>
                  <button onClick={() => { const r = rowMenu.row; const v = editDateVal; setRowMenuDate(false); setRowMenu(null); if (r.itemId) void saveServiceDate(r.itemId, v); }} className="cb-btn-primary px-3 py-1.5 text-xs">Lưu</button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ---------- tab Khach (GUEST2: sua khach tach rieng khoi sua don) ---------- */}
      {tab === "guest" && (
        <div className="mt-4">
          {channelGuestEditWarning(detail) && <p className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">⚠ {channelGuestEditWarning(detail)}</p>}
        <div className="flex flex-col gap-4 lg:flex-row">
          {/* Danh sach khach */}
          <div className="cb-card w-full shrink-0 p-4 text-sm lg:w-64">
            <div className="text-xs font-bold tracking-wide text-muted">GUESTS</div>
            <div className="mt-2 space-y-1">
              <button
                type="button"
                onClick={() => { setGuestSel("booker"); setGuestSub("info"); }}
                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left font-medium ${guestSel === "booker" ? "bg-primary text-white" : "text-ink hover:bg-[var(--nui-bg)]"}`}
                title={detail.guestName}
              >
                <span className="min-w-0 flex-1 truncate">{detail.guestName}</span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${guestSel === "booker" ? "bg-white/25 text-white" : "bg-primary-soft text-primary"}`}>Booker</span>
              </button>
              {additionalGuests.map((g) => {
                const name = guestDisplayName(g.firstName, g.lastName);
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => { setGuestSel(g.id); setGuestSub("info"); }}
                    className={`block w-full truncate rounded-lg px-3 py-2 text-left font-medium ${guestSel === g.id ? "bg-primary text-white" : "text-ink hover:bg-[var(--nui-bg)]"}`}
                    title={name}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
            {canAddGuest && (
              <button type="button" onClick={() => { setGuestSel("new"); setGuestSub("info"); setGuestError(""); }} className="cb-btn-ghost mt-3 w-full px-3 py-2 text-sm">+ ADD GUEST</button>
            )}
            <p className="mt-3 text-xs text-muted">{guestTotal} / {guestCapacity} khách trong danh sách.</p>
            {guestOverLimit && (
              <p className="mt-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Đơn còn {guestTotal - guestCapacity} khách đi cùng vượt số khách đã chọn ({guestCapacity}) — đổi số khách ở nút “Sửa đơn” để khớp, hệ thống không tự xoá khách.</p>
            )}
            {!guestsLoaded && <p className="mt-2 text-xs text-muted">Đang tải khách đi cùng…</p>}
          </div>

          {/* Form / ghi chu cua khach dang chon */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 border-b border-line text-sm">
              <button type="button" onClick={() => setGuestSub("info")} className={`px-4 py-2 font-medium ${guestSub === "info" ? "border-b-2 border-primary text-primary" : "text-muted hover:text-ink"}`}>Guest Info</button>
              <button type="button" onClick={() => setGuestSub("notes")} className={`px-4 py-2 font-medium ${guestSub === "notes" ? "border-b-2 border-primary text-primary" : "text-muted hover:text-ink"}`}>Guest Notes ({gfNotesCount})</button>
              {selectedGuest && (
                <button type="button" onClick={() => void deleteAdditionalGuest(selectedGuest)} className="ml-auto px-3 py-2 text-sm text-danger hover:underline">Xoá khách này</button>
              )}
            </div>
            {guestSub === "info" ? (
              <div className="cb-card mt-4 p-5 text-sm">
                <div className="flex flex-wrap gap-5">
                  <div className="w-36 shrink-0">
                    <div className="flex h-36 w-36 items-center justify-center rounded-xl border border-line bg-[var(--nui-bg)] text-3xl font-bold text-muted">
                      {gf.photoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={gf.photoUrl} alt="Ảnh khách" className="h-36 w-36 rounded-xl object-cover" />
                      ) : (
                        (gf.firstName.slice(0, 1) + gf.lastName.slice(0, 1)).toUpperCase() || "?"
                      )}
                    </div>
                    <label className="mt-2 block">
                      <span className="text-xs text-muted">Đường dẫn ảnh</span>
                      <input value={gf.photoUrl} onChange={(e) => setGuestField("photoUrl", e.target.value)} placeholder="https://..." className={`${inputCls} mt-1 w-full`} />
                    </label>
                    <div className="mt-2 flex gap-2">
                      <button type="button" disabled title="Chụp ảnh làm ở Vòng B" className="cb-btn-ghost flex-1 px-2 py-1.5 text-xs disabled:opacity-50">TAKE PHOTO</button>
                      <button type="button" disabled title="Tải ảnh lên làm ở Vòng B" className="cb-btn-ghost flex-1 px-2 py-1.5 text-xs disabled:opacity-50">UPLOAD</button>
                    </div>
                    <p className="mt-2 text-xs text-muted">Ảnh 180px x 180px. Tải lên / chụp ảnh làm ở Vòng B — đợt này chỉ nhập đường dẫn.</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <label className="block">
                      <span className="font-medium text-ink">Assignment</span>
                      {gfIsBooker ? (
                        <div className="mt-1 rounded-lg border border-line bg-[var(--nui-bg)] px-3 py-2 text-sm">{detail.roomNumbers.length > 0 ? `Phòng ${detail.roomNumbers.join(", ")}` : "— Chưa gán phòng"}</div>
                      ) : (
                        <>
                          <select value={detail.roomNumbers.includes(gf.roomNumber) ? gf.roomNumber : ""} onChange={(e) => setGuestField("roomNumber", e.target.value)} className={`${inputCls} mt-1 block w-full cursor-pointer`}>
                            <option value="">—</option>
                            {detail.roomNumbers.map((rn) => (<option key={rn} value={rn}>{rn}</option>))}
                          </select>
                          {gfStaleRoom && <span className="mt-1 block text-xs text-warning">Phòng {gf.roomNumber} không còn trong đơn này — chọn lại hoặc để trống (không tự xoá).</span>}
                          {detail.roomNumbers.length === 0 && <span className="mt-1 block text-xs text-muted">Đơn chưa gán phòng.</span>}
                        </>
                      )}
                    </label>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <label className="text-ink">
                        First Name *
                        <input value={gf.firstName} onChange={(e) => setGuestField("firstName", e.target.value)} className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        Last Name *
                        <input value={gf.lastName} onChange={(e) => setGuestField("lastName", e.target.value)} className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        Email {gfIsBooker ? "*" : ""}
                        <input value={gf.email} onChange={(e) => setGuestField("email", e.target.value)} placeholder="VD: khach@email.com" className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        Phone
                        <input value={gf.phone} onChange={(e) => setGuestField("phone", e.target.value)} placeholder="VD: 0901234567 hoặc +84 901 234 567" inputMode="tel" className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        Mobile
                        <input value={gf.mobile} onChange={(e) => setGuestField("mobile", e.target.value)} placeholder="VD: +84 901 234 567" inputMode="tel" className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        Date of Birth
                        <span className="mt-1 block"><DatePicker value={gf.dob} onChange={(v) => setGuestField("dob", v)} min="1926-01-01" max={localToday()} yearFrom={1926} yearTo={Number(localToday().slice(0, 4))} clearable /></span>
                      </label>
                      <label className="text-ink">
                        Gender
                        <select value={gf.gender} onChange={(e) => setGuestField("gender", e.target.value)} className={`${inputCls} mt-1 block w-full cursor-pointer`}>
                          <option value="">—</option>
                          <option value="N/A">N/A</option>
                          <option value="Nam">Nam</option>
                          <option value="Nữ">Nữ</option>
                          <option value="Khác">Khác</option>
                        </select>
                      </label>
                      <label className="text-ink">
                        Nationality
                        <select value={gf.nationality} onChange={(e) => setGuestField("nationality", e.target.value)} className={`${inputCls} mt-1 block w-full cursor-pointer`}>
                          <option value="">—</option>
                          {gfCountryOpts(gf.nationality).map((c) => (<option key={c} value={c}>{c}</option>))}
                        </select>
                      </label>
                      <label className="text-ink">
                        Guest Tax ID Number
                        <input value={gf.taxId} onChange={(e) => setGuestField("taxId", e.target.value)} placeholder="Khách công ty cần xuất hoá đơn" className={`${inputCls} mt-1 block w-full`} />
                      </label>
                    </div>
                    <div className="mt-4 text-xs font-bold tracking-wide text-muted">ADDRESS</div>
                    <div className="mt-2 grid gap-3 sm:grid-cols-2">
                      <label className="text-ink sm:col-span-2">
                        Street Address
                        <input value={gf.street} onChange={(e) => setGuestField("street", e.target.value)} className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        Apt, suite, floor etc.
                        <input value={gf.apt} onChange={(e) => setGuestField("apt", e.target.value)} className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        Country *
                        <select value={gf.country} onChange={(e) => setGuestField("country", e.target.value)} className={`${inputCls} mt-1 block w-full cursor-pointer`}>
                          {gfCountryOpts(gf.country).map((c) => (<option key={c} value={c}>{c}</option>))}
                        </select>
                      </label>
                      <label className="text-ink">
                        State/Region
                        <input value={gf.state} onChange={(e) => setGuestField("state", e.target.value)} className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        City
                        <input value={gf.city} onChange={(e) => setGuestField("city", e.target.value)} className={`${inputCls} mt-1 block w-full`} />
                      </label>
                    </div>
                  </div>
                </div>
                {guestError && <p className="mt-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{guestError}</p>}
                <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
                  <button type="button" onClick={() => void saveGuestForm()} disabled={guestSaving} className="cb-btn-primary px-6 py-2 text-sm">{guestSaving ? "Đang lưu..." : "SAVE"}</button>
                  <button type="button" onClick={cancelGuestForm} className="cb-btn-ghost px-4 py-2 text-sm">CANCEL</button>
                </div>
              </div>
            ) : gfIsBooker ? (
              <div className="cb-card mt-4 p-5 text-sm">
                <div className="text-base font-bold text-ink">Ghi chú khách ({guestNotes.filter((n) => !n.archived).length})</div>
                <p className="mt-1 text-xs text-muted">Ghi chú theo hồ sơ khách — hiện ở mọi đơn của cùng 1 khách.</p>
                {!guestNotesLoaded ? (
                  <p className="mt-3 text-muted">Đang tải ghi chú…</p>
                ) : guestNotes.filter((n) => !n.archived).length === 0 ? (
                  <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Chưa có ghi chú nào cho khách này.</p>
                ) : (
                  <div className="mt-3 space-y-3">
                    {guestNotes.filter((n) => !n.archived).map((n) => (
                      <div key={n.id} className="rounded-xl border border-line px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                          <span>{n.createdAt ? fmtDate(localDateOf(n.createdAt)) : ""}</span>
                          <button onClick={() => void archiveGuestNote(n.id, true)} className="text-muted underline hover:text-ink">Lưu trữ</button>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-ink">{n.body}</p>
                      </div>
                    ))}
                  </div>
                )}
                {guestNotes.some((n) => n.archived) && (
                  <div className="mt-3">
                    <button onClick={() => setShowArchivedNotes(!showArchivedNotes)} className="text-sm text-muted underline hover:text-ink">
                      {showArchivedNotes ? "Ẩn" : "Hiện"} ghi chú đã lưu trữ ({guestNotes.filter((n) => n.archived).length})
                    </button>
                    {showArchivedNotes && (
                      <div className="mt-3 space-y-3">
                        {guestNotes.filter((n) => n.archived).map((n) => (
                          <div key={n.id} className="rounded-xl border border-line px-4 py-3 opacity-70">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                              <span>{n.createdAt ? fmtDate(localDateOf(n.createdAt)) : ""}</span>
                              <button onClick={() => void archiveGuestNote(n.id, false)} className="text-muted underline hover:text-ink">Khôi phục</button>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap text-ink">{n.body}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-4">
                  <textarea value={guestDraft} onChange={(e) => setGuestDraft(e.target.value)} placeholder="Ghi chú về khách này: thích phòng yên tĩnh, dị ứng..." rows={3} className="w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary" />
                  <button onClick={() => void sendGuestNote()} disabled={guestSending} className="cb-btn-primary mt-2 px-4 py-2 text-sm">+ Thêm ghi chú khách</button>
                </div>
              </div>
            ) : selectedGuest ? (
              <div className="cb-card mt-4 p-5 text-sm">
                <div className="text-base font-bold text-ink">Ghi chú khách ({selectedGuest.notes.filter((n) => !n.archived).length})</div>
                <p className="mt-1 text-xs text-muted">Ghi chú của riêng khách này trong đơn này.</p>
                {selectedGuest.notes.filter((n) => !n.archived).length === 0 ? (
                  <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Chưa có ghi chú nào cho khách này.</p>
                ) : (
                  <div className="mt-3 space-y-3">
                    {selectedGuest.notes.filter((n) => !n.archived).map((n) => (
                      <div key={n.id} className="rounded-xl border border-line px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                          <span>{n.createdAt ? fmtDate(localDateOf(n.createdAt)) : ""}</span>
                          <button onClick={() => void archiveAdditionalGuestNote(selectedGuest, n.id, true)} className="text-muted underline hover:text-ink">Lưu trữ</button>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-ink">{n.body}</p>
                      </div>
                    ))}
                  </div>
                )}
                {selectedGuest.notes.some((n) => n.archived) && (
                  <div className="mt-3">
                    <button onClick={() => setShowArchivedNotes(!showArchivedNotes)} className="text-sm text-muted underline hover:text-ink">
                      {showArchivedNotes ? "Ẩn" : "Hiện"} ghi chú đã lưu trữ ({selectedGuest.notes.filter((n) => n.archived).length})
                    </button>
                    {showArchivedNotes && (
                      <div className="mt-3 space-y-3">
                        {selectedGuest.notes.filter((n) => n.archived).map((n) => (
                          <div key={n.id} className="rounded-xl border border-line px-4 py-3 opacity-70">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                              <span>{n.createdAt ? fmtDate(localDateOf(n.createdAt)) : ""}</span>
                              <button onClick={() => void archiveAdditionalGuestNote(selectedGuest, n.id, false)} className="text-muted underline hover:text-ink">Khôi phục</button>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap text-ink">{n.body}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-4">
                  <textarea value={guestNoteDrafts[selectedGuest.id] ?? ""} onChange={(e) => setGuestNoteDrafts((prev) => ({ ...prev, [selectedGuest.id]: e.target.value }))} placeholder="Ghi chú về khách này..." rows={3} className="w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary" />
                  <button onClick={() => void addAdditionalGuestNote(selectedGuest)} className="cb-btn-primary mt-2 px-4 py-2 text-sm">+ Thêm ghi chú khách</button>
                </div>
              </div>
            ) : (
              <div className="cb-card mt-4 p-5 text-sm">
                <p className="text-muted">Lưu khách mới trước đã rồi mới thêm ghi chú.</p>
              </div>
            )}
          </div>
        </div>
        </div>
      )}
      {/* ---------- tab Ghi chu ---------- */}
      {tab === "notes" && (
        <div className="cb-card mt-4 p-5 text-sm">
          <div className="text-base font-bold text-ink">Ghi chú ({allNotes.length})</div>
          {allNotes.length === 0 ? (
            <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Chưa có ghi chú nào cho đơn này.</p>
          ) : (
            <div className="mt-3 space-y-3">
              {allNotes.map((n) => (
                <div key={n.id} className="rounded-xl border border-line px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <b className="text-ink">{n.author}</b>
                    {n.createdAt && <span>{fmtDate(localDateOf(n.createdAt))}</span>}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-ink">{n.body}</p>
                </div>
              ))}
            </div>
          )}
          <div className="mt-4">
            <textarea
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Ghi chú cho ca sau: khách đến muộn, cần thêm khăn..."
              rows={3}
              className="w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
            />
            <button onClick={addNote} className="cb-btn-primary mt-2 px-4 py-2 text-sm">+ Thêm ghi chú</button>
          </div>
        </div>
      )}

      {/* ---------- tab Hoat dong ---------- */}
      {tab === "activity" && (
        <div className="cb-card mt-4 p-5 text-sm">
          <div className="text-base font-bold text-ink">Hoạt động của đơn</div>
          {activityLogs.length === 0 ? (
            <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">
              Chưa có hoạt động nào cho đơn này.
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {activityLogs.map((log) => (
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


      {/* EMAIL3-20261216 — Credit Cards/Documents/Email Messages dung vi tri Cloudbeds. */}
      {tab === "credit_cards" && (
        <div className="cb-card mt-4 p-5 text-sm">
          <div className="text-base font-bold text-ink">Credit Cards</div>
          <p className="mt-2 text-muted">PMS chưa bật cổng thanh toán và không lưu thẻ khách. Tiền thẻ ảo của kênh được ghi nhận trong Folio bằng hình thức chung với nhãn “Kênh trả tiền”; khách trả tại quầy ghi bằng Add Payment.</p>
          <button onClick={() => setTab("folio")} className="cb-btn-ghost mt-3 px-3 py-1.5 text-xs">Mở Folio</button>
        </div>
      )}
      {tab === "documents" && (
        <div className="cb-card mt-4 p-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-base font-bold text-ink">Documents</div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => window.open(`/print/folio/${detail.id}`, "_blank")} className="cb-btn-ghost px-3 py-1.5 text-xs">Print Folio</button>
              <button onClick={printConfirmation} className="cb-btn-ghost px-3 py-1.5 text-xs">Print Confirmation</button>
            </div>
          </div>
          {invoices.length === 0 ? <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Chưa có hoá đơn nào cho đơn này.</p> : (
            <div className="mt-3 space-y-2">{invoices.map((inv) => (
              <div key={inv.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2 transition hover:bg-surface-muted">
                <span className="font-semibold text-ink">{inv.number}</span>
                <span className="text-xs text-muted">{inv.kind === "credit_note" ? "Phiếu điều chỉnh" : "Hoá đơn"} · {invoiceFolioLabel(inv)} · {inv.createdAt ? fmtDate(localDateOf(inv.createdAt)) : ""}</span>
                <span className="ml-auto font-semibold text-ink">{fmtM(inv.totalAmount)}</span>
                <button onClick={() => window.open(`/print/invoice/${inv.id}`, "_blank")} className="text-sm text-primary underline transition hover:brightness-90 active:scale-95">Xem/In</button>
                {inv.kind === "invoice" && inv.status !== "voided" && <button onClick={() => { setEmailInvoice({ id: inv.id, number: inv.number }); setEmailCompose("invoice"); }} className="text-sm text-primary underline transition hover:brightness-90 active:scale-95">Email Invoice</button>}
              </div>
            ))}</div>
          )}
        </div>
      )}
      {tab === "email" && (
        <EmailMessagesTab hotelId={HOTEL_ID} reservationId={detail.id} guestName={detail.guestName} guestEmail={detail.guestEmail} latestInvoiceId={latestInvoice?.id} latestInvoiceNumber={latestInvoice?.number} refreshKey={emailRefresh} onCompose={setEmailCompose} />
      )}
      <EmailComposeModal
        mode={emailCompose}
        onClose={() => setEmailCompose(null)}
        onSent={() => setEmailRefresh((v) => v + 1)}
        folioSummary={`Nhận phòng: ${fmtDate(detail.checkIn)}\nTrả phòng: ${fmtDate(detail.checkOut)} (${detailNights} đêm)\nLoại phòng: ${roomTypeName(detail.roomTypeId)}${detail.roomNumbers.length ? ` · Phòng ${detail.roomNumbers.join(", ")}` : ""}\nTổng Folio: ${fmtM(totalDue)}\nĐã thanh toán: ${fmtM(detail.paidAmount)}\nCòn nợ: ${fmtM(Math.max(0, balance))}`}
        hotelId={HOTEL_ID} reservationId={detail.id} guestName={detail.guestName} guestEmail={detail.guestEmail} latestInvoiceId={emailInvoice?.id ?? latestInvoice?.id} latestInvoiceNumber={emailInvoice?.number ?? latestInvoice?.number}
      />

      {/* ---------- hop tach ky (SPLIT1) ---------- */}
      {splitOpen && detail && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-transparent p-4" onClick={() => setSplitOpen(false)}>
          <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-lg font-bold text-ink">Tách kỳ ở</div>
                <div className="mt-0.5 text-sm text-muted">{detail.guestName} · {fmtDate(detail.checkIn)} → {fmtDate(detail.checkOut)} ({detailNights} đêm) · {roomTypeName(detail.roomTypeId)}</div>
              </div>
              <button onClick={() => setSplitOpen(false)} className="text-xl text-muted hover:text-ink" aria-label="Đóng">✕</button>
            </div>
            <div className="mt-4 space-y-4 text-sm">
              <div>
                <label className="mb-1 block font-medium text-ink">Ngày chuyển phòng (đoạn 2 bắt đầu)</label>
                <DatePicker value={splitDate} onChange={setSplitDate} min={minSplitDate(detail, businessDate, todayStr || localToday())} fullWidth />
                <p className="mt-1 text-xs text-muted">Đoạn 1: {fmtDate(detail.checkIn)} → {fmtDate(splitDate || detail.checkIn)} · Đoạn 2: {fmtDate(splitDate || detail.checkOut)} → {fmtDate(detail.checkOut)}. Hai đoạn nối ngày nhau, không có khoảng trống.</p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-ink">Loại phòng đoạn 2</label>
                <select value={splitTypeId} onChange={(e) => { setSplitTypeId(e.target.value); setSplitPlanId(""); }} className="w-full rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary">
                  {catalog.roomTypes.filter((t) => t.active !== false && (detail.status !== "in_house" || t.id !== detail.roomTypeId)).map((t) => (
                    <option key={t.id} value={t.id}>{t.name}{t.id === detail.roomTypeId ? " (loại hiện tại)" : ""}</option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-muted">{detail.status === "in_house" ? "Đang ở: gói đã khoá, tách kỳ chỉ đổi phòng/loại phòng. Đoạn sau theo gói cùng kênh của loại mới cho khoảng ngày đoạn sau, hoặc Override giữ giá cũ. Giảm giá dùng Điều chỉnh, phát sinh dùng Thêm sản phẩm/dịch vụ và Thu tiền." : "Chưa nhận phòng: đoạn sau dùng gói cùng kênh áp dụng cho loại phòng và khoảng ngày đoạn sau."} Phòng cụ thể gán sau trên Lịch phòng.</p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-ink">Gói giá đoạn 2{splitPlanOptions.length > 1 ? ` (${splitPlanOptions.length} gói cùng kênh — chọn gói áp dụng)` : ""}</label>
                <select value={splitNewPlan?.id ?? ""} onChange={(e) => setSplitPlanId(e.target.value)} className="w-full rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary">
                  {splitPlanOptions.length === 0 && <option value="">Chưa có gói áp dụng</option>}
                  {splitPlanOptions.map((plan) => (
                    <option key={plan.id} value={plan.id}>{plan.publicName || plan.name}</option>
                  ))}
                </select>
              </div>
              {splitCheck && !splitCheck.ok && (
                <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{splitCheck.error}</p>
              )}
              {splitCheck?.ok && splitCheck.warnings.length > 0 && (
                <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{splitCheck.warnings.join(" ")}</p>
              )}
              {splitCheck?.ok && splitPricingNow && splitAlloc && (
                <>
                  <div className="space-y-2">
                    <div className="font-medium text-ink">Tiền chênh lệch đoạn 2</div>
                    <div className="grid grid-cols-2 gap-2">
                      <button onClick={() => setSplitMode("charge")} className={`rounded-lg border px-3 py-2 text-left ${splitMode === "charge" ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-muted"}`}>
                        <span className="block font-semibold text-ink">+ tiền</span>
                        <span className="block text-xs text-muted">Áp giá loại mới: đoạn 2 {fmtM(splitPricingNow.seg2TotalCharge)}</span>
                      </button>
                      <button onClick={() => setSplitMode("override")} className={`rounded-lg border px-3 py-2 text-left ${splitMode === "override" ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-muted"}`}>
                        <span className="block font-semibold text-ink">Override · giữ giá cũ</span>
                        <span className="block text-xs text-muted">Đoạn 2 vẫn giá cũ: {fmtM(splitSeg2OverrideTotal)} (tổng cả kỳ không đổi)</span>
                      </button>
                    </div>
                    {splitModeUnpriced.length > 0 && (
                      <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Cách tính đang chọn chưa có giá đêm {splitModeUnpriced.map(fmtDate).join(", ")} — nhập giá ở Lịch giá hoặc chọn cách tính còn lại.</p>
                    )}
                  </div>
                  <div className="space-y-1 rounded-lg bg-[var(--nui-bg)] px-3 py-3">
                    <div className="flex justify-between"><span className="text-muted">Đoạn 1 · {roomTypeName(detail.roomTypeId)} ({nightsBetween(detail.checkIn, splitDate)} đêm)</span><span className="font-medium text-ink">{fmtM(splitSeg1Total)}</span></div>
                    <div className="flex justify-between"><span className="text-muted">Đoạn 2 · {roomTypeName(splitTypeId)} · {splitNewPlan?.publicName || splitNewPlan?.name || "chưa có gói"} ({nightsBetween(splitDate, detail.checkOut)} đêm)</span><span className="font-medium text-ink">{fmtM(splitSeg2TotalEff)}</span></div>
                    <div className="flex justify-between border-t border-line pt-1"><span className="font-semibold text-ink">Tổng cả kỳ</span><span className="font-bold text-ink">{fmtM(splitSeg1Total + splitSeg2TotalEff)}</span></div>
                    <div className="flex justify-between text-xs"><span className="text-muted">Tổng cũ</span><span className="text-muted">{fmtM(detail.totalAmount)}{splitSeg1Total + splitSeg2TotalEff !== detail.totalAmount ? ` · chênh ${splitSeg1Total + splitSeg2TotalEff > detail.totalAmount ? "+" : "−"}${fmtM(Math.abs(splitSeg1Total + splitSeg2TotalEff - detail.totalAmount))}` : " · không đổi"}</span></div>
                    <div className="flex justify-between border-t border-line pt-1"><span className="text-muted">Đã thu</span><span className="font-medium text-ink">{fmtM(detail.paidAmount)}</span></div>
                    {splitAlloc.movedTotal > 0 && (
                      <div className="text-xs text-muted">Tiền đã thu bù đủ đoạn 1 trước, chuyển {fmtM(splitAlloc.movedTotal)} sang đoạn 2{splitAlloc.movedChannel > 0 && splitAlloc.movedCounter > 0 ? ` (tiền kênh ${fmtM(splitAlloc.movedChannel)} + tiền tại quầy ${fmtM(splitAlloc.movedCounter)})` : splitAlloc.movedChannel > 0 ? " (tiền kênh)" : " (tiền tại quầy)"}.</div>
                    )}
                    {(extrasTotal !== 0 || (splitSeg1Tax?.vatService ?? 0) !== 0 || (splitSeg1Tax?.roomExclusive ?? 0) !== 0 || transferredAmount !== 0) && (
                      <div className="text-xs text-muted">Đoạn 1 phải thu {fmtM(splitSeg1Receivable)} = tiền phòng {fmtM(splitSeg1Total)} + dịch vụ/điều chỉnh {fmtM(extrasTotal)} + VAT dịch vụ {fmtM(splitSeg1Tax?.vatService ?? 0)} + thuế cộng thêm {fmtM(splitSeg1Tax?.roomExclusive ?? 0)} − đã chuyển phải thu {fmtM(transferredAmount)}. Tiền đã thu bù đủ khoản này trước rồi mới chuyển sang đoạn 2.</div>
                    )}
                    <div className="flex justify-between"><span className="text-muted">Còn nợ sau khi tách</span><span className="font-medium text-ink">Đoạn 1: {fmtM(Math.max(0, splitSeg1Receivable - splitAlloc.seg1Paid))} · Đoạn 2: {fmtM(Math.max(0, splitSeg2TotalEff - splitAlloc.seg2Paid))}</span></div>
                  </div>
                </>
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setSplitOpen(false)} className="cb-btn-ghost px-4 py-2 text-sm">Huỷ</button>
              <button onClick={submitSplit} disabled={splitBusy || !splitCheck?.ok || splitModeUnpriced.length > 0} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">{splitBusy ? "Đang tách..." : "Tách kỳ"}</button>
            </div>
          </div>
        </div>
      )}


      {walkOut && detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-2xl">
            <h2 className="text-lg font-bold text-ink">Khách bỏ đi còn nợ — biên bản ca trực</h2>
            <p className="mt-2 text-sm text-muted">Cảnh báo checkout còn nợ: chỉ admin/người được uỷ quyền mới phê duyệt. Nợ tại quầy <b className="text-danger">{fmtM(walkOut.amount)}</b> chuyển sang Sổ phải thu của khách, đơn trả phòng và phòng chuyển Chưa dọn.{nextSeg ? " Đoạn sau của kỳ tách sẽ huỷ, tiền/phí đoạn sau chuyển về đoạn đang ở trước khi ghi nợ." : ""} Nhân viên không tự động bị trừ lương/bù tiền; quản lí quyết định riêng sau khi rà soát.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium text-ink">Thời điểm khách bỏ đi *
                <input type="datetime-local" value={walkOut.leftAt} onChange={(e) => setWalkOut({ ...walkOut, leftAt: e.target.value })} className="mt-1 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-primary" />
              </label>
              <label className="block text-sm font-medium text-ink">Ca trực *
                <input value={walkOut.shiftName} readOnly title="Ca trực tự ghi theo giờ hiện tại" className="mt-1 w-full rounded-lg border border-line bg-[var(--nui-bg)] px-3 py-2 text-muted outline-none" />
              </label>
              <label className="block text-sm font-medium text-ink">Nhân viên phụ trách ca *
                <input value={walkOut.responsibleStaff} readOnly title="Tự ghi theo tài khoản đang đăng nhập" className="mt-1 w-full rounded-lg border border-line bg-[var(--nui-bg)] px-3 py-2 text-muted outline-none" />
              </label>
              <label className="block text-sm font-medium text-ink">Người nhận bàn giao *
                {walkOut.staffOptions.length > 0 ? (
                  <select value={walkOut.handoverTo} onChange={(e) => setWalkOut({ ...walkOut, handoverTo: e.target.value })} className="mt-1 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-primary">
                    <option value="">Chọn người nhận bàn giao</option>
                    {walkOut.staffOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                ) : <input value={walkOut.handoverTo} onChange={(e) => setWalkOut({ ...walkOut, handoverTo: e.target.value })} placeholder="Họ tên ca sau/quản lí nhận việc" className="mt-1 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-primary" />}
              </label>
              <label className="block text-sm font-medium text-ink">Người theo dõi thu nợ *
                {walkOut.staffOptions.length > 0 ? (
                  <select value={walkOut.collectionOwner} onChange={(e) => setWalkOut({ ...walkOut, collectionOwner: e.target.value })} className="mt-1 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-primary">
                    <option value="">Chọn người theo dõi thu nợ</option>
                    {walkOut.staffOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                ) : <input value={walkOut.collectionOwner} onChange={(e) => setWalkOut({ ...walkOut, collectionOwner: e.target.value })} placeholder="Họ tên người chịu trách nhiệm liên hệ khách" className="mt-1 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-primary" />}
              </label>
              <label className="block text-sm font-medium text-ink">Hạn theo dõi thu nợ *
                <input type="date" value={walkOut.collectionDeadline} onChange={(e) => setWalkOut({ ...walkOut, collectionDeadline: e.target.value })} className="mt-1 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-primary" />
              </label>
            </div>
            <label className="mt-3 block text-sm font-medium text-ink">Tình trạng phát hiện / diễn biến *
              <textarea value={walkOut.reason} onChange={(e) => setWalkOut({ ...walkOut, reason: e.target.value })} rows={3} placeholder="Kiểm tra phòng lúc nào, khách rời đi khi nào, đã liên hệ ra sao" className="mt-1 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-primary" />
            </label>
            <label className="mt-3 block text-sm font-medium text-ink">Bằng chứng / hồ sơ kèm theo *
              <textarea value={walkOut.evidenceNote} onChange={(e) => setWalkOut({ ...walkOut, evidenceNote: e.target.value })} rows={2} placeholder="Ảnh phòng, camera, tin nhắn/cuộc gọi, giấy tờ còn giữ, mã hồ sơ" className="mt-1 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-primary" />
            </label>
            <label className="mt-3 flex items-start gap-2 text-sm text-ink">
              <input type="checkbox" checked={walkOut.acknowledged} onChange={(e) => setWalkOut({ ...walkOut, acknowledged: e.target.checked })} className="mt-1" />
              <span>Tôi là admin/người được uỷ quyền, đã kiểm tra khách rời đi thật và phê duyệt checkout còn nợ; thông tin ca trực/bàn giao ở trên là đầy đủ.</span>
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setWalkOut(null)} disabled={walkOut.busy} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">Huỷ</button>
              <button onClick={() => void submitWalkOut()} disabled={walkOut.busy || !walkOut.acknowledged || !walkOut.reason.trim() || !walkOut.leftAt || !walkOut.shiftName.trim() || !walkOut.responsibleStaff.trim() || !walkOut.handoverTo.trim() || !walkOut.evidenceNote.trim() || !walkOut.collectionOwner.trim() || !walkOut.collectionDeadline} className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white transition hover:brightness-95 active:scale-95 disabled:opacity-50">{walkOut.busy ? "Đang xử lý..." : "Admin phê duyệt và chuyển phải thu"}</button>
            </div>
          </div>
        </div>
      )}
      {alertMsg && <AlertDialog message={alertMsg} onClose={() => setAlertMsg(null)} />}
      {earlyReq && <EarlyCheckoutDialog reservation={earlyReq.reservation} info={earlyReq.info} extrasDue={earlyReq.extrasDue} extrasDueKeep={earlyReq.extrasDueKeep} folioItems={earlyReq.folioItems ?? withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === earlyReq.reservation.id), earlyReq.reservation.id)} currency={currency} onCancel={() => setEarlyReq(null)} onChoose={(c) => { const f=earlyReq.onChoose; setEarlyReq(null); f(c); }} />}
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
