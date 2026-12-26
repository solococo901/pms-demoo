// AUDIT1281-20261226 — kiem tra/bat webhook nhan don theo dung property.
// GET chi doc trang thai bao phu; POST tao/sua webhook rieng khi thieu.
// Ca hai deu khoa theo toa + quyen, khong tra gia tri khoa bi mat.

import { NextResponse } from "next/server";
import { requireChannexHotel } from "@/lib/channex-auth-server";
import {
  ensureChannexWebhookForProperty,
  getChannexWebhookCoverage,
} from "@/lib/channex-webhook-config";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireChannexHotel(req, new URL(req.url).searchParams.get("hotelId"), {
    permission: "channels.view",
    requireProperty: true,
  });
  if (!auth.ok) return auth.response;
  try {
    const webhook = await getChannexWebhookCoverage(auth.propertyId!, new URL(req.url).origin);
    return NextResponse.json({ ok: true, webhook });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "Không kiểm tra được webhook của tòa này." },
      { status: 502 }
    );
  }
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { hotelId?: string } | null;
  const auth = await requireChannexHotel(req, body?.hotelId, {
    permission: "channels.edit",
    requireProperty: true,
  });
  if (!auth.ok) return auth.response;
  try {
    const webhook = await ensureChannexWebhookForProperty(auth.propertyId!, new URL(req.url).origin);
    return NextResponse.json({ ok: webhook.configured, webhook }, { status: webhook.configured ? 200 : 502 });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "Không bật được webhook của tòa này." },
      { status: 502 }
    );
  }
}
