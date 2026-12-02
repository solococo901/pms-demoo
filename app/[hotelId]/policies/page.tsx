"use client";
// ============================================================
// app/[hotelId]/policies/page.tsx — Trang quan ly Chinh sach gia
// (muc 10): 1 chinh sach = ten + loai huy + quy tac tinh phi huy
// (mien phi truoc X ngay, trong X ngay phi % dem dau / tong tien).
// Bang rate_policies co san tu SQL 15; trang nay la phan con thieu.
// Mau tab giong trang Gia goc: 1 tab 1 chinh sach, doi tab khong
// mat thay doi chua luu (moi tab giu form rieng).
// ============================================================

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import { useToast } from "@/components/Toast";
import { writeAuditLog } from "@/lib/audit-log";
import ConfirmDialog from "@/components/ConfirmDialog";
import { defaultCancelRules } from "@/lib/booking-rules";
import { type RatePolicy as RatePolicyType, type RatePolicyRules } from "@/lib/mock-data";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

type FormState = {
  name: string;
  cancellationPolicy: "flexible" | "non_refundable";
  mealPlan: string;
  freeDaysBefore: number;
  feePercent: number;
  feeBasis: "first_night" | "total";
  note: string;
  isNew: boolean;
};

const toForm = (p: RatePolicyType): FormState => {
  const r = p.rules ?? defaultCancelRules(p.cancellationPolicy);
  return {
    name: p.name,
    cancellationPolicy: p.cancellationPolicy,
    mealPlan: p.mealPlan,
    freeDaysBefore: r.freeDaysBefore,
    feePercent: r.feePercent,
    feeBasis: r.feeBasis,
    note: p.note ?? "",
    isNew: false,
  };
};

const newForm = (): FormState => ({
  name: "",
  cancellationPolicy: "flexible",
  mealPlan: "room_only",
  freeDaysBefore: 3,
  feePercent: 50,
  feeBasis: "first_night",
  note: "",
  isNew: true,
});

const inputCls = "rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-primary";

export default function PoliciesPage() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [policies, setPolicies] = useState<RatePolicyType[]>([]);
  const [planUse, setPlanUse] = useState<Record<string, string[]>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [forms, setForms] = useState<Record<string, FormState>>({});
  const [saving, setSaving] = useState(false);
  const [confirmReq, setConfirmReq] = useState<{ message: string; confirmLabel: string; resolve: (ok: boolean) => void } | null>(null);
  function askConfirm(message: string, confirmLabel = "Xác nhận") {
    return new Promise<boolean>((resolve) => setConfirmReq({ message, confirmLabel, resolve }));
  }

  useEffect(() => {
    (async () => {
      const [polRes, plansRes] = await Promise.all([
        supabase.from("rate_policies").select("*").eq("hotel_id", HOTEL_ID).order("name"),
        supabase.from("rate_plans").select("id, name, policy_id").eq("hotel_id", HOTEL_ID),
      ]);
      if (polRes.error) { showToast("Không đọc được chính sách giá: " + polRes.error.message, "error"); setLoading(false); return; }
      const list: RatePolicyType[] = (polRes.data ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        cancellationPolicy: p.cancellation_policy,
        mealPlan: p.meal_plan,
        note: p.note ?? undefined,
        rules: (p.rules ?? null) as RatePolicyRules | null,
      }));
      setPolicies(list);
      const use: Record<string, string[]> = {};
      for (const pl of plansRes.data ?? []) {
        if (!pl.policy_id) continue;
        const arr = use[pl.policy_id] ?? [];
        arr.push(pl.name);
        use[pl.policy_id] = arr;
      }
      setPlanUse(use);
      const fs: Record<string, FormState> = {};
      for (const p of list) fs[p.id] = toForm(p);
      setForms(fs);
      if (list.length > 0) setSelectedId(list[0].id);
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [HOTEL_ID]);

  const selected = policies.find((p) => p.id === selectedId) ?? null;
  const form = selectedId ? forms[selectedId] : undefined;
  const isDirty = (id: string) => {
    const p = policies.find((x) => x.id === id);
    const f = forms[id];
    if (!f) return false;
    if (!p) return true;
    return JSON.stringify(toForm(p)) !== JSON.stringify({ ...f, isNew: false });
  };

  function setForm(patch: Partial<FormState>) {
    if (!selectedId) return;
    setForms((prev) => ({ ...prev, [selectedId]: { ...(prev[selectedId] as FormState), ...patch } }));
  }

  function addPolicy() {
    const id = `pol-${Date.now()}`;
    const f = newForm();
    setPolicies((prev) => [...prev, { id, name: "", cancellationPolicy: f.cancellationPolicy, mealPlan: f.mealPlan, note: "", rules: null }]);
    setForms((prev) => ({ ...prev, [id]: f }));
    setSelectedId(id);
  }

  async function createDefaults() {
    const now = Date.now();
    const rows = [
      { id: `${HOTEL_ID}-pol-flex`, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, name: "Huỷ linh hoạt", cancellation_policy: "flexible", meal_plan: "room_only", note: "", rules: { freeDaysBefore: 3, feePercent: 50, feeBasis: "first_night" } },
      { id: `${HOTEL_ID}-pol-nonref`, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, name: "Không hoàn tiền", cancellation_policy: "non_refundable", meal_plan: "room_only", note: "", rules: { freeDaysBefore: 0, feePercent: 100, feeBasis: "total" } },
    ];
    const { error } = await supabase.from("rate_policies").insert(rows);
    if (error) { showToast("Tạo chính sách mặc định không thành công: " + error.message, "error"); return; }
    const list: RatePolicyType[] = rows.map((r) => ({ id: r.id, name: r.name, cancellationPolicy: r.cancellation_policy as "flexible" | "non_refundable", mealPlan: r.meal_plan, note: "", rules: r.rules as RatePolicyRules }));
    setPolicies(list);
    const fs: Record<string, FormState> = {};
    for (const p of list) fs[p.id] = toForm(p);
    setForms(fs);
    setSelectedId(list[0].id);
    showToast("Đã tạo 2 chính sách mặc định (Huỷ linh hoạt, Không hoàn tiền).", "success");
  }

  async function savePolicy() {
    if (!selected || !form) return;
    const name = form.name.trim();
    if (!name) { showToast("Chưa nhập tên chính sách.", "error"); return; }
    const feePercent = Math.max(0, Math.min(100, Math.round(form.feePercent || 0)));
    const freeDaysBefore = Math.max(0, Math.round(form.freeDaysBefore || 0));
    const rules: RatePolicyRules = { freeDaysBefore, feePercent, feeBasis: form.feeBasis };
    setSaving(true);
    if (form.isNew) {
      const { error } = await supabase.from("rate_policies").insert({
        id: selected.id, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID,
        name, cancellation_policy: form.cancellationPolicy, meal_plan: form.mealPlan,
        note: form.note.trim() || null, rules,
      });
      if (error) { showToast("Thêm chính sách không thành công: " + error.message, "error"); setSaving(false); return; }
      setPolicies((prev) => prev.map((p) => (p.id === selected.id ? { ...p, name, cancellationPolicy: form.cancellationPolicy, mealPlan: form.mealPlan, note: form.note.trim() || undefined, rules } : p)));
    } else {
      const { error } = await supabase.from("rate_policies").update({
        name, cancellation_policy: form.cancellationPolicy, meal_plan: form.mealPlan,
        note: form.note.trim() || null, rules,
      }).eq("id", selected.id);
      if (error) { showToast("Lưu chính sách không thành công: " + error.message, "error"); setSaving(false); return; }
      setPolicies((prev) => prev.map((p) => (p.id === selected.id ? { ...p, name, cancellationPolicy: form.cancellationPolicy, mealPlan: form.mealPlan, note: form.note.trim() || undefined, rules } : p)));
    }
    setForms((prev) => ({ ...prev, [selected.id]: { ...form, isNew: false, name, feePercent, freeDaysBefore } }));
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID,
      action: "policy_updated", entityType: "rate_price", entityId: selected.id,
      summary: `${form.isNew ? "Thêm" : "Sửa"} chính sách giá "${name}" (miễn phí trước ${freeDaysBefore} ngày, phí ${feePercent}% ${form.feeBasis === "total" ? "tổng tiền" : "đêm đầu"})`,
      details: { policyId: selected.id, name, rules },
    });
    showToast(`Đã lưu chính sách "${name}".`, "success");
    setSaving(false);
  }

  async function deletePolicy() {
    if (!selected) return;
    const users = planUse[selected.id] ?? [];
    if (users.length > 0) {
      showToast(`Không xoá được — chính sách này đang dùng bởi ${users.length} gói giá (${users.slice(0, 3).join(", ")}${users.length > 3 ? "…" : ""}). Đổi gói sang chính sách khác trước.`, "error");
      return;
    }
    if (!(await askConfirm(`Xoá chính sách "${selected.name}"?`, "Xoá chính sách"))) return;
    const { error } = await supabase.from("rate_policies").delete().eq("id", selected.id);
    if (error) { showToast("Xoá chính sách không thành công: " + error.message, "error"); return; }
    await writeAuditLog({
      hotelId: HOTEL_ID, accountId: ACCOUNT_ID,
      action: "policy_updated", entityType: "rate_price", entityId: selected.id,
      summary: `Xoá chính sách giá "${selected.name}"`,
      details: { policyId: selected.id, name: selected.name },
    });
    setPolicies((prev) => prev.filter((p) => p.id !== selected.id));
    setForms((prev) => {
      const next = { ...prev };
      delete next[selected.id];
      return next;
    });
    setSelectedId((prev) => {
      const rest = policies.filter((p) => p.id !== selected.id);
      return rest.length > 0 ? rest[0].id : null;
    });
    showToast(`Đã xoá chính sách "${selected.name}".`, "success");
  }

  if (loading) return <p className="mt-10 text-center text-sm text-[var(--cb-muted)]">Đang tải dữ liệu...</p>;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Chính sách giá</h1>
          <p className="mt-1 text-sm text-muted">
            Mỗi chính sách gồm 1 quy tắc huỷ: huỷ trước bao nhiêu ngày thì miễn phí, huỷ trong hạn thì phí bao nhiêu % (trên đêm đầu hay trên tổng tiền).
            VD: &ldquo;Huỷ linh hoạt&rdquo; — huỷ trước 3 ngày miễn phí, trong 3 ngày phí 50% đêm đầu. Gói giá nào gắn chính sách này thì huỷ đơn sẽ tính phí theo đó.
          </p>
        </div>
        <button onClick={addPolicy} className="cb-btn-primary px-4 py-2 text-sm">+ Thêm chính sách</button>
      </div>

      {policies.length === 0 ? (
        <div className="cb-card p-6 text-center">
          <p className="text-sm text-muted">Khách sạn này chưa có chính sách giá nào.</p>
          <button onClick={createDefaults} className="cb-btn-primary mt-4 px-4 py-2 text-sm">Tạo 2 chính sách mặc định</button>
        </div>
      ) : (
        <>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {policies.map((p) => (
              <button
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className={`shrink-0 rounded-lg px-4 py-2 text-sm font-semibold ${selectedId === p.id ? "bg-primary text-white" : "bg-surface-muted text-ink hover:bg-primary-soft"}`}
              >
                {p.name || "(chưa đặt tên)"}{isDirty(p.id) ? " •" : ""}
              </button>
            ))}
          </div>

          {selected && form && (
            <div className="cb-card page-enter mt-4 p-5 text-sm">
              <div className="flex flex-wrap items-end gap-4">
                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-ink">Tên chính sách</span>
                  <input value={form.name} onChange={(e) => setForm({ name: e.target.value })} className={`${inputCls} w-64`} placeholder="VD: Huỷ linh hoạt" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-ink">Loại huỷ</span>
                  <select value={form.cancellationPolicy} onChange={(e) => setForm({ cancellationPolicy: e.target.value as "flexible" | "non_refundable" })} className={inputCls}>
                    <option value="flexible">Huỷ linh hoạt</option>
                    <option value="non_refundable">Không hoàn tiền</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-ink">Bữa ăn</span>
                  <select value={form.mealPlan} onChange={(e) => setForm({ mealPlan: e.target.value })} className={inputCls}>
                    <option value="room_only">Chỉ phòng</option>
                    <option value="breakfast">Kèm bữa sáng</option>
                  </select>
                </label>
              </div>

              <div className="mt-4 flex flex-wrap items-end gap-4 border-t border-[var(--nui-bg)] pt-4">
                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-ink">Miễn phí khi huỷ trước</span>
                  <span className="flex items-center gap-2">
                    <input type="number" min={0} value={form.freeDaysBefore} onChange={(e) => setForm({ freeDaysBefore: Number(e.target.value) || 0 })} className={`${inputCls} w-20`} />
                    <span className="text-muted">ngày so với ngày đến</span>
                  </span>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-ink">Phí khi huỷ trong hạn</span>
                  <span className="flex items-center gap-2">
                    <input type="number" min={0} max={100} value={form.feePercent} onChange={(e) => setForm({ feePercent: Number(e.target.value) || 0 })} className={`${inputCls} w-20`} />
                    <span className="text-muted">%</span>
                    <select value={form.feeBasis} onChange={(e) => setForm({ feeBasis: e.target.value as "first_night" | "total" })} className={inputCls}>
                      <option value="first_night">trên đêm đầu</option>
                      <option value="total">trên tổng tiền</option>
                    </select>
                  </span>
                </label>
              </div>

              <p className="mt-3 text-sm text-muted">
                Nghĩa là: huỷ trước {form.freeDaysBefore} ngày thì miễn phí; huỷ trong {form.freeDaysBefore} ngày thì phí {form.feePercent}% {form.feeBasis === "total" ? "tổng tiền" : "đêm đầu"}.
                VD: đơn 2 đêm, tổng 1.000.000₫, đêm đầu 500.000₫, huỷ trước ngày đến 1 ngày → phí {form.feeBasis === "total" ? Math.round(1000000 * form.feePercent / 100).toLocaleString("vi-VN") : Math.round(500000 * form.feePercent / 100).toLocaleString("vi-VN")}₫.
              </p>

              <label className="mt-4 flex flex-col gap-1">
                <span className="font-semibold text-ink">Ghi chú</span>
                <input value={form.note} onChange={(e) => setForm({ note: e.target.value })} className={inputCls} placeholder="VD: Áp cho gói Website" />
              </label>

              {(planUse[selected.id] ?? []).length > 0 && (
                <p className="mt-3 text-sm text-muted">Đang dùng bởi {(planUse[selected.id] ?? []).length} gói giá: {(planUse[selected.id] ?? []).join(", ")}.</p>
              )}

              <div className="mt-5 flex flex-wrap gap-2">
                <button onClick={savePolicy} disabled={saving} className="cb-btn-primary px-4 py-2 text-sm">{saving ? "Đang lưu..." : form.isNew ? "Thêm chính sách" : "Lưu thay đổi"}</button>
                {!form.isNew && (
                  <button onClick={deletePolicy} className="rounded-lg border border-danger px-4 py-2 text-sm font-semibold text-danger hover:bg-danger-soft">Xoá chính sách</button>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {confirmReq && (
        <ConfirmDialog
          message={confirmReq.message}
          confirmLabel={confirmReq.confirmLabel}
          onConfirm={() => { confirmReq.resolve(true); setConfirmReq(null); }}
          onCancel={() => { confirmReq.resolve(false); setConfirmReq(null); }}
        />
      )}
    </div>
  );
}
