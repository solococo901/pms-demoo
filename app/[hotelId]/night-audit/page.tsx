"use client";

// CASE37FIX-20261215 — bang can doi chi tinh tien phong da ghi so.
// NIGHTAUDIT1 — app/[hotelId]/night-audit/page.tsx (Kiem dem)
// Chot ngay lam viec kieu Cloudbeds: 1 lan/ngay, ghi tien phong
// dem do cho don dang o thanh dong folio luu that, roi sang ngay
// moi. Chi admin bam nut chay; nhan vien xem duoc trang + trang
// thai. Truoc khi chay chi CANH BAO don chua den / chua tra +
// tien mat trong ngay — khong chan cung.

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { formatMoneyExact } from "@/lib/money"; // CURR3-20261218
import { currentHotelId } from "@/lib/current-hotel";
import { useCurrentRole } from "@/lib/current-role";
import { useToast } from "@/components/Toast";
import ConfirmDialog from "@/components/ConfirmDialog";
import type { FolioItem, NightAuditRun } from "@/lib/mock-data";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

const DAY_MS = 86_400_000;
const localISO = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const fmtDate = (iso: string) => iso.split("-").reverse().join("/");
const fmt = (n: number, currency = "VND") => formatMoneyExact(n, currency); // CURR3-20261218
const addDays = (d: string, n: number) =>
  new Date(new Date(d + "T00:00:00Z").getTime() + n * DAY_MS)
    .toISOString()
    .slice(0, 10);
const daysBetween = (a: string, b: string) =>
  Math.round(
    (new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) /
      DAY_MS,
  );

type ActiveRes = {
  id: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  status: string;
  roomTypeId: string;
  roomNumbers: string[];
};

export default function NightAuditPage() {
  const params = useParams();
  const HOTEL_ID =
    typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const role = useCurrentRole();
  const { showToast } = useToast();
  const [hotelName, setHotelName] = useState("");
  const [currency, setCurrency] = useState("VND"); // CURR3-20261218
  const [todayStr, setTodayStr] = useState("");
  // Ngay lam viec dang mo; null = chua chay kiem dem lan nao.
  const [businessDate, setBusinessDate] = useState<string | null>(null);
  const [bdLoaded, setBdLoaded] = useState(false);
  const [typeNames, setTypeNames] = useState<Record<string, string>>({});
  const [activeRes, setActiveRes] = useState<ActiveRes[]>([]);
  const [cashCount, setCashCount] = useState(0);
  const [cashTotal, setCashTotal] = useState(0);
  const [runs, setRuns] = useState<NightAuditRun[]>([]);
  const [tbDate, setTbDate] = useState("");
  const [tbItems, setTbItems] = useState<FolioItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState("");
  const [setupWarning, setSetupWarning] = useState(false);
  const [running, setRunning] = useState(false);
  const [confirmReq, setConfirmReq] = useState<{
    message: string;
    confirmLabel: string;
    resolve: (ok: boolean) => void;
  } | null>(null);
  function askConfirm(message: string, confirmLabel = "Xác nhận") {
    return new Promise<boolean>((resolve) =>
      setConfirmReq({ message, confirmLabel, resolve }),
    );
  }

  async function loadAll() {
    setLoading(true);
    setDbError("");
    const today = localISO(new Date());
    setTodayStr(today);
    // Ngay lam viec: chua chay SQL NIGHTAUDIT1 thi cot business_date
    // chua co — doc ten khach san rieng, khong chan trang.
    const hotelRes = await supabase
      .from("hotels")
      .select("name, business_date, currency")
      .eq("id", HOTEL_ID)
      .single();
    if (hotelRes.error) {
      const nameOnly = await supabase
        .from("hotels")
        .select("name")
        .eq("id", HOTEL_ID)
        .single();
      if (nameOnly.error) {
        setDbError(nameOnly.error.message);
        setLoading(false);
        return;
      }
      setHotelName(nameOnly.data?.name ?? "");
      setBusinessDate(null);
      setSetupWarning(true);
    } else {
      setHotelName(hotelRes.data?.name ?? "");
      if ((hotelRes.data as any)?.currency) setCurrency((hotelRes.data as any).currency as string);
      setBusinessDate((hotelRes.data?.business_date as string | null) ?? null);
    }
    setBdLoaded(true);
    const bd = (hotelRes.data?.business_date as string | null) ?? null;
    const [typesRes, resRes, runsRes] = await Promise.all([
      supabase.from("room_types").select("id, name").eq("hotel_id", HOTEL_ID),
      supabase
        .from("reservations")
        .select("id, guest_name, check_in, check_out, status, room_type_id")
        .eq("hotel_id", HOTEL_ID)
        .in("status", ["confirmed", "in_house"]),
      // Bang moi (SQL NIGHTAUDIT1) — chua chay thi coi nhu chua co lan chay nao.
      supabase
        .from("night_audit_runs")
        .select("*")
        .eq("hotel_id", HOTEL_ID)
        .order("created_at", { ascending: false })
        .limit(10),
    ]);
    if (runsRes.error) setSetupWarning(true);
    const tnames: Record<string, string> = {};
    for (const t of typesRes.data ?? []) tnames[t.id] = t.name;
    setTypeNames(tnames);
    const list = resRes.data ?? [];
    const ids = list.map((r) => r.id as string);
    const roomsMap = new Map<string, string[]>();
    if (ids.length > 0) {
      const { data: rr } = await supabase
        .from("reservation_rooms")
        .select("reservation_id, room_number")
        .in("reservation_id", ids);
      for (const row of rr ?? []) {
        const l = roomsMap.get(row.reservation_id as string) ?? [];
        l.push(row.room_number as string);
        roomsMap.set(row.reservation_id as string, l);
      }
    }
    setActiveRes(
      list.map((r) => ({
        id: r.id as string,
        guestName: r.guest_name as string,
        checkIn: r.check_in as string,
        checkOut: r.check_out as string,
        status: r.status as string,
        roomTypeId: r.room_type_id as string,
        roomNumbers: roomsMap.get(r.id as string) ?? [],
      })),
    );
    const loadedRuns: NightAuditRun[] = (runsRes.data ?? []).map((r) => ({
      id: r.id as string,
      businessDate: r.business_date as string,
      roomsPosted: Number(r.rooms_posted ?? 0),
      roomTotal: Number(r.room_total ?? 0),
      auto: (r.auto as boolean) ?? false,
      runBy: (r.run_by as string | null) ?? undefined,
      createdAt: r.created_at as string,
    }));
    setRuns(loadedRuns);
    if (loadedRuns.length > 0) setTbDate(loadedRuns[0].businessDate);
    // Tien mat trong ngay lam viec can chot (de doi chieu truoc khi chay).
    const closing = bd ?? today;
    const { data: cash } = await supabase
      .from("folio_items")
      .select("amount")
      .eq("hotel_id", HOTEL_ID)
      .eq("date", closing)
      .eq("kind", "payment")
      .eq("method", "cash")
      .eq("voided", false);
    setCashCount((cash ?? []).length);
    setCashTotal((cash ?? []).reduce((a, f) => a + Number(f.amount ?? 0), 0));
    setLoading(false);
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bang can doi so sach theo ngay chot da chon.
  useEffect(() => {
    if (!tbDate) return;
    (async () => {
      const { data } = await supabase
        .from("folio_items")
        .select("id, reservation_id, date, label, amount, method, kind, voided, posted_at")
        .eq("hotel_id", HOTEL_ID)
        .eq("date", tbDate);
      setTbItems(
        (data ?? []).map((f) => ({
          id: f.id as string,
          reservationId: f.reservation_id as string,
          date: f.date as string,
          label: f.label as string,
          amount: Number(f.amount ?? 0),
          method: (f.method as string | null) ?? undefined,
          voided: (f.voided as boolean | null) ?? undefined,
          kind: f.kind as FolioItem["kind"], postedAt: (f.posted_at as string | null) ?? undefined, // CASE37FIX-20261215
        })),
      );
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tbDate]);

  // Ngay se chot trong lan chay toi: ngay lam viec dang mo, chua chay
  // lan nao thi la hom nay.
  const closingDate = businessDate ?? todayStr;
  const lagDays =
    businessDate && todayStr ? Math.max(0, daysBetween(businessDate, todayStr)) : 0;
  const alreadyClosedToday =
    businessDate !== null && todayStr !== "" && businessDate >= todayStr;
  const inHouseTonight = activeRes.filter(
    (r) =>
      r.status === "in_house" &&
      r.checkIn <= closingDate &&
      closingDate < r.checkOut,
  );
  const unarrived = activeRes.filter(
    (r) => r.status === "confirmed" && r.checkIn === closingDate,
  );
  const undeparted = activeRes.filter(
    (r) => r.status === "in_house" && r.checkOut === closingDate,
  );
  const canRun =
    role === "admin" && !running && !loading && bdLoaded && !alreadyClosedToday;

  const tbRoom = tbItems
    .filter((f) => !f.voided && f.kind === "room" && !!f.postedAt) // CASE37FIX-20261215
    .reduce((a, f) => a + f.amount, 0);
  const tbServices = tbItems
    .filter(
      (f) =>
        !f.voided &&
        (f.kind === "service" || f.kind === "room_revenue" || f.kind === "adjustment"),
    )
    .reduce((a, f) => a + f.amount, 0);
  const tbPayments = tbItems
    .filter((f) => !f.voided && f.kind === "payment")
    .reduce((a, f) => a + f.amount, 0);
  const tbRefunds = tbItems
    .filter((f) => !f.voided && f.kind === "refund")
    .reduce((a, f) => a + f.amount, 0);
  // Hoan tien luu so am nen tru di la cong them vao so con no.
  const tbDue = tbRoom + tbServices - tbPayments - tbRefunds;

  async function runAudit() {
    if (!canRun || running) return;
    const ok = await askConfirm(
      `Chốt ngày làm việc ${fmtDate(closingDate)}: ghi tiền phòng cho ${inHouseTonight.length} đơn đang ở, rồi sang ngày ${fmtDate(addDays(closingDate, 1))}.${unarrived.length > 0 || undeparted.length > 0 ? `\nCòn ${unarrived.length} đơn chưa đến và ${undeparted.length} đơn chưa trả trong ngày ${fmtDate(closingDate)} — kiểm tra lại trước khi chốt.` : ""}`,
      "Chạy kiểm đêm",
    );
    if (!ok) return;
    setRunning(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const res = await fetch("/api/night-audit/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
        body: JSON.stringify({ hotelId: HOTEL_ID }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        businessDate?: string;
        nextBusinessDate?: string;
        roomsPosted?: number;
        roomTotal?: number;
      };
      if (!res.ok || !data.ok) {
        showToast(data.error ?? "Chạy kiểm đêm không thành công.", "error");
        return;
      }
      showToast(
        `Đã chốt ngày ${fmtDate(data.businessDate ?? closingDate)} — ghi tiền phòng ${data.roomsPosted ?? 0} đơn, ${fmt(data.roomTotal ?? 0, currency)}. Ngày làm việc mới: ${fmtDate(data.nextBusinessDate ?? addDays(closingDate, 1))}.`,
      );
      await loadAll();
    } catch (e) {
      showToast(
        "Chạy kiểm đêm không thành công: " +
          (e instanceof Error ? e.message : String(e)),
        "error",
      );
    } finally {
      setRunning(false);
    }
  }

  if (loading) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-bold text-ink">Kiểm đêm</h1>
        <p className="mt-2 text-sm text-muted">Đang tải…</p>
      </div>
    );
  }
  if (dbError) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-bold text-ink">Kiểm đêm</h1>
        <p className="mt-2 text-sm text-danger">Không tải được dữ liệu: {dbError}</p>
      </div>
    );
  }

  return (
    <div className="p-6">
      <h1 className="text-xl font-bold text-ink">Kiểm đêm {hotelName ? `— ${hotelName}` : ""}</h1>
      <p className="mt-1 text-sm text-muted">
        Chốt ngày làm việc (kiểu Cloudbeds): ghi tiền phòng đêm đó cho đơn đang ở, rồi sang ngày mới. Chạy 1 lần/ngày.
      </p>

      {setupWarning && (
        <div className="cb-card mt-4 border-warning bg-warning-soft p-4 text-sm">
          <div className="font-bold text-ink">Chưa chạy file SQL NIGHTAUDIT1</div>
          <p className="mt-1 text-muted">
            Trang vẫn hiện nhưng chưa lưu được ngày làm việc / lịch sử lần chạy. Chạy file SQL NIGHTAUDIT1 trong Supabase SQL Editor rồi tải lại trang.
          </p>
        </div>
      )}

      {/* ---------- ngay lam viec ---------- */}
      <div className="cb-card mt-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm text-muted">Ngày làm việc hiện tại</div>
            <div className="mt-0.5 text-2xl font-bold text-ink">
              {businessDate ? fmtDate(businessDate) : todayStr ? `${fmtDate(todayStr)} (chưa chạy lần nào)` : "—"}
            </div>
            <div className="mt-1 text-sm text-muted">
              Hôm nay (dương lịch): {todayStr ? fmtDate(todayStr) : "—"}
              {lagDays > 0 ? ` · Đang chậm ${lagDays} ngày — chạy lại để chốt tiếp (mỗi lần chốt 1 ngày).` : ""}
              {alreadyClosedToday ? " · Đã chốt ngày hôm nay rồi." : ""}
            </div>
          </div>
          <button
            onClick={() => void runAudit()}
            disabled={!canRun}
            className="cb-btn-primary px-5 py-2.5 text-sm disabled:opacity-50"
            title={
              role !== "admin"
                ? "Chỉ admin mới chạy được kiểm đêm"
                : alreadyClosedToday
                  ? "Đã chốt ngày hôm nay rồi — chạy lại vào ngày mai"
                  : `Chốt ngày ${fmtDate(closingDate)}`
            }
          >
            {running ? "Đang chạy…" : `Chạy kiểm đêm — chốt ${fmtDate(closingDate)}`}
          </button>
        </div>
        {role !== "admin" && (
          <p className="mt-2 text-xs text-muted">Bạn đang xem với quyền lễ tân — chỉ admin mới bấm được nút chạy.</p>
        )}
      </div>

      {/* ---------- kiem tra truoc khi chay ---------- */}
      <div className="cb-card mt-4 p-5">
        <div className="text-base font-bold text-ink">Kiểm tra trước khi chạy — ngày {fmtDate(closingDate)}</div>
        <p className="mt-1 text-sm text-muted">
          Chỉ để đối chiếu, không chặn chạy. Đơn chưa đến / chưa trả thì xử lý tay trước (nhận phòng, trả phòng, đánh dấu không đến) rồi hãy chốt.
        </p>
        <div className="mt-3 grid gap-4 md:grid-cols-3">
          <div>
            <div className="text-sm font-bold text-ink">Chưa đến ({unarrived.length})</div>
            {unarrived.length === 0 ? (
              <p className="mt-1 text-sm text-muted">Không có đơn nào.</p>
            ) : (
              <ul className="mt-1 space-y-1 text-sm">
                {unarrived.map((r) => (
                  <li key={r.id}>
                    {r.guestName} · {typeNames[r.roomTypeId] ?? r.roomTypeId}
                    {r.roomNumbers.length > 0 ? ` · phòng ${r.roomNumbers.join(", ")}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <div className="text-sm font-bold text-ink">Chưa trả ({undeparted.length})</div>
            {undeparted.length === 0 ? (
              <p className="mt-1 text-sm text-muted">Không có đơn nào.</p>
            ) : (
              <ul className="mt-1 space-y-1 text-sm">
                {undeparted.map((r) => (
                  <li key={r.id}>
                    {r.guestName} · {typeNames[r.roomTypeId] ?? r.roomTypeId}
                    {r.roomNumbers.length > 0 ? ` · phòng ${r.roomNumbers.join(", ")}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <div className="text-sm font-bold text-ink">Tiền mặt trong ngày</div>
            <p className="mt-1 text-sm">
              {cashCount === 0
                ? "Không có giao dịch tiền mặt nào."
                : `${cashCount} giao dịch · ${fmt(cashTotal, currency)} — đối chiếu với két tiền trước khi chốt.`}
            </p>
            <p className="mt-1 text-sm text-muted">
              Sẽ ghi tiền phòng cho {inHouseTonight.length} đơn đang ở trong đêm {fmtDate(closingDate)}.
            </p>
          </div>
        </div>
      </div>

      {/* ---------- bang can doi ngay vua chot ---------- */}
      <div className="cb-card mt-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-base font-bold text-ink">Daily Trial Balance — bảng cân đối ngày</div>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted">Ngày chốt</span>
            <select
              value={tbDate}
              onChange={(e) => setTbDate(e.target.value)}
              disabled={runs.length === 0}
              className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-primary"
            >
              {runs.length === 0 ? (
                <option value="">Chưa có ngày nào được chốt</option>
              ) : (
                runs.map((r) => (
                  <option key={r.id} value={r.businessDate}>
                    {fmtDate(r.businessDate)}
                  </option>
                ))
              )}
            </select>
          </label>
        </div>
        {runs.length === 0 ? (
          <p className="mt-2 text-sm text-muted">
            Chưa có ngày nào được chốt — chạy kiểm đêm lần đầu để có bảng cân đối ngày.
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm text-muted">Tính theo ngày dịch vụ {fmtDate(tbDate)} (dòng đã huỷ không tính).</p>
            <div className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted">Tiền phòng đã ghi</span><span className="font-semibold text-ink">{fmt(tbRoom, currency)}</span></div>
              <div className="flex justify-between"><span className="text-muted">Dịch vụ &amp; điều chỉnh</span><span className="font-semibold text-ink">{fmt(tbServices, currency)}</span></div>
              <div className="flex justify-between"><span className="text-muted">Tổng thu trong ngày</span><span className="font-semibold text-ink">{fmt(tbPayments, currency)}</span></div>
              <div className="flex justify-between"><span className="text-muted">Hoàn tiền trong ngày</span><span className="font-semibold text-ink">{fmt(-tbRefunds, currency)}</span></div>
              <div className="flex justify-between border-t border-line pt-2"><span className="font-bold text-ink">Còn nợ phát sinh trong ngày</span><span className="font-bold text-ink">{fmt(tbDue, currency)}</span></div>
            </div>
            <p className="mt-2 text-xs text-muted">
              Còn nợ phát sinh = tiền phòng + dịch vụ &amp; điều chỉnh − tổng thu + hoàn tiền. Đây là tiền phát sinh trong ngày đó, không phải tổng nợ của khách sạn.
            </p>
          </>
        )}
      </div>

      {/* ---------- lich su lan chay ---------- */}
      <div className="cb-card mt-4 p-5">
        <div className="text-base font-bold text-ink">Lịch sử lần chạy</div>
        {runs.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Chưa có lần chạy nào.</p>
        ) : (
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-muted">
                <th className="py-2 pr-2 font-medium">Ngày chốt</th>
                <th className="py-2 pr-2 font-medium">Đơn ghi tiền phòng</th>
                <th className="py-2 pr-2 text-right font-medium">Tổng tiền phòng</th>
                <th className="py-2 pr-2 font-medium">Cách chạy</th>
                <th className="py-2 font-medium">Thời gian chạy</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="border-b border-line">
                  <td className="py-2 pr-2">{fmtDate(r.businessDate)}</td>
                  <td className="py-2 pr-2">{r.roomsPosted}</td>
                  <td className="py-2 pr-2 text-right">{fmt(r.roomTotal, currency)}</td>
                  <td className="py-2 pr-2">{r.auto ? "Tự động 2h sáng" : "Chạy tay"}</td>
                  <td className="py-2">{new Date(r.createdAt).toLocaleString("vi-VN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-xs text-muted">
          Tự động lúc 2 giờ sáng: khi có tab PMS mở sau 2 giờ sáng, hệ thống tự chốt ngày đã chậm (mỗi lần 1 ngày). Trên máy chủ thật, đặt thêm lịch chạy (cron) gọi kiểm đêm để chạy cả khi không ai mở app — xem hướng dẫn trong báo cáo bàn giao.
        </p>
      </div>

      {confirmReq && (
        <ConfirmDialog
          message={confirmReq.message}
          confirmLabel={confirmReq.confirmLabel}
          onConfirm={() => {
            const req = confirmReq;
            setConfirmReq(null);
            req.resolve(true);
          }}
          onCancel={() => {
            const req = confirmReq;
            setConfirmReq(null);
            req.resolve(false);
          }}
        />
      )}
    </div>
  );
}
