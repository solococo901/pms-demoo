"use client";
// AUDIT1256-20261223 — Ngan thu tien: canRecord=false thi khoa o nhap + nut Save (noi goi truyen theo folio.payment/receivables.record).
// AUDIT1254-20261222 — Add Payment offline kieu Cloudbeds, dung chung panel don + Folio chi tiet.
// Chi ghi nhan tien da thu ngoai PMS: khong cong thanh toan, khong luu/tru the.
import type { PaymentMethod } from "@/lib/mock-data";
import { formatMoneyExact } from "@/lib/money";
import { NEGATIVE_MONEY_ERROR, formatMoneyInput, isNegativeMoneyText, moneyInputText, parseMoneyInput, useMinusAttempt } from "@/lib/money-input";
import { DatePicker } from "@/components/DatePicker";

// Offline = tien mat / chuyen khoan / hinh thuc tuy chon tai quay.
// Loai the (card_brand, debit_card) va cong online (OnePay/PayPal/OTA Prepay).
const ONLINE_CODES = new Set(["onepay", "paypal", "ota_prepay", "debit_card", "card"]);
export function offlinePaymentMethods(methods: PaymentMethod[], channelOnly = false): PaymentMethod[] {
  return methods.filter((m) =>
    m.active && m.displayPms && m.code !== "direct_bill" && m.name.trim().toLowerCase() !== "công nợ"
    && m.kind !== "card_brand" && !ONLINE_CODES.has(m.code)
    && (!channelOnly || m.kind === "bank_transfer" || m.code === "bank_transfer_custom"));
}

export type AddPaymentDrawerProps = {
  guestName: string;
  reservationId: string;
  rooms: { value: string; label: string }[];
  roomValue: string;
  onRoomChange: (v: string) => void;
  folios: { id: string; name: string }[];
  folioId: string;
  onFolioChange: (v: string) => void;
  balanceDue: number;
  cap: number;
  capHint: string;
  amount: number;
  amountText: string;
  onAmountChange: (amount: number, text: string) => void;
  methods: PaymentMethod[];
  method: string;
  onMethodChange: (v: string) => void;
  note: string;
  onNoteChange: (v: string) => void;
  date: string;
  businessDate: string | null;
  onDateChange: (v: string) => void;
  currency: string;
  busy: boolean;
  warning?: string | null;
  source?: { value: "channel" | "counter"; channelLabel: string; counterLabel: string; onChange: (v: "channel" | "counter") => void } | null;
  onClose: () => void;
  onSave: () => void;
  canRecord?: boolean; // AUDIT1256
};

const fieldCls = "mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm outline-none transition focus:border-primary hover:border-primary/60";
const labelCls = "block text-sm font-semibold text-ink";

export default function AddPaymentDrawer(p: AddPaymentDrawerProps) {
  const minus = useMinusAttempt();
  const initials = p.guestName.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
  const invalid = minus.minusAttempt || isNegativeMoneyText(p.amountText);
  const canRecord = p.canRecord !== false;
  const canSave = canRecord && !p.busy && !invalid && p.amount > 0 && p.amount <= p.cap + 0.005 && !!p.method && p.methods.length > 0;
  return (
    <div className="fixed inset-0 z-[80]">
      <button className="absolute inset-0 cursor-default" onClick={p.onClose} aria-label="Đóng Add Payment" />
      <div className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-surface shadow-2xl">
        <div className="flex items-start justify-between px-5 pb-2 pt-5">
          <div>
            <div className="text-xl font-bold text-ink">Add Payment</div>
            <div className="mt-0.5 text-sm text-muted">Folio balance due: {formatMoneyExact(Math.max(0, p.balanceDue), p.currency)}</div>
          </div>
          <button onClick={p.onClose} className="rounded-full px-2 py-1 text-xl leading-none text-muted transition hover:bg-surface-muted hover:text-ink active:scale-95" aria-label="Đóng">✕</button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-muted text-sm font-bold text-ink">{initials}</span>
            <span className="min-w-0">
              <span className="block truncate text-lg font-bold text-ink">{p.guestName}</span>
              <span className="block text-sm text-muted">{p.reservationId}</span>
            </span>
          </div>

          {p.source && (
            <div className="space-y-1.5">
              <span className={labelCls}>Tiền của ai *</span>
              <label className="flex cursor-pointer items-center gap-2 text-sm transition hover:opacity-80"><input disabled={!canRecord} type="radio" checked={p.source.value === "channel"} onChange={() => p.source?.onChange("channel")} /> {p.source.channelLabel}</label>
              <label className="flex cursor-pointer items-center gap-2 text-sm transition hover:opacity-80"><input disabled={!canRecord} type="radio" checked={p.source.value === "counter"} onChange={() => p.source?.onChange("counter")} /> {p.source.counterLabel}</label>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>Room # *
              <select disabled={!canRecord} value={p.roomValue} onChange={(e) => p.onRoomChange(e.target.value)} className={fieldCls}>
                {p.rooms.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </label>
            <label className={labelCls}>Folio *
              <select disabled={!canRecord} value={p.folioId} onChange={(e) => p.onFolioChange(e.target.value)} className={fieldCls}>
                {p.folios.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </label>
            <label className={labelCls}>Amount *
              <input disabled={!canRecord}
                onKeyDown={minus.keyDown} onPaste={minus.paste} onBeforeInput={minus.beforeInput} onDrop={minus.drop} onInput={minus.input}
                type="text" inputMode="numeric" value={formatMoneyInput(p.amountText, p.currency)}
                aria-invalid={invalid}
                onChange={(e) => { const t = moneyInputText(e.target.value, p.currency); p.onAmountChange(parseMoneyInput(t, p.currency), t); }}
                placeholder={formatMoneyExact(0, p.currency)}
                className={`${fieldCls} ${invalid ? "border-danger focus:border-danger" : ""}`}
              />
              {invalid && <span className="mt-1 block text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}
            </label>
            <label className={labelCls}>Payment method *
              <select disabled={!canRecord} value={p.method} onChange={(e) => p.onMethodChange(e.target.value)} className={fieldCls}>
                <option value="">Select...</option>
                {p.methods.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
              </select>
            </label>
          </div>

          <p className="text-xs text-muted">{p.capHint} Chỉ ghi nhận tiền đã thu ngoài PMS (tiền mặt/chuyển khoản) — không trừ thẻ, không qua cổng thanh toán.</p>
          {p.methods.length === 0 && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Chưa có hình thức thu offline đang bật — bật Tiền mặt/Chuyển khoản ở Finance → Payment Methods rồi ghi lại.</p>}
          {p.balanceDue <= 0 && p.cap <= 0 && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Folio này không còn nợ — chọn folio khác hoặc không cần ghi thêm.</p>}
          {p.warning && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">{p.warning}</p>}

          <label className={labelCls}>Payment notes
            <textarea disabled={!canRecord} value={p.note} onChange={(e) => p.onNoteChange(e.target.value)} rows={3} placeholder="Add optional notes here..." className={`${fieldCls} resize-y font-normal`} />
          </label>
          <label className={labelCls}>Ngày ghi
            <div className={`mt-1 ${canRecord ? "" : "pointer-events-none opacity-50"}`}><DatePicker value={p.date} onChange={(v) => { if (canRecord) p.onDateChange(v); }} min={p.businessDate ?? undefined} fullWidth /></div>
            <span className="mt-1 block text-xs font-normal text-muted">Mặc định ngày làm việc hiện tại{p.businessDate ? ` (${p.businessDate.split("-").reverse().join("/")})` : ""}; ngày đã chốt kiểm đêm không chọn được.</span>
          </label>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-4">
          <button onClick={p.onClose} className="rounded-full border border-line px-5 py-2 text-sm font-semibold transition hover:bg-surface-muted active:scale-[0.96]">Cancel</button>
          <button onClick={() => { if (canRecord) p.onSave(); }} disabled={!canSave} className="rounded-full bg-primary px-5 py-2 text-sm font-semibold text-white transition hover:brightness-95 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-40">{p.busy ? "Đang lưu..." : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
