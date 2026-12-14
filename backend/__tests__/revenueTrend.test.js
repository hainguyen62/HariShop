import { pickGranularity, buildTrendPoints } from '../utils/revenueTrend.js'
import { resolvePeriodRange } from '../utils/reportPeriod.js'

describe('revenueTrend', () => {
  it('chọn cách gom theo loại kỳ', () => {
    const d = (s) => new Date(s)
    expect(pickGranularity('month', d('2026-12-01'), d('2026-12-31'))).toBe('day')
    expect(pickGranularity('quarter', d('2026-10-01'), d('2026-12-31'))).toBe('month')
    expect(pickGranularity('year', d('2026-01-01'), d('2026-12-31'))).toBe('month')
    expect(pickGranularity('custom', d('2026-12-01'), d('2026-12-20'))).toBe('day')
    expect(pickGranularity('custom', d('2026-01-01'), d('2026-12-20'))).toBe('month')
  })

  it('quý 4 có đúng 3 mốc tháng, điền 0 cho tháng không có đơn', () => {
    const { start, end } = resolvePeriodRange({ period: 'quarter', quarter: 4, year: 2026 })
    const pts = buildTrendPoints({ start, end, granularity: 'month', rows: [{ _id: '2026-11', revenue: 500, orders: 2 }] })
    expect(pts.map((p) => p.key)).toEqual(['2026-10', '2026-11', '2026-12'])
    expect(pts.map((p) => p.revenue)).toEqual([0, 500, 0])
    expect(pts[0].label).toBe('10/2026')
  })

  it('tháng 12 có 31 mốc ngày, năm có 12 mốc tháng', () => {
    const m = resolvePeriodRange({ period: 'month', month: 12, year: 2026 })
    const days = buildTrendPoints({ ...m, granularity: 'day', rows: [{ _id: '2026-12-05', revenue: 100, orders: 1 }] })
    expect(days).toHaveLength(31)
    expect(days[4]).toMatchObject({ key: '2026-12-05', label: '05/12', revenue: 100 })
    const y = resolvePeriodRange({ period: 'year', year: 2026 })
    expect(buildTrendPoints({ ...y, granularity: 'month', rows: [] })).toHaveLength(12)
  })
})
