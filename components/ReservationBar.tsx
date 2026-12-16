// CALENDARCB3-20261216 — thanh binh hanh Cloudbeds; ten khach uu tien, doan tach ky co nhan x/y.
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
  /** CALENDARCB1: nhan doan tach ky, vd "1/2" / "2/3" */
  splitLabel?: string;
  /** CALENDARCB1: mo ta nguon goc + doan truoc/sau cho tooltip */
  splitDetail?: string;
  roomNumber?: string;
  startsBeforeWindow?: boolean;
  endsAfterWindow?: boolean;
  splitHighlighted?: boolean;
  splitMuted?: boolean;
  onSplitHover?: (hovering: boolean) => void;
  balanceOverride?: number; // CASE6FIX-20261213
  earlyCheckoutLabel?: string;
  lane?: number;
  collapsedCheckedOutCount?: number; // CASE29FIX6-20261214: so don da tra khac dang gom sau thanh nay
  onDragStart: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  onClick: (e: { clientX: number; clientY: number }) => void;
};

export default function ReservationBar({ reservation, span, startHalf, hasNotes, draggable = true, locked, dimmed, isGroup, isSplit, splitLabel, splitDetail, roomNumber, startsBeforeWindow, endsAfterWindow, splitHighlighted, splitMuted, onSplitHover, balanceOverride, earlyCheckoutLabel, lane = 0, collapsedCheckedOutCount = 0, onDragStart, onDragEnd, onClick }: Props) {
  const balance = balanceOverride ?? (reservation.totalAmount + (reservation.extrasTotal ?? 0) - reservation.paidAmount - (reservation.transferredAmount ?? 0));
  const showRight = balance > 0 || !!hasNotes || locked;
  const shortBar = span < 1.5;
  // Cloudbeds: dau + truoc ten khi don nhieu phong hoac co khach di cung.
  const showPlus = !!isGroup || reservation.guests > 1;
  const fmtDate = (iso: string) => iso.split("-").reverse().join("/");
  const tooltip = [
    `${showPlus ? "+ " : ""}${reservation.guestName} · ${reservation.id}`,
    `${fmtDate(reservation.checkIn)} → ${fmtDate(reservation.checkOut)}${roomNumber ? ` · Phòng ${roomNumber}` : reservation.roomNumbers.length ? ` · Phòng ${reservation.roomNumbers.join(", ")}` : " · Chưa gán phòng"}`,
    `${STATUS_LABELS[reservation.status]} · ${getChannelName(reservation.channelCode)} · ${reservation.guests} khách${balance > 0 ? ` · còn nợ ${balance.toLocaleString("vi-VN")}₫` : ""}`,
    splitDetail,
    collapsedCheckedOutCount > 0 ? `+${collapsedCheckedOutCount} đã trả (bấm để chọn đơn)` : undefined,
    earlyCheckoutLabel,
    locked ? "Phòng đã khoá" : undefined,
    isGroup ? "Đơn nhóm nhiều phòng" : reservation.guests > 1 ? "Có khách đi cùng" : undefined,
  ].filter(Boolean).join("\n");
  // CALENDARCB3-20261216: hinh binh hanh Cloudbeds — hai dau xien
  // cung chieu, khong phai mui ten/hinh thoi. Canh bi cat boi khung
  // lich thi de thang de biet don con tiep tuc ngoai khung.
  const slant = shortBar ? 9 : 12;
  const clipPath = `polygon(${startsBeforeWindow ? "0" : `${slant}px`} 0, 100% 0, calc(100% - ${endsAfterWindow ? "0px" : `${slant}px`}) 100%, 0 100%)`;
  // CALENDARCB3-20261216: hai don ke ngay (tra buoi trua / nhan buoi
  // chieu cung ngay) chi cach nhau ~3px theo duong xien nhu Cloudbeds:
  // thanh sau lui trai nua do xien, thanh truoc keo dai nua do xien,
  // hai canh xien song song long vao nhau quanh moc giua o.
  const slantExt = shortBar ? 4 : 6;
  const widthAdjust = -(startHalf ? 3 : 4) + (startHalf ? slantExt : 0) + (endsAfterWindow ? 0 : slantExt);

  return (
    <div
      draggable={draggable}
      onDragStart={draggable ? onDragStart : undefined}
      onDragEnd={draggable ? onDragEnd : undefined}
      onMouseEnter={() => onSplitHover?.(true)}
      onMouseLeave={() => onSplitHover?.(false)}
      onFocus={() => onSplitHover?.(true)}
      onBlur={() => onSplitHover?.(false)}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        onClick({ clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 });
      }}
      role="button"
      tabIndex={0}
      aria-label={tooltip}
      title={tooltip}
      className={`absolute flex items-center overflow-hidden whitespace-nowrap leading-tight outline-none transition duration-150 hover:brightness-95 focus-visible:brightness-95 active:scale-[0.99] active:brightness-90 ${splitHighlighted ? "z-30" : "z-10"} ${draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"} ${shortBar ? "pl-[11px] pr-[6px] text-[10.5px]" : "pl-3 pr-1.5 text-[11px]"} ${STATUS_STYLES[reservation.status]}`}
      style={{
        top: 3 + lane * 34, height: 27,
        left: startHalf ? `calc(50% + ${1 - slantExt}px)` : "2px",
        width: `calc(${span * 100}% ${widthAdjust >= 0 ? "+" : "-"} ${Math.abs(widthAdjust)}px)`,
        clipPath,
        opacity: dimmed ? 0.4 : splitMuted ? 0.58 : collapsedCheckedOutCount > 0 ? 0.62 : earlyCheckoutLabel ? 0.72 : 1,
        ...(earlyCheckoutLabel ? { backgroundImage: "repeating-linear-gradient(45deg, rgba(255,255,255,.28) 0 6px, transparent 6px 12px)" } : {}),
        ...(splitHighlighted ? { filter: "brightness(1.08) drop-shadow(0 0 3px rgba(16,28,66,.75))" } : {}),
      }}
    >
      {isSplit && splitLabel && shortBar && (
        <span title={splitDetail} className="absolute left-[12px] top-[1px] rounded-full bg-black/25 px-1 py-[2px] text-[8px] font-bold leading-none text-white">
          {splitLabel}
        </span>
      )}
      <div className={`flex min-w-0 flex-1 items-center gap-1 font-semibold ${shortBar && isSplit ? "pt-[7px]" : ""}`}>
        {isSplit && splitLabel && !shortBar && (
          <span
            title={splitDetail}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-black/25 px-1.5 py-1 text-[9px] font-bold leading-none text-white"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="h-2.5 w-2.5 shrink-0" aria-hidden="true">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
            {splitLabel}
          </span>
        )}
        {/* Ten khach la noi dung chinh: cham bao nam o goc tren, khong
            chiem chieu ngang; nhan phu chi hien khi thanh du dai. */}
        <span className="min-w-0 flex-1 truncate">{showPlus ? "+" : ""}{reservation.guestName}{!shortBar && collapsedCheckedOutCount > 0 ? ` · +${collapsedCheckedOutCount} đã trả` : ""}{!shortBar && earlyCheckoutLabel ? ` · ${earlyCheckoutLabel}` : ""}</span>
      </div>
      {showRight && (
        <div className="pointer-events-none absolute right-[6px] top-[2px] flex items-center gap-1">
          {locked && <span title="Phòng đã khoá — mở khoá trước rồi kéo"><IconLock className="h-2.5 w-2.5" /></span>}
          {balance > 0 && <span title="Còn nợ tiền" className="h-1.5 w-1.5 rounded-full bg-danger ring-1 ring-white/70" />}
          {hasNotes && <span title="Có ghi chú" className="h-1.5 w-1.5 rounded-full bg-[#facc15] ring-1 ring-white/70" />}
        </div>
      )}
    </div>
  );
}
