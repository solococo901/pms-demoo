"use client";
// AUDIT1279-20261225 — tao khach san chon tien te + mui gio ngay tu dau, bao thanh cong ro, khoa bam dup.
// AUDIT1258-20261224 — nut Bao cao chuoi (/chain) khi Admin hoac duoc cap reports.chain; vai chi co reports.chain bam Truy cap thi vao /chain.
// AUDIT1257-20261223 — Truy cap vao dung trang theo vai (landingRouteForPermissions); vai khong co trang nao thi toast giai thich, khong vao bua housekeeping.
// AUDIT1256-20261223 — chi hien toa duoc gan, vao dung trang theo vai.

// CHANNEW2 — tao khach san xong tao luon dong ket noi Channex rong de lan thiet lap dau tu gan property.
// Bang STT / Ten / Ma / Dia chi / Trang thai / Thao tac; "Truy cap" chon khach san do roi ve dashboard cua no; them khach san moi + Quan li ho so chi hien voi admin.
// Doi sang token toi gian 2026-11-21.

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { HOTEL_STORAGE_KEY, rememberHotel } from "@/lib/current-hotel";
import { fetchHotelAccess, hasChainAccess, permissionsForHotel, useCurrentRole, type HotelAccess } from "@/lib/current-role"; // AUDIT1258-20261224
import { landingRouteForPermissions } from "@/lib/permissions";
import { useToast } from "@/components/Toast";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

type HotelRow = {
  id: string;
  code?: string;
  name: string;
  address: string;
};

export default function HotelsPage() {
  const role = useCurrentRole();
  const { showToast } = useToast();
  const [hotels, setHotels] = useState<HotelRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState("");
  const [query, setQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [enteringId, setEnteringId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", code: "", address: "", phone: "", email: "", currency: "VND", timezone: "Asia/Ho_Chi_Minh" });
  const [creating, setCreating] = useState(false);
  const [access, setAccess] = useState<HotelAccess | null>(null);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from("hotels")
        .select("id, code, name, address")
        .eq("account_id", ACCOUNT_ID)
        .order("name");
      if (error) {
        setDbError(error.message);
        setLoading(false);
        return;
      }
      const hotelAccess = await fetchHotelAccess();
      setAccess(hotelAccess);
      setHotels(
        (data ?? []).filter((row) => hotelAccess.globalRole === "admin" || !hotelAccess.migrated || !!hotelAccess.grants[row.id]).map((row) => ({
          id: row.id,
          code: row.code ?? undefined,
          name: row.name,
          address: row.address ?? "",
        }))
      );
      setLoading(false);
    })();
  }, []);

  // Dang xuat tu trang dung doc lap (trang nay khong co khung app nen khong co nut Thoat cua sidebar).
  // Nap lai toan bo trang thay vi chuyen noi bo — tranh truong hop bam
  // Thoat ma router doi trang khong xong, nhin nhu nut chet.
  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    const { error } = await supabase.auth.signOut();
    if (error) { showToast("Đăng xuất không thành công: " + error.message, "error"); setSigningOut(false); return; }
    // Xoa khach san cua tab; giu khach san gan nhat de dang nhap lai vao thang Tong quan.
    window.sessionStorage.removeItem(HOTEL_STORAGE_KEY);
    window.location.href = "/login";
  }
  // Vao lam viec o khach san nay: luu lua chon roi nap lai toan bo app de moi trang deu nhan khach san moi.
  // Luu theo tab (sessionStorage): moi tab giu khach san rieng, mo song song nhieu khach san duoc.
  function enterHotel(id: string, name: string) {
    if (enteringId) return;
    setEnteringId(id);
    const dest = access ? landingRouteForPermissions(permissionsForHotel(access, id)) : null;
    // AUDIT1258-20261224: vai chi co reports.chain o toa nay -> vao thang /chain.
    if (!dest && access && permissionsForHotel(access, id).includes("reports.chain")) {
      showToast("Đang mở Báo cáo chuỗi…", "success");
      window.location.href = "/chain";
      return;
    }
    if (!dest) {
      showToast(`Vai trò của bạn ở ${name} chưa có trang nào được phép mở. Nhờ Admin sửa vai trò ở trang Người dùng.`, "error");
      setEnteringId(null);
      return;
    }
    showToast(`Đang mở ${name}…`, "success");
    rememberHotel(id);
    window.location.href = `/${id}/${dest}`;
    // Neu sau 5 giay van con o day la dieu huong that bai — mo lai nut de bam lai.
    window.setTimeout(() => setEnteringId(null), 5000);
  }

  async function addHotel() {
    if (creating) return;
    if (!form.name.trim()) { showToast("Chưa nhập tên khách sạn.", "error"); return; }
    const id = form.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (!id) { showToast("Tên khách sạn cần có ít nhất một chữ cái hoặc số.", "error"); return; }
    if (hotels.some((h) => h.id === id)) { showToast("Khách sạn này đã có trong danh sách.", "error"); return; }
    // Ma khach san: tu chon, khong bat buoc — de trong thi nhap sau o trang Thong tin chung; chi dung de hien thi + tim kiem, khong anh huong noi Channex.
    const code = form.code.trim().toUpperCase();
    if (code && hotels.some((h) => (h.code ?? "").toUpperCase() === code)) {
      showToast("Mã này đã dùng cho khách sạn khác.", "error");
      return;
    }
    setCreating(true);
    const { error } = await supabase.from("hotels").insert({
      id,
      account_id: ACCOUNT_ID,
      code: code || null,
      name: form.name.trim(),
      address: form.address.trim() || null,
      city: null,
      currency: form.currency,
      timezone: form.timezone,
      profile: { phone: form.phone.trim(), email: form.email.trim() },
    });
    if (error) { setCreating(false); showToast("Tạo khách sạn không thành công: " + error.message, "error"); return; }
    const { error: connError } = await supabase.from("channel_connections").upsert({
      id: `conn-${id}-channex`,
      hotel_id: id,
      account_id: ACCOUNT_ID,
      provider: "channex",
      environment: "staging",
      external_property_id: null,
      status: "disconnected",
    }, { onConflict: "id" });
    if (connError) {
      showToast("Đã tạo khách sạn nhưng chưa tạo được dòng kết nối Channex: " + connError.message, "error");
    }
    setHotels((p) => [
      ...p,
      { id, code: code || undefined, name: form.name.trim(), address: form.address.trim() || "—" },
    ]);
    setForm({ name: "", code: "", address: "", phone: "", email: "", currency: "VND", timezone: "Asia/Ho_Chi_Minh" });
    setShowForm(false);
    setCreating(false);
    if (!connError) showToast(`Đã tạo khách sạn "${form.name.trim()}" (${form.currency}, ${form.timezone}). Bấm Quản lí để khai báo loại phòng.`, "success");
  }

  const q = query.trim().toLowerCase();
  const visible = hotels.filter(
    (h) =>
      h.name.toLowerCase().includes(q) ||
      (h.code ?? "").toLowerCase().includes(q) ||
      h.address.toLowerCase().includes(q)
  );

  return (
    <div>
      {/* ===== Top row rieng cua trang dung doc lap: logo + thoat ===== */}
      <div className="mb-5 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-base font-bold text-white">
            P
          </div>
          <div>
            <div className="text-[15px] font-bold leading-tight text-ink">PMS Hotel</div>
            <div className="text-[11px] leading-tight text-muted">Hệ thống quản lí khách sạn</div>
          </div>
        </div>
        <button
          onClick={signOut}
          disabled={signingOut}
          className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted hover:bg-surface hover:text-danger disabled:opacity-50"
        >
          {signingOut ? "Đang thoát…" : "Thoát"}
        </button>
      </div>

      {/* ===== Header ===== */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Khách sạn</h1>
          <p className="mt-1 text-sm text-muted">
            Danh sách khách sạn bạn được gán. Bấm Truy cập để vào trang làm việc theo vai trò của bạn.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nhập thông tin mã hoặc tên khách sạn"
            className="cb-input-pill px-4 py-2 text-sm"
          />
          {hasChainAccess(access) && (
            <Link href="/chain" className="cb-btn-ghost px-4 py-2 text-sm font-semibold">
              Báo cáo chuỗi
            </Link>
          )}
          {role === "admin" && (
            <button
              onClick={() => setShowForm((v) => !v)}
              className="cb-btn-primary px-4 py-2 text-sm"
            >
              + Thêm khách sạn
            </button>
          )}
        </div>
      </div>

      {loading && <p className="mt-4 text-sm text-muted">Đang tải dữ liệu từ Supabase...</p>}
      {dbError && <p className="mt-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Lỗi cơ sở dữ liệu: {dbError}</p>}

      {/* ===== Add-hotel form (admin only) ===== */}
      {showForm && role === "admin" && (
        <div className="cb-card mt-5 p-5">
          <h2 className="font-bold text-ink">Thêm khách sạn mới</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Tên khách sạn, VD: CityHouse Saigon *"
              className="rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
            />
            <input
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              placeholder="Mã khách sạn, VD: DEMO (không bắt buộc)"
              className="rounded-lg border border-line px-3 py-2 text-sm uppercase outline-none focus:border-primary"
            />
            <input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="Địa chỉ"
              className="rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
            />
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="Số điện thoại"
              className="rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
            />
            <label className="text-sm text-ink">Tiền tệ chính
              <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary">
                <option value="VND">VND — Việt Nam đồng</option>
                <option value="USD">USD — Đô la Mỹ</option>
              </select>
            </label>
            <label className="text-sm text-ink">Múi giờ khách sạn
              <select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary">
                {[["Asia/Ho_Chi_Minh","Việt Nam (UTC+7)"],["Asia/Bangkok","Bangkok (UTC+7)"],["Asia/Singapore","Singapore (UTC+8)"],["Asia/Jakarta","Jakarta (UTC+7)"],["Asia/Kuala_Lumpur","Kuala Lumpur (UTC+8)"],["Asia/Manila","Manila (UTC+8)"],["Asia/Tokyo","Tokyo (UTC+9)"],["Asia/Seoul","Seoul (UTC+9)"],["Asia/Shanghai","Thượng Hải (UTC+8)"],["Asia/Hong_Kong","Hồng Kông (UTC+8)"],["Asia/Dubai","Dubai (UTC+4)"],["Europe/London","London (UTC+0)"],["Europe/Paris","Paris (UTC+1)"],["America/New_York","New York (UTC-5)"],["America/Los_Angeles","Los Angeles (UTC-8)"],["Australia/Sydney","Sydney (UTC+11)"],["UTC","UTC"]].map(([v,l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <input
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="Email"
              className="rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button onClick={addHotel} disabled={creating} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">
              {creating ? "Đang tạo…" : "Tạo khách sạn"}
            </button>
            <button onClick={() => setShowForm(false)} className="cb-btn-ghost px-4 py-2 text-sm">
              Huỷ
            </button>
            <span className="text-xs text-muted">
              Khách sạn mới tạo xong sẽ có 0 phòng — bấm Quản lí để khai báo tiếp.
            </span>
          </div>
        </div>
      )}

      {/* ===== Hotel table (ezCloud style) ===== */}
      <div className="cb-card mt-5 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-4 py-3 font-semibold">STT</th>
              <th className="px-4 py-3 font-semibold">Tên khách sạn</th>
              <th className="px-4 py-3 font-semibold">Mã khách sạn</th>
              <th className="px-4 py-3 font-semibold">Địa chỉ</th>
              <th className="px-4 py-3 font-semibold">Trạng thái</th>
              <th className="px-4 py-3 text-right font-semibold">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((h, i) => (
              <tr key={h.id} className="border-b border-line last:border-b-0">
                <td className="px-4 py-3 text-muted">{i + 1}</td>
                <td className="px-4 py-3 font-semibold text-ink">{h.name}</td>
                <td className="px-4 py-3 text-ink">{h.code ?? "—"}</td>
                <td className="px-4 py-3 text-muted">{h.address || "—"}</td>
                <td className="px-4 py-3">
                  <span className="flex items-center gap-1.5 font-medium text-success">
                    <span className="h-2 w-2 rounded-full bg-success" />
                    Đang hoạt động
                  </span>
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() => enterHotel(h.id, h.name)}
                    disabled={enteringId === h.id}
                    className="font-semibold text-primary hover:underline disabled:opacity-50"
                  >
                    {enteringId === h.id ? "Đang vào…" : "Truy cập ↗"}
                  </button>
                  {role === "admin" && (
                    <Link
                      href={`/hotels/${h.id}`}
                      className="ml-4 font-medium text-muted hover:underline"
                    >
                      Quản lí
                    </Link>
                  )}
                </td>
              </tr>
            ))}
            {!loading && visible.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted">
                  {hotels.length === 0 ? "Bạn chưa được phân quyền vào khách sạn nào. Nhờ quản trị viên gán quyền ở trang Người dùng." : "Không tìm thấy khách sạn nào khớp với ô tìm kiếm."} {/* PROPPERM1-20261221 */}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="border-t border-line px-4 py-3 text-right text-sm text-muted">
          Tổng: {visible.length} khách sạn
        </div>
      </div>
    </div>
  );
}
