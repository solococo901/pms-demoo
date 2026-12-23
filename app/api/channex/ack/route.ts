// AUDIT1256-20261223 — quyen channels.sync theo vai o toa.
// AUDIT1222-20261221 — bat buoc dang nhap + quyen toa; chi ack revision
// da ghi nhan thuoc dung toa do (channex_inbox / channex_revisions),
// khong ack bua revision cua toa khac de lam mat don cua ho.
import { NextRequest, NextResponse } from "next/server";
import { requireChannexHotel } from "@/lib/channex-auth-server";

// Bao cho Channex biet PMS da nhan + luu xong tung revision (ack).
// Chi ack SAU KHI don da ghi thanh cong vao Supabase.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    hotelId?: string;
    propertyId?: string;
    revisionIds?: string[];
  };
  const auth = await requireChannexHotel(req, body.hotelId, { permission: "channels.sync",
    requireProperty: true,
    clientPropertyId: body.propertyId,
  });
  if (!auth.ok) return auth.response;

  const apiKey = process.env.CHANNEX_API_KEY;
  const env = process.env.CHANNEX_ENV === "production" ? "production" : "staging";
  if (!apiKey) {
    return NextResponse.json(
      { ok: false, error: "Chưa cấu hình CHANNEX_API_KEY trong .env.local" },
      { status: 500 }
    );
  }
  const revisionIds = [...new Set((body.revisionIds ?? []).filter((id) => typeof id === "string" && id))];
  if (revisionIds.length === 0) {
    return NextResponse.json({ ok: true, acked: 0, failed: [] });
  }
  if (revisionIds.length > 100) {
    return NextResponse.json(
      { ok: false, error: "Ack tối đa 100 revision mỗi lần." },
      { status: 400 }
    );
  }
  // Revision phai da duoc ghi nhan cho dung toa nay (hop thu ben hoac
  // nhat ky revision) thi moi ack — chua ghi nhan nghia la don chua luu
  // xong, ack luc nay se lam Channex khong gui lai nua.
  const [inboxRes, revRes] = await Promise.all([
    auth.client.from("channex_inbox").select("revision_id")
      .eq("hotel_id", auth.hotelId).in("revision_id", revisionIds),
    auth.client.from("channex_revisions").select("revision_id")
      .eq("hotel_id", auth.hotelId).in("revision_id", revisionIds),
  ]);
  if (inboxRes.error || revRes.error) {
    return NextResponse.json(
      { ok: false, error: "Không kiểm tra được revision của khách sạn này nên chưa ack." },
      { status: 500 }
    );
  }
  const owned = new Set<string>([
    ...(inboxRes.data ?? []).map((r) => String(r.revision_id)),
    ...(revRes.data ?? []).map((r) => String(r.revision_id)),
  ]);

  const base =
    env === "production" ? "https://app.channex.io" : "https://staging.channex.io";
  const failed: { id: string; error: string }[] = [];
  let acked = 0;
  for (const id of revisionIds) {
    if (!owned.has(id)) {
      failed.push({ id, error: "Revision không thuộc khách sạn này (hoặc chưa được lưu vào PMS)." });
      continue;
    }
    try {
      const res = await fetch(`${base}/api/v1/booking_revisions/${encodeURIComponent(id)}/ack`, {
        method: "POST",
        headers: { "user-api-key": apiKey, "Content-Type": "application/json" },
        cache: "no-store",
      });
      if (res.ok) acked += 1;
      else failed.push({ id, error: `HTTP ${res.status}` });
    } catch (e) {
      failed.push({ id, error: e instanceof Error ? e.message : "network error" });
    }
  }
  return NextResponse.json({ ok: failed.length === 0, acked, failed });
}
