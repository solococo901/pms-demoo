// AUDIT1256-20261223 — quyen channels.edit theo vai o toa.
// AUDIT1222-20261221 — bat buoc dang nhap + quyen toa dang mo (?hotelId=)
// moi duoc kiem tra ket noi; truoc day ai cung liet ke duoc property.
// AUDIT1221-20261221 — route kiem tra ket noi Channex (trang Kenh ban goi).
import { NextRequest, NextResponse } from "next/server";
import { requireChannexHotel } from "@/lib/channex-auth-server";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const auth = await requireChannexHotel(req, req.nextUrl.searchParams.get("hotelId"), { permission: "channels.edit" });
  if (!auth.ok) return auth.response;
  const key = process.env.CHANNEX_API_KEY;
  const env = process.env.CHANNEX_ENV === "production" ? "production" : "staging";
  if (!key) return NextResponse.json({ ok: false, env, error: "Chưa có CHANNEX_API_KEY trên máy chủ." });
  const base = env === "production" ? "https://app.channex.io" : "https://staging.channex.io";
  try {
    const res = await fetch(`${base}/api/v1/properties?limit=100`, { headers: { "user-api-key": key }, cache: "no-store" });
    const body = await res.json().catch(() => null);
    if (!res.ok) return NextResponse.json({ ok: false, env, error: `Channex trả lỗi HTTP ${res.status}.` });
    const properties = (body?.data ?? []).map((p: { id: string; attributes?: { title?: string } }) => ({ id: p.id, title: p.attributes?.title ?? "" }));
    return NextResponse.json({ ok: true, env, count: properties.length, properties });
  } catch (e) {
    return NextResponse.json({ ok: false, env, error: e instanceof Error ? e.message : String(e) });
  }
}
