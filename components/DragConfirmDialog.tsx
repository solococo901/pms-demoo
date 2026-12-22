"use client";
// AUDIT1245-20261222 — hop xac nhan keo don kieu Cloudbeds: Alert + bang
// loai phong/so phong/ngay/gia, New Total, Confirm Up/Down-charge,
// Override, Cancel. Bam ngoai/Esc = huy, khong luu gi.
import { useEffect } from "react";

export type DragConfirmRow = { typeName: string; roomNumber: string; dates: string; priceLabel: string };
export type DragConfirmDetail = {
  guestLabel: string;
  rows: DragConfirmRow[];
  newTotalLabel: string;
  warnings?: string[];
  note?: string;
};

export default function DragConfirmDialog({ detail, priceChoice, confirmLabel = "Confirm", onConfirm, onOverride, onCancel }: {
  detail: DragConfirmDetail;
  priceChoice?: { direction: "up" | "down"; canOverride: boolean };
  confirmLabel?: string;
  onConfirm: () => void;
  onOverride?: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  const pill = "rounded-full px-6 py-2.5 text-sm font-bold uppercase tracking-wide transition hover:brightness-95 active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2";
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-transparent p-4" onClick={onCancel}>
      <div className="w-full max-w-[680px] rounded-xl border border-line bg-surface p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="rounded-lg border border-[#f3c2c2] bg-[#fdf0f0] px-4 py-3 text-[15px] font-semibold text-[#d64545]">Alert!</div>
        <p className="mt-3 text-sm text-muted">{detail.guestLabel}</p>
        <table className="mt-3 w-full border-collapse text-sm text-ink">
          <thead>
            <tr className="bg-[#f3f4f6] text-left text-xs uppercase tracking-wide">
              <th className="px-3 py-2.5 font-bold">Accommodation Type:</th>
              <th className="px-3 py-2.5 font-bold">#</th>
              <th className="px-3 py-2.5 font-bold">Dates</th>
              <th className="px-3 py-2.5 text-right font-bold">Price</th>
            </tr>
          </thead>
          <tbody>
            {detail.rows.map((r, i) => (
              <tr key={i} className="border-b border-line last:border-b-0">
                <td className="px-3 py-3 font-medium">
                  {i > 0 && <span aria-hidden className="mr-2 inline-block text-base leading-none text-muted">⤵</span>}
                  {r.typeName}
                </td>
                <td className="px-3 py-3 tabular-nums">{r.roomNumber}</td>
                <td className="whitespace-nowrap px-3 py-3 tabular-nums">{r.dates}</td>
                <td className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums">{r.priceLabel}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {(detail.warnings ?? []).map((w) => (
          <p key={w} className="mt-2 text-sm text-[#b45309]">Lưu ý: {w}</p>
        ))}
        {detail.note && <p className="mt-2 text-sm text-muted">{detail.note}</p>}
        <div className="mt-5 flex items-baseline justify-end gap-6">
          <span className="text-[15px] text-ink">New Total</span>
          <strong className="text-2xl font-bold tabular-nums text-ink">{detail.newTotalLabel}</strong>
        </div>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button onClick={onConfirm} className={`${pill} bg-primary text-white`}>
            {priceChoice ? `${priceChoice.direction === "down" ? "↓" : "↑"} Confirm ${priceChoice.direction}-charge` : `✓ ${confirmLabel}`}
          </button>
          {priceChoice && (
            <button disabled={!priceChoice.canOverride} title={priceChoice.canOverride ? undefined : "Chỉ admin mới Override được, và chỉ với đơn trực tiếp"} onClick={onOverride} className={`${pill} bg-primary text-white disabled:cursor-not-allowed disabled:opacity-50`}>
              ✓ Override
            </button>
          )}
          <button onClick={onCancel} className={`${pill} bg-[#e5e7eb] text-[#374151]`}>× Cancel</button>
        </div>
      </div>
    </div>
  );
}
