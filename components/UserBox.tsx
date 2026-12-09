"use client";

// ============================================================
// USER BOX — components/UserBox.tsx
// Top-bar user menu (Cloudbeds shell, CBLAYOUT1 2026-11-17):
// avatar + name on the white top bar; click opens a small
// dropdown (name, email, role, Sign out). Before this it was
// the bottom block of the navy sidebar (THEME1d: white text
// on navy) — that sidebar is gone, so this is restyled for
// the white top bar.
// Data: name + role from user_profiles, email from Auth.
// ============================================================

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { HOTEL_STORAGE_KEY } from "@/lib/current-hotel";
import { useToast } from "@/components/Toast";

export default function UserBox() {
  const { showToast } = useToast();
  const [name, setName] = useState("...");
  const [sub, setSub] = useState("");
  const [email, setEmail] = useState("");
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) return;
      setEmail(data.user.email ?? "");
      const { data: profile } = await supabase
        .from("user_profiles")
        .select("display_name, role")
        .eq("user_id", data.user.id)
        .single();
      if (profile) {
        setName(profile.display_name ?? data.user.email ?? "Người dùng");
        setSub(profile.role === "admin" ? "Quản trị viên" : "Nhân viên");
      } else {
        setName(data.user.email ?? "Người dùng");
        setSub("Chưa gắn hồ sơ");
      }
    })();
  }, []);

  // Dang xuat: bao loi ro thay vi im lang, ve trang dang nhap bang
  // cach nap lai toan bo trang (giong nut Thoat o trang Khach san).
  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    const { error } = await supabase.auth.signOut();
    if (error) { showToast("Đăng xuất không thành công: " + error.message, "error"); setSigningOut(false); setOpen(false); return; }
    window.sessionStorage.removeItem(HOTEL_STORAGE_KEY);
    window.location.href = "/login";
  }

  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen((v) => !v)}
        title={name}
        aria-label="Tài khoản"
        aria-expanded={open}
        className="flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-[#f5f7fb]"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--cb-blue)] text-sm font-semibold text-white">
          {(name || "?").charAt(0).toUpperCase()}
        </div>
        <div className="hidden min-w-0 text-left text-sm lg:block">
          <div className="max-w-[8rem] truncate font-medium leading-tight text-[var(--cb-text)]">{name}</div>
          <div className="text-xs leading-tight text-[var(--cb-muted)]">{sub}</div>
        </div>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-50 mt-2 w-60 rounded-xl border border-[var(--cb-border)] bg-white p-4 shadow-lg">
            <div className="truncate text-sm font-semibold text-[var(--cb-text)]">{name}</div>
            <div className="truncate text-xs text-[var(--cb-muted)]">{email}</div>
            <div className="mt-1 text-xs text-[var(--cb-muted)]">{sub}</div>
            <button onClick={signOut} disabled={signingOut} className="cb-btn-ghost mt-3 w-full px-3 py-2 text-sm disabled:opacity-50">
              {signingOut ? "Đang đăng xuất…" : "Đăng xuất"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
