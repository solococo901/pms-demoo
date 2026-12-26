// AUDIT1281-20261226 — dam bao webhook don kenh cho tung property Channex.
// Tao property/loai phong/goi gia chua du: Channex chi goi PMS khi property
// duoc webhook rieng bao phu, hoac co webhook toan tai khoan dang bat.
// File nay chi doc/ghi cau hinh webhook; khong in gia tri khoa bi mat.

import { channexFetch } from "@/lib/channex-server";

export const AUDIT1281_SENTINEL = "AUDIT1281-20261226";

export const CHANNEX_WEBHOOK_EVENTS = [
  "booking_new",
  "booking_modification",
  "booking_cancellation",
  "booking_unmapped_room",
  "booking_unmapped_rate",
  "non_acked_booking",
  "sync_error",
  "sync_warning",
  "rate_error",
] as const;

export const CHANNEX_WEBHOOK_EVENT_MASK = CHANNEX_WEBHOOK_EVENTS.join(";");

export type ChannexWebhookCoverage = {
  ok: boolean;
  configured: boolean;
  scope: "property" | "global" | null;
  webhookId: string | null;
  callbackUrl: string | null;
  eventMask: string | null;
  isActive: boolean;
  sendData: boolean;
  secretHeaderOk: boolean;
  missingEvents: string[];
  action: "existing" | "created" | "updated" | "none";
  error: string | null;
};

type WebhookRow = {
  id: string;
  protected: boolean;
  callbackUrl: string;
  eventMask: string;
  headers: Record<string, string>;
  isActive: boolean;
  sendData: boolean;
  isGlobal: boolean;
  isSigned: boolean;
  propertyId: string | null;
};

let coverageCache: { key: string; at: number; value: ChannexWebhookCoverage } | null = null;

function emptyCoverage(error: string | null = null): ChannexWebhookCoverage {
  return {
    ok: false,
    configured: false,
    scope: null,
    webhookId: null,
    callbackUrl: null,
    eventMask: null,
    isActive: false,
    sendData: false,
    secretHeaderOk: false,
    missingEvents: [...CHANNEX_WEBHOOK_EVENTS],
    action: "none",
    error,
  };
}

function normalizeCallback(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function callbackBaseFromEnvOrOrigin(origin?: string | null): string | null {
  const configured = String(process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  const candidates = [configured, String(origin ?? "").trim().replace(/\/+$/, "")].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      if (url.protocol !== "https:") continue;
      if (url.hostname === "localhost" || url.hostname === "127.0.0.1") continue;
      const path = url.pathname.replace(/\/+$/, "");
      if (path.endsWith("/api/channex/webhook")) return `${url.origin}${path}`;
      return `${url.origin}/api/channex/webhook`;
    } catch {
      continue;
    }
  }
  return null;
}

function parseWebhook(row: any): WebhookRow | null {
  const attrs = row?.attributes ?? row ?? {};
  const id = String(row?.id ?? attrs?.id ?? "");
  const callbackUrl = String(attrs?.callback_url ?? "");
  if (!id || !callbackUrl) return null;
  const relProperty = row?.relationships?.property?.data?.id;
  const headers: Record<string, string> = {};
  if (attrs?.headers && typeof attrs.headers === "object") {
    for (const [k, v] of Object.entries(attrs.headers)) headers[k] = String(v);
  }
  return {
    id,
    protected: attrs?.protected === true,
    callbackUrl,
    eventMask: String(attrs?.event_mask ?? ""),
    headers,
    isActive: attrs?.is_active === true,
    sendData: attrs?.send_data === true,
    isGlobal: attrs?.is_global === true,
    isSigned: attrs?.is_signed === true,
    propertyId: relProperty ? String(relProperty) : attrs?.property_id ? String(attrs.property_id) : null,
  };
}

async function listWebhooks(): Promise<WebhookRow[]> {
  const out: WebhookRow[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const reply = await channexFetch(
      `/api/v1/webhooks?pagination%5Blimit%5D=100&pagination%5Bpage%5D=${page}`
    );
    if (reply.status < 200 || reply.status >= 300) {
      throw new Error(`Channex trả lỗi HTTP ${reply.status} khi đọc danh sách webhook.`);
    }
    const rows = Array.isArray(reply.json?.data) ? reply.json.data : [];
    for (const row of rows) {
      const parsed = parseWebhook(row);
      if (parsed) out.push(parsed);
    }
    if (rows.length < 100) break;
  }
  return out;
}

function maskEvents(mask: string): Set<string> {
  return new Set(mask.split(";").map((x) => x.trim()).filter(Boolean));
}

function missingEvents(mask: string): string[] {
  if (mask.trim() === "*") return [];
  const have = maskEvents(mask);
  return CHANNEX_WEBHOOK_EVENTS.filter((event) => !have.has(event));
}

function secretHeaderOk(row: WebhookRow, secret: string): boolean {
  const entry = Object.entries(row.headers).find(
    ([key]) => key.toLowerCase() === "x-channex-webhook-secret"
  );
  return !!entry && entry[1] === secret;
}

function isOurCallback(row: WebhookRow, baseCallback: string, propertyId: string): boolean {
  const callback = normalizeCallback(row.callbackUrl);
  if (callback === baseCallback) return true;
  // Channex chi cho mot webhook cho moi cap callback_url + event_mask trong
  // tai khoan. Khi webhook rieng cua toa khac da dung URL goc, toa nay dung
  // URL co property_id de van la webhook rieng va khong trung cap do.
  return callback === `${baseCallback}?property_id=${encodeURIComponent(propertyId)}`;
}

function coversProperty(row: WebhookRow, propertyId: string): boolean {
  return row.isGlobal || row.propertyId === propertyId;
}

function coverageFrom(
  row: WebhookRow,
  secret: string,
  action: ChannexWebhookCoverage["action"]
): ChannexWebhookCoverage {
  const missing = missingEvents(row.eventMask);
  const secretOk = secretHeaderOk(row, secret);
  const configured = row.isActive && row.sendData && secretOk && missing.length === 0 && !row.isSigned;
  return {
    ok: configured,
    configured,
    scope: row.isGlobal ? "global" : "property",
    webhookId: row.id,
    callbackUrl: row.callbackUrl,
    eventMask: row.eventMask,
    isActive: row.isActive,
    sendData: row.sendData,
    secretHeaderOk: secretOk,
    missingEvents: missing,
    action,
    error: configured
      ? null
      : [
          row.isActive ? "" : "webhook đang tắt",
          row.sendData ? "" : "chưa bật Send Data",
          secretOk ? "" : "header bí mật chưa khớp máy chủ",
          missing.length ? `thiếu sự kiện ${missing.join(", ")}` : "",
          row.isSigned ? "đang bật ký HMAC nhưng máy chủ chưa cấu hình khóa HMAC tương ứng" : "",
        ].filter(Boolean).join("; "),
  };
}

function desiredWebhookBody(callbackUrl: string, secret: string, propertyId?: string) {
  return {
    webhook: {
      callback_url: callbackUrl,
      event_mask: CHANNEX_WEBHOOK_EVENT_MASK,
      ...(propertyId ? { property_id: propertyId, is_global: false } : {}),
      headers: { "X-Channex-Webhook-Secret": secret },
      request_params: {},
      is_active: true,
      send_data: true,
      is_signed: false,
      signing_key_id: null,
    },
  };
}

function channexError(reply: { status: number; json: any }, action: string): string {
  const detail =
    reply.json?.errors?.details ??
    reply.json?.errors?.title ??
    reply.json?.errors ??
    `HTTP ${reply.status}`;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  return `${action} thất bại: ${text}`;
}

export async function getChannexWebhookCoverage(
  propertyId: string,
  origin?: string | null
): Promise<ChannexWebhookCoverage> {
  const secret = process.env.CHANNEX_WEBHOOK_SECRET ?? "";
  const baseCallback = callbackBaseFromEnvOrOrigin(origin);
  if (!baseCallback) {
    return emptyCoverage(
      "Chưa có địa chỉ HTTPS công khai của PMS (NEXT_PUBLIC_APP_URL) nên chưa kiểm tra được webhook cho tòa này."
    );
  }
  if (!secret) {
    return {
      ...emptyCoverage("Máy chủ chưa cấu hình CHANNEX_WEBHOOK_SECRET nên chưa xác nhận được webhook của tòa này."),
      callbackUrl: baseCallback,
    };
  }
  if (process.env.CHANNEX_WEBHOOK_HMAC_SECRET) {
    return {
      ...emptyCoverage(
        "Máy chủ đang bật CHANNEX_WEBHOOK_HMAC_SECRET; webhook header bí mật sẽ bị từ chối. Bỏ biến HMAC này hoặc cấu hình ký HMAC đầy đủ trước khi bật nhận đơn tự động."
      ),
      callbackUrl: baseCallback,
    };
  }
  const cacheKey = `${propertyId}|${baseCallback}`;
  if (coverageCache?.key === cacheKey && Date.now() - coverageCache.at < 60_000) {
    return coverageCache.value;
  }
  const rows = await listWebhooks();
  const candidates = rows.filter(
    (row) => coversProperty(row, propertyId) && isOurCallback(row, baseCallback, propertyId)
  );
  const exact = candidates.find((row) => coverageFrom(row, secret, "existing").configured);
  const value = exact
    ? coverageFrom(exact, secret, "existing")
    : candidates[0]
      ? coverageFrom(candidates[0], secret, "none")
      : {
          ...emptyCoverage("Tòa này chưa có webhook riêng và cũng chưa được webhook toàn tài khoản bao phủ."),
          callbackUrl: baseCallback,
        };
  coverageCache = { key: cacheKey, at: Date.now(), value };
  return value;
}

export async function ensureChannexWebhookForProperty(
  propertyId: string,
  origin?: string | null
): Promise<ChannexWebhookCoverage> {
  const secret = process.env.CHANNEX_WEBHOOK_SECRET ?? "";
  const baseCallback = callbackBaseFromEnvOrOrigin(origin);
  if (!baseCallback) {
    return emptyCoverage(
      "Chưa tạo webhook: PMS đang chạy ở địa chỉ nội bộ hoặc chưa có NEXT_PUBLIC_APP_URL dạng HTTPS công khai. Channex không gọi được localhost."
    );
  }
  if (!secret) {
    return {
      ...emptyCoverage(
        "Chưa tạo webhook: máy chủ thiếu CHANNEX_WEBHOOK_SECRET. Thêm biến này trên Vercel/VPS rồi bấm kiểm tra lại."
      ),
      callbackUrl: baseCallback,
    };
  }
  if (process.env.CHANNEX_WEBHOOK_HMAC_SECRET) {
    return {
      ...emptyCoverage(
        "Chưa tạo webhook: máy chủ đang bật CHANNEX_WEBHOOK_HMAC_SECRET nhưng webhook này dùng header bí mật, hai lớp không khớp sẽ làm Channex bị từ chối. Bỏ biến HMAC hoặc cấu hình ký HMAC đầy đủ trước."
      ),
      callbackUrl: baseCallback,
    };
  }

  coverageCache = null;
  const rows = await listWebhooks();
  const candidates = rows.filter(
    (row) => coversProperty(row, propertyId) && isOurCallback(row, baseCallback, propertyId)
  );
  const exact = candidates.find((row) => coverageFrom(row, secret, "existing").configured);
  if (exact) return coverageFrom(exact, secret, "existing");

  // Sua webhook cua dung toa/toan tai khoan neu da co nhung tat, thieu su
  // kien, chua Send Data hoac header bi mat lech. Khong sua webhook bao ve
  // do Channex quan ly.
  const partial = candidates.find((row) => !row.protected);
  if (partial) {
    const callbackUrl = normalizeCallback(partial.callbackUrl);
    const reply = await channexFetch(`/api/v1/webhooks/${encodeURIComponent(partial.id)}`, {
      method: "PUT",
      body: JSON.stringify(desiredWebhookBody(callbackUrl, secret)),
    });
    if (reply.status < 200 || reply.status >= 300) {
      return {
        ...coverageFrom(partial, secret, "none"),
        error: channexError(reply, "Bật/sửa webhook của tòa này"),
      };
    }
    const updated = parseWebhook(reply.json?.data) ?? {
      ...partial,
      callbackUrl,
      eventMask: CHANNEX_WEBHOOK_EVENT_MASK,
      headers: { "X-Channex-Webhook-Secret": secret },
      isActive: true,
      sendData: true,
      isSigned: false,
    };
    return coverageFrom(updated, secret, "updated");
  }
  if (candidates.length > 0) {
    return {
      ...coverageFrom(candidates[0], secret, "none"),
      error: "Webhook bao phủ tòa này do Channex quản lý và chưa đúng cấu hình, PMS không tự sửa được. Kiểm tra trong Channex > Webhooks.",
    };
  }

  // Tao webhook rieng cho property. Neu URL goc + mask da bi webhook cua
  // toa khac dung, dung URL gan property_id de khong trung cap duy nhat.
  const pairAlreadyUsed = rows.some(
    (row) =>
      normalizeCallback(row.callbackUrl) === baseCallback &&
      normalizeCallback(row.eventMask) === CHANNEX_WEBHOOK_EVENT_MASK
  );
  const callbackUrl = pairAlreadyUsed
    ? `${baseCallback}?property_id=${encodeURIComponent(propertyId)}`
    : baseCallback;
  let reply = await channexFetch("/api/v1/webhooks", {
    method: "POST",
    body: JSON.stringify(desiredWebhookBody(callbackUrl, secret, propertyId)),
  });
  if ((reply.status === 409 || reply.status === 422) && callbackUrl === baseCallback) {
    const propertyCallback = `${baseCallback}?property_id=${encodeURIComponent(propertyId)}`;
    reply = await channexFetch("/api/v1/webhooks", {
      method: "POST",
      body: JSON.stringify(desiredWebhookBody(propertyCallback, secret, propertyId)),
    });
  }
  if (reply.status < 200 || reply.status >= 300) {
    return {
      ...emptyCoverage(channexError(reply, "Tạo webhook riêng cho tòa này")),
      callbackUrl,
    };
  }
  const created = parseWebhook(reply.json?.data);
  if (!created) {
    return {
      ...emptyCoverage("Channex đã nhận lệnh tạo webhook nhưng không trả mã webhook để đối chiếu."),
      callbackUrl,
    };
  }
  return coverageFrom(created, secret, "created");
}
