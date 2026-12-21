"use client";
// AUDIT1222-20261221 — chua dang nhap thi ve /login?next=<trang dang mo>, dang nhap xong quay lai dung trang.

// ============================================================
// AUTH GATE — components/AuthGate.tsx
// The bouncer of the app shell. It always renders the app
// underneath (Next.js 16's instant-navigation validation
// drops segments that are not rendered), but covers the
// screen with a solid layer until a Supabase Auth session
// is confirmed. Without a session it redirects to /login.
// NOTE: this is the UI-level lock. The REAL lock is the
// database's Row Level Security (Step 5.3) — data queries
// carry the signed-in user's token automatically.
// ============================================================

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

export default function AuthGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<"checking" | "in" | "out">("checking");

  useEffect(() => {
    let mounted = true;
    // AUDIT1222-20261221: nho trang dang mo de dang nhap xong quay lai.
    const toLogin = () => {
      const next = window.location.pathname + window.location.search;
      router.replace(next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login");
    };
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      if (data.session) setState("in");
      else {
        setState("out");
        toLogin();
      }
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) setState("in");
      else {
        setState("out");
        toLogin();
      }
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [router]);

  return (
    <>
      {children}
      {state !== "in" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--cb-bg)] text-sm text-[var(--cb-muted)]">
          {state === "checking"
            ? "Đang kiểm tra đăng nhập..."
            : "Đang chuyển tới trang đăng nhập..."}
        </div>
      )}
    </>
  );
}
