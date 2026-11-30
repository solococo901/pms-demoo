"use client";
// GUESTS1 — app/[hotelId]/guests/page.tsx (Khach hang)
// Danh sach khach gom tu cac don dat phong (khong co bang khach rieng):
// cung ten + so dien thoai tinh la 1 khach. Tim theo ten/sdt; bam 1 khach
// xem lich su o (ngay, loai phong, kenh, trang thai, tien) + link sang don.

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { getChannelName } from "@/lib/mock-data";
import { STATUS_LABELS } from "@/components/ReservationBar";

const DAY_MS = 86_400_000;
const toTime = (d: string) => new Date(d + "T00:00:00Z").getTime();
const nightsOf = (a: string, b: string) => Math.max(1, Math.round((toTime(b) - toTime(a)) / DAY_MS));
const fmt = (n: number) => n.toLocaleString("vi-VN");
const fmtDate = (d: string) => d.split("-").reverse().join("/");
const normPhone = (p: string) => (p ?? "").replace(/\D/g, "");

type DbBooking = {
  id: string;
  guest_name: string;
  guest_phone: string;
  channel_code: string;
  check_in: string;
  check_out: string;
  total_amount: number;
  paid_amount: number;
  status: string;
  room_type_id: string;
};

type Guest = {
  key: string;
  name: string;
  phone: string;
  stays: number;
  nights: number;
  spent: number;
  lastCheckOut: string;
  lastChannel: string;
  bookings: DbBooking[];
};

export default function GuestsPage() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const [bookings, setBookings] = useState<DbBooking[] | null>(null);
  const [typeNames, setTypeNames] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [res, types] = await Promise.all([
        supabase.from("reservations").select("id, guest_name, guest_phone, channel_code, check_in, check_out, total_amount, paid_amount, status, room_type_id").eq("hotel_id", HOTEL_ID).order("check_in", { ascending: false }),
        supabase.from("room_types").select("id, name").eq("hotel_id", HOTEL_ID),
      ]);
      if (res.error || types.error) {
        setError((res.error ?? types.error)?.message ?? "Không đọc được dữ liệu");
        return;
      }
      setBookings((res.data ?? []) as DbBooking[]);
      const m: Record<string, string> = {};
      for (const t of types.data ?? []) m[t.id] = t.name;
      setTypeNames(m);
    })();
  }, [HOTEL_ID]);

  const guests = useMemo(() => {
    const map = new Map<string, Guest>();
    for (const b of bookings ?? []) {
      const name = (b.guest_name ?? "").trim();
      if (!name) continue;
      const key = `${name.toLowerCase()}|${normPhone(b.guest_phone)}`;
      let g = map.get(key);
      if (!g) {
        g = { key, name, phone: b.guest_phone ?? "", stays: 0, nights: 0, spent: 0, lastCheckOut: "", lastChannel: "", bookings: [] };
        map.set(key, g);
      }
      g.bookings.push(b);
      if (b.status === "cancelled" || b.status === "no_show") continue;
      g.stays += 1;
      g.nights += nightsOf(b.check_in, b.check_out);
      g.spent += b.total_amount ?? 0;
      if (!g.lastCheckOut || b.check_out > g.lastCheckOut) {
        g.lastCheckOut = b.check_out;
        g.lastChannel = b.channel_code;
      }
    }
    return [...map.values()].sort((a, b) => (b.lastCheckOut < a.lastCheckOut ? -1 : b.lastCheckOut > a.lastCheckOut ? 1 : a.name.localeCompare(b.name)));
  }, [bookings]);

  const q = query.trim().toLowerCase();
  const qDigits = normPhone(query);
  const filtered = guests.filter((g) => {
    if (!q) return true;
    if (g.name.toLowerCase().includes(q)) return true;
    if (qDigits && normPhone(g.phone).includes(qDigits)) return true;
    return false;
  });
  const totalStays = guests.reduce((a, g) => a + g.stays, 0);

  if (error) {
    return (
      <div>
        <h1 className="text-xl font-bold text-ink">Khách hàng</h1>
        <div className="cb-card mt-5 border-danger p-4 text-sm text-danger">
          Không đọc được dữ liệu từ Supabase: {error}
        </div>
      </div>
    );
  }

  if (bookings === null) {
    return (
      <div>
        <h1 className="text-xl font-bold text-ink">Khách hàng</h1>
        <p className="mt-5 text-sm text-muted">Đang tải dữ liệu từ Supabase...</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Khách hàng</h1>
          <p className="text-sm text-muted">Gom từ các đơn đặt phòng — cùng tên + số điện thoại tính là 1 khách. {guests.length} khách · {totalStays} lượt ở.</p>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm theo tên hoặc số điện thoại..."
          className="w-72 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary"
        />
      </div>

      {filtered.length === 0 ? (
        <p className="mt-5 text-sm text-muted">{guests.length === 0 ? "Chưa có khách nào (chưa có đơn đặt phòng)." : "Không tìm thấy khách nào khớp."}</p>
      ) : (
        <div className="cb-card mt-4 p-4">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm text-ink">
              <thead className="bg-primary-soft">
                <tr>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Khách</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Số điện thoại</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Số lần ở</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Tổng đêm</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Tổng tiền</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Lần ở gần nhất</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Kênh gần nhất</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((g) => (
                  <Fragment key={g.key}>
                    <tr className="cursor-pointer border-t border-[var(--nui-bg)] hover:bg-[var(--nui-bg)]" onClick={() => setOpenKey(openKey === g.key ? null : g.key)}>
                      <td className="px-3 py-3 font-medium">{openKey === g.key ? "▾" : "▸"} {g.name}</td>
                      <td className="px-3 py-3">{g.phone || "—"}</td>
                      <td className="px-3 py-3">{g.stays}</td>
                      <td className="px-3 py-3">{g.nights}</td>
                      <td className="px-3 py-3 font-semibold">{fmt(g.spent)}₫</td>
                      <td className="px-3 py-3">{g.lastCheckOut ? fmtDate(g.lastCheckOut) : "—"}</td>
                      <td className="px-3 py-3">{g.lastChannel ? getChannelName(g.lastChannel) : "—"}</td>
                    </tr>
                    {openKey === g.key && (
                      <tr key={`${g.key}-detail`} className="border-t border-[var(--nui-bg)] bg-[var(--nui-bg)]">
                        <td colSpan={7} className="px-3 py-3">
                          <div className="text-xs font-semibold text-muted">LỊCH SỬ Ở ({g.bookings.length} đơn)</div>
                          <div className="mt-2 space-y-1">
                            {g.bookings.map((b) => (
                              <div key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                                <span className="font-medium">{fmtDate(b.check_in)} – {fmtDate(b.check_out)}</span>
                                <span className="text-muted">{typeNames[b.room_type_id] ?? b.room_type_id}</span>
                                <span className="text-muted">{getChannelName(b.channel_code)}</span>
                                <span className="text-muted">{STATUS_LABELS[b.status as keyof typeof STATUS_LABELS] ?? b.status}</span>
                                <span className="font-semibold">{fmt(b.total_amount ?? 0)}₫</span>
                                {(b.total_amount ?? 0) - (b.paid_amount ?? 0) > 0 && (
                                  <span className="text-danger">còn nợ {fmt((b.total_amount ?? 0) - (b.paid_amount ?? 0))}₫</span>
                                )}
                                <Link href={`/${HOTEL_ID}/reservations/${b.id}`} className="font-medium text-primary hover:underline">Xem đơn →</Link>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
