// AUDIT1256-20261223 — quyen channels.edit theo vai o toa.
// AUDIT1222-20261221 — bat buoc dang nhap + quyen toa; don test chi tao
// tren property da luu cua toa do, loai phong/goi gia phai thuoc toa do.
import { NextRequest, NextResponse } from "next/server";
import { loadChannexMappingIds, requireChannexHotel } from "@/lib/channex-auth-server";

// Tao 1 don ngay tren Channex bang Booking CRS API — dung de test vong
// nhan don (don tao xong se xuat hien trong Booking Revisions Feed).
// Property can cai app "Booking CRS" tren Channex thi API nay moi chay.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as {
    hotelId?: string;
    booking?: { property_id?: string; rooms?: { room_type_id?: string; rate_plan_id?: string }[] } & Record<string, unknown>;
  } | null;
  if (!body?.booking) {
    return NextResponse.json({ ok: false, error: "Thiếu dữ liệu đơn" }, { status: 400 });
  }
  const auth = await requireChannexHotel(req, body.hotelId, { permission: "channels.edit",
    requireProperty: true,
    clientPropertyId: body.booking.property_id,
  });
  if (!auth.ok) return auth.response;

  const rooms = Array.isArray(body.booking.rooms) ? body.booking.rooms : [];
  if (rooms.length > 0) {
    const mapping = await loadChannexMappingIds(auth.client, auth.hotelId);
    if (!mapping) {
      return NextResponse.json(
        { ok: false, error: "Không kiểm tra được loại phòng/gói giá của khách sạn này nên chưa tạo đơn test." },
        { status: 500 }
      );
    }
    const foreign = rooms.some(
      (r) =>
        (r.room_type_id && !mapping.roomTypeChannexIds.has(r.room_type_id)) ||
        (r.rate_plan_id && !mapping.ratePlanChannexIds.has(r.rate_plan_id))
    );
    if (foreign) {
      return NextResponse.json(
        { ok: false, error: "Loại phòng/gói giá trong đơn test không thuộc khách sạn này." },
        { status: 403 }
      );
    }
  }

  const apiKey = process.env.CHANNEX_API_KEY;
  const env = process.env.CHANNEX_ENV === "production" ? "production" : "staging";
  if (!apiKey) {
    return NextResponse.json(
      { ok: false, error: "Chưa cấu hình CHANNEX_API_KEY trong .env.local" },
      { status: 500 }
    );
  }
  const base =
    env === "production" ? "https://app.channex.io" : "https://staging.channex.io";
  try {
    const res = await fetch(`${base}/api/v1/bookings`, {
      method: "POST",
      headers: { "user-api-key": apiKey, "Content-Type": "application/json" },
      // property_id lay tu ket noi da luu, khong lay theo trinh duyet gui.
      body: JSON.stringify({ booking: { ...body.booking, property_id: auth.propertyId } }),
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const detail =
        json?.errors?.title ??
        (typeof json?.errors === "object" ? JSON.stringify(json.errors) : null) ??
        `Channex trả lỗi HTTP ${res.status} khi tạo đơn test`;
      return NextResponse.json({ ok: false, error: detail }, { status: 502 });
    }
    return NextResponse.json({ ok: true, data: json?.data ?? null });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "Không gọi được Channex" },
      { status: 502 }
    );
  }
}
