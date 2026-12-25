// AUDIT1278-20261225 — bulk: san/0 chan cung; tran + lech >30% tick xac nhan trong bang xem truoc.
"use client";
// AUDIT1277-20261225 — nut copy chep o dau tien da nhap trong khoang dang hien (khong chi Thu 2), chi chep sang cac thu dang hien; doi khoang/kenh/tab xoa nhap an con sot.
// AUDIT1276-20261225 — chip loai phong la button that, khong long trong button cha; X bo chon bang chuot/phim.
// AUDIT1269-20261224 — xac nhan tung ngay gia cu->moi truoc khi ap dung, danh dau ghi de gia sua tay, chan gia <=0/san, tren tran/lech >30% phai tick xac nhan rieng, audit old/new/nguoi lam, xep hang Channex du moi o; han che giu nguyen.
// AUDIT1257-20261223 — vai chi xem mo thang URL hang loat (Ke toan): banner giai thich tung tab can quyen gi, o nhap da disabled khong con im lang.
// AUDIT1257-20261223 — FO Supervisor KHONG sua gia hang loat: tab Gia khoa, moi duong ghi gia/hoan tac/tao goi deu chan theo rates.edit/rates.plans.
// AUDIT1256-20261223 — Hang loat: Gia can rates.edit, Han che/dong ban can availability.stop_sell, Phong trong (chan phong) can availability.block.
// AUDIT1251-20261222 — dong phong hang loat ca 2 loai deu tru ton + day Channex (ke ca hoan tac).
// AUDIT1222-20261221 — xoa gia (hoan tac) giu han che: price=NULL thay vi xoa ca dong rate_prices.
// CHANCERT5-20261221 — nhap bulk giu qua kenh/tab/che do/khoang ngay, 1 nut luu ca dot + 1 lan xep hang Channex.
// VERCELFIX2-20261221 — ban bulk moi nhat (STOPSYN1+BULKFIX2+CHANPART2+CURR3): pending Promise<boolean>, het loi TS2345 boolean/void khi build Vercel.
// STOPSYN1-20261219 — mo ban go CA dong theo kenh + dong theo goi trong 1 lan; dong ban ngay chi dong theo goi van tao ban ghi dong theo kenh; mo 1 kenh OTA khi dang dong ca loai phong thi tach giu cac kenh con lai.
// BULKFIX2-20261219 — sua savedTypes ngoai pham vi dong ban + pending Promise<boolean>.
// CHANPART2-20261219 — max-stay nhap 0 = bo gioi han, delta dung goi da sua.
// CURR3-20261218 — tien te khach san VND/USD dung luat so le.
// NOMINUS2-20261217 — thu nhap dau tru o gia/so dem/so phong thi o do + khoa luu toi khi xoa trong o.
// SPLITFIX1 — loader phan trang ORDER BY on dinh.
// BULK12 — app/[hotelId]/rates/bulk/page.tsx (Trang rieng Cap nhat gia hang loat, toi gian kieu ezCloud + chon nhanh khoang ngay)
// BULK12 (2026-11-25): them tab "Han che" (ngay o toi thieu + dong ban) ben canh tab "Gia"; mo thang tab Han che bang ?tab=restrictions&mode=stop_sell|min_stay.
// BULK15 — gop BULKGRID1 (chi hien cot thu co that) + BULK14 (ghi nhat ky tab Han che); dong/mo ban ghi dung action stop_sell_set/removed.
// BULK16 — luu han che (min-stay) RIENG khoi gia: ghi price = NULL (giu gia da luu neu co), khong con khoa gia suy ra; o chua co gia van luu duoc.
// BULKTAB36 — tab "Phong trong" thanh tab that trong trang (dong phong hang loat de giam so phong ban); bo tab "Gioi han ban" (gioi han so luong theo kenh khong co trong mo hinh — allotment da bo theo thiet ke 2026-10-22, ban theo kenh dieu khien o trang Kenh ban).
// MOCKFIX32 — khoi tao plans/roomTypesDb rong + hien "Dang tai..." den khi tai xong (het nhap nhay du lieu mau nhu lo #31 o Dashboard/Lich gia).
// Khong the card: loai phong + ten loai sat trai, cac o theo thu trong khoang chum phai; Master hien cong thuc suy ra; nut nhanh 30/90/180 ngay, 1 nam, 500 ngay; o nhap hien dau cham ngan cach hang nghin khi go.
// Gia goc = gia Website; kenh khac suy ra theo % hoa hong, nhap tay la override (xoa de ve lai gia suy ra).

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useToast } from "@/components/Toast";
import {
  CHANNELS,
  CHANNEL_FORMULA,
  applyFormula,
  getFormula,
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
import { holdOn, isActiveBooking, isHoldLive, validateBlock } from "@/lib/booking-rules";
import { supabase } from "@/lib/supabase";
import { writeAuditLog } from "@/lib/audit-log";
import { PRICE_DEVIATION_CONFIRM_PCT, needsPriceDeviationConfirm, priceCeilingWarning, priceDeviationPct, priceSafetyError } from "@/lib/pricing-safety"; // AUDIT1269
import { currentHotelId } from "@/lib/current-hotel";
import { beginChannexQueueBatch, endChannexQueueBatch, queueChannexDates, rangeDates } from "@/lib/channex-outbox";
import { DateRangePicker } from "@/components/DatePicker";
import { IconZap } from "@/components/icons";
import { NEGATIVE_MONEY_ERROR, formatMoneyInput, isNegativeMoneyText, moneyInputText, unsignedIntegerText, useMinusAttempt } from "@/lib/money-input"; // CURR1-20261218

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

// ---------- date helpers (giong Lich gia) ----------
const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const WEEKDAY_FULL = ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
const dayParts = (d: string) => {
  const date = new Date(d + "T00:00:00");
  return { wd: WEEKDAYS[date.getDay()], dow: date.getDay() };
};
const fmt = (n: number, currency = "VND") => currency.toUpperCase() === "VND" ? Math.round(n).toLocaleString("vi-VN") : n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}); // CURR1-20261218

// CURR1-20261218: VND nguyen, USD 456.23.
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
// Nhan + mo ta ngan cho tung che do o tab Han che — hien ngay duoi
// o chon de nguoi dung thay ro minh dang sua han che nao.
const RESTR_MODE_LABEL: Record<RestrMode, string> = {
  min_stay: "Ngày ở tối thiểu",
  max_stay: "Ngày ở tối đa",
  cta: "Đóng ngày đến (CTA)",
  ctd: "Đóng ngày đi (CTD)",
  stop_sell: "Ngừng bán / Mở bán lại",
};
const RESTR_MODE_HINT: Record<RestrMode, string> = {
  min_stay: "Khách phải ở ít nhất từng này đêm nếu nhận phòng vào ngày đó.",
  max_stay: "Khách không được ở quá từng này đêm nếu nhận phòng vào ngày đó.",
  cta: "Khách không được nhận phòng vào những ngày đã đóng.",
  ctd: "Khách không được trả phòng vào những ngày đã đóng.",
  stop_sell: "Đóng hoặc mở bán phòng trên kênh đã chọn cho từng thứ trong tuần.",
};
type CellKey = string; // `${planId}|${date}`
const keyOf = (planId: string, date: string): CellKey => `${planId}|${date}`;
type UndoCell = { planId: string; date: string; price?: number; hadPrice: boolean };
// CHANCERT5: 1 dot bulk gom nhieu kenh/loai phong/truong/khoang ngay nhu
// khoang cap nhat Cloudbeds; doi kenh/tab/che do chi chuyen nhap vao dot.
type PriceTarget = { typeId: string; date: string; value: number };
type RestrTarget = { typeId: string; date: string; kind: RestrMode; value?: number; wantBlocked?: boolean; wantOn?: boolean };
type AvailTarget = { typeId: string; roomNumber: string; date: string };
type StagedOp =
  | { kind: "price"; channel: string; range: { from: string; to: string }; targets: PriceTarget[] }
  | { kind: "restrictions"; channel: string; mode: RestrMode; range: { from: string; to: string }; targets: RestrTarget[] }
  | { kind: "availability"; range: { from: string; to: string }; targets: AvailTarget[]; shortfalls: { typeId: string; date: string; wanted: number; got: number }[]; availKind: "out_of_order" | "out_of_service" };

// AUDIT1269: 1 dong xem truoc gia tung ngay truoc khi ap dung.
type PricePreviewRow = { channel: string; channelName: string; typeId: string; typeName: string; date: string; oldPrice?: number; newPrice: number; manualOverride: boolean; deviationPct: number | null; needsDeviation: boolean; overCeiling: boolean; ceiling?: number; unchanged: boolean; error: string | null };
const inputCls = "rounded-lg border border-line px-2 py-2 text-ink outline-none focus:border-primary";
const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // T2..CN

export default function BulkRatesPage() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canRatesEdit = perms.can("rates.edit");
  const canPlans = perms.can("rates.plans"); // AUDIT1257: tao goi gia moi can rates.plans
  const canStopSell = perms.can("availability.stop_sell");
  const canBlock = perms.can("availability.block");
  const canBulkTab = (tab: "price" | "restrictions" | "availability") => tab === "price" ? canRatesEdit : tab === "restrictions" ? canStopSell : canBlock;
  const [currency, setCurrency] = useState("VND"); // CURR1-20261218
  useEffect(() => { supabase.from("hotels").select("currency").eq("id", HOTEL_ID).maybeSingle().then(({data}) => { if (data?.currency) setCurrency(data.currency as string); }); }, [HOTEL_ID]);

  const [plans, setPlans] = useState<RatePlan[]>([]);
  const [roomTypesDb, setRoomTypesDb] = useState<RoomType[]>([]);
  const [loading, setLoading] = useState(true);
  const [restrictions, setRestrictions] = useState<Record<CellKey, Restriction>>({});
  const [overrides, setOverrides] = useState<Record<CellKey, number>>({}); // gia sua tay cua goi suy ra
  const [storedPrices, setStoredPrices] = useState<Record<CellKey, number | null>>({}); // gia goc luu trong rate_prices (null = dong chi co han che, khong khoa gia)
  const [basePeriods, setBasePeriods] = useState<BaseRatePeriod[]>([]); // giai doan gia goc (Base Rate)
  const [dbError, setDbError] = useState("");

  const [channel, setChannel] = useState<string>("website");
  const [typeIds, setTypeIds] = useState<string[]>([]); // rong = tat ca loai phong
  const [range, setRange] = useState<{ from: string; to: string }>(() => nextMonthRange());
  const [values, setValues] = useState<Record<string, string>>({}); // `${typeId}|${dow}` -> gia nhap
  const [bigTab, setBigTab] = useState<"price" | "restrictions" | "availability">("price");
  const [restrMode, setRestrMode] = useState<RestrMode>("min_stay");
  const [invBlocks, setInvBlocks] = useState<InventoryBlock[]>([]); // cac block dong ban
  const [restrValues, setRestrValues] = useState<Record<string, string>>({}); // `${typeId}|${dow}` -> so dem toi thieu nhap
  const [maxValues, setMaxValues] = useState<Record<string, string>>({}); // `${typeId}|${dow}` -> so dem toi da nhap
  const [ctaValues, setCtaValues] = useState<Record<string, "on" | "off">>({}); // `${typeId}|${dow}` -> "on" = dong ngay den, "off" = mo ngay den (khong co = giu nguyen)
  const [ctdValues, setCtdValues] = useState<Record<string, "on" | "off">>({}); // `${typeId}|${dow}` -> "on" = dong ngay di, "off" = mo ngay di (khong co = giu nguyen)
  const [stopValues, setStopValues] = useState<Record<string, "block" | "unblock">>({}); // `${typeId}|${dow}` -> "block" = dong ban, "unblock" = mo lai (khong co = giu nguyen)
  const [roomsDb, setRoomsDb] = useState<Room[]>([]);
  const [roomBlocksDb, setRoomBlocksDb] = useState<RoomBlock[]>([]);
  const [holdsDb, setHoldsDb] = useState<RoomHold[]>([]);
  const [reservationsDb, setReservationsDb] = useState<Reservation[]>([]);
  const [availValues, setAvailValues] = useState<Record<string, string>>({}); // `${typeId}|${dow}` -> so phong muon dong
  const [availKind, setAvailKind] = useState<"out_of_order" | "out_of_service">("out_of_order");
  const [showTypeFilter, setShowTypeFilter] = useState(false);
  const [stagedOps, setStagedOps] = useState<StagedOp[]>([]); // CHANCERT5
  const [priceConfirm, setPriceConfirm] = useState<{ ops: StagedOp[]; rows: PricePreviewRow[] } | null>(null); // AUDIT1269
  const [deviationAck, setDeviationAck] = useState(false); // AUDIT1269: tick rieng cho o lech >30%
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const { showToast } = useToast();
  const ensuringRef = useRef<Set<string>>(new Set());
  const priceMinus = useMinusAttempt(); // NOMINUS2-20261217: tab Gia
  const restrMinus = useMinusAttempt(); // NOMINUS2-20261217: tab Han che (so dem min/max)
  const availMinus = useMinusAttempt(); // NOMINUS2-20261217: tab Phong trong (so phong dong)
  // CHANCERT5: ban sao dong bo ngay de cac dot trong cung 1 lan luu khong
  // doc state cu roi de mat truong/dot truoc (gia + min-stay cung o...).
  const plansRef = useRef<RatePlan[]>([]); const overridesRef = useRef<Record<CellKey, number>>({});
  const storedPricesRef = useRef<Record<CellKey, number | null>>({}); const restrictionsRef = useRef<Record<CellKey, Restriction>>({});
  const invBlocksRef = useRef<InventoryBlock[]>([]); const roomBlocksRef = useRef<RoomBlock[]>([]);
  useEffect(() => { plansRef.current = plans; }, [plans]);
  useEffect(() => { overridesRef.current = overrides; }, [overrides]);
  useEffect(() => { storedPricesRef.current = storedPrices; }, [storedPrices]);
  useEffect(() => { restrictionsRef.current = restrictions; }, [restrictions]);
  useEffect(() => { invBlocksRef.current = invBlocks; }, [invBlocks]);
  useEffect(() => { roomBlocksRef.current = roomBlocksDb; }, [roomBlocksDb]);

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
      const [typesRes, plansRes, baseRes, invRes, roomsRes] = await Promise.all([
        supabase.from("room_types").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID).order("number"),
      ]);
      // Don dat phong + phong da gan + lan chan phong (can de tinh phong con trong
      // va kiem tra trung khi dong phong). Supabase tra toi da 1000 dong/lan — lay theo trang.
      // Bang reservation_rooms khong co hotel_id nen tai het roi loc theo don cua khach san nay.
      let allResRows: { id: string; guest_name: string; guest_phone: string; channel_code: string; payment_collector: string; room_type_id: string; rate_plan_id: string; check_in: string; check_out: string; adults: number; children: number; total_amount: number; paid_amount: number; status: string; booked_at: string; note: string }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, from + 999);
        if (error) { setDbError(error.message ?? "Không đọc được đơn đặt phòng"); return; }
        allResRows = [...allResRows, ...(data ?? [])];
        if (!data || data.length < 1000) break;
      }
      let allRrRows: { reservation_id: string; room_number: string }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("reservation_rooms").select("reservation_id, room_number").order("reservation_id", { ascending: true }).order("room_number", { ascending: true }).range(from, from + 999);
        if (error) { setDbError(error.message ?? "Không đọc được phòng đã gán"); return; }
        allRrRows = [...allRrRows, ...(data ?? [])];
        if (!data || data.length < 1000) break;
      }
      let allBlockRows: { id: string; room_number: string; from_date: string; to_date: string; kind: string; reason: string }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, from + 999);
        if (error) { setDbError(error.message ?? "Không đọc được lần chặn phòng"); return; }
        allBlockRows = [...allBlockRows, ...(data ?? [])];
        if (!data || data.length < 1000) break;
      }
      let allHoldRows: { id: string; room_number: string; from_date: string; to_date: string; guest_name: string | null; guest_phone: string | null; reason: string | null; expires_at: string; status: string }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id", { ascending: true }).range(from, from + 999);
        if (error) { setDbError(error.message ?? "Không đọc được lần giữ phòng"); return; }
        allHoldRows = [...allHoldRows, ...(data ?? [])];
        if (!data || data.length < 1000) break;
      }
      const loadErr = plansRes.error ?? baseRes.error ?? invRes.error ?? roomsRes.error;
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
            .order("rate_plan_id").order("date")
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
      setRoomsDb((roomsRes.data ?? []).map((r) => ({
        number: r.number,
        roomTypeId: r.room_type_id,
        housekeepingStatus: r.housekeeping_status as Room["housekeepingStatus"],
      })));
      setRoomBlocksDb(allBlockRows.map((b) => ({
        id: b.id,
        roomNumber: b.room_number,
        from: b.from_date,
        to: b.to_date,
        kind: b.kind as RoomBlock["kind"],
        reason: b.reason ?? "",
      })));
      setHoldsDb(allHoldRows.map((h) => ({
        id: h.id,
        roomNumber: h.room_number,
        from: h.from_date,
        to: h.to_date,
        guestName: h.guest_name ?? "",
        guestPhone: h.guest_phone ?? "",
        reason: h.reason ?? "",
        expiresAt: h.expires_at,
        status: h.status as RoomHold["status"],
      })).filter((h) => isHoldLive(h)));
      const roomsMap = new Map<string, string[]>();
      for (const row of allRrRows) {
        const list = roomsMap.get(row.reservation_id) ?? [];
        list.push(row.room_number);
        roomsMap.set(row.reservation_id, list);
      }
      setReservationsDb(allResRows.map((r) => ({
        id: r.id,
        guestName: r.guest_name,
        guestPhone: r.guest_phone ?? "",
        channelCode: r.channel_code,
        paymentCollector: r.payment_collector as Reservation["paymentCollector"],
        roomNumbers: roomsMap.get(r.id) ?? [],
        roomTypeId: r.room_type_id,
        ratePlanId: r.rate_plan_id ?? "",
        checkIn: r.check_in,
        checkOut: r.check_out,
        guests: (r.adults ?? 0) + (r.children ?? 0),
        adults: r.adults,
        children: r.children,
        totalAmount: r.total_amount,
        paidAmount: r.paid_amount,
        status: r.status as Reservation["status"],
        createdAt: String(r.booked_at).slice(0, 10),
        note: r.note ?? undefined,
      })));
    })().finally(() => setLoading(false));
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
    } else if (tab === "availability") setBigTab("availability");
  }, []);

  // Gia hien thi cua 1 o: goi goc lay gia sua tay (neu co), khong co thi gia goc
  // theo giai doan + % cua chinh goi do (neu co); goi suy ra tinh tu gia goc
  // (+ cong thuc), gia sua tay thang. (Goi goc khong doc thang plan.prices vi
  // plan.prices da nap san gia goc theo giai doan — doc thang se bo qua %.)
  function priceForCell(plan: RatePlan, date: string): number | undefined {
    if (!plan.derivedFromId) {
      const stored = storedPricesRef.current[keyOf(plan.id, date)];
      if (stored !== undefined && stored !== null) return stored;
      const bp = basePeriods.find((x) => x.roomTypeId === plan.roomTypeId && x.from <= date && date <= x.to);
      if (!bp) return undefined;
      const f = getFormula(plan.formulaId);
      return f ? applyFormula(bp.price, f, currency) : bp.price;
    }
    return resolvePlanPrice(plan, date, plansRef.current.length ? plansRef.current : plans, overridesRef.current, basePeriods, currency);
  }

  // ---------- Supabase: save one cell (price + restrictions giu nguyen) ----------
  async function persistCell(planId: string, date: string, price: number | null, restr?: Restriction): Promise<boolean> { // CURR2-20261218
    // AUDIT1257: doi GIA (khac gia da luu) can rates.edit; giu nguyen gia
    // de sua han che thi stop_sell duoc (FO Supervisor dong ban/min-stay).
    if (!canRatesEdit && price !== (storedPricesRef.current[keyOf(planId, date)] ?? null)) {
      setDbError("Vai của bạn không có quyền sửa giá hàng loạt (rates.edit) — chỉ Quản lý tòa/Admin. Hạn chế/đóng bán vẫn sửa được ở tab Hạn chế.");
      return false;
    }
    const r = restr ?? restrictionsRef.current[keyOf(planId, date)] ?? {}; // CHANCERT5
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
    if (error) { setDbError("Lưu giá không thành công: " + error.message); return false; }
    storedPricesRef.current = { ...storedPricesRef.current, [keyOf(planId, date)]: price };
    restrictionsRef.current = { ...restrictionsRef.current, [keyOf(planId, date)]: r };
    setStoredPrices(storedPricesRef.current); setRestrictions(restrictionsRef.current);
    queueChannexDates([date], HOTEL_ID, { ratePlanIds: [planId] });
    return true;
  }

  // Tra ve promise cua lenh ghi DB de saveAll cho ghi xong that moi bao "Da luu".
  function applyPrice(plan: RatePlan, date: string, price: number): Promise<boolean> {
    if (plan.derivedFromId) { overridesRef.current = { ...overridesRef.current, [keyOf(plan.id, date)]: price }; setOverrides(overridesRef.current); }
    else { plansRef.current = plansRef.current.map((p) => (p.id === plan.id ? { ...p, prices: { ...p.prices, [date]: price } } : p)); setPlans(plansRef.current); }
    return persistCell(plan.id, date, price);
  }

  function setPrice(planId: string, date: string, price: number) {
    if (!canRatesEdit) return; // AUDIT1257: ke ca hoan tac gia
    const plan = plans.find((p) => p.id === planId);
    if (!plan) return;
    applyPrice(plan, date, price);
  }

  function clearPrice(planId: string, date: string) {
    if (!canRatesEdit) return; // AUDIT1257: xoa gia/hoan tac can rates.edit
    const plan = (plansRef.current.length ? plansRef.current : plans).find((p) => p.id === planId);
    if (!plan) return;
    // Goi suy ra: xoa gia sua tay de o ve lai gia suy ra; goi goc: xoa gia luon.
    // AUDIT1222: dong bo ca ref (CHANCERT5) — chi doi state thi priceForCell
    // doc ref cu, gia vua xoa van hien lai trong cung phien.
    if (plan.derivedFromId) {
      const next = { ...overridesRef.current };
      delete next[keyOf(planId, date)];
      overridesRef.current = next;
      setOverrides(next);
    } else {
      plansRef.current = (plansRef.current.length ? plansRef.current : plans).map((p) => {
        if (p.id !== planId) return p;
        const next = { ...p.prices };
        delete next[date];
        return { ...p, prices: next };
      });
      setPlans(plansRef.current);
    }
    // AUDIT1222: o con han che (dong ban/min/max/CTA/CTD) thi chi xoa gia
    // (price = NULL, giu nguyen han che) — xoa ca dong se mat luon han che.
    // Khong han che moi xoa dong nhu cu.
    const r = restrictionsRef.current[keyOf(planId, date)] ?? {};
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
        const next = { ...storedPricesRef.current };
        if (hasRestriction) next[keyOf(planId, date)] = null;
        else delete next[keyOf(planId, date)];
        storedPricesRef.current = next;
        setStoredPrices(next);
        queueChannexDates([date], HOTEL_ID, { ratePlanIds: [planId] });
      }
    });
  }

  // ---------- goi chuan cua kenh ----------
  // Gia kenh = goi chuan duy nhat: goi goc (khong ke thua, uu tien chi phong), neu khong co thi goi suy ra theo cong thuc cua kenh.
  function standardPlanFor(channelCode: string, roomTypeId: string): RatePlan | undefined {
    const cands = (plansRef.current.length ? plansRef.current : plans).filter((p) => p.channelCode === channelCode && p.roomTypeId === roomTypeId);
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
    if (!canPlans) { // AUDIT1257: FO Supervisor khong tu tao goi gia qua tab Han che
      setDbError("Kênh này chưa có gói giá chuẩn — cần Quản lý tòa/Admin tạo gói trước (rates.plans).");
      return undefined;
    }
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
      plansRef.current = [...plansRef.current, np]; setPlans(plansRef.current);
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
        if (!raw || !/^\d+(\.\d{1,2})?$/.test(raw)) continue;
        const value = Number(raw);
        for (const date of rangeDates(range.from, range.to)) {
          if (dayParts(date).dow === dow) list.push({ typeId: type.id, date, value });
        }
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTypes, range, values]);

  // NOMINUS2-20261217: o nao am (gia/so dem/so phong) hoac so dem = 0 thi
  // hien loi + chan ca dot luu, khong luu phan con lai roi bo qua o sai.
  const bulkInvalidCells = (map: Record<string, string>, min: number) =>
    Object.entries(map).filter(([, v]) => v.trim() !== "" && (isNegativeMoneyText(v) || Number(v) < min));
  // AUDIT1269: gia <=0 hoac ngoai san/tran cua loai phong thi chan ngay
  // o o nhap (khong cho gom dot/luu), dung luat chung pricing-safety.
  const priceSafetyBulkError = (() => {
    for (const [k, v] of Object.entries(values)) {
      if (!v.trim() || !/^\d+(\.\d{1,2})?$/.test(v.trim())) continue;
      const typeId = k.split("|")[0];
      if (!selectedTypes.some((t) => t.id === typeId)) continue; // chi chan loai dang chon se luu
      const err = priceBlockError(typeId, Number(v));
      if (err) return `${roomTypesDb.find((t) => t.id === typeId)?.name ?? typeId}: ${err}`;
    }
    return "";
  })();
  const bulkError =
    priceMinus.minusAttempt || restrMinus.minusAttempt || availMinus.minusAttempt
      ? NEGATIVE_MONEY_ERROR
      : priceSafetyBulkError
      ? priceSafetyBulkError
      : bulkInvalidCells(values, 0).length > 0
      ? `Có ${bulkInvalidCells(values, 0).length} ô giá âm — ${NEGATIVE_MONEY_ERROR}`
      : bulkInvalidCells(restrValues, 1).length > 0
        ? `Có ${bulkInvalidCells(restrValues, 1).length} ô số đêm tối thiểu không hợp lệ — phải là số nguyên từ 1 trở lên, không được nhập số âm.`
        : bulkInvalidCells(maxValues, 0).length > 0
          ? `Có ${bulkInvalidCells(maxValues, 0).length} ô số đêm tối đa không hợp lệ — nhập số nguyên từ 1 trở lên, hoặc 0 để bỏ giới hạn, không được nhập số âm.`
          : bulkInvalidCells(availValues, 0).length > 0
            ? `Có ${bulkInvalidCells(availValues, 0).length} ô số phòng đóng âm — không được nhập số âm, nhập số phòng từ 0 trở lên.`
            : "";

  const targetsCurrent = targets; const channelCurrent = channel; const rangeCurrent = range; // CHANCERT5
  // AUDIT1278: san chan cung, tran canh bao; lay tu loai phong (priceFloor/priceCeiling);
  // san/tran = 0 hoac chua dat thi khong ap (chi chan gia <= 0).
  function priceBlockError(typeId: string, value: number): string | null {
    const t = roomTypesDb.find((x) => x.id === typeId);
    const min = t?.priceFloor && t.priceFloor > 0 ? t.priceFloor : undefined;
    const max = t?.priceCeiling && t.priceCeiling > 0 ? t.priceCeiling : undefined;
    if (!priceSafetyError(value, { min, max })) return null;
    if (!Number.isFinite(value) || value <= 0) return "Giá phải lớn hơn 0. Muốn ngừng bán hãy dùng Đóng bán, không nhập giá 0.";
    return `Giá ${fmt(value, currency)} thấp hơn giá sàn ${fmt(min ?? 0, currency)} của loại phòng này — không lưu được.`;
  }
  // AUDIT1269: dung danh sach tung ngay gia cu -> gia moi cho ca dot
  // (gom moi kenh/loai phong da xep + phan dang nhap). O trung nhau
  // trong dot thi gia cu cua lan sau la gia moi cua lan truoc.
  function buildPricePreview(ops: StagedOp[]): PricePreviewRow[] {
    const rows: PricePreviewRow[] = [];
    const simulated = new Map<string, number | undefined>();
    const manualSeen = new Set<string>();
    for (const op of ops) {
      if (op.kind !== "price") continue;
      const opChName = CHANNELS.find((c) => c.code === op.channel)?.name ?? op.channel;
      for (const t of op.targets) {
        const plan = standardPlanFor(op.channel, t.typeId);
        const k = `${op.channel}|${t.typeId}|${t.date}`;
        const oldPrice = simulated.has(k) ? simulated.get(k) : plan ? priceForCell(plan, t.date) : undefined;
        const stored = plan ? storedPricesRef.current[keyOf(plan.id, t.date)] : undefined;
        const manualOverride = stored !== undefined && stored !== null && !manualSeen.has(k);
        if (manualOverride) manualSeen.add(k);
        rows.push({
          channel: op.channel, channelName: opChName, typeId: t.typeId,
          typeName: roomTypesDb.find((x) => x.id === t.typeId)?.name ?? t.typeId,
          date: t.date, oldPrice, newPrice: t.value, manualOverride,
          deviationPct: priceDeviationPct(oldPrice, t.value),
          needsDeviation: needsPriceDeviationConfirm(oldPrice, t.value),
          overCeiling: !!priceCeilingWarning(t.value, { max: roomTypesDb.find((x) => x.id === t.typeId)?.priceCeiling }),
          ceiling: roomTypesDb.find((x) => x.id === t.typeId)?.priceCeiling,
          unchanged: oldPrice !== undefined && oldPrice === t.value,
          error: priceBlockError(t.typeId, t.value),
        });
        simulated.set(k, t.value);
      }
    }
    return rows;
  }
  // ---------- luu hang loat (co tien trinh + Hoan tac) ----------
  async function saveAll(op?: Extract<StagedOp, { kind: "price" }>, batch = false): Promise<boolean> {
    if (!canRatesEdit) { showToast("Cập nhật giá hàng loạt cần Quản lý tòa/Admin (rates.edit).", "error"); return false; }
    const targets = op?.targets ?? targetsCurrent; const channel = op?.channel ?? channelCurrent;
    const range = op?.range ?? rangeCurrent; const chName = CHANNELS.find((c) => c.code === channel)?.name ?? channel;
    if (!batch && bulkError) { showToast(bulkError, "error"); return false; }
    if (targets.length === 0 || (!batch && saving)) return false;
    // AUDIT1269: chan ca dot truoc khi ghi bat ki o nao neu co gia
    // <=0/san (ke ca dot da xep tu truoc khi doi san).
    for (const t of targets) {
      const err = priceBlockError(t.typeId, t.value);
      if (err) {
        const msg = `Không lưu giá: ${roomTypesDb.find((x) => x.id === t.typeId)?.name ?? t.typeId} · ${chName} · ${t.date}: ${err}`;
        setDbError(msg); showToast(msg, "error"); return false;
      }
    }
    if (!batch) setSaving(true);
    setProgress(0);
    const snap = new Map<string, UndoCell>();
    const planCache = new Map<string, RatePlan | undefined>();
    // AUDIT1269: ghi lai tung o cu->moi de audit dung o da luu that.
    type PriceChange = { date: string; channel: string; roomTypeId: string; roomTypeName: string; ratePlanId: string; oldPrice: number | null; newPrice: number; manualOverrideOverwritten: boolean; deviationPct: number | null };
    const pending: { promise: Promise<boolean>; change: PriceChange }[] = [];
    const successfulChanges: PriceChange[] = [];
    const simulatedOld = new Map<string, number | undefined>();
    let done = 0;
    let failed = 0; // CURR2-20261218
    // Ghi theo nhom 10 o: vua khong dong qua nhieu lenh cung luc, vua cho ghi xong that moi bao "Da luu".
    const flush = async () => {
      if (pending.length === 0) return;
      const batchPending = pending.splice(0);
      const results = await Promise.all(batchPending.map((x) => x.promise));
      results.forEach((ok, i) => { if (ok) successfulChanges.push(batchPending[i].change); else failed++; });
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
      // AUDIT1269: gia cu lay truoc khi ghi; o trung trong dot lay gia
      // moi cua lan truoc lam gia cu. Gia da luu tay (stored) bi ghi
      // de thi danh dau trong audit. persistCell giu nguyen han che.
      const oldPrice = simulatedOld.has(k) ? simulatedOld.get(k) : priceForCell(plan, t.date);
      const storedBefore = storedPricesRef.current[k];
      const pct = priceDeviationPct(oldPrice, t.value);
      pending.push({
        promise: applyPrice(plan, t.date, t.value),
        change: {
          date: t.date, channel, roomTypeId: t.typeId,
          roomTypeName: roomTypesDb.find((x) => x.id === t.typeId)?.name ?? t.typeId,
          ratePlanId: plan.id, oldPrice: oldPrice ?? null, newPrice: t.value,
          manualOverrideOverwritten: !simulatedOld.has(k) && storedBefore !== undefined && storedBefore !== null,
          deviationPct: pct === null ? null : Math.round(pct * 10) / 10,
        },
      });
      simulatedOld.set(k, t.value);
      done++;
      if (pending.length >= 10) await flush();
    }
    await flush();
    setProgress(100);
    const typeNames = [...new Set(targets.map((t) => t.typeId))].map((id) => roomTypesDb.find((t) => t.id === id)?.name ?? id).join(", ");
    if (successfulChanges.length > 0) {
      // AUDIT1269: audit kem tung o cu->moi + nguoi lam (writeAuditLog
      // tu ghi actor_name/user_id; details ghi them id/email nguoi lam).
      let actorUserId: string | null = null; let actorEmail: string | null = null;
      try { const { data } = await supabase.auth.getUser(); actorUserId = data.user?.id ?? null; actorEmail = data.user?.email ?? null; } catch { /* audit van ghi duoc nho actor_name */ }
      const manualCount = successfulChanges.filter((c) => c.manualOverrideOverwritten).length;
      const deviationCount = successfulChanges.filter((c) => c.deviationPct !== null && c.deviationPct > PRICE_DEVIATION_CONFIRM_PCT).length;
      writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "price_updated", entityType: "rate_price", entityId: channel,
        summary: `Đổi giá hàng loạt ${typeNames} · ${chName} · ${range.from} ~ ${range.to} (${successfulChanges.length} ô${manualCount ? `, ghi đè ${manualCount} giá sửa tay` : ""}${deviationCount ? `, ${deviationCount} ô lệch >${PRICE_DEVIATION_CONFIRM_PCT}%` : ""})`,
        details: {
          channel, roomTypeIds: [...new Set(targets.map((t) => t.typeId))], from: range.from, to: range.to,
          days: new Set(successfulChanges.map((c) => c.date)).size, cells: successfulChanges.length, failedCells: failed,
          manualOverridesOverwritten: manualCount, deviationCells: deviationCount,
          actorUserId, actorEmail, changes: successfulChanges,
        },
      });
      // AUDIT1269: persistCell da xep hang tung o; xep lai toan bo ngay/
      // goi/loai phong da luu that de chac chan khong sot o nao (hang
      // doi tu dedupe, gia tri khong doi se bi loai o outbox).
      queueChannexDates(
        [...new Set(successfulChanges.map((c) => c.date))], HOTEL_ID,
        { ratePlanIds: [...new Set(successfulChanges.map((c) => c.ratePlanId))], roomTypeIds: [...new Set(successfulChanges.map((c) => c.roomTypeId))] },
      );
    }
    if (failed > 0) { // CURR2-20261218: khong bao thanh cong gia
      showToast(`Lưu giá thất bại ${failed}/${done} ô — giá chưa vào database, xem lỗi ở trên rồi lưu lại.`, "error");
      if (!batch) { setSaving(false); setProgress(0); } return false;
    }
    if (!batch) showToast(`Đã lưu ${done} ô giá ${chName} · ${typeNames} — sẽ đồng bộ lên Channex trong ít phút.`, "success", () => {
      snap.forEach((cell) => {
        if (cell.hadPrice && cell.price !== undefined) setPrice(cell.planId, cell.date, cell.price);
        else clearPrice(cell.planId, cell.date);
      });
      showToast("Đã hoàn tác.");
    });
    if (!batch) { setValues({}); setSaving(false); setProgress(0); }
    return true;
  }

  function toggleType(id: string) {
    if (!stageCurrent()) return; // CHANCERT5
    setTypeIds((prev) => {
      const all = roomTypesDb.map((t) => t.id);
      const cur = prev.length === 0 ? all : prev;
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      return next.length === all.length ? [] : next;
    });
  }

  // AUDIT1277: cac thu co that trong khoang dang chon, theo thu tu cot hien.
  function visibleDowList(): number[] {
    if (!range.from || !range.to || range.to < range.from) return DOW_ORDER;
    const set = new Set<number>();
    for (const date of rangeDates(range.from, range.to)) set.add(dayParts(date).dow);
    return DOW_ORDER.filter((dow) => set.has(dow));
  }
  // O nguon copy = o dau tien da nhap trong cac cot dang hien. Khoang
  // bat dau Thu 4 thi chep tu Thu 4, khong doi o Thu 2 dang bi an.
  function copySourceValue(map: Record<string, string>, typeId: string): string {
    for (const dow of visibleDowList()) {
      const v = (map[`${typeId}|${dow}`] ?? "").trim();
      if (v) return v;
    }
    return "";
  }
  function copyFirstEntered(
    map: Record<string, string>,
    setMap: Dispatch<SetStateAction<Record<string, string>>>,
    typeId: string,
  ) {
    const source = copySourceValue(map, typeId);
    if (!source) return;
    const dows = visibleDowList();
    setMap((prev) => {
      const next = { ...prev };
      for (const dow of dows) next[`${typeId}|${dow}`] = source;
      return next;
    });
  }

  function copyMonday(typeId: string) {
    if (!canRatesEdit) return;
    copyFirstEntered(values, setValues, typeId);
  }

  // Chon nhanh khoang ngay: bat dau tu ngay bat dau dang chon, keo dai N ngay (khong can bam lich).
  function setQuickRange(days: number) {
    const from = range.from || isoLocal(new Date());
    const d = new Date(from + "T00:00:00");
    d.setDate(d.getDate() + days - 1);
    if (stageCurrent()) setRange({ from, to: isoLocal(d) }); // CHANCERT5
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
  // STOPSYN1-20261219: chi dong theo kenh (inventory_blocks) — dung de biet
  // ngay da dong theo goi nhung chua co ban ghi dong theo kenh.
  function isDateChannelBlocked(typeId: string, date: string): boolean {
    return !!inventoryBlockOn(invBlocks, channel, typeId, date);
  }

  // Ngay dau tien co thu do trong khoang co dang dong ban khong.
  function currentWeekdayBlocked(typeId: string, dow: number): boolean {
    if (!range.from || !range.to || range.to < range.from) return false;
    for (const date of rangeDates(range.from, range.to)) {
      if (dayParts(date).dow === dow) return isDateBlocked(typeId, date);
    }
    return false;
  }

  // ---------- tab Phong trong ----------
  // So phong con trong cua 1 loai phong vao 1 ngay — giong cong thuc o Lich gia
  // AUDIT1251: ca 2 loai chan phong deu tru, don dang giu tru — giong Lich phong/wizard/Channex.
  const roomTypeOf = (num: string) => roomsDb.find((r) => r.number === num)?.roomTypeId;
  function availOn(typeId: string, date: string): number {
    const typeRooms = roomsDb.filter((r) => r.roomTypeId === typeId);
    const sellable = typeRooms.filter((r) => r.housekeepingStatus !== "out_of_order" && !roomBlockOn(roomBlocksDb, r.number, date)).length; // AUDIT1251
    const held = typeRooms.filter((r) => holdOn(holdsDb, r.number, date)).length;
    let used = 0;
    for (const r of reservationsDb) {
      if (!isActiveBooking(r)) continue;
      if (!(r.checkIn <= date && date < r.checkOut)) continue;
      const inType = r.roomNumbers.filter((n) => roomTypeOf(n) === typeId).length;
      used += inType > 0 ? inType : r.roomNumbers.length === 0 && r.roomTypeId === typeId ? 1 : 0;
    }
    return sellable - held - used;
  }
  // So phong con trong nho nhat cua 1 thu trong khoang ngay — hien nho duoi o nhap.
  function currentWeekdayAvail(typeId: string, dow: number): number | undefined {
    if (!range.from || !range.to || range.to < range.from) return undefined;
    let min: number | undefined = undefined;
    for (const date of rangeDates(range.from, range.to)) {
      if (dayParts(date).dow !== dow) continue;
      const v = availOn(typeId, date);
      min = min === undefined ? v : Math.min(min, v);
    }
    return min;
  }
  // Chep so phong Thu 2 sang cac ngay con lai (giong copyRestrMonday).
  function copyAvailMonday(typeId: string) {
    if (!canBlock) return;
    copyFirstEntered(availValues, setAvailValues, typeId);
  }

  // Doi tab / doi che do thi xoa gia tri da nhap o tab/che do cu de khong luu nham.
  function switchBigTab(tab: "price" | "restrictions" | "availability") {
    if (tab === "price" && !canRatesEdit) { showToast("Sửa giá hàng loạt cần Quản lý tòa/Admin (rates.edit). FO Supervisor chỉ đóng bán/hạn chế và chặn phòng.", "error"); return; } // AUDIT1257
    if (tab === bigTab || !stageCurrent()) return; // CHANCERT5: giu nhap vao dot
    setBigTab(tab);
  }
  // AUDIT1257: khong co rates.edit thi khong dung o tab Gia (mac dinh cu).
  useEffect(() => {
    if (!perms.loading && !canRatesEdit && bigTab === "price") setBigTab(canStopSell ? "restrictions" : "availability");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perms.loading, canRatesEdit, canStopSell]);
  function switchRestrMode(mode: RestrMode) {
    if (mode === restrMode || !stageCurrent()) return; // CHANCERT5
    setRestrMode(mode);
    showToast(`Đã chọn: ${RESTR_MODE_LABEL[mode]}.`, "info");
  }

  // Chep so dem toi thieu Thu 2 sang cac ngay con lai (giong copyMonday cua tab Gia).
  function copyRestrMonday(typeId: string) {
    if (!canStopSell) return;
    copyFirstEntered(restrValues, setRestrValues, typeId);
  }

  // Chep so dem toi da Thu 2 sang cac ngay con lai (giong copyRestrMonday).
  function copyMaxMonday(typeId: string) {
    if (!canStopSell) return;
    copyFirstEntered(maxValues, setMaxValues, typeId);
  }

  // Chon nhanh cho CTA/CTD (giong setStopQuick): bat cho cac ngay
  // chon, tat cac ngay con lai (thay toan bo lua chon cu).
  function setBoolQuick(mode: "cta" | "ctd", kind: "all" | "weekday" | "weekend") {
    if (!canStopSell) return;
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
    if (!canStopSell) return;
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
  const visibleDows = useMemo(() => visibleDowList(), [range.from, range.to]); // AUDIT1277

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
          const value = Number(raw); // CHANPART1: 0 = bo gioi han toi da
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
            // STOPSYN1-20261219: dong ban = tao ban ghi dong theo kenh ke ca khi
            // ngay da dong theo goi; mo ban = khi con dong o bat ki cap nao.
            const needsChange = wantBlocked ? !isDateChannelBlocked(type.id, date) : isDateBlocked(type.id, date);
            if (needsChange) list.push({ typeId: type.id, date, kind: "stop_sell", wantBlocked });
          }
        }
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bigTab, restrMode, selectedTypes, range, restrValues, maxValues, ctaValues, ctdValues, stopValues, invBlocks, channel, restrictions, plans]);

  // So lan chan phong se tao (de mo/khoa nut Cap nhat): moi o nhap N phong
  // tren 1 thu -> N phong x moi ngay co thu do trong khoang. Phong duoc chon
  // tu dong (so nho truoc) trong so phong dang trong vao ngay do; ngay nao
  // khong du phong trong thi chi dong so phong con lai (ghi vao shortfalls).
  const availTargets = useMemo(() => {
    const list: { typeId: string; roomNumber: string; date: string }[] = [];
    const shortfalls: { typeId: string; date: string; wanted: number; got: number }[] = [];
    if (bigTab !== "availability") return { list, shortfalls };
    if (!range.from || !range.to || range.to < range.from) return { list, shortfalls };
    for (const type of selectedTypes) {
      const total = roomsDb.filter((r) => r.roomTypeId === type.id).length;
      for (let dow = 0; dow <= 6; dow++) {
        const raw = (availValues[`${type.id}|${dow}`] ?? "").trim();
        if (!raw || !/^\d+$/.test(raw)) continue;
        const want = Math.min(Number(raw), total);
        if (want < 1) continue;
        for (const date of rangeDates(range.from, range.to)) {
          if (dayParts(date).dow !== dow) continue;
          const free = roomsDb
            .filter((r) => r.roomTypeId === type.id)
            .map((r) => r.number)
            .filter((num) => !roomBlockOn(roomBlocksDb, num, date) && !reservationsDb.some((res) => isActiveBooking(res) && res.roomNumbers.includes(num) && res.checkIn <= date && date < res.checkOut))
            .sort();
          const picked = free.slice(0, want);
          if (picked.length < want) shortfalls.push({ typeId: type.id, date, wanted: want, got: picked.length });
          for (const num of picked) list.push({ typeId: type.id, roomNumber: num, date });
        }
      }
    }
    return { list, shortfalls };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bigTab, selectedTypes, range, availValues, roomsDb, roomBlocksDb, reservationsDb]);

  const restrTargetsCurrent = restrTargets; const restrModeCurrent = restrMode; // CHANCERT5
  // ---------- luu hang loat tab Han che (co Hoan tac) ----------
  async function saveRestrictions(op?: Extract<StagedOp, { kind: "restrictions" }>, batch = false): Promise<boolean> {
    if (!canStopSell) { showToast("Đóng bán/hạn chế cần FO Supervisor trở lên (availability.stop_sell).", "error"); return false; }
    const restrTargets = op?.targets ?? restrTargetsCurrent; const channel = op?.channel ?? channelCurrent;
    const restrMode = op?.mode ?? restrModeCurrent; const range = op?.range ?? rangeCurrent;
    const chName = CHANNELS.find((c) => c.code === channel)?.name ?? channel;
    const isOta = CHANNELS.find((c) => c.code === channel)?.type === "ota";
    if (!batch && bulkError) { showToast(bulkError, "error"); return false; }
    if ((!batch && saving) || restrTargets.length === 0) return false;
    if (!batch) setSaving(true);
    setProgress(0);
    if (restrMode === "min_stay") {
      const snap = new Map<string, { planId: string; date: string; oldRestr?: Restriction; hadRow: boolean; oldPrice: number | null }>();
      const planCache = new Map<string, RatePlan | undefined>();
      const pending: Promise<boolean>[] = []; let failed = 0; // BULKFIX1
      let done = 0;
      const changedDates = new Set<string>();
      const savedTypes = new Set<string>();
      const savedDates = new Set<string>();
      const flush = async () => {
        if (pending.length === 0) return;
        const results = await Promise.all(pending.splice(0));
        failed += results.filter((ok) => !ok).length; // BULKFIX1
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
        const storedPrice = storedPricesRef.current[k] ?? null;
        if (!snap.has(k)) snap.set(k, { planId: plan.id, date: t.date, oldRestr: restrictionsRef.current[k] ? { ...restrictionsRef.current[k] } : undefined, hadRow: storedPricesRef.current[k] !== undefined, oldPrice: storedPrice });
        const r = { ...(restrictionsRef.current[k] ?? {}), minStay: t.value };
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
      if (failed > 0) { showToast(`Lưu hạn chế thất bại ${failed}/${done} ô — chưa vào database, lưu lại.`, "error"); if (!batch) { setSaving(false); setProgress(0); } return false; }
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
      if (!batch) showToast(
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
      if (!batch) setRestrValues({});
    } else if (restrMode === "stop_sell") {
      // Dong ban: lap ke hoach tren ban sao invBlocks roi moi ghi DB — tach block dai
      // nhieu ngay khi bo tick 1 ngay giua (giu lai cac ngay con lai van dong).
      const scope = isOta ? "channel" : "room_type";
      const createdIds: string[] = [];
      const deletedBlocks: InventoryBlock[] = [];
      let working = [...invBlocksRef.current]; // CHANCERT5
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
        } else if (!t.wantBlocked) {
          // STOPSYN1-20261219: mo ban go CA HAI cap trong cung 1 lan — dong theo
          // kenh (tach block) VA dong theo goi (stop_sell = false), khong else-if.
          if (cur) {
            // STOPSYN1-20261219: block vua tach o ngay truoc trong cung lan luu
            // chua ghi DB — bo khoi danh sach chen thay vi xep xoa (xoa chay
            // truoc chen nen se con sot block trung ngay).
            const pendingIdx = toInsert.findIndex((b) => b.id === cur.id);
            if (pendingIdx >= 0) {
              toInsert.splice(pendingIdx, 1);
              const ci = createdIds.indexOf(cur.id);
              if (ci >= 0) createdIds.splice(ci, 1);
            } else {
              toDeleteIds.push(cur.id);
              deletedBlocks.push({ ...cur });
            }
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
            // Dong ca loai phong (moi kenh) ma chi mo 1 kenh OTA: cac kenh con
            // lai van dong ngay nay bang block theo kenh rieng.
            if (cur.scope === "room_type" && isOta) {
              for (const c of CHANNELS) {
                if (c.code === channel) continue;
                const nb: InventoryBlock = { id: `ib-${Date.now()}-${counter++}`, scope: "channel", channelCode: c.code, roomTypeId: t.typeId, from: t.date, to: t.date, reason: cur.reason };
                toInsert.push(nb); working = [...working, nb]; createdIds.push(nb.id);
              }
            }
          }
          const plan = standardPlanFor(channel, t.typeId);
          const k = plan ? keyOf(plan.id, t.date) : "";
          const r = plan ? restrictionsRef.current[k] : undefined;
          if (plan && r?.stopSell && !toClearRateSell.some((x) => x.rate_plan_id === plan.id && x.date === t.date)) {
            toClearRateSell.push({
              rate_plan_id: plan.id, date: t.date,
              price: storedPricesRef.current[k] ?? null,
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
      invBlocksRef.current = working; setInvBlocks(working);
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
      queueChannexDates([...changedDates], HOTEL_ID, { roomTypeIds: [...new Set(restrTargets.map((t) => t.typeId))] }); // CHANCERT2-20261221 han che theo loai phong: gia tri trung bi loai o outbox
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
      if (!batch) showToast(`Đã cập nhật đóng bán cho ${typeCount} loại phòng, ${dayCount} ngày.`, "success", () => {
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
          queueChannexDates([...changedDates], HOTEL_ID, { roomTypeIds: [...new Set(restrTargets.map((t) => t.typeId))] }); // CHANCERT2-20261221
        })();
        showToast("Đã hoàn tác.");
      });
      if (!batch) setStopValues({});
    } else {
      // So dem toi da / CTA / CTD: luu han che vao rate_prices, giong
      // nhanh min-stay (giu nguyen gia da luu, chua co dong thi price = NULL).
      const label = restrMode === "max_stay" ? "số đêm tối đa" : restrMode === "cta" ? "đóng ngày đến" : "đóng ngày đi";
      const snap = new Map<string, { planId: string; date: string; oldRestr?: Restriction; hadRow: boolean; oldPrice: number | null }>();
      const planCache = new Map<string, RatePlan | undefined>();
      const pending: Promise<boolean>[] = []; let failed = 0; // BULKFIX1
      let done = 0;
      const changedDates = new Set<string>();
      const savedTypes = new Set<string>();
      const savedDates = new Set<string>();
      const flush = async () => {
        if (pending.length === 0) return;
        const results = await Promise.all(pending.splice(0));
        failed += results.filter((ok) => !ok).length; // BULKFIX1
        setProgress(Math.round((done / restrTargets.length) * 100));
      };
      for (const t of restrTargets) {
        if (t.kind !== restrMode) continue;
        if (t.kind === "max_stay" && t.value === undefined) continue;
        if (!planCache.has(t.typeId)) planCache.set(t.typeId, await ensureStandardPlan(channel, t.typeId));
        const plan = planCache.get(t.typeId);
        if (!plan) continue;
        const k = keyOf(plan.id, t.date);
        const storedPrice = storedPricesRef.current[k] ?? null;
        if (!snap.has(k)) snap.set(k, { planId: plan.id, date: t.date, oldRestr: restrictionsRef.current[k] ? { ...restrictionsRef.current[k] } : undefined, hadRow: storedPricesRef.current[k] !== undefined, oldPrice: storedPrice });
        const r = { ...(restrictionsRef.current[k] ?? {}) };
        if (t.kind === "max_stay") { if (t.value === 0) delete r.maxStay; else r.maxStay = t.value; } // CHANPART1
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
      if (failed > 0) { showToast(`Lưu hạn chế thất bại ${failed}/${done} ô — chưa vào database, lưu lại.`, "error"); if (!batch) { setSaving(false); setProgress(0); } return false; }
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
      if (!batch) showToast(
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
      if (!batch) { if (restrMode === "max_stay") setMaxValues({}); else if (restrMode === "cta") setCtaValues({}); else setCtdValues({}); }
    }
    if (!batch) { setSaving(false); setProgress(0); }
    return true;
  }

  const availTargetsCurrent = availTargets; const availKindCurrent = availKind; // CHANCERT5
  // ---------- luu hang loat tab Phong trong (co Hoan tac) ----------
  // Dong N phong / loai phong / thu: tao 1 dong room_blocks cho moi phong moi ngay.
  // Phong co khach hoac da bi chan thi bo qua (validateBlock) va bao lai o thong bao.
  async function saveAvailability(op?: Extract<StagedOp, { kind: "availability" }>, batch = false): Promise<boolean> {
    if (!canBlock) { showToast("Chặn phòng hàng loạt cần quyền chặn phòng (FO trở lên).", "error"); return false; }
    const availTargets = op ? { list: op.targets, shortfalls: op.shortfalls } : availTargetsCurrent;
    const range = op?.range ?? rangeCurrent; const availKind = op?.availKind ?? availKindCurrent;
    if (!batch && bulkError) { showToast(bulkError, "error"); return false; }
    if ((!batch && saving) || availTargets.list.length === 0) return false;
    if (!batch) setSaving(true);
    setProgress(0);
    const createdIds: string[] = [];
    const createdBlocks: RoomBlock[] = [];
    const changedDates = new Set<string>();
    const savedTypes = new Set<string>();
    const savedRooms = new Set<string>();
    let done = 0;
    let skipped = 0;
    for (const t of availTargets.list) {
      const check = validateBlock(reservationsDb, t.roomNumber, t.date, t.date, roomBlocksRef.current);
      if (!check.ok) { skipped++; continue; }
      const nb: RoomBlock = {
        id: `blk-${Date.now()}-${done}`,
        roomNumber: t.roomNumber,
        from: t.date,
        to: t.date,
        kind: availKind,
        reason: "Đóng hàng loạt",
      };
      const { error } = await supabase.from("room_blocks").insert({
        id: nb.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        room_number: nb.roomNumber, from_date: nb.from, to_date: nb.to, kind: nb.kind, reason: nb.reason,
      });
      if (error) { skipped++; continue; }
      createdIds.push(nb.id);
      createdBlocks.push(nb);
      changedDates.add(t.date);
      savedTypes.add(t.typeId);
      savedRooms.add(t.roomNumber);
      done++;
      setProgress(Math.round((done / availTargets.list.length) * 100));
    }
    setProgress(100);
    roomBlocksRef.current = [...roomBlocksRef.current, ...createdBlocks]; setRoomBlocksDb(roomBlocksRef.current);
    queueChannexDates([...changedDates], HOTEL_ID, { roomTypeIds: [...savedTypes] }); // AUDIT1251: ca 2 loai chan deu day Channex
    if (done > 0) {
      const typeNames = [...savedTypes].map((id) => roomTypesDb.find((t) => t.id === id)?.name ?? id).join(", ");
      writeAuditLog({
        hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "room_blocked", entityType: "room_block", entityId: createdIds[0],
        summary: `Đóng phòng hàng loạt ${typeNames} · ${availKind === "out_of_order" ? "Phòng hỏng" : "Tạm đóng"} · ${range.from} ~ ${range.to}: ${createdBlocks.length} lượt chặn (${[...savedRooms].sort().join(", ")})`,
        details: { roomTypeIds: [...savedTypes], roomNumbers: [...savedRooms].sort(), from: range.from, to: range.to, kind: availKind, blocks: createdBlocks.length },
      });
    }
    const shortNote = availTargets.shortfalls.length > 0
      ? ` Có ${availTargets.shortfalls.length} ngày không đủ phòng trống để đóng (đã đóng số phòng còn trống).`
      : "";
    const skipNote = skipped > 0 ? ` ${skipped} lượt bị bỏ qua (phòng đã có khách hoặc đã bị chặn).` : "";
    if (!batch) showToast(
      `Đã đóng ${createdBlocks.length} lượt phòng cho ${savedTypes.size} loại phòng, ${changedDates.size} ngày.${shortNote}${skipNote}`,
      "success",
      () => {
        setRoomBlocksDb((prev) => prev.filter((b) => !createdIds.includes(b.id)));
        void (async () => {
          await Promise.all(createdIds.map((id) => supabase.from("room_blocks").delete().eq("id", id)));
          queueChannexDates([...changedDates], HOTEL_ID, { roomTypeIds: [...savedTypes] }); // AUDIT1251: ca 2 loai chan deu day Channex
        })();
        showToast("Đã hoàn tác.");
      }
    );
    if (!batch) { setAvailValues({}); setSaving(false); setProgress(0); }
    return true;
  }

  // CHANCERT5: chuyen nhap hien tai vao dot khi doi kenh/tab/che do/khoang
  // ngay/loai phong — khong xoa nhap, 1 nut Cap nhat luu ca dot 1 lan.
  function currentOp(): StagedOp | null {
    if (!canBulkTab(bigTab)) return null;
    if (bigTab === "price" && targets.length) return { kind: "price", channel, range: { ...range }, targets: [...targets] };
    if (bigTab === "restrictions" && restrTargets.length) return { kind: "restrictions", channel, mode: restrMode, range: { ...range }, targets: [...restrTargets] };
    if (bigTab === "availability" && availTargets.list.length) return { kind: "availability", range: { ...range }, targets: [...availTargets.list], shortfalls: [...availTargets.shortfalls], availKind };
    return null;
  }
  function clearCurrentInputs() {
    if (bigTab === "price") setValues({});
    else if (bigTab === "availability") setAvailValues({});
    else if (restrMode === "min_stay") setRestrValues({});
    else if (restrMode === "max_stay") setMaxValues({});
    else if (restrMode === "cta") setCtaValues({});
    else if (restrMode === "ctd") setCtdValues({});
    else setStopValues({});
  }
  function stageCurrent(): boolean {
    if (bulkError) { showToast(bulkError, "error"); return false; }
    const op = currentOp();
    if (op) setStagedOps((prev) => [...prev, op]);
    clearCurrentInputs(); // AUDIT1277
    priceMinus.reset(); restrMinus.reset(); availMinus.reset();
    return true;
  }
  const stagedCellCount = stagedOps.reduce((n, op) => n + op.targets.length, 0);
  const currentCellCount = bigTab === "price" ? targets.length : bigTab === "availability" ? availTargets.list.length : restrTargets.length;
  async function saveBulkAll() {
    if (bulkError) { showToast(bulkError, "error"); return; }
    const cur = currentOp(); const ops = cur ? [...stagedOps, cur] : [...stagedOps];
    if (!ops.length || saving) return;
    // AUDIT1257: dot da xep co phan gia ma vai hien tai khong co rates.edit
    // (doi vai giua phien) thi chan ca dot, giu nguyen de Admin xu li.
    if (!canRatesEdit && ops.some((op) => op.kind === "price")) { showToast("Đợt này có phần sửa giá hàng loạt — cần Quản lý tòa/Admin (rates.edit).", "error"); return; }
    // AUDIT1269: co phan gia thi kiem tra san/tran/<=0 cho CA dot truoc
    // (khong ap dung han che/phong trong roi moi chan gia), roi mo hop
    // xac nhan tung ngay cu->moi; chua bam Xac nhan thi chua ghi gi.
    const rows = buildPricePreview(ops);
    if (rows.length > 0) {
      const bad = rows.find((r) => r.error);
      if (bad) {
        const msg = `Không lưu giá: ${bad.typeName} · ${bad.channelName} · ${bad.date}: ${bad.error}`;
        setDbError(msg); showToast(msg, "error"); return;
      }
      setDeviationAck(false);
      setPriceConfirm({ ops, rows });
      return;
    }
    await applyBulkOps(ops);
  }
  async function applyBulkOps(ops: StagedOp[]) {
    setSaving(true); setProgress(0);
    beginChannexQueueBatch(); // CHANCERT5: chi xep hang 1 lan sau ca dot
    let ok = true;
    try {
      for (const op of ops) {
        const done = op.kind === "price" ? await saveAll(op, true)
          : op.kind === "restrictions" ? await saveRestrictions(op, true)
          : await saveAvailability(op, true);
        if (!done) { ok = false; break; }
      }
    } finally { endChannexQueueBatch(); }
    setSaving(false); setProgress(0);
    if (!ok) return; // giu dot de luu lai, dedupe chan gui trung
    setStagedOps([]); clearCurrentInputs();
    showToast(`Đã lưu cả đợt ${ops.length} phần, ${ops.reduce((n, op) => n + op.targets.length, 0)} ô — đồng bộ Channex một lượt.`, "success");
  }

  const rangeText = range.from && range.to ? `${range.from} ~ ${range.to}` : "";
  const shownChips = selectedTypes.slice(0, 3);
  const extraChips = selectedTypes.length - shownChips.length;

  if (loading) return <p className="p-6 text-sm text-muted">Đang tải trang cập nhật giá...</p>;

  return (
    <div className="bg-surface px-5 pb-6 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href={`/${HOTEL_ID}/rates`} className="text-sm font-semibold text-primary hover:underline">
            ← Lịch giá
          </Link>
          <h1 className="mt-1 flex items-center gap-1.5 text-xl font-bold text-ink"><IconZap className="h-5 w-5" /> Cập nhật giá hàng loạt</h1>
        </div>
        <button onClick={() => void saveBulkAll()} disabled={saving || !!bulkError || (!canBulkTab(bigTab) && stagedOps.length === 0) || (bigTab === "price" ? priceMinus.minusAttempt : bigTab === "availability" ? availMinus.minusAttempt : restrMinus.minusAttempt) || (stagedCellCount + currentCellCount === 0)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-50">
          {saving ? `Đang lưu… ${progress}%` : "Cập nhật"}
        </button>
      </div>

      {!perms.loading && (!canRatesEdit || !canStopSell || !canBlock) && (
        <div className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-ink">
          <b>{!canRatesEdit && !canStopSell && !canBlock ? "Chỉ xem:" : "Quyền của bạn ở tòa này:"}</b> vai {perms.roleName || "hiện tại"}
          {!canRatesEdit && " không sửa được tab Giá (cần Quản lý tòa/Admin — rates.edit)"}
          {!canStopSell && `${!canRatesEdit ? ";" : ""} không sửa được tab Hạn chế/đóng bán (cần FO Supervisor trở lên — availability.stop_sell)`}
          {!canBlock && `${!canRatesEdit || !canStopSell ? ";" : ""} không sửa được tab Phòng trống/chặn phòng (cần quyền chặn phòng — availability.block)`}
          . Các ô thuộc phần không có quyền đã khóa.
        </div>
      )}
      {dbError && <div className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">{dbError}</div>}
      {bulkError && <div className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">{bulkError}</div>} {/* NOMINUS2-20261217 */}

      {/* AUDIT1269: hop xac nhan tung ngay gia cu -> gia moi truoc khi ap
          dung ca dot. Popup giua man hinh, khong boi den nen. */}
      {priceConfirm && (() => {
        const rows = priceConfirm.rows;
        const manualCount = rows.filter((r) => r.manualOverride).length;
        const deviationRows = rows.filter((r) => r.needsDeviation);
        const ceilingRows = rows.filter((r) => r.overCeiling);
        const confirmRows = rows.filter((r) => r.needsDeviation || r.overCeiling);
        const otherOps = priceConfirm.ops.filter((op) => op.kind !== "price");
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Xác nhận cập nhật giá hàng loạt" onClick={(e) => { if (e.target === e.currentTarget && !saving) setPriceConfirm(null); }}>
            <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-card">
              <h2 className="text-lg font-bold text-ink">Xác nhận cập nhật giá hàng loạt</h2>
              <p className="mt-1 text-sm text-muted">
                {rows.length} ô giá · {new Set(rows.map((r) => r.date)).size} ngày ({rows.reduce((a, r) => (r.date < a ? r.date : a), rows[0].date)} ~ {rows.reduce((a, r) => (r.date > a ? r.date : a), rows[0].date)})
                {" · "}{[...new Set(rows.map((r) => r.channelName))].join(", ")}
                {" · "}{[...new Set(rows.map((r) => r.typeName))].join(", ")}
                {manualCount > 0 && <> · <b className="text-warning">{manualCount} ô ghi đè giá sửa tay</b></>}
                {deviationRows.length > 0 && <> · <b className="text-danger">{deviationRows.length} ô lệch &gt;{PRICE_DEVIATION_CONFIRM_PCT}%</b></>}
                {ceilingRows.length > 0 && <> · <b className="text-warning">{ceilingRows.length} ô trên giá trần</b></>}
              </p>
              <p className="mt-1 text-sm text-muted">Hạn chế hiện có trên các ô này (đóng bán, số đêm tối thiểu/tối đa, CTA/CTD) được giữ nguyên — đợt này chỉ đổi giá.</p>
              {otherOps.length > 0 && (
                <p className="mt-1 text-sm text-muted">
                  Đợt này còn có: {otherOps.map((op) => op.kind === "restrictions"
                    ? `${RESTR_MODE_LABEL[op.mode]} · ${CHANNELS.find((c) => c.code === op.channel)?.name ?? op.channel} · ${op.range.from} ~ ${op.range.to} (${op.targets.length} ô)`
                    : `Chặn phòng · ${op.range.from} ~ ${op.range.to} (${op.targets.length} lượt)`).join("; ")}.
                </p>
              )}
              {confirmRows.length > 0 && (
                <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
                  <input type="checkbox" className="mt-0.5" checked={deviationAck} onChange={(e) => setDeviationAck(e.target.checked)} />
                  Tôi đã kiểm tra {confirmRows.length} ô cần xác nhận{deviationRows.length ? ` (${deviationRows.length} ô lệch hơn ${PRICE_DEVIATION_CONFIRM_PCT}%` : ""}{deviationRows.length && ceilingRows.length ? ", " : ""}{ceilingRows.length ? `${ceilingRows.length} ô trên giá trần` : ""}{deviationRows.length ? ")" : ""} và vẫn muốn áp dụng.
                </label>
              )}
              <div className="mt-3 max-h-[50vh] overflow-auto rounded-lg border border-line">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-surface-muted text-left">
                    <tr>
                      <th className="px-3 py-2 font-bold text-ink">Ngày</th>
                      <th className="px-3 py-2 font-bold text-ink">Kênh</th>
                      <th className="px-3 py-2 font-bold text-ink">Loại phòng</th>
                      <th className="px-3 py-2 text-right font-bold text-ink">Giá cũ → Giá mới</th>
                      <th className="px-3 py-2 font-bold text-ink">Ghi chú</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={`${r.channel}|${r.typeId}|${r.date}|${i}`} className={`border-t border-line ${r.needsDeviation ? "bg-danger-soft" : r.overCeiling ? "bg-warning-soft" : ""}`}>
                        <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{r.date} ({WEEKDAYS[dayParts(r.date).dow]})</td>
                        <td className="whitespace-nowrap px-3 py-1.5">{r.channelName}</td>
                        <td className="px-3 py-1.5">{r.typeName}</td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                          {r.oldPrice !== undefined ? fmt(r.oldPrice, currency) : "Chưa có giá"} → <b>{fmt(r.newPrice, currency)}</b>
                        </td>
                        <td className="px-3 py-1.5">
                          {r.manualOverride && <span className="mr-1 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-bold text-warning">Ghi đè giá sửa tay</span>}
                          {r.needsDeviation && r.deviationPct !== null && <span className="mr-1 rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-white">Lệch {Math.round(r.deviationPct)}%</span>}
                          {r.overCeiling && <span className="mr-1 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-bold text-warning">Trên trần{r.ceiling ? ` ${fmt(r.ceiling, currency)}` : ""}</span>}
                          {r.unchanged && <span className="text-xs text-muted">Không đổi</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <button onClick={() => setPriceConfirm(null)} disabled={saving} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">Hủy, chưa áp dụng</button>
                <button
                  onClick={() => { const ops = priceConfirm.ops; setPriceConfirm(null); void applyBulkOps(ops); }}
                  disabled={saving || (confirmRows.length > 0 && !deviationAck)}
                  className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-50"
                >
                  Xác nhận áp dụng {rows.length} ô giá{otherOps.length > 0 ? " + phần còn lại của đợt" : ""}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Tab lon — ca 3 tab sua ngay trong trang nay, khong con tab nao nhay sang trang khac */}
      <div className="mt-4 grid grid-cols-3 border-b border-line text-center text-sm font-semibold">
        <button onClick={() => switchBigTab("availability")} className={bigTab === "availability" ? "border-b-2 border-primary pb-2 text-primary" : "pb-2 text-muted hover:text-ink"}>Phòng trống</button>
        <button onClick={() => switchBigTab("price")} disabled={!canRatesEdit} title={canRatesEdit ? undefined : "Sửa giá hàng loạt cần Quản lý tòa/Admin"} className={`${bigTab === "price" ? "border-b-2 border-primary pb-2 text-primary" : "pb-2 text-muted hover:text-ink"} disabled:cursor-not-allowed disabled:opacity-50`}>Giá{canRatesEdit ? "" : " (chỉ Quản lý/Admin)"}</button> {/* AUDIT1257 */}
        <button onClick={() => switchBigTab("restrictions")} className={bigTab === "restrictions" ? "border-b-2 border-primary pb-2 text-primary" : "pb-2 text-muted hover:text-ink"}>Hạn chế</button>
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
        <div onClick={() => setShowTypeFilter((v) => !v)} className="relative z-30 flex min-h-10 w-full cursor-pointer flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-sm">
          {selectedTypes.length === 0 ? (
            <span className="text-muted">Chưa có loại phòng</span>
          ) : (
            <>
              {shownChips.map((t) => (
                <span key={t.id} className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-white">
                  {t.name}
                  <button
                    type="button"
                    aria-label={`Bỏ chọn ${t.name}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleType(t.id); }}
                    className="cursor-pointer rounded-full px-1 font-bold leading-none transition hover:bg-white/25 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                    title="Bỏ loại phòng này"
                  >
                    ✕
                  </button>
                </span>
              ))}
              {extraChips > 0 && <span className="text-xs text-muted">(+{extraChips})</span>}
            </>
          )}
          <button
            type="button"
            aria-label={showTypeFilter ? "Đóng danh sách loại phòng" : "Mở danh sách loại phòng"}
            aria-expanded={showTypeFilter}
            onClick={(e) => { e.stopPropagation(); setShowTypeFilter((v) => !v); }}
            className="ml-auto min-h-7 flex-1 cursor-pointer rounded-md px-2 text-right text-muted transition hover:bg-primary-soft hover:text-ink active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            ▾
          </button>
        </div>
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
                onClick={() => { if (!stageCurrent()) return; setTypeIds([]); setShowTypeFilter(false); }}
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
          <select value={channel} onChange={(e) => { if (stageCurrent()) setChannel(e.target.value); }} className={`${inputCls} text-sm`} disabled={saving}>
            {CHANNELS.map((c) => (
              <option key={c.code} value={c.code}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="font-bold text-ink">Khoảng ngày</span>
          <DateRangePicker from={range.from} to={range.to} onChange={(f, t) => { if (stageCurrent()) setRange({ from: f, to: t }); }} />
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
        <>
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
              <button disabled={!canStopSell} onClick={() => setStopQuick("all")} className="font-semibold text-primary hover:underline">Tất cả các ngày</button>
              <button disabled={!canStopSell} onClick={() => setStopQuick("weekday")} className="font-semibold text-primary hover:underline">Chỉ ngày thường (T2–T6)</button>
              <button disabled={!canStopSell} onClick={() => setStopQuick("weekend")} className="font-semibold text-primary hover:underline">Chỉ cuối tuần (T7, CN)</button>
            </span>
          )}
          {(restrMode === "cta" || restrMode === "ctd") && (
            <span className="flex items-center gap-3 text-xs">
              <button disabled={!canStopSell} onClick={() => setBoolQuick(restrMode, "all")} className="font-semibold text-primary hover:underline">Tất cả các ngày</button>
              <button disabled={!canStopSell} onClick={() => setBoolQuick(restrMode, "weekday")} className="font-semibold text-primary hover:underline">Chỉ ngày thường (T2–T6)</button>
              <button disabled={!canStopSell} onClick={() => setBoolQuick(restrMode, "weekend")} className="font-semibold text-primary hover:underline">Chỉ cuối tuần (T7, CN)</button>
            </span>
          )}
        </div>
        <p className="mt-2 text-xs text-muted">
          Đang sửa: <span className="font-semibold text-primary">{RESTR_MODE_LABEL[restrMode]}</span> — {RESTR_MODE_HINT[restrMode]}
        </p>
        </>
      )}

      {/* Chon loai dong phong o tab Phong trong */}
      {bigTab === "availability" && (
        <div className="mt-4 flex flex-wrap items-center gap-5 text-sm">
          <label className="flex items-center gap-2">
            <span className="font-bold text-ink">Đóng phòng dạng</span>
            <select value={availKind} onChange={(e) => setAvailKind(e.target.value as "out_of_order" | "out_of_service")} className={`${inputCls} text-sm`} disabled={!canBlock || (saving)}>
              <option value="out_of_order">Blocked Dates · Phòng hỏng (trừ tồn, đẩy lên kênh)</option>
              <option value="out_of_service">Out of Service · Tạm đóng (trừ tồn, đẩy lên kênh)</option>
            </select>
          </label>
          <span className="text-xs text-muted">Chặn phòng áp dụng cho mọi kênh — phòng đã chặn thì kênh nào cũng không bán được. Mở lại phòng đã chặn ở trang Lịch phòng hoặc Chặn phòng &amp; Đóng bán.</span>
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
                  disabled={!canRatesEdit || (saving || !copySourceValue(values, type.id))}
                  className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded bg-primary text-white disabled:opacity-40"
                  title="Chép ô giá đầu tiên đã nhập sang các ngày còn lại trong khoảng đang chọn"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                </button>
                {visibleDows.map((dow) => {
                  const cur = currentWeekdayPrice(type.id, dow);
                  const cellBad = isNegativeMoneyText(values[`${type.id}|${dow}`] ?? "");
                  return (
                    <div key={dow} className="w-[104px]">
                      <input onKeyDown={priceMinus.keyDown} onPaste={priceMinus.paste} onBeforeInput={priceMinus.beforeInput} onDrop={priceMinus.drop} onInput={priceMinus.input}
                        type="text"
                        inputMode="decimal"
                        value={formatMoneyInput(values[`${type.id}|${dow}`] ?? "", currency)}
                        onChange={(e) => {
                          const v = moneyInputText(e.target.value, currency);
                          setValues((prev) => ({ ...prev, [`${type.id}|${dow}`]: v }));
                        }}
                        disabled={!canRatesEdit || (saving)}
                        placeholder="—"
                        aria-invalid={cellBad}
                        className={`${inputCls} w-full text-right text-sm font-semibold tabular-nums ${cellBad ? "border-danger focus:border-danger" : ""}`}
                      />
                      <span className={`mt-0.5 block text-center text-[11px] ${cellBad ? "font-semibold text-danger" : "text-subtle"}`}>
                        {cellBad ? "Giá âm — không lưu được" : cur !== undefined ? fmt(cur, currency) : "—"}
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
                      disabled={!canStopSell || (saving || !copySourceValue(restrValues, type.id))}
                      className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded bg-primary text-white disabled:opacity-40"
                      title="Chép ô đầu tiên đã nhập sang các ngày còn lại trong khoảng đang chọn"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                    </button>
                    {visibleDows.map((dow) => {
                      const cur = currentWeekdayMinStay(type.id, dow);
                      const cellRaw = restrValues[`${type.id}|${dow}`] ?? "";
                      const cellBad = cellRaw.trim() !== "" && (isNegativeMoneyText(cellRaw) || Number(cellRaw) < 1);
                      return (
                        <div key={dow} className="w-[104px]">
                          <input onKeyDown={restrMinus.keyDown} onPaste={restrMinus.paste} onBeforeInput={restrMinus.beforeInput} onDrop={restrMinus.drop} onInput={restrMinus.input}
                            type="text"
                            inputMode="numeric"
                            value={cellRaw}
                            onChange={(e) => {
                              const v = unsignedIntegerText(e.target.value);
                              setRestrValues((prev) => ({ ...prev, [`${type.id}|${dow}`]: v }));
                            }}
                            disabled={!canStopSell || (saving)}
                            placeholder="—"
                            aria-invalid={cellBad}
                            className={`${inputCls} w-full text-right text-sm font-semibold tabular-nums ${cellBad ? "border-danger focus:border-danger" : ""}`}
                          />
                          <span className={`mt-0.5 block text-center text-[11px] ${cellBad ? "font-semibold text-danger" : "text-subtle"}`}>
                            {cellBad ? "Phải từ 1 đêm" : cur !== undefined ? `${cur} đêm` : "—"}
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
                      disabled={!canStopSell || (saving || !copySourceValue(maxValues, type.id))}
                      className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded bg-primary text-white disabled:opacity-40"
                      title="Chép ô đầu tiên đã nhập sang các ngày còn lại trong khoảng đang chọn"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                    </button>
                    {visibleDows.map((dow) => {
                      const cur = currentWeekdayMaxStay(type.id, dow);
                      const cellRaw = maxValues[`${type.id}|${dow}`] ?? "";
                      const cellBad = cellRaw.trim() !== "" && isNegativeMoneyText(cellRaw); // CHANPART1: 0 hop le = bo gioi han
                      return (
                        <div key={dow} className="w-[104px]">
                          <input onKeyDown={restrMinus.keyDown} onPaste={restrMinus.paste} onBeforeInput={restrMinus.beforeInput} onDrop={restrMinus.drop} onInput={restrMinus.input}
                            type="text"
                            inputMode="numeric"
                            value={cellRaw}
                            onChange={(e) => {
                              const v = unsignedIntegerText(e.target.value);
                              setMaxValues((prev) => ({ ...prev, [`${type.id}|${dow}`]: v }));
                            }}
                            disabled={!canStopSell || (saving)}
                            placeholder="—"
                            aria-invalid={cellBad}
                            className={`${inputCls} w-full text-right text-sm font-semibold tabular-nums ${cellBad ? "border-danger focus:border-danger" : ""}`}
                          />
                          <span className={`mt-0.5 block text-center text-[11px] ${cellBad ? "font-semibold text-danger" : "text-subtle"}`}>
                            {cellBad ? "Không nhập số âm" : cellRaw.trim() === "0" ? "0 = bỏ giới hạn" : cur !== undefined ? `${cur} đêm` : "—"}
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
                          disabled={!canStopSell || (saving)}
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
                          disabled={!canStopSell || (saving)}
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

      {/* Tung loai phong 1 khoi: phong trong — nhap so phong muon dong theo T2-CN */}
      {bigTab === "availability" && selectedTypes.map((type) => {
        const total = roomsDb.filter((r) => r.roomTypeId === type.id).length;
        return (
        <div key={type.id} className="border-t border-line py-3">
          <div className="flex items-start justify-between gap-6">
            <div className="shrink-0 pt-1">
              <div className="text-[15px] font-bold text-primary">{type.name}</div>
              <div className="mt-1 text-sm text-ink">{range.from && range.to ? `${range.from} - ${range.to}` : "Chưa chọn khoảng ngày"}</div>
              <div className="mt-1 text-xs text-muted">{total > 0 ? `Có ${total} phòng` : "Chưa có phòng vật lý"}</div>
            </div>
            <div className="shrink-0">
              <div className="mb-1 flex items-center justify-end gap-1.5 text-sm">
                <span className="font-semibold text-ink">Đóng phòng</span>
              </div>
              <div className="flex items-start gap-2">
                <button
                  onClick={() => copyAvailMonday(type.id)}
                  disabled={!canBlock || (saving || !copySourceValue(availValues, type.id))}
                  className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded bg-primary text-white disabled:opacity-40"
                  title="Chép ô đầu tiên đã nhập sang các ngày còn lại trong khoảng đang chọn"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                </button>
                {visibleDows.map((dow) => {
                  const cur = currentWeekdayAvail(type.id, dow);
                  const cellBad = isNegativeMoneyText(availValues[`${type.id}|${dow}`] ?? "");
                  return (
                    <div key={dow} className="w-[104px]">
                      <input onKeyDown={availMinus.keyDown} onPaste={availMinus.paste} onBeforeInput={availMinus.beforeInput} onDrop={availMinus.drop} onInput={availMinus.input}
                        type="text"
                        inputMode="numeric"
                        value={availValues[`${type.id}|${dow}`] ?? ""}
                        onChange={(e) => {
                          // NOMINUS2-20261217: khong cho nhap dau tru; chi kep tran khi so duong vuot tong phong.
                          const v = unsignedIntegerText(e.target.value);
                          const n = v === "" || isNegativeMoneyText(v) ? v : String(Math.min(Number(v), total));
                          setAvailValues((prev) => ({ ...prev, [`${type.id}|${dow}`]: n }));
                        }}
                        disabled={!canBlock || (saving || total === 0)}
                        placeholder="—"
                        aria-invalid={cellBad}
                        className={`${inputCls} w-full text-right text-sm font-semibold tabular-nums ${cellBad ? "border-danger focus:border-danger" : ""}`}
                      />
                      <span className={`mt-0.5 block text-center text-[11px] ${cellBad ? "font-semibold text-danger" : "text-subtle"}`}>
                        {cellBad ? "Số phòng âm" : cur !== undefined ? `còn ${cur} phòng` : "—"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
        );
      })}

      {/* Nut luu cuoi trang — goi ham luu theo tab dang mo */}
      <div className="mt-4 flex items-center justify-end gap-3 border-t border-line pt-4">
        {stagedCellCount > 0 && <span className="text-sm">Đợt đã gom <b>{stagedOps.length} phần · {stagedCellCount} ô</b> + phần đang nhập</span>}
        {bigTab === "price" ? (
          targets.length > 0 && (
            <span className="text-sm">
              Sẽ lưu <b>{targets.length} ô giá</b> · {chName}
              {rangeText ? ` · ${rangeText}` : ""}
            </span>
          )
        ) : bigTab === "availability" ? (
          availTargets.list.length > 0 && (
            <span className="text-sm">
              Sẽ đóng <b>{availTargets.list.length} lượt phòng</b>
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
        <button onClick={() => void saveBulkAll()} disabled={saving || !!bulkError || (!canBulkTab(bigTab) && stagedOps.length === 0) || (bigTab === "price" ? priceMinus.minusAttempt : bigTab === "availability" ? availMinus.minusAttempt : restrMinus.minusAttempt) || (stagedCellCount + currentCellCount === 0)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-50">
          {saving ? `Đang lưu… ${progress}%` : "Cập nhật"}
        </button>
      </div>
    </div>
  );
}
