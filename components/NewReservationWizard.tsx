// AUDIT1278-20261225 — sua gia tung dem: san/0 chan cung; tran + lech >30% xac nhan.
// AUDIT1272-20261225 — Create New Reservation tu Lich phong mo Availability, giu san ngay/loai/phong/gia.
// AUDIT1269-20261224 — an toan gia dong bo: chan gia sai, tu xep hang Channex, xac nhan lech/ghi de.
// AUDIT1256-20261223 — create/edit_rate/assign/folio.charge/email/restriction/past theo quyen toa.
// AUDIT1255-20261222 — dong bo gia/dong ban/in/VAT/kiem dem/tien/nhat ky.
// AUDIT1253-20261222 — dong bo tien moi man hinh lien doi (quy tac Vos 2026-12-22).
// AUDIT1252-20261222 — Confirm Reservation tu Courtesy Hold dien san email khach.
// AUDIT1246-20261222 — mo tu Lich phong keo chon o trong: dien san phong/ngay.
// AUDIT1234-20261222 — mac dinh 1 nguoi lon.
"use client";
// AUDIT1233-20261222 — panel sua gia ro rang/dong nhat theme: nhan tieng Viet, ngay/thu, gia goc-sau sua-chenh lech, o gia co vien.
// AUDIT1232-20261222 — Select Source nhom Direct / Third Party OTA, ben thu tien theo lua chon, mau theme PMS.
// AUDIT1231-20261222 — mau wizard theo token PMS: o nguon trang/chu dam, xanh chi nut chinh/dang chon.
// AUDIT1230-20261222 — lich ngay bam ngoai/Esc dong khong chon; bo khung gia Allotment/Promo/View/Display/Payment, chi giu tinh nang that.
// AUDIT1229-20261222 — mot Select Source duy nhat; Le tan kem nguon phu trong cung o chon.
// AUDIT1228-20261222 — Availability layout Cloudbeds: bang loai phong/gia/ton/khach/so luong + sua gia inline.
// AUDIT1227-20261222 — doi kenh/ngay/loai dat ve chua tim + nut SEARCH o khung trong; hang nguon thang hang.
// AUDIT1225-20261221 — Details tren 14 dem: thang thu gon het, bam moi mo tung dem.
// AUDIT1224-20261221 — don dai: sua gia cuon trong the + nut dinh, Details gop thang, tom tat het tran.
// AUDIT1223-20261221 — wizard dong bo booking-rules moi nhat, het gach do stopSellError.
// STOPLOAD1-20261219 — wizard hien chan dong ban theo goi ngay o buoc chon phong.
// NOMINUS2-20261217 — thu go dau tru: o do, khoa luu toi khi xoa trong o.
// EMAIL1-20261216 — tao don truc tiep xong gui xac nhan email, loi khong lam hong don.
// CASE38FIX3-20261215 — helper theo han muc ben tra; sentinel chi trong comment.
// CASE38FIX2-20261215 — nhan thu tien dung ben thu (OTA: kenh thu ho).
// CASE16FIX-20261213 — don vua tao khong tinh ton 2 lan.
// CASE11FIX-20261213 — kiem tra SDT + ngay sinh 1926-nay.
// FIX33 — components/NewReservationWizard.tsx (Tao don 5 buoc); tong ket tao don: chua thue + VAT = tong.
// Chon goi chuan nhu luoi gia: goi goc room_only truoc, roi goi suy ra theo cong thuc kenh.
// Buoc 1 them tung phong vao gio (moi phong = 1 don rieng); buoc 2-4 xac nhan, khach, dich vu them roi tao don.
// Doi sang token toi gian 2026-11-21; moi buoc kiem tra qua lib/booking-rules.ts truoc khi luu.

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { NEGATIVE_MONEY_ERROR, isNegativeMoneyText, moneyInputText, parseMoneyInput, parseUnsignedMoney, unsignedIntegerText, useMinusAttempt } from "@/lib/money-input"; // NOMINUS2-20261217
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { writeAuditLog } from "@/lib/audit-log";
import ConfirmDialog from "@/components/ConfirmDialog";
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import {
  addonProductCode,
  CHANNELS,
  CHANNEL_FORMULA,
  CHANNEL_SOURCE_CODE,
  isOtaChannelCode,
  DEFAULT_TAXES,
  defaultProductAssignments,
  FALLBACK_PRIMARY_SOURCES,
  getChannelName,
  splitGuestName,
  type BaseRatePeriod,
  type InventoryBlock,
  type ProductTaxAssignment,
  type RatePlan,
  type Reservation,
  type Room,
  type RoomBlock,
  type RoomHold,
  type RoomType,
  type SourceTaxAssignment,
  type TaxFee,
} from "@/lib/mock-data";
import {
  buildRoomTaxSnapshot,
  defaultRoomTaxSnapshot,
  fittingRooms,
  loadTaxTables,
  nightsBetween,
  priceBreakdown,
  applyNightlyRates,
  LONG_STAY_NIGHTS,
  arrivalError,
  stopSellError, inventoryStopSellError, // AUDIT1255
  departureError,
  dobError,
  phoneError,
  roomFits,
  roomVatOfSnapshot,
  roomsLeftRange,
  serviceVatForNewLine,
  stayLengthError,
  validateCreate,
  type AvailabilityData,
  type PriceBreakdown,
  type StayRestrictions,
} from "@/lib/booking-rules";
import { DatePicker } from "@/components/DatePicker";
import { IconBed, IconCalendar, IconCheck, IconSearch } from "@/components/icons";
import { useToast } from "@/components/Toast";
import { formatMoney, roundMoney } from "@/lib/money"; // CURR3-20261218
import { emailApi } from "@/lib/email-client";
import { useHotelPermissions } from "@/lib/current-role"; // AUDIT1256-20261223
import { PRICE_DEVIATION_CONFIRM_PCT, needsPriceDeviationConfirm, priceCeilingWarning, priceDeviationPct, priceSafetyError } from "@/lib/pricing-safety"; // AUDIT1278

type WizardProps = {
  hotelId: string;
  accountId: string;
  currency: string;
  roomTypes: RoomType[];
  rooms: Room[];
  ratePlans: RatePlan[];
  reservations: Reservation[];
  roomBlocks: RoomBlock[];
  holds: RoomHold[];
  invBlocks: InventoryBlock[];
  priceOverrides: Record<string, number>;
  baseRatePeriods: BaseRatePeriod[];
  restrictions: StayRestrictions;
};

// 1 phong trong gio = 1 don se tao (moi don 1 ma rieng).
type CartItem = {
  key: string;
  roomTypeId: string;
  planId: string;
  adults: number;
  children: number;
  roomNumber: string;
  status: "confirmed" | "pending";
  nightlyRates?: Record<string, number>;
};

type AddOn = { id: string; name: string; basis: "night" | "stay"; qty: number; unitPrice: number; qtyText?: string; unitPriceText?: string }; // FREEZE3FIX: khong cho nhap dau tru

const ADDON_NAMES = ["Ăn sáng", "Giường phụ", "Đưa đón sân bay", "Trả phòng muộn"];
// Don gia mac dinh cho tung dich vu them — chi ghi gia nao da biet
// chac (An sang 50.000₫ theo don test thuc te); dich vu chua biet
// gia thi de 0 va hoi lai luc tao don, khong tu dat gia ao.
const ADDON_DEFAULT_PRICES: Record<string, number> = { "Ăn sáng": 50000 };

const STEPS = [
  { n: 1, label: "Availability" },
  { n: 2, label: "Details" },
  { n: 3, label: "Guests" },
  { n: 4, label: "Add-ons" },
];

const newCode = () =>
  Array.from({ length: 10 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)]).join("");

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const fmtDate = (d: string) => d.split("-").reverse().join("/");
const weekdayLabel = (d: string) => ["CN", "T2", "T3", "T4", "T5", "T6", "T7"][new Date(`${d}T00:00:00`).getDay()]; // AUDIT1233
const monthKey = (d: string) => d.slice(0, 7);
const monthLabel = (d: string) => `Tháng ${Number(d.slice(5, 7))}/${d.slice(0, 4)}`;
function groupByMonth<T extends { date: string }>(rows: T[]): { key: string; label: string; rows: T[] }[] {
  const out: { key: string; label: string; rows: T[] }[] = [];
  for (const r of rows) {
    const k = monthKey(r.date);
    const last = out[out.length - 1];
    if (last && last.key === k) last.rows.push(r);
    else out.push({ key: k, label: monthLabel(r.date), rows: [r] });
  }
  return out;
}

const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};

type ExtendPrefill = { sourceBookingId: string; planId?: string; moveFromRoom?: string; sourceChannelCode?: string; addedTotal?: number; guestName: string; guestPhone: string; guestEmail?: string; guestDob?: string; guestGender?: string; guestCountry?: string; guestAddress?: string; guestTaxId?: string; roomTypeId: string; roomNumber: string; checkIn: string; checkOut: string; adults: number; children: number }; // CASE28FIX-20261214

export default function NewReservationWizard({
  hotelId,
  accountId,
  currency,
  roomTypes,
  rooms,
  ratePlans,
  reservations,
  roomBlocks,
  holds,
  invBlocks,
  priceOverrides,
  baseRatePeriods,
  restrictions,
}: WizardProps) {
  const { showToast } = useToast();
  const perm = useHotelPermissions(hotelId); // AUDIT1256-20261223
  const canCreate = perm.can("reservations.create");
  const canEditRate = perm.can("reservations.edit_rate");
  const canAssignRoom = perm.can("reservations.assign_room");
  const canCharge = perm.can("folio.charge");
  const canPastDates = perm.can("reservations.past_dates");
  const permTitle = (ok: boolean, label: string) => (ok ? undefined : `Vai của bạn không có quyền ${label} ở tòa này`);
  const denyCreate = () => { if (!canCreate) { setError("Vai của bạn không có quyền tạo đơn ở tòa này."); return true; } return false; };
  // AUDIT1256: vuot han che chi bo min/max + CTA/CTD; stop-sell/dong ban van chan.
  const effectiveRestrictions: StayRestrictions = perm.can("reservations.override_restrictions")
    ? Object.fromEntries(Object.entries(restrictions).map(([k, v]) => [k, { stopSell: v.stopSell }]))
    : restrictions;
  const minus = useMinusAttempt(); // NOMINUS2-20261217
  const [step, setStep] = useState(1);
// Hop xac nhan dung chung (thay cho confirm() cua trinh duyet).
  const [confirmReq, setConfirmReq] = useState<{ message: string; confirmLabel: string; resolve: (ok: boolean) => void } | null>(null);
  function askConfirm(message: string, confirmLabel = "Xác nhận") {
    return new Promise<boolean>((resolve) => setConfirmReq({ message, confirmLabel, resolve }));
  }
  const [maxStep, setMaxStep] = useState(1);
  const [todayStr, setTodayStr] = useState("");
  const [source, setSource] = useState("frontdesk");
  // Nguon dat phong (FIN2): o chon rieng, chi nguon chinh; mac dinh Le tan.
  // Thue tien phong cua don chup theo nguon nay (snapshot) luc tao don.
  const [bookSourceCode, setBookSourceCode] = useState("front-desk");
  const [paymentCollectorChoice, setPaymentCollectorChoice] = useState<"channel_collect" | "hotel_collect">("hotel_collect"); // AUDIT1232
  const [primarySources, setPrimarySources] = useState<{ id: string; code: string; name: string }[]>([]);
  const [taxes, setTaxes] = useState<TaxFee[]>(DEFAULT_TAXES);
  const [sourceAssigns, setSourceAssigns] = useState<SourceTaxAssignment[]>([]);
  const [productAssigns, setProductAssigns] = useState<ProductTaxAssignment[]>(defaultProductAssignments());
  const [taxTablesLoaded, setTaxTablesLoaded] = useState(false);
  // Tab Dai han (rieng): chi don tao o tab nay moi ap quy tac trong 1 ngay truoc khi nhan.
  const [isLongStayTab, setIsLongStayTab] = useState(false);
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [adults, setAdults] = useState(1); // AUDIT1234-20261222
  const [children, setChildren] = useState(0);
  const [searched, setSearched] = useState(false);
  // So khach rieng tung dong loai phong o buoc 1 (mac dinh = so khach o form tim).
  const [rowGuests, setRowGuests] = useState<Record<string, { adults: number; children: number }>>({});
  const [rowQty, setRowQty] = useState<Record<string, number>>({}); // AUDIT1228: so luong phong moi dong (Cloudbeds QUANTITY)
  const [typeFilter, setTypeFilter] = useState("all"); // AUDIT1228
  const [policyFilter, setPolicyFilter] = useState("all"); // AUDIT1228: loc theo goi gia
  const [priceMode, setPriceMode] = useState<"starting" | "avg">("starting"); // AUDIT1228
  const [cart, setCart] = useState<CartItem[]>([]);
  // Trang thai mac dinh cho don moi: doc tu profile.defaultDirectStatus cua KS.
  const [defaultStatus, setDefaultStatus] = useState<"confirmed" | "pending">("confirmed");
  // Gia tung dem sua tay cho tung loai phong (khoa: roomTypeId).
  const [rateEdits, setRateEdits] = useState<Record<string, Record<string, number>>>({});
  const [editingTypeId, setEditingTypeId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestDob, setGuestDob] = useState("");
  const [guestGender, setGuestGender] = useState("");
  const [guestCountry, setGuestCountry] = useState("");
  const [guestAddress, setGuestAddress] = useState("");
  const [guestTaxId, setGuestTaxId] = useState("");
  const [addOns, setAddOns] = useState<AddOn[]>([]);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false); // AUDIT1222: khoa dong bo, bam dup luc hop xac nhan chua tao trung don/dich vu
  const [createdCodes, setCreatedCodes] = useState<string[]>([]);
  const [localCreated, setLocalCreated] = useState<Reservation[]>([]);
  // Giu phong dang chuyen thanh don (mo tu Lich phong): loai no ra khoi
  // ton khi kiem tra, de phong giu khong tu chan chinh no.
  const [convertHold, setConvertHold] = useState<RoomHold | null>(null);
  // Gia han don kenh: dem them tao thanh don moi (nguon Le tan) — giu
  // don goc de ghi nhat ky sau khi tao don moi xong.
  const [extendSource, setExtendSource] = useState<ExtendPrefill | null>(null);

  // Ngay hom nay that theo gio dia phuong (tinh o client, sau khi mount).
  useEffect(() => {
    // CASE16FIX-20261213: khong nap don vua tao tu sessionStorage — khi mo lai
    // wizard, DB da co cac don do, nap them se tinh ton 2 lan va bao het phong gia.
    try { window.sessionStorage.removeItem(`pms-wizard-created-${hotelId}`); } catch { /* bo qua */ }
    const t = localToday();
    setTodayStr(t);
    setCheckIn(t);
    setCheckOut(addDays(t, 1));
    // Mac dinh trang thai don moi: doc tu profile.defaultDirectStatus cua KS.
    (async () => {
      let dflt: "confirmed" | "pending" = "confirmed";
      try {
        const { data } = await supabase.from("hotels").select("profile").eq("id", hotelId).maybeSingle();
        const p = (data?.profile ?? {}) as { defaultDirectStatus?: string };
        if (p.defaultDirectStatus === "pending") dflt = "pending";
      } catch { /* bo qua */ }
      setDefaultStatus(dflt);
      // Mo tu 1 giu phong tren Lich phong: dien san ten / sdt / ngay / phong.
      let holdId: string | null = null;
      try { holdId = window.sessionStorage.getItem("pms-hold-to-booking"); } catch { /* bo qua */ }
      let extJson: string | null = null;
      try { extJson = window.sessionStorage.getItem("pms-extend-to-booking"); } catch { /* bo qua */ }
      // AUDIT1246: keo chon o trong tren Lich phong -> Create New Reservation.
      let calJson: string | null = null;
      try { calJson = window.sessionStorage.getItem("pms-calendar-to-booking"); } catch { /* bo qua */ }
      if (calJson && !holdId && !extJson) {
        try { window.sessionStorage.removeItem("pms-calendar-to-booking"); } catch { /* bo qua */ }
        try {
          const cal = JSON.parse(calJson) as { roomNumber?: string; roomTypeId?: string; checkIn?: string; checkOut?: string };
          if (cal.checkIn && cal.checkOut && cal.checkOut > cal.checkIn) {
            setSource("frontdesk");
            setBookSourceCode("front-desk");
            setCheckIn(cal.checkIn);
            setCheckOut(cal.checkOut);
            setSearched(true);
            setStep(1);
            setMaxStep(1);
            if (cal.roomTypeId) setTypeFilter(cal.roomTypeId);
            const room = cal.roomNumber ? rooms.find((r) => r.number === cal.roomNumber) : undefined;
            const plan = room ? standardPlanFor("frontdesk", room.roomTypeId) : undefined;
            if (room && plan) {
              const bd = priceBreakdown(plan, ratePlans, cal.checkIn, cal.checkOut, 1, 0, priceOverrides, baseRatePeriods, currency);
              if (bd && bd.unpriced.length === 0) {
                setCart([{ key: `ci-${Date.now()}`, roomTypeId: room.roomTypeId, planId: plan.id, adults: 1, children: 0, roomNumber: room.number, status: dflt }]);
              }
            }
          }
        } catch { /* bo qua */ }
        return;
      }
      if (!holdId && !extJson) return;
      if (extJson) {
        try { window.sessionStorage.removeItem("pms-extend-to-booking"); } catch { /* bo qua */ }
        try {
          const ext = JSON.parse(extJson) as ExtendPrefill;
          if (ext.checkIn && ext.checkOut && ext.checkOut > ext.checkIn) {
            setExtendSource(ext);
            setSource("frontdesk");
            setBookSourceCode("front-desk");
            setCheckIn(ext.checkIn);
            setCheckOut(ext.checkOut);
            setGuestName(ext.guestName ?? "");
            setGuestPhone(ext.guestPhone ?? "");
            setGuestEmail(ext.guestEmail ?? "");
            setGuestDob(ext.guestDob ?? "");
            setGuestGender(ext.guestGender ?? "");
            setGuestCountry(ext.guestCountry ?? "");
            setGuestAddress(ext.guestAddress ?? "");
            setGuestTaxId(ext.guestTaxId ?? "");
            setAdults(ext.adults || 2);
            setChildren(ext.children || 0);
            setNote(`Gia hạn từ đơn ${ext.sourceBookingId} — đêm thêm bán trực tiếp (nguồn Lễ tân), không sửa đơn gốc.${ext.moveFromRoom ? ` Khách chuyển từ phòng ${ext.moveFromRoom} sang phòng ${ext.roomNumber} ngày ${fmtDate(ext.checkIn)}.` : ""}`);
            setSearched(true);
            const room = ext.roomNumber ? rooms.find((r) => r.number === ext.roomNumber) : undefined;
            const plan = ratePlans.find((p) => p.id === ext.planId && p.roomTypeId === ext.roomTypeId) ?? standardPlanFor("frontdesk", ext.roomTypeId); // CASE28FIX-20261214
            if (room && plan) {
              const bd = priceBreakdown(plan, ratePlans, ext.checkIn, ext.checkOut, ext.adults || 2, ext.children || 0, priceOverrides, baseRatePeriods, currency);
              if (bd && bd.unpriced.length === 0) {
                setCart([{ key: `ci-${Date.now()}`, roomTypeId: ext.roomTypeId, planId: plan.id, adults: ext.adults || 2, children: ext.children || 0, roomNumber: room.number, status: dflt }]);
                setStep(2);
                setMaxStep(2);
              }
            }
          }
        } catch { /* bo qua */ }
      }
      if (!holdId) return;
      try { window.sessionStorage.removeItem("pms-hold-to-booking"); } catch { /* bo qua */ }
      (async () => {
        const { data } = await supabase.from("room_holds").select("*").eq("id", holdId).single();
        if (!data || data.status !== "active") return;
        const hold: RoomHold = {
          id: data.id, roomNumber: data.room_number, from: data.from_date, to: data.to_date,
          guestName: data.guest_name ?? "", guestPhone: data.guest_phone ?? "", guestEmail: data.guest_email ?? "",
          reason: data.reason ?? "", expiresAt: data.expires_at, status: data.status,
        };
        setConvertHold(hold);
        setCheckIn(hold.from);
        setCheckOut(addDays(hold.to, 1));
        setGuestName(hold.guestName);
        setGuestPhone(hold.guestPhone);
        setGuestEmail(hold.guestEmail ?? ""); // AUDIT1252
        setSearched(true);
        const room = rooms.find((r) => r.number === hold.roomNumber);
        if (!room) return;
        const plan = standardPlanFor("frontdesk", room.roomTypeId);
        if (!plan) return;
        const bd = priceBreakdown(plan, ratePlans, hold.from, addDays(hold.to, 1), 1, 0, priceOverrides, baseRatePeriods, currency);
        if (!bd || bd.unpriced.length > 0) return;
        setCart([{
          key: `ci-${Date.now()}`,
          roomTypeId: room.roomTypeId,
          planId: plan.id,
          adults: 1,
          children: 0,
          roomNumber: hold.roomNumber,
          status: dflt,
        }]);
        setStep(2);
        setMaxStep(2);
      })();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tai bang thue + cay nguon chinh (FIN2) — dung de chup snapshot + tinh VAT10 mon them.
  useEffect(() => {
    (async () => {
      const t = await loadTaxTables(hotelId);
      setTaxes(t.taxes);
      setSourceAssigns(t.sourceAssignments);
      setProductAssigns(t.productAssignments);
      setTaxTablesLoaded(t.loaded);
      try {
        const { data } = await supabase
          .from("reservation_sources")
          .select("id, code, name, kind, is_group")
          .eq("hotel_id", hotelId)
          .order("sort_order"); // CASE38FIX-20261215: nap ca nguon OTA ben thu ba
        const rows = ((data ?? []) as Record<string, unknown>[]).filter((r) => r.is_group !== true && !String(r.name ?? "").startsWith("Hình thức thu tiền:")); // CASE38FIX-20261215
        if (rows.length > 0) {
          const list = rows.map((r) => ({ id: String(r.id), code: String(r.code ?? ""), name: String(r.name ?? "") }));
          setPrimarySources(list);
          // Dong bo o chon theo du lieu that (bay select mau): neu ma dang
          // chon khong co trong danh sach that thi doi sang Le tan / dau tien.
          setBookSourceCode((cur) => {
            if (list.some((x) => x.code === cur)) return cur;
            const frontDesk = list.find((x) => x.code === "front-desk");
            return frontDesk ? frontDesk.code : list[0].code;
          });
        }
      } catch { /* bo qua — dung danh sach mac dinh */ }
    })();
  }, [hotelId]);

  // Nguon chon trong o (mac dinh theo seed PROP4) + id cua no (null neu
  // bang nguon chua co du lieu — luc do snapshot dung ban chup mac dinh).
  const primaryOnly = primarySources.filter((x) => ["website", "walk-in", "phone", "email", "front-desk"].includes(x.code));
  const sourceOptions = primaryOnly.length > 0 ? primaryOnly : FALLBACK_PRIMARY_SOURCES;
  // CASE38FIX-20261215: OTA/Website khoa nguon theo kenh; chi Le tan moi
  // chon duoc nguon truc tiep (di bo/dien thoai/email/le tan).
  const lockedSourceCode = source === "frontdesk" ? null : (CHANNEL_SOURCE_CODE[source] ?? source);
  const effectiveSourceCode = lockedSourceCode ?? bookSourceCode;
  const effectiveSourceName = isOtaChannelCode(source)
    ? `${getChannelName(source)} (OTA)`
    : (primarySources.find((x) => x.code === effectiveSourceCode)?.name ?? sourceOptions.find((x) => x.code === effectiveSourceCode)?.name ?? getChannelName(source));
  const bookSourceId = primarySources.find((x) => x.code === effectiveSourceCode)?.id ?? null;
  // AUDIT1229: mot o Select Source duy nhat nhu Cloudbeds. OTA/Website la
  // mot lua chon; Le tan tach thanh nguon phu ngay trong cung o chon
  // (gia van theo goi Front Desk, nguon phu chi ghi nhan + chup thue).
  const frontDeskSubSources = sourceOptions.filter((o) => o.code !== "website");
  const frontDeskSubCode = frontDeskSubSources.some((o) => o.code === bookSourceCode) ? bookSourceCode : "front-desk";
  const effectiveCollector = isOtaChannelCode(source) ? paymentCollectorChoice : "hotel_collect"; // AUDIT1232
  const selectSourceValue = source === "frontdesk" ? `frontdesk:${frontDeskSubCode}` : isOtaChannelCode(source) ? `ota:${source}:${effectiveCollector}` : source;
  // Anh chup thue tien phong cho don moi: theo nguon da chon; bang thue
  // chua tai duoc (chua chay SQL) thi dung ban chup mac dinh VAT8.
  const bookingSnapshot = () =>
    taxTablesLoaded ? buildRoomTaxSnapshot(taxes, sourceAssigns, bookSourceId) : defaultRoomTaxSnapshot();

  const nights = nightsBetween(checkIn, checkOut);
  // FIN1 — dung ham tien chung (VND lam tron nghin, USD 2 so thap phan).
  const money = (n: number) => formatMoney(n, currency);

  const avail: AvailabilityData = useMemo(() => {
    // CASE16FIX-20261213: don vua tao chi giu tam trong lan mo wizard nay de
    // khong dat vuot ton truoc khi tai lai trang; neu danh sach DB da co ma
    // don do thi khong cong them lan nua.
    const dbIds = new Set(reservations.map((r) => r.id));
    const merged = [...reservations, ...localCreated.filter((r) => !dbIds.has(r.id))];
    return { rooms, reservations: merged, blocks: roomBlocks, invBlocks, holds: convertHold ? holds.filter((h) => h.id !== convertHold.id) : holds };
  }, [rooms, reservations, localCreated, roomBlocks, invBlocks, holds, convertHold]);

  const plansFor = (channelCode: string, roomTypeId: string) =>
    ratePlans.filter((p) => p.channelCode === channelCode && p.roomTypeId === roomTypeId);

  const standardPlanFor = (channelCode: string, roomTypeId: string) => {
    const list = plansFor(channelCode, roomTypeId);
    return (
      list.find((p) => !p.derivedFromId && p.mealPlan === "room_only") ??
      // Goi suy ra chuan: ke thua tu gia Website theo cong thuc cua kenh.
      list.find((p) => p.derivedFromId && p.formulaId === CHANNEL_FORMULA[channelCode]) ??
      list.find((p) => p.derivedFromId) ??
      list[0]
    );
  };

  // ---------- buoc 1: cac loai phong tim duoc ----------
  const offers = useMemo(() => {
    if (!searched || nights <= 0) return [];
    return roomTypes
      .filter((t) => t.active !== false)
      .map((t) => {
        const plan = standardPlanFor(source, t.id);
        // Tab Dai han: tinh ton ca dem truoc ngay nhan (phong phai trong 1 ngay truoc).
        const left = roomsLeftRange(avail, t.id, isLongStayTab ? addDays(checkIn, -1) : checkIn, checkOut, source);
        const g = rowGuests[t.id] ?? { adults, children };
        const bd = plan
          ? priceBreakdown(plan, ratePlans, checkIn, checkOut, g.adults, g.children, priceOverrides, baseRatePeriods, currency)
          : null;
        const stayErr = plan ? stayLengthError(effectiveRestrictions, plan.id, checkIn, nights) : undefined; // AUDIT1256
        const blockErr = inventoryStopSellError(invBlocks, source, t.id, checkIn, checkOut) ?? (plan ? stopSellError(restrictions, plan.id, checkIn, checkOut) : undefined) ?? stayErr ?? (plan ? arrivalError(effectiveRestrictions, plan.id, checkIn) : undefined) ?? (plan ? departureError(effectiveRestrictions, plan.id, checkOut) : undefined); // AUDIT1256
        return { type: t, plan, left: left.minLeft, worstDate: left.worstDate, bd, guests: g, blockErr };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searched, nights, roomTypes, source, checkIn, checkOut, adults, children, rowGuests, avail, ratePlans, priceOverrides, baseRatePeriods, restrictions, isLongStayTab]);

  // Gia cua 1 phong trong gio (tinh lai theo ngay/so khach hien tai).
  // Phong nao sua gia tay thi dung gia da sua cho cac dem do.
  const breakdownFor = (item: CartItem): PriceBreakdown | null => {
    const plan = ratePlans.find((p) => p.id === item.planId);
    if (!plan) return null;
    return applyNightlyRates(priceBreakdown(plan, ratePlans, checkIn, checkOut, item.adults, item.children, priceOverrides, baseRatePeriods, currency), item.nightlyRates);
  };

  const addonAmount = (a: AddOn) => a.unitPrice * a.qty * (a.basis === "night" ? Math.max(nights, 0) : 1);
  const addonLabel = (a: AddOn) =>
    `${a.name} — ${a.qty} × ${a.basis === "night" ? `${Math.max(nights, 0)} đêm` : "lượt"}`;
  // AUDIT1222: dong dich vu giong het (ten + cach tinh + don gia) gop so
  // luong thanh 1 dong khi tinh tien/ghi Folio — bam "+ Them dich vu" 2 lan
  // khong con sinh 2 dong trung nhau tren moi don. Khac gia/cach tinh van rieng.
  const mergedAddOns = useMemo(() => {
    const byKey = new Map<string, AddOn>();
    for (const a of addOns) {
      const key = `${a.name}|${a.basis}|${a.unitPrice}`;
      const prev = byKey.get(key);
      if (prev) byKey.set(key, { ...prev, qty: prev.qty + a.qty, qtyText: undefined });
      else byKey.set(key, { ...a });
    }
    return [...byKey.values()];
  }, [addOns]);
  const addOnsTotal = mergedAddOns.reduce((s, a) => s + addonAmount(a), 0);
  // VAT10 tung mon them (tinh theo thue san pham dang bat luc tao don).
  const addonVat = (a: AddOn) => serviceVatForNewLine(addonAmount(a), addonProductCode(a.name), taxes, productAssigns, currency).taxAmount;
  const addOnsVat = mergedAddOns.reduce((s, a) => s + addonVat(a), 0);
  const cartRoomSum = cart.reduce((s, item) => {
    const bd = breakdownFor(item);
    return s + (bd ? bd.roomTotal + bd.feesTotal : 0);
  }, 0);
  const addOnsAll = addOnsTotal * cart.length; // dich vu them ap dung cho moi don
  const addOnsAllVat = addOnsVat * cart.length;
  // VAT8 tien phong tung dem (nhu computeTaxLines o chi tiet don) — chi de
  // tach dong chua thue + VAT o man hinh xac nhan, tong khong doi.
  const roomVatRate = roomVatOfSnapshot(bookingSnapshot()).rate;
  const roomVat8 = cart.reduce((s, item) => {
    const bd = breakdownFor(item);
    return s + (bd ? bd.perNight.reduce((a, n) => a + (n.price == null ? 0 : roundMoney((n.price * roomVatRate) / (100 + roomVatRate), currency)), 0) : 0);
  }, 0);
  const subtotal = cartRoomSum + addOnsAll + addOnsAllVat;
  const grandTotal = subtotal;
  const balanceDue = grandTotal; // chua thu tien — thu tai quay sau khi tao don

  function goTo(n: number) {
    if (minus.minusAttempt && n !== step) return setError(NEGATIVE_MONEY_ERROR); // NOMINUS2: o chua xoa trong thi khong roi buoc (o bi go khoi man hinh se ket co)
    if (n <= maxStep && n <= 4) {
      setStep(n);
      setError("");
    }
  }

  function runSearch() {
    if (denyCreate()) return; // AUDIT1256
    if (minus.minusAttempt) return setError(NEGATIVE_MONEY_ERROR);
    if (!checkIn || !checkOut) return setError("Chọn ngày đến / ngày đi.");
    if (nightsBetween(checkIn, checkOut) <= 0) return setError("Ngày đi phải sau ngày đến.");
    if (todayStr && checkIn < todayStr && !canPastDates) return setError("Ngày đến đã qua — tạo đơn ngày quá khứ cần quyền của Quản lý tòa/Admin."); // AUDIT1256
    if (adults < 1) return setError("Phải có ít nhất 1 người lớn.");
    setError("");
    setSearched(true);
  }

  // Doi kenh/ngay/loai dat thi gio cu + ket qua tim cu khong con dung:
  // ve chua tim de tieu de (so dem) va than trang khong lech nhau (AUDIT1227).
  function clearCartForNewSearch() {
    setSearched(false);
    setCart([]);
    setRowGuests({});
    setRowQty({});
    setRateEdits({});
    setEditingTypeId(null);
    setEditDraft({});
    setStep(1);
    setMaxStep(1);
  }

  function addToCart(offer: (typeof offers)[number]) {
    if (denyCreate()) return; // AUDIT1256
    if (minus.minusAttempt) return setError(NEGATIVE_MONEY_ERROR);
    const plan = offer.plan;
    if (!plan || !offer.bd || offer.bd.unpriced.length > 0) return;
    const g = offer.guests;
    // CASE5FIX-20261213: 0 nguoi lon thi khong them phong duoc —
    // truoc day ADD van bam duoc va o chon hien 1 nen tuong da chuan hoa.
    if (!Number.isFinite(g.adults) || g.adults < 1) return setError("Phải có ít nhất 1 người lớn.");
    if (!Number.isFinite(g.children) || g.children < 0) return setError("Số trẻ em không âm.");
    if (g.adults + g.children > offer.type.maxOccupancy) return;
    const already = cart.filter((i) => i.roomTypeId === offer.type.id).length;
    const qty = Math.min(Math.max(rowQty[offer.type.id] ?? 1, 1), offer.left - already);
    if (qty < 1) return; // da them het so phong con trong cua loai nay
    setCart((prev) => [
      ...prev,
      ...Array.from({ length: qty }, (_, i) => ({
        key: `ci-${Date.now()}-${prev.length + i}`,
        roomTypeId: offer.type.id,
        planId: plan.id,
        adults: g.adults,
        children: g.children,
        roomNumber: "",
        status: defaultStatus,
        ...(rateEdits[offer.type.id] ? { nightlyRates: rateEdits[offer.type.id] } : {}),
      })),
    ]);
    setError("");
  }

  // Mo bang sua gia tung dem cho 1 loai phong (dien san gia theo goi).
  function openRateEditor(o: (typeof offers)[number]) {
    if (!canEditRate) return setError("Sửa giá từng đêm cần quyền của FO Supervisor/Quản lý/Admin."); // AUDIT1256
    if (!o.bd) return;
    minus.reset(); // NOMINUS2: ban nhap gia cu bi bo, nap lai gia goc/gia da luu
    const current = rateEdits[o.type.id];
    const draft: Record<string, string> = {};
    o.bd.perNight.forEach((n) => { draft[n.date] = String(current?.[n.date] ?? n.price ?? ""); });
    setEditDraft(draft);
    setEditingTypeId(o.type.id);
  }
  // Kiem tra roi luu gia sua: moi dem phai co gia la so >= 0.
  async function applyRateEdit(o: (typeof offers)[number]) {
    if (!canEditRate) return setError("Sửa giá từng đêm cần quyền của FO Supervisor/Quản lý/Admin."); // AUDIT1256
    if (!o.bd) return;
    if (minus.minusAttempt) return setError(NEGATIVE_MONEY_ERROR);
    const rates: Record<string, number> = {};
    const warnings: string[] = [];
    for (const n of o.bd.perNight) {
      const raw = editDraft[n.date];
      if (raw == null || raw.trim() === "") return setError(`Chưa nhập giá đêm ${fmtDate(n.date)}.`);
      const v = parseMoneyInput(raw, currency);
      const safety = priceSafetyError(v, { min: o.type.priceFloor, max: o.type.priceCeiling });
      if (safety) return setError(`Giá đêm ${fmtDate(n.date)}: ${safety}`);
      if (priceCeilingWarning(v, { max: o.type.priceCeiling }))
        warnings.push(`Đêm ${fmtDate(n.date)}: ${money(v)} cao hơn giá trần ${money(o.type.priceCeiling ?? v)} của ${o.type.name}.`);
      if (n.price != null && needsPriceDeviationConfirm(n.price, v))
        warnings.push(`Đêm ${fmtDate(n.date)}: ${money(n.price)} → ${money(v)} (lệch ${Math.round(priceDeviationPct(n.price, v) ?? 0)}%, hơn ${PRICE_DEVIATION_CONFIRM_PCT}%).`);
      rates[n.date] = v;
    }
    if (warnings.length && !(await askConfirm(`Giá sửa tay cần xác nhận:\n${warnings.join("\n")}\nVẫn áp dụng giá này?`, "Vẫn áp dụng"))) {
      setError("Đã huỷ áp dụng giá cần xác nhận — giá cũ giữ nguyên.");
      return;
    }
    setRateEdits((prev) => ({ ...prev, [o.type.id]: rates }));
    setEditingTypeId(null);
    setError("");
  }

  function updateCartItem(key: string, patch: Partial<CartItem>) {
    // AUDIT1256: gan phong ngay luc tao don can reservations.assign_room.
    if (patch.roomNumber && !canAssignRoom) { setError("Vai của bạn không có quyền gán phòng ở tòa này — tạo đơn chưa gán, lễ tân gán sau."); return; }
    setCart((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  }

  function removeFromCart(key: string) {
    const next = cart.filter((i) => i.key !== key);
    setCart(next);
    if (next.length === 0) {
      setStep(1);
      setMaxStep(1);
    }
  }

  function goStep2() {
    if (denyCreate()) return; // AUDIT1256
    if (minus.minusAttempt) return setError(NEGATIVE_MONEY_ERROR);
    if (cart.length === 0) return setError("Chưa thêm phòng nào — bấm ADD ở danh sách bên phải.");
    setError("");
    setStep(2);
    setMaxStep((m) => Math.max(m, 2));
  }

  function createInputFor(item: CartItem, data: AvailabilityData = avail) {
    const t = roomTypes.find((x) => x.id === item.roomTypeId);
    const plan = ratePlans.find((p) => p.id === item.planId);
    return {
      data,
      checkIn,
      checkOut,
      adults: item.adults,
      children: item.children,
      maxOccupancy: t?.maxOccupancy ?? 0,
      roomTypeId: item.roomTypeId,
      plan: plan ?? undefined,
      allPlans: ratePlans,
      overrides: priceOverrides,
      nightlyRates: item.nightlyRates,
      baseRatePeriods,
      restrictions: effectiveRestrictions, // AUDIT1256
      channelCode: source,
      roomNumber: item.roomNumber || undefined,
      isLongStay: isLongStayTab,
      extrasTotal: addOnsTotal + addOnsVat,
      currency,
      priceGuard: { min: t?.priceFloor, max: t?.priceCeiling }, // AUDIT1269
      today: canPastDates && checkIn < todayStr ? checkIn : todayStr, // AUDIT1256 past_dates
    };
  }

  // AUDIT1222: kiem ca gio cong don, khong kiem tung phong rieng le tren
  // cung 1 ton goc (2 phong cung loai moi phong deu "con 1" la vuot ton).
  // 1) Cung 1 phong vat ly khong gan cho 2 dong gio.
  // 2) Tong so phong moi loai trong gio <= ton con lai kem nhat trong ky
  //    (ke ca dong da gan phong — gan phong khong mien tru ton loai;
  //    dai han tinh ca dem truoc ngay nhan).
  // 3) Tung dong kiem qua validateCreate voi cac dong truoc da cong vao
  //    ton nhu don da tao (phong da gan cua dong truoc chan dong sau).
  async function validateCart(confirmLabel: string): Promise<boolean> {
    const seenRoom = new Set<string>();
    for (const item of cart) {
      if (!item.roomNumber) continue;
      if (seenRoom.has(item.roomNumber)) {
        setError(`Phòng ${item.roomNumber} đang được gán cho 2 phòng trong giỏ — chọn phòng khác cho một trong hai.`);
        return false;
      }
      seenRoom.add(item.roomNumber);
    }
    const rangeFrom = isLongStayTab ? addDays(checkIn, -1) : checkIn;
    const countByType = new Map<string, number>();
    for (const item of cart) countByType.set(item.roomTypeId, (countByType.get(item.roomTypeId) ?? 0) + 1);
    for (const [roomTypeId, count] of countByType) {
      const { minLeft, worstDate } = roomsLeftRange(avail, roomTypeId, rangeFrom, checkOut, source);
      if (count > minLeft) {
        const t = roomTypes.find((x) => x.id === roomTypeId);
        setError(
          `Loại phòng ${t?.name ?? roomTypeId}: giỏ đang có ${count} phòng nhưng chỉ còn ${Math.max(minLeft, 0)} phòng trống` +
            `${worstDate ? ` đêm ${fmtDate(worstDate)}` : ""} — bỏ bớt phòng khỏi giỏ hoặc đổi ngày/loại phòng.`,
        );
        return false;
      }
    }
    const prior: Reservation[] = [];
    for (const item of cart) {
      const t = roomTypes.find((x) => x.id === item.roomTypeId);
      const check = validateCreate(createInputFor(item, { ...avail, reservations: [...avail.reservations, ...prior] }));
      if (!check.ok) {
        setError(`Phòng ${t?.name ?? item.roomTypeId}: ${check.error ?? "Không tiếp tục được."}`);
        return false;
      }
      if (check.warnings.length > 0) {
        if (!(await askConfirm(`Phòng ${t?.name ?? ""}: ${check.warnings.join(" · ")} — Vẫn ${confirmLabel === "Tạo đơn" ? "tạo đơn" : "tiếp tục"}?`, confirmLabel))) return false;
      }
      prior.push({
        id: `cart-${item.key}`,
        guestName: guestName.trim() || "Giỏ tạo đơn",
        guestPhone: guestPhone.trim(),
        channelCode: source,
        paymentCollector: effectiveCollector, // AUDIT1232
        roomNumbers: item.roomNumber ? [item.roomNumber] : [],
        roomTypeId: item.roomTypeId,
        ratePlanId: item.planId,
        checkIn,
        checkOut,
        guests: item.adults + item.children,
        adults: item.adults,
        children: item.children,
        totalAmount: 0,
        paidAmount: 0,
        status: item.status,
        createdAt: todayStr || localToday(),
      });
    }
    return true;
  }

  async function goStep3() {
    if (denyCreate()) return; // AUDIT1256
    if (minus.minusAttempt) return setError(NEGATIVE_MONEY_ERROR);
    if (cart.length === 0) return setError("Chưa thêm phòng nào — bấm ADD ở bước 1.");
    if (!(await validateCart("Tiếp tục"))) return;
    setError("");
    setStep(3);
    setMaxStep((m) => Math.max(m, 3));
  }

  function goStep4() {
    if (denyCreate()) return; // AUDIT1256
    if (!guestName.trim()) return setError("Chưa nhập họ tên khách.");
    const pErr = phoneError(guestPhone, true); if (pErr) return setError(pErr);
    const dErr = dobError(guestDob, localToday()); if (dErr) return setError(dErr);
    if (guestEmail.trim() && !guestEmail.includes("@")) return setError("Email chưa đúng định dạng — cần có @.");
    setError("");
    setStep(4);
    setMaxStep((m) => Math.max(m, 4));
  }

  function addAddOn() {
    if (!canCharge) { setError("Thêm dịch vụ/phí cần quyền “Thêm dịch vụ / phí” ở tòa này."); return; } // AUDIT1256
    setAddOns((prev) => [
      ...prev,
      { id: `ao-${Date.now()}-${prev.length}`, name: ADDON_NAMES[0], basis: "night", qty: 1, unitPrice: ADDON_DEFAULT_PRICES[ADDON_NAMES[0]] ?? 0 },
    ]);
  }

  // AUDIT1222: khoa dong bo ngay tu lan bam dau (state creating doi sau
  // render, hop xac nhan con mo la bam dup duoc) — 1 lan tao chi chay 1
  // luot, khong trung don/dich vu. Tao duoc it nhat 1 don thi giu khoa
  // toi khi resetWizard, tranh bam lai tao trung phan da tao.
  async function createBooking() {
    if (denyCreate()) return; // AUDIT1256
    if (addOns.length > 0 && !canCharge) { setError("Đơn có dịch vụ thêm — cần quyền “Thêm dịch vụ / phí” ở tòa này, hoặc bỏ dịch vụ thêm."); return; } // AUDIT1256
    if (cart.some((i) => i.nightlyRates) && !canEditRate) { setError("Đơn có giá sửa tay — cần quyền sửa giá của FO Supervisor/Quản lý/Admin."); return; } // AUDIT1256
    if (cart.some((i) => i.roomNumber) && !canAssignRoom) { setError("Đơn có gán phòng ngay — cần quyền gán phòng ở tòa này."); return; } // AUDIT1256
    if (creatingRef.current) return;
    creatingRef.current = true;
    let keepLocked = false;
    try {
      keepLocked = (await createBookingOnce()) === true;
    } finally {
      if (!keepLocked) creatingRef.current = false;
    }
  }

  async function createBookingOnce(): Promise<boolean> {
    if (minus.minusAttempt || addOns.some((a) => isNegativeMoneyText(a.qtyText ?? a.qty) || isNegativeMoneyText(a.unitPriceText ?? a.unitPrice))) { setError(NEGATIVE_MONEY_ERROR); return false; }
    const pErr = phoneError(guestPhone, true); if (pErr) { setError(pErr); return false; }
    const dErr = dobError(guestDob, localToday()); if (dErr) { setError(dErr); return false; }
    if (cart.length === 0) { setError("Chưa thêm phòng nào — bấm ADD ở bước 1."); return false; }
    // Dich vu them dang de don gia 0₫: hoi lai truoc khi tao — co the
    // la quen nhap gia, cung co the la dich vu mien phi co chu y.
    const zeroPrice = mergedAddOns.find((a) => a.unitPrice === 0);
    if (zeroPrice && !(await askConfirm(`Dịch vụ "${zeroPrice.name}" đang có đơn giá ${formatMoney(0, currency)} — vẫn tạo đơn với dịch vụ miễn phí này?`, "Tạo đơn"))) return false;
    if (!(await validateCart("Tạo đơn"))) return false;
    if (!guestName.trim() || !guestPhone.trim()) {
      setError("Chưa đủ thông tin khách — quay lại bước Guests.");
      return false;
    }
    setError("");
    setCreating(true);
const collector = effectiveCollector; // AUDIT1232
    const codes: string[] = [];
    const dShort = (d: string) => d.split("-").reverse().join("/");
    // Don nhom (loai A kieu Cloudbeds): dat >= 2 phong 1 lan thi cac don
    // chung 1 group_id (= ma don chinh); ma don con them hau to -2, -3.
    const isGroup = cart.length >= 2;
    const mainCode = newCode();
    for (const [idx, item] of cart.entries()) {
      const t = roomTypes.find((x) => x.id === item.roomTypeId);
      const bd = breakdownFor(item);
      // Tong don chi gom tien phong (+ phu thu cua goi) — dich vu them chi
      // nam o folio_items, cong vao day thi folio tinh 2 lan (FIX11).
      const total = bd ? bd.roomTotal + bd.feesTotal : 0;
      const code = isGroup ? (idx === 0 ? mainCode : `${mainCode}-${idx + 1}`) : newCode();
      const lateAddon = mergedAddOns.find((a) => a.name === "Trả phòng muộn" && addonAmount(a) > 0); // CASE23FIX-20261213
      const { error: dbErr } = await supabase.from("reservations").insert({
        id: code,
        hotel_id: hotelId,
        account_id: accountId,
        group_id: isGroup ? mainCode : null,
        is_long_stay: isLongStayTab,
        guest_name: guestName.trim(),
        guest_first_name: splitGuestName(guestName.trim()).firstName,
        guest_last_name: splitGuestName(guestName.trim()).lastName,
        guest_phone: guestPhone.trim(),
        guest_email: guestEmail.trim() || null,
        guest_dob: guestDob || null,
        guest_gender: guestGender || null,
        guest_country: guestCountry.trim() || null,
        guest_address: guestAddress.trim() || null,
        guest_tax_id: guestTaxId.trim() || null,
        channel_code: source,
        source_id: bookSourceId,
        tax_snapshot: bookingSnapshot(),
        payment_collector: collector,
        room_type_id: item.roomTypeId,
        rate_plan_id: item.planId,
        check_in: checkIn,
        check_out: checkOut,
        adults: item.adults,
        children: item.children,
        total_amount: total,
        // AUDIT1253: luon snapshot gia tung dem da chot (ke ca khong sua tay)
        // de chi tiet/email/Kiem dem dung gia luc dat, khong suy lai tu gia
        // goi hien tai khi gia doi sau nay.
        nightly_rates: bd ? Object.fromEntries(bd.perNight.filter((n) => n.price != null).map((n) => [n.date, n.price as number])) : (item.nightlyRates ?? null),
        paid_amount: 0,
        status: item.status,
        note: note.trim() || null,
        ...(lateAddon ? { late_checkout_status: "requested", late_checkout_time: "16:00", late_checkout_fee: addonAmount(lateAddon) } : {}), // CASE23FIX-20261213
        booked_at: new Date().toISOString(), // EMAIL1-20261216: moc tao that de gui xac nhan 1 lan
      });
      if (dbErr) {
        setCreating(false);
        setError(
          `Lưu phòng ${t?.name ?? item.roomTypeId} không thành công: ${dbErr.message}` +
            (codes.length > 0
              ? ` — đã tạo được ${codes.length} đơn (${codes.join(", ")}), kiểm tra lại trong danh sách Đặt phòng.`
              : ""),
        );
        return codes.length > 0; // AUDIT1222: da tao mot phan thi giu khoa chong tao trung
      }
      codes.push(code);
      await writeAuditLog({
        hotelId,
        accountId,
        action: "booking_created",
        entityType: "reservation",
        entityId: code,
        summary: `Tạo đơn ${guestName.trim()} · ${dShort(checkIn)} → ${dShort(checkOut)}${item.roomNumber ? ` · phòng ${item.roomNumber}` : ""}`,
        details: { reservationId: code, guestName: guestName.trim(), checkIn, checkOut, roomNumbers: item.roomNumber ? [item.roomNumber] : [], roomTypeId: item.roomTypeId, ratePlanId: item.planId, totalAmount: total, status: item.status, channelCode: source },
      });
      if (item.roomNumber) {
        const { error: rrErr } = await supabase
          .from("reservation_rooms")
          .insert({ reservation_id: code, room_number: item.roomNumber });
        if (rrErr) showToast(`Đơn đã tạo nhưng gán phòng ${item.roomNumber} không thành công: ${rrErr.message} — gán lại trên Lịch phòng.`, "error");
      }
      const addonRows = mergedAddOns
        .filter((a) => addonAmount(a) > 0)
        .map((a, i) => {
          // VAT10 tinh luc tao dong va luu luon — sua thue sau nay khong
          // doi tien dong nay (dong cu tax_amount NULL thi khong co VAT10).
          const vat = serviceVatForNewLine(addonAmount(a), addonProductCode(a.name), taxes, productAssigns, currency);
          return {
            id: `fi-${Date.now()}-${i}-${code}`,
            reservation_id: code,
            hotel_id: hotelId,
            account_id: accountId,
            date: checkIn,
            label: addonLabel(a),
            amount: addonAmount(a),
            tax_amount: vat.taxAmount,
            tax_code: vat.taxCode,
          };
        });
      if (addonRows.length > 0) {
        const { error: fiErr } = await supabase.from("folio_items").insert(addonRows);
        if (fiErr) showToast("Đơn đã tạo nhưng lưu dịch vụ thêm không thành công: " + fiErr.message, "error");
        else if (lateAddon) { const lateRow = addonRows[mergedAddOns.filter((a) => addonAmount(a) > 0).findIndex((a) => a.name === "Trả phòng muộn")]; if (lateRow) await supabase.from("reservations").update({ late_checkout_folio_item_id: lateRow.id }).eq("id", code); } // CASE23FIX-20261213
      }
    }
    if (convertHold) {
      await supabase.from("room_holds").update({ status: "converted" }).eq("id", convertHold.id);
      await writeAuditLog({
        hotelId, accountId,
        action: "room_hold_converted",
        entityType: "room_hold",
        entityId: convertHold.id,
        summary: `Giữ phòng ${convertHold.roomNumber} → đơn ${codes.join(", ")}`,
        details: { holdId: convertHold.id, roomNumber: convertHold.roomNumber, reservationIds: codes },
      });
      setConvertHold(null);
    }
    if (extendSource) {
      await writeAuditLog({
        hotelId, accountId,
        action: "booking_extended",
        entityType: "reservation",
        entityId: extendSource.sourceBookingId,
        summary: `Gia hạn đơn ${extendSource.sourceBookingId} → đơn mới ${codes.join(", ")} (${dShort(extendSource.checkIn)} → ${dShort(extendSource.checkOut)}, nguồn Lễ tân)`,
        details: { sourceBookingId: extendSource.sourceBookingId, reservationIds: codes, checkIn: extendSource.checkIn, checkOut: extendSource.checkOut, moveFromRoom: extendSource.moveFromRoom ?? null, roomNumber: extendSource.roomNumber, sourceChannelCode: extendSource.sourceChannelCode ?? null, addedTotal: extendSource.addedTotal ?? null }, // CASE28FIX-20261214
      });
      setExtendSource(null);
    }
    setLocalCreated((prev) => { const next = [...prev, ...cart.map((item, i) => ({ id: codes[i], guestName: guestName.trim(), guestPhone: guestPhone.trim(), channelCode: source, paymentCollector: collector, roomNumbers: item.roomNumber ? [item.roomNumber] : [], roomTypeId: item.roomTypeId, ratePlanId: item.planId, checkIn, checkOut, guests: item.adults + item.children, adults: item.adults, children: item.children, totalAmount: 0, paidAmount: 0, status: item.status, createdAt: todayStr || localToday() } as Reservation))]; return next; });
    queueChannexDates(stayDates(checkIn, checkOut));
    if (guestEmail.trim() && collector !== "channel_collect" && perm.can("email.send")) { // AUDIT1256: khong co email.send thi khong gui
      const emailResult = await emailApi({ action: "confirmation", hotelId, reservationId: codes[0] });
      if (emailResult.ok && !emailResult.skipped) showToast(`Đã gửi email xác nhận tới ${guestEmail.trim()}.`, "success");
      else if (!emailResult.ok) showToast(`Đơn đã tạo nhưng chưa gửi được email xác nhận: ${emailResult.error ?? "lỗi không rõ"} — xem nhật ký email ở chi tiết đơn.`, "error");
    }
    setCreating(false);
    setCreatedCodes(codes);
    return true;
  }

  function resetWizard() {
    creatingRef.current = false; // AUDIT1222
    minus.reset(); // NOMINUS2
    setStep(1);
    setMaxStep(1);
    setSearched(false);
    setIsLongStayTab(false);
    setRowGuests({});
    setConvertHold(null);
    setExtendSource(null);
    setCart([]);
    setRateEdits({});
    setEditingTypeId(null);
    setEditDraft({});
    setNote("");
    setGuestName("");
    setGuestPhone("");
    setGuestEmail("");
    setGuestDob("");
    setGuestGender("");
    setGuestCountry("");
    setGuestAddress("");
    setGuestTaxId("");
    setAddOns([]);
    setError("");
    setCreatedCodes([]);
  }

  const inputCls =
    "rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary";

  // Phong trong gio cho form gan phong o buoc 2 (tru phong da gan cho phong khac).
  const fitFor = (item: CartItem) => {
    const taken = new Set(
      cart.filter((o) => o.key !== item.key && o.roomNumber).map((o) => o.roomNumber),
    );
    return fittingRooms(avail, item.roomTypeId, checkIn, checkOut).filter((rm) => !taken.has(rm.number));
  };
  const warningsFor = (item: CartItem) => {
    const rm = rooms.find((r) => r.number === item.roomNumber);
    if (!rm) return [];
    return roomFits(avail, rm, item.roomTypeId, checkIn, checkOut).warnings;
  };

  // AUDIT1256-20261223: wizard chi cho vai co quyen tao don (ke ca mo tu
  // Lich phong/gia han/gio phong) — khong lo gia/thong tin khach cho vai khac.
  if (perm.loading) return <p className="mt-10 text-center text-sm text-muted">Đang tải quyền của bạn ở tòa này...</p>;
  if (!canCreate) return (
    <div className="cb-card mt-10 p-6 text-center">
      <h1 className="text-xl font-bold text-ink">Vai của bạn không có quyền tạo đơn</h1>
      <p className="mt-2 text-sm text-muted">Tạo đơn cần quyền “Tạo đơn” ở tòa này. Kế toán / Buồng phòng chỉ xem phần được cấp.</p>
    </div>
  );

  // ---------- man hinh tao xong ----------
  if (createdCodes.length > 0) {
    return (
      <div className="mx-auto max-w-2xl">
        <div className="rounded-xl border border-line bg-success-soft p-6 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-success-soft text-success"><IconCheck className="h-7 w-7" /></div>
          <h2 className="mt-2 text-xl font-bold text-ink">
            {createdCodes.length > 1 ? `Tạo ${createdCodes.length} đơn thành công!` : "Tạo đơn thành công!"}
          </h2>
          <p className="mt-1 text-sm text-muted">Mã đặt phòng</p>
          <div className="mt-2 space-y-2">
            {createdCodes.map((code) => (
              <div key={code} className="flex flex-wrap items-center justify-center gap-3">
                <span className="text-2xl font-bold tracking-widest text-ink">{code}</span>
                <Link href={`/${hotelId}/reservations/${code}`} className="text-sm font-medium text-primary hover:underline">
                  Mở trang chi tiết ↗
                </Link>
              </div>
            ))}
          </div>
          <div className="mx-auto mt-4 max-w-md space-y-1 rounded-xl border border-line bg-surface p-4 text-left text-sm">
            <div className="flex justify-between"><span className="text-muted">Khách</span><b className="text-ink">{guestName} · {guestPhone}{guestEmail.trim() ? ` · ${guestEmail.trim()}` : ""}</b></div>
            <div className="flex justify-between"><span className="text-muted">Phòng</span><b className="text-ink">{cart.map((i) => `${roomTypes.find((x) => x.id === i.roomTypeId)?.name ?? i.roomTypeId}${i.roomNumber ? ` (${i.roomNumber})` : ""}`).join(", ")}</b></div>
            <div className="flex justify-between"><span className="text-muted">Thời gian</span><b className="text-ink">{fmtDate(checkIn)} → {fmtDate(checkOut)} ({nights} đêm)</b></div>
            <div className="flex justify-between"><span className="text-muted">Tiền phòng (chưa thuế)</span><b className="text-ink">{money(cartRoomSum - roomVat8)}</b></div>
            {roomVat8 > 0 && (<div className="flex justify-between"><span className="text-muted">VAT 8% (tiền phòng)</span><b className="text-ink">{money(roomVat8)}</b></div>)}
            {addOnsAll > 0 && (<div className="flex justify-between"><span className="text-muted">Dịch vụ thêm (chưa thuế)</span><b className="text-ink">{money(addOnsAll)}</b></div>)}
            {addOnsAllVat > 0 && (<div className="flex justify-between"><span className="text-muted">VAT 10% (dịch vụ)</span><b className="text-ink">{money(addOnsAllVat)}</b></div>)}
            <div className="flex justify-between border-t border-line pt-1.5"><span className="text-muted">Tổng tiền</span><b className="text-ink">{money(grandTotal)}</b></div>
            <div className="flex justify-between"><span className="text-muted">Đã thu</span><b className="text-ink">{formatMoney(0, currency)} — {effectiveCollector === "channel_collect" ? `${getChannelName(source)} thu hộ tiền phòng; quầy chỉ thu dịch vụ phát sinh` : "thu tại quầy"}</b></div>
          </div>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Link href={`/${hotelId}/reservations`} className="cb-btn-ghost px-4 py-2.5 text-sm">
              Xem đơn trong danh sách
            </Link>
            <button onClick={resetWizard} className="cb-btn-ghost px-4 py-2.5 text-sm">Tạo đơn khác</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* tieu de + 4 buoc that */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink">New Reservation</h1>
        <div className="flex flex-wrap items-center gap-2">
          {STEPS.map((s) => {
            const active = step === s.n;
            const done = s.n < step;
            const clickable = s.n <= maxStep;
            return (
              <button
                key={s.n}
                disabled={!clickable}
                onClick={() => goTo(s.n)}
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-sm ${
                  active
                    ? "bg-primary font-semibold text-white"
                    : done
                      ? "bg-success-soft font-medium text-success"
                      : "bg-[var(--nui-bg)] text-muted"
                }`}
              >
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold ${
                    active ? "bg-surface text-primary" : done ? "bg-success text-white" : "bg-surface text-muted"
                  }`}
                >
                  {s.n}
                </span>
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* hang tim kiem — buoc 1, layout Cloudbeds (AUDIT1228) */}
      {step === 1 && (
        <div className="cb-card mt-4 p-4">
          <div className="grid items-end gap-4 md:grid-cols-2 xl:grid-cols-[1.4fr_1fr_1fr_auto]">
            <label className="text-sm font-medium text-ink">
              Select Source *
              <select
                value={selectSourceValue}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v.startsWith("frontdesk:")) {
                    setSource("frontdesk");
                    setBookSourceCode(v.slice("frontdesk:".length));
                    setPaymentCollectorChoice("hotel_collect");
                    if (source !== "frontdesk") clearCartForNewSearch();
                  } else if (v.startsWith("ota:")) {
                    const [, code, collector] = v.split(":");
                    setSource(code);
                    setBookSourceCode(CHANNEL_SOURCE_CODE[code] ?? "front-desk");
                    setPaymentCollectorChoice(collector === "hotel_collect" ? "hotel_collect" : "channel_collect");
                    if (source !== code) clearCartForNewSearch();
                  } else {
                    setSource(v);
                    setBookSourceCode(CHANNEL_SOURCE_CODE[v] ?? "front-desk");
                    setPaymentCollectorChoice("hotel_collect");
                    if (source !== v) clearCartForNewSearch();
                  }
                }}
                className="mt-1 block h-[42px] w-full rounded-md border border-line bg-surface px-3 text-sm font-semibold text-ink shadow-sm transition hover:border-line-strong hover:bg-primary-soft/40 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              >
                <optgroup label="Direct" className="bg-surface font-semibold text-muted">
                  <option value="website" className="bg-surface text-ink">Website / Booking Engine</option>
                  {frontDeskSubSources.map((o) => (
                    <option key={`frontdesk:${o.code}`} value={`frontdesk:${o.code}`} className="bg-surface text-ink">{o.code === "walk-in" ? "Walk-In" : o.code === "phone" ? "Phone" : o.code === "email" ? "Email" : o.code === "front-desk" ? "Front Desk (Lễ tân)" : o.name}</option>
                  ))}
                </optgroup>
                <optgroup label="Third Party — OTA" className="bg-surface font-semibold text-muted">
                  {CHANNELS.filter((c) => c.type === "ota").flatMap((c) =>
                    c.code === "airbnb"
                      ? [<option key={`${c.code}:channel`} value={`ota:${c.code}:channel_collect`} className="bg-surface text-ink">{c.name} (Channel Collect Booking)</option>]
                      : [
                          <option key={`${c.code}:channel`} value={`ota:${c.code}:channel_collect`} className="bg-surface text-ink">{c.name} (Channel Collect Booking)</option>,
                          <option key={`${c.code}:hotel`} value={`ota:${c.code}:hotel_collect`} className="bg-surface text-ink">{c.name} (Hotel Collect Booking)</option>,
                        ]
                  )}
                </optgroup>
              </select>
            </label>
            <label className="text-sm font-medium text-ink">
              Check-In
              <span className="mt-1 block">
                <DatePicker fullWidth value={checkIn} onChange={(v) => { setCheckIn(v); if (v && checkOut && v >= checkOut) setCheckOut(addDays(v, 1)); clearCartForNewSearch(); }} min={todayStr || undefined} />
              </span>
            </label>
            <label className="text-sm font-medium text-ink">
              Check-Out
              <span className="mt-1 block">
                <DatePicker fullWidth value={checkOut} onChange={(v) => { setCheckOut(v); clearCartForNewSearch(); }} min={checkIn ? addDays(checkIn, 1) : todayStr ? addDays(todayStr, 1) : undefined} rangeStart={checkIn || undefined} />
              </span>
            </label>
            <button onClick={runSearch} disabled={minus.minusAttempt || !canCreate} title={permTitle(canCreate, "tạo đơn")} className="inline-flex h-[42px] items-center justify-center gap-2 rounded-full bg-primary px-8 text-sm font-bold text-white transition hover:brightness-95 active:scale-[0.96] disabled:opacity-50">
              <IconSearch className="h-4 w-4" /> SEARCH
            </button>
          </div>
          {/* logic rieng cityhouse: nguon dat + dai han + so khach mac dinh */}
          <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-line pt-3">
            <div className="text-xs font-medium text-muted">
              Loại đặt
              <span className="mt-1 flex h-[38px] items-stretch rounded-lg bg-[var(--nui-bg)] p-1">
                <button type="button" onClick={() => { if (isLongStayTab) { setIsLongStayTab(false); clearCartForNewSearch(); } }} className={`rounded-md px-3 text-sm font-medium transition hover:brightness-95 active:scale-[0.96] ${!isLongStayTab ? "bg-primary text-white" : "text-ink hover:bg-primary-soft"}`}>Đặt thường</button>
                <button type="button" onClick={() => { if (!isLongStayTab) { setIsLongStayTab(true); clearCartForNewSearch(); } }} className={`rounded-md px-3 text-sm font-medium transition hover:brightness-95 active:scale-[0.96] ${isLongStayTab ? "bg-primary text-white" : "text-ink hover:bg-primary-soft"}`}>Dài hạn</button>
              </span>
            </div>
            <label className="text-xs font-medium text-muted">
              Người lớn
              <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="number" min={1} value={adults} onChange={(e) => { setAdults(Number(e.target.value)); setRowGuests({}); }} className={`${inputCls} mt-1 block w-20`} />
            </label>
            <label className="text-xs font-medium text-muted">
              Trẻ em
              <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="number" min={0} value={children} onChange={(e) => { setChildren(Number(e.target.value)); setRowGuests({}); }} className={`${inputCls} mt-1 block w-20`} />
            </label>
            {isLongStayTab && <p className="pb-2 text-xs text-muted">Đơn dài hạn: phòng phải trống 1 ngày trước ngày nhận phòng (để chuẩn bị phòng).</p>}
            {!isLongStayTab && nights > LONG_STAY_NIGHTS && (
              <p className="pb-2 text-xs font-medium text-warning">
                Đơn trên {LONG_STAY_NIGHTS} đêm — có phải đơn dài hạn không?{" "}
                <button type="button" onClick={() => { setIsLongStayTab(true); clearCartForNewSearch(); }} className="font-semibold underline transition hover:brightness-90">Chuyển sang Dài hạn</button>{" "}
                để giữ 1 ngày trống trước khi nhận phòng.
              </p>
            )}
            {minus.minusAttempt && <span className="pb-2 text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}
            <span className="min-w-[240px] flex-1 pb-2 text-xs leading-relaxed text-muted">OTA chọn Channel Collect thì kênh thu hộ tiền phòng; Hotel Collect / Website / Front Desk do khách sạn tự thu.</span>
          </div>
        </div>
      )}

      <div className="mt-4 grid min-w-0 overflow-hidden rounded-xl border border-line bg-surface lg:grid-cols-[280px_minmax(0,1fr)]">
        {/* cot trai: ACCOMMODATIONS — phong da chon, layout Cloudbeds */}
        <div className="border-b border-line lg:border-b-0 lg:border-r">
          <div className="border-b border-line bg-primary-soft px-4 py-3 text-sm font-bold tracking-wide text-primary">ACCOMMODATIONS</div>
          {cart.length === 0 ? (
            <div className="p-5 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--nui-bg)]"><IconBed className="h-7 w-7 text-muted" /></div>
              <p className="mt-3 text-sm text-muted">Add accommodations to start your reservation</p>
            </div>
          ) : (
            <div className="space-y-4 p-4 text-sm">
              {cart.map((item) => {
                const t = roomTypes.find((x) => x.id === item.roomTypeId);
                const bd = breakdownFor(item);
                const plan = ratePlans.find((p) => p.id === item.planId);
                const cap = Math.max(t?.maxOccupancy ?? 1, 1);
                return (
                  <div key={item.key} className="border-b border-line pb-4 last:border-b-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 text-ink"><span className="font-medium">{t?.name ?? item.roomTypeId}</span> - <span className="whitespace-nowrap">{bd ? money(bd.roomTotal + bd.feesTotal) : "—"}</span></div>
                      <button onClick={() => removeFromCart(item.key)} disabled={minus.minusAttempt} className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--nui-bg)] text-xs text-muted transition hover:bg-danger-soft hover:text-danger active:scale-[0.96] disabled:opacity-50" title="Xoá phòng này khỏi đơn">✕</button>
                    </div>
                    <div className="mt-1 text-muted">{fmtDate(checkIn)} - {fmtDate(checkOut)}</div>
                    <div className="mt-1 space-y-1 text-ink">
                      <label className="flex items-center gap-2">
                        <select value={item.adults} onChange={(e) => updateCartItem(item.key, { adults: Number(e.target.value) })} className="rounded border border-transparent bg-transparent px-1 py-0.5 font-medium transition hover:border-line focus:border-primary focus:outline-none">
                          {item.adults < 1 && <option value={item.adults}>{item.adults}</option>}
                          {Array.from({ length: cap }, (_, i) => i + 1).map((n) => (<option key={n} value={n}>{n}</option>))}
                        </select>
                        Adult,
                      </label>
                      <label className="flex items-center gap-2">
                        <select value={item.children} onChange={(e) => updateCartItem(item.key, { children: Number(e.target.value) })} className="rounded border border-transparent bg-transparent px-1 py-0.5 font-medium transition hover:border-line focus:border-primary focus:outline-none">
                          {item.children < 0 && <option value={item.children}>{item.children}</option>}
                          {Array.from({ length: cap + 1 }, (_, i) => i).map((n) => (<option key={n} value={n}>{n}</option>))}
                        </select>
                        Children, {nights} nights
                      </label>
                    </div>
                    <select value={item.planId} onChange={(e) => updateCartItem(item.key, { planId: e.target.value })} className="mt-2 block h-9 w-full rounded bg-[var(--nui-bg)] px-2 text-sm uppercase text-ink transition hover:brightness-95 focus:outline-none focus:ring-2 focus:ring-primary/40">
                      {plansFor(source, item.roomTypeId).map((p) => (<option key={p.id} value={p.id}>{p.name}{p.derivedFromId ? " (kế thừa)" : ""}</option>))}
                      {plansFor(source, item.roomTypeId).length === 0 && <option value="">— chưa có gói giá —</option>}
                    </select>
                    <span className="mt-1 inline-block rounded bg-primary-soft px-2 py-0.5 text-xs text-primary">{plan?.name ?? "—"}{item.roomNumber ? ` · Phòng ${item.roomNumber}` : " · Chưa gán phòng"}</span>
                  </div>
                );
              })}
              <div className="space-y-1 border-t border-line pt-3">
                <div className="flex items-baseline justify-between gap-2"><span className="min-w-0 text-muted">Tiền phòng + phụ thu</span><b className="shrink-0 whitespace-nowrap text-ink">{money(cartRoomSum)}</b></div>
                {addOnsAll > 0 && (<div className="flex items-baseline justify-between gap-2"><span className="text-muted">Dịch vụ thêm</span><b className="shrink-0 whitespace-nowrap text-ink">{money(addOnsAll)}</b></div>)}
                <div className="flex items-baseline justify-between gap-2"><span className="font-semibold text-ink">Tổng</span><b className="shrink-0 whitespace-nowrap text-ink">{money(grandTotal)}</b></div>
              </div>
            </div>
          )}
        </div>

        {/* cot phai: noi dung tung buoc */}
        <div className="min-w-0">
          {step === 1 && (
            <div>
              {/* hang loc — layout Cloudbeds */}
              <div className="flex flex-wrap items-end gap-x-5 gap-y-3 border-b-2 border-primary px-4 py-3">
                <label className="text-sm text-ink">
                  Select accommodations:
                  <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="mt-1 block h-9 rounded bg-[var(--nui-bg)] px-2 text-sm uppercase text-ink transition hover:brightness-95 focus:outline-none focus:ring-2 focus:ring-primary/40">
                    <option value="all">ALL ROOM TYPES</option>
                    {roomTypes.filter((t) => t.active !== false).map((t) => (<option key={t.id} value={t.id}>{t.name}</option>))}
                  </select>
                </label>
                <label className="text-sm text-ink">
                  Policies:
                  <select value={policyFilter} onChange={(e) => setPolicyFilter(e.target.value)} className="mt-1 block h-9 rounded bg-[var(--nui-bg)] px-2 text-sm uppercase text-ink transition hover:brightness-95 focus:outline-none focus:ring-2 focus:ring-primary/40">
                    <option value="all">ALL POLICIES</option>
                    {Array.from(new Set(offers.map((o) => o.plan?.name).filter(Boolean))).map((n) => (<option key={n} value={n}>{n}</option>))}
                  </select>
                </label>
                <div className="text-sm text-ink">
                  Price:
                  <span className="mt-1 flex overflow-hidden rounded border border-line">
                    <button type="button" onClick={() => setPriceMode("starting")} className={`px-3 py-1.5 text-xs font-semibold uppercase transition hover:brightness-95 active:scale-[0.96] ${priceMode === "starting" ? "bg-primary text-white" : "bg-surface text-ink"}`}>STARTING FROM</button>
                    <button type="button" onClick={() => setPriceMode("avg")} className={`px-3 py-1.5 text-xs font-semibold uppercase transition hover:brightness-95 active:scale-[0.96] ${priceMode === "avg" ? "bg-primary text-white" : "bg-surface text-ink"}`}>EST. AVG/NIGHT</button>
                  </span>
                </div>
                <span className="ml-auto pb-1 text-xs text-muted">{nights > 0 ? `${nights} đêm · ${fmtDate(checkIn)} → ${fmtDate(checkOut)} · ${adults + children} khách${cart.length > 0 ? ` · Đã thêm ${cart.length} phòng` : ""}` : "Chọn ngày đến / ngày đi rồi bấm SEARCH."}</span>
              </div>

              {!searched ? (
                <div className="py-16 text-center">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--nui-bg)]"><IconCalendar className="h-8 w-8 text-muted" /></div>
                  <p className="mt-4 text-sm text-muted">{nights > 0 ? `Đã chọn ${nights} đêm · ${fmtDate(checkIn)} → ${fmtDate(checkOut)} — bấm SEARCH để xem phòng trống.` : "Chọn ngày đến / ngày đi rồi bấm SEARCH để xem phòng trống."}</p>
                  <button onClick={runSearch} disabled={minus.minusAttempt || !canCreate} title={permTitle(canCreate, "tạo đơn")} className="mt-4 inline-flex items-center gap-2 rounded-full bg-primary px-6 py-2.5 text-sm font-bold text-white transition hover:brightness-95 active:scale-[0.96] disabled:opacity-50"><IconSearch className="h-4 w-4" /> SEARCH</button>
                </div>
              ) : roomTypes.filter((t) => t.active !== false).length === 0 ? (
                <p className="py-10 text-center text-sm text-muted">Khách sạn chưa có loại phòng nào — tạo loại phòng ở Thiết lập khách sạn trước.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[980px] border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-line text-left text-xs font-medium uppercase tracking-wide text-muted">
                        <th className="px-4 py-3 font-medium">TYPE</th>
                        <th className="px-3 py-3 font-medium">{priceMode === "starting" ? "STARTING FROM" : "EST. AVG/NIGHT"}</th>
                        <th className="px-3 py-3 font-medium">CHECK-IN</th>
                        <th className="px-3 py-3 font-medium">CHECK-OUT</th>
                        <th className="px-3 py-3 text-center font-medium">AVAILABLE</th>
                        <th className="px-3 py-3 font-medium">ADULT</th>
                        <th className="px-3 py-3 font-medium">CHILD</th>
                        <th className="px-3 py-3 font-medium">QUANTITY</th>
                        <th className="px-4 py-3"><span className="sr-only">ADD</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {offers.filter((o) => (typeFilter === "all" || o.type.id === typeFilter) && (policyFilter === "all" || o.plan?.name === policyFilter)).map((o) => {
                        const g = o.guests;
                        const overCapacity = g.adults + g.children > o.type.maxOccupancy;
                        const noAdult = !Number.isFinite(g.adults) || g.adults < 1 || !Number.isFinite(g.children) || g.children < 0;
                        const noPlan = !o.plan;
                        const unpriced = o.bd !== null && o.bd.unpriced.length > 0;
                        const already = cart.filter((i) => i.roomTypeId === o.type.id).length;
                        const remaining = o.left - already;
                        const soldOut = remaining < 1;
                        const disabled = noPlan || unpriced || soldOut || overCapacity || noAdult || !!o.blockErr;
                        const shownBd = o.bd ? applyNightlyRates(o.bd, rateEdits[o.type.id]) : null;
                        const prices = shownBd ? shownBd.perNight.map((n) => n.price).filter((v): v is number => v !== null) : [];
                        const shownPrice = prices.length > 0 ? (priceMode === "starting" ? Math.min(...prices) : prices.reduce((a, b) => a + b, 0) / prices.length) : null;
                        const cap = Math.max(o.type.maxOccupancy, 1);
                        const qty = Math.min(Math.max(rowQty[o.type.id] ?? 1, 1), Math.max(remaining, 1));
                        const warn = noPlan ? "Kênh này chưa có gói giá cho loại phòng này — tạo gói giá ở Kênh bán."
                          : unpriced && o.bd ? `Chưa có giá ${o.bd.unpriced.length} đêm (${o.bd.unpriced.slice(0, 5).map(fmtDate).join(", ")}${o.bd.unpriced.length > 5 ? ` và ${o.bd.unpriced.length - 5} đêm nữa` : ""}) — nhập giá ở Lịch giá.`
                          : o.blockErr ? o.blockErr
                          : soldOut ? (already > 0 ? `Đã thêm hết ${o.left} phòng còn trống của loại này.` : `Hết phòng${o.worstDate ? ` đêm ${fmtDate(o.worstDate)}` : ""} — không tạo được đơn.`)
                          : overCapacity ? "Quá sức chứa loại phòng này."
                          : noAdult ? "Phải có ít nhất 1 người lớn." : "";
                        const editOriginalTotal = o.bd ? o.bd.perNight.reduce((sum, n) => sum + (n.price ?? 0), 0) : 0; // AUDIT1233
                        const editDraftTotal = o.bd ? o.bd.perNight.reduce((sum, n) => sum + (parseMoneyInput(editDraft[n.date] ?? "", currency) || 0), 0) : 0; // AUDIT1233
                        const editDiff = editDraftTotal - editOriginalTotal; // AUDIT1233
                        const editChangedCount = o.bd ? o.bd.perNight.filter((n) => (parseMoneyInput(editDraft[n.date] ?? "", currency) || 0) !== (n.price ?? 0)).length : 0; // AUDIT1233
                        return (
                          <Fragment key={o.type.id}>
                          <tr className="border-b border-line align-middle transition hover:bg-primary-soft/40">
                            <td className="px-4 py-3">
                              <div className="font-medium text-ink">{o.type.name}</div>
                              <span className="mt-1 inline-block rounded bg-primary-soft px-2 py-0.5 text-xs text-primary">{o.plan ? o.plan.name : "Chưa có gói giá"}</span>
                              <div className="mt-1 text-xs text-muted">{o.type.bedConfig ? `${o.type.bedConfig} · ` : ""}tối đa {o.type.maxOccupancy} khách</div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3">
                              {shownPrice !== null && !unpriced ? (
                                <span className="flex items-center gap-2">
                                  <button type="button" disabled={disabled || !canEditRate} onClick={() => openRateEditor(o)} className="font-medium text-primary underline decoration-primary/40 underline-offset-2 transition hover:decoration-primary hover:brightness-90 active:scale-[0.96] disabled:opacity-40" title={canEditRate ? "Sửa giá từng đêm" : "Sửa giá cần quyền của FO Supervisor/Quản lý/Admin"}>Sửa giá</button>
                                  <span className="font-medium text-ink">{money(shownPrice)}</span>
                                  {rateEdits[o.type.id] && <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs text-warning">Đã sửa giá</span>}
                                </span>
                              ) : <span className="text-muted">—</span>}
                              {shownBd && !unpriced && <div className="mt-1 text-xs text-muted">{money(shownBd.grandTotal)} / {nights} đêm · Đã gồm VAT 8%</div>}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-muted">{fmtDate(checkIn)}</td>
                            <td className="whitespace-nowrap px-3 py-3 text-muted">{fmtDate(checkOut)}</td>
                            <td className="px-3 py-3 text-center">{soldOut ? <span className="text-base text-danger" title="Hết phòng">⊘</span> : <span className="font-medium text-ink">{remaining}</span>}</td>
                            <td className="px-3 py-3">
                              <select aria-label={`Người lớn ${o.type.name}`} value={g.adults} onChange={(e) => setRowGuests((prev) => ({ ...prev, [o.type.id]: { ...g, adults: Number(e.target.value) } }))} className="h-9 w-[72px] rounded bg-[var(--nui-bg)] px-2 text-sm text-ink transition hover:brightness-95 focus:outline-none focus:ring-2 focus:ring-primary/40">
                                {g.adults < 1 && <option value={g.adults}>{g.adults}</option>}
                                {Array.from({ length: cap }, (_, i) => i + 1).map((n) => (<option key={n} value={n}>{n}</option>))}
                              </select>
                            </td>
                            <td className="px-3 py-3">
                              <select aria-label={`Trẻ em ${o.type.name}`} value={g.children} onChange={(e) => setRowGuests((prev) => ({ ...prev, [o.type.id]: { ...g, children: Number(e.target.value) } }))} className="h-9 w-[72px] rounded bg-[var(--nui-bg)] px-2 text-sm text-ink transition hover:brightness-95 focus:outline-none focus:ring-2 focus:ring-primary/40">
                                {g.children < 0 && <option value={g.children}>{g.children}</option>}
                                {Array.from({ length: cap + 1 }, (_, i) => i).map((n) => (<option key={n} value={n}>{n}</option>))}
                              </select>
                            </td>
                            <td className="px-3 py-3">
                              <select aria-label={`Số lượng ${o.type.name}`} value={qty} disabled={soldOut} onChange={(e) => setRowQty((prev) => ({ ...prev, [o.type.id]: Number(e.target.value) }))} className="h-9 w-[72px] rounded bg-[var(--nui-bg)] px-2 text-sm text-ink transition hover:brightness-95 focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-50">
                                {Array.from({ length: Math.max(Math.min(remaining, 20), 1) }, (_, i) => i + 1).map((n) => (<option key={n} value={n}>{n}</option>))}
                              </select>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button disabled={disabled || minus.minusAttempt || !canCreate} title={permTitle(canCreate, "tạo đơn")} onClick={() => addToCart(o)} className="rounded bg-primary px-6 py-2 text-sm font-semibold uppercase text-white transition hover:brightness-95 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-40">ADD</button>
                            </td>
                          </tr>
                          {warn && (
                            <tr key={`${o.type.id}-warn`} className="border-b border-line"><td colSpan={9} className="px-4 py-1.5 text-xs text-warning">{warn}</td></tr>
                          )}
                          {editingTypeId === o.type.id && o.bd && (
                            <tr key={`${o.type.id}-edit`} className="border-b border-line bg-surface-muted">
                              <td colSpan={9} className="px-4 py-4">
                                <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-line bg-surface shadow-card">
                                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
                                    <div className="min-w-0">
                                      <div className="text-sm font-bold text-ink">Sửa giá từng đêm — {o.type.name}</div>
                                      <div className="mt-0.5 text-xs text-muted">{o.plan?.name ?? "Gói giá"} · {fmtDate(checkIn)} → {fmtDate(checkOut)} · {o.bd.perNight.length} đêm · Giá đã gồm VAT 8%</div>
                                    </div>
                                    <div className="flex shrink-0 flex-wrap gap-2">
                                      <button type="button" onClick={() => { minus.reset(); setRateEdits((prev) => { const next = { ...prev }; delete next[o.type.id]; return next; }); setEditingTypeId(null); }} className="cb-btn-ghost h-9 px-3 text-xs">Về giá gốc</button>
                                      <button type="button" onClick={() => { minus.reset(); setEditingTypeId(null); }} className="cb-btn-ghost h-9 px-4 text-xs">Hủy</button>
                                      <button type="button" onClick={() => void applyRateEdit(o)} disabled={!canEditRate || minus.minusAttempt || Object.values(editDraft).some((v) => isNegativeMoneyText(v))} title={permTitle(canEditRate, "sửa giá của đơn")} className="cb-btn-primary h-9 px-4 text-xs disabled:cursor-not-allowed disabled:opacity-50">Áp dụng giá</button>
                                    </div>
                                  </div>
                                  <div className="grid gap-px border-b border-line bg-line sm:grid-cols-3">
                                    <div className="bg-surface px-4 py-2.5"><div className="text-xs text-muted">Tổng giá gốc</div><div className="mt-0.5 text-sm font-semibold tabular-nums text-ink">{money(editOriginalTotal)}</div></div>
                                    <div className="bg-primary-soft px-4 py-2.5"><div className="text-xs text-muted">Tổng sau sửa</div><div className="mt-0.5 text-sm font-bold tabular-nums text-primary">{money(editDraftTotal)}</div></div>
                                    <div className="bg-surface px-4 py-2.5"><div className="text-xs text-muted">Chênh lệch{editChangedCount > 0 ? ` · ${editChangedCount} đêm đã đổi` : ""}</div><div className={`mt-0.5 text-sm font-semibold tabular-nums ${editDiff === 0 ? "text-muted" : editDiff > 0 ? "text-warning" : "text-success"}`}>{editDiff === 0 ? "Không đổi" : `${editDiff > 0 ? "Tăng" : "Giảm"} ${money(Math.abs(editDiff))}`}</div></div>
                                  </div>
                                  <div className="max-w-full overflow-x-auto px-4 py-3">
                                    <div className="flex w-max items-start gap-4">
                                      {groupByMonth(o.bd.perNight).map((grp) => {
                                        const grpTotal = grp.rows.reduce((sum, n) => sum + (parseMoneyInput(editDraft[n.date] ?? "", currency) || 0), 0);
                                        return (
                                        <section key={grp.key} className="shrink-0 rounded-lg border border-line bg-surface-muted p-3">
                                          <div className="mb-2 flex items-baseline justify-between gap-4">
                                            <h3 className="text-xs font-bold text-ink">{grp.label} <span className="font-medium text-muted">· {grp.rows.length} đêm</span></h3>
                                            <span className="text-xs font-semibold tabular-nums text-ink">{money(grpTotal)}</span>
                                          </div>
                                          <div className="flex gap-2">
                                            {grp.rows.map((n) => {
                                              const draftValue = parseMoneyInput(editDraft[n.date] ?? "", currency) || 0;
                                              const changed = draftValue !== (n.price ?? 0);
                                              const invalid = minus.minusAttempt || isNegativeMoneyText(editDraft[n.date] ?? "");
                                              return (
                                              <label key={n.date} className={`w-[118px] shrink-0 rounded-lg border bg-surface p-2 transition ${invalid ? "border-danger" : changed ? "border-primary" : "border-line"}`}>
                                                <span className="flex items-baseline justify-between gap-1 text-xs">
                                                  <span className="font-bold text-ink">{weekdayLabel(n.date)}</span>
                                                  <span className="tabular-nums text-muted">{fmtDate(n.date)}</span>
                                                </span>
                                                <span className="mt-1.5 block text-[11px] font-medium text-muted">Giá / đêm ({currency === "USD" ? "USD" : "VNĐ"})</span>
                                                <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="text" inputMode="decimal" value={editDraft[n.date] ?? ""} aria-label={`Giá đêm ${fmtDate(n.date)} ${o.type.name}`} aria-invalid={invalid} onChange={(e) => setEditDraft((prev) => ({ ...prev, [n.date]: moneyInputText(e.target.value, currency) }))} className={`mt-1 h-9 w-full rounded-md border bg-surface px-2 text-right text-sm font-semibold tabular-nums text-ink outline-none transition hover:border-line-strong focus:border-primary focus:ring-2 focus:ring-primary/20 ${invalid ? "border-danger" : changed ? "border-primary bg-primary-soft" : "border-line"}`} />
                                                <span className={`mt-1 block min-h-4 text-[11px] ${changed ? "font-medium text-primary" : "text-subtle"}`}>{changed ? `Giá gốc ${money(n.price ?? 0)}` : "Giá gốc"}</span>
                                              </label>
                                              );
                                            })}
                                          </div>
                                        </section>
                                        );
                                      })}
                                    </div>
                                  </div>
                                  <div className="border-t border-line px-4 py-2.5">
                                    {(minus.minusAttempt || Object.values(editDraft).some((v) => isNegativeMoneyText(v))) && <p className="mb-1 text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</p>}
                                    <p className="text-xs text-muted">Giá sửa chỉ áp cho đơn này, không đổi giá của gói.{o.bd.perNight.length > 7 ? " Cuộn ngang trong khung để xem các đêm sau." : ""}</p>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                          </Fragment>
                        );
                      })}
                      {offers.filter((o) => (typeFilter === "all" || o.type.id === typeFilter) && (policyFilter === "all" || o.plan?.name === policyFilter)).length === 0 && (
                        <tr><td colSpan={9} className="px-4 py-10 text-center text-muted">Không có loại phòng nào khớp bộ lọc.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="cb-card space-y-4 p-5 text-sm">
              <h2 className="text-base font-bold text-ink">Details — xác nhận thông tin từng phòng</h2>
              <p className="text-muted">
                {cart.length} phòng · {fmtDate(checkIn)} → {fmtDate(checkOut)} · {nights} đêm · nguồn {effectiveSourceName}{extendSource ? ` · Gia hạn từ đơn ${extendSource.sourceBookingId}, đơn gốc giữ nguyên${extendSource.moveFromRoom ? `, khách chuyển phòng ${extendSource.moveFromRoom} → ${extendSource.roomNumber}` : ""}` : ""}
              </p>
              {cart.map((item) => {
                const t = roomTypes.find((x) => x.id === item.roomTypeId);
                const bd = breakdownFor(item);
                const fit = fitFor(item);
                const warns = warningsFor(item);
                return (
                  <div key={item.key} className="space-y-3 rounded-xl border border-line p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <b className="text-ink">{t?.name ?? item.roomTypeId}</b>
                      <b className="text-ink">{bd ? money(bd.roomTotal + bd.feesTotal) : "—"}</b>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-ink">
                        Người lớn
                        <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="number" min={1} value={item.adults} onChange={(e) => updateCartItem(item.key, { adults: Number(e.target.value) })} className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        Trẻ em
                        <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="number" min={0} value={item.children} onChange={(e) => updateCartItem(item.key, { children: Number(e.target.value) })} className={`${inputCls} mt-1 block w-full`} />
                      </label>
                      <label className="text-ink">
                        Gói giá (kênh {getChannelName(source)})
                        <select value={item.planId} onChange={(e) => updateCartItem(item.key, { planId: e.target.value })} className={`${inputCls} mt-1 block w-full`}>
                          {plansFor(source, item.roomTypeId).map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}{p.derivedFromId ? " (kế thừa)" : ""}
                            </option>
                          ))}
                          {plansFor(source, item.roomTypeId).length === 0 && <option value="">— chưa có gói giá —</option>}
                        </select>
                      </label>
                      <label className="text-ink">
                        Gán phòng ngay
                        <select value={item.roomNumber} disabled={!canAssignRoom} title={permTitle(canAssignRoom, "gán phòng")} onChange={(e) => updateCartItem(item.key, { roomNumber: e.target.value })} className={`${inputCls} mt-1 block w-full disabled:opacity-50`}>
                          <option value="">Chưa gán — gán sau trên lịch</option>
                          {fit.map((rm) => (
                            <option key={rm.number} value={rm.number}>
                              Phòng {rm.number}
                              {["dirty", "in_progress"].includes(rm.housekeepingStatus) ? " (chưa dọn)" : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    {fit.length === 0 && (
                      <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
                        Không còn phòng trống phù hợp để gán ngay — cứ tạo đơn chưa gán, gán sau trên lịch khi có phòng.
                      </p>
                    )}
                    {(!Number.isFinite(item.adults) || item.adults < 1) && (
                      <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">Phải có ít nhất 1 người lớn.</p>
                    )}
                    {warns.length > 0 && (
                      <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">{warns.join(" ")}</p>
                    )}
                    <div>
                      <span className="text-ink">Trạng thái đơn</span>
                      <span className="mt-1 flex gap-4">
                        <label className="flex cursor-pointer items-center gap-2">
                          <input type="radio" checked={item.status === "confirmed"} onChange={() => updateCartItem(item.key, { status: "confirmed" })} className="accent-primary" />
                          Đã xác nhận
                        </label>
                        <label className="flex cursor-pointer items-center gap-2">
                          <input type="radio" checked={item.status === "pending"} onChange={() => updateCartItem(item.key, { status: "pending" })} className="accent-primary" />
                          Chờ xác nhận (duyệt sau)
                        </label>
                      </span>
                    </div>
                    {bd && (
                      <div className="space-y-1 rounded-xl bg-primary-soft px-4 py-3">
                        {item.nightlyRates && <div className="text-xs text-warning">Giá đã sửa tay lúc tạo đơn.</div>}
                        {bd.perNight.length <= 14 ? (
                          bd.perNight.map((n) => (
                            <div key={n.date} className="flex items-baseline justify-between gap-2">
                              <span className="min-w-0">Tiền phòng — đêm {fmtDate(n.date)}</span>
                              <span className="shrink-0 whitespace-nowrap font-medium">{n.price === null ? "Chưa có giá" : money(n.price)}</span>
                            </div>
                          ))
                        ) : (
                          groupByMonth(bd.perNight).map((g) => (
                            <details key={g.key} className="group rounded-lg bg-surface/60 px-3 py-2">
                              <summary className="flex cursor-pointer list-none items-baseline justify-between gap-2 font-semibold text-ink transition hover:opacity-80 [&::-webkit-details-marker]:hidden">
                                <span className="min-w-0">
                                  {g.label} · {g.rows.length} đêm
                                  <span className="ml-2 text-xs font-normal text-muted group-open:hidden">Xem từng đêm ▾</span>
                                  <span className="ml-2 hidden text-xs font-normal text-muted group-open:inline">Thu gọn ▴</span>
                                </span>
                                <span className="shrink-0 whitespace-nowrap">{money(g.rows.reduce((sum, n) => sum + (n.price ?? 0), 0))}</span>
                              </summary>
                              <div className="mt-2 space-y-1">
                                {g.rows.map((n) => (
                                  <div key={n.date} className="flex items-baseline justify-between gap-2">
                                    <span className="min-w-0">Tiền phòng — đêm {fmtDate(n.date)}</span>
                                    <span className="shrink-0 whitespace-nowrap font-medium">{n.price === null ? "Chưa có giá" : money(n.price)}</span>
                                  </div>
                                ))}
                              </div>
                            </details>
                          ))
                        )}
                        {bd.feesTotal > 0 && (
                          <div className="flex items-baseline justify-between gap-2"><span className="min-w-0">Phụ thu thêm khách × {nights} đêm</span><span className="shrink-0 whitespace-nowrap font-medium">{money(bd.feesTotal)}</span></div>
                        )}
                        <div className="flex items-baseline justify-between gap-2 border-t border-line pt-2 font-bold">
                          <span>Tổng tiền phòng</span><span className="shrink-0 whitespace-nowrap">{money(bd.roomTotal + bd.feesTotal)}</span>
                        </div>
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button onClick={() => removeFromCart(item.key)} disabled={minus.minusAttempt} className="text-sm text-danger hover:underline disabled:opacity-50">Xoá phòng này</button>
                    </div>
                  </div>
                );
              })}
              <div>
                <label className="text-ink">
                  Ghi chú / yêu cầu đặc biệt (áp dụng cho tất cả đơn)
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tầng cao, phòng yên tĩnh..." className={`${inputCls} mt-1 block w-full`} />
                </label>
              </div>
              {minus.minusAttempt && <p className="text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</p>}
              <div className="flex gap-2">
                <button onClick={() => goTo(1)} className="cb-btn-ghost px-4 py-2.5 text-sm">← Quay lại</button>
                <button onClick={goStep3} disabled={minus.minusAttempt || cart.some((i) => !Number.isFinite(i.adults) || i.adults < 1 || !Number.isFinite(i.children) || i.children < 0)} className="cb-btn-primary flex-1 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-50">Tiếp tục → Guests</button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="cb-card space-y-4 p-5 text-sm">
              <h2 className="text-base font-bold text-ink">Guests — thông tin khách</h2>
              <p className="text-muted">
                {cart.length} phòng · {fmtDate(checkIn)} → {fmtDate(checkOut)} · {nights} đêm · {cart.reduce((s, i) => s + i.adults + i.children, 0)} khách
                {cart.some((i) => i.roomNumber) ? ` · phòng ${cart.filter((i) => i.roomNumber).map((i) => i.roomNumber).join(", ")}` : " · chưa gán phòng"}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-ink">
                  Họ tên *
                  <input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="VD: Nguyễn Văn A" className={`${inputCls} mt-1 block w-full`} />
                </label>
                <label className="text-ink">
                  Số điện thoại *
                  <input value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} placeholder="VD: 0901234567 hoặc +84 901 234 567" inputMode="tel" className={`${inputCls} mt-1 block w-full`} />
                </label>
                <label className="text-ink">
                  Email
                  <input value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} placeholder="VD: khach@email.com" className={`${inputCls} mt-1 block w-full`} />
                </label>
                <label className="text-ink">
                  Ngày sinh
                  <span className="mt-1 block"><DatePicker value={guestDob} onChange={setGuestDob} min="1926-01-01" max={localToday()} yearFrom={1926} yearTo={Number(localToday().slice(0, 4))} clearable /></span>
                </label>
                <label className="text-ink">
                  Giới tính
                  <select value={guestGender} onChange={(e) => setGuestGender(e.target.value)} className={`${inputCls} mt-1 block w-full`}>
                    <option value="">—</option>
                    <option value="Nam">Nam</option>
                    <option value="Nữ">Nữ</option>
                    <option value="Khác">Khác</option>
                  </select>
                </label>
                <label className="text-ink">
                  Quốc gia
                  <input value={guestCountry} onChange={(e) => setGuestCountry(e.target.value)} placeholder="VD: Việt Nam" className={`${inputCls} mt-1 block w-full`} />
                </label>
                <label className="text-ink sm:col-span-2">
                  Địa chỉ
                  <input value={guestAddress} onChange={(e) => setGuestAddress(e.target.value)} placeholder="VD: 123 Nguyễn Trãi, Quận 1" className={`${inputCls} mt-1 block w-full`} />
                </label>
                <label className="text-ink">
                  Mã số thuế
                  <input value={guestTaxId} onChange={(e) => setGuestTaxId(e.target.value)} placeholder="Khách công ty cần xuất hoá đơn" className={`${inputCls} mt-1 block w-full`} />
                </label>
              </div>
              <div className="flex gap-2">
                <button onClick={() => goTo(2)} className="cb-btn-ghost px-4 py-2.5 text-sm">← Quay lại</button>
                <button onClick={goStep4} className="cb-btn-primary flex-1 py-2.5 text-sm">Tiếp tục → Add-ons</button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="cb-card space-y-4 p-5 text-sm">
              <h2 className="text-base font-bold text-ink">Add-ons — dịch vụ thêm</h2>
              <p className="text-muted">
                Khách: <b className="text-ink">{guestName}</b> · {guestPhone} · {cart.length} phòng · {fmtDate(checkIn)} → {fmtDate(checkOut)}
              </p>
              {addOns.length === 0 && (
                <p className="rounded-lg bg-[var(--nui-bg)] px-3 py-2 text-muted">
                  Không bắt buộc — bấm “+ Thêm dịch vụ” nếu khách dùng thêm, không thì tạo đơn luôn.
                </p>
              )}
              {addOns.map((a) => (
                <div key={a.id} className="flex flex-wrap items-end gap-2 rounded-xl border border-line p-3">
                  <label className="text-ink">
                    Dịch vụ
                    <select
                      value={a.name}
                      onChange={(e) => { const n = e.target.value; setAddOns((prev) => prev.map((x) => (x.id === a.id ? { ...x, name: n, unitPrice: x.unitPrice === 0 ? (ADDON_DEFAULT_PRICES[n] ?? 0) : x.unitPrice } : x))); }}
                      className={`${inputCls} mt-1 block`}
                    >
                      {ADDON_NAMES.map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-ink">
                    Tính theo
                    <select
                      value={a.basis}
                      onChange={(e) => setAddOns((prev) => prev.map((x) => (x.id === a.id ? { ...x, basis: e.target.value as "night" | "stay" } : x)))}
                      className={`${inputCls} mt-1 block`}
                    >
                      <option value="night">Mỗi đêm</option>
                      <option value="stay">Cả kỳ ở</option>
                    </select>
                  </label>
                  <label className="text-ink">
                    Số lượng
                    <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input}
                      type="text" inputMode="numeric" value={a.qtyText ?? a.qty} aria-invalid={minus.minusAttempt || isNegativeMoneyText(a.qtyText ?? a.qty)}
                      onChange={(e) => { const t = unsignedIntegerText(e.target.value); setAddOns((prev) => prev.map((x) => (x.id === a.id ? { ...x, qtyText: t, qty: parseUnsignedMoney(t) } : x))); }}
                      className={`${inputCls} mt-1 block w-20 ${minus.minusAttempt || isNegativeMoneyText(a.qtyText ?? a.qty) ? "border-danger focus:border-danger" : ""}`}
                    />
                  </label>
                  <label className="text-ink">
                    Đơn giá
                    <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input}
                      type="text" inputMode="decimal" value={a.unitPriceText ?? (a.unitPrice || "")} aria-invalid={minus.minusAttempt || isNegativeMoneyText(a.unitPriceText ?? a.unitPrice)}
                      onChange={(e) => { const t = moneyInputText(e.target.value, currency); setAddOns((prev) => prev.map((x) => (x.id === a.id ? { ...x, unitPriceText: t, unitPrice: parseMoneyInput(t, currency) } : x))); }}
                      className={`${inputCls} mt-1 block w-32 ${minus.minusAttempt || isNegativeMoneyText(a.unitPriceText ?? a.unitPrice) ? "border-danger focus:border-danger" : ""}`}
                    />
                  </label>
                  {(minus.minusAttempt || isNegativeMoneyText(a.qtyText ?? a.qty) || isNegativeMoneyText(a.unitPriceText ?? a.unitPrice)) && <span className="pb-2 text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}
                  <span className="pb-2 text-right">
                    <span className="block font-semibold text-ink">{money(addonAmount(a))}</span>
                    {addonVat(a) > 0 && <span className="block text-xs text-muted">+ VAT 10%: {money(addonVat(a))}</span>}
                  </span>
                  <button
                    onClick={() => setAddOns((prev) => prev.filter((x) => x.id !== a.id))}
                    disabled={minus.minusAttempt}
                    className="pb-2 text-danger disabled:opacity-50"
                    title="Xoá dịch vụ này"
                  >
                    ✕
                  </button>
                </div>
              ))}
              <button onClick={addAddOn} disabled={!canCharge} title={permTitle(canCharge, "thêm dịch vụ / phí")} className="cb-btn-ghost px-4 py-2 text-sm disabled:opacity-50">+ Thêm dịch vụ</button>
              <div className="space-y-1 rounded-xl bg-primary-soft px-4 py-3">
                <div className="flex justify-between"><span>Tiền phòng + phụ thu ({cart.length} phòng)</span><span className="font-medium">{money(cartRoomSum)}</span></div>
                <div className="text-xs text-muted">Tiền phòng đã gồm VAT 8% (chỉ tách dòng, tổng không đổi).</div>
                <div className="flex justify-between"><span>Dịch vụ thêm (áp dụng cho mỗi phòng)</span><span className="font-medium">{money(addOnsAll)}</span></div>
                {addOnsAllVat > 0 && (<div className="flex justify-between"><span>VAT 10% (dịch vụ)</span><span className="font-medium">{money(addOnsAllVat)}</span></div>)}
                <div className="flex justify-between border-t border-line pt-2 font-bold"><span>Tổng cộng</span><span>{money(grandTotal)}</span></div>
                <div className="text-xs text-muted">{effectiveCollector === "channel_collect" ? `Chưa ghi nhận tiền kênh — ${getChannelName(source)} thu hộ tiền phòng; quầy chỉ thu dịch vụ phát sinh.` : "Chưa thu tiền — thu tại quầy sau khi tạo đơn."}</div>
              </div>
              <div className="flex gap-2">
                <button onClick={() => goTo(3)} className="cb-btn-ghost px-4 py-2.5 text-sm">← Quay lại</button>
                <button onClick={createBooking} disabled={creating || minus.minusAttempt || !canCreate} title={permTitle(canCreate, "tạo đơn")} className="cb-btn-primary flex-1 py-2.5 text-sm disabled:opacity-50">
                  {creating ? "Đang tạo đơn..." : cart.length > 1 ? `Tạo ${cart.length} đơn` : "Tạo đơn"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {error && <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

      {/* dai tong tien — kieu Cloudbeds, dinh duoi trang */}
      <div className="sticky bottom-2 z-20 mt-4 flex flex-wrap items-center justify-end gap-x-5 gap-y-2 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm shadow-lg">
        <span className="whitespace-nowrap text-muted">Subtotal <b className="ml-1 text-ink">{money(subtotal)}</b></span>
        <span className="whitespace-nowrap text-muted">Grand Total <b className="ml-1 text-ink">{money(grandTotal)}</b></span>
        <span className="whitespace-nowrap rounded bg-[var(--nui-bg)] px-3 py-1.5 font-semibold text-ink">
          Balance Due {money(balanceDue)}
        </span>
        {step === 1 && (
          <button
            onClick={goStep2}
            disabled={cart.length === 0 || minus.minusAttempt || !canCreate}
            className="cb-btn-primary px-5 py-2.5 text-sm disabled:opacity-40"
            title={cart.length === 0 ? "Thêm ít nhất 1 phòng bằng nút ADD" : "Sang bước Details"}
          >
            BOOKING DETAILS ›
          </button>
        )}
      </div>
      {confirmReq && (
        <ConfirmDialog
          message={confirmReq.message}
          confirmLabel={confirmReq.confirmLabel}
          onConfirm={() => { const r = confirmReq.resolve; setConfirmReq(null); r(true); }}
          onCancel={() => { const r = confirmReq.resolve; setConfirmReq(null); r(false); }}
        />
      )}
    </div>
  );
}
