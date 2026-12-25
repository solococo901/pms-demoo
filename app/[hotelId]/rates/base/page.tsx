// AUDIT1278-20261225 — gia goc: san/0 chan cung; tran + lech >30% xac nhan khi luu.
"use client";
// AUDIT1269-20261224 — luu/xoa gia goc tu xep 550 ngay, chan gia <=0/san, xac nhan tran/lech >30%, nhac phu gia, ra soat gia sua tay.
// AUDIT1257-20261223 — vai chi xem (Ke toan/FO): banner giai thich + nut Xac nhan disabled co ly do, khong de o gia disabled im lang.
// AUDIT1256-20261223 — Gia goc/giai doan/gia san-tran can rates.plans (Quan ly toa/Admin); FO/Supervisor chi xem.
// NOMINUS3-20261217 — thu nhap dau tru o gia goc/gia san-tran thi o do + khoa luu toi khi xoa trong o.
// SPLITFIX1 — rate_prices ORDER BY on dinh khi phan trang.
// BASERATE6 — app/[hotelId]/rates/base/page.tsx (Gia goc / Base Rate)
// Trang rieng quan ly gia goc theo tung loai phong va tung giai doan.
// Ngay nao khong nam trong giai doan nao thi gia mac dinh la 0.
// Lich gia lay gia tu day de hien thi; Lich gia chi ghi de khoang
// ngay (luu vao rate_prices), khong sua duoc base rate o do.
// BASERATE6: cac loai phong hien theo tab (1 tab 1 loai phong),
// thay cho cac the xep chong; doi tab khong mat thay doi chua luu.
// BASERATE7: tab cach nhau 10px, nhieu loai phong thi keo ngang duoc.
// BASERATE8: the loai phong co hieu ung mo dan + truot nhe khi doi tab.
// GENDET2: them "Khoảng giá an toàn" theo tung loai phong (min/max_price).

import { useEffect, useMemo, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { useParams } from "next/navigation";
import { useToast } from "@/components/Toast";
import { resolvePlanPrice, type RatePlan } from "@/lib/mock-data";
import { queueChannexDates, rangeDates } from "@/lib/channex-outbox";
import { writeAuditLog } from "@/lib/audit-log";
import { DatePicker } from "@/components/DatePicker";
import ConfirmDialog from "@/components/ConfirmDialog"; // AUDIT1269-20261224
import { PRICE_HORIZON_DAYS, baseCoverage, horizonDates, needsPriceDeviationConfirm, priceCeilingWarning, priceDeviationPct, priceSafetyError } from "@/lib/pricing-safety"; // AUDIT1269-20261224
import { formatMoney } from "@/lib/money";
import { NEGATIVE_MONEY_ERROR, formatMoneyInput, isNegativeMoneyText, moneyInputText, useMinusAttempt } from "@/lib/money-input"; // NOMINUS3-20261217

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

type RoomType = { id: string; name: string; code?: string | null; minPrice?: number; maxPrice?: number };
type Period = { id: string; roomTypeId: string; from: string; to: string; price: number };
// AUDIT1269-20261224: gia sua tay (rate_prices.price khac null) dang thang cong thuc.
type OverrideRow = { planId: string; date: string; price: number; minStay: number | null; maxStay: number | null; stopSell: boolean | null; cta: boolean | null; ctd: boolean | null };

const p2 = (n: number) => String(n).padStart(2, "0");
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};
const fmtPrice = (n: number, currency = "VND") => currency.toUpperCase() === "VND" ? Math.round(n).toLocaleString("vi-VN") : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); // CURR3-20261218

// CURR1-20261218: VND nguyen, USD 456.23.
const parsePriceInput = (raw: string, currency = "VND") => moneyInputText(raw, currency);
// Hien gia dang nhap co dau ngan cach hang nghin.
const fmtPriceText = (v: string, currency = "VND") => formatMoneyInput(v, currency); // CURR1-20261218
// Sap xep giai doan theo ngay bat dau, roi theo loai phong, roi ngay ket thuc
// (ham so sanh phai tra 0 khi bang nhau, neu khong thu tu se lech va
// nut Xac nhan cu hien la "co thay doi" du khong doi gi).
const byPeriod = (a: Period, b: Period) =>
  a.from < b.from ? -1 : a.from > b.from ? 1
  : a.roomTypeId < b.roomTypeId ? -1 : a.roomTypeId > b.roomTypeId ? 1
  : a.to < b.to ? -1 : a.to > b.to ? 1 : 0;
const fmtDate = (s: string) => {
  const [y, m, d] = s.split("-");
  return `${d}/${m}`;
};
const fmtDateFull = (s: string) => { const [y, m, d] = s.split("-"); return `${d}/${m}/${y}`; }; // AUDIT1269-20261224
// Gia goc cua 1 loai phong vao 1 ngay: giai doan nao chua ngay do thi lay
// gia cua no, khong co giai doan nao thi mac dinh la 0.
const priceOn = (periods: Period[], roomTypeId: string, date: string) => {
  const p = periods.find((x) => x.roomTypeId === roomTypeId && x.from <= date && date <= x.to);
  return p ? p.price : 0;
};

export default function BaseRatePage() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canPlans = perms.can("rates.plans");
  const plansReadOnly = !perms.loading && !canPlans; // AUDIT1257
  const [types, setTypes] = useState<RoomType[]>([]);
  // FIN1 — tien te doc tu hotels.currency (khong gan cung "VND").
  const [currency, setCurrency] = useState("VND");
  const fmt = (n: number) => fmtPrice(n, currency); // CURR3-20261218
  const [periods, setPeriods] = useState<Period[]>([]);
  const [saved, setSaved] = useState<Period[]>([]);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewDate, setViewDate] = useState(todayStr());
  const [saving, setSaving] = useState(false);
  const { showToast } = useToast();
  const [err, setErr] = useState("");
  const [plans, setPlans] = useState<RatePlan[]>([]);
  const [overrides, setOverrides] = useState<OverrideRow[]>([]); // AUDIT1269-20261224
  const [deletingOverride, setDeletingOverride] = useState(""); // AUDIT1269-20261224
  const [confirmReq, setConfirmReq] = useState<{ message: string; onConfirm: () => void } | null>(null); // AUDIT1269-20261224
  // Khoang gia an toan theo tung loai phong (room_types.min_price/max_price).
  const [guards, setGuards] = useState<Record<string, { min?: number; max?: number }>>({});
  const [guardTexts, setGuardTexts] = useState<Record<string, { min?: string; max?: string }>>({}); // NOMINUS3-20261217: text gia san/tran dang go (khong co dau tru)
  const [savedGuards, setSavedGuards] = useState<Record<string, { min?: number; max?: number }>>({});
  // Tick de khi luu gia goc thi xoa luon gia sua tay trong khoang vua doi,
  // de gia moi ap dung cho ca cac ngay da sua tay (mac dinh: giu nguyen gia sua tay).
  const [clearOverrides, setClearOverrides] = useState(false);
  // Form them giai doan (mo theo tung loai phong).
  const [addFor, setAddFor] = useState<string | null>(null);
  const [addFrom, setAddFrom] = useState("");
  const [addTo, setAddTo] = useState("");
  const [addPrice, setAddPrice] = useState("");
  // Form sua giai doan (mo theo tung giai doan, dien san gia tri hien tai).
  const [editId, setEditId] = useState<string | null>(null);
  const [editFrom, setEditFrom] = useState("");
  const [editTo, setEditTo] = useState("");
  const [editPrice, setEditPrice] = useState("");
  // Tab theo loai phong: rong = loai phong dau tien trong danh sach.
  const [tabType, setTabType] = useState("");
  const guardMinus = useMinusAttempt(); // NOMINUS3-20261217: gia san/tran
  const addMinus = useMinusAttempt(); // NOMINUS3-20261217: form them giai doan
  const editMinus = useMinusAttempt(); // NOMINUS3-20261217: form sua giai doan

  const dirty = useMemo(
    () => JSON.stringify(periods) !== JSON.stringify(saved) || JSON.stringify(guards) !== JSON.stringify(savedGuards) || deletedIds.length > 0,
    [periods, saved, guards, savedGuards, deletedIds]
  );

  // NOMINUS3-20261217: banner dau tru tu tat khi o da xoa trong/nhap lai
  // so duong; loi gia am that nap tu database thi giu nguyen.
  useEffect(() => {
    if (err !== NEGATIVE_MONEY_ERROR) return;
    if (guardMinus.minusAttempt || addMinus.minusAttempt || editMinus.minusAttempt) return;
    const hasNegative =
      periods.some((p) => p.price < 0) ||
      Object.values(guards).some((g) => (g.min !== undefined && g.min < 0) || (g.max !== undefined && g.max < 0)) ||
      Object.values(guardTexts).some((g) => isNegativeMoneyText(g.min) || isNegativeMoneyText(g.max)) ||
      isNegativeMoneyText(addPrice) || isNegativeMoneyText(editPrice);
    if (!hasNegative) setErr("");
  }, [err, guardMinus.minusAttempt, addMinus.minusAttempt, editMinus.minusAttempt, periods, guards, guardTexts, addPrice, editPrice]);

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [HOTEL_ID]);

  async function loadAll(silent = false) {
    if (!silent) setLoading(true);
    setErr("");
    const [tRes, pRes, plRes, hotelRes] = await Promise.all([
      supabase.from("room_types").select("id, name, code, min_price, max_price").eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID).order("name"),
      supabase.from("base_rate_periods").select("id, room_type_id, from_date, to_date, price").eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID).order("from_date").order("room_type_id").order("to_date"),
      supabase.from("rate_plans").select("id, channel_code, room_type_id, name, cancellation_policy, public_name, meal_plan, base_occupancy, extra_adult_fee, extra_child_fee, derived_from_id, formula_id").eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID),
      supabase.from("hotels").select("currency").eq("id", HOTEL_ID).maybeSingle(),
    ]);
    if (!hotelRes.error && hotelRes.data?.currency) setCurrency(hotelRes.data.currency as string);
    if (tRes.error) { setErr("Không tải được loại phòng: " + tRes.error.message); if (!silent) setLoading(false); return; }
    if (pRes.error) { setErr("Không tải được giai đoạn giá gốc: " + pRes.error.message); if (!silent) setLoading(false); return; }
    if (plRes.error) { setErr("Không tải được gói giá: " + plRes.error.message); if (!silent) setLoading(false); return; }
    const typeRows = ((tRes.data ?? []) as { id: string; name: string; code: string | null; min_price: number | null; max_price: number | null }[]);
    setTypes(typeRows.map((r) => ({ id: r.id, name: r.name, code: r.code, minPrice: r.min_price ?? undefined, maxPrice: r.max_price ?? undefined })));
    const freshGuards: Record<string, { min?: number; max?: number }> = {};
    for (const r of typeRows) freshGuards[r.id] = { min: r.min_price ?? undefined, max: r.max_price ?? undefined };
    setGuards(freshGuards);
    setGuardTexts({});
    setSavedGuards(freshGuards);
    const list = ((pRes.data ?? []) as { id: string; room_type_id: string; from_date: string; to_date: string; price: number }[]).map((r) => ({
      id: r.id, roomTypeId: r.room_type_id, from: r.from_date, to: r.to_date, price: Number(r.price),
    }));
    setPeriods(list);
    setSaved(list);
    setDeletedIds([]);
    const planList = ((plRes.data ?? []) as { id: string; channel_code: string; room_type_id: string; name: string; cancellation_policy: string; public_name: string | null; meal_plan: string | null; base_occupancy: number | null; extra_adult_fee: number | null; extra_child_fee: number | null; derived_from_id: string | null; formula_id: string | null }[]).map((row) => ({
      id: row.id,
      channelCode: row.channel_code,
      roomTypeId: row.room_type_id,
      name: row.name,
      cancellationPolicy: row.cancellation_policy as RatePlan["cancellationPolicy"],
      prices: {},
      publicName: row.public_name ?? undefined,
      mealPlan: row.meal_plan as RatePlan["mealPlan"],
      baseOccupancy: row.base_occupancy ?? undefined,
      extraAdultFee: row.extra_adult_fee ?? undefined,
      extraChildFee: row.extra_child_fee ?? undefined,
      derivedFromId: row.derived_from_id ?? undefined,
      formulaId: row.formula_id ?? undefined,
    }));
    setPlans(planList);
    // AUDIT1269-20261224: nap gia sua tay tu hom nay de ra soat/xoa ve cong thuc (phan trang 1000).
    const overrideRows: OverrideRow[] = [];
    let overrideError: string | null = null;
    if (planList.length > 0) {
      for (let from = 0; ; from += 1000) {
        const { data: page, error } = await supabase.from("rate_prices")
          .select("rate_plan_id, date, price, min_stay, max_stay, stop_sell, cta, ctd")
          .in("rate_plan_id", planList.map((pl) => pl.id)).gte("date", todayStr()).not("price", "is", null)
          .order("date").order("rate_plan_id").range(from, from + 999);
        if (error) { overrideError = error.message; break; }
        overrideRows.push(...((page ?? []) as { rate_plan_id: string; date: string; price: number; min_stay: number | null; max_stay: number | null; stop_sell: boolean | null; cta: boolean | null; ctd: boolean | null }[])
          .map((r) => ({ planId: r.rate_plan_id, date: r.date, price: Number(r.price), minStay: r.min_stay, maxStay: r.max_stay, stopSell: r.stop_sell, cta: r.cta, ctd: r.ctd })));
        if (!page || page.length < 1000) break;
      }
    }
    setOverrides(overrideRows);
    if (overrideError) setErr("Không tải được danh sách giá sửa tay: " + overrideError);
    if (!silent) setLoading(false);
  }

  function openAdd(typeId: string) {
    if (!canPlans) { setErr("Sửa giá gốc cần Quản lý tòa/Admin (rates.plans)."); return; }
    addMinus.reset(); // NOMINUS3-20261217: form moi, bo co cu
    setAddFor(typeId);
    setAddFrom(viewDate);
    setAddTo(viewDate);
    setAddPrice("");
    setErr("");
  }

  function submitAdd(typeId: string) {
    if (!canPlans) { setErr("Sửa giá gốc cần Quản lý tòa/Admin (rates.plans)."); return; }
    if (!addFrom || !addTo) { setErr("Chọn đủ ngày bắt đầu và ngày kết thúc."); return; }
    if (addTo < addFrom) { setErr("Ngày kết thúc phải sau ngày bắt đầu."); return; }
    const price = Number(parsePriceInput(addPrice, currency));
    if (addMinus.minusAttempt || isNegativeMoneyText(addPrice)) { setErr(NEGATIVE_MONEY_ERROR); return; } // NOMINUS3-20261217
    const addSafety = !addPrice ? "Nhập giá cho giai đoạn." : priceSafetyError(price, guards[typeId]); // AUDIT1269-20261224: chan <=0 + san (tran xac nhan luc luu)
    if (addSafety) { setErr(addSafety); return; }
    // Chan giai doan trung nhau cua cung loai phong.
    const overlap = periods.some((p) => p.roomTypeId === typeId && !(addTo < p.from || addFrom > p.to));
    if (overlap) { setErr("Giai đoạn này trùng với 1 giai đoạn đã có của loại phòng này."); return; }
    setPeriods((prev) => [...prev, { id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, roomTypeId: typeId, from: addFrom, to: addTo, price }].sort(byPeriod));
    setAddFor(null);
    setAddPrice("");
    setErr("");
  }

  function openEdit(p: Period) {
    if (!canPlans) { setErr("Sửa giá gốc cần Quản lý tòa/Admin (rates.plans)."); return; }
    editMinus.reset(); addMinus.reset(); // NOMINUS3-20261217: form sua moi, form them (neu co) bi bo
    setEditId(p.id);
    setEditFrom(p.from);
    setEditTo(p.to);
    setEditPrice(String(p.price));
    setAddFor(null);
    setErr("");
  }

  function submitEdit(typeId: string) {
    if (!canPlans) { setErr("Sửa giá gốc cần Quản lý tòa/Admin (rates.plans)."); return; }
    if (!editId) return;
    if (!editFrom || !editTo) { setErr("Chọn đủ ngày bắt đầu và ngày kết thúc."); return; }
    if (editTo < editFrom) { setErr("Ngày kết thúc phải sau ngày bắt đầu."); return; }
    const price = Number(parsePriceInput(editPrice, currency));
    if (editMinus.minusAttempt || isNegativeMoneyText(editPrice)) { setErr(NEGATIVE_MONEY_ERROR); return; } // NOMINUS3-20261217
    const editSafety = !editPrice ? "Nhập giá cho giai đoạn." : priceSafetyError(price, guards[typeId]); // AUDIT1269-20261224: chan <=0 + san (tran xac nhan luc luu)
    if (editSafety) { setErr(editSafety); return; }
    // Chan trung ngay voi giai doan KHAC cua cung loai phong (tru chinh no).
    const overlap = periods.some((p) => p.roomTypeId === typeId && p.id !== editId && !(editTo < p.from || editFrom > p.to));
    if (overlap) { setErr("Giai đoạn này trùng với 1 giai đoạn đã có của loại phòng này."); return; }
    // Giu nguyen id cu (khong tao tmp- moi) — confirmSave se doi chieu voi
    // ban da luu de cap nhat dung giai doan nay xuong DB.
    setPeriods((prev) => prev.map((p) => (p.id === editId ? { ...p, from: editFrom, to: editTo, price } : p)).sort(byPeriod));
    setEditId(null);
    setEditPrice("");
    setErr("");
  }

  // Khoang gia an toan: nhap gia dung chung cach nhap gia goc (dau "." sau 3 chu so la phan cach nghin).
  function setGuard(typeId: string, key: "min" | "max", raw: string) {
    if (!canPlans) return;
    // NOMINUS3-20261217: dau tru khong nhap duoc (hook chan + khoa Xac nhan); raw o day chi con so duong/rong.
    setGuardTexts((prev) => ({ ...prev, [typeId]: { ...prev[typeId], [key]: raw } }));
    const v = raw === "" || raw === "-" ? undefined : Number(raw);
    if (v !== undefined && !Number.isFinite(v)) return;
    setGuards((prev) => ({ ...prev, [typeId]: { ...prev[typeId], [key]: v } }));
  }

  function removePeriod(id: string) {
    if (!canPlans) { setErr("Sửa giá gốc cần Quản lý tòa/Admin (rates.plans)."); return; }
    const p = periods.find((x) => x.id === id);
    if (!p) return;
    if (editId === id) editMinus.reset(); // NOMINUS3-20261217: xoa dung giai doan dang sua thi form sua bien mat
    setPeriods((prev) => prev.filter((x) => x.id !== id));
    if (!id.startsWith("tmp-")) setDeletedIds((prev) => [...prev, id]);
  }

  // Xoa gia sua tay (rate_prices) trong cac khoang giai doan vua doi, de gia
  // goc moi ap dung cho ca cac ngay da sua tay. Dong khong co han che thi
  // xoa han; dong co han che thi giu han che, chi cap nhat lai gia.
  async function clearOverridesInRanges(ranges: Period[]): Promise<{ cleared: number; kept: number; error: string | null }> {
    if (!canPlans) return { cleared: 0, kept: 0, error: "Không có quyền rates.plans." };
    let cleared = 0;
    let kept = 0;
    let clearError: string | null = null;
    if (ranges.length === 0) return { cleared, kept, error: null };
    const byType = new Map<string, { from: string; to: string }[]>();
    for (const r of ranges) {
      const arr = byType.get(r.roomTypeId) ?? [];
      arr.push({ from: r.from, to: r.to });
      byType.set(r.roomTypeId, arr);
    }
    const changedDates = new Set<string>();
    for (const [typeId, typeRanges] of byType) {
      if (clearError) break;
      const typePlans = plans.filter((p) => p.roomTypeId === typeId);
      if (typePlans.length === 0) continue;
      const minFrom = typeRanges.reduce((m, r) => (r.from < m ? r.from : m), typeRanges[0].from);
      const maxTo = typeRanges.reduce((m, r) => (r.to > m ? r.to : m), typeRanges[0].to);
      const inRange = (d: string) => typeRanges.some((r) => r.from <= d && d <= r.to);
      let typeCleared = 0;
      let typeKept = 0;
      for (const plan of typePlans) {
        if (clearError) break;
        // Supabase tra toi da 1000 dong/lan — lay theo trang.
        type PriceRow = { rate_plan_id: string; date: string; price: number; min_stay: number | null; max_stay: number | null; stop_sell: boolean | null; cta: boolean | null; ctd: boolean | null };
        const rows: PriceRow[] = [];
        for (let from = 0; ; from += 1000) {
          const { data: page, error } = await supabase
            .from("rate_prices")
            .select("rate_plan_id, date, price, min_stay, max_stay, stop_sell, cta, ctd")
            .eq("rate_plan_id", plan.id)
            .gte("date", minFrom)
            .lte("date", maxTo)
            .order("rate_plan_id").order("date")
            .range(from, from + 999);
          if (error) { clearError = "Không tải được giá sửa tay: " + error.message; break; }
          rows.push(...((page ?? []) as PriceRow[]));
          if (!page || page.length < 1000) break;
        }
        if (clearError) break;
        const toDelete: string[] = [];
        const toUpdate: { rate_plan_id: string; date: string; price: number | null; min_stay: number | null; max_stay: number | null; stop_sell: boolean; cta: boolean; ctd: boolean }[] = []; // AUDIT1269-20261224
        for (const row of rows) {
          if (!inRange(row.date)) continue;
          const hasRestriction = row.min_stay != null || row.max_stay != null || !!row.stop_sell || !!row.cta || !!row.ctd;
          if (!hasRestriction) {
            toDelete.push(row.date);
          } else {
            // Cot price NOT NULL nen khong xoa duoc dong co han che — ghi de
            // gia thanh gia tu tinh moi (gia goc + %), giu nguyen han che.
            const formulaPrice = resolvePlanPrice(plan, row.date, plans, undefined, periods, currency);
            const newPrice = formulaPrice !== undefined && formulaPrice > 0 ? formulaPrice : null; // AUDIT1269-20261224: khong ghi gia 0, de null tinh lai
            toUpdate.push({ rate_plan_id: row.rate_plan_id, date: row.date, price: newPrice, min_stay: row.min_stay, max_stay: row.max_stay, stop_sell: !!row.stop_sell, cta: !!row.cta, ctd: !!row.ctd });
          }
        }
        if (toDelete.length > 0) {
          const { error } = await supabase.from("rate_prices").delete().eq("rate_plan_id", plan.id).in("date", toDelete);
          if (error) { clearError = "Không xoá được giá sửa tay: " + error.message; break; }
          cleared += toDelete.length;
          typeCleared += toDelete.length;
          toDelete.forEach((d) => changedDates.add(d));
        }
        if (toUpdate.length > 0) {
          const { error } = await supabase.from("rate_prices").upsert(toUpdate, { onConflict: "rate_plan_id,date" });
          if (error) { clearError = "Không cập nhật được giá cho ngày có hạn chế: " + error.message; break; }
          kept += toUpdate.length;
          typeKept += toUpdate.length;
          toUpdate.forEach((r) => changedDates.add(r.date));
        }
      }
      if (clearError) break;
      if (typeCleared + typeKept > 0) {
        const typeName = types.find((t) => t.id === typeId)?.name ?? typeId;
        await writeAuditLog({
          hotelId: HOTEL_ID,
          accountId: ACCOUNT_ID,
          action: "price_updated",
          entityType: "rate_price",
          entityId: typeId,
          summary: `Áp giá gốc mới cho ${typeName} · ${fmtDate(minFrom)} – ${fmtDate(maxTo)}: xoá ${typeCleared} giá sửa tay${typeKept > 0 ? `, cập nhật ${typeKept} ngày có hạn chế` : ""}`,
          details: { roomTypeId: typeId, from: minFrom, to: maxTo, cleared: typeCleared, kept: typeKept },
        });
      }
    }
    // Day cac ngay trong khoang vua doi len Channex de dong bo gia moi.
    for (const r of ranges) for (const d of rangeDates(r.from, r.to)) changedDates.add(d);
    queueChannexDates([...changedDates], HOTEL_ID);
    return { cleared, kept, error: clearError };
  }

  // AUDIT1269-20261224: xoa 1 gia sua tay -> ngay do ve gia cong thuc (giu han che neu co).
  function askDeleteOverride(row: OverrideRow) {
    if (!canPlans) { setErr("Xoá giá sửa tay cần Quản lý tòa/Admin (rates.plans)."); return; }
    const plan = plans.find((pl) => pl.id === row.planId);
    const formula = plan ? resolvePlanPrice(plan, row.date, plans, undefined, saved, currency) : undefined;
    setConfirmReq({
      message: `Xoá giá sửa tay ${fmt(row.price)} ${currency} của ${plan?.name ?? row.planId} (${plan?.channelCode ?? ""}) ngày ${fmtDateFull(row.date)}?\nNgày này sẽ về giá công thức${formula !== undefined ? ` ${fmt(formula)} ${currency}` : " (chưa có giá gốc cho ngày này)"} và được xếp hàng đồng bộ Channex.`,
      onConfirm: () => { setConfirmReq(null); void deleteOverride(row); },
    });
  }
  async function deleteOverride(row: OverrideRow) {
    if (!canPlans || deletingOverride) return;
    const plan = plans.find((pl) => pl.id === row.planId);
    const formula = plan ? resolvePlanPrice(plan, row.date, plans, undefined, saved, currency) : undefined;
    const hasRestriction = row.minStay != null || row.maxStay != null || !!row.stopSell || !!row.cta || !!row.ctd;
    setDeletingOverride(`${row.planId}|${row.date}`);
    setErr("");
    const { error } = hasRestriction
      ? await supabase.from("rate_prices").upsert({ rate_plan_id: row.planId, date: row.date, price: null, min_stay: row.minStay, max_stay: row.maxStay, stop_sell: !!row.stopSell, cta: !!row.cta, ctd: !!row.ctd }, { onConflict: "rate_plan_id,date" })
      : await supabase.from("rate_prices").delete().eq("rate_plan_id", row.planId).eq("date", row.date);
    setDeletingOverride("");
    if (error) { setErr("Không xoá được giá sửa tay: " + error.message); return; }
    setOverrides((prev) => prev.filter((x) => !(x.planId === row.planId && x.date === row.date)));
    queueChannexDates([row.date], HOTEL_ID, plan ? { roomTypeIds: [plan.roomTypeId] } : undefined);
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "price_updated", entityType: "rate_price", entityId: plan?.roomTypeId ?? row.planId,
      summary: `Xoá giá sửa tay ${plan?.name ?? row.planId} ngày ${fmtDateFull(row.date)}: ${fmt(row.price)} -> ${formula !== undefined ? fmt(formula) : "chưa có giá gốc"} ${currency} (về công thức)`,
      details: { roomTypeId: plan?.roomTypeId ?? null, ratePlanId: row.planId, channel: plan?.channelCode ?? null, date: row.date, overridePrice: row.price, formulaPrice: formula ?? null, keptRestriction: hasRestriction, queuedDates: [row.date] },
    });
    showToast(`Đã xoá giá sửa tay ngày ${fmtDateFull(row.date)} — ngày này về giá công thức.`);
  }

  async function confirmSave(confirmedDeviation = false) {
    if (!canPlans) { setErr("Sửa giá gốc cần Quản lý tòa/Admin (rates.plans)."); return; }
    // Cho phep chay rieng khi chi tick o "Ap dung cho ca cac ngay da sua
    // tay" ma khong sua giai doan nao (truoc day nut Xac nhan mo vi dirty
    // = false nen o tick khong bao gio chay duoc — do la goc loi BASERATE3).
    if (guardMinus.minusAttempt || addMinus.minusAttempt || editMinus.minusAttempt) { setErr(NEGATIVE_MONEY_ERROR); return; } // NOMINUS3-20261217
    if ((!dirty && !clearOverrides) || saving) return;
    setSaving(true);
    setErr("");
    // Khoang gia an toan: san khong duoc cao hon tran — chan truoc khi luu bat cu thu gi.
    // NOMINUS3-20261217: chan gia am o moi loai phong (ke ca tab khac) truoc khi luu bat cu thu gi.
    if (periods.some((p) => p.price < 0)) { setErr(NEGATIVE_MONEY_ERROR); setSaving(false); return; }
    for (const tid of Object.keys(guards)) {
      const g = guards[tid];
      const gt = guardTexts[tid] ?? {};
      if ((g.min !== undefined && g.min < 0) || (g.max !== undefined && g.max < 0) || isNegativeMoneyText(gt.min) || isNegativeMoneyText(gt.max)) {
        setErr(`Giá sàn/giá trần của loại "${types.find((t) => t.id === tid)?.name ?? tid}" đang âm — ${NEGATIVE_MONEY_ERROR}`);
        setSaving(false);
        return;
      }
    }
    // AUDIT1269-20261224: san/tran <=0 va moi gia giai doan <=0/duoi san deu chan truoc khi luu.
    for (const tid of Object.keys(guards)) {
      const g = guards[tid];
      if ((g.min !== undefined && g.min <= 0) || (g.max !== undefined && g.max <= 0)) {
        setErr(`Giá sàn/giá trần của loại "${types.find((t) => t.id === tid)?.name ?? tid}" phải lớn hơn 0 (hoặc để trống nếu không giới hạn).`);
        setSaving(false); return;
      }
    }
    for (const p of periods) {
      const safety = priceSafetyError(p.price, guards[p.roomTypeId]);
      if (safety) {
        setErr(`"${types.find((t) => t.id === p.roomTypeId)?.name ?? p.roomTypeId}" ${fmtDate(p.from)} – ${fmtDate(p.to)}: ${safety} Giá hiện tại ${fmt(p.price)} ${currency}.`);
        setSaving(false); return;
      }
    }
    const changedGuardIds = Object.keys(guards).filter((tid) => JSON.stringify(guards[tid]) !== JSON.stringify(savedGuards[tid]));
    for (const tid of changedGuardIds) {
      const g = guards[tid];
      if (g.min !== undefined && g.max !== undefined && g.min > g.max) {
        setErr(`Giá sàn (${formatMoney(g.min, currency)}) đang cao hơn giá trần (${formatMoney(g.max, currency)}) ở loại "${types.find((t) => t.id === tid)?.name ?? tid}" — sửa lại trước khi bấm Xác nhận.`);
        setSaving(false);
        return;
      }
    }
    const news = periods.filter((p) => p.id.startsWith("tmp-"));
    const deletedPeriods = saved.filter((p) => deletedIds.includes(p.id));
    // Giai doan da luu nhung bi sua (doi ngay/gia) — doi chieu voi ban da luu.
    const edited = periods.filter((p) => !p.id.startsWith("tmp-") && saved.some((s) => s.id === p.id && (s.from !== p.from || s.to !== p.to || s.price !== p.price)));
    const editedOld = saved.filter((s) => edited.some((p) => p.id === s.id));
    // AUDIT1269-20261224: lech >30%/tren tran phai xac nhan rieng.
    if (!confirmedDeviation) {
      const deviations: string[] = [];
      for (const p of edited) {
        const old = saved.find((x) => x.id === p.id);
        if (old && needsPriceDeviationConfirm(old.price, p.price))
          deviations.push(`"${types.find((t) => t.id === p.roomTypeId)?.name ?? p.roomTypeId}" ${fmtDate(p.from)} – ${fmtDate(p.to)}: ${fmt(old.price)} -> ${fmt(p.price)} ${currency} (lệch ${Math.round(priceDeviationPct(old.price, p.price) ?? 0)}%)`);
      }
      for (const p of news) {
        const oldPrice = priceOn(saved, p.roomTypeId, p.from);
        if (oldPrice > 0 && needsPriceDeviationConfirm(oldPrice, p.price))
          deviations.push(`"${types.find((t) => t.id === p.roomTypeId)?.name ?? p.roomTypeId}" giai đoạn mới ${fmtDate(p.from)} – ${fmtDate(p.to)}: ${fmt(oldPrice)} -> ${fmt(p.price)} ${currency} (lệch ${Math.round(priceDeviationPct(oldPrice, p.price) ?? 0)}%)`);
      }
      for (const p of [...edited, ...news]) {
        if (priceCeilingWarning(p.price, guards[p.roomTypeId]))
          deviations.push(`"${types.find((t) => t.id === p.roomTypeId)?.name ?? p.roomTypeId}" ${fmtDate(p.from)} – ${fmtDate(p.to)}: giá ${fmt(p.price)} ${currency} cao hơn giá trần ${fmt(guards[p.roomTypeId]?.max ?? p.price)} ${currency}`);
      }
      for (const tid of changedGuardIds) {
        const oldG = savedGuards[tid] ?? {}; const newG = guards[tid];
        const over = periods.filter((p) => p.roomTypeId === tid && priceCeilingWarning(p.price, newG));
        if (over.length && !edited.some((p) => p.roomTypeId === tid) && !news.some((p) => p.roomTypeId === tid))
          deviations.push(`Giá trần "${types.find((t) => t.id === tid)?.name ?? tid}" mới thấp hơn giá gốc ở ${over.length} giai đoạn (cao nhất ${fmt(Math.max(...over.map((p) => p.price)))} ${currency}, trần ${fmt(newG.max ?? 0)} ${currency})`);
        if (oldG.min !== undefined && newG.min !== undefined && needsPriceDeviationConfirm(oldG.min, newG.min))
          deviations.push(`Giá sàn "${types.find((t) => t.id === tid)?.name ?? tid}": ${fmt(oldG.min)} -> ${fmt(newG.min)} ${currency}`);
        if (oldG.max !== undefined && newG.max !== undefined && needsPriceDeviationConfirm(oldG.max, newG.max))
          deviations.push(`Giá trần "${types.find((t) => t.id === tid)?.name ?? tid}": ${fmt(oldG.max)} -> ${fmt(newG.max)} ${currency}`);
      }
      if (deviations.length > 0) {
        setSaving(false);
        setConfirmReq({
          message: `Giá cần xác nhận (lệch hơn 30% hoặc trên giá trần):\n${deviations.join("\n")}\n\nVẫn lưu và xếp hàng đồng bộ ${PRICE_HORIZON_DAYS} ngày tới?`,
          onConfirm: () => { setConfirmReq(null); void confirmSave(true); },
        });
        return;
      }
    }
    if (deletedIds.length > 0) {
      const { error } = await supabase.from("base_rate_periods").delete().in("id", deletedIds).eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID);
      if (error) { setErr("Không xoá được giai đoạn: " + error.message); setSaving(false); return; }
    }
    if (news.length > 0) {
      const rows = news.map((p) => ({ hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, room_type_id: p.roomTypeId, from_date: p.from, to_date: p.to, price: p.price }));
      const { error } = await supabase.from("base_rate_periods").insert(rows);
      if (error) { setErr("Không lưu được giai đoạn mới: " + error.message); setSaving(false); return; }
    }
    if (edited.length > 0) {
      for (const p of edited) {
        const { error } = await supabase.from("base_rate_periods").update({ from_date: p.from, to_date: p.to, price: p.price }).eq("id", p.id).eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID);
        if (error) { setErr(`Không lưu được giai đoạn đã sửa (${fmtDate(p.from)} – ${fmtDate(p.to)}): ` + error.message); setSaving(false); return; }
      }
    }
    // Luu khoang gia an toan cua cac loai phong vua doi (chi luu loai doi).
    if (changedGuardIds.length > 0) {
      for (const tid of changedGuardIds) {
        const g = guards[tid];
        const { error } = await supabase.from("room_types").update({ min_price: g.min ?? null, max_price: g.max ?? null }).eq("id", tid).eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID);
        if (error) { setErr(`Không lưu được khoảng giá an toàn: ${error.message}`); setSaving(false); return; }
      }
    }
    // Tick "Ap dung cho ca cac ngay da sua tay": xoa gia sua tay trong cac
    // khoang vua doi de gia goc moi ap dung cho ca cac ngay do. Neu chi tick
    // ma khong sua giai doan nao thi xoa cho cac giai doan HIEN CO. Giai doan
    // vua sua thi xoa ca khoang cu + khoang moi (gia cu khong con hieu luc).
    let cleared = 0;
    let kept = 0;
    let clearError: string | null = null;
    if (clearOverrides) {
      const ranges = dirty ? [...news, ...deletedPeriods, ...edited, ...editedOld] : [...saved];
      const res = await clearOverridesInRanges(ranges);
      cleared = res.cleared;
      kept = res.kept;
      clearError = res.error;
    }
    // AUDIT1269-20261224: MOI luu/xoa gia goc (khong chi khi tick xoa sua tay) tu xep hang 550 ngay cua loai phong bi anh huong.
    const affectedTypeIds = [...new Set([...news, ...edited, ...deletedPeriods].map((p) => p.roomTypeId).concat(changedGuardIds))];
    const horizon = horizonDates(todayStr());
    if (affectedTypeIds.length > 0) queueChannexDates(horizon, HOTEL_ID, { roomTypeIds: affectedTypeIds });
    else if (clearOverrides) queueChannexDates(horizon, HOTEL_ID, { roomTypeIds: types.map((t) => t.id) });
    // AUDIT1269-20261224: audit actor do writeAuditLog tu ghi; details du cu/moi + pham vi xep hang.
    for (const tid of (affectedTypeIds.length > 0 ? affectedTypeIds : clearOverrides ? types.map((t) => t.id) : [])) {
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "price_updated", entityType: "rate_price", entityId: tid,
        summary: `Lưu giá gốc ${types.find((t) => t.id === tid)?.name ?? tid}: ${news.filter((p) => p.roomTypeId === tid).length} mới, ${edited.filter((p) => p.roomTypeId === tid).length} sửa, ${deletedPeriods.filter((p) => p.roomTypeId === tid).length} xoá${changedGuardIds.includes(tid) ? ", đổi giá sàn/trần" : ""}; xếp hàng ${PRICE_HORIZON_DAYS} ngày`,
        details: {
          roomTypeId: tid, horizonDays: PRICE_HORIZON_DAYS, queuedFrom: horizon[0], queuedTo: horizon[horizon.length - 1],
          newPeriods: news.filter((p) => p.roomTypeId === tid).map((p) => ({ from: p.from, to: p.to, price: p.price })),
          editedPeriods: edited.filter((p) => p.roomTypeId === tid).map((p) => { const o = saved.find((x) => x.id === p.id); return { id: p.id, old: o ? { from: o.from, to: o.to, price: o.price } : null, next: { from: p.from, to: p.to, price: p.price } }; }),
          deletedPeriods: deletedPeriods.filter((p) => p.roomTypeId === tid).map((p) => ({ id: p.id, from: p.from, to: p.to, price: p.price })),
          guard: changedGuardIds.includes(tid) ? { old: savedGuards[tid] ?? {}, next: guards[tid] } : null,
          clearOverrides, clearedOverrides: cleared, keptRestrictionDays: kept, clearOverridesError: clearError,
        },
      });
    }
    await loadAll(true);
    setSaving(false);
    setClearOverrides(false);
    if (clearError) setErr(clearError);
    const parts: string[] = [];
    if (news.length > 0) parts.push(`${news.length} giai đoạn mới`);
    if (edited.length > 0) parts.push(`${edited.length} giai đoạn đã sửa`);
    if (deletedIds.length > 0) parts.push(`${deletedIds.length} giai đoạn đã xoá`);
    if (changedGuardIds.length > 0) parts.push(`khoảng giá an toàn cho ${changedGuardIds.length} loại phòng`);
    let toast = parts.length > 0
      ? `Đã lưu thay đổi giá gốc (${parts.join(", ")}). Đã xếp hàng đồng bộ ${PRICE_HORIZON_DAYS} ngày tới cho loại phòng bị ảnh hưởng.`
      : `Đã áp dụng giá gốc hiện tại. Đã xếp hàng đồng bộ ${PRICE_HORIZON_DAYS} ngày tới.`;
    if (clearOverrides) {
      if (clearError) toast += " Xoá giá sửa tay chưa xong — xem lỗi ở trên.";
      else {
        if (cleared > 0) toast += ` Đã xoá ${cleared} giá sửa tay để áp giá gốc mới.`;
        if (kept > 0) toast += ` ${kept} ngày giữ nguyên giá vì đang có hạn chế.`;
        if (cleared === 0 && kept === 0) toast += " Không có giá sửa tay nào trong khoảng này.";
      }
    }
    showToast(toast);
  }

  // Loai phong cua tab dang chon; doi tab khong lam mat thay doi
  // chua luu vi periods/editId/addFor deu o cap trang, khong theo tab.
  const activeType = types.find((x) => x.id === tabType) ?? types[0] ?? null;
  const activeList = activeType ? periods.filter((p) => p.roomTypeId === activeType.id).sort(byPeriod) : [];
  const activeToday = activeType ? priceOn(periods, activeType.id, viewDate) : 0;
  const activePeriod = activeList.find((p) => p.from <= viewDate && viewDate <= p.to);
  const activeEditing = editId ? activeList.find((p) => p.id === editId) ?? null : null;
  const guard = activeType ? (guards[activeType.id] ?? {}) : {};
  // AUDIT1269-20261224: phu gia cuon 550 ngay tung loai phong + sua tay cua tab dang xem.
  const coverage = types.map((t) => ({ type: t, ...baseCoverage(periods, t.id, todayStr()) }));
  const activeOverrides = activeType ? overrides.filter((o) => plans.find((pl) => pl.id === o.planId)?.roomTypeId === activeType.id) : [];

  if (loading) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-[var(--cb-text)]">Giá gốc (Base Rate)</h1>
        <p className="mt-4 text-sm text-[var(--cb-muted)]">Đang tải…</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--cb-text)]">Giá gốc (Base Rate)</h1>
          <p className="mt-1 text-sm text-[var(--cb-muted)]">
            Giá gốc theo loại phòng. Ngày không có giai đoạn thì giá là 0. Giá OTA tự tính từ giá này. Lịch giá lấy giá ở đây để hiển thị.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <button
            onClick={() => void confirmSave()}
            disabled={!canPlans || ((!dirty && !clearOverrides) || saving || guardMinus.minusAttempt || addMinus.minusAttempt || editMinus.minusAttempt)}
            className="cb-btn-primary px-5 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
            title={plansReadOnly ? "Chỉ xem giá gốc — sửa cần Quản lý tòa/Admin (rates.plans)" : dirty || clearOverrides ? "Lưu các thay đổi vào cơ sở dữ liệu" : "Chưa có thay đổi nào để lưu"}
          >
            {saving ? "Đang lưu…" : "Xác nhận"}
          </button>
          <label className={`flex cursor-pointer items-center gap-1.5 text-xs text-ink ${saving ? "opacity-50" : ""}`}>
            <input
              type="checkbox"
              checked={clearOverrides}
              disabled={!canPlans || (saving)}
              onChange={(e) => setClearOverrides(e.target.checked)}
              className="h-3.5 w-3.5"
            />
            Áp dụng cho cả các ngày đã sửa tay (xoá giá sửa tay trong khoảng này)
          </label>
        </div>
      </div>

      {plansReadOnly && (
        <div className="mt-4 rounded-xl bg-warning-soft px-4 py-3 text-sm text-ink">
          <b>Chỉ xem giá gốc:</b> vai của bạn ({perms.roleName || "hiện tại"}) không sửa được giai đoạn giá, giá sàn/trần ở tòa này — các ô và nút sửa đã khóa.
          Sửa giá gốc cần Quản lý tòa/Admin (rates.plans).
        </div>
      )}
      {err && (
        <div className="mt-4 rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm font-medium text-danger">{err}</div>
      )}
      {(dirty || clearOverrides) && !err && (
        <div className="mt-4 rounded-xl border border-line bg-primary-soft px-4 py-2.5 text-sm text-ink">
          {dirty
            ? <>Có thay đổi chưa lưu — bấm <b>Xác nhận</b> để lưu vào cơ sở dữ liệu.</>
            : <>Đã tick “Áp dụng cho cả các ngày đã sửa tay” — bấm <b>Xác nhận</b> để xoá giá sửa tay theo giá gốc hiện tại.</>}
        </div>
      )}

      {coverage.some((c) => !c.ok) && (
        <div className="mt-4 rounded-xl border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-ink">
          <b>Nhắc phủ giá {PRICE_HORIZON_DAYS} ngày tới:</b>
          <ul className="mt-1 list-disc pl-5">
            {coverage.filter((c) => !c.ok).map((c) => (
              <li key={c.type.id}>{c.type.name}: đã phủ {c.coveredDays}/{PRICE_HORIZON_DAYS} ngày{c.coveredUntil ? ` (tới ${fmtDateFull(c.coveredUntil)})` : " (chưa có giá từ hôm nay)"} — còn thiếu {c.missingDays} ngày, cần bổ sung giai đoạn tới {fmtDateFull(c.horizonEnd)}.</li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-2 text-sm text-ink">
        <span className="font-semibold">Xem ngày</span>
        <DatePicker value={viewDate} onChange={(v) => setViewDate(v || todayStr())} />
      </div>

      {types.length === 0 ? (
        <div className="mt-4 rounded-xl border border-line bg-surface p-5 text-sm text-[var(--cb-muted)]">
          Chưa có loại phòng nào. Tạo loại phòng ở mục Thiết lập khách sạn → Loại phòng trước.
        </div>
      ) : activeType ? (
        <>
          {/* Tab keo ngang duoc: it loai phong thi tab gian deu, nhieu loai phong thi truot ngang (gap 10px). */}
          <div className="mt-4 flex gap-2.5 overflow-x-auto rounded-lg bg-[var(--nui-bg)] p-1" role="tablist" aria-label="Loại phòng">
            {types.map((t) => {
              const sel = t.id === activeType.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={sel}
                  onClick={() => setTabType(t.id)}
                  className={`flex-1 shrink-0 whitespace-nowrap rounded-md px-2 py-2 text-sm font-medium ${sel ? "bg-primary text-white" : "text-ink hover:bg-primary-soft"}`}
                >
                  {t.name}
                </button>
              );
            })}
          </div>
          <div key={activeType.id} className="page-enter mt-4 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
              <div className="border-b border-[var(--nui-bg)] bg-primary-soft px-4 py-3">
                <span className="text-[15px] font-bold text-ink">{activeType.name}</span>
                {activeType.code ? <span className="ml-2 text-xs font-medium text-[var(--cb-muted)]">{activeType.code}</span> : null}
                <span className="ml-2 text-sm text-[var(--cb-muted)]">Ngày đang xem: <b className="text-ink">{fmt(activeToday)}</b></span>
              </div>
              <table className="w-full text-sm text-ink">
                <thead>
                  <tr className="text-left text-xs text-[var(--cb-muted)]">
                    <th className="px-4 py-2 font-semibold">Giai đoạn</th>
                    <th className="px-4 py-2 text-right font-semibold">Giá / đêm</th>
                    <th className="w-32 px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {activeList.length === 0 && (
                    <tr className="border-t border-[var(--nui-bg)]">
                      <td colSpan={3} className="px-4 py-3 text-[var(--cb-muted)]">Chưa có giai đoạn — giá là 0 cho đến khi thêm giai đoạn.</td>
                    </tr>
                  )}
                  {activeList.map((p) => (
                    <tr key={p.id} className="border-t border-[var(--nui-bg)]">
                      <td className="px-4 py-2.5">
                        {fmtDate(p.from)} – {fmtDate(p.to)}
                        {activePeriod?.id === p.id && (
                          <span className="ml-2 rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">đang áp dụng</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{fmt(p.price)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <span className="inline-flex gap-1.5">
                          <button disabled={!canPlans} onClick={() => openEdit(p)} className="rounded-lg border border-line px-2.5 py-1 text-xs font-semibold text-ink hover:bg-primary-soft hover:text-primary">Sửa</button>
                          <button disabled={!canPlans} onClick={() => removePeriod(p.id)} className="rounded-lg border border-line px-2.5 py-1 text-xs font-semibold text-ink hover:bg-danger-soft hover:text-danger">Xoá</button>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {/* Khoang gia an toan cua loai phong nay */}
              <div className="border-t border-[var(--nui-bg)] px-4 py-3">
                <div className="text-sm font-bold text-ink">Khoảng giá an toàn</div>
                <p className="mt-1 text-xs text-[var(--cb-muted)]">
                  Giá sàn chặn cứng để chống gõ thiếu số 0/bán lỗ; giá trần chỉ cảnh báo và bắt xác nhận vì lễ/Tết có thể bán cao chủ đích. Giá {formatMoney(0, currency)} luôn bị chặn. Để trống 1 ô nghĩa là không giới hạn phía đó.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-ink">
                  <label className="flex items-center gap-2 font-medium">
                    Giá sàn
                    <input disabled={!canPlans} onKeyDown={guardMinus.keyDown} onPaste={guardMinus.paste} onBeforeInput={guardMinus.beforeInput} onDrop={guardMinus.drop} onInput={guardMinus.input}
                      type="text"
                      inputMode="decimal"
                      value={guardTexts[activeType.id]?.min !== undefined ? fmtPriceText(guardTexts[activeType.id].min ?? "", currency) : guard.min === undefined ? "" : fmt(guard.min)}
                      onChange={(e) => setGuard(activeType.id, "min", parsePriceInput(e.target.value, currency))}
                      placeholder="Không giới hạn"
                      aria-invalid={isNegativeMoneyText(guardTexts[activeType.id]?.min) || (guard.min !== undefined && guard.min < 0)}
                      className={`cb-input-pill w-36 px-2 py-1.5 text-right font-semibold ${isNegativeMoneyText(guardTexts[activeType.id]?.min) || (guard.min !== undefined && guard.min < 0) ? "border-danger focus:border-danger" : ""}`}
                    />
                    <span className="text-[var(--cb-muted)]">{currency}</span>
                  </label>
                  <label className="flex items-center gap-2 font-medium">
                    Giá trần
                    <input disabled={!canPlans} onKeyDown={guardMinus.keyDown} onPaste={guardMinus.paste} onBeforeInput={guardMinus.beforeInput} onDrop={guardMinus.drop} onInput={guardMinus.input}
                      type="text"
                      inputMode="decimal"
                      value={guardTexts[activeType.id]?.max !== undefined ? fmtPriceText(guardTexts[activeType.id].max ?? "", currency) : guard.max === undefined ? "" : fmt(guard.max)}
                      onChange={(e) => setGuard(activeType.id, "max", parsePriceInput(e.target.value, currency))}
                      placeholder="Không giới hạn"
                      aria-invalid={isNegativeMoneyText(guardTexts[activeType.id]?.max) || (guard.max !== undefined && guard.max < 0)}
                      className={`cb-input-pill w-36 px-2 py-1.5 text-right font-semibold ${isNegativeMoneyText(guardTexts[activeType.id]?.max) || (guard.max !== undefined && guard.max < 0) ? "border-danger focus:border-danger" : ""}`}
                    />
                    <span className="text-[var(--cb-muted)]">{currency}</span>
                  </label>
                </div>
                {(guardMinus.minusAttempt || isNegativeMoneyText(guardTexts[activeType.id]?.min) || isNegativeMoneyText(guardTexts[activeType.id]?.max) || (guard.min !== undefined && guard.min < 0) || (guard.max !== undefined && guard.max < 0)) && (
                  <p className="mt-1.5 text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</p>
                )}
                {guard.min !== undefined && guard.max !== undefined && guard.min > guard.max && (
                  <p className="mt-1.5 text-xs font-medium text-danger">Giá sàn đang cao hơn giá trần — sửa lại trước khi bấm Xác nhận.</p>
                )}
                <p className="mt-1.5 text-xs text-[var(--cb-muted)]">Đổi xong bấm Xác nhận ở trên để lưu vào cơ sở dữ liệu.</p>
              </div>
              {activeEditing ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--nui-bg)] bg-primary-soft/50 px-4 py-3 text-sm text-ink">
                  <span className="font-semibold">Sửa giai đoạn</span>
                  <label className="font-medium">Từ</label>
                  <DatePicker value={editFrom} onChange={setEditFrom} />
                  <label className="font-medium">Đến</label>
                  <DatePicker value={editTo} onChange={setEditTo} min={editFrom} rangeStart={editFrom} />
                  <label className="font-medium">Giá</label>
                  <input disabled={!canPlans} onKeyDown={editMinus.keyDown} onPaste={editMinus.paste} onBeforeInput={editMinus.beforeInput} onDrop={editMinus.drop} onInput={editMinus.input}
                    type="text"
                    inputMode="decimal"
                    value={fmtPriceText(editPrice, currency)}
                    onChange={(e) => setEditPrice(parsePriceInput(e.target.value, currency))}
                    placeholder="Nhập giá"
                    aria-invalid={editMinus.minusAttempt || isNegativeMoneyText(editPrice)}
                    className={`cb-input-pill w-36 px-2 py-1.5 text-right font-semibold ${editMinus.minusAttempt || isNegativeMoneyText(editPrice) ? "border-danger focus:border-danger" : ""}`}
                  />
                  <span className="text-[var(--cb-muted)]">{currency}</span>
                  <button onClick={() => submitEdit(activeType.id)} disabled={!canPlans || (editMinus.minusAttempt)} className="cb-btn-primary px-4 py-1.5 text-sm disabled:opacity-50">Lưu</button>
                  <button onClick={() => { editMinus.reset(); setEditId(null); setErr(""); }} className="cb-btn-ghost px-3 py-1.5 text-sm">Huỷ</button>
                  {(editMinus.minusAttempt || isNegativeMoneyText(editPrice)) && <span className="w-full text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}
                  <span className="w-full text-xs text-[var(--cb-muted)]">Lưu vào danh sách tạm — bấm Xác nhận ở trên để lưu vào cơ sở dữ liệu.</span>
                </div>
              ) : addFor === activeType.id ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--nui-bg)] bg-primary-soft/50 px-4 py-3 text-sm text-ink">
                  <label className="font-medium">Từ</label>
                  <DatePicker value={addFrom} onChange={setAddFrom} />
                  <label className="font-medium">Đến</label>
                  <DatePicker value={addTo} onChange={setAddTo} min={addFrom} rangeStart={addFrom} />
                  <label className="font-medium">Giá</label>
                  <input disabled={!canPlans} onKeyDown={addMinus.keyDown} onPaste={addMinus.paste} onBeforeInput={addMinus.beforeInput} onDrop={addMinus.drop} onInput={addMinus.input}
                    type="text"
                    inputMode="decimal"
                    value={fmtPriceText(addPrice, currency)}
                    onChange={(e) => setAddPrice(parsePriceInput(e.target.value, currency))}
                    placeholder="Nhập giá"
                    aria-invalid={addMinus.minusAttempt || isNegativeMoneyText(addPrice)}
                    className={`cb-input-pill w-36 px-2 py-1.5 text-right font-semibold ${addMinus.minusAttempt || isNegativeMoneyText(addPrice) ? "border-danger focus:border-danger" : ""}`}
                  />
                  <span className="text-[var(--cb-muted)]">{currency}</span>
                  <button onClick={() => submitAdd(activeType.id)} disabled={!canPlans || (addMinus.minusAttempt)} className="cb-btn-primary px-4 py-1.5 text-sm disabled:opacity-50">Thêm</button>
                  <button onClick={() => { addMinus.reset(); setAddFor(null); setErr(""); }} className="cb-btn-ghost px-3 py-1.5 text-sm">Huỷ</button>
                  {(addMinus.minusAttempt || isNegativeMoneyText(addPrice)) && <span className="w-full text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}
                </div>
              ) : (
                <div className="border-t border-[var(--nui-bg)] px-4 py-3">
                  <button disabled={!canPlans} onClick={() => openAdd(activeType.id)} className="cb-btn-ghost px-3 py-1.5 text-sm font-semibold">+ Thêm giai đoạn</button>
                </div>
              )}
          </div>
        </>
      ) : null}

      {activeType && (
        <div className="mt-4 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          <div className="border-b border-[var(--nui-bg)] px-4 py-3">
            <span className="text-[15px] font-bold text-ink">Giá sửa tay đang thắng công thức — {activeType.name}</span>
            <span className="ml-2 text-xs text-[var(--cb-muted)]">{activeOverrides.length} ngày từ hôm nay. Xoá 1 dòng để ngày đó về giá công thức (giá gốc + % kênh).</span>
          </div>
          {activeOverrides.length === 0 ? (
            <p className="px-4 py-3 text-sm text-[var(--cb-muted)]">Không có giá sửa tay nào từ hôm nay cho loại phòng này.</p>
          ) : (
            <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-sm text-ink">
              <thead><tr className="text-left text-xs text-[var(--cb-muted)]">
                <th className="px-4 py-2 font-semibold">Ngày</th><th className="px-4 py-2 font-semibold">Gói / kênh</th>
                <th className="px-4 py-2 text-right font-semibold">Giá sửa tay</th><th className="px-4 py-2 text-right font-semibold">Giá công thức</th>
                <th className="px-4 py-2 text-right font-semibold">Lệch</th><th className="w-40 px-4 py-2"></th>
              </tr></thead>
              <tbody>
                {activeOverrides.map((o) => {
                  const plan = plans.find((pl) => pl.id === o.planId);
                  const formula = plan ? resolvePlanPrice(plan, o.date, plans, undefined, saved, currency) : undefined;
                  const dev = formula !== undefined ? priceDeviationPct(formula, o.price) : null;
                  const key = `${o.planId}|${o.date}`;
                  return (
                    <tr key={key} className="border-t border-[var(--nui-bg)]">
                      <td className="px-4 py-2.5 tabular-nums">{fmtDateFull(o.date)}</td>
                      <td className="px-4 py-2.5">{plan?.name ?? o.planId} <span className="text-xs text-[var(--cb-muted)]">({plan?.channelCode ?? ""})</span></td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{fmt(o.price)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formula !== undefined ? fmt(formula) : "Chưa có giá gốc"}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{dev === null ? "—" : `${Math.round(dev)}%`}</td>
                      <td className="px-4 py-2.5 text-right">
                        <button disabled={!canPlans || deletingOverride === key} onClick={() => askDeleteOverride(o)} title={plansReadOnly ? "Chỉ xem — xoá giá sửa tay cần Quản lý tòa/Admin (rates.plans)" : "Xoá giá sửa tay, ngày này về giá công thức"} className="rounded-lg border border-line px-2.5 py-1 text-xs font-semibold text-ink hover:bg-danger-soft hover:text-danger disabled:cursor-not-allowed disabled:opacity-50">
                          {deletingOverride === key ? "Đang xoá…" : "Xoá — về công thức"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
        </div>
      )}
      {confirmReq && <ConfirmDialog message={confirmReq.message} confirmLabel="Vẫn thực hiện" onConfirm={confirmReq.onConfirm} onCancel={() => setConfirmReq(null)} />}
      <p className="mt-4 text-xs text-[var(--cb-muted)]">
        Thay đổi (thêm/sửa/xoá giai đoạn) chỉ lưu khi bấm <b>Xác nhận</b>. Lịch giá vẫn sửa được theo kiểu ghi đè khoảng ngày (giá sửa tay), nhưng không sửa được base rate ở đó — muốn đổi base rate thì sửa ở trang này.
      </p>
    </div>
  );
}
