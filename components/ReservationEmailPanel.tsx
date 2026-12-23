"use client";
// AUDIT1256-20261223 — Gui/gui lai email khach can email.send; khong co quyen thi chi xem nhat ky.
// FOLIOFIX4-20261216 — gui lai thu cong luon tao dong nhat ky moi; Folio dung dung Folio da chon.
// EMAIL5FIX-20261216 — Cloudbeds: ACTIONS Email + Email Messages; mau lay tu Cai dat email.
import { Fragment, useCallback, useEffect, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { emailApi, emailAttachmentLabel, emailKindLabel, emailStatusLabel, type EmailMessage } from "@/lib/email-client";
import { useToast } from "@/components/Toast";

export type EmailComposeMode = "folio" | "custom" | "invoice" | "confirmation";
type CommonProps = { hotelId: string; reservationId: string; guestName: string; guestEmail?: string; latestInvoiceId?: string; latestInvoiceNumber?: string };
const fmtTime = (iso?: string | null) => iso ? new Date(iso).toLocaleString("vi-VN") : "";

export function EmailComposeModal(props: CommonProps & { mode: EmailComposeMode | null; folioSummary: string; folioId?: string; folioName?: string; folioTotal?: number; folioPaid?: number; folioBalance?: number; onClose: () => void; onSent: () => void }) { // FOLIOFIX4-20261216
  const { showToast } = useToast();
  const canSendEmail = useHotelPermissions(props.hotelId).can("email.send");
  const [recipient, setRecipient] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [attachInvoice, setAttachInvoice] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!props.mode) return;
    setRecipient(props.guestEmail ?? "");
    setAttachInvoice(props.mode === "invoice" && !!props.latestInvoiceId);
    // Lay tieu de/noi dung mau admin da tuy chinh; bien con lai may chu thay khi gui.
    void emailApi({ action: "status", hotelId: props.hotelId }).then((result) => {
      const st = result.settings;
      if (!st || !props.mode) return;
      const hotelName = result.hotel?.name ?? "";
      const money = (n?: number) => n == null ? "" : n.toLocaleString("vi-VN");
      const fill = (text: string) => text
        .split("{{guest_name}}").join(props.guestName)
        .split("{{hotel_name}}").join(hotelName)
        .split("{{booking_code}}").join(props.reservationId)
        .split("{{reservation_id}}").join(props.reservationId)
        .split("{{invoice_number}}").join(props.latestInvoiceNumber ?? "")
        .split("{{folio_name}}").join(props.folioName ?? "")
        .split("{{folio_total}}").join(money(props.folioTotal))
        .split("{{folio_paid}}").join(money(props.folioPaid))
        .split("{{folio_balance}}").join(money(props.folioBalance))
        .split("{{total}}").join(props.mode === "folio" ? money(props.folioTotal) : "{{total}}")
        .split("{{paid_amount}}").join(props.mode === "folio" ? money(props.folioPaid) : "{{paid_amount}}")
        .split("{{balance}}").join(props.mode === "folio" ? money(props.folioBalance) : "{{balance}}")
        .split("{{folio_summary}}").join(props.folioSummary);
      if (props.mode === "folio") { setSubject(fill(st.folioSubject)); setBody(fill(st.folioBody)); }
      else if (props.mode === "invoice") { setSubject(fill(st.invoiceSubject)); setBody(fill(st.invoiceBody)); }
      else if (props.mode === "confirmation") { setSubject(fill(st.confirmationSubject)); setBody(fill(st.confirmationBody)); }
      else { setSubject(fill(st.customSubject)); setBody(fill(st.customBody)); }
    });
    if (props.mode === "folio") {
      setSubject(`Folio đơn ${props.reservationId}`);
      setBody(`Kính chào ${props.guestName},\n\nKhách sạn gửi quý khách thông tin Folio của đơn ${props.reservationId}:\n\n${props.folioSummary}\n\nNếu thông tin chưa đúng, vui lòng liên hệ lễ tân để được hỗ trợ.`);
    } else if (props.mode === "invoice") {
      setSubject(`Hoá đơn ${props.latestInvoiceNumber ?? ""} — đơn ${props.reservationId}`.trim());
      setBody(`Kính chào ${props.guestName},\n\nKhách sạn gửi quý khách hoá đơn ${props.latestInvoiceNumber ?? ""} cho đơn ${props.reservationId}. File PDF hoá đơn được đính kèm email này.\n\nNếu thông tin chưa đúng, vui lòng liên hệ lễ tân để được hỗ trợ.`);
    } else if (props.mode === "confirmation") {
      setSubject(`Xác nhận đặt phòng ${props.reservationId}`);
      setBody(`Kính chào ${props.guestName},\n\nKhách sạn xác nhận đơn đặt phòng ${props.reservationId} của quý khách.\n\n${props.folioSummary}\n\nNếu thông tin chưa đúng, vui lòng liên hệ lễ tân để được hỗ trợ.`);
    } else {
      setSubject(`Thông tin đơn ${props.reservationId}`);
      setBody(`Kính chào ${props.guestName},\n\n`);
    }
  }, [props.mode, props.hotelId, props.guestEmail, props.guestName, props.reservationId, props.latestInvoiceId, props.latestInvoiceNumber, props.folioSummary, props.folioName, props.folioTotal, props.folioPaid, props.folioBalance]);
  if (!props.mode) return null;
  const title = props.mode === "folio" ? "Email Folio" : props.mode === "invoice" ? "Email Invoice" : props.mode === "confirmation" ? "Email Confirmation" : "Compose Message";
  const recipientOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient.trim());
  const canSend = canSendEmail && recipientOk && !!subject.trim() && !!body.trim() && !(props.mode === "invoice" && !props.latestInvoiceId);
  async function send() {
    if (!canSendEmail) { showToast("Vai của bạn không có quyền gửi email cho khách.", "error"); return; }
    if (!canSend) { showToast("Điền đúng email người nhận, tiêu đề và nội dung trước khi gửi.", "error"); return; }
    setBusy(true);
    const action = props.mode === "invoice" ? "invoice" : props.mode === "confirmation" ? "confirmation" : "compose";
    const result = await emailApi({ action, hotelId: props.hotelId, reservationId: props.reservationId, recipient: recipient.trim(), subject: subject.trim(), body: body.trim(), kind: props.mode === "folio" ? "folio" : "custom", invoiceId: props.mode === "invoice" || attachInvoice ? props.latestInvoiceId : undefined, attachInvoiceId: props.mode !== "invoice" && attachInvoice ? props.latestInvoiceId : undefined, force: true, manual: true, folioId: props.folioId, folioName: props.folioName, folioSummary: props.folioSummary, folioTotal: props.folioTotal, folioPaid: props.folioPaid, folioBalance: props.folioBalance }); // FOLIOFIX4-20261216
    setBusy(false);
    if (!result.ok) { showToast(result.error ?? "Gửi email không thành công.", "error"); props.onSent(); return; }
    showToast(result.skipped ? "Mẫu email đang tắt nên hệ thống không gửi; lần thử đã ghi trong Email Messages." : "Đã gửi email tới khách.", result.skipped ? "error" : "success");
    props.onSent(); props.onClose();
  }
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-transparent p-4" onClick={props.onClose}>
      <div className="w-full max-w-2xl rounded-2xl border border-line bg-surface p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div><div className="text-lg font-bold text-ink">{title}</div><div className="mt-0.5 text-sm text-muted">{props.guestName} · Đơn {props.reservationId}</div></div>
          <button onClick={props.onClose} className="rounded-lg px-2 py-1 text-xl text-muted transition hover:bg-surface-muted hover:text-ink active:scale-95" aria-label="Đóng">✕</button>
        </div>
        <div className="mt-4 space-y-3 text-sm">
          <label className="block font-medium text-ink">To<input disabled={!canSendEmail} value={recipient} onChange={(e) => setRecipient(e.target.value)} type="email" placeholder="email@khach.com" className="mt-1 w-full rounded-lg border border-line px-3 py-2 font-normal text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20" />{recipient.trim() !== "" && !recipientOk && <span className="mt-1 block text-xs font-normal text-danger">Email người nhận chưa đúng định dạng.</span>}{recipient.trim() === "" && <span className="mt-1 block text-xs font-normal text-warning">Nhập email người nhận trước khi gửi.</span>}</label>
          <label className="block font-medium text-ink">Subject<input disabled={!canSendEmail} value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-1 w-full rounded-lg border border-line px-3 py-2 font-normal text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20" /></label>
          <label className="block font-medium text-ink">Message<textarea disabled={!canSendEmail} value={body} onChange={(e) => setBody(e.target.value)} rows={10} className="mt-1 w-full rounded-lg border border-line px-3 py-2 font-normal text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20" /></label>
          <p className="text-xs text-muted">Layout, logo và màu lấy từ Cài đặt → Email khách hàng. Biến {"{{hotel_name}}"}, {"{{check_in}}"}, {"{{check_out}}"}, {"{{room_type}}"}, {"{{total}}"}, {"{{balance}}"} sẽ tự thay khi gửi. Gửi tay luôn gửi bản mới và ghi một dòng nhật ký mới.</p>
          {props.mode !== "invoice" && props.mode !== "confirmation" && props.latestInvoiceId && (
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 transition hover:bg-surface-muted active:scale-[0.99]">
              <input disabled={!canSendEmail} type="checkbox" checked={attachInvoice} onChange={(e) => setAttachInvoice(e.target.checked)} className="h-4 w-4" /><span>Đính kèm hoá đơn PDF {props.latestInvoiceNumber}</span>
            </label>
          )}
          {props.mode === "invoice" && !props.latestInvoiceId && <p className="rounded-lg bg-warning-soft px-3 py-2 text-warning">Đơn chưa có hoá đơn. Tạo hoá đơn trước rồi mới gửi email.</p>}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={props.onClose} disabled={busy} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">Cancel</button>
          <button onClick={() => void send()} disabled={busy || !canSend} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">{busy ? "Đang gửi..." : "Send Email"}</button>
        </div>
      </div>
    </div>
  );
}

export function EmailMessagesTab(props: CommonProps & { refreshKey: number; onCompose: (mode: EmailComposeMode) => void }) {
  const { showToast } = useToast();
  const canSendEmail = useHotelPermissions(props.hotelId).can("email.send");
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [busy, setBusy] = useState("");
  const [loadError, setLoadError] = useState("");
  const [openId, setOpenId] = useState("");
  const load = useCallback(async () => {
    const result = await emailApi({ action: "logs", hotelId: props.hotelId, reservationId: props.reservationId });
    if (!result.ok) { setLoadError(result.error ?? "Chưa đọc được nhật ký email."); return; }
    setLoadError(""); setMessages(result.messages ?? []);
  }, [props.hotelId, props.reservationId]);
  useEffect(() => { void load(); }, [load, props.refreshKey]);
  async function retry(messageId: string) {
    if (!canSendEmail) { showToast("Vai của bạn không có quyền gửi email cho khách.", "error"); return; }
    setBusy(messageId);
    const result = await emailApi({ action: "retry", hotelId: props.hotelId, reservationId: props.reservationId, messageId });
    setBusy("");
    showToast(result.ok ? "Đã gửi lại email thành công." : result.error ?? "Gửi lại email không thành công.", result.ok ? "success" : "error");
    void load();
  }
  return (
    <div className="cb-card mt-4 p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><div className="text-base font-bold text-ink">Email Messages</div><p className="mt-0.5 text-xs text-muted">{props.guestEmail ? `Email khách: ${props.guestEmail}` : "Đơn chưa có email khách — bổ sung ở Guest Details hoặc nhập người nhận khi soạn email."}</p></div>
        <div className="flex flex-wrap gap-2">
          <button disabled={!canSendEmail} onClick={() => props.onCompose("folio")} className="cb-btn-ghost px-3 py-1.5 text-xs">Email Folio</button>
          <button disabled={!canSendEmail} onClick={() => props.onCompose("custom")} className="cb-btn-primary px-3 py-1.5 text-xs">Compose Message</button>
          <button onClick={() => void load()} disabled={busy !== ""} className="cb-btn-ghost px-3 py-1.5 text-xs disabled:opacity-50">Tải lại</button>
        </div>
      </div>
      {loadError && <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">{loadError}</p>}
      {messages.length === 0 && !loadError ? <p className="mt-3 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Chưa có email nào cho đơn này.</p> : (
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[880px] text-left text-sm">
          <thead><tr className="border-b border-line text-xs uppercase tracking-wide text-muted"><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Recipient</th><th className="py-2 pr-3">Subject</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Action</th></tr></thead>
          <tbody>{messages.map((m) => (
            <Fragment key={m.id}>
              <tr className="border-b border-line align-top transition hover:bg-surface-muted">
                <td className="whitespace-nowrap py-2.5 pr-3 text-muted">{fmtTime(m.sentAt ?? m.createdAt)}</td>
                <td className="whitespace-nowrap py-2.5 pr-3 font-medium text-ink">{emailKindLabel(m.kind)}</td>
                <td className="break-all py-2.5 pr-3 text-muted">{m.recipient}</td>
                <td className="py-2.5 pr-3 text-ink">{m.subject}{!!m.attachments?.length && <div className="mt-1 text-xs text-muted">Đính kèm: {m.attachments.map(emailAttachmentLabel).join(", ")}</div>}{m.error && <div className="mt-1 max-w-md break-words text-xs leading-relaxed text-danger">{m.error}</div>}</td>
                <td className="whitespace-nowrap py-2.5 pr-3"><span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${m.status === "sent" ? "bg-success-soft text-success" : m.status === "failed" ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning"}`}>{emailStatusLabel(m.status)}</span></td>
                <td className="whitespace-nowrap py-2.5 text-right">
                  {m.body && <button onClick={() => setOpenId(openId === m.id ? "" : m.id)} className="mr-3 text-primary underline transition hover:brightness-90 active:scale-95">{openId === m.id ? "Ẩn nội dung" : "Xem nội dung"}</button>}
                  {m.status === "failed" && <button onClick={() => void retry(m.id)} disabled={!canSendEmail || (busy !== "")} className="text-primary underline transition hover:brightness-90 active:scale-95 disabled:opacity-50">{busy === m.id ? "Đang gửi..." : "Gửi lại"}</button>}
                </td>
              </tr>
              {openId === m.id && m.body && <tr className="border-b border-line bg-surface-muted"><td colSpan={6} className="px-3 py-3 text-muted">{!!m.attachments?.length && <div className="mb-2 font-medium text-ink">File đính kèm: {m.attachments.map(emailAttachmentLabel).join(", ")}</div>}<div className="whitespace-pre-wrap">{m.body}</div></td></tr>}
            </Fragment>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}
export default EmailMessagesTab;
