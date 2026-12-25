// AUDIT1278-20261225 — gia thieu/sai/duoi san thi stop_sell; tren tran van gui ban, van gui ton + restrictions; loi tai moi bang deu nem, phan trang het.
// AUDIT1251-20261222 — ton Channex tru ca Blocked Dates lan Out of Service.
// CHANCERT5-20261221 — dedupe theo nen da gui tich luy tung truong + nhan sending ket.
// CHANCERT4-20261221 — gop tung truong moi khoa, khong mat luu cu; dedupe tung truong da gui.
// CHANCERT1-20261221 — nen ngay lien tiep gia tri giong nhau thanh date_from/date_to, gom 1 lenh.
// VERCELFIX3-20261221 — cap lib Channex dong bo pham vi goi/loai phong cho bulk/RatesCalendar.
// CHANPART2b-20261219 — gop 2 pham vi (goi + loai phong) thi lay ca hai, khong roi dong ban.
// MVP1A-20261218 — compute dung duoc ca phia may chu (truyen client service_role).
// REG40FIX-20261216 — tru giu phong con han khoi ton Channex, tranh ban lo.
// SPLITFIX1 — loader phan trang ORDER BY on dinh + map split fields.
// ============================================================
// CHANNEX COMPUTE — lib/channex-compute.ts
// Tinh cac gia tri Channex (ton phong + gia/restrictions) tu
// Supabase cho 1 danh sach ngay bat ky. Dung chung boi:
//  - The dong bo thu cong (ChannexSync) — cua so 30 ngay.
//  - Hang doi tu dong (channex-outbox) — chi cac ngay vua doi.
// Ton: theo loai phong (quy phong chung - don active - phong
// hong out_of_order, ca block theo ngay lan trang thai don
// phong). Loai phong tat ban (active = false) gui ton 0 +
// stop-sell. Gia: theo goi OTA; goi ke thua tu goi OTA khac
// tren Channex chi gui restrictions, Channex tu suy gia tu goi
// goc. Goi suy ra tu gia Website khong co tren Channex nen
// PMS phai gui gia da tinh.
// CHANFIX2 — gui ro stop-sell/CTA/CTD cho ca goi suy ra (Gap 2).
// CHANFIX4 — luon gui du bo cong tac cho MOI goi + MOI ngay trong dot dong bo,
// ke ca ngay khong co gia (Gap 10): ngay khong gia ma tat mo ban thi lenh
// "mo lai" van phai toi Channex, khong thi ben kenh giu mai trang thai dong cu.
// ============================================================

import { supabase } from "@/lib/supabase";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllPages } from "@/lib/paged-query";
import { currentHotelId } from "@/lib/current-hotel";
import { applyFormula, getFormula, resolvePlanPrice, type BaseRatePeriod, type RatePlan } from "@/lib/mock-data";
import { priceSafetyError, type PriceGuard } from "@/lib/pricing-safety";

const OTA_CHANNELS = ["booking_com", "expedia", "airbnb", "agoda"];

// AUDIT1278: gia ban duoc tren Channex phai co that, huu han, > 0 va
// khong duoi san cua loai phong; tren tran van gui. San/tran hong (NaN/am) cung coi la khong
// ban duoc — dong ban con hon gui gia sai len kenh.
export function isChannexSellablePrice(price: number | undefined, guard?: PriceGuard): price is number {
  if (price === undefined) return false;
  if ((guard?.min !== undefined && (!Number.isFinite(guard.min) || guard.min < 0)) ||
      (guard?.max !== undefined && (!Number.isFinite(guard.max) || guard.max < 0))) return false;
  return priceSafetyError(price, guard) === null;
}

export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; // CHANPART1: gio dia phuong, khong cat UTC (2h sang VN = hom qua UTC)
export const addDaysStr = (s: string, n: number) => {
  const d = new Date(s + "T12:00:00");
  d.setDate(d.getDate() + n);
  return isoDay(d);
};

export type AvailabilityValue = {
  room_type_id: string; // CHANNEX id
  date: string;
  availability: number;
};
export type RestrictionValue = {
  rate_plan_id: string; // CHANNEX id
  date: string;
  rate?: string;
  min_stay_arrival?: number;
  min_stay_through?: number;
  max_stay?: number;
  closed_to_arrival?: boolean;
  closed_to_departure?: boolean;
  stop_sell?: boolean;
};

type RestrictionRow = {
  minStay: number | null;
  maxStay: number | null;
  stopSell: boolean;
  cta: boolean;
  ctd: boolean;
};

export type ChannexScope = { ratePlanIds?: string[]; roomTypeIds?: string[] };

// CHANCERT1: Channex nhan date_from/date_to. Nen cac ngay lien tiep co
// cung gia tri (cung goi/loai phong) thanh 1 muc khoang ngay — full sync
// 500 ngay x 8 goi tu 4000 muc xuong vai chuc muc, di trong 1 lenh duy nhat
// dung yeu cau bai 1/3-8 chung nhan. Gia tri khac nhau giu nguyen tung ngay.
export function compressChannexValues<T extends Record<string, unknown>>(values: T[]): Record<string, unknown>[] {
  const groups = new Map<string, T[]>();
  for (const v of values) {
    const key = String(v.rate_plan_id ?? v.room_type_id ?? "");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(v);
  }
  const out: Record<string, unknown>[] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    let start = sorted[0];
    let prev = sorted[0];
    const sig = (v: T) => JSON.stringify(Object.fromEntries(Object.entries(v).filter(([k]) => k !== "date")));
    const flush = () => {
      const { date: _d, ...rest } = start as Record<string, unknown>;
      if (start.date === prev.date) out.push({ ...rest, date: start.date });
      else out.push({ ...rest, date_from: start.date, date_to: prev.date });
    };
    for (const v of sorted.slice(1)) {
      if (sig(v) === sig(start) && addDaysStr(String(prev.date), 1) === v.date) { prev = v; continue; }
      flush(); start = v; prev = v;
    }
    if (sorted.length) flush();
  }
  return out;
}


// CHANCERT4: chuan hoa de so sanh gia tri da gui (432, "432.00", true/false,
// null/thieu truong) va gop nhieu ban choi cung khoa theo TUNG TRUONG:
// ban moi thang o truong no co, truong ban moi khong co thi giu ban cu.
// Day la diem song con khi nhieu lan luu sat nhau (gia, min-stay, CTA...)
// cung cham 1 goi/ngay — lay nguyen ban cuoi se mat cac truong luu truoc.
export function canonChannexValue(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return String(Number(v));
  return JSON.stringify(v);
}
export function mergeChannexPayloads(
  older: Record<string, unknown>,
  newer: Record<string, unknown>
): Record<string, unknown> {
  const out = { ...older };
  for (const [k, v] of Object.entries(newer)) if (v !== undefined) out[k] = v;
  return out;
}
// Bo cac truong giong het lan da gui gan nhat; chi giu khoa nhan dien +
// truong that su doi. Tra null khi khong con gi de gui (luu y het).
// CHANCERT5: payload da gui thuong la delta tung truong (lan nay chi rate,
// lan sau chi min-stay). Nen dedupe phai GOP tich luy theo thoi gian, lay
// nguyen dong sent moi nhat se quen truong da gui truoc va gui lai y het.
export function cumulativeSentPayloads(
  rows: { dedupe_key: string; payload: Record<string, unknown>; created_at?: string; sent_at?: string | null; id?: string }[]
): Map<string, Record<string, unknown>> {
  const sorted = [...rows].sort((a, b) =>
    String(a.sent_at ?? a.created_at ?? "").localeCompare(String(b.sent_at ?? b.created_at ?? "")) ||
    String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) ||
    String(a.id ?? "").localeCompare(String(b.id ?? "")));
  const out = new Map<string, Record<string, unknown>>();
  for (const r of sorted) out.set(r.dedupe_key, mergeChannexPayloads(out.get(r.dedupe_key) ?? {}, r.payload));
  return out;
}
// CHANCERT5: sending khong co locked_at hoac khoa qua han = tien trinh chet,
// phai tra ve pending; locked_at null truoc day khong bao gio duoc hoi phuc.
export function isStaleSending(lockedAt: string | null | undefined, nowMs: number, staleMs = 5 * 60_000): boolean {
  if (!lockedAt) return true;
  const t = Date.parse(lockedAt);
  return !Number.isFinite(t) || t < nowMs - staleMs;
}
export function channexDeltaPayload(
  payload: Record<string, unknown>,
  lastSent: Record<string, unknown> | undefined
): Record<string, unknown> | null {
  if (!lastSent) return payload;
  const keep = new Set(["property_id", "room_type_id", "rate_plan_id", "date", "date_from", "date_to"]);
  const out: Record<string, unknown> = {};
  let changed = false;
  for (const [k, v] of Object.entries(payload)) {
    if (v === undefined) continue;
    if (keep.has(k)) { out[k] = v; continue; }
    if (canonChannexValue(v) !== canonChannexValue(lastSent[k])) { out[k] = v; changed = true; }
  }
  return changed ? out : null;
}

export async function computeChannexValues(
  dates: string[],
  hotelId: string = currentHotelId(),
  client: SupabaseClient = supabase,
  scope?: ChannexScope
): Promise<{
  availability: AvailabilityValue[];
  restrictions: RestrictionValue[];
}> {
  const uniqueDates = [...new Set(dates)].sort();
  if (uniqueDates.length === 0) return { availability: [], restrictions: [] };

  const [typesRes, roomsRes, resRes, rrRes, blocksRes, invRes, plansRes, baseRes, hotelRes, holdsRes] =
    await Promise.all([
      fetchAllPages((from, to) => client.from("room_types").select("id, channex_id, active, min_price, max_price").eq("hotel_id", hotelId).order("id").range(from, to)),
      fetchAllPages((from, to) => client.from("rooms").select("number, room_type_id, housekeeping_status").eq("hotel_id", hotelId).order("number").order("room_type_id").range(from, to)),
      fetchAllPages((from, to) => client
        .from("reservations")
        .select("id, room_type_id, check_in, check_out, status, split_stay_id, split_index")
        .eq("hotel_id", hotelId)
        .order("id")
        .range(from, to)),
      fetchAllPages((from, to) => client.from("reservation_rooms").select("reservation_id, room_number").order("reservation_id").order("room_number").range(from, to)),
      fetchAllPages((from, to) => client
        .from("room_blocks")
        .select("id, room_number, from_date, to_date, kind")
        .eq("hotel_id", hotelId)
        .order("id")
        .range(from, to)),
      fetchAllPages((from, to) => client
        .from("inventory_blocks")
        .select("id, scope, channel_code, room_type_id, from_date, to_date")
        .eq("hotel_id", hotelId)
        .order("id")
        .range(from, to)),
      fetchAllPages((from, to) => client.from("rate_plans").select("*").eq("hotel_id", hotelId).order("id").range(from, to)),
      fetchAllPages((from, to) => client.from("base_rate_periods").select("*").eq("hotel_id", hotelId).order("id").range(from, to)),
      client.from("hotels").select("currency").eq("id", hotelId).single(),
      fetchAllPages((from, to) => client.from("room_holds").select("room_number, from_date, to_date, status, expires_at").eq("hotel_id", hotelId).order("id").range(from, to)),
    ]);
  // AUDIT1269: loi tai BAT KY bang nao cung nem — du lieu mot phan (thieu
  // chan phong/dong ban/gia/tien te) ma van tinh tiep se gui ton/gia sai.
  const loadErr = typesRes.error ?? roomsRes.error ?? resRes.error ?? rrRes.error ?? blocksRes.error ?? invRes.error ?? plansRes.error ?? baseRes.error ?? hotelRes.error ?? holdsRes.error;
  if (loadErr) throw new Error((loadErr as { message?: string }).message ?? String(loadErr));
  // Tien te de lam tron gia theo % gui len Channex: VND tron nghin, USD giu
  // 2 so le. Khong doc duoc thi mac dinh VND (giong cu); Test Property mac dinh USD.
  const currency = hotelRes.data?.currency ?? (hotelId === "test-property" ? "USD" : "VND");

  const typeRows = typesRes.data ?? [];
  const types = typeRows.filter((t) => t.channex_id);
  // Loai phong tat ban (active = false) thi ngung ban: ton 0. Xet tren MOI
  // loai phong (ke ca chua map Channex) de goi cua loai tat ban van dong ban.
  const typeActive = new Map(typeRows.map((t) => [t.id, t.active !== false]));
  // AUDIT1269: san/tran gia theo loai phong (room_types.min_price/max_price).
  const priceGuardByType = new Map<string, PriceGuard>(typeRows.map((t) => [t.id, {
    min: t.min_price == null ? undefined : Number(t.min_price),
    max: t.max_price == null ? undefined : Number(t.max_price),
  }]));
  const rooms = roomsRes.data ?? [];
  const typeByRoom = new Map(rooms.map((r) => [r.number, r.room_type_id]));
  const roomsByRes = new Map<string, string[]>();
  for (const rr of rrRes.data ?? []) {
    const list = roomsByRes.get(rr.reservation_id) ?? [];
    list.push(rr.room_number);
    roomsByRes.set(rr.reservation_id, list);
  }
  const resIds = new Set((resRes.data ?? []).map((r) => r.id));
  for (const k of [...roomsByRes.keys()]) if (!resIds.has(k)) roomsByRes.delete(k);
  // Don cho xac nhan (pending) cung giu phong nhu don da xac nhan — PMS tru ton
  // theo dinh nghia nay (isActiveBooking) nen Channex phai tru giong vay, khong thi ban lo.
  const activeRes = (resRes.data ?? []).filter(
    (r) => r.status === "pending" || r.status === "confirmed" || r.status === "in_house"
  );
  const roomBlocks = blocksRes.data ?? []; // AUDIT1251: ca 2 loai chan deu tru ton Channex nhu Cloudbeds
  const invBlocks = invRes.data ?? [];

  const planRows = plansRes.data ?? [];
  const planObjs: RatePlan[] = planRows.map((p) => ({
    id: p.id,
    channelCode: p.channel_code,
    roomTypeId: p.room_type_id,
    name: p.name,
    cancellationPolicy: (p.cancellation_policy ??
      "flexible") as RatePlan["cancellationPolicy"],
    derivedFromId: p.derived_from_id ?? undefined,
    formulaId: p.formula_id ?? undefined,
    mealPlan: (p.meal_plan ?? undefined) as RatePlan["mealPlan"],
    prices: {},
  }));
  const overrides: Record<string, number> = {};
  const rowMap = new Map<string, RestrictionRow>();
  if (planRows.length > 0) {
    // Supabase tra toi da 1000 dong/lan — phai lay theo trang
    type PriceRow = {
      rate_plan_id: string; date: string; price: number;
      min_stay: number | null; max_stay: number | null;
      stop_sell: boolean | null; cta: boolean | null; ctd: boolean | null;
    };
    const priceRes = await fetchAllPages((from, to) => client
      .from("rate_prices")
      .select("*")
      .in("rate_plan_id", planRows.map((p) => p.id))
      .order("rate_plan_id").order("date")
      .range(from, to));
    if (priceRes.error) throw new Error((priceRes.error as { message: string }).message);
    const priceRows = (priceRes.data ?? []) as PriceRow[];
    for (const pr of priceRows) {
      const plan = planObjs.find((x) => x.id === pr.rate_plan_id);
      if (!plan) continue;
      // Gia NULL = dong chi co han che, khong khoa gia — khong dua vao overrides / plan.prices.
      // Gia co ma sai (0/am/NaN) van giu nguyen de AUDIT1269 dong ban dung
      // dem do, khong am tham roi ve gia goc de ban tiep.
      if (pr.price != null) {
        const storedPrice = Number(pr.price);
        if (plan.derivedFromId) overrides[`${pr.rate_plan_id}|${pr.date}`] = storedPrice;
        else plan.prices[pr.date] = storedPrice;
      }
      rowMap.set(`${pr.rate_plan_id}|${pr.date}`, {
        minStay: pr.min_stay,
        maxStay: pr.max_stay,
        stopSell: !!pr.stop_sell,
        cta: !!pr.cta,
        ctd: !!pr.ctd,
      });
    }
  }
  // Gia goc theo giai doan (Base Rate) — dung khi goi goc khong co gia sua tay.
  const basePeriods: BaseRatePeriod[] = (baseRes.data ?? []).map((r) => ({
    id: r.id, roomTypeId: r.room_type_id, from: r.from_date, to: r.to_date, price: Number(r.price),
  }));
  const channexTypeId = new Map(types.map((t) => [t.id, t.channex_id as string]));
  const channexPlanId = new Map(
    planRows.filter((p) => p.channex_id).map((p) => [p.id, p.channex_id as string])
  );

  // CHANPART2: sua 1 o gia/han che chi tinh goi do (+ goi suy ra tu no),
  // khong tinh lai moi loai phong + moi goi cua ngay do (7 muc thay vi 1).
  const scopedPlanIds = scope?.ratePlanIds ? new Set(scope.ratePlanIds) : null;
  if (scopedPlanIds) {
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of planRows) {
        if (p.derived_from_id && scopedPlanIds.has(p.derived_from_id) && !scopedPlanIds.has(p.id)) {
          scopedPlanIds.add(p.id); grew = true;
        }
      }
    }
  }
  const scopedTypeIds = scope?.roomTypeIds ? new Set(scope.roomTypeIds) : null;

  // ----- availability per room type -----
  const availability: AvailabilityValue[] = [];
  for (const t of types) {
    if (scopedPlanIds && !scopedTypeIds) break;
    if (scopedTypeIds && !scopedTypeIds.has(t.id)) continue;
    for (const date of uniqueDates) {
      // Loai tat ban: ton 0. Phong hong (trang thai don phong
      // out_of_order) khong dem vao ton, giong nhu block theo ngay.
      const sellable =
        typeActive.get(t.id) === false
          ? 0
          : rooms.filter(
              (r) =>
                r.room_type_id === t.id &&
                r.housekeeping_status !== "out_of_order" &&
                !roomBlocks.some(
                  (b) => b.room_number === r.number && b.from_date <= date && date <= b.to_date
                )
            ).length;
      let used = 0;
      for (const r of activeRes) {
        if (!(r.check_in <= date && date < r.check_out)) continue;
        const assigned = roomsByRes.get(r.id) ?? [];
        if (assigned.length > 0) {
          used += assigned.filter((n) => typeByRoom.get(n) === t.id).length;
        } else if (r.room_type_id === t.id) used += 1;
      }
      const held = rooms.filter((r) => r.room_type_id === t.id && (holdsRes.data ?? []).some((h: any) => h.status === "active" && new Date(h.expires_at).getTime() > Date.now() && h.room_number === r.number && h.from_date <= date && date <= h.to_date)).length; // REG40FIX-20261216
      availability.push({
        room_type_id: channexTypeId.get(t.id)!,
        date,
        availability: Math.max(0, sellable - held - used),
      });
    }
  }

  // ----- rates & restrictions per OTA plan -----
  // AUDIT1269: gia Channex thuc ban cua goi suy ra tren Channex = gia goi
  // cha tren Channex cong cong thuc, khong phai gia PMS tu tinh tu gia goc
  // (cha sua tay 140 thi con +20% ban 168 du PMS tinh 120). Ca hai gia
  // (PMS + Channex suy ra) deu phai ban duoc moi mo ban.
  const channexEffectivePrice = (planRow: (typeof planRows)[number], date: string, seen = new Set<string>()): number | undefined => {
    if (seen.has(planRow.id)) return undefined;
    seen.add(planRow.id);
    const obj = planObjs.find((x) => x.id === planRow.id);
    if (!obj) return undefined;
    const own = resolvePlanPrice(obj, date, planObjs, overrides, basePeriods, currency);
    const par = planRow.derived_from_id ? planRows.find((x) => x.id === planRow.derived_from_id) : undefined;
    if (!par || !OTA_CHANNELS.includes(par.channel_code) || !par.channex_id) return own;
    const parentPrice = channexEffectivePrice(par, date, seen);
    if (parentPrice === undefined || !Number.isFinite(parentPrice)) return undefined;
    const formula = getFormula(planRow.formula_id ?? undefined);
    return formula ? applyFormula(parentPrice, formula, currency) : parentPrice;
  };
  const restrictions: RestrictionValue[] = [];
  for (const p of planRows) {
    // CHANPART2b: hai lan luu sat nhau (sua gia 1 goi + dong ban 1 loai
    // phong) bi gom chung 1 luot — phai lay goi cua CA HAI pham vi,
    // khong thi dong ban cua cac goi con lai khong toi Channex.
    if ((scopedPlanIds || scopedTypeIds) && !scopedPlanIds?.has(p.id) && !scopedTypeIds?.has(p.room_type_id)) continue;
    if (!OTA_CHANNELS.includes(p.channel_code)) continue;
    const channexId = channexPlanId.get(p.id);
    if (!channexId) continue;
    const planObj = planObjs.find((x) => x.id === p.id)!;
    // Channex chi tu suy gia khi goi cha la goi OTA da co tren Channex.
    // Goi suy ra tu gia Website khong co goi cha tren Channex.
    const parent = p.derived_from_id ? planRows.find((x) => x.id === p.derived_from_id) : undefined;
    const channexDerivesPrice = !!parent && OTA_CHANNELS.includes(parent.channel_code) && !!parent.channex_id;
    for (const date of uniqueDates) {
      const v: RestrictionValue = { rate_plan_id: channexId, date };
      // AUDIT1269: tinh gia hieu luc cho MOI goi OTA ke ca goi Channex tu
      // suy gia — gia thieu/sai/duoi san thi dong ban dem do (duoi),
      // khong gui gia sai; ton + restrictions van gui nhu cu. Goi suy ra
      // tren Channex gia dung van khong gui rate (Channex tu suy, giu nguyen
      // payload chung nhan), chi them stop_sell khi gia khong ban duoc.
      const price = resolvePlanPrice(planObj, date, planObjs, overrides, basePeriods, currency);
      const guard = priceGuardByType.get(p.room_type_id);
      const priceOk = priceGuardByType.has(p.room_type_id) &&
        isChannexSellablePrice(price, guard) &&
        isChannexSellablePrice(channexEffectivePrice(p, date), guard);
      if (!channexDerivesPrice && priceOk) {
        v.rate = price.toFixed(2);
      }
      const row = rowMap.get(`${p.id}|${date}`);
      // CHANPART1: luon gui ro min/max ke ca khi da xoa — thieu truong thi
      // Channex giu gia tri cu (max_stay 7 khong bao gio go duoc). 0 = khong gioi han.
      v.min_stay_arrival = row?.minStay ?? 1;
      v.min_stay_through = row?.minStay ?? 1;
      v.max_stay = row?.maxStay ?? 0;
      const blocked = invBlocks.some(
        (b) =>
          b.from_date <= date &&
          date <= b.to_date &&
          b.room_type_id === p.room_type_id &&
          (b.scope === "room_type" ||
            (b.scope === "channel" && b.channel_code === p.channel_code))
      );
      // Luon gui ro trang thai cac cong tac, ke ca false, cho MOI goi
      // + MOI ngay trong dot dong bo: neu thieu truong, Channex giu gia
      // tri cu — viec TAT dong ban (hay go bo lenh dong) se khong bao gio
      // toi duoc Channex, nhat la ngay khong co gia (vd Twin gia goc = 0).
      // Dot dong bo chi gom ngay vua doi (hang doi) hoac cua so dang chon
      // (dong bo tay) nen gui du khong lam tang dang ke so luong.
      v.stop_sell = !!(!priceOk || row?.stopSell || blocked || typeActive.get(p.room_type_id) === false);
      v.closed_to_arrival = !!row?.cta;
      v.closed_to_departure = !!row?.ctd;
      restrictions.push(v);
    }
  }

  return { availability, restrictions };
}
