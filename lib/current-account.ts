// AUDIT1222-20261221 — tra tai khoan that cua toa dang mo + header dang
// nhap cho cac route may chu. Truoc day nhieu cho ghi thang ma tai khoan
// demo (11111111-...) vao DB: toa nao khong thuoc tai khoan demo thi dong
// ghi sai tai khoan (RLS siet lai la bi chan ghi). Nay doc hotels.account_id
// cua dung toa; doc khong duoc thi tra null de noi goi dung lai, khong
// ghi bua ma demo nua.

import { supabase } from "./supabase";

const accountCache = new Map<string, Promise<string | null>>();

// Tai khoan (account_id) cua 1 toa, nho lai theo toa trong phien lam viec.
export function hotelAccountId(hotelId: string): Promise<string | null> {
  if (!hotelId) return Promise.resolve(null);
  const cached = accountCache.get(hotelId);
  if (cached) return cached;
  const job = (async (): Promise<string | null> => {
    const { data, error } = await supabase
      .from("hotels")
      .select("account_id")
      .eq("id", hotelId)
      .maybeSingle();
    if (!error && data?.account_id) return String(data.account_id);
    // Trang dat online cua khach (chua dang nhap) co the khong doc duoc
    // hotels.account_id du van xep hang doi Channex duoc — lui ve ma tai
    // khoan tren dong ket noi Channex cua toa, nhung KHONG nho ket qua
    // lui nay (dong ket noi cu co the mang ma demo; nhan vien dang nhap
    // sau do phai doc lai tu hotels).
    const { data: conn } = await supabase
      .from("channel_connections")
      .select("account_id")
      .eq("hotel_id", hotelId)
      .eq("provider", "channex")
      .maybeSingle();
    accountCache.delete(hotelId);
    return conn?.account_id ? String(conn.account_id) : null;
  })();
  accountCache.set(hotelId, job);
  return job;
}

// Header Authorization mang token dang nhap hien tai de goi route may chu
// (route kiem quyen toa bang token nay). Chua dang nhap thi tra rong va
// route se tu choi — noi goi hien loi cua route nhu binh thuong.
export async function sessionAuthHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
