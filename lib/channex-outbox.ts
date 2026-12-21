// CHANCERT3-20261221 — lay het hang doi theo trang, 1 lenh restrictions bat ke so gia tri; dedupe chuan hoa.
// CHANCERT2-20261221 — cua gom xac dinh: yen 8s tu lan luu CUOI + cho tinh xong, khong tach lenh.
// CHANCERT1-20261221 — cho yen 8 giay gom nhieu lan luu thanh 1 lenh; luu ma task tung luot.
// VERCELFIX3-20261221 — cap lib Channex dong bo pham vi goi/loai phong cho bulk/RatesCalendar.
// CHANPART2-20261219 — delta dung pham vi, gom 1 luot/7 giay/toa, 429 cho retry_after.
// MVP1A-20261218 — trinh duyet nhan viec (claim sending) truoc khi gui de khong gui trung voi cron may chu.
// ============================================================
// CHANNEX OUTBOX — lib/channex-outbox.ts
// Hang doi dong bo: moi thay doi trong PMS duoc tinh lai thanh
// gia tri Channex va ghi vao bang channex_outbox (trang thai
// pending). Bo gui nen (ChannexOutbox) dinh ky lay cac muc
// pending gui len Channex qua /api/channex/sync; gui xong danh
// dau sent, loi thi cong attempts va thu lai sau (toi da 5 lan).
// ============================================================

import { supabase } from "@/lib/supabase";
import { currentHotelId } from "@/lib/current-hotel";
import {
  addDaysStr,
  computeChannexValues,
  isoDay,
  type AvailabilityValue,
  type RestrictionValue,
  type ChannexScope,
} from "@/lib/channex-compute";

const ACCOUNT_ID = "11111111-1111-1111-1111-111111111111";
const MAX_ATTEMPTS = 5;

async function enqueueValues(
  availability: AvailabilityValue[],
  restrictions: RestrictionValue[],
  hotelId: string
) {
  const rows = [
    ...availability.map((v) => ({
      hotel_id: hotelId,
      account_id: ACCOUNT_ID,
      kind: "availability",
      dedupe_key: `availability|${v.room_type_id}|${v.date}`,
      payload: v as unknown as Record<string, unknown>,
    })),
    ...restrictions.map((v) => ({
      hotel_id: hotelId,
      account_id: ACCOUNT_ID,
      kind: "restrictions",
      dedupe_key: `restrictions|${v.rate_plan_id}|${v.date}`,
      payload: v as unknown as Record<string, unknown>,
    })),
  ];
  if (rows.length === 0) return;
  // CHANCERT2: bo gia tri giong het lan da gui gan nhat (bang chung delta sach).
  try {
    const canon = (v: unknown): string => {
      if (v === null || v === undefined) return "null";
      if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
      if (typeof v === "object") return "{" + Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => JSON.stringify(k) + ":" + canon(x)).join(",") + "}";
      if (typeof v === "string" && /^\d+(\.\d+)?$/.test(v)) return String(Number(v));
      return JSON.stringify(v);
    };
    const lastSent = new Map<string, string>();
    for (let i = 0; i < rows.length; i += 300) {
      const { data: sentRows, error: sentErr } = await supabase.from("channex_outbox").select("dedupe_key, payload, sent_at")
        .eq("hotel_id", hotelId).eq("status", "sent").in("dedupe_key", rows.slice(i, i + 300).map((r) => r.dedupe_key))
        .order("sent_at", { ascending: false }).limit(3000);
      if (sentErr) throw sentErr;
      for (const r of sentRows ?? []) if (!lastSent.has(r.dedupe_key)) lastSent.set(r.dedupe_key, canon(r.payload));
    }
    const changed = rows.filter((r) => lastSent.get(r.dedupe_key) !== canon(r.payload));
    if (changed.length === 0) { window.dispatchEvent(new Event("channex-outbox")); return; }
    rows.splice(0, rows.length, ...changed);
  } catch { /* khong doc duoc lich su: gui nhu cu */ }
  // Ban choi moi thay the ban choi cu chua gui (cung khoa)
  for (let i = 0; i < rows.length; i += 300) {
    await supabase.from("channex_outbox").delete().eq("hotel_id", hotelId).eq("status", "pending")
      .in("dedupe_key", rows.slice(i, i + 300).map((r) => r.dedupe_key));
  }
  let error: { message: string } | null = null;
  for (let i = 0; i < rows.length && !error; i += 500) {
    const res = await supabase.from("channex_outbox").insert(rows.slice(i, i + 500));
    error = res.error;
  }
  if (error) throw new Error("Ghi hàng đợi Channex lỗi: " + error.message);
  lastEnqueueAt.set(hotelId, Date.now());
  window.dispatchEvent(new Event("channex-outbox"));
}

// Tinh lai + xep hang doi cho cac ngay vua thay doi.
// Goi duoc tu moi diem luu trong PMS: cac ngay duoc GOM lai,
// sau 1,5 giay im lang moi tinh 1 lan (sua hang loat khong
// phai tinh lai tung o).
const lastQueueAt = new Map<string, number>();
const computingByHotel = new Map<string, number>();
const pendingByHotel = new Map<string, { dates: Set<string>; scope?: ChannexScope; full: boolean }>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

// Nhung ngay tinh gia tri Channex that bai (loi DB/mang khi
// tinh): truoc day chi ghi console.warn roi mat luon — chip
// van hien "da dong bo" trong khi Channex chua nhan duoc gi.
// Gio luu lai de chip canh bao va cho thu lai.
export type QueueError = { hotelId: string; dates: string[]; message: string; at: string };
const queueErrors = new Map<string, QueueError>();

export function getChannexQueueErrors(): QueueError[] {
  return [...queueErrors.values()];
}

// Tinh lai cac ngay loi truoc do va xep hang doi. Thanh cong
// thi xoa loi; that bai thi giu nguyen de chip van canh bao.
export async function retryChannexQueue(hotelId: string): Promise<void> {
  const err = queueErrors.get(hotelId);
  if (!err) return;
  const { availability, restrictions } = await computeChannexValues(err.dates, hotelId);
  await enqueueValues(availability, restrictions, hotelId);
  queueErrors.delete(hotelId);
  window.dispatchEvent(new Event("channex-queue-error"));
}

export function queueChannexDates(dates: string[], hotelId: string = currentHotelId(), scope?: ChannexScope) {
  const today = isoDay(new Date());
  let added = false;
  for (const d of dates) {
    if (d >= today) {
      if (!pendingByHotel.has(hotelId)) pendingByHotel.set(hotelId, { dates: new Set(), full: false });
      pendingByHotel.get(hotelId)!.dates.add(d);
      added = true;
    }
  }
  if (added) {
    const job = pendingByHotel.get(hotelId)!;
    if (!scope) job.full = true;
    else if (!job.full) {
      job.scope = {
        ratePlanIds: [...new Set([...(job.scope?.ratePlanIds ?? []), ...(scope.ratePlanIds ?? [])])],
        roomTypeIds: [...new Set([...(job.scope?.roomTypeIds ?? []), ...(scope.roomTypeIds ?? [])])],
      };
      if (!job.scope.ratePlanIds?.length) delete job.scope.ratePlanIds;
      if (!job.scope.roomTypeIds?.length) delete job.scope.roomTypeIds;
    }
  }
  // Bao chip dong bo ngay co thay doi moi (truoc ca 1,5 giay cho
  // gom ngay): chip chuyen sang "dang cho gui" thay vi van hien
  // "da dong bo" cua lan dong bo truoc.
  if (added) { lastQueueAt.set(hotelId, Date.now()); window.dispatchEvent(new Event("channex-pending")); }
  if (!added) return;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const jobs = [...pendingByHotel.entries()];
    pendingByHotel.clear();
    void (async () => {
      for (const [hid, job] of jobs) {
        const set = job.dates;
        computingByHotel.set(hid, (computingByHotel.get(hid) ?? 0) + 1);
        try {
          const { availability, restrictions } = await computeChannexValues([...set], hid, undefined, job.full ? undefined : job.scope);
          await enqueueValues(availability, restrictions, hid);
        } catch (e) {
          // Giu lai ngay loi de chip dong bo canh bao + cho thu
          // lai — truoc day chi ghi console roi mat luon.
          const msg = e instanceof Error ? e.message : "Lỗi tính giá trị Channex";
          queueErrors.set(hid, { hotelId: hid, dates: [...set], message: msg, at: new Date().toISOString() });
          window.dispatchEvent(new Event("channex-queue-error"));
          console.warn("Channex queue:", e);
        } finally {
          computingByHotel.set(hid, Math.max(0, (computingByHotel.get(hid) ?? 1) - 1));
          window.dispatchEvent(new Event("channex-outbox"));
        }
      }
    })();
  }, 1500);
}

export type DrainResult = { sent: number; pending: number; failed: number; channels: string[]; error?: string };

// CHANQUEUE1-20261214 — Gui toi da 1500 muc pending moi luot.
// Ban cu chi gui 300 muc/phut: hang doi 18.000 muc can hon 60
// phut moi het, thay doi moi phai xep sau ca dong cu. Route
// /api/channex/sync da chia 2000 gia tri/lan goi Channex nen
// 1500 muc van chi la 1 lan goi ton + 1 lan goi han che, duoi
// gioi han 10 lan/phut cua Channex.
// CHANPART1: Channex gioi han 10 lan/phut/property. Sua nhanh 25 lan ma gui
// ngay tung lan thi cham 429; gom cac thay doi trong 7 giay thanh 1 luot
// (ton + han che = 2 lan goi) nen toi da ~8 luot/phut, duoi gioi han.
const lastDrainAt = new Map<string, number>();
const lastEnqueueAt = new Map<string, number>();
// CHANCERT1: nhieu lan luu sat nhau (doi kenh, doi loai han che o bulk)
// gom thanh 1 lenh restrictions duy nhat: chi gui khi hang doi da yen
// 8 giay. Don/gia van toi Channex trong ~10 giay, duoi gioi han toc do.
const COALESCE_QUIET_MS = 8000;
const drainTimers = new Map<string, ReturnType<typeof setTimeout>>();
const DRAIN_MIN_INTERVAL_MS = 7000;

export async function drainChannexOutbox(hotelId: string, propertyId: string): Promise<DrainResult> {
  const lastActivity = Math.max(lastEnqueueAt.get(hotelId) ?? 0, lastQueueAt.get(hotelId) ?? 0);
  const quietFor = Date.now() - lastActivity;
  const busy = pendingByHotel.has(hotelId) || (computingByHotel.get(hotelId) ?? 0) > 0;
  if (busy || quietFor < COALESCE_QUIET_MS) {
    const wait = busy ? 1000 : COALESCE_QUIET_MS - quietFor;
    const old = drainTimers.get(hotelId); if (old) clearTimeout(old);
    drainTimers.set(hotelId, setTimeout(() => {
      drainTimers.delete(hotelId);
      window.dispatchEvent(new Event("channex-outbox"));
    }, wait));
    return { sent: 0, pending: await countPendingOutbox(hotelId).catch(() => 0), failed: 0, channels: [] };
  }
  const since = Date.now() - (lastDrainAt.get(hotelId) ?? 0);
  if (since < DRAIN_MIN_INTERVAL_MS) {
    if (!drainTimers.has(hotelId)) {
      drainTimers.set(hotelId, setTimeout(() => {
        drainTimers.delete(hotelId);
        window.dispatchEvent(new Event("channex-outbox"));
      }, DRAIN_MIN_INTERVAL_MS - since));
    }
    return { sent: 0, pending: await countPendingOutbox(hotelId).catch(() => 0), failed: 0, channels: [] };
  }
  lastDrainAt.set(hotelId, Date.now());
  // MVP1A: may chu dang gui do thi cho luot sau, tranh gui trung / gia cu de gia moi.
  const { count: freshSending } = await supabase
    .from("channex_outbox")
    .select("id", { count: "exact", head: true })
    .eq("hotel_id", hotelId)
    .eq("status", "sending")
    .gte("locked_at", new Date(Date.now() - 2 * 60_000).toISOString());
  if ((freshSending ?? 0) > 0) return { sent: 0, pending: freshSending ?? 0, failed: 0, channels: [] };
  const nowIso = new Date().toISOString();
  // CHANCERT3: lay HET muc den han theo trang 1000 — tran 1500 cu cat
  // bai nua nam (214 ngay x 8 goi = 1712) thanh 2 lenh.
  const rows0: { id: string; kind: string; payload: Record<string, unknown>; attempts: number }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data: page, error } = await supabase
      .from("channex_outbox").select("id, kind, payload, attempts")
      .eq("hotel_id", hotelId).eq("status", "pending")
      .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`)
      .order("created_at", { ascending: true }).order("id", { ascending: true })
      .range(from, from + 999);
    const got = error
      ? (await supabase.from("channex_outbox").select("id, kind, payload, attempts")
          .eq("hotel_id", hotelId).eq("status", "pending")
          .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, from + 999)).data
      : page;
    if (!got?.length) break;
    rows0.push(...(got as typeof rows0));
    if (got.length < 1000) break;
  }
  if (!rows0 || rows0.length === 0) return { sent: 0, pending: 0, failed: 0, channels: [] };
  const dueList = rows0;
  // Nhan viec tung muc; chua chay SQL 56 (thieu cot locked_at) thi gui nhu cu.
  const claimedIds = new Set<string>();
  let claimFailed = false;
  for (let i = 0; i < dueList.length; i += 300) {
    const { data: claimed, error: claimErr } = await supabase
      .from("channex_outbox")
      .update({ status: "sending", locked_at: nowIso })
      .in("id", dueList.slice(i, i + 300).map((r) => r.id))
      .eq("status", "pending")
      .select("id");
    if (claimErr) { claimFailed = true; break; }
    for (const c of claimed ?? []) claimedIds.add(c.id as string);
  }
  const rows = claimFailed ? dueList : dueList.filter((r) => claimedIds.has(r.id));
  if (rows.length === 0) return { sent: 0, pending: dueList.length, failed: 0, channels: [] };

  // CHANPART1: cung 1 o sua nhieu lan chi gui gia tri MOI NHAT 1 lan.
  const latestByKey = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const p = r.payload as { room_type_id?: string; rate_plan_id?: string; date?: string };
    latestByKey.set(`${r.kind}|${p.room_type_id ?? p.rate_plan_id ?? ""}|${p.date ?? ""}`, r);
  }
  const deduped = [...latestByKey.values()];
  const availability = deduped.filter((r) => r.kind === "availability").map((r) => r.payload);
  const restrictions = deduped.filter((r) => r.kind === "restrictions").map((r) => r.payload);

  const res = await fetch("/api/channex/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ propertyId, availability, restrictions }),
  });
  const data = await res.json().catch(() => null);

  // CHANFIX26: route tra ket qua rieng tung loai (ton / han che).
  // Loai nao gui xong thi danh dau sent ngay; chi loai loi moi
  // cong attempts — truoc day 1 loai loi thi ca lo deu bi danh
  // that bai (gui lai vo hai nhung so lan thu tang oan).
  // Khong co truong rieng (route cu / loi khong doc duoc) thi
  // coi nhu ca 2 loai deu loi — giong hanh vi cu.
  const avErr = (data?.availabilityError as string | undefined) ?? undefined;
  const reErr = (data?.restrictionsError as string | undefined) ?? undefined;
  const avFailed = avErr ? true : reErr ? false : !data?.ok;
  const reFailed = reErr ? true : avErr ? false : !data?.ok;
  const errMsg = (data?.error as string | undefined) ?? `Channex sync HTTP ${res.status}`;
  const kindErr = (r: (typeof rows)[number]) =>
    r.kind === "availability" ? avErr ?? errMsg : reErr ?? errMsg;
  // CHANCERT1: luu ma task tung luot gui de dien form chung nhan + bang chung gioi han toc do.
  try {
    const runRows = (["availability", "restrictions"] as const)
      .filter((k) => rows.some((r) => r.kind === k))
      .map((k) => ({
        hotel_id: hotelId, account_id: ACCOUNT_ID, kind: k,
        task_ids: (k === "availability" ? data?.availabilityTaskIds : data?.restrictionsTaskIds) ?? [],
        values_count: (k === "availability" ? data?.availabilityValues : data?.restrictionsValues) ?? rows.filter((r) => r.kind === k).length,
        api_calls: (k === "availability" ? data?.availabilityCalls : data?.restrictionsCalls) ?? 0,
        status: (k === "availability" ? avFailed : reFailed) ? (data?.retryAfterSec ? "rate_limited" : "failed") : "sent",
        error: (k === "availability" ? avErr : reErr) ?? null,
        retry_after_sec: data?.retryAfterSec ?? null,
      }));
    if (runRows.length) await supabase.from("channex_sync_runs").insert(runRows);
  } catch { /* chua chay SQL 63: khong chan dong bo */ }
  const sentRows = rows.filter((r) => (r.kind === "availability" ? !avFailed : !reFailed));
  const failedRows = rows.filter((r) => (r.kind === "availability" ? avFailed : reFailed));

  // Danh dau da gui theo lo 300 id: gui 1500 id trong 1 lenh
  // .in(...) lam URL qua dai, PostgREST co the tu choi.
  for (let i = 0; i < sentRows.length; i += 300) {
    await supabase
      .from("channex_outbox")
      .update({ status: "sent", sent_at: new Date().toISOString(), last_error: null, locked_at: null, next_attempt_at: null })
      .in("id", sentRows.slice(i, i + 300).map((r) => r.id));
  }
  // CHANSYNC19: kenh nao vua nhan du lieu — de trang Kenh ban hien
  // gio dong bo rieng tung kenh. Restrictions mang channex_id cua goi
  // gia (khong phai id PMS) nen doi qua bang rate_plans; ton phong
  // (availability) thi chung cho moi kenh nen co hang ton la tinh
  // cho tat ca kenh da ket noi. Chi tinh cho phan DA GUI.
  const touched = new Set<string>();
  if (sentRows.length > 0) {
    const { data: planRows } = await supabase
      .from("rate_plans")
      .select("channex_id, channel_code")
      .eq("hotel_id", hotelId)
      .not("channex_id", "is", null);
    const channexToChannel = new Map<string, string>();
    for (const p of planRows ?? []) {
      if (p.channex_id && p.channel_code) channexToChannel.set(p.channex_id, p.channel_code);
    }
    for (const r of sentRows) {
      if (r.kind !== "restrictions") continue;
      const code = channexToChannel.get(
        (r.payload as { rate_plan_id?: string }).rate_plan_id ?? ""
      );
      if (code) touched.add(code);
    }
    if (sentRows.some((r) => r.kind === "availability")) {
      for (const code of channexToChannel.values()) touched.add(code);
    }
  }
  let failed = 0;
  let pending = 0;
  // Gom muc loi theo (loai, so lan da thu) roi cap nhat theo lo
  // 300 id — ban cu cap nhat tung dong, lo 1500 muc loi se thanh
  // 1500 lenh ghi rieng.
  const failedGroups = new Map<string, typeof failedRows>();
  for (const r of failedRows) {
    const key = `${r.kind}|${r.attempts ?? 0}`;
    if (!failedGroups.has(key)) failedGroups.set(key, []);
    failedGroups.get(key)!.push(r);
  }
  // CHANPART1: 429 khong phai loi du lieu — cho dung retry_after, khong cong attempts.
  const retryAfterSec = Number(data?.retryAfterSec ?? "");
  const isRateLimited = Number.isFinite(retryAfterSec) && retryAfterSec > 0;
  for (const group of failedGroups.values()) {
    const attempts = isRateLimited ? (group[0].attempts ?? 0) : (group[0].attempts ?? 0) + 1;
    const giveUp = !isRateLimited && attempts >= MAX_ATTEMPTS;
    if (giveUp) failed += group.length;
    else pending += group.length;
    for (let i = 0; i < group.length; i += 300) {
      await supabase
        .from("channex_outbox")
        .update({
          attempts,
          last_error: kindErr(group[0]),
          status: giveUp ? "failed" : "pending",
          locked_at: null,
          next_attempt_at: giveUp ? null : new Date(Date.now() + (isRateLimited ? Math.min(retryAfterSec, 900) * 1000 : Math.min(60, 2 ** Math.max(0, attempts - 1)) * 60_000)).toISOString(),
        })
        .in("id", group.slice(i, i + 300).map((r) => r.id));
    }
  }
  return {
    sent: sentRows.length,
    pending,
    failed,
    channels: [...touched],
    error: failedRows.length > 0 ? errMsg : undefined,
  };
}

// Cac kenh OTA da ket noi (co goi gia mang channex_id) cua 1 khach san.
// Ghi dau thoi gian dong bo theo tung kenh (CHANSYNC19): ban do
// last_sync_by_channel trong channel_connections.settings. Ghi ca
// last_sync_at chung de du lieu cu van doc duoc.
export async function connectedChannelCodes(hotelId: string): Promise<string[]> {
  const { data } = await supabase
    .from("rate_plans")
    .select("channel_code")
    .eq("hotel_id", hotelId)
    .not("channex_id", "is", null);
  return [...new Set((data ?? []).map((p) => p.channel_code).filter((c): c is string => !!c))];
}

export async function stampSyncTimes(hotelId: string, channelCodes: string[]) {
  if (channelCodes.length === 0) return;
  try {
    const { data } = await supabase
      .from("channel_connections")
      .select("settings")
      .eq("hotel_id", hotelId)
      .eq("provider", "channex")
      .maybeSingle();
    const settings = (data?.settings ?? {}) as Record<string, unknown>;
    const prev = (settings.last_sync_by_channel ?? {}) as Record<string, string>;
    const now = new Date().toISOString();
    const next = { ...prev };
    for (const code of channelCodes) next[code] = now;
    await patchChannelSettings(hotelId, { last_sync_at: now, last_sync_by_channel: next });
  } catch {
    // bo qua — chi la thong tin phu
  }
}

export async function countPendingOutbox(hotelId: string): Promise<number> {
  // Dem ca muc dang gui (sending) de chip khong bao "da dong bo" som.
  const { count } = await supabase
    .from("channex_outbox")
    .select("id", { count: "exact", head: true })
    .eq("hotel_id", hotelId)
    .in("status", ["pending", "sending"]);
  return count ?? 0;
}

// Cac dem cua 1 luot o: check_in .. truoc check_out.
export function stayDates(checkIn: string, checkOut: string): string[] {
  const out: string[] = [];
  for (let d = checkIn; d < checkOut && out.length < 370; d = addDaysStr(d, 1))
    out.push(d);
  return out;
}

// Moi ngay trong khoang from..to (gom ca ngay cuoi) — cho cac
// khoang chan phong / dong ban.
export function rangeDates(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 370; d = addDaysStr(d, 1)) out.push(d);
  return out;
}

// Ghi them vao channel_connections.settings (jsonb) ma khong xoa
// cac khoa khac — dung de luu dau thoi gian dong bo gan nhat
// (last_sync_at) va hoa hong tung kenh (commissions) cho trang
// Kênh bán đọc. Chi la thong tin phu: loi thi bo qua, khong
// bao nguoi dung.
export async function patchChannelSettings(hotelId: string, patch: Record<string, unknown>) {
  try {
    const { data } = await supabase
      .from("channel_connections")
      .select("settings")
      .eq("hotel_id", hotelId)
      .eq("provider", "channex")
      .maybeSingle();
    if (!data) return;
    await supabase
      .from("channel_connections")
      .update({ settings: { ...((data.settings ?? {}) as Record<string, unknown>), ...patch } })
      .eq("hotel_id", hotelId)
      .eq("provider", "channex");
  } catch {
    // bo qua
  }
}
