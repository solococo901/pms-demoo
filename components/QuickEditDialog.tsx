"use client";
// AUDIT1256-20261223 — Quick Edit: reservations.edit + override_rate + restriction/past theo quyen.
// AUDIT1253-20261222 — o gia da chot dung ham luc luu, dong bo tien moi man hinh.
// AUDIT1243-20261222 — keo-tha sang loai khac: Activity ghi nguon keo + cu/moi.
// AUDIT1239-20261222 — NEXT/PREVIOUS cong them 1 o ngay, dai thi cuon
// ngang trong khung nhu Cloudbeds; tick them dem = gia han (AUDIT1238).
// AUDIT1236-20261222 — o gia doan cu hien gia DA CHOT; Remove ve 1 doan ap gia loai moi.
// FREEZE2-20261217 — Override + mo tu chi tiet/keo tha voi doan dinh san.
// FREEZE1-20261217 — code freeze fixes (see delivery notes).
// QUICKEDIT5-20261217 — Quick Edit mot lan SAVE UPDATES nhu Cloudbeds.
// Add/Remove/re-add/chuyen dem/doi loai-phong ghi nguyen tu; khoa dem da o/OTA/hoa don.

import { useEffect, useMemo, useRef, useState } from "react";
import type { BaseRatePeriod, FolioItem, RatePlan, Reservation, Room, RoomType } from "@/lib/mock-data";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import { priceBreakdown, roomsLeftOn, type AvailabilityData, type StayRestrictions } from "@/lib/booking-rules";
import { activeSegmentsOf, bookedNightlyRoomPrices, equivalentPlanFor, minSplitDate, type InvoiceLike } from "@/lib/split-stay"; // AUDIT1253-20261222
import { previewQuickEdit, saveQuickEdit } from "@/lib/quick-edit-save";
import { stayDates } from "@/lib/channex-outbox";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query"; // FREEZE1-20261217
import { useToast } from "@/components/Toast";
import { useHotelPermissions } from "@/lib/current-role"; // AUDIT1256-20261223

type DraftRow = { key: string; roomTypeId: string; roomNumber: string; dates: string[]; segmentId?: string };
type Block = DraftRow & { checkIn: string; checkOut: string };
const DAY = 86_400_000;
const toTime = (d: string) => new Date(d + "T00:00:00Z").getTime();
const toISO = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => toISO(toTime(d) + n * DAY);
const fmtD = (d: string) => d.split("-").reverse().join("/");
const WEEKDAY = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTH = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
let rowSeq = 0;
const newKey = () => `qe-${++rowSeq}-${Date.now()}`;

export default function QuickEditDialog(props: {
  hotelId: string; accountId: string; reservation: Reservation;
  reservations: Reservation[]; folioItems: FolioItem[]; rooms: Room[];
  typeNames: Record<string, string>; plans: RatePlan[];
  overrides: Record<string, number>; basePeriods: BaseRatePeriod[];
  restrictions: StayRestrictions; availData: AvailabilityData;
  currency: string; today: string; onClose: () => void;
  readOnlyReason?: string;
  canOverride?: boolean; // AUDIT1256: don truc tiep du dieu kien Override (quyen kiem tra trong dialog)
  initialSplit?: { roomTypeId: string; roomNumber?: string; fromDate: string;
    // AUDIT1243: chi co khi mo bang keo-tha Lich phong (da hoi xac nhan).
    dragAudit?: { oldRoomNumber: string | null; oldRoomTypeId: string; oldRoomTypeName: string;
      oldCheckIn: string; oldCheckOut: string; oldTotalAmount: number; confirmed: boolean } };
  onCombined?: (segments: Reservation[], removedIds: string[], folioItems: FolioItem[]) => void;
  onSaved: (updated: Reservation, created: Reservation[], transfers: FolioItem[], indexShift: number) => void;
  onQuickEditSaved?: (segments: Reservation[], removedIds: string[], folioItems: FolioItem[]) => void;
}) {
  const { reservation: r, showToast } = { reservation: props.reservation, showToast: useToast().showToast };
  const perm = useHotelPermissions(props.hotelId); // AUDIT1256-20261223
  const canEditRes = perm.can("reservations.edit");
  const canOverrideRate = perm.can("reservations.override_rate") && !!props.canOverride;
  const canPastDates = perm.can("reservations.past_dates");
  // AUDIT1256: vuot han che chi bo min/max + CTA/CTD; stop-sell van chan.
  const effectiveRestrictions: StayRestrictions = perm.can("reservations.override_restrictions")
    ? Object.fromEntries(Object.entries(props.restrictions).map(([k, v]) => [k, { stopSell: v.stopSell }]))
    : props.restrictions;
  const viewMode = !!props.readOnlyReason || (!perm.loading && !canEditRes);
  const segments = useMemo(() => activeSegmentsOf(r, props.reservations), [r, props.reservations]);
  const stayCheckIn = segments[0]?.checkIn ?? r.checkIn;
  const stayCheckOut = segments[segments.length - 1]?.checkOut ?? r.checkOut;
  const nights = useMemo(() => stayDates(stayCheckIn, stayCheckOut), [stayCheckIn, stayCheckOut]);
  const bookedTotal = segments.reduce((a, x) => a + x.totalAmount, 0);
  const [rows, setRows] = useState<DraftRow[]>(() => {
    const base = segments.map((seg) => ({
      key: newKey(), segmentId: seg.id, roomTypeId: seg.roomTypeId,
      roomNumber: seg.roomNumbers[0] ?? "", dates: stayDates(seg.checkIn, seg.checkOut),
    }));
    // FREEZE2-20261217: keo don dang o sang loai khac -> mo Quick Edit
    // voi doan moi dinh san tu ngay chuyen, khong qua trang chi tiet.
    const pre = props.initialSplit;
    if (pre && segments.length === 1) {
      const moved = base[0].dates.filter((d) => d >= pre.fromDate);
      if (moved.length > 0 && moved.length < base[0].dates.length) {
        base[0] = { ...base[0], dates: base[0].dates.filter((d) => d < pre.fromDate) };
        base.push({ key: newKey(), segmentId: undefined as unknown as string, roomTypeId: pre.roomTypeId, roomNumber: pre.roomNumber ?? "", dates: moved });
      }
    }
    return base;
  });
  const [priceMode, setPriceMode] = useState<"new" | "override">("new");
  const [removedSegmentIds, setRemovedSegmentIds] = useState<string[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    globalThis.crypto?.randomUUID?.() ?? `qe-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  // AUDIT1239: khoang ngay hien thi chi mo rong, khong nhay trang 7 ngay.
  const [rangeStart, setRangeStart] = useState(() => stayCheckIn);
  const [rangeEnd, setRangeEnd] = useState(() => addDays(stayCheckIn, Math.max(6, nights.length - 1)));
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingScroll = useRef<"start" | "end" | null>(null);
  const [replaceReq, setReplaceReq] = useState<{ rowKey: string; date: string; fromKey: string } | null>(null);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [businessDate, setBusinessDate] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<InvoiceLike[]>([]);
  const [fullFolio, setFullFolio] = useState<FolioItem[]>(props.folioItems.filter((f) => segments.some((x) => x.id === f.reservationId)));
  const [originalRow, setOriginalRow] = useState<Record<string, unknown> | null>(null);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  // FREEZE1-20261217: ma on dinh theo ban nhap — giu trong state hop
  // thoai, khoa theo row/keeper, thu lai khong tao doan/folio ma.
  const stableSegmentIds = useRef<Record<string, string>>({});
  const stableFolioIds = useRef<Record<string, string>>({});
  const stableTransferCache = useRef(new Map<string, { transferId: string; outId: string; inId: string }>());
  const originalPlan = props.plans.find((p) => p.id === r.ratePlanId);
  const money = (n: number) => (perm.can("folio.view") ? formatMoneyExact(n, props.currency) : "—"); // AUDIT1256: an tien khi thieu folio.view

  useEffect(() => {
    setIdempotencyKey(globalThis.crypto?.randomUUID?.() ?? `qe-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  }, [JSON.stringify(rows), removedSegmentIds.join(",")]);

  useEffect(() => {
    (async () => {
      const [typesRes, hotelRes, invRes, folioRes, rowRes] = await Promise.all([
        supabase.from("room_types").select("*").eq("hotel_id", props.hotelId).order("id"),
        supabase.from("hotels").select("business_date").eq("id", props.hotelId).single(),
        // FREEZE1-20261217: lay het trang (Supabase tra toi da 1000 dong).
        fetchAllPages((from, to) => supabase.from("invoices").select("id, number, reservation_id, kind, status, lines").in("reservation_id", segments.map((x) => x.id)).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("folio_items").select("*").eq("hotel_id", props.hotelId).in("reservation_id", segments.map((x) => x.id)).order("id").range(from, to)),
        supabase.from("reservations").select("*").eq("id", r.id).single(),
      ]);
      const loadErr = typesRes.error ?? hotelRes.error ?? invRes.error ?? folioRes.error ?? rowRes.error;
      if (loadErr) { setLoadError((loadErr as { message?: string }).message ?? "Không tải được dữ liệu Quick Edit."); return; }
      setRoomTypes((typesRes.data ?? []).map((t) => ({
        id: t.id, name: t.name, maxOccupancy: t.max_occupancy ?? 2,
        maxAdults: t.max_adults ?? undefined, maxChildren: t.max_children ?? undefined,
        bedConfig: t.bed_config ?? "", active: t.active ?? undefined,
      })));
      if (!hotelRes.error) setBusinessDate((hotelRes.data?.business_date as string | null) ?? null);
      setInvoices((invRes.data ?? []).map((i) => ({
        id: i.id, number: i.number, reservationId: i.reservation_id,
        kind: i.kind, status: i.status, lines: i.lines ?? [],
      })));
      if (!folioRes.error) setFullFolio((folioRes.data ?? []).map((f) => ({
        id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label,
        amount: Number(f.amount), method: f.method ?? undefined, voided: f.voided ?? undefined,
        kind: f.kind ?? undefined, folioId: f.folio_id ?? undefined, invoiceId: f.invoice_id ?? undefined,
        postedAt: f.posted_at ?? undefined, taxAmount: f.tax_amount ?? undefined,
        taxCode: f.tax_code ?? undefined, transferId: f.transfer_id ?? undefined,
        paymentSource: f.payment_source ?? undefined,
      })));
      setOriginalRow(rowRes.data as Record<string, unknown>);
    })();
  }, [props.hotelId, r.id]);

  const dayCount = Math.round((toTime(rangeEnd) - toTime(rangeStart)) / DAY) + 1;
  const week = Array.from({ length: dayCount }, (_, i) => addDays(rangeStart, i));
  const monthSegments = week.reduce<{ label: string; span: number }[]>((acc, d) => {
    const label = `${MONTH[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
    if (acc[acc.length - 1]?.label === label) acc[acc.length - 1].span += 1;
    else acc.push({ label, span: 1 });
    return acc;
  }, []);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !pendingScroll.current) return;
    el.scrollLeft = pendingScroll.current === "end" ? el.scrollWidth : 0;
    pendingScroll.current = null;
  }, [rangeStart, rangeEnd]);
  const expandPrevious = () => { pendingScroll.current = "start"; setRangeStart((d) => addDays(d, -1)); };
  const expandNext = () => { pendingScroll.current = "end"; setRangeEnd((d) => addDays(d, 1)); };
  const ownerOf = (date: string) => rows.find((x) => x.dates.includes(date));
  const planFor = (typeId: string) => originalPlan ? equivalentPlanFor(props.plans, originalPlan, typeId) : undefined;
  const planCellPrice = (row: DraftRow, date: string): number | null => {
    const plan = planFor(row.roomTypeId);
    if (!plan || !originalPlan) return null;
    const bd = priceBreakdown(plan, props.plans, date, addDays(date, 1), r.adults ?? r.guests, r.children ?? 0, props.overrides, props.basePeriods, props.currency);
    const price = bd.perNight[0]?.price;
    return price == null ? null : price + bd.feesTotal;
  };
  // Gia DA CHOT tung dem (override/giam gia nam trong totalAmount):
  // nightlyRates neu co, con lai chia totalAmount theo ti le gia goi
  // hien tai de tong cac dem luon dung totalAmount, khong nhay gia.
  const bookedNightly = useMemo(() => {
    // AUDIT1253: dung dung ham luc luu (bookedNightlyRoomPrices: dem da ghi
    // so/sua tay giu nguyen, con lai phan bo theo ti le gia goi, phu thu tach
    // rieng) — khong chia deu rieng o hien thi lam o gia lech so se luu.
    const out: Record<string, number> = {};
    for (const seg of segments) {
      const segPlan = props.plans.find((p) => p.id === seg.ratePlanId) ?? originalPlan;
      if (!segPlan) continue;
      const booked = bookedNightlyRoomPrices({ booking: seg, plan: segPlan, allPlans: props.plans, overrides: props.overrides, baseRatePeriods: props.basePeriods, folioItems: fullFolio, currency: props.currency });
      for (const n of booked.perNight) if (n.price != null) out[n.date] = n.price + booked.feesPerNight;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segments.map((x) => x.id + x.totalAmount).join(",")]);
  const segmentById = new Map(segments.map((seg) => [seg.id, seg]));
  const dataWithoutSelf: AvailabilityData = useMemo(() => ({
    ...props.availData,
    reservations: props.availData.reservations.filter((x) => !segments.some((seg) => seg.id === x.id)),
  }), [props.availData, r.id]);
  const cellLeft = (row: DraftRow, date: string) => roomsLeftOn(dataWithoutSelf, row.roomTypeId, date, r.channelCode);

  const preview = previewQuickEdit({
    hotelId: props.hotelId, accountId: props.accountId, segments, rows,
    removedIds: removedSegmentIds, plans: props.plans, roomTypes,
    rooms: props.rooms, typeNames: props.typeNames, overrides: props.overrides,
    basePeriods: props.basePeriods, restrictions: effectiveRestrictions, // AUDIT1256
    availData: props.availData, folioItems: fullFolio, invoices,
    currency: props.currency, businessDate, today: props.today,
    priceMode: canOverrideRate ? priceMode : "new", // AUDIT1256
  });
  const partitionError = perm.loading
    ? "Đang tải quyền của bạn ở tòa này..."
    : viewMode
    ? props.readOnlyReason ?? (!canEditRes ? "Vai của bạn không có quyền sửa đơn ở tòa này — Quick Edit chỉ xem được." : "Đơn này chỉ xem được các đoạn tách kỳ, không sửa được trong PMS.")
    : roomTypes.length === 0 || !originalRow
      ? "Đang tải dữ liệu Quick Edit — chờ một chút."
      : preview.error ?? "";
  const newTotal = preview.newTotal;
  const totalDelta = newTotal - bookedTotal;
  const cellPrice = (row: DraftRow, date: string): number | null => {
    const block = preview.blocks.find((b) => b.key === row.key);
    if (block?.nightlyTotals[date] != null) return block.nightlyTotals[date];
    // AUDIT1236-20261222: dem cua doan cu chua doi loai hien gia DA
    // CHOT cua dem do, khong hien gia goi hom nay (doan Deluxe tung
    // Override 890.000 ma o gia hien 1.271.000, lech NEW TOTAL).
    const seg = row.segmentId ? segmentById.get(row.segmentId) : undefined;
    if (seg && seg.roomTypeId === row.roomTypeId && seg.checkIn <= date && date < seg.checkOut
      && bookedNightly[date] != null) return bookedNightly[date];
    return planCellPrice(row, date);
  };
  const selectedDates = rows.flatMap((x) => x.dates);
  const addedCount = selectedDates.filter((d) => !nights.includes(d)).length;
  const removedCount = nights.filter((d) => !selectedDates.includes(d)).length;
  const totalNote = viewMode
    ? "Chỉ xem các đoạn tách kỳ: không đổi loại phòng, số phòng hay đêm trong popup này."
    : partitionError
      ? "Đang chọn dở hoặc còn lỗi ở trên — sửa xong rồi SAVE UPDATES một lần."
        : !preview.changed
        ? segments.length > 1
          ? "Đang xem tất cả đoạn: tick thêm đêm để gia hạn, bỏ tick đêm đầu/cuối để giảm ngày ở, ADD SPLIT, Remove, chuyển đêm giữa các đoạn hoặc đổi loại/phòng, rồi SAVE UPDATES một lần."
          : "Tick thêm đêm trước/sau kỳ ở để gia hạn, bỏ tick đêm đầu/cuối để giảm ngày ở, hoặc ADD SPLIT rồi chọn các đêm thuộc đoạn mới. Chưa đổi gì thì giữ nguyên tổng đã chốt."
        : `Một lần SAVE UPDATES áp dụng tất cả thay đổi: ${preview.blocks.length} đoạn${addedCount ? `, gia hạn thêm ${addedCount} đêm` : ""}${removedCount ? `, giảm ${removedCount} đêm` : ""}, tổng tiền phòng ${money(bookedTotal)} → ${money(newTotal)}${totalDelta !== 0 ? ` (chênh ${totalDelta > 0 ? "+" : "−"}${money(Math.abs(totalDelta))})` : " (không đổi tổng, override/giảm giá được giữ)"}. Đã thu ${money(preview.paid)} giữ nguyên; ${preview.balance < 0 ? `thừa ${money(-preview.balance)}, hoàn lại cho khách sau khi lưu` : preview.balance > 0 ? `còn nợ ${money(preview.balance)}` : "đủ tiền"}. Folio/khách đi cùng/ghi chú/phải thu của đoạn bị Remove chuyển về đoạn giữ lại.`;

  const lockedNight = (date: string) => {
    const seg = segments.find((x) => x.status === "in_house");
    return !!seg && date < minSplitDate(seg, businessDate, props.today);
  };
  // AUDIT1238-20261222: dem ngoai ky o cu ma het phong/dong ban/da qua
  // thi bam khong an nhu Cloudbeds (khong bao loi, khong doi tong).
  // AUDIT1256: past_dates (Quan ly/Admin) gia han vao ngay da qua duoc,
  // nhung khong truoc ngay lam viec da chot kiem dem.
  const earliestAdded = canPastDates ? (businessDate ?? "0000-01-01") : businessDate && businessDate > props.today ? businessDate : props.today;
  const blockedCell = (row: DraftRow, date: string) => {
    if (nights.includes(date) || ownerOf(date)) return false;
    if (date < earliestAdded) return true;
    const plan = planFor(row.roomTypeId);
    if (plan && props.restrictions[`${plan.id}|${date}`]?.stopSell) return true;
    return cellLeft(row, date) <= 0;
  };
  function toggleDate(row: DraftRow, date: string) {
    if (saving) return; // FREEZE1-20261217: dang luu thi khoa thao tac
    if (viewMode) { showToast(props.readOnlyReason ?? "Chỉ xem các đoạn tách kỳ.", "error"); return; }
    if (blockedCell(row, date)) return;
    if (lockedNight(date)) {
      showToast("Đêm này khách đã ở/đã chốt kiểm đêm — giữ nguyên đoạn đầu, chỉ tách các đêm còn lại.", "error");
      return;
    }
    const owner = ownerOf(date);
    if (owner?.key === row.key) {
      setRows((prev) => prev.map((x) => x.key === row.key ? { ...x, dates: x.dates.filter((d) => d !== date) } : x));
    } else if (owner) {
      setReplaceReq({ rowKey: row.key, date, fromKey: owner.key });
    } else {
      setRows((prev) => prev.map((x) => x.key === row.key ? { ...x, dates: [...x.dates, date] } : x));
    }
  }
  function doReplace() {
    if (saving || !replaceReq) return;
    setRows((prev) => prev.map((x) => {
      if (x.key === replaceReq.fromKey) return { ...x, dates: x.dates.filter((d) => d !== replaceReq.date) };
      if (x.key === replaceReq.rowKey) return { ...x, dates: [...x.dates, replaceReq.date] };
      return x;
    }));
    setReplaceReq(null);
  }
  function addSplit() {
    if (saving || viewMode) return;
    setRows((prev) => [...prev, { key: newKey(), roomTypeId: prev[prev.length - 1]?.roomTypeId ?? r.roomTypeId, roomNumber: "", dates: [] }]);
  }
  function removeRow(key: string) {
    if (saving || viewMode) return;
    setRows((prev) => {
      const index = prev.findIndex((x) => x.key === key);
      if (index < 0 || prev.length <= 1) return prev;
      const removed = prev[index];
      if (removed.segmentId) setRemovedSegmentIds((ids) => [...new Set([...ids, removed.segmentId as string])]);
      // FREEZE2: Remove bat ky doan nao (tru doan dang o, preview chan);
      // dem tra ve doan ke truoc, khong co thi doan ke sau.
      const keeperKey = (prev[index - 1] ?? prev[index + 1]).key;
      return prev.filter((x) => x.key !== key).map((x) =>
        x.key === keeperKey ? { ...x, dates: [...new Set([...x.dates, ...removed.dates])].sort() } : x);
    });
  }

  async function save() {
    if (!canEditRes) { showToast("Vai của bạn không có quyền sửa đơn ở tòa này.", "error"); return; } // AUDIT1256
    if (priceMode === "override" && !canOverrideRate) { showToast("Override giữ giá cũ cần quyền Override của FO Supervisor/Quản lý/Admin.", "error"); return; } // AUDIT1256
    if (loadError) { showToast(loadError, "error"); return; }
    if (!originalRow || roomTypes.length === 0) {
      showToast("Đang tải dữ liệu Quick Edit — chờ một chút rồi lưu lại.", "error");
      return;
    }
    if (partitionError) { showToast(partitionError, "error"); return; }
    if (!preview.changed) {
      showToast("Chưa thay đổi gì — tick thêm/bỏ tick đêm, ADD SPLIT, Remove, chuyển đêm hoặc đổi loại/phòng rồi SAVE UPDATES.", "error");
      return;
    }
    setSaving(true);
    try {
      const drag = props.initialSplit?.dragAudit;
      const summary = `${drag ? `Kéo thả Lịch phòng → Quick Edit tách kỳ ${r.guestName} (${r.id}): ${drag.oldRoomNumber ? `phòng ${drag.oldRoomNumber}` : "chưa gán phòng"} (${drag.oldRoomTypeName}) ${fmtD(drag.oldCheckIn)}→${fmtD(drag.oldCheckOut)} · từ ${fmtD(props.initialSplit!.fromDate)} sang ${props.typeNames[props.initialSplit!.roomTypeId] ?? props.initialSplit!.roomTypeId}${props.initialSplit!.roomNumber ? ` phòng ${props.initialSplit!.roomNumber}` : ""} · ` : `Quick Edit ${r.guestName}: `}${preview.blocks.map((b, i) =>
        `đoạn ${i + 1} ${fmtD(b.checkIn)}→${fmtD(b.checkOut)} ${props.typeNames[b.roomTypeId] ?? b.roomTypeId}${b.roomNumber ? ` phòng ${b.roomNumber}` : " chưa gán phòng"} ${money(b.totalAmount)}`).join(" · ")} · Tổng ${drag ? `${money(drag.oldTotalAmount)} → ` : ""}${money(newTotal)}`;
      for (const row of rows) if (!row.segmentId && row.dates.length > 0 && !stableSegmentIds.current[row.key])
        stableSegmentIds.current[row.key] = Array.from({ length: 10 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)]).join("");
      for (const b of preview.blocks) {
        const keeperId = b.segmentId ?? stableSegmentIds.current[b.key] ?? b.id;
        if (!stableFolioIds.current[keeperId])
          stableFolioIds.current[keeperId] = `fo-${Date.now()}-${keeperId}-quickedit`;
      }
      const result = await saveQuickEdit({
        hotelId: props.hotelId, accountId: props.accountId, segments, rows,
        removedIds: removedSegmentIds, plans: props.plans, roomTypes,
        rooms: props.rooms, typeNames: props.typeNames, overrides: props.overrides,
        basePeriods: props.basePeriods, restrictions: effectiveRestrictions, // AUDIT1256
        availData: props.availData, folioItems: fullFolio, invoices,
        currency: props.currency, businessDate, today: props.today,
        priceMode: canOverrideRate ? priceMode : "new", // AUDIT1256
        idempotencyKey, summary,
        auditDetails: drag ? { via: "calendar_drag_quick_edit", operation: "drag_split_room_type", confirmedBeforeOpen: drag.confirmed,
          reservationId: r.id, guestName: r.guestName, status: r.status, channelCode: r.channelCode,
          oldRoomNumber: drag.oldRoomNumber, oldRoomTypeId: drag.oldRoomTypeId, oldRoomTypeName: drag.oldRoomTypeName,
          oldCheckIn: drag.oldCheckIn, oldCheckOut: drag.oldCheckOut, oldTotalAmount: drag.oldTotalAmount,
          splitDate: props.initialSplit!.fromDate, targetRoomTypeId: props.initialSplit!.roomTypeId,
          targetRoomTypeName: props.typeNames[props.initialSplit!.roomTypeId] ?? props.initialSplit!.roomTypeId,
          targetRoomNumber: props.initialSplit!.roomNumber ?? null } : undefined,
        stableIds: { segmentIdByRowKey: stableSegmentIds.current, folioIdByKeeper: stableFolioIds.current, transferCache: stableTransferCache.current },
      });
      if (props.onQuickEditSaved) props.onQuickEditSaved(result.reservations, result.removedIds, result.folioItems);
      else props.onCombined?.(result.reservations, result.removedIds, result.folioItems);
      showToast(`Đã lưu Quick Edit ${result.reservations.length} đoạn · Tổng mới ${money(result.newTotal)}.`, "success");
      props.onClose();
    } catch (e) {
      showToast("Quick Edit không thành công (không đổi dữ liệu): " + (e instanceof Error ? e.message : String(e)), "error");
    } finally { setSaving(false); }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" onClick={() => { if (!saving) props.onClose(); }}>
      <div className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-xl bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between px-6 pt-5">
          <div>
            <div className="text-lg font-bold tracking-wide text-ink">QUICK EDIT</div>
            <div className="text-sm text-muted">{r.guestName} - {r.id} {segments.map((seg) => props.typeNames[seg.roomTypeId] ?? seg.roomTypeId).filter((x, i, a) => a.indexOf(x) === i).join(", ")}{viewMode ? " · Chỉ xem" : ""}</div>
          </div>
          <button onClick={props.onClose} disabled={saving} className="rounded-full px-2 text-xl text-muted hover:text-ink disabled:opacity-50" aria-label="Đóng">✕</button>
        </div>
        <div className="flex flex-wrap items-center gap-3 px-6 py-4">
          {!viewMode && (
            <button onClick={addSplit} disabled={saving} className="rounded-full bg-[#19b394] px-5 py-2 text-sm font-bold text-white transition hover:brightness-95 active:scale-[0.96]">
              ADD SPLIT
            </button>
          )}
          {viewMode && <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm font-medium text-warning">{props.readOnlyReason ?? "Chỉ xem các đoạn tách kỳ."}</p>}
          {!viewMode && <p className="text-sm text-muted">Tick thêm đêm để <b>gia hạn</b> · bỏ tick đêm đầu/cuối để <b>giảm ngày ở</b> · <b>ADD SPLIT</b> để tách thêm · <b>Remove</b> để bỏ đoạn · rồi <b>SAVE UPDATES</b> một lần.</p>}
          <div className="ml-auto flex gap-2">
            <button onClick={expandPrevious} disabled={saving || dayCount >= 366} title="Thêm 1 ngày ở đầu" className="cb-btn-ghost px-4 py-2 text-sm font-semibold transition hover:brightness-95 active:scale-[0.96] disabled:opacity-50">‹ PREVIOUS</button>
            <button onClick={expandNext} disabled={saving || dayCount >= 366} title="Thêm 1 ngày ở cuối" className="cb-btn-ghost px-4 py-2 text-sm font-semibold transition hover:brightness-95 active:scale-[0.96] disabled:opacity-50">NEXT ›</button>
          </div>
        </div>
        <div className="px-6 pb-2">
          <div ref={scrollRef} className="overflow-x-auto">
          <div style={{ minWidth: `max(100%, ${dayCount * 112}px)` }}>
          <div className="grid rounded-t-lg bg-surface-muted text-center" style={{ gridTemplateColumns: `repeat(${dayCount}, minmax(104px, 1fr))` }}>
            {monthSegments.map((m, i) => (
              <div key={m.label + i} className="px-3 pt-2 text-left text-xs font-bold text-muted" style={{ gridColumn: `span ${m.span}` }}>{m.label}</div>
            ))}
            {week.map((d) => (
              <div key={d} className="py-2">
                <div className="text-xs font-semibold text-muted">{WEEKDAY[new Date(d + "T00:00:00Z").getUTCDay()]}</div>
                <div className="text-sm font-bold text-ink">{d.slice(8, 10)}</div>
              </div>
            ))}
          </div>
          {rows.map((row, rowIndex) => (
            <div key={row.key} className="border-t border-line bg-surface-muted/60 px-3 py-3">
              <div className="grid max-w-[920px] grid-cols-[1fr_90px_1fr_auto] items-end gap-3">
                <label className="text-xs font-semibold text-muted">Accommodation Type
                  <select value={row.roomTypeId} disabled={saving || viewMode || segmentById.get(row.segmentId ?? "")?.status === "in_house"}
                    title={segmentById.get(row.segmentId ?? "")?.status === "in_house" ? "Khách đang ở đoạn này: giữ nguyên loại phòng, ADD SPLIT cho các đêm còn lại" : undefined}
                    onChange={(e) => setRows((prev) => prev.map((x) => x.key === row.key
                      ? { ...x, roomTypeId: e.target.value, roomNumber: props.rooms.find((rm) => rm.number === x.roomNumber)?.roomTypeId === e.target.value ? x.roomNumber : "" }
                      : x))}
                    className="cb-input-pill mt-1 w-full px-3 py-2 text-sm font-semibold text-ink">
                    {(roomTypes.length ? roomTypes : Object.entries(props.typeNames).map(([id, name]) => ({ id, name } as RoomType)))
                      .filter((t) => t.active !== false)
                      .map((t) => <option key={t.id} value={t.id}>{t.name.toUpperCase()}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-muted">Quantity
                  <select value="1" disabled className="cb-input-pill mt-1 w-full px-3 py-2 text-sm text-ink">
                    <option value="1">1</option>
                  </select>
                </label>
                <label className="text-xs font-semibold text-muted">Accommodation Name
                  <select value={row.roomNumber} disabled={saving || viewMode || segmentById.get(row.segmentId ?? "")?.status === "in_house"}
                    title={segmentById.get(row.segmentId ?? "")?.status === "in_house" ? "Khách đang ở đoạn này: giữ nguyên phòng, ADD SPLIT cho các đêm còn lại" : undefined}
                    onChange={(e) => setRows((prev) => prev.map((x) => x.key === row.key ? { ...x, roomNumber: e.target.value } : x))}
                    className="cb-input-pill mt-1 w-full px-3 py-2 text-sm font-semibold text-ink">
                    <option value="">N/A</option>
                    {props.rooms.filter((rm) => rm.roomTypeId === row.roomTypeId)
                      .map((rm) => <option key={rm.number} value={rm.number}>{rm.number}</option>)}
                  </select>
                </label>
                {rows.length > 1 && !viewMode && segmentById.get(row.segmentId ?? "")?.status !== "in_house" ? (
                  <button onClick={() => removeRow(row.key)} disabled={saving} className="pb-2 text-sm font-semibold text-ink transition hover:text-danger active:scale-[0.96]">
                    Remove <span className="text-danger">⊗</span>
                  </button>
                ) : <span className="pb-2 text-sm text-muted" title={segmentById.get(row.segmentId ?? "")?.status === "in_house" ? "Khách đang ở đoạn này — không Remove được" : "Cần ít nhất 1 đoạn"}>Remove</span>}
              </div>
              <div className="mt-3 grid gap-px overflow-hidden rounded-lg bg-line" style={{ gridTemplateColumns: `repeat(${dayCount}, minmax(104px, 1fr))` }}>
                {week.map((date) => {
                  const selected = row.dates.includes(date);
                  const blocked = blockedCell(row, date);
                  const clickable = !lockedNight(date) && !blocked;
                  const price = cellPrice(row, date);
                  return (
                    <button key={date} disabled={saving || viewMode || !clickable} onClick={() => toggleDate(row, date)}
                      title={blocked ? "Đêm này hết phòng / đang đóng bán — không gia hạn vào được" : undefined}
                      className={`min-h-[76px] px-1 py-2 text-center transition active:scale-[0.96] ${
                        selected ? "bg-primary-soft" : "bg-surface hover:brightness-95"
                      } ${clickable && !viewMode ? "cursor-pointer" : "cursor-not-allowed"} ${blocked || (lockedNight(date) && !selected) ? "opacity-45" : ""}`}>
                      <div className={`text-xs ${cellLeft(row, date) <= 0 ? "font-bold text-danger" : "text-muted"}`}>{cellLeft(row, date) <= 0 ? "⊘" : cellLeft(row, date)}</div>
                      <div className="mt-1 text-xs font-medium text-ink">{price == null ? "—" : money(price)}</div>
                      <div className={`mt-1 text-base font-bold ${selected ? "text-primary" : "text-muted"}`}>
                        {selected ? "✓" : "☐"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          </div>
          </div>
          {!viewMode && preview.changed && !partitionError && (
            <div className="flex flex-wrap gap-4 bg-surface-muted px-3 py-2 text-sm">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="radio" name="qe-price-mode" checked={priceMode === "new"} onChange={() => setPriceMode("new")} />
                Áp giá loại phòng mới{priceMode === "new" && totalDelta !== 0 ? ` (${totalDelta > 0 ? "+" : "−"}${money(Math.abs(totalDelta))})` : ""}
              </label>
              <label className={`flex items-center gap-2 ${canOverrideRate ? "cursor-pointer" : "cursor-not-allowed opacity-50"}`}
                title={canOverrideRate ? "Đổi loại phòng nhưng giữ nguyên tổng tiền đã chốt" : "Override cần quyền của FO Supervisor/Quản lý/Admin, và chỉ với đơn trực tiếp"}>
                <input type="radio" name="qe-price-mode" checked={priceMode === "override"} disabled={!canOverrideRate}
                  onChange={() => setPriceMode("override")} />
                Override — giữ giá đã chốt các đêm cũ{addedCount || removedCount ? " (đêm thêm tính giá gói, đêm bỏ trừ giá đã chốt)" : `, tổng ${money(bookedTotal)}`}
              </label>
            </div>
          )}
          <div className="bg-surface-muted px-3 py-2 text-right text-sm font-bold text-ink">
            NEW TOTAL: {money(newTotal)}
            <span className="ml-2 text-xs font-medium text-muted">(tổng đã chốt {money(bookedTotal)})</span>
          </div>
          <p className="mt-2 text-xs text-muted">{totalNote} Tổng này là tiền phòng; dịch vụ/điều chỉnh trong Folio giữ theo đoạn, đoạn bị Remove chuyển về đoạn giữ lại.</p>
          {r.groupId && (
            <p className="mt-2 rounded-lg bg-primary-soft px-3 py-2 text-sm text-ink">
              Đơn thuộc nhóm nhiều phòng: Quick Edit chỉ tách phòng/đơn này, các phòng khác trong nhóm giữ nguyên; đoạn mới vẫn thuộc cùng nhóm.
            </p>
          )}
          {(loadError || partitionError) && (
            <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{loadError || partitionError}</p>
          )}
          {segments.some((seg) => seg.status === "in_house") && (
            <p className="mt-2 text-xs text-muted">Khách đã nhận phòng: gói giá đã khoá — tách chỉ để đổi phòng/loại phòng các đêm còn lại. Giảm giá dùng Adjustment, phát sinh dùng Add Products + Add Payment trong Folio.</p>
          )}
        </div>
        <div className="flex justify-end gap-2 px-6 py-5">
          <button onClick={() => void save()} disabled={saving || viewMode || !canEditRes} title={!canEditRes ? "Vai của bạn không có quyền sửa đơn ở tòa này" : undefined}
            className="rounded-full bg-primary px-6 py-2.5 text-sm font-bold text-white transition hover:brightness-95 active:scale-[0.96] disabled:opacity-50">
            {saving ? "ĐANG LƯU..." : "SAVE UPDATES"}
          </button>
          <button onClick={props.onClose} disabled={saving} className="cb-btn-ghost px-6 py-2.5 text-sm font-bold">{viewMode ? "CLOSE" : "CANCEL"}</button>
        </div>
      </div>
      {replaceReq && (
        <div className="fixed inset-0 z-[90] flex items-start justify-center p-4 pt-[18vh]" onClick={(e) => e.stopPropagation()}>
          <div className="w-full max-w-xl overflow-hidden rounded-xl bg-surface shadow-2xl">
            <div className="flex items-center justify-between bg-danger px-5 py-3 text-white">
              <span className="font-bold tracking-wide">ERROR</span>
              <button onClick={() => setReplaceReq(null)} disabled={saving} className="px-2 text-lg disabled:opacity-50" aria-label="Đóng">✕</button>
            </div>
            <p className="px-5 py-5 text-sm text-ink">
              You have already selected a room type for this date. Would you like to replace it with this room type?
            </p>
            <div className="flex justify-end gap-2 px-5 pb-5">
              <button onClick={doReplace} disabled={saving} className="rounded-full bg-primary px-6 py-2.5 text-sm font-bold text-white transition hover:brightness-95 active:scale-[0.96]">REPLACE</button>
              <button onClick={() => setReplaceReq(null)} disabled={saving} className="cb-btn-ghost px-6 py-2.5 text-sm font-bold">{viewMode ? "CLOSE" : "CANCEL"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
