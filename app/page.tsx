"use client";

// LOGINHOME1 — app/page.tsx (cửa vào sau đăng nhập)
// Vào thẳng Tổng quan của khách sạn đang chọn/gần nhất; chưa từng
// chọn thì lấy khách sạn đầu tiên tài khoản được xem.

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { currentHotelId, lastHotelId, rememberHotel } from "@/lib/current-hotel";

export default function HomeRedirect() {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const preferred = currentHotelId() || lastHotelId();
      const { data, error } = await supabase
        .from("hotels")
        .select("id")
        .order("name");
      if (cancelled) return;
      const ids = (data ?? []).map((row) => row.id as string);
      const hotel = ids.includes(preferred) ? preferred : ids[0];
      if (!error && hotel) {
        rememberHotel(hotel);
        router.replace(`/${hotel}/dashboard`);
      } else {
        router.replace("/hotels");
      }
    })();
    return () => { cancelled = true; };
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--cb-bg)]">
      <p className="text-sm text-[var(--cb-muted)]">Đang mở trang Tổng quan...</p>
    </div>
  );
}
