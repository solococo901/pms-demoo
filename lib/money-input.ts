// NOMINUS4-20261217 — o tien/gia/phi/so luong khong am, theo Cloudbeds:
// nhap so duong, he thong tu ghi dong hoan/dieu chinh am. Thu go/dan/keo
// dau tru thi o thanh khong hop le (vien do) va khoa luu cho toi khi xoa
// trong o — khong bien "-100" thanh "+100" luu duoc, dau tru khong hien.
// % markup kenh am va toa do la truong hop rieng, khong dung helper nay.
import { useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { currencyDecimals } from "@/lib/money"; // CURR3-20261218

export const NEGATIVE_MONEY_ERROR = "Không nhập được dấu trừ — xoá trống ô rồi nhập số dương.";

const MINUS_RE = /[-\u2212]/;
let minusSeq = 0;

function idOf(el: HTMLInputElement): string {
  if (!el.dataset.minusId) el.dataset.minusId = `m${++minusSeq}`;
  return el.dataset.minusId;
}

// Trang thai "da thu nhap dau tru" theo tung o nhap: con bat thi form
// khoa nut luu (minusAttempt), xoa trong dung o do thi tat.
export function useMinusAttempt() {
  const [bad, setBad] = useState<ReadonlySet<string>>(new Set());
  const mark = (el: HTMLInputElement) => {
    el.dataset.minusAttempt = "1";
    delete el.dataset.minusCleared;
    el.setAttribute("aria-invalid", "true");
    el.style.borderColor = "#e5484d";
    const id = idOf(el);
    setBad((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  };
  const unmark = (el: HTMLInputElement) => {
    delete el.dataset.minusAttempt;
    delete el.dataset.minusCleared;
    el.removeAttribute("aria-invalid");
    el.style.borderColor = "";
    const id = idOf(el);
    setBad((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };
  // NOMINUS4-20261217: chi mo khoa khi da xoa trong o (ke ca Backspace o o
  // da trong) roi nhap lai so duong. Boi den toan bo o roi go "-2" KHONG
  // mo khoa: dau tru bi chan, so 2 sau do van la phan cua so am dinh nhap,
  // khong duoc bien thanh "+2" luu duoc. Muon sua: xoa trong o truoc.
  const reentry = (el: HTMLInputElement) => {
    if (el.dataset.minusAttempt && el.dataset.minusCleared) unmark(el);
  };
  return {
    minusAttempt: bad.size > 0,
    reset: () => setBad(new Set()),
    keyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      const el = e.currentTarget;
      if (e.key === "-" || e.key === "\u2212" || e.code === "Minus" || e.code === "NumpadSubtract") {
        e.preventDefault();
        mark(el);
        return;
      }
      if (!el.dataset.minusAttempt) return;
      if ((e.key === "Backspace" || e.key === "Delete") && el.value === "") el.dataset.minusCleared = "1";
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) reentry(el);
    },
    beforeInput: (e: FormEvent<HTMLInputElement>) => {
      const data = (e.nativeEvent as InputEvent).data;
      if (data && MINUS_RE.test(data)) {
        e.preventDefault();
        mark(e.currentTarget);
      } else if (data) reentry(e.currentTarget);
    },
    paste: (e: ClipboardEvent<HTMLInputElement>) => {
      if (MINUS_RE.test(e.clipboardData.getData("text"))) {
        e.preventDefault();
        mark(e.currentTarget);
      } else reentry(e.currentTarget);
    },
    drop: (e: DragEvent<HTMLInputElement>) => {
      if (MINUS_RE.test(e.dataTransfer.getData("text"))) {
        e.preventDefault();
        mark(e.currentTarget);
      } else reentry(e.currentTarget);
    },
    input: (e: FormEvent<HTMLInputElement>) => {
      const el = e.currentTarget;
      if (el.value === "" || el.dataset.minusCleared) unmark(el);
    },
  };
}

export function unsignedIntegerText(raw: string): string {
  return raw.replace(/\D/g, "");
}

export function unsignedDecimalText(raw: string): string {
  const cleaned = raw.replace(/[^\d.,]/g, "").replace(/,/g, ".");
  const firstDot = cleaned.indexOf(".");
  return firstDot === -1 ? cleaned : cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, "");
}

export function parseUnsignedMoney(raw: string | number): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  const text = unsignedDecimalText(raw);
  if (text === "") return 0;
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
}

// Van giu de chan gia tri am nap tu database cu (o nhap moi khong tao duoc nua).
export function isNegativeMoneyText(raw: string | number | null | undefined): boolean {
  if (typeof raw === "number") return raw < 0;
  return typeof raw === "string" && /^\s*[-\u2212]/.test(raw);
}

// CURR3-20261218 — nhap tien theo so le cua tien te: VND/JPY/KRW nguyen,
// USD thap phan (456.23 hoac 456,23). Khong bien 456.23 thanh 45623.
export function moneyInputText(raw: string, currency?: string | null): string {
  const decimals = currencyDecimals(currency);
  if (decimals === 0) {
    const m = raw.trim().match(/^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{1,2})?$/);
    return m ? m[1].replace(/[.,]/g, "") : raw.replace(/\D/g, "");
  }
  let t = raw.replace(/[^\d.,]/g, "");
  const lastDot = t.lastIndexOf("."), lastComma = t.lastIndexOf(",");
  const dec = Math.max(lastDot, lastComma);
  if (dec >= 0 && t.length - dec - 1 <= decimals && t.length - dec - 1 !== 3) {
    t = t.slice(0, dec).replace(/[.,]/g, "") + "." + t.slice(dec + 1).replace(/[.,]/g, "").slice(0, decimals);
  } else t = t.replace(/[.,]/g, "");
  return t;
}
export function parseMoneyInput(raw: string | number, currency?: string | null): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  const t = moneyInputText(raw, currency);
  const n = t === "" || t === "." ? 0 : Number(t);
  return Number.isFinite(n) ? n : 0;
}
export function formatMoneyInput(raw: string, currency?: string | null): string {
  if (raw === "") return "";
  if (currencyDecimals(currency) === 0) return Number(raw || 0).toLocaleString("vi-VN");
  const [int, dec] = raw.split(".");
  const grouped = Number(int || 0).toLocaleString("en-US");
  return dec === undefined ? grouped : `${grouped}.${dec}`;
}
