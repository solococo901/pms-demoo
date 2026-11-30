"use client";
// BULK12 — app/[hotelId]/rates/bulk/page.tsx (Trang rieng Cap nhat gia hang loat, toi gian kieu ezCloud + chon nhanh khoang ngay)
// BULK12 (2026-11-25): them tab "Han che" (ngay o toi thieu + dong ban) ben canh tab "Gia"; mo thang tab Han che bang ?tab=restrictions&mode=stop_sell|min_stay.
// BULK15 — gop BULKGRID1 (chi hien cot thu co that) + BULK14 (ghi nhat ky tab Han che); dong/mo ban ghi dung action stop_sell_set/removed.
// BULK16 — luu han che (min-stay) RIENG khoi gia: ghi price = NULL (giu gia da luu neu co), khong con khoa gia suy ra; o chua co gia van luu duoc.
// Khong the card: loai phong + ten loai sat trai, cac o theo thu trong khoang chum phai; Master hien cong thuc suy ra; nut nhanh 30/90/180 ngay, 1 nam, 500 ngay; o nhap hien dau cham ngan cach hang nghin khi go.
// Gia goc = gia Website; kenh khac suy ra theo % hoa hong, nhap tay la override (xoa de ve lai gia suy ra).

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useToast } from "@/components/Toast";
import {
  CHANNELS,
  CHANNEL_FORMULA,
  RATE_PLANS,
  ROOM_TYPES,
  applyFormula,
  getFormula,
  inventoryBlockOn,
  resolvePlanPrice,
  type BaseRatePeriod,
  type InventoryBlock,
  type RatePlan,
  type RoomType,
} from "@/lib/mock-data";
import { supabase } from "@/lib/supabase";
import { writeAuditLog } from "@/lib/audit-log";
import { currentHotelId } from "@/lib/current-hotel";
import { queueChannexDates, rangeDates } from "@/lib/channex-outbox";
import { DateRangePicker } from "@/components/DatePicker";
import { IconZap } from "@/components/icons";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

// ---------- date helpers (giong Lich gia) ----------
const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const WEEKDAY_FULL = ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
const dayParts = (d: string) => {
  const date = new Date(d + "T00:00:00");
  return { wd: WEEKDAYS[date.getDay()], dow: date.getDay() };
};
const fmt = (n: number) => n.toLocaleString("vi-VN");
// Hien gia dang nhap co dau cham ngan cach hang nghin (1.500.000) de doc duoc ngay so tien dang go.
const fmtInput = (v: string) => (v === "" ? "" : Number(v).toLocaleString("vi-VN"));
const isoLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// Dich ngay d them n ngay (n am duoc) — dung khi tach block dong ban.
const shiftDay = (d: string, n: number) => {
  const dt = new Date(d + "T00:00:00");
  dt.setDate(dt.getDate() + n);
  return isoLocal(dt);
};
// Mac dinh: thang sau (thuong la thang can nhap gia).
function nextMonthRange(): { from: string; to: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const last = new Date(now.getFullYear(), now.getMonth() + 2, 0);
  return { from: isoLocal(first), to: isoLocal(last) };
}

type Restriction = { stopSell?: boolean; minStay?: number; maxStay?: number; cta?: boolean; ctd?: boolean };
type RestrMode = "min_stay" | "max_stay" | "cta" | "ctd" | "stop_sell";
type CellKey = string; // `${planId}|${date}`
const keyOf = (planId: string, date: string): CellKey => `${planId}|${date}`;
type UndoCell = { planId: string; date: string; price?: number; hadPrice: boolean };

const inputCls = "rounded-lg border border-line px-2 py-2 text-ink outline-none focus:border-primary";
const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // T2..CN

export default function BulkRatesPage() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();

  const [plans, setPlans] = useState<RatePlan[]>(RATE_PLANS.map((p) => ({ ...p, prices: { ...p.prices } })));
  const [roomTypesDb, setRoomTypesDb] = useState<RoomType[]>(ROOM_TYPES);
  const [restrictions, setRestrictions] = useState<Record<CellKey, Restriction>>({});
  const [overrides, setOverrides] = useState<Record<CellKey, number>>({}); // gia sua tay cua goi suy ra
  const [storedPrices, setStoredPrices] = useState<Record<CellKey, number | null>>({}); // gia goc luu trong rate_prices (null = dong chi co han che, khong khoa gia)
  const [basePeriods, setBasePeriods] = useState<BaseRatePeriod[]>([]); // giai doan gia goc (Base Rate)
  const [dbError, setDbError] = useState("");

  const [channel, setChannel] = useState<string>("website");
  const [typeIds, setTypeIds] = useState<string[]>([]); // rong = tat ca loai phong
  const [range, setRange] = useState<{ from: string; to: string }>(() => nextMonthRange());
  const [values, setValues] = useState<Record<string, string>>({}); // `${typeId}|${dow}` -> gia nhap
  const [bigTab, setBigTab] = useState<"price" | "restrictions">("price");
  const [restrMode, setRestrMode] = useState<RestrMode>("min_stay");
  const [invBlocks, setInvBlocks] = useState<InventoryBlock[]>([]); // cac block dong ban
  const [restrValues, setRestrValues] = useState<Record<string, string>>({}); // `${typeId}|${dow}` -> so dem toi thieu nhap
  const [maxValues, setMaxValues] = useState<Record<string, string>>({}); // `${typeId}|${dow}` -> so dem toi da nhap
  const [ctaValues, setCtaValues] = useState<Record<string, "on" | "off">>({}); // `${typeId}|${dow}` -> "on" = dong ngay den, "off" = mo ngay den (khong co = giu nguyen)
  const [ctdValues, setCtdValues] = useState<Record<string, "on" | "off">>({}); // `${typeId}|${dow}` -> "on" = dong ngay di, "off" = mo ngay di (khong co = giu nguyen)
  const [stopValues, setStopValues] = useState<Record<string, "block" | "unblock">>({}); // `${typeId}|${dow}` -> "block" = dong ban, "unblock" = mo lai (khong co = giu nguyen)
  const [showTypeFilter, setShowTypeFilter] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const { showToast } = useToast();
  const ensuringRef = useRef<Set<string>>(new Set());

  const selectedTypes = typeIds.length === 0 ? roomTypesDb : roomTypesDb.filter((t) => typeIds.includes(t.id));
  const chName = CHANNELS.find((c) => c.code === channel)?.name ?? channel;
  const masterNote =
    channel === "website"
      ? "Giá nhập là giá sửa tay của riêng Website — không đổi giá gốc (muốn đổi giá gốc thì sang trang Giá gốc)."
      : channel === "frontdesk"
        ? "Giá nhập là giá sửa tay của riêng Lễ tân — không đổi giá gốc (muốn đổi giá gốc thì sang trang Giá gốc)."
        : "Giá tự tính từ giá gốc + % riêng của kênh — ô nào nhập giá thì ô đó thành giá sửa tay (chỉ kênh này).";

  // ---------- Supabase: load plans + daily prices on mount ----------
  useEffect(() => {
    (async () => {
      const [typesRes, plansRes, baseRes, invRes] = await Promise.all([
        supabase.from("room_types").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID),
      ]);
      const loadErr = plansRes.error ?? baseRes.error ?? invRes.error;
      if (loadErr) {
        setDbError(loadErr.message ?? "Không đọc được dữ liệu");
        return;
      }
      if ((typesRes.data ?? []).length > 0) {
        setRoomTypesDb(
          (typesRes.data ?? []).map((t) => ({
            id: t.id, code: t.code ?? undefined, name: t.name,
            maxOccupancy: t.max_occupancy, maxAdults: t.max_adults,
            maxChildren: t.max_children, maxInfants: t.max_infants,
            bedConfig: t.bed_config ?? "", sizeM2: t.size_sqm ?? undefined,
            priceFloor: t.min_price ?? undefined, priceCeiling: t.max_price ?? undefined,
            active: t.active,
          }))
        );
      }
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
      // BULKPERF25: chi tai gia cua goi thuoc khach san nay — loc ngay
      // tu cau truy van bang rate_plan_id (mau trang Chi tiet don),
      // thay vi tai het gia cua moi khach san roi loc trong bo nho.
      // Supabase tra toi da 1000 dong/lan — lay theo trang.
      let allPriceRows: { rate_plan_id: string; date: string; price: number | null; min_stay: number | null; max_stay: number | null; stop_sell: boolean; cta: boolean; ctd: boolean }[] = [];
      if (planIds.size > 0) {
        for (let from = 0; ; from += 1000) {
          const { data: page, error: priceErr } = await supabase
            .from("rate_prices")
            .select("rate_plan_id, date, price, min_stay, max_stay, stop_sell, cta, ctd")
            .in("rate_plan_id", [...planIds])
            .range(from, from + 999);
          if (priceErr) {
            setDbError(priceErr.message ?? "Không đọc được giá");
            return;
          }
          allPriceRows = [...allPriceRows, ...(page ?? [])];
          if (!page || page.length < 1000) break;
        }
      }
      // Gia goc theo giai doan (Base Rate): nap vao plan.prices cua goi Website
      // truoc, roi cac dong rate_prices (gia sua tay / override) ghi de len tren.
      const baseList: BaseRatePeriod[] = (baseRes.data ?? []).map((r) => ({
        id: r.id, roomTypeId: r.room_type_id, from: r.from_date, to: r.to_date, price: Number(r.price),
      }));
      setBasePeriods(baseList);
      for (const bp of baseList) {
        const plan = dbPlans.find((x) => !x.derivedFromId && x.roomTypeId === bp.roomTypeId);
        if (!plan) continue;
        for (const d of rangeDates(bp.from, bp.to)) plan.prices[d] = bp.price;
      }
      const rows = allPriceRows.filter((r) => planIds.has(r.rate_plan_id));
      const dbOverrides: Record<CellKey, number> = {};
      const dbStored: Record<CellKey, number | null> = {};
      for (const row of rows) {
        const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
        if (!plan) continue;
        dbStored[keyOf(row.rate_plan_id, row.date)] = row.price == null ? null : Number(row.price);
        // Gia NULL = dong chi co han che, khong khoa gia — khong dua vao plan.prices / overrides.
        if (row.price == null) continue;
        // Gia cua goi suy ra khong nam trong plan.prices — dong gia cua no CHINH LA gia sua tay (override).
        if (plan.derivedFromId) dbOverrides[keyOf(row.rate_plan_id, row.date)] = Number(row.price);
        else plan.prices[row.date] = Number(row.price);
      }
      const dbRestrictions: Record<CellKey, Restriction> = {};
      for (const row of rows) {
        const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
        if (!plan) continue;
        const restr: Restriction = {};
        if (row.min_stay != null) restr.minStay = row.min_stay;
        if (row.max_stay != null) restr.maxStay = row.max_stay;
        if (row.stop_sell) restr.stopSell = true;
        if (row.cta) restr.cta = true;
        if (row.ctd) restr.ctd = true;
        if (Object.keys(restr).length > 0) dbRestrictions[keyOf(row.rate_plan_id, row.date)] = restr;
      }
      setPlans(dbPlans);
      setOverrides(dbOverrides);
      setStoredPrices(dbStored);
      setRestrictions(dbRestrictions);
      setInvBlocks((invRes.data ?? []).map((r) => ({
        id: r.id,
        scope: r.scope as "channel" | "room_type",
        channelCode: r.channel_code ?? undefined,
        roomTypeId: r.room_type_id,
        from: r.from_date,
        to: r.to_date,
        reason: r.reason ?? undefined,
      })));
    })();
  }, []);

  // Prefill tu nut Sua nhanh o Lich gia: ?type=<id>&from=<yyyy-mm-dd>&to=<yyyy-mm-dd>&channel=<code>
  // Nut "Dong ban" o Lich gia dan sang ?tab=restrictions&mode=stop_sell de mo thang tab Han che.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get("type");
    const from = q.get("from");
    const to = q.get("to");
    const ch = q.get("channel");
    const tab = q.get("tab");
    const mode = q.get("mode");
    if (t) setTypeIds([t]);
    if (from && to && to >= from) setRange({ from, to });
    if (ch && CHANNELS.some((c) => c.code === ch)) setChannel(ch);
    if (tab === "restrictions") {
      setBigTab("restrictions");
      if (mode === "stop_sell" || mode === "min_stay" || mode === "max_stay" || mode === "cta" || mode === "ctd") setRestrMode(mode as RestrMode);
    }
  }, []);

  // Gia hien thi cua 1 o: goi goc lay gia sua tay (neu co), khong co thi gia goc
  // theo giai doan + % cua chinh goi do (neu co); goi suy ra tinh tu gia goc
  // (+ cong thuc), gia sua tay thang. (Goi goc khong doc thang plan.prices vi
  // plan.prices da nap san gia goc theo giai doan — doc thang se bo qua %.)
  function priceForCell(plan: RatePlan, date: string): number | undefined {
    if (!plan.derivedFromId) {
      const stored = storedPrices[keyOf(plan.id, date)];
      if (stored !== undefined && stored !== null) return stored;
      const bp = basePeriods.find((x) => x.roomTypeId === plan.roomTypeId && x.from <= date && date <= x.to);
      if (!bp) return undefined;
      const f = getFormula(plan.formulaId);
      return f ? applyFormula(bp.price, f) : bp.price;
    }
    return resolvePlanPrice(plan, date, plans, overrides, basePeriods);
  }

  // ---------- Supabase: save one cell (price + restrictions giu nguyen) ----------
  async function persistCell(planId: string, date: string, price: number | null, restr?: Restriction) {
    const r = restr ?? restrictions[keyOf(planId, date)] ?? {};
    const { error } = await supabase.from("rate_prices").upsert({
      rate_plan_id: planId,
      date,
      price,
      min_stay: r.minStay ?? null,
      max_stay: r.maxStay ?? null,
      stop_sell: !!r.stopSell,
      cta: !!r.cta,
      ctd: !!r.ctd,
    });
    if (error) setDbError("Lưu giá không thành công: " + error.message);
    else {
      setStoredPrices((prev) => ({ ...prev, [keyOf(planId, date)]: price }));
      queueChannexDates([date]);
    }
  }

  // Tra ve promise cua lenh ghi DB de saveAll cho ghi xong that moi bao "Da luu".
  function applyPrice(plan: RatePlan, date: string, price: number): Promise<void> {
    if (plan.derivedFromId) setOverrides((prev) => ({ ...prev, [keyOf(plan.id, date)]: price }));
    else setPlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, prices: { ...p.prices, [date]: price } } : p)));
    return persistCell(plan.id, date, price);
  }

  function setPrice(planId: string, date: string, price: number) {
    const plan = plans.find((p) => p.id === planId);
    if (!plan) return;
    applyPrice(plan, date, price);
  }

  function clearPrice(planId: string, date: string) {
    const plan = plans.find((p) => p.id === planId);
    if (!plan) return;
    // Goi suy ra: xoa gia sua tay de o ve lai gia suy ra; goi goc: xoa gia luon.
    if (plan.derivedFromId) {
      setOverrides((prev) => {
        const next = { ...prev };
        delete next[keyOf(planId, date)];
        return next;
      });
    } else {
      setPlans((prev) => prev.map((p) => {
        if (p.id !== planId) return p;
        const next = { ...p.prices };
        delete next[date];
        return { ...p, prices: next };
      }));
    }
    supabase
      .from("rate_prices")
      .delete()
      .eq("rate_plan_id", planId)
      .eq("date", date)
      .then(({ error }) => {
        if (error) setDbError("Xoá giá không thành công: " + error.message);
        else {
          setStoredPrices((prev) => {
            const next = { ...prev };
            delete next[keyOf(planId, date)];
            return next;
          });
          queueChannexDates([date]);
        }
      });
  }

  // ---------- goi chuan cua kenh ----------
  // Gia kenh = goi chuan duy nhat: goi goc (khong ke thua, uu tien chi phong), neu khong co thi goi suy ra theo cong thuc cua kenh.
  function standardPlanFor(channelCode: string, roomTypeId: string): RatePlan | undefined {
    const cands = plans.filter((p) => p.channelCode === channelCode && p.roomTypeId === roomTypeId);
    return (
      cands.find((p) => !p.derivedFromId && (p.mealPlan ?? "room_only") === "room_only") ??
      cands.find((p) => p.derivedFromId && p.formulaId === CHANNEL_FORMULA[channelCode]) ??
      cands.find((p) => p.derivedFromId) ??
      cands[0]
    );
  }

  // He so nhan hien o hang Master cua 1 loai phong: % THAT cua goi gia
  // da luu (ke thua gia goc = ×1,00). Truoc day dung % mac dinh
  // (CHANNEL_FORMULA) nen goi da doi % van hien sai he so.
  const masterFactorText = (typeId: string): string => {
    const plan = standardPlanFor(channel, typeId);
    const pct = plan ? getFormula(plan.formulaId ?? undefined)?.value ?? 0 : 0;
    return `× ${(1 + pct / 100).toFixed(2).replace(".", ",")} + 0`;
  };

  // Chua co goi chuan thi tao goi chuan (ten kenh, huy linh hoat, chi phong) roi moi ghi gia.
  // BULKPLAN23: goi tao o day la goi GOC (khong suy ra tu Website,
  // khong % mac dinh) — giong cach trang Gia kenh ban tao goi: gia
  // mac dinh = ke thua gia goc, % cua kenh dat o trang do. Truoc day
  // ham nay tu gan % mac dinh (CHANNEL_FORMULA, vd Agoda +16%) cho
  // goi moi — nguoi dung chua tung chon muc do, gia tinh ra lech
  // voi trang Gia kenh ban (o do goi chua co mac dinh la ke thua).
  async function ensureStandardPlan(channelCode: string, roomTypeId: string): Promise<RatePlan | undefined> {
    const existing = standardPlanFor(channelCode, roomTypeId);
    if (existing) return existing;
    const key = `${channelCode}|${roomTypeId}`;
    if (ensuringRef.current.has(key)) return undefined;
    ensuringRef.current.add(key);
    try {
      const chName = CHANNELS.find((c) => c.code === channelCode)?.name ?? channelCode;
      const id = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const { error } = await supabase.from("rate_plans").insert({
        id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        room_type_id: roomTypeId, channel_code: channelCode,
        name: chName, cancellation_policy: "flexible", meal_plan: "room_only", policy_id: null,
        derived_from_id: null, formula_id: null,
      });
      if (error) {
        setDbError("Tạo gói chuẩn không thành công: " + error.message);
        return undefined;
      }
      const np: RatePlan = {
        id, channelCode, roomTypeId, name: chName,
        cancellationPolicy: "flexible", mealPlan: "room_only", prices: {},
        derivedFromId: undefined, formulaId: undefined,
      };
      setPlans((prev) => [...prev, np]);
      return np;
    } finally {
      ensuringRef.current.delete(key);
    }
  }

  // ---------- tinh so o se luu ----------
  const targets = useMemo(() => {
    const list: { typeId: string; date: string; value: number }[] = [];
    if (!range.from || !range.to || range.to < range.from) return list;
    for (const type of selectedTypes) {
      for (let dow = 0; dow <= 6; dow++) {
        const raw = (values[`${type.id}|${dow}`] ?? "").trim();
        if (!raw || !/^\d+$/.test(raw)) continue;
        const value = Number(raw);
        for (const date of rangeDates(range.from, range.to)) {
          if (dayParts(date).dow === dow) list.push({ typeId: type.id, date, value });
        }
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTypes, range, values]);

  // ---------- luu hang loat (co tien trinh + Hoan tac) ----------
  async function saveAll() {
    if (targets.length === 0 || saving) return;
    setSaving(true);
    setProgress(0);
    const snap = new Map<string, UndoCell>();
    const planCache = new Map<string, RatePlan | undefined>();
    const pending: Promise<void>[] = [];
    let done = 0;
    // Ghi theo nhom 10 o: vua khong dong qua nhieu lenh cung luc, vua cho ghi xong that moi bao "Da luu".
    const flush = async () => {
      if (pending.length === 0) return;
      await Promise.all(pending.splice(0));
      setProgress(Math.round((done / targets.length) * 100));
    };
    for (const t of targets) {
      if (!planCache.has(t.typeId)) planCache.set(t.typeId, await ensureStandardPlan(channel, t.typeId));
      const plan = planCache.get(t.typeId);
      if (!plan) continue;
      const k = keyOf(plan.id, t.date);
      if (!snap.has(k)) {
        const had = plan.derivedFromId ? overrides[k] !== undefined : plan.prices[t.date] !== undefined;
        snap.set(k, { planId: plan.id, date: t.date, price: priceForCell(plan, t.date), hadPrice: had });
      }
      pending.push(applyPrice(plan, t.date, t.value));
      done++;
      if (pending.length >= 10) await flush();
    }
    await flush();
    setProgress(100);
    queueChannexDates([...new Set(targets.map((t) => t.date))], HOTEL_ID);
    const typeNames = selectedTypes.map((t) => t.name).join(", ");
    if (done > 0) {
      writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "price_updated", entityType: "rate_price", entityId: channel,
        summary: `Đổi giá hàng loạt ${typeNames} · ${chName} · ${range.from} ~ ${range.to} (${done} ô)`,
        details: { channel, roomTypeIds: selectedTypes.map((t) => t.id), from: range.from, to: range.to, days: new Set(targets.map((t) => t.date)).size, cells: done },
      });
    }
    showToast(`Đã lưu ${done} ô giá ${chName} · ${typeNames} — sẽ đồng bộ lên Channex trong ít phút.`, "success", () => {
      snap.forEach((cell) => {
        if (cell.hadPrice && cell.price !== undefined) setPrice(cell.planId, cell.date, cell.price);
        else clearPrice(cell.planId, cell.date);
      });
      showToast("Đã hoàn tác.");
    });
    setValues({});
    setSaving(false);
    setProgress(0);
  }

  function toggleType(id: string) {
    setTypeIds((prev) => {
      const all = roomTypesDb.map((t) => t.id);
      const cur = prev.length === 0 ? all : prev;
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      return next.length === all.length ? [] : next;
    });
  }

  function copyMonday(typeId: string) {
    const mon = (values[`${typeId}|1`] ?? "").trim();
    if (!mon) return;
    setValues((prev) => {
      const next = { ...prev };
      for (const dow of [2, 3, 4, 5, 6, 0]) next[`${typeId}|${dow}`] = mon;
      return next;
    });
  }

  // Chon nhanh khoang ngay: bat dau tu ngay bat dau dang chon, keo dai N ngay (khong can bam lich).
  function setQuickRange(days: number) {
    const from = range.from || isoLocal(new Date());
    const d = new Date(from + "T00:00:00");
    d.setDate(d.getDate() + days - 1);
    setRange({ from, to: isoLocal(d) });
  }

  // Gia hien tai cua 1 thu trong khoang (lay ngay dau tien co thu do) — hien nho duoi o nhap.
  function currentWeekdayPrice(typeId: string, dow: number): number | undefined {
    const plan = standardPlanFor(channel, typeId);
    if (!plan) return undefined;
    if (!range.from || !range.to || range.to < range.from) return undefined;
    for (const date of rangeDates(range.from, range.to)) {
      if (dayParts(date).dow === dow) return priceForCell(plan, date);
    }
    return undefined;
  }

  // ---------- tab Han che ----------
  // Kenh OTA thi dong ban theo kenh (scope="channel"); Website/Front Desk dong theo loai phong.
  const isOta = CHANNELS.find((c) => c.code === channel)?.type === "ota";

  // Ngay o toi thieu hien tai cua 1 thu (lay ngay dau tien co thu do) — hien nho duoi o nhap.
  function currentWeekdayMinStay(typeId: string, dow: number): number | undefined {
    const plan = standardPlanFor(channel, typeId);
    if (!plan) return undefined;
    if (!range.from || !range.to || range.to < range.from) return undefined;
    for (const date of rangeDates(range.from, range.to)) {
      if (dayParts(date).dow === dow) return restrictions[keyOf(plan.id, date)]?.minStay;
    }
    return undefined;
  }

  // So dem toi da hien tai cua 1 thu (lay ngay dau tien co thu do) — hien nho duoi o nhap.
  function currentWeekdayMaxStay(typeId: string, dow: number): number | undefined {
    const plan = standardPlanFor(channel, typeId);
    if (!plan) return undefined;
    if (!range.from || !range.to || range.to < range.from) return undefined;
    for (const date of rangeDates(range.from, range.to)) {
      if (dayParts(date).dow === dow) return restrictions[keyOf(plan.id, date)]?.maxStay;
    }
    return undefined;
  }

  // Ngay nay co dang dong ngay den / ngay di khong (chi luu o rate_prices).
  function isDateCta(typeId: string, date: string): boolean {
    const plan = standardPlanFor(channel, typeId);
    return !!plan && !!restrictions[keyOf(plan.id, date)]?.cta;
  }
  function isDateCtd(typeId: string, date: string): boolean {
    const plan = standardPlanFor(channel, typeId);
    return !!plan && !!restrictions[keyOf(plan.id, date)]?.ctd;
  }
  function currentWeekdayCta(typeId: string, dow: number): boolean {
    if (!range.from || !range.to || range.to < range.from) return false;
    for (const date of rangeDates(range.from, range.to)) {
      if (dayParts(date).dow === dow) return isDateCta(typeId, date);
    }
    return false;
  }
  function currentWeekdayCtd(typeId: string, dow: number): boolean {
    if (!range.from || !range.to || range.to < range.from) return false;
    for (const date of rangeDates(range.from, range.to)) {
      if (dayParts(date).dow === dow) return isDateCtd(typeId, date);
    }
    return false;
  }

  // Ngay nay co dang dong ban khong — tinh ca 2 noi luu: inventory_blocks
  // (dong tu trang nay) va rate_prices.stop_sell (dong tu Lich gia).
  function isDateBlocked(typeId: string, date: string): boolean {
    if (inventoryBlockOn(invBlocks, channel, typeId, date)) return true;
    const plan = standardPlanFor(channel, typeId);
    return !!plan && !!restrictions[keyOf(plan.id, date)]?.stopSell;
  }

  // Ngay dau tien co thu do trong khoang co dang dong ban khong.
  function currentWeekdayBlocked(typeId: string, dow: number): boolean {
    if (!range.from || !range.to || range.to < range.from) return false;
    for (const date of rangeDates(range.from, range.to)) {
      if (dayParts(date).dow === dow) return isDateBlocked(typeId, date);
    }
    return false;
  }

  // Doi tab / doi che do thi xoa gia tri da nhap o tab/che do cu de khong luu nham.
  function switchBigTab(tab: "price" | "restrictions") {
    if (tab === bigTab) return;
    if (tab === "restrictions") setValues({});
    else { setRestrValues({}); setMaxValues({}); setCtaValues({}); setCtdValues({}); setStopValues({}); }
    setBigTab(tab);
  }
  function switchRestrMode(mode: RestrMode) {
    if (mode === restrMode) return;
    if (mode !== "min_stay") setRestrValues({});
    if (mode !== "max_stay") setMaxValues({});
    if (mode !== "cta") setCtaValues({});
    if (mode !== "ctd") setCtdValues({});
    if (mode !== "stop_sell") setStopValues({});
    setRestrMode(mode);
  }

  // Chep so dem toi thieu Thu 2 sang cac ngay con lai (giong copyMonday cua tab Gia).
  function copyRestrMonday(typeId: string) {
    const mon = (restrValues[`${typeId}|1`] ?? "").trim();
    if (!mon) return;
    setRestrValues((prev) => {
      const next = { ...prev };
      for (const dow of [2, 3, 4, 5, 6, 0]) next[`${typeId}|${dow}`] = mon;
      return next;
    });
  }

  // Chep so dem toi da Thu 2 sang cac ngay con lai (giong copyRestrMonday).
  function copyMaxMonday(typeId: string) {
    const mon = (maxValues[`${typeId}|1`] ?? "").trim();
    if (!mon) return;
    setMaxValues((prev) => {
      const next = { ...prev };
      for (const dow of [2, 3, 4, 5, 6, 0]) next[`${typeId}|${dow}`] = mon;
      return next;
    });
  }

  // Chon nhanh cho CTA/CTD (giong setStopQuick): bat cho cac ngay
  // chon, tat cac ngay con lai (thay toan bo lua chon cu).
  function setBoolQuick(mode: "cta" | "ctd", kind: "all" | "weekday" | "weekend") {
    const dows = kind === "all" ? [0, 1, 2, 3, 4, 5, 6] : kind === "weekday" ? [1, 2, 3, 4, 5] : [0, 6];
    const apply = (prev: Record<string, "on" | "off">) => {
      const next = { ...prev };
      for (const type of selectedTypes) {
        for (let dow = 0; dow <= 6; dow++) next[`${type.id}|${dow}`] = dows.includes(dow) ? "on" : "off";
      }
      return next;
    };
    if (mode === "cta") setCtaValues(apply);
    else setCtdValues(apply);
  }

  // Chon nhanh o dong ban cho tat ca loai phong dang chon (thay toan bo lua chon cu).
  function setStopQuick(kind: "all" | "weekday" | "weekend") {
    const dows = kind === "all" ? [0, 1, 2, 3, 4, 5, 6] : kind === "weekday" ? [1, 2, 3, 4, 5] : [0, 6];
    setStopValues((prev) => {
      const next = { ...prev };
      for (const type of selectedTypes) {
        for (let dow = 0; dow <= 6; dow++) next[`${type.id}|${dow}`] = dows.includes(dow) ? "block" : "unblock";
      }
      return next;
    });
  }

  // Chi hien cac cot thu co that trong khoang ngay da chon
  // (vd khoang 27–29/11 chi co T6, T7, CN — khong hien T2–T5).
  const visibleDows = useMemo(() => {
    if (!range.from || !range.to || range.to < range.from) return DOW_ORDER;
    const set = new Set<number>();
    for (const date of rangeDates(range.from, range.to)) set.add(dayParts(date).dow);
    return DOW_ORDER.filter((dow) => set.has(dow));
  }, [range.from, range.to]);

  // So o han che se luu (de mo/khoa nut Cap nhat): min-stay = o da nhap so >= 1;
  // stop-sell = ngay ma o chon muon doi khac trang thai hien tai (chi tinh o da chon Dong/Mo, "Giu nguyen" thi bo qua).
  const restrTargets = useMemo(() => {
    const list: { typeId: string; date: string; kind: RestrMode; value?: number; wantBlocked?: boolean; wantOn?: boolean }[] = [];
    if (bigTab !== "restrictions") return list;
    if (!range.from || !range.to || range.to < range.from) return list;
    if (restrMode === "min_stay") {
      for (const type of selectedTypes) {
        for (let dow = 0; dow <= 6; dow++) {
          const raw = (restrValues[`${type.id}|${dow}`] ?? "").trim();
          if (!raw || !/^\d+$/.test(raw)) continue;
          const value = Number(raw);
          if (value < 1) continue;
          for (const date of rangeDates(range.from, range.to)) {
            if (dayParts(date).dow === dow) list.push({ typeId: type.id, date, kind: "min_stay", value });
          }
        }
      }
    } else if (restrMode === "max_stay") {
      for (const type of selectedTypes) {
        for (let dow = 0; dow <= 6; dow++) {
          const raw = (maxValues[`${type.id}|${dow}`] ?? "").trim();
          if (!raw || !/^\d+$/.test(raw)) continue;
          const value = Number(raw);
          if (value < 1) continue;
          for (const date of rangeDates(range.from, range.to)) {
            if (dayParts(date).dow === dow) list.push({ typeId: type.id, date, kind: "max_stay", value });
          }
        }
      }
    } else if (restrMode === "cta" || restrMode === "ctd") {
      const boolMap = restrMode === "cta" ? ctaValues : ctdValues;
      for (const type of selectedTypes) {
        for (let dow = 0; dow <= 6; dow++) {
          const key = `${type.id}|${dow}`;
          if (boolMap[key] === undefined) continue;
          const wantOn = boolMap[key] === "on";
          for (const date of rangeDates(range.from, range.to)) {
            if (dayParts(date).dow !== dow) continue;
            const isOn = restrMode === "cta" ? isDateCta(type.id, date) : isDateCtd(type.id, date);
            if (wantOn !== isOn) list.push({ typeId: type.id, date, kind: restrMode, wantOn });
          }
        }
      }
    } else {
      for (const type of selectedTypes) {
        for (let dow = 0; dow <= 6; dow++) {
          const key = `${type.id}|${dow}`;
          if (stopValues[key] === undefined) continue;
          const wantBlocked = stopValues[key] === "block";
          for (const date of rangeDates(range.from, range.to)) {
            if (dayParts(date).dow !== dow) continue;
            const isBlocked = isDateBlocked(type.id, date);
            if (wantBlocked !== isBlocked) list.push({ typeId: type.id, date, kind: "stop_sell", wantBlocked });
          }
        }
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bigTab, restrMode, selectedTypes, range, restrValues, maxValues, ctaValues, ctdValues, stopValues, invBlocks, channel, restrictions, plans]);

  // ---------- luu hang loat tab Han che (co Hoan tac) ----------
  async function saveRestrictions() {
    if (saving || restrTargets.length === 0) return;
    setSaving(true);
    setProgress(0);
    if (restrMode === "min_stay") {
      const snap = new Map<string, { planId: string; date: string; oldRestr?: Restriction; hadRow: boolean; oldPrice: number | null }>();
      const planCache = new Map<string, RatePlan | undefined>();
      const pending: Promise<void>[] = [];
      let done = 0;
      const changedDates = new Set<string>();
      const savedTypes = new Set<string>();
      const savedDates = new Set<string>();
      const flush = async () => {
        if (pending.length === 0) return;
        await Promise.all(pending.splice(0));
        setProgress(Math.round((done / restrTargets.length) * 100));
      };
      for (const t of restrTargets) {
        if (t.kind !== "min_stay" || t.value === undefined) continue;
        if (!planCache.has(t.typeId)) planCache.set(t.typeId, await ensureStandardPlan(channel, t.typeId));
        const plan = planCache.get(t.typeId);
        if (!plan) continue;
        // Luu han che RIENG, khong khoa gia: giu nguyen gia da luu (neu co),
        // neu chua co dong nao thi ghi price = NULL (gia van tinh theo gia goc + %).
        const k = keyOf(plan.id, t.date);
        const storedPrice = storedPrices[k] ?? null;
        if (!snap.has(k)) snap.set(k, { planId: plan.id, date: t.date, oldRestr: restrictions[k] ? { ...restrictions[k] } : undefined, hadRow: storedPrices[k] !== undefined, oldPrice: storedPrice });
        const r = { ...(restrictions[k] ?? {}), minStay: t.value };
        pending.push(persistCell(plan.id, t.date, storedPrice, r));
        setStoredPrices((prev) => ({ ...prev, [k]: storedPrice }));
        setRestrictions((prev) => ({ ...prev, [k]: r }));
        changedDates.add(t.date);
        savedTypes.add(t.typeId);
        savedDates.add(t.date);
        done++;
        if (pending.length >= 10) await flush();
      }
      await flush();
      setProgress(100);
      queueChannexDates([...changedDates], HOTEL_ID);
      if (done > 0) {
        const restrTypeNames = [...savedTypes].map((id) => roomTypesDb.find((t) => t.id === id)?.name ?? id).join(", ");
        const minStayList = [...new Set(restrTargets.map((t) => t.value).filter((v): v is number => v !== undefined))];
        writeAuditLog({
          hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "restriction_updated", entityType: "rate_price", entityId: channel,
          summary: `Đổi số đêm tối thiểu ${restrTypeNames} · ${chName} · ${range.from} ~ ${range.to}: ${minStayList.join(", ")} đêm (${savedDates.size} ngày)`,
          details: { channel, roomTypeIds: [...savedTypes], from: range.from, to: range.to, days: savedDates.size, minStayValues: minStayList },
        });
      }
      const typeCount = savedTypes.size;
      const dayCount = savedDates.size;
      showToast(
        `Đã cập nhật ngày ở tối thiểu cho ${typeCount} loại phòng, ${dayCount} ngày.`,
        "success",
        () => {
          snap.forEach((cell) => {
            const r = cell.oldRestr ? { ...cell.oldRestr } : {};
            const k = keyOf(cell.planId, cell.date);
            if (cell.hadRow) void persistCell(cell.planId, cell.date, cell.oldPrice, r);
            else void supabase.from("rate_prices").delete().eq("rate_plan_id", cell.planId).eq("date", cell.date);
            setStoredPrices((prev) => {
              const next = { ...prev };
              if (cell.hadRow) next[k] = cell.oldPrice;
              else delete next[k];
              return next;
            });
            setRestrictions((prev) => {
              const next = { ...prev };
              if (cell.oldRestr) next[k] = { ...cell.oldRestr };
              else delete next[k];
              return next;
            });
          });
          showToast("Đã hoàn tác.");
        }
      );
      setRestrValues({});
    } else if (restrMode === "stop_sell") {
      // Dong ban: lap ke hoach tren ban sao invBlocks roi moi ghi DB — tach block dai
      // nhieu ngay khi bo tick 1 ngay giua (giu lai cac ngay con lai van dong).
      const scope = isOta ? "channel" : "room_type";
      const createdIds: string[] = [];
      const deletedBlocks: InventoryBlock[] = [];
      let working = [...invBlocks];
      let counter = 0;
      const changedDates = new Set<string>();
      const toInsert: InventoryBlock[] = [];
      const toDeleteIds: string[] = [];
      const toClearRateSell: { rate_plan_id: string; date: string; price: number | null; min_stay: number | null; max_stay: number | null; stop_sell: boolean; cta: boolean; ctd: boolean }[] = [];
      for (const t of restrTargets) {
        if (t.kind !== "stop_sell") continue;
        const cur = inventoryBlockOn(working, channel, t.typeId, t.date);
        if (t.wantBlocked && !cur) {
          const nb: InventoryBlock = {
            id: `ib-${Date.now()}-${counter++}`,
            scope,
            channelCode: isOta ? channel : undefined,
            roomTypeId: t.typeId,
            from: t.date,
            to: t.date,
          };
          toInsert.push(nb);
          working = [...working, nb];
          createdIds.push(nb.id);
          changedDates.add(t.date);
        } else if (!t.wantBlocked && cur) {
          toDeleteIds.push(cur.id);
          deletedBlocks.push({ ...cur });
          working = working.filter((b) => b.id !== cur.id);
          changedDates.add(t.date);
          const before = cur.from < t.date
            ? { ...cur, id: `ib-${Date.now()}-${counter++}`, to: shiftDay(t.date, -1) }
            : null;
          const after = t.date < cur.to
            ? { ...cur, id: `ib-${Date.now()}-${counter++}`, from: shiftDay(t.date, 1) }
            : null;
          if (before) { toInsert.push(before); working = [...working, before]; createdIds.push(before.id); }
          if (after) { toInsert.push(after); working = [...working, after]; createdIds.push(after.id); }
        } else if (!t.wantBlocked && !cur) {
          // Ngay chi bi dong o rate_prices (dat tu Lich gia) — mo lai bang cach
          // ghi stop_sell = false, giu nguyen gia + han che khac.
          const plan = standardPlanFor(channel, t.typeId);
          const k = plan ? keyOf(plan.id, t.date) : "";
          const r = plan ? restrictions[k] : undefined;
          if (plan && r?.stopSell) {
            toClearRateSell.push({
              rate_plan_id: plan.id, date: t.date,
              price: storedPrices[k] ?? null,
              min_stay: r.minStay ?? null, max_stay: r.maxStay ?? null,
              stop_sell: false, cta: !!r.cta, ctd: !!r.ctd,
            });
            changedDates.add(t.date);
          }
        }
      }
      const totalOps = toInsert.length + toDeleteIds.length + toClearRateSell.length;
      let doneOps = 0;
      const ops: PromiseLike<void>[] = [];
      const flushOps = async () => {
        if (ops.length === 0) return;
        await Promise.all(ops.splice(0));
        setProgress(totalOps > 0 ? Math.round((doneOps / totalOps) * 100) : 100);
      };
      for (const id of toDeleteIds) {
        ops.push(supabase.from("inventory_blocks").delete().eq("id", id).then(({ error }) => {
          doneOps++;
          if (error) setDbError("Xoá đóng bán không thành công: " + error.message);
        }));
        if (ops.length >= 10) await flushOps();
      }
      for (const b of toInsert) {
        ops.push(supabase.from("inventory_blocks").insert({
          id: b.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
          scope: b.scope, channel_code: b.channelCode ?? null, room_type_id: b.roomTypeId,
          from_date: b.from, to_date: b.to, reason: b.reason ?? null,
        }).then(({ error }) => {
          doneOps++;
          if (error) setDbError("Lưu đóng bán không thành công: " + error.message);
        }));
        if (ops.length >= 10) await flushOps();
      }
      for (const row of toClearRateSell) {
        ops.push(supabase.from("rate_prices").upsert(row).then(({ error }) => {
          doneOps++;
          if (error) setDbError("Mở bán lại không thành công: " + error.message);
        }));
        if (ops.length >= 10) await flushOps();
      }
      await flushOps();
      setInvBlocks(working);
      if (toClearRateSell.length > 0) {
        setRestrictions((prev) => {
          const next = { ...prev };
          for (const row of toClearRateSell) {
            const k = keyOf(row.rate_plan_id, row.date);
            const r = next[k];
            if (!r?.stopSell) continue;
            const copy = { ...r };
            delete copy.stopSell;
            if (Object.keys(copy).length > 0) next[k] = copy;
            else delete next[k];
          }
          return next;
        });
      }
      setProgress(100);
      queueChannexDates([...changedDates], HOTEL_ID);
      if (changedDates.size > 0) {
        const blockedDays = restrTargets.filter((t) => t.wantBlocked).length;
        const unblockedDays = restrTargets.filter((t) => !t.wantBlocked).length;
        const stopTypeNames = [...new Set(restrTargets.map((t) => t.typeId))].map((id) => roomTypesDb.find((t) => t.id === id)?.name ?? id).join(", ");
        const stopTypeIds = [...new Set(restrTargets.map((t) => t.typeId))];
        if (blockedDays > 0) {
          writeAuditLog({
            hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "stop_sell_set", entityType: "inventory_block", entityId: channel,
            summary: `Đóng bán ${stopTypeNames} · ${chName} · ${range.from} ~ ${range.to} (${blockedDays} ngày)`,
            details: { channel, roomTypeIds: stopTypeIds, from: range.from, to: range.to, days: changedDates.size, blockedDays, unblockedDays },
          });
        }
        if (unblockedDays > 0) {
          writeAuditLog({
            hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "stop_sell_removed", entityType: "inventory_block", entityId: channel,
            summary: `Mở bán lại ${stopTypeNames} · ${chName} · ${range.from} ~ ${range.to} (${unblockedDays} ngày)`,
            details: { channel, roomTypeIds: stopTypeIds, from: range.from, to: range.to, days: changedDates.size, blockedDays, unblockedDays },
          });
        }
      }
      const typeCount = new Set(restrTargets.map((t) => t.typeId)).size;
      const dayCount = new Set(restrTargets.map((t) => t.date)).size;
      showToast(`Đã cập nhật đóng bán cho ${typeCount} loại phòng, ${dayCount} ngày.`, "success", () => {
        setInvBlocks((prev) => {
          const next = prev.filter((x) => !createdIds.includes(x.id));
          return [...next, ...deletedBlocks];
        });
        if (toClearRateSell.length > 0) {
          setRestrictions((prev) => {
            const next = { ...prev };
            for (const row of toClearRateSell) {
              const k = keyOf(row.rate_plan_id, row.date);
              next[k] = { ...(next[k] ?? {}), stopSell: true };
            }
            return next;
          });
        }
        void (async () => {
          await Promise.all([
            ...createdIds.map((id) => supabase.from("inventory_blocks").delete().eq("id", id)),
            ...deletedBlocks.map((b) => supabase.from("inventory_blocks").insert({
              id: b.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
              scope: b.scope, channel_code: b.channelCode ?? null, room_type_id: b.roomTypeId,
              from_date: b.from, to_date: b.to, reason: b.reason ?? null,
            })),
            ...toClearRateSell.map((row) => supabase.from("rate_prices").upsert({ ...row, stop_sell: true })),
          ]);
          queueChannexDates([...changedDates], HOTEL_ID);
        })();
        showToast("Đã hoàn tác.");
      });
      setStopValues({});
    } else {
      // So dem toi da / CTA / CTD: luu han che vao rate_prices, giong
      // nhanh min-stay (giu nguyen gia da luu, chua co dong thi price = NULL).
      const label = restrMode === "max_stay" ? "số đêm tối đa" : restrMode === "cta" ? "đóng ngày đến" : "đóng ngày đi";
      const snap = new Map<string, { planId: string; date: string; oldRestr?: Restriction; hadRow: boolean; oldPrice: number | null }>();
      const planCache = new Map<string, RatePlan | undefined>();
      const pending: Promise<void>[] = [];
      let done = 0;
      const changedDates = new Set<string>();
      const savedTypes = new Set<string>();
      const savedDates = new Set<string>();
      const flush = async () => {
        if (pending.length === 0) return;
        await Promise.all(pending.splice(0));
        setProgress(Math.round((done / restrTargets.length) * 100));
      };
      for (const t of restrTargets) {
        if (t.kind !== restrMode) continue;
        if (t.kind === "max_stay" && t.value === undefined) continue;
        if (!planCache.has(t.typeId)) planCache.set(t.typeId, await ensureStandardPlan(channel, t.typeId));
        const plan = planCache.get(t.typeId);
        if (!plan) continue;
        const k = keyOf(plan.id, t.date);
        const storedPrice = storedPrices[k] ?? null;
        if (!snap.has(k)) snap.set(k, { planId: plan.id, date: t.date, oldRestr: restrictions[k] ? { ...restrictions[k] } : undefined, hadRow: storedPrices[k] !== undefined, oldPrice: storedPrice });
        const r = { ...(restrictions[k] ?? {}) };
        if (t.kind === "max_stay") r.maxStay = t.value;
        else if (t.kind === "cta") r.cta = t.wantOn;
        else if (t.kind === "ctd") r.ctd = t.wantOn;
        pending.push(persistCell(plan.id, t.date, storedPrice, r));
        setStoredPrices((prev) => ({ ...prev, [k]: storedPrice }));
        setRestrictions((prev) => ({ ...prev, [k]: r }));
        changedDates.add(t.date);
        savedTypes.add(t.typeId);
        savedDates.add(t.date);
        done++;
        if (pending.length >= 10) await flush();
      }
      await flush();
      setProgress(100);
      queueChannexDates([...changedDates], HOTEL_ID);
      if (done > 0) {
        const restrTypeNames = [...savedTypes].map((id) => roomTypesDb.find((t) => t.id === id)?.name ?? id).join(", ");
        const onDays = restrTargets.filter((t) => t.wantOn).length;
        const offDays = restrTargets.filter((t) => t.wantOn === false).length;
        const valueList = [...new Set(restrTargets.map((t) => t.value).filter((v): v is number => v !== undefined))];
        writeAuditLog({
          hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "restriction_updated", entityType: "rate_price", entityId: channel,
          summary: restrMode === "max_stay"
            ? `Đổi số đêm tối đa ${restrTypeNames} · ${chName} · ${range.from} ~ ${range.to}: ${valueList.join(", ")} đêm (${savedDates.size} ngày)`
            : `Đổi ${label} ${restrTypeNames} · ${chName} · ${range.from} ~ ${range.to}: ${onDays} ngày đóng, ${offDays} ngày mở (${savedDates.size} ngày)`,
          details: { channel, roomTypeIds: [...savedTypes], from: range.from, to: range.to, days: savedDates.size, ...(restrMode === "max_stay" ? { maxStayValues: valueList } : { onDays, offDays }) },
        });
      }
      const typeCount = savedTypes.size;
      const dayCount = savedDates.size;
      showToast(
        `Đã cập nhật ${label} cho ${typeCount} loại phòng, ${dayCount} ngày.`,
        "success",
        () => {
          snap.forEach((cell) => {
            const r = cell.oldRestr ? { ...cell.oldRestr } : {};
            const k = keyOf(cell.planId, cell.date);
            if (cell.hadRow) void persistCell(cell.planId, cell.date, cell.oldPrice, r);
            else void supabase.from("rate_prices").delete().eq("rate_plan_id", cell.planId).eq("date", cell.date);
            setStoredPrices((prev) => {
              const next = { ...prev };
              if (cell.hadRow) next[k] = cell.oldPrice;
              else delete next[k];
              return next;
            });
            setRestrictions((prev) => {
              const next = { ...prev };
              if (cell.oldRestr) next[k] = { ...cell.oldRestr };
              else delete next[k];
              return next;
            });
          });
          showToast("Đã hoàn tác.");
        }
      );
      if (restrMode === "max_stay") setMaxValues({});
      else if (restrMode === "cta") setCtaValues({});
      else setCtdValues({});
    }
    setSaving(false);
    setProgress(0);
  }

  const rangeText = range.from && range.to ? `${range.from} ~ ${range.to}` : "";
  const shownChips = selectedTypes.slice(0, 3);
  const extraChips = selectedTypes.length - shownChips.length;

  return (
    <div className="bg-surface px-5 pb-6 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href={`/${HOTEL_ID}/rates`} className="text-sm font-semibold text-primary hover:underline">
            ← Lịch giá
          </Link>
          <h1 className="mt-1 flex items-center gap-1.5 text-xl font-bold text-ink"><IconZap className="h-5 w-5" /> Cập nhật giá hàng loạt</h1>
        </div>
        <button onClick={() => void (bigTab === "price" ? saveAll() : saveRestrictions())} disabled={saving || (bigTab === "price" ? targets.length === 0 : restrTargets.length === 0)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-50">
          {saving ? `Đang lưu… ${progress}%` : "Cập nhật"}
        </button>
      </div>

      {dbError && <div className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">{dbError}</div>}

      {/* Tab lon kieu ezCloud — "Gia" + "Han che" lam ngay trong trang nay; "Phong trong" + "Gioi han ban" van la Link */}
      <div className="mt-4 grid grid-cols-4 border-b border-line text-center text-sm font-semibold">
        <Link href={`/${HOTEL_ID}/inventory`} className="pb-2 text-muted hover:text-ink">Phòng trống</Link>
        <button onClick={() => switchBigTab("price")} className={bigTab === "price" ? "border-b-2 border-primary pb-2 text-primary" : "pb-2 text-muted hover:text-ink"}>Giá</button>
        <button onClick={() => switchBigTab("restrictions")} className={bigTab === "restrictions" ? "border-b-2 border-primary pb-2 text-primary" : "pb-2 text-muted hover:text-ink"}>Hạn chế</button>
        <Link href={`/${HOTEL_ID}/inventory`} className="pb-2 text-muted hover:text-ink">Giới hạn bán</Link>
      </div>

      {/* Tab con — chi "Gia phong" lam viec duoc; an o tab Han che */}
      {bigTab === "price" && (
      <div className="mt-3 flex flex-wrap gap-1 rounded-lg bg-surface-muted p-1 text-sm">
        <span className="cursor-not-allowed rounded-md px-3 py-1.5 text-muted" title="Chưa có">Giá tuần</span>
        <span className="cursor-not-allowed rounded-md px-3 py-1.5 text-muted" title="Chưa có">Giá ngày</span>
        <span className="rounded-md bg-surface px-3 py-1.5 font-bold text-primary shadow-card">Giá phòng</span>
        <span className="cursor-not-allowed rounded-md px-3 py-1.5 text-muted" title="Chưa có">Giá phụ thu</span>
        <span className="cursor-not-allowed rounded-md px-3 py-1.5 text-muted" title="Chưa có">Giá phụ thu ngày</span>
      </div>
      )}

      {/* Loai phong — thanh chon rong het chieu ngang, chip nam trong thanh */}
      <div className="relative mt-4">
        <label className="mb-1 block text-xs font-bold text-muted">Loại phòng *</label>
        <button onClick={() => setShowTypeFilter((v) => !v)} className="flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-sm">
          {selectedTypes.length === 0 ? (
            <span className="text-muted">Chưa có loại phòng</span>
          ) : (
            <>
              {shownChips.map((t) => (
                <span key={t.id} className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-white">
                  {t.name}
                  <span
                    role="button"
                    onClick={(e) => { e.stopPropagation(); toggleType(t.id); }}
                    className="cursor-pointer font-bold hover:opacity-70"
                    title="Bỏ loại phòng này"
                  >
                    ✕
                  </span>
                </span>
              ))}
              {extraChips > 0 && <span className="text-xs text-muted">(+{extraChips})</span>}
            </>
          )}
          <span className="ml-auto text-muted">▾</span>
        </button>
        {showTypeFilter && (
          <>
            <div className="fixed inset-0 z-20" onClick={() => setShowTypeFilter(false)} />
            <div className="absolute z-30 mt-1 w-64 rounded-xl border border-line bg-surface p-2 shadow-card">
              {roomTypesDb.map((t) => (
                <label key={t.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-primary-soft">
                  <input
                    type="checkbox"
                    checked={typeIds.length === 0 || typeIds.includes(t.id)}
                    onChange={() => toggleType(t.id)}
                  />
                  {t.name}
                </label>
              ))}
              <button
                onClick={() => { setTypeIds([]); setShowTypeFilter(false); }}
                className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-sm font-semibold text-primary hover:bg-primary-soft"
              >
                Chọn tất cả
              </button>
            </div>
          </>
        )}
      </div>

      {/* Hang mo: kenh ban + khoang ngay */}
      <div className="mt-3 flex flex-wrap items-center gap-5 text-sm">
        <label className="flex items-center gap-2">
          <span className="font-bold text-ink">Kênh bán</span>
          <select value={channel} onChange={(e) => setChannel(e.target.value)} className={`${inputCls} text-sm`} disabled={saving}>
            {CHANNELS.map((c) => (
              <option key={c.code} value={c.code}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="font-bold text-ink">Khoảng ngày</span>
          <DateRangePicker from={range.from} to={range.to} onChange={(f, t) => setRange({ from: f, to: t })} />
        </label>
        <span className="flex items-center gap-1 text-xs">
          <span className="font-bold text-ink">Nhanh:</span>
          {[30, 90, 180, 365, 500].map((d) => (
            <button
              key={d}
              onClick={() => setQuickRange(d)}
              disabled={saving}
              className="rounded-full border border-line px-2 py-1 font-semibold text-muted hover:border-primary hover:text-primary disabled:opacity-50"
            >
              {d === 365 ? "1 năm" : `${d} ngày`}
            </button>
          ))}
        </span>
      </div>

      {/* Chon cap nhat o tab Han che + chon nhanh checkbox dong ban */}
      {bigTab === "restrictions" && (
        <div className="mt-4 flex flex-wrap items-center gap-5 text-sm">
          <label className="flex items-center gap-2">
            <span className="font-bold text-ink">Chọn cập nhật</span>
            <select value={restrMode} onChange={(e) => switchRestrMode(e.target.value as RestrMode)} className={`${inputCls} text-sm`} disabled={saving}>
              <option value="min_stay">Ngày ở tối thiểu</option>
              <option value="max_stay">Ngày ở tối đa</option>
              <option value="cta">Đóng ngày đến (CTA)</option>
              <option value="ctd">Đóng ngày đi (CTD)</option>
              <option value="stop_sell">Ngừng bán / Mở bán lại</option>
            </select>
          </label>
          {restrMode === "stop_sell" && (
            <span className="flex items-center gap-3 text-xs">
              <button onClick={() => setStopQuick("all")} className="font-semibold text-primary hover:underline">Tất cả các ngày</button>
              <button onClick={() => setStopQuick("weekday")} className="font-semibold text-primary hover:underline">Chỉ ngày thường (T2–T6)</button>
              <button onClick={() => setStopQuick("weekend")} className="font-semibold text-primary hover:underline">Chỉ cuối tuần (T7, CN)</button>
            </span>
          )}
          {(restrMode === "cta" || restrMode === "ctd") && (
            <span className="flex items-center gap-3 text-xs">
              <button onClick={() => setBoolQuick(restrMode, "all")} className="font-semibold text-primary hover:underline">Tất cả các ngày</button>
              <button onClick={() => setBoolQuick(restrMode, "weekday")} className="font-semibold text-primary hover:underline">Chỉ ngày thường (T2–T6)</button>
              <button onClick={() => setBoolQuick(restrMode, "weekend")} className="font-semibold text-primary hover:underline">Chỉ cuối tuần (T7, CN)</button>
            </span>
          )}
        </div>
      )}

      {/* Tieu de thu — 1 hang duy nhat, can theo o nhap */}
      <div className="mt-4 flex justify-end">
        <div className="flex items-start gap-2">
          <div className="w-7" />
          {visibleDows.map((dow) => (
            <div key={dow} className={`w-[104px] text-center text-sm font-semibold ${dow === 0 || dow === 6 ? "text-danger" : "text-muted"}`}>
              {WEEKDAY_FULL[dow]}
            </div>
          ))}
        </div>
      </div>

      {/* Tung loai phong 1 khoi: ten sat trai, Master + 7 o chum phai */}
      {bigTab === "price" && selectedTypes.map((type) => (
        <div key={type.id} className="border-t border-line py-3">
          <div className="flex items-start justify-between gap-6">
            <div className="shrink-0 pt-1">
              <div className="text-[15px] font-bold text-primary">{type.name}</div>
              <div className="mt-1 text-sm text-ink">{range.from && range.to ? `${range.from} - ${range.to}` : "Chưa chọn khoảng ngày"}</div>
            </div>
            <div className="shrink-0">
              <div className="mb-1 flex items-center justify-end gap-1.5 text-sm">
                <span className="font-semibold text-ink">Master</span>
                {channel !== "website" && channel !== "frontdesk" && (
                  <span className="text-muted">{masterFactorText(type.id)}</span>
                )}
                {channel === "frontdesk" && <span className="text-muted">± 0</span>}
                <span className="cursor-help text-subtle" title={masterNote}>ⓘ</span>
              </div>
              <div className="flex items-start gap-2">
                <button
                  onClick={() => copyMonday(type.id)}
                  disabled={saving || !(values[`${type.id}|1`] ?? "").trim()}
                  className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded bg-primary text-white disabled:opacity-40"
                  title="Chép giá Thứ 2 sang các ngày còn lại trong hàng này"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                </button>
                {visibleDows.map((dow) => {
                  const cur = currentWeekdayPrice(type.id, dow);
                  return (
                    <div key={dow} className="w-[104px]">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={fmtInput(values[`${type.id}|${dow}`] ?? "")}
                        onChange={(e) => {
                          const v = e.target.value.replace(/[^\d]/g, "");
                          setValues((prev) => ({ ...prev, [`${type.id}|${dow}`]: v }));
                        }}
                        disabled={saving}
                        placeholder="—"
                        className={`${inputCls} w-full text-right text-sm font-semibold tabular-nums`}
                      />
                      <span className="mt-0.5 block text-center text-[11px] text-subtle">
                        {cur !== undefined ? fmt(cur) : "—"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ))}

      {/* Tung loai phong 1 khoi: han che — 7 o theo T2-CN */}
      {bigTab === "restrictions" && selectedTypes.map((type) => (
        <div key={type.id} className="border-t border-line py-3">
          <div className="flex items-start justify-between gap-6">
            <div className="shrink-0 pt-1">
              <div className="text-[15px] font-bold text-primary">{type.name}</div>
              <div className="mt-1 text-sm text-ink">{range.from && range.to ? `${range.from} - ${range.to}` : "Chưa chọn khoảng ngày"}</div>
            </div>
            <div className="shrink-0">
              {restrMode === "min_stay" ? (
                <>
                  <div className="mb-1 flex items-center justify-end gap-1.5 text-sm">
                    <span className="font-semibold text-ink">Số đêm tối thiểu</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <button
                      onClick={() => copyRestrMonday(type.id)}
                      disabled={saving || !(restrValues[`${type.id}|1`] ?? "").trim()}
                      className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded bg-primary text-white disabled:opacity-40"
                      title="Chép số đêm Thứ 2 sang các ngày còn lại trong hàng này"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                    </button>
                    {visibleDows.map((dow) => {
                      const cur = currentWeekdayMinStay(type.id, dow);
                      return (
                        <div key={dow} className="w-[104px]">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={restrValues[`${type.id}|${dow}`] ?? ""}
                            onChange={(e) => {
                              const v = e.target.value.replace(/[^\d]/g, "");
                              setRestrValues((prev) => ({ ...prev, [`${type.id}|${dow}`]: v }));
                            }}
                            disabled={saving}
                            placeholder="—"
                            className={`${inputCls} w-full text-right text-sm font-semibold tabular-nums`}
                          />
                          <span className="mt-0.5 block text-center text-[11px] text-subtle">
                            {cur !== undefined ? `${cur} đêm` : "—"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : restrMode === "max_stay" ? (
                <>
                  <div className="mb-1 flex items-center justify-end gap-1.5 text-sm">
                    <span className="font-semibold text-ink">Số đêm tối đa</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <button
                      onClick={() => copyMaxMonday(type.id)}
                      disabled={saving || !(maxValues[`${type.id}|1`] ?? "").trim()}
                      className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded bg-primary text-white disabled:opacity-40"
                      title="Chép số đêm Thứ 2 sang các ngày còn lại trong hàng này"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                    </button>
                    {visibleDows.map((dow) => {
                      const cur = currentWeekdayMaxStay(type.id, dow);
                      return (
                        <div key={dow} className="w-[104px]">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={maxValues[`${type.id}|${dow}`] ?? ""}
                            onChange={(e) => {
                              const v = e.target.value.replace(/[^\d]/g, "");
                              setMaxValues((prev) => ({ ...prev, [`${type.id}|${dow}`]: v }));
                            }}
                            disabled={saving}
                            placeholder="—"
                            className={`${inputCls} w-full text-right text-sm font-semibold tabular-nums`}
                          />
                          <span className="mt-0.5 block text-center text-[11px] text-subtle">
                            {cur !== undefined ? `${cur} đêm` : "—"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : restrMode === "stop_sell" ? (
                <div className="flex items-start gap-2">
                  <div className="w-7" />
                  {visibleDows.map((dow) => {
                    const key = `${type.id}|${dow}`;
                    const action = stopValues[key] ?? "keep";
                    const isBlocked = currentWeekdayBlocked(type.id, dow);
                    return (
                      <div key={dow} className="w-[104px] text-center">
                        <select
                          value={action}
                          onChange={(e) => {
                            const v = e.target.value as "keep" | "block" | "unblock";
                            setStopValues((prev) => {
                              const next = { ...prev };
                              if (v === "keep") delete next[key];
                              else next[key] = v;
                              return next;
                            });
                          }}
                          disabled={saving}
                          className="w-full rounded-lg border border-line bg-surface px-1 py-1.5 text-xs font-semibold text-ink"
                        >
                          <option value="keep">Giữ nguyên</option>
                          <option value="block">Đóng bán</option>
                          <option value="unblock">Mở bán lại</option>
                        </select>
                        <span className={`mt-0.5 block text-center text-[11px] ${isBlocked ? "font-semibold text-danger" : "text-subtle"}`}>
                          {isBlocked ? "Đang đóng" : "Đang bán"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <div className="w-7" />
                  {visibleDows.map((dow) => {
                    const key = `${type.id}|${dow}`;
                    const boolMap = restrMode === "cta" ? ctaValues : ctdValues;
                    const setBool = restrMode === "cta" ? setCtaValues : setCtdValues;
                    const action = boolMap[key] ?? "keep";
                    const isOn = restrMode === "cta" ? currentWeekdayCta(type.id, dow) : currentWeekdayCtd(type.id, dow);
                    return (
                      <div key={dow} className="w-[104px] text-center">
                        <select
                          value={action}
                          onChange={(e) => {
                            const v = e.target.value as "keep" | "on" | "off";
                            setBool((prev) => {
                              const next = { ...prev };
                              if (v === "keep") delete next[key];
                              else next[key] = v;
                              return next;
                            });
                          }}
                          disabled={saving}
                          className="w-full rounded-lg border border-line bg-surface px-1 py-1.5 text-xs font-semibold text-ink"
                        >
                          <option value="keep">Giữ nguyên</option>
                          <option value="on">{restrMode === "cta" ? "Đóng ngày đến" : "Đóng ngày đi"}</option>
                          <option value="off">{restrMode === "cta" ? "Mở ngày đến" : "Mở ngày đi"}</option>
                        </select>
                        <span className={`mt-0.5 block text-center text-[11px] ${isOn ? "font-semibold text-danger" : "text-subtle"}`}>
                          {isOn ? "Đang đóng" : "Đang mở"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      ))}

      {/* Nut luu cuoi trang — goi ham luu theo tab dang mo */}
      <div className="mt-4 flex items-center justify-end gap-3 border-t border-line pt-4">
        {bigTab === "price" ? (
          targets.length > 0 && (
            <span className="text-sm">
              Sẽ lưu <b>{targets.length} ô giá</b> · {chName}
              {rangeText ? ` · ${rangeText}` : ""}
            </span>
          )
        ) : (
          restrTargets.length > 0 && (
            <span className="text-sm">
              Sẽ lưu <b>{restrTargets.length} ô hạn chế</b> · {chName}
              {rangeText ? ` · ${rangeText}` : ""}
            </span>
          )
        )}
        <button onClick={() => void (bigTab === "price" ? saveAll() : saveRestrictions())} disabled={saving || (bigTab === "price" ? targets.length === 0 : restrTargets.length === 0)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-50">
          {saving ? `Đang lưu… ${progress}%` : "Cập nhật"}
        </button>
      </div>
    </div>
  );
}
