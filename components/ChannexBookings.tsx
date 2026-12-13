"use client";
// EARLYOUT2 — revision sua/huy don dang o/da tra chi luu cho duyet, khong ghi de.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/paged-query";
import { currentHotelId } from "@/lib/current-hotel";
import { useParams } from "next/navigation";
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { writeAuditLog } from "@/lib/audit-log";
import { DEFAULT_TAXES, type SourceTaxAssignment, type TaxFee } from "@/lib/mock-data";
import { buildRoomTaxSnapshot, defaultRoomTaxSnapshot, loadTaxTables } from "@/lib/booking-rules";

// CHANNEW1 — nghe su kien thiet lap xong de mo keo don ngay, khong can tai lai trang.
// Moi lan keo don ve (moi / sua / huy) deu ghi 1 dong vao audit_logs (action booking_pulled),
// don sua ghi ro ngay cu -> ngay moi de thay ngay bi kenh de ve.
// Keo revision tu Channex → doi chieu mapping → ghi don vao Supabase → ghi nhat ky revision → ack; don moi = confirmed, sua = cap nhat, huy = cancelled.
// Don kenh thu ho bat dau voi da thu = 0 (kenh no tien KS); keo lai khong bao gio ghi de paid_amount.

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

type CxRoom = {
  room_type_id?: string | null;
  rate_plan_id?: string | null;
  checkin_date?: string;
  checkout_date?: string;
  amount?: string;
  occupancy?: { adults?: number; children?: number; infants?: number };
  meta?: {
    free_text?: string | null;
    room_remarks?: string[] | null;
    smoking_preferences?: string | null;
    bed_preferences?: string | null;
    meal_plan?: string | null;
    policies?: string | null;
  } | null;
};
type CxAttrs = {
  id: string;
  booking_id: string;
  ota_reservation_code?: string;
  ota_name?: string;
  meta?: { source?: string };
  status: string; // new | modified | cancelled
  rooms?: CxRoom[];
  customer?: { name?: string; surname?: string; phone?: string; mail?: string; address?: string; city?: string; country?: string; zip?: string };
  occupancy?: { adults?: number; children?: number; infants?: number };
  arrival_date?: string;
  departure_date?: string;
  amount?: string;
  payment_collect?: string | null;
  notes?: string | null;
  inserted_at?: string;
};
type CxRevision = { id: string; attributes: CxAttrs };

// Channex tra notes tuy kenh: Airbnb/HostelWorld nhoi bang tien vao notes
// (Listing Base Price, Guest Paid...) — bo cac dong do, giu lai yeu cau that.
const MONEY_NOTE_LABELS = [
  "Listing Base Price",
  "Total Paid Amount",
  "Transient Occupancy Tax Paid Amount",
  "Listing Security Price",
  "Listing Cancellation Payout",
  "Listing Cancellation Host Fee",
  "Occupancy Tax Amount Paid To Host",
  "Guest Paid",
  "Payment Due",
  "OTA Commission",
];
function cleanChannexNote(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const kept = raw
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .filter((l) => !/^đơn test\b/i.test(l) && !/^mã ota\s*:/i.test(l))
    .filter((l) => !MONEY_NOTE_LABELS.some((label) => l.toLowerCase().startsWith(label.toLowerCase() + ":")));
  return kept.length > 0 ? kept.join("\n") : null;
}
// Ghi chu tung phong (rooms[].meta): yeu cau khach (free_text / room_remarks)
// + so thich hut thuoc / giuong + bua an (meal_plan) + chinh sach gia/phong
// (policies — phan Special Requests tren Booking.com gom ca chinh sach).
// `against` la ghi chu dau don — dong nao trung thi bo (chi ap cho don chinh;
// don thanh vien khong mang ghi chu dau don).
function roomNoteParts(room: CxRoom, against: string | null): string[] {
  const meta = room.meta ?? {};
  const againstLines = (against ?? "").split("\n").map((l) => l.trim().toLowerCase()).filter(Boolean);
  const out: string[] = [];
  const push = (v: string | null | undefined) => {
    const t = (v ?? "").trim();
    if (!t) return;
    if (againstLines.includes(t.toLowerCase())) return;
    if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  push(meta.free_text ?? null);
  if (Array.isArray(meta.room_remarks)) meta.room_remarks.forEach((x) => push(x));
  const smoke = (meta.smoking_preferences ?? "").trim();
  if (smoke) {
    const sl = smoke.toLowerCase();
    push(sl === "non-smoking" ? "Không hút thuốc" : sl === "smoking" ? "Hút thuốc" : smoke);
  }
  push(meta.bed_preferences ?? null);
  // Bua an + chinh sach: de cuoi (dai, it rieng cho don nay nhat).
  push(meta.meal_plan ?? null);
  push(meta.policies ?? null);
  return out;
}

function channelFromOta(otaName?: string): string {
  const n = (otaName ?? "").toLowerCase();
  if (n.includes("website") || n.includes("direct")) return "website";
  if (n.includes("booking")) return "booking_com";
  if (n.includes("expedia")) return "expedia";
  if (n.includes("airbnb")) return "airbnb";
  if (n.includes("agoda")) return "agoda";
  return "frontdesk"; // Offline / khong ro -> tinh nhu don tai quay
}

// FIN2 — ten kenh (OTA) -> ma nguon trong cay Sources (PROP4) de chup
// snapshot thue luc keo don ve. Airbnb KHONG co nut trong cay Sources
// nen tra null (don van chup ban mac dinh VAT8). Don Offline (CRS):
// sourceName luc nay da la meta.source (website / walk-in / telephone / email).
function sourceCodeFromOta(otaName?: string): string | null {
  const n = (otaName ?? "").toLowerCase();
  if (n.includes("booking")) return "booking-com";
  if (n.includes("expedia")) return "expedia";
  if (n.includes("agoda")) return "agoda";
  if (n.includes("airbnb")) return null; // chua co nut Airbnb trong cay Sources
  if (n.includes("website") || n.includes("direct")) return "website";
  if (n.includes("walk-in") || n.includes("walk in")) return "walk-in";
  if (n.includes("telephone") || n.includes("phone")) return "phone";
  if (n.includes("email")) return "email";
  return null;
}
function newCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const arr = new Uint32Array(10);
  crypto.getRandomValues(arr);
  let s = "";
  arr.forEach((v) => (s += chars[v % chars.length]));
  return s;
}
function money(v?: string): number {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) ? Math.round(n) : 0;
}
function addDaysStr(base: Date, days: number): string {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

type TestVariant = "offline" | "bookingcom" | "expedia" | "airbnb" | "agoda";

// 3 nut test cho tung OTA rieng (Expedia / Airbnb / Agoda), giong het nut Booking.com — kenh thu ho (payment_collect = "ota"),
// chi khac ten OTA de PMS gan dung kenh khi keo ve.
const TEST_VARIANTS: Record<TestVariant, { ota: string; label: string; btn: string }> = {
  offline: { ota: "Offline", label: "đơn trực tiếp", btn: "Tạo đơn test trên Channex" },
  bookingcom: { ota: "Booking.com", label: "Booking.com (kênh thu hộ)", btn: "Tạo đơn test Booking.com (kênh thu hộ)" },
  expedia: { ota: "Expedia", label: "Expedia (kênh thu hộ)", btn: "Tạo đơn test Expedia (kênh thu hộ)" },
  airbnb: { ota: "Airbnb", label: "Airbnb (kênh thu hộ)", btn: "Tạo đơn test Airbnb (kênh thu hộ)" },
  agoda: { ota: "Agoda", label: "Agoda (kênh thu hộ)", btn: "Tạo đơn test Agoda (kênh thu hộ)" },
};
const OTA_VARIANTS: TestVariant[] = ["bookingcom", "expedia", "airbnb", "agoda"];

export default function ChannexBookings() {
  // Khach san lay tu URL khi co, khong thi dung khach san da luu theo tab.
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string>("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  // FIN2 — bang thue + map ma nguon -> id (de chup snapshot luc keo don ve).
  const [taxes, setTaxes] = useState<TaxFee[]>(DEFAULT_TAXES);
  const [sourceAssigns, setSourceAssigns] = useState<SourceTaxAssignment[]>([]);
  const [taxTablesLoaded, setTaxTablesLoaded] = useState(false);
  const [sourceByCode, setSourceByCode] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    const loadProperty = () => {
      supabase
        .from("channel_connections")
        .select("external_property_id, status")
        .eq("hotel_id", HOTEL_ID).eq("provider", "channex")
        .maybeSingle()
        .then(({ data }) => {
          setPropertyId(data?.status === "connected" ? data.external_property_id : null);
        });
    };
    loadProperty();
    window.addEventListener("channex-setup-complete", loadProperty);
    return () => window.removeEventListener("channex-setup-complete", loadProperty);
  }, [HOTEL_ID]);

  // FIN2 — bang thue + cay nguon (chi lay nut la, bo nut nhom).
  useEffect(() => {
    (async () => {
      const t = await loadTaxTables(HOTEL_ID);
      setTaxes(t.taxes);
      setSourceAssigns(t.sourceAssignments);
      setTaxTablesLoaded(t.loaded);
      try {
        const { data } = await supabase.from("reservation_sources").select("id, code, is_group").eq("hotel_id", HOTEL_ID);
        const map = new Map<string, string>();
        for (const row of (data ?? []) as Record<string, unknown>[]) {
          if (row.is_group === true) continue;
          map.set(String(row.code ?? ""), String(row.id));
        }
        setSourceByCode(map);
      } catch { /* bo qua — snapshot dung ban chup mac dinh */ }
    })();
  }, [HOTEL_ID]);

  async function createTestBooking(variant: TestVariant = "offline") {
    if (!propertyId) return;
    setBusy("test:" + variant);
    setError(null);
    setMessage(null);
    try {
      const [typesRes, plansRes, hotelRes] = await Promise.all([
        supabase.from("room_types").select("id, channex_id").eq("hotel_id", HOTEL_ID).not("channex_id", "is", null),
        supabase.from("rate_plans").select("id, channex_id, room_type_id").eq("hotel_id", HOTEL_ID).not("channex_id", "is", null),
        supabase.from("hotels").select("currency").eq("id", HOTEL_ID).single(),
      ]);
      const typeRow = (typesRes.data ?? [])[0];
      const planRow = (plansRes.data ?? []).find((p) => p.room_type_id === typeRow?.id);
      const typeId = typeRow?.channex_id;
      const planId = planRow?.channex_id;
      const currency = hotelRes.data?.currency ?? "VND";
      const dayRate = currency === "USD" ? "100.00" : "1000000.00";
      if (!typeId || !planId)
        throw new Error("Chưa mapping loại phòng/gói giá trên Channex — chạy Bước 1 và 2 trước.");
      const now = new Date();
      const d1 = addDaysStr(now, 3);
      const d2 = addDaysStr(now, 4);
      const d3 = addDaysStr(now, 5);
      const code = "TEST" + String(Date.now()).slice(-6);
      const res = await fetch("/api/channex/test-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          booking: {
            property_id: propertyId,
            ota_name: TEST_VARIANTS[variant].ota,
            ota_reservation_code: code,
            arrival_date: d1,
            departure_date: d3,
            arrival_hour: "15:00",
            currency,
            payment_collect: variant === "offline" ? "property" : "ota",
            customer: {
              name: "Khách",
              surname: "Test Channex",
              phone: "0900000000",
              mail: "test@example.com",
            },
            rooms: [
              {
                room_type_id: typeId,
                rate_plan_id: planId,
                days: { [d1]: dayRate, [d2]: dayRate },
                occupancy: { adults: 2, children: 0, infants: 0, ages: [] },
                guests: [{ name: "Khách", surname: "Test Channex" }],
                services: [],
                taxes: [],
              },
            ],
            services: [],
          },
        }),
      });
      const json = await res.json();
      if (!json.ok)
        throw new Error(
          json.error +
            " — Nếu lỗi nhắc tới app/quyền, vào staging.channex.io, mở khách sạn → mục Apps và cài app «Booking CRS», rồi thử lại."
        );
      setMessage(
        `Đã tạo đơn test ${TEST_VARIANTS[variant].label} trên Channex (mã OTA ${code}, ở ${d1} → ${d3}). Đợi vài giây rồi bấm «Kéo đơn mới về PMS».`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Tạo đơn test thất bại");
    } finally {
      setBusy("");
    }
  }

  async function pullBookings() {
    if (!propertyId) return;
    setBusy("pull");
    setError(null);
    setMessage(null);
    setLines([]);
    try {
      const res = await fetch("/api/channex/feed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ propertyId }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error ?? "Kéo đơn thất bại");
      const revisions = (json.revisions ?? []) as CxRevision[];
      if (revisions.length === 0) {
        setMessage("Chưa có đơn mới nào trên Channex.");
        return;
      }

      // Du lieu doi chieu
      const [typesRes, plansRes, resvRes, revRes, membersRes] = await Promise.all([
        supabase.from("room_types").select("id, channex_id").eq("hotel_id", HOTEL_ID),
        supabase.from("rate_plans").select("id, channex_id").eq("hotel_id", HOTEL_ID),
        fetchAllPages((from, to) => supabase.from("reservations").select("id, channex_booking_id, check_in, check_out, guest_name, total_amount, split_stay_id, split_index, status").eq("hotel_id", HOTEL_ID).not("channex_booking_id", "is", null).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("channex_revisions").select("revision_id").eq("hotel_id", HOTEL_ID).order("revision_id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("reservations").select("id, group_id, status").eq("hotel_id", HOTEL_ID).not("group_id", "is", null).order("id").range(from, to)),
      ]);
      const typeByChannex = new Map(
        (typesRes.data ?? []).filter((t) => t.channex_id).map((t) => [t.channex_id as string, t.id])
      );
      const planByChannex = new Map(
        (plansRes.data ?? []).filter((p) => p.channex_id).map((p) => [p.channex_id as string, p.id])
      );
      const resByBooking = new Map(
        (resvRes.data ?? []).map((r) => [r.channex_booking_id as string, r.id])
      );
      const oldByBooking = new Map(
        (resvRes.data ?? []).map((r) => [
          r.channex_booking_id as string,
          { checkIn: r.check_in as string, checkOut: r.check_out as string, guestName: r.guest_name as string, total: r.total_amount as number },
        ])
      );
      const splitByBooking = new Set(
        (resvRes.data ?? []).filter((r) => r.split_stay_id).map((r) => r.channex_booking_id as string)
      );
      const processed = new Set((revRes.data ?? []).map((r) => r.revision_id));
      // Thanh vien nhom theo group_id (chi don chinh mang channex_booking_id).
      const membersByGroup = new Map<string, string[]>();
      for (const row of (membersRes.data ?? [])) {
        const gid = row.group_id as string;
        if (!membersByGroup.has(gid)) membersByGroup.set(gid, []);
        membersByGroup.get(gid)!.push(row.id as string);
      }
      // Xep thanh vien theo ma don: chinh (khong hau to) truoc, -2, -3 sau.
      const groupOrder = (id: string) => { const m = id.match(/-(\d+)$/); return m ? Number(m[1]) : 0; };
      for (const ids of membersByGroup.values()) ids.sort((a, b) => groupOrder(a) - groupOrder(b));
      const dShort = (d: string) => d.split("-").reverse().join("/");

      const ackIds: string[] = [];
      const touchedDates: string[] = [];
      const out: string[] = [];
      let nNew = 0,
        nMod = 0,
        nCancel = 0,
        nPending = 0;
      const statusById = new Map<string, string>();
      for (const r of resvRes.data ?? []) statusById.set(r.id, r.status);
      for (const r of membersRes.data ?? []) statusById.set(r.id, r.status);

      for (const rev of revisions) {
        const a = rev.attributes;
        if (processed.has(rev.id)) {
          ackIds.push(rev.id); // da luu tu truoc, chi can ack not
          continue;
        }
        const rooms = a.rooms ?? [];
        // Don nhieu phong: moi phong trong a.rooms la 1 don thanh vien (loai A).
        const roomTypeIds = rooms.map((r) => (r.room_type_id ? typeByChannex.get(r.room_type_id) : undefined));
        if (rooms.length === 0 || roomTypeIds.some((t) => !t)) {
          out.push(`⚠️ Bỏ qua 1 revision: loại phòng trên Channex chưa được mapping.`);
          continue; // khong ack -> van o lai trong feed de xu ly sau
        }
        const checkIn = a.arrival_date ?? rooms[0].checkin_date ?? addDaysStr(new Date(), 0);
        const checkOut = a.departure_date ?? rooms[0].checkout_date ?? checkIn;
        // Tien tung phong: lay theo phong; kenh khong gui gia tung phong thi chia deu tong don.
        const bookingTotal = money(a.amount);
        const roomTotals = rooms.map((r) => money(r.amount));
        const sumRoomTotals = roomTotals.reduce((s, v) => s + v, 0);
        const total = bookingTotal || sumRoomTotals;
        // Don 1 phong: giu nguyen tong cu (uu tien tong don) — khong doi hanh vi cu.
        const memberTotals = rooms.length === 1 ? [total] : sumRoomTotals > 0 ? roomTotals : rooms.map(() => Math.round(bookingTotal / rooms.length));
        // So khach tung phong: lay theo phong; don 1 phong thi lay ca tong don.
        const roomGuests = (r: (typeof rooms)[number]) => ({
          adults: r.occupancy?.adults ?? (rooms.length === 1 ? a.occupancy?.adults : undefined) ?? 2,
          children: r.occupancy?.children ?? (rooms.length === 1 ? a.occupancy?.children : undefined) ?? 0,
        });
        const collector = a.payment_collect === "ota" ? "channel_collect" : "hotel_collect";
        // Don Offline (CRS): nguon nam o meta.source (website / walk-in / telephone / email), ota_name chi ghi "Offline".
        const sourceName =
          a.ota_name && a.ota_name.toLowerCase() !== "offline"
            ? a.ota_name
            : (a.meta?.source ?? a.ota_name);
        // FIN2 — nguon OTA cua don nay + anh chup thue tien phong cua nguon
        // do (chi VAT8, khong VAT10). Keo lai khong chup lai — don giu ban
        // chup goc (chi insert moi co snapshot; update ben duoi khong doi).
        const pullSourceCode = sourceCodeFromOta(sourceName);
        const pullSourceId = pullSourceCode ? sourceByCode.get(pullSourceCode) ?? null : null;
        const pullSnapshot = taxTablesLoaded
          ? buildRoomTaxSnapshot(taxes, sourceAssigns, pullSourceId)
          : defaultRoomTaxSnapshot();
        const guestName =
          [a.customer?.name, a.customer?.surname].filter(Boolean).join(" ").trim() ||
          "Khách OTA";
        // Ghi chu dau don: loc bo bang tien cua Airbnb/HostelWorld, giu yeu cau that.
        const topNote = cleanChannexNote(a.notes);
        // CASE9FIX-20261213: note chi chua yeu cau that cua khach.
        const note = [topNote, ...roomNoteParts(rooms[0], topNote)].filter(Boolean).join("\n") || null;
        // Don thanh vien (phong 2 tro di): ghi chu rieng tung phong.
        const memberNote = (i: number) => roomNoteParts(rooms[i], null).join("\n") || null;

        const existingId = resByBooking.get(a.booking_id);
        // Don kenh da tach doan (chi xay ra neu sua tay/SQL): keo de len doan
        // chinh se pha noi ngay ca ky — bo qua, khong ack, de xu ly tay.
        if (existingId && splitByBooking.has(a.booking_id)) {
          out.push(`⚠️ Bỏ qua revision của đơn ${existingId}: đơn kênh đang thuộc kỳ tách đoạn, kéo đè sẽ phá nối ngày — xử lý tay ở trang chi tiết đơn.`);
          continue;
        }
        let reservationId = existingId;
        let pendingPayload: Record<string, unknown> | null = null;
        const existingMemberIds = existingId ? (membersByGroup.get(existingId) ?? [existingId]) : [];
        const needsReview = !!existingId && a.status !== "new" && existingMemberIds.some((mid) => ["in_house", "checked_out"].includes(statusById.get(mid) ?? ""));
        if (existingId && needsReview) {
          const patches = rooms.map((r, i) => {
            const g = roomGuests(r);
            const cxAddress = [a.customer?.address, a.customer?.city, a.customer?.zip].filter(Boolean).join(", ");
            const patch: Record<string, unknown> = {
              guest_name: guestName, guest_first_name: a.customer?.name ?? null, guest_last_name: a.customer?.surname ?? null,
              guest_phone: a.customer?.phone ?? null,
              ...(a.customer?.mail ? { guest_email: a.customer.mail } : {}),
              ...(a.customer?.country ? { guest_country: a.customer.country } : {}),
              ...(cxAddress ? { guest_address: cxAddress } : {}),
              group_id: rooms.length > 1 ? existingId : null, channel_code: channelFromOta(sourceName),
              payment_collector: collector, room_type_id: roomTypeIds[i]!,
              rate_plan_id: r.rate_plan_id ? planByChannex.get(r.rate_plan_id) ?? null : null,
              check_in: a.arrival_date ?? r.checkin_date ?? checkIn, check_out: a.departure_date ?? r.checkout_date ?? checkOut,
              adults: g.adults, children: g.children, total_amount: memberTotals[i], note: i === 0 ? note : memberNote(i),
            };
            if (a.status === "cancelled") patch.status = "cancelled";
            return { reservationId: existingMemberIds[i] ?? `${existingId}-${i + 1}`, isNew: !existingMemberIds[i], patch };
          });
          pendingPayload = {
            summary: `${a.status === "cancelled" ? "Kênh huỷ" : "Kênh sửa"} đơn ${existingId} (${sourceName ?? "OTA"}): ${dShort(checkIn)} → ${dShort(checkOut)}, tổng ${total.toLocaleString("vi-VN")}₫. Đơn đang ở/đã trả nên chưa áp dụng.`,
            sourceName: sourceName ?? null, revStatus: a.status, checkIn, checkOut, total, patches,
            cancelExcessIds: existingMemberIds.slice(rooms.length),
          };
        } else if (existingId) {
          // Cap nhat tung thanh vien theo phong tuong ung (theo thu tu phong).
          // Kenh them phong thi tao them don con; kenh bot phong thi huy don thua.
          const memberIds = membersByGroup.get(existingId) ?? [existingId];
          for (let i = 0; i < rooms.length; i++) {
            const r = rooms[i];
            const g = roomGuests(r);
            const cxAddress = [a.customer?.address, a.customer?.city, a.customer?.zip].filter(Boolean).join(", ");
            const patch: Record<string, unknown> = {
              guest_name: guestName,
              guest_first_name: a.customer?.name ?? null,
              guest_last_name: a.customer?.surname ?? null,
              guest_phone: a.customer?.phone ?? null,
              ...(a.customer?.mail ? { guest_email: a.customer.mail } : {}),
              ...(a.customer?.country ? { guest_country: a.customer.country } : {}),
              ...(cxAddress ? { guest_address: cxAddress } : {}),
              group_id: rooms.length > 1 ? existingId : null,
              channel_code: channelFromOta(sourceName),
              payment_collector: collector,
              room_type_id: roomTypeIds[i]!,
              rate_plan_id: r.rate_plan_id ? planByChannex.get(r.rate_plan_id) ?? null : null,
              check_in: a.arrival_date ?? r.checkin_date ?? checkIn,
              check_out: a.departure_date ?? r.checkout_date ?? checkOut,
              adults: g.adults,
              children: g.children,
              total_amount: memberTotals[i],
              note: i === 0 ? note : memberNote(i),
            };
            if (a.status === "cancelled") patch.status = "cancelled";
            // paid_amount khong ghi de khi keo lai: tien kenh tra chi ghi khi thuc su nhan duoc.
            const mid = memberIds[i];
            if (mid) {
              const { error: upErr } = await supabase.from("reservations").update(patch).eq("id", mid);
              if (upErr) throw new Error("Cập nhật đơn cũ lỗi: " + upErr.message);
            } else {
              const newId = `${existingId}-${i + 1}`;
              const { error: insErr } = await supabase.from("reservations").insert({
                id: newId,
                hotel_id: HOTEL_ID,
                account_id: ACCOUNT_ID,
                group_id: existingId,
                source_id: pullSourceId,
                tax_snapshot: pullSnapshot,
                ...patch,
                paid_amount: 0,
                status: a.status === "cancelled" ? "cancelled" : "confirmed",
                booked_at: a.inserted_at ?? new Date().toISOString(),
                channex_booking_id: null,
              });
              if (insErr) throw new Error("Ghi đơn mới lỗi: " + insErr.message);
              memberIds.push(newId);
            }
          }
          for (let i = rooms.length; i < memberIds.length; i++) {
            const { error: cxErr } = await supabase.from("reservations").update({ status: "cancelled" }).eq("id", memberIds[i]);
            if (cxErr) throw new Error("Huỷ phòng thừa lỗi: " + cxErr.message);
          }
        } else {
          reservationId = newCode();
          for (let i = 0; i < rooms.length; i++) {
            const r = rooms[i];
            const g = roomGuests(r);
            const { error: insErr } = await supabase.from("reservations").insert({
              id: i === 0 ? reservationId : `${reservationId}-${i + 1}`,
              hotel_id: HOTEL_ID,
              account_id: ACCOUNT_ID,
              group_id: rooms.length > 1 ? reservationId : null,
              source_id: pullSourceId,
              tax_snapshot: pullSnapshot,
              guest_name: guestName,
              guest_first_name: a.customer?.name ?? null,
              guest_last_name: a.customer?.surname ?? null,
              guest_phone: a.customer?.phone ?? null,
              guest_email: a.customer?.mail ?? null,
              guest_country: a.customer?.country ?? null,
              guest_address: [a.customer?.address, a.customer?.city, a.customer?.zip].filter(Boolean).join(", ") || null,
              channel_code: channelFromOta(sourceName),
              payment_collector: collector,
              room_type_id: roomTypeIds[i]!,
              rate_plan_id: r.rate_plan_id ? planByChannex.get(r.rate_plan_id) ?? null : null,
              check_in: a.arrival_date ?? r.checkin_date ?? checkIn,
              check_out: a.departure_date ?? r.checkout_date ?? checkOut,
              adults: g.adults,
              children: g.children,
              total_amount: memberTotals[i],
              // Don kenh thu ho cung bat dau voi da thu = 0: kenh no tien KS, ghi tien chi khi kenh thuc su tra (Folio) — giong Cloudbeds.
              paid_amount: 0,
              status: a.status === "cancelled" ? "cancelled" : "confirmed",
              note: i === 0 ? note : memberNote(i),
              booked_at: a.inserted_at ?? new Date().toISOString(),
              channex_booking_id: i === 0 ? a.booking_id : null,
            });
            if (insErr) throw new Error("Ghi đơn mới lỗi: " + insErr.message);
          }
          resByBooking.set(a.booking_id, reservationId);
        }

        const revRow: Record<string, unknown> = {
          revision_id: rev.id, booking_id: a.booking_id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
          rev_status: a.status, reservation_id: reservationId,
          ...(pendingPayload ? { payload: pendingPayload, review_status: "pending" } : {}),
        };
        let { error: revErr } = await supabase.from("channex_revisions").insert(revRow);
        if (revErr && pendingPayload) {
          throw new Error("Chưa chạy SQL EARLYOUT2 nên chưa lưu được sửa đổi kênh chờ duyệt: " + revErr.message);
        }
        if (revErr) throw new Error("Ghi nhật ký revision lỗi: " + revErr.message);

        // Ghi log keo don (AUDIT8) — de lan sau ngay don bi kenh de ve thi mo nhat ky la thay ngay.
        const old = oldByBooking.get(a.booking_id);
        let pullSummary: string;
        if (pendingPayload) {
          pullSummary = String(pendingPayload.summary);
        } else if (a.status === "cancelled") {
          pullSummary = `Kênh huỷ đơn ${guestName} · ${dShort(checkIn)} → ${dShort(checkOut)} (${sourceName ?? "OTA"})`;
        } else if (existingId && old && (old.checkIn !== checkIn || old.checkOut !== checkOut)) {
          pullSummary = `Kéo đơn từ ${sourceName ?? "OTA"} về, đè ngày cũ ${dShort(old.checkIn)} → ${dShort(old.checkOut)} thành ${dShort(checkIn)} → ${dShort(checkOut)}: ${guestName}`;
        } else if (existingId) {
          pullSummary = `Kéo đơn từ ${sourceName ?? "OTA"} về, cập nhật đơn ${reservationId}: ${guestName} · ${dShort(checkIn)} → ${dShort(checkOut)}`;
        } else {
          pullSummary = `Kéo đơn mới từ ${sourceName ?? "OTA"} về: ${guestName} · ${dShort(checkIn)} → ${dShort(checkOut)} · ${total.toLocaleString("vi-VN")}₫`;
        }
        await writeAuditLog({
          hotelId: HOTEL_ID,
          accountId: ACCOUNT_ID,
          action: "booking_pulled",
          entityType: "reservation",
          entityId: reservationId!,
          summary: pullSummary,
          details: {
            reservationId,
            channexBookingId: a.booking_id,
            source: sourceName ?? null,
            checkIn,
            checkOut,
            total,
            oldCheckIn: old?.checkIn ?? null,
            oldCheckOut: old?.checkOut ?? null,
            status: a.status,
          },
        });

        ackIds.push(rev.id);
        if (!pendingPayload) touchedDates.push(...stayDates(checkIn, checkOut));
        if (pendingPayload) nPending += 1;
        else if (a.status === "cancelled") nCancel += 1;
        else if (existingId) nMod += 1;
        else nNew += 1;
        out.push(pendingPayload
          ? `⚠️ Chờ duyệt: ${String(pendingPayload.summary)} Mở chi tiết đơn ${reservationId} để Áp dụng/Giữ nguyên.`
          : `${a.status === "cancelled" ? "🚫 Huỷ" : existingId ? "✏️ Sửa" : "🆕 Mới"}: ${guestName} — ${checkIn} → ${checkOut} — ${total.toLocaleString("vi-VN")}₫ (đơn PMS ${reservationId})`);
      }

      if (ackIds.length > 0) {
        const ackRes = await fetch("/api/channex/ack", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revisionIds: ackIds }),
        });
        const ackJson = await ackRes.json().catch(() => null);
        if (!ackJson?.ok)
          out.push("⚠️ Đơn đã lưu nhưng ack về Channex chưa trọn — kéo lại lần nữa sẽ chỉ ack bổ sung.");
      }
      // Don moi/sua/huy lam ton phong thay doi -> day lai cac dem lien quan
      if (touchedDates.length > 0) queueChannexDates([...new Set(touchedDates)]);
      setLines(out);
      setMessage(
        `Đã nhận từ Channex: ${nNew} đơn mới, ${nMod} đơn sửa, ${nCancel} đơn huỷ${nPending ? `, ${nPending} sửa đổi chờ duyệt ở chi tiết đơn` : ""}. Xem ở trang Đặt phòng / Lịch phòng.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nhận đơn thất bại");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="cb-card" style={{ padding: 16 }}>
      <div style={{ fontWeight: 700, fontSize: 15 }}>Nhận đơn từ Channex</div>
      <p style={{ color: "var(--nui-text-muted)", fontSize: 13, margin: "6px 0 12px" }}>
        Đơn đặt trên các kênh bán (qua Channex) sẽ được kéo về PMS tại đây. Đơn đã lưu thành công
        mới được báo đã nhận cho Channex, kéo lại không bị trùng.
      </p>
      {!propertyId ? (
        <div style={{ color: "var(--nui-warning)", fontSize: 13 }}>
          Chưa kết nối Channex — hãy chạy Bước 1 ở thẻ phía trên trước.
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            className="cb-btn-primary"
            onClick={pullBookings}
            disabled={busy !== ""}
            style={{ padding: "8px 14px", fontSize: 13 }}
          >
            {busy === "pull" ? "Đang kéo đơn..." : "Kéo đơn mới về PMS"}
          </button>
          <button
            className="cb-btn-ghost"
            onClick={() => createTestBooking()}
            disabled={busy !== ""}
            style={{ padding: "8px 14px", fontSize: 13 }}
          >
            {busy === "test:offline" ? "Đang tạo..." : "Tạo đơn test trên Channex"}
          </button>
          {OTA_VARIANTS.map((v) => (
            <button
              key={v}
              className="cb-btn-ghost"
              onClick={() => createTestBooking(v)}
              disabled={busy !== ""}
              style={{ padding: "8px 14px", fontSize: 13 }}
            >
              {busy === "test:" + v ? "Đang tạo..." : TEST_VARIANTS[v].btn}
            </button>
          ))}
        </div>
      )}
      {message && (
        <div
          style={{
            marginTop: 12,
            background: "var(--nui-success-soft)",
            color: "var(--nui-success)",
            borderRadius: 8,
            padding: "8px 10px",
            fontSize: 13,
          }}
        >
          {message}
        </div>
      )}
      {lines.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 13, color: "var(--nui-text)", lineHeight: 1.7 }}>
          {lines.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      )}
      {error && (
        <div
          style={{
            marginTop: 12,
            background: "var(--nui-danger-soft)",
            color: "var(--nui-danger)",
            borderRadius: 8,
            padding: "8px 10px",
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
}
