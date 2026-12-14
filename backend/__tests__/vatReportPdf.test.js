import { buildVatReportPdf } from '../utils/vatReportPdf.js'

const summary = { mode: 'deduction', byRate: [{ ratePct: 8, orderCount: 1, gross: 108, refunded: 0, net: 100, vat: 8 }], orderCount: 1, gross: 108, refunded: 0, net: 100, vat: 8, netRevenue: 108 }

describe('buildVatReportPdf', () => {
  it('tạo được PDF có nhiều trang khi nhiều dòng', async () => {
    const orderRows = Array.from({ length: 80 }, (_, i) => ({ code: `HS-${i}`, customer: 'A', deliveredAt: '2026-12-05', taxDate: '2026-12-05', ratePct: 8, gross: 108, net: 100, vat: 8 }))
    const buf = await buildVatReportPdf({ label: 'Tháng 12/2026', summary, orderRows, refundRows: [], invoices: [] })
    expect(buf.subarray(0, 4).toString()).toBe('%PDF')
    expect(buf.toString('latin1').match(/\/Type \/Page\b/g).length).toBeGreaterThan(1)
  })

  it('chạy được khi không có dữ liệu', async () => {
    const buf = await buildVatReportPdf({ label: 'Quý 1/2027', summary: { ...summary, byRate: [] }, orderRows: [], refundRows: [], invoices: undefined })
    expect(buf.length).toBeGreaterThan(500)
  })
})
