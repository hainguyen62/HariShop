import asyncHandler from 'express-async-handler'
import mongoose from 'mongoose'
import Order from '../models/orderModel.js'
import EInvoice from '../models/eInvoiceModel.js'
import { canIssueInvoice } from '../utils/invoice.js'
import { validateBuyer, buildInvoiceLines, canCancel } from '../utils/eInvoice.js'
import ReturnRequest from '../models/returnRequestModel.js'
import { resolvePeriodRange } from '../utils/reportPeriod.js'
import { resolveVat, validateTaxSettings, summarizeRevenueVat, DEFAULT_RATES } from '../utils/vat.js'
import { buildVatReportRows, buildVatReportWorkbook } from '../utils/vatReport.js'
import { buildVatReportPdf } from '../utils/vatReportPdf.js'
import { createNotification } from './notificationController.js'
import TaxSetting from '../models/taxSettingModel.js'
import { buildEInvoicePdf } from '../utils/eInvoicePdf.js'
import { getProvider, getProviderByName } from '../services/einvoice/index.js'
import { getCurrentOrderStatus } from '../config/orderStatusConfig.js'

const loadTaxSettings = async () => {
  const doc = await TaxSetting.findOne({ key: 'vat' }).lean()
  return doc ? { mode: doc.mode, rates: doc.rates } : { mode: 'deduction', rates: DEFAULT_RATES }
}

// Dựng dòng hóa đơn và thông tin thuế theo cài đặt hiện hành và ngày tính thuế của đơn
const computeInvoiceBody = async (order) => {
  const vat = resolveVat(order, await loadTaxSettings())
  const { lines, totals } = buildInvoiceLines(order, vat.ratePct)
  return { lines, totals, vatMode: vat.mode, vatRate: vat.ratePct, vatNote: vat.note, taxDate: vat.taxDate }
}

const nextMockSeq = async () => {
  const r = await mongoose.connection.collection('counters').findOneAndUpdate(
    { _id: 'einvoice-mock' }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' }
  )
  return r && r.seq !== undefined ? r.seq : r.value.seq
}

const fail = (res, code, msg) => {
  res.status(code)
  throw new Error(msg)
}

const loadOrderFor = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) fail(res, 400, 'Mã đơn hàng không hợp lệ')
  const order = await Order.findById(req.params.orderId)
  if (!order) fail(res, 404, 'Không tìm thấy đơn hàng')
  const isOwner = order.user && String(order.user) === String(req.user._id)
  if (!req.user.isAdmin && !isOwner) fail(res, 403, 'Không có quyền với đơn hàng này')
  return order
}

const view = (inv, order) => ({
  _id: inv._id,
  orderId: String(inv.order._id || inv.order),
  orderCode: order ? order.orderCode || `#${String(order._id).slice(-6).toUpperCase()}` : undefined,
  orderStatus: order ? getCurrentOrderStatus(order) : undefined,
  orderVoided: order ? ['cancelled', 'returned'].includes(getCurrentOrderStatus(order)) : false,
  buyer: inv.buyer,
  status: inv.status,
  isSimulated: inv.isSimulated,
  provider: inv.provider,
  templateCode: inv.templateCode,
  series: inv.series,
  invoiceNo: inv.invoiceNo,
  lookupCode: inv.lookupCode,
  issuedAt: inv.issuedAt,
  cancelReason: inv.cancelReason,
  errorMessage: inv.errorMessage,
  totals: inv.totals,
  vatMode: inv.vatMode,
  vatRate: inv.vatRate,
  createdAt: inv.createdAt,
})

// @desc    Khách hoặc admin gửi yêu cầu xuất hóa đơn VAT cho đơn hàng
// @route   POST /api/einvoices/order/:orderId/request
const requestInvoice = asyncHandler(async (req, res) => {
  const order = await loadOrderFor(req, res)
  if (!canIssueInvoice(order)) fail(res, 400, 'Chỉ xuất hóa đơn cho đơn đã thanh toán hoặc đã giao thành công')
  const check = validateBuyer(req.body)
  if (!check.ok) fail(res, 400, check.errors.join('. '))

  const existing = await EInvoice.findOne({ order: order._id })
  if (existing && existing.status !== 'cancelled') fail(res, 409, 'Đơn hàng này đã có yêu cầu hoặc hóa đơn')

  const body = await computeInvoiceBody(order)
  const data = { order: order._id, buyer: check.value, status: 'requested', ...body, requestedBy: req.user._id, errorMessage: '' }
  // Hóa đơn đã hủy được lập lại trên cùng bản ghi vì mỗi đơn chỉ có một bản ghi
  const inv = existing
    ? await EInvoice.findOneAndUpdate({ _id: existing._id, status: 'cancelled' }, { $set: { ...data, invoiceNo: '', lookupCode: '', providerRef: '', issuedAt: null, cancelledAt: null, cancelReason: '' } }, { returnDocument: 'after' })
    : await EInvoice.create(data)
  if (!inv) fail(res, 409, 'Đơn hàng này đã có yêu cầu hoặc hóa đơn')
  if (!req.user.isAdmin) {
    const code = order.orderCode || `#${String(order._id).slice(-6).toUpperCase()}`
    await createNotification({
      type: 'invoice_request',
      title: `Khách yêu cầu xuất hóa đơn VAT cho đơn ${code}`,
      message: `${check.value.name}${check.value.taxCode ? ` - MST ${check.value.taxCode}` : ''}`,
      link: '/admin/einvoices',
      order: order._id,
    })
  }
  res.status(201).json(view(inv, order))
})

// @desc    Xem hóa đơn của một đơn (chủ đơn hoặc admin), trả về null khi chưa có
// @route   GET /api/einvoices/order/:orderId
const getInvoiceOfOrder = asyncHandler(async (req, res) => {
  const order = await loadOrderFor(req, res)
  const inv = await EInvoice.findOne({ order: order._id })
  res.json(inv ? view(inv, order) : null)
})

// @desc    Admin phát hành hóa đơn qua nhà cung cấp đang cấu hình
// @route   POST /api/einvoices/:id/issue
const issueInvoice = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) fail(res, 400, 'Mã hóa đơn không hợp lệ')
  // Chuyển sang issuing bằng một lệnh nguyên tử để hai lần bấm không phát hành trùng
  const inv = await EInvoice.findOneAndUpdate(
    { _id: req.params.id, status: { $in: ['requested', 'failed'] } },
    { $set: { status: 'issuing', errorMessage: '' } },
    { returnDocument: 'after' }
  )
  if (!inv) fail(res, 409, 'Hóa đơn không ở trạng thái có thể phát hành')
  const order = await Order.findById(inv.order)
  if (!order || !canIssueInvoice(order)) {
    await EInvoice.updateOne({ _id: inv._id }, { $set: { status: 'failed', errorMessage: 'Đơn hàng không còn đủ điều kiện xuất hóa đơn' } })
    fail(res, 400, 'Đơn hàng không còn đủ điều kiện xuất hóa đơn')
  }

  const provider = getProvider()
  try {
    // Tính lại thuế ngay lúc phát hành để theo đúng mức thuế admin vừa cập nhật
    const body = await computeInvoiceBody(order)
    const seq = provider.isSimulated ? await nextMockSeq() : 0
    const result = await provider.issue({ invoice: { ...inv.toObject?.() ?? inv, ...body }, order, seq })
    const done = await EInvoice.findByIdAndUpdate(
      inv._id,
      { $set: { status: 'issued', provider: provider.name, isSimulated: provider.isSimulated, ...body, ...result } },
      { returnDocument: 'after' }
    )
    res.json(view(done, order))
  } catch (e) {
    await EInvoice.updateOne({ _id: inv._id }, { $set: { status: 'failed', errorMessage: e.message.slice(0, 300) } })
    fail(res, 502, `Phát hành thất bại: ${e.message}`)
  }
})

// @desc    Admin hủy hóa đơn đã phát hành (ví dụ đơn bị hoàn), bắt buộc có lý do
// @route   PUT /api/einvoices/:id/cancel
const cancelInvoice = asyncHandler(async (req, res) => {
  const reason = String(req.body.reason || '').trim().slice(0, 300)
  if (!reason) fail(res, 400, 'Cần nhập lý do hủy hóa đơn')
  const inv = await EInvoice.findById(req.params.id)
  if (!inv) fail(res, 404, 'Không tìm thấy hóa đơn')
  if (!canCancel(inv.status)) fail(res, 409, 'Chỉ hủy được hóa đơn đã phát hành')
  const provider = getProvider()
  try {
    await provider.cancel({ invoice: inv, reason })
  } catch (e) {
    fail(res, 502, `Hủy thất bại: ${e.message}`)
  }
  const updated = await EInvoice.findOneAndUpdate(
    { _id: inv._id, status: 'issued' },
    { $set: { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason } },
    { returnDocument: 'after' }
  )
  if (!updated) fail(res, 409, 'Hóa đơn vừa được thay đổi, hãy tải lại')
  res.json(view(updated, await Order.findById(inv.order)))
})

// @desc    Danh sách yêu cầu và hóa đơn cho admin
// @route   GET /api/einvoices?status=&page=
const listInvoices = asyncHandler(async (req, res) => {
  const filter = {}
  if (req.query.status && ['requested', 'issuing', 'issued', 'failed', 'cancelled'].includes(req.query.status)) filter.status = req.query.status
  const page = Math.max(1, parseInt(req.query.page, 10) || 1)
  const size = 20
  const [rows, total] = await Promise.all([
    EInvoice.find(filter).sort({ createdAt: -1 }).skip((page - 1) * size).limit(size).populate('order'),
    EInvoice.countDocuments(filter),
  ])
  res.json({ page, pages: Math.max(1, Math.ceil(total / size)), total, items: rows.map((r) => view(r, r.order)) })
})

// @desc    Tải bản thể hiện PDF của hóa đơn đã phát hành
// @route   GET /api/einvoices/:id/pdf
const downloadPdf = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) fail(res, 400, 'Mã hóa đơn không hợp lệ')
  const inv = await EInvoice.findById(req.params.id)
  if (!inv) fail(res, 404, 'Không tìm thấy hóa đơn')
  const order = await Order.findById(inv.order).select('user')
  const isOwner = order && order.user && String(order.user) === String(req.user._id)
  if (!req.user.isAdmin && !isOwner) fail(res, 403, 'Không có quyền xem hóa đơn này')
  if (!['issued', 'cancelled'].includes(inv.status) || !inv.invoiceNo) fail(res, 400, 'Hóa đơn chưa được phát hành')
  const remote = inv.providerRef ? getProviderByName(inv.provider) : null
  let buf
  if (remote?.downloadPdf) {
    try {
      buf = await remote.downloadPdf(inv.providerRef)
    } catch (e) {
      fail(res, 502, `Không tải được hóa đơn từ nhà cung cấp: ${e.message}`)
    }
  } else {
    buf = await buildEInvoicePdf(inv)
  }
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="hoa-don-${inv.invoiceNo}.pdf"`)
  res.send(buf)
})

// @desc    Xem cài đặt thuế GTGT và mức đang áp dụng hôm nay
// @route   GET /api/einvoices/tax-settings
const getTaxSettings = asyncHandler(async (req, res) => {
  const settings = await loadTaxSettings()
  const today = resolveVat({ createdAt: new Date() }, settings)
  res.json({ ...settings, currentRatePct: today.ratePct, currentNote: today.note })
})

// @desc    Admin cập nhật chế độ và bảng mức thuế GTGT
// @route   PUT /api/einvoices/tax-settings
const updateTaxSettings = asyncHandler(async (req, res) => {
  const check = validateTaxSettings(req.body)
  if (!check.ok) fail(res, 400, check.errors.join('. '))
  await TaxSetting.findOneAndUpdate(
    { key: 'vat' },
    { $set: { mode: check.value.mode, rates: check.value.rates, updatedBy: req.user._id } },
    { upsert: true, returnDocument: 'after' }
  )
  const today = resolveVat({ createdAt: new Date() }, check.value)
  res.json({ ...check.value, currentRatePct: today.ratePct, currentNote: today.note })
})

// Đơn giao thành công và khoản đã hoàn trong kỳ, dùng chung cho thống kê và xuất Excel
const loadVatPeriod = async (query) => {
  const { start, end, label } = resolvePeriodRange(query)
  const orders = await Order.find({
    $or: [{ status: 'delivered' }, { status: { $exists: false }, isDelivered: true }],
    deliveredAt: { $gte: start, $lte: end },
  }).select('orderCode shippingAddress totalPrice status isDelivered deliveredAt paidAt createdAt').lean()
  const requests = await ReturnRequest.find({
    status: 'completed',
    'refund.amount': { $gt: 0 },
    completedAt: { $gte: start, $lte: end },
  }).populate('order', 'orderCode status isDelivered deliveredAt paidAt createdAt').lean()
  const refunds = requests.map((r) => ({
    code: r.requestCode || r.code || `#${String(r._id).slice(-6).toUpperCase()}`,
    completedAt: r.completedAt,
    amount: r.refund.amount,
    order: r.order,
  }))
  const settings = await loadTaxSettings()
  const summary = summarizeRevenueVat(orders, refunds, settings)
  return { start, end, label, orders, refunds, settings, summary }
}

// @desc    Admin xem doanh thu thuần và thuế GTGT của một kỳ, cùng bộ lọc kỳ với trang thống kê doanh thu
// @route   GET /api/einvoices/vat-summary?period=&month=&year=&quarter=&startDate=&endDate=
const getVatSummary = asyncHandler(async (req, res) => {
  const { label, summary } = await loadVatPeriod(req.query)
  res.json({ label, ...summary })
})

// @desc    Admin xuất báo cáo thuế GTGT của kỳ ra Excel
// @route   GET /api/einvoices/vat-summary/export
const exportVatReport = asyncHandler(async (req, res) => {
  const { start, end, label, orders, refunds, settings, summary } = await loadVatPeriod(req.query)
  const invoices = await EInvoice.find({ status: 'issued', issuedAt: { $gte: start, $lte: end } })
    .sort({ issuedAt: 1 }).populate('order', 'orderCode').lean()
  const { orderRows, refundRows } = buildVatReportRows({ orders, refunds, settings })
  const day = new Date().toISOString().slice(0, 10)
  if (req.query.format === 'pdf') {
    const pdf = await buildVatReportPdf({ label, summary, orderRows, refundRows, invoices })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="bao-cao-thue-gtgt-${day}.pdf"`)
    return res.end(pdf)
  }
  const wb = buildVatReportWorkbook({ label, settings, summary, orderRows, refundRows, invoices })
  const buf = Buffer.from(await wb.xlsx.writeBuffer())
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="bao-cao-thue-gtgt-${day}.xlsx"`)
  res.end(buf)
})

export { getVatSummary, exportVatReport, requestInvoice, getInvoiceOfOrder, issueInvoice, cancelInvoice, listInvoices, downloadPdf, getTaxSettings, updateTaxSettings }