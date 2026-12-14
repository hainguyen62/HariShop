import ExcelJS from 'exceljs'
import { resolveVat, vnDateString } from './vat.js'

const MONEY = '#,##0'
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } }

const styleHeader = (row) => {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  row.fill = HEADER_FILL
  row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  row.height = 24
}

const splitGross = (gross, ratePct) => {
  const g = Math.round(Number(gross) || 0)
  const net = Math.round(g / (1 + ratePct / 100))
  return { gross: g, net, vat: g - net }
}

const dateText = (d) => (d ? vnDateString(new Date(d)) : '')

// Chuẩn hóa dữ liệu thành các dòng báo cáo, mỗi dòng đã có thuế suất, tiền chưa thuế và tiền thuế
export const buildVatReportRows = ({ orders, refunds, settings, now = new Date() }) => {
  const orderRows = orders.map((o) => {
    const { ratePct, taxDate } = resolveVat(o, settings, now)
    return { code: o.orderCode || String(o._id), customer: o.shippingAddress?.fullName || '', deliveredAt: o.deliveredAt, taxDate, ratePct, ...splitGross(o.totalPrice, ratePct) }
  })
  const refundRows = refunds.map((r) => {
    const { ratePct, taxDate } = resolveVat(r.order || {}, settings, now)
    return { code: r.code || '', orderCode: r.order?.orderCode || '', completedAt: r.completedAt, taxDate, ratePct, ...splitGross(r.amount, ratePct) }
  })
  return { orderRows, refundRows }
}

export const buildVatReportWorkbook = ({ label, settings, summary, orderRows, refundRows, invoices }) => {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'HariShop'
  wb.created = new Date()
  const none = summary.mode === 'none'

  // Sheet 1: tổng hợp
  const s1 = wb.addWorksheet('Tổng hợp')
  s1.columns = [{ width: 24 }, { width: 12 }, { width: 20 }, { width: 18 }, { width: 20 }, { width: 18 }]
  s1.addRow([`BÁO CÁO THUẾ GTGT - ${label}`]).font = { bold: true, size: 14 }
  s1.addRow([none ? 'Chế độ: không tách thuế GTGT' : 'Chế độ: tách thuế GTGT (phương pháp khấu trừ)'])
  s1.addRow(['Doanh thu thuần là đơn giao thành công trừ tiền đã hoàn qua đổi trả. Giá bán đã gồm thuế, thuế tính theo mức thuế tại ngày giao hàng. Số ước tính để tham khảo, không thay thế tờ khai của kế toán.'])
  s1.mergeCells('A3:F3')
  s1.getRow(3).alignment = { wrapText: true, vertical: 'top' }
  s1.getRow(3).height = 45
  s1.addRow([])
  const head = s1.addRow(['Thuế suất', 'Số đơn', 'Doanh thu (gồm thuế)', 'Đã hoàn', 'Doanh thu chưa thuế', 'Thuế GTGT'])
  styleHeader(head)
  summary.byRate.forEach((r) => s1.addRow([none ? 'Không tách thuế' : `${r.ratePct}%`, r.orderCount, r.gross, r.refunded, r.net, r.vat]))
  const total = s1.addRow(['Tổng cộng', summary.orderCount, summary.gross, summary.refunded, summary.net, summary.vat])
  total.font = { bold: true }
  s1.addRow([])
  s1.addRow(['Doanh thu thuần (gồm thuế)', '', summary.netRevenue]).font = { bold: true }
  ;[3, 4, 5, 6].forEach((c) => { s1.getColumn(c).numFmt = MONEY })

  // Sheet 2: chi tiết đơn
  const s2 = wb.addWorksheet('Chi tiết đơn')
  s2.columns = [
    { header: 'STT', key: 'stt', width: 6 }, { header: 'Mã đơn', key: 'code', width: 30 }, { header: 'Khách hàng', key: 'customer', width: 24 },
    { header: 'Ngày giao', key: 'deliveredAt', width: 14 }, { header: 'Ngày tính thuế', key: 'taxDate', width: 14 }, { header: 'Thuế suất (%)', key: 'ratePct', width: 12 },
    { header: 'Tiền gồm thuế', key: 'gross', width: 18 }, { header: 'Chưa thuế', key: 'net', width: 18 }, { header: 'Thuế GTGT', key: 'vat', width: 16 },
  ]
  styleHeader(s2.getRow(1))
  s2.views = [{ state: 'frozen', ySplit: 1 }]
  orderRows.forEach((r, i) => s2.addRow({ stt: i + 1, ...r, deliveredAt: dateText(r.deliveredAt), taxDate: dateText(r.taxDate), ratePct: none ? 0 : r.ratePct }))
  ;['gross', 'net', 'vat'].forEach((k) => { s2.getColumn(k).numFmt = MONEY })

  // Sheet 3: hoàn trả
  const s3 = wb.addWorksheet('Hoàn trả')
  s3.columns = [
    { header: 'STT', key: 'stt', width: 6 }, { header: 'Mã yêu cầu', key: 'code', width: 22 }, { header: 'Mã đơn gốc', key: 'orderCode', width: 30 },
    { header: 'Ngày hoàn tất', key: 'completedAt', width: 14 }, { header: 'Thuế suất (%)', key: 'ratePct', width: 12 },
    { header: 'Tiền hoàn (gồm thuế)', key: 'gross', width: 20 }, { header: 'Chưa thuế', key: 'net', width: 18 }, { header: 'Thuế GTGT', key: 'vat', width: 16 },
  ]
  styleHeader(s3.getRow(1))
  s3.views = [{ state: 'frozen', ySplit: 1 }]
  refundRows.forEach((r, i) => s3.addRow({ stt: i + 1, ...r, completedAt: dateText(r.completedAt), ratePct: none ? 0 : r.ratePct }))
  ;['gross', 'net', 'vat'].forEach((k) => { s3.getColumn(k).numFmt = MONEY })

  // Sheet 4: hóa đơn VAT đã phát hành trong kỳ
  const s4 = wb.addWorksheet('Hóa đơn VAT đã phát hành')
  s4.columns = [
    { header: 'STT', key: 'stt', width: 6 }, { header: 'Số hóa đơn', key: 'invoiceNo', width: 14 }, { header: 'Ký hiệu', key: 'series', width: 12 },
    { header: 'Ngày phát hành', key: 'issuedAt', width: 14 }, { header: 'Mã đơn', key: 'orderCode', width: 30 }, { header: 'Người mua', key: 'buyer', width: 26 },
    { header: 'Mã số thuế', key: 'taxCode', width: 16 }, { header: 'Thuế suất (%)', key: 'vatRate', width: 12 }, { header: 'Chưa thuế', key: 'net', width: 18 },
    { header: 'Thuế GTGT', key: 'vat', width: 16 }, { header: 'Tổng tiền', key: 'gross', width: 18 }, { header: 'Ghi chú', key: 'note', width: 28 },
  ]
  styleHeader(s4.getRow(1))
  s4.views = [{ state: 'frozen', ySplit: 1 }]
  invoices.forEach((inv, i) => s4.addRow({
    stt: i + 1, invoiceNo: inv.invoiceNo, series: inv.series, issuedAt: dateText(inv.issuedAt), orderCode: inv.order?.orderCode || '',
    buyer: inv.buyer?.name || '', taxCode: inv.buyer?.taxCode || '', vatRate: inv.vatMode === 'none' ? 0 : inv.vatRate,
    net: inv.totals?.net || 0, vat: inv.totals?.vat || 0, gross: inv.totals?.gross || 0, note: inv.isSimulated ? 'Hóa đơn mô phỏng, không có giá trị pháp lý' : '',
  }))
  ;['net', 'vat', 'gross'].forEach((k) => { s4.getColumn(k).numFmt = MONEY })
  return wb
}
