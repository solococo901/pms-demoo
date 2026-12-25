"use client";
// AUDIT1280-20261225 — nguon mac dinh khong xoa/ghi de (tranh loi khoa ngoai), mui gio hien + luu ben.
// AUDIT1256-20261223 — Thong tin/tien ich/nguon/chinh sach can property.edit de sua; chi xem neu khong co.
// AUDIT1255-20261222 — sua thong tin khach san ghi nhat ky.
// AUDIT1242-20261222 — chi Street/City/Postal moi kich hoat tim toa do; State/Country chi la ngu canh, doi rieng khong lam ghim nhay.
// NOMINUS2-20261217 — thu go dau tru: o do, khoa luu toi khi xoa trong o.
// CASE39FIX-20261215 — the bi tu choi + go ma ban sua khoi giao dien.

// LOGINHOME2 — link Tat ca khach san ve /hotels. Nen PROP5 — app/[hotelId]/property/page.tsx (Thong tin khach san, giong het Cloudbeds)
// 4 tab Details/Amenities/Sources/Policies; dot 3 lam tab Policies 6 muc con.
// Chi cac truong Cloudbeds co o nhap; gia tri cu khong co o nhap giu trong state va ghi lai khi luu.

import { useEffect, useRef, useState } from "react";
import { fetchHotelPermissions, useHotelPermissions } from "@/lib/current-role";
import { NEGATIVE_MONEY_ERROR, formatMoneyInput, isNegativeMoneyText, moneyInputText, parseMoneyInput, parseUnsignedMoney, unsignedDecimalText, useMinusAttempt } from "@/lib/money-input"; // CURR3-20261218
import { formatMoneyExact, roundMoney } from "@/lib/money"; // CURR3-20261218
import Link from "next/link";
import { useParams } from "next/navigation";
import type { Map as LeafletMap, Marker as LeafletMarker } from "leaflet";
import "leaflet/dist/leaflet.css";
import { supabase } from "@/lib/supabase";
import { writeAuditLog } from "@/lib/audit-log"; // AUDIT1255
import { currentHotelId } from "@/lib/current-hotel";
import {
  AMENITY_GROUPS,
  COUNTRIES,
  type Hotel,
  type HotelAlerts,
  type HotelConfig,
  type HotelPhoto,
  type NamedPolicy,
  type NearbyPlace,
  type PaymentMethods,
} from "@/lib/mock-data";
import { useToast } from "@/components/Toast";
import ConfirmDialog from "@/components/ConfirmDialog";

// O nhap kieu Cloudbeds: hop bo tron, nhan nho o tren + gia tri o duoi trong cung hop.
const boxInputCls = "w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted";
// Tam ban do mac dinh: trung tam TP.HCM (dung khi khach san chua co toa do).
const DEFAULT_CENTER: [number, number] = [10.7769, 106.7009];

// Chuan hoa ten tinh/thanh + quoc gia tu du lieu ban do ve dung danh sach chon cua PMS.
function normalizeProvince(raw: string): string {
  const cleaned = raw.replace(/^Thành phố\s+/i, "").replace(/^Tỉnh\s+/i, "").trim();
  const aliases: Record<string, string> = {
    "Ho Chi Minh City": "Hồ Chí Minh", "Ho Chi Minh": "Hồ Chí Minh", "Saigon": "Hồ Chí Minh",
    "Hanoi": "Hà Nội", "Ha Noi": "Hà Nội", "Da Nang": "Đà Nẵng", "Can Tho": "Cần Thơ",
    "Hai Phong": "Hải Phòng", "Thua Thien Hue": "Thừa Thiên Huế", "Hue": "Thừa Thiên Huế",
  };
  return aliases[cleaned] ?? cleaned;
}
function normalizeCountry(raw: string): string {
  const aliases: Record<string, string> = { "Việt Nam": "Vietnam", "Viet Nam": "Vietnam" };
  return aliases[raw.trim()] ?? raw.trim();
}

function BoxField({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="block rounded-lg border border-line bg-surface px-3 py-1.5 transition hover:border-primary focus-within:border-primary">
      <span className="block text-xs text-muted">
        {label}
        {required && <span className="text-danger"> *</span>}
      </span>
      <span className="mt-0.5 block">{children}</span>
    </label>
  );
}

function CardTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-base font-bold text-ink">{children}</h2>;
}

// 63 tinh/thanh VN (danh sach truoc khi sap nhap 2025).
const PROVINCES63 = [
  "An Giang", "Bà Rịa - Vũng Tàu", "Bạc Liêu", "Bắc Giang", "Bắc Kạn",
  "Bắc Ninh", "Bến Tre", "Bình Định", "Bình Dương", "Bình Phước",
  "Bình Thuận", "Cà Mau", "Cao Bằng", "Cần Thơ", "Đà Nẵng", "Đắk Lắk",
  "Đắk Nông", "Điện Biên", "Đồng Nai", "Đồng Tháp", "Gia Lai", "Hà Giang",
  "Hà Nam", "Hà Nội", "Hà Tĩnh", "Hải Dương", "Hải Phòng", "Hậu Giang",
  "Hòa Bình", "Hồ Chí Minh", "Hưng Yên", "Khánh Hòa", "Kiên Giang",
  "Kon Tum", "Lai Châu", "Lâm Đồng", "Lạng Sơn", "Lào Cai", "Long An",
  "Nam Định", "Nghệ An", "Ninh Bình", "Ninh Thuận", "Phú Thọ", "Phú Yên",
  "Quảng Bình", "Quảng Nam", "Quảng Ngãi", "Quảng Ninh", "Quảng Trị",
  "Sóc Trăng", "Sơn La", "Tây Ninh", "Thái Bình", "Thái Nguyên",
  "Thanh Hóa", "Thừa Thiên Huế", "Tiền Giang", "Trà Vinh", "Tuyên Quang",
  "Vĩnh Long", "Vĩnh Phúc", "Yên Bái",
];

// Mac dinh cho khach san chua dien — SAVE ghi ca profile ve nen phan trang nay khong sua (vd config) khong bi mat.
const DEFAULT_CONFIG: HotelConfig = {
  notifyEmail: "", ccEmail: "", bccEmail: "", cardEmail: "",
  autoCancelUnconfirmed: false, autoCancelFailedPaymentMinutes: 0,
  displayLanguages: ["vi"], primaryLanguage: "vi",
  weekendDays: [6, 0], currency: "VND",
  vatPercent: 10, serviceFeePercent: 5, pricesIncludeTax: true,
  infantMaxAge: 6, childMaxAge: 12, childPolicy: "",
  yearBuilt: 0, floors: 0,
  distanceAirportKm: 0, distanceCenterKm: 0, airportMinutes: 0,
  roomService: false, regulations: "",
};
const DEFAULT_METHODS: PaymentMethods = {
  bankTransfer: false, cash: true, credit: false, note: "", channelCode: "website",
};
const DEFAULT_ALERTS: HotelAlerts = { email: "", lowRoomThreshold: 2, enabled: false };

// Key profile moi cua dot 1 (nam ngoai kieu Hotel nen giu rieng o day).
type PropertyExtra = {
  contactFirstName: string;
  contactLastName: string;
  addressLine2: string;
  state: string;
  postalCode: string;
  printHeaderUrl: string;
};
const DEFAULT_EXTRA: PropertyExtra = {
  contactFirstName: "", contactLastName: "", addressLine2: "",
  state: "", postalCode: "", printHeaderUrl: "",
};

// 1 goi y dia chi khi dang go o Street Address.
type AddressSuggestion = {
  id: string;
  label: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  latitude: number;
  longitude: number;
};

// Chinh sach thong minh (Smart Policies) — luu trong profile.smartPolicies.
type Guarantee = { type: "card_only" | "percent" | "fixed"; percent?: number; amount?: number };
type CancellationRule = { type: "until_arrival" | "days_before" | "hours_before" | "non_refundable"; value?: number };
type SmartPolicy = {
  id: string;
  name: string;
  isDefault: boolean;
  guarantee: Guarantee;
  taxesIncluded: boolean;
  cancellation: CancellationRule;
  noShowForfeit: boolean;
};
type ChannelDeposit = { type: "percent" | "fixed" | "first_day" | "none"; amount?: number; includeTaxes: boolean };
type CheckinRules = { balanceDue: boolean; cleanRoomAssigned: boolean; issueKeys: boolean; guestDetails: boolean };

const DEFAULT_SMART_POLICIES: SmartPolicy[] = [
  { id: "pol-free", name: "Free of charge until arrival date", isDefault: true, guarantee: { type: "card_only" }, taxesIncluded: true, cancellation: { type: "until_arrival" }, noShowForfeit: true },
  { id: "pol-flex10", name: "Flexible — 10 days", isDefault: false, guarantee: { type: "percent", percent: 50 }, taxesIncluded: true, cancellation: { type: "days_before", value: 10 }, noShowForfeit: true },
  { id: "pol-flex3", name: "Flexible — 3 days", isDefault: false, guarantee: { type: "percent", percent: 50 }, taxesIncluded: true, cancellation: { type: "days_before", value: 3 }, noShowForfeit: true },
  { id: "pol-flex48", name: "Flexible — 48 hours", isDefault: false, guarantee: { type: "fixed", amount: 500 }, taxesIncluded: false, cancellation: { type: "hours_before", value: 48 }, noShowForfeit: true },
  { id: "pol-strict", name: "Strict non-refundable", isDefault: false, guarantee: { type: "percent", percent: 100 }, taxesIncluded: true, cancellation: { type: "non_refundable" }, noShowForfeit: true },
];
const DEFAULT_DEPOSIT: ChannelDeposit = { type: "none", includeTaxes: false };
const DEFAULT_CHECKIN_RULES: CheckinRules = { balanceDue: false, cleanRoomAssigned: false, issueKeys: false, guestDetails: false };

// Ghim xanh hinh giot nuoc, tu ve bang CSS (tranh loi icon mac dinh cua Leaflet khi bundle).
function pinIcon(L: typeof import("leaflet")) {
  return L.divIcon({
    className: "",
    html: '<div style="position:relative;width:36px;height:34px;"><div style="position:absolute;left:4px;top:0;width:28px;height:28px;background:#2563eb;border:2px solid #fff;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 2px 6px rgba(0,0,0,.35);"><div style="width:10px;height:10px;margin:7px auto 0;background:#fff;border-radius:50%;"></div></div></div>',
    iconSize: [36, 34],
    iconAnchor: [18, 34],
  });
}

// Icon don sac moi nhom tien ich (kieu Cloudbeds: sao cho nhom Top, nha cho khu vuc chung).
const GROUP_ICONS: Record<string, React.ReactNode> = {
  top: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.6l2.9 6.2 6.8.7-5.1 4.5 1.4 6.7L12 17.4 6 20.7l1.4-6.7L2.3 9.5l6.8-.7L12 2.6z" />
    </svg>
  ),
  transport: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
      <circle cx="7" cy="17" r="2" />
      <path d="M9 17h6" />
      <circle cx="17" cy="17" r="2" />
    </svg>
  ),
  frontdesk: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  ),
  common: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </svg>
  ),
  family: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  cleaning: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
    </svg>
  ),
};

// Bo dau tieng Viet + bo ky tu khong phai chu/so de tim "wifi" khop "Wi-Fi", "dieu hoa" khop "Điều hoà".
// Khong dung regex (tranh loi check_tsx voi ky tu [ trong regex).
function normSearch(s: string): string {
  const noMark = s
    .normalize("NFD")
    .split("")
    .filter((c) => c < "\u0300" || c > "\u036f")
    .join("");
  const noD = noMark.split("đ").join("d").split("Đ").join("d");
  return noD
    .toLowerCase()
    .split("")
    .filter((c) => (c >= "a" && c <= "z") || (c >= "0" && c <= "9"))
    .join("");
}

// ----- SOURCES: 1 dong = 1 nguon dat (bang reservation_sources) -----
// Cay: nhom (is_group) -> con -> hinh thuc thu tien (con cua OTA, khong cong tac).
type SourceKind = "primary" | "third_party";
type ReservationSource = {
  id: string;
  hotel_id: string;
  account_id: string;
  name: string;
  code: string;
  kind: SourceKind;
  is_default: boolean;
  active: boolean;
  parent_id: string | null;
  is_group: boolean;
  sort_order: number;
};
// Cay nguon mac dinh, tu chen khi KS chua co nhom nao (khong seed trong SQL).
const TREE_PRIMARY: { name: string; code: string }[] = [
  { name: "Website", code: "website" },
  { name: "Đi bộ tới", code: "walk-in" },
  { name: "Điện thoại", code: "phone" },
  { name: "Email", code: "email" },
  { name: "Lễ tân", code: "front-desk" },
];
// Nhom ben thu ba + dong con mac dinh cua moi nhom.
const TREE_GROUPS: { name: string; code: string; sort: number; child: { name: string; code: string } }[] = [
  { name: "Bán buôn", code: "wholesaler", sort: 10, child: { name: "Bán buôn mặc định", code: "default-wholesaler" } },
  { name: "OTA", code: "ota", sort: 20, child: { name: "OTA mặc định", code: "default-ota" } },
  { name: "Khách công ty", code: "corporate-client", sort: 30, child: { name: "Khách công ty mặc định", code: "default-corporate-client" } },
  { name: "Đại lý du lịch", code: "travel-agent", sort: 40, child: { name: "Đại lý du lịch mặc định", code: "default-travel-agent" } },
];
// 4 OTA mac dinh (is_default false = xoá được); mỗi OTA có 2 dòng hình thức thu tiền.
const TREE_OTAS: { name: string; code: string; sort: number }[] = [
  { name: "Agoda / Priceline", code: "agoda", sort: 20 },
  { name: "Booking.com", code: "booking-com", sort: 30 },
  { name: "CTrip / Trip.com", code: "ctrip", sort: 40 },
  { name: "Expedia", code: "expedia", sort: 50 },
];
const PAY_TYPE_NAMES = ["Hình thức thu tiền: Khách sạn thu", "Hình thức thu tiền: Kênh thu"];
const TIMEZONE_OPTIONS: [string, string][] = [["Asia/Ho_Chi_Minh","Việt Nam (UTC+7)"],["Asia/Bangkok","Bangkok (UTC+7)"],["Asia/Singapore","Singapore (UTC+8)"],["Asia/Jakarta","Jakarta (UTC+7)"],["Asia/Kuala_Lumpur","Kuala Lumpur (UTC+8)"],["Asia/Manila","Manila (UTC+8)"],["Asia/Tokyo","Tokyo (UTC+9)"],["Asia/Seoul","Seoul (UTC+9)"],["Asia/Shanghai","Thượng Hải (UTC+8)"],["Asia/Hong_Kong","Hồng Kông (UTC+8)"],["Asia/Dubai","Dubai (UTC+4)"],["Europe/London","London (UTC+0)"],["Europe/Paris","Paris (UTC+1)"],["America/New_York","New York (UTC-5)"],["America/Los_Angeles","Los Angeles (UTC-8)"],["Australia/Sydney","Sydney (UTC+11)"],["UTC","UTC"]];
// Nhan link them moi duoi moi nhom ben thu ba.
const GROUP_ADD_LABEL: Record<string, string> = {
  wholesaler: "bán buôn mới",
  ota: "OTA mới",
  "corporate-client": "khách công ty mới",
  "travel-agent": "đại lý mới",
};

// Sinh code tu ten: bo dau, chu thuong, khoang trang thanh gach ngang.
function slugFromName(name: string): string {
  const noMark = name
    .normalize("NFD")
    .split("")
    .filter((c) => c < "\u0300" || c > "\u036f")
    .join("");
  const noD = noMark.split("đ").join("d").split("Đ").join("d");
  return noD
    .toLowerCase()
    .split("")
    .map((c) => (c === " " ? "-" : c))
    .filter((c) => (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c === "-")
    .join("")
    .split("-")
    .filter((p) => p !== "")
    .join("-");
}

type Tab = "details" | "amenities" | "sources" | "policies";

export default function PropertyPage() {
  const { showToast } = useToast();
  const params = useParams();
  const id = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(id);
  const canEdit = perms.can("property.edit");
  const [tab, setTab] = useState<Tab>("details");
  const minus = useMinusAttempt(); // NOMINUS2-20261217

  // ----- state: profile (loaded from DB; unedited parts are kept as-is for save) -----
  const [hotel, setHotel] = useState<Hotel>({
    id, name: "Đang tải...", address: "", phone: "", email: "",
    checkInTime: "14:00", checkOutTime: "12:00",
  });
  const [extra, setExtra] = useState<PropertyExtra>(DEFAULT_EXTRA);
  const [config, setConfig] = useState<HotelConfig>(DEFAULT_CONFIG);
  const [amenities, setAmenities] = useState<string[]>([]);
  const [photos, setPhotos] = useState<HotelPhoto[]>([]);
  const [nearby, setNearby] = useState<NearbyPlace[]>([]);
  const [payPolicies, setPayPolicies] = useState<NamedPolicy[]>([]);
  const [cancelPolicies, setCancelPolicies] = useState<NamedPolicy[]>([]);
  const [methods, setMethods] = useState<PaymentMethods>(DEFAULT_METHODS);
  const [alerts, setAlerts] = useState<HotelAlerts>(DEFAULT_ALERTS);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState("");
  const loadedRef = useRef(false);
  // ----- ngon ngu mo ta (VI/EN) + form them anh/Print header bang link -----
  const [descLang, setDescLang] = useState<"vi" | "en">("vi");
  const [newPhotoUrl, setNewPhotoUrl] = useState("");
  const [showAddPhoto, setShowAddPhoto] = useState(false);
  const [showPrintHeaderForm, setShowPrintHeaderForm] = useState(false);
  // ----- AMENITIES tab: tim kiem + loc chi-hien-da-chon + mo/gap nhom -----
  const [amenSearch, setAmenSearch] = useState("");
  const [amenSelectedOnly, setAmenSelectedOnly] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({ top: true });
  // ----- SOURCES tab: 2 tab con + cay nhom -> con -> hinh thuc thu tien -----
  const [accountId, setAccountId] = useState("");
  const [sources, setSources] = useState<ReservationSource[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(true);
  const [srcTab, setSrcTab] = useState<"primary" | "third_party">("primary");
  const [addParent, setAddParent] = useState<string | null>(null); // "primary" = form them nguon chinh; id nhom = form them duoi nhom do
  const [addName, setAddName] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ReservationSource | null>(null);
  // ----- POLICIES tab: 6 muc con kieu Cloudbeds -----
  const [polTab, setPolTab] = useState<"payment" | "deposit" | "terms" | "privacy" | "arrival" | "pending">("payment");
  const [currency, setCurrency] = useState("VND");
  const [smartPolicies, setSmartPolicies] = useState<SmartPolicy[]>([]);
  const [deposit, setDeposit] = useState<ChannelDeposit>(DEFAULT_DEPOSIT);
  const [depositText, setDepositText] = useState(""); // FREEZE3FIX: khong cho nhap dau tru
  const [termsVi, setTermsVi] = useState("");
  const [termsEn, setTermsEn] = useState("");
  const [privacyVi, setPrivacyVi] = useState("");
  const [privacyEn, setPrivacyEn] = useState("");
  const [termsLang, setTermsLang] = useState<"vi" | "en">("vi");
  const [privacyLang, setPrivacyLang] = useState<"vi" | "en">("vi");
  const [lateOffer, setLateOffer] = useState(false);
  const [lateTime, setLateTime] = useState("");
  const [lateFee, setLateFee] = useState("");
  const [lateFeeType, setLateFeeType] = useState<"percent" | "fixed">("percent");
  const [checkinRules, setCheckinRules] = useState<CheckinRules>(DEFAULT_CHECKIN_RULES);
  const [defaultDirectStatus, setDefaultDirectStatus] = useState<"confirmed" | "pending">("confirmed");
  const [autoConfirmOnPayment, setAutoConfirmOnPayment] = useState(false);
  const [showPolForm, setShowPolForm] = useState(false);
  const [editingPolId, setEditingPolId] = useState<string | null>(null);
  const [polName, setPolName] = useState("");
  const [polGuaranteeType, setPolGuaranteeType] = useState<"card_only" | "percent" | "fixed">("card_only");
  const [polGuaranteePercent, setPolGuaranteePercent] = useState("50");
  const [polGuaranteeAmount, setPolGuaranteeAmount] = useState("500");
  const [polTaxesIncluded, setPolTaxesIncluded] = useState(true);
  const [polCancelType, setPolCancelType] = useState<"until_arrival" | "days_before" | "hours_before" | "non_refundable">("until_arrival");
  const [polCancelValue, setPolCancelValue] = useState("10");
  const [polMenuId, setPolMenuId] = useState<string | null>(null);
  const [deletePolTarget, setDeletePolTarget] = useState<SmartPolicy | null>(null);
  const [linkFor, setLinkFor] = useState<"terms" | "privacy" | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const termsRef = useRef<HTMLDivElement | null>(null);
  const privacyRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);

  // ----- ban do Leaflet -----
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<LeafletMarker | null>(null);
  const [geocoding, setGeocoding] = useState(false);
  const geocodeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const geocodeSeqRef = useRef(0);
  const geocodeInFlightRef = useRef("");
  const geocodePromiseRef = useRef<{ signature: string; promise: Promise<{ latitude: number; longitude: number } | null> } | null>(null);
  const loadedAddressSigRef = useRef<string | null>(null);
  const pinnedAddressSigRef = useRef("");
  const geocodeAddressRef = useRef<((force?: boolean) => Promise<{ latitude: number; longitude: number } | null>) | null>(null);
  // Goi y dia chi: chi tim sau khi ngung go 350ms, tu 3 ky tu; go tiep thi huy luot cu.
  const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestion[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const suggestTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suggestSeqRef = useRef(0);
  const suggestAbortRef = useRef<AbortController | null>(null);
  const addressTypingRef = useRef(false);

  // ----- LOAD this hotel's row from Supabase -----
  useEffect(() => {
    (async () => {
      const { data: row, error } = await supabase.from("hotels").select("*").eq("id", id).single();
      if (error || !row) {
        setDbError("Không tìm thấy khách sạn này trong cơ sở dữ liệu.");
        setLoading(false);
        return;
      }
      loadedRef.current = true;
      const profile = (row.profile ?? {}) as Record<string, any>;
      setHotel({
        id: row.id, code: row.code ?? undefined, name: row.name,
        nameEn: profile.nameEn, address: row.address ?? "", country: profile.country ?? "Vietnam",
        city: row.city ?? undefined, ward: profile.ward, area: profile.area,
        phone: profile.phone ?? "", email: profile.email ?? "",
        starRating: row.star_rating ?? undefined,
        businessType: profile.businessType, timezone: row.timezone ?? profile.timezone ?? "Asia/Ho_Chi_Minh",
        checkInTime: (row.check_in_time ?? "14:00").slice(0, 5),
        checkOutTime: (row.check_out_time ?? "12:00").slice(0, 5),
        latitude: row.latitude ?? undefined, longitude: row.longitude ?? undefined,
        mapZoom: profile.mapZoom, logoUrl: profile.logoUrl,
        websiteUrl: profile.websiteUrl, bookingEngineUrl: profile.bookingEngineUrl,
        descriptionVi: profile.descriptionVi, descriptionEn: profile.descriptionEn,
      });
      setExtra({
        contactFirstName: profile.contactFirstName ?? "",
        contactLastName: profile.contactLastName ?? "",
        addressLine2: profile.addressLine2 ?? "",
        state: profile.state ?? "",
        postalCode: profile.postalCode ?? "",
        printHeaderUrl: profile.printHeaderUrl ?? "",
      });
      if (profile.config) setConfig({ ...(profile.config as HotelConfig), currency: (row.currency as string) || "VND" }); // CURR3: dong bo ban sao chet
      setAmenities(profile.amenities ?? []);
      setPhotos(profile.photos ?? []);
      setNearby(profile.nearby ?? []);
      setPayPolicies(profile.paymentPolicies ?? []);
      setCancelPolicies(profile.cancellationPolicies ?? []);
      if (profile.paymentMethods) setMethods(profile.paymentMethods as PaymentMethods);
      if (profile.alerts) setAlerts(profile.alerts as HotelAlerts);
      setAccountId((row.account_id as string) ?? "");
      // POLICIES: cac key moi (dot 3); thieu thi dung mac dinh, khong ghi de du lieu cu.
      const sp = Array.isArray(profile.smartPolicies) ? (profile.smartPolicies as SmartPolicy[]) : [];
      setSmartPolicies(sp.length > 0 ? sp : DEFAULT_SMART_POLICIES);
      setDeposit((profile.channelDeposit ?? DEFAULT_DEPOSIT) as ChannelDeposit); setDepositText(String(((profile.channelDeposit ?? DEFAULT_DEPOSIT) as ChannelDeposit).amount ?? ""));
      const regs = ((profile.config ?? {}) as { regulations?: string }).regulations ?? "";
      setTermsVi(profile.termsVi ?? (regs || ""));
      setTermsEn(profile.termsEn ?? "");
      setPrivacyVi(profile.privacyVi ?? "");
      setPrivacyEn(profile.privacyEn ?? "");
      setLateOffer(profile.lateCheckOutOffered ?? false);
      setLateTime(profile.lateCheckOutTime ?? "");
      setLateFee(profile.lateCheckOutFee != null ? String(profile.lateCheckOutFee) : "");
      setLateFeeType(profile.lateCheckOutFeeType === "fixed" ? "fixed" : "percent");
      setCheckinRules({ ...DEFAULT_CHECKIN_RULES, ...((profile.checkinRules ?? {}) as Partial<CheckinRules>) });
      setDefaultDirectStatus(profile.defaultDirectStatus === "pending" ? "pending" : "confirmed");
      setAutoConfirmOnPayment(profile.autoConfirmOnPayment ?? false);
      setCurrency((row.currency as string) || "VND");
      // SOURCES: doc cua KS nay; chua co cay thi doi tu ban phang PROP3 sang cay roi doc lai.
      const { data: srcRows, error: srcErr } = await supabase
        .from("reservation_sources").select("*").eq("hotel_id", id).order("sort_order").order("name");
      let srcs = (srcRows ?? []) as ReservationSource[];
      // Cot moi chua co (chua chay SQL PROP4) thi bao ro, khong tu dong doi cay.
      const hasTreeCols = srcs.length === 0 || "is_group" in (srcs[0] ?? {});
      const canSeedSources = (await fetchHotelPermissions(id)).has("property.edit"); // AUDIT1256
      if (!srcErr && hasTreeCols && canSeedSources && row.account_id) {
        // AUDIT1280: khong xoa dong mac dinh cu (co the dang duoc don/thue tham chieu -> loi khoa ngoai).
        // Tai dung theo code, chi chen dong con thieu; cha phai ton tai truoc khi chen con.
        const base = { hotel_id: id, account_id: row.account_id, active: true };
        const byCode = new Map(srcs.map((x) => [x.code, x]));
        let seedFailed = false;
        const ensureSource = async (rowIn: Omit<ReservationSource, "id" | "hotel_id" | "account_id" | "active">) => {
          const existing = byCode.get(rowIn.code);
          if (existing) {
            if (existing.parent_id !== rowIn.parent_id || existing.kind !== rowIn.kind || existing.is_group !== rowIn.is_group) {
              const upd = await supabase.from("reservation_sources")
                .update({ parent_id: rowIn.parent_id, kind: rowIn.kind, is_group: rowIn.is_group })
                .eq("id", existing.id).eq("hotel_id", id);
              if (!upd.error) Object.assign(existing, { parent_id: rowIn.parent_id, kind: rowIn.kind, is_group: rowIn.is_group });
            }
            return existing;
          }
          const ins = await supabase.from("reservation_sources").insert({ ...base, ...rowIn }).select("*").single();
          if (ins.data) { const created = ins.data as ReservationSource; byCode.set(created.code, created); return created; }
          // Tab khac vua chen truoc: doc lai dung dong do thay vi bao loi khoa/trung.
          const again = await supabase.from("reservation_sources").select("*").eq("hotel_id", id).eq("code", rowIn.code).maybeSingle();
          if (again.data) { const found = again.data as ReservationSource; byCode.set(found.code, found); return found; }
          seedFailed = true;
          return null;
        };
        const groupIds: Record<string, string> = {};
        for (const g of TREE_GROUPS) {
          const group = await ensureSource({ name: g.name, code: g.code, kind: "third_party", parent_id: null, is_default: true, is_group: true, sort_order: g.sort });
          if (group) groupIds[g.code] = group.id;
        }
        for (const g of TREE_GROUPS) {
          if (groupIds[g.code]) await ensureSource({ name: g.child.name, code: g.child.code, kind: "third_party", parent_id: groupIds[g.code], is_default: true, is_group: false, sort_order: 10 });
        }
        for (const [i, x] of TREE_PRIMARY.entries()) {
          await ensureSource({ name: x.name, code: x.code, kind: "primary", parent_id: null, is_default: true, is_group: false, sort_order: (i + 1) * 10 });
        }
        for (const o of TREE_OTAS) {
          if (!groupIds["ota"]) break;
          const ota = await ensureSource({ name: o.name, code: o.code, kind: "third_party", parent_id: groupIds["ota"], is_default: false, is_group: false, sort_order: o.sort });
          if (!ota) continue;
          await ensureSource({ name: PAY_TYPE_NAMES[0], code: o.code + "-hotel-collect", kind: "third_party", parent_id: ota.id, is_default: true, is_group: false, sort_order: 10 });
          await ensureSource({ name: PAY_TYPE_NAMES[1], code: o.code + "-channel-collect", kind: "third_party", parent_id: ota.id, is_default: true, is_group: false, sort_order: 20 });
        }
        if (seedFailed) showToast("Chưa tạo đủ nguồn đặt mặc định — tải lại trang để thử lại, dữ liệu cũ vẫn giữ nguyên.", "error");
        const again = await supabase
          .from("reservation_sources").select("*").eq("hotel_id", id).order("sort_order").order("name");
        if (!again.error) srcs = (again.data ?? []) as ReservationSource[];
      }
      if (!srcErr && !hasTreeCols) showToast("Hãy chạy câu SQL PROP4 trước rồi tải lại trang.", "error");
      if (srcErr) showToast("Không tải được danh sách nguồn đặt: " + srcErr.message, "error");
      setSources(srcs);
      setSourcesLoading(false);
      setLoading(false);
    })();
  }, [id]);


  // ----- DIA CHI -> TOA DO (Nominatim/OpenStreetMap, cung nguon voi ban do) -----
  // Khong dua Apt/suite/floor vao cau tim: so can/tang lam lech ket qua.
  // Chi Street/City/Postal kich hoat tim toa do. State/Country chi la ngu canh trong cau tim:
  // doi rieng State/Country khong duoc lam ghim nhay (AUDIT1242).
  const addressParts = [hotel.address, hotel.city ?? "", extra.state, extra.postalCode, hotel.country ?? ""]
    .map((x) => x.trim()).filter(Boolean);
  const geocodeTriggerSignature = [hotel.address, hotel.city ?? "", extra.postalCode]
    .map((x) => x.trim()).join("|").toLowerCase();
  const geocodeTriggerSigRef = useRef("");
  geocodeTriggerSigRef.current = geocodeTriggerSignature;

  const geocodeAddress = async (force = false): Promise<{ latitude: number; longitude: number } | null> => {
    const signature = geocodeTriggerSignature;
    if (!hotel.address.trim() || !(hotel.city ?? "").trim()) return null;
    if (!force && signature === pinnedAddressSigRef.current) return null;
    // Dang tim dung dia chi nay thi cho ket qua do (vd bam Luu ngay sau khi roi o dia chi).
    if (geocodeInFlightRef.current === signature && geocodePromiseRef.current) return geocodePromiseRef.current.promise;
    const seq = ++geocodeSeqRef.current;
    geocodeInFlightRef.current = signature;
    setGeocoding(true);
    const attempts = [
      addressParts.join(", "),
      [hotel.address, hotel.city ?? "", hotel.country ?? ""].map((x) => x.trim()).filter(Boolean).join(", "),
      [hotel.address, extra.state, hotel.country ?? ""].map((x) => x.trim()).filter(Boolean).join(", "),
    ].filter((q, i, arr) => q !== "" && arr.indexOf(q) === i);
    const run = (async (): Promise<{ latitude: number; longitude: number } | null> => {
    try {
      for (let i = 0; i < attempts.length; i++) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1100)); // Nominatim: toi da 1 yeu cau/giay.
        if (seq !== geocodeSeqRef.current) return null;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        let rows: { lat?: string; lon?: string }[] = [];
        try {
          const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=vi&q=" + encodeURIComponent(attempts[i]);
          const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
          if (!res.ok) throw new Error("geocode-http-" + res.status);
          rows = (await res.json()) as { lat?: string; lon?: string }[];
        } finally {
          clearTimeout(timeout);
        }
        const latitude = Number(rows[0]?.lat);
        const longitude = Number(rows[0]?.lon);
        if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
          if (seq !== geocodeSeqRef.current) return null;
          const coords = {
            latitude: Math.round(latitude * 1000000) / 1000000,
            longitude: Math.round(longitude * 1000000) / 1000000,
          };
          pinnedAddressSigRef.current = signature;
          setHotel((prev) => ({ ...prev, ...coords }));
          markerRef.current?.setLatLng([coords.latitude, coords.longitude]);
          if (mapRef.current) mapRef.current.setView([coords.latitude, coords.longitude], Math.max(mapRef.current.getZoom(), 16));
          return coords;
        }
      }
      if (seq === geocodeSeqRef.current) {
        showToast("Chưa tìm thấy vị trí của địa chỉ này trên bản đồ — ghim cũ được giữ nguyên, bạn kéo ghim tới đúng vị trí nếu cần.", "error");
      }
      return null;
    } catch {
      if (seq === geocodeSeqRef.current) {
        showToast("Chưa tìm được vị trí địa chỉ lúc này — ghim cũ được giữ nguyên, bạn kéo ghim tới đúng vị trí nếu cần.", "error");
      }
      return null;
    } finally {
      if (seq === geocodeSeqRef.current) {
        geocodeInFlightRef.current = "";
        geocodePromiseRef.current = null;
        setGeocoding(false);
      }
    }
    })();
    geocodePromiseRef.current = { signature, promise: run };
    return run;
  };

  // Timer phai goi ban moi nhat de cau tim lay State/Country hien tai lam ngu canh,
  // du luot tim duoc hen tu lan sua Street/City/Postal truoc do.
  geocodeAddressRef.current = geocodeAddress;
  const scheduleGeocode = (delay = 1000) => {
    if (geocodeTimerRef.current) clearTimeout(geocodeTimerRef.current);
    geocodeTimerRef.current = setTimeout(() => { void geocodeAddressRef.current?.(); }, delay);
  };

  const closeSuggestions = () => {
    if (suggestTimerRef.current) clearTimeout(suggestTimerRef.current);
    suggestSeqRef.current += 1;
    suggestAbortRef.current?.abort();
    suggestAbortRef.current = null;
    setSuggestionsOpen(false);
    setSuggestionsLoading(false);
    setActiveSuggestion(-1);
  };

  // Photon (du lieu OpenStreetMap) sinh ra cho goi y khi dang go; Nominatim cam autocomplete
  // tren may chu cong cong nen chi dung Nominatim o buoc roi o/luu nhu AUDIT1240.
  const queueAddressSuggestions = (typed: string) => {
    if (suggestTimerRef.current) clearTimeout(suggestTimerRef.current);
    const query = typed.trim();
    if (query.length < 3) {
      closeSuggestions();
      setAddressSuggestions([]);
      return;
    }
    setSuggestionsOpen(true);
    setSuggestionsLoading(true);
    const seq = ++suggestSeqRef.current;
    suggestTimerRef.current = setTimeout(() => {
      void (async () => {
        suggestAbortRef.current?.abort();
        const controller = new AbortController();
        suggestAbortRef.current = controller;
        const timeout = setTimeout(() => controller.abort(), 8000);
        try {
          const context = [hotel.city ?? "", extra.state, hotel.country ?? ""]
            .map((x) => x.trim()).filter((x) => x && !query.toLowerCase().includes(x.toLowerCase()));
          const biasLat = hotel.latitude ?? DEFAULT_CENTER[0];
          const biasLng = hotel.longitude ?? DEFAULT_CENTER[1];
          const url = "https://photon.komoot.io/api/?limit=6&lat=" + biasLat + "&lon=" + biasLng
            + "&q=" + encodeURIComponent([query, ...context].join(", "));
          const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
          if (!res.ok) throw new Error("suggest-http-" + res.status);
          const data = (await res.json()) as { features?: { geometry?: { coordinates?: number[] }; properties?: Record<string, string | number | undefined> }[] };
          if (seq !== suggestSeqRef.current) return;
          const seen = new Set<string>();
          const rows: AddressSuggestion[] = [];
          for (const feature of data.features ?? []) {
            const props = feature.properties ?? {};
            const coords = feature.geometry?.coordinates ?? [];
            const longitude = Number(coords[0]);
            const latitude = Number(coords[1]);
            if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
            const street = [props.housenumber, props.street].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ")
              || String(props.name ?? "").trim();
            if (!street) continue;
            const state = normalizeProvince(String(props.state ?? ""));
            const city = normalizeProvince(String(props.city ?? props.county ?? "")) || state;
            const country = normalizeCountry(String(props.country ?? ""));
            const label = [street, props.district, city, state, props.postcode, country]
              .map((x) => String(x ?? "").trim()).filter((x, i, arr) => x && arr.indexOf(x) === i).join(", ");
            if (seen.has(label.toLowerCase())) continue;
            seen.add(label.toLowerCase());
            rows.push({
              id: String(props.osm_type ?? "") + String(props.osm_id ?? label),
              label, street, city, state,
              postalCode: String(props.postcode ?? "").trim(),
              country,
              latitude: Math.round(latitude * 1000000) / 1000000,
              longitude: Math.round(longitude * 1000000) / 1000000,
            });
          }
          setAddressSuggestions(rows);
          setActiveSuggestion(rows.length > 0 ? 0 : -1);
        } catch {
          if (seq === suggestSeqRef.current) {
            setAddressSuggestions([]);
            setActiveSuggestion(-1);
          }
        } finally {
          clearTimeout(timeout);
          if (seq === suggestSeqRef.current) setSuggestionsLoading(false);
        }
      })();
    }, 350);
  };

  // Chon 1 goi y: dien dia chi/thanh pho/tinh/ma buu chinh/quoc gia + ghim nhay ngay,
  // khoa tim tu dong lai cho dung dia chi nay de khong bi ghi de toa do vua chon.
  const pickAddressSuggestion = (suggestion: AddressSuggestion) => {
    if (!canEdit) return;
    closeSuggestions();
    if (geocodeTimerRef.current) clearTimeout(geocodeTimerRef.current);
    geocodeSeqRef.current += 1;
    geocodeInFlightRef.current = "";
    geocodePromiseRef.current = null;
    setGeocoding(false);
    addressTypingRef.current = false;
    const nextCity = suggestion.city || (hotel.city ?? "");
    const nextState = PROVINCES63.includes(suggestion.state) ? suggestion.state : extra.state;
    const nextCountry = COUNTRIES.includes(suggestion.country) ? suggestion.country : (hotel.country ?? "Vietnam");
    pinnedAddressSigRef.current = [suggestion.street, nextCity, suggestion.postalCode]
      .map((x) => x.trim()).join("|").toLowerCase();
    setHotel((prev) => ({
      ...prev,
      address: suggestion.street,
      city: nextCity,
      country: nextCountry,
      latitude: suggestion.latitude,
      longitude: suggestion.longitude,
    }));
    setExtra((prev) => ({ ...prev, state: nextState, postalCode: suggestion.postalCode }));
    markerRef.current?.setLatLng([suggestion.latitude, suggestion.longitude]);
    if (mapRef.current) mapRef.current.setView([suggestion.latitude, suggestion.longitude], Math.max(mapRef.current.getZoom(), 16));
  };

  // Dia chi luc tai trang khong tu tim lai (tranh de toa do da luu/keo tay).
  // Sau do chi Street/City/Postal doi moi hen tim (debounce 1 giay);
  // State/Country doi rieng khong chay effect nay nen ghim dung yen.
  useEffect(() => {
    if (loading) return;
    if (loadedAddressSigRef.current === null) {
      loadedAddressSigRef.current = geocodeTriggerSignature;
      pinnedAddressSigRef.current = geocodeTriggerSignature;
      return;
    }
    if (geocodeTriggerSignature === pinnedAddressSigRef.current) return;
    if (addressTypingRef.current) return; // dang go o dia chi: chi hien goi y, roi o/chon goi y moi tim toa do
    scheduleGeocode(1000);
    return () => {
      if (geocodeTimerRef.current) clearTimeout(geocodeTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geocodeTriggerSignature, loading]);

  // ----- MAP: khoi tao sau khi tai xong + dang o tab Details -----
  // L chi nap dong trong useEffect (import tinh se vo vi Leaflet can window).
  useEffect(() => {
    if (loading || tab !== "details" || !mapDivRef.current || mapRef.current) return;
    let alive = true;
    (async () => {
      const L = await import("leaflet");
      const el = mapDivRef.current;
      if (!alive || !el || mapRef.current) return;
      const lat = hotel.latitude ?? DEFAULT_CENTER[0];
      const lng = hotel.longitude ?? DEFAULT_CENTER[1];
      const map = L.map(el).setView([lat, lng], hotel.mapZoom ?? 15);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "© OpenStreetMap",
      }).addTo(map);
      const marker = L.marker([lat, lng], { draggable: true, icon: pinIcon(L) }).addTo(map); // AUDIT1256
      if (!canEdit) marker.dragging?.disable();
      // Keo ghim xong thi cap nhat vi do/kinh do trong state (luu theo khi bam Luu).
      marker.on("dragend", () => {
        if (!canEdit) return;
        // Keo tay la chot vi tri cho dia chi hien tai: huy tim tu dong dang cho de khong de len.
        if (geocodeTimerRef.current) clearTimeout(geocodeTimerRef.current);
        geocodeSeqRef.current += 1;
        geocodeInFlightRef.current = "";
        geocodePromiseRef.current = null;
        setGeocoding(false);
        pinnedAddressSigRef.current = geocodeTriggerSigRef.current;
        const p = marker.getLatLng();
        const r = (v: number) => Math.round(v * 1000000) / 1000000;
        setHotel((prev) => ({ ...prev, latitude: r(p.lat), longitude: r(p.lng) }));
      });
      // Zoom bang nut +/- thi ghi lai muc zoom de luu theo.
      map.on("zoomend", () => {
        setHotel((prev) => ({ ...prev, mapZoom: map.getZoom() }));
      });
      mapRef.current = map;
      markerRef.current = marker;
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, tab]);

  useEffect(() => { // AUDIT1256: quyen tai cham thi bat/tat keo ghim theo quyen that
    if (canEdit) markerRef.current?.dragging?.enable(); else markerRef.current?.dragging?.disable();
  }, [canEdit, tab, loading]);

  // Ve lai tab Details thi bao ban do ve lai kich thuoc (luc an tab no co 0px).
  useEffect(() => {
    if (tab === "details" && mapRef.current) {
      const t = setTimeout(() => mapRef.current?.invalidateSize(), 50);
      return () => clearTimeout(t);
    }
  }, [tab]);

  // Roi trang thi go ban do (tranh leak khi quay lai).
  useEffect(() => {
    return () => {
      if (suggestTimerRef.current) clearTimeout(suggestTimerRef.current);
      suggestAbortRef.current?.abort();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markerRef.current = null;
      }
    };
  }, []);

  // ----- SAVE: one update of the hotels row (whole profile, so nothing is lost) -----
  const validate = (): string | null => {
    if (minus.minusAttempt) return NEGATIVE_MONEY_ERROR; // NOMINUS2-20261217
    if (!hotel.name.trim()) return "Chưa nhập Tên khách sạn.";
    if (!hotel.phone.trim()) return "Chưa nhập Số điện thoại liên hệ.";
    if (!hotel.email.trim()) return "Chưa nhập Email.";
    if (!hotel.address.trim()) return "Chưa nhập Street Address (Địa chỉ).";
    if (!hotel.city?.trim()) return "Chưa nhập City (Tỉnh / Thành phố).";
    if (lateOffer && (!lateTime || lateTime <= hotel.checkOutTime)) return "Giờ trả muộn phải sau giờ trả phòng thường.";
    if ((deposit.type === "percent" || deposit.type === "fixed") && isNegativeMoneyText(depositText)) return NEGATIVE_MONEY_ERROR;
    if (isNegativeMoneyText(lateFee)) return NEGATIVE_MONEY_ERROR;
    if (lateOffer && (Number(lateFee || 0) < 0 || (lateFeeType === "percent" && Number(lateFee || 0) > 100))) return "Phí trả muộn chưa đúng — % phải từ 0 đến 100.";
    if (hotel.latitude != null && (hotel.latitude < -90 || hotel.latitude > 90)) return "Vĩ độ phải từ -90 đến 90.";
    if (hotel.longitude != null && (hotel.longitude < -180 || hotel.longitude > 180)) return "Kinh độ phải từ -180 đến 180.";
    return null;
  };

  const save = async () => {
    if (!canEdit) { showToast("Vai của bạn chỉ xem thông tin khách sạn — sửa cần Quản lý tòa/Admin.", "error"); return; }
    if (!loadedRef.current || saving) return;
    const err = validate();
    if (err) {
      showToast(err, "error");
      return;
    }
    setSaving(true);
    // Bam Luu ma dia chi chua tim toa do thi tim ngay truoc khi ghi;
    // tim khong thay thi da bao toast va van luu voi ghim cu.
    let latitudeToSave = hotel.latitude ?? null;
    let longitudeToSave = hotel.longitude ?? null;
    // Chi tim lai khi Street/City/Postal chua chot ghim; doi rieng State/Country thi luu ghim cu.
    if (geocodeTriggerSignature !== pinnedAddressSigRef.current) {
      const coords = await geocodeAddress(true);
      if (coords) {
        latitudeToSave = coords.latitude;
        longitudeToSave = coords.longitude;
      }
    }
    const profile = {
      nameEn: hotel.nameEn, country: hotel.country, ward: hotel.ward, area: hotel.area,
      phone: hotel.phone, email: hotel.email, businessType: hotel.businessType, timezone: hotel.timezone || "Asia/Ho_Chi_Minh",
      websiteUrl: hotel.websiteUrl, bookingEngineUrl: hotel.bookingEngineUrl, logoUrl: hotel.logoUrl,
      descriptionVi: hotel.descriptionVi, descriptionEn: hotel.descriptionEn, mapZoom: hotel.mapZoom,
      contactFirstName: extra.contactFirstName, contactLastName: extra.contactLastName,
      addressLine2: extra.addressLine2, state: extra.state,
      postalCode: extra.postalCode, printHeaderUrl: extra.printHeaderUrl,
      config: { ...config, currency }, amenities, photos, nearby, // CURR3
      paymentPolicies: payPolicies, cancellationPolicies: cancelPolicies,
      paymentMethods: methods, alerts,
      smartPolicies, channelDeposit: deposit,
      termsVi, termsEn, privacyVi, privacyEn,
      lateCheckOutOffered: lateOffer, lateCheckOutTime: lateTime,
      lateCheckOutFee: lateFee === "" ? 0 : lateFeeType === "fixed" ? roundMoney(parseMoneyInput(lateFee, currency), currency) : Number(lateFee), lateCheckOutFeeType: lateFeeType,
      checkinRules, defaultDirectStatus, autoConfirmOnPayment,
    };
    const { error } = await supabase.from("hotels").update({
      name: hotel.name, code: hotel.code || null, address: hotel.address || null, city: hotel.city || null,
      star_rating: hotel.starRating ?? null,
      timezone: hotel.timezone || "Asia/Ho_Chi_Minh",
      check_in_time: hotel.checkInTime, check_out_time: hotel.checkOutTime,
      latitude: latitudeToSave, longitude: longitudeToSave,
      profile,
    }).eq("id", id);
    setSaving(false);
    if (error) showToast("Lỗi khi lưu: " + error.message, "error");
    else {
      showToast("Đã lưu thông tin khách sạn.", "success");
      // AUDIT1255: ghi nhat ky nguoi + viec (SĐT/gio nhan phong...).
      void writeAuditLog({ hotelId: id, accountId, action: "property_updated", entityType: "hotel", entityId: id,
        summary: `Sửa thông tin khách sạn ${hotel.name} · SĐT ${hotel.phone} · nhận phòng ${hotel.checkInTime} · trả phòng ${hotel.checkOutTime}`,
        details: { name: hotel.name, phone: hotel.phone, email: hotel.email, address: hotel.address, city: hotel.city ?? null, checkInTime: hotel.checkInTime, checkOutTime: hotel.checkOutTime, timezone: hotel.timezone || "Asia/Ho_Chi_Minh" } });
    }
  };

  // Ghi gop vai key profile xuong DB ngay (doc profile hien tai roi gop) —
  // dung cho thao tac luu ngay; khong goi save() ngay sau setState (se luu gia tri cu).
  const saveProfilePatch = async (patch: Record<string, any>) => {
    if (!canEdit) { showToast("Vai của bạn chỉ xem thông tin khách sạn.", "error"); return false; }
    const { data } = await supabase.from("hotels").select("profile").eq("id", id).single();
    if (!data) { showToast("Chưa tải xong thông tin khách sạn — thử lại sau giây lát.", "error"); return false; }
    const next = { ...((data.profile ?? {}) as Record<string, any>), ...patch };
    const { error } = await supabase.from("hotels").update({ profile: next }).eq("id", id);
    if (error) { showToast("Lỗi khi lưu: " + error.message, "error"); return false; }
    void writeAuditLog({ hotelId: id, accountId, action: "property_updated", entityType: "hotel", entityId: id,
      summary: `Sửa thiết lập khách sạn: ${Object.keys(patch).join(", ")}`, details: { keys: Object.keys(patch) } }); // AUDIT1255
    return true;
  };

  // O soan thao: nap noi dung theo ngon ngu dang chon (chi khi doi ngon ngu / tai xong).
  useEffect(() => {
    if (termsRef.current && !loading) termsRef.current.innerHTML = termsLang === "vi" ? termsVi : termsEn;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termsLang, loading]);
  useEffect(() => {
    if (privacyRef.current && !loading) privacyRef.current.innerHTML = privacyLang === "vi" ? privacyVi : privacyEn;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [privacyLang, loading]);

  // ----- SOURCES: cong tac luu ngay; them duoi nhom (OTA moi tu co 2 dong con); doi ten; xoa (chi dong khong mac dinh) -----
  const toggleSource = async (src: ReservationSource) => {
    if (!canEdit) return;
    const next = !src.active;
    const { error } = await supabase.from("reservation_sources").update({ active: next }).eq("id", src.id);
    if (error) { showToast("Lỗi khi đổi trạng thái: " + error.message, "error"); return; }
    setSources((prev) => prev.map((x) => (x.id === src.id ? { ...x, active: next } : x)));
    showToast(next ? `Đã bật nguồn "${src.name}".` : `Đã tắt nguồn "${src.name}".`, "success");
  };

  // Them nguon moi duoi nhom (parentId = id nhom) hoac nguon chinh (parentId null).
  // Them OTA moi thi tu tao luon 2 dong hinh thuc thu tien cho OTA do.
  const addSource = async (parentId: string | null, kind: SourceKind) => {
    if (!canEdit) return;
    const name = addName.trim();
    if (!name) { showToast("Chưa nhập tên nguồn đặt.", "error"); return; }
    const code = slugFromName(name);
    if (!code) { showToast("Tên nguồn phải có ít nhất 1 chữ cái hoặc chữ số.", "error"); return; }
    if (sources.some((x) => x.code === code)) { showToast(`Đã có nguồn với mã "${code}" rồi.`, "error"); return; }
    if (!accountId) { showToast("Chưa tải xong thông tin khách sạn — thử lại sau giây lát.", "error"); return; }
    const { data, error } = await supabase.from("reservation_sources")
      .insert({ hotel_id: id, account_id: accountId, name, code, kind, parent_id: parentId, is_default: false, active: true, is_group: false, sort_order: 900 })
      .select("*").single();
    if (error || !data) { showToast("Lỗi khi thêm nguồn: " + (error?.message ?? "không rõ"), "error"); return; }
    const inserted = data as ReservationSource;
    let payKids: ReservationSource[] = [];
    const parent = sources.find((x) => x.id === parentId);
    if (parent && parent.code === "ota") {
      const payIns = await supabase.from("reservation_sources").insert([
        { hotel_id: id, account_id: accountId, name: PAY_TYPE_NAMES[0], code: code + "-hotel-collect", kind, parent_id: inserted.id, is_default: true, active: true, is_group: false, sort_order: 10 },
        { hotel_id: id, account_id: accountId, name: PAY_TYPE_NAMES[1], code: code + "-channel-collect", kind, parent_id: inserted.id, is_default: true, active: true, is_group: false, sort_order: 20 },
      ]).select("*");
      if (payIns.error) showToast("Đã thêm nguồn nhưng chưa tạo được 2 dòng hình thức thu tiền: " + payIns.error.message, "error");
      else payKids = (payIns.data ?? []) as ReservationSource[];
    }
    setSources((prev) => [...prev, inserted, ...payKids]);
    setAddName("");
    setAddParent(null);
    showToast(`Đã thêm nguồn "${name}".`, "success");
  };

  // Doi ten: chi sua name, code giu nguyen.
  const saveRename = async (src: ReservationSource) => {
    if (!canEdit) return;
    const name = editName.trim();
    if (!name) { showToast("Tên nguồn không được để trống.", "error"); return; }
    const { error } = await supabase.from("reservation_sources").update({ name }).eq("id", src.id);
    if (error) { showToast("Lỗi khi đổi tên: " + error.message, "error"); return; }
    setSources((prev) => prev.map((x) => (x.id === src.id ? { ...x, name } : x)));
    setEditId(null);
    showToast(`Đã đổi tên thành "${name}".`, "success");
  };

  const deleteSource = async () => {
    if (!canEdit) { setDeleteTarget(null); return; }
    const src = deleteTarget;
    setDeleteTarget(null);
    if (!src) return;
    const { error } = await supabase.from("reservation_sources").delete().eq("id", src.id);
    if (error) { showToast("Lỗi khi xoá nguồn: " + error.message, "error"); return; }
    // DB xoa theo dong con nho on delete cascade; day xoa luon o giao dien.
    setSources((prev) => prev.filter((x) => x.id !== src.id && x.parent_id !== src.id));
    showToast(`Đã xoá nguồn "${src.name}".`, "success");
  };

  // ----- POLICIES: dinh dang tien theo tien te KS -----
  const fmtMoney = (n: number) => formatMoneyExact(n, currency); // CURR3-20261218
  const pluralUnit = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

  // Tao doan van Policy Rule tu du lieu co cau truc (giong anh Cloudbeds gui).
  const renderPolicyRule = (p: SmartPolicy) => {
    const g = p.guarantee;
    const gBase =
      g.type === "card_only"
        ? "A credit card is required at the time of booking."
        : g.type === "percent"
          ? `A percentage of the total reservation cost will be charged at the time of booking (${g.percent ?? 0}%).`
          : `A fixed amount (${fmtMoney(g.amount ?? 0)}) will be charged per accommodation, per night at the time of booking.`;
    const gRest = g.type === "percent" && (g.percent ?? 0) >= 100 ? "" : " The remaining balance will be charged 24 hours before your arrival date.";
    const gTax = p.taxesIncluded ? " Taxes and fees are included." : " Taxes and fees are not included.";
    const taxTail = p.taxesIncluded ? " Plus applicable taxes and fees." : " Taxes and fees not included.";
    const c = p.cancellation;
    const cText =
      c.type === "until_arrival"
        ? "This reservation is fully refundable. Cancel for free until the day of arrival at 12:00 AM local time. If you cancel on or after the day of arrival, you will forfeit all previous charges and will not be charged any additional fees." + taxTail
        : c.type === "days_before"
          ? `This reservation is fully refundable. Cancel for free until ${pluralUnit(c.value ?? 0, "day", "days")} before the arrival date at 12:00 AM local time. After the free cancellation window ends, the following fee schedule applies: If you cancel within ${pluralUnit(c.value ?? 0, "day", "days")} of arrival, you will forfeit all previous charges and will not be charged any additional fees.` + taxTail
          : c.type === "hours_before"
            ? `This reservation is fully refundable. Cancel for free until ${pluralUnit(c.value ?? 0, "hour", "hours")} before the arrival date at 12:00 AM local time. After the free cancellation window ends, the following fee schedule applies: If you cancel within ${pluralUnit(c.value ?? 0, "hour", "hours")} of arrival, you will forfeit all previous charges and will not be charged any additional fees.` + taxTail
            : "Refunds will not be issued in the event of a cancellation.";
    const nText = "In the event of a no-show, you will forfeit all previous charges and will not be charged any additional fees." + taxTail;
    return (
      <div className="space-y-2 text-[13px] leading-relaxed text-ink">
        <p><b>Guarantee</b> {gBase}{gRest}{gTax}</p>
        <p><b>Cancellation</b> {cText}</p>
        <p><b>No-show</b> {nText}</p>
      </div>
    );
  };

  // ----- POLICIES: form them/sua chinh sach -----
  const openNewPolForm = () => {
    if (!canEdit) return;
    minus.reset(); // NOMINUS2: form nap gia tri mac dinh, bo gia tri da thu dau tru
    setEditingPolId(null);
    setPolName("");
    setPolGuaranteeType("card_only");
    setPolGuaranteePercent("50");
    setPolGuaranteeAmount("500");
    setPolTaxesIncluded(true);
    setPolCancelType("until_arrival");
    setPolCancelValue("10");
    setShowPolForm(true);
  };
  const openEditPolForm = (p: SmartPolicy) => {
    if (!canEdit) return;
    minus.reset(); // NOMINUS2: form nap lai gia tri da luu
    setEditingPolId(p.id);
    setPolName(p.name);
    setPolGuaranteeType(p.guarantee.type);
    setPolGuaranteePercent(String(p.guarantee.percent ?? 50));
    setPolGuaranteeAmount(String(p.guarantee.amount ?? 500));
    setPolTaxesIncluded(p.taxesIncluded);
    setPolCancelType(p.cancellation.type);
    setPolCancelValue(String(p.cancellation.value ?? 10));
    setShowPolForm(true);
  };
  const savePolForm = async () => {
    if (!canEdit) return;
    const name = polName.trim();
    if (!name) { showToast("Chưa nhập tên chính sách.", "error"); return; }
    if (minus.minusAttempt || (polGuaranteeType === "percent" && isNegativeMoneyText(polGuaranteePercent)) || (polGuaranteeType === "fixed" && isNegativeMoneyText(polGuaranteeAmount))) { showToast(NEGATIVE_MONEY_ERROR, "error"); return; }
    const pct = Number(polGuaranteePercent);
    const amt = roundMoney(parseMoneyInput(polGuaranteeAmount, currency), currency);
    const val = Number(polCancelValue);
    if (polGuaranteeType === "percent" && !(pct > 0 && pct <= 100)) { showToast("Phần trăm thu trước phải từ 1 đến 100.", "error"); return; }
    if (polGuaranteeType === "fixed" && !(amt > 0)) { showToast("Số tiền cố định phải lớn hơn 0.", "error"); return; }
    if ((polCancelType === "days_before" || polCancelType === "hours_before") && !(val >= 1 && Math.floor(val) === val)) { showToast("Số ngày/giờ miễn phí huỷ phải là số nguyên từ 1 trở lên.", "error"); return; }
    const built: SmartPolicy = {
      id: editingPolId ?? ("pol-" + Math.random().toString(36).slice(2, 10)),
      name,
      isDefault: editingPolId ? (smartPolicies.find((x) => x.id === editingPolId)?.isDefault ?? false) : false,
      guarantee: polGuaranteeType === "card_only" ? { type: "card_only" } : polGuaranteeType === "percent" ? { type: "percent", percent: pct } : { type: "fixed", amount: amt },
      taxesIncluded: polTaxesIncluded,
      cancellation: polCancelType === "until_arrival" ? { type: "until_arrival" } : polCancelType === "non_refundable" ? { type: "non_refundable" } : { type: polCancelType, value: val },
      noShowForfeit: true,
    };
    const next = editingPolId ? smartPolicies.map((x) => (x.id === editingPolId ? built : x)) : [...smartPolicies, built];
    const ok = await saveProfilePatch({ smartPolicies: next });
    if (!ok) return;
    setSmartPolicies(next);
    setShowPolForm(false);
    setEditingPolId(null);
    showToast(editingPolId ? `Đã lưu chính sách "${name}".` : `Đã thêm chính sách "${name}".`, "success");
  };
  const setPolDefault = async (p: SmartPolicy) => {
    if (!canEdit) return;
    const next = smartPolicies.map((x) => ({ ...x, isDefault: x.id === p.id }));
    const ok = await saveProfilePatch({ smartPolicies: next });
    if (!ok) return;
    setSmartPolicies(next);
    showToast(`"${p.name}" đã là chính sách mặc định.`, "success");
  };
  const deletePolicy = async () => {
    if (!canEdit) return;
    const p = deletePolTarget;
    setDeletePolTarget(null);
    if (!p || p.isDefault) return;
    const next = smartPolicies.filter((x) => x.id !== p.id);
    const ok = await saveProfilePatch({ smartPolicies: next });
    if (!ok) return;
    setSmartPolicies(next);
    showToast(`Đã xoá chính sách "${p.name}".`, "success");
  };
  const toggleCheckinRule = async (key: keyof CheckinRules) => {
    if (!canEdit) return;
    const next = { ...checkinRules, [key]: !checkinRules[key] };
    const ok = await saveProfilePatch({ checkinRules: next });
    if (!ok) return;
    setCheckinRules(next);
  };

  // ----- POLICIES: thanh cong cu o soan thao (B/I/U/danh sach/link) -----
  const syncEditorState = (which: "terms" | "privacy") => {
    if (!canEdit) return;
    const ref = which === "terms" ? termsRef : privacyRef;
    const html = ref.current?.innerHTML ?? "";
    if (which === "terms") { if (termsLang === "vi") setTermsVi(html); else setTermsEn(html); }
    else if (privacyLang === "vi") setPrivacyVi(html); else setPrivacyEn(html);
  };
  const edToolbar = (which: "terms" | "privacy") => {
    const btn = (label: React.ReactNode, title: string, onClick: () => void) => (
      <button
        disabled={!canEdit}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { if (!canEdit) return; onClick(); syncEditorState(which); }}
        title={title}
        className="flex h-8 min-w-8 items-center justify-center rounded px-1.5 text-sm text-ink transition hover:bg-primary-soft"
      >
        {label}
      </button>
    );
    return (
      <div className="flex flex-wrap items-center gap-0.5 rounded-t-lg border border-b-0 border-line bg-surface px-1 py-1">
        {btn(<b>B</b>, "In đậm", () => document.execCommand("bold", false))}
        {btn(<i>I</i>, "In nghiêng", () => document.execCommand("italic", false))}
        {btn(<u>U</u>, "Gạch chân", () => document.execCommand("underline", false))}
        {btn(<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>, "Danh sách chấm", () => document.execCommand("insertUnorderedList", false))}
        {btn(<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><text x="1" y="9" fontSize="8">1</text><text x="1" y="15" fontSize="8">2</text><text x="1" y="21" fontSize="8">3</text><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /></svg>, "Danh sách số", () => document.execCommand("insertOrderedList", false))}
        {btn(<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>, "Chèn link", () => {
          const sel = window.getSelection();
          savedRangeRef.current = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
          setLinkUrl("");
          setLinkFor(which);
        })}
      </div>
    );
  };
  const insertLink = () => {
    if (!canEdit) return;
    const url = linkUrl.trim();
    if (!url) { showToast("Chưa nhập link.", "error"); return; }
    const ref = linkFor === "terms" ? termsRef : privacyRef;
    ref.current?.focus();
    const range = savedRangeRef.current;
    if (range) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    document.execCommand("createLink", false, url);
    if (linkFor) syncEditorState(linkFor);
    setLinkFor(null);
    setLinkUrl("");
  };

  const tabBtn = (active: boolean) =>
    active
      ? "border-b-2 border-primary px-4 py-2.5 text-sm font-semibold text-primary"
      : "border-b-2 border-transparent px-4 py-2.5 text-sm text-muted hover:text-ink";

  // ----- AMENITIES: nhom hien theo tim kiem + loc chi-hien-da-chon -----
  // Nhom nao khong con muc khop thi an; dang tim kiem thi nhom co muc khop tu mo.
  const amenSearching = amenSearch.trim() !== "";
  const amenSearchKey = normSearch(amenSearch);
  const amenShownGroups = AMENITY_GROUPS.map((g) => ({
    group: g,
    items: g.items.filter((it) => {
      if (amenSelectedOnly && !amenities.includes(it.id)) return false;
      if (amenSearching && !normSearch(it.name).includes(amenSearchKey)) return false;
      return true;
    }),
  })).filter((x) => x.items.length > 0);

  // Select chi hien gia tri da luu neu no khong nam trong danh sach co san.
  // Loc trung: luc trang vua mo, gia tri chua tai xong nen "Vietnam" de
  // bi ghep 2 lan (1 o dau + 1 san trong danh sach) gay loi key trung.
  const countryOptions = COUNTRIES.includes(hotel.country ?? "")
    ? COUNTRIES
    : [hotel.country ?? "Vietnam", ...COUNTRIES].filter((c, i, a) => a.indexOf(c) === i);
  const stateOptions = PROVINCES63.includes(extra.state)
    ? PROVINCES63
    : [extra.state, ...PROVINCES63].filter((c, i, a) => a.indexOf(c) === i);

  // ----- SOURCES: sap xep theo sort_order; con cua nhom lay theo parent_id -----
  const bySort = (a: ReservationSource, b: ReservationSource) =>
    (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name);
  const primaryRows = sources.filter((x) => x.kind === "primary" && !x.parent_id).sort(bySort);
  const thirdGroups = sources.filter((x) => x.kind === "third_party" && x.is_group).sort(bySort);
  const thirdStandalone = sources.filter((x) => x.kind === "third_party" && !x.is_group && !x.parent_id).sort(bySort);
  const childrenOf = (pid: string) => sources.filter((x) => x.parent_id === pid).sort(bySort);

  // Cong tac Bật/Tắt kieu trang Channels (bam la luu ngay).
  const switchBtn = (src: ReservationSource) => (
    <button disabled={!canEdit}
      role="switch"
      aria-checked={src.active}
      aria-label={`Bật/tắt nguồn ${src.name}`}
      onClick={() => toggleSource(src)}
      className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition ${src.active ? "bg-primary" : "bg-line"}`}
    >
      <span className={`block h-5 w-5 rounded-full bg-surface transition ${src.active ? "translate-x-5" : ""}`} />
    </button>
  );
  const pencilBtn = (src: ReservationSource) => (
    <button disabled={!canEdit}
      onClick={() => { setEditId(src.id); setEditName(src.name); }}
      className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-primary-soft hover:text-ink"
      title="Đổi tên"
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
      </svg>
    </button>
  );
  const deleteBtn = (src: ReservationSource) => (
    <button disabled={!canEdit}
      onClick={() => setDeleteTarget(src)}
      className="flex h-7 w-7 items-center justify-center rounded-lg text-danger transition hover:bg-danger-soft"
      title="Xoá nguồn"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="m9 9 6 6M15 9l-6 6" />
      </svg>
    </button>
  );

  // 1 dong nguon: depth 0 = goc, 1 = con cua nhom, 2 = hinh thuc thu tien (khong cong tac, chi but chi).
  const renderSourceRow = (src: ReservationSource, depth: number) => {
    const isPayType = depth === 2;
    const editing = editId === src.id;
    return (
      <div key={src.id} className={`flex items-center gap-3 bg-surface px-4 py-3 ${depth === 1 ? "pl-10" : depth === 2 ? "pl-16" : ""}`}>
        {isPayType ? <span className="w-11 shrink-0" /> : switchBtn(src)}
        {editing ? (
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <input disabled={!canEdit}
              className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-primary"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") saveRename(src); }}
            />
            <button disabled={!canEdit} onClick={() => saveRename(src)} className="cb-btn-primary shrink-0 px-3 py-1.5 text-xs">Lưu</button>
            <button disabled={!canEdit} onClick={() => setEditId(null)} className="shrink-0 px-2 py-1.5 text-xs font-medium text-muted hover:text-ink">Huỷ</button>
          </span>
        ) : (
          <span className="min-w-0 flex-1 text-sm text-ink">
            {depth > 0 && <span className="text-muted">› </span>}
            <span className={src.is_group ? "font-bold" : ""}>{src.name}</span>
            {src.is_default && !src.is_group && (
              <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">Mặc định</span>
            )}
          </span>
        )}
        {!editing && (
          <span className="flex w-16 shrink-0 items-center justify-end gap-1">
            {!src.is_group && pencilBtn(src)}
            {!src.is_default && !isPayType && deleteBtn(src)}
          </span>
        )}
      </div>
    );
  };

  // 1 dong nhom ben thu ba: in dam + cong tac + link them moi duoi nhom do.
  const renderGroupRow = (g: ReservationSource) => (
    <div key={g.id} className="flex items-center gap-3 bg-surface px-4 py-3">
      {switchBtn(g)}
      <span className="min-w-0 flex-1 text-sm text-ink">
        <span className="font-bold">{g.name}</span>
        <button disabled={!canEdit}
          onClick={() => { setAddParent(addParent === g.id ? null : g.id); setAddName(""); }}
          className="ml-2 text-xs font-semibold text-primary hover:underline"
        >
          + Thêm {GROUP_ADD_LABEL[g.code] ?? "mới"}
        </button>
      </span>
      <span className="w-16 shrink-0" />
    </div>
  );

  // Form them nguon moi: duoi tieu de nguon chinh hoac duoi 1 nhom ben thu ba.
  const renderAddForm = (parentId: string | null, kind: SourceKind) => (
    <div key={parentId ?? "primary-add"} className="flex flex-wrap items-center gap-2 bg-surface px-4 py-3">
      <input disabled={!canEdit}
        className="min-w-56 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary"
        value={addName}
        placeholder="Tên nguồn mới, VD: Đại lý Du lịch Sài Gòn"
        onChange={(e) => setAddName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") addSource(parentId, kind); }}
      />
      <button disabled={!canEdit} onClick={() => addSource(parentId, kind)} className="cb-btn-primary px-4 py-2 text-sm">Thêm</button>
      <button disabled={!canEdit} onClick={() => { setAddParent(null); setAddName(""); }} className="px-3 py-2 text-sm font-medium text-muted hover:text-ink">Huỷ</button>
    </div>
  );

  // Danh sach dong ben thu ba theo cay: nhom -> con -> hinh thuc thu tien, roi dong tu them.
  const thirdRows: React.ReactNode[] = [];
  thirdGroups.forEach((g) => {
    thirdRows.push(renderGroupRow(g));
    if (addParent === g.id) thirdRows.push(renderAddForm(g.id, "third_party"));
    childrenOf(g.id).forEach((c) => {
      thirdRows.push(renderSourceRow(c, 1));
      childrenOf(c.id).forEach((p) => thirdRows.push(renderSourceRow(p, 2)));
    });
  });
  thirdStandalone.forEach((s) => thirdRows.push(renderSourceRow(s, 0)));

  return (
    <div>
      <Link href="/hotels" className="text-sm font-medium text-primary hover:underline">
        ← Tất cả khách sạn
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-ink">{hotel.name}</h1>
        {hotel.code && (
          <span className="rounded-md bg-primary-soft px-2 py-0.5 text-xs font-semibold text-muted">{hotel.code}</span>
        )}
        {hotel.starRating && <span className="text-amber-500">{"★".repeat(hotel.starRating)}</span>}
      </div>
      <p className="mt-1 text-sm text-muted">
        Trang quản lí riêng của khách sạn này — không ảnh hưởng khách sạn khác.
      </p>
      {loading && <p className="mt-3 text-sm text-muted">Đang tải dữ liệu từ Supabase...</p>}
      {dbError && <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Lỗi cơ sở dữ liệu: {dbError}</p>}

      {/* ===== 4 tab kieu Cloudbeds (dot 2 lam lai tab Sources dang cay) ===== */}
      <div className="mt-5 flex flex-wrap border-b border-line">
        <button className={tabBtn(tab === "details")} disabled={minus.minusAttempt && tab !== "details"} onClick={() => setTab("details")}>Details</button>
        <button className={tabBtn(tab === "amenities")} disabled={minus.minusAttempt && tab !== "amenities"} onClick={() => setTab("amenities")}>Amenities</button>
        <button className={tabBtn(tab === "sources")} disabled={minus.minusAttempt && tab !== "sources"} onClick={() => setTab("sources")}>Sources</button>
        <button className={tabBtn(tab === "policies")} disabled={minus.minusAttempt && tab !== "policies"} onClick={() => setTab("policies")}>Policies</button>
      </div>

      {/* ----- TAB DETAILS ----- */}
      <div className={tab === "details" ? "" : "hidden"}>
        {/* The thong tin lien he */}
        <div className="cb-card mt-5 p-5">
          <CardTitle>Property contact info</CardTitle>
          <div className="mt-4">
            <BoxField label="Property type">
              <select disabled={!canEdit} className={`${boxInputCls} cursor-pointer`} value={hotel.businessType ?? "Hotel"} onChange={(e) => setHotel({ ...hotel, businessType: e.target.value })}>
                {["Hotel", "Apartment", "Resort", "Homestay", "Villa"].map((t) => (<option key={t}>{t}</option>))}
              </select>
            </BoxField>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <BoxField label="Property name" required>
              <input disabled={!canEdit} className={boxInputCls} value={hotel.name} placeholder="VD: CityHouse NEST MK Quarter" onChange={(e) => setHotel({ ...hotel, name: e.target.value })} />
            </BoxField>
            <BoxField label="Property phone" required>
              <input disabled={!canEdit} className={boxInputCls} value={hotel.phone} placeholder="VD: 0901234567" onChange={(e) => setHotel({ ...hotel, phone: e.target.value })} />
            </BoxField>
            <BoxField label="Property email" required>
              <input disabled={!canEdit} className={boxInputCls} value={hotel.email} placeholder="VD: lien-he@khachsan.com" onChange={(e) => setHotel({ ...hotel, email: e.target.value })} />
            </BoxField>
            <BoxField label="Website">
              <input disabled={!canEdit} className={boxInputCls} value={hotel.websiteUrl ?? ""} placeholder="https://..." maxLength={100} onChange={(e) => setHotel({ ...hotel, websiteUrl: e.target.value })} />
            </BoxField>
            <BoxField label="Múi giờ khách sạn" required>
              <select disabled={!canEdit} className={`${boxInputCls} cursor-pointer`} value={hotel.timezone ?? "Asia/Ho_Chi_Minh"} onChange={(e) => setHotel({ ...hotel, timezone: e.target.value })}>
                {TIMEZONE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l} — {v}</option>)}
                {hotel.timezone && !TIMEZONE_OPTIONS.some(([v]) => v === hotel.timezone) && <option value={hotel.timezone}>{hotel.timezone}</option>}
              </select>
            </BoxField>
          </div>

          <p className="mb-2 mt-5 text-sm font-bold text-ink">Contact person</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <BoxField label="First Name">
              <input disabled={!canEdit} className={boxInputCls} value={extra.contactFirstName} onChange={(e) => setExtra({ ...extra, contactFirstName: e.target.value })} />
            </BoxField>
            <BoxField label="Last Name">
              <input disabled={!canEdit} className={boxInputCls} value={extra.contactLastName} onChange={(e) => setExtra({ ...extra, contactLastName: e.target.value })} />
            </BoxField>
          </div>

          <div className="mb-2 mt-5 flex items-center justify-between">
            <p className="text-sm font-bold text-ink">Property description</p>
            <select disabled={!canEdit}
              className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink outline-none hover:border-primary focus:border-primary"
              value={descLang}
              onChange={(e) => setDescLang(e.target.value as "vi" | "en")}
            >
              <option value="vi">Tiếng Việt</option>
              <option value="en">English</option>
            </select>
          </div>
          <BoxField label={descLang === "vi" ? `Mô tả (Tiếng Việt) — ${(hotel.descriptionVi ?? "").length}/3000 ký tự` : `Description (English) — ${(hotel.descriptionEn ?? "").length}/3000 ký tự`}>
            <textarea disabled={!canEdit}
              className={`${boxInputCls} resize-y`}
              rows={6}
              maxLength={3000}
              value={descLang === "vi" ? hotel.descriptionVi ?? "" : hotel.descriptionEn ?? ""}
              onChange={(e) => setHotel(descLang === "vi" ? { ...hotel, descriptionVi: e.target.value } : { ...hotel, descriptionEn: e.target.value })}
            />
          </BoxField>
        </div>

        {/* The dia chi + ban do */}
        <div className="cb-card mt-5 p-5">
          <CardTitle>Property address</CardTitle>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <BoxField label="Country">
              <select disabled={!canEdit} className={`${boxInputCls} cursor-pointer`} value={hotel.country ?? "Vietnam"} onChange={(e) => setHotel((prev) => ({ ...prev, country: e.target.value }))}>
                {countryOptions.map((c) => (<option key={c}>{c}</option>))}
              </select>
            </BoxField>
            <div className="relative">
              <BoxField label="Street Address" required>
                <input disabled={!canEdit}
                  className={boxInputCls}
                  value={hotel.address}
                  placeholder="VD: 4 Hồ Hảo Hớn"
                  autoComplete="off"
                  spellCheck={false}
                  role="combobox"
                  aria-expanded={suggestionsOpen}
                  aria-controls="address-suggestions"
                  aria-activedescendant={activeSuggestion >= 0 ? "address-suggestion-" + activeSuggestion : undefined}
                  onChange={(e) => {
                    addressTypingRef.current = true;
                    setHotel((prev) => ({ ...prev, address: e.target.value }));
                    queueAddressSuggestions(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown" && addressSuggestions.length > 0) {
                      e.preventDefault();
                      setSuggestionsOpen(true);
                      setActiveSuggestion((cur) => Math.min(cur + 1, addressSuggestions.length - 1));
                    } else if (e.key === "ArrowUp" && addressSuggestions.length > 0) {
                      e.preventDefault();
                      setActiveSuggestion((cur) => Math.max(cur - 1, 0));
                    } else if (e.key === "Enter" && suggestionsOpen && activeSuggestion >= 0 && addressSuggestions[activeSuggestion]) {
                      e.preventDefault();
                      pickAddressSuggestion(addressSuggestions[activeSuggestion]);
                    } else if (e.key === "Escape") {
                      closeSuggestions();
                    }
                  }}
                  onBlur={() => {
                    const wasTyping = addressTypingRef.current;
                    addressTypingRef.current = false;
                    closeSuggestions();
                    if (wasTyping) scheduleGeocode(0);
                  }}
                />
              </BoxField>
              {suggestionsOpen && (
                <div id="address-suggestions" role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-line bg-surface shadow-lg">
                  {suggestionsLoading && addressSuggestions.length === 0 ? (
                    <p className="px-3 py-2 text-sm text-muted">Đang tìm gợi ý địa chỉ...</p>
                  ) : addressSuggestions.length === 0 ? (
                    <p className="px-3 py-2 text-sm text-muted">Chưa có gợi ý cho địa chỉ này — gõ tiếp hoặc nhập tay rồi kéo ghim.</p>
                  ) : addressSuggestions.map((suggestion, i) => (
                    <button disabled={!canEdit}
                      key={suggestion.id}
                      id={"address-suggestion-" + i}
                      type="button"
                      role="option"
                      aria-selected={i === activeSuggestion}
                      className={`block w-full px-3 py-2 text-left text-sm text-ink transition hover:bg-primary-soft ${i === activeSuggestion ? "bg-primary-soft" : ""}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActiveSuggestion(i)}
                      onClick={() => pickAddressSuggestion(suggestion)}
                    >
                      {suggestion.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <BoxField label="Apt, suite, floor etc.">
              <input disabled={!canEdit} className={boxInputCls} value={extra.addressLine2} placeholder="VD: Căn 201, tầng 2" onChange={(e) => setExtra({ ...extra, addressLine2: e.target.value })} />
            </BoxField>
            <BoxField label="City" required>
              <input disabled={!canEdit} className={boxInputCls} value={hotel.city ?? ""} placeholder="VD: Thành phố Hồ Chí Minh" onChange={(e) => setHotel((prev) => ({ ...prev, city: e.target.value }))} onBlur={() => scheduleGeocode(0)} />
            </BoxField>
            <BoxField label="State / Province">
              <select disabled={!canEdit} className={`${boxInputCls} cursor-pointer`} value={extra.state} onChange={(e) => setExtra((prev) => ({ ...prev, state: e.target.value }))}>
                <option value="">Select...</option>
                {stateOptions.filter((s) => s !== "").map((s) => (<option key={s}>{s}</option>))}
              </select>
            </BoxField>
            <BoxField label="Postal / ZIP Code">
              <input disabled={!canEdit} className={boxInputCls} value={extra.postalCode} placeholder="VD: 700000" onChange={(e) => setExtra((prev) => ({ ...prev, postalCode: e.target.value }))} onBlur={() => scheduleGeocode(0)} />
            </BoxField>
          </div>

          {/* Ban do Leaflet: ghim xanh keo duoc de doi toa do. */}
          <div ref={mapDivRef} className="mt-4 h-[300px] w-full overflow-hidden rounded-lg border border-line" />
          <p className="mt-2 text-[13px] text-muted" aria-live="polite">
            {geocoding
              ? "Đang tìm vị trí của địa chỉ trên bản đồ..."
              : "Gõ địa chỉ rồi chọn một gợi ý, ghim xanh sẽ nhảy tới đúng vị trí. Nếu chưa đúng, kéo ghim tới đúng vị trí để cập nhật tọa độ."}
          </p>
        </div>

        {/* The anh khach san */}
        <div className="cb-card mt-5 p-5">
          <CardTitle>Property photos</CardTitle>
          <p className="mt-1 text-sm text-muted">
            Ảnh chỉ hiện trên trang đặt phòng (Booking Engine). Nên tải lên nhiều ảnh chất lượng cao để khách dễ đặt phòng hơn. Bạn có thể sắp xếp lại thứ tự ảnh trong photo manager — bấm vào dấu + để mở.
          </p>
          <p className="mt-2 text-[13px] text-muted">Recommended minimum size: 700px x 480px</p>
          <div className="mt-4 flex flex-wrap gap-3">
            {photos.map((ph, i) => (
              <div key={ph.id} className="relative h-24 w-24">
                <button disabled={!canEdit}
                  onClick={() => { if (i > 0) setPhotos((p) => [ph, ...p.filter((x) => x.id !== ph.id)]); }}
                  className="block h-full w-full overflow-hidden rounded-lg border border-line transition hover:border-primary"
                  title={i === 0 ? "Ảnh bìa" : "Bấm để đặt làm ảnh bìa"}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={ph.url} alt={ph.caption || "Ảnh khách sạn"} className="h-full w-full object-cover" />
                </button>
                {i === 0 && (
                  <span className="absolute left-1 top-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-white">
                    Ảnh bìa
                  </span>
                )}
                <button disabled={!canEdit}
                  onClick={() => setPhotos((p) => p.filter((x) => x.id !== ph.id))}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-surface text-xs text-danger shadow transition hover:bg-danger hover:text-white"
                  title="Xoá ảnh"
                >
                  ✕
                </button>
              </div>
            ))}
            <button disabled={!canEdit}
              onClick={() => setShowAddPhoto(true)}
              className="flex h-24 w-24 items-center justify-center rounded-lg border-2 border-dashed border-line text-2xl text-primary transition hover:border-primary"
              title="Thêm ảnh"
            >
              +
            </button>
          </div>
          {showAddPhoto && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div className="min-w-56 flex-1">
                <BoxField label="Link ảnh">
                  <input disabled={!canEdit} className={boxInputCls} placeholder="Link ảnh, VD: https://..." value={newPhotoUrl} onChange={(e) => setNewPhotoUrl(e.target.value)} />
                </BoxField>
              </div>
              <button disabled={!canEdit}
                onClick={() => {
                  if (!newPhotoUrl.trim().startsWith("http")) { showToast("Link ảnh phải bắt đầu bằng http:// hoặc https://", "error"); return; }
                  setPhotos((p) => [...p, { id: `photo-${Date.now()}`, url: newPhotoUrl.trim(), caption: "" }]);
                  setNewPhotoUrl("");
                  setShowAddPhoto(false);
                }}
                className="cb-btn-primary px-4 py-2 text-sm"
              >
                + Thêm ảnh
              </button>
              <button disabled={!canEdit} onClick={() => { setShowAddPhoto(false); setNewPhotoUrl(""); }} className="px-3 py-2 text-sm font-medium text-muted hover:text-ink">
                Huỷ
              </button>
            </div>
          )}
          {photos.length === 0 && !showAddPhoto && (
            <p className="mt-3 text-sm text-muted">Chưa có ảnh nào — bấm dấu + để thêm ảnh đầu tiên.</p>
          )}
        </div>

        {/* Print header — the rieng nhu Cloudbeds */}
        <div className="cb-card mt-5 p-5">
          <CardTitle>Print header</CardTitle>
          <p className="mt-1 text-sm text-muted">
            Header này hiện trên các trang in (Tổng quan, Buồng phòng và Folio) và trong email Pay by Link.
          </p>
          <p className="mt-2 text-[13px] text-muted">Recommended minimum size: 600px x 80px</p>
          <div className="mt-4 max-w-xl">
            {extra.printHeaderUrl ? (
              <div>
                <div className="overflow-hidden rounded-lg border border-line bg-surface">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={extra.printHeaderUrl} alt="Print header" className="h-20 w-full object-contain" />
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <button disabled={!canEdit} onClick={() => setShowPrintHeaderForm(true)} className="text-xs font-medium text-primary hover:underline">
                    Đổi ảnh
                  </button>
                  <button disabled={!canEdit} onClick={() => setExtra({ ...extra, printHeaderUrl: "" })} className="text-xs font-medium text-danger hover:underline">
                    Xoá ảnh
                  </button>
                </div>
              </div>
            ) : (
              <button disabled={!canEdit}
                onClick={() => setShowPrintHeaderForm(true)}
                className="flex h-20 w-full items-center justify-center rounded-lg border-2 border-dashed border-line text-muted transition hover:border-primary hover:text-primary"
                title="Thêm ảnh Print header"
              >
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 16V4m0 0 4 4m-4-4L8 8" />
                  <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
                </svg>
              </button>
            )}
            {showPrintHeaderForm && (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <div className="min-w-56 flex-1">
                  <BoxField label="Link ảnh Print header">
                    <input disabled={!canEdit}
                      className={boxInputCls}
                      value={extra.printHeaderUrl}
                      placeholder="Dán link ảnh (https://...)"
                      onChange={(e) => setExtra({ ...extra, printHeaderUrl: e.target.value })}
                    />
                  </BoxField>
                </div>
                <button disabled={!canEdit}
                  onClick={() => {
                    if (extra.printHeaderUrl && !extra.printHeaderUrl.trim().startsWith("http")) { showToast("Link ảnh phải bắt đầu bằng http:// hoặc https://", "error"); return; }
                    setShowPrintHeaderForm(false);
                  }}
                  className="cb-btn-primary px-4 py-2 text-sm"
                >
                  Xong
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Luu: 1 nut cuoi trang, ghi ca hotels + profile */}
        <div className="mt-5 flex items-center gap-3 border-t border-[var(--nui-bg)] pt-4">
          <button onClick={save} disabled={!canEdit || (saving || loading || minus.minusAttempt)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-60">
            {saving ? "Đang lưu..." : "Lưu"}
          </button>
          <span className="text-sm text-muted">Lưu ghi cả thông tin khách sạn + hồ sơ — phần chưa sửa không bị mất.</span>
        </div>
      </div>

      {/* ----- TAB AMENITIES ----- */}
      <div className={tab === "amenities" ? "" : "hidden"}>
        {/* Search + nut loc chi-hien-da-chon, kieu Cloudbeds */}
        <div className="mt-5 flex items-center gap-2">
          <div className="relative w-64 max-w-full">
            <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              className="w-full rounded-full border border-line bg-surface py-2 pl-9 pr-8 text-sm text-ink outline-none transition hover:border-primary focus:border-primary"
              placeholder="Tìm tiện ích..."
              value={amenSearch}
              onChange={(e) => setAmenSearch(e.target.value)}
            />
            {amenSearch && (
              <button
                onClick={() => setAmenSearch("")}
                className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-muted transition hover:bg-primary-soft hover:text-ink"
                title="Xoá tìm kiếm"
              >
                ✕
              </button>
            )}
          </div>
          <button
            onClick={() => setAmenSelectedOnly((v) => !v)}
            aria-pressed={amenSelectedOnly}
            title={amenSelectedOnly ? "Đang chỉ hiện tiện ích đã chọn — bấm để hiện tất cả" : "Chỉ hiện tiện ích đã chọn"}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
              amenSelectedOnly
                ? "border-primary bg-primary text-white"
                : "border-line bg-surface text-ink hover:border-primary"
            }`}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="21" x2="14" y1="4" y2="4" />
              <line x1="10" x2="3" y1="4" y2="4" />
              <line x1="21" x2="12" y1="12" y2="12" />
              <line x1="8" x2="3" y1="12" y2="12" />
              <line x1="21" x2="16" y1="20" y2="20" />
              <line x1="12" x2="3" y1="20" y2="20" />
              <line x1="14" x2="14" y1="2" y2="6" />
              <line x1="8" x2="8" y1="10" y2="14" />
              <line x1="16" x2="16" y1="18" y2="22" />
            </svg>
          </button>
        </div>

        {amenShownGroups.length === 0 ? (
          <div className="cb-card mt-4 p-5 py-12 text-center text-sm text-muted">
            {amenSelectedOnly && !amenSearching
              ? "Chưa chọn tiện ích nào — tắt nút lọc để xem tất cả."
              : "Không tìm thấy tiện ích nào khớp."}
          </div>
        ) : (
          amenShownGroups.map(({ group: g, items }) => {
            const selectedCount = g.items.filter((it) => amenities.includes(it.id)).length;
            const open = amenSearching ? true : !!openGroups[g.id];
            return (
              <div key={g.id} className="cb-card mt-4 overflow-hidden">
                <button
                  onClick={() => setOpenGroups((prev) => ({ ...prev, [g.id]: !prev[g.id] }))}
                  className="flex w-full items-center gap-2 px-4 py-3.5 text-left transition hover:bg-primary-soft"
                >
                  <span className="text-ink">{GROUP_ICONS[g.id] ?? null}</span>
                  <span className="flex-1 text-sm font-bold text-ink">{g.name}</span>
                  <span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">
                    {selectedCount} / {g.items.length}
                  </span>
                  <svg
                    className={`text-muted transition-transform ${open ? "rotate-180" : ""}`}
                    width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
                {open && (
                  <div className="divide-y divide-line border-t border-line">
                    {items.map((it) => {
                      const on = amenities.includes(it.id);
                      return (
                        <label
                          key={it.id}
                          className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm text-ink transition hover:bg-primary-soft"
                        >
                          <input disabled={!canEdit}
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setAmenities((prev) =>
                                prev.includes(it.id) ? prev.filter((x) => x !== it.id) : [...prev, it.id]
                              )
                            }
                            className="peer sr-only"
                          />
                          <span
                            className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border transition peer-focus-visible:ring-2 peer-focus-visible:ring-primary ${
                              on ? "border-primary bg-primary text-white" : "border-line bg-surface"
                            }`}
                          >
                            {on && (
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M20 6 9 17l-5-5" />
                              </svg>
                            )}
                          </span>
                          <span>{it.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Luu: rieng tab nay, ghi profile.amenities nhu trang cu */}
        <div className="mt-5 flex items-center gap-3 border-t border-[var(--nui-bg)] pt-4">
          <button onClick={save} disabled={!canEdit || (saving || loading || minus.minusAttempt)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-60">
            {saving ? "Đang lưu..." : "Lưu"}
          </button>
          <span className="text-sm text-muted">Lưu ghi cả thông tin khách sạn + hồ sơ — phần chưa sửa không bị mất.</span>
        </div>
      </div>

      {/* ----- TAB SOURCES ----- */}
      <div className={tab === "sources" ? "" : "hidden"}>
        <div className="cb-card mt-5 p-5">
          <CardTitle>Reservation Sources</CardTitle>
          <p className="mt-1 text-sm text-muted">Bấm công tắc là lưu ngay, không cần bấm Lưu.</p>
          <div className="mt-3 flex border-b border-line">
            <button className={tabBtn(srcTab === "primary")} onClick={() => setSrcTab("primary")}>Nguồn chính</button>
            <button className={tabBtn(srcTab === "third_party")} onClick={() => setSrcTab("third_party")}>Nguồn bên thứ ba</button>
          </div>
          {sourcesLoading ? (
            <p className="mt-4 text-sm text-muted">Đang tải danh sách nguồn đặt...</p>
          ) : srcTab === "primary" ? (
            <>
              <p className="mt-3 text-sm text-muted">
                Nhập hoặc sửa nguồn chính bên dưới. Nguồn chính dùng để tạo đơn đặt trực tiếp trong hệ thống.
              </p>
              <p className="mt-4 text-sm font-bold text-ink">Thêm / sửa nguồn chính</p>
              <div className="mt-2 overflow-hidden rounded-lg border border-line">
                <div className="flex items-center gap-3 border-b border-line bg-primary-soft px-4 py-2.5">
                  <span className="w-11 shrink-0 text-xs font-bold text-muted">BẬT/TẮT</span>
                  <span className="min-w-0 flex-1 text-xs font-bold text-ink">
                    NGUỒN CHÍNH
                    <button disabled={!canEdit}
                      onClick={() => { setAddParent(addParent === "primary" ? null : "primary"); setAddName(""); }}
                      className="ml-2 text-xs font-semibold normal-case text-primary hover:underline"
                    >
                      + Thêm nguồn
                    </button>
                  </span>
                  <span className="w-16 shrink-0" />
                </div>
                <div className="divide-y divide-line">
                  {addParent === "primary" && renderAddForm(null, "primary")}
                  {primaryRows.map((s) => renderSourceRow(s, 0))}
                  {primaryRows.length === 0 && (
                    <p className="bg-surface px-4 py-3 text-sm text-muted">Chưa có nguồn nào trong nhóm này.</p>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              <p className="mt-3 text-sm text-muted">
                Nhập hoặc sửa nguồn bên thứ ba bên dưới. Nguồn bên thứ ba dùng để tạo đơn bên thứ ba. Lưu ý: chỉ để gắn nhãn cho đơn bên thứ ba — liệt kê OTA ở đây không nối chúng với tài khoản của bạn.
              </p>
              <p className="mt-4 text-sm font-bold text-ink">Thêm / sửa nguồn bên thứ ba</p>
              <div className="mt-2 overflow-hidden rounded-lg border border-line">
                <div className="flex items-center gap-3 border-b border-line bg-primary-soft px-4 py-2.5">
                  <span className="w-11 shrink-0 text-xs font-bold text-muted">BẬT/TẮT</span>
                  <span className="min-w-0 flex-1 text-xs font-bold text-ink">NGUỒN BÊN THỨ BA</span>
                  <span className="w-16 shrink-0" />
                </div>
                <div className="divide-y divide-line">
                  {thirdRows}
                  {thirdGroups.length === 0 && thirdStandalone.length === 0 && (
                    <p className="bg-surface px-4 py-3 text-sm text-muted">Chưa có nguồn nào trong nhóm này.</p>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ----- TAB POLICIES (dot 3) ----- */}
      <div className={tab === "policies" ? "" : "hidden"}>
        <div className="cb-card mt-5 p-5">
          <CardTitle>Policies</CardTitle>
          <div className="mt-3 flex flex-wrap border-b border-line">
            <button className={tabBtn(polTab === "payment")} disabled={minus.minusAttempt && polTab !== "payment"} onClick={() => setPolTab("payment")}>Payment &amp; Cancellation</button>
            <button className={tabBtn(polTab === "deposit")} disabled={minus.minusAttempt && polTab !== "deposit"} onClick={() => setPolTab("deposit")}>Channel Deposit</button>
            <button className={tabBtn(polTab === "terms")} disabled={minus.minusAttempt && polTab !== "terms"} onClick={() => setPolTab("terms")}>Terms &amp; Conditions</button>
            <button className={tabBtn(polTab === "privacy")} disabled={minus.minusAttempt && polTab !== "privacy"} onClick={() => setPolTab("privacy")}>Privacy Policy</button>
            <button className={tabBtn(polTab === "arrival")} disabled={minus.minusAttempt && polTab !== "arrival"} onClick={() => setPolTab("arrival")}>Arrival &amp; Departure</button>
            <button className={tabBtn(polTab === "pending")} disabled={minus.minusAttempt && polTab !== "pending"} onClick={() => setPolTab("pending")}>Confirmation Pending</button>
          </div>

          {polTab === "payment" && (
            <div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p className="max-w-2xl text-sm text-muted">Chỉ để định nghĩa và xem chính sách. Khi huỷ đơn trong PMS vẫn chỉ đổi trạng thái — phí (nếu có) lễ tân ghi tay vào Folio, không tự tính phí.</p>
                <button onClick={openNewPolForm} disabled={!canEdit || (minus.minusAttempt && !showPolForm)} className="cb-btn-primary shrink-0 px-4 py-2 text-sm disabled:opacity-50">+ Policy</button>
              </div>
              {showPolForm && (
                <div className="mt-4 rounded-lg border border-line bg-surface p-4">
                  <p className="text-sm font-bold text-ink">{editingPolId ? "Sửa chính sách" : "Chính sách mới"}</p>
                  <div className="mt-3">
                    <BoxField label="Tên chính sách" required>
                      <input disabled={!canEdit} className={boxInputCls} value={polName} onChange={(e) => setPolName(e.target.value)} placeholder="VD: Flexible — 7 days" />
                    </BoxField>
                  </div>
                  <p className="mt-4 text-sm font-bold text-ink">Bảo đảm (Guarantee)</p>
                  <div className="mt-2 space-y-2 text-sm text-ink">
                    <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={polGuaranteeType === "card_only"} onChange={() => setPolGuaranteeType("card_only")} className="accent-primary" /> Chỉ cần thẻ — không thu trước</label>
                    <label className="flex cursor-pointer flex-wrap items-center gap-2"><input disabled={!canEdit} type="radio" checked={polGuaranteeType === "percent"} onChange={() => setPolGuaranteeType("percent")} className="accent-primary" /> Thu
                      <input disabled={!canEdit} onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="text" inputMode="decimal" value={polGuaranteePercent} aria-invalid={minus.minusAttempt || isNegativeMoneyText(polGuaranteePercent)} onChange={(e) => setPolGuaranteePercent(unsignedDecimalText(e.target.value))} className={`w-20 rounded-lg border bg-surface px-2 py-1 text-sm outline-none ${minus.minusAttempt || isNegativeMoneyText(polGuaranteePercent) ? "border-danger focus:border-danger" : "border-line focus:border-primary"}`} /> % tổng tiền lúc đặt{(minus.minusAttempt || isNegativeMoneyText(polGuaranteePercent)) && <span className="mt-1 block text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}</label>
                    <label className="flex cursor-pointer flex-wrap items-center gap-2"><input disabled={!canEdit} type="radio" checked={polGuaranteeType === "fixed"} onChange={() => setPolGuaranteeType("fixed")} className="accent-primary" /> Thu số cố định mỗi đêm
                      <input disabled={!canEdit} onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="text" inputMode="numeric" value={formatMoneyInput(polGuaranteeAmount, currency)} aria-invalid={minus.minusAttempt || isNegativeMoneyText(polGuaranteeAmount)} onChange={(e) => setPolGuaranteeAmount(moneyInputText(e.target.value, currency))} className={`w-28 rounded-lg border bg-surface px-2 py-1 text-sm outline-none ${minus.minusAttempt || isNegativeMoneyText(polGuaranteeAmount) ? "border-danger focus:border-danger" : "border-line focus:border-primary"}`} /> {currency}{(minus.minusAttempt || isNegativeMoneyText(polGuaranteeAmount)) && <span className="mt-1 block text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}</label>
                  </div>
                  <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-ink"><input disabled={!canEdit} type="checkbox" checked={polTaxesIncluded} onChange={(e) => setPolTaxesIncluded(e.target.checked)} className="accent-primary" /> Taxes and fees are included</label>
                  <p className="mt-4 text-sm font-bold text-ink">Huỷ (Cancellation)</p>
                  <div className="mt-2 space-y-2 text-sm text-ink">
                    <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={polCancelType === "until_arrival"} onChange={() => setPolCancelType("until_arrival")} className="accent-primary" /> Miễn phí đến ngày đến</label>
                    <label className="flex cursor-pointer flex-wrap items-center gap-2"><input disabled={!canEdit} type="radio" checked={polCancelType === "days_before"} onChange={() => setPolCancelType("days_before")} className="accent-primary" /> Miễn phí đến
                      <input disabled={!canEdit} onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="number" min={1} value={polCancelValue} onChange={(e) => setPolCancelValue(e.target.value)} className="w-20 rounded-lg border border-line bg-surface px-2 py-1 text-sm outline-none focus:border-primary" /> ngày trước ngày đến</label>
                    <label className="flex cursor-pointer flex-wrap items-center gap-2"><input disabled={!canEdit} type="radio" checked={polCancelType === "hours_before"} onChange={() => setPolCancelType("hours_before")} className="accent-primary" /> Miễn phí đến
                      <input disabled={!canEdit} onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="number" min={1} value={polCancelValue} onChange={(e) => setPolCancelValue(e.target.value)} className="w-20 rounded-lg border border-line bg-surface px-2 py-1 text-sm outline-none focus:border-primary" /> giờ trước ngày đến</label>
                    <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={polCancelType === "non_refundable"} onChange={() => setPolCancelType("non_refundable")} className="accent-primary" /> Không hoàn tiền</label>
                  </div>
                  <div className="mt-4 flex gap-2">
                    <button onClick={savePolForm} disabled={!canEdit || (minus.minusAttempt)} className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50">{editingPolId ? "Lưu chính sách" : "Thêm chính sách"}</button>
                    <button onClick={() => { minus.reset(); setShowPolForm(false); setEditingPolId(null); }} className="cb-btn-ghost px-4 py-2 text-sm">Huỷ</button>
                  </div>
                </div>
              )}
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="px-3 py-2 font-semibold">Policy Title</th>
                      <th className="px-3 py-2 font-semibold">Policy Rule</th>
                      <th className="px-3 py-2 font-semibold">Active Rate Plans</th>
                      <th className="px-3 py-2 font-semibold">Allotment blocks</th>
                      <th className="w-10 px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {smartPolicies.map((p) => (
                      <tr key={p.id} className="border-b border-line align-top">
                        <td className="px-3 py-3">
                          <span className="font-medium text-ink">{p.name}</span>
                          {p.isDefault && <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">Default</span>}
                        </td>
                        <td className="px-3 py-3">{renderPolicyRule(p)}</td>
                        <td className="px-3 py-3 text-muted">—</td>
                        <td className="px-3 py-3 text-muted">—</td>
                        <td className="px-3 py-3">
                          <div className="relative">
                            <button onClick={() => setPolMenuId(polMenuId === p.id ? null : p.id)} className="rounded px-1.5 py-0.5 text-lg leading-none text-muted hover:bg-primary-soft hover:text-ink" title="Tuỳ chọn">⋮</button>
                            {polMenuId === p.id && (
                              <>
                                <div className="fixed inset-0 z-40" onClick={() => setPolMenuId(null)} />
                                <div className="absolute right-0 z-50 mt-1 w-44 overflow-hidden rounded-lg border border-line bg-surface shadow">
                                  <button onClick={() => { setPolMenuId(null); openEditPolForm(p); }} disabled={!canEdit || (minus.minusAttempt && !showPolForm)} className="block w-full px-3 py-2 text-left text-sm text-ink hover:bg-primary-soft disabled:opacity-50">Sửa</button>
                                  {!p.isDefault && <button disabled={!canEdit} onClick={() => { setPolMenuId(null); setPolDefault(p); }} className="block w-full px-3 py-2 text-left text-sm text-ink hover:bg-primary-soft">Đặt làm mặc định</button>}
                                  {!p.isDefault && <button disabled={!canEdit} onClick={() => { setPolMenuId(null); setDeletePolTarget(p); }} className="block w-full px-3 py-2 text-left text-sm text-danger hover:bg-primary-soft">Xoá</button>}
                                </div>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {polTab === "deposit" && (
            <div>
              <p className="mt-4 text-sm font-bold text-ink">Muốn thu cọc của khách bao nhiêu?</p>
              <p className="mt-1 text-sm text-muted">Chỉ lưu cài đặt — chưa thu cọc thật lúc đặt phòng.</p>
              <div className="mt-3 space-y-2 text-sm text-ink">
                <label className="flex cursor-pointer flex-wrap items-center gap-2"><input type="radio" disabled={!canEdit || (minus.minusAttempt)} checked={deposit.type === "percent"} onChange={() => setDeposit({ ...deposit, type: "percent" })} className="accent-primary" /> Theo phần trăm
                  {deposit.type === "percent" && <span className="flex items-center gap-2">Thu <input disabled={!canEdit} onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="text" inputMode="decimal" value={depositText} aria-invalid={minus.minusAttempt || isNegativeMoneyText(depositText)} onChange={(e) => { const t = unsignedDecimalText(e.target.value); setDepositText(t); setDeposit({ ...deposit, amount: parseUnsignedMoney(t) }); }} className={`w-20 rounded-lg border bg-surface px-2 py-1 text-sm outline-none ${minus.minusAttempt || isNegativeMoneyText(depositText) ? "border-danger focus:border-danger" : "border-line focus:border-primary"}`} /> % tổng tiền đặt phòng{(minus.minusAttempt || isNegativeMoneyText(depositText)) && <span className="mt-1 block text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}</span>}
                </label>
                <label className="flex cursor-pointer flex-wrap items-center gap-2"><input type="radio" disabled={!canEdit || (minus.minusAttempt)} checked={deposit.type === "fixed"} onChange={() => setDeposit({ ...deposit, type: "fixed" })} className="accent-primary" /> Số tiền cố định
                  {deposit.type === "fixed" && <span className="flex items-center gap-2">Thu <input disabled={!canEdit} onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="text" inputMode="numeric" value={formatMoneyInput(depositText, currency)} aria-invalid={minus.minusAttempt || isNegativeMoneyText(depositText)} onChange={(e) => { const t = moneyInputText(e.target.value, currency); setDepositText(t); setDeposit({ ...deposit, amount: roundMoney(parseMoneyInput(t, currency), currency) }); }} className={`w-28 rounded-lg border bg-surface px-2 py-1 text-sm outline-none ${minus.minusAttempt || isNegativeMoneyText(depositText) ? "border-danger focus:border-danger" : "border-line focus:border-primary"}`} /> {currency}{(minus.minusAttempt || isNegativeMoneyText(depositText)) && <span className="mt-1 block text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}</span>}
                </label>
                <label className="flex cursor-pointer items-center gap-2"><input type="radio" disabled={!canEdit || (minus.minusAttempt)} checked={deposit.type === "first_day"} onChange={() => setDeposit({ ...deposit, type: "first_day" })} className="accent-primary" /> Giá đêm đầu tiên</label>
                <label className="flex cursor-pointer items-center gap-2"><input type="radio" disabled={!canEdit || (minus.minusAttempt)} checked={deposit.type === "none"} onChange={() => setDeposit({ ...deposit, type: "none" })} className="accent-primary" /> Không thu cọc lúc đặt phòng</label>
              </div>
              <p className="mt-4 text-sm font-bold text-ink">Có tính thuế và phí vào tiền cọc không?</p>
              <div className="mt-2 flex gap-4 text-sm text-ink">
                <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={!deposit.includeTaxes} onChange={() => setDeposit({ ...deposit, includeTaxes: false })} className="accent-primary" /> Không</label>
                <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={deposit.includeTaxes} onChange={() => setDeposit({ ...deposit, includeTaxes: true })} className="accent-primary" /> Có</label>
              </div>
              <div className="mt-5 flex items-center gap-3 border-t border-[var(--nui-bg)] pt-4">
                <button onClick={save} disabled={!canEdit || (saving || loading || minus.minusAttempt)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-60">{saving ? "Đang lưu..." : "Lưu"}</button>
              </div>
            </div>
          )}

          {polTab === "terms" && (
            <div>
              <p className="mt-4 text-sm text-muted">Mỗi khách sạn có chính sách riêng và bạn phải ghi điều khoản của khách sạn mình ở mục này. Một số mục thường có trong điều khoản gồm:</p>
              <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 pl-5 text-sm text-muted sm:grid-cols-2">
                {["Prices and Taxes", "Payment and Terms at Check-in/Check-out", "Traveling with Minors", "Accessibility or Special Needs", "Parking", "Hotel Events", "Dispute Resolution/Issues", "Use of Personal Information", "Liability", "Force Majeure", "Third Party Rights", "Waiver", "Severance"].map((x) => <li key={x} className="list-disc">{x}</li>)}
              </ul>
              <p className="mt-3 text-sm font-bold text-ink">Nhập điều khoản của khách sạn vào ô dưới đây.</p>
              <div className="mt-3 flex items-center gap-2">
                <select disabled={!canEdit}
                  className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink outline-none hover:border-primary focus:border-primary"
                  value={termsLang}
                  onChange={(e) => setTermsLang(e.target.value as "vi" | "en")}
                >
                  <option value="vi">Tiếng Việt</option>
                  <option value="en">English</option>
                </select>
                <span className="text-xs text-muted">Đổi ngôn ngữ không mất nội dung chưa lưu của ngôn ngữ kia.</span>
              </div>
              <div className="mt-3">
                {edToolbar("terms")}
                <div
                  ref={termsRef}
                  contentEditable={canEdit}
                  suppressContentEditableWarning
                  onInput={() => syncEditorState("terms")}
                  className="min-h-48 rounded-b-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary"
                />
                {linkFor === "terms" && (
                  <div className="mt-2 flex gap-2">
                    <input disabled={!canEdit} className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-primary" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="Dán link (https://...)" onKeyDown={(e) => { if (e.key === "Enter") insertLink(); }} />
                    <button disabled={!canEdit} onClick={insertLink} className="cb-btn-primary shrink-0 px-3 py-1.5 text-xs">Chèn link</button>
                    <button onClick={() => setLinkFor(null)} className="cb-btn-ghost shrink-0 px-3 py-1.5 text-xs">Huỷ</button>
                  </div>
                )}
              </div>
              <div className="mt-5 flex items-center gap-3 border-t border-[var(--nui-bg)] pt-4">
                <button onClick={save} disabled={!canEdit || (saving || loading || minus.minusAttempt)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-60">{saving ? "Đang lưu..." : "Lưu"}</button>
              </div>
            </div>
          )}

          {polTab === "privacy" && (
            <div>
              <p className="mt-4 text-sm text-muted">Trang này giải thích cho khách cách bạn thu thập, dùng và bảo vệ dữ liệu cá nhân của họ. (Lưu ý: chúng tôi không tư vấn pháp lý; hãy đảm bảo chính sách của bạn đúng luật địa phương.)</p>
              <div className="mt-3 flex items-center gap-2">
                <select disabled={!canEdit}
                  className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink outline-none hover:border-primary focus:border-primary"
                  value={privacyLang}
                  onChange={(e) => setPrivacyLang(e.target.value as "vi" | "en")}
                >
                  <option value="vi">Tiếng Việt</option>
                  <option value="en">English</option>
                </select>
                <span className="text-xs text-muted">Đổi ngôn ngữ không mất nội dung chưa lưu của ngôn ngữ kia.</span>
              </div>
              <div className="mt-3">
                {edToolbar("privacy")}
                <div
                  ref={privacyRef}
                  contentEditable={canEdit}
                  suppressContentEditableWarning
                  onInput={() => syncEditorState("privacy")}
                  className="min-h-48 rounded-b-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary"
                />
                {linkFor === "privacy" && (
                  <div className="mt-2 flex gap-2">
                    <input disabled={!canEdit} className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-primary" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="Dán link (https://...)" onKeyDown={(e) => { if (e.key === "Enter") insertLink(); }} />
                    <button disabled={!canEdit} onClick={insertLink} className="cb-btn-primary shrink-0 px-3 py-1.5 text-xs">Chèn link</button>
                    <button onClick={() => setLinkFor(null)} className="cb-btn-ghost shrink-0 px-3 py-1.5 text-xs">Huỷ</button>
                  </div>
                )}
              </div>
              <div className="mt-5 flex items-center gap-3 border-t border-[var(--nui-bg)] pt-4">
                <button onClick={save} disabled={!canEdit || (saving || loading || minus.minusAttempt)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-60">{saving ? "Đang lưu..." : "Lưu"}</button>
              </div>
            </div>
          )}

          {polTab === "arrival" && (
            <div>
              <div className="mt-4 grid max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
                <BoxField label="Giờ nhận phòng thường là mấy giờ?" required>
                  <input disabled={!canEdit} type="time" className={boxInputCls} value={hotel.checkInTime} onChange={(e) => setHotel({ ...hotel, checkInTime: e.target.value })} />
                </BoxField>
                <BoxField label="Giờ trả phòng thường là mấy giờ?" required>
                  <input disabled={!canEdit} type="time" className={boxInputCls} value={hotel.checkOutTime} onChange={(e) => setHotel({ ...hotel, checkOutTime: e.target.value })} />
                </BoxField>
              </div>
              <p className="mt-4 text-sm font-bold text-ink">Có cho trả phòng muộn không?</p>
              <p className="mt-1 text-sm text-muted">Kiểu Cloudbeds: giờ + phí này chỉ để thông tin và tính phí mặc định khi duyệt cho từng đơn; không đổi ngày đi, không giữ thêm phòng/tồn. Phí 0 = miễn phí.</p>
              <div className="mt-2 flex gap-4 text-sm text-ink">
                <label className="flex cursor-pointer items-center gap-2"><input type="radio" disabled={!canEdit || (minus.minusAttempt)} checked={!lateOffer} onChange={() => setLateOffer(false)} className="accent-primary" /> Không</label>
                <label className="flex cursor-pointer items-center gap-2"><input type="radio" disabled={!canEdit || (minus.minusAttempt)} checked={lateOffer} onChange={() => setLateOffer(true)} className="accent-primary" /> Có</label>
              </div>
              {lateOffer && (
                <div className="mt-3 grid max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
                  <BoxField label="Giờ trả muộn nhất">
                    <input disabled={!canEdit} type="time" className={boxInputCls} value={lateTime} onChange={(e) => setLateTime(e.target.value)} />
                  </BoxField>
                  <BoxField label="Phí trả muộn">
                    <input disabled={!canEdit} onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minus.input} type="text" inputMode="decimal" aria-invalid={minus.minusAttempt || isNegativeMoneyText(lateFee)} className={`${boxInputCls} ${minus.minusAttempt || isNegativeMoneyText(lateFee) ? "border-danger focus:border-danger" : ""}`} value={lateFeeType === "fixed" ? formatMoneyInput(lateFee, currency) : lateFee} onChange={(e) => setLateFee(lateFeeType === "fixed" ? moneyInputText(e.target.value, currency) : unsignedDecimalText(e.target.value))} placeholder="0" />{(minus.minusAttempt || isNegativeMoneyText(lateFee)) && <span className="mt-1 block text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}
                  </BoxField>
                  <div className="flex gap-4 text-sm text-ink sm:col-span-2">
                    <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={lateFeeType === "percent"} onChange={() => setLateFeeType("percent")} className="accent-primary" /> % tổng tiền phòng</label>
                    <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={lateFeeType === "fixed"} onChange={() => setLateFeeType("fixed")} className="accent-primary" /> Số tiền cố định ({currency})</label>
                  </div>
                </div>
              )}
              <p className="mt-5 text-sm font-bold text-ink">Check-in rules</p>
              <p className="mt-1 text-sm text-muted">Các quy tắc này chỉ lưu cài đặt ở đợt này — việc chặn nhận phòng khi còn nợ, chưa gán phòng hay phòng chưa dọn đã có sẵn riêng trong hệ thống.</p>
              <div className="mt-2">
                {([
                  ["balanceDue", "Còn nợ", "Hiện thông báo nếu folio vẫn còn nợ."],
                  ["cleanRoomAssigned", "Phòng đã gán và đã dọn", "Nhắc hoặc chặn khi phòng bẩn. Lúc nào cũng phải gán phòng."],
                  ["issueKeys", "Phát chìa khoá", "Hiện thông báo nếu chưa phát chìa khoá."],
                  ["guestDetails", "Thông tin khách", "Hiện thông báo nếu thiếu thông tin khách."],
                ] as [keyof CheckinRules, string, string][]).map(([key, name, desc]) => (
                  <div key={key} className="flex items-center gap-3 border-b border-line py-3">
                    <button disabled={!canEdit} onClick={() => toggleCheckinRule(key)} aria-pressed={checkinRules[key]} title={checkinRules[key] ? "Đang bật — bấm để tắt" : "Đang tắt — bấm để bật"} className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition ${checkinRules[key] ? "bg-primary" : "bg-line"}`}>
                      <span className={`block h-5 w-5 rounded-full bg-surface transition ${checkinRules[key] ? "translate-x-5" : ""}`} />
                    </button>
                    <div>
                      <p className="text-sm font-medium text-ink">{name}</p>
                      <p className="text-[13px] text-muted">{desc}</p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-5 flex items-center gap-3 border-t border-[var(--nui-bg)] pt-4">
                <button onClick={save} disabled={!canEdit || (saving || loading || minus.minusAttempt)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-60">{saving ? "Đang lưu..." : "Lưu"}</button>
              </div>
            </div>
          )}

          {polTab === "pending" && (
            <div>
              <p className="mt-4 text-sm font-bold text-ink">Đơn đặt trực tiếp mới mặc định ở trạng thái nào?</p>
              <div className="mt-2 flex gap-4 text-sm text-ink">
                <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={defaultDirectStatus === "confirmed"} onChange={() => setDefaultDirectStatus("confirmed")} className="accent-primary" /> Đã xác nhận</label>
                <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={defaultDirectStatus === "pending"} onChange={() => setDefaultDirectStatus("pending")} className="accent-primary" /> Chờ xác nhận</label>
              </div>
              <p className="mt-2 text-sm text-muted">Đơn kênh OTA về là đã xác nhận luôn, không theo cài đặt này.</p>
              <p className="mt-4 text-sm font-bold text-ink">Tự chuyển sang Đã xác nhận khi có tiền vào?</p>
              <div className="mt-2 flex gap-4 text-sm text-ink">
                <label className="flex cursor-pointer items-center gap-2"><input disabled={!canEdit} type="radio" checked={!autoConfirmOnPayment} onChange={() => setAutoConfirmOnPayment(false)} className="accent-primary" /> Không</label>
                <label className="flex cursor-not-allowed items-center gap-2 opacity-60"><input type="radio" checked={autoConfirmOnPayment} disabled className="accent-primary" /> Có</label>
              </div>
              <p className="mt-2 text-sm text-muted">Lựa chọn “Có” đang khoá — cần nối cổng thanh toán (làm ở GĐ5).</p>
              <div className="mt-5 flex items-center gap-3 border-t border-[var(--nui-bg)] pt-4">
                <button onClick={save} disabled={!canEdit || (saving || loading || minus.minusAttempt)} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-60">{saving ? "Đang lưu..." : "Lưu"}</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {deleteTarget && (
        <ConfirmDialog
          message={`Xoá nguồn "${deleteTarget.name}"?\nĐơn đã dùng nguồn này trước đây không bị ảnh hưởng.`}
          confirmLabel="Xoá nguồn"
          onConfirm={deleteSource}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
      {deletePolTarget && (
        <ConfirmDialog
          message={`Xoá chính sách "${deletePolTarget.name}"?`}
          confirmLabel="Xoá chính sách"
          onConfirm={deletePolicy}
          onCancel={() => setDeletePolTarget(null)}
        />
      )}
    </div>
  );
}
