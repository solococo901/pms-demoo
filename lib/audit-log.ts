// AUDIT1256-20261223 — them action role_created/updated/deleted.
// AUDIT1255-20261222 — dong bo gia/dong ban/in/VAT/kiem dem/tien/nhat ky.
// AUDIT1243-20261222 — them action booking_dragged (keo-tha Lich phong).
// PROPPERM2-20261221 — them action hotel_roles_updated (doi phan quyen tung toa).
// CURR3-20261218 — them action currency_changed (doi tien te khach san).
// CASE40FIX2-20261215 — khach bo di con no: admin xac nhan, AR khach, phong Chua don; tra phong thuong van chan no tuyet doi.
// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
// SPLIT1 — lib/audit-log.ts (nhat ky kiem tra, SQL 24)
// Them action booking_split / booking_combined / room_moved (tach ky).
// Viet 1 dong log vao bang audit_logs. Ham nay KHONG BAO GIO nem loi:
// ghi log that bai chi tra ve { ok: false } — thao tac chinh van xong.
import { supabase } from "@/lib/supabase";

export type AuditAction =
  | "booking_created"
  | "booking_cancelled"
  | "booking_checked_in"
  | "booking_checked_out"
  | "booking_updated"
  | "booking_dragged" // keo-tha tren Lich phong: gan/doi phong, doi ngay, doi loai (AUDIT1243)
  | "booking_upgraded"
  | "booking_extended"
  | "booking_pulled"
  | "price_updated"
  | "restriction_updated"
  | "room_blocked"
  | "room_unblocked"
  | "room_hold_created"
  | "room_hold_released"
  | "room_hold_converted"
  | "stop_sell_set"
  | "stop_sell_removed"
  | "payment_added"
  | "payment_refunded" // hoan tien (FOLIO1)
  | "room_revenue_added" // them doanh thu phong (FOLIO1)
  | "charge_adjusted" // dieu chinh giam (FOLIO1)
  | "transaction_voided" // huy giao dich (FOLIO1)
  | "folio_updated" // them / doi ten / xoa folio, chuyen giao dich giua cac folio (FOLIO1)
  | "invoice_created" // tao hoa don (INVOICE1)
  | "invoice_voided" // huy hoa don, phat hanh phieu dieu chinh (INVOICE1)
  | "invoice_updated" // doi trang thai hoa don (INVOICE1)
  | "folio_date_edited" // sua ngay dich vu cua 1 dong folio (FOLIOTAB1)
  | "ar_transferred" // chuyen no kenh sang so phai thu
  | "ar_payment" // kenh tra tien cho khoan no trong so phai thu
  | "ar_voided" // huy/xoa khoan no trong so phai thu
  | "guest_walked_out_unpaid" // CASE40FIX2-20261215: admin xac nhan khach bo di con no
  | "ar_compensation_decision" // CASE40FIX2-20261215: quan ly quyet dinh boi thuong, khong tu tru luong
  | "night_audit_run" // chay kiem dem (NIGHTAUDIT1)
  | "tax_recalculated" // tinh lai thue cua don (FIN2) — chi doi dem chua chot
  | "booking_split" // tach ky o thanh 2 doan (SPLIT1)
  | "booking_combined" // gop 2 doan tach ky lai thanh 1 (SPLIT1)
  | "room_moved" // khach chuyen phong giua ky tach (SPLIT1)
  | "email_sent" // EMAIL1-20261216
  | "hotel_roles_updated" // PROPPERM2-20261221: doi phan quyen nguoi dung theo tung toa
  | "currency_changed" // CURR3
  | "property_updated"
  | "role_created"
  | "role_updated"
  | "role_deleted"; // AUDIT1255 // CURR3-20261218: doi tien te chinh cua khach san

export type AuditEntityType = "reservation" | "rate_price" | "room_block" | "room" | "inventory_block" | "ar_entry" | "room_hold" | "hotel";

export interface AuditEntry {
  hotelId: string;
  accountId: string;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  summary: string;
  details?: Record<string, unknown>;
}

// Ten nguoi lam: doc user_profiles.display_name 1 lan roi nho theo user_id
// (giong cache o current-role.ts) de moi lan ghi log khong phai doc lai.
let cachedActor: { userId: string; name: string } | null = null;

async function currentActor(): Promise<{ userId: string | null; name: string | null }> {
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return { userId: null, name: null };
  if (cachedActor && cachedActor.userId === user.id) {
    return { userId: cachedActor.userId, name: cachedActor.name };
  }
  const { data: profile } = await supabase
    .from("user_profiles")
    .select("display_name")
    .eq("user_id", user.id)
    .single();
  const name = profile?.display_name ?? user.email ?? null;
  cachedActor = { userId: user.id, name: name ?? "" };
  return { userId: user.id, name };
}

export async function writeAuditLog(entry: AuditEntry): Promise<{ ok: boolean; error?: string }> {
  try {
    const actor = await currentActor();
    const { error } = await supabase.from("audit_logs").insert({
      hotel_id: entry.hotelId,
      account_id: entry.accountId,
      user_id: actor.userId,
      actor_name: actor.name,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      summary: entry.summary,
      details: entry.details ?? {},
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    // Ghi log khong duoc phep lam hong thao tac chinh.
    return { ok: false, error: e instanceof Error ? e.message : "unknown error" };
  }
}
