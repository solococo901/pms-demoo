"use client";
// AUDIT1256-20261223 — edit/override_rate/override_restrictions/past_dates theo quyen toa.
// AUDIT1226-20261221 — don tren 14 dem: gop thang thu gon mac dinh, bam moi mo tung dem (mau AUDIT1225).
// CURR3-20261218 — tien te khach san VND/USD dung luat so le.
// FREEZE2-20261217 — Override chi admin + don truc tiep that.
// CASE39FIX-20261215 — the bi tu choi + go ma ban sua khoi giao dien.
// CASE35FIX5-20261215 — Cloudbeds OTA: chan doi loai don kenh trong PMS.
// CASE35FIX4-20261215 — khoa goi gia sau nhan phong + Base/OTA.
// CASE20FIX-20261213 — Search/Edit kiem tra phong vat ly da gan tren ton moi.
// EDITRES1 — Edit Reservation dung chung cho chi tiet don + panel danh sach.
// Chi sua ky o; thong tin khach o tab Khach, yeu cau dac biet o chi tiet don.

import { useEffect, useMemo, useState } from "react";
import { NEGATIVE_MONEY_ERROR, useMinusAttempt } from "@/lib/money-input"; // NOMINUS2-20261217
import { DatePicker } from "@/components/DatePicker";
import { useHotelPermissions } from "@/lib/current-role"; // AUDIT1256-20261223
import { getChannelName, type BaseRatePeriod, type FolioItem, type RatePlan, type Reservation, type RoomType, type TaxSnapshot } from "@/lib/mock-data";
import {
  applyNightlyRates,
  channelPreservedBreakdown,
  channelRoomTypeChangeError,
  channelSameNights,
  isTrueChannelBooking,
  editNightlyRatesFor,
  buildRoomTaxSnapshot,
  canEdit,
  computeTaxLines,
  folioExtrasTotal,
  isCancelledOrNoShow,
  issuedInvoiceEditWarning,
  terminalFolioTotals,
  loadTaxTables,
  loadFreshAvailabilityData, // CASE20FIX-20261213
  nightsBetween,
  priceBreakdown,
  roomsLeftRange,
  validateEdit,
  type AvailabilityData,
  type PriceBreakdown,
  type StayRestrictions,
} from "@/lib/booking-rules";

export type EditPriceMode = "continue" | "override";
export type EditTaxMode = "keep" | "recalculate";
export type EditReservationDraft = {
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  roomTypeId: string;
  ratePlanId: string;
  breakdown: PriceBreakdown;
  computedTotal: number;
  finalTotal: number;
  priceMode: EditPriceMode;
  taxMode: EditTaxMode;
  taxSnapshot?: TaxSnapshot;
};

type Criteria = { checkIn: string; checkOut: string; adults: number; children: number };
type Result = {
  key: string;
  roomType: RoomType;
  plan: RatePlan;
  breakdown: PriceBreakdown;
  roomsLeft: number;
  worstDate: string | null;
  ok: boolean;
  error?: string;
  warnings: string[];
};

export function editFinalTotal(oldTotal: number, computedTotal: number, mode: EditPriceMode, stayUnchanged: boolean, channelPreserved = false): number {
  return stayUnchanged || channelPreserved || mode === "override" ? oldTotal : computedTotal;
}
export function canUseOverride(hasOverridePermission: boolean, booking: Reservation): boolean {
  // AUDIT1256-20261223: Override theo quyen reservations.override_rate
  // (FO Supervisor/Quan ly/Admin), khong con chi admin; don kenh van khong.
  return hasOverridePermission && !isTrueChannelBooking(booking);
}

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

const addDays = (d: string, n: number) => {
  const t = new Date(d + "T00:00:00Z").getTime() + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
};

export default function EditReservation(props: {
  hotelId: string;
  booking: Reservation;
  accommodations: Reservation[];
  roomTypes: RoomType[];
  ratePlans: RatePlan[];
  availData: AvailabilityData;
  priceOverrides: Record<string, number>;
  baseRatePeriods: BaseRatePeriod[];
  restrictions: StayRestrictions;
  folioItems: FolioItem[];
  allFolioItems?: FolioItem[]; // CASE6FIX2-20261213
  issuedInvoices?: { number: string }[]; // CASE11FIX-20261213
  today: string;
  role: string | null;
  currency?: string;
  formatMoney: (n: number) => string;
  askConfirm: (message: string, label?: string) => Promise<boolean>;
  compact?: boolean;
  guestInfoHint?: string;
  onSelectAccommodation?: (booking: Reservation) => void;
  onCancel: () => void;
  onSave: (draft: EditReservationDraft) => Promise<string | null>;
}) {
  const { booking } = props;
  const perm = useHotelPermissions(props.hotelId); // AUDIT1256-20261223
  const canEditRes = perm.can("reservations.edit");
  const canOverrideRate = perm.can("reservations.override_rate");
  const canOverrideRestrictions = perm.can("reservations.override_restrictions");
  const canPastDates = perm.can("reservations.past_dates");
  const permTitle = (ok: boolean, label: string) => (ok ? undefined : `Vai của bạn không có quyền ${label} ở tòa này`);
  // AUDIT1256: thieu folio.view thi an moi so tien trong popup sua don.
  const fmtMoneyPerm = (n: number) => (perm.can("folio.view") ? props.formatMoney(n) : "—");
  // AUDIT1256: vuot han che ban chi bo min/max stay + CTA/CTD; dong ban (stop-sell) van chan.
  const effectiveRestrictions: StayRestrictions = canOverrideRestrictions
    ? Object.fromEntries(Object.entries(props.restrictions).map(([k, v]) => [k, { stopSell: v.stopSell }]))
    : props.restrictions;
  const minus = useMinusAttempt(); // NOMINUS2-20261217
  const initialCriteria: Criteria = {
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    adults: booking.adults ?? booking.guests,
    children: booking.children ?? 0,
  };
  const [criteria, setCriteria] = useState<Criteria>(initialCriteria);
  const [searched, setSearched] = useState<Criteria>(initialCriteria);
  const [draft, setDraft] = useState<Criteria & { roomTypeId: string; ratePlanId: string }>({
    ...initialCriteria,
    roomTypeId: booking.roomTypeId,
    ratePlanId: booking.ratePlanId,
  });
  const [selectedKey, setSelectedKey] = useState(`${booking.roomTypeId}|${booking.ratePlanId}`);
  const [priceMode, setPriceMode] = useState<EditPriceMode>("continue");
  const [taxMode, setTaxMode] = useState<EditTaxMode>("keep");
  const [newTaxSnapshot, setNewTaxSnapshot] = useState<TaxSnapshot | null>(null);
  const [taxLoaded, setTaxLoaded] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [freshAvail, setFreshAvail] = useState<AvailabilityData>(props.availData); // CASE20FIX-20261213
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    let on = true;
    loadTaxTables(props.hotelId).then((t) => {
      if (!on) return;
      setTaxLoaded(t.loaded);
      setNewTaxSnapshot(t.loaded ? buildRoomTaxSnapshot(t.taxes, t.sourceAssignments, booking.sourceId ?? null) : null);
    }).catch(() => { if (on) setTaxLoaded(false); });
    return () => { on = false; };
  }, [props.hotelId, booking.sourceId]);

  const criteriaDirty = JSON.stringify(criteria) !== JSON.stringify(searched);
  const effectiveBooking = freshAvail.reservations.find((r) => r.id === booking.id) ?? booking; // CASE20FIX-20261213
  const dataWithoutSelf = useMemo<AvailabilityData>(() => ({
    ...freshAvail,
    reservations: freshAvail.reservations.filter((r) => r.id !== booking.id),
  }), [freshAvail, booking.id]);

  const results = useMemo<Result[]>(() => {
    const out: Result[] = [];
    const types = props.roomTypes.filter((t) => t.active !== false || t.id === booking.roomTypeId);
    for (const roomType of types) {
      const plans = props.ratePlans.filter((p) => p.channelCode === booking.channelCode && p.roomTypeId === roomType.id);
      const currentPlan = props.ratePlans.find((p) => p.id === booking.ratePlanId);
      if (roomType.id === booking.roomTypeId && currentPlan && !plans.some((p) => p.id === currentPlan.id)) plans.push(currentPlan);
      for (const plan of plans) {
        const check = validateEdit({
          data: freshAvail,
          checkIn: searched.checkIn,
          checkOut: searched.checkOut,
          adults: searched.adults,
          children: searched.children,
          maxOccupancy: roomType.maxOccupancy,
          roomTypeId: roomType.id,
          plan,
          allPlans: props.ratePlans,
          overrides: props.priceOverrides,
          // CASE3FIX-20261213: chi giu snapshot gia dem cu cho dung
          // loai/goi/ngay hien tai; loai khac tinh theo goi rieng.
          nightlyRates: editNightlyRatesFor(booking, roomType.id, plan.id, searched.checkIn, searched.checkOut),
          baseRatePeriods: props.baseRatePeriods,
          restrictions: effectiveRestrictions, // AUDIT1256-20261223
          channelCode: booking.channelCode,
          isLongStay: booking.isLongStay,
          currency: props.currency,
          today: canPastDates && searched.checkIn < props.today ? searched.checkIn : props.today, // AUDIT1256: past_dates
          booking: effectiveBooking,
        });
        const rawBreakdown = check.breakdown ?? applyNightlyRates(
          priceBreakdown(plan, props.ratePlans, searched.checkIn, searched.checkOut, searched.adults, searched.children, props.priceOverrides, props.baseRatePeriods, props.currency),
          editNightlyRatesFor(booking, roomType.id, plan.id, searched.checkIn, searched.checkOut),
        );
        // CASE2FIX-20261213: ket qua Search cua don kenh cung so dem
        // hien tong tien kenh cu, khong hien gia goi PMS ngay moi.
        const breakdown = channelPreservedBreakdown(booking, searched.checkIn, searched.checkOut, rawBreakdown, props.currency) ?? rawBreakdown;
        const left = roomsLeftRange(dataWithoutSelf, roomType.id, searched.checkIn, searched.checkOut, booking.channelCode);
        const channelTypeBlock = channelRoomTypeChangeError(booking, roomType.id);
        const typeBlock = !channelTypeBlock.ok ? channelTypeBlock.error
          : booking.status === "in_house" && roomType.id !== booking.roomTypeId
          ? "Đơn đang ở không đổi loại phòng cho cả kỳ — dùng Tách kỳ cho các đêm còn lại."
          : booking.status === "in_house" && plan.id !== booking.ratePlanId
            ? "Gói giá đã khoá sau khi nhận phòng — không đổi gói/giá ở đây. Giảm giá dùng Điều chỉnh (Adjustment), phát sinh dùng Thêm sản phẩm/dịch vụ (Add Products) và Thu tiền (Add Payment) trong Folio."
            : undefined;
        out.push({
          key: `${roomType.id}|${plan.id}`,
          roomType,
          plan,
          breakdown,
          roomsLeft: left.minLeft,
          worstDate: left.worstDate,
          ok: check.ok && !typeBlock,
          error: typeBlock ?? check.error,
          warnings: check.warnings,
        });
      }
    }
    return out.sort((a, b) => Number(b.ok) - Number(a.ok) || a.breakdown.grandTotal - b.breakdown.grandTotal);
  }, [props, searched, dataWithoutSelf, booking, freshAvail, effectiveBooking]);

  const draftPlan = props.ratePlans.find((p) => p.id === draft.ratePlanId);
  const rawDraftBreakdown = draftPlan
    ? applyNightlyRates(priceBreakdown(draftPlan, props.ratePlans, draft.checkIn, draft.checkOut, draft.adults, draft.children, props.priceOverrides, props.baseRatePeriods, props.currency), editNightlyRatesFor(booking, draft.roomTypeId, draft.ratePlanId, draft.checkIn, draft.checkOut)) // CASE3FIX-20261213
    : null;
  const draftBreakdown = rawDraftBreakdown
    ? channelPreservedBreakdown(booking, draft.checkIn, draft.checkOut, rawDraftBreakdown, props.currency) ?? rawDraftBreakdown
    : null;
  const stayUnchanged = draft.checkIn === booking.checkIn && draft.checkOut === booking.checkOut &&
    draft.roomTypeId === booking.roomTypeId && draft.ratePlanId === booking.ratePlanId &&
    draft.adults === (booking.adults ?? booking.guests) && draft.children === (booking.children ?? 0);
  const computedTotal = draftBreakdown?.grandTotal ?? 0;
  const finalTotal = editFinalTotal(booking.totalAmount, computedTotal, priceMode, stayUnchanged, channelSameNights(booking, draft.checkIn, draft.checkOut));
  const difference = finalTotal - booking.totalAmount;
  const overrideAllowed = canUseOverride(canOverrideRate, booking); // AUDIT1256-20261223
  const draftChanged = !stayUnchanged;
  const selectedResult = results.find((r) => r.key === selectedKey);

  const nightlyForTax = (draftBreakdown?.perNight ?? []).map((n, i, all) => {
    if (n.price === null || i !== all.length - 1) return n;
    return { ...n, price: Math.max(0, n.price + finalTotal - computedTotal) };
  });
  const taxBooking = taxMode === "recalculate" && newTaxSnapshot ? { ...booking, taxSnapshot: newTaxSnapshot } : booking;
  const taxLines = computeTaxLines({ booking: taxBooking, items: props.folioItems, nightlyPrices: nightlyForTax, currency: props.currency });
  const extrasTotal = folioExtrasTotal(props.folioItems);
  const balance = finalTotal + extrasTotal + taxLines.vatService + taxLines.roomExclusive - booking.paidAmount - (booking.transferredAmount ?? 0);

  async function runSearch() {
    if (!canEditRes) { setError("Vai của bạn không có quyền sửa đơn ở tòa này — chỉ xem được."); return; } // AUDIT1256
    if (minus.minusAttempt) { setError(NEGATIVE_MONEY_ERROR); return; }
    setError("");
    if (!criteria.checkIn || !criteria.checkOut || criteria.checkOut <= criteria.checkIn) {
      setError("Ngày đi phải sau ngày đến.");
      return;
    }
    if (!Number.isFinite(criteria.adults) || criteria.adults < 1 || !Number.isFinite(criteria.children) || criteria.children < 0) { // CASE5FIX-20261213
      setError("Phải có ít nhất 1 người lớn và số trẻ em không âm.");
      return;
    }
    const editable = canEdit(booking);
    if (!editable.ok) {
      setError(editable.error ?? "Không sửa được đơn này.");
      return;
    }
    // CASE20FIX-20261213: Search tren ton/phong moi nhat.
    setSearching(true);
    const fresh = await loadFreshAvailabilityData(props.hotelId, props.availData.checkInTime);
    setSearching(false);
    if (!fresh.data) {
      setError(`Không kiểm tra được tồn phòng mới nhất (${fresh.error ?? "lỗi tải dữ liệu"}) — chưa Search để tránh báo còn phòng giả.`);
      return;
    }
    setFreshAvail(fresh.data);
    setSearched(criteria);
  }

  function updateDraft() {
    if (!canEditRes) { setError("Vai của bạn không có quyền sửa đơn ở tòa này — chỉ xem được."); return; } // AUDIT1256
    if (minus.minusAttempt) { setError(NEGATIVE_MONEY_ERROR); return; }
    if (criteriaDirty) {
      setError("Tiêu chí đã đổi — bấm Search để kiểm tra phòng trống và giá mới trước khi Update.");
      return;
    }
    if (!selectedResult) {
      setError("Chưa chọn loại phòng / gói giá trong kết quả Search.");
      return;
    }
    if (!selectedResult.ok) {
      setError(selectedResult.error ?? "Lựa chọn này không đặt được.");
      return;
    }
    setDraft({ ...searched, roomTypeId: selectedResult.roomType.id, ratePlanId: selectedResult.plan.id });
    setPriceMode("continue");
    setError("");
  }

  async function save() {
    if (!canEditRes) return setError("Vai của bạn không có quyền sửa đơn ở tòa này — chỉ xem được."); // AUDIT1256
    if (draft.checkIn < props.today && draft.checkIn !== booking.checkIn && !canPastDates)
      return setError("Ngày đến đã qua — sửa đơn về ngày quá khứ cần quyền của Quản lý tòa/Admin."); // AUDIT1256
    if (minus.minusAttempt) return setError(NEGATIVE_MONEY_ERROR); // NOMINUS2-20261217
    // CASE5FIX-20261213: ban nhap 0 nguoi lon khong bao gio luu duoc,
    // ke ca khi tieu chi Search bi sua sau khi da Update.
    if (!Number.isFinite(draft.adults) || draft.adults < 1) return setError("Phải có ít nhất 1 người lớn.");
    if (!Number.isFinite(draft.children) || draft.children < 0) return setError("Số trẻ em không âm.");
    if (!draftPlan || !draftBreakdown) return setError("Chưa chọn gói giá hợp lệ.");
    if (criteriaDirty) return setError("Tiêu chí Search đã đổi nhưng chưa bấm Search/Update — bản nháp chưa gồm thay đổi đó.");
    if (selectedKey !== `${draft.roomTypeId}|${draft.ratePlanId}` || searched.checkIn !== draft.checkIn || searched.checkOut !== draft.checkOut || searched.adults !== draft.adults || searched.children !== draft.children)
      return setError("Lựa chọn trong kết quả Search chưa vào bản nháp — bấm Update trước khi Save Updates.");
    const channelTypeErr = channelRoomTypeChangeError(booking, draft.roomTypeId); // CASE35FIX5-20261215
    if (!channelTypeErr.ok) return setError(channelTypeErr.error ?? "Đơn kênh không đổi loại phòng trong PMS được.");
    if (booking.status === "in_house" && draft.ratePlanId !== booking.ratePlanId)
      return setError("Gói giá đã khoá sau khi nhận phòng — không đổi gói/giá ở đây. Giảm giá dùng Điều chỉnh (Adjustment), phát sinh dùng Thêm sản phẩm/dịch vụ (Add Products) và Thu tiền (Add Payment) trong Folio.");
    if (priceMode === "override" && !overrideAllowed) return setError("Override giữ giá cũ cần quyền Override của FO Supervisor/Quản lý/Admin; đơn kênh không sửa giá tay."); // AUDIT1256
    if (taxMode === "recalculate" && !newTaxSnapshot) return setError("Chưa tải được bảng thuế hiện tại — giữ cấu hình thuế hiện tại hoặc tải lại trang.");
    const invWarn = issuedInvoiceEditWarning(props.issuedInvoices ?? []);
    if (invWarn && draftChanged && !(await props.askConfirm(`${invWarn}\n\nVẫn Save Updates?`, "Save Updates"))) return setError("Chưa lưu — kiểm tra hoá đơn đã xuất trước khi sửa đơn.");
    setSaving(true);
    const err = await props.onSave({
      ...draft,
      breakdown: draftBreakdown,
      computedTotal,
      finalTotal,
      priceMode,
      taxMode,
      taxSnapshot: taxMode === "recalculate" ? newTaxSnapshot ?? undefined : undefined,
    });
    setSaving(false);
    if (err) setError(err);
  }

  async function selectAccommodation(next: Reservation) {
    if (minus.minusAttempt) { setError(NEGATIVE_MONEY_ERROR); return; }
    if (next.id === booking.id || !props.onSelectAccommodation) return;
    if (draftChanged && !(await props.askConfirm("Bản nháp sửa kỳ ở chưa lưu sẽ bị bỏ khi chuyển sang phòng/đoạn khác. Vẫn chuyển?", "Chuyển phòng/đoạn"))) return;
    props.onSelectAccommodation(next);
  }

  const inputCls = "w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition hover:border-primary focus:border-primary focus:ring-2 focus:ring-primary-soft";
  const roomTypeName = (id: string) => props.roomTypes.find((t) => t.id === id)?.name ?? id;

  return (
    <div className="text-sm">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <div className="text-lg font-bold text-ink">Edit Reservation · {booking.id}</div>
          <div className="text-sm text-muted">{booking.guestName} · {getChannelName(booking.channelCode)} · {props.guestInfoHint ?? "Thông tin khách sửa ở tab Khách"}</div>
        </div>
        <button type="button" onClick={props.onCancel} aria-label="Đóng Edit Reservation" className="cb-btn-ghost flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm">✕</button>
      </div>

      {!perm.loading && !canEditRes && (
        <p className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Vai của bạn chỉ xem được đơn này — sửa ngày/loại phòng/giá cần quyền “Sửa đơn” ở tòa này.</p>
      )}
      {issuedInvoiceEditWarning(props.issuedInvoices ?? []) && (
        <p className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">⚠ {issuedInvoiceEditWarning(props.issuedInvoices ?? [])}</p>
      )}
      {booking.status === "in_house" && (
        <p className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
          Gói giá đã khoá sau khi nhận phòng — Edit Reservation không đổi gói/giá cho đơn đang ở. Giảm giá: Folio → Điều chỉnh (Adjustment). Phát sinh: Folio → Thêm sản phẩm/dịch vụ (Add Products) rồi Thu tiền (Add Payment). Đơn trực tiếp đổi loại phòng các đêm còn lại: dùng Tách kỳ, đoạn sau theo gói Base của loại mới hoặc Override giữ giá cũ. Đơn kênh đổi loại phòng phải sửa trên OTA rồi kéo revision về.
        </p>
      )}
      {booking.status !== "in_house" && (
        <p className="mb-4 rounded-lg bg-primary-soft px-3 py-2 text-xs text-muted">Khách chưa nhận phòng: đơn trực tiếp có thể đổi gói Base áp dụng cho kỳ ở/đoạn sau; gói chỉ khoá sau khi nhận phòng. Đơn kênh không đổi loại phòng trong PMS.</p>
      )}
      {isTrueChannelBooking(booking) && (
        <p className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
          Đơn kênh {getChannelName(booking.channelCode)}: không đổi loại phòng trong PMS. Hãy sửa loại phòng trên extranet {getChannelName(booking.channelCode)} hoặc để khách sửa trên cổng khách của kênh, rồi kéo revision về PMS; giá lấy theo revision của kênh. Trong PMS chỉ gán/đổi phòng vật lý cùng loại phòng. Đổi số đêm cũng phải sửa trên kênh rồi kéo revision về.
        </p>
      )}

      <div className={`grid gap-4 ${props.compact ? "" : "lg:grid-cols-[260px_minmax(0,1fr)]"}`}>
        <aside className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wide text-muted">Chỗ ở trong đơn</div>
          {props.accommodations.map((item, index) => {
            const current = item.id === booking.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => void selectAccommodation(item)}
                aria-current={current ? "true" : undefined}
                className={`w-full rounded-xl border p-3 text-left transition hover:border-primary hover:bg-primary-soft active:scale-[0.99] ${current ? "border-primary bg-primary-soft" : "border-line bg-surface"}`}
              >
                <span className="block font-semibold text-ink">{roomTypeName(item.roomTypeId)}{item.roomNumbers.length ? ` · Phòng ${item.roomNumbers.join(", ")}` : " · Chưa gán phòng"}</span>
                <span className="mt-1 block text-xs text-muted">{fmtDate(item.checkIn)} → {fmtDate(item.checkOut)} · {nightsBetween(item.checkIn, item.checkOut)} đêm · {item.adults ?? item.guests} người lớn{(item.children ?? 0) > 0 ? `, ${item.children} trẻ em` : ""}</span>
                <span className="mt-1 block text-xs text-muted">{current ? "Đang sửa" : props.accommodations.length > 1 ? `Phòng/đoạn ${index + 1} · bấm để mở` : ""} · {fmtMoneyPerm(isCancelledOrNoShow(item) ? terminalFolioTotals(item, (props.allFolioItems ?? props.folioItems).filter((f) => f.reservationId === item.id)).totalDue : item.totalAmount)}{isCancelledOrNoShow(item) ? ` (trước ${item.status === "cancelled" ? "huỷ" : "không đến"} ${fmtMoneyPerm(item.totalAmount)})` : ""}</span>
              </button>
            );
          })}
          <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-muted">Quick Edit, Edit Price và thêm phòng thuộc đợt 2; đợt này sửa một phòng/đoạn mỗi lần.</p>
        </aside>

        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-line p-4">
            <div className="mb-3 font-semibold text-ink">Tìm chỗ ở còn trống</div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_120px_120px_auto]">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted">Ngày đến</span>
                <DatePicker value={criteria.checkIn} onChange={(v) => setCriteria((c) => ({ ...c, checkIn: v, checkOut: v && c.checkOut <= v ? addDays(v, 1) : c.checkOut }))} fullWidth />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted">Ngày đi</span>
                <DatePicker value={criteria.checkOut} onChange={(v) => setCriteria((c) => ({ ...c, checkOut: v }))} min={criteria.checkIn ? addDays(criteria.checkIn, 1) : undefined} rangeStart={criteria.checkIn || undefined} fullWidth />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted">Người lớn</span>
                <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="number" min={1} className={inputCls} value={criteria.adults} onChange={(e) => setCriteria((c) => ({ ...c, adults: Number(e.target.value) }))} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted">Trẻ em</span>
                <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="number" min={0} className={inputCls} value={criteria.children} onChange={(e) => setCriteria((c) => ({ ...c, children: Number(e.target.value) }))} />
              </label>
              <button type="button" onClick={() => void runSearch()} disabled={searching || minus.minusAttempt || !canEditRes} title={permTitle(canEditRes, "sửa đơn")} className="cb-btn-primary self-end px-5 py-2.5 text-sm disabled:opacity-60">{searching ? "Đang kiểm tra…" : "Search"}</button>
            </div>
            {criteriaDirty && <p className="mt-2 text-xs text-warning">Tiêu chí đã đổi — bấm Search để cập nhật kết quả.</p>}
            {(!Number.isFinite(criteria.adults) || criteria.adults < 1) && <p className="mt-2 text-xs font-medium text-danger">Phải có ít nhất 1 người lớn.</p>}
            {minus.minusAttempt && <p className="mt-2 text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</p>}
          </section>

          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-ink">Kết quả · {fmtDate(searched.checkIn)} → {fmtDate(searched.checkOut)} · {nightsBetween(searched.checkIn, searched.checkOut)} đêm</div>
              <button type="button" onClick={updateDraft} disabled={minus.minusAttempt || criteriaDirty || !selectedResult?.ok || !canEditRes} title={permTitle(canEditRes, "sửa đơn")} className="cb-btn-primary px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50">Update</button>
            </div>
            {results.length === 0 && <p className="rounded-xl border border-line p-4 text-muted">Kênh này chưa có gói giá nào cho các loại phòng đang bán.</p>}
            {results.map((result) => {
              const selected = selectedKey === result.key;
              const nightly = result.breakdown.perNight.length <= 14
                ? result.breakdown.perNight.map((n) => n.price === null ? "Chưa có giá" : fmtMoneyPerm(n.price)).join(" · ")
                : groupByMonth(result.breakdown.perNight).map((g) => `${g.label} · ${g.rows.length} đêm: ${g.rows.some((n) => n.price === null) ? "Chưa có giá" : fmtMoneyPerm(g.rows.reduce((sum, n) => sum + (n.price ?? 0), 0))}`).join(" · "); // AUDIT1226-20261221
              return (
                <button
                  key={result.key}
                  type="button"
                  disabled={!result.ok || !canEditRes}
                  onClick={() => { setSelectedKey(result.key); setError(""); }}
                  aria-pressed={selected}
                  className={`w-full rounded-xl border p-4 text-left transition active:scale-[0.995] ${selected ? "border-primary bg-primary-soft" : "border-line bg-surface"} ${result.ok ? "hover:border-primary hover:bg-primary-soft" : "cursor-not-allowed opacity-60"}`}
                >
                  <span className="flex flex-wrap items-start justify-between gap-3">
                    <span>
                      <span className="block font-semibold text-ink">{result.roomType.name} · {result.plan.name}{result.plan.derivedFromId ? " (kế thừa)" : ""}</span>
                      <span className="mt-1 block text-xs text-muted">Tối đa {result.roomType.maxOccupancy} khách · {result.roomsLeft > 0 ? `Còn ${result.roomsLeft} phòng` : `Hết phòng${result.worstDate ? ` đêm ${fmtDate(result.worstDate)}` : ""}`}</span>
                      <span className="mt-1 block text-xs text-muted">Giá từng đêm: {nightly}{result.breakdown.feesTotal > 0 ? ` · Phụ thu ${fmtMoneyPerm(result.breakdown.feesTotal)}` : ""}</span>
                      {!result.ok && result.error && <span className="mt-1 block text-xs font-medium text-danger">{result.error}</span>}
                      {result.warnings.map((warning) => <span key={warning} className="mt-1 block text-xs text-warning">{warning}</span>)}
                    </span>
                    <span className="text-right">
                      <span className="block font-bold text-ink">{fmtMoneyPerm(result.breakdown.grandTotal)}</span>
                      <span className="text-xs text-muted">{selected ? "Đang chọn" : "Bấm để chọn"}</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </section>

          <section className="rounded-xl bg-primary-soft p-4">
            <div className="mb-2 font-semibold text-ink">Bản nháp sau Update</div>
            <div className="space-y-1">
              <div className="flex justify-between gap-3"><span>{roomTypeName(draft.roomTypeId)} · {draftPlan?.name ?? draft.ratePlanId}</span><span>{fmtDate(draft.checkIn)} → {fmtDate(draft.checkOut)}</span></div>
              <div className="flex justify-between gap-3"><span>Tổng cũ</span><span>{fmtMoneyPerm(booking.totalAmount)}</span></div>
              <div className="flex justify-between gap-3"><span>Tổng tính theo giá mới</span><span>{fmtMoneyPerm(computedTotal)}</span></div>
              <div className="flex justify-between gap-3 font-semibold"><span>Tổng sẽ lưu</span><span>{fmtMoneyPerm(finalTotal)}</span></div>
              <div className="flex justify-between gap-3"><span>Chênh lệch</span><span className={difference > 0 ? "text-danger" : difference < 0 ? "text-success" : ""}>{difference > 0 ? "+" : ""}{fmtMoneyPerm(difference)}</span></div>
              <div className="flex justify-between gap-3 text-muted"><span>Thuế trong giá phòng</span><span>{fmtMoneyPerm(taxLines.vatInclusive)}</span></div>
              {taxLines.roomExclusive > 0 && <div className="flex justify-between gap-3 text-muted"><span>Thuế cộng thêm tiền phòng</span><span>{fmtMoneyPerm(taxLines.roomExclusive)}</span></div>}
              <div className="flex justify-between gap-3 text-muted"><span>Đã thu</span><span>{fmtMoneyPerm(booking.paidAmount)}</span></div>
              <div className="flex justify-between gap-3 font-semibold"><span>{balance >= 0 ? "Còn nợ sau sửa" : "Thừa sau sửa"}</span><span>{fmtMoneyPerm(Math.abs(balance))}</span></div>
            </div>

            {draftChanged && computedTotal !== booking.totalAmount && (
              <fieldset className="mt-4 space-y-2">
                <legend className="font-semibold text-ink">Xử lí chênh lệch giá</legend>
                <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-surface p-3 transition hover:border-primary">
                  <input type="radio" name="edit-price-mode" checked={priceMode === "continue"} onChange={() => setPriceMode("continue")} className="mt-1" />
                  <span><b>Continue / + tiền</b><span className="block text-xs text-muted">Áp tổng mới {fmtMoneyPerm(computedTotal)}.</span></span>
                </label>
                <label className={`flex items-start gap-2 rounded-lg bg-surface p-3 transition ${overrideAllowed ? "cursor-pointer hover:border-primary" : "cursor-not-allowed opacity-60"}`}>
                  <input type="radio" name="edit-price-mode" checked={priceMode === "override"} disabled={!overrideAllowed} onChange={() => setPriceMode("override")} className="mt-1" />
                  <span><b>Override · giữ giá cũ</b><span className="block text-xs text-muted">{isTrueChannelBooking(booking) ? "Đơn kênh không Override giá." : overrideAllowed ? `Giữ tổng cũ ${fmtMoneyPerm(booking.totalAmount)}.` : "Cần quyền Override (FO Supervisor/Quản lý/Admin)." }</span></span>
                </label>
              </fieldset>
            )}

            <fieldset className="mt-4 space-y-2">
              <legend className="font-semibold text-ink">Thuế tiền phòng</legend>
              <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-surface p-3 transition hover:border-primary">
                <input type="radio" name="edit-tax-mode" checked={taxMode === "keep"} onChange={() => setTaxMode("keep")} className="mt-1" />
                <span><b>Giữ cấu hình thuế hiện tại</b><span className="block text-xs text-muted">Mặc định — không tự đổi thuế của đơn cũ.</span></span>
              </label>
              <label className={`flex items-start gap-2 rounded-lg bg-surface p-3 transition ${taxLoaded && newTaxSnapshot ? "cursor-pointer hover:border-primary" : "cursor-not-allowed opacity-60"}`}>
                <input type="radio" name="edit-tax-mode" checked={taxMode === "recalculate"} disabled={!taxLoaded || !newTaxSnapshot} onChange={() => setTaxMode("recalculate")} className="mt-1" />
                <span><b>Tính lại theo cấu hình mới nhất</b><span className="block text-xs text-muted">{taxLoaded ? "Chỉ đêm chưa chốt đổi VAT; đêm đã chốt giữ số đã ghi." : "Chưa tải được bảng thuế hiện tại."}</span></span>
              </label>
            </fieldset>
          </section>

          {draft.roomTypeId !== booking.roomTypeId && booking.roomNumbers.length > 0 && (
            <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">Đổi loại phòng sẽ huỷ phòng đã gán ({booking.roomNumbers.join(", ")}) khi Save Updates — cần gán lại trên Lịch phòng.</p>
          )}
          {error && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void save()} disabled={saving || criteriaDirty || minus.minusAttempt || !canEditRes} title={permTitle(canEditRes, "sửa đơn")} className="cb-btn-primary flex-1 px-5 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-50">{saving ? "Đang lưu..." : "Save Updates"}</button>
            <button type="button" onClick={props.onCancel} disabled={saving} className="cb-btn-ghost px-5 py-2.5 text-sm disabled:opacity-50">Huỷ</button>
          </div>
          <p className="text-xs text-muted">Update chỉ đưa lựa chọn vào bản nháp. Save Updates mới ghi xuống dữ liệu; Huỷ bỏ toàn bộ bản nháp.</p>
        </div>
      </div>
    </div>
  );
}
