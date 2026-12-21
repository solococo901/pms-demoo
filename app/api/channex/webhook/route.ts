// WEBHOOK1-20261221 — payload long nhau + thieu revision thi keo feed dung property.
// MVP1A-20261218 — app/api/channex/webhook/route.ts
// Channex bao co don moi/sua/huy: kiem tra chu ky/bi mat, ghi hop thu ben
// truoc, xu ly ngay neu duoc, tra 200 nhanh. Xu ly loi van tra 200 vi don
// da nam trong hop thu — cron tu thu lai, keo bu 15 phut la luoi du phong.
// Chi tra 5xx khi chua ghi duoc hop thu de Channex gui lai (toi da 11 lan).

import { NextResponse } from "next/server";
import {
  getServiceClient,
  loadConnectedHotels,
  pollFeed,
  processInboxRow,
  upsertInbox,
  verifyChannexWebhook,
} from "@/lib/channex-server";

export const dynamic = "force-dynamic";

const BOOKING_EVENTS = new Set(["booking", "booking_new", "booking_modification", "booking_cancellation"]);
const ALERT_EVENTS = new Set(["booking_unmapped_room", "booking_unmapped_rate", "non_acked_booking", "sync_error", "rate_error"]);

export async function POST(req: Request) {
  const rawBody = await req.text();
  const verify = verifyChannexWebhook(req, rawBody);
  if (!verify.ok) {
    const status = verify.reason === "webhook secret not configured" ? 503 : 401;
    return NextResponse.json({ ok: false, error: verify.reason }, { status });
  }
  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: false, error: "invalid json" }, { status: 400 });
  }
  const event = String(body?.event ?? "");
  const payload = body?.payload ?? body?.data ?? {};
  const attrs = payload?.attributes ?? {};
  const propertyId = (payload?.property_id ?? attrs?.property_id ?? body?.property_id ?? null) as string | null;
  const revisionId = (payload?.revision_id ?? payload?.booking_revision_id ?? payload?.revision?.id ?? (String(payload?.type ?? "").includes("revision") ? payload?.id : null) ?? null) as string | null;
  const bookingId = (payload?.booking_id ?? attrs?.booking_id ?? null) as string | null;

  const { svc, missing } = getServiceClient();
  if (!svc)
    return NextResponse.json(
      { ok: false, error: `Máy chủ thiếu biến môi trường: ${missing.join(", ")}` },
      { status: 503 }
    );

  try {
    const hotels = await loadConnectedHotels(svc);
    const conn = hotels.find((h) => h.propertyId === propertyId);
    if (BOOKING_EVENTS.has(event) && !revisionId) {
      await upsertInbox(svc, { bookingId, propertyId, hotelId: conn?.hotelId ?? null, accountId: conn?.accountId ?? null, event, payload: { webhook: body, via: "webhook-no-revision" }, status: "ignored" });
      const poll = conn ? await pollFeed(svc, { force: true, hotelId: conn.hotelId }) : null;
      return NextResponse.json({ ok: true, stored: true, outcome: poll ? "feed-polled" : "unknown-property" });
    }
    if (BOOKING_EVENTS.has(event) && revisionId) {
      await upsertInbox(svc, {
        revisionId, bookingId, propertyId,
        hotelId: conn?.hotelId ?? null, accountId: conn?.accountId ?? null,
        event, payload: { webhook: body, via: "webhook" },
      });
      // Xu ly ngay 1 revision; loi thi dong hop thu o lai cho cron.
      const { data: row } = await svc.from("channex_inbox")
        .select("id, status").eq("revision_id", revisionId).maybeSingle();
      let outcome: string | undefined;
      if (row && ["pending", "failed", "alert"].includes(row.status as string)) {
        const res = await processInboxRow(svc, row.id as string, hotels);
        outcome = res.outcome ?? res.status;
      }
      return NextResponse.json({ ok: true, stored: true, outcome: outcome ?? "already" });
    }
    // Su kien khac: ghi lai de xem o trang Kênh bán / health, khong xu ly don.
    await upsertInbox(svc, {
      revisionId: ALERT_EVENTS.has(event) ? revisionId : null,
      bookingId, propertyId,
      hotelId: conn?.hotelId ?? null, accountId: conn?.accountId ?? null,
      event: event || "unknown",
      payload: { webhook: body, via: "webhook" },
      status: ALERT_EVENTS.has(event) ? "alert" : "ignored",
    });
    return NextResponse.json({ ok: true, stored: true, outcome: ALERT_EVENTS.has(event) ? "alert" : "ignored" });
  } catch (e) {
    // Chua ghi duoc hop thu: tra 500 de Channex gui lai theo lich cua ho.
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}
