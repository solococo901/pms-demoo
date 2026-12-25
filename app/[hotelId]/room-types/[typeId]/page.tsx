// AUDIT1274-20261225 — duong dan cu /[hotelId]/room-types/[typeId] tu ve trang chi tiet dung.
// Trang chi tiet that nam o /hotels/[id]/room-types/[typeId]; alias nay chan 404 tu link/ban cu.
import { redirect } from "next/navigation";

export default async function RoomTypeAliasPage({ params }: { params: Promise<{ hotelId: string; typeId: string }> }) {
  const { hotelId, typeId } = await params;
  redirect(`/hotels/${hotelId}/room-types/${typeId}`);
}
