// GuestTagChips — vien nhan mau cua khach (muc 12 Nhan khach): cung 1 nhan
// thi cung 1 mau o moi cho (trang Khach hang, don dat phong, popup lich).
import { tagChipClass } from "@/lib/mock-data";

export function GuestTagChips({ tags, onRemove }: { tags: string[]; onRemove?: (tag: string) => void }) {
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {tags.map((t) => (
        <span key={t} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${tagChipClass(t)}`}>
          {t}
          {onRemove && (
            <button onClick={(e) => { e.stopPropagation(); onRemove(t); }} className="leading-none opacity-70 hover:opacity-100" title={`Gỡ nhãn ${t}`}>
              ✕
            </button>
          )}
        </span>
      ))}
    </span>
  );
}
