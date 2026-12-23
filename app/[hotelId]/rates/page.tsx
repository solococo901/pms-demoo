"use client";
// AUDIT1256-20261223 — Lich gia can rates.view; sua theo quyen trong RatesCalendar.
// ============================================================
// FILE RATECAL3e — app/[hotelId]/rates/page.tsx (Cloudbeds style)
// Rates page ("/rates") — ADMIN only screen.
// Per-channel prices and inventory. Ten trang la "Lịch giá"
// cho khop ten trong menu (truoc day la "Bán phòng").
// ============================================================

import RatesCalendar from "@/components/RatesCalendar";
import { useParams } from "next/navigation";
import { useHotelPermissions } from "@/lib/current-role";
import { currentHotelId } from "@/lib/current-hotel";

export default function RatesPage() {
  const params = useParams();
  const hotelId = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(hotelId);
  if (!perms.loading && !perms.can("rates.view")) return (<div><h1 className="text-2xl font-bold text-[var(--cb-text)]">Lịch giá</h1><p className="mt-4 rounded-lg bg-warning-soft px-4 py-3 text-sm">Vai của bạn không có quyền xem giá.</p></div>);
  return (
    <div>
      <h1 className="text-2xl font-bold text-[var(--cb-text)]">Lịch giá</h1>
      <p className="mt-1 text-sm text-[var(--cb-muted)]">
        Giá bán theo từng kênh. PMS chỉ đưa giá và tồn cho kênh, còn lại kênh tự lo. Quỹ phòng là chung cho mọi kênh và đã trừ phòng đang sửa.
      </p>
      <div className="mt-5">
        <RatesCalendar />
      </div>
    </div>
  );
}
