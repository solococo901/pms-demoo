// FOLIOFIX4-20261216 — email Folio mang pham vi Folio da chon.
// EMAIL5FIX-20261216 — API email + custom layout/HTML kieu Cloudbeds.
import { supabase } from "@/lib/supabase";
import type { EmailLayout, EmailTemplateKey } from "@/lib/email-layout";

export type { EmailLayout, EmailTemplateKey };

export type EmailKind = "test" | "booking_confirmation" | "invoice" | "folio" | "custom";
export type EmailStatus = "queued" | "sending" | "sent" | "failed" | "skipped";

export type EmailSettings = {
  hotelId: string;
  fromName: string;
  replyTo: string;
  confirmationEnabled: boolean;
  invoiceEnabled: boolean;
  confirmationSubject: string;
  confirmationBody: string;
  invoiceSubject: string;
  invoiceBody: string;
  folioSubject: string;
  folioBody: string;
  customSubject: string;
  customBody: string;
  layouts: Record<EmailTemplateKey, EmailLayout>;
  testRecipient: string;
};

export type EmailAttachmentInfo = { filename: string; contentType: string; size?: number };

export type EmailMessage = {
  id: string;
  hotelId: string;
  reservationId?: string | null;
  invoiceId?: string | null;
  kind: EmailKind;
  recipient: string;
  subject: string;
  body?: string;
  attachments?: EmailAttachmentInfo[];
  status: EmailStatus;
  providerMessageId?: string | null;
  error?: string | null;
  attempts: number;
  createdAt: string;
  sentAt?: string | null;
};

export type EmailApiResult = {
  ok: boolean;
  status?: EmailStatus;
  message?: EmailMessage;
  messages?: EmailMessage[];
  settings?: EmailSettings;
  hotel?: { name: string; logoUrl: string; address: string; phone: string; email: string; websiteUrl: string; timezone?: string; checkInTime?: string; checkOutTime?: string };
  smtp?: { configured: boolean; host: string; port: number; from: string; missing: string[] };
  error?: string;
  skipped?: boolean;
};

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function emailApi(payload: Record<string, unknown>): Promise<EmailApiResult> {
  try {
    const res = await fetch("/api/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await authHeaders()) },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as EmailApiResult;
    if (!res.ok) return { ...data, ok: false, error: data.error ?? `Gửi email không thành công (${res.status}).` };
    return data;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Không gọi được máy chủ email." };
  }
}

export const emailKindLabel = (kind: EmailKind) =>
  kind === "booking_confirmation" ? "Xác nhận đặt phòng"
    : kind === "invoice" ? "Hoá đơn PDF"
      : kind === "folio" ? "Email Folio"
        : kind === "custom" ? "Tin nhắn tới khách"
          : "Email test";

export const emailStatusLabel = (status: EmailStatus) =>
  status === "sent" ? "Đã gửi"
    : status === "failed" ? "Lỗi"
      : status === "sending" ? "Đang gửi"
        : status === "skipped" ? "Đã bỏ qua"
          : "Chờ gửi";

export const emailAttachmentLabel = (a: EmailAttachmentInfo) => {
  const type = a.contentType === "application/pdf" ? "PDF" : a.contentType || "File";
  const size = a.size && a.size > 0 ? ` · ${a.size >= 1024 * 1024 ? `${(a.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(a.size / 1024))} KB`}` : "";
  return `${a.filename} (${type}${size})`;
};
