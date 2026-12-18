"use client";
// HEALTHFIX2-20261218 — components/ChannexHealth.tsx
// The trang thai tu dong hoa may chu tren trang Kênh bán: hang doi gui,
// hop thu don kenh, lan nhan/gui cuoi + cau hinh may chu (/api/health).
// Hang doi trong KHONG duoc bao xanh neu may chu thieu khoa.

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { useParams } from "next/navigation";

type ServerConfig = {
  channexApiKey: boolean;
  serviceRoleKey: boolean;
  webhookSecret: boolean;
  webhookHmacSecret: boolean;
  cronSecret: boolean;
};

type Health = {
  outPending: number;
  outSending: number;
  outFailed: number;
  inboxPending: number;
  inboxAlert: number;
  inboxFailed: number;
  lastReceivedAt: string | null;
  lastSyncAt: string | null;
  alertLines: string[];
  needsSql: boolean;
};

function relTime(iso: string | null): string {
  if (!iso) return "chưa từng";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "vừa xong";
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return `${Math.floor(hours / 24)} ngày trước`;
}

export default function ChannexHealth() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const [health, setHealth] = useState<Health | null>(null);
  const [config, setConfig] = useState<ServerConfig | "unknown" | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    // Chi doc co/khong co khoa (boolean), khong bao gio co gia tri khoa.
    try {
      const res = await fetch(`/api/health?t=${Date.now()}`, { cache: "no-store", headers: { "Cache-Control": "no-cache" } });
      const body = await res.json().catch(() => null);
      setConfig(body?.config ? { ...(body.config as ServerConfig), cronSecret: body.ready ? true : (body.config as ServerConfig).cronSecret } : "unknown");
    } catch {
      setConfig("unknown");
    }
    const countOf = async (table: string, build: (q: any) => any) => {
      const { count, error } = await build(
        supabase.from(table).select("id", { count: "exact", head: true })
      );
      return { count: count ?? 0, error };
    };
    const [outPending, outSending, outFailed, inboxPending, inboxAlert, inboxFailed, lastInbox, alerts, conn] =
      await Promise.all([
        countOf("channex_outbox", (q) => q.eq("hotel_id", HOTEL_ID).eq("status", "pending")),
        countOf("channex_outbox", (q) => q.eq("hotel_id", HOTEL_ID).eq("status", "sending")),
        countOf("channex_outbox", (q) => q.eq("hotel_id", HOTEL_ID).eq("status", "failed")),
        countOf("channex_inbox", (q) => q.eq("hotel_id", HOTEL_ID).in("status", ["pending", "processing"])),
        countOf("channex_inbox", (q) => q.eq("hotel_id", HOTEL_ID).eq("status", "alert")),
        countOf("channex_inbox", (q) => q.eq("hotel_id", HOTEL_ID).eq("status", "failed")),
        supabase.from("channex_inbox").select("received_at").eq("hotel_id", HOTEL_ID)
          .order("received_at", { ascending: false }).limit(1).maybeSingle(),
        supabase.from("channex_inbox").select("last_error, received_at").eq("hotel_id", HOTEL_ID)
          .eq("status", "alert").order("received_at", { ascending: false }).limit(5),
        supabase.from("channel_connections").select("settings").eq("hotel_id", HOTEL_ID)
          .eq("provider", "channex").maybeSingle(),
      ]);
    const settings = (conn.data?.settings ?? {}) as Record<string, unknown>;
    setHealth({
      outPending: outPending.count,
      outSending: outSending.count,
      outFailed: outFailed.count,
      inboxPending: inboxPending.count,
      inboxAlert: inboxAlert.count,
      inboxFailed: inboxFailed.count,
      lastReceivedAt: (lastInbox.data?.received_at as string | undefined) ?? null,
      lastSyncAt: (settings.last_sync_at as string | undefined) ?? null,
      alertLines: (alerts.data ?? []).map((a: any) => String(a.last_error ?? "Đơn kênh cần xử lý tay")),
      needsSql: !!inboxPending.error,
    });
  }, [HOTEL_ID]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60000);
    return () => clearInterval(t);
  }, [load]);

  const problems = health
    ? health.outFailed + health.inboxAlert + health.inboxFailed
    : 0;
  const waiting = health ? health.outPending + health.outSending + health.inboxPending : 0;
  // Thieu khoa nhan don = hong that (do). Thieu webhook/cron = keo tay duoc,
  // tu dong chua bat (vang, cho VPS). Khong doc duoc cau hinh = khong bao xanh.
  const cfg = config && config !== "unknown" ? config : null;
  const configCritical = !!cfg && (!cfg.channexApiKey || !cfg.serviceRoleKey);
  const configAutoMissing =
    !!cfg && (!cfg.cronSecret || (!cfg.webhookSecret && !cfg.webhookHmacSecret));
  const configUnknown = config === "unknown";
  const configLine = configCritical
    ? `⛔ Máy chủ chưa nhận được đơn kênh: thiếu ${[
        cfg && !cfg.channexApiKey ? "khóa Channex" : "",
        cfg && !cfg.serviceRoleKey ? "khóa máy chủ (SUPABASE_SERVICE_ROLE_KEY)" : "",
      ].filter(Boolean).join(" + ")} trong .env.local — thêm khóa rồi khởi động lại máy chủ.`
    : configAutoMissing
      ? "🟡 Kéo đơn tay được, tự động chưa bật: máy chủ còn thiếu khóa webhook/cron (phần này chờ VPS + HTTPS). Đóng tab PMS thì đơn chưa tự về."
      : configUnknown
        ? "🟡 Chưa đọc được cấu hình máy chủ (/api/health) nên chưa khẳng định tự động hoá đã sẵn sàng."
        : null;

  return (
    <div className="cb-card" style={{ padding: 16, marginTop: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ fontWeight: 700, fontSize: 15 }}>Tự động hoá máy chủ</div>
        <button
          className="cb-btn-ghost"
          disabled={busy}
          style={{ padding: "6px 12px", fontSize: 13 }}
          onClick={async () => { setBusy(true); await load(); setBusy(false); }}
        >
          {busy ? "Đang tải..." : "Làm mới"}
        </button>
      </div>
      <p style={{ color: "var(--nui-text-muted)", fontSize: 13, margin: "6px 0 12px" }}>
        Đơn kênh tự về qua webhook + kéo bù 15 phút/lần, giá/tồn tự gửi từ máy chủ —
        đóng tab PMS vẫn chạy (khi máy chủ đã cấu hình cron + webhook).
      </p>
      {!health ? (
        <div style={{ fontSize: 13, color: "var(--nui-text-muted)" }}>Đang tải trạng thái...</div>
      ) : health.needsSql ? (
        <div style={{ fontSize: 13, color: "var(--nui-warning)" }}>
          Chưa chạy SQL 56 nên chưa có hộp thư đơn kênh — chạy SQL 56 trước, rồi dán các file MVP1A.
        </div>
      ) : (
        <>
          <div
            style={{
              borderRadius: 8, padding: "8px 10px", fontSize: 13,
              background: configCritical || problems > 0 ? "#fdecec" : waiting > 0 || configLine ? "#fef3c7" : "#e6f7f0",
              color: configCritical || problems > 0 ? "#b42318" : waiting > 0 || configLine ? "#92400e" : "#067647", border: `1px solid ${configCritical || problems > 0 ? "#f5b5b5" : waiting > 0 || configLine ? "#f59e0b" : "#a6e8c8"}`, fontWeight: 600,
            }}
          >
            {configCritical
              ? configLine
              : problems > 0
                ? `⚠️ Có ${problems} việc cần xử lý tay (xem bên dưới).`
                : waiting > 0
                  ? `⏳ Đang chờ xử lý ${waiting} việc — máy chủ tự làm, không cần bấm gì.`
                  : configLine
                    ? "Hàng đợi trống, nhưng tự động hoá chưa sẵn sàng hẳn (xem dòng dưới)."
                    : "✓ Mọi việc đã xong: không có đơn chờ, không có mục gửi chờ."}
          </div>
          {configLine && !configCritical && (
            <div style={{ fontSize: 13, color: "var(--nui-warning)", marginTop: 8 }}>{configLine}</div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8, marginTop: 12, fontSize: 13 }}>
            <div>Hàng đợi gửi giá/tồn: <b>{health.outPending} chờ</b>{health.outSending ? `, ${health.outSending} đang gửi` : ""}{health.outFailed ? `, ${health.outFailed} lỗi hẳn` : ""}</div>
            <div>Hộp thư đơn kênh: <b>{health.inboxPending} chờ</b>{health.inboxAlert ? `, ${health.inboxAlert} cần xử lý tay` : ""}{health.inboxFailed ? `, ${health.inboxFailed} đang thử lại` : ""}</div>
            <div>Nhận đơn kênh gần nhất: <b>{relTime(health.lastReceivedAt)}</b></div>
            <div>Gửi giá/tồn gần nhất: <b>{relTime(health.lastSyncAt)}</b></div>
          </div>
          {health.alertLines.length > 0 && (
            <div style={{ marginTop: 10, fontSize: 13, color: "var(--nui-danger)", lineHeight: 1.7 }}>
              {health.alertLines.map((l, i) => <div key={i}>⚠️ {l}</div>)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
