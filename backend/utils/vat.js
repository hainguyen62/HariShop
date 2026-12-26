// Thuế suất GTGT theo thời gian: bảng mức thuế có ngày bắt đầu, admin sửa được trên giao diện
const VN_OFFSET_MS = 7 * 60 * 60 * 1000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export const MODES = ['deduction', 'none']

// Mặc định theo Luật Thuế GTGT 48/2024/QH15 (10%) và Nghị quyết 204/2025/QH15 cùng Nghị định 174/2025/NĐ-CP (giảm còn 8% từ 01/7/2025 đến hết 31/12/2026)
export const DEFAULT_RATES = [
  { from: '2000-01-01', ratePct: 10, note: 'Thuế suất phổ thông theo Luật Thuế GTGT 48/2024/QH15' },
  { from: '2025-07-01', ratePct: 8, note: 'Giảm 2% theo Nghị quyết 204/2025/QH15 và Nghị định 174/2025/NĐ-CP, đến hết 31/12/2026' },
  { from: '2027-01-01', ratePct: 10, note: 'Hết thời hạn giảm thuế, về mức phổ thông (sửa tại đây nếu được gia hạn)' },
]

export const vnDateString = (d) => new Date(new Date(d).getTime() + VN_OFFSET_MS).toISOString().slice(0, 10)

// Mức thuế áp dụng tại một ngày: dòng có ngày bắt đầu lớn nhất nhưng không sau ngày đó, ngày sớm hơn mọi dòng thì lấy dòng đầu
export const rateAt = (rates, date) => {
  const list = [...(rates && rates.length ? rates : DEFAULT_RATES)].sort((a, b) => a.from.localeCompare(b.from))
  const day = vnDateString(date)
  let hit = list[0]
  for (const r of list) if (r.from <= day) hit = r
  return hit
}

// Ngày tính thuế là lúc giao hàng; chưa giao thì là lúc lập hóa đơn. Đơn cũ đã giao nhưng thiếu ngày giao thì lấy ngày thanh toán hoặc ngày đặt
export const taxDateOf = (order, now = new Date()) => {
  if (order.deliveredAt) return order.deliveredAt
  if (order.status === 'delivered' || order.isDelivered) return order.paidAt || order.createdAt || now
  return now
}

export const resolveVat = (order, settings, now = new Date()) => {
  const mode = settings && settings.mode === 'none' ? 'none' : 'deduction'
  const taxDate = taxDateOf(order, now)
  if (mode === 'none') return { mode, ratePct: 0, note: '', taxDate }
  const hit = rateAt(settings && settings.rates, taxDate)
  return { mode, ratePct: hit.ratePct, note: hit.note || '', taxDate }
}

// Kiểm tra dữ liệu admin gửi lên, trả về { ok, errors, value }
export const validateTaxSettings = (input = {}) => {
  const errors = []
  const mode = input.mode === 'none' ? 'none' : 'deduction'
  const raw = Array.isArray(input.rates) ? input.rates : []
  if (raw.length === 0) errors.push('Cần ít nhất một mức thuế')
  if (raw.length > 20) errors.push('Tối đa 20 dòng mức thuế')

  const rates = []
  const seen = new Set()
  for (const r of raw.slice(0, 20)) {
    const from = String(r.from || '').trim()
    const ratePct = Number(r.ratePct)
    const parsed = new Date(`${from}T00:00:00Z`)
    if (!DATE_RE.test(from) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== from) {
      errors.push(`Ngày bắt đầu không hợp lệ: ${from || '(trống)'}`)
      continue
    }
    if (!Number.isFinite(ratePct) || ratePct < 0 || ratePct > 20) {
      errors.push(`Thuế suất phải từ 0 đến 20%: ${r.ratePct}`)
      continue
    }
    if (seen.has(from)) {
      errors.push(`Trùng ngày bắt đầu ${from}`)
      continue
    }
    seen.add(from)
    rates.push({ from, ratePct, note: String(r.note || '').trim().slice(0, 200) })
  }
  rates.sort((a, b) => a.from.localeCompare(b.from))
  return { ok: errors.length === 0, errors, value: { mode, rates } }
}

// Tổng hợp doanh thu và thuế GTGT của một danh sách đơn, mỗi đơn tính theo mức thuế tại ngày tính thuế của nó
export const summarizeVat = (orders, settings, now = new Date()) => {
  const byRate = new Map()
  let gross = 0
  let net = 0
  let vat = 0
  for (const order of orders) {
    const { ratePct } = resolveVat(order, settings, now)
    const g = Math.round(Number(order.totalPrice) || 0)
    const n = Math.round(g / (1 + ratePct / 100))
    const row = byRate.get(ratePct) || { ratePct, orderCount: 0, gross: 0, net: 0, vat: 0 }
    row.orderCount += 1
    row.gross += g
    row.net += n
    row.vat += g - n
    byRate.set(ratePct, row)
    gross += g
    net += n
    vat += g - n
  }
  return {
    mode: settings && settings.mode === 'none' ? 'none' : 'deduction',
    orderCount: orders.length,
    gross,
    net,
    vat,
    byRate: [...byRate.values()].sort((a, b) => a.ratePct - b.ratePct),
  }
}

// Doanh thu thuần và thuế GTGT của kỳ: đơn giao thành công trừ tiền đã hoàn cho khách qua đổi trả
// refunds: [{ amount, order }], thuế của khoản hoàn tính theo ngày tính thuế của đơn gốc
export const summarizeRevenueVat = (orders, refunds, settings, now = new Date()) => {
  const rows = new Map()
  const rowOf = (ratePct) => {
    if (!rows.has(ratePct)) rows.set(ratePct, { ratePct, orderCount: 0, gross: 0, refunded: 0, netRevenue: 0, net: 0, vat: 0 })
    return rows.get(ratePct)
  }
  const netOf = (g, ratePct) => Math.round(g / (1 + ratePct / 100))
  const t = { gross: 0, refunded: 0, netRevenue: 0, net: 0, vat: 0 }

  for (const order of orders) {
    const { ratePct } = resolveVat(order, settings, now)
    const g = Math.round(Number(order.totalPrice) || 0)
    const n = netOf(g, ratePct)
    const row = rowOf(ratePct)
    row.orderCount += 1
    row.gross += g
    row.net += n
    row.vat += g - n
    t.gross += g
    t.net += n
    t.vat += g - n
  }
  for (const refund of refunds) {
    const { ratePct } = resolveVat(refund.order || {}, settings, now)
    const g = Math.round(Number(refund.amount) || 0)
    const n = netOf(g, ratePct)
    const row = rowOf(ratePct)
    row.refunded += g
    row.net -= n
    row.vat -= g - n
    t.refunded += g
    t.net -= n
    t.vat -= g - n
  }
  const list = [...rows.values()].sort((a, b) => a.ratePct - b.ratePct)
  list.forEach((row) => { row.netRevenue = row.gross - row.refunded })
  t.netRevenue = t.gross - t.refunded
  return {
    mode: settings && settings.mode === 'none' ? 'none' : 'deduction',
    orderCount: orders.length,
    refundCount: refunds.length,
    ...t,
    byRate: list,
  }
}
