// CASE37FIX-20261215 — dong phong cho ghi duoc ghi so, giu folio da chuyen.
// SPLITFIX1 — rate_prices ORDER BY on dinh khi phan trang.
// SPLIT1 — app/api/night-audit/run/route.ts (Kiem dem)
// Chot ngay lam viec: ghi tien phong dem do cho don dang o (tung doan
// tach ky ghi rieng; doan sau chua chuyen phong ma doan truoc dang o
// thi van ghi), danh dau posted, sang ngay tiep theo. Chay 1 lan/ngay.
// Quyen + khoa service_role: xem getCaller / getService ben duoi.

import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  applyNightlyRates,
  nightsBetween,
  priceBreakdown,
  roomVatOfSnapshot,
} from "@/lib/booking-rules";
import { allocateRoomCharges, pendingRoomChargeId } from "@/lib/room-charge-folio"; // CASE37FIX-20261215
import {
  resolvePlanPrice,
  type BaseRatePeriod,
  type RatePlan,
  type TaxSnapshot,
} from "@/lib/mock-data";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

const DAY_MS = 86_400_000;
const fmtDate = (d: string) => d.split("-").reverse().join("/");
const fmt = (n: number) => n.toLocaleString("vi-VN");
const addDays = (d: string, n: number) =>
  new Date(new Date(d + "T00:00:00Z").getTime() + n * DAY_MS)
    .toISOString()
    .slice(0, 10);
// Ngay hien tai theo mui gio cua khach san (vd Asia/Ho_Chi_Minh).
const todayInTz = (tz: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const hourInTz = (tz: string) =>
  Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      hour12: false,
    }).format(new Date()),
  );
// Chia deu tong tien cho cac dem, phan le don vao dem cuoi de
// cong lai dung bang tong (giong cach hien tam o trang chi tiet).
const splitEvenly = (total: number, nights: number, idx: number) => {
  const base = Math.floor(total / Math.max(1, nights));
  return idx === nights - 1 ? total - base * (nights - 1) : base;
};

function makeService(key: string): SupabaseClient {
  return createClient(URL, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function getUserClient(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token)
    return { userClient: null as SupabaseClient | null, token: null as string | null };
  const userClient = createClient(URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return { userClient, token };
}

type Caller = {
  userId: string;
  accountId: string;
  role: string;
  displayName: string | null;
};

// Nguoi goi phai dang nhap + co ho so (lay ca vai tro + ten hien thi).
async function getCaller(
  userClient: SupabaseClient,
  token: string,
): Promise<Caller | null> {
  const { data } = await userClient.auth.getUser(token);
  if (!data.user) return null;
  const { data: profile } = await userClient
    .from("user_profiles")
    .select("account_id, role, display_name")
    .eq("user_id", data.user.id)
    .single();
  if (!profile) return null;
  return {
    userId: data.user.id,
    accountId: profile.account_id as string,
    role: profile.role as string,
    displayName: (profile.display_name as string | null) ?? data.user.email ?? null,
  };
}

type ServiceResult =
  | { svc: SupabaseClient; needsSql: false }
  | { svc: null; needsSql: boolean };

// Tim khoa service_role: .env.local truoc, bang admin_secrets sau (mau USERS3).
async function getService(
  userClient: SupabaseClient | null,
): Promise<ServiceResult> {
  if (URL && SERVICE_KEY) return { svc: makeService(SERVICE_KEY), needsSql: false };
  if (userClient) {
    const { data, error } = await userClient
      .from("admin_secrets")
      .select("value")
      .eq("key", "service_role_key")
      .maybeSingle();
    const errCode =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : undefined;
    if (errCode === "42P01") return { svc: null, needsSql: true };
    const dbKey: string = typeof data?.value === "string" ? data.value : "";
    if (dbKey && URL) return { svc: makeService(dbKey), needsSql: false };
  }
  return { svc: null, needsSql: false };
}

const SERVICE_KEY_MSG =
  "Chưa có khóa service_role. Dán khóa ngay trên trang Người dùng (mục Cài đặt khóa), hoặc thêm dòng SUPABASE_SERVICE_ROLE_KEY=<khóa> vào .env.local rồi khởi động lại dev server. Lấy khóa ở Supabase Dashboard → Project Settings → API → service_role.";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    hotelId?: string;
    auto?: boolean;
  };
  const hotelId = body.hotelId ?? "";
  const auto = body.auto === true;
  if (!hotelId)
    return NextResponse.json({ ok: false, error: "Thiếu hotelId." }, { status: 400 });

  const { userClient, token } = getUserClient(req);
  if (!userClient || !token)
    return NextResponse.json(
      { ok: false, error: "Bạn chưa đăng nhập." },
      { status: 403 },
    );
  const caller = await getCaller(userClient, token);
  if (!caller)
    return NextResponse.json(
      { ok: false, error: "Không tìm thấy hồ sơ người dùng." },
      { status: 403 },
    );
  // Chay tay chi admin; tu dong chi can dung tai khoan (moi vai tro deu
  // mo duoc trang Tong quan sau 2h sang nen deu kich duoc — hanh dong
  // nay la cua he thong, khong phai cua rieng nguoi mo trang).
  if (!auto && caller.role !== "admin")
    return NextResponse.json(
      { ok: false, error: "Chỉ admin mới chạy được kiểm đêm." },
      { status: 403 },
    );

  const { svc, needsSql } = await getService(userClient);
  if (!svc) {
    if (needsSql)
      return NextResponse.json(
        { ok: false, error: "Chưa chạy file SQL 21 (bảng admin_secrets). " + SERVICE_KEY_MSG },
        { status: 500 },
      );
    return NextResponse.json({ ok: false, error: SERVICE_KEY_MSG }, { status: 500 });
  }

  // ----- 1) Khach san + ngay lam viec can chot -----
  const { data: hotel, error: hotelErr } = await svc
    .from("hotels")
    .select("id, account_id, business_date, timezone")
    .eq("id", hotelId)
    .single();
  if (hotelErr || !hotel)
    return NextResponse.json(
      { ok: false, error: "Không tìm thấy khách sạn: " + (hotelErr?.message ?? "") },
      { status: 404 },
    );
  if ((hotel.account_id as string) !== caller.accountId)
    return NextResponse.json(
      { ok: false, error: "Khách sạn này không thuộc tài khoản của bạn." },
      { status: 403 },
    );
  const tz = (hotel.timezone as string | null) ?? "Asia/Ho_Chi_Minh";
  const today = todayInTz(tz);
  const storedBd = hotel.business_date as string | null;
  // Ngay can chot: ngay lam viec da luu; chua chay lan nao thi chay tay
  // chot hom nay, tu dong chot hom qua (ngay vua ket thuc tron ven).
  const current = storedBd ?? (auto ? addDays(today, -1) : today);
  if (storedBd && storedBd >= today)
    return NextResponse.json({
      ok: false,
      alreadyClosed: true,
      businessDate: storedBd,
      error: `Ngày làm việc ${fmtDate(storedBd)} đã chốt rồi — chạy lại vào ngày mai.`,
    });
  if (auto && hourInTz(tz) < 2)
    return NextResponse.json({ ok: true, ran: false, reason: "not yet 2am" });
  if (auto && current >= today)
    return NextResponse.json({ ok: true, ran: false, reason: "up to date" });

  // ----- 2) Don dang o trong dem can chot -----
  const { data: stays, error: staysErr } = await svc
    .from("reservations")
    .select("id, guest_name, check_in, check_out, adults, children, total_amount, rate_plan_id, channex_booking_id, nightly_rates, tax_snapshot")
    .eq("hotel_id", hotelId)
    .eq("status", "in_house")
    .lte("check_in", current)
    .gt("check_out", current);
  if (staysErr)
    return NextResponse.json({ ok: false, error: staysErr.message }, { status: 500 });
  let stayList = stays ?? [];
  // SPLIT1: le tan quen bam Chuyen phong thi doan sau van "confirmed"
  // trong khi khach dang o that (doan truoc in_house) — van ghi tien
  // phong dem nay cho doan sau, khong de mat doanh thu. Truy van rieng
  // + bo qua loi: chua chay SQL SPLIT1 thi kiem dem van chay nhu cu
  // (khong them cot split vao truy van chinh o tren).
  let splitSegmentsIncluded = 0;
  const { data: splitSegs } = await svc
    .from("reservations")
    .select("id, guest_name, check_in, check_out, adults, children, total_amount, rate_plan_id, channex_booking_id, nightly_rates, tax_snapshot, split_stay_id, split_index")
    .eq("hotel_id", hotelId)
    .eq("status", "confirmed")
    .lte("check_in", current)
    .gt("check_out", current)
    .not("split_stay_id", "is", null)
    .gt("split_index", 1);
  if (splitSegs && splitSegs.length > 0) {
    const candidateStayIds = [
      ...new Set(splitSegs.map((r) => r.split_stay_id as string).filter(Boolean)),
    ];
    const { data: inHouseSegs } = await svc
      .from("reservations")
      .select("id, split_stay_id")
      .eq("hotel_id", hotelId)
      .eq("status", "in_house")
      .in("split_stay_id", candidateStayIds);
    const activeStayIds = new Set(
      (inHouseSegs ?? []).map((r) => r.split_stay_id as string),
    );
    const knownIds = new Set(stayList.map((r) => r.id as string));
    const included = splitSegs.filter(
      (r) => activeStayIds.has(r.split_stay_id as string) && !knownIds.has(r.id as string),
    );
    splitSegmentsIncluded = included.length;
    stayList = [...stayList, ...included];
  }
  const stayIds = stayList.map((r) => r.id as string);

  // So phong moi don (de ghi nhan "2 phong" vao dong tien phong).
  const roomCount = new Map<string, number>();
  if (stayIds.length > 0) {
    const { data: rr } = await svc
      .from("reservation_rooms")
      .select("reservation_id")
      .in("reservation_id", stayIds);
    for (const row of rr ?? [])
      roomCount.set(
        row.reservation_id as string,
        (roomCount.get(row.reservation_id as string) ?? 0) + 1,
      );
  }

  // ----- 3) Dong room da ghi roi (chay lai khong ghi trung) -----
  const postedSet = new Set<string>();
  const { data: posted } = await svc
    .from("folio_items")
    .select("reservation_id")
    .eq("hotel_id", hotelId)
    .eq("kind", "room")
    .eq("date", current)
    .eq("voided", false)
    .not("posted_at", "is", null); // CASE37FIX-20261215: dong cho ghi chua tinh da ghi
  for (const row of posted ?? []) postedSet.add(row.reservation_id as string);

  // ----- 4) Tinh gia tung dem (chi don chua ghi) -----
  type Posting = { resId: string; guestName: string; amount: number; roomCount: number; taxSnapshot: TaxSnapshot | null };
  const postings: Posting[] = [];
  const errors: string[] = [];
  const toPrice = stayList.filter((r) => !postedSet.has(r.id as string));
  const needPlan = toPrice.length > 0; // CASE37FIX-20261215: don kenh cung phan bo theo gia dem
  let dbPlans: RatePlan[] = [];
  let overrides: Record<string, number> = {};
  let basePeriods: BaseRatePeriod[] = [];
  if (needPlan) {
    const { data: plansRes, error: plansErr } = await svc
      .from("rate_plans")
      .select("*")
      .eq("hotel_id", hotelId);
    if (plansErr)
      return NextResponse.json({ ok: false, error: plansErr.message }, { status: 500 });
    dbPlans = (plansRes ?? []).map((row) => ({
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
    // Giai doan gia goc nap TRUOC — goi suy ra can no de tinh gia goc.
    const { data: baseRes } = await svc
      .from("base_rate_periods")
      .select("*")
      .eq("hotel_id", hotelId);
    basePeriods = (baseRes ?? []).map((b) => ({
      id: b.id,
      roomTypeId: b.room_type_id,
      from: b.from_date,
      to: b.to_date,
      price: Number(b.price),
    }));
    if (planIds.size > 0) {
      // Gia NULL = dong chi co han che, khong khoa gia — bo qua (PRICE0).
      for (let from = 0; ; from += 1000) {
        const { data: page, error: priceErr } = await svc
          .from("rate_prices")
          .select("rate_plan_id, date, price")
          .in("rate_plan_id", [...planIds])
          .order("rate_plan_id").order("date")
          .range(from, from + 999);
        if (priceErr)
          return NextResponse.json({ ok: false, error: priceErr.message }, { status: 500 });
        for (const row of page ?? []) {
          if (row.price == null) continue;
          const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
          if (!plan) continue;
          if (!plan.derivedFromId) plan.prices[row.date] = Number(row.price);
          // Gia ghi de cua goi suy ra: chi nhung o lech khoi gia suy ra.
          else if (
            resolvePlanPrice(plan, row.date, dbPlans, {}, basePeriods) !== Number(row.price)
          )
            overrides[`${row.rate_plan_id}|${row.date}`] = Number(row.price);
        }
        if (!page || page.length < 1000) break;
      }
    }
  }
  for (const r of toPrice) {
    const resId = r.id as string;
    const total = Number(r.total_amount ?? 0);
    const nights = nightsBetween(r.check_in as string, r.check_out as string);
    const idx = nightsBetween(r.check_in as string, current);
    // Don kenh: chia deu totalAmount theo so dem de cac dong cong lai
    // dung bang tong cua kenh (sua lech Agoda: bang hien gia goi PMS).
    if (r.channex_booking_id) {
      const channelPlan = dbPlans.find((p) => p.id === (r.rate_plan_id as string | null));
      let amount = splitEvenly(total, nights, idx);
      if (channelPlan) {
        const bd = applyNightlyRates(priceBreakdown(channelPlan, dbPlans, r.check_in as string, r.check_out as string, (r.adults as number | null) ?? 2, (r.children as number | null) ?? 0, overrides, basePeriods), (r.nightly_rates as Record<string, number> | null) ?? undefined);
        if (bd.unpriced.length === 0) amount = allocateRoomCharges(total, bd.perNight).find((n) => n.date === current)?.price ?? amount;
      }
      postings.push({ resId, guestName: r.guest_name as string, amount, roomCount: roomCount.get(resId) ?? 1, taxSnapshot: (r.tax_snapshot as TaxSnapshot | null) ?? null });
      continue;
    }
    const plan = dbPlans.find((p) => p.id === (r.rate_plan_id as string | null));
    if (!plan) {
      errors.push(`Đơn ${resId} (${r.guest_name}): không tìm thấy gói giá.`);
      continue;
    }
    const bd = applyNightlyRates(
      priceBreakdown(
        plan,
        dbPlans,
        r.check_in as string,
        r.check_out as string,
        (r.adults as number | null) ?? 2,
        (r.children as number | null) ?? 0,
        overrides,
        basePeriods,
      ),
      (r.nightly_rates as Record<string, number> | null) ?? undefined,
    );
    const allocated = bd.unpriced.length === 0 ? allocateRoomCharges(total, bd.perNight) : [];
    const night = allocated.find((n) => n.date === current);
    postings.push({
      resId,
      guestName: r.guest_name as string,
      amount: night?.price ?? splitEvenly(total, nights, idx), // CASE37FIX-20261215
      roomCount: roomCount.get(resId) ?? 1,
      taxSnapshot: (r.tax_snapshot as TaxSnapshot | null) ?? null,
    });
  }
  // Co don tinh khong duoc gia thi dung lai, chua sang ngay — sua xong
  // chay lai, don nao ghi roi se tu bo qua.
  if (errors.length > 0)
    return NextResponse.json({
      ok: false,
      error: `Chưa chốt được ngày ${fmtDate(current)} — ${errors.length} đơn lỗi:\n${errors.join("\n")}`,
      errors,
    });

  // ----- 5) Ghi dong tien phong -----
  const nowIso = new Date().toISOString();
  let inserted = 0;
  let roomTotal = 0;
  for (const p of postings) {
    const label =
      `Tiền phòng — đêm ${fmtDate(current)}` +
      (p.roomCount > 1 ? ` (${p.roomCount} phòng)` : "");
    // FIN2: tach VAT8 cua dem nay theo ti le trong snapshot cua don
    // (don cu khong snapshot: 8%) roi luu san — dem da chot khong tinh
    // lai khi thue doi, va dong nay la nguon cho VAT8 o trang chi tiet.
    const vat = roomVatOfSnapshot(p.taxSnapshot);
    const taxAmount = Math.round((p.amount * vat.rate) / (100 + vat.rate));
    // CASE37FIX-20261215: upsert de dong cho ghi (da chuyen folio/xuat hoa
    // don) thanh posted ma khong mat folio_id/invoice_id/pending_moves.
    const { error } = await svc.from("folio_items").upsert({
      id: pendingRoomChargeId(p.resId, current),
      reservation_id: p.resId,
      hotel_id: hotelId,
      account_id: hotel.account_id,
      date: current,
      label,
      amount: p.amount,
      quantity: 1,
      kind: "room",
      posted_at: nowIso,
      tax_amount: taxAmount,
      tax_code: vat.code,
    }, { onConflict: "id" });
    if (error) {
      return NextResponse.json({
        ok: false,
        error: `Ghi tiền phòng đơn ${p.resId} không thành công: ${error.message} — đã ghi ${inserted} đơn, chạy lại để ghi tiếp.`,
      });
    }
    inserted += 1;
    roomTotal += p.amount;
  }

  // ----- 6) Danh dau posted cac giao dich den ngay chot -----
  await svc
    .from("folio_items")
    .update({ posted_at: nowIso })
    .eq("hotel_id", hotelId)
    .lte("date", current)
    .is("posted_at", null)
    .eq("voided", false);

  // ----- 7) Ghi lan chay (da co dong cho ngay nay thi thoi) -----
  const { data: existingRun } = await svc
    .from("night_audit_runs")
    .select("id")
    .eq("hotel_id", hotelId)
    .eq("business_date", current)
    .maybeSingle();
  if (!existingRun) {
    await svc.from("night_audit_runs").insert({
      hotel_id: hotelId,
      account_id: hotel.account_id,
      business_date: current,
      rooms_posted: inserted,
      room_total: roomTotal,
      auto,
      run_by: auto ? "auto" : caller.userId,
    });
  }

  // ----- 8) Sang ngay lam viec tiep theo (chi khi ngay hien tai chua doi) -----
  const next = addDays(current, 1);
  const updateQuery = svc
    .from("hotels")
    .update({ business_date: next })
    .eq("id", hotelId);
  const { data: updated } = storedBd
    ? await updateQuery.eq("business_date", current).select("id")
    : await updateQuery.is("business_date", null).select("id");
  const advanced = (updated ?? []).length > 0;

  // ----- 9) Nhat ky -----
  await svc.from("audit_logs").insert({
    hotel_id: hotelId,
    account_id: hotel.account_id,
    user_id: auto ? null : caller.userId,
    actor_name: auto ? "Hệ thống (tự động)" : (caller.displayName ?? "Admin"),
    action: "night_audit_run",
    entity_type: "hotel",
    entity_id: hotelId,
    summary: `Kiểm đêm ${fmtDate(current)}: ghi tiền phòng ${inserted} đơn, ${fmt(roomTotal)}₫${auto ? " (tự động 2 giờ sáng)" : ""}${advanced ? "" : " — ngày làm việc đã được chốt trước đó"}`,
    details: { businessDate: current, roomsPosted: inserted, roomTotal, auto, splitSegmentsIncluded },
  });

  return NextResponse.json({
    ok: true,
    ran: true,
    businessDate: current,
    nextBusinessDate: next,
    roomsPosted: inserted,
    alreadyPosted: postedSet.size,
    roomTotal,
    splitSegmentsIncluded,
    advanced,
  });
}
