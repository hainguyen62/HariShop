import ExcelJS from 'exceljs'
import { DEFAULT_RATES, summarizeRevenueVat } from '../utils/vat.js'
import { buildVatReportRows, buildVatReportWorkbook } from '../utils/vatReport.js'

const settings = { mode: 'deduction', rates: DEFAULT_RATES }
const orders = [
  { _id: 'a', orderCode: 'HSO-1', totalPrice: 10800000, deliveredAt: new Date('2026-08-01T05:00:00Z'), shippingAddress: { fullName: 'An' } },
  { _id: 'b', orderCode: 'HSO-2', totalPrice: 1100000, deliveredAt: new Date('2027-02-01T05:00:00Z'), shippingAddress: { fullName: 'Bình' } },
]
const refunds = [{ code: 'RT-1', completedAt: new Date('2026-08-05T05:00:00Z'), amount: 5400000, order: orders[0] }]
const invoices = [{ invoiceNo: '0000001', series: 'C26MAA', issuedAt: new Date('2026-08-02T05:00:00Z'), order: { orderCode: 'HSO-1' }, buyer: { name: 'Cty A', taxCode: '0312345678' }, vatMode: 'deduction', vatRate: 8, totals: { net: 10000000, vat: 800000, gross: 10800000 }, isSimulated: true }]

const roundTrip = async (wb) => {
  const out = new ExcelJS.Workbook()
  await out.xlsx.load(await wb.xlsx.writeBuffer())
  return out
}

describe('báo cáo thuế GTGT xuất Excel', () => {
  test('dựng dòng báo cáo theo thuế suất tại ngày giao', () => {
    const { orderRows, refundRows } = buildVatReportRows({ orders, refunds, settings })
    expect(orderRows.map((r) => [r.code, r.ratePct, r.net, r.vat])).toEqual([['HSO-1', 8, 10000000, 800000], ['HSO-2', 10, 1000000, 100000]])
    expect(refundRows[0]).toMatchObject({ code: 'RT-1', orderCode: 'HSO-1', ratePct: 8, gross: 5400000, net: 5000000, vat: 400000 })
  })

  test('workbook có 4 sheet và số liệu khớp phần tổng hợp', async () => {
    const { orderRows, refundRows } = buildVatReportRows({ orders, refunds, settings })
    const summary = summarizeRevenueVat(orders, refunds.map((r) => ({ amount: r.amount, order: r.order })), settings)
    const wb = await roundTrip(buildVatReportWorkbook({ label: 'Quý 4/2026', settings, summary, orderRows, refundRows, invoices }))
    expect(wb.worksheets.map((s) => s.name)).toEqual(['Tổng hợp', 'Chi tiết đơn', 'Hoàn trả', 'Hóa đơn VAT đã phát hành'])
    expect(wb.getWorksheet('Tổng hợp').getCell('A1').value).toContain('Quý 4/2026')
    expect(wb.getWorksheet('Chi tiết đơn').rowCount).toBe(3)
    expect(wb.getWorksheet('Hoàn trả').getRow(2).getCell(6).value).toBe(5400000)
    const inv = wb.getWorksheet('Hóa đơn VAT đã phát hành').getRow(2)
    expect(inv.getCell(2).value).toBe('0000001')
    expect(inv.getCell(12).value).toContain('mô phỏng')
  })

  test('chế độ không tách thuế ghi thuế suất 0', async () => {
    const none = { mode: 'none', rates: DEFAULT_RATES }
    const { orderRows, refundRows } = buildVatReportRows({ orders, refunds, settings: none })
    const summary = summarizeRevenueVat(orders, [], none)
    const wb = await roundTrip(buildVatReportWorkbook({ label: 'x', settings: none, summary, orderRows, refundRows, invoices: [] }))
    expect(wb.getWorksheet('Chi tiết đơn').getRow(2).getCell(6).value).toBe(0)
    expect(wb.getWorksheet('Hóa đơn VAT đã phát hành').rowCount).toBe(1)
  })
})
