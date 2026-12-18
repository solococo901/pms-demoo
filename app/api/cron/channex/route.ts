// MVP1A-20261218 — app/api/cron/channex/route.ts
// Cron may chu goi moi 1 phut (header x-cron-secret): xu ly hop thu den
// han, gui hang doi ARI, va keo bu feed (tu gioi han 15 phut/lan ben
// trong). Dong trinh duyet van don/tien van chay.

import { NextResponse } from "next/server";
import {
  drainInbox,
  drainOutboxServer,
  getServiceClient,
  pollFeed,
  verifyCronSecret,
} from "@/lib/channex-server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!verifyCronSecret(req))
    return NextResponse.json({ ok: false, error: "cron secret không đúng hoặc chưa cấu hình CRON_SECRET" }, { status: 401 });
  const { svc, missing } = getServiceClient();
  if (!svc)
    return NextResponse.json({ ok: false, error: `Máy chủ thiếu biến môi trường: ${missing.join(", ")}` }, { status: 503 });
  try {
    const inbox = await drainInbox(svc, 50);
    const outbox = await drainOutboxServer(svc);
    const poll = await pollFeed(svc);
    return NextResponse.json({
      ok: true,
      inbox: { processed: inbox.processed, ackRetried: inbox.ackRetried, acked: inbox.acked },
      outbox,
      poll: { skipped: poll.skipped, feedCount: "feedCount" in poll ? poll.feedCount : undefined, counts: poll.counts },
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
