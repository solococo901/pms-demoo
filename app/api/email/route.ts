// AUDIT1257-20261223 — test/SMTP/danh tinh gui chi Admin (email.smtp); mau cua toa email.settings; status khong lo SMTP cho vai thuong.
// AUDIT1256-20261223 — email theo quyen email.send/email.settings o toa.
// FREEZE1-20261217 — code freeze fixes (see delivery notes).
// FOLIOFIX4-20261216 — gui tay luon ban moi + ghi loi truoc SMTP/PDF; Folio dung pham vi da chon.
// EMAIL5-20261216 — API email + xac nhan CityHouse Booking PDF/HTML.
import { NextResponse } from "next/server";
import {
  buildConfirmationPdf,
  buildEmailContent,
  buildInvoicePdf,
  cleanEmailSettings,
  emailBaseUrl,
  fmtMoney,
  getCaller,
  getPublicServiceClient,
  PUBLIC_EMAIL_SKIPPED_MESSAGE,
  isEmail,
  loadEmailSettings,
  logFailedEmail,
  messageFromRow,
  renderTemplate,
  reservationEmailContext,
  sendLoggedEmail,
  settingsFromRow,
  smtpConfig,
  writeServerAudit,
  type Row,
} from "@/lib/email-server";
import type { EmailSettings } from "@/lib/email-client";
import { roundMoney } from "@/lib/money"; // CURR3-20261218
import { renderEmailVariables, sampleEmailValues, type EmailTemplateKey } from "@/lib/email-layout";
import { computeTaxLines, folioServiceVatTotal, terminalFolioTotals } from "@/lib/booking-rules"; // FREEZE1-20261217
import { allocateRoomCharges, firstFolioOf, roomChargeTotalForFolio } from "@/lib/room-charge-folio"; // FREEZE1-20261217
import type { FolioItem, Reservation } from "@/lib/mock-data"; // FREEZE1-20261217

export const runtime = "nodejs";

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status });
const bad = (error: string, status = 400) => json({ ok: false, error }, status);

async function hotelFor(svc: any, hotelId: string, accountId?: string) {
  const { data, error } = await svc.from("hotels").select("*").eq("id", hotelId).maybeSingle();
  if (error || !data) return null;
  if (accountId && String(data.account_id) !== accountId) return null;
  return data as Row;
}

async function reservationFor(svc: any, hotelId: string, reservationId: string) {
  const { data } = await svc.from("reservations").select("*").eq("id", reservationId).eq("hotel_id", hotelId).maybeSingle();
  return (data ?? null) as Row | null;
}

async function alreadySent(svc: any, kind: string, reservationId?: string, invoiceId?: string) {
  let q = svc.from("email_messages").select("*").eq("kind", kind).eq("status", "sent").order("created_at", { ascending: false }).limit(1);
  if (reservationId) q = q.eq("reservation_id", reservationId);
  if (invoiceId) q = q.eq("invoice_id", invoiceId);
  const { data } = await q;
  return ((data ?? [])[0] ?? null) as Row | null;
}

async function failLogged(svc: any, input: { hotel: Row; reservation: Row; kind: "booking_confirmation" | "invoice" | "folio" | "custom"; recipient: string; subject: string; body?: string; error: string; caller?: any; invoiceId?: string | null; existingMessageId?: string; metadata?: Record<string, unknown> }) {
  return logFailedEmail({ svc, hotelId: String(input.hotel.id), accountId: String(input.hotel.account_id), reservationId: String(input.reservation.id), invoiceId: input.invoiceId ?? null, kind: input.kind, recipient: input.recipient, subject: input.subject, body: input.body, error: input.error, createdBy: input.caller?.userId ?? null, existingMessageId: input.existingMessageId, metadata: input.metadata });
}

async function sendConfirmation(svc: any, req: Request, input: {
  hotel: Row; reservation: Row; settings: EmailSettings; caller?: any; force?: boolean; existingMessageId?: string;
  recipientOverride?: string; subjectOverride?: string; bodyOverride?: string;
}) {
  const recipient = String(input.recipientOverride || input.reservation.guest_email || "").trim();
  if (!input.settings.confirmationEnabled && !input.force) return { ok: true, skipped: true, status: "skipped" };
  if (!isEmail(recipient)) return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: "booking_confirmation", recipient, subject: input.subjectOverride || input.settings.confirmationSubject, body: input.bodyOverride || input.settings.confirmationBody, error: "Đơn chưa có email khách hợp lệ nên chưa gửi xác nhận.", caller: input.caller, existingMessageId: input.existingMessageId }); // FOLIOFIX4-20261216
  if (!input.force && !input.existingMessageId) {
    const sent = await alreadySent(svc, "booking_confirmation", String(input.reservation.id));
    if (sent) return { ok: true, skipped: true, status: "sent", message: messageFromRow(sent) };
  }
  const values = await reservationEmailContext(svc, input.reservation, input.hotel);
  const rawBody = input.bodyOverride || input.settings.confirmationBody;
  const baseUrl = emailBaseUrl(req);
  const content = buildEmailContent(input.settings, "confirmation", rawBody, values, baseUrl);
  let pdf: Buffer;
  try {
    pdf = await buildConfirmationPdf({ hotel: input.hotel, reservation: input.reservation, values, layout: input.settings.layouts.confirmation, baseUrl });
  } catch (e) {
    return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: "booking_confirmation", recipient, subject: renderTemplate(input.subjectOverride || input.settings.confirmationSubject, values), body: rawBody, error: "Không tạo được PDF xác nhận: " + (e instanceof Error ? e.message : "lỗi không rõ"), caller: input.caller, existingMessageId: input.existingMessageId });
  } // FOLIOFIX4-20261216
  const result = await sendLoggedEmail({
    svc, hotelId: String(input.hotel.id), accountId: String(input.hotel.account_id),
    reservationId: String(input.reservation.id), kind: "booking_confirmation", recipient,
    subject: renderTemplate(input.subjectOverride || input.settings.confirmationSubject, values),
    body: content.text, html: content.html,
    fromName: input.settings.fromName, replyTo: input.settings.replyTo,
    attachments: [{ filename: `CityHouse_Booking_${input.reservation.id}.pdf`, content: pdf, contentType: "application/pdf" }],
    createdBy: input.caller?.userId ?? null, existingMessageId: input.existingMessageId,
    metadata: { source: input.caller ? "staff" : "public_booking", manual: !!input.caller, templateDisabledOverride: !input.settings.confirmationEnabled && !!input.force, body: rawBody, confirmationPdf: true },
  });
  if (result.ok) await writeServerAudit(svc, {
    hotelId: String(input.hotel.id), accountId: String(input.hotel.account_id),
    userId: input.caller?.userId ?? null, actorName: input.caller?.displayName ?? "Hệ thống email",
    action: "email_sent", entityId: String(input.reservation.id),
    summary: `Đã gửi email xác nhận đặt phòng tới ${recipient} · đơn ${input.reservation.id}`,
    details: { emailMessageId: result.message?.id, kind: "booking_confirmation", recipient },
  });
  return result;
}

async function sendInvoice(svc: any, input: {
  hotel: Row; reservation: Row; invoice: Row; settings: EmailSettings; caller: any;
  recipientOverride?: string; subjectOverride?: string; bodyOverride?: string; force?: boolean; existingMessageId?: string;
}) {
  const recipient = String(input.recipientOverride || input.reservation.guest_email || "").trim();
  if (!input.settings.invoiceEnabled && !input.force) return { ok: true, skipped: true, status: "skipped" };
  if (!isEmail(recipient)) return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: "invoice", recipient, subject: input.subjectOverride || input.settings.invoiceSubject, body: input.bodyOverride || input.settings.invoiceBody, error: "Đơn chưa có email khách hợp lệ nên chưa gửi hoá đơn.", caller: input.caller, invoiceId: String(input.invoice.id), existingMessageId: input.existingMessageId }); // FOLIOFIX4-20261216
  if (!input.force && !input.existingMessageId) {
    const sent = await alreadySent(svc, "invoice", String(input.reservation.id), String(input.invoice.id));
    if (sent) return { ok: true, skipped: true, status: "sent", message: messageFromRow(sent) };
  }
  const { data: rooms } = await svc.from("reservation_rooms").select("room_number").eq("reservation_id", input.reservation.id);
  let pdf: Buffer;
  try {
    pdf = await buildInvoicePdf({ invoice: input.invoice, reservation: input.reservation, hotel: input.hotel, rooms: (rooms ?? []).map((r: Row) => String(r.room_number)) });
  } catch (e) {
    return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: "invoice", recipient, subject: input.subjectOverride || input.settings.invoiceSubject, body: input.bodyOverride || input.settings.invoiceBody, error: "Không tạo được PDF hoá đơn: " + (e instanceof Error ? e.message : "lỗi không rõ"), caller: input.caller, invoiceId: String(input.invoice.id), existingMessageId: input.existingMessageId });
  } // FOLIOFIX4-20261216
  const currency = String(input.hotel.currency ?? "VND");
  const values = {
    ...(await reservationEmailContext(svc, input.reservation, input.hotel)),
    invoice_number: String(input.invoice.number),
    invoice_total: fmtMoney(Number(input.invoice.total_amount ?? 0), currency),
    invoice_paid: fmtMoney(Number(input.invoice.paid_amount ?? 0), currency),
    invoice_balance: fmtMoney(Math.max(0, Number(input.invoice.total_amount ?? 0) - Number(input.invoice.paid_amount ?? 0)), currency),
  };
  values.total = values.invoice_total;
  values.total_amount = values.invoice_total;
  values.paid_amount = values.invoice_paid;
  values.balance = values.invoice_balance;
  const rawBody = input.bodyOverride || input.settings.invoiceBody;
  const content = buildEmailContent(input.settings, "invoice", rawBody, values, emailBaseUrl());
  const result = await sendLoggedEmail({
    svc, hotelId: String(input.hotel.id), accountId: String(input.hotel.account_id),
    reservationId: String(input.reservation.id), invoiceId: String(input.invoice.id),
    kind: "invoice", recipient,
    subject: renderTemplate(input.subjectOverride || input.settings.invoiceSubject, values),
    body: content.text, html: content.html,
    fromName: input.settings.fromName, replyTo: input.settings.replyTo,
    attachments: [{ filename: `hoa-don-${input.invoice.number}.pdf`, content: pdf, contentType: "application/pdf" }],
    createdBy: input.caller?.userId ?? null, existingMessageId: input.existingMessageId,
    metadata: { invoiceNumber: input.invoice.number, manual: true, templateDisabledOverride: !input.settings.invoiceEnabled && !!input.force, body: rawBody },
  });
  if (result.ok) await writeServerAudit(svc, {
    hotelId: String(input.hotel.id), accountId: String(input.hotel.account_id),
    userId: input.caller?.userId ?? null, actorName: input.caller?.displayName ?? "Hệ thống email",
    action: "email_sent", entityId: String(input.reservation.id),
    summary: `Đã gửi hoá đơn ${input.invoice.number} PDF tới ${recipient} · đơn ${input.reservation.id}`,
    details: { emailMessageId: result.message?.id, kind: "invoice", invoiceId: input.invoice.id, recipient },
  });
  return result;
}


// FREEZE1-20261217: tong Folio tinh lai o may chu tu DB (folio_items +
// folios + ar_entries, lay het trang) theo dung pham vi folio da chon —
// so trinh duyet gui len chi de doi chieu, khong dung de gui.
async function recomputeFolioTotals(svc: any, reservation: Row, folioId?: string) {
  const pageAll = async (table: string, cols: string) => {
    const rows: Row[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await svc.from(table).select(cols)
        .eq("reservation_id", reservation.id).order("id", { ascending: true }).range(from, from + 999);
      if (error) throw new Error(error.message);
      rows.push(...((data ?? []) as Row[]));
      if (!data || data.length < 1000) break;
    }
    return rows;
  };
  const [{ data: hotelCurRow }, folioRows, itemRows, arRows] = await Promise.all([
    svc.from("hotels").select("currency").eq("id", reservation.hotel_id).maybeSingle(), // CURR3-20261218
    pageAll("folios", "id, name, created_at"),
    pageAll("folio_items", "id, date, label, amount, method, voided, kind, tax_amount, tax_code, posted_at, folio_id, payment_source, original_item_id, adjustment_target"),
    pageAll("ar_entries", "id, amount, folio_id"),
  ]);
  const folios = folioRows.map((r) => ({ id: String(r.id), name: String(r.name ?? ""), createdAt: r.created_at ? String(r.created_at) : undefined }));
  const currency = String(hotelCurRow?.currency ?? "VND"); // CURR3-20261218
  const first = firstFolioOf(folios);
  const scopeId = !folioId || folioId === "default" ? (first?.id ?? "default") : folioId;
  const scopeFolio = folios.find((f) => f.id === scopeId);
  if (folioId && folioId !== "default" && !scopeFolio) return null;
  const items: FolioItem[] = itemRows.map((r) => ({
    id: String(r.id), reservationId: String(reservation.id), date: String(r.date), label: String(r.label),
    amount: Number(r.amount ?? 0), method: (r.method as string | null) ?? undefined, voided: r.voided === true,
    kind: (r.kind as FolioItem["kind"]) ?? undefined, taxAmount: r.tax_amount == null ? undefined : Number(r.tax_amount),
    taxCode: (r.tax_code as string | null) ?? undefined, postedAt: (r.posted_at as string | null) ?? undefined,
    folioId: (r.folio_id as string | null) ?? undefined, paymentSource: (r.payment_source as FolioItem["paymentSource"]) ?? undefined,
    originalItemId: (r.original_item_id as string | null) ?? undefined,
    adjustmentTarget: (r.adjustment_target as FolioItem["adjustmentTarget"]) ?? undefined,
  }));
  const firstId = first?.id ?? "default";
  const scopeItems = items.filter((f) => (f.folioId ?? firstId) === scopeId);
  const live = scopeItems.filter((f) => !f.voided);
  const paid = live.filter((f) => f.method && f.method !== "direct_bill").reduce((a, f) => a + f.amount, 0);
  const transferred = arRows.filter((a) => (a.folio_id ?? firstId) === scopeId).reduce((a, r) => a + Number(r.amount ?? 0), 0);
  const booking = {
    id: String(reservation.id), status: reservation.status, channelCode: String(reservation.channel_code ?? ""),
    channexBookingId: reservation.channex_booking_id ?? undefined,
    paymentCollector: reservation.payment_collector ?? "hotel_collect",
    checkIn: String(reservation.check_in), checkOut: String(reservation.check_out),
    totalAmount: Number(reservation.total_amount ?? 0), paidAmount: paid, transferredAmount: transferred,
    taxSnapshot: reservation.tax_snapshot ?? undefined,
  } as unknown as Reservation;
  const terminal = terminalFolioTotals(booking, scopeItems);
  let total: number;
  if (terminal.isTerminal) {
    total = terminal.totalDue;
  } else {
    const nights: { date: string; price: number | null }[] = [];
    const rates = (reservation.nightly_rates ?? {}) as Record<string, number>;
    for (let t = new Date(`${booking.checkIn}T00:00:00Z`).getTime(); ; t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (d >= booking.checkOut) break;
      nights.push({ date: d, price: typeof rates[d] === "number" ? rates[d] : null });
    }
    const raw = nights.every((n) => n.price != null) ? nights
      : nights.map((n, i) => ({ date: n.date, price: i === nights.length - 1
          ? roundMoney(booking.totalAmount - roundMoney(booking.totalAmount / Math.max(1, nights.length), currency) * (nights.length - 1), currency)
          : roundMoney(booking.totalAmount / Math.max(1, nights.length), currency) }));
    const roomNights = allocateRoomCharges(booking.totalAmount, raw, currency);
    const room = roomChargeTotalForFolio(roomNights, items, scopeId, firstId);
    const tax = computeTaxLines({ booking, items: scopeItems, nightlyPrices: roomNights, currency });
    const roomExclusive = scopeId === firstId
      ? tax.roomExclusive - folios.filter((f) => f.id !== firstId)
          .reduce((a, f) => a + (booking.totalAmount > 0 ? roundMoney((tax.roomExclusive * roomChargeTotalForFolio(roomNights, items, f.id, firstId)) / booking.totalAmount, currency) : 0), 0)
      : booking.totalAmount > 0 ? roundMoney((tax.roomExclusive * room) / booking.totalAmount, currency) : 0;
    const charges = live.filter((f) => !f.method && f.kind !== "room").reduce((a, f) => a + f.amount, 0);
    total = room + charges + folioServiceVatTotal(live) + roomExclusive;
  }
  const balance = terminal.isTerminal && terminal.isChannel ? 0 : total - paid - transferred;
  return { folioId: scopeId, folioName: scopeFolio?.name ?? "Folio 1", total, paid, balance, transferred };
}

async function sendCompose(svc: any, input: {
  hotel: Row; reservation: Row; settings: EmailSettings; caller: any;
  kind: "folio" | "custom"; recipient: string; subject: string; body: string;
  attachInvoiceId?: string; existingMessageId?: string;
  folioId?: string; folioName?: string; folioSummary?: string; folioTotal?: number; folioPaid?: number; folioBalance?: number;
}) {
  const recipient = input.recipient.trim();
  let folioMeta = { folioId: input.folioId ?? null, folioName: input.folioName ?? null, folioSummary: input.folioSummary ?? null, folioTotal: input.folioTotal ?? null, folioPaid: input.folioPaid ?? null, folioBalance: input.folioBalance ?? null };
  if (!isEmail(recipient)) return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: input.kind, recipient, subject: input.subject, body: input.body, error: "Email người nhận chưa đúng định dạng.", caller: input.caller, existingMessageId: input.existingMessageId, metadata: folioMeta });
  if (!input.subject.trim() || !input.body.trim()) return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: input.kind, recipient, subject: input.subject, body: input.body, error: "Điền đủ tiêu đề và nội dung email.", caller: input.caller, existingMessageId: input.existingMessageId, metadata: folioMeta }); // FOLIOFIX4-20261216
  let attachments: { filename: string; content: Buffer; contentType: string }[] | undefined;
  let invoiceId: string | null = null;
  if (input.attachInvoiceId) {
    const { data: invoice } = await svc.from("invoices").select("*").eq("id", input.attachInvoiceId)
      .eq("hotel_id", input.hotel.id).eq("reservation_id", input.reservation.id).maybeSingle();
    if (!invoice || invoice.status === "voided") return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: input.kind, recipient, subject: input.subject, body: input.body, error: "Hoá đơn đính kèm không còn hiệu lực.", caller: input.caller, invoiceId: input.attachInvoiceId, existingMessageId: input.existingMessageId, metadata: folioMeta });
    const { data: rooms } = await svc.from("reservation_rooms").select("room_number").eq("reservation_id", input.reservation.id);
    let pdf: Buffer;
    try { pdf = await buildInvoicePdf({ invoice: invoice as Row, reservation: input.reservation, hotel: input.hotel, rooms: (rooms ?? []).map((r: Row) => String(r.room_number)) }); }
    catch (e) { return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: input.kind, recipient, subject: input.subject, body: input.body, error: "Không tạo được PDF hoá đơn đính kèm: " + (e instanceof Error ? e.message : "lỗi không rõ"), caller: input.caller, invoiceId: String(invoice.id), existingMessageId: input.existingMessageId, metadata: folioMeta }); }
    attachments = [{ filename: `hoa-don-${invoice.number}.pdf`, content: pdf, contentType: "application/pdf" }];
    invoiceId = String(invoice.id);
  }
  const values = await reservationEmailContext(svc, input.reservation, input.hotel);
  let bodyText = input.body.trim();
  if (input.kind === "folio") {
    const currency = String(input.hotel.currency ?? "VND");
    let recomputed: Awaited<ReturnType<typeof recomputeFolioTotals>>;
    try { recomputed = await recomputeFolioTotals(svc, input.reservation, input.folioId); }
    catch (e) {
      return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: input.kind, recipient, subject: input.subject, body: input.body, error: "Không tính lại được tổng Folio từ dữ liệu máy chủ nên chưa gửi: " + (e instanceof Error ? e.message : "lỗi không rõ"), caller: input.caller, metadata: folioMeta });
    }
    if (!recomputed)
      return failLogged(svc, { hotel: input.hotel, reservation: input.reservation, kind: input.kind, recipient, subject: input.subject, body: input.body, error: "Folio đã chọn không thuộc đơn này — tải lại trang rồi gửi lại.", caller: input.caller, metadata: folioMeta });
    const summary = `Folio: ${recomputed.folioName}\nTổng ${recomputed.folioName}: ${fmtMoney(recomputed.total, currency)}\nĐã thanh toán: ${fmtMoney(recomputed.paid, currency)}${recomputed.transferred ? `\nĐã chuyển phải thu: ${fmtMoney(recomputed.transferred, currency)}` : ""}\nCòn nợ: ${fmtMoney(Math.max(0, recomputed.balance), currency)}`;
    // Ban tom tat trinh duyet chen san vao noi dung thi thay bang ban
    // tinh lai o may chu; phan chu le tan tu sua giu nguyen.
    if (input.folioSummary && bodyText.includes(input.folioSummary))
      bodyText = bodyText.split(input.folioSummary).join(summary);
    values.folio_summary = summary;
    values.folio_name = recomputed.folioName;
    values.total = fmtMoney(recomputed.total, currency); values.total_amount = values.total; values.folio_total = values.total;
    values.paid_amount = fmtMoney(recomputed.paid, currency); values.folio_paid = values.paid_amount;
    values.balance = fmtMoney(Math.max(0, recomputed.balance), currency); values.folio_balance = values.balance;
    folioMeta = { folioId: recomputed.folioId, folioName: recomputed.folioName, folioSummary: summary, folioTotal: recomputed.total, folioPaid: recomputed.paid, folioBalance: recomputed.balance };
  } // FREEZE1-20261217
  const content = buildEmailContent(input.settings, input.kind, bodyText, values, emailBaseUrl());
  const result = await sendLoggedEmail({
    svc, hotelId: String(input.hotel.id), accountId: String(input.hotel.account_id),
    reservationId: String(input.reservation.id), invoiceId, kind: input.kind, recipient,
    subject: renderTemplate(input.subject.trim(), values), body: content.text, html: content.html,
    fromName: input.settings.fromName, replyTo: input.settings.replyTo, attachments,
    createdBy: input.caller?.userId ?? null, existingMessageId: input.existingMessageId,
    metadata: { source: "compose", manual: true, attachInvoiceId: invoiceId, body: bodyText, ...folioMeta },
  });
  if (result.ok) await writeServerAudit(svc, {
    hotelId: String(input.hotel.id), accountId: String(input.hotel.account_id),
    userId: input.caller?.userId ?? null, actorName: input.caller?.displayName ?? "Hệ thống email",
    action: "email_sent", entityId: String(input.reservation.id),
    summary: `Đã gửi ${input.kind === "folio" ? "email Folio" : "tin nhắn email"} tới ${recipient} · đơn ${input.reservation.id}`,
    details: { emailMessageId: result.message?.id, kind: input.kind, recipient, invoiceId },
  });
  return result;
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Row;
  const action = String(body.action ?? "");
  const hotelId = String(body.hotelId ?? "");
  if (!hotelId) return bad("Thiếu khách sạn.");

  // Dat online cong khai: chi gui xac nhan cho don website vua tao,
  // nguoi nhan lay tu DB va chi gui 1 lan. Khong nhan recipient tu trinh duyet.
  if (action === "public_confirmation") {
    const svc = await getPublicServiceClient();
    if (!svc) return json({ ok: true, skipped: true, status: "skipped", error: PUBLIC_EMAIL_SKIPPED_MESSAGE });
    const hotel = await hotelFor(svc, hotelId);
    const reservation = await reservationFor(svc, hotelId, String(body.reservationId ?? ""));
    if (!hotel || !reservation) return bad("Không tìm thấy đơn.", 404);
    const bookedAt = new Date(String(reservation.booked_at ?? "")).getTime();
    if (reservation.channel_code !== "website" || !["pending", "confirmed"].includes(String(reservation.status)) || !bookedAt || Date.now() - bookedAt > 30 * 60_000)
      return bad("Đơn không đủ điều kiện gửi xác nhận tự động.", 403);
    const settings = await loadEmailSettings(svc, hotelId);
    const result = await sendConfirmation(svc, req, { hotel, reservation, settings });
    return json(result as Record<string, unknown>, result.ok ? 200 : 502);
  }

  const caller = await getCaller(req);
  if (!caller) return bad("Bạn chưa đăng nhập hoặc chưa có hồ sơ người dùng.", 403);
  const svc = caller.client;
  const hotel = await hotelFor(svc, hotelId, caller.accountId);
  if (!hotel) return bad("Không tìm thấy khách sạn trong tài khoản của bạn.", 404);
  const emailPermission = action === "test" ? "email.smtp" : action === "save_settings" ? "email.settings" : "email.send"; // AUDIT1257
  const { data: emailAllowed, error: emailPermErr } = await caller.client.rpc("auth_has_permission", { p_hotel_id: hotelId, p_permission: emailPermission });
  if (emailPermErr || emailAllowed !== true)
    return bad("Vai trò của bạn ở khách sạn này không có quyền email này. Kiểm tra đã chạy SQL 68 chưa.", 403);
  const settings = await loadEmailSettings(svc, hotelId);
  const cfg = smtpConfig();
  // AUDIT1257: quyen SMTP toan he (chi Admin hieu luc duoc qua SQL 69).
  const hasEmailPerm = async (p: string) => {
    const { data } = await caller.client.rpc("auth_has_permission", { p_hotel_id: hotelId, p_permission: p });
    return data === true;
  };

  if (action === "status" || action === "logs") {
    let q = svc.from("email_messages").select("*").eq("hotel_id", hotelId).order("created_at", { ascending: false }).limit(50);
    if (body.reservationId) q = q.eq("reservation_id", String(body.reservationId));
    const { data, error } = await q;
    if (error) return bad("Chưa đọc được nhật ký email: " + error.message + ". Kiểm tra đã chạy SQL EMAIL3 chưa.", 500);
    const profile = (hotel.profile && typeof hotel.profile === "object" ? hotel.profile : {}) as Row;
    const canEmailSettings = await hasEmailPerm("email.settings"); // AUDIT1257
    return json({
      ok: true, settings: canEmailSettings ? settings : { ...settings, testRecipient: "" },
      hotel: {
        name: String(hotel.name ?? ""), logoUrl: String(profile.logoUrl ?? ""),
        address: String(hotel.address ?? profile.address ?? ""), phone: String(hotel.phone ?? profile.phone ?? ""),
        email: String(hotel.email ?? profile.email ?? ""), websiteUrl: String(profile.websiteUrl ?? ""),
        timezone: String(hotel.timezone ?? "Asia/Ho_Chi_Minh"),
        checkInTime: String(hotel.check_in_time ?? "14:00").slice(0, 5),
        checkOutTime: String(hotel.check_out_time ?? "12:00").slice(0, 5),
      },
      // AUDIT1257: chi Admin (email.smtp) moi nhan host/port/from/bien thieu;
      // vai gui email thuong chi nhan mau + nhat ky don cua minh.
      smtp: (await hasEmailPerm("email.smtp"))
        ? { configured: cfg.configured, host: cfg.host, port: cfg.port, from: cfg.fromAddress, missing: cfg.missing }
        : undefined,
      messages: ((data ?? []) as Row[]).map(messageFromRow),
    });
  }

  if (action === "save_settings") {
    
    const rawNext = body.settings as EmailSettings;
    if (!rawNext) return bad("Thiếu cài đặt email.");
    if (rawNext.replyTo && !isEmail(rawNext.replyTo)) return bad("Email trả lời chưa đúng định dạng.");
    if (rawNext.testRecipient && !isEmail(rawNext.testRecipient)) return bad("Email nhận test chưa đúng định dạng.");
    for (const [label, subject, text] of [
      ["Xác nhận đặt phòng", rawNext.confirmationSubject, rawNext.confirmationBody],
      ["Hoá đơn PDF", rawNext.invoiceSubject, rawNext.invoiceBody],
      ["Email Folio", rawNext.folioSubject, rawNext.folioBody],
      ["Tin nhắn tới khách", rawNext.customSubject, rawNext.customBody],
    ] as const) {
      if (!String(subject ?? "").trim() || !String(text ?? "").trim()) return bad(`Mẫu ${label} chưa có đủ tiêu đề và nội dung.`);
    }
    const cleaned = cleanEmailSettings(rawNext);
    if (cleaned.error) return bad(cleaned.error);
    const next = cleaned.settings;
    // AUDIT1257: Quan ly toa luu mau nhung khong doi danh tinh gui/test toan he.
    if (!(await hasEmailPerm("email.smtp"))) {
      next.fromName = settings.fromName; next.replyTo = settings.replyTo; next.testRecipient = settings.testRecipient;
    }
    const { data, error } = await svc.from("email_settings").upsert({
      hotel_id: hotelId, account_id: caller.accountId,
      from_name: next.fromName.trim() || "CityHouse", reply_to: next.replyTo.trim() || null,
      confirmation_enabled: next.confirmationEnabled, invoice_enabled: next.invoiceEnabled,
      confirmation_subject: next.confirmationSubject, confirmation_body: next.confirmationBody,
      invoice_subject: next.invoiceSubject, invoice_body: next.invoiceBody,
      folio_subject: next.folioSubject, folio_body: next.folioBody,
      custom_subject: next.customSubject, custom_body: next.customBody,
      layout: next.layouts,
      test_recipient: next.testRecipient.trim() || null,
      updated_at: new Date().toISOString(), updated_by: caller.userId,
    }).select("*").single();
    if (error) return bad("Lưu cài đặt email không thành công: " + error.message + ". Kiểm tra đã chạy SQL EMAIL4 chưa.", 500);
    return json({ ok: true, settings: settingsFromRow(hotelId, data as Row) });
  }

  if (action === "test") {
    
    const draft = body.settings ? cleanEmailSettings(body.settings as EmailSettings) : null;
    if (draft?.error) return bad(draft.error);
    const useSettings = draft?.settings ?? settings;
    const recipient = String(body.recipient || useSettings.testRecipient || caller.email || "").trim();
    const templateKey = (["confirmation", "invoice", "folio", "custom"].includes(String(body.templateKey)) ? String(body.templateKey) : "") as EmailTemplateKey | "";
    const profile = (hotel.profile && typeof hotel.profile === "object" ? hotel.profile : {}) as Row;
    const values = sampleEmailValues(String(hotel.name ?? "Khách sạn"), {
      hotel_address: String(hotel.address ?? profile.address ?? ""),
      hotel_phone: String(hotel.phone ?? profile.phone ?? ""),
      hotel_email: String(hotel.email ?? profile.email ?? ""),
      support_phone: String(profile.supportPhone ?? hotel.phone ?? profile.phone ?? ""),
      support_email: String(profile.supportEmail ?? hotel.email ?? profile.email ?? ""),
      check_in_time: String(hotel.check_in_time ?? "14:00").slice(0, 5),
      check_out_time: String(hotel.check_out_time ?? "12:00").slice(0, 5),
      timezone: String(hotel.timezone ?? "Asia/Ho_Chi_Minh") === "Asia/Ho_Chi_Minh" ? "Giờ Việt Nam (UTC+7)" : String(hotel.timezone),
    });
    const subjectTemplate = templateKey === "confirmation" ? useSettings.confirmationSubject
      : templateKey === "invoice" ? useSettings.invoiceSubject
        : templateKey === "folio" ? useSettings.folioSubject
          : templateKey === "custom" ? useSettings.customSubject : "";
    const bodyTemplate = templateKey === "confirmation" ? useSettings.confirmationBody
      : templateKey === "invoice" ? useSettings.invoiceBody
        : templateKey === "folio" ? useSettings.folioBody
          : templateKey === "custom" ? useSettings.customBody : "";
    const content = templateKey
      ? buildEmailContent(useSettings, templateKey, bodyTemplate, values, emailBaseUrl(req))
      : { text: `Kính chào anh/chị,\n\nĐây là email test từ cityhousePMS qua Google Workspace SMTP relay.\nKhách sạn: ${hotel.name}\nMáy chủ gửi: ${cfg.host}:${cfg.port}\n\nNếu nhận được email này, cấu hình gửi đã hoạt động.`, html: undefined as string | undefined };
    const testPdf = templateKey === "confirmation" ? await buildConfirmationPdf({
      hotel, reservation: { id: values.booking_code }, values,
      layout: useSettings.layouts.confirmation, baseUrl: emailBaseUrl(req),
    }) : null;
    const result = await sendLoggedEmail({
      svc, hotelId, accountId: caller.accountId, kind: "test", recipient,
      subject: templateKey ? `[TEST] ${renderEmailVariables(subjectTemplate, values)}` : `Email test cityhousePMS — ${hotel.name}`,
      body: content.text, html: content.html,
      attachments: testPdf ? [{ filename: `CityHouse_Booking_${values.booking_code}.pdf`, content: testPdf, contentType: "application/pdf" }] : undefined,
      fromName: useSettings.fromName, replyTo: useSettings.replyTo, createdBy: caller.userId,
      metadata: { smtpHost: cfg.host, smtpPort: cfg.port, templateKey: templateKey || null, body: bodyTemplate || content.text },
    });
    return json(result as Record<string, unknown>, result.ok ? 200 : 502);
  }

  if (action === "retry") {
    const { data: old } = await svc.from("email_messages").select("*").eq("id", String(body.messageId ?? "")).eq("hotel_id", hotelId).maybeSingle();
    if (!old) return bad("Không tìm thấy email cần gửi lại.", 404);
    if (old.status !== "failed") return bad(old.status === "sent" ? "Email này đã gửi thành công, không gửi lại bằng nút thử lại." : "Email này đang chờ/đang gửi — tải lại nhật ký sau vài giây, không bấm gửi lại trùng."); // FOLIOFIX4-20261216
    if (old.kind === "test") {
      if (!(await hasEmailPerm("email.smtp"))) return bad("Gửi lại email test chỉ Admin hệ thống làm được.", 403); // AUDIT1257
      const result = await sendLoggedEmail({
        svc, hotelId, accountId: caller.accountId, kind: "test", recipient: String(old.recipient),
        subject: String(old.subject), body: `Đây là email test gửi lại từ cityhousePMS qua Google Workspace SMTP relay.\nKhách sạn: ${hotel.name}`,
        fromName: settings.fromName, replyTo: settings.replyTo, createdBy: caller.userId,
        existingMessageId: String(old.id),
      });
      return json(result as Record<string, unknown>, result.ok ? 200 : 502);
    }
    const reservation = old.reservation_id ? await reservationFor(svc, hotelId, String(old.reservation_id)) : null;
    if (!reservation) return bad("Không tìm thấy đơn của email cần gửi lại.", 404);
    if (old.kind === "booking_confirmation") {
      const result = await sendConfirmation(svc, req, { hotel, reservation, settings, caller, force: true, existingMessageId: String(old.id), recipientOverride: String(old.recipient), subjectOverride: String(old.subject), bodyOverride: String((old.metadata as Row | null)?.body ?? "") || undefined });
      return json(result as Record<string, unknown>, result.ok ? 200 : 502);
    }
    if (old.kind === "invoice") {
      const { data: invoice } = await svc.from("invoices").select("*").eq("id", String(old.invoice_id ?? "")).eq("hotel_id", hotelId).maybeSingle();
      if (!invoice) return bad("Không tìm thấy hoá đơn của email cần gửi lại.", 404);
      const result = await sendInvoice(svc, { hotel, reservation, invoice: invoice as Row, settings, caller, recipientOverride: String(old.recipient), subjectOverride: String(old.subject), bodyOverride: String((old.metadata as Row | null)?.body ?? "") || undefined, force: true, existingMessageId: String(old.id) });
      return json(result as Record<string, unknown>, result.ok ? 200 : 502);
    }
    if (old.kind === "folio" || old.kind === "custom") {
      const meta = (old.metadata ?? {}) as Row;
      const result = await sendCompose(svc, { hotel, reservation, settings, caller, kind: old.kind, recipient: String(old.recipient), subject: String(old.subject), body: String(meta.body ?? ""), attachInvoiceId: meta.attachInvoiceId ? String(meta.attachInvoiceId) : undefined, existingMessageId: String(old.id), folioId: meta.folioId ? String(meta.folioId) : undefined, folioName: meta.folioName ? String(meta.folioName) : undefined, folioSummary: meta.folioSummary ? String(meta.folioSummary) : undefined, folioTotal: meta.folioTotal != null ? Number(meta.folioTotal) : undefined, folioPaid: meta.folioPaid != null ? Number(meta.folioPaid) : undefined, folioBalance: meta.folioBalance != null ? Number(meta.folioBalance) : undefined });
      return json(result as Record<string, unknown>, result.ok ? 200 : 502);
    }
    return bad("Loại email này không gửi lại được.");
  }

  const reservation = await reservationFor(svc, hotelId, String(body.reservationId ?? ""));
  if (!reservation) return bad("Không tìm thấy đơn.", 404);

  if (action === "confirmation") {
    const result = await sendConfirmation(svc, req, { hotel, reservation, settings, caller, force: true, recipientOverride: body.recipient ? String(body.recipient) : undefined, subjectOverride: body.subject ? String(body.subject) : undefined, bodyOverride: body.body ? String(body.body) : undefined }); // FOLIOFIX4-20261216: nhan vien gui tay luon ban moi
    return json(result as Record<string, unknown>, result.ok ? 200 : 502);
  }
  if (action === "invoice") {
    let invoice: Row | null = null;
    if (body.invoiceId) {
      const { data } = await svc.from("invoices").select("*").eq("id", String(body.invoiceId)).eq("hotel_id", hotelId).eq("reservation_id", reservation.id).maybeSingle();
      invoice = (data ?? null) as Row | null;
    } else {
      const { data } = await svc.from("invoices").select("*").eq("hotel_id", hotelId).eq("reservation_id", reservation.id)
        .eq("kind", "invoice").neq("status", "voided").order("created_at", { ascending: false }).limit(1);
      invoice = (((data ?? []) as Row[])[0] ?? null);
    }
    if (!invoice) { const r = await failLogged(svc, { hotel, reservation, kind: "invoice", recipient: String(body.recipient ?? reservation.guest_email ?? ""), subject: String(body.subject ?? settings.invoiceSubject), body: String(body.body ?? settings.invoiceBody), error: "Đơn chưa có hoá đơn để gửi. Tạo hoá đơn trước rồi mới gửi email.", caller }); return json(r as Record<string, unknown>, 400); }
    if (invoice.status === "voided") { const r = await failLogged(svc, { hotel, reservation, kind: "invoice", recipient: String(body.recipient ?? reservation.guest_email ?? ""), subject: String(body.subject ?? settings.invoiceSubject), body: String(body.body ?? settings.invoiceBody), error: "Hoá đơn đã huỷ, không gửi email.", caller, invoiceId: String(invoice.id) }); return json(r as Record<string, unknown>, 400); } // FOLIOFIX4-20261216
    const result = await sendInvoice(svc, {
      hotel, reservation, invoice, settings, caller,
      recipientOverride: body.recipient ? String(body.recipient) : undefined,
      subjectOverride: body.subject ? String(body.subject) : undefined,
      bodyOverride: body.body ? String(body.body) : undefined,
      force: true, // FOLIOFIX4-20261216
    });
    return json(result as Record<string, unknown>, result.ok ? 200 : 502);
  }
  if (action === "compose") {
    const kind = body.kind === "folio" ? "folio" : "custom";
    const result = await sendCompose(svc, { hotel, reservation, settings, caller, kind, recipient: String(body.recipient ?? ""), subject: String(body.subject ?? ""), body: String(body.body ?? ""), attachInvoiceId: body.attachInvoiceId ? String(body.attachInvoiceId) : undefined, folioId: body.folioId ? String(body.folioId) : undefined, folioName: body.folioName ? String(body.folioName) : undefined, folioSummary: body.folioSummary ? String(body.folioSummary) : undefined, folioTotal: body.folioTotal != null ? Number(body.folioTotal) : undefined, folioPaid: body.folioPaid != null ? Number(body.folioPaid) : undefined, folioBalance: body.folioBalance != null ? Number(body.folioBalance) : undefined });
    return json(result as Record<string, unknown>, result.ok ? 200 : 502);
  }
  return bad("Thao tác email không hợp lệ.");
}
