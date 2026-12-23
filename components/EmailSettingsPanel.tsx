"use client";
// AUDIT1257-20261223 — Mau email cua toa: email.settings; SMTP/danh tinh gui/test: chi Admin (email.smtp).
// AUDIT1256-20261223 — Sua mau/thiet lap email can email.settings; gui test/gui lai can email.send.
// EMAIL5FIX3-20261216 — preview xac nhan mobile khong tran mep phai.
// EMAIL5FIX2-20261216 — preview dien thoai khong cat mep phai (bo le mac dinh cua iframe).
// EMAIL5FIX-20261216 — xac nhan CityHouse Booking + custom layout/HTML, preview, test.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { emailApi, emailAttachmentLabel, emailKindLabel, emailStatusLabel, type EmailMessage, type EmailSettings } from "@/lib/email-client";
import {
  EMAIL_TEMPLATE_KEYS, EMAIL_VARIABLES, defaultEmailLayout, emailTemplateLabel,
  renderEmailContent, renderEmailVariables, sampleEmailValues, validateEmailHtml,
  type EmailLayout, type EmailTemplateKey,
} from "@/lib/email-layout";
import { useToast } from "@/components/Toast";

const inputCls = "mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";
const labelCls = "block text-sm font-medium text-ink";
const fmtTime = (iso?: string | null) => iso ? new Date(iso).toLocaleString("vi-VN") : "";

const SUBJECT_KEY = { confirmation: "confirmationSubject", invoice: "invoiceSubject", folio: "folioSubject", custom: "customSubject" } as const;
const BODY_KEY = { confirmation: "confirmationBody", invoice: "invoiceBody", folio: "folioBody", custom: "customBody" } as const;
const DEFAULT_SUBJECT: Record<EmailTemplateKey, string> = {
  confirmation: "Xác nhận đặt phòng {{booking_code}} tại {{hotel_name}}",
  invoice: "Hoá đơn {{invoice_number}} — {{hotel_name}}",
  folio: "Folio đơn {{booking_code}} — {{hotel_name}}",
  custom: "Thông tin đơn {{booking_code}} — {{hotel_name}}",
};
const DEFAULT_BODY: Record<EmailTemplateKey, string> = {
  confirmation: "Nếu thông tin chưa đúng, vui lòng liên hệ cơ sở hoặc bộ phận hỗ trợ đặt phòng để được hỗ trợ.",
  invoice: "Kính chào {{guest_name}},\n\n{{hotel_name}} gửi quý khách hoá đơn {{invoice_number}} cho đơn {{booking_code}}. File PDF hoá đơn được đính kèm email này.",
  folio: "Kính chào {{guest_name}},\n\n{{hotel_name}} gửi quý khách thông tin Folio của đơn {{booking_code}}:\n\n{{folio_summary}}\n\nNếu thông tin chưa đúng, vui lòng liên hệ lễ tân để được hỗ trợ.",
  custom: "Kính chào {{guest_name}},\n\n",
};

type HotelInfo = { name: string; logoUrl: string; address: string; phone: string; email: string; websiteUrl: string; timezone?: string; checkInTime?: string; checkOutTime?: string };

export default function EmailSettingsPanel({ hotelId }: { hotelId: string }) {
  const { showToast } = useToast();
  const perms = useHotelPermissions(hotelId);
  const canEdit = perms.can("email.settings");
  const canSend = perms.can("email.send");
  const canSmtp = perms.can("email.smtp"); // AUDIT1257: chi Admin toan he
  const [settings, setSettings] = useState<EmailSettings | null>(null);
  const [hotel, setHotel] = useState<HotelInfo | null>(null);
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [smtp, setSmtp] = useState<{ configured: boolean; host: string; port: number; from: string; missing: string[] } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [templateKey, setTemplateKey] = useState<EmailTemplateKey>("confirmation");
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [resetArmed, setResetArmed] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const htmlRef = useRef<HTMLTextAreaElement | null>(null);

  const load = useCallback(async () => {
    if (!hotelId) return;
    const result = await emailApi({ action: "status", hotelId });
    if (!result.ok) { setError(result.error ?? "Chưa đọc được cài đặt email."); return; }
    setError("");
    if (result.settings) setSettings(result.settings);
    if (result.hotel) setHotel(result.hotel);
    if (result.smtp) setSmtp(result.smtp);
    setMessages(result.messages ?? []);
  }, [hotelId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setResetArmed(false); }, [templateKey]);

  const layout: EmailLayout | null = settings ? settings.layouts[templateKey] : null;
  const sampleValues = useMemo(() => sampleEmailValues(hotel?.name || "CityHouse NEST LightHouse Saigon", {
    hotel_address: hotel?.address || "179 Cô Giang, Cầu Ông Lãnh, Hồ Chí Minh",
    hotel_phone: hotel?.phone || "0878679179",
    hotel_email: hotel?.email || "lighthouse@cityhousemore.com",
    support_phone: hotel?.phone || "0878679179",
    support_email: hotel?.email || "lighthouse@cityhousemore.com",
    check_in_time: hotel?.checkInTime || "14:00",
    check_out_time: hotel?.checkOutTime || "12:00",
    timezone: !hotel?.timezone || hotel.timezone === "Asia/Ho_Chi_Minh" ? "Giờ Việt Nam (UTC+7)" : hotel.timezone,
  }), [hotel]);
  const preview = useMemo(() => {
    if (!settings || !layout) return null;
    return renderEmailContent({ layout, body: settings[BODY_KEY[templateKey]], values: sampleValues, templateKey, baseUrl: typeof window !== "undefined" ? window.location.origin : "" });
  }, [settings, layout, templateKey, sampleValues]);
  const htmlWarnings = useMemo(() => layout?.mode === "html" ? validateEmailHtml(layout.htmlTemplate) : [], [layout]);
  // Preview only: drop the iframe document's default 8px body margin, which
  // pushed the 375px mobile card past the right edge. Sent email is unchanged.
  const previewDoc = useMemo(() => {
    if (!preview) return "";
    const html = preview.html.trimStart();
    if (/^(<!doctype|<html)/i.test(html)) return preview.html;
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;padding:0;width:100%;max-width:100%;overflow-x:hidden}*{box-sizing:border-box;max-width:100%}table{max-width:100%}td,th,div,p,h1,h2,a{overflow-wrap:anywhere;word-break:break-word}img{max-width:100%!important;height:auto}</style></head><body>${preview.html}</body></html>`;
  }, [preview]);

  if (error) return <section className="cb-card mt-6 p-5"><h2 className="text-base font-bold text-ink">Email khách hàng</h2><p className="mt-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{error}</p></section>;
  if (!settings || !layout || !preview) return <section className="cb-card mt-6 p-5 text-sm text-muted">Đang tải cài đặt email…</section>;

  const set = <K extends keyof EmailSettings>(key: K, value: EmailSettings[K]) => { if (canEdit) setSettings((prev) => prev ? { ...prev, [key]: value } : prev); };
  const setLayout = (patch: Partial<EmailLayout>) => { if (canEdit) setSettings((prev) => prev ? { ...prev, layouts: { ...prev.layouts, [templateKey]: { ...prev.layouts[templateKey], ...patch } } } : prev); };

  async function save() {
    if (!canEdit) { showToast("Sửa mẫu email cần quyền Quản lý tòa/Admin.", "error"); return; }
    if (!settings) return;
    setBusy("save");
    const result = await emailApi({ action: "save_settings", hotelId, settings });
    setBusy("");
    if (!result.ok) { showToast(result.error ?? "Lưu cài đặt email không thành công.", "error"); return; }
    if (result.settings) setSettings(result.settings);
    showToast("Đã lưu layout email. Email gửi từ nay dùng mẫu mới.", "success");
  }

  async function sendTest() {
    if (!canSmtp) { showToast("Gửi email test qua SMTP toàn hệ chỉ Admin hệ thống làm được.", "error"); return; } // AUDIT1257
    if (!settings) return;
    setBusy("test");
    const result = await emailApi({ action: "test", hotelId, recipient: settings.testRecipient, templateKey, settings });
    setBusy("");
    showToast(result.ok
      ? `Đã gửi email test mẫu ${emailTemplateLabel(templateKey)} tới ${result.message?.recipient ?? settings.testRecipient}.`
      : result.error ?? "Gửi email test không thành công.", result.ok ? "success" : "error");
    void load();
  }

  async function retry(message: EmailMessage) {
    if (message.kind === "test" ? !canSmtp : !canSend) { showToast(message.kind === "test" ? "Gửi lại email test chỉ Admin hệ thống làm được." : "Vai của bạn không có quyền gửi email.", "error"); return; } // AUDIT1257
    setBusy(message.id);
    const result = await emailApi({ action: "retry", hotelId, messageId: message.id });
    setBusy("");
    showToast(result.ok ? "Đã gửi lại email thành công." : result.error ?? "Gửi lại email không thành công.", result.ok ? "success" : "error");
    void load();
  }

  function resetTemplate() {
    if (!canEdit) return;
    if (!resetArmed) { setResetArmed(true); return; }
    setSettings((prev) => prev ? {
      ...prev,
      [SUBJECT_KEY[templateKey]]: DEFAULT_SUBJECT[templateKey],
      [BODY_KEY[templateKey]]: DEFAULT_BODY[templateKey],
      layouts: { ...prev.layouts, [templateKey]: defaultEmailLayout(templateKey) },
    } : prev);
    setResetArmed(false);
    showToast(`Đã đưa mẫu ${emailTemplateLabel(templateKey)} về mặc định. Bấm Lưu để áp dụng.`, "success");
  }

  function insertVariable(name: string) {
    if (!canEdit) return;
    const token = `{{${name}}}`;
    const target = layout?.mode === "html" ? htmlRef.current : bodyRef.current;
    if (!target) return;
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    const next = target.value.slice(0, start) + token + target.value.slice(end);
    if (layout?.mode === "html") setLayout({ htmlTemplate: next });
    else set(BODY_KEY[templateKey], next);
    requestAnimationFrame(() => { target.focus(); target.setSelectionRange(start + token.length, start + token.length); });
  }

  const toggleCls = "flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-ink transition hover:bg-surface-muted active:scale-[0.99]";
  const tabCls = (active: boolean) =>
    `rounded-lg px-3 py-2 text-sm font-medium transition active:scale-95 ${active ? "bg-primary text-white shadow-sm" : "border border-line bg-surface text-ink hover:bg-surface-muted"}`;

  return (
    <section className="cb-card mt-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-ink">Email khách hàng</h2>
          <p className="mt-0.5 text-sm text-muted">Tuỳ chỉnh layout từng mẫu email cho khách sạn này, giống Email Templates của Cloudbeds.{canSmtp ? " Gửi qua Google Workspace SMTP relay." : " Máy chủ gửi (SMTP) do Admin hệ thống quản lý."}</p>
        </div>
        {canSmtp && ( /* AUDIT1257: khong lo host/from/bien thieu cho vai theo toa */
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${smtp?.configured ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
          {smtp?.configured ? `SMTP sẵn sàng · ${smtp.from}` : `Thiếu ${smtp?.missing.join(", ") || "SMTP_PASS"}`}
        </span>
        )}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>Tên người gửi (Admin)<input disabled={!canSmtp} value={settings.fromName} onChange={(e) => set("fromName", e.target.value)} className={inputCls} /></label>
        <label className={labelCls}>Email trả lời (Admin)<input disabled={!canSmtp} value={settings.replyTo} onChange={(e) => set("replyTo", e.target.value)} placeholder="digital@cityhousemore.com" className={inputCls} /></label>
        <label className={labelCls}>Email nhận test (Admin)<input disabled={!canSmtp} value={settings.testRecipient} onChange={(e) => set("testRecipient", e.target.value)} placeholder="digital@cityhousemore.com" className={inputCls} /></label>
        <div className="flex flex-wrap items-end gap-2 pb-1">
          <label className={toggleCls}><input disabled={!canEdit} type="checkbox" checked={settings.confirmationEnabled} onChange={(e) => set("confirmationEnabled", e.target.checked)} /> Tự gửi xác nhận đặt phòng</label>
          <label className={toggleCls}><input disabled={!canEdit} type="checkbox" checked={settings.invoiceEnabled} onChange={(e) => set("invoiceEnabled", e.target.checked)} /> Cho gửi hoá đơn PDF</label>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {EMAIL_TEMPLATE_KEYS.map((key) => (
          <button key={key} onClick={() => setTemplateKey(key)} className={tabCls(templateKey === key)}>{emailTemplateLabel(key)}</button>
        ))}
        <div className="ml-auto flex gap-2">
          <button disabled={!canEdit} onClick={() => setLayout({ mode: "visual" })} className={tabCls(layout.mode === "visual")}>Trực quan</button>
          <button disabled={!canEdit} onClick={() => setLayout({ mode: "html" })} className={tabCls(layout.mode === "html")}>HTML nâng cao</button>
        </div>
      </div>

      <div className="mt-4 grid items-start gap-5 xl:grid-cols-2">
        <div className="space-y-4">
          <label className={labelCls}>Tiêu đề email
            <input disabled={!canEdit} value={settings[SUBJECT_KEY[templateKey]]} onChange={(e) => set(SUBJECT_KEY[templateKey], e.target.value)} className={inputCls} />
          </label>

          {layout.mode === "visual" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={labelCls}>Link ảnh logo (https://...)
                  <input disabled={!canEdit} value={layout.logoUrl} onChange={(e) => setLayout({ logoUrl: e.target.value })} placeholder="https://.../logo.png hoặc /cityhouse-booking-logo.png" className={inputCls} />
                </label>
                <label className={labelCls}>Màu thương hiệu
                  <span className="mt-1 flex items-center gap-2">
                    <input disabled={!canEdit} type="color" value={layout.brandColor} onChange={(e) => setLayout({ brandColor: e.target.value })} className="h-10 w-14 cursor-pointer rounded-lg border border-line bg-surface p-1 transition hover:brightness-95 active:scale-95" />
                    <input disabled={!canEdit} value={layout.brandColor} onChange={(e) => setLayout({ brandColor: e.target.value })} className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-primary" />
                  </span>
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                {hotel?.logoUrl && layout.logoUrl !== hotel.logoUrl && (
                  <button disabled={!canEdit} onClick={() => setLayout({ logoUrl: hotel.logoUrl })} className="cb-btn-ghost px-3 py-1.5 text-xs">Dùng logo khách sạn đã có</button>
                )}
                {templateKey === "confirmation" && layout.logoUrl !== "/cityhouse-booking-logo.png" && (
                  <button disabled={!canEdit} onClick={() => setLayout({ logoUrl: "/cityhouse-booking-logo.png", brandColor: "#1e3a6e" })} className="cb-btn-ghost px-3 py-1.5 text-xs">Dùng logo CityHouse Booking</button>
                )}
                {layout.logoUrl && <button disabled={!canEdit} onClick={() => setLayout({ logoUrl: "" })} className="cb-btn-ghost px-3 py-1.5 text-xs">Gỡ logo</button>}
                <span className="self-center text-xs text-muted">Dùng link ảnh công khai hoặc /cityhouse-booking-logo.png đã đặt trong public. Khi lên VPS, NEXT_PUBLIC_APP_URL phải là domain thật để Gmail tải được logo.</span>
              </div>
              <label className={labelCls}>Dòng đầu email (header)
                <input disabled={!canEdit} value={layout.headerText} onChange={(e) => setLayout({ headerText: e.target.value })} className={inputCls} />
              </label>
              <label className={labelCls}>Lời mở đầu
                <textarea disabled={!canEdit} value={layout.introText} onChange={(e) => setLayout({ introText: e.target.value })} rows={2} className={inputCls} placeholder="Ví dụ: Chào mừng quý khách đến với {{hotel_name}}." />
              </label>
            </>
          ) : (
            <div className="rounded-xl border border-warning bg-warning-soft px-3 py-2 text-sm text-warning">
              Chế độ HTML: tự viết toàn bộ email bằng HTML + biến. Script, iframe, form và sự kiện onclick sẽ tự bị gỡ khi lưu/gửi. Dùng style trực tiếp trong thẻ, bảng table để hiện đúng trên Gmail/Outlook.
            </div>
          )}

          <label className={labelCls}>{layout.mode === "html" ? "Nội dung chữ dự phòng (khi hộp thư không hiện HTML)" : "Nội dung chính"}
            <textarea disabled={!canEdit} ref={bodyRef} value={settings[BODY_KEY[templateKey]]} onChange={(e) => set(BODY_KEY[templateKey], e.target.value)} rows={layout.mode === "html" ? 5 : 7} className={inputCls} />
          </label>

          {layout.mode === "html" && (
            <label className={labelCls}>Mã HTML email
              <textarea disabled={!canEdit} ref={htmlRef} value={layout.htmlTemplate} onChange={(e) => setLayout({ htmlTemplate: e.target.value })} rows={18} spellCheck={false}
                className="mt-1 w-full rounded-lg border border-line bg-[#17293e] px-3 py-2 font-mono text-xs leading-relaxed text-white outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20" />
            </label>
          )}
          {htmlWarnings.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-warning bg-warning-soft px-3 py-2 text-sm text-warning">
              {htmlWarnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}

          <div>
            <div className="text-sm font-medium text-ink">Chèn biến vào {layout.mode === "html" ? "HTML" : "nội dung"}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {EMAIL_VARIABLES.map((name) => (
                <button disabled={!canEdit} key={name} onClick={() => insertVariable(name)} title={`Chèn {{${name}}}`}
                  className="rounded-full border border-line bg-surface px-2.5 py-1 font-mono text-xs text-ink transition hover:bg-surface-muted hover:brightness-95 active:scale-95">
                  {`{{${name}}}`}
                </button>
              ))}
            </div>
          </div>

          {layout.mode === "visual" && (
            <>
              <div>
                <div className="text-sm font-medium text-ink">Khối thông tin đặt phòng</div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <label className={toggleCls}><input disabled={!canEdit} type="checkbox" checked={layout.showBookingInfo} onChange={(e) => setLayout({ showBookingInfo: e.target.checked })} /> Hiện khối thông tin</label>
                  <label className={toggleCls}><input type="checkbox" checked={layout.showGuestName} disabled={!canEdit || (!layout.showBookingInfo)} onChange={(e) => setLayout({ showGuestName: e.target.checked })} /> Tên khách</label>
                  <label className={toggleCls}><input type="checkbox" checked={layout.showDates} disabled={!canEdit || (!layout.showBookingInfo)} onChange={(e) => setLayout({ showDates: e.target.checked })} /> Ngày đến / đi / số đêm</label>
                  <label className={toggleCls}><input type="checkbox" checked={layout.showRoomType} disabled={!canEdit || (!layout.showBookingInfo)} onChange={(e) => setLayout({ showRoomType: e.target.checked })} /> Loại phòng / số phòng</label>
                  <label className={toggleCls}><input type="checkbox" checked={layout.showTotal} disabled={!canEdit || (!layout.showBookingInfo)} onChange={(e) => setLayout({ showTotal: e.target.checked })} /> Tổng tiền</label>
                  <label className={toggleCls}><input type="checkbox" checked={layout.showBalance} disabled={!canEdit || (!layout.showBookingInfo)} onChange={(e) => setLayout({ showBalance: e.target.checked })} /> Số còn lại</label>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={labelCls}>Chữ trên nút bấm
                  <input disabled={!canEdit} value={layout.buttonText} onChange={(e) => setLayout({ buttonText: e.target.value })} placeholder="Ví dụ: Xem website khách sạn" className={inputCls} />
                </label>
                <label className={labelCls}>Link nút bấm (https://...)
                  <input disabled={!canEdit} value={layout.buttonUrl} onChange={(e) => setLayout({ buttonUrl: e.target.value })} placeholder={hotel?.websiteUrl || "https://..."} className={inputCls} />
                </label>
              </div>
              {hotel?.websiteUrl && layout.buttonUrl !== hotel.websiteUrl && (
                <button disabled={!canEdit} onClick={() => setLayout({ buttonUrl: hotel.websiteUrl, buttonText: layout.buttonText || "Xem website khách sạn" })} className="cb-btn-ghost px-3 py-1.5 text-xs">Dùng link website khách sạn</button>
              )}
              <label className={labelCls}>Chân email (footer)
                <textarea disabled={!canEdit} value={layout.footerText} onChange={(e) => setLayout({ footerText: e.target.value })} rows={3} className={inputCls} />
              </label>
              {templateKey === "confirmation" && (
                <div className="space-y-3 rounded-xl border border-line bg-surface-muted p-3">
                  <div className="text-sm font-bold text-ink">Nội dung xác nhận CityHouse Booking</div>
                  <label className={labelCls}>Chính sách hủy phòng
                    <textarea disabled={!canEdit} value={layout.cancellationPolicy} onChange={(e) => setLayout({ cancellationPolicy: e.target.value })} rows={3} className={inputCls} />
                  </label>
                  <label className={labelCls}>Chuẩn bị nhận phòng
                    <textarea disabled={!canEdit} value={layout.prepareCheckin} onChange={(e) => setLayout({ prepareCheckin: e.target.value })} rows={2} className={inputCls} />
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className={labelCls}>Hỗ trợ tại cơ sở — điện thoại<input disabled={!canEdit} value={layout.supportPhone} onChange={(e) => setLayout({ supportPhone: e.target.value })} className={inputCls} /></label>
                    <label className={labelCls}>Hỗ trợ tại cơ sở — email<input disabled={!canEdit} value={layout.supportEmail} onChange={(e) => setLayout({ supportEmail: e.target.value })} className={inputCls} /></label>
                    <label className={labelCls}>Hỗ trợ đặt phòng — điện thoại<input disabled={!canEdit} value={layout.bookingSupportPhone} onChange={(e) => setLayout({ bookingSupportPhone: e.target.value })} className={inputCls} /></label>
                    <label className={labelCls}>Hỗ trợ đặt phòng — email<input disabled={!canEdit} value={layout.bookingSupportEmail} onChange={(e) => setLayout({ bookingSupportEmail: e.target.value })} className={inputCls} /></label>
                  </div>
                  <p className="text-xs text-muted">Email xác nhận tự đính kèm PDF CityHouse_Booking_&lt;mã đơn&gt;.pdf giống mẫu. Ưu đãi chỉ hiện khi Folio có điều chỉnh giảm tiền phòng thật.</p>
                </div>
              )}
            </>
          )}
        </div>

        <div className="xl:sticky xl:top-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold text-ink">Xem trước — {emailTemplateLabel(templateKey)}</div>
            <div className="flex gap-2">
              <button onClick={() => setPreviewDevice("desktop")} className={tabCls(previewDevice === "desktop")}>Máy tính</button>
              <button onClick={() => setPreviewDevice("mobile")} className={tabCls(previewDevice === "mobile")}>Điện thoại</button>
            </div>
          </div>
          <p className="mt-2 break-words rounded-lg bg-surface-muted px-3 py-2 text-sm text-ink">
            <span className="font-semibold">Tiêu đề:</span> {renderEmailVariables(settings[SUBJECT_KEY[templateKey]], sampleValues)}
          </p>
          <div className="mt-2 overflow-x-auto rounded-xl border border-line bg-[#f5f7fb] p-3">
            <iframe title="Xem trước email" sandbox="" srcDoc={previewDoc}
              className="mx-auto block h-[640px] rounded-lg border border-line bg-white transition-all"
              style={{ width: previewDevice === "mobile" ? "min(375px, 100%)" : "min(640px, 100%)", maxWidth: "100%", boxSizing: "border-box" }} />
          </div>
          <details className="mt-2 rounded-xl border border-line px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium text-ink transition hover:brightness-90">Xem bản chữ dự phòng</summary>
            <pre className="mt-2 whitespace-pre-wrap break-words text-sm text-muted">{preview.text}</pre>
          </details>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <button onClick={() => void save()} disabled={!canEdit || (busy !== "")} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">{busy === "save" ? "Đang lưu..." : "Lưu layout email"}</button>
        <button onClick={() => void sendTest()} disabled={!canSmtp || (busy !== "")} title={canSmtp ? undefined : "Chỉ Admin hệ thống gửi email test"} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">{busy === "test" ? "Đang gửi..." : `Gửi test mẫu ${emailTemplateLabel(templateKey)}`}</button>
        <button onClick={resetTemplate} disabled={!canEdit || (busy !== "")} className={`px-4 py-2 text-sm disabled:opacity-50 ${resetArmed ? "rounded-lg bg-danger font-semibold text-white transition hover:brightness-95 active:scale-95" : "cb-btn-ghost"}`}>
          {resetArmed ? "Bấm lần nữa để đặt lại mặc định" : "Đặt lại mẫu mặc định"}
        </button>
        <button onClick={() => void load()} disabled={busy !== ""} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">Tải lại</button>
      </div>
      <p className="mt-2 text-xs text-muted">{canSmtp ? "Gửi test dùng mẫu đang sửa trên màn hình, kể cả chưa lưu. Dữ liệu trong email test là dữ liệu mẫu." : "Tên người gửi, email trả lời/test và gửi test là phần SMTP toàn hệ — chỉ Admin hệ thống sửa/gửi. Bạn vẫn sửa và lưu mẫu email của khách sạn này."}</p>

      <h3 className="mt-6 text-sm font-bold text-ink">Nhật ký email gần đây</h3>
      {messages.length === 0 ? <p className="mt-2 text-sm text-muted">Chưa có email nào.</p> : (
        <div className="mt-2 max-h-[400px] space-y-2 overflow-y-auto pr-1">
          {messages.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm">
              <span className="whitespace-nowrap font-semibold text-ink">{emailKindLabel(m.kind)}</span>
              <span className="text-muted">{m.recipient}</span>
              {m.reservationId && <span className="text-xs text-muted">Đơn {m.reservationId}</span>}
              <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${m.status === "sent" ? "bg-success-soft text-success" : m.status === "failed" ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning"}`}>{emailStatusLabel(m.status)}</span>
              <span className="text-xs text-muted">{fmtTime(m.sentAt ?? m.createdAt)}</span>
              {!!m.attachments?.length && <span className="w-full text-xs text-muted">Đính kèm: {m.attachments.map(emailAttachmentLabel).join(", ")}</span>}
              {m.error && <span className="w-full break-words text-xs leading-relaxed text-danger">{m.error}</span>}
              {m.status === "failed" && <button onClick={() => void retry(m)} disabled={(m.kind === "test" ? !canSmtp : !canSend) || (busy !== "")} className="ml-auto text-sm text-primary underline transition hover:brightness-90 active:scale-95 disabled:opacity-50">{busy === m.id ? "Đang gửi..." : "Gửi lại"}</button>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
