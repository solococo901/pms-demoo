"use client";
// ALERT2 — app/[hotelId]/reservations/[id]/page.tsx (Chi tiet don, sua loi kieu check.error)
// check.error la string | undefined, setAlertMsg chi nhan string | null — them ?? "Có lỗi xảy ra." de het gach do.
// Nut Nhan/Tra/Huy/Khong den tren trang chi tiet ghi vao audit_logs + nap lai tab Hoat dong.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  getChannelName,
  guestKey,
  resolvePlanPrice,
  type BaseRatePeriod,
  type FolioItem,
  type InventoryBlock,
  type RatePlan,
  type Reservation,
  type ReservationStatus,
  type Room,
  type RoomBlock,
  type RoomHold,
  type RoomType,
} from "@/lib/mock-data";
import { supabase } from "@/lib/supabase";
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { currentHotelId } from "@/lib/current-hotel";
import { markRoomsDirtyAfterCheckout } from "@/lib/checkout-housekeeping";
import { writeAuditLog } from "@/lib/audit-log";
import { STATUS_LABELS, STATUS_STYLES } from "@/components/ReservationBar";
import AlertDialog from "@/components/AlertDialog";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { DatePicker } from "@/components/DatePicker";
import { GuestTagChips } from "@/components/GuestTagChips";
import { IconLock, IconLockOpen } from "@/components/icons";
import {
  blockingReservations,
  canCancel,
  canCheckIn,
  canCheckOut,
  canEdit,
  channelPaidAmount,
  isHoldLive,
  priceBreakdown,
  releaseExpiredHolds,
  roomFits,
  standardPlanFor,
  transferableAmount,
  validateEdit,
  validateExtend,
  validatePayment,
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
type TabKey = "stay" | "folio" | "guest" | "cards" | "notes" | "docs" | "activity" | "email";
const TABS: { key: TabKey; label: string }[] = [
  { key: "stay", label: "Chỗ ở" },
  { key: "folio", label: "Folio" },
  { key: "guest", label: "Khách" },
  { key: "cards", label: "Thẻ" },
  { key: "notes", label: "Ghi chú" },
  { key: "docs", label: "Tài liệu" },
  { key: "activity", label: "Hoạt động" },
  { key: "email", label: "Email" },
];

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
  const [activityLogs, setActivityLogs] = useState<AuditLog[]>([]);
  const [tab, setTab] = useState<TabKey>("stay");

  // Folio: them dich vu + thu tien.
  const [extraLabel, setExtraLabel] = useState("");
  const [extraAmount, setExtraAmount] = useState<number>(0);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMethod, setPayMethod] = useState("Tiền mặt");
  const [transferring, setTransferring] = useState(false);
  // Ghi chu.
  const [noteBody, setNoteBody] = useState("");
  // Sua don + gia han.
  const [editing, setEditing] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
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
  const roomTypeName = (id: string) => catalog.roomTypes.find((t) => t.id === id)?.name ?? id;
  const detailNights = detail ? nightsOf(detail) : 0;
  const detailExtras = detail ? folioItems.filter((f) => f.reservationId === detail.id) : [];
  // Chi cong dich vu (dong thu tien co method thi khong cong — tien thu tru o paidAmount).
  const extrasTotal = detailExtras.filter((f) => !f.method).reduce((a, f) => a + f.amount, 0);
  const totalDue = detail ? detail.totalAmount + extrasTotal : 0;
  const transferredAmount = detail?.transferredAmount ?? 0;
  const balance = detail ? totalDue - detail.paidAmount - transferredAmount : 0;
  const transferable = detail ? transferableAmount(detail, detailExtras, transferredAmount) : 0;
  // Hinh thuc thu tien theo ben thu ho (kieu Cloudbeds: tien kenh tra ghi rieng, khach khong tra trung).
  const payMethods = detail?.paymentCollector === "channel_collect" ? ["Thẻ", "Chuyển khoản"] : ["Tiền mặt", "Chuyển khoản", "Thẻ"];
  const payMethodShown = payMethods.includes(payMethod) ? payMethod : payMethods[0];
  const isChannelPay = detail?.paymentCollector === "channel_collect";
  const detailPlan = detail ? catalog.ratePlans.find((p) => p.id === detail.ratePlanId) : undefined;
  const detailBreakdown =
    detail && detailPlan
      ? priceBreakdown(detailPlan, catalog.ratePlans, detail.checkIn, detail.checkOut, detail.adults ?? detail.guests, detail.children ?? 0, priceOverrides, baseRatePeriods)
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
  const roomNightRow = (n: { date: string; price: number | null }) => (
    <div key={n.date} className="flex justify-between gap-3">
      <span className="text-muted">Tiền phòng — đêm {fmtDate(n.date)}{(detail?.roomNumbers.length ?? 0) > 1 ? ` (${detail?.roomNumbers.length} phòng)` : ""}</span>
      <span className="font-medium text-ink">{n.price === null ? "Chưa có giá" : `${fmt(n.price)}₫`}</span>
    </div>
  );

  const availData: AvailabilityData = useMemo(
    () => ({ rooms: catalog.rooms, reservations, blocks: roomBlocks, invBlocks, holds }),
    [catalog.rooms, reservations, roomBlocks, invBlocks, holds],
  );

  useEffect(() => {
    setTodayStr(localToday());
  }, []);

  // ---------- load: don nay + toan bo du lieu can cho bo kiem tra ----------
  useEffect(() => {
    if (!HOTEL_ID || !RES_ID) return;
    (async () => {
      void releaseExpiredHolds(HOTEL_ID, ACCOUNT_ID);
      const [res, rr, folio, typesRes, roomsRes, plansRes, blocksRes, invRes, notesRes, logsRes, baseRes, arRes, gpRes, holdsRes] = await Promise.all([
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
        supabase.from("ar_entries").select("reservation_id, amount, status").eq("hotel_id", HOTEL_ID),
        supabase.from("guest_profiles").select("key, tags").eq("hotel_id", HOTEL_ID),
        supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID),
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
          channelCode: r.channel_code,
          channexBookingId: r.channex_booking_id ?? undefined,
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
          paidAmount: r.paid_amount,
          transferredAmount: arMap.get(r.id) ?? 0,
          tags: tagsMap.get(guestKey(r.guest_name, r.guest_phone ?? "")) ?? [],
          status: r.status,
          createdAt: String(r.booked_at).slice(0, 10),
          note: r.note ?? undefined,
        }))
      );
      setFolioItems(
        (folio.data ?? []).map((f) => ({ id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label, amount: f.amount, method: f.method ?? undefined }))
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
      let priceRows: { rate_plan_id: string; date: string; price: number; min_stay: number | null; max_stay: number | null }[] = [];
      if (planIds.size > 0) {
        for (let from = 0; ; from += 1000) {
          const { data: page, error: priceErr } = await supabase
            .from("rate_prices")
            .select("rate_plan_id, date, price, min_stay, max_stay")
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
        if (row.min_stay != null || row.max_stay != null) {
          restr[`${row.rate_plan_id}|${row.date}`] = {
            minStay: row.min_stay ?? undefined,
            maxStay: row.max_stay ?? undefined,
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
  // Tat ca trang thai kieu Cloudbeds (tru trang thai hien tai) — vien trang thai bam ra doi duoc bat ky muc nao.
  const ALL_STATUSES: ReservationStatus[] = ["pending", "confirmed", "in_house", "checked_out", "no_show", "cancelled"];
  const statusOptions = (s: ReservationStatus): ReservationStatus[] => ALL_STATUSES.filter((x) => x !== s);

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
      const ex = items.filter((f) => !f.method).reduce((a, f) => a + f.amount, 0);
      const chDue = Math.max(0, r.totalAmount - channelPaidAmount(items) - (r.transferredAmount ?? 0));
      const check = canCheckOut(r, r.totalAmount + ex - r.paidAmount - (r.transferredAmount ?? 0), chDue);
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
    // Tra phong xong: phong dang Sach tu chuyen Chua don (helper khong bao gio lam hong viec tra phong).
    if (ok && status === "checked_out") void markRoomsDirtyAfterCheckout(HOTEL_ID, r.roomNumbers);
  }

  // ---------- folio: them / xoa dich vu, ghi nhan thanh toan ----------
  async function addExtra() {
    if (!detail || !extraLabel.trim() || extraAmount <= 0) return;
    const item: FolioItem = { id: `fi-${Date.now()}`, reservationId: detail.id, date: todayStr || localToday(), label: extraLabel.trim(), amount: extraAmount };
    const { error } = await supabase.from("folio_items").insert({
      id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
      date: item.date, label: item.label, amount: item.amount,
    });
    if (error) { showToast("Lưu khoản dịch vụ không thành công: " + error.message, "error"); return; }
    setFolioItems((prev) => [...prev, item]);
    setExtraLabel("");
    setExtraAmount(0);
  }

  async function deleteExtra(id: string) {
    const { error } = await supabase.from("folio_items").delete().eq("id", id);
    if (error) { showToast("Xoá khoản dịch vụ không thành công: " + error.message, "error"); return; }
    setFolioItems((prev) => prev.filter((x) => x.id !== id));
  }

  async function recordPayment() {
    if (!detail || payAmount <= 0) return;
    const check = validatePayment(payAmount, balance);
    if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
    // Ghi dong thu tien vao folio TRUOC (kem hinh thuc) — loi thi dung, chua doi so da thu.
    const item: FolioItem = { id: `fi-pay-${Date.now()}`, reservationId: detail.id, date: localToday(), label: isChannelPay ? "Kênh trả tiền" : "Thanh toán", amount: payAmount, method: payMethodShown };
    const { error } = await supabase.from("folio_items").insert({
      id: item.id, reservation_id: item.reservationId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
      date: item.date, label: item.label, amount: item.amount, method: item.method,
    });
    if (error) { showToast("Ghi nhận thanh toán không thành công: " + error.message, "error"); return; }
    const ok = await patchReservation(detail.id, { paidAmount: detail.paidAmount + payAmount });
    if (!ok) { await supabase.from("folio_items").delete().eq("id", item.id); return; }
    setFolioItems((prev) => [...prev, item]);
    setPayAmount(0);
    showToast(isChannelPay ? `Đã ghi nhận tiền kênh trả ${fmt(payAmount)}₫ (${payMethodShown}).` : `Đã ghi nhận thanh toán ${fmt(payAmount)}₫ (${payMethodShown}).`);
    const dShort = (d: string) => d.split("-").reverse().join("/");
    await writeAuditLog({
      hotelId: HOTEL_ID,
      accountId: ACCOUNT_ID,
      action: "payment_added",
      entityType: "reservation",
      entityId: detail.id,
      summary: `${isChannelPay ? "Kênh trả" : "Thu tiền"} ${fmt(payAmount)}₫ (${payMethodShown}) — ${detail.guestName} · ${dShort(detail.checkIn)} → ${dShort(detail.checkOut)}${detail.roomNumbers.length > 0 ? ` · phòng ${detail.roomNumbers.join(", ")}` : ""}`,
      details: { reservationId: detail.id, guestName: detail.guestName, amount: payAmount, method: payMethodShown, checkIn: detail.checkIn, checkOut: detail.checkOut, roomNumbers: detail.roomNumbers },
    });
  }

  // Chuyen phan tien phong kenh chua tra sang so phai thu (kieu Cloudbeds):
  // folio ve 0 de tra phong duoc, kenh van no — tien kenh tra sau ghi trong So phai thu.
  async function transferToAr() {
    if (!detail || transferring) return;
    const amount = transferableAmount(detail, detailExtras, detail.transferredAmount ?? 0);
    if (amount <= 0) return;
    if (!(await askConfirm(`Chuyển ${fmt(amount)}₫ tiền kênh chưa trả sang sổ phải thu (${getChannelName(detail.channelCode)})? Sau khi chuyển, Folio về 0 và trả phòng được; tiền kênh trả sau sẽ ghi trong Sổ phải thu.`, "Chuyển sang phải thu"))) return;
    setTransferring(true);
    try {
      const entryId = `ar-${Date.now()}`;
      const { error } = await supabase.from("ar_entries").insert({
        id: entryId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        reservation_id: detail.id, debtor_type: "channel", debtor_name: detail.channelCode,
        amount, paid_amount: 0, status: "open",
      });
      if (error) { showToast("Chuyển sang phải thu không thành công: " + error.message, "error"); return; }
      setReservations((prev) => prev.map((r) => (r.id === detail.id ? { ...r, transferredAmount: (r.transferredAmount ?? 0) + amount } : r)));
      showToast(`Đã chuyển ${fmt(amount)}₫ sang sổ phải thu (${getChannelName(detail.channelCode)}).`);
      const dShort = (d: string) => d.split("-").reverse().join("/");
      await writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: "ar_transferred",
        entityType: "ar_entry",
        entityId: entryId,
        summary: `Chuyển phải thu ${fmt(amount)}₫ (${getChannelName(detail.channelCode)}) — ${detail.guestName} · ${dShort(detail.checkIn)} → ${dShort(detail.checkOut)}`,
        details: { reservationId: detail.id, guestName: detail.guestName, amount, debtorName: detail.channelCode },
      });
    } finally {
      setTransferring(false);
    }
  }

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
  function openEdit() {
    if (!detail) return;
    setEName(detail.guestName);
    setEPhone(detail.guestPhone);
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
      ? priceBreakdown(editPlan, catalog.ratePlans, eCheckIn, eCheckOut, eAdults, eChildren, priceOverrides, baseRatePeriods)
      : null;
  const editTotal = editBreakdown ? editBreakdown.grandTotal : 0;

  async function saveEdit() {
    if (!detail) return;
    if (!eName.trim()) return setEditError("Chưa nhập tên khách.");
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
      guestName: eName.trim(), guestPhone: ePhone,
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
      `Chuyển đơn ${b.guestName} (${getChannelName(b.channelCode)}) từ phòng ${oldRoom} (${roomTypeName(b.roomTypeId)}, ${fmt(b.totalAmount)}₫) sang phòng ${newRoomNumber} (${roomTypeName(newType)})? Khách vẫn trả ${fmt(b.totalAmount)}₫${diff > 0 ? `, khách sạn chịu thêm ${fmt(diff)}₫` : ", giá không đổi"}.`,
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
      summary: `Nâng hạng đơn ${b.guestName}: phòng ${oldRoom} → phòng ${newRoomNumber} (${roomTypeName(b.roomTypeId)} → ${roomTypeName(newType)}), giữ giá ${fmt(b.totalAmount)}₫${diff > 0 ? ` — khách sạn chịu thêm ${fmt(diff)}₫` : ""}`,
      details: { reservationId: b.id, oldRoom, newRoom: newRoomNumber, oldRoomTypeId: b.roomTypeId, newRoomTypeId: newType, totalAmount: b.totalAmount, absorbedDiff: diff },
    });
    showToast(`Đã chuyển đơn ${b.guestName} sang phòng ${newRoomNumber} — khách vẫn trả ${fmt(b.totalAmount)}₫.`, "success");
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
              {balance > 0 && (
                <span className="rounded-full bg-danger-soft px-3 py-1 text-xs font-semibold text-danger">Còn nợ {fmt(balance)}₫</span>
              )}
              {balance <= 0 && detail.totalAmount > 0 && (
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
            {detail.roomNumbers.map((n) => {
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
                  <div className="flex justify-between"><span>Tiền phòng + phụ thu — {editNights} đêm</span><span className="font-semibold">{fmt(editTotal)}₫</span></div>
                  <div className="flex justify-between text-muted"><span>Tổng hiện tại</span><span>{fmt(detail.totalAmount)}₫</span></div>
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
                      <td className="px-3 py-3 text-right font-semibold">{fmt(detail.totalAmount)}₫</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="mt-4 space-y-2">
                <DetailRow label="Số điện thoại" value={detail.guestPhone || "—"} />
                <DetailRow label="Thu tiền bởi" value={detail.paymentCollector === "channel_collect" ? "Kênh thu hộ" : "Khách sạn tự thu"} />
                <DetailRow label="Ngày đặt" value={fmtDate(detail.createdAt)} />
                {detail.note && <DetailRow label="Ghi chú" value={detail.note} />}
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
                      <span className="pb-2 text-sm">Thêm {extNights} đêm · Tổng mới {fmt(extTotal)}₫ (hiện tại {fmt(detail.totalAmount)}₫)</span>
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
                            <div>{b.guestName} · {getChannelName(b.channelCode)} · {fmtDate(b.checkIn)} → {fmtDate(b.checkOut)} · {fmt(b.totalAmount)}₫ · đang giữ phòng {blockingRoom}</div>
                            {canUpgrade ? (
                              upgradingId === b.id ? (
                                <div className="mt-2 space-y-1">
                                  {cands.length === 0 && <div>Không có phòng trống phù hợp để nâng hạng (chỉ hiện phòng đã dọn xong, giá bằng hoặc cao hơn).</div>}
                                  {cands.map(({ room, diff }) => (
                                    <button key={room.number} onClick={() => upgradeBlockingBooking(b, room.number, diff)} className="block w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-ink">
                                      Phòng {room.number} · {roomTypeName(room.roomTypeId)}{diff > 0 ? ` — khách vẫn trả ${fmt(b.totalAmount)}₫, khách sạn chịu thêm ${fmt(diff)}₫` : " — cùng giá, không phát sinh thêm"}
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

      {/* ---------- tab Folio ---------- */}
      {tab === "folio" && (
        <div className="cb-card mt-4 p-5 text-sm">
          <div className="text-base font-bold text-ink">Folio — hoá đơn chi tiết</div>
          <div className="mt-3 space-y-1.5">
            {pendingNights.length === 0 ? (
              roomNights.map(roomNightRow)
            ) : (
              <>
                {postedNights.length > 0 && (
                  <>
                    <div className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">Đã ghi</div>
                    {postedNights.map(roomNightRow)}
                  </>
                )}
                <div className="flex justify-between gap-3 pt-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">Chờ ghi (Pending) · {pendingNights.length} đêm</span>
                  <span className="text-xs font-semibold text-muted">{fmt(pendingTotal)}₫</span>
                </div>
                {pendingNights.map(roomNightRow)}
              </>
            )}
            {detailExtras.filter((f) => !f.method).map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-3">
                <span className="text-muted">{f.label} — {fmtDate(f.date)}</span>
                <span className="flex items-center gap-2">
                  <span className="font-medium text-ink">{fmt(f.amount)}₫</span>
                  <button onClick={() => deleteExtra(f.id)} className="text-danger" title="Xoá khoản này">✕</button>
                </span>
              </div>
            ))}
            {detailExtras.filter((f) => f.method).map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-3">
                <span className="text-muted">{f.label} — {f.method} — {fmtDate(f.date)}</span>
                <span className="font-medium text-ink">{fmt(f.amount)}₫</span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input value={extraLabel} onChange={(e) => setExtraLabel(e.target.value)} placeholder="Dịch vụ thêm: giặt ủi, minibar..." className="min-w-0 flex-1 rounded-lg border border-line px-2 py-2 text-sm outline-none focus:border-primary" />
            <input type="text" inputMode="numeric" value={extraAmount ? fmt(extraAmount) : ""} onChange={(e) => setExtraAmount(Number(e.target.value.replace(/\D/g, "")) || 0)} placeholder="Số tiền" className="w-28 rounded-lg border border-line px-2 py-2 text-sm outline-none focus:border-primary" />
            <button onClick={addExtra} className="cb-btn-ghost px-3 py-2 text-sm">+ Thêm</button>
          </div>
          <div className="mt-3 space-y-1.5 border-t border-[var(--nui-bg)] pt-3">
            <div className="flex justify-between"><span className="text-muted">Tổng phải thu (phòng + dịch vụ)</span><span className="font-semibold text-ink">{fmt(totalDue)}₫</span></div>
            <div className="flex justify-between"><span className="text-muted">Đã thanh toán{detail.paymentCollector === "channel_collect" ? " (kênh thu hộ)" : ""}</span><span className="font-semibold text-ink">{fmt(detail.paidAmount)}₫</span></div>
            {transferredAmount > 0 && (
              <div className="flex justify-between"><span className="text-muted">Đã chuyển sang phải thu</span><span className="font-semibold text-ink">{fmt(transferredAmount)}₫</span></div>
            )}
            <div className="flex justify-between"><span className="font-semibold text-ink">Còn nợ</span><span className={`font-bold ${balance > 0 ? "text-danger" : "text-success"}`}>{balance > 0 ? fmt(balance) + "₫" : "Đã thanh toán đủ"}</span></div>
            {pendingTotal > 0 && (
              <p className="text-xs text-muted">Trong đó {fmt(pendingTotal)}₫ là tiền phòng các đêm chưa tới (chờ ghi) — vẫn tính vào tổng phải thu và còn nợ, như Cloudbeds.</p>
            )}
            {detail.totalAmount === 0 && detailNights > 0 && !["cancelled", "no_show"].includes(detail.status) && (
              <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">⚠ Tổng đơn đang là 0₫ — có thể do chưa nhập giá cho các đêm này ở Lịch giá. Kiểm tra giá theo kênh rồi sửa đơn.</p>
            )}
          </div>
          {balance > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input type="text" inputMode="numeric" value={payAmount ? fmt(payAmount) : ""} onChange={(e) => setPayAmount(Number(e.target.value.replace(/\D/g, "")) || 0)} placeholder={isChannelPay ? "Số tiền kênh trả" : "Số tiền khách trả"} className="w-36 rounded-lg border border-line px-2 py-2 text-sm outline-none focus:border-primary" />
              <select value={payMethodShown} onChange={(e) => setPayMethod(e.target.value)} className="rounded-lg border border-line px-2 py-2 text-sm outline-none">
                {payMethods.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
              <button onClick={recordPayment} className="cb-btn-primary px-3 py-2 text-sm">{isChannelPay ? `Ghi nhận tiền kênh trả (${payMethodShown})` : `Ghi nhận thanh toán (${payMethodShown})`}</button>
            </div>
          )}
          {transferable > 0 && ["in_house", "checked_out"].includes(detail.status) && (
            <div className="mt-3">
              <button onClick={transferToAr} disabled={transferring} className="cb-btn-ghost px-3 py-2 text-sm">{transferring ? "Đang chuyển..." : `Chuyển sang phải thu (${fmt(transferable)}₫)`}</button>
              <p className="mt-1 text-xs text-muted">Kênh chưa trả kịp mà cần trả phòng: chuyển phần tiền phòng kênh chưa trả sang sổ phải thu, Folio về 0; tiền kênh trả sau ghi trong Sổ phải thu.</p>
            </div>
          )}
          {detail.paymentCollector === "channel_collect" && (
            <p className="mt-2 text-xs text-muted">Đơn này do kênh thu hộ tiền của khách — khách sạn nhận tiền từ kênh sau, không thu thêm tại quầy. Kênh trả bằng thẻ ảo (khách sạn tự trừ trên extranet của kênh) hoặc chuyển khoản; khi tiền đã về thì ghi nhận ở ô trên, hoặc chuyển sang phải thu rồi ghi trong Sổ phải thu.</p>
          )}
        </div>
      )}

      {/* ---------- tab Khach ---------- */}
      {tab === "guest" && (
        <div className="cb-card mt-4 p-5 text-sm">
          <div className="text-base font-bold text-ink">Thông tin khách</div>
          <div className="mt-3 space-y-2">
            <DetailRow label="Họ tên" value={detail.guestName} />
            <DetailRow label="Số điện thoại" value={detail.guestPhone || "—"} />
            <DetailRow label="Email" value="— (chưa lưu — cần thêm cột email, làm cùng bước Payment)" />
            <DetailRow label="Số khách" value={`${detail.adults ?? detail.guests} người lớn${(detail.children ?? 0) > 0 ? `, ${detail.children} trẻ em` : ""}`} />
            <DetailRow label="Nguồn đơn" value={getChannelName(detail.channelCode)} />
            {detail.note && <DetailRow label="Ghi chú" value={detail.note} />}
          </div>
          <button onClick={openEdit} className="cb-btn-primary mt-4 px-4 py-2 text-sm">Sửa thông tin khách</button>
        </div>
      )}

      {/* ---------- tab The ---------- */}
      {tab === "cards" && (
        <div className="cb-card mt-4 p-5 text-sm">
          <div className="text-base font-bold text-ink">Thẻ thanh toán</div>
          <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">
            Chưa lưu thẻ cho đơn này — tính năng lưu thẻ sẽ làm cùng bước Payment (thu tiền đặt cọc / thanh toán online), không lưu số thẻ vào cơ sở dữ liệu.
          </p>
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
                    {n.createdAt && <span>{fmtDate(n.createdAt.slice(0, 10))}</span>}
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

      {/* ---------- tab Tai lieu ---------- */}
      {tab === "docs" && (
        <div className="cb-card mt-4 p-5 text-sm">
          <div className="text-base font-bold text-ink">Tài liệu</div>
          <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">
            Chưa tải được tài liệu lên cho đơn này — cần kho lưu trữ file, sẽ làm sau (cùng đợt với tải ảnh khách sạn).
          </p>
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

      {/* ---------- tab Email ---------- */}
      {tab === "email" && (
        <div className="cb-card mt-4 p-5 text-sm">
          <div className="text-base font-bold text-ink">Email đã gửi</div>
          <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">
            Chưa gửi email nào cho đơn này — khách sạn liên hệ khách qua điện thoại. Hạ tầng gửi email sẽ làm sau.
          </p>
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
