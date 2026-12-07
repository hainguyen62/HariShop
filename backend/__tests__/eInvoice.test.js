import { validateBuyer, splitVat, buildInvoiceLines, canIssue, canCancel, mockInvoiceNo } from '../utils/eInvoice.js'

const order = {
  orderItems: [
    { name: 'iPhone 18 Pro 256GB', color: 'Titan đen', qty: 1, price: 30000000 },
    { name: 'Ốp lưng', color: '', qty: 2, price: 150000 },
  ],
  voucherDiscount: 500000,
  deliveryFee: 30000,
  totalPrice: 29830000,
}

describe('validateBuyer', () => {
  it('cá nhân chỉ cần họ tên', () => {
    const r = validateBuyer({ type: 'personal', name: ' Nguyễn Văn A ' })
    expect(r.ok).toBe(true)
    expect(r.value.name).toBe('Nguyễn Văn A')
    expect(r.value.taxCode).toBe('')
  })

  it('công ty cần tên, mã số thuế đúng định dạng và địa chỉ', () => {
    expect(validateBuyer({ type: 'company', name: 'Cty A' }).ok).toBe(false)
    expect(validateBuyer({ type: 'company', name: 'Cty A', taxCode: '12345', address: 'HCM' }).ok).toBe(false)
    expect(validateBuyer({ type: 'company', name: 'Cty A', taxCode: '0312345678', address: 'HCM' }).ok).toBe(true)
    expect(validateBuyer({ type: 'company', name: 'Cty A', taxCode: '0312345678-001', address: 'HCM' }).ok).toBe(true)
  })

  it('email sai thì báo lỗi, email đúng được chuẩn hóa chữ thường', () => {
    expect(validateBuyer({ name: 'A', email: 'abc' }).ok).toBe(false)
    expect(validateBuyer({ name: 'A', email: 'A@Mail.com' }).value.email).toBe('a@mail.com')
  })

  it('loại không rõ coi là cá nhân', () => {
    expect(validateBuyer({ type: 'khac', name: 'A' }).value.type).toBe('personal')
  })
})

describe('splitVat', () => {
  it('tách VAT từ giá đã gồm thuế, net cộng vat bằng gross', () => {
    const r = splitVat(11000000, 10)
    expect(r).toEqual({ net: 10000000, vat: 1000000, gross: 11000000 })
    const odd = splitVat(29999999, 10)
    expect(odd.net + odd.vat).toBe(29999999)
  })

  it('giá trị âm (giảm giá) vẫn khớp', () => {
    const r = splitVat(-500000, 10)
    expect(r.net + r.vat).toBe(-500000)
    expect(r.net).toBeLessThan(0)
  })
})

describe('buildInvoiceLines', () => {
  it('có dòng sản phẩm, giảm giá âm và phí vận chuyển, tổng khớp totalPrice', () => {
    const { lines, totals } = buildInvoiceLines(order, 10)
    expect(lines.map((l) => l.name)).toEqual(['iPhone 18 Pro 256GB (Titan đen)', 'Ốp lưng', 'Giảm giá voucher', 'Phí vận chuyển'])
    expect(totals.gross).toBe(order.totalPrice)
    expect(totals.net + totals.vat).toBe(totals.gross)
  })

  it('tổng lệch thì thêm dòng điều chỉnh để khớp đúng số khách đã trả', () => {
    const { lines, totals } = buildInvoiceLines({ ...order, totalPrice: 29800000 }, 10)
    expect(lines[lines.length - 1].name).toBe('Điều chỉnh khác')
    expect(totals.gross).toBe(29800000)
  })

  it('thuế suất khác được áp dụng', () => {
    const { totals } = buildInvoiceLines({ orderItems: [{ name: 'A', qty: 1, price: 10800000 }], totalPrice: 10800000 }, 8)
    expect(totals.net).toBe(10000000)
    expect(totals.vat).toBe(800000)
  })
})

describe('trạng thái hóa đơn', () => {
  it('chỉ phát hành khi requested hoặc failed, chỉ hủy khi issued', () => {
    expect(['requested', 'failed'].every(canIssue)).toBe(true)
    expect(['issuing', 'issued', 'cancelled'].some(canIssue)).toBe(false)
    expect(canCancel('issued')).toBe(true)
    expect(['requested', 'issuing', 'failed', 'cancelled'].some(canCancel)).toBe(false)
  })

  it('số hóa đơn mô phỏng đủ 7 chữ số', () => {
    expect(mockInvoiceNo(42)).toBe('0000042')
  })
})
