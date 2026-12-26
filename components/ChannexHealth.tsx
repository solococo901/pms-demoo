// AUDIT1281-20261226 — webhook phai dung cho dung toa, khong chi co khoa tren may chu.
// AUDIT1256-20261223 — Suc khoe chi xem; link Kiem dem/Cai dat/Nhat ky theo quyen xem tuong ung.
// WEBHOOK1-20261221 — trang thai webhook Vercel.
// CHANCERT3-20261221 — hien 10 luot gui gan nhat kem ma task lam bang chung.
"use client";
// CHANCERT2-20261221 — luot gui gom theo dot (cung 2 giay = 1 dot), moi nhat truoc.
// CHANCERT1-20261221 — hien ma task Channex gan nhat de dien form chung nhan.
// HEALTHPAGE2-20261221 — components/ChannexHealth.tsx
// Suc khoe he thong theo toa dang chon tren trang Kenh ban: hang doi/lỗi
// kenh, tu dong hoa may chu, kiem dem, email, sao luu. Trang thai doc tu
// du lieu that; chua co bang chung thi vang "chua chung minh", khong bia xanh.

import { useCallback, useEffect, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { useToast } from "@/components/Toast";
import { sessionAuthHeaders } from "@/lib/current-account";

type ServerConfig = {
  channexApiKey: boolean;
  channexEnv?: string;
  serviceRoleKey: boolean;
  webhookSecret: boolean;
  webhookHmacSecret: boolean;
  cronSecret: boolean;
  smtpConfigured?: boolean;
  publicAppUrl?: boolean;
};

type Health = {
  hotelName: string;
  businessDate: string | null;
  timezone: string;
  connected: boolean;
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
  lastAuditRunAt: string | null;
  lastAuditRunAuto: boolean | null;
  nightAuditUnknown: boolean;
  emailFailed7d: number;
  emailWaiting: number;
  lastEmailSentAt: string | null;
  lastEmailError: string | null;
  lastEmailFailedAt: string | null;
  emailUnknown: boolean;
  lastActivityAt: string | null;
  syncRuns: { kind: string; taskIds: string[]; values: number; calls: number; status: string; at: string }[];
};

type WebhookCoverage = {
  configured: boolean;
  scope: "property" | "global" | null;
  error: string | null;
};

type Tone = "green" | "yellow" | "red";

const TONE_STYLE: Record<Tone, { bg: string; fg: string; border: string; dot: string }> = {
  green: { bg: "#e6f7f0", fg: "#067647", border: "#a6e8c8", dot: "#12b76a" },
  yellow: { bg: "#fef3c7", fg: "#92400e", border: "#f59e0b", dot: "#f59e0b" },
  red: { bg: "#fdecec", fg: "#b42318", border: "#f5b5b5", dot: "#e5484d" },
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

function todayInTz(tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
  }
}

function fmtDate(iso: string | null): string {
  if (!iso) return "chưa có";
  const [y, m, d] = iso.split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

export default function ChannexHealth() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const { showToast } = useToast();
  const [health, setHealth] = useState<Health | null>(null);
  const [config, setConfig] = useState<ServerConfig | "unknown">("unknown");
  const [webhook, setWebhook] = useState<WebhookCoverage | "unknown" | null>(null);
  const [busy, setBusy] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    // Chi doc co/khong co khoa (boolean), khong bao gio co gia tri khoa.
    try {
      const res = await fetch(`/api/health?t=${Date.now()}`, { cache: "no-store", headers: { "Cache-Control": "no-cache" } });
      const body = await res.json().catch(() => null);
      setConfig(body?.config ? (body.config as ServerConfig) : "unknown");
    } catch {
      setConfig("unknown");
    }
    const countOf = async (table: string, build: (q: any) => any) => {
      const { count, error } = await build(
        supabase.from(table).select("id", { count: "exact", head: true })
      );
      return { count: count ?? 0, error };
    };
    const since7d = new Date(Date.now() - 7 * 86400000).toISOString();
    const [
      hotel, outPending, outSending, outFailed, inboxPending, inboxAlert, inboxFailed,
      lastInbox, alerts, conn, lastRun, emailFailed, emailWaiting, lastSent, lastFailed, lastActivity, syncRuns,
    ] = await Promise.all([
      supabase.from("hotels").select("name, business_date, timezone").eq("id", HOTEL_ID).maybeSingle(),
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
      supabase.from("channel_connections").select("settings, external_property_id").eq("hotel_id", HOTEL_ID)
        .eq("provider", "channex").maybeSingle(),
      supabase.from("night_audit_runs").select("created_at, auto").eq("hotel_id", HOTEL_ID)
        .order("created_at", { ascending: false }).limit(1).maybeSingle(),
      countOf("email_messages", (q) => q.eq("hotel_id", HOTEL_ID).eq("status", "failed").gte("updated_at", since7d)),
      countOf("email_messages", (q) => q.eq("hotel_id", HOTEL_ID).in("status", ["queued", "sending"])),
      supabase.from("email_messages").select("sent_at").eq("hotel_id", HOTEL_ID).eq("status", "sent")
        .order("sent_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("email_messages").select("error, updated_at").eq("hotel_id", HOTEL_ID).eq("status", "failed")
        .order("updated_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("audit_logs").select("created_at").eq("hotel_id", HOTEL_ID)
        .order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("channex_sync_runs").select("kind, task_ids, values_count, api_calls, status, created_at")
        .eq("hotel_id", HOTEL_ID).order("created_at", { ascending: false }).order("kind", { ascending: true }).limit(20),
    ]);
    const settings = (conn.data?.settings ?? {}) as Record<string, unknown>;
    if (conn.data?.external_property_id) {
      try {
        const res = await fetch(`/api/channex/webhook-config?hotelId=${encodeURIComponent(HOTEL_ID)}`, {
          headers: { ...(await sessionAuthHeaders()) },
          cache: "no-store",
        });
        const body = await res.json().catch(() => null);
        setWebhook(res.ok && body?.webhook ? (body.webhook as WebhookCoverage) : "unknown");
      } catch {
        setWebhook("unknown");
      }
    } else {
      setWebhook(null);
    }
    setHealth({
      hotelName: (hotel.data?.name as string | undefined) ?? HOTEL_ID,
      businessDate: (hotel.data?.business_date as string | null | undefined) ?? null,
      timezone: (hotel.data?.timezone as string | undefined) || "Asia/Ho_Chi_Minh",
      connected: !!conn.data?.external_property_id,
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
      lastAuditRunAt: (lastRun.data?.created_at as string | undefined) ?? null,
      lastAuditRunAuto: (lastRun.data?.auto as boolean | undefined) ?? null,
      nightAuditUnknown: !!lastRun.error || !!hotel.error,
      emailFailed7d: emailFailed.count,
      emailWaiting: emailWaiting.count,
      lastEmailSentAt: (lastSent.data?.sent_at as string | undefined) ?? null,
      lastEmailError: (lastFailed.data?.error as string | undefined) ?? null,
      lastEmailFailedAt: (lastFailed.data?.updated_at as string | undefined) ?? null,
      emailUnknown: !!(emailFailed.error || emailWaiting.error || lastSent.error || lastFailed.error),
      lastActivityAt: (lastActivity.data?.created_at as string | undefined) ?? null,
      syncRuns: ((syncRuns.data ?? []) as any[]).map((r) => ({
        kind: r.kind, taskIds: r.task_ids ?? [], values: r.values_count ?? 0,
        calls: r.api_calls ?? 0, status: r.status, at: r.created_at,
      })),
    });
    setUpdatedAt(new Date());
  }, [HOTEL_ID]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60000);
    const reload = () => { void load(); }; // AUDIT1273-20261225
    window.addEventListener("channex-setup-complete", reload);
    window.addEventListener("channex-sync-complete", reload);
    return () => {
      clearInterval(t);
      window.removeEventListener("channex-setup-complete", reload);
      window.removeEventListener("channex-sync-complete", reload);
    };
  }, [load]);

  const cfg = config && config !== "unknown" ? config : null;
  const configUnknown = config === "unknown";
  const configCritical = !!cfg && (!cfg.channexApiKey || !cfg.serviceRoleKey);
  const serverAutoMissing = !!cfg && (!cfg.cronSecret || (!cfg.webhookSecret && !cfg.webhookHmacSecret));
  const webhookMissing = !!health?.connected && webhook !== null && webhook !== "unknown" && !webhook.configured;
  const webhookUnknown = !!health?.connected && webhook === "unknown";
  const autoMissing = serverAutoMissing || webhookMissing || webhookUnknown;
  const smtpMissing = !!cfg && cfg.smtpConfigured === false;
  const smtpUnknown = !!cfg && cfg.smtpConfigured === undefined;
  const emailNeverSent = !!health && !health.lastEmailSentAt && !health.emailUnknown;
  const emailWaitingNow = !!health && health.emailWaiting > 0;
  const emailErrorIsLatest = !!health?.lastEmailError && (!health.lastEmailSentAt || (!!health.lastEmailFailedAt && health.lastEmailFailedAt > health.lastEmailSentAt));
  const today = health ? todayInTz(health.timezone) : "";
  const nightOverdue = !!health?.businessDate && health.businessDate < today;
  const nightFuture = !!health?.businessDate && health.businessDate > today;
  const channexProblems = health ? health.outFailed + health.inboxAlert + health.inboxFailed : 0;
  const channexWaiting = health ? health.outPending + health.outSending + health.inboxPending : 0;

  // Viec can lam, theo thu tu nghiem trong. Sao luu luon vang den khi co
  // bang chung sao luu + khoi phuc that (hien chua co nguon doc duoc).
  const todos: { tone: Tone; text: string }[] = [];
  if (health && !health.connected)
    todos.push({ tone: "yellow", text: "Tòa này chưa gắn mã property Channex — kênh OTA chưa bán được, tạo cấu trúc ở thẻ phía trên." });
  if (configCritical)
    todos.push({ tone: "red", text: `Máy chủ chưa nhận được đơn kênh: thiếu ${[cfg && !cfg.channexApiKey ? "khóa Channex" : "", cfg && !cfg.serviceRoleKey ? "khóa máy chủ (SUPABASE_SERVICE_ROLE_KEY)" : ""].filter(Boolean).join(" + ")} trong .env.local — thêm khóa rồi khởi động lại máy chủ.` });
  if (channexProblems > 0)
    todos.push({ tone: "red", text: `Có ${channexProblems} việc kênh cần xử lý tay (gửi lỗi hẳn / đơn kênh cảnh báo) — xem dòng cảnh báo bên dưới, lỗi kênh ảnh hưởng trực tiếp giá, tồn và đơn.` });
  if (nightOverdue)
    todos.push({ tone: "red", text: `Kiểm đêm quá hạn: ngày làm việc đang ${fmtDate(health?.businessDate ?? null)}, hôm nay ${fmtDate(today)} — vào Kiểm đêm chạy chốt ngày.` });
  if (webhookMissing)
    todos.push({ tone: "red", text: `Đơn kênh của tòa này chưa tự về: ${webhook && typeof webhook === "object" ? webhook.error ?? "webhook chưa đúng cấu hình" : "webhook chưa đúng cấu hình"}. Bấm “Bật nhận đơn tự động cho tòa này” ở thẻ Thiết lập Channex; trước mắt vẫn kéo tay được.` });
  if (webhookUnknown)
    todos.push({ tone: "yellow", text: "Chưa kiểm tra được webhook riêng của tòa này trên Channex nên chưa khẳng định đơn mới/sửa/hủy tự về." });
  if (serverAutoMissing)
    todos.push({ tone: "yellow", text: "Kéo đơn tay được, tự động chưa đủ: máy chủ còn thiếu khóa webhook/cron trên Vercel/VPS. Kiểm đêm chưa tự chạy 2 giờ sáng." });
  if (configUnknown)
    todos.push({ tone: "yellow", text: "Chưa đọc được cấu hình máy chủ (/api/health) nên chưa khẳng định tự động hoá đã sẵn sàng." });
  if (health?.needsSql)
    todos.push({ tone: "yellow", text: "Chưa chạy SQL 56 nên chưa có hộp thư đơn kênh." });
  if (health && !health.businessDate && !health.nightAuditUnknown)
    todos.push({ tone: "yellow", text: "Chưa có ngày làm việc — kiểm đêm chưa thiết lập cho tòa này." });
  if (nightFuture)
    todos.push({ tone: "yellow", text: `Ngày làm việc ${fmtDate(health?.businessDate ?? null)} đang ở tương lai so với hôm nay ${fmtDate(today)} — kiểm tra lại kiểm đêm.` });
  if (smtpMissing)
    todos.push({ tone: "yellow", text: "Máy chủ chưa cấu hình gửi email (SMTP_PASS) — thư xác nhận/hóa đơn chưa gửi được từ máy này." });
  if (smtpUnknown)
    todos.push({ tone: "yellow", text: "Chưa đọc được trạng thái cấu hình email của máy chủ." });
  if (health && health.emailFailed7d > 0)
    todos.push({ tone: "yellow", text: `${health.emailFailed7d} email gửi lỗi trong 7 ngày qua — mở đơn liên quan, tab Email, bấm gửi lại.` });
  if (health?.emailUnknown)
    todos.push({ tone: "yellow", text: "Chưa đọc được nhật ký email của tòa này." });
  if (emailNeverSent && !smtpMissing && !smtpUnknown)
    todos.push({ tone: "yellow", text: "Email chưa chứng minh gửi được: tòa này chưa có lần gửi thành công nào — gửi thử một thư xác nhận/hóa đơn rồi kiểm tra hộp thư nhận." });
  if (emailWaitingNow)
    todos.push({ tone: "yellow", text: `Có ${health?.emailWaiting} email đang chờ gửi — nếu đứng lâu, kiểm tra cấu hình email máy chủ.` });
  if (channexWaiting > 0)
    todos.push({ tone: "yellow", text: `Đang chờ xử lý ${channexWaiting} việc kênh — hệ thống tự làm, nếu đứng lâu hơn vài phút thì kiểm tra kết nối Channex.` });
  todos.push({ tone: "yellow", text: "Sao lưu: chưa chứng minh — PMS chưa có bằng chứng sao lưu/khôi phục tự động (chờ VPS + Supabase Pro và diễn tập khôi phục), nên chưa báo xanh phần này." });

  const overall: Tone = todos.some((t) => t.tone === "red") ? "red" : todos.length > 0 ? "yellow" : "green";
  const overallText = !health
    ? "Đang tải trạng thái..."
    : overall === "red"
      ? "Có việc đỏ cần xử lý ngay — xem danh sách việc cần làm bên dưới."
      : overall === "yellow"
        ? "Chưa xanh hẳn: còn việc vàng bên dưới (gồm phần chưa chứng minh)."
        : "Mọi phần đã xanh.";

  const section = (tone: Tone, title: string, lines: string[], href?: string, hrefLabel?: string) => (
    <div style={{ border: `1px solid ${TONE_STYLE[tone].border}`, borderRadius: 10, padding: "10px 12px", fontSize: 13, lineHeight: 1.65 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700 }}>
        <span style={{ width: 10, height: 10, borderRadius: 999, background: TONE_STYLE[tone].dot, display: "inline-block", flexShrink: 0 }} />
        {title}
      </div>
      {lines.map((l, i) => <div key={i} style={{ color: "var(--nui-text-muted)" }}>{l}</div>)}
      {href && hrefLabel && (
        <Link href={href} style={{ color: "var(--cb-blue, #2563eb)", fontWeight: 600 }}>{hrefLabel}</Link>
      )}
    </div>
  );

  return (
    <div className="cb-card" style={{ padding: 16, marginTop: 16 }} id="suc-khoe-he-thong">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div style={{ fontWeight: 700, fontSize: 15 }}>
          Sức khỏe hệ thống{health ? ` — ${health.hotelName}` : ""}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {updatedAt && (
            <span style={{ fontSize: 12, color: "var(--nui-text-muted)" }}>
              Cập nhật {updatedAt.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </span>
          )}
          <button
            className="cb-btn-ghost"
            disabled={busy}
            style={{ padding: "6px 12px", fontSize: 13 }}
            onClick={async () => {
              setBusy(true);
              try { await load(); showToast("Đã làm mới trạng thái hệ thống."); }
              catch { showToast("Làm mới trạng thái không thành công.", "error"); }
              setBusy(false);
            }}
          >
            {busy ? "Đang tải..." : "Làm mới"}
          </button>
        </div>
      </div>
      <p style={{ color: "var(--nui-text-muted)", fontSize: 13, margin: "6px 0 12px" }}>
        Một chỗ xem hàng đợi kênh, lỗi kênh, tự động hoá máy chủ, kiểm đêm, email và sao lưu của tòa đang chọn.
        Phần nào chưa có bằng chứng thật sẽ hiện vàng “chưa chứng minh”, không báo xanh.
      </p>
      {!health ? (
        <div style={{ fontSize: 13, color: "var(--nui-text-muted)" }}>Đang tải trạng thái...</div>
      ) : (
        <>
          <div style={{ borderRadius: 8, padding: "8px 10px", fontSize: 13, background: TONE_STYLE[overall].bg, color: TONE_STYLE[overall].fg, border: `1px solid ${TONE_STYLE[overall].border}`, fontWeight: 600 }}>
            {overallText}
          </div>
          <div style={{ marginTop: 10, fontSize: 13, lineHeight: 1.7 }}>
            <div style={{ fontWeight: 700 }}>Việc cần làm</div>
            {todos.map((t, i) => (
              <div key={i} style={{ display: "flex", gap: 8 }}>
                <span style={{ width: 10, height: 10, borderRadius: 999, background: TONE_STYLE[t.tone].dot, display: "inline-block", flexShrink: 0, marginTop: 6 }} />
                <span>{t.text}</span>
              </div>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10, marginTop: 12 }}>
            {section(
              channexProblems > 0 ? "red" : channexWaiting > 0 || !health.connected || health.needsSql ? "yellow" : "green",
              "Kênh bán / Channex",
              [
                health.connected ? "Đã gắn mã property Channex." : "Chưa gắn mã property Channex.",
                `Hàng đợi gửi giá/tồn: ${health.outPending} chờ${health.outSending ? `, ${health.outSending} đang gửi` : ""}${health.outFailed ? `, ${health.outFailed} lỗi hẳn` : ""}.`,
                `Hộp thư đơn kênh: ${health.inboxPending} chờ${health.inboxAlert ? `, ${health.inboxAlert} cần xử lý tay` : ""}${health.inboxFailed ? `, ${health.inboxFailed} đang thử lại` : ""}.`,
                `Nhận đơn kênh gần nhất: ${relTime(health.lastReceivedAt)}. Gửi giá/tồn gần nhất: ${relTime(health.lastSyncAt)}.`,
                health.syncRuns.length
                  ? "Mã task gần nhất (điền form chứng nhận): " + health.syncRuns.slice(0, 10).map((r) => `[${new Date(r.at).toLocaleTimeString("vi-VN", { hour12: false })}] ${r.kind === "availability" ? "Tồn" : "Giá/hạn chế"} ${r.values} giá trị/${r.calls} lệnh ${r.status}: ${r.taskIds.join(", ") || "—"}`).join(" · ")
                  : "Chưa có mã task nào được lưu (chạy SQL 63 rồi đồng bộ lại).",
              ]
            )}
            {section(
              configCritical || webhookMissing ? "red" : autoMissing || configUnknown ? "yellow" : "green",
              "Tự động hoá máy chủ",
              [
                configUnknown
                  ? "Chưa đọc được cấu hình máy chủ."
                  : `Khóa Channex: ${cfg?.channexApiKey ? "đã có" : "thiếu"} (${cfg?.channexEnv ?? "staging"}). Khóa máy chủ: ${cfg?.serviceRoleKey ? "đã có" : "thiếu"}.`,
                !health.connected
                  ? "Webhook: tòa này chưa gắn property Channex."
                  : webhook === "unknown" || webhook === null
                    ? "Webhook của tòa này: chưa kiểm tra được trên Channex."
                    : webhook.configured
                      ? `Webhook của tòa này: đã bật (${webhook.scope === "global" ? "toàn tài khoản" : "riêng tòa này"}) cho đơn mới/sửa/hủy.`
                      : `Webhook của tòa này: chưa bật đúng — ${webhook.error ?? "chưa có webhook bao phủ tòa này"}.`,
                configUnknown ? "" : `Khóa webhook trên máy chủ: ${cfg?.webhookSecret || cfg?.webhookHmacSecret ? "đã có" : "chưa có"}. Lịch tự động (cron): ${cfg?.cronSecret ? "đã cấu hình" : "chưa cấu hình"}.`,
                webhookMissing ? "Đóng tab PMS thì đơn của tòa này chưa tự về; kéo tay vẫn được." : autoMissing ? "Đơn tự về còn phụ thuộc cấu hình máy chủ/cron ở trên." : configUnknown ? "" : "Đóng tab PMS vẫn tự nhận đơn; gửi giá/tồn và kéo bù chạy theo lịch máy chủ.",
              ].filter(Boolean)
            )}
            {section(
              nightOverdue ? "red" : !health.businessDate || nightFuture || health.nightAuditUnknown ? "yellow" : "green",
              "Kiểm đêm",
              [
                `Ngày làm việc: ${fmtDate(health.businessDate)} (hôm nay ${fmtDate(today)}, giờ ${health.timezone}).`,
                health.lastAuditRunAt
                  ? `Lần chốt gần nhất: ${relTime(health.lastAuditRunAt)}${health.lastAuditRunAuto ? " (tự động)" : " (chạy tay)"}.`
                  : "Chưa có lần chốt kiểm đêm nào được ghi lại.",
                serverAutoMissing ? "Chưa tự chạy 2 giờ sáng vì máy chủ chưa có lịch tự động." : "Tự chạy 2 giờ sáng theo giờ tòa khi máy chủ đã cấu hình.",
              ],
              perms.can("night_audit.view") ? `/${HOTEL_ID}/night-audit` : undefined,
              perms.can("night_audit.view") ? "Mở Kiểm đêm" : undefined
            )}
            {section(
              smtpMissing || health.emailFailed7d > 0 || health.emailUnknown || smtpUnknown || emailNeverSent || emailWaitingNow ? "yellow" : "green",
              "Email khách",
              [
                smtpMissing ? "Máy chủ chưa cấu hình gửi email (SMTP_PASS)." : smtpUnknown ? "Chưa đọc được cấu hình email máy chủ." : "Máy chủ đã cấu hình gửi email.",
                `Email lỗi 7 ngày qua: ${health.emailFailed7d}. Đang chờ gửi: ${health.emailWaiting}.`,
                health.lastEmailSentAt ? `Gửi thành công gần nhất: ${relTime(health.lastEmailSentAt)}.` : "Chưa từng gửi thành công từ tòa này — chưa chứng minh email hoạt động.",
                emailErrorIsLatest ? `Lỗi gần nhất: ${health.lastEmailError}` : "",
              ].filter(Boolean),
              perms.can("email.settings") ? `/${HOTEL_ID}/settings` : undefined,
              perms.can("email.settings") ? "Mở Cài đặt email" : undefined
            )}
            {section("yellow", "Sao lưu dữ liệu", [
              "Chưa chứng minh: chưa có bằng chứng sao lưu/khôi phục tự động đọc được trong PMS.",
              "Việc cần làm: lên VPS + Supabase Pro, bật sao lưu hằng ngày và diễn tập khôi phục một lần.",
            ])}
            {section(
              health.lastActivityAt ? "green" : "yellow",
              "Nhật ký thao tác",
              [
                health.lastActivityAt
                  ? `Hoạt động gần nhất được ghi: ${relTime(health.lastActivityAt)}.`
                  : "Chưa đọc được hoạt động gần nhất của tòa này.",
              ],
              perms.can("audit.view") ? `/${HOTEL_ID}/audit` : undefined,
              perms.can("audit.view") ? "Mở Nhật ký thao tác" : undefined
            )}
          </div>
          {health.alertLines.length > 0 && (
            <div style={{ marginTop: 10, fontSize: 13, color: "var(--nui-danger)", lineHeight: 1.7 }}>
              {health.alertLines.map((l, i) => <div key={i}>Cảnh báo đơn kênh: {l}</div>)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
