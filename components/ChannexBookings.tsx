"use client";
// AUDIT1281-20261226 — don test phai tu ve qua webhook; keo tay chi la du phong.
// AUDIT1256-20261223 — Keo don can channels.sync; tao don test can channels.edit (Admin).
// AUDIT1222-20261221 — gui token dang nhap + hotelId cho route test-booking.
// MVP1A-20261218 — keo don chay phia may chu (bo xu ly chung webhook/keo bu); trinh duyet chi bam nut + hien ket qua.
// EARLYOUT2 — revision sua/huy don dang o/da tra chi luu cho duyet, khong ghi de.

import { useEffect, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { sessionAuthHeaders } from "@/lib/current-account"; // AUDIT1222-20261221
import { useParams } from "next/navigation";

// CHANNEW1 — nghe su kien thiet lap xong de mo keo don ngay, khong can tai lai trang.
// Moi lan keo don ve (moi / sua / huy) deu ghi 1 dong vao audit_logs (action booking_pulled),
// don sua ghi ro ngay cu -> ngay moi de thay ngay bi kenh de ve.
// Keo revision tu Channex → doi chieu mapping → ghi don vao Supabase → ghi nhat ky revision → ack; don moi = confirmed, sua = cap nhat, huy = cancelled.
// Don kenh thu ho bat dau voi da thu = 0 (kenh no tien KS); keo lai khong bao gio ghi de paid_amount.


function addDaysStr(base: Date, days: number): string {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

type TestVariant = "offline" | "bookingcom" | "expedia" | "airbnb" | "agoda";

// 3 nut test cho tung OTA rieng (Expedia / Airbnb / Agoda), giong het nut Booking.com — kenh thu ho (payment_collect = "ota"),
// chi khac ten OTA de PMS gan dung kenh khi keo ve.
const TEST_VARIANTS: Record<TestVariant, { ota: string; label: string; btn: string }> = {
  offline: { ota: "Offline", label: "đơn trực tiếp", btn: "Tạo đơn test trên Channex" },
  bookingcom: { ota: "Booking.com", label: "Booking.com (kênh thu hộ)", btn: "Tạo đơn test Booking.com (kênh thu hộ)" },
  expedia: { ota: "Expedia", label: "Expedia (kênh thu hộ)", btn: "Tạo đơn test Expedia (kênh thu hộ)" },
  airbnb: { ota: "Airbnb", label: "Airbnb (kênh thu hộ)", btn: "Tạo đơn test Airbnb (kênh thu hộ)" },
  agoda: { ota: "Agoda", label: "Agoda (kênh thu hộ)", btn: "Tạo đơn test Agoda (kênh thu hộ)" },
};
const OTA_VARIANTS: TestVariant[] = ["bookingcom", "expedia", "airbnb", "agoda"];

export default function ChannexBookings() {
  // Khach san lay tu URL khi co, khong thi dung khach san da luu theo tab.
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canSync = perms.can("channels.sync");
  const canEdit = perms.can("channels.edit");
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string>("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<string[]>([]);

  useEffect(() => {
    const loadProperty = () => {
      supabase
        .from("channel_connections")
        .select("external_property_id, status")
        .eq("hotel_id", HOTEL_ID).eq("provider", "channex")
        .maybeSingle()
        .then(({ data }) => {
          setPropertyId(data?.status === "connected" ? data.external_property_id : null);
        });
    };
    loadProperty();
    window.addEventListener("channex-setup-complete", loadProperty);
    return () => window.removeEventListener("channex-setup-complete", loadProperty);
  }, [HOTEL_ID]);

  async function createTestBooking(variant: TestVariant = "offline") {
    if (!canEdit) { setError("Tạo đơn test Channex cần quyền nối kênh (Admin)."); return; }
    if (!propertyId) return;
    setBusy("test:" + variant);
    setError(null);
    setMessage(null);
    try {
      const [typesRes, plansRes, hotelRes] = await Promise.all([
        supabase.from("room_types").select("id, channex_id").eq("hotel_id", HOTEL_ID).not("channex_id", "is", null),
        supabase.from("rate_plans").select("id, channex_id, room_type_id").eq("hotel_id", HOTEL_ID).not("channex_id", "is", null),
        supabase.from("hotels").select("currency").eq("id", HOTEL_ID).single(),
      ]);
      const typeRow = (typesRes.data ?? [])[0];
      const planRow = (plansRes.data ?? []).find((p) => p.room_type_id === typeRow?.id);
      const typeId = typeRow?.channex_id;
      const planId = planRow?.channex_id;
      const currency = hotelRes.data?.currency ?? "VND";
      const dayRate = currency === "USD" ? "100.00" : "1000000.00";
      if (!typeId || !planId)
        throw new Error("Chưa mapping loại phòng/gói giá trên Channex — chạy Bước 1 và 2 trước.");
      const now = new Date();
      const d1 = addDaysStr(now, 3);
      const d2 = addDaysStr(now, 4);
      const d3 = addDaysStr(now, 5);
      const code = "TEST" + String(Date.now()).slice(-6);
      const res = await fetch("/api/channex/test-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await sessionAuthHeaders()) },
        body: JSON.stringify({
          hotelId: HOTEL_ID,
          booking: {
            property_id: propertyId,
            ota_name: TEST_VARIANTS[variant].ota,
            ota_reservation_code: code,
            arrival_date: d1,
            departure_date: d3,
            arrival_hour: "15:00",
            currency,
            payment_collect: variant === "offline" ? "property" : "ota",
            customer: {
              name: "Khách",
              surname: "Test Channex",
              phone: "0900000000",
              mail: "test@example.com",
            },
            rooms: [
              {
                room_type_id: typeId,
                rate_plan_id: planId,
                days: { [d1]: dayRate, [d2]: dayRate },
                occupancy: { adults: 2, children: 0, infants: 0, ages: [] },
                guests: [{ name: "Khách", surname: "Test Channex" }],
                services: [],
                taxes: [],
              },
            ],
            services: [],
          },
        }),
      });
      const json = await res.json();
      if (!json.ok)
        throw new Error(
          json.error +
            " — Nếu lỗi nhắc tới app/quyền, vào staging.channex.io, mở khách sạn → mục Apps và cài app «Booking CRS», rồi thử lại."
        );
      setMessage(
        `Đã tạo đơn test ${TEST_VARIANTS[variant].label} trên Channex (mã OTA ${code}, ở ${d1} → ${d3}). Không bấm kéo tay vội: đợi khoảng 1–2 phút rồi kiểm tra trang Đặt phòng để chứng minh webhook tự đưa đơn về. Nếu chưa về, xem bước Nhận đơn tự động ở thẻ Thiết lập Channex; nút kéo tay chỉ là dự phòng.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Tạo đơn test thất bại");
    } finally {
      setBusy("");
    }
  }

  async function pullBookings() {
    if (!canSync) { setError("Vai của bạn chỉ xem kênh bán — kéo đơn cần quyền FO Supervisor trở lên."); return; }
    if (!propertyId) return;
    setBusy("pull");
    setError(null);
    setMessage(null);
    setLines([]);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Bạn chưa đăng nhập.");
      const res = await fetch("/api/channex/pull", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ hotelId: HOTEL_ID }),
      });
      const json = await res.json().catch(() => null);
      if (!json?.ok) throw new Error(json?.error ?? "Kéo đơn thất bại");
      const out = (json.lines ?? []) as string[];
      setLines(out);
      if (json.skipped) {
        setMessage(`Chưa kéo được: ${json.skipped}`);
        return;
      }
      const c = json.counts ?? { new: 0, modified: 0, cancelled: 0, pending: 0, alert: 0, failed: 0 };
      if ((json.feedCount ?? 0) === 0 && out.length === 0) {
        setMessage("Chưa có đơn mới nào trên Channex. Đơn kênh cũng tự về qua webhook/kéo bù định kỳ, không cần bấm nút này.");
        return;
      }
      setMessage(
        `Đã nhận từ Channex: ${c.new} đơn mới, ${c.modified} đơn sửa, ${c.cancelled} đơn huỷ${c.pending ? `, ${c.pending} sửa đổi chờ duyệt ở chi tiết đơn` : ""}${c.alert ? `, ${c.alert} đơn cần xử lý tay (xem dòng ⚠️)` : ""}. Xem ở trang Đặt phòng / Lịch phòng.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nhận đơn thất bại");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="cb-card" style={{ padding: 16 }}>
      <div style={{ fontWeight: 700, fontSize: 15 }}>Nhận đơn từ Channex</div>
      <p style={{ color: "var(--nui-text-muted)", fontSize: 13, margin: "6px 0 12px" }}>
        Đơn đặt trên các kênh bán (qua Channex) sẽ được kéo về PMS tại đây. Đơn đã lưu thành công
        mới được báo đã nhận cho Channex, kéo lại không bị trùng.
      </p>
      {!propertyId ? (
        <div style={{ color: "var(--nui-warning)", fontSize: 13 }}>
          Chưa kết nối Channex — hãy chạy Bước 1 ở thẻ phía trên trước.
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            className="cb-btn-primary"
            onClick={pullBookings}
            disabled={!canSync || (busy !== "")}
            style={{ padding: "8px 14px", fontSize: 13 }}
          >
            {busy === "pull" ? "Đang kéo đơn..." : "Kéo đơn mới về PMS"}
          </button>
          <button
            className="cb-btn-ghost"
            onClick={() => createTestBooking()}
            disabled={!canEdit || (busy !== "")}
            style={{ padding: "8px 14px", fontSize: 13 }}
          >
            {busy === "test:offline" ? "Đang tạo..." : "Tạo đơn test trên Channex"}
          </button>
          {OTA_VARIANTS.map((v) => (
            <button
              key={v}
              className="cb-btn-ghost"
              onClick={() => createTestBooking(v)}
              disabled={!canEdit || (busy !== "")}
              style={{ padding: "8px 14px", fontSize: 13 }}
            >
              {busy === "test:" + v ? "Đang tạo..." : TEST_VARIANTS[v].btn}
            </button>
          ))}
        </div>
      )}
      {message && (
        <div
          style={{
            marginTop: 12,
            background: "var(--nui-success-soft)",
            color: "var(--nui-success)",
            borderRadius: 8,
            padding: "8px 10px",
            fontSize: 13,
          }}
        >
          {message}
        </div>
      )}
      {lines.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 13, color: "var(--nui-text)", lineHeight: 1.7 }}>
          {lines.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      )}
      {error && (
        <div
          style={{
            marginTop: 12,
            background: "var(--nui-danger-soft)",
            color: "var(--nui-danger)",
            borderRadius: 8,
            padding: "8px 10px",
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
}
