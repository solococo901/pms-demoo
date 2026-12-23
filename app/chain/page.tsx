"use client";
// AUDIT1261-20261224 — loi doc quyen Bao cao chuoi hien loi/thu lai, khong ket luan khong quyen.
// AUDIT1260-20261224 — doanh thu chuoi quy USD ve VND 26.500, chi hien VND.
// AUDIT1259-20261224 — chi 1 nut preset ngay/thang sang tai mot thoi diem.
// AUDIT1258-20261224 — app/chain/page.tsx: Bao cao chuoi rieng (khong
// theo 1 toa): OCC tung toa da tao + doanh thu phong theo kenh.
// Mac dinh chi Admin; cap reports.chain cho vai tuy chinh thi chi thay
// cac toa duoc gan vai do. Dinh nghia tinh o lib/chain-report.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { chainHotelIds, fetchHotelAccess } from "@/lib/current-role";
import { formatMoneyExact } from "@/lib/money";
import {
  CHAIN_CHANNELS, CHAIN_USD_VND_RATE, SOLD_STATUSES, addDaysISO, chainTotal,
  computeChainReport, isISODate, monthRangeISO, nightsBetweenISO,
  type ChainBlock, type ChainHotel, type ChainHotelRow, type ChainReservation, type ChainRoom,
} from "@/lib/chain-report";
import { DatePicker } from "@/components/DatePicker";
import UserBox from "@/components/UserBox";

const MAX_NIGHTS = 366;
type Mode = "day" | "range" | "month";

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fmtDate = (iso: string) => iso.split("-").reverse().join("/");
const fmtPct = (v: number | null) =>
  v === null ? "—" : `${v.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const errText = (e: unknown) =>
  e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);

export default function ChainReportPage() {
  const today = localToday();
  const [mode, setMode] = useState<Mode>("month");
  const [day, setDay] = useState(today);
  const [rangeFrom, setRangeFrom] = useState(addDaysISO(today, -6));
  const [rangeTo, setRangeTo] = useState(today); // ngay cuoi TINH CA ngay nay
  const [month, setMonth] = useState(today.slice(0, 7));
  const [query, setQuery] = useState("");
  const [sortOcc, setSortOcc] = useState(false);
  const [rows, setRows] = useState<ChainHotelRow[] | null>(null);
  const [scopeNote, setScopeNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);

  // Khoang hieu luc [from, toExclusive) + loi chon ngay (neu co).
  const range = useMemo((): { from: string; toExclusive: string; label: string } | { error: string } => {
    if (mode === "day") {
      if (!isISODate(day)) return { error: "Chưa chọn ngày hợp lệ." };
      return { from: day, toExclusive: addDaysISO(day, 1), label: `Ngày ${fmtDate(day)}` };
    }
    if (mode === "month") {
      const m = monthRangeISO(month);
      if (!m) return { error: "Chưa chọn tháng hợp lệ." };
      const [y, mo] = month.split("-");
      return { ...m, label: `Tháng ${Number(mo)}/${y}` };
    }
    if (!isISODate(rangeFrom) || !isISODate(rangeTo)) return { error: "Chưa chọn đủ ngày bắt đầu và ngày kết thúc." };
    if (rangeTo < rangeFrom) return { error: "Ngày kết thúc đang trước ngày bắt đầu — chọn lại khoảng ngày." };
    const toExclusive = addDaysISO(rangeTo, 1);
    if (nightsBetweenISO(rangeFrom, toExclusive) > MAX_NIGHTS) {
      return { error: `Khoảng ngày tối đa ${MAX_NIGHTS} đêm — thu hẹp lại để số liệu tải đủ và đúng.` };
    }
    return { from: rangeFrom, toExclusive, label: `${fmtDate(rangeFrom)} – ${fmtDate(rangeTo)} (tính cả 2 ngày đầu/cuối)` };
  }, [mode, day, month, rangeFrom, rangeTo]);

  const load = useCallback(async () => {
    if ("error" in range) { setError(range.error); setLoading(false); return; }
    const req = ++requestRef.current;
    setLoading(true);
    setError("");
    try {
      const access = await fetchHotelAccess(true); // doc lai quyen moi nhat (vua duoc cap/thu hoi reports.chain)
      if (access.error) throw new Error(access.error); // AUDIT1261: loi doc quyen khong thanh khong co quyen chuoi
      const hotelsRes = await fetchAllPages((from, to) =>
        supabase.from("hotels").select("id, name, currency").order("name").order("id").range(from, to));
      if (hotelsRes.error) throw hotelsRes.error;
      const allHotels: ChainHotel[] = (hotelsRes.data ?? []).map((h) => ({
        id: String(h.id), name: String(h.name ?? h.id), currency: String(h.currency ?? "VND").toUpperCase(),
      }));
      const allowedIds = chainHotelIds(access, allHotels.map((h) => h.id));
      const hotels = allHotels.filter((h) => allowedIds.includes(h.id));
      if (req !== requestRef.current) return;
      setScopeNote(access.globalRole === "admin"
        ? `Admin — ${hotels.length} khách sạn đã tạo`
        : `Chỉ ${hotels.length} khách sạn được gán vai có quyền Báo cáo chuỗi`);
      if (hotels.length === 0) { setRows([]); setLoading(false); return; }

      const ids = hotels.map((h) => h.id);
      const lastNight = addDaysISO(range.toExclusive, -1);
      const [roomsRes, blocksRes, resRes, sourcesRes] = await Promise.all([
        fetchAllPages((from, to) => supabase.from("rooms")
          .select("hotel_id, number, housekeeping_status").in("hotel_id", ids)
          .order("hotel_id").order("number").range(from, to)),
        fetchAllPages((from, to) => supabase.from("room_blocks")
          .select("hotel_id, room_number, from_date, to_date, kind").in("hotel_id", ids)
          .lte("from_date", lastNight).gte("to_date", range.from)
          .order("hotel_id").order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("reservations")
          .select("id, hotel_id, status, check_in, check_out, channel_code, source_id, total_amount, nightly_rates")
          .in("hotel_id", ids).in("status", [...SOLD_STATUSES])
          .lt("check_in", range.toExclusive).gt("check_out", range.from)
          .order("hotel_id").order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("reservation_sources")
          .select("id, hotel_id, code, name").in("hotel_id", ids)
          .order("hotel_id").order("id").range(from, to)),
      ]);
      const firstError = roomsRes.error ?? blocksRes.error ?? resRes.error ?? sourcesRes.error;
      if (firstError) throw firstError;

      // reservation_rooms khong co hotel_id: lay theo ma don, chia lo
      // 200 ma/lan va phan trang tung lo — thieu 1 lo la bao loi, khong
      // hien so lieu mot phan nhu da du.
      const resIds = (resRes.data ?? []).map((r) => String(r.id));
      const roomCountByRes = new Map<string, number>();
      for (let i = 0; i < resIds.length; i += 200) {
        const chunk = resIds.slice(i, i + 200);
        const rr = await fetchAllPages((from, to) => supabase.from("reservation_rooms")
          .select("reservation_id, room_number").in("reservation_id", chunk)
          .order("reservation_id").order("room_number").range(from, to));
        if (rr.error) throw rr.error;
        for (const row of rr.data ?? []) {
          const id = String(row.reservation_id);
          roomCountByRes.set(id, (roomCountByRes.get(id) ?? 0) + 1);
        }
      }
      if (req !== requestRef.current) return;

      const sourceById = new Map<string, { code: string; name: string }>();
      for (const s of sourcesRes.data ?? []) {
        sourceById.set(String(s.id), { code: String(s.code ?? ""), name: String(s.name ?? "") });
      }
      const rooms: ChainRoom[] = (roomsRes.data ?? []).map((r) => ({
        hotelId: String(r.hotel_id), number: String(r.number),
        housekeepingStatus: String(r.housekeeping_status ?? "clean"),
      }));
      const blocks: ChainBlock[] = (blocksRes.data ?? []).map((b) => ({
        hotelId: String(b.hotel_id), roomNumber: String(b.room_number),
        fromDate: String(b.from_date), toDate: String(b.to_date), kind: String(b.kind ?? ""),
      }));
      const reservations: ChainReservation[] = (resRes.data ?? []).map((r) => {
        const src = r.source_id ? sourceById.get(String(r.source_id)) : undefined;
        return {
          id: String(r.id), hotelId: String(r.hotel_id), status: String(r.status),
          checkIn: String(r.check_in), checkOut: String(r.check_out),
          channelCode: (r.channel_code as string | null) ?? null,
          sourceCode: src?.code ?? null, sourceName: src?.name ?? null,
          totalAmount: Number(r.total_amount ?? 0),
          nightlyRates: (r.nightly_rates as Record<string, number> | null) ?? null,
          roomCount: roomCountByRes.get(String(r.id)) ?? 0,
        };
      });
      setRows(computeChainReport(hotels, rooms, blocks, reservations, range.from, range.toExclusive));
    } catch (e) {
      if (req !== requestRef.current) return;
      setRows(null);
      setError(`Chưa đọc đủ dữ liệu báo cáo chuỗi: ${errText(e)}. Kiểm tra đã chạy SQL 70 (AUDIT1258) chưa, rồi bấm Tải lại — số liệu chưa đủ nên không hiển thị một phần.`);
    } finally {
      if (req === requestRef.current) setLoading(false);
    }
  }, [range]);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const total = useMemo(() => chainTotal(rows ?? []), [rows]);
  const fallbackNights = (rows ?? []).reduce((a, r) => a + r.fallbackNights, 0);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (rows ?? []).filter((r) => !q || r.hotel.name.toLowerCase().includes(q) || r.hotel.id.toLowerCase().includes(q));
    return sortOcc
      ? [...list].sort((a, b) => (b.occupancyPct ?? -1) - (a.occupancyPct ?? -1) || a.hotel.name.localeCompare(b.hotel.name))
      : list;
  }, [rows, query, sortOcc]);

  const presetBtn = (active: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm font-semibold transition hover:brightness-95 active:scale-[0.96] ${active ? "bg-primary text-white" : "cb-btn-ghost"}`;
  const thCls = "px-3 py-3 text-right text-xs font-semibold text-muted first:text-left";
  const tdCls = "px-3 py-3 text-right tabular-nums";
  const yearNow = Number(today.slice(0, 4));
  const yesterday = addDaysISO(today, -1);
  const thisMonth = today.slice(0, 7);
  const previousMonth = addDaysISO(today.slice(0, 8) + "01", -1).slice(0, 7);
  const activePreset =
    mode === "range" ? "range"
    : mode === "day" && day === today ? "today"
    : mode === "day" && day === yesterday ? "yesterday"
    : mode === "day" ? "day"
    : month === thisMonth ? "this-month"
    : month === previousMonth ? "previous-month"
    : "month";

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-base font-bold text-white">P</div>
          <div>
            <div className="text-[15px] font-bold leading-tight text-ink">PMS Hotel</div>
            <div className="text-[11px] leading-tight text-muted">Báo cáo chuỗi</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/hotels" className="cb-btn-ghost px-3 py-1.5 text-sm font-medium">← Tất cả khách sạn</Link>
          <UserBox />
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Báo cáo chuỗi</h1>
          <p className="mt-1 text-sm text-muted">
            Công suất phòng (OCC) và doanh thu phòng theo kênh của từng khách sạn
            {"error" in range ? "" : <> · <b className="text-ink">{range.label}</b></>}
            {scopeNote ? <> · {scopeNote}</> : null}
          </p>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm khách sạn..."
          className="cb-input-pill px-4 py-2 text-sm"
          aria-label="Tìm khách sạn"
        />
      </div>

      {/* Chon ngay: 1 ngay / khoang ngay / thang */}
      <div className="cb-card mt-4 flex flex-wrap items-center gap-2 p-3">
        <button type="button" className={presetBtn(activePreset === "today")} onClick={() => { setMode("day"); setDay(today); }}>Hôm nay</button>
        <button type="button" className={presetBtn(activePreset === "yesterday")} onClick={() => { setMode("day"); setDay(yesterday); }}>Hôm qua</button>
        <span className="mx-1 h-6 w-px bg-line" aria-hidden="true" />
        <button type="button" className={presetBtn(activePreset === "this-month")} onClick={() => { setMode("month"); setMonth(thisMonth); }}>Tháng này</button>
        <button type="button" className={presetBtn(activePreset === "previous-month")} onClick={() => { setMode("month"); setMonth(previousMonth); }}>Tháng trước</button>
        <span className="mx-1 h-6 w-px bg-line" aria-hidden="true" />
        <button type="button" className={presetBtn(activePreset === "day")} onClick={() => setMode("day")}>Một ngày</button>
        <button type="button" className={presetBtn(activePreset === "range")} onClick={() => setMode("range")}>Khoảng ngày</button>
        <button type="button" className={presetBtn(activePreset === "month")} onClick={() => setMode("month")}>Tháng</button>
        <span className="mx-1 h-6 w-px bg-line" aria-hidden="true" />
        {mode === "day" && <DatePicker value={day} onChange={setDay} />}
        {mode === "range" && (
          <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
            Từ <DatePicker value={rangeFrom} onChange={setRangeFrom} />
            đến <DatePicker value={rangeTo} onChange={setRangeTo} />
            <span className="text-xs">(tính cả ngày đầu và ngày cuối)</span>
          </span>
        )}
        {mode === "month" && (
          <span className="flex items-center gap-2 text-sm">
            <select
              value={Number(month.slice(5, 7))}
              onChange={(e) => setMonth(`${month.slice(0, 4)}-${String(Number(e.target.value)).padStart(2, "0")}`)}
              className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-1.5 font-semibold text-ink transition hover:brightness-95"
              aria-label="Tháng"
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>Tháng {m}</option>)}
            </select>
            <select
              value={Number(month.slice(0, 4))}
              onChange={(e) => setMonth(`${e.target.value}-${month.slice(5, 7)}`)}
              className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-1.5 font-semibold text-ink transition hover:brightness-95"
              aria-label="Năm"
            >
              {[yearNow - 2, yearNow - 1, yearNow, yearNow + 1].map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </span>
        )}
        <button type="button" onClick={() => setReloadKey((k) => k + 1)} disabled={loading} className="cb-btn-ghost ml-auto px-3 py-1.5 text-sm disabled:opacity-50">
          {loading ? "Đang tải…" : "Tải lại"}
        </button>
      </div>

      {error && (
        <div className="cb-card mt-4 border-danger p-4 text-sm text-danger" role="alert">
          {error}
          <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="cb-btn-ghost ml-3 px-3 py-1 text-sm">Tải lại</button>
        </div>
      )}

      {!error && loading && rows === null && <p className="mt-5 text-sm text-muted">Đang tải số liệu chuỗi...</p>}

      {!error && rows !== null && rows.length === 0 && (
        <div className="cb-card mt-4 p-5 text-sm text-ink">
          <b>Bạn chưa có quyền xem báo cáo chuỗi ở khách sạn nào.</b>
          <p className="mt-1 text-muted">
            Trang này mặc định chỉ Admin xem. Muốn Quản lý tòa xem được, Admin cấp quyền
            “Xem báo cáo chuỗi” cho một vai tùy chỉnh ở trang Người dùng rồi gán vai đó cho
            các tòa được xem — khi đó chỉ các tòa được gán mới hiện ở đây.
          </p>
          <Link href="/hotels" className="mt-3 inline-block font-semibold text-primary hover:underline">← Về danh sách khách sạn</Link>
        </div>
      )}

      {!error && rows !== null && rows.length > 0 && (
        <>
          {/* Tong chuoi VND — USD quy doi co dinh */}
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="cb-card p-4">
              <div className="text-xs text-muted">OCC chung · {total.hotelCount} tòa · VND</div>
              <div className="mt-1 text-2xl font-bold text-ink">{fmtPct(total.occupancyPct)}</div>
              <div className="text-xs text-muted">{total.soldRoomNights.toLocaleString("vi-VN")} / {total.sellableRoomNights.toLocaleString("vi-VN")} đêm phòng bán được</div>
              <div className="mt-2 text-sm font-semibold text-ink">Doanh thu phòng {formatMoneyExact(total.totalRevenue, "VND")}</div>
            </div>
            <div className="cb-card p-4">
              <div className="text-xs text-muted">Sắp xếp bảng</div>
              <div className="mt-2 flex gap-2">
                <button type="button" className={presetBtn(!sortOcc)} onClick={() => setSortOcc(false)}>Tên khách sạn</button>
                <button type="button" className={presetBtn(sortOcc)} onClick={() => setSortOcc(true)}>OCC cao → thấp</button>
              </div>
              <div className="mt-2 text-xs text-muted">{visible.length} / {rows.length} khách sạn đang hiện</div>
            </div>
          </div>

          <div className="cb-card mt-4 overflow-x-auto">
            <table className="w-full min-w-[1080px] text-sm text-ink">
              <thead className="bg-primary-soft">
                <tr>
                  <th className={thCls}>Khách sạn</th>
                  <th className={thCls}>OCC</th>
                  <th className={thCls}>Đêm phòng đã bán / bán được</th>
                  {CHAIN_CHANNELS.map((c) => <th key={c.key} className={thCls}>{c.label}</th>)}
                  <th className={thCls}>Tổng doanh thu phòng</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.hotel.id} className="border-t border-[var(--nui-bg)] transition hover:bg-surface-muted">
                    <td className="px-3 py-3">
                      <div className="font-semibold">{r.hotel.name}</div>
                      <div className="text-xs text-muted">
                        {r.totalRooms} phòng
                        {r.totalRooms === 0 ? " · chưa khai phòng" : ""}
                      </div>
                    </td>
                    <td className={tdCls}>
                      <div className="font-bold">{fmtPct(r.occupancyPct)}</div>
                      <div className="ml-auto mt-1 h-2 w-24 overflow-hidden rounded-full bg-[var(--nui-bg)]">
                        <div
                          className={`h-full rounded-full ${(r.occupancyPct ?? 0) > 100 ? "bg-danger" : "bg-success"}`}
                          style={{ width: `${Math.min(r.occupancyPct ?? 0, 100)}%` }}
                        />
                      </div>
                    </td>
                    <td className={tdCls}>
                      {r.soldRoomNights.toLocaleString("vi-VN")} / {r.sellableRoomNights.toLocaleString("vi-VN")}
                      {r.unsellableRoomNights > 0 && <div className="text-xs text-muted">đã trừ {r.unsellableRoomNights.toLocaleString("vi-VN")} đêm ngừng bán/chặn</div>}
                    </td>
                    {CHAIN_CHANNELS.map((c) => (
                      <td key={c.key} className={tdCls}>
                        {r.revenueByChannel[c.key] === 0 ? <span className="text-muted">—</span> : formatMoneyExact(r.revenueByChannel[c.key], "VND")}
                      </td>
                    ))}
                    <td className={`${tdCls} font-bold`}>{formatMoneyExact(r.totalRevenue, "VND")}</td>
                  </tr>
                ))}
                {visible.length === 0 && (
                  <tr><td colSpan={4 + CHAIN_CHANNELS.length} className="px-4 py-8 text-center text-muted">Không tìm thấy khách sạn nào khớp với ô tìm kiếm.</td></tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line bg-primary-soft font-semibold">
                  <td className="px-3 py-3">Tổng VND ({total.hotelCount} tòa)</td>
                  <td className={tdCls}>{fmtPct(total.occupancyPct)}</td>
                  <td className={tdCls}>{total.soldRoomNights.toLocaleString("vi-VN")} / {total.sellableRoomNights.toLocaleString("vi-VN")}</td>
                  {CHAIN_CHANNELS.map((c) => (
                    <td key={c.key} className={tdCls}>{total.revenueByChannel[c.key] === 0 ? "—" : formatMoneyExact(total.revenueByChannel[c.key], "VND")}</td>
                  ))}
                  <td className={tdCls}>{formatMoneyExact(total.totalRevenue, "VND")}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="mt-3 space-y-1 text-xs text-muted">
            <p>
              Cách tính: OCC = đêm phòng đã bán (đơn đã xác nhận / đang ở / đã trả phòng, tính theo đêm trong khoảng đã chọn)
              ÷ đêm phòng bán được. Phòng Ngừng bán ở Buồng phòng và phòng bị chặn (Blocked Dates / Out of Service)
              không tính vào mẫu số. OCC trên 100% nghĩa là bán vượt số phòng bán được (đơn chưa gán phòng vẫn tính đã bán).
            </p>
            <p>
              Doanh thu phòng = giá từng đêm đã chốt của đơn, chỉ tính các đêm nằm trong khoảng đã chọn
              (chưa gồm dịch vụ/phí trong Folio, chưa trừ hoa hồng kênh). Cột Khác gồm Airbnb, Website, Lễ tân và các nguồn còn lại.
              {fallbackNights > 0 && <> Có {fallbackNights.toLocaleString("vi-VN")} đêm của đơn cũ thiếu giá từng đêm nên tạm chia đều tổng tiền đơn cho các đêm.</>}
            </p>
            <p>Doanh thu tòa dùng USD được quy về VND theo tỷ giá cố định 1 USD = {CHAIN_USD_VND_RATE.toLocaleString("vi-VN")}₫; toàn bộ báo cáo chuỗi chỉ hiện VND.</p>
            {loading && <p>Đang tải lại số liệu…</p>}
          </div>
        </>
      )}
    </div>
  );
}
