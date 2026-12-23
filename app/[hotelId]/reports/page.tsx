"use client";
// AUDIT1258-20261224 — dem da ban/OCC/doanh thu dem dong bo Bao cao chuoi (lib/chain-report): chi confirmed/in_house/checked_out, cat theo khoang ngay, mau so tru Ngung ban HK + ca 2 loai chan.
// AUDIT1256-20261223 — Bao cao: reports.view van hanh, reports.financial tien, reports.export CSV/in.
// AUDIT1253-20261222 — doanh thu dem theo gia da chot; con no dung cong thuc Folio.
// CASE40FIX2-20261215 — khach bo di con no: admin xac nhan, AR khach, phong Chua don; tra phong thuong van chan no tuyet doi.
// CASE24FIX-20261213 — doanh thu phong Folio tinh 1 lan theo ngay ghi dong.
// SPLITFIX1 — loader phan trang + doc split fields.
// REPORTS6 — app/[hotelId]/reports/page.tsx (Bao cao, gon lai)
// REPORTS6: sua 2 loi gach do STATUS_LABELS[r.status] (status doc tu DB la chuoi thuong, khong phai kieu ReservationStatus) + sua dau xuong dong CSV (truc day ghi chu "\n" vao file).
// REPORTS5: them Bao cao quan ly (den/di/huy/khong den/con no), danh sach khach den-di trong ngay (in + CSV), xuat CSV doanh thu theo ngay.
// Loc ngay dung DateRangePicker cua app (hien dd/MM/yyyy) + cac nut chon nhanh: Hom nay, Hom qua, 7/30 ngay qua, Thang nay, Tat ca.

import { useEffect, useMemo, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { CHANNELS, getChannelName, type FolioItem, type Reservation, type ReservationStatus } from "@/lib/mock-data";
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import { folioExtrasTotal, folioServiceVatTotal, terminalFolioTotals } from "@/lib/booking-rules"; // AUDIT1253-20261222
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { isSoldStatus, nightlyRevenueForDate, nightsBetweenISO, unsellableRoomNumbersOn, type ChainBlock, type ChainRoom } from "@/lib/chain-report"; // AUDIT1258-20261224
import { currentHotelId } from "@/lib/current-hotel";
import { useParams } from "next/navigation";
import { DatePicker, DateRangePicker } from "@/components/DatePicker";
import { STATUS_LABELS } from "@/components/ReservationBar";


// Commission % per channel — mirrors the Channels page.
const COMMISSION: Record<string, number> = {
  website: 0,
  frontdesk: 0,
  booking_com: 15,
  expedia: 18,
  airbnb: 14,
  agoda: 16,
};

const DAY_MS = 86_400_000;
const toTime = (d: string) => new Date(d + "T00:00:00Z").getTime();
const toISO = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => toISO(toTime(d) + n * DAY_MS);
const fmt = (n: number, currency = "VND") => formatMoneyExact(n, currency); // CURR3-20261218
const fmtDate = (d: string) => d.split("-").reverse().join("/");

// Nut chon nhanh khoang ngay (to la ngay tra phong, khong tinh dem do).
const PRESETS = [
  { key: "today", label: "Hôm nay" },
  { key: "yesterday", label: "Hôm qua" },
  { key: "7d", label: "7 ngày qua" },
  { key: "30d", label: "30 ngày qua" },
  { key: "month", label: "Tháng này" },
  { key: "all", label: "Tất cả" },
];

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

type DbReservation = {
  id: string;
  guest_name: string;
  guest_phone: string;
  channel_code: string;
  check_in: string;
  check_out: string;
  total_amount: number;
  paid_amount: number;
  status: string;
  split_stay_id?: string | null;
  split_index?: number | null;
  channex_booking_id?: string | null;
  payment_collector?: string | null;
  group_id?: string | null;
  nightly_rates?: Record<string, number> | null; // AUDIT1253
};

export default function ReportsPage() {
  // Khach san lay tu URL khi co, khong thi dung khach san da luu theo tab.
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canFinancial = perms.can("reports.financial");
  const canExport = perms.can("reports.export");
  const fmtMoney = (n: number) => canFinancial ? fmt(n, currency) : "—";
  const [reservations, setReservations] = useState<DbReservation[] | null>(null);
  const [folioItems, setFolioItems] = useState<FolioItem[]>([]); // CASE6FIX-20261213
  const [arEntries, setArEntries] = useState<{ reservationId: string; debtorType: string; amount: number; paidAmount: number; status: string }[]>([]); // CASE40FIX2-20261215
  const [roomsByReservation, setRoomsByReservation] = useState<Record<string, number>>({});
  const [roomsListByReservation, setRoomsListByReservation] = useState<Record<string, string[]>>({});
  const [opsDate, setOpsDate] = useState(() => localToday());
  const [roomsList, setRoomsList] = useState<ChainRoom[]>([]); // AUDIT1258-20261224
  const [blocksList, setBlocksList] = useState<ChainBlock[]>([]); // AUDIT1258-20261224
  const [error, setError] = useState("");
  const [currency, setCurrency] = useState("VND"); // CURR3-20261218
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    (async () => {
      const [hotelRes, res, rr, rooms, folio, ar, blocks] = await Promise.all([
        supabase.from("hotels").select("currency").eq("id", HOTEL_ID).maybeSingle(),
        fetchAllPages((from, to) => supabase.from("reservations").select("id, guest_name, guest_phone, channel_code, check_in, check_out, total_amount, paid_amount, status, split_stay_id, split_index, channex_booking_id, payment_collector, group_id, nightly_rates").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("reservation_rooms").select("reservation_id, room_number").order("reservation_id").order("room_number").range(from, to)),
        fetchAllPages((from, to) => supabase.from("rooms").select("number, housekeeping_status").eq("hotel_id", HOTEL_ID).order("number").range(from, to)), // AUDIT1258-20261224
        fetchAllPages((from, to) => supabase.from("folio_items").select("*").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("ar_entries").select("reservation_id, debtor_type, amount, paid_amount, status").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("room_blocks").select("room_number, from_date, to_date, kind").eq("hotel_id", HOTEL_ID).order("id").range(from, to)), // AUDIT1258-20261224
      ]);
      if (hotelRes.data?.currency) setCurrency(hotelRes.data.currency as string);
      if (res.error || rr.error || rooms.error || blocks.error) {
        setError(((res.error ?? rr.error ?? rooms.error ?? blocks.error) as { message?: string } | null)?.message ?? "Không đọc được dữ liệu");
        return;
      }
      const counts: Record<string, number> = {};
      const lists: Record<string, string[]> = {};
      for (const row of rr.data ?? []) {
        counts[row.reservation_id] = (counts[row.reservation_id] ?? 0) + 1;
        (lists[row.reservation_id] ??= []).push(row.room_number);
      }
      setRoomsByReservation(counts);
      setRoomsListByReservation(lists);
      setRoomsList((rooms.data ?? []).map((r) => ({ hotelId: HOTEL_ID, number: String(r.number), housekeepingStatus: String(r.housekeeping_status ?? "clean") }))); // AUDIT1258-20261224
      setBlocksList((blocks.data ?? []).map((b) => ({ hotelId: HOTEL_ID, roomNumber: String(b.room_number), fromDate: String(b.from_date), toDate: String(b.to_date), kind: String(b.kind ?? "") }))); // AUDIT1258-20261224
      const list = (res.data ?? []) as DbReservation[];
      setReservations(list);
      setArEntries(((ar.data ?? []) as any[]).map((e) => ({ reservationId: e.reservation_id, debtorType: e.debtor_type, amount: Number(e.amount), paidAmount: Number(e.paid_amount), status: e.status })));
      setFolioItems(((folio.data ?? []) as any[]).map((f) => ({ id: f.id, reservationId: f.reservation_id, date: f.date, label: f.label, amount: Number(f.amount), method: f.method ?? undefined, voided: f.voided ?? undefined, kind: f.kind ?? undefined, postedAt: f.posted_at ?? undefined, taxAmount: f.tax_amount ?? undefined, taxCode: f.tax_code ?? undefined })));
      // Mac dinh: khoang ngay = toan bo du lieu (don hop le dau tien -> don cuoi cung).
      const vv = list.filter((r) => !["cancelled", "no_show"].includes(r.status));
      if (vv.length > 0) {
        setFrom(vv.reduce((a, r) => (r.check_in < a ? r.check_in : a), vv[0].check_in));
        setTo(vv.reduce((a, r) => (r.check_out > a ? r.check_out : a), vv[0].check_out));
      }
    })();
  }, []);

  const valid = useMemo(
    () => (reservations ?? []).filter((r) => !["cancelled", "no_show"].includes(r.status)),
    [reservations]
  );
  const terminalOf = (r: DbReservation) => terminalFolioTotals({ id: r.id, status: r.status, channelCode: r.channel_code, checkIn: r.check_in, checkOut: r.check_out, totalAmount: r.total_amount, paidAmount: r.paid_amount, channexBookingId: r.channex_booking_id ?? undefined, paymentCollector: (r.payment_collector ?? "hotel_collect") as Reservation["paymentCollector"], groupId: r.group_id ?? undefined } as Reservation, folioItems.filter((f) => f.reservationId === r.id));
  const terminalRows = (reservations ?? []).filter((r) => ["cancelled", "no_show"].includes(r.status));
  // CASE24FIX-20261213: don hop le, doanh thu phong nam o Folio (dem chua o
  // giu tien / ghi tay) khong nam trong total_amount. Don huy/no-show da
  // tinh qua terminalOf nen loai ra de khong trung.
  const validIds = new Set(valid.filter((r) => isSoldStatus(r.status)).map((r) => r.id)); // AUDIT1258-20261224: doanh thu phong Folio chi cua don da ban
  const roomRevenueItems = folioItems.filter((f) => validIds.has(f.reservationId) && f.kind === "room_revenue" && !f.voided && !f.method);
  const roomRevenueOf = (id: string) => roomRevenueItems.filter((f) => f.reservationId === id).reduce((a, f) => a + f.amount, 0);
  const roomRevenueInRange = (channel?: string) => roomRevenueItems.filter((f) => f.date >= rangeFrom && f.date < rangeTo && (!channel || valid.find((r) => r.id === f.reservationId)?.channel_code === channel)).reduce((a, f) => a + f.amount, 0);
  const roomsOfRes = (r: DbReservation) => Math.max(1, roomsByReservation[r.id] ?? 0);
  // AUDIT1253: doanh thu 1 dem theo gia da chot tung dem (nightly_rates),
  // khong chia deu total_amount — don Override/mixed-rate khop Folio.
  // Thieu snapshot (don cu) moi chia deu nhu cu.
  // AUDIT1258-20261224: dung chung ham doanh thu dem voi /chain.
  const nightlyRevenueOf = (r: DbReservation, d: string) =>
    nightlyRevenueForDate({ checkIn: r.check_in, checkOut: r.check_out, totalAmount: r.total_amount, nightlyRates: r.nightly_rates ?? null }, d).amount;
  // AUDIT1253: con phai thu dung cong thuc Folio (tien phong + dich vu +
  // VAT dich vu - da thu - da chuyen), khong chi total_amount.
  const folioDueOf = (r: DbReservation) => {
    const items = folioItems.filter((f) => f.reservationId === r.id);
    return r.total_amount + folioExtrasTotal(items) + folioServiceVatTotal(items); // folioExtrasTotal da gom room_revenue
  };

  // Khoang ngay hieu luc (o trong = toan bo du lieu).
  const rangeFrom = from || (valid.length > 0 ? valid.reduce((a, r) => (r.check_in < a ? r.check_in : a), valid[0].check_in) : "");
  const rangeTo = to || (valid.length > 0 ? valid.reduce((a, r) => (r.check_out > a ? r.check_out : a), valid[0].check_out) : "");
  const rangeValid = useMemo(
    () => valid.filter((r) => r.check_in < rangeTo && rangeFrom < r.check_out),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [valid, rangeFrom, rangeTo]
  );

  // AUDIT1258-20261224: don da ban trong khoang + dem phong cat theo khoang.
  const rangeSold = useMemo(() => rangeValid.filter((r) => isSoldStatus(r.status)), [rangeValid]);
  const clippedRoomNightsOf = (r: DbReservation) => {
    const clipFrom = r.check_in > rangeFrom ? r.check_in : rangeFrom;
    const clipTo = r.check_out < rangeTo ? r.check_out : rangeTo;
    return Math.max(nightsBetweenISO(clipFrom, clipTo), 0) * roomsOfRes(r);
  };

  const resetRange = () => {
    if (valid.length === 0) {
      setFrom("");
      setTo("");
      return;
    }
    setFrom(valid.reduce((a, r) => (r.check_in < a ? r.check_in : a), valid[0].check_in));
    setTo(valid.reduce((a, r) => (r.check_out > a ? r.check_out : a), valid[0].check_out));
  };

  const applyPreset = (key: string) => {
    const today = localToday();
    if (key === "today") {
      setFrom(today);
      setTo(addDays(today, 1));
    } else if (key === "yesterday") {
      setFrom(addDays(today, -1));
      setTo(today);
    } else if (key === "7d") {
      setFrom(addDays(today, -6));
      setTo(addDays(today, 1));
    } else if (key === "30d") {
      setFrom(addDays(today, -29));
      setTo(addDays(today, 1));
    } else if (key === "month") {
      const [y, m] = today.split("-").map(Number);
      setFrom(today.slice(0, 8) + "01");
      setTo(toISO(Date.UTC(y, m, 1)));
    } else {
      resetRange();
    }
  };

  const kpi = useMemo(() => {
    const revenue = rangeSold.reduce((a, r) => a + r.total_amount, 0) + roomRevenueInRange() + terminalRows.filter((r) => r.check_in >= rangeFrom && r.check_in < rangeTo).reduce((a, r) => a + terminalOf(r).totalDue, 0);
    const roomNights = rangeSold.reduce((a, r) => a + clippedRoomNightsOf(r), 0); // AUDIT1258-20261224
    const collected = rangeSold.reduce((a, r) => a + r.paid_amount, 0);
    return {
      revenue,
      orders: rangeSold.length,
      roomNights,
      adr: roomNights > 0 ? roundMoney(revenue / roomNights, currency) : 0,
      collected,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeSold, roomsByReservation, folioItems, reservations, rangeFrom, rangeTo]);

  const byChannel = useMemo(
    () =>
      CHANNELS.map((c) => {
        const rows = rangeSold.filter((r) => r.channel_code === c.code); // AUDIT1258-20261224
        const revenue = rows.reduce((a, r) => a + r.total_amount, 0) + roomRevenueInRange(c.code) + terminalRows.filter((r) => r.channel_code === c.code && r.check_in >= rangeFrom && r.check_in < rangeTo).reduce((a, r) => a + terminalOf(r).totalDue, 0);
        const roomNights = rows.reduce((a, r) => a + clippedRoomNightsOf(r), 0); // AUDIT1258-20261224
        const commission = roundMoney((revenue * (COMMISSION[c.code] ?? 0)) / 100, currency);
        return {
          code: c.code,
          name: c.name,
          orders: rows.length,
          roomNights,
          revenue,
          share: kpi.revenue > 0 ? (revenue / kpi.revenue) * 100 : 0,
          commissionPct: COMMISSION[c.code] ?? 0,
          commission,
          net: revenue - commission,
        };
      })
        .filter((c) => c.orders > 0)
        .sort((a, b) => b.revenue - a.revenue),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rangeSold, kpi.revenue, roomsByReservation, rangeFrom, rangeTo]
  );

  const byDay = useMemo(() => {
    if (!rangeFrom || !rangeTo || rangeTo <= rangeFrom) return [];
    // AUDIT1258-20261224: khoang <=366 dem thi liet ke du moi dem trong
    // khoang (khop /chain); khoang dai hon (Tat ca) moi cat theo span don.
    let start = rangeFrom;
    let end = rangeTo;
    if (nightsBetweenISO(rangeFrom, rangeTo) > 366) {
      if (rangeSold.length === 0) return [];
      const first = rangeSold.reduce((a, r) => (r.check_in < a ? r.check_in : a), rangeSold[0].check_in);
      const lastCheckout = rangeSold.reduce((a, r) => (r.check_out > a ? r.check_out : a), rangeSold[0].check_out);
      start = first < rangeFrom ? rangeFrom : first;
      end = lastCheckout < rangeTo ? lastCheckout : rangeTo;
    }
    const days: { date: string; roomNights: number; sellable: number; revenue: number; occupancy: number }[] = [];
    for (let d = start; d < end; d = addDays(d, 1)) {
      let roomNights = 0;
      let revenue = 0;
      for (const r of rangeSold) {
        if (r.check_in <= d && d < r.check_out) {
          roomNights += roomsOfRes(r);
          revenue += nightlyRevenueOf(r, d);
        }
      }
      revenue += roomRevenueItems.filter((f) => f.date === d).reduce((a, f) => a + f.amount, 0);
      const sellable = Math.max(roomsList.length - unsellableRoomNumbersOn(roomsList, blocksList, d).size, 0);
      days.push({ date: d, roomNights, sellable, revenue: roundMoney(revenue, currency), occupancy: sellable > 0 ? (roomNights / sellable) * 100 : 0 });
    }
    return days;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeSold, roomsList, blocksList, roomsByReservation, rangeFrom, rangeTo]);

  const totalCommission = byChannel.reduce((a, c) => a + c.commission, 0);
  const chTotal = byChannel.reduce(
    (a, c) => ({ orders: a.orders + c.orders, roomNights: a.roomNights + c.roomNights, revenue: a.revenue + c.revenue, net: a.net + c.net }),
    { orders: 0, roomNights: 0, revenue: 0, net: 0 }
  );
  const dayTotal = byDay.reduce(
    (a, d) => ({ roomNights: a.roomNights + d.roomNights, sellable: a.sellable + d.sellable, revenue: a.revenue + d.revenue }),
    { roomNights: 0, sellable: 0, revenue: 0 }
  );
  // AUDIT1258-20261224: OCC trung binh = tong dem da ban / tong dem ban duoc.
  const dayAvgOcc = dayTotal.sellable > 0 ? (dayTotal.roomNights / dayTotal.sellable) * 100 : 0;

  // Bao cao quan ly: so lieu van hanh trong khoang ngay da chon (don huy /
  // khong den tinh tren TOAN BO don, khong chi don hop le).
  const mgr = useMemo(() => {
    const all = reservations ?? [];
    const inRange = (r: DbReservation) => r.check_in < rangeTo && rangeFrom < r.check_out;
    return {
      arrivals: rangeValid.filter((r) => r.check_in >= rangeFrom && r.check_in < rangeTo).length,
      departures: rangeValid.filter((r) => r.check_out > rangeFrom && r.check_out <= rangeTo).length,
      inHouse: rangeValid.length,
      cancelled: all.filter((r) => r.status === "cancelled" && inRange(r)).length,
      noShow: all.filter((r) => r.status === "no_show" && inRange(r)).length,
      occupancy: dayAvgOcc,
      outstanding: rangeValid.reduce((a, r) => a + Math.max(folioDueOf(r) - r.paid_amount - arEntries.filter((e) => e.reservationId === r.id).reduce((x, e) => x + e.amount, 0), 0), 0) + terminalRows.filter((r) => inRange(r)).reduce((a, r) => a + Math.max(terminalOf(r).balance, 0), 0),
      net: chTotal.net,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservations, rangeValid, rangeFrom, rangeTo, dayAvgOcc, chTotal.net]);

  // Khach den / di trong 1 ngay (mac dinh hom nay) — de in va xuat CSV.
  const arrivalsToday = valid.filter((r) => r.check_in === opsDate);
  const departuresToday = valid.filter((r) => r.check_out === opsDate);
  const roomsOf = (r: DbReservation) => (roomsListByReservation[r.id] ?? []).join(", ") || "chưa xếp phòng";
  const arTransferredOf = (id: string) => arEntries.filter((e) => e.reservationId === id).reduce((a, e) => a + e.amount, 0);
  const guestDebtOpen = arEntries.filter((e) => e.debtorType === "guest" && e.status === "open").reduce((a, e) => a + Math.max(0, e.amount - e.paidAmount), 0);
  const channelDebtOpen = arEntries.filter((e) => e.debtorType !== "guest" && e.status === "open").reduce((a, e) => a + Math.max(0, e.amount - e.paidAmount), 0);
  const balanceOf = (r: DbReservation) => ["cancelled", "no_show"].includes(r.status) ? Math.max(terminalOf(r).balance, 0) : Math.max(folioDueOf(r) - r.paid_amount - arTransferredOf(r.id), 0); // AUDIT1253-20261222
  // Nhan trang thai tieng Viet: status doc tu DB la chuoi thuong nen phai ep
  // ve kieu ReservationStatus truoc khi tra trong bang STATUS_LABELS.
  const statusLabel = (s: string) => STATUS_LABELS[s as ReservationStatus] ?? s;

  const downloadCsv = (filename: string, header: string, lines: string[]) => {
    if (!canExport) return;
    const blob = new Blob(["\ufeff" + [header, ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };
  const exportDayCsv = () => {
    if (!canExport || !canFinancial) return;
    downloadCsv(
      `doanh-thu-theo-ngay-${rangeFrom}-den-${rangeTo}.csv`,
      "Ngày,Đêm phòng đã bán,Đêm phòng bán được,Công suất %,Doanh thu đêm",
      byDay.map((d) => `${d.date},${d.roomNights},${d.sellable},${d.occupancy.toLocaleString("vi-VN", { maximumFractionDigits: 1 })},${d.revenue}`)
    );
  };
  const exportOpsCsv = () => {
    if (!canExport) return;
    const row = (kind: string, r: DbReservation) =>
      [kind, `"${r.guest_name}"`, `"${roomsOf(r)}"`, r.check_in, r.check_out, getChannelName(r.channel_code), statusLabel(r.status), folioDueOf(r), r.paid_amount, balanceOf(r)].join(",");
    downloadCsv(
      `khach-den-di-${opsDate}.csv`,
      "Loại,Khách,Phòng,Nhận phòng,Trả phòng,Kênh,Trạng thái,Tổng tiền,Đã thu,Còn nợ",
      [...arrivalsToday.map((r) => row("Đến", r)), ...departuresToday.map((r) => row("Đi", r))]
    );
  };

  const cardCls = "cb-card p-4";
  const thCls = "px-3 py-3 text-left text-xs font-semibold text-muted";
  const tdCls = "px-3 py-3";

  if (error) {
    return (
      <div>
        <h1 className="text-xl font-bold text-ink">Báo cáo</h1>
        <div className="cb-card mt-5 border-danger p-4 text-sm text-danger">
          Không đọc được dữ liệu từ Supabase: {error}
          <div className="mt-1 text-muted">Kiểm tra lại file .env.local (URL + anon key) và nhớ khởi động lại npm run dev sau khi sửa .env.local.</div>
        </div>
      </div>
    );
  }

  if (reservations === null) {
    return (
      <div>
        <h1 className="text-xl font-bold text-ink">Báo cáo</h1>
        <p className="mt-5 text-sm text-muted">Đang tải dữ liệu từ Supabase...</p>
      </div>
    );
  }

  if (!perms.loading && !perms.can("reports.view")) return (<div><h1 className="text-xl font-bold text-ink">Báo cáo</h1><p className="mt-4 rounded-lg bg-warning-soft px-4 py-3 text-sm">Vai của bạn không có quyền xem báo cáo.</p></div>);
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Báo cáo</h1>
          <p className="text-sm text-muted">Doanh thu theo kênh và theo ngày. Không tính đơn đã huỷ / khách không đến.</p>
        </div>
        <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} fromLabel="ngày bắt đầu" toLabel="ngày kết thúc" />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Nhanh:</span>
        {PRESETS.map((p) => (
          <button key={p.key} type="button" onClick={() => applyPreset(p.key)} className="cb-btn-ghost px-3 py-1.5 text-sm">
            {p.label}
          </button>
        ))}
      </div>

      {/* KPI cards */}
      <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className={cardCls}>
          <div className="text-xs text-muted">Tổng doanh thu</div>
          <div className="mt-1 text-xl font-bold text-ink">{fmtMoney(kpi.revenue)}</div>
          <div className="text-xs text-muted">{kpi.orders} đơn · hoa hồng kênh −{fmtMoney(totalCommission)}</div>
        </div>
        <div className={cardCls}>
          <div className="text-xs text-muted">Đêm phòng đã bán</div>
          <div className="mt-1 text-xl font-bold text-ink">{kpi.roomNights}</div>
          <div className="text-xs text-muted">đêm × số phòng trong đơn</div>
        </div>
        <div className={cardCls}>
          <div className="text-xs text-muted">Giá phòng trung bình (ADR)</div>
          <div className="mt-1 text-xl font-bold text-ink">{fmtMoney(kpi.adr)}</div>
          <div className="text-xs text-muted">doanh thu ÷ đêm phòng</div>
        </div>
        <div className={cardCls}>
          <div className="text-xs text-muted">Đã thu thực tế</div>
          <div className="mt-1 text-xl font-bold text-ink">{fmtMoney(kpi.collected)}</div>
          <div className="text-xs text-muted">còn phải thu {fmtMoney(kpi.revenue - kpi.collected)}</div>
        </div>
      </div>

      {/* Bao cao quan ly */}
      <div className="cb-card mt-4 p-4">
        <h2 className="font-bold text-ink">Báo cáo quản lý</h2>
        <p className="mt-0.5 text-xs text-muted">Số liệu vận hành trong khoảng ngày đã chọn ({fmtDate(rangeFrom)} – {fmtDate(rangeTo)}).</p>
        <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
          <div className="flex justify-between gap-2"><span className="text-muted">Khách đến</span><b>{mgr.arrivals}</b></div>
          <div className="flex justify-between gap-2"><span className="text-muted">Khách đi</span><b>{mgr.departures}</b></div>
          <div className="flex justify-between gap-2"><span className="text-muted">Đơn đang hoạt động</span><b>{mgr.inHouse}</b></div>
          <div className="flex justify-between gap-2"><span className="text-muted">Công suất trung bình</span><b>{mgr.occupancy.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%</b></div>
          <div className="flex justify-between gap-2"><span className="text-muted">Đơn đã huỷ</span><b>{mgr.cancelled}</b></div>
          <div className="flex justify-between gap-2"><span className="text-muted">Khách không đến</span><b>{mgr.noShow}</b></div>
          <div className="flex justify-between gap-2"><span className="text-muted">Tiền chưa thu</span><b>{fmtMoney(mgr.outstanding)}</b></div>
          <div className="flex justify-between gap-2"><span className="text-muted">Nợ khách bỏ đi (AR)</span><b className={guestDebtOpen > 0 ? "text-danger" : ""}>{fmtMoney(guestDebtOpen)}</b></div>
          <div className="flex justify-between gap-2"><span className="text-muted">Nợ kênh OTA (AR)</span><b>{fmtMoney(channelDebtOpen)}</b></div>
          <div className="flex justify-between gap-2"><span className="text-muted">Thực nhận sau hoa hồng</span><b>{fmtMoney(mgr.net)}</b></div>
        </div>
      </div>

      {/* by channel */}
      <div className="cb-card mt-4 p-4">
        <h2 className="font-bold text-ink">Doanh thu theo kênh bán</h2>
        {byChannel.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Chưa có đơn nào trong khoảng ngày này.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm text-ink">
              <thead className="bg-primary-soft">
                <tr>
                  <th className={thCls}>Kênh</th>
                  <th className={thCls}>Số đơn</th>
                  <th className={thCls}>Đêm phòng</th>
                  <th className={thCls}>Doanh thu</th>
                  <th className={thCls}>Tỷ trọng</th>
                  <th className={thCls}>Hoa hồng</th>
                  <th className={thCls}>Thực nhận</th>
                </tr>
              </thead>
              <tbody>
                {byChannel.map((c) => (
                  <tr key={c.code} className="border-t border-[var(--nui-bg)]">
                    <td className={`${tdCls} font-medium`}>{c.name}</td>
                    <td className={tdCls}>{c.orders}</td>
                    <td className={tdCls}>{c.roomNights}</td>
                    <td className={`${tdCls} font-semibold`}>{fmtMoney(c.revenue)}</td>
                    <td className={tdCls}>
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-24 overflow-hidden rounded-full bg-[var(--nui-bg)]">
                          <div className="h-full rounded-full bg-primary" style={{ width: `${c.share}%` }} />
                        </div>
                        <span className="text-muted">{c.share.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%</span>
                      </div>
                    </td>
                    <td className={tdCls}>{c.commissionPct > 0 ? `${fmtMoney(c.commission)} (${c.commissionPct}%)` : "—"}</td>
                    <td className={`${tdCls} font-semibold text-success`}>{fmtMoney(c.net)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line bg-primary-soft font-semibold">
                  <td className={tdCls}>Tổng cộng</td>
                  <td className={tdCls}>{chTotal.orders}</td>
                  <td className={tdCls}>{chTotal.roomNights}</td>
                  <td className={tdCls}>{fmtMoney(chTotal.revenue)}</td>
                  <td className={tdCls}>100%</td>
                  <td className={tdCls}>{fmtMoney(totalCommission)}</td>
                  <td className={tdCls}>{fmtMoney(chTotal.net)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* by day */}
      <div className="cb-card mt-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-ink">Doanh thu theo ngày</h2>
          <div className="flex items-center gap-3">
            {byDay.length > 0 && (
              <span className="text-sm text-muted">
                Tổng {dayTotal.roomNights} đêm · {dayAvgOcc.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}% · {fmtMoney(dayTotal.revenue)}
              </span>
            )}
            <button type="button" onClick={exportDayCsv} disabled={!canExport || !canFinancial || (byDay.length === 0)} className="cb-btn-ghost px-3 py-1.5 text-sm disabled:opacity-40">Xuất CSV</button>
          </div>
        </div>
        {byDay.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Chưa có đêm nào trong khoảng ngày này.</p>
        ) : (
          <div className="mt-2 max-h-[400px] overflow-auto">
            <table className="w-full min-w-[560px] text-sm text-ink">
              <thead className="sticky top-0 bg-primary-soft">
                <tr>
                  <th className={`${thCls} bg-primary-soft`}>Ngày</th>
                  <th className={`${thCls} bg-primary-soft`}>Phòng bán được</th>
                  <th className={`${thCls} bg-primary-soft`}>Công suất</th>
                  <th className={`${thCls} bg-primary-soft`}>Doanh thu đêm</th>
                </tr>
              </thead>
              <tbody>
                {byDay.map((d) => (
                  <tr key={d.date} className="border-t border-[var(--nui-bg)]">
                    <td className={`${tdCls} font-medium`}>{fmtDate(d.date)}</td>
                    <td className={tdCls}>{d.roomNights} / {d.sellable}</td>
                    <td className={tdCls}>
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-24 overflow-hidden rounded-full bg-[var(--nui-bg)]">
                          <div className="h-full rounded-full bg-success" style={{ width: `${Math.min(d.occupancy, 100)}%` }} />
                        </div>
                        <span className="text-muted">{d.occupancy.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%</span>
                      </div>
                    </td>
                    <td className={`${tdCls} font-semibold`}>{fmtMoney(d.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Khach den / di trong ngay — in + CSV */}
      <div className="cb-card mt-4 p-4" id="print-ops">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-ink">Khách đến / đi ngày {fmtDate(opsDate)}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <DatePicker value={opsDate} onChange={setOpsDate} />
            <button disabled={!canExport} type="button" onClick={() => window.print()} className="cb-btn-ghost px-3 py-1.5 text-sm">In danh sách</button>
            <button type="button" onClick={exportOpsCsv} disabled={!canExport || (arrivalsToday.length + departuresToday.length === 0)} className="cb-btn-ghost px-3 py-1.5 text-sm disabled:opacity-40">Xuất CSV</button>
          </div>
        </div>
        {arrivalsToday.length + departuresToday.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Không có khách đến hay đi trong ngày này.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm text-ink">
              <thead className="bg-primary-soft">
                <tr>
                  <th className={thCls}>Loại</th>
                  <th className={thCls}>Khách</th>
                  <th className={thCls}>Phòng</th>
                  <th className={thCls}>Lưu trú</th>
                  <th className={thCls}>Kênh</th>
                  <th className={thCls}>Trạng thái</th>
                  <th className={thCls}>Tổng tiền</th>
                  <th className={thCls}>Đã thu</th>
                  <th className={thCls}>Còn nợ</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ...arrivalsToday.map((r) => ({ kind: "Đến", r })),
                  ...departuresToday.map((r) => ({ kind: "Đi", r })),
                ].map(({ kind, r }) => (
                  <tr key={`${kind}-${r.id}`} className="border-t border-[var(--nui-bg)]">
                    <td className={tdCls}><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${kind === "Đến" ? "bg-primary-soft text-primary" : "bg-warning-soft text-warning"}`}>{kind}</span></td>
                    <td className={`${tdCls} font-medium`}>{r.guest_name}</td>
                    <td className={tdCls}>{roomsOf(r)}</td>
                    <td className={tdCls}>{fmtDate(r.check_in)} – {fmtDate(r.check_out)}</td>
                    <td className={tdCls}>{getChannelName(r.channel_code)}</td>
                    <td className={tdCls}>{statusLabel(r.status)}</td>
                    <td className={tdCls}>{fmtMoney(r.total_amount)}</td>
                    <td className={tdCls}>{fmtMoney(r.paid_amount)}</td>
                    <td className={`${tdCls} ${balanceOf(r) > 0 ? "font-semibold text-danger" : ""}`}>{balanceOf(r) > 0 ? `${fmtMoney(balanceOf(r))}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <style>{`@media print { body * { visibility: hidden !important; } #print-ops, #print-ops * { visibility: visible !important; } #print-ops { position: absolute; left: 0; top: 0; width: 100%; } }`}</style>
    </div>
  );
}
