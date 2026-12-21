// VERCELFIX1-20261221 font/logo PDF: duong dan tinh + tracing gon cho Vercel.
// FOLIOFIX4-20261216 — ghi nhat ky ca loi truoc SMTP/PDF; tong Folio gom dich vu/VAT/AR; PDF hoa don day du.
// EMAIL5FIX-20261216 — SMTP + xac nhan CityHouse Booking PDF/HTML theo mau.
// Mat khau ung dung doc tu SMTP_PASS trong .env.local/VPS, khong gui xuong trinh duyet.
import fs from "fs";
import path from "path";
import nodemailer from "nodemailer";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { EmailKind, EmailMessage, EmailSettings } from "@/lib/email-client";
import { normalizeEmailLayouts, renderEmailContent, sanitizeEmailHtml, type EmailTemplateKey } from "@/lib/email-layout";
import { formatMoneyExact } from "@/lib/money"; // FOLIOFIX4-20261216

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

export type Caller = { userId: string; accountId: string; role: string; displayName: string | null; email: string | null; client: SupabaseClient };
export type Row = Record<string, any>;

export function makeService(key: string): SupabaseClient {
  return createClient(SUPABASE_URL, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export function userClientFromRequest(req: Request): { client: SupabaseClient | null; token: string | null } {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!token || !SUPABASE_URL || !ANON_KEY) return { client: null, token: null };
  return {
    token,
    client: createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    }),
  };
}

export async function getCaller(req: Request): Promise<Caller | null> {
  const { client, token } = userClientFromRequest(req);
  if (!client || !token) return null;
  const { data } = await client.auth.getUser(token);
  if (!data.user) return null;
  const { data: profile } = await client
    .from("user_profiles")
    .select("account_id, role, display_name")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (!profile?.account_id) return null;
  return {
    userId: data.user.id,
    accountId: String(profile.account_id),
    role: String(profile.role ?? "staff"),
    displayName: (profile.display_name as string | null) ?? data.user.email ?? null,
    email: data.user.email ?? null,
    client,
  };
}

export async function getPublicServiceClient(): Promise<SupabaseClient | null> {
  if (SUPABASE_URL && SERVICE_KEY) return makeService(SERVICE_KEY);
  return null;
}

export const PUBLIC_EMAIL_SKIPPED_MESSAGE =
  "Email xác nhận đặt online chưa gửi tự động vì máy chủ chưa cấu hình khóa service_role tùy chọn; đơn vẫn đã tạo, lễ tân có thể gửi xác nhận trong chi tiết đơn.";

export function smtpConfig() {
  const host = process.env.SMTP_HOST || "smtp-relay.gmail.com";
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465;
  const user = process.env.SMTP_USER || "digital@cityhousemore.com";
  const pass = (process.env.SMTP_PASS || "").replace(/\s+/g, "");
  const fromAddress = process.env.EMAIL_FROM || user;
  const missing: string[] = [];
  if (!host) missing.push("SMTP_HOST");
  if (!port || Number.isNaN(port)) missing.push("SMTP_PORT");
  if (!user) missing.push("SMTP_USER");
  if (!pass) missing.push("SMTP_PASS");
  if (!fromAddress) missing.push("EMAIL_FROM");
  return { host, port, secure, user, pass, fromAddress, configured: missing.length === 0, missing };
}

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

export function defaultEmailSettings(hotelId: string): EmailSettings {
  return {
    hotelId,
    fromName: "CityHouse",
    replyTo: "",
    confirmationEnabled: true,
    invoiceEnabled: true,
    confirmationSubject: "Xác nhận đặt phòng {{booking_code}} tại {{hotel_name}}",
    confirmationBody: "Nếu thông tin chưa đúng, vui lòng liên hệ cơ sở hoặc bộ phận hỗ trợ đặt phòng để được hỗ trợ.",
    invoiceSubject: "Hoá đơn {{invoice_number}} — {{hotel_name}}",
    invoiceBody: "Kính chào {{guest_name}},\n\n{{hotel_name}} gửi quý khách hoá đơn {{invoice_number}} cho đơn {{booking_code}}. File PDF hoá đơn được đính kèm email này.",
    folioSubject: "Folio đơn {{booking_code}} — {{hotel_name}}",
    folioBody: "Kính chào {{guest_name}},\n\n{{hotel_name}} gửi quý khách thông tin Folio của đơn {{booking_code}}:\n\n{{folio_summary}}\n\nNếu thông tin chưa đúng, vui lòng liên hệ lễ tân để được hỗ trợ.",
    customSubject: "Thông tin đơn {{booking_code}} — {{hotel_name}}",
    customBody: "Kính chào {{guest_name}},\n\n",
    layouts: normalizeEmailLayouts(null),
    testRecipient: "",
  };
}

export function settingsFromRow(hotelId: string, row: Row | null | undefined): EmailSettings {
  const d = defaultEmailSettings(hotelId);
  if (!row) return d;
  return {
    hotelId,
    fromName: String(row.from_name ?? d.fromName),
    replyTo: String(row.reply_to ?? ""),
    confirmationEnabled: row.confirmation_enabled !== false,
    invoiceEnabled: row.invoice_enabled !== false,
    confirmationSubject: String(row.confirmation_subject ?? d.confirmationSubject),
    confirmationBody: String(row.confirmation_body ?? d.confirmationBody),
    invoiceSubject: String(row.invoice_subject ?? d.invoiceSubject),
    invoiceBody: String(row.invoice_body ?? d.invoiceBody),
    folioSubject: String(row.folio_subject ?? d.folioSubject),
    folioBody: String(row.folio_body ?? d.folioBody),
    customSubject: String(row.custom_subject ?? d.customSubject),
    customBody: String(row.custom_body ?? d.customBody),
    layouts: normalizeEmailLayouts(row.layout),
    testRecipient: String(row.test_recipient ?? ""),
  };
}

// Chuan hoa layout truoc khi luu: bo HTML nguy hiem, chan link/mau sai.
export function cleanEmailSettings(settings: EmailSettings): { settings: EmailSettings; error?: string } {
  const layouts = normalizeEmailLayouts(settings.layouts);
  for (const key of Object.keys(layouts) as EmailTemplateKey[]) {
    const layout = layouts[key];
    if (layout.htmlTemplate.length > 100000) return { settings, error: "HTML mẫu email quá dài (tối đa 100.000 ký tự)." };
    layout.htmlTemplate = sanitizeEmailHtml(layout.htmlTemplate);
  }
  return { settings: { ...settings, layouts } };
}

export function buildEmailContent(settings: EmailSettings, key: EmailTemplateKey, body: string, values: Record<string, string>, baseUrl?: string) {
  return renderEmailContent({ layout: settings.layouts[key], body, values, templateKey: key, baseUrl });
}

export function emailBaseUrl(req?: Request): string {
  const configured = String(process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  if (configured) return configured;
  try { return req ? new URL(req.url).origin : ""; } catch { return ""; }
}

export async function loadEmailSettings(svc: SupabaseClient, hotelId: string): Promise<EmailSettings> {
  const { data } = await svc.from("email_settings").select("*").eq("hotel_id", hotelId).maybeSingle();
  return settingsFromRow(hotelId, data as Row | null);
}

export const escapeHtml = (value: string) =>
  value.split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;").split(String.fromCharCode(34)).join("&quot;");

export function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_m, key: string) => values[key] ?? "");
}

export function bodyToHtml(body: string): string {
  const paragraphs = body.split(/\n{2,}/).map((p) => {
    const linked = escapeHtml(p).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, "<br>");
    return `<p style="margin:0 0 14px;line-height:1.55">${linked}</p>`;
  }).join("");
  return `<div style="font-family:Arial,sans-serif;color:#17293e;font-size:15px;max-width:640px;margin:0 auto;padding:24px">${paragraphs}</div>`;
}

export const fmtMoney = (amount: number, currency = "VND") => formatMoneyExact(amount, currency); // FOLIOFIX4-20261216

export const fmtDate = (iso: string) => {
  const d = String(iso).slice(0, 10).split("-");
  return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : iso;
};

export function todayInTz(tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }
}

export function messageFromRow(row: Row): EmailMessage {
  return {
    id: String(row.id),
    hotelId: String(row.hotel_id),
    reservationId: row.reservation_id ?? null,
    invoiceId: row.invoice_id ?? null,
    kind: row.kind as EmailKind,
    recipient: String(row.recipient),
    subject: String(row.subject),
    body: String(((row.metadata as Row | null)?.body as string | undefined) ?? ""),
    attachments: Array.isArray((row.metadata as Row | null)?.attachments) ? ((row.metadata as Row).attachments as Row[]).map((a) => ({ filename: String(a.filename ?? "file"), contentType: String(a.contentType ?? a.content_type ?? ""), size: Number(a.size ?? 0) || undefined })) : [],
    status: row.status,
    providerMessageId: row.provider_message_id ?? null,
    error: row.error ?? null,
    attempts: Number(row.attempts ?? 0),
    createdAt: String(row.created_at),
    sentAt: row.sent_at ?? null,
  };
}

export type SendLoggedInput = {
  svc: SupabaseClient;
  hotelId: string;
  accountId: string;
  reservationId?: string | null;
  invoiceId?: string | null;
  kind: EmailKind;
  recipient: string;
  subject: string;
  body: string;
  html?: string;
  fromName: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  createdBy?: string | null;
  metadata?: Record<string, unknown>;
  existingMessageId?: string;
};

export async function sendLoggedEmail(input: SendLoggedInput): Promise<{ ok: boolean; message?: EmailMessage; error?: string }> {
  const recipient = input.recipient.trim();
  if (!isEmail(recipient)) return { ok: false, error: "Email người nhận chưa đúng định dạng." };
  let row: Row | null = null;
  if (input.existingMessageId) {
    const { data } = await input.svc.from("email_messages").select("*").eq("id", input.existingMessageId).maybeSingle();
    row = data as Row | null;
    if (!row) return { ok: false, error: "Không tìm thấy email cần gửi lại." };
  } else {
    const { data, error } = await input.svc.from("email_messages").insert({
      hotel_id: input.hotelId,
      account_id: input.accountId,
      reservation_id: input.reservationId ?? null,
      invoice_id: input.invoiceId ?? null,
      kind: input.kind,
      recipient,
      subject: input.subject,
      status: "queued",
      metadata: { ...(input.metadata ?? {}), body: String((input.metadata as Row | undefined)?.body ?? input.body), attachments: (input.attachments ?? []).map((a) => ({ filename: a.filename, contentType: a.contentType, size: a.content.length })) },
      created_by: input.createdBy ?? null,
    }).select("*").single();
    if (error || !data) return { ok: false, error: "Chưa ghi được nhật ký email: " + (error?.message ?? "không rõ lỗi") + ". Kiểm tra đã chạy SQL EMAIL1 chưa." };
    row = data as Row;
  }

  const attempts = Number(row.attempts ?? 0) + 1;
  const { error: sendingError } = await input.svc.from("email_messages").update({
    status: "sending", attempts, error: null, recipient, subject: input.subject,
    metadata: { ...((row.metadata as Record<string, unknown>) ?? {}), ...(input.metadata ?? {}), body: String((input.metadata as Row | undefined)?.body ?? input.body), attachments: (input.attachments ?? []).map((a) => ({ filename: a.filename, contentType: a.contentType, size: a.content.length })) },
    updated_at: new Date().toISOString(),
  }).eq("id", row.id);
  if (sendingError) return { ok: false, error: "Chưa cập nhật được nhật ký email nên chưa gửi: " + sendingError.message, message: messageFromRow(row) }; // FOLIOFIX4-20261216

  const cfg = smtpConfig();
  try {
    if (!cfg.configured) throw new Error(`Chưa cấu hình SMTP trong .env.local/VPS: thiếu ${cfg.missing.join(", ")}.`);
    const transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      requireTLS: !cfg.secure,
      auth: { user: cfg.user, pass: cfg.pass },
    });
    const from = cfg.fromAddress.includes("<") ? cfg.fromAddress : `${input.fromName || "CityHouse"} <${cfg.fromAddress}>`;
    const info = await transporter.sendMail({
      from,
      to: recipient,
      replyTo: input.replyTo && isEmail(input.replyTo) ? input.replyTo : undefined,
      subject: input.subject,
      text: input.body,
      html: input.html ?? bodyToHtml(input.body),
      attachments: input.attachments,
    });
    if (!info.accepted || info.accepted.length === 0) throw new Error("Máy chủ SMTP không chấp nhận email người nhận.");
    const { data, error: sentLogError } = await input.svc.from("email_messages").update({
      status: "sent",
      provider_message_id: info.messageId ?? null,
      error: null,
      sent_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", row.id).select("*").single();
    return { ok: true, message: data ? messageFromRow(data as Row) : { ...messageFromRow(row), status: "sent", error: sentLogError ? `Email đã gửi nhưng chưa cập nhật được nhật ký: ${sentLogError.message}` : null } }; // FOLIOFIX4-20261216
  } catch (e) {
    const error = e instanceof Error ? e.message : "Gửi email thất bại.";
    const { data, error: failedLogError } = await input.svc.from("email_messages").update({
      status: "failed", error, updated_at: new Date().toISOString(),
    }).eq("id", row.id).select("*").single();
    return { ok: false, error: failedLogError ? `${error} (chưa cập nhật được nhật ký: ${failedLogError.message})` : error, message: data ? messageFromRow(data as Row) : { ...messageFromRow(row), status: "failed", error } }; // FOLIOFIX4-20261216
  }
}

// FOLIOFIX4-20261216: loi truoc khi vao sendLoggedEmail van phai co dong failed.
export async function logFailedEmail(input: {
  svc: SupabaseClient; hotelId: string; accountId: string; reservationId?: string | null; invoiceId?: string | null;
  kind: EmailKind; recipient: string; subject: string; body?: string; error: string;
  createdBy?: string | null; metadata?: Record<string, unknown>; existingMessageId?: string;
}): Promise<{ ok: false; error: string; message?: EmailMessage }> {
  const metadata = { ...(input.metadata ?? {}), body: input.body ?? String((input.metadata as Row | undefined)?.body ?? "") };
  if (input.existingMessageId) {
    const { data: old } = await input.svc.from("email_messages").select("*").eq("id", input.existingMessageId).maybeSingle();
    const attempts = Number((old as Row | null)?.attempts ?? 0) + 1;
    const { data } = await input.svc.from("email_messages").update({
      status: "failed", error: input.error, attempts, recipient: input.recipient || String((old as Row | null)?.recipient ?? ""),
      subject: input.subject || String((old as Row | null)?.subject ?? ""), metadata: { ...(((old as Row | null)?.metadata as Record<string, unknown>) ?? {}), ...metadata },
      updated_at: new Date().toISOString(),
    }).eq("id", input.existingMessageId).select("*").single();
    return { ok: false, error: input.error, message: data ? messageFromRow(data as Row) : undefined };
  }
  const { data, error } = await input.svc.from("email_messages").insert({
    hotel_id: input.hotelId, account_id: input.accountId, reservation_id: input.reservationId ?? null,
    invoice_id: input.invoiceId ?? null, kind: input.kind, recipient: input.recipient || "(chưa có email)",
    subject: input.subject || "(chưa có tiêu đề)", status: "failed", error: input.error, attempts: 1,
    metadata, created_by: input.createdBy ?? null,
  }).select("*").single();
  if (error || !data) return { ok: false, error: `${input.error} (chưa ghi được nhật ký: ${error?.message ?? "không rõ"})` };
  return { ok: false, error: input.error, message: messageFromRow(data as Row) };
}

export async function writeServerAudit(svc: SupabaseClient, input: {
  hotelId: string; accountId: string; userId?: string | null; actorName?: string | null;
  action: string; entityId: string; summary: string; details?: Record<string, unknown>;
}) {
  await svc.from("audit_logs").insert({
    hotel_id: input.hotelId,
    account_id: input.accountId,
    user_id: input.userId ?? null,
    actor_name: input.actorName ?? "Hệ thống email",
    action: input.action,
    entity_type: "reservation",
    entity_id: input.entityId,
    summary: input.summary,
    details: input.details ?? {},
  });
}

export async function reservationEmailContext(svc: SupabaseClient, reservation: Row, hotel: Row) {
  const [{ data: roomType }, { data: rooms }, { data: ratePlan }, { data: folioItems }, { data: arEntries }] = await Promise.all([
    svc.from("room_types").select("name").eq("id", reservation.room_type_id).maybeSingle(),
    svc.from("reservation_rooms").select("room_number").eq("reservation_id", reservation.id),
    reservation.rate_plan_id
      ? svc.from("rate_plans").select("name,public_name,cancellation_policy").eq("id", reservation.rate_plan_id).maybeSingle()
      : Promise.resolve({ data: null }),
    svc.from("folio_items").select("kind,label,amount,voided,method,tax_amount,folio_id,payment_source,adjustment_target").eq("reservation_id", reservation.id),
    svc.from("ar_entries").select("amount,folio_id,folio_name,debtor_type").eq("reservation_id", reservation.id),
  ]);
  const currency = String(hotel.currency ?? "VND");
  const profile = (hotel.profile && typeof hotel.profile === "object" ? hotel.profile : {}) as Row;
  const total = Number(reservation.total_amount ?? 0);
  const paid = Number(reservation.paid_amount ?? 0);
  const balance = Math.max(0, total - paid);
  const nights = Math.max(0, Math.round((new Date(String(reservation.check_out)).getTime() - new Date(String(reservation.check_in)).getTime()) / 86400000));
  const liveItems = ((folioItems ?? []) as Row[]).filter((item) => !item.voided);
  const discount = liveItems
    .filter((item) => item.kind === "adjustment" && Number(item.amount ?? 0) < 0
      && (item.adjustment_target === "room" || item.adjustment_target === "manual" || item.adjustment_target === "cancel" || item.adjustment_target === "noshow" || (!item.adjustment_target && String(item.label ?? "").startsWith("Điều chỉnh giảm — Tiền phòng"))))
    .reduce((sum, item) => sum + Number(item.amount ?? 0) + Number(item.tax_amount ?? 0), 0); // FOLIOFIX4-20261216: giam tong gom VAT
  const extrasNet = liveItems.filter((i) => !i.method && i.kind !== "room").reduce((sum, i) => sum + Number(i.amount ?? 0), 0);
  const serviceVat = liveItems.filter((i) => !i.method && i.kind !== "room" && i.kind !== "room_revenue" && i.adjustment_target !== "room" && i.adjustment_target !== "manual" && i.adjustment_target !== "cancel" && i.adjustment_target !== "noshow").reduce((sum, i) => sum + Number(i.tax_amount ?? 0), 0);
  const transferred = ((arEntries ?? []) as Row[]).reduce((sum, a) => sum + Number(a.amount ?? 0), 0);
  const folioTotal = total + extrasNet + serviceVat;
  const folioBalance = folioTotal - paid - transferred;
  const roomPrice = total - discount;
  const checkInDate = new Date(`${String(reservation.check_in).slice(0, 10)}T00:00:00Z`);
  const freeCancelDate = new Date(checkInDate.getTime() - 3 * 86400000).toISOString().slice(0, 10);
  const timezone = String(hotel.timezone ?? profile.timezone ?? "Asia/Ho_Chi_Minh");
  const cancellationPolicy = String((ratePlan as Row | null)?.cancellation_policy ?? "") === "non_refundable"
    ? "Đặt phòng không hoàn tiền. Khi hủy phòng hoặc không đến nhận phòng, phí phạt là 100% giá trị đặt phòng."
    : "";
  const paymentStatus = balance <= 0 && total > 0
    ? "ĐÃ GHI NHẬN THANH TOÁN"
    : paid > 0
      ? `ĐÃ THANH TOÁN MỘT PHẦN · CÒN LẠI ${fmtMoney(balance, currency)}`
      : reservation.payment_collector === "channel_collect"
        ? "THANH TOÁN QUA KÊNH ĐẶT PHÒNG"
        : `CHƯA THANH TOÁN · CÒN LẠI ${fmtMoney(balance, currency)}`;
  return {
    hotel_name: String(hotel.name ?? "Khách sạn"),
    hotel_address: String(hotel.address ?? profile.address ?? ""),
    hotel_phone: String(hotel.phone ?? profile.phone ?? ""),
    hotel_email: String(hotel.email ?? profile.email ?? ""),
    guest_name: String(reservation.guest_name ?? "quý khách"),
    reservation_id: String(reservation.id),
    booking_code: String(reservation.id),
    check_in: fmtDate(String(reservation.check_in)),
    check_out: fmtDate(String(reservation.check_out)),
    check_in_time: String(hotel.check_in_time ?? "14:00").slice(0, 5),
    check_out_time: String(hotel.check_out_time ?? "12:00").slice(0, 5),
    timezone: timezone === "Asia/Ho_Chi_Minh" || timezone === "Asia/Saigon" ? "Giờ Việt Nam (UTC+7)" : timezone,
    free_cancellation_date: fmtDate(freeCancelDate),
    nights: nights ? String(nights) : "",
    room_type: String(roomType?.name ?? reservation.room_type_id ?? ""),
    room_numbers: (rooms ?? []).map((r: Row) => String(r.room_number)).join(", "),
    room_price: fmtMoney(roomPrice, currency),
    discount_amount: discount < 0 ? fmtMoney(discount, currency) : "",
    total: fmtMoney(total, currency),
    total_amount: fmtMoney(total, currency),
    paid_amount: fmtMoney(paid, currency),
    balance: fmtMoney(balance, currency),
    folio_name: "",
    folio_total: fmtMoney(folioTotal, currency),
    folio_paid: fmtMoney(paid, currency),
    folio_balance: fmtMoney(folioBalance, currency),
    folio_summary: `Tổng Folio: ${fmtMoney(folioTotal, currency)}\nĐã thanh toán: ${fmtMoney(paid, currency)}\nĐã chuyển phải thu: ${fmtMoney(transferred, currency)}\nCòn nợ: ${fmtMoney(Math.max(0, folioBalance), currency)}`, // FOLIOFIX4-20261216
    payment_status: paymentStatus,
    cancellation_policy: cancellationPolicy,
    prepare_checkin: "",
    support_phone: String(profile.supportPhone ?? hotel.phone ?? profile.phone ?? ""),
    support_email: String(profile.supportEmail ?? hotel.email ?? profile.email ?? ""),
    booking_support_phone: String(profile.bookingSupportPhone ?? ""),
    booking_support_email: String(profile.bookingSupportEmail ?? ""),
  };
}

const transliterate = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");

export async function buildInvoicePdf(input: { invoice: Row; reservation: Row; hotel: Row; rooms: string[] }): Promise<Buffer> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  let font: any;
  let bold: any;
  let unicode = false;
  try {
    const fontkitModule = await import("@pdf-lib/fontkit");
    const fontkit = (fontkitModule as any).default ?? fontkitModule;
    pdf.registerFontkit(fontkit);
    const candidates = [
      path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf", "DejaVuSans.ttf"),
      path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf", "DejaVuSans-Bold.ttf"),
    ];
    if (fs.existsSync(candidates[0])) {
      font = await pdf.embedFont(fs.readFileSync(/*turbopackIgnore: true*/ candidates[0]), { subset: true });
      bold = fs.existsSync(candidates[1]) ? await pdf.embedFont(fs.readFileSync(/*turbopackIgnore: true*/ candidates[1]), { subset: true }) : font;
      unicode = true;
    }
  } catch {
    unicode = false;
  }
  if (!font) {
    font = await pdf.embedFont(StandardFonts.Helvetica);
    bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  }
  const text = (value: unknown) => {
    const s = String(value ?? "");
    return unicode ? s : transliterate(s).replace(/[^\x20-\x7E]/g, "?");
  };
  const currency = String(input.hotel.currency ?? "VND");
  const lines = Array.isArray(input.invoice.lines) ? input.invoice.lines as Row[] : [];
  let page = pdf.addPage([595, 842]);
  let y = 790;
  const draw = (value: string, x: number, size = 11, useBold = false, color = rgb(0.09, 0.16, 0.24)) => {
    page.drawText(text(value), { x, y, size, font: useBold ? bold : font, color });
  };
  const newPageIfNeeded = (need = 24) => {
    if (y < 60 + need) { page = pdf.addPage([595, 842]); y = 790; }
  };
  draw(String(input.hotel.name ?? "Khách sạn"), 48, 18, true); y -= 20;
  if (input.hotel.address) { draw(String(input.hotel.address), 48, 10); y -= 16; }
  y -= 10;
  draw(input.invoice.kind === "credit_note" ? "PHIẾU ĐIỀU CHỈNH" : "HOÁ ĐƠN", 48, 20, true); y -= 22;
  const invDate = (() => { try { return new Intl.DateTimeFormat("en-CA", { timeZone: String(input.hotel.timezone ?? "Asia/Ho_Chi_Minh"), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(String(input.invoice.created_at ?? ""))); } catch { return String(input.invoice.created_at ?? "").slice(0, 10); } })();
  draw(`Số ${input.invoice.number} · Ngày ${fmtDate(invDate)} · ${input.invoice.status === "paid" ? "Đã thanh toán" : input.invoice.status === "partial" ? "Thanh toán một phần" : input.invoice.status === "voided" ? "Đã huỷ" : "Chưa thanh toán"}`, 48, 11); y -= 24; // FOLIOFIX4-20261216
  draw(`Khách: ${input.invoice.guest_name ?? input.reservation.guest_name ?? ""}${input.invoice.guest_tax_id || input.reservation.guest_tax_id ? ` · MST ${input.invoice.guest_tax_id ?? input.reservation.guest_tax_id}` : ""}`, 48, 11, true); // FOLIOFIX4-20261216
  draw(`Đơn: ${input.reservation.id}${input.rooms.length ? ` · Phòng ${input.rooms.join(", ")}` : ""}`, 320, 11); y -= 18;
  draw(`Nhận phòng: ${fmtDate(String(input.reservation.check_in))}`, 48, 11);
  draw(`Trả phòng: ${fmtDate(String(input.reservation.check_out))}`, 320, 11); y -= 18;
  draw(`Nguồn: ${input.reservation.channel_code ?? ""} · Bên thu: ${input.reservation.payment_collector === "channel_collect" ? "Kênh thu hộ tiền phòng" : "Khách sạn tự thu"}`, 48, 10); y -= 24; // FOLIOFIX4-20261216
  draw("Ngày", 48, 10, true); draw("Diễn giải", 105, 10, true); draw("SL", 430, 10, true); draw("Thành tiền", 470, 10, true); y -= 8;
  page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: rgb(0.75, 0.8, 0.85) }); y -= 18;
  for (const line of lines) {
    if (line.type === "__invoice_payment_sync__") continue;
    newPageIfNeeded(22);
    const isInclusiveVat = String(line.type ?? "").startsWith("VAT") && line.type !== "VAT 10%";
    const amount = isInclusiveVat ? (input.invoice.kind === "credit_note" ? -Math.max(Number(line.debit ?? 0), Number(line.credit ?? 0)) : Math.max(Number(line.debit ?? 0), Number(line.credit ?? 0))) : Number(line.debit ?? 0) - Number(line.credit ?? 0);
    draw(fmtDate(String(line.serviceDate ?? "")), 48, 10);
    const label = `${line.name ?? ""}${line.notes ? ` — ${line.notes}` : ""}${isInclusiveVat ? " (đã gồm trong giá)" : ""}`;
    const words = label.split(" "); const wrapped: string[] = []; let cur = "";
    for (const w of words) { if ((cur + " " + w).trim().length > 52 && cur) { wrapped.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
    if (cur) wrapped.push(cur);
    wrapped.forEach((part, idx) => { if (idx > 0) { newPageIfNeeded(16); } draw(part, 105, 10); if (idx < wrapped.length - 1) y -= 14; });
    draw(String(line.quantity ?? 1), 430, 10);
    const amountText = fmtMoney(amount, currency);
    draw(amountText, 547 - bold.widthOfTextAtSize(text(amountText), 10), 10);
    y -= 18; // FOLIOFIX4-20261216
  }
  y -= 8;
  page.drawLine({ start: { x: 330, y }, end: { x: 547, y }, thickness: 1, color: rgb(0.75, 0.8, 0.85) }); y -= 20;
  const total = Number(input.invoice.total_amount ?? 0);
  const paid = Number(input.invoice.paid_amount ?? 0);
  const vatIncl = lines.filter((l) => String(l.type ?? "").startsWith("VAT") && l.type !== "VAT 10%").reduce((a, l) => a + (input.invoice.kind === "credit_note" ? -Math.max(Number(l.debit ?? 0), Number(l.credit ?? 0)) : Math.max(Number(l.debit ?? 0), Number(l.credit ?? 0))), 0);
  const vatSvc = lines.filter((l) => l.type === "VAT 10%").reduce((a, l) => a + Number(l.debit ?? 0) - Number(l.credit ?? 0), 0);
  const exclusive = lines.filter((l) => l.type === "Thuế cộng thêm").reduce((a, l) => a + Number(l.debit ?? 0) - Number(l.credit ?? 0), 0);
  for (const [label, amount] of [["Tiền chưa thuế", total - vatIncl - vatSvc - exclusive], ["VAT tiền phòng (đã gồm)", vatIncl], ["VAT dịch vụ", vatSvc], ["Thuế cộng thêm", exclusive]] as [string, number][]) {
    if (label !== "Tiền chưa thuế" && amount === 0) continue;
    newPageIfNeeded(20); draw(label, 350, 10); const t = fmtMoney(amount, currency); draw(t, 547 - bold.widthOfTextAtSize(text(t), 10), 10); y -= 18;
  } // FOLIOFIX4-20261216
  for (const [label, amount] of [["Tổng tiền", total], ["Đã thanh toán", paid], ["Còn lại", Math.max(0, total - paid)]] as [string, number][]) {
    newPageIfNeeded(20);
    draw(label, 350, 11, label === "Còn lại");
    const amountText = fmtMoney(amount, currency);
    draw(amountText, 547 - bold.widthOfTextAtSize(text(amountText), 11), 11, true);
    y -= 20;
  }
  y -= 18;
  draw("Hoá đơn nội bộ của khách sạn — không phải hoá đơn điện tử GTGT.", 48, 9);
  return Buffer.from(await pdf.save());
}


// PDF xac nhan A4 theo mau CityHouse Booking; logo local public hoac link hosted.
export async function buildConfirmationPdf(input: {
  hotel: Row;
  reservation: Row;
  values: Record<string, string>;
  layout: import("@/lib/email-layout").EmailLayout;
  baseUrl?: string;
}): Promise<Buffer> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const { renderEmailVariables } = await import("@/lib/email-layout");
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Booking confirmation ${input.values.booking_code ?? input.reservation.id}`);
  pdf.setAuthor("CityHouse Booking");
  pdf.setCreator("CityHouse Booking");
  let font: any;
  let bold: any;
  let unicode = false;
  try {
    const fontkitModule = await import("@pdf-lib/fontkit");
    const fontkit = (fontkitModule as any).default ?? fontkitModule;
    pdf.registerFontkit(fontkit);
    const regular = path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf", "DejaVuSans.ttf");
    const boldPath = path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf", "DejaVuSans-Bold.ttf");
    if (fs.existsSync(regular)) {
      font = await pdf.embedFont(fs.readFileSync(/*turbopackIgnore: true*/ regular), { subset: true });
      bold = fs.existsSync(boldPath) ? await pdf.embedFont(fs.readFileSync(/*turbopackIgnore: true*/ boldPath), { subset: true }) : font;
      unicode = true;
    }
  } catch { unicode = false; }
  if (!font) {
    font = await pdf.embedFont(StandardFonts.Helvetica);
    bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  }
  const text = (value: unknown) => {
    const raw = String(value ?? "");
    return unicode ? raw : transliterate(raw).replace(/[^\x20-\x7E]/g, "?");
  };
  const v: Record<string, string> = {
    ...input.values,
    cancellation_policy: input.values.cancellation_policy || renderEmailVariables(input.layout.cancellationPolicy, input.values),
    prepare_checkin: input.values.prepare_checkin || renderEmailVariables(input.layout.prepareCheckin, input.values),
    support_phone: input.values.support_phone || renderEmailVariables(input.layout.supportPhone, input.values),
    support_email: input.values.support_email || renderEmailVariables(input.layout.supportEmail, input.values),
    booking_support_phone: input.values.booking_support_phone || renderEmailVariables(input.layout.bookingSupportPhone, input.values),
    booking_support_email: input.values.booking_support_email || renderEmailVariables(input.layout.bookingSupportEmail, input.values),
  };
  const page = pdf.addPage([595.276, 841.89]);
  const navy = rgb(0.118, 0.227, 0.431); // #1e3a6e
  const ink = rgb(0.09, 0.16, 0.24);
  const muted = rgb(0.41, 0.44, 0.48);
  const brown = rgb(0.659, 0.357, 0.165);
  const green = rgb(0.184, 0.42, 0.341);
  const cream = rgb(0.984, 0.969, 0.945);
  const pale = rgb(0.984, 0.988, 0.992);
  const line = rgb(0.875, 0.898, 0.925);
  const left = 52;
  const right = 543;
  const width = right - left;
  page.drawRectangle({ x: 0, y: 827, width: 595.276, height: 15, color: navy });
  page.drawRectangle({ x: 0, y: 0, width: 595.276, height: 14, color: navy });

  let logoDrawn = false;
  try {
    let bytes: Buffer | null = null;
    let isPng = true;
    const logoUrl = input.layout.logoUrl.trim();
    if (logoUrl.startsWith("/")) {
      const local = path.join(process.cwd(), "public", logoUrl.replace(/^\/+/, ""));
      if (fs.existsSync(local)) { bytes = fs.readFileSync(/*turbopackIgnore: true*/ local); isPng = local.toLowerCase().endsWith(".png"); }
    } else if (logoUrl.startsWith("https://") || logoUrl.startsWith("http://")) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(logoUrl, { signal: controller.signal });
        const type = response.headers.get("content-type") ?? "";
        const buffer = Buffer.from(await response.arrayBuffer());
        if (response.ok && buffer.length <= 2_000_000 && (type.includes("png") || type.includes("jpeg") || type.includes("jpg"))) {
          bytes = buffer; isPng = type.includes("png");
        }
      } finally { clearTimeout(timer); }
    }
    if (bytes) {
      const image = isPng ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
      const logoWidth = 252;
      const logoHeight = logoWidth * image.height / image.width;
      page.drawImage(image, { x: left, y: 812 - logoHeight, width: logoWidth, height: logoHeight });
      logoDrawn = true;
    }
  } catch { logoDrawn = false; }
  if (!logoDrawn) {
    page.drawText(text("CITYHOUSE BOOKING"), { x: left, y: 768, size: 22, font: bold, color: navy });
    page.drawRectangle({ x: left, y: 742, width: 238, height: 20, color: navy });
    page.drawText(text("P O W E R E D   B Y   C I T Y H O U S E"), { x: left + 10, y: 748, size: 9, font, color: rgb(1, 1, 1) });
  }

  const draw = (value: string, x: number, y: number, size = 11, useBold = false, color = ink) => {
    page.drawText(text(value), { x, y, size, font: useBold ? bold : font, color });
  };
  const wrap = (value: string, maxWidth: number, size = 11, useBold = false) => {
    const words = text(value).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if ((useBold ? bold : font).widthOfTextAtSize(next, size) > maxWidth && current) {
        lines.push(current); current = word;
      } else current = next;
    }
    if (current) lines.push(current);
    return lines.length ? lines : [""];
  };
  const drawWrapped = (value: string, x: number, y: number, maxWidth: number, size = 11, useBold = false, color = ink, leading = 15) => {
    const lines = wrap(value, maxWidth, size, useBold);
    lines.forEach((lineText, index) => draw(lineText, x, y - index * leading, size, useBold, color));
    return y - lines.length * leading;
  };

  page.drawLine({ start: { x: left, y: 716 }, end: { x: right, y: 716 }, thickness: 0.7, color: line });
  draw("XÁC NHẬN ĐẶT PHÒNG CHÍNH THỨC", left, 694, 10, true, green);
  draw(renderEmailVariables(input.layout.headerText, v), left, 664, 23, true, navy);
  drawWrapped(renderEmailVariables(input.layout.introText, v), left, 640, width, 11, false, muted, 15);

  page.drawRectangle({ x: left, y: 566, width, height: 52, color: cream });
  page.drawRectangle({ x: left, y: 566, width: 6, height: 52, color: brown });
  draw("MÃ XÁC NHẬN ĐẶT PHÒNG", left + 20, 598, 9, true, muted);
  draw(v.booking_code ?? "", left + 20, 575, 20, true, navy);

  draw("ĐIỂM ĐẾN CỦA QUÝ KHÁCH", left, 542, 9, true, brown);
  draw(v.hotel_name ?? "", left, 520, 17, true, navy);
  draw(v.hotel_address ?? "", left, 501, 10.5, false, muted);

  page.drawRectangle({ x: left, y: 420, width, height: 66, color: pale, borderColor: line, borderWidth: 0.7 });
  page.drawLine({ start: { x: 297.6, y: 428 }, end: { x: 297.6, y: 478 }, thickness: 0.7, color: line });
  draw("NHẬN PHÒNG", left + 18, 464, 9, true, muted);
  draw(v.check_in ?? "", left + 18, 442, 18, true, navy);
  draw(`Từ ${v.check_in_time ?? ""}`, left + 18, 430, 9.5, false, muted);
  draw("TRẢ PHÒNG", 316, 464, 9, true, muted);
  draw(v.check_out ?? "", 316, 442, 18, true, navy);
  draw(`Trước ${v.check_out_time ?? ""}`, 316, 430, 9.5, false, muted);
  const stayLine = `${v.nights ?? ""} đêm lưu trú | ${v.timezone ?? ""}`;
  draw(stayLine, 297.6 - font.widthOfTextAtSize(text(stayLine), 9.5) / 2, 406, 9.5, false, muted);

  const cardY = 270;
  const cardH = 124;
  const cardW = (width - 14) / 2;
  page.drawRectangle({ x: left, y: cardY, width: cardW, height: cardH, color: pale, borderColor: line, borderWidth: 0.7 });
  page.drawRectangle({ x: left + cardW + 14, y: cardY, width: cardW, height: cardH, color: cream });
  draw("THÔNG TIN LƯU TRÚ", left + 16, cardY + 104, 9, true, brown);
  draw("Tên khách", left + 16, cardY + 82, 9.5, false, muted);
  drawWrapped(v.guest_name ?? "", left + 16, cardY + 65, cardW - 32, 11.5, true, navy, 14);
  page.drawLine({ start: { x: left + 16, y: cardY + 48 }, end: { x: left + cardW - 16, y: cardY + 48 }, thickness: 0.6, color: line });
  draw("Hạng phòng", left + 16, cardY + 34, 9.5, false, muted);
  drawWrapped(`${v.room_type ?? ""}${v.room_numbers ? ` · Phòng ${v.room_numbers}` : ""}`, left + 16, cardY + 18, cardW - 32, 10.5, true, navy, 13);

  const payX = left + cardW + 14;
  draw("CHI TIẾT THANH TOÁN", payX + 16, cardY + 104, 9, true, brown);
  draw("Giá phòng", payX + 16, cardY + 84, 9.5, false, muted);
  draw(v.room_price ?? "", payX + 16, cardY + 69, 11.5, false, ink);
  if (v.discount_amount) draw(`Ưu đãi: ${v.discount_amount}`, payX + 16, cardY + 54, 10, false, green);
  draw("TỔNG GIÁ TRỊ ĐẶT PHÒNG", payX + 16, cardY + 39, 8.5, true, navy);
  draw(v.total ?? "", payX + 16, cardY + 22, 15, true, brown);
  if (v.payment_status) drawWrapped(v.payment_status, payX + 16, cardY + 8, cardW - 32, 8.5, true, green, 10);

  draw("CHÍNH SÁCH HỦY PHÒNG", left, 248, 9, true, brown);
  page.drawRectangle({ x: left, y: 192, width, height: 48, color: rgb(0.949, 0.969, 0.957) });
  page.drawRectangle({ x: left, y: 192, width: 6, height: 48, color: green });
  drawWrapped(v.cancellation_policy ?? "", left + 18, 222, width - 36, 10.5, false, ink, 14);

  draw("CHUẨN BỊ NHẬN PHÒNG", left, 168, 9, true, brown);
  drawWrapped(v.prepare_checkin ?? "", left, 150, width, 10.5, false, muted, 14);

  draw("THÔNG TIN LIÊN HỆ", left, 116, 9, true, brown);
  page.drawRectangle({ x: left, y: 48, width, height: 58, color: pale });
  draw("Hỗ trợ tại cơ sở", left + 16, 88, 9, true, muted);
  draw(v.support_phone ?? "", left + 16, 70, 10.5, false, navy);
  draw(v.support_email ?? "", left + 16, 55, 10.5, false, navy);
  draw("Hỗ trợ đặt phòng", 316, 88, 9, true, muted);
  draw(v.booking_support_phone ?? "", 316, 70, 10.5, false, navy);
  draw(v.booking_support_email ?? "", 316, 55, 10.5, false, navy);

  page.drawLine({ start: { x: left, y: 36 }, end: { x: right, y: 36 }, thickness: 0.6, color: line });
  drawWrapped(renderEmailVariables(input.layout.footerText, v), left, 24, width, 8.5, false, muted, 11);
  return Buffer.from(await pdf.save());
}
