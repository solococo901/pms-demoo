"use client";
// AUDIT1269-20261224 — an toan gia dong bo: chan gia sai, tu xep hang Channex, xac nhan lech/ghi de.
// AUDIT1255-20261222 — dong bo gia/dong ban/in/VAT/kiem dem/tien/nhat ky.
// AUDIT1230-20261222 — o ngay dung DatePicker dung chung thay o date mac dinh trinh duyet.
// AUDIT1227-20261222 — dem chua co gia chi liet ke 5 dem dau + so dem con lai.
// AUDIT1226-20261221 — don tren 14 dem: gop thang thu gon mac dinh, bam moi mo tung dem (mau AUDIT1225).
// STOPLOAD1-20261219 — loader nap stop_sell theo goi, chan tao/sua/gia han/dat online dem dong ban.
// CURR3-20261218 — tien te khach san VND/USD dung luat so le.
// EMAIL1-20261216 — dat website xong gui xac nhan email 1 lan tu may chu.
// CASE40FIX2-20261215 — khong hien Cong no nhu hinh thuc thanh toan.
// CASE11FIX-20261213 — kiem tra SDT dat online.
// LOGINHOME2 — link danh sach khach san ve /hotels. Nen SPLITFIX1 — loader phan trang ORDER BY on dinh (ca kiem tra lai luc xac nhan).
// ============================================================
// FILE 12 — app/booking/page.tsx (Cloudbeds style)
// The GUEST-facing Booking Engine page (what a guest sees on
// the hotel website). A 4-step flow on one page:
//   Step 1 — pick dates + guests → see each room type with
//            LIVE availability and its WEBSITE rate plans
//   Step 2 — guest information form
//   Step 3 — payment (pay at hotel only for now; online card
//            payment comes later with the Payment step)
//   Step 4 — confirmation with a booking code
//
// Key design points it demonstrates:
//   - Guests only ever see the "website" channel's plans —
//     per-channel pricing means OTA prices are invisible here,
//     and Website is the cheapest because no commission.
//   - Availability is the SHARED inventory: rooms left =
//     physical rooms of the type − rooms already taken by
//     bookings from ANY channel on those nights.
//   - Room types with no website plan show "book by phone"
//     instead of a price — a channel only sells what it has
//     plans for.
//   - The header photo is the hotel's cover photo from its
//     photo library (Khách sạn → tab Hình ảnh).
//   - On confirm, the booking is built exactly like a staff
//     booking, but with channelCode "website" — in the real
//     system it lands in the PMS list as source
//     "Website (Booking Engine)".
// Logic unchanged from the first version — colors + photo.
// BOOKING2 (2026-11-13): bo ghim khach san cityhouse-mark (da
// xoa) — dung khach san dang chon theo tab; loai phong, gia,
// anh bia, ten khach san deu doc tu co so du lieu; ngay mac
// dinh la ngay hom nay that; gia lay theo trang (Supabase tra
// toi da 1000 dong/lan). Chua chon khach san thi chan trang
// lai bang thong bao thay vi ghi don vao khach san khong co.
// ============================================================

import { useEffect, useMemo, useState } from "react";
import { NEGATIVE_MONEY_ERROR, useMinusAttempt } from "@/lib/money-input"; // NOMINUS2-20261217
import Link from "next/link";
import { DEFAULT_PAYMENT_METHODS, DEFAULT_TAXES, extraFeesPerNight, resolvePlanPrice, splitGuestName, type BaseRatePeriod, type InventoryBlock, type PaymentMethod, type RatePlan, type Reservation, type Room, type RoomBlock, type RoomHold, type RoomType, type SourceTaxAssignment, type TaxFee } from "@/lib/mock-data";
import { formatMoney } from "@/lib/money";
import { arrivalError, stopSellError, inventoryStopSellError, buildRoomTaxSnapshot, defaultRoomTaxSnapshot, departureError, isHoldLive, loadTaxTables, phoneError, roomsLeftRange, validateCreate, type StayRestrictions } from "@/lib/booking-rules";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { currentHotelId } from "@/lib/current-hotel";
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { writeAuditLog } from "@/lib/audit-log";
import { emailApi } from "@/lib/email-client";
import { DatePicker } from "@/components/DatePicker"; // AUDIT1230-20261222

// Round B (Buoc 4.4c): availability + prices come from Supabase
// and confirming a booking INSERTS a real reservation row —
// it appears in the PMS list, the calendar and the reports.
const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

const DAY_MS = 86_400_000;
const toTime = (d: string) => new Date(d + "T00:00:00Z").getTime();
const toISO = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => toISO(toTime(d) + n * DAY_MS);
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


const newCode = () =>
  Array.from({ length: 10 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)]).join("");

function priceFor(plan: RatePlan, date: string, allPlans: RatePlan[], overrides?: Record<string, number>, basePeriods?: BaseRatePeriod[], currency?: string) {
  return resolvePlanPrice(plan, date, allPlans, overrides, basePeriods, currency) ?? 0;
}

const inputCls = "rounded-lg border border-[var(--cb-border)] px-3 py-2 text-[var(--cb-text)] outline-none focus:border-[var(--cb-blue)]";

export default function BookingPage() {
  // Khach san dang chon theo tab (giong moi trang khac); chua
  // chon thi chuoi rong — trang se chan lai bang thong bao.
  const HOTEL_ID = currentHotelId();
  const minus = useMinusAttempt(); // NOMINUS2-20261217
  const [step, setStep] = useState(1);
  const [todayStr, setTodayStr] = useState("");
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [guests, setGuests] = useState(2);
  const [planId, setPlanId] = useState<string>("");
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [note, setNote] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  const [hotelName, setHotelName] = useState("");
  // FIN1 — phuong thuc hien cho khach dat online + tien te + thong tin tai khoan.
  const [payMethods, setPayMethods] = useState<PaymentMethod[]>([]);
  const [currency, setCurrency] = useState("VND");
  const [bankDetails, setBankDetails] = useState("");
  const [acceptCards, setAcceptCards] = useState(true);
  // Trang thai mac dinh cho don moi: doc tu profile.defaultDirectStatus cua KS.
  const [defaultStatus, setDefaultStatus] = useState<"confirmed" | "pending">("confirmed");
  const [coverPhoto, setCoverPhoto] = useState<{ url: string; caption?: string } | null>(null);
  // FIN2 — thue + id nguon Website (de chup snapshot luc tao don).
  const [taxes, setTaxes] = useState<TaxFee[]>(DEFAULT_TAXES);
  const [sourceAssigns, setSourceAssigns] = useState<SourceTaxAssignment[]>([]);
  const [taxTablesLoaded, setTaxTablesLoaded] = useState(false);
  const [websiteSourceId, setWebsiteSourceId] = useState<string | null>(null);

  const nights = Math.max(0, Math.round((toTime(checkOut) - toTime(checkIn)) / DAY_MS));
  // ---------- data from Supabase (starts empty, replaced on load) ----------
  const [roomsDb, setRoomsDb] = useState<Room[]>([]);
  const [reservationsDb, setReservationsDb] = useState<Reservation[]>([]);
  const [roomBlocksDb, setRoomBlocksDb] = useState<RoomBlock[]>([]);
  const [holdsDb, setHoldsDb] = useState<RoomHold[]>([]);
  const [invBlocksDb, setInvBlocksDb] = useState<InventoryBlock[]>([]);
  const [restrictionsDb, setRestrictionsDb] = useState<StayRestrictions>({});
  const [plansDb, setPlansDb] = useState<RatePlan[]>([]);
  const [typesDb, setTypesDb] = useState<RoomType[]>([]);
  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  const [basePeriodsDb, setBasePeriodsDb] = useState<BaseRatePeriod[]>([]);
  const [dbError, setDbError] = useState("");
  const [saving, setSaving] = useState(false);

  // FIN1 — phuong thuc hien cho khach dat online + thong tin chuyen khoan.
  // Tat "Accept credit cards" o Finance thi an het hang the.
  const bookingMethods = payMethods.filter((m) => m.code !== "direct_bill" && m.name.trim().toLowerCase() !== "công nợ" && m.active && m.displayBooking && (acceptCards || m.kind !== "card_brand")); // CASE40FIX2-20261215
  const bankTransferOn = payMethods.some((m) => m.kind === "bank_transfer" && m.active && m.displayBooking);

  // Ngay hom nay that theo gio dia phuong (tinh o client, sau
  // khi mount). Trang mo dung ngay hom nay thay vi ngay mau.
  useEffect(() => {
    const d = new Date();
    const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    setTodayStr(s);
    setCheckIn(s);
    setCheckOut(addDays(s, 2));
  }, []);

  // FIN2 — bang thue + id nguon Website (ma that "website" theo seed PROP4).
  useEffect(() => {
    if (!HOTEL_ID) return;
    (async () => {
      const t = await loadTaxTables(HOTEL_ID);
      setTaxes(t.taxes);
      setSourceAssigns(t.sourceAssignments);
      setTaxTablesLoaded(t.loaded);
      try {
        const { data } = await supabase.from("reservation_sources").select("id, code").eq("hotel_id", HOTEL_ID).eq("code", "website").maybeSingle();
        if (data?.id) setWebsiteSourceId(data.id as string);
      } catch { /* bo qua — snapshot dung ban chup mac dinh */ }
    })();
  }, [HOTEL_ID]);

  useEffect(() => {
    if (!HOTEL_ID) return;
    (async () => {
      const [roomsRes, resRes, rrRes, blocksRes, invRes, plansRes, typesRes, hotelRes, baseRes, holdsRes, pmRes, finRes] = await Promise.all([
        supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID),
        fetchAllPages((from, to) => supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("reservation_rooms").select("reservation_id, room_number").order("reservation_id").order("room_number").range(from, to)),
        fetchAllPages((from, to) => supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("room_types").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("hotels").select("name, profile, currency").eq("id", HOTEL_ID).maybeSingle(),
        supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID),
        fetchAllPages((from, to) => supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        // FIN1 — phuong thuc hien cho khach + thong tin tai khoan (chua chay SQL thi dung bo mac dinh / cau chung).
        supabase.from("payment_methods").select("code, name, kind, active, display_pms, display_booking, is_default, sort_order").eq("hotel_id", HOTEL_ID).order("sort_order"),
        supabase.from("finance_settings").select("bank_details, accept_credit_cards").eq("hotel_id", HOTEL_ID).maybeSingle(),
      ]);
      const err = roomsRes.error ?? resRes.error ?? rrRes.error ?? blocksRes.error ?? invRes.error ?? plansRes.error ?? typesRes.error ?? hotelRes.error ?? baseRes.error;
      if (err) return setDbError((err as { message: string }).message);
      setRoomsDb(
        (roomsRes.data ?? []).map((r) => ({ number: r.number, roomTypeId: r.room_type_id, housekeepingStatus: r.housekeeping_status }))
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
        (blocksRes.data ?? []).map((b) => ({ id: b.id, roomNumber: b.room_number, from: b.from_date, to: b.to_date, kind: b.kind, reason: b.reason ?? "" }))
      );
      setInvBlocksDb(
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
      setHoldsDb(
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
      // Giai doan gia goc (de tinh gia suy ra cho ca goi goc lan goi ke thua).
      const basePeriods: BaseRatePeriod[] = (baseRes.data ?? []).map((b) => ({
        id: b.id,
        roomTypeId: b.room_type_id,
        from: b.from_date,
        to: b.to_date,
        price: Number(b.price),
      }));
      setBasePeriodsDb(basePeriods);
      // Gia theo ngay: chi lay cua cac goi cua khach san nay, lay
      // theo trang (Supabase tra toi da 1000 dong/lan).
      const priceRes = planIds.size > 0
        ? await fetchAllPages((from, to) => supabase
            .from("rate_prices")
            .select("rate_plan_id, date, price, min_stay, max_stay, cta, ctd, stop_sell") // STOPLOAD1-20261219
            .in("rate_plan_id", [...planIds])
            .order("rate_plan_id").order("date")
            .range(from, to))
        : { data: [], error: null };
      if (priceRes.error) return setDbError((priceRes.error as { message: string }).message);
      const priceRows = (priceRes.data ?? []) as { rate_plan_id: string; date: string; price: number | null; min_stay: number | null; max_stay: number | null; cta: boolean | null; ctd: boolean | null; stop_sell: boolean | null }[];
      for (const row of priceRows) {
        const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
        if (plan && !plan.derivedFromId && row.price != null) plan.prices[row.date] = Number(row.price);
      }
      const dbOverrides: Record<string, number> = {};
      for (const row of priceRows) {
        // Gia NULL = dong chi co han che, khong khoa gia — khong dua vao overrides.
        if (row.price == null) continue;
        const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
        if (plan?.derivedFromId && resolvePlanPrice(plan, row.date, dbPlans, {}, basePeriods, (hotelRes.data?.currency as string | undefined) ?? "VND") !== Number(row.price)) {
          dbOverrides[`${row.rate_plan_id}|${row.date}`] = Number(row.price);
        }
      }
      const dbRestrictions: StayRestrictions = {};
      for (const row of priceRows) {
        if (row.min_stay != null || row.max_stay != null || row.cta || row.ctd || row.stop_sell) { // STOPLOAD1-20261219
          dbRestrictions[`${row.rate_plan_id}|${row.date}`] = {
            minStay: row.min_stay ?? undefined,
            maxStay: row.max_stay ?? undefined,
            cta: row.cta ?? undefined,
            ctd: row.ctd ?? undefined,
            stopSell: row.stop_sell ?? undefined, // STOPLOAD1-20261219
          };
        }
      }
      setRestrictionsDb(dbRestrictions);
      setPlansDb(dbPlans);
      setPriceOverrides(dbOverrides);
      setTypesDb(
        (typesRes.data ?? []).map((t) => {
          const d = (t.details ?? {}) as Record<string, any>;
          return {
            id: t.id, code: t.code ?? undefined, name: t.name,
            maxOccupancy: t.max_occupancy, maxAdults: t.max_adults, maxChildren: t.max_children,
            maxInfants: t.max_infants, sizeM2: t.size_sqm ?? undefined,
            bedConfig: t.bed_config ?? "—", priceFloor: t.min_price ?? undefined, priceCeiling: t.max_price ?? undefined,
            descriptionVi: t.description_vi ?? undefined, descriptionEn: t.description_en ?? undefined,
            views: d.views ?? [], bedOptions: d.bedOptions ?? [], photos: d.photos ?? [], amenities: d.amenities ?? [],
            active: t.active !== false,
          };
        })
      );
      if (hotelRes.data) {
        setHotelName(hotelRes.data.name ?? "");
        if (hotelRes.data.currency) setCurrency(hotelRes.data.currency as string);
        const prof = (hotelRes.data.profile ?? {}) as { defaultDirectStatus?: string };
        if (prof.defaultDirectStatus === "pending") setDefaultStatus("pending");
        const photos = (hotelRes.data.profile as { photos?: { url: string; caption?: string }[] } | null)?.photos ?? [];
        setCoverPhoto(photos[0] ?? null);
      }
      // FIN1 — chua chay SQL thi dung bo mac dinh de trang van hien phuong thuc.
      const pmRows: PaymentMethod[] = (pmRes.data ?? []).map((r) => ({
        code: r.code as string, name: r.name as string, kind: r.kind as PaymentMethod["kind"],
        active: !!r.active, displayPms: !!r.display_pms, displayBooking: !!r.display_booking,
        isDefault: !!r.is_default, sortOrder: Number(r.sort_order ?? 0),
      }));
      setPayMethods(pmRows.length > 0 ? pmRows : DEFAULT_PAYMENT_METHODS);
      if (!finRes.error && finRes.data?.bank_details) setBankDetails(finRes.data.bank_details as string);
      if (!finRes.error && finRes.data) setAcceptCards(finRes.data.accept_credit_cards ?? true);
    })();
  }, [HOTEL_ID]);

  const nightsList = useMemo(() => Array.from({ length: nights }, (_, i) => addDays(checkIn, i)), [checkIn, nights]);

  // availability + website plans per room type for the chosen range
  // (bo kiem tra dung chung: don da tra phong khong giu phong nua,
  // loai phong ngung ban thi khong ban online).
  const offers = useMemo(
    () =>
      typesDb
        .filter((t) => t.active !== false)
        .map((t) => {
          const left = nightsList.length
            ? roomsLeftRange(
                { rooms: roomsDb, reservations: reservationsDb, blocks: roomBlocksDb, invBlocks: invBlocksDb, holds: holdsDb },
                t.id,
                checkIn,
                checkOut,
                "website",
              ).minLeft
            : 0;
          const plans = plansDb.filter((p) => p.channelCode === "website" && p.roomTypeId === t.id);
          return { type: t, left, plans };
        }),
    [nightsList, roomsDb, reservationsDb, roomBlocksDb, invBlocksDb, holdsDb, plansDb, typesDb, checkIn, checkOut]
  );

  const plan = plansDb.find((p) => p.id === planId);
  const planType = plan ? typesDb.find((t) => t.id === plan.roomTypeId) : undefined;
  const perNight = plan ? nightsList.map((d) => ({ date: d, price: priceFor(plan, d, plansDb, priceOverrides, basePeriodsDb, currency) })) : [];
  const total = perNight.reduce((s, n) => s + n.price, 0);
  // Extra-guest fees: the booking page collects ONE guest count
  // (treated as adults); guests beyond the plan's included
  // occupancy pay the plan's extra-adult fee per night.
  const fees = plan ? extraFeesPerNight(plan, guests, 0) : { extraAdults: 0, adultTotal: 0, childTotal: 0, total: 0 };
  const feesTotal = fees.total * nights;
  const grandTotal = total + feesTotal;

  async function confirm() {
    if (minus.minusAttempt) return setError(NEGATIVE_MONEY_ERROR); // NOMINUS2-20261217
    // CASE5FIX-20261213: 0 khach (0 nguoi lon) khong dat duoc,
    // khong am tham chuan hoa thanh 1.
    if (!Number.isFinite(guests) || guests < 1) return setError("Phải có ít nhất 1 người lớn.");
    if (!guestName.trim()) return setError("Chưa nhập họ tên.");
    const pErr = phoneError(guestPhone, true); if (pErr) return setError(pErr);
    if (guestEmail.trim() && !guestEmail.includes("@")) return setError("Email chưa đúng định dạng — cần có @.");
    if (!plan || !planType) return;
    setError("");
    setSaving(true);
    // Doc lai du lieu moi nhat truoc khi luu — tranh 2 khach cung
    // dat phong cuoi cung 1 luc (Cloudbeds kiem tra lai o buoc cuoi):
    // ton phong + chan phong + gia cua goi trong khoang ngay o.
    const [resRes, rrRes, blocksRes, invRes, baseRes, holdsRes] = await Promise.all([
      fetchAllPages((from, to) => supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
      fetchAllPages((from, to) => supabase.from("reservation_rooms").select("reservation_id, room_number").order("reservation_id").order("room_number").range(from, to)),
      fetchAllPages((from, to) => supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
      fetchAllPages((from, to) => supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
      supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID),
      fetchAllPages((from, to) => supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
    ]);
    const freshErr = resRes.error ?? rrRes.error ?? blocksRes.error ?? invRes.error ?? baseRes.error;
    if (freshErr) {
      setSaving(false);
      return setError("Không kiểm tra lại được tình trạng phòng: " + (freshErr as { message: string }).message);
    }
    const roomsMap = new Map<string, string[]>();
    for (const row of rrRes.data ?? []) {
      const list = roomsMap.get(row.reservation_id) ?? [];
      list.push(row.room_number);
      roomsMap.set(row.reservation_id, list);
    }
    const freshReservations: Reservation[] = (resRes.data ?? []).map((r) => ({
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
    }));
    const freshBlocks: RoomBlock[] = (blocksRes.data ?? []).map((b) => ({
      id: b.id, roomNumber: b.room_number, from: b.from_date, to: b.to_date, kind: b.kind, reason: b.reason ?? "",
    }));
    const freshInv: InventoryBlock[] = (invRes.data ?? []).map((b) => ({
      id: b.id, scope: b.scope, channelCode: b.channel_code ?? undefined,
      roomTypeId: b.room_type_id, from: b.from_date, to: b.to_date, reason: b.reason ?? undefined,
    }));
    const freshHolds: RoomHold[] = (holdsRes.data ?? []).map((h) => ({
      id: h.id, roomNumber: h.room_number, from: h.from_date, to: h.to_date,
      guestName: h.guest_name ?? "", guestPhone: h.guest_phone ?? "",
      reason: h.reason ?? "", expiresAt: h.expires_at, status: h.status,
    })).filter((h) => isHoldLive(h));
    // Gia moi nhat cua goi + goi goc (neu goi ke thua) trong khoang ngay o.
    const priceIds = plan.derivedFromId ? [plan.id, plan.derivedFromId] : [plan.id];
    const { data: freshPriceRows, error: priceErr } = await supabase
      .from("rate_prices")
      .select("rate_plan_id, date, price, min_stay, max_stay, cta, ctd, stop_sell") // STOPLOAD1-20261219
      .in("rate_plan_id", priceIds)
      .gte("date", checkIn)
      .lt("date", checkOut)
      .order("rate_plan_id").order("date");
    if (priceErr) {
      setSaving(false);
      return setError("Không kiểm tra lại được giá phòng: " + priceErr.message);
    }
    const freshPlans = plansDb.map((p) => {
      if (!priceIds.includes(p.id)) return p;
      const prices: Record<string, number> = {};
      for (const row of freshPriceRows ?? []) if (row.rate_plan_id === p.id && row.price != null) prices[row.date] = Number(row.price);
      return { ...p, prices };
    });
    const freshPlan = freshPlans.find((p) => p.id === plan.id);
    if (!freshPlan) {
      setSaving(false);
      return setError("Không tìm thấy gói giá của phòng đã chọn.");
    }
    const freshBasePeriods: BaseRatePeriod[] = (baseRes.data ?? []).map((b) => ({
      id: b.id,
      roomTypeId: b.room_type_id,
      from: b.from_date,
      to: b.to_date,
      price: Number(b.price),
    }));
    const freshRestrictions: StayRestrictions = {};
    for (const row of freshPriceRows ?? []) {
      if (row.min_stay != null || row.max_stay != null || row.cta || row.ctd || row.stop_sell) { // STOPLOAD1-20261219
        freshRestrictions[`${row.rate_plan_id}|${row.date}`] = {
          minStay: row.min_stay ?? undefined,
          maxStay: row.max_stay ?? undefined,
          cta: row.cta ?? undefined,
          ctd: row.ctd ?? undefined,
          stopSell: row.stop_sell ?? undefined, // STOPLOAD1-20261219
        };
      }
    }
    const freshOverrides: Record<string, number> = { ...priceOverrides };
    for (const d of nightsList) for (const id of priceIds) delete freshOverrides[`${id}|${d}`];
    for (const row of freshPriceRows ?? []) {
      // Gia NULL = dong chi co han che, khong khoa gia — khong dua vao overrides.
      if (row.price == null) continue;
      const p = freshPlans.find((x) => x.id === row.rate_plan_id);
      if (p?.derivedFromId && resolvePlanPrice(p, row.date, freshPlans, {}, freshBasePeriods, currency) !== Number(row.price)) {
        freshOverrides[`${row.rate_plan_id}|${row.date}`] = Number(row.price);
      }
    }
    const check = validateCreate({
      data: { rooms: roomsDb, reservations: freshReservations, blocks: freshBlocks, invBlocks: freshInv, holds: freshHolds },
      checkIn,
      checkOut,
      adults: guests,
      children: 0,
      maxOccupancy: planType.maxOccupancy,
      roomTypeId: plan.roomTypeId,
      plan: freshPlan,
      allPlans: freshPlans,
      overrides: freshOverrides,
      baseRatePeriods: freshBasePeriods,
      restrictions: freshRestrictions,
      currency,
      priceGuard: { min: planType.priceFloor, max: planType.priceCeiling }, // AUDIT1269
      channelCode: "website",
      today: todayStr,
    });
    if (!check.ok) {
      setSaving(false);
      return setError(check.error ?? "Không đặt được phòng này.");
    }
    if (check.breakdown && check.breakdown.grandTotal !== grandTotal) {
      setSaving(false);
      return setError("Giá phòng vừa thay đổi — vui lòng tải lại trang để xem giá mới rồi đặt lại.");
    }
    const bookingCode = newCode();
    const { error: dbErr } = await supabase.from("reservations").insert({
      id: bookingCode,
      hotel_id: HOTEL_ID,
      account_id: ACCOUNT_ID,
      guest_name: guestName.trim(),
      guest_first_name: splitGuestName(guestName.trim()).firstName,
      guest_last_name: splitGuestName(guestName.trim()).lastName,
      guest_phone: guestPhone.trim(),
      guest_email: guestEmail.trim() || null,
      channel_code: "website",
      source_id: websiteSourceId,
      tax_snapshot: taxTablesLoaded ? buildRoomTaxSnapshot(taxes, sourceAssigns, websiteSourceId) : defaultRoomTaxSnapshot(),
      payment_collector: "hotel_collect",
      room_type_id: plan.roomTypeId,
      rate_plan_id: plan.id,
      check_in: checkIn,
      check_out: checkOut,
      adults: guests,
      children: 0,
      total_amount: grandTotal,
      paid_amount: 0,
      status: defaultStatus,
      note: note || null,
      booked_at: new Date().toISOString(), // EMAIL1-20261216: moc tao that de gui xac nhan 1 lan
    });
    setSaving(false);
    if (dbErr) return setError("Đặt phòng chưa lưu được vào hệ thống: " + dbErr.message);
    queueChannexDates(stayDates(checkIn, checkOut));
    const dShort = (d: string) => d.split("-").reverse().join("/");
    await writeAuditLog({
      hotelId: HOTEL_ID,
      accountId: ACCOUNT_ID,
      action: "booking_created",
      entityType: "reservation",
      entityId: bookingCode,
      summary: `Tạo đơn ${guestName.trim()} · ${dShort(checkIn)} → ${dShort(checkOut)}`,
      details: { reservationId: bookingCode, guestName: guestName.trim(), checkIn, checkOut, roomNumbers: [], roomTypeId: plan.roomTypeId, ratePlanId: plan.id, totalAmount: grandTotal, status: defaultStatus, channelCode: "website" },
    });
    // The room is now taken in this page's own availability too.
    setReservationsDb((prev) => [
      ...prev,
      {
        id: bookingCode,
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim(),
        channelCode: "website",
        paymentCollector: "hotel_collect",
        roomNumbers: [],
        roomTypeId: plan.roomTypeId,
        ratePlanId: plan.id,
        checkIn,
        checkOut,
        guests,
        adults: guests,
        children: 0,
        totalAmount: grandTotal,
        paidAmount: 0,
        status: defaultStatus,
        createdAt: todayStr,
        note: note || undefined,
      },
    ]);
    if (guestEmail.trim()) {
      const emailResult = await emailApi({ action: "public_confirmation", hotelId: HOTEL_ID, reservationId: bookingCode });
      if (!emailResult.ok) console.warn("Booking confirmation email:", emailResult.error);
    }
    setCode(bookingCode);
    setStep(4);
  }

  const stepCls = (n: number) =>
    `flex items-center gap-2 rounded-full px-3 py-1.5 text-sm ${step === n ? "bg-[var(--cb-blue)] font-medium text-white" : step > n ? "bg-[#e6f7f1] text-[#0e7a56]" : "bg-[var(--cb-bg)] text-[var(--cb-muted)]"}`;

  // Chua chon khach san thi chan trang lai (khung app cung day ve
  // danh sach, day la lop chan thu hai cho trang nay).
  if (!HOTEL_ID) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="cb-card mt-10 p-6 text-center">
          <h1 className="text-xl font-bold text-[var(--cb-text)]">Chưa chọn khách sạn</h1>
          <p className="mt-2 text-sm text-[var(--cb-muted)]">
            Trang đặt phòng cần biết khách sạn nào đang bán — hãy chọn khách sạn trong danh sách trước.
          </p>
          <Link href="/hotels" className="cb-btn-primary mt-4 inline-block px-4 py-2 text-sm">
            Về danh sách khách sạn
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      {/* hotel cover photo from the photo library */}
      {coverPhoto && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={coverPhoto.url} alt={coverPhoto.caption ?? "Ảnh khách sạn"} className="mb-4 h-48 w-full rounded-xl object-cover" />
      )}
      <h1 className="text-2xl font-bold text-[var(--cb-text)]">Đặt phòng trực tuyến</h1>
      <p className="mt-1 text-sm text-[var(--cb-muted)]">{hotelName || "Khách sạn"} — đặt trực tiếp trên website, giá tốt nhất vì không qua trung gian.</p>
      {dbError && <p className="mt-3 rounded-lg bg-[#fdecec] px-3 py-2 text-sm text-[#e5484d]">Lỗi cơ sở dữ liệu: {dbError}</p>}

      {/* progress */}
      <div className="mt-4 flex flex-wrap gap-2">
        <span className={stepCls(1)}>1 · Chọn phòng</span>
        <span className={stepCls(2)}>2 · Thông tin khách</span>
        <span className={stepCls(3)}>3 · Thanh toán</span>
        <span className={stepCls(4)}>4 · Hoàn tất</span>
      </div>

      {/* ============ STEP 1 — dates + offers ============ */}
      {step === 1 && (
        <div className="mt-5">
          <div className="cb-card flex flex-wrap gap-3 p-4">
            <label className="text-sm text-[var(--cb-text)]">Ngày đến<span className="mt-1 block"><DatePicker value={checkIn} onChange={(v) => { setCheckIn(v); if (v && checkOut && v >= checkOut) setCheckOut(addDays(v, 1)); }} /></span></label>
            <label className="text-sm text-[var(--cb-text)]">Ngày đi<span className="mt-1 block"><DatePicker value={checkOut} onChange={setCheckOut} min={checkIn ? addDays(checkIn, 1) : undefined} rangeStart={checkIn || undefined} /></span></label>
            <label className="text-sm text-[var(--cb-text)]">Số khách<input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="number" min={1} value={guests} onChange={(e) => setGuests(Number(e.target.value))} className={`${inputCls} mt-1 block w-24`} /></label>
            {minus.minusAttempt && <span className="self-end pb-2 text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}
            <div className="ml-auto self-end text-sm text-[var(--cb-muted)]">{nights > 0 ? `${nights} đêm · ${fmtDate(checkIn)} → ${fmtDate(checkOut)}` : "Ngày đi phải sau ngày đến"}</div>
          </div>

          {offers.map(({ type, left, plans }) => (
            <div key={type.id} className="cb-card mt-4 p-5">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-lg font-bold text-[var(--cb-text)]">{type.name}</div>
                  <div className="text-sm text-[var(--cb-muted)]">{type.bedConfig} · tối đa {type.maxOccupancy} khách</div>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-medium ${left > 0 ? "bg-[#e6f7f1] text-[#0e7a56]" : "bg-[#fdecec] text-[#e5484d]"}`}>
                  {left > 0 ? `Còn ${left} phòng` : "Hết phòng"}
                </span>
              </div>

              {plans.length === 0 ? (
                <p className="mt-3 rounded-lg bg-[#fff8ec] px-3 py-2 text-sm text-[#92600a]">
                  Loại phòng này chưa mở bán online — vui lòng gọi lễ tân để đặt. (Kênh Website chưa có giá cho loại phòng này; nhập giá ở trang Lịch giá.)
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {plans.map((p) => {
                    const pFees = extraFeesPerNight(p, guests, 0);
                    const sum = nightsList.reduce((s, d) => s + priceFor(p, d, plansDb, priceOverrides, basePeriodsDb, currency), 0) + pFees.total * nightsList.length;
                    const unpriced = nightsList.filter((d) => resolvePlanPrice(p, d, plansDb, priceOverrides, basePeriodsDb, currency) === undefined);
                    const tooManyGuests = guests > type.maxOccupancy;
                    const noGuest = !Number.isFinite(guests) || guests < 1; // CASE5FIX-20261213
                    const blockErr = inventoryStopSellError(invBlocksDb, "website", p.roomTypeId, checkIn, checkOut) ?? stopSellError(restrictionsDb, p.id, checkIn, checkOut) ?? arrivalError(restrictionsDb, p.id, checkIn) ?? departureError(restrictionsDb, p.id, checkOut);
                    const disabled = left <= 0 || nights === 0 || unpriced.length > 0 || tooManyGuests || noGuest || !!blockErr || minus.minusAttempt; // CASE5FIX-20261213 + NOMINUS2
                    return (
                      <div key={p.id} className="flex items-center justify-between rounded-lg border border-[var(--cb-bg)] px-4 py-3">
                        <div>
                          <div className="font-medium text-[var(--cb-text)]">{p.name.replace("WEB - ", "")}</div>
                          <div className="text-xs text-[var(--cb-muted)]">{p.cancellationPolicy === "flexible" ? "Huỷ miễn phí trước ngày đến" : "Không hoàn tiền — rẻ hơn"}</div>
                          {unpriced.length > 0 && (
                            <div className="mt-1 text-xs font-medium text-[#e5484d]">Chưa có giá {unpriced.length} đêm ({unpriced.slice(0, 5).map((d) => fmtDate(d)).join(", ")}{unpriced.length > 5 ? ` và ${unpriced.length - 5} đêm nữa` : ""}) — chưa đặt online được.</div>
                          )}
                          {tooManyGuests && (
                            <div className="mt-1 text-xs font-medium text-[#e5484d]">Quá sức chứa — loại phòng này ở tối đa {type.maxOccupancy} khách.</div>
                          )}
                          {noGuest && (
                            <div className="mt-1 text-xs font-medium text-[#e5484d]">Phải có ít nhất 1 người lớn.</div>
                          )}
                          {blockErr && (
                            <div className="mt-1 text-xs font-medium text-[#e5484d]">{blockErr}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <div className="font-bold text-[var(--cb-text)]">{unpriced.length > 0 ? "—" : `${formatMoney(sum, currency)}`}</div>
                            <div className="text-xs text-[var(--cb-muted)]">{nights} đêm{pFees.total > 0 ? ` · đã gồm phụ thu +${pFees.extraAdults} khách` : ""} · Đã gồm VAT 8%</div>
                          </div>
                          <button
                            disabled={disabled}
                            onClick={() => { setPlanId(p.id); setStep(2); }}
                            className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-40"
                          >
                            Chọn
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ============ STEP 2 — guest info ============ */}
      {step === 2 && plan && (
        <div className="cb-card mt-5 p-5">
          <h2 className="font-bold text-[var(--cb-text)]">Thông tin khách</h2>
          <p className="mt-1 text-sm text-[var(--cb-muted)]">{planType?.name} · {plan.name.replace("WEB - ", "")} · {fmtDate(checkIn)} → {fmtDate(checkOut)} · {nights} đêm · {guests} khách</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-[var(--cb-text)]">Họ tên *<input value={guestName} onChange={(e) => setGuestName(e.target.value)} className={`${inputCls} mt-1 w-full`} placeholder="VD: Nguyễn Văn A" /></label>
            <label className="text-sm text-[var(--cb-text)]">Số điện thoại *<input value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} placeholder="VD: 0901234567 hoặc +84 901 234 567" inputMode="tel" className={`${inputCls} mt-1 w-full`} /></label>
            <label className="text-sm text-[var(--cb-text)] sm:col-span-2">Email<input value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} className={`${inputCls} mt-1 w-full`} /></label>
            <label className="text-sm text-[var(--cb-text)] sm:col-span-2">Yêu cầu đặc biệt<input value={note} onChange={(e) => setNote(e.target.value)} className={`${inputCls} mt-1 w-full`} placeholder="Tầng cao, phòng yên tĩnh..." /></label>
          </div>
          {error && <p className="mt-3 text-sm text-[#e5484d]">{error}</p>}
          <div className="mt-5 flex gap-2">
            <button onClick={() => setStep(1)} className="cb-btn-ghost px-4 py-2.5 text-sm">← Quay lại</button>
            <button onClick={() => { if (!guestName.trim()) return setError("Nhập họ tên trước khi tiếp tục."); const pErr = phoneError(guestPhone, true); if (pErr) return setError(pErr); if (guestEmail.trim() && !guestEmail.includes("@")) return setError("Email chưa đúng định dạng — cần có @."); setError(""); setStep(3); }} className="cb-btn-primary flex-1 py-2.5 text-sm">
              Tiếp tục thanh toán →
            </button>
          </div>
        </div>
      )}

      {/* ============ STEP 3 — payment (UI only) ============ */}
      {step === 3 && plan && (
        <div className="mt-5 grid gap-4 md:grid-cols-[1fr_320px]">
          <div className="cb-card p-5">
            <h2 className="font-bold text-[var(--cb-text)]">Thanh toán</h2>
            <div className="mt-3 flex items-start gap-3 rounded-lg border border-[var(--cb-bg)] p-3">
              <span className="text-sm text-[var(--cb-text)]"><b>Trả tại khách sạn</b><br /><span className="text-[var(--cb-muted)]">{bookingMethods.length > 0 ? `Thanh toán khi nhận phòng (${bookingMethods.map((m) => m.name).join(", ")}).` : "Thanh toán khi nhận phòng (tiền mặt hoặc thẻ)."}</span></span>
            </div>
            {bankTransferOn && bankDetails && <p className="mt-3 rounded-lg border border-[var(--cb-bg)] p-3 text-xs text-[var(--cb-muted)]">Chuyển khoản trước: {bankDetails}</p>}
            <p className="mt-3 text-xs text-[var(--cb-muted)]">Thanh toán online bằng thẻ sẽ mở sau — hiện tại bạn chưa cần trả gì khi đặt phòng.</p>
            {error && <p className="mt-3 text-sm text-[#e5484d]">{error}</p>}
            <div className="mt-5 flex gap-2">
              <button onClick={() => setStep(2)} className="cb-btn-ghost px-4 py-2.5 text-sm">← Quay lại</button>
              <button onClick={confirm} disabled={saving || minus.minusAttempt} className="cb-btn-primary flex-1 py-2.5 text-sm disabled:opacity-50">{saving ? "Đang lưu đơn..." : "Xác nhận đặt phòng"}</button>
            </div>
          </div>

          <div className="cb-card h-fit p-5">
            <h3 className="font-bold text-[var(--cb-text)]">Tóm tắt</h3>
            <div className="mt-2 space-y-1 text-sm text-[var(--cb-muted)]">
              <div>{planType?.name} — {plan.name.replace("WEB - ", "")}</div>
              <div>{fmtDate(checkIn)} → {fmtDate(checkOut)} · {guests} khách</div>
              <div>Khách: {guestName}</div>
            </div>
            <div className="mt-3 space-y-1 border-t border-[var(--cb-bg)] pt-3 text-sm text-[var(--cb-text)]">
              {perNight.length <= 14 ? perNight.map((n) => (
                <div key={n.date} className="flex justify-between"><span>{fmtDate(n.date)}</span><span>{formatMoney(n.price, currency)}</span></div>
              )) : groupByMonth(perNight).map((g) => (
                <details key={g.key} className="group rounded-lg bg-[var(--cb-bg)] px-3 py-2">
                  <summary className="flex cursor-pointer list-none items-baseline justify-between gap-2 font-semibold text-[var(--cb-text)] transition hover:opacity-80 active:opacity-60 [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0">
                      {g.label} · {g.rows.length} đêm
                      <span className="ml-2 text-xs font-normal text-[var(--cb-muted)] group-open:hidden">Xem từng đêm ▾</span>
                      <span className="ml-2 hidden text-xs font-normal text-[var(--cb-muted)] group-open:inline">Thu gọn ▴</span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap">{formatMoney(g.rows.reduce((sum, n) => sum + n.price, 0), currency)}</span>
                  </summary>
                  <div className="mt-2 space-y-1">
                    {g.rows.map((n) => (
                      <div key={n.date} className="flex justify-between"><span>{fmtDate(n.date)}</span><span>{formatMoney(n.price, currency)}</span></div>
                    ))}
                  </div>
                </details>
              ))}
              {feesTotal > 0 && (
                <div className="flex justify-between"><span>Phụ thu thêm {fees.extraAdults} khách × {nights} đêm</span><span>{formatMoney(feesTotal, currency)}</span></div>
              )}
              <div className="flex justify-between border-t border-[var(--cb-bg)] pt-2 text-base font-bold"><span>Tổng</span><span>{formatMoney(grandTotal, currency)}</span></div>
              <div className="text-xs text-[var(--cb-muted)]">Đã gồm VAT 8% · Trả tại khách sạn · {plan.cancellationPolicy === "flexible" ? "Huỷ miễn phí trước ngày đến" : "Không hoàn tiền"}</div>
            </div>
          </div>
        </div>
      )}

      {/* ============ STEP 4 — confirmation ============ */}
      {step === 4 && plan && (
        <div className="mt-5 rounded-xl border border-[#bfe9d9] bg-[#eafaf3] p-6 text-center">
          <div className="text-4xl">✅</div>
          <h2 className="mt-2 text-xl font-bold text-[var(--cb-text)]">Đặt phòng thành công!</h2>
          <p className="mt-1 text-sm text-[var(--cb-muted)]">Mã đặt phòng của bạn</p>
          <div className="mt-1 text-2xl font-bold tracking-widest text-[var(--cb-text)]">{code}</div>
          <div className="mx-auto mt-4 max-w-md space-y-1 rounded-xl border border-[var(--cb-border)] bg-white p-4 text-left text-sm">
            <div className="flex justify-between"><span className="text-[var(--cb-muted)]">Khách</span><b className="text-[var(--cb-text)]">{guestName}</b></div>
            <div className="flex justify-between"><span className="text-[var(--cb-muted)]">Phòng</span><b className="text-[var(--cb-text)]">{planType?.name} — {plan.name.replace("WEB - ", "")}</b></div>
            <div className="flex justify-between"><span className="text-[var(--cb-muted)]">Thời gian</span><b className="text-[var(--cb-text)]">{fmtDate(checkIn)} → {fmtDate(checkOut)} ({nights} đêm)</b></div>
            <div className="flex justify-between"><span className="text-[var(--cb-muted)]">Tổng tiền</span><b className="text-[var(--cb-text)]">{formatMoney(grandTotal, currency)}</b></div>
            <div className="text-xs text-[var(--cb-muted)]">Giá phòng đã gồm VAT 8%.</div>
            <div className="flex justify-between"><span className="text-[var(--cb-muted)]">Thanh toán</span><b className="text-[var(--cb-text)]">Tại khách sạn (chưa thu tiền)</b></div>
          </div>
          <p className="mx-auto mt-4 max-w-md text-xs text-[var(--cb-muted)]">
            Đơn này đã xuất hiện trong hệ thống của khách sạn với nguồn <b className="text-[var(--cb-text)]">Website (Booking Engine)</b>, quỹ phòng chung trừ đi 1 phòng — các kênh khác cũng thấy ít đi 1 phòng ngay, nên không bao giờ bán trùng.
            Khách sạn sẽ liên hệ xác nhận qua số điện thoại bạn đã nhập.
          </p>
          <button onClick={() => { setStep(1); setPlanId(""); setGuestName(""); setGuestPhone(""); setGuestEmail(""); setNote(""); }} className="cb-btn-ghost mt-4 px-4 py-2 text-sm">
            Đặt thêm phòng khác
          </button>
        </div>
      )}
    </div>
  );
}
