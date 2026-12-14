// CASE29FIX6-20261214 — don da tra trung nhau gom 1 thanh mo +N, khong che don dang hoat dong.
// SPLITFIX1 — components/ReservationBar.tsx (thanh don tren Lich phong)
// Tra su kien keo de lich biet cot cam thanh; hover/an ro theo quy tac chung.

import type { Reservation, ReservationStatus } from "@/lib/mock-data";
import { getChannelName } from "@/lib/mock-data";
import { IconLock } from "./icons";

// Mau thanh theo dung legend chinh thuc cua Cloudbeds (Classic calendar): la dam = In-House,
// duong nhat = Confirmed, ngoc nhat = Confirmation Pending, xam dam = Checked Out.
// Ten class viet day du (Tailwind khong tu ghep ten class dong). Mau nen de dau tien
// vi trang danh sach don chi lay token dau tien lam cham mau. Cac ma mau legend GIU NGUYEN,
// khong doi sang token — chi #e5484d doi sang bg-danger (cung gia tri).
export const STATUS_STYLES: Record<ReservationStatus, string> = {
  pending: "bg-[#8fd0c5] text-[#134e4a]",
  confirmed: "bg-[#4aa8de] text-white",
  in_house: "bg-[#2aa76d] text-white",
  checked_out: "bg-[#757c85] text-white",
  cancelled: "bg-danger text-white line-through opacity-80",
  no_show: "bg-muted text-white",
};

// Nhan trang thai hien cho nguoi dung (tieng Viet; chuyen sang file ngon ngu khi co i18n).
export const STATUS_LABELS: Record<ReservationStatus, string> = {
  pending: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
  in_house: "Đang ở",
  checked_out: "Đã trả phòng",
  cancelled: "Đã huỷ",
  no_show: "Khách không đến",
};

type Props = {
  reservation: Reservation;
  /** how many day-cells the bar spans visually (can be fractional) */
  span: number;
  /** true khi ngay nhan phong that hien: thanh bat dau tu GIUA o do
   *  (kieu Cloudbeds — nhan phong buoi chieu, tra phong buoi trua, nen
   *  thanh chay tu giua o den den giua o di, de lai nua o trong doi phong) */
  startHalf?: boolean;
  /** true when the booking has any note (yellow dot, Cloudbeds legend) */
  hasNotes?: boolean;
  /** false = thanh khong keo duoc (don da tra phong / khach khong den) */
  draggable?: boolean;
  /** true = phong nay dang khoa (hien o khoa, khong keo duoc) */
  locked?: boolean;
  /** true = thanh dang duoc keo (mo di de phan biet voi bong xem truoc) */
  dimmed?: boolean;
  /** true = don thuoc nhom nhieu phong (hien dau + truoc ten khach, kieu Cloudbeds) */
  isGroup?: boolean;
  /** true = doan cua ky tach (hien co nho truoc ten, kieu Cloudbeds) */
  isSplit?: boolean;
  balanceOverride?: number; // CASE6FIX-20261213
  earlyCheckoutLabel?: string;
  lane?: number;
  collapsedCheckedOutCount?: number; // CASE29FIX6-20261214: so don da tra khac dang gom sau thanh nay
  onDragStart: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  onClick: (e: { clientX: number; clientY: number }) => void;
};

export default function ReservationBar({ reservation, span, startHalf, hasNotes, draggable = true, locked, dimmed, isGroup, isSplit, balanceOverride, earlyCheckoutLabel, lane = 0, collapsedCheckedOutCount = 0, onDragStart, onDragEnd, onClick }: Props) {
  const balance = balanceOverride ?? (reservation.totalAmount + (reservation.extrasTotal ?? 0) - reservation.paidAmount - (reservation.transferredAmount ?? 0));
  const showRight = balance > 0 || !!hasNotes || locked;

  return (
    <div
      draggable={draggable}
      onDragStart={draggable ? onDragStart : undefined}
      onDragEnd={draggable ? onDragEnd : undefined}
      onClick={onClick}
      title={`${isGroup ? "+ " : ""}${reservation.guestName}${collapsedCheckedOutCount > 0 ? ` · +${collapsedCheckedOutCount} đã trả (bấm để chọn đơn)` : ""}${earlyCheckoutLabel ? ` · ${earlyCheckoutLabel}` : ""} — ${STATUS_LABELS[reservation.status]} · ${getChannelName(reservation.channelCode)} · ${reservation.guests} khách${balance > 0 ? ` · còn nợ ${balance.toLocaleString("vi-VN")}₫` : ""}${locked ? " · Phòng đã khoá" : ""}${isGroup ? " · Đơn nhóm" : ""}${isSplit ? " · Tách kỳ" : ""}`}
      className={`absolute z-10 flex items-center overflow-hidden whitespace-nowrap px-2 text-[11px] leading-tight ${draggable ? "cursor-grab transition hover:brightness-95 active:cursor-grabbing active:brightness-90" : "transition hover:brightness-95"} ${dimmed ? "opacity-40" : ""} ${STATUS_STYLES[reservation.status]}`}
      style={{
        top: 4 + lane * 40, height: 32,
        left: startHalf ? "calc(50% + 2px)" : "4px",
        width: `calc(${span * 100}% - ${startHalf ? 6 : 8}px)`,
        // Cloudbeds: dau thanh nhon 2 dau (mui ten 2 dau)
        ...(collapsedCheckedOutCount > 0 ? { opacity: 0.62 } : {}), // CASE29FIX6-20261214
        ...(earlyCheckoutLabel ? { opacity: 0.72, backgroundImage: "repeating-linear-gradient(45deg, rgba(255,255,255,.28) 0 6px, transparent 6px 12px)" } : {}), // CASE29FIX-20261214
        clipPath: "polygon(10px 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 10px 100%, 0 50%)",
      }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1 font-semibold">
        {isSplit && (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3 shrink-0" aria-hidden="true">
            <path d="M5 21V4" />
            <path d="M5 4h11l-2.5 3.5L16 11H5" />
          </svg>
        )}
        <span className="truncate">{isGroup ? "+ " : ""}{reservation.guestName}{collapsedCheckedOutCount > 0 ? ` · +${collapsedCheckedOutCount} đã trả` : ""}{earlyCheckoutLabel ? ` · ${earlyCheckoutLabel}` : ""}</span>
      </div>
      {showRight && (
        <div className="flex shrink-0 items-center gap-1 pl-1">
          {locked && <span title="Phòng đã khoá — mở khoá trước rồi kéo"><IconLock className="h-3 w-3" /></span>}
          {balance > 0 && <span title="Còn nợ tiền" className="h-2 w-2 rounded-full bg-danger" />}
          {hasNotes && <span title="Có ghi chú" className="h-2 w-2 rounded-full bg-[#facc15]" />}
        </div>
      )}
    </div>
  );
}
