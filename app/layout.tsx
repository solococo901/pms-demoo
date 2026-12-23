// AUDIT1261-20261224 — dang tai quyen khong hien tieu de cam; loi doc quyen co nut thu lai, khong ket luan khong quyen.
// AUDIT1258-20261224 — /chain la trang chuoi rieng (khong phai ma toa): loai khoi urlHotel, dung doc lap nhu /hotels, menu Bao cao chuoi hien khi Admin hoac co reports.chain o bat ki toa nao.
// AUDIT1257-20261223 — doi khach san + trang du phong khi bi chan deu theo landingRouteForPermissions; toast quyen chi 1 lan cho 1 duong dan; Cài đặt: Admin (toan he) hoac email.settings cua toa, khong con settings.edit.
// AUDIT1256-20261223 — menu + duong dan theo quyen cua vai o tung toa.
// AUDIT1222-20261221 — staff go thang trang admin (audit/property/settings...) thi toast + chuyen ve Lich phong, khong ve trang do ke ca luc dang kiem quyen; /print khong phai ma toa nen staff in folio khong bi day ve danh sach.
// EMAIL2-20261216 — bo tra phong nhanh khoi khung app.
"use client";
// EMAIL1-20261216 — trang tra phong nhanh cong khai, khong khung app/dang nhap.
// BELL2 — mo chuong la danh dau da xem, huy hieu chi dem thong bao chua xem. Nen LOGINHOME1 + SPLITFIX1.

// BELL1 (2026-11-30): chuông thật — bấm chuông hiện khách đến/đi hôm nay,
// đơn chờ duyệt + phòng chưa dọn; chấm đỏ chỉ hiện khi còn việc chưa làm.
// Nền tảng: File-GUESTS1-layout-menu.tsx (giữ nguyên mục Khách hàng).

// ============================================================
// FILE LAYOUT3 — app/layout.tsx (khung Cloudbeds, token NateUI + muc Nhat ky thao tac)
// token tối giản kiểu NateUI — 2026-11-21, bước 2 sau NATEUI1)
// CHỈ đổi class màu/viền sang token (bg-primary, text-ink,
// text-muted, bg-surface, bg-primary-soft, border-line...);
// MENU1 (2026-11-24): them 2 muc Gia goc (Base Rate) + Gia kenh OTA
// ngay sau "6. Lich gia" (khong danh so, giu nguyen thu tu 1-7).
// KHÔNG đổi cấu trúc, không đổi logic, không đổi thứ tự menu.
// Màu sắc giữ nguyên giá trị cũ nên khung nhìn gần như cũ —
// bước này dọn code về 1 bộ token chung để các màn hình sau
// sửa theo token đó. Width w-[90%] (anh chốt 05/12/2026 để Lịch
// phòng đủ chỗ hiện tên loại phòng).
// FILE CBLAYOUT5 — app/layout.tsx (Cloudbeds-style shell)
// CBLAYOUT5 (2026-11-17): logo PMS Hotel van chi hien 1 lan,
// nhung chuyen cho: mo menu thi logo nam o dau aside, dong
// menu thi logo o thanh tren (thanh tren an logo khi menu mo).
// Ban CBLAYOUT4 de dau aside chi co nut X, trong trong nen xau.
// The app FRAME, rebuilt to Cloudbeds' official layout
// (2026-11-17, Vos approved the demo): NO permanent sidebar.
// Fixed white top bar: hamburger, logo, hotel switcher,
// search pill, "+" new booking, bell, user menu.
// CBLAYOUT3 (2026-11-17): the menu is a PUSH sidebar —
// when it opens, the whole frame (top bar + content) slides
// right instead of the menu covering the content; closing it
// slides everything back. No backdrop/overlay anymore.
// (Cloudbeds itself uses an overlay menu; Vos asked for
// push instead.)
// KEPT from the old shell (MENU1/ASIDE1) — only the frame
// changed, no page lost a feature:
//  - MENU order = Vos's own order (Thiet lap khach san 1-7,
//    Van hanh, Quan li) — NOT Cloudbeds' menu order.
//  - Role blocking (staff sees Operations only) + ADMIN_ROUTES.
//  - Hotel from URL segment 1, mirrored to sessionStorage;
//    bounce to "/" when no hotel is stored.
//  - AuthGate, ChannexOutbox, login page bare, "/" list bare.
// CHANGED vs CBLAYOUT2:
//  - Aside is a flex sibling of the content column (its width
//    animates 0 <-> 18rem); top bar + main live inside the
//    content column, so they shift with it. Aside header height
//    matches the top bar (py-2.5) so the two sit level.
//  - Hamburger toggles (open/close); a menu item click still
//    navigates + closes the menu; X button closes it.
//  - "+" button opens the staff New Reservation wizard.
//  - Calendar + Reservations shortcut buttons sit on the top bar (Cloudbeds style).
//  - HotelSwitcher + UserBox restyled for the white top bar.
// Next.js 16 notes (do NOT "simplify" these away):
//  - usePathname() only runs inside <Shell>, BELOW the <Suspense>
//    boundary in RootLayout. Calling it directly in RootLayout
//    blocks prerendering ("Blocking Route" error in dev).
//  - HotelSwitcher reads sessionStorage only AFTER mount (effect),
//    so the first render matches the server ("cityhouse-mark").
//    Reading it in useState would cause a hydration mismatch
//    whenever another hotel was stored.
// Naming: files/variables/routes in ENGLISH; labels Vietnamese.
// ============================================================

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import "./globals.css";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import AuthGate from "@/components/AuthGate";
import UserBox from "@/components/UserBox";
import ChannexOutbox from "@/components/ChannexOutbox";
import PageTransition from "@/components/PageTransition";
import { ToastProvider, useToast } from "@/components/Toast";
import { GuestTagChips } from "@/components/GuestTagChips";
import { IconBed, IconBell, IconCalendar, IconDroplet, IconPlus } from "@/components/icons";
import { supabase } from "@/lib/supabase";
import { formatMoneyExact } from "@/lib/money"; // CURR3-20261218
import { fetchAllPages } from "@/lib/paged-query";
import { currentHotelId, DEFAULT_HOTEL_ID, HOTEL_STORAGE_KEY, rememberHotel } from "@/lib/current-hotel";
import { fetchHotelAccess, hasChainAccess, permissionsForHotel, useCurrentRole, useHotelRole, useHotelPermissions } from "@/lib/current-role"; // AUDIT1258-20261224
import { landingRouteForPermissions } from "@/lib/permissions";
import type { PermissionKey } from "@/lib/permissions";

// Left menu items. To add/remove a menu item, edit only this list.
// adminOnly = chi quan tri vien thay (nhan vien bi an + chan duong dan).
// group = tieu de nhom hien tren menu; thu tu nhom theo MENU_GROUPS.
// Nhom "Van hanh" len dau (viec hang ngay cua le tan), roi moi den
// "Thiet lap khach san" (chi admin) va "Quan li". Tao khach san thi
// lam o trang Danh sach (nut "+ Them khach san"), khong nam trong menu nay.
const MENU: { label: string; href: string; permission: PermissionKey; icon: string; group: string; absolute?: boolean }[] = [ // AUDIT1258: absolute = duong dan rieng, khong ghep ma toa
  { label: "Tổng quan", href: "/dashboard", permission: "dashboard.view", icon: "dashboard", group: "Vận hành" },
  { label: "Lịch phòng", href: "/calendar", permission: "reservations.view", icon: "calendar", group: "Vận hành" },
  { label: "Đặt phòng", href: "/reservations", permission: "reservations.view", icon: "reservations", group: "Vận hành" },
  { label: "Buồng phòng", href: "/housekeeping", permission: "housekeeping.view", icon: "housekeeping", group: "Vận hành" },
  { label: "Khách hàng", href: "/guests", permission: "guests.view", icon: "user", group: "Vận hành" },
  { label: "Sổ phải thu", href: "/receivables", permission: "receivables.view", icon: "wallet", group: "Vận hành" },
  { label: "Kiểm đêm", href: "/night-audit", permission: "night_audit.view", icon: "moon", group: "Vận hành" },
  { label: "Thông tin khách sạn", href: "/property", permission: "property.view", icon: "hotel", group: "Thiết lập khách sạn" },
  { label: "Accommodations", href: "/room-types", permission: "property.view", icon: "bed", group: "Thiết lập khách sạn" },
  { label: "Lịch giá", href: "/rates", permission: "rates.view", icon: "rates", group: "Thiết lập khách sạn" },
  { label: "Giá gốc (Base Rate)", href: "/rates/base", permission: "rates.view", icon: "rates", group: "Thiết lập khách sạn" },
  { label: "Giá kênh bán", href: "/rates/ota", permission: "rates.view", icon: "channels", group: "Thiết lập khách sạn" },
  { label: "Kênh bán", href: "/channels", permission: "channels.view", icon: "channels", group: "Thiết lập khách sạn" },
  { label: "Chặn phòng & Đóng bán", href: "/inventory", permission: "availability.block", icon: "archive", group: "Thiết lập khách sạn" },
  { label: "Cấu hình vận hành", href: "/hotel-config", permission: "settings.edit", icon: "tune", group: "Thiết lập khách sạn" },
  { label: "Finance", href: "/finance", permission: "settings.edit", icon: "wallet", group: "Thiết lập khách sạn" },
  { label: "Báo cáo", href: "/reports", permission: "reports.view", icon: "reports", group: "Quản lí" },
  { label: "Báo cáo chuỗi", href: "/chain", permission: "reports.chain", icon: "reports", group: "Quản lí", absolute: true }, // AUDIT1258-20261224
  { label: "Nhật ký thao tác", href: "/audit", permission: "audit.view", icon: "reservations", group: "Quản lí" },
  { label: "Người dùng", href: "/settings/users", permission: "users.manage", icon: "user", group: "Quản lí" },
  { label: "Cài đặt", href: "/settings", permission: "email.settings", icon: "settings", group: "Quản lí" }, // AUDIT1257: PM vao sua mau email toa minh; phan toan he chi Admin trong trang
];
const MENU_GROUPS = ["Vận hành", "Thiết lập khách sạn", "Quản lí"];

// Icon net don (stroke) cho menu — thay cho ky tu unicode/emoji cu
// (⌂ 🏨 ▦...) hien khong deu tuy font. Them muc menu: them 1 dong vao
// MENU + 1 duong path vao ICONS.
const ICONS: Record<string, string> = {
  dashboard: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  hotel: "M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6M9 11h.01M15 11h.01",
  calendar: "M19 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zM16 2v4M8 2v4M3 10h18",
  reservations: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  rates: "M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.82 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82zM7 7h.01",
  channels: "M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3",
  reports: "M12 20V10M18 20V4M6 20v-6",
  settings: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
  tune: "M4 8h10M18 8h4M4 16h4M12 16h10M14 8a2 2 0 1 0 0-0.01M8 16a2 2 0 1 0 0-0.01",
  bed: "M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M3 18h18M5 21v-3M19 21v-3",
  image: "M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM8.5 10a1.5 1.5 0 1 0 0-0.01M21 15l-5-5L5 21",
  layers: "M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
  archive: "M21 8v13H3V8M1 3h22v5H1zM10 12h4",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  housekeeping: "M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z",
  wallet: "M21 12V7H5a2 2 0 0 1 0-4h14v4M3 5v14a2 2 0 0 0 2 2h16v-5M18 12a2 2 0 0 0 0 4h4v-4z",
  moon: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z",
};
function MenuIcon({ name }: { name: string }) {
  return (
    <svg className="h-[18px] w-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name] ?? ICONS.dashboard} />
    </svg>
  );
}

// Cac duong dan chi admin duoc vao (staff go thang cung bi chan).
// "/hotels/" (co dau / cuoi) chi chan trang con /hotels/[id] — trang
// danh sach /hotels mo cho ca nhan vien de chon khach san lam viec.
const ROUTE_PERMISSIONS: Record<string, PermissionKey | PermissionKey[]> = { // AUDIT1257: mang = chi can 1 quyen
  dashboard: "dashboard.view", calendar: "reservations.view", reservations: "reservations.view",
  housekeeping: "housekeeping.view", guests: "guests.view", receivables: "receivables.view",
  "night-audit": "night_audit.view", property: "property.view", "room-types": "property.view",
  "rate-plans": "rates.plans", rates: "rates.view", channels: "channels.view",
  inventory: "availability.block", "hotel-config": "settings.edit", finance: "settings.edit",
  reports: "reports.view", audit: "audit.view", settings: ["settings.global", "email.settings"], // AUDIT1257
  "hotel-info": "property.view", "hotel-photos": "property.view",
};

// Bell helpers: ngày "hôm nay" theo giờ máy lễ tân. Chỉ tính sau khi
// mount (xem Shell) để server/client không lệch nhau vì múi giờ.
const bellLocalISO = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const bellFmtDay = (iso: string) => iso.split("-").reverse().join("/");
const bellFmtMoney = (n: number, currency = "VND") => formatMoneyExact(n, currency); // CURR3-20261218


function HotelSwitcher() {
  const [hotels, setHotels] = useState<{ id: string; name: string }[]>([]);
  const [access, setAccess] = useState<Awaited<ReturnType<typeof fetchHotelAccess>> | null>(null);
  const pathname = usePathname();
  // Ten khach san doc thang tu URL (doan dau tien), tru cac duong dan he
  // thong — de nut chon luon hien dung khach san cua URL hien tai.
  // Trang cu /hotels/[id]... thi ma la doan thu hai.
  const seg = (pathname ?? "").split("/");
  const urlHotel = seg[1] && !["hotels", "login", "booking", "print", "chain"].includes(seg[1]) ? seg[1] : undefined; // AUDIT1222-20261221
  const detailHotel = seg[1] === "hotels" && seg[2] ? seg[2] : undefined;
  const pageHotel = urlHotel ?? detailHotel;
  // Khoi tao bang gia tri mac dinh (giong phia server), roi moi doc
  // khach san da luu sau khi mount — tranh hydration mismatch.
  const [current, setCurrent] = useState(DEFAULT_HOTEL_ID);
  const { showToast } = useToast(); // AUDIT1257-20261223
  useEffect(() => {
    setCurrent(currentHotelId());
  }, []);
  useEffect(() => {
    Promise.all([
      supabase.from("hotels").select("id, name").order("name"),
      fetchHotelAccess(),
    ]).then(([{ data }, hotelAccess]) => {
      setAccess(hotelAccess);
      const rows = data ?? [];
      setHotels(hotelAccess.globalRole === "admin" || !hotelAccess.migrated
        ? rows : rows.filter((h) => !!hotelAccess.grants[h.id]));
    });
  }, []);
  return (
    <select
      value={pageHotel ?? current}
      onChange={(e) => {
        const next = e.target.value;
        // Doi khach san thi luon ve trang Tong quan cua khach san moi
        // truoc (nap lai toan bo de moi module doc lai khach san).
        // (Truoc day giu nguyen trang dang mo — vd dang o Lich phong
        // thi sang Lich phong cua khach san moi — anh muon ve Tong
        // quan truoc.)
        if (urlHotel || detailHotel) {
          const dest = access ? landingRouteForPermissions(permissionsForHotel(access, next)) : null;
          if (!dest) {
            showToast("Vai trò của bạn ở khách sạn này chưa có trang nào được phép mở. Nhờ Admin sửa vai trò ở trang Người dùng.", "error");
            return;
          }
          rememberHotel(next);
          setCurrent(next);
          window.location.href = `/${next}/${dest}`;
        } else {
          rememberHotel(next);
          setCurrent(next);
          window.location.reload();
        }
      }}
      className="shrink-0 cursor-pointer rounded-lg border border-line bg-surface px-2 py-1.5 text-sm font-semibold text-ink"
      title="Đổi khách sạn"
    >
      {hotels.length === 0 && <option value={pageHotel ?? current}>{pageHotel ?? current}</option>}
      {hotels.map((h) => (
        <option key={h.id} value={h.id}>
          {h.name}
        </option>
      ))}
    </select>
  );
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center text-sm text-muted">
              Đang tải...
            </div>
          }
        >
          <ToastProvider>
            <Shell>{children}</Shell>
          </ToastProvider>
        </Suspense>
      </body>
    </html>
  );
}

// Shell that needs the current URL + role — must stay BELOW the
// <Suspense> boundary above, never moved back into RootLayout.
function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const role = useCurrentRole();

  // Khach san cua khu lam viec: doc thang tu URL (doan dau tien), khong
  // qua useParams vi khung goc khong chac nhan duoc tham so cua doan
  // con. Khi o /<ten-khach-san>, ma tren URL la nguon dung that — dong
  // bo vao bo nho tab ngay trong lan ve (truoc khi cac trang con ve) de
  // moi cho doc bo nho tab cung thay dung khach san. O trang quan li
  // /hotels/[id] thi ma la doan thu hai; o noi khac thi dung gia tri
  // da luu theo tab.
  const seg = (pathname ?? "").split("/");
  const urlHotel = seg[1] && !["hotels", "login", "booking", "print", "chain"].includes(seg[1]) ? seg[1] : undefined; // AUDIT1222-20261221: /print/folio/... khong phai toa "print"
  const detailHotel = seg[1] === "hotels" && seg[2] ? seg[2] : undefined;
  const pageHotel = urlHotel ?? detailHotel;
  const [storedHotel, setStoredHotel] = useState(DEFAULT_HOTEL_ID);
  useEffect(() => {
    setStoredHotel(currentHotelId());
  }, []);
  if (
    typeof window !== "undefined" &&
    pageHotel &&
    window.sessionStorage.getItem(HOTEL_STORAGE_KEY) !== pageHotel
  ) {
    rememberHotel(pageHotel);
  }
  const menuHotel = urlHotel ?? detailHotel ?? storedHotel;
  // PROPPERM1-20261221: vai tro theo toa dang mo; "none" = chua duoc gan toa nay.
  const hotelRole = useHotelRole(pageHotel);
  const hotelPerms = useHotelPermissions(pageHotel ?? menuHotel);
  const permissionKey = hotelPerms.permissions.join("|");
  const { showToast } = useToast();
  const noGrantToastRef = useRef("");
  useEffect(() => {
    if (pageHotel && hotelRole === "none") {
      // Chi toast 1 lan cho 1 duong dan — effect chay lai khong xep chong toast.
      if (noGrantToastRef.current !== pathname) {
        noGrantToastRef.current = pathname ?? "";
        showToast("Bạn chưa được phân quyền vào khách sạn này. Nhờ quản trị viên gán quyền ở trang Người dùng.", "error");
      }
      router.replace("/hotels");
    } else {
      noGrantToastRef.current = "";
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageHotel, hotelRole, pathname]);

  // So phong chua don xong (Chua don + Dang don) de hien huy hieu tren
  // nut Buong phong o thanh tren (HKBOARD1) + so viec trong chuong.
  // Tai lai khi doi khach san, doi trang, mo chuong, hoac cua so duoc
  // bam vao lai — so nay khong duoc phep lac hau sau thao tac trong
  // app (chuong tung cham 1 nhip, 2026-11-30). Loi thi im lang.
  const [dirtyCount, setDirtyCount] = useState(0);
  const loadDirtyCount = () => {
    if (!menuHotel) { setDirtyCount(0); return; }
    supabase
      .from("rooms")
      .select("id", { count: "exact", head: true })
      .eq("hotel_id", menuHotel)
      .in("housekeeping_status", ["dirty", "in_progress"])
      .then(({ count, error }) => { if (!error) setDirtyCount(count ?? 0); });
  };
  useEffect(() => {
    loadDirtyCount();
    window.addEventListener("focus", loadDirtyCount);
    return () => window.removeEventListener("focus", loadDirtyCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuHotel, pathname, permissionKey]);

  // ----- BELL1: thong bao that cho chuong tren thanh tren -----
  // "Hôm nay" chỉ tính sau khi mount — render ở server mà gọi
  // new Date() thì ngày có thể lệch do múi giờ (bẫy đã gặp ở Dashboard).
  const [todayISO, setTodayISO] = useState<string | null>(null);
  useEffect(() => {
    setTodayISO(bellLocalISO(new Date()));
  }, []);
  type BellItem = {
    id: string; guestName: string; checkIn: string; checkOut: string;
    status: string; roomNumbers: string[]; balance: number;
    splitStayId?: string | null; splitIndex?: number | null;
  };
  const [bellItems, setBellItems] = useState<BellItem[]>([]);
  const [bellOpen, setBellOpen] = useState(false);
  const [bellSeen, setBellSeen] = useState<Set<string>>(new Set());
  const [bellUserId, setBellUserId] = useState("");
  useEffect(() => {
    let on = true;
    supabase.auth.getUser().then(({ data }) => { if (on) setBellUserId(data.user?.id ?? ""); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setBellUserId(session?.user?.id ?? "");
    });
    return () => { on = false; subscription.unsubscribe(); };
  }, []);

  // ----- SEARCH8: tim kiem toan cuc tren thanh tren -----
  // Go ten khach / sdt / ma don -> goi y toi da 8 (5 don + 3 khach),
  // bam vao mo luon don hoac ho so khach. Tim sau khi dung go 300ms.
  type SearchBooking = { id: string; guestName: string; checkIn: string; checkOut: string };
  type SearchGuest = { key: string; name: string; phone: string; tags: string[] };
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchBookings, setSearchBookings] = useState<SearchBooking[]>([]);
  const [searchGuests, setSearchGuests] = useState<SearchGuest[]>([]);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runSearch = (q: string) => {
    const query = q.trim();
    if (query.length < 2 || !menuHotel || !hotelPerms.can("reservations.view")) { setSearchBookings([]); setSearchGuests([]); setSearching(false); return; }
    const safe = ["%", "(", ")", ",", '"', "\\"].reduce((acc, ch) => acc.split(ch).join(""), query);
    const digits = query.replace(/\D/g, "");
    const resOr = [`guest_name.ilike.%${safe}%`, `guest_phone.ilike.%${safe}%`, `id.ilike.%${safe}%`];
    if (digits && digits !== safe) resOr.push(`guest_phone.ilike.%${digits}%`);
    const gpOr = [`name.ilike.%${safe}%`];
    if (digits) gpOr.push(`phone_digits.ilike.%${digits}%`);
    setSearching(true);
    Promise.all([
      supabase.from("reservations").select("id, guest_name, check_in, check_out").eq("hotel_id", menuHotel).or(resOr.join(",")).order("check_in", { ascending: false }).limit(5),
      supabase.from("guest_profiles").select("key, name, phone_digits, tags").eq("hotel_id", menuHotel).or(gpOr.join(",")).limit(3),
    ]).then(([rb, gp]) => {
      setSearchBookings((rb.data ?? []).map((r) => ({ id: r.id, guestName: r.guest_name, checkIn: r.check_in, checkOut: r.check_out })));
      setSearchGuests((gp.data ?? []).map((g) => ({ key: g.key, name: g.name, phone: g.phone_digits ?? "", tags: g.tags ?? [] })));
      setSearching(false);
    });
  };
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (searchQuery.trim().length < 2) { setSearchBookings([]); setSearchGuests([]); setSearching(false); return; }
    searchTimer.current = setTimeout(() => runSearch(searchQuery), 300);
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, permissionKey, menuHotel]);
  const openSearchBooking = (id: string) => {
    setSearchOpen(false); setSearchQuery("");
    router.push(`/${menuHotel}/reservations/${id}`);
  };
  const openSearchGuest = (name: string) => {
    setSearchOpen(false); setSearchQuery("");
    router.push(`/${menuHotel}/guests?q=${encodeURIComponent(name)}`);
  };
  const [bellLoading, setBellLoading] = useState(false);
  const [bellCurrency, setBellCurrency] = useState("VND"); // CURR3-20261218
  const [bellError, setBellError] = useState(false);
  const loadBellItems = () => {
    if (!menuHotel || !hotelPerms.can("reservations.view")) { setBellItems([]); return; }
    setBellLoading(true);
    setBellError(false);
    (async () => {
      // Chi lay viec cua chuong (cho duyet + den/di hom nay) roi phan trang:
      // khong tai toan bo don, cung khong mat viec khi vuot 1000 dong.
      const today = bellLocalISO(new Date());
      const { data: hotelCur } = await supabase.from("hotels").select("currency").eq("id", menuHotel).maybeSingle();
      if (hotelCur?.currency) setBellCurrency(hotelCur.currency as string);
      const { data, error } = await fetchAllPages((from, to) => supabase
        .from("reservations")
        .select("id, guest_name, check_in, check_out, status, total_amount, paid_amount, split_stay_id, split_index")
        .eq("hotel_id", menuHotel)
        .or(`status.eq.pending,and(status.eq.confirmed,check_in.eq.${today}),and(status.in.(in_house,confirmed),check_out.eq.${today})`)
        .order("id")
        .range(from, to));
      if (error) { setBellError(true); setBellLoading(false); return; }
      const rows = data ?? [];
      const ids = rows.map((r) => r.id);
      const { data: rrData } = ids.length > 0
        ? await fetchAllPages((from, to) => supabase.from("reservation_rooms").select("reservation_id, room_number").in("reservation_id", ids).order("reservation_id").order("room_number").range(from, to))
        : { data: [] as { reservation_id: string; room_number: string }[] };
      const roomsByRes = new Map<string, string[]>();
      for (const rr of rrData ?? []) {
        const list = roomsByRes.get(rr.reservation_id) ?? [];
        list.push(rr.room_number);
        roomsByRes.set(rr.reservation_id, list);
      }
      setBellItems(rows.map((r) => ({
        id: r.id, guestName: r.guest_name ?? "Khách chưa có tên",
        checkIn: r.check_in, checkOut: r.check_out, status: r.status,
        roomNumbers: roomsByRes.get(r.id) ?? [],
        balance: (r.total_amount ?? 0) - (r.paid_amount ?? 0),
        splitStayId: r.split_stay_id ?? null, splitIndex: r.split_index ?? null,
      })));
      setBellLoading(false);
    })();
  };
  useEffect(() => {
    loadBellItems();
    window.addEventListener("focus", loadBellItems);
    return () => window.removeEventListener("focus", loadBellItems);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuHotel, permissionKey]);
  // BELL1: việc chưa làm hôm nay = khách đến chưa nhận phòng + khách đi
  // chưa trả phòng + đơn chờ duyệt (mọi ngày đến) + phòng chưa dọn.
  // Ky tach doan: khach den chi doan dau, khach di chi doan cuoi (doan sau
  // nhan dung ngay doan truoc tra), cho duyet tinh 1 viec cho ca ky.
  const bellArrivals = todayISO
    ? bellItems.filter((r) => r.status === "confirmed" && r.checkIn === todayISO && (!r.splitStayId || (r.splitIndex ?? 1) <= 1))
    : [];
  const bellDepartures = todayISO
    ? bellItems.filter((r) => (r.status === "in_house" || r.status === "confirmed") && r.checkOut === todayISO
        && !(r.splitStayId && bellItems.some((x) => x.id !== r.id && x.splitStayId === r.splitStayId && x.checkIn === r.checkOut)))
    : [];
  const bellPending = bellItems.filter((r, i, all) =>
    r.status === "pending" && (!r.splitStayId || all.findIndex((x) => x.splitStayId === r.splitStayId && x.status === "pending") === i));
  const bellTodoCount = bellArrivals.length + bellDepartures.length + bellPending.length + dirtyCount;
  // BELL2: huy hieu dem thong bao CHUA XEM, khong dem viec chua lam.
  // Mo chuong = da xem cac muc dang hien; viec van nam trong bang de
  // le tan xu ly, chi mat huy hieu do. Muc moi hoac muc doi trang
  // thai/phong/so no se thanh chua xem lai.
  const bellKeys = [
    ...bellArrivals.map((r) => `arrival:${r.id}:${r.status}:${r.roomNumbers.join(",")}`),
    ...bellDepartures.map((r) => `departure:${r.id}:${r.status}:${r.roomNumbers.join(",")}:${r.balance}`),
    ...bellPending.map((r) => `pending:${r.id}:${r.checkIn}:${r.checkOut}`),
    ...(dirtyCount > 0 ? [`dirty:${dirtyCount}`] : []),
  ];
  const bellUnseenCount = bellKeys.filter((key) => !bellSeen.has(key)).length;
  const bellSeenStorageKey = menuHotel && todayISO && bellUserId ? `pms-bell-seen:${bellUserId}:${menuHotel}:${todayISO}` : "";
  useEffect(() => {
    if (!bellSeenStorageKey) { setBellSeen(new Set()); return; }
    try {
      const raw = window.localStorage.getItem(bellSeenStorageKey);
      setBellSeen(new Set(raw ? JSON.parse(raw) as string[] : []));
    } catch {
      setBellSeen(new Set());
    }
  }, [bellSeenStorageKey]);
  useEffect(() => {
    if (!bellOpen || !bellSeenStorageKey || bellKeys.length === 0) return;
    setBellSeen((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const key of bellKeys) {
        if (!next.has(key)) { next.add(key); changed = true; }
      }
      if (!changed) return prev;
      try { window.localStorage.setItem(bellSeenStorageKey, JSON.stringify([...next])); } catch { /* bo qua */ }
      return next;
    });
    // bellKeys doi moi lan ve; chi can chay khi mo chuong hoac danh sach doi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bellOpen, bellSeenStorageKey, bellKeys.join("|")]);
  const bellDetail = (r: BellItem) =>
    menuHotel ? `/${menuHotel}/reservations/${r.id}` : "/";

  // Chua chon khach san nao thi day ve danh sach (trang danh sach
  // /hotels va login duoc mien). Chi chay sau khi mount nen khong
  // anh huong lan ve dau; chon xong thi sessionStorage da co gia
  // tri nen khong bi day lai.
  useEffect(() => {
    if (
      pathname !== "/" &&
      pathname !== "/hotels" &&
      pathname !== "/chain" && // AUDIT1258-20261224: bao cao chuoi khong can chon toa truoc
      pathname !== "/login" &&
      !(pathname ?? "").startsWith("/print") &&
      !window.sessionStorage.getItem(HOTEL_STORAGE_KEY)
    ) {
      router.replace("/");
    }
  }, [pathname, router]);

  // A menu item is "active" when the current URL starts with its href.
  // ("/" is special: it must match exactly, or everything would match.)
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : (pathname ?? "").startsWith(href);

  // Menu luon tro toi khu lam viec /<ten-khach-san>/... cua khach san hien
  // tai (trang danh sach "/" giu nguyen). MENU goc giu duong dan dang
  // "/dashboard", "/calendar"... de de sua; o day moi ghep ten khach san
  // vao dau duong dan.
  const menuItems = MENU.map((i) => ({
    ...i,
    href: i.absolute || i.href === "/" ? i.href : `/${menuHotel}${i.href}`, // AUDIT1258-20261224
  }));
  // AUDIT1258-20261224: Bao cao chuoi hien khi Admin hoac duoc cap
  // reports.chain o BAT KI toa nao (khong chi toa dang mo).
  const [chainAccess, setChainAccess] = useState(false);
  useEffect(() => {
    let on = true;
    fetchHotelAccess().then((a) => { if (on) setChainAccess(hasChainAccess(a)); }).catch(() => undefined);
    return () => { on = false; };
  }, [role]);
  const visibleMenu = menuItems.filter((i) => i.href === "/chain"
    ? chainAccess || hotelPerms.can("reports.chain")
    : i.href.endsWith("/settings")
    ? hotelPerms.canAny("settings.global", "email.settings") // AUDIT1257
    : hotelPerms.can(i.permission as PermissionKey));
  // Chan staff o ca 2 dang duong dan: khu lam viec /<ten-khach-san>/<muc>
  // (xet muc thu 2 cua duong dan) va dang cu /hotels/[id] (xet tien to).
  const wsSub = urlHotel ? (pathname ?? "").split("/")[2] : undefined;
  // AUDIT1222-20261221: trang admin + staff go thang URL -> toast + chuyen
  // ve Lich phong cua toa do; luc chua biet vai tro thi chua ve trang con
  // (tranh trang audit/property/settings kip tai du lieu roi moi bi chan).
  const routePermission = wsSub ? ROUTE_PERMISSIONS[wsSub] : detailHotel ? "property.view" as PermissionKey : undefined;
  const isUsersRoute = (pathname ?? "").includes("/settings/users");
  const permissionError = !!pageHotel && !hotelPerms.loading && !!hotelPerms.error && (!!routePermission || isUsersRoute);
  const blockedForStaff = !!pageHotel && !hotelPerms.loading && !hotelPerms.error && hotelRole !== "none" && hotelRole !== null &&
    ((isUsersRoute && role !== null && role !== "admin") || (!!routePermission && !(Array.isArray(routePermission) ? hotelPerms.canAny(...routePermission) : hotelPerms.can(routePermission)))); // AUDIT1261
  const adminRoutePending = !!pageHotel && hotelPerms.loading && (!!routePermission || isUsersRoute);
  const landingRoute = landingRouteForPermissions(hotelPerms.permissions);
  const fallbackPath = pageHotel && landingRoute ? `/${pageHotel}/${landingRoute}` : "/hotels";
  const staffRedirectRef = useRef("");
  useEffect(() => {
    if (!blockedForStaff || !pathname) {
      staffRedirectRef.current = "";
      return;
    }
    if (staffRedirectRef.current === pathname) return;
    staffRedirectRef.current = pathname;
    showToast("Vai trò của bạn ở khách sạn này không có quyền vào trang đó.", "error");
    if (fallbackPath !== pathname) router.replace(fallbackPath);
  }, [blockedForStaff, pathname, pageHotel, fallbackPath, router, showToast]);

  // Dropdown menu: moi nhom tu dong/mo doc lap — an tieu de thi mo,
  // an them lan nua thi dong, khong tu dong dong nhom khac, khong
  // reset khi chuyen trang. Mac dinh mo tat ca (nhu ban cu).
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set(MENU_GROUPS));
  const toggleGroup = (group: string) =>
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });

  // Menu day (push): nut ☰ mo/dong, nut X dong. Menu MO SUOT khi
  // chuyen trang (kieu Cloudbeds) — truoc day bam 1 muc la dong menu
  // nen sang trang moi menu lai an di, phai mo lai moi lan, bam vao
  // luc menu dang dong thi nhu bam vao khoang trong.
  const [menuOpen, setMenuOpen] = useState(false);

  // Chuyen trang thi dong het lop phu (tim kiem / chuong) — tranh lop
  // trong suot con sot lai an mat luot bam o trang moi.
  useEffect(() => {
    setSearchOpen(false);
    setBellOpen(false);
  }, [pathname]);

  // The login page stands alone — no shell, no gate.
  if (pathname === "/login") {
    return <>{children}</>;
  }

  // Trang in (hoa don) dung rieng, khong khung app — mo tu tab Folio.
  // Khong can chon khach san (trang tu tai khach san theo hoa don).
  if ((pathname ?? "").startsWith("/print")) {
    return <>{children}</>;
  }

  // Trang danh sach /hotels (va cua vao /) dung rieng, khong khung
  // app (thanh tren, menu day) — nhung van qua cong kiem tra dang
  // nhap. Khong kem ChannexOutbox: chip trang thai dong bo la phan
  // cua khung app, khong thuoc trang nay.
  if (pathname === "/" || pathname === "/hotels" || pathname === "/chain") { // AUDIT1258-20261224
    return (
      <AuthGate>
        <main className="mx-auto min-h-screen w-[90%] bg-[var(--nui-bg)] px-6 pb-2.5 pt-6"><PageTransition>{children}</PageTransition></main>
      </AuthGate>
    );
  }


  return (
    <AuthGate>
      <div className="flex min-h-screen bg-[var(--nui-bg)]">
        {/* ============ ASIDE (push: mo thi day noi dung sang phai) ============ */}
        <aside
          className={`sticky top-0 flex h-screen shrink-0 flex-col overflow-hidden border-r border-line bg-surface transition-all duration-300 ease-in-out ${menuOpen ? "w-72" : "w-0 border-r-0 pointer-events-none"}`}
        >
          <div className="flex min-h-0 w-72 shrink-0 flex-1 flex-col">
            <div className="flex items-center justify-between border-b border-line px-5 py-2.5">
              <Link
                href="/hotels"
                title="Về danh sách khách sạn"
                className="flex items-center gap-2.5"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-base font-bold text-white">
                  P
                </div>
                <div className="text-[15px] font-bold leading-tight text-ink">
                  PMS Hotel
                </div>
              </Link>
              <button
                onClick={() => setMenuOpen(false)}
                title="Đóng menu"
                aria-label="Đóng menu"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-ink hover:bg-surface-muted"
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto px-3 py-3">
              {role !== null && MENU_GROUPS.map((group) => {
                const items = visibleMenu.filter((i) => i.group === group);
                if (items.length === 0) return null;
                const open = openGroups.has(group);
                return (
                  <div key={group} className="mb-1">
                    <button
                      onClick={() => toggleGroup(group)}
                      aria-expanded={open}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted hover:bg-surface-muted"
                    >
                      <span>{group}</span>
                      <svg className={`h-4 w-4 shrink-0 transition-transform ${open ? "" : "rotate-180"}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M6 15l6-6 6 6" />
                      </svg>
                    </button>
                    {open && (
                      <div className="space-y-1">
                      {items.map((item) => {
                        const active = isActive(item.href);
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            aria-current={active ? "page" : undefined}
                            className={
                              active
                                ? "relative flex items-center gap-3 rounded-lg bg-primary-soft px-3 py-2 text-sm font-semibold text-primary before:absolute before:left-0 before:top-1/2 before:h-5 before:w-[3px] before:-translate-y-1/2 before:rounded-full before:bg-primary"
                                : "flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink hover:bg-surface-muted"
                            }
                          >
                            <MenuIcon name={item.icon} />
                            {item.label}
                          </Link>
                        );
                      })}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>

            <div className="border-t border-line px-5 py-3 text-xs text-muted">
              cityhousePMS — {menuHotel || "Chưa chọn khách sạn"}
            </div>
          </div>
        </aside>

        {/* ============ CONTENT COLUMN (dich theo aside) ============ */}
        <div className="flex min-h-screen min-w-0 flex-1 flex-col">
          {/* ============ TOP BAR (white, sticky) ============ */}
          <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              title="Mở/đóng menu"
              aria-label="Mở/đóng menu"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink hover:bg-surface-muted"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>

            {!menuOpen && (
            <Link href="/hotels" title="Về danh sách khách sạn" className="flex shrink-0 items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-base font-bold text-white">
                P
              </div>
              <div className="hidden sm:block">
                <div className="text-[15px] font-bold leading-tight text-ink">
                  PMS Hotel
                </div>
                <div className="text-[11px] leading-tight text-muted">
                  Quản lí khách sạn
                </div>
              </div>
            </Link>)}

            <HotelSwitcher />

            {/* Pill search — SEARCH8: go ten khach / sdt / ma don, hien toi da 8 goi y */}
            {hotelPerms.can("reservations.view") && searchOpen && <div className="fixed inset-0 z-40" onClick={() => setSearchOpen(false)} />}
            {hotelPerms.can("reservations.view") && <div className="relative z-50 hidden flex-1 justify-center md:flex">
              <div className="relative w-full max-w-xl">
                <input
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setSearchOpen(true); }}
                  onFocus={() => setSearchOpen(true)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") { setSearchOpen(false); return; }
                    if (e.key === "Enter") {
                      if (searchBookings[0]) openSearchBooking(searchBookings[0].id);
                      else if (searchGuests[0]) openSearchGuest(searchGuests[0].name);
                    }
                  }}
                  className="cb-input-pill w-full px-4 py-2 text-sm"
                  placeholder="Tìm đặt phòng, khách, và hơn nữa..."
                />
                {searchOpen && searchQuery.trim().length >= 2 && (
                  <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-96 overflow-y-auto rounded-xl border border-line bg-surface shadow-lg">
                    {searching && searchBookings.length === 0 && searchGuests.length === 0 && (
                      <div className="px-4 py-3 text-sm text-muted">Đang tìm...</div>
                    )}
                    {!searching && searchBookings.length === 0 && searchGuests.length === 0 && (
                      <div className="px-4 py-3 text-sm text-muted">Không tìm thấy kết quả nào.</div>
                    )}
                    {searchBookings.length > 0 && (
                      <>
                        <div className="px-4 pb-1 pt-3 text-xs font-semibold text-muted">ĐẶT PHÒNG</div>
                        {searchBookings.map((b) => (
                          <button key={b.id} onClick={() => openSearchBooking(b.id)} className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm text-ink hover:bg-[var(--nui-bg)]">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{b.guestName}</span>
                              <span className="block truncate text-xs text-muted">{b.id} · {b.checkIn.split("-").reverse().join("/")} – {b.checkOut.split("-").reverse().join("/")}</span>
                            </span>
                          </button>
                        ))}
                      </>
                    )}
                    {searchGuests.length > 0 && (
                      <>
                        <div className="px-4 pb-1 pt-3 text-xs font-semibold text-muted">KHÁCH HÀNG</div>
                        {searchGuests.map((g) => (
                          <button key={g.key} onClick={() => openSearchGuest(g.key)} className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm text-ink hover:bg-[var(--nui-bg)]">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{g.name}</span>
                              <span className="block truncate text-xs text-muted">{g.phone || "—"}</span>
                            </span>
                            {g.tags.length > 0 && <GuestTagChips tags={g.tags.slice(0, 2)} />}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>}

            {/* Round "+" create button — opens the staff New Reservation wizard (Cloudbeds style) */}
            {hotelPerms.can("reservations.create") && <Link
              href={menuHotel ? `/${menuHotel}/reservations/new` : "/"}
              className="cb-btn-primary flex h-9 w-9 shrink-0 items-center justify-center"
              title="Tạo đặt phòng mới"
            >
              <IconPlus className="h-5 w-5" />
            </Link>}

            {/* Calendar + Reservations shortcuts on the top bar (Cloudbeds style) */}
            {hotelPerms.can("reservations.view") && <Link
              href={menuHotel ? `/${menuHotel}/calendar` : "/"}
              title="Lịch phòng"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${pathname?.endsWith("/calendar") ? "bg-primary-soft text-primary" : "text-ink hover:bg-[var(--nui-bg)]"}`}
            >
              <IconCalendar className="h-5 w-5" />
            </Link>}
            {hotelPerms.can("reservations.view") && <Link
              href={menuHotel ? `/${menuHotel}/reservations` : "/"}
              title="Đặt phòng"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${pathname?.endsWith("/reservations") ? "bg-primary-soft text-primary" : "text-ink hover:bg-[var(--nui-bg)]"}`}
            >
              <IconBed className="h-5 w-5" />
            </Link>}

            {/* Housekeeping shortcut with dirty-rooms badge (HKBOARD1) */}
            {hotelPerms.can("housekeeping.view") && <Link
              href={menuHotel ? `/${menuHotel}/housekeeping` : "/"}
              title={dirtyCount > 0 ? `Buồng phòng — ${dirtyCount} phòng chưa dọn xong` : "Buồng phòng"}
              className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${pathname?.endsWith("/housekeeping") ? "bg-primary-soft text-primary" : "text-ink hover:bg-[var(--nui-bg)]"}`}
            >
              <IconDroplet className="h-5 w-5" />
              {dirtyCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white">
                  {dirtyCount > 99 ? "99+" : dirtyCount}
                </span>
              )}
            </Link>}

            {/* BELL1: chuông thật — chấm đỏ chỉ hiện khi còn việc chưa làm;
                bấm chuông mở bảng việc hôm nay (không bôi đen nền). */}
            <div className="relative shrink-0">
              <button
                onClick={() => { setBellOpen((v) => !v); if (!bellOpen) { loadBellItems(); loadDirtyCount(); } }}
                aria-expanded={bellOpen}
                aria-label="Thông báo"
                className="relative flex h-9 w-9 items-center justify-center rounded-lg text-ink hover:bg-[var(--nui-bg)]"
                title={bellUnseenCount > 0 ? `Thông báo — ${bellUnseenCount} thông báo chưa xem` : bellTodoCount > 0 ? `Thông báo — đã xem, còn ${bellTodoCount} việc hôm nay` : "Thông báo — không còn việc nào"}
              >
                <IconBell className="h-5 w-5" />
                {todayISO !== null && bellUnseenCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white">
                    {bellUnseenCount > 99 ? "99+" : bellUnseenCount}
                  </span>
                )}
              </button>
              {bellOpen && (
                <>
                  {/* Lớp trong suốt để bấm ra ngoài thì đóng — không bôi đen nền. */}
                  <div className="fixed inset-0 z-40" onClick={() => setBellOpen(false)} aria-hidden="true" />
                  <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
                    <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                      <div>
                        <div className="text-sm font-bold text-ink">
                          Thông báo{todayISO ? ` — ${bellFmtDay(todayISO)}` : ""}
                        </div>
                        {bellTodoCount > 0 && <div className="text-[11px] text-muted">Đã đánh dấu đã xem · việc vẫn ở đây để xử lý</div>}
                      </div>
                      {hotelPerms.can("dashboard.view") && <Link
                        href={menuHotel ? `/${menuHotel}/dashboard` : "/"}
                        onClick={() => setBellOpen(false)}
                        className="text-xs font-semibold text-primary hover:underline"
                      >
                        Xem Tổng quan
                      </Link>}
                    </div>
                    <div className="max-h-[70vh] overflow-y-auto px-2 py-2">
                      {bellLoading && bellItems.length === 0 ? (
                        <p className="px-2 py-3 text-sm text-muted">Đang tải...</p>
                      ) : bellError ? (
                        <p className="px-2 py-3 text-sm text-muted">Chưa tải được thông báo — mở trang Tổng quan để xem.</p>
                      ) : bellTodoCount === 0 ? (
                        <p className="px-2 py-3 text-sm text-muted">Không còn việc nào hôm nay. Chấm đỏ sẽ hiện lại khi có khách đến/đi, đơn chờ duyệt hoặc phòng chưa dọn.</p>
                      ) : (
                        <>
                          {bellArrivals.length > 0 && (
                            <div className="mb-1">
                              <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                                Khách đến hôm nay ({bellArrivals.length})
                              </div>
                              {bellArrivals.map((r) => (
                                <Link key={r.id} href={bellDetail(r)} onClick={() => setBellOpen(false)} className="block rounded-lg px-2 py-2 hover:bg-surface-muted">
                                  <div className="text-sm font-semibold text-ink">{r.guestName}</div>
                                  <div className="text-xs text-muted">
                                    {bellFmtDay(r.checkIn)} → {bellFmtDay(r.checkOut)}{r.roomNumbers.length > 0 ? ` · Phòng ${r.roomNumbers.join(", ")}` : " · Chưa gán phòng"}
                                  </div>
                                </Link>
                              ))}
                            </div>
                          )}
                          {bellDepartures.length > 0 && (
                            <div className="mb-1">
                              <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                                Khách đi hôm nay ({bellDepartures.length})
                              </div>
                              {bellDepartures.map((r) => (
                                <Link key={r.id} href={bellDetail(r)} onClick={() => setBellOpen(false)} className="block rounded-lg px-2 py-2 hover:bg-surface-muted">
                                  <div className="text-sm font-semibold text-ink">{r.guestName}</div>
                                  <div className="text-xs text-muted">
                                    {r.roomNumbers.length > 0 ? `Phòng ${r.roomNumbers.join(", ")}` : "Chưa gán phòng"}
                                    {r.balance > 0 ? ` · Còn nợ ${bellFmtMoney(r.balance, bellCurrency)}` : " · Đã thu đủ"}
                                  </div>
                                </Link>
                              ))}
                            </div>
                          )}
                          {bellPending.length > 0 && (
                            <div className="mb-1">
                              <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                                Đơn chờ duyệt ({bellPending.length})
                              </div>
                              {bellPending.slice(0, 5).map((r) => (
                                <Link key={r.id} href={bellDetail(r)} onClick={() => setBellOpen(false)} className="block rounded-lg px-2 py-2 hover:bg-surface-muted">
                                  <div className="text-sm font-semibold text-ink">{r.guestName}</div>
                                  <div className="text-xs text-muted">{bellFmtDay(r.checkIn)} → {bellFmtDay(r.checkOut)}</div>
                                </Link>
                              ))}
                              {bellPending.length > 5 && (
                                <div className="px-2 py-1 text-xs text-muted">...và {bellPending.length - 5} đơn nữa — xem ở trang Đặt phòng.</div>
                              )}
                            </div>
                          )}
                          {dirtyCount > 0 && (
                            <Link href={menuHotel ? `/${menuHotel}/housekeeping` : "/"} onClick={() => setBellOpen(false)} className="block rounded-lg px-2 py-2 hover:bg-surface-muted">
                              <div className="text-sm font-semibold text-ink">Phòng chưa dọn ({dirtyCount})</div>
                              <div className="text-xs text-muted">Bấm để sang trang Buồng phòng.</div>
                            </Link>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            <UserBox />
          </header>

          <main className="flex-1 px-6 pb-2.5 pt-6">
            <div className="mx-auto w-[90%]">
              {blockedForStaff || adminRoutePending || permissionError ? (
                <div className="cb-card mx-auto mt-10 max-w-md p-6 text-center">
                  <div className="text-base font-bold text-ink">
                    {adminRoutePending ? "Đang kiểm tra quyền truy cập" : permissionError ? "Chưa đọc được quyền truy cập" : "Vai trò của bạn không có quyền vào trang này"}
                  </div>
                  <p className="mt-2 text-sm text-muted">
                    {adminRoutePending
                      ? "Đang tải vai trò của bạn ở khách sạn này..."
                      : permissionError
                        ? "Mạng hoặc máy chủ đang chậm. Đây chưa phải kết luận bạn không có quyền."
                        : "Đang chuyển về trang bạn được phép dùng. Nếu cần thêm quyền, nhờ Admin sửa vai trò của bạn ở tòa này."}
                  </p>
                  {permissionError && (
                    <button type="button" onClick={() => window.location.reload()} className="cb-btn-primary mt-4 inline-block px-4 py-2 text-sm">
                      Thử lại
                    </button>
                  )}
                  {blockedForStaff && (
                    <Link href={fallbackPath} className="cb-btn-primary mt-4 inline-block px-4 py-2 text-sm">
                      Về trang được phép dùng
                    </Link>
                  )}
                </div>
              ) : (
                <PageTransition>{children}</PageTransition>
              )}
            </div>
          </main>
        </div>
      </div>
      <ChannexOutbox />
    </AuthGate>
  );
}
