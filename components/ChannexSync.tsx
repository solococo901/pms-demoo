"use client";
// AUDIT1273-20261225 — dong bo xong bao trang Kenh ban tai lai the OTA + gio dong bo.
// AUDIT1256-20261223 — Dong bo Channex can channels.sync (FO Supervisor tro len); FO chi xem.

// AUDIT1222-20261221 — gui token dang nhap + hotelId cho route sync; ma tai khoan lay tu toa, bo ma demo.
// CHANCERT4-20261221 — full sync ghi nen da gui de luu y het khong gui trung.
// CHANCERT1-20261221 — hien + luu ma task full sync de dien form chung nhan.
// CHANNEW1 — nghe su kien thiet lap xong de mo nut dong bo ngay, khong can tai lai trang.
// Tinh gia tri bang lib/channex-compute (dung chung voi hang doi tu dong) cho cua so 30 ngay tu hom nay, gui qua /api/channex/sync.
// Doi sang token toi gian 2026-11-21.

import { useEffect, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { hotelAccountId, sessionAuthHeaders } from "@/lib/current-account"; // AUDIT1222-20261221
import { useParams } from "next/navigation";
import { addDaysStr, computeChannexValues, isoDay } from "@/lib/channex-compute";
import { connectedChannelCodes, stampSyncTimes, recordChannexSentBaseline } from "@/lib/channex-outbox";


export default function ChannexSync() {
  // Khach san lay tu URL khi co, khong thi dung khach san da luu theo tab.
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const canSync = useHotelPermissions(HOTEL_ID).can("channels.sync");
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [days, setDays] = useState(30);

  useEffect(() => {
    const loadProperty = async () => {
      const { data } = await supabase
        .from("channel_connections").select("external_property_id")
        .eq("hotel_id", HOTEL_ID).eq("provider", "channex").maybeSingle();
      setPropertyId(data?.external_property_id ?? null);
      setLoading(false);
    };
    void loadProperty();
    window.addEventListener("channex-setup-complete", loadProperty);
    return () => window.removeEventListener("channex-setup-complete", loadProperty);
  }, [HOTEL_ID]);

  async function runSync() {
    if (!canSync) { setError("Vai của bạn chỉ xem kênh bán — đồng bộ cần quyền FO Supervisor trở lên."); return; }
    if (!propertyId) return;
    setBusy(true);
    setMsg("");
    setError("");
    setWarnings([]);
    try {
      const start = isoDay(new Date());
      const dates = Array.from({ length: days }, (_, i) => addDaysStr(start, i));
      const { availability, restrictions } = await computeChannexValues(dates, HOTEL_ID);
      const res = await fetch("/api/channex/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await sessionAuthHeaders()) },
        body: JSON.stringify({ hotelId: HOTEL_ID, propertyId, availability, restrictions }),
      });
      const data = await res.json();
      if (!data.ok) {
        // CHANFIX26: loi mot nua — bao luon phan da gui duoc len
        // Channex, de biet chi phan loi can gui lai.
        const sentParts: string[] = [];
        if (data.availabilitySent > 0) sentParts.push(`${data.availabilitySent} giá trị tồn phòng`);
        if (data.restrictionsSent > 0) sentParts.push(`${data.restrictionsSent} giá trị giá/hạn chế`);
        setError(
          (data.error ?? "Đồng bộ thất bại.") +
            (sentParts.length > 0 ? ` — phần đã gửi lên Channex: ${sentParts.join(" + ")}.` : "")
        );
      } else {
        setMsg(
          `Đã đồng bộ lên Channex (${data.env}): ${data.availabilityValues ?? data.availabilitySent} giá trị tồn phòng (${data.availabilityCalls ?? "?"} lệnh) + ${data.restrictionsValues ?? data.restrictionsSent} giá trị giá/restrictions (${data.restrictionsCalls ?? "?"} lệnh), cho ${days} ngày từ ${start}. Mã task tồn: ${(data.availabilityTaskIds ?? []).join(", ") || "—"}. Mã task giá/hạn chế: ${(data.restrictionsTaskIds ?? []).join(", ") || "—"}.`
        );
        // CHANCERT4: nen da gui cho dedupe tung truong o hang doi.
        try { await recordChannexSentBaseline(HOTEL_ID, availability, restrictions); } catch { /* khong chan dong bo */ }
        try {
          const accountId = await hotelAccountId(HOTEL_ID);
          if (accountId) await supabase.from("channex_sync_runs").insert([
            { hotel_id: HOTEL_ID, account_id: accountId, kind: "availability", task_ids: data.availabilityTaskIds ?? [], values_count: data.availabilityValues ?? 0, api_calls: data.availabilityCalls ?? 0, status: "sent" },
            { hotel_id: HOTEL_ID, account_id: accountId, kind: "restrictions", task_ids: data.restrictionsTaskIds ?? [], values_count: data.restrictionsValues ?? 0, api_calls: data.restrictionsCalls ?? 0, status: "sent" },
          ]);
        } catch { /* chua chay SQL 63 */ }
        if (data.warningCount > 0) {
          setWarnings(
            (data.warnings ?? []).map((w: unknown) =>
              typeof w === "string" ? w : JSON.stringify(w).slice(0, 300)
            )
          );
        }
        // Ghi dau thoi gian theo tung kenh da ket noi (CHANSYNC19).
        try {
          const codes = await connectedChannelCodes(HOTEL_ID);
          await stampSyncTimes(HOTEL_ID, codes);
        } catch { /* dong bo da xong, chi loi ghi gio */ }
        window.dispatchEvent(new Event("channex-sync-complete"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Đồng bộ thất bại.");
    }
    setBusy(false);
  }

  return (
    <div className="cb-card mt-5 p-5">
      <h2 className="font-bold text-ink">Đồng bộ ARI lên Channex</h2>
      <p className="mt-1 text-sm text-muted">
        Đẩy <b>tồn phòng</b> (theo loại phòng) và <b>giá + restrictions</b> (theo gói giá OTA) cho số ngày tới được chọn bên dưới.
        Hai loại dữ liệu đi bằng hai lệnh riêng đúng chuẩn Channex. Gói kế thừa chỉ gửi restrictions — giá của chúng
        do Channex tự suy từ gói gốc. Thay đổi lẻ trong PMS nay đã tự động gửi qua hàng đợi (chip Channex ở góc màn hình);
        nút này dùng khi cần đồng bộ lại toàn bộ.
      </p>
      {loading ? (
        <p className="mt-3 text-sm text-muted">Đang tải...</p>
      ) : !propertyId ? (
        <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          Cần tạo cấu trúc trên Channex (thẻ phía trên) trước khi đồng bộ.
        </p>
      ) : (
        <div className="mt-4 flex items-center gap-3">
          <select disabled={!canSync}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded-lg border border-line bg-surface px-2 py-2 text-sm text-ink"
            title="Số ngày đồng bộ"
          >
            <option value={30}>30 ngày tới</option>
            <option value={500}>500 ngày (toàn bộ — dùng cho kiểm định)</option>
          </select>
          <button onClick={runSync} disabled={!canSync || (busy)} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-60">
            {busy ? "Đang đồng bộ..." : "Đồng bộ ngay"}
          </button>
          <span className="text-xs text-muted">Đồng bộ toàn bộ (full sync) — an toàn khi bấm lại nhiều lần.</span>
        </div>
      )}
      {msg && <p className="mt-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{msg}</p>}
      {error && <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      {warnings.length > 0 && (
        <div className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          <p className="font-medium">Channex trả về cảnh báo cho một số giá trị:</p>
          {warnings.map((w, i) => <p key={i} className="mt-1 break-all text-xs">{w}</p>)}
        </div>
      )}
    </div>
  );
}
