// AUDIT1256-20261223 — in Folio can folio.invoice o dung toa.
// AUDIT1255-20261222 — dong bo gia/dong ban/in/VAT/kiem dem/tien/nhat ky.
// AUDIT1222-20261221 — chua dang nhap thi ve /login?next=<trang in nay> (dang nhap xong quay lai dung folio, giu ca tham so loc); staff da dang nhap in binh thuong.
// POSTFIX1-20261218 — so du am in theo nguon tien thua (kenh khong hoan khach tai quay).
// STOPLOAD1-20261219 — in Folio nhan tien kenh du khong hoan khach tai quay.
// FOLIOFIX5-20261216 — in dung Folio/bo loc da chon, tong dong loc + tong Folio chinh xac.
// FOLIOFIX4-20261216 — in dung Folio/bo loc da chon, AR theo Folio, tien chinh xac, Debit gom VAT.
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE38FIX-20261215 — in nguon/thu tien + tach tien kenh/quay.
// CASE37FIX-20261215 — in theo tung folio, tien phong dem nam dung folio.
// CASE33FIX-20261215 — lam tron tien dung chung lib/money nhu chi tiet/danh sach + khu vuc ky.
// FIX33 — tong ket: gia chua thue + VAT = tong. Nen SPLITFIX1.
// ACTIONS1 — trang in folio (mo tu menu ACTIONS, khong khung app).
// Tien phong hien 1 dong tong (N dem) — chi tiet tung dem xem o tab Folio.
"use client";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { fetchHotelPermissions } from "@/lib/current-role";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import { fetchAllPages } from "@/lib/paged-query"; // FOLIOFIX4-20261216
import { allocateRoomCharges, roomChargeFolioId, roomChargeTotalForFolio, sortFolios } from "@/lib/room-charge-folio"; // CASE37FIX-20261215
import {
  applyNightlyRates,
  computeTaxLines,
  priceBreakdown,
  terminalChargeItems,
  paymentBreakdown,
  terminalFolioTotals,
  isRoomAdjustment,
  folioServiceVatTotal,
  channelPaidAmount,
  counterPaidAmount,
} from "@/lib/booking-rules";
import {
  bookingSourceLabel,
  getChannelName,
  resolvePlanPrice,
  type BaseRatePeriod,
  type FolioItem,
  type RatePlan,
  type Reservation,
  type TaxSnapshot,
} from "@/lib/mock-data";

const fmtDate = (d: string) => {
  const [y, m, dd] = d.split("-");
  return `${dd}/${m}/${y}`;
};

type HotelInfo = { name: string; address: string; phone: string; email: string; currency?: string | null };
type ResInfo = { guest_name: string; check_in: string; check_out: string; channel_code?: string | null; total_amount: number; paid_amount: number; status: string; rate_plan_id?: string | null; nightly_rates?: Record<string, number> | null; adults?: number | null; children?: number | null; channex_booking_id?: string | null; payment_collector?: string | null; group_id?: string | null };
type ItemRow = { id: string; date: string; label: string; amount: number; method?: string | null; voided?: boolean; kind?: string | null; note?: string | null; quantity?: number | null; tax_amount?: number | null; tax_code?: string | null; posted_at?: string | null; folio_id?: string | null; payment_source?: string | null; original_item_id?: string | null; adjustment_target?: string | null }; // CASE37FIX-20261215
const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};
// Chia deu tong don cho cac dem, phan le don vao dem cuoi (giong trang chi tiet khi khong co goi gia).
const splitNights = (total: number, n: number, checkIn: string, currency = "VND"): { date: string; price: number | null }[] => { // CURR3-20261218
  const base = roundMoney(total / Math.max(1, n), currency);
  return Array.from({ length: n }, (_, i) => ({ date: addDays(checkIn, i), price: i === n - 1 ? roundMoney(total - base * (n - 1), currency) : base }));
};

export default function FolioPrintPage() {
  const router = useRouter(); // AUDIT1222-20261221
  const params = useParams();
  const resId = String(params.reservationId ?? "");
  const [hotel, setHotel] = useState<HotelInfo | null>(null);
  const [res, setRes] = useState<ResInfo | null>(null);
  const [rooms, setRooms] = useState<string[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [folios, setFolios] = useState<{ id: string; name: string; createdAt?: string }[]>([]); // CASE37FIX-20261215
  const [transferred, setTransferred] = useState(0);
  const [transferredChannel, setTransferredChannel] = useState(0);
  const [arEntries, setArEntries] = useState<{ id?: string; amount: number; debtor_type?: string | null; folio_id?: string | null; folio_name?: string | null; created_at?: string | null }[]>([]); // FOLIOFIX4-20261216
  const [businessDate, setBusinessDate] = useState<string | null>(null); // FOLIOFIX4-20261216
  const [nights, setNights] = useState(0);
  // FIN2 — snapshot thue cua don + gia tung dem (de tinh VAT8).
  const [snap, setSnap] = useState<TaxSnapshot | null>(null);
  const [roomNights, setRoomNights] = useState<{ date: string; price: number | null }[]>([]);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false); // AUDIT1255: khong in du lieu nua chung
  useEffect(() => {
    if (!resId) return;
    (async () => {
      // AUDIT1222-20261221: trang in khong qua khung app/AuthGate nen tu
      // kiem dang nhap truoc khi tai — chua dang nhap thi ve login va
      // nho duong quay lai (ke ca ?folio=... cua bo loc in).
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session) {
        const next = window.location.pathname + window.location.search;
        router.replace(`/login?next=${encodeURIComponent(next)}`);
        return;
      }
      const { data: hotelRow } = await supabase.from("reservations").select("hotel_id").eq("id", resId).maybeSingle();
      if (!hotelRow?.hotel_id) { setError("Không tìm thấy đơn này."); return; }
      const permissions = await fetchHotelPermissions(String(hotelRow.hotel_id));
      if (!permissions.has("folio.invoice") && !permissions.has("folio.view")) {
        setError("Vai trò của bạn ở khách sạn này không có quyền xem/in Folio."); return;
      }
      const { data, error } = await supabase.from("reservations").select("hotel_id, guest_name, check_in, check_out, channel_code, total_amount, paid_amount, status, rate_plan_id, nightly_rates, tax_snapshot, adults, children, channex_booking_id, payment_collector, group_id").eq("id", resId).single();
      if (error || !data) { setError("Không tìm thấy đơn này."); return; }
      setRes(data as ResInfo);
      const ci = new Date(data.check_in + "T00:00:00");
      const co = new Date(data.check_out + "T00:00:00");
      const nightsCount = Math.max(0, Math.round((co.getTime() - ci.getTime()) / 86400000));
      setNights(nightsCount);
      setSnap((data.tax_snapshot as TaxSnapshot | null) ?? null);
      // FIN2 — gia tung dem de tinh VAT8 (giong trang chi tiet): co goi gia
      // thi dung priceBreakdown, khong co thi chia deu tong don.
      let nights2: { date: string; price: number | null }[] = [];
      let printCurrency = "VND"; // CURR3-20261218
      const planId = data.rate_plan_id as string | null;
      if (planId) {
        const [plansRes, baseRes, hotelCurRes] = await Promise.all([
          supabase.from("rate_plans").select("*").eq("hotel_id", data.hotel_id),
          supabase.from("base_rate_periods").select("*").eq("hotel_id", data.hotel_id),
          supabase.from("hotels").select("currency").eq("id", data.hotel_id).maybeSingle(), // CURR3-20261218
        ]);
        printCurrency = (hotelCurRes.data?.currency as string | undefined) ?? "VND";
        const dbPlans: RatePlan[] = (plansRes.data ?? []).map((row) => ({
          id: row.id, channelCode: row.channel_code, roomTypeId: row.room_type_id, name: row.name,
          cancellationPolicy: row.cancellation_policy as RatePlan["cancellationPolicy"], prices: {},
          publicName: row.public_name ?? undefined, mealPlan: row.meal_plan as RatePlan["mealPlan"],
          baseOccupancy: row.base_occupancy, extraAdultFee: Number(row.extra_adult_fee), extraChildFee: Number(row.extra_child_fee),
          derivedFromId: row.derived_from_id ?? undefined, formulaId: row.formula_id ?? undefined,
        }));
        const basePeriods: BaseRatePeriod[] = (baseRes.data ?? []).map((b) => ({
          id: b.id, roomTypeId: b.room_type_id, from: b.from_date, to: b.to_date, price: Number(b.price),
        }));
        const overrides: Record<string, number> = {};
        const planIds = new Set(dbPlans.map((p) => p.id));
        if (planIds.size > 0) {
          for (let from = 0; ; from += 1000) {
            const { data: page } = await supabase.from("rate_prices").select("rate_plan_id, date, price").in("rate_plan_id", [...planIds]).order("rate_plan_id").order("date").range(from, from + 999);
            for (const row of page ?? []) {
              if (row.price == null) continue;
              const plan = dbPlans.find((p) => p.id === row.rate_plan_id);
              if (!plan) continue;
              if (!plan.derivedFromId) plan.prices[row.date] = Number(row.price);
              else if (resolvePlanPrice(plan, row.date, dbPlans, {}, basePeriods, printCurrency) !== Number(row.price)) overrides[`${row.rate_plan_id}|${row.date}`] = Number(row.price);
            }
            if (!page || page.length < 1000) break;
          }
        }
        const plan = dbPlans.find((p) => p.id === planId);
        if (plan) {
          const bd = applyNightlyRates(
            priceBreakdown(plan, dbPlans, data.check_in, data.check_out, (data.adults as number | null) ?? Math.max(1, ((data.adults as number | null) ?? 0) + ((data.children as number | null) ?? 0)), (data.children as number | null) ?? 0, overrides, basePeriods, printCurrency),
            (data.nightly_rates as Record<string, number> | null) ?? undefined,
          );
          if (bd.unpriced.length === 0) nights2 = bd.perNight.map((n) => ({ date: n.date, price: n.price }));
        }
      }
      if (nights2.length === 0) nights2 = splitNights(Number(data.total_amount), nightsCount, data.check_in, printCurrency);
      setRoomNights(allocateRoomCharges(Number(data.total_amount), nights2, printCurrency)); // CASE37FIX-20261215
      const [h, rr, fi, ar, fo] = await Promise.all([ // CASE37FIX-20261215
        supabase.from("hotels").select("name, address, profile, currency, business_date").eq("id", data.hotel_id).single(),
        supabase.from("reservation_rooms").select("room_number").eq("reservation_id", resId),
        fetchAllPages((from, to) => supabase.from("folio_items").select("id, date, label, amount, method, voided, kind, note, quantity, tax_amount, tax_code, posted_at, folio_id, payment_source, original_item_id, adjustment_target").eq("reservation_id", resId).order("date", { ascending: true }).order("id", { ascending: true }).range(from, to)),
        fetchAllPages((from, to) => supabase.from("ar_entries").select("id, amount, status, debtor_type, folio_id, folio_name, created_at").eq("reservation_id", resId).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
        fetchAllPages((from, to) => supabase.from("folios").select("id, name, created_at").eq("reservation_id", resId).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      ]);
      if (h.data) {
        // SDT/email nam trong profile (khong phai cot cua bang hotels) — doc tu profile.
        const p = (h.data.profile ?? {}) as Record<string, any>;
        setHotel({ name: h.data.name ?? "", address: h.data.address ?? "", phone: p.phone ?? "", email: p.email ?? "", currency: h.data.currency ?? "VND" }); setBusinessDate((h.data as any).business_date ?? null);
      }
      setRooms((rr.data ?? []).map((x) => x.room_number));
      setItems((fi.data ?? []) as ItemRow[]);
      setFolios(((fo.data ?? []) as { id: string; name: string; created_at?: string }[]).map((f) => ({ id: f.id, name: f.name, createdAt: f.created_at }))); // FREEZE1-20261217
      setArEntries((ar.data ?? []) as any); setTransferred((ar.data ?? []).reduce((a, x: any) => a + Number(x.amount), 0)); setTransferredChannel((ar.data ?? []).filter((a: any) => a.debtor_type === "channel").reduce((a, x: any) => a + Number(x.amount), 0));
      setLoaded(true); // AUDIT1255
    })();
  }, [resId, router]);
  if (error) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-danger">{error}</main>;
  if (!res || !loaded) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-muted">Đang tải folio…</main>; // AUDIT1255
  const fmt = (n: number) => formatMoneyExact(n, hotel?.currency ?? "VND"); // FOLIOFIX4-20261216
  const live = items.filter((f) => !f.voided);
  // FIN2 — sua loi dem 2 lan tien phong: dong kind room (Kiem dem da ghi)
  // khong cong vao extras (tien phong da nam trong total_amount roi) —
  // truoc day in folio sau Kiem dem bi doi tong tien phong.
  const extras = live.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
  const roomRev = live.filter((f) => !f.method && f.kind === "room_revenue").reduce((a, f) => a + f.amount, 0);
  const roomAdjust = live.filter((f) => isRoomAdjustment({ kind: (f.kind ?? undefined) as FolioItem["kind"], label: f.label, adjustmentTarget: (f.adjustment_target ?? undefined) as any })).reduce((a, f) => a + f.amount, 0); // FOLIOFIX4-20261216
  const refundIssued = -live.filter((f) => f.kind === "refund").reduce((a, f) => a + f.amount, 0);
  // FIN2 — VAT dung ham chung (VAT8 chi tach dong, VAT10 cong vao tong).
  const folioForTax: FolioItem[] = live.map((f) => ({
    id: f.id, reservationId: resId, date: f.date, label: f.label, amount: f.amount,
    method: f.method ?? undefined, voided: f.voided ?? undefined,
    kind: (f.kind ?? undefined) as FolioItem["kind"],
    taxAmount: f.tax_amount ?? undefined, taxCode: f.tax_code ?? undefined, postedAt: f.posted_at ?? undefined, folioId: f.folio_id ?? undefined, paymentSource: (f.payment_source ?? undefined) as FolioItem["paymentSource"], originalItemId: f.original_item_id ?? undefined, adjustmentTarget: (f.adjustment_target ?? undefined) as FolioItem["adjustmentTarget"], // FOLIOFIX4-20261216
  }));
  const terminal = terminalFolioTotals /* CASE6FIX-20261213 */({ id: resId, status: res.status, channelCode: res.channel_code ?? "", checkIn: res.check_in, checkOut: res.check_out, totalAmount: res.total_amount, paidAmount: res.paid_amount, transferredAmount: transferred, channexBookingId: res.channex_booking_id ?? undefined, paymentCollector: (res.payment_collector ?? "hotel_collect") as Reservation["paymentCollector"], groupId: res.group_id ?? undefined } as Reservation, folioForTax);
  const tax = computeTaxLines({ booking: { taxSnapshot: snap, totalAmount: res.total_amount } as Reservation, items: terminal.isTerminal ? terminalChargeItems(folioForTax) : folioForTax, nightlyPrices: terminal.isTerminal ? roomNights.filter((n) => folioForTax.some((f) => f.kind === "room" && f.postedAt && f.date === n.date)) : roomNights, currency: hotel?.currency ?? "VND" });
  const totalDue = terminal.isTerminal ? terminal.totalDue : res.total_amount + extras + tax.vatService + tax.roomExclusive;
  const balance = terminal.isTerminal ? terminal.balance : totalDue - res.paid_amount - transferred;
  const payBreakdown = paymentBreakdown({ id: resId, status: res.status, channelCode: res.channel_code ?? "", checkIn: res.check_in, checkOut: res.check_out, totalAmount: res.total_amount, paidAmount: res.paid_amount, paymentCollector: (res.payment_collector ?? "hotel_collect") as Reservation["paymentCollector"] } as Reservation, totalDue, folioForTax, transferred, transferredChannel, hotel?.currency ?? "VND"); // CASE38FIX-20261215
  // CASE37FIX-20261215: so du tung folio (tong cac folio = tong don).
  const folioList = folios.length > 0 ? sortFolios(folios) : [{ id: "default", name: "Folio 1" }]; // FREEZE1-20261217
  const firstFolioId = folioList[0].id;
  const folioBalance = (fid: string) => {
    const fItems = live.filter((f) => (f.folio_id ?? firstFolioId) === fid);
    const paid = fItems.filter((f) => f.method && f.method !== "direct_bill").reduce((a, f) => a + f.amount, 0); const transferredHere = arEntries.filter((a) => (a.folio_id ?? firstFolioId) === fid).reduce((sum, a) => sum + Number(a.amount), 0); // FOLIOFIX4-20261216
    if (terminal.isTerminal) {
      if (terminal.isChannel) return 0;
      const charges = fItems.filter((f) => !f.method && (f.kind !== "room" || !!f.posted_at));
      const vat = folioServiceVatTotal(folioForTax.filter((f) => (f.folioId ?? firstFolioId) === fid)); // FOLIOFIX5-20261216
      return charges.reduce((a, f) => a + f.amount, 0) + vat - paid - transferredHere;
    }
    const room = roomChargeTotalForFolio(roomNights, folioForTax, fid, firstFolioId);
    const charges = fItems.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
    const vat = folioServiceVatTotal(folioForTax.filter((f) => (f.folioId ?? firstFolioId) === fid)); // FOLIOFIX5-20261216
    const roomExc = fid === firstFolioId
      ? tax.roomExclusive - folioList.filter((f) => f.id !== firstFolioId).reduce((a, f) => a + (res.total_amount > 0 ? roundMoney((tax.roomExclusive * roomChargeTotalForFolio(roomNights, folioForTax, f.id, firstFolioId)) / res.total_amount, hotel?.currency ?? "VND") : 0), 0)
      : res.total_amount > 0 ? roundMoney((tax.roomExclusive * room) / res.total_amount, hotel?.currency ?? "VND") : 0;
    return room + charges + vat + roomExc - paid - transferredHere;
  };
  const roomExcForFolio = (fid: string) => {
    const room = roomChargeTotalForFolio(roomNights, folioForTax, fid, firstFolioId);
    return fid === firstFolioId
      ? tax.roomExclusive - folioList.filter((f) => f.id !== firstFolioId).reduce((a, f) => a + (res.total_amount > 0 ? roundMoney((tax.roomExclusive * roomChargeTotalForFolio(roomNights, folioForTax, f.id, firstFolioId)) / res.total_amount, hotel?.currency ?? "VND") : 0), 0)
      : res.total_amount > 0 ? roundMoney((tax.roomExclusive * room) / res.total_amount, hotel?.currency ?? "VND") : 0;
  };
  const folioChargeTotal = (fid: string) => { // FOLIOFIX5-20261216
    const fItems = live.filter((f) => (f.folio_id ?? firstFolioId) === fid);
    const vat = folioServiceVatTotal(folioForTax.filter((f) => (f.folioId ?? firstFolioId) === fid));
    if (terminal.isTerminal) {
      const charges = fItems.filter((f) => !f.method && (f.kind !== "room" || !!f.posted_at));
      return charges.reduce((a, f) => a + f.amount, 0) + vat;
    }
    return roomChargeTotalForFolio(roomNights, folioForTax, fid, firstFolioId)
      + fItems.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0)
      + vat + roomExcForFolio(fid);
  };
  // FOLIOFIX4-20261216: pham vi in tu trang chi tiet (Folio + bo loc).
  const search = typeof window !== "undefined" ? new URLSearchParams(window.location.search || sessionStorage.getItem(`folio-print-scope:${resId}`) || "") : new URLSearchParams(); // FOLIOFIX5-20261216
  const requestedFolioId = search.get("folioId") || "";
  const selectedFolioName = search.get("folioName") || "";
  const selectedFolioId = requestedFolioId === "default" ? firstFolioId : requestedFolioId;
  const matchedFolios = selectedFolioId ? folioList.filter((f) => f.id === selectedFolioId) : folioList;
  const printFolios = matchedFolios.length > 0 ? matchedFolios : folioList.slice(0, 1); // FOLIOFIX5-20261216: khong in trang trong vi id cu
  const txFilter = search.get("tx") || "all";
  const auditFilter = search.get("audit") === "1";
  const groupFilter = search.get("group") || "none";
  const fromFilter = search.get("from") || "";
  const toFilter = search.get("to") || "";
  const qFilter = (search.get("q") || "").trim().toLowerCase();
  const todayLocal = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const isPostedRow = (date: string, postedAt?: string | null, isRoom = false) => !!postedAt || (isRoom ? date < todayLocal : date <= (businessDate ?? todayLocal)); // FOLIOFIX5-20261216
  const rowMatches = (date: string, label: string, note: string, voided: boolean, postedAt?: string | null, type = "", isRoom = false) => {
    if (fromFilter && date < fromFilter) return false;
    if (toFilter && date > toFilter) return false;
    if (txFilter === "posted" && !isPostedRow(date, postedAt, isRoom)) return false;
    if (txFilter === "pending" && isPostedRow(date, postedAt, isRoom)) return false;
    if (!auditFilter && voided) return false;
    if (qFilter && !`${label} ${note} ${type} ${fmtDate(date)}`.toLowerCase().includes(qFilter)) return false;
    return true;
  };
  const itemType = (f: ItemRow) => f.kind === "room" ? "Tiền phòng" : f.kind === "room_revenue" ? "Doanh thu phòng" : f.kind === "payment" ? "Thanh toán" : f.kind === "refund" ? "Hoàn tiền" : f.kind === "adjustment" ? "Điều chỉnh" : "Dịch vụ";
  const arDate = (a: { created_at?: string | null }) => a.created_at ? (() => { const d = new Date(a.created_at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })() : todayLocal;
  const arLabel = (a: { debtor_type?: string | null; folio_name?: string | null }) => a.debtor_type === "guest" ? `Chuyển sang phải thu (khách bỏ đi${a.folio_name ? ` · ${a.folio_name}` : ""})` : "Chuyển sang phải thu (kênh)";
  const scopeFolioIds = printFolios.map((f) => f.id);
  const scopeItems = live.filter((f) => scopeFolioIds.includes(f.folio_id ?? firstFolioId));
  const scopePaid = scopeItems.filter((f) => f.method && f.method !== "direct_bill").reduce((a, f) => a + f.amount, 0);
  const scopeTransferred = arEntries.filter((a) => scopeFolioIds.includes(a.folio_id ?? firstFolioId)).reduce((a, x) => a + Number(x.amount), 0);
  const scopeBalance = printFolios.reduce((a, f) => a + folioBalance(f.id), 0);
  const scopeTotalDue = printFolios.reduce((a, f) => a + folioChargeTotal(f.id), 0); // FOLIOFIX5-20261216
  const scopeFolioForTax = folioForTax.filter((f) => scopeFolioIds.includes(f.folioId ?? firstFolioId));
  const scopeChannelPaid = channelPaidAmount(scopeFolioForTax); // FOLIOFIX5-20261216
  const scopeCounterPaid = counterPaidAmount(scopeFolioForTax);
  const scopeRefund = -scopeItems.filter((f) => f.kind === "refund").reduce((a, f) => a + f.amount, 0);
  const filteredRoomRows = printFolios.flatMap((fo) => roomNights.filter((n) => roomChargeFolioId(folioForTax, n.date, firstFolioId) === fo.id && rowMatches(n.date, `Tiền phòng — đêm ${fmtDate(n.date)}`, "", false, folioForTax.find((x) => x.kind === "room" && x.date === n.date && !x.voided)?.postedAt, "Tiền phòng", true)).map((n) => ({ folioId: fo.id, date: n.date, amount: n.price ?? 0 })));
  const filteredItems = items.filter((f) => scopeFolioIds.includes(f.folio_id ?? firstFolioId) && (terminal.isTerminal ? (f.kind !== "room" || !!f.posted_at) : f.kind !== "room") && rowMatches(f.date, f.label, f.note ?? "", !!f.voided, f.posted_at, itemType(f), f.kind === "room"));
  const filteredAr = arEntries.filter((a) => scopeFolioIds.includes(a.folio_id ?? firstFolioId) && rowMatches(arDate(a), arLabel(a), "", false, a.created_at, "Chuyển phải thu"));
  const filteredDebit = (terminal.isTerminal ? filteredItems.filter((f) => !f.voided && f.kind === "room").reduce((a, f) => a + f.amount, 0) : filteredRoomRows.reduce((a, n) => a + n.amount, 0)) + filteredItems.filter((f) => !f.voided && !f.method && f.kind !== "room").reduce((a, f) => a + (f.kind === "service" || (f.kind === "adjustment" && !isRoomAdjustment({ kind: "adjustment", label: f.label, adjustmentTarget: (f.adjustment_target ?? undefined) as any })) ? f.amount + (f.tax_amount ?? 0) : f.amount), 0); // FOLIOFIX5-20261216
  const filteredCredit = filteredItems.filter((f) => !f.voided && f.method && f.method !== "direct_bill").reduce((a, f) => a + f.amount, 0) + filteredAr.reduce((a, x) => a + Number(x.amount), 0);
  const scopeTax = computeTaxLines({ booking: { taxSnapshot: snap, totalAmount: res.total_amount } as Reservation, items: terminal.isTerminal ? terminalChargeItems(scopeFolioForTax) : scopeFolioForTax, nightlyPrices: roomNights.filter((n) => scopeFolioIds.includes(roomChargeFolioId(folioForTax, n.date, firstFolioId)) && (!terminal.isTerminal || folioForTax.some((f) => f.kind === "room" && f.postedAt && f.date === n.date))), currency: hotel?.currency ?? "VND" }); // FOLIOFIX5-20261216
  const scopeRoomExclusive = terminal.isTerminal ? 0 : printFolios.reduce((a, f) => a + roomExcForFolio(f.id), 0);
  const scopeLabel = selectedFolioId ? (printFolios[0]?.name ?? selectedFolioName ?? "Folio đã chọn") : "Tất cả Folio";
  const filterLabel = [txFilter === "posted" ? "Chỉ dòng đã ghi" : txFilter === "pending" ? "Chỉ dòng chờ ghi" : "Mọi dòng", auditFilter ? "gồm dòng đã huỷ" : "không gồm dòng đã huỷ", fromFilter || toFilter ? `${fromFilter ? fmtDate(fromFilter) : "…"} → ${toFilter ? fmtDate(toFilter) : "…"}` : "", qFilter ? `tìm “${search.get("q")}”` : "", groupFilter !== "none" ? `nhóm: ${groupFilter}` : ""].filter(Boolean).join(" · ");

  return (
    <main className="mx-auto max-w-3xl px-6 py-8 text-sm text-ink">
      <style>{`@media print { .no-print { display: none !important; } body { background: #fff; } }`}</style>
      <div className="no-print mb-6 flex gap-2">
        <button onClick={() => window.print()} className="cb-btn-primary px-4 py-2 text-sm">In / Lưu PDF</button>
        <button onClick={() => window.close()} className="cb-btn-ghost px-4 py-2 text-sm">Đóng</button>
      </div>
      <div className="border-b-2 border-ink pb-4">
        <div className="text-xl font-bold">{hotel?.name ?? "Khách sạn"}</div>
        <div className="mt-1 text-muted">{hotel?.address}</div>
        <div className="text-muted">{[hotel?.phone, hotel?.email].filter(Boolean).join(" · ")}</div>
      </div>
      <div className="mt-4 flex items-start justify-between">
        <div>
          <div className="text-2xl font-bold">FOLIO</div>
          <div className="mt-1 text-muted">Phạm vi in: {scopeLabel} · {filterLabel}</div><div className="mt-1 text-muted">Đơn {resId} · Nguồn: {bookingSourceLabel(res.channel_code ?? "", null, res.channex_booking_id)} · {res.payment_collector === "channel_collect" ? "Kênh thu hộ tiền phòng" : "Khách sạn tự thu"}</div> {/* CASE38FIX-20261215 */}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 rounded-xl border border-line p-4">
        <div><div className="text-xs text-muted">Khách</div><div className="font-semibold">{res.guest_name}</div></div>
        <div><div className="text-xs text-muted">Phòng</div><div className="font-semibold">{rooms.length > 0 ? rooms.join(", ") : "Chưa gán phòng"}</div></div>
        <div><div className="text-xs text-muted">Nhận phòng</div><div>{fmtDate(res.check_in)}</div></div>
        <div><div className="text-xs text-muted">Trả phòng</div><div>{fmtDate(res.check_out)}</div></div>
      </div>
      <table className="mt-4 w-full text-sm">
        <thead><tr className="border-b border-line text-left text-muted"><th className="py-2 pr-2">Ngày</th><th className="py-2 pr-2">Diễn giải</th><th className="py-2 pr-2 text-right">Debit</th><th className="py-2 text-right">Credit</th></tr></thead>
        {printFolios.map((fo) => { // FOLIOFIX4-20261216
          const fNights = roomNights.filter((n) => roomChargeFolioId(folioForTax, n.date, firstFolioId) === fo.id && rowMatches(n.date, `Tiền phòng — đêm ${fmtDate(n.date)}`, "", false, folioForTax.find((x) => x.kind === "room" && x.date === n.date && !x.voided)?.postedAt, "Tiền phòng", true));
          const fItems = items.filter((f) => (f.folio_id ?? firstFolioId) === fo.id && (terminal.isTerminal ? (f.kind !== "room" || !!f.posted_at) : f.kind !== "room") && rowMatches(f.date, f.label, f.note ?? "", !!f.voided, f.posted_at, itemType(f), f.kind === "room"));
          return (
            <tbody key={fo.id}>
              <tr className="bg-[var(--nui-bg)]"><td colSpan={4} className="py-2 pr-2 font-bold">{fo.name} · Còn nợ {fmt(folioBalance(fo.id))}</td></tr>
              {!terminal.isTerminal && fNights.length > 0 && (<tr className="border-b border-line">
                <td className="py-2 pr-2">{fmtDate(fNights[0].date)}</td>
                <td className="py-2 pr-2">Tiền phòng — {fNights.length} đêm</td>
                <td className="py-2 pr-2 text-right">{fmt(fNights.reduce((a, n) => a + (n.price ?? 0), 0))}</td>
                <td className="py-2 text-right"></td>
              </tr>)}
              {arEntries.filter((a) => (a.folio_id ?? firstFolioId) === fo.id && rowMatches(arDate(a), arLabel(a), "", false, a.created_at, "Chuyển phải thu")).map((a) => (
                <tr key={a.id ?? `${fo.id}-${a.amount}`} className="border-b border-line bg-yellow-50">
                  <td className="py-2 pr-2">{fmtDate(arDate(a))}</td>
                  <td className="py-2 pr-2">{arLabel(a)}</td>
                  <td className="py-2 pr-2 text-right"></td>
                  <td className="py-2 text-right">{fmt(Number(a.amount))}</td>
                </tr>
              ))}
              {fItems.map((f) => (
                <tr key={f.id} className={`border-b border-line ${f.voided ? "opacity-50" : ""}`}>
                  <td className="py-2 pr-2">{fmtDate(f.date)}</td>
                  <td className="py-2 pr-2">{f.label}{f.note ? ` — ${f.note}` : ""}{f.voided ? " (Đã huỷ — không tính tổng)" : isPostedRow(f.date, f.posted_at) ? "" : " (Chờ ghi)"}</td>
                  <td className="py-2 pr-2 text-right">{!f.voided && !f.method ? `${fmt(f.kind === "service" || (f.kind === "adjustment" && !isRoomAdjustment({ kind: "adjustment", label: f.label, adjustmentTarget: (f.adjustment_target ?? undefined) as any })) ? f.amount + (f.tax_amount ?? 0) : f.amount)}` : ""}</td>
                  <td className="py-2 text-right">{!f.voided && f.method && f.method !== "direct_bill" ? `${fmt(f.amount)}` : ""}</td>
                </tr>
              ))}
            </tbody>
          );
        })}
      </table>
      <div className="ml-auto mt-4 w-72 space-y-1.5">
        <div className="flex justify-between"><span className="text-muted">Tổng Debit các dòng đang in</span><span className="font-semibold">{fmt(filteredDebit)}</span></div>
        <div className="flex justify-between"><span className="text-muted">Tổng Credit các dòng đang in</span><span className="font-semibold">{fmt(filteredCredit)}</span></div>
        <div className="text-xs font-semibold uppercase tracking-wide text-muted">Tổng kết {scopeLabel}</div>
        {scopeTax.vatInclusive !== 0 && (<div className="flex justify-between"><span className="text-muted">VAT tiền phòng (đã gồm trong giá)</span><span className="font-semibold">{fmt(scopeTax.vatInclusive)}</span></div>)}
        {scopeTax.vatService !== 0 && (<div className="flex justify-between"><span className="text-muted">VAT dịch vụ/điều chỉnh</span><span className="font-semibold">{fmt(scopeTax.vatService)}</span></div>)}
        {scopeRoomExclusive !== 0 && (<div className="flex justify-between"><span className="text-muted">Thuế cộng thêm (tiền phòng)</span><span className="font-semibold">{fmt(scopeRoomExclusive)}</span></div>)}
        <div className="flex justify-between"><span className="text-muted">Tổng tiền (Grand Total)</span><span className="font-semibold">{fmt(scopeTotalDue)}</span></div>
        <div className="flex justify-between"><span className="text-muted">Đã thanh toán</span><span className="font-semibold">{fmt(scopePaid)}</span></div>
        {res.payment_collector === "channel_collect" && (<>
          <div className="flex justify-between"><span className="pl-3 text-muted">Kênh đã trả (tiền phòng)</span><span className="font-semibold">{fmt(scopeChannelPaid)}</span></div>
          <div className="flex justify-between"><span className="pl-3 text-muted">Khách trả tại quầy (phát sinh)</span><span className="font-semibold">{fmt(scopeCounterPaid)}</span></div>
        </>)}
        {scopeRefund > 0 && (<div className="flex justify-between"><span className="text-muted">Đã hoàn (đã trừ trong Đã thanh toán)</span><span className="font-semibold text-danger">{fmt(scopeRefund)}</span></div>)}
        {scopeTransferred > 0 && (<div className="flex justify-between"><span className="text-muted">Đã chuyển sang phải thu</span><span className="font-semibold">{fmt(scopeTransferred)}</span></div>)}
        <div className="flex justify-between border-t border-line pt-1.5"><span className="font-semibold">{res.status === "checked_out" && res.payment_collector === "channel_collect" && scopeBalance > 0 ? "Kênh còn phải trả" : "Còn nợ (Balance Due)"}</span><span className="font-bold">{scopeBalance > 0 ? fmt(scopeBalance) : scopeBalance < 0 ? (payBreakdown.channelExcess > 0 && payBreakdown.counterExcess <= 0 ? `Tiền kênh dư chờ xử lý ${fmt(-scopeBalance)} — không hoàn khách tại quầy` : payBreakdown.channelExcess > 0 ? `Thừa tiền chờ xử lý ${fmt(-scopeBalance)} — tiền kênh không hoàn tại quầy, xem nguồn tiền ở trên` : `Cần hoàn khách ${fmt(-scopeBalance)}`) : "Đã thanh toán đủ"}</span></div>
        <p className="text-xs text-muted">Dòng dịch vụ/điều chỉnh ở bảng trên đã gồm VAT. Tổng kết theo toàn bộ {scopeLabel}; hai dòng tổng Debit/Credit ngay trên chỉ tính các dòng khớp bộ lọc đang in.</p>
      </div>
      <div className="mt-10 grid grid-cols-2 gap-8 text-center text-sm">
        <div><div className="font-semibold">Khách xác nhận</div><div className="mt-1 text-xs text-muted">(Ký, ghi rõ họ tên)</div><div className="mt-16 border-t border-line pt-2">{res.guest_name}</div></div>
        <div><div className="font-semibold">Lễ tân</div><div className="mt-1 text-xs text-muted">(Ký, ghi rõ họ tên)</div><div className="mt-16 border-t border-line pt-2">&nbsp;</div></div>
      </div>
      <p className="mt-8 text-xs text-muted">Folio nội bộ của khách sạn.</p>
    </main>
  );
}
