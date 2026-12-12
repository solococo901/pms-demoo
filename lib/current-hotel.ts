// LOGINHOME1 — lib/current-hotel.ts
// Tab hiện tại giữ khách sạn riêng; khách sạn dùng gần nhất được nhớ
// để đăng nhập xong vào thẳng Tổng quan của khách sạn đó.

export const HOTEL_STORAGE_KEY = "pms-current-hotel";
export const LAST_HOTEL_STORAGE_KEY = "pms-last-hotel";
export const DEFAULT_HOTEL_ID = "";

export function currentHotelId(): string {
  if (typeof window === "undefined") return DEFAULT_HOTEL_ID;
  return window.sessionStorage.getItem(HOTEL_STORAGE_KEY) ?? DEFAULT_HOTEL_ID;
}

export function lastHotelId(): string {
  if (typeof window === "undefined") return DEFAULT_HOTEL_ID;
  return window.localStorage.getItem(LAST_HOTEL_STORAGE_KEY) ?? DEFAULT_HOTEL_ID;
}

export function rememberHotel(id: string): void {
  if (typeof window === "undefined" || !id) return;
  window.sessionStorage.setItem(HOTEL_STORAGE_KEY, id);
  window.localStorage.setItem(LAST_HOTEL_STORAGE_KEY, id);
}
