"use client";
// AUDIT1256-20261223 — Doi tien te can settings.edit (Quan ly toa/Admin).
// CURR3-20261218 — components/CurrencySelector.tsx: o chon tien te chinh
// duy nhat (VND/USD) dung chung o Finance > Currencies va Cau hinh van
// hanh. Nguon su that: hotels.currency. Doi tien te KHONG quy doi so cu
// (theo Cloudbeds): phai xac nhan + tick cam ket dong kenh/nhap lai gia,
// ghi nhat ky kiem tra. Chi admin doi duoc.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useCurrentRole, useHotelPermissions } from "@/lib/current-role";
import { writeAuditLog } from "@/lib/audit-log";
import { SELECTABLE_CURRENCIES, currencyLabel, formatMoneyExact, isSelectableCurrency } from "@/lib/money";
import { useToast } from "@/components/Toast";

export default function CurrencySelector({ hotelId, currency, onChanged, className }: {
  hotelId: string;
  currency: string;
  onChanged: (next: string) => void;
  className?: string;
}) {
  const role = useCurrentRole();
  const canEditCurrency = useHotelPermissions(hotelId).can("settings.edit");
  const { showToast } = useToast();
  const [pending, setPending] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [channexProperty, setChannexProperty] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Kiem tra khach san co noi Channex khong de canh bao manh khi doi:
  // PMS khong tu doi tien te tren Channex/OTA.
  useEffect(() => {
    if (!hotelId) return;
    let on = true;
    supabase.from("channel_connections").select("external_property_id, status")
      .eq("hotel_id", hotelId).eq("provider", "channex").maybeSingle()
      .then(({ data }) => {
        if (on) setChannexProperty(data?.external_property_id ? String(data.external_property_id) : null);
      });
    return () => { on = false; };
  }, [hotelId]);

  const isAdmin = canEditCurrency; // AUDIT1256: ten cu giu de khong doi logic duoi; quyen that la settings.edit
  void role;
  const legacy = !isSelectableCurrency(currency);

  const confirmChange = async () => {
    if (!canEditCurrency) { showToast("Đổi tiền tệ cần quyền sửa cấu hình (Quản lý tòa/Admin).", "error"); return; }
    if (!pending || !ack || busy) return;
    setBusy(true);
    const { data: hotel, error: readErr } = await supabase.from("hotels")
      .select("account_id, currency, profile").eq("id", hotelId).maybeSingle();
    if (readErr || !hotel) {
      setBusy(false);
      showToast("Chưa đọc được khách sạn — chưa đổi tiền tệ. " + (readErr?.message ?? ""), "error");
      return;
    }
    const from = String(hotel.currency ?? currency);
    // Dong bo ca profile.config.currency (ban chet cu) de khong noi nao
    // doc nham ma cu nua; hotels.currency van la nguon duy nhat.
    const profile = (hotel.profile ?? {}) as Record<string, unknown>;
    const config = (profile.config ?? {}) as Record<string, unknown>;
    const nextProfile = { ...profile, config: { ...config, currency: pending } };
    const { error } = await supabase.from("hotels")
      .update({ currency: pending, profile: nextProfile }).eq("id", hotelId);
    setBusy(false);
    if (error) {
      showToast("Đổi tiền tệ không thành công: " + error.message, "error");
      return;
    }
    await writeAuditLog({
      hotelId, accountId: String(hotel.account_id ?? ""),
      action: "currency_changed", entityType: "hotel", entityId: hotelId,
      summary: `Đổi tiền tệ chính ${from} → ${pending} (không quy đổi số cũ; admin đã xác nhận đóng kênh + nhập lại giá${channexProperty ? "; khách sạn đang nối Channex" : ""})`,
      details: { from, to: pending, channexPropertyId: channexProperty },
    });
    onChanged(pending);
    setPending(null); setAck(false);
    showToast(`Đã đổi tiền tệ chính sang ${pending}. Số tiền cũ giữ nguyên con số — hãy nhập lại giá theo ${pending} rồi mới mở bán lại.`, "success");
  };

  return (
    <div>
      <select
        value={currency}
        aria-label="Tiền tệ chính"
        disabled={!isAdmin}
        onChange={(e) => { if (e.target.value !== currency) { setPending(e.target.value); setAck(false); } }}
        className={className ?? "w-full max-w-xs rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none transition hover:border-primary focus:border-primary disabled:opacity-60"}
      >
        {legacy && <option value={currency}>{currencyLabel(currency)}</option>}
        {SELECTABLE_CURRENCIES.map((c) => (<option key={c} value={c}>{currencyLabel(c)}</option>))}
      </select>
      {!isAdmin && <p className="mt-1 text-xs text-muted">Chỉ Quản lý tòa/Admin (quyền sửa cấu hình) mới đổi được tiền tệ chính.</p>}
      {legacy && <p className="mt-1 text-xs text-warning">Khách sạn đang dùng mã cũ {currency} — số tiền vẫn hiển thị đúng số lẻ của mã này. Khi đổi, chỉ chọn được VND hoặc USD.</p>}
      <p className="mt-2 text-sm text-ink">
        Ví dụ: giá 890 theo tiền tệ này hiển thị <b>{formatMoneyExact(890, currency)}</b>
        {currency === "USD" ? " (2 số lẻ, ví dụ $89.50)" : currency === "VND" ? " (không số lẻ)" : ""}.
      </p>
      {channexProperty && (
        <p className="mt-2 rounded-lg bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
          Khách sạn đang nối Channex (property {channexProperty}). Đổi tiền tệ ở PMS không tự đổi trên Channex/OTA — hai bên lệch tiền tệ sẽ làm giá gửi đi sai.
        </p>
      )}
      {pending && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-transparent p-4" onClick={() => !busy && setPending(null)}>
          <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="text-base font-bold text-ink">Đổi tiền tệ chính {currency} → {pending}?</div>
            <div className="mt-2 space-y-2 text-sm leading-relaxed text-ink">
              <p><b>Không quy đổi số cũ.</b> Mọi giá, đơn, Folio, hoá đơn đã có giữ nguyên con số, chỉ đổi nhãn tiền tệ (ví dụ 890.000 {currency} thành {pending === "USD" ? "$890,000.00" : "890.000₫"}). Đây là cách Cloudbeds xử lý khi đổi tiền tệ của cơ sở.</p>
              <p>Trước khi đổi phải: <b>đóng bán trên mọi kênh</b> (OTA, website){channexProperty ? ", đổi tiền tệ trên Channex/OTA cho khớp" : ""}, rồi <b>nhập lại toàn bộ giá</b> theo {pending} và kiểm tra lại trước khi mở bán.</p>
              {channexProperty && <p className="font-semibold text-danger">Khách sạn đang nối Channex — nếu chưa đóng kênh và chưa đổi tiền tệ phía Channex/OTA thì đừng bấm đổi ở đây.</p>}
            </div>
            <label className="mt-4 flex cursor-pointer items-start gap-2 text-sm text-ink">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
              <span>Tôi hiểu số cũ không được quy đổi, và sẽ đóng kênh{channexProperty ? " + đổi tiền tệ trên Channex/OTA" : ""} + nhập lại giá theo {pending} trước khi mở bán lại.</span>
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setPending(null)} disabled={busy} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">Huỷ</button>
              <button onClick={confirmChange} disabled={!canEditCurrency || (!ack || busy)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-50">
                {busy ? "Đang đổi..." : `Đổi sang ${pending}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
