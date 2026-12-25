"use client";
// AUDIT1280-20261225 — the Website/Front Desk bao du/thieu goi theo loai co phong that.
// AUDIT1279-20261225 — kenh chi "da ket noi/dang ban" khi co property, du goi moi loai co phong va da dong bo that.
// AUDIT1273-20261225 — the OTA tai lai trang thai khi thiet lap/dong bo Channex xong, khong con hien "Chua ket noi" cu.
// AUDIT1256-20261223 — Kenh ban: tat/bat ban can availability.stop_sell; kiem tra ket noi can channels.edit.
// AUDIT1222-20261221 — kiem tra ket noi gui token + hotelId; ma tai khoan lay tu toa, bo ma demo.
// HEALTHPAGE1-20261221 — the Suc khoe he thong len dau trang Kenh ban.
// MVP1A-20261218 — them the Tu dong hoa may chu (ChannexHealth).

// RATES11 + CHANSYNC19 — app/[hotelId]/channels/page.tsx (Kenh ban)
// CHANSYNC19: "Dong bo gan nhat" hien rieng tung kenh (last_sync_by_channel).
// Bo o nhap "% Hoa hong" o the kenh (Vos: % chi dat o Lich gia) — the kenh chi hien "Đặt ở Lịch giá".
// Moi o kenh hien trang thai THAT doc tu DB; doi sang token toi gian 2026-11-21.
// Da ket noi = co goi gia mang channex_id; tat ban = tao block dong ban theo kenh.

import { useCallback, useEffect, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { useParams } from "next/navigation";
import { CHANNELS } from "@/lib/mock-data";
import ChannexSetup from "@/components/ChannexSetup";
import ChannexSync from "@/components/ChannexSync";
import ChannexBookings from "@/components/ChannexBookings";
import ChannexHealth from "@/components/ChannexHealth";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { hotelAccountId, sessionAuthHeaders } from "@/lib/current-account"; // AUDIT1222-20261221
import { addDaysStr, isoDay } from "@/lib/channex-compute";
import { queueChannexDates, rangeDates } from "@/lib/channex-outbox";
import { IconBuilding } from "@/components/icons";
import { useToast } from "@/components/Toast";

// Ly do danh dau block do cong tac tat-ban tao ra (de bat lai chi xoa dung cac block nay).
const OFF_REASON = "Tắt bán trên kênh";
const OFF_DAYS = 365;
type OffBlock = {
  id: string; channelCode: string; roomTypeId: string;
};

const inputCls = "rounded-lg border border-line px-3 py-2 text-ink outline-none focus:border-primary";

function relTime(iso: string | null): string {
  if (!iso) return "chưa từng";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "vừa xong";
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return `${Math.floor(hours / 24)} ngày trước`;
}

export default function ChannelsPage() {
  const { showToast } = useToast();
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canStopSell = perms.can("availability.stop_sell");
  const canChannelsEdit = perms.can("channels.edit");
  const [environment, setEnvironment] = useState<"staging" | "production">("staging");
  const [channexStatus, setChannexStatus] = useState<"unchecked" | "checking" | "ok" | "error">("unchecked");
  const [channexMsg, setChannexMsg] = useState("");
  const [channexProps, setChannexProps] = useState<{ id: string; title: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState<Record<string, boolean>>({});
  const [partial, setPartial] = useState<Record<string, string>>({});
  const [directPackages, setDirectPackages] = useState<Record<string, { mapped: number; total: number }>>({});
  const [offBlocks, setOffBlocks] = useState<OffBlock[]>([]);
  const [roomTypeIds, setRoomTypeIds] = useState<string[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [lastSyncByChannel, setLastSyncByChannel] = useState<Record<string, string>>({});
  const [busyCode, setBusyCode] = useState<string | null>(null);

  // Kiem tra ket noi that: trinh duyet goi route may chu giu API key.
  async function testChannex() {
    if (!canChannelsEdit) { showToast("Kiểm tra kết nối Channex cần quyền nối kênh (Admin).", "error"); return; }
    setChannexStatus("checking");
    setChannexMsg("");
    try {
      const res = await fetch(`/api/channex/test?hotelId=${encodeURIComponent(HOTEL_ID)}`, { headers: await sessionAuthHeaders() });
      const data = await res.json();
      if (data.env) setEnvironment(data.env);
      if (data.ok) {
        setChannexStatus("ok");
        setChannexProps(data.properties ?? []);
        setChannexMsg(
          `Đã nối được tới Channex (${data.env}). Tài khoản có ${data.count} property.`
        );
      } else {
        setChannexStatus("error");
        setChannexProps([]);
        setChannexMsg(data.error ?? "Không kết nối được.");
      }
    } catch {
      setChannexStatus("error");
      setChannexMsg("Không gọi được route kiểm tra của ứng dụng.");
    }
  }

  // ----- LOAD real channel state from Supabase -----
  const loadChannelState = useCallback(async () => {
      const [plansRes, blocksRes, typesRes, connRes, roomsRes] = await Promise.all([
        supabase.from("rate_plans").select("channel_code, channex_id, room_type_id, active").eq("hotel_id", HOTEL_ID),
        supabase.from("inventory_blocks").select("id, scope, channel_code, room_type_id, reason").eq("hotel_id", HOTEL_ID),
        supabase.from("room_types").select("id").eq("hotel_id", HOTEL_ID),
        supabase.from("channel_connections").select("settings, external_property_id").eq("hotel_id", HOTEL_ID).eq("provider", "channex").maybeSingle(),
        supabase.from("rooms").select("room_type_id").eq("hotel_id", HOTEL_ID),
      ]);
      const roomTypeSet = new Set((roomsRes.data ?? []).map((r) => r.room_type_id));
      const sellableIds = (typesRes.data ?? []).map((t) => t.id).filter((tid) => roomTypeSet.has(tid));
      const conn: Record<string, boolean> = {};
      const part: Record<string, string> = {};
      for (const c of CHANNELS.filter((x) => x.type === "ota")) {
        const mapped = sellableIds.filter((tid) => (plansRes.data ?? []).some((p) => p.channel_code === c.code && p.room_type_id === tid && p.channex_id)).length;
        conn[c.code] = !!connRes.data?.external_property_id && sellableIds.length > 0 && mapped === sellableIds.length;
        if (mapped > 0 && !conn[c.code]) part[c.code] = `Kết nối một phần ${mapped}/${sellableIds.length} loại`;
      }
      const direct: Record<string, { mapped: number; total: number }> = {};
      for (const c of CHANNELS.filter((x) => x.type !== "ota")) {
        direct[c.code] = {
          total: sellableIds.length,
          mapped: sellableIds.filter((tid) => (plansRes.data ?? []).some((p: any) => p.channel_code === c.code && p.room_type_id === tid && p.active !== false)).length,
        };
      }
      setDirectPackages(direct);
      setConnected(conn);
      setPartial(part);
      setOffBlocks(
        (blocksRes.data ?? [])
          .filter((b) => b.scope === "channel" && b.reason === OFF_REASON)
          .map((b) => ({ id: b.id, channelCode: b.channel_code ?? "", roomTypeId: b.room_type_id }))
      );
      setRoomTypeIds((typesRes.data ?? []).map((t) => t.id));
      const settings = (connRes.data?.settings ?? {}) as Record<string, any>;
      setLastSyncAt(settings.last_sync_at ?? null);
      setLastSyncByChannel((settings.last_sync_by_channel ?? {}) as Record<string, string>);
      setLoading(false);
  }, [HOTEL_ID]);

  useEffect(() => { void loadChannelState(); }, [loadChannelState]);
  // Thiet lap/dong bo Channex o the phia tren xong thi tai lai the OTA ngay.
  useEffect(() => {
    const reload = () => { void loadChannelState(); };
    window.addEventListener("channex-setup-complete", reload);
    window.addEventListener("channex-sync-complete", reload);
    return () => {
      window.removeEventListener("channex-setup-complete", reload);
      window.removeEventListener("channex-sync-complete", reload);
    };
  }, [loadChannelState]);

  // Gio dong bo rieng tung kenh (CHANSYNC19): kenh co trong ban do thi
  // dung gio cua no; kenh chua tung duoc dong bo thi "chưa từng". Du
  // lieu cu chua co ban do thi tam dung gio chung cu cho moi kenh.
  const syncTimeFor = (code: string): string | null => {
    if (lastSyncByChannel[code]) return lastSyncByChannel[code];
    if (Object.keys(lastSyncByChannel).length === 0) return lastSyncAt;
    return null;
  };

  const isOff = (code: string) => offBlocks.some((b) => b.channelCode === code);
  const isSelling = (code: string) => !!connected[code] && !isOff(code) && !!syncTimeFor(code);

  // Tat ban = tao block dong ban theo kenh cho moi loai phong (365 ngay), bat lai = xoa cac block do.
  async function setSelling(code: string, sell: boolean) {
    if (!canStopSell) { showToast("Vai của bạn chỉ xem kênh bán — đóng/mở bán cần quyền FO Supervisor trở lên.", "error"); return; }
    if (!connected[code] || busyCode) return;
    setBusyCode(code);
    const today = isoDay(new Date());
    const to = addDaysStr(today, OFF_DAYS);
    if (!sell) {
      const missing = roomTypeIds.filter(
        (tid) => !offBlocks.some((b) => b.channelCode === code && b.roomTypeId === tid)
      );
      const accountId = missing.length > 0 ? await hotelAccountId(HOTEL_ID) : null;
      if (missing.length > 0 && !accountId) {
        showToast("Không đọc được tài khoản của khách sạn nên chưa tắt bán được. Đăng nhập lại rồi thử lại.", "error");
        setBusyCode(null);
        return;
      }
      const rows = missing.map((tid) => ({
        id: `ib-off-${code}-${tid}`,
        hotel_id: HOTEL_ID, account_id: accountId,
        scope: "channel", channel_code: code, room_type_id: tid,
        from_date: today, to_date: to, reason: OFF_REASON,
      }));
      if (rows.length > 0) {
        const { error } = await supabase.from("inventory_blocks").insert(rows);
        if (error) { showToast("Tắt bán không thành công: " + error.message, "error"); setBusyCode(null); return; }
        setOffBlocks((prev) => [
          ...prev,
          ...rows.map((r) => ({ id: r.id, channelCode: code, roomTypeId: r.room_type_id })),
        ]);
      }
      queueChannexDates(rangeDates(today, to), HOTEL_ID);
    } else {
      const doomed = offBlocks.filter((b) => b.channelCode === code);
      if (doomed.length > 0) {
        const { error } = await supabase.from("inventory_blocks").delete().in("id", doomed.map((b) => b.id));
        if (error) { showToast("Mở bán lại không thành công: " + error.message, "error"); setBusyCode(null); return; }
        setOffBlocks((prev) => prev.filter((b) => !doomed.some((d) => d.id === b.id)));
      }
      queueChannexDates(rangeDates(today, to), HOTEL_ID);
    }
    setBusyCode(null);
  }

  return (
    <div>
      <h1 className="text-2xl font-bold text-ink">Kênh bán</h1>
      <p className="mt-1 text-sm text-muted">
        Các OTA nối qua Channex — một kết nối tới Channex là đủ cho mọi OTA. Website và Lễ tân bán trực tiếp trong PMS.
      </p>

      <ChannexHealth />

      {/* Channex account box */}
      <div className="cb-card mt-5 p-5">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-ink">Tài khoản Channex</h2>
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${channexStatus === "ok" ? "bg-success-soft text-success" : channexStatus === "error" ? "bg-danger-soft text-danger" : "bg-[var(--nui-bg)] text-muted"}`}>
            {channexStatus === "ok" ? "● Kết nối tốt" : channexStatus === "error" ? "● Kết nối lỗi" : channexStatus === "checking" ? "● Đang kiểm tra..." : "○ Chưa kiểm tra"}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm text-ink">
            Môi trường (đọc từ máy chủ)
            <select value={environment} disabled className={`${inputCls} mt-1 block opacity-70`}>
              <option value="staging">Staging (thử nghiệm)</option>
              <option value="production">Production (chạy thật)</option>
            </select>
          </label>
          <div className="flex-1 rounded-lg bg-primary-soft px-3 py-2 text-sm text-muted">
            API key được đọc từ file <b className="text-ink">.env.local</b> phía máy chủ —
            trình duyệt không bao giờ nhìn thấy key.
          </div>
          <button
            onClick={testChannex}
            disabled={!canChannelsEdit || (channexStatus === "checking")}
            className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-60"
          >
            {channexStatus === "checking" ? "Đang kiểm tra..." : "Kiểm tra kết nối"}
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">
          Đang ở môi trường <b className="text-ink">{environment}</b>:
          {environment === "staging" ? " dùng để học và test, không bán phòng thật." : " bán phòng thật — cần qua kiểm duyệt (certification) của Channex."}
        </p>
        {channexMsg && (
          <p className={`mt-2 rounded-lg px-3 py-2 text-sm ${channexStatus === "ok" ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}>
            {channexMsg}
          </p>
        )}
        {channexProps.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm text-ink">
            {channexProps.map((pr) => (
              <li key={pr.id} className="flex items-center gap-1.5 rounded-lg bg-primary-soft px-3 py-1.5">
                <IconBuilding className="h-4 w-4 shrink-0" /> {pr.title} <span className="text-xs text-muted">({pr.id})</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ChannexSetup />
      <ChannexSync />
      <ChannexBookings />

      {/* one card per channel — real state from the DB */}
      {loading ? (
        <p className="mt-5 text-sm text-muted">Đang tải trạng thái kênh...</p>
      ) : (
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {CHANNELS.map((c) => {
            const isOta = c.type === "ota";
            if (!isOta) {
              const pkg = directPackages[c.code] ?? { mapped: 0, total: 0 };
              const ready = pkg.total > 0 && pkg.mapped === pkg.total;
              return (
                <div key={c.code} className="cb-card p-5">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold text-ink">{c.name}</div>
                      <div className="text-xs text-muted">
                        {c.type === "direct" ? "Kênh trực tiếp" : "Tại quầy"}
                      </div>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${ready ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
                      {pkg.total === 0 ? "Chưa có loại có phòng" : ready ? `Đủ gói ${pkg.mapped}/${pkg.total} loại` : `Thiếu gói ${pkg.mapped}/${pkg.total} loại`}
                    </span>
                  </div>
                  <p className="mt-4 text-sm text-muted">
                    {ready
                      ? "Bán trực tiếp trong PMS — không qua Channex, không cần kết nối."
                      : pkg.total === 0
                        ? "Tạo loại phòng và phòng vật lý trước; gói trực tiếp sẽ tự có theo loại phòng."
                        : "Còn loại có phòng chưa có gói đang bật — tạo/bật gói ở Lịch giá trước khi bán kênh này."}
                  </p>
                </div>
              );
            }
            const on = isSelling(c.code);
            const conn = !!connected[c.code];
            return (
              <div key={c.code} className="cb-card p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-bold text-ink">{c.name}</div>
                    <div className="text-xs text-muted">OTA — qua Channex</div>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${conn ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}>
                    {conn ? "Đã kết nối" : partial[c.code] ?? "Chưa kết nối"}
                  </span>
                </div>

                <div className="mt-4 space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-muted">Đang bán trên kênh này</span>
                    <button
                      onClick={() => setSelling(c.code, !on)}
                      disabled={!canStopSell || (!conn || busyCode === c.code)}
                      className={`h-6 w-11 rounded-full p-0.5 transition ${on ? "bg-success" : "bg-line"} disabled:opacity-50`}
                      title={conn ? "Bật/tắt bán trên kênh này (đẩy stop-sell lên Channex)" : "Cần tạo cấu trúc trên Channex trước"}
                    >
                      <span className={`block h-5 w-5 rounded-full bg-surface transition ${on ? "translate-x-5" : ""}`} />
                    </button>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted">Phần trăm cộng thêm</span>
                    <span className="text-ink">Đặt ở Lịch giá</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted">Đồng bộ gần nhất</span>
                    <span className="text-ink">{relTime(syncTimeFor(c.code))}</span>
                  </div>
                </div>

                {!conn && (
                  <p className="mt-4 rounded-lg bg-primary-soft px-3 py-2 text-[13px] text-muted">
                    Chưa có gói giá trên Channex — nhập giá ở Lịch giá rồi bấm “Tạo cấu trúc trên Channex” ở thẻ phía trên.
                  </p>
                )}
                {conn && !on && (
                  <p className="mt-4 rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-warning">
                    {isOff(c.code) ? "Đang tắt bán trên kênh này (đã đẩy stop-sell lên Channex)." : "Đã nối đủ gói nhưng chưa đồng bộ lần nào — bấm Đồng bộ ngay ở thẻ phía trên rồi mới tính là đang bán."}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <p className="mt-4 text-xs text-muted">
        Trạng thái kênh đọc từ dữ liệu thật: đã kết nối = có property Channex và đủ gói cho mọi loại có phòng; đang bán = đã kết nối, không tắt bán và đã đồng bộ thật ít nhất một lần.
        Tắt/bật xong nên bấm “Đồng bộ ngay” ở thẻ phía trên để đẩy ngay, nếu không hàng đợi tự đẩy dần trong vài phút.
      </p>
    </div>
  );
}
