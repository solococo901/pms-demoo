// AUDIT1256-20261223 — quyen channels.edit theo vai o toa.
// AUDIT1222-20261221 — bat buoc dang nhap + quyen toa; goi goc/loai phong
// phai thuoc toa do; property lay tu ket noi da luu.
// ============================================================
// API ROUTE — app/api/channex/setup-derived/route.ts
// Creates DERIVED rate plans on Channex. Channex has native
// rate derivation: a derived plan names a parent plan plus
// rules such as "decrease_by_percent 10" — its price then
// follows the parent automatically, exactly like the PMS's
// own ke-thua model (PRICE_FORMULAS). The browser sends the
// rule per plan; this route adds the API key and calls
// Channex. Format verified against docs.channex.io
// (Create Rate Plan API — DerivedOption, 2026-10-22).
// ============================================================

import { NextResponse } from "next/server";
import { loadChannexMappingIds, requireChannexHotel } from "@/lib/channex-auth-server";

type DerivedBody = {
  hotelId?: string;
  propertyId: string;
  plans: {
    pmsId: string;
    title: string;
    mealType: string;
    occupancy: number;
    roomTypeChannexId: string;
    parentChannexId: string;
    rule: [string, string]; // [operation, value] e.g. ["decrease_by_percent", "10"]
  }[];
};

export async function POST(req: Request) {
  const input = (await req.json().catch(() => null)) as DerivedBody | null;
  if (!input || !Array.isArray(input.plans)) {
    return NextResponse.json({ ok: false, error: "Thiếu dữ liệu gói giá suy ra." }, { status: 400 });
  }
  const auth = await requireChannexHotel(req, input.hotelId, { permission: "channels.edit",
    requireProperty: true,
    clientPropertyId: input.propertyId,
  });
  if (!auth.ok) return auth.response;
  const mapping = await loadChannexMappingIds(auth.client, auth.hotelId);
  if (!mapping) {
    return NextResponse.json(
      { ok: false, error: "Không kiểm tra được loại phòng/gói giá của khách sạn này nên chưa tạo gói suy ra." },
      { status: 500 }
    );
  }
  const foreign = input.plans.some(
    (p) =>
      !mapping.ratePlanPmsIds.has(p.pmsId) ||
      !mapping.roomTypeChannexIds.has(p.roomTypeChannexId) ||
      !mapping.ratePlanChannexIds.has(p.parentChannexId)
  );
  if (foreign) {
    return NextResponse.json(
      { ok: false, error: "Gói giá/loại phòng gửi lên không thuộc khách sạn này." },
      { status: 403 }
    );
  }

  const key = process.env.CHANNEX_API_KEY;
  const env = process.env.CHANNEX_ENV ?? "staging";
  if (!key) {
    return NextResponse.json({ ok: false, error: "Chưa có CHANNEX_API_KEY trong .env.local." });
  }
  const base = env === "production" ? "https://app.channex.io" : "https://staging.channex.io";
  const ratePlanIds: Record<string, string> = {};
  const errors: string[] = [];

  for (const p of input.plans) {
    try {
      const res = await fetch(`${base}/api/v1/rate_plans`, {
        method: "POST",
        headers: { "user-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          rate_plan: {
            title: p.title,
            property_id: auth.propertyId,
            room_type_id: p.roomTypeChannexId,
            parent_rate_plan_id: p.parentChannexId,
            rate_mode: "derived",
            sell_mode: "per_room",
            meal_type: p.mealType,
            options: [
              {
                occupancy: p.occupancy,
                is_primary: true,
                derived_option: { rate: [[p.rule[0], p.rule[1]]] },
              },
            ],
          },
        }),
        cache: "no-store",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const detail = body?.errors?.details ?? body?.errors?.title ?? body?.errors ?? `HTTP ${res.status}`;
        errors.push(`Gói ${p.title}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
        continue;
      }
      const cid = body?.data?.id;
      if (cid) ratePlanIds[p.pmsId] = cid;
      else errors.push(`Gói ${p.title}: không nhận được id.`);
    } catch (e) {
      errors.push(`Gói ${p.title}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return NextResponse.json({ ok: true, env, ratePlanIds, errors });
}
