"use client";
// ALERT2 — app/[hotelId]/reservations/[id]/page.tsx (Chi tiet don, sua loi kieu check.error)
// check.error la string | undefined, setAlertMsg chi nhan string | null — them ?? "Có lỗi xảy ra." de het gach do.
// Nut Nhan/Tra/Huy/Khong den tren trang chi tiet ghi vao audit_logs + nap lai tab Hoat dong.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  DEFAULT_PAYMENT_METHODS,
  DEFAULT_TAXES,
  getChannelName,
  guestKey,
  isChannelPayMethod,
  mergeInvoiceSettings,
  paymentMethodName,
  resolvePlanPrice,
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
import { formatMoney } from "@/lib/money";
import { supabase } from "@/lib/supabase";
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { currentHotelId } from "@/lib/current-hotel";
import { markRoomsDirtyAfterCheckout } from "@/lib/checkout-housekeeping";
import { writeAuditLog } from "@/lib/audit-log";
import { useCurrentRole } from "@/lib/current-role";
import { STATUS_LABELS, STATUS_STYLES } from "@/components/ReservationBar";
import AlertDialog from "@/components/AlertDialog";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { DatePicker } from "@/components/DatePicker";
import { GuestTagChips } from "@/components/GuestTagChips";
import { IconLock, IconLockOpen } from "@/components/icons";
import {
  blockingReservations,
  buildRoomTaxSnapshot,
  canCancel,
  canCheckIn,
  canCheckOut,
  canEdit,
  channelDueAmount,
  computeInvoiceVat,
  computeTaxLines,
  defaultRoomTaxSnapshot,
  folioExtrasTotal,
  folioRoomRevenueTotal,
  folioServiceVatTotal,
  isHoldLive,
  loadTaxTables,
  priceBreakdown,
  applyNightlyRates,
  releaseExpiredHolds,
  roomFits,
  roomVatCodeOf,
  roomVatRateOf,
  standardPlanFor,
  validateEdit,
  validateExtend,
  validatePayment,
  formatInvoiceNumber,
  invoiceLinesTotal,
  validateRefund,
  type AvailabilityData,
  type StayRestrictions,
} from "@/lib/booking-rules";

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

type Note = { id: string; author: string; body: string; createdAt: string };
type AuditLog = { id: string; actorName: string; action: string; summary: string; createdAt: string };
// dd/MM/yyyy HH:mm (gio dia phuong cua trinh duyet).
const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
type TabKey = "stay" | "folio" | "guest" | "notes" | "activity";
const TABS: { key: TabKey; label: string }[] = [
  { key: "stay", label: "Chỗ ở" },
  { key: "folio", label: "Folio" },
  { key: "guest", label: "Khách" },
  { key: "notes", label: "Ghi chú" },
  { key: "activity", label: "Hoạt động" },
];

type GuestNote = { id: string; body: string; archived: boolean; createdAt: string };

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
  const [activityLogs, setActivityLogs] = useState<AuditLog[]>([]);
  const [tab, setTab] = useState<TabKey>("stay");

  // Folio kieu Cloudbeds (FOLIO1): sidebar folio + drawer thu/hoan/dieu chinh/doanh thu.
  const [folios, setFolios] = useState<Folio[]>([]);
  const [folioId, setFolioId] = useState<string>("default");
  const [arEntries, setArEntries] = useState<{ id: string; amount: number; createdAt: string; status: string }[]>([]);
  const [menuOpen, setMenuOpen] = useState<"" | "pay" | "charge">("");
  const [drawer, setDrawer] = useState<"" | "pay" | "refund" | "adjust" | "revenue" | "invoice">("");
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invSel, setInvSel] = useState<string[]>([]);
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
  const [dNote, setDNote] = useState("");
  const [dDate, setDDate] = useState("");
  const [dChargeType, setDChargeType] = useState("room");
  const [dRevType, setDRevType] = useState("manual");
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
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
// Hop xac nhan dung chung (thay cho confirm() cua trinh duyet).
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
  const [editError, setEditError] = useState("");
  const [eName, setEName] = useState("");
  const [ePhone, setEPhone] = useState("");
  const [eEmail, setEEmail] = useState("");
  const [eDob, setEDob] = useState("");
  const [eGender, setEGender] = useState("");
  const [eCountry, setECountry] = useState("");
  const [eAddress, setEAddress] = useState("");
  const [eTaxId, setETaxId] = useState("");
  const [guestNotes, setGuestNotes] = useState<GuestNote[]>([]);
  const [guestNotesLoaded, setGuestNotesLoaded] = useState(false);
  const [guestDraft, setGuestDraft] = useState("");
  const [guestSending, setGuestSending] = useState(false);
  const [showArchivedNotes, setShowArchivedNotes] = useState(false);
  const [eCheckIn, setECheckIn] = useState("");
  const [eCheckOut, setECheckOut] = useState("");
  const [eType, setEType] = useState("");
  const [ePlan, setEPlan] = useState("");
  const [eAdults, setEAdults] = useState(2);
  const [eChildren, setEChildren] = useState(0);
  const [eNote, setENote] = useState("");
  const [extending, setExtending] = useState(false);
  const [extCheckOut, setExtCheckOut] = useState("");
  const [extError, setExtError] = useState("");
  const [extBlockers, setExtBlockers] = useState<Reservation[]>([]);
  const [upgradingId, setUpgradingId] = useState<string | null>(null);

  const detail = reservations.find((r) => r.id === RES_ID) ?? null;
  // Ngay dich vu thuoc ngay lam viec da chot kiem dem thi khoa (NIGHTAUDIT1).
  const isDateClosed = (d: string) => businessDate !== null && d < businessDate;
  const roomTypeName = (id: string) => catalog.roomTypes.find((t) => t.id === id)?.name ?? id;
  const detailNights = detail ? nightsOf(detail) : 0;
  const detailExtras = detail ? folioItems.filter((f) => f.reservationId === detail.id) : [];
  // Chi cong dich vu (dong thu tien co method thi khong cong — tien thu tru o paidAmount).
  const extrasTotal = folioExtrasTotal(detailExtras);
  const roomRevTotal = folioRoomRevenueTotal(detailExtras);
  const servicesTotal = folioExtrasTotal(detailExtras) - roomRevTotal;
  const transferredAmount = detail?.transferredAmount ?? 0;
  // Don nhom (loai A): cac don cung group_id — tong gop ca nhom (xep theo ma don: chinh truoc, -2, -3 sau).
  const groupOrder = (id: string) => { const m = id.match(/-(\d+)$/); return m ? Number(m[1]) : 0; };
  const groupMembers = (detail?.groupId ? reservations.filter((r) => r.groupId === detail.groupId) : []).sort((a, b) => groupOrder(a.id) - groupOrder(b.id));
  const isGroup = groupMembers.length > 1;
  // Thanh vien da huy / khong den khong tinh vao tong nhom — cung luat nhu balance o tren.
  const activeMembers = groupMembers.filter((m) => m.status !== "cancelled" && m.status !== "no_show");
  const groupTotal = activeMembers.reduce((sum, m) => sum + m.totalAmount, 0);
  const groupBalance = activeMembers.reduce((sum, m) => {
    const exItems = folioItems.filter((f) => f.reservationId === m.id);
    const ex = folioExtrasTotal(exItems);
    // FIN2: cong VAT10 dich vu cua thanh vien (thue cong them tren phong
    // bang 0 voi bo thue seed — chi VAT8 goc trong gia).
    return sum + (m.totalAmount + ex + folioServiceVatTotal(exItems) - m.paidAmount - (m.transferredAmount ?? 0));
  }, 0);
  // Hinh thuc thu tien theo ben thu ho (kieu Cloudbeds: tien kenh tra ghi rieng, khong tra trung).
  const isChannelPay = detail?.paymentCollector === "channel_collect";
  // FIN1 — phuong thuc doc tu bang payment_methods (chi method dang bat
  // cho PMS); don kenh thu ho chi ghi bang the / chuyen khoan; tat
  // "Accept credit cards" o Finance thi an het hang the.
  const visiblePayMethods = payMethods.filter((m) => m.active && m.displayPms && (acceptCards || m.kind !== "card_brand") && (!isChannelPay || isChannelPayMethod(m)));
  const methodName = (code?: string | null) => paymentMethodName(payMethods, code);
  const detailPlan = detail ? catalog.ratePlans.find((p) => p.id === detail.ratePlanId) : undefined;
  const detailBreakdown =
    detail && detailPlan
      ? applyNightlyRates(priceBreakdown(detailPlan, catalog.ratePlans, detail.checkIn, detail.checkOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods), detail.nightlyRates)
      : null;
  // Tien phong kieu Cloudbeds: dem nao chua toi (tu hom nay tro di) thi o muc
  // "Cho ghi (Pending)" — chua ghi so nhung van tinh vao tong phai thu / con no.
  const roomNights: { date: string; price: number | null }[] =
    detail && detailBreakdown && detailBreakdown.unpriced.length === 0
      ? detailBreakdown.perNight.map((n) => ({ date: n.date, price: n.price }))
      : detail
        ? Array.from({ length: detailNights }, (_, i) => {
            const base = Math.floor(detail.totalAmount / Math.max(1, detailNights));
            const amount = i === detailNights - 1 ? detail.totalAmount - base * (detailNights - 1) : base;
            return { date: addDays(detail.checkIn, i), price: amount };
          })
        : [];
  const pendingNights = roomNights.filter((n) => n.date >= (todayStr || localToday()));
  const postedNights = roomNights.filter((n) => n.date < (todayStr || localToday()));
  const pendingTotal = pendingNights.reduce((a, n) => a + (n.price ?? 0), 0);
  // FIN2 — tong phai tra dung ham chung (tien phong + dich vu + VAT10 dich
  // vu + thue cong them tren phong; VAT8 chi tach dong, khong cong them).
  const taxLines = detail ? computeTaxLines({ booking: detail, items: detailExtras, nightlyPrices: roomNights }) : null;
  const totalDue = detail ? detail.totalAmount + extrasTotal + (taxLines?.vatService ?? 0) + (taxLines?.roomExclusive ?? 0) : 0;
  // Don da huy / khach khong den thi khong con no — giong Tong quan (o do
  // vong tinh tien bo qua han 2 trang thai nay). Chi don con hieu luc moi
  // tinh tong phai thu tru da thu / da chuyen.
  const balance = detail && detail.status !== "cancelled" && detail.status !== "no_show"
    ? totalDue - detail.paidAmount - transferredAmount
    : 0;
  const roomNightRow = (n: { date: string; price: number | null }) => (
    <div key={n.date} className="flex justify-between gap-3">
      <span className="text-muted">Tiền phòng — đêm {fmtDate(n.date)}{(detail?.roomNumbers.length ?? 0) > 1 ? ` (${detail?.roomNumbers.length} phòng)` : ""}</span>
      <span className="font-medium text-ink">{n.price === null ? "Chưa có giá" : `${fmtM(n.price)}`}</span>
    </div>
  );

  const availData: AvailabilityData = useMemo(
    () => ({ rooms: catalog.rooms, reservations, blocks: roomBlocks, invBlocks, holds }),
    [catalog.rooms, reservations, roomBlocks, invBlocks, holds],
  );

  useEffect(() => {
    setTodayStr(localToday());
  }, []);

  // FIN2 — bang thue + ten nguon (de tinh lai thue + hien nguon dat phong).
  useEffect(() => {
    if (!HOTEL_ID) return;
    (async () => {
      const t = await loadTaxTables(HOTEL_ID);
      setTaxes(t.taxes);
      setSourceAssigns(t.sourceAssignments);
      setTaxTablesLoaded(t.loaded);
      try {
        const { data } = await supabase.from("reservation_sources").select("id, name").eq("hotel_id", HOTEL_ID);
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
      const [res, rr, folio, typesRes, roomsRes, plansRes, blocksRes, invRes, notesRes, logsRes, baseRes, arRes, gpRes, holdsRes, foliosRes, invoicesRes, hotelBdRes, pmRes, finRes] = await Promise.all([
        supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("booked_at", { ascending: false }),
        supabase.from("reservation_rooms").select("reservation_id, room_number, locked"),
        supabase.from("folio_items").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("room_types").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("reservation_notes").select("id, author, body, created_at").eq("reservation_id", RES_ID).order("created_at", { ascending: true }),
        supabase.from("audit_logs").select("id, actor_name, action, summary, created_at").eq("hotel_id", HOTEL_ID).eq("entity_type", "reservation").eq("entity_id", RES_ID).order("created_at", { ascending: false }).limit(100),
        supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID),
        // Bang moi (SQL 28) — chua chay SQL thi coi nhu chua chuyen gi (khong chan load trang).
        supabase.from("ar_entries").select("id, reservation_id, amount, status, created_at").eq("hotel_id", HOTEL_ID),
        supabase.from("guest_profiles").select("key, tags").eq("hotel_id", HOTEL_ID),
        supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("folios").select("id, reservation_id, name, created_at").eq("reservation_id", RES_ID).order("created_at", { ascending: true }),
        supabase.from("invoices").select("*").eq("reservation_id", RES_ID).order("created_at", { ascending: false }),
        // Ngay lam viec (NIGHTAUDIT1) — chua chay SQL thi loi, bo qua (giu luat cu).
        supabase.from("hotels").select("business_date, currency").eq("id", HOTEL_ID).single(),
        // Phuong thuc thanh toan + cai dat finance (FIN1) — chua chay SQL thi loi, bo qua (dung bo mac dinh).
        supabase.from("payment_methods").select("code, name, kind, active, display_pms, display_booking, is_default, sort_order").eq("hotel_id", HOTEL_ID).order("sort_order"),
        supabase.from("finance_settings").select("invoice_prefix, invoice_start, accept_credit_cards, invoice_settings").eq("hotel_id", HOTEL_ID).maybeSingle(),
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
      const arMap = new Map<string, number>();
      for (const row of arRes.data ?? []) {
        if (row.status === "void") continue;
        arMap.set(row.reservation_id, (arMap.get(row.reservation_id) ?? 0) + Number(row.amount));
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
          taxSnapshot: (r.tax_snapshot as TaxSnapshot | null) ?? undefined,
          paymentCollector: r.payment_collector,
          roomNumbers: roomsMap.get(r.id) ?? [],
          lockedRooms: lockedMap.get(r.id) ?? [],
          roomTypeId: r.room_type_id,
          ratePlanId: r.rate_plan_id ?? "",
          checkIn: r.check_in,
          checkOut: r.check_out,
          guests: (r.adults ?? 0) + (r.children ?? 0),
          adults: r.adults,
          children: r.children,
          totalAmount: r.total_amount,
          nightlyRates: (r.nightly_rates as Record<string, number> | null) ?? undefined,
          groupId: r.group_id ?? undefined,
          isLongStay: r.is_long_stay ?? undefined,
          paidAmount: r.paid_amount,
          transferredAmount: arMap.get(r.id) ?? 0,
          tags: tagsMap.get(guestKey(r.guest_name, r.guest_phone ?? "")) ?? [],
          status: r.status,
          createdAt: localDateOf(String(r.booked_at)),
          note: r.note ?? undefined,
        }))
      );
      setFolioItems(
        (folio.data ?? []).map((f) => ({ id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label, amount: f.amount, method: f.method ?? undefined, voided: f.voided ?? undefined, note: f.note ?? undefined, quantity: f.quantity ?? undefined, kind: f.kind ?? undefined, folioId: f.folio_id ?? undefined, invoiceId: f.invoice_id ?? undefined, createdAt: f.created_at ?? undefined, postedAt: f.posted_at ?? undefined, taxAmount: f.tax_amount ?? undefined, taxCode: f.tax_code ?? undefined }))
      );
      // Ngay lam viec (NIGHTAUDIT1) — loi (chua chay SQL) thi giu null = luat cu.
      if (!hotelBdRes.error && hotelBdRes.data) setBusinessDate((hotelBdRes.data.business_date as string | null) ?? null);
      if (!hotelBdRes.error && hotelBdRes.data?.currency) setCurrency(hotelBdRes.data.currency as string);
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
        (arRes.data ?? []).filter((row) => row.reservation_id === RES_ID && row.status !== "void").map((row) => ({ id: row.id, amount: Number(row.amount), createdAt: row.created_at ?? "", status: row.status }))
      );
      setInvoices(
        (invoicesRes.data ?? []).map((row) => ({ id: row.id, reservationId: row.reservation_id, number: row.number, kind: (row.kind ?? "invoice") as Invoice["kind"], status: (row.status ?? "open") as Invoice["status"], totalAmount: Number(row.total_amount ?? 0), paidAmount: Number(row.paid_amount ?? 0), lines: (row.lines ?? []) as InvoiceLine[], voidedInvoiceId: row.voided_invoice_id ?? undefined, createdAt: row.created_at ?? "" }))
      );
      setNotes(
        (notesRes.data ?? []).map((n) => ({ id: n.id, author: n.author, body: n.body, createdAt: n.created_at }))
      );
      setActivityLogs(
        (logsRes.data ?? []).map((l) => ({ id: l.id, actorName: l.actor_name ?? "—", action: l.action, summary: l.summary, createdAt: l.created_at }))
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
        for (let from = 0; ; from += 1000) {
          const { data: page, error: priceErr } = await supabase
            .from("rate_prices")
            .select("rate_plan_id, date, price, min_stay, max_stay, cta, ctd")
            .in("rate_plan_id", [...planIds])
            .range(from, from + 999);
          if (priceErr) {
            setLoadError(priceErr.message);
            setLoading(false);
            return;
          }
          priceRows = [...priceRows, ...(page ?? [])];
          if (!page || page.length < 1000) break;
        }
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
  async function patchReservation(id: string, patch: Partial<Reservation>): Promise<boolean> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.status !== undefined) dbPatch.status = patch.status;
    if (patch.paidAmount !== undefined) dbPatch.paid_amount = patch.paidAmount;
    if (patch.guestName !== undefined) dbPatch.guest_name = patch.guestName;
    if (patch.guestPhone !== undefined) dbPatch.guest_phone = patch.guestPhone;
    if (patch.guestEmail !== undefined) dbPatch.guest_email = patch.guestEmail;
    if (patch.guestDob !== undefined) dbPatch.guest_dob = patch.guestDob;
    if (patch.guestGender !== undefined) dbPatch.guest_gender = patch.guestGender;
    if (patch.guestCountry !== undefined) dbPatch.guest_country = patch.guestCountry;
    if (patch.guestAddress !== undefined) dbPatch.guest_address = patch.guestAddress;
    if (patch.guestTaxId !== undefined) dbPatch.guest_tax_id = patch.guestTaxId;
    if (patch.checkIn !== undefined) dbPatch.check_in = patch.checkIn;
    if (patch.checkOut !== undefined) dbPatch.check_out = patch.checkOut;
    if (patch.adults !== undefined) dbPatch.adults = patch.adults;
    if (patch.children !== undefined) dbPatch.children = patch.children;
    if (patch.roomTypeId !== undefined) dbPatch.room_type_id = patch.roomTypeId;
    if (patch.ratePlanId !== undefined) dbPatch.rate_plan_id = patch.ratePlanId;
    if (patch.totalAmount !== undefined) dbPatch.total_amount = patch.totalAmount;
    if (patch.note !== undefined) dbPatch.note = patch.note ?? null;
    const { error } = await supabase.from("reservations").update(dbPatch).eq("id", id);
    if (error) {
      showToast("Lưu xuống cơ sở dữ liệu không thành công: " + error.message, "error");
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

  // Nap lai nhat ky hoat dong cua don (goi sau khi doi trang thai).
  async function loadActivityLogs() {
    const { data: logs } = await supabase
      .from("audit_logs")
      .select("id, actor_name, action, summary, created_at")
      .eq("hotel_id", HOTEL_ID)
      .eq("entity_type", "reservation")
      .eq("entity_id", RES_ID)
      .order("created_at", { ascending: false })
      .limit(100);
    setActivityLogs((logs ?? []).map((l) => ({ id: l.id, actorName: l.actor_name ?? "—", action: l.action, summary: l.summary, createdAt: l.created_at })));
  }

  // ---------- doi trang thai: chay bo kiem tra dung chung truoc ----------
  // Chi cho doi sang trang thai hop le tu trang thai hien tai — don da tra
  // phong / da huy / khong den thi khong doi duoc nua (vien trang thai chi
  // hien vien trang thai, khong mo menu).
  const NEXT_STATUSES: Record<ReservationStatus, ReservationStatus[]> = {
    pending: ["confirmed", "cancelled", "no_show"],
    confirmed: ["in_house", "cancelled", "no_show"],
    in_house: ["checked_out"],
    checked_out: [],
    cancelled: [],
    no_show: [],
  };
  const statusOptions = (s: ReservationStatus): ReservationStatus[] => NEXT_STATUSES[s] ?? [];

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

  async function changeStatus(id: string, status: ReservationStatus) {
    const r = reservations.find((x) => x.id === id);
    if (!r) return;
    if (["checked_out", "cancelled", "no_show"].includes(r.status)) {
      setAlertMsg("Đơn đã trả phòng / đã huỷ / khách không đến không đổi trạng thái được.");
      return;
    }
    if (status === "in_house") {
      const check = canCheckIn(availData, r);
      if (!check.ok) { setAlertMsg(check.error ?? "Có lỗi xảy ra."); return; }
      if (check.warnings.length > 0 && !(await askConfirm(`${check.warnings.join("\n")}\nVẫn nhận phòng?`, "Nhận phòng"))) return;
    } else if (status === "checked_out") {
      const items = folioItems.filter((f) => f.reservationId === r.id);
      const ex = folioExtrasTotal(items);
      const chDue = channelDueAmount(r.totalAmount, items, r.transferredAmount ?? 0);
      // FIN2: so con no gom ca VAT10 dich vu (thue cong them tren phong bang 0 voi bo thue seed).
      const check = canCheckOut(r, r.totalAmount + ex + folioServiceVatTotal(items) - r.paidAmount - (r.transferredAmount ?? 0), chDue);
      if (!check.ok) { setAlertMsg(check.error ?? "Có lỗi xảy ra."); return; }
      if (check.warnings.length > 0 && !(await askConfirm(check.warnings.join("\n"), "Trả phòng"))) return;
    } else if (status === "cancelled") {
      const check = canCancel(r);
      if (!check.ok) { setAlertMsg(check.error ?? "Có lỗi xảy ra."); return; }
      if (!(await askConfirm(`Huỷ đơn ${r.id} của ${r.guestName}?`, "Huỷ đơn"))) return;
    } else if (status === "no_show") {
      if (r.status !== "confirmed") { setAlertMsg("Chỉ đánh dấu không đến cho đơn đã xác nhận."); return; }
      if (!(await askConfirm(`Đánh dấu khách không đến cho đơn ${r.id} của ${r.guestName}?`, "Đánh dấu không đến"))) return;
    }
    const ok = await patchReservation(id, { status });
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
        details: { reservationId: id, guestName: r.guestName, checkIn: r.checkIn, checkOut: r.checkOut, roomNumbers: r.roomNumbers, oldStatus: r.status, newStatus: status, totalAmount: r.totalAmount },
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

  // ---------- folio kieu Cloudbeds (FOLIO1): drawer + folio tach ----------
  const dShort = (d: string) => d.split("-").reverse().join("/");
  const folioList: Folio[] = folios.length > 0 ? folios : [{ id: "default", reservationId: detail?.id ?? "", name: "Folio 1" }];
  const folioName = (id: string) => folioList.find((f) => f.id === id)?.name ?? "Folio 1";
  const folioItemsOf = (fid: string) => detailExtras.filter((f) => (f.folioId ?? "default") === fid);
  const roomFolioId = folioList[0]?.id ?? "default";
  // So da hoan (de hien o khoi tong ket): dong hoan co so am nen doi dau.
  const refundIssued = -detailExtras.filter((f) => !f.voided && f.kind === "refund").reduce((a, f) => a + f.amount, 0);
  const folioBalance = (fid: string) => {
    // Don da huy / khong den: khong con no o bat ky folio nao — giong balance o tren.
    if (!detail || detail.status === "cancelled" || detail.status === "no_show") return 0;
    const items = folioItemsOf(fid).filter((f) => !f.voided);
    // Dong tien phong da ghi (kind room, NIGHTAUDIT1) khong cong vao
    // phi them — tien phong da nam trong totalAmount cua don roi.
    const charges = items.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
    const paid = items.filter((f) => f.method).reduce((a, f) => a + f.amount, 0);
    const rooms = fid === roomFolioId ? (detail?.totalAmount ?? 0) : 0;
    const transferred = fid === roomFolioId ? transferredAmount : 0;
    return rooms + charges - paid - transferred;
  };

  function openFolioDrawer(kind: "pay" | "refund" | "adjust" | "revenue") {
    if (!detail) return;
    setMenuOpen("");
    setDMethod(visiblePayMethods[0]?.code ?? "cash");
    setDNote("");
    // Mac dinh ngay lam viec hien tai (ngay da chot kiem dem
    // thi khong ghi duoc nua — xem guard o cac ham submit ben duoi).
    setDDate(businessDate ?? (todayStr || localToday()));
    setDChargeType("room");
    setDRevType("manual");
    setDAmount(kind === "pay" ? balance : 0);
    setDrawer(kind);
  }

  async function submitPayment() {
    if (!detail || drawerBusy) return;
    const check = validatePayment(dAmount, balance);
    if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
    if (dDate && dDate > (todayStr || localToday())) { showToast("Ngày ghi không được sau hôm nay — ngày tương lai (hẹn thu) để làm sau.", "error"); return; }
    // Khong ghi moi giao dich vao ngay lam viec da chot kiem
    // dem (ngay do tong da khoa). Loi nay phat hien luc test NIGHTAUDIT1.
    if (businessDate !== null && dDate && dDate < businessDate) { showToast(`Ngày ghi ${fmtDate(dDate)} đã chốt kiểm đêm — chọn ngày làm việc hiện tại ${fmtDate(businessDate)} để ghi.`, "error"); return; }
    setDrawerBusy(true);
    try {
      const item: FolioItem = { id: `fi-pay-${Date.now()}`, reservationId: detail.id, date: dDate || localToday(), label: isChannelPay ? "Kênh trả tiền" : "Thanh toán", amount: dAmount, method: dMethod, kind: "payment", note: dNote.trim() || undefined, quantity: 1, createdAt: new Date().toISOString(), folioId: folioId === "default" ? null : folioId };
      const { error } = await supabase.from("folio_items").insert({
        id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        date: item.date, label: item.label, amount: item.amount, method: item.method, note: item.note ?? null, quantity: 1, kind: "payment", folio_id: item.folioId ?? null,
      });
      if (error) { showToast("Ghi nhận thanh toán không thành công: " + error.message, "error"); return; }
      const ok = await patchReservation(detail.id, { paidAmount: detail.paidAmount + dAmount });
      if (!ok) { await supabase.from("folio_items").delete().eq("id", item.id); return; }
      setFolioItems((prev) => [...prev, item]);
      setDrawer("");
      showToast(isChannelPay ? `Đã ghi nhận tiền kênh trả ${fmtM(dAmount)} (${methodName(dMethod)}).` : `Đã ghi nhận thanh toán ${fmtM(dAmount)} (${methodName(dMethod)}).`);
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "payment_added", entityType: "reservation", entityId: detail.id,
        summary: `${isChannelPay ? "Kênh trả" : "Thu tiền"} ${fmtM(dAmount)} (${methodName(dMethod)}) — ${detail.guestName} · ${dShort(detail.checkIn)} → ${dShort(detail.checkOut)}${detail.roomNumbers.length > 0 ? ` · phòng ${detail.roomNumbers.join(", ")}` : ""}`,
        details: { reservationId: detail.id, guestName: detail.guestName, amount: dAmount, method: dMethod, checkIn: detail.checkIn, checkOut: detail.checkOut, roomNumbers: detail.roomNumbers },
      });
    } finally {
      setDrawerBusy(false);
    }
  }

  async function submitRefund() {
    if (!detail || drawerBusy) return;
    const check = validateRefund(dAmount, detail.paidAmount);
    if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
    if (dDate && dDate > (todayStr || localToday())) { showToast("Ngày ghi không được sau hôm nay.", "error"); return; }
    // Khong ghi moi giao dich vao ngay lam viec da chot kiem dem.
    if (businessDate !== null && dDate && dDate < businessDate) { showToast(`Ngày ghi ${fmtDate(dDate)} đã chốt kiểm đêm — chọn ngày làm việc hiện tại ${fmtDate(businessDate)} để ghi.`, "error"); return; }
    if (!(await askConfirm(`Hoàn ${fmtM(dAmount)} (${methodName(dMethod)}) cho ${detail.guestName}? Dòng hoàn không xoá được — ghi sai thì ghi nhận thanh toán bù lại.`, "Xác nhận hoàn tiền"))) return;
    setDrawerBusy(true);
    try {
      const item: FolioItem = { id: `fi-ref-${Date.now()}`, reservationId: detail.id, date: dDate || localToday(), label: isChannelPay ? "Kênh trả tiền (hoàn lại)" : "Hoàn tiền", amount: -dAmount, method: dMethod, kind: "refund", note: dNote.trim() || undefined, quantity: 1, createdAt: new Date().toISOString(), folioId: folioId === "default" ? null : folioId };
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
      setDrawerBusy(false);
    }
  }

  async function submitRoomRevenue() {
    if (!detail || drawerBusy) return;
    if (!(dAmount > 0)) { showToast("Số tiền cộng thêm phải lớn hơn 0.", "error"); return; }
    if (dDate && dDate > (todayStr || localToday())) { showToast("Ngày ghi không được sau hôm nay.", "error"); return; }
    // Khong ghi moi giao dich vao ngay lam viec da chot kiem dem.
    if (businessDate !== null && dDate && dDate < businessDate) { showToast(`Ngày ghi ${fmtDate(dDate)} đã chốt kiểm đêm — chọn ngày làm việc hiện tại ${fmtDate(businessDate)} để ghi.`, "error"); return; }
    const typeLabel = dRevType === "cancel" ? "Phí huỷ" : dRevType === "noshow" ? "Phí không đến" : "Thủ công";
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
      setDrawerBusy(false);
    }
  }

  async function submitAdjust() {
    if (!detail || drawerBusy) return;
    if (!(dAmount > 0)) { showToast("Số tiền trừ phải lớn hơn 0.", "error"); return; }
    if (dDate && dDate > (todayStr || localToday())) { showToast("Ngày ghi không được sau hôm nay.", "error"); return; }
    // Khong ghi moi giao dich vao ngay lam viec da chot kiem dem.
    if (businessDate !== null && dDate && dDate < businessDate) { showToast(`Ngày ghi ${fmtDate(dDate)} đã chốt kiểm đêm — chọn ngày làm việc hiện tại ${fmtDate(businessDate)} để ghi.`, "error"); return; }
    const typeLabel = dChargeType === "room" ? "Tiền phòng" : dChargeType === "service" ? "Dịch vụ" : dChargeType === "manual" ? "Doanh thu phòng thủ công" : dChargeType === "cancel" ? "Phí huỷ" : "Phí không đến";
    setDrawerBusy(true);
    try {
      // FIN2: dieu chinh ghi theo tong tien (da gom VAT neu co) nen
      // khong luu them VAT (tax_amount = 0) — tong cuoi van dung nho ham
      // tong chung; neu tru dich vu thi nho nhap so da gom VAT10.
      const item: FolioItem = { id: `fi-adj-${Date.now()}`, reservationId: detail.id, date: dDate || localToday(), label: `Điều chỉnh giảm — ${typeLabel}`, amount: -dAmount, kind: "adjustment", note: dNote.trim() || undefined, quantity: 1, createdAt: new Date().toISOString(), folioId: folioId === "default" ? null : folioId, taxAmount: 0, taxCode: undefined };
      const { error } = await supabase.from("folio_items").insert({
        id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        date: item.date, label: item.label, amount: item.amount, note: item.note ?? null, quantity: 1, kind: "adjustment", folio_id: item.folioId ?? null,
        tax_amount: 0, tax_code: null,
      });
      if (error) { showToast("Điều chỉnh giảm không thành công: " + error.message, "error"); return; }
      setFolioItems((prev) => [...prev, item]);
      setDrawer("");
      showToast(`Đã điều chỉnh giảm ${fmtM(dAmount)} (${typeLabel}).`);
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "charge_adjusted", entityType: "reservation", entityId: detail.id,
        summary: `Điều chỉnh giảm ${fmtM(dAmount)} (${typeLabel}) — ${detail.guestName} · ${dShort(detail.checkIn)} → ${dShort(detail.checkOut)}`,
        details: { reservationId: detail.id, guestName: detail.guestName, amount: dAmount, chargeType: dChargeType },
      });
    } finally {
      setDrawerBusy(false);
    }
  }

  async function voidFolioItem(id: string) {
    if (!detail) return;
    const item = folioItems.find((f) => f.id === id);
    if (!item || item.voided) return;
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
    const name = newFolioName.trim();
    if (!name) { showToast("Nhập tên folio trước đã.", "error"); return; }
    let base = folios;
    if (base.length === 0) {
      const f1: Folio = { id: `fo-${Date.now()}`, reservationId: detail.id, name: "Folio 1" };
      const { error } = await supabase.from("folios").insert({ id: f1.id, reservation_id: f1.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, name: f1.name });
      if (error) { showToast("Tạo Folio 1 không thành công: " + error.message, "error"); return; }
      await supabase.from("folio_items").update({ folio_id: f1.id }).eq("reservation_id", detail.id).is("folio_id", null);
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
    if (folios.length <= 1) { showToast("Phải còn ít nhất 1 folio.", "error"); return; }
    if (folioItemsOf(id).length > 0) { showToast("Folio này còn giao dịch — chuyển hết sang folio khác trước rồi mới xoá.", "error"); return; }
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

  async function moveFolioItems(ids: string[], destId: string) {
    if (!detail || ids.length === 0) return;
    const dest = destId === "default" ? null : destId;
    const { error } = await supabase.from("folio_items").update({ folio_id: dest }).in("id", ids);
    if (error) { showToast("Chuyển giao dịch không thành công: " + error.message, "error"); return; }
    setFolioItems((prev) => prev.map((f) => (ids.includes(f.id) ? { ...f, folioId: dest ?? undefined } : f)));
    showToast(`Đã chuyển ${ids.length} dòng sang ${folioName(destId)}.`);
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "folio_updated", entityType: "reservation", entityId: detail.id,
      summary: `Chuyển ${ids.length} giao dịch sang ${folioName(destId)} — ${detail.guestName}`,
      details: { reservationId: detail.id, folioItemIds: ids, toFolioId: destId },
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
  const storedRoomRow = (f: FolioItem): FolioRow => ({
    key: f.id,
    serviceDate: f.date,
    name: f.label,
    room: detail?.roomNumbers.join(", ") ?? "",
    type: "Tiền phòng",
    notes: f.note ?? "",
    qty: f.quantity ?? 1,
    debit: f.amount,
    credit: 0,
    unpriced: false,
    status: "posted" as const,
    voided: false,
    kind: "room" as const,
    itemId: f.id,
    createdAt: f.createdAt ?? undefined,
    invoiceId: f.invoiceId ?? undefined,
  });
  const roomRows: FolioRow[] = folioId === roomFolioId ? [
    ...roomNights.map((n) => {
      const stored = storedRoomByDate.get(n.date);
      if (stored) return storedRoomRow(stored);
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
        itemId: undefined,
      };
    }),
    // Dong tien phong da ghi ma ngay khong con trong lich o (doi ngay sau
    // khi ghi) — van hien de doi chieu.
    ...[...storedRoomByDate.values()]
      .filter((f) => !roomNights.some((n) => n.date === f.date))
      .map((f) => storedRoomRow(f)),
  ] : [];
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
  }));
  const arRows: FolioRow[] = (folioId === roomFolioId ? arEntries : []).map((a) => ({
    key: `ar-${a.id}`,
    serviceDate: a.createdAt ? localDateOf(a.createdAt) : (todayStr || localToday()),
    name: "Chuyển sang phải thu (kênh)",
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

  // ---------- hoa don (INVOICE1): cac dong chua xuat, xuat theo ca don ----------
  // Chi tinh hoa don con hieu luc (hoa don thuong, chua huy) — hoa don da huy thi
  // cac dong duoc mo khoa de xuat lai, phieu dieu chinh khong khoa dong nao.
  const liveInvoices = invoices.filter((inv) => inv.kind === "invoice" && inv.status !== "voided");
  const invoicedItemIds = new Set(liveInvoices.flatMap((inv) => inv.lines.map((l) => l.folioItemId).filter((x): x is string => !!x)));
  const invoicedRoomDates = new Set(liveInvoices.flatMap((inv) => inv.lines.filter((l) => !l.folioItemId && l.type === "Tiền phòng").map((l) => l.serviceDate)));
  const invoiceableAll: FolioRow[] = [
    // NIGHTAUDIT1: dem da ghi thi xuat theo dong luu that (khoa dong do
    // bang invoice_id); dem chua ghi thi xuat theo dong tinh ra nhu cu.
    ...roomNights.filter((n) => n.price !== null || storedRoomByDate.has(n.date)).map((n) => {
      const stored = storedRoomByDate.get(n.date);
      return {
        key: stored ? stored.id : `room-${n.date}`,
        serviceDate: n.date,
        name: stored ? stored.label : roomRowName(n.date),
        room: detail?.roomNumbers.join(", ") ?? "",
        type: "Tiền phòng",
        notes: "",
        qty: 1,
        debit: stored ? stored.amount : (n.price ?? 0),
        credit: 0,
        unpriced: false,
        // FIN3: trang thai that nhu bang folio — dem chua toi la pending.
        status: (n.date >= (todayStr || localToday()) ? "pending" : "posted") as "posted" | "pending",
        voided: false,
        kind: "room" as const,
        itemId: stored ? stored.id : undefined,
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
    })),
  ].filter((r) => (r.itemId ? !invoicedItemIds.has(r.itemId) : !invoicedRoomDates.has(r.serviceDate)));
  // FIN3: tat "Allow invoicing pending transactions" thi an dong cho ghi.
  const invoiceableRows: FolioRow[] = allowPending ? invoiceableAll : invoiceableAll.filter((r) => r.status === "posted");
  const hiddenPendingCount = invoiceableAll.length - invoiceableRows.length;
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
    const { data } = await supabase.from("guest_notes").select("id, note, archived, created_at").eq("hotel_id", HOTEL_ID).eq("guest_profile_id", gp[0].id).order("created_at", { ascending: false });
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
    setInvSel(invoiceableRows.map((r) => r.key));
    setDrawer("invoice");
  }
  async function submitInvoice() {
    if (!detail || drawerBusy) return;
    const lines: InvoiceLine[] = invoiceableRows.filter((r) => invSel.includes(r.key)).map((r) => ({ folioItemId: r.itemId ?? null, serviceDate: r.serviceDate, name: r.name, room: r.room, type: r.type, notes: r.notes, quantity: r.qty, debit: r.debit, credit: r.credit }));
    if (lines.length === 0) { showToast("Chưa chọn dòng nào để xuất hoá đơn.", "error"); return; }
    // FIN2: dong VAT (anh chup — khong doi sau khi tao). VAT8 chi tach dong
    // (debit = credit) nen khong doi tong; VAT10 cong them vao tong.
    const vatServiceDate = invSelectedRows.find((r) => r.type !== "Tiền phòng")?.serviceDate ?? invSelectedRows[0]?.serviceDate ?? detail.checkIn;
    if (invVat.vat8 > 0) lines.push({ folioItemId: null, serviceDate: vatServiceDate, name: "VAT 8% (đã gồm trong giá phòng)", room: detail.roomNumbers.join(", "), type: "VAT 8%", notes: "Đã gồm trong giá phòng, không cộng thêm vào tổng", quantity: 1, debit: invVat.vat8, credit: invVat.vat8 });
    if (invVat.vat10 > 0) lines.push({ folioItemId: null, serviceDate: vatServiceDate, name: "VAT 10% (dịch vụ)", room: detail.roomNumbers.join(", "), type: "VAT 10%", notes: "", quantity: 1, debit: invVat.vat10, credit: 0 });
    const total = invoiceLinesTotal(lines);
    const paid = detail.paidAmount;
    setDrawerBusy(true);
    const { count } = await supabase.from("invoices").select("id", { count: "exact", head: true }).eq("hotel_id", HOTEL_ID);
    const inv: Invoice = { id: `inv-${Date.now()}`, reservationId: detail.id, number: formatInvoiceNumber((count ?? 0) + 1, invoicePrefix, invoiceStart, invoiceSuffix), kind: "invoice", status: total - paid <= 0 ? "paid" : "open", totalAmount: total, paidAmount: paid, lines, createdAt: new Date().toISOString() };
    const { error } = await supabase.from("invoices").insert({ id: inv.id, reservation_id: inv.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, number: inv.number, kind: inv.kind, status: inv.status, total_amount: inv.totalAmount, paid_amount: inv.paidAmount, lines: inv.lines });
    if (error) { setDrawerBusy(false); showToast("Tạo hoá đơn không thành công: " + error.message, "error"); return; }
    const itemIds = lines.map((l) => l.folioItemId).filter((x): x is string => !!x);
    if (itemIds.length > 0) {
      const { error: upErr } = await supabase.from("folio_items").update({ invoice_id: inv.id }).in("id", itemIds);
      if (upErr) { await supabase.from("invoices").delete().eq("id", inv.id); setDrawerBusy(false); showToast("Khoá dòng hoá đơn không thành công: " + upErr.message, "error"); return; }
      setFolioItems((prev) => prev.map((f) => (itemIds.includes(f.id) ? { ...f, invoiceId: inv.id } : f)));
    }
    await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "invoice_created", entityType: "reservation", entityId: detail.id, summary: `Tạo hoá đơn ${inv.number} · ${fmtM(total)} — ${detail.guestName} · ${detail.id}`, details: { reservationId: detail.id, invoiceId: inv.id, number: inv.number, totalAmount: total } });
    setInvoices((prev) => [inv, ...prev]);
    setDrawerBusy(false);
    setDrawer("");
    setTab("folio");
    showToast(`Đã tạo hoá đơn ${inv.number} — bấm Xem/In trong mục Hoá đơn để in.`, "success");
  }
  async function voidInvoice(inv: Invoice) {
    if (!detail || inv.kind !== "invoice" || inv.status === "voided") return;
    if (!(await askConfirm(`Huỷ hoá đơn ${inv.number} (${fmtM(inv.totalAmount)})? Hệ thống sẽ tạo phiếu điều chỉnh với số tiếp theo, các dòng được mở khoá để xuất lại.`, "Huỷ hoá đơn"))) return;
    const { count } = await supabase.from("invoices").select("id", { count: "exact", head: true }).eq("hotel_id", HOTEL_ID);
    const cn: Invoice = { id: `inv-${Date.now()}`, reservationId: detail.id, number: formatInvoiceNumber((count ?? 0) + 1, invoicePrefix, invoiceStart, invoiceSuffix), kind: "credit_note", status: "paid", totalAmount: -inv.totalAmount, paidAmount: 0, lines: inv.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })), voidedInvoiceId: inv.id, createdAt: new Date().toISOString() };
    const { error } = await supabase.from("invoices").insert({ id: cn.id, reservation_id: cn.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, number: cn.number, kind: cn.kind, status: cn.status, total_amount: cn.totalAmount, paid_amount: 0, lines: cn.lines, voided_invoice_id: cn.voidedInvoiceId });
    if (error) { showToast("Tạo phiếu điều chỉnh không thành công: " + error.message, "error"); return; }
    const { error: upErr } = await supabase.from("invoices").update({ status: "voided" }).eq("id", inv.id);
    if (upErr) { await supabase.from("invoices").delete().eq("id", cn.id); showToast("Huỷ hoá đơn không thành công: " + upErr.message, "error"); return; }
    const { error: unlockErr } = await supabase.from("folio_items").update({ invoice_id: null }).eq("invoice_id", inv.id);
    if (unlockErr) showToast("Đã huỷ hoá đơn nhưng mở khoá dòng chưa xong — tải lại trang rồi kiểm tra lại.", "error");
    else setFolioItems((prev) => prev.map((f) => (f.invoiceId === inv.id ? { ...f, invoiceId: undefined } : f)));
    await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "invoice_voided", entityType: "reservation", entityId: detail.id, summary: `Huỷ hoá đơn ${inv.number} · phiếu điều chỉnh ${cn.number} — ${detail.guestName} · ${detail.id}`, details: { reservationId: detail.id, invoiceId: inv.id, creditNoteId: cn.id } });
    setInvoices((prev) => [cn, ...prev.map((x) => (x.id === inv.id ? { ...x, status: "voided" as const } : x))]);
    showToast(`Đã huỷ hoá đơn ${inv.number} — phiếu điều chỉnh ${cn.number}.`, "success");
  }
  async function toggleInvoicePaid(inv: Invoice) {
    if (!detail || inv.kind !== "invoice" || inv.status === "voided") return;
    const next = inv.status === "paid" ? "open" : "paid";
    const { error } = await supabase.from("invoices").update({ status: next }).eq("id", inv.id);
    if (error) { showToast("Đổi trạng thái không thành công: " + error.message, "error"); return; }
    await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "invoice_updated", entityType: "reservation", entityId: detail.id, summary: `${next === "paid" ? "Đánh dấu đã thanh toán" : "Đánh dấu chưa thanh toán"} hoá đơn ${inv.number} — ${detail.guestName} · ${detail.id}`, details: { reservationId: detail.id, invoiceId: inv.id, status: next } });
    setInvoices((prev) => prev.map((x) => (x.id === inv.id ? { ...x, status: next } : x)));
  }
  function printLatestInvoice() {
    if (!latestInvoice) { showToast("Chưa có hoá đơn nào — bấm Generate New Invoice trước đã.", "error"); return; }
    window.open(`/print/invoice/${latestInvoice.id}`, "_blank");
  }

  function openEdit() {
    if (!detail) return;
    setEName(detail.guestName);
    setEPhone(detail.guestPhone);
    setEEmail(detail.guestEmail ?? "");
    setEDob(detail.guestDob ?? "");
    setEGender(detail.guestGender ?? "");
    setECountry(detail.guestCountry ?? "");
    setEAddress(detail.guestAddress ?? "");
    setETaxId(detail.guestTaxId ?? "");
    setECheckIn(detail.checkIn);
    setECheckOut(detail.checkOut);
    setEType(detail.roomTypeId);
    setEPlan(detail.ratePlanId);
    setEAdults(detail.adults ?? detail.guests);
    setEChildren(detail.children ?? 0);
    setENote(detail.note ?? "");
    setEditError("");
    setEditing(true);
    setTab("stay");
  }

  const editType = catalog.roomTypes.find((t) => t.id === eType);
  const editPlans = catalog.ratePlans.filter((p) => p.channelCode === detail?.channelCode && p.roomTypeId === eType);
  // Don tung nang hang giu goi cu: goi hien tai co the khong thuoc loai
  // phong moi — van giu trong danh sach de khong mat gia cu khi sua.
  if (detail && !editPlans.some((p) => p.id === detail.ratePlanId)) {
    const cur = catalog.ratePlans.find((p) => p.id === detail.ratePlanId);
    if (cur) editPlans.push(cur);
  }
  const editPlan = editPlans.find((p) => p.id === ePlan) ?? editPlans[0];
  const editNights = Math.max(0, Math.round((toTime(eCheckOut) - toTime(eCheckIn)) / DAY_MS));
  const editBreakdown =
    editPlan && editNights > 0
      ? applyNightlyRates(priceBreakdown(editPlan, catalog.ratePlans, eCheckIn, eCheckOut, eAdults, eChildren, priceOverrides, baseRatePeriods), detail?.nightlyRates)
      : null;
  const editTotal = editBreakdown ? editBreakdown.grandTotal : 0;

  async function saveEdit() {
    if (!detail) return;
    if (!eName.trim()) return setEditError("Chưa nhập tên khách.");
    if (eEmail.trim() && !eEmail.includes("@")) return setEditError("Email chưa đúng định dạng — cần có @.");
    const editable = canEdit(detail);
    if (!editable.ok) return setEditError(editable.error ?? "Không sửa được đơn này.");
    const plan = catalog.ratePlans.find((p) => p.id === ePlan);
    const check = validateEdit({
      data: availData,
      checkIn: eCheckIn,
      checkOut: eCheckOut,
      adults: eAdults,
      children: eChildren,
      maxOccupancy: editType?.maxOccupancy ?? 0,
      roomTypeId: eType,
      plan,
      allPlans: catalog.ratePlans,
      overrides: priceOverrides,
      baseRatePeriods,
      restrictions,
      channelCode: detail.channelCode,
      isLongStay: detail.isLongStay,
      today: todayStr,
      booking: detail,
    });
    if (!check.ok) return setEditError(check.error ?? "Không lưu được thay đổi.");
    if (check.warnings.length > 0 && !(await askConfirm(`${check.warnings.join("\n")}\nVẫn lưu thay đổi?`, "Lưu thay đổi"))) return;
    if (!plan) return setEditError("Kênh này chưa có gói giá cho loại phòng đã chọn.");
    const typeChanged = eType !== detail.roomTypeId;
    const assigned = detail.roomNumbers.length > 0;
    if (typeChanged && assigned && !(await askConfirm("Đổi loại phòng sẽ huỷ các phòng đã gán cho đơn này — cần gán lại trên Lịch phòng. Vẫn đổi?", "Đổi loại phòng"))) return;
    if (typeChanged && assigned) {
      const { error } = await supabase.from("reservation_rooms").delete().eq("reservation_id", detail.id);
      if (error) return setEditError("Huỷ phòng đã gán không thành công: " + error.message);
    }
    const ok = await patchReservation(detail.id, {
      guestName: eName.trim(), guestPhone: ePhone, guestEmail: eEmail.trim() || undefined,
      guestDob: eDob || undefined, guestGender: eGender || undefined, guestCountry: eCountry.trim() || undefined, guestAddress: eAddress.trim() || undefined, guestTaxId: eTaxId.trim() || undefined,
      checkIn: eCheckIn, checkOut: eCheckOut,
      adults: eAdults, children: eChildren, guests: eAdults + eChildren,
      roomTypeId: eType, ratePlanId: plan.id,
      totalAmount: editTotal, note: eNote || undefined,
      ...(typeChanged && assigned ? { roomNumbers: [] as string[], lockedRooms: [] as string[] } : {}),
    });
    if (ok) {
      const dShort = (d: string) => d.split("-").reverse().join("/");
      await writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: "booking_updated",
        entityType: "reservation",
        entityId: detail.id,
        summary: `Sửa đơn ${eName.trim()} · ${dShort(eCheckIn)} → ${dShort(eCheckOut)}${typeChanged ? ` · đổi loại phòng ${roomTypeName(detail.roomTypeId)} → ${roomTypeName(eType)}` : ""}`,
        details: { reservationId: detail.id, guestName: eName.trim(), checkIn: eCheckIn, checkOut: eCheckOut, oldCheckIn: detail.checkIn, oldCheckOut: detail.checkOut, oldRoomTypeId: detail.roomTypeId, roomTypeId: eType, oldTotalAmount: detail.totalAmount, totalAmount: editTotal },
      });
      setEditing(false);
      setGuestNotesLoaded(false);
    }
  }

  function openExtend() {
    if (!detail) return;
    setExtCheckOut(addDays(detail.checkOut, 1));
    setExtError("");
    setExtBlockers([]);
    setUpgradingId(null);
    setExtending(true);
    setTab("stay");
  }

  const extNights = detail ? Math.max(0, Math.round((toTime(extCheckOut) - toTime(detail.checkOut)) / DAY_MS)) : 0;
  const extPlan = detail ? catalog.ratePlans.find((p) => p.id === detail.ratePlanId) : undefined;
  const extAdded =
    detail && extPlan && Number.isFinite(extNights) && extNights > 0
      ? priceBreakdown(extPlan, catalog.ratePlans, detail.checkOut, extCheckOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods).grandTotal
      : 0;
  const extTotal = detail ? detail.totalAmount + extAdded : 0;

  async function saveExtend() {
    if (!detail) return;
    if (!extCheckOut) return setExtError("Chưa chọn ngày đi mới.");
    if (!extPlan) return setExtError("Không tìm thấy gói giá của đơn này — không tính được tiền các đêm thêm.");
    const check = validateExtend(availData, detail, extCheckOut, extPlan, catalog.ratePlans, priceOverrides, detail.channelCode, baseRatePeriods, restrictions);
    if (!check.ok) {
      setExtBlockers(check.blockers ?? []);
      return setExtError(check.error ?? "Không gia hạn được.");
    }
    setExtBlockers([]);
    if (check.warnings.length > 0 && !(await askConfirm(`${check.warnings.join("\n")}\nVẫn gia hạn?`, "Gia hạn"))) return;
    // Don kenh: dem them tao thanh don moi (nguon Le tan) — khong noi
    // dai don kenh vi tien dem them khong phai tien kenh thu.
    if (detail.channexBookingId) {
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
          roomNumber: detail.roomNumbers[0] ?? "",
          checkIn: detail.checkOut,
          checkOut: extCheckOut,
          adults: detail.adults ?? detail.guests,
          children: detail.children ?? 0,
        }));
      } catch { /* bo qua */ }
      router.push(`/${HOTEL_ID}/reservations/new`);
      return;
    }
    const ok = await patchReservation(detail.id, { checkOut: extCheckOut, totalAmount: extTotal });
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
      .filter((rm) => !b.roomNumbers.includes(rm.number))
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
    const room = availData.rooms.find((rm) => rm.number === newRoomNumber);
    if (!room) return setExtError("Không tìm thấy phòng này.");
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


  // Ghi chu cu o cot note cua don (neu co) hien nhu 1 ghi chu dau tien.
  const allNotes: Note[] = detail?.note
    ? [{ id: "legacy", author: "Ghi chú đơn", body: detail.note, createdAt: "" }, ...notes]
    : notes;

  const inputCls = "rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary";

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
              {statusOptions(detail.status).length > 0 ? (
                <div ref={statusMenuRef} className="relative">
                  <button onClick={() => setStatusMenuOpen((v) => !v)} className="flex items-center gap-1.5 rounded-full bg-[var(--nui-bg)] px-3 py-1 text-xs font-semibold text-ink">
                    <span className={`inline-block h-2 w-2 rounded-full ${STATUS_STYLES[detail.status].split(" ")[0]}`} />
                    {STATUS_LABELS[detail.status]}
                    <span className="text-muted">▾</span>
                  </button>
                  {statusMenuOpen && (
                    <div className="absolute left-0 top-full z-40 mt-1 w-56 rounded-xl border border-line bg-surface py-1 shadow-lg">
                      {statusOptions(detail.status).map((s) => (
                        <button key={s} onClick={() => { setStatusMenuOpen(false); changeStatus(detail.id, s); }} className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ink hover:bg-[var(--nui-bg)]">
                          <span className={`inline-block h-2.5 w-2.5 rounded-full ${STATUS_STYLES[s].split(" ")[0]}`} />
                          {STATUS_LABELS[s]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <span className="flex items-center gap-1.5 rounded-full bg-[var(--nui-bg)] px-3 py-1 text-xs font-semibold text-ink">
                  <span className={`inline-block h-2 w-2 rounded-full ${STATUS_STYLES[detail.status].split(" ")[0]}`} />
                  {STATUS_LABELS[detail.status]}
                </span>
              )}
              {balance > 0 && (
                <span className="rounded-full bg-danger-soft px-3 py-1 text-xs font-semibold text-danger">Còn nợ {fmtM(balance)}</span>
              )}
              {isGroup && (
                <span className="rounded-full bg-primary-soft px-3 py-1 text-xs font-semibold text-primary">Tổng cả nhóm {fmtM(groupTotal)} · Còn nợ cả nhóm {fmtM(groupBalance)}</span>
              )}
              {detail.isLongStay && (
                <span className="rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">Dài hạn</span>
              )}
              {balance <= 0 && detail.totalAmount > 0 && detail.status !== "cancelled" && detail.status !== "no_show" && (
                <span className="rounded-full bg-success-soft px-3 py-1 text-xs font-semibold text-success">Đã thanh toán đủ</span>
              )}
            </div>
            <p className="mt-1 text-sm text-muted">
              Đơn {detail.id} · {getChannelName(detail.channelCode)} · {fmtDate(detail.checkIn)} → {fmtDate(detail.checkOut)} ({detailNights} đêm) · {roomTypeName(detail.roomTypeId)}
              {detail.roomNumbers.length > 0 ? ` · Phòng ${detail.roomNumbers.join(", ")}` : " · Chưa gán phòng"}
            </p>
            {(detail.tags ?? []).length > 0 && (
              <div className="mt-2"><GuestTagChips tags={detail.tags ?? []} /></div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {detail.status === "pending" && (
              <button onClick={() => changeStatus(detail.id, "confirmed")} className="cb-btn-primary px-4 py-2 text-sm">Duyệt đơn</button>
            )}
            {detail.status === "confirmed" && (
              <button onClick={() => changeStatus(detail.id, "in_house")} className="cb-btn-primary px-4 py-2 text-sm">Nhận phòng</button>
            )}
            {detail.status === "in_house" && (
              <button onClick={() => changeStatus(detail.id, "checked_out")} className="cb-btn-primary px-4 py-2 text-sm">Trả phòng</button>
            )}
            {!["cancelled", "no_show", "checked_out"].includes(detail.status) && (
              <button onClick={openEdit} className="cb-btn-ghost px-4 py-2 text-sm">Sửa đơn</button>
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
            <div className="relative">
              <button onClick={() => setActionsOpen((v) => !v)} className="cb-btn-primary px-4 py-2 text-sm">ACTIONS ▾</button>
              {actionsOpen && (
                <>
                  <button className="fixed inset-0 z-10 cursor-default" onClick={() => setActionsOpen(false)} aria-label="Đóng menu" />
                  <div className="absolute right-0 top-11 z-20 w-64 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lg">
                    <div className="px-4 pb-1 pt-2 text-xs font-bold tracking-wide text-muted">INVOICE</div>
                    <button onClick={() => { setActionsOpen(false); openInvoiceDrawer(); }} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Generate New Invoice</button>
                    <button disabled className="block w-full px-4 py-2.5 text-left text-sm opacity-50">Create pro forma invoice <span className="text-xs text-muted">(để sau)</span></button>
                    <div className="mx-4 my-1 border-t border-line" />
                    <div className="px-4 pb-1 pt-2 text-xs font-bold tracking-wide text-muted">PRINT</div>
                    <button onClick={() => { setActionsOpen(false); window.open(`/print/folio/${detail.id}`, "_blank"); }} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Print Folio</button>
                    <button onClick={() => { setActionsOpen(false); printLatestInvoice(); }} disabled={!latestInvoice} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)] disabled:opacity-50">In hoá đơn mới nhất{latestInvoice ? ` (${latestInvoice.number})` : ""}</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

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
                <th className="py-2 pr-2 text-right">Tổng tiền</th>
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
                  <td className="py-2 pr-2 text-right">{fmtM(m.totalAmount)}</td>
                  <td className="py-2 text-right">{STATUS_LABELS[m.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Yeu cau dac biet — hop rieng tren tab, kieu Cloudbeds (SPECREQ2):
          luon hien, khong co ghi chu thi bao "chua co" de thay duoc hop. */}
      <div className="cb-card mt-4 p-5">
        <h2 className="text-base font-bold text-ink">Yêu cầu đặc biệt</h2>
        {detail.note ? (
          <>
            <p className="mt-2 whitespace-pre-wrap text-sm text-muted">
              {reqExpanded || detail.note.length <= 400 ? detail.note : `${detail.note.slice(0, 400)}…`}
            </p>
            {detail.note.length > 400 && (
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
            <div>
              <div className="mb-4 flex items-start justify-between">
                <div>
                  <div className="text-lg font-bold text-ink">Sửa đơn {detail.id}</div>
                  <div className="text-sm text-muted">{detail.guestName} · {getChannelName(detail.channelCode)}</div>
                </div>
                <button onClick={() => setEditing(false)} className="cb-btn-ghost flex h-8 w-8 items-center justify-center rounded-full text-sm">✕</button>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">Tên khách *</label>
                  <input className={`${inputCls} w-full`} value={eName} onChange={(e) => setEName(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">Số điện thoại</label>
                  <input className={`${inputCls} w-full`} value={ePhone} onChange={(e) => setEPhone(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">Email</label>
                  <input className={`${inputCls} w-full`} value={eEmail} onChange={(e) => setEEmail(e.target.value)} placeholder="vd: khach@email.com" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted">Ngày sinh</label>
                    <DatePicker value={eDob} onChange={setEDob} fullWidth />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted">Giới tính</label>
                    <select className={`${inputCls} w-full`} value={eGender} onChange={(e) => setEGender(e.target.value)}>
                      <option value="">—</option>
                      <option value="Nam">Nam</option>
                      <option value="Nữ">Nữ</option>
                      <option value="Khác">Khác</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">Quốc gia</label>
                  <input className={`${inputCls} w-full`} value={eCountry} onChange={(e) => setECountry(e.target.value)} placeholder="VD: Việt Nam" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">Địa chỉ</label>
                  <input className={`${inputCls} w-full`} value={eAddress} onChange={(e) => setEAddress(e.target.value)} placeholder="VD: 123 Nguyễn Trãi, Quận 1" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">Mã số thuế</label>
                  <input className={`${inputCls} w-full`} value={eTaxId} onChange={(e) => setETaxId(e.target.value)} placeholder="Dành cho khách công ty cần xuất hoá đơn" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted">Ngày đến</label>
                    <DatePicker
                      value={eCheckIn}
                      onChange={(v) => {
                        setECheckIn(v);
                        if (v && eCheckOut && v >= eCheckOut) setECheckOut(addDays(v, 1));
                      }}
                      fullWidth
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted">Ngày đi</label>
                    <DatePicker value={eCheckOut} onChange={setECheckOut} min={eCheckIn ? addDays(eCheckIn, 1) : undefined} rangeStart={eCheckIn || undefined} fullWidth />
                  </div>
                </div>
                {detail.channexBookingId && (
                  <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Đơn này của {getChannelName(detail.channelCode)}: đổi ngày mà giữ nguyên số đêm thì sửa ở đây được (chỉ lưu trong PMS, không đổi trên kênh); đổi số đêm thì phải làm trên {getChannelName(detail.channelCode)} — khách request trên kênh, không được thì lễ tân hỗ trợ request.</p>
                )}
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">Loại phòng</label>
                  <select className={`${inputCls} w-full`} value={eType} onChange={(e) => {
                    const nt = e.target.value;
                    setEType(nt);
                    const first = catalog.ratePlans.find((p) => p.channelCode === detail.channelCode && p.roomTypeId === nt);
                    setEPlan(first?.id ?? "");
                  }}>
                    {catalog.roomTypes.map((t) => (<option key={t.id} value={t.id}>{t.name} (tối đa {t.maxOccupancy} khách)</option>))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">Gói giá (của kênh {getChannelName(detail.channelCode)})</label>
                  <select className={`${inputCls} w-full`} value={ePlan} onChange={(e) => setEPlan(e.target.value)}>
                    {editPlans.map((p) => (<option key={p.id} value={p.id}>{p.name}{p.derivedFromId ? " (kế thừa)" : ""}</option>))}
                    {editPlans.length === 0 && <option value="">— chưa có gói giá —</option>}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted">Người lớn</label>
                    <input type="number" min={1} className={`${inputCls} w-full`} value={eAdults} onChange={(e) => setEAdults(Number(e.target.value))} />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted">Trẻ em</label>
                    <input type="number" min={0} className={`${inputCls} w-full`} value={eChildren} onChange={(e) => setEChildren(Number(e.target.value))} />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">Ghi chú</label>
                  <input className={`${inputCls} w-full`} value={eNote} onChange={(e) => setENote(e.target.value)} placeholder="Yêu cầu đặc biệt..." />
                </div>
                {eType !== detail.roomTypeId && detail.roomNumbers.length > 0 && (
                  <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">Đổi loại phòng sẽ huỷ các phòng đã gán ({detail.roomNumbers.join(", ")}) — cần gán lại trên Lịch phòng.</p>
                )}
                <div className="space-y-1 rounded-xl bg-primary-soft px-4 py-3">
                  <div className="flex justify-between"><span>Tiền phòng + phụ thu — {editNights} đêm</span><span className="font-semibold">{fmtM(editTotal)}</span></div>
                  <div className="flex justify-between text-muted"><span>Tổng hiện tại</span><span>{fmtM(detail.totalAmount)}</span></div>
                </div>
                {editError && <p className="text-sm text-danger">{editError}</p>}
                <div className="flex gap-2">
                  <button onClick={saveEdit} className="cb-btn-primary flex-1 py-2.5 text-sm">Lưu thay đổi</button>
                  <button onClick={() => setEditing(false)} className="cb-btn-ghost px-5 py-2.5 text-sm">Huỷ</button>
                </div>
                <p className="text-xs text-muted">Không sửa được ở đây: nguồn đơn, hình thức thu tiền, trạng thái (dùng nút Nhận/Trả/Huỷ bên trên) và tiền đã thu (sửa trong tab Folio).</p>
              </div>
            </div>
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
                      <th className="px-3 py-2 text-right text-xs font-semibold text-muted">Tổng</th>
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
                      <td className="px-3 py-3 text-right font-semibold">{fmtM(detail.totalAmount)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="mt-4 space-y-2">
                <DetailRow label="Số điện thoại" value={detail.guestPhone || "—"} />
                <DetailRow label="Thu tiền bởi" value={detail.paymentCollector === "channel_collect" ? "Kênh thu hộ" : "Khách sạn tự thu"} />
                <DetailRow label="Nguồn đặt phòng" value={detail.sourceId ? (sourceNames.get(detail.sourceId) ?? detail.sourceId) : detail.channexBookingId ? `Kênh (${getChannelName(detail.channelCode)})` : "—"} />
                <DetailRow label="Ngày đặt" value={fmtDate(detail.createdAt)} />
              </div>
              {["pending", "confirmed", "in_house"].includes(detail.status) && extending && (
                <div className="mt-4 rounded-xl border border-line p-4">
                  <div className="font-semibold text-ink">Gia hạn — ngày đi hiện tại {fmtDate(detail.checkOut)}</div>
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <div>
                      <span className="text-xs text-muted">Ngày đi mới</span>
                      <div className="mt-0.5"><DatePicker value={extCheckOut} onChange={setExtCheckOut} min={addDays(detail.checkOut, 1)} /></div>
                    </div>
                    {detail.channexBookingId ? (
                      <span className="pb-2 text-sm">Thêm {extNights} đêm · sẽ tạo thành đơn mới (nguồn Lễ tân), giá tính theo giá Lễ tân ở bước sau.</span>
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
                    <button onClick={saveExtend} className="cb-btn-primary px-3 py-2 text-sm">{detail.channexBookingId ? "Tạo đơn mới cho đêm thêm" : "Xác nhận gia hạn"}</button>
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
                        <button onClick={() => { setRenameId(fo.id); setRenameName(fo.name); }} className="text-muted hover:text-ink" title="Đổi tên folio">✎</button>
                        <button onClick={() => deleteFolio(fo.id)} className="text-danger" title="Xoá folio">✕</button>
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
                <input value={newFolioName} onChange={(e) => setNewFolioName(e.target.value)} placeholder="Tên folio mới" className="min-w-0 flex-1 rounded-lg border border-line px-2 py-2 text-sm outline-none focus:border-primary" />
                <button onClick={addFolio} className="cb-btn-ghost px-2 py-2 text-xs font-semibold">+ ADD FOLIO</button>
              </div>
              <p className="mt-2 text-xs text-muted">Folio 1 giữ tiền phòng. Tạo thêm folio khi có bên khác trả (công ty, đại lý): chuyển dòng sang folio đó. Hoá đơn xuất theo cả đơn (gồm mọi folio).</p>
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
                      <input type="checkbox" checked={folioRows.filter((r) => r.itemId).length > 0 && folioRows.filter((r) => r.itemId).every((r) => moveSel.includes(r.itemId!))} onChange={(e) => { const ids = folioRows.filter((r) => r.itemId).map((r) => r.itemId!); setMoveSel(e.target.checked ? Array.from(new Set([...moveSel, ...ids])) : moveSel.filter((x) => !ids.includes(x))); }} aria-label="Chọn tất cả" />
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
                        <td className="py-2 pr-2">{r.itemId && r.kind !== "room" ? (<input type="checkbox" checked={moveSel.includes(r.itemId)} onChange={(e) => setMoveSel((prev) => (e.target.checked ? [...prev, r.itemId!] : prev.filter((x) => x !== r.itemId)))} aria-label={`Chọn dòng ${r.name}`} />) : null}</td>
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
                <div className="flex justify-between"><span className="text-muted">Tiền phòng</span><span className="font-semibold text-ink">{fmtM(detail.totalAmount)}</span></div>
                {taxLines && taxLines.vatInclusive > 0 && (<div className="flex justify-between"><span className="pl-3 text-muted">Trong đó VAT 8% (đã gồm trong giá phòng)</span><span className="font-semibold text-ink">{fmtM(taxLines.vatInclusive)}</span></div>)}
                {roomRevTotal > 0 && (<div className="flex justify-between"><span className="text-muted">Doanh thu phòng thêm</span><span className="font-semibold text-ink">{fmtM(roomRevTotal)}</span></div>)}
                {servicesTotal !== 0 && (<div className="flex justify-between"><span className="text-muted">Dịch vụ & điều chỉnh</span><span className="font-semibold text-ink">{fmtM(servicesTotal)}</span></div>)}
                {taxLines && taxLines.vatService > 0 && (<div className="flex justify-between"><span className="text-muted">VAT 10% (dịch vụ)</span><span className="font-semibold text-ink">{fmtM(taxLines.vatService)}</span></div>)}
                {taxLines && taxLines.roomExclusive > 0 && (<div className="flex justify-between"><span className="text-muted">Thuế cộng thêm (tiền phòng)</span><span className="font-semibold text-ink">{fmtM(taxLines.roomExclusive)}</span></div>)}
                <div className="flex justify-between"><span className="text-muted">Tổng tiền (Grand Total)</span><span className="font-semibold text-ink">{fmtM(totalDue)}</span></div>
                <div className="flex justify-between"><span className="text-muted">Đã thanh toán{detail.paymentCollector === "channel_collect" ? " (kênh thu hộ)" : ""}</span><span className="font-semibold text-ink">{fmtM(detail.paidAmount)}</span></div>
                {refundIssued > 0 && (<div className="flex justify-between"><span className="text-muted">Đã hoàn (Refund Issued)</span><span className="font-semibold text-danger">{fmtM(refundIssued)}</span></div>)}
                {transferredAmount > 0 && (<div className="flex justify-between"><span className="text-muted">Đã chuyển sang phải thu</span><span className="font-semibold text-ink">{fmtM(transferredAmount)}</span></div>)}
                <div className="flex justify-between border-t border-line pt-1.5"><span className="font-semibold text-ink">Còn nợ (Balance Due)</span><span className={`font-bold ${balance > 0 ? "text-danger" : "text-success"}`}>{balance > 0 ? fmtM(balance) : "Đã thanh toán đủ"}</span></div>
                {pendingTotal > 0 && (<p className="text-xs text-muted">Trong đó {fmtM(pendingTotal)} là tiền phòng các đêm chưa tới (chờ ghi) — vẫn tính vào tổng phải thu và còn nợ, như Cloudbeds.</p>)}
                {detail.totalAmount === 0 && detailNights > 0 && !["cancelled", "no_show"].includes(detail.status) && (<p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">⚠ Tổng đơn đang là {formatMoney(0, currency)} — có thể do chưa nhập giá cho các đêm này ở Lịch giá. Kiểm tra giá theo kênh rồi sửa đơn.</p>)}
                {["pending", "confirmed", "in_house"].includes(detail.status) && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                    <button onClick={() => void recalcTax()} disabled={taxBusy} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">{taxBusy ? "Đang tính lại..." : "Tính lại thuế"}</button>
                    <span className="text-xs text-muted">Chụp lại thuế theo bảng gán hiện tại — chỉ đổi VAT các đêm chưa chốt, đêm đã chốt giữ nguyên.</span>
                  </div>
                )}
              </div>
              {detail.paymentCollector === "channel_collect" && (<p className="mt-2 text-xs text-muted">Đơn này do kênh thu hộ tiền của khách — khách sạn nhận tiền từ kênh sau, không thu thêm tại quầy. Kênh trả bằng thẻ ảo (khách sạn tự trừ trên extranet của kênh) hoặc chuyển khoản; khi tiền đã về thì ghi nhận ở nút ADD/REFUND PAYMENT.</p>)}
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
                      <span className="text-xs text-muted">{inv.kind === "credit_note" ? "Phiếu điều chỉnh" : "Hoá đơn"} · {inv.createdAt ? fmtDate(localDateOf(inv.createdAt)) : ""}</span>
                      <span className={`rounded-full bg-[var(--nui-bg)] px-2 py-0.5 text-xs font-semibold ${inv.status === "paid" ? "text-success" : inv.status === "voided" ? "text-danger" : "text-warning"}`}>{inv.status === "paid" ? "Đã thanh toán" : inv.status === "voided" ? "Đã huỷ" : "Chưa thanh toán"}</span>
                      <span className="ml-auto font-semibold text-ink">{fmtM(inv.totalAmount)}</span>
                      <button onClick={() => window.open(`/print/invoice/${inv.id}`, "_blank")} className="text-sm text-muted underline hover:text-ink">Xem/In</button>
                      {inv.kind === "invoice" && inv.status !== "voided" && (
                        <button onClick={() => void toggleInvoicePaid(inv)} className="text-sm text-muted underline hover:text-ink">{inv.status === "paid" ? "Đánh dấu chưa thanh toán" : "Đánh dấu đã thanh toán"}</button>
                      )}
                      {inv.kind === "invoice" && inv.status !== "voided" && (
                        <button onClick={() => void voidInvoice(inv)} className="text-sm text-danger underline hover:text-danger">Huỷ</button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-2 text-xs text-muted">Hoá đơn xuất theo cả đơn (gồm mọi folio). Dòng đã xuất sẽ khoá lại — huỷ hoá đơn thì mở khoá để xuất lại.</p>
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
                <div className="text-lg font-bold text-ink">{drawer === "pay" ? "Add Payment" : drawer === "refund" ? "Refund Payment" : drawer === "adjust" ? "Adjust Charge" : drawer === "invoice" ? "Tạo hoá đơn" : "Add Room Revenue"}</div>
                <div className="mt-0.5 text-sm text-muted">{detail.guestName} · {detail.id}{drawer === "pay" ? ` · Folio balance due: ${fmtM(balance)}` : ""}</div>
              </div>
              <button onClick={() => setDrawer("")} className="text-xl text-muted hover:text-ink" aria-label="Đóng">✕</button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
              {drawer === "invoice" ? (
                <>
                  <p className="text-muted">Chọn các dòng chưa xuất hoá đơn — hoá đơn xuất theo cả đơn (gồm mọi folio). Dòng đã xuất sẽ khoá lại, không huỷ được.</p>
                  {unpricedNights > 0 && (<p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Có {unpricedNights} đêm chưa có giá nên không xuất được — nhập giá cho đêm đó trước đã.</p>)}
                  {invoiceableRows.length === 0 ? (
                    <p className="rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Không còn dòng nào chưa xuất hoá đơn.</p>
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
                  {invVat.vat10 > 0 && (<p className="text-xs text-muted">Trong đó VAT 10% (dịch vụ): {fmtM(invVat.vat10)} — đã cộng vào tổng trên.</p>)}
                  {invVat.vat8 > 0 && (<p className="text-xs text-muted">VAT 8% (đã gồm trong giá phòng): {fmtM(invVat.vat8)} — chỉ tách dòng, không cộng thêm.</p>)}
                  <p className="text-xs text-muted">Đã thanh toán {fmtM(detail.paidAmount)} — còn nợ sau hoá đơn {fmtM(Math.max(0, invSelTotal - detail.paidAmount))}. Số hoá đơn tự tăng theo tiền tố {invoicePrefix} (số bắt đầu {invoiceStart}){invoiceSuffix ? ` + hậu tố ${invoiceSuffix}` : ""}.</p>
                  {hiddenPendingCount > 0 && (<p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Đang ẩn {hiddenPendingCount} dòng chờ ghi (đêm chưa tới / dịch vụ chưa chốt) — bật “Allow invoicing pending transactions” ở Finance → Invoices and documents để chọn được các dòng này.</p>)}
                </>
              ) : (
                <>
              <div className="flex justify-between"><span className="text-muted">Paid by</span><span className="font-medium text-ink">{detail.guestName}</span></div>
              <div className="flex justify-between"><span className="text-muted">Room #</span><span className="font-medium text-ink">{detail.roomNumbers.length > 0 ? detail.roomNumbers.join(", ") : "Chưa gán phòng"}</span></div>
              {drawer !== "pay" && (
                <label className="block">
                  <span className="font-medium text-ink">Folio *</span>
                  <select value={folioId} onChange={(e) => setFolioId(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                    {folioList.map((f) => (<option key={f.id} value={f.id}>{f.name}</option>))}
                  </select>
                </label>
              )}
              <label className="block">
                <span className="font-medium text-ink">Amount *</span>
                <input type="text" inputMode="numeric" value={dAmount ? fmt(dAmount) : ""} onChange={(e) => setDAmount(Number(e.target.value.replace(/\D/g, "")) || 0)} placeholder="0" className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary" />
                {drawer === "pay" && <span className="mt-1 block text-xs text-muted">Mặc định bằng số còn nợ. Thu quá số nợ thì bị chặn.</span>}
                {drawer === "refund" && <span className="mt-1 block text-xs text-muted">Đã thu {fmtM(detail.paidAmount)} — không hoàn quá số đã thu.</span>}
                {drawer === "adjust" && <span className="mt-1 block text-xs text-muted">Số tiền TRỪ đi — ghi dòng âm ở cột Debit.</span>}
                {drawer === "adjust" && dChargeType === "service" && <span className="mt-1 block text-xs text-muted">Trừ dịch vụ thì nhập số đã gồm VAT (vd trừ món 50.000₫ thì nhập 55.000₫ gồm VAT 10%) để tổng cuối đúng.</span>}
                {drawer === "revenue" && <span className="mt-1 block text-xs text-muted">Số tiền CỘNG thêm vào tiền phòng.</span>}
              </label>
              {drawer === "pay" && balance <= 0 && (<p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Đơn này không còn nợ — không cần ghi thêm.</p>)}
              {(drawer === "pay" || drawer === "refund") && (
                <label className="block">
                  <span className="font-medium text-ink">Payment method *</span>
                  <select value={dMethod} onChange={(e) => setDMethod(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                    {visiblePayMethods.map((m) => (<option key={m.code} value={m.code}>{m.name}</option>))}
                  </select>
                  {isChannelPay && <span className="mt-1 block text-xs text-muted">Đơn kênh thu hộ: chỉ Thẻ / Chuyển khoản, ghi nhãn "Kênh trả tiền".</span>}
                </label>
              )}
              {drawer === "refund" && (
                <div>
                  <span className="font-medium text-ink">Refund Type</span>
                  <label className="mt-1 flex items-center gap-2"><input type="radio" checked readOnly /> Ghi nhận hoàn tiền đã trả ngoài (Record Only)</label>
                  <label className="mt-1 flex items-center gap-2 opacity-50"><input type="radio" disabled /> Hoàn qua cổng thanh toán (cần cổng — làm ở GĐ5)</label>
                </div>
              )}
              {drawer === "adjust" && (
                <label className="block">
                  <span className="font-medium text-ink">Charge Type *</span>
                  <select value={dChargeType} onChange={(e) => setDChargeType(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                    <option value="room">Tiền phòng (Room Rate)</option>
                    <option value="service">Dịch vụ</option>
                    <option value="manual">Doanh thu phòng thủ công</option>
                    <option value="cancel">Phí huỷ</option>
                    <option value="noshow">Phí không đến</option>
                  </select>
                </label>
              )}
              {drawer === "revenue" && (
                <label className="block">
                  <span className="font-medium text-ink">Type</span>
                  <select value={dRevType} onChange={(e) => setDRevType(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                    <option value="manual">Manual Room Revenue (thủ công)</option>
                    <option value="cancel">Cancellation Fee (phí huỷ)</option>
                    <option value="noshow">No Show Fee (phí không đến)</option>
                  </select>
                </label>
              )}
              <label className="block">
                <span className="font-medium text-ink">Ngày ghi</span>
                <DatePicker value={dDate} onChange={setDDate} min={businessDate ?? undefined} />
                <span className="mt-1 block text-xs text-muted">Mặc định ngày làm việc hiện tại{businessDate ? ` (${fmtDate(businessDate)})` : ""}. Ngày đã chốt kiểm đêm không chọn được; ngày tương lai (hẹn thu) để làm sau.</span>
              </label>
              <label className="block">
                <span className="font-medium text-ink">{drawer === "pay" || drawer === "refund" ? "Payment notes" : "Ghi chú"}</span>
                <input value={dNote} onChange={(e) => setDNote(e.target.value)} placeholder={drawer === "refund" ? "Ví dụ: khách huỷ, hoàn lại tiền đặt cọc" : ""} className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary" />
              </label>
              </>)}
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-5 py-4">
              <button onClick={() => setDrawer("")} className="cb-btn-ghost px-4 py-2 text-sm">Cancel</button>
              <button onClick={saveDrawer} disabled={drawerBusy || (drawer === "pay" && balance <= 0) || (drawer === "invoice" && invSel.length === 0)} className="cb-btn-primary px-4 py-2 text-sm">{drawerBusy ? "Đang lưu..." : drawer === "refund" ? "Next" : drawer === "invoice" ? "Tạo hoá đơn" : "Save"}</button>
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
                  disabled={rowMenu.row.kind === "refund" || rowMenu.row.kind === "room" || role !== "admin" || isDateClosed(rowMenu.row.serviceDate)}
                  className="block w-full px-4 py-2.5 text-left text-sm text-danger hover:bg-[var(--nui-bg)] disabled:opacity-50"
                  title={rowMenu.row.kind === "refund" ? "Dòng hoàn tiền không huỷ được" : rowMenu.row.kind === "room" ? "Tiền phòng đã ghi không huỷ trực tiếp — dùng Điều chỉnh giảm" : isDateClosed(rowMenu.row.serviceDate) ? "Giao dịch ngày đã chốt kiểm đêm không huỷ được" : role !== "admin" ? "Chỉ admin mới huỷ được giao dịch" : undefined}
                >Huỷ giao dịch</button>
                <div className="px-4 pb-1 pt-2 text-xs font-bold tracking-wide text-muted">CHUYỂN SANG FOLIO</div>
                {rowMenu.row.kind === "room" ? (
                  <div className="px-4 py-2 text-sm text-muted">Tiền phòng luôn ở Folio 1.</div>
                ) : folioList.length <= 1 ? (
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
                <div className="mt-2"><DatePicker value={editDateVal} onChange={setEditDateVal} /></div>
                <div className="mt-3 flex justify-end gap-2">
                  <button onClick={() => { setRowMenuDate(false); setRowMenu(null); }} className="cb-btn-ghost px-3 py-1.5 text-xs">Huỷ</button>
                  <button onClick={() => { const r = rowMenu.row; const v = editDateVal; setRowMenuDate(false); setRowMenu(null); if (r.itemId) void saveServiceDate(r.itemId, v); }} className="cb-btn-primary px-3 py-1.5 text-xs">Lưu</button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ---------- tab Khach ---------- */}
      {tab === "guest" && (
        <>
          <div className="cb-card mt-4 p-5 text-sm">
            <div className="text-base font-bold text-ink">Thông tin khách</div>
            <div className="mt-3 space-y-2">
              <DetailRow label="Họ tên" value={detail.guestName} />
              <DetailRow label="Số điện thoại" value={detail.guestPhone || "—"} />
              <DetailRow label="Email" value={detail.guestEmail || "—"} />
              <DetailRow label="Ngày sinh" value={detail.guestDob ? fmtDate(detail.guestDob) : "—"} />
              <DetailRow label="Giới tính" value={detail.guestGender || "—"} />
              <DetailRow label="Quốc gia" value={detail.guestCountry || "—"} />
              <DetailRow label="Địa chỉ" value={detail.guestAddress || "—"} />
              <DetailRow label="Mã số thuế" value={detail.guestTaxId || "—"} />
              <DetailRow label="Số khách" value={`${detail.adults ?? detail.guests} người lớn${(detail.children ?? 0) > 0 ? `, ${detail.children} trẻ em` : ""}`} />
              <DetailRow label="Nguồn đơn" value={getChannelName(detail.channelCode)} />
            </div>
            <button onClick={openEdit} className="cb-btn-primary mt-4 px-4 py-2 text-sm">Sửa thông tin khách</button>
          </div>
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
        </>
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

      {alertMsg && <AlertDialog message={alertMsg} onClose={() => setAlertMsg(null)} />}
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
