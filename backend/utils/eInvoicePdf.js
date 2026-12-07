import PDFDocument from 'pdfkit'
import path from 'path'
import { fileURLToPath } from 'url'
import { formatMoney } from './invoice.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FONT_REGULAR = path.join(__dirname, '../assets/fonts/BeVietnamPro-Regular.ttf')
const FONT_BOLD = path.join(__dirname, '../assets/fonts/BeVietnamPro-Bold.ttf')

// Bản thể hiện hóa đơn điện tử, hóa đơn mô phỏng có dòng cảnh báo rõ ở đầu trang
export const buildEInvoicePdf = (inv) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 })
    doc.registerFont('VN', FONT_REGULAR)
    doc.registerFont('VN-Bold', FONT_BOLD)
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const W = doc.page.width
    const plain = inv.vatMode === 'none'
    doc.font('VN-Bold').fontSize(18).fillColor('#000').text(plain ? 'HÓA ĐƠN BÁN HÀNG' : 'HÓA ĐƠN GIÁ TRỊ GIA TĂNG', { align: 'center' })
    doc.font('VN').fontSize(10).text('(Hóa đơn điện tử)', { align: 'center' })
    if (inv.isSimulated) {
      doc.moveDown(0.5).font('VN-Bold').fontSize(11).fillColor('#c0392b')
        .text('HÓA ĐƠN MÔ PHỎNG DÙNG ĐỂ THỬ NGHIỆM, KHÔNG CÓ GIÁ TRỊ PHÁP LÝ', { align: 'center' })
    }
    doc.fillColor('#000').font('VN').fontSize(10).moveDown(0.8)
    doc.text(`Mẫu số: ${inv.templateCode}    Ký hiệu: ${inv.series}    Số: ${inv.invoiceNo}`)
    doc.text(`Ngày lập: ${new Date(inv.issuedAt).toLocaleDateString('vi-VN')}    Mã tra cứu: ${inv.lookupCode}`)
    if (inv.status === 'cancelled') doc.fillColor('#c0392b').text(`Đã hủy: ${inv.cancelReason || ''}`).fillColor('#000')

    doc.moveDown(0.8).font('VN-Bold').text('Người bán: HARI SHOP').font('VN')
    doc.moveDown(0.5).font('VN-Bold').text('Người mua').font('VN')
    doc.text(`Tên: ${inv.buyer.name}`)
    if (inv.buyer.taxCode) doc.text(`Mã số thuế: ${inv.buyer.taxCode}`)
    if (inv.buyer.address) doc.text(`Địa chỉ: ${inv.buyer.address}`)

    let y = doc.y + 14
    const cols = { name: 40, qty: 300, unit: 335, vatRate: 410, gross: 450 }
    doc.rect(40, y - 4, W - 80, 20).fill('#e9e9e9')
    doc.fillColor('#000').font('VN-Bold').fontSize(9)
    doc.text('Tên hàng hóa, dịch vụ', cols.name + 4, y, { width: 250, lineBreak: false })
    doc.text('SL', cols.qty, y, { width: 30, align: 'right', lineBreak: false })
    doc.text('Đơn giá', cols.unit, y, { width: 70, align: 'right', lineBreak: false })
    if (!plain) doc.text('VAT', cols.vatRate, y, { width: 35, align: 'right', lineBreak: false })
    doc.text('Thành tiền', cols.gross, y, { width: W - 40 - cols.gross, align: 'right', lineBreak: false })
    y += 22
    doc.font('VN').fontSize(9.5)
    for (const l of inv.lines) {
      const h = Math.max(doc.heightOfString(l.name, { width: 250 }), 12) + 6
      if (y + h > doc.page.height - 120) { doc.addPage(); y = 50 }
      doc.text(l.name, cols.name + 4, y, { width: 250 })
      doc.text(String(l.qty), cols.qty, y, { width: 30, align: 'right', lineBreak: false })
      doc.text(formatMoney(l.unitGross), cols.unit, y, { width: 70, align: 'right', lineBreak: false })
      if (!plain) doc.text(`${l.vatRate}%`, cols.vatRate, y, { width: 35, align: 'right', lineBreak: false })
      doc.text(formatMoney(l.gross), cols.gross, y, { width: W - 40 - cols.gross, align: 'right', lineBreak: false })
      y += h
    }
    y += 8
    doc.font('VN').fontSize(10)
    if (plain) {
      doc.font('VN-Bold').text(`Tổng thanh toán: ${formatMoney(inv.totals.gross)}`, 40, y, { width: W - 80, align: 'right' })
    } else {
      doc.text(`Cộng tiền hàng (chưa VAT): ${formatMoney(inv.totals.net)}`, 40, y, { width: W - 80, align: 'right' })
      doc.text(`Thuế suất GTGT ${inv.vatRate}%, tiền thuế: ${formatMoney(inv.totals.vat)}`, { width: W - 80, align: 'right' })
      doc.font('VN-Bold').text(`Tổng thanh toán: ${formatMoney(inv.totals.gross)}`, { width: W - 80, align: 'right' })
      if (inv.vatNote) doc.moveDown(0.8).font('VN').fontSize(9).fillColor('#444').text(`Ghi chú: ${inv.vatNote}`, 40, doc.y, { width: W - 80 })
    }
    doc.end()
  })
