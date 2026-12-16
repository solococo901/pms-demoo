// FOLIOFIX4-20261216 — HTML nang cao van giu noi dung nhan vien soan ({{body}}).
// EMAIL5FIX3-20261216 — xac nhan mobile: bang co dinh, dem co gian, chu dai tu ngat.
// EMAIL5FIX2-20261216 — sua preview dien thoai bi cat mep phai (box-sizing + ngat chu dai).
// EMAIL5FIX-20261216 — xac nhan CityHouse Booking theo PDF mau + layout Cloudbeds.
// Dung chung cho preview o Cai dat va render that o may chu, de 2 noi giong nhau.
export type EmailTemplateKey = "confirmation" | "invoice" | "folio" | "custom";

export type EmailLayout = {
  mode: "visual" | "html";
  logoUrl: string;
  brandColor: string;
  headerText: string;
  introText: string;
  footerText: string;
  showBookingInfo: boolean;
  showGuestName: boolean;
  showDates: boolean;
  showRoomType: boolean;
  showTotal: boolean;
  showBalance: boolean;
  buttonText: string;
  buttonUrl: string;
  cancellationPolicy: string;
  prepareCheckin: string;
  supportPhone: string;
  supportEmail: string;
  bookingSupportPhone: string;
  bookingSupportEmail: string;
  htmlTemplate: string;
};

export const EMAIL_TEMPLATE_KEYS: EmailTemplateKey[] = ["confirmation", "invoice", "folio", "custom"];

export const emailTemplateLabel = (key: EmailTemplateKey) =>
  key === "confirmation" ? "Xác nhận đặt phòng"
    : key === "invoice" ? "Hoá đơn PDF"
      : key === "folio" ? "Email Folio"
        : "Tin nhắn tới khách";

export const EMAIL_VARIABLES = [
  "guest_name", "booking_code", "reservation_id", "check_in", "check_out",
  "check_in_time", "check_out_time", "timezone", "room_type", "room_numbers", "nights",
  "room_price", "discount_amount", "total", "total_amount", "paid_amount", "balance",
  "payment_status", "cancellation_policy", "prepare_checkin",
  "support_phone", "support_email", "booking_support_phone", "booking_support_email",
  "hotel_name", "hotel_address", "hotel_phone", "hotel_email",
  "invoice_number", "invoice_total", "invoice_paid", "invoice_balance",
] as const;

export const CITYHOUSE_BOOKING_LOGO_PATH = "/cityhouse-booking-logo.png";
export const CITYHOUSE_NAVY = "#1e3a6e";

export function defaultHtmlTemplate(key: EmailTemplateKey): string {
  const title = key === "invoice" ? "Hoá đơn {{invoice_number}}"
    : key === "folio" ? "Thông tin Folio"
      : key === "custom" ? "Thông tin từ {{hotel_name}}"
        : "Xác nhận đặt phòng";
  return [
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;background:#eef1f5;padding:24px 12px;font-family:Arial,sans-serif;color:#17293e">',
    '  <tr><td align="center">',
    '    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="box-sizing:border-box;max-width:600px;width:100%;background:#ffffff;border:1px solid #e5e9f0;border-radius:12px;overflow:hidden">',
    '      <tr><td style="background:{{brand_color}};padding:20px 28px;color:#ffffff">',
    '        <div style="font-size:20px;font-weight:bold">{{hotel_name}}</div>',
    "      </td></tr>",
    '      <tr><td style="padding:28px">',
    `        <h1 style="margin:0 0 14px;font-size:22px">${title}</h1>`,
    '        <p style="margin:0 0 14px;line-height:1.55">Kính chào {{guest_name}},</p>',
    '        <p style="margin:0 0 18px;line-height:1.55">Cảm ơn quý khách đã lựa chọn {{hotel_name}}.</p>',
    '        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;border:1px solid #e5e9f0;border-radius:8px">',
    '          <tr><td style="padding:10px 14px;color:#68707a">Mã đơn</td><td style="padding:10px 14px;font-weight:bold;text-align:right">{{booking_code}}</td></tr>',
    '          <tr><td style="padding:10px 14px;color:#68707a">Nhận phòng</td><td style="padding:10px 14px;text-align:right">{{check_in}} từ {{check_in_time}}</td></tr>',
    '          <tr><td style="padding:10px 14px;color:#68707a">Trả phòng</td><td style="padding:10px 14px;text-align:right">{{check_out}} trước {{check_out_time}}</td></tr>',
    '          <tr><td style="padding:10px 14px;color:#68707a">Múi giờ</td><td style="padding:10px 14px;text-align:right">{{timezone}}</td></tr>',
    '          <tr><td style="padding:10px 14px;color:#68707a">Loại phòng</td><td style="padding:10px 14px;text-align:right">{{room_type}}</td></tr>',
    '          <tr><td style="padding:10px 14px;color:#68707a">Giá phòng</td><td style="padding:10px 14px;text-align:right">{{room_price}}</td></tr>',
    '          <tr><td style="padding:10px 14px;color:#68707a">Ưu đãi</td><td style="padding:10px 14px;text-align:right">{{discount_amount}}</td></tr>',
    '          <tr><td style="padding:10px 14px;color:#68707a">Tổng giá trị đặt phòng</td><td style="padding:10px 14px;font-weight:bold;text-align:right">{{total}}</td></tr>',
    '          <tr><td style="padding:10px 14px;color:#68707a">Trạng thái thanh toán</td><td style="padding:10px 14px;text-align:right">{{payment_status}}</td></tr>',
    "        </table>",
    '        <p style="margin:20px 0 0;line-height:1.55"><strong>Chính sách hủy phòng:</strong> {{cancellation_policy}}</p>',
    '        <p style="margin:14px 0 0;line-height:1.55"><strong>Chuẩn bị nhận phòng:</strong> {{prepare_checkin}}</p>',
    '        <p style="margin:14px 0 0;line-height:1.55;color:#68707a">Hỗ trợ tại cơ sở: {{support_phone}} · {{support_email}}<br>Hỗ trợ đặt phòng: {{booking_support_phone}} · {{booking_support_email}}</p>',
    "      </td></tr>",
    '      <tr><td style="padding:16px 28px;border-top:1px solid #e5e9f0;color:#68707a;font-size:13px;line-height:1.5">{{hotel_name}} · {{hotel_address}} · {{hotel_phone}}</td></tr>',
    "    </table>",
    "  </td></tr>",
    "</table>",
  ].join("\n");
}

export function defaultEmailLayout(key: EmailTemplateKey): EmailLayout {
  return {
    mode: "visual",
    logoUrl: key === "confirmation" ? CITYHOUSE_BOOKING_LOGO_PATH : "",
    brandColor: CITYHOUSE_NAVY,
    headerText: key === "confirmation" ? "Hẹn gặp Quý khách tại CityHouse." : "{{hotel_name}}",
    introText: key === "confirmation" ? "Cảm ơn Quý khách đã lựa chọn CityHouse. Chúng tôi hân hạnh đón tiếp Quý khách." : "",
    footerText: key === "confirmation"
      ? "Nền tảng đặt phòng CityHouse | Vui lòng lưu xác nhận để sử dụng khi nhận phòng."
      : "Cảm ơn quý khách đã lựa chọn {{hotel_name}}.\n{{hotel_address}} · {{hotel_phone}}",
    showBookingInfo: true,
    showGuestName: true,
    showDates: true,
    showRoomType: true,
    showTotal: true,
    showBalance: true,
    buttonText: "",
    buttonUrl: "",
    cancellationPolicy: "Miễn phí hủy nếu thông báo trước ngày {{free_cancellation_date}}. Sau thời hạn này hoặc khi không đến nhận phòng, phí phạt là 100% giá trị đặt phòng.",
    prepareCheckin: "Mang theo giấy tờ tùy thân hợp lệ và mã đặt phòng. Liên hệ cơ sở trước nếu có yêu cầu về giờ đến.",
    supportPhone: "{{hotel_phone}}",
    supportEmail: "{{hotel_email}}",
    bookingSupportPhone: "+84 878 25 35 45",
    bookingSupportEmail: "Info@CityHouseMore.com",
    htmlTemplate: defaultHtmlTemplate(key),
  };
}

const isHttpUrl = (value: string) => /^https?:\/\/\S+$/i.test(value.trim());
const isLogoUrl = (value: string) => isHttpUrl(value) || /^\/(?!\/)[^\s]+$/.test(value.trim());
const isHexColor = (value: string) => {
  const v = value.trim().toLowerCase();
  return v.length === 7 && v.startsWith("#") && v.slice(1).split("").every((c) => "0123456789abcdef".includes(c));
};

export function normalizeEmailLayout(raw: unknown, key: EmailTemplateKey): EmailLayout {
  const d = defaultEmailLayout(key);
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  const str = (name: keyof EmailLayout) => typeof r[name] === "string" ? String(r[name]) : String(d[name]);
  const bool = (name: keyof EmailLayout) => typeof r[name] === "boolean" ? Boolean(r[name]) : Boolean(d[name]);
  const logoUrl = str("logoUrl").trim();
  const buttonUrl = str("buttonUrl").trim();
  const brandColor = str("brandColor").trim();
  return {
    mode: r.mode === "html" ? "html" : "visual",
    logoUrl: isLogoUrl(logoUrl) ? logoUrl : "",
    brandColor: isHexColor(brandColor) ? brandColor : d.brandColor,
    headerText: str("headerText"),
    introText: str("introText"),
    footerText: str("footerText"),
    showBookingInfo: bool("showBookingInfo"),
    showGuestName: bool("showGuestName"),
    showDates: bool("showDates"),
    showRoomType: bool("showRoomType"),
    showTotal: bool("showTotal"),
    showBalance: bool("showBalance"),
    buttonText: str("buttonText"),
    buttonUrl: isHttpUrl(buttonUrl) ? buttonUrl : "",
    cancellationPolicy: str("cancellationPolicy"),
    prepareCheckin: str("prepareCheckin"),
    supportPhone: str("supportPhone"),
    supportEmail: str("supportEmail"),
    bookingSupportPhone: str("bookingSupportPhone"),
    bookingSupportEmail: str("bookingSupportEmail"),
    htmlTemplate: str("htmlTemplate") || d.htmlTemplate,
  };
}

export function normalizeEmailLayouts(raw: unknown): Record<EmailTemplateKey, EmailLayout> {
  const source = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    confirmation: normalizeEmailLayout(source.confirmation, "confirmation"),
    invoice: normalizeEmailLayout(source.invoice, "invoice"),
    folio: normalizeEmailLayout(source.folio, "folio"),
    custom: normalizeEmailLayout(source.custom, "custom"),
  };
}

export const escapeEmailHtml = (value: string) =>
  value.split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;")
    .split(String.fromCharCode(34)).join("&quot;").split("'").join("&#39;");

export function renderEmailVariables(template: string, values: Record<string, string>, escapeValues = false): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/gi, (_m, key: string) => {
    const value = values[key] ?? "";
    return escapeValues ? escapeEmailHtml(value) : value;
  });
}

// Bo phan nguy hiem khoi HTML admin tu viet: script/iframe/form/style,
// su kien on*, link javascript:. Ap dung ca khi luu, preview va gui that.
export function sanitizeEmailHtml(html: string): string {
  const rx = (source: string, flags = "gi") => new RegExp(source, flags);
  let out = String(html ?? "");
  out = out.replace(rx("<!--.*?-->", "gs"), "");
  out = out.replace(rx("<\\s*(script|iframe|object|embed|form|style|title|noscript|template|svg|math|video|audio|source|canvas)\\b.*?>.*?<\\s*/\\s*\\1\\s*>", "gis"), "");
  out = out.replace(rx("<\\s*/?\\s*(script|iframe|object|embed|form|style|link|meta|base|title|noscript|template|svg|math|video|audio|source|canvas|input|button|select|textarea|frame|frameset)\\b.*?>"), "");
  out = out.replace(rx("\\son\\w+\\s*=\\s*\".*?\""), "");
  out = out.replace(rx("\\son\\w+\\s*=\\s*'.*?'"), "");
  out = out.replace(rx("\\son\\w+\\s*=\\w+"), "");
  out = out.replace(rx("\\s(srcdoc|formaction|xlink:href)\\s*=\\s*(\".*?\"|'.*?'|\\w+)"), "");
  out = out.replace(rx("((?:href|src|action|background|poster)\\s*=\\s*\")\\s*(?:javascript|vbscript|data\\s*:\\s*text/html).*?\""), '$1#"');
  out = out.replace(rx("((?:href|src|action|background|poster)\\s*=\\s*')\\s*(?:javascript|vbscript|data\\s*:\\s*text/html).*?'"), "$1#'");
  out = out.replace(rx("style\\s*=\\s*\".*?(?:expression\\s*\\(|javascript\\s*:|-moz-binding).*?\""), "");
  out = out.replace(rx("style\\s*=\\s*'.*?(?:expression\\s*\\(|javascript\\s*:|-moz-binding).*?'"), "");
  return out;
}

export function validateEmailHtml(html: string): string[] {
  const warnings: string[] = [];
  const lower = String(html ?? "").toLowerCase();
  if (!lower.trim()) warnings.push("HTML đang trống — hệ thống sẽ dùng layout trực quan thay thế.");
  if (/<\s*script\b/.test(lower)) warnings.push("Có thẻ script: sẽ bị gỡ khi lưu/gửi, email không chạy script.");
  if (/<\s*iframe\b/.test(lower)) warnings.push("Có iframe: sẽ bị gỡ khi lưu/gửi.");
  if (/<\s*(form|input|button|select|textarea)\b/.test(lower)) warnings.push("Có form/nút nhập liệu: sẽ bị gỡ, email chỉ hiển thị và bấm link.");
  if (/<\s*style\b/.test(lower)) warnings.push("Có thẻ style: sẽ bị gỡ, hãy dùng style trực tiếp trong từng thẻ (inline style).");
  if (/\son\w+\s*=/.test(lower)) warnings.push("Có sự kiện onclick/onload...: sẽ bị gỡ khi lưu/gửi.");
  if (new RegExp("(?:href|src)\\s*=\\s*(\"|')\\s*(?:javascript|vbscript):").test(lower)) warnings.push("Có link javascript:: sẽ bị thay bằng #.");
  const unknown = new Set<string>();
  String(html ?? "").replace(/\{\{\s*(\w+)\s*\}\}/gi, (_m, key: string) => {
    if (!(EMAIL_VARIABLES as readonly string[]).includes(key)
      && !["brand_color", "logo_url", "header_text", "footer_text", "button_text", "button_url", "folio_summary", "free_cancellation_date"].includes(key)) unknown.add(key);
    return "";
  });
  if (unknown.size) warnings.push(`Biến chưa hỗ trợ sẽ hiện trống: ${Array.from(unknown).map((k) => `{{${k}}}`).join(", ")}.`);
  return warnings;
}

function paragraphsHtml(text: string): string {
  if (!text.trim()) return "";
  return text.split(/\n{2,}/).map((p) => {
    const linked = escapeEmailHtml(p)
      .replace(/(https?:\/\/\S+)/g, '<a href="$1" style="color:#1e3a6e;overflow-wrap:anywhere;word-break:break-word">$1</a>')
      .replace(/\n/g, "<br>");
    return `<p style="box-sizing:border-box;max-width:100%;margin:0 0 14px;line-height:1.55;overflow-wrap:anywhere;word-break:break-word">${linked}</p>`;
  }).join("");
}

export function bookingInfoRows(layout: EmailLayout, values: Record<string, string>): [string, string][] {
  if (!layout.showBookingInfo) return [];
  const rows: [string, string][] = [];
  const add = (label: string, value?: string) => { if (value && value.trim()) rows.push([label, value]); };
  if (layout.showGuestName) add("Khách", values.guest_name);
  add("Mã đơn", values.booking_code || values.reservation_id);
  if (values.invoice_number) add("Hoá đơn", values.invoice_number);
  if (layout.showDates) { add("Nhận phòng", values.check_in); add("Trả phòng", values.check_out); add("Số đêm", values.nights); }
  if (layout.showRoomType) { add("Loại phòng", values.room_type); add("Phòng", values.room_numbers); }
  if (layout.showTotal) add("Tổng tiền", values.total || values.total_amount);
  add("Đã thanh toán", values.paid_amount);
  if (layout.showBalance) add("Còn lại", values.balance);
  return rows;
}


function confirmationValues(layout: EmailLayout, values: Record<string, string>): Record<string, string> {
  const rendered = (value: string) => renderEmailVariables(value, values);
  return {
    ...values,
    cancellation_policy: values.cancellation_policy || rendered(layout.cancellationPolicy),
    prepare_checkin: values.prepare_checkin || rendered(layout.prepareCheckin),
    support_phone: values.support_phone || rendered(layout.supportPhone),
    support_email: values.support_email || rendered(layout.supportEmail),
    booking_support_phone: values.booking_support_phone || rendered(layout.bookingSupportPhone),
    booking_support_email: values.booking_support_email || rendered(layout.bookingSupportEmail),
  };
}

function confirmationHtml(layout: EmailLayout, body: string, values: Record<string, string>, logoUrl: string): string {
  const v = confirmationValues(layout, values);
  const e = (key: string) => escapeEmailHtml(v[key] ?? "");
  const navy = layout.brandColor || CITYHOUSE_NAVY;
  const logo = logoUrl
    ? `<img src="${escapeEmailHtml(logoUrl)}" alt="CityHouse Booking" style="display:block;width:300px;max-width:100%;height:auto">`
    : `<div style="font-size:26px;letter-spacing:2px;color:${navy}">CITYHOUSE <strong>BOOKING</strong></div><div style="display:inline-block;background:${navy};color:#fff;letter-spacing:5px;padding:5px 10px;border-radius:5px;font-size:12px">POWERED BY CITYHOUSE</div>`;
  const discount = v.discount_amount && !/^[-+]?0(?:[.,]0+)?\s*(?:₫|VND)?$/i.test(v.discount_amount.trim())
    ? `<div style="margin-top:12px;color:#2f6b57;font-size:14px">Ưu đãi: ${e("discount_amount")}</div>` : "";
  const roomNumbers = v.room_numbers ? `<div style="margin-top:8px;color:#68707a;font-size:13px">Phòng ${e("room_numbers")}</div>` : "";
  const paymentStatus = v.payment_status ? `<div style="margin-top:16px;color:#2f6b57;font-weight:bold;font-size:13px;letter-spacing:.4px">${e("payment_status")}</div>` : "";
  const bodyHtml = body.trim() ? `<div style="margin-top:18px">${paragraphsHtml(body)}</div>` : "";
  return [
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;background:#eef1f5;font-family:Arial,Helvetica,sans-serif;color:#17293e;overflow-wrap:anywhere;word-break:break-word">',
    '<tr><td align="center" style="box-sizing:border-box;width:100%;max-width:100%;padding:24px 8px;overflow-wrap:anywhere;word-break:break-word">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;max-width:640px;width:100%;table-layout:fixed;border-collapse:collapse;overflow-wrap:anywhere;word-break:break-word;background:#ffffff;border:1px solid #e5e9f0;overflow:hidden">',
    `<tr><td style="height:14px;background:${navy};font-size:0;line-height:0">&nbsp;</td></tr>`,
    `<tr><td style="box-sizing:border-box;max-width:100%;padding:28px 20px 0;padding:28px clamp(16px,6vw,36px) 0;overflow-wrap:anywhere;word-break:break-word">${logo}<div style="border-top:1px solid #dfe5ec;margin-top:24px"></div></td></tr>`,
    '<tr><td style="box-sizing:border-box;max-width:100%;padding:22px 20px 30px;padding:22px clamp(16px,6vw,36px) 30px;overflow-wrap:anywhere;word-break:break-word">',
    '<div style="color:#2f6b57;font-weight:bold;font-size:13px;letter-spacing:.5px">XÁC NHẬN ĐẶT PHÒNG CHÍNH THỨC</div>',
    `<h1 style="margin:14px 0 12px;color:${navy};font-size:24px;font-size:clamp(22px,6vw,29px);line-height:1.25;overflow-wrap:anywhere;word-break:break-word">${escapeEmailHtml(renderEmailVariables(layout.headerText, v))}</h1>`,
    `<p style="box-sizing:border-box;max-width:100%;margin:0;color:#68707a;line-height:1.6;overflow-wrap:anywhere;word-break:break-word">${escapeEmailHtml(renderEmailVariables(layout.introText, v))}</p>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;margin-top:22px;background:#fbf7f1;border-left:6px solid #a85b2a;border-radius:0 8px 8px 0"><tr><td style="padding:16px 12px;padding:16px clamp(10px,3vw,20px)">',
    '<div style="color:#68707a;font-weight:bold;font-size:12px;letter-spacing:.5px">MÃ XÁC NHẬN ĐẶT PHÒNG</div>',
    `<div style="margin-top:6px;color:${navy};font-weight:bold;font-size:22px;font-size:clamp(20px,6vw,25px);letter-spacing:.5px;overflow-wrap:anywhere;word-break:break-word">${e("booking_code")}</div>`,
    '</td></tr></table>',
    '<div style="margin-top:24px;color:#a85b2a;font-weight:bold;font-size:12px;letter-spacing:.5px">ĐIỂM ĐẾN CỦA QUÝ KHÁCH</div>',
    `<div style="margin-top:8px;color:${navy};font-weight:bold;font-size:19px;font-size:clamp(18px,5vw,21px);overflow-wrap:anywhere;word-break:break-word">${e("hotel_name")}</div>`,
    `<div style="margin-top:7px;color:#68707a;line-height:1.5;overflow-wrap:anywhere">${e("hotel_address")}</div>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;margin-top:20px;border:1px solid #dfe5ec;border-radius:10px;background:#fbfcfd"><tr>',
    `<td width="50%" style="box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;word-break:break-word;padding:16px 12px;padding:16px clamp(10px,3vw,20px);border-right:1px solid #dfe5ec;vertical-align:top"><div style="color:#68707a;font-weight:bold;font-size:12px">NHẬN PHÒNG</div><div style="margin-top:8px;color:${navy};font-weight:bold;font-size:19px;font-size:clamp(17px,5vw,22px);overflow-wrap:anywhere;word-break:break-word">${e("check_in")}</div><div style="margin-top:7px;color:#68707a;font-size:13px">Từ ${e("check_in_time")}</div></td>`,
    `<td width="50%" style="box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;word-break:break-word;padding:16px 12px;padding:16px clamp(10px,3vw,20px);vertical-align:top"><div style="color:#68707a;font-weight:bold;font-size:12px">TRẢ PHÒNG</div><div style="margin-top:8px;color:${navy};font-weight:bold;font-size:19px;font-size:clamp(17px,5vw,22px);overflow-wrap:anywhere;word-break:break-word">${e("check_out")}</div><div style="margin-top:7px;color:#68707a;font-size:13px">Trước ${e("check_out_time")}</div></td>`,
    '</tr></table>',
    `<div style="margin-top:10px;text-align:center;color:#68707a;font-size:13px">${e("nights")} đêm lưu trú | ${e("timezone")}</div>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;margin-top:22px"><tr>',
    '<td width="49%" style="box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;word-break:break-word;vertical-align:top;background:#fbfcfd;border:1px solid #dfe5ec;border-radius:10px;padding:18px 12px;padding:18px clamp(10px,3vw,20px)">',
    '<div style="color:#a85b2a;font-weight:bold;font-size:12px;letter-spacing:.5px">THÔNG TIN LƯU TRÚ</div>',
    `<div style="margin-top:16px;color:#68707a;font-size:13px">Tên khách</div><div style="margin-top:7px;color:${navy};font-weight:bold">${e("guest_name")}</div>`,
    `<div style="border-top:1px solid #dfe5ec;margin-top:16px;padding-top:14px;color:#68707a;font-size:13px">Hạng phòng</div><div style="margin-top:7px;color:${navy};font-weight:bold;line-height:1.45">${e("room_type")}</div>${roomNumbers}`,
    '</td><td width="2%" style="box-sizing:border-box;width:2%;max-width:2%;padding:0;font-size:0;line-height:0">&nbsp;</td>',
    '<td width="49%" style="box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;word-break:break-word;vertical-align:top;background:#fbf7f1;border-radius:10px;padding:18px 12px;padding:18px clamp(10px,3vw,20px)">',
    '<div style="color:#a85b2a;font-weight:bold;font-size:12px;letter-spacing:.5px">CHI TIẾT THANH TOÁN</div>',
    `<div style="margin-top:16px;color:#68707a;font-size:13px">Giá phòng</div><div style="margin-top:7px;font-size:16px">${e("room_price")}</div>${discount}`,
    `<div style="margin-top:16px;color:${navy};font-weight:bold;font-size:12px;letter-spacing:.4px">TỔNG GIÁ TRỊ ĐẶT PHÒNG</div><div style="margin-top:7px;color:#a85b2a;font-weight:bold;font-size:19px;font-size:clamp(17px,5vw,22px);overflow-wrap:anywhere;word-break:break-word">${e("total")}</div>${paymentStatus}`,
    '</td></tr></table>',
    bodyHtml,
    '<div style="margin-top:26px;color:#a85b2a;font-weight:bold;font-size:12px;letter-spacing:.5px">CHÍNH SÁCH HỦY PHÒNG</div>',
    `<div style="margin-top:8px;background:#f2f7f4;border-left:6px solid #2f6b57;border-radius:0 8px 8px 0;padding:16px 14px;padding:16px clamp(12px,4vw,18px);line-height:1.6;overflow-wrap:anywhere;word-break:break-word">${e("cancellation_policy")}</div>`,
    '<div style="margin-top:24px;color:#a85b2a;font-weight:bold;font-size:12px;letter-spacing:.5px">CHUẨN BỊ NHẬN PHÒNG</div>',
    `<p style="box-sizing:border-box;max-width:100%;margin:9px 0 0;color:#68707a;line-height:1.6;overflow-wrap:anywhere;word-break:break-word">${e("prepare_checkin")}</p>`,
    '<div style="margin-top:24px;color:#a85b2a;font-weight:bold;font-size:12px;letter-spacing:.5px">THÔNG TIN LIÊN HỆ</div>',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;margin-top:8px;background:#fbfcfd;border-radius:10px"><tr>',
    `<td width="50%" style="box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;word-break:break-word;padding:16px 12px;padding:16px clamp(10px,3vw,20px);vertical-align:top"><div style="color:#68707a;font-weight:bold;font-size:12px">Hỗ trợ tại cơ sở</div><div style="margin-top:10px;color:${navy};line-height:1.55;overflow-wrap:anywhere">${e("support_phone")}<br>${e("support_email")}</div></td>`,
    `<td width="50%" style="box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;word-break:break-word;padding:16px 12px;padding:16px clamp(10px,3vw,20px);vertical-align:top"><div style="color:#68707a;font-weight:bold;font-size:12px">Hỗ trợ đặt phòng</div><div style="margin-top:10px;color:${navy};line-height:1.55;overflow-wrap:anywhere">${e("booking_support_phone")}<br>${e("booking_support_email")}</div></td>`,
    '</tr></table>',
    `<div style="box-sizing:border-box;max-width:100%;border-top:1px solid #dfe5ec;margin-top:24px;padding-top:14px;color:#68707a;font-size:12px;line-height:1.5;overflow-wrap:anywhere;word-break:break-word">${escapeEmailHtml(renderEmailVariables(layout.footerText, v))}</div>`,
    '</td></tr>',
    `<tr><td style="height:14px;background:${navy};font-size:0;line-height:0">&nbsp;</td></tr>`,
    '</table></td></tr></table>',
  ].join("");
}

function absoluteHtmlUrls(html: string, origin: string): string {
  if (!origin) return html;
  const base = origin.replace(/\/+$/, "");
  let out = html;
  for (const attr of ["src", "href"]) {
    for (const quote of [String.fromCharCode(34), String.fromCharCode(39)]) {
      out = out.split(`${attr}=${quote}/`).join(`${attr}=${quote}${base}/`);
      out = out.split(`${base}//`).join("//");
    }
  }
  return out;
}

export function renderEmailContent(input: {
  layout: EmailLayout;
  body: string;
  values: Record<string, string>;
  templateKey?: EmailTemplateKey;
  baseUrl?: string;
}): { html: string; text: string } {
  const { layout } = input;
  const values = input.templateKey === "confirmation" ? confirmationValues(layout, input.values) : input.values;
  const origin = input.baseUrl || (typeof window !== "undefined" ? window.location.origin : "");
  const absolute = (url: string) => url.startsWith("/") && !url.startsWith("//") && origin ? `${origin.replace(/\/+$/, "")}${url}` : url;
  const logoUrl = absolute(layout.logoUrl.trim());
  const allValues: Record<string, string> = {
    ...values,
    brand_color: layout.brandColor,
    logo_url: logoUrl,
    header_text: renderEmailVariables(layout.headerText, values),
    footer_text: renderEmailVariables(layout.footerText, values),
    button_text: layout.buttonText,
    button_url: layout.buttonUrl,
  };
  const body = renderEmailVariables(input.body, values);
  allValues.body = body; allValues.message = body; // FOLIOFIX4-20261216
  const intro = renderEmailVariables(layout.introText, values);
  const footer = renderEmailVariables(layout.footerText, values);
  const header = renderEmailVariables(layout.headerText, values);
  const rows = bookingInfoRows(layout, values);
  const showButton = Boolean(layout.buttonText.trim() && isHttpUrl(layout.buttonUrl));

  const textParts = input.templateKey === "confirmation"
    ? [
      "XÁC NHẬN ĐẶT PHÒNG CHÍNH THỨC", header.trim(), intro.trim(),
      `Mã xác nhận đặt phòng: ${values.booking_code ?? ""}`,
      `Điểm đến: ${values.hotel_name ?? ""}\n${values.hotel_address ?? ""}`,
      `Nhận phòng: ${values.check_in ?? ""} từ ${values.check_in_time ?? ""}\nTrả phòng: ${values.check_out ?? ""} trước ${values.check_out_time ?? ""}\n${values.nights ?? ""} đêm lưu trú | ${values.timezone ?? ""}`,
      `Tên khách: ${values.guest_name ?? ""}\nHạng phòng: ${values.room_type ?? ""}${values.room_numbers ? `\nPhòng: ${values.room_numbers}` : ""}`,
      `Giá phòng: ${values.room_price ?? ""}${values.discount_amount ? `\nƯu đãi: ${values.discount_amount}` : ""}\nTổng giá trị đặt phòng: ${values.total ?? ""}${values.payment_status ? `\n${values.payment_status}` : ""}`,
      body.trim(),
      `Chính sách hủy phòng: ${values.cancellation_policy ?? ""}`,
      `Chuẩn bị nhận phòng: ${values.prepare_checkin ?? ""}`,
      `Hỗ trợ tại cơ sở: ${values.support_phone ?? ""} · ${values.support_email ?? ""}\nHỗ trợ đặt phòng: ${values.booking_support_phone ?? ""} · ${values.booking_support_email ?? ""}`,
    ].filter(Boolean)
    : [intro.trim(), body.trim()].filter(Boolean);
  if (input.templateKey !== "confirmation" && rows.length) textParts.push(rows.map(([label, value]) => `${label}: ${value}`).join("\n"));
  if (showButton) textParts.push(`${layout.buttonText.trim()}: ${layout.buttonUrl.trim()}`);
  if (footer.trim()) textParts.push(footer.trim());
  const text = textParts.join("\n\n");

  if (layout.mode === "html" && layout.htmlTemplate.trim()) {
    let html = absoluteHtmlUrls(renderEmailVariables(sanitizeEmailHtml(layout.htmlTemplate), allValues, true), origin);
    if (!layout.htmlTemplate.includes("{{body}}") && !layout.htmlTemplate.includes("{{message}}") && body.trim()) {
      html += `<div style="font-family:Arial,sans-serif;color:#17293e;font-size:15px;line-height:1.55;max-width:640px;margin:0 auto;padding:16px 24px">${paragraphsHtml(body)}</div>`;
    } // FOLIOFIX4-20261216: khong de mat noi dung soan tay o HTML mode
    return { html, text };
  }
  if (input.templateKey === "confirmation") {
    return { html: confirmationHtml(layout, body, values, logoUrl), text };
  }

  const rowsHtml = rows.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;border:1px solid #e5e9f0;border-radius:8px;margin:6px 0 18px">${rows.map(([label, value]) =>
      `<tr><td style="padding:10px 14px;color:#68707a;border-bottom:1px solid #eef1f5">${escapeEmailHtml(label)}</td><td style="padding:10px 14px;font-weight:bold;text-align:right;border-bottom:1px solid #eef1f5">${escapeEmailHtml(value)}</td></tr>`).join("")}</table>`
    : "";
  const logoHtml = isLogoUrl(layout.logoUrl)
    ? `<img src="${escapeEmailHtml(logoUrl.trim())}" alt="${escapeEmailHtml(values.hotel_name ?? "")}" style="max-height:56px;max-width:220px;display:block;margin:0 0 10px">`
    : "";
  const buttonHtml = showButton
    ? `<p style="margin:20px 0 4px"><a href="${escapeEmailHtml(layout.buttonUrl.trim())}" style="display:inline-block;background:${layout.brandColor};color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px">${escapeEmailHtml(layout.buttonText.trim())}</a></p>`
    : "";
  const html = [
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="box-sizing:border-box;background:#eef1f5;padding:24px 12px;font-family:Arial,sans-serif;color:#17293e;font-size:15px">',
    '<tr><td align="center">',
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="box-sizing:border-box;max-width:600px;width:100%;background:#ffffff;border:1px solid #e5e9f0;border-radius:12px;overflow:hidden">',
    `<tr><td style="background:${layout.brandColor};padding:20px 28px;color:#ffffff">${logoHtml}<div style="font-size:20px;font-weight:bold;line-height:1.3">${escapeEmailHtml(header)}</div></td></tr>`,
    `<tr><td style="padding:28px">${paragraphsHtml(intro)}${paragraphsHtml(body)}${rowsHtml}${buttonHtml}</td></tr>`,
    footer.trim() ? `<tr><td style="padding:16px 28px;border-top:1px solid #e5e9f0;color:#68707a;font-size:13px;line-height:1.5">${paragraphsHtml(footer)}</td></tr>` : "",
    "</table></td></tr></table>",
  ].join("");
  return { html, text };
}

export function sampleEmailValues(hotelName = "CityHouse", extra: Record<string, string> = {}): Record<string, string> {
  return {
    guest_name: "Digital CTH",
    booking_code: "261216DGRK",
    reservation_id: "261216DGRK",
    check_in: "16/12/2026",
    check_out: "17/12/2026",
    check_in_time: "14:00",
    check_out_time: "12:00",
    timezone: "Giờ Việt Nam (UTC+7)",
    free_cancellation_date: "13/12/2026",
    nights: "1",
    room_type: "Premium Balcony Street View",
    room_numbers: "",
    room_price: "1.190.000 VND",
    discount_amount: "-119.000 VND",
    total: "1.071.000 VND",
    total_amount: "1.071.000 VND",
    paid_amount: "1.071.000 VND",
    balance: "0 VND",
    payment_status: "ĐÃ GHI NHẬN THANH TOÁN",
    cancellation_policy: "",
    prepare_checkin: "",
    support_phone: "0878679179",
    support_email: "lighthouse@cityhousemore.com",
    booking_support_phone: "+84 878 25 35 45",
    booking_support_email: "Info@CityHouseMore.com",
    hotel_name: hotelName,
    hotel_address: "179 Cô Giang, Cầu Ông Lãnh, Hồ Chí Minh",
    hotel_phone: "0878679179",
    hotel_email: "lighthouse@cityhousemore.com",
    invoice_number: "HD-0001",
    invoice_total: "1.071.000 VND",
    invoice_paid: "1.071.000 VND",
    invoice_balance: "0 VND",
    folio_summary: "Tổng Folio: 1.071.000 VND\nĐã thanh toán: 1.071.000 VND\nCòn nợ: 0 VND",
    ...extra,
  };
}
