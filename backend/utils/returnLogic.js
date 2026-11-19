import { RETURN_POLICY, CONDITIONS, SLA } from '../config/returnPolicy.js'
import { computeWarrantyStatus } from './warranty.js'

const DAY_MS = 24 * 60 * 60 * 1000

export const OPEN_STATUSES = ['submitted', 'contacted', 'awaiting_device', 'received', 'inspected', 'awaiting_manufacturer', 'approved']

const TRANSITIONS = {
  submitted: ['contacted', 'rejected', 'cancelled'],
  contacted: ['awaiting_device', 'rejected', 'cancelled'],
  awaiting_device: ['received', 'cancelled'],
  received: ['inspected'],
  inspected: ['awaiting_manufacturer', 'approved', 'rejected'],
  awaiting_manufacturer: ['inspected', 'approved', 'rejected'],
  approved: ['completed'],
  completed: [],
  rejected: [],
  cancelled: [],
}

export const canTransition = (from, to) => (TRANSITIONS[from] || []).includes(to)

const fail = (reason) => ({ ok: false, reason })

// Tìm dòng sản phẩm trong đơn ứng với máy hoặc chỉ số dòng
export const findOrderItem = (order, { unit, itemIndex }) => {
  if (unit) return (order.orderItems || []).find((i) => String(i.product) === String(unit.product)) || null
  return (order.orderItems || [])[itemIndex] || null
}

// Giá thực của một máy sau khi chia đều voucher theo tỷ lệ giá trị dòng hàng
export const unitPaidPrice = (order, item) => {
  if (!item) return 0
  const items = Number(order.itemsPrice) || 0
  const discount = Number(order.voucherDiscount) || 0
  if (items <= 0 || discount <= 0) return item.price
  return Math.max(Math.round(item.price * (1 - discount / items)), 0)
}

export function checkEligibility({ order, unit, itemIndex, kind, now = new Date() }) {
  if (!order || order.isCancelled) return fail('Đơn hàng đã bị hủy')
  if (!order.isDelivered || !order.deliveredAt) return fail('Đơn hàng chưa giao thành công')
  if (unit && String(unit.soldOrder) !== String(order._id)) return fail('Máy không thuộc đơn hàng này')
  const item = findOrderItem(order, { unit, itemIndex })
  if (!item) return fail('Không tìm thấy sản phẩm trong đơn hàng')

  const days = Math.floor((now - new Date(order.deliveredAt)) / DAY_MS)
  if (kind === 'return') {
    if (days > RETURN_POLICY.returnDays) return fail(`Đã quá hạn đổi trả ${RETURN_POLICY.returnDays} ngày`)
  } else if (kind === 'warranty') {
    const w = computeWarrantyStatus(item, order, now)
    if (w.status !== 'active') return fail('Máy đã hết hạn bảo hành')
  } else {
    return fail('Loại yêu cầu không hợp lệ')
  }
  return { ok: true, daysSinceDelivery: days, item }
}

const GROUP_RANK = { unlikely: 3, check: 2, maybe_warranty: 1, return: 0 }

// Nhóm sơ bộ lấy mức nặng nhất trong các mục khách tick
export const prelimGroup = (codes = [], reason = '') => {
  const groups = codes.map((c) => (CONDITIONS.find((x) => x.code === c) || {}).group).filter(Boolean)
  if (groups.length === 0) return reason === 'changed_mind' || reason === 'wrong_item' ? 'return' : 'check'
  return groups.sort((a, b) => GROUP_RANK[b] - GROUP_RANK[a])[0]
}

const clampPercent = (n) => Math.min(Math.max(n, 0), 100)

// Quyết định cách xử lý và số tiền sau khi nhân viên kiểm tra máy
export function computeSettlement({ kind, reason, inspection, price }) {
  const i = inspection || {}
  const missing = (i.missingAccessories || []).length

  if (i.imeiMatches === false) return { outcome: 'rejected', reason: 'IMEI không khớp với máy đã bán', feePercent: 0, feeAmount: 0, refundAmount: 0 }

  const damaged = i.appearance === 'water' || i.appearance === 'dent_bent'
  const userCaused = i.technicalResult === 'user_caused'

  if (i.technicalResult === 'needs_manufacturer') return { outcome: 'pending_manufacturer', feePercent: 0, feeAmount: 0, refundAmount: 0 }

  if (kind === 'warranty') {
    if (damaged || userCaused) return { outcome: 'quote_repair', reason: 'Lỗi ngoài phạm vi bảo hành, báo giá sửa chữa', feePercent: 0, feeAmount: 0, refundAmount: 0 }
    if (i.technicalResult === 'not_defect') return { outcome: 'no_fault', reason: 'Không phát hiện lỗi, trả máy cho khách', feePercent: 0, feeAmount: 0, refundAmount: 0 }
    return { outcome: 'warranty_repair', feePercent: 0, feeAmount: 0, refundAmount: 0 }
  }

  if (reason !== 'changed_mind') {
    if (reason === 'defect' && i.technicalResult === 'not_defect') return { outcome: 'no_fault', reason: 'Không phát hiện lỗi, trả máy cho khách', feePercent: 0, feeAmount: 0, refundAmount: 0 }
    if (damaged || userCaused) return { outcome: 'rejected', reason: 'Máy hư hỏng do người dùng nên không đổi trả theo lỗi nhà sản xuất', feePercent: 0, feeAmount: 0, refundAmount: 0 }
    return { outcome: 'exchange_or_refund', feePercent: 0, feeAmount: 0, refundAmount: price }
  }

  if (damaged) return { outcome: 'rejected', reason: 'Máy cấn móp, cong khung hoặc vào nước không được đổi ý', feePercent: 0, feeAmount: 0, refundAmount: 0 }

  let percent = i.sealed && i.boxComplete ? RETURN_POLICY.feeSealedPercent : RETURN_POLICY.feeOpenedPercent
  if (i.appearance === 'light_scratch') percent += RETURN_POLICY.feeScratchPercent
  percent += missing * RETURN_POLICY.feePerAccessoryPercent
  percent = clampPercent(percent)
  const feeAmount = Math.round((price * percent) / 100)
  return { outcome: 'refund', feePercent: percent, feeAmount, refundAmount: Math.max(price - feeAmount, 0) }
}

// Ai chịu cước từng chiều, dùng để hiển thị và hoàn cước cho khách
export function shippingPayers({ kind, reason, daysSinceDelivery }) {
  const withinReturn = daysSinceDelivery <= RETURN_POLICY.returnDays
  if (kind === 'return' && reason !== 'changed_mind') return { toShop: 'shop', toCustomer: 'shop' }
  if (kind === 'return') return { toShop: 'customer', toCustomer: 'customer' }
  if (kind === 'warranty' && withinReturn && reason === 'defect') return { toShop: 'shop', toCustomer: 'shop' }
  return { toShop: 'customer', toCustomer: 'shop' }
}

// Hạn xử lý của trạng thái mới, null khi trạng thái không có hạn (đã kết thúc)
export const slaFor = (status, from = new Date()) => {
  const rule = SLA[status]
  if (!rule) return null
  return { dueAt: new Date(from.getTime() + rule.hours * 60 * 60 * 1000), owner: rule.owner }
}

export const slaState = (request, now = new Date()) => {
  const due = request && request.sla && request.sla.dueAt ? new Date(request.sla.dueAt) : null
  if (!due || !OPEN_STATUSES.includes(request.status)) return { overdue: false, owner: '', hoursLeft: null }
  const ms = due.getTime() - now.getTime()
  return { overdue: ms < 0, owner: request.sla.owner || '', hoursLeft: Math.round(ms / (60 * 60 * 1000)) }
}

const REFUND_OUTCOMES = ['refund', 'exchange_or_refund']

// Gợi ý cách xử lý máy nhận về dựa trên kết quả kiểm tra, admin có thể đổi khi hoàn tất
export const suggestDisposition = ({ inspection, outcome }) => {
  if (!REFUND_OUTCOMES.includes(outcome)) return ''
  const i = inspection || {}
  if (i.technicalResult === 'hardware_defect' || i.technicalResult === 'software_defect') return 'return_supplier'
  if (i.appearance === 'water' || i.appearance === 'dent_bent') return 'scrap'
  if (i.sealed && i.boxComplete && i.appearance === 'perfect' && !(i.missingAccessories || []).length) return 'restock'
  return 'openbox'
}

export const isRefundOutcome = (outcome) => REFUND_OUTCOMES.includes(outcome)

export const validBankAccount = (a = {}) =>
  !!(String(a.bankName || '').trim() && /^\d{6,20}$/.test(String(a.accountNumber || '').trim()) && String(a.accountHolder || '').trim())
