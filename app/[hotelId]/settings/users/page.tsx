"use client";
// AUDIT1256-20261223 — Roles tuy chinh kieu Cloudbeds + gan vai theo toa.
// PROPPERM2-20261221 — bao ro neu luu quyen xong ma ghi nhat ky loi.
// PROPPERM1-20261221 — muc Phan quyen tung toa (gan nguoi dung - toa - vai tro).
// USERS4 — app/[hotelId]/settings/users/page.tsx (Nguoi dung, chi Admin)
// Tieu de gon lai; form them chi hien khi bam nut Them (mac dinh an).
// 2 tab Nguoi dung | Vai tro; khoa service_role nhap ngay tren trang, luu vao bang admin_secrets (SQL 21).

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { IconBan, IconCheckCircle, IconEdit, IconPlus, IconTrash, IconUser } from "@/components/icons";
import { PERMISSION_GROUPS, ADMIN_ONLY_PERMISSIONS, type PermissionKey } from "@/lib/permissions";
import { clearHotelAccessCache } from "@/lib/current-role";

const inputCls =
  "rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary";

type RoleRow = { id: string; system_key: string | null; name: string; description: string; permissions: string[]; is_system: boolean };

type UserRow = {
  userId: string;
  email: string;
  displayName: string;
  role: string;
  roleLabel: string;
  banned: boolean;
  createdAt: string;
  lastSignInAt: string | null;
};

type UnassignedRow = { userId: string; email: string; createdAt: string };

const fmtDateTime = (iso: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

async function api(path: string, init?: RequestInit) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const token = session?.access_token;
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...((init?.headers as Record<string, string>) ?? {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Lỗi ${res.status}`);
  return json;
}

export default function UsersPage() {
  const params = useParams();
  const hotelId = String(params.hotelId ?? "");
  const [tab, setTab] = useState<"users" | "roles">("users");
  const [users, setUsers] = useState<UserRow[]>([]);
  const [unassigned, setUnassigned] = useState<UnassignedRow[]>([]);
  const [me, setMe] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
// Hop xac nhan dung chung (thay cho confirm() cua trinh duyet).
  const [confirmReq, setConfirmReq] = useState<{ message: string; confirmLabel: string; resolve: (ok: boolean) => void } | null>(null);
  function askConfirm(message: string, confirmLabel = "Xác nhận") {
    return new Promise<boolean>((resolve) => setConfirmReq({ message, confirmLabel, resolve }));
  }
  const [userQuery, setUserQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  // Trang thai cai dat khoa service_role (route tra ve).
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [needsSql, setNeedsSql] = useState(false);
  const [keyInvalid, setKeyInvalid] = useState(false);
  const [keySource, setKeySource] = useState<string | null>(null);
  // Form dan khoa (dung ca khi chua cai dat va khi Doi khoa).
  const [keyInput, setKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [keyOk, setKeyOk] = useState(false);
  const [showKeyForm, setShowKeyForm] = useState(false);

  // Sua ten hien thi (mo form inline o dung dong do).
  const [editId, setEditId] = useState("");
  const [editName, setEditName] = useState("");

  // Form tao tai khoan moi.
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [newRoleId, setNewRoleId] = useState("");
  const [newHotelIds, setNewHotelIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);

  // Doi mat khau cho 1 nguoi (mo form inline o dung dong do).
  const [resetId, setResetId] = useState("");
  const [newPassword, setNewPassword] = useState("");

  // Gan vai tro cho tai khoan chua co ho so.
  const [assignName, setAssignName] = useState<Record<string, string>>({});
  const [assignRole, setAssignRole] = useState<Record<string, string>>({});
  // PROPPERM1-20261221: gan toa cho tung nguoi (ban nhap sua tai cho).
  const { showToast } = useToast();
  const [hotels, setHotels] = useState<{ id: string; name: string }[]>([]);
  const [hotelRoles, setHotelRoles] = useState<Record<string, Record<string, string>>>({});
  const [proppermReady, setProppermReady] = useState(true);
  const [grantDraft, setGrantDraft] = useState<Record<string, Record<string, string>>>({});
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [rolesReady, setRolesReady] = useState(false);
  const [roleQuery, setRoleQuery] = useState("");
  const [roleEditor, setRoleEditor] = useState<null | { id: string | null; name: string; description: string; permissions: string[]; systemKey: string | null; isSystem: boolean }>(null);
  const [permQuery, setPermQuery] = useState("");
  const [permFilter, setPermFilter] = useState<"all" | "selected" | "unselected">("all");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [savingRole, setSavingRole] = useState(false);
  const [assignHotels, setAssignHotels] = useState<Record<string, string[]>>({});

  async function load() {
    clearHotelAccessCache();
    setError("");
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      setMe(user?.id ?? "");
      const json = await api("/api/admin/users");
      setUsers(json.users ?? []);
      setUnassigned(json.unassigned ?? []);
      setSetupNeeded(!!json.setupNeeded);
      setNeedsSql(!!json.needsSql);
      setKeyInvalid(!!json.keyInvalid);
      setKeySource(json.keySource ?? null);
      setHotels(json.hotels ?? []);
      setHotelRoles(json.hotelRoles ?? {});
      setGrantDraft(json.hotelRoles ?? {});
      setProppermReady(json.proppermReady !== false);
      const loadedRoles = (json.roles ?? []) as RoleRow[];
      setRoles(loadedRoles);
      setRolesReady(json.rolesReady === true);
      setNewRoleId((cur) => loadedRoles.some((r) => r.id === cur) ? cur : loadedRoles.find((r) => r.system_key === "fo")?.id ?? "");
      setNewHotelIds((cur) => cur.length ? cur : (json.hotels ?? []).some((h: {id:string}) => h.id === hotelId) ? [hotelId] : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không tải được danh sách.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveKey() {
    if (!keyInput.trim()) return;
    setKeyError("");
    setKeyOk(false);
    setSavingKey(true);
    try {
      await api("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ action: "saveKey", key: keyInput.trim() }),
      });
      setKeyInput("");
      setKeyOk(true);
      setShowKeyForm(false);
      await load();
    } catch (e) {
      setKeyError(e instanceof Error ? e.message : "Không lưu được khóa.");
    } finally {
      setSavingKey(false);
    }
  }

  async function createUser() {
    if (!email.trim() || !password || !displayName.trim()) return setError("Nhập đủ email, mật khẩu và tên hiển thị.");
    if (!isAdmin && (!newRoleId || newHotelIds.length === 0)) return setError("Chọn vai trò và ít nhất một khách sạn cho nhân viên.");
    setError("");
    setCreating(true);
    try {
      await api("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password, displayName: displayName.trim(), isAdmin, roleId: newRoleId, hotelIds: newHotelIds }),
      });
      setEmail("");
      setPassword("");
      setDisplayName("");
      setIsAdmin(false);
      await load();
      setShowAddForm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không tạo được tài khoản.");
    } finally {
      setCreating(false);
    }
  }

  async function patchUser(userId: string, body: Record<string, unknown>, confirmText?: string) {
    if (confirmText && !(await askConfirm(confirmText))) return;
    setError("");
    setBusy(userId + JSON.stringify(body.action));
    try {
      await api("/api/admin/users", { method: "PATCH", body: JSON.stringify({ userId, ...body }) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không thực hiện được.");
    } finally {
      setBusy("");
    }
  }

  async function saveGrants(u: UserRow) {
    setError("");
    setBusy("grants-" + u.userId);
    try {
      const result = await api("/api/admin/users", {
        method: "PATCH",
        body: JSON.stringify({ userId: u.userId, action: "hotelRoles", grants: grantDraft[u.userId] ?? {} }),
      });
      showToast(`Đã lưu phân quyền tòa cho ${u.displayName || u.email}.`, "success");
      // PROPPERM2-20261221: luu quyen thanh cong nhung nhat ky loi thi bao
      // ro, khong de mat dau vet ma khong ai biet.
      if (result?.auditWarning) showToast(String(result.auditWarning), "error");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không lưu được phân quyền.");
    } finally {
      setBusy("");
    }
  }

  async function saveRole() {
    if (!roleEditor) return;
    if (!roleEditor.name.trim()) return setError("Nhập tên vai trò.");
    setError(""); setSavingRole(true);
    try {
      const result = roleEditor.id
        ? await api("/api/admin/users", { method: "PATCH", body: JSON.stringify({ action: "roleUpdate", roleId: roleEditor.id, name: roleEditor.name.trim(), description: roleEditor.description.trim(), permissions: roleEditor.permissions }) })
        : await api("/api/admin/users", { method: "POST", body: JSON.stringify({ action: "roleCreate", name: roleEditor.name.trim(), description: roleEditor.description.trim(), permissions: roleEditor.permissions }) });
      showToast(roleEditor.id ? `Đã sửa vai trò ${roleEditor.name}.` : `Đã tạo vai trò ${roleEditor.name}.`, "success");
      if (result?.auditWarning) showToast(String(result.auditWarning), "error");
      setRoleEditor(null);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Không lưu được vai trò."); }
    finally { setSavingRole(false); }
  }
  async function deleteRole(r: RoleRow) {
    if (!(await askConfirm(`Xóa vai trò ${r.name}? Chỉ xóa được khi không còn ai đang dùng vai này.`, "Xóa vai trò"))) return;
    setError(""); setBusy("role-" + r.id);
    try {
      const result = await api("/api/admin/users", { method: "PATCH", body: JSON.stringify({ action: "roleDelete", roleId: r.id }) });
      showToast(`Đã xóa vai trò ${r.name}.`, "success");
      if (result?.auditWarning) showToast(String(result.auditWarning), "error");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Không xóa được vai trò."); }
    finally { setBusy(""); }
  }
  function togglePermission(key: PermissionKey, checked: boolean) {
    setRoleEditor((cur) => cur ? { ...cur, permissions: checked ? [...new Set([...cur.permissions, key])] : cur.permissions.filter((x) => x !== key) } : cur);
  }
  function toggleGroup(keys: PermissionKey[], checked: boolean) {
    setRoleEditor((cur) => {
      if (!cur) return cur;
      const usable = keys.filter((k) => !(ADMIN_ONLY_PERMISSIONS as string[]).includes(k));
      return { ...cur, permissions: checked ? [...new Set([...cur.permissions, ...usable])] : cur.permissions.filter((x) => !usable.includes(x as PermissionKey)) };
    });
  }

  async function deleteUser(u: UserRow) {
    if (!(await askConfirm(`Xóa hẳn tài khoản ${u.email} (${u.displayName || "chưa đặt tên"})? Người này sẽ không đăng nhập được nữa và hành động này không hoàn tác được.`, "Xoá tài khoản"))) return;
    setError("");
    setBusy("del-" + u.userId);
    try {
      await api("/api/admin/users", { method: "DELETE", body: JSON.stringify({ userId: u.userId }) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không xóa được tài khoản.");
    } finally {
      setBusy("");
    }
  }

  const activeCount = users.filter((u) => !u.banned).length;
  const lockedCount = users.filter((u) => u.banned).length;

  const shownUsers = users.filter((u) => {
    const q = userQuery.trim().toLowerCase();
    if (q && !u.email.toLowerCase().includes(q) && !(u.displayName ?? "").toLowerCase().includes(q)) return false;
    if (roleFilter === "admin" && u.role !== "admin") return false;
    if (roleFilter === "staff" && u.role === "admin") return false;
    if (!["all", "admin", "staff"].includes(roleFilter)
      && !Object.values(hotelRoles[u.userId] ?? {}).includes(roleFilter)) return false;
    if (statusFilter === "active" && u.banned) return false;
    if (statusFilter === "locked" && !u.banned) return false;
    return true;
  });

  // Form dan khoa service_role (dung chung cho the cai dat va Doi khoa).
  function keyFormJsx() {
    return (
      <div>
        <p className="mt-1">
          Vào Supabase Dashboard → Project Settings → API → copy khóa <b>service_role</b> (dãy dài bắt đầu bằng eyJ — đừng
          lấy nhầm khóa anon). Dán vào ô dưới rồi bấm Lưu khóa. Hệ thống thử khóa ngay trước khi lưu — khóa sai sẽ báo luôn.
        </p>
        <div className="mt-2 flex gap-2">
          <input
            type={showKey ? "text" : "password"}
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="Dán khóa service_role vào đây"
            className={`${inputCls} block flex-1 bg-surface`}
          />
          <button type="button" onClick={() => setShowKey((v) => !v)} className="cb-btn-ghost shrink-0 px-3 text-sm">
            {showKey ? "Ẩn" : "Hiện"}
          </button>
        </div>
        {keyError && <p className="mt-2 text-danger">{keyError}</p>}
        {keyOk && <p className="mt-2 font-medium text-success">✓ Đã bật quản lý người dùng — danh sách tải lại bên dưới.</p>}
        <button
          onClick={saveKey}
          disabled={savingKey || !keyInput.trim()}
          className="cb-btn-primary mt-2 px-5 py-2.5 text-sm disabled:opacity-50"
        >
          {savingKey ? "Đang kiểm tra khóa..." : "Lưu khóa & bật quản lý người dùng"}
        </button>
        <p className="mt-2 text-xs">
          Khóa chỉ lưu trong cơ sở dữ liệu, chỉ Admin đọc được, không bao giờ hiện lại trên giao diện. Nếu anh đã thêm khóa vào
          .env.local thì không cần làm bước này (khóa trong file được ưu tiên).
        </p>
      </div>
    );
  }

  const tabCls = (t: "users" | "roles") =>
    `px-4 py-2 text-sm font-semibold ${tab === t ? "border-b-2 border-primary text-primary" : "text-muted hover:text-ink"}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href={`/${hotelId}/settings`} className="text-sm font-medium text-primary hover:underline">
            ← Về Cài đặt
          </Link>
          <h1 className="mt-0.5 text-xl font-bold text-ink">Người dùng</h1>
          <p className="text-sm text-muted">Admin toàn quyền mọi tòa. Nhân viên được gán một vai trò riêng cho từng khách sạn; vai trò quyết định họ được làm gì, khách sạn quyết định họ làm ở đâu.</p>
        </div>
        {tab === "users" && !setupNeeded && (
          <button onClick={() => setShowAddForm((v) => !v)} className="cb-btn-primary shrink-0 px-4 py-2 text-sm">
            {showAddForm ? "✕ Đóng" : "＋ Thêm người dùng"}
          </button>
        )}
        {tab === "roles" && !setupNeeded && rolesReady && (
          <button onClick={() => { setRoleEditor({ id: null, name: "", description: "", permissions: [], systemKey: null, isSystem: false }); setPermQuery(""); setPermFilter("all"); }} className="cb-btn-primary shrink-0 px-4 py-2 text-sm">
            ＋ Thêm vai trò
          </button>
        )}
      </div>

      {/* ---------- the cai dat khoa (thay o loi do cu) ---------- */}
      {setupNeeded && (
        <div className="rounded-xl border border-line bg-warning-soft p-5 text-sm text-ink">
          <b className="text-base text-ink">Chưa bật được quản lý người dùng.</b>
          {keyInvalid ? (
            <p className="mt-1">
              Khóa đã lưu không dùng được nữa (có thể khóa đã đổi bên Supabase) — dán khóa mới vào ô dưới.
            </p>
          ) : (
            <p className="mt-1">
              Trang này cần 1 khóa service_role để tạo/khóa tài khoản. Làm theo 2 bước sau, xong dùng được ngay — không cần sửa
              file, không cần khởi động lại.
            </p>
          )}
          {needsSql && (
            <div className="mt-3">
              <b>Bước 1 — chạy file SQL (1 lần duy nhất).</b>
              <p className="mt-1">
                Mở Supabase Dashboard → SQL Editor, dán nội dung file <code>supabase/21-admin-secrets.sql</code> rồi bấm Run.
                File này tạo 1 bảng nhỏ chỉ Admin đọc được, để lưu khóa.
              </p>
              <button onClick={load} className="cb-btn-primary mt-2 px-4 py-2 text-sm">
                Đã chạy SQL — kiểm tra lại
              </button>
            </div>
          )}
          {!needsSql && (
            <div className="mt-3">
              <b>Bước 2 — dán khóa service_role.</b>
              {keyFormJsx()}
            </div>
          )}
        </div>
      )}

      {/* ---------- khoa da cau hinh bang bang (doi khoa) ---------- */}
      {!setupNeeded && keySource === "db" && (
        <div className="rounded-xl bg-[var(--nui-bg)] p-4 text-sm text-muted">
          <span className="font-medium text-success">✓ Khóa quản lý đã cấu hình</span> (lưu trong cơ sở dữ liệu, chỉ
          Admin đọc được).{" "}
          <button onClick={() => setShowKeyForm((v) => !v)} className="font-medium text-primary hover:underline">
            {showKeyForm ? "Ẩn form đổi khóa" : "Đổi khóa"}
          </button>
          {showKeyForm && <div className="mt-3 text-ink">{keyFormJsx()}</div>}
        </div>
      )}

      {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

      {/* ---------- tab Nguoi dung / Vai tro ---------- */}
      <div className="flex gap-1 border-b border-line">
        <button onClick={() => setTab("users")} className={tabCls("users")}>
          Người dùng
        </button>
        <button onClick={() => setTab("roles")} className={tabCls("roles")}>
          Vai trò
        </button>
      </div>

      {tab === "users" && !setupNeeded && (
        <div className="space-y-4">
          {/* ---------- tao tai khoan moi (chi hien khi bam Them) ---------- */}
          {showAddForm && (
          <div className="cb-card space-y-3 p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-ink">
              <IconPlus className="h-5 w-5" /> Thêm người dùng mới
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-ink">
                Email *
                <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="VD: letan2@pms.local" className={`${inputCls} mt-1 block w-full`} />
              </label>
              <label className="text-sm text-ink">
                Mật khẩu * (từ 6 ký tự)
                <span className="mt-1 flex gap-2">
                  <input
                    type={showPw ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Đặt mật khẩu rồi báo cho nhân viên"
                    className={`${inputCls} block w-full`}
                  />
                  <button type="button" onClick={() => setShowPw((v) => !v)} className="cb-btn-ghost shrink-0 px-3 text-sm">
                    {showPw ? "Ẩn" : "Hiện"}
                  </button>
                </span>
              </label>
              <label className="text-sm text-ink">
                Tên hiển thị *
                <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="VD: Lễ tân Ca tối" className={`${inputCls} mt-1 block w-full`} />
              </label>
              <div className="text-sm text-ink">
                <label className="flex cursor-pointer items-center gap-2 font-medium">
                  <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} />
                  Admin hệ thống — toàn quyền mọi tòa
                </label>
                {!isAdmin && (
                  <>
                    <label className="mt-3 block">Vai trò mặc định
                      <select value={newRoleId} onChange={(e) => setNewRoleId(e.target.value)} className={`${inputCls} mt-1 block w-full`}>
                        <option value="">Chọn vai trò</option>
                        {roles.filter((r) => r.system_key !== "admin").map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                      <span className="mt-1 block text-xs text-muted">{roles.find((r) => r.id === newRoleId)?.description}</span>
                    </label>
                    <div className="mt-3">Khách sạn được vào *
                      <div className="mt-1 flex flex-wrap gap-2">
                        {hotels.map((h) => (
                          <label key={h.id} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5">
                            <input type="checkbox" checked={newHotelIds.includes(h.id)} onChange={(e) => setNewHotelIds((cur) => e.target.checked ? [...cur, h.id] : cur.filter((x) => x !== h.id))} />
                            {h.name}
                          </label>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
            <p className="text-xs text-muted">
              Tài khoản tạo xong đăng nhập được ngay, không cần xác nhận email. Ghi mật khẩu ra giấy cho nhân viên — mật khẩu không
              gửi qua email và không xem lại được sau này.
            </p>
            <div className="flex gap-2">
              <button onClick={createUser} disabled={creating} className="cb-btn-primary px-5 py-2.5 text-sm disabled:opacity-50">
                {creating ? "Đang tạo..." : "Tạo tài khoản"}
              </button>
              <button onClick={() => setShowAddForm(false)} className="cb-btn-ghost px-5 py-2.5 text-sm">
                Hủy
              </button>
            </div>
          </div>
          )}

          {/* ---------- danh sach ---------- */}
          <div className="cb-card overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
              <h2 className="text-base font-bold text-ink">
                Tài khoản trong hệ thống ({shownUsers.length}
                {userQuery.trim() || roleFilter !== "all" || statusFilter !== "all" ? ` / ${users.length}` : ""})
              </h2>
              <span className="text-sm text-muted">
                {activeCount} đang hoạt động · {lockedCount} đã khóa
              </span>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <input
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Tìm theo tên hoặc email..."
                  className={`${inputCls} w-56 px-3 py-1.5`}
                />
                <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className={`${inputCls} px-2 py-1.5`}>
                  <option value="all">Mọi vai trò</option>
                  <option value="admin">Admin</option>
                  <option value="staff">Nhân viên</option>
                  {roles.filter((r) => r.system_key !== "admin").map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputCls} px-2 py-1.5`}>
                  <option value="all">Mọi trạng thái</option>
                  <option value="active">Đang hoạt động</option>
                  <option value="locked">Đã khóa</option>
                </select>
              </div>
            </div>
            {loading ? (
              <p className="p-5 text-sm text-muted">Đang tải danh sách...</p>
            ) : shownUsers.length === 0 ? (
              <p className="p-5 text-sm text-muted">
                {userQuery.trim() || roleFilter !== "all" || statusFilter !== "all"
                  ? "Không tìm thấy tài khoản nào khớp."
                  : "Chưa có tài khoản nào."}
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="px-5 py-2.5 font-semibold">Người dùng</th>
                    <th className="px-3 py-2.5 font-semibold">Vai trò</th>
                    <th className="px-3 py-2.5 font-semibold">Trạng thái</th>
                    <th className="px-3 py-2.5 font-semibold">Đăng nhập gần nhất</th>
                    <th className="px-3 py-2.5 font-semibold">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {shownUsers.map((u) => (
                    <tr key={u.userId} className="border-b border-[var(--nui-bg)] align-top">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                            <IconUser className="h-5 w-5" />
                          </span>
                          <span>
                            {editId === u.userId ? (
                              <span className="flex items-center gap-1.5">
                                <input
                                  value={editName}
                                  onChange={(e) => setEditName(e.target.value)}
                                  className={`${inputCls} w-44 px-2 py-1`}
                                  autoFocus
                                />
                                <button
                                  onClick={() => {
                                    patchUser(u.userId, { action: "displayName", displayName: editName });
                                    setEditId("");
                                  }}
                                  disabled={busy !== "" || !editName.trim()}
                                  className="cb-btn-primary px-2.5 py-1 text-xs disabled:opacity-40"
                                >
                                  Lưu
                                </button>
                                <button onClick={() => setEditId("")} className="cb-btn-ghost px-2.5 py-1 text-xs">
                                  Hủy
                                </button>
                              </span>
                            ) : (
                              <span className="flex items-center gap-1.5">
                                <span className="font-semibold text-ink">
                                  {u.displayName || "(chưa đặt tên)"}
                                  {u.userId === me && <span className="ml-2 rounded bg-[var(--nui-bg)] px-2 py-0.5 text-xs font-normal text-muted">bạn</span>}
                                </span>
                                <button
                                  onClick={() => {
                                    setEditId(u.userId);
                                    setEditName(u.displayName);
                                  }}
                                  title="Sửa tên hiển thị"
                                  className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-[var(--nui-bg)] hover:text-ink"
                                >
                                  <IconEdit className="h-3.5 w-3.5" />
                                </button>
                              </span>
                            )}
                            <span className="block text-xs text-muted">{u.email}</span>
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <select
                          value={u.role === "admin" ? "admin" : "staff"}
                          disabled={u.userId === me || busy !== ""}
                          onChange={(e) => patchUser(u.userId, { action: "role", isAdmin: e.target.value === "admin" })}
                          className={`${inputCls} px-2 py-1.5`}
                          title={u.userId === me ? "Không tự đổi quyền Admin của chính mình" : "Admin toàn hệ thống hoặc nhân viên theo tòa"}
                        >
                          <option value="admin">Admin</option>
                          <option value="staff">Nhân viên</option>
                        </select>
                        <span className="mt-1 block max-w-56 text-xs text-muted">
                          {u.role === "admin" ? "Mọi khách sạn" : Object.entries(hotelRoles[u.userId] ?? {}).map(([hid, rid]) =>
                            `${hotels.find((h) => h.id === hid)?.name ?? hid}: ${roles.find((r) => r.id === rid)?.name ?? rid}`).join(" · ") || "Chưa gán tòa"}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        {u.banned ? (
                          <span className="rounded-full bg-danger-soft px-2.5 py-1 text-xs font-medium text-danger">Đã khóa</span>
                        ) : (
                          <span className="rounded-full bg-success-soft px-2.5 py-1 text-xs font-medium text-success">Hoạt động</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-muted">{fmtDateTime(u.lastSignInAt)}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-2">
                          {u.banned ? (
                            <button
                              onClick={() => patchUser(u.userId, { action: "unlock" }, `Mở khóa tài khoản ${u.email}? Người này đăng nhập lại được ngay.`)}
                              disabled={busy !== "" || u.userId === me}
                              className="cb-btn-ghost flex items-center gap-1 px-3 py-1.5 text-xs disabled:opacity-40"
                            >
                              <IconCheckCircle className="h-4 w-4" /> Mở khóa
                            </button>
                          ) : (
                            <button
                              onClick={() => patchUser(u.userId, { action: "lock" }, `Khóa tài khoản ${u.email}? Người này sẽ bị đăng xuất và không đăng nhập được nữa. Đặt phòng, ghi chú và lịch sử của họ vẫn giữ nguyên — mở khóa lại được bất cứ lúc nào.`)}
                              disabled={busy !== "" || u.userId === me}
                              className="cb-btn-ghost flex items-center gap-1 px-3 py-1.5 text-xs text-danger disabled:opacity-40"
                            >
                              <IconBan className="h-4 w-4" /> Khóa
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setResetId(resetId === u.userId ? "" : u.userId);
                              setNewPassword("");
                            }}
                            className="cb-btn-ghost flex items-center gap-1 px-3 py-1.5 text-xs"
                          >
                            <IconEdit className="h-4 w-4" /> Đổi mật khẩu
                          </button>
                          <button
                            onClick={() => deleteUser(u)}
                            disabled={busy !== "" || u.userId === me}
                            title={u.userId === me ? "Không tự xóa chính mình" : "Xóa hẳn tài khoản này"}
                            className="cb-btn-ghost flex items-center gap-1 px-3 py-1.5 text-xs text-danger disabled:opacity-40"
                          >
                            <IconTrash className="h-4 w-4" /> Xóa
                          </button>
                        </div>
                        {resetId === u.userId && (
                          <div className="mt-2 flex gap-2">
                            <input
                              type="text"
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="Mật khẩu mới (từ 6 ký tự)"
                              className={`${inputCls} w-48 px-2 py-1.5`}
                            />
                            <button
                              onClick={() => {
                                patchUser(u.userId, { action: "password", password: newPassword });
                                setResetId("");
                                setNewPassword("");
                              }}
                              disabled={busy !== "" || newPassword.length < 6}
                              className="cb-btn-primary px-3 py-1.5 text-xs disabled:opacity-40"
                            >
                              Lưu
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* ---------- PROPPERM1-20261221: phan quyen tung toa ---------- */}
          <div className="cb-card space-y-3 p-5">
            <h2 className="text-base font-bold text-ink">Phân quyền từng tòa</h2>
            <p className="text-sm text-muted">
              Admin vào được mọi khách sạn. Nhân viên chỉ vào tòa được tick ở đây, với vai trò tại tòa đó;
              chưa tick tòa nào thì không vào được tòa nào. Bỏ tick là thu hồi ngay sau khi lưu.
            </p>
            {!proppermReady && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Chưa chạy SQL 68 nên chưa gán vai trò mới được — chạy SQL 68 trong Supabase trước.
              </p>
            )}
            {users.filter((u) => u.role !== "admin").map((u) => (
              <div key={u.userId} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-ink">
                    {u.displayName || u.email} <span className="font-normal text-muted">({u.email})</span>
                  </span>
                  <button
                    onClick={() => saveGrants(u)}
                    disabled={busy !== "" || !proppermReady}
                    className="cb-btn-primary px-3 py-1.5 text-xs disabled:opacity-40"
                  >
                    {busy === "grants-" + u.userId ? "Đang lưu..." : "Lưu phân quyền"}
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {hotels.map((h) => {
                    const draft = grantDraft[u.userId] ?? {};
                    const checked = h.id in draft;
                    return (
                      <span key={h.id} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm">
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setGrantDraft((prev) => {
                                const next = { ...(prev[u.userId] ?? {}) };
                                if (e.target.checked) next[h.id] = roles.find((r) => r.system_key === "fo")?.id ?? roles.find((r) => r.system_key !== "admin")?.id ?? "";
                                else delete next[h.id];
                                return { ...prev, [u.userId]: next };
                              })
                            }
                          />
                          {h.name}
                        </label>
                        {checked && (
                          <select
                            value={draft[h.id]}
                            onChange={(e) =>
                              setGrantDraft((prev) => ({
                                ...prev,
                                [u.userId]: { ...(prev[u.userId] ?? {}), [h.id]: e.target.value },
                              }))
                            }
                            className={`${inputCls} px-1.5 py-1 text-xs`}
                          >
                            {roles.filter((r) => r.system_key !== "admin").map((r) => (
                              <option key={r.id} value={r.id}>{r.name}</option>
                            ))}
                          </select>
                        )}
                      </span>
                    );
                  })}
                  {hotels.length === 0 && <span className="text-sm text-muted">Chưa có khách sạn nào.</span>}
                </div>
                {Object.keys(grantDraft[u.userId] ?? {}).length === 0 && (
                  <p className="mt-1.5 text-xs text-amber-700">Chưa được gán tòa nào — người này đăng nhập sẽ không vào được khách sạn nào.</p>
                )}
              </div>
            ))}
            {users.every((u) => u.role === "admin") && (
              <p className="text-sm text-muted">Chưa có nhân viên nào — tạo tài khoản lễ tân rồi gán tòa tại đây.</p>
            )}
          </div>

          {/* ---------- tai khoan chua co ho so ---------- */}
          {unassigned.length > 0 && (
            <div className="cb-card space-y-3 p-5">
              <h2 className="text-base font-bold text-ink">Tài khoản chưa có hồ sơ ({unassigned.length})</h2>
              <p className="text-sm text-muted">
                Các tài khoản này đã có trong Supabase Auth nhưng chưa gắn vai trò — họ chưa đăng nhập được đúng quyền. Gán vai trò
                cho họ ở đây.
              </p>
              {unassigned.map((u) => (
                <div key={u.userId} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3 text-sm">
                  <span className="font-medium text-ink">{u.email}</span>
                  <input
                    value={assignName[u.userId] ?? ""}
                    onChange={(e) => setAssignName((prev) => ({ ...prev, [u.userId]: e.target.value }))}
                    placeholder="Tên hiển thị"
                    className={`${inputCls} w-48 px-2 py-1.5`}
                  />
                  <select
                    value={assignRole[u.userId] ?? roles.find((r) => r.system_key === "fo")?.id ?? ""}
                    onChange={(e) => setAssignRole((prev) => ({ ...prev, [u.userId]: e.target.value }))}
                    className={`${inputCls} px-2 py-1.5`}
                  >
                    <option value="admin">Admin</option>
                    {roles.filter((r) => r.system_key !== "admin").map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                  {(assignRole[u.userId] ?? "") !== "admin" && hotels.map((h) => (
                    <label key={h.id} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2 py-1.5">
                      <input type="checkbox" checked={(assignHotels[u.userId] ?? [hotelId]).includes(h.id)}
                        onChange={(e) => setAssignHotels((prev) => {
                          const cur = prev[u.userId] ?? [hotelId];
                          return { ...prev, [u.userId]: e.target.checked ? [...cur, h.id] : cur.filter((x) => x !== h.id) };
                        })} />
                      {h.name}
                    </label>
                  ))}
                  <button
                    onClick={() =>
                      patchUser(u.userId, {
                        action: "assign",
                        isAdmin: (assignRole[u.userId] ?? "") === "admin",
                        roleId: assignRole[u.userId] ?? roles.find((r) => r.system_key === "fo")?.id ?? "",
                        hotelIds: assignHotels[u.userId] ?? [hotelId],
                        displayName: assignName[u.userId] ?? "",
                      })
                    }
                    disabled={busy !== ""}
                    className="cb-btn-primary px-3 py-1.5 text-xs disabled:opacity-40"
                  >
                    Gán vai trò
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ---------- tab Vai tro ---------- */}
      {tab === "roles" && (
        <div className="space-y-4">
          {!rolesReady && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Chưa thấy vai trò trong cơ sở dữ liệu — chạy SQL 68 một lần trong Supabase, rồi tải lại trang.
            </p>
          )}
          <div className="cb-card overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
              <h2 className="text-base font-bold text-ink">Vai trò ({roles.length})</h2>
              <input value={roleQuery} onChange={(e) => setRoleQuery(e.target.value)} placeholder="Tìm vai trò..." className={`${inputCls} ml-auto w-56 px-3 py-1.5`} />
            </div>
            {roles.filter((r) => !roleQuery.trim() || r.name.toLowerCase().includes(roleQuery.trim().toLowerCase())).map((r) => {
              const assigned = Object.values(hotelRoles).reduce((n, grants) => n + Object.values(grants).filter((x) => x === r.id).length, 0);
              const locked = r.system_key === "admin";
              return (
                <div key={r.id} className="flex flex-wrap items-center gap-3 border-b border-[var(--nui-bg)] px-5 py-3 last:border-b-0">
                  <span className="min-w-44">
                    <span className="font-semibold text-ink">{r.name}</span>
                    <span className="ml-2 rounded-full bg-[var(--nui-bg)] px-2 py-0.5 text-xs text-muted">{r.is_system ? "Vai mẫu" : "Tùy chỉnh"}</span>
                    <span className="block text-sm text-muted">{r.description || "Chưa có mô tả."}</span>
                  </span>
                  <span className="text-sm text-muted">{r.permissions.length} quyền · {locked ? "mọi tòa" : `${assigned} lượt gán tòa`}</span>
                  <span className="ml-auto flex gap-2">
                    <button disabled={locked} title={locked ? "Admin hệ thống luôn toàn quyền" : "Sửa vai trò"}
                      onClick={() => { setRoleEditor({ id: r.id, name: r.name, description: r.description, permissions: [...r.permissions], systemKey: r.system_key, isSystem: r.is_system }); setPermQuery(""); setPermFilter("all"); }}
                      className="cb-btn-ghost flex items-center gap-1 px-3 py-1.5 text-xs disabled:opacity-40">
                      <IconEdit className="h-4 w-4" /> Sửa
                    </button>
                    <button disabled={locked || r.is_system || busy !== ""} title={r.is_system ? "Vai mẫu không xóa được" : "Xóa vai tùy chỉnh"}
                      onClick={() => deleteRole(r)}
                      className="cb-btn-ghost flex items-center gap-1 px-3 py-1.5 text-xs text-danger disabled:opacity-40">
                      <IconTrash className="h-4 w-4" /> Xóa
                    </button>
                  </span>
                </div>
              );
            })}
            {roles.length === 0 && <p className="p-5 text-sm text-muted">Chưa tải được vai trò.</p>}
          </div>

          {roleEditor && (
            <div className="cb-card space-y-4 border-2 border-primary p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-ink">{roleEditor.id ? `Sửa vai trò ${roleEditor.name}` : "Thêm vai trò mới"}</h2>
                  <p className="text-sm text-muted">Tick quyền người này được làm. Gán vai cho từng khách sạn ở tab Người dùng.</p>
                </div>
                <span className="rounded-full bg-primary-soft px-3 py-1 text-sm font-semibold text-primary">{roleEditor.permissions.length} quyền đã chọn</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm text-ink">Tên vai trò *
                  <input value={roleEditor.name} onChange={(e) => setRoleEditor({ ...roleEditor, name: e.target.value })} placeholder="VD: FO Ca đêm" className={`${inputCls} mt-1 block w-full`} />
                </label>
                <label className="text-sm text-ink">Mô tả
                  <input value={roleEditor.description} onChange={(e) => setRoleEditor({ ...roleEditor, description: e.target.value })} placeholder="Vai này dùng cho ai, làm gì" className={`${inputCls} mt-1 block w-full`} />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input value={permQuery} onChange={(e) => setPermQuery(e.target.value)} placeholder="Tìm quyền..." className={`${inputCls} w-64 px-3 py-1.5`} />
                {([["all", "Tất cả"], ["selected", "Đã chọn"], ["unselected", "Chưa chọn"]] as const).map(([value, label]) => (
                  <button key={value} onClick={() => setPermFilter(value)}
                    className={permFilter === value ? "cb-btn-primary px-3 py-1.5 text-sm" : "cb-btn-ghost px-3 py-1.5 text-sm"}>{label}</button>
                ))}
                <button onClick={() => setCollapsedGroups({})} className="cb-btn-ghost px-3 py-1.5 text-sm">Mở tất cả nhóm</button>
                <button onClick={() => setCollapsedGroups(Object.fromEntries(PERMISSION_GROUPS.map((g) => [g.key, true])))} className="cb-btn-ghost px-3 py-1.5 text-sm">Thu tất cả nhóm</button>
              </div>
              <div className="space-y-3">
                {PERMISSION_GROUPS.map((group) => {
                  const q = permQuery.trim().toLowerCase();
                  const visible = group.permissions.filter(([key, label, desc]) => {
                    const selected = roleEditor.permissions.includes(key);
                    if (permFilter === "selected" && !selected) return false;
                    if (permFilter === "unselected" && selected) return false;
                    return !q || label.toLowerCase().includes(q) || desc.toLowerCase().includes(q) || key.includes(q);
                  });
                  if (!visible.length) return null;
                  const usable = group.permissions.map((x) => x[0]).filter((k) => !(ADMIN_ONLY_PERMISSIONS as string[]).includes(k));
                  const selectedCount = usable.filter((k) => roleEditor.permissions.includes(k)).length;
                  const collapsed = !!collapsedGroups[group.key] && !q;
                  return (
                    <div key={group.key} className="rounded-xl border border-line">
                      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                        <button onClick={() => setCollapsedGroups((cur) => ({ ...cur, [group.key]: !collapsed }))} className="font-semibold text-ink hover:text-primary">
                          {collapsed ? "▸" : "▾"} {group.label}
                        </button>
                        <span className="text-xs text-muted">{selectedCount}/{usable.length} quyền</span>
                        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-sm text-muted">
                          <input type="checkbox" checked={usable.length > 0 && selectedCount === usable.length}
                            onChange={(e) => toggleGroup(group.permissions.map((x) => x[0]), e.target.checked)} />
                          Chọn cả nhóm
                        </label>
                      </div>
                      {!collapsed && (
                        <div className="grid gap-2 border-t border-line p-3 sm:grid-cols-2">
                          {visible.map(([key, label, desc]) => {
                            const adminOnly = (ADMIN_ONLY_PERMISSIONS as string[]).includes(key);
                            return (
                              <label key={key} className={`flex gap-2 rounded-lg border border-line p-3 text-sm ${adminOnly ? "opacity-60" : "cursor-pointer hover:bg-[var(--nui-bg)]"}`}>
                                <input type="checkbox" disabled={adminOnly} checked={!adminOnly && roleEditor.permissions.includes(key)}
                                  onChange={(e) => togglePermission(key, e.target.checked)} className="mt-0.5" />
                                <span><span className="font-medium text-ink">{label}</span>
                                  <span className="block text-xs text-muted">{adminOnly ? "Chỉ Admin hệ thống, không cấp cho vai này." : desc}</span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <button onClick={saveRole} disabled={savingRole || !roleEditor.name.trim()} className="cb-btn-primary px-5 py-2.5 text-sm disabled:opacity-50">
                  {savingRole ? "Đang lưu..." : roleEditor.id ? "Lưu vai trò" : "Tạo vai trò"}
                </button>
                <button onClick={() => setRoleEditor(null)} className="cb-btn-ghost px-5 py-2.5 text-sm">Hủy</button>
              </div>
            </div>
          )}
          <div className="rounded-xl bg-[var(--nui-bg)] p-4 text-sm text-muted">
            <b className="text-ink">Luật không đổi theo vai:</b> còn nợ tại quầy thì không trả phòng được;
            hủy giao dịch Folio và xóa hẳn đơn/folio chỉ Admin; không có két tiền và không trừ thẻ trong PMS.
          </div>
        </div>
      )}
      {confirmReq && (
        <ConfirmDialog
          message={confirmReq.message}
          confirmLabel={confirmReq.confirmLabel}
          onConfirm={() => { const r = confirmReq.resolve; setConfirmReq(null); r(true); }}
          onCancel={() => { const r = confirmReq.resolve; setConfirmReq(null); r(false); }}
        />
      )}
    </div>
  );
}
