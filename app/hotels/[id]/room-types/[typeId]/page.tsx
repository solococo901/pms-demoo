"use client";
// AUDIT1279-20261225 — ma loai phong gan theo khach san (trung ten khac toa khong con loi), tu tao goi Website + Front Desk.
// AUDIT1274-20261225 — tao loai phong xong chuyen dung trang chi tiet /hotels/[id]/room-types/[typeId] (truoc day thieu /hotels nen 404).
// NEGMONEY1-20261217 — so khach/dien tich/so giuong am hoac 0: bao loi + chan luu/them.
// NOMINUS2-20261217 — thu go dau tru thi o do + khoa luu/them toi khi xoa trong o.

// ACCOM3 — app/hotels/[id]/room-types/[typeId]/page.tsx
// Trang chi tiet 1 loai phong kieu Cloudbeds: 4 tab con + che do tao moi (typeId "new").
// General details | Areas | Units | Amenities + ngan Distribution.
// Included in rate chi luu, khong tinh phi them (gia theo phong/dem).

import { use, useEffect, useRef, useState } from "react";
import { NEGATIVE_MONEY_ERROR, useMinusAttempt } from "@/lib/money-input"; // NOMINUS2-20261217
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/components/Toast";
import {
  BED_SLEEP_CAPACITY,
  BED_TYPES,
  ROOM_AMENITY_GROUPS,
  ROOM_TYPE_LABELS,
  ROOM_VIEWS,
  getChannelName,
  inferRoomTypeLabel,
  type HotelPhoto,
  type RatePlan,
  type Room,
  type RoomType,
} from "@/lib/mock-data";

const inputCls = "w-full rounded-lg border border-[var(--cb-border)] px-3 py-2 text-sm text-[var(--cb-text)] outline-none focus:border-[var(--cb-blue)]";
const labelCls = "block text-xs font-medium text-[var(--cb-muted)]";
const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";
const SQFT_TO_M2 = 0.092903;

const HK_LABELS: Record<Room["housekeepingStatus"], string> = {
  clean: "Sạch",
  dirty: "Chưa dọn",
  in_progress: "Đang dọn",
  out_of_order: "Ngừng bán",
};

// RoomType has no nameEn column — it rides in details jsonb.
type TypeForm = RoomType & { nameEn: string };
type LangKey = "vi" | "en";
type TabKey = "general" | "areas" | "units" | "amenities";

// Sap xep so phong: so truoc (101 < 102 < 201), chu sau.
function sortRoomNumbers(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return a.localeCompare(b);
}

// Doc o them nhieu phong: danh sach cach dau phay + khoang so ("101, 102, 105-110").
function parseRoomSpec(text: string): { numbers: string[]; invalid: string[] } {
  const numbers: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[,;\s]+/)) {
    const tok = raw.trim();
    if (!tok) continue;
    const range = tok.match(/^(\d+)-(\d+)$/);
    if (range) {
      const a = parseInt(range[1], 10);
      const b = parseInt(range[2], 10);
      if (b < a || b - a > 500) {
        invalid.push(tok);
        continue;
      }
      for (let n = a; n <= b; n++) {
        const s = String(n);
        if (!seen.has(s)) {
          seen.add(s);
          numbers.push(s);
        }
      }
    } else if (/^[A-Za-z0-9]+$/.test(tok)) {
      if (!seen.has(tok)) {
        seen.add(tok);
        numbers.push(tok);
      }
    } else {
      invalid.push(tok);
    }
  }
  return { numbers, invalid };
}

// Danh so tu dong: tu so bat dau, tao N phong lien tiep; so 0 o dau thi giu do dai ("001".."010").
function autoNumbers(start: string, count: number): { numbers: string[]; invalid: string[] } {
  const s = start.trim();
  if (!/^\d+$/.test(s) || !Number.isFinite(count) || count < 1 || count > 500) {
    return { numbers: [], invalid: s || count < 1 ? [s || "số lượng"] : [] };
  }
  const width = s.startsWith("0") ? s.length : 0;
  const first = parseInt(s, 10);
  const numbers: string[] = [];
  for (let i = 0; i < count; i++) {
    const n = String(first + i);
    numbers.push(width > 0 ? n.padStart(width, "0") : n);
  }
  return { numbers, invalid: [] };
}

function sizeDisplay(m2: number, unit: "m2" | "sqft"): string {
  return unit === "m2" ? String(m2) : String(Math.round((m2 / SQFT_TO_M2) * 10) / 10);
}

// Do dai text (bo the HTML) cua mo ta — khong dung regex (check_tsx khong xu ly duoc [ ]).
function descTextLen(html: string): number {
  const tmp = document.createElement("div");
  tmp.innerHTML = html;
  return (tmp.textContent ?? "").length;
}

// Dat con tro ve cuoi o soan thao.
function placeCaretAtEnd(el: HTMLElement) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

// Ma loai phong tu ten tieng Viet: bo dau, noi bang gach ngang ("Phòng Đôi" -> "phong-doi").
function slugifyTypeName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "loai-phong";
}

// Ma ngan tu dong: chu cai dau moi tu cua slug ("phong-doi" -> "PD"); chi dung khi de trong o Ma.
function autoCodeFromName(name: string): string {
  const slug = slugifyTypeName(name);
  const code = slug
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0))
    .join("")
    .toUpperCase()
    .slice(0, 4);
  return code || "PHG";
}

// Trang tao moi: gia tri mac dinh (ten/mã rong, Physical, Max occupancy 1, Adults 1/1, Children 0/0, Infants 0).
function newTypeForm(): TypeForm {
  return {
    id: "", code: undefined, name: "", nameEn: "",
    maxOccupancy: 1, maxAdults: 1, maxChildren: 0, maxInfants: 0,
    sizeM2: undefined, bedConfig: "—",
    descriptionVi: undefined, descriptionEn: undefined,
    views: [], bedOptions: [], photos: [], amenities: [],
    label: undefined, adultsIncluded: 1, childrenIncluded: 0,
    tags: [], areas: { sleeping: [], bathrooms: [] }, active: true,
  };
}

export default function RoomTypeDetailPage({ params }: { params: Promise<{ id: string; typeId: string }> }) {
  const { id, typeId } = use(params);
  const router = useRouter();
  const { showToast } = useToast();
  // typeId "new" = mo trang tao loai phong moi (neu DB co loai id "new" thi mo sua nhu thuong).
  const [createMode, setCreateMode] = useState(false);

  const [hotelName, setHotelName] = useState("");
  const [lang, setLang] = useState<LangKey>("vi");
  const [tab, setTab] = useState<TabKey>("general");
  const [type, setType] = useState<TypeForm | null>(null);
  const [loadedDetails, setLoadedDetails] = useState<Record<string, any>>({});
  const [rooms, setRooms] = useState<Room[]>([]);
  const [allTypes, setAllTypes] = useState<{ id: string; name: string }[]>([]);
  const [allCodes, setAllCodes] = useState<{ id: string; code: string | null }[]>([]);
  const [allRoomNumbers, setAllRoomNumbers] = useState<Set<string>>(new Set());
  const [activeRoomNumbers, setActiveRoomNumbers] = useState<Set<string>>(new Set());
  const [channexTypeId, setChannexTypeId] = useState<string | null>(null);
  const [channexProperty, setChannexProperty] = useState<{ externalId: string | null; status: string | null } | null>(null);
  const [planChannex, setPlanChannex] = useState<Record<string, string | null>>({});
  const [distributionOpen, setDistributionOpen] = useState(false);
  const [allPlans, setAllPlans] = useState<RatePlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState("");
  const [savedMsg, setSavedMsg] = useState("");
  const [sizeUnit, setSizeUnit] = useState<"m2" | "sqft">("m2");
  const [sizeDraft, setSizeDraft] = useState("");
  const [showAmenityPicker, setShowAmenityPicker] = useState(false);

  // ----- mo ta: o soan thao giong tab Terms (PROP5) -----
  const descRef = useRef<HTMLDivElement | null>(null);
  const savedDescRangeRef = useRef<Range | null>(null);
  const lastDescHtml = useRef("");
  const [descLen, setDescLen] = useState(0);
  const [descTooLong, setDescTooLong] = useState(false);
  const [showDescLink, setShowDescLink] = useState(false);
  const [descLinkUrl, setDescLinkUrl] = useState("");

  // O soan thao: nap mo ta theo ngon ngu dang chon (chi khi doi ngon ngu / tai xong / doi tab).
  useEffect(() => {
    if (descRef.current && !loading && type) {
      const html = lang === "vi" ? (type.descriptionVi ?? "") : (type.descriptionEn ?? "");
      descRef.current.innerHTML = html;
      lastDescHtml.current = html;
      setDescLen(descTextLen(html));
      setDescTooLong(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, loading, tab]);

  // ----- tab Areas: form them moi -----
  const [newSleepBed, setNewSleepBed] = useState(BED_TYPES[0]);
  const [newSleepQty, setNewSleepQty] = useState(1);
  const [newBathKind, setNewBathKind] = useState("Full bathroom");
  const [newBathPrivacy, setNewBathPrivacy] = useState("Private");
  const [newBathLocation, setNewBathLocation] = useState("In-unit");

  // ----- tab Units: tim kiem, sua hang loat, them phong -----
  const [unitSearch, setUnitSearch] = useState("");
  const [bulkEdit, setBulkEdit] = useState(false);
  const [addMode, setAddMode] = useState<"list" | "auto">("list");
  const [listText, setListText] = useState("");
  const [autoStart, setAutoStart] = useState("");
  const [autoCount, setAutoCount] = useState(10);
  // NOMINUS2-20261217: dien tich/so khach/so giuong da co khoa Luu; so giuong moi khoa
  // nut Add, so phong tu dong khoa nut Them phong (rieng nhau). Xoa trong o thi go khoa
  // ke ca khi o vua nap lai sau khi doi tab.
  const minus = useMinusAttempt();
  const minusSleep = useMinusAttempt();
  const minusAuto = useMinusAttempt();
  const minusInput = (e: Parameters<typeof minus.input>[0]) => { minus.input(e); if (e.currentTarget.value === "") minus.reset(); };
  const minusSleepInput = (e: Parameters<typeof minusSleep.input>[0]) => { minusSleep.input(e); if (e.currentTarget.value === "") minusSleep.reset(); };
  const minusAutoInput = (e: Parameters<typeof minusAuto.input>[0]) => { minusAuto.input(e); if (e.currentTarget.value === "") minusAuto.reset(); };

  // Mo ngan Distribution khi di tu menu ⋮ o bang Types (?distribution=1).
  useEffect(() => {
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("distribution") === "1") {
      setDistributionOpen(true);
    }
  }, []);

  // ----- LOAD this room type (+ its plans, rooms, Channex map) -----
  useEffect(() => {
    (async () => {
      const { data: hotelRow } = await supabase.from("hotels").select("name").eq("id", id).single();
      if (hotelRow) setHotelName(hotelRow.name);
      // Gioi han theo hotel_id (id loai phong co the trung nhau giua cac khach san).
      const { data: t, error } = await supabase.from("room_types").select("*").eq("id", typeId).eq("hotel_id", id).single();
      if (error || !t) {
        // typeId "new" ma chua co loai nao id "new" -> che do tao moi (van tai danh sach de kiem tra trung).
        if (typeId === "new") {
          const { data: typeRows } = await supabase.from("room_types").select("id, name, code").eq("hotel_id", id);
          setAllTypes((typeRows ?? []).map((x) => ({ id: x.id, name: x.name })));
          setAllCodes((typeRows ?? []).map((x) => ({ id: x.id, code: x.code ?? null })));
          setType(newTypeForm());
          setCreateMode(true);
          setLoading(false);
          return;
        }
        setLoading(false); return;
      }
      const d = (t.details ?? {}) as Record<string, any>;
      setLoadedDetails(d);
      setChannexTypeId((t.channex_id ?? null) as string | null);
      setType({
        id: t.id, code: t.code ?? undefined, name: t.name,
        nameEn: typeof d.nameEn === "string" ? d.nameEn : "",
        maxOccupancy: t.max_occupancy, maxAdults: t.max_adults, maxChildren: t.max_children,
        maxInfants: t.max_infants, sizeM2: t.size_sqm ?? undefined,
        bedConfig: t.bed_config ?? "—", priceFloor: t.min_price ?? undefined, priceCeiling: t.max_price ?? undefined,
        descriptionVi: t.description_vi ?? undefined, descriptionEn: t.description_en ?? undefined,
        views: d.views ?? [], bedOptions: d.bedOptions ?? [], photos: d.photos ?? [], amenities: d.amenities ?? [],
        label: typeof d.label === "string" ? d.label : inferRoomTypeLabel(t.name),
        adultsIncluded: d.adultsIncluded ?? t.max_adults,
        childrenIncluded: d.childrenIncluded ?? t.max_children,
        tags: d.tags ?? [],
        areas: {
          sleeping: Array.isArray((d.areas as { sleeping?: unknown } | undefined)?.sleeping) ? (d.areas.sleeping as { bedType: string; qty: number }[]) : [],
          bathrooms: Array.isArray((d.areas as { bathrooms?: unknown } | undefined)?.bathrooms) ? (d.areas.bathrooms as { kind: string; privacy: string; location: string }[]) : [],
        },
        active: t.active !== false,
      });
      setSizeDraft(t.size_sqm === null || t.size_sqm === undefined ? "" : String(t.size_sqm));

      const { data: roomRows } = await supabase.from("rooms").select("*").eq("hotel_id", id).eq("room_type_id", typeId);
      setRooms(
        (roomRows ?? [])
          .map((r) => ({
            number: r.number, roomTypeId: r.room_type_id,
            housekeepingStatus: (r.housekeeping_status ?? "clean") as Room["housekeepingStatus"],
            doorlockId: r.doorlock_id ?? undefined,
          }))
          .sort((a, b) => sortRoomNumbers(a.number, b.number))
      );
      const { data: allRoomRows } = await supabase.from("rooms").select("number").eq("hotel_id", id);
      setAllRoomNumbers(new Set((allRoomRows ?? []).map((r) => r.number)));
      const { data: typeRows } = await supabase.from("room_types").select("id, name, code").eq("hotel_id", id);
      setAllTypes((typeRows ?? []).map((x) => ({ id: x.id, name: x.name })));
      setAllCodes((typeRows ?? []).map((x) => ({ id: x.id, code: x.code ?? null })));

      // Phong dang co don dang hieu luc — khong xoa duoc.
      const { data: resRows } = await supabase.from("reservations").select("id").eq("hotel_id", id)
        .not("status", "in", '("cancelled","checked_out")');
      if (resRows && resRows.length > 0) {
        const { data: rr } = await supabase
          .from("reservation_rooms").select("room_number")
          .in("reservation_id", resRows.map((r) => r.id));
        setActiveRoomNumbers(new Set((rr ?? []).map((x) => x.room_number)));
      }

      // Trang thai map Channex (cho ngan Distribution).
      const { data: connRow } = await supabase.from("channel_connections")
        .select("external_property_id, status").eq("hotel_id", id).eq("provider", "channex").single();
      if (connRow) setChannexProperty({ externalId: connRow.external_property_id ?? null, status: connRow.status ?? null });
      const { data: planChannexRows } = await supabase.from("rate_plans")
        .select("id, channex_id").eq("hotel_id", id).eq("room_type_id", typeId);
      const pcMap: Record<string, string | null> = {};
      for (const p of planChannexRows ?? []) pcMap[p.id] = (p.channex_id ?? null) as string | null;
      setPlanChannex(pcMap);

      const { data: planRows } = await supabase.from("rate_plans").select("*").eq("hotel_id", id);
      const plans: RatePlan[] = (planRows ?? []).map((pl) => ({
        id: pl.id, channelCode: pl.channel_code, roomTypeId: pl.room_type_id, name: pl.name,
        publicName: pl.public_name ?? undefined,
        mealPlan: (pl.meal_plan ?? undefined) as RatePlan["mealPlan"],
        baseOccupancy: pl.base_occupancy ?? undefined,
        extraAdultFee: pl.extra_adult_fee ?? undefined, extraChildFee: pl.extra_child_fee ?? undefined,
        cancellationPolicy: (pl.cancellation_policy ?? "flexible") as RatePlan["cancellationPolicy"],
        derivedFromId: pl.derived_from_id ?? undefined, formulaId: pl.formula_id ?? undefined,
        prices: {},
      }));
      setAllPlans(plans);
      setLoading(false);
    })();
  }, [id, typeId]);

  if (loading) {
    return (
      <div>
        <Link href={`/${id}/room-types`} className="text-sm text-[var(--cb-blue)] hover:underline">← Quay lại Accommodations</Link>
        <p className="mt-4 text-sm text-[var(--cb-muted)]">Đang tải dữ liệu từ Supabase...</p>
      </div>
    );
  }

  if (!type) {
    return (
      <div>
        <Link href={`/${id}/room-types`} className="text-sm text-[var(--cb-blue)] hover:underline">← Quay lại Accommodations</Link>
        <div className="cb-card mt-4 p-8 text-center text-[var(--cb-muted)]">Không tìm thấy loại phòng này trong khách sạn {hotelName || id}.</div>
      </div>
    );
  }

  const set = <K extends keyof TypeForm>(field: K, value: TypeForm[K]) => {
    setType((prev) => (prev ? { ...prev, [field]: value } : prev));
    setSavedMsg("");
  };
  const toggleIn = (field: "views" | "amenities", key: string) => {
    const list = type[field] ?? [];
    set(field, list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);
  };

  // ----- mo ta: dong bo o soan thao vao state (ngon ngu dang chon) -----
  const syncDesc = () => {
    const html = descRef.current?.innerHTML ?? "";
    if (lang === "vi") set("descriptionVi", html);
    else set("descriptionEn", html);
    setDescLen(descTextLen(html));
  };
  const onDescInput = () => {
    const el = descRef.current;
    if (!el) return;
    const html = el.innerHTML;
    // Qua 3000 ky tu text thi tra lai noi dung cu + dat con tro ve cuoi.
    if (descTextLen(html) > 3000) {
      el.innerHTML = lastDescHtml.current;
      placeCaretAtEnd(el);
      setDescTooLong(true);
      return;
    }
    lastDescHtml.current = html;
    setDescTooLong(false);
    syncDesc();
  };
  const descToolbar = () => {
    const btn = (label: React.ReactNode, title: string, onClick: () => void) => (
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { onClick(); syncDesc(); }}
        title={title}
        className="flex h-8 min-w-8 cursor-pointer items-center justify-center rounded px-1.5 text-sm text-[var(--cb-text)] transition hover:bg-[var(--cb-blue-soft)] active:scale-95"
      >
        {label}
      </button>
    );
    return (
      <div className="flex flex-wrap items-center gap-0.5 rounded-t-lg border border-b-0 border-[var(--cb-border)] bg-[var(--cb-bg)] px-1 py-1">
        {btn(<b>B</b>, "In đậm", () => document.execCommand("bold", false))}
        {btn(<i>I</i>, "In nghiêng", () => document.execCommand("italic", false))}
        {btn(<u>U</u>, "Gạch chân", () => document.execCommand("underline", false))}
        {btn(<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>, "Danh sách chấm", () => document.execCommand("insertUnorderedList", false))}
        {btn(<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><text x="1" y="9" fontSize="8">1</text><text x="1" y="15" fontSize="8">2</text><text x="1" y="21" fontSize="8">3</text><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /></svg>, "Danh sách số", () => document.execCommand("insertOrderedList", false))}
        {btn(<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>, "Chèn link", () => {
          const sel = window.getSelection();
          savedDescRangeRef.current = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
          setDescLinkUrl("");
          setShowDescLink(true);
        })}
      </div>
    );
  };
  const insertDescLink = () => {
    const url = descLinkUrl.trim();
    if (!url) return;
    descRef.current?.focus();
    const range = savedDescRangeRef.current;
    if (range) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    document.execCommand("createLink", false, url);
    syncDesc();
    setShowDescLink(false);
    setDescLinkUrl("");
  };

  // ----- anh: anh dau = Featured, bam anh nho de doi Featured -----
  const addSamplePhoto = () => {
    set("photos", [
      ...(type.photos ?? []),
      { id: `rt-${Date.now()}`, url: `https://picsum.photos/seed/${typeId}-${(type.photos ?? []).length + 1}-${Date.now() % 1000}/800/500`, caption: "Ảnh mẫu" },
    ]);
  };
  const setFeaturedPhoto = (idx: number) => {
    const ps = [...(type.photos ?? [])];
    if (idx <= 0 || idx >= ps.length) return;
    const picked = ps.splice(idx, 1)[0];
    ps.unshift(picked);
    set("photos", ps);
  };
  const deletePhoto = (idx: number) => {
    set("photos", (type.photos ?? []).filter((_, j) => j !== idx));
  };

  // Lua chon cho dropdown so nguoi: min-max, luon gom gia tri dang co (neu vuot khoang).
  const occOptions = (cur: number | undefined, min: number, max: number) => {
    const vals: number[] = [];
    for (let i = min; i <= max; i++) vals.push(i);
    if (cur !== undefined && !vals.includes(cur)) vals.push(cur);
    return vals.sort((a, b) => a - b);
  };

  // Kieu giuong suy ra tu tab Areas (khu vuc ngu): "Giường Queen" x1
  // -> "1 giường Queen"; "Sofa bed" x1 -> "1 sofa bed".
  // Khu ngu rong thi khong suy ra (giu nguyen gia tri cu).
  function bedLabel(bedType: string, qty: number): string {
    return `${qty} ${bedType.charAt(0).toLowerCase() + bedType.slice(1)}`;
  }
  function deriveBeds(sleeping: { bedType: string; qty: number }[]): { bedConfig: string; bedOptions: string[] } {
    const labels = sleeping.map((s) => bedLabel(s.bedType, s.qty));
    return { bedConfig: labels.join(" + "), bedOptions: labels };
  }

  // ----- dien tich: nhap theo m2 hoac sq ft, luu theo m2 -----
  function onSizeInput(v: string) {
    setSizeDraft(v);
    if (v.trim() === "") { set("sizeM2", undefined); return; }
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return;
    set("sizeM2", sizeUnit === "m2" ? n : Math.round(n * SQFT_TO_M2 * 10) / 10);
  }
  // Ham khai bao (function) bi dua len dau scope nen TS khong giu thu hep "type != null" — dung arrow.
  const changeSizeUnit = (u: "m2" | "sqft") => {
    setSizeUnit(u);
    setSizeDraft(type.sizeM2 === undefined ? "" : sizeDisplay(type.sizeM2, u));
  };

  // ----- tab Areas -----
  const areas = type.areas ?? { sleeping: [], bathrooms: [] };
  function setAreas(a: NonNullable<RoomType["areas"]>) {
    set("areas", a);
  }
  // NEGMONEY1-20261217: gom loi so am/0 de chan Luu (ca tao moi + sua).
  const numericError = (): string => {
    if (minus.minusAttempt) return NEGATIVE_MONEY_ERROR; // NOMINUS2-20261217
    if ((type.maxOccupancy ?? 0) < 1) return "Max occupancy (tổng số khách/phòng) phải từ 1 trở lên — không được nhập số âm.";
    if (sizeDraft.trim() !== "" && !(Number(sizeDraft) > 0)) return "Diện tích phải là số lớn hơn 0 — không được nhập số âm.";
    if ((type.areas?.sleeping ?? []).some((x) => !(x.qty >= 1))) return "Số lượng giường ở khu vực ngủ phải từ 1 trở lên — không được nhập số âm.";
    if ((type.priceFloor !== undefined && type.priceFloor < 0) || (type.priceCeiling !== undefined && type.priceCeiling < 0)) return "Giá sàn/giá trần không được âm.";
    return "";
  };
  function addSleeping() {
    if (minusSleep.minusAttempt) { showToast(NEGATIVE_MONEY_ERROR, "error"); return; } // NOMINUS2-20261217
    if (!(newSleepQty >= 1)) { showToast("Số lượng giường phải từ 1 trở lên — không được nhập số âm.", "error"); return; }
    setAreas({ ...areas, sleeping: [...areas.sleeping, { bedType: newSleepBed, qty: newSleepQty }] });
    setNewSleepQty(1);
  }
  function addBathroom() {
    setAreas({
      ...areas,
      bathrooms: [...areas.bathrooms, { kind: newBathKind, privacy: newBathPrivacy, location: newBathLocation }],
    });
  }

  // ----- tab Units: thao tac phong vat ly (ghi vao kho khi bam Luu) -----
  function touchRooms(next: Room[]) {
    setRooms(next);
    setSavedMsg("");
  }
  function addRoomsBulk(numbers: string[]) {
    touchRooms([
      ...rooms,
      ...numbers.map((n) => ({ number: n, roomTypeId: typeId, housekeepingStatus: "clean" as Room["housekeepingStatus"] })),
    ].sort((a, b) => sortRoomNumbers(a.number, b.number)));
    setAllRoomNumbers((p) => new Set([...p, ...numbers]));
    setListText("");
    setAutoStart("");
    setSavedMsg(`Đã thêm ${numbers.length} phòng — bấm Lưu để ghi vào kho.`);
  }
  function deleteRoom(number: string) {
    if (activeRoomNumbers.has(number)) {
      setDbError(`Không xoá được: phòng ${number} đang có đơn đang hiệu lực.`);
      return;
    }
    touchRooms(rooms.filter((r) => r.number !== number));
    setAllRoomNumbers((p) => {
      const s = new Set(p);
      s.delete(number);
      return s;
    });
    setSavedMsg(`Đã xoá phòng ${number} — bấm Lưu để ghi vào kho.`);
  }
  function moveRoom(number: string, newTypeId: string) {
    const target = allTypes.find((t) => t.id === newTypeId);
    touchRooms(rooms.map((x) => (x.number === number ? { ...x, roomTypeId: newTypeId } : x)));
    setSavedMsg(`Đã chuyển phòng ${number} sang loại "${target?.name ?? newTypeId}" — bấm Lưu để ghi vào kho.`);
  }

  const save = async () => {
    const numErr = numericError();
    if (numErr) { setDbError(numErr); setSavedMsg(""); return; }
    const code = (type.code ?? "").trim().toUpperCase();
    if (!type.name.trim()) { setDbError("Chưa nhập tên loại phòng."); return; }
    if (!code) { setDbError("Chưa nhập mã loại phòng."); return; }
    if (allCodes.some((c) => c.id !== typeId && (c.code ?? "").toUpperCase() === code)) {
      setDbError(`Mã "${code}" đã dùng cho loại phòng khác — đổi mã khác.`);
      return;
    }
    setDbError("");
    // Kieu giuong suy ra tu tab Areas (neu co khu ngu) — khong con o nhap rieng.
    const sleeping = type.areas?.sleeping ?? [];
    const derived = sleeping.length > 0 ? deriveBeds(sleeping) : null;
    const { error } = await supabase.from("room_types").update({
      code, name: type.name.trim(),
      max_adults: type.maxAdults ?? 2, max_children: type.maxChildren ?? 0,
      max_infants: type.maxInfants ?? 0, max_occupancy: type.maxOccupancy ?? 2,
      size_sqm: type.sizeM2 ?? null, bed_config: derived ? derived.bedConfig : type.bedConfig,
      min_price: type.priceFloor ?? null, max_price: type.priceCeiling ?? null,
      description_vi: type.descriptionVi ?? null, description_en: type.descriptionEn ?? null,
      active: type.active !== false,
      // Luu gop details: giu key chua biet (vd key cua tinh nang sau nay).
      details: {
        ...loadedDetails,
        views: type.views ?? [], bedOptions: derived ? derived.bedOptions : (type.bedOptions ?? []),
        photos: type.photos ?? [], amenities: type.amenities ?? [],
        nameEn: type.nameEn || null,
        label: type.label ?? null, tags: type.tags ?? [],
        areas: type.areas ?? { sleeping: [], bathrooms: [] },
        adultsIncluded: type.adultsIncluded ?? null, childrenIncluded: type.childrenIncluded ?? null,
      },
    }).eq("id", typeId);
    if (error) { setDbError(error.message); setSavedMsg("Lỗi khi lưu: " + error.message); return; }
    // Phong vat ly cua loai nay (upsert + xoa phong da go khoi danh sach).
    const roomRows = rooms.map((r) => ({
      id: `${id}-${r.number}`, hotel_id: id, account_id: ACCOUNT_ID,
      room_type_id: r.roomTypeId, number: r.number, floor: Number(r.number.charAt(0)) || 1,
      housekeeping_status: r.housekeepingStatus, doorlock_id: r.doorlockId ?? null,
    }));
    if (roomRows.length > 0) {
      const { error: rErr } = await supabase.from("rooms").upsert(roomRows);
      if (rErr) { setDbError(rErr.message); setSavedMsg("Lỗi khi lưu phòng: " + rErr.message); return; }
    }
    const { data: dbRooms } = await supabase.from("rooms").select("id").eq("hotel_id", id).eq("room_type_id", typeId);
    const keepR = new Set(roomRows.map((x) => x.id));
    for (const d of dbRooms ?? []) {
      if (!keepR.has(d.id)) await supabase.from("rooms").delete().eq("id", d.id);
    }
    setSavedMsg("✓ Đã lưu vào cơ sở dữ liệu.");
  };

  // ----- che do tao moi: kiem tra nhu form them cu (Types) roi INSERT + chuyen trang -----
  const createSave = async () => {
    const numErr = numericError();
    if (numErr) { setDbError(numErr); showToast(numErr, "error"); return; }
    if (!type.name.trim()) { showToast("Chưa nhập tên loại phòng.", "error"); return; }
    const slug = slugifyTypeName(type.name);
    if (allTypes.some((t) => slugifyTypeName(t.name) === slug)) { showToast("Loại phòng này đã tồn tại ở khách sạn này.", "error"); return; }
    const newId = `${id}--${slug}`;
    const code = (type.code ?? "").trim().toUpperCase() || autoCodeFromName(type.name);
    if (allCodes.some((c) => (c.code ?? "").toUpperCase() === code)) { showToast(`Mã "${code}" đã có — đổi mã khác.`, "error"); return; }
    const size = type.sizeM2;
    if (size !== undefined && (!Number.isFinite(size) || size <= 0)) { showToast("Diện tích phải là số lớn hơn 0.", "error"); return; }
    const label = type.label ?? inferRoomTypeLabel(type.name);
    const sleeping = type.areas?.sleeping ?? [];
    const derived = sleeping.length > 0 ? deriveBeds(sleeping) : null;
    const { error } = await supabase.from("room_types").insert({
      id: newId, hotel_id: id, account_id: ACCOUNT_ID,
      code, name: type.name.trim(),
      max_adults: type.maxAdults ?? 1, max_children: type.maxChildren ?? 0,
      max_infants: type.maxInfants ?? 0, max_occupancy: type.maxOccupancy ?? 1,
      size_sqm: size ?? null, bed_config: derived ? derived.bedConfig : type.bedConfig,
      min_price: null, max_price: null,
      description_vi: type.descriptionVi ?? null, description_en: type.descriptionEn ?? null,
      active: true, sort_order: allTypes.length,
      // Luu gop details: giong ham save() o che do sua.
      details: {
        views: type.views ?? [], bedOptions: derived ? derived.bedOptions : (type.bedOptions ?? []),
        photos: type.photos ?? [], amenities: type.amenities ?? [],
        nameEn: type.nameEn || null,
        label, tags: type.tags ?? [],
        areas: type.areas ?? { sleeping: [], bathrooms: [] },
        adultsIncluded: type.adultsIncluded ?? null, childrenIncluded: type.childrenIncluded ?? null,
      },
    });
    if (error) { setDbError("Không tạo được loại phòng. Kiểm tra tên/mã rồi thử lại."); showToast("Không tạo được loại phòng — xem thông báo trên trang.", "error"); return; }
    // Tu tao goi Website (goc) + Front Desk (ke thua gia goc) de dat phong duoc ngay.
    const { data: existingPlans } = await supabase.from("rate_plans").select("id, channel_code").eq("hotel_id", id).eq("room_type_id", newId);
    let websitePlanId = (existingPlans ?? []).find((p) => p.channel_code === "website")?.id as string | undefined;
    if (!websitePlanId) {
      websitePlanId = `plan-web-${newId}`;
      const { error: webErr } = await supabase.from("rate_plans").insert({
        id: websitePlanId, hotel_id: id, account_id: ACCOUNT_ID, room_type_id: newId,
        channel_code: "website", name: "Website", cancellation_policy: "flexible",
        meal_plan: "room_only", policy_id: null, derived_from_id: null, formula_id: null,
      });
      if (webErr) websitePlanId = undefined;
    }
    if (websitePlanId && !(existingPlans ?? []).some((p) => p.channel_code === "frontdesk")) {
      await supabase.from("rate_plans").insert({
        id: `plan-fd-${newId}`, hotel_id: id, account_id: ACCOUNT_ID, room_type_id: newId,
        channel_code: "frontdesk", name: "Front Desk", cancellation_policy: "flexible",
        meal_plan: "room_only", policy_id: null, derived_from_id: websitePlanId, formula_id: null,
      });
    }
    showToast(`Đã tạo loại phòng "${type.name.trim()}" kèm gói Website + Front Desk — thêm phòng vật lý ở tab Units.`, "success");
    router.push(`/hotels/${id}/room-types/${newId}`);
  };

  const typePlans = allPlans.filter((pl) => pl.roomTypeId === typeId);
  const areasCount = areas.sleeping.length + areas.bathrooms.length;

  // ----- tab Units: loc + them phong -----
  // Chi hien phong dang thuoc loai nay — phong vua chuyen sang loai khac bien khoi bang ngay
  // (van nam trong state `rooms` de ham save() upsert no sang loai moi).
  const typeRooms = rooms.filter((r) => r.roomTypeId === typeId);
  const photos = type.photos ?? [];
  const uq = unitSearch.trim().toLowerCase();
  const shownRooms = uq ? typeRooms.filter((r) => r.number.toLowerCase().includes(uq)) : typeRooms;
  const parsed = addMode === "list" ? parseRoomSpec(listText) : autoNumbers(autoStart, autoCount);
  const fresh = parsed.numbers.filter((n) => !allRoomNumbers.has(n));
  const dups = parsed.numbers.filter((n) => allRoomNumbers.has(n));
  const preview = fresh.slice(0, 8).join(", ") + (fresh.length > 8 ? ` … và ${fresh.length - 8} phòng nữa` : "");

  return (
    <div>
      <Link href={`/${id}/room-types`} className="text-sm text-[var(--cb-blue)] hover:underline">← Quay lại Accommodations</Link>
      {dbError && <p className="mt-3 rounded-lg bg-[#fdecec] px-3 py-2 text-sm text-[#e5484d]">Lỗi cơ sở dữ liệu: {dbError}</p>}

      {/* header */}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-[var(--cb-text)]">{createMode ? "New accommodation" : type.name}</h1>
        {type.code && <span className="rounded bg-[var(--cb-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--cb-muted)]">{type.code}</span>}
        <span className="text-sm text-[var(--cb-muted)]">
          {typeRooms.length} phòng vật lý{type.sizeM2 ? ` · ${type.sizeM2} m²` : ""} · tối đa {type.maxOccupancy} khách
        </span>
        <div className="ml-auto flex items-center gap-2">
          {!createMode && (
            <button
              onClick={() => setDistributionOpen(true)}
              className="cb-btn-ghost px-4 py-2 text-sm transition hover:brightness-95 active:scale-95"
            >
              Distribution
            </button>
          )}
          <button onClick={createMode ? createSave : save} disabled={minus.minusAttempt} className="cb-btn-primary px-5 py-2 text-sm transition hover:brightness-95 active:scale-95 disabled:opacity-50">Lưu</button>
        </div>
      </div>
      {savedMsg && <p className="mt-1 text-sm text-[#0e7a56]">{savedMsg}</p>}
      {minus.minusAttempt && <p className="mt-1 text-sm font-medium text-[#e5484d]">{NEGATIVE_MONEY_ERROR}</p>}

      {/* tab con */}
      <div className="mt-3 flex gap-1 border-b border-[var(--cb-border)]">
        {([
          { key: "general", label: "General details" },
          { key: "areas", label: `Areas (${areasCount})` },
          { key: "units", label: `Units (${typeRooms.length})` },
          { key: "amenities", label: `Amenities (${(type.amenities ?? []).length})` },
        ] as { key: TabKey; label: string }[]).map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`border-b-2 px-4 py-2 text-sm transition hover:text-[var(--cb-text)] active:scale-95 ${tab === t.key ? "border-[var(--cb-blue)] font-semibold text-[var(--cb-blue)]" : "border-transparent text-[var(--cb-muted)]"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="cb-card mt-4 space-y-6 p-5">
        {tab === "general" && (
          <>
            {/* Details — giong Cloudbeds: o nhap ben trai, anh ben phai */}
            <div>
              <div className="mb-3 flex items-center justify-between gap-3">
                <span className="text-base font-bold text-[var(--cb-text)]">Details</span>
                <select
                  className="cursor-pointer rounded-lg border border-[var(--cb-border)] px-2 py-1.5 text-xs text-[var(--cb-text)] outline-none hover:border-[var(--cb-blue)] focus:border-[var(--cb-blue)]"
                  value={lang}
                  onChange={(e) => { syncDesc(); setLang(e.target.value as LangKey); }}
                  title="Ngôn ngữ đang sửa (tên + mô tả)"
                >
                  <option value="vi">Tiếng Việt</option>
                  <option value="en">English</option>
                </select>
              </div>
              <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>{lang === "vi" ? "Name *" : "Name (English) *"}</label>
                      <input className={inputCls} value={lang === "vi" ? type.name : type.nameEn} maxLength={250} onChange={(e) => set(lang === "vi" ? "name" : "nameEn", e.target.value)} />
                      <div className="mt-0.5 text-right text-[11px] text-[var(--cb-muted)]">{(lang === "vi" ? type.name : type.nameEn).length} / 250</div>
                    </div>
                    <div>
                      <label className={labelCls}>Code *</label>
                      <input className={inputCls} value={type.code ?? ""} maxLength={10} onChange={(e) => set("code", e.target.value.toUpperCase())} />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Privacy *</label>
                      <select className={`${inputCls} cursor-not-allowed bg-[var(--cb-blue-soft)]`} value="Private" disabled>
                        <option value="Private">Private</option>
                      </select>
                      <p className="mt-1 text-[11px] text-[var(--cb-muted)]">CityHouse chỉ có phòng riêng — không có dorm chung.</p>
                    </div>
                    <div>
                      <label className={labelCls}>Label *</label>
                      <select className={inputCls} value={type.label ?? inferRoomTypeLabel(type.name)} onChange={(e) => set("label", e.target.value)}>
                        {ROOM_TYPE_LABELS.map((l) => (
                          <option key={l} value={l}>{l}</option>
                        ))}
                      </select>
                      <p className="mt-1 text-[11px] text-[var(--cb-muted)]">Tên chuẩn để dịch nhất quán + đồng bộ nội dung sang Booking.com sau này.</p>
                    </div>
                  </div>
                  <div>
                    <span className={labelCls}>Physical / Virtual</span>
                    <div className="mt-1 flex items-center gap-4 text-sm text-[var(--cb-text)]">
                      <label className="flex cursor-pointer items-center gap-1.5">
                        <input type="radio" name="physicalVirtual" checked readOnly className="h-4 w-4 accent-[var(--cb-blue)]" />
                        Physical
                      </label>
                      <label className="flex items-center gap-1.5 text-[var(--cb-muted)]">
                        <input type="radio" name="physicalVirtual" disabled className="h-4 w-4" />
                        Virtual (chưa dùng — chỉ có khi bán gộp phòng)
                      </label>
                    </div>
                  </div>
                  <div>
                    <label className={labelCls}>Description *</label>
                    <div className="mt-1">
                      {descToolbar()}
                      <div
                        ref={descRef}
                        contentEditable
                        suppressContentEditableWarning
                        onInput={onDescInput}
                        className="min-h-36 rounded-b-lg border border-[var(--cb-border)] bg-white px-3 py-2 text-sm text-[var(--cb-text)] outline-none focus:border-[var(--cb-blue)]"
                      >
                      </div>
                      {showDescLink && (
                        <div className="mt-2 flex gap-2">
                          <input className={`${inputCls} min-w-0 flex-1`} value={descLinkUrl} onChange={(e) => setDescLinkUrl(e.target.value)} placeholder="Dán link (https://...)" onKeyDown={(e) => { if (e.key === "Enter") insertDescLink(); }} />
                          <button onClick={insertDescLink} className="cb-btn-primary shrink-0 px-3 py-1.5 text-xs transition hover:brightness-95 active:scale-95">Chèn link</button>
                          <button onClick={() => setShowDescLink(false)} className="cb-btn-ghost shrink-0 px-3 py-1.5 text-xs transition hover:brightness-95 active:scale-95">Huỷ</button>
                        </div>
                      )}
                      <div className="mt-0.5 flex justify-between gap-2 text-[11px] text-[var(--cb-muted)]">
                        <span>{descTooLong ? "Đã đủ 3000 ký tự — xoá bớt mới gõ thêm được." : "Tên và mô tả theo ngôn ngữ đang chọn sẽ hiển thị trên website."}</span>
                        <span className="shrink-0">{descLen} / 3000</span>
                      </div>
                    </div>
                  </div>
                </div>
                <div>
                  <span className={labelCls}>Photos</span>
                  <p className="mt-1 text-[11px] text-[var(--cb-muted)]">Ảnh đầu tiên là ảnh đại diện. Tải ảnh thật lên làm ở Vòng B — ở vòng này thêm ảnh mẫu.</p>
                  {photos.length === 0 ? (
                    <div className="mt-2 rounded-xl border border-dashed border-[var(--cb-border)] p-6 text-center">
                      <p className="text-sm text-[var(--cb-muted)]">Chưa có ảnh nào cho loại phòng này.</p>
                      <button onClick={addSamplePhoto} className="cb-btn-ghost mt-3 px-3 py-2 text-sm transition hover:brightness-95 active:scale-95">+ Thêm ảnh mẫu</button>
                    </div>
                  ) : (
                    <div className="mt-2">
                      <div className="group relative overflow-hidden rounded-xl border border-[var(--cb-border)]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={photos[0].url} alt={photos[0].caption ?? "Ảnh phòng"} className="h-44 w-full object-cover" />
                        <span className="absolute right-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-[var(--cb-text)] shadow">Featured</span>
                        <button onClick={() => deletePhoto(0)} title="Xoá ảnh đại diện" className="absolute left-2 top-2 hidden rounded-full bg-white/90 px-2 py-0.5 text-xs text-[#e5484d] shadow transition hover:brightness-95 active:scale-90 group-hover:block">×</button>
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        {photos.slice(1, 3).map((p, i) => (
                          <div key={p.url + (i + 1)} onClick={() => setFeaturedPhoto(i + 1)} title="Bấm để đặt làm ảnh đại diện" className="group relative cursor-pointer overflow-hidden rounded-lg border border-[var(--cb-border)] transition hover:brightness-95 active:scale-95">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.url} alt={p.caption ?? "Ảnh phòng"} className="h-16 w-full object-cover" />
                            <button onClick={(e) => { e.stopPropagation(); deletePhoto(i + 1); }} title="Xoá ảnh này" className="absolute right-1 top-1 hidden rounded-full bg-white/90 px-1.5 text-[11px] leading-5 text-[#e5484d] shadow transition hover:brightness-95 active:scale-90 group-hover:block">×</button>
                          </div>
                        ))}
                        <button onClick={addSamplePhoto} title="Thêm ảnh mẫu" className="flex h-16 cursor-pointer items-center justify-center rounded-lg border border-dashed border-[var(--cb-border)] text-sm font-medium text-[var(--cb-blue)] transition hover:brightness-95 active:scale-95">
                          {photos.length > 3 ? `+${photos.length - 3}` : "+"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
            {/* so phong + dien tich */}
            <div className="border-t border-[var(--cb-bg)] pt-6">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Number of units (tự đếm — đổi ở tab Units)</label>
                  <input className={`${inputCls} bg-[var(--cb-blue-soft)]`} value={typeRooms.length} readOnly />
                </div>
                <div>
                  <label className={labelCls}>Accommodation size</label>
                  <div className="flex gap-2">
                    <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minusInput} type="number" min={0} step="any" aria-invalid={sizeDraft.trim() !== "" && !(Number(sizeDraft) > 0)} className={`${inputCls} ${sizeDraft.trim() !== "" && !(Number(sizeDraft) > 0) ? "border-[#e5484d] focus:border-[#e5484d]" : ""}`} value={sizeDraft} onChange={(e) => onSizeInput(e.target.value)} />
                    <select className="w-28 rounded-lg border border-[var(--cb-border)] px-2 py-2 text-sm outline-none focus:border-[var(--cb-blue)]" value={sizeUnit} onChange={(e) => changeSizeUnit(e.target.value as "m2" | "sqft")}>
                      <option value="m2">m²</option>
                      <option value="sqft">sq ft</option>
                    </select>
                  </div>
                  {sizeDraft.trim() !== "" && !(Number(sizeDraft) > 0)
                    ? <p className="mt-1 text-[11px] font-medium text-[#e5484d]">Diện tích phải là số lớn hơn 0 — không được nhập số âm.</p>
                    : <p className="mt-1 text-[11px] text-[var(--cb-muted)]">Lưu theo m²{sizeUnit === "sqft" ? ` — đang nhập theo sq ft (1 sq ft = 0,092903 m²)` : ""}.</p>}
                </div>
              </div>
            </div>

            {/* Occupancy */}
            <div className="border-t border-[var(--cb-bg)] pt-6">
              <GroupTitle title="OCCUPANCY" />
              <div>
                <label className={labelCls}>Max occupancy (tổng số khách/phòng)</label>
                <div className="mt-1 flex max-w-52 items-stretch">
                  <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minusInput} type="number" min={1} aria-invalid={(type.maxOccupancy ?? 0) < 1} className={`${inputCls} ${(type.maxOccupancy ?? 0) < 1 ? "border-[#e5484d] focus:border-[#e5484d]" : ""}`} value={type.maxOccupancy} onChange={(e) => set("maxOccupancy", Number(e.target.value))} />
                  <div className="ml-1 flex flex-col justify-between py-0.5">
                    <button onClick={() => set("maxOccupancy", (type.maxOccupancy ?? 1) + 1)} title="Tăng 1 khách" className="cursor-pointer rounded px-1 text-[var(--cb-muted)] transition hover:bg-[var(--cb-blue-soft)] hover:text-[var(--cb-text)] active:scale-90">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 15 12 9 18 15" /></svg>
                    </button>
                    <button onClick={() => set("maxOccupancy", Math.max(1, (type.maxOccupancy ?? 1) - 1))} title="Giảm 1 khách" className="cursor-pointer rounded px-1 text-[var(--cb-muted)] transition hover:bg-[var(--cb-blue-soft)] hover:text-[var(--cb-text)] active:scale-90">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
                    </button>
                  </div>
                </div>
              </div>
              {(type.maxOccupancy ?? 0) < 1 && <p className="mt-1 text-xs font-medium text-[#e5484d]">Tổng số khách/phòng phải từ 1 trở lên — không được nhập số âm.</p>}
              <table className="mt-4 w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--cb-bg)] text-left text-xs text-[var(--cb-muted)]">
                    <th className="py-2 pr-3">Age group</th>
                    <th className="py-2 pr-3">Max occupancy</th>
                    <th className="py-2">Included in rate</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-[var(--cb-bg)]">
                    <td className="py-2 pr-3 text-[var(--cb-text)]">Adults</td>
                    <td className="py-2 pr-3">
                      <select className={`${inputCls} max-w-32`} value={type.maxAdults ?? 2} onChange={(e) => { const v = Number(e.target.value); set("maxAdults", v); if ((type.adultsIncluded ?? 0) > v) set("adultsIncluded", v); }}>
                        {occOptions(type.maxAdults, 1, 10).map((n) => (<option key={n} value={n}>{n}</option>))}
                      </select>
                    </td>
                    <td className="py-2">
                      <select className={`${inputCls} max-w-32`} value={type.adultsIncluded ?? type.maxAdults ?? 2} onChange={(e) => set("adultsIncluded", Number(e.target.value))}>
                        {occOptions(type.adultsIncluded, 0, Math.min(type.maxAdults ?? 2, 10)).map((n) => (<option key={n} value={n}>{n}</option>))}
                      </select>
                    </td>
                  </tr>
                  <tr className="border-b border-[var(--cb-bg)]">
                    <td className="py-2 pr-3 text-[var(--cb-text)]">Children</td>
                    <td className="py-2 pr-3">
                      <select className={`${inputCls} max-w-32`} value={type.maxChildren ?? 0} onChange={(e) => { const v = Number(e.target.value); set("maxChildren", v); if ((type.childrenIncluded ?? 0) > v) set("childrenIncluded", v); }}>
                        {occOptions(type.maxChildren, 0, 10).map((n) => (<option key={n} value={n}>{n}</option>))}
                      </select>
                    </td>
                    <td className="py-2">
                      <select className={`${inputCls} max-w-32`} value={type.childrenIncluded ?? type.maxChildren ?? 0} onChange={(e) => set("childrenIncluded", Number(e.target.value))}>
                        {occOptions(type.childrenIncluded, 0, Math.min(type.maxChildren ?? 0, 10)).map((n) => (<option key={n} value={n}>{n}</option>))}
                      </select>
                    </td>
                  </tr>
                  <tr className="border-b border-[var(--cb-bg)]">
                    <td className="py-2 pr-3 text-[var(--cb-text)]">Infants</td>
                    <td className="py-2 pr-3">
                      <select className={`${inputCls} max-w-32`} value={type.maxInfants ?? 0} onChange={(e) => set("maxInfants", Number(e.target.value))}>
                        {occOptions(type.maxInfants ?? 0, 0, 10).map((n) => (<option key={n} value={n}>{n}</option>))}
                      </select>
                    </td>
                    <td className="py-2 text-[var(--cb-muted)]">—</td>
                  </tr>
                </tbody>
              </table>
              <p className="mt-2 text-xs text-[var(--cb-muted)]">Included in rate = số khách đã gồm trong giá gốc — chỉ lưu để hiện trên trang đặt phòng và đồng bộ sau này, PMS tính giá theo phòng/đêm nên không tính thêm phí theo số khách. Em bé không tính tiền nên cột Included in rate hiện "—".</p>
            </div>
          </>
        )}

        {createMode && tab !== "general" && (
          <div className="rounded-xl border border-[var(--cb-border)] bg-[var(--cb-bg)] px-4 py-6 text-center text-sm text-[var(--cb-muted)]">
            Lưu loại phòng trước đã — thêm khu vực, phòng vật lý và tiện ích sau khi loại phòng đã được tạo.
          </div>
        )}

        {tab === "areas" && !createMode && (
          <>
            <div>
              <GroupTitle title="AREAS AND SLEEPING ARRANGEMENTS" />
              <p className="text-sm text-[var(--cb-muted)]">Khu vực ngủ và phòng tắm của loại phòng này. Để trống vẫn lưu được — chỉ bắt buộc khi đồng bộ nội dung sang Booking.com sau này.</p>
            </div>
            {/* Sleeping area */}
            <div className="border-t border-[var(--cb-bg)] pt-6">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--cb-text)]">Sleeping area</span>
                <span className="text-xs text-[var(--cb-muted)]">{areas.sleeping.length} khu vực ngủ</span>
              </div>
              {areas.sleeping.length === 0 ? (
                <p className="mt-3 text-sm text-[var(--cb-muted)]">Chưa có khu vực ngủ nào.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {areas.sleeping.map((s, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--cb-border)] px-3 py-2">
                      <span className="text-sm font-medium text-[var(--cb-text)]">
                        {s.qty}x {s.bedType}
                      </span>
                      <span className="text-xs text-[var(--cb-muted)]">ngủ {s.qty * (BED_SLEEP_CAPACITY[s.bedType] ?? 1)} người</span>
                      <span className="ml-auto flex items-center gap-2">
                        <label className="flex items-center gap-1 text-xs text-[var(--cb-muted)]">
                          Số lượng
                          <input onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minusInput}
                            type="number"
                            min={1}
                            aria-invalid={!(s.qty >= 1)}
                            className={`w-16 rounded-lg border px-2 py-1 text-sm outline-none ${!(s.qty >= 1) ? "border-[#e5484d] focus:border-[#e5484d]" : "border-[var(--cb-border)] focus:border-[var(--cb-blue)]"}`}
                            value={s.qty}
                            onChange={(e) => setAreas({ ...areas, sleeping: areas.sleeping.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value) } : x)) })}
                          />
                        </label>
                        <button
                          onClick={() => setAreas({ ...areas, sleeping: areas.sleeping.filter((_, j) => j !== i) })}
                          className="cb-btn-ghost px-3 py-1.5 text-xs text-[#e5484d] transition hover:brightness-95 active:scale-95"
                        >
                          Xoá
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {areas.sleeping.some((x) => !(x.qty >= 1)) && <p className="mt-2 text-xs font-medium text-[#e5484d]">Số lượng giường phải từ 1 trở lên — không được nhập số âm, sửa lại trước khi bấm Lưu.</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select className="rounded-lg border border-[var(--cb-border)] px-3 py-2 text-sm outline-none focus:border-[var(--cb-blue)]" value={newSleepBed} onChange={(e) => setNewSleepBed(e.target.value)}>
                  {BED_TYPES.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
                <label className="flex items-center gap-1 text-sm text-[var(--cb-text)]">
                  Số lượng
                  <input onKeyDown={minusSleep.keyDown} onBeforeInput={minusSleep.beforeInput} onPaste={minusSleep.paste} onDrop={minusSleep.drop} onInput={minusSleepInput} type="number" min={1} aria-invalid={!(newSleepQty >= 1) || minusSleep.minusAttempt} className={`w-16 rounded-lg border px-2 py-1.5 text-sm outline-none ${!(newSleepQty >= 1) ? "border-[#e5484d] focus:border-[#e5484d]" : "border-[var(--cb-border)] focus:border-[var(--cb-blue)]"}`} value={newSleepQty} onChange={(e) => setNewSleepQty(Number(e.target.value))} />
                </label>
                <button onClick={addSleeping} disabled={minusSleep.minusAttempt} className="cb-btn-primary px-4 py-2 text-sm transition hover:brightness-95 active:scale-95 disabled:opacity-50">Add / Manage</button>
                {(!(newSleepQty >= 1) || minusSleep.minusAttempt) && <span className="text-xs font-medium text-[#e5484d]">{minusSleep.minusAttempt ? NEGATIVE_MONEY_ERROR : "Số lượng phải từ 1 trở lên — không được nhập số âm."}</span>}
              </div>
            </div>
            {/* Bathrooms */}
            <div className="border-t border-[var(--cb-bg)] pt-6">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--cb-text)]">Bathrooms</span>
                <span className="text-xs text-[var(--cb-muted)]">{areas.bathrooms.length} phòng tắm</span>
              </div>
              {areas.bathrooms.length === 0 ? (
                <p className="mt-3 text-sm text-[var(--cb-muted)]">Chưa có phòng tắm nào.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {areas.bathrooms.map((b, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--cb-border)] px-3 py-2">
                      <span className="text-sm font-medium text-[var(--cb-text)]">{b.kind}</span>
                      <span className="rounded-full bg-[var(--cb-blue-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--cb-muted)]">{b.privacy}</span>
                      <span className="rounded-full bg-[var(--cb-blue-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--cb-muted)]">{b.location}</span>
                      <button
                        onClick={() => setAreas({ ...areas, bathrooms: areas.bathrooms.filter((_, j) => j !== i) })}
                        className="cb-btn-ghost ml-auto px-3 py-1.5 text-xs text-[#e5484d] transition hover:brightness-95 active:scale-95"
                      >
                        Xoá
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select className="rounded-lg border border-[var(--cb-border)] px-3 py-2 text-sm outline-none focus:border-[var(--cb-blue)]" value={newBathKind} onChange={(e) => setNewBathKind(e.target.value)}>
                  <option value="Full bathroom">Full bathroom</option>
                  <option value="Half bathroom">Half bathroom</option>
                </select>
                <select className="rounded-lg border border-[var(--cb-border)] px-3 py-2 text-sm outline-none focus:border-[var(--cb-blue)]" value={newBathPrivacy} onChange={(e) => setNewBathPrivacy(e.target.value)}>
                  <option value="Private">Private</option>
                  <option value="Shared">Shared</option>
                </select>
                <select className="rounded-lg border border-[var(--cb-border)] px-3 py-2 text-sm outline-none focus:border-[var(--cb-blue)]" value={newBathLocation} onChange={(e) => setNewBathLocation(e.target.value)}>
                  <option value="In-unit">In-unit</option>
                  <option value="Shared">Shared</option>
                </select>
                <button onClick={addBathroom} className="cb-btn-primary px-4 py-2 text-sm transition hover:brightness-95 active:scale-95">Add / Manage</button>
              </div>
            </div>
            {/* Huong phong — hien cho khach khi dat online */}
            <div className="border-t border-[var(--cb-bg)] pt-6">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--cb-text)]">Hướng phòng</span>
                <span className="text-xs text-[var(--cb-muted)]">{(type.views ?? []).length} hướng đã chọn</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {ROOM_VIEWS.map((v) => (
                  <label key={v.key} className="flex cursor-pointer items-center gap-2 text-sm text-[var(--cb-text)]">
                    <input type="checkbox" className="accent-[var(--cb-blue)]" checked={(type.views ?? []).includes(v.key)} onChange={() => toggleIn("views", v.key)} />
                    {v.label}
                  </label>
                ))}
              </div>
              <p className="mt-2 text-xs text-[var(--cb-muted)]">Hướng phòng hiện cho khách xem khi đặt online.</p>
            </div>
            <p className="text-xs text-[var(--cb-muted)]">Nhớ bấm Lưu ở đầu trang để ghi khu vực vào kho.</p>
          </>
        )}

        {tab === "units" && !createMode && (
          <>
            <div>
              <GroupTitle title="UNITS" />
              <p className="text-sm text-[var(--cb-muted)]">Thứ tự và tên phòng sẽ hiện trên lịch. Nếu cho khách đặt đúng 1 phòng cụ thể trên trang đặt phòng thì mới cần nhập mô tả và tải ảnh riêng cho từng phòng — PMS chưa làm phần đó.</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input
                className={`${inputCls} min-w-64 flex-1`}
                placeholder="Tìm theo số phòng"
                value={unitSearch}
                onChange={(e) => setUnitSearch(e.target.value)}
              />
              <button
                onClick={() => setBulkEdit((v) => !v)}
                className={`rounded-lg border px-4 py-2 text-sm font-medium transition hover:brightness-95 active:scale-95 ${bulkEdit ? "border-primary bg-primary text-white" : "border-[var(--cb-border)] bg-surface text-[var(--cb-text)]"}`}
              >
                Bulk edit mode
              </button>
            </div>
            {bulkEdit && (
              <p className="text-xs text-[var(--cb-muted)]">Đang sửa hàng loạt: nhập Doorlock ID cho nhiều phòng cùng lúc rồi bấm Lưu ở đầu trang để ghi 1 lần.</p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--cb-bg)] text-left text-xs text-[var(--cb-muted)]">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Description</th>
                    <th className="py-2 pr-3">Tags</th>
                    <th className="py-2 pr-3">Connected to</th>
                    <th className="py-2 pr-3">Doorlock ID</th>
                    <th className="py-2 pr-3">Images</th>
                    <th className="py-2 pr-3">Dọn phòng</th>
                    <th className="py-2 pr-3">Loại phòng</th>
                    <th className="py-2 text-right"></th>
                  </tr>
                </thead>
                <tbody>
                  {shownRooms.map((r, i) => (
                    <tr key={r.number} className="border-b border-[var(--cb-bg)] align-top">
                      <td className="py-2.5 pr-3 text-[var(--cb-muted)]">{i + 1}</td>
                      <td className="py-2.5 pr-3 font-bold text-[var(--cb-text)]">{r.number}</td>
                      <td className="py-2.5 pr-3 text-[var(--cb-muted)]">—</td>
                      <td className="py-2.5 pr-3 text-[var(--cb-muted)]">—</td>
                      <td className="py-2.5 pr-3 text-[var(--cb-muted)]">—</td>
                      <td className="py-2.5 pr-3">
                        {bulkEdit ? (
                          <input
                            className="w-28 rounded-lg border border-[var(--cb-border)] px-2 py-1 text-[13px] outline-none focus:border-[var(--cb-blue)]"
                            placeholder="Mã khoá cửa"
                            value={r.doorlockId ?? ""}
                            onChange={(e) => touchRooms(rooms.map((x) => (x.number === r.number ? { ...x, doorlockId: e.target.value || undefined } : x)))}
                          />
                        ) : (
                          <span className="text-[var(--cb-text)]">{r.doorlockId ?? "—"}</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--cb-muted)]">—</td>
                      <td className="py-2.5 pr-3">
                        <select
                          className="rounded-lg border border-[var(--cb-border)] bg-surface px-2 py-1 text-[13px] outline-none focus:border-[var(--cb-blue)]"
                          value={r.housekeepingStatus}
                          onChange={(e) => touchRooms(rooms.map((x) => (x.number === r.number ? { ...x, housekeepingStatus: e.target.value as Room["housekeepingStatus"] } : x)))}
                          title="Trạng thái dọn phòng"
                        >
                          {(Object.keys(HK_LABELS) as Room["housekeepingStatus"][]).map((s) => (
                            <option key={s} value={s}>{HK_LABELS[s]}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 pr-3">
                        <select
                          className="max-w-56 rounded-lg border border-[var(--cb-border)] bg-surface px-2 py-1 text-[13px] outline-none focus:border-[var(--cb-blue)]"
                          value={r.roomTypeId}
                          onChange={(e) => moveRoom(r.number, e.target.value)}
                          title="Chuyển phòng sang loại khác"
                        >
                          {allTypes.map((t) => (
                            <option key={t.id} value={t.id}>{t.name}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          onClick={() => deleteRoom(r.number)}
                          className="text-[13px] font-medium text-[#e5484d] transition hover:underline active:scale-95"
                          title={activeRoomNumbers.has(r.number) ? "Phòng đang có đơn đang hiệu lực — không xoá được" : "Xoá phòng này"}
                        >
                          Xoá
                        </button>
                      </td>
                    </tr>
                  ))}
                  {shownRooms.length === 0 && (
                    <tr><td colSpan={10} className="py-6 text-center text-[var(--cb-muted)]">{typeRooms.length === 0 ? "Chưa có phòng nào — thêm phòng ở ô dưới." : "Không có phòng nào khớp với tìm kiếm."}</td></tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* them nhieu phong 1 lan */}
            <div className="border-t border-[var(--cb-bg)] pt-4">
              <div className="flex gap-1">
                <button
                  onClick={() => setAddMode("list")}
                  className={`rounded-full px-3 py-1 text-[13px] font-medium transition hover:brightness-95 active:scale-95 ${addMode === "list" ? "bg-[var(--cb-blue)] text-white" : "bg-surface text-[var(--cb-text)]"}`}
                >
                  Danh sách / khoảng số
                </button>
                <button
                  onClick={() => setAddMode("auto")}
                  className={`rounded-full px-3 py-1 text-[13px] font-medium transition hover:brightness-95 active:scale-95 ${addMode === "auto" ? "bg-[var(--cb-blue)] text-white" : "bg-surface text-[var(--cb-text)]"}`}
                >
                  Đánh số tự động
                </button>
              </div>
              {addMode === "list" ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    className={`${inputCls} min-w-64 flex-1`}
                    placeholder="Số phòng — VD: 101, 102, 105-110"
                    value={listText}
                    onChange={(e) => setListText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && fresh.length > 0) addRoomsBulk(fresh); }}
                  />
                  <button className="cb-btn-primary px-4 py-2 text-sm transition hover:brightness-95 active:scale-95 disabled:opacity-50" onClick={() => addRoomsBulk(fresh)} disabled={fresh.length === 0}>
                    + Thêm phòng
                  </button>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-[var(--cb-text)]">
                  <span>Từ số</span>
                  <input
                    className={`${inputCls} w-24`}
                    placeholder="VD: 301"
                    value={autoStart}
                    onChange={(e) => setAutoStart(e.target.value)}
                  />
                  <span>tạo</span>
                  <input onKeyDown={minusAuto.keyDown} onBeforeInput={minusAuto.beforeInput} onPaste={minusAuto.paste} onDrop={minusAuto.drop} onInput={minusAutoInput}
                    type="number"
                    min={1}
                    max={500}
                    className={`${inputCls} w-20`}
                    value={autoCount}
                    onChange={(e) => setAutoCount(Number(e.target.value))}
                  />
                  <span>phòng</span>
                  <button className="cb-btn-primary px-4 py-2 text-sm transition hover:brightness-95 active:scale-95 disabled:opacity-50" onClick={() => addRoomsBulk(fresh)} disabled={fresh.length === 0 || minusAuto.minusAttempt}>
                    + Thêm phòng
                  </button>
                </div>
              )}
              {minusAuto.minusAttempt && <p className="mt-1.5 text-[13px] font-medium text-[#e5484d]">{NEGATIVE_MONEY_ERROR}</p>}
              {fresh.length > 0 && (
                <p className="mt-1.5 text-[13px] text-[#0e7a56]">Sẽ tạo {fresh.length} phòng: {preview}</p>
              )}
              {dups.length > 0 && (
                <p className="mt-1 text-[13px] text-[#b7791f]">Đã có rồi, sẽ bỏ qua: {dups.slice(0, 8).join(", ")}{dups.length > 8 ? ` … và ${dups.length - 8} số nữa` : ""}</p>
              )}
              {parsed.invalid.length > 0 && (
                <p className="mt-1 text-[13px] text-[#e5484d]">Không hiểu: {parsed.invalid.slice(0, 8).join(", ")} — chỉ nhận số, dấu phẩy và khoảng (VD: 105-110).</p>
              )}
              <p className="mt-2 text-xs text-[var(--cb-muted)]">Phòng mới thêm / đổi trạng thái / chuyển loại / xoá chỉ ghi vào kho khi bấm Lưu ở đầu trang.</p>
            </div>
          </>
        )}

        {tab === "amenities" && !createMode && (
          <>
            <div className="flex items-center justify-between">
              <GroupTitle title="TIỆN ÍCH PHÒNG" />
              <span className="text-xs text-[var(--cb-muted)]">Đã chọn {(type.amenities ?? []).length} tiện ích</span>
            </div>
            {(type.amenities ?? []).length === 0 && !showAmenityPicker ? (
              <div className="py-10 text-center">
                <svg className="mx-auto h-8 w-8 text-[var(--cb-muted)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg>
                <p className="mt-3 text-base font-semibold text-[var(--cb-text)]">No amenities added</p>
                <p className="mx-auto mt-1 max-w-md text-sm text-[var(--cb-muted)]">Add amenities to highlight what&apos;s included in this accommodation.</p>
                <button onClick={() => setShowAmenityPicker(true)} className="cb-btn-primary mt-4 px-5 py-2 text-sm transition hover:brightness-95 active:scale-95">Add amenities</button>
              </div>
            ) : (
              <>
                <div className="grid gap-5 md:grid-cols-3">
                  {ROOM_AMENITY_GROUPS.map((g) => (
                    <div key={g.title}>
                      <div className="text-xs font-semibold text-[var(--cb-text)]">{g.title}</div>
                      <div className="mt-2 space-y-1.5">
                        {g.items.map((item) => (
                          <label key={item.key} className="flex cursor-pointer items-center gap-2 text-sm text-[var(--cb-text)]">
                            <input type="checkbox" className="accent-[var(--cb-blue)]" checked={(type.amenities ?? []).includes(item.key)} onChange={() => toggleIn("amenities", item.key)} />
                            {item.label}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-4 text-xs text-[var(--cb-muted)]">Kênh bán áp dụng: Website (Booking Engine) — tiện ích của loại phòng hiện cùng thông tin phòng khi khách đặt online.</p>
              </>
            )}
          </>
        )}

        {/* bottom row */}
        <div className="flex items-center gap-3 border-t border-[var(--cb-bg)] pt-4">
          <Link href={`/${id}/room-types`} className="cb-btn-ghost px-4 py-2 text-sm transition hover:brightness-95 active:scale-95">← Quay lại</Link>
          <button onClick={createMode ? createSave : save} disabled={minus.minusAttempt} className="cb-btn-primary px-5 py-2 text-sm transition hover:brightness-95 active:scale-95 disabled:opacity-50">Lưu</button>
          {savedMsg && <span className="text-sm text-[#0e7a56]">{savedMsg}</span>}
        </div>
      </div>

      {/* ===== ngan Distribution (chi o che do sua) ===== */}
      {distributionOpen && !createMode && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDistributionOpen(false)} />
          <div className="absolute right-0 top-0 h-full w-[420px] max-w-[90vw] overflow-y-auto bg-surface p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[var(--cb-text)]">Distribution — {type.name}</h2>
              <button onClick={() => setDistributionOpen(false)} className="rounded-lg px-2 py-1 text-lg leading-none text-[var(--cb-muted)] transition hover:bg-[var(--cb-bg)] hover:text-[var(--cb-text)] active:scale-90" title="Đóng">×</button>
            </div>
            <p className="mt-2 text-xs text-[var(--cb-muted)]">PMS đi kênh qua Channex — chỉ gửi giá + tồn + hạn chế (ARI), không đồng bộ nội dung phòng (tên, mô tả, ảnh, tiện ích) sang Booking.com.</p>

            <div className="mt-4">
              <div className="text-xs font-bold tracking-wide text-[var(--cb-blue)]">CHANEX — TÀI KHOẢN KÊNH</div>
              {channexProperty && channexProperty.externalId ? (
                <p className="mt-2 text-sm text-[var(--cb-text)]">Đã nối Channex — mã khách sạn trên Channex: <span className="font-semibold">{channexProperty.externalId}</span> ({channexProperty.status ?? "—"}).</p>
              ) : (
                <p className="mt-2 text-sm text-[var(--cb-text)]">Khách sạn này chưa nối Channex — tạo ở trang Kênh bán.</p>
              )}
            </div>

            <div className="mt-5">
              <div className="text-xs font-bold tracking-wide text-[var(--cb-blue)]">LOẠI PHÒNG NÀY</div>
              <p className="mt-2 text-sm text-[var(--cb-text)]">
                Mã Channex: <span className="font-semibold">{channexTypeId ?? "Chưa map lên Channex"}</span>
              </p>
            </div>

            <div className="mt-5">
              <div className="text-xs font-bold tracking-wide text-[var(--cb-blue)]">GÓI GIÁ CỦA LOẠI NÀY</div>
              {typePlans.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--cb-muted)]">Chưa có gói giá nào.</p>
              ) : (
                <div className="mt-2 space-y-2">
                  {typePlans.map((p) => (
                    <div key={p.id} className="rounded-xl border border-[var(--cb-border)] px-3 py-2">
                      <div className="text-sm font-medium text-[var(--cb-text)]">{getChannelName(p.channelCode)} — {p.name}</div>
                      <div className="text-xs text-[var(--cb-muted)]">Mã Channex: {planChannex[p.id] ?? "chưa map"}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Link href={`/${id}/channels`} className="cb-btn-primary mt-6 inline-block px-4 py-2 text-sm transition hover:brightness-95 active:scale-95">
              Mở trang Kênh bán
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function GroupTitle({ title }: { title: string }) {
  return <div className="mb-3 text-xs font-bold tracking-wide text-[var(--cb-blue)]">{title}</div>;
}
