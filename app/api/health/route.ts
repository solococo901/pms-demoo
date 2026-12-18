// HEALTHFIX2-20261218 — app/api/health/route.ts
// GET khong bi mat: chi bao app song + da cau hinh du chua (ten bien,
// khong gia tri). GET kem x-cron-secret: bao cao day du hang doi/hop
// thu/kiem dem tung toa de giam sat + canh bao.

import { NextResponse } from "next/server";
import {
  configStatus,
  getServiceClient,
  healthReport,
  MVP1A_SENTINEL,
  verifyCronSecret,
} from "@/lib/channex-server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const config = configStatus();
  if (!verifyCronSecret(req)) {
    const ready = config.channexApiKey && config.serviceRoleKey && config.cronSecret
      && (config.webhookSecret || config.webhookHmacSecret);
    return NextResponse.json({
      ok: true,
      ready,
      sentinel: MVP1A_SENTINEL,
      time: new Date().toISOString(),
      config,
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  }
  const { svc, missing } = getServiceClient();
  if (!svc)
    return NextResponse.json({ ok: false, error: `Máy chủ thiếu biến môi trường: ${missing.join(", ")}`, config }, { status: 503 });
  try {
    const report = await healthReport(svc);
    return NextResponse.json(report, { status: report.ok ? 200 : 503 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e), config }, { status: 500 });
  }
}
