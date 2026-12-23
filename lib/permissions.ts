// AUDIT1258-20261224 — reports.chain: mac dinh chi Admin (khong nam trong vai mau nao), cap rieng cho vai tuy chinh thi chi thay toa duoc gan vai do; KHONG phai quyen chi-Admin nen khong bi go khoi vai.
// AUDIT1257-20261223 — trang vao sau dang nhap theo quyen (landingRouteForPermissions) dung chung moi cua vao; settings.global + email.smtp chi Admin (toan he), FO Supervisor khong rates.edit/rates.plans.
// AUDIT1256-20261223 — danh muc quyen dung chung giao dien + database.
// Moi khoa quyen o day phai co mat trong SQL 68 (auth_has_permission).
export const PERMISSION_GROUPS = [
  { key: "dashboard", label: "Tổng quan", permissions: [
    ["dashboard.view", "Xem Tổng quan", "Xem số liệu vận hành trong ngày của tòa được gán."],
  ]},
  { key: "reservations", label: "Đơn phòng", permissions: [
    ["reservations.view", "Xem đơn và Lịch phòng", "Mở danh sách đơn, chi tiết đơn và Lịch phòng."],
    ["reservations.create", "Tạo đơn", "Tạo đơn trực tiếp, walk-in và đơn từ giữ phòng."],
    ["reservations.edit", "Sửa đơn", "Sửa ngày, loại phòng, thông tin lưu trú và trạng thái thường."],
    ["reservations.cancel", "Hủy / không đến", "Hủy đơn hoặc đánh dấu khách không đến theo luật hiện có."],
    ["reservations.checkin", "Nhận phòng", "Check-in khi đã gán phòng hợp lệ."],
    ["reservations.checkout", "Trả phòng", "Check-out; còn nợ tại quầy vẫn bị chặn tuyệt đối."],
    ["reservations.assign_room", "Gán / đổi phòng cùng hạng", "Gán phòng vật lý hoặc chuyển phòng cùng loại."],
    ["reservations.move_room", "Kéo đổi hạng / đổi ngày", "Kéo-thả đổi loại phòng hoặc ngày, áp giá mới."],
    ["reservations.override_rate", "Override giữ giá cũ", "Giữ tổng tiền cũ khi đổi hạng phòng."],
    ["reservations.edit_rate", "Sửa giá của đơn", "Sửa giá từng đêm hoặc tổng giá đã chốt của đơn."],
    ["reservations.override_restrictions", "Vượt hạn chế bán", "Vượt min/max stay, CTA/CTD khi tạo hoặc sửa đơn trực tiếp."],
    ["reservations.past_dates", "Tạo / sửa đơn ngày quá khứ", "Thao tác đơn có ngày đến đã qua."],
    ["reservations.delete", "Xóa hẳn đơn", "Chỉ Admin hệ thống; không cấp cho vai tùy chỉnh."],
    ["reservations.export", "Xuất danh sách đơn", "Xuất dữ liệu đơn ra file."],
  ]},
  { key: "guests", label: "Khách hàng", permissions: [
    ["guests.view", "Xem hồ sơ khách", "Xem danh sách và hồ sơ khách của tòa."],
    ["guests.edit", "Sửa hồ sơ khách", "Sửa thông tin, ghi chú và nhãn khách."],
    ["guests.export", "Xuất dữ liệu khách", "Xuất thông tin khách ra file."],
  ]},
  { key: "folio", label: "Folio và thu tiền", permissions: [
    ["folio.view", "Xem Folio và số dư", "Xem dòng tiền, đã thu, còn nợ và hóa đơn."],
    ["folio.payment", "Thu tiền tại quầy", "Ghi tiền mặt/chuyển khoản đã thu; không trừ thẻ."],
    ["folio.refund", "Hoàn tiền", "Ghi hoàn tiền cho khách tại quầy."],
    ["folio.charge", "Thêm dịch vụ / phí", "Thêm dịch vụ, phí và doanh thu phòng vào Folio."],
    ["folio.adjustment", "Điều chỉnh giảm", "Thêm điều chỉnh giảm tiền trên Folio."],
    ["folio.move", "Chuyển dòng giữa folio", "Chuyển giao dịch giữa các folio của cùng đơn."],
    ["folio.create", "Tạo / đổi tên folio", "Tạo thêm folio và đổi tên folio."],
    ["folio.invoice", "Tạo / in hóa đơn", "Tạo, in và gửi hóa đơn/phiếu Folio."],
    ["folio.void", "Hủy giao dịch", "Chỉ Admin hệ thống theo luật đã chốt."],
    ["folio.delete", "Xóa folio / hóa đơn", "Chỉ Admin hệ thống theo luật đã chốt."],
  ]},
  { key: "availability", label: "Tồn phòng", permissions: [
    ["availability.block", "Chặn phòng / Out of Service", "Tạo, sửa và gỡ chặn phòng vật lý."],
    ["availability.hold", "Giữ phòng tạm", "Tạo, sửa, hủy và chuyển Courtesy Hold thành đơn."],
    ["availability.stop_sell", "Đóng / mở bán và hạn chế", "Stop-sell, min/max stay, CTA/CTD theo kênh/gói."],
  ]},
  { key: "rates", label: "Giá và kênh bán", permissions: [
    ["rates.view", "Xem giá", "Xem Lịch giá, giá gốc và giá kênh."],
    ["rates.edit", "Sửa giá từng đêm", "Sửa giá thủ công và cập nhật hàng loạt."],
    ["rates.plans", "Sửa giá gốc / gói giá", "Tạo, sửa gói giá, % kênh và giai đoạn giá gốc."],
    ["channels.view", "Xem kênh bán", "Xem trạng thái kết nối và sức khỏe Channex."],
    ["channels.sync", "Đồng bộ / kéo đơn kênh", "Đồng bộ lại và kéo đơn Channex thủ công."],
    ["channels.edit", "Nối kênh / mapping", "Thiết lập Channex và mapping loại phòng/gói giá."],
  ]},
  { key: "housekeeping", label: "Buồng phòng", permissions: [
    ["housekeeping.view", "Xem buồng phòng", "Xem trạng thái phòng và khách đến/đi liên quan."],
    ["housekeeping.update", "Cập nhật trạng thái dọn", "Đổi Chưa dọn / Đang dọn / Sạch."],
    ["housekeeping.inspect", "Xác nhận sẵn sàng bán", "Đánh dấu Inspected sau khi kiểm tra phòng."],
  ]},
  { key: "finance", label: "Báo cáo và tài chính", permissions: [
    ["reports.view", "Xem báo cáo vận hành", "Xem công suất, đơn và vận hành."],
    ["reports.financial", "Xem báo cáo tiền", "Xem doanh thu, thanh toán và số dư."],
    ["reports.chain", "Xem báo cáo chuỗi", "Trang /chain: OCC + doanh thu phòng theo kênh của các tòa được gán vai này. Mặc định chỉ Admin; Quản lý tòa chỉ thấy khi được cấp riêng."], // AUDIT1258-20261224
    ["reports.export", "Xuất báo cáo", "Xuất báo cáo ra file."],
    ["receivables.view", "Xem sổ phải thu", "Xem tiền kênh/khách còn nợ."],
    ["receivables.record", "Ghi tiền phải thu", "Ghi nhận tiền kênh hoặc khách đã trả vào sổ."],
    ["night_audit.view", "Xem kiểm đêm", "Xem ngày làm việc và lịch sử kiểm đêm."],
    ["night_audit.run", "Chạy kiểm đêm", "Chốt ngày thủ công sau 12 giờ đêm."],
  ]},
  { key: "property", label: "Khách sạn và thiết lập", permissions: [
    ["property.view", "Xem thông tin khách sạn", "Xem hồ sơ, loại phòng và thiết lập tòa."],
    ["property.edit", "Sửa thông tin khách sạn", "Sửa hồ sơ, chính sách, tiện ích và nguồn đặt."],
    ["settings.edit", "Sửa cấu hình vận hành của tòa", "Sửa thuế, hình thức thu tiền, Finance và cấu hình riêng của tòa được gán."],
    ["settings.global", "Cài đặt toàn hệ thống", "Chỉ Admin hệ thống; ngôn ngữ/múi giờ/định dạng ngày áp cho mọi tòa."],
    ["email.send", "Gửi email cho khách", "Gửi/gửi lại xác nhận và hóa đơn qua email."],
    ["email.settings", "Sửa mẫu email của tòa", "Sửa mẫu/layout email riêng của tòa được gán."],
    ["email.smtp", "SMTP / danh tính gửi toàn hệ", "Chỉ Admin hệ thống; máy chủ gửi, tên người gửi, email trả lời/test và gửi email test."],
  ]},
  { key: "admin", label: "Quản trị", permissions: [
    ["audit.view", "Xem nhật ký thao tác", "Xem ai làm gì, lúc nào, ở tòa nào."],
    ["users.manage", "Quản lý người dùng", "Chỉ Admin hệ thống; tạo/khóa tài khoản và gán tòa."],
    ["roles.manage", "Quản lý vai trò", "Chỉ Admin hệ thống; tạo/sửa/xóa vai và quyền."],
  ]},
] as const;

export type PermissionKey = (typeof PERMISSION_GROUPS)[number]["permissions"][number][0];
export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p[0])) as PermissionKey[];
// AUDIT1258-20261224: reports.chain co y KHONG nam o day — day la quyen
// cap duoc cho vai tuy chinh; mac dinh chi Admin vi khong vai mau nao co.
export const ADMIN_ONLY_PERMISSIONS: PermissionKey[] = [
  "reservations.delete", "folio.void", "folio.delete", "users.manage", "roles.manage",
  "settings.global", "email.smtp", // AUDIT1257: toan he, khong cap theo toa
];

const FO: PermissionKey[] = [
  "dashboard.view", "reservations.view", "reservations.create", "reservations.edit",
  "reservations.cancel", "reservations.checkin", "reservations.checkout",
  "reservations.assign_room", "reservations.move_room", "guests.view", "guests.edit",
  "folio.view", "folio.payment", "folio.charge", "folio.move", "folio.create", "folio.invoice",
  "availability.block", "availability.hold", "rates.view", "channels.view",
  "housekeeping.view", "housekeeping.update", "email.send",
];
const FO_SUPERVISOR: PermissionKey[] = [
  ...FO, "reservations.override_rate", "reservations.edit_rate",
  "reservations.override_restrictions", "folio.refund", "folio.adjustment",
  "availability.stop_sell", "channels.sync", "housekeeping.inspect",
  "reports.view", "reports.financial", "receivables.view", "receivables.record",
  "night_audit.view", "night_audit.run", "audit.view",
];
const PROPERTY_MANAGER: PermissionKey[] = [
  ...FO_SUPERVISOR, "reservations.past_dates", "reservations.export", "guests.export",
  "rates.edit", "rates.plans", "reports.export", "property.view", "property.edit",
  "settings.edit", "email.settings",
];
const HOUSEKEEPING: PermissionKey[] = ["housekeeping.view", "housekeeping.update"];
const ACCOUNTING: PermissionKey[] = [
  "dashboard.view", "reservations.view", "guests.view", "folio.view", "folio.invoice",
  "rates.view", "channels.view", "housekeeping.view", "reports.view", "reports.financial",
  "reports.export", "receivables.view", "night_audit.view", "audit.view", "property.view",
];

export const SYSTEM_ROLE_TEMPLATES = [
  { key: "admin", name: "Admin", description: "Toàn quyền mọi tòa, người dùng và vai trò.", permissions: ALL_PERMISSIONS },
  { key: "property_manager", name: "Quản lý tòa", description: "Điều hành tòa được gán, giá, báo cáo và kiểm đêm.", permissions: PROPERTY_MANAGER },
  { key: "fo_supervisor", name: "FO Supervisor", description: "Trưởng ca lễ tân: xử lý ngoại lệ giá, hoàn tiền và kiểm đêm.", permissions: FO_SUPERVISOR },
  { key: "fo", name: "FO", description: "Lễ tân: đơn phòng, nhận/trả phòng và thu tiền tại quầy.", permissions: FO },
  { key: "housekeeping", name: "Buồng phòng", description: "Chỉ xem và cập nhật trạng thái dọn phòng.", permissions: HOUSEKEEPING },
  { key: "accounting", name: "Kế toán / Chỉ xem", description: "Xem tiền, báo cáo, phải thu và nhật ký; không vận hành đơn.", permissions: ACCOUNTING },
] as const;

export type SystemRoleKey = (typeof SYSTEM_ROLE_TEMPLATES)[number]["key"];
export function templatePermissions(key: string): PermissionKey[] {
  const legacy = key === "manager" ? "property_manager" : key === "staff" ? "fo" : key;
  return [...(SYSTEM_ROLE_TEMPLATES.find((r) => r.key === legacy)?.permissions ?? [])];
}
export function systemRoleName(key: string): string {
  const legacy = key === "manager" ? "property_manager" : key === "staff" ? "fo" : key;
  return SYSTEM_ROLE_TEMPLATES.find((r) => r.key === legacy)?.name ?? key;
}

// AUDIT1257-20261223: trang vao mac dinh cua 1 toa theo quyen hieu luc.
// Thu tu: Tong quan -> Lich phong -> Buong phong -> cac trang chi xem khac.
// Tra null khi vai khong co trang nao mo duoc (vd chi folio.view) — noi goi
// phai ve /hotels + giai thich, KHONG day bua vao dashboard/housekeeping
// roi de khung app bao toast "khong co quyen" + chuyen trang lan 2.
const LANDING_ROUTES: [PermissionKey, string][] = [
  ["dashboard.view", "dashboard"],
  ["reservations.view", "calendar"],
  ["housekeeping.view", "housekeeping"],
  ["guests.view", "guests"],
  ["receivables.view", "receivables"],
  ["reports.view", "reports"],
  ["night_audit.view", "night-audit"],
  ["rates.view", "rates"],
  ["channels.view", "channels"],
  ["property.view", "property"],
  ["audit.view", "audit"],
  ["availability.block", "inventory"],
  ["settings.edit", "hotel-config"],
];
export function landingRouteForPermissions(permissions: readonly string[]): string | null {
  const set = new Set(permissions);
  return LANDING_ROUTES.find(([permission]) => set.has(permission))?.[1] ?? null;
}
