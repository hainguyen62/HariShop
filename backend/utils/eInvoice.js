// Logic thuần cho hóa đơn điện tử: kiểm tra người mua, tách VAT, dựng dòng hóa đơn, trạng thái
export const STATUSES = ['requested', 'issuing', 'issued', 'failed', 'cancelled']

export const canIssue = (status) => status === 'requested' || status === 'failed'
export const canCancel = (status) => status === 'issued'

const TAX_CODE_RE = /^\d{10}(-\d{3})?$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Trả về { ok, errors, value }, mã số thuế chỉ kiểm tra định dạng (10 số, có thể kèm -xxx của chi nhánh)
export const validateBuyer = (input = {}) => {
  const type = input.type === 'company' ? 'company' : 'personal'
  const name = String(input.name || '').trim().slice(0, 200)
  const taxCode = String(input.taxCode || '').trim()
  const address = String(input.address || '').trim().slice(0, 300)
  const email = String(input.email || '').trim().toLowerCase()
  const errors = []

  if (!name) errors.push(type === 'company' ? 'Thiếu tên công ty' : 'Thiếu họ tên người mua')
  if (type === 'company') {
    if (!TAX_CODE_RE.test(taxCode)) errors.push('Mã số thuế gồm 10 chữ số (có thể kèm -xxx của chi nhánh)')
    if (!address) errors.push('Thiếu địa chỉ công ty')
  }
  if (email && !EMAIL_RE.test(email)) errors.push('Email không hợp lệ')

  return { ok: errors.length === 0, errors, value: { type, name, taxCode: type === 'company' ? taxCode : '', address, email } }
}

// Giá bán đã gồm VAT: net = gross / (1 + rate), làm tròn đồng, phần chênh là VAT
export const splitVat = (gross, ratePct = 10) => {
  const g = Math.round(Number(gross) || 0)
  const net = Math.round(g / (1 + ratePct / 100))
  return { net, vat: g - net, gross: g }
}

// Dòng hóa đơn: từng sản phẩm, giảm giá voucher (âm), phí vận chuyển, và dòng điều chỉnh nếu tổng không khớp totalPrice
export const buildInvoiceLines = (order, ratePct = 10) => {
  const raw = []
  for (const it of order.orderItems || []) {
    const qty = Number(it.qty) || 0
    const unit = Number(it.price) || 0
    raw.push({ name: `${it.name}${it.color ? ` (${it.color})` : ''}`, qty, unitGross: unit, gross: unit * qty })
  }
  const discount = Number(order.voucherDiscount) || 0
  if (discount > 0) raw.push({ name: 'Giảm giá voucher', qty: 1, unitGross: -discount, gross: -discount })
  const ship = Number(order.deliveryFee) || Number(order.shippingPrice) || 0
  if (ship > 0) raw.push({ name: 'Phí vận chuyển', qty: 1, unitGross: ship, gross: ship })

  const target = Math.round(Number(order.totalPrice) || 0)
  const diff = target - raw.reduce((s, l) => s + l.gross, 0)
  if (diff !== 0) raw.push({ name: 'Điều chỉnh khác', qty: 1, unitGross: diff, gross: diff })

  const lines = raw.map((l) => ({ ...l, vatRate: ratePct, ...splitVat(l.gross, ratePct) }))
  const totals = lines.reduce((t, l) => ({ net: t.net + l.net, vat: t.vat + l.vat, gross: t.gross + l.gross }), { net: 0, vat: 0, gross: 0 })
  return { lines, totals }
}

// Số hóa đơn mô phỏng, tách rõ khỏi số hóa đơn thật của nhà cung cấp
export const mockInvoiceNo = (seq) => String(seq).padStart(7, '0')
