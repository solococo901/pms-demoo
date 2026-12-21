// CHANCERT3-20261221 — 1 lenh duy nhat moi loai bat ke so gia tri (da nen khoang ngay).
// CHANCERT1-20261221 — nen khoang ngay, tra ma task + so lenh goi tung loai.
// CHANPART1-20261219 — 429 tra retryAfterSec, loc ngay qua khu.
// ============================================================
// API ROUTE — app/api/channex/sync/route.ts
// Pushes ARI to Channex: Availability (per room type) goes
// to POST /api/v1/availability, Rates & Restrictions (per
// rate plan) to POST /api/v1/restrictions — two SEPARATE
// calls, as Channex requires. The browser computes the
// values from Supabase; this route adds the API key and
// the property id, chunks the values, and returns the
// counts plus any Channex warnings (Channex answers 200
// with per-value warnings instead of failing the batch).
// Availability va restrictions la 2 lan goi RIENG — loai nao
// loi thi chi loai do bao loi, loai kia van gui va duoc tra
// ve so luong da gui (CHANFIX26).
// Formats verified against docs.channex.io (ARI, 2026-10-22).
// Rates are decimal strings ("1000000.00"); dates in the
// past are rejected by Channex, so the client starts the
// window at the real today.
// ============================================================

import { NextResponse } from "next/server";
import { compressChannexValues } from "@/lib/channex-compute";

type SyncBody = {
  propertyId: string;
  availability: { room_type_id: string; date: string; availability: number }[];
  restrictions: {
    rate_plan_id: string;
    date: string;
    rate?: string;
    min_stay_arrival?: number;
    min_stay_through?: number;
    max_stay?: number;
    closed_to_arrival?: boolean;
    closed_to_departure?: boolean;
    stop_sell?: boolean;
  }[];
};


async function postValues(base: string, key: string, path: string, rawValues: Record<string, unknown>[]) {
  const values = compressChannexValues(rawValues);
  const warnings: unknown[] = [];
  const taskIds: string[] = [];
  let calls = 0;
  let sent = 0;
  if (values.length) {
    const slice = values;
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "user-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ values: slice }),
      cache: "no-store",
    });
    calls += 1;
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = body?.errors?.details ?? body?.errors?.title ?? `HTTP ${res.status}`;
      const err = new Error(typeof detail === "string" ? detail : JSON.stringify(detail)) as Error & { status?: number; retryAfterSec?: number };
      err.status = res.status;
      const ra = Number(body?.errors?.details?.retry_after ?? res.headers.get("retry-after") ?? "");
      if (Number.isFinite(ra) && ra > 0) err.retryAfterSec = ra;
      throw err;
    }
    sent += slice.length;
    for (const t of body?.data ?? []) if (t?.id) taskIds.push(String(t.id));
    for (const w of body?.meta?.warnings ?? []) warnings.push(w);
  }
  return { sent, warnings, taskIds, calls, compressed: values.length };
}

export async function POST(req: Request) {
  const key = process.env.CHANNEX_API_KEY;
  const env = process.env.CHANNEX_ENV ?? "staging";
  if (!key) {
    return NextResponse.json({ ok: false, error: "Chưa có CHANNEX_API_KEY trong .env.local." });
  }
  const base = env === "production" ? "https://app.channex.io" : "https://staging.channex.io";
  const input = (await req.json()) as SyncBody;
  try {
    // CHANPART1: khong gui ngay qua khu (Channex tu choi + canh bao) — hom nay theo gio VN.
    const todayVN = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    const avValues = input.availability.filter((v) => v.date >= todayVN).map((v) => ({ property_id: input.propertyId, ...v }));
    const reValues = input.restrictions.filter((v) => v.date >= todayVN).map((v) => ({ property_id: input.propertyId, ...v }));
    // 2 lan goi doc lap: 1 loai loi khong chan loai kia.
    let av = { sent: 0, warnings: [] as unknown[], taskIds: [] as string[], calls: 0, compressed: 0 };
    let avErr: string | null = null;
    let retryAfterSec: number | undefined;
    try {
      av = await postValues(base, key, "/api/v1/availability", avValues);
    } catch (e) {
      avErr = e instanceof Error ? e.message : String(e);
      retryAfterSec = (e as { retryAfterSec?: number })?.retryAfterSec;
    }
    let re = { sent: 0, warnings: [] as unknown[], taskIds: [] as string[], calls: 0, compressed: 0 };
    let reErr: string | null = null;
    try {
      re = await postValues(base, key, "/api/v1/restrictions", reValues);
    } catch (e) {
      reErr = e instanceof Error ? e.message : String(e);
      retryAfterSec = retryAfterSec ?? (e as { retryAfterSec?: number })?.retryAfterSec;
    }
    const ok = !avErr && !reErr;
    return NextResponse.json({
      ok,
      env,
      availabilitySent: av.sent,
      restrictionsSent: re.sent,
      availabilityTaskIds: av.taskIds,
      restrictionsTaskIds: re.taskIds,
      availabilityCalls: av.calls,
      restrictionsCalls: re.calls,
      availabilityValues: avValues.length,
      restrictionsValues: reValues.length,
      availabilityError: avErr,
      restrictionsError: reErr,
      warnings: [...av.warnings, ...re.warnings].slice(0, 10),
      warningCount: av.warnings.length + re.warnings.length,
      retryAfterSec,
      error: ok ? undefined : `Đồng bộ thất bại: ${[avErr, reErr].filter(Boolean).join(" / ")}`,
    });
  } catch (e) {
    return NextResponse.json({
      ok: false,
      error: `Đồng bộ thất bại: ${e instanceof Error ? e.message : String(e)}`,
    });
  }
}
