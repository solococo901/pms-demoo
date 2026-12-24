"use client";
// AUDIT1267-20261224 — popup Lich phong cu giu nguyen, them 1 dong Xem nhanh mo BookingDrawer ben phai.
// QUICKEDIT4-20261217 — bo file cuoi Quick Edit Cloudbeds; popup Quick Edit/Show Split/Un-assign.
// QUICKEDIT3-20261217 — tach ky chi o Quick Edit (Add/Remove); popup giu Show Split + Un-assign.

// CASE29FIX-20261214 — popup hien ro don kenh da tra som.
// CANCEL1 — components/BookingPopup.tsx (popup chi tiet don tren Lich phong, bo nut Huy don)
// Huy don chi o trang chi tiet day du — popup Lich phong chi con Nhan/Tra phong + link mo trang chi tiet.
// Doi sang token toi gian 2026-11-21.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { formatMoneyExact } from "@/lib/money"; // CURR3-20261218
import {
  getChannelName,
  guestKey,
  type Reservation,
} from "@/lib/mock-data";
import { STATUS_LABELS } from "./ReservationBar";
import { IconLock, IconLockOpen, IconChevronRight } from "./icons";
import { GuestTagChips } from "./GuestTagChips";
import { specialRequestText } from "@/lib/booking-rules"; // CASE9FIX-20261213
import { lateCheckoutLabel } from "@/lib/late-checkout"; // CASE23FIX-20261213
import { earlyCheckoutLabel, isChannelEarlyCheckout } from "@/lib/early-checkout-services"; // CASE29FIX-20261214

type Note = { id: string; author: string; body: string; createdAt: string };
type GuestNote = { id: string; body: string; createdAt: string };

const fmtDate = (iso: string) => {
  const d = new Date(iso + "T12:00:00");
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
};
const fmtTime = (ts: string) => {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// Mau header popup theo dung mau thanh booking cua don do (cung ma mau voi STATUS_STYLES trong ReservationBar).
// Cac ma mau legend GIU NGUYEN — chi #e5484d doi sang bg-danger (cung gia tri).
const HEADER_STYLES: Record<Reservation["status"], string> = {
  pending: "bg-[#8fd0c5] text-[#134e4a]",
  confirmed: "bg-[#4aa8de] text-white",
  in_house: "bg-[#2aa76d] text-white",
  checked_out: "bg-[#757c85] text-white",
  cancelled: "bg-danger text-white",
  no_show: "bg-muted text-white",
};

export default function BookingPopup({
  reservation: r,
  groupTotals,
  balanceOverride,
  totalOverride,
  roomTypeName,
  currency,
  hotelId,
  accountId,
  anchor,
  onClose,
  onSetStatus,
  onEnterAssignMode,
  lockedRooms,
  onToggleLock,
  onUnassignRoom,
  splitInfo,
  onShowSplit,
  onQuickEdit,
  onQuickView,
  canCheckOut = true,
}: {
  reservation: Reservation;
  /** tong gop ca nhom (don nhieu phong) — hien khi co > 1 phong */
  groupTotals?: { total: number; balance: number; count: number };
  balanceOverride?: number; // CASE6FIX-20261213
  totalOverride?: number;
  roomTypeName?: string;
  currency: string;
  hotelId: string;
  accountId: string;
  anchor: { x: number; y: number } | null;
  onClose: () => void;
  onSetStatus: (id: string, status: Reservation["status"]) => Promise<boolean>;
  onEnterAssignMode?: (id: string) => void;
  /** go phong da gan (chi truoc khi khach den) */
  onUnassignRoom?: (id: string) => void;
  /** phong dang khoa cua don nay (de hien nut Mo khoa) */
  lockedRooms?: string[];
  /** bam khoa/mo khoa 1 phong da gan */
  onToggleLock?: (roomNumber: string) => void;
  /** SPLITSHOW1: thong tin ky tach + tong ca ky (Cloudbeds Grand Total/Balance Due) */
  splitInfo?: { label: string; total: number; balance: number };
  onShowSplit?: () => void;
  onQuickEdit?: () => void;
  onQuickView?: () => void; // AUDIT1267: Xem nhanh (BookingDrawer ben phai)
  canCheckOut?: boolean;
}) {
  const [tab, setTab] = useState<"info" | "notes" | "guestNotes">("info");
  const router = useRouter();
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [notesError, setNotesError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  const money = (n: number) => formatMoneyExact(n, currency); // CURR3-20261218
  const totalDue = totalOverride ?? (r.totalAmount + (r.extrasTotal ?? 0)); // CASE23FIX2-20261213
  const balance = balanceOverride ?? (totalDue - r.paidAmount - (r.transferredAmount ?? 0));
  const unassignDisabledReason = r.roomNumbers.length === 0 ? undefined
    : r.status === "in_house" ? "Khách đang ở phòng này — muốn đổi phòng thì kéo sang phòng khác/Tách kỳ, không gỡ trống phòng."
    : r.status === "checked_out" ? "Đơn đã trả phòng — giữ số phòng làm lịch sử, không gỡ nữa."
    : r.status === "cancelled" || r.status === "no_show" ? "Đơn đã kết thúc — giữ số phòng làm lịch sử, không gỡ nữa."
    : (lockedRooms ?? []).length > 0 ? `Phòng ${(lockedRooms ?? []).join(", ")} đang khoá — mở khoá ở ô khoá bên dưới trước rồi mới gỡ phòng được.`
    : undefined;

  const loadNotes = async () => {
    const { data, error } = await supabase
      .from("reservation_notes")
      .select("id, author, body, created_at")
      .eq("reservation_id", r.id)
      .order("created_at", { ascending: true });
    if (error) { setNotesError(error.message); return; }
    setNotes((data ?? []).map((n) => ({
      id: n.id, author: n.author, body: n.body, createdAt: n.created_at,
    })));
  };
  useEffect(() => { loadNotes(); }, [r.id]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [notes, tab]);

  const allNotes: Note[] = [
    ...(specialRequestText(r.note)
      ? [{ id: "legacy", author: "Yêu cầu đặc biệt", body: specialRequestText(r.note), createdAt: "" }]
      : []),
    ...notes,
  ];

  const sendNote = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setNotesError("");
    const { data: userData } = await supabase.auth.getUser();
    const author = userData.user?.email ?? "Lễ tân";
    const { data, error } = await supabase
      .from("reservation_notes")
      .insert({
        hotel_id: hotelId, account_id: accountId,
        reservation_id: r.id, author, body,
      })
      .select("id, author, body, created_at")
      .single();
    setSending(false);
    if (error) { setNotesError(error.message); return; }
    if (data) {
      setNotes((prev) => [
        ...prev,
        { id: data.id, author: data.author, body: data.body, createdAt: data.created_at },
      ]);
    }
    setDraft("");
  };

  // Ghi chu KHACH (tab Ghi chu khach): ghi chu theo ho so khach (guest_notes),
  // hien o moi don cua khach — giong trang Khach hang (NOTE9), moi nhat truoc.
  const [guestNotes, setGuestNotes] = useState<GuestNote[]>([]);
  const [guestNotesError, setGuestNotesError] = useState("");
  const [guestDraft, setGuestDraft] = useState("");
  const [guestSending, setGuestSending] = useState(false);
  const loadGuestNotes = async () => {
    const key = guestKey(r.guestName, r.guestPhone ?? "");
    const { data: profs } = await supabase
      .from("guest_profiles")
      .select("id")
      .eq("hotel_id", hotelId)
      .eq("key", key)
      .limit(1);
    if (!profs?.[0]) { setGuestNotes([]); return; }
    const { data, error } = await supabase
      .from("guest_notes")
      .select("id, note, created_at")
      .eq("hotel_id", hotelId)
      .eq("guest_profile_id", profs[0].id)
      .eq("archived", false)
      .order("created_at", { ascending: false });
    if (error) { setGuestNotesError(error.message); return; }
    setGuestNotes((data ?? []).map((n) => ({ id: n.id, body: n.note, createdAt: n.created_at })));
  };
  useEffect(() => { loadGuestNotes(); }, [r.id]);
  // Ho so khach chua co thi tao moi (chi chen khi chua co — khong upsert de khoi xoa nhan cu).
  const ensureGuestProfile = async (): Promise<string | null> => {
    const key = guestKey(r.guestName, r.guestPhone ?? "");
    const { data: profs } = await supabase
      .from("guest_profiles")
      .select("id")
      .eq("hotel_id", hotelId)
      .eq("key", key)
      .limit(1);
    if (profs?.[0]) return profs[0].id as string;
    const { data, error } = await supabase
      .from("guest_profiles")
      .insert({
        id: `gp-${Date.now()}`,
        hotel_id: hotelId,
        account_id: accountId,
        key,
        name: r.guestName,
        phone_digits: (r.guestPhone ?? "").replace(/\D/g, ""),
        tags: r.tags ?? [],
      })
      .select("id")
      .single();
    if (!error && data) return data.id as string;
    const { data: retry } = await supabase
      .from("guest_profiles")
      .select("id")
      .eq("hotel_id", hotelId)
      .eq("key", key)
      .limit(1);
    return (retry?.[0]?.id as string) ?? null;
  };
  const sendGuestNote = async () => {
    const body = guestDraft.trim();
    if (!body || guestSending) return;
    setGuestSending(true);
    setGuestNotesError("");
    const pid = await ensureGuestProfile();
    if (!pid) { setGuestSending(false); setGuestNotesError("Không tạo được hồ sơ khách."); return; }
    const noteId = `gn-${Date.now()}`;
    const { error } = await supabase.from("guest_notes").insert(
      { id: noteId, hotel_id: hotelId, account_id: accountId, guest_profile_id: pid, note: body },
    );
    setGuestSending(false);
    if (error) { setGuestNotesError(error.message); return; }
    setGuestNotes((prev) => [{ id: noteId, body, createdAt: new Date().toISOString() }, ...prev]);
    setGuestDraft("");
  };

  // Vi tri popup: canh thanh vua bam, kep trong man hinh; khong co vi tri bam thi dat giua man hinh.
  const W = 580, H = 480;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const left = anchor
    ? Math.min(Math.max(anchor.x - 80, 8), Math.max(vw - W - 8, 8))
    : Math.max((vw - W) / 2, 8);
  const top = anchor
    ? anchor.y + H + 16 > vh
      ? Math.max(anchor.y - H - 16, 8)
      : anchor.y + 16
    : 80;

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        className="fixed z-50 flex flex-col overflow-hidden rounded-xl bg-surface shadow-2xl"
        style={{ width: W, maxWidth: "94vw", left, top }}
      >
        {/* header doi mau theo trang thai cua don (giong mau thanh booking) */}
        <div className={`flex items-start justify-between px-4 py-3 ${HEADER_STYLES[r.status]}`}>
          <div>
            <div className="text-base font-bold leading-tight">
              {r.guestName} – {STATUS_LABELS[r.status] ?? r.status}
            </div>
            {(r.tags ?? []).length > 0 && (
              <div className="mt-1"><GuestTagChips tags={r.tags ?? []} /></div>
            )}
            <div className="text-xs opacity-90">
              {r.id} – {getChannelName(r.channelCode)}
            </div>
          </div>
          <button onClick={onClose} className="rounded-full px-2 py-0.5 text-lg leading-none hover:bg-surface/20">✕</button>
        </div>

        <div className="grid grid-cols-[170px_1fr]">
          {/* cot trai: tom tat */}
          <div className="space-y-3 border-r border-[var(--nui-bg)] p-4 text-sm">
            <div>
              <div className="text-xs text-muted">Check-in / Out</div>
              <div className="font-medium text-ink">{fmtDate(r.checkIn)} – {fmtDate(r.checkOut)}</div>
            </div>
            {earlyCheckoutLabel(r) && <div className="rounded-lg bg-warning-soft px-2 py-1 text-xs font-semibold text-warning">{earlyCheckoutLabel(r)}{isChannelEarlyCheckout(r) ? " — phòng đã mở bán lại" : ""}</div>} {/* CASE29FIX-20261214 */}
            {lateCheckoutLabel(r, currency) && <div className="rounded-lg bg-warning-soft px-2 py-1 text-xs font-semibold text-warning">{lateCheckoutLabel(r, currency)}</div>} {/* CASE23FIX-20261213 */}
            <div>
              <div className="text-xs text-muted">Khách</div>
              <div className="font-medium text-ink">{r.guests || 1}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Tổng tiền</div>
              <div className="font-medium text-ink">{money(totalDue)}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Còn nợ</div>
              <div className={`font-bold ${balance > 0 ? "text-danger" : "text-ink"}`}>{money(balance)}</div>
            </div>
            {splitInfo && (
              <>
                <div>
                  <div className="text-xs text-muted">Tách kỳ {splitInfo.label} · Tổng cả kỳ</div>
                  <div className="font-medium text-ink">{money(splitInfo.total)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted">Còn nợ cả kỳ</div>
                  <div className={`font-bold ${splitInfo.balance > 0 ? "text-danger" : "text-ink"}`}>{money(splitInfo.balance)}</div>
                </div>
              </>
            )}
            {groupTotals && groupTotals.count > 1 && (
              <>
                <div>
                  <div className="text-xs text-muted">Tổng cả nhóm ({groupTotals.count} phòng)</div>
                  <div className="font-medium text-ink">{money(groupTotals.total)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted">Còn nợ cả nhóm</div>
                  <div className={`font-bold ${groupTotals.balance > 0 ? "text-danger" : "text-ink"}`}>{money(groupTotals.balance)}</div>
                </div>
              </>
            )}
            {r.channexBookingId && (
              <div>
                <div className="text-xs text-muted">{getChannelName(r.channelCode)} ID</div>
                <div className="font-medium text-ink">{r.channexBookingId}</div>
              </div>
            )}
          </div>

          {/* cot phai: tabs */}
          <div className="flex min-h-[300px] flex-col">
            <div className="flex gap-4 border-b border-[var(--nui-bg)] px-4 pt-3 text-sm">
              <button
                className={`pb-2 font-semibold ${tab === "info" ? "border-b-2 border-primary text-primary" : "text-muted"}`}
                onClick={() => setTab("info")}
              >Reservation</button>
              <button
                className={`pb-2 font-semibold ${tab === "notes" ? "border-b-2 border-primary text-primary" : "text-muted"}`}
                onClick={() => setTab("notes")}
              >
                Notes ({allNotes.length})
              </button>
              <button
                className={`pb-2 font-semibold ${tab === "guestNotes" ? "border-b-2 border-primary text-primary" : "text-muted"}`}
                onClick={() => setTab("guestNotes")}
              >
                Ghi chú khách ({guestNotes.length})
              </button>
            </div>

            {tab === "info" ? (
              <div className="flex-1 space-y-2 overflow-y-auto p-4 text-sm">
                {/* Nut hanh dong kieu Cloudbeds (POPUP2): link co mui ten, doi theo trang thai don. */}
                <div className="space-y-1">
                  {r.status === "pending" && (
                    <ActionLink label="Duyệt đơn" onClick={() => void onSetStatus(r.id, "confirmed")} />
                  )}
                  {r.roomNumbers.length === 0 && onEnterAssignMode && (r.status === "pending" || r.status === "confirmed") && (
                    <ActionLink label="Chọn phòng trên lịch" onClick={() => onEnterAssignMode(r.id)} />
                  )}
                  {r.status === "confirmed" && (
                    <>
                      <ActionLink label="Nhận phòng" onClick={() => void onSetStatus(r.id, "in_house")} />
                      <ActionLink
                        label="Nhận phòng & mở trang chi tiết"
                        onClick={async () => {
                          const ok = await onSetStatus(r.id, "in_house");
                          if (ok) router.push(`/${hotelId}/reservations/${r.id}`);
                        }}
                      />
                    </>
                  )}
                  {r.status === "in_house" && canCheckOut && (
                    <ActionLink label="Trả phòng" onClick={() => void onSetStatus(r.id, "checked_out")} />
                  )}
                </div>
                {/* Chi tiet dat phong (POPUP2b): bam la mo luon trang chi tiet don — khong mo rong tai cho nua. */}
                <Link
                  href={`/${hotelId}/reservations/${r.id}`}
                  className="flex w-full items-center gap-1.5 py-1 text-left text-sm font-semibold text-ink underline hover:text-primary"
                >
                  <IconChevronRight className="h-4 w-4 shrink-0" />
                  Chi tiết đặt phòng
                </Link>
                {onQuickView && (
                  <ActionLink label="Xem nhanh" onClick={onQuickView} />
                )}
                {onQuickEdit && (
                  <ActionLink label="Quick Edit" onClick={onQuickEdit} />
                )}
                {splitInfo && onShowSplit && (
                  <ActionLink label="Show Split" onClick={onShowSplit} />
                )}
                {r.roomNumbers.length > 0 && onUnassignRoom && (
                  <div>
                    <ActionLink label={`Un-assign room · Gỡ phòng ${r.roomNumbers.join(", ")}`} onClick={() => onUnassignRoom(r.id)} disabledReason={unassignDisabledReason} />
                    <p className="pl-6 text-xs leading-snug text-muted">
                      {unassignDisabledReason ?? "Chỉ bỏ số phòng vật lý; đơn vẫn giữ loại phòng, ngày và tiền. Phải gán lại phòng trước khi nhận phòng."}
                    </p>
                  </div>
                )}
              </div>
            ) : tab === "notes" ? (
              <div className="flex flex-1 flex-col overflow-hidden">
                <div ref={listRef} className="max-h-[320px] flex-1 space-y-3 overflow-y-auto p-4">
                  {allNotes.length === 0 && (
                    <p className="text-sm text-muted">Chưa có ghi chú nào cho đơn này. Gõ vào ô bên dưới để ghi chú ngay.</p>
                  )}
                  {allNotes.map((n) => (
                    <div key={n.id} className="rounded-lg bg-surface-muted px-3 py-2">
                      <div className="text-xs font-semibold text-ink">
                        {n.author}
                        {n.createdAt && <span className="ml-2 font-normal text-muted">{fmtTime(n.createdAt)}</span>}
                      </div>
                      <div className="mt-0.5 whitespace-pre-wrap text-sm text-ink">{n.body}</div>
                    </div>
                  ))}
                  {notesError && <p className="text-sm text-danger">{notesError}</p>}
                </div>
                <div className="flex gap-2 border-t border-[var(--nui-bg)] p-3">
                  <input
                    className="cb-input-pill flex-1 px-3 py-2 text-sm"
                    placeholder="Ghi chú gì đó cho đơn này… (Enter để gửi)"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") sendNote(); }}
                  />
                  <button onClick={sendNote} disabled={sending || !draft.trim()} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-40">
                    Gửi
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col overflow-hidden">
                <div className="max-h-[320px] flex-1 space-y-3 overflow-y-auto p-4">
                  {guestNotes.length === 0 && (
                    <p className="text-sm text-muted">Chưa có ghi chú nào cho khách {r.guestName}. Ghi chú ở đây sẽ hiện ở mọi đơn của khách.</p>
                  )}
                  {guestNotes.map((n) => (
                    <div key={n.id} className="rounded-lg bg-surface-muted px-3 py-2">
                      {n.createdAt && <div className="text-xs text-muted">{fmtTime(n.createdAt)}</div>}
                      <div className="mt-0.5 whitespace-pre-wrap text-sm text-ink">{n.body}</div>
                    </div>
                  ))}
                  {guestNotesError && <p className="text-sm text-danger">{guestNotesError}</p>}
                  <Link
                    href={`/${hotelId}/guests?q=${encodeURIComponent(r.guestName)}`}
                    className="block text-sm font-medium text-primary hover:underline"
                  >
                    Quản lý ghi chú ở trang Khách hàng →
                  </Link>
                </div>
                <div className="flex gap-2 border-t border-[var(--nui-bg)] p-3">
                  <input
                    className="cb-input-pill flex-1 px-3 py-2 text-sm"
                    placeholder="Ghi chú về khách này… (Enter để gửi)"
                    value={guestDraft}
                    onChange={(e) => setGuestDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") sendGuestNote(); }}
                  />
                  <button onClick={sendGuestNote} disabled={guestSending || !guestDraft.trim()} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-40">
                    Gửi
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        {/* O khoa gan phong co dinh o duoi cung popup (LOCK1d): het kieu 2 cot, rong het chieu ngang nhu Cloudbeds. */}
        {r.roomNumbers.length > 0 && onToggleLock && (
          <div className="space-y-2 border-t border-[var(--nui-bg)] p-3">
            {r.roomNumbers.map((n) => {
              const locked = (lockedRooms ?? []).includes(n);
              return (
                <button
                  key={n}
                  onClick={() => onToggleLock(n)}
                  className="flex w-full cursor-pointer items-center gap-3 rounded-lg bg-surface-muted p-3 text-left"
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface ${locked ? "text-primary" : "text-muted"}`}>
                    {locked ? <IconLock className="h-5 w-5" /> : <IconLockOpen className="h-5 w-5" />}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-ink">
                      Phòng {n} — {locked ? "Đã khoá" : "Chưa khoá"}
                    </span>
                    <span className="block text-xs text-muted">
                      {locked ? "Bấm ổ khoá để mở khoá." : "Bấm ổ khoá để khoá, tránh kéo nhầm phòng."}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

// Link hanh dong kieu Cloudbeds: mui ten + chu xanh, bam mo ra viec tuong ung.
function ActionLink({ label, onClick, disabledReason }: { label: string; onClick: () => void | Promise<void>; disabledReason?: string }) {
  return (
    <button onClick={() => { if (!disabledReason) void onClick(); }} title={disabledReason} aria-disabled={!!disabledReason} disabled={!!disabledReason} className={`flex w-full items-center gap-1.5 py-1 text-left text-sm font-medium underline ${disabledReason ? "cursor-not-allowed text-muted opacity-60" : "cursor-pointer text-ink hover:text-primary"}`}>
      <IconChevronRight className="h-4 w-4 shrink-0" />
      {label}
    </button>
  );
}

