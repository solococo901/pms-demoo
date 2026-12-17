// FREEZE1-20261217 — code freeze fixes (see delivery notes).
// FOLIOFIX4-20261216 — goi RPC Folio nguyen tu o may chu/database.
// Trinh duyet chi gui y dinh thao tac; database khoa don, tinh lai han muc,
// ghi dong tien + paid_amount + hoa don + nhat ky trong cung giao dich.
import { supabase } from "@/lib/supabase";
import type { FolioItem, Invoice } from "@/lib/mock-data";

export type FolioRpcResult = {
  ok: boolean;
  item?: FolioItem;
  items?: FolioItem[];
  invoice?: Invoice;
  creditNote?: Invoice;
  invoices?: Invoice[];
  arEntries?: Record<string, unknown>[];
  arEntry?: Record<string, unknown>;
  paidAmount?: number;
  transferredAmount?: number;
  transferredChannelAmount?: number;
  totals?: Record<string, unknown>;
  [key: string]: unknown;
};

type Row = Record<string, any>;

export const folioIdempotencyKey = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `foliofix4-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function folioItemFromRow(row: Row): FolioItem {
  return {
    id: String(row.id),
    reservationId: String(row.reservation_id),
    date: String(row.date),
    label: String(row.label),
    amount: Number(row.amount ?? 0),
    method: row.method ?? undefined,
    voided: row.voided === true,
    note: row.note ?? undefined,
    quantity: row.quantity == null ? undefined : Number(row.quantity),
    kind: row.kind ?? undefined,
    folioId: row.folio_id ?? undefined,
    invoiceId: row.invoice_id ?? undefined,
    createdAt: row.created_at ?? undefined,
    postedAt: row.posted_at ?? undefined,
    pendingMoves: row.pending_moves == null ? undefined : Number(row.pending_moves),
    taxAmount: row.tax_amount == null ? undefined : Number(row.tax_amount),
    taxCode: row.tax_code ?? undefined,
    transferId: row.transfer_id ?? undefined,
    paymentSource: row.payment_source ?? undefined,
    originalItemId: row.original_item_id ?? undefined,
    adjustmentTarget: row.adjustment_target ?? undefined,
  };
}

export function invoiceFromRow(row: Row): Invoice {
  return {
    id: String(row.id),
    reservationId: String(row.reservation_id),
    number: String(row.number),
    kind: row.kind ?? "invoice",
    status: row.status ?? "open",
    totalAmount: Number(row.total_amount ?? 0),
    paidAmount: Number(row.paid_amount ?? 0),
    lines: Array.isArray(row.lines) ? row.lines : [],
    voidedInvoiceId: row.voided_invoice_id ?? undefined,
    createdAt: row.created_at ?? "",
    guestName: row.guest_name ?? undefined,
    guestTaxId: row.guest_tax_id ?? undefined,
  };
}

function normalizeResult(raw: Row): FolioRpcResult {
  const result: FolioRpcResult = { ...(raw as FolioRpcResult), ok: raw.ok !== false };
  if (raw.item) result.item = folioItemFromRow(raw.item as Row);
  if (Array.isArray(raw.items)) result.items = raw.items.map((x: Row) => folioItemFromRow(x));
  if (raw.invoice) result.invoice = invoiceFromRow(raw.invoice as Row);
  if (raw.creditNote) result.creditNote = invoiceFromRow(raw.creditNote as Row);
  if (Array.isArray(raw.invoices)) result.invoices = raw.invoices.map((x: Row) => invoiceFromRow(x));
  if (raw.paidAmount != null) result.paidAmount = Number(raw.paidAmount);
  if (raw.transferredAmount != null) result.transferredAmount = Number(raw.transferredAmount);
  if (raw.transferredChannelAmount != null) result.transferredChannelAmount = Number(raw.transferredChannelAmount);
  return result;
}

// FREEZE1-20261217: payload.idempotencyKey (khoa on dinh theo y dinh,
// nguoi goi duc khi mo ngan/hanh dong) thang khoa mac dinh vi spread sau.
// Cung 1 y dinh (ten + payload tru khoa) trong 10 giay chi goi RPC 1 lan:
// bam dup / thu lai ngay tra cung ket qua, khong ghi trung. Loi thi xoa
// cache de thu lai duoc.
const rpcDedupe = new Map<string, { at: number; promise: Promise<{ result?: FolioRpcResult; error?: string }> }>();
function stableKey(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableKey).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}:${stableKey(v)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export function callFolioRpc(
  name: string,
  payload: Record<string, unknown>,
): Promise<{ result?: FolioRpcResult; error?: string }> {
  const { idempotencyKey: _intentKey, ...intent } = payload;
  const cacheKey = `${name}|${stableKey(intent)}`;
  const now = Date.now();
  const hit = rpcDedupe.get(cacheKey);
  if (hit && now - hit.at < 10_000) return hit.promise;
  const promise = callFolioRpcOnce(name, payload);
  rpcDedupe.set(cacheKey, { at: now, promise });
  void promise.then((r) => { if (r.error && rpcDedupe.get(cacheKey)?.promise === promise) rpcDedupe.delete(cacheKey); });
  return promise;
}
async function callFolioRpcOnce(
  name: string,
  payload: Record<string, unknown>,
): Promise<{ result?: FolioRpcResult; error?: string }> {
  const { data, error } = await supabase.rpc(name, {
    p_payload: { idempotencyKey: folioIdempotencyKey(), ...payload },
  });
  if (error) {
    const missing = /foliofix4|function .* does not exist|schema cache/i.test(error.message);
    return {
      error: missing
        ? "Chưa chạy SQL FOLIOFIX4 trong Supabase nên chưa ghi tiền được. Chạy SQL trước rồi thử lại; chưa có dòng tiền nào được ghi."
        : error.message,
    };
  }
  if (!data || typeof data !== "object") return { error: "Máy chủ không trả kết quả ghi Folio — tải lại trang để kiểm tra trước khi ghi lại." };
  return { result: normalizeResult(data as Row) };
}
