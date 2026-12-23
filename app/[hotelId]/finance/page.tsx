"use client";
// AUDIT1256-20261223 — Finance: xem khi settings.edit/reports.financial; sua thue/phuong thuc/hoa don/tien te can settings.edit.
// CURR3-20261218 — tab Currencies dung o chon VND/USD dung chung (canh bao khong quy doi + Channex + nhat ky).
// FREEZE3FIX-20261217 — khong cho nhap dau tru (NOMINUS2-20261217: thu go dau tru thi o do + khoa luu toi khi xoa trong o).
// NEGMONEY1-20261217 — so bat dau hoa don am/0 hien loi + chan luu, khong kep ve 1.
// CASE40FIX2-20261215 — khach bo di con no: admin xac nhan, AR khach, phong Chua don; tra phong thuong van chan no tuyet doi.

// FIN1c — app/[hotelId]/finance/page.tsx (Finance, layout lai theo Cloudbeds)
// Chi doi JSX/className theo anh Cloudbeds; logic + luu du lieu giu nguyen tu FIN1b.
// Chua co cong thanh toan (gateway): moi phuong thuc o day chi GHI LAI
// tien da thu, khong tru the that — tru that lam o GD5 (OnePay/VietQR).

import { useEffect, useRef, useState, type ReactNode } from "react";
import { NEGATIVE_MONEY_ERROR, formatMoneyInput, isNegativeMoneyText, moneyInputText, parseMoneyInput, unsignedDecimalText, useMinusAttempt } from "@/lib/money-input"; // CURR3-20261218
import { useParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { useCurrentRole, fetchHotelPermissions, useHotelPermissions } from "@/lib/current-role";
import {
  DEFAULT_INVOICE_SETTINGS,
  DEFAULT_PAYMENT_METHODS,
  PRODUCT_CODES,
  mergeInvoiceSettings,
  type InvoiceSettings,
  type PaymentMethod,
  type ProductTaxAssignment,
  type ReservationSource,
  type SourceTaxAssignment,
  type TaxFee,
} from "@/lib/mock-data";
import ConfirmDialog from "@/components/ConfirmDialog";
import CurrencySelector from "@/components/CurrencySelector"; // CURR3-20261218
import { formatInvoiceNumber } from "@/lib/booking-rules";
import { formatMoney } from "@/lib/money";
import { useToast } from "@/components/Toast";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

type MethodRow = PaymentMethod & { id: string };
type FinTab = "methods" | "invoices" | "currencies" | "taxes";
type MethodSub = "card" | "bank" | "alternative" | "custom";
type InvSub = "invoice" | "proforma" | "credit" | "receipt";


type TaxFormState = {
  id: string | null; // null = tao moi
  type: "tax" | "fee";
  title: string;
  category: "inclusive" | "exclusive";
  availableFor: string[];
  classification: string;
  amount: string;
  amountType: "percent" | "fixed";
  onTopOfFees: boolean;
  onTopOfTaxes: boolean;
  chargeBase: "net" | "gross";
};
const emptyTaxForm = (): TaxFormState => ({
  id: null, type: "tax", title: "", category: "inclusive", availableFor: ["reservations"],
  classification: "VAT", amount: "8", amountType: "percent",
  onTopOfFees: false, onTopOfTaxes: false, chargeBase: "net",
});
const TAX_CLASSIFICATIONS = ["VAT", "Phí dịch vụ", "Thuế thành phố", "Thuế du lịch", "Khác"];
const AVAIL_LABELS: Record<string, string> = {
  reservations: "Reservations",
  products: "Products",
  on_top_of_fee: "Charge on top of Fee",
  on_top_of_tax: "Charge on top of Tax",
};

// Dong DB (snake_case) -> kieu TaxFee cua app.
function mapTaxRow(r: Record<string, unknown>): TaxFee {
  return {
    id: String(r.id),
    code: String(r.code ?? ""),
    title: String(r.title ?? ""),
    type: r.type === "fee" ? "fee" : "tax",
    category: r.category === "exclusive" ? "exclusive" : "inclusive",
    availableFor: (r.available_for as string[] | null) ?? [],
    classification: String(r.classification ?? "VAT"),
    amount: Number(r.amount ?? 0),
    amountType: r.amount_type === "fixed" ? "fixed" : "percent",
    onTopOfFees: r.on_top_of_fees === true,
    onTopOfTaxes: r.on_top_of_taxes === true,
    chargeBase: r.charge_base === "gross" ? "gross" : "net",
    active: r.active !== false,
  };
}
const taxFormToTax = (f: TaxFormState, id: string): TaxFee => ({
  id,
  code: slugFromName(f.title.trim()),
  title: f.title.trim(),
  type: f.type,
  category: f.amountType === "fixed" ? "exclusive" : f.category,
  availableFor: f.availableFor,
  classification: f.classification,
  amount: Number(f.amount),
  amountType: f.amountType,
  onTopOfFees: f.onTopOfFees,
  onTopOfTaxes: f.onTopOfTaxes,
  chargeBase: f.chargeBase,
  active: true,
});

// Sinh code tu ten: bo dau, chu thuong, khoang trang thanh gach ngang
// (giong Sources o trang Property).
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

// Tab chinh kieu Cloudbeds: thanh xam bo tron, tab dang chon nen trang + bong nhe.
const tabBtn = (on: boolean) =>
  `rounded-full px-4 py-2 text-sm transition hover:brightness-95 active:scale-95 ${on ? "bg-surface font-semibold text-ink shadow-sm" : "font-medium text-muted hover:text-ink"}`;
// Tab con kieu Cloudbeds: chu co gach chan, tab dang chon chu xanh + gach xanh.
const subBtn = (on: boolean) =>
  `-mb-px border-b-2 pb-2 text-sm transition hover:brightness-95 active:scale-95 ${on ? "border-primary font-semibold text-primary" : "border-transparent font-medium text-muted hover:text-ink"}`;

// Cong tac bat/tat kieu trang Property (nut switch, bam la luu ngay).
function Switch({ on, onToggle, label, disabled = false }: { on: boolean; onToggle: () => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => { if (!disabled) onToggle(); }}
      className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition hover:brightness-95 active:scale-95 ${on ? "bg-primary" : "bg-line"}`}>
      <span className={`block h-5 w-5 rounded-full bg-surface shadow-sm transition ${on ? "translate-x-5" : ""}`} />
    </button>
  );
}

// Cum "Display in" ben phai hang phuong thuc (2 o check displayPms/displayBooking).
function DisplayIn({ m, onChange, disabled = false }: { m: MethodRow; onChange: (patch: Partial<PaymentMethod>) => void; disabled?: boolean }) {
  return (
    <span className="ml-auto flex flex-wrap items-center gap-3">
      <span className="text-xs text-muted">Display in</span>
      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
        <input disabled={disabled} type="checkbox" className="h-4 w-4 accent-primary" checked={m.displayPms} onChange={(e) => onChange({ displayPms: e.target.checked })} />
        Cloudbeds PMS
      </label>
      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
        <input disabled={disabled} type="checkbox" className="h-4 w-4 accent-primary" checked={m.displayBooking} onChange={(e) => onChange({ displayBooking: e.target.checked })} />
        Booking engine and links
      </label>
    </span>
  );
}

function InfoIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

// Logo hang the bang CSS noi bo (khong dung anh ngoai); mau la mau rieng cua tung hang.
function BrandBadge({ code }: { code: string }) {
  if (code === "visa") return <span className="text-base font-extrabold italic tracking-wide text-[#1a1f71]">VISA</span>;
  if (code === "mastercard") return (
    <span className="flex items-center" aria-hidden="true">
      <span className="h-5 w-5 rounded-full bg-[#eb001b]" />
      <span className="-ml-2 h-5 w-5 rounded-full bg-[#f79e1b] opacity-90" />
    </span>
  );
  if (code === "amex") return <span className="rounded bg-[#2e77bc] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">AMEX</span>;
  if (code === "discover") return <span className="rounded bg-[#f48120] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">DISC</span>;
  if (code === "jcb") return <span className="rounded bg-[#0b4ea2] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">JCB</span>;
  if (code === "diners") return <span className="rounded bg-[#0079be] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">DINERS</span>;
  if (code === "unionpay") return <span className="rounded bg-[#005b96] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">UP</span>;
  if (code === "maestro") return (
    <span className="flex items-center" aria-hidden="true">
      <span className="h-5 w-5 rounded-full bg-[#eb001b]" />
      <span className="-ml-2 h-5 w-5 rounded-full bg-[#0099df] opacity-90" />
    </span>
  );
  if (code === "paypal") return <span className="text-base font-extrabold italic"><span className="text-[#003087]">Pay</span><span className="text-[#009cde]">Pal</span></span>;
  return <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-bold uppercase text-muted">{code.slice(0, 4)}</span>;
}

export default function FinancePage() {
  const params = useParams();
  const { showToast } = useToast();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canEdit = perms.can("settings.edit");
  const canViewFinance = perms.canAny("settings.edit", "reports.financial");
  const role = useCurrentRole();
  void role;
  const [tab, setTab] = useState<FinTab>("methods");
  const [sub, setSub] = useState<MethodSub>("card");
  const [methods, setMethods] = useState<MethodRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [sqlMissing, setSqlMissing] = useState(false);
  // Cai dat finance (finance_settings) — chua co dong thi dung mac dinh.
  const [invPrefix, setInvPrefix] = useState("HD-");
  const [invStart, setInvStart] = useState(1);
  const [bankDetails, setBankDetails] = useState("");
  const [acceptCards, setAcceptCards] = useState(true);
  const [saveCards, setSaveCards] = useState(false);
  const [requireCvv, setRequireCvv] = useState(false);
  const [invCount, setInvCount] = useState(0);
  // ---------- Hoa don (FIN3): cai dat tab Invoices and documents ----------
  const [invSub, setInvSub] = useState<InvSub>("invoice");
  const [invSet, setInvSet] = useState<InvoiceSettings>(DEFAULT_INVOICE_SETTINGS);
  const [invSetLoaded, setInvSetLoaded] = useState(false);
  const [invSuffix, setInvSuffix] = useState("");
  const [titleLang, setTitleLang] = useState<"vi" | "en">("vi");
  const [hotelProfile, setHotelProfile] = useState<Record<string, unknown>>({});
  const [logoUrl, setLogoUrl] = useState("");
  // Footer: tai dung mau trinh soan thao o trang chi tiet loai phong.
  const [footerLang, setFooterLang] = useState<"vi" | "en">("vi");
  const footerRef = useRef<HTMLDivElement | null>(null);
  const [footerLen, setFooterLen] = useState(0);
  const [showFooterLink, setShowFooterLink] = useState(false);
  const [footerLinkUrl, setFooterLinkUrl] = useState("");
  const savedFooterRangeRef = useRef<Range | null>(null);
  const lastFooterHtml = useRef("");
  const [currency, setCurrency] = useState("VND");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  // ---------- Thue / phi (FIN2) ----------
  const [taxes, setTaxes] = useState<TaxFee[]>([]);
  const [taxMissing, setTaxMissing] = useState(false);
  const [taxLoaded, setTaxLoaded] = useState(false);
  const [sources, setSources] = useState<ReservationSource[]>([]);
  const [sourceAssigns, setSourceAssigns] = useState<SourceTaxAssignment[]>([]);
  const [productAssigns, setProductAssigns] = useState<ProductTaxAssignment[]>([]);
  const [taxForm, setTaxForm] = useState<null | TaxFormState>(null);
  const [taxBusy, setTaxBusy] = useState(false);
  const [assignTaxId, setAssignTaxId] = useState<string | null>(null);
  const [taxMenu, setTaxMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [taxDelete, setTaxDelete] = useState<TaxFee | null>(null);
  // NOMINUS2-20261217: o so bat dau hoa don va o tien thue rieng khoa luu cua phan do.
  // Xoa trong o thi go khoa ke ca khi o vua nap lai sau khi doi tab/mo lai form.
  const minusInv = useMinusAttempt();
  const minusTax = useMinusAttempt();
  const minusInvInput = (e: Parameters<typeof minusInv.input>[0]) => { minusInv.input(e); if (e.currentTarget.value === "") minusInv.reset(); };
  const minusTaxInput = (e: Parameters<typeof minusTax.input>[0]) => { minusTax.input(e); if (e.currentTarget.value === "") minusTax.reset(); };

  useEffect(() => {
    if (!HOTEL_ID) return;
    (async () => {
      const [pmRes, finRes, hotelRes, invRes] = await Promise.all([
        supabase.from("payment_methods").select("*").eq("hotel_id", HOTEL_ID).order("sort_order"),
        supabase.from("finance_settings").select("*").eq("hotel_id", HOTEL_ID).maybeSingle(),
        supabase.from("hotels").select("currency, profile").eq("id", HOTEL_ID).maybeSingle(),
        supabase.from("invoices").select("id", { count: "exact", head: true }).eq("hotel_id", HOTEL_ID),
      ]);
      if (pmRes.error) {
        // Bang chua co = chua chay SQL FIN1 — bao ro, khong do trang.
        setSqlMissing(true);
        setLoading(false);
        return;
      }
      let rows = (pmRes.data ?? []).map((r) => ({
        id: r.id as string, code: r.code as string, name: r.name as string,
        kind: r.kind as PaymentMethod["kind"], active: !!r.active,
        displayPms: !!r.display_pms, displayBooking: !!r.display_booking,
        isDefault: !!r.is_default, sortOrder: Number(r.sort_order ?? 0),
      }));
      if (rows.length === 0 && (await fetchHotelPermissions(HOTEL_ID)).has("settings.edit")) { // AUDIT1256
        // Lan dau mo: seed bo mac dinh (nhu Sources seed cay nguon).
        const seed = DEFAULT_PAYMENT_METHODS.map((m) => ({
          hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, code: m.code, name: m.name, kind: m.kind,
          active: m.active, display_pms: m.displayPms, display_booking: m.displayBooking,
          is_default: m.isDefault, sort_order: m.sortOrder,
        }));
        const { data, error: seedErr } = await supabase.from("payment_methods").insert(seed).select("*");
        if (seedErr) showToast("Tạo bộ phương thức mặc định không thành công: " + seedErr.message, "error");
        rows = (data ?? []).map((r) => ({
          id: r.id as string, code: r.code as string, name: r.name as string,
          kind: r.kind as PaymentMethod["kind"], active: !!r.active,
          displayPms: !!r.display_pms, displayBooking: !!r.display_booking,
          isDefault: !!r.is_default, sortOrder: Number(r.sort_order ?? 0),
        }));
      }
      setMethods(rows);
      if (!finRes.error && finRes.data) {
        setInvPrefix(finRes.data.invoice_prefix ?? "HD-");
        setInvStart(Number(finRes.data.invoice_start ?? 1));
        setBankDetails(finRes.data.bank_details ?? "");
        setAcceptCards(finRes.data.accept_credit_cards ?? true);
        setSaveCards(finRes.data.save_credit_cards ?? false);
        setRequireCvv(finRes.data.require_cvv ?? false);
        // FIN3: cai dat hoa don (jsonb) — chua chay SQL thi cot chua co,
        // doc that bai thi giu mac dinh, khong do trang.
        const merged = mergeInvoiceSettings((finRes.data as Record<string, unknown>).invoice_settings);
        setInvSet(merged);
        setInvSuffix(merged.suffix);
        setInvSetLoaded(true);
      }
      if (!hotelRes.error && hotelRes.data?.currency) setCurrency(hotelRes.data.currency as string);
      if (!hotelRes.error && hotelRes.data) {
        // Logo nam trong profile khach san (chung voi trang Thong tin KS).
        const prof = (hotelRes.data.profile ?? {}) as Record<string, unknown>;
        setHotelProfile(prof);
        setLogoUrl(typeof prof.logoUrl === "string" ? prof.logoUrl : "");
      }
      setInvCount(invRes.count ?? 0);
      setLoading(false);
    })();
  }, [HOTEL_ID]);

  useEffect(() => {
    if (!HOTEL_ID) return;
    (async () => {
      const [tRes, sRes, saRes, paRes] = await Promise.all([
        supabase.from("taxes_fees").select("*").eq("hotel_id", HOTEL_ID).order("created_at"),
        supabase.from("reservation_sources").select("*").eq("hotel_id", HOTEL_ID).order("sort_order"),
        supabase.from("reservation_source_taxes").select("*").eq("hotel_id", HOTEL_ID),
        supabase.from("product_taxes").select("*").eq("hotel_id", HOTEL_ID),
      ]);
      if (tRes.error) {
        // Bang thue chua co = chua chay SQL FIN2 — bao ro, khong do trang.
        setTaxMissing(true);
        setTaxLoaded(true);
        return;
      }
      setTaxes(((tRes.data ?? []) as Record<string, unknown>[]).map(mapTaxRow));
      if (!sRes.error) {
        setSources(((sRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
          id: String(r.id),
          code: String(r.code ?? ""),
          name: String(r.name ?? ""),
          kind: r.kind === "third_party" ? "third_party" : "primary",
          parentId: (r.parent_id as string | null) ?? null,
          isGroup: r.is_group === true,
          active: r.active !== false,
          sortOrder: Number(r.sort_order ?? 0),
        })));
      }
      if (!saRes.error) {
        setSourceAssigns(((saRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
          id: String(r.id),
          sourceId: String(r.source_id),
          taxId: String(r.tax_id),
          appliesTo: String(r.applies_to ?? "reservations"),
        })));
      }
      if (!paRes.error) {
        setProductAssigns(((paRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
          id: String(r.id),
          taxId: String(r.tax_id),
          productCode: String(r.product_code),
        })));
      }
      setTaxLoaded(true);
    })();
  }, [HOTEL_ID]);

  // ---------- Ham thue / phi (FIN2) ----------
  async function saveTaxForm() {
    if (!canEdit) return;
    const f = taxForm;
    if (!f) return;
    const title = f.title.trim();
    if (!title) { showToast("Nhập tên thuế/phí trước đã.", "error"); return; }
    if (minusTax.minusAttempt || isNegativeMoneyText(f.amount)) { showToast(NEGATIVE_MONEY_ERROR, "error"); return; } // NOMINUS2-20261217
    const amount = Number(f.amount);
    if (!Number.isFinite(amount)) { showToast("Nhập số tiền thuế/phí.", "error"); return; }
    if (f.amountType === "percent" && (amount <= 0 || amount > 100)) { showToast("Thuế % phải lớn hơn 0 và không quá 100%.", "error"); return; }
    if (f.amountType === "fixed" && amount < 0) { showToast("Thuế/phí cố định không được âm.", "error"); return; }
    const code = slugFromName(title);
    if (!code) { showToast("Tên chưa tạo được mã — thử tên khác (chữ/số).", "error"); return; }
    if (taxes.some((t) => t.code === code && t.id !== f.id)) { showToast(`Đã có thuế/phí mã “${code}” trong khách sạn này rồi — đặt tên khác.`, "error"); return; }
    setTaxBusy(true);
    const db = {
      hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, type: f.type, title,
      category: f.amountType === "fixed" ? "exclusive" : f.category,
      available_for: f.availableFor, classification: f.classification, amount,
      amount_type: f.amountType, on_top_of_fees: f.onTopOfFees,
      on_top_of_taxes: f.onTopOfTaxes, charge_base: f.chargeBase, code,
    };
    if (f.id) {
      const { error } = await supabase.from("taxes_fees").update(db).eq("id", f.id);
      setTaxBusy(false);
      if (error) { showToast("Lưu không thành công: " + error.message, "error"); return; }
      setTaxes((prev) => prev.map((t) => (t.id === f.id ? { ...taxFormToTax(f, t.id), active: t.active } : t)));
      showToast(`Đã lưu thuế “${title}” — chỉ áp cho đơn mới/dòng mới, đơn cũ giữ nguyên.`, "success");
    } else {
      const { data, error } = await supabase.from("taxes_fees").insert(db).select("*").single();
      setTaxBusy(false);
      if (error || !data) { showToast("Thêm không thành công: " + (error?.message ?? ""), "error"); return; }
      setTaxes((prev) => [...prev, mapTaxRow(data as Record<string, unknown>)]);
      showToast(`Đã thêm thuế “${title}” — nhớ gán vào nguồn/sản phẩm bên dưới để nó được tính.`, "success");
    }
    setTaxForm(null);
  }

  async function toggleTax(t: TaxFee) {
    if (!canEdit) return;
    setTaxes((prev) => prev.map((x) => (x.id === t.id ? { ...x, active: !x.active } : x)));
    const { error } = await supabase.from("taxes_fees").update({ active: !t.active }).eq("id", t.id);
    if (error) {
      showToast("Lưu không thành công: " + error.message, "error");
      setTaxes((prev) => prev.map((x) => (x.id === t.id ? { ...x, active: t.active } : x)));
      return;
    }
    showToast(!t.active ? `Đã bật thuế “${t.title}” — chỉ áp cho đơn mới/dòng mới.` : `Đã tắt thuế “${t.title}” — đơn cũ/dòng cũ giữ nguyên.`, "success");
  }

  async function deleteTax(t: TaxFee) {
    if (!canEdit) return;
    const { error } = await supabase.from("taxes_fees").delete().eq("id", t.id);
    if (error) { showToast("Xoá không thành công: " + error.message, "error"); return; }
    // DB xoa keo cac dong gan (cascade) — dong bo state theo.
    setTaxes((prev) => prev.filter((x) => x.id !== t.id));
    setSourceAssigns((prev) => prev.filter((a) => a.taxId !== t.id));
    setProductAssigns((prev) => prev.filter((a) => a.taxId !== t.id));
    setTaxDelete(null);
    setAssignTaxId((prev) => (prev === t.id ? null : prev));
    showToast(`Đã xoá thuế “${t.title}” — đơn cũ/dòng cũ vẫn giữ thuế của nó.`, "success");
  }

  async function toggleSourceAssign(tax: TaxFee, sourceId: string, on: boolean) {
    if (!canEdit) return;
    if (on) {
      setSourceAssigns((prev) => [...prev, { id: `tmp-${tax.id}-${sourceId}`, sourceId, taxId: tax.id, appliesTo: "reservations" }]);
      const { data, error } = await supabase
        .from("reservation_source_taxes")
        .insert({ hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, source_id: sourceId, tax_id: tax.id, applies_to: "reservations" })
        .select("id")
        .single();
      if (error || !data) {
        showToast("Gán không thành công: " + (error?.message ?? ""), "error");
        setSourceAssigns((prev) => prev.filter((a) => !(a.taxId === tax.id && a.sourceId === sourceId)));
        return;
      }
      setSourceAssigns((prev) => prev.map((a) => (a.taxId === tax.id && a.sourceId === sourceId ? { ...a, id: data.id as string } : a)));
    } else {
      setSourceAssigns((prev) => prev.filter((a) => !(a.taxId === tax.id && a.sourceId === sourceId)));
      const { error } = await supabase.from("reservation_source_taxes").delete().eq("tax_id", tax.id).eq("source_id", sourceId).eq("applies_to", "reservations");
      if (error) showToast("Gỡ gán không thành công: " + error.message, "error");
    }
  }

  async function toggleProductAssign(tax: TaxFee, productCode: string, on: boolean) {
    if (!canEdit) return;
    if (on) {
      setProductAssigns((prev) => [...prev, { id: `tmp-${tax.id}-${productCode}`, taxId: tax.id, productCode }]);
      const { data, error } = await supabase
        .from("product_taxes")
        .insert({ hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, tax_id: tax.id, product_code: productCode })
        .select("id")
        .single();
      if (error || !data) {
        showToast("Gán không thành công: " + (error?.message ?? ""), "error");
        setProductAssigns((prev) => prev.filter((a) => !(a.taxId === tax.id && a.productCode === productCode)));
        return;
      }
      setProductAssigns((prev) => prev.map((a) => (a.taxId === tax.id && a.productCode === productCode ? { ...a, id: data.id as string } : a)));
    } else {
      setProductAssigns((prev) => prev.filter((a) => !(a.taxId === tax.id && a.productCode === productCode)));
      const { error } = await supabase.from("product_taxes").delete().eq("tax_id", tax.id).eq("product_code", productCode);
      if (error) showToast("Gỡ gán không thành công: " + error.message, "error");
    }
  }

  async function updateMethod(id: string, patch: Partial<PaymentMethod>) {
    if (!canEdit) return;
    const method = methods.find((m) => m.id === id);
    if (method && (method.code === "direct_bill" || method.name.trim().toLowerCase() === "công nợ") && (patch.active || patch.displayPms || patch.displayBooking)) {
      showToast("“Công nợ” không phải hình thức thu tiền — không bật lại được. Nợ khách bỏ đi xử lý ở Sổ phải thu.", "error"); return;
    } // CASE40FIX2-20261215
    setMethods((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
    const db: Record<string, unknown> = {};
    if (patch.active !== undefined) db.active = patch.active;
    if (patch.displayPms !== undefined) db.display_pms = patch.displayPms;
    if (patch.displayBooking !== undefined) db.display_booking = patch.displayBooking;
    const { error } = await supabase.from("payment_methods").update(db).eq("id", id);
    if (error) showToast("Lưu không thành công: " + error.message, "error");
  }

  async function updateSettings(patch: Record<string, unknown>) {
    if (!canEdit) return;
    // NEGMONEY1-20261217: chan cuoi truoc khi ghi DB. NOMINUS2: da thu go dau tru thi khong ghi so duong con lai.
    if (patch.invoice_start !== undefined && minusInv.minusAttempt) { showToast(NEGATIVE_MONEY_ERROR, "error"); return; }
    if (patch.invoice_start !== undefined && !(Number(patch.invoice_start) >= 1)) {
      showToast("Số bắt đầu hoá đơn phải từ 1 trở lên — không được nhập số âm.", "error");
      return;
    }
    const { error } = await supabase
      .from("finance_settings")
      .upsert({ hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, ...patch }, { onConflict: "hotel_id" });
    if (error) showToast("Lưu không thành công: " + error.message, "error");
  }

  // ---------- Hoa don (FIN3): luu cai dat + logo + footer ----------
  // Luu 1 phan cai dat hoa don (merge — khong ghi de toan bo jsonb).
  async function saveInvSettings(patch: Partial<InvoiceSettings>) {
    if (!canEdit) return;
    const merged = { ...invSet, ...patch };
    setInvSet(merged);
    if (patch.suffix !== undefined) setInvSuffix(merged.suffix);
    await updateSettings({ invoice_settings: merged });
  }

  // Logo nam trong profile khach san — luu kieu merge (khong xay lai profile).
  async function saveLogoUrl(url: string) {
    if (!canEdit) return;
    const trimmed = url.trim();
    setLogoUrl(trimmed);
    const { error } = await supabase.from("hotels").update({ profile: { ...hotelProfile, logoUrl: trimmed } }).eq("id", HOTEL_ID);
    if (error) { showToast("Lưu logo không thành công: " + error.message, "error"); return; }
    setHotelProfile((p) => ({ ...p, logoUrl: trimmed }));
    showToast(trimmed ? "Đã lưu logo hoá đơn." : "Đã gỡ logo hoá đơn.", "success");
  }

  // Do dai text (bo the HTML) cua footer — khong dung regex.
  function footerTextLen(html: string): number {
    const tmp = document.createElement("div");
    tmp.innerHTML = html;
    return (tmp.textContent ?? "").length;
  }
  function placeCaretAtEnd(el: HTMLElement) {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }
  // Dong bo o soan thao footer vao state (ngon ngu dang chon).
  const syncFooter = () => {
    if (!canEdit) return;
    const html = footerRef.current?.innerHTML ?? "";
    setInvSet((prev) => ({ ...prev, [footerLang === "vi" ? "footerVi" : "footerEn"]: html }));
    setFooterLen(footerTextLen(html));
  };
  const onFooterInput = () => {
    const el = footerRef.current;
    if (!el) return;
    const html = el.innerHTML;
    // Qua 3000 ky tu text thi tra lai noi dung cu + dat con tro ve cuoi.
    if (footerTextLen(html) > 3000) {
      el.innerHTML = lastFooterHtml.current;
      placeCaretAtEnd(el);
      return;
    }
    lastFooterHtml.current = html;
    syncFooter();
  };
  const footerToolbar = () => {
    const btn = (label: ReactNode, title: string, onClick: () => void) => (
      <button
        type="button"
        disabled={!canEdit}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { if (!canEdit) return; onClick(); syncFooter(); }}
        title={title}
        className="flex h-8 min-w-8 cursor-pointer items-center justify-center rounded px-1.5 text-sm text-ink transition hover:bg-primary-soft active:scale-95"
      >
        {label}
      </button>
    );
    return (
      <div className="flex flex-wrap items-center gap-0.5 rounded-t-lg border border-b-0 border-line bg-[#eef1f5] px-1 py-1">
        {btn(<b>B</b>, "In đậm", () => document.execCommand("bold", false))}
        {btn(<i>I</i>, "In nghiêng", () => document.execCommand("italic", false))}
        {btn(<u>U</u>, "Gạch chân", () => document.execCommand("underline", false))}
        {btn(<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>, "Danh sách chấm", () => document.execCommand("insertUnorderedList", false))}
        {btn(<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><text x="1" y="9" fontSize="8">1</text><text x="1" y="15" fontSize="8">2</text><text x="1" y="21" fontSize="8">3</text><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /></svg>, "Danh sách số", () => document.execCommand("insertOrderedList", false))}
        {btn(<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>, "Chèn link", () => {
          const sel = window.getSelection();
          savedFooterRangeRef.current = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
          setFooterLinkUrl("");
          setShowFooterLink(true);
        })}
      </div>
    );
  };
  const insertFooterLink = () => {
    if (!canEdit) return;
    const url = footerLinkUrl.trim();
    if (!url) return;
    footerRef.current?.focus();
    const range = savedFooterRangeRef.current;
    if (range) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    document.execCommand("createLink", false, url);
    syncFooter();
    setShowFooterLink(false);
    setFooterLinkUrl("");
  };
  // Nap noi dung footer vao o soan thao khi doi ngon ngu / vua tai xong /
  // doi tab (o soan thao chi ton tai khi tab Invoices + sub-tab Invoice mo).
  useEffect(() => {
    if (footerRef.current && invSetLoaded) {
      const html = footerLang === "vi" ? invSet.footerVi : invSet.footerEn;
      footerRef.current.innerHTML = html;
      lastFooterHtml.current = html;
      setFooterLen(footerTextLen(html));
    }
  }, [footerLang, invSetLoaded, tab, invSub]);

  async function addCustom() {
    if (!canEdit) return;
    const name = newName.trim();
    if (!name) { showToast("Nhập tên phương thức trước đã.", "error"); return; }
    const code = slugFromName(name);
    if (!code) { showToast("Tên chưa tạo được mã — thử tên khác (chữ/số).", "error"); return; }
    if (code === "direct_bill" || name.toLowerCase() === "công nợ") { showToast("“Công nợ” không phải hình thức thu tiền — không tạo lại được.", "error"); return; }
    if (methods.some((m) => m.code === code)) { showToast(`Đã có phương thức mã “${code}” rồi — đặt tên khác.`, "error"); return; }
    setBusy(true);
    const sortOrder = Math.max(0, ...methods.map((m) => m.sortOrder)) + 10;
    const { data, error } = await supabase
      .from("payment_methods")
      .insert({ hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, code, name, kind: "custom", active: true, display_pms: true, display_booking: false, is_default: false, sort_order: sortOrder })
      .select("id")
      .single();
    setBusy(false);
    if (error || !data) { showToast("Thêm không thành công: " + (error?.message ?? ""), "error"); return; }
    setMethods((prev) => [...prev, { id: data.id as string, code, name, kind: "custom", active: true, displayPms: true, displayBooking: false, isDefault: false, sortOrder }]);
    setNewName("");
    showToast(`Đã thêm phương thức “${name}” — đã hiện trong ngăn ghi tiền.`, "success");
  }

  async function deleteMethod(m: MethodRow) {
    if (!canEdit) return;
    if (m.isDefault) return;
    // Chan xoa khi da co giao dich dung phuong thuc nay.
    const { count } = await supabase.from("folio_items").select("id", { count: "exact", head: true }).eq("hotel_id", HOTEL_ID).eq("method", m.code);
    if ((count ?? 0) > 0) {
      showToast(`Không xoá được “${m.name}” — đã có ${count} giao dịch dùng phương thức này. Tắt công tắc để ẩn khỏi ngăn ghi tiền thay vì xoá.`, "error");
      return;
    }
    const { error } = await supabase.from("payment_methods").delete().eq("id", m.id);
    if (error) { showToast("Xoá không thành công: " + error.message, "error"); return; }
    setMethods((prev) => prev.filter((x) => x.id !== m.id));
    showToast(`Đã xoá phương thức “${m.name}”.`, "success");
  }

  // Nguon gan duoc: la cay Sources, tru nut nhom + 2 dong con "Hinh thuc thu tien".
  const assignableSources = sources.filter((s) => !s.isGroup && !s.code.endsWith("-hotel-collect") && !s.code.endsWith("-channel-collect"));
  const primarySources = assignableSources.filter((s) => s.kind === "primary");
  const thirdSources = assignableSources.filter((s) => s.kind === "third_party");
  const assignTax = taxes.find((t) => t.id === assignTaxId) ?? null;
  const menuTax = taxMenu ? taxes.find((t) => t.id === taxMenu.id) ?? null : null;
  // 1 thue chi thuoc 1 loai: da gan theo san pham thi khong gan them theo
  // nguon (VAT10 la thue san pham — khong bao gio gan vao nguon phong),
  // va nguoc lai. Thue moi chua gan thi mo ca 2 o — tick 1 ben se khoa ben kia.
  const assignCanSource = assignTax !== null && assignTax.availableFor.includes("reservations") && !productAssigns.some((a) => a.taxId === assignTax.id);
  const assignCanProduct = assignTax !== null && assignTax.availableFor.includes("products") && !sourceAssigns.some((a) => a.taxId === assignTax.id);

  const cards = methods.filter((m) => m.kind === "card_brand");
  const bank = methods.find((m) => m.kind === "bank_transfer");
  const alternatives = methods.filter((m) => m.kind === "alternative");
  const customs = methods.filter((m) => m.kind === "custom" && m.code !== "card");
  const nextInv = invStart >= 1 ? formatInvoiceNumber(invCount + 1, invPrefix, invStart, invSuffix) : "— (số bắt đầu chưa hợp lệ)"; // NEGMONEY1-20261217
  // Tick "Display in" o hang Accept credit cards = bat/tat cho TAT CA hang the
  // (khong co cot rieng cho muc nay — dung lai ham luu cua tung hang).
  const allCardsPms = cards.length > 0 && cards.every((m) => m.displayPms);
  const allCardsBooking = cards.length > 0 && cards.every((m) => m.displayBooking);
  function setAllBrandsDisplay(field: "displayPms" | "displayBooking", value: boolean) {
    if (!canEdit) return;
    cards.forEach((m) => void updateMethod(m.id, field === "displayPms" ? { displayPms: value } : { displayBooking: value }));
  }

  if (!perms.loading && !canViewFinance) {
    return (
      <div className="mx-auto w-[80%] py-6 text-sm">
        <h1 className="text-2xl font-bold text-ink">Finance</h1>
        <p className="mt-4 rounded-lg bg-warning-soft px-4 py-3">Vai của bạn không có quyền xem Finance. Quản lý tòa/Admin sửa được; kế toán chỉ xem.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-[80%] py-6 text-sm">
      <h1 className="text-2xl font-bold text-ink">Finance</h1>

      {loading ? (
        <p className="mt-4 rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Đang tải...</p>
      ) : sqlMissing ? (
        <div className="mt-4 rounded-lg bg-warning-soft px-4 py-3">
          <p className="font-semibold text-warning">Chưa có dữ liệu Finance.</p>
          <p className="mt-1 text-muted">Chạy file SQL FIN1 (File-FIN1-finance.sql) trong Supabase SQL Editor trước, rồi tải lại trang.</p>
        </div>
      ) : (
        <>
          <div className="mt-4 inline-flex rounded-full bg-[#eef1f5] p-1">
            <button onClick={() => setTab("methods")} className={tabBtn(tab === "methods")}>Payment Methods</button>
            <button onClick={() => setTab("invoices")} className={tabBtn(tab === "invoices")}>Invoices and documents</button>
            <button onClick={() => setTab("currencies")} className={tabBtn(tab === "currencies")}>Currencies</button>
            <button onClick={() => setTab("taxes")} className={tabBtn(tab === "taxes")}>Taxes and Fees</button>
          </div>

          {tab === "methods" && (
            <div className="mt-4">
              <div className="flex gap-6 border-b border-line">
                <button onClick={() => setSub("card")} className={subBtn(sub === "card")}>Credit card</button>
                <button onClick={() => setSub("bank")} className={subBtn(sub === "bank")}>Bank transfer</button>
                <button onClick={() => setSub("alternative")} className={subBtn(sub === "alternative")}>Alternative</button>
                <button onClick={() => setSub("custom")} className={subBtn(sub === "custom")}>Custom</button>
              </div>

              {(sub === "card" || sub === "alternative") && (
                <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-[#bfd4fe] bg-primary-soft px-4 py-3">
                  <span className="text-primary"><InfoIcon /></span>
                  <p className="min-w-0 flex-1 text-sm text-ink">Chưa có cổng thanh toán — mọi phương thức ở đây chỉ để GHI LẠI tiền đã thu, chưa trừ thẻ thật. Trừ thẻ thật cần cổng thanh toán (làm ở GĐ5 với OnePay/VietQR).</p>
                  <button onClick={() => showToast("Cổng thanh toán (OnePay/VietQR) làm ở GĐ5 — hiện tại mọi phương thức chỉ ghi lại.", "info")} className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover active:scale-95">Thiết lập ngay</button>
                </div>
              )}

              {sub === "card" && (
                <div className="mt-4 space-y-3">
                  <p className="text-sm text-muted">Cần cổng thanh toán mới trừ thẻ thật — hiện tại thẻ chỉ ghi lại như tiền mặt (lễ tân trừ qua máy POS rồi ghi nhận vào đây).</p>
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3">
                    <Switch disabled={!canEdit} on={acceptCards} onToggle={() => { setAcceptCards(!acceptCards); void updateSettings({ accept_credit_cards: !acceptCards }); }} label="Bật/tắt nhận thẻ" />
                    <span className="font-semibold text-ink">Accept credit cards</span>
                    <span className="ml-auto flex flex-wrap items-center gap-3">
                      <span className="text-xs text-muted">Display in</span>
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={allCardsPms} onChange={(e) => setAllBrandsDisplay("displayPms", e.target.checked)} />
                        Cloudbeds PMS
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={allCardsBooking} onChange={(e) => setAllBrandsDisplay("displayBooking", e.target.checked)} />
                        Booking engine and links
                      </label>
                    </span>
                  </div>
                  {!acceptCards && <p className="text-xs text-muted">Đang tắt — mọi phương thức thẻ sẽ ẩn khỏi ngăn ghi tiền.</p>}
                  <div className="flex flex-wrap items-center gap-4 rounded-lg bg-[#f0f3f7] px-4 py-3">
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                      <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={saveCards} onChange={(e) => { setSaveCards(e.target.checked); void updateSettings({ save_credit_cards: e.target.checked }); }} />
                      Save credit cards
                    </label>
                    <span className="text-muted" title="Lưu thông tin thẻ của khách để dùng cho lần sau — chỉ lưu, chưa trừ tiền khi chưa có cổng thanh toán."><InfoIcon /></span>
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                      <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={requireCvv} onChange={(e) => { setRequireCvv(e.target.checked); void updateSettings({ require_cvv: e.target.checked }); }} />
                      Require CVV code
                    </label>
                    <span className="text-muted" title="Bắt nhập mã CVV khi lưu thẻ — chỉ lưu, chưa trừ tiền khi chưa có cổng thanh toán."><InfoIcon /></span>
                    <button onClick={() => showToast("“Save credit cards” lưu thông tin thẻ của khách để dùng cho lần sau; “Require CVV code” bắt nhập mã CVV khi lưu thẻ. Cả 2 chỉ là cài đặt — có tác dụng khi đã có cổng thanh toán (GĐ5).", "info")} title="Giải thích 2 cài đặt này" className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-surface hover:text-ink active:scale-95"><PencilIcon /></button>
                  </div>
                  <p className="text-xs text-muted">2 mục trên chỉ lưu cài đặt — chưa có tác dụng trừ tiền khi chưa có cổng thanh toán.</p>
                  <div className="pt-1">
                    <div className="font-semibold text-ink">Hãng thẻ</div>
                    <p className="mt-1 text-xs text-muted">Mỗi hãng 1 công tắc + chọn nơi hiển thị (PMS là ngăn ghi tiền trong PMS, Booking engine là trang đặt online).</p>
                    <div className="mt-2 space-y-2">
                      {cards.map((m) => (
                        <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3">
                          <Switch disabled={!canEdit} on={m.active} onToggle={() => void updateMethod(m.id, { active: !m.active })} label={`Bật/tắt ${m.name}`} />
                          <BrandBadge code={m.code} />
                          <span className="font-semibold text-ink">{m.name}</span>
                          {m.active && <DisplayIn disabled={!canEdit} m={m} onChange={(patch) => void updateMethod(m.id, patch)} />}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {sub === "bank" && bank && (
                <div className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3">
                    <Switch disabled={!canEdit} on={bank.active} onToggle={() => void updateMethod(bank.id, { active: !bank.active })} label="Bật/tắt chuyển khoản ngân hàng" />
                    <span className="font-semibold text-ink">Chuyển khoản ngân hàng</span>
                    {bank.active && <DisplayIn disabled={!canEdit} m={bank} onChange={(patch) => void updateMethod(bank.id, patch)} />}
                  </div>
                  <p className="text-xs text-muted">Bật thì khách đặt online thấy thông tin tài khoản dưới đây; tắt thì ẩn khỏi ngăn ghi tiền và trang đặt online.</p>
                  <div className="rounded-lg border border-line bg-surface px-4 py-3">
                    <label className="block">
                      <span className="font-medium text-ink">Thông tin tài khoản nhận tiền (hiện cho khách khi đặt online)</span>
                      <textarea disabled={!canEdit}
                        value={bankDetails}
                        onChange={(e) => setBankDetails(e.target.value)}
                        onBlur={() => void updateSettings({ bank_details: bankDetails.trim() || null })}
                        rows={3}
                        placeholder="Ví dụ: Vietcombank — 0123456789 — CTY TNHH CITYHOUSE"
                        className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
                      />
                    </label>
                  </div>
                </div>
              )}

              {sub === "alternative" && (
                <div className="mt-4 space-y-3">
                  <p className="text-sm text-muted">Cần cổng thanh toán mới trừ tiền qua ví thật — hiện tại chỉ ghi lại.</p>
                  {alternatives.map((m) => (
                    <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3">
                      <Switch disabled={!canEdit} on={m.active} onToggle={() => void updateMethod(m.id, { active: !m.active })} label={`Bật/tắt ${m.name}`} />
                      <BrandBadge code={m.code} />
                      <span className="font-semibold text-ink">{m.name}</span>
                      {m.active && <DisplayIn disabled={!canEdit} m={m} onChange={(patch) => void updateMethod(m.id, patch)} />}
                    </div>
                  ))}
                </div>
              )}

              {sub === "custom" && (
                <div className="mt-4 space-y-3">
                  <p className="text-sm text-muted">Custom payment methods are record-only and only appear when adding payments within the PMS — chỉ ghi lại, không trừ tiền.</p>
                  <div className="flex flex-wrap gap-2">
                    <input disabled={!canEdit}
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void addCustom(); }}
                      placeholder="Tên phương thức mới (vd: Ví MoMo)"
                      className="min-w-56 flex-1 rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
                    />
                    <button onClick={() => void addCustom()} disabled={!canEdit || (busy)} className="rounded-lg px-3 py-2 text-sm font-semibold text-primary transition hover:bg-primary-soft active:scale-95 disabled:opacity-50">+ Add custom method</button>
                  </div>
                  <div className="space-y-2">
                    {customs.map((m) => (
                      <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3">
                        <Switch disabled={!canEdit} on={m.active} onToggle={() => void updateMethod(m.id, { active: !m.active })} label={`Bật/tắt ${m.name}`} />
                        <span className="font-semibold text-ink">{m.name}</span>
                        {m.isDefault ? (
                          <span className="ml-auto text-xs text-muted">Mặc định — không xoá được</span>
                        ) : (
                          <button disabled={!canEdit} onClick={() => void deleteMethod(m)} title={`Xoá ${m.name}`} className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger active:scale-95"><TrashIcon /></button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "invoices" && (
            <div className="mt-4">
              <div className="flex gap-6 border-b border-line">
                <button onClick={() => setInvSub("invoice")} className={subBtn(invSub === "invoice")}>Invoice</button>
                <button onClick={() => setInvSub("proforma")} className={subBtn(invSub === "proforma")}>Pro Forma</button>
                <button onClick={() => setInvSub("credit")} className={subBtn(invSub === "credit")}>Credit Note</button>
                <button onClick={() => setInvSub("receipt")} className={subBtn(invSub === "receipt")}>Receipt</button>
              </div>

              {invSub === "invoice" && (
                <div className="mt-4 space-y-4">
                  {/* Header logo */}
                  <div className="rounded-lg border border-line bg-surface px-4 py-4">
                    <div className="font-semibold text-ink">Header logo</div>
                    <div className="mt-3 flex items-start gap-4">
                      {logoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={logoUrl} alt="Logo khách sạn" className="h-20 w-20 shrink-0 rounded-lg border border-line object-contain" />
                      ) : (
                        <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-dashed border-line text-center text-xs text-muted">Chưa có logo</div>
                      )}
                      <div className="min-w-0 flex-1">
                        <label className="block">
                          <span className="font-medium text-ink">Link ảnh logo</span>
                          <input disabled={!canEdit}
                            value={logoUrl}
                            onChange={(e) => setLogoUrl(e.target.value)}
                            onBlur={() => void saveLogoUrl(logoUrl)}
                            placeholder="Dán link ảnh (https://...)"
                            className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
                          />
                        </label>
                        <p className="mt-1 text-xs text-muted">Logo hiện trên đầu hoá đơn in. Tải ảnh thật lên / cắt ảnh làm ở Vòng B — ở đây chỉ nhập link ảnh.</p>
                        {logoUrl && <button disabled={!canEdit} onClick={() => void saveLogoUrl("")} className="mt-2 text-sm font-medium text-danger transition hover:brightness-95 active:scale-95">Gỡ logo</button>}
                      </div>
                    </div>
                  </div>

                  {/* Invoice settings */}
                  <div className="rounded-lg border border-line bg-surface px-4 py-4">
                    <div className="font-semibold text-ink">Invoice settings</div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="font-medium text-ink">Default language</span>
                        <select disabled={!canEdit} value={invSet.defaultLanguage} onChange={(e) => void saveInvSettings({ defaultLanguage: e.target.value as "vi" | "en" })} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                          <option value="vi">Tiếng Việt</option>
                          <option value="en">English</option>
                        </select>
                      </label>
                      <label className="flex cursor-pointer items-end gap-2 pb-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.useGuestLanguage} onChange={(e) => void saveInvSettings({ useGuestLanguage: e.target.checked })} />
                        Use guest language if available
                      </label>
                    </div>
                    <p className="mt-1 text-xs text-muted">Ngôn ngữ hoá đơn theo khách chỉ lưu ở đây — in hoá đơn theo ngôn ngữ khách làm ở đợt sau, hiện tại hoá đơn in bằng tiếng Việt.</p>
                    <div className="mt-3">
                      <span className="font-medium text-ink">Generate invoice</span>
                      <div className="mt-1 flex gap-4">
                        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                          <input disabled={!canEdit} type="radio" name="genMode" className="h-4 w-4 accent-primary" checked={invSet.generateMode === "automatic"} onChange={() => void saveInvSettings({ generateMode: "automatic" })} />
                          Automatically
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                          <input disabled={!canEdit} type="radio" name="genMode" className="h-4 w-4 accent-primary" checked={invSet.generateMode === "manual"} onChange={() => void saveInvSettings({ generateMode: "manual" })} />
                          Manually
                        </label>
                      </div>
                      {invSet.generateMode === "automatic" && <p className="mt-1 text-xs text-muted">Chưa tự sinh hoá đơn — vẫn tạo hoá đơn tay như trước (tự sinh làm ở GĐ4).</p>}
                    </div>
                  </div>

                  {/* Invoice title and sequence */}
                  <div className="rounded-lg border border-line bg-surface px-4 py-4">
                    <div className="font-semibold text-ink">Invoice title and sequence</div>
                    <p className="mt-1 text-sm text-muted">Số hoá đơn tự tăng theo khách sạn: số mới = tiền tố + (số bắt đầu + số hoá đơn đã có), đệm 4 số, thêm hậu tố vào cuối. Hoá đơn đã tạo giữ nguyên số — đổi cài đặt chỉ áp dụng cho hoá đơn mới.</p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="font-medium text-ink">Title *</span>
                        <input disabled={!canEdit}
                          value={titleLang === "vi" ? invSet.titleVi : invSet.titleEn}
                          onChange={(e) => { const v = e.target.value; setInvSet((p) => ({ ...p, [titleLang === "vi" ? "titleVi" : "titleEn"]: v })); }}
                          onBlur={() => void saveInvSettings({})}
                          className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
                        />
                      </label>
                      <label className="block">
                        <span className="font-medium text-ink">Language</span>
                        <select disabled={!canEdit} value={titleLang} onChange={(e) => setTitleLang(e.target.value as "vi" | "en")} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                          <option value="vi">Tiếng Việt</option>
                          <option value="en">English</option>
                        </select>
                      </label>
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      <label className="block">
                        <span className="font-medium text-ink">Prefix</span>
                        <input disabled={!canEdit}
                          value={invPrefix}
                          onChange={(e) => setInvPrefix(e.target.value)}
                          onBlur={() => void updateSettings({ invoice_prefix: invPrefix.trim() || "HD-" })}
                          className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
                        />
                      </label>
                      <label className="block">
                        <span className="font-medium text-ink">Starting index number</span>
                        <input onKeyDown={minusInv.keyDown} onBeforeInput={minusInv.beforeInput} onPaste={minusInv.paste} onDrop={minusInv.drop} onInput={minusInvInput}
                          type="number"
                          min={1}
                          value={invStart}
                          disabled={!canEdit || (invCount > 0)}
                          aria-invalid={!(invStart >= 1) || minusInv.minusAttempt}
                          onChange={(e) => setInvStart(Number(e.target.value))}
                          onBlur={() => {
                            if (minusInv.minusAttempt) { showToast(NEGATIVE_MONEY_ERROR, "error"); return; }
                            if (!(invStart >= 1)) { showToast("Số bắt đầu hoá đơn phải từ 1 trở lên — không được nhập số âm.", "error"); return; }
                            void updateSettings({ invoice_start: invStart });
                          }}
                          className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none disabled:opacity-50 ${!(invStart >= 1) ? "border-danger focus:border-danger" : "border-line focus:border-primary"}`}
                        />
                        {(!(invStart >= 1) || minusInv.minusAttempt) && <span className="mt-1 block text-xs font-medium text-danger">{minusInv.minusAttempt ? NEGATIVE_MONEY_ERROR : "Số bắt đầu phải từ 1 trở lên — không được nhập số âm."}</span>}
                      </label>
                      <label className="block">
                        <span className="font-medium text-ink">Suffix</span>
                        <input disabled={!canEdit}
                          value={invSuffix}
                          onChange={(e) => setInvSuffix(e.target.value)}
                          onBlur={() => void saveInvSettings({ suffix: invSuffix.trim() })}
                          placeholder="vd: -POST (để trống = không có)"
                          className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary"
                        />
                      </label>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-4 border-t border-line pt-3">
                      <span className="font-medium text-ink">Hoá đơn mới tiếp theo</span>
                      <b className="text-ink">{nextInv}</b>
                    </div>
                    {invCount > 0 && <p className="mt-2 text-xs text-muted">Khách sạn đã có {invCount} hoá đơn nên số bắt đầu bị khoá — đổi số bắt đầu lúc này không làm đổi số hoá đơn cũ.</p>}
                    <p className="mt-1 text-xs text-muted">Phiếu điều chỉnh (credit note) khi huỷ hoá đơn dùng chung dãy số này.</p>
                  </div>

                  {/* Invoice details */}
                  <div className="rounded-lg border border-line bg-surface px-4 py-4">
                    <div className="font-semibold text-ink">Invoice details</div>
                    <div className="mt-3 space-y-2">
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.showPropertyDetails} onChange={(e) => void saveInvSettings({ showPropertyDetails: e.target.checked })} />
                        Show property details
                      </label>
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.showCompanyDetails} onChange={(e) => void saveInvSettings({ showCompanyDetails: e.target.checked })} />
                        Show company details
                      </label>
                      <p className="-mt-1 pl-6 text-xs text-muted">Chưa có thông tin công ty riêng trong PMS nên ô này hiện chỉ lưu — chưa hiện thêm gì trên hoá đơn.</p>
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.showRoomColumn} onChange={(e) => void saveInvSettings({ showRoomColumn: e.target.checked })} />
                        Show room number column
                      </label>
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.showTaxSpecifics} onChange={(e) => void saveInvSettings({ showTaxSpecifics: e.target.checked })} />
                        Show tax/fee specifics
                      </label>
                      <p className="-mt-1 pl-6 text-xs text-muted">Tắt thì hoá đơn chỉ hiện bảng Tổng hợp VAT, không hiện từng dòng VAT trong bảng kê.</p>
                    </div>
                  </div>

                  {/* Date display + cac o tick */}
                  <div className="rounded-lg border border-line bg-surface px-4 py-4">
                    <div className="font-semibold text-ink">Date display</div>
                    <label className="mt-3 block max-w-xs">
                      <select disabled={!canEdit} value={invSet.dateDisplay} onChange={(e) => void saveInvSettings({ dateDisplay: e.target.value as "transaction" })} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                        <option value="transaction">Transaction date</option>
                      </select>
                    </label>
                    <p className="mt-1 text-xs text-muted">Hoá đơn hiện ngày giao dịch (ngày tạo hoá đơn).</p>
                    <div className="mt-4 space-y-2">
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.compactInvoices} onChange={(e) => void saveInvSettings({ compactInvoices: e.target.checked })} />
                        Use compact invoices
                      </label>
                      <p className="-mt-1 pl-6 text-xs text-muted">Chỉ lưu trong đợt này — trang in chưa gộp các đêm tiền phòng thành 1 dòng.</p>
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.showDueDate} onChange={(e) => void saveInvSettings({ showDueDate: e.target.checked })} />
                        Show invoice due date
                      </label>
                      <p className="-mt-1 pl-6 text-xs text-muted">Chỉ lưu — chưa hiện hạn thanh toán trên hoá đơn.</p>
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.useGuestDocNumber} onChange={(e) => void saveInvSettings({ useGuestDocNumber: e.target.checked })} />
                        Use guest&apos;s Document Number
                      </label>
                      <p className="-mt-1 pl-6 text-xs text-muted">Chỉ lưu — PMS chưa nhập CCCD/số giấy tờ khách.</p>
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.showPackageBreakdown} onChange={(e) => void saveInvSettings({ showPackageBreakdown: e.target.checked })} />
                        Show package breakdown option
                      </label>
                      <p className="-mt-1 pl-6 text-xs text-muted">Chỉ lưu — PMS chưa có gói dịch vụ.</p>
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={invSet.allowPending} onChange={(e) => void saveInvSettings({ allowPending: e.target.checked })} />
                        Allow invoicing pending transactions
                      </label>
                      <p className="-mt-1 pl-6 text-xs text-muted">Tắt thì ngăn tạo hoá đơn không cho chọn dòng chờ ghi (đêm chưa tới / dịch vụ chưa chốt).</p>
                    </div>
                  </div>

                  {/* Invoice Footer */}
                  <div className="rounded-lg border border-line bg-surface px-4 py-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="font-semibold text-ink">Invoice Footer</div>
                      <select disabled={!canEdit} value={footerLang} onChange={(e) => setFooterLang(e.target.value as "vi" | "en")} className="rounded-lg border border-line bg-surface px-2 py-1.5 text-xs outline-none focus:border-primary">
                        <option value="vi">Tiếng Việt</option>
                        <option value="en">English</option>
                      </select>
                    </div>
                    <div className="mt-3">
                      {footerToolbar()}
                      <div
                        ref={footerRef}
                        contentEditable={canEdit}
                        suppressContentEditableWarning
                        onInput={onFooterInput}
                        onBlur={() => { const html = footerRef.current?.innerHTML ?? ""; void saveInvSettings({ [footerLang === "vi" ? "footerVi" : "footerEn"]: html } as Partial<InvoiceSettings>); }}
                        className="min-h-36 rounded-b-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-primary"
                      />
                      {showFooterLink && (
                        <div className="mt-2 flex gap-2">
                          <input disabled={!canEdit} className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-primary" value={footerLinkUrl} onChange={(e) => setFooterLinkUrl(e.target.value)} placeholder="Dán link (https://...)" onKeyDown={(e) => { if (e.key === "Enter") insertFooterLink(); }} />
                          <button disabled={!canEdit} onClick={insertFooterLink} className="cb-btn-primary shrink-0 px-3 py-1.5 text-xs transition hover:brightness-95 active:scale-95">Chèn link</button>
                          <button onClick={() => setShowFooterLink(false)} className="cb-btn-ghost shrink-0 px-3 py-1.5 text-xs transition hover:brightness-95 active:scale-95">Huỷ</button>
                        </div>
                      )}
                      <div className="mt-0.5 flex justify-between gap-2 text-[11px] text-muted">
                        <span>Hiện cuối trang in hoá đơn.</span>
                        <span className="shrink-0">{footerLen} / 3000</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {invSub === "proforma" && (
                <div className="mt-4 rounded-lg border border-line bg-surface px-4 py-4">
                  <div className="font-semibold text-ink">Pro Forma</div>
                  <p className="mt-1 text-sm text-muted">Dùng chung cài đặt ở tab Invoice (tiêu đề, dãy số, logo, footer).</p>
                  <p className="mt-1 text-sm text-muted">PMS chưa tạo được pro forma — hoá đơn tạm tính chưa làm trong đợt này.</p>
                </div>
              )}

              {invSub === "credit" && (
                <div className="mt-4 rounded-lg border border-line bg-surface px-4 py-4">
                  <div className="font-semibold text-ink">Credit Note</div>
                  <p className="mt-1 text-sm text-muted">Phiếu điều chỉnh dùng chung tiêu đề + dãy số với hoá đơn — khi huỷ 1 hoá đơn, phiếu điều chỉnh lấy số tiếp theo trong dãy.</p>
                  <div className="mt-3 space-y-1 text-sm">
                    <div className="flex justify-between gap-4"><span className="text-muted">Tiêu đề hoá đơn</span><span className="font-medium text-ink">{invSet.titleVi || "HOÁ ĐƠN"}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-muted">Tiền tố</span><span className="font-medium text-ink">{invPrefix || "—"}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-muted">Hậu tố</span><span className="font-medium text-ink">{invSuffix || "—"}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-muted">Hoá đơn mới tiếp theo</span><b className="text-ink">{nextInv}</b></div>
                  </div>
                  <p className="mt-2 text-xs text-muted">Trên bản in, phiếu điều chỉnh vẫn ghi “PHIẾU ĐIỀU CHỈNH” và số của hoá đơn bị huỷ.</p>
                </div>
              )}

              {invSub === "receipt" && (
                <div className="mt-4 rounded-lg border border-line bg-surface px-4 py-4">
                  <div className="font-semibold text-ink">Receipt</div>
                  <p className="mt-1 text-sm text-muted">Dùng chung cài đặt ở tab Invoice (tiêu đề, dãy số, logo, footer).</p>
                  <p className="mt-1 text-sm text-muted">PMS chưa tạo được phiếu thu — phiếu thu là mục bắt buộc trước khi chạy thật, làm ở đợt sau.</p>
                </div>
              )}
            </div>
          )}

          {tab === "currencies" && (
            <div className="mt-4 rounded-lg border border-line bg-surface px-4 py-4">
              <div className="font-semibold text-ink">Tiền tệ chính</div>
              <p className="mt-1 text-sm text-muted">Mỗi khách sạn chọn 1 tiền tệ chính: VND hoặc USD. Mọi giá, đơn và Folio của khách sạn tính theo tiền tệ này. Chưa có quản lý tỉ giá ngoại tệ.</p>
              <div className="mt-4">
                <CurrencySelector hotelId={HOTEL_ID} currency={currency} onChanged={setCurrency} />
              </div>
            </div>
          )}
        </>
      )}

          {tab === "taxes" && (
            <div className="mt-4 space-y-3">
              <p className="text-sm text-muted">Thuế và phí tính cho đặt phòng — tạo ra chưa tính gì, chỉ tính khi đã gán vào nguồn đặt phòng (tiền phòng) hoặc sản phẩm (dịch vụ).</p>
              <p className="text-sm text-muted">
                Đã tạo thuế/phí? Nó chưa được tính cho tới khi bạn gán vào nguồn đặt phòng.{" "}
                <Link href={`/${HOTEL_ID}/property`} className="font-medium text-primary hover:underline">Tới nguồn đặt phòng &gt;</Link>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => { minusTax.reset(); setTaxForm(emptyTaxForm()); setAssignTaxId(null); }}
                  className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover active:scale-95"
                >+ New tax or fee</button>
                {taxForm && (
                  <button onClick={() => setTaxForm(null)} className="cb-btn-ghost px-4 py-2 text-sm">Huỷ</button>
                )}
              </div>

              {taxForm && (
                <div className="rounded-lg border border-line bg-surface px-4 py-4">
                  <div className="font-semibold text-ink">{taxForm.id ? "Sửa thuế/phí" : "Thuế/phí mới"}</div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className="font-medium text-ink">Type *</span>
                      <select value={taxForm.type} disabled={!canEdit || (taxForm.id !== null)} onChange={(e) => setTaxForm({ ...taxForm, type: e.target.value as "tax" | "fee" })} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary disabled:opacity-60">
                        <option value="tax">Tax</option>
                        <option value="fee">Fee</option>
                      </select>
                      {taxForm.id !== null && <span className="mt-1 block text-xs text-muted">Loại thuế không đổi được sau khi tạo (theo Cloudbeds).</span>}
                    </label>
                    <label className="block">
                      <span className="font-medium text-ink">Title *</span>
                      <input disabled={!canEdit} value={taxForm.title} onChange={(e) => setTaxForm({ ...taxForm, title: e.target.value })} placeholder="Ví dụ: 8%" className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary" />
                      <span className="mt-1 block text-xs text-muted">Mã tự sinh từ tên: {slugFromName(taxForm.title) || "—"}</span>
                    </label>
                    <label className="block">
                      <span className="font-medium text-ink">Amount *</span>
                      <div className="mt-1 flex gap-2">
                        <input disabled={!canEdit} onKeyDown={minusTax.keyDown} onBeforeInput={minusTax.beforeInput} onPaste={minusTax.paste} onDrop={minusTax.drop} onInput={minusTaxInput} type="text" inputMode="decimal" value={taxForm.amountType === "fixed" ? formatMoneyInput(taxForm.amount, currency) : taxForm.amount} aria-invalid={isNegativeMoneyText(taxForm.amount)} onChange={(e) => setTaxForm({ ...taxForm, amount: taxForm.amountType === "fixed" ? moneyInputText(e.target.value, currency) : unsignedDecimalText(e.target.value) })} className={`w-full rounded-lg border bg-surface px-3 py-2 text-sm outline-none ${isNegativeMoneyText(taxForm.amount) ? "border-danger focus:border-danger" : "border-line focus:border-primary"}`} />
                        <select disabled={!canEdit} value={taxForm.amountType} onChange={(e) => setTaxForm({ ...taxForm, amountType: e.target.value as "percent" | "fixed" })} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                          <option value="percent">Percent</option>
                          <option value="fixed">Fixed</option>
                        </select>
                      </div>
                      {(isNegativeMoneyText(taxForm.amount) || minusTax.minusAttempt) && <span className="mt-1 block text-xs font-medium text-danger">{NEGATIVE_MONEY_ERROR}</span>}
                      {taxForm.amountType === "fixed" && <span className="mt-1 block text-xs text-muted">Thuế/phí cố định lưu ở đây, chưa tự tính trong đợt này — chỉ thuế % mới tự tính.</span>}
                    </label>
                    <label className="block">
                      <span className="font-medium text-ink">Classification</span>
                      <select disabled={!canEdit} value={taxForm.classification} onChange={(e) => setTaxForm({ ...taxForm, classification: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                        {TAX_CLASSIFICATIONS.map((c) => (<option key={c} value={c}>{c}</option>))}
                      </select>
                    </label>
                    {taxForm.amountType === "percent" && (
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                        <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={taxForm.category === "inclusive"} onChange={(e) => setTaxForm({ ...taxForm, category: e.target.checked ? "inclusive" : "exclusive" })} />
                        Gồm trong giá (Included in price)
                      </label>
                    )}
                    {taxForm.amountType === "percent" && taxForm.category === "exclusive" && (
                      <label className="block">
                        <span className="font-medium text-ink">Tính trên giá</span>
                        <select disabled={!canEdit} value={taxForm.chargeBase} onChange={(e) => setTaxForm({ ...taxForm, chargeBase: e.target.value as "net" | "gross" })} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary">
                          <option value="net">Net</option>
                          <option value="gross">Gross</option>
                        </select>
                        <span className="mt-1 block text-xs text-muted">Đợt này engine dùng Net — với món thêm của mình Net = Gross nên không khác.</span>
                      </label>
                    )}
                  </div>
                  <div className="mt-3">
                    <span className="font-medium text-ink">Available for</span>
                    <div className="mt-1 flex flex-wrap gap-4">
                      {(["reservations", "products", "on_top_of_fee", "on_top_of_tax"] as const).map((k) => (
                        <label key={k} className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                          <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={taxForm.availableFor.includes(k)} onChange={(e) => setTaxForm({ ...taxForm, availableFor: e.target.checked ? [...taxForm.availableFor, k] : taxForm.availableFor.filter((x) => x !== k) })} />
                          {AVAIL_LABELS[k]}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-4">
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                      <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={taxForm.onTopOfFees} onChange={(e) => setTaxForm({ ...taxForm, onTopOfFees: e.target.checked })} />
                      Cộng dồn lên phí (On top of fees)
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                      <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={taxForm.onTopOfTaxes} onChange={(e) => setTaxForm({ ...taxForm, onTopOfTaxes: e.target.checked })} />
                      Cộng dồn lên thuế (On top of taxes)
                    </label>
                  </div>
                  {(taxForm.onTopOfFees || taxForm.onTopOfTaxes) && (
                    <p className="mt-2 text-xs text-muted">Thuế cộng dồn chưa tự tính trong đợt này — chỉ lưu.</p>
                  )}
                  <div className="mt-4 flex gap-2">
                    <button onClick={() => void saveTaxForm()} disabled={!canEdit || (taxBusy || minusTax.minusAttempt || isNegativeMoneyText(taxForm.amount))} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover active:scale-95 disabled:opacity-50">{taxBusy ? "Đang lưu..." : "Lưu"}</button>
                    <button onClick={() => setTaxForm(null)} className="cb-btn-ghost px-4 py-2 text-sm">Huỷ</button>
                  </div>
                </div>
              )}

              {taxMissing ? (
                <div className="rounded-lg bg-warning-soft px-4 py-3">
                  <p className="font-semibold text-warning">Chưa có dữ liệu thuế.</p>
                  <p className="mt-1 text-muted">Chạy file SQL FIN2 (File-FIN2-thue.sql) trong Supabase SQL Editor trước, rồi tải lại trang.</p>
                </div>
              ) : !taxLoaded ? (
                <p className="rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Đang tải thuế...</p>
              ) : taxes.length === 0 ? (
                <p className="rounded-lg bg-[var(--nui-bg)] px-3 py-3 text-muted">Chưa có thuế/phí nào — bấm “+ New tax or fee” để tạo (ví dụ VAT 8% gồm trong giá phòng, VAT 10% cộng thêm trên dịch vụ).</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                  <table className="w-full min-w-[980px] text-sm">
                    <thead>
                      <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                        <th className="px-3 py-2 font-semibold">Type</th>
                        <th className="px-3 py-2 font-semibold">Title</th>
                        <th className="px-3 py-2 font-semibold">Category</th>
                        <th className="px-3 py-2 font-semibold">Available for</th>
                        <th className="px-3 py-2 font-semibold">Classification</th>
                        <th className="px-3 py-2 font-semibold">Amount</th>
                        <th className="px-3 py-2 font-semibold">On top of fees</th>
                        <th className="px-3 py-2 font-semibold">On top of taxes</th>
                        <th className="px-3 py-2 font-semibold">Code</th>
                        <th className="w-10 px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {taxes.map((t) => (
                        <tr key={t.id} className={`border-b border-line last:border-0 ${t.active ? "" : "opacity-55"}`}>
                          <td className="px-3 py-2">{t.type === "tax" ? "Tax" : "Fee"}</td>
                          <td className="px-3 py-2 font-medium text-ink">{t.title}{!t.active && <span className="ml-2 rounded-full bg-[var(--nui-bg)] px-2 py-0.5 text-xs text-muted">Đã tắt</span>}</td>
                          <td className="px-3 py-2">{t.category === "inclusive" ? "Inclusive" : "Exclusive"}</td>
                          <td className="px-3 py-2">{t.availableFor.map((a) => AVAIL_LABELS[a] ?? a).join(", ") || "—"}</td>
                          <td className="px-3 py-2">{t.classification}</td>
                          <td className="px-3 py-2">{t.amountType === "percent" ? `${t.amount}%` : formatMoney(t.amount, currency)}</td>
                          <td className="px-3 py-2">{t.onTopOfFees ? "Yes" : "No"}</td>
                          <td className="px-3 py-2">{t.onTopOfTaxes ? "Yes" : "No"}</td>
                          <td className="px-3 py-2">{t.code}</td>
                          <td className="px-3 py-2 text-right">
                            <button
                              onClick={(e) => { e.stopPropagation(); setTaxMenu({ id: t.id, x: e.clientX, y: e.clientY }); }}
                              className="rounded px-1.5 py-0.5 text-lg leading-none text-muted hover:bg-[var(--nui-bg)] hover:text-ink"
                              aria-label={`Hành động cho ${t.title}`}
                            >⋮</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-xs text-muted">Thay đổi gán, bật/tắt hay xoá thuế chỉ áp dụng cho đơn mới/dòng mới — đơn cũ giữ nguyên thuế của nó.</p>

              {assignTax && (
                <div className="rounded-lg border border-line bg-surface px-4 py-4">
                  <div className="flex items-center justify-between">
                    <div className="font-semibold text-ink">Gán thuế “{assignTax.title}” ({assignTax.code})</div>
                    <button onClick={() => setAssignTaxId(null)} className="text-xl text-muted hover:text-ink" aria-label="Đóng">✕</button>
                  </div>
                  <p className="mt-1 text-xs text-muted">Thay đổi gán chỉ áp dụng cho đơn mới/dòng mới — đơn cũ giữ nguyên. Một thuế gán theo nguồn thì chỉ tính trên tiền phòng; gán theo sản phẩm thì chỉ tính trên dịch vụ.</p>
                  {assignCanSource && (
                    <div className="mt-3">
                      <div className="font-medium text-ink">Nguồn đặt phòng (thuế tiền phòng)</div>
                      {sources.length === 0 ? (
                        <p className="mt-1 text-sm text-muted">Chưa có nguồn đặt phòng — mở <Link href={`/${HOTEL_ID}/property`} className="font-medium text-primary hover:underline">trang Thông tin khách sạn</Link> (tab Sources) để tạo cây nguồn trước.</p>
                      ) : (
                        <>
                          <div className="mt-2 text-xs font-bold uppercase tracking-wide text-muted">Nguồn chính</div>
                          <div className="mt-1 space-y-1">
                            {primarySources.map((s) => (
                              <label key={s.id} className="flex cursor-pointer items-center gap-2 text-sm">
                                <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={sourceAssigns.some((a) => a.taxId === assignTax.id && a.sourceId === s.id)} onChange={(e) => void toggleSourceAssign(assignTax, s.id, e.target.checked)} />
                                {s.name}{!s.active && <span className="text-xs text-muted">(đã tắt)</span>}
                              </label>
                            ))}
                          </div>
                          <div className="mt-3 text-xs font-bold uppercase tracking-wide text-muted">Bên thứ ba (OTA / bán buôn / đại lý)</div>
                          <div className="mt-1 space-y-1">
                            {thirdSources.map((s) => (
                              <label key={s.id} className="flex cursor-pointer items-center gap-2 text-sm">
                                <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={sourceAssigns.some((a) => a.taxId === assignTax.id && a.sourceId === s.id)} onChange={(e) => void toggleSourceAssign(assignTax, s.id, e.target.checked)} />
                                {s.name}{!s.active && <span className="text-xs text-muted">(đã tắt)</span>}
                              </label>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                  {assignCanProduct && (
                    <div className="mt-3">
                      <div className="font-medium text-ink">Sản phẩm (thuế dịch vụ)</div>
                      <div className="mt-1 space-y-1">
                        {PRODUCT_CODES.map((p) => (
                          <label key={p.code} className="flex cursor-pointer items-center gap-2 text-sm">
                            <input disabled={!canEdit} type="checkbox" className="h-4 w-4 accent-primary" checked={productAssigns.some((a) => a.taxId === assignTax.id && a.productCode === p.code)} onChange={(e) => void toggleProductAssign(assignTax, p.code, e.target.checked)} />
                            {p.name}
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  {!assignCanSource && !assignCanProduct && (
                    <p className="mt-3 text-sm text-muted">Thuế này chỉ cộng dồn (không gán vào nguồn hay sản phẩm) — thuế cộng dồn tự áp khi thuế cha bị tính, chưa tự tính trong đợt này.</p>
                  )}
                </div>
              )}

              {taxMenu && menuTax && (
                <>
                  <button className="fixed inset-0 z-[70] cursor-default" onClick={() => setTaxMenu(null)} aria-label="Đóng menu" />
                  <div className="fixed z-[80] w-56 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-xl" style={{ left: taxMenu.x, top: taxMenu.y }}>
                    <button onClick={() => { minusTax.reset(); setTaxMenu(null); setTaxForm({ id: menuTax.id, type: menuTax.type, title: menuTax.title, category: menuTax.category, availableFor: menuTax.availableFor, classification: menuTax.classification, amount: String(menuTax.amount), amountType: menuTax.amountType, onTopOfFees: menuTax.onTopOfFees, onTopOfTaxes: menuTax.onTopOfTaxes, chargeBase: menuTax.chargeBase }); }} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Sửa</button>
                    {menuTax.availableFor.includes("reservations") && !productAssigns.some((a) => a.taxId === menuTax.id) && (
                      <button onClick={() => { setTaxMenu(null); setAssignTaxId(menuTax.id); }} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Gán nguồn đặt phòng</button>
                    )}
                    {menuTax.availableFor.includes("products") && !sourceAssigns.some((a) => a.taxId === menuTax.id) && (
                      <button onClick={() => { setTaxMenu(null); setAssignTaxId(menuTax.id); }} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">Gán sản phẩm</button>
                    )}
                    <button onClick={() => { setTaxMenu(null); void toggleTax(menuTax); }} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[var(--nui-bg)]">{menuTax.active ? "Tắt" : "Bật"}</button>
                    <button onClick={() => { setTaxMenu(null); setTaxDelete(menuTax); }} className="block w-full px-4 py-2.5 text-left text-sm text-danger hover:bg-[var(--nui-bg)]">Xoá</button>
                  </div>
                </>
              )}
              {taxDelete && (
                <ConfirmDialog
                  message={`Xoá thuế “${taxDelete.title}” (${taxDelete.code})? Đơn mới/dòng mới sẽ không tính thuế này nữa; đơn cũ/dòng cũ vẫn giữ thuế của nó.`}
                  confirmLabel="Xoá thuế"
                  onConfirm={() => void deleteTax(taxDelete)}
                  onCancel={() => setTaxDelete(null)}
                />
              )}
            </div>
          )}
    </div>
  );
}
