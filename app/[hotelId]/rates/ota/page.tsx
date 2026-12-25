// AUDIT1278-20261225 — gia kenh %: san/0 chan cung; tran + lech >30% xac nhan khi luu.
"use client";
// AUDIT1269-20261224 — luu % tu xep 550 ngay, chan gia kenh <=0/san, xac nhan tran/lech >30%, nhac phu gia goc.
// AUDIT1257-20261223 — vai chi xem (Ke toan/FO): banner giai thich + nut Xac nhan disabled co ly do, khong de o % disabled im lang.
// AUDIT1256-20261223 — Cach tinh gia kenh/% can rates.plans (Quan ly toa/Admin); FO/Supervisor chi xem.
// REG40FIX-20261216 — go -100 khong bi bien thanh +100; % <=-100 chan luu.
// OTA8 — app/[hotelId]/rates/ota/page.tsx (Gia kenh ban)
// OTA9: cac loai phong hien theo tab (1 tab 1 loai phong),
// thay cho cac the xep chong; tab cach nhau 10px, nhieu loai
// phong thi keo ngang duoc; cham tron tren tab bao loai phong da doi.
// OTA10: the loai phong co hieu ung mo dan + truot nhe khi doi tab.
// OTA11: the loai phong chay lai hieu ung ca khi doi kenh (vi doi kenh
// ma % giong nhau thi noi dung gan nhu khong doi, kho nhan biet).
// Moi kenh (Website dung dau, roi OTA) x moi loai phong tu chon 1 trong
// 2 cach tinh: "Ke thua gia goc" (gia = gia goc) hoac "Theo %" (gia =
// gia goc + %). % ap truc tiep vao gia goc, khong cong don. % luu o
// formula_id cua goi gia (null = ke thua). Gia sua tay thang %.

import { useEffect, useMemo, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { useParams } from "next/navigation";
import { useToast } from "@/components/Toast";
import { DatePicker } from "@/components/DatePicker";
import { CHANNELS, getFormula, applyFormula } from "@/lib/mock-data";
import { queueChannexDates } from "@/lib/channex-outbox";
import { writeAuditLog } from "@/lib/audit-log";
import { formatMoneyExact } from "@/lib/money"; // CURR3-20261218
import ConfirmDialog from "@/components/ConfirmDialog"; // AUDIT1269-20261224
import { PRICE_HORIZON_DAYS, baseCoverage, horizonDates, needsPriceDeviationConfirm, priceCeilingWarning, priceDeviationPct, priceSafetyError } from "@/lib/pricing-safety"; // AUDIT1269-20261224

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";
// Website dung dau, roi cac kenh OTA.
const PRICE_CHANNELS = [
  CHANNELS.find((c) => c.code === "website")!,
  ...CHANNELS.filter((c) => c.type === "ota"),
];
const QUICK_PCTS = [5, 10, 15, -10];

type RoomType = { id: string; name: string; code?: string | null; minPrice?: number; maxPrice?: number }; // AUDIT1269-20261224: san/tran de chan gia kenh
type Plan = { id: string; channelCode: string; roomTypeId: string; formulaId?: string | null; derivedFromId?: string | null };
type Period = { id: string; roomTypeId: string; from: string; to: string; price: number };
// Che do tinh gia cua 1 cap (kenh x loai phong).
type Mode = "inherit" | "pct";
// Ban nhap chua xac nhan, giu theo tung kenh.
type Draft = { mode: Mode; pct: number };
type PriceRow = { rate_plan_id: string; date: string; price: number | null; min_stay: number | null; max_stay: number | null; stop_sell: boolean | null; cta: boolean | null; ctd: boolean | null };

const fmt = (n: number, currency = "VND") => formatMoneyExact(n, currency); // CURR3-20261218
const p2 = (n: number) => String(n).padStart(2, "0");
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};
const fmtShort = (s: string) => {
  const [y, m, d] = s.split("-");
  return `${d}/${m}`;
};
const fmtDate = (s: string) => {
  const [y, m, d] = s.split("-");
  return `${d}/${m}/${y}`;
};
// Gia goc cua 1 loai phong vao 1 ngay (0 neu khong co giai doan nao chua ngay do).
const basePriceOn = (periods: Period[], typeId: string, date: string) => {
  const pd = periods.find((x) => x.roomTypeId === typeId && x.from <= date && date <= x.to);
  return pd ? pd.price : 0;
};
const formulaIdForPct = (pct: number) =>
  pct > 0 ? `f-plus${pct}` : pct < 0 ? `f-minus${-pct}` : null;
// % cua 1 goi (null = ke thua gia goc).
const pctOfPlan = (plan: Plan | undefined) => {
  const f = getFormula(plan?.formulaId ?? undefined);
  return f && f.kind === "percent" ? f.value : 0;
};
const modeOfPlan = (plan: Plan | undefined): Mode => (plan?.formulaId ? "pct" : "inherit");
// Gia kenh tinh tu gia goc + % (tron theo tien te: VND nghin, USD 2 le).
const channelPrice = (base: number, mode: Mode, pct: number, currency = "VND") =>
  mode === "inherit" || pct === 0 ? base : applyFormula(base, { id: formulaIdForPct(pct) ?? "", name: "", kind: "percent", value: pct }, currency);
// Trang thai da luu cua 1 kenh (theo tung loai phong).
const savedMapFor = (plans: Plan[], types: RoomType[], channelCode: string) => {
  const next: Record<string, Draft> = {};
  for (const t of types) {
    const plan = plans.find((p) => p.channelCode === channelCode && p.roomTypeId === t.id);
    next[t.id] = { mode: modeOfPlan(plan), pct: pctOfPlan(plan) };
  }
  return next;
};

export default function OtaPage() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canPlans = perms.can("rates.plans");
  const plansReadOnly = !perms.loading && !canPlans; // AUDIT1257
  const [types, setTypes] = useState<RoomType[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [channel, setChannel] = useState("website");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saved, setSaved] = useState<Record<string, Draft>>({});
  // Ban nhap % chua xac nhan, giu theo tung kenh.
  const [stash, setStash] = useState<Record<string, Record<string, Draft>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { showToast } = useToast();
  const [err, setErr] = useState("");
  // Tick de khi luu % moi thi xoa luon gia sua tay cua kenh nay (mac dinh: giu nguyen).
  const [clearOverrides, setClearOverrides] = useState(false);
  // Ngay dung de xem truoc gia kenh (live preview).
  const [viewDate, setViewDate] = useState(todayStr());
  // Tab theo loai phong: rong = loai phong dau tien trong danh sach.
  const [tabType, setTabType] = useState("");
  const [pctText, setPctText] = useState<{ key: string; text: string } | null>(null); // REG40FIX-20261216
  const [currency, setCurrency] = useState("VND"); // CURR3-20261218
  const [confirmReq, setConfirmReq] = useState<{ message: string; onConfirm: () => void } | null>(null); // AUDIT1269-20261224

  const dirty = useMemo(() => JSON.stringify(drafts) !== JSON.stringify(saved), [drafts, saved]);
  const changedCount = useMemo(
    () => types.filter((t) => JSON.stringify(drafts[t.id]) !== JSON.stringify(saved[t.id])).length,
    [drafts, saved, types]
  );
  const chName = PRICE_CHANNELS.find((c) => c.code === channel)?.name ?? channel;
  const isWebsite = channel === "website";

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [HOTEL_ID]);

  // Doi kenh: cat ban nhap cua kenh cu (neu co thay doi chua luu),
  // roi nap kenh moi — uu tien ban nhap da co, neu khong thi lay tu goi gia.
  function changeChannel(next: string) {
    if (next === channel) return;
    setClearOverrides(false);
    setErr("");
    if (dirty) setStash((prev) => ({ ...prev, [channel]: { ...drafts } }));
    const savedNext = savedMapFor(plans, types, next);
    setDrafts(stash[next] ?? savedNext);
    setSaved(savedNext);
    setChannel(next);
  }

  async function loadAll() {
    setLoading(true);
    setErr("");
    const [hotelRes, tRes, plRes, pRes] = await Promise.all([
      supabase.from("hotels").select("currency").eq("id", HOTEL_ID).maybeSingle(),
      supabase.from("room_types").select("id, name, code, min_price, max_price").eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID).order("name"),
      supabase.from("rate_plans").select("id, channel_code, room_type_id, formula_id, derived_from_id").eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID),
      supabase.from("base_rate_periods").select("id, room_type_id, from_date, to_date, price").eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID).order("from_date"),
    ]);
    if (hotelRes.data?.currency) setCurrency(hotelRes.data.currency as string); // CURR3-20261218
    if (tRes.error) { setErr("Không tải được loại phòng: " + tRes.error.message); setLoading(false); return; }
    if (plRes.error) { setErr("Không tải được gói giá: " + plRes.error.message); setLoading(false); return; }
    if (pRes.error) { setErr("Không tải được giai đoạn giá gốc: " + pRes.error.message); setLoading(false); return; }
    const typeList = ((tRes.data ?? []) as { id: string; name: string; code: string | null; min_price: number | null; max_price: number | null }[])
      .map((r) => ({ id: r.id, name: r.name, code: r.code, minPrice: r.min_price ?? undefined, maxPrice: r.max_price ?? undefined })); // AUDIT1269-20261224
    const planList = ((plRes.data ?? []) as { id: string; channel_code: string; room_type_id: string; formula_id: string | null; derived_from_id: string | null }[]).map((r) => ({
      id: r.id, channelCode: r.channel_code, roomTypeId: r.room_type_id, formulaId: r.formula_id, derivedFromId: r.derived_from_id,
    }));
    setTypes(typeList);
    setPlans(planList);
    setPeriods(((pRes.data ?? []) as { id: string; room_type_id: string; from_date: string; to_date: string; price: number }[]).map((r) => ({
      id: r.id, roomTypeId: r.room_type_id, from: r.from_date, to: r.to_date, price: Number(r.price),
    })));
    // Nap cach tinh cua kenh mac dinh (Website) ngay tu du lieu vua tai ve.
    const init = savedMapFor(planList, typeList, channel);
    setDrafts(init);
    setSaved(init);
    setStash({});
    setLoading(false);
  }

  // Dam bao co goi Website (goc) cho loai phong — goi OTA tro ve no.
  async function ensureWebsitePlan(typeId: string): Promise<string | undefined> {
    if (!canPlans) return undefined;
    const ex = plans.find((p) => p.channelCode === "website" && p.roomTypeId === typeId);
    if (ex) return ex.id;
    const id = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const { error } = await supabase.from("rate_plans").insert({
      id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
      room_type_id: typeId, channel_code: "website",
      name: "Website", cancellation_policy: "flexible", meal_plan: "room_only", policy_id: null,
      derived_from_id: null, formula_id: null,
    });
    if (error) { setErr("Không tạo được gói gốc Website: " + error.message); return undefined; }
    setPlans((prev) => [...prev, { id, channelCode: "website", roomTypeId: typeId, formulaId: null, derivedFromId: null }]);
    return id;
  }

  // Xoa gia sua tay (rate_prices) cua kenh dang chon cho cac loai phong da
  // doi cach tinh, de cach tinh moi ap dung cho ca cac ngay da sua tay.
  // Dong khong co han che thi xoa han; dong co han che thi giu han che,
  // chi dat gia ve NULL (gia se tinh lai theo cach tinh moi).
  async function clearOverridesForChannel(typeIds: string[], next: Record<string, Draft>): Promise<{ cleared: number; kept: number; error: string | null }> {
    let cleared = 0;
    let kept = 0;
    let clearError: string | null = null;
    const changedDates = new Set<string>();
    for (const typeId of typeIds) {
      if (clearError) break;
      const plan = plans.find((p) => p.channelCode === channel && p.roomTypeId === typeId);
      if (!plan) continue;
      const rows: PriceRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data: page, error } = await supabase
          .from("rate_prices")
          .select("rate_plan_id, date, price, min_stay, max_stay, stop_sell, cta, ctd")
          .eq("rate_plan_id", plan.id)
          .order("date")
          .range(from, from + 999);
        if (error) { clearError = "Không tải được giá sửa tay: " + error.message; break; }
        rows.push(...((page ?? []) as PriceRow[]));
        if (!page || page.length < 1000) break;
      }
      if (clearError) break;
      const toDelete: string[] = [];
      const toNull: { rate_plan_id: string; date: string; price: null; min_stay: number | null; max_stay: number | null; stop_sell: boolean; cta: boolean; ctd: boolean }[] = [];
      for (const row of rows) {
        const hasRestriction = row.min_stay != null || row.max_stay != null || !!row.stop_sell || !!row.cta || !!row.ctd;
        if (!hasRestriction) toDelete.push(row.date);
        else toNull.push({ rate_plan_id: row.rate_plan_id, date: row.date, price: null, min_stay: row.min_stay, max_stay: row.max_stay, stop_sell: !!row.stop_sell, cta: !!row.cta, ctd: !!row.ctd });
      }
      if (toDelete.length > 0) {
        const { error } = await supabase.from("rate_prices").delete().eq("rate_plan_id", plan.id).in("date", toDelete);
        if (error) { clearError = "Không xoá được giá sửa tay: " + error.message; break; }
        cleared += toDelete.length;
        toDelete.forEach((d) => changedDates.add(d));
      }
      if (toNull.length > 0) {
        const { error } = await supabase.from("rate_prices").upsert(toNull, { onConflict: "rate_plan_id,date" });
        if (error) { clearError = "Không cập nhật được giá cho ngày có hạn chế: " + error.message; break; }
        kept += toNull.length;
        toNull.forEach((r) => changedDates.add(r.date));
      }
      if (toDelete.length + toNull.length > 0) {
        const typeName = types.find((t) => t.id === typeId)?.name ?? typeId;
        const d = next[typeId];
        const label = d.mode === "inherit" ? "kế thừa giá gốc" : `${d.pct > 0 ? "+" : ""}${d.pct}%`;
        await writeAuditLog({
          hotelId: HOTEL_ID,
          accountId: ACCOUNT_ID,
          action: "price_updated",
          entityType: "rate_price",
          entityId: typeId,
          summary: `Đổi cách tính ${chName} cho ${typeName} (${label}): xoá ${toDelete.length} giá sửa tay${toNull.length > 0 ? `, ${toNull.length} ngày giữ hạn chế và tính lại giá` : ""}`,
          details: { roomTypeId: typeId, channel, mode: d.mode, pct: d.pct, cleared: toDelete.length, kept: toNull.length },
        });
      }
    }
    queueChannexDates([...changedDates], HOTEL_ID);
    return { cleared, kept, error: clearError };
  }

  async function confirmSave(confirmedDeviation = false) {
    if (!canPlans) { setErr("Sửa cách tính giá kênh cần Quản lý tòa/Admin (rates.plans)."); return; }
    if (!dirty || saving) return;
    setSaving(true);
    setErr("");
    // % <= -100% thi gia kenh <= 0 (am hoac bang 0) — khong hop le.
    for (const t of types) {
      const d = drafts[t.id];
      if (!d) continue;
      const s = saved[t.id];
      if (JSON.stringify(d) === JSON.stringify(s)) continue;
      if (d.mode === "pct" && (!Number.isFinite(d.pct) || d.pct <= -100)) {
        setErr(`% của ${t.name} phải lớn hơn -100% (nếu không giá kênh sẽ bằng 0 hoặc âm).`);
        setSaving(false);
        return;
      }
    }
    // AUDIT1269-20261224: gia kenh sau % phai >0 va khong duoi san; tren tran/lech >30% phai xac nhan.
    const deviations: string[] = [];
    for (const t of types) {
      const d = drafts[t.id]; const sv = saved[t.id];
      if (!d || JSON.stringify(d) === JSON.stringify(sv)) continue;
      const futurePeriods = periods.filter((pd) => pd.roomTypeId === t.id && pd.to >= todayStr() && pd.price > 0);
      const samples = futurePeriods.length > 0 ? futurePeriods : (basePriceOn(periods, t.id, viewDate) > 0 ? [{ id: "", roomTypeId: t.id, from: viewDate, to: viewDate, price: basePriceOn(periods, t.id, viewDate) }] : []);
      let worst: { from: string; oldPrice: number; newPrice: number; pct: number } | null = null;
      let ceilingWorst: { from: string; newPrice: number; max: number } | null = null;
      for (const pd of samples) {
        const newPrice = channelPrice(pd.price, d.mode, d.pct, currency);
        const safety = priceSafetyError(newPrice, { min: t.minPrice, max: t.maxPrice });
        if (safety) {
          setErr(`${chName} — "${t.name}" từ ${fmtDate(pd.from)}: giá kênh ${fmt(newPrice, currency)} ${currency}. ${safety}`);
          setSaving(false); return;
        }
        if (priceCeilingWarning(newPrice, { max: t.maxPrice }) && (!ceilingWorst || newPrice > ceilingWorst.newPrice))
          ceilingWorst = { from: pd.from, newPrice, max: t.maxPrice ?? newPrice };
        const oldPrice = channelPrice(pd.price, sv?.mode ?? "inherit", sv?.pct ?? 0, currency);
        if (needsPriceDeviationConfirm(oldPrice, newPrice)) {
          const pct = priceDeviationPct(oldPrice, newPrice) ?? 0;
          if (!worst || pct > worst.pct) worst = { from: pd.from, oldPrice, newPrice, pct };
        }
      }
      if (worst) deviations.push(`"${t.name}" (${chName}) từ ${fmtDate(worst.from)}: ${fmt(worst.oldPrice, currency)} -> ${fmt(worst.newPrice, currency)} ${currency} (lệch ${Math.round(worst.pct)}%)`);
      if (ceilingWorst) deviations.push(`"${t.name}" (${chName}) từ ${fmtDate(ceilingWorst.from)}: giá kênh ${fmt(ceilingWorst.newPrice, currency)} ${currency} cao hơn giá trần ${fmt(ceilingWorst.max, currency)} ${currency}`);
    }
    if (!confirmedDeviation && deviations.length > 0) {
      setSaving(false);
      setConfirmReq({
        message: `Giá kênh cần xác nhận (lệch hơn 30% hoặc trên giá trần):\n${deviations.join("\n")}\n\nVẫn lưu và xếp hàng đồng bộ ${PRICE_HORIZON_DAYS} ngày tới?`,
        onConfirm: () => { setConfirmReq(null); void confirmSave(true); },
      });
      return;
    }
    let changed = 0;
    for (const t of types) {
      const d = drafts[t.id];
      const s = saved[t.id];
      if (!d || JSON.stringify(d) === JSON.stringify(s)) continue;
      const formulaId = d.mode === "inherit" ? null : formulaIdForPct(d.pct);
      const plan = plans.find((p) => p.channelCode === channel && p.roomTypeId === t.id);
      if (plan) {
        const { error } = await supabase.from("rate_plans").update({ formula_id: formulaId }).eq("id", plan.id).eq("hotel_id", HOTEL_ID).eq("account_id", ACCOUNT_ID);
        if (error) { setErr(`Không lưu được cách tính của ${t.name}: ` + error.message); setSaving(false); return; }
        setPlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, formulaId } : p)));
      } else {
        const webId = await ensureWebsitePlan(t.id);
        if (!webId) { setSaving(false); return; }
        const id = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const { error } = await supabase.from("rate_plans").insert({
          id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
          room_type_id: t.id, channel_code: channel,
          name: chName, cancellation_policy: "flexible", meal_plan: "room_only", policy_id: null,
          derived_from_id: isWebsite ? null : webId, formula_id: formulaId,
        });
        if (error) { setErr(`Không tạo được gói ${chName} cho ${t.name}: ` + error.message); setSaving(false); return; }
        setPlans((prev) => [...prev, { id, channelCode: channel, roomTypeId: t.id, formulaId, derivedFromId: isWebsite ? null : webId }]);
      }
      changed += 1;
    }
    // Tick "Ap dung cho ca cac ngay da sua tay": xoa gia sua tay cua kenh nay
    // cho cac loai phong vua doi cach tinh (chi cac loai da doi, khong dung loai khac).
    const changedTypeIds = types.filter((t) => JSON.stringify(drafts[t.id]) !== JSON.stringify(saved[t.id])).map((t) => t.id);
    let cleared = 0;
    let kept = 0;
    let clearError: string | null = null;
    if (clearOverrides && changedTypeIds.length > 0) {
      const res = await clearOverridesForChannel(changedTypeIds, drafts);
      cleared = res.cleared;
      kept = res.kept;
      clearError = res.error;
    }
    // AUDIT1269-20261224: MOI luu % (khong chi khi tick xoa sua tay) tu xep hang 550 ngay cua loai phong vua doi.
    const horizon = horizonDates(todayStr());
    if (changedTypeIds.length > 0) queueChannexDates(horizon, HOTEL_ID, { roomTypeIds: changedTypeIds });
    // AUDIT1269-20261224: audit actor do writeAuditLog tu ghi; details du cu/moi + pham vi xep hang.
    for (const tid of changedTypeIds) {
      const d = drafts[tid]; const sv = saved[tid];
      await writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "price_updated", entityType: "rate_price", entityId: tid,
        summary: `Đổi cách tính ${chName} cho ${types.find((t) => t.id === tid)?.name ?? tid}: ${sv?.mode === "pct" ? `${sv.pct}%` : "kế thừa"} -> ${d.mode === "pct" ? `${d.pct}%` : "kế thừa giá gốc"}; xếp hàng ${PRICE_HORIZON_DAYS} ngày`,
        details: { roomTypeId: tid, channel, old: sv ?? null, next: d, horizonDays: PRICE_HORIZON_DAYS, queuedFrom: horizon[0], queuedTo: horizon[horizon.length - 1], clearOverrides, clearedOverrides: cleared, keptRestrictionDays: kept, clearOverridesError: clearError },
      });
    }
    setSaved({ ...drafts });
    // Kenh nay da luu xong — xoa ban nhap cua no.
    setStash((prev) => {
      const next = { ...prev };
      delete next[channel];
      return next;
    });
    setSaving(false);
    setClearOverrides(false);
    if (clearError) setErr(clearError);
    let toast = `Đã lưu cách tính giá của ${chName} cho ${changed} loại phòng. Đã xếp hàng đồng bộ ${PRICE_HORIZON_DAYS} ngày tới.`;
    if (clearOverrides) {
      if (clearError) toast += " Xoá giá sửa tay chưa xong — xem lỗi ở trên.";
      else {
        if (cleared > 0) toast += ` Đã xoá ${cleared} giá sửa tay để áp cách tính mới.`;
        if (kept > 0) toast += ` ${kept} ngày giữ nguyên hạn chế và tính lại giá.`;
        if (cleared === 0 && kept === 0) toast += " Không có giá sửa tay nào cho kênh này.";
      }
    }
    showToast(toast);
  }

  const setDraft = (typeId: string, patch: Partial<Draft>) => { if (canPlans) setDrafts((prev) => ({ ...prev, [typeId]: { ...prev[typeId], ...patch } })); };

  // Loai phong cua tab dang chon; doi tab khong lam mat thay doi
  // chua luu vi drafts/saved o cap trang, khong theo tab.
  const activeType = types.find((x) => x.id === tabType) ?? types[0] ?? null;
  const activeDraft = activeType ? (drafts[activeType.id] ?? { mode: "inherit" as Mode, pct: 0 }) : { mode: "inherit" as Mode, pct: 0 };
  const activeSaved = activeType ? (saved[activeType.id] ?? { mode: "inherit" as Mode, pct: 0 }) : { mode: "inherit" as Mode, pct: 0 };
  const activeChanged = JSON.stringify(activeDraft) !== JSON.stringify(activeSaved);
  const activeBase = activeType ? basePriceOn(periods, activeType.id, viewDate) : 0;
  const activePrice = channelPrice(activeBase, activeDraft.mode, activeDraft.pct, currency);
  const pctKey = `${channel}|${activeType?.id ?? ""}`;
  const pctInputText = pctText?.key === pctKey ? pctText.text : String(activeDraft.pct);
  const pctInputError = activeDraft.mode !== "pct" ? "" : pctInputText.trim() === "" || pctInputText.trim() === "-" || pctInputText.trim() === "-." ? "Nhập % hợp lệ." : !Number.isFinite(Number(pctInputText)) ? "Nhập % là số." : Number(pctInputText) <= -100 ? "% phải lớn hơn -100% (nếu không giá kênh sẽ bằng 0 hoặc âm)." : "";
  const setActivePct = (pct: number) => { if (!activeType) return; setPctText({ key: pctKey, text: String(pct) }); setDraft(activeType.id, { pct }); };
  const activeList = activeType ? periods.filter((p) => p.roomTypeId === activeType.id).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0)) : [];
  const coverage = types.map((t) => ({ type: t, ...baseCoverage(periods, t.id, todayStr()) })); // AUDIT1269-20261224

  if (loading) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-[var(--cb-text)]">Giá kênh bán</h1>
        <p className="mt-4 text-sm text-[var(--cb-muted)]">Đang tải…</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--cb-text)]">Giá kênh bán</h1>
          <p className="mt-1 text-sm text-[var(--cb-muted)]">
            Mỗi kênh × mỗi loại phòng chọn 1 trong 2 cách tính: kế thừa giá gốc, hoặc theo % từ giá gốc. % tính thẳng vào giá gốc, không cộng dồn.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <button
            onClick={() => void confirmSave()}
            disabled={!canPlans || (!dirty || saving || !!pctInputError)}
            className="cb-btn-primary px-5 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
            title={plansReadOnly ? "Chỉ xem giá kênh — sửa %/cách tính cần Quản lý tòa/Admin (rates.plans)" : pctInputError || (dirty ? "Lưu cách tính giá đã đổi vào cơ sở dữ liệu" : "Chưa có thay đổi nào để lưu")}
          >
            {saving ? "Đang lưu…" : "Xác nhận"}
          </button>
          <label className={`flex cursor-pointer items-center gap-1.5 text-xs text-ink ${!dirty || saving ? "opacity-50" : ""}`}>
            <input
              type="checkbox"
              checked={clearOverrides}
              disabled={!canPlans || (!dirty || saving)}
              onChange={(e) => setClearOverrides(e.target.checked)}
              className="h-3.5 w-3.5"
            />
            Áp dụng cho cả các ngày đã sửa tay (xoá giá sửa tay của kênh này)
          </label>
        </div>
      </div>

      {plansReadOnly && (
        <div className="mt-4 rounded-xl bg-warning-soft px-4 py-3 text-sm text-ink">
          <b>Chỉ xem giá kênh:</b> vai của bạn ({perms.roleName || "hiện tại"}) không sửa được %/cách tính giá kênh ở tòa này — các ô và nút sửa đã khóa.
          Sửa giá kênh cần Quản lý tòa/Admin (rates.plans).
        </div>
      )}
      {err && (
        <div className="mt-4 rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm font-medium text-danger">{err}</div>
      )}
      {dirty && !err && (
        <div className="mt-4 rounded-xl border border-line bg-primary-soft px-4 py-2.5 text-sm text-ink">
          Có thay đổi chưa lưu — bấm <b>Xác nhận</b> để lưu vào cơ sở dữ liệu.
        </div>
      )}

      {coverage.some((c) => !c.ok) && (
        <div className="mt-4 rounded-xl border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-ink">
          <b>Nhắc phủ giá gốc {PRICE_HORIZON_DAYS} ngày tới:</b>
          <ul className="mt-1 list-disc pl-5">
            {coverage.filter((c) => !c.ok).map((c) => (
              <li key={c.type.id}>{c.type.name}: đã phủ {c.coveredDays}/{PRICE_HORIZON_DAYS} ngày{c.coveredUntil ? ` (tới ${fmtDate(c.coveredUntil)})` : " (chưa có giá từ hôm nay)"} — còn thiếu {c.missingDays} ngày, bổ sung ở trang Giá gốc tới {fmtDate(c.horizonEnd)}.</li>
            ))}
          </ul>
        </div>
      )}
      {/* Chon kenh: Website dung dau */}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {PRICE_CHANNELS.map((c) => {
          const active = c.code === channel;
          return (
            <button
              key={c.code}
              type="button"
              onClick={() => changeChannel(c.code)}
              className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${active ? "bg-primary text-white shadow-card" : "border border-line bg-surface text-ink hover:border-primary hover:text-primary"}`}
            >
              {c.code === "website" ? "Website ★" : c.name}
            </button>
          );
        })}
        <span className="ml-2 flex items-center gap-2 text-sm text-ink">
          <span className="font-semibold">Ngày đang xem</span>
          <DatePicker value={viewDate} onChange={(v) => setViewDate(v || todayStr())} />
        </span>
        {changedCount > 0 && (
          <span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">{changedCount} loại phòng đã đổi (chưa xác nhận)</span>
        )}
      </div>

      {types.length === 0 ? (
        <div className="mt-4 rounded-xl border border-line bg-surface p-5 text-sm text-[var(--cb-muted)]">
          Chưa có loại phòng nào. Tạo loại phòng ở mục Thiết lập khách sạn → Loại phòng trước.
        </div>
      ) : activeType ? (
        <>
          {/* Tab theo loai phong: cach nhau 10px, nhieu loai phong thi keo ngang duoc. */}
          <div className="mt-4 flex gap-2.5 overflow-x-auto rounded-lg bg-[var(--nui-bg)] p-1" role="tablist" aria-label="Loại phòng">
            {types.map((t) => {
              const sel = t.id === activeType.id;
              const td = drafts[t.id] ?? { mode: "inherit" as Mode, pct: 0 };
              const ts = saved[t.id] ?? { mode: "inherit" as Mode, pct: 0 };
              const tChanged = JSON.stringify(td) !== JSON.stringify(ts);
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
                  {tChanged && <span className={`ml-1.5 inline-block h-2 w-2 rounded-full ${sel ? "bg-white" : "bg-primary"}`} title="Đã đổi, chưa xác nhận" /> }
                </button>
              );
            })}
          </div>
          <div key={`${activeType.id}-${channel}`} className="page-enter mt-4 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
            <div className="flex flex-wrap items-baseline gap-2 border-b border-[var(--nui-bg)] bg-primary-soft px-4 py-3">
              <span className="text-[15px] font-bold text-ink">{activeType.name}</span>
              {activeType.code ? <span className="text-xs font-medium text-[var(--cb-muted)]">{activeType.code}</span> : null}
              {activeChanged && <span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">đã đổi</span>}
              <span className="ml-auto text-sm text-[var(--cb-muted)]">
                Giá gốc ngày {fmtShort(viewDate)}: <b className="text-ink tabular-nums">{fmt(activeBase, currency)}</b>
                <span className="mx-2 text-[var(--cb-muted)]">→</span>
                Giá {chName}:
                <b key={`${activeType.id}-${activeDraft.mode}-${activeDraft.pct}-${activeBase}`} className="page-enter ml-1 inline-block text-ink tabular-nums">{fmt(activePrice, currency)}</b>
              </span>
            </div>
            <div className="px-4 py-4">
              {/* Chon cach tinh */}
              <div className="flex flex-wrap gap-2" role="group" aria-label="Cách tính giá">
                <button disabled={!canPlans}
                  type="button"
                  onClick={() => setDraft(activeType.id, { mode: "inherit" })}
                  className={`flex-1 min-w-44 rounded-xl border px-4 py-3 text-left transition-colors ${activeDraft.mode === "inherit" ? "border-primary bg-primary-soft shadow-card" : "border-line bg-surface hover:border-primary"}`}
                >
                  <span className="block text-sm font-bold text-ink">Kế thừa giá gốc</span>
                  <span className="mt-0.5 block text-xs text-[var(--cb-muted)]">Giá {chName} = giá gốc, không cộng thêm gì.</span>
                </button>
                <button disabled={!canPlans}
                  type="button"
                  onClick={() => setDraft(activeType.id, { mode: "pct" })}
                  className={`flex-1 min-w-44 rounded-xl border px-4 py-3 text-left transition-colors ${activeDraft.mode === "pct" ? "border-primary bg-primary-soft shadow-card" : "border-line bg-surface hover:border-primary"}`}
                >
                  <span className="block text-sm font-bold text-ink">Theo % từ giá gốc</span>
                  <span className="mt-0.5 block text-xs text-[var(--cb-muted)]">Giá {chName} = giá gốc + %. % âm là giảm giá.</span>
                </button>
              </div>

              {/* Nhap % — chi hien khi chon "Theo %" */}
              {activeDraft.mode === "pct" && (
                <div key={`pct-${activeType.id}`} className="page-enter mt-4 rounded-xl border border-line bg-surface px-4 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <button disabled={!canPlans}
                        type="button"
                        onClick={() => setActivePct(Math.max(-99, activeDraft.pct - 1))}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface text-activeBase font-bold text-ink transition-colors hover:border-primary hover:text-primary"
                        title="Giảm 1%"
                      >
                        −
                      </button>
                      <input disabled={!canPlans}
                        type="text"
                        inputMode="decimal"
                        value={pctInputText}
                        onChange={(e) => { const text = e.target.value; setPctText({ key: pctKey, text }); if (/^-?\d+(\.\d+)?$/.test(text.trim())) setDraft(activeType.id, { pct: Number(text) }); }}
                        className="cb-input-pill w-20 px-2 py-1.5 text-center text-activeBase font-bold tabular-nums [-moz-appearance:textfield] [appearance:textfield] [&::-webkit-outer-spin-button]:m-0 [&::-webkit-outer-spin-button]:[-webkit-appearance:none] [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:[-webkit-appearance:none]"
                        aria-label="% cộng thêm"
                      />
                      <button disabled={!canPlans}
                        type="button"
                        onClick={() => setActivePct(activeDraft.pct + 1)}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface text-activeBase font-bold text-ink transition-colors hover:border-primary hover:text-primary"
                        title="Tăng 1%"
                      >
                        +
                      </button>
                      <span className="text-sm font-bold text-ink">%</span>
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      {QUICK_PCTS.map((q) => (
                        <button disabled={!canPlans}
                          key={q}
                          type="button"
                          onClick={() => setActivePct(q)}
                          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${activeDraft.pct === q ? "bg-primary text-white" : "border border-line bg-surface text-ink hover:border-primary hover:text-primary"}`}
                        >
                          {q > 0 ? `+${q}%` : `${q}%`}
                        </button>
                      ))}
                    </span>
                    <span className="ml-auto text-sm text-[var(--cb-muted)]">
                      {fmt(activeBase, currency)} {activeDraft.pct > 0 ? "+" : ""}{activeDraft.pct}% = <b className="text-activeBase text-ink tabular-nums">{fmt(activePrice, currency)}</b>
                    </span>
                  </div>
                  {pctInputError && <p className="mt-2 text-xs font-semibold text-danger">{pctInputError}</p>}
                  <p className="mt-2 text-xs text-[var(--cb-muted)]">% ≤ −100% sẽ làm giá bằng 0 hoặc âm nên không cho lưu. Giá sửa tay (nhập riêng từng ngày ở Lịch giá) luôn thắng % này.</p>
                </div>
              )}
              {activeDraft.mode === "inherit" && (
                <p key={`inh-${activeType.id}`} className="page-enter mt-3 rounded-xl border border-line bg-primary-soft px-4 py-2.5 text-sm text-ink">
                  Đang kế thừa giá gốc — giá {chName} ngày {fmtShort(viewDate)} là <b className="tabular-nums">{fmt(activeBase, currency)}</b>. Muốn cộng thêm thì chuyển sang “Theo %”.
                </p>
              )}

              {/* Bang gia theo tung giai doan gia goc */}
              <table className="mt-4 w-full text-sm text-ink">
                <thead>
                  <tr className="text-left text-xs text-[var(--cb-muted)]">
                    <th className="py-2 font-semibold">Giai đoạn giá gốc</th>
                    <th className="py-2 text-right font-semibold">Giá gốc</th>
                    <th className="py-2 text-right font-semibold">Giá {chName}</th>
                  </tr>
                </thead>
                <tbody>
                  {activeList.length === 0 && (
                    <tr className="border-t border-[var(--nui-bg)]">
                      <td colSpan={3} className="py-3 text-[var(--cb-muted)]">Chưa có giai đoạn giá gốc — thêm giai đoạn ở trang Giá gốc (Base Rate) trước.</td>
                    </tr>
                  )}
                  {activeList.map((pd) => (
                    <tr key={pd.id} className="border-t border-[var(--nui-bg)]">
                      <td className="py-2.5 tabular-nums">{fmtShort(pd.from)} – {fmtShort(pd.to)}</td>
                      <td className="py-2.5 text-right tabular-nums">{fmt(pd.price, currency)}</td>
                      <td className="py-2.5 text-right font-semibold tabular-nums">{fmt(channelPrice(pd.price, activeDraft.mode, activeDraft.pct, currency), currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}

      {confirmReq && <ConfirmDialog message={confirmReq.message} confirmLabel="Vẫn lưu" onConfirm={confirmReq.onConfirm} onCancel={() => setConfirmReq(null)} />}
      <p className="mt-4 text-xs text-[var(--cb-muted)]">
        Thay đổi chỉ lưu khi bấm <b>Xác nhận</b>. Đổi cách tính ở đây đổi cho đúng loại phòng đó ở đúng kênh đang chọn — các loại phòng và kênh khác không bị ảnh hưởng. Ngày ngoài giai đoạn giá gốc thì giá gốc là 0 nên giá kênh cũng là 0. Giá sửa tay từng ngày (ở Lịch giá) luôn thắng cách tính này.
      </p>
    </div>
  );
}
