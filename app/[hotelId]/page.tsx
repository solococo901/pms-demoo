"use client";
// AUDIT1258-20261224 — toa ma vai chi co reports.chain thi ve /chain; "chain" khong phai ma toa.
// AUDIT1257-20261223 — /<toa> tran vao dung trang theo vai o toa do, khong bua vao dashboard roi bi toast khong quyen + chuyen trang lan 2.
import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { fetchHotelAccess, permissionsForHotel } from "@/lib/current-role";
import { landingRouteForPermissions } from "@/lib/permissions";
import { rememberHotel } from "@/lib/current-hotel";

// Duong dan cu cua khu lam viec (dashboard, calendar...) khong con ton
// tai — gap thi ve cua vao de chon lai khach san theo quyen.
const OLD_WORKSPACE = [
  "dashboard",
  "calendar",
  "reservations",
  "rates",
  "policies",
  "channels",
  "reports",
  "settings",
  "chain", // AUDIT1258-20261224: duong dan rieng, khong phai khach san
  "favicon.ico",
];

export default function HotelHome() {
  const params = useParams();
  const router = useRouter();
  const hotelId = typeof params.hotelId === "string" ? params.hotelId : "";

  useEffect(() => {
    if (!hotelId || OLD_WORKSPACE.includes(hotelId)) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    (async () => {
      const access = await fetchHotelAccess();
      if (cancelled) return;
      const granted = access.globalRole === "admin" || !access.migrated || !!access.grants[hotelId];
      const dest = granted ? landingRouteForPermissions(permissionsForHotel(access, hotelId)) : null;
      if (!dest && granted && permissionsForHotel(access, hotelId).includes("reports.chain")) {
        router.replace("/chain"); // AUDIT1258-20261224
      } else if (dest) {
        rememberHotel(hotelId);
        router.replace(`/${hotelId}/${dest}`);
      } else {
        // Khung app o /hotels khong toast; danh sach chi hien toa duoc gan.
        router.replace("/hotels");
      }
    })();
    return () => { cancelled = true; };
  }, [hotelId, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--cb-bg)]">
      <p className="text-sm text-[var(--cb-muted)]">Đang mở trang làm việc theo vai trò của bạn...</p>
    </div>
  );
}
