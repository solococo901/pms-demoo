// AUDIT1256-20261223 — quyen channels.sync theo vai o toa.
// AUDIT1222-20261221 — bat buoc dang nhap + quyen toa; property lay tu
// ket noi da luu cua toa, khong keo feed (thong tin khach) cua toa khac.
import { NextRequest, NextResponse } from "next/server";
import { requireChannexHotel } from "@/lib/channex-auth-server";

// Keo danh sach "phien ban don" (booking revisions) chua duoc xac nhan tu
// Channex. PMS luu don xong moi goi ack rieng.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    hotelId?: string;
    propertyId?: string;
  };
  const auth = await requireChannexHotel(req, body.hotelId, { permission: "channels.sync",
    requireProperty: true,
    clientPropertyId: body.propertyId,
  });
  if (!auth.ok) return auth.response;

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
  const url =
    `${base}/api/v1/booking_revisions/feed` +
    `?filter%5Bproperty_id%5D=${encodeURIComponent(auth.propertyId as string)}` +
    `&order%5Binserted_at%5D=asc&limit=50`;
  try {
    const res = await fetch(url, {
      headers: { "user-api-key": apiKey, "Content-Type": "application/json" },
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          error:
            json?.errors?.title ?? `Channex trả lỗi HTTP ${res.status} khi kéo đơn`,
        },
        { status: 502 }
      );
    }
    return NextResponse.json({ ok: true, revisions: json?.data ?? [] });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "Không gọi được Channex" },
      { status: 502 }
    );
  }
}
