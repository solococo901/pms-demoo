"use client";
// AUDIT1257-20261223 — Cai dat TOAN HE chi Admin (settings.global); Quan ly toa chi sua mau email cua toa (email.settings), khong doc/ghi system_settings.
// AUDIT1256-20261223 — Cai dat chung can settings.edit; panel email can email.settings.
// EMAIL1-20261216 — cai dat email + gui test + nhat ky (admin).
// SETTINGS1 — app/[hotelId]/settings/page.tsx (Cai dat)
// Bo muc Nguoi dung & vai tro cu + cong tac dong bo dem (ca 2 deu khong con dung).
// Chi tuy chon toan he thong: ngon ngu, mui gio, dinh dang ngay.
// CURR3-20261218 — Tien te khong sua o day: doi o Finance > Currencies hoac Cau hinh van hanh (hotels.currency, chi VND/USD).

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import EmailSettingsPanel from "@/components/EmailSettingsPanel";
import { useCurrentRole, useHotelPermissions } from "@/lib/current-role";

const inputCls = "rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

export default function SettingsPage() {
  // Trang nay nam duoi /<ten-khach-san>/... nen ma khach san lay tu URL.
  const params = useParams();
  const hotelId = typeof params.hotelId === "string" ? params.hotelId : "";
  const channelsHref = hotelId ? `/${hotelId}/channels` : "/channels";
  const usersHref = hotelId ? `/${hotelId}/settings/users` : "/settings/users";
  const role = useCurrentRole();
  const perms = useHotelPermissions(hotelId);
  const canSettings = perms.can("settings.global"); // AUDIT1257: chi Admin toan he
  const canEmailSettings = perms.can("email.settings");
  void role;
  const [general, setGeneral] = useState({
    language: "vi",
    timezone: "Asia/Ho_Chi_Minh",
    dateFormat: "dd/MM/yyyy",
  });
  const [savedMsg, setSavedMsg] = useState("");
  const [saveErr, setSaveErr] = useState("");
  const [loadErr, setLoadErr] = useState("");

  // Doc cai dat da luu (bang system_settings, file SQL 17); chi Admin doc/ghi (AUDIT1257).
  useEffect(() => {
    if (!canSettings) return;
    (async () => {
      const { data, error } = await supabase
        .from("system_settings")
        .select("language, timezone, date_format")
        .eq("account_id", ACCOUNT_ID)
        .maybeSingle();
      if (error) {
        setLoadErr("Chưa đọc được cài đặt đã lưu — kiểm tra xem đã chạy file SQL 17 (system_settings) trên Supabase chưa. Lỗi: " + error.message);
        return;
      }
      if (!data) return;
      setGeneral({
        language: data.language,
        timezone: data.timezone,
        dateFormat: data.date_format,
      });
    })();
  }, [canSettings]); // AUDIT1257

  // Ghi THAT vao co so du lieu (upsert theo account_id).
  async function saveSettings(nextGeneral: typeof general) {
    if (!canSettings) { setSaveErr("Cài đặt toàn hệ thống chỉ Admin hệ thống sửa được."); return false; } // AUDIT1257
    setSavedMsg("");
    setSaveErr("");
    const { error } = await supabase.from("system_settings").upsert({
      account_id: ACCOUNT_ID,
      language: nextGeneral.language,
      timezone: nextGeneral.timezone,
      date_format: nextGeneral.dateFormat,
    });
    if (error) {
      setSaveErr("Lưu không thành công: " + error.message);
      return false;
    }
    return true;
  }

  async function saveGeneral() {
    if (await saveSettings(general)) setSavedMsg("Đã lưu cài đặt.");
  }

  return (
    <div>
      <h1 className="text-2xl font-bold text-ink">Cài đặt</h1>
      <p className="mt-1 text-sm text-muted">
        Tuỳ chọn <b className="text-ink">toàn hệ thống</b> chỉ Admin hệ thống sửa; quản lý tòa chỉ sửa mẫu email của tòa mình ở dưới. Dữ liệu của từng khách sạn nằm ở mục{" "}
        <Link href="/hotels" className="text-primary hover:underline">Khách sạn</Link>, tài khoản Channex nằm ở mục{" "}
        <Link href={channelsHref} className="text-primary hover:underline">Kênh bán</Link>.
      </p>
      {loadErr && <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{loadErr}</p>}

      {/* ===== general system options: chi Admin (AUDIT1257) ===== */}
      {!canSettings && !perms.loading && (
        <section className="cb-card mt-6 p-5 text-sm text-muted">Tuỳ chọn chung toàn hệ thống (ngôn ngữ, múi giờ, định dạng ngày) chỉ Admin hệ thống xem/sửa. Vai của bạn chỉ sửa được mẫu email của khách sạn này.</section>
      )}
      {canSettings && (
      <section className="cb-card mt-6 p-5">
        <h2 className="text-base font-bold text-ink">Tuỳ chọn chung</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm text-ink">
            Ngôn ngữ giao diện
            <select disabled={!canSettings} value={general.language} onChange={(e) => setGeneral({ ...general, language: e.target.value })} className={`${inputCls} mt-1 w-full`}>
              <option value="vi">Tiếng Việt</option>
              <option value="en" disabled>English (có ở vòng i18n)</option>
            </select>
          </label>
          <label className="text-sm text-ink">
            Múi giờ hệ thống
            <select disabled={!canSettings} value={general.timezone} onChange={(e) => setGeneral({ ...general, timezone: e.target.value })} className={`${inputCls} mt-1 w-full`}>
              <option value="Asia/Ho_Chi_Minh">Việt Nam (UTC+7)</option>
              <option value="Asia/Bangkok">Bangkok (UTC+7)</option>
              <option value="Asia/Singapore">Singapore (UTC+8)</option>
            </select>
          </label>
          <label className="text-sm text-ink">
            Định dạng ngày
            <select disabled={!canSettings} value={general.dateFormat} onChange={(e) => setGeneral({ ...general, dateFormat: e.target.value })} className={`${inputCls} mt-1 w-full`}>
              <option value="dd/MM/yyyy">Ngày/Tháng/Năm (21/10/2026)</option>
              <option value="MM/dd/yyyy">Tháng/Ngày/Năm (10/21/2026)</option>
            </select>
          </label>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <button disabled={!canSettings}
            onClick={saveGeneral}
            className="cb-btn-primary px-4 py-2 text-sm"
          >
            Lưu cài đặt
          </button>
          {savedMsg && <span className="text-sm text-success">{savedMsg}</span>}
          {saveErr && <span className="text-sm text-danger">{saveErr}</span>}
        </div>
      </section>
      )}

      {canEmailSettings && <EmailSettingsPanel hotelId={hotelId} />}

      {/* ===== nguoi dung & vai tro: quan ly o trang rieng ===== */}
      <section className="cb-card mt-6 flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h2 className="text-base font-bold text-ink">Người dùng & vai trò</h2>
          <p className="mt-0.5 text-sm text-muted">Tạo tài khoản, gán vai trò, khóa/mở khóa và đặt lại mật khẩu cho nhân viên.</p>
        </div>
        {perms.can("users.manage") ? (
        <Link href={usersHref} className="cb-btn-primary shrink-0 px-4 py-2 text-sm">
          Mở trang Người dùng →
        </Link>
        ) : <span className="shrink-0 text-sm text-muted">Chỉ Admin hệ thống</span>}
      </section>
    </div>
  );
}
