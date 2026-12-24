"use client";
// AUDIT1262-20261224 — cache quyen theo phien tab + doc session local + truy van song song, het loading lap lai.
// AUDIT1261-20261224 — loi/timeout doc quyen khong con thanh staff/none gia; trang thai loi rieng + thu lai.
// AUDIT1258-20261224 — chainHotelIds: toa duoc xem Bao cao chuoi (Admin moi toa; nguoi khac chi toa co vai chua reports.chain).
// AUDIT1257-20261223 — permissionsForHotel dung chung: admin/grant/legacy FO, de cua vao khong tu suy quyen rieng.
// AUDIT1256-20261223 — vai + quyen hieu luc theo tung toa.
// Admin toan he toan quyen; nguoi khac theo vai duoc gan o toa do.
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { ADMIN_ONLY_PERMISSIONS, ALL_PERMISSIONS, templatePermissions, systemRoleName, type PermissionKey } from "./permissions";

export type UserRole = "admin" | "staff";
let cached: UserRole | null = null;
let cachedFor: string | null = null;
let inflight: Promise<UserRole> | null = null;
const ACCESS_TIMEOUT_MS = 10000;
async function withTimeout<T>(work: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(work),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("access-timeout")), ACCESS_TIMEOUT_MS); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}
async function retryOnce<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch { return work(); }
}
const ACCESS_CACHE_KEY = "pms-hotel-access-v1";
function readAccessCache(): { userId: string; access: HotelAccess } | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.sessionStorage.getItem(ACCESS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { userId?: string; access?: HotelAccess };
    return parsed.userId && parsed.access ? { userId: parsed.userId, access: parsed.access } : null;
  } catch { return null; }
}
function writeAccessCache(userId: string, access: HotelAccess) {
  try { window.sessionStorage.setItem(ACCESS_CACHE_KEY, JSON.stringify({ userId, access })); } catch { /* cache la toi uu, khong phai khoa bao mat */ }
}
function clearAccessCacheStorage() {
  try { window.sessionStorage.removeItem(ACCESS_CACHE_KEY); } catch { /* bo qua */ }
}
async function currentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

export function fetchCurrentRole(): Promise<UserRole> {
  if (inflight) return inflight;
  inflight = (async () => {
    const userId = await currentUserId();
    if (!userId) { cached = null; cachedFor = null; return "staff" as UserRole; }
    if (cached && cachedFor === userId) return cached;
    const stored = readAccessCache();
    if (stored?.userId === userId) { cached = stored.access.globalRole; cachedFor = userId; return cached; }
    const { data: profile, error: profileError } = await retryOnce(() => withTimeout(
      supabase.from("user_profiles").select("role").eq("user_id", userId).maybeSingle()));
    if (profileError) throw profileError;
    const role: UserRole = profile?.role === "admin" ? "admin" : "staff";
    cached = role; cachedFor = userId;
    return role;
  })();
  inflight.then(() => { inflight = null; }, () => { inflight = null; });
  return inflight;
}

export function useCurrentRole(): UserRole | null {
  const [role, setRole] = useState<UserRole | null>(() => cached ?? readAccessCache()?.access.globalRole ?? null);
  useEffect(() => {
    let on = true;
    fetchCurrentRole().then((r) => { if (on) setRole(r); }).catch(() => { if (on) setRole(null); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        cached = null; cachedFor = null; inflight = null; accessCache = null; accessFor = null; clearAccessCacheStorage();
        fetchCurrentRole().then((r) => { if (on) setRole(r); }).catch(() => { if (on) setRole(null); });
      }
    });
    return () => { on = false; subscription.unsubscribe(); };
  }, []);
  return role;
}

export type HotelGrant = {
  roleKey: string;
  roleId: string | null;
  roleName: string;
  permissions: PermissionKey[];
};
export type HotelAccess = {
  globalRole: UserRole;
  hotelRoles: Record<string, string>;
  grants: Record<string, HotelGrant>;
  migrated: boolean;
  error?: string;
};
let accessCache: HotelAccess | null = null;
let accessFor: string | null = null;
let accessRefreshAt = 0;

async function fetchHotelAccessInner(force = false): Promise<HotelAccess> {
  const userId = await currentUserId();
  if (!userId) return { globalRole: "staff", hotelRoles: {}, grants: {}, migrated: true };
  if (!force && accessCache && accessFor === userId) return accessCache;
  const stored = !force ? readAccessCache() : null;
  if (stored?.userId === userId) {
    accessCache = stored.access; accessFor = userId;
    cached = stored.access.globalRole; cachedFor = userId;
    // Lam moi nen de quyen vua doi duoc cap nhat, nhung khong bat giao dien cho.
    if (Date.now() - accessRefreshAt > 30000) { accessRefreshAt = Date.now(); void fetchHotelAccessInner(true).catch(() => undefined); }
    return accessCache;
  }
  const [globalRole, grantsResult] = await Promise.all([
    fetchCurrentRole(),
    retryOnce(() => withTimeout(supabase.from("user_hotel_roles").select("hotel_id, role, role_id").eq("user_id", userId))),
  ]);

  // SQL 68 them role_id; chua chay thi doc cot cu va dung vai mau.
  let rows: Record<string, unknown>[] | null = null;
  let migrated = true;
  const withRoleId = grantsResult;
  if (withRoleId.error) {
    migrated = false;
    const legacy = await retryOnce(() => withTimeout(
      supabase.from("user_hotel_roles").select("hotel_id, role").eq("user_id", userId)));
    if (legacy.error) throw legacy.error;
    rows = (legacy.data ?? []) as Record<string, unknown>[];
  } else rows = (withRoleId.data ?? []) as Record<string, unknown>[];

  const roleIds = [...new Set(rows.map((r) => r.role_id).filter(Boolean).map(String))];
  const roleRows = new Map<string, Record<string, unknown>>();
  if (roleIds.length) {
    const { data: roles, error: rolesError } = await retryOnce(() => withTimeout(
      supabase.from("pms_roles").select("id, system_key, name, permissions").in("id", roleIds)));
    if (rolesError) throw rolesError;
    for (const r of roles ?? []) roleRows.set(String(r.id), r as Record<string, unknown>);
  }
  const hotelRoles: Record<string, string> = {};
  const grants: Record<string, HotelGrant> = {};
  for (const r of rows) {
    const hotelId = String(r.hotel_id);
    const legacyKey = String(r.role ?? "staff");
    const roleId = r.role_id ? String(r.role_id) : null;
    const roleRow = roleId ? roleRows.get(roleId) : undefined;
    const roleKey = String(roleRow?.system_key ?? legacyKey);
    const permissions = (Array.isArray(roleRow?.permissions)
      ? (roleRow.permissions as string[]).filter((p): p is PermissionKey => (ALL_PERMISSIONS as string[]).includes(p))
      : templatePermissions(roleKey))
      .filter((p) => !(ADMIN_ONLY_PERMISSIONS as string[]).includes(p));
    hotelRoles[hotelId] = roleKey;
    grants[hotelId] = {
      roleKey, roleId,
      roleName: String(roleRow?.name ?? systemRoleName(roleKey)),
      permissions,
    };
  }
  accessCache = { globalRole, hotelRoles, grants, migrated };
  accessFor = userId;
  writeAccessCache(userId, accessCache);
  return accessCache;
}

let accessInflight: Promise<HotelAccess> | null = null;
export function fetchHotelAccess(force = false): Promise<HotelAccess> {
  if (!force && accessInflight) return accessInflight;
  const work = fetchHotelAccessInner(force).catch((): HotelAccess => ({
    globalRole: "staff", hotelRoles: {}, grants: {}, migrated: true,
    error: "Chưa đọc được quyền truy cập. Kiểm tra mạng rồi thử lại.",
  }));
  if (!force) {
    accessInflight = work;
    work.then(() => { if (accessInflight === work) accessInflight = null; });
  }
  return work;
}
export function clearHotelAccessCache() { accessCache = null; accessFor = null; accessInflight = null; clearAccessCacheStorage(); }

// AUDIT1257-20261223: quyen hieu luc o 1 toa tu 1 lan fetchHotelAccess —
// dung chung cho cua vao sau dang nhap, danh sach khach san, doi khach san.
// Chua chay SQL 62/68 (!migrated): giu quyen FO cu nhu useHotelPermissions.
export function permissionsForHotel(access: HotelAccess, hotelId: string): PermissionKey[] {
  if (access.globalRole === "admin") return ALL_PERMISSIONS;
  return access.grants[hotelId]?.permissions ?? (!access.migrated ? templatePermissions("fo") : []);
}

// AUDIT1258-20261224: danh sach toa hien o /chain. Admin thay moi toa
// da tao; Quan ly toa/nguoi khac chi thay toa duoc gan vai co
// reports.chain (vai mau khong co quyen nay — phai cap rieng).
// Chua chay SQL 68 (!migrated): chi Admin, khong mo theo quyen FO cu.
export function chainHotelIds(access: HotelAccess, hotelIds: string[]): string[] {
  if (access.globalRole === "admin") return [...hotelIds];
  if (!access.migrated) return [];
  return hotelIds.filter((id) => access.grants[id]?.permissions.includes("reports.chain"));
}
export function hasChainAccess(access: HotelAccess | null): boolean {
  if (!access) return false;
  if (access.globalRole === "admin") return true;
  return access.migrated && Object.values(access.grants).some((g) => g.permissions.includes("reports.chain"));
}

export function useHotelRole(hotelId: string | undefined): UserRole | "none" | null {
  const access = useHotelAccess(hotelId);
  if (!hotelId || !access || access.error) return null;
  if (access.globalRole === "admin") return "admin";
  return access.grants[hotelId] || !access.migrated ? "staff" : "none";
}

export function useHotelAccess(hotelId: string | undefined): HotelAccess | null {
  const [state, setState] = useState<HotelAccess | null>(() => accessCache ?? readAccessCache()?.access ?? null);
  useEffect(() => {
    let on = true;
    if (!hotelId) { setState(accessCache); return; }
    fetchHotelAccess().then((a) => { if (on) setState(a); }).catch(() => undefined);
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        accessCache = null; accessFor = null; clearAccessCacheStorage();
        fetchHotelAccess(true).then((a) => { if (on) setState(a); }).catch(() => undefined);
      }
    });
    return () => { on = false; subscription.unsubscribe(); };
  }, [hotelId]);
  return state;
}

export type HotelPermissions = {
  loading: boolean;
  error: string;
  isAdmin: boolean;
  roleKey: string;
  roleName: string;
  permissions: PermissionKey[];
  can: (permission: PermissionKey) => boolean;
  canAny: (...permissions: PermissionKey[]) => boolean;
};

export function useHotelPermissions(hotelId: string | undefined): HotelPermissions {
  const access = useHotelAccess(hotelId);
  const isAdmin = access?.globalRole === "admin";
  const grant = hotelId ? access?.grants[hotelId] : undefined;
  // Chua chay SQL 62/68: giu quyen FO cu de khong khoa dot ngot;
  // database cu van la khoa that cho den khi chay SQL 68.
  const permissions = access && hotelId ? permissionsForHotel(access, hotelId) : isAdmin ? ALL_PERMISSIONS : [];
  const set = new Set<string>(permissions);
  return {
    loading: !access,
    error: access?.error ?? "",
    isAdmin: !!isAdmin,
    roleKey: isAdmin ? "admin" : grant?.roleKey ?? "",
    roleName: isAdmin ? "Admin" : grant?.roleName ?? "",
    permissions,
    can: (p) => !!isAdmin || set.has(p),
    canAny: (...ps) => !!isAdmin || ps.some((p) => set.has(p)),
  };
}

export async function fetchHotelPermissions(hotelId: string): Promise<Set<PermissionKey>> {
  const access = await fetchHotelAccess();
  if (access.globalRole === "admin") return new Set(ALL_PERMISSIONS);
  return new Set(access.grants[hotelId]?.permissions ?? []);
}
