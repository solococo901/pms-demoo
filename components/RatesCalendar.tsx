// AUDIT1278-20261225 — san/0 chan cung; tran + lech >30% hoi xac nhan o o gia/cap nhat nhanh/%/tao goi.
"use client";
// AUDIT1269-20261224 — bo trang thai/nut day Channex gay hieu nham (tu xep hang); doi % xep hang 550 ngay; chan gia <=0/duoi san, tren tran/lech >30% xac nhan moi duong sua gia; ra soat/xoa gia sua tay; lich su gia co nguoi lam tu audit_logs.
// AUDIT1257-20261223 — vai chi xem gia (Ke toan/FO): o gia/o ton khong con cursor-pointer+hover nhu bam duoc roi im lang; banner chi-xem + bam vao toast giai thich quyen can co.
// AUDIT1257-20261223 — FO Supervisor: han che tren o da co gia giu nguyen gia thi duoc; doi/xoa gia can rates.edit.
// AUDIT1256-20261223 — Lich gia: sua gia rates.edit, %/tao goi rates.plans, dong ban/han che availability.stop_sell, day Channex channels.sync.
// AUDIT1222-20261221 — xoa gia 1 o giu han che (price=NULL), khong xoa ca dong rate_prices.
// STOPSYN1-20261219 — dong theo goi (rate_prices.stop_sell) va dong theo kenh (inventory_blocks) hien/mo dong bo: tab theo kenh + Cap nhat nhanh + popover deu tinh ca 2, mo ban go ca 2 (dong ca loai phong thi tach giu cac kenh con lai).
// CHANPART2-20261219 — max-stay 0/trong = bo gioi han, delta dung goi da sua.
// NOMINUS2-20261217 — thu nhap dau tru o gia/so dem thi o do + khoa luu toi khi xoa trong o.
// REG40FIX-20261216 — % kenh <=-100 bi chan, nhan am dung, ton thua ro rang.
// SPLITFIX1 — loader phan trang ORDER BY on dinh + map split fields.
// RATES19 — components/RatesCalendar.tsx (Lich gia kieu ezCloud)
// RATEWEB1 — kenh mac dinh la Website (truoc la Agoda/Airbnb con sot tu luc test).
// Bo nut tab 'Lich phong' khoi thanh tab (chi con 2 tab xem gia); Lich phong van vao duoc tu menu + nut tren thanh tren.
// 2 tab: Ban phong theo kenh | Ban phong theo loai phong (mac dinh).
// Moi loai phong chi 2 dong (Phong trong + Gia ban); ten loai phong om 2 dong (rowspan).
// Gia goc = gia Website; gia kenh suy ra theo %, sua tay duoc tung o (override, ▲ den).
// RATEDEL37 — nut "Xoa gia rieng" dong bo storedPrices ngay (het hien gia cu den khi tai lai trang) + giu han che khi xoa gia (ngay co han che thi ghi price = NULL thay vi xoa dong); ap dung ca cho nut xoa gia o tab Gia (de trong o gia roi luu).

import { useEffect, useMemo, useRef, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import {
  CHANNELS,
  CHANNEL_FORMULA,
  TODAY,
  applyFormula,
  getFormula,
  getHotelData,
  inventoryBlockOn,
  resolvePlanPrice,
  roomBlockOn,
  type BaseRatePeriod,
  type InventoryBlock,
  type RatePlan,
  type Reservation,
  type Room,
  type RoomBlock,
  type RoomHold,
  type RoomType,
} from "@/lib/mock-data";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { writeAuditLog } from "@/lib/audit-log";
import { currentHotelId } from "@/lib/current-hotel";
import { useParams } from "next/navigation";
import { queueChannexDates, rangeDates } from "@/lib/channex-outbox";
import { availabilityBreakdown, type AvailabilityBreakdown } from "@/lib/booking-rules"; // REG40FIX-20261216
import { DatePicker, DateRangePicker } from "@/components/DatePicker";
import { IconEdit, IconZap } from "@/components/icons";
import { NEGATIVE_MONEY_ERROR, isNegativeMoneyText, moneyInputText, unsignedIntegerText, useMinusAttempt } from "@/lib/money-input"; // NOMINUS2-20261217
import ConfirmDialog from "@/components/ConfirmDialog"; // AUDIT1269-20261224
import { PRICE_DEVIATION_CONFIRM_PCT, PRICE_HORIZON_DAYS, horizonDates, needsPriceDeviationConfirm, priceCeilingWarning, priceDeviationPct, priceSafetyError } from "@/lib/pricing-safety"; // AUDIT1269-20261224

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

// ---------- date helpers ----------
const DAY_MS = 86_400_000;
const toTime = (d: string) => new Date(d + "T00:00:00Z").getTime();
const toISO = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => toISO(toTime(d) + n * DAY_MS);
const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const dayParts = (d: string) => {
  const date = new Date(d + "T00:00:00");
  return { wd: WEEKDAYS[date.getDay()], label: `${date.getDate()}/${date.getMonth() + 1}`, dow: date.getDay() };
};
const fmtPrice = (n: number, currency = "VND") => currency.toUpperCase() === "VND" ? Math.round(n).toLocaleString("vi-VN") : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); // CURR3-20261218
const signedPct = (pct: number) => `${pct > 0 ? "+" : ""}${pct}%`; // REG40FIX-20261216
const markupErrorText = (pct: number) => !Number.isFinite(pct) ? "Nhập % là số." : pct <= -100 ? "% phải lớn hơn -100% (nếu không giá kênh sẽ bằng 0 hoặc âm)." : "";

// CURR1-20261218: VND nguyen, USD 456.23.
const parsePriceInput = (raw: string, currency = "VND") => moneyInputText(raw, currency);
const WINDOW = 14;

type Restriction = { stopSell?: boolean; minStay?: number; maxStay?: number; cta?: boolean; ctd?: boolean };
type CellKey = string; // `${planId}|${date}`
const keyOf = (planId: string, date: string): CellKey => `${planId}|${date}`;
type MainTab = "byType" | "byChannel";
// AUDIT1269-20261224: 1 nhom gia sua tay lien tuc cung goi + cung gia de ra soat/xoa.
type OverrideGroup = { key: string; planId: string; channelCode: string; roomTypeId: string; planName: string; from: string; to: string; dates: string[]; price: number; autoMin?: number; autoMax?: number };
type PriceHistoryEntry = { id: string; time: string; actor: string; text: string };

const inputCls = "rounded-lg border border-line px-2 py-2 text-ink outline-none focus:border-primary";
const WEEKEND_DAYS: number[] = getHotelData("cityhouse-mark").config?.weekendDays ?? [0, 6];

export default function RatesCalendar() {
  // Khach san lay tu URL; neu khong thi dung khach san da luu theo tab.
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canRatesEdit = perms.can("rates.edit");
  const canPlans = perms.can("rates.plans");
  const canStopSell = perms.can("availability.stop_sell");
  const canBlock = perms.can("availability.block");

  const [mainTab, setMainTab] = useState<MainTab>("byType");
  const [typeFilter, setTypeFilter] = useState<string | null>(null); // null = tat ca loai phong
  const [policyFilter, setPolicyFilter] = useState<string>("all");
  const [selectedChannel, setSelectedChannel] = useState<string>("website");
  const [showAvailRow, setShowAvailRow] = useState(true);
  const [showHint, setShowHint] = useState(true);
  // Kênh đang xem của từng loại phòng ở tab "Bán phòng theo kênh" (mỗi dòng 1 dropdown riêng).
  const [channelByType, setChannelByType] = useState<Record<string, string>>({});
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(new Set());
  const [startDate, setStartDate] = useState<string>(TODAY);
  const [todayStr, setTodayStr] = useState<string>(TODAY);

  const [plans, setPlans] = useState<RatePlan[]>([]);
  const [roomTypesDb, setRoomTypesDb] = useState<RoomType[]>([]);
  const [restrictions, setRestrictions] = useState<Record<CellKey, Restriction>>({});
  const [overrides, setOverrides] = useState<Record<CellKey, number>>({}); // gia sua tay cua goi suy ra
  const [storedPrices, setStoredPrices] = useState<Record<CellKey, number | null>>({}); // gia goc luu trong rate_prices (null = dong chi co han che, khong khoa gia)
  const [basePeriods, setBasePeriods] = useState<BaseRatePeriod[]>([]); // giai doan gia goc (Base Rate)
  const [invBlocks, setInvBlocks] = useState<InventoryBlock[]>([]); // stop-sell cap kenh & loai phong
  // Bat dau RONG — khong dung du lieu mau lam nen (lo #31).
  const [roomsDb, setRoomsDb] = useState<Room[]>([]);
  const [reservationsDb, setReservationsDb] = useState<Reservation[]>([]);
  const [roomBlocksDb, setRoomBlocksDb] = useState<RoomBlock[]>([]);
  const [holdsDb, setHoldsDb] = useState<RoomHold[]>([]); // REG40FIX-20261216
  const [loading, setLoading] = useState(true);
  // FIN1 — tien te doc tu hotels.currency (khong gan cung "VND").
  const [currency, setCurrency] = useState("VND");
  const fmt = (n: number) => fmtPrice(n, currency); // CURR3-20261218
  // AUDIT1269-20261224: xac nhan lech gia + ra soat gia sua tay + lich su gia co nguoi lam.
  const [deviationConfirm, setDeviationConfirm] = useState<{ message: string } | null>(null);
  const deviationResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const [showOverrides, setShowOverrides] = useState(false);
  const [deletingOverride, setDeletingOverride] = useState<string | null>(null);
  const [historyDb, setHistoryDb] = useState<PriceHistoryEntry[] | null>(null); // null = chua doc duoc audit_logs -> dung lich su phien
  const [historyLoading, setHistoryLoading] = useState(false);
  const [sessionActor, setSessionActor] = useState("Bạn (phiên này)");
  const [dbError, setDbError] = useState("");

  // Sua gia truc tiep trong o.
  const [editing, setEditing] = useState<{ planId: string; date: string } | null>(null);
  const [editValue, setEditValue] = useState("");
  const [editError, setEditError] = useState("");
  // Bang sua nhanh han che cua 1 o (hien dang popover gan o do).
  const [popCell, setPopCell] = useState<{ planId: string; date: string; x: number; y: number } | null>(null);
  const [popRestrError, setPopRestrError] = useState(""); // NOMINUS2-20261217
  const [popInvalidField, setPopInvalidField] = useState<"minStay" | "maxStay" | null>(null);

  // Popup Cap nhat nhanh (mo khi bam 1 o gia).
  const [quick, setQuick] = useState<{ planId: string; date: string } | null>(null);
  const [quKind, setQuKind] = useState<"price" | "stop_sell" | "min_stay">("price");
  const [quFrom, setQuFrom] = useState("");
  const [quTo, setQuTo] = useState("");
  const [quPrice, setQuPrice] = useState("");
  // Dang go trong o gia thi hien so tho (khong chen dau ngan cach) de go duoc gia thap phan; roi khoi o moi hien dang 1.050.000.
  const [quPriceFocus, setQuPriceFocus] = useState(false);
  const [quStopSell, setQuStopSell] = useState<"on" | "off" | "keep">("keep");
  const [quMinStay, setQuMinStay] = useState("1");
  const [quError, setQuError] = useState("");
  const [quSaving, setQuSaving] = useState(false);
  const cellMinus = useMinusAttempt(); // NOMINUS2-20261217: o gia sua truc tiep
  const quickMinus = useMinusAttempt(); // NOMINUS2-20261217: popup Cap nhat nhanh (gia + so dem)
  const popMinus = useMinusAttempt(); // NOMINUS2-20261217: popover han che min/max stay
  // % markup kenh + % tao gia kenh duoc am: khong gan hook vao 2 o do.
  // Popup doi % cong them cua kenh (RATES12): kenh nao dang doi, % hien tai, gia tri dang go, trang thai luu/loi.
  const [markup, setMarkup] = useState<{ channelCode: string; currentPct: number } | null>(null);
  const [markupDraft, setMarkupDraft] = useState("");
  const [markupSaving, setMarkupSaving] = useState(false);
  const [markupError, setMarkupError] = useState("");
  // Man hinh tao gia cho kenh (RATES14, theo layout moi): kenh + loai phong chua co goi gia thi mo panel 1 buoc
  // (kenh, loai phong, suy ra tu gia goc, % cong them, xem truoc bang tien that) thay vi tu dong tao khi bam o.
  const [creator, setCreator] = useState<{ channelCode: string; roomTypeId: string; date: string } | null>(null);
  const [creatorPct, setCreatorPct] = useState("");
  const [creatorSaving, setCreatorSaving] = useState(false);
  const [creatorError, setCreatorError] = useState("");


  // Phan hoi sau khi luu: thong bao dung chung (co nut Hoan tac) + o vua sua sang xanh + nhat ky thay doi.
  const { showToast } = useToast();
  // AUDIT1257-20261223: chi xem gia = khong sua gia VA khong dong ban/han che.
  const pricingReadOnly = !perms.loading && !canRatesEdit && !canStopSell;
  const explainPricingReadOnly = () =>
    showToast("Vai của bạn chỉ xem giá ở tòa này. Sửa giá cần Quản lý tòa/Admin (rates.edit); đóng bán/hạn chế cần FO Supervisor trở lên — nhờ người có quyền sửa giúp.", "error");
  const explainPlansReadOnly = () =>
    showToast("Vai của bạn chỉ xem giá ở tòa này. Tạo gói/đổi % kênh cần Quản lý tòa/Admin (rates.plans).", "error");
  const [justSaved, setJustSaved] = useState<Set<string>>(new Set());
  const [changeLog, setChangeLog] = useState<{ time: string; actor: string; text: string }[]>([]);
  const [showLog, setShowLog] = useState(false);
  const [showLegend, setShowLegend] = useState(false);

  // Cua so Dong ban cap kenh & cap loai phong.
  const [invOpen, setInvOpen] = useState(false);
  const [ibScope, setIbScope] = useState<"channel" | "room_type">("channel");
  const [ibChannel, setIbChannel] = useState<string>("website");
  const [ibType, setIbType] = useState<string>("deluxe");
  const [ibFrom, setIbFrom] = useState(TODAY);
  const [ibTo, setIbTo] = useState(addDays(TODAY, 2));
  const [ibReason, setIbReason] = useState("");

  // Chong tao trung goi chuan khi bam nhanh 2 o cung kenh + loai.
  const ensuringRef = useRef<Set<string>>(new Set());

  const days = useMemo(() => Array.from({ length: WINDOW }, (_, i) => addDays(startDate, i)), [startDate]);

  // Ngay hom nay that, tinh sau khi mount de khong lech ngay.
  useEffect(() => {
    const d = new Date();
    const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    setTodayStr(s);
    setStartDate(s);
  }, []);

  // AUDIT1269-20261224: ten nguoi dang dang nhap (cho lich su phien khi khong doc duoc audit_logs).
  useEffect(() => {
    (async () => {
      const { data } = await supabase.auth.getUser();
      const user = data.user;
      if (!user) return;
      const { data: profile } = await supabase.from("user_profiles").select("display_name").eq("user_id", user.id).maybeSingle();
      setSessionActor(profile?.display_name ?? user.email ?? "Bạn (phiên này)");
    })();
  }, []);

  // AUDIT1269-20261224: lich su gia lay tu audit_logs (price_updated) de hien nguoi lam;
  // doc loi (vd vai khong co quyen doc nhat ky) thi giu historyDb = null -> hien lich su phien nay.
  async function loadPriceHistory() {
    setHistoryLoading(true);
    const { data, error } = await supabase
      .from("audit_logs")
      .select("id, actor_name, summary, created_at")
      .eq("hotel_id", HOTEL_ID)
      .eq("action", "price_updated")
      .order("created_at", { ascending: false })
      .limit(50);
    setHistoryLoading(false);
    if (error) { setHistoryDb(null); return; }
    setHistoryDb((data ?? []).map((l: any) => {
      const d = new Date(l.created_at);
      const time = Number.isNaN(d.getTime()) ? String(l.created_at ?? "") : d.toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
      return { id: String(l.id), time, actor: l.actor_name ?? "—", text: l.summary ?? "" };
    }));
  }
  useEffect(() => { void loadPriceHistory(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ton = phong ban duoc tru don dang giu (phong hong tru, phong tam dong khong tru).
  const availabilityByType = useMemo(() => {
    const map: Record<string, AvailabilityBreakdown[]> = {};
    const data = { rooms: roomsDb, reservations: reservationsDb, blocks: roomBlocksDb, invBlocks, holds: holdsDb };
    for (const t of roomTypesDb) map[t.id] = days.map((day) => availabilityBreakdown(data, t.id, day));
    return map;
  }, [days, roomsDb, reservationsDb, roomBlocksDb, roomTypesDb, invBlocks, holdsDb]);
  const roomsLeftByType = useMemo(() => Object.fromEntries(Object.entries(availabilityByType).map(([id, rows]) => [id, rows.map((x) => x.left)])), [availabilityByType]);
  const availabilityTitle = (x?: AvailabilityBreakdown) => x ? `Bán được ${x.sellable} · đã gán ${x.assignedUsed} · chưa gán ${x.unassignedUsed}${x.held ? ` · giữ phòng ${x.held}` : ""}${x.overbooked ? ` · THỪA ${x.overbooked} đơn (đơn chưa gán vẫn giữ tồn; Channex nhận tồn 0, bán thêm bị chặn)` : ""}` : undefined;

  function logChange(text: string) {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    setChangeLog((prev) => [{ time, actor: sessionActor, text }, ...prev].slice(0, 20));
  }

  // AUDIT1269-20261224: hop xac nhan lech gia dung chung moi duong sua gia (tra ve Promise de cho nguoi dung quyet).
  function askDeviationConfirm(message: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      deviationResolveRef.current?.(false);
      deviationResolveRef.current = resolve;
      setDeviationConfirm({ message });
    });
  }
  function answerDeviation(ok: boolean) {
    const resolve = deviationResolveRef.current;
    deviationResolveRef.current = null;
    setDeviationConfirm(null);
    resolve?.(ok);
  }

  function flashSaved(keys: string[]) {
    setJustSaved(new Set(keys));
    setTimeout(() => setJustSaved(new Set()), 4000);
  }

  // ---------- Supabase: load plans + daily prices on mount ----------
  useEffect(() => {
    (async () => {
      setLoading(true);
      const [typesRes, plansRes, pricesRes, roomsRes, resRes, rrRes, blocksRes, invRes, baseRes, hotelRes, holdsRes] = await Promise.all([
        supabase.from("room_types").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID),
        fetchAllPages((from, to) => supabase.from("rate_prices").select("*").order("rate_plan_id").order("date").range(from, to)),
        supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID),
        fetchAllPages((from, to) => supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("reservation_rooms").select("reservation_id, room_number").order("reservation_id").order("room_number").range(from, to)),
        fetchAllPages((from, to) => supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("hotels").select("currency").eq("id", HOTEL_ID).maybeSingle(),
        fetchAllPages((from, to) => supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
      ]);
      if (!hotelRes.error && hotelRes.data?.currency) setCurrency(hotelRes.data.currency as string);
      const loadErr = plansRes.error ?? pricesRes.error ?? roomsRes.error ?? resRes.error ?? rrRes.error ?? blocksRes.error ?? invRes.error ?? baseRes.error ?? holdsRes.error;
      if (loadErr) {
        setDbError((loadErr as { message?: string }).message ?? "Không đọc được dữ liệu");
        setLoading(false);
        return;
      }
      if ((typesRes.data ?? []).length > 0) {
        const loaded: RoomType[] = (typesRes.data ?? []).map((t) => ({
          id: t.id, code: t.code ?? undefined, name: t.name,
          maxOccupancy: t.max_occupancy, maxAdults: t.max_adults,
          maxChildren: t.max_children, maxInfants: t.max_infants,
          bedConfig: t.bed_config ?? "", sizeM2: t.size_sqm ?? undefined,
          priceFloor: t.min_price ?? undefined, priceCeiling: t.max_price ?? undefined,
          active: t.active,
        }));
        setRoomTypesDb(loaded);
        // Loai phong mac dinh "deluxe" la id mau, khong co trong DB that:
        // o chon hien loai dau tien nhung gia tri gui di van la "deluxe"
        // (loi khoa ngoai) — dong bo lai theo loai dau tien vua tai.
        setIbType((cur) => (loaded.some((t) => t.id === cur) ? cur : loaded[0].id));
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
      const allPriceRows = pricesRes.data ?? [];
      // Gia goc theo giai doan (Base Rate): nap vao plan.prices cua goi Website
      // truoc, roi cac dong rate_prices (gia sua tay / override) ghi de len tren.
      // Nhu vay moi cho doc plan.prices[date] deu thay gia hieu luc (ghi de thang gia goc).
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

      // ---------- availability inputs from the database ----------
      setRoomsDb(
        (roomsRes.data ?? []).map((r) => ({
          number: r.number,
          roomTypeId: r.room_type_id,
          housekeepingStatus: r.housekeeping_status,
        }))
      );
      const roomsMap = new Map<string, string[]>();
      for (const row of rrRes.data ?? []) {
        const list = roomsMap.get(row.reservation_id) ?? [];
        list.push(row.room_number);
        roomsMap.set(row.reservation_id, list);
      }
      setReservationsDb(
        (resRes.data ?? []).map((r) => ({
          id: r.id,
          guestName: r.guest_name,
          guestPhone: r.guest_phone ?? "",
          channelCode: r.channel_code,
          paymentCollector: r.payment_collector,
          roomNumbers: roomsMap.get(r.id) ?? [],
          roomTypeId: r.room_type_id,
          ratePlanId: r.rate_plan_id ?? "",
          checkIn: r.check_in,
          checkOut: r.check_out,
          guests: (r.adults ?? 0) + (r.children ?? 0),
          adults: r.adults,
          children: r.children,
          totalAmount: r.total_amount,
          groupId: r.group_id ?? undefined,
          isLongStay: r.is_long_stay ?? undefined,
          splitStayId: r.split_stay_id ?? undefined,
          splitIndex: r.split_index ?? undefined,
          channexBookingId: r.channex_booking_id ?? undefined,
          paidAmount: r.paid_amount,
          status: r.status,
          createdAt: String(r.booked_at).slice(0, 10),
          note: r.note ?? undefined,
        }))
      );
      setRoomBlocksDb(
        (blocksRes.data ?? []).map((b) => ({
          id: b.id,
          roomNumber: b.room_number,
          from: b.from_date,
          to: b.to_date,
          kind: b.kind,
          reason: b.reason ?? "",
        }))
      );
      setHoldsDb((holdsRes.data ?? []).map((h: any) => ({ id: h.id, roomNumber: h.room_number, from: h.from_date, to: h.to_date, guestName: h.guest_name ?? "", guestPhone: h.guest_phone ?? "", reason: h.reason ?? "", expiresAt: h.expires_at, status: h.status }))); // REG40FIX-20261216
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
      setLoading(false);
    })();
  }, []);

  // Gia goc theo giai doan cho 1 loai phong vao 1 ngay (khong co giai doan thi undefined).
  const baseRatePrice = (roomTypeId: string, date: string): number | undefined => {
    const bp = basePeriods.find((x) => x.roomTypeId === roomTypeId && x.from <= date && date <= x.to);
    return bp ? bp.price : undefined;
  };

  // Gia hien thi cua 1 o: goi goc lay gia sua tay (neu co), khong co thi gia goc
  // theo giai doan + % cua chinh goi do (neu co); goi suy ra tinh tu gia goc
  // (+ cong thuc), gia sua tay thang. (Goi goc khong doc thang plan.prices vi
  // plan.prices da nap san gia goc theo giai doan — doc thang se bo qua %.)
  function priceForCell(plan: RatePlan, date: string): number | undefined {
    if (!plan.derivedFromId) {
      const stored = storedPrices[keyOf(plan.id, date)];
      if (stored !== undefined && stored !== null) return stored;
      const base = baseRatePrice(plan.roomTypeId, date);
      if (base === undefined) return undefined;
      const f = getFormula(plan.formulaId);
      return f ? applyFormula(base, f, currency) : base;
    }
    return resolvePlanPrice(plan, date, plans, overrides, basePeriods, currency);
  }

  // AUDIT1269-20261224: gia tu tinh (khong sua tay) cua 1 goi/ngay — dung chung cho dau ▲, popup va man ra soat.
  function autoPriceForPlan(plan: RatePlan, date: string): number | undefined {
    if (plan.derivedFromId) return resolvePlanPrice(plan, date, plans, {}, basePeriods, currency);
    const base = baseRatePrice(plan.roomTypeId, date);
    if (base === undefined) return undefined;
    const f = getFormula(plan.formulaId);
    return f ? applyFormula(base, f, currency) : base;
  }
  // Gia sua tay: goi suy ra co dong override; goi goc co gia da luu khac gia tu tinh.
  function isManualOverride(plan: RatePlan, date: string): boolean {
    if (plan.derivedFromId) return overrides[keyOf(plan.id, date)] !== undefined;
    const stored = storedPrices[keyOf(plan.id, date)];
    return stored !== undefined && stored !== null && stored !== autoPriceForPlan(plan, date);
  }

  // AUDIT1269-20261224: khoang gia an toan (san chan cung, tran canh bao) cua loai phong + thong bao chan de hieu.
  function guardForType(roomTypeId: string) {
    const t = roomTypesDb.find((x) => x.id === roomTypeId);
    return { min: t?.priceFloor, max: t?.priceCeiling };
  }
  function safetyMessage(price: number, roomTypeId: string): string | null {
    const guard = guardForType(roomTypeId);
    const err = priceSafetyError(price, guard);
    if (!err) return null;
    if (!Number.isFinite(price) || price <= 0) return err;
    const typeName = roomTypesDb.find((t) => t.id === roomTypeId)?.name ?? roomTypeId;
    return `Giá ${fmt(price)} ${currency} thấp hơn giá sàn ${fmt(guard.min ?? price)} ${currency} của ${typeName} — không lưu được. Muốn bán rẻ hơn hãy chỉnh giá sàn ở trang Giá gốc trước.`;
  }
  function ceilingMessage(price: number, roomTypeId: string): string | null {
    const guard = guardForType(roomTypeId);
    if (!priceCeilingWarning(price, guard)) return null;
    const typeName = roomTypesDb.find((t) => t.id === roomTypeId)?.name ?? roomTypeId;
    return `Giá ${fmt(price)} ${currency} cao hơn giá trần ${fmt(guard.max ?? price)} ${currency} của ${typeName}. Đây có thể là giá lễ/Tết chủ đích — vẫn lưu giá này?`;
  }
  // Kiem tra gia kenh theo % moi tren tron 550 ngay toi: chan <=0/duoi san, tren tran canh bao,
  // lech hon nguong so voi gia hien tai (o sua tay giu nguyen, khong tinh) thi can xac nhan.
  // extraRoomTypeId: loai phong sap tao goi moi (chua co goi) — so lech voi gia goc.
  function validateChannelPct(channelCode: string, pct: number, extraRoomTypeId?: string): { error: string | null; deviation: string | null } {
    const chName = CHANNELS.find((c) => c.code === channelCode)?.name ?? channelCode;
    const formulaId = pct > 0 ? `f-plus${pct}` : pct < 0 ? `f-minus${-pct}` : undefined;
    const dates = horizonDates(todayStr);
    const targets: { plan: RatePlan; hypo: RatePlan; isNew: boolean }[] = roomTypesDb
      .map((t) => standardPlanFor(channelCode, t.id))
      .filter((x): x is RatePlan => !!x && !!x.derivedFromId)
      .map((plan) => ({ plan, hypo: { ...plan, formulaId }, isNew: false }));
    if (extraRoomTypeId && !targets.some((x) => x.plan.roomTypeId === extraRoomTypeId)) {
      const hypo: RatePlan = { id: "__new_plan__", channelCode, roomTypeId: extraRoomTypeId, name: chName, cancellationPolicy: "flexible", mealPlan: "room_only", prices: {}, derivedFromId: "__base__", formulaId };
      targets.push({ plan: hypo, hypo, isNew: true });
    }
    let devCount = 0;
    let ceilingCount = 0;
    let ceilingWorst: { typeName: string; date: string; newPrice: number; max: number } | null = null;
    let worst: { pct: number; typeName: string; date: string; oldPrice: number; newPrice: number } | null = null;
    for (const { plan, hypo, isNew } of targets) {
      const typeName = roomTypesDb.find((t) => t.id === plan.roomTypeId)?.name ?? plan.roomTypeId;
      for (const date of dates) {
        if (!isNew && overrides[keyOf(plan.id, date)] !== undefined) continue; // gia sua tay khong doi theo %
        const newPrice = resolvePlanPrice(hypo, date, plans, {}, basePeriods, currency);
        if (newPrice === undefined) continue;
        const err = safetyMessage(newPrice, plan.roomTypeId);
        if (err) return { error: `${typeName} ngày ${date.split("-").reverse().join("/")}: giá ${chName} theo % mới là ${fmt(newPrice)} ${currency}. ${err}`, deviation: null };
        const guard = guardForType(plan.roomTypeId);
        if (priceCeilingWarning(newPrice, guard)) {
          ceilingCount++;
          if (!ceilingWorst || newPrice > ceilingWorst.newPrice) ceilingWorst = { typeName, date, newPrice, max: guard.max ?? newPrice };
        }
        const oldPrice = isNew ? baseRatePrice(plan.roomTypeId, date) : priceForCell(plan, date);
        if (oldPrice !== undefined && needsPriceDeviationConfirm(oldPrice, newPrice)) {
          devCount++;
          const d = priceDeviationPct(oldPrice, newPrice) ?? 0;
          if (!worst || d > worst.pct) worst = { pct: d, typeName, date, oldPrice, newPrice };
        }
      }
    }
    const warnings: string[] = [];
    if (worst) warnings.push(`Giá ${chName} sẽ lệch hơn ${PRICE_DEVIATION_CONFIRM_PCT}% so với ${extraRoomTypeId && targets.some((x) => x.isNew) ? "giá hiện tại/giá gốc" : "giá hiện tại"} ở ${devCount} ngày trong ${PRICE_HORIZON_DAYS} ngày tới (lệch nhất ${worst.pct.toFixed(1)}%: ${worst.typeName} ngày ${worst.date.split("-").reverse().join("/")} ${fmt(worst.oldPrice)} → ${fmt(worst.newPrice)} ${currency}).`);
    if (ceilingWorst) warnings.push(`Giá ${chName} sẽ cao hơn giá trần ở ${ceilingCount} ngày (cao nhất: ${ceilingWorst.typeName} ngày ${ceilingWorst.date.split("-").reverse().join("/")} ${fmt(ceilingWorst.newPrice)} ${currency}, giá trần ${fmt(ceilingWorst.max)} ${currency}). Đây có thể là giá lễ/Tết chủ đích.`);
    const deviation = warnings.length ? `${warnings.join("\n")}\nVẫn áp dụng % này?` : null;
    return { error: null, deviation };
  }

  // AUDIT1269-20261224: toan bo gia sua tay (goi suy ra: overrides; goi goc: gia da luu khac gia goc
  // theo giai doan) gom theo khoang ngay lien tuc cung gia de ra soat/xoa, ke ca ngay ngoai khung dang xem.
  const overrideGroups = useMemo<OverrideGroup[]>(() => {
    const cells: { plan: RatePlan; date: string; price: number }[] = [];
    const baseOn = (roomTypeId: string, date: string) => basePeriods.find((x) => x.roomTypeId === roomTypeId && x.from <= date && date <= x.to)?.price;
    for (const plan of plans) {
      if (plan.derivedFromId) {
        for (const [k, price] of Object.entries(overrides)) {
          const [pid, date] = k.split("|");
          if (pid === plan.id && date) cells.push({ plan, date, price });
        }
      } else {
        for (const [k, price] of Object.entries(storedPrices)) {
          if (price === null) continue;
          const [pid, date] = k.split("|");
          if (pid !== plan.id || !date) continue;
          const base = baseOn(plan.roomTypeId, date);
          const f = getFormula(plan.formulaId);
          const auto = base === undefined ? undefined : f ? applyFormula(base, f, currency) : base;
          if (price === auto) continue;
          cells.push({ plan, date, price });
        }
      }
    }
    cells.sort((a, b) => a.plan.channelCode.localeCompare(b.plan.channelCode) || a.plan.roomTypeId.localeCompare(b.plan.roomTypeId) || a.plan.id.localeCompare(b.plan.id) || a.date.localeCompare(b.date));
    const groups: OverrideGroup[] = [];
    for (const cell of cells) {
      const last = groups[groups.length - 1];
      if (last && last.planId === cell.plan.id && last.price === cell.price && addDays(last.to, 1) === cell.date) {
        last.to = cell.date;
        last.dates.push(cell.date);
      } else {
        groups.push({ key: `${cell.plan.id}|${cell.date}|${cell.price}`, planId: cell.plan.id, channelCode: cell.plan.channelCode, roomTypeId: cell.plan.roomTypeId, planName: cell.plan.publicName ?? cell.plan.name, from: cell.date, to: cell.date, dates: [cell.date], price: cell.price });
      }
    }
    for (const g of groups) {
      const plan = plans.find((x) => x.id === g.planId);
      const autos = g.dates
        .map((d) => {
          if (!plan) return undefined;
          if (plan.derivedFromId) return resolvePlanPrice(plan, d, plans, {}, basePeriods, currency);
          const base = baseOn(g.roomTypeId, d);
          if (base === undefined) return undefined;
          const f = getFormula(plan.formulaId);
          return f ? applyFormula(base, f, currency) : base;
        })
        .filter((v): v is number => v !== undefined);
      if (autos.length > 0) { g.autoMin = Math.min(...autos); g.autoMax = Math.max(...autos); }
    }
    return groups;
  }, [plans, overrides, storedPrices, basePeriods, currency]);
  const overrideCellCount = overrideGroups.reduce((sum, g) => sum + g.dates.length, 0);

  // Ten hien thi cho log gia: ten loai phong + ten kenh + ngay dd/MM/yyyy.
  function priceLogLabel(plan: RatePlan, date: string) {
    return {
      chName: CHANNELS.find((c) => c.code === plan.channelCode)?.name ?? plan.channelCode,
      typeName: roomTypesDb.find((t) => t.id === plan.roomTypeId)?.name ?? plan.roomTypeId,
      dateShort: date.split("-").reverse().join("/"),
    };
  }

  // ---------- Supabase: save one cell (price + restrictions) ----------
  async function persistCell(planId: string, date: string, price: number | null, restr?: Restriction): Promise<boolean> {
    // AUDIT1257: chi chan khi GIA THAY DOI; sua han che giu nguyen gia da
    // luu thi FO Supervisor (stop_sell) lam duoc, khong im lang that bai.
    if (!canRatesEdit && price !== (storedPrices[keyOf(planId, date)] ?? null)) return false;
    if (restr && Object.keys(restr).length > 0 && !canStopSell) return false;
    const r = restr ?? restrictions[keyOf(planId, date)] ?? {};
    // NOMINUS2-20261217 + AUDIT1269-20261224: chan cuoi truoc khi ghi DB + xep hang Channex.
    // Chi chan gia khi gia THAY DOI: sua han che giu nguyen gia da luu van duoc (AUDIT1257).
    const planForGuard = plans.find((x) => x.id === planId);
    const priceSafety = price !== null && price !== (storedPrices[keyOf(planId, date)] ?? null) && planForGuard ? safetyMessage(price, planForGuard.roomTypeId) : null;
    if (priceSafety || (r.minStay !== undefined && r.minStay < 1) || (r.maxStay !== undefined && r.maxStay < 1) || (r.minStay !== undefined && r.maxStay !== undefined && r.maxStay < r.minStay)) {
      setDbError(priceSafety ?? "Không lưu được: số đêm tối thiểu/tối đa phải từ 1 trở lên và tối đa không nhỏ hơn tối thiểu.");
      return false;
    }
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
    if (error) {
      setDbError("Lưu giá không thành công: " + error.message);
      return false;
    }
    setStoredPrices((prev) => ({ ...prev, [keyOf(planId, date)]: price }));
    queueChannexDates([date], HOTEL_ID, { ratePlanIds: [planId] });
    return true;
  }

  async function setPrice(planId: string, date: string, price: number): Promise<boolean> { // CURR2-20261218
    if (!canRatesEdit) return false;
    const plan = plans.find((p) => p.id === planId);
    if (!plan) return false;
    // AUDIT1269-20261224: chan <=0/duoi san/tren tran truoc khi doi hien thi (ke ca hoan tac ve gia cu vi pham khoang an toan).
    const safety = safetyMessage(price, plan.roomTypeId);
    if (safety) { setDbError(safety); return false; }
    const oldPrice = priceForCell(plan, date);
    // Goi suy ra: gia nhap tay la override — ghi vao bang overrides, khong ghi vao plan.prices.
    if (plan.derivedFromId) setOverrides((prev) => ({ ...prev, [keyOf(planId, date)]: price }));
    else setPlans((prev) => prev.map((p) => (p.id === planId ? { ...p, prices: { ...p.prices, [date]: price } } : p)));
    const saved = await persistCell(planId, date, price);
    if (saved && oldPrice !== price) {
      const { chName, typeName, dateShort } = priceLogLabel(plan, date);
      writeAuditLog({
        hotelId: HOTEL_ID,
        accountId: ACCOUNT_ID,
        action: "price_updated",
        entityType: "rate_price",
        entityId: planId,
        summary: `Đổi giá ${typeName} · ${chName} · ${dateShort}: ${oldPrice !== undefined ? fmt(oldPrice) : "—"} → ${fmt(price)}`,
        details: { planId, date, oldPrice: oldPrice ?? null, newPrice: price, channelCode: plan.channelCode, roomTypeId: plan.roomTypeId },
      });
    }
    return saved;
  }

  function clearPrice(planId: string, date: string) {
    if (!canRatesEdit) return;
    const plan = plans.find((p) => p.id === planId);
    if (!plan) return;
    const oldPrice = priceForCell(plan, date);
    // Goi suy ra: xoa gia sua tay de o ve lai gia suy ra; goi goc: xoa gia luon.
    if (plan.derivedFromId) {
      setOverrides((prev) => {
        const next = { ...prev };
        delete next[keyOf(planId, date)];
        return next;
      });
    } else {
      // Xoa gia sua tay: o ve lai gia goc theo giai doan (neu co), khong de trong.
      const bp = baseRatePrice(plan.roomTypeId, date);
      setPlans((prev) => prev.map((p) => {
        if (p.id !== planId) return p;
        const next = { ...p.prices };
        if (bp !== undefined) next[date] = bp;
        else delete next[date];
        return { ...p, prices: next };
      }));
    }
    // AUDIT1222: o con han che (dong ban/min/max/CTA/CTD) thi chi xoa gia
    // (price = NULL, giu nguyen han che) — xoa ca dong se mat luon han che.
    // Khong han che moi xoa dong nhu cu.
    const r = restrictions[keyOf(planId, date)] ?? {};
    const hasRestriction = !!r.stopSell || r.minStay != null || r.maxStay != null || !!r.cta || !!r.ctd;
    const write = hasRestriction
      ? supabase.from("rate_prices").upsert({
          rate_plan_id: planId, date, price: null,
          min_stay: r.minStay ?? null, max_stay: r.maxStay ?? null,
          stop_sell: !!r.stopSell, cta: !!r.cta, ctd: !!r.ctd,
        })
      : supabase.from("rate_prices").delete().eq("rate_plan_id", planId).eq("date", date);
    write.then(({ error }) => {
      if (error) setDbError("Xoá giá không thành công: " + error.message);
      else {
        queueChannexDates([date], HOTEL_ID, { ratePlanIds: [planId] });
        setStoredPrices((prev) => {
          const next = { ...prev };
          if (hasRestriction) next[keyOf(planId, date)] = null;
          else delete next[keyOf(planId, date)];
          return next;
        });
        if (oldPrice !== undefined) {
          const { chName, typeName, dateShort } = priceLogLabel(plan, date);
          writeAuditLog({
            hotelId: HOTEL_ID,
            accountId: ACCOUNT_ID,
            action: "price_updated",
            entityType: "rate_price",
            entityId: planId,
            summary: `Xoá giá ${typeName} · ${chName} · ${dateShort} (giá cũ ${fmt(oldPrice)})`,
            details: { planId, date, oldPrice, newPrice: null, channelCode: plan.channelCode, roomTypeId: plan.roomTypeId },
          });
        }
      }
    });
  }

  function setRestriction(planId: string, date: string, patch: Restriction) {
    if (!canStopSell) return;
    // NOMINUS2-20261217: so dem am/0 hoac toi da < toi thieu thi khong luu.
    if ((patch.minStay !== undefined && patch.minStay < 1) || (patch.maxStay !== undefined && patch.maxStay < 1)) return;
    const merged = { ...restrictions[keyOf(planId, date)], ...patch };
    if (merged.minStay !== undefined && merged.maxStay !== undefined && merged.maxStay < merged.minStay) return;
    setRestrictions((prev) => ({ ...prev, [keyOf(planId, date)]: merged }));
    const plan = plans.find((p) => p.id === planId);
    if (plan) {
      // Luu han che RIENG, khong khoa gia: giu nguyen gia da luu (neu co),
      // neu chua co dong nao thi ghi price = NULL (gia van tinh theo gia goc + %).
      const k = keyOf(planId, date);
      const storedPrice = storedPrices[k] ?? null;
      setStoredPrices((prev) => ({ ...prev, [k]: storedPrice }));
      persistCell(planId, date, storedPrice, merged);
    }
  }

  // AUDIT1269-20261224: khong con nut day tay — moi thay doi da tu xep hang Channex ngay khi luu
  // (queueChannexDates o tung duong luu), trang thai "chua day" cu gay hieu nham la phai bam them.

  // STOPSYN1-20261219: 2 cap dong ban tach bach nhu Cloudbeds — theo GOI
  // (rate_prices.stop_sell cua goi chuan kenh x loai) va theo KENH
  // (inventory_blocks). Moi cho hien/mo ban phai tinh CA HAI.
  function planStopSellOn(channelCode: string, roomTypeId: string, date: string): boolean {
    const plan = standardPlanFor(channelCode, roomTypeId);
    return !!plan && !!restrictions[keyOf(plan.id, date)]?.stopSell;
  }
  function closedOn(channelCode: string, roomTypeId: string, date: string) {
    return {
      ib: inventoryBlockOn(invBlocks, channelCode, roomTypeId, date),
      plan: planStopSellOn(channelCode, roomTypeId, date),
    };
  }
  // Go dong theo kenh cho dung kenh+loai trong cac ngay da chon (tach block dai).
  // Block "ca loai phong" (moi kenh): phan ngay duoc mo chi mo cho kenh nay,
  // cac kenh con lai van dong bang block theo kenh rieng — khong mo nham kenh khac.
  async function clearInvBlocksFor(channelCode: string, roomTypeId: string, dates: string[]): Promise<boolean> {
    if (!canStopSell) return false;
    const dateSet = new Set(dates);
    const affected = invBlocks.filter(
      (b) => b.roomTypeId === roomTypeId && dates.some((d) => b.from <= d && d <= b.to) && (b.scope === "room_type" || b.channelCode === channelCode),
    );
    if (affected.length === 0) return true;
    let counter = 0;
    const segmentsOf = (list: string[]) => {
      const segs: { from: string; to: string }[] = [];
      for (const d of list) {
        const last = segs[segs.length - 1];
        if (last && addDays(last.to, 1) === d) last.to = d;
        else segs.push({ from: d, to: d });
      }
      return segs;
    };
    const inserts: InventoryBlock[] = [];
    for (const b of affected) {
      const all = rangeDates(b.from, b.to);
      const kept = all.filter((d) => !dateSet.has(d));
      const cleared = all.filter((d) => dateSet.has(d));
      for (const seg of segmentsOf(kept)) {
        inserts.push({ ...b, id: `ib-${Date.now()}-${counter++}`, from: seg.from, to: seg.to });
      }
      if (b.scope === "room_type") {
        for (const seg of segmentsOf(cleared)) {
          for (const c of CHANNELS) {
            if (c.code === channelCode) continue;
            inserts.push({ id: `ib-${Date.now()}-${counter++}`, scope: "channel", channelCode: c.code, roomTypeId, from: seg.from, to: seg.to, reason: b.reason });
          }
        }
      }
    }
    for (const b of affected) {
      const { error } = await supabase.from("inventory_blocks").delete().eq("id", b.id);
      if (error) { setDbError("Mở bán lại (đóng theo kênh) không thành công: " + error.message); return false; }
    }
    for (const b of inserts) {
      const { error } = await supabase.from("inventory_blocks").insert({
        id: b.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        scope: b.scope, channel_code: b.channelCode ?? null, room_type_id: b.roomTypeId,
        from_date: b.from, to_date: b.to, reason: b.reason ?? null,
      });
      if (error) { setDbError("Mở bán lại (tách đóng bán) không thành công: " + error.message); return false; }
    }
    setInvBlocks((prev) => [...prev.filter((b) => !affected.some((a) => a.id === b.id)), ...inserts]);
    queueChannexDates(dates, HOTEL_ID, { roomTypeIds: [roomTypeId] });
    return true;
  }

  async function addInvBlock() {
    if (!canStopSell) return;
    if (!ibFrom || !ibTo || ibTo < ibFrom) return;
    const nb: InventoryBlock = {
      id: `ib-${Date.now()}`,
      scope: ibScope,
      channelCode: ibScope === "channel" ? ibChannel : undefined,
      roomTypeId: ibType,
      from: ibFrom,
      to: ibTo,
      reason: ibReason || undefined,
    };
    const { error } = await supabase.from("inventory_blocks").insert({
      id: nb.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
      scope: nb.scope, channel_code: nb.channelCode ?? null, room_type_id: nb.roomTypeId,
      from_date: nb.from, to_date: nb.to, reason: nb.reason ?? null,
    });
    if (error) { setDbError("Lưu đóng bán không thành công: " + error.message); return; }
    setInvBlocks((prev) => [...prev, nb]);
    queueChannexDates(rangeDates(nb.from, nb.to), HOTEL_ID, { roomTypeIds: [nb.roomTypeId] });
    writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "stop_sell_set", entityType: "inventory_block", entityId: nb.id, summary: `Đóng bán theo kênh ${nb.scope === "channel" ? (CHANNELS.find((c) => c.code === nb.channelCode)?.name ?? nb.channelCode) : "Tất cả kênh"} × ${roomTypesDb.find((t) => t.id === nb.roomTypeId)?.name ?? nb.roomTypeId} · ${nb.from} → ${nb.to}`, details: { scope: nb.scope, channelCode: nb.channelCode ?? null, roomTypeId: nb.roomTypeId, from: nb.from, to: nb.to } }); // STOPSYN1-20261219
    setIbReason("");
  }

  async function removeInvBlock(id: string) {
    if (!canStopSell) return;
    const blk = invBlocks.find((b) => b.id === id);
    const { error } = await supabase.from("inventory_blocks").delete().eq("id", id);
    if (error) { setDbError("Xoá đóng bán không thành công: " + error.message); return; }
    setInvBlocks((prev) => prev.filter((b) => b.id !== id));
    if (blk) {
      queueChannexDates(rangeDates(blk.from, blk.to), HOTEL_ID, { roomTypeIds: [blk.roomTypeId] });
      writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "stop_sell_removed", entityType: "inventory_block", entityId: id, summary: `Mở bán (xoá đóng theo kênh) ${blk.scope === "channel" ? (CHANNELS.find((c) => c.code === blk.channelCode)?.name ?? blk.channelCode) : "Tất cả kênh"} × ${roomTypesDb.find((t) => t.id === blk.roomTypeId)?.name ?? blk.roomTypeId} · ${blk.from} → ${blk.to}`, details: { scope: blk.scope, channelCode: blk.channelCode ?? null, roomTypeId: blk.roomTypeId, from: blk.from, to: blk.to } }); // STOPSYN1-20261219
    }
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

  // Chua co goi chuan thi tao goi chuan (ten kenh, huy linh hoat, chi phong) roi moi ghi gia.
  // Goi cua kenh OTA / Le tan tao san la goi suy ra tu gia Website (Le tan khong cong them: gia = gia goc).
  async function ensureStandardPlan(channelCode: string, roomTypeId: string, formulaIdOverride?: string | null): Promise<RatePlan | undefined> {
    const existing = standardPlanFor(channelCode, roomTypeId);
    if (existing) return existing;
    if (!canRatesEdit && !canPlans && !canStopSell) return undefined; // AUDIT1256: FO chi xem khong tao goi ngam
    const key = `${channelCode}|${roomTypeId}`;
    if (ensuringRef.current.has(key)) return undefined;
    ensuringRef.current.add(key);
    try {
      const chName = CHANNELS.find((c) => c.code === channelCode)?.name ?? channelCode;
      const id = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      let derivedFromId: string | undefined;
      let formulaId: string | undefined;
      if (channelCode !== "website") {
        const webPlan = await ensureStandardPlan("website", roomTypeId);
        if (!webPlan) return undefined;
        derivedFromId = webPlan.id;
        // Gói moi phai dung % kenh DANG DUNG (tu goi da co), khong phai % mac dinh — neu khong, goi moi se lech % so voi cac goi cu cua cung kenh.
        if (formulaIdOverride !== undefined) {
          formulaId = formulaIdOverride ?? undefined;
        } else {
          const existingCh = plans.find((x) => x.channelCode === channelCode && !!x.derivedFromId);
          formulaId = existingCh?.formulaId ?? CHANNEL_FORMULA[channelCode];
        }
      }
      const { error } = await supabase.from("rate_plans").insert({
        id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        room_type_id: roomTypeId, channel_code: channelCode,
        name: chName, cancellation_policy: "flexible", meal_plan: "room_only", policy_id: null,
        derived_from_id: derivedFromId ?? null, formula_id: formulaId ?? null,
      });
      if (error) {
        setDbError("Tạo gói chuẩn không thành công: " + error.message);
        return undefined;
      }
      const np: RatePlan = {
        id, channelCode, roomTypeId, name: chName,
        cancellationPolicy: "flexible", mealPlan: "room_only", prices: {},
        derivedFromId, formulaId,
      };
      setPlans((prev) => [...prev, np]);
      return np;
    } finally {
      ensuringRef.current.delete(key);
    }
  }

  // ---------- sua gia truc tiep trong o ----------
  async function startEdit(channelCode: string, roomTypeId: string, date: string) {
    if (!canRatesEdit) return;
    const plan = await ensureStandardPlan(channelCode, roomTypeId);
    if (!plan) return;
    const cur = priceForCell(plan, date);
    cellMinus.reset(); // NOMINUS2-20261217: o sua moi, bo co cu
    setEditing({ planId: plan.id, date });
    setEditValue(cur !== undefined ? String(cur) : "");
    setEditError("");
  }

  // Luu o dang sua: bao ro gia cu -> gia moi + nut Hoan tac (tranh bam nham luu sai gia).
  async function commitEdit(moveNext: boolean) { // CURR2-20261218
    if (deviationResolveRef.current) return; // AUDIT1269: dang cho xac nhan lech gia, blur khi bam hop thoai khong kich hoat lai
    if (!canRatesEdit) { setEditing(null); return; }
    if (!editing) return;
    if (cellMinus.minusAttempt) { setEditError(NEGATIVE_MONEY_ERROR); return; } // NOMINUS2-20261217: khong luu so duong sau dau tru
    const plan = plans.find((p) => p.id === editing.planId);
    const raw = editValue.trim();
    const v = parsePriceInput(raw, currency);
    const oldPrice = plan ? priceForCell(plan, editing.date) : undefined;
    const oldHad = plan
      ? plan.derivedFromId
        ? overrides[keyOf(plan.id, editing.date)] !== undefined
        : storedPrices[keyOf(plan.id, editing.date)] !== undefined && storedPrices[keyOf(plan.id, editing.date)] !== null
      : false;
    const chName = plan ? CHANNELS.find((c) => c.code === plan.channelCode)?.name ?? plan.channelCode : "";
    const typeName = plan ? roomTypesDb.find((t) => t.id === plan.roomTypeId)?.name ?? plan.roomTypeId : "";
    const restoreOld = async () => {
      if (!plan) return false;
      const ok = oldHad && oldPrice !== undefined ? await setPrice(plan.id, editing.date, oldPrice) : (clearPrice(plan.id, editing.date), true);
      if (ok) flashSaved([keyOf(plan.id, editing.date)]);
      return ok;
    };
    if (raw === "") {
      if (plan) clearPrice(plan.id, editing.date);
      flashSaved([keyOf(editing.planId, editing.date)]);
      if (!moveNext && plan) {
        showToast(
          `Đã xoá giá ${chName} · ${typeName} · ${editing.date}${oldPrice !== undefined ? ` (giá cũ ${fmt(oldPrice)})` : ""}.`,
          "success",
          () => { void restoreOld().then((ok) => showToast(ok ? "Đã hoàn tác." : "Không hoàn tác được — xem lỗi ở trên.", ok ? "success" : "error")); }
        );
      }
    } else if (isNegativeMoneyText(raw) || !/^\d+(\.\d{1,2})?$/.test(v)) { // CURR1-20261218
      setEditError(isNegativeMoneyText(raw) ? NEGATIVE_MONEY_ERROR : "Chỉ nhập số tiền (không âm)");
      return;
    } else {
      if (plan) {
        // AUDIT1269-20261224: chan <=0/duoi san; tren tran/lech >30% thi hoi xac nhan, huy thi giu o sua.
        const newPrice = Number(v);
        const safety = safetyMessage(newPrice, plan.roomTypeId);
        if (safety) { setEditError(safety); return; }
        const ceiling = ceilingMessage(newPrice, plan.roomTypeId);
        const deviation = oldPrice !== undefined && needsPriceDeviationConfirm(oldPrice, newPrice)
          ? `Giá ${chName} · ${typeName} ngày ${editing.date.split("-").reverse().join("/")} lệch ${(priceDeviationPct(oldPrice, newPrice) ?? 0).toFixed(1)}% so với giá hiện tại (${fmt(oldPrice)} → ${fmt(newPrice)} ${currency}), hơn ngưỡng ${PRICE_DEVIATION_CONFIRM_PCT}%.`
          : null;
        if (ceiling || deviation) {
          const ok = await askDeviationConfirm(`${[ceiling, deviation].filter(Boolean).join("\n")}\nVẫn lưu giá này?`);
          if (!ok) { setEditError("Đã huỷ lưu giá cần xác nhận — giá cũ giữ nguyên."); return; }
        }
        const saved = await setPrice(plan.id, editing.date, newPrice);
        if (!saved) { // CURR2-20261218: khong bao thanh cong gia, giu o sua de luu lai
          setEditError("Lưu giá không thành công — xem lỗi ở trên rồi lưu lại.");
          showToast("Lưu giá không thành công — giá chưa vào database.", "error");
          return;
        }
        flashSaved([keyOf(editing.planId, editing.date)]);
        if (!moveNext) {
          showToast(
            `Đã sửa giá ${chName} · ${typeName} · ${editing.date}: ${oldPrice !== undefined ? fmt(oldPrice) : "—"} → ${fmt(newPrice)}.`,
            "success",
            () => { void restoreOld().then((ok) => showToast(ok ? "Đã hoàn tác." : "Không hoàn tác được — giá cũ ngoài khoảng giá an toàn, xem lỗi ở trên.", ok ? "success" : "error")); }
          );
        }
      }
    }
    if (moveNext && plan) {
      const idx = days.indexOf(editing.date);
      if (idx >= 0 && idx < days.length - 1) {
        const nextDate = days[idx + 1];
        const cur = priceForCell(plan, nextDate);
        setEditing({ planId: plan.id, date: nextDate });
        setEditValue(cur !== undefined ? String(cur) : "");
        setEditError("");
        return;
      }
    }
    setEditing(null);
    setEditError("");
  }

  function cancelEdit() {
    cellMinus.reset(); // NOMINUS2-20261217: huy sua = bo form, gia cu giu nguyen
    setEditing(null);
    setEditError("");
  }

  // ---------- popup Cap nhat nhanh ----------
  async function openQuickUpdate(channelCode: string, roomTypeId: string, date: string) {
    if (!canRatesEdit && !canStopSell) { explainPricingReadOnly(); return; } // AUDIT1257
    const plan = await ensureStandardPlan(channelCode, roomTypeId);
    if (!plan) return;
    const cur = priceForCell(plan, date);
    const r = restrictions[keyOf(plan.id, date)] ?? {};
    quickMinus.reset(); // NOMINUS2-20261217: popup moi, bo co cu
    setQuick({ planId: plan.id, date });
    setQuKind("price");
    setQuFrom(date);
    setQuTo(date);
    setQuPrice(cur !== undefined ? String(cur) : "");
    setQuStopSell("keep");
    setQuMinStay(String(r.minStay ?? 1));
    setQuError("");
  }

  function closeQuickUpdate() {
    setQuick(null);
    setQuError("");
  }

  // Xoá giá riêng trong khoảng ngày đã chọn — về lại giá tự tính (RATES14, theo layout mới).
  // Giong thao tac "xoá trắng ô giá" nhung la nut rieng 1 bam, khong can nhap lai gia.
  async function resetOverrideToDerived() {
    if (!canRatesEdit) return;
    if (!quick || quSaving || quickMinus.minusAttempt) return; // NOMINUS2-20261217
    const plan = plans.find((p) => p.id === quick.planId);
    if (!plan) return;
    const from = quFrom || quick.date;
    const to = quTo || quFrom || quick.date;
    if (to < from) return;
    const dates = rangeDates(from, to);
    const { chName, typeName } = priceLogLabel(plan, from);
    const dShort = (d: string) => d.split("-").reverse().join("/");
    const rangeLabel = from === to ? dShort(from) : `${dShort(from)} → ${dShort(to)}`;
    const backLabel = plan.derivedFromId ? "về giá tự tính" : "về giá gốc";
    setQuSaving(true);
    if (plan.derivedFromId) {
      setOverrides((prev) => {
        const next = { ...prev };
        dates.forEach((d) => { delete next[keyOf(plan.id, d)]; });
        return next;
      });
    } else {
      // Goi goc: xoa gia sua tay, o ve lai gia goc theo giai doan (neu co).
      setPlans((prev) => prev.map((p) => {
        if (p.id !== plan.id) return p;
        const next = { ...p.prices };
        dates.forEach((d) => {
          const bp = baseRatePrice(p.roomTypeId, d);
          if (bp !== undefined) next[d] = bp;
          else delete next[d];
        });
        return { ...p, prices: next };
      }));
    }
    // Dong bo storedPrices ngay (o goi goc doc gia tu day truoc tien — khong xoa thi o van hien gia cu den khi tai lai trang).
    setStoredPrices((prev) => {
      const next = { ...prev };
      dates.forEach((d) => { const rr = restrictions[keyOf(plan.id, d)] ?? {}; if (rr.stopSell || rr.minStay != null || rr.maxStay != null || rr.cta || rr.ctd) next[keyOf(plan.id, d)] = null; else delete next[keyOf(plan.id, d)]; }); // AUDIT1222
      return next;
    });
    // Xoa gia nhung GIU han che: ngay nao co han che thi ghi price = NULL thay vi xoa dong (xoa dong se mat luon han che).
    const cleanDates = dates.filter((d) => {
      const r = restrictions[keyOf(plan.id, d)] ?? {};
      return !r.stopSell && r.minStay == null && r.maxStay == null && !r.cta && !r.ctd;
    });
    const restrDates = dates.filter((d) => !cleanDates.includes(d));
    let dbErr: { message: string } | null = null;
    if (restrDates.length > 0) {
      const rows = restrDates.map((d) => {
        const r = restrictions[keyOf(plan.id, d)] ?? {};
        return { rate_plan_id: plan.id, date: d, price: null, min_stay: r.minStay ?? null, max_stay: r.maxStay ?? null, stop_sell: !!r.stopSell, cta: !!r.cta, ctd: !!r.ctd };
      });
      const res = await supabase.from("rate_prices").upsert(rows);
      if (res.error) dbErr = res.error;
    }
    if (!dbErr && cleanDates.length > 0) {
      const res = await supabase.from("rate_prices").delete().eq("rate_plan_id", plan.id).in("date", cleanDates);
      if (res.error) dbErr = res.error;
    }
    setQuSaving(false);
    if (dbErr) { setDbError("Xoá giá riêng không thành công: " + dbErr.message); return; }
    queueChannexDates(dates, HOTEL_ID, { ratePlanIds: [plan.id] });
    flashSaved(dates.map((d) => keyOf(plan.id, d)));
    writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "price_updated", entityType: "rate_price", entityId: plan.id,
      summary: `Xoá giá riêng ${typeName} · ${chName} · ${rangeLabel} (${dates.length} ngày) — ${backLabel}`,
      details: { planId: plan.id, from, to, days: dates.length, newPrice: null, channelCode: plan.channelCode, roomTypeId: plan.roomTypeId },
    });
    logChange(`Xoá giá riêng ${typeName} · ${chName} · ${rangeLabel} — ${backLabel}`);
    showToast(`Đã xoá giá riêng ${typeName} · ${chName} · ${rangeLabel} — ${backLabel}.`);
    closeQuickUpdate();
  }

  // AUDIT1269-20261224: xoa 1 nhom gia sua tay tu man ra soat — giu nguyen han che tung ngay,
  // xep hang Channex dung goi + dung cac ngay do.
  async function deleteOverrideGroup(group: OverrideGroup) {
    if (!canRatesEdit || deletingOverride) return;
    const plan = plans.find((x) => x.id === group.planId);
    if (!plan) return;
    const { chName, typeName } = priceLogLabel(plan, group.from);
    const dShort = (d: string) => d.split("-").reverse().join("/");
    const rangeLabel = group.from === group.to ? dShort(group.from) : `${dShort(group.from)} → ${dShort(group.to)}`;
    const backLabel = plan.derivedFromId ? "về giá tự tính" : "về giá gốc";
    setDeletingOverride(group.key);
    const cleanDates = group.dates.filter((d) => {
      const r = restrictions[keyOf(plan.id, d)] ?? {};
      return !r.stopSell && r.minStay == null && r.maxStay == null && !r.cta && !r.ctd;
    });
    const restrDates = group.dates.filter((d) => !cleanDates.includes(d));
    let dbErr: { message: string } | null = null;
    if (restrDates.length > 0) {
      const rows = restrDates.map((d) => {
        const r = restrictions[keyOf(plan.id, d)] ?? {};
        return { rate_plan_id: plan.id, date: d, price: null, min_stay: r.minStay ?? null, max_stay: r.maxStay ?? null, stop_sell: !!r.stopSell, cta: !!r.cta, ctd: !!r.ctd };
      });
      const res = await supabase.from("rate_prices").upsert(rows);
      if (res.error) dbErr = res.error;
    }
    if (!dbErr && cleanDates.length > 0) {
      const res = await supabase.from("rate_prices").delete().eq("rate_plan_id", plan.id).in("date", cleanDates);
      if (res.error) dbErr = res.error;
    }
    setDeletingOverride(null);
    if (dbErr) { setDbError("Xoá giá sửa tay không thành công: " + dbErr.message); return; }
    if (plan.derivedFromId) {
      setOverrides((prev) => {
        const next = { ...prev };
        group.dates.forEach((d) => { delete next[keyOf(plan.id, d)]; });
        return next;
      });
    } else {
      setPlans((prev) => prev.map((x) => {
        if (x.id !== plan.id) return x;
        const next = { ...x.prices };
        group.dates.forEach((d) => {
          const bp = baseRatePrice(x.roomTypeId, d);
          if (bp !== undefined) next[d] = bp;
          else delete next[d];
        });
        return { ...x, prices: next };
      }));
    }
    setStoredPrices((prev) => {
      const next = { ...prev };
      group.dates.forEach((d) => {
        const rr = restrictions[keyOf(plan.id, d)] ?? {};
        if (rr.stopSell || rr.minStay != null || rr.maxStay != null || rr.cta || rr.ctd) next[keyOf(plan.id, d)] = null;
        else delete next[keyOf(plan.id, d)];
      });
      return next;
    });
    queueChannexDates(group.dates, HOTEL_ID, { ratePlanIds: [plan.id] });
    flashSaved(group.dates.map((d) => keyOf(plan.id, d)));
    writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "price_updated", entityType: "rate_price", entityId: plan.id,
      summary: `Xoá giá sửa tay ${typeName} · ${chName} · ${rangeLabel} (${group.dates.length} ngày, giá sửa tay ${fmt(group.price)}) — ${backLabel}`,
      details: { planId: plan.id, from: group.from, to: group.to, days: group.dates.length, oldPrice: group.price, newPrice: null, channelCode: plan.channelCode, roomTypeId: plan.roomTypeId },
    });
    logChange(`Xoá giá sửa tay ${typeName} · ${chName} · ${rangeLabel} — ${backLabel}`);
    showToast(`Đã xoá giá sửa tay ${typeName} · ${chName} · ${rangeLabel} — ${backLabel}.`);
  }

  function openMarkup(channelCode: string, currentPct: number) {
    if (!canPlans) { explainPlansReadOnly(); return; } // AUDIT1257
    setMarkup({ channelCode, currentPct });
    setMarkupDraft(String(currentPct));
    setMarkupError("");
  }

  function closeMarkup() {
    setMarkup(null);
    setMarkupError("");
  }

  // % hien tai cua 1 kenh (tu goi da co, khong thi % mac dinh) — de goi moi tao ra dung % kenh dang dung.
  function channelCurrentPct(channelCode: string): number {
    const p = plans.find((x) => x.channelCode === channelCode && !!x.derivedFromId);
    const v = p ? getFormula(p.formulaId)?.value : getFormula(CHANNEL_FORMULA[channelCode])?.value;
    return v ?? 0;
  }

  function openCreator(channelCode: string, roomTypeId: string, date: string) {
    if (!canPlans) { explainPlansReadOnly(); return; } // AUDIT1257
    setCreator({ channelCode, roomTypeId, date });
    setCreatorPct(String(channelCurrentPct(channelCode)));
    setCreatorError("");
  }

  function closeCreator() {
    setCreator(null);
    setCreatorError("");
  }

  // Tao gia cho kenh: neu % doi so voi % kenh hien tai thi doi % ca kenh truoc, roi tao goi voi % do.
  async function applyCreateRate() {
    if (!canPlans) return;
    if (!creator || creatorSaving) return;
    const pct = Number(creatorPct);
    const pctError = markupErrorText(pct);
    if (pctError) { setCreatorError(pctError); return; }
    const chName = CHANNELS.find((c) => c.code === creator.channelCode)?.name ?? creator.channelCode;
    const typeName = roomTypesDb.find((t) => t.id === creator.roomTypeId)?.name ?? creator.roomTypeId;
    // AUDIT1269-20261224: gia kenh sap tao cung phai qua san + xac nhan tran/lech (550 ngay).
    const validation = validateChannelPct(creator.channelCode, pct, creator.roomTypeId);
    if (validation.error) { setCreatorError(validation.error); return; }
    setCreatorSaving(true);
    setCreatorError("");
    if (validation.deviation && !(await askDeviationConfirm(validation.deviation))) {
      setCreatorSaving(false);
      setCreatorError("Đã huỷ tạo giá lệch lớn — chưa tạo gói giá nào.");
      return;
    }
    if (pct !== channelCurrentPct(creator.channelCode)) {
      const ok = await setChannelMarkup(creator.channelCode, pct);
      if (!ok && plans.some((x) => x.channelCode === creator.channelCode && !!x.derivedFromId)) {
        setCreatorSaving(false);
        setCreatorError("Không đổi được % — thử lại sau.");
        return;
      }
    }
    const formulaId = pct > 0 ? `f-plus${pct}` : pct < 0 ? `f-minus${-pct}` : null;
    const plan = await ensureStandardPlan(creator.channelCode, creator.roomTypeId, formulaId);
    setCreatorSaving(false);
    if (!plan) { setCreatorError("Không tạo được giá cho kênh — thử lại sau."); return; }
    const base = standardPlanFor("website", creator.roomTypeId)?.prices[creator.date];
    const preview = base !== undefined ? fmt(applyFormula(base, { id: "pv", name: "", kind: "percent", value: pct }, currency)) : "—";
    // AUDIT1269-20261224: goi moi chua co o nao duoc luu rieng — xep hang tron 550 ngay cho dung goi nay.
    queueChannexDates(horizonDates(todayStr), HOTEL_ID, { ratePlanIds: [plan.id] });
    showToast(`Đã tạo giá ${chName} cho ${typeName} — giá tự tính ${preview}, đang gửi Channex ${PRICE_HORIZON_DAYS} ngày tới.`);
    closeCreator();
  }

  async function applyMarkup() {
    if (!canPlans) return;
    if (!markup || markupSaving) return;
    const v = Number(markupDraft);
    const pctError = markupErrorText(v);
    if (pctError) { setMarkupError(pctError); return; }
    if (v === markup.currentPct) return;
    // AUDIT1269-20261224: chan san/<=0 tren 550 ngay; tren tran/lech >30% thi hoi xac nhan truoc khi doi %.
    const validation = validateChannelPct(markup.channelCode, v);
    if (validation.error) { setMarkupError(validation.error); return; }
    setMarkupSaving(true);
    if (validation.deviation && !(await askDeviationConfirm(validation.deviation))) {
      setMarkupSaving(false);
      setMarkupError("Đã huỷ đổi % lệch lớn — % kênh giữ nguyên.");
      return;
    }
    const ok = await setChannelMarkup(markup.channelCode, v);
    setMarkupSaving(false);
    if (ok) closeMarkup();
    else setMarkupError("Không đổi được % — thử lại sau.");
  }

  async function applyQuickUpdate() {
    if (quKind === "price" ? !canRatesEdit : !canStopSell) { setQuError(quKind === "price" ? "Sửa giá cần Quản lý tòa/Admin (rates.edit)." : "Đóng bán/hạn chế cần FO Supervisor trở lên."); return; }
    if (!quick || quSaving) return;
    if (quickMinus.minusAttempt) { setQuError(NEGATIVE_MONEY_ERROR); return; } // NOMINUS2-20261217
    const plan = plans.find((p) => p.id === quick.planId);
    if (!plan) return;
    const from = quFrom || quick.date;
    const to = quTo || quFrom || quick.date;
    if (to < from) { setQuError("Ngày kết thúc phải sau ngày bắt đầu."); return; }
    const dates = rangeDates(from, to);
    if (dates.length === 0) { setQuError("Khoảng ngày không hợp lệ."); return; }
    const { chName, typeName } = priceLogLabel(plan, from);
    const dShort = (d: string) => d.split("-").reverse().join("/");
    const rangeLabel = from === to ? dShort(from) : `${dShort(from)} → ${dShort(to)}`;
    setQuSaving(true);
    setQuError("");

    if (quKind === "price") {
      const v = parsePriceInput(quPrice, currency);
      if (isNegativeMoneyText(quPrice)) { setQuError(NEGATIVE_MONEY_ERROR); setQuSaving(false); return; } // NOMINUS2-20261217
      // Anh cu cho hoan tac + mo ta gia cu (1 muc gia duy nhat thi hien so, khac nhau thi ghi "nhieu muc gia").
      const snap = new Map<string, { price: number | undefined; had: boolean }>();
      dates.forEach((d) => {
        const had = plan.derivedFromId ? overrides[keyOf(plan.id, d)] !== undefined : storedPrices[keyOf(plan.id, d)] !== undefined && storedPrices[keyOf(plan.id, d)] !== null;
        snap.set(d, { price: priceForCell(plan, d), had });
      });
      const oldPrices = [...new Set([...snap.values()].map((c) => c.price))];
      const oldDesc = oldPrices.length === 1 ? (oldPrices[0] !== undefined ? fmt(oldPrices[0]) : "—") : "nhiều mức giá";
      const restoreSnap = async () => {
        let allOk = true;
        for (const [d, cell] of snap) {
          if (cell.had && cell.price !== undefined) { if (!(await setPrice(plan.id, d, cell.price))) allOk = false; }
          else clearPrice(plan.id, d);
        }
        showToast(allOk ? "Đã hoàn tác." : "Hoàn tác chưa trọn — một số giá cũ ngoài khoảng giá an toàn, xem lỗi ở trên.", allOk ? "success" : "error");
      };
      if (v === "") {
        // Xoá giá trong khoảng (goi suy ra thi ve lai gia tu tinh).
        if (plan.derivedFromId) {
          setOverrides((prev) => {
            const next = { ...prev };
            dates.forEach((d) => { delete next[keyOf(plan.id, d)]; });
            return next;
          });
        } else {
          // Xoa gia sua tay trong khoang: cac o ve lai gia goc theo giai doan (neu co).
          setPlans((prev) => prev.map((p) => {
            if (p.id !== plan.id) return p;
            const next = { ...p.prices };
            dates.forEach((d) => {
              const bp = baseRatePrice(p.roomTypeId, d);
              if (bp !== undefined) next[d] = bp;
              else delete next[d];
            });
            return { ...p, prices: next };
          }));
        }
        // Xoa gia nhung GIU han che: ngay nao co han che thi ghi price = NULL thay vi xoa dong (xoa dong se mat luon han che).
        const cleanDates = dates.filter((d) => {
          const r = restrictions[keyOf(plan.id, d)] ?? {};
          return !r.stopSell && r.minStay == null && r.maxStay == null && !r.cta && !r.ctd;
        });
        const restrDates = dates.filter((d) => !cleanDates.includes(d));
        let delErr: { message: string } | null = null;
        if (restrDates.length > 0) {
          const rows = restrDates.map((d) => {
            const r = restrictions[keyOf(plan.id, d)] ?? {};
            return { rate_plan_id: plan.id, date: d, price: null, min_stay: r.minStay ?? null, max_stay: r.maxStay ?? null, stop_sell: !!r.stopSell, cta: !!r.cta, ctd: !!r.ctd };
          });
          const res = await supabase.from("rate_prices").upsert(rows);
          if (res.error) delErr = res.error;
        }
        if (!delErr && cleanDates.length > 0) {
          const res = await supabase.from("rate_prices").delete().eq("rate_plan_id", plan.id).in("date", cleanDates);
          if (res.error) delErr = res.error;
        }
        setQuSaving(false);
        if (delErr) { setDbError("Xoá giá không thành công: " + delErr.message); return; }
        setStoredPrices((prev) => {
          const next = { ...prev };
          dates.forEach((d) => { const rr = restrictions[keyOf(plan.id, d)] ?? {}; if (rr.stopSell || rr.minStay != null || rr.maxStay != null || rr.cta || rr.ctd) next[keyOf(plan.id, d)] = null; else delete next[keyOf(plan.id, d)]; }); // AUDIT1222
          return next;
        });
        queueChannexDates(dates, HOTEL_ID, { ratePlanIds: [plan.id] });
        flashSaved(dates.map((d) => keyOf(plan.id, d)));
        writeAuditLog({
          hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "price_updated", entityType: "rate_price", entityId: plan.id,
          summary: `Xoá giá ${typeName} · ${chName} · ${rangeLabel} (${dates.length} ngày)`,
          details: { planId: plan.id, from, to, days: dates.length, newPrice: null, channelCode: plan.channelCode, roomTypeId: plan.roomTypeId },
        });
        logChange(`Xoá giá ${typeName} · ${chName} · ${rangeLabel}`);
        showToast(`Đã xoá giá ${typeName} · ${chName} · ${rangeLabel}.`, "success", restoreSnap);
        closeQuickUpdate();
        return;
      }
      const price = Number(v);
      // AUDIT1269-20261224: chan <=0/duoi san; tren tran/lech >30% o bat ki ngay nao thi hoi xac nhan.
      const safety = safetyMessage(price, plan.roomTypeId);
      if (safety) { setQuError(safety); setQuSaving(false); return; }
      const devEntries = dates
        .map((d) => ({ date: d, oldPrice: snap.get(d)?.price }))
        .filter((x): x is { date: string; oldPrice: number } => x.oldPrice !== undefined && needsPriceDeviationConfirm(x.oldPrice, price));
      const ceiling = ceilingMessage(price, plan.roomTypeId);
      if (devEntries.length > 0 || ceiling) {
        const worst = devEntries.length ? devEntries.reduce((a, b) => ((priceDeviationPct(a.oldPrice, price) ?? 0) >= (priceDeviationPct(b.oldPrice, price) ?? 0) ? a : b)) : null;
        const warnings = [
          ceiling,
          worst ? `Giá ${chName} · ${typeName} lệch hơn ${PRICE_DEVIATION_CONFIRM_PCT}% so với giá hiện tại ở ${devEntries.length}/${dates.length} ngày (lệch nhất ${(priceDeviationPct(worst.oldPrice, price) ?? 0).toFixed(1)}%: ngày ${worst.date.split("-").reverse().join("/")} ${fmt(worst.oldPrice)} → ${fmt(price)} ${currency}).` : null,
        ].filter(Boolean).join("\n");
        const ok = await askDeviationConfirm(`${warnings}\nVẫn lưu giá này cho ${rangeLabel}?`);
        if (!ok) { setQuError("Đã huỷ lưu giá cần xác nhận — giá cũ giữ nguyên."); setQuSaving(false); return; }
      }
      if (plan.derivedFromId) {
        setOverrides((prev) => {
          const next = { ...prev };
          dates.forEach((d) => { next[keyOf(plan.id, d)] = price; });
          return next;
        });
      } else {
        setPlans((prev) => prev.map((p) => {
          if (p.id !== plan.id) return p;
          const next = { ...p.prices };
          dates.forEach((d) => { next[d] = price; });
          return { ...p, prices: next };
        }));
      }
      const rows = dates.map((d) => {
        const r = restrictions[keyOf(plan.id, d)] ?? {};
        return { rate_plan_id: plan.id, date: d, price, min_stay: r.minStay ?? null, max_stay: r.maxStay ?? null, stop_sell: !!r.stopSell, cta: !!r.cta, ctd: !!r.ctd };
      });
      const { error } = await supabase.from("rate_prices").upsert(rows);
      setQuSaving(false);
      if (error) { setDbError("Lưu giá không thành công: " + error.message); return; }
      setStoredPrices((prev) => {
        const next = { ...prev };
        dates.forEach((d) => { next[keyOf(plan.id, d)] = price; });
        return next;
      });
      queueChannexDates(dates, HOTEL_ID, { ratePlanIds: [plan.id] });
      flashSaved(dates.map((d) => keyOf(plan.id, d)));
      writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "price_updated", entityType: "rate_price", entityId: plan.id,
        summary: `Đổi giá ${typeName} · ${chName} · ${rangeLabel} (${dates.length} ngày): ${oldDesc} → ${fmt(price)}`,
        details: { planId: plan.id, from, to, days: dates.length, oldPrices: [...snap.values()].map((c) => c.price), newPrice: price, channelCode: plan.channelCode, roomTypeId: plan.roomTypeId },
      });
      logChange(`Đổi giá ${typeName} · ${chName} · ${rangeLabel}: ${oldDesc} → ${fmt(price)}`);
      showToast(`Đã đổi giá ${typeName} · ${chName} · ${rangeLabel}: ${oldDesc} → ${fmt(price)}.`, "success", restoreSnap);
      closeQuickUpdate();
      return;
    }

    // Ngung ban / So dem toi thieu: doi han che tung ngay trong khoang (1 log chung).
    if (quKind === "stop_sell" || quKind === "min_stay") {
      if (quKind === "min_stay" && (!/^\d+$/.test(quMinStay.trim()) || Number(quMinStay) < 1)) { setQuError("Số đêm tối thiểu phải là số nguyên từ 1 trở lên."); setQuSaving(false); return; }
      const patch: Restriction = quKind === "stop_sell" ? { stopSell: quStopSell === "on" } : { minStay: Number(quMinStay) }; // NOMINUS2-20261217: da chan <1 o tren, khong kep ve 1
      for (const d of dates) setRestriction(plan.id, d, patch);
      // STOPSYN1-20261219: mo ban lai phai go CA dong theo kenh (inventory_blocks)
      // trong khoang nay, khong thi o van dong du goi da mo.
      if (quKind === "stop_sell" && quStopSell === "off") {
        const ok = await clearInvBlocksFor(plan.channelCode, plan.roomTypeId, dates);
        if (!ok) { setQuError("Đã mở đóng theo gói nhưng gỡ đóng theo kênh chưa xong — xem lỗi ở trên rồi thử lại."); setQuSaving(false); return; }
      }
      flashSaved(dates.map((d) => keyOf(plan.id, d)));
      const label = quKind === "stop_sell"
        ? (quStopSell === "on" ? `Ngừng bán theo gói ${typeName} · ${chName} · ${rangeLabel}` : `Mở bán lại ${typeName} · ${chName} · ${rangeLabel} (gỡ cả đóng theo gói và theo kênh)`)
        : `Đổi số đêm tối thiểu ${typeName} · ${chName} · ${rangeLabel}: ${patch.minStay} đêm`;
      writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID,
        action: quKind === "stop_sell" ? (quStopSell === "on" ? "stop_sell_set" : "stop_sell_removed") : "price_updated", // STOPSYN1-20261219
        entityType: "rate_price", entityId: plan.id,
        summary: label,
        details: { planId: plan.id, from, to, days: dates.length, kind: quKind, ...(quKind === "stop_sell" ? { stopSell: quStopSell === "on" } : { minStay: patch.minStay }), channelCode: plan.channelCode, roomTypeId: plan.roomTypeId },
      });
      logChange(label);
      showToast(`Đã cập nhật: ${label}.`);
      setQuSaving(false);
      closeQuickUpdate();
      return;
    }
  }

  async function toggleStopSell(channelCode: string, roomTypeId: string, date: string) {
    if (!canStopSell) return;
    const plan = await ensureStandardPlan(channelCode, roomTypeId);
    if (!plan) return;
    const c = closedOn(channelCode, roomTypeId, date); // STOPSYN1-20261219
    if (c.ib || c.plan) {
      setRestriction(plan.id, date, { stopSell: false });
      await clearInvBlocksFor(channelCode, roomTypeId, [date]);
    } else setRestriction(plan.id, date, { stopSell: true });
    flashSaved([keyOf(plan.id, date)]);
  }


  // ---------- shared grid pieces (RATES15: luoi gon — o gia ~46px, cot ngay 76px, chu gia 13px) ----------
  const gridColsType = { gridTemplateColumns: `140px 150px repeat(${days.length}, minmax(72px, 1fr))` } as const;
  const gridColsChannel = { gridTemplateColumns: `200px repeat(${days.length}, minmax(76px, 1fr))` } as const;
  // Luoi ton phong o tab "Ban phong theo kenh": ten loai phong + dropdown chon kenh + cac cot ngay.
  const gridColsInv = { gridTemplateColumns: `180px 150px repeat(${days.length}, minmax(72px, 1fr))` } as const;
  // Kênh của 1 dòng ở tab "Bán phòng theo kênh": đã chọn riêng thì dùng nó, chưa thì theo dropdown Kênh bán.
  const rowChannel = (typeId: string) => channelByType[typeId] ?? (selectedChannel === "all" ? "website" : selectedChannel);
  // Bấm 1 ô tồn phòng: mở cửa sổ Đóng bán, điền sẵn kênh + loại phòng + ngày đó.
  function openInvForCell(channelCode: string, typeId: string, date: string) {
    if (!canStopSell) { explainPricingReadOnly(); return; } // AUDIT1257
    setIbScope("channel");
    setIbChannel(channelCode);
    setIbType(typeId);
    setIbFrom(date);
    setIbTo(date);
    setIbReason("");
    setInvOpen(true);
  }
  const [openFilter, setOpenFilter] = useState<"type" | "policy" | "channel" | "display" | null>(null);
  const policyOptions = [...new Set(plans.map((p) => p.cancellationPolicy))];
  const policyLabel = (p: string) => (p === "non_refundable" ? "Không hoàn tiền" : "Linh hoạt");
  // Loai phong hien theo bo loc: loai + chinh sach gia (goi chuan cua kenh dang chon).
  // Khi chon "Tat ca" kenh: an loai phong neu da co goi ma khong goi nao khop chinh sach;
  // loai phong chua co goi van hien de bam "— Dat gia —" duoc.
  const visibleTypes = roomTypesDb.filter((t) => {
    if (typeFilter && t.id !== typeFilter) return false;
    if (policyFilter !== "all") {
      if (selectedChannel === "all") {
        const ps = CHANNELS.map((c) => standardPlanFor(c.code, t.id)).filter((p): p is RatePlan => !!p);
        if (ps.length > 0 && !ps.some((p) => p.cancellationPolicy === policyFilter)) return false;
      } else {
        const p = standardPlanFor(selectedChannel, t.id);
        if (p && p.cancellationPolicy !== policyFilter) return false;
      }
    }
    return true;
  });

  function weekRange(): { from: string; to: string } {
    const dow = dayParts(todayStr).dow;
    const monday = addDays(todayStr, -((dow + 6) % 7));
    return { from: monday, to: addDays(monday, 6) };
  }
  function monthRange(): { from: string; to: string } {
    const y = todayStr.slice(0, 4);
    const m = todayStr.slice(5, 7);
    const last = new Date(Number(y), Number(m), 0).getDate();
    return { from: `${y}-${m}-01`, to: `${y}-${m}-${String(last).padStart(2, "0")}` };
  }

  // Dau cot ngay: Thu / so ngay / Thang; cuoi tuan (T7, CN) to do/hong.
  // labelSpan = so cot nhan gop lai o dau dong (2 o tab theo loai phong, 1 o cac bang khac).
  function DateHeader({ label, labelSpan }: { label?: string; labelSpan?: number }) {
    const span = labelSpan ?? 1;
    return (
      <div className="contents">
        <div
          className="sticky left-0 top-0 z-20 border-b border-[var(--nui-bg)] bg-primary-soft px-3 py-2 text-xs font-semibold text-muted"
          style={{ gridColumn: `span ${span}` }}
        >
          {label ?? "Ngày →"}
        </div>
        {days.map((d) => {
          const p = dayParts(d);
          const weekend = WEEKEND_DAYS.includes(p.dow);
          const dd = new Date(d + "T00:00:00");
          return (
            <div key={d} className={`sticky top-0 z-10 border-b border-l border-[var(--nui-bg)] px-1 py-2 text-center text-[10px] font-semibold leading-tight ${d === todayStr ? "bg-primary text-white" : weekend ? "bg-danger-soft text-danger" : "bg-primary-soft text-muted"}`}>
              <div>{p.wd}</div>
              <div className="text-[12px] font-bold">{dd.getDate()}</div>
              <div className="text-[9px] font-medium">Tháng {dd.getMonth() + 1}</div>
              {d === todayStr && <div className="text-[9px] font-bold text-white/80">HÔM NAY</div>}
            </div>
          );
        })}
      </div>
    );
  }

  function TypeHeader({ t }: { t: RoomType }) {
    const collapsed = collapsedTypes.has(t.id);
    return (
      <div className="sticky left-0 z-10 border-b shadow-[2px_0_4px_rgba(23,41,62,0.05)] border-[var(--nui-bg)] bg-primary-soft px-3 py-2 text-[13px] font-bold text-ink">
        <button
          onClick={() =>
            setCollapsedTypes((prev) => {
              const next = new Set(prev);
              if (next.has(t.id)) next.delete(t.id);
              else next.add(t.id);
              return next;
            })
          }
          className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded border border-line bg-surface text-xs font-bold text-muted"
          title={collapsed ? "Mở ra xem giá" : "Thu gọn loại phòng này"}
        >
          {collapsed ? "▸" : "▾"}
        </button>
        {t.name} {t.code ? <span className="ml-1.5 rounded-md bg-surface px-1.5 py-0.5 align-middle text-[11px] font-semibold text-muted">{t.code}</span> : null}
      </div>
    );
  }

  // ---------- toolbar + modals ----------
  function Toolbar() {
    const selCh = CHANNELS.find((c) => c.code === selectedChannel);
    const selPct = selectedChannel === "website" || selectedChannel === "all" ? undefined : channelCurrentPct(selectedChannel);
    return (
      <div className="sticky top-0 z-30 -mx-1 rounded-xl border border-line bg-surface px-3 py-2 shadow-card">
        {/* 2 tab chinh: theo kenh | theo loai phong (mac dinh) */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded-full border border-line">
            {(
              [
                ["byChannel", "Bán phòng theo kênh"],
                ["byType", "Bán phòng theo loại phòng"],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                onClick={() => setMainTab(tab)}
                className={`px-3 py-2 text-sm font-medium ${mainTab === tab ? "bg-primary text-white" : "bg-surface text-ink hover:bg-primary-soft"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="flex items-center gap-1">
            <button onClick={() => setStartDate(addDays(startDate, -WINDOW))} className="cb-btn-ghost px-2.5 py-2" title="Lùi 14 ngày">‹</button>
            <button onClick={() => setStartDate(todayStr)} className="cb-btn-ghost px-2.5 py-2 text-sm font-semibold" title="Về hôm nay">Hôm nay</button>
            <button onClick={() => setStartDate(addDays(startDate, WINDOW))} className="cb-btn-ghost px-2.5 py-2" title="Tiến 14 ngày">›</button>
          </span>
          <span className="text-sm font-semibold text-ink">
            {dayParts(days[0]).label} → {dayParts(days[days.length - 1]).label}
          </span>
          <DatePicker value={startDate} onChange={(v) => v && setStartDate(v)} />
          <span className="ml-auto flex items-center gap-2">
            {/* AUDIT1269-20261224: thay doi tu xep hang Channex khi luu — khong con trang thai/nut day tay gay hieu nham. */}
            <span className="text-sm text-muted" title="Mỗi lần lưu giá/hạn chế/đóng bán, thay đổi tự vào hàng đợi gửi Channex; xem trạng thái gửi ở trang Kênh bán.">● Thay đổi tự xếp hàng gửi Channex</span>
            {canStopSell && <Link href={`/${HOTEL_ID}/rates/bulk?tab=restrictions&mode=stop_sell&channel=${selectedChannel === "all" ? "website" : selectedChannel}&from=${startDate}&to=${addDays(startDate, WINDOW - 1)}`} className="cb-btn-ghost px-3 py-2 text-sm">Đóng bán</Link>}
            {(canRatesEdit || canStopSell || canBlock) && <Link href={`/${HOTEL_ID}/rates/bulk?channel=${selectedChannel === "all" ? "website" : selectedChannel}&from=${startDate}&to=${addDays(startDate, WINDOW - 1)}`} className="cb-btn-primary inline-flex items-center gap-1.5 px-3 py-2 text-sm">
              <IconZap className="h-4 w-4" /> Cập nhật hàng loạt
            </Link>}
          </span>
        </div>
        {/* Hang loc: loai phong | chinh sach gia | kenh ban | hien thi them */}
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[var(--nui-bg)] pt-2">
          <div className="relative">
            <button onClick={() => setOpenFilter(openFilter === "type" ? null : "type")} className="cb-btn-ghost px-3 py-2 text-sm">
              Loại phòng: {typeFilter ? roomTypesDb.find((t) => t.id === typeFilter)?.name ?? typeFilter : "Tất cả"} ▾
            </button>
            {openFilter === "type" && (
              <div className="absolute left-0 top-full z-40 mt-1 w-56 rounded-xl border border-line bg-surface p-2 shadow-card">
                <button
                  onClick={() => { setTypeFilter(null); setOpenFilter(null); }}
                  className="mb-1 w-full rounded-lg px-2 py-1.5 text-left text-sm font-semibold text-primary hover:bg-primary-soft"
                >
                  Tất cả loại phòng
                </button>
                {roomTypesDb.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => { setTypeFilter(t.id); setOpenFilter(null); }}
                    className={`w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-primary-soft ${typeFilter === t.id ? "font-semibold text-primary" : "text-ink"}`}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="relative">
            <button onClick={() => setOpenFilter(openFilter === "policy" ? null : "policy")} className="cb-btn-ghost px-3 py-2 text-sm">
              Chính sách giá: {policyFilter === "all" ? "Tất cả" : policyLabel(policyFilter)} ▾
            </button>
            {openFilter === "policy" && (
              <div className="absolute left-0 top-full z-40 mt-1 w-56 rounded-xl border border-line bg-surface p-2 shadow-card">
                <button
                  onClick={() => { setPolicyFilter("all"); setOpenFilter(null); }}
                  className="mb-1 w-full rounded-lg px-2 py-1.5 text-left text-sm font-semibold text-primary hover:bg-primary-soft"
                >
                  Tất cả chính sách
                </button>
                {policyOptions.map((p) => (
                  <button
                    key={p}
                    onClick={() => { setPolicyFilter(p); setOpenFilter(null); }}
                    className={`w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-primary-soft ${policyFilter === p ? "font-semibold text-primary" : "text-ink"}`}
                  >
                    {policyLabel(p)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="relative">
            <button onClick={() => setOpenFilter(openFilter === "channel" ? null : "channel")} className="cb-btn-ghost px-3 py-2 text-sm">
              Kênh bán: {selectedChannel === "all" ? "Tất cả" : selCh?.name ?? selectedChannel}
              {selectedChannel === "all" ? "" : selectedChannel === "website" ? " ★" : selectedChannel === "frontdesk" ? " ±0%" : selPct !== undefined ? ` +${selPct}%` : ""} ▾
            </button>
            {openFilter === "channel" && (
              <div className="absolute left-0 top-full z-40 mt-1 w-64 rounded-xl border border-line bg-surface p-2 shadow-card">
                <button
                  onClick={() => { setSelectedChannel("all"); setOpenFilter(null); }}
                  className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-primary-soft ${selectedChannel === "all" ? "font-semibold text-primary" : "text-ink"}`}
                >
                  <span>Tất cả</span>
                  <span className="text-xs text-muted">mọi kênh</span>
                </button>
                {CHANNELS.map((c) => {
                  const pct = c.code === "website" ? undefined : channelCurrentPct(c.code);
                  return (
                    <button
                      key={c.code}
                      onClick={() => { setSelectedChannel(c.code); setOpenFilter(null); }}
                      className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-primary-soft ${selectedChannel === c.code ? "font-semibold text-primary" : "text-ink"}`}
                    >
                      <span>{c.name}{c.code === "website" ? " ★" : ""}</span>
                      <span className="text-xs text-muted">{c.code === "website" ? "" : c.code === "frontdesk" ? "±0%" : pct !== undefined ? signedPct(pct) : ""}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="relative">
            <button onClick={() => setOpenFilter(openFilter === "display" ? null : "display")} className="cb-btn-ghost px-3 py-2 text-sm">
              Hiển thị thêm ▾
            </button>
            {openFilter === "display" && (
              <div className="absolute left-0 top-full z-40 mt-1 w-56 rounded-xl border border-line bg-surface p-2 shadow-card">
                <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-ink hover:bg-primary-soft">
                  <input type="checkbox" checked={showAvailRow} onChange={(e) => setShowAvailRow(e.target.checked)} />
                  Hiện dòng Phòng trống
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-ink hover:bg-primary-soft">
                  <input type="checkbox" checked={showHint} onChange={(e) => setShowHint(e.target.checked)} />
                  Hiện chú thích dưới bảng
                </label>
              </div>
            )}
          </div>
          <div className="relative">
            <button onClick={() => setShowLegend((v) => !v)} className="cb-btn-ghost px-2.5 py-2 text-sm font-bold" title="Chú thích màu và ký hiệu">
              ?
            </button>
            {showLegend && (
              <div className="absolute right-0 top-full z-40 mt-1 w-72 rounded-xl border border-line bg-surface p-3 text-xs text-ink shadow-card">
                <div className="mb-2 text-sm font-semibold">Chú thích</div>
                <p className="py-0.5"><span className="font-semibold">★ Hàng Website</span> — giá bán trên website (có thể cộng % riêng so với giá gốc); các kênh khác tính từ giá gốc + % riêng của từng kênh.</p>
                <p className="py-0.5"><span className="font-semibold">▲ đen ở góc ô</span> — giá sửa tay (chỉ kênh đó); bấm ▲ hoặc ô rồi bấm “Xoá giá riêng” để về lại giá tự tính, hoặc bấm nút “Giá sửa tay” để rà soát/xoá toàn bộ.</p>
                <p className="py-0.5"><span className="font-semibold text-muted">Hàng xám + chip %</span> — giá tự tính từ giá gốc, bấm ô để sửa tay.</p>
                <p className="py-0.5"><span className="font-semibold text-primary">— Đặt giá —</span> — kênh chưa có giá, bấm để tạo giá cho kênh đó.</p>
                <p className="py-0.5"><span className="rounded bg-danger-soft px-1 font-semibold text-danger">Ô cam</span> — đang ngừng bán ngày đó.</p>
                <p className="py-0.5"><span className="font-semibold">*2</span> — ở tối thiểu 2 đêm; chip SS / CTA / CTD là các hạn chế khác.</p>
                <p className="py-0.5"><span className="font-semibold text-danger">Chữ đỏ</span> — giá kênh đang thấp hơn giá Website cùng ngày.</p>
                <p className="py-0.5"><span className="rounded bg-warning-soft px-1 font-semibold text-danger">Ô vàng nhạt</span> — hết phòng (0 phòng trống).</p>
                <p className="py-0.5"><span className="rounded bg-success-soft px-1 font-semibold text-success">Ô xanh lá</span> — vừa lưu xong.</p>
              </div>
            )}
          </div>
          {/* AUDIT1269-20261224: ra soat toan bo gia sua tay + lich su gia co nguoi lam. */}
          <button onClick={() => setShowOverrides(true)} className="cb-btn-ghost px-3 py-2 text-sm" title="Xem toàn bộ giá sửa tay đang áp dụng (kể cả ngày ngoài khung đang xem) và xoá về giá tự tính/giá gốc">
            Giá sửa tay{overrideCellCount > 0 ? ` (${overrideCellCount})` : ""}
          </button>
          <div className="relative">
            <button onClick={() => { if (!showLog) void loadPriceHistory(); setShowLog((v) => !v); }} className="cb-btn-ghost px-3 py-2 text-sm" title="Lịch sử thay đổi giá — ai sửa, sửa gì, lúc nào">
              Lịch sử {(historyDb?.length ?? changeLog.length) > 0 ? `(${historyDb?.length ?? changeLog.length})` : ""}
            </button>
            {showLog && (
              <div className="absolute right-0 top-full z-40 mt-1 max-h-[70vh] w-[28rem] max-w-[90vw] overflow-y-auto rounded-xl border border-line bg-surface p-3 text-xs text-ink shadow-card">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">Lịch sử thay đổi giá</span>
                  <button onClick={() => void loadPriceHistory()} disabled={historyLoading} className="cb-btn-ghost px-2 py-1 text-xs disabled:opacity-50">{historyLoading ? "Đang tải..." : "Tải lại"}</button>
                </div>
                {historyDb !== null ? (
                  historyDb.length === 0 ? (
                    <p className="text-muted">Chưa có thay đổi giá nào được ghi trong nhật ký của tòa này.</p>
                  ) : (
                    historyDb.map((e) => (
                      <p key={e.id} className="border-t border-[var(--nui-bg)] py-1.5 first:border-t-0">
                        <span className="font-semibold text-muted">{e.time}</span> · <span className="font-semibold text-ink">{e.actor}</span> — {e.text}
                      </p>
                    ))
                  )
                ) : (
                  <>
                    <p className="mb-1 text-muted">Không đọc được nhật ký hệ thống — đang hiện thay đổi trong phiên này.</p>
                    {changeLog.length === 0 ? (
                      <p className="text-muted">Chưa có thay đổi nào trong phiên này.</p>
                    ) : (
                      changeLog.map((e, i) => (
                        <p key={i} className="border-t border-[var(--nui-bg)] py-1.5 first:border-t-0">
                          <span className="font-semibold text-muted">{e.time}</span> · <span className="font-semibold text-ink">{e.actor}</span> — {e.text}
                        </p>
                      ))
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // AUDIT1269-20261224: man ra soat gia sua tay — xem het ke ca ngay ngoai khung, xoa tung nhom.
  function OverridesModal() {
    if (!showOverrides) return null;
    const dShort = (d: string) => d.split("-").reverse().join("/");
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-transparent p-4" onClick={() => setShowOverrides(false)}>
        <div className="my-8 max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-surface p-5 shadow-card" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-base font-bold text-ink">Giá sửa tay đang áp dụng ({overrideCellCount} ngày)</div>
              <p className="mt-1 text-xs text-muted">Các ô giá này không đi theo giá gốc/% kênh nữa. Xoá một dòng để các ngày đó về lại giá tự tính (kênh suy ra) hoặc giá gốc theo giai đoạn (Website); hạn chế đóng bán/min-stay/CTA/CTD của từng ngày vẫn giữ nguyên.</p>
              {!canRatesEdit && <p className="mt-1 text-xs font-medium text-warning">Vai của bạn chỉ xem — xoá giá sửa tay cần Quản lý tòa/Admin (rates.edit).</p>}
            </div>
            <button onClick={() => setShowOverrides(false)} aria-label="Đóng màn rà soát giá sửa tay" className="rounded-lg px-2 py-1 text-lg font-bold text-muted hover:bg-primary-soft">✕</button>
          </div>
          {overrideGroups.length === 0 ? (
            <p className="mt-4 rounded-lg bg-primary-soft px-3 py-2 text-sm text-ink">Không có giá sửa tay nào — mọi ô giá đang đi theo giá gốc/% kênh.</p>
          ) : (
            <table className="mt-4 w-full text-sm text-ink">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-1 pr-3">Loại phòng · Kênh</th>
                  <th className="py-1 pr-3">Khoảng ngày</th>
                  <th className="py-1 pr-3 text-right">Giá sửa tay</th>
                  <th className="py-1 pr-3 text-right">Giá tự tính/gốc</th>
                  <th className="py-1"></th>
                </tr>
              </thead>
              <tbody>
                {overrideGroups.map((g) => {
                  const chName = CHANNELS.find((c) => c.code === g.channelCode)?.name ?? g.channelCode;
                  const typeName = roomTypesDb.find((t) => t.id === g.roomTypeId)?.name ?? g.roomTypeId;
                  const rangeLabel = g.from === g.to ? dShort(g.from) : `${dShort(g.from)} → ${dShort(g.to)}`;
                  const autoLabel = g.autoMin === undefined ? "—" : g.autoMin === g.autoMax ? fmt(g.autoMin) : `${fmt(g.autoMin)} – ${fmt(g.autoMax ?? g.autoMin)}`;
                  return (
                    <tr key={g.key} className="border-t border-[var(--nui-bg)]">
                      <td className="py-2 pr-3 font-medium">{typeName} · {chName}{g.planName && g.planName !== chName ? <span className="text-muted"> ({g.planName})</span> : null}</td>
                      <td className="py-2 pr-3">{rangeLabel} <span className="text-muted">({g.dates.length} ngày)</span></td>
                      <td className="py-2 pr-3 text-right font-semibold tabular-nums">{fmt(g.price)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-muted">{autoLabel}</td>
                      <td className="py-2 text-right">
                        <button
                          disabled={!canRatesEdit || deletingOverride !== null}
                          onClick={() => void deleteOverrideGroup(g)}
                          aria-label={`Xoá giá sửa tay ${typeName} ${chName} ${rangeLabel}, về giá tự tính hoặc giá gốc`}
                          title={canRatesEdit ? "Xoá giá sửa tay của các ngày này" : "Xoá giá sửa tay cần Quản lý tòa/Admin (rates.edit)"}
                          className="font-semibold text-danger disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {deletingOverride === g.key ? "Đang xoá..." : "Xoá"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  }

  function InvModal() {
    if (!invOpen) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-transparent p-4" onClick={() => setInvOpen(false)}>
        <div className="my-8 max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-surface p-5 shadow-card" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start justify-between">
            <div>
              <div className="text-base font-bold text-ink">Đóng bán cấp kênh &amp; cấp loại phòng</div>
              <p className="mt-1 text-xs text-muted">Đóng bán theo kênh chỉ ảnh hưởng kênh đó; đóng cả loại phòng ảnh hưởng mọi kênh. Khi bị đóng ở đây, lưới giá hiện “ĐÓNG BÁN”.</p>
            </div>
            <button onClick={() => setInvOpen(false)} className="rounded-lg px-2 py-1 text-lg font-bold text-muted hover:bg-primary-soft">✕</button>
          </div>
          {invBlocks.length > 0 && (
            <table className="mt-4 w-full text-sm text-ink">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-1 pr-3">Cấp đóng</th>
                  <th className="py-1 pr-3">Loại phòng</th>
                  <th className="py-1 pr-3">Khoảng ngày</th>
                  <th className="py-1 pr-3">Lý do</th>
                  <th className="py-1"></th>
                </tr>
              </thead>
              <tbody>
                {invBlocks.map((b) => (
                  <tr key={b.id} className="border-t border-[var(--nui-bg)]">
                    <td className="py-2 pr-3 font-medium">{b.scope === "channel" ? `Kênh ${CHANNELS.find((c) => c.code === b.channelCode)?.name ?? b.channelCode}` : "Cả loại phòng (mọi kênh)"}</td>
                    <td className="py-2 pr-3">{roomTypesDb.find((t) => t.id === b.roomTypeId)?.name ?? b.roomTypeId}</td>
                    <td className="py-2 pr-3">{b.from} → {b.to}</td>
                    <td className="py-2 pr-3">{b.reason ?? "—"}</td>
                    <td className="py-2 text-right">
                      <button disabled={!canStopSell} onClick={() => removeInvBlock(b.id)} className="font-semibold text-danger">Xoá</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--nui-bg)] pt-4 text-sm text-ink">
            <select disabled={!canStopSell} value={ibScope} onChange={(e) => setIbScope(e.target.value as typeof ibScope)} className={inputCls}>
              <option value="channel">Đóng theo kênh</option>
              <option value="room_type">Đóng cả loại phòng</option>
            </select>
            {ibScope === "channel" && (
              <select disabled={!canStopSell} value={ibChannel} onChange={(e) => setIbChannel(e.target.value)} className={inputCls}>
                {CHANNELS.map((c) => (
                  <option key={c.code} value={c.code}>{c.name}</option>
                ))}
              </select>
            )}
            <select disabled={!canStopSell} value={ibType} onChange={(e) => setIbType(e.target.value)} className={inputCls}>
              {roomTypesDb.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            <DateRangePicker from={ibFrom} to={ibTo} onChange={(f, t) => { setIbFrom(f); setIbTo(t); }} />
            <input disabled={!canStopSell} value={ibReason} onChange={(e) => setIbReason(e.target.value)} className={`${inputCls} w-52`} placeholder="Lý do (không bắt buộc)" />
            <button disabled={!canStopSell} onClick={addInvBlock} className="cb-btn-primary px-4 py-2 text-sm">Thêm đóng bán</button>
          </div>
        </div>
      </div>
    );
  }

  function RestrictionPopover() {
    if (!popCell) return null;
    const plan = plans.find((p) => p.id === popCell.planId);
    if (!plan) return null;
    const r = restrictions[keyOf(plan.id, popCell.date)] ?? {};
    const typeName = roomTypesDb.find((t) => t.id === plan.roomTypeId)?.name ?? plan.roomTypeId;
    const chName = CHANNELS.find((c) => c.code === plan.channelCode)?.name ?? plan.channelCode;
    const x = Math.min(popCell.x, typeof window !== "undefined" ? window.innerWidth - 320 : popCell.x);
    const y = Math.min(popCell.y, typeof window !== "undefined" ? window.innerHeight - 340 : popCell.y);
    return (
      <>
        <div className="fixed inset-0 z-40" onClick={() => setPopCell(null)} />
        <div className="fixed z-50 w-80 rounded-xl border border-line bg-surface p-4 shadow-card" style={{ left: Math.max(8, x), top: Math.max(8, y) }}>
          <div className="flex items-start justify-between">
            <div>
              <div className="text-sm font-bold text-ink">Hạn chế ngày {popCell.date}</div>
              <div className="text-xs text-muted">{chName} · {typeName}</div>
            </div>
            <button onClick={() => setPopCell(null)} className="rounded-lg px-2 py-1 text-base font-bold text-muted hover:bg-primary-soft">✕</button>
          </div>
          {!canStopSell && <p className="mt-2 rounded-lg bg-warning-soft px-2 py-1.5 text-xs text-ink">Chỉ xem hạn chế — sửa cần FO Supervisor trở lên (availability.stop_sell).</p>}
          <div className="mt-3 space-y-3 text-sm text-ink">
            {(() => { const c = closedOn(plan.channelCode, plan.roomTypeId, popCell.date); const closed = !!c.ib || c.plan; const src = c.ib && c.plan ? "đóng theo gói + theo kênh" : c.ib ? "đóng theo kênh" : "đóng theo gói"; return (
            <button disabled={!canStopSell}
              onClick={async () => { // STOPSYN1-20261219: mo la go ca 2 cap, dong la dong theo goi
                if (closed) { setRestriction(plan.id, popCell.date, { stopSell: false }); await clearInvBlocksFor(plan.channelCode, plan.roomTypeId, [popCell.date]); }
                else setRestriction(plan.id, popCell.date, { stopSell: true });
              }}
              className={`w-full rounded-lg px-3 py-2 text-left font-semibold ${closed ? "bg-success text-white" : "bg-danger text-white"}`}
            >
              {closed ? `✓ Đang ngừng bán (${src}) — bấm để mở bán lại` : "Đang bán — bấm để ngừng bán theo gói ngày này"}
            </button> ); })()}
            {([
              { field: "minStay" as const, label: "Ở tối thiểu", cur: r.minStay },
              { field: "maxStay" as const, label: "Ở tối đa", cur: r.maxStay },
            ]).map(({ field, label, cur }) => (
              <label key={field} className="flex items-center gap-2">
                {label}
                <input disabled={!canStopSell} onPaste={popMinus.paste} onBeforeInput={popMinus.beforeInput} onDrop={popMinus.drop} onInput={popMinus.input}
                  type="text" inputMode="numeric" placeholder={field === "maxStay" ? "0 = bỏ giới hạn" : "—"} defaultValue={cur ?? ""}
                  aria-invalid={popMinus.minusAttempt || popInvalidField === field}
                  onBlur={(e) => {
                    // NOMINUS2-20261217: am/0 hoac toi da < toi thieu thi bao loi, khong luu; de trong = xoa han che.
                    if (popMinus.minusAttempt) { setPopInvalidField(field); setPopRestrError(NEGATIVE_MONEY_ERROR); return; } // NOMINUS2-20261217: khong luu so duong, ke ca o trong
                    const raw = e.target.value.trim();
                    if (raw === "") { setPopRestrError(""); setPopInvalidField(null); setRestriction(plan.id, popCell.date, { [field]: undefined }); return; }
                    const n = Number(raw);
                    // CHANPART1: o toi da nhap 0 (hoac de trong) = bo gioi han.
                    if (field === "maxStay" && raw === "0") { setPopRestrError(""); setPopInvalidField(null); setRestriction(plan.id, popCell.date, { maxStay: undefined }); return; }
                    if (!/^\d+$/.test(raw) || n < 1) { setPopInvalidField(field); setPopRestrError(`${label} phải là số nguyên từ 1 trở lên — không được nhập số âm.`); return; }
                    const nextMin = field === "minStay" ? n : r.minStay;
                    const nextMax = field === "maxStay" ? n : r.maxStay;
                    if (nextMin !== undefined && nextMax !== undefined && nextMax < nextMin) { setPopInvalidField(field); setPopRestrError("Ở tối đa không được nhỏ hơn ở tối thiểu."); return; }
                    setPopRestrError(""); setPopInvalidField(null);
                    setRestriction(plan.id, popCell.date, { [field]: n });
                  }}
                  onKeyDown={(e) => { popMinus.keyDown(e); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  className={`${inputCls} w-20 ${popMinus.minusAttempt || popInvalidField === field ? "border-danger focus:border-danger" : ""}`}
                />
                đêm
              </label>
            ))}
            {popRestrError && <p className="text-xs font-medium text-danger">{popRestrError}</p>}
            <label className="flex items-center gap-2">
              <input disabled={!canStopSell} type="checkbox" checked={!!r.cta} onChange={(e) => setRestriction(plan.id, popCell.date, { cta: e.target.checked })} />
              Không nhận khách đến ngày này (CTA)
            </label>
            <label className="flex items-center gap-2">
              <input disabled={!canStopSell} type="checkbox" checked={!!r.ctd} onChange={(e) => setRestriction(plan.id, popCell.date, { ctd: e.target.checked })} />
              Không cho trả phòng ngày này (CTD)
            </label>
          </div>
        </div>
      </>
    );
  }

  // ---------- popup Cap nhat nhanh ----------
  function QuickUpdateModal() {
    if (!quick) return null;
    const plan = plans.find((p) => p.id === quick.planId);
    if (!plan) return null;
    const { chName, typeName } = priceLogLabel(plan, quick.date);
    const policyName = plan.publicName ?? plan.name;
    // Nut Cap nhat chi bat khi co thay doi that: gia tri moi khac gia
    // tri hien tai cua it nhat 1 ngay trong khoang (doi gia, mo rong
    // khoang sang ngay co gia khac, bat/tat ngung ban, doi so dem...).
    // Mo popup ra chua sua gi thi nut mo, khong bam duoc.
    const quFromEff = quFrom || quick.date;
    const quToEff = quTo || quFrom || quick.date;
    const quDates = quToEff >= quFromEff ? rangeDates(quFromEff, quToEff) : [];
    let hasChange = false;
    if (quDates.length > 0) {
      if (quKind === "price") {
        if (quPrice === "") hasChange = quDates.some((d) => priceForCell(plan, d) !== undefined);
        else hasChange = quDates.some((d) => priceForCell(plan, d) !== Number(parsePriceInput(quPrice, currency)));
      } else if (quKind === "stop_sell") {
        // STOPSYN1-20261219: dong theo goi tinh rieng; mo ban tinh ca dong theo kenh.
        hasChange = quStopSell === "on"
          ? quDates.some((d) => !restrictions[keyOf(plan.id, d)]?.stopSell)
          : quStopSell === "off" && quDates.some((d) => { const c = closedOn(plan.channelCode, plan.roomTypeId, d); return !!c.ib || c.plan; });
      } else {
        const ms = Number(quMinStay);
        hasChange = /^\d+$/.test(quMinStay.trim()) && ms >= 1 && quDates.some((d) => (restrictions[keyOf(plan.id, d)]?.minStay ?? 1) !== ms);
      }
    }
    // AUDIT1269-20261224: gia <=0/duoi san/tren tran hien loi ngay + khoa nut Cap nhat.
    const quPriceNum = quPrice === "" ? undefined : Number(parsePriceInput(quPrice, currency));
    const quSafetyError = quKind === "price" && quPriceNum !== undefined && Number.isFinite(quPriceNum) ? safetyMessage(quPriceNum, plan.roomTypeId) : null;
    // NOMINUS2-20261217: gia am / so dem am-0 hien loi ngay + khoa nut Cap nhat.
    const quInvalid = (quKind === "price" ? isNegativeMoneyText(quPrice) : quKind === "min_stay" ? !(/^\d+$/.test(quMinStay.trim()) && Number(quMinStay) >= 1) : false) || quickMinus.minusAttempt || !!quSafetyError; // NOMINUS2-20261217
    const quDisabled = (quKind === "price" ? !canRatesEdit : !canStopSell) || quSaving || quToEff < quFromEff || !hasChange || quInvalid;
    // So ngay dang ngung ban trong khoang — de hien goi y o tab Ngung ban.
    const stoppedCount = quDates.filter((d) => { const c = closedOn(plan.channelCode, plan.roomTypeId, d); return !!c.ib || c.plan; }).length; // STOPSYN1-20261219
    const stoppedPlanCount = quDates.filter((d) => restrictions[keyOf(plan.id, d)]?.stopSell).length;
    const stoppedChannelCount = quDates.filter((d) => !!inventoryBlockOn(invBlocks, plan.channelCode, plan.roomTypeId, d)).length;
    // Gia tu tinh (khong sua tay) cua o vua bam — de nguoi dung biet gia hien tai la gia tu tinh hay gia sua tay.
    const isDerivedPlan = !!plan.derivedFromId;
    const formulaPrice = isDerivedPlan ? resolvePlanPrice(plan, quick.date, plans, {}, basePeriods, currency) : undefined;
    const currentShownPrice = priceForCell(plan, quick.date);
    const isCurrentlyOverride = isDerivedPlan && overrides[keyOf(plan.id, quick.date)] !== undefined;
    const hasOverrideInRange = isDerivedPlan && quDates.length > 0 && quDates.some((d) => overrides[keyOf(plan.id, d)] !== undefined);
    // Goi goc (Website): gia sua tay la gia da luu khac gia goc theo giai doan (hoac co gia ma khong co giai doan nao).
    const basePriceOnDate = !isDerivedPlan ? baseRatePrice(plan.roomTypeId, quick.date) : undefined;
    const isBaseOverride = !isDerivedPlan && isManualOverride(plan, quick.date);
    const hasBaseOverrideInRange = !isDerivedPlan && quDates.length > 0 && quDates.some((d) => isManualOverride(plan, d));
    const guard = guardForType(plan.roomTypeId); // AUDIT1269-20261224
    const quDeviationPct = quKind === "price" && quPriceNum !== undefined && currentShownPrice !== undefined ? priceDeviationPct(currentShownPrice, quPriceNum) : null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-transparent p-4" onClick={closeQuickUpdate}>
        <div className="w-full max-w-md rounded-xl bg-surface p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-ink">Cập nhật nhanh</h3>
            <button onClick={closeQuickUpdate} className="rounded-md px-2 py-1 text-lg font-bold text-muted hover:bg-[var(--nui-bg)]">✕</button>
          </div>
          <div className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Kênh bán</span>
              <span className="font-semibold text-ink">{chName}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Loại phòng</span>
              <span className="font-semibold text-ink">{typeName}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Chính sách giá</span>
              <span className="font-semibold text-ink">{policyName}</span>
            </div>
            <div className="flex rounded-lg bg-[var(--nui-bg)] p-1" role="tablist" aria-label="Loại cập nhật">
              {(["price", "stop_sell", "min_stay"] as const).map((tab) => (
                <button disabled={tab === "price" ? !canRatesEdit : !canStopSell}
                  title={tab === "price" ? (canRatesEdit ? "Sửa giá bán" : "Sửa giá cần Quản lý tòa/Admin (rates.edit)") : (canStopSell ? undefined : "Đóng bán/hạn chế cần FO Supervisor trở lên")}
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={quKind === tab}
                  onClick={() => setQuKind(tab)}
                  className={`flex-1 rounded-md px-2 py-2 text-sm font-medium ${quKind === tab ? "bg-primary text-white" : "text-ink hover:bg-primary-soft"}`}
                >
                  {tab === "price" ? "Giá bán" : tab === "stop_sell" ? "Ngừng bán" : "Số đêm tối thiểu"}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Khoảng ngày</span>
              <DateRangePicker from={quFrom} to={quTo} onChange={(f, t) => { setQuFrom(f); setQuTo(t); }} />
            </div>
            {/* Vung noi dung theo tab: min-h co dinh de khung popup khong nhay khi doi tab. */}
            <div className="min-h-[168px] space-y-3">
            {quKind === "price" && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">Giá</span>
                <div className="flex items-center gap-2">
                  <input disabled={!canRatesEdit} onKeyDown={quickMinus.keyDown} onPaste={quickMinus.paste} onBeforeInput={quickMinus.beforeInput} onDrop={quickMinus.drop} onInput={quickMinus.input}
                    type="text"
                    inputMode="decimal"
                    autoFocus
                    value={quPrice === "" ? quPrice : (quPriceFocus || /[.,]/.test(quPrice)) ? quPrice : fmt(Number(quPrice))}
                    onChange={(e) => { setQuPrice(moneyInputText(e.target.value, currency)); setQuError(""); }}
                    onFocus={() => setQuPriceFocus(true)}
                    onBlur={() => setQuPriceFocus(false)}
                    placeholder="Nhập giá mới"
                    aria-invalid={quickMinus.minusAttempt || isNegativeMoneyText(quPrice)}
                    className={`cb-input-pill w-48 px-2 py-1.5 text-right font-semibold ${quickMinus.minusAttempt || isNegativeMoneyText(quPrice) ? "border-danger focus:border-danger" : ""}`}
                  />
                  <span className="text-muted">{currency}</span>
                </div>
              </div>
            )}
            {quKind === "stop_sell" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted">Ngừng bán</span>
                  <div className="flex gap-1 rounded-lg bg-[var(--nui-bg)] p-1" role="radiogroup" aria-label="Ngừng bán">
                    {(["on", "off", "keep"] as const).map((v) => (
                      <button disabled={!canStopSell}
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={quStopSell === v}
                        onClick={() => setQuStopSell(v)}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-semibold ${quStopSell === v ? "bg-primary text-white" : "text-ink hover:bg-primary-soft"}`}
                      >
                        {v === "on" ? "Ngừng bán" : v === "off" ? "Mở bán lại" : "Không đổi"}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-right text-xs text-muted">
                  {stoppedCount === 0
                    ? "Hiện tại: đang mở bán cả khoảng ngày này."
                    : stoppedCount === quDates.length
                      ? "Hiện tại: đang ngừng bán cả khoảng ngày này."
                      : `Hiện tại: ${stoppedCount}/${quDates.length} ngày đang ngừng bán.`}
                  {stoppedCount > 0 && ` (đóng theo gói: ${stoppedPlanCount} ngày · đóng theo kênh: ${stoppedChannelCount} ngày — Mở bán lại gỡ cả hai.)`}
                </p>
              </div>
            )}
            {quKind === "min_stay" && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">Số đêm tối thiểu</span>
                <input disabled={!canStopSell} onKeyDown={quickMinus.keyDown} onPaste={quickMinus.paste} onBeforeInput={quickMinus.beforeInput} onDrop={quickMinus.drop} onInput={quickMinus.input}
                  type="text"
                  inputMode="numeric"
                  value={quMinStay}
                  onChange={(e) => { setQuMinStay(unsignedIntegerText(e.target.value)); setQuError(""); }}
                  aria-invalid={quInvalid}
                  className={`cb-input-pill w-24 px-2 py-1.5 text-right font-semibold ${quInvalid ? "border-danger focus:border-danger" : ""}`}
                />
              </div>
            )}
            {quKind === "price" && isDerivedPlan && (
              <div className="rounded-lg bg-primary-soft px-3 py-2 text-xs leading-relaxed text-muted">
                Giá tự tính ngày {quick.date.split("-").reverse().join("/")} là {formulaPrice !== undefined ? fmt(formulaPrice) : "—"}
                {isCurrentlyOverride ? ` — hiện đang là giá sửa tay ${currentShownPrice !== undefined ? fmt(currentShownPrice) : "—"}` : " — chưa sửa tay"}.
                Nhập giá mới sẽ thành giá sửa tay cho riêng kênh này (các kênh khác không đổi). Muốn về lại giá tự tính thì bấm nút “Xoá giá riêng” bên dưới.
              </div>
            )}
            {quKind === "price" && !isDerivedPlan && (
              <div className="rounded-lg bg-primary-soft px-3 py-2 text-xs leading-relaxed text-muted">
                Giá gốc theo giai đoạn ngày {quick.date.split("-").reverse().join("/")} là {basePriceOnDate !== undefined ? fmt(basePriceOnDate) : "— (chưa có giai đoạn, giá là 0)"}
                {isBaseOverride ? ` — hiện đang là giá sửa tay ${currentShownPrice !== undefined ? fmt(currentShownPrice) : "—"}` : " — chưa sửa tay"}.
                Nhập giá mới sẽ thành giá sửa tay cho riêng kênh Website. Muốn về lại giá gốc thì bấm nút “Xoá giá riêng” bên dưới.
              </div>
            )}
            {quKind === "price" && quFrom && quTo && quFrom !== quTo && (
              <p className="text-right text-xs text-muted">Áp dụng cho {rangeDates(quFrom, quTo).length} ngày</p>
            )}
            {quKind === "price" && (hasOverrideInRange || hasBaseOverrideInRange) && (
              <button onClick={() => void resetOverrideToDerived()} disabled={!canRatesEdit || (quSaving || quickMinus.minusAttempt)} className="cb-btn-ghost w-full px-4 py-2 text-sm font-semibold text-danger">
                ↩ Xoá giá riêng — {isDerivedPlan ? "về giá tự tính" : "về giá gốc"} ({quDates.length} ngày)
              </button>
            )}
            {quKind === "price" && (guard.min !== undefined || guard.max !== undefined) && (
              <p className="text-right text-xs text-muted">Khoảng giá an toàn của {typeName}: {guard.min !== undefined ? `sàn ${fmt(guard.min)}` : "không có sàn"} · {guard.max !== undefined ? `trần ${fmt(guard.max)}` : "không có trần"} {currency}. Giá phải lớn hơn 0 — muốn ngừng bán hãy dùng tab Ngừng bán.</p>
            )}
            {quKind === "price" && quSafetyError && <p className="text-sm font-medium text-danger">{quSafetyError}</p>}
            {quKind === "price" && !quSafetyError && quDeviationPct !== null && quDeviationPct > PRICE_DEVIATION_CONFIRM_PCT && (
              <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs font-medium text-ink">Giá mới lệch {quDeviationPct.toFixed(1)}% so với giá hiện tại của ngày {quick.date.split("-").reverse().join("/")} — bấm Cập nhật hệ thống sẽ hỏi xác nhận trước khi lưu.</p>
            )}
            </div>
            {quInvalid && <p className="text-sm font-medium text-danger">{quKind === "price" || quickMinus.minusAttempt ? NEGATIVE_MONEY_ERROR : "Số đêm tối thiểu phải là số nguyên từ 1 trở lên — không được nhập số âm."}</p>}
            {quError && <p className="text-sm font-medium text-danger">{quError}</p>}
          </div>
          <div className="mt-5 flex gap-3">
            <button onClick={closeQuickUpdate} className="cb-btn-ghost flex-1 px-4 py-2 text-sm">Huỷ bỏ</button>
            <button onClick={() => void applyQuickUpdate()} disabled={quDisabled} className="cb-btn-primary flex-1 px-4 py-2 text-sm disabled:opacity-50">{quSaving ? "Đang lưu..." : "Cập nhật"}</button>
          </div>
        </div>
      </div>
    );
  }

  // Popup doi % cong them (RATES12) — giong popup Cap nhat nhanh: mo ra chua sua gi thi nut Xac nhan mo, khong bam duoc.
  function MarkupModal() {
    if (!markup) return null;
    const chName = CHANNELS.find((c) => c.code === markup.channelCode)?.name ?? markup.channelCode;
    const newPct = Number(markupDraft);
    const pctError = markupDraft.trim() === "" || markupDraft.trim() === "-" || markupDraft.trim() === "-." ? "Nhập % mới hợp lệ." : markupErrorText(newPct);
    const hasChange = markupDraft !== "" && !pctError && newPct !== markup.currentPct;
    const mkDisabled = markupSaving || !hasChange;
    // Xem truoc gia moi theo % moi: lay gia goc Website cua loai phong dau tien co gia trong khung hien.
    const previewBase = (() => {
      const t0 = roomTypesDb[0];
      if (!t0) return undefined;
      const wp = standardPlanFor("website", t0.id);
      if (!wp) return undefined;
      const d = days.find((x) => wp.prices[x] !== undefined);
      if (!d) return undefined;
      return { typeName: t0.name, dateShort: d.split("-").reverse().join("/"), price: wp.prices[d] as number };
    })();
    const previewNew = previewBase && hasChange
      ? applyFormula(previewBase.price, { id: "preview", name: "", kind: "percent", value: newPct }, currency)
      : undefined;
    const previewNow = previewBase
      ? applyFormula(previewBase.price, { id: "now", name: "", kind: "percent", value: markup.currentPct }, currency)
      : undefined;
    const pctValidation = hasChange ? validateChannelPct(markup.channelCode, newPct) : null; // AUDIT1269-20261224
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-transparent p-4" onClick={closeMarkup}>
        <div className="w-full max-w-md rounded-xl bg-surface p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-ink">Đổi % cộng thêm</h3>
            <button onClick={closeMarkup} className="rounded-md px-2 py-1 text-lg font-bold text-muted hover:bg-[var(--nui-bg)]">✕</button>
          </div>
          <div className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Kênh bán</span>
              <span className="font-semibold text-ink">{chName}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">% hiện tại</span>
              <span className="font-semibold text-ink">{markup.currentPct >= 0 ? `+${markup.currentPct}%` : `${markup.currentPct}%`}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">% mới</span>
              <div className="flex items-center gap-2">
                <input disabled={!canPlans}
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  value={markupDraft}
                  onChange={(e) => setMarkupDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !mkDisabled) void applyMarkup();
                  }}
                  className="cb-input-pill w-24 px-2 py-1.5 text-right font-semibold"
                />
                <span className="text-muted">%</span>
              </div>
            </div>
            {hasChange && previewBase && previewNew !== undefined && (
              <div className="rounded-lg bg-primary-soft px-3 py-2 text-xs leading-relaxed text-ink">
                Ví dụ — {previewBase.typeName} ngày {previewBase.dateShort}: giá gốc {fmt(previewBase.price)} → {chName} mới <b>{fmt(previewNew)}</b>
                {previewNow !== undefined && <> (hiện tại {fmt(previewNow)} với {signedPct(markup.currentPct)})</>}.
              </div>
            )}
            {pctValidation?.error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs font-medium text-danger">{pctValidation.error}</p>}
            {pctValidation?.deviation && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs font-medium text-ink">{pctValidation.deviation} Bấm Xác nhận hệ thống sẽ hỏi lại trước khi áp dụng.</p>}
            <p className="text-xs text-muted">Đổi % xong, giá của kênh này tính lại ngay theo % mới cho mọi loại phòng và gửi Channex trọn {PRICE_HORIZON_DAYS} ngày tới (ô giá sửa tay giữ nguyên). Giá theo % mới dưới giá sàn hoặc bằng 0 sẽ bị chặn; trên giá trần hệ thống hỏi xác nhận.</p>
            {(pctError || markupError) && <p className="text-sm font-medium text-danger">{pctError || markupError}</p>}
          </div>
          <div className="mt-5 flex gap-3">
            <button onClick={closeMarkup} className="cb-btn-ghost flex-1 px-4 py-2 text-sm">Huỷ bỏ</button>
            <button onClick={() => void applyMarkup()} disabled={!canPlans || mkDisabled || !!pctValidation?.error} className="cb-btn-primary flex-1 px-4 py-2 text-sm disabled:opacity-50">{markupSaving ? "Đang lưu..." : "Xác nhận"}</button>
          </div>
        </div>
      </div>
    );
  }

  // Man hinh tao gia cho kenh (RATES14) — 1 buoc: kenh, loai phong, suy ra tu gia goc, % cong them, xem truoc bang tien that.
  function CreateRateModal() {
    if (!creator) return null;
    const ch = CHANNELS.find((c) => c.code === creator.channelCode);
    const chName = ch?.name ?? creator.channelCode;
    const typeName = roomTypesDb.find((t) => t.id === creator.roomTypeId)?.name ?? creator.roomTypeId;
    const isOta = ch?.type === "ota";
    const webPlan = standardPlanFor("website", creator.roomTypeId);
    const basePrice = webPlan?.prices[creator.date];
    // Gia goc de xem truoc: gia ngay vua bam, khong co thi ngay gan nhat co gia (trong khung hien truoc, roi moi ngay).
    const previewBase = (() => {
      if (!webPlan) return undefined;
      if (basePrice !== undefined) return { dateShort: creator.date.split("-").reverse().join("/"), price: basePrice };
      const d = days.find((x) => webPlan.prices[x] !== undefined)
        ?? Object.keys(webPlan.prices).sort().find((x) => webPlan.prices[x] !== undefined);
      return d ? { dateShort: d.split("-").reverse().join("/"), price: webPlan.prices[d] as number } : undefined;
    })();
    const pct = Number(creatorPct);
    const pctError = creatorPct.trim() === "" || creatorPct.trim() === "-" || creatorPct.trim() === "-." ? "Nhập % cộng thêm hợp lệ." : markupErrorText(pct);
    const pctOk = !pctError;
    const previewPrice = previewBase && pctOk && isOta
      ? applyFormula(previewBase.price, { id: "pv", name: "", kind: "percent", value: pct }, currency)
      : previewBase && !isOta
        ? previewBase.price
        : undefined;
    const noBase = !webPlan || !previewBase;
    const pctValidation = pctOk ? validateChannelPct(creator.channelCode, pct, creator.roomTypeId) : null; // AUDIT1269-20261224
    const canCreate = !creatorSaving && !noBase && (!isOta || pctOk) && !pctValidation?.error;
    const dateShort = creator.date.split("-").reverse().join("/");
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-transparent p-4" onClick={closeCreator}>
        <div className="w-full max-w-md rounded-xl bg-surface p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-ink">Tạo giá cho kênh</h3>
            <button onClick={closeCreator} className="rounded-md px-2 py-1 text-lg font-bold text-muted hover:bg-[var(--nui-bg)]">✕</button>
          </div>
          <div className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Kênh bán</span>
              <span className="font-semibold text-ink">{chName}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Loại phòng</span>
              <span className="font-semibold text-ink">{typeName}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Suy ra từ</span>
              <span className="font-semibold text-ink">Giá gốc</span>
            </div>
            {isOta && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">% cộng thêm</span>
                <div className="flex items-center gap-2">
                  <input disabled={!canPlans}
                    type="text"
                    inputMode="decimal"
                    autoFocus
                    value={creatorPct}
                    onChange={(e) => setCreatorPct(e.target.value)}
                    className="cb-input-pill w-24 px-2 py-1.5 text-right font-semibold"
                  />
                  <span className="text-muted">%</span>
                </div>
              </div>
            )}
            {!isOta && (
              <p className="text-xs text-muted">Giá bằng giá gốc (không cộng thêm).</p>
            )}
            {previewBase && previewPrice !== undefined && (
              <div className="rounded-lg bg-primary-soft px-3 py-2 text-xs leading-relaxed text-ink">
                {chName} {typeName} = Giá gốc {fmt(previewBase.price)} {isOta ? signedPct(pct) : ""} = <b>{fmt(previewPrice)}</b>
                {previewBase.dateShort !== dateShort && <> (giá gốc ngày {previewBase.dateShort})</>}.
              </div>
            )}
            {noBase && (
              <p className="text-sm font-medium text-danger">Chưa có giá gốc cho {typeName} — nhập giá gốc ở hàng Website trước rồi mới tạo giá cho kênh.</p>
            )}
            {pctValidation?.error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs font-medium text-danger">{pctValidation.error}</p>}
            {pctValidation?.deviation && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs font-medium text-ink">{pctValidation.deviation} Bấm Tạo giá hệ thống sẽ hỏi lại trước khi áp dụng.</p>}
            {isOta && <p className="text-xs text-muted">Đổi % ở đây sẽ đổi cho mọi loại phòng của kênh {chName} và gửi Channex trọn {PRICE_HORIZON_DAYS} ngày tới. Giá theo % dưới giá sàn hoặc bằng 0 sẽ bị chặn; trên giá trần hệ thống hỏi xác nhận.</p>}
            {(isOta && pctError) || creatorError ? <p className="text-sm font-medium text-danger">{isOta && pctError ? pctError : creatorError}</p> : null}
          </div>
          <div className="mt-5 flex gap-3">
            <button onClick={closeCreator} className="cb-btn-ghost flex-1 px-4 py-2 text-sm">Huỷ bỏ</button>
            <button onClick={() => void applyCreateRate()} disabled={!canPlans || (!canCreate)} className="cb-btn-primary flex-1 px-4 py-2 text-sm disabled:opacity-50">{creatorSaving ? "Đang tạo..." : "Tạo giá cho kênh"}</button>
          </div>
        </div>
      </div>
    );
  }

  // ---------- luoi gia ----------
  function renderPriceCell(plan: RatePlan | undefined, date: string, channelCode: string, typeId: string) {
    // Kênh chưa có gói giá: hiện nút "— Đặt giá —" mở màn hình tạo giá 1 bước (không tự tạo ngầm khi bấm ô).
    if (!plan && channelCode !== "website") {
      return (
        <div
          key={date}
          onClick={() => void openCreator(channelCode, typeId, date)}
          aria-disabled={!canPlans}
          className={`${canPlans ? "cursor-pointer hover:bg-primary-soft/70" : "cursor-not-allowed"} border-b border-l border-[var(--nui-bg)] px-2 py-2 text-center ${date === todayStr ? "bg-primary-soft/50" : ""}`}
          title={canPlans ? "Chưa có giá cho kênh này — bấm để tạo giá" : "Chưa có giá cho kênh này — vai của bạn chỉ xem, tạo giá cần Quản lý tòa/Admin (rates.plans)"}
        >
          <span className={`inline-block rounded-md border border-dashed border-line px-2 py-0.5 text-[11px] font-semibold ${canPlans ? "text-primary" : "text-muted"}`}>{canPlans ? "— Đặt giá —" : "— Chưa có giá —"}</span>
        </div>
      );
    }
    const r = plan ? restrictions[keyOf(plan.id, date)] : undefined;
    const isEditing = !!plan && editing?.planId === plan.id && editing?.date === date;
    const price = plan ? priceForCell(plan, date) : undefined;
    // Gia sua tay: dinh nghia dung chung isManualOverride (khop popup + man ra soat).
    const isOverride = !!plan && isManualOverride(plan, date);
    const derivedPct = plan?.derivedFromId ? getFormula(plan.formulaId)?.value : undefined;
    const ib = inventoryBlockOn(invBlocks, channelCode, typeId, date);
    const webPlan = channelCode === "website" ? undefined : standardPlanFor("website", typeId);
    const webPrice = webPlan?.prices[date];
    const chType = CHANNELS.find((c) => c.code === channelCode)?.type;
    const cheaperThanWebsite = chType === "ota" && price !== undefined && webPrice !== undefined && price < webPrice;
    const saved = plan ? justSaved.has(keyOf(plan.id, date)) : false;
    const badges: string[] = [];
    if (r?.minStay !== undefined && r.minStay > 1) badges.push(`*${r.minStay}`);
    if (r?.maxStay !== undefined) badges.push(`≤${r.maxStay}`);
    if (r?.cta) badges.push("CTA");
    if (r?.ctd) badges.push("CTD");
    const hasRestr = !!r && Object.keys(r).length > 0;
    const priceTextCls = cheaperThanWebsite ? "text-danger" : plan?.derivedFromId ? "text-muted" : "text-ink";
    const priceWeightCls = channelCode === "website" ? "font-bold" : "font-semibold";

    if (isEditing && plan) {
      const hasValue = plan.derivedFromId ? isOverride : plan.prices[date] !== undefined;
      const editNum = editValue.trim() === "" ? undefined : Number(parsePriceInput(editValue, currency));
      const editSafety = editNum !== undefined && Number.isFinite(editNum) ? safetyMessage(editNum, plan.roomTypeId) : null; // AUDIT1269-20261224
      return (
        <div key={date} className="border-b border-l border-[var(--nui-bg)] bg-surface px-1 py-1 text-center outline outline-2 -outline-offset-2 outline-primary">
          <input disabled={!canRatesEdit} onPaste={cellMinus.paste} onBeforeInput={cellMinus.beforeInput} onDrop={cellMinus.drop} onInput={cellMinus.input}
            autoFocus
            type="text"
            inputMode="numeric"
            value={editValue}
            onChange={(e) => { setEditValue(moneyInputText(e.target.value, currency)); setEditError(""); }}
            onFocus={(e) => e.target.select()}
            onBlur={() => commitEdit(false)}
            onKeyDown={(e) => { cellMinus.keyDown(e);
              if (e.key === "Enter") { e.preventDefault(); commitEdit(false); }
              else if (e.key === "Escape") cancelEdit();
              else if (e.key === "Tab") { e.preventDefault(); commitEdit(true); }
            }}
            aria-invalid={!!editError || !!editSafety || cellMinus.minusAttempt || isNegativeMoneyText(editValue)}
            className={`w-full rounded-md border px-1 py-1 text-center text-sm font-semibold tabular-nums text-ink outline-none ${editError || editSafety || cellMinus.minusAttempt || isNegativeMoneyText(editValue) ? "border-danger" : "border-primary"}`}
          />
          {price !== undefined && <div className="mt-0.5 text-[10px] text-muted">Giá cũ: {fmt(price)}</div>}
          {(editError || editSafety || cellMinus.minusAttempt || isNegativeMoneyText(editValue)) && <div className="mt-0.5 text-[10px] font-medium text-danger">{editError || editSafety || NEGATIVE_MONEY_ERROR}</div>}
          {hasValue && (
            <button disabled={!canRatesEdit}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { clearPrice(plan.id, date); cancelEdit(); }}
              className="mt-0.5 text-[10px] font-semibold text-primary hover:underline"
              title={plan.derivedFromId ? "Xoá giá sửa tay, về lại giá tự tính" : "Xoá giá ngày này"}
            >
              {plan.derivedFromId ? "↩ về tự tính" : "Xoá giá"}
            </button>
          )}
        </div>
      );
    }

    return (
      <div
        key={date}
        onClick={() => void openQuickUpdate(channelCode, typeId, date)}
        aria-disabled={pricingReadOnly}
        className={`relative ${pricingReadOnly ? "cursor-not-allowed" : "cursor-pointer hover:bg-primary-soft/70"} border-b border-l border-[var(--nui-bg)] px-2 py-3 text-center ${r?.stopSell || ib ? "bg-danger-soft" : saved ? "bg-success-soft" : date === todayStr ? "bg-primary-soft/50" : ""}`}
        title={
          pricingReadOnly
            ? "Chỉ xem giá — sửa giá cần Quản lý tòa/Admin (rates.edit), đóng bán/hạn chế cần FO Supervisor trở lên"
            : isOverride
            ? plan?.derivedFromId
              ? "Giá sửa tay — bấm để xem, sửa hoặc xoá về giá tự tính."
              : "Giá sửa tay — bấm để xem, sửa hoặc xoá về giá gốc."
            : plan?.derivedFromId
              ? `Giá tự tính từ giá gốc${derivedPct !== undefined ? ` +${derivedPct}%` : ""} — bấm để đặt giá riêng (sửa tay), đổi % ở đầu hàng.`
              : undefined
        }
      >
        {isOverride && plan && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); void openQuickUpdate(channelCode, typeId, date); }}
            aria-label={`Giá sửa tay ${price !== undefined ? fmt(price) : ""} ${currency} ngày ${date.split("-").reverse().join("/")} — bấm để xem, sửa hoặc xoá về giá tự tính`}
            className="absolute right-0.5 top-0.5 rounded px-0.5 text-[9px] leading-none text-ink hover:bg-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            title="Giá sửa tay — bấm để xem, sửa hoặc xoá về giá tự tính"
          >
            ▲
          </button>
        )}
        {ib ? (
          <div className="text-[11px] font-semibold text-muted">
            ĐÓNG BÁN
            <div className="text-[10px] font-medium">{ib.scope === "channel" ? "(đóng theo kênh)" : "(đóng cả loại phòng)"}{r?.stopSell ? " + theo gói" : ""}</div>
          </div>
        ) : r?.stopSell ? (
          <div className="text-[11px] font-semibold text-danger">ĐÓNG BÁN<div className="text-[10px] font-medium">(đóng theo gói)</div></div>
        ) : (
          <>
            <div className={`text-[12px] tabular-nums ${priceWeightCls} ${priceTextCls}`}>
              {price !== undefined ? fmt(price) : <span className="font-normal text-subtle">—</span>}
            </div>
            {hasRestr && badges.length > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  if (plan) { popMinus.reset(); setPopRestrError(""); setPopInvalidField(null); setPopCell({ planId: plan.id, date, x: rect.left, y: rect.bottom + 6 }); }
                }}
                className="mt-0.5 rounded bg-warning-soft px-1 text-[10px] font-bold text-warning"
                title={canStopSell ? "Có hạn chế ngày này — bấm để xem và sửa" : "Có hạn chế ngày này — bấm để xem (vai của bạn không sửa được hạn chế)"}
              >
                {badges.join(" · ")}
              </button>
            )}
          </>
        )}
      </div>
    );
  }

  // Doi % cong them cua 1 kenh (RATES11) — % chi dat o Lich gia, khong dat o trang Kenh ban nua.
  // Cap nhat formula cua goi chuan suy ra cua kenh (moi loai phong 1 goi); gia kenh tinh lai tu dong theo cong thuc moi roi gui len Channex.
  async function setChannelMarkup(channelCode: string, pct: number): Promise<boolean> {
    if (!canPlans) return false;
    if (markupErrorText(pct)) return false; // REG40FIX-20261216
    const formulaId = pct > 0 ? `f-plus${pct}` : pct < 0 ? `f-minus${-pct}` : undefined;
    const targets = roomTypesDb
      .map((t) => standardPlanFor(channelCode, t.id))
      .filter((p): p is RatePlan => !!p && !!p.derivedFromId);
    if (targets.length === 0) return false;
    const oldPct = getFormula(targets[0].formulaId)?.value ?? 0;
    if (oldPct === pct) return true;
    // AUDIT1269-20261224: chan cuoi san/tran/<=0 tren 550 ngay (xac nhan lech da hoi o noi goi).
    const validation = validateChannelPct(channelCode, pct);
    if (validation.error) { setDbError(validation.error); return false; }
    const ids = targets.map((p) => p.id);
    const { error } = await supabase.from("rate_plans").update({ formula_id: formulaId ?? null }).in("id", ids);
    if (error) {
      setDbError("Đổi % cộng thêm không thành công: " + error.message);
      return false;
    }
    setPlans((prev) => prev.map((p) => (ids.includes(p.id) ? { ...p, formulaId } : p)));
    // AUDIT1269-20261224: doi % anh huong moi ngay tuong lai — xep hang tron 550 ngay, khong chi 14 ngay dang xem.
    queueChannexDates(horizonDates(todayStr), HOTEL_ID, { ratePlanIds: ids });
    const chName = CHANNELS.find((c) => c.code === channelCode)?.name ?? channelCode;
    await writeAuditLog({
      hotelId: HOTEL_ID,
      accountId: ACCOUNT_ID,
      action: "price_updated",
      entityType: "rate_price",
      entityId: channelCode,
      summary: `Đổi % cộng thêm kênh ${chName}: ${oldPct}% → ${pct}% (giá kênh tính lại theo % mới)`,
      details: { channelCode, oldPct, newPct: pct },
    });
    logChange(`Đổi % cộng thêm kênh ${chName}: ${oldPct}% → ${pct}%`);
    showToast(`Đã đổi % cộng thêm kênh ${chName} thành ${pct}% — giá kênh đã tính lại, đang gửi Channex ${PRICE_HORIZON_DAYS} ngày tới.`);
    return true;
  }

  function renderPriceRows(channelCode: string, typeId: string) {
    const plan = standardPlanFor(channelCode, typeId);
    const ch = CHANNELS.find((c) => c.code === channelCode);
    const formulaPct = plan?.derivedFromId
      ? getFormula(plan.formulaId)?.value
      : getFormula(CHANNEL_FORMULA[channelCode])?.value;
    const isBase = channelCode === "website";
    return (
      <div className="contents" key={`${channelCode}|${typeId}`}>
        <div className={`sticky left-0 z-10 border-b shadow-[2px_0_4px_rgba(23,41,62,0.05)] border-[var(--nui-bg)] px-3 py-3 ${isBase ? "bg-primary-soft" : "bg-surface-muted"}`}>
          <div className={`flex items-center gap-1.5 text-sm ${isBase ? "font-bold text-ink" : "font-medium text-muted"}`}>
            {isBase ? "★ " : <span className="pl-4" />}
            {ch?.name ?? channelCode}
            {!isBase && (
              <button disabled={!canPlans}
                onClick={() => openMarkup(channelCode, formulaPct ?? 0)}
                className="rounded bg-primary-soft px-1.5 py-0.5 text-[11px] font-bold text-primary hover:bg-primary hover:text-white disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-primary-soft disabled:hover:text-primary"
                title={canPlans ? "Bấm để đổi % cộng thêm của kênh này" : "Chỉ xem % kênh — đổi % cần Quản lý tòa/Admin (rates.plans)"}
              >
                {formulaPct !== undefined ? signedPct(formulaPct) : "±0%"}
              </button>
            )}
          </div>
        </div>
        {days.map((date) => renderPriceCell(plan, date, channelCode, typeId))}
      </div>
    );
  }

  function renderAvailabilitySlimRow(typeId: string) {
    const left = roomsLeftByType[typeId] ?? [];
    return (
      <div className="contents" key={`avl-${typeId}`}>
        <div className="sticky left-0 z-10 border-b shadow-[2px_0_4px_rgba(23,41,62,0.05)] border-[var(--nui-bg)] bg-surface px-3 py-2.5 pl-9 text-xs text-muted">Còn trống</div>
        {days.map((date, i) => {
          const n = left[i] ?? 0;
          const detail = availabilityByType[typeId]?.[i];
          return (
            <div key={date} title={availabilityTitle(detail)} className={`border-b border-l border-[var(--nui-bg)] px-2 py-2.5 text-center text-xs font-semibold tabular-nums ${n <= 0 ? "bg-warning-soft text-danger" : "text-muted"}`}>
              {n < 0 ? `Thừa ${-n}` : n}
            </div>
          );
        })}
      </div>
    );
  }

  // ---------- luoi "Ban phong theo loai phong" (RATES15) ----------
  // Moi loai phong chi 2 dong (Phong trong + Gia ban). Ten loai phong + ma + nut thu gon
  // om ca 2 dong (gridRow span 2) — khong con dong tieu de nhom rieng.
  function renderTypeGroup(t: RoomType) {
    const collapsed = collapsedTypes.has(t.id);
    const left = roomsLeftByType[t.id] ?? [];
    // Kênh đang xem: 1 kênh, hoặc tất cả các kênh (mỗi kênh 1 dòng giá).
    const priceChannels = selectedChannel === "all" ? CHANNELS : CHANNELS.filter((c) => c.code === selectedChannel);
    const rowSpan = (showAvailRow ? 1 : 0) + priceChannels.length;
    const toggleCollapse = () =>
      setCollapsedTypes((prev) => {
        const next = new Set(prev);
        if (next.has(t.id)) next.delete(t.id);
        else next.add(t.id);
        return next;
      });
    const nameInner = (
      <div className="flex items-start gap-1.5">
        <button
          onClick={toggleCollapse}
          className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-line bg-surface text-xs font-bold text-muted"
          title={collapsed ? "Mở ra xem giá" : "Thu gọn loại phòng này"}
        >
          {collapsed ? "+" : "−"}
        </button>
        <div className="min-w-0">
          <div className="text-[12px] font-bold leading-tight text-ink">{t.name}</div>
          {t.code ? <div className="text-[10px] font-medium text-muted">Mã: {t.code}</div> : null}
        </div>
      </div>
    );
    if (collapsed) {
      const prices = priceChannels.flatMap((ch) => {
        const p = standardPlanFor(ch.code, t.id);
        if (!p) return [];
        return days.map((d) => priceForCell(p, d)).filter((v): v is number => v !== undefined);
      });
      const lo = prices.length > 0 ? Math.min(...prices) : undefined;
      const hi = prices.length > 0 ? Math.max(...prices) : undefined;
      const rangeText = lo !== undefined && hi !== undefined ? (lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}`) : null;
      const singlePlan = priceChannels.length === 1 ? standardPlanFor(priceChannels[0].code, t.id) : undefined;
      return (
        <div className="contents" key={t.id}>
          <div
            className="sticky left-0 z-10 border-b border-[var(--nui-bg)] bg-primary-soft px-3 py-2 shadow-[2px_0_4px_rgba(23,41,62,0.05)]"
            style={{ gridColumn: "span 2" }}
          >
            {nameInner}
          </div>
          <div
            className="border-b border-l border-[var(--nui-bg)] px-3 py-2 text-[12px] text-muted"
            style={{ gridColumn: `span ${days.length}` }}
          >
            {rangeText ? (
              <>Giá {selectedChannel === "all" ? "tất cả kênh" : CHANNELS.find((c) => c.code === selectedChannel)?.name ?? selectedChannel}: {rangeText}</>
            ) : singlePlan ? (
              "Chưa có giá trong khoảng này"
            ) : priceChannels.length === 1 ? (
              <button disabled={!canPlans}
                onClick={() => void openCreator(selectedChannel, t.id, days[0])}
                className="rounded-md border border-dashed border-line px-2 py-0.5 text-xs font-semibold text-primary hover:bg-primary-soft disabled:cursor-not-allowed disabled:text-muted disabled:hover:bg-transparent"
                title={canPlans ? "Bấm để tạo giá cho kênh này" : "Chưa có giá — vai của bạn chỉ xem, tạo giá cần Quản lý tòa/Admin (rates.plans)"}
              >
                {canPlans ? "— Đặt giá —" : "— Chưa có giá —"}
              </button>
            ) : (
              "Chưa có giá trong khoảng này"
            )}
          </div>
        </div>
      );
    }
    return (
      <div className="contents" key={t.id}>
        <div
          className="sticky left-0 z-10 border-b border-[var(--nui-bg)] bg-primary-soft px-3 py-2 shadow-[2px_0_4px_rgba(23,41,62,0.05)]"
          style={{ gridColumn: "1", gridRow: `span ${rowSpan}` }}
        >
          {nameInner}
        </div>
        {showAvailRow && (
          <>
            <div className="sticky left-[140px] z-10 border-b border-[var(--nui-bg)] bg-surface px-3 py-2 text-[12px] font-semibold text-muted shadow-[2px_0_4px_rgba(23,41,62,0.05)]">
              Phòng trống
            </div>
            {days.map((date, i) => {
              const n = left[i] ?? 0;
              const detail = availabilityByType[t.id]?.[i];
              return (
                <div
                  key={date}
                  title={availabilityTitle(detail)}
                  className={`border-b border-l border-[var(--nui-bg)] px-2 py-2 text-center text-[12px] font-semibold tabular-nums ${n <= 0 ? "bg-warning-soft text-danger" : "text-muted"}`}
                >
                  {n < 0 ? `Thừa ${-n}` : n}
                </div>
              );
            })}
          </>
        )}
        {priceChannels.map((ch) => {
          const plan = standardPlanFor(ch.code, t.id);
          // % cua rieng goi nay (co the khac nhau theo loai phong) — khong dung % chung cua kenh.
          const pct = plan?.derivedFromId
            ? getFormula(plan.formulaId)?.value
            : ch.code === "website" ? undefined : channelCurrentPct(ch.code);
          return (
            <div className="contents" key={ch.code}>
              <div className="sticky left-[140px] z-10 border-b border-[var(--nui-bg)] bg-surface px-3 py-2 shadow-[2px_0_4px_rgba(23,41,62,0.05)]">
                <div className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
                  {ch.name}
                  {plan && (
                    <button
                      disabled={pricingReadOnly}
                      onClick={() => void openQuickUpdate(ch.code, t.id, days[0])}
                      className="rounded p-0.5 text-muted hover:bg-primary-soft hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted"
                      title={pricingReadOnly ? "Chỉ xem giá — sửa giá cần Quản lý tòa/Admin, đóng bán/hạn chế cần FO Supervisor trở lên" : "Sửa nhanh cả hàng giá này"}
                    >
                      <IconEdit className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="whitespace-nowrap text-[11px] font-medium text-muted">
                  Giá bán ({currency})
                  {ch.code === "website" ? " ★" : ch.code === "frontdesk" ? " ±0%" : pct !== undefined ? ` ${signedPct(pct)}` : ""}
                </div>
              </div>
              {days.map((date) => renderPriceCell(plan, date, ch.code, t.id))}
            </div>
          );
        })}
      </div>
    );
  }

  // ---------- bang rieng 1 kenh o tab "Ban phong theo kenh" ----------
  // ---------- tab "Ban phong theo kenh" (RATES18): SO LUONG PHONG, khong phai gia ----------
  // Moi loai phong 1 dong: chon kenh o dropdown rieng, xem so phong con trong cua kenh do.
  // O = 0 to vang (het phong); o "DONG BAN" la kenh dang dong ban. Bam 1 o de mo cua so Dong ban.
  function renderChannelInventory() {
    return (
      <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
        <div className="grid min-w-[1340px]" style={gridColsInv}>
          {DateHeader({ label: "Loại phòng", labelSpan: 2 })}
          {visibleTypes.map((t) => {
            const chCode = rowChannel(t.id);
            const left = roomsLeftByType[t.id] ?? [];
            return (
              <div className="contents" key={t.id}>
                <div className="sticky left-0 z-10 border-b border-[var(--nui-bg)] bg-surface px-3 py-2 shadow-[2px_0_4px_rgba(23,41,62,0.05)]">
                  <div className="text-[12px] font-bold leading-tight text-ink">{t.name}</div>
                  {t.code ? <div className="text-[10px] text-muted">Mã: {t.code}</div> : null}
                </div>
                <div className="sticky left-[180px] z-10 border-b border-[var(--nui-bg)] bg-surface px-3 py-2 shadow-[2px_0_4px_rgba(23,41,62,0.05)]">
                  <select
                    value={chCode}
                    onChange={(e) => setChannelByType((prev) => ({ ...prev, [t.id]: e.target.value }))}
                    className="w-full rounded-lg border border-line bg-surface px-2 py-1 text-[12px] font-semibold text-primary outline-none focus:border-primary"
                    title="Chọn kênh để xem số phòng còn trống của kênh đó"
                  >
                    {CHANNELS.map((c) => (
                      <option key={c.code} value={c.code}>{c.name}</option>
                    ))}
                  </select>
                  <div className="mt-1 text-[11px] font-medium text-muted">Phòng trống</div>
                </div>
                {days.map((date, i) => {
                  const n = left[i] ?? 0;
                  const c = closedOn(chCode, t.id, date); // STOPSYN1-20261219: ca dong theo goi lan theo kenh
                  const closed = !!c.ib || c.plan;
                  const src = c.ib && c.plan ? "(gói + kênh)" : c.ib ? "(theo kênh)" : "(theo gói)";
                  return (
                    <div
                      key={date}
                      onClick={() => openInvForCell(chCode, t.id, date)}
                      aria-disabled={!canStopSell}
                      className={`${canStopSell ? "cursor-pointer hover:bg-primary-soft/70" : "cursor-not-allowed"} border-b border-l border-[var(--nui-bg)] px-2 py-2 text-center text-[12px] font-semibold tabular-nums ${closed ? "bg-danger-soft text-danger" : n <= 0 ? "bg-warning-soft text-danger" : "text-ink"}`}
                      title={!canStopSell ? "Chỉ xem tồn/đóng bán — đóng/mở bán cần FO Supervisor trở lên (availability.stop_sell)" : closed ? `Kênh này đang đóng bán ngày này ${src} — bấm để xem/xoá đóng bán` : n < 0 ? availabilityTitle(availabilityByType[t.id]?.[i]) : n === 0 ? "Hết phòng — bấm để đóng/mở bán kênh này ngày này" : `Còn ${n} phòng — bấm để đóng bán kênh này ngày này`}
                    >
                      {closed ? <span className="text-[11px]">ĐÓNG BÁN<div className="text-[10px] font-medium">{src}</div></span> : n < 0 ? `Thừa ${-n}` : n}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function renderChannelTable(channelCode: string) {
    const ch = CHANNELS.find((c) => c.code === channelCode);
    const isBase = channelCode === "website";
    const pct = isBase ? undefined : channelCurrentPct(channelCode);
    return (
      <div key={channelCode}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="text-[15px] font-bold text-ink">{isBase ? "★ " : ""}{ch?.name ?? channelCode}</span>
          {!isBase && (
            <button disabled={!canPlans}
              onClick={() => openMarkup(channelCode, pct ?? 0)}
              className="rounded bg-primary-soft px-1.5 py-0.5 text-[11px] font-bold text-primary hover:bg-primary hover:text-white disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-primary-soft disabled:hover:text-primary"
              title={canPlans ? "Bấm để đổi % cộng thêm của kênh này" : "Chỉ xem % kênh — đổi % cần Quản lý tòa/Admin (rates.plans)"}
            >
              {pct !== undefined ? signedPct(pct) : "±0%"}
            </button>
          )}
          {!isBase && (
            <span className="text-xs text-muted">
              Giá tự tính từ giá gốc {pct !== undefined ? signedPct(pct) : "±0%"}{pricingReadOnly ? " — vai của bạn chỉ xem." : " — bấm ô để đặt giá riêng."}
            </span>
          )}
        </div>
        <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
          <div className="grid min-w-[1264px]" style={gridColsChannel}>
            {DateHeader({ label: "Loại phòng", labelSpan: 1 })}
            {visibleTypes.map((t) => {
              const plan = standardPlanFor(channelCode, t.id);
              return (
                <div className="contents" key={t.id}>
                  <div className="sticky left-0 z-10 border-b border-[var(--nui-bg)] bg-surface px-3 py-2 shadow-[2px_0_4px_rgba(23,41,62,0.05)]">
                    <div className="text-[12px] font-bold leading-tight text-ink">{t.name}</div>
                    {t.code ? <div className="text-[10px] text-muted">Mã: {t.code}</div> : null}
                  </div>
                  {days.map((date) => renderPriceCell(plan, date, channelCode, t.id))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ---------- luoi gop kieu RATES14 (muc "Tat ca" o tab "Ban phong theo kenh") ----------
  function renderCombinedGrid() {
    return (
      <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
        <div className="grid min-w-[1264px]" style={gridColsChannel}>
          {DateHeader({ label: "Ngày →", labelSpan: 1 })}
          {visibleTypes.map((t) => (
            <div key={t.id} className="contents">
              {TypeHeader({ t })}
              {days.map((d) => (
                <div key={d} className="border-b border-l border-[var(--nui-bg)] bg-primary-soft" />
              ))}
              {!collapsedTypes.has(t.id) && (
                <>
                  {renderAvailabilitySlimRow(t.id)}
                  {CHANNELS.map((c) => renderPriceRows(c.code, t.id))}
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ---------- hop thoai Cap nhat hang loat (RATES15): 4 cau hoi ----------
  // Ap dung cho kenh dang chon o dropdown Kenh ban; luu bang dung duong luu hien co
  // (upsert rate_prices nhu applyQuickUpdate cho gia, setRestriction cho ngung ban / min-stay).
  // ---------- render ----------
  if (loading) return <p className="p-6 text-sm text-muted">Đang tải lịch giá...</p>;
  return (
    <div>
      {dbError && <p className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Lỗi cơ sở dữ liệu: {dbError}</p>}
      {pricingReadOnly && (
        <p className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-ink">
          <b>Chỉ xem giá:</b> vai của bạn ({perms.roleName || "hiện tại"}) không sửa được ô giá, % kênh hay đóng bán ở tòa này.
          Sửa giá cần Quản lý tòa/Admin; đóng bán/hạn chế cần FO Supervisor trở lên.
        </p>
      )}
      {(openFilter || showLegend || showLog) && (
        <div
          className="fixed inset-0 z-20"
          onClick={() => { setOpenFilter(null); setShowLegend(false); setShowLog(false); }}
        />
      )}
      {Toolbar()}
      {mainTab === "byType" && (
        <>
          <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
            <div className="grid min-w-[1280px]" style={gridColsType}>
              {DateHeader({ label: "Loại phòng", labelSpan: 2 })}
              {visibleTypes.map((t) => renderTypeGroup(t))}
            </div>
          </div>
          {showHint && (
            <p className="mt-2 text-xs text-muted">
              Dòng “Giá bán” hiện giá {selectedChannel === "all" ? "của tất cả các kênh (mỗi kênh 1 dòng)" : `của kênh ${CHANNELS.find((c) => c.code === selectedChannel)?.name ?? selectedChannel}`} (đổi ở dropdown Kênh bán). Giá kênh tự tính từ giá gốc (hàng Website, có ★) theo % cộng thêm ở đầu bảng kênh. {pricingReadOnly ? "Vai của bạn chỉ xem các ô giá này, không bấm sửa được." : "Kênh chưa có giá thì bấm “— Đặt giá —” để tạo giá. Bấm ô giá để đặt giá riêng cho kênh đó — thành giá sửa tay (tam giác đen ở góc ô), chỉ kênh đó đổi, các kênh khác không đổi; bấm nút “Xoá giá riêng” trong popup để về lại giá tự tính."}
            </p>
          )}
        </>
      )}

      {mainTab === "byChannel" && (
        <>
          <div className="mt-4">{renderChannelInventory()}</div>
          {showHint && (
            <p className="mt-2 text-xs text-muted">
              Mỗi loại phòng chọn 1 kênh ở dropdown “Chọn kênh” để xem số phòng còn trống của kênh đó. Ô = 0 tô vàng (hết phòng); ô “ĐÓNG BÁN” là kênh đang đóng bán ngày đó. {canStopSell ? "Bấm 1 ô để mở cửa sổ Đóng bán cho kênh + loại phòng + ngày đó." : "Vai của bạn chỉ xem tồn/đóng bán, không bấm sửa được."} Giá bán xem ở tab “Bán phòng theo loại phòng”.
            </p>
          )}
        </>
      )}

      {InvModal()}
      {OverridesModal()}
      {RestrictionPopover()}
      {QuickUpdateModal()}
      {MarkupModal()}
      {CreateRateModal()}
      {deviationConfirm && (
        <ConfirmDialog
          message={deviationConfirm.message}
          confirmLabel="Vẫn lưu"
          onConfirm={() => answerDeviation(true)}
          onCancel={() => answerDeviation(false)}
        />
      )}
    </div>
  );
}
