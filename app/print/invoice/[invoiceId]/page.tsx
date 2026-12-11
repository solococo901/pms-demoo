// FIX33 — trang in hoa don: tong hop VAT theo chua thue + VAT = tong.
// In bang lenh in cua trinh duyet (Ctrl+P / nut In) roi chon "Save as PDF".
"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import type { Invoice, InvoiceSettings } from "@/lib/mock-data";
import { DEFAULT_INVOICE_SETTINGS, mergeInvoiceSettings } from "@/lib/mock-data";

const fmt = (n: number) => new Intl.NumberFormat("vi-VN").format(n);
const fmtDate = (d: string) => {
  const [y, m, dd] = d.split("-");
  return `${dd}/${m}/${y}`;
};
// Ngay dia phuong cua 1 moc thoi gian (created_at luu gio UTC — cat truc
// tiep se lech 1 ngay neu tao sau nua dem gio Viet Nam).
const localDateOf = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

type HotelInfo = { name: string; address: string; phone: string; email: string };
type ResInfo = { guest_name: string; guest_tax_id?: string | null; check_in: string; check_out: string; channel_code?: string | null };

export default function InvoicePrintPage() {
  const params = useParams();
  const invoiceId = String(params.invoiceId ?? "");
  const [inv, setInv] = useState<Invoice | null>(null);
  const [hotel, setHotel] = useState<HotelInfo | null>(null);
  const [res, setRes] = useState<ResInfo | null>(null);
  const [rooms, setRooms] = useState<string[]>([]);
  const [voidedNumber, setVoidedNumber] = useState("");
  const [error, setError] = useState("");
  // FIN3: cai dat hoa don — chua chay SQL / chua co dong thi dung mac dinh.
  const [invSet, setInvSet] = useState<InvoiceSettings>(DEFAULT_INVOICE_SETTINGS);
  const [logoUrl, setLogoUrl] = useState("");
  useEffect(() => {
    if (!invoiceId) return;
    (async () => {
      const { data, error } = await supabase.from("invoices").select("*").eq("id", invoiceId).single();
      if (error || !data) { setError("Không tìm thấy hoá đơn."); return; }
      const row = data;
      const invoice: Invoice = { id: row.id, reservationId: row.reservation_id, number: row.number, kind: row.kind ?? "invoice", status: row.status ?? "open", totalAmount: Number(row.total_amount ?? 0), paidAmount: Number(row.paid_amount ?? 0), lines: (row.lines ?? []) as Invoice["lines"], voidedInvoiceId: row.voided_invoice_id ?? undefined, createdAt: row.created_at ?? "", guestName: row.guest_name ?? undefined, guestTaxId: row.guest_tax_id ?? undefined };
      setInv(invoice);
      const [h, r, rr, f] = await Promise.all([
        supabase.from("hotels").select("name, address, profile").eq("id", row.hotel_id).single(),
        supabase.from("reservations").select("guest_name, guest_tax_id, check_in, check_out, channel_code").eq("id", row.reservation_id).single(),
        supabase.from("reservation_rooms").select("room_number").eq("reservation_id", row.reservation_id),
        // FIN3: cai dat hoa don.
        supabase.from("finance_settings").select("invoice_settings").eq("hotel_id", row.hotel_id).maybeSingle(),
      ]);
      if (h.data) {
        // SDT/email nam trong profile (khong phai cot cua bang hotels) — doc tu profile.
        const p = (h.data.profile ?? {}) as Record<string, any>;
        setHotel({ name: h.data.name ?? "", address: h.data.address ?? "", phone: p.phone ?? "", email: p.email ?? "" });
        setLogoUrl(typeof p.logoUrl === "string" ? p.logoUrl : "");
      }
      if (!f.error && f.data) setInvSet(mergeInvoiceSettings((f.data as Record<string, unknown>).invoice_settings));
      if (r.data) setRes(r.data as ResInfo);
      setRooms((rr.data ?? []).map((x) => x.room_number));
      if (invoice.voidedInvoiceId) {
        const v = await supabase.from("invoices").select("number").eq("id", invoice.voidedInvoiceId).single();
        if (v.data) setVoidedNumber(v.data.number);
      }
    })();
  }, [invoiceId]);
  if (error) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-danger">{error}</main>;
  if (!inv) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-muted">Đang tải hoá đơn…</main>;
  const balance = inv.totalAmount - inv.paidAmount;
  // FIN2 — tong hop VAT tu cac dong VAT da chup luc tao hoa don.
  // VAT8 chi tach dong (debit = credit) nen lay max; VAT10 cong them nen
  // lay debit - credit (phieu dieu chinh dao dau thi ra so am, dung).
  const vat8Total = inv.lines.filter((l) => l.type === "VAT 8%").reduce((a, l) => a + Math.max(l.debit, l.credit), 0);
  const vat10Total = inv.lines.filter((l) => l.type === "VAT 10%").reduce((a, l) => a + (l.debit - l.credit), 0);
  // FIN3: tat "Show tax/fee specifics" thi an dong VAT trong bang ke —
  // bang "Tong hop VAT" phia duoi van giu (so lieu day du, tong tien khong doi).
  const lines = invSet.showTaxSpecifics ? inv.lines : inv.lines.filter((l) => l.type !== "VAT 8%" && l.type !== "VAT 10%");
  // GUEST2 — ten + ma so thue lay tu anh chup luc tao hoa don; hoa don cu
  // (chua co anh chup) thi ve ten/mst hien tai cua don.
  const displayGuestName = inv.guestName ?? res?.guest_name ?? "—";
  const displayGuestTaxId = inv.guestTaxId ?? res?.guest_tax_id ?? "";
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
          <div className="mt-1 text-muted">Số {inv.number} · Ngày {inv.createdAt ? fmtDate(localDateOf(inv.createdAt)) : ""}</div>
          {inv.kind === "credit_note" && voidedNumber && (<div className="mt-1 text-muted">Điều chỉnh cho hoá đơn {voidedNumber}</div>)}
        </div>
        <span className="rounded-full bg-[var(--nui-bg)] px-3 py-1 text-xs font-semibold">{inv.status === "paid" ? "Đã thanh toán" : inv.status === "voided" ? "Đã huỷ" : "Chưa thanh toán"}</span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 rounded-xl border border-line p-4">
        <div><div className="text-xs text-muted">Khách</div><div className="font-semibold">{displayGuestName}</div>{displayGuestTaxId !== "" && <div className="mt-0.5 text-xs text-muted">MST: {displayGuestTaxId}</div>}</div>
        <div><div className="text-xs text-muted">Đơn</div><div className="font-semibold">{inv.reservationId}{rooms.length > 0 ? ` · Phòng ${rooms.join(", ")}` : ""}</div></div>
        <div><div className="text-xs text-muted">Nhận phòng</div><div>{res?.check_in ? fmtDate(res.check_in) : "—"}</div></div>
        <div><div className="text-xs text-muted">Trả phòng</div><div>{res?.check_out ? fmtDate(res.check_out) : "—"}</div></div>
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
              <td className="py-2 text-right">{l.type === "VAT 8%" ? `${fmt(Math.max(l.debit, l.credit))}₫ (đã gồm)` : `${fmt(l.debit - l.credit)}₫`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ml-auto mt-4 w-72 space-y-1.5">
        <div className="flex justify-between"><span className="text-muted">Tổng tiền</span><span className="font-semibold">{fmt(inv.totalAmount)}₫</span></div>
        <div className="flex justify-between"><span className="text-muted">Đã thanh toán</span><span className="font-semibold">{fmt(inv.paidAmount)}₫</span></div>
        <div className="flex justify-between border-t border-line pt-1.5"><span className="font-semibold">Còn nợ</span><span className="font-bold">{balance > 0 ? `${fmt(balance)}₫` : "Đã thanh toán đủ"}</span></div>
      </div>
      {(vat8Total > 0 || vat10Total !== 0) && (
        <div className="ml-auto mt-4 w-72 space-y-1.5 rounded-xl border border-line p-3">
          <div className="font-semibold">Tổng hợp VAT</div>
          <div className="flex justify-between"><span className="text-muted">Tiền chưa thuế</span><span className="font-semibold">{fmt(inv.totalAmount - vat8Total - vat10Total)}₫</span></div>
          {vat8Total > 0 && (<div className="flex justify-between"><span className="text-muted">VAT 8% (tiền phòng)</span><span className="font-semibold">{fmt(vat8Total)}₫</span></div>)}
          {vat10Total !== 0 && (<div className="flex justify-between"><span className="text-muted">VAT 10% (dịch vụ)</span><span className="font-semibold">{fmt(vat10Total)}₫</span></div>)}
          <div className="flex justify-between border-t border-line pt-1.5"><span className="font-semibold">Tổng tiền</span><span className="font-bold">{fmt(inv.totalAmount)}₫</span></div>
        </div>
      )}
      {/* FIN3: footer hoa don (admin soan o tab Invoices and documents). */}
      {invSet.footerVi !== "" && (
        <div className="mt-8 border-t border-line pt-4 text-sm text-muted" dangerouslySetInnerHTML={{ __html: invSet.footerVi }} />
      )}
      <p className="mt-8 text-xs text-muted">Hoá đơn nội bộ của khách sạn — không phải hoá đơn điện tử GTGT.</p>
    </main>
  );
}
