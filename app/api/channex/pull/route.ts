// AUDIT1256-20261223 — keo don can quyen channels.sync.
// AUDIT1221-20261221 — kiem quyen toa loi thi chan (fail-closed).
// PROPPERM1-20261221 — chi keo don toa duoc gan quyen.
// MVP1A-20261218 — app/api/channex/pull/route.ts
// Nut "Keo don moi ve PMS" tren trang Kênh bán: nguoi dang nhap goi, may
// chu keo feed cua dung toa do va xu ly bang bo xu ly chung (giong webhook
// + keo bu dinh ky) — khong con xu ly don o trinh duyet.

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getServiceClient, pollFeed } from "@/lib/channex-server";

export const dynamic = "force-dynamic";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || !URL || !ANON_KEY)
    return NextResponse.json({ ok: false, error: "Bạn chưa đăng nhập." }, { status: 403 });
  const userClient = createClient(URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData } = await userClient.auth.getUser(token);
  if (!userData.user)
    return NextResponse.json({ ok: false, error: "Bạn chưa đăng nhập." }, { status: 403 });
  const { data: profile } = await userClient
    .from("user_profiles").select("account_id").eq("user_id", userData.user.id).single();
  if (!profile)
    return NextResponse.json({ ok: false, error: "Không tìm thấy hồ sơ người dùng." }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { hotelId?: string };
  const hotelId = body.hotelId ?? "";
  if (!hotelId)
    return NextResponse.json({ ok: false, error: "Thiếu hotelId." }, { status: 400 });

  const { svc, missing } = getServiceClient();
  if (!svc)
    return NextResponse.json(
      { ok: false, error: `Máy chủ thiếu biến môi trường ${missing.join(", ")} — kéo tay tự động cần khóa service_role trên máy chủ.` },
      { status: 503 }
    );
  const { data: hotel } = await svc.from("hotels").select("id, account_id").eq("id", hotelId).maybeSingle();
  if (!hotel)
    return NextResponse.json({ ok: false, error: "Không tìm thấy khách sạn." }, { status: 404 });
  if ((hotel.account_id as string) !== (profile.account_id as string))
    return NextResponse.json({ ok: false, error: "Khách sạn này không thuộc tài khoản của bạn." }, { status: 403 });
  // PROPPERM1-20261221: khoa may chu vuot RLS nen phai kiem quyen toa rieng.
  const { data: canAccess, error: accessErr } = await userClient.rpc("auth_can_access_hotel", { p_hotel_id: hotelId });
  if (accessErr || canAccess !== true)
    return NextResponse.json({ ok: false, error: "Bạn chưa được phân quyền vào khách sạn này." }, { status: 403 });
  const { data: allowed, error: permErr } = await userClient.rpc("auth_has_permission", { p_hotel_id: hotelId, p_permission: "channels.sync" });
  if (permErr || allowed !== true)
    return NextResponse.json({ ok: false, error: "Vai trò của bạn ở khách sạn này không có quyền kéo đơn kênh." }, { status: 403 });

  try {
    const result = await pollFeed(svc, { force: true, hotelId });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 502 }
    );
  }
}
