// AUDIT1236-20261222 — dau + chi cho don nhom nhu Cloudbeds Classic; khach di cung khong hien +.
// QUICKEDIT4-20261217 — bo file cuoi Quick Edit Cloudbeds; vien den tach ky giu nguyen.
// SPLITEDGE3-20261217 — bo bieu tuong tach ky; chi vien den o cho chuyen doan.
// SPLITEDGE2-20261217 — vien den: doan truoc o canh phai, doan sau o canh trai, doan giua ca hai canh.
// SPLITSHOW2-20261217 — chi Show Split moi sang cac doan; re chuot khong sang nua.
// CALENDARCB4-20261216 — thanh don cao 30px; ten khach uu tien, doan tach ky co nhan x/y.
// CASE29FIX6-20261214 — don da tra trung nhau gom 1 thanh mo +N, khong che don dang hoat dong.
// SPLITFIX1 — components/ReservationBar.tsx (thanh don tren Lich phong)
// Tra su kien keo de lich biet cot cam thanh; hover/an ro theo quy tac chung.

import type { Reservation, ReservationStatus } from "@/lib/mock-data";
import { getChannelName } from "@/lib/mock-data";
import { IconLock } from "./icons";
import { formatMoneyExact } from "@/lib/money"; // CURR3-20261218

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
  /** true = don thuoc nhom (hien dau + truoc ten khach, nhu Cloudbeds Classic) */
  isGroup?: boolean;
  hasCompanion?: boolean; // AUDIT1236-20261222: chi ghi trong tooltip, khong hien dau +
  /** true = doan cua ky tach (chi vien den o cho chuyen doan, khong bieu tuong) */
  isSplit?: boolean;
  /** SPLITICON1: nhan doan "1/2" chi con dung trong tooltip, khong hien tren thanh */
  splitLabel?: string;
  /** CALENDARCB1: mo ta nguon goc + doan truoc/sau cho tooltip */
  splitDetail?: string;
  roomNumber?: string;
  startsBeforeWindow?: boolean;
  endsAfterWindow?: boolean;
  splitHighlighted?: boolean;
  /** SPLITEDGE2: co doan truoc -> vien den canh trai (dau doan nay) */
  splitEdgeStart?: boolean;
  /** SPLITEDGE2: co doan sau -> vien den canh phai (cuoi doan nay) */
  splitEdgeEnd?: boolean;
  splitMuted?: boolean;
  balanceOverride?: number; // CASE6FIX-20261213
  currency?: string; // CURR3-20261218
  earlyCheckoutLabel?: string;
  lane?: number;
  collapsedCheckedOutCount?: number; // CASE29FIX6-20261214: so don da tra khac dang gom sau thanh nay
  onDragStart: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  onClick: (e: { clientX: number; clientY: number }) => void;
};

export default function ReservationBar({ reservation, span, startHalf, hasNotes, draggable = true, locked, dimmed, isGroup, hasCompanion, isSplit, splitLabel, splitDetail, roomNumber, startsBeforeWindow, endsAfterWindow, splitHighlighted, splitEdgeStart, splitEdgeEnd, splitMuted, balanceOverride, currency, earlyCheckoutLabel, lane = 0, collapsedCheckedOutCount = 0, onDragStart, onDragEnd, onClick }: Props) {
  const balance = balanceOverride ?? (reservation.totalAmount + (reservation.extrasTotal ?? 0) - reservation.paidAmount - (reservation.transferredAmount ?? 0));
  const showRight = balance > 0 || !!hasNotes || locked;
  const shortBar = span < 1.5;
  // Cloudbeds Classic: dau + chi danh cho don nhom; so khach/khach di cung khong hien +.
  const showPlus = !!isGroup; // AUDIT1236-20261222
  const fmtDate = (iso: string) => iso.split("-").reverse().join("/");
  const tooltip = [
    `${showPlus ? "+ " : ""}${reservation.guestName} · ${reservation.id}`,
    `${fmtDate(reservation.checkIn)} → ${fmtDate(reservation.checkOut)}${roomNumber ? ` · Phòng ${roomNumber}` : reservation.roomNumbers.length ? ` · Phòng ${reservation.roomNumbers.join(", ")}` : " · Chưa gán phòng"}`,
    `${STATUS_LABELS[reservation.status]} · ${getChannelName(reservation.channelCode)} · ${reservation.guests} khách${balance > 0 ? ` · còn nợ ${formatMoneyExact(balance, currency)}` : ""}`,
    splitDetail ?? (isSplit && splitLabel ? `Tách kỳ đoạn ${splitLabel}` : undefined),
    collapsedCheckedOutCount > 0 ? `+${collapsedCheckedOutCount} đã trả (bấm để chọn đơn)` : undefined,
    earlyCheckoutLabel,
    locked ? "Phòng đã khoá" : undefined,
    isGroup ? "Đơn nhóm nhiều phòng" : hasCompanion ? "Có khách đi cùng" : undefined,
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
      data-reservation-id={reservation.id}
      data-split-stay-id={reservation.splitStayId ?? undefined}
      draggable={draggable}
      onDragStart={draggable ? onDragStart : undefined}
      onDragEnd={draggable ? onDragEnd : undefined}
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
        top: 3.5 + lane * 37, height: 30,
        left: startHalf ? `calc(50% + ${1 - slantExt}px)` : "2px",
        width: `calc(${span * 100}% ${widthAdjust >= 0 ? "+" : "-"} ${Math.abs(widthAdjust)}px)`,
        clipPath,
        opacity: dimmed ? 0.4 : splitMuted ? 0.58 : collapsedCheckedOutCount > 0 ? 0.62 : earlyCheckoutLabel ? 0.72 : 1,
        ...(earlyCheckoutLabel ? { backgroundImage: "repeating-linear-gradient(45deg, rgba(255,255,255,.28) 0 6px, transparent 6px 12px)" } : {}),
        ...(splitHighlighted ? { filter: "brightness(1.08) drop-shadow(0 0 3px rgba(16,28,66,.75))" } : {}),
      }}
    >
      {isSplit && splitEdgeStart && !startsBeforeWindow && (
        <span aria-hidden="true" className="pointer-events-none absolute bottom-0 left-0 top-0 z-10 bg-black" style={{ width: slant + 3, clipPath: `polygon(${slant}px 0, ${slant + 3}px 0, 3px 100%, 0 100%)` }} />
      )}
      {isSplit && splitEdgeEnd && !endsAfterWindow && (
        <span aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 top-0 z-10 bg-black" style={{ width: slant + 6, clipPath: "polygon(100% 0, calc(100% - 3px) 0, 3px 100%, 6px 100%)" }} />
      )}
      <div className="relative z-0 flex min-w-0 flex-1 items-center gap-1.5 font-semibold">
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
