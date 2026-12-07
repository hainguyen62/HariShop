import { allocateReceipt, isActiveInbound, remainingOf } from '../utils/inbound.js'
import { buildDemoData } from '../utils/forecastDemo.js'
import { bucketWeekly, forecastDemand, reconstructStock, correctStockouts } from '../utils/forecast.js'

const DAY = 24 * 60 * 60 * 1000
const now = new Date('2026-12-05T03:00:00Z')

describe('inbound', () => {
  it('số còn lại không âm', () => {
    expect(remainingOf({ quantity: 10, receivedQty: 4 })).toBe(6)
    expect(remainingOf({ quantity: 10, receivedQty: 12 })).toBe(0)
  })

  it('đơn đã huỷ, đã nhận đủ hoặc quá hạn lâu không còn tính là đang về', () => {
    expect(isActiveInbound({ status: 'open', quantity: 5, receivedQty: 0 }, now)).toBe(true)
    expect(isActiveInbound({ status: 'cancelled', quantity: 5, receivedQty: 0 }, now)).toBe(false)
    expect(isActiveInbound({ status: 'open', quantity: 5, receivedQty: 5 }, now)).toBe(false)
    expect(isActiveInbound({ status: 'open', quantity: 5, receivedQty: 0, expectedAt: new Date(now - 40 * DAY) }, now)).toBe(false)
    expect(isActiveInbound({ status: 'open', quantity: 5, receivedQty: 0, expectedAt: new Date(now - 10 * DAY) }, now)).toBe(true)
  })

  it('phiếu nhập cấn trừ đơn cũ nhất trước', () => {
    const orders = [
      { _id: 'b', quantity: 10, receivedQty: 0, createdAt: new Date('2026-12-02') },
      { _id: 'a', quantity: 6, receivedQty: 0, createdAt: new Date('2026-12-01') },
    ]
    const u = allocateReceipt(orders, 8)
    expect(u).toEqual([
      { id: 'a', receivedQty: 6, status: 'received' },
      { id: 'b', receivedQty: 2, status: 'open' },
    ])
  })

  it('nhập nhiều hơn số đã đặt thì không vượt quá', () => {
    const u = allocateReceipt([{ _id: 'a', quantity: 3, receivedQty: 0, createdAt: new Date() }], 50)
    expect(u).toEqual([{ id: 'a', receivedQty: 3, status: 'received' }])
  })
})

describe('dữ liệu mẫu', () => {
  const d = buildDemoData({ now })

  it('lặp lại được với cùng seed', () => {
    const again = buildDemoData({ now })
    expect(again.products.map((p) => p.countInStock)).toEqual(d.products.map((p) => p.countInStock))
  })

  it('tồn từng màu không âm và khớp tổng', () => {
    for (const p of d.products) {
      expect(p.colors.every((c) => c.countInStock >= 0)).toBe(true)
      expect(p.countInStock).toBe(p.colors.reduce((s, c) => s + c.countInStock, 0))
    }
  })

  it('tồn dựng ngược từ dữ liệu mẫu không âm (sổ sách nhất quán)', () => {
    for (const p of d.products) {
      const st = reconstructStock({ currentStock: p.countInStock, sales: d.sales.get(p._id), imports: d.imports.get(p._id), now, weeks: 12 })
      expect([...st.start, ...st.end].every((x) => x >= 0)).toBe(true)
    }
  })

  it('sản phẩm bị hết hàng giữa chừng được hiệu chỉnh và dự báo cao hơn số thô', () => {
    const p = d.products.find((x) => x.name.includes('17 Pro Max'))
    const sales = d.sales.get(p._id)
    const raw = bucketWeekly(sales, now, 12)
    const st = reconstructStock({ currentStock: p.countInStock, sales, imports: d.imports.get(p._id), now, weeks: 12 })
    const fix = correctStockouts(raw, st)
    expect(fix.corrected).toBeGreaterThan(0)
    expect(forecastDemand(fix.series).nextWeek).toBeGreaterThan(forecastDemand(raw).nextWeek)
  })

  it('có sản phẩm nhu cầu thưa và có đơn đặt hàng đang về', () => {
    const sparse = d.products.find((x) => x.name.includes('Xiaomi'))
    expect(forecastDemand(bucketWeekly(d.sales.get(sparse._id), now, 12)).pattern.intermittent).toBe(true)
    const incoming = d.products.find((x) => x.name.includes('Realme'))
    expect(d.inbound.get(incoming._id).length).toBeGreaterThan(0)
  })
})
