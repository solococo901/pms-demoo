// AUDIT1256-20261223 — kiem dem tay theo night_audit.run; tu dong can dashboard.view.
// AUDIT1221-20261221 — kiem quyen toa loi thi chan (fail-closed).
// NIGHTAUDIT2-20261221 — admin/quan ly toa chay tay.
// PROPPERM1-20261221 — kiem dem chi toa duoc gan quyen.
// MVP1A-20261218 — loi kiem dem chuyen sang lib/night-audit-server.ts de cron dung chung; route nay chi kiem tra quyen.
// FREEZE1-20261217 — code freeze fixes (see delivery notes).
// CASE37FIX-20261215 — dong phong cho ghi duoc ghi so, giu folio da chuyen.
// SPLITFIX1 — rate_prices ORDER BY on dinh khi phan trang.
// SPLIT1 — app/api/night-audit/run/route.ts (Kiem dem)
// Chot ngay lam viec: ghi tien phong dem do cho don dang o (tung doan
// tach ky ghi rieng; doan sau chua chuyen phong ma doan truoc dang o
// thi van ghi), danh dau posted, sang ngay tiep theo. Chay 1 lan/ngay.
// Quyen + khoa service_role: xem getCaller / getService ben duoi.

import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { runNightAuditCore } from "@/lib/night-audit-server";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

function makeService(key: string): SupabaseClient {
  return createClient(URL, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function getUserClient(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token)
    return { userClient: null as SupabaseClient | null, token: null as string | null };
  const userClient = createClient(URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return { userClient, token };
}

type Caller = {
  userId: string;
  accountId: string;
  role: string;
  displayName: string | null;
};

// Nguoi goi phai dang nhap + co ho so (lay ca vai tro + ten hien thi).
async function getCaller(
  userClient: SupabaseClient,
  token: string,
): Promise<Caller | null> {
  const { data } = await userClient.auth.getUser(token);
  if (!data.user) return null;
  const { data: profile } = await userClient
    .from("user_profiles")
    .select("account_id, role, display_name")
    .eq("user_id", data.user.id)
    .single();
  if (!profile) return null;
  return {
    userId: data.user.id,
    accountId: profile.account_id as string,
    role: profile.role as string,
    displayName: (profile.display_name as string | null) ?? data.user.email ?? null,
  };
}

type ServiceResult =
  | { svc: SupabaseClient; needsSql: false }
  | { svc: null; needsSql: boolean };

// Tim khoa service_role: .env.local truoc, bang admin_secrets sau (mau USERS3).
async function getService(
  userClient: SupabaseClient | null,
): Promise<ServiceResult> {
  if (URL && SERVICE_KEY) return { svc: makeService(SERVICE_KEY), needsSql: false };
  if (userClient) {
    const { data, error } = await userClient
      .from("admin_secrets")
      .select("value")
      .eq("key", "service_role_key")
      .maybeSingle();
    const errCode =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : undefined;
    if (errCode === "42P01") return { svc: null, needsSql: true };
    const dbKey: string = typeof data?.value === "string" ? data.value : "";
    if (dbKey && URL) return { svc: makeService(dbKey), needsSql: false };
  }
  return { svc: null, needsSql: false };
}

const SERVICE_KEY_MSG =
  "Chưa có khóa service_role. Dán khóa ngay trên trang Người dùng (mục Cài đặt khóa), hoặc thêm dòng SUPABASE_SERVICE_ROLE_KEY=<khóa> vào .env.local rồi khởi động lại dev server. Lấy khóa ở Supabase Dashboard → Project Settings → API → service_role.";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    hotelId?: string;
    auto?: boolean;
  };
  const hotelId = body.hotelId ?? "";
  const auto = body.auto === true;
  if (!hotelId)
    return NextResponse.json({ ok: false, error: "Thiếu hotelId." }, { status: 400 });

  const { userClient, token } = getUserClient(req);
  if (!userClient || !token)
    return NextResponse.json({ ok: false, error: "Bạn chưa đăng nhập." }, { status: 403 });
  const caller = await getCaller(userClient, token);
  if (!caller)
    return NextResponse.json({ ok: false, error: "Không tìm thấy hồ sơ người dùng." }, { status: 403 });
  // Chay tay chi admin; tu dong chi can dung tai khoan (moi vai tro deu
  // mo duoc trang Tong quan sau 2h sang nen deu kich duoc — hanh dong
  // nay la cua he thong, khong phai cua rieng nguoi mo trang).
  // PROPPERM1-20261221: khoa may chu vuot RLS nen kiem quyen toa rieng
  // (ke ca kich tu dong tu trang Tong quan cua toa khac).
  const { data: canAccess, error: accessErr } = await userClient.rpc("auth_can_access_hotel", { p_hotel_id: hotelId });
  if (accessErr || canAccess !== true)
    return NextResponse.json({ ok: false, error: "Bạn chưa được phân quyền vào khách sạn này." }, { status: 403 });
  const { data: allowed, error: permErr } = await userClient.rpc("auth_has_permission", {
    p_hotel_id: hotelId, p_permission: auto ? "dashboard.view" : "night_audit.run",
  });
  if (permErr || allowed !== true)
    return NextResponse.json({ ok: false, error: auto ? "Vai trò của bạn không kích được kiểm đêm tự động." : "Vai trò của bạn ở khách sạn này không có quyền chạy kiểm đêm." }, { status: 403 });

  const { svc, needsSql } = await getService(userClient);
  if (!svc) {
    if (needsSql)
      return NextResponse.json(
        { ok: false, error: "Chưa chạy file SQL 21 (bảng admin_secrets). " + SERVICE_KEY_MSG },
        { status: 500 },
      );
    return NextResponse.json({ ok: false, error: SERVICE_KEY_MSG }, { status: 500 });
  }

  // Khoa chong chay trung voi cron may chu (SQL 56). Chua chay SQL 56
  // thi chay nhu cu (idempotent theo ngay) thay vi chan kiem dem.
  const owner = `manual-${caller.userId}-${Date.now()}`;
  const { data: leased, error: leaseErr } = await svc.rpc("claim_job_lease", {
    p_name: `night-audit:${hotelId}`, p_owner: owner, p_seconds: 600,
  });
  if (!leaseErr && leased !== true)
    return NextResponse.json(
      { ok: false, error: "Kiểm đêm đang chạy ở lượt khác — đợi ít phút rồi thử lại." },
      { status: 409 },
    );
  try {
    return await runNightAuditCore(svc, {
      hotelId,
      auto,
      callerAccountId: caller.accountId,
      actorUserId: caller.userId,
      actorName: caller.displayName,
    });
  } finally {
    if (!leaseErr) await svc.rpc("release_job_lease", { p_name: `night-audit:${hotelId}`, p_owner: owner }).then(() => undefined, () => undefined);
  }
}
