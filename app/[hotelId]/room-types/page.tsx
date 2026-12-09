"use client";

// ACCOM2 — app/[hotelId]/room-types/page.tsx (Accommodations — tab Types + Amenities)
// Tab Types: bang kieu Cloudbeds (thong ke, tim/loc, keo-tha, menu ⋮, Tags sua ngay trong bang).
// Tab Amenities: tien ich tung loai phong — dropdown moi tien ich chon loai phong ap dung.
// Suy luan (chua xac nhan tren Cloudbeds that): badge X/Y = so tien ich trong nhom da gan cho >= 1 loai.
// Phong vat ly xem/sua o tab Units trong trang chi tiet. Gia ban KHONG nam o day — nhap o Lich gia.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import type { Room, RoomType } from "@/lib/mock-data";
import { ROOM_TYPE_LABELS, ROOM_AMENITY_GROUPS, inferRoomTypeLabel } from "@/lib/mock-data";
import { useToast } from "@/components/Toast";

const inputSm =
  "rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary";
const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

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

// Icon don sac cho tung nhom tien ich (duong net, khong dung emoji).
function AmenityGroupIcon({ title }: { title: string }) {
  const cls = "h-4 w-4 shrink-0 text-ink";
  if (title === "Phòng tắm") {
    return (
      <svg viewBox="0 0 24 24" className={cls} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 12h18v2a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5v-2Z" />
        <path d="M6 12V6a2 2 0 0 1 4 0" />
      </svg>
    );
  }
  if (title === "Ăn uống & thư giãn") {
    return (
      <svg viewBox="0 0 24 24" className={cls} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 8h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V8Z" />
        <path d="M16 9.5h1.5a2.5 2.5 0 0 1 0 5H16" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={cls} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8" />
      <path d="M2 17h20" />
      <path d="M6 10V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4" />
    </svg>
  );
}

export default function HotelRoomTypesPage() {
  const params = useParams();
  const id = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const { showToast } = useToast();

  // ----- state: header + operations -----
  const [hotelName, setHotelName] = useState("Đang tải...");
  const [hotelCode, setHotelCode] = useState<string | undefined>(undefined);
  const [hotelStars, setHotelStars] = useState<number | undefined>(undefined);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  // Chi luu loai phong nao dang co goi gia (de chan xoa loai phong).
  const [planTypeIds, setPlanTypeIds] = useState<Set<string>>(new Set());
  const [activeRoomNumbers, setActiveRoomNumbers] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState("");
  // Trang thai tu dong luu (luu am tham 600ms sau moi thay doi).
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const loadedRef = useRef(false);
  // details goc da tai (de luu gop — khong xoa key ma trang khac quan, vd nameEn).
  const loadedDetailsRef = useRef<Record<string, Record<string, any>>>({});

  // ----- toolbar state -----
  const [typeSearch, setTypeSearch] = useState("");
  const [privacyFilter, setPrivacyFilter] = useState<"all" | "private" | "shared">("all");
  const [physicalFilter, setPhysicalFilter] = useState<"all" | "physical" | "virtual">("all");
  const [showAddType, setShowAddType] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  // ----- sua Tags ngay trong bang -----
  const [editingTagsId, setEditingTagsId] = useState<string | null>(null);
  const [tagsDraft, setTagsDraft] = useState("");
  const tagsCancelRef = useRef(false);

  // ----- tab Amenities hang loat -----
  const [subTab, setSubTab] = useState<"types" | "amenities">("types");
  const [amenSearch, setAmenSearch] = useState("");
  const [amenOnlyAssigned, setAmenOnlyAssigned] = useState(false);
  const [openAmenGroups, setOpenAmenGroups] = useState<string[]>([ROOM_AMENITY_GROUPS[0].title]);
  const [openAmenKey, setOpenAmenKey] = useState<string | null>(null);

  // ----- thu tu keo-tha (ban nhap, chua luu) -----
  const [displayOrder, setDisplayOrder] = useState<string[]>([]);
  const [orderDirty, setOrderDirty] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // ----- form tao loai phong -----
  const [typeName, setTypeName] = useState("");
  const [typeCode, setTypeCode] = useState("");
  const [typeLabel, setTypeLabel] = useState("");
  const [labelTouched, setLabelTouched] = useState(false);
  const [typeAdults, setTypeAdults] = useState(2);
  const [typeChildren, setTypeChildren] = useState(0);
  const [typeBed, setTypeBed] = useState("");
  const [typeSize, setTypeSize] = useState("");
  const [typeDesc, setTypeDesc] = useState("");

  // ----- LOAD everything of this hotel from Supabase -----
  useEffect(() => {
    (async () => {
      const [hotelRes, typesRes, roomsRes, planTypesRes, resRes] = await Promise.all([
        supabase.from("hotels").select("id, name, code, star_rating").eq("id", id).single(),
        supabase.from("room_types").select("*").eq("hotel_id", id),
        supabase.from("rooms").select("*").eq("hotel_id", id),
        supabase.from("rate_plans").select("room_type_id").eq("hotel_id", id),
        supabase.from("reservations").select("id, status").eq("hotel_id", id)
          .not("status", "in", '("cancelled","checked_out")'),
      ]);
      if (hotelRes.error || !hotelRes.data) {
        setDbError("Không tìm thấy khách sạn này trong cơ sở dữ liệu.");
        setLoading(false);
        return;
      }
      loadedRef.current = true;
      setHotelName(hotelRes.data.name);
      setHotelCode(hotelRes.data.code ?? undefined);
      setHotelStars(hotelRes.data.star_rating ?? undefined);
      const detailsMap: Record<string, Record<string, any>> = {};
      const types: RoomType[] = (typesRes.data ?? []).map((t) => {
        const d = (t.details ?? {}) as Record<string, any>;
        detailsMap[t.id] = d;
        return {
          id: t.id, code: t.code ?? undefined, name: t.name,
          maxOccupancy: t.max_occupancy, maxAdults: t.max_adults, maxChildren: t.max_children,
          maxInfants: t.max_infants, sizeM2: t.size_sqm ?? undefined,
          bedConfig: t.bed_config ?? "—", priceFloor: t.min_price ?? undefined, priceCeiling: t.max_price ?? undefined,
          descriptionVi: t.description_vi ?? undefined, descriptionEn: t.description_en ?? undefined,
          views: d.views ?? [], bedOptions: d.bedOptions ?? [], photos: d.photos ?? [], amenities: d.amenities ?? [],
          label: typeof d.label === "string" ? d.label : undefined,
          adultsIncluded: d.adultsIncluded ?? undefined,
          childrenIncluded: d.childrenIncluded ?? undefined,
          tags: d.tags ?? [],
          areas: d.areas ?? undefined,
          sortOrder: t.sort_order ?? undefined,
          active: t.active !== false,
        };
      });
      loadedDetailsRef.current = detailsMap;
      // Thu tu hien thi: sort_order (chua co thi xuong cuoi) roi den ten.
      types.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999) || a.name.localeCompare(b.name));
      setRoomTypes(types);
      setDisplayOrder(types.map((t) => t.id));
      setRooms((roomsRes.data ?? []).map((r) => ({
        number: r.number, roomTypeId: r.room_type_id,
        housekeepingStatus: (r.housekeeping_status ?? "clean") as Room["housekeepingStatus"],
        doorlockId: r.doorlock_id ?? undefined,
      })));
      setPlanTypeIds(new Set((planTypesRes.data ?? []).map((p) => p.room_type_id)));

      const resRows = resRes.data ?? [];
      if (resRows.length > 0) {
        const { data: rr } = await supabase
          .from("reservation_rooms").select("room_number")
          .in("reservation_id", resRows.map((r) => r.id));
        setActiveRoomNumbers(new Set((rr ?? []).map((x) => x.room_number)));
      }
      setLoading(false);
    })();
  }, [id]);

  // ----- SYNC room types + rooms to the database (debounced) -----
  useEffect(() => {
    if (!loadedRef.current) return;
    const t = setTimeout(async () => {
      setSaveState("saving");
      const typeRows = roomTypes.map((rt) => ({
        id: rt.id, hotel_id: id, account_id: ACCOUNT_ID, code: rt.code ?? null, name: rt.name,
        max_adults: rt.maxAdults, max_children: rt.maxChildren, max_infants: rt.maxInfants ?? 0,
        max_occupancy: rt.maxOccupancy ?? 2, size_sqm: rt.sizeM2 ?? null, bed_config: rt.bedConfig,
        min_price: rt.priceFloor ?? null, max_price: rt.priceCeiling ?? null,
        description_vi: rt.descriptionVi ?? null, description_en: rt.descriptionEn ?? null,
        active: rt.active !== false,
        sort_order: rt.sortOrder ?? null,
        // Luu gop details: giu key trang khac quan (vd nameEn o trang chi tiet).
        details: {
          ...(loadedDetailsRef.current[rt.id] ?? {}),
          views: rt.views ?? [], bedOptions: rt.bedOptions ?? [], photos: rt.photos ?? [], amenities: rt.amenities ?? [],
          label: rt.label ?? null, tags: rt.tags ?? [],
          areas: rt.areas ?? { sleeping: [], bathrooms: [] },
          adultsIncluded: rt.adultsIncluded ?? null, childrenIncluded: rt.childrenIncluded ?? null,
        },
      }));
      if (typeRows.length > 0) {
        const { error } = await supabase.from("room_types").upsert(typeRows);
        if (error) { setDbError(error.message); setSaveState("error"); return; }
      }
      const { data: dbTypes } = await supabase.from("room_types").select("id").eq("hotel_id", id);
      const keepT = new Set(roomTypes.map((x) => x.id));
      for (const d of dbTypes ?? []) {
        if (!keepT.has(d.id)) {
          const { error } = await supabase.from("room_types").delete().eq("id", d.id);
          if (error) { setDbError("Không xoá được loại phòng trong kho: " + error.message); setSaveState("error"); return; }
        }
      }
      const roomRows = rooms.map((r) => ({
        id: `${id}-${r.number}`, hotel_id: id, account_id: ACCOUNT_ID,
        room_type_id: r.roomTypeId, number: r.number, floor: Number(r.number.charAt(0)) || 1,
        housekeeping_status: r.housekeepingStatus, doorlock_id: r.doorlockId ?? null,
      }));
      if (roomRows.length > 0) {
        const { error } = await supabase.from("rooms").upsert(roomRows);
        if (error) { setDbError(error.message); setSaveState("error"); return; }
      }
      const { data: dbRooms } = await supabase.from("rooms").select("id").eq("hotel_id", id);
      const keepR = new Set(roomRows.map((x) => x.id));
      for (const d of dbRooms ?? []) {
        if (!keepR.has(d.id)) await supabase.from("rooms").delete().eq("id", d.id);
      }
      setSaveState("saved");
    }, 600);
    return () => clearTimeout(t);
  }, [roomTypes, rooms, id]);

  function addRoomType() {
    if (!typeName.trim()) { showToast("Chưa nhập tên loại phòng.", "error"); return; }
    const newId = slugifyTypeName(typeName);
    if (roomTypes.some((t) => t.id === newId)) { showToast("Loại phòng này đã tồn tại ở khách sạn này.", "error"); return; }
    const code = typeCode.trim().toUpperCase() || autoCodeFromName(typeName);
    if (roomTypes.some((t) => (t.code ?? "").toUpperCase() === code)) { showToast(`Mã "${code}" đã có — đổi mã khác.`, "error"); return; }
    const size = typeSize.trim() === "" ? undefined : Number(typeSize);
    if (size !== undefined && (!Number.isFinite(size) || size <= 0)) { showToast("Diện tích phải là số lớn hơn 0.", "error"); return; }
    const label = labelTouched && typeLabel ? typeLabel : inferRoomTypeLabel(typeName);
    setRoomTypes((p) => [
      ...p,
      {
        id: newId,
        code,
        name: typeName.trim(),
        maxOccupancy: typeAdults + typeChildren,
        maxAdults: typeAdults,
        maxChildren: typeChildren,
        adultsIncluded: typeAdults,
        childrenIncluded: typeChildren,
        bedConfig: typeBed.trim() || "—",
        sizeM2: size,
        descriptionVi: typeDesc.trim() || undefined,
        label,
        tags: [],
        sortOrder: p.length,
        active: true,
      },
    ]);
    setDisplayOrder((p) => [...p, newId]);
    setTypeName(""); setTypeCode(""); setTypeLabel(""); setLabelTouched(false);
    setTypeBed(""); setTypeSize(""); setTypeDesc("");
    setTypeAdults(2); setTypeChildren(0);
    setShowAddType(false);
    showToast(`Đã tạo loại phòng "${typeName.trim()}" — bấm tên loại phòng để thêm phòng vật lý ở tab Units.`, "success");
  }

  // Sua Tags ngay trong bang: Enter / bam ra ngoai thi luu (qua luu tu dong),
  // Esc thi huy. Co huy de bo qua lan blur khi input bi go khoi DOM.
  function commitTags(t: RoomType) {
    if (tagsCancelRef.current) { tagsCancelRef.current = false; return; }
    const tags = tagsDraft.split(",").map((s) => s.trim()).filter(Boolean);
    setRoomTypes((prev) => prev.map((x) => (x.id === t.id ? { ...x, tags } : x)));
    setEditingTagsId(null);
  }

  function copyRoomType(t: RoomType) {
    let baseId = slugifyTypeName(t.name + " ban sao");
    let newId = baseId;
    let n = 2;
    while (roomTypes.some((x) => x.id === newId)) { newId = `${baseId}-${n}`; n++; }
    let newCode = ((t.code ?? autoCodeFromName(t.name)) + "C").toUpperCase();
    let m = 2;
    while (roomTypes.some((x) => (x.code ?? "").toUpperCase() === newCode)) { newCode = `${(t.code ?? autoCodeFromName(t.name)).toUpperCase()}C${m}`; m++; }
    const copy: RoomType = {
      ...t,
      id: newId,
      code: newCode,
      name: `${t.name} (bản sao)`,
      views: [...(t.views ?? [])],
      bedOptions: [...(t.bedOptions ?? [])],
      photos: (t.photos ?? []).map((p) => ({ ...p })),
      amenities: [...(t.amenities ?? [])],
      tags: [...(t.tags ?? [])],
      areas: t.areas
        ? { sleeping: (t.areas.sleeping ?? []).map((s) => ({ ...s })), bathrooms: (t.areas.bathrooms ?? []).map((b) => ({ ...b })) }
        : undefined,
      sortOrder: roomTypes.length,
      active: true,
    };
    setRoomTypes((p) => [...p, copy]);
    setDisplayOrder((p) => [...p, newId]);
    setOpenMenuId(null);
    showToast(`Đã sao chép thành "${copy.name}" (chưa có phòng nào) — sửa tên/mã ở trang chi tiết nếu cần.`, "success");
  }

  function deleteRoomType(typeId: string) {
    if (rooms.some((r) => r.roomTypeId === typeId)) { showToast("Không xoá được: khách sạn này vẫn còn phòng thuộc loại đó — chuyển hoặc xoá hết phòng của loại này trước (tab Units trong trang chi tiết).", "error"); return; }
    if (planTypeIds.has(typeId)) { showToast("Không xoá được: vẫn còn gói giá thuộc loại này.", "error"); return; }
    setRoomTypes((p) => p.filter((t) => t.id !== typeId));
    setDisplayOrder((p) => p.filter((x) => x !== typeId));
    setOpenMenuId(null);
  }

  // ----- luu thu tu keo-tha (1 lan, sau khi bam nut) -----
  async function saveOrder() {
    setSaveState("saving");
    for (let i = 0; i < displayOrder.length; i++) {
      const { error } = await supabase.from("room_types").update({ sort_order: i }).eq("id", displayOrder[i]);
      if (error) { setDbError(error.message); setSaveState("error"); return; }
    }
    setRoomTypes((p) => p.map((t) => ({ ...t, sortOrder: displayOrder.indexOf(t.id) })));
    setOrderDirty(false);
    setSaveState("saved");
    showToast("Đã lưu thứ tự loại phòng.", "success");
  }

  function resetOrder() {
    const saved = [...roomTypes]
      .sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999) || a.name.localeCompare(b.name))
      .map((t) => t.id);
    setDisplayOrder(saved);
    setOrderDirty(false);
  }

  // ----- tab Amenities: loai phong nao ap dung 1 tien ich -----
  function amenTypeIds(amenKey: string): string[] {
    return roomTypes.filter((t) => (t.amenities ?? []).includes(amenKey)).map((t) => t.id);
  }
  // Tick/bo tick 1 loai phong cho 1 tien ich — luu qua luu tu dong 600ms da co.
  function toggleAmenityForType(amenKey: string, typeId: string) {
    setRoomTypes((prev) => prev.map((t) => {
      if (t.id !== typeId) return t;
      const cur = t.amenities ?? [];
      return { ...t, amenities: cur.includes(amenKey) ? cur.filter((k) => k !== amenKey) : [...cur, amenKey] };
    }));
  }
  function toggleAmenGroup(title: string) {
    setOpenAmenGroups((p) => (p.includes(title) ? p.filter((x) => x !== title) : [...p, title]));
  }
  // Dong dropdown tien ich khi bam Esc.
  useEffect(() => {
    if (!openAmenKey) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenAmenKey(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openAmenKey]);

  // ----- filtering -----
  const q = typeSearch.trim().toLowerCase();
  // Phase 1: moi loai phong deu la Private + Physical (khong co dorm, khong co phong ao).
  const dragLocked = q !== "" || privacyFilter !== "all" || physicalFilter !== "all";

  const orderedTypes = displayOrder
    .map((typeId) => roomTypes.find((t) => t.id === typeId))
    .filter((t): t is RoomType => !!t);

  const shownTypes = orderedTypes.filter((t) => {
    if (q && !t.name.toLowerCase().includes(q) && !(t.code ?? "").toLowerCase().includes(q)) return false;
    if (privacyFilter === "shared") return false;
    if (physicalFilter === "virtual") return false;
    return true;
  });

  function roomsOfType(t: RoomType): Room[] {
    return rooms.filter((r) => r.roomTypeId === t.id);
  }

  // ----- keo-tha doi thu tu -----
  function onDropOn(targetId: string) {
    if (!dragId || dragId === targetId) { setDragId(null); setDragOverId(null); return; }
    setDisplayOrder((p) => {
      const next = p.filter((x) => x !== dragId);
      const idx = next.indexOf(targetId);
      next.splice(idx < 0 ? next.length : idx, 0, dragId);
      return next;
    });
    setOrderDirty(true);
    setDragId(null);
    setDragOverId(null);
  }

  const totalUnits = rooms.length;

  // ----- tab Amenities: nhom hien sau khi tim/loc -----
  // Tim khong dau: dung slugify co san (bo dau + noi bang "-"), bo het "-" roi so sanh.
  const amenQ = slugifyTypeName(amenSearch).split("-").join("");
  const amenFiltering = amenQ !== "" || amenOnlyAssigned;
  const amenGroupsVisible = ROOM_AMENITY_GROUPS.map((g) => {
    const items = g.items.filter((item) => {
      if (amenQ && !slugifyTypeName(item.label).split("-").join("").includes(amenQ)) return false;
      if (amenOnlyAssigned && amenTypeIds(item.key).length === 0) return false;
      return true;
    });
    return {
      title: g.title,
      items,
      total: g.items.length,
      assignedCount: g.items.filter((item) => amenTypeIds(item.key).length > 0).length,
    };
  }).filter((g) => g.items.length > 0);

  return (
    <div>
      <Link href="/hotels" className="text-sm font-medium text-primary hover:underline">
        ← Tất cả khách sạn
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-ink">{hotelName}</h1>
        {hotelCode && (
          <span className="rounded-md bg-primary-soft px-2 py-0.5 text-xs font-semibold text-muted">{hotelCode}</span>
        )}
        {hotelStars && <span className="text-amber-500">{"★".repeat(hotelStars)}</span>}
      </div>
      <p className="mt-1 text-sm text-muted">
        Trang quản lí riêng của khách sạn này — không ảnh hưởng khách sạn khác.
      </p>
      {saveState !== "idle" && (
        <p className={`mt-1 text-[13px] ${saveState === "error" ? "text-danger" : saveState === "saving" ? "text-muted" : "text-success"}`}>
          {saveState === "saving" ? "Đang lưu..." : saveState === "saved" ? "✓ Đã lưu tự động." : "Lỗi khi lưu — xem thông báo đỏ phía trên."}
        </p>
      )}
      {loading && <p className="mt-3 text-sm text-muted">Đang tải dữ liệu từ Supabase...</p>}
      {dbError && <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Lỗi cơ sở dữ liệu: {dbError}</p>}

      {/* ===== ACCOMMODATIONS — TAB TYPES ===== */}
      <div className="cb-card mt-5 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-bold text-ink">Accommodations</h2>
          {subTab === "types" && (
            <div className="ml-auto">
              <button onClick={() => setShowAddType((v) => !v)} className="cb-btn-primary px-4 py-2 text-sm transition hover:brightness-95 active:scale-95">
                + Accommodation type
              </button>
            </div>
          )}
        </div>
        <div className="mt-3 flex gap-1 border-b border-line">
          <button
            type="button"
            onClick={() => { setSubTab("types"); setOpenAmenKey(null); }}
            className={`border-b-2 px-4 py-2 text-sm transition hover:text-[var(--cb-text)] active:scale-95 ${subTab === "types" ? "border-primary font-semibold text-primary" : "border-transparent text-muted"}`}
          >
            Types
          </button>
          <button
            type="button"
            onClick={() => { setSubTab("amenities"); setOpenAmenKey(null); }}
            className={`border-b-2 px-4 py-2 text-sm transition hover:text-[var(--cb-text)] active:scale-95 ${subTab === "amenities" ? "border-primary font-semibold text-primary" : "border-transparent text-muted"}`}
          >
            Amenities
          </button>
        </div>

        {subTab === "types" && (<>
        {/* thong ke dau trang */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-8 rounded-xl border border-line px-5 py-4">
            <div>
              <div className="text-xs text-muted">Total types</div>
              <div className="mt-0.5 text-xl font-bold text-ink">{roomTypes.length}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Total units</div>
              <div className="mt-0.5 text-xl font-bold text-ink">{totalUnits}</div>
            </div>
          </div>
          <div className="flex items-center gap-8 rounded-xl border border-line px-5 py-4">
            <div>
              <div className="text-xs text-muted">Private units</div>
              <div className="mt-0.5 text-xl font-bold text-ink">{totalUnits}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Shared units</div>
              <div className="mt-0.5 text-xl font-bold text-ink">0</div>
            </div>
          </div>
        </div>

        {/* toolbar: tim kiem + loc */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input
            className={`${inputSm} min-w-64 flex-1`}
            placeholder="Tìm theo tên hoặc mã loại phòng"
            value={typeSearch}
            onChange={(e) => setTypeSearch(e.target.value)}
          />
          <select className={inputSm} value={privacyFilter} onChange={(e) => setPrivacyFilter(e.target.value as "all" | "private" | "shared")} title="Lọc theo quyền riêng tư">
            <option value="all">Privacy: All</option>
            <option value="private">Private</option>
            <option value="shared">Shared</option>
          </select>
          <select className={inputSm} value={physicalFilter} onChange={(e) => setPhysicalFilter(e.target.value as "all" | "physical" | "virtual")} title="Lọc theo phòng vật lý hay phòng ảo">
            <option value="all">Physical or Virtual: All</option>
            <option value="physical">Physical</option>
            <option value="virtual">Virtual</option>
          </select>
        </div>
        {dragLocked && (
          <p className="mt-2 text-xs text-muted">Đang tìm kiếm hoặc lọc — tắt tìm kiếm/bộ lọc để kéo đổi thứ tự loại phòng.</p>
        )}
        {orderDirty && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-primary-soft px-3 py-2 text-sm text-ink">
            <span>Đã đổi thứ tự — bấm Lưu thứ tự để ghi lại.</span>
            <button onClick={saveOrder} className="cb-btn-primary px-3 py-1.5 text-xs transition hover:brightness-95 active:scale-95">Lưu thứ tự</button>
            <button onClick={resetOrder} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition hover:bg-[var(--nui-bg)] active:scale-95">Hoàn tác</button>
          </div>
        )}

        {/* form tao loai phong */}
        {showAddType && (
          <div className="mt-4 rounded-lg border border-line bg-[var(--nui-bg)] p-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="text-xs font-medium text-muted">
                Tên loại phòng *
                <input className={`${inputSm} mt-1 w-full`} placeholder="VD: Phòng Đôi" value={typeName} onChange={(e) => setTypeName(e.target.value)} />
              </label>
              <label className="text-xs font-medium text-muted">
                Mã ngắn
                <input className={`${inputSm} mt-1 w-full`} placeholder="VD: DLX — để trống: tự lấy từ tên (Phòng Đôi → PD)" value={typeCode} onChange={(e) => setTypeCode(e.target.value.toUpperCase())} />
              </label>
              <label className="text-xs font-medium text-muted">
                Label (tên chuẩn)
                <select
                  className={`${inputSm} mt-1 w-full`}
                  value={labelTouched ? typeLabel : ""}
                  onChange={(e) => { setTypeLabel(e.target.value); setLabelTouched(true); }}
                >
                  <option value="">Tự động theo tên ({inferRoomTypeLabel(typeName) || "Standard Room"})</option>
                  {ROOM_TYPE_LABELS.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-medium text-muted">
                Kiểu giường
                <input className={`${inputSm} mt-1 w-full`} placeholder="VD: King / 2 giường đơn" value={typeBed} onChange={(e) => setTypeBed(e.target.value)} />
              </label>
              <label className="text-xs font-medium text-muted">
                Người lớn tối đa
                <input type="number" min={1} className={`${inputSm} mt-1 w-full`} value={typeAdults} onChange={(e) => setTypeAdults(Number(e.target.value))} />
              </label>
              <label className="text-xs font-medium text-muted">
                Trẻ em tối đa
                <input type="number" min={0} className={`${inputSm} mt-1 w-full`} value={typeChildren} onChange={(e) => setTypeChildren(Number(e.target.value))} />
              </label>
              <label className="text-xs font-medium text-muted">
                Diện tích (m²)
                <input className={`${inputSm} mt-1 w-full`} placeholder="VD: 28" value={typeSize} onChange={(e) => setTypeSize(e.target.value)} />
              </label>
              <label className="text-xs font-medium text-muted md:col-span-2">
                Mô tả ngắn (hiện cho khách xem)
                <input className={`${inputSm} mt-1 w-full`} placeholder="VD: Phòng view sông, ban công riêng" value={typeDesc} onChange={(e) => setTypeDesc(e.target.value)} />
              </label>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button className="cb-btn-primary px-4 py-2 text-sm transition hover:brightness-95 active:scale-95" onClick={addRoomType}>+ Thêm loại phòng</button>
              <button
                className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-[var(--nui-bg)] active:scale-95"
                onClick={() => setShowAddType(false)}
              >
                Huỷ
              </button>
              <span className="text-xs text-muted">
                Giá bán nhập ở <Link href={`/${id}/rates`} className="font-medium text-primary hover:underline">Lịch giá</Link> sau khi tạo loại phòng. Số khách gồm trong giá mặc định bằng sức chứa tối đa — sửa ở trang chi tiết nếu cần.
              </span>
            </div>
          </div>
        )}

        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--nui-bg)] text-left text-xs uppercase tracking-wide text-muted">
              <th className="w-8 py-2 pr-1 font-semibold"></th>
              <th className="py-2 pr-3 font-semibold">#</th>
              <th className="py-2 pr-3 font-semibold">Name</th>
              <th className="py-2 pr-3 font-semibold">Code</th>
              <th className="py-2 pr-3 font-semibold">Max unit occupancy</th>
              <th className="py-2 pr-3 font-semibold">Total units</th>
              <th className="py-2 pr-3 font-semibold">Tags</th>
              <th className="py-2 pr-3 font-semibold">Privacy</th>
              <th className="w-10 py-2 text-right font-semibold"></th>
            </tr>
          </thead>
          <tbody>
            {shownTypes.map((t, i) => {
              const typeRooms = roomsOfType(t);
              const menuOpen = openMenuId === t.id;
              return (
                <tr
                  key={t.id}
                  draggable={!dragLocked && editingTagsId !== t.id}
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); setDragId(t.id); }}
                  onDragEnd={() => { setDragId(null); setDragOverId(null); }}
                  onDragOver={(e) => { if (dragId && dragId !== t.id) { e.preventDefault(); setDragOverId(t.id); } }}
                  onDrop={(e) => { e.preventDefault(); onDropOn(t.id); }}
                  className={`border-b border-[var(--nui-bg)] align-top ${dragOverId === t.id ? "border-t-2 border-t-primary bg-primary-soft" : ""} ${dragId === t.id ? "opacity-50" : ""}`}
                >
                  <td className="py-2.5 pr-1">
                    <span className={`cursor-grab text-base leading-none text-muted ${dragLocked ? "opacity-30" : ""}`} title={dragLocked ? "Đang tìm/lọc — không kéo được" : "Kéo để đổi thứ tự"}>⠿</span>
                  </td>
                  <td className="py-2.5 pr-3 text-muted">{i + 1}</td>
                  <td className="py-2.5 pr-3 font-medium">
                    <Link href={`/hotels/${id}/room-types/${t.id}`} className="text-primary hover:underline" title="Mở trang chi tiết loại phòng này">
                      {t.name}
                    </Link>
                    {(t.active ?? true) === false && (
                      <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-medium text-danger">Ngừng bán</span>
                    )}
                    <div className="text-xs font-normal text-muted">Physical</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="rounded-md bg-primary-soft px-2 py-0.5 text-xs font-semibold text-muted">{t.code ?? "—"}</span>
                  </td>
                  <td className="py-2.5 pr-3">{t.maxOccupancy} khách</td>
                  <td className="py-2.5 pr-3">{typeRooms.length}</td>
                  <td className="py-2.5 pr-3">
                    {editingTagsId === t.id ? (
                      <input
                        autoFocus
                        className="w-44 rounded-lg border border-[var(--cb-blue)] px-2 py-1 text-xs outline-none"
                        value={tagsDraft}
                        placeholder="VD: View biển, Mới sửa"
                        onChange={(e) => setTagsDraft(e.target.value)}
                        onBlur={() => commitTags(t)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                          if (e.key === "Escape") { tagsCancelRef.current = true; setEditingTagsId(null); }
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => { setEditingTagsId(t.id); setTagsDraft((t.tags ?? []).join(", ")); }}
                        title="Bấm để sửa Tags"
                        className="cursor-pointer rounded-lg px-1 py-0.5 text-left transition hover:bg-[var(--nui-bg)] active:scale-95"
                      >
                        {(t.tags ?? []).length > 0 ? (
                          <span className="flex flex-wrap gap-1">
                            {(t.tags ?? []).map((tag) => (
                              <span key={tag} className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-muted">{tag}</span>
                            ))}
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </button>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-muted">Private</span>
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="relative inline-block">
                      <button
                        onClick={() => setOpenMenuId(menuOpen ? null : t.id)}
                        className="rounded-lg px-2 py-1 text-base leading-none text-muted transition hover:bg-[var(--nui-bg)] hover:text-ink active:scale-90"
                        title="Thao tác"
                      >
                        ⋮
                      </button>
                      {menuOpen && (
                        <>
                          <div className="fixed inset-0 z-10" onClick={() => setOpenMenuId(null)} />
                          <div className="absolute right-0 z-20 mt-1 w-48 rounded-xl border border-line bg-surface py-1 text-left shadow-lg">
                            <Link
                              href={`/hotels/${id}/room-types/${t.id}`}
                              className="block px-3 py-2 text-[13px] text-ink transition hover:bg-[var(--nui-bg)]"
                              onClick={() => setOpenMenuId(null)}
                            >
                              Sửa
                            </Link>
                            <button
                              onClick={() => copyRoomType(t)}
                              className="block w-full px-3 py-2 text-left text-[13px] text-ink transition hover:bg-[var(--nui-bg)] active:scale-[0.98]"
                            >
                              Sao chép loại phòng
                            </button>
                            <Link
                              href={`/hotels/${id}/room-types/${t.id}?distribution=1`}
                              className="block px-3 py-2 text-[13px] text-ink transition hover:bg-[var(--nui-bg)]"
                              onClick={() => setOpenMenuId(null)}
                            >
                              Quản lý phân phối
                            </Link>
                            <button
                              onClick={() => deleteRoomType(t.id)}
                              className="block w-full px-3 py-2 text-left text-[13px] font-medium text-danger transition hover:bg-danger-soft active:scale-[0.98]"
                            >
                              Xoá
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {shownTypes.length === 0 && (
              <tr><td colSpan={9} className="py-6 text-center text-muted">{roomTypes.length === 0 ? "Chưa có loại phòng nào — bấm \"+ Accommodation type\" để tạo." : "Không tìm thấy loại phòng nào khớp."}</td></tr>
            )}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-muted">
          Giá bán không nằm ở đây: giá theo từng kênh nhập ở trang Lịch giá (tab Giá theo kênh) — để khỏi có 2 nơi cùng giữ 1 giá. Phòng vật lý của từng loại xem ở tab Units trong trang chi tiết.
        </p>
        </>)}

        {/* ===== ACCOMMODATIONS — TAB AMENITIES (hang loat) ===== */}
        {subTab === "amenities" && (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <input
                className={`${inputSm} min-w-64 flex-1`}
                placeholder="Tìm tiện ích..."
                value={amenSearch}
                onChange={(e) => setAmenSearch(e.target.value)}
              />
              <button
                type="button"
                onClick={() => setAmenOnlyAssigned((v) => !v)}
                className={`rounded-lg border px-3 py-2 text-sm font-medium transition hover:brightness-95 active:scale-95 ${amenOnlyAssigned ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink hover:bg-[var(--nui-bg)]"}`}
                title="Chỉ hiện tiện ích đã gán cho ít nhất 1 loại phòng"
              >
                Chỉ hiện đã gán
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {amenGroupsVisible.map((g) => {
                const isOpen = amenFiltering || openAmenGroups.includes(g.title);
                return (
                  <div key={g.title} className="rounded-xl border border-line">
                    <button
                      type="button"
                      onClick={() => toggleAmenGroup(g.title)}
                      className="flex w-full items-center gap-2 px-4 py-3 text-left transition hover:bg-[var(--nui-bg)] active:scale-[0.99]"
                    >
                      <AmenityGroupIcon title={g.title} />
                      <span className="text-sm font-semibold text-ink">{g.title}</span>
                      <span className="ml-auto rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-muted">{g.assignedCount} / {g.total}</span>
                      <span className={`text-base leading-none text-muted transition-transform ${isOpen ? "rotate-90" : ""}`}>›</span>
                    </button>
                    {isOpen && (
                      <div className="border-t border-line">
                        {g.items.map((item) => {
                          const selectedIds = amenTypeIds(item.key);
                          const ddOpen = openAmenKey === item.key;
                          return (
                            <div key={item.key} className="flex items-center gap-3 border-b border-[var(--nui-bg)] px-4 py-2.5 last:border-b-0">
                              <span className="text-sm text-ink">{item.label}</span>
                              <div className="relative ml-auto shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setOpenAmenKey(ddOpen ? null : item.key)}
                                  className="flex w-72 items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-sm transition hover:border-primary active:scale-[0.98]"
                                >
                                  {selectedIds.length === 0 ? (
                                    <span className="flex-1 truncate text-muted">Chọn loại phòng...</span>
                                  ) : (
                                    <span className="flex flex-1 flex-wrap gap-1">
                                      {selectedIds.slice(0, 2).map((typeId) => {
                                        const t = roomTypes.find((x) => x.id === typeId);
                                        return t ? (
                                          <span key={typeId} className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-muted">{t.name}</span>
                                        ) : null;
                                      })}
                                      {selectedIds.length > 2 && (
                                        <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-muted">+{selectedIds.length - 2}</span>
                                      )}
                                    </span>
                                  )}
                                  <span className="shrink-0 text-xs text-muted">▾</span>
                                </button>
                                {ddOpen && (
                                  <>
                                    <div className="fixed inset-0 z-10" onClick={() => setOpenAmenKey(null)} />
                                    <div className="absolute right-0 z-20 mt-1 w-72 rounded-xl border border-line bg-surface py-1 shadow-lg">
                                      {roomTypes.length === 0 && (
                                        <p className="px-3 py-2 text-sm text-muted">Chưa có loại phòng nào.</p>
                                      )}
                                      {roomTypes.map((t) => (
                                        <label key={t.id} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-ink transition hover:bg-[var(--nui-bg)]">
                                          <input
                                            type="checkbox"
                                            className="accent-[var(--cb-blue)]"
                                            checked={selectedIds.includes(t.id)}
                                            onChange={() => toggleAmenityForType(item.key, t.id)}
                                          />
                                          <span className="flex-1">{t.name}</span>
                                          {t.code && <span className="text-xs text-muted">{t.code}</span>}
                                        </label>
                                      ))}
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
              {amenGroupsVisible.length === 0 && (
                <p className="py-6 text-center text-sm text-muted">Không tìm thấy tiện ích nào khớp.</p>
              )}
            </div>
            <p className="mt-3 text-xs text-muted">
              Tiện ích ở đây là tiện ích của từng loại phòng — cùng dữ liệu với tab Amenities trong trang chi tiết loại phòng. Thay đổi lưu tự động.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
