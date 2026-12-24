// AUDIT1266-20261224 — qua han tra van Dang o/Khach di o Buong phong, khop Dashboard Activity.
"use client";
// AUDIT1256-20261223 — Buong phong: Chua don/Dang don/Sach=housekeeping.update (hoac inspect); Ngung ban/mo ngung them availability.block; an ten khach neu khong guests.view.

// NATEUI7 — app/[hotelId]/housekeeping/page.tsx (Buong phong)
// Phong theo trang thai don phong, phong tra hom nay len dau; doi sang token toi gian 2026-11-21.
// Le tan / Buong phong doi duoc trang thai nho SQL 22; trang Loai phong van chi admin.
// HKCHAN1 — doi "Ngung ban" thi bao Channex tinh lai ton 365 ngay.
// CASE13FIX-20261213 — don dang o hien "Dang o", khong phai "Khach den".

import { useEffect, useMemo, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { useParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import type { Room } from "@/lib/mock-data";
import { queueChannexDates, rangeDates } from "@/lib/channex-outbox";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

const HK_LABELS: Record<Room["housekeepingStatus"], string> = {
  clean: "Sạch",
  dirty: "Chưa dọn",
  in_progress: "Đang dọn",
  out_of_order: "Ngừng bán",
};
const HK_BADGE: Record<Room["housekeepingStatus"], string> = {
  clean: "bg-success-soft text-success",
  dirty: "bg-danger-soft text-danger",
  in_progress: "bg-warning-soft text-warning",
  out_of_order: "bg-surface-muted text-muted",
};
// Buoc tiep theo trong vong don phong (nut chinh tren tung dong).
const NEXT_STEP: Partial<
  Record<Room["housekeepingStatus"], { to: Room["housekeepingStatus"]; label: string }>
> = {
  dirty: { to: "in_progress", label: "Bắt đầu dọn" },
  in_progress: { to: "clean", label: "Dọn xong" },
  out_of_order: { to: "dirty", label: "Đã sửa xong" },
};

type StayRow = {
  id: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  status: string;
};
type MoveKind = "arrival" | "departure" | "stayover" | "checkedout" | "none";
type MoveInfo = { kind: MoveKind; label: string; guest: string };
const MOVE_ORDER: Record<MoveKind, number> = {
  departure: 0,
  checkedout: 0,
  arrival: 1,
  stayover: 2,
  none: 3,
};
const STATUS_ORDER: Record<Room["housekeepingStatus"], number> = {
  dirty: 0,
  in_progress: 1,
  out_of_order: 2,
  clean: 3,
};
const MOVE_BADGE: Record<MoveKind, string> = {
  arrival: "bg-primary-soft text-primary",
  departure: "bg-warning-soft text-warning",
  stayover: "bg-surface-muted text-muted",
  checkedout: "bg-danger-soft text-danger",
  none: "bg-surface-muted text-muted",
};

function localISO(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}
// So phong sap xep so truoc chu sau ("101" < "101A" < "201").
function compareRoomNumbers(a: string, b: string) {
  const na = parseInt(a, 10);
  const nb = parseInt(b, 10);
  if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
  return a.localeCompare(b);
}

export default function HousekeepingPage() {
  const params = useParams();
  const HOTEL_ID =
    typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canUpdate = perms.can("housekeeping.update");
  const canInspect = perms.can("housekeeping.inspect");
  const canBlock = perms.can("availability.block");
  const canSeeGuest = perms.can("guests.view");
  // Sach la buoc cuoi cua vong don (Dọn xong) nen housekeeping.update lam duoc,
  // khop trigger SQL 68 (chi trang thai 'inspected' chua co trong UI moi can
  // housekeeping.inspect). Ngung ban/mo ngung van can availability.block,
  // va van can update/inspect vi RLS bang rooms chi cho 2 quyen do ghi.
  const canSetHK = (prev: Room["housekeepingStatus"] | undefined, next: Room["housekeepingStatus"]) =>
    (canUpdate || canInspect) &&
    (next === "out_of_order" || prev === "out_of_order" ? canBlock : true);
  const [hotelName, setHotelName] = useState("");
  const [todayStr, setTodayStr] = useState("");
  const [typeNames, setTypeNames] = useState<Record<string, string>>({});
  const [rooms, setRooms] = useState<Room[]>([]);
  const [moves, setMoves] = useState<Record<string, MoveInfo>>({});
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | Room["housekeepingStatus"]>("all");
  const [onlyDepartures, setOnlyDepartures] = useState(false);

  useEffect(() => {
    (async () => {
      const today = localISO(new Date());
      setTodayStr(today);
      const [hotelRes, typesRes, roomsRes, resRes, coRes, auditRes] = await Promise.all([
        supabase.from("hotels").select("name").eq("id", HOTEL_ID).single(),
        supabase.from("room_types").select("id, name").eq("hotel_id", HOTEL_ID),
        supabase.from("rooms").select("*").eq("hotel_id", HOTEL_ID),
        // Don dang o / sap den: ngay tra >= hom nay.
        supabase
          .from("reservations")
          .select("id, guest_name, check_in, check_out, status")
          .eq("hotel_id", HOTEL_ID)
          .in("status", ["confirmed", "in_house"])
          .gte("check_out", today),
        // Don vua tra: lay 30 ngay gan day de bat ca tra som lan tra muon trong ngay.
        supabase
          .from("reservations")
          .select("id, guest_name, check_in, check_out, status")
          .eq("hotel_id", HOTEL_ID)
          .eq("status", "checked_out")
          .gte("check_out", localISO(new Date(Date.now() - 30 * 86400000))),
        // Nhat ky tra phong 90 ngay gan day — de biet don tra som/muon tra vao ngay nao.
        supabase.from("audit_logs").select("entity_id, created_at").eq("hotel_id", HOTEL_ID).eq("action", "booking_checked_out").eq("entity_type", "reservation").gte("created_at", new Date(Date.now() - 90 * 86400000).toISOString()),
      ]);
      if (hotelRes.error || !hotelRes.data) {
        setDbError("Không tìm thấy khách sạn này trong cơ sở dữ liệu.");
        setLoading(false);
        return;
      }
      setHotelName(hotelRes.data.name);
      const names: Record<string, string> = {};
      (typesRes.data ?? []).forEach((t: { id: string; name: string }) => {
        names[t.id] = t.name;
      });
      setTypeNames(names);
      setRooms(
        (roomsRes.data ?? []).map((r) => ({
          number: r.number,
          roomTypeId: r.room_type_id,
          housekeepingStatus: (r.housekeeping_status ??
            "clean") as Room["housekeepingStatus"],
        }))
      );
      const stays: StayRow[] = [...(resRes.data ?? []), ...(coRes.data ?? [])].map((r) => ({
        id: r.id,
        guestName: r.guest_name ?? "",
        checkIn: r.check_in,
        checkOut: r.check_out,
        status: r.status,
      }));
      const stayIds = stays.map((s) => s.id);
      const { data: rr } =
        stayIds.length > 0
          ? await supabase
              .from("reservation_rooms")
              .select("reservation_id, room_number")
              .in("reservation_id", stayIds)
          : { data: [] };
      const roomOfStay: Record<string, string> = {};
      (rr ?? []).forEach((x: { reservation_id: string; room_number: string }) => {
        roomOfStay[x.reservation_id] = x.room_number;
      });
      // Ngay tra phong that theo nhat ky (gio dia phuong) — don tra som co
      // ngay tra theo don o tuong lai, don tra muon co ngay tra da qua, nhung
      // ca 2 van la "tra hom nay" neu nhat ky ghi tra vao hom nay.
      const checkoutDayByRes: Record<string, string> = {};
      for (const row of auditRes.data ?? []) {
        const d = localISO(new Date(row.created_at));
        if (!checkoutDayByRes[row.entity_id] || d > checkoutDayByRes[row.entity_id]) checkoutDayByRes[row.entity_id] = d;
      }
      // Luot o hom nay: don dang o uu tien hon don vua tra phong.
      const mv: Record<string, MoveInfo> = {};
      stays.forEach((s) => {
        const roomNumber = roomOfStay[s.id];
        if (!roomNumber) return;
        const current =
          (s.status === "in_house") || // AUDIT1266: qua han tra van dang o
          (s.status === "confirmed" && s.checkIn <= today && today < s.checkOut);
        const checkedOutToday = s.status === "checked_out" && (s.checkOut === today || checkoutDayByRes[s.id] === today);
        if (!current && !checkedOutToday) return;
        const prev = mv[roomNumber];
        if (prev && prev.kind !== "checkedout") return;
        if (current) {
          const kind: MoveKind =
            s.status === "in_house"
              ? s.checkOut <= today
                ? "departure"
                : "stayover"
              : "arrival";
          const label =
            kind === "arrival"
              ? "Khách đến"
              : kind === "departure"
                ? "Khách đi"
                : "Đang ở";
          mv[roomNumber] = { kind, label, guest: s.guestName };
        } else {
          mv[roomNumber] = { kind: "checkedout", label: "Đã trả phòng", guest: s.guestName };
        }
      });
      setMoves(mv);
      setLoading(false);
    })();
  }, [HOTEL_ID]);

  async function setHK(roomNumber: string, next: Room["housekeepingStatus"]) {
    const prevForPerm = rooms.find((r) => r.number === roomNumber)?.housekeepingStatus;
    if (!canSetHK(prevForPerm, next)) { setDbError(next === "out_of_order" || prevForPerm === "out_of_order" ? "Ngừng bán/mở ngừng bán cần quyền chặn phòng — buồng phòng không làm được." : "Vai của bạn không có quyền cập nhật trạng thái dọn."); return; }
    setBusy(roomNumber);
    setDbError("");
    const prevStatus = rooms.find((r) => r.number === roomNumber)?.housekeepingStatus;
    const { data: updated, error } = await supabase
      .from("rooms")
      .update({ housekeeping_status: next })
      .eq("hotel_id", HOTEL_ID)
      .eq("number", roomNumber)
      .select("number");
    setBusy(null);
    // RLS chan ghi thi Supabase khong bao loi ma tra 0 dong — phai kiem tra
    // so dong that, khong thi giao dien hien da doi nhung tai lai lai cu.
    if (error || !updated || updated.length === 0) {
      setDbError(
        "Không đổi được trạng thái phòng" +
          (error ? ": " + error.message : " (cơ sở dữ liệu không ghi dòng nào)") +
          " — kiểm tra vai của bạn ở tòa này có quyền Cập nhật trạng thái dọn và SQL 68 đã chạy chưa."
      );
      return;
    }
    setRooms((prev) =>
      prev.map((r) =>
        r.number === roomNumber ? { ...r, housekeepingStatus: next } : r
      )
    );
    // "Ngung ban" tru ton ban duoc nen phai bao Channex tinh lai
    // (truoc day doi o day khong gui gi sang Channex).
    if (prevStatus === "out_of_order" || next === "out_of_order") {
      const from = localISO(new Date());
      const to = localISO(new Date(Date.now() + 364 * 86400000));
      queueChannexDates(rangeDates(from, to));
    }
  }

  const counts = useMemo(() => {
    const c: Record<Room["housekeepingStatus"], number> = {
      clean: 0,
      dirty: 0,
      in_progress: 0,
      out_of_order: 0,
    };
    rooms.forEach((r) => {
      c[r.housekeepingStatus] += 1;
    });
    return c;
  }, [rooms]);
  const departuresToday = useMemo(
    () =>
      rooms.filter((r) => {
        const k = moves[r.number]?.kind;
        return k === "departure" || k === "checkedout";
      }).length,
    [rooms, moves]
  );

  const visible = useMemo(() => {
    const list = rooms.filter((r) => {
      if (filter !== "all" && r.housekeepingStatus !== filter) return false;
      if (onlyDepartures) {
        const k = moves[r.number]?.kind;
        if (k !== "departure" && k !== "checkedout") return false;
      }
      return true;
    });
    return [...list].sort(
      (a, b) =>
        MOVE_ORDER[moves[a.number]?.kind ?? "none"] -
          MOVE_ORDER[moves[b.number]?.kind ?? "none"] ||
        STATUS_ORDER[a.housekeepingStatus] - STATUS_ORDER[b.housekeepingStatus] ||
        compareRoomNumbers(a.number, b.number)
    );
  }, [rooms, moves, filter, onlyDepartures]);

  const chipCls = (active: boolean) =>
    `rounded-full border px-3 py-1.5 text-sm ${
      active
        ? "border-primary bg-primary font-semibold text-white"
        : "border-line bg-surface text-ink hover:border-primary"
    }`;

  if (loading) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-ink">Buồng phòng</h1>
        <p className="mt-2 text-sm text-muted">Đang tải danh sách phòng…</p>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-bold text-ink">Buồng phòng</h1>
      <p className="mt-1 text-sm text-muted">
        {hotelName} · Hôm nay {fmtDate(todayStr)} · {rooms.length} phòng ·{" "}
        <b className="text-danger">{counts.dirty} chưa dọn</b> ·{" "}
        {counts.in_progress} đang dọn · {counts.clean} sạch ·{" "}
        {counts.out_of_order} ngừng bán · {departuresToday} phòng trả hôm nay
      </p>
      <p className="mt-1 text-sm text-muted">
        Phòng trả hôm nay xếp lên đầu — dọn xong bấm “Dọn xong”, phòng sạch cho lễ
        tân gán. Chặn phòng theo ngày (bảo trì, chủ giữ) làm ở{" "}
        {canBlock ? <Link href={`/${HOTEL_ID}/inventory`} className="text-primary underline">Chặn phòng &amp; Đóng bán</Link> : "Chặn phòng & Đóng bán (FO/Supervisor)"}
        .
      </p>

      {!perms.loading && !canUpdate && !canInspect && (
        <div className="mt-4 rounded-lg border border-warning bg-warning-soft p-3 text-sm text-warning">
          Vai của bạn ở tòa này{perms.roleName ? ` (${perms.roleName})` : ""} chưa có quyền
          Cập nhật trạng thái dọn nên các nút dọn phòng đang bị khóa — nhờ Admin gán vai
          Buồng phòng / FO hoặc cấp quyền housekeeping.update cho vai này.
        </div>
      )}

      {dbError && (
        <div className="mt-4 rounded-lg border border-danger bg-danger-soft p-3 text-sm text-danger">
          {dbError}
        </div>
      )}

      {/* Bo loc */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(["all", "dirty", "in_progress", "clean", "out_of_order"] as const).map(
          (s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilter(s)}
              className={chipCls(filter === s)}
            >
              {s === "all"
                ? `Tất cả (${rooms.length})`
                : `${HK_LABELS[s]} (${counts[s]})`}
            </button>
          )
        )}
        <label className="ml-2 flex cursor-pointer items-center gap-1.5 text-sm text-ink">
          <input
            type="checkbox"
            checked={onlyDepartures}
            onChange={(e) => setOnlyDepartures(e.target.checked)}
          />
          Chỉ phòng trả hôm nay ({departuresToday})
        </label>
      </div>

      {/* Bang phong */}
      <div className="cb-card mt-4 overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b-2 border-line text-left text-muted">
              <th className="px-4 py-3 font-semibold">Phòng</th>
              <th className="px-4 py-3 font-semibold">Loại phòng</th>
              <th className="px-4 py-3 font-semibold">Hôm nay</th>
              <th className="px-4 py-3 font-semibold">Khách</th>
              <th className="px-4 py-3 font-semibold">Trạng thái</th>
              <th className="px-4 py-3 text-right font-semibold">Đổi trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted">
                  Không có phòng nào khớp bộ lọc.
                </td>
              </tr>
            )}
            {visible.map((r) => {
              const mv = moves[r.number] ?? { kind: "none" as MoveKind, label: "—", guest: "" };
              const next = NEXT_STEP[r.housekeepingStatus];
              const isBusy = busy === r.number;
              return (
                <tr
                  key={r.number}
                  className="border-b border-line last:border-0"
                >
                  <td className="px-4 py-3 font-bold text-ink">{r.number}</td>
                  <td className="px-4 py-3 text-ink">
                    {typeNames[r.roomTypeId] ?? r.roomTypeId}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${MOVE_BADGE[mv.kind]}`}
                    >
                      {mv.label}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-ink">{canSeeGuest ? mv.guest || "—" : "—"}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${HK_BADGE[r.housekeepingStatus]}`}
                    >
                      {HK_LABELS[r.housekeepingStatus]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-2">
                      {r.housekeepingStatus === "clean" ? (
                        <button
                          type="button"
                          disabled={isBusy || !canSetHK(r.housekeepingStatus, "dirty")}
                          onClick={() => setHK(r.number, "dirty")}
                          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink hover:border-primary disabled:opacity-50"
                        >
                          Đánh dấu chưa dọn
                        </button>
                      ) : (
                        next && (
                          <button
                            type="button"
                            disabled={isBusy || !canSetHK(r.housekeepingStatus, next.to)}
                            onClick={() => setHK(r.number, next.to)}
                            className="cb-btn-primary px-3 py-1.5 text-sm disabled:opacity-50"
                          >
                            {next.label}
                          </button>
                        )
                      )}
                      <select
                        value={r.housekeepingStatus}
                        disabled={isBusy || !(canUpdate || canInspect)}
                        onChange={(e) =>
                          setHK(r.number, e.target.value as Room["housekeepingStatus"])
                        }
                        className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm outline-none focus:border-primary disabled:opacity-50"
                        title="Đổi thẳng sang trạng thái khác"
                      >
                        {(Object.keys(HK_LABELS) as Room["housekeepingStatus"][]).map(
                          (s) => (
                            <option key={s} value={s} disabled={s !== r.housekeepingStatus && !canSetHK(r.housekeepingStatus, s)}>
                              {HK_LABELS[s]}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                    {r.housekeepingStatus === "out_of_order" && (
                      <div className="mt-1 text-xs text-muted">
                        Phòng này không bán được — sửa xong bấm “Đã sửa xong”, phòng
                        chuyển sang Chưa dọn để dọn lại trước khi bán.
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
