import { DEFAULT_RATES, rateAt, resolveVat, summarizeRevenueVat, summarizeVat, taxDateOf, validateTaxSettings, vnDateString } from '../utils/vat.js'

describe('rateAt với bảng mặc định', () => {
  it('trước 01/7/2025 là 10%, từ 01/7/2025 đến hết 31/12/2026 là 8%, từ 01/01/2027 là 10%', () => {
    expect(rateAt(DEFAULT_RATES, new Date('2025-06-30T10:00:00+07:00')).ratePct).toBe(10)
    expect(rateAt(DEFAULT_RATES, new Date('2025-07-01T00:00:00+07:00')).ratePct).toBe(8)
    expect(rateAt(DEFAULT_RATES, new Date('2026-12-31T23:59:00+07:00')).ratePct).toBe(8)
    expect(rateAt(DEFAULT_RATES, new Date('2027-01-01T00:00:00+07:00')).ratePct).toBe(10)
  })

  it('tính theo ngày giờ Việt Nam, không theo UTC', () => {
    expect(vnDateString(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01-01')
    expect(rateAt(DEFAULT_RATES, new Date('2026-12-31T20:00:00Z')).ratePct).toBe(10)
  })

  it('ngày sớm hơn mọi dòng thì lấy dòng đầu, bảng rỗng dùng mặc định', () => {
    expect(rateAt([{ from: '2030-01-01', ratePct: 5, note: '' }], new Date('2026-01-01')).ratePct).toBe(5)
    expect(rateAt([], new Date('2026-08-01')).ratePct).toBe(8)
  })

  it('admin thêm dòng mới (gia hạn giảm thuế) thì có hiệu lực', () => {
    const rates = [...DEFAULT_RATES, { from: '2027-01-01', ratePct: 8, note: 'gia hạn' }].filter((r, i, a) => !(r.from === '2027-01-01' && r.ratePct === 10 && a.some((x) => x.note === 'gia hạn')))
    expect(rateAt(rates, new Date('2027-03-01T12:00:00+07:00')).ratePct).toBe(8)
  })
})

describe('resolveVat', () => {
  const settings = { mode: 'deduction', rates: DEFAULT_RATES }

  it('ngày tính thuế là ngày giao, chưa giao thì ngày lập hóa đơn', () => {
    expect(taxDateOf({ deliveredAt: 'a', paidAt: 'b', createdAt: 'c' })).toBe('a')
    expect(taxDateOf({ paidAt: 'b', createdAt: 'c' }, 'now')).toBe('now')
    expect(taxDateOf({ status: 'delivered', createdAt: 'c' })).toBe('c')
  })

  it('đơn giao cuối 2026 xuất hóa đơn đầu 2027 vẫn theo mức của ngày giao', () => {
    const order = { deliveredAt: new Date('2026-12-30T10:00:00+07:00') }
    expect(resolveVat(order, settings, new Date('2027-01-05')).ratePct).toBe(8)
  })

  it('chế độ không tách VAT thì thuế suất 0 và không có ghi chú', () => {
    const r = resolveVat({ deliveredAt: new Date('2026-08-01') }, { mode: 'none', rates: DEFAULT_RATES })
    expect(r).toMatchObject({ mode: 'none', ratePct: 0, note: '' })
  })

  it('ghi chú căn cứ pháp lý đi kèm mức 8%', () => {
    const r = resolveVat({ deliveredAt: new Date('2026-08-01') }, settings)
    expect(r.note).toContain('204/2025/QH15')
  })
})

describe('validateTaxSettings', () => {
  it('chấp nhận bảng hợp lệ và sắp theo ngày', () => {
    const r = validateTaxSettings({ mode: 'deduction', rates: [{ from: '2027-01-01', ratePct: 10 }, { from: '2025-07-01', ratePct: '8', note: ' x ' }] })
    expect(r.ok).toBe(true)
    expect(r.value.rates.map((x) => x.from)).toEqual(['2025-07-01', '2027-01-01'])
    expect(r.value.rates[0]).toEqual({ from: '2025-07-01', ratePct: 8, note: 'x' })
  })

  it('từ chối bảng rỗng, ngày sai, thuế suất ngoài 0 đến 20 và ngày trùng', () => {
    expect(validateTaxSettings({ rates: [] }).ok).toBe(false)
    expect(validateTaxSettings({ rates: [{ from: '01/01/2027', ratePct: 8 }] }).ok).toBe(false)
    expect(validateTaxSettings({ rates: [{ from: '2027-02-30', ratePct: 8 }] }).ok).toBe(false)
    expect(validateTaxSettings({ rates: [{ from: '2027-01-01', ratePct: 25 }] }).ok).toBe(false)
    expect(validateTaxSettings({ rates: [{ from: '2027-01-01', ratePct: -1 }] }).ok).toBe(false)
    expect(validateTaxSettings({ rates: [{ from: '2027-01-01', ratePct: 8 }, { from: '2027-01-01', ratePct: 10 }] }).ok).toBe(false)
  })

  it('chế độ lạ coi là khấu trừ', () => {
    expect(validateTaxSettings({ mode: 'abc', rates: [{ from: '2027-01-01', ratePct: 8 }] }).value.mode).toBe('deduction')
  })
})

describe('summarizeVat', () => {
  const settings = { mode: 'deduction', rates: DEFAULT_RATES }
  const order = (totalPrice, deliveredAt) => ({ totalPrice, deliveredAt: new Date(deliveredAt) })

  test('mỗi đơn tính theo thuế suất tại ngày giao và gộp theo mức thuế', () => {
    const r = summarizeVat([order(10800000, '2026-08-01T05:00:00Z'), order(1080000, '2026-09-10T05:00:00Z'), order(1100000, '2027-02-01T05:00:00Z')], settings)
    expect(r.orderCount).toBe(3)
    expect(r.gross).toBe(12980000)
    expect(r.byRate.map((x) => x.ratePct)).toEqual([8, 10])
    expect(r.byRate[0]).toMatchObject({ orderCount: 2, gross: 11880000, net: 11000000, vat: 880000 })
    expect(r.byRate[1]).toMatchObject({ orderCount: 1, gross: 1100000, net: 1000000, vat: 100000 })
    expect(r.net + r.vat).toBe(r.gross)
  })

  test('chế độ không tách VAT cho thuế bằng 0', () => {
    const r = summarizeVat([order(5000000, '2026-08-01T05:00:00Z')], { mode: 'none', rates: DEFAULT_RATES })
    expect(r).toMatchObject({ mode: 'none', gross: 5000000, net: 5000000, vat: 0 })
  })

  test('danh sách rỗng', () => {
    expect(summarizeVat([], settings)).toMatchObject({ orderCount: 0, gross: 0, net: 0, vat: 0, byRate: [] })
  })
})

describe('summarizeRevenueVat', () => {
  const settings = { mode: 'deduction', rates: DEFAULT_RATES }
  const order = (totalPrice, deliveredAt) => ({ totalPrice, deliveredAt: new Date(deliveredAt) })

  test('trừ tiền hoàn theo thuế suất của đơn gốc', () => {
    const orders = [order(10800000, '2026-08-01T05:00:00Z'), order(1100000, '2027-02-01T05:00:00Z')]
    const refunds = [{ amount: 5400000, order: order(10800000, '2026-08-01T05:00:00Z') }]
    const r = summarizeRevenueVat(orders, refunds, settings)
    expect(r).toMatchObject({ orderCount: 2, refundCount: 1, gross: 11900000, refunded: 5400000, netRevenue: 6500000 })
    expect(r.byRate[0]).toMatchObject({ ratePct: 8, gross: 10800000, refunded: 5400000, netRevenue: 5400000, net: 5000000, vat: 400000 })
    expect(r.byRate[1]).toMatchObject({ ratePct: 10, net: 1000000, vat: 100000 })
    expect(r.net + r.vat).toBe(r.netRevenue)
  })

  test('khoản hoàn thiếu thông tin đơn gốc vẫn tính được', () => {
    const r = summarizeRevenueVat([], [{ amount: 1080000 }], settings, new Date('2026-09-01T05:00:00Z'))
    expect(r.refunded).toBe(1080000)
    expect(r.vat).toBe(-80000)
  })

  test('chế độ không tách VAT', () => {
    const r = summarizeRevenueVat([order(5000000, '2026-08-01T05:00:00Z')], [{ amount: 1000000, order: order(5000000, '2026-08-01T05:00:00Z') }], { mode: 'none', rates: DEFAULT_RATES })
    expect(r).toMatchObject({ mode: 'none', netRevenue: 4000000, net: 4000000, vat: 0 })
  })
})
