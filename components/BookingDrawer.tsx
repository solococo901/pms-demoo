"use client";
// AUDIT1265-20261224 — popup don giong nhau moi noi: them hanh dong (duyet/sua/gia han/Quick Edit/gan-go-khoa phong/Show Split/chuyen AR/doi trang thai) + extraContent/folioExtraContent, giu nguyen layout/du lieu AUDIT1264.
// AUDIT1264-20261224 — ngan keo dung chung lib/reservation-data: tong/folio/nguon/ghi chu khop chi tiet don.
// AUDIT1263-20261224 — ngan keo phai: hep = Overview, mo rong = Folio/Notes/Guest/Accommodations/Activity.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { formatMoneyExact } from "@/lib/money";
import {
  guestKey,
  type AdditionalGuest,
  type FolioItem,
  type PaymentMethod,
  type Reservation,
  type ReservationStatus,
} from "@/lib/mock-data";
import { isCancelledOrNoShow, specialRequestText } from "@/lib/booking-rules";
import { lateCheckoutLabel } from "@/lib/late-checkout";
import { earlyCheckoutLabel, isChannelEarlyCheckout } from "@/lib/early-checkout-services";
import { STATUS_STYLES } from "./ReservationBar";
import { GuestTagChips } from "./GuestTagChips";
import {
  IconBed, IconCalendar, IconChevronDown, IconChevronLeft, IconChevronRight, IconExternalLink,
  IconLock, IconLockOpen, IconMail, IconPhone, IconReceipt, IconRefreshCw, IconUser, IconX,
} from "./icons";
import {
  activeGuestNotes, activeSegmentsOf, additionalGuestFromRow, additionalGuestName,
  aggregateReservationTotals, archivedGuestNotes, balanceState, canShowAddPayment,
  channelDisplayName, extensionOfReservation, folioRowsForFolio,
  folioSummariesFor, groupMembersOf, guestCountLabel, guestNoteFromRow, guestTotalOf,
  localTodayISO, paymentMethodLabel, reservationMarkers, reservationNoteFromRow,
  reservationNotesWithSpecial, reservationStatusLabel, reservationTotals,
  roomNumbersLabel, sourceLabelForReservation,
  type ActivityLogLike, type ArEntryLike, type FolioLikeFull, type GuestNoteLike,
  type PricingContext, type ReservationNoteLike,
} from "@/lib/reservation-data"; // AUDIT1264-20261224

export type BookingDrawerPermissions = {
  canViewReservation?: boolean; // reservations.view — khong co thi khong mo ngan keo
  canViewMoney?: boolean;
  canViewGuest?: boolean;
  canCheckIn?: boolean;
  canCheckOut?: boolean;
  canAddPayment?: boolean;
  canAddNote?: boolean;
  canAddGuestNote?: boolean;
  canViewActivity?: boolean;
  canOpenDetail?: boolean;
  canEdit?: boolean; // reservations.edit — Edit Reservation / Gia han / Quick Edit / duyet don
  canCancel?: boolean; // reservations.cancel — huy / khong den (trong menu trang thai)
  canAssignRoom?: boolean; // reservations.assign_room — gan / go / khoa phong
  canMoveRoom?: boolean; // doi phong khi don da co phong (khong truyen thi dung canAssignRoom)
  canTransferAr?: boolean; // receivables.record — chuyen no kenh/khach sang so phai thu
};

export type BookingDrawerProps = {
  reservation: Reservation;
  allReservations?: Reservation[];
  folioItems: FolioItem[];
  folios?: FolioLikeFull[];
  arEntries?: ArEntryLike[];
  sourceNames?: Map<string, string> | Record<string, string>;
  paymentMethods?: PaymentMethod[];
  pricing?: PricingContext;
  extensionLinks?: Record<string, string>;
  businessDate?: string | null;
  roomTypeName?: string;
  currency: string;
  hotelId: string;
  accountId: string;
  permissions?: BookingDrawerPermissions;
  onClose: () => void;
  onCheckIn?: (reservation: Reservation) => void | Promise<void>;
  onCheckOut?: (reservation: Reservation) => void | Promise<void>;
  onAddPayment?: (reservation: Reservation) => void | Promise<void>;
  onOpenDetail?: (reservation: Reservation) => void;
  onRefresh?: () => void | Promise<void>;
  // AUDIT1265: hanh dong giong trang chi tiet/danh sach — nut chi hien khi co callback.
  onApprove?: (reservation: Reservation) => void | Promise<void>; // Duyet don (pending)
  onEdit?: (reservation: Reservation) => void | Promise<void>; // Edit Reservation (form o extraContent)
  onExtend?: (reservation: Reservation) => void | Promise<void>; // Gia han (form o extraContent)
  onQuickEdit?: (reservation: Reservation) => void | Promise<void>;
  onAssignRoom?: (reservation: Reservation) => void | Promise<void>; // Gan / doi phong
  onUnassignRoom?: (reservation: Reservation) => void | Promise<void>; // Go phong
  onToggleLock?: (roomNumber: string) => void | Promise<void>; // Khoa / mo khoa tung phong
  onShowSplit?: (reservation: Reservation) => void | Promise<void>;
  onTransferChannelAr?: (reservation: Reservation) => void | Promise<void>;
  onTransferGuestAr?: (reservation: Reservation) => void | Promise<void>;
  showTransferChannelAr?: boolean; // hien nut chuyen no kenh (can ca onTransferChannelAr)
  showTransferGuestAr?: boolean; // hien nut chuyen no khach (can ca onTransferGuestAr)
  transferBusy?: boolean; // dang chuyen AR o trang cha — khoa 2 nut chuyen
  onStatusChange?: (reservation: Reservation, status: ReservationStatus) => void | Promise<void>;
  canStatusChange?: (status: ReservationStatus) => boolean; // khong truyen thi suy tu permissions
  onSelectReservation?: (reservation: Reservation) => void; // bam don lien quan (nhom/tach ky/gia han)
  extraContent?: ReactNode;
  initialTab?: DrawerTab; // AUDIT1265: mo dung tab Notes/Folio tu icon danh sach // form sua/gia han... — cuoi Overview, sau cac muc
  folioExtraContent?: ReactNode; // thu/hoan/dieu chinh... — cuoi tab Folio
};

type DrawerTab = "overview" | "folio" | "notes" | "guest" | "accommodations" | "activity";

// AUDIT1265: trang thai duoc doi toi — giong trang chi tiet/danh sach don.
const VALID_TRANSITIONS: Record<ReservationStatus, ReservationStatus[]> = {
  pending: ["confirmed", "cancelled", "no_show"],
  confirmed: ["in_house", "cancelled", "no_show"],
  in_house: ["checked_out"],
  checked_out: [],
  cancelled: [],
  no_show: [],
};
const ACTIVE_STATUSES: ReservationStatus[] = ["pending", "confirmed", "in_house"];

const fmtDate = (iso?: string) => {
  if (!iso) return "—";
  const d = new Date(iso.slice(0, 10) + "T12:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
};
const fmtDateTime = (ts?: string) => {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const nightsBetween = (a: string, b: string) =>
  Math.max(0, Math.round((new Date(b + "T12:00:00").getTime() - new Date(a + "T12:00:00").getTime()) / 86400000));

export default function BookingDrawer(props: BookingDrawerProps) {
  const r = props.reservation;
  const perm = props.permissions ?? {};
  const canMoney = !!perm.canViewMoney;
  const canGuest = !!perm.canViewGuest;
  const money = useCallback((n: number) => formatMoneyExact(n, props.currency), [props.currency]);
  const fmtM = useCallback((n: number) => (canMoney ? money(n) : "—"), [canMoney, money]);
  const currentIdRef = useRef(r.id);
  currentIdRef.current = r.id;

  const [expanded, setExpanded] = useState(!!props.initialTab && props.initialTab !== "overview");
  const [tab, setTab] = useState<DrawerTab>(props.initialTab ?? "overview");
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  const [notes, setNotes] = useState<ReservationNoteLike[]>([]);
  const [notesError, setNotesError] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSending, setNoteSending] = useState(false);
  const [guestNotes, setGuestNotes] = useState<GuestNoteLike[]>([]);
  const [guestNotesError, setGuestNotesError] = useState("");
  const [guestDraft, setGuestDraft] = useState("");
  const [guestSending, setGuestSending] = useState(false);
  const [showArchivedNotes, setShowArchivedNotes] = useState(false);
  const [additionalGuests, setAdditionalGuests] = useState<AdditionalGuest[]>([]);
  const [additionalGuestsError, setAdditionalGuestsError] = useState("");
  const [activity, setActivity] = useState<ActivityLogLike[]>([]);
  const [activityError, setActivityError] = useState("");
  const [loadingSide, setLoadingSide] = useState(true);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false); // AUDIT1265
  const statusMenuRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    setExpanded(!!props.initialTab && props.initialTab !== "overview");
    setTab(props.initialTab ?? "overview");
    setNoteDraft("");
    setGuestDraft("");
    setShowArchivedNotes(false);
    setStatusMenuOpen(false);
    setActionError("");
    closeRef.current?.focus();
  }, [r.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (statusMenuOpen) setStatusMenuOpen(false);
      else props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props, statusMenuOpen]);

  // AUDIT1265: bam ngoai menu trang thai thi dong menu (khong dong ngan keo).
  useEffect(() => {
    if (!statusMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (statusMenuRef.current && !statusMenuRef.current.contains(e.target as Node)) setStatusMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [statusMenuOpen]);

  const loadSeq = useRef(0);
  const loadSide = useCallback(async () => {
    const seq = ++loadSeq.current;
    const stale = () => seq !== loadSeq.current;
    setLoadingSide(true);
    const jobs: Promise<void>[] = [];
    jobs.push((async () => {
      const { data, error } = await fetchAllPages((from, to) => supabase
        .from("reservation_notes")
        .select("id, author, body, created_at")
        .eq("reservation_id", r.id)
        .order("created_at", { ascending: true }).order("id", { ascending: true })
        .range(from, to));
      if (stale()) return;
      if (error) { setNotesError((error as { message?: string }).message ?? "Không tải được ghi chú."); return; }
      setNotesError("");
      setNotes((data as Record<string, unknown>[]).map(reservationNoteFromRow));
    })());
    if (canGuest) {
      jobs.push((async () => {
        const key = guestKey(r.guestName, r.guestPhone ?? "");
        const { data: profs, error: profErr } = await supabase
          .from("guest_profiles").select("id")
          .eq("hotel_id", props.hotelId).eq("key", key).limit(1);
        if (stale()) return;
        if (profErr) { setGuestNotesError(profErr.message); return; }
        if (!profs?.[0]) { setGuestNotes([]); setGuestNotesError(""); return; }
        // AUDIT1264: lay ca ghi chu da luu tru nhu chi tiet (an sau nut hien/ an).
        const { data, error } = await fetchAllPages((from, to) => supabase
          .from("guest_notes")
          .select("id, note, archived, created_at")
          .eq("hotel_id", props.hotelId)
          .eq("guest_profile_id", profs[0].id)
          .order("created_at", { ascending: false }).order("id", { ascending: true })
          .range(from, to));
        if (stale()) return;
        if (error) { setGuestNotesError((error as { message?: string }).message ?? "Không tải được ghi chú khách."); return; }
        setGuestNotesError("");
        setGuestNotes((data as Record<string, unknown>[]).map(guestNoteFromRow));
      })());
      jobs.push((async () => {
        const { data, error } = await fetchAllPages((from, to) => supabase
          .from("reservation_guests").select("*")
          .eq("reservation_id", r.id)
          .order("created_at", { ascending: true }).order("id", { ascending: true })
          .range(from, to));
        if (stale()) return;
        if (error) { setAdditionalGuestsError((error as { message?: string }).message ?? "Không tải được khách đi cùng."); setAdditionalGuests([]); return; }
        setAdditionalGuestsError("");
        setAdditionalGuests((data as Record<string, unknown>[]).map(additionalGuestFromRow));
      })());
    } else {
      setGuestNotes([]);
      setAdditionalGuests([]);
    }
    if (perm.canViewActivity) {
      jobs.push((async () => {
        const { data, error } = await supabase
          .from("audit_logs")
          .select("id, actor_name, action, summary, created_at, details")
          .eq("hotel_id", props.hotelId)
          .eq("entity_type", "reservation")
          .eq("entity_id", r.id)
          .order("created_at", { ascending: false })
          .limit(100);
        if (stale()) return;
        if (error) { setActivityError(error.message); return; }
        setActivityError("");
        setActivity((data ?? []).map((l) => ({
          id: String(l.id), actorName: l.actor_name ?? "—", action: l.action,
          summary: l.summary, createdAt: l.created_at,
          details: (l.details ?? {}) as Record<string, unknown>,
        })));
      })());
    } else {
      setActivity([]);
    }
    await Promise.all(jobs);
    if (!stale()) setLoadingSide(false);
  }, [r.id, r.guestName, r.guestPhone, props.hotelId, canGuest, perm.canViewActivity]);

  useEffect(() => { void loadSide(); }, [loadSide]);

  const allReservations = props.allReservations?.length ? props.allReservations : [r];
  const items = useMemo(
    () => props.folioItems.filter((f) => f.reservationId === r.id),
    [props.folioItems, r.id],
  );
  const pricing = useMemo(
    () => ({ ...props.pricing, currency: props.currency }),
    [props.pricing, props.currency],
  );
  const totals = useMemo(
    () => reservationTotals(r, items, { currency: props.currency, pricing }),
    [r, items, props.currency, pricing],
  );
  const folioCtx = useMemo(() => ({
    reservation: r, items, folios: props.folios, arEntries: props.arEntries,
    currency: props.currency, pricing, totals,
  }), [r, items, props.folios, props.arEntries, props.currency, pricing, totals]);
  const folioSummaries = useMemo(() => folioSummariesFor(folioCtx), [folioCtx]);
  const markers = reservationMarkers(r, allReservations);
  const groupMembers = markers.isGroup ? groupMembersOf(r, allReservations) : [];
  const splitSegments = markers.isSplit ? activeSegmentsOf(r, allReservations) : [];
  const groupAgg = groupMembers.length > 1
    ? aggregateReservationTotals(groupMembers, props.folioItems, { currency: props.currency, pricing }) : null;
  const splitAgg = splitSegments.length > 1
    ? aggregateReservationTotals(splitSegments, props.folioItems, { currency: props.currency, pricing }) : null;
  const extensionRelated = allReservations.filter((x) =>
    x.id !== r.id && !isCancelledOrNoShow(x)
    && (extensionOfReservation(x, props.extensionLinks) === r.id
      || extensionOfReservation(r, props.extensionLinks) === x.id));
  const extensionAgg = extensionRelated.length > 0
    ? aggregateReservationTotals([r, ...extensionRelated], props.folioItems, { currency: props.currency, pricing }) : null;

  const nights = nightsBetween(r.checkIn, r.checkOut);
  const guestLabel = canGuest ? r.guestName : "Khách";
  const special = canGuest ? specialRequestText(r.note) : "";
  const allNotes = reservationNotesWithSpecial(canGuest ? r : { note: undefined }, notes);
  const activeGuestNoteList = activeGuestNotes(guestNotes);
  const archivedGuestNoteList = archivedGuestNotes(guestNotes);
  const sourceLabel = sourceLabelForReservation(r, props.sourceNames);
  const balance = totals.balance;
  const breakdown = totals.breakdown;

  const tabs: { key: DrawerTab; label: string }[] = [
    { key: "overview", label: "Overview" },
    ...(canMoney ? [{ key: "folio" as DrawerTab, label: "Folio" }] : []),
    { key: "notes", label: `Notes (${allNotes.length})` },
    ...(canGuest ? [{ key: "guest" as DrawerTab, label: additionalGuests.length ? `Guest (+${additionalGuests.length})` : "Guest" }] : []),
    { key: "accommodations", label: "Accommodations" },
    ...(perm.canViewActivity ? [{ key: "activity" as DrawerTab, label: "Activity" }] : []),
  ];
  const activeTab: DrawerTab = tabs.some((t) => t.key === tab) ? tab : "overview";
  const openTab = (t: DrawerTab) => { setExpanded(true); setTab(t); };

  // AUDIT1265: runCustom = thao tac ghi du lieu (xong thi tai lai); runDirect =
  // mo form/popup o trang cha (Edit/Gia han/Quick Edit/Gan phong/Show Split) —
  // khong tai lai de form vua mo khong bi reset.
  async function runCustom(kind: string, fn?: () => void | Promise<void>, refresh = true) {
    if (!fn || busy) return;
    const idAtStart = r.id;
    setBusy(kind);
    setActionError("");
    try {
      await fn();
      if (refresh) {
        await props.onRefresh?.();
        if (currentIdRef.current === idAtStart) await loadSide();
      }
    } catch (e) {
      if (currentIdRef.current === idAtStart) {
        setActionError(e instanceof Error ? e.message : "Thao tác không thành công.");
      }
    } finally {
      setBusy("");
    }
  }
  const runAction = (kind: string, fn?: (res: Reservation) => void | Promise<void>) =>
    runCustom(kind, fn ? () => fn(r) : undefined);
  const runDirect = (kind: string, fn?: (res: Reservation) => void | Promise<void>) =>
    runCustom(kind, fn ? () => fn(r) : undefined, false);

  async function sendNote() {
    const body = noteDraft.trim();
    if (!body || noteSending || !perm.canAddNote) return;
    const idAtStart = r.id;
    setNoteSending(true);
    setNotesError("");
    const { data: userData } = await supabase.auth.getUser();
    const author = userData.user?.email ?? "Lễ tân";
    const { data, error } = await supabase
      .from("reservation_notes")
      .insert({ hotel_id: props.hotelId, account_id: props.accountId, reservation_id: r.id, author, body })
      .select("id, author, body, created_at")
      .single();
    setNoteSending(false);
    if (currentIdRef.current !== idAtStart) return;
    if (error) { setNotesError(error.message); return; }
    if (data) setNotes((prev) => [...prev, reservationNoteFromRow(data as Record<string, unknown>)]);
    setNoteDraft("");
    if (perm.canViewActivity) void loadSide();
  }

  async function ensureGuestProfile(): Promise<string | null> {
    const key = guestKey(r.guestName, r.guestPhone ?? "");
    const { data: profs } = await supabase
      .from("guest_profiles").select("id")
      .eq("hotel_id", props.hotelId).eq("key", key).limit(1);
    if (profs?.[0]) return profs[0].id as string;
    const { data, error } = await supabase
      .from("guest_profiles")
      .insert({
        id: `gp-${Date.now()}`, hotel_id: props.hotelId, account_id: props.accountId, key,
        name: r.guestName, phone_digits: (r.guestPhone ?? "").replace(/\D/g, ""), tags: r.tags ?? [],
      })
      .select("id").single();
    if (!error && data) return data.id as string;
    const { data: retry } = await supabase
      .from("guest_profiles").select("id")
      .eq("hotel_id", props.hotelId).eq("key", key).limit(1);
    return (retry?.[0]?.id as string) ?? null;
  }

  async function sendGuestNote() {
    const body = guestDraft.trim();
    if (!body || guestSending || !perm.canAddGuestNote) return;
    const idAtStart = r.id;
    setGuestSending(true);
    setGuestNotesError("");
    const pid = await ensureGuestProfile();
    if (!pid) { setGuestSending(false); setGuestNotesError("Không tạo được hồ sơ khách."); return; }
    const noteId = `gn-${Date.now()}`;
    const { error } = await supabase.from("guest_notes").insert(
      { id: noteId, hotel_id: props.hotelId, account_id: props.accountId, guest_profile_id: pid, note: body, archived: false },
    );
    setGuestSending(false);
    if (currentIdRef.current !== idAtStart) return;
    if (error) { setGuestNotesError(error.message); return; }
    setGuestNotes((prev) => [{ id: noteId, body, archived: false, createdAt: new Date().toISOString() }, ...prev]);
    setGuestDraft("");
  }

  const permTitle = (ok: boolean | undefined, label: string) =>
    ok ? undefined : `Vai của bạn không có quyền ${label} ở tòa này`;
  const showCheckIn = r.status === "confirmed" && !!props.onCheckIn;
  const showCheckOut = r.status === "in_house" && !!props.onCheckOut;
  const showAddPayment = canMoney && !!perm.canAddPayment && !!props.onAddPayment
    && canShowAddPayment({ reservation: r, breakdown, folioBalances: folioSummaries.map((s) => s.balance) });
  const address = [r.guestStreet, r.guestApt, r.guestCity, r.guestState, r.guestCountry].filter(Boolean).join(", ")
    || r.guestAddress || "";
  const balanceText = balanceState(balance, r) === "due" ? money(balance)
    : balanceState(balance, r) === "excess" ? `Thừa ${money(-balance)}`
      : balanceState(balance, r) === "terminal_settled" ? "Không còn nợ" : "Đã thanh toán đủ";

  // AUDIT1265: nut hanh dong dung chung footer + Accommodations (giong chi tiet don).
  const isActive = ACTIVE_STATUSES.includes(r.status);
  const statusOptions = props.onStatusChange ? VALID_TRANSITIONS[r.status] ?? [] : [];
  const statusPermOk = (s: ReservationStatus): boolean => {
    if (props.canStatusChange) return props.canStatusChange(s);
    if (s === "cancelled" || s === "no_show") return !!perm.canCancel;
    if (s === "in_house") return !!perm.canCheckIn;
    if (s === "checked_out") return !!perm.canCheckOut;
    return !!perm.canEdit; // confirmed (duyet)
  };
  const assignPerm = r.roomNumbers.length > 0 ? (perm.canMoveRoom ?? perm.canAssignRoom) : perm.canAssignRoom;
  const unassignPerm = perm.canAssignRoom ?? perm.canMoveRoom;
  const ghostBtn = "cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50";
  const approveBtn = r.status === "pending" && props.onApprove ? (
    <button onClick={() => void runAction("approve", props.onApprove)} disabled={!perm.canEdit || !!busy}
      title={permTitle(perm.canEdit, "sửa / duyệt đơn")} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">
      {busy === "approve" ? "Đang duyệt…" : "Duyệt đơn"}
    </button>
  ) : null;
  const editBtn = !["cancelled", "no_show", "checked_out"].includes(r.status) && props.onEdit ? (
    <button onClick={() => void runDirect("edit", props.onEdit)} disabled={!perm.canEdit || !!busy}
      title={permTitle(perm.canEdit, "sửa đơn")} className={ghostBtn}>Edit Reservation</button>
  ) : null;
  const quickEditBtn = isActive && props.onQuickEdit ? (
    <button onClick={() => void runDirect("quickedit", props.onQuickEdit)} disabled={!perm.canEdit || !!busy}
      title={permTitle(perm.canEdit, "sửa đơn / Quick Edit")} className={ghostBtn}>Quick Edit</button>
  ) : null;
  const extendBtn = isActive && props.onExtend ? (
    <button onClick={() => void runDirect("extend", props.onExtend)} disabled={!perm.canEdit || !!busy}
      title={permTitle(perm.canEdit, "sửa / gia hạn đơn")} className={ghostBtn}>Gia hạn</button>
  ) : null;
  const assignBtn = isActive && props.onAssignRoom ? (
    <button onClick={() => void runDirect("assign", props.onAssignRoom)} disabled={!assignPerm || !!busy}
      title={permTitle(assignPerm, r.roomNumbers.length > 0 ? "đổi phòng" : "gán phòng")} className={ghostBtn}>
      {r.roomNumbers.length > 0 ? "Đổi phòng" : "Gán phòng"}
    </button>
  ) : null;
  const unassignBtn = isActive && r.roomNumbers.length > 0 && props.onUnassignRoom ? (
    <button onClick={() => void runAction("unassign", props.onUnassignRoom)} disabled={!unassignPerm || !!busy}
      title={permTitle(unassignPerm, "gỡ phòng")} className={ghostBtn}>
      {busy === "unassign" ? "Đang gỡ…" : `Gỡ phòng ${r.roomNumbers.join(", ")}`}
    </button>
  ) : null;
  const showSplitBtn = markers.isSplit && props.onShowSplit ? (
    <button onClick={() => void runDirect("showsplit", props.onShowSplit)} disabled={!!busy} className={ghostBtn}>
      Show Split
    </button>
  ) : null;
  const lockBtns = isActive && props.onToggleLock ? r.roomNumbers.map((n) => {
    const locked = (r.lockedRooms ?? []).includes(n);
    return (
      <button key={`lock-${n}`}
        onClick={() => void runCustom(`lock-${n}`, () => props.onToggleLock?.(n))}
        disabled={!perm.canAssignRoom || !!busy}
        title={!perm.canAssignRoom ? "Vai của bạn không có quyền gán / khoá phòng ở tòa này" : locked ? "Bấm để mở khoá phòng" : "Bấm để khoá phòng, tránh kéo nhầm trên Lịch phòng"}
        className={`flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-semibold transition hover:brightness-95 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${locked ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink hover:bg-surface-muted"}`}>
        {locked ? <IconLock className="h-4 w-4" /> : <IconLockOpen className="h-4 w-4" />}
        {locked ? `Mở khoá ${n}` : `Khoá ${n}`}
      </button>
    );
  }) : [];
  const transferChannelBtn = props.showTransferChannelAr && props.onTransferChannelAr ? (
    <button onClick={() => void runAction("transfer-channel", props.onTransferChannelAr)}
      disabled={!perm.canTransferAr || !!busy || !!props.transferBusy}
      title={permTitle(perm.canTransferAr, "chuyển nợ kênh sang sổ phải thu")} className={ghostBtn}>
      {props.transferBusy || busy === "transfer-channel" ? "Đang chuyển…" : "Chuyển nợ kênh sang phải thu"}
    </button>
  ) : null;
  const transferGuestBtn = props.showTransferGuestAr && props.onTransferGuestAr ? (
    <button onClick={() => void runAction("transfer-guest", props.onTransferGuestAr)}
      disabled={!perm.canTransferAr || !!busy || !!props.transferBusy}
      title={permTitle(perm.canTransferAr, "chuyển nợ khách sang sổ phải thu")} className={ghostBtn}>
      {props.transferBusy || busy === "transfer-guest" ? "Đang chuyển…" : "Chuyển nợ khách sang phải thu"}
    </button>
  ) : null;

  if (perm.canViewReservation === false) return null;

  const moneySummary = (
    <dl className="mt-3 space-y-2 text-sm">
      <Row label="Tổng phải trả" value={fmtM(totals.totalDue)} />
      <Row label="Đã thu" value={fmtM(r.paidAmount)} />
      {totals.transferred > 0 && <Row label="Đã chuyển sổ phải thu" value={fmtM(totals.transferred)} />}
      {totals.writtenOff > 0 && <Row label="Trong đó đã xoá nợ" value={fmtM(totals.writtenOff)} />}
      <div className="flex items-baseline justify-between gap-3 border-t border-line pt-2">
        <dt className="font-semibold text-ink">Còn nợ</dt>
        <dd className={`text-base font-bold ${balance > 0.005 ? "text-danger" : "text-ink"}`}>{balanceText}</dd>
      </div>
      {r.paymentCollector === "channel_collect" && !isCancelledOrNoShow(r) && balance > 0.005 && (
        <>
          <Row label="Kênh còn nợ" value={fmtM(breakdown.channelRoomDue)} />
          <Row label="Khách còn nợ tại quầy" value={fmtM(breakdown.deskDue)} />
        </>
      )}
      {breakdown.excess > 0.005 && (
        <Row label="Tiền thừa chờ xử lý" value={`${fmtM(breakdown.excess)}${breakdown.channelExcess > 0.005 ? ` · kênh ${fmtM(breakdown.channelExcess)}` : ""}${breakdown.counterExcess > 0.005 ? ` · quầy ${fmtM(breakdown.counterExcess)}` : ""}`} />
      )}
      {groupAgg && <Row label={`Tổng cả nhóm (${groupMembers.length} đơn)`} value={`${fmtM(groupAgg.totalDue)} · còn nợ ${fmtM(groupAgg.balance)}`} />}
      {splitAgg && <Row label={`Cả kỳ tách (${splitSegments.length} đoạn)`} value={splitAgg.balance > 0.005 ? `Còn nợ ${fmtM(splitAgg.balance)}` : splitAgg.balance < -0.005 ? `Thừa ${fmtM(-splitAgg.balance)}` : "Đã đủ tiền"} />}
      {extensionAgg && <Row label="Gộp đơn gia hạn liên kết" value={extensionAgg.balance > 0.005 ? `Còn nợ ${fmtM(extensionAgg.balance)}` : extensionAgg.balance < -0.005 ? `Thừa ${fmtM(-extensionAgg.balance)}` : "Đã đủ tiền"} />}
    </dl>
  );

  const overview = (
    <div className="space-y-4">
      <section className="rounded-xl border border-line p-4">
        <h3 className="flex items-center gap-2 text-sm font-bold text-ink"><IconCalendar className="h-4 w-4" /> Lưu trú</h3>
        <dl className="mt-3 space-y-2 text-sm">
          <Row label="Nhận / Trả phòng" value={`${fmtDate(r.checkIn)} – ${fmtDate(r.checkOut)} (${nights} đêm)`} />
          <Row label="Loại phòng" value={props.roomTypeName || r.roomTypeId} />
          <Row label="Phòng" value={`${roomNumbersLabel(r)}${(r.lockedRooms ?? []).length ? ` · Đã khoá ${(r.lockedRooms ?? []).join(", ")}` : ""}`} />
          <Row label="Khách" value={`${guestTotalOf(r)} (${guestCountLabel(r)})${additionalGuests.length ? ` · ${additionalGuests.length} khách đi cùng đã ghi` : ""}`} />
          <Row label="Kênh / Nguồn" value={sourceLabel} />
          <Row label="Ai thu tiền" value={r.paymentCollector === "channel_collect" ? "Kênh thu hộ" : "Khách sạn thu"} />
          <Row label="Ngày đặt" value={fmtDate(r.createdAt)} />
          {r.channexBookingId && <Row label={`${channelDisplayName(r.channelCode)} ID`} value={r.channexBookingId} />}
          {markers.isLongStay && <Row label="Loại đơn" value="Dài hạn" />}
          {markers.isGroup && <Row label="Đơn nhóm" value={`Đơn ${markers.groupIndex}/${markers.groupCount} trong nhóm`} />}
          {markers.isSplit && <Row label="Tách kỳ" value={`Đoạn ${markers.splitIndex}/${markers.splitCount}`} />}
        </dl>
        {earlyCheckoutLabel(r) && (
          <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs font-semibold text-warning">
            {earlyCheckoutLabel(r)}{isChannelEarlyCheckout(r) ? " — phòng đã mở bán lại" : ""}
          </p>
        )}
        {canMoney && lateCheckoutLabel(r, props.currency) && (
          <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs font-semibold text-warning">{lateCheckoutLabel(r, props.currency)}</p>
        )}
        {special && (
          <div className="mt-3 rounded-lg bg-surface-muted px-3 py-2">
            <div className="text-xs font-semibold text-muted">Yêu cầu đặc biệt</div>
            <div className="mt-0.5 whitespace-pre-wrap text-sm text-ink">{special}</div>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-line p-4">
        <h3 className="flex items-center gap-2 text-sm font-bold text-ink"><IconReceipt className="h-4 w-4" /> Tiền</h3>
        {canMoney ? moneySummary : (
          <p className="mt-2 text-sm text-muted">Vai của bạn không có quyền xem Folio / số tiền ở tòa này.</p>
        )}
        {canMoney && !expanded && (
          <button onClick={() => openTab("folio")} className="mt-3 text-sm font-semibold text-primary underline transition hover:brightness-90 active:scale-95">
            Xem Folio →
          </button>
        )}
      </section>

      {canGuest && (r.guestPhone || r.guestEmail) && (
        <section className="rounded-xl border border-line p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink"><IconUser className="h-4 w-4" /> Liên hệ khách</h3>
          <div className="mt-3 space-y-2 text-sm">
            {r.guestPhone && (
              <a href={`tel:${r.guestPhone}`} className="flex items-center gap-2 font-medium text-ink transition hover:text-primary">
                <IconPhone className="h-4 w-4 shrink-0 text-muted" /> {r.guestPhone}
              </a>
            )}
            {r.guestEmail && (
              <a href={`mailto:${r.guestEmail}`} className="flex items-center gap-2 break-all font-medium text-ink transition hover:text-primary">
                <IconMail className="h-4 w-4 shrink-0 text-muted" /> {r.guestEmail}
              </a>
            )}
          </div>
        </section>
      )}
      {props.extraContent}
    </div>
  );

  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label={`Chi tiết đơn ${r.id}`}>
      <button className="absolute inset-0 cursor-default" onClick={props.onClose} aria-label="Đóng chi tiết đơn" />
      <div className={`absolute inset-y-0 right-0 flex w-full flex-col bg-surface shadow-2xl transition-[max-width] duration-200 ${expanded ? "max-w-3xl" : "max-w-[400px]"}`}>
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-xl font-bold text-ink">{markers.isGroup ? "+ " : ""}{guestLabel}</h2>
              {statusOptions.length > 0 ? (
                <span ref={statusMenuRef} className="relative">
                  <button
                    onClick={() => setStatusMenuOpen((v) => !v)}
                    disabled={!!busy}
                    aria-haspopup="menu" aria-expanded={statusMenuOpen}
                    title="Đổi trạng thái đơn"
                    className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold transition hover:brightness-95 active:scale-95 disabled:opacity-50 ${STATUS_STYLES[r.status]}`}
                  >
                    {reservationStatusLabel(r.status)}
                    <IconChevronDown className="h-3.5 w-3.5" />
                  </button>
                  {statusMenuOpen && (
                    <span role="menu" className="absolute left-0 top-full z-40 mt-1 block min-w-44 rounded-xl border border-line bg-surface py-1 shadow-lg">
                      {statusOptions.map((s) => (
                        <button
                          key={s} role="menuitem"
                          onClick={() => { setStatusMenuOpen(false); void runCustom(`status-${s}`, () => props.onStatusChange?.(r, s)); }}
                          disabled={!statusPermOk(s) || !!busy}
                          title={statusPermOk(s) ? undefined : "Vai của bạn không có quyền làm thao tác này ở tòa này"}
                          className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ink transition hover:bg-surface-muted active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_STYLES[s].split(" ")[0]}`} />
                          {s === "cancelled" ? "Huỷ đơn" : s === "no_show" ? "Khách không đến" : reservationStatusLabel(s)}
                        </button>
                      ))}
                    </span>
                  )}
                </span>
              ) : (
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[r.status]}`}>
                  {reservationStatusLabel(r.status)}
                </span>
              )}
              {markers.isSplit && <span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">Tách kỳ {markers.splitIndex}/{markers.splitCount}</span>}
              {markers.isLongStay && <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-semibold text-muted">Dài hạn</span>}
            </div>
            <div className="mt-1 text-sm text-muted">
              {r.id} · {sourceLabel} · {fmtDate(r.checkIn)} – {fmtDate(r.checkOut)}
            </div>
            {canGuest && (r.tags ?? []).length > 0 && (
              <div className="mt-2"><GuestTagChips tags={r.tags ?? []} /></div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {props.onRefresh && (
              <button
                onClick={() => { if (!busy) { const idAtStart = r.id; setBusy("refresh"); void (async () => { try { await props.onRefresh?.(); if (currentIdRef.current === idAtStart) await loadSide(); } catch (e) { setActionError(e instanceof Error ? e.message : "Tải lại không thành công."); } finally { setBusy(""); } })(); } }}
                disabled={!!busy}
                className="rounded-full p-2 text-muted transition hover:bg-surface-muted hover:text-ink active:scale-95 disabled:opacity-40"
                aria-label="Tải lại" title="Tải lại"
              >
                <IconRefreshCw className={`h-5 w-5 ${busy === "refresh" ? "animate-spin" : ""}`} />
              </button>
            )}
            <button
              onClick={() => setExpanded((v) => !v)}
              className="rounded-full p-2 text-muted transition hover:bg-surface-muted hover:text-ink active:scale-95"
              aria-label={expanded ? "Thu hẹp" : "Mở rộng"} title={expanded ? "Thu hẹp" : "Mở rộng xem Folio / Notes / Guest…"}
            >
              {expanded ? <IconChevronRight className="h-5 w-5" /> : <IconChevronLeft className="h-5 w-5" />}
            </button>
            <button
              ref={closeRef}
              onClick={props.onClose}
              className="rounded-full p-2 text-muted transition hover:bg-surface-muted hover:text-ink active:scale-95"
              aria-label="Đóng"
            >
              <IconX className="h-5 w-5" />
            </button>
          </div>
        </div>

        {expanded && (
          <div className="flex gap-1 overflow-x-auto border-b border-line px-3" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={activeTab === t.key}
                onClick={() => setTab(t.key)}
                className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition hover:text-primary active:scale-95 ${activeTab === t.key ? "border-primary text-primary" : "border-transparent text-muted"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {(!expanded || activeTab === "overview") && overview}

          {expanded && activeTab === "folio" && canMoney && (
            <div className="space-y-4">
              <section className="rounded-xl border border-line p-4">
                <h3 className="text-sm font-bold text-ink">Cả đơn</h3>
                {moneySummary}
                {totals.terminal.isTerminal && (
                  <p className="mt-2 text-xs text-muted">Đơn huỷ/không đến: tiền phòng chờ ghi đã gỡ; chỉ phí ghi tay và dòng đã ghi sổ còn tính{totals.terminal.isChannel ? " — đơn kênh còn nợ về 0" : ""}.</p>
                )}
              </section>
              {folioSummaries.map((summary) => {
                const rows = folioRowsForFolio(folioCtx, summary.folio.id, {
                  today: localTodayISO(), businessDate: props.businessDate ?? null,
                });
                return (
                  <section key={summary.folio.id} className="rounded-xl border border-line p-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="text-sm font-bold text-ink">{summary.folio.name}</h3>
                      <span className={`text-sm font-bold ${summary.balance > 0.005 ? "text-danger" : "text-ink"}`}>
                        {summary.balance > 0.005 ? `Còn nợ ${money(summary.balance)}` : summary.balance < -0.005 ? `Thừa ${money(-summary.balance)}` : "Đã thanh toán đủ"}
                      </span>
                    </div>
                    <dl className="mt-3 space-y-1.5 text-sm">
                      <Row label="Tiền phòng (chưa thuế)" value={fmtM(summary.roomTotal + summary.roomAdjust + summary.roomRevenue - summary.tax.vatInclusive)} />
                      {summary.roomAdjust !== 0 && <Row label="Trong đó điều chỉnh tiền phòng" value={fmtM(summary.roomAdjust)} />}
                      {summary.roomRevenue > 0 && <Row label="Trong đó doanh thu phòng thêm" value={fmtM(summary.roomRevenue)} />}
                      {summary.tax.vatInclusive !== 0 && <Row label="VAT tiền phòng" value={fmtM(summary.tax.vatInclusive)} />}
                      {summary.serviceNet !== 0 && <Row label="Dịch vụ & điều chỉnh (chưa thuế)" value={fmtM(summary.serviceNet)} />}
                      {summary.serviceVat !== 0 && <Row label="VAT dịch vụ" value={fmtM(summary.serviceVat)} />}
                      {summary.roomExclusive !== 0 && <Row label="Thuế cộng thêm (tiền phòng)" value={fmtM(summary.roomExclusive)} />}
                      <Row label="Tổng Folio này" value={fmtM(summary.totalDue)} />
                      <Row label="Đã thanh toán Folio này" value={fmtM(summary.paid)} />
                      {r.paymentCollector === "channel_collect" && (
                        <>
                          <Row label="Trong đó kênh đã trả" value={fmtM(summary.channelPaid)} />
                          <Row label="Trong đó khách trả tại quầy" value={fmtM(summary.counterPaid)} />
                        </>
                      )}
                      {summary.refundIssued > 0 && <Row label="Đã hoàn" value={fmtM(summary.refundIssued)} />}
                      {summary.transferred > 0 && <Row label="Đã chuyển sang phải thu" value={fmtM(summary.transferred)} />}
                      {summary.writtenOff > 0 && <Row label="Trong đó đã xoá nợ" value={fmtM(summary.writtenOff)} />}
                    </dl>
                    {rows.length === 0 ? (
                      <p className="mt-3 rounded-lg bg-surface-muted px-3 py-2 text-sm text-muted">Chưa có dòng nào trong Folio này.</p>
                    ) : (
                      <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
                        {rows.map((row) => (
                          <li key={row.key} className={`flex items-start justify-between gap-3 px-3 py-2.5 text-sm transition hover:bg-surface-muted ${row.voided ? "bg-danger-soft/40" : row.kind === "transfer" ? "bg-warning-soft/40" : row.status === "pending" ? "opacity-75" : ""}`}>
                            <div className="min-w-0">
                              <div className={`font-medium ${row.voided ? "text-danger line-through" : "text-ink"}`}>{row.name}</div>
                              <div className="mt-0.5 text-xs text-muted">
                                {fmtDate(row.serviceDate)} · {row.type}
                                {row.method ? ` · ${paymentMethodLabel(props.paymentMethods, row.method)}` : ""}
                                {row.qty !== 1 ? ` · SL ${row.qty}` : ""}
                                {row.status === "pending" ? " · Chờ ghi" : " · Đã ghi"}
                                {row.voided ? " · Đã huỷ" : ""}
                                {row.paymentSource === "channel" ? " · Kênh trả" : row.paymentSource === "counter" ? " · Khách trả tại quầy" : ""}
                                {row.method === "direct_bill" ? " · Công nợ, không tính đã thu" : ""}
                                {(row.kind === "service" || row.kind === "adjustment") && row.taxAmount ? ` · đã gồm VAT ${money(row.taxAmount)}` : ""}
                              </div>
                              {row.notes && <div className="mt-0.5 text-xs text-muted">{row.notes}</div>}
                            </div>
                            <div className={`shrink-0 font-semibold ${row.voided ? "text-danger line-through" : row.kind === "refund" ? "text-danger" : row.signedAmount < 0 ? "text-success" : "text-ink"}`}>
                              {row.unpriced ? "Chưa có giá" : row.signedAmount === 0 ? "—" : row.signedAmount < 0 ? `−${money(-row.signedAmount)}` : money(row.signedAmount)}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
              {props.folioExtraContent}
              {!props.folioExtraContent && (
                <p className="text-xs text-muted">Thu/hoàn/điều chỉnh/chuyển Folio làm ở trang chi tiết đơn; Add Payment ở nút dưới ghi tiền offline như danh sách đơn.</p>
              )}
            </div>
          )}

          {expanded && activeTab === "notes" && (
            <div className="space-y-5">
              <section>
                <h3 className="text-sm font-bold text-ink">Ghi chú đơn ({allNotes.length})</h3>
                <div className="mt-3 space-y-3">
                  {loadingSide && allNotes.length === 0 && <p className="text-sm text-muted">Đang tải ghi chú…</p>}
                  {!loadingSide && allNotes.length === 0 && <p className="rounded-xl bg-surface-muted px-4 py-3 text-sm text-muted">Chưa có ghi chú nào cho đơn này.</p>}
                  {allNotes.map((n) => (
                    <div key={n.id} className="rounded-xl bg-surface-muted px-4 py-3">
                      <div className="text-xs font-semibold text-ink">
                        {n.author}
                        {n.createdAt && <span className="ml-2 font-normal text-muted">{fmtDateTime(n.createdAt)}</span>}
                      </div>
                      <div className="mt-1 whitespace-pre-wrap text-sm text-ink">{n.body}</div>
                    </div>
                  ))}
                  {notesError && <p className="text-sm text-danger">{notesError}</p>}
                </div>
                {perm.canAddNote ? (
                  <div className="mt-3 flex gap-2">
                    <input
                      className="cb-input-pill flex-1 px-3 py-2 text-sm"
                      placeholder="Ghi chú cho đơn này… (Enter để gửi)"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void sendNote(); }}
                    />
                    <button onClick={() => void sendNote()} disabled={noteSending || !noteDraft.trim()} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-40">
                      {noteSending ? "Đang gửi…" : "Gửi"}
                    </button>
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-muted">Vai của bạn không có quyền thêm ghi chú đơn ở tòa này.</p>
                )}
              </section>

              {canGuest && (
                <section>
                  <h3 className="text-sm font-bold text-ink">Ghi chú khách ({activeGuestNoteList.length})</h3>
                  <p className="mt-1 text-xs text-muted">Theo hồ sơ khách — hiện ở mọi đơn của khách này.</p>
                  <div className="mt-3 space-y-3">
                    {!loadingSide && activeGuestNoteList.length === 0 && <p className="rounded-xl bg-surface-muted px-4 py-3 text-sm text-muted">Chưa có ghi chú nào cho khách {r.guestName}.</p>}
                    {activeGuestNoteList.map((n) => (
                      <div key={n.id} className="rounded-xl bg-surface-muted px-4 py-3">
                        {n.createdAt && <div className="text-xs text-muted">{fmtDateTime(n.createdAt)}</div>}
                        <div className="mt-1 whitespace-pre-wrap text-sm text-ink">{n.body}</div>
                      </div>
                    ))}
                    {archivedGuestNoteList.length > 0 && (
                      <>
                        <button onClick={() => setShowArchivedNotes((v) => !v)} className="text-sm text-muted underline transition hover:text-ink active:scale-95">
                          {showArchivedNotes ? "Ẩn" : "Hiện"} ghi chú đã lưu trữ ({archivedGuestNoteList.length})
                        </button>
                        {showArchivedNotes && archivedGuestNoteList.map((n) => (
                          <div key={n.id} className="rounded-xl bg-surface-muted px-4 py-3 opacity-70">
                            <div className="text-xs text-muted">{fmtDateTime(n.createdAt)} · Đã lưu trữ</div>
                            <div className="mt-1 whitespace-pre-wrap text-sm text-ink">{n.body}</div>
                          </div>
                        ))}
                      </>
                    )}
                    {guestNotesError && <p className="text-sm text-danger">{guestNotesError}</p>}
                  </div>
                  {perm.canAddGuestNote ? (
                    <div className="mt-3 flex gap-2">
                      <input
                        className="cb-input-pill flex-1 px-3 py-2 text-sm"
                        placeholder="Ghi chú về khách này… (Enter để gửi)"
                        value={guestDraft}
                        onChange={(e) => setGuestDraft(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") void sendGuestNote(); }}
                      />
                      <button onClick={() => void sendGuestNote()} disabled={guestSending || !guestDraft.trim()} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-40">
                        {guestSending ? "Đang gửi…" : "Gửi"}
                      </button>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-muted">Vai của bạn không có quyền thêm ghi chú khách ở tòa này.</p>
                  )}
                </section>
              )}
            </div>
          )}

          {expanded && activeTab === "guest" && canGuest && (
            <div className="space-y-4">
              <section className="rounded-xl border border-line p-4">
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink"><IconUser className="h-4 w-4" /> Khách đặt phòng</h3>
                <dl className="mt-3 space-y-2 text-sm">
                  <Row label="Họ tên" value={r.guestName} />
                  {(r.guestFirstName || r.guestLastName) && <Row label="Họ / Tên" value={[r.guestLastName, r.guestFirstName].filter(Boolean).join(" / ")} />}
                  {r.guestPhone && <Row label="Điện thoại" value={r.guestPhone} />}
                  {r.guestMobile && <Row label="Di động" value={r.guestMobile} />}
                  {r.guestEmail && <Row label="Email" value={r.guestEmail} />}
                  {r.guestDob && <Row label="Ngày sinh" value={fmtDate(r.guestDob)} />}
                  {r.guestGender && <Row label="Giới tính" value={r.guestGender} />}
                  {r.guestNationality && <Row label="Quốc tịch" value={r.guestNationality} />}
                  {r.guestCountry && <Row label="Quốc gia" value={r.guestCountry} />}
                  {address && <Row label="Địa chỉ" value={address} />}
                  {r.guestTaxId && <Row label="Mã số thuế" value={r.guestTaxId} />}
                </dl>
                {(r.tags ?? []).length > 0 && <div className="mt-3"><GuestTagChips tags={r.tags ?? []} /></div>}
              </section>
              <section className="rounded-xl border border-line p-4">
                <h3 className="text-sm font-bold text-ink">Khách đi cùng ({additionalGuests.length})</h3>
                {additionalGuestsError && <p className="mt-2 text-sm text-danger">{additionalGuestsError}</p>}
                {!loadingSide && additionalGuests.length === 0 && !additionalGuestsError && (
                  <p className="mt-2 text-sm text-muted">Chưa ghi khách đi cùng cho đơn này.</p>
                )}
                <div className="mt-3 space-y-3">
                  {additionalGuests.map((g) => {
                    const activeNotes = g.notes.filter((n) => !n.archived);
                    const archivedNotes = g.notes.filter((n) => n.archived);
                    const guestAddress = [g.street, g.apt, g.city, g.state, g.country].filter(Boolean).join(", ");
                    return (
                      <div key={g.id} className="rounded-xl bg-surface-muted px-4 py-3">
                        <div className="text-sm font-semibold text-ink">{additionalGuestName(g)}{g.roomNumber ? ` · Phòng ${g.roomNumber}` : ""}</div>
                        <dl className="mt-2 space-y-1.5 text-sm">
                          {g.phone && <Row label="Điện thoại" value={g.phone} />}
                          {g.mobile && <Row label="Di động" value={g.mobile} />}
                          {g.email && <Row label="Email" value={g.email} />}
                          {g.dob && <Row label="Ngày sinh" value={fmtDate(g.dob)} />}
                          {g.gender && <Row label="Giới tính" value={g.gender} />}
                          {g.nationality && <Row label="Quốc tịch" value={g.nationality} />}
                          {guestAddress && <Row label="Địa chỉ" value={guestAddress} />}
                          {g.taxId && <Row label="Mã số thuế" value={g.taxId} />}
                        </dl>
                        {activeNotes.length > 0 && (
                          <div className="mt-2 space-y-1.5">
                            <div className="text-xs font-semibold text-muted">Ghi chú khách đi cùng ({activeNotes.length})</div>
                            {activeNotes.map((n) => <div key={n.id} className="whitespace-pre-wrap text-sm text-ink">{n.body}</div>)}
                          </div>
                        )}
                        {archivedNotes.length > 0 && showArchivedNotes && (
                          <div className="mt-2 space-y-1.5 opacity-70">
                            <div className="text-xs font-semibold text-muted">Đã lưu trữ ({archivedNotes.length})</div>
                            {archivedNotes.map((n) => <div key={n.id} className="whitespace-pre-wrap text-sm text-ink">{n.body}</div>)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p className="mt-3 text-xs text-muted">Sửa thông tin khách và khách đi cùng ở trang chi tiết đơn.</p>
              </section>
            </div>
          )}

          {expanded && activeTab === "accommodations" && (
            <div className="space-y-4">
              <section className="rounded-xl border border-line p-4">
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink"><IconBed className="h-4 w-4" /> Phòng ở</h3>
                <dl className="mt-3 space-y-2 text-sm">
                  <Row label="Loại phòng" value={props.roomTypeName || r.roomTypeId} />
                  <Row label="Nhận / Trả phòng" value={`${fmtDate(r.checkIn)} – ${fmtDate(r.checkOut)} (${nights} đêm)`} />
                  <Row label="Số khách" value={`${guestTotalOf(r)} (${guestCountLabel(r)})`} />
                  {markers.isLongStay && <Row label="Loại đơn" value="Dài hạn" />}
                  {markers.isGroup && <Row label="Đơn nhóm" value={`Đơn ${markers.groupIndex}/${markers.groupCount}`} />}
                  {markers.isSplit && <Row label="Tách kỳ" value={`Đoạn ${markers.splitIndex}/${markers.splitCount}`} />}
                </dl>
                <div className="mt-4 space-y-2">
                  {r.roomNumbers.length === 0 ? (
                    <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm font-medium text-warning">
                      Chưa gán phòng vật lý — {props.onAssignRoom ? "bấm Gán phòng bên dưới" : "gán phòng ở Lịch phòng / trang chi tiết"} trước khi nhận phòng.
                    </p>
                  ) : r.roomNumbers.map((n) => {
                    const locked = (r.lockedRooms ?? []).includes(n);
                    return (
                      <div key={n} className="flex items-center gap-3 rounded-xl bg-surface-muted px-4 py-3 text-sm transition hover:brightness-95">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface font-bold text-ink">{n}</span>
                        <span className="min-w-0">
                          <span className="block font-semibold text-ink">Phòng {n} · {props.roomTypeName || r.roomTypeId}</span>
                          <span className="block text-xs text-muted">{fmtDate(r.checkIn)} – {fmtDate(r.checkOut)}</span>
                        </span>
                        {isActive && props.onToggleLock ? (
                          <button
                            onClick={() => void runCustom(`lock-${n}`, () => props.onToggleLock?.(n))}
                            disabled={!perm.canAssignRoom || !!busy}
                            title={!perm.canAssignRoom ? "Vai của bạn không có quyền gán / khoá phòng ở tòa này" : locked ? "Bấm để mở khoá phòng" : "Bấm để khoá phòng, tránh kéo nhầm trên Lịch phòng"}
                            className={`ml-auto flex shrink-0 items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition hover:brightness-95 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${locked ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink hover:bg-surface-muted"}`}
                          >
                            {locked ? <IconLock className="h-4 w-4" /> : <IconLockOpen className="h-4 w-4" />}
                            {locked ? `Mở khoá ${n}` : `Khoá ${n}`}
                          </button>
                        ) : locked ? (
                          <span className="ml-auto flex shrink-0 items-center gap-1 text-xs font-semibold text-primary">
                            <IconLock className="h-4 w-4" /> Đã khoá
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                {(assignBtn || unassignBtn || quickEditBtn || showSplitBtn) && (
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {assignBtn}{unassignBtn}{quickEditBtn}{showSplitBtn}
                  </div>
                )}
                {!props.onAssignRoom && !props.onQuickEdit && (
                  <p className="mt-3 text-xs text-muted">Gán / đổi phòng, Quick Edit và tách kỳ làm ở Lịch phòng / trang chi tiết đơn.</p>
                )}
              </section>
              {(groupMembers.length > 1 || splitSegments.length > 1 || extensionRelated.length > 0) && (
                <section className="rounded-xl border border-line p-4">
                  <h3 className="text-sm font-bold text-ink">Đơn liên quan</h3>
                  <div className="mt-3 space-y-2">
                    {[...groupMembers, ...splitSegments.filter((s) => !groupMembers.some((g) => g.id === s.id)), ...extensionRelated.filter((x) => !groupMembers.some((g) => g.id === x.id) && !splitSegments.some((s) => s.id === x.id))].map((m) => {
                      const mBalance = canMoney ? reservationTotals(m, props.folioItems, { currency: props.currency, pricing }).balance : null;
                      const inner = (
                        <>
                          <span className="min-w-0">
                            <span className="block font-semibold text-ink">{m.id} · {roomNumbersLabel(m)}</span>
                            <span className="block text-xs text-muted">{fmtDate(m.checkIn)} – {fmtDate(m.checkOut)} · {reservationStatusLabel(m.status)}</span>
                          </span>
                          {mBalance !== null && <span className="shrink-0 font-semibold text-ink">{mBalance > 0.005 ? `Còn nợ ${money(mBalance)}` : mBalance < -0.005 ? `Thừa ${money(-mBalance)}` : "Đã đủ"}</span>}
                        </>
                      );
                      const cls = `flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm ${m.id === r.id ? "bg-primary-soft" : "bg-surface-muted"}`;
                      return props.onSelectReservation && m.id !== r.id ? (
                        <button key={m.id} onClick={() => props.onSelectReservation?.(m)} title={`Mở đơn ${m.id}`}
                          className={`${cls} transition hover:brightness-95 active:scale-[0.99]`}>{inner}</button>
                      ) : (
                        <div key={m.id} className={cls}>{inner}</div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}

          {expanded && activeTab === "activity" && perm.canViewActivity && (
            <section>
              <h3 className="text-sm font-bold text-ink">Hoạt động của đơn</h3>
              {loadingSide && activity.length === 0 && <p className="mt-3 text-sm text-muted">Đang tải nhật ký…</p>}
              {!loadingSide && activity.length === 0 && !activityError && (
                <p className="mt-3 rounded-xl bg-surface-muted px-4 py-3 text-sm text-muted">Chưa có hoạt động nào cho đơn này.</p>
              )}
              {activityError && <p className="mt-3 text-sm text-danger">{activityError}</p>}
              <ul className="mt-3 space-y-3">
                {activity.map((log) => (
                  <li key={log.id} className="flex gap-3 text-sm">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
                    <div className="min-w-0">
                      <div className="text-ink">{log.summary}</div>
                      <div className="mt-0.5 text-xs text-muted">{log.actorName} · {fmtDateTime(log.createdAt)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <div className="border-t border-line px-5 py-4">
          {actionError && <p className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{actionError}</p>}
          {r.status === "pending" && !props.onApprove && (
            <p className="mb-3 text-xs text-muted">Đơn đang chờ xác nhận — duyệt đơn ở trang chi tiết / danh sách đơn.</p>
          )}
          {showCheckIn && r.roomNumbers.length === 0 && (
            <p className="mb-3 text-xs font-medium text-warning">Chưa gán phòng — phải gán phòng trước khi nhận phòng.</p>
          )}
          {showCheckOut && canMoney && breakdown.deskDue > 0.005 && (
            <p className="mb-3 text-xs font-medium text-warning">
              Khách còn nợ tại quầy {money(breakdown.deskDue)} — thu đủ mới trả phòng được.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {showCheckIn && (
              <button
                onClick={() => void runAction("checkin", props.onCheckIn)}
                disabled={!perm.canCheckIn || !!busy}
                title={permTitle(perm.canCheckIn, "nhận phòng")}
                className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50"
              >
                {busy === "checkin" ? "Đang nhận phòng…" : "Nhận phòng"}
              </button>
            )}
            {showCheckOut && (
              <button
                onClick={() => void runAction("checkout", props.onCheckOut)}
                disabled={!perm.canCheckOut || !!busy}
                title={permTitle(perm.canCheckOut, "trả phòng")}
                className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50"
              >
                {busy === "checkout" ? "Đang trả phòng…" : "Trả phòng"}
              </button>
            )}
            {approveBtn}
            {editBtn}
            {quickEditBtn}
            {extendBtn}
            {assignBtn}
            {unassignBtn}
            {showSplitBtn}
            {lockBtns}
            {transferChannelBtn}
            {transferGuestBtn}
            {showAddPayment && (
              <button
                onClick={() => void runAction("payment", props.onAddPayment)}
                disabled={!!busy}
                className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50"
              >
                {busy === "payment" ? "Đang mở…" : "Add Payment"}
              </button>
            )}
            {!expanded && (
              <button onClick={() => setExpanded(true)} className="cb-btn-ghost px-4 py-2 text-sm">
                Mở rộng
              </button>
            )}
            {props.onOpenDetail && (
              <button
                onClick={() => props.onOpenDetail?.(r)}
                disabled={!perm.canOpenDetail}
                title={permTitle(perm.canOpenDetail, "xem chi tiết đơn")}
                className="ml-auto flex items-center gap-1.5 px-2 py-2 text-sm font-semibold text-ink underline transition hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Chi tiết đặt phòng <IconExternalLink className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium text-ink">{value}</dd>
    </div>
  );
}
