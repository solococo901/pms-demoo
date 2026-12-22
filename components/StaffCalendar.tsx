// AUDIT1238-20261222 — Quick Edit gia han/giam dem; don kenh chi xem.
// AUDIT1235-20261222 — sua thu tu holds/companion bi dao trong Promise.all (gach do holdsRes).
"use client";
// STOPSYN1-20261219 — loader nap ca stop_sell theo goi (chan keo-tha) + dong Ngung ban hien ca dong theo goi lan theo kenh.
// FREEZE2-20261217 — Quick Edit tai lich + Override chi admin.
// QUICKEDIT4-20261217 — Quick Edit mot lan luu Add/Remove/chuyen dem/doi phong.
// QUICKEDIT3-20261217 — Quick Edit mo tat ca doan, Add/Remove trong mot popup; bo Edit/Remove Split rieng.
// SPLITEDGE3-20261217 — bo bieu tuong tach ky o thanh + chu thich; chi vien den chuyen doan.
// SPLITEDGE2-20261217 — vien den dau/cuoi doan tach ky theo doan truoc/sau.
// SPLITEDGE1-20261217 — vien den cuoi doan; Edit Split luon mo popup, chan thi chi xem + ly do.
// SPLITREMOVE1-20261217 — Remove Split/Gop lai tren Lich phong.
  // SPLITICON2-20261217 — icon Split Accommodation Cloudbeds + Un-assign room co khoa/audit.
// QUICKEDIT2-20261217 — chu thich tach ky bo hover, chi Show Split.
// SPLITSHOW3-20261217 — Show Split cuon toi doan ke tiep va mo ngay popup doan do; bam tiep xoay vong.
// SPLITICON1-20261217 — tooltip tach ky bo cau re chuot sang doan; chi Show Split moi sang.
// SPLITSHOW2-20261217 — chi bam Show Split moi sang/cuon toi cac doan; bo sang khi re chuot.
// CALENDARCB4-20261216 — dong phong 37px, thanh don 30px; giu khe don ke ngay nhu Cloudbeds.
// REG40FIX-20261216 — ton am hien "Thua N don" kem nguyen nhan chua gan.
// CALENDAR1LANE1-20261215 — moi phong vat ly 1 lan; an thanh lich su da tra, giu chan chong phong.
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE35FIX5-20261215 — Cloudbeds OTA: chan keo/gan don kenh sang loai khac.
// CASE29FIX7-20261214 — danh sach don da tra gom: ngay o nhu popup/chi tiet + nhan tra som.
// CASE29FIX6-20261214 — don dang hoat dong tach lan; lich su da tra trung nhau gom 1 thanh +N.
// CASE27FIX2-20261214 — don dang o keo doc doi phong cung loai: giu nguyen ngay.
// SPLITFIX1 — components/StaffCalendar.tsx (Lich phong, y het Cloudbeds)
// Keo theo cot cam thanh; doan tach khong doi ngay pha noi ngay,
// khong nhan som/huy le; loader phan trang, gia moi goi nhu chi tiet.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  TODAY,
  getChannelName,
  guestKey,
  resolvePlanPrice,
  roomBlockOn,
  type BaseRatePeriod,
  type FolioItem,
  type InventoryBlock,
  type RatePlan,
  type Reservation,
  type Room,
  type RoomBlock,
  type RoomHold,
} from "@/lib/mock-data";
import ConfirmDialog from "@/components/ConfirmDialog";
import EarlyCheckoutDialog, { earlyCheckoutInfo, type EarlyCheckoutChoice, type EarlyCheckoutInfo } from "@/components/EarlyCheckoutDialog";
import { adjustedExtrasDue, syncAssignmentCheckout, adjustedServiceItems, applyShortenServiceAdjustment, deleteRetainedEarlyCheckoutLines, insertRetainedEarlyCheckoutLines, isRetainedEarlyCheckoutItem, rollbackRetainedEarlyCheckoutLines, withoutRetainedEarlyCheckoutItems } from "@/lib/early-checkout-services"; // CASE24FIX-20261213

import {
  availabilityBreakdown,
  canCancel,
  canCheckIn,
  validateFreshCheckout,
  channelDueAmount,
  channelPreservedNightlyRates,
  channelRoomTypeChangeError,
  channelSameNights,
  isTrueChannelBooking,
  folioExtrasTotal,
  isCancelledOrNoShow,
  channelCancelWarning,
  channelNoShowWarning, // CASE7FIX-20261213
  terminalFolioTotals,
  folioServiceVatTotal,
  roomExclusiveAmount,
  roomExclusiveAmountWithItems, // CASE24FIX-20261213
  nightsBetween,
  priceBreakdown,
  arrivalError,
  departureError,
  roomFits,
  stayLengthError,
  isHoldLive,
  releaseExpiredHolds,
  validateAssign,
  validateBlock,
  validateDrop,
  validateHold,
  loadFreshAvailabilityData, // CASE20FIX-20261213
  phoneError, // CASE11FIX-20261213
  type AvailabilityData,
  type StayRestrictions,
} from "@/lib/booking-rules";
import { activeSegmentsOf, applicablePlansForSplit, equivalentPlanFor, isChannelBooking, isFirstSegment, maxSplitDate, minSplitDate, nextSegment, prevSegment, splitCheckOutBlock } from "@/lib/split-stay";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import { fetchAllPages } from "@/lib/paged-query";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { markRoomsDirtyAfterCheckout } from "@/lib/checkout-housekeeping";
import { DEFAULT_LATE_CHECKOUT_POLICY, lateCheckoutPolicyFromHotel, lateCheckoutWarnings, type LateCheckoutPolicy } from "@/lib/late-checkout"; // CASE23FIX-20261213
import { writeAuditLog } from "@/lib/audit-log";
import { useParams, useRouter } from "next/navigation";
import { queueChannexDates, rangeDates, stayDates } from "@/lib/channex-outbox";
import ReservationBar, { STATUS_STYLES, STATUS_LABELS } from "./ReservationBar";
import { DatePicker, DateRangePicker } from "@/components/DatePicker";
import { IconBan, IconCalendar, IconDroplet, IconMenu, IconPlus, IconSearch } from "@/components/icons";
import BookingPopup from "./BookingPopup";
import QuickEditDialog from "./QuickEditDialog";
import { useToast } from "@/components/Toast";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

// ---------- date helpers (dates are "YYYY-MM-DD" strings) ----------
const DAY_MS = 86_400_000;
const toTime = (d: string) => new Date(d + "T00:00:00Z").getTime();
const toISO = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => toISO(toTime(d) + n * DAY_MS);
// "2026-10" + so thang -> "2026-11" (cho lich mini chon ngay o panel)
const addMonths = (yyyyMM: string, delta: number) => {
  const [y, m] = yyyyMM.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  return `${ny}-${String(total - ny * 12 + 1).padStart(2, "0")}`;
};
const diffDays = (from: string, to: string) => Math.round((toTime(to) - toTime(from)) / DAY_MS);
const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
// "T5, 12/11" — tieu de popup nho khi bam o lich (kieu Cloudbeds)
const fmtStayDay = (iso: string) => {
  const d = new Date(iso + "T12:00:00");
  const p = (n: number) => String(n).padStart(2, "0");
  return `${WEEKDAYS[d.getDay()]}, ${p(d.getDate())}/${p(d.getMonth() + 1)}`;
};
const overlaps = (aIn: string, aOut: string, bIn: string, bOut: string) => aIn < bOut && bIn < aOut;

const WINDOW = 20; // so ngay hien tren truc — cot rong hon de doc ten don

const HK_DOT: Record<string, string> = {
  clean: "bg-success",
  dirty: "bg-danger",
  in_progress: "bg-warning",
  out_of_order: "bg-muted",
};
const HK_LABEL: Record<string, string> = {
  clean: "Đã dọn",
  dirty: "Cần dọn",
  in_progress: "Đang dọn",
  out_of_order: "Đang sửa",
};

// Ten ngan kenh de hien trong o Ngung ban (o lich rong ~68px).
const CH_SHORT: Record<string, string> = { website: "Web", frontdesk: "Lễ tân", booking_com: "B.com", expedia: "Expedia", airbnb: "Airbnb", agoda: "Agoda" };

/** what is being dragged right now */
// grabIndex = cot ngay luc cam thanh (khong phai cot dau thanh):
// shift = cot tha - cot cam, keo thang doc thi ngay khong doi.
type DragItem = { reservationId: string; roomNumber: string | null; grabIndex: number };

export default function StaffCalendar() {
  // Khach san lay tu URL /h/[hotelId] khi co; neu khong (duong dan cu)
  // thi dung khach san da luu theo tab.
  const params = useParams();
  const router = useRouter();
  const { showToast } = useToast();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [folioItems, setFolioItems] = useState<FolioItem[]>([]);
  const [blocks, setBlocks] = useState<RoomBlock[]>([]);
  // Phong dang khoa, dang "donId|soPhong" (LOCK1).
  const [lockedSet, setLockedSet] = useState<Set<string>>(new Set<string>());
  const [invBlocks, setInvBlocks] = useState<InventoryBlock[]>([]);
  // Giu phong tam (muc 1): phong dang giu cho khach can nhac.
  const [holds, setHolds] = useState<RoomHold[]>([]);
  const [companionCount, setCompanionCount] = useState<Record<string, number>>({}); // AUDIT1235-20261222
  const [showHoldForm, setShowHoldForm] = useState(false);
  const [hfRoom, setHfRoom] = useState("");
  const [hfFrom, setHfFrom] = useState(TODAY);
  const [hfTo, setHfTo] = useState(TODAY);
  const [hfGuest, setHfGuest] = useState("");
  const [hfPhone, setHfPhone] = useState("");
  const [hfReason, setHfReason] = useState("");
  const [hfHours, setHfHours] = useState(24);
  const holdFormRef = useRef<HTMLDivElement>(null);
  const [selectedHoldId, setSelectedHoldId] = useState<string | null>(null);
  const selectedHold = holds.find((h) => h.id === selectedHoldId) ?? null;
  const [typeNames, setTypeNames] = useState<Record<string, string>>({});
// Hop xac nhan dung chung (thay cho confirm() cua trinh duyet).
  const [earlyReq, setEarlyReq] = useState<{ reservation: Reservation; info: EarlyCheckoutInfo; extrasDue: number; extrasDueKeep: number; onChoose: (c: EarlyCheckoutChoice) => void } | null>(null);
  const [confirmReq, setConfirmReq] = useState<{ message: string; confirmLabel: string; resolve: (ok: boolean) => void } | null>(null);
  function askConfirm(message: string, confirmLabel = "Xác nhận") {
    return new Promise<boolean>((resolve) => setConfirmReq({ message, confirmLabel, resolve }));
  }
  // Lua chon gia khi doi loai phong / doi ngay lam tong tien doi:
  // Override = giu gia cu, + tien = ap gia moi. Tra ve null khi huy.
  const [priceChoiceReq, setPriceChoiceReq] = useState<{ message: string; oldTotal: number; newTotal: number; canOverride: boolean; resolve: (v: "override" | "charge" | null) => void } | null>(null);
  function askPriceChoice(message: string, oldTotal: number, newTotal: number, booking?: Reservation) {
    // FREEZE2: Override chi admin + don truc tiep, nhu Edit Reservation.
    const canOverride = myRole === "admin" && (!booking || !isTrueChannelBooking(booking));
    return new Promise<"override" | "charge" | null>((resolve) => setPriceChoiceReq({ message, oldTotal, newTotal, canOverride, resolve }));
  }
  useEffect(() => {
    if (!priceChoiceReq) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { const r = priceChoiceReq.resolve; setPriceChoiceReq(null); r(null); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [priceChoiceReq]);
  const [rack, setRack] = useState<Record<string, Record<string, number>>>({});
  // Goi gia + gia rieng (goi ke thua) — phuc vu tinh lai tien khi
  // keo doi ngay / gan sang loai phong khac.
  const [planObjs, setPlanObjs] = useState<RatePlan[]>([]);
  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  const [basePeriods, setBasePeriods] = useState<BaseRatePeriod[]>([]);
  const [restrictions, setRestrictions] = useState<StayRestrictions>({});
  const [checkInTime, setCheckInTime] = useState("14:00"); // CASE14FIX-20261213
  const [latePolicy, setLatePolicy] = useState<LateCheckoutPolicy>(DEFAULT_LATE_CHECKOUT_POLICY); // CASE23FIX-20261213

  // Du lieu dung chung cho bo kiem tra: phong + don + chan phong + dong ban.
  const availData: AvailabilityData = useMemo(
    () => ({ rooms, reservations, blocks, invBlocks, holds, checkInTime }),
    [rooms, reservations, blocks, invBlocks, holds, checkInTime],
  );
  const [currency, setCurrency] = useState("VND");
  const [dbError, setDbError] = useState("");
  const [dragging, setDragging] = useState<DragItem | null>(null);
  // O lich dang re chuot qua khi keo (de ve "bong" xem don se roi vao dau).
  const [dragOver, setDragOver] = useState<{ roomNumber: string; dayIndex: number } | null>(null);
  const [shownSplitId, setShownSplitId] = useState<string | null>(null); // SPLITSHOW2-20261217: chi Show Split dat gia tri nay
  function clearDrag() { setDragging(null); setDragOver(null); }
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null); // SPLITSHOW3: chan timeout cu mo lai popup da dong
  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
  const [popupAnchor, setPopupAnchor] = useState<{ x: number; y: number } | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [quickEditId, setQuickEditId] = useState<string | null>(null); // QUICKEDIT1-20261217
  const [quickEditReadOnlyReason, setQuickEditReadOnlyReason] = useState<string | undefined>(undefined);
  const [quickEditInitialSplit, setQuickEditInitialSplit] = useState<{ roomTypeId: string; roomNumber?: string; fromDate: string } | undefined>(undefined); // FREEZE2
  const [myRole, setMyRole] = useState<string>("staff"); // FREEZE2: Override chi admin
  useEffect(() => { (async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) return;
    const { data: prof } = await supabase.from("user_profiles").select("role").eq("user_id", data.user.id).maybeSingle();
    if (prof?.role) setMyRole(prof.role);
  })(); }, []);
  const [showBlockForm, setShowBlockForm] = useState(false);
  const [startDate, setStartDate] = useState(addDays(TODAY, -2));
  const [todayStr, setTodayStr] = useState<string>(TODAY);

  // block form state
  const [bfRoom, setBfRoom] = useState<string>("");
  const [bfFrom, setBfFrom] = useState(TODAY);
  const [bfTo, setBfTo] = useState(TODAY);
  const [bfKind, setBfKind] = useState<RoomBlock["kind"]>("out_of_order");
  const [bfReason, setBfReason] = useState("");
  // Lan chan dang sua (null = dang tao moi).
  const [editingBlock, setEditingBlock] = useState<RoomBlock | null>(null);
  // Ref toi form chan phong (de cuon toi khi mo ra).
  const blockFormRef = useRef<HTMLDivElement>(null);


  const selectedBlock = blocks.find((b) => b.id === selectedBlockId) ?? null;
  const typeName = (tid: string) => typeNames[tid] ?? tid;
  // CALENDARCB3-20261216: mot doan tach ky phai tu noi duoc no la
  // doan may cua ky nao, tu phong/loai nao sang va tiep theo di dau.
  const splitMetaFor = (res: Reservation) => {
    if (!res.splitStayId) return null;
    const segments = activeSegmentsOf(res, reservations);
    if (segments.length <= 1) return null;
    const index = segments.findIndex((x) => x.id === res.id);
    if (index < 0) return null;
    const d = (iso: string) => iso.split("-").reverse().join("/");
    const segText = (seg: Reservation, label: string) => `${label}: ${seg.id} · ${seg.roomNumbers.length ? `phòng ${seg.roomNumbers.join(", ")}` : "chưa gán phòng"} · ${typeName(seg.roomTypeId)} · ${d(seg.checkIn)} → ${d(seg.checkOut)}`;
    const origin = segments[0];
    const prev = segments[index - 1];
    const next = segments[index + 1];
    return {
      label: `${index + 1}/${segments.length}`,
      hasPrev: index > 0,
      hasNext: index < segments.length - 1,
      detail: [
        `Tách kỳ đoạn ${index + 1}/${segments.length} · đơn gốc ${origin.id}`,
        `Toàn kỳ: ${d(origin.checkIn)} → ${d(segments[segments.length - 1].checkOut)}`,
        prev ? segText(prev, "Đoạn trước") : undefined,
        segText(res, "Đoạn này"),
        next ? segText(next, "Đoạn sau") : undefined,
        "Bấm thanh đơn rồi chọn Show Split để xem tất cả đoạn của cùng kỳ",
      ].filter(Boolean).join("\n"),
    };
  };

  // Khi form chan phong mo ra (tao moi hay sua), cuon toi cho no
  // de nguoi dung thay ngay no vua xuat hien (form nam tren dau
  // trang, con nut Sua thi o duoi lich — khong cuon thi khong thay).
  useEffect(() => {
    if (showBlockForm) {
      blockFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [showBlockForm, editingBlock]);

  useEffect(() => {
    if (showHoldForm) {
      holdFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [showHoldForm]);

  const days = useMemo(
    () => Array.from({ length: WINDOW }, (_, i) => addDays(startDate, i)),
    [startDate]
  );

  // Ngay hom nay that theo gio dia phuong (tinh o client, sau
  // khi mount, de khong lech ngay khi render phia may chu).
  // Cua so lich mo 2 ngay truoc ngay can xem, kieu Cloudbeds (ngay do la cot thu 3).
  // (Cung cach nhu RatesCalendar.)
  useEffect(() => {
    const d = new Date();
    const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    setTodayStr(s);
    setStartDate(addDays(s, -2));
    setBfFrom(s);
    setBfTo(s);
    // Form giu phong cung lay ngay that (truoc day chi form chan duoc sua,
    // form giu van lay ngay mau 21/10).
    setHfFrom(s);
    setHfTo(s);
  }, []);

  // ---------- load everything from Supabase ----------
  useEffect(() => {
    (async () => {
      void releaseExpiredHolds(HOTEL_ID, ACCOUNT_ID);
      const [roomsRes, resRes, rrRes, blocksRes, typesRes, hotelRes, plansRes, invRes, baseRes, arRes, folioRes, gpRes, holdsRes, companionRes] = await Promise.all([
        supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID).order("number"),
        // Phan trang + thu tu on dinh: vuot 1000 dong khong duoc mat doan anh em / dong folio.
        fetchAllPages((from, to) => supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("reservation_rooms").select("reservation_id, room_number, locked, check_in_date, check_out_date").order("reservation_id").order("room_number").range(from, to)),
        fetchAllPages((from, to) => supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        supabase.from("room_types").select("id, name").eq("hotel_id", HOTEL_ID),
        supabase.from("hotels").select("currency, check_in_time, check_out_time, profile").eq("id", HOTEL_ID).single(),
        supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID),
        fetchAllPages((from, to) => supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID),
        // Bang moi (SQL 28) — chua chay SQL thi coi nhu chua chuyen gi (khong chan load lich).
        fetchAllPages((from, to) => supabase.from("ar_entries").select("id, reservation_id, amount, status, debtor_type").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("folio_items").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("guest_profiles").select("key, tags").eq("hotel_id", HOTEL_ID).order("key").range(from, to)),
        // AUDIT1235: thu tu phai khop holdsRes, companionRes o tren — dao la gach do + mat giu phong.
        fetchAllPages((from, to) => supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("reservation_guests").select("reservation_id").eq("hotel_id", HOTEL_ID).eq("is_booker", false).order("reservation_id").range(from, to)),
      ]);
      const err = roomsRes.error ?? resRes.error ?? rrRes.error ?? blocksRes.error;
      if (err) return setDbError((err as { message: string }).message);
      setRooms(
        (roomsRes.data ?? []).map((r) => ({
          number: r.number,
          roomTypeId: r.room_type_id,
          housekeepingStatus: r.housekeeping_status,
        }))
      );
      if ((roomsRes.data ?? []).length > 0) {
        setBfRoom((prev) => prev || roomsRes.data![0].number);
        setHfRoom((prev) => prev || roomsRes.data![0].number);
      }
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
      const tnames: Record<string, string> = {};
      for (const t of typesRes.data ?? []) tnames[t.id] = t.name;
      setTypeNames(tnames);
      if (hotelRes.data?.currency) setCurrency(hotelRes.data.currency);
      if (hotelRes.data?.check_in_time) setCheckInTime(String(hotelRes.data.check_in_time).slice(0, 5));
      if (hotelRes.data) setLatePolicy(lateCheckoutPolicyFromHotel(hotelRes.data)); // CASE23FIX-20261213
      const roomsMap = new Map<string, string[]>();
      const locked = new Set<string>();
      for (const row of rrRes.data ?? []) {
        const list = roomsMap.get(row.reservation_id) ?? [];
        list.push(row.room_number);
        roomsMap.set(row.reservation_id, list);
        if (row.locked) locked.add(`${row.reservation_id}|${row.room_number}`);
      }
      setLockedSet(locked);
      const companionMap: Record<string, number> = {}; for (const row of companionRes.data ?? []) companionMap[row.reservation_id] = (companionMap[row.reservation_id] ?? 0) + 1; setCompanionCount(companionMap); // AUDIT1235-20261222
      const arMap = new Map<string, number>();
    const arChannelMap = new Map<string, number>();
      // FOLIOFIX2 B3: khoan AR da huy = XOA NO — tien da chuyen khoi folio
      // thi giu nguyen la da chuyen (folio van 0), khong quay lai folio.
      for (const row of arRes.data ?? []) {
        arMap.set(row.reservation_id, (arMap.get(row.reservation_id) ?? 0) + Number(row.amount));
        if (row.debtor_type === "channel") arChannelMap.set(row.reservation_id, (arChannelMap.get(row.reservation_id) ?? 0) + Number(row.amount));
      }
      const folioByRes = new Map<string, FolioItem[]>();
      for (const f of folioRes.data ?? []) {
        const item: FolioItem = { id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label, amount: Number(f.amount), method: f.method ?? undefined, voided: f.voided ?? undefined, kind: f.kind ?? undefined, taxAmount: f.tax_amount ?? undefined, taxCode: f.tax_code ?? undefined, transferId: f.transfer_id ?? undefined };
        const list = folioByRes.get(f.reservation_id) ?? [];
        list.push(item);
        folioByRes.set(f.reservation_id, list);
      }
      setFolioItems([...folioByRes.values()].flat());
      const tagsMap = new Map<string, string[]>();
      for (const row of gpRes.data ?? []) tagsMap.set(row.key, row.tags ?? []);
      setReservations(
        (resRes.data ?? []).map((r) => ({
          id: r.id,
          guestName: r.guest_name,
          guestPhone: r.guest_phone ?? "",
          channelCode: r.channel_code,
          channexBookingId: r.channex_booking_id ?? undefined,
          paymentCollector: r.payment_collector,
          roomNumbers: roomsMap.get(r.id) ?? [],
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
          // FIN2: so con no (popup + kiem tra tra phong) gom ca VAT10 dich vu.
          extrasTotal: folioExtrasTotal(folioByRes.get(r.id) ?? []) + folioServiceVatTotal(folioByRes.get(r.id) ?? []),
          channelDue: channelDueAmount(r.total_amount, folioByRes.get(r.id) ?? [], arChannelMap.get(r.id) ?? 0),
          tags: tagsMap.get(guestKey(r.guest_name, r.guest_phone ?? "")) ?? [],
          status: r.status,
          createdAt: String(r.booked_at).slice(0, 10),
          note: r.note ?? undefined,
        }))
      );
      setBlocks(
        (blocksRes.data ?? []).map((b) => ({
          id: b.id,
          roomNumber: b.room_number,
          from: b.from_date,
          to: b.to_date,
          kind: b.kind,
          reason: b.reason ?? "",
        }))
      );
      setInvBlocks((invRes.data ?? []).map((b) => ({
        id: b.id,
        scope: b.scope,
        channelCode: b.channel_code ?? undefined,
        roomTypeId: b.room_type_id,
        from: b.from_date,
        to: b.to_date,
        reason: b.reason ?? undefined,
      })));

      // ----- dem ghi chu theo don (cham vang tren thanh lich) -----
      // Bang reservation_notes co the chua ton tai neu chua chay SQL 14:
      // loi o day khong chan lich, chi khong hien cham vang.
      try {
        const counts: Record<string, number> = {};
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase
            .from("reservation_notes")
            .select("reservation_id")
            .eq("hotel_id", HOTEL_ID)
            .order("id")
            .range(from, from + 999);
          if (error || !data || data.length === 0) break;
          for (const row of data) counts[row.reservation_id] = (counts[row.reservation_id] ?? 0) + 1;
          if (data.length < 1000) break;
        }
        setNotesCount(counts);
      } catch {
        // bo qua: lich van chay binh thuong, chi thieu cham vang
      }

      // ----- rack price per room type (front-desk plan if the
      // type has one, otherwise its first plan) for the header --
      const planObjs: RatePlan[] = (plansRes.data ?? []).map((p) => ({
        id: p.id,
        channelCode: p.channel_code,
        roomTypeId: p.room_type_id,
        name: p.name,
        mealPlan: p.meal_plan as RatePlan["mealPlan"],
        baseOccupancy: p.base_occupancy,
        extraAdultFee: p.extra_adult_fee,
        extraChildFee: p.extra_child_fee,
        cancellationPolicy: p.cancellation_policy as RatePlan["cancellationPolicy"],
        prices: {},
        derivedFromId: p.derived_from_id ?? undefined,
        formulaId: p.formula_id ?? undefined,
      }));
      // Giai doan gia goc (de tinh gia suy ra) — dung cho rack + tinh lai tien.
      const baseList: BaseRatePeriod[] = (baseRes.data ?? []).map((r) => ({
        id: r.id, roomTypeId: r.room_type_id, from: r.from_date, to: r.to_date, price: Number(r.price),
      }));
      setBasePeriods(baseList);
      // Goi dai dien de hien gia o dau lich: uu tien Website truoc,
      // roi Le tan, roi moi goi ke khac — truoc day lay goi dau tien
      // theo ten nen roi vao goi OTA (vd Agoda +16% ra 638.000₫) trong
      // khi wizard mac dinh hien gia Website (+5% ra 578.000₫).
      const rank = (c: string) => c === "website" ? 0 : c === "frontdesk" ? 1 : 2;
      const chosen = new Map<string, RatePlan>();
      for (const p of [...planObjs].sort((a, b) => a.name.localeCompare(b.name))) {
        const cur = chosen.get(p.roomTypeId);
        if (!cur || rank(p.channelCode) < rank(cur.channelCode))
          chosen.set(p.roomTypeId, p);
      }
      // Nap gia + han che cua MOI goi (nhu trang chi tiet), khong chi goi
      // dai dien / goi cua don dang co: keo sang loai khac thi goi dich cua
      // kenh khac cung phai co gia sua tay + CTA/CTD/min-max de chan dung.
      {
        const allPlanIds = planObjs.map((p) => p.id);
        const priceRes = allPlanIds.length > 0
          ? await fetchAllPages((from, to) => supabase
              .from("rate_prices")
              .select("rate_plan_id, date, price, min_stay, max_stay, cta, ctd, stop_sell") // STOPSYN1-20261219
              .in("rate_plan_id", allPlanIds)
              .order("rate_plan_id")
              .order("date")
              .range(from, to))
          : { data: [], error: null };
        if (priceRes.error) { setDbError((priceRes.error as { message: string }).message); return; }
        const priceRows = (priceRes.data ?? []) as { rate_plan_id: string; date: string; price: number | null; min_stay: number | null; max_stay: number | null; cta: boolean | null; ctd: boolean | null; stop_sell: boolean | null }[]; // STOPSYN1-20261219
        const overrides: Record<string, number> = {};
        const restr: StayRestrictions = {};
        for (const row of priceRows) {
          const pl = planObjs.find((x) => x.id === row.rate_plan_id);
          if (!pl) continue;
          // Gia NULL = dong chi co han che, khong khoa gia — khong dua vao overrides / plan.prices.
          if (row.price != null && !pl.derivedFromId) pl.prices[row.date] = Number(row.price);
          if (row.min_stay != null || row.max_stay != null || row.cta || row.ctd || row.stop_sell) { // STOPSYN1-20261219
            restr[`${row.rate_plan_id}|${row.date}`] = {
              minStay: row.min_stay ?? undefined,
              maxStay: row.max_stay ?? undefined,
              cta: row.cta ?? undefined,
              ctd: row.ctd ?? undefined,
              stopSell: row.stop_sell ?? undefined,
            };
          }
        }
        // Gia rieng goi ke thua: chi dong khac gia cong thuc moi la override (nhu chi tiet).
        for (const row of priceRows) {
          if (row.price == null) continue;
          const pl = planObjs.find((x) => x.id === row.rate_plan_id);
          if (pl?.derivedFromId && resolvePlanPrice(pl, row.date, planObjs, {}, baseList, (hotelRes.data?.currency as string | undefined) ?? "VND") !== Number(row.price))
            overrides[`${pl.id}|${row.date}`] = Number(row.price);
        }
        setRestrictions(restr);
        const rackMap: Record<string, Record<string, number>> = {};
        const allDates = [...new Set(priceRows.map((r) => r.date))];
        for (const [tid, pl] of chosen) {
          const m: Record<string, number> = {};
          for (const d of allDates) {
            const v = resolvePlanPrice(pl, d, planObjs, overrides, baseList, (hotelRes.data?.currency as string | undefined) ?? "VND");
            if (v != null) m[d] = v;
          }
          rackMap[tid] = m;
        }
        setRack(rackMap);
        setPlanObjs(planObjs);
        setPriceOverrides(overrides);
      }
    })();
  }, []);

  // Mo form chan phong o che do tao moi.
  function openNewBlock() {
    setEditingBlock(null);
    setBfRoom("");
    setBfFrom(todayStr);
    setBfTo(todayStr);
    setBfKind("out_of_order");
    setBfReason("");
    setShowBlockForm(true);
  }

  // Mo form giu phong o che do tao moi.
  function openNewHold() {
    setHfRoom("");
    setHfFrom(todayStr);
    setHfTo(todayStr);
    setHfGuest("");
    setHfPhone("");
    setHfReason("");
    setHfHours(24);
    setShowHoldForm(true);
  }

  // Luu giu phong tam: kiem tra trung phong / phong hong / giu khac truoc khi luu.
  async function saveHold() {
    if (!hfRoom) { showToast("Chưa chọn phòng — chọn phòng cần giữ trước khi lưu.", "error"); return; }
    if (!hfFrom || !hfTo) { showToast("Chưa chọn ngày giữ phòng.", "error"); return; }
    const pErr = phoneError(hfPhone); if (pErr) { showToast(pErr, "error"); return; } // CASE11FIX-20261213
    const check = validateHold(availData, hfRoom, hfFrom, hfTo);
    if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
    const dShort = (d: string) => d.split("-").reverse().join("/");
    const expiresAt = new Date(Date.now() + hfHours * 3600_000).toISOString();
    const nh: RoomHold = {
      id: `hld-${Date.now()}`,
      roomNumber: hfRoom,
      from: hfFrom,
      to: hfTo,
      guestName: hfGuest.trim(),
      guestPhone: hfPhone.trim(),
      reason: hfReason.trim() || "Giữ phòng tạm",
      expiresAt,
      status: "active",
    };
    const { error } = await supabase.from("room_holds").insert({
      id: nh.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
      room_number: nh.roomNumber, from_date: nh.from, to_date: nh.to,
      guest_name: nh.guestName || null, guest_phone: nh.guestPhone || null,
      reason: nh.reason, expires_at: nh.expiresAt, status: "active",
    });
    if (error) { showToast("Giữ phòng không thành công: " + error.message, "error"); return; }
    setHolds((prev) => [...prev, nh]);
    writeAuditLog({
      hotelId: HOTEL_ID,
      accountId: ACCOUNT_ID,
      action: "room_hold_created",
      entityType: "room_hold",
      entityId: nh.id,
      summary: `Giữ phòng ${nh.roomNumber} cho ${nh.guestName || "khách"} · ${dShort(nh.from)} → ${dShort(nh.to)} (hết hạn sau ${hfHours} giờ)`,
      details: { holdId: nh.id, roomNumber: nh.roomNumber, from: nh.from, to: nh.to, guestName: nh.guestName, guestPhone: nh.guestPhone, reason: nh.reason, expiresAt: nh.expiresAt },
    });
    showToast(`Đã giữ phòng ${nh.roomNumber} · ${dShort(nh.from)} → ${dShort(nh.to)} (hết hạn sau ${hfHours} giờ).`, "success");
    setShowHoldForm(false);
  }

  // Huy giu phong tam (nha phong ra ban tiep).
  async function releaseHold(id: string) {
    const h = holds.find((x) => x.id === id);
    if (!h) return;
    if (!(await askConfirm(`Hủy giữ phòng ${h.roomNumber} cho ${h.guestName || "khách"} (${h.from} → ${h.to})? Phòng sẽ mở bán lại.`, "Hủy giữ"))) return;
    const { error } = await supabase.from("room_holds").update({ status: "released" }).eq("id", id);
    if (error) { showToast("Hủy giữ không thành công: " + error.message, "error"); return; }
    setHolds((prev) => prev.filter((x) => x.id !== id));
    setSelectedHoldId(null);
    writeAuditLog({
      hotelId: HOTEL_ID,
      accountId: ACCOUNT_ID,
      action: "room_hold_released",
      entityType: "room_hold",
      entityId: h.id,
      summary: `Hủy giữ phòng ${h.roomNumber} cho ${h.guestName || "khách"} · ${h.from} → ${h.to}`,
      details: { holdId: h.id, roomNumber: h.roomNumber, from: h.from, to: h.to },
    });
    showToast(`Đã hủy giữ phòng ${h.roomNumber}.`, "success");
  }

  // Mo trang tao don voi thong tin giu san (ten, sdt, ngay, phong).
  function convertHoldToBooking(h: RoomHold) {
    try {
      window.sessionStorage.setItem("pms-hold-to-booking", h.id);
    } catch {
      // bo qua — van mo trang tao don binh thuong
    }
    setSelectedHoldId(null);
    router.push(`/${HOTEL_ID}/reservations/new`);
  }

  // Mo form chan phong o che do sua lan co san.
  function openEditBlock(b: RoomBlock) {
    setEditingBlock(b);
    setBfRoom(b.roomNumber);
    setBfFrom(b.from);
    setBfTo(b.to);
    setBfKind(b.kind);
    setBfReason(b.reason);
    setSelectedBlockId(null);
    setShowBlockForm(true);
  }

  // Luu lan chan: tao moi, hoac cap nhat lan dang sua.
  async function saveBlock() {
    if (!bfRoom) { showToast("Chưa chọn phòng — chọn phòng cần chặn trước khi lưu.", "error"); return; }
    if (!bfFrom || !bfTo || bfTo < bfFrom) { showToast("Chưa chọn đúng ngày chặn phòng — ngày kết thúc phải sau ngày bắt đầu.", "error"); return; }
    // Khong chan duoc phong dang co khach o trong khoang nay,
    // va khong chan trung len lan chan da co cua phong.
    // Khi sua, loai chinh lan dang sua ra khoi danh sach kiem tra
    // (neu khong no se luon "trung voi chinh no").
    const others = editingBlock ? blocks.filter((b) => b.id !== editingBlock.id) : blocks;
    const check = validateBlock(reservations, bfRoom, bfFrom, bfTo, others);
    if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
    const reason = bfReason || (bfKind === "out_of_order" ? "Phòng hỏng" : "Tạm đóng");
    const dShort = (d: string) => d.split("-").reverse().join("/");
    if (editingBlock) {
      const { error } = await supabase.from("room_blocks").update({
        room_number: bfRoom, from_date: bfFrom, to_date: bfTo, kind: bfKind, reason,
      }).eq("id", editingBlock.id);
      if (error) { showToast("Lưu chặn phòng không thành công: " + error.message, "error"); return; }
      const updated: RoomBlock = { ...editingBlock, roomNumber: bfRoom, from: bfFrom, to: bfTo, kind: bfKind, reason };
      setBlocks((prev) => prev.map((b) => (b.id === editingBlock.id ? updated : b)));
      writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: "room_blocked",
        entityType: "room_block",
        entityId: editingBlock.id,
        summary: `Sửa chặn phòng ${bfRoom} · ${dShort(bfFrom)} → ${dShort(bfTo)} (${bfKind === "out_of_order" ? "Phòng hỏng" : "Tạm đóng"}: ${reason})`,
        details: { blockId: editingBlock.id, roomNumber: bfRoom, from: bfFrom, to: bfTo, kind: bfKind, reason, oldFrom: editingBlock.from, oldTo: editingBlock.to, oldKind: editingBlock.kind, oldRoomNumber: editingBlock.roomNumber },
      });
      // Day Channex tinh lai ton cho ca khoang cu + moi
      // (neu 1 trong 2 loai la Phong hong).
      if (editingBlock.kind === "out_of_order" || bfKind === "out_of_order") {
        const from = editingBlock.from < bfFrom ? editingBlock.from : bfFrom;
        const to = editingBlock.to > bfTo ? editingBlock.to : bfTo;
        queueChannexDates(rangeDates(from, to));
      }
      showToast(`Đã sửa chặn phòng ${bfRoom} · ${dShort(bfFrom)} → ${dShort(bfTo)}.`, "success");
      setEditingBlock(null);
    } else {
      const nb: RoomBlock = {
        id: `blk-${Date.now()}`,
        roomNumber: bfRoom,
        from: bfFrom,
        to: bfTo,
        kind: bfKind,
        reason,
      };
      const { error } = await supabase.from("room_blocks").insert({
        id: nb.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        room_number: nb.roomNumber, from_date: nb.from, to_date: nb.to, kind: nb.kind, reason: nb.reason,
      });
      if (error) { showToast("Lưu chặn phòng không thành công: " + error.message, "error"); return; }
      setBlocks((prev) => [...prev, nb]);
      writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: "room_blocked",
        entityType: "room_block",
        entityId: nb.id,
        summary: `Chặn phòng ${nb.roomNumber} · ${dShort(nb.from)} → ${dShort(nb.to)} (${nb.kind === "out_of_order" ? "Phòng hỏng" : "Tạm đóng"}: ${nb.reason})`,
        details: { blockId: nb.id, roomNumber: nb.roomNumber, from: nb.from, to: nb.to, kind: nb.kind, reason: nb.reason },
      });
      if (nb.kind === "out_of_order") queueChannexDates(rangeDates(nb.from, nb.to));
      showToast(`Đã chặn phòng ${nb.roomNumber} · ${dShort(nb.from)} → ${dShort(nb.to)}.`, "success");
    }
    setBfReason("");
    setShowBlockForm(false);
  }

  async function removeBlock(id: string) {
    const blk = blocks.find((b) => b.id === id);
    const { error } = await supabase.from("room_blocks").delete().eq("id", id);
    if (error) { showToast("Xoá chặn phòng không thành công: " + error.message, "error"); return; }
    setBlocks((prev) => prev.filter((b) => b.id !== id));
    setSelectedBlockId(null);
    // Ghi log mo lai phong (AUDIT).
    if (blk) {
      const dShort = (d: string) => d.split("-").reverse().join("/");
      writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: "room_unblocked",
        entityType: "room_block",
        entityId: id,
        summary: `Mở lại phòng ${blk.roomNumber} · ${dShort(blk.from)} → ${dShort(blk.to)} (${blk.reason})`,
        details: { blockId: id, roomNumber: blk.roomNumber, from: blk.from, to: blk.to, kind: blk.kind, reason: blk.reason },
      });
    }
    if (blk?.kind === "out_of_order") queueChannexDates(rangeDates(blk.from, blk.to));
  }

  const selected = reservations.find((r) => r.id === selectedId) ?? null;
  // Don nhom (loai A): tong gop ca nhom cua don dang chon (de hien o popup).
  const selectedGroupMembers = selected?.groupId ? reservations.filter((r) => r.groupId === selected.groupId) : [];
  const selectedGroupTotals = selectedGroupMembers.length > 1
    ? {
        count: selectedGroupMembers.length,
        total: selectedGroupMembers.reduce((sum, m) => sum + (isCancelledOrNoShow(m) ? terminalFolioTotals(m, folioItems.filter((f) => f.reservationId === m.id)).totalDue : m.totalAmount + (m.extrasTotal ?? 0) + roomExclusiveAmountWithItems(m, folioItems.filter((f) => f.reservationId === m.id), currency)), 0), // CASE23FIX2-20261213
        balance: selectedGroupMembers.reduce((sum, m) => sum + (isCancelledOrNoShow(m) ? terminalFolioTotals(m, folioItems.filter((f) => f.reservationId === m.id)).balance : m.totalAmount + (m.extrasTotal ?? 0) + roomExclusiveAmountWithItems(m, folioItems.filter((f) => f.reservationId === m.id), currency) - m.paidAmount - (m.transferredAmount ?? 0)), 0),
      }
    : undefined;
  // Mo popup canh thanh vua bam (lay toa do chuot tu su kien click)
  const openPopup = (id: string, e: { clientX: number; clientY: number }) => {
    const opening = reservations.find((r) => r.id === id);
    if (!opening?.splitStayId || opening.splitStayId !== shownSplitId) setShownSplitId(null);
    setSelectedId(id);
    setPopupAnchor({ x: e.clientX, y: e.clientY });
  };
  const closePopup = () => {
    setSelectedId(null);
    setPopupAnchor(null);
  };
  // SPLITICON2-20261217 — icon Split Accommodation Cloudbeds + Un-assign room co khoa/audit.
// QUICKEDIT2-20261217 — chu thich tach ky bo hover, chi Show Split.
// SPLITSHOW3-20261217: Show Split sang tat ca doan, mo loai phong
  // dang thu gon/loc, cuon toi doan ke tiep va mo ngay popup doan do.
  // Bam Show Split tiep trong popup moi se xoay vong sang doan sau.
  const selectedSplitSegments = selected ? activeSegmentsOf(selected, reservations) : [];
  const selectedSplitIndex = selected ? selectedSplitSegments.findIndex((x) => x.id === selected.id) : -1;
  const selectedSplitTotals = selectedSplitSegments.length > 1 ? {
    total: selectedSplitSegments.reduce((sum, m) => sum + (isCancelledOrNoShow(m) ? terminalFolioTotals(m, folioItems.filter((f) => f.reservationId === m.id)).totalDue : m.totalAmount + (m.extrasTotal ?? 0) + roomExclusiveAmountWithItems(m, folioItems.filter((f) => f.reservationId === m.id), currency)), 0),
    balance: selectedSplitSegments.reduce((sum, m) => sum + (isCancelledOrNoShow(m) ? terminalFolioTotals(m, folioItems.filter((f) => f.reservationId === m.id)).balance : m.totalAmount + (m.extrasTotal ?? 0) + roomExclusiveAmountWithItems(m, folioItems.filter((f) => f.reservationId === m.id), currency) - m.paidAmount - (m.transferredAmount ?? 0)), 0),
  } : null;
  const showSplit = () => {
    if (!selected?.splitStayId || selectedSplitSegments.length <= 1) return;
    const target = selectedSplitSegments[selectedSplitIndex + 1] ?? selectedSplitSegments[0];
    const first = selectedSplitSegments[0];
    const last = selectedSplitSegments[selectedSplitSegments.length - 1];
    setTypeFilter(null);
    setCollapsedTypes((prev) => {
      const next = { ...prev };
      for (const seg of selectedSplitSegments) next[seg.roomTypeId] = false;
      return next;
    });
    setShownSplitId(selected.splitStayId);
    const wholeSpan = diffDays(first.checkIn, last.checkOut);
    setStartDate(addDays(wholeSpan <= WINDOW - 2 ? first.checkIn : target.checkIn, -2));
    // Mo ngay popup cua doan dich (anchor null = giua man hinh trong
    // luc lich dang cuon); cuon xong thi neo popup canh thanh doan dich.
    selectedIdRef.current = target.id;
    setSelectedId(target.id);
    setPopupAnchor(null);
    const d = (iso: string) => iso.split("-").reverse().join("/");
    showToast(`Tách kỳ ${selectedSplitSegments.length} đoạn: ${selectedSplitSegments.map((seg, i) => `${i + 1}/${selectedSplitSegments.length} ${seg.roomNumbers.length ? `phòng ${seg.roomNumbers.join(", ")}` : "chưa gán phòng"} ${d(seg.checkIn)}→${d(seg.checkOut)}`).join(" · ")}`, "success");
    window.setTimeout(() => {
      document.querySelector(`[data-reservation-id="${target.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    }, 80);
    window.setTimeout(() => {
      if (selectedIdRef.current !== target.id) return; // da dong/chuyen don khac
      const bar = document.querySelector(`[data-reservation-id="${target.id}"]`);
      if (!bar) return; // doan chua gan phong: popup giua man hinh van hien
      const rect = bar.getBoundingClientRect();
      setPopupAnchor({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    }, 450);
  };
  // QUICKEDIT3: mot cua duy nhat cho tach ky. Quick Edit luon mo
  // tat ca doan; don kenh/ket thuc mo chi xem kem ly do trong popup.
  const quickEditViewReason = !selected ? undefined
    : selectedSplitSegments.some((seg) => isTrueChannelBooking(seg))
      ? `Đơn kênh ${getChannelName(selected.channelCode)} không tách/gộp/đổi loại phòng/gia hạn/giảm đêm trong PMS — sửa trên kênh rồi kéo revision về; trong PMS chỉ gán phòng vật lý cùng loại.`
      : selectedSplitSegments.every((seg) => ["checked_out", "cancelled", "no_show"].includes(seg.status))
        ? "Đơn đã trả phòng / đã huỷ / khách không đến — Quick Edit chỉ xem các đoạn, không sửa tách kỳ được."
        : selectedSplitSegments.some((seg) => seg.roomNumbers.length > 1)
          ? "Đoạn nhiều phòng chưa Quick Edit tách kỳ được — mỗi phòng cần là 1 đơn riêng rồi tách từng đơn."
          : undefined;
  const openQuickEdit = () => {
    if (!selected) return;
    setQuickEditReadOnlyReason(quickEditViewReason);
    setQuickEditInitialSplit(undefined);
    setQuickEditId(selectedSplitSegments[0]?.id ?? selected.id);
    closePopup();
  };
  const unassigned = reservations.filter(
    (r) => r.roomNumbers.length === 0 && !["cancelled", "no_show", "checked_out"].includes(r.status)
  );

  // ---------- Cloudbeds-style click-to-assign ----------
  // Bam vao don chua gan phong -> lich sang len cac o ghep duoc
  // (cung loai phong, trong suot ky o, khong bi chan hong);
  // bam vao o sang la gan phong ngay, khong can keo-tha.
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const assigningBooking = reservations.find((r) => r.id === assigningId) ?? null;
  // Ngay dang loc o panel Assignments (bam cot ngay tren lich de chon;
  // null = hien tat ca). Panel chi hien don chua gan DEN vao ngay do.
  const [assignDate, setAssignDate] = useState<string | null>(null);
  // So ghi chu theo don (cham vang tren thanh) + loc loai phong tren
  // lich + dong/mo panel Assignments (kieu Cloudbeds thu duoc panel)
  const [notesCount, setNotesCount] = useState<Record<string, number>>({});
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [collapsedTypes, setCollapsedTypes] = useState<Record<string, boolean>>({});
  const [jumpOpen, setJumpOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  // Lich mini chon ngay o panel (kieu Cloudbeds): thang dang xem
  // + cac o ngay cua thang do (null = o trong, thu 2 dau tuan)
  const [calOpen, setCalOpen] = useState(false);
  const [calMonth, setCalMonth] = useState<string | null>(null); // YYYY-MM
  // Vi tri popup lich mini (fixed theo viewport de khong bi panel cuon cat)
  const dateBtnRef = useRef<HTMLButtonElement | null>(null);
  const [calAnchor, setCalAnchor] = useState<{ top: number; left: number; width: number } | null>(null);
  const effMonth = calMonth ?? assignDate?.slice(0, 7) ?? days[0].slice(0, 7);
  const calCells = useMemo(() => {
    const [y, m] = effMonth.split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const offset = (first.getDay() + 6) % 7; // Monday-first
    const daysInMonth = new Date(y, m, 0).getDate();
    const cells: (string | null)[] = Array(offset).fill(null);
    const p = (n: number) => String(n).padStart(2, "0");
    for (let d = 1; d <= daysInMonth; d++) cells.push(`${y}-${p(m)}-${p(d)}`);
    return cells;
  }, [effMonth]);
  // Ngay duoc chon phai luon nam trong cua so lich: neu ngay chon nam
  // ngoai cua so hien tai thi nhay cua so ve bat dau tu ngay do (de cac
  // dem o sau ngay den van nhin thay duoc). Ngay da nam trong cua so hoac
  // xoa loc thi khong nhay.
  useEffect(() => {
    if (!assignDate) return;
    if (assignDate < startDate || assignDate > addDays(startDate, WINDOW - 1)) {
      setStartDate(addDays(assignDate, -2));
    }
  }, [assignDate, startDate]);
  const visibleUnassigned = assignDate
    ? unassigned.filter((r) => r.checkIn === assignDate)
    : unassigned;
  // So don chua gan den vao tung ngay (vien so tren dau cot ngay)
  const unassignedByDay = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of unassigned) m[r.checkIn] = (m[r.checkIn] ?? 0) + 1;
    return m;
  }, [unassigned]);
  // Danh sach hien trong panel: loc theo ngay den + sap theo ngay den
  const panelUnassigned = useMemo(() => {
    return [...visibleUnassigned].sort((a, b) => (a.checkIn < b.checkIn ? -1 : a.checkIn > b.checkIn ? 1 : a.guestName.localeCompare(b.guestName)));
  }, [visibleUnassigned]);
  // Nhom don chua gan theo loai phong (kieu panel Cloudbeds)
  const unassignedGroups = useMemo(() => {
    const order: string[] = [];
    for (const r of panelUnassigned) if (!order.includes(r.roomTypeId)) order.push(r.roomTypeId);
    return order.map((tid) => ({ typeId: tid, rows: panelUnassigned.filter((r) => r.roomTypeId === tid) }));
  }, [panelUnassigned]);
  // Phong dang chon de gán (bam o sang tren lich) + vi tri popup nho
  const [pendingRoom, setPendingRoom] = useState<string | null>(null);
  const [spotAnchor, setSpotAnchor] = useState<{ x: number; y: number } | null>(null);
  // Loai phong dang chon trong form gan (mac dinh = loai phong cua don;
  // doi dropdown se loc lai danh sach phong)
  const [assignTypeId, setAssignTypeId] = useState<string | null>(null);

  // Phong nay co nhan duoc don b khong? Dung bo kiem tra dung chung
  // (cung loai phong, khong dinh phong hong, khong trung don khac
  // dang o — don da tra phong thi phong duoc tinh la trong).
  // typeId rieng de form doi loai phong van loc dung.
  const roomFitsForType = (b: Reservation, room: Room, typeId: string) =>
    roomFits(availData, room, typeId, b.checkIn, b.checkOut, b.id).ok;
  // Goi chuan cua 1 kenh + 1 loai phong (goi khong ke thua, uu tien
  // Base/OTA cua kenh) — dung khi gan don sang loai phong khac.
  const standardPlanFor = (channelCode: string, typeId: string) => {
    const plans = planObjs.filter(
      (p) => p.channelCode === channelCode && p.roomTypeId === typeId && !p.derivedFromId,
    );
    return plans[0];
  };
  // CASE35FIX4-20261215: Base/OTA only — doi loai thi goi ap dung la
  // goi cung kenh + loai moi cho khoang ngay cua don/doan. Nhieu goi
  // cung kenh/loai thi vao chi tiet chon, lich khong tu lay goi dau.
  async function choosePlanForTypeChange(res: Reservation, typeId: string) {
    const orig = planObjs.find((p) => p.id === res.ratePlanId);
    if (!orig) return standardPlanFor(res.channelCode, typeId);
    const applicable = applicablePlansForSplit(planObjs, orig, typeId);
    if (applicable.length > 1) {
      showToast(`Loại phòng mới có ${applicable.length} gói cùng kênh — vào chi tiết đơn để chọn gói áp dụng, Lịch phòng không tự lấy gói đầu tiên.`, "error");
      return undefined;
    }
    return applicable[0] ?? equivalentPlanFor(planObjs, orig, typeId);
  }
  // Snapshot gia tung dem sau keo/gan doi loai/ngay: +tien theo gia goi
  // moi, Override bu theo ti le de tong giu nguyen (tru phi khach phu
  // cua goi moi). Khong de nightly_rates cu de len gia loai moi.
  const nightlyForTotal = (bd: ReturnType<typeof priceBreakdown>, targetGrand: number): Record<string, number> => {
    const targetRoom = Math.max(0, targetGrand - bd.feesTotal);
    const nights = bd.perNight.map((n) => ({ date: n.date, price: n.price ?? 0 }));
    const sum = nights.reduce((a, n) => a + n.price, 0);
    let assigned = 0;
    nights.forEach((n, i) => {
      if (i === nights.length - 1) n.price = Math.max(0, roundMoney(targetRoom - assigned, currency));
      else { n.price = sum > 0 ? roundMoney((n.price * targetRoom) / sum, currency) : roundMoney(targetRoom / nights.length, currency); assigned += n.price; }
    });
    return Object.fromEntries(nights.map((n) => [n.date, n.price]));
  };
  // Doan tach ky: ngay den phai noi doan truoc, ngay di noi doan sau.
  // Keo/gan doi ngay pha noi ngay thi chan ngay o lich (khong doi validateDrop).
  const segmentDateGuard = (res: Reservation, newCheckIn: string, newCheckOut: string): string | null => {
    if (!res.splitStayId) return null;
    if (activeSegmentsOf(res, reservations).length <= 1) return null;
    const prev = prevSegment(res, reservations);
    const next = nextSegment(res, reservations);
    const d = (iso: string) => iso.split("-").reverse().join("/");
    if (prev && newCheckIn !== prev.checkOut)
      return `Đoạn này phải nhận phòng đúng ngày ${d(prev.checkOut)} (ngày đoạn trước trả phòng) để kỳ ở không bị đứt quãng — không kéo đổi ngày đoạn được. Muốn đổi ngày cả kỳ, vào trang chi tiết đơn.`;
    if (next && newCheckOut !== next.checkIn)
      return `Đoạn này phải trả phòng đúng ngày ${d(next.checkIn)} (ngày đoạn sau nhận phòng) để kỳ ở không bị đứt quãng — không kéo đổi ngày đoạn được. Muốn đổi ngày cả kỳ, vào trang chi tiết đơn.`;
    return null;
  };
  // Phong trong sap theo so phong, dung cho dropdown Room #
  const fittingRoomsFor = (b: Reservation, typeId: string) =>
    rooms.filter((rm) => roomFitsForType(b, rm, typeId)).sort((a, z) => a.number.localeCompare(z.number));
  // Loai phong + phong trong hieu luc cho form gan dang mo
  const assignEffType = assigningBooking ? (assignTypeId ?? assigningBooking.roomTypeId) : null;
  const assignFitting = assigningBooking && assignEffType ? fittingRoomsFor(assigningBooking, assignEffType) : [];

  // Don dang o sang loai khac: khong keo ca don (dem da o giu loai cu,
  // kieu Cloudbeds) — mo hop Tach ky o trang chi tiet, dien san ngay +
  // loai phong dich. Tra false neu tach khong duoc (da bao ly do).
  function openSplitFromCalendar(res: Reservation, splitDate: string, splitTypeId: string, splitRoomNumber?: string): boolean {
    if (isTrueChannelBooking(res)) {
      const typeErr = channelRoomTypeChangeError(res, splitTypeId);
      showToast(typeErr.error ?? `Đơn kênh không tách kỳ trong PMS được. Hãy sửa trên extranet OTA hoặc để khách sửa trên cổng khách của kênh, rồi kéo revision về PMS; giá lấy theo revision của kênh.`, "error");
      return false;
    }
    if (res.roomNumbers.length > 1) {
      showToast("Đơn nhiều phòng chưa tách kỳ được — mỗi phòng cần là 1 đơn riêng rồi tách từng đơn.", "error");
      return false;
    }
    if (splitDate <= res.checkIn || splitDate >= res.checkOut) {
      showToast("Ngày tách kỳ phải nằm giữa ngày nhận và ngày trả phòng của đoạn này — thả vào ngày ở giữa kỳ ở.", "error");
      return false;
    }
    // FREEZE2-20261217: mo thang Quick Edit tai Lich phong, doan moi
    // dinh san loai/phong/ngay chuyen — khong vong qua chi tiet nua.
    setQuickEditReadOnlyReason(undefined);
    setQuickEditInitialSplit({ roomTypeId: splitTypeId, roomNumber: splitRoomNumber, fromDate: splitDate });
    setQuickEditId(res.id);
    showToast(
      `Đơn đang ở: các đêm đã ở giữ ${typeName(res.roomTypeId)}, từ ${splitDate.split("-").reverse().join("/")} chuyển sang ${typeName(splitTypeId)} — kiểm tra rồi SAVE UPDATES.`,
      "success",
    );
    return true;
  }

  async function assignRoom(roomNumber: string) {
    const res = assigningBooking;
    if (!res) return;
    if (["checked_out", "cancelled", "no_show"].includes(res.status)) {
      showToast("Không gán phòng cho đơn đã trả phòng / đã huỷ / khách không đến.", "error");
      return;
    }
    const effType = assignTypeId ?? res.roomTypeId;
    const channelTypeErr = channelRoomTypeChangeError(res, effType); // CASE35FIX5-20261215
    if (!channelTypeErr.ok) { showToast(channelTypeErr.error ?? "Đơn kênh không đổi loại phòng trong PMS được.", "error"); return; }
    // SPLIT1: don dang o gan sang loai khac = tach ky, khong doi ca don.
    if (res.status === "in_house" && effType !== res.roomTypeId) {
      const earliest = todayStr > addDays(res.checkIn, 1) ? todayStr : addDays(res.checkIn, 1);
      openSplitFromCalendar(res, earliest, effType);
      return;
    }
    // CASE20FIX-20261213: kiem tra tren ton/phong moi nhat truoc khi gan.
    const fresh = await loadFreshAvailabilityData(HOTEL_ID, availData.checkInTime);
    if (!fresh.data) { showToast(`Không kiểm tra được tồn phòng mới nhất (${fresh.error ?? "lỗi tải dữ liệu"}) — chưa gán để tránh trùng phòng.`, "error"); return; }
    const freshRes = fresh.data.reservations.find((r) => r.id === res.id);
    if (!freshRes || freshRes.checkIn !== res.checkIn || freshRes.checkOut !== res.checkOut || freshRes.roomNumbers.join(",") !== res.roomNumbers.join(",")) {
      showToast("Đơn này vừa bị sửa/gán phòng ở tab/màn hình khác — tải lại Lịch phòng rồi gán lại.", "error"); return;
    }
    const check = validateAssign(fresh.data, freshRes, roomNumber, effType);
    if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
    const room = rooms.find((rm) => rm.number === roomNumber);
    if (!room) { showToast("Không tìm thấy phòng này.", "error"); return; }
    // Canh bao (khong chan): phong chua don xong hoac tam dong — de nguoi quyet
    if (["dirty", "in_progress"].includes(room.housekeepingStatus)) {
      if (!(await askConfirm(`Phòng ${roomNumber} chưa dọn xong (${HK_LABEL[room.housekeepingStatus] ?? room.housekeepingStatus}). Vẫn gán cho khách?`, "Gán phòng"))) return;
    }
    const oosBlk = stayDates(res.checkIn, res.checkOut).map((d) => roomBlockOn(blocks, roomNumber, d, "out_of_service")).find(Boolean);
    if (oosBlk && !(await askConfirm(`Phòng ${roomNumber} đang tạm đóng (${oosBlk.reason}) trong kỳ ở. Vẫn gán cho khách?`, "Gán phòng"))) return;
    // Doi loai phong (kieu Cloudbeds: gan sang loai khac thi don chuyen
    // sang loai do) — tinh lai gia theo goi chuan cua kenh + loai moi,
    // hoi truoc khi ap gia moi.
    let newTotal = res.totalAmount;
    let newPlanId = res.ratePlanId;
    let newNightlyRates: Record<string, number> | undefined;
    if (effType !== res.roomTypeId) {
      const newPlan = await choosePlanForTypeChange(res, effType);
      if (!newPlan) { showToast(`Kênh ${getChannelName(res.channelCode)} chưa có gói giá cho loại phòng này — không gán sang loại khác được.`, "error"); return; }
      const bd = priceBreakdown(newPlan, planObjs, res.checkIn, res.checkOut, res.adults ?? res.guests, res.children ?? 0, priceOverrides, basePeriods, currency);
      if (bd.unpriced.length > 0) {
        showToast(`Chưa có giá cho đêm ${bd.unpriced.join(", ")} ở loại phòng mới — nhập giá ở Lịch giá rồi gán lại.`, "error");
        return;
      }
      if (bd.grandTotal <= 0) { showToast("Tổng tiền mới bằng 0 — kiểm tra lại giá loại phòng mới.", "error"); return; }
      const stayErrNew = stayLengthError(restrictions, newPlan.id, res.checkIn, nightsBetween(res.checkIn, res.checkOut)) ?? arrivalError(restrictions, newPlan.id, res.checkIn) ?? departureError(restrictions, newPlan.id, res.checkOut);
      if (stayErrNew) { showToast(stayErrNew, "error"); return; }
      // CASE2FIX2-20261213: don kenh doi loai cung so dem giu tong tien kenh.
      const channelPreserved = channelSameNights(res, res.checkIn, res.checkOut);
      if (!channelPreserved && bd.grandTotal !== res.totalAmount) {
        const choice = await askPriceChoice(`Đổi sang loại phòng mới, tổng tiền đổi từ ${fmtPrice(res.totalAmount)} thành ${fmtPrice(bd.grandTotal)}.`, res.totalAmount, bd.grandTotal, res);
        if (!choice) return;
        if (choice === "charge") newTotal = bd.grandTotal;
      }
      newNightlyRates = channelPreserved ? channelPreservedNightlyRates(res, res.checkIn, res.checkOut, bd.perNight, bd.feesTotal) ?? nightlyForTotal(bd, newTotal) : nightlyForTotal(bd, newTotal);
      newPlanId = newPlan.id;
    }
    // Cap nhat co dieu kien (2 tab): don da bi tab khac doi ngay/trang thai/
    // loai/tong thi dung lai, khong ghi de theo so lieu cu tren lich nay.
    if (effType !== res.roomTypeId) {
      const { data: upd, error: updErr } = await supabase
        .from("reservations")
        .update({ room_type_id: effType, rate_plan_id: newPlanId, total_amount: newTotal, nightly_rates: newNightlyRates ?? null })
        .eq("id", res.id).eq("check_in", res.checkIn).eq("check_out", res.checkOut)
        .eq("status", res.status).eq("room_type_id", res.roomTypeId).eq("total_amount", res.totalAmount)
        .select("id");
      if (updErr) { showToast("Gán phòng không thành công: " + updErr.message, "error"); return; }
      if (!upd || upd.length === 0) {
        showToast("Đơn này vừa bị thay đổi ở tab/màn hình khác — tải lại Lịch phòng rồi gán lại để không ghi đè dữ liệu mới.", "error");
        return;
      }
    }
    const { error } = await supabase
      .from("reservation_rooms")
      .insert({ reservation_id: res.id, room_number: roomNumber });
    if (error) {
      if (effType !== res.roomTypeId)
        await supabase.from("reservations").update({ room_type_id: res.roomTypeId, rate_plan_id: res.ratePlanId || null, total_amount: res.totalAmount, nightly_rates: res.nightlyRates ?? null }).eq("id", res.id).eq("room_type_id", effType).eq("total_amount", newTotal);
      showToast("Gán phòng không thành công: " + error.message, "error");
      return;
    }
    setReservations((prev) =>
      prev.map((r) =>
        r.id === res.id ? { ...r, roomNumbers: [...r.roomNumbers, roomNumber], roomTypeId: effType, ratePlanId: newPlanId, totalAmount: newTotal, ...(newNightlyRates ? { nightlyRates: newNightlyRates } : {}) } : r
      )
    );
    setAssigningId(null);
    setPendingRoom(null);
    setSpotAnchor(null);
    setAssignTypeId(null);
    // Tu nhay sang don chua gan tiep theo trong panel (lam mot mach)
    const next = panelUnassigned.find((r) => r.id !== res.id);
    if (next) {
      setAssigningId(next.id);
      setAssignTypeId(next.roomTypeId);
      const first = fittingRoomsFor(next, next.roomTypeId).find((rm) => rm.number !== roomNumber);
      setPendingRoom(first ? first.number : null);
    }
    queueChannexDates(stayDates(res.checkIn, res.checkOut));
  }

  // Tu gan het: moi don chua gan nhan phong trong dau tien
  // ghep duoc (tinh tuan tu de 2 don khong gianh nhau 1 phong)
  async function autoAssignAll() {
    const taken = new Map<string, { checkIn: string; checkOut: string }[]>();
    for (const r of reservations) {
      // Don da tra phong thi phong duoc tinh la trong.
      if (["cancelled", "no_show", "checked_out"].includes(r.status)) continue;
      for (const n of r.roomNumbers) {
        const list = taken.get(n) ?? [];
        list.push({ checkIn: r.checkIn, checkOut: r.checkOut });
        taken.set(n, list);
      }
    }
    let done = 0;
    for (const b of panelUnassigned) {
      const room = rooms.find((rm) => {
        if (rm.roomTypeId !== b.roomTypeId) return false;
        // Tu gan chi chon phong sach + khong bi chan (phong ban/tam dong de nguoi quyet tay)
        // CASE18FIX-20261213: tu gan khong chon phong Ngung ban.
        if (["dirty", "in_progress", "out_of_order"].includes(rm.housekeepingStatus)) return false;
        for (let d = b.checkIn; d < b.checkOut; d = addDays(d, 1)) {
          if (roomBlockOn(blocks, rm.number, d, "out_of_order")) return false;
          if (roomBlockOn(blocks, rm.number, d, "out_of_service")) return false;
        }
        return !(taken.get(rm.number) ?? []).some((s) =>
          overlaps(b.checkIn, b.checkOut, s.checkIn, s.checkOut)
        );
      });
      if (!room) continue;
      const { error } = await supabase
        .from("reservation_rooms")
        .insert({ reservation_id: b.id, room_number: room.number });
      if (error) {
        showToast(`Gán phòng cho ${b.guestName} không thành công: ${error.message}`, "error");
        continue;
      }
      const list = taken.get(room.number) ?? [];
      list.push({ checkIn: b.checkIn, checkOut: b.checkOut });
      taken.set(room.number, list);
      done += 1;
      setReservations((prev) =>
        prev.map((r) =>
          r.id === b.id ? { ...r, roomNumbers: [...r.roomNumbers, room.number] } : r
        )
      );
      queueChannexDates(stayDates(b.checkIn, b.checkOut));
    }
    if (done === 0) showToast("Không có đơn nào gán được (hết phòng trống phù hợp).", "error");
    else if (done < panelUnassigned.length) showToast(`Đã tự gán ${done}/${panelUnassigned.length} đơn, còn lại không đủ phòng trống phù hợp.`, "error");
  }

  // ---------- khoa phong (LOCK1) ----------
  // Khoa la theo tung phong da gan (don + so phong): phong khoa thi
  // khong keo doi phong/ngay duoc; mo khoa truoc roi keo. Tu gan
  // (autoAssignAll) khong can chan vi no chi gan don chua co phong.
  const isLocked = (reservationId: string, roomNumber: string) =>
    lockedSet.has(`${reservationId}|${roomNumber}`);

  async function toggleLock(reservationId: string, roomNumber: string) {
    const key = `${reservationId}|${roomNumber}`;
    const next = !lockedSet.has(key);
    const { error } = await supabase
      .from("reservation_rooms")
      .update({ locked: next })
      .eq("reservation_id", reservationId)
      .eq("room_number", roomNumber);
    if (error) { showToast("Không lưu được trạng thái khoá: " + error.message, "error"); return; }
    setLockedSet((prev) => {
      const s = new Set(prev);
      if (next) s.add(key); else s.delete(key);
      return s;
    });
    showToast(next ? `Đã khoá phòng ${roomNumber}.` : `Đã mở khoá phòng ${roomNumber}.`, "success");
  }

  // ---------- drop logic (kieu Cloudbeds: keo doi phong/ngay) ----------
  async function handleDrop(roomNumber: string, dayIndex: number) {
    if (!dragging) return;
    const res = reservations.find((r) => r.id === dragging.reservationId);
    clearDrag();
    if (!res) return;

    // CASE27FIX2-20261214: don dang o keo sang phong khac CUNG loai la
    // doi phong, khong doi ngay — cot tha lech 1 ngay (thanh nua o) khong
    // duoc bien thanh keo ngay den ve qua khu. Khac loai van Tach ky duoi.
    const dropRoom0 = rooms.find((rm) => rm.number === roomNumber);
    const roomOnlyDrag = res.status === "in_house" && dragging.roomNumber !== null && dragging.roomNumber !== roomNumber && !!dropRoom0 && dropRoom0.roomTypeId === res.roomTypeId;
    const shift = dragging.roomNumber === null || roomOnlyDrag ? 0 : dayIndex - dragging.grabIndex;
    const newCheckIn = addDays(res.checkIn, shift);
    const newCheckOut = addDays(res.checkOut, shift);

    // Tha dung cho cu: khong co gi doi thi thoat luon (khong ghi lai, khong day Channex).
    if (dragging.roomNumber !== null && dragging.roomNumber === roomNumber && shift === 0) return;

    // Phong dang khoa thi khong keo duoc (doi phong hay doi ngay cung vay).
    if (dragging.roomNumber !== null && isLocked(res.id, dragging.roomNumber)) {
      showToast(`Phòng ${dragging.roomNumber} đang khoá — mở khoá trước rồi kéo.`, "error");
      return;
    }
    // SPLIT1 (kieu Cloudbeds): don dang o keo sang LOAI khac thi khong
    // keo ca don — dem da o giu loai cu, cac dem con lai tach sang loai
    // moi. Keo ngang toi ngay nao thi ngay do la ngay chuyen phong;
    // keo thang doc thi chuyen tu hom nay. Keo lui ngay van bi chan nhu cu.
    const dropRoom = rooms.find((rm) => rm.number === roomNumber);
    const channelTypeErr = dropRoom ? channelRoomTypeChangeError(res, dropRoom.roomTypeId) : null; // CASE35FIX5-20261215
    if (channelTypeErr && !channelTypeErr.ok) { showToast(channelTypeErr.error ?? "Đơn kênh không đổi loại phòng trong PMS được.", "error"); return; }
    if (res.status === "in_house" && dropRoom && dropRoom.roomTypeId !== res.roomTypeId) { // CASE27FIX2-20261214: keo lui sang loai khac cung Tach ky tu ngay som nhat
      const earliest = todayStr > addDays(res.checkIn, 1) ? todayStr : addDays(res.checkIn, 1);
      const dropDate = addDays(startDate, dayIndex);
      const splitDate = shift > 0 ? dropDate : earliest;
      if (splitDate < earliest) {
        showToast(
          `Ngày chuyển phòng ${dropDate.split("-").reverse().join("/")} đã qua / đã chốt — thả vào ngày từ ${earliest.split("-").reverse().join("/")} trở đi.`,
          "error",
        );
        return;
      }
      openSplitFromCalendar(res, splitDate, dropRoom.roomTypeId, roomNumber);
      return;
    }
    // Doan tach ky keo doi ngay pha noi ngay voi doan ke: chan o lich
    // (validateDrop cua core co the chua biet splitStayId).
    const segGuard = segmentDateGuard(res, newCheckIn, newCheckOut);
    if (segGuard) { showToast(segGuard, "error"); return; }
    // Kiem tra dung chung: don con keo duoc / ngay khong qua khu /
    // cung loai phong / khong phong hong / khong trung don khac.
    // CASE20FIX-20261213: kiem tra tren ton/phong moi nhat truoc khi tha.
    const fresh = await loadFreshAvailabilityData(HOTEL_ID, availData.checkInTime);
    if (!fresh.data) { showToast(`Không kiểm tra được tồn phòng mới nhất (${fresh.error ?? "lỗi tải dữ liệu"}) — chưa chuyển để tránh trùng phòng.`, "error"); return; }
    const freshRes = fresh.data.reservations.find((r) => r.id === res.id);
    if (!freshRes || freshRes.checkIn !== res.checkIn || freshRes.checkOut !== res.checkOut || freshRes.roomNumbers.join(",") !== res.roomNumbers.join(",")) {
      showToast("Đơn này vừa bị sửa/gán phòng ở tab/màn hình khác — tải lại Lịch phòng rồi kéo lại.", "error"); return;
    }
    const check = validateDrop(fresh.data, freshRes, roomNumber, newCheckIn, newCheckOut, todayStr, restrictions, dragging.roomNumber ?? undefined); // CASE15FIX-20261213
    if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
    if (check.warnings.length > 0 && !(await askConfirm(`${check.warnings.join("\n")}\nVẫn chuyển?`, "Chuyển phòng"))) return;

    // Doi ngay / doi loai: tinh lai gia roi hoi Override (giu gia cu)
    // hay + tien (ap gia moi), kieu Cloudbeds. Keo sang loai khac thi
    // tinh theo goi cua loai moi + ngay moi; chi doi ngay thi tinh
    // theo goi cu. Chua co gia thi khong keo duoc.
    let newTotal = res.totalAmount;
    let newPlanId = res.ratePlanId;
    let newType = res.roomTypeId;
    let newNightlyRates: Record<string, number> | undefined;
    const targetRoom = availData.rooms.find((rm) => rm.number === roomNumber);
    if (targetRoom && targetRoom.roomTypeId !== res.roomTypeId) {
      const newPlan = await choosePlanForTypeChange(res, targetRoom.roomTypeId);
      if (!newPlan) { showToast(`Kênh ${getChannelName(res.channelCode)} chưa có gói giá cho loại phòng này — không kéo sang loại khác được.`, "error"); return; }
      const bd = priceBreakdown(newPlan, planObjs, newCheckIn, newCheckOut, res.adults ?? res.guests, res.children ?? 0, priceOverrides, basePeriods, currency);
      if (bd.unpriced.length > 0) {
        showToast(`Chưa có giá cho đêm ${bd.unpriced.join(", ")} ở loại phòng mới — nhập giá ở Lịch giá rồi kéo lại.`, "error");
        return;
      }
      if (bd.grandTotal <= 0) { showToast("Tổng tiền mới bằng 0 — kiểm tra lại giá loại phòng mới.", "error"); return; }
      const stayErrNew = stayLengthError(restrictions, newPlan.id, newCheckIn, nightsBetween(newCheckIn, newCheckOut)) ?? arrivalError(restrictions, newPlan.id, newCheckIn) ?? departureError(restrictions, newPlan.id, newCheckOut);
      if (stayErrNew) { showToast(stayErrNew, "error"); return; }
      const channelPreserved = channelSameNights(res, newCheckIn, newCheckOut);
      if (!channelPreserved && bd.grandTotal !== res.totalAmount) {
        const choice = await askPriceChoice(`Kéo sang loại phòng mới, tổng tiền đổi từ ${fmtPrice(res.totalAmount)} thành ${fmtPrice(bd.grandTotal)}.`, res.totalAmount, bd.grandTotal, res);
        if (!choice) return;
        if (choice === "charge") newTotal = bd.grandTotal;
      }
      newNightlyRates = channelPreserved ? channelPreservedNightlyRates(res, newCheckIn, newCheckOut, bd.perNight, bd.feesTotal) ?? nightlyForTotal(bd, newTotal) : nightlyForTotal(bd, newTotal);
      newPlanId = newPlan.id;
      newType = targetRoom.roomTypeId;
    } else if (newCheckIn !== res.checkIn || newCheckOut !== res.checkOut) {
      // CASE2FIX2-20261213: keo doi ngay don kenh cung so dem giu tong
      // tien kenh, khong hoi Override/+tien, khong tinh gia goi PMS.
      if (channelSameNights(res, newCheckIn, newCheckOut)) {
        newNightlyRates = channelPreservedNightlyRates(res, newCheckIn, newCheckOut) ?? undefined;
      } else {
      const plan = planObjs.find((p) => p.id === res.ratePlanId);
      if (!plan) { showToast("Không tìm thấy gói giá của đơn này — không tính được tiền ngày mới.", "error"); return; }
      const bd = priceBreakdown(plan, planObjs, newCheckIn, newCheckOut, res.adults ?? res.guests, res.children ?? 0, priceOverrides, basePeriods, currency);
      if (bd.unpriced.length > 0) {
        showToast(`Chưa có giá cho đêm ${bd.unpriced.join(", ")} — nhập giá ở Lịch giá rồi kéo lại.`, "error");
        return;
      }
      if (bd.grandTotal <= 0) { showToast("Tổng tiền mới bằng 0 — kiểm tra lại giá các đêm mới.", "error"); return; }
      const stayErrDrag = stayLengthError(restrictions, plan.id, newCheckIn, nightsBetween(newCheckIn, newCheckOut));
      if (stayErrDrag) { showToast(stayErrDrag, "error"); return; }
      if (bd.grandTotal !== res.totalAmount) {
        const choice = await askPriceChoice(`Đổi ngày: tổng tiền đổi từ ${fmtPrice(res.totalAmount)} thành ${fmtPrice(bd.grandTotal)}.`, res.totalAmount, bd.grandTotal, res);
        if (!choice) return;
        if (choice === "charge") newTotal = bd.grandTotal;
      }
      newNightlyRates = nightlyForTotal(bd, newTotal);
      }
    }

    // Cap nhat co dieu kien (2 tab): ngay/trang thai/loai/tong da doi o
    // tab khac thi dung lai, khong keo de theo du lieu cu tren lich nay.
    const { data: updRows, error: e1 } = await supabase
      .from("reservations")
      .update({ check_in: newCheckIn, check_out: newCheckOut, total_amount: newTotal, ...(newNightlyRates ? { nightly_rates: newNightlyRates } : {}), ...(newType !== res.roomTypeId ? { room_type_id: newType, rate_plan_id: newPlanId } : {}) })
      .eq("id", res.id).eq("check_in", res.checkIn).eq("check_out", res.checkOut)
      .eq("status", res.status).eq("room_type_id", res.roomTypeId).eq("total_amount", res.totalAmount)
      .select("id");
    if (e1) { showToast("Lưu thay đổi không thành công: " + e1.message, "error"); return; }
    if (!updRows || updRows.length === 0) {
      showToast("Đơn này vừa bị thay đổi ở tab/màn hình khác — tải lại Lịch phòng rồi kéo lại để không ghi đè dữ liệu mới.", "error");
      return;
    }
    // Ghi phong: neu buoc nay loi sau khi da doi ngay o tren thi tra
    // ngay ve cu, de don khong do dang (ngay moi - phong cu).
    let roomErr: { message: string } | null = null;
    let roomErrLabel = "";
    if (dragging.roomNumber === null) {
      const { error: e2 } = await supabase
        .from("reservation_rooms")
        .insert({ reservation_id: res.id, room_number: roomNumber });
      if (e2) { roomErr = e2; roomErrLabel = "Gán phòng"; }
    } else if (dragging.roomNumber !== roomNumber) {
      const { data: roomRows, error: e2 } = await supabase
        .from("reservation_rooms")
        .update({ room_number: roomNumber })
        .eq("reservation_id", res.id)
        .eq("room_number", dragging.roomNumber)
        .select("reservation_id");
      if (e2) { roomErr = e2; roomErrLabel = "Đổi phòng"; }
      else if (!roomRows || roomRows.length === 0) {
        roomErr = { message: "phòng của đơn vừa bị thay đổi ở tab/màn hình khác" };
        roomErrLabel = "Đổi phòng";
      }
    }
    if (roomErr) {
      await supabase
        .from("reservations")
        .update({ check_in: res.checkIn, check_out: res.checkOut, total_amount: res.totalAmount, room_type_id: res.roomTypeId, rate_plan_id: res.ratePlanId || null, nightly_rates: res.nightlyRates ?? null })
        .eq("id", res.id).eq("check_in", newCheckIn).eq("check_out", newCheckOut)
        .eq("room_type_id", newType).eq("total_amount", newTotal);
      showToast(`${roomErrLabel} không thành công: ${roomErr.message} — đã giữ nguyên ngày cũ.`, "error");
      return;
    }

    setReservations((prev) =>
      prev.map((r) => {
        if (r.id !== res.id) return r;
        const roomNumbers =
          dragging.roomNumber === null
            ? [...r.roomNumbers, roomNumber]
            : r.roomNumbers.map((n) => (n === dragging.roomNumber ? roomNumber : n));
        return { ...r, roomNumbers, checkIn: newCheckIn, checkOut: newCheckOut, totalAmount: newTotal, roomTypeId: newType, ratePlanId: newPlanId, ...(newNightlyRates ? { nightlyRates: newNightlyRates } : {}) };
      })
    );
    queueChannexDates([...stayDates(res.checkIn, res.checkOut), ...stayDates(newCheckIn, newCheckOut)]);
  }

  async function setStatus(id: string, status: Reservation["status"], earlyChoice?: EarlyCheckoutChoice): Promise<boolean> {
    const r = reservations.find((x) => x.id === id);
    if (!r) return false;
    // Chay qua bo kiem tra dung chung truoc khi doi trang thai
    // (giong trang Dat phong): nhan phong chan khi chua gan phong,
    // phong hong hoac phong chua don; tra phong chan khi con no;
    // huy chi don cho / da xac nhan.
    // Doan tach ky: doan sau khong nhan phong som o popup lich (chi qua
    // Chuyen phong o chi tiet); huy/khong den 1 doan lam ket tien da chia
    // sang doan do nen cung phai xu ly o chi tiet, khong huy le o day.
    const segs = r.splitStayId ? activeSegmentsOf(r, reservations) : [];
    if (segs.length > 1 && status === "in_house" && !isFirstSegment(r, reservations)) {
      showToast("Đây là đoạn sau của kỳ tách — khách chuyển sang đoạn này bằng nút Chuyển phòng ở trang chi tiết đơn, không nhận phòng sớm ở Lịch phòng.", "error");
      return false;
    }
    if (segs.length > 1 && (status === "cancelled" || status === "no_show")) {
      showToast("Đơn thuộc kỳ tách đoạn — không huỷ / đánh dấu không đến riêng 1 đoạn ở Lịch phòng vì tiền đã chia giữa các đoạn sẽ bị kẹt. Vào trang chi tiết đơn để xử lý cả kỳ.", "error");
      return false;
    }
    if (segs.length > 1 && status === "confirmed" && !isFirstSegment(r, reservations)) {
      showToast("Đây là đoạn sau của kỳ tách — duyệt đoạn đầu ở trang chi tiết đơn để cả kỳ cùng được xác nhận.", "error");
      return false;
    }
    if (status === "in_house") {
      const check = canCheckIn(availData, r);
      if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return false; }
      if (check.warnings.length > 0 && !(await askConfirm(`Cảnh báo nhận phòng:\n${check.warnings.join("\n")}\n\nNhân viên xác nhận cho khách nhận phòng?`, "Xác nhận nhận phòng"))) return false;
    } else if (status === "checked_out") {
      const splitBlock = splitCheckOutBlock(r, reservations, folioItems, currency);
      if (splitBlock) { showToast(splitBlock, "error"); return false; }
      const early = earlyCheckoutInfo(r, todayStr, currency);
      if (early && !earlyChoice) { setEarlyReq({ reservation: r, info: early, extrasDue: adjustedExtrasDue(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id), Math.max(1, nightsBetween(r.checkIn, early.actualCheckOut)), currency), extrasDueKeep: folioExtrasTotal(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id)) + folioServiceVatTotal(withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id)), onChoose: (c) => void setStatus(id, status, c) }); return false; }
      const ownItems = withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === r.id), r.id);
      const extrasDue = early && earlyChoice === "shorten" ? adjustedExtrasDue(ownItems, Math.max(1, nightsBetween(r.checkIn, early.actualCheckOut)), currency) : folioExtrasTotal(ownItems) + folioServiceVatTotal(ownItems);
      const check = await validateFreshCheckout(HOTEL_ID, r.id, early && earlyChoice === "shorten" ? { shorten: early } : undefined);
      if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return false; }
      const lateWarnings = lateCheckoutWarnings(r, latePolicy, reservations, new Date(), currency); const allWarnings = [...check.warnings, ...lateWarnings]; if (allWarnings.length > 0 && !(await askConfirm(`Cảnh báo trả phòng:\n${allWarnings.join("\n")}\n\nNhân viên xác nhận cho khách trả phòng?`, "Xác nhận trả phòng"))) return false;
    } else if (status === "cancelled") {
      const check = canCancel(r);
      if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return false; }
      if (!(await askConfirm(`Huỷ đơn ${r.id} của ${r.guestName}?${channelCancelWarning(r)}`, "Huỷ đơn"))) return false;
    } else if (status === "no_show") {
      if (r.status !== "confirmed") { showToast("Chỉ đánh dấu không đến cho đơn đã xác nhận.", "error"); return false; }
      if (!(await askConfirm(`Đánh dấu khách không đến cho đơn ${r.id} của ${r.guestName}?${channelNoShowWarning(r)}`, "Đánh dấu không đến"))) return false;
    }
    const early = status === "checked_out" ? earlyCheckoutInfo(r, todayStr, currency) : null;
    const shorten = !!(early && earlyChoice === "shorten");
    const keepMoney = !!(early && !early.isChannel && earlyChoice === "keep"); // CASE24FIX-20261213
    const directEarly = !!(early && !early.isChannel);
    let retained: Awaited<ReturnType<typeof insertRetainedEarlyCheckoutLines>> | null = null;
    if (keepMoney) {
      retained = await insertRetainedEarlyCheckoutLines(HOTEL_ID, ACCOUNT_ID, r, early!, currency);
      if (retained.error) { showToast("Chưa ghi được doanh thu phòng đêm chưa ở nên chưa trả phòng: " + retained.error, "error"); return false; }
    } else if (shorten) {
      const del = await deleteRetainedEarlyCheckoutLines(id, early!);
      if (del.error) { showToast("Chưa gỡ được dòng giữ tiền cũ nên chưa trả phòng: " + del.error, "error"); return false; }
    }
    const actualCheckOutDate = status === "checked_out" ? (early?.actualCheckOut ?? todayStr) : undefined; // CASE29FIX-20261214
    const assignmentSync = status === "checked_out" ? await syncAssignmentCheckout(r, actualCheckOutDate!) : null;
    if (assignmentSync?.error) { if (retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds); showToast("Chưa đồng bộ được ngày kết thúc phòng đã gán nên chưa trả phòng: " + assignmentSync.error, "error"); return false; }
    const { data: updRows, error } = await supabase.from("reservations").update(shorten || keepMoney ? { status, check_out: early!.actualCheckOut, total_amount: early!.newTotal, nightly_rates: early!.trimmedNightlyRates, actual_check_out_date: actualCheckOutDate, early_checkout: true } : directEarly ? { status, check_out: early!.actualCheckOut, actual_check_out_date: actualCheckOutDate, early_checkout: true } : status === "checked_out" ? { status, actual_check_out_date: actualCheckOutDate, early_checkout: !!early } : { status })
      .eq("id", id).eq("status", r.status).eq("check_in", r.checkIn).eq("check_out", r.checkOut)
      .select("id");
    if (error) { await assignmentSync?.rollback(); if (retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds); showToast("Lưu trạng thái không thành công: " + error.message, "error"); return false; }
    if (!updRows || updRows.length === 0) {
      await assignmentSync?.rollback();
      if (retained) await rollbackRetainedEarlyCheckoutLines(retained.insertedIds);
      showToast("Đơn này vừa bị thay đổi ở tab/màn hình khác — tải lại Lịch phòng rồi thao tác lại để không ghi đè dữ liệu mới.", "error");
      return false;
    }
    if (retained) setFolioItems((prev) => [...prev.filter((f) => !retained!.items.some((x) => x.id === f.id)), ...retained!.items]);
    if (shorten) setFolioItems((prev) => prev.filter((f) => !isRetainedEarlyCheckoutItem(f, id)));
    if (shorten) { const svc = await applyShortenServiceAdjustment(HOTEL_ID, ACCOUNT_ID, id, r.guestName, Math.max(1, nightsBetween(r.checkIn, early!.actualCheckOut)), currency); if (svc.error) showToast("Đã trả phòng nhưng chưa rút ngắn được dịch vụ theo đêm: " + svc.error, "error"); else setFolioItems((prev) => adjustedServiceItems(prev.filter((f) => f.reservationId === id), Math.max(1, nightsBetween(r.checkIn, early!.actualCheckOut)), currency).concat(prev.filter((f) => f.reservationId !== id))); }
    setReservations((prev) => prev.map((x) => (x.id === id ? { ...x, status, ...(status === "checked_out" ? { actualCheckOutDate, earlyCheckout: !!early } : {}), // CASE29FIX-20261214
       ...(shorten || keepMoney ? { checkOut: early!.actualCheckOut, totalAmount: early!.newTotal, nightlyRates: early!.trimmedNightlyRates, extrasTotal: (x.extrasTotal ?? 0) + (keepMoney && !folioItems.some((f) => isRetainedEarlyCheckoutItem(f, id)) ? early!.retainedTotal : 0) } : directEarly ? { checkOut: early!.actualCheckOut } : {}) } : x)));
    // Ghi log doi trang thai don (AUDIT): huy / nhan / tra phong / khong den.
    const logAction = status === "cancelled" ? "booking_cancelled" : status === "in_house" ? "booking_checked_in" : status === "checked_out" ? "booking_checked_out" : "booking_updated";
    const logLabel = status === "cancelled" ? "Huỷ đơn" : status === "in_house" ? "Nhận phòng" : status === "checked_out" ? "Trả phòng" : status === "no_show" ? "Đánh dấu không đến" : "Đổi trạng thái";
    const dShort = (d: string) => d.split("-").reverse().join("/");
    writeAuditLog({
      hotelId: HOTEL_ID,
      accountId: ACCOUNT_ID,
      action: logAction,
      entityType: "reservation",
      entityId: id,
      summary: `${logLabel} ${r.guestName} · ${dShort(r.checkIn)} → ${dShort(r.checkOut)}${r.roomNumbers.length > 0 ? ` · phòng ${r.roomNumbers.join(", ")}` : ""}`,
      details: { reservationId: id, guestName: r.guestName, checkIn: r.checkIn, checkOut: directEarly ? early!.actualCheckOut : r.checkOut, oldCheckOut: r.checkOut, earlyCheckout: !!early, earlyChoice: earlyChoice ?? null, roomNumbers: r.roomNumbers, oldStatus: r.status, newStatus: status, totalAmount: r.totalAmount, roomTotalAmount: shorten || keepMoney ? early!.newTotal : r.totalAmount, retainedTotal: keepMoney ? early!.retainedTotal : 0, oldTotalAmount: r.totalAmount },
    });
    // Huy don thi dong popup + thanh booking bien khoi lich ngay
    if (status === "cancelled") closePopup();
    queueChannexDates(stayDates(r.checkIn, r.checkOut));
    // Tra phong xong: phong dang Sach tu chuyen Chua don. Doi ket qua va
    // bao ngay neu khong chuyen duoc (truoc day loi bi nuot lang).
    if (status === "checked_out") {
      const hk = await markRoomsDirtyAfterCheckout(HOTEL_ID, r.roomNumbers);
      if (hk.error) showToast(`Đã trả phòng nhưng chưa chuyển phòng ${r.roomNumbers.join(", ")} sang Chưa dọn: ${hk.error} — chạy file SQL 22 trong Supabase rồi đổi tay ở trang Buồng phòng.`, "error");
      else if (r.roomNumbers.length > 0 && hk.flipped === 0 && r.roomNumbers.some((n) => rooms.find((rm) => rm.number === n)?.housekeepingStatus === "clean")) showToast(`Đã trả phòng nhưng phòng ${r.roomNumbers.join(", ")} vẫn đang Sạch — kiểm tra lại ở trang Buồng phòng.`, "error");
    }
    return true;
  }

  // ---------- go phong da gan (SPLITICON2, Cloudbeds "Un-assign room") ----------
  // Chi truoc khi khach den va phong chua khoa. Don kenh chi go so phong
  // vat ly trong PMS; loai phong/ngay/tien tren kenh khong doi.
  async function unassignRoom(id: string) {
    const r = reservations.find((x) => x.id === id);
    if (!r || r.roomNumbers.length === 0) return;
    if (r.status === "in_house") { showToast("Khách đang ở phòng này — muốn đổi phòng thì kéo sang phòng khác/Tách kỳ, không gỡ trống phòng.", "error"); return; }
    if (r.status !== "pending" && r.status !== "confirmed") { showToast("Đơn đã kết thúc — giữ số phòng làm lịch sử, không gỡ nữa.", "error"); return; }
    const locked = r.roomNumbers.filter((n) => isLocked(r.id, n));
    if (locked.length > 0) { showToast(`Phòng ${locked.join(", ")} đang khoá — mở khoá trước rồi mới gỡ phòng được.`, "error"); return; }
    const roomsLabel = r.roomNumbers.join(", ");
    const channelNote = isTrueChannelBooking(r)
      ? " Đơn kênh chỉ gỡ số phòng vật lý trong PMS, không đổi loại phòng/ngày/tiền trên kênh; gán lại phòng cùng loại trước khi nhận phòng."
      : " Phải gán lại phòng trước khi nhận phòng.";
    if (!(await askConfirm(`Gỡ phòng ${roomsLabel} khỏi đơn ${r.id} của ${r.guestName}? Đơn vẫn giữ loại phòng, ngày và tiền; chỉ bỏ số phòng vật lý.${channelNote}`, "Gỡ phòng"))) return;
    const [{ data: fresh, error: freshErr }, { data: freshRooms, error: roomsErr }] = await Promise.all([
      supabase.from("reservations").select("status, check_in, check_out").eq("id", id).maybeSingle(),
      supabase.from("reservation_rooms").select("room_number, locked").eq("reservation_id", id),
    ]);
    const freshNumbers = (freshRooms ?? []).map((x) => x.room_number).sort();
    if (freshErr || roomsErr || !fresh || fresh.status !== r.status || fresh.check_in !== r.checkIn || fresh.check_out !== r.checkOut
      || freshNumbers.join(",") !== [...r.roomNumbers].sort().join(",") || (freshRooms ?? []).some((x) => x.locked)) {
      showToast("Đơn/phòng này vừa bị thay đổi hoặc vừa được khoá ở tab/màn hình khác — tải lại Lịch phòng rồi gỡ phòng lại.", "error");
      return;
    }
    const { data: deleted, error } = await supabase.from("reservation_rooms").delete().eq("reservation_id", id).select("room_number");
    if (error) { showToast("Gỡ phòng không thành công: " + error.message, "error"); return; }
    if (!deleted || deleted.length !== r.roomNumbers.length) {
      showToast("Gỡ phòng chưa trọn — tải lại Lịch phòng để đối chiếu số phòng còn gán.", "error");
      return;
    }
    setReservations((prev) => prev.map((x) => (x.id === id ? { ...x, roomNumbers: [] } : x)));
    setLockedSet((prev) => {
      const next = new Set(prev);
      for (const n of r.roomNumbers) next.delete(`${id}|${n}`);
      return next;
    });
    writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "booking_updated", entityType: "reservation", entityId: id,
      summary: `Gỡ phòng ${roomsLabel} khỏi đơn ${r.guestName} · ${r.checkIn.split("-").reverse().join("/")} → ${r.checkOut.split("-").reverse().join("/")}`,
      details: { reservationId: id, guestName: r.guestName, unassignedRooms: r.roomNumbers, status: r.status, channelBooking: isTrueChannelBooking(r) },
    });
    showToast(`Đã gỡ phòng ${roomsLabel}. Đơn đang chưa gán phòng — gán lại trước khi nhận phòng.`, "success");
  }

  // ---------- derived display data ----------
  const groups = useMemo(() => {
    const order: string[] = [];
    for (const r of rooms) if (!order.includes(r.roomTypeId)) order.push(r.roomTypeId);
    return order.map((tid) => ({
      typeId: tid,
      name: typeName(tid),
      rooms: rooms.filter((r) => r.roomTypeId === tid),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rooms, typeNames]);

  const activeRes = useMemo(
    () => reservations.filter((r) => !["cancelled", "no_show", "checked_out"].includes(r.status)),
    [reservations]
  );

  // rooms left per type per visible day (shared pool logic —
  // same formula as the rates grid and Channex compute)
  const availabilityByType = useMemo(() => {
    const map: Record<string, ReturnType<typeof availabilityBreakdown>[]> = {};
    for (const g of groups) map[g.typeId] = days.map((day) => availabilityBreakdown(availData, g.typeId, day));
    return map;
  }, [groups, days, availData]);
  const leftByType = useMemo(() => Object.fromEntries(Object.entries(availabilityByType).map(([id, rows]) => [id, rows.map((x) => x.left)])), [availabilityByType]);
  const overbookedCells = useMemo(() => groups.flatMap((g) => days.map((day, i) => ({ typeName: g.name, day, detail: availabilityByType[g.typeId]?.[i] })).filter((x) => (x.detail?.overbooked ?? 0) > 0)), [groups, days, availabilityByType]);

  // Dong ban theo loai phong + ngay (tu inventory_blocks) — chi de HIEN tren luoi,
  // khong doi cach tinh phong trong (le tan van ban truc tiep duoc).
  const stopSellByType = useMemo(() => {
    const map: Record<string, Record<string, InventoryBlock[]>> = {};
    for (const g of groups) {
      for (const d of days) {
        const bl = invBlocks.filter((b) => b.roomTypeId === g.typeId && b.from <= d && d <= b.to);
        if (bl.length > 0) {
          if (!map[g.typeId]) map[g.typeId] = {};
          map[g.typeId][d] = bl;
        }
      }
    }
    return map;
  }, [groups, days, invBlocks]);

  // STOPSYN1-20261219: dong ban THEO GOI (rate_prices.stop_sell) theo loai + ngay,
  // gom ten kenh cua cac goi dang dong — hien chung dong Ngung ban voi dong theo kenh.
  const planStopByType = useMemo(() => {
    const map: Record<string, Record<string, string[]>> = {};
    for (const p of planObjs) {
      for (const d of days) {
        if (!restrictions[`${p.id}|${d}`]?.stopSell) continue;
        if (!map[p.roomTypeId]) map[p.roomTypeId] = {};
        const list = map[p.roomTypeId][d] ?? (map[p.roomTypeId][d] = []);
        const name = getChannelName(p.channelCode);
        if (!list.includes(name)) list.push(name);
      }
    }
    return map;
  }, [planObjs, restrictions, days]);

  // occupancy % per visible day (whole hotel)
  const occByDay = useMemo(
    () =>
      days.map((day) => {
        if (rooms.length === 0) return 0;
        let sold = 0;
        const counted = new Set<string>();
        for (const r of activeRes) {
          if (!(r.checkIn <= day && day < r.checkOut)) continue;
          if (r.roomNumbers.length > 0) {
            for (const n of r.roomNumbers) if (!counted.has(n)) { counted.add(n); sold++; }
          } else sold += 1;
        }
        return Math.min(100, Math.round((sold / rooms.length) * 100));
      }),
    [days, activeRes, rooms]
  );

  const monthRuns = useMemo(() => {
    const runs: { label: string; span: number }[] = [];
    for (const d of days) {
      const dt = new Date(d + "T00:00:00");
      const label = `THÁNG ${dt.getMonth() + 1} ${dt.getFullYear()}`;
      const last = runs[runs.length - 1];
      if (last && last.label === label) last.span++;
      else runs.push({ label, span: 1 });
    }
    return runs;
  }, [days]);

  const fmtPrice = (v?: number) => (v == null ? "" : formatMoneyExact(v, currency)); // CURR3-20261218

  // Nhom hien tren lich (loc theo dropdown All Room Types)
  const gridGroups = typeFilter ? groups.filter((g) => g.typeId === typeFilter) : groups;
  // O ngay kieu Cloudbeds: vien so don chua gan / thu + ngay / % cong suat
  // (dung chung cho dau lich va cuoi lich; keyPrefix tranh trung key)
  const dayHeaderCell = (d: string, i: number, keyPrefix: string) => {
    const dt = new Date(d + "T00:00:00");
    const unCount = unassignedByDay[d] ?? 0;
    return (
      <div
        key={`${keyPrefix}${d}`}
        onClick={() => {
          const next = assignDate === d ? null : d;
          setAssignDate(next);
          setCalMonth(null);
          if (next) setPanelOpen(true);
        }}
        title={unCount > 0 ? `Xem ${unCount} đơn chưa gán đến ngày ${d}` : "Không có đơn chưa gán đến ngày này"}
        className={`flex h-18 cursor-pointer flex-col items-center justify-center border-b border-l border-[var(--nui-bg)] px-1 text-center ${d === assignDate ? "bg-warning-soft" : d === todayStr ? "bg-success-soft" : "bg-surface"}`}
      >
        <div className={`mx-auto w-fit rounded-full px-2 py-0.5 text-[10px] font-bold ${unCount > 0 ? "bg-primary text-white" : "bg-line text-muted"}`}>
          {unCount}
        </div>
        <div className="text-sm font-bold text-ink">
          {WEEKDAYS[dt.getDay()]} {dt.getDate()}
        </div>
        <div className="text-[10px] text-muted">{occByDay[i]}%</div>
      </div>
    );
  };

  // ---------- render ----------
  return (
    <div className="relative">
      {dbError && <p className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Lỗi cơ sở dữ liệu: {dbError}</p>}
      {overbookedCells.length > 0 && (
        <div className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          <b>Bán lố trong khung lịch:</b> {overbookedCells.slice(0, 4).map((x) => `${x.typeName} ${x.day.split("-").reverse().join("/")} thừa ${x.detail?.overbooked} đơn (bán được ${x.detail?.sellable}, đã gán ${x.detail?.assignedUsed}, chưa gán ${x.detail?.unassignedUsed}${x.detail?.held ? `, giữ phòng ${x.detail.held}` : ""})`).join(" · ")}
          {overbookedCells.length > 4 ? ` · còn ${overbookedCells.length - 4} ô nữa` : ""}. Đơn Channex chưa gán vẫn giữ tồn nên số âm là thừa đơn thật; Channex nhận tồn 0 và PMS chặn bán thêm. Gán phòng nếu còn phòng thật, hoặc huỷ/xử lí đơn trùng trên kênh rồi kéo revision về.
        </div>
      )}

      {/* Khung lich kieu Cloudbeds: thanh cong cu nam tren 3 hang dau cua luoi */}
      <div className="bg-surface">
      {/* Unassigned strip: da chuyen xuong panel Assignments ben trai */}

      {/* assignment-mode banner: da chuyen vao panel Assignments ben trai */}

      {/* popup nho tai o vua bam: ngay o + Assign / Go to Reservation */}
      {assigningBooking && pendingRoom && !selected && spotAnchor && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => { setPendingRoom(null); setSpotAnchor(null); }} />
          <div
            className="fixed z-50 w-[260px] overflow-hidden rounded-xl bg-surface shadow-2xl"
            style={{
              left: Math.min(Math.max(spotAnchor.x - 40, 8), Math.max((typeof window !== "undefined" ? window.innerWidth : 1200) - 268, 8)),
              top: spotAnchor.y + 162 > (typeof window !== "undefined" ? window.innerHeight : 800) ? Math.max(spotAnchor.y - 162, 8) : spotAnchor.y + 12,
            }}
          >
            <div className="flex items-center justify-between bg-[#4aa8de] px-3 py-2 text-sm font-semibold text-white">
              <span>{fmtStayDay(assigningBooking.checkIn)} – {fmtStayDay(assigningBooking.checkOut)}</span>
              <button onClick={() => { setPendingRoom(null); setSpotAnchor(null); }} className="rounded-full px-1.5 leading-none hover:bg-surface/20">✕</button>
            </div>
            <div className="p-2 text-sm">
              <button onClick={() => assignRoom(pendingRoom)} className="block w-full rounded-lg px-3 py-2 text-left font-medium text-ink hover:bg-primary-soft">› Assign</button>
              <button onClick={() => { setSelectedId(assigningBooking.id); setPopupAnchor(spotAnchor); }} className="block w-full rounded-lg px-3 py-2 text-left font-medium text-ink hover:bg-primary-soft">› Go to Reservation</button>
            </div>
          </div>
        </>
      )}

      {/* Block-a-room form (mo bang muc Chan phong trong menu + xanh) */}
      {showBlockForm && (
        <div
          key={editingBlock ? editingBlock.id : "new"}
          ref={blockFormRef}
          className="cb-card page-enter mb-4 flex flex-wrap items-end gap-3 p-4 text-sm text-ink ring-2 ring-primary"
        >
          <div className="flex w-full items-center justify-between">
            <span className="text-base font-bold text-primary">{editingBlock ? `Sửa chặn phòng ${editingBlock.roomNumber}` : "Chặn phòng mới"}</span>
            <button onClick={() => { setShowBlockForm(false); setEditingBlock(null); }} className="cb-btn-ghost px-3 py-1.5 text-sm">Huỷ</button>
          </div>
          <label>
            Phòng
            <select value={bfRoom} onChange={(e) => setBfRoom(e.target.value)} className="ml-2 rounded-lg border border-line px-2 py-2">
              <option value="">— Chọn phòng —</option>
              {rooms.map((r) => (
                <option key={r.number} value={r.number}>{r.number} — {typeName(r.roomTypeId)}</option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-2">
            <span className="text-sm">Từ đêm → đến đêm (tính cả đêm này)</span>
            <DateRangePicker from={bfFrom} to={bfTo} onChange={(f, t) => { setBfFrom(f); setBfTo(t); }} />
          </div>
          <label>
            Loại chặn
            <select value={bfKind} onChange={(e) => setBfKind(e.target.value as RoomBlock["kind"])} className="ml-2 rounded-lg border border-line px-2 py-2">
              <option value="out_of_order">Phòng hỏng — trừ khỏi phòng bán được</option>
              <option value="out_of_service">Tạm đóng — vẫn tính trong tồn, chỉ đánh dấu</option>
            </select>
          </label>
          <label>
            Lý do
            <input value={bfReason} onChange={(e) => setBfReason(e.target.value)} className="ml-2 rounded-lg border border-line px-2 py-2" placeholder="VD: Sửa điều hoà" />
          </label>
          <button onClick={saveBlock} className="cb-btn-primary px-4 py-2 text-sm">{editingBlock ? "Lưu sửa" : "Thêm chặn"}</button>
        </div>
      )}

      {showHoldForm && (
        <div
          ref={holdFormRef}
          className="cb-card page-enter mb-4 flex flex-wrap items-end gap-3 p-4 text-sm text-ink ring-2 ring-warning"
        >
          <div className="flex w-full items-center justify-between">
            <span className="text-base font-bold text-warning">Giữ phòng tạm — chỉ chặn trong PMS, không đẩy lên kênh</span>
            <button onClick={() => setShowHoldForm(false)} className="cb-btn-ghost px-3 py-1.5 text-sm">Huỷ</button>
          </div>
          <label>
            Phòng
            <select value={hfRoom} onChange={(e) => setHfRoom(e.target.value)} className="ml-2 rounded-lg border border-line px-2 py-2">
              <option value="">— Chọn phòng —</option>
              {rooms.map((r) => (
                <option key={r.number} value={r.number}>{r.number} — {typeName(r.roomTypeId)}</option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-2">
            <span className="text-sm">Từ đêm → đến đêm (tính cả đêm này)</span>
            <DateRangePicker from={hfFrom} to={hfTo} onChange={(f, t) => { setHfFrom(f); setHfTo(t); }} />
          </div>
          <label>
            Tên khách
            <input value={hfGuest} onChange={(e) => setHfGuest(e.target.value)} className="ml-2 rounded-lg border border-line px-2 py-2" placeholder="VD: Anh Tuấn" />
          </label>
          <label>
            SĐT
            <input value={hfPhone} onChange={(e) => setHfPhone(e.target.value)} className="ml-2 rounded-lg border border-line px-2 py-2" placeholder="VD: 090..." />
          </label>
          <label>
            Giữ đến
            <select value={hfHours} onChange={(e) => setHfHours(Number(e.target.value))} className="ml-2 rounded-lg border border-line px-2 py-2">
              <option value={4}>4 giờ nữa</option>
              <option value={8}>8 giờ nữa</option>
              <option value={12}>12 giờ nữa</option>
              <option value={24}>24 giờ nữa</option>
            </select>
          </label>
          <label>
            Lý do
            <input value={hfReason} onChange={(e) => setHfReason(e.target.value)} className="ml-2 rounded-lg border border-line px-2 py-2" placeholder="VD: Để khách hỏi vợ đã" />
          </label>
          <button onClick={saveHold} className="cb-btn-primary px-4 py-2 text-sm">Giữ phòng</button>
        </div>
      )}

      {/* ===== assignments layout: panel trai + lich ===== */}
      <div className="flex items-start gap-0">
        {/* panel don chua xep phong (truot ngang khi bat/tat) */}
        <aside className={`sticky top-4 shrink-0 overflow-hidden border-line bg-surface transition-all duration-300 ease-in-out ${panelOpen ? "w-[200px] border-r" : "w-0 border-r-0"}`}>
          <div className="max-h-[calc(100vh-2rem)] w-[200px] overflow-y-auto p-3">
          <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
            <h3 className="text-sm font-bold uppercase tracking-wide text-ink">Đơn chưa xếp phòng</h3>
            <button onClick={() => { setPanelOpen(false); setCalOpen(false); }} title="Thu panel" className="shrink-0 rounded-md px-1.5 text-sm font-bold text-muted hover:bg-[var(--nui-bg)]">«</button>
          </div>
          {/* O chon ngay: nut ngay + lich mini popup (fixed de khong bi panel cuon cat) */}
          <div className="mt-2">
            <button
              ref={dateBtnRef}
              onClick={() => {
                if (!calOpen) {
                  const r = dateBtnRef.current?.getBoundingClientRect();
                  if (r) setCalAnchor({ top: r.bottom + 4, left: r.left, width: r.width });
                }
                setCalOpen(!calOpen);
              }}
              className="flex w-full items-center justify-between border-b border-line bg-surface px-0 py-2.5 text-sm font-medium text-ink">
              <span className="flex items-center gap-1.5"><IconCalendar className="h-4 w-4" /> {assignDate ? `${assignDate.slice(8, 10)}/${assignDate.slice(5, 7)}/${assignDate.slice(0, 4)}` : "Tất cả ngày"}</span>
              <span className="flex items-center gap-1">
                {assignDate && <span onClick={(e) => { e.stopPropagation(); setAssignDate(null); setCalOpen(false); }} title="Xem tất cả ngày" className="rounded-full px-1 text-muted hover:bg-[var(--nui-bg)] hover:text-ink">✕</span>}
                <span className="text-muted">▾</span>
              </span>
            </button>
            {calOpen && calAnchor && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setCalOpen(false)} />
                <div className="fixed z-50 rounded-xl border border-line bg-surface p-3 shadow-xl" style={{ top: calAnchor.top, left: calAnchor.left, width: calAnchor.width }}>
                  <div className="flex items-center justify-between">
                    <button onClick={() => setCalMonth(addMonths(effMonth, -1))} className="rounded-md px-2 py-1 font-bold text-muted hover:bg-[var(--nui-bg)]">‹</button>
                    <span className="text-sm font-bold text-ink">Tháng {Number(effMonth.slice(5, 7))} · {effMonth.slice(0, 4)}</span>
                    <button onClick={() => setCalMonth(addMonths(effMonth, 1))} className="rounded-md px-2 py-1 font-bold text-muted hover:bg-[var(--nui-bg)]">›</button>
                  </div>
                  <div className="mt-2 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted">
                    {["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((w) => <div key={w}>{w}</div>)}
                  </div>
                  <div className="mt-1 grid grid-cols-7 gap-1">
                    {calCells.map((c, idx) => c === null ? <div key={`b${idx}`} /> : (
                      <button
                        key={c}
                        onClick={() => { setAssignDate(c); setCalOpen(false); }}
                        className={`rounded-lg py-1.5 text-sm ${c === assignDate ? "bg-primary font-bold text-white" : c === todayStr ? "font-bold text-primary ring-1 ring-primary" : "text-ink hover:bg-[var(--nui-bg)]"}`}
                      >
                        {Number(c.slice(8, 10))}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
          {/* danh sach don chua gan, nhom theo loai phong */}
          <div className="mt-3 space-y-3">
            {unassignedGroups.length === 0 && (
              <p className="mt-6 text-center text-sm font-medium uppercase tracking-wide text-muted">Không còn đơn chờ xếp phòng</p>
            )}
            {unassignedGroups.map((g) => (
              <div key={g.typeId}>
                <div className="text-xs font-bold text-ink">▾ {typeName(g.typeId)} ({g.rows.length})</div>
                <div className="mt-1 space-y-2">
                  {g.rows.map((r) => (
                    <div key={r.id} className={`overflow-hidden rounded-lg border bg-surface ${assigningId === r.id ? "border-primary" : "border-line"}`}>
                      <div
                        draggable
                        onDragStart={() => setDragging({ reservationId: r.id, roomNumber: null, grabIndex: 0 })}
                        onDragEnd={clearDrag}
                        onClick={() => {
                          if (assigningId === r.id) {
                            setAssigningId(null); setPendingRoom(null); setSpotAnchor(null); setAssignTypeId(null);
                          } else {
                            setAssigningId(r.id);
                            setAssignTypeId(r.roomTypeId);
                            const first = fittingRoomsFor(r, r.roomTypeId)[0];
                            setPendingRoom(first ? first.number : null);
                            setSpotAnchor(null);
                          }
                        }}
                        title="Bấm để mở form gán phòng (kéo để thả vào phòng)"
                        className={`cursor-pointer px-2 py-1.5 ${assigningId === r.id ? "bg-primary-soft" : "bg-surface"}`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_STYLES[r.status].split(" ")[0]}`} />
                          <span className="text-xs font-bold text-ink">{r.guestName}</span>
                          <span className="text-[11px] text-muted">{r.id}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted">{r.checkIn.slice(5)} → {r.checkOut.slice(5)} · {diffDays(r.checkIn, r.checkOut)} đêm</div>
                      </div>
                      {/* form gán phòng mở ngay dưới đơn đang chọn */}
                      {assigningId === r.id && assigningBooking && (
                        <div className="border-t border-line bg-primary-soft p-2">
                          <label className="block text-xs text-muted">
                            Loại phòng:
                            <select
                              value={assignEffType ?? ""}
                              onChange={(e) => {
                                const tid = e.target.value;
                                setAssignTypeId(tid);
                                const first = fittingRoomsFor(assigningBooking, tid)[0];
                                setPendingRoom(first ? first.number : null);
                                setSpotAnchor(null);
                              }}
                              className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink"
                            >
                              {groups.map((g) => (
                                <option key={g.typeId} value={g.typeId} disabled={isTrueChannelBooking(assigningBooking) && g.typeId !== assigningBooking.roomTypeId}>{g.name}{isTrueChannelBooking(assigningBooking) && g.typeId !== assigningBooking.roomTypeId ? " — đơn kênh sửa trên OTA" : ""}</option>
                              ))}
                            </select>
                          </label>
                          <label className="mt-2 block text-xs text-muted">
                            Phòng:
                            <select
                              value={pendingRoom ?? ""}
                              onChange={(e) => { setPendingRoom(e.target.value || null); setSpotAnchor(null); }}
                              className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink"
                            >
                              {assignFitting.length === 0 && <option value="">Hết phòng trống phù hợp</option>}
                              {assignFitting.map((rm) => (
                                <option key={rm.number} value={rm.number}>{rm.number}</option>
                              ))}
                            </select>
                          </label>
                          {/* Het phong: giai thich tung dem + goi y loai khac con phong ca ky */}
                          {assignFitting.length === 0 && assignEffType && (
                            <div className="mt-2 rounded-lg bg-surface/70 p-2 text-xs text-muted">
                              <div className="font-semibold text-ink">Không có phòng nào trống cả kỳ ở:</div>
                              {stayDates(assigningBooking.checkIn, assigningBooking.checkOut).map((d) => {
                                const free = rooms.filter((rm) =>
                                  rm.roomTypeId === assignEffType &&
                                  rm.housekeepingStatus !== "out_of_order" && // CASE18FIX-20261213
                                  !roomBlockOn(blocks, rm.number, d, "out_of_order") &&
                                  !reservations.some((o) => o.id !== assigningBooking.id && !["cancelled", "no_show", "checked_out"].includes(o.status) && o.roomNumbers.includes(rm.number) && o.checkIn <= d && d < o.checkOut)
                                );
                                return <div key={d}>Đêm {d.slice(5)} còn: {free.length > 0 ? free.map((rm) => rm.number).join(", ") : "hết"}</div>;
                              })}
                              {!isTrueChannelBooking(assigningBooking) && groups.filter((g) => g.typeId !== assignEffType).map((g) => {
                                const fit = fittingRoomsFor(assigningBooking, g.typeId);
                                if (fit.length === 0) return null;
                                return (
                                  <button
                                    key={g.typeId}
                                    onClick={() => { setAssignTypeId(g.typeId); setPendingRoom(fit[0].number); setSpotAnchor(null); }}
                                    className="mt-1 block font-semibold text-primary"
                                  >
                                    → Chuyển sang {g.name}: còn phòng {fit.map((rm) => rm.number).join(", ")}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          <div className="mt-2 space-y-2">
                            <button
                              disabled={!pendingRoom}
                              onClick={() => pendingRoom && assignRoom(pendingRoom)}
                              className="w-full rounded-full bg-primary py-2 text-sm font-bold text-white disabled:opacity-40"
                            >
                              ASSIGN
                            </button>
                            <button onClick={() => { setAssigningId(null); setPendingRoom(null); setSpotAnchor(null); setAssignTypeId(null); }} className="w-full rounded-full bg-[var(--nui-bg)] py-2 text-sm font-semibold text-ink">CANCEL</button>
                          </div>
                          <p className="mt-2 text-xs text-muted">Hoặc bấm ô sáng trên lịch để chọn phòng.</p>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          </div>
        </aside>

        {/* lich (phan con lai) */}
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-0 bg-surface">
            {/* ===== ASIDE (cot Phong) — thu tu: 4 icon, Hom nay, All Room Types, loai phong, phong ===== */}
            <div className="w-[232px] shrink-0 bg-surface">
              {/* 1. 4 icon */}
              <div className="flex h-8 items-center gap-1 border-b border-[var(--nui-bg)] bg-surface px-2">
                <button onClick={() => { setPanelOpen((v) => !v); setCalOpen(false); }} title="Mở/đóng panel đơn chưa xếp phòng" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink hover:bg-surface-muted">
                  <IconMenu className="h-4 w-4" />
                </button>
                <div className="relative">
                  <button onClick={() => { setJumpOpen((v) => !v); setQuickOpen(false); }} title="Nhảy tới ngày" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink hover:bg-surface-muted">
                    <IconCalendar className="h-4 w-4" />
                  </button>
                  {jumpOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setJumpOpen(false)} />
                      <div className="absolute left-0 top-10 z-50 rounded-xl border border-line bg-surface p-3 shadow-2xl">
                        <div className="mb-2 text-xs font-bold text-muted">Nhảy tới ngày</div>
                        <DatePicker value={startDate} onChange={(d) => { setStartDate(addDays(d, -2)); setJumpOpen(false); }} />
                      </div>
                    </>
                  )}
                </div>
                <button onClick={() => setPanelOpen(true)} title="Mở panel đơn chưa xếp phòng" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink hover:bg-surface-muted">
                  <IconSearch className="h-4 w-4" />
                </button>
                <div className="relative">
                  <button onClick={() => { setQuickOpen((v) => !v); setJumpOpen(false); }} title="Tác vụ nhanh" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-success text-white hover:opacity-90">
                    <IconPlus className="h-4 w-4" />
                  </button>
                  {quickOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setQuickOpen(false)} />
                      <div className="absolute left-0 top-10 z-50 w-60 overflow-hidden rounded-xl border border-line bg-surface shadow-2xl">
                        <a href={`/${HOTEL_ID}/reservations/new`} className="block px-3 py-2 text-sm font-medium text-ink hover:bg-primary-soft">＋ Tạo đặt phòng mới</a>
                        <button onClick={() => { openNewBlock(); setQuickOpen(false); }} className="block w-full px-3 py-2 text-left text-sm font-medium text-ink hover:bg-primary-soft">⊘ Chặn phòng</button>
                        <button onClick={() => { openNewHold(); setQuickOpen(false); }} className="block w-full px-3 py-2 text-left text-sm font-medium text-ink hover:bg-primary-soft">◷ Giữ phòng tạm</button>
                      </div>
                    </>
                  )}
                </div>
              </div>
              {/* 2. Hom nay */}
              <div className="flex h-8 items-center gap-1 border-b border-[var(--nui-bg)] bg-surface px-2">
                <button onClick={() => setStartDate((d) => addDays(d, -7))} className="rounded-full border border-line bg-surface px-2 py-1 text-sm font-semibold text-ink">‹</button>
                <button onClick={() => setStartDate(addDays(todayStr, -2))} className="rounded-full border border-line bg-surface px-3 py-1 text-sm font-bold text-primary">Hôm nay</button>
                <button onClick={() => setStartDate((d) => addDays(d, 7))} className="rounded-full border border-line bg-surface px-2 py-1 text-sm font-semibold text-ink">›</button>
              </div>
              {/* 3. All Room Types */}
              <div className="flex h-8 items-center gap-1 border-b border-[var(--nui-bg)] bg-surface px-2">
                <span className="shrink-0 text-xs text-muted">▾</span>
                <select value={typeFilter ?? ""} onChange={(e) => setTypeFilter(e.target.value || null)} className="appearance-none border-0 bg-transparent px-0 py-1 text-sm font-semibold text-ink">
                  <option value="">All Room Types</option>
                  {groups.map((g) => (
                    <option key={g.typeId} value={g.typeId}>{g.name}</option>
                  ))}
                </select>
              </div>
              {/* 4-7. Loai phong + phong */}
              {gridGroups.map((g) => (
                <div key={g.typeId}>
                  <div onClick={() => setCollapsedTypes((c) => ({ ...c, [g.typeId]: !c[g.typeId] }))} title={collapsedTypes[g.typeId] ? "Mở rộng loại phòng" : "Thu gọn loại phòng"} className="flex h-8 cursor-pointer items-center justify-between border-b border-[var(--nui-bg)] bg-surface px-2 hover:bg-primary-soft">
                    <span className="whitespace-nowrap text-xs font-bold text-ink">{collapsedTypes[g.typeId] ? "▸" : "▾"} {g.name}</span>
                  </div>
                  {(stopSellByType[g.typeId] || planStopByType[g.typeId]) && (
                    <div className="flex h-6 items-center border-b border-[var(--nui-bg)] bg-surface px-2">
                      <span className="whitespace-nowrap text-[11px] font-bold text-warning">⊘ Ngừng bán</span>
                    </div>
                  )}
                  {!collapsedTypes[g.typeId] && g.rooms.map((room) => (
                    <div key={room.number} style={{ height: 37 }} className="flex items-center justify-between border-b border-[var(--nui-bg)] bg-surface px-2">
                      <div className="whitespace-nowrap text-sm font-medium text-ink">{room.number}</div>
                      <span className="shrink-0 text-danger">*</span>
                    </div>
                  ))}
                </div>
              ))}
              {/* o goc duoi: chu thich thanh don kieu Cloudbeds */}
              <div className="flex h-14 shrink-0 flex-col justify-center gap-0.5 bg-surface px-2 text-[10px] leading-tight text-muted">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-7 shrink-0 bg-[#4aa8de]" style={{ clipPath: "polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%)" }} />
                  <span>Đã xác nhận</span>
                  <span className="h-2.5 w-7 shrink-0 bg-[#2aa76d]" style={{ clipPath: "polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%)" }} />
                  <span>Đang ở</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="relative h-2.5 w-7 shrink-0 overflow-hidden bg-[#4aa8de]" style={{ clipPath: "polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%)" }}>
                    <span className="absolute bottom-0 right-0 top-0 bg-black" style={{ width: 8, clipPath: "polygon(100% 0, calc(100% - 2px) 0, 2px 100%, 4px 100%)" }} />
                  </span>
                  <span>Viền đen = chỗ chuyển đoạn tách kỳ · bấm Show Split</span>
                </div>
              </div>
            </div>
            {/* ===== VUNG NGAY (cuon ngang) ===== */}
            <div className="min-w-0 flex-1 overflow-x-auto bg-surface">
              <div
                className="grid"
                style={{
                  gridTemplateColumns: `repeat(${days.length}, minmax(68px, 1fr))`,
                  minWidth: `${days.length * 68}px`,
                }}
              >
                {/* thang */}
                {monthRuns.map((m, i) => (
                  <div
                    key={i}
                    className="flex h-8 items-center border-l border-[var(--nui-bg)] bg-surface px-1.5 text-[11px] font-bold tracking-wide text-ink"
                    style={{ gridColumn: `span ${m.span}` }}
                  >
                    {m.label}
                  </div>
                ))}
                {/* tieu de ngay */}
                {days.map((d, i) => dayHeaderCell(d, i, "t-"))}
                {/* loai phong + phong (chi o ngay) */}
                {gridGroups.map((g) => (
                  <div key={g.typeId} className="contents">
                    {days.map((d, i) => {
                      const left = leftByType[g.typeId]?.[i] ?? 0;
                      const detail = availabilityByType[g.typeId]?.[i];
                      return (
                        <div key={d} title={detail ? `Bán được ${detail.sellable} · đã gán ${detail.assignedUsed} · chưa gán ${detail.unassignedUsed}${detail.held ? ` · giữ phòng ${detail.held}` : ""}${detail.overbooked ? ` · THỪA ${detail.overbooked} đơn` : ""}` : undefined} className={`flex h-8 flex-col items-center justify-center border-b border-l border-[var(--nui-bg)] px-0.5 text-center leading-tight ${left < 0 ? "bg-danger-soft" : d === assignDate ? "bg-warning-soft" : d === todayStr ? "bg-success-soft" : "bg-surface"}`}>
                          <div className={`text-xs font-bold ${left < 0 ? "text-danger" : "text-ink"}`}>
                            {left < 0 ? `Thừa ${-left}` : left}
                          </div>
                          <div className="text-[10px] text-muted">{fmtPrice(rack[g.typeId]?.[d])}</div>
                        </div>
                      );
                    })}
                    {(stopSellByType[g.typeId] || planStopByType[g.typeId]) && (
                      <>
                        {days.map((d) => {
                          const bl = stopSellByType[g.typeId]?.[d] ?? [];
                          const full = bl.some((b) => b.scope === "room_type");
                          const chs = bl.filter((b) => b.scope === "channel");
                          const names = full ? ["Toàn bộ kênh"] : chs.map((b) => getChannelName(b.channelCode ?? ""));
                          const reason = bl.find((b) => b.reason)?.reason;
                          // STOPSYN1-20261219: phan biet dong theo kenh (inventory_blocks) vs theo goi (rate_prices.stop_sell).
                          const planChs = planStopByType[g.typeId]?.[d] ?? [];
                          const titleParts: string[] = [];
                          if (bl.length > 0) titleParts.push(`Đóng bán theo kênh: ${names.join(", ")}${reason ? ` — ${reason}` : ""}`);
                          if (planChs.length > 0) titleParts.push(`Đóng bán theo gói: ${planChs.join(", ")}`);
                          const title = titleParts.length === 0 ? undefined : titleParts.join(" · ");
                          const short = chs.length === 0 ? "" : chs.length === 1 ? (CH_SHORT[chs[0].channelCode ?? ""] ?? chs[0].channelCode ?? "") : `${CH_SHORT[chs[0].channelCode ?? ""] ?? chs[0].channelCode ?? ""} +${chs.length - 1}`;
                          const cellText = full ? "ĐÓNG BÁN" : short || (planChs.length > 0 ? "Gói" : "");
                          return (
                            <div key={d} title={title} className={`flex h-6 items-center justify-center border-b border-l border-[var(--nui-bg)] px-0.5 text-center text-[10px] font-bold leading-tight ${bl.length > 0 || planChs.length > 0 ? "bg-warning-soft text-warning" : d === todayStr ? "bg-success-soft" : "bg-surface"}`}>
                              {cellText}
                            </div>
                          );
                        })}
                      </>
                    )}
                    {!collapsedTypes[g.typeId] && g.rooms.map((room) => (
                      <div key={room.number} className="contents">
                        {days.map((day, dayIndex) => (
                          <div
                            key={day}
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (!dragging) return;
                              setDragOver((prev) =>
                                prev && prev.roomNumber === room.number && prev.dayIndex === dayIndex
                                  ? prev
                                  : { roomNumber: room.number, dayIndex },
                              );
                            }}
                            onDrop={() => handleDrop(room.number, dayIndex)}
                            onClick={(e) => {
                              if (
                                assigningBooking &&
                                day >= assigningBooking.checkIn &&
                                day < assigningBooking.checkOut &&
                                roomFitsForType(assigningBooking, room, assignEffType ?? assigningBooking.roomTypeId)
                              ) {
                                setPendingRoom(room.number);
                                setSpotAnchor({ x: e.clientX, y: e.clientY });
                              }
                            }}
                            style={{ height: 37 }}
                            className={`relative border-b border-l border-[var(--nui-bg)] ${
                              assigningBooking &&
                              day >= assigningBooking.checkIn &&
                              day < assigningBooking.checkOut &&
                              roomFitsForType(assigningBooking, room, assignEffType ?? assigningBooking.roomTypeId)
                                ? "cursor-pointer bg-primary-soft ring-1 ring-inset ring-primary"
                                : day === assignDate
                                  ? "bg-warning-soft"
                                  : day === todayStr
                                    ? "bg-success-soft"
                                    : ""
                            }`}
                          >
                            {blocks
                              .filter((b) => b.roomNumber === room.number)
                              .map((b) => {
                                const startIdx = diffDays(startDate, b.from);
                                const endIdx = diffDays(startDate, b.to) + 1;
                                const visibleStart = Math.max(0, startIdx);
                                const visibleEnd = Math.min(days.length, endIdx);
                                if (visibleStart !== dayIndex || visibleEnd <= visibleStart) return null;
                                const startsMid = startIdx >= 0;
                                const endsMid = endIdx < days.length;
                                const spanCells =
                                  visibleEnd - visibleStart - (startsMid ? 0.5 : 0) + (endsMid ? 0.5 : 0);
                                return (
                                  <div
                                    key={b.id}
                                    onClick={(e) => { e.stopPropagation(); setSelectedBlockId(b.id); }}
                                    title={`${b.kind === "out_of_order" ? "Phòng hỏng" : "Tạm đóng"} · ${b.from} → ${b.to} · ${b.reason} (bấm để xem / xoá)`}
                                    className={`absolute z-[5] flex cursor-pointer items-center gap-1 overflow-hidden whitespace-nowrap pl-3 pr-1.5 text-[11px] font-medium text-white transition hover:brightness-95 active:scale-[0.99] active:brightness-90 ${b.kind === "out_of_order" ? "bg-muted" : "bg-muted"}`}
                                    style={{
                                      top: 3.5, height: 30,
                                      left: startsMid ? "calc(50% - 5px)" : "2px",
                                      width: `calc(${spanCells * 100}% ${startsMid ? (endsMid ? "+ 9px" : "+ 3px") : (endsMid ? "+ 2px" : "- 4px")})`,
                                      clipPath: `polygon(${startIdx < 0 ? "0" : "12px"} 0, 100% 0, calc(100% - ${endIdx > days.length ? "0px" : "12px"}) 100%, 0 100%)`,
                                    }}
                                  >
                                    {b.kind === "out_of_order" ? <IconBan className="h-4 w-4" /> : <IconDroplet className="h-4 w-4" />} {b.reason}
                                  </div>
                                );
                              })}
                            {holds
                              .filter((h) => h.roomNumber === room.number)
                              .map((h) => {
                                const startIdx = diffDays(startDate, h.from);
                                const endIdx = diffDays(startDate, h.to) + 1;
                                const visibleStart = Math.max(0, startIdx);
                                const visibleEnd = Math.min(days.length, endIdx);
                                if (visibleStart !== dayIndex || visibleEnd <= visibleStart) return null;
                                const startsMid = startIdx >= 0;
                                const endsMid = endIdx < days.length;
                                const spanCells =
                                  visibleEnd - visibleStart - (startsMid ? 0.5 : 0) + (endsMid ? 0.5 : 0);
                                return (
                                  <div
                                    key={h.id}
                                    onClick={(e) => { e.stopPropagation(); setSelectedHoldId(h.id); }}
                                    title={`Đang giữ cho ${h.guestName || "khách"} · ${h.from} → ${h.to} · hết hạn ${new Date(h.expiresAt).toLocaleString("vi-VN")} (bấm để tạo đơn / hủy giữ)`}
                                    className="absolute z-[6] flex cursor-pointer items-center overflow-hidden whitespace-nowrap bg-warning-soft pl-3 pr-1.5 text-[11px] font-medium text-warning shadow-[inset_0_0_0_1px_var(--cb-warning,#f59e0b)] transition hover:brightness-95 active:scale-[0.99] active:brightness-90"
                                    style={{
                                      top: 3.5, height: 30,
                                      left: startsMid ? "calc(50% - 5px)" : "2px",
                                      width: `calc(${spanCells * 100}% ${startsMid ? (endsMid ? "+ 9px" : "+ 3px") : (endsMid ? "+ 2px" : "- 4px")})`,
                                      clipPath: `polygon(${startIdx < 0 ? "0" : "12px"} 0, 100% 0, calc(100% - ${endIdx > days.length ? "0px" : "12px"}) 100%, 0 100%)`,
                                    }}
                                  >
                                    ◷ Đang giữ · {h.guestName || "khách"}
                                  </div>
                                );
                              })}
                            {reservations
                              // CALENDAR1LANE1-20261215: an lich su da tra; chi ve don dang o/sap den.
                              .filter((r) => r.roomNumbers.includes(room.number) && !["cancelled", "no_show", "checked_out"].includes(r.status))
                              .map((r) => {
                                const startIdx = diffDays(startDate, r.checkIn);
                                const displayCheckOut = r.checkOut;
                                const endIdx = diffDays(startDate, displayCheckOut);
                                const visibleStart = Math.max(0, startIdx);
                                const visibleEnd = Math.min(days.length, endIdx);
                                // Don tra phong dung ngay dau cua so lich van hien nua o tra phong (khach o den trua ngay do) — chi doi voi don (ngay di khong bao gom), khong doi voi lan chan/giữ (ngay cuoi bao gom).
                                if (visibleStart !== dayIndex || visibleEnd < visibleStart) return null;
                                const startsMid = startIdx >= 0;
                                const endsMid = endIdx < days.length;
                                const spanCells =
                                  visibleEnd - visibleStart - (startsMid ? 0.5 : 0) + (endsMid ? 0.5 : 0);
                                const splitMeta = splitMetaFor(r); // CALENDARCB3-20261216
                                return (
                                  <ReservationBar
                                    key={r.id + room.number}
                                    reservation={r}
                                    currency={currency}
                                    balanceOverride={isCancelledOrNoShow(r) ? terminalFolioTotals(r, folioItems.filter((f) => f.reservationId === r.id)).balance : undefined}
                                    isGroup={!!r.groupId && reservations.filter((x) => x.groupId === r.groupId).length > 1}
                                    hasCompanion={(companionCount[r.id] ?? 0) > 0}
                                    isSplit={!!splitMeta}
                                    splitLabel={splitMeta?.label}
                                    splitDetail={splitMeta?.detail}
                                    splitEdgeStart={!!splitMeta?.hasPrev}
                                    splitEdgeEnd={!!splitMeta?.hasNext}
                                    roomNumber={room.number}
                                    startsBeforeWindow={startIdx < 0}
                                    endsAfterWindow={endIdx >= days.length}
                                    splitHighlighted={!!r.splitStayId && shownSplitId === r.splitStayId}
                                    splitMuted={!!shownSplitId && shownSplitId !== r.splitStayId}
                                    span={spanCells}
                                    lane={0}
                                    locked={isLocked(r.id, room.number)}
                                    startHalf={startsMid}
                                    hasNotes={!!r.note || (notesCount[r.id] ?? 0) > 0}
                                    draggable={!["checked_out", "no_show"].includes(r.status) && !isLocked(r.id, room.number)}
                                    onDragStart={(e) => {
                                      // Cot cam thanh: vi tri chuot so voi o ngay chua thanh
                                      // (o rong dung 1 ngay, thanh chay qua nhieu o).
                                      const cell = e.currentTarget.parentElement;
                                      const rect = cell?.getBoundingClientRect();
                                      const raw = rect && rect.width > 0
                                        ? visibleStart + Math.floor((e.clientX - rect.left) / rect.width)
                                        : visibleStart;
                                      const grabIndex = Math.max(visibleStart, Math.min(visibleEnd - 1, raw));
                                      setDragging({ reservationId: r.id, roomNumber: room.number, grabIndex });
                                    }}
                                    onDragEnd={clearDrag}
                                    dimmed={dragging?.reservationId === r.id && dragging?.roomNumber === room.number}
                                    onClick={(e) => openPopup(r.id, e)}
                                  />
                                );
                              })}
                            {/* Bong xem truoc khi keo (DRAGGOST): don se roi vao dung o nay,
                                xanh = tha duoc, do = bi chan (trung phong / phong hong / sai loai...). */}
                            {dragging && dragOver && dragOver.roomNumber === room.number && (() => {
                              const ghostRes = reservations.find((x) => x.id === dragging.reservationId);
                              if (!ghostRes) return null;
                              const ghostNights = nightsBetween(ghostRes.checkIn, ghostRes.checkOut);
                              // CASE27FIX2-20261214: bong khop handleDrop — doi phong cung loai khi dang o thi ngay khong doi.
                              const gRoomOnly = ghostRes.status === "in_house" && dragging.roomNumber !== null && dragging.roomNumber !== room.number && room.roomTypeId === ghostRes.roomTypeId;
                              const gShift = dragging.roomNumber === null || gRoomOnly ? 0 : dragOver.dayIndex - dragging.grabIndex;
                              // Diem bat dau moi = ngay den goc + do dich chuyen (giong handleDrop),
                              // keo tu panel chua gan thi do dich = 0 (giu ngay goc).
                              const ghostStartIdx = diffDays(startDate, ghostRes.checkIn) + gShift;
                              const ghostEndIdx = ghostStartIdx + ghostNights;
                              const gStart = Math.max(0, ghostStartIdx);
                              const gEnd = Math.min(days.length, ghostEndIdx);
                              if (gStart !== dayIndex || gEnd <= gStart) return null;
                              const gStartsMid = ghostStartIdx >= 0;
                              const gEndsMid = ghostEndIdx < days.length;
                              const gSpan = gEnd - gStart - (gStartsMid ? 0.5 : 0) + (gEndsMid ? 0.5 : 0);
                              const gIn = addDays(ghostRes.checkIn, gShift);
                              const gOut = addDays(ghostRes.checkOut, gShift);
                              // SPLIT1: keo don dang o sang loai khac se mo Tach ky,
                              // khong qua validateDrop — bong xanh/do theo luat tach.
                              const gEarliest = todayStr > addDays(ghostRes.checkIn, 1) ? todayStr : addDays(ghostRes.checkIn, 1);
                              const gSplitDate = gShift > 0 ? addDays(startDate, dayIndex) : gEarliest;
                              const gSplitDrag = ghostRes.status === "in_house" && room.roomTypeId !== ghostRes.roomTypeId; // CASE27FIX2-20261214
                              const gOk = gSplitDrag
                                ? gSplitDate > ghostRes.checkIn && gSplitDate >= gEarliest && gSplitDate < ghostRes.checkOut && !isChannelBooking(ghostRes) && ghostRes.roomNumbers.length <= 1
                                : !segmentDateGuard(ghostRes, gIn, gOut) && validateDrop(availData, ghostRes, room.number, gIn, gOut, todayStr, restrictions, dragging.roomNumber ?? undefined).ok; // CASE15FIX-20261213
                              return (
                                <div
                                  className={`pointer-events-none absolute top-[3.5px] z-20 flex h-[30px] items-center overflow-hidden whitespace-nowrap pl-3 pr-2 text-[11px] font-semibold leading-tight opacity-85 ${gOk ? "bg-primary-soft text-primary shadow-[inset_0_0_0_2px_var(--cb-blue,#2563eb)]" : "bg-danger-soft text-danger shadow-[inset_0_0_0_2px_var(--cb-danger,#e5484d)]"}`}
                                  style={{
                                    left: gStartsMid ? "calc(50% - 5px)" : "2px",
                                    width: `calc(${gSpan * 100}% ${gStartsMid ? (gEndsMid ? "+ 9px" : "+ 3px") : (gEndsMid ? "+ 2px" : "- 4px")})`,
                                    clipPath: `polygon(${ghostStartIdx < 0 ? "0" : "12px"} 0, 100% 0, calc(100% - ${ghostEndIdx > days.length ? "0px" : "12px"}) 100%, 0 100%)`,
                                  }}
                                >
                                  <span className="truncate">{ghostRes.guestName} → {room.number}</span>
                                </div>
                              );
                            })()}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                ))}
                {/* tieu de ngay cuoi lich */}
                {days.map((d, i) => dayHeaderCell(d, i, "b-"))}
              </div>
            </div>
          </div>
        </div>
      </div>
      </div>

      {/* selected room-block panel */}
      {selectedBlock && (
        <div className="cb-card mt-3 flex flex-wrap items-center gap-3 p-4 text-sm text-ink">
          <span className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold text-white ${selectedBlock.kind === "out_of_order" ? "bg-muted" : "bg-muted"}`}>
            {selectedBlock.kind === "out_of_order" ? (<><IconBan className="h-3.5 w-3.5" /> PHÒNG HỎNG</>) : (<><IconDroplet className="h-3.5 w-3.5" /> TẠM ĐÓNG</>)}
          </span>
          <span className="font-semibold">Phòng {selectedBlock.roomNumber}</span>
          <span>{selectedBlock.from} → {selectedBlock.to} (đến đêm {selectedBlock.to})</span>
          <span className="text-muted">{selectedBlock.reason}</span>
          <span className="ml-auto flex gap-2">
            <button onClick={() => openEditBlock(selectedBlock)} className="cb-btn-ghost px-3 py-1.5 text-sm">Sửa</button>
            <button onClick={() => removeBlock(selectedBlock.id)} className="rounded-lg border border-danger px-3 py-1.5 text-sm font-semibold text-danger hover:bg-danger-soft">
              Xoá chặn (mở phòng lại)
            </button>
            <button onClick={() => setSelectedBlockId(null)} className="cb-btn-ghost px-3 py-1.5 text-sm">Đóng</button>
          </span>
        </div>
      )}

      {selectedHold && (
        <div className="cb-card mt-3 flex flex-wrap items-center gap-3 p-4 text-sm text-ink">
          <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-warning bg-warning-soft px-2 py-1 text-xs font-bold text-warning">
            ◷ ĐANG GIỮ
          </span>
          <span className="font-semibold">Phòng {selectedHold.roomNumber}</span>
          <span>{selectedHold.from} → {selectedHold.to} (đến đêm {selectedHold.to})</span>
          <span className="text-muted">{selectedHold.guestName || "khách"}{selectedHold.guestPhone ? ` · ${selectedHold.guestPhone}` : ""}{selectedHold.reason ? ` · ${selectedHold.reason}` : ""}</span>
          <span className="text-muted">Hết hạn {new Date(selectedHold.expiresAt).toLocaleString("vi-VN")}</span>
          <span className="ml-auto flex gap-2">
            <button onClick={() => convertHoldToBooking(selectedHold)} className="cb-btn-primary px-3 py-1.5 text-sm">Tạo đơn từ giữ này</button>
            <button onClick={() => releaseHold(selectedHold.id)} className="rounded-lg border border-danger px-3 py-1.5 text-sm font-semibold text-danger hover:bg-danger-soft">Hủy giữ</button>
            <button onClick={() => setSelectedHoldId(null)} className="cb-btn-ghost px-3 py-1.5 text-sm">Đóng</button>
          </span>
        </div>
      )}

      {/* ---------- booking popup (kieu Cloudbeds) ---------- */}
      {selected && (
        <BookingPopup
          reservation={selected}
          groupTotals={selectedGroupTotals}
          balanceOverride={/* CASE23FIX2-20261213 */ isCancelledOrNoShow(selected) ? terminalFolioTotals(selected, folioItems.filter((f) => f.reservationId === selected.id)).balance : selected.totalAmount + (selected.extrasTotal ?? 0) + roomExclusiveAmountWithItems(selected, folioItems.filter((f) => f.reservationId === selected.id), currency) - selected.paidAmount - (selected.transferredAmount ?? 0)}
          totalOverride={isCancelledOrNoShow(selected) ? terminalFolioTotals(selected, folioItems.filter((f) => f.reservationId === selected.id)).totalDue : selected.totalAmount + (selected.extrasTotal ?? 0) + roomExclusiveAmountWithItems(selected, folioItems.filter((f) => f.reservationId === selected.id), currency)}
          roomTypeName={selected ? typeName(selected.roomTypeId) : undefined}
          currency={currency}
          hotelId={HOTEL_ID}
          accountId={ACCOUNT_ID}
          anchor={popupAnchor}
          onClose={closePopup}
          onSetStatus={setStatus}
          canCheckOut={!nextSegment(selected, reservations) && !(selected.splitStayId && reservations.some((x) => x.id !== selected.id && x.splitStayId === selected.splitStayId && x.status !== "cancelled" && x.status !== "no_show" && ((x.splitIndex ?? 0) > (selected.splitIndex ?? 0) || x.checkIn >= selected.checkOut)))}
          splitInfo={selectedSplitTotals ? { label: `${selectedSplitIndex + 1}/${selectedSplitSegments.length}`, total: selectedSplitTotals.total, balance: selectedSplitTotals.balance } : undefined}
          onShowSplit={showSplit}
          onQuickEdit={openQuickEdit}
          onUnassignRoom={unassignRoom}
          lockedRooms={selected ? selected.roomNumbers.filter((n) => isLocked(selected.id, n)) : []}
          onToggleLock={(roomNumber) => { if (selected) toggleLock(selected.id, roomNumber); }}
          onEnterAssignMode={(id) => {
            const b = reservations.find((r) => r.id === id);
            closePopup();
            setAssigningId(id);
            if (b) {
              setAssignTypeId(b.roomTypeId);
              const first = fittingRoomsFor(b, b.roomTypeId)[0];
              setPendingRoom(first ? first.number : null);
            }
            setSpotAnchor(null);
          }}
        />
      )}
      {quickEditId && reservations.find((x) => x.id === quickEditId) && (
        <QuickEditDialog
          hotelId={HOTEL_ID} accountId={ACCOUNT_ID}
          reservation={reservations.find((x) => x.id === quickEditId)!}
          reservations={reservations} folioItems={folioItems} rooms={rooms}
          typeNames={typeNames} plans={planObjs} overrides={priceOverrides}
          basePeriods={basePeriods} restrictions={restrictions} availData={availData}
          currency={currency} today={todayStr} readOnlyReason={quickEditReadOnlyReason}
          canOverride={myRole === "admin" && !isTrueChannelBooking(reservations.find((x) => x.id === quickEditId)!)}
          initialSplit={quickEditInitialSplit}
          onClose={() => { setQuickEditId(null); setQuickEditInitialSplit(undefined); }}
          onCombined={(segments, removedIds, combinedFolio) => {
            const byId = new Map(segments.map((x) => [x.id, x]));
            setReservations((prev) => prev.map((x) => {
              if (removedIds.includes(x.id))
                return { ...x, status: "cancelled" as Reservation["status"], roomNumbers: [], splitStayId: undefined, splitIndex: undefined };
              return byId.get(x.id) ?? x;
            }));
            setFolioItems((prev) => {
              const map = new Map(prev.map((f) => [f.id, f]));
              for (const f of combinedFolio) map.set(f.id, f);
              return [...map.values()];
            });
            setShownSplitId(segments.length > 1 ? segments[0].splitStayId ?? null : null);
          }}
          onQuickEditSaved={(segments, removedIds, quickFolio) => {
            const byId = new Map(segments.map((x) => [x.id, x]));
            setReservations((prev) => [
              ...prev.map((x) => {
                if (removedIds.includes(x.id))
                  return { ...x, status: "cancelled" as Reservation["status"], roomNumbers: [], splitStayId: undefined, splitIndex: undefined };
                return byId.get(x.id) ?? x;
              }),
              ...segments.filter((x) => !prev.some((p) => p.id === x.id)),
            ]);
            setFolioItems((prev) => {
              const map = new Map(prev.map((f) => [f.id, f]));
              for (const f of quickFolio) map.set(f.id, f);
              return [...map.values()];
            });
            setShownSplitId(segments.length > 1 ? segments[0].splitStayId ?? null : null);
          }}
          onSaved={(updated, created, transfers, indexShift) => {
            setReservations((prev) => [
              ...prev.map((x) => {
                if (x.id === updated.id) return updated;
                if (updated.splitStayId && x.splitStayId === updated.splitStayId && (x.splitIndex ?? 0) > (updated.splitIndex ?? 0))
                  return { ...x, splitIndex: (x.splitIndex ?? 0) + indexShift };
                return x;
              }),
              ...created,
            ]);
            setFolioItems((prev) => [...prev, ...transfers]);
            setShownSplitId(updated.splitStayId ?? null);
          }}
        />
      )}
      {earlyReq && <EarlyCheckoutDialog reservation={earlyReq.reservation} info={earlyReq.info} extrasDue={earlyReq.extrasDue} extrasDueKeep={earlyReq.extrasDueKeep} folioItems={withoutRetainedEarlyCheckoutItems(folioItems.filter((f) => f.reservationId === earlyReq.reservation.id), earlyReq.reservation.id)} currency={currency} onCancel={() => setEarlyReq(null)} onChoose={(c) => { const f=earlyReq.onChoose; setEarlyReq(null); f(c); }} />}
      {confirmReq && (
        <ConfirmDialog
          message={confirmReq.message}
          confirmLabel={confirmReq.confirmLabel}
          onConfirm={() => { const r = confirmReq.resolve; setConfirmReq(null); r(true); }}
          onCancel={() => { const r = confirmReq.resolve; setConfirmReq(null); r(false); }}
        />
      )}
      {priceChoiceReq && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-transparent p-4" onClick={() => { const r = priceChoiceReq.resolve; setPriceChoiceReq(null); r(null); }}>
          <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-warning-soft text-base text-warning">⚠</span>
              <p className="whitespace-pre-line pt-1.5 text-sm leading-relaxed text-ink">{priceChoiceReq.message}</p>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button onClick={() => { const r = priceChoiceReq.resolve; setPriceChoiceReq(null); r(null); }} className="cb-btn-ghost px-4 py-2 text-sm">Huỷ</button>
              <button disabled={!priceChoiceReq.canOverride} title={priceChoiceReq.canOverride ? undefined : "Chỉ admin mới Override được, và chỉ với đơn trực tiếp"} onClick={() => { const r = priceChoiceReq.resolve; setPriceChoiceReq(null); r("override"); }} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">Override · giữ giá cũ</button>
              <button onClick={() => { const r = priceChoiceReq.resolve; setPriceChoiceReq(null); r("charge"); }} className="cb-btn-primary px-4 py-2 text-sm">{priceChoiceReq.newTotal > priceChoiceReq.oldTotal ? "+ tiền" : "Áp giá mới"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
