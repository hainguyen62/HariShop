import { jest } from '@jest/globals'
import { PassThrough } from 'stream'
import ExcelJS from 'exceljs'

const chain = (rows) => {
  const q = { populate: () => q, select: () => q, sort: () => q, lean: async () => rows }
  return q
}
const calls = { order: null, refund: null, invoice: null }
const orders = [{ _id: 'a', orderCode: 'HSO-1', totalPrice: 10800000, deliveredAt: new Date('2026-11-05T05:00:00Z'), shippingAddress: { fullName: 'An' } }]
const refundDocs = [{ code: 'RT-1', completedAt: new Date('2026-11-10T05:00:00Z'), refund: { amount: 5400000 }, order: orders[0] }]
const invoiceDocs = [{ invoiceNo: '0000001', series: 'C26MAA', issuedAt: new Date('2026-11-06T05:00:00Z'), order: { orderCode: 'HSO-1' }, buyer: { name: 'Cty A', taxCode: '0312345678' }, vatMode: 'deduction', vatRate: 8, totals: { net: 10000000, vat: 800000, gross: 10800000 }, isSimulated: true }]

jest.unstable_mockModule('../models/orderModel.js', () => ({ default: { find: (q) => { calls.order = q; return chain(orders) } } }))
jest.unstable_mockModule('../models/returnRequestModel.js', () => ({ default: { find: (q) => { calls.refund = q; return chain(refundDocs) } } }))
jest.unstable_mockModule('../models/eInvoiceModel.js', () => ({ default: { find: (q) => { calls.invoice = q; return chain(invoiceDocs) } } }))
jest.unstable_mockModule('../models/taxSettingModel.js', () => ({ default: { findOne: () => ({ lean: async () => null }) } }))

const { getVatSummary, exportVatReport } = await import('../controllers/eInvoiceController.js')

const run = async (fn, query) => {
  const out = new PassThrough()
  const chunks = []
  out.on('data', (c) => chunks.push(c))
  const headers = {}
  out.setHeader = (k, v) => { headers[k] = v }
  out.json = (b) => { out.body = b; out.end() }
  let error = null
  await fn({ query }, out, (e) => { error = e })
  await new Promise((r) => (out.writableEnded ? r() : out.on('end', r)))
  return { out, headers, buffer: Buffer.concat(chunks), error }
}

describe('thống kê và xuất báo cáo thuế GTGT theo kỳ', () => {
  it('tổng hợp lọc đúng kỳ quý 4/2026 và trừ tiền hoàn', async () => {
    const { out } = await run(getVatSummary, { period: 'quarter', quarter: '4', year: '2026' })
    expect(out.body.label).toBe('Quý 4/2026')
    expect(calls.order.deliveredAt.$gte.getMonth()).toBe(9)
    expect(calls.refund.status).toBe('completed')
    expect(out.body).toMatchObject({ gross: 10800000, refunded: 5400000, netRevenue: 5400000, vat: 400000 })
  })

  it('xuất Excel đúng kỳ tùy chọn và có đủ 4 sheet', async () => {
    const { headers, buffer, error } = await run(exportVatReport, { period: 'custom', startDate: '2026-11-01', endDate: '2026-11-30' })
    expect(error).toBeNull()
    expect(headers['Content-Type']).toContain('spreadsheetml')
    expect(headers['Content-Disposition']).toMatch(/^attachment; filename="bao-cao-thue-gtgt-.*\.xlsx"$/)
    expect(calls.invoice.status).toBe('issued')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer)
    expect(wb.worksheets.map((s) => s.name)).toEqual(['Tổng hợp', 'Chi tiết đơn', 'Hoàn trả', 'Hóa đơn VAT đã phát hành'])
    expect(wb.getWorksheet('Chi tiết đơn').getRow(2).getCell(2).value).toBe('HSO-1')
  })
})
