// AUDIT1256-20261223 — in hoa don can folio.invoice o dung toa.
// AUDIT1222-20261221 — chua dang nhap thi ve /login?next=<trang in nay>, dang nhap xong quay lai dung hoa don (dong bo trang in folio).
// FREEZE1-20261217 — code freeze fixes (see delivery notes).
// FOLIOFIX4-20261216 — tien chinh xac theo tien te, thue cong them/ VAT am, footer da loc HTML.
// CASE38FIX4-20261215 — con thieu hoa don tach kenh/quay unpaid/partial/paid.
// CASE38FIX3-20261215 — helper theo han muc ben tra; sentinel chi trong comment.
// CASE38FIX2-20261215 — in nguon/ben thu + tach tien kenh/quay.
// FIX33 — trang in hoa don: tong hop VAT theo chua thue + VAT = tong.
// In bang lenh in cua trinh duyet (Ctrl+P / nut In) roi chon "Save as PDF".
"use client";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { fetchHotelPermissions } from "@/lib/current-role";
import type { FolioItem, Invoice, InvoiceSettings, Reservation } from "@/lib/mock-data";
import { bookingSourceLabel, DEFAULT_INVOICE_SETTINGS, getChannelName, mergeInvoiceSettings } from "@/lib/mock-data"; // CASE38FIX2-20261215

import { INVOICE_PAYMENT_SYNC_MARKER, invoiceChannelDeskSplit, invoicePaymentLabel } from "@/lib/invoice-payment-sync"; // CASE38FIX4-20261215
import { formatMoneyExact } from "@/lib/money"; // FOLIOFIX4-20261216
import { fetchAllPages } from "@/lib/paged-query"; // FOLIOFIX4-20261216
import { firstFolioOf } from "@/lib/room-charge-folio"; // FREEZE1-20261217
import { sanitizeEmailHtml } from "@/lib/email-layout"; // FOLIOFIX4-20261216


const fmtDate = (d: string) => {
  const [y, m, dd] = d.split("-");
  return `${dd}/${m}/${y}`;
};
// Ngay dia phuong cua 1 moc thoi gian (created_at luu gio UTC — cat truc
// tiep se lech 1 ngay neu tao sau nua dem gio Viet Nam).
const localDateOf = (iso: string, timeZone = "Asia/Ho_Chi_Minh") => {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch { return iso.slice(0, 10); }
}; // FOLIOFIX4-20261216

type HotelInfo = { name: string; address: string; phone: string; email: string; currency?: string; timezone?: string };
type ResInfo = { guest_name: string; guest_tax_id?: string | null; check_in: string; check_out: string; channel_code?: string | null; source_id?: string | null; channex_booking_id?: string | null; payment_collector?: string | null; status?: string | null; total_amount?: number | null; paid_amount?: number | null }; // CASE38FIX2-20261215

export default function InvoicePrintPage() {
  const router = useRouter(); // AUDIT1222-20261221
  const params = useParams();
  const invoiceId = String(params.invoiceId ?? "");
  const [inv, setInv] = useState<Invoice | null>(null);
  const [hotel, setHotel] = useState<HotelInfo | null>(null);
  const [res, setRes] = useState<ResInfo | null>(null);
  const [rooms, setRooms] = useState<string[]>([]);
  const [voidedNumber, setVoidedNumber] = useState("");
  const [sourceName, setSourceName] = useState<string | null>(null); // CASE38FIX2-20261215
  const [folioItems, setFolioItems] = useState<FolioItem[]>([]); // CASE38FIX2-20261215
  const [siblingInvoices, setSiblingInvoices] = useState<Invoice[]>([]); // CASE38FIX4-20261215
  const [firstFolioId, setFirstFolioId] = useState("default"); // CASE38FIX4-20261215
  const [error, setError] = useState("");
  // FIN3: cai dat hoa don — chua chay SQL / chua co dong thi dung mac dinh.
  const [invSet, setInvSet] = useState<InvoiceSettings>(DEFAULT_INVOICE_SETTINGS);
  const [logoUrl, setLogoUrl] = useState("");
  useEffect(() => {
    if (!invoiceId) return;
    (async () => {
      // AUDIT1222-20261221: kiem dang nhap truoc khi tai (nhu in folio).
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session) {
        const next = window.location.pathname + window.location.search;
        router.replace(`/login?next=${encodeURIComponent(next)}`);
        return;
      }
      const { data: hotelRow } = await supabase.from("invoices").select("hotel_id").eq("id", invoiceId).maybeSingle();
      if (!hotelRow?.hotel_id) { setError("Không tìm thấy hoá đơn."); return; }
      const permissions = await fetchHotelPermissions(String(hotelRow.hotel_id));
      if (!permissions.has("folio.invoice") && !permissions.has("folio.view")) {
        setError("Vai trò của bạn ở khách sạn này không có quyền xem/in hóa đơn."); return;
      }
      const { data, error } = await supabase.from("invoices").select("*").eq("id", invoiceId).single();
      if (error || !data) { setError("Không tìm thấy hoá đơn."); return; }
      const row = data;
      const invoice: Invoice = { id: row.id, reservationId: row.reservation_id, number: row.number, kind: row.kind ?? "invoice", status: row.status ?? "open", totalAmount: Number(row.total_amount ?? 0), paidAmount: Number(row.paid_amount ?? 0), lines: (row.lines ?? []) as Invoice["lines"], voidedInvoiceId: row.voided_invoice_id ?? undefined, createdAt: row.created_at ?? "", guestName: row.guest_name ?? undefined, guestTaxId: row.guest_tax_id ?? undefined };
      setInv(invoice);
      const [h, r, rr, f] = await Promise.all([
        supabase.from("hotels").select("name, address, profile, currency, timezone").eq("id", row.hotel_id).single(),
        supabase.from("reservations").select("guest_name, guest_tax_id, check_in, check_out, channel_code, source_id, channex_booking_id, payment_collector, status, total_amount, paid_amount").eq("id", row.reservation_id).single(),
        supabase.from("reservation_rooms").select("room_number").eq("reservation_id", row.reservation_id),
        // FIN3: cai dat hoa don.
        supabase.from("finance_settings").select("invoice_settings").eq("hotel_id", row.hotel_id).maybeSingle(),
      ]);
      if (h.data) {
        // SDT/email nam trong profile (khong phai cot cua bang hotels) — doc tu profile.
        const p = (h.data.profile ?? {}) as Record<string, any>;
        setHotel({ name: h.data.name ?? "", address: h.data.address ?? "", phone: p.phone ?? "", email: p.email ?? "", currency: (h.data as any).currency ?? "VND", timezone: (h.data as any).timezone ?? "Asia/Ho_Chi_Minh" });
        setLogoUrl(typeof p.logoUrl === "string" ? p.logoUrl : "");
      }
      if (!f.error && f.data) setInvSet(mergeInvoiceSettings((f.data as Record<string, unknown>).invoice_settings));
      if (r.data) {
        setRes(r.data as ResInfo);
        const [src, fi, sib, fol] = await Promise.all([ // CASE38FIX2-20261215
          r.data.source_id ? supabase.from("reservation_sources").select("name").eq("id", r.data.source_id).maybeSingle() : Promise.resolve({ data: null }),
          fetchAllPages((from, to) => supabase.from("folio_items").select("id, date, label, amount, method, voided, kind, note, quantity, tax_amount, tax_code, posted_at, folio_id, payment_source, original_item_id, adjustment_target").eq("reservation_id", row.reservation_id).order("date", { ascending: true }).order("id", { ascending: true }).range(from, to)),
          fetchAllPages((from, to) => supabase.from("invoices").select("*").eq("reservation_id", row.reservation_id).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
          fetchAllPages((from, to) => supabase.from("folios").select("id, name, created_at").eq("reservation_id", row.reservation_id).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)), // FOLIOFIX4-20261216
        ]);
        setSourceName((src.data as { name?: string } | null)?.name ?? null);
        setFolioItems(((fi.data ?? []) as Record<string, unknown>[]).map((f) => ({ id: String(f.id), reservationId: row.reservation_id, date: String(f.date), label: String(f.label), amount: Number(f.amount ?? 0), method: (f.method as string | null) ?? undefined, voided: f.voided === true, kind: (f.kind as FolioItem["kind"]) ?? undefined, note: (f.note as string | null) ?? undefined, quantity: Number(f.quantity ?? 1), taxAmount: f.tax_amount == null ? undefined : Number(f.tax_amount), taxCode: (f.tax_code as string | null) ?? undefined, postedAt: (f.posted_at as string | null) ?? undefined, folioId: (f.folio_id as string | null) ?? undefined, paymentSource: (f.payment_source as FolioItem["paymentSource"]) ?? undefined, originalItemId: (f.original_item_id as string | null) ?? undefined, adjustmentTarget: (f.adjustment_target as FolioItem["adjustmentTarget"]) ?? undefined })));
        setSiblingInvoices(((sib.data ?? []) as Record<string, unknown>[]).map((x) => ({ id: String(x.id), reservationId: String(x.reservation_id), number: String(x.number), kind: (x.kind ?? "invoice") as Invoice["kind"], status: (x.status ?? "open") as Invoice["status"], totalAmount: Number(x.total_amount ?? 0), paidAmount: Number(x.paid_amount ?? 0), lines: (x.lines ?? []) as Invoice["lines"], createdAt: String(x.created_at ?? "") }))); // CASE38FIX4-20261215
        setFirstFolioId(firstFolioOf(((fol.data ?? []) as Record<string, unknown>[]).map((r) => ({ id: String(r.id), name: String(r.name ?? ""), createdAt: r.created_at ? String(r.created_at) : undefined })))?.id ?? "default"); // FREEZE1-20261217
      }
      setRooms((rr.data ?? []).map((x) => x.room_number));
      if (invoice.voidedInvoiceId) {
        const v = await supabase.from("invoices").select("number").eq("id", invoice.voidedInvoiceId).single();
        if (v.data) setVoidedNumber(v.data.number);
      }
    })();
  }, [invoiceId, router]);
  if (error) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-danger">{error}</main>;
  if (!inv) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-muted">Đang tải hoá đơn…</main>;
  const fmt = (n: number) => formatMoneyExact(n, hotel?.currency ?? "VND"); // FOLIOFIX4-20261216
  const balance = inv.totalAmount - inv.paidAmount;
  // FIN2 — tong hop VAT tu cac dong VAT da chup luc tao hoa don.
  // VAT8 chi tach dong (debit = credit) nen lay max; VAT10 cong them nen
  // lay debit - credit (phieu dieu chinh dao dau thi ra so am, dung).
  const vat8Lines = inv.lines.filter((l) => l.type.startsWith("VAT") && l.type !== "VAT 10%");
  const vat8Total = vat8Lines.reduce((a, l) => a + (inv.kind === "credit_note" ? -Math.max(l.debit, l.credit) : Math.max(l.debit, l.credit)), 0);
  const vat8Label = vat8Lines[0]?.type ?? "VAT tiền phòng";
  const vat10Total = inv.lines.filter((l) => l.type === "VAT 10%").reduce((a, l) => a + (l.debit - l.credit), 0);
  const exclusiveTotal = inv.lines.filter((l) => l.type === "Thuế cộng thêm").reduce((a, l) => a + (l.debit - l.credit), 0); // FOLIOFIX4-20261216
  // FIN3: tat "Show tax/fee specifics" thi an dong VAT trong bang ke —
  // bang "Tong hop VAT" phia duoi van giu (so lieu day du, tong tien khong doi).
  const visibleLines = inv.lines.filter((l) => l.type !== INVOICE_PAYMENT_SYNC_MARKER); // CASE37FIX2-20261215
  const lines = invSet.showTaxSpecifics ? visibleLines : visibleLines.filter((l) => !l.type.startsWith("VAT") && l.type !== "Thuế cộng thêm");
  // GUEST2 — ten + ma so thue lay tu anh chup luc tao hoa don; hoa don cu
  // (chua co anh chup) thi ve ten/mst hien tai cua don.
  const displayGuestName = inv.guestName ?? res?.guest_name ?? "—";
  const displayGuestTaxId = inv.guestTaxId ?? res?.guest_tax_id ?? "";
  const sourceLabel = bookingSourceLabel(res?.channel_code ?? "", sourceName, res?.channex_booking_id); // CASE38FIX2-20261215
  const collectorLabel = res?.payment_collector === "channel_collect" ? `${getChannelName(res?.channel_code ?? "")} thu hộ tiền phòng` : "Khách sạn tự thu"; // CASE38FIX2-20261215
  const invSplit = invoiceChannelDeskSplit({ invoice: inv, invoices: siblingInvoices.length ? siblingInvoices : [inv], items: folioItems, firstFolioId }); // CASE38FIX4-20261215
  return (
    <main className="mx-auto max-w-3xl px-6 py-8 text-sm text-ink">
      <style>{`@media print { .no-print { display: none !important; } body { background: #fff; } }`}</style>
      <div className="no-print mb-6 flex gap-2">
        <button onClick={() => window.print()} className="cb-btn-primary px-4 py-2 text-sm">In / Lưu PDF</button>
        <button onClick={() => window.close()} className="cb-btn-ghost px-4 py-2 text-sm">Đóng</button>
      </div>
      {invSet.showPropertyDetails && (
        <div className="border-b-2 border-ink pb-4">
          {logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="Logo khách sạn" className="mb-2 h-16 w-auto object-contain" />
          )}
          <div className="text-xl font-bold">{hotel?.name ?? "Khách sạn"}</div>
          <div className="mt-1 text-muted">{hotel?.address}</div>
          <div className="text-muted">{[hotel?.phone, hotel?.email].filter(Boolean).join(" · ")}</div>
        </div>
      )}
      <div className="mt-4 flex items-start justify-between">
        <div>
          <div className="text-2xl font-bold">{inv.kind === "credit_note" ? "PHIẾU ĐIỀU CHỈNH" : (invSet.titleVi || "HOÁ ĐƠN")}</div>
          <div className="mt-1 text-muted">Số {inv.number} · Ngày {inv.createdAt ? fmtDate(localDateOf(inv.createdAt, hotel?.timezone)) : ""}</div>
          {inv.kind === "credit_note" && voidedNumber && (<div className="mt-1 text-muted">Điều chỉnh cho hoá đơn {voidedNumber}</div>)}
        </div>
        <span className="rounded-full bg-[var(--nui-bg)] px-3 py-1 text-xs font-semibold">{invoicePaymentLabel(inv)}</span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 rounded-xl border border-line p-4">
        <div><div className="text-xs text-muted">Khách</div><div className="font-semibold">{displayGuestName}</div>{displayGuestTaxId !== "" && <div className="mt-0.5 text-xs text-muted">MST: {displayGuestTaxId}</div>}</div>
        <div><div className="text-xs text-muted">Đơn</div><div className="font-semibold">{inv.reservationId}{rooms.length > 0 ? ` · Phòng ${rooms.join(", ")}` : ""}</div></div>
        <div><div className="text-xs text-muted">Nhận phòng</div><div>{res?.check_in ? fmtDate(res.check_in) : "—"}</div></div>
        <div><div className="text-xs text-muted">Trả phòng</div><div>{res?.check_out ? fmtDate(res.check_out) : "—"}</div></div>
        <div><div className="text-xs text-muted">Nguồn đặt phòng</div><div>{sourceLabel}</div></div>
        <div><div className="text-xs text-muted">Bên thu tiền</div><div>{collectorLabel}</div></div>
      </div>
      <table className="mt-4 w-full text-sm">
        <thead><tr className="border-b border-line text-left text-muted"><th className="py-2 pr-2">Ngày</th><th className="py-2 pr-2">Diễn giải</th>{invSet.showRoomColumn && <th className="py-2 pr-2">Phòng</th>}<th className="py-2 pr-2 text-right">SL</th><th className="py-2 text-right">Thành tiền</th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-b border-line">
              <td className="py-2 pr-2">{fmtDate(l.serviceDate)}</td>
              <td className="py-2 pr-2">{l.name}{l.notes ? ` — ${l.notes}` : ""}</td>
              {invSet.showRoomColumn && <td className="py-2 pr-2">{l.room || "—"}</td>}
              <td className="py-2 pr-2 text-right">{l.quantity}</td>
              <td className="py-2 text-right">{l.type.startsWith("VAT") && l.type !== "VAT 10%" ? `${fmt(inv.kind === "credit_note" ? -Math.max(l.debit, l.credit) : Math.max(l.debit, l.credit))} (đã gồm)` : `${fmt(l.debit - l.credit)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ml-auto mt-4 w-72 space-y-1.5">
        <div className="flex justify-between"><span className="text-muted">Tổng tiền</span><span className="font-semibold">{fmt(inv.totalAmount)}</span></div>
        <div className="flex justify-between"><span className="text-muted">Đã thanh toán</span><span className="font-semibold">{fmt(inv.paidAmount)}</span></div>
        <div className="flex justify-between border-t border-line pt-1.5"><span className="font-semibold">Còn nợ</span><span className="font-bold">{balance > 0 ? `${fmt(balance)}` : "Đã thanh toán đủ"}</span></div>
        {res?.payment_collector === "channel_collect" && inv.kind === "invoice" && inv.status !== "voided" && (<>
          <div className="flex justify-between"><span className="text-muted">Kênh đã trả cho hoá đơn này</span><span className="font-semibold">{fmt(invSplit.channelPaid)}</span></div>
          <div className="flex justify-between"><span className="text-muted">Khách trả tại quầy cho hoá đơn này</span><span className="font-semibold">{fmt(invSplit.deskPaid)}</span></div>
          <div className="flex justify-between"><span className="text-muted">Tiền phòng kênh còn thiếu (hoá đơn này)</span><span className="font-semibold">{fmt(invSplit.channelDue)}</span></div>
          <div className="flex justify-between"><span className="text-muted">Phát sinh còn thu tại quầy (hoá đơn này)</span><span className="font-semibold">{fmt(invSplit.deskDue)}</span></div>
        </>)}
      </div>
      {(vat8Total !== 0 || vat10Total !== 0 || exclusiveTotal !== 0) && (
        <div className="ml-auto mt-4 w-72 space-y-1.5 rounded-xl border border-line p-3">
          <div className="font-semibold">Tổng hợp VAT</div>
          <div className="flex justify-between"><span className="text-muted">Tiền chưa thuế</span><span className="font-semibold">{fmt(inv.totalAmount - vat8Total - vat10Total - exclusiveTotal)}</span></div>
          {vat8Total !== 0 && (<div className="flex justify-between"><span className="text-muted">{vat8Label} (tiền phòng)</span><span className="font-semibold">{fmt(vat8Total)}</span></div>)}
          {vat10Total !== 0 && (<div className="flex justify-between"><span className="text-muted">VAT 10% (dịch vụ)</span><span className="font-semibold">{fmt(vat10Total)}</span></div>)}
          {exclusiveTotal !== 0 && (<div className="flex justify-between"><span className="text-muted">Thuế cộng thêm (tiền phòng)</span><span className="font-semibold">{fmt(exclusiveTotal)}</span></div>)}
          <div className="flex justify-between border-t border-line pt-1.5"><span className="font-semibold">Tổng tiền</span><span className="font-bold">{fmt(inv.totalAmount)}</span></div>
        </div>
      )}
      {/* FIN3: footer hoa don (admin soan o tab Invoices and documents). */}
      {invSet.footerVi !== "" && (
        <div className="mt-8 border-t border-line pt-4 text-sm text-muted" dangerouslySetInnerHTML={{ __html: sanitizeEmailHtml(invSet.footerVi) }} />
      )}
      <p className="mt-8 text-xs text-muted">Hoá đơn nội bộ của khách sạn — không phải hoá đơn điện tử GTGT.</p>
    </main>
  );
}
