// AUDIT1256-20261223 — Roles tuy chinh theo toa + audit; Admin toan he rieng.
// ============================================================
// PROPPERM2-20261221 — nhat ky phan quyen ghi theo tung toa bi doi + ten nguoi lam.
// PROPPERM1-20261221 — gan nguoi dung vao tung toa (user_hotel_roles) + audit.
// API ROUTE — app/api/admin/users/route.ts (USERS3)
// Quan ly nguoi dung (chi Admin): liet ke, tao tai khoan, doi
// vai tro, khoa/mo khoa, dat lai mat khau, luu khoa service.
//
// TAO TAI KHOAN KHONG LAM DUOC TU TRINH DUYET: supabase.auth
// .signUp() se dang xuat admin hien tai va dang nhap bang tai
// khoan moi. Nen phai di qua route nay (chay phia may chu) voi
// khoa service_role — khoa nay BYPASS moi RLS.
//
// USERS3 — KHOA LAY TU 2 NOI (uu tien theo thu tu):
//   1. Bien moi truong SUPABASE_SERVICE_ROLE_KEY trong .env.local
//      (cach chuan; them xong khoi dong lai dev server).
//   2. Bang admin_secrets (SQL 21) — anh DAN KHOA NGAY TREN TRANG
//      Nguoi dung (muc Cai dat khoa), dung duoc ngay, khong can
//      khoi dong lai. Chi Admin doc/ghi duoc bang nay (RLS).
// Neu ca 2 deu khong co, GET tra { setupNeeded: true } (200, khong
// phai 500) de trang hien the cai dat thay vi o loi do.
// ============================================================

import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ALL_PERMISSIONS, ADMIN_ONLY_PERMISSIONS } from "@/lib/permissions";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

// 4 vai tro theo checklist Module 1 cua sep (GĐ1).
const ROLE_LABEL: Record<string, string> = {
  admin: "Admin", property_manager: "Quản lý tòa", fo_supervisor: "FO Supervisor",
  fo: "FO", staff: "FO", manager: "Quản lý tòa", housekeeping: "Buồng phòng",
  accounting: "Kế toán / Chỉ xem", custom: "Vai tùy chỉnh",
};
type PmsRole = { id: string; system_key: string | null; name: string; description: string; permissions: string[]; is_system: boolean };
async function loadRoles(svc: SupabaseClient, accountId: string): Promise<PmsRole[]> {
  const { data } = await svc.from("pms_roles")
    .select("id, system_key, name, description, permissions, is_system")
    .eq("account_id", accountId).order("is_system", { ascending: false }).order("name");
  return (data ?? []) as PmsRole[];
}
function cleanPermissions(input: unknown, isAdminRole = false): string[] {
  const list = Array.isArray(input) ? input.map(String) : [];
  return [...new Set(list.filter((x) => (ALL_PERMISSIONS as string[]).includes(x)
    && (isAdminRole || !(ADMIN_ONLY_PERMISSIONS as string[]).includes(x))))];
}
async function auditRoleChange(svc: SupabaseClient, caller: { userId: string; accountId: string; actorName: string | null },
  action: string, role: { id: string; name: string }, summary: string, details: Record<string, unknown>) {
  const { data: hotels } = await svc.from("hotels").select("id").eq("account_id", caller.accountId);
  if (!hotels?.length) return undefined;
  const { error } = await svc.from("audit_logs").insert(hotels.map((h) => ({
    hotel_id: h.id, account_id: caller.accountId, user_id: caller.userId,
    actor_name: caller.actorName, action, entity_type: "hotel", entity_id: h.id,
    summary, details: { role_id: role.id, role_name: role.name, ...details },
  })));
  return error ? "Đã lưu vai trò nhưng chưa ghi được nhật ký: " + error.message : undefined;
}

function makeService(key: string): SupabaseClient {
  return createClient(URL, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// Client dung token cua chinh nguoi goi (de doc ho so cua minh
// va bang admin_secrets — ca 2 deu co RLS cho phep Admin).
function getUserClient(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { userClient: null as SupabaseClient | null, token: null as string | null };
  const userClient = createClient(URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return { userClient, token };
}

// Nguoi goi phai la admin cua mot tai khoan nao do.
async function getCaller(userClient: SupabaseClient, token: string) {
  const { data } = await userClient.auth.getUser(token);
  if (!data.user) return null;
  const { data: profile } = await userClient
    .from("user_profiles")
    .select("account_id, role, display_name")
    .eq("user_id", data.user.id)
    .single();
  if (!profile || profile.role !== "admin") return null;
  return {
    userId: data.user.id,
    accountId: profile.account_id as string,
    actorName: (profile.display_name as string | null) ?? data.user.email ?? null,
  };
}

// Ket qua cua getService — khai ro kieu tra ve de TypeScript khong
// phai doan tu cac lenh return (tranh loi kieu o cac cho tra ve).
type ServiceResult =
  | { svc: SupabaseClient; keySource: "env" | "db"; needsSql: false }
  | { svc: null; keySource: null; needsSql: boolean };

// Tim khoa service_role: .env.local truoc, bang admin_secrets sau.
async function getService(userClient: SupabaseClient | null): Promise<ServiceResult> {
  if (URL && SERVICE_KEY)
    return { svc: makeService(SERVICE_KEY), keySource: "env", needsSql: false };
  if (userClient) {
    const { data, error } = await userClient
      .from("admin_secrets")
      .select("value")
      .eq("key", "service_role_key")
      .maybeSingle();
    // Ma loi 42P01 = bang admin_secrets chua co (chua chay SQL 21).
    const errCode =
      error && typeof error === "object" && "code" in error ? String(error.code) : undefined;
    if (errCode === "42P01") return { svc: null, keySource: null, needsSql: true };
    const dbKey: string = typeof data?.value === "string" ? data.value : "";
    if (dbKey && URL) return { svc: makeService(dbKey), keySource: "db", needsSql: false };
  }
  return { svc: null, keySource: null, needsSql: false };
}

function needService() {
  return NextResponse.json(
    {
      error:
        "Chưa có khóa service_role. Cách nhanh nhất: dán khóa ngay trên trang Người dùng (mục Cài đặt khóa). Hoặc thêm dòng SUPABASE_SERVICE_ROLE_KEY=<khóa> vào .env.local rồi khởi động lại dev server. Lấy khóa ở Supabase Dashboard → Project Settings → API → service_role.",
    },
    { status: 500 },
  );
}

async function readJson(req: Request) {
  try {
    return (await req.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

// So admin con lai trong tai khoan (de chan xoa / ha vai tro admin cuoi).
async function adminCount(svc: SupabaseClient, accountId: string) {
  const { count } = await svc
    .from("user_profiles")
    .select("user_id", { count: "exact", head: true })
    .eq("account_id", accountId)
    .eq("role", "admin");
  return count ?? 0;
}

// GET — danh sach nguoi dung cua tai khoan + tai khoan Auth chua co ho so.
// Chua co khoa thi tra setupNeeded (200) de trang hien the cai dat.
export async function GET(req: Request) {
  const { userClient, token } = getUserClient(req);
  if (!userClient || !token)
    return NextResponse.json({ error: "Bạn không có quyền quản trị." }, { status: 403 });
  const caller = await getCaller(userClient, token);
  if (!caller) return NextResponse.json({ error: "Bạn không có quyền quản trị." }, { status: 403 });

  const { svc, keySource, needsSql } = await getService(userClient);
  if (!svc)
    return NextResponse.json({ users: [], unassigned: [], setupNeeded: true, needsSql, keySource });

  const { data: profiles } = await svc
    .from("user_profiles")
    .select("user_id, role, display_name, created_at")
    .eq("account_id", caller.accountId)
    .order("created_at", { ascending: true });
  const profileList = (profiles ?? []) as {
    user_id: string;
    role: string;
    display_name: string | null;
    created_at: string;
  }[];

  // Auth users: lay 1 trang lon (du cho tai khoan PMS).
  const { data: authList, error: listErr } = await svc.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listErr) {
    // Khoa luu trong bang khong dung duoc nua (vd da doi khoa) -> bao
    // trang mo lai the cai dat de dan khoa moi.
    if (keySource === "db")
      return NextResponse.json({
        users: [],
        unassigned: [],
        setupNeeded: true,
        keyInvalid: true,
        keySource: "db",
      });
    return NextResponse.json({ error: "Không đọc được danh sách tài khoản: " + listErr.message }, { status: 500 });
  }
  const authById = new Map((authList.users ?? []).map((u) => [u.id, u]));
  const profileIds = new Set(profileList.map((p) => p.user_id));

  const users = profileList.map((p) => {
    const a = authById.get(p.user_id);
    return {
      userId: p.user_id,
      email: a?.email ?? "—",
      displayName: p.display_name ?? "",
      role: p.role,
      roleLabel: p.role === "admin" ? "Admin" : "Nhân viên",
      banned: !!a?.banned_until,
      createdAt: a?.created_at ?? p.created_at,
      lastSignInAt: a?.last_sign_in_at ?? null,
    };
  });
  // Tai khoan Auth co roi nhung chua co ho so (vd tao tay o Supabase)
  // -> admin gan vai tro cho ho ngay tren trang.
  const { data: allProfiles } = await svc.from("user_profiles").select("user_id");
  const anyProfileIds = new Set((allProfiles ?? []).map((x) => String(x.user_id)));
  const unassigned = (authList.users ?? [])
    .filter((u) => !anyProfileIds.has(u.id))
    .map((u) => ({ userId: u.id, email: u.email ?? "—", createdAt: u.created_at }));

  // PROPPERM1-20261221: toa cua tai khoan + quyen da gan tung nguoi.
  const { data: hotelRows } = await svc
    .from("hotels").select("id, name").eq("account_id", caller.accountId).order("name");
  const roles = await loadRoles(svc, caller.accountId);
  const { data: grantRows, error: grantErr } = await svc
    .from("user_hotel_roles").select("user_id, hotel_id, role, role_id").eq("account_id", caller.accountId);
  const hotelRoles: Record<string, Record<string, string>> = {};
  for (const g of grantRows ?? []) {
    (hotelRoles[String(g.user_id)] ??= {})[String(g.hotel_id)] = String(g.role_id ?? g.role);
  }
  return NextResponse.json({
    users, unassigned, setupNeeded: false, keySource,
    hotels: hotelRows ?? [], hotelRoles, roles, rolesReady: roles.length > 0,
    proppermReady: !grantErr,
  });
}

// POST — luu khoa service_role (action saveKey) HOAC tao tai khoan
// moi (Auth + ho so).
export async function POST(req: Request) {
  const { userClient, token } = getUserClient(req);
  if (!userClient || !token)
    return NextResponse.json({ error: "Bạn không có quyền quản trị." }, { status: 403 });
  const caller = await getCaller(userClient, token);
  if (!caller) return NextResponse.json({ error: "Bạn không có quyền quản trị." }, { status: 403 });

  const body = await readJson(req);

  // --- Luu khoa service_role vao bang admin_secrets (USERS3) ---
  // Thu khoa that bang cach goi Auth Admin truoc khi luu: khoa sai
  // thi bao ngay, khong luu khoa hong vao bang.
  if (String(body.action ?? "") === "saveKey") {
    const key = String(body.key ?? "").trim();
    if (!key.startsWith("eyJ") || key.length < 50)
      return NextResponse.json(
        { error: "Khóa này không giống khóa service_role (thường bắt đầu bằng eyJ và rất dài). Kiểm tra xem anh có copy nhầm khóa anon không." },
        { status: 400 },
      );
    const trial = makeService(key);
    const { error: testErr } = await trial.auth.admin.listUsers({ page: 1, perPage: 1 });
    if (testErr)
      return NextResponse.json(
        { error: "Khóa này không dùng được (" + testErr.message + "). Kiểm tra lại khóa service_role đã copy." },
        { status: 400 },
      );
    const { error: saveErr } = await userClient.from("admin_secrets").upsert({
      key: "service_role_key",
      value: key,
      updated_at: new Date().toISOString(),
    });
    if (saveErr)
      return NextResponse.json(
        { error: "Không lưu được khóa: " + saveErr.message + " — anh đã chạy file SQL 21-admin-secrets.sql chưa?" },
        { status: 500 },
      );
    return NextResponse.json({ ok: true, keySource: "db" });
  }

  const { svc } = await getService(userClient);
  if (!svc) return needService();

  if (String(body.action ?? "") === "roleCreate") {
    const name = String(body.name ?? "").trim();
    if (!name) return NextResponse.json({ error: "Chưa nhập tên vai trò." }, { status: 400 });
    const permissions = cleanPermissions(body.permissions);
    const existingRoles = await loadRoles(svc, caller.accountId);
    if (existingRoles.some((r) => r.name.trim().toLowerCase() === name.toLowerCase()))
      return NextResponse.json({ error: "Đã có vai trò trùng tên này." }, { status: 400 });
    const { data: created, error } = await svc.from("pms_roles").insert({
      account_id: caller.accountId, name, description: String(body.description ?? "").trim(),
      permissions, is_system: false,
    }).select("id, name").single();
    if (error || !created) return NextResponse.json({ error: "Không tạo được vai trò (đã chạy SQL 68 chưa?): " + (error?.message ?? "") }, { status: 500 });
    const auditWarning = await auditRoleChange(svc, caller, "role_created", created,
      `Tạo vai trò ${name} (${permissions.length} quyền)`, { permissions });
    return NextResponse.json({ ok: true, roleId: created.id, auditWarning });
  }

  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const displayName = String(body.displayName ?? "").trim();
  const isAdmin = body.isAdmin === true || String(body.role ?? "") === "admin";
  const roleId = String(body.roleId ?? "");
  const hotelIds = Array.isArray(body.hotelIds) ? body.hotelIds.map(String) : [];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return NextResponse.json({ error: "Email chưa đúng định dạng." }, { status: 400 });
  if (password.length < 6)
    return NextResponse.json({ error: "Mật khẩu phải từ 6 ký tự trở lên." }, { status: 400 });
  if (!displayName)
    return NextResponse.json({ error: "Chưa nhập tên hiển thị." }, { status: 400 });
  let chosenRole: PmsRole | null = null;
  if (!isAdmin) {
    const roles = await loadRoles(svc, caller.accountId);
    chosenRole = roles.find((r) => r.id === roleId && r.system_key !== "admin") ?? null;
    if (!chosenRole) return NextResponse.json({ error: "Chọn vai trò cho nhân viên (đã chạy SQL 68 chưa?)." }, { status: 400 });
    if (!hotelIds.length) return NextResponse.json({ error: "Chọn ít nhất một khách sạn cho nhân viên." }, { status: 400 });
    const { data: validHotels } = await svc.from("hotels").select("id").eq("account_id", caller.accountId).in("id", hotelIds);
    if ((validHotels ?? []).length !== new Set(hotelIds).size)
      return NextResponse.json({ error: "Khách sạn không thuộc tài khoản của bạn." }, { status: 403 });
  }

  const { data, error } = await svc.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: displayName },
  });
  if (error || !data.user)
    return NextResponse.json({ error: "Không tạo được tài khoản: " + (error?.message ?? "lỗi không rõ") }, { status: 400 });

  const { error: profErr } = await svc.from("user_profiles").insert({
    user_id: data.user.id,
    account_id: caller.accountId,
    role: isAdmin ? "admin" : "staff",
    display_name: displayName,
  });
  if (profErr) {
    // Tai khoan Auth da co, chi thieu ho so — admin gan vai tro sau
    // o muc "Tài khoản chưa có hồ sơ".
    return NextResponse.json(
      {
        error:
          "Tài khoản đã tạo nhưng chưa gắn hồ sơ (vai trò): " +
          profErr.message +
          " — vào mục “Tài khoản chưa có hồ sơ” để gán vai trò.",
      },
      { status: 500 },
    );
  }
  if (!isAdmin && chosenRole) {
    const { error: grantErr } = await svc.from("user_hotel_roles").insert(
      [...new Set(hotelIds)].map((hotelId) => ({
        user_id: data.user.id, account_id: caller.accountId, hotel_id: hotelId,
        role: chosenRole.system_key ?? "custom", role_id: chosenRole.id,
      })));
    if (grantErr) return NextResponse.json({ error: "Tài khoản đã tạo nhưng chưa gán được tòa/vai trò: " + grantErr.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, userId: data.user.id });
}

// PATCH — doi vai tro / khoa / mo khoa / dat lai mat khau / gan ho so.
export async function PATCH(req: Request) {
  const { userClient, token } = getUserClient(req);
  if (!userClient || !token)
    return NextResponse.json({ error: "Bạn không có quyền quản trị." }, { status: 403 });
  const caller = await getCaller(userClient, token);
  if (!caller) return NextResponse.json({ error: "Bạn không có quyền quản trị." }, { status: 403 });

  const { svc } = await getService(userClient);
  if (!svc) return needService();

  const body = await readJson(req);
  const userId = String(body.userId ?? "");
  const action = String(body.action ?? "");
  if (action === "roleUpdate" || action === "roleDelete") {
    const roleId = String(body.roleId ?? "");
    const roles = await loadRoles(svc, caller.accountId);
    const targetRole = roles.find((r) => r.id === roleId);
    if (!targetRole) return NextResponse.json({ error: "Không tìm thấy vai trò." }, { status: 404 });
    if (targetRole.system_key === "admin")
      return NextResponse.json({ error: "Vai Admin hệ thống không sửa/xóa được." }, { status: 400 });
    if (action === "roleDelete") {
      if (targetRole.is_system) return NextResponse.json({ error: "Vai mẫu không xóa được; hãy sửa quyền hoặc không gán vai này." }, { status: 400 });
      const { count } = await svc.from("user_hotel_roles").select("user_id", { count: "exact", head: true }).eq("role_id", roleId);
      if ((count ?? 0) > 0) return NextResponse.json({ error: `Vai này đang gán cho ${count} lượt tòa — đổi vai cho các người đó trước.` }, { status: 400 });
      const { error } = await svc.from("pms_roles").delete().eq("id", roleId).eq("account_id", caller.accountId);
      if (error) return NextResponse.json({ error: "Không xóa được vai trò: " + error.message }, { status: 500 });
      const auditWarning = await auditRoleChange(svc, caller, "role_deleted", targetRole,
        `Xóa vai trò ${targetRole.name}`, { permissions: targetRole.permissions });
      return NextResponse.json({ ok: true, auditWarning });
    }
    const name = String(body.name ?? "").trim();
    if (!name) return NextResponse.json({ error: "Chưa nhập tên vai trò." }, { status: 400 });
    const permissions = cleanPermissions(body.permissions);
    if (roles.some((r) => r.id !== roleId && r.name.trim().toLowerCase() === name.toLowerCase()))
      return NextResponse.json({ error: "Đã có vai trò trùng tên này." }, { status: 400 });
    const { error } = await svc.from("pms_roles").update({
      name, description: String(body.description ?? "").trim(), permissions,
      updated_at: new Date().toISOString(),
    }).eq("id", roleId).eq("account_id", caller.accountId);
    if (error) return NextResponse.json({ error: "Không sửa được vai trò: " + error.message }, { status: 500 });
    const added = permissions.filter((x) => !targetRole.permissions.includes(x));
    const removed = targetRole.permissions.filter((x) => !permissions.includes(x));
    const auditWarning = await auditRoleChange(svc, caller, "role_updated", { id: roleId, name },
      `Sửa vai trò ${targetRole.name} → ${name}: thêm ${added.length} quyền, bỏ ${removed.length} quyền`,
      { before_permissions: targetRole.permissions, after_permissions: permissions, added, removed });
    return NextResponse.json({ ok: true, auditWarning });
  }
  if (!userId) return NextResponse.json({ error: "Thiếu userId." }, { status: 400 });

  // Muc tieu phai thuoc cung tai khoan (tru tac vu 'assign' danh cho
  // tai khoan chua co ho so o bat ky dau).
  const { data: target } = await svc
    .from("user_profiles")
    .select("account_id, role, display_name")
    .eq("user_id", userId)
    .maybeSingle();

  if (action === "assign") {
    if (target) return NextResponse.json({ error: "Tài khoản này đã có hồ sơ rồi." }, { status: 400 });
    const isAdmin = body.isAdmin === true || String(body.role ?? "") === "admin";
    const displayName = String(body.displayName ?? "").trim();
    if (!displayName) return NextResponse.json({ error: "Chưa nhập tên hiển thị." }, { status: 400 });
    const roles = await loadRoles(svc, caller.accountId);
    const chosenRole = isAdmin ? null : roles.find((r) => r.id === String(body.roleId ?? "") && r.system_key !== "admin") ?? null;
    const hotelIds = Array.isArray(body.hotelIds) ? [...new Set(body.hotelIds.map(String))] : [];
    if (!isAdmin && (!chosenRole || !hotelIds.length))
      return NextResponse.json({ error: "Chọn vai trò và ít nhất một khách sạn." }, { status: 400 });
    if (!isAdmin) {
      const { data: validHotels } = await svc.from("hotels").select("id").eq("account_id", caller.accountId).in("id", hotelIds);
      if ((validHotels ?? []).length !== hotelIds.length)
        return NextResponse.json({ error: "Khách sạn không thuộc tài khoản của bạn." }, { status: 403 });
    }
    const { error } = await svc.from("user_profiles").insert({
      user_id: userId, account_id: caller.accountId,
      role: isAdmin ? "admin" : "staff", display_name: displayName,
    });
    if (error) return NextResponse.json({ error: "Không gắn được hồ sơ: " + error.message }, { status: 500 });
    if (!isAdmin && chosenRole) {
      const { error: grantErr } = await svc.from("user_hotel_roles").insert(hotelIds.map((hotelId) => ({
        user_id: userId, account_id: caller.accountId, hotel_id: hotelId,
        role: chosenRole.system_key ?? "custom", role_id: chosenRole.id,
      })));
      if (grantErr) return NextResponse.json({ error: "Đã gắn hồ sơ nhưng chưa gán được tòa: " + grantErr.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  }

  if (!target || target.account_id !== caller.accountId)
    return NextResponse.json({ error: "Tài khoản này không thuộc tài khoản của bạn." }, { status: 403 });

  // PROPPERM1-20261221: luu toan bo gan toa cua 1 nguoi (thay the).
  if (action === "hotelRoles") {
    if (target.role === "admin")
      return NextResponse.json({ error: "Admin toàn hệ vào được mọi khách sạn — không cần gán từng tòa." }, { status: 400 });
    const grants = (body.grants ?? {}) as Record<string, string>;
    const { data: hotelRows } = await svc
      .from("hotels").select("id, name").eq("account_id", caller.accountId);
    const valid = new Map((hotelRows ?? []).map((h) => [String(h.id), String(h.name)]));
    const roles = await loadRoles(svc, caller.accountId);
    const roleById = new Map(roles.map((r) => [r.id, r]));
    const rows: { user_id: string; account_id: string; hotel_id: string; role: string; role_id: string; updated_at: string }[] = [];
    for (const [hotelId, grantRole] of Object.entries(grants)) {
      if (!valid.has(hotelId))
        return NextResponse.json({ error: "Khách sạn không thuộc tài khoản của bạn." }, { status: 403 });
      const chosen = roleById.get(grantRole);
      if (!chosen || chosen.system_key === "admin")
        return NextResponse.json({ error: "Vai trò theo tòa không hợp lệ (đã chạy SQL 68 chưa?)." }, { status: 400 });
      rows.push({ user_id: userId, account_id: caller.accountId, hotel_id: hotelId, role: chosen.system_key ?? "custom", role_id: chosen.id, updated_at: new Date().toISOString() });
    }
    const { data: before } = await svc
      .from("user_hotel_roles").select("hotel_id, role, role_id").eq("user_id", userId);
    if (rows.length > 0) {
      const { error: insErr } = await svc.from("user_hotel_roles").upsert(rows, { onConflict: "user_id,hotel_id" });
      if (insErr)
        return NextResponse.json({ error: "Không lưu được phân quyền (đã chạy SQL 68 chưa?): " + insErr.message }, { status: 500 });
    }
    const removedHotels = (before ?? []).map((b) => String(b.hotel_id)).filter((id) => !rows.some((r) => r.hotel_id === id));
    if (removedHotels.length > 0) {
      const { error: delErr } = await svc.from("user_hotel_roles").delete().eq("user_id", userId).in("hotel_id", removedHotels);
      if (delErr)
        return NextResponse.json({ error: "Đã cập nhật vai mới nhưng chưa thu hồi được tòa cũ: " + delErr.message }, { status: 500 });
    }
    // PROPPERM2-20261221: nhat ky ghi THEO TUNG TOA bi doi (them / thu hoi /
    // doi vai tro) vao dung nhat ky cua toa do — ban truoc chi ghi 1 dong
    // vao toa dau tien nen mo Nhat ky toa khac khong thay, lai thieu ten
    // nguoi lam va loi ghi bi nuot im lang. Khong doi gi thi khong ghi.
    // Loi ghi nhat ky khong chan luu quyen nhung bao lai cho trang hien.
    const beforeMap = new Map((before ?? []).map((b) => [String(b.hotel_id), String(b.role_id ?? b.role)]));
    const afterMap = new Map(rows.map((r) => [r.hotel_id, r.role_id]));
    const changedHotels = Array.from(new Set([...beforeMap.keys(), ...afterMap.keys()]))
      .filter((hotelId) => beforeMap.get(hotelId) !== afterMap.get(hotelId));
    let auditWarning: string | undefined;
    if (changedHotels.length > 0) {
      const targetName = (target.display_name as string | null) || userId;
      const roleLabel = (r: string | undefined) =>
        r ? (roleById.get(r)?.name ?? ROLE_LABEL[r] ?? r) : "không được gán";
      const entries = changedHotels.map((hotelId) => ({
        hotel_id: hotelId,
        account_id: caller.accountId,
        user_id: caller.userId,
        actor_name: caller.actorName,
        action: "hotel_roles_updated",
        entity_type: "hotel",
        entity_id: hotelId,
        summary: `Đổi phân quyền tòa ${valid.get(hotelId) ?? hotelId} cho ${targetName}: ${roleLabel(beforeMap.get(hotelId))} → ${roleLabel(afterMap.get(hotelId))}`,
        details: {
          target_user_id: userId,
          target_name: targetName,
          before_role: beforeMap.get(hotelId) ?? null,
          after_role: afterMap.get(hotelId) ?? null,
        },
      }));
      const { error: auditErr } = await svc.from("audit_logs").insert(entries);
      if (auditErr)
        auditWarning = "Đã lưu phân quyền nhưng chưa ghi được nhật ký thao tác: " + auditErr.message;
    }
    return NextResponse.json({ ok: true, changed: changedHotels.length, auditWarning });
  }

  if (action === "role") {
    const role = body.isAdmin === true || String(body.role ?? "") === "admin" ? "admin" : "staff";
    if (userId === caller.userId && role !== "admin")
      return NextResponse.json({ error: "Không tự hạ vai trò của chính mình — nhờ một admin khác làm." }, { status: 400 });
    if (target.role === "admin" && role !== "admin" && (await adminCount(svc, caller.accountId)) <= 1)
      return NextResponse.json(
        { error: "Đây là admin duy nhất của tài khoản — tạo thêm một admin khác trước rồi mới hạ vai trò người này." },
        { status: 400 },
      );
    const { error } = await svc.from("user_profiles").update({ role }).eq("user_id", userId);
    if (error) return NextResponse.json({ error: "Không đổi được vai trò: " + error.message }, { status: 500 });
    // Ha Admin xuong nhan vien ma chua co gan toa: gan FO moi toa de
    // khong khoa dot ngot; Admin thu hep lai o muc phan quyen tung toa.
    if (role === "staff") {
      const { count } = await svc.from("user_hotel_roles").select("hotel_id", { count: "exact", head: true }).eq("user_id", userId);
      if ((count ?? 0) === 0) {
        const roles = await loadRoles(svc, caller.accountId);
        const fo = roles.find((r) => r.system_key === "fo");
        const { data: hotels } = await svc.from("hotels").select("id").eq("account_id", caller.accountId);
        if (fo && hotels?.length) await svc.from("user_hotel_roles").insert(hotels.map((h) => ({
          user_id: userId, account_id: caller.accountId, hotel_id: h.id, role: "fo", role_id: fo.id,
        })));
      }
    }
    return NextResponse.json({ ok: true });
  }

  if (action === "displayName") {
    const displayName = String(body.displayName ?? "").trim();
    if (!displayName) return NextResponse.json({ error: "Tên hiển thị không được để trống." }, { status: 400 });
    const { error } = await svc.from("user_profiles").update({ display_name: displayName }).eq("user_id", userId);
    if (error) return NextResponse.json({ error: "Không đổi được tên: " + error.message }, { status: 500 });
    // Dong bo ten hien thi vao ho so Auth de Supabase Dashboard thay dung.
    await svc.auth.admin.updateUserById(userId, { user_metadata: { display_name: displayName } });
    return NextResponse.json({ ok: true });
  }

  if (action === "lock" || action === "unlock") {
    if (userId === caller.userId)
      return NextResponse.json({ error: "Không tự khóa chính mình." }, { status: 400 });
    if (action === "lock" && target.role === "admin" && (await adminCount(svc, caller.accountId)) <= 1)
      return NextResponse.json({ error: "Đây là admin duy nhất của tài khoản — tạo thêm một admin khác trước rồi mới khóa người này." }, { status: 400 });
    const { error } = await svc.auth.admin.updateUserById(userId, {
      ban_duration: action === "lock" ? "87600h" : "none",
    });
    if (error) return NextResponse.json({ error: "Không đổi được trạng thái khóa: " + error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (action === "password") {
    const password = String(body.password ?? "");
    if (password.length < 6)
      return NextResponse.json({ error: "Mật khẩu phải từ 6 ký tự trở lên." }, { status: 400 });
    const { error } = await svc.auth.admin.updateUserById(userId, { password });
    if (error) return NextResponse.json({ error: "Không đổi được mật khẩu: " + error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Hành động không hợp lệ." }, { status: 400 });
}

// DELETE — xoa han tai khoan (Auth + ho so tu xoa theo ON DELETE
// CASCADE). Chan: tu xoa chinh minh; xoa admin duy nhat.
export async function DELETE(req: Request) {
  const { userClient, token } = getUserClient(req);
  if (!userClient || !token)
    return NextResponse.json({ error: "Bạn không có quyền quản trị." }, { status: 403 });
  const caller = await getCaller(userClient, token);
  if (!caller) return NextResponse.json({ error: "Bạn không có quyền quản trị." }, { status: 403 });

  const { svc } = await getService(userClient);
  if (!svc) return needService();

  const body = await readJson(req);
  const userId = String(body.userId ?? "");
  if (!userId) return NextResponse.json({ error: "Thiếu userId." }, { status: 400 });
  if (userId === caller.userId)
    return NextResponse.json({ error: "Không tự xóa chính mình." }, { status: 400 });

  const { data: target } = await svc
    .from("user_profiles")
    .select("account_id, role")
    .eq("user_id", userId)
    .maybeSingle();
  if (!target || target.account_id !== caller.accountId)
    return NextResponse.json({ error: "Tài khoản này không thuộc tài khoản của bạn." }, { status: 403 });
  if (target.role === "admin" && (await adminCount(svc, caller.accountId)) <= 1)
    return NextResponse.json(
      { error: "Đây là admin duy nhất của tài khoản — tạo thêm một admin khác trước rồi mới xóa người này." },
      { status: 400 },
    );

  const { error } = await svc.auth.admin.deleteUser(userId);
  if (error) return NextResponse.json({ error: "Không xóa được tài khoản: " + error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
