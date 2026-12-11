// SPLITFIX1 — lib/paged-query.ts (lay het dong Supabase, khong mat dong 1001)
// Supabase/PostgREST tra toi da 1000 dong moi truy van. Ham nay goi
// build(from, to) lap lai theo trang 1000 dong cho toi khi trang tra
// ve it hon 1000 dong. Nguoi goi PHAI sap xep on dinh (order by khoa
// chinh / cot duy nhat) trong build, khong thi trang co the trung/sot.

export const PAGED_QUERY_PAGE_SIZE = 1000;

// Loi o trang nao thi dung ngay va tra loi do kem cac dong da lay duoc
// truoc do (data mot phan) — nguoi goi phai kiem tra error truoc khi
// dung data, khong duoc coi data mot phan la day du.
export async function fetchAllPages<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<{ data: T[]; error: unknown }> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGED_QUERY_PAGE_SIZE) {
    let page: { data: T[] | null; error: unknown };
    try {
      page = await build(from, from + PAGED_QUERY_PAGE_SIZE - 1);
    } catch (error) {
      return { data: all, error };
    }
    if (page.error) return { data: all, error: page.error };
    const rows = page.data ?? [];
    all.push(...rows);
    if (rows.length < PAGED_QUERY_PAGE_SIZE) return { data: all, error: null };
  }
}
