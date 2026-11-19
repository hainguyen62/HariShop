import { checkEligibility, computeSettlement, canTransition, prelimGroup, shippingPayers, unitPaidPrice, slaFor, slaState, suggestDisposition, isRefundOutcome, validBankAccount } from '../utils/returnLogic.js'

const DAY = 24 * 60 * 60 * 1000
const now = new Date('2026-11-20T00:00:00Z')
const order = (daysAgo, extra = {}) => ({
  _id: 'o1', isDelivered: true, isCancelled: false, deliveredAt: new Date(now - daysAgo * DAY),
  itemsPrice: 20000000, voucherDiscount: 0,
  orderItems: [{ product: 'p1', price: 20000000, warrantyMonths: 12 }], ...extra,
})
const unit = { _id: 'u1', product: 'p1', soldOrder: 'o1' }

describe('checkEligibility', () => {
  it('cho đổi trả trong 7 ngày, đúng ngày thứ 7', () => {
    expect(checkEligibility({ order: order(7), unit, kind: 'return', now }).ok).toBe(true)
  })
  it('từ chối đổi trả ngày thứ 8', () => {
    expect(checkEligibility({ order: order(8), unit, kind: 'return', now }).ok).toBe(false)
  })
  it('đơn chưa giao hoặc đã hủy', () => {
    expect(checkEligibility({ order: order(1, { isDelivered: false }), unit, kind: 'return', now }).ok).toBe(false)
    expect(checkEligibility({ order: order(1, { isCancelled: true }), unit, kind: 'return', now }).ok).toBe(false)
  })
  it('máy không thuộc đơn', () => {
    expect(checkEligibility({ order: order(1), unit: { ...unit, soldOrder: 'khac' }, kind: 'return', now }).ok).toBe(false)
  })
  it('bảo hành còn hạn và hết hạn', () => {
    expect(checkEligibility({ order: order(100), unit, kind: 'warranty', now }).ok).toBe(true)
    expect(checkEligibility({ order: order(400), unit, kind: 'warranty', now }).ok).toBe(false)
  })
  it('đơn cũ chưa có máy vẫn tra theo dòng sản phẩm', () => {
    expect(checkEligibility({ order: order(2), unit: null, itemIndex: 0, kind: 'return', now }).ok).toBe(true)
    expect(checkEligibility({ order: order(2), unit: null, itemIndex: 5, kind: 'return', now }).ok).toBe(false)
  })
})

describe('computeSettlement', () => {
  const base = { appearance: 'perfect', missingAccessories: [], boxComplete: true, sealed: false, imeiMatches: true, technicalResult: '' }
  it('đổi ý đã khui trừ 20%, thiếu sạc trừ thêm 2%', () => {
    const s = computeSettlement({ kind: 'return', reason: 'changed_mind', inspection: { ...base, missingAccessories: ['sạc'] }, price: 20000000 })
    expect(s.feePercent).toBe(22)
    expect(s.feeAmount).toBe(4400000)
    expect(s.refundAmount).toBe(15600000)
  })
  it('đổi ý còn nguyên seal không mất phí', () => {
    const s = computeSettlement({ kind: 'return', reason: 'changed_mind', inspection: { ...base, sealed: true }, price: 20000000 })
    expect(s.refundAmount).toBe(20000000)
  })
  it('trầy nhẹ cộng thêm 10%', () => {
    const s = computeSettlement({ kind: 'return', reason: 'changed_mind', inspection: { ...base, appearance: 'light_scratch' }, price: 10000000 })
    expect(s.feePercent).toBe(30)
  })
  it('phí không vượt 100%', () => {
    const s = computeSettlement({ kind: 'return', reason: 'changed_mind', inspection: { ...base, missingAccessories: new Array(50).fill('x') }, price: 1000000 })
    expect(s.feePercent).toBe(100)
    expect(s.refundAmount).toBe(0)
  })
  it('lỗi nhà sản xuất hoàn đủ, không phí', () => {
    const s = computeSettlement({ kind: 'return', reason: 'defect', inspection: { ...base, technicalResult: 'hardware_defect' }, price: 20000000 })
    expect(s.outcome).toBe('exchange_or_refund')
    expect(s.refundAmount).toBe(20000000)
  })
  it('IMEI không khớp bị từ chối', () => {
    expect(computeSettlement({ kind: 'warranty', reason: 'defect', inspection: { ...base, imeiMatches: false }, price: 1 }).outcome).toBe('rejected')
  })
  it('vào nước: bảo hành báo giá, đổi ý từ chối', () => {
    expect(computeSettlement({ kind: 'warranty', reason: 'defect', inspection: { ...base, appearance: 'water' }, price: 1 }).outcome).toBe('quote_repair')
    expect(computeSettlement({ kind: 'return', reason: 'changed_mind', inspection: { ...base, appearance: 'water' }, price: 1 }).outcome).toBe('rejected')
  })
  it('chờ hãng và không phát hiện lỗi', () => {
    expect(computeSettlement({ kind: 'warranty', reason: 'defect', inspection: { ...base, technicalResult: 'needs_manufacturer' }, price: 1 }).outcome).toBe('pending_manufacturer')
    expect(computeSettlement({ kind: 'warranty', reason: 'defect', inspection: { ...base, technicalResult: 'not_defect' }, price: 1 }).outcome).toBe('no_fault')
  })
  it('bảo hành lỗi phần cứng được sửa miễn phí', () => {
    expect(computeSettlement({ kind: 'warranty', reason: 'defect', inspection: { ...base, technicalResult: 'hardware_defect' }, price: 1 }).outcome).toBe('warranty_repair')
  })
})

describe('luồng trạng thái và hàm phụ', () => {
  it('chuyển hợp lệ và sai thứ tự', () => {
    expect(canTransition('submitted', 'contacted')).toBe(true)
    expect(canTransition('submitted', 'completed')).toBe(false)
    expect(canTransition('approved', 'completed')).toBe(true)
    expect(canTransition('completed', 'submitted')).toBe(false)
  })
  it('nhóm sơ bộ lấy mức nặng nhất', () => {
    expect(prelimGroup(['camera'])).toBe('maybe_warranty')
    expect(prelimGroup(['camera', 'screen_fault'])).toBe('check')
    expect(prelimGroup(['camera', 'water'])).toBe('unlikely')
    expect(prelimGroup([], 'changed_mind')).toBe('return')
  })
  it('ai chịu cước', () => {
    expect(shippingPayers({ kind: 'return', reason: 'defect', daysSinceDelivery: 2 })).toEqual({ toShop: 'shop', toCustomer: 'shop' })
    expect(shippingPayers({ kind: 'return', reason: 'changed_mind', daysSinceDelivery: 2 })).toEqual({ toShop: 'customer', toCustomer: 'customer' })
    expect(shippingPayers({ kind: 'warranty', reason: 'defect', daysSinceDelivery: 100 })).toEqual({ toShop: 'customer', toCustomer: 'shop' })
  })
  it('giá thực sau voucher chia theo tỷ lệ', () => {
    expect(unitPaidPrice({ itemsPrice: 20000000, voucherDiscount: 2000000 }, { price: 20000000 })).toBe(18000000)
    expect(unitPaidPrice({ itemsPrice: 0, voucherDiscount: 0 }, { price: 500 })).toBe(500)
  })
})

describe('SLA', () => {
  it('đặt hạn 24 giờ cho yêu cầu mới gửi, thuộc về cửa hàng', () => {
    const s = slaFor('submitted', now)
    expect(s.owner).toBe('shop')
    expect(s.dueAt.getTime() - now.getTime()).toBe(24 * 60 * 60 * 1000)
  })
  it('trạng thái kết thúc không có hạn', () => {
    expect(slaFor('completed', now)).toBe(null)
    expect(slaFor('rejected', now)).toBe(null)
  })
  it('báo quá hạn sau mốc dueAt', () => {
    const req = { status: 'submitted', sla: { dueAt: new Date(now.getTime() - 3 * 60 * 60 * 1000), owner: 'shop' } }
    expect(slaState(req, now).overdue).toBe(true)
    expect(slaState(req, now).hoursLeft).toBe(-3)
  })
  it('chưa quá hạn khi còn thời gian, hoặc yêu cầu đã đóng', () => {
    const open = { status: 'received', sla: { dueAt: new Date(now.getTime() + 5 * 60 * 60 * 1000), owner: 'shop' } }
    expect(slaState(open, now).overdue).toBe(false)
    const closed = { status: 'completed', sla: { dueAt: new Date(now.getTime() - 60 * 60 * 1000), owner: 'shop' } }
    expect(slaState(closed, now).overdue).toBe(false)
  })
})

describe('suggestDisposition', () => {
  const base = { sealed: true, boxComplete: true, appearance: 'perfect', missingAccessories: [], technicalResult: '' }
  it('máy còn seal, đủ hộp thì nhập lại kho', () => {
    expect(suggestDisposition({ inspection: base, outcome: 'refund' })).toBe('restock')
  })
  it('đã mở hộp thì bán dạng open box', () => {
    expect(suggestDisposition({ inspection: { ...base, sealed: false }, outcome: 'refund' })).toBe('openbox')
    expect(suggestDisposition({ inspection: { ...base, missingAccessories: ['Sạc'] }, outcome: 'refund' })).toBe('openbox')
  })
  it('lỗi kỹ thuật thì trả nhà cung cấp, vào nước hoặc cấn móp thì loại bỏ', () => {
    expect(suggestDisposition({ inspection: { ...base, technicalResult: 'hardware_defect' }, outcome: 'exchange_or_refund' })).toBe('return_supplier')
    expect(suggestDisposition({ inspection: { ...base, appearance: 'water' }, outcome: 'refund' })).toBe('scrap')
  })
  it('bảo hành sửa chữa không đổi trạng thái kho', () => {
    expect(suggestDisposition({ inspection: base, outcome: 'warranty_repair' })).toBe('')
  })
})

describe('hoàn tiền', () => {
  it('nhận diện kết quả có hoàn tiền', () => {
    expect(isRefundOutcome('refund')).toBe(true)
    expect(isRefundOutcome('exchange_or_refund')).toBe(true)
    expect(isRefundOutcome('warranty_repair')).toBe(false)
  })
  it('kiểm tra thông tin tài khoản nhận tiền', () => {
    expect(validBankAccount({ bankName: 'Vietcombank', accountNumber: '0123456789', accountHolder: 'NGUYEN VAN A' })).toBe(true)
    expect(validBankAccount({ bankName: 'Vietcombank', accountNumber: '12ab', accountHolder: 'A' })).toBe(false)
    expect(validBankAccount({ bankName: '', accountNumber: '0123456789', accountHolder: 'A' })).toBe(false)
  })
})
