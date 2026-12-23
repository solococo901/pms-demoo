"use client";
// AUDIT1256-20261223 — Sua nhan/ghi chu can guests.edit; xuat CSV can guests.export; xem can guests.view.
// SPLITFIX1 — loader phan trang + doc split fields.
// GUESTS1 — app/[hotelId]/guests/page.tsx (Khach hang)
// Danh sach khach gom tu cac don dat phong (khong co bang khach rieng):
// cung ten + so dien thoai tinh la 1 khach. Tim theo ten/sdt; bam 1 khach
// xem lich su o (ngay, loai phong, kenh, trang thai, tien) + link sang don.

import { Fragment, Suspense, useEffect, useMemo, useState } from "react";
import { useHotelPermissions } from "@/lib/current-role";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { formatMoneyExact } from "@/lib/money"; // CURR3-20261218
import { fetchAllPages } from "@/lib/paged-query";
import { currentHotelId } from "@/lib/current-hotel";
import { getChannelName, guestKey } from "@/lib/mock-data";
import { STATUS_LABELS } from "@/components/ReservationBar";
import { useToast } from "@/components/Toast";
import { GuestTagChips } from "@/components/GuestTagChips";

// Tai khoan demo dung chung (giong cac trang dat phong).
const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";

const DAY_MS = 86_400_000;
const toTime = (d: string) => new Date(d + "T00:00:00Z").getTime();
const nightsOf = (a: string, b: string) => Math.max(1, Math.round((toTime(b) - toTime(a)) / DAY_MS));
const fmt = (n: number, currency = "VND") => formatMoneyExact(n, currency); // CURR3-20261218
const fmtDate = (d: string) => d.split("-").reverse().join("/");
const normPhone = (p: string) => (p ?? "").replace(/\D/g, "");

type DbBooking = {
  id: string;
  guest_name: string;
  guest_phone: string;
  guest_email?: string;
  channel_code: string;
  check_in: string;
  check_out: string;
  total_amount: number;
  paid_amount: number;
  status: string;
  room_type_id: string;
  split_stay_id?: string | null;
  split_index?: number | null;
};

type Guest = {
  key: string;
  name: string;
  phone: string;
  email: string;
  stays: number;
  nights: number;
  spent: number;
  lastCheckOut: string;
  lastChannel: string;
  bookings: DbBooking[];
};

// Ghi chu gan theo ho so khach (bang guest_notes): chi luu tru, khong xoa.
type GuestNote = { id: string; note: string; archived: boolean; createdAt: string };

function GuestsPageInner() {
  const params = useParams();
  const HOTEL_ID = typeof params.hotelId === "string" ? params.hotelId : currentHotelId();
  const perms = useHotelPermissions(HOTEL_ID);
  const canEditGuests = perms.can("guests.edit");
  const canExportGuests = perms.can("guests.export");
  const [bookings, setBookings] = useState<DbBooking[] | null>(null);
  const [typeNames, setTypeNames] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [currency, setCurrency] = useState("VND"); // CURR3-20261218
  const [query, setQuery] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [tagsMap, setTagsMap] = useState<Record<string, string[]>>({});
  const [tagDraft, setTagDraft] = useState<Record<string, string>>({});
  const [savingTag, setSavingTag] = useState<string | null>(null);
  const [profileIds, setProfileIds] = useState<Record<string, string>>({});
  const [notesMap, setNotesMap] = useState<Record<string, GuestNote[]>>({});
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});
  const [showArchived, setShowArchived] = useState<Record<string, boolean>>({});
  const [savingNote, setSavingNote] = useState<string | null>(null);
  const { showToast } = useToast();

  useEffect(() => {
    (async () => {
      const [hotelRes, res, types, gp, gn] = await Promise.all([
        supabase.from("hotels").select("currency").eq("id", HOTEL_ID).maybeSingle(),
        fetchAllPages((from, to) => supabase.from("reservations").select("id, guest_name, guest_phone, guest_email, channel_code, check_in, check_out, total_amount, paid_amount, status, room_type_id, split_stay_id, split_index").eq("hotel_id", HOTEL_ID).order("check_in", { ascending: false }).order("id").range(from, to)),
        supabase.from("room_types").select("id, name").eq("hotel_id", HOTEL_ID),
        fetchAllPages((from, to) => supabase.from("guest_profiles").select("id, key, tags").eq("hotel_id", HOTEL_ID).order("id").range(from, to)),
        fetchAllPages((from, to) => supabase.from("guest_notes").select("id, guest_profile_id, note, archived, created_at").eq("hotel_id", HOTEL_ID).order("created_at", { ascending: false }).order("id").range(from, to)),
      ]);
      if (hotelRes.data?.currency) setCurrency(hotelRes.data.currency as string);
      if (res.error || types.error) {
        setError(((res.error ?? types.error) as { message?: string } | null)?.message ?? "Không đọc được dữ liệu");
        return;
      }
      setBookings((res.data ?? []) as DbBooking[]);
      const tm: Record<string, string[]> = {};
      const pm: Record<string, string> = {};
      const pidToKey: Record<string, string> = {};
      for (const row of gp.data ?? []) { tm[row.key] = row.tags ?? []; pm[row.key] = row.id; pidToKey[row.id] = row.key; }
      setTagsMap(tm);
      setProfileIds(pm);
      const nm: Record<string, GuestNote[]> = {};
      for (const row of gn.data ?? []) {
        const k = pidToKey[row.guest_profile_id];
        if (!k) continue;
        (nm[k] ??= []).push({ id: row.id, note: row.note, archived: row.archived, createdAt: row.created_at });
      }
      setNotesMap(nm);
      const m: Record<string, string> = {};
      for (const t of types.data ?? []) m[t.id] = t.name;
      setTypeNames(m);
    })();
  }, [HOTEL_ID]);

  const guests = useMemo(() => {
    const map = new Map<string, Guest>();
    for (const b of bookings ?? []) {
      const name = (b.guest_name ?? "").trim();
      if (!name) continue;
      const key = `${name.toLowerCase()}|${normPhone(b.guest_phone)}`;
      let g = map.get(key);
      if (!g) {
        g = { key, name, phone: b.guest_phone ?? "", email: b.guest_email ?? "", stays: 0, nights: 0, spent: 0, lastCheckOut: "", lastChannel: "", bookings: [] };
        map.set(key, g);
      }
      g.bookings.push(b);
      if (!g.email && b.guest_email) g.email = b.guest_email;
      if (b.status === "cancelled" || b.status === "no_show") continue;
      g.stays += 1;
      g.nights += nightsOf(b.check_in, b.check_out);
      g.spent += b.total_amount ?? 0;
      if (!g.lastCheckOut || b.check_out > g.lastCheckOut) {
        g.lastCheckOut = b.check_out;
        g.lastChannel = b.channel_code;
      }
    }
    return [...map.values()].sort((a, b) => (b.lastCheckOut < a.lastCheckOut ? -1 : b.lastCheckOut > a.lastCheckOut ? 1 : a.name.localeCompare(b.name)));
  }, [bookings]);

  // Mo tu o tim toan cuc (?q=ten khach): loc theo ten + mo san hang khach do.
  const searchParams = useSearchParams();
  const qParam = searchParams.get("q") ?? "";
  useEffect(() => { if (qParam) setQuery(qParam); }, [qParam]);
  useEffect(() => {
    if (!qParam || guests.length === 0) return;
    const hit = guests.find((g) => g.name.toLowerCase().includes(qParam.trim().toLowerCase()));
    if (hit) setOpenKey(hit.key);
  }, [guests, qParam]);

  const q = query.trim().toLowerCase();
  const qDigits = normPhone(query);
  const filtered = guests.filter((g) => {
    if (!q) return true;
    if (g.name.toLowerCase().includes(q)) return true;
    if (qDigits && normPhone(g.phone).includes(qDigits)) return true;
    if (g.email && g.email.toLowerCase().includes(q)) return true;
    if ((tagsMap[g.key] ?? []).some((t) => t.toLowerCase().includes(q))) return true;
    return false;
  });
  const totalStays = guests.reduce((a, g) => a + g.stays, 0);

  // Luu nhan vao ho so khach (upsert theo khoa ten+sdt — chua co ho so thi tao moi).
  async function saveTags(g: Guest, tags: string[]): Promise<boolean> {
    if (!canEditGuests) { showToast("Vai của bạn chỉ xem hồ sơ khách — sửa cần quyền guests.edit.", "error"); return false; }
    setSavingTag(g.key);
    const { error } = await supabase.from("guest_profiles").upsert(
      { id: `gp-${Date.now()}`, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, key: g.key, name: g.name, phone_digits: normPhone(g.phone), tags },
      { onConflict: "hotel_id,key" },
    );
    setSavingTag(null);
    if (error) { showToast("Lưu nhãn không thành công: " + error.message, "error"); return false; }
    setTagsMap((prev) => ({ ...prev, [g.key]: tags }));
    return true;
  }
  async function addTag(g: Guest) {
    const label = (tagDraft[g.key] ?? "").trim();
    if (!label) return;
    const cur = tagsMap[g.key] ?? [];
    setTagDraft((prev) => ({ ...prev, [g.key]: "" }));
    if (cur.includes(label)) return;
    if (await saveTags(g, [...cur, label])) showToast(`Đã thêm nhãn ${label} cho ${g.name}.`);
  }
  async function removeTag(g: Guest, tag: string) {
    await saveTags(g, (tagsMap[g.key] ?? []).filter((t) => t !== tag));
  }

  // Ho so khach chua co thi tao moi (upsert theo khoa ten+sdt, tra ve id).
  async function ensureProfile(g: Guest): Promise<string | null> {
    if (!canEditGuests) { showToast("Vai của bạn chỉ xem hồ sơ khách — sửa cần quyền guests.edit.", "error"); return null; }
    const existing = profileIds[g.key];
    if (existing) return existing;
    const { data, error } = await supabase.from("guest_profiles").upsert(
      { id: `gp-${Date.now()}`, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, key: g.key, name: g.name, phone_digits: normPhone(g.phone), tags: tagsMap[g.key] ?? [] },
      { onConflict: "hotel_id,key" },
    ).select("id").single();
    if (error || !data) { showToast("Không tạo được hồ sơ khách: " + (error?.message ?? ""), "error"); return null; }
    setProfileIds((prev) => ({ ...prev, [g.key]: data.id }));
    return data.id;
  }
  async function addNote(g: Guest) {
    if (!canEditGuests) { showToast("Vai của bạn chỉ xem hồ sơ khách — sửa cần quyền guests.edit.", "error"); return; }
    const text = (noteDraft[g.key] ?? "").trim();
    if (!text) return;
    setSavingNote(g.key);
    const pid = await ensureProfile(g);
    if (!pid) { setSavingNote(null); return; }
    const noteId = `gn-${Date.now()}`;
    const { error } = await supabase.from("guest_notes").insert(
      { id: noteId, hotel_id: HOTEL_ID, account_id: ACCOUNT_ID, guest_profile_id: pid, note: text },
    );
    setSavingNote(null);
    if (error) { showToast("Lưu ghi chú không thành công: " + error.message, "error"); return; }
    setNotesMap((prev) => ({ ...prev, [g.key]: [{ id: noteId, note: text, archived: false, createdAt: new Date().toISOString() }, ...(prev[g.key] ?? [])] }));
    setNoteDraft((prev) => ({ ...prev, [g.key]: "" }));
    showToast(`Đã thêm ghi chú cho ${g.name}.`);
  }
  async function archiveNote(g: Guest, noteId: string, archived: boolean) {
    if (!canEditGuests) { showToast("Vai của bạn chỉ xem hồ sơ khách — sửa cần quyền guests.edit.", "error"); return; }
    const { error } = await supabase.from("guest_notes").update({ archived }).eq("id", noteId);
    if (error) { showToast("Không lưu được: " + error.message, "error"); return; }
    setNotesMap((prev) => ({ ...prev, [g.key]: (prev[g.key] ?? []).map((n) => n.id === noteId ? { ...n, archived } : n) }));
  }

  function exportGuestsCsv() {
    if (!canExportGuests) { showToast("Xuất dữ liệu khách cần quyền Quản lý tòa/Admin (guests.export).", "error"); return; }
    const esc = (v: string) => '"' + v.split('"').join('""') + '"';
    const lines = filtered.map((g) => [esc(g.name), esc(g.phone), esc(g.email), g.stays, g.nights, g.spent, g.lastCheckOut].join(","));
    const blob = new Blob(["\ufeff" + ["Tên,Số điện thoại,Email,Số lần ở,Tổng đêm,Tổng tiền,Lần ở gần nhất", ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = "khach-hang.csv"; a.click(); URL.revokeObjectURL(url);
  }

  if (!perms.loading && !perms.can("guests.view")) {
    return (<div><h1 className="text-xl font-bold text-ink">Khách hàng</h1><p className="mt-4 rounded-lg bg-warning-soft px-4 py-3 text-sm">Vai của bạn không có quyền xem hồ sơ khách.</p></div>);
  }
  if (error) {
    return (
      <div>
        <h1 className="text-xl font-bold text-ink">Khách hàng</h1>
        <div className="cb-card mt-5 border-danger p-4 text-sm text-danger">
          Không đọc được dữ liệu từ Supabase: {error}
        </div>
      </div>
    );
  }

  if (bookings === null) {
    return (
      <div>
        <h1 className="text-xl font-bold text-ink">Khách hàng</h1>
        <p className="mt-5 text-sm text-muted">Đang tải dữ liệu từ Supabase...</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Khách hàng</h1>
          <p className="text-sm text-muted">Gom từ các đơn đặt phòng — cùng tên + số điện thoại tính là 1 khách. {guests.length} khách · {totalStays} lượt ở.</p>
        </div>
        <button type="button" onClick={exportGuestsCsv} disabled={!canExportGuests} title={canExportGuests ? "Xuất danh sách khách đang lọc" : "Cần quyền guests.export"} className="cb-btn-ghost px-3 py-2 text-sm disabled:opacity-40">Xuất CSV</button>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm theo tên hoặc số điện thoại..."
          className="w-72 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary"
        />
      </div>

      {filtered.length === 0 ? (
        <p className="mt-5 text-sm text-muted">{guests.length === 0 ? "Chưa có khách nào (chưa có đơn đặt phòng)." : "Không tìm thấy khách nào khớp."}</p>
      ) : (
        <div className="cb-card mt-4 p-4">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm text-ink">
              <thead className="bg-primary-soft">
                <tr>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Khách</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Nhãn</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Số điện thoại</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Email</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Số lần ở</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Tổng đêm</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Tổng tiền</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Lần ở gần nhất</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold text-muted">Kênh gần nhất</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((g) => {
                  const allNotes = notesMap[g.key] ?? [];
                  const activeNotes = allNotes.filter((n) => !n.archived);
                  const archivedNotes = allNotes.filter((n) => n.archived);
                  return (
                  <Fragment key={g.key}>
                    <tr className="cursor-pointer border-t border-[var(--nui-bg)] hover:bg-[var(--nui-bg)]" onClick={() => setOpenKey(openKey === g.key ? null : g.key)}>
                      <td className="px-3 py-3 font-medium">{openKey === g.key ? "▾" : "▸"} {g.name}{activeNotes.length > 0 && (<span className="ml-1 text-xs font-normal text-muted">· {activeNotes.length} ghi chú</span>)}</td>
                      <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                        <span className="flex flex-wrap items-center gap-1">
                          <GuestTagChips tags={tagsMap[g.key] ?? []} onRemove={canEditGuests ? (t) => removeTag(g, t) : undefined} />
                          <input
                            value={tagDraft[g.key] ?? ""}
                            onChange={(e) => setTagDraft((prev) => ({ ...prev, [g.key]: e.target.value }))}
                            onKeyDown={(e) => { if (e.key === "Enter") addTag(g); }}
                            disabled={!canEditGuests || (savingTag === g.key)}
                            placeholder="+ Thêm nhãn"
                            className="w-24 rounded-full border border-line bg-surface px-2 py-0.5 text-xs outline-none focus:border-primary"
                          />
                        </span>
                      </td>
                      <td className="px-3 py-3">{g.phone || "—"}</td>
                      <td className="px-3 py-3">{g.email || "—"}</td>
                      <td className="px-3 py-3">{g.stays}</td>
                      <td className="px-3 py-3">{g.nights}</td>
                      <td className="px-3 py-3 font-semibold">{fmt(g.spent, currency)}</td>
                      <td className="px-3 py-3">{g.lastCheckOut ? fmtDate(g.lastCheckOut) : "—"}</td>
                      <td className="px-3 py-3">{g.lastChannel ? getChannelName(g.lastChannel) : "—"}</td>
                    </tr>
                    {openKey === g.key && (
                      <tr key={`${g.key}-detail`} className="border-t border-[var(--nui-bg)] bg-[var(--nui-bg)]">
                        <td colSpan={8} className="px-3 py-3">
                          <div className="text-xs font-semibold text-muted">LỊCH SỬ Ở ({g.bookings.length} đơn)</div>
                          <div className="mt-2 space-y-1">
                            {g.bookings.map((b) => (
                              <div key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                                <span className="font-medium">{fmtDate(b.check_in)} – {fmtDate(b.check_out)}</span>
                                <span className="text-muted">{typeNames[b.room_type_id] ?? b.room_type_id}</span>
                                <span className="text-muted">{getChannelName(b.channel_code)}</span>
                                <span className="text-muted">{STATUS_LABELS[b.status as keyof typeof STATUS_LABELS] ?? b.status}</span>
                                <span className="font-semibold">{fmt(b.total_amount ?? 0, currency)}</span>
                                {(b.total_amount ?? 0) - (b.paid_amount ?? 0) > 0 && (
                                  <span className="text-danger">còn nợ {fmt((b.total_amount ?? 0) - (b.paid_amount ?? 0), currency)}</span>
                                )}
                                <Link href={`/${HOTEL_ID}/reservations/${b.id}`} className="font-medium text-primary hover:underline">Xem đơn →</Link>
                              </div>
                            ))}
                          </div>
                          <div className="mt-3 border-t border-[var(--nui-bg)] pt-3">
                            <div className="text-xs font-semibold text-muted">GHI CHÚ ({activeNotes.length})</div>
                            {activeNotes.length === 0 ? (
                              <p className="mt-1 text-sm text-muted">Chưa có ghi chú nào.</p>
                            ) : (
                              <div className="mt-2 space-y-1">
                                {activeNotes.map((n) => (
                                  <div key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                                    <span className="text-muted">{fmtDate(n.createdAt.slice(0, 10))}</span>
                                    <span className="flex-1">{n.note}</span>
                                    <button disabled={!canEditGuests} onClick={() => archiveNote(g, n.id, true)} className="text-xs text-muted hover:underline">Lưu trữ</button>
                                  </div>
                                ))}
                              </div>
                            )}
                            {archivedNotes.length > 0 && (
                              <>
                                <button onClick={() => setShowArchived((prev) => ({ ...prev, [g.key]: !prev[g.key] }))} className="mt-2 text-xs font-medium text-primary hover:underline">
                                  {showArchived[g.key] ? "Ẩn ghi chú đã lưu trữ" : `Xem ghi chú đã lưu trữ (${archivedNotes.length})`}
                                </button>
                                {showArchived[g.key] && (
                                  <div className="mt-2 space-y-1">
                                    {archivedNotes.map((n) => (
                                      <div key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                                        <span>{fmtDate(n.createdAt.slice(0, 10))}</span>
                                        <span className="flex-1 line-through">{n.note}</span>
                                        <button disabled={!canEditGuests} onClick={() => archiveNote(g, n.id, false)} className="text-xs hover:underline">Khôi phục</button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </>
                            )}
                            <div className="mt-2 flex gap-2">
                              <input
                                value={noteDraft[g.key] ?? ""}
                                onChange={(e) => setNoteDraft((prev) => ({ ...prev, [g.key]: e.target.value }))}
                                onKeyDown={(e) => { if (e.key === "Enter") addNote(g); }}
                                disabled={!canEditGuests || (savingNote === g.key)}
                                placeholder="Thêm ghi chú cho khách này... (vd dị ứng đậu phộng, thích tầng cao)"
                                className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-primary"
                              />
                              <button onClick={() => addNote(g)} disabled={!canEditGuests || (savingNote === g.key)} className="cb-btn-primary px-3 py-1.5 text-sm">Thêm</button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default function GuestsPage() {
  return (
    <Suspense>
      <GuestsPageInner />
    </Suspense>
  );
}
