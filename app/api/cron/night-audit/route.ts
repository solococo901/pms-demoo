// WEBHOOK1-20261221 — Vercel Cron goi GET + Authorization Bearer CRON_SECRET.
// MVP1A-20261218 — app/api/cron/night-audit/route.ts
// Cron may chu goi moi 15 phut (header x-cron-secret): toa nao da qua
// 2 gio sang gio dia phuong va chua chot ngay thi chot, khong can ai mo
// app. Lo nhieu ngay thi chot don toi da 7 ngay/luot de bat kip.

import { NextResponse } from "next/server";
import {
  claimLease,
  getServiceClient,
  releaseLease,
  setServerState,
  verifyCronSecret,
} from "@/lib/channex-server";
import { runNightAudit } from "@/lib/night-audit-server";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  if (!verifyCronSecret(req))
    return NextResponse.json({ ok: false, error: "cron secret không đúng hoặc chưa cấu hình CRON_SECRET" }, { status: 401 });
  const { svc, missing } = getServiceClient();
  if (!svc)
    return NextResponse.json({ ok: false, error: `Máy chủ thiếu biến môi trường: ${missing.join(", ")}` }, { status: 503 });
  try {
    const { data: hotels, error } = await svc.from("hotels").select("id, business_date, timezone");
    if (error) throw new Error(error.message);
    const results: Record<string, unknown>[] = [];
    for (const hotel of hotels ?? []) {
      const hotelId = hotel.id as string;
      let owner: string | null = null;
      try {
        owner = await claimLease(svc, `night-audit:${hotelId}`, 600);
      } catch (e) {
        results.push({ hotelId, error: e instanceof Error ? e.message : String(e) });
        continue;
      }
      if (!owner) {
        results.push({ hotelId, skipped: "kiểm đêm đang chạy ở lượt khác" });
        continue;
      }
      try {
        let closed = 0;
        let last: Record<string, unknown> = {};
        for (let i = 0; i < 7; i++) {
          const { status, body } = await runNightAudit(svc, { hotelId, auto: true });
          last = { status, ...body };
          if (body.ok === true && body.ran === true) {
            closed += 1;
            continue;
          }
          break;
        }
        results.push({ hotelId, closedDays: closed, last });
      } finally {
        await releaseLease(svc, `night-audit:${hotelId}`, owner);
      }
    }
    await setServerState(svc, "night_audit_last_cron", { at: new Date().toISOString(), results });
    return NextResponse.json({ ok: true, results });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
