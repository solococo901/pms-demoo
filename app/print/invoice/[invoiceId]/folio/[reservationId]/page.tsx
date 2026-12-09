// ACTIONS1 — trang in folio (mo tu menu ACTIONS, khong khung app).
// Tien phong hien 1 dong tong (N dem) — chi tiet tung dem xem o tab Folio.
"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { getChannelName } from "@/lib/mock-data";

const fmt = (n: number) => new Intl.NumberFormat("vi-VN").format(n);
const fmtDate = (d: string) => {
  const [y, m, dd] = d.split("-");
  return `${dd}/${m}/${y}`;
};

type HotelInfo = { name: string; address: string; phone: string; email: string };
type ResInfo = { guest_name: string; check_in: string; check_out: string; channel_code?: string | null; total_amount: number; paid_amount: number; status: string };
type ItemRow = { id: string; date: string; label: string; amount: number; method?: string | null; voided?: boolean; kind?: string | null; note?: string | null; quantity?: number | null };

export default function FolioPrintPage() {
  const params = useParams();
  const resId = String(params.reservationId ?? "");
  const [hotel, setHotel] = useState<HotelInfo | null>(null);
  const [res, setRes] = useState<ResInfo | null>(null);
  const [rooms, setRooms] = useState<string[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [transferred, setTransferred] = useState(0);
  const [nights, setNights] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!resId) return;
    (async () => {
      const { data, error } = await supabase.from("reservations").select("hotel_id, guest_name, check_in, check_out, channel_code, total_amount, paid_amount, status").eq("id", resId).single();
      if (error || !data) { setError("Không tìm thấy đơn này."); return; }
      setRes(data as ResInfo);
      const ci = new Date(data.check_in + "T00:00:00");
      const co = new Date(data.check_out + "T00:00:00");
      setNights(Math.max(0, Math.round((co.getTime() - ci.getTime()) / 86400000)));
      const [h, rr, fi, ar] = await Promise.all([
        supabase.from("hotels").select("name, address, profile").eq("id", data.hotel_id).single(),
        supabase.from("reservation_rooms").select("room_number").eq("reservation_id", resId),
        supabase.from("folio_items").select("id, date, label, amount, method, voided, kind, note, quantity").eq("reservation_id", resId).order("date", { ascending: true }),
        supabase.from("ar_entries").select("amount, status").eq("reservation_id", resId),
      ]);
      if (h.data) {
        // SDT/email nam trong profile (khong phai cot cua bang hotels) — doc tu profile.
        const p = (h.data.profile ?? {}) as Record<string, any>;
        setHotel({ name: h.data.name ?? "", address: h.data.address ?? "", phone: p.phone ?? "", email: p.email ?? "" });
      }
      setRooms((rr.data ?? []).map((x) => x.room_number));
      setItems((fi.data ?? []) as ItemRow[]);
      setTransferred((ar.data ?? []).filter((a) => a.status !== "void").reduce((a, x) => a + Number(x.amount), 0));
    })();
  }, [resId]);
  if (error) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-danger">{error}</main>;
  if (!res) return <main className="mx-auto max-w-3xl px-6 py-10 text-sm text-muted">Đang tải folio…</main>;
  const live = items.filter((f) => !f.voided);
  const extras = live.filter((f) => !f.method).reduce((a, f) => a + f.amount, 0);
  const refundIssued = -live.filter((f) => f.kind === "refund").reduce((a, f) => a + f.amount, 0);
  const totalDue = res.total_amount + extras;
  const balance = totalDue - res.paid_amount - transferred;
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
          <div className="mt-1 text-muted">Đơn {resId} · {getChannelName(res.channel_code ?? "")}</div>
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
        <tbody>
          <tr className="border-b border-line">
            <td className="py-2 pr-2">{fmtDate(res.check_in)}</td>
            <td className="py-2 pr-2">Tiền phòng — {nights} đêm</td>
            <td className="py-2 pr-2 text-right">{fmt(res.total_amount)}₫</td>
            <td className="py-2 text-right"></td>
          </tr>
          {items.map((f) => (
            <tr key={f.id} className={`border-b border-line ${f.voided ? "opacity-50" : ""}`}>
              <td className="py-2 pr-2">{fmtDate(f.date)}</td>
              <td className="py-2 pr-2">{f.label}{f.note ? ` — ${f.note}` : ""}{f.voided ? " (Đã huỷ)" : ""}</td>
              <td className="py-2 pr-2 text-right">{!f.method ? `${fmt(f.amount)}₫` : ""}</td>
              <td className="py-2 text-right">{f.method ? `${fmt(f.amount)}₫` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ml-auto mt-4 w-72 space-y-1.5">
        <div className="flex justify-between"><span className="text-muted">Tổng tiền (Grand Total)</span><span className="font-semibold">{fmt(totalDue)}₫</span></div>
        <div className="flex justify-between"><span className="text-muted">Đã thanh toán</span><span className="font-semibold">{fmt(res.paid_amount)}₫</span></div>
        {refundIssued > 0 && (<div className="flex justify-between"><span className="text-muted">Đã hoàn</span><span className="font-semibold text-danger">{fmt(refundIssued)}₫</span></div>)}
        {transferred > 0 && (<div className="flex justify-between"><span className="text-muted">Đã chuyển sang phải thu</span><span className="font-semibold">{fmt(transferred)}₫</span></div>)}
        <div className="flex justify-between border-t border-line pt-1.5"><span className="font-semibold">Còn nợ (Balance Due)</span><span className="font-bold">{balance > 0 ? `${fmt(balance)}₫` : "Đã thanh toán đủ"}</span></div>
      </div>
      <p className="mt-8 text-xs text-muted">Folio nội bộ của khách sạn.</p>
    </main>
  );
}
