"use client";
// AUDIT1281-20261226 — buoc 4 webhook theo property; cau truc du ma webhook thieu van sua duoc.
// AUDIT1279-20261225 — chi loai co phong vat ly moi tinh thiet lap; 0 loai/0 phong khong bao du.
// AUDIT1256-20261223 — Thiet lap/mapping Channex can channels.edit (Admin); vai khac chi xem trang thai.
// AUDIT1222-20261221 — gui token dang nhap + hotelId cho route setup; ma tai khoan lay tu toa, bo ma demo.
// CHANPART2-20261219 — goi OTA thieu: gia khoi tao > 0 + ten rieng tung loai phong.
// CHANNEW2 — upsert ma property cho khach san moi; chan tao property trung khi loai phong/goi da co ma Channex ma property bi mat mapping.

// SETUP5 — components/ChannexSetup.tsx (thiet lap Channex ro rang hon)
// Viet lai giao dien thanh 3 buoc co danh so (Khach san -> Loai phong -> Goi gia tung kenh), gom goi theo kenh
// (khong liet ke tung goi theo loai phong nua) va CHI 1 NUT "Tao phan con thieu" chay ca tao cau truc + goi suy ra
// theo dung thu tu. Bo chu "cau truc" / "goi ke thua" kho hieu khoi giao dien; phan xu ly ben trong giu nguyen SETUP4.
// CHANSETUP37 — trang thai goi gia theo kenh hien dung so goi da co ma Channex (vd "Da co 1/2 goi") thay vi bao ca kenh "Chua co" khi chi 1 goi thieu ma.

import { useCallback, useEffect, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { hotelAccountId, sessionAuthHeaders } from "@/lib/current-account"; // AUDIT1222-20261221
import { useParams } from "next/navigation";
import { getFormula } from "@/lib/mock-data";

const OTA_CHANNELS = ["booking_com", "expedia", "airbnb", "agoda"];
const CHANNEL_NAMES: Record<string, string> = {
  booking_com: "Booking.com",
  expedia: "Expedia",
  airbnb: "Airbnb",
  agoda: "Agoda",
};

type TypeRow = {
  id: string; name: string; channexId: string | null;
  maxAdults: number; maxChildren: number; maxInfants: number; roomCount: number;
};
type WebhookStatus = {
  configured: boolean;
  scope: "property" | "global" | null;
  isActive: boolean;
  sendData: boolean;
  missingEvents: string[];
  action?: string;
  error: string | null;
};
type PlanRow = {
  id: string; name: string; channelCode: string; roomTypeId: string;
  channexId: string | null; derived: boolean; mealPlan: string;
  baseOccupancy: number; rate: string;
  parentPmsId: string | null; formulaId: string | null;
};

export default function ChannexSetup() {
  // Khach san lay tu URL khi co, khong thi dung khach san da luu theo tab.
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const canEdit = useHotelPermissions(HOTEL_ID).can("channels.edit");
  const [loading, setLoading] = useState(true);
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [types, setTypes] = useState<TypeRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  // Bang tra kenh theo id goi (gom ca goi Website) — de biet goi suy ra ke tu goi nao. Danh sach `plans` chi co goi OTA
  // nen khong dung no de tim goi goc Website duoc (SETUP3 bi loi o day: tim khong thay -> mac dinh la goi ke thua).
  const [planChannelById, setPlanChannelById] = useState<Record<string, string>>({});
  const [hotelPayload, setHotelPayload] = useState<Record<string, string>>({});
  const [hotelName, setHotelName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [webhook, setWebhook] = useState<WebhookStatus | null>(null);
  const [webhookError, setWebhookError] = useState("");

  const loadWebhook = useCallback(async (pid: string | null) => {
    if (!pid) { setWebhook(null); setWebhookError(""); return; }
    try {
      const res = await fetch(`/api/channex/webhook-config?hotelId=${encodeURIComponent(HOTEL_ID)}`, {
        headers: { ...(await sessionAuthHeaders()) },
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Không kiểm tra được webhook của tòa này.");
      setWebhook(data.webhook as WebhookStatus);
      setWebhookError("");
    } catch (e) {
      setWebhook(null);
      setWebhookError(e instanceof Error ? e.message : "Không kiểm tra được webhook của tòa này.");
    }
  }, [HOTEL_ID]);

  const load = useCallback(async () => {
    const [connRes, hotelRes, typesRes, roomsRes, plansRes] = await Promise.all([
      supabase.from("channel_connections").select("*").eq("hotel_id", HOTEL_ID).eq("provider", "channex").single(),
      supabase.from("hotels").select("*").eq("id", HOTEL_ID).single(),
      supabase.from("room_types").select("*").eq("hotel_id", HOTEL_ID),
      supabase.from("rooms").select("room_type_id").eq("hotel_id", HOTEL_ID),
      supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID),
    ]);
    const pid = connRes.data?.external_property_id ?? null;
    setPropertyId(pid);
    await loadWebhook(pid);
    if (hotelRes.data) {
      const h = hotelRes.data;
      setHotelName(h.name);
      const profile = (h.profile ?? {}) as Record<string, string>;
      setHotelPayload({
        title: h.name,
        currency: h.currency ?? "VND",
        email: profile.email ?? "",
        phone: profile.phone ?? "",
        country: "VN",
        city: h.city ?? "",
        address: h.address ?? "",
        timezone: h.timezone ?? "Asia/Ho_Chi_Minh",
        propertyType: "hotel",
        latitude: h.latitude != null ? String(h.latitude) : "",
        longitude: h.longitude != null ? String(h.longitude) : "",
      });
    }
    const counts = new Map<string, number>();
    for (const r of roomsRes.data ?? []) counts.set(r.room_type_id, (counts.get(r.room_type_id) ?? 0) + 1);
    setTypes((typesRes.data ?? []).map((t) => ({
      id: t.id, name: t.name, channexId: t.channex_id ?? null,
      maxAdults: t.max_adults ?? 2, maxChildren: t.max_children ?? 0, maxInfants: t.max_infants ?? 0,
      roomCount: counts.get(t.id) ?? 0,
    })));
    const otaPlans = (plansRes.data ?? []).filter((p) => OTA_CHANNELS.includes(p.channel_code));
    const chById: Record<string, string> = {};
    for (const p of plansRes.data ?? []) chById[p.id] = p.channel_code;
    setPlanChannelById(chById);
    // Gia goc khi tao goi tren Channex: gia cua NGAY HOM NAY THAT — hom nay chua co gia thi lay gia gan nhat sau do,
    // khong co gia tuong lai thi lay gia gan nhat truoc do (truoc day lay gia ngay mau 2026-10-21 — sai khi ngay do khong phai ngay hien tai).
    const today = (() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    })();
    const priceByPlan = new Map<string, number>();
    if (otaPlans.length > 0) {
      // Lay theo trang (Supabase tra toi da 1000 dong/lan), sap theo ngay tang dan.
      let priceRows: { rate_plan_id: string; date: string; price: number }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data: page } = await supabase
          .from("rate_prices").select("rate_plan_id, date, price")
          .in("rate_plan_id", otaPlans.map((p) => p.id))
          .order("rate_plan_id").order("date")
          .range(from, from + 999);
        priceRows = [...priceRows, ...(page ?? [])];
        if (!page || page.length < 1000) break;
      }
      const byPlan = new Map<string, { date: string; price: number }[]>();
      for (const pr of priceRows) {
        const list = byPlan.get(pr.rate_plan_id) ?? [];
        list.push({ date: pr.date, price: pr.price });
        byPlan.set(pr.rate_plan_id, list);
      }
      for (const [planId, list] of byPlan) {
        const future = list.find((r) => r.date >= today);
        priceByPlan.set(planId, (future ?? list[list.length - 1]).price);
      }
    }
    setPlans(otaPlans.map((p) => ({
      id: p.id, name: p.name, channelCode: p.channel_code, roomTypeId: p.room_type_id,
      channexId: p.channex_id ?? null, derived: !!p.derived_from_id,
      mealPlan: p.meal_plan ?? "none", baseOccupancy: p.base_occupancy ?? 2,
      rate: (priceByPlan.get(p.id) ?? 0).toFixed(2),
      parentPmsId: p.derived_from_id ?? null, formulaId: p.formula_id ?? null,
    })));
    setLoading(false);
  }, [HOTEL_ID, loadWebhook]);

  useEffect(() => { load(); }, [load]);

  const sellableTypes = types.filter((t) => t.roomCount > 0);
  const zeroRoomTypes = types.filter((t) => t.roomCount === 0);
  const sellableTypeIds = new Set(sellableTypes.map((t) => t.id));
  const missingTypes = sellableTypes.filter((t) => !t.channexId);
  // Gói chuan OTA suy ra tu gia Website thi tao tren Channex dang DOC LAP (PMS tu tinh gia roi gui len),
  // khong phai gói ke thua — vi Channex khong suy gia tu gói Website duoc (gói Website khong phai gói OTA tren Channex).
  // Chi gói suy ra tu gói OTA (vd gói khong hoan huy suy ra tu gói linh hoat cung kenh) moi la gói ke thua.
  const parentChannelOf = (p: PlanRow) => (p.parentPmsId ? planChannelById[p.parentPmsId] : undefined);
  const isWebsiteDerived = (p: PlanRow) => {
    if (!p.derived) return false;
    const pc = parentChannelOf(p);
    return pc !== undefined && !OTA_CHANNELS.includes(pc);
  };
  const missingPlans = plans.filter((p) => {
    if (!sellableTypeIds.has(p.roomTypeId)) return false;
    if (p.channexId) return false;
    if (!p.derived) return true;
    return isWebsiteDerived(p);
  });
  const derivedMissing = plans.filter((p) => sellableTypeIds.has(p.roomTypeId) && p.derived && !p.channexId && !isWebsiteDerived(p));
  // CHANPART1: loai phong moi chua co goi PMS cua kenh nao thi Channex cung
  // khong co goi do — phai tao goi PMS truoc, khong chi tao phan da co.
  const missingPmsPlanCount = sellableTypes.reduce((n, ty) => n + OTA_CHANNELS.filter((code) => !plans.some((pl) => pl.channelCode === code && pl.roomTypeId === ty.id)).length, 0);
  const structureNothingToDo = !!propertyId && sellableTypes.length > 0 && missingTypes.length === 0 && missingPlans.length === 0 && derivedMissing.length === 0 && missingPmsPlanCount === 0;
  const nothingToDo = structureNothingToDo && webhook?.configured === true;
  const orphanMapping = !propertyId && (types.some((t) => !!t.channexId) || plans.some((p) => !!p.channexId));

  // CHANPART1: tao goi chuan PMS con thieu (moi loai phong x 4 kenh OTA),
  // ke thua gia goc Website + % kenh dang dung (chua co thi ke thua nguyen gia).
  // Chi chay khi bam nut thiet lap; khong tao ket noi kenh OTA nao.
  async function ensurePmsOtaPlans(): Promise<{ newPlans: PlanRow[]; errors: string[] }> {
    if (!canEdit) return { newPlans: [], errors: ["Thiết lập Channex cần quyền nối kênh (Admin)."] };
    const errors: string[] = [];
    const newPlans: PlanRow[] = [];
    const { data: fresh } = await supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID);
    const rows = fresh ?? [];
    const { data: baseRows } = await supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID);
    const seedRateFor = (ty: TypeRow, code: string) => {
      const base = (baseRows ?? []).find((b) => b.room_type_id === ty.id && Number(b.price) > 0);
      if (base) return Number(base.price).toFixed(2);
      const sibling = plans.find((pl) => pl.channelCode === code && Number(pl.rate) > 0);
      if (sibling) return sibling.rate;
      return hotelPayload.currency === "VND" ? "500000.00" : "100.00";
    };
    // AUDIT1222: ma tai khoan that cua toa (bo ma demo ghi thang).
    const needsPlanInsert = sellableTypes.some((ty) =>
      !rows.some((r) => r.channel_code === "website" && r.room_type_id === ty.id) ||
      OTA_CHANNELS.some((code) => !rows.some((r) => r.channel_code === code && r.room_type_id === ty.id)));
    const accountId = needsPlanInsert ? await hotelAccountId(HOTEL_ID) : null;
    if (needsPlanInsert && !accountId) {
      return { newPlans, errors: ["Không đọc được tài khoản của khách sạn nên chưa tạo gói giá còn thiếu. Đăng nhập lại rồi thử lại."] };
    }
    const websiteByType = new Map<string, string>();
    for (const ty of sellableTypes) {
      const web = rows.find((r) => r.channel_code === "website" && r.room_type_id === ty.id);
      if (web) { websiteByType.set(ty.id, web.id); continue; }
      const id = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const { error } = await supabase.from("rate_plans").insert({
        id, hotel_id: HOTEL_ID, account_id: accountId,
        room_type_id: ty.id, channel_code: "website", name: "Website",
        cancellation_policy: "flexible", meal_plan: "room_only", policy_id: null,
        derived_from_id: null, formula_id: null,
      });
      if (error) errors.push(`Gói Website ${ty.name}: ${error.message}`);
      else websiteByType.set(ty.id, id);
    }
    for (const ty of sellableTypes) {
      for (const code of OTA_CHANNELS) {
        if (rows.some((r) => r.channel_code === code && r.room_type_id === ty.id)) continue;
        const webId = websiteByType.get(ty.id);
        if (!webId) continue;
        const formulaId = rows.find((r) => r.channel_code === code && r.formula_id)?.formula_id ?? null;
        const id = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const { error } = await supabase.from("rate_plans").insert({
          id, hotel_id: HOTEL_ID, account_id: accountId,
          room_type_id: ty.id, channel_code: code, name: `${CHANNEL_NAMES[code]} - ${ty.name}`,
          cancellation_policy: "flexible", meal_plan: "room_only", policy_id: null,
          derived_from_id: webId, formula_id: formulaId,
        });
        if (error) { errors.push(`Gói ${CHANNEL_NAMES[code]} ${ty.name}: ${error.message}`); continue; }
        newPlans.push({
          id, name: `${CHANNEL_NAMES[code]} - ${ty.name}`, channelCode: code, roomTypeId: ty.id,
          channexId: null, derived: true, mealPlan: "room_only", baseOccupancy: Math.max(1, ty.maxAdults),
          rate: seedRateFor(ty, code), parentPmsId: webId, formulaId,
        });
      }
    }
    return { newPlans, errors };
  }

  // Buoc A — tao khach san (neu chua co) + loai phong + goi chuan con thieu tren Channex.
  // Tra ve ten cac muc da tao, loi (neu co) va ma khach san hieu luc (moi tao hoac da co).
  async function runSetupCore(extraPlans: PlanRow[] = []): Promise<{ created: string[]; errors: string[]; propertyId: string | null }> {
    if (!canEdit) return { created: [], errors: ["Thiết lập Channex cần quyền nối kênh (Admin)."], propertyId: null };
    const allMissingPlans = [...missingPlans, ...extraPlans];
    if (propertyId && missingTypes.length === 0 && allMissingPlans.length === 0) {
      return { created: [], errors: [], propertyId };
    }
    const created: string[] = [];
    // AUDIT1222: chua co property thi se tao moi tren Channex roi luu ma
    // ve PMS — doc ma tai khoan truoc, doc khong duoc thi dung lai de
    // khong tao property mo coi khong luu duoc ma.
    const accountId = propertyId ? null : await hotelAccountId(HOTEL_ID);
    if (!propertyId && !accountId) {
      return { created, errors: ["Không đọc được tài khoản của khách sạn nên chưa tạo trên Channex. Đăng nhập lại rồi thử lại."], propertyId };
    }
    const res = await fetch("/api/channex/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await sessionAuthHeaders()) },
      body: JSON.stringify({
        hotelId: HOTEL_ID,
        propertyId,
        property: hotelPayload,
        // Gui kem ma Channex cua loai phong DA CO — dot chay them khong con loai phong nao thieu
        // nen may chu khong biet goi gia moi thuoc loai phong nao va bao loi neu khong gui kem.
        roomTypeMap: Object.fromEntries(
          types.filter((t) => t.channexId).map((t) => [t.id, t.channexId as string])
        ),
        roomTypes: missingTypes.map((t) => ({
          pmsId: t.id, title: t.name, countOfRooms: Math.max(t.roomCount, 1),
          occAdults: t.maxAdults, occChildren: t.maxChildren, occInfants: t.maxInfants,
        })),
        ratePlans: allMissingPlans.map((p) => ({
          pmsId: p.id, pmsRoomTypeId: p.roomTypeId,
          title: p.name.includes(types.find((t) => t.id === p.roomTypeId)?.name ?? "\0") ? p.name : `${p.name} - ${types.find((t) => t.id === p.roomTypeId)?.name ?? p.roomTypeId}`,
          mealType: p.mealPlan, occupancy: Math.max(1, p.baseOccupancy),
          rate: Number(p.rate) > 0 ? p.rate : (hotelPayload.currency === "VND" ? "500000.00" : "100.00"),
        })),
      }),
    });
    const data = await res.json();
    if (!data.ok) return { created, errors: [data.error ?? "Thiết lập thất bại."], propertyId };
    let effPropertyId = propertyId;
    if (data.propertyId && data.propertyId !== propertyId) {
      effPropertyId = data.propertyId;
      const { error: connError } = await supabase.from("channel_connections").upsert({
        id: `conn-${HOTEL_ID}-channex`,
        hotel_id: HOTEL_ID,
        account_id: accountId ?? (await hotelAccountId(HOTEL_ID)),
        provider: "channex",
        environment: data.env ?? "staging",
        external_property_id: data.propertyId,
        status: "connected",
      }, { onConflict: "id" });
      if (connError) return { created, errors: [`Đã tạo property trên Channex nhưng chưa lưu được mã property vào PMS: ${connError.message}`], propertyId: effPropertyId };
      created.push(`Khách sạn ${hotelName || HOTEL_ID}`);
    }
    for (const [pmsId, cid] of Object.entries(data.roomTypeIds ?? {})) {
      await supabase.from("room_types").update({ channex_id: cid }).eq("id", pmsId);
      const t = types.find((x) => x.id === pmsId);
      if (t) created.push(`Loại phòng ${t.name}`);
    }
    for (const [pmsId, cid] of Object.entries(data.ratePlanIds ?? {})) {
      await supabase.from("rate_plans").update({ channex_id: cid }).eq("id", pmsId);
      const p = [...plans, ...extraPlans].find((x) => x.id === pmsId);
      if (p) created.push(`Gói giá ${CHANNEL_NAMES[p.channelCode] ?? p.name}`);
    }
    return { created, errors: data.errors ?? [], propertyId: effPropertyId };
  }

  // Buoc B — tao goi suy ra tu goi OTA (vd goi khong hoan huy) con thieu.
  // Doc lai goi + loai phong moi nhat tu DB (state cu chua cap nhat sau buoc A) de biet dung goi goc da co ma Channex.
  async function runDerivedCore(effPropertyId: string | null): Promise<{ created: string[]; errors: string[] }> {
    if (!canEdit) return { created: [], errors: ["Thiết lập Channex cần quyền nối kênh (Admin)."] };
    const created: string[] = [];
    const errors: string[] = [];
    if (!effPropertyId) return { created, errors };
    const [plansRes, typesRes] = await Promise.all([
      supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID),
      supabase.from("room_types").select("id, channex_id").eq("hotel_id", HOTEL_ID),
    ]);
    const freshPlans = plansRes.data ?? [];
    const freshTypes = new Map((typesRes.data ?? []).map((t) => [t.id, t.channex_id as string | null]));
    const chById: Record<string, string> = {};
    for (const p of freshPlans) chById[p.id] = p.channel_code;
    const missing = freshPlans.filter((p) => {
      if (!p.derived_from_id || p.channex_id) return false;
      const pc = chById[p.derived_from_id];
      return pc !== undefined && OTA_CHANNELS.includes(pc);
    });
    if (missing.length === 0) return { created, errors };
    const payloadPlans = [];
    for (const p of missing) {
      const parent = freshPlans.find((x) => x.id === p.derived_from_id);
      const typeChannexId = freshTypes.get(p.room_type_id) ?? null;
      // Tinh quy tac dan xuat tu cong thuc (bat ky % nao cung duoc) thay vi tra bang co dinh — bang cu thieu f-plus12/14/15/16/18.
      const formula = p.formula_id ? getFormula(p.formula_id) : undefined;
      const rule: [string, string] | undefined = formula
        ? formula.kind === "percent"
          ? [formula.value >= 0 ? "increase_by_percent" : "decrease_by_percent", String(Math.abs(formula.value))]
          : ["increase_by_amount", String(formula.value)]
        : undefined;
      if (!parent?.channex_id || !typeChannexId || !rule) {
        errors.push(`Gói ${p.name}: chưa tạo được vì thiếu gói gốc hoặc loại phòng trên Channex.`);
        continue;
      }
      payloadPlans.push({
        pmsId: p.id, title: p.name, mealType: p.meal_plan ?? "none", occupancy: p.base_occupancy ?? 2,
        roomTypeChannexId: typeChannexId, parentChannexId: parent.channex_id, rule,
      });
    }
    if (payloadPlans.length === 0) return { created, errors };
    const res = await fetch("/api/channex/setup-derived", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await sessionAuthHeaders()) },
      body: JSON.stringify({ hotelId: HOTEL_ID, propertyId: effPropertyId, plans: payloadPlans }),
    });
    const data = await res.json();
    if (!data.ok) return { created, errors: [...errors, data.error ?? "Tạo gói giá suy ra thất bại."] };
    for (const [pmsId, cid] of Object.entries(data.ratePlanIds ?? {})) {
      await supabase.from("rate_plans").update({ channex_id: cid }).eq("id", pmsId);
      const p = freshPlans.find((x) => x.id === pmsId);
      if (p) created.push(`Gói giá ${CHANNEL_NAMES[p.channel_code] ?? p.name}`);
    }
    errors.push(...(data.errors ?? []));
    return { created, errors };
  }

  // Nut duy nhat: chay buoc A (khach san + loai phong + goi chuan) roi buoc B (goi suy ra tu goi OTA),
  // xong tai lai trang thai va bao 1 cau duy nhat bang tieng Viet doi thuong.
  async function runAllMissing() {
    if (!canEdit) { setErrors(["Thiết lập/mapping Channex cần quyền nối kênh (Admin)."]); return; }
    if (busy) return;
    setBusy(true);
    setMsg("");
    setErrors([]);
    const allCreated: string[] = [];
    const allErrors: string[] = [];
    const ensured = await ensurePmsOtaPlans(); // CHANPART1
    allErrors.push(...ensured.errors);
    const setup = await runSetupCore(ensured.newPlans);
    allCreated.push(...setup.created);
    allErrors.push(...setup.errors);
    if (setup.propertyId) {
      const derived = await runDerivedCore(setup.propertyId);
      allCreated.push(...derived.created);
      allErrors.push(...derived.errors);
      // AUDIT1281: ke ca cau truc da du, van kiem tra/bat webhook cua dung
      // property. Day la cho sua cac toa da tao truoc khi co buoc nay.
      try {
        const res = await fetch("/api/channex/webhook-config", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await sessionAuthHeaders()) },
          body: JSON.stringify({ hotelId: HOTEL_ID }),
        });
        const data = await res.json().catch(() => null);
        const wh = data?.webhook as WebhookStatus | undefined;
        if (wh) setWebhook(wh);
        if (!res.ok || !wh?.configured) {
          allErrors.push(`Nhận đơn tự động chưa bật cho tòa này: ${wh?.error ?? data?.error ?? "webhook chưa đúng cấu hình."}`);
        } else if (wh.action === "created" || wh.action === "updated") {
          allCreated.push("Nhận đơn tự động cho đơn mới/sửa/hủy");
        }
      } catch (e) {
        allErrors.push(`Nhận đơn tự động chưa bật cho tòa này: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    await load();
    window.dispatchEvent(new Event("channex-setup-complete"));
    setBusy(false);
    setErrors(allErrors);
    if (allCreated.length > 0 && allErrors.length === 0) {
      setMsg(`Đã tạo xong trên Channex: ${allCreated.join(", ")}.`);
    } else if (allCreated.length > 0) {
      setMsg(`Đã tạo được một phần: ${allCreated.join(", ")} — còn lỗi ở dưới, xem rồi báo tôi.`);
    } else if (allErrors.length === 0) {
      setMsg("Đã đủ cấu trúc và nhận đơn tự động cho tòa này.");
    } else {
      setMsg("Chưa tạo được mục còn thiếu — xem lỗi ở dưới.");
    }
  }

  const stepNum = (n: number) => (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-white">{n}</span>
  );
  const statusText = (done: boolean, note?: string) => (
    <span className={done ? "font-medium text-success" : "text-muted"}>{done ? "✓ Đã có" : note ?? "○ Chưa có"}</span>
  );

  return (
    <div className="cb-card mt-5 p-5">
      <h2 className="font-bold text-ink">Thiết lập Channex — {hotelName || HOTEL_ID}</h2>
      <p className="mt-1 text-sm text-muted">
        Để gửi giá và tồn phòng lên các kênh, Channex cần có 3 thứ theo thứ tự dưới đây. Mục nào còn thiếu thì bấm nút ở cuối để tạo.
        Gói Website và Lễ tân chỉ bán trong PMS, không gửi lên Channex.
      </p>
      {loading ? (
        <p className="mt-3 text-sm text-muted">Đang tải trạng thái...</p>
      ) : (
        <>
          <div className="mt-4">
            <div className="flex items-center gap-2">
              {stepNum(1)}
              <span className="font-semibold text-ink">Khách sạn</span>
              <span className="ml-auto text-sm">{statusText(!!propertyId)}</span>
            </div>
            <p className="mt-1 pl-8 text-xs text-muted">Channex cần biết khách sạn của anh trước — {hotelName || HOTEL_ID}.</p>
          </div>
          <div className="mt-4">
            <div className="flex items-center gap-2">
              {stepNum(2)}
              <span className="font-semibold text-ink">Loại phòng</span>
            </div>
            <p className="mt-1 pl-8 text-xs text-muted">Mỗi loại phòng cần có trên Channex thì mới gửi được tồn phòng.</p>
            <ul className="mt-2 space-y-1.5 pl-8">
              {types.map((t) => (
                <li key={t.id} className="flex items-center justify-between rounded-lg bg-primary-soft px-3 py-1.5 text-sm">
                  <span className="text-ink">{t.name} ({t.roomCount} phòng)</span>
                  {t.roomCount === 0 ? <span className="font-medium text-warning">○ Chưa có phòng — chưa đưa lên Channex</span> : statusText(!!t.channexId)}
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-4">
            <div className="flex items-center gap-2">
              {stepNum(3)}
              <span className="font-semibold text-ink">Gói giá từng kênh</span>
            </div>
            <p className="mt-1 pl-8 text-xs text-muted">Mỗi kênh cần 1 gói giá trên Channex thì PMS mới gửi giá lên được. Giá gói này do PMS tự tính từ giá gốc.</p>
            <ul className="mt-2 space-y-1.5 pl-8">
              {OTA_CHANNELS.map((code) => {
                const ps = plans.filter((p) => p.channelCode === code && sellableTypeIds.has(p.roomTypeId));
                const withId = ps.filter((p) => !!p.channexId).length;
                const done = ps.length > 0 && withId === ps.length;
                const note = ps.length < sellableTypes.length
                  ? `○ Còn thiếu gói cho ${sellableTypes.length - ps.length} loại phòng — bấm nút dưới để tạo`
                  : ps.length === 0
                  ? "○ Chưa có gói giá — nhập giá ở Lịch giá trước"
                  : withId > 0 && withId < ps.length
                    ? `○ Đã có ${withId}/${ps.length} gói — còn ${ps.length - withId} gói chưa có mã Channex`
                    : undefined;
                return (
                  <li key={code} className="flex items-center justify-between rounded-lg bg-primary-soft px-3 py-1.5 text-sm">
                    <span className="text-ink">{CHANNEL_NAMES[code]}</span>
                    {statusText(done, note)}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="mt-4">
            <div className="flex items-center gap-2">
              {stepNum(4)}
              <span className="font-semibold text-ink">Nhận đơn tự động</span>
              <span className="ml-auto text-sm">
                {!propertyId ? statusText(false, "○ Chưa có khách sạn trên Channex")
                  : webhook?.configured ? statusText(true, webhook.scope === "global" ? "✓ Đã có (toàn tài khoản)" : "✓ Đã có (riêng tòa này)")
                  : statusText(false, "○ Chưa bật cho tòa này")}
              </span>
            </div>
            <p className="mt-1 pl-8 text-xs text-muted">
              Channex phải gọi PMS khi có đơn mới, đơn sửa và đơn hủy của đúng tòa này. Có khóa bí mật trên máy chủ thôi chưa đủ nếu tòa chưa được gắn webhook.
              {webhookError ? ` ${webhookError}` : webhook?.error ? ` ${webhook.error}` : ""}
            </p>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button
              onClick={runAllMissing}
              disabled={!canEdit || (busy || nothingToDo || orphanMapping || sellableTypes.length === 0)}
              className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-60"
            >
              {busy ? "Đang tạo trên Channex..." : nothingToDo ? "Đã thiết lập đủ" : sellableTypes.length === 0 ? "Chưa có loại phòng có phòng để thiết lập" : structureNothingToDo ? "Bật nhận đơn tự động cho tòa này" : "Tạo phần còn thiếu trên Channex"}
            </button>
            {nothingToDo && <span className="text-sm text-success">Đã đủ cho {sellableTypes.length} loại có phòng — giá/tồn gửi lên và đơn mới/sửa/hủy tự về PMS.</span>}
            {zeroRoomTypes.length > 0 && <span className="text-sm text-warning">{zeroRoomTypes.length} loại chưa có phòng ({zeroRoomTypes.map((t) => t.name).join(", ")}) chưa đưa lên Channex.</span>}
            {orphanMapping && <span className="text-sm text-danger">Loại phòng/gói giá đã có mã Channex nhưng PMS chưa nhớ mã property. Không bấm tạo nữa để tránh sinh property trùng; cần gắn lại đúng property cũ.</span>}
          </div>
          {msg && <p className="mt-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{msg}</p>}
          {errors.length > 0 && (
            <div className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {errors.map((e, i) => <p key={i}>{e}</p>)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
