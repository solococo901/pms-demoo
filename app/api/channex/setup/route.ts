// AUDIT1281-20261226 — thiet lap xong phai bat webhook don moi/sua/huy cho dung property.
// AUDIT1256-20261223 — quyen channels.edit theo vai o toa.
// AUDIT1222-20261221 — bat buoc dang nhap + quyen toa; loai phong/goi gia
// phai thuoc toa do; property da luu thi dung ma da luu (khong tao trung,
// khong gan property cua toa khac).
// ============================================================
// API ROUTE — app/api/channex/setup/route.ts
// SETUP2 (2026-11-11): nhan them roomTypeMap (ma Channex cua loai
// phong DA CO) de dot chay them kenh sau van tao duoc goi gia moi.
// Creates the STRUCTURE on Channex: Property -> Room Types ->
// (base) Rate Plans. The browser assembles the payload from
// Supabase (it owns the data + the user session) and posts it
// here; this route adds the secret API key and talks to
// Channex, then returns the created Channex ids so the
// browser can save the mapping back into Supabase.
// Payload formats verified against docs.channex.io
// (Create Property / Room Type / Rate Plan API, 2026-10-22).
// Derived rate plans are created in the NEXT step (C3b) —
// Channex supports rate derivation natively.
// ============================================================

import { NextResponse } from "next/server";
import { loadChannexMappingIds, requireChannexHotel } from "@/lib/channex-auth-server";
import { ensureChannexWebhookForProperty } from "@/lib/channex-webhook-config";

type SetupBody = {
  hotelId?: string;
  propertyId?: string | null;
  // SETUP2: ma Channex cua loai phong DA CO (trinh duyet gui kem).
  roomTypeMap?: Record<string, string>;
  property: {
    title: string;
    currency: string;
    email?: string;
    phone?: string;
    country?: string;
    city?: string;
    address?: string;
    timezone?: string;
    propertyType?: string;
    latitude?: string;
    longitude?: string;
  };
  roomTypes: {
    pmsId: string;
    title: string;
    countOfRooms: number;
    occAdults: number;
    occChildren: number;
    occInfants: number;
  }[];
  ratePlans: {
    pmsId: string;
    pmsRoomTypeId: string;
    title: string;
    mealType: string;
    occupancy: number;
    rate: string;
  }[];
};

function channexBase(env: string) {
  return env === "production" ? "https://app.channex.io" : "https://staging.channex.io";
}

async function channexPost(base: string, key: string, path: string, payload: unknown) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "user-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const detail =
      body?.errors?.details ??
      body?.errors?.title ??
      body?.errors ??
      `HTTP ${res.status}`;
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return body;
}

export async function POST(req: Request) {
  const input = (await req.json().catch(() => null)) as SetupBody | null;
  if (!input || !input.property || !Array.isArray(input.roomTypes) || !Array.isArray(input.ratePlans)) {
    return NextResponse.json({ ok: false, error: "Thiếu dữ liệu thiết lập Channex." }, { status: 400 });
  }
  const auth = await requireChannexHotel(req, input.hotelId, { permission: "channels.edit",
    clientPropertyId: input.propertyId,
  });
  if (!auth.ok) return auth.response;
  // Loai phong / goi gia gui len phai la cua dung toa nay.
  const mapping = await loadChannexMappingIds(auth.client, auth.hotelId);
  if (!mapping) {
    return NextResponse.json(
      { ok: false, error: "Không kiểm tra được loại phòng/gói giá của khách sạn này nên chưa thiết lập." },
      { status: 500 }
    );
  }
  const foreign =
    input.roomTypes.some((rt) => !mapping.roomTypePmsIds.has(rt.pmsId)) ||
    input.ratePlans.some(
      (rp) => !mapping.ratePlanPmsIds.has(rp.pmsId) || !mapping.roomTypePmsIds.has(rp.pmsRoomTypeId)
    ) ||
    Object.entries(input.roomTypeMap ?? {}).some(
      ([pmsId, channexId]) => !mapping.roomTypePmsIds.has(pmsId) || !mapping.roomTypeChannexIds.has(channexId)
    );
  if (foreign) {
    return NextResponse.json(
      { ok: false, error: "Loại phòng/gói giá gửi lên không thuộc khách sạn này." },
      { status: 403 }
    );
  }

  const key = process.env.CHANNEX_API_KEY;
  const env = process.env.CHANNEX_ENV ?? "staging";
  if (!key) {
    return NextResponse.json({ ok: false, error: "Chưa có CHANNEX_API_KEY trong .env.local." });
  }
  const base = channexBase(env);
  const errors: string[] = [];

  // ----- 1) Property (create only when not mapped yet) -----
  // AUDIT1222: ma da luu trong DB la chuan — trinh duyet gui thieu ma
  // cung khong tao property trung nua.
  let propertyId = auth.propertyId;
  if (!propertyId) {
    try {
      const created = await channexPost(base, key, "/api/v1/properties", {
        property: {
          title: input.property.title,
          currency: input.property.currency,
          email: input.property.email || undefined,
          phone: input.property.phone || undefined,
          country: input.property.country || undefined,
          city: input.property.city || undefined,
          address: input.property.address || undefined,
          timezone: input.property.timezone || undefined,
          property_type: input.property.propertyType || undefined,
          latitude: input.property.latitude || undefined,
          longitude: input.property.longitude || undefined,
        },
      });
      propertyId = created?.data?.id ?? null;
      if (!propertyId) errors.push("Property: Channex không trả về id.");
    } catch (e) {
      return NextResponse.json({
        ok: false,
        error: `Tạo Property thất bại: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }

  // ----- 2) Room types -----
  // SETUP2: gop san ma cua loai phong DA CO (tu roomTypeMap) vao
  // bang ma — neu khong, goi gia moi o buoc 3 se khong tim thay
  // loai phong cua no va bao loi.
  const roomTypeIds: Record<string, string> = { ...(input.roomTypeMap ?? {}) };
  for (const rt of input.roomTypes) {
    try {
      const created = await channexPost(base, key, "/api/v1/room_types", {
        room_type: {
          title: rt.title,
          count_of_rooms: rt.countOfRooms,
          occ_adults: rt.occAdults,
          occ_children: rt.occChildren,
          occ_infants: rt.occInfants,
          property_id: propertyId,
        },
      });
      const cid = created?.data?.id;
      if (cid) roomTypeIds[rt.pmsId] = cid;
      else errors.push(`Loại phòng ${rt.title}: không nhận được id.`);
    } catch (e) {
      errors.push(`Loại phòng ${rt.title}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ----- 3) Base rate plans (OTA channels only) -----
  const ratePlanIds: Record<string, string> = {};
  for (const rp of input.ratePlans) {
    const roomTypeId = roomTypeIds[rp.pmsRoomTypeId];
    if (!roomTypeId) {
      errors.push(`Gói giá ${rp.title}: loại phòng của nó chưa có mã Channex.`);
      continue;
    }
    try {
      const created = await channexPost(base, key, "/api/v1/rate_plans", {
        rate_plan: {
          title: rp.title,
          property_id: propertyId,
          room_type_id: roomTypeId,
          sell_mode: "per_room",
          meal_type: rp.mealType,
          options: [{ occupancy: rp.occupancy, is_primary: true, rate: rp.rate }],
        },
      });
      const cid = created?.data?.id;
      if (cid) ratePlanIds[rp.pmsId] = cid;
      else errors.push(`Gói giá ${rp.title}: không nhận được id.`);
    } catch (e) {
      errors.push(`Gói giá ${rp.title}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // AUDIT1281: property moi khong tu co webhook. Thieu buoc nay thi don
  // CRS/OTA chi nam tren Channex, PMS khong duoc goi nen khong tu ve.
  let webhook = null;
  if (propertyId) {
    try {
      webhook = await ensureChannexWebhookForProperty(propertyId, new URL(req.url).origin);
      if (!webhook.configured) {
        errors.push(`Nhận đơn tự động chưa bật cho tòa này: ${webhook.error ?? "webhook chưa đúng cấu hình."}`);
      }
    } catch (e) {
      errors.push(`Nhận đơn tự động chưa bật cho tòa này: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return NextResponse.json({ ok: true, env, propertyId, roomTypeIds, ratePlanIds, webhook, errors });
}
