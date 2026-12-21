// NIGHTAUDIT2-20261221 — xem moi luc khong chot; chot tay chi ngay da qua 12h dem.
// CURR3-20261218 — kiem dem tinh gia/thue/chia dem theo tien te khach san.
// MVP1A-20261218 — lib/night-audit-server.ts
// Loi kiem dem dung chung: nut chay tay (admin), tu dong khi mo app va
// cron may chu 2 gio sang deu vao day — 1 cach chot ngay duy nhat.
// Logic giu nguyen ban route cu (FREEZE1), chi tach khoi phan quyen.

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  applyNightlyRates,
  nightsBetween,
  priceBreakdown,
  roomVatOfSnapshot,
} from "@/lib/booking-rules";
import { allocateRoomCharges, pendingRoomChargeId } from "@/lib/room-charge-folio";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import {
  resolvePlanPrice,
  type BaseRatePeriod,
  type RatePlan,
  type TaxSnapshot,
} from "@/lib/mock-data";

const DAY_MS = 86_400_000;
const fmtDate = (d: string) => d.split("-").reverse().join("/");
const fmt = (n: number, currency = "VND") => formatMoneyExact(n, currency); // CURR3-20261218
const addDays = (d: string, n: number) =>
  new Date(new Date(d + "T00:00:00Z").getTime() + n * DAY_MS).toISOString().slice(0, 10);
const todayInTz = (tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const hourInTz = (tz: string) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hour12: false }).format(new Date()));
const splitEvenly = (total: number, nights: number, idx: number, currency = "VND") => {
  const n = Math.max(1, nights);
  const base = roundMoney(total / n, currency);
  return idx === n - 1 ? roundMoney(total - base * (n - 1), currency) : base;
};

export type NightAuditOpts = {
  hotelId: string;
  auto: boolean;
  // Cron may chu khong co nguoi dung: bo trong callerAccountId/actorUserId.
  callerAccountId?: string | null;
  actorUserId?: string | null;
  actorName?: string | null;
};

export async function runNightAuditCore(svc: SupabaseClient, opts: NightAuditOpts): Promise<NextResponse> {
  const hotelId = opts.hotelId;
  const auto = opts.auto;
  // ----- 1) Khach san + ngay lam viec can chot -----
  const { data: hotel, error: hotelErr } = await svc
    .from("hotels")
    .select("id, account_id, business_date, timezone, currency")
    .eq("id", hotelId)
    .single();
  if (hotelErr || !hotel)
    return NextResponse.json(
      { ok: false, error: "Không tìm thấy khách sạn: " + (hotelErr?.message ?? "") },
      { status: 404 },
    );
  if (opts.callerAccountId && (hotel.account_id as string) !== opts.callerAccountId)
    return NextResponse.json(
      { ok: false, error: "Khách sạn này không thuộc tài khoản của bạn." },
      { status: 403 },
    );
  const tz = (hotel.timezone as string | null) ?? "Asia/Ho_Chi_Minh";
  const currency = (hotel.currency as string | null) ?? "VND"; // CURR3-20261218
  const today = todayInTz(tz);
  const storedBd = hotel.business_date as string | null;
  // Ngay can chot: ngay lam viec da luu; chua chay lan nao thi chay tay
  // chot hom nay, tu dong chot hom qua (ngay vua ket thuc tron ven).
  const current = storedBd ?? addDays(today, -1);
  if (current >= today)
    return NextResponse.json({ ok: false, alreadyClosed: true, businessDate: current, error: `Chưa qua 12 giờ đêm của ngày ${fmtDate(current)} nên chưa chốt được — xem trước được, chốt tay sau 12 giờ đêm hoặc tự động 2 giờ sáng.` });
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
  // FREEZE1-20261217: dong cho ghi da xuat hoa don thi chi danh dau
  // posted_at, giu nguyen so tien/thue/nhan da xuat — lech gia hien tai
  // khong duoc chan kiem dem hay ghi de len hoa don.
  const invoicedPending = new Map<string, { id: string; amount: number }>();
  for (let from = 0; ; from += 1000) {
    const { data: page } = await svc
      .from("folio_items")
      .select("id, reservation_id, amount, posted_at, invoice_id")
      .eq("hotel_id", hotelId)
      .eq("kind", "room")
      .eq("date", current)
      .eq("voided", false)
      .order("id", { ascending: true })
      .range(from, from + 999);
    for (const row of page ?? []) {
      if (row.posted_at) postedSet.add(row.reservation_id as string);
      else if (row.invoice_id)
        invoicedPending.set(row.reservation_id as string, { id: row.id as string, amount: Number(row.amount ?? 0) });
    }
    if (!page || page.length < 1000) break;
  }

  // ----- 4) Tinh gia tung dem (chi don chua ghi) -----
  type Posting = { resId: string; guestName: string; amount: number; roomCount: number; taxSnapshot: TaxSnapshot | null };
  const postings: Posting[] = [];
  const errors: string[] = [];
  const toPrice = stayList.filter((r) => !postedSet.has(r.id as string) && !invoicedPending.has(r.id as string));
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
            resolvePlanPrice(plan, row.date, dbPlans, {}, basePeriods, currency) !== Number(row.price)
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
      let amount = splitEvenly(total, nights, idx, currency);
      if (channelPlan) {
        const bd = applyNightlyRates(priceBreakdown(channelPlan, dbPlans, r.check_in as string, r.check_out as string, (r.adults as number | null) ?? 2, (r.children as number | null) ?? 0, overrides, basePeriods, currency), (r.nightly_rates as Record<string, number> | null) ?? undefined);
        if (bd.unpriced.length === 0) amount = allocateRoomCharges(total, bd.perNight, currency).find((n) => n.date === current)?.price ?? amount;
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
        currency,
      ),
      (r.nightly_rates as Record<string, number> | null) ?? undefined,
    );
    const allocated = bd.unpriced.length === 0 ? allocateRoomCharges(total, bd.perNight, currency) : [];
    const night = allocated.find((n) => n.date === current);
    postings.push({
      resId,
      guestName: r.guest_name as string,
      amount: night?.price ?? splitEvenly(total, nights, idx, currency), // CASE37FIX-20261215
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
  for (const r of stayList) {
    const pending = invoicedPending.get(r.id as string);
    if (!pending || postedSet.has(r.id as string)) continue;
    const { error } = await svc.from("folio_items")
      .update({ posted_at: nowIso })
      .eq("id", pending.id).is("posted_at", null);
    if (error)
      return NextResponse.json({
        ok: false,
        error: `Đánh dấu đã ghi sổ dòng tiền phòng đã xuất hoá đơn của đơn ${r.id} không thành công: ${error.message} — đã ghi ${inserted} đơn, chạy lại để ghi tiếp.`,
      });
    inserted += 1;
    roomTotal += pending.amount;
  }
  for (const p of postings) {
    const label =
      `Tiền phòng — đêm ${fmtDate(current)}` +
      (p.roomCount > 1 ? ` (${p.roomCount} phòng)` : "");
    // FIN2: tach VAT8 cua dem nay theo ti le trong snapshot cua don
    // (don cu khong snapshot: 8%) roi luu san — dem da chot khong tinh
    // lai khi thue doi, va dong nay la nguon cho VAT8 o trang chi tiet.
    const vat = roomVatOfSnapshot(p.taxSnapshot);
    const taxAmount = roundMoney((p.amount * vat.rate) / (100 + vat.rate), currency);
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
      run_by: auto ? "auto" : opts.actorUserId,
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
    user_id: auto ? null : opts.actorUserId,
    actor_name: auto ? "Hệ thống (tự động)" : (opts.actorName ?? "Admin"),
    action: "night_audit_run",
    entity_type: "hotel",
    entity_id: hotelId,
    summary: `Kiểm đêm ${fmtDate(current)}: ghi tiền phòng ${inserted} đơn, ${fmt(roomTotal, currency)}${auto ? " (tự động 2 giờ sáng)" : ""}${advanced ? "" : " — ngày làm việc đã được chốt trước đó"}`,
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

export async function runNightAudit(
  svc: SupabaseClient,
  opts: NightAuditOpts
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = (await runNightAuditCore(svc, opts)) as unknown as {
    status: number;
    json: () => Promise<Record<string, unknown>>;
  };
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
