// HEALTHPAGE1-20261221 — them trang thai cau hinh email + dia chi cong khai
// (chi co/khong co, khong gia tri) cho trang Suc khoe he thong.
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
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const config = {
    ...configStatus(),
    // Cung dieu kien voi smtpConfig() ben email-server: chi SMTP_PASS
    // khong co gia tri mac dinh, cac bien con lai co mac dinh.
    smtpConfigured: !!(process.env.SMTP_PASS ?? "").replace(/\s+/g, ""),
    publicAppUrl: appUrl.startsWith("https://") && !appUrl.includes("localhost"),
  };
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
