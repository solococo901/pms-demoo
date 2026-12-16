// FOLIOFIX4-20261216 — phan bo hoa don chinh xac tung dong, bo Cong no.
// CASE38FIX4-20261215 — tach con thieu hoa don kenh/quay.
// CASE37FIX2-20261215 — dong bo da thanh toan hoa don theo tien thu cua folio.
// Chua co tien phan bo thi hoa don tung phan giu danh dau tay A3.
import type { FolioItem, Invoice, InvoiceLine } from "@/lib/mock-data";

export const INVOICE_PAYMENT_SYNC_MARKER = "__invoice_payment_sync__";
const EPS = 0;

export type InvoicePaymentState = {
  invoiceId: string;
  folioId: string;
  allocatedPaid: number;
  status: "open" | "paid";
  autoAllocated: boolean;
};

export function invoiceHasPaymentSyncMarker(invoice: Invoice): boolean {
  return invoice.lines.some((line) => line.type === INVOICE_PAYMENT_SYNC_MARKER);
}

export function invoiceLinesWithPaymentSyncMarker(
  invoice: Invoice,
  folioId: string,
  folioName: string,
  enabled: boolean,
): InvoiceLine[] {
  const lines = invoice.lines.filter((line) => line.type !== INVOICE_PAYMENT_SYNC_MARKER);
  if (!enabled) return lines;
  return [...lines, {
    folioItemId: null,
    folioId,
    folioName,
    serviceDate: invoice.createdAt ? invoice.createdAt.slice(0, 10) : "1970-01-01",
    name: "Đồng bộ thanh toán Folio",
    room: "",
    type: INVOICE_PAYMENT_SYNC_MARKER,
    notes: "",
    quantity: 1,
    debit: 0,
    credit: 0,
  }];
}

export function invoiceFolioIdOf(
  invoice: Invoice,
  items: FolioItem[],
  firstFolioId: string,
): string {
  const ids = Array.from(new Set(invoice.lines
    .filter((line) => line.type !== INVOICE_PAYMENT_SYNC_MARKER)
    .map((line) => {
      if (line.folioId) return line.folioId;
      const item = line.folioItemId ? items.find((f) => f.id === line.folioItemId) : undefined;
      return item ? (item.folioId ?? firstFolioId) : firstFolioId;
    })));
  return ids.length === 1 ? ids[0] : firstFolioId;
}

export function allocateInvoicePayments(opts: {
  invoices: Invoice[];
  items: FolioItem[];
  folioIds: string[];
  firstFolioId: string;
}): Map<string, InvoicePaymentState> {
  const result = new Map<string, InvoicePaymentState>();
  const live = opts.invoices
    .filter((inv) => inv.kind === "invoice" && inv.status !== "voided")
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));

  for (const folioId of opts.folioIds) {
    const folioInvoices = live.filter((inv) => invoiceFolioIdOf(inv, opts.items, opts.firstFolioId) === folioId);
    if (folioInvoices.length === 0) continue;
    // Thu +, hoan -, dong da huy khong tinh; phan bo hoa don cu truoc.
    let remainingPaid = Math.max(0, opts.items
      .filter((f) => !f.voided && f.method && f.method !== "direct_bill" && (f.folioId ?? opts.firstFolioId) === folioId)
      .reduce((sum, f) => sum + f.amount, 0));
    for (const inv of folioInvoices) {
      const total = Math.max(0, inv.totalAmount);
      const allocatedPaid = Math.min(total, remainingPaid);
      remainingPaid -= allocatedPaid;
      // A3: chua phan bo duoc tien nao va chua tung dong bo thi giu tay.
      // Da tung dong bo thi hoan/huy thu ve 0 van phai keo trang thai xuong.
      const autoAllocated = allocatedPaid > EPS || invoiceHasPaymentSyncMarker(inv);
      result.set(inv.id, {
        invoiceId: inv.id,
        folioId,
        allocatedPaid: autoAllocated ? allocatedPaid : inv.paidAmount,
        status: autoAllocated
          ? (total > 0 && allocatedPaid + EPS >= total ? "paid" : "open")
          : (inv.status === "paid" ? "paid" : "open"),
        autoAllocated,
      });
    }
  }
  return result;
}

export function invoicePaymentLabel(inv: Invoice): string {
  if (inv.status === "voided") return "Đã huỷ";
  if (inv.totalAmount > 0 && inv.paidAmount + EPS >= inv.totalAmount) return "Đã thanh toán";
  if (inv.paidAmount > EPS) return "Thanh toán một phần";
  return "Chưa thanh toán";
}

// CASE38FIX4-20261215: tach con thieu cua RIENG hoa don theo ben tra.
// Phong = kenh, phat sinh/VAT10 = quay; tien thu phan bo hoa don cu truoc.
export type InvoiceChannelDeskSplit = {
  channelGross: number; deskGross: number;
  channelPaid: number; deskPaid: number;
  channelDue: number; deskDue: number;
};
function invoiceGrossSplit(inv: Invoice): { channel: number; desk: number } {
  let channel = 0, desk = 0;
  for (const l of inv.lines) {
    if (l.type === INVOICE_PAYMENT_SYNC_MARKER || l.type === "VAT 8%") continue;
    const net = l.debit - l.credit;
    if (l.type === "Tiền phòng" || l.type === "Doanh thu phòng" || l.type === "Thuế cộng thêm" || l.name.startsWith("Điều chỉnh giảm — Tiền phòng") || l.name.startsWith("Điều chỉnh giảm — Doanh thu phòng") || l.name.startsWith("Điều chỉnh giảm — Phí huỷ") || l.name.startsWith("Điều chỉnh giảm — Phí không đến")) channel += net;
    else desk += net;
  }
  // Dong am/dieu chinh khong lam phan nao am; tong giu dung totalAmount.
  channel = Math.min(Math.max(0, inv.totalAmount), Math.max(0, channel));
  desk = Math.max(0, inv.totalAmount - channel);
  return { channel, desk };
}
export function invoiceChannelDeskSplit(opts: {
  invoice: Invoice; invoices: Invoice[]; items: FolioItem[]; firstFolioId: string;
}): InvoiceChannelDeskSplit {
  const gross = invoiceGrossSplit(opts.invoice);
  const empty = { channelGross: gross.channel, deskGross: gross.desk, channelPaid: 0, deskPaid: 0, channelDue: gross.channel, deskDue: gross.desk };
  if (opts.invoice.kind !== "invoice" || opts.invoice.status === "voided") return { ...empty, channelDue: 0, deskDue: 0 };
  const folioId = invoiceFolioIdOf(opts.invoice, opts.items, opts.firstFolioId);
  const live = opts.invoices.filter((i) => i.kind === "invoice" && i.status !== "voided" && invoiceFolioIdOf(i, opts.items, opts.firstFolioId) === folioId)
    .slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
  const folioItems = opts.items.filter((f) => !f.voided && f.method && f.method !== "direct_bill" && (f.folioId ?? opts.firstFolioId) === folioId);
  let channelPool = Math.max(0, folioItems.filter((f) => f.paymentSource === "channel" || (!f.paymentSource && f.label.startsWith("Kênh trả tiền"))).reduce((a, f) => a + f.amount, 0));
  let deskPool = Math.max(0, folioItems.filter((f) => !(f.paymentSource === "channel" || (!f.paymentSource && f.label.startsWith("Kênh trả tiền")))).reduce((a, f) => a + f.amount, 0));
  for (const inv of live) {
    const g = invoiceGrossSplit(inv);
    const channelPaid = Math.min(g.channel, channelPool);
    const deskPaid = Math.min(g.desk, deskPool);
    channelPool -= channelPaid; deskPool -= deskPaid;
    if (inv.id !== opts.invoice.id) continue;
    // paidAmount co the gom tien kenh Channex khong co dong folio / danh dau
    // tay A3: phan chua ro nguon bu vao phong truoc, roi phat sinh.
    let extra = Math.max(0, Math.min(inv.totalAmount, inv.paidAmount) - channelPaid - deskPaid);
    const addChannel = Math.min(g.channel - channelPaid, extra); extra -= addChannel;
    const addDesk = Math.min(g.desk - deskPaid, extra);
    const cp = channelPaid + addChannel, dp = deskPaid + addDesk;
    return { channelGross: g.channel, deskGross: g.desk, channelPaid: cp, deskPaid: dp, channelDue: Math.max(0, g.channel - cp), deskDue: Math.max(0, g.desk - dp) };
  }
  return empty;
}
