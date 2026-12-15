"use client";
// CASE40FIX3-20261215 — AR khach bo di theo tung Folio; tong da thu/xoa no; mac dinh thu dung so con lai.

// CASE39FIX3-20261215 — no khach tai quay chan tuyet doi tra phong, khong ngoai le AR; tien phong kenh thu ho khong chan, phat sinh tai quay van chan.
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
import { useCurrentRole } from "@/lib/current-role";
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
  void: "Đã xoá nợ",
};

export default function ReceivablesPage() {
  const params = useParams();
  const { showToast } = useToast();
  const role = useCurrentRole();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const [entries, setEntries] = useState<ArEntry[]>([]);
  const [resMap, setResMap] = useState<Map<string, ResInfo>>(new Map());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [channelFilter, setChannelFilter] = useState("all");
  const [debtorFilter, setDebtorFilter] = useState("all"); // CASE40FIX2-20261215
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [decisionId, setDecisionId] = useState<string | null>(null); // CASE40FIX2-20261215
  const [decision, setDecision] = useState("guest_still_liable");
  const [decisionNote, setDecisionNote] = useState("");
  const [voidReason, setVoidReason] = useState("");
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
          reason: r.reason ?? undefined, leftAt: r.left_at ?? undefined,
          shiftName: r.shift_name ?? undefined, responsibleStaff: r.responsible_staff ?? undefined,
          handoverTo: r.handover_to ?? undefined, evidenceNote: r.evidence_note ?? undefined,
          collectionOwner: r.collection_owner ?? undefined, collectionDeadline: r.collection_deadline ?? undefined,
          compensationDecision: r.compensation_decision ?? undefined, compensationNote: r.compensation_note ?? undefined,
          folioId: r.folio_id ?? undefined, folioName: r.folio_name ?? undefined, writeoffReason: r.writeoff_reason ?? undefined, // CASE40FIX3-20261215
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
  const filtered = entries.filter((e) => (debtorFilter === "all" || e.debtorType === debtorFilter) && (channelFilter === "all" || e.debtorName === channelFilter) && (statusFilter === "all" || e.status === statusFilter));
  const outstanding = entries.filter((e) => e.status === "open").reduce((a, e) => a + (e.amount - e.paidAmount), 0);
  const received = entries.reduce((a, e) => a + e.paidAmount, 0); // CASE40FIX3-20261215: tien da thu van tinh sau khi xoa phan con lai
  const writtenOff = entries.filter((e) => e.status === "void").reduce((a, e) => a + Math.max(0, e.amount - e.paidAmount), 0);
  const debtorLabel = (e: ArEntry) => e.debtorType === "guest" ? `${e.debtorName}${e.folioName ? ` · ${e.folioName}` : ""} (khách bỏ đi)` : getChannelName(e.debtorName);
  const openCount = entries.filter((e) => e.status === "open").length;
  const guestOutstanding = entries.filter((e) => e.status === "open" && e.debtorType === "guest").reduce((a, e) => a + e.amount - e.paidAmount, 0);
  const channelOutstanding = entries.filter((e) => e.status === "open" && e.debtorType !== "guest").reduce((a, e) => a + e.amount - e.paidAmount, 0);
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
    if (payMethod === "direct_bill") { showToast("“Công nợ” không phải tiền đã thu — chọn hình thức thu thật.", "error"); return; }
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
    showToast(`Đã ghi tiền trả ${formatMoney(payAmount, currency)} (${paymentMethodName(payMethods, payMethod)}) — ${debtorLabel(entry)}.${settled ? " Khoản nợ đã nhận đủ." : ""}`); // CASE40FIX3-20261215
    const log = await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "ar_payment", entityType: "ar_entry", entityId: entry.id,
      summary: `Thu phải thu ${formatMoney(payAmount, currency)} (${paymentMethodName(payMethods, payMethod)}) — ${entry.debtorType === "guest" ? entry.debtorName : getChannelName(entry.debtorName)} · đơn ${entry.reservationId}${info ? ` · ${info.guestName}` : ""}`,
      details: { reservationId: entry.reservationId, amount: payAmount, method: payMethod, debtorType: entry.debtorType, debtorName: entry.debtorName },
    });
    if (!log.ok) {
      await supabase.from("ar_entries").update({ paid_amount: entry.paidAmount, status: entry.status, settled_at: entry.settledAt ?? null }).eq("id", entry.id);
      setEntries((prev) => prev.map((e) => (e.id === entry.id ? entry : e)));
      showToast("Không ghi được nhật ký thu phải thu nên đã hoàn tác khoản thu.", "error");
    }
  }

  async function saveCompensationDecision(entry: ArEntry) {
    if (role !== "admin") { showToast("Chỉ admin/quản lí mới quyết định bồi thường.", "error"); return; }
    const note = decisionNote.trim();
    if (!note) { showToast("Nhập căn cứ quyết định bồi thường.", "error"); return; }
    const previous = { compensation_decision: entry.compensationDecision ?? "pending_manager_decision", compensation_note: entry.compensationNote ?? null };
    const { error } = await supabase.from("ar_entries").update({ compensation_decision: decision, compensation_note: note }).eq("id", entry.id);
    if (error) { showToast("Chưa lưu được quyết định: " + error.message + " — chạy SQL CASE40FIX2 trước.", "error"); return; }
    setEntries((prev) => prev.map((e) => e.id === entry.id ? { ...e, compensationDecision: decision, compensationNote: note } : e));
    setDecisionId(null); setDecisionNote("");
    const labels: Record<string, string> = { guest_still_liable: "Khách vẫn chịu trách nhiệm trả", staff_compensates: "Nhân viên bù theo quyết định quản lí", hotel_absorbs: "Khách sạn chịu khoản nợ", pending_manager_decision: "Chờ quản lí quyết định" };
    const log = await writeAuditLog({ hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "ar_compensation_decision", entityType: "ar_entry", entityId: entry.id,
      summary: `Quyết định nợ khách bỏ đi: ${labels[decision] ?? decision} — ${entry.debtorName} · đơn ${entry.reservationId} · ${note}`,
      details: { reservationId: entry.reservationId, decision, note, automaticDeduction: false } });
    if (!log.ok) {
      await supabase.from("ar_entries").update(previous).eq("id", entry.id);
      setEntries((prev) => prev.map((e) => e.id === entry.id ? entry : e));
      showToast("Không ghi được nhật ký quyết định nên đã hoàn tác.", "error"); return;
    }
    showToast("Đã ghi quyết định quản lí. Hệ thống không tự trừ lương nhân viên.", "success");
  }

  async function voidEntry(entry: ArEntry) {
    if (role !== "admin") { showToast("Chỉ admin mới được xoá nợ phải thu.", "error"); return; }
    const reason = voidReason.trim();
    if (!reason) { showToast("Nhập lý do xoá nợ.", "error"); return; }
    const remaining = entry.amount - entry.paidAmount;
    if (entry.debtorType === "guest" && (!entry.compensationDecision || entry.compensationDecision === "pending_manager_decision" || entry.compensationDecision === "guest_still_liable")) { showToast("Chưa xoá nợ: quản lí phải quyết định nhân viên bù hoặc khách sạn chịu trước.", "error"); return; }
    if (!(await askConfirm(`Admin xoá nợ ${formatMoney(remaining, currency)} còn lại của ${entry.debtorType === "guest" ? entry.debtorName : getChannelName(entry.debtorName)} (đơn ${entry.reservationId})? Lý do: ${reason}. Phần còn lại coi như không đòi nữa; tiền đã nhận (nếu có) vẫn giữ nguyên.`, "Xoá nợ"))) return;
    const { error } = await supabase.from("ar_entries").update({ status: "void", writeoff_reason: reason }).eq("id", entry.id);
    if (error) { showToast("Hủy khoản nợ không thành công: " + error.message, "error"); return; }
    setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, status: "void", writeoffReason: reason } : e)));
    setVoidingId(null); setVoidReason("");
    showToast("Đã xoá nợ.", "success");
    const log = await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID, action: "ar_voided", entityType: "ar_entry", entityId: entry.id,
      summary: `Admin xoá nợ ${formatMoney(remaining, currency)} (${entry.debtorType === "guest" ? entry.debtorName : getChannelName(entry.debtorName)}) — đơn ${entry.reservationId} · ${reason}`,
      details: { reservationId: entry.reservationId, amount: remaining, debtorType: entry.debtorType, debtorName: entry.debtorName, reason },
    });
    if (!log.ok) {
      await supabase.from("ar_entries").update({ status: entry.status, writeoff_reason: null }).eq("id", entry.id);
      setEntries((prev) => prev.map((e) => (e.id === entry.id ? entry : e)));
      showToast("Không ghi được nhật ký xoá nợ nên đã hoàn tác.", "error");
    }
  }

  return (
    <div className="mx-auto w-[80%] py-6 text-sm">
      <h1 className="text-xl font-bold text-ink">Sổ phải thu</h1>
      <p className="mt-1 text-muted">Sổ này ghi nợ kênh OTA và nợ khách bỏ đi đã được admin xác nhận. Khách còn ở vẫn phải trả đủ mới trả phòng; không chuyển nợ khách sang đây để lách trả phòng.</p>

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
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="cb-card p-4">
              <div className="text-xs text-muted">Đang phải thu</div>
              <div className="mt-1 text-lg font-bold text-danger">{formatMoney(outstanding, currency)}</div>
              <div className="text-xs text-muted">{openCount} khoản chưa nhận đủ · khách bỏ đi {formatMoney(guestOutstanding, currency)} · kênh {formatMoney(channelOutstanding, currency)}</div>
            </div>
            <div className="cb-card p-4">
              <div className="text-xs text-muted">Đã nhận</div>
              <div className="mt-1 text-lg font-bold text-ink">{formatMoney(received, currency)}</div>
              <div className="text-xs text-muted">tiền kênh/khách đã trả cho các khoản nợ, kể cả khoản sau đó xoá phần còn lại</div>
            </div>
            <div className="cb-card p-4">
              <div className="text-xs text-muted">Đã xoá nợ</div>
              <div className="mt-1 text-lg font-bold text-ink">{formatMoney(writtenOff, currency)}</div>
              <div className="text-xs text-muted">phần còn lại admin đã xoá, không tính là tiền đã thu</div>
            </div>
            <div className="cb-card p-4">
              <div className="text-xs text-muted">Nợ theo bên nợ</div>
              <div className="mt-1 space-y-1">
                {perChannel.length === 0 ? (
                  <span className="text-xs text-muted">Không còn khoản nợ nào.</span>
                ) : perChannel.map(([ch, amt]) => (
                  <div key={ch} className="flex justify-between gap-2 text-xs">
                    <span className="text-muted">{(() => { const found = entries.find((e) => e.debtorName === ch); return found ? debtorLabel(found) : ch; })()}</span>
                    <span className="font-semibold text-ink">{formatMoney(amt, currency)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <select value={debtorFilter} onChange={(e) => setDebtorFilter(e.target.value)} className="rounded-lg border border-line px-2 py-2 text-sm outline-none">
              <option value="all">Tất cả loại nợ</option>
              <option value="guest">Khách bỏ đi</option>
              <option value="channel">Kênh OTA</option>
            </select>
            <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)} className="rounded-lg border border-line px-2 py-2 text-sm outline-none">
              <option value="all">Tất cả bên nợ</option>
              {channels.map((c) => (
                <option key={c} value={c}>{entries.find((e) => e.debtorName === c)?.debtorType === "guest" ? c : getChannelName(c)}</option>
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
                    <th className="pb-2 pr-3 font-medium">Bên nợ</th>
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
                        <td className="py-2 pr-3 font-medium text-ink">{debtorLabel(e)}</td>
                        <td className="py-2 pr-3">
                          <Link href={`/${HOTEL_ID}/reservations/${e.reservationId}`} className="text-primary underline">{e.reservationId}</Link>
                          <div className="text-xs text-muted">Chuyển {fmtDate(e.createdAt)}{e.debtorType === "guest" ? " · khách bỏ đi" : " · kênh"}</div>
                          {e.leftAt && <div className="text-xs text-muted">Rời phòng {String(e.leftAt).slice(0, 16).replace("T", " ")}</div>}
                          {e.reason && <div className="text-xs text-muted">{e.reason}</div>}
                          {e.debtorType === "guest" && <div className="mt-1 space-y-0.5 text-xs text-muted">
                            <div>Ca trực: {e.shiftName || "chưa ghi"} · Phụ trách: {e.responsibleStaff || "chưa ghi"} · Bàn giao: {e.handoverTo || "chưa ghi"}</div>
                            <div>Bằng chứng: {e.evidenceNote || "chưa ghi"}</div>
                            <div>Theo dõi thu: {e.collectionOwner || "chưa ghi"} · Hạn: {e.collectionDeadline ? fmtDate(e.collectionDeadline) : "chưa ghi"}{e.status === "open" && e.collectionDeadline && e.collectionDeadline < localToday() ? " · QUÁ HẠN" : ""}</div>
                            <div>Quyết định bồi thường: {e.compensationDecision === "staff_compensates" ? "Nhân viên bù theo quyết định quản lí" : e.compensationDecision === "hotel_absorbs" ? "Khách sạn chịu" : e.compensationDecision === "guest_still_liable" ? "Khách vẫn chịu trách nhiệm trả" : "Chờ quản lí quyết định — không tự trừ lương"}{e.compensationNote ? ` · ${e.compensationNote}` : ""}</div>
                          </div>}
                        </td>
                        <td className="py-2 pr-3">
                          <div className="text-ink">{info?.guestName ?? "—"}</div>
                          {info && <div className="text-xs text-muted">{fmtDate(info.checkIn)} → {fmtDate(info.checkOut)}</div>}
                        </td>
                        <td className="py-2 pr-3 text-right text-ink">{formatMoney(e.amount, currency)}</td>
                        <td className="py-2 pr-3 text-right text-ink">{formatMoney(e.paidAmount, currency)}</td>
                        <td className={`py-2 pr-3 text-right font-bold ${e.status === "open" && remaining > 0 ? "text-danger" : "text-success"}`}>{e.status === "void" ? `Đã xoá ${formatMoney(remaining, currency)}` : remaining > 0 ? formatMoney(remaining, currency) : "Đã nhận đủ"}</td>
                        <td className="py-2 pr-3 text-muted">{STATUS_LABELS[e.status]}</td>
                        <td className="py-2">
                          {e.status === "open" && (
                            <div className="flex flex-wrap items-center gap-2">
                              {payingId === e.id ? (
                                <>
                                  <input type="text" inputMode="numeric" value={payAmount ? fmt(payAmount) : ""} onChange={(ev) => setPayAmount(Number(ev.target.value.replace(/\D/g, "")) || 0)} placeholder="Số tiền trả" className="w-28 rounded-lg border border-line px-2 py-2 text-sm outline-none focus:border-primary" />
                                  <select value={payMethod} onChange={(ev) => setPayMethod(ev.target.value)} className="rounded-lg border border-line px-2 py-2 text-sm outline-none">
                                    {payMethods.filter((m) => m.code !== "direct_bill" && m.name.trim().toLowerCase() !== "công nợ" && m.active && m.displayPms && (acceptCards || m.kind !== "card_brand") && (e.debtorType === "guest" || isChannelPayMethod(m))).map((m) => (
                                      <option key={m.code} value={m.code}>{m.name}</option>
                                    ))}
                                  </select>
                                  <button onClick={() => recordArPayment(e)} className="cb-btn-primary px-3 py-2 text-sm">Ghi tiền</button>
                                  <button onClick={() => { setPayingId(null); setPayAmount(0); }} className="cb-btn-ghost px-3 py-2 text-sm">Đóng</button>
                                </>
                              ) : (
                                <>
                                  <button onClick={() => { setPayingId(e.id); setPayAmount(Math.max(0, e.amount - e.paidAmount)); const methods = payMethods.filter((m) => m.code !== "direct_bill" && m.active && m.displayPms && (acceptCards || m.kind !== "card_brand")); const preferred = e.debtorType === "guest" ? (methods.find((m) => m.code === "cash") ?? methods[0]) : methods.find((m) => isChannelPayMethod(m)); if (preferred) setPayMethod(preferred.code); }} className="cb-btn-ghost px-3 py-2 text-sm">{e.debtorType === "guest" ? "Ghi tiền khách trả nợ" : "Ghi tiền kênh trả"}</button>
                                  {e.debtorType === "guest" && (decisionId === e.id ? (<>
                                    <select value={decision} onChange={(ev) => setDecision(ev.target.value)} className="rounded-lg border border-line px-2 py-2 text-sm outline-none">
                                      <option value="guest_still_liable">Khách vẫn chịu trách nhiệm trả</option>
                                      <option value="staff_compensates">Nhân viên bù theo quyết định quản lí</option>
                                      <option value="hotel_absorbs">Khách sạn chịu khoản nợ</option>
                                    </select>
                                    <input value={decisionNote} onChange={(ev) => setDecisionNote(ev.target.value)} placeholder="Căn cứ quyết định" className="w-44 rounded-lg border border-line px-2 py-2 text-sm outline-none focus:border-primary" />
                                    <button onClick={() => void saveCompensationDecision(e)} disabled={role !== "admin" || !decisionNote.trim()} className="cb-btn-primary px-3 py-2 text-sm disabled:opacity-50">Lưu quyết định</button>
                                    <button onClick={() => { setDecisionId(null); setDecisionNote(""); }} className="cb-btn-ghost px-3 py-2 text-sm">Đóng</button>
                                  </>) : <button onClick={() => { setDecisionId(e.id); setDecision(e.compensationDecision && e.compensationDecision !== "pending_manager_decision" ? e.compensationDecision : "guest_still_liable"); setDecisionNote(e.compensationNote ?? ""); }} disabled={role !== "admin"} title={role !== "admin" ? "Chỉ admin/quản lí mới quyết định" : undefined} className="cb-btn-ghost px-3 py-2 text-sm disabled:opacity-50">Quyết định bồi thường</button>)}
                                  {voidingId === e.id ? (<>
                                  <input value={voidReason} onChange={(ev) => setVoidReason(ev.target.value)} placeholder="Lý do xoá nợ" className="w-44 rounded-lg border border-line px-2 py-2 text-sm outline-none focus:border-primary" />
                                  <button onClick={() => voidEntry(e)} disabled={!voidReason.trim()} className="rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Admin xoá nợ</button>
                                  <button onClick={() => { setVoidingId(null); setVoidReason(""); }} className="cb-btn-ghost px-3 py-2 text-sm">Đóng</button>
                                </>) : (
                                  <button onClick={() => { setVoidingId(e.id); setVoidReason(""); }} disabled={role !== "admin"} title={role !== "admin" ? "Chỉ admin mới được xoá nợ" : undefined} className="cb-btn-ghost px-3 py-2 text-sm disabled:opacity-50">Xoá nợ</button>
                                )}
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
