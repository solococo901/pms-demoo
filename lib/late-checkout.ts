// CURR3-20261218 — phi/nhan tra muon theo tien te khach san.
// CASE23FIX-20261213 — trả phòng muộn kiểu Cloudbeds: chính sách chỉ
// thông tin (giờ + phí), không đổi ngày đi/tồn; phí duyệt ghi Folio dịch vụ.
import { getChannelName, type Reservation } from "@/lib/mock-data";
import { isTrueChannelBooking } from "@/lib/booking-rules";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218

export type LateCheckoutStatus = "requested" | "approved" | "free" | "declined";
export type LateCheckoutPolicy = {
  offered: boolean;
  standardTime: string;
  lateTime: string;
  fee: number;
  feeType: "fixed" | "percent";
};

export const DEFAULT_LATE_CHECKOUT_POLICY: LateCheckoutPolicy = {
  offered: false, standardTime: "12:00", lateTime: "16:00", fee: 0, feeType: "fixed",
};

const cleanTime = (v: unknown, fallback: string): string => {
  const s = String(v ?? "").slice(0, 5);
  return /^\d{2}:\d{2}$/.test(s) ? s : fallback;
};

export function lateCheckoutPolicyFromHotel(row: { check_out_time?: unknown; profile?: unknown } | null | undefined): LateCheckoutPolicy {
  const profile = (row?.profile ?? {}) as Record<string, unknown>;
  return {
    offered: profile.lateCheckOutOffered === true,
    standardTime: cleanTime(row?.check_out_time, "12:00"),
    lateTime: cleanTime(profile.lateCheckOutTime, "16:00"),
    fee: Math.max(0, Number(profile.lateCheckOutFee ?? 0) || 0),
    feeType: profile.lateCheckOutFeeType === "percent" ? "percent" : "fixed",
  };
}

export function lateCheckoutFee(policy: LateCheckoutPolicy, booking: Reservation, currency?: string): number {
  if (!policy.offered || policy.fee <= 0) return 0;
  return policy.feeType === "percent"
    ? roundMoney((booking.totalAmount * Math.min(100, policy.fee)) / 100, currency)
    : roundMoney(policy.fee, currency);
}

export function lateCheckoutLabel(booking: Reservation, currency?: string): string {
  if (!booking.lateCheckoutStatus) return "";
  const time = booking.lateCheckoutTime ? ` ${booking.lateCheckoutTime}` : "";
  if (booking.lateCheckoutStatus === "requested") return `Trả muộn${time} — chờ duyệt`;
  if (booking.lateCheckoutStatus === "approved") return `Trả muộn${time} — đã duyệt${booking.lateCheckoutFee ? ` · ${formatMoneyExact(booking.lateCheckoutFee, currency)}` : ""}`;
  if (booking.lateCheckoutStatus === "free") return `Trả muộn${time} — miễn phí`;
  return `Trả muộn${time} — không duyệt`;
}

/** Khách đến cùng phòng vào ngày khách này đi (xung đột khi duyệt trả muộn). */
export function lateCheckoutConflicts(booking: Reservation, all: Reservation[]): Reservation[] {
  if (booking.roomNumbers.length === 0) return [];
  return all.filter((o) =>
    o.id !== booking.id &&
    !["cancelled", "no_show", "checked_out"].includes(o.status) &&
    o.checkIn === booking.checkOut &&
    o.roomNumbers.some((n) => booking.roomNumbers.includes(n)));
}

export function lateCheckoutConflictText(booking: Reservation, all: Reservation[]): string {
  const hits = lateCheckoutConflicts(booking, all);
  if (hits.length === 0) return "";
  return hits.map((o) => `Phòng ${o.roomNumbers.filter((n) => booking.roomNumbers.includes(n)).join(", ")} có khách ${o.guestName} (${o.id}) đến ${o.checkOut === o.checkIn ? "" : ""}${o.checkIn.split("-").reverse().join("/")}`).join("; ");
}

const minutes = (hhmm: string): number => {
  const [h, m] = cleanTime(hhmm, "12:00").split(":").map(Number);
  return h * 60 + m;
};

/** Cảnh báo popup khi bấm Trả phòng. Không tự tính phí, không đổi tồn. */
export function lateCheckoutWarnings(
  booking: Reservation,
  policy: LateCheckoutPolicy,
  all: Reservation[],
  now = new Date(),
  currency?: string,
): string[] {
  if (booking.status !== "in_house") return [];
  const pad = (v: number) => String(v).padStart(2, "0");
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const nowTime = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const warnings: string[] = [];
  if (today > booking.checkOut) {
    warnings.push(`• Khách đã ở quá ngày đi ${booking.checkOut.split("-").reverse().join("/")} (hôm nay ${today.split("-").reverse().join("/")}). Nếu khách ở tiếp, huỷ popup này và dùng Gia hạn thêm đêm; phòng đã bán cho khách khác thì chuyển phòng cho phần gia hạn. Chỉ xác nhận trả phòng khi khách thật sự rời phòng.`);
  } else if (today === booking.checkOut) {
    const approvedTime = booking.lateCheckoutStatus === "approved" || booking.lateCheckoutStatus === "free"
      ? cleanTime(booking.lateCheckoutTime, policy.lateTime)
      : "";
    const limit = approvedTime || policy.standardTime;
    if (minutes(nowTime) > minutes(limit)) {
      warnings.push(approvedTime
        ? `• Đã quá giờ trả muộn được duyệt ${limit} (bây giờ ${nowTime}).`
        : `• Khách trả muộn chưa được duyệt: bây giờ ${nowTime}, giờ trả chuẩn ${policy.standardTime}. Nhân viên xác nhận việc thu phí/miễn phí trước khi trả phòng.`);
    } else if (approvedTime && minutes(nowTime) > minutes(policy.standardTime)) {
      warnings.push(`• Trả muộn đã duyệt tới ${approvedTime}${booking.lateCheckoutStatus === "free" ? " (miễn phí)" : booking.lateCheckoutFee ? `, phí ${formatMoneyExact(booking.lateCheckoutFee, currency)} đã ghi Folio` : ""}.`);
    }
    const conflict = lateCheckoutConflictText(booking, all);
    if (conflict && minutes(nowTime) > minutes(policy.standardTime))
      warnings.push(`• Xung đột khách đến cùng phòng: ${conflict}. Ưu tiên dọn phòng ngay sau khi khách rời phòng.`);
  }
  if (warnings.length > 0 && isTrueChannelBooking(booking))
    warnings.push(`• Đơn kênh ${getChannelName(booking.channelCode)}: phí trả muộn chỉ thu tại quầy và ghi trong PMS, không đồng bộ lên OTA; tiền phòng kênh giữ nguyên.`);
  return warnings;
}

export function lateCheckoutChannelWarning(booking: Reservation): string {
  if (!isTrueChannelBooking(booking)) return "";
  return `Đơn kênh ${getChannelName(booking.channelCode)}: phí trả muộn thu tại quầy, chỉ ghi trong PMS và không đồng bộ lên OTA.`;
}
