"use client";
// AUDIT1256-20261223 — chi vai co reservations.create moi vao wizard tao don.
// STOPLOAD1-20261219 — loader nap stop_sell theo goi, chan tao/sua/gia han/dat online dem dong ban.
// CURR3-20261218 — tien te khach san VND/USD dung luat so le.
// SPLITFIX1 — loader phan trang ORDER BY on dinh.
// ============================================================
// app/[hotelId]/reservations/new/page.tsx — Trang tao don moi
// kieu Cloudbeds (4 buoc; buoc Payment chen sau).
// Nap du lieu giong trang Danh sach dat phong + them
// inventory_blocks (de tinh ton) va price overrides cho goi ke thua.
// ============================================================

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { currentHotelId } from "@/lib/current-hotel";
import NewReservationWizard from "@/components/NewReservationWizard";
import { useHotelPermissions } from "@/lib/current-role"; // AUDIT1256-20261223
import { isHoldLive, releaseExpiredHolds, type StayRestrictions } from "@/lib/booking-rules";
import {
  resolvePlanPrice,
  type BaseRatePeriod,
  type InventoryBlock,
  type RatePlan,
  type Reservation,
  type Room,
  type RoomBlock,
  type RoomHold,
  type RoomType,
} from "@/lib/mock-data";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

export default function NewReservationPage() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perm = useHotelPermissions(HOTEL_ID); // AUDIT1256-20261223
  // FIN1 — tien te doc tu hotels.currency (khong gan cung theo ten KS).
  const [currency, setCurrency] = useState("VND");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [ratePlans, setRatePlans] = useState<RatePlan[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [roomBlocks, setRoomBlocks] = useState<RoomBlock[]>([]);
  const [holds, setHolds] = useState<RoomHold[]>([]);
  const [invBlocks, setInvBlocks] = useState<InventoryBlock[]>([]);
  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  const [baseRatePeriods, setBaseRatePeriods] = useState<BaseRatePeriod[]>([]);
  const [restrictions, setRestrictions] = useState<StayRestrictions>({});

  useEffect(() => {
    (async () => {
      const [res, rr, typesRes, roomsRes, plansRes, blocksRes, invRes, baseRes, holdsRes, hotelRes] = await Promise.all([
        fetchAllPages((from, to) => supabase.from("reservations").select("*").eq("hotel_id", HOTEL_ID).order("booked_at", { ascending: false }).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("reservation_rooms").select("reservation_id, room_number").order("reservation_id").order("room_number").range(from, to)),
        supabase.from("room_types").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("rate_plans").select("*").eq("hotel_id", HOTEL_ID),
        fetchAllPages((from, to) => supabase.from("room_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("inventory_blocks").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        supabase.from("base_rate_periods").select("*").eq("hotel_id", HOTEL_ID),
        fetchAllPages((from, to) => supabase.from("room_holds").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        supabase.from("hotels").select("currency").eq("id", HOTEL_ID).maybeSingle(),
      ]);
      if (!hotelRes.error && hotelRes.data?.currency) setCurrency(hotelRes.data.currency as string);
      const firstErr =
        res.error ?? rr.error ?? typesRes.error ?? roomsRes.error ?? plansRes.error ?? blocksRes.error ?? invRes.error ?? baseRes.error;
      if (firstErr) {
        setLoadError((firstErr as { message: string }).message);
        setLoading(false);
        return;
      }
      const roomsMap = new Map<string, string[]>();
      for (const row of rr.data ?? []) {
        const list = roomsMap.get(row.reservation_id) ?? [];
        list.push(row.room_number);
        roomsMap.set(row.reservation_id, list);
      }
      setReservations(
        (res.data ?? []).map((r) => ({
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
          nightlyRates: (r.nightly_rates as Record<string, number> | null) ?? undefined,
          groupId: r.group_id ?? undefined,
          isLongStay: r.is_long_stay ?? undefined,
          splitStayId: r.split_stay_id ?? undefined,
          splitIndex: r.split_index ?? undefined,
          channexBookingId: r.channex_booking_id ?? undefined,
          paidAmount: r.paid_amount,
          status: r.status,
          createdAt: String(r.booked_at).slice(0, 10),
          note: r.note ?? undefined,
        })),
      );
      setRoomBlocks(
        (blocksRes.data ?? []).map((b) => ({
          id: b.id,
          roomNumber: b.room_number,
          from: b.from_date,
          to: b.to_date,
          kind: b.kind,
          reason: b.reason ?? "",
        })),
      );
      setHolds(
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
      setInvBlocks(
        (invRes.data ?? []).map((b) => ({
          id: b.id,
          scope: b.scope,
          channelCode: b.channel_code ?? undefined,
          roomTypeId: b.room_type_id,
          from: b.from_date,
          to: b.to_date,
          reason: b.reason ?? undefined,
        })),
      );
      // Bang gia theo ngay (Supabase tra toi da 1000 dong/lan).
      const priceRes = (plansRes.data ?? []).length > 0
        ? await fetchAllPages((from, to) => supabase
            .from("rate_prices")
            .select("rate_plan_id, date, price, min_stay, max_stay, cta, ctd, stop_sell") // STOPLOAD1-20261219
            .in("rate_plan_id", (plansRes.data ?? []).map((p) => p.id))
            .order("rate_plan_id").order("date")
            .range(from, to))
        : { data: [], error: null };
      if (priceRes.error) { setLoadError((priceRes.error as { message: string }).message); setLoading(false); return; }
      const priceRows = (priceRes.data ?? []) as { rate_plan_id: string; date: string; price: number | null; min_stay: number | null; max_stay: number | null; cta: boolean | null; ctd: boolean | null; stop_sell: boolean | null }[];
      const dbPlans: RatePlan[] = (plansRes.data ?? []).map((p) => {
        const prices: Record<string, number> = {};
        for (const pr of priceRows) if (pr.rate_plan_id === p.id && pr.price != null) prices[pr.date] = Number(pr.price);
        return {
          id: p.id,
          channelCode: p.channel_code,
          roomTypeId: p.room_type_id,
          name: p.name,
          publicName: p.public_name ?? undefined,
          mealPlan: p.meal_plan as RatePlan["mealPlan"],
          baseOccupancy: p.base_occupancy,
          extraAdultFee: p.extra_adult_fee,
          extraChildFee: p.extra_child_fee,
          cancellationPolicy: p.cancellation_policy as RatePlan["cancellationPolicy"],
          derivedFromId: p.derived_from_id ?? undefined,
          formulaId: p.formula_id ?? undefined,
          prices,
        };
      });
      // Giai doan gia goc (de tinh gia suy ra cho ca goi goc lan goi ke thua).
      const basePeriods: BaseRatePeriod[] = (baseRes.data ?? []).map((b) => ({
        id: b.id,
        roomTypeId: b.room_type_id,
        from: b.from_date,
        to: b.to_date,
        price: Number(b.price),
      }));
      setBaseRatePeriods(basePeriods);
      // Han che o toi thieu / toi da theo goi gia + ngay.
      const restr: StayRestrictions = {};
      for (const row of priceRows) {
        if (row.min_stay != null || row.max_stay != null || row.cta || row.ctd || row.stop_sell) { // STOPLOAD1-20261219
          restr[`${row.rate_plan_id}|${row.date}`] = {
            minStay: row.min_stay ?? undefined,
            maxStay: row.max_stay ?? undefined,
            cta: row.cta ?? undefined,
            ctd: row.ctd ?? undefined,
            stopSell: row.stop_sell ?? undefined, // STOPLOAD1-20261219
          };
        }
      }
      setRestrictions(restr);
      // Gia rieng cua goi ke thua (gia luu khac gia tinh theo cong thuc).
      const dbOverrides: Record<string, number> = {};
      for (const row of priceRows) {
        // Gia NULL = dong chi co han che, khong khoa gia — khong dua vao overrides.
        if (row.price == null) continue;
        const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
        if (plan?.derivedFromId && resolvePlanPrice(plan, row.date, dbPlans, {}, basePeriods, (hotelRes.data?.currency as string | undefined) ?? "VND") !== Number(row.price)) {
          dbOverrides[`${row.rate_plan_id}|${row.date}`] = Number(row.price);
        }
      }
      setRatePlans(dbPlans);
      setPriceOverrides(dbOverrides);
      setRoomTypes(
        (typesRes.data ?? []).map((t) => ({
          id: t.id,
          code: t.code ?? undefined,
          name: t.name,
          maxOccupancy: t.max_occupancy,
          maxAdults: t.max_adults,
          maxChildren: t.max_children,
          maxInfants: t.max_infants,
          bedConfig: t.bed_config ?? "",
          sizeM2: t.size_sqm ?? undefined,
          priceFloor: t.min_price ?? undefined,
          priceCeiling: t.max_price ?? undefined,
          descriptionVi: t.description_vi ?? undefined,
          descriptionEn: t.description_en ?? undefined,
          active: t.active,
        })),
      );
      setRooms(
        (roomsRes.data ?? []).map((r) => ({
          number: r.number,
          roomTypeId: r.room_type_id,
          housekeepingStatus: r.housekeeping_status as Room["housekeepingStatus"],
        })),
      );
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // AUDIT1256-20261223: giai phong giu het han la ghi du lieu — chi khi co quyen giu/tao don.
  useEffect(() => {
    if (!perm.loading && HOTEL_ID && perm.canAny("availability.hold", "reservations.create")) void releaseExpiredHolds(HOTEL_ID, ACCOUNT_ID);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perm.loading, HOTEL_ID]);

  if (!HOTEL_ID) {
    return (
      <div className="cb-card mt-10 p-6 text-center">
        <h1 className="text-xl font-bold text-[var(--cb-text)]">Chưa chọn khách sạn</h1>
        <p className="mt-2 text-sm text-[var(--cb-muted)]">Hãy chọn khách sạn trong danh sách trước.</p>
      </div>
    );
  }
  if (perm.loading) {
    return <p className="mt-10 text-center text-sm text-[var(--cb-muted)]">Đang tải quyền của bạn ở tòa này...</p>;
  }
  if (!perm.can("reservations.create")) {
    return (
      <div className="cb-card mt-10 p-6 text-center">
        <h1 className="text-xl font-bold text-[var(--cb-text)]">Vai của bạn không có quyền tạo đơn</h1>
        <p className="mt-2 text-sm text-[var(--cb-muted)]">Trang tạo đơn cần quyền “Tạo đơn” ở tòa này. Kế toán / Buồng phòng chỉ xem phần được cấp; cần tạo đơn thì nhờ lễ tân hoặc quản lý tòa.</p>
      </div>
    );
  }
  if (loading) {
    return <p className="mt-10 text-center text-sm text-[var(--cb-muted)]">Đang tải dữ liệu...</p>;
  }
  if (loadError) {
    return (
      <p className="mt-10 rounded-lg bg-[#fdecec] px-3 py-2 text-center text-sm text-[#e5484d]">
        Lỗi cơ sở dữ liệu: {loadError}
      </p>
    );
  }
  return (
    <NewReservationWizard
      hotelId={HOTEL_ID}
      accountId={ACCOUNT_ID}
      currency={currency}
      roomTypes={roomTypes}
      rooms={rooms}
      ratePlans={ratePlans}
      reservations={reservations}
      roomBlocks={roomBlocks}
      holds={holds}
      invBlocks={invBlocks}
      priceOverrides={priceOverrides}
      baseRatePeriods={baseRatePeriods}
      restrictions={restrictions}
    />
  );
}
