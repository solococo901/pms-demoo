// AUDIT1222-20261221 — ma tai khoan lay tu hotels (khong tin ma demo cu trong channel_connections); property_id ghi de gia tri hang doi.
// AUDIT1221-20261221 — don doi ngay gui lai ca dem cu; hom nay gio VN.
// CHANCERT5-20261221 — hoi phuc sending ket ke ca locked_at null, dedupe tich luy.
// CHANCERT4-20261221 — may chu gop tung truong, chi xoa/gui dung ID da nhan, dedupe tung truong.
// CHANCERT1-20261221 — may chu nen khoang ngay + luu ma task tung luot gui.
// CURR3-20261218 — keo don giu xu USD; lech tien te kenh/khach san thi giu don chua ack.
// MVP1A-20261218 — lib/channex-server.ts
// Bo xu ly Channex phia may chu dung chung cho webhook, keo bu dinh ky va
// nut keo tay: ghi hop thu ben (channex_inbox) truoc, xu ly don, gui ton
// lai qua hang doi, xong moi ack. Logic don giu nguyen ban trinh duyet cu
// (ChannexBookings) de khong doi hanh vi da test.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { fetchAllPages } from "@/lib/paged-query";
import { computeChannexValues, compressChannexValues, mergeChannexPayloads, channexDeltaPayload, cumulativeSentPayloads } from "@/lib/channex-compute";
import { buildRoomTaxSnapshot, defaultRoomTaxSnapshot, loadTaxTables } from "@/lib/booking-rules";
import { DEFAULT_TAXES, type SourceTaxAssignment, type TaxFee } from "@/lib/mock-data";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218

export const MVP1A_SENTINEL = "MVP1A-20261218";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

export function channexEnv(): "staging" | "production" {
  return process.env.CHANNEX_ENV === "production" ? "production" : "staging";
}
export function channexBase(): string {
  return channexEnv() === "production" ? "https://app.channex.io" : "https://staging.channex.io";
}

// May chu tu dong (webhook/cron) khong co nguoi dang nhap nen khoa
// service_role PHAI nam trong bien moi truong, khong doc tu admin_secrets.
export function getServiceClient(): { svc: SupabaseClient | null; missing: string[] } {
  const missing: string[] = [];
  if (!SUPABASE_URL) missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!SERVICE_KEY) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (missing.length > 0) return { svc: null, missing };
  return {
    svc: createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
    missing,
  };
}

export function configStatus() {
  return {
    channexApiKey: !!process.env.CHANNEX_API_KEY,
    channexEnv: channexEnv(),
    serviceRoleKey: !!SERVICE_KEY,
    webhookSecret: !!process.env.CHANNEX_WEBHOOK_SECRET,
    webhookHmacSecret: !!process.env.CHANNEX_WEBHOOK_HMAC_SECRET,
    cronSecret: !!process.env.CRON_SECRET,
  };
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// Cron goi bang header x-cron-secret hoac Authorization: Bearer <secret>.
export function verifyCronSecret(req: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (!secret) return false;
  const header = req.headers.get("x-cron-secret") ?? "";
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  return safeEqual(header, secret) || safeEqual(bearer, secret);
}

// Webhook Channex: HMAC-SHA256 (khuyen nghi chinh thuc) va/hoac header
// bi mat dung chung X-Channex-Webhook-Secret. Cau hinh co nao thi kiem
// tra co do; chua cau hinh gi thi TU CHOI (khong nhan webhook vo danh).
export function verifyChannexWebhook(
  req: Request,
  rawBody: string
): { ok: boolean; reason?: string } {
  const hmacSecret = process.env.CHANNEX_WEBHOOK_HMAC_SECRET ?? "";
  const sharedSecret = process.env.CHANNEX_WEBHOOK_SECRET ?? "";
  if (!hmacSecret && !sharedSecret)
    return { ok: false, reason: "webhook secret not configured" };
  if (hmacSecret) {
    const ts = req.headers.get("x-hmac-timestamp") ?? "";
    const sigs = (req.headers.get("x-hmac-signature-256") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!ts || sigs.length === 0) return { ok: false, reason: "missing hmac headers" };
    if (Math.abs(Date.now() / 1000 - Number(ts)) > 300)
      return { ok: false, reason: "hmac timestamp out of tolerance" };
    const expected = createHmac("sha256", hmacSecret).update(`${ts}.${rawBody}`).digest("hex");
    if (!sigs.some((s) => safeEqual(s.toLowerCase(), expected)))
      return { ok: false, reason: "hmac signature mismatch" };
  }
  if (sharedSecret) {
    const given = req.headers.get("x-channex-webhook-secret") ?? "";
    if (!safeEqual(given, sharedSecret)) return { ok: false, reason: "shared secret mismatch" };
  }
  return { ok: true };
}

type ChannexReply = { status: number; json: any; retryAfterSec: number | null };

export async function channexFetch(path: string, init?: RequestInit): Promise<ChannexReply> {
  const apiKey = process.env.CHANNEX_API_KEY ?? "";
  if (!apiKey) throw new Error("Chưa cấu hình CHANNEX_API_KEY trong biến môi trường máy chủ.");
  const res = await fetch(`${channexBase()}${path}`, {
    ...init,
    headers: { "user-api-key": apiKey, "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const json = await res.json().catch(() => null);
  const headerRetry = Number(res.headers.get("retry-after") ?? "");
  const bodyRetry = Number(json?.errors?.details?.retry_after ?? "");
  return {
    status: res.status,
    json,
    retryAfterSec: Number.isFinite(headerRetry) && headerRetry > 0 ? headerRetry
      : Number.isFinite(bodyRetry) && bodyRetry > 0 ? bodyRetry : null,
  };
}

export async function claimLease(svc: SupabaseClient, name: string, seconds: number): Promise<string | null> {
  const owner = `${MVP1A_SENTINEL}-${randomInt(1e9)}-${Date.now()}`;
  const { data, error } = await svc.rpc("claim_job_lease", { p_name: name, p_owner: owner, p_seconds: seconds });
  if (error) throw new Error("Chưa chạy SQL 56 (claim_job_lease): " + error.message);
  return data === true ? owner : null;
}
export async function releaseLease(svc: SupabaseClient, name: string, owner: string) {
  await svc.rpc("release_job_lease", { p_name: name, p_owner: owner }).then(() => undefined, () => undefined);
}

export async function getServerState(svc: SupabaseClient, key: string): Promise<Record<string, unknown> | null> {
  const { data } = await svc.from("server_state").select("value, updated_at").eq("key", key).maybeSingle();
  if (!data) return null;
  return { ...((data.value ?? {}) as Record<string, unknown>), _updatedAt: data.updated_at };
}
export async function setServerState(svc: SupabaseClient, key: string, value: Record<string, unknown>) {
  await svc.from("server_state").upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
}

// ---------- Kieu du lieu revision (giong ban trinh duyet) ----------
type CxRoom = {
  currency?: string | null;
  room_type_id?: string | null;
  rate_plan_id?: string | null;
  checkin_date?: string;
  checkout_date?: string;
  amount?: string;
  occupancy?: { adults?: number; children?: number; infants?: number };
  meta?: {
    free_text?: string | null;
    room_remarks?: string[] | null;
    smoking_preferences?: string | null;
    bed_preferences?: string | null;
    meal_plan?: string | null;
    policies?: string | null;
  } | null;
};
export type CxAttrs = {
  id: string;
  booking_id: string;
  property_id?: string;
  ota_reservation_code?: string;
  ota_name?: string;
  meta?: { source?: string };
  status: string;
  rooms?: CxRoom[];
  customer?: { name?: string; surname?: string; phone?: string; mail?: string; address?: string; city?: string; country?: string; zip?: string };
  occupancy?: { adults?: number; children?: number; infants?: number };
  arrival_date?: string;
  departure_date?: string;
  amount?: string;
  currency?: string | null;
  payment_collect?: string | null;
  notes?: string | null;
  inserted_at?: string;
};
export type CxRevision = { id: string; attributes: CxAttrs };

const MONEY_NOTE_LABELS = [
  "Listing Base Price", "Total Paid Amount", "Transient Occupancy Tax Paid Amount",
  "Listing Security Price", "Listing Cancellation Payout", "Listing Cancellation Host Fee",
  "Occupancy Tax Amount Paid To Host", "Guest Paid", "Payment Due", "OTA Commission",
];
function cleanChannexNote(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const kept = raw.split("\n").map((l) => l.trim()).filter((l) => l.length > 0)
    .filter((l) => !/^đơn test\b/i.test(l) && !/^mã ota\s*:/i.test(l))
    .filter((l) => !MONEY_NOTE_LABELS.some((label) => l.toLowerCase().startsWith(label.toLowerCase() + ":")));
  return kept.length > 0 ? kept.join("\n") : null;
}
function roomNoteParts(room: CxRoom, against: string | null): string[] {
  const meta = room.meta ?? {};
  const againstLines = (against ?? "").split("\n").map((l) => l.trim().toLowerCase()).filter(Boolean);
  const out: string[] = [];
  const push = (v: string | null | undefined) => {
    const t = (v ?? "").trim();
    if (!t) return;
    if (againstLines.includes(t.toLowerCase())) return;
    if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  push(meta.free_text ?? null);
  if (Array.isArray(meta.room_remarks)) meta.room_remarks.forEach((x) => push(x));
  const smoke = (meta.smoking_preferences ?? "").trim();
  if (smoke) {
    const sl = smoke.toLowerCase();
    push(sl === "non-smoking" ? "Không hút thuốc" : sl === "smoking" ? "Hút thuốc" : smoke);
  }
  push(meta.bed_preferences ?? null);
  push(meta.meal_plan ?? null);
  push(meta.policies ?? null);
  return out;
}
function channelFromOta(otaName?: string): string {
  const n = (otaName ?? "").toLowerCase();
  if (n.includes("website") || n.includes("direct")) return "website";
  if (n.includes("booking")) return "booking_com";
  if (n.includes("expedia")) return "expedia";
  if (n.includes("airbnb")) return "airbnb";
  if (n.includes("agoda")) return "agoda";
  return "frontdesk";
}
function sourceCodeFromOta(otaName?: string): string | null {
  const n = (otaName ?? "").toLowerCase();
  if (n.includes("booking")) return "booking-com";
  if (n.includes("expedia")) return "expedia";
  if (n.includes("agoda")) return "agoda";
  if (n.includes("airbnb")) return null;
  if (n.includes("website") || n.includes("direct")) return "website";
  if (n.includes("walk-in") || n.includes("walk in")) return "walk-in";
  if (n.includes("telephone") || n.includes("phone")) return "phone";
  if (n.includes("email")) return "email";
  return null;
}
function newCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 10; i++) s += chars[randomInt(chars.length)];
  return s;
}
function money(v?: string, currency?: string): number {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) ? roundMoney(n, currency) : 0;
}
export function stayDatesOf(checkIn: string, checkOut: string): string[] {
  const out: string[] = [];
  for (let d = checkIn; d < checkOut && out.length < 370;) {
    out.push(d);
    const t = new Date(d + "T12:00:00Z");
    t.setUTCDate(t.getUTCDate() + 1);
    d = t.toISOString().slice(0, 10);
  }
  return out;
}
const dShort = (d: string) => d.split("-").reverse().join("/");

// Bo thong tin the khoi ban goc truoc khi luu hop thu (khong luu the).
export function stripCardData(rev: CxRevision): CxRevision {
  const copy = JSON.parse(JSON.stringify(rev)) as CxRevision & { attributes: Record<string, unknown> };
  if (copy.attributes && typeof copy.attributes === "object") delete copy.attributes.guarantee;
  return copy;
}

// ---------- Xu ly 1 revision vao PMS (logic giong ban trinh duyet cu) ----------
export type HotelConn = {
  hotelId: string;
  accountId: string;
  propertyId: string;
  settings: Record<string, unknown>;
};

export async function loadConnectedHotels(svc: SupabaseClient): Promise<HotelConn[]> {
  const { data, error } = await svc
    .from("channel_connections")
    .select("hotel_id, account_id, external_property_id, settings, status")
    .eq("provider", "channex")
    .eq("status", "connected")
    .not("external_property_id", "is", null);
  if (error) throw new Error(error.message);
  // AUDIT1222: dong ket noi cu co the mang ma tai khoan demo ghi thang —
  // tai khoan chuan la hotels.account_id cua dung toa.
  const hotelIds = [...new Set((data ?? []).map((r: any) => r.hotel_id as string))];
  const { data: hotelRows } = hotelIds.length
    ? await svc.from("hotels").select("id, account_id").in("id", hotelIds)
    : { data: [] as { id: string; account_id: string }[] };
  const accountByHotel = new Map((hotelRows ?? []).map((h: any) => [h.id as string, h.account_id as string]));
  return (data ?? []).map((r: any) => ({
    hotelId: r.hotel_id as string,
    accountId: accountByHotel.get(r.hotel_id as string) ?? (r.account_id as string),
    propertyId: r.external_property_id as string,
    settings: (r.settings ?? {}) as Record<string, unknown>,
  }));
}

type HotelCtx = {
  conn: HotelConn;
  currency: string; // CURR3-20261218: hotels.currency
  typeByChannex: Map<string, string>;
  planByChannex: Map<string, string>;
  resByBooking: Map<string, string>;
  oldByBooking: Map<string, { checkIn: string; checkOut: string; guestName: string; total: number }>;
  splitByBooking: Set<string>;
  processed: Set<string>;
  membersByGroup: Map<string, string[]>;
  statusById: Map<string, string>;
  taxes: TaxFee[];
  sourceAssigns: SourceTaxAssignment[];
  taxLoaded: boolean;
  sourceByCode: Map<string, string>;
};

async function loadHotelCtx(svc: SupabaseClient, conn: HotelConn): Promise<HotelCtx> {
  const HOTEL_ID = conn.hotelId;
  const [typesRes, plansRes, resvRes, revRes, membersRes, tax, sourcesRes, hotelRes] = await Promise.all([
    svc.from("room_types").select("id, channex_id").eq("hotel_id", HOTEL_ID),
    svc.from("rate_plans").select("id, channex_id").eq("hotel_id", HOTEL_ID),
    fetchAllPages((from, to) => svc.from("reservations").select("id, channex_booking_id, check_in, check_out, guest_name, total_amount, split_stay_id, split_index, status").eq("hotel_id", HOTEL_ID).not("channex_booking_id", "is", null).order("id").range(from, to)),
    fetchAllPages((from, to) => svc.from("channex_revisions").select("revision_id").eq("hotel_id", HOTEL_ID).order("revision_id").range(from, to)),
    fetchAllPages((from, to) => svc.from("reservations").select("id, group_id, status").eq("hotel_id", HOTEL_ID).not("group_id", "is", null).order("id").range(from, to)),
    loadTaxTables(HOTEL_ID, svc),
    svc.from("reservation_sources").select("id, code, is_group").eq("hotel_id", HOTEL_ID),
    svc.from("hotels").select("currency").eq("id", HOTEL_ID).maybeSingle(), // CURR3-20261218
  ]);
  const membersByGroup = new Map<string, string[]>();
  for (const row of membersRes.data ?? []) {
    const gid = row.group_id as string;
    if (!membersByGroup.has(gid)) membersByGroup.set(gid, []);
    membersByGroup.get(gid)!.push(row.id as string);
  }
  const groupOrder = (id: string) => { const m = id.match(/-(\d+)$/); return m ? Number(m[1]) : 0; };
  for (const ids of membersByGroup.values()) ids.sort((a, b) => groupOrder(a) - groupOrder(b));
  const statusById = new Map<string, string>();
  for (const r of resvRes.data ?? []) statusById.set(r.id, r.status);
  for (const r of membersRes.data ?? []) statusById.set(r.id, r.status);
  const sourceByCode = new Map<string, string>();
  for (const row of (sourcesRes.data ?? []) as Record<string, unknown>[]) {
    if (row.is_group === true) continue;
    sourceByCode.set(String(row.code ?? ""), String(row.id));
  }
  return {
    conn,
    currency: (hotelRes.data?.currency as string | undefined) ?? "VND",
    typeByChannex: new Map((typesRes.data ?? []).filter((t: any) => t.channex_id).map((t: any) => [t.channex_id as string, t.id as string])),
    planByChannex: new Map((plansRes.data ?? []).filter((p: any) => p.channex_id).map((p: any) => [p.channex_id as string, p.id as string])),
    resByBooking: new Map((resvRes.data ?? []).map((r: any) => [r.channex_booking_id as string, r.id as string])),
    oldByBooking: new Map((resvRes.data ?? []).map((r: any) => [r.channex_booking_id as string, { checkIn: r.check_in as string, checkOut: r.check_out as string, guestName: r.guest_name as string, total: r.total_amount as number }])),
    splitByBooking: new Set((resvRes.data ?? []).filter((r: any) => r.split_stay_id).map((r: any) => r.channex_booking_id as string)),
    processed: new Set((revRes.data ?? []).map((r: any) => r.revision_id as string)),
    membersByGroup,
    statusById,
    taxes: tax.loaded ? tax.taxes : DEFAULT_TAXES,
    sourceAssigns: tax.sourceAssignments,
    taxLoaded: tax.loaded,
    sourceByCode,
  };
}

export type RevisionOutcome = {
  outcome: "new" | "modified" | "cancelled" | "pending" | "already" | "unmapped" | "split" | "currency_mismatch";
  line: string;
  reservationId?: string;
  touchedDates: string[];
};

async function processRevisionWithCtx(
  svc: SupabaseClient,
  ctx: HotelCtx,
  rev: CxRevision
): Promise<RevisionOutcome> {
  const HOTEL_ID = ctx.conn.hotelId;
  const ACCOUNT_ID = ctx.conn.accountId;
  const a = rev.attributes;
  const rooms = a.rooms ?? [];
  const checkIn0 = a.arrival_date ?? rooms[0]?.checkin_date ?? new Date().toISOString().slice(0, 10);
  const checkOut0 = a.departure_date ?? rooms[0]?.checkout_date ?? checkIn0;
  if (ctx.processed.has(rev.id)) {
    return { outcome: "already", line: `Revision ${rev.id} đã xử lý trước đó — chỉ ack bổ sung.`, touchedDates: stayDatesOf(checkIn0, checkOut0) };
  }
  // CURR3-20261218: don kenh khac tien te khach san thi GIU lai chua ack
  // (nhu chua mapping) — khong ghi so USD thanh VND hay nguoc lai.
  const bookingCurrency = (a.currency ?? rooms[0]?.currency ?? "").toUpperCase();
  if (bookingCurrency && bookingCurrency !== ctx.currency.toUpperCase()) {
    return { outcome: "currency_mismatch", line: `⚠️ Đơn kênh ${a.booking_id} tính bằng ${bookingCurrency} nhưng khách sạn đang dùng ${ctx.currency} — giữ trong hộp thư, chưa ack. Đổi tiền tệ trên Channex/OTA hoặc trong PMS cho khớp rồi hệ thống tự thử lại.`, touchedDates: [] };
  }
  const roomTypeIds = rooms.map((r) => (r.room_type_id ? ctx.typeByChannex.get(r.room_type_id) : undefined));
  if (rooms.length === 0 || roomTypeIds.some((t) => !t)) {
    return { outcome: "unmapped", line: "⚠️ Loại phòng trên Channex chưa được mapping — giữ trong hộp thư, chưa ack, sửa mapping xong hệ thống tự thử lại.", touchedDates: [] };
  }
  const checkIn = checkIn0;
  const checkOut = checkOut0;
  const bookingTotal = money(a.amount, ctx.currency);
  const roomTotals = rooms.map((r) => money(r.amount, ctx.currency));
  const sumRoomTotals = roundMoney(roomTotals.reduce((s, v) => s + v, 0), ctx.currency);
  const total = bookingTotal || sumRoomTotals;
  const memberTotals = rooms.length === 1 ? [total] : sumRoomTotals > 0 ? roomTotals
    : rooms.map((_, i) => i === rooms.length - 1
      ? roundMoney(bookingTotal - roundMoney(bookingTotal / rooms.length, ctx.currency) * (rooms.length - 1), ctx.currency)
      : roundMoney(bookingTotal / rooms.length, ctx.currency));
  const roomGuests = (r: CxRoom) => ({
    adults: r.occupancy?.adults ?? (rooms.length === 1 ? a.occupancy?.adults : undefined) ?? 2,
    children: r.occupancy?.children ?? (rooms.length === 1 ? a.occupancy?.children : undefined) ?? 0,
  });
  const collector = a.payment_collect === "ota" ? "channel_collect" : "hotel_collect";
  const sourceName = a.ota_name && a.ota_name.toLowerCase() !== "offline" ? a.ota_name : (a.meta?.source ?? a.ota_name);
  const pullSourceCode = sourceCodeFromOta(sourceName);
  const pullSourceId = pullSourceCode ? ctx.sourceByCode.get(pullSourceCode) ?? null : null;
  const pullSnapshot = ctx.taxLoaded
    ? buildRoomTaxSnapshot(ctx.taxes, ctx.sourceAssigns, pullSourceId)
    : defaultRoomTaxSnapshot();
  const guestName = [a.customer?.name, a.customer?.surname].filter(Boolean).join(" ").trim() || "Khách OTA";
  const topNote = cleanChannexNote(a.notes);
  const note = [topNote, ...roomNoteParts(rooms[0], topNote)].filter(Boolean).join("\n") || null;
  const memberNote = (i: number) => roomNoteParts(rooms[i], null).join("\n") || null;
  const cxAddress = [a.customer?.address, a.customer?.city, a.customer?.zip].filter(Boolean).join(", ");

  const existingId = ctx.resByBooking.get(a.booking_id);
  if (existingId && ctx.splitByBooking.has(a.booking_id)) {
    return { outcome: "split", line: `⚠️ Bỏ qua revision của đơn ${existingId}: đơn kênh đang thuộc kỳ tách đoạn, kéo đè sẽ phá nối ngày — xử lý tay ở trang chi tiết đơn.`, reservationId: existingId, touchedDates: [] };
  }
  let reservationId = existingId;
  let pendingPayload: Record<string, unknown> | null = null;
  const existingMemberIds = existingId ? (ctx.membersByGroup.get(existingId) ?? [existingId]) : [];
  const needsReview = !!existingId && a.status !== "new" && existingMemberIds.some((mid) => ["in_house", "checked_out"].includes(ctx.statusById.get(mid) ?? ""));
  const buildPatch = (r: CxRoom, i: number): Record<string, unknown> => {
    const g = roomGuests(r);
    const patch: Record<string, unknown> = {
      guest_name: guestName,
      guest_first_name: a.customer?.name ?? null,
      guest_last_name: a.customer?.surname ?? null,
      guest_phone: a.customer?.phone ?? null,
      ...(a.customer?.mail ? { guest_email: a.customer.mail } : {}),
      ...(a.customer?.country ? { guest_country: a.customer.country } : {}),
      ...(cxAddress ? { guest_address: cxAddress } : {}),
      group_id: rooms.length > 1 ? existingId : null,
      channel_code: channelFromOta(sourceName),
      payment_collector: collector,
      room_type_id: roomTypeIds[i]!,
      rate_plan_id: r.rate_plan_id ? ctx.planByChannex.get(r.rate_plan_id) ?? null : null,
      check_in: a.arrival_date ?? r.checkin_date ?? checkIn,
      check_out: a.departure_date ?? r.checkout_date ?? checkOut,
      adults: g.adults,
      children: g.children,
      total_amount: memberTotals[i],
      note: i === 0 ? note : memberNote(i),
    };
    if (a.status === "cancelled") patch.status = "cancelled";
    return patch;
  };

  if (existingId && needsReview) {
    const patches = rooms.map((r, i) => ({
      reservationId: existingMemberIds[i] ?? `${existingId}-${i + 1}`,
      isNew: !existingMemberIds[i],
      patch: buildPatch(r, i),
    }));
    pendingPayload = {
      summary: `${a.status === "cancelled" ? "Kênh huỷ" : "Kênh sửa"} đơn ${existingId} (${sourceName ?? "OTA"}): ${dShort(checkIn)} → ${dShort(checkOut)}, tổng ${formatMoneyExact(total, ctx.currency)}. Đơn đang ở/đã trả nên chưa áp dụng.`,
      sourceName: sourceName ?? null, revStatus: a.status, checkIn, checkOut, total, patches,
      cancelExcessIds: existingMemberIds.slice(rooms.length),
    };
  } else if (existingId) {
    const memberIds = ctx.membersByGroup.get(existingId) ?? [existingId];
    for (let i = 0; i < rooms.length; i++) {
      const patch = buildPatch(rooms[i], i);
      const mid = memberIds[i];
      if (mid) {
        const { error: upErr } = await svc.from("reservations").update(patch).eq("id", mid);
        if (upErr) throw new Error("Cập nhật đơn cũ lỗi: " + upErr.message);
      } else {
        const newId = `${existingId}-${i + 1}`;
        const { error: insErr } = await svc.from("reservations").insert({
          id: newId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, group_id: existingId,
          source_id: pullSourceId, tax_snapshot: pullSnapshot, ...patch,
          paid_amount: 0, status: a.status === "cancelled" ? "cancelled" : "confirmed",
          booked_at: a.inserted_at ?? new Date().toISOString(), channex_booking_id: null,
        });
        if (insErr) throw new Error("Ghi đơn mới lỗi: " + insErr.message);
        memberIds.push(newId);
      }
    }
    for (let i = rooms.length; i < memberIds.length; i++) {
      const { error: cxErr } = await svc.from("reservations").update({ status: "cancelled" }).eq("id", memberIds[i]);
      if (cxErr) throw new Error("Huỷ phòng thừa lỗi: " + cxErr.message);
    }
    ctx.membersByGroup.set(existingId, memberIds);
  } else {
    reservationId = newCode();
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i];
      const g = roomGuests(r);
      const { error: insErr } = await svc.from("reservations").insert({
        id: i === 0 ? reservationId : `${reservationId}-${i + 1}`,
        hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        group_id: rooms.length > 1 ? reservationId : null,
        source_id: pullSourceId, tax_snapshot: pullSnapshot,
        guest_name: guestName,
        guest_first_name: a.customer?.name ?? null,
        guest_last_name: a.customer?.surname ?? null,
        guest_phone: a.customer?.phone ?? null,
        guest_email: a.customer?.mail ?? null,
        guest_country: a.customer?.country ?? null,
        guest_address: cxAddress || null,
        channel_code: channelFromOta(sourceName),
        payment_collector: collector,
        room_type_id: roomTypeIds[i]!,
        rate_plan_id: r.rate_plan_id ? ctx.planByChannex.get(r.rate_plan_id) ?? null : null,
        check_in: a.arrival_date ?? r.checkin_date ?? checkIn,
        check_out: a.departure_date ?? r.checkout_date ?? checkOut,
        adults: g.adults, children: g.children,
        total_amount: memberTotals[i],
        paid_amount: 0,
        status: a.status === "cancelled" ? "cancelled" : "confirmed",
        note: i === 0 ? note : memberNote(i),
        booked_at: a.inserted_at ?? new Date().toISOString(),
        channex_booking_id: i === 0 ? a.booking_id : null,
      });
      if (insErr) throw new Error("Ghi đơn mới lỗi: " + insErr.message);
    }
    ctx.resByBooking.set(a.booking_id, reservationId);
    if (rooms.length > 1) ctx.membersByGroup.set(reservationId, rooms.map((_, i) => (i === 0 ? reservationId! : `${reservationId}-${i + 1}`)));
  }

  const revRow: Record<string, unknown> = {
    revision_id: rev.id, booking_id: a.booking_id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
    rev_status: a.status, reservation_id: reservationId,
    ...(pendingPayload ? { payload: pendingPayload, review_status: "pending" } : {}),
  };
  const { error: revErr } = await svc.from("channex_revisions").insert(revRow);
  if (revErr) {
    if (pendingPayload) throw new Error("Chưa chạy SQL EARLYOUT2 nên chưa lưu được sửa đổi kênh chờ duyệt: " + revErr.message);
    throw new Error("Ghi nhật ký revision lỗi: " + revErr.message);
  }
  ctx.processed.add(rev.id);

  const old = ctx.oldByBooking.get(a.booking_id);
  let pullSummary: string;
  if (pendingPayload) pullSummary = String(pendingPayload.summary);
  else if (a.status === "cancelled") pullSummary = `Kênh huỷ đơn ${guestName} · ${dShort(checkIn)} → ${dShort(checkOut)} (${sourceName ?? "OTA"})`;
  else if (existingId && old && (old.checkIn !== checkIn || old.checkOut !== checkOut))
    pullSummary = `Kéo đơn từ ${sourceName ?? "OTA"} về, đè ngày cũ ${dShort(old.checkIn)} → ${dShort(old.checkOut)} thành ${dShort(checkIn)} → ${dShort(checkOut)}: ${guestName}`;
  else if (existingId) pullSummary = `Kéo đơn từ ${sourceName ?? "OTA"} về, cập nhật đơn ${reservationId}: ${guestName} · ${dShort(checkIn)} → ${dShort(checkOut)}`;
  else pullSummary = `Kéo đơn mới từ ${sourceName ?? "OTA"} về: ${guestName} · ${dShort(checkIn)} → ${dShort(checkOut)} · ${formatMoneyExact(total, ctx.currency)}`;
  await svc.from("audit_logs").insert({
    hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, user_id: null,
    actor_name: "Hệ thống (Channex)", action: "booking_pulled",
    entity_type: "reservation", entity_id: reservationId, summary: pullSummary,
    details: {
      reservationId, channexBookingId: a.booking_id, source: sourceName ?? null,
      checkIn, checkOut, total, oldCheckIn: old?.checkIn ?? null,
      oldCheckOut: old?.checkOut ?? null, status: a.status, via: MVP1A_SENTINEL,
    },
  }).then(() => undefined, () => undefined);

  const outcome = pendingPayload ? "pending" : a.status === "cancelled" ? "cancelled" : existingId ? "modified" : "new";
  return {
    outcome,
    reservationId,
    touchedDates: pendingPayload ? [] : [...new Set([...stayDatesOf(checkIn, checkOut), ...(old ? stayDatesOf(old.checkIn, old.checkOut) : [])])],
    line: pendingPayload
      ? `⚠️ Chờ duyệt: ${String(pendingPayload.summary)} Mở chi tiết đơn ${reservationId} để Áp dụng/Giữ nguyên.`
      : `${a.status === "cancelled" ? "🚫 Huỷ" : existingId ? "✏️ Sửa" : "🆕 Mới"}: ${guestName} — ${checkIn} → ${checkOut} — ${formatMoneyExact(total, ctx.currency)} (đơn PMS ${reservationId})`,
  };
}

// Tinh lai ton/gia cac ngay bi anh huong roi xep hang doi gui (phia may chu).
export async function enqueueAriDates(
  svc: SupabaseClient,
  conn: HotelConn,
  dates: string[]
): Promise<number> {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
  const due = [...new Set(dates)].filter((d) => d >= today);
  if (due.length === 0) return 0;
  const { availability, restrictions } = await computeChannexValues(due, conn.hotelId, svc);
  const rows = [
    ...availability.map((v) => ({
      hotel_id: conn.hotelId, account_id: conn.accountId, kind: "availability",
      dedupe_key: `availability|${v.room_type_id}|${v.date}`,
      payload: v as unknown as Record<string, unknown>,
    })),
    ...restrictions.map((v) => ({
      hotel_id: conn.hotelId, account_id: conn.accountId, kind: "restrictions",
      dedupe_key: `restrictions|${v.rate_plan_id}|${v.date}`,
      payload: v as unknown as Record<string, unknown>,
    })),
  ];
  if (rows.length === 0) return 0;
  // CHANCERT4: gop tung truong voi ban choi cu, dedupe tung truong voi
  // lan da gui, chi xoa dung ID da doc — khong xoa theo khoa (mat luu
  // truoc khi nhieu dot sat nhau), khong gui lai truong y het.
  const byKey = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const prev = byKey.get(r.dedupe_key);
    byKey.set(r.dedupe_key, prev ? { ...r, payload: mergeChannexPayloads(prev.payload, r.payload) } : r);
  }
  const fetchByKeys = async (status: string) => {
    const out: any[] = []; const keys = [...byKey.keys()];
    for (let i = 0; i < keys.length; i += 200)
      for (let from = 0; ; from += 1000) {
        const { data, error } = await svc.from("channex_outbox")
          .select("id, dedupe_key, payload, created_at, sent_at")
          .eq("hotel_id", conn.hotelId).eq("status", status)
          .in("dedupe_key", keys.slice(i, i + 200))
          .order("created_at", { ascending: true }).order("id", { ascending: true })
          .range(from, from + 999);
        if (error) throw new Error(error.message);
        if (!data?.length) break;
        out.push(...data);
        if (data.length < 1000) break;
      }
    return out;
  };
  const pendingOld = await fetchByKeys("pending");
  for (const old of pendingOld) {
    const cur = byKey.get(old.dedupe_key);
    if (cur) cur.payload = mergeChannexPayloads(old.payload, cur.payload);
  }
  const lastSent = cumulativeSentPayloads(await fetchByKeys("sent")); // CHANCERT5
  const changed = [...byKey.values()].flatMap((r) => {
    const delta = channexDeltaPayload(r.payload, lastSent.get(r.dedupe_key));
    return delta ? [{ ...r, payload: delta }] : [];
  });
  for (let i = 0; i < pendingOld.length; i += 300) {
    const { error } = await svc.from("channex_outbox").delete()
      .in("id", pendingOld.slice(i, i + 300).map((r: any) => r.id));
    if (error) throw new Error("Ghi hàng đợi Channex lỗi: " + error.message);
  }
  for (let i = 0; i < changed.length; i += 500) {
    const { error } = await svc.from("channex_outbox").insert(changed.slice(i, i + 500));
    if (error) throw new Error("Ghi hàng đợi Channex lỗi: " + error.message);
  }
  return changed.length;
}

// ---------- Hop thu ben + ack ----------
export type InboxRow = {
  id: string;
  revision_id: string | null;
  booking_id: string | null;
  property_id: string | null;
  hotel_id: string | null;
  account_id: string | null;
  event: string;
  payload: any;
  status: string;
  attempts: number;
  acked_at: string | null;
};

export async function upsertInbox(
  svc: SupabaseClient,
  input: {
    revisionId?: string | null;
    bookingId?: string | null;
    propertyId?: string | null;
    hotelId?: string | null;
    accountId?: string | null;
    event: string;
    payload: unknown;
    status?: string;
  }
): Promise<void> {
  const row: Record<string, unknown> = {
    revision_id: input.revisionId ?? null,
    booking_id: input.bookingId ?? null,
    property_id: input.propertyId ?? null,
    hotel_id: input.hotelId ?? null,
    account_id: input.accountId ?? null,
    event: input.event,
    payload: input.payload ?? null,
    status: input.status ?? "pending",
  };
  if (input.revisionId) {
    // Trung revision (webhook gui lai / keo bu gap lai): giu dong cu,
    // chi bo sung toa/tai khoan neu dong cu chua co.
    const { error } = await svc.from("channex_inbox")
      .upsert(row, { onConflict: "revision_id", ignoreDuplicates: true });
    if (error) throw new Error("Ghi hộp thư Channex lỗi: " + error.message);
    if (input.hotelId) {
      await svc.from("channex_inbox")
        .update({ hotel_id: input.hotelId, account_id: input.accountId ?? null })
        .eq("revision_id", input.revisionId).is("hotel_id", null);
    }
  } else {
    const { error } = await svc.from("channex_inbox").insert(row);
    if (error) throw new Error("Ghi hộp thư Channex lỗi: " + error.message);
  }
}

async function ackRevision(revisionId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await channexFetch(`/api/v1/booking_revisions/${encodeURIComponent(revisionId)}/ack`, { method: "POST" });
    if (r.status >= 200 && r.status < 300) return { ok: true };
    return { ok: false, error: `ack HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "ack network error" };
  }
}

const backoffMin = (attempts: number) => Math.min(60, 2 ** Math.max(0, attempts - 1));

// Xu ly 1 dong hop thu: nhan viec (claim) -> keo revision day du neu chua
// co -> ghi don -> xep hang doi ton -> ack. Loi thi giu dong, hen thu lai.
export async function processInboxRow(
  svc: SupabaseClient,
  rowId: string,
  hotels?: HotelConn[]
): Promise<{ status: string; line?: string; outcome?: string }> {
  const nowIso = new Date().toISOString();
  const { data: claimed, error: claimErr } = await svc.from("channex_inbox")
    .update({ status: "processing", locked_at: nowIso })
    .eq("id", rowId)
    .in("status", ["pending", "failed", "alert"])
    .select("*");
  if (claimErr) throw new Error(claimErr.message);
  if (!claimed || claimed.length === 0) return { status: "skipped" };
  const row = claimed[0] as InboxRow;
  try {
    const conns = hotels ?? (await loadConnectedHotels(svc));
    const conn = conns.find((c) => c.hotelId === row.hotel_id)
      ?? conns.find((c) => c.propertyId === row.property_id);
    if (!conn) {
      await svc.from("channex_inbox").update({
        status: "alert",
        last_error: `Property Channex ${row.property_id ?? "?"} chưa nối với khách sạn nào trong PMS — chưa ack để không mất đơn.`,
        next_attempt_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        locked_at: null,
      }).eq("id", row.id);
      return { status: "alert", line: "⚠️ Đơn kênh thuộc property chưa nối khách sạn — xem trang Kênh bán." };
    }
    let rev: CxRevision | null = (row.payload?.revision as CxRevision | undefined) ?? null;
    if (!rev) {
      if (!row.revision_id) throw new Error("Hộp thư thiếu revision_id.");
      const r = await channexFetch(`/api/v1/booking_revisions/${encodeURIComponent(row.revision_id)}`);
      if (r.status === 429) throw Object.assign(new Error("Channex 429 khi kéo revision"), { retryAfterSec: r.retryAfterSec });
      if (r.status < 200 || r.status >= 300 || !r.json?.data)
        throw new Error(`Kéo revision từ Channex lỗi HTTP ${r.status}`);
      rev = stripCardData(r.json.data as CxRevision);
      await svc.from("channex_inbox").update({
        payload: { ...(row.payload ?? {}), revision: rev },
        hotel_id: conn.hotelId, account_id: conn.accountId,
        booking_id: rev.attributes.booking_id ?? row.booking_id,
      }).eq("id", row.id);
    }
    const ctx = await loadHotelCtx(svc, conn);
    const result = await processRevisionWithCtx(svc, ctx, rev);
    if (result.outcome === "unmapped" || result.outcome === "split" || result.outcome === "currency_mismatch") {
      await svc.from("channex_inbox").update({
        status: "alert", hotel_id: conn.hotelId, account_id: conn.accountId,
        last_error: result.line,
        next_attempt_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        locked_at: null,
      }).eq("id", row.id);
      return { status: "alert", line: result.line, outcome: result.outcome };
    }
    // Don da luu: xep ton lai TRUOC khi ack; loi o day thi chua ack,
    // lan thu lai se vao nhanh "already" va xep ton tiep.
    if (result.touchedDates.length > 0) await enqueueAriDates(svc, conn, result.touchedDates);
    const ack = row.revision_id ? await ackRevision(row.revision_id) : { ok: true };
    await svc.from("channex_inbox").update({
      status: "done", hotel_id: conn.hotelId, account_id: conn.accountId,
      processed_at: new Date().toISOString(), locked_at: null,
      acked_at: ack.ok ? new Date().toISOString() : null,
      last_error: ack.ok ? null : `Đơn đã lưu, ack chưa xong (${ack.error}) — hệ thống tự ack lại.`,
      next_attempt_at: ack.ok ? null : new Date(Date.now() + 5 * 60_000).toISOString(),
    }).eq("id", row.id);
    return { status: "done", line: result.line, outcome: result.outcome };
  } catch (e) {
    const attempts = (row.attempts ?? 0) + 1;
    const retryAfterSec = (e as { retryAfterSec?: number | null })?.retryAfterSec ?? null;
    const waitMs = retryAfterSec ? Math.min(retryAfterSec, 900) * 1000 : backoffMin(attempts) * 60_000;
    await svc.from("channex_inbox").update({
      status: attempts >= 20 ? "alert" : "failed",
      attempts,
      last_error: e instanceof Error ? e.message : String(e),
      next_attempt_at: new Date(Date.now() + (attempts >= 20 ? 6 * 3600_000 : waitMs)).toISOString(),
      locked_at: null,
    }).eq("id", row.id);
    return { status: attempts >= 20 ? "alert" : "failed", line: e instanceof Error ? e.message : String(e) };
  }
}

// Quet hop thu den han + ack lai cac dong da xong ma chua ack.
export async function drainInbox(svc: SupabaseClient, limit = 50) {
  const nowIso = new Date().toISOString();
  // Dong "processing" qua 10 phut = tien trinh chet giua chung: tra ve pending.
  await svc.from("channex_inbox")
    .update({ status: "pending", locked_at: null })
    .eq("status", "processing")
    .lt("locked_at", new Date(Date.now() - 10 * 60_000).toISOString());
  const { data: due } = await svc.from("channex_inbox")
    .select("id")
    .in("status", ["pending", "failed", "alert"])
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`)
    .order("received_at", { ascending: true })
    .limit(limit);
  const hotels = await loadConnectedHotels(svc);
  const results: { status: string; line?: string; outcome?: string }[] = [];
  for (const r of due ?? []) results.push(await processInboxRow(svc, r.id as string, hotels));
  // Ack lai dong done chua ack den han.
  const { data: unacked } = await svc.from("channex_inbox")
    .select("id, revision_id")
    .eq("status", "done").is("acked_at", null).not("revision_id", "is", null)
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`)
    .limit(50);
  let acked = 0;
  for (const r of unacked ?? []) {
    const ack = await ackRevision(r.revision_id as string);
    if (ack.ok) {
      acked += 1;
      await svc.from("channex_inbox").update({ acked_at: new Date().toISOString(), last_error: null, next_attempt_at: null }).eq("id", r.id);
    } else {
      await svc.from("channex_inbox").update({
        last_error: `Ack lại chưa xong (${ack.error})`,
        next_attempt_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      }).eq("id", r.id);
    }
  }
  return { processed: results.length, results, ackRetried: (unacked ?? []).length, acked };
}

// Keo bu feed: 1 lan goi cho moi property (theo tai lieu Channex), ghi
// hop thu roi xu ly chung bo xu ly voi webhook. force = nut bam tay.
export async function pollFeed(
  svc: SupabaseClient,
  opts: { force?: boolean; hotelId?: string } = {}
) {
  const owner = await claimLease(svc, "channex-poll", 180);
  if (!owner) return { skipped: "poll đang chạy ở tiến trình khác", lines: [] as string[], counts: null };
  try {
    if (!opts.force && !opts.hotelId) {
      const last = await getServerState(svc, "channex_last_poll");
      const lastAt = typeof last?.at === "string" ? new Date(last.at).getTime() : 0;
      if (Date.now() - lastAt < 14 * 60_000)
        return { skipped: "chưa tới lượt kéo bù (15 phút/lần)", lines: [] as string[], counts: null };
    }
    const hotels = await loadConnectedHotels(svc);
    const scoped = opts.hotelId ? hotels.filter((h) => h.hotelId === opts.hotelId) : hotels;
    if (scoped.length === 0)
      return { skipped: "chưa có khách sạn nào nối Channex", lines: [] as string[], counts: null };
    const filter = opts.hotelId
      ? `&filter%5Bproperty_id%5D=${encodeURIComponent(scoped[0].propertyId)}`
      : "";
    const r = await channexFetch(`/api/v1/booking_revisions/feed?order%5Binserted_at%5D=asc&limit=100${filter}`);
    if (r.status === 429) {
      await setServerState(svc, "channex_last_poll", { at: new Date().toISOString(), error: "429", retryAfterSec: r.retryAfterSec });
      return { skipped: `Channex giới hạn tốc độ (429), thử lại sau ${r.retryAfterSec ?? 60} giây`, lines: [] as string[], counts: null };
    }
    if (r.status < 200 || r.status >= 300)
      throw new Error(r.json?.errors?.title ?? `Channex trả lỗi HTTP ${r.status} khi kéo đơn`);
    const revisions = (r.json?.data ?? []) as CxRevision[];
    const byProperty = new Map(hotels.map((h) => [h.propertyId, h]));
    for (const rev of revisions) {
      const conn = byProperty.get(rev.attributes.property_id ?? "");
      await upsertInbox(svc, {
        revisionId: rev.id,
        bookingId: rev.attributes.booking_id,
        propertyId: rev.attributes.property_id ?? null,
        hotelId: conn?.hotelId ?? null,
        accountId: conn?.accountId ?? null,
        event: "booking",
        payload: { revision: stripCardData(rev), via: "feed" },
      });
    }
    await setServerState(svc, "channex_last_poll", { at: new Date().toISOString(), feedCount: revisions.length });
    const drained = await drainInbox(svc, 100);
    const counts = { new: 0, modified: 0, cancelled: 0, pending: 0, alert: 0, failed: 0 };
    const lines: string[] = [];
    for (const res of drained.results) {
      if (res.line) lines.push(res.line);
      if (res.outcome === "new") counts.new += 1;
      else if (res.outcome === "modified") counts.modified += 1;
      else if (res.outcome === "cancelled") counts.cancelled += 1;
      else if (res.outcome === "pending") counts.pending += 1;
      else if (res.status === "alert") counts.alert += 1;
      else if (res.status === "failed") counts.failed += 1;
    }
    return { skipped: null, feedCount: revisions.length, lines, counts };
  } finally {
    await releaseLease(svc, "channex-poll", owner);
  }
}

// ---------- Gui hang doi ARI phia may chu ----------
// Gioi han Channex: 10 lan/phut/property cho tung loai (ton rieng, gia+
// han che rieng). May chu gui toi da 1 lan moi loai/toa/luot cron 1 phut
// nen luon duoi gioi han; gap 429 thi hen dung Retry-After, khong dot
// so lan thu. Loi 4xx (du lieu/mapping) dung ngay + bao; loi tam thoi
// (5xx/mang) thu lai gian cach tang dan toi da 20 lan.
const OUTBOX_MAX_ATTEMPTS = 20;
const OUTBOX_BATCH = 2000; // CHANCERT3-20261221: kich thuoc trang, khong phai tran luot gui

async function stampSyncTimesServer(svc: SupabaseClient, conn: HotelConn, channels: string[]) {
  if (channels.length === 0) return;
  try {
    const { data } = await svc.from("channel_connections").select("settings")
      .eq("hotel_id", conn.hotelId).eq("provider", "channex").maybeSingle();
    const settings = (data?.settings ?? {}) as Record<string, unknown>;
    const prev = (settings.last_sync_by_channel ?? {}) as Record<string, string>;
    const now = new Date().toISOString();
    const next = { ...prev };
    for (const code of channels) next[code] = now;
    await svc.from("channel_connections")
      .update({ settings: { ...settings, last_sync_at: now, last_sync_by_channel: next } })
      .eq("hotel_id", conn.hotelId).eq("provider", "channex");
  } catch {
    // thong tin phu — loi thi bo qua
  }
}

export async function drainOutboxServer(svc: SupabaseClient) {
  const owner = await claimLease(svc, "channex-outbox-drain", 300);
  if (!owner) return { skipped: "gửi hàng đợi đang chạy ở tiến trình khác", hotels: [] as unknown[] };
  try {
    // CHANCERT5: sending qua 5 phut hoac khong co locked_at = tien trinh
    // chet: tra ve pending (null truoc day khong bao gio duoc hoi phuc).
    await svc.from("channex_outbox")
      .update({ status: "pending", locked_at: null, last_error: "Lượt gửi trước bị gián đoạn — đã xếp lại." })
      .eq("status", "sending")
      .or(`locked_at.is.null,locked_at.lt.${new Date(Date.now() - 5 * 60_000).toISOString()}`);
    const hotels = await loadConnectedHotels(svc);
    const summary: Record<string, unknown>[] = [];
    for (const conn of hotels) {
      // Trinh duyet dang gui do (sending tuoi < 2 phut): cho luot sau de
      // gia cu khong de len gia moi.
      const { count: freshSending } = await svc.from("channex_outbox")
        .select("id", { count: "exact", head: true })
        .eq("hotel_id", conn.hotelId).eq("status", "sending")
        .gte("locked_at", new Date(Date.now() - 2 * 60_000).toISOString());
      if ((freshSending ?? 0) > 0) {
        summary.push({ hotelId: conn.hotelId, skipped: "đang có lượt gửi khác" });
        continue;
      }
      const nowIso = new Date().toISOString();
      // CHANCERT4: nhan viec theo vong (lay trang dau -> doi sending
      // ngay -> lay tiep), khong lay trang offset tren danh sach dang
      // thay doi keo nhay qua dong. Chi gui/danh dau dung ID da nhan.
      const rows: any[] = [];
      for (;;) {
        const { data: page, error: dueErr } = await svc.from("channex_outbox")
          .select("id, kind, payload, attempts, created_at")
          .eq("hotel_id", conn.hotelId).eq("status", "pending")
          .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`)
          .order("created_at", { ascending: true }).order("id", { ascending: true })
          .limit(1000);
        if (dueErr) throw new Error(dueErr.message);
        if (!page?.length) break;
        let claimedAny = false;
        for (let i = 0; i < page.length; i += 300) {
          const { data: claimed } = await svc.from("channex_outbox")
            .update({ status: "sending", locked_at: nowIso })
            .in("id", page.slice(i, i + 300).map((r: any) => r.id))
            .eq("status", "pending").select("id");
          const ids = new Set((claimed ?? []).map((c: any) => c.id as string));
          if (ids.size) claimedAny = true;
          rows.push(...page.slice(i, i + 300).filter((r: any) => ids.has(r.id)));
        }
        if (!claimedAny) break;
      }
      if (rows.length === 0) {
        summary.push({ hotelId: conn.hotelId, sent: 0, pending: 0 });
        continue;
      }
      let sent = 0, failed = 0, retry = 0, warnings = 0;
      const touchedChannels = new Set<string>();
      for (const kind of ["availability", "restrictions"] as const) {
        const kindRows = rows.filter((r: any) => r.kind === kind);
        if (kindRows.length === 0) continue;
        const mergedKind = new Map<string, Record<string, unknown>>();
        for (const r of kindRows) {
          const pl = r.payload as Record<string, unknown>;
          const key = `${kind}|${pl.room_type_id ?? pl.rate_plan_id ?? ""}|${pl.date ?? ""}`;
          const prev = mergedKind.get(key);
          mergedKind.set(key, prev ? mergeChannexPayloads(prev, pl) : { ...pl });
        }
        const values = compressChannexValues([...mergedKind.values()].map((pl) => ({ ...pl, property_id: conn.propertyId }))); // AUDIT1222
        let reply: ChannexReply | null = null;
        let networkError: string | null = null;
        try {
          reply = await channexFetch(kind === "availability" ? "/api/v1/availability" : "/api/v1/restrictions", {
            method: "POST",
            body: JSON.stringify({ values }),
          });
        } catch (e) {
          networkError = e instanceof Error ? e.message : String(e);
        }
        const ids = kindRows.map((r: any) => r.id as string);
        const updateByIds = async (patch: Record<string, unknown>) => {
          for (let i = 0; i < ids.length; i += 300)
            await svc.from("channex_outbox").update(patch).in("id", ids.slice(i, i + 300));
        };
        // CHANCERT1: ghi ma task/bang chung 429 tung luot (loi thi bo qua).
        try {
          await svc.from("channex_sync_runs").insert({
            hotel_id: conn.hotelId, account_id: conn.accountId, kind,
            task_ids: (reply?.json?.data ?? []).map((t: any) => String(t?.id ?? "")).filter(Boolean),
            values_count: kindRows.length, api_calls: 1,
            status: reply && reply.status >= 200 && reply.status < 300 ? "sent" : reply?.status === 429 ? "rate_limited" : "failed",
            error: reply && reply.status >= 200 && reply.status < 300 ? null : networkError ?? `HTTP ${reply?.status ?? 0}`,
            retry_after_sec: reply?.retryAfterSec ?? null,
          });
        } catch { /* chua chay SQL 63 */ }
        if (reply && reply.status >= 200 && reply.status < 300) {
          warnings += (reply.json?.meta?.warnings ?? []).length;
          await updateByIds({ status: "sent", sent_at: new Date().toISOString(), last_error: null, locked_at: null, next_attempt_at: null });
          sent += kindRows.length;
          if (kind === "restrictions") {
            const { data: planRows } = await svc.from("rate_plans")
              .select("channex_id, channel_code").eq("hotel_id", conn.hotelId).not("channex_id", "is", null);
            const toChannel = new Map((planRows ?? []).map((p: any) => [p.channex_id as string, p.channel_code as string]));
            for (const r of kindRows) {
              const code = toChannel.get((r.payload as { rate_plan_id?: string }).rate_plan_id ?? "");
              if (code) touchedChannels.add(code);
            }
          } else {
            const { data: planRows } = await svc.from("rate_plans")
              .select("channel_code").eq("hotel_id", conn.hotelId).not("channex_id", "is", null);
            for (const p of planRows ?? []) if (p.channel_code) touchedChannels.add(p.channel_code as string);
          }
        } else if (reply && reply.status === 429) {
          const waitSec = Math.min(reply.retryAfterSec ?? 60, 900);
          await updateByIds({
            status: "pending", locked_at: null,
            last_error: `Channex giới hạn tốc độ (429) — chờ ${waitSec} giây.`,
            next_attempt_at: new Date(Date.now() + waitSec * 1000).toISOString(),
          });
          retry += kindRows.length;
        } else {
          const status = reply?.status ?? 0;
          const detail = networkError
            ?? reply?.json?.errors?.details
            ?? reply?.json?.errors?.title
            ?? `HTTP ${status}`;
          const msg = typeof detail === "string" ? detail : JSON.stringify(detail);
          const transient = !reply || status >= 500;
          // Gom theo so lan da thu de cap nhat theo lo.
          const groups = new Map<number, string[]>();
          for (const r of kindRows) {
            const att = (r.attempts ?? 0) as number;
            if (!groups.has(att)) groups.set(att, []);
            groups.get(att)!.push(r.id as string);
          }
          for (const [att, gids] of groups) {
            const attempts = att + 1;
            const giveUp = !transient || attempts >= OUTBOX_MAX_ATTEMPTS;
            if (giveUp) failed += gids.length; else retry += gids.length;
            for (let i = 0; i < gids.length; i += 300) {
              await svc.from("channex_outbox").update({
                status: giveUp ? "failed" : "pending",
                attempts, locked_at: null, last_error: msg,
                next_attempt_at: giveUp ? null : new Date(Date.now() + backoffMin(attempts) * 60_000).toISOString(),
              }).in("id", gids.slice(i, i + 300));
            }
          }
        }
      }
      if (sent > 0) await stampSyncTimesServer(svc, conn, [...touchedChannels]);
      summary.push({ hotelId: conn.hotelId, sent, failed, retry, warnings });
    }
    await setServerState(svc, "channex_last_outbox_drain", { at: new Date().toISOString(), hotels: summary });
    return { skipped: null, hotels: summary };
  } finally {
    await releaseLease(svc, "channex-outbox-drain", owner);
  }
}

// ---------- Suc khoe he thong ----------
export async function healthReport(svc: SupabaseClient) {
  const hotels = await loadConnectedHotels(svc);
  const hotelRows: Record<string, unknown>[] = [];
  for (const conn of hotels) {
    const countOf = async (table: string, build: (q: any) => any) => {
      const { count } = await build(svc.from(table).select("id", { count: "exact", head: true }));
      return count ?? 0;
    };
    const [outPending, outSending, outFailed, inboxPending, inboxAlert, inboxFailed] = await Promise.all([
      countOf("channex_outbox", (q) => q.eq("hotel_id", conn.hotelId).eq("status", "pending")),
      countOf("channex_outbox", (q) => q.eq("hotel_id", conn.hotelId).eq("status", "sending")),
      countOf("channex_outbox", (q) => q.eq("hotel_id", conn.hotelId).eq("status", "failed")),
      countOf("channex_inbox", (q) => q.eq("hotel_id", conn.hotelId).in("status", ["pending", "processing"])),
      countOf("channex_inbox", (q) => q.eq("hotel_id", conn.hotelId).eq("status", "alert")),
      countOf("channex_inbox", (q) => q.eq("hotel_id", conn.hotelId).eq("status", "failed")),
    ]);
    const { data: oldest } = await svc.from("channex_outbox")
      .select("created_at, last_error").eq("hotel_id", conn.hotelId).eq("status", "pending")
      .order("created_at", { ascending: true }).limit(1).maybeSingle();
    const { data: lastInbox } = await svc.from("channex_inbox")
      .select("received_at, processed_at, event, status").eq("hotel_id", conn.hotelId)
      .order("received_at", { ascending: false }).limit(1).maybeSingle();
    const { data: hotel } = await svc.from("hotels")
      .select("business_date, timezone").eq("id", conn.hotelId).maybeSingle();
    const tz = (hotel?.timezone as string | null) ?? "Asia/Ho_Chi_Minh";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    hotelRows.push({
      hotelId: conn.hotelId,
      propertyId: conn.propertyId,
      outbox: { pending: outPending, sending: outSending, failed: outFailed, oldestPendingAt: oldest?.created_at ?? null, oldestError: oldest?.last_error ?? null },
      inbox: { pending: inboxPending, alert: inboxAlert, failed: inboxFailed, lastReceivedAt: lastInbox?.received_at ?? null, lastStatus: lastInbox?.status ?? null },
      lastSyncAt: (conn.settings.last_sync_at as string | undefined) ?? null,
      businessDate: (hotel?.business_date as string | null) ?? null,
      todayInHotelTz: today,
      nightAuditOverdue: !!hotel?.business_date && (hotel.business_date as string) < today,
    });
  }
  const [lastPoll, lastDrain, lastNightAudit] = await Promise.all([
    getServerState(svc, "channex_last_poll"),
    getServerState(svc, "channex_last_outbox_drain"),
    getServerState(svc, "night_audit_last_cron"),
  ]);
  const problems: string[] = [];
  for (const h of hotelRows) {
    const o = h.outbox as any, i = h.inbox as any;
    if (o.failed > 0) problems.push(`${h.hotelId}: ${o.failed} mục gửi Channex thất bại hẳn`);
    if (i.alert > 0) problems.push(`${h.hotelId}: ${i.alert} đơn kênh cần xử lý tay`);
    if (h.nightAuditOverdue) problems.push(`${h.hotelId}: kiểm đêm chưa chốt ngày ${h.businessDate}`);
  }
  return {
    ok: problems.length === 0,
    sentinel: MVP1A_SENTINEL,
    time: new Date().toISOString(),
    config: configStatus(),
    problems,
    hotels: hotelRows,
    lastPoll, lastOutboxDrain: lastDrain, lastNightAuditCron: lastNightAudit,
  };
}
