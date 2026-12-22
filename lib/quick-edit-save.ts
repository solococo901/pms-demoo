// AUDIT1243-20261222 — auditDetails keo-tha gop vao Activity khi SAVE.
// AUDIT1238-20261222 — Quick Edit gia han/giam dem nhu Cloudbeds: tick them
// dem ngoai ky o = gia han (gia goi), bo tick dem dau/cuoi = giam (tru gia
// da chot); dem het phong/dong ban bam khong an o hop thoai.
// AUDIT1236-20261222 — Remove ve 1 doan: dem doi loai ap gia loai moi, khong nhan ti le gia doan bi Remove.
// CURR3-20261218 — Quick Edit chia tien/thue theo tien te khach san.
// FREEZE2-20261217 — Override giu tong da chot khi doi loai phong trong Quick Edit.
// FREEZE1-20261217 — code freeze fixes (see delivery notes).
// QUICKEDIT4-20261217 — Quick Edit mot lan SAVE UPDATES nhu Cloudbeds.
// Add/Remove/re-add/chuyen dem/doi loai-phong tinh thanh trang thai cuoi
// roi ghi mot giao dich RPC; tien da thu/Folio/hoa don duoc bao toan.

import { extraFeesPerNight, getChannelName, inventoryBlockOn, type BaseRatePeriod, type FolioItem, type RatePlan, type Reservation, type Room, type RoomType } from "@/lib/mock-data";
import { roundMoney } from "@/lib/money"; // CURR3-20261218
import {
  arrivalError, computeTaxLines, departureError, folioExtrasTotal, folioServiceVatTotal,
  isTrueChannelBooking, liveFolioItems, priceBreakdown, roomFits, roomsLeftOn,
  stayLengthError, type AvailabilityData, type StayRestrictions,
} from "@/lib/booking-rules";
import {
  bookedNightlyRoomPrices, dominantPaymentFolioId, equivalentPlanFor, isSplitTransferItem,
  minSplitDate, splitTransferInLabel, splitTransferOutLabel,
  transferMethods, type InvoiceLike,
} from "@/lib/split-stay";
import { queueChannexDates, stayDates } from "@/lib/channex-outbox";
import { supabase } from "@/lib/supabase";

export type QuickEditDraftRow = {
  key: string; segmentId?: string; roomTypeId: string; roomNumber: string; dates: string[];
};
export type QuickEditBlock = QuickEditDraftRow & {
  id: string; isNew: boolean; checkIn: string; checkOut: string;
  ratePlanId: string; totalAmount: number; paidAmount: number;
  nightlyRates: Record<string, number>; nightlyTotals: Record<string, number>;
  transferredAmount: number; transferredChannelAmount: number; receivable: number;
};
export type QuickEditPreview = {
  blocks: QuickEditBlock[]; removedIds: string[]; keeperByRemoved: Record<string, string>;
  oldTotal: number; newTotal: number; paid: number; balance: number;
  changed: boolean; error?: string;
};
export type QuickEditSaveResult = {
  reservations: Reservation[]; removedIds: string[]; folioItems: FolioItem[]; newTotal: number;
};
type Opts = {
  hotelId: string; accountId: string; segments: Reservation[]; rows: QuickEditDraftRow[];
  removedIds: string[]; plans: RatePlan[]; roomTypes: RoomType[]; rooms: Room[];
  typeNames: Record<string, string>; overrides: Record<string, number>;
  basePeriods: BaseRatePeriod[]; restrictions: StayRestrictions; availData: AvailabilityData;
  folioItems: FolioItem[]; invoices: InvoiceLike[]; currency: string;
  businessDate: string | null; today: string;
  priceMode?: "new" | "override"; // FREEZE2: override = giu gia da chot tung dem
};

const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(new Date(d + "T00:00:00Z").getTime() + n * DAY).toISOString().slice(0, 10);
const fmtD = (d: string) => d.split("-").reverse().join("/");
const terminal = (s: Reservation["status"]) => ["checked_out", "cancelled", "no_show"].includes(s);

// FREEZE1-20261217: cung 1 cach phan nguon nhu channelPaidAmount —
// paymentSource thang nhan; nhan "Kênh trả tiền" chi dung khi chua co
// paymentSource. direct_bill khong phai tien da thu (loai o cho cong).
function sourceOf(item: FolioItem): "channel" | "counter" {
  return item.paymentSource === "channel"
    || (!item.paymentSource && item.label.startsWith("Kênh trả tiền")) ? "channel" : "counter";
}
const isMoneyLine = (f: FolioItem) => !!f.method && f.method !== "direct_bill" && !isSplitTransferItem(f);

export function previewQuickEdit(opts: Opts, idByRowKey: Record<string, string> = {}): QuickEditPreview {
  const { segments, rows } = opts;
  const oldTotal = segments.reduce((a, s) => a + s.totalAmount, 0);
  const paid = segments.reduce((a, s) => a + s.paidAmount, 0);
  const base: QuickEditPreview = {
    blocks: [], removedIds: [], keeperByRemoved: {}, oldTotal, newTotal: oldTotal,
    paid, balance: oldTotal - paid, changed: false,
  };
  const fail = (error: string): QuickEditPreview => ({ ...base, error });
  if (segments.length === 0) return fail("Không tìm thấy đoạn của kỳ ở này — tải lại Lịch phòng.");
  const stayCheckIn = segments[0].checkIn;
  const stayCheckOut = segments[segments.length - 1].checkOut;
  const nights = stayDates(stayCheckIn, stayCheckOut);
  const segmentById = new Map(segments.map((s) => [s.id, s]));
  const ownerByDate = new Map<string, Reservation>();
  for (const seg of segments) for (const d of stayDates(seg.checkIn, seg.checkOut)) ownerByDate.set(d, seg);
  const draftBlocks = rows.filter((r) => r.dates.length > 0).map((r) => {
    const dates = [...new Set(r.dates)].sort();
    return { ...r, dates, checkIn: dates[0], checkOut: addDays(dates[dates.length - 1], 1) };
  }).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const selected = draftBlocks.flatMap((b) => b.dates);
  // AUDIT1238-20261222: ky o moi = cac dem da tick, noi lien nhau; co the
  // dai hon (gia han) hoac ngan hon (giam dem) ky o cu nhu Cloudbeds.
  // Loi cau truc van tinh tong cac dem da chon de NEW TOTAL dung, chi
  // chan SAVE UPDATES.
  let structuralError = "";
  if (selected.length === 0)
    return fail("Quick Edit phải còn ít nhất 1 đêm — muốn huỷ cả đơn thì dùng Huỷ đơn, không bỏ hết đêm ở đây.");
  if (new Set(selected).size !== selected.length)
    structuralError = "Một đêm đang thuộc 2 đoạn — mỗi đêm chỉ thuộc đúng 1 đoạn.";
  for (const b of draftBlocks) {
    const expected = stayDates(b.checkIn, b.checkOut);
    if (expected.length !== b.dates.length || expected.some((d, i) => d !== b.dates[i])) {
      const missing = expected.find((d) => !b.dates.includes(d));
      structuralError = `Còn đêm ${missing ? fmtD(missing) : ""} chưa chọn — các đoạn phải nối liền nhau, không có khoảng trống giữa kỳ ở. Tick lại đêm đó, hoặc bỏ tick các đêm phía sau để giảm ngày ở.`;
    }
  }
  for (let i = 1; i < draftBlocks.length; i++) {
    if (draftBlocks[i].checkIn !== draftBlocks[i - 1].checkOut) {
      const missing = draftBlocks[i - 1].checkOut;
      structuralError = `Còn đêm ${fmtD(missing)} chưa chọn — các đoạn phải nối liền nhau, không có khoảng trống giữa kỳ ở. Tick lại đêm đó, hoặc bỏ tick các đêm phía sau để giảm ngày ở.`;
    }
  }
  const newStayCheckIn = draftBlocks[0].checkIn;
  const newStayCheckOut = draftBlocks[draftBlocks.length - 1].checkOut;
  const addedNights = selected.filter((d) => !nights.includes(d));
  const removedNights = nights.filter((d) => !selected.includes(d));
  const retainedIds = new Set(draftBlocks.map((b) => b.segmentId).filter((x): x is string => !!x));
  const removedIds = segments.filter((s) => !retainedIds.has(s.id)).map((s) => s.id);
  const blocks: QuickEditBlock[] = draftBlocks.map((b) => ({
    ...b, id: b.segmentId ?? idByRowKey[b.key] ?? `new:${b.key}`, isNew: !b.segmentId,
    ratePlanId: "", totalAmount: 0, paidAmount: 0, nightlyRates: {}, nightlyTotals: {},
    transferredAmount: 0, transferredChannelAmount: 0, receivable: 0,
  }));
  const blockByDate = new Map<string, QuickEditBlock>();
  for (const b of blocks) for (const d of b.dates) blockByDate.set(d, b);
  const keeperByRemoved: Record<string, string> = {};
  for (const id of removedIds) {
    const seg = segmentById.get(id);
    const keeper = (seg ? blockByDate.get(seg.checkIn)
      ?? blocks.find((b) => b.checkOut > seg.checkIn) : undefined) ?? blocks[blocks.length - 1];
    if (seg && keeper) keeperByRemoved[id] = keeper.id;
  }
  // FREEZE1-20261217: ngay trong khoang trong / ngoai ky o khong co chu
  // thi coi nhu da doi (chan) thay vi sap trang.
  const changedDate = (d: string) => {
    const owner = ownerByDate.get(d);
    const block = blockByDate.get(d);
    if (!owner || !block) return true;
    return block.id !== owner.id || block.roomTypeId !== owner.roomTypeId;
  };
  const identicalSingle = blocks.length === 1 && segments.length === 1
    && blocks[0].checkIn === segments[0].checkIn && blocks[0].checkOut === segments[0].checkOut
    && blocks[0].roomTypeId === segments[0].roomTypeId
    && blocks[0].roomNumber === (segments[0].roomNumbers[0] ?? "");
  const changed = !identicalSingle && (addedNights.length > 0 || removedNights.length > 0
    || removedIds.length > 0 || blocks.some((b) => {
    const seg = b.segmentId ? segmentById.get(b.segmentId) : undefined;
    return !seg || b.checkIn !== seg.checkIn || b.checkOut !== seg.checkOut
      || b.roomTypeId !== seg.roomTypeId || b.roomNumber !== (seg.roomNumbers[0] ?? "");
  }));
  const preview: QuickEditPreview = { ...base, blocks, removedIds, keeperByRemoved, changed };
  if (!changed) return structuralError ? { ...preview, error: structuralError } : preview;
  if (segments.some((s) => isTrueChannelBooking(s)))
    return { ...preview, error: `Đơn kênh ${getChannelName(segments[0].channelCode)} không tách/gộp/đổi loại phòng/gia hạn/giảm đêm trong PMS — sửa trên kênh rồi kéo revision về; trong PMS chỉ gán phòng vật lý cùng loại.` };
  if (segments.some((s) => s.roomNumbers.length > 1))
    return { ...preview, error: "Đoạn nhiều phòng chưa Quick Edit tách kỳ được — mỗi phòng cần là 1 đơn riêng rồi tách từng đơn." };
  const originalPlan = opts.plans.find((p) => p.id === segments[0].ratePlanId);
  if (!originalPlan) return { ...preview, error: "Không tìm thấy gói giá của đơn này — không tính được tiền các đoạn." };

  const inHouse = segments.find((s) => s.status === "in_house");
  const lockedBefore = inHouse ? minSplitDate(inHouse, opts.businessDate, opts.today) : stayCheckIn;
  // AUDIT1238-20261222: dem gia han khong duoc nam o qua khu/ngay da chot
  // kiem dem; khach dang o khong nhan phong som hon ngay den cu.
  const earliestAdded = opts.businessDate && opts.businessDate > opts.today ? opts.businessDate : opts.today;
  const pastAdded = addedNights.find((d) => d < earliestAdded);
  if (pastAdded)
    return { ...preview, error: `Đêm ${fmtD(pastAdded)} đã qua / đã chốt kiểm đêm — không gia hạn ngược về đêm đó được.` };
  if (inHouse && newStayCheckIn < stayCheckIn)
    return { ...preview, error: "Khách đang ở — không đổi ngày đến sớm hơn được; chỉ gia hạn thêm đêm ở cuối hoặc tách các đêm còn lại." };
  if (inHouse && removedNights.some((d) => d < lockedBefore))
    return { ...preview, error: `Đêm trước ${fmtD(lockedBefore)} khách đã ở/đã chốt — không giảm/bỏ các đêm đó được.` };
  for (const seg of segments) {
    if (terminal(seg.status) && (removedIds.includes(seg.id)
      || blocks.some((b) => b.id === seg.id && (b.checkIn !== seg.checkIn || b.checkOut !== seg.checkOut
        || b.roomTypeId !== seg.roomTypeId || b.roomNumber !== (seg.roomNumbers[0] ?? "")))))
      return { ...preview, error: "Đoạn đã trả phòng / đã huỷ / khách không đến phải giữ nguyên — chỉ sửa các đoạn còn lại." };
  }
  if (inHouse) {
    if (removedIds.includes(inHouse.id))
      return { ...preview, error: "Khách đang ở đoạn này — không Remove đoạn đang ở được. Chỉ tách/đổi phòng các đêm còn lại." };
    const current = blocks.find((b) => b.id === inHouse.id);
    if (!current || current.checkIn !== inHouse.checkIn || current.roomTypeId !== inHouse.roomTypeId
      || current.roomNumber !== (inHouse.roomNumbers[0] ?? "") || current.checkOut < lockedBefore)
      return { ...preview, error: `Khách đang ở: giữ nguyên loại/phòng và các đêm trước ${fmtD(lockedBefore)}; chỉ ADD SPLIT/Remove/chuyển đêm từ ${fmtD(lockedBefore)} trở đi.` };
    if (nights.some((d) => d < lockedBefore && changedDate(d)))
      return { ...preview, error: `Đêm trước ${fmtD(lockedBefore)} khách đã ở/đã chốt — không chuyển sang đoạn khác được.` };
  }
  for (const id of removedIds) {
    const seg = segmentById.get(id) as Reservation;
    if (seg.lockedRooms?.length)
      return { ...preview, error: `Phòng ${seg.lockedRooms.join(", ")} của đoạn bị Remove đang khoá — mở khoá phòng đó trước rồi mới Remove.` };
  }
  for (const b of blocks) {
    const seg = b.segmentId ? segmentById.get(b.segmentId) : undefined;
    if (seg?.lockedRooms?.length && b.roomNumber !== (seg.roomNumbers[0] ?? ""))
      return { ...preview, error: `Phòng ${seg.lockedRooms.join(", ")} đang khoá — mở khoá trước rồi mới đổi/gỡ phòng.` };
  }
  // Hoa don hieu luc: dem da xuat khong duoc doi doan/loai, doan chua
  // hoa don khong duoc Remove. Hoa don da huy/credit note khong chan.
  for (const inv of opts.invoices) {
    // FREEZE1-20261217: phieu dieu chinh (credit note) con hieu luc cung
    // chan nhu hoa don — dong cua no se di chuyen/huy khi Remove/doi dem.
    if (inv.status === "voided") continue;
    if (removedIds.includes(inv.reservationId))
      return { ...preview, error: `Đoạn bị Remove đã xuất hoá đơn ${inv.number ?? inv.id} — huỷ hoá đơn đó trước rồi mới Quick Edit.` };
    const dates = (inv.lines ?? []).map((l) => l.serviceDate).filter(Boolean);
    if (dates.length === 0) {
      const seg = segmentById.get(inv.reservationId);
      const block = blocks.find((b) => b.id === inv.reservationId);
      if (seg && block && (block.checkIn !== seg.checkIn || block.checkOut !== seg.checkOut || block.roomTypeId !== seg.roomTypeId))
        return { ...preview, error: `Đơn đã xuất hoá đơn ${inv.number ?? inv.id} — huỷ hoá đơn đó trước rồi mới đổi đêm/loại phòng đoạn này.` };
    } else if (dates.some((d) => nights.includes(d) && changedDate(d))) {
      return { ...preview, error: `Hoá đơn ${inv.number ?? inv.id} đã phủ đêm bị chuyển/đổi loại — huỷ hoá đơn đó trước rồi mới Quick Edit, tránh xuất trùng cùng 1 đêm.` };
    }
  }
  // FREEZE1-20261217: dong da xuat hoa don/phieu dieu chinh ma se bi
  // chuyen doan (doan bi Remove), bi huy (dong chuyen tien tach ky cu,
  // ke ca dong chi co nhan chuyen tien) hoac doi dem/loai thi chan truoc.
  const invoicedLine = liveFolioItems(opts.folioItems).find((f) =>
    f.invoiceId && (removedIds.includes(f.reservationId)
      || isSplitTransferItem(f)
      || (nights.includes(f.date) && changedDate(f.date))));
  if (invoicedLine)
    return { ...preview, error: `Dòng Folio "${invoicedLine.label}" (${fmtD(invoicedLine.date)}) đã xuất hoá đơn/phiếu điều chỉnh — huỷ chứng từ đó trước rồi mới Quick Edit (dòng này sẽ chuyển đoạn, bị huỷ hoặc đổi đêm/loại).` };
  const invoicedRef = opts.invoices.filter((inv) => inv.status !== "voided")
    .flatMap((inv) => (inv.lines ?? []).map((l) => ({ inv, folioItemId: l.folioItemId })))
    .find(({ folioItemId }) => folioItemId && liveFolioItems(opts.folioItems).some((f) =>
      f.id === folioItemId && (removedIds.includes(f.reservationId) || isSplitTransferItem(f))));
  if (invoicedRef)
    return { ...preview, error: `Chứng từ ${invoicedRef.inv.number ?? invoicedRef.inv.id} còn hiệu lực chứa dòng sẽ chuyển đoạn/bị huỷ khi Quick Edit — huỷ chứng từ đó trước.` };

  const adults = segments[0].adults ?? segments[0].guests;
  const children = segments[0].children ?? 0;
  const dataWithoutSelf: AvailabilityData = {
    ...opts.availData,
    reservations: opts.availData.reservations.filter((r) => !segments.some((s) => s.id === r.id)),
  };
  const draftReservations: Reservation[] = blocks.map((b, i) => ({
    ...segments[0], id: `quickedit-draft-${i}`, roomTypeId: b.roomTypeId,
    roomNumbers: b.roomNumber ? [b.roomNumber] : [], checkIn: b.checkIn, checkOut: b.checkOut,
    status: "confirmed", splitStayId: undefined, splitIndex: undefined,
  }));
  for (const b of blocks) {
    const type = opts.roomTypes.find((t) => t.id === b.roomTypeId);
    if (!type) return { ...preview, error: "Chưa chọn loại phòng cho một đoạn." };
    if (type.active === false) return { ...preview, error: `Loại phòng ${type.name} đang ngừng bán — chọn loại phòng khác.` };
    if (adults + children > type.maxOccupancy)
      return { ...preview, error: `Loại phòng ${type.name} tối đa ${type.maxOccupancy} khách, đơn này ${adults + children} khách — không chuyển sang được.` };
    if (type.maxAdults != null && adults > type.maxAdults)
      return { ...preview, error: `Loại phòng ${type.name} tối đa ${type.maxAdults} người lớn, đơn này ${adults} người lớn — không chuyển sang được.` };
    if (type.maxChildren != null && children > type.maxChildren)
      return { ...preview, error: `Loại phòng ${type.name} tối đa ${type.maxChildren} trẻ em, đơn này ${children} trẻ em — không chuyển sang được.` };
    const seg = b.segmentId ? segmentById.get(b.segmentId) : undefined;
    const sourcePlan = seg ? opts.plans.find((p) => p.id === seg.ratePlanId) ?? originalPlan : originalPlan;
    const plan = equivalentPlanFor(opts.plans, sourcePlan, b.roomTypeId);
    if (!plan) return { ...preview, error: `Kênh này chưa có gói giá cho loại phòng ${type.name} — tạo gói giá ở Kênh bán rồi Quick Edit lại.` };
    b.ratePlanId = plan.id;
    const blockChanged = !seg || b.checkIn !== seg.checkIn || b.checkOut !== seg.checkOut
      || b.roomTypeId !== seg.roomTypeId || b.roomNumber !== (seg.roomNumbers[0] ?? "");
    if (blockChanged) {
      for (const d of b.dates) {
        const owner = ownerByDate.get(d);
        // AUDIT1238-20261222: dem gia han (chua co chu) kiem ton/dong ban
        // nhu dem doi loai; dem cu giu nguyen loai thi khong chan nguoc.
        if (owner && b.roomTypeId === owner.roomTypeId) continue;
        if (opts.restrictions[`${plan.id}|${d}`]?.stopSell)
          return { ...preview, error: `Đêm ${fmtD(d)} đang đóng bán theo gói giá này — mở bán lại ở Lịch giá hoặc chọn loại phòng khác.` };
        // FREEZE1-20261217: dong ban (stop-sell) lam roomsLeftOn tra 0
        // nen kiem tra left < 0 khong bat duoc — chan thang o day.
        if (inventoryBlockOn(opts.availData.invBlocks, segments[0].channelCode, b.roomTypeId, d))
          return { ...preview, error: `Loại phòng ${type.name} đang đóng bán đêm ${fmtD(d)} — mở bán ở Lịch giá hoặc chọn loại phòng khác.` };
        const left = roomsLeftOn(
          { ...dataWithoutSelf, reservations: [...dataWithoutSelf.reservations, ...draftReservations] },
          b.roomTypeId, d, segments[0].channelCode,
        );
        if (left < 0)
          return { ...preview, error: `Loại phòng ${type.name} đã hết đêm ${fmtD(d)} — chọn loại/phòng khác.` };
      }
      if (b.roomNumber) {
        const room = opts.rooms.find((x) => x.number === b.roomNumber);
        if (!room) return { ...preview, error: `Không tìm thấy phòng ${b.roomNumber}.` };
        const fits = roomFits(dataWithoutSelf, room, b.roomTypeId, b.checkIn, b.checkOut, seg?.id ?? segments[0].id);
        if (!fits.ok) return { ...preview, error: fits.error ?? `Phòng ${b.roomNumber} không dùng được.` };
      }
      const boundaryChanged = !seg || b.checkIn !== seg.checkIn || b.checkOut !== seg.checkOut || b.roomTypeId !== seg.roomTypeId;
      // AUDIT1238-20261222: CTA chan ngay den MOI (gia han ve truoc/giam
      // dem dau), CTD chan ngay di MOI (gia han them/giam dem cuoi);
      // ngay den/di cu giu nguyen thi khong chan nguoc.
      if (boundaryChanged && (b.checkIn > newStayCheckIn || b.checkIn !== stayCheckIn)) {
        const arr = arrivalError(opts.restrictions, plan.id, b.checkIn,
          b.checkIn === newStayCheckIn ? stayCheckIn : undefined);
        if (arr) return { ...preview, error: arr };
      }
      if (boundaryChanged && (b.checkOut < newStayCheckOut || b.checkOut !== stayCheckOut)) {
        const dep = departureError(opts.restrictions, plan.id, b.checkOut,
          b.checkOut === newStayCheckOut ? stayCheckOut : undefined);
        if (dep) return { ...preview, error: dep };
      }
      if (boundaryChanged) {
        const stayErr = stayLengthError(opts.restrictions, plan.id, b.checkIn, selected.length);
        if (stayErr) return { ...preview, error: stayErr };
      }
    }
  }
  // AUDIT1238-20261222: don dai han doi ngay den (gia han ve truoc hoac
  // giam dem dau) van can phong trong 1 ngay truoc ngay nhan moi.
  if (segments.some((seg) => seg.isLongStay) && newStayCheckIn !== stayCheckIn && !inHouse) {
    const bufferDay = addDays(newStayCheckIn, -1);
    const first = blocks[0];
    const room = first.roomNumber ? opts.rooms.find((x) => x.number === first.roomNumber) : undefined;
    if (room) {
      const buffer = roomFits(dataWithoutSelf, room, first.roomTypeId, bufferDay, newStayCheckIn, segments[0].id);
      if (!buffer.ok)
        return { ...preview, error: `Đơn dài hạn cần phòng ${room.number} trống 1 ngày trước khi nhận (${fmtD(bufferDay)}) — ${buffer.error ?? ""}` };
    } else if (roomsLeftOn(dataWithoutSelf, first.roomTypeId, bufferDay, segments[0].channelCode) < 1) {
      return { ...preview, error: `Đơn dài hạn cần phòng trống 1 ngày trước khi nhận — loại phòng này đã hết đêm ${fmtD(bufferDay)}.` };
    }
  }
  if (blocks.some((b, i) => i > 0 && b.roomTypeId === blocks[i - 1].roomTypeId
    && b.roomNumber !== "" && b.roomNumber === blocks[i - 1].roomNumber))
    return { ...preview, error: "Hai đoạn kề nhau cùng loại và cùng phòng thì không cần tách — đổi phòng cho đoạn sau hoặc Remove để gộp lại." };

  // Gia tung dem: dem giu loai cu theo gia DA CHOT; dem doi loai theo
  // goi loai moi (ke ca dem cua doan bi Remove tra ve doan giu lai).
  const bookedBySegment = new Map<string, ReturnType<typeof bookedNightlyRoomPrices>>();
  for (const seg of segments) {
    const plan = opts.plans.find((p) => p.id === seg.ratePlanId) ?? originalPlan;
    bookedBySegment.set(seg.id, bookedNightlyRoomPrices({
      booking: seg, plan, allPlans: opts.plans, overrides: opts.overrides,
      baseRatePeriods: opts.basePeriods,
      folioItems: opts.folioItems.filter((f) => f.reservationId === seg.id), currency: opts.currency,
    }));
  }
  const planNightly = (plan: RatePlan, date: string) => {
    const bd = priceBreakdown(plan, opts.plans, date, addDays(date, 1), adults, children,
      opts.overrides, opts.basePeriods, opts.currency);
    return bd.perNight[0]?.price ?? null;
  };
  for (const b of blocks) {
    const plan = opts.plans.find((p) => p.id === b.ratePlanId) as RatePlan;
    const fees = extraFeesPerNight(plan, adults, children).total;
    for (const d of b.dates) {
      const owner = ownerByDate.get(d);
      // AUDIT1238-20261222: dem gia han tinh gia goi cua loai phong doan
      // do (ke ca Override — chua co gia da chot de giu); dem bi bo tick
      // khong con trong tong. Dem cu giu gia da chot nhu truoc.
      if (!owner) {
        const room = planNightly(plan, d);
        if (room == null)
          return { ...preview, error: `Chưa có giá đêm ${fmtD(d)} của loại phòng ${opts.typeNames[b.roomTypeId] ?? b.roomTypeId} — nhập giá ở Lịch giá rồi Quick Edit lại.` };
        b.nightlyRates[d] = room;
        b.nightlyTotals[d] = room + fees;
        b.totalAmount += room + fees;
        continue;
      }
      const booked = bookedBySegment.get(owner.id) as ReturnType<typeof bookedNightlyRoomPrices>;
      const bookedRoom = booked.perNight.find((n) => n.date === d)?.price ?? null;
      let room: number | null;
      let fee = fees;
      if (b.roomTypeId === owner.roomTypeId) {
        room = bookedRoom;
        fee = booked.feesPerNight;
      } else if (opts.priceMode === "override") {
        // FREEZE2-20261217: Override nhu Cloudbeds — doi loai phong
        // nhung giu nguyen gia da chot cua dem do (tong khong doi).
        room = bookedRoom;
        fee = booked.feesPerNight;
      } else {
        // AUDIT1236-20261222: "Ap gia loai phong moi" = gia goi loai moi
        // cua dem do (Cloudbeds Apply new rate). Khong neo theo ti le
        // gia da chot/gia hien tai cua doan bi Remove: doan sau tung
        // Override 890.000 trong khi goi Deluxe 1.271.000 thi dem tra
        // ve Standard bi tinh 790.000 x 890.000 / 1.271.000 = 553.186.
        // Muon giu tong cu thi chon Override o tren.
        room = planNightly(plan, d);
      }
      if (room == null)
        return { ...preview, error: `Chưa có giá đêm ${fmtD(d)} của loại phòng ${opts.typeNames[b.roomTypeId] ?? b.roomTypeId} — nhập giá ở Lịch giá rồi Quick Edit lại.` };
      b.nightlyRates[d] = room;
      b.nightlyTotals[d] = room + fee;
      b.totalAmount += room + fee;
    }
  }
  // Folio/AR cua doan bi Remove chuyen ve doan giu lai; doan moi trong.
  const assignedItems = new Map<string, FolioItem[]>(blocks.map((b) => [b.id, []]));
  for (const item of opts.folioItems) {
    const target = removedIds.includes(item.reservationId)
      ? keeperByRemoved[item.reservationId] : item.reservationId;
    if (assignedItems.has(target)) (assignedItems.get(target) as FolioItem[]).push(item);
  }
  for (const seg of segments) {
    const target = removedIds.includes(seg.id) ? keeperByRemoved[seg.id] : seg.id;
    const block = blocks.find((b) => b.id === target);
    if (!block) continue;
    block.transferredAmount += seg.transferredAmount ?? 0;
    block.transferredChannelAmount += seg.transferredChannelAmount ?? 0;
  }
  for (const b of blocks) {
    const items = assignedItems.get(b.id) ?? [];
    const baseSeg = (b.segmentId ? segmentById.get(b.segmentId) : undefined) ?? segments[0];
    const tax = computeTaxLines({
      booking: { ...baseSeg, checkIn: b.checkIn, checkOut: b.checkOut, totalAmount: b.totalAmount, nightlyRates: b.nightlyRates },
      items, nightlyPrices: b.dates.map((d) => ({ date: d, price: b.nightlyRates[d] })), currency: opts.currency,
    });
    b.receivable = Math.max(0, b.totalAmount + folioExtrasTotal(items)
      + folioServiceVatTotal(items) + tax.roomExclusive - b.transferredAmount);
  }
  let paidLeft = paid;
  blocks.forEach((b, i) => {
    b.paidAmount = i === blocks.length - 1 ? paidLeft : Math.min(paidLeft, b.receivable);
    paidLeft -= b.paidAmount;
  });
  const newTotal = blocks.reduce((a, b) => a + b.totalAmount, 0);
  const extras = folioExtrasTotal(opts.folioItems) + folioServiceVatTotal(opts.folioItems);
  const roomExclusive = blocks.reduce((sum, b) => {
    const items = assignedItems.get(b.id) ?? [];
    const baseSeg = (b.segmentId ? segmentById.get(b.segmentId) : undefined) ?? segments[0];
    return sum + computeTaxLines({
      booking: { ...baseSeg, checkIn: b.checkIn, checkOut: b.checkOut, totalAmount: b.totalAmount, nightlyRates: b.nightlyRates },
      items, nightlyPrices: b.dates.map((d) => ({ date: d, price: b.nightlyRates[d] })), currency: opts.currency,
    }).roomExclusive;
  }, 0);
  const transferred = segments.reduce((a, s) => a + (s.transferredAmount ?? 0), 0);
  return {
    ...preview, newTotal, balance: newTotal + extras + roomExclusive - paid - transferred,
    ...(structuralError ? { error: structuralError } : {}),
  };
}

export type QuickEditStableIds = {
  // FREEZE1-20261217: ma on dinh theo ban nhap (hop thoai giu trong state,
  // khoa theo row/keeper/cap chuyen tien) — thu lai sau loi mang khong
  // tao doan/dong ma (phantom). Thieu thi suy ra tu idempotencyKey.
  segmentIdByRowKey?: Record<string, string>;
  folioIdByKeeper?: Record<string, string>;
  transferCache?: Map<string, { transferId: string; outId: string; inId: string }>;
};
const hashOf = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};
export async function saveQuickEdit(opts: Opts & {
  idempotencyKey: string; summary: string; stableIds?: QuickEditStableIds;
  auditDetails?: Record<string, unknown>; // AUDIT1243: nguon keo-tha + cu/moi
}): Promise<QuickEditSaveResult> {
  const idByRowKey: Record<string, string> = {};
  for (const row of opts.rows) if (!row.segmentId && row.dates.length > 0)
    idByRowKey[row.key] = opts.stableIds?.segmentIdByRowKey?.[row.key]
      ?? `QE${hashOf(`${opts.idempotencyKey}|${row.key}`).toUpperCase().padEnd(8, "0").slice(0, 8)}`;
  const preview = previewQuickEdit(opts, idByRowKey);
  if (preview.error) throw new Error(preview.error);
  if (!preview.changed) throw new Error("Chưa thay đổi gì — tick thêm/bỏ tick đêm, ADD SPLIT, Remove, chuyển đêm hoặc đổi loại/phòng rồi SAVE UPDATES.");
  const segments = opts.segments;
  const { blocks, removedIds, keeperByRemoved } = preview;
  const segmentById = new Map(segments.map((s) => [s.id, s]));
  // Dong chuyen tien cu huy het, tao cap moi de paidAmount tung doan
  // khop tien thu that trong Folio, giu nguon kenh/quay.
  const assignedItems = new Map<string, FolioItem[]>(blocks.map((b) => [b.id, []]));
  for (const item of opts.folioItems) {
    const target = removedIds.includes(item.reservationId)
      ? keeperByRemoved[item.reservationId] : item.reservationId;
    if (assignedItems.has(target)) (assignedItems.get(target) as FolioItem[]).push(item);
  }
  type Side = { block: QuickEditBlock; channel: number; counter: number };
  const baseByBlock = blocks.map((b) => {
    // FREEZE1-20261217: direct_bill khong tinh la tien da thu; dong hoan
    // tien (am) cong truc tiep vao nguon cua no nhu dong thu.
    const items = (assignedItems.get(b.id) ?? []).filter((f) =>
      liveFolioItems([f]).length > 0 && isMoneyLine(f));
    return {
      channel: items.filter((f) => sourceOf(f) === "channel").reduce((a, f) => a + f.amount, 0),
      counter: items.filter((f) => sourceOf(f) === "counter").reduce((a, f) => a + f.amount, 0),
    };
  });
  const unattributed = preview.paid - baseByBlock.reduce((a, x) => a + x.channel + x.counter, 0);
  if (baseByBlock.length > 0) baseByBlock[0].channel += unattributed;
  let channelLeft = Math.max(0, baseByBlock.reduce((a, x) => a + x.channel, 0));
  const senders: Side[] = [];
  const receivers: Side[] = [];
  blocks.forEach((b, i) => {
    const targetChannel = Math.min(b.paidAmount, channelLeft);
    channelLeft -= targetChannel;
    const targetCounter = b.paidAmount - targetChannel;
    const dChannel = targetChannel - baseByBlock[i].channel;
    const dCounter = targetCounter - baseByBlock[i].counter;
    if (dChannel < 0 || dCounter < 0)
      senders.push({ block: b, channel: Math.max(0, -dChannel), counter: Math.max(0, -dCounter) });
    if (dChannel > 0 || dCounter > 0)
      receivers.push({ block: b, channel: Math.max(0, dChannel), counter: Math.max(0, dCounter) });
  });
  const transfers: FolioItem[] = [];
  const transferDate = opts.businessDate ?? opts.today;
  for (const sender of senders) {
    const methods = transferMethods(assignedItems.get(sender.block.id) ?? []);
    for (const receiver of receivers) {
      for (const channel of [true, false]) {
        const available = channel ? sender.channel : sender.counter;
        const need = channel ? receiver.channel : receiver.counter;
        const amount = Math.min(available, need);
        if (amount <= 0) continue;
        if (channel) { sender.channel -= amount; receiver.channel -= amount; }
        else { sender.counter -= amount; receiver.counter -= amount; }
        const fromIndex = blocks.indexOf(sender.block) + 1;
        const toIndex = blocks.indexOf(receiver.block) + 1;
        const cacheKey = `${sender.block.id}|${receiver.block.id}|${channel ? "channel" : "counter"}|${amount}`;
        let ids = opts.stableIds?.transferCache?.get(cacheKey);
        if (!ids) {
          const seed = hashOf(`${opts.idempotencyKey}|${cacheKey}`);
          ids = { transferId: `split-transfer-qe-${seed}`, outId: `fi-qe-out-${seed}`, inId: `fi-qe-in-${seed}` };
          opts.stableIds?.transferCache?.set(cacheKey, ids);
        }
        const outFolioId = dominantPaymentFolioId(assignedItems.get(sender.block.id) ?? []);
        transfers.push({
          id: ids.outId,
          reservationId: sender.block.id, date: transferDate,
          label: splitTransferOutLabel(toIndex, channel), amount: -amount,
          method: channel ? methods.channelMethod : methods.counterMethod,
          kind: "payment", quantity: 1,
          folioId: outFolioId,
          transferId: ids.transferId, paymentSource: channel ? "channel" : "counter",
        });
        transfers.push({
          id: ids.inId,
          reservationId: receiver.block.id, date: transferDate,
          label: splitTransferInLabel(fromIndex, channel), amount,
          method: channel ? methods.channelMethod : methods.counterMethod,
          // FREEZE1-20261217: dong nhan vao cung folio voi dong chuyen ra.
          kind: "payment", quantity: 1, folioId: outFolioId,
          transferId: ids.transferId, paymentSource: channel ? "channel" : "counter",
        });
      }
    }
  }
  const splitStayId = segments[0].splitStayId ?? `split-${segments[0].id}`;
  const payload = {
    idempotencyKey: opts.idempotencyKey,
    hotelId: opts.hotelId,
    summary: opts.summary,
    details: {
      ...(opts.auditDetails ?? {}),
      via: opts.auditDetails?.via ?? "quick_edit", priceMode: opts.priceMode ?? "new", splitStayId, oldTotal: preview.oldTotal,
      newTotal: preview.newTotal, removedIds,
      blocks: blocks.map((b) => ({
        id: b.id, checkIn: b.checkIn, checkOut: b.checkOut, roomTypeId: b.roomTypeId,
        roomNumber: b.roomNumber, totalAmount: b.totalAmount, paidAmount: b.paidAmount,
      })),
    },
    expected: segments.map((s) => ({
      id: s.id, status: s.status, checkIn: s.checkIn, checkOut: s.checkOut,
      roomTypeId: s.roomTypeId, ratePlanId: s.ratePlanId,
      totalAmount: s.totalAmount, paidAmount: s.paidAmount,
      splitStayId: s.splitStayId ?? null, splitIndex: s.splitIndex ?? null,
      roomNumber: s.roomNumbers[0] ?? "",
    })),
    blocks: blocks.map((b, i) => ({
      id: b.id, isNew: b.isNew, segmentId: b.segmentId ?? null,
      checkIn: b.checkIn, checkOut: b.checkOut, roomTypeId: b.roomTypeId,
      ratePlanId: b.ratePlanId, roomNumber: b.roomNumber,
      totalAmount: b.totalAmount, paidAmount: b.paidAmount,
      nightlyRates: b.nightlyRates, splitIndex: blocks.length > 1 ? i + 1 : null,
    })),
    removed: removedIds.map((id) => ({ id, keeperId: keeperByRemoved[id] })),
    splitStayId: blocks.length > 1 ? splitStayId : null,
    transfers: transfers.map((f) => ({
      id: f.id, reservationId: f.reservationId, date: f.date, label: f.label,
      amount: f.amount, method: f.method, folioId: f.folioId ?? null,
      transferId: f.transferId, paymentSource: f.paymentSource,
    })),
    // FREEZE1-20261217: ma Folio 1 tao moi on dinh theo tung keeper;
    // createdFolioId (khoa cu SQL dang doc) la cua keeper dau tien.
    createdFolioIds: Object.fromEntries(blocks.map((b) => [b.id,
      opts.stableIds?.folioIdByKeeper?.[b.id] ?? `fo-qe-${hashOf(`${opts.idempotencyKey}|folio|${b.id}`)}`])),
    createdFolioId: opts.stableIds?.folioIdByKeeper?.[blocks[0]?.id ?? ""]
      ?? `fo-qe-${hashOf(`${opts.idempotencyKey}|folio|${blocks[0]?.id ?? ""}`)}`,
  };
  const { data, error } = await supabase.rpc("quick_edit_apply_atomic", { p_payload: payload });
  if (error) throw new Error(error.message);
  const result = data as { ok?: boolean } | null;
  if (!result?.ok) throw new Error("Quick Edit chưa lưu được — tải lại Lịch phòng rồi thử lại.");
  // AUDIT1238-20261222: dong bo Channex ca dem gia han lan dem da giam.
  queueChannexDates([...stayDates(segments[0].checkIn, segments[segments.length - 1].checkOut),
    ...blocks.flatMap((b) => b.dates)]);
  const reservations: Reservation[] = blocks.map((b, i) => {
    const seg = (b.segmentId ? segmentById.get(b.segmentId) : undefined) ?? segments[0];
    return {
      ...seg, id: b.id, roomNumbers: b.roomNumber ? [b.roomNumber] : [],
      lockedRooms: seg.id === b.id && b.roomNumber && seg.lockedRooms?.includes(b.roomNumber)
        ? [b.roomNumber] : undefined,
      roomTypeId: b.roomTypeId, ratePlanId: b.ratePlanId,
      checkIn: b.checkIn, checkOut: b.checkOut, totalAmount: b.totalAmount,
      nightlyRates: b.nightlyRates, paidAmount: b.paidAmount,
      status: b.isNew && seg.status === "in_house" ? "confirmed" : seg.status,
      splitStayId: blocks.length > 1 ? splitStayId : undefined,
      splitIndex: blocks.length > 1 ? i + 1 : undefined,
      transferredAmount: b.transferredAmount,
      transferredChannelAmount: b.transferredChannelAmount,
      extrasTotal: folioExtrasTotal(assignedItems.get(b.id) ?? [])
        + folioServiceVatTotal(assignedItems.get(b.id) ?? []),
      channexBookingId: b.isNew ? undefined : seg.channexBookingId,
      isLongStay: b.isNew ? undefined : seg.isLongStay,
      actualCheckOutDate: b.isNew ? undefined : seg.actualCheckOutDate,
      earlyCheckout: b.isNew ? undefined : seg.earlyCheckout,
      lateCheckoutStatus: b.isNew ? undefined : seg.lateCheckoutStatus,
      lateCheckoutTime: b.isNew ? undefined : seg.lateCheckoutTime,
      lateCheckoutFee: b.isNew ? undefined : seg.lateCheckoutFee,
      lateCheckoutFolioItemId: b.isNew ? undefined : seg.lateCheckoutFolioItemId,
    };
  });
  const folioItems = opts.folioItems.map((f) => {
    if (isSplitTransferItem(f) && !f.voided) return { ...f, voided: true };
    if (removedIds.includes(f.reservationId)) return { ...f, reservationId: keeperByRemoved[f.reservationId] };
    return f;
  });
  return {
    reservations, removedIds,
    folioItems: [...folioItems, ...transfers], newTotal: preview.newTotal,
  };
}
