// AUDIT1256-20261223 — kiem quyen Channels theo vai o toa.
// AUDIT1222-20261221 — kiem dang nhap + quyen toa cho moi route Channex
// do trinh duyet goi (ack/feed/setup/setup-derived/sync/test/test-booking).
// Truoc day cac route nay khong kiem gi: ai biet dia chi cung dung duoc
// khoa Channex cua may chu (keo don chua ack, day gia/ton, tao property,
// ack revision cua toa khac). Nay bat buoc: Bearer token cua nguoi dung
// da dang nhap + ho so thuoc dung tai khoan cua toa + duoc phan quyen
// vao toa do (auth_can_access_hotel, loi thi chan — fail-closed nhu
// route pull). Ma property Channex lay tu channel_connections cua toa
// trong DB, khong tin ma trinh duyet gui len: gui kem ma khac ma da luu
// thi bi chan, de nguoi co quyen toa A khong thao tac len property toa B.

import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { fetchAllPages } from "@/lib/paged-query";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export type ChannexHotelAuth = {
  ok: true;
  userId: string;
  accountId: string;
  role: string;
  hotelId: string;
  // Ma property Channex da luu cho toa (null = chua ket noi).
  propertyId: string | null;
  // Client mang token cua nguoi goi — doc DB duoi RLS cua chinh ho.
  client: SupabaseClient;
};

export type ChannexAuthResult =
  | ChannexHotelAuth
  | { ok: false; response: NextResponse };

function fail(error: string, status: number): ChannexAuthResult {
  return { ok: false, response: NextResponse.json({ ok: false, error }, { status }) };
}

export async function requireChannexHotel(
  req: Request,
  hotelId: unknown,
  opts: { requireProperty?: boolean; clientPropertyId?: unknown; permission?: string } = {}
): Promise<ChannexAuthResult> {
  if (!SUPABASE_URL || !ANON_KEY)
    return fail("Máy chủ thiếu cấu hình Supabase (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).", 500);
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return fail("Bạn chưa đăng nhập.", 403);
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: userErr } = await client.auth.getUser(token);
  if (userErr || !userData.user) return fail("Bạn chưa đăng nhập.", 403);
  const { data: profile } = await client
    .from("user_profiles")
    .select("account_id, role")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (!profile?.account_id) return fail("Không tìm thấy hồ sơ người dùng.", 403);
  const accountId = String(profile.account_id);

  if (typeof hotelId !== "string" || !hotelId)
    return fail("Thiếu hotelId.", 400);
  // Quyen theo tung toa (PROPPERM1): loi kiem tra thi chan luon,
  // khong suy doan la duoc phep.
  const { data: canAccess, error: accessErr } = await client.rpc(
    "auth_can_access_hotel",
    { p_hotel_id: hotelId }
  );
  if (accessErr || canAccess !== true)
    return fail("Bạn chưa được phân quyền vào khách sạn này.", 403);
  if (opts.permission) {
    const { data: allowed, error: permErr } = await client.rpc("auth_has_permission", {
      p_hotel_id: hotelId, p_permission: opts.permission,
    });
    if (permErr || allowed !== true)
      return fail("Vai trò của bạn ở khách sạn này không có quyền thao tác kênh bán này. Kiểm tra đã chạy SQL 68 chưa.", 403);
  }
  const { data: hotel } = await client
    .from("hotels")
    .select("id, account_id")
    .eq("id", hotelId)
    .maybeSingle();
  if (!hotel) return fail("Không tìm thấy khách sạn.", 404);
  if (String(hotel.account_id) !== accountId)
    return fail("Khách sạn này không thuộc tài khoản của bạn.", 403);

  const { data: conn, error: connErr } = await client
    .from("channel_connections")
    .select("external_property_id")
    .eq("hotel_id", hotelId)
    .eq("provider", "channex")
    .maybeSingle();
  if (connErr)
    return fail("Không đọc được kết nối Channex của khách sạn này.", 500);
  const propertyId = (conn?.external_property_id as string | null) ?? null;
  const sentPropertyId =
    typeof opts.clientPropertyId === "string" && opts.clientPropertyId
      ? opts.clientPropertyId
      : null;
  if (sentPropertyId && sentPropertyId !== propertyId)
    return fail("Mã property Channex gửi lên không khớp với khách sạn này.", 403);
  if (opts.requireProperty && !propertyId)
    return fail("Khách sạn chưa kết nối Channex (chưa có mã property đã lưu).", 400);

  return {
    ok: true,
    userId: userData.user.id,
    accountId,
    role: String(profile.role ?? "staff"),
    hotelId,
    propertyId,
    client,
  };
}

// Ma loai phong / goi gia (ca id PMS lan ma Channex) thuoc dung toa —
// de route sync/setup khong nhan gia tri cua toa khac du property dung.
// Doc theo trang (Supabase tra toi da 1000 dong/lan). Loi doc thi tra
// null va route phai chan (fail-closed), khong gui tiep len Channex.
export async function loadChannexMappingIds(
  client: SupabaseClient,
  hotelId: string
): Promise<{
  roomTypePmsIds: Set<string>;
  ratePlanPmsIds: Set<string>;
  roomTypeChannexIds: Set<string>;
  ratePlanChannexIds: Set<string>;
} | null> {
  const [types, plans] = await Promise.all([
    fetchAllPages((from, to) =>
      client.from("room_types").select("id, channex_id").eq("hotel_id", hotelId)
        .order("id").range(from, to)
    ),
    fetchAllPages((from, to) =>
      client.from("rate_plans").select("id, channex_id").eq("hotel_id", hotelId)
        .order("id").range(from, to)
    ),
  ]);
  if (types.error || plans.error) return null;
  const pick = (rows: { id: string; channex_id: string | null }[]) => ({
    pms: new Set(rows.map((r) => String(r.id))),
    channex: new Set(rows.map((r) => r.channex_id).filter((v): v is string => !!v)),
  });
  const t = pick(types.data as { id: string; channex_id: string | null }[]);
  const p = pick(plans.data as { id: string; channex_id: string | null }[]);
  return {
    roomTypePmsIds: t.pms,
    ratePlanPmsIds: p.pms,
    roomTypeChannexIds: t.channex,
    ratePlanChannexIds: p.channex,
  };
}
