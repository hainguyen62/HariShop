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

export const STATUS_COLORS = {
  submitted: '#ffd166',
  contacted: '#6cc4ff',
  awaiting_device: '#6cc4ff',
  received: '#6cc4ff',
  inspected: '#b79cff',
  awaiting_manufacturer: '#b79cff',
  approved: '#4cdb80',
  completed: '#4cdb80',
  rejected: '#ff6b6b',
  cancelled: '#8a8fa3',
}

export const KIND_LABELS = { return: 'Đổi trả', warranty: 'Bảo hành' }

export const REASON_LABELS = {
  defect: 'Máy lỗi do nhà sản xuất',
  wrong_item: 'Giao sai mẫu hoặc sai màu',
  transit_damage: 'Hỏng trong quá trình vận chuyển',
  changed_mind: 'Đổi ý',
  other: 'Lý do khác',
}

export const GROUP_LABELS = {
  maybe_warranty: 'Có thể bảo hành',
  check: 'Cần kiểm tra',
  unlikely: 'Thường không bảo hành',
  return: 'Đổi trả',
}

export const OUTCOME_LABELS = {
  exchange_or_refund: 'Đổi máy mới hoặc hoàn tiền toàn bộ',
  refund: 'Hoàn tiền',
  warranty_repair: 'Bảo hành miễn phí (sửa, thay linh kiện hoặc đổi máy)',
  quote_repair: 'Ngoài phạm vi bảo hành, báo giá sửa chữa',
  no_fault: 'Không phát hiện lỗi, trả máy cho khách',
  pending_manufacturer: 'Cần hãng thẩm định',
  rejected: 'Từ chối',
}

export const APPEARANCE_LABELS = {
  perfect: 'Nguyên vẹn',
  light_scratch: 'Trầy xước nhẹ',
  dent_bent: 'Cấn móp hoặc cong khung',
  water: 'Có dấu hiệu vào nước',
}

export const TECH_LABELS = {
  hardware_defect: 'Lỗi phần cứng do nhà sản xuất',
  software_defect: 'Lỗi phần mềm gốc',
  not_defect: 'Không phát hiện lỗi',
  needs_manufacturer: 'Cần hãng thẩm định',
  user_caused: 'Do người dùng (rơi vỡ, vào nước, can thiệp)',
}

export const PAYER_LABELS = { shop: 'HariShop chịu', customer: 'Khách chịu' }

export const money = (n) => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`
export const dateTime = (d) => (d ? new Date(d).toLocaleString('vi-VN') : '')

export const DISPOSITION_LABELS = {
  restock: 'Nhập lại kho bán như mới',
  openbox: 'Bán lại dạng đã mở hộp',
  refurbish: 'Đem đi sửa hoặc làm mới',
  return_supplier: 'Trả nhà cung cấp',
  scrap: 'Loại bỏ',
}

export const REFUND_STATUS_LABELS = { none: 'Chưa có khoản hoàn', pending: 'Chờ chuyển khoản', paid: 'Đã chuyển khoản' }

export const SLA_OWNER_LABELS = { shop: 'Cửa hàng', customer: 'Khách', manufacturer: 'Hãng' }

export const hoursText = (h) => {
  const n = Math.abs(Number(h) || 0)
  return n >= 48 ? `${Math.round(n / 24)} ngày` : `${n} giờ`
}

export const dateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '')
