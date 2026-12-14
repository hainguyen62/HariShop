import PDFDocument from 'pdfkit'
import path from 'path'
import { fileURLToPath } from 'url'
import { formatMoney } from './invoice.js'
import { vnDateString } from './vat.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FONT_REGULAR = path.join(__dirname, '../assets/fonts/BeVietnamPro-Regular.ttf')
const FONT_BOLD = path.join(__dirname, '../assets/fonts/BeVietnamPro-Bold.ttf')

const dateText = (d) => (d ? vnDateString(new Date(d)) : '')

// Vẽ bảng có tiêu đề lặp lại ở mỗi trang
const drawTable = (doc, columns, rows, { totalRow } = {}) => {
  const left = doc.page.margins.left
  const width = doc.page.width - left - doc.page.margins.right
  const sum = columns.reduce((s, c) => s + c.w, 0)
  const cols = columns.map((c) => ({ ...c, px: (c.w / sum) * width }))
  const head = () => {
    const y = doc.y
    doc.rect(left, y, width, 20).fill('#1f3a5f')
    doc.fillColor('#fff').font('VN-Bold').fontSize(8.5)
    let x = left
    cols.forEach((c) => { doc.text(c.label, x + 3, y + 6, { width: c.px - 6, align: c.align || 'left', lineBreak: false }); x += c.px })
    doc.fillColor('#000').y = y + 22
  }
  const line = (cells, bold) => {
    const heights = cells.map((t, i) => doc.heightOfString(String(t), { width: cols[i].px - 6 }))
    const h = Math.max(...heights, 11) + 5
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) { doc.addPage(); head() }
    const y = doc.y
    doc.font(bold ? 'VN-Bold' : 'VN').fontSize(8.5).fillColor('#000')
    let x = left
    cells.forEach((t, i) => { doc.text(String(t), x + 3, y + 2, { width: cols[i].px - 6, align: cols[i].align || 'left' }); x += cols[i].px })
    doc.moveTo(left, y + h).lineTo(left + width, y + h).lineWidth(0.3).strokeColor('#cccccc').stroke()
    doc.y = y + h
  }
  head()
  if (!rows.length) doc.font('VN').fontSize(9).fillColor('#444').text('Không có dữ liệu trong kỳ', left + 3, doc.y + 4)
  rows.forEach((r) => line(r))
  if (totalRow) line(totalRow, true)
  doc.x = left
}

const section = (doc, title) => {
  if (doc.y > doc.page.height - 140) doc.addPage()
  doc.moveDown(1).font('VN-Bold').fontSize(11).fillColor('#000').text(title).moveDown(0.4)
}

// Báo cáo thuế GTGT của kỳ dạng PDF, cùng nội dung với bản Excel
export const buildVatReportPdf = ({ label, summary, orderRows, refundRows, invoices }) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 })
    doc.registerFont('VN', FONT_REGULAR)
    doc.registerFont('VN-Bold', FONT_BOLD)
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
    const none = summary.mode === 'none'
    const R = { align: 'right' }
    const rate = (r) => (none ? 'Không tách' : `${r}%`)

    doc.font('VN-Bold').fontSize(16).text(`BÁO CÁO THUẾ GTGT - ${label}`, { align: 'center' })
    doc.font('VN').fontSize(9).fillColor('#444').moveDown(0.3)
      .text(none ? 'Chế độ: không tách thuế GTGT' : 'Chế độ: tách thuế GTGT (phương pháp khấu trừ)', { align: 'center' })
    doc.moveDown(0.3).text('Doanh thu thuần là đơn giao thành công trừ tiền đã hoàn qua đổi trả. Giá bán đã gồm thuế, thuế tính theo mức thuế tại ngày giao hàng. Số ước tính để tham khảo, không thay thế tờ khai của kế toán.', { align: 'center' })
    doc.fillColor('#000')

    section(doc, '1. Tổng hợp theo thuế suất')
    drawTable(doc, [
      { label: 'Thuế suất', w: 14 }, { label: 'Số đơn', w: 8, ...R }, { label: 'Doanh thu (gồm thuế)', w: 20, ...R },
      { label: 'Đã hoàn', w: 16, ...R }, { label: 'Doanh thu chưa thuế', w: 20, ...R }, { label: 'Thuế GTGT', w: 16, ...R },
    ], summary.byRate.map((r) => [rate(r.ratePct), r.orderCount, formatMoney(r.gross), formatMoney(r.refunded), formatMoney(r.net), formatMoney(r.vat)]),
    { totalRow: ['Tổng cộng', summary.orderCount, formatMoney(summary.gross), formatMoney(summary.refunded), formatMoney(summary.net), formatMoney(summary.vat)] })
    doc.moveDown(0.6).font('VN-Bold').fontSize(10).fillColor('#000').text(`Doanh thu thuần (gồm thuế): ${formatMoney(summary.netRevenue)}`)

    section(doc, '2. Chi tiết đơn hàng')
    drawTable(doc, [
      { label: 'STT', w: 5 }, { label: 'Mã đơn', w: 18 }, { label: 'Khách hàng', w: 18 }, { label: 'Ngày giao', w: 11 }, { label: 'Ngày tính thuế', w: 11 },
      { label: 'Thuế suất', w: 8, ...R }, { label: 'Tiền gồm thuế', w: 13, ...R }, { label: 'Chưa thuế', w: 13, ...R }, { label: 'Thuế GTGT', w: 12, ...R },
    ], orderRows.map((r, i) => [i + 1, r.code, r.customer, dateText(r.deliveredAt), dateText(r.taxDate), none ? '0%' : `${r.ratePct}%`, formatMoney(r.gross), formatMoney(r.net), formatMoney(r.vat)]))

    section(doc, '3. Hoàn trả')
    drawTable(doc, [
      { label: 'STT', w: 5 }, { label: 'Mã yêu cầu', w: 16 }, { label: 'Mã đơn gốc', w: 18 }, { label: 'Ngày hoàn tất', w: 12 },
      { label: 'Thuế suất', w: 8, ...R }, { label: 'Tiền hoàn', w: 14, ...R }, { label: 'Chưa thuế', w: 14, ...R }, { label: 'Thuế GTGT', w: 13, ...R },
    ], refundRows.map((r, i) => [i + 1, r.code, r.orderCode, dateText(r.completedAt), none ? '0%' : `${r.ratePct}%`, formatMoney(r.gross), formatMoney(r.net), formatMoney(r.vat)]))

    section(doc, '4. Hóa đơn điện tử đã phát hành trong kỳ')
    drawTable(doc, [
      { label: 'STT', w: 5 }, { label: 'Số HĐ', w: 9 }, { label: 'Ký hiệu', w: 9 }, { label: 'Ngày', w: 10 }, { label: 'Mã đơn', w: 14 }, { label: 'Người mua', w: 14 },
      { label: 'Mã số thuế', w: 11 }, { label: 'Thuế suất', w: 9, ...R }, { label: 'Chưa thuế', w: 11, ...R }, { label: 'Thuế GTGT', w: 10, ...R }, { label: 'Tổng tiền', w: 11, ...R },
    ], (invoices || []).map((v, i) => [i + 1, v.invoiceNo, v.series, dateText(v.issuedAt), v.order?.orderCode || '', v.buyer?.name || '', v.buyer?.taxCode || '',
      v.vatMode === 'none' ? '0%' : `${v.vatRate}%`, formatMoney(v.totals?.net || 0), formatMoney(v.totals?.vat || 0), formatMoney(v.totals?.gross || 0)]))
    if ((invoices || []).some((v) => v.isSimulated)) doc.moveDown(0.5).font('VN').fontSize(8.5).fillColor('#c0392b').text('Có hóa đơn mô phỏng dùng để thử nghiệm, không có giá trị pháp lý.')
    doc.end()
  })
