"use client";
// AUDIT1258-20261224 — vai chi co reports.chain thi vao thang /chain sau dang nhap.
// AUDIT1257-20261223 — cua vao sau dang nhap vao dung toa duoc gan + dung trang theo vai; khong day bua vao dashboard (Buong phong/ke toan tuy chinh bi toast khong quyen + chuyen trang).
// LOGINHOME1 — app/page.tsx (cửa vào sau đăng nhập)

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { currentHotelId, lastHotelId, rememberHotel } from "@/lib/current-hotel";
import { chainHotelIds, fetchHotelAccess, permissionsForHotel } from "@/lib/current-role"; // AUDIT1258-20261224
import { landingRouteForPermissions } from "@/lib/permissions";

export default function HomeRedirect() {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const preferred = currentHotelId() || lastHotelId();
      // Doc lai quyen moi (force) vi vua dang nhap xong, cache co the cua tai khoan truoc.
      const [{ data, error }, access] = await Promise.all([
        supabase.from("hotels").select("id").order("name"),
        fetchHotelAccess(true),
      ]);
      if (cancelled) return;
      const ids = (data ?? []).map((row) => row.id as string);
      // Chi xet toa tai khoan duoc gan (admin/chua chay SQL phan quyen: moi toa)
      // VA co it nhat 1 trang mo duoc theo vai o toa do.
      const candidates = ids
        .map((id) => ({ id, dest: landingRouteForPermissions(permissionsForHotel(access, id)) }))
        .filter((c): c is { id: string; dest: string } => !!c.dest &&
          (access.globalRole === "admin" || !access.migrated || !!access.grants[c.id]));
      const chosen = candidates.find((c) => c.id === preferred) ?? candidates[0];
      if (!error && chosen) {
        rememberHotel(chosen.id);
        router.replace(`/${chosen.id}/${chosen.dest}`);
      } else if (!error && chainHotelIds(access, ids).length > 0) {
        router.replace("/chain"); // AUDIT1258-20261224
      } else {
        // Chua duoc gan toa nao / vai khong co trang nao: ve danh sach,
        // trang do hien san dong giai thich + nut Thoat (khong toast o day).
        router.replace("/hotels");
      }
    })();
    return () => { cancelled = true; };
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--cb-bg)]">
      <p className="text-sm text-[var(--cb-muted)]">Đang mở trang làm việc theo vai trò của bạn...</p>
    </div>
  );
}
