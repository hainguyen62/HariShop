import { computeFlashSale } from './flashSale.js'
import { colorPriceOf } from './colorPricing.js'

// Kiểm tra các trường bắt buộc, trả { valid: true } hoặc { valid: false, status, message }
export function validateOrderInput({ orderItems, shippingAddress, paymentMethod }) {
  if (!orderItems || !Array.isArray(orderItems) || orderItems.length === 0) {
    return { valid: false, status: 400, message: 'No order items' }
  }
  if (!shippingAddress) {
    return { valid: false, status: 400, message: 'Shipping address required' }
  }

  const addr = shippingAddress
  if (!addr.fullName?.trim())  return { valid: false, status: 400, message: 'Full name required' }
  if (!addr.phone?.trim())     return { valid: false, status: 400, message: 'Phone number required' }
  if (!addr.province?.trim())  return { valid: false, status: 400, message: 'Province required' }
  if (!addr.ward?.trim())      return { valid: false, status: 400, message: 'Ward required' }
  if (!addr.detail?.trim())    return { valid: false, status: 400, message: 'Address detail required' }
  if (!paymentMethod?.trim())  return { valid: false, status: 400, message: 'Payment method required' }

  return { valid: true }
}

// So giá trong DB (theo đúng màu) với giá khách gửi, trả danh sách sản phẩm lệch giá
export function findPriceMismatches(orderItems, productMap) {
  const mismatches = []

  for (const item of orderItems) {
    const p = productMap[item.product?.toString()]
    if (!p) continue // sản phẩm không còn tồn tại — controller tự xử lý riêng nếu cần

    const { isFlashSaleActive, salePrice } = computeFlashSale(p, item.color)
    const currentPrice = isFlashSaleActive ? salePrice : colorPriceOf(p, item.color)

    if (currentPrice !== item.price) {
      mismatches.push({ name: item.name, oldPrice: item.price, newPrice: currentPrice })
    }
  }

  return mismatches
}

// Tổng khối lượng: dùng số frontend gửi nếu > 0, không thì tự tính từ orderItems
export function computeTotalWeight(orderItems, frontendTotalWeight) {
  const computed = Array.isArray(orderItems)
    ? orderItems.reduce((sum, item) => sum + (item.weight || 0) * (item.qty || 0), 0)
    : 0

  return frontendTotalWeight > 0 ? Number(frontendTotalWeight) : computed
}

// Số giảm giá frontend gửi phải khớp số backend tự tính, lệch tối đa 1đ
export function voucherDiscountMatches(submittedDiscount, expectedDiscount) {
  return Math.abs(Number(submittedDiscount || 0) - expectedDiscount) <= 1
}

export const MAX_ITEM_QTY = 50
export const MAX_DELIVERY_FEE = 2000000

// Mỗi dòng hàng cần mã sản phẩm hợp lệ và số lượng nguyên dương, chặn qty âm làm cộng ngược tồn kho
export function validateOrderItems(orderItems) {
  for (const item of orderItems || []) {
    if (!/^[a-f0-9]{24}$/i.test(String(item?.product || ''))) {
      return { valid: false, status: 400, message: 'Mã sản phẩm trong đơn không hợp lệ' }
    }
    const qty = item.qty
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_ITEM_QTY) {
      return { valid: false, status: 400, message: `Số lượng mỗi sản phẩm phải là số nguyên từ 1 đến ${MAX_ITEM_QTY}` }
    }
  }
  return { valid: true }
}

// Tạm tính do server tính từ giá đã đối chiếu với DB, không dùng số client gửi
export function computeItemsPrice(orderItems) {
  return (orderItems || []).reduce((sum, item) => sum + Number(item.price) * item.qty, 0)
}

// Phí ship lấy từ báo giá hãng vận chuyển ở bước trước, ở đây chỉ chặn giá trị phi lý
export function isValidDeliveryFee(fee) {
  const n = Number(fee)
  return Number.isFinite(n) && Number.isInteger(n) && n >= 0 && n <= MAX_DELIVERY_FEE
}

// Tổng tiền phải bằng tạm tính + phí ship - giảm giá, lệch tối đa 1đ
export function expectedTotal({ itemsPrice, deliveryFee, discountAmount }) {
  return Number(itemsPrice) + Number(deliveryFee || 0) - Number(discountAmount || 0)
}

export function totalMatches(submittedTotal, expected) {
  return Math.abs(Number(submittedTotal) - expected) <= 1
}

// Mã chuyển khoản có dạng TT + 6 số, khớp với bộ lọc của webhook SePay
export const TRANSFER_CODE_RE = /^TT\d{6}$/

export function randomTransferCode() {
  return 'TT' + String(Math.floor(100000 + Math.random() * 900000))
}

// Dùng mã client gửi nếu đúng dạng và chưa ai dùng, ngược lại cấp mã mới chưa trùng
export async function allocateTransferCode(requested, isTaken, maxTries = 20) {
  const wanted = String(requested || '').trim().toUpperCase()
  if (TRANSFER_CODE_RE.test(wanted) && !(await isTaken(wanted))) return wanted
  for (let i = 0; i < maxTries; i += 1) {
    const code = randomTransferCode()
    if (!(await isTaken(code))) return code
  }
  throw new Error('Không cấp được mã chuyển khoản, vui lòng thử lại')
}
