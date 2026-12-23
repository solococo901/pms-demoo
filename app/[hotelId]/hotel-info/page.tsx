"use client";
// AUDIT1256-20261223 — Thong tin khach san can property.edit de sua.
// NEGMONEY1-20261217 — vi/kinh do ngoai khoang, zoom/khoang cach am: bao loi + chan luu/them.
// NOMINUS2-20261217 — thu go dau tru o zoom/khoang cach thi o do + khoa luu/them toi khi xoa trong o (vi/kinh do duoc am, khong ap).

// NATEUI13 — app/[hotelId]/hotel-info/page.tsx (Thong tin chung)
// Trang rieng 4 tab con: Thong tin dang ky | Tien ich | Hinh anh | Dia diem lan can; luu ca profile de khong mat phan chua sua.
// Doi sang token toi gian 2026-11-21.

import { useEffect, useRef, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import { NEGATIVE_MONEY_ERROR, useMinusAttempt } from "@/lib/money-input"; // NOMINUS2-20261217
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import {
  AMENITY_GROUPS,
  type Hotel,
  type HotelAlerts,
  type HotelConfig,
  type HotelPhoto,
  type NamedPolicy,
  type NearbyCategory,
  type NearbyPlace,
  type PaymentMethods,
} from "@/lib/mock-data";
import { useToast } from "@/components/Toast";

const inputCls =
  "w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary";
// Ban input khong w-full, dung cho cac dong form nhieu o nam ngang.
const rowInputCls =
  "rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary";
const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";
// NEGMONEY1-20261217: o sai khoang thi vien do + dong loi ngay duoi o.
const negCls = (bad: boolean) => (bad ? "border-danger focus:border-danger" : "");
function RangeError({ bad, text }: { bad: boolean; text: string }) {
  return bad ? <span className="mt-1 block text-xs font-medium text-danger">{text}</span> : null;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="text-muted">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function SaveRow({ msg, onSave, disabled }: { msg: string; onSave: () => void; disabled?: boolean }) {
  return (
    <div className="mt-5 flex items-center gap-3 border-t border-[var(--nui-bg)] pt-4">
      <button onClick={onSave} disabled={disabled} className="cb-btn-primary px-5 py-2 text-sm disabled:opacity-50">
        Lưu
      </button>
      {msg && <span className={`text-sm ${msg.startsWith("Lỗi") ? "font-medium text-danger" : "text-success"}`}>{msg}</span>}
    </div>
  );
}

function GroupTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mt-6 text-[13px] font-bold uppercase tracking-wide text-primary first:mt-0">
      {children}
    </h3>
  );
}

const NEARBY_LABELS: Record<NearbyCategory, string> = {
  nearest: "Địa điểm gần nhất",
  popular: "Địa điểm nổi tiếng",
  airport: "Sân bay gần nhất",
  tourist: "Điểm du lịch",
  food: "Nhà hàng & chợ địa phương",
};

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

type SubTab = "info" | "amenities" | "photos" | "nearby";

export default function HotelInfoPage() {
  const { showToast } = useToast();
  const params = useParams();
  const id = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const canEdit = useHotelPermissions(id).can("property.edit");

  // ----- state: profile (loaded from DB; unedited parts are kept as-is for save) -----
  const [hotel, setHotel] = useState<Hotel>({
    id, name: "Đang tải...", address: "", phone: "", email: "",
    checkInTime: "14:00", checkOutTime: "12:00",
  });
  const [config, setConfig] = useState<HotelConfig>(DEFAULT_CONFIG);
  const [amenities, setAmenities] = useState<string[]>([]);
  const [photos, setPhotos] = useState<HotelPhoto[]>([]);
  const [nearby, setNearby] = useState<NearbyPlace[]>([]);
  const [payPolicies, setPayPolicies] = useState<NamedPolicy[]>([]);
  const [cancelPolicies, setCancelPolicies] = useState<NamedPolicy[]>([]);
  const [methods, setMethods] = useState<PaymentMethods>(DEFAULT_METHODS);
  const [alerts, setAlerts] = useState<HotelAlerts>(DEFAULT_ALERTS);
  const [savedMsg, setSavedMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState("");
  const loadedRef = useRef(false);
  // Profile goc da nap — de khi luu thi gop, khong xoa key la (vd 6 key moi cua trang /property).
  const [loadedProfile, setLoadedProfile] = useState<Record<string, any> | null>(null);
  const [sub, setSub] = useState<SubTab>("info");
  // ----- form them dia diem lan can -----
  const [nbCategory, setNbCategory] = useState<NearbyCategory>("tourist");
  const [nbName, setNbName] = useState("");
  const [nbDistance, setNbDistance] = useState(0);
  // NOMINUS2-20261217: zoom khoa Luu, khoang cach dia diem khoa nut Them (rieng nhau);
  // xoa trong o thi go khoa ke ca khi o vua nap lai sau khi doi tab.
  const minus = useMinusAttempt();
  const minusNb = useMinusAttempt();
  const minusInput = (e: Parameters<typeof minus.input>[0]) => { minus.input(e); if (e.currentTarget.value === "") minus.reset(); };
  const minusNbInput = (e: Parameters<typeof minusNb.input>[0]) => { minusNb.input(e); if (e.currentTarget.value === "") minusNb.reset(); };
  // ----- form them anh bang link -----
  const [newPhotoUrl, setNewPhotoUrl] = useState("");
  const [newPhotoCaption, setNewPhotoCaption] = useState("");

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
      setLoadedProfile(profile);
      setHotel({
        id: row.id, code: row.code ?? undefined, name: row.name,
        nameEn: profile.nameEn, address: row.address ?? "", country: profile.country,
        city: row.city ?? undefined, ward: profile.ward, area: profile.area,
        phone: profile.phone ?? "", email: profile.email ?? "",
        starRating: row.star_rating ?? undefined,
        businessType: profile.businessType, timezone: row.timezone ?? undefined,
        checkInTime: (row.check_in_time ?? "14:00").slice(0, 5),
        checkOutTime: (row.check_out_time ?? "12:00").slice(0, 5),
        latitude: row.latitude ?? undefined, longitude: row.longitude ?? undefined,
        mapZoom: profile.mapZoom, logoUrl: profile.logoUrl,
        websiteUrl: profile.websiteUrl, bookingEngineUrl: profile.bookingEngineUrl,
        descriptionVi: profile.descriptionVi, descriptionEn: profile.descriptionEn,
      });
      if (profile.config) setConfig(profile.config as HotelConfig);
      setAmenities(profile.amenities ?? []);
      setPhotos(profile.photos ?? []);
      setNearby(profile.nearby ?? []);
      setPayPolicies(profile.paymentPolicies ?? []);
      setCancelPolicies(profile.cancellationPolicies ?? []);
      if (profile.paymentMethods) setMethods(profile.paymentMethods as PaymentMethods);
      if (profile.alerts) setAlerts(profile.alerts as HotelAlerts);
      setLoading(false);
    })();
  }, [id]);

  // ----- SAVE: gop voi profile goc da nap roi moi ghi (khong xoa key la) -----
  const save = async () => {
    if (!canEdit) { setSavedMsg("Lỗi: vai của bạn chỉ xem, không có quyền sửa."); return; }
    if (!loadedRef.current) return;
    if (minus.minusAttempt) { setSavedMsg("Lỗi khi lưu: " + NEGATIVE_MONEY_ERROR); return; } // NOMINUS2-20261217
    // NEGMONEY1-20261217: dau am cua vi/kinh do la dung (nam/tay ban cau), chi chan ngoai khoang.
    if (hotel.latitude != null && !(hotel.latitude >= -90 && hotel.latitude <= 90)) { setSavedMsg("Lỗi khi lưu: Vĩ độ phải từ -90 đến 90."); return; }
    if (hotel.longitude != null && !(hotel.longitude >= -180 && hotel.longitude <= 180)) { setSavedMsg("Lỗi khi lưu: Kinh độ phải từ -180 đến 180."); return; }
    if (hotel.mapZoom != null && !(hotel.mapZoom >= 0 && hotel.mapZoom <= 22)) { setSavedMsg("Lỗi khi lưu: Mức zoom phải từ 0 đến 22 — không được nhập số âm."); return; }
    if (nearby.some((n) => !(n.distanceKm >= 0))) { setSavedMsg("Lỗi khi lưu: khoảng cách địa điểm lân cận không được âm — xoá địa điểm sai rồi thêm lại."); return; }
    const profile = {
      ...(loadedProfile ?? {}),
      nameEn: hotel.nameEn, country: hotel.country, ward: hotel.ward, area: hotel.area,
      phone: hotel.phone, email: hotel.email, businessType: hotel.businessType,
      websiteUrl: hotel.websiteUrl, bookingEngineUrl: hotel.bookingEngineUrl, logoUrl: hotel.logoUrl,
      descriptionVi: hotel.descriptionVi, descriptionEn: hotel.descriptionEn, mapZoom: hotel.mapZoom,
      config, amenities, photos, nearby,
      paymentPolicies: payPolicies, cancellationPolicies: cancelPolicies,
      paymentMethods: methods, alerts,
    };
    const { error } = await supabase.from("hotels").update({
      name: hotel.name, code: hotel.code || null, address: hotel.address || null, city: hotel.city || null,
      star_rating: hotel.starRating ?? null,
      timezone: hotel.timezone || null,
      check_in_time: hotel.checkInTime, check_out_time: hotel.checkOutTime,
      latitude: hotel.latitude ?? null, longitude: hotel.longitude ?? null,
      profile,
    }).eq("id", id);
    setSavedMsg(error ? "Lỗi khi lưu: " + error.message : "✓ Đã lưu vào cơ sở dữ liệu.");
  };

  const subBtn = (active: boolean) =>
    active
      ? "border-b-2 border-primary px-4 py-2.5 text-sm font-semibold text-primary"
      : "border-b-2 border-transparent px-4 py-2.5 text-sm text-muted hover:text-ink";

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

      {/* ===== 4 tab con cua Thong tin chung ===== */}
      <div className="mt-5 flex flex-wrap border-b border-line">
        <button className={subBtn(sub === "info")} onClick={() => setSub("info")}>Thông tin đăng ký</button>
        <button className={subBtn(sub === "amenities")} onClick={() => setSub("amenities")}>Tiện ích</button>
        <button className={subBtn(sub === "photos")} onClick={() => setSub("photos")}>Hình ảnh</button>
        <button className={subBtn(sub === "nearby")} onClick={() => setSub("nearby")}>Địa điểm lân cận</button>
      </div>

      <div className="cb-card mt-5 p-5">
        {/* ----- registration info ----- */}
        {sub === "info" && (
          <div>
            <h2 className="text-[13px] font-bold uppercase tracking-wide text-muted">
              Thông tin đăng ký khách sạn
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Mã khách sạn">
                <input
                  className={inputCls}
                  value={hotel.code ?? ""}
                  placeholder="Nhập mã, VD: DEMO"
                  disabled={!canEdit || (!!hotel.code)}
                  onChange={(e) => setHotel({ ...hotel, code: e.target.value || undefined })}
                />
              </Field>
              <Field label="Tên khách sạn *">
                <input disabled={!canEdit} className={inputCls} value={hotel.name} onChange={(e) => setHotel({ ...hotel, name: e.target.value })} />
              </Field>
              <Field label="Tên tiếng Anh">
                <input disabled={!canEdit} className={inputCls} value={hotel.nameEn ?? ""} onChange={(e) => setHotel({ ...hotel, nameEn: e.target.value })} />
              </Field>
              <Field label="Hạng sao">
                <select disabled={!canEdit} className={inputCls} value={hotel.starRating ?? ""} onChange={(e) => setHotel({ ...hotel, starRating: e.target.value === "" ? undefined : Number(e.target.value) })}>
                  <option value="">— Chưa xếp hạng —</option>
                  {[1, 2, 3, 4, 5].map((s) => (<option key={s} value={s}>{s} sao</option>))}
                </select>
              </Field>
              <Field label="Loại hình kinh doanh">
                <select disabled={!canEdit} className={inputCls} value={hotel.businessType ?? "Hotel"} onChange={(e) => setHotel({ ...hotel, businessType: e.target.value })}>
                  {["Hotel", "Apartment", "Resort", "Homestay", "Villa"].map((t) => (<option key={t}>{t}</option>))}
                </select>
              </Field>
              <Field label="Múi giờ của khách sạn">
                <select disabled={!canEdit} className={inputCls} value={hotel.timezone ?? "Asia/Ho_Chi_Minh"} onChange={(e) => setHotel({ ...hotel, timezone: e.target.value })}>
                  <option value="Asia/Ho_Chi_Minh">(GMT+07:00) Hồ Chí Minh</option>
                  <option value="Asia/Bangkok">(GMT+07:00) Bangkok</option>
                  <option value="Asia/Jakarta">(GMT+07:00) Jakarta</option>
                  <option value="Asia/Singapore">(GMT+08:00) Singapore</option>
                  <option value="Asia/Kuala_Lumpur">(GMT+08:00) Kuala Lumpur</option>
                  <option value="Asia/Manila">(GMT+08:00) Manila</option>
                  <option value="Asia/Shanghai">(GMT+08:00) Thượng Hải</option>
                  <option value="Asia/Hong_Kong">(GMT+08:00) Hồng Kông</option>
                  <option value="Asia/Tokyo">(GMT+09:00) Tokyo</option>
                  <option value="Asia/Seoul">(GMT+09:00) Seoul</option>
                  <option value="Asia/Dubai">(GMT+04:00) Dubai</option>
                  <option value="Europe/London">(GMT+00:00) London</option>
                  <option value="Europe/Paris">(GMT+01:00) Paris</option>
                  <option value="America/New_York">(GMT-05:00) New York</option>
                  <option value="America/Los_Angeles">(GMT-08:00) Los Angeles</option>
                  <option value="Australia/Sydney">(GMT+11:00) Sydney</option>
                  <option value="Pacific/Auckland">(GMT+13:00) Auckland</option>
                  <option value="UTC">(GMT+00:00) UTC</option>
                </select>
              </Field>
              <Field label="Số điện thoại liên hệ *">
                <input disabled={!canEdit} className={inputCls} value={hotel.phone} onChange={(e) => setHotel({ ...hotel, phone: e.target.value })} />
              </Field>
              <Field label="Email *">
                <input disabled={!canEdit} className={inputCls} value={hotel.email} onChange={(e) => setHotel({ ...hotel, email: e.target.value })} />
              </Field>
              <Field label="Logo khách sạn">
                {hotel.logoUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={hotel.logoUrl} alt="Logo khách sạn" className="mb-2 h-12 w-auto rounded-lg border border-line bg-surface object-contain" />
                )}
                <input disabled={!canEdit}
                  className={inputCls}
                  value={hotel.logoUrl ?? ""}
                  placeholder="Dán link ảnh logo (https://...)"
                  onChange={(e) => setHotel({ ...hotel, logoUrl: e.target.value || undefined })}
                />
                {hotel.logoUrl && (
                  <button disabled={!canEdit} onClick={() => setHotel({ ...hotel, logoUrl: undefined })} className="mt-1 text-xs font-medium text-danger hover:underline">
                    Xoá logo
                  </button>
                )}
              </Field>
              <Field label="Website">
                <input disabled={!canEdit} className={inputCls} value={hotel.websiteUrl ?? ""} onChange={(e) => setHotel({ ...hotel, websiteUrl: e.target.value })} />
              </Field>
              <Field label="Trang đặt phòng (Booking Engine)">
                <input disabled={!canEdit} className={inputCls} value={hotel.bookingEngineUrl ?? ""} onChange={(e) => setHotel({ ...hotel, bookingEngineUrl: e.target.value })} />
              </Field>
              <Field label="Địa chỉ">
                <input disabled={!canEdit} className={inputCls} value={hotel.address} onChange={(e) => setHotel({ ...hotel, address: e.target.value })} />
              </Field>
              <Field label="Quốc gia">
                <input disabled={!canEdit} className={inputCls} value={hotel.country ?? ""} onChange={(e) => setHotel({ ...hotel, country: e.target.value })} />
              </Field>
              <Field label="Tỉnh / Thành phố">
                <input disabled={!canEdit} className={inputCls} value={hotel.city ?? ""} onChange={(e) => setHotel({ ...hotel, city: e.target.value })} />
              </Field>
              <Field label="Phường / Xã">
                <input disabled={!canEdit} className={inputCls} value={hotel.ward ?? ""} onChange={(e) => setHotel({ ...hotel, ward: e.target.value })} />
              </Field>
              <Field label="Khu vực">
                <input disabled={!canEdit} className={inputCls} value={hotel.area ?? ""} onChange={(e) => setHotel({ ...hotel, area: e.target.value })} />
              </Field>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <Field label={`Mô tả (Tiếng Việt) — ${(hotel.descriptionVi ?? "").length}/3000 ký tự`}>
                <textarea disabled={!canEdit} className={inputCls} rows={4} maxLength={3000} value={hotel.descriptionVi ?? ""} onChange={(e) => setHotel({ ...hotel, descriptionVi: e.target.value })} />
              </Field>
              <Field label={`Description (English) — ${(hotel.descriptionEn ?? "").length}/3000 ký tự`}>
                <textarea disabled={!canEdit} className={inputCls} rows={4} maxLength={3000} value={hotel.descriptionEn ?? ""} onChange={(e) => setHotel({ ...hotel, descriptionEn: e.target.value })} />
              </Field>
            </div>

            <GroupTitle>Vị trí trên bản đồ</GroupTitle>
            <div className="mt-3 grid gap-4 sm:grid-cols-3">
              <Field label="Vĩ độ">
                <input disabled={!canEdit} type="number" step="0.0001" aria-invalid={hotel.latitude != null && !(hotel.latitude >= -90 && hotel.latitude <= 90)} className={`${inputCls} ${negCls(hotel.latitude != null && !(hotel.latitude >= -90 && hotel.latitude <= 90))}`} value={hotel.latitude ?? ""} onChange={(e) => setHotel({ ...hotel, latitude: e.target.value === "" ? undefined : Number(e.target.value) })} />
                <RangeError bad={hotel.latitude != null && !(hotel.latitude >= -90 && hotel.latitude <= 90)} text="Vĩ độ phải từ -90 đến 90." />
              </Field>
              <Field label="Kinh độ">
                <input disabled={!canEdit} type="number" step="0.0001" aria-invalid={hotel.longitude != null && !(hotel.longitude >= -180 && hotel.longitude <= 180)} className={`${inputCls} ${negCls(hotel.longitude != null && !(hotel.longitude >= -180 && hotel.longitude <= 180))}`} value={hotel.longitude ?? ""} onChange={(e) => setHotel({ ...hotel, longitude: e.target.value === "" ? undefined : Number(e.target.value) })} />
                <RangeError bad={hotel.longitude != null && !(hotel.longitude >= -180 && hotel.longitude <= 180)} text="Kinh độ phải từ -180 đến 180." />
              </Field>
              <Field label="Mức zoom">
                <input disabled={!canEdit} onKeyDown={minus.keyDown} onBeforeInput={minus.beforeInput} onPaste={minus.paste} onDrop={minus.drop} onInput={minusInput} type="number" aria-invalid={hotel.mapZoom != null && !(hotel.mapZoom >= 0 && hotel.mapZoom <= 22)} className={`${inputCls} ${negCls(hotel.mapZoom != null && !(hotel.mapZoom >= 0 && hotel.mapZoom <= 22))}`} value={hotel.mapZoom ?? 15} onChange={(e) => setHotel({ ...hotel, mapZoom: Number(e.target.value) })} />
                <RangeError bad={hotel.mapZoom != null && !(hotel.mapZoom >= 0 && hotel.mapZoom <= 22)} text="Mức zoom phải từ 0 đến 22 — không được nhập số âm." />
              </Field>
            </div>

            <SaveRow msg={minus.minusAttempt ? `Lỗi: ${NEGATIVE_MONEY_ERROR}` : savedMsg} onSave={save} disabled={!canEdit || minus.minusAttempt} />
          </div>
        )}

        {/* ----- amenities ----- */}
        {sub === "amenities" && (
          <div>
            <p className="text-sm text-muted">
              Tick chọn tiện ích khách sạn có — phần này hiện trên trang đặt phòng của khách sạn.
              Đã chọn <b className="text-ink">{amenities.length}</b> tiện ích.
            </p>
            {AMENITY_GROUPS.map((g) => (
              <div key={g.id} className="mt-5">
                <h3 className="text-sm font-bold text-ink">{g.name}</h3>
                <div className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                  {g.items.map((item) => (
                    <label key={item.id} className="flex cursor-pointer items-center gap-2.5 text-sm">
                      <input disabled={!canEdit}
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={amenities.includes(item.id)}
                        onChange={(e) =>
                          setAmenities((prev) =>
                            e.target.checked ? [...prev, item.id] : prev.filter((x) => x !== item.id)
                          )
                        }
                      />
                      {item.name}
                    </label>
                  ))}
                </div>
              </div>
            ))}
            <SaveRow msg={minus.minusAttempt ? `Lỗi: ${NEGATIVE_MONEY_ERROR}` : savedMsg} onSave={save} disabled={!canEdit || minus.minusAttempt} />
          </div>
        )}

        {/* ----- photos ----- */}
        {sub === "photos" && (
          <div>
            <div className="rounded-xl border border-line bg-primary-soft px-4 py-4">
              <div className="font-medium text-ink">Thêm ảnh bằng link</div>
              <div className="mt-1 text-sm text-muted">
                Dán link ảnh (https://...) — ảnh lưu vào hồ sơ khách sạn khi bấm Lưu bên dưới. Tải file ảnh trực tiếp từ máy lên sẽ có ở bước kho ảnh sau.
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <input disabled={!canEdit} className={`${rowInputCls} min-w-56 flex-1`} placeholder="Link ảnh, VD: https://..." value={newPhotoUrl} onChange={(e) => setNewPhotoUrl(e.target.value)} />
                <input disabled={!canEdit} className={`${rowInputCls} w-56`} placeholder="Chú thích ảnh" value={newPhotoCaption} onChange={(e) => setNewPhotoCaption(e.target.value)} />
                <button disabled={!canEdit}
                  onClick={() => {
                    if (!newPhotoUrl.trim().startsWith("http")) { showToast("Link ảnh phải bắt đầu bằng http:// hoặc https://", "error"); return; }
                    setPhotos((p) => [...p, { id: `photo-${Date.now()}`, url: newPhotoUrl.trim(), caption: newPhotoCaption.trim() || "Ảnh mới" }]);
                    setNewPhotoUrl("");
                    setNewPhotoCaption("");
                  }}
                  className="cb-btn-primary px-4 py-2 text-sm"
                >
                  + Thêm ảnh
                </button>
              </div>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {photos.map((ph, i) => (
                <div key={ph.id} className="group relative overflow-hidden rounded-xl border border-line">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={ph.url} alt={ph.caption} className="h-40 w-full object-cover" />
                  {i === 0 && (
                    <span className="absolute left-2 top-2 rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-white">
                      Ảnh bìa
                    </span>
                  )}
                  <button disabled={!canEdit}
                    onClick={() => setPhotos((p) => p.filter((x) => x.id !== ph.id))}
                    className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-surface/90 text-sm text-danger opacity-0 shadow transition group-hover:opacity-100"
                    title="Xoá ảnh"
                  >
                    ✕
                  </button>
                  <div className="px-3 py-2">
                    <input disabled={!canEdit}
                      className="w-full rounded-md border border-transparent px-1 py-0.5 text-[13px] text-ink outline-none focus:border-primary"
                      value={ph.caption}
                      placeholder="Chú thích ảnh"
                      onChange={(e) => setPhotos((p) => p.map((x) => (x.id === ph.id ? { ...x, caption: e.target.value } : x)))}
                    />
                    {i > 0 && (
                      <button disabled={!canEdit}
                        onClick={() => setPhotos((p) => [ph, ...p.filter((x) => x.id !== ph.id)])}
                        className="mt-0.5 text-xs font-medium text-primary hover:underline"
                      >
                        Đặt làm ảnh bìa
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {photos.length === 0 && (
                <div className="py-6 text-sm text-muted sm:col-span-2 lg:col-span-3">
                  Chưa có ảnh nào — thêm ảnh đầu tiên bằng link ở trên.
                </div>
              )}
            </div>
            <div className="mt-4 text-[13px] text-muted">
              Kênh bán áp dụng: <b className="text-ink">Website (Booking Engine)</b> — ảnh chỉ phục vụ
              trang đặt phòng của khách sạn, không đẩy lên các OTA.
            </div>
            <SaveRow msg={minus.minusAttempt ? `Lỗi: ${NEGATIVE_MONEY_ERROR}` : savedMsg} onSave={save} disabled={!canEdit || minus.minusAttempt} />
          </div>
        )}

        {/* ----- nearby places ----- */}
        {sub === "nearby" && (
          <div>
            <p className="text-sm text-muted">
              Địa điểm xung quanh khách sạn — hiện trên trang đặt phòng để khách hình dung vị trí.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <select disabled={!canEdit} className={rowInputCls} value={nbCategory} onChange={(e) => setNbCategory(e.target.value as NearbyCategory)}>
                {(Object.keys(NEARBY_LABELS) as NearbyCategory[]).map((c) => (
                  <option key={c} value={c}>{NEARBY_LABELS[c]}</option>
                ))}
              </select>
              <input disabled={!canEdit} className={`${rowInputCls} min-w-56 flex-1`} placeholder="Tên địa điểm, VD: Hồ Xuân Hương" value={nbName} onChange={(e) => setNbName(e.target.value)} />
              <input disabled={!canEdit} onKeyDown={minusNb.keyDown} onBeforeInput={minusNb.beforeInput} onPaste={minusNb.paste} onDrop={minusNb.drop} onInput={minusNbInput} type="number" step="0.1" min={0} aria-invalid={!(nbDistance >= 0) || minusNb.minusAttempt} className={`${rowInputCls} w-28 ${negCls(!(nbDistance >= 0))}`} value={nbDistance} onChange={(e) => setNbDistance(Number(e.target.value))} title="Khoảng cách (km)" />
              <span className="self-center text-sm text-muted">km</span>
              <button
                onClick={() => {
                  if (!nbName.trim()) { showToast("Chưa nhập tên địa điểm.", "error"); return; }
                  if (minusNb.minusAttempt) { showToast(NEGATIVE_MONEY_ERROR, "error"); return; }
                  if (!(nbDistance >= 0)) { showToast("Khoảng cách không được âm — nhập số km từ 0 trở lên.", "error"); return; }
                  setNearby((p) => [...p, { category: nbCategory, name: nbName.trim(), distanceKm: nbDistance }]);
                  setNbName("");
                }}
                disabled={!canEdit || (minusNb.minusAttempt)}
                className="cb-btn-primary px-4 py-2 text-sm disabled:opacity-50"
              >
                + Thêm
              </button>
            </div>
            {(!(nbDistance >= 0) || minusNb.minusAttempt) && <p className="mt-2 text-xs font-medium text-danger">{minusNb.minusAttempt ? NEGATIVE_MONEY_ERROR : "Khoảng cách không được âm — nhập số km từ 0 trở lên."}</p>}
            {(Object.keys(NEARBY_LABELS) as NearbyCategory[]).map((cat) => {
              const items = nearby.filter((n) => n.category === cat);
              if (items.length === 0) return null;
              return (
                <div key={cat} className="mt-5">
                  <h3 className="text-sm font-bold text-ink">{NEARBY_LABELS[cat]}</h3>
                  <div className="mt-2 divide-y divide-[var(--nui-bg)]">
                    {items.map((n) => (
                      <div key={n.name} className="flex items-center justify-between py-2 text-sm">
                        <span>{n.name}</span>
                        <span className="flex items-center gap-4">
                          <span className="text-muted">{n.distanceKm} km</span>
                          <button disabled={!canEdit}
                            onClick={() => setNearby((p) => p.filter((x) => x !== n))}
                            className="font-medium text-danger hover:underline"
                          >
                            Xoá
                          </button>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
            {nearby.length === 0 && (
              <p className="mt-4 text-sm text-muted">Chưa có địa điểm nào — thêm địa điểm đầu tiên ở trên.</p>
            )}
            <div className="mt-4 text-[13px] text-muted">
              Kênh bán áp dụng: <b className="text-ink">Website (Booking Engine)</b>.
            </div>
            <SaveRow msg={minus.minusAttempt ? `Lỗi: ${NEGATIVE_MONEY_ERROR}` : savedMsg} onSave={save} disabled={!canEdit || minus.minusAttempt} />
          </div>
        )}
      </div>
    </div>
  );
}
