import { bucketWeekly, forecastDemand, reorderAdvice, priceTrend, backtestMae, mean, reconstructStock, correctStockouts, variantAdvice } from '../utils/forecast.js'

const DAY = 24 * 60 * 60 * 1000

describe('bucketWeekly', () => {
  it('gom theo tuần, tuần cũ nhất đứng đầu', () => {
    const now = new Date('2026-10-05T00:00:00Z')
    const events = [
      { date: new Date(now - 1 * DAY), qty: 2 },
      { date: new Date(now - 8 * DAY), qty: 3 },
      { date: new Date(now - 20 * DAY), qty: 1 },
      { date: new Date(now - 100 * DAY), qty: 9 },
    ]
    expect(bucketWeekly(events, now, 4)).toEqual([0, 1, 3, 2])
  })
})

describe('forecastDemand', () => {
  it('chuỗi không có bán trả về 0', () => {
    const r = forecastDemand([0, 0, 0, 0, 0])
    expect(r.nextWeek).toBe(0)
    expect(r.method).toBe('none')
  })
  it('chuỗi ổn định cho dự báo gần mức trung bình', () => {
    const r = forecastDemand([5, 5, 5, 5, 5, 5, 5, 5])
    expect(r.nextWeek).toBeCloseTo(5, 0)
    expect(r.confidence).toBe('cao')
  })
  it('chuỗi tăng đều được Holt bắt xu hướng', () => {
    const series = [2, 4, 6, 8, 10, 12, 14, 16]
    const r = forecastDemand(series)
    expect(r.method).toBe('holt')
    expect(r.nextWeek).toBeGreaterThan(16)
  })
  it('dữ liệu quá ngắn vẫn trả kết quả', () => {
    const r = forecastDemand([3, 5])
    expect(r.nextWeek).toBe(4)
    expect(r.confidence).toBe('thấp')
  })
  it('backtest cần đủ điểm', () => {
    expect(backtestMae([1, 2, 3], (h) => mean(h))).toBeNull()
  })
})

describe('reorderAdvice', () => {
  it('tính điểm đặt hàng và số lượng gợi ý', () => {
    const r = reorderAdvice({ stock: 5, weeklyForecast: 14, series: [14, 14, 14, 14], leadDays: 7, coverDays: 30 })
    expect(r.dailyDemand).toBe(2)
    expect(r.reorderPoint).toBe(14)
    expect(r.suggestedQty).toBe(2 * 37 - 5)
    expect(r.status).toBe('reorder')
  })
  it('hết hàng và tồn thừa', () => {
    expect(reorderAdvice({ stock: 0, weeklyForecast: 7, series: [7, 7, 7], leadDays: 7, coverDays: 30 }).status).toBe('out')
    expect(reorderAdvice({ stock: 500, weeklyForecast: 7, series: [7, 7, 7], leadDays: 7, coverDays: 30 }).status).toBe('overstock')
    expect(reorderAdvice({ stock: 5, weeklyForecast: 0, series: [0, 0], leadDays: 7, coverDays: 30 }).status).toBe('no_demand')
  })
})

describe('priceTrend', () => {
  it('nhận ra giá tăng', () => {
    const pts = [0, 30, 60, 90].map((d, i) => ({ date: new Date(Date.UTC(2026, 0, 1) + d * DAY), price: 10000000 + i * 500000 }))
    const r = priceTrend(pts)
    expect(r.direction).toBe('up')
    expect(r.nextMonthEstimate).toBeGreaterThan(11500000)
  })
  it('giá phẳng và thiếu dữ liệu', () => {
    const flat = [0, 30, 60].map((d) => ({ date: new Date(Date.UTC(2026, 0, 1) + d * DAY), price: 9000000 }))
    expect(priceTrend(flat).direction).toBe('flat')
    expect(priceTrend([{ date: new Date(), price: 1 }]).direction).toBe('unknown')
  })
})

describe('parseMarketCsv', () => {
  it('đọc giá thị trường theo tên hoặc id, bỏ dòng sai', async () => {
    const { parseMarketCsv } = await import('../utils/marketData.js')
    const products = [{ _id: 'a1', name: 'iPhone 15 Pro' }, { _id: 'b2', name: 'Samsung S24' }]
    const csv = [
      'product,date,price',
      'iphone 15 pro,2026-09-01,25000000',
      'b2,2026-09-10,20000000',
      'Không có,2026-09-10,1',
      'iPhone 15 Pro,hỏng,1',
      'iPhone 15 Pro,2026-08-01,24000000',
    ].join('\n')
    const map = parseMarketCsv(csv, products)
    expect(map.get('a1').map((p) => p.price)).toEqual([24000000, 25000000])
    expect(map.get('b2')).toHaveLength(1)
    expect(map.size).toBe(2)
  })
})

describe('generateDemoPlan', () => {
  it('lặp lại được với cùng seed và tạo đủ dữ liệu', async () => {
    const { generateDemoPlan } = await import('../utils/demoData.js')
    const products = [{ price: 20000000 }, { price: 10000000 }]
    const now = new Date('2026-10-05T00:00:00Z')
    const a = generateDemoPlan(products, { now, seed: 3 })
    const b = generateDemoPlan(products, { now, seed: 3 })
    expect(a).toEqual(b)
    expect(a.orders.length).toBeGreaterThan(10)
    expect(a.imports.length).toBe(8)
    expect(a.imports.every((i) => i.cost > 0)).toBe(true)
    expect(a.orders.every((o) => o.date <= now)).toBe(true)
  })
})

describe('forecast nâng cao', () => {
  const now = new Date('2026-10-05T00:00:00Z')

  it('nhu cầu thưa dùng nhóm phương pháp riêng và có Croston', () => {
    const series = [1, 0, 0, 2, 0, 0, 1, 0, 0, 1, 0, 0]
    const r = forecastDemand(series)
    expect(r.pattern.intermittent).toBe(true)
    expect(r.candidates.some((c) => c.id === 'croston')).toBe(true)
    expect(r.candidates.some((c) => c.id === 'holt')).toBe(false)
  })

  it('nhu cầu đều không dùng Croston', () => {
    const r = forecastDemand([5, 6, 5, 4, 5, 6, 5, 5])
    expect(r.pattern.intermittent).toBe(false)
    expect(r.candidates.some((c) => c.id === 'croston')).toBe(false)
  })

  it('trả về RMSE của phương pháp được chọn', () => {
    const r = forecastDemand([4, 6, 5, 7, 4, 6, 5, 6])
    expect(r.rmse).toBeGreaterThan(0)
  })

  it('dựng ngược tồn cuối tuần từ tồn hiện tại', () => {
    const sales = [{ date: new Date(now - 1 * DAY), qty: 2 }, { date: new Date(now - 9 * DAY), qty: 3 }]
    const imports = [{ date: new Date(now - 10 * DAY), qty: 10 }]
    const st = reconstructStock({ currentStock: 4, sales, imports, now, weeks: 3 })
    expect(st.end[2]).toBe(4)
    expect(st.end[1]).toBe(6)
    expect(st.end[0]).toBe(6 + 3 - 10 + 0)
  })

  it('tuần hết hàng được bù bằng mức bán trung bình các tuần còn hàng', () => {
    const series = [6, 6, 0, 0, 6, 6, 6]
    const stock = { start: [9, 9, 3, 0, 0, 9, 9], end: [9, 3, 0, 0, 9, 9, 9] }
    const r = correctStockouts(series, stock)
    expect(r.flags).toEqual([false, false, true, true, true, false, false])
    expect(r.series.slice(2, 4)).toEqual([6, 6])
    expect(r.corrected).toBe(2)
  })

  it('tồn dựng ngược bị âm thì không hiệu chỉnh', () => {
    const series = [5, 5, 0, 5, 5]
    const stock = { start: [1, 1, -3, 1, 1], end: [1, -3, 1, 1, 1] }
    const r = correctStockouts(series, stock)
    expect(r.reliable).toBe(false)
    expect(r.series).toEqual(series)
  })

  it('hiệu chỉnh hết hàng làm dự báo tăng so với số bán thô', () => {
    const raw = [7, 7, 0, 0, 0, 7, 7, 7]
    const stock = { start: [9, 9, 2, 0, 0, 0, 9, 9], end: [9, 2, 0, 0, 0, 9, 9, 9] }
    const fixed = correctStockouts(raw, stock).series
    expect(forecastDemand(fixed).nextWeek).toBeGreaterThan(forecastDemand(raw).nextWeek)
  })

  it('hàng đang về được trừ khỏi số gợi ý nhập và đổi trạng thái', () => {
    const base = { stock: 2, weeklyForecast: 14, series: [14, 14, 14, 14], leadDays: 7, coverDays: 30 }
    const none = reorderAdvice(base)
    const incoming = reorderAdvice({ ...base, onOrder: 40 })
    expect(none.status).toBe('reorder')
    expect(incoming.status).toBe('on_order')
    expect(incoming.suggestedQty).toBe(Math.max(0, none.suggestedQty - 40))
  })

  it('tồn an toàn tăng theo sai số dự báo và độ lệch thời gian giao', () => {
    const base = { stock: 50, weeklyForecast: 14, series: [14, 14, 14, 14], leadDays: 7, coverDays: 30 }
    const calm = reorderAdvice({ ...base, errorSigma: 0 })
    const noisy = reorderAdvice({ ...base, errorSigma: 5 })
    const late = reorderAdvice({ ...base, errorSigma: 0, leadSigmaDays: 3 })
    expect(noisy.safetyStock).toBeGreaterThan(calm.safetyStock)
    expect(late.safetyStock).toBeGreaterThan(calm.safetyStock)
  })

  it('ngưỡng tồn nhiều cấu hình được', () => {
    const base = { stock: 70, weeklyForecast: 7, series: [7, 7, 7], leadDays: 7, coverDays: 30 }
    expect(reorderAdvice({ ...base, overstockDays: 90 }).status).toBe('ok')
    expect(reorderAdvice({ ...base, overstockDays: 60 }).status).toBe('overstock')
  })

  it('hết hàng lâu nhưng từng có bán vẫn báo hết hàng, không phải chưa có nhu cầu', () => {
    const r = reorderAdvice({ stock: 0, weeklyForecast: 0, series: [0, 0, 0], leadDays: 7, coverDays: 30, hadSales: true })
    expect(r.status).toBe('out')
  })

  it('chia theo màu: màu hết hàng cần nhập dù tổng tồn còn nhiều', () => {
    const productAdvice = reorderAdvice({ stock: 25, weeklyForecast: 14, series: [14, 14, 14], leadDays: 7, coverDays: 30 })
    const v = variantAdvice({
      colors: [{ name: 'Đen', countInStock: 0 }, { name: 'Xanh', countInStock: 25 }],
      soldByColor: new Map([['Đen', 30], ['Xanh', 10]]),
      onOrderByColor: new Map(),
      productAdvice, leadDays: 7, coverDays: 30,
    })
    expect(v[0].status).toBe('out')
    expect(v[0].suggestedQty).toBeGreaterThan(0)
    expect(v[1].suggestedQty).toBe(0)
  })

  it('chia theo màu trừ hàng đang về của đúng màu', () => {
    const productAdvice = reorderAdvice({ stock: 0, weeklyForecast: 14, series: [14, 14, 14], leadDays: 7, coverDays: 30 })
    const args = { colors: [{ name: 'Đen', countInStock: 0 }], soldByColor: new Map([['Đen', 10]]), productAdvice, leadDays: 7, coverDays: 30 }
    const before = variantAdvice({ ...args, onOrderByColor: new Map() })[0]
    const after = variantAdvice({ ...args, onOrderByColor: new Map([['Đen', 20]]) })[0]
    expect(after.suggestedQty).toBe(Math.max(0, before.suggestedQty - 20))
  })
})
