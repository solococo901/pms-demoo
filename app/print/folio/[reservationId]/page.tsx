// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// CASE38FIX-20261215 — in nguon/thu tien + tach tien kenh/quay.
// CASE37FIX-20261215 — in theo tung folio, tien phong dem nam dung folio.
// CASE33FIX-20261215 — lam tron tien dung chung lib/money nhu chi tiet/danh sach + khu vuc ky.
// FIX33 — tong ket: gia chua thue + VAT = tong. Nen SPLITFIX1.
// ACTIONS1 — trang in folio (mo tu menu ACTIONS, khong khung app).
// Tien phong hien 1 dong tong (N dem) — chi tiet tung dem xem o tab Folio.
"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { formatMoney } from "@/lib/money";
import { allocateRoomCharges, roomChargeFolioId, roomChargeTotalForFolio } from "@/lib/room-charge-folio"; // CASE37FIX-20261215
import {
  applyNightlyRates,
  computeTaxLines,
  priceBreakdown,
  terminalChargeItems,
  paymentBreakdown,
  terminalFolioTotals,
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
type ItemRow = { id: string; date: string; label: string; amount: number; method?: string | null; voided?: boolean; kind?: string | null; note?: string | null; quantity?: number | null; tax_amount?: number | null; tax_code?: string | null; posted_at?: string | null; folio_id?: string | null }; // CASE37FIX-20261215
const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};
// Chia deu tong don cho cac dem, phan le don vao dem cuoi (giong trang chi tiet khi khong co goi gia).
const splitNights = (total: number, n: number, checkIn: string): { date: string; price: number | null }[] => {
  const base = Math.floor(total / Math.max(1, n));
  return Array.from({ length: n }, (_, i) => ({ date: addDays(checkIn, i), price: i === n - 1 ? total - base * (n - 1) : base }));
};

export default function FolioPrintPage() {
  const params = useParams();
  const resId = String(params.reservationId ?? "");
  const [hotel, setHotel] = useState<HotelInfo | null>(null);
  const [res, setRes] = useState<ResInfo | null>(null);
  const [rooms, setRooms] = useState<string[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [folios, setFolios] = useState<{ id: string; name: string }[]>([]); // CASE37FIX-20261215
  const [transferred, setTransferred] = useState(0);
  const [transferredChannel, setTransferredChannel] = useState(0);
  const [nights, setNights] = useState(0);
  // FIN2 — snapshot thue cua don + gia tung dem (de tinh VAT8).
  const [snap, setSnap] = useState<TaxSnapshot | null>(null);
  const [roomNights, setRoomNights] = useState<{ date: string; price: number | null }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!resId) return;
    (async () => {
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
      const planId = data.rate_plan_id as string | null;
      if (planId) {
        const [plansRes, baseRes] = await Promise.all([
          supabase.from("rate_plans").select("*").eq("hotel_id", data.hotel_id),
          supabase.from("base_rate_periods").select("*").eq("hotel_id", data.hotel_id),
        ]);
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
              else if (resolvePlanPrice(plan, row.date, dbPlans, {}, basePeriods) !== Number(row.price)) overrides[`${row.rate_plan_id}|${row.date}`] = Number(row.price);
            }
            if (!page || page.length < 1000) break;
          }
        }
        const plan = dbPlans.find((p) => p.id === planId);
        if (plan) {
          const bd = applyNightlyRates(
            priceBreakdown(plan, dbPlans, data.check_in, data.check_out, (data.adults as number | null) ?? 2, (data.children as number | null) ?? 0, overrides, basePeriods),
            (data.nightly_rates as Record<string, number> | null) ?? undefined,
          );
          if (bd.unpriced.length === 0) nights2 = bd.perNight.map((n) => ({ date: n.date, price: n.price }));
        }
      }
      if (nights2.length === 0) nights2 = splitNights(Number(data.total_amount), nightsCount, data.check_in);
      setRoomNights(allocateRoomCharges(Number(data.total_amount), nights2)); // CASE37FIX-20261215
      const [h, rr, fi, ar, fo] = await Promise.all([ // CASE37FIX-20261215
        supabase.from("hotels").select("name, address, profile, currency").eq("id", data.hotel_id).single(),
        supabase.from("reservation_rooms").select("room_number").eq("reservation_id", resId),
        supabase.from("folio_items").select("id, date, label, amount, method, voided, kind, note, quantity, tax_amount, tax_code, posted_at, folio_id").eq("reservation_id", resId).order("date", { ascending: true }),
        supabase.from("ar_entries").select("amount, status, debtor_type").eq("reservation_id", resId),
        supabase.from("folios").select("id, name, created_at").eq("reservation_id", resId).order("created_at", { ascending: true }).order("id", { ascending: true }),
      ]);
      if (h.data) {
        // SDT/email nam trong profile (khong phai cot cua bang hotels) — doc tu profile.
        const p = (h.data.profile ?? {}) as Record<string, any>;
        setHotel({ name: h.data.name ?? "", address: h.data.address ?? "", phone: p.phone ?? "", email: p.email ?? "", currency: h.data.currency ?? "VND" });
      }
      setRooms((rr.data ?? []).map((x) => x.room_number));
      setItems((fi.data ?? []) as ItemRow[]);
      setFolios((fo.data ?? []) as { id: string; name: string }[]); // CASE37FIX-20261215
      setTransferred((ar.data ?? []).reduce((a, x) => a + Number(x.amount), 0)); setTransferredChannel((ar.data ?? []).filter((a) => a.debtor_type === "channel").reduce((a, x) => a + Number(x.amount), 0));
    })();
  }, [resId]);
  if (error) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-danger">{error}</main>;
  if (!res) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-muted">Đang tải folio…</main>;
  const fmt = (n: number) => formatMoney(n, hotel?.currency ?? "VND").replace(/₫$/, ""); // CASE33FIX-20261215
  const live = items.filter((f) => !f.voided);
  // FIN2 — sua loi dem 2 lan tien phong: dong kind room (Kiem dem da ghi)
  // khong cong vao extras (tien phong da nam trong total_amount roi) —
  // truoc day in folio sau Kiem dem bi doi tong tien phong.
  const extras = live.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
  const roomRev = live.filter((f) => !f.method && f.kind === "room_revenue").reduce((a, f) => a + f.amount, 0);
  const roomAdjust = live.filter((f) => f.kind === "adjustment" && f.label.startsWith("Điều chỉnh giảm — Tiền phòng")).reduce((a, f) => a + f.amount, 0);
  const refundIssued = -live.filter((f) => f.kind === "refund").reduce((a, f) => a + f.amount, 0);
  // FIN2 — VAT dung ham chung (VAT8 chi tach dong, VAT10 cong vao tong).
  const folioForTax: FolioItem[] = live.map((f) => ({
    id: f.id, reservationId: resId, date: f.date, label: f.label, amount: f.amount,
    method: f.method ?? undefined, voided: f.voided ?? undefined,
    kind: (f.kind ?? undefined) as FolioItem["kind"],
    taxAmount: f.tax_amount ?? undefined, taxCode: f.tax_code ?? undefined, postedAt: f.posted_at ?? undefined, folioId: f.folio_id ?? undefined, // CASE37FIX-20261215
  }));
  const terminal = terminalFolioTotals /* CASE6FIX-20261213 */({ id: resId, status: res.status, channelCode: res.channel_code ?? "", checkIn: res.check_in, checkOut: res.check_out, totalAmount: res.total_amount, paidAmount: res.paid_amount, transferredAmount: transferred, channexBookingId: res.channex_booking_id ?? undefined, paymentCollector: (res.payment_collector ?? "hotel_collect") as Reservation["paymentCollector"], groupId: res.group_id ?? undefined } as Reservation, folioForTax);
  const tax = computeTaxLines({ booking: { taxSnapshot: snap, totalAmount: res.total_amount } as Reservation, items: terminal.isTerminal ? terminalChargeItems(folioForTax) : folioForTax, nightlyPrices: terminal.isTerminal ? roomNights.filter((n) => folioForTax.some((f) => f.kind === "room" && f.postedAt && f.date === n.date)) : roomNights });
  const totalDue = terminal.isTerminal ? terminal.totalDue : res.total_amount + extras + tax.vatService + tax.roomExclusive;
  const balance = terminal.isTerminal ? terminal.balance : totalDue - res.paid_amount - transferred;
  const payBreakdown = paymentBreakdown({ id: resId, status: res.status, channelCode: res.channel_code ?? "", checkIn: res.check_in, checkOut: res.check_out, totalAmount: res.total_amount, paidAmount: res.paid_amount, paymentCollector: (res.payment_collector ?? "hotel_collect") as Reservation["paymentCollector"] } as Reservation, totalDue, folioForTax, transferred, transferredChannel); // CASE38FIX-20261215
  // CASE37FIX-20261215: so du tung folio (tong cac folio = tong don).
  const folioList = folios.length > 0 ? folios : [{ id: "default", name: "Folio 1" }];
  const firstFolioId = folioList[0].id;
  const folioBalance = (fid: string) => {
    const fItems = live.filter((f) => (f.folio_id ?? firstFolioId) === fid);
    const paid = fItems.filter((f) => f.method).reduce((a, f) => a + f.amount, 0);
    if (terminal.isTerminal) {
      if (terminal.isChannel) return 0;
      const charges = fItems.filter((f) => !f.method && (f.kind !== "room" || !!f.posted_at));
      const vat = charges.filter((f) => f.kind !== "room" && f.kind !== "room_revenue").reduce((a, f) => a + (f.tax_amount ?? 0), 0);
      return charges.reduce((a, f) => a + f.amount, 0) + vat - paid - (fid === firstFolioId ? transferred : 0);
    }
    const room = roomChargeTotalForFolio(roomNights, folioForTax, fid, firstFolioId);
    const charges = fItems.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
    const vat = fItems.filter((f) => !f.method && f.kind !== "room" && f.kind !== "room_revenue").reduce((a, f) => a + (f.tax_amount ?? 0), 0);
    const roomExc = fid === firstFolioId
      ? tax.roomExclusive - folioList.filter((f) => f.id !== firstFolioId).reduce((a, f) => a + (res.total_amount > 0 ? Math.round((tax.roomExclusive * roomChargeTotalForFolio(roomNights, folioForTax, f.id, firstFolioId)) / res.total_amount) : 0), 0)
      : res.total_amount > 0 ? Math.round((tax.roomExclusive * room) / res.total_amount) : 0;
    return room + charges + vat + roomExc - paid - (fid === firstFolioId ? transferred : 0);
  };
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
          <div className="mt-1 text-muted">Đơn {resId} · Nguồn: {bookingSourceLabel(res.channel_code ?? "", null, res.channex_booking_id)} · {res.payment_collector === "channel_collect" ? "Kênh thu hộ tiền phòng" : "Khách sạn tự thu"}</div> {/* CASE38FIX-20261215 */}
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
        {folioList.map((fo) => { // CASE37FIX-20261215
          const fNights = roomNights.filter((n) => roomChargeFolioId(folioForTax, n.date, firstFolioId) === fo.id);
          const fItems = items.filter((f) => (f.folio_id ?? firstFolioId) === fo.id && (terminal.isTerminal ? (f.kind !== "room" || !!f.posted_at) : f.kind !== "room"));
          return (
            <tbody key={fo.id}>
              <tr className="bg-[var(--nui-bg)]"><td colSpan={4} className="py-2 pr-2 font-bold">{fo.name} · Còn nợ {fmt(folioBalance(fo.id))}₫</td></tr>
              {!terminal.isTerminal && fNights.length > 0 && (<tr className="border-b border-line">
                <td className="py-2 pr-2">{fmtDate(fNights[0].date)}</td>
                <td className="py-2 pr-2">Tiền phòng — {fNights.length} đêm</td>
                <td className="py-2 pr-2 text-right">{fmt(roomChargeTotalForFolio(roomNights, folioForTax, fo.id, firstFolioId))}₫</td>
                <td className="py-2 text-right"></td>
              </tr>)}
              {fItems.map((f) => (
                <tr key={f.id} className={`border-b border-line ${f.voided ? "opacity-50" : ""}`}>
                  <td className="py-2 pr-2">{fmtDate(f.date)}</td>
                  <td className="py-2 pr-2">{f.label}{f.note ? ` — ${f.note}` : ""}{f.voided ? " (Đã huỷ)" : ""}</td>
                  <td className="py-2 pr-2 text-right">{!f.method ? `${fmt(f.amount)}₫` : ""}</td>
                  <td className="py-2 text-right">{f.method ? `${fmt(f.amount)}₫` : ""}</td>
                </tr>
              ))}
            </tbody>
          );
        })}
      </table>
      <div className="ml-auto mt-4 w-72 space-y-1.5">
        <div className="flex justify-between"><span className="text-muted">Tiền phòng (chưa thuế)</span><span className="font-semibold">{fmt((terminal.isTerminal ? terminal.postedRoomTotal : res.total_amount) + roomAdjust + roomRev - tax.vatInclusive)}₫</span></div>
        {roomAdjust !== 0 && (<div className="flex justify-between"><span className="pl-3 text-muted">Trong đó điều chỉnh giảm tiền phòng</span><span className="font-semibold text-danger">{fmt(roomAdjust)}₫</span></div>)}
        {roomRev > 0 && (<div className="flex justify-between"><span className="pl-3 text-muted">Trong đó doanh thu phòng thêm (đã gồm VAT)</span><span className="font-semibold">{fmt(roomRev)}₫</span></div>)}
        {tax.vatInclusive > 0 && (<div className="flex justify-between"><span className="text-muted">VAT 8% (tiền phòng)</span><span className="font-semibold">{fmt(tax.vatInclusive)}₫</span></div>)}
        {extras - roomRev - roomAdjust !== 0 && (<div className="flex justify-between"><span className="text-muted">Dịch vụ & điều chỉnh (chưa thuế)</span><span className="font-semibold">{fmt(extras - roomRev - roomAdjust)}₫</span></div>)}
        {tax.vatService > 0 && (<div className="flex justify-between"><span className="text-muted">VAT 10% (dịch vụ)</span><span className="font-semibold">{fmt(tax.vatService)}₫</span></div>)}
        {tax.roomExclusive > 0 && (<div className="flex justify-between"><span className="text-muted">Thuế cộng thêm (tiền phòng)</span><span className="font-semibold">{fmt(tax.roomExclusive)}₫</span></div>)}
        <div className="flex justify-between"><span className="text-muted">Tổng tiền (Grand Total)</span><span className="font-semibold">{fmt(totalDue)}₫</span></div>
        <div className="flex justify-between"><span className="text-muted">Đã thanh toán</span><span className="font-semibold">{fmt(res.paid_amount)}₫</span></div>
        {res.payment_collector === "channel_collect" && (<>
          <div className="flex justify-between"><span className="pl-3 text-muted">Kênh đã trả (tiền phòng)</span><span className="font-semibold">{fmt(payBreakdown.channelPaid)}₫</span></div>
          <div className="flex justify-between"><span className="pl-3 text-muted">Khách trả tại quầy (phát sinh)</span><span className="font-semibold">{fmt(payBreakdown.counterPaid)}₫</span></div>
          <div className="flex justify-between"><span className="pl-3 text-muted">Tiền phòng kênh còn thiếu</span><span className="font-semibold">{fmt(payBreakdown.channelRoomDue)}₫</span></div>
          <div className="flex justify-between"><span className="pl-3 text-muted">Phát sinh còn thu tại quầy</span><span className="font-semibold">{fmt(payBreakdown.deskDue)}₫</span></div>
        </>)} {/* CASE38FIX-20261215 */}
        {refundIssued > 0 && (<div className="flex justify-between"><span className="text-muted">Đã hoàn</span><span className="font-semibold text-danger">{fmt(refundIssued)}₫</span></div>)}
        {transferred > 0 && (<div className="flex justify-between"><span className="text-muted">Đã chuyển sang phải thu</span><span className="font-semibold">{fmt(transferred)}₫</span></div>)}
        <div className="flex justify-between border-t border-line pt-1.5"><span className="font-semibold">Còn nợ (Balance Due)</span><span className="font-bold">{balance > 0 ? `${fmt(balance)}₫` : balance < 0 ? `Cần hoàn khách ${fmt(-balance)}₫` : "Đã thanh toán đủ"}</span></div>
      </div>
      <div className="mt-10 grid grid-cols-2 gap-8 text-center text-sm">
        <div><div className="font-semibold">Khách xác nhận</div><div className="mt-1 text-xs text-muted">(Ký, ghi rõ họ tên)</div><div className="mt-16 border-t border-line pt-2">{res.guest_name}</div></div>
        <div><div className="font-semibold">Lễ tân</div><div className="mt-1 text-xs text-muted">(Ký, ghi rõ họ tên)</div><div className="mt-16 border-t border-line pt-2">&nbsp;</div></div>
      </div>
      <p className="mt-8 text-xs text-muted">Folio nội bộ của khách sạn.</p>
    </main>
  );
}
