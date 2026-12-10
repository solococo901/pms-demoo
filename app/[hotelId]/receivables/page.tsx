"use client";

// AR1 — app/[hotelId]/receivables/page.tsx (Sổ phải thu, kiểu Cloudbeds)
// Nợ kênh OTA: từng kênh nợ bao nhiêu, đã trả bao nhiêu, còn nợ bao nhiêu.
// Ghi tiền kênh trả + hủy khoản nợ. Tiền ghi ở đây KHÔNG động vào Folio
// (folio đã về 0 lúc chuyển sang).

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { DEFAULT_PAYMENT_METHODS, getChannelName, isChannelPayMethod, paymentMethodName, type ArEntry, type PaymentMethod } from "@/lib/mock-data";
import { formatMoney } from "@/lib/money";
import { validatePayment } from "@/lib/booking-rules";
import { writeAuditLog } from "@/lib/audit-log";
import { useToast } from "@/components/Toast";
import ConfirmDialog from "@/components/ConfirmDialog";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

const fmt = (n: number) => n.toLocaleString("vi-VN");
const fmtDate = (d: string) => d.split("-").reverse().join("/");
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

type ResInfo = { guestName: string; checkIn: string; checkOut: string; channelCode: string };

const STATUS_LABELS: Record<ArEntry["status"], string> = {
  open: "Đang nợ",
  settled: "Đã nhận đủ",
  void: "Đã hủy",
};

export default function ReceivablesPage() {
  const params = useParams();
  const { showToast } = useToast();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const [entries, setEntries] = useState<ArEntry[]>([]);
  const [resMap, setResMap] = useState<Map<string, ResInfo>>(new Map());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [channelFilter, setChannelFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("open");
  const [payingId, setPayingId] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState("bank_transfer_custom");
  // FIN1 — phuong thuc thanh toan (bang payment_methods) + tien te.
  const [payMethods, setPayMethods] = useState<PaymentMethod[]>([]);
  const [currency, setCurrency] = useState("VND");
  const [acceptCards, setAcceptCards] = useState(true);
  const [confirmReq, setConfirmReq] = useState<{ message: string; confirmLabel: string; resolve: (ok: boolean) => void } | null>(null);
  function askConfirm(message: string, confirmLabel = "Xác nhận") {
    return new Promise<boolean>((resolve) => setConfirmReq({ message, confirmLabel, resolve }));
  }

  useEffect(() => {
    if (!HOTEL_ID) return;
    (async () => {
      // FIN1 — phuong thuc + tien te (chua chay SQL thi dung bo mac dinh).
      const [pmRes, hotelRes, finRes] = await Promise.all([
        supabase.from("payment_methods").select("code, name, kind, active, display_pms, display_booking, is_default, sort_order").eq("hotel_id", HOTEL_ID).order("sort_order"),
        supabase.from("hotels").select("currency").eq("id", HOTEL_ID).maybeSingle(),
        supabase.from("finance_settings").select("accept_credit_cards").eq("hotel_id", HOTEL_ID).maybeSingle(),
      ]);
      const pmRows: PaymentMethod[] = (pmRes.data ?? []).map((r) => ({
        code: r.code as string, name: r.name as string, kind: r.kind as PaymentMethod["kind"],
        active: !!r.active, displayPms: !!r.display_pms, displayBooking: !!r.display_booking,
        isDefault: !!r.is_default, sortOrder: Number(r.sort_order ?? 0),
      }));
      const list = pmRows.length > 0 ? pmRows : DEFAULT_PAYMENT_METHODS;
      setPayMethods(list);
      // Tien kenh tra chi ghi bang the / chuyen khoan — mac dinh la method dau tien trong danh sach do.
      // Tat "Accept credit cards" o Finance thi an het hang the.
      const cardsOn = !finRes.error && finRes.data ? (finRes.data.accept_credit_cards ?? true) : true;
      setAcceptCards(cardsOn);
      const ch = list.filter((m) => m.active && m.displayPms && (cardsOn || m.kind !== "card_brand") && isChannelPayMethod(m));
      if (ch.length > 0) setPayMethod(ch[0].code);
      if (!hotelRes.error && hotelRes.data?.currency) setCurrency(hotelRes.data.currency as string);
      // Supabase chi tra toi da 1000 dong/lan — lay theo trang den khi het.
      let all: ArEntry[] = [];
      let from = 0;
      for (;;) {
        const { data, error } = await supabase.from("ar_entries").select("*").eq("hotel_id", HOTEL_ID).order("created_at", { ascending: false }).range(from, from + 999);
        if (error) { setLoadError(error.message); setLoading(false); return; }
        const rows = data ?? [];
        all = all.concat(rows.map((r) => ({
          id: r.id, reservationId: r.reservation_id, debtorType: r.debtor_type, debtorName: r.debtor_name,
          amount: Number(r.amount), paidAmount: Number(r.paid_amount), status: r.status,
          createdAt: String(r.created_at).slice(0, 10), settledAt: r.settled_at ? String(r.settled_at).slice(0, 10) : undefined,
        })));
        if (rows.length < 1000) break;
        from += 1000;
      }
      setEntries(all);
      const resIds = [...new Set(all.map((e) => e.reservationId))];
      const map = new Map<string, ResInfo>();
      for (let i = 0; i < resIds.length; i += 100) {
        const chunk = resIds.slice(i, i + 100);
        const { data } = await supabase.from("reservations").select("id, guest_name, check_in, check_out, channel_code").in("id", chunk);
        for (const r of data ?? []) map.set(r.id, { guestName: r.guest_name, checkIn: r.check_in, checkOut: r.check_out, channelCode: r.channel_code });
      }
      setResMap(map);
      setLoading(false);
    })();
  }, [HOTEL_ID]);

  const channels = useMemo(() => [...new Set(entries.map((e) => e.debtorName))], [entries]);
  const filtered = entries.filter((e) => (channelFilter === "all" || e.debtorName === channelFilter) && (statusFilter === "all" || e.status === statusFilter));
  const outstanding = entries.filter((e) => e.status === "open").reduce((a, e) => a + (e.amount - e.paidAmount), 0);
  const received = entries.filter((e) => e.status !== "void").reduce((a, e) => a + e.paidAmount, 0);
  const openCount = entries.filter((e) => e.status === "open").length;
  const perChannel = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries) {
      if (e.status !== "open") continue;
      m.set(e.debtorName, (m.get(e.debtorName) ?? 0) + (e.amount - e.paidAmount));
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [entries]);

  async function recordArPayment(entry: ArEntry) {
    const remaining = entry.amount - entry.paidAmount;
    if (payAmount <= 0) return;
    const check = validatePayment(payAmount, remaining);
    if (!check.ok) { showToast(check.error ?? "Có lỗi xảy ra.", "error"); return; }
    const newPaid = entry.paidAmount + payAmount;
    const settled = newPaid >= entry.amount;
    const { error } = await supabase.from("ar_entries").update({
      paid_amount: newPaid, status: settled ? "settled" : "open", settled_at: settled ? new Date().toISOString() : null,
    }).eq("id", entry.id);
    if (error) { showToast("Ghi tiền không thành công: " + error.message, "error"); return; }
    setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, paidAmount: newPaid, status: settled ? "settled" : "open", settledAt: settled ? localToday() : e.settledAt } : e)));
    setPayingId(null);
    setPayAmount(0);
    const info = resMap.get(entry.reservationId);
    showToast(`Đã ghi tiền kênh trả ${formatMoney(payAmount, currency)} (${paymentMethodName(payMethods, payMethod)}) — ${getChannelName(entry.debtorName)}.${settled ? " Khoản nợ đã nhận đủ." : ""}`);
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "ar_payment", entityType: "ar_entry", entityId: entry.id,
      summary: `Kênh trả (sổ phải thu) ${formatMoney(payAmount, currency)} (${paymentMethodName(payMethods, payMethod)}) — ${getChannelName(entry.debtorName)} · đơn ${entry.reservationId}${info ? ` · ${info.guestName}` : ""}`,
      details: { reservationId: entry.reservationId, amount: payAmount, method: payMethod, debtorName: entry.debtorName },
    });
  }

  async function voidEntry(entry: ArEntry) {
    const remaining = entry.amount - entry.paidAmount;
    if (!(await askConfirm(`Hủy khoản nợ ${formatMoney(remaining, currency)} còn lại của ${getChannelName(entry.debtorName)} (đơn ${entry.reservationId})? Phần còn lại coi như không đòi nữa; tiền đã nhận (nếu có) vẫn giữ nguyên.`, "Hủy khoản nợ"))) return;
    const { error } = await supabase.from("ar_entries").update({ status: "void" }).eq("id", entry.id);
    if (error) { showToast("Hủy khoản nợ không thành công: " + error.message, "error"); return; }
    setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, status: "void" } : e)));
    showToast("Đã hủy khoản nợ.", "success");
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "ar_voided", entityType: "ar_entry", entityId: entry.id,
      summary: `Hủy khoản nợ ${formatMoney(remaining, currency)} (${getChannelName(entry.debtorName)}) — đơn ${entry.reservationId}`,
      details: { reservationId: entry.reservationId, amount: remaining, debtorName: entry.debtorName },
    });
  }

  return (
    <div className="mx-auto w-[80%] py-6 text-sm">
      <h1 className="text-xl font-bold text-ink">Sổ phải thu</h1>
      <p className="mt-1 text-muted">Tiền các kênh OTA còn nợ khách sạn — chuyển từ Folio sang khi trả phòng mà kênh chưa trả. Tiền kênh trả sau ghi vào đây, không ghi lại vào Folio nữa.</p>

      {loading ? (
        <p className="mt-4 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Đang tải...</p>
      ) : loadError ? (
        <div className="mt-4 rounded-lg bg-warning-soft px-4 py-3 text-sm">
          <p className="font-semibold text-warning">Chưa đọc được sổ phải thu.</p>
          <p className="mt-1 text-muted">Chạy file SQL 28-receivables.sql trong Supabase SQL Editor trước, rồi tải lại trang.</p>
          <p className="mt-1 text-xs text-muted">{loadError}</p>
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-3 gap-3">
            <div className="cb-card p-4">
              <div className="text-xs text-muted">Các kênh đang nợ</div>
              <div className="mt-1 text-lg font-bold text-danger">{formatMoney(outstanding, currency)}</div>
              <div className="text-xs text-muted">{openCount} khoản chưa nhận đủ</div>
            </div>
            <div className="cb-card p-4">
              <div className="text-xs text-muted">Đã nhận từ các kênh</div>
              <div className="mt-1 text-lg font-bold text-ink">{formatMoney(received, currency)}</div>
              <div className="text-xs text-muted">tiền kênh đã trả cho các khoản nợ</div>
            </div>
            <div className="cb-card p-4">
              <div className="text-xs text-muted">Nợ theo từng kênh</div>
              <div className="mt-1 space-y-1">
                {perChannel.length === 0 ? (
                  <span className="text-xs text-muted">Không còn khoản nợ nào.</span>
                ) : perChannel.map(([ch, amt]) => (
                  <div key={ch} className="flex justify-between gap-2 text-xs">
                    <span className="text-muted">{getChannelName(ch)}</span>
                    <span className="font-semibold text-ink">{formatMoney(amt, currency)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)} className="rounded-lg border border-line px-2 py-2 text-sm outline-none">
              <option value="all">Tất cả kênh</option>
              {channels.map((c) => (
                <option key={c} value={c}>{getChannelName(c)}</option>
              ))}
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-line px-2 py-2 text-sm outline-none">
              <option value="open">Đang nợ</option>
              <option value="settled">Đã nhận đủ</option>
              <option value="void">Đã hủy</option>
              <option value="all">Tất cả trạng thái</option>
            </select>
          </div>

          <div className="cb-card mt-3 overflow-x-auto p-5">
            {filtered.length === 0 ? (
              <p className="rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Chưa có khoản nợ nào.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="pb-2 pr-3 font-medium">Kênh</th>
                    <th className="pb-2 pr-3 font-medium">Đơn</th>
                    <th className="pb-2 pr-3 font-medium">Khách / Ngày ở</th>
                    <th className="pb-2 pr-3 text-right font-medium">Số nợ</th>
                    <th className="pb-2 pr-3 text-right font-medium">Đã trả</th>
                    <th className="pb-2 pr-3 text-right font-medium">Còn nợ</th>
                    <th className="pb-2 pr-3 font-medium">Trạng thái</th>
                    <th className="pb-2 font-medium">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((e) => {
                    const info = resMap.get(e.reservationId);
                    const remaining = e.amount - e.paidAmount;
                    return (
                      <tr key={e.id} className="border-b border-line align-top">
                        <td className="py-2 pr-3 font-medium text-ink">{getChannelName(e.debtorName)}</td>
                        <td className="py-2 pr-3">
                          <Link href={`/${HOTEL_ID}/reservations/${e.reservationId}`} className="text-primary underline">{e.reservationId}</Link>
                          <div className="text-xs text-muted">Chuyển {fmtDate(e.createdAt)}</div>
                        </td>
                        <td className="py-2 pr-3">
                          <div className="text-ink">{info?.guestName ?? "—"}</div>
                          {info && <div className="text-xs text-muted">{fmtDate(info.checkIn)} → {fmtDate(info.checkOut)}</div>}
                        </td>
                        <td className="py-2 pr-3 text-right text-ink">{formatMoney(e.amount, currency)}</td>
                        <td className="py-2 pr-3 text-right text-ink">{formatMoney(e.paidAmount, currency)}</td>
                        <td className={`py-2 pr-3 text-right font-bold ${remaining > 0 ? "text-danger" : "text-success"}`}>{remaining > 0 ? `${formatMoney(remaining, currency)}` : "Đã nhận đủ"}</td>
                        <td className="py-2 pr-3 text-muted">{STATUS_LABELS[e.status]}</td>
                        <td className="py-2">
                          {e.status === "open" && (
                            <div className="flex flex-wrap items-center gap-2">
                              {payingId === e.id ? (
                                <>
                                  <input type="text" inputMode="numeric" value={payAmount ? fmt(payAmount) : ""} onChange={(ev) => setPayAmount(Number(ev.target.value.replace(/\D/g, "")) || 0)} placeholder="Số tiền kênh trả" className="w-28 rounded-lg border border-line px-2 py-2 text-sm outline-none focus:border-primary" />
                                  <select value={payMethod} onChange={(ev) => setPayMethod(ev.target.value)} className="rounded-lg border border-line px-2 py-2 text-sm outline-none">
                                    {payMethods.filter((m) => m.active && m.displayPms && (acceptCards || m.kind !== "card_brand") && isChannelPayMethod(m)).map((m) => (
                                      <option key={m.code} value={m.code}>{m.name}</option>
                                    ))}
                                  </select>
                                  <button onClick={() => recordArPayment(e)} className="cb-btn-primary px-3 py-2 text-sm">Ghi tiền</button>
                                  <button onClick={() => { setPayingId(null); setPayAmount(0); }} className="cb-btn-ghost px-3 py-2 text-sm">Đóng</button>
                                </>
                              ) : (
                                <>
                                  <button onClick={() => { setPayingId(e.id); setPayAmount(remaining); }} className="cb-btn-ghost px-3 py-2 text-sm">Ghi tiền kênh trả</button>
                                  <button onClick={() => voidEntry(e)} className="cb-btn-ghost px-3 py-2 text-sm">Hủy khoản nợ</button>
                                </>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {confirmReq && (
        <ConfirmDialog
          message={confirmReq.message}
          confirmLabel={confirmReq.confirmLabel}
          onConfirm={() => { const r = confirmReq.resolve; setConfirmReq(null); r(true); }}
          onCancel={() => { const r = confirmReq.resolve; setConfirmReq(null); r(false); }}
        />
      )}
    </div>
  );
}
