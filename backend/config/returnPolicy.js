// Mọi con số chính sách đổi trả và bảo hành nằm ở đây, trang chính sách đọc qua /api/returns/policy
export const RETURN_POLICY = {
  returnDays: 7,
  feeSealedPercent: 0,
  feeOpenedPercent: 20,
  feeScratchPercent: 10,
  feePerAccessoryPercent: 2,
  inspectDays: '1 đến 3',
  repairDays: 15,
  refundDays: '3 đến 7',
  changedMindLimit: 3,
  changedMindWindowDays: 90,
}

// group: maybe_warranty, check, unlikely, return (nhóm sơ bộ để nhân viên lọc, không hiện kết luận cho khách)
export const CONDITIONS = [
  { code: 'no_power', label: 'Máy không lên nguồn', group: 'maybe_warranty' },
  { code: 'boot_loop', label: 'Treo logo hoặc tự khởi động lại', group: 'maybe_warranty' },
  { code: 'battery_drain', label: 'Pin chai nhanh hoặc sụt nhanh', group: 'maybe_warranty' },
  { code: 'battery_swollen', label: 'Pin phồng', group: 'check' },
  { code: 'camera', label: 'Lỗi camera', group: 'maybe_warranty' },
  { code: 'screen_fault', label: 'Lỗi cảm ứng, sọc màn hình, chấm điểm', group: 'check' },
  { code: 'audio_signal', label: 'Lỗi loa, mic hoặc sóng', group: 'maybe_warranty' },
  { code: 'charging', label: 'Lỗi cổng sạc hoặc sạc không vào', group: 'check' },
  { code: 'cracked', label: 'Nứt hoặc vỡ màn hình', group: 'unlikely' },
  { code: 'water', label: 'Máy vào nước', group: 'unlikely' },
  { code: 'dent_bent', label: 'Cấn móp hoặc cong khung', group: 'unlikely' },
  { code: 'repaired_elsewhere', label: 'Đã từng sửa ở nơi khác', group: 'unlikely' },
  { code: 'wrong_item', label: 'Giao sai mẫu hoặc sai màu', group: 'return' },
  { code: 'other', label: 'Khác (ghi rõ ở phần mô tả)', group: 'check' },
]

export const REASONS = {
  defect: 'Máy lỗi do nhà sản xuất',
  wrong_item: 'Giao sai mẫu hoặc sai màu',
  transit_damage: 'Hỏng trong quá trình vận chuyển',
  changed_mind: 'Đổi ý',
  other: 'Lý do khác',
}

export const STATUS_LABELS = {
  submitted: 'Đã gửi yêu cầu',
  contacted: 'Cửa hàng đã liên hệ',
  awaiting_device: 'Chờ nhận máy',
  received: 'Đã nhận máy',
  inspected: 'Đã kiểm tra',
  awaiting_manufacturer: 'Chờ hãng thẩm định',
  approved: 'Đã chấp thuận',
  completed: 'Hoàn tất',
  rejected: 'Bị từ chối',
  cancelled: 'Đã hủy',
}

// Hạn xử lý theo trạng thái. owner: ai đang giữ bước đó (shop, customer, manufacturer)
export const SLA = {
  submitted: { hours: 24, owner: 'shop' },
  contacted: { hours: 120, owner: 'customer' },
  awaiting_device: { hours: 240, owner: 'customer' },
  received: { hours: 48, owner: 'shop' },
  inspected: { hours: 24, owner: 'shop' },
  awaiting_manufacturer: { hours: 480, owner: 'manufacturer' },
  approved: { hours: 72, owner: 'shop' },
}

export const SLA_OWNER_LABELS = { shop: 'Cửa hàng', customer: 'Khách hàng', manufacturer: 'Hãng' }

// Cách xử lý máy sau khi nhận lại từ khách
export const DISPOSITIONS = {
  restock: 'Nhập lại kho bán như mới',
  openbox: 'Bán lại dạng đã mở hộp',
  refurbish: 'Đem đi sửa hoặc làm mới',
  return_supplier: 'Trả nhà cung cấp',
  scrap: 'Loại bỏ',
}
