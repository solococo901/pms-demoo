"use client";

// ============================================================
// lib/current-role.ts — vai tro cua nguoi dang dang nhap
// Doc user_profiles.role (admin | staff) mot lan roi nho lai
// (cache) cho ca phien lam viec. Giao dien (menu, chan trang)
// dua vao day de chia Staff / Admin.
// SEC1 (2026-11-03, fail-closed): Khong co ho so (profile) ->
// mac dinh staff (quyen thap nhat). Chi co role = 'admin' ghi
// ro trong ho so moi duoc quyen admin — tai khoan moi tao ma
// quen gan ho so se KHONG tu thanh admin nua (truoc day mac
// dinh admin, la lo hong bao mat).
// SEC2 (2026-11-03, doi tai khoan): Cache cu chi nho role ma
// khong nho la cua tai khoan nao, lai them khung app (Shell)
// khong tai lai khi chuyen trang — nen dang nhap admin roi
// dang xuat, vao lai bang staff van thay tab admin cho den
// khi an F5. Nay cache gan theo tung user_id, va hook tu
// kiem tra lai ngay khi co su kien dang nhap/dang xuat, nen
// doi tai khoan xong la tab doi theo ngay, khong can F5.
// ============================================================

import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export type UserRole = "admin" | "staff";

let cached: UserRole | null = null;
let cachedFor: string | null = null;
let inflight: Promise<UserRole> | null = null;

export function fetchCurrentRole(): Promise<UserRole> {
  if (inflight) return inflight;
  inflight = (async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      // Chua dang nhap -> hep nhat, dong thoi xoa cache cu.
      cached = null;
      cachedFor = null;
      return "staff" as UserRole;
    }
    // Cache chi dung khi van la dung tai khoan do.
    if (cached && cachedFor === data.user.id) return cached;
    const { data: profile } = await supabase
      .from("user_profiles")
      .select("role")
      .eq("user_id", data.user.id)
      .single();
    const role: UserRole = profile?.role === "admin" ? "admin" : "staff";
    cached = role;
    cachedFor = data.user.id;
    return role;
  })();
  // Xong mot luot thi tha inflight de lan goi sau kiem tra lai
  // tai khoan (neu doi tai khoan thi tu lay lai, khong an cache cu).
  inflight.then(
    () => {
      inflight = null;
    },
    () => {
      inflight = null;
    }
  );
  return inflight;
}

/** Hook: tra ve null khi dang tai, sau do la "admin" | "staff". */
export function useCurrentRole(): UserRole | null {
  const [role, setRole] = useState<UserRole | null>(cached);
  useEffect(() => {
    let on = true;
    fetchCurrentRole().then((r) => {
      if (on) setRole(r);
    });
    // Khung app khong tai lai khi chuyen trang, nen phai nghe
    // truc tiep su kien dang nhap/dang xuat de doi vai tro ngay.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        cached = null;
        cachedFor = null;
        inflight = null;
        fetchCurrentRole().then((r) => {
          if (on) setRole(r);
        });
      }
    });
    return () => {
      on = false;
      subscription.unsubscribe();
    };
  }, []);
  return role;
}

// PROPPERM1-20261221 — quyen theo tung toa.
// Admin toan he vao moi toa; nhan vien chi toa co dong trong
// user_hotel_roles. Chua chay SQL 62 thi bang chua co: tra ve
// danh sach rong (fail-closed o giao dien, RLS cu van la khoa).
export type HotelAccess = {
  globalRole: UserRole;
  hotelRoles: Record<string, string>;
  migrated: boolean; // false = chua chay SQL 62, dung quyen cu
};

let accessCache: HotelAccess | null = null;
let accessFor: string | null = null;

export async function fetchHotelAccess(): Promise<HotelAccess> {
  const globalRole = await fetchCurrentRole();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { globalRole, hotelRoles: {}, migrated: true };
  if (accessCache && accessFor === data.user.id) return accessCache;
  const { data: rows, error } = await supabase
    .from("user_hotel_roles")
    .select("hotel_id, role")
    .eq("user_id", data.user.id);
  if (error) return { globalRole, hotelRoles: {}, migrated: false };
  const hotelRoles: Record<string, string> = {};
  for (const r of rows ?? []) hotelRoles[String(r.hotel_id)] = String(r.role);
  accessCache = { globalRole, hotelRoles, migrated: true };
  accessFor = data.user.id;
  return accessCache;
}

/** Vai tro hieu luc o 1 toa: admin | staff | none (chua gan). */
export function useHotelRole(hotelId: string | undefined): UserRole | "none" | null {
  const [state, setState] = useState<UserRole | "none" | null>(null);
  useEffect(() => {
    let on = true;
    if (!hotelId) {
      setState(null);
      return;
    }
    fetchHotelAccess().then((a) => {
      if (!on) return;
      if (a.globalRole === "admin") setState("admin");
      else setState(!a.migrated || a.hotelRoles[hotelId] ? "staff" : "none");
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        accessCache = null;
        accessFor = null;
      }
    });
    return () => {
      on = false;
      subscription.unsubscribe();
    };
  }, [hotelId]);
  return state;
}
