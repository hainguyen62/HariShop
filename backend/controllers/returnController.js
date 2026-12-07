import asyncHandler from 'express-async-handler'
import crypto from 'crypto'
import Order from '../models/orderModel.js'
import StockUnit from '../models/stockUnitModel.js'
import ReturnRequest from '../models/returnRequestModel.js'
import Voucher from '../models/voucherModel.js'
import { RETURN_POLICY, CONDITIONS, REASONS, STATUS_LABELS, DISPOSITIONS } from '../config/returnPolicy.js'
import {
  OPEN_STATUSES, canTransition, checkEligibility, computeSettlement, findOrderItem,
  prelimGroup, shippingPayers, unitPaidPrice, slaFor, slaState, suggestDisposition, isRefundOutcome, validBankAccount,
} from '../utils/returnLogic.js'
import { isValidImei, compareImei } from '../utils/imei.js'
import { adjustProductStock } from '../utils/returnStock.js'
import { sendReturnMail } from '../utils/returnMail.js'
import { createNotification } from './notificationController.js'
import { checkRateLimit } from '../utils/rateLimit.js'
import Settings from '../models/settingsModel.js'
import { ghnRequest } from '../utils/ghnClient.js'
import { buildPickupPayload, pickShift, pickupLabel, pickupAddressText, pickupBlockers, trackingUrlOf, PICKUP_STATUS_LABELS, PICKUP_FINAL } from '../utils/returnPickup.js'

const PHONE_RE = /^(0|\+84)\d{8,10}$/
const ADMIN_TARGETS = ['contacted', 'awaiting_device', 'received', 'awaiting_manufacturer', 'approved', 'rejected', 'cancelled']
const CUSTOMER_CANCELABLE = ['submitted', 'contacted', 'awaiting_device']

const newCode = () => `RT-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`

const fail = (res, status, message) => {
  res.status(status)
  throw new Error(message)
}

const pushHistory = (request, status, by, note = '') => {
  const now = new Date()
  request.status = status
  request.history.push({ status, by, at: now, note })
  const sla = slaFor(status, now)
  request.sla = sla ? { dueAt: sla.dueAt, owner: sla.owner, overdueNotified: false } : { dueAt: undefined, owner: '', overdueNotified: false }
}

const notifyCustomer = async (request, title) => {
  await createNotification({
    type: 'return_status',
    title: `Yêu cầu ${request.code}: ${title}`,
    link: '/my-returns',
    order: request.order,
    user: request.user,
  })
  sendReturnMail(request, title)
}

const cleanAccount = (a = {}) => ({
  bankName: String(a.bankName || '').trim().slice(0, 60),
  accountNumber: String(a.accountNumber || '').replace(/\s/g, '').slice(0, 20),
  accountHolder: String(a.accountHolder || '').trim().toUpperCase().slice(0, 60),
})

const ACCOUNT_ERROR = 'Thông tin tài khoản nhận hoàn tiền chưa đúng (ngân hàng, số tài khoản 6 đến 20 chữ số, tên chủ tài khoản)'

// @route GET /api/returns/policy  (công khai)
const getPolicy = asyncHandler(async (req, res) => {
  res.json({
    policy: RETURN_POLICY,
    conditions: CONDITIONS.map(({ code, label }) => ({ code, label })),
    reasons: REASONS,
  })
})

// @route GET /api/returns/eligible-units/:orderId
const getEligibleUnits = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.orderId)
  if (!order) fail(res, 404, 'Không tìm thấy đơn hàng')
  if (String(order.user) !== String(req.user._id) && !req.user.isAdmin) fail(res, 403, 'Bạn không có quyền với đơn hàng này')

  const units = await StockUnit.find({ soldOrder: order._id }).lean()
  const entries = []
  if (units.length > 0) {
    units.forEach((u) => entries.push({ unit: u, itemIndex: order.orderItems.findIndex((i) => String(i.product) === String(u.product)) }))
  } else {
    order.orderItems.forEach((item, idx) => {
      for (let n = 0; n < item.qty; n += 1) entries.push({ unit: null, itemIndex: idx, copy: n })
    })
  }

  const result = []
  for (const e of entries) {
    const item = order.orderItems[e.itemIndex]
    if (!item) continue
    const open = e.unit
      ? await ReturnRequest.findOne({ unit: e.unit._id, status: { $in: OPEN_STATUSES } }).select('code status').lean()
      : null
    const ret = checkEligibility({ order, unit: e.unit, itemIndex: e.itemIndex, kind: 'return' })
    const war = checkEligibility({ order, unit: e.unit, itemIndex: e.itemIndex, kind: 'warranty' })
    result.push({
      unitId: e.unit ? e.unit._id : null,
      unitCode: e.unit ? e.unit.code : '',
      imei: e.unit ? e.unit.imei || '' : '',
      itemIndex: e.itemIndex,
      name: item.name,
      color: item.color,
      image: item.image,
      price: unitPaidPrice(order, item),
      returnOk: ret.ok,
      returnReason: ret.ok ? '' : ret.reason,
      warrantyOk: war.ok,
      warrantyReason: war.ok ? '' : war.reason,
      openRequest: open,
    })
  }
  res.json(result)
})

// @route POST /api/returns
const createReturn = asyncHandler(async (req, res) => {
  const { orderId, unitId, itemIndex, kind, reason, conditions = [], description = '', media = [], contact = {}, shipping = {}, refundAccount = {} } = req.body

  if (!checkRateLimit(`return_${req.user._id}`, 10, 24 * 60 * 60 * 1000)) fail(res, 429, 'Bạn gửi yêu cầu quá nhiều lần hôm nay, vui lòng thử lại sau.')

  const order = await Order.findById(orderId)
  if (!order) fail(res, 404, 'Không tìm thấy đơn hàng')
  if (String(order.user) !== String(req.user._id)) fail(res, 403, 'Bạn không có quyền với đơn hàng này')

  const unit = unitId ? await StockUnit.findById(unitId) : null
  if (unitId && !unit) fail(res, 404, 'Không tìm thấy máy')

  const idx = Number.isInteger(itemIndex) ? itemIndex : -1
  const elig = checkEligibility({ order, unit, itemIndex: idx, kind })
  if (!elig.ok) fail(res, 400, elig.reason)

  const realReason = kind === 'warranty' ? 'defect' : reason
  if (!Object.keys(REASONS).includes(realReason)) fail(res, 400, 'Lý do không hợp lệ')

  const validCodes = CONDITIONS.map((c) => c.code)
  const cleanConditions = [...new Set(conditions)].filter((c) => validCodes.includes(c))
  if (String(description).trim().length < 10) fail(res, 400, 'Vui lòng mô tả tình trạng máy (ít nhất 10 ký tự)')
  if (!contact.name || !String(contact.name).trim()) fail(res, 400, 'Vui lòng nhập họ tên liên hệ')
  if (!PHONE_RE.test(String(contact.phone || '').replace(/\s/g, ''))) fail(res, 400, 'Số điện thoại liên hệ không hợp lệ')
  const cleanMedia = (Array.isArray(media) ? media : []).filter((u) => typeof u === 'string' && /^https:\/\//.test(u)).slice(0, 6)
  if (cleanMedia.length === 0) fail(res, 400, 'Vui lòng đính kèm ít nhất một ảnh minh họa')

  const account = cleanAccount(refundAccount)
  const hasAccount = validBankAccount(account)
  if (kind === 'return' && realReason === 'changed_mind' && !hasAccount) fail(res, 400, ACCOUNT_ERROR)
  if (account.accountNumber && !hasAccount) fail(res, 400, ACCOUNT_ERROR)

  const dupFilter = unit
    ? { unit: unit._id }
    : { order: order._id, 'item.product': elig.item.product, 'item.color': elig.item.color || '' }
  if (await ReturnRequest.exists({ ...dupFilter, status: { $in: OPEN_STATUSES } })) fail(res, 400, 'Máy này đã có yêu cầu đang xử lý')

  if (realReason === 'changed_mind' && kind === 'return') {
    const since = new Date(Date.now() - RETURN_POLICY.changedMindWindowDays * 24 * 60 * 60 * 1000)
    const count = await ReturnRequest.countDocuments({ user: req.user._id, reason: 'changed_mind', createdAt: { $gte: since } })
    if (count >= RETURN_POLICY.changedMindLimit) fail(res, 400, `Bạn đã dùng hết ${RETURN_POLICY.changedMindLimit} lượt đổi ý trong ${RETURN_POLICY.changedMindWindowDays} ngày gần đây`)
  }

  const payers = shippingPayers({ kind, reason: realReason, daysSinceDelivery: elig.daysSinceDelivery })
  const request = new ReturnRequest({
    code: newCode(),
    user: req.user._id,
    order: order._id,
    unit: unit ? unit._id : undefined,
    item: {
      product: elig.item.product, name: elig.item.name, color: elig.item.color || '', image: elig.item.image,
      price: elig.item.price, paidPrice: unitPaidPrice(order, elig.item),
    },
    kind,
    reason: realReason,
    conditions: cleanConditions,
    prelimGroup: prelimGroup(cleanConditions, realReason),
    description: String(description).trim(),
    media: cleanMedia.map((url) => ({ url })),
    daysSinceDelivery: elig.daysSinceDelivery,
    contact: {
      name: String(contact.name).trim(), phone: String(contact.phone).replace(/\s/g, ''),
      email: String(contact.email || '').trim(), address: String(contact.address || '').trim(), bestTime: String(contact.bestTime || '').trim(),
    },
    shipping: { method: shipping.method === 'in_store' ? 'in_store' : 'carrier', toShopPaidBy: payers.toShop, toCustomerPaidBy: payers.toCustomer },
    refund: hasAccount ? { ...account, status: 'none' } : undefined,
  })
  pushHistory(request, 'submitted', req.user._id, 'Khách gửi yêu cầu')
  await request.save()

  await createNotification({
    type: 'return_new',
    title: `Yêu cầu ${kind === 'warranty' ? 'bảo hành' : 'đổi trả'} mới ${request.code}`,
    message: elig.item.name,
    link: '/admin/returns',
    order: order._id,
  })
  res.status(201).json(request)
})

// @route GET /api/returns/my
const getMyReturns = asyncHandler(async (req, res) => {
  const list = await ReturnRequest.find({ user: req.user._id }).sort({ createdAt: -1 }).lean()
  await Promise.all(list.filter((r) => r.status === 'awaiting_device' && r.shipping && r.shipping.ghnOrderCode).map((r) => syncPickupStatus(r)))
  res.json(list.map((r) => withPickupView(r)))
})

// @route GET /api/returns/order-imeis/:orderId  (chủ đơn xem IMEI máy đã mua)
const getOrderImeis = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.orderId).select('user orderItems')
  if (!order) fail(res, 404, 'Không tìm thấy đơn hàng')
  if (String(order.user) !== String(req.user._id) && !req.user.isAdmin) fail(res, 403, 'Bạn không có quyền với đơn hàng này')
  const units = await StockUnit.find({ soldOrder: order._id }).select('code imei product color').lean()
  res.json(units.map((u) => ({
    code: u.code, imei: u.imei || '',
    itemIndex: order.orderItems.findIndex((i) => String(i.product) === String(u.product) && (i.color || '') === (u.color || '')),
  })))
})

// @route PUT /api/returns/:id/refund-account  (khách bổ sung tài khoản nhận hoàn tiền)
const setRefundAccount = asyncHandler(async (req, res) => {
  const request = await ReturnRequest.findById(req.params.id)
  if (!request || String(request.user) !== String(req.user._id)) fail(res, 404, 'Không tìm thấy yêu cầu')
  if (['completed', 'rejected', 'cancelled'].includes(request.status)) fail(res, 400, 'Yêu cầu đã kết thúc')
  const account = cleanAccount(req.body)
  if (!validBankAccount(account)) fail(res, 400, ACCOUNT_ERROR)
  request.set('refund.bankName', account.bankName)
  request.set('refund.accountNumber', account.accountNumber)
  request.set('refund.accountHolder', account.accountHolder)
  await request.save()
  res.json(request)
})

// @route PUT /api/returns/:id/shipping  (khách nhập mã vận đơn)
const setShipping = asyncHandler(async (req, res) => {
  const request = await ReturnRequest.findById(req.params.id)
  if (!request || String(request.user) !== String(req.user._id)) fail(res, 404, 'Không tìm thấy yêu cầu')
  if (!['contacted', 'awaiting_device'].includes(request.status)) fail(res, 400, 'Chưa đến bước gửi máy hoặc đã qua bước này')

  if (request.shipping.createdByShop) fail(res, 400, 'Cửa hàng đã tạo vận đơn cho yêu cầu này, bạn không cần nhập mã')
  const { carrier = '', trackingCode = '' } = req.body
  request.shipping.method = 'carrier'
  request.shipping.carrier = String(carrier).trim().slice(0, 40)
  request.shipping.trackingCode = String(trackingCode).trim().slice(0, 60)
  if (request.status === 'contacted') pushHistory(request, 'awaiting_device', req.user._id, `Khách gửi máy, mã vận đơn ${request.shipping.trackingCode}`)
  await request.save()

  await createNotification({ type: 'return_new', title: `Khách đã gửi máy ${request.code}`, message: request.shipping.trackingCode, link: '/admin/returns', order: request.order })
  res.json(request)
})

// ── Vận đơn GHN lấy máy tại nhà khách (cửa hàng chịu cước) ──

// Thêm nhãn trạng thái và link tra cứu để giao diện hiển thị
const withPickupView = (r) => {
  const sh = r.shipping || {}
  if (!sh.ghnOrderCode) return r
  return { ...r, shipping: { ...sh, ghnStatusLabel: PICKUP_STATUS_LABELS[sh.ghnStatus] || '', trackingUrl: trackingUrlOf(sh.ghnOrderCode) } }
}

const SYNC_GAP_MS = 5 * 60 * 1000

// Đọc trạng thái vận đơn từ GHN, báo admin một lần khi máy đã đến cửa hàng
export const syncPickupStatus = async (request, { force = false } = {}) => {
  const sh = request.shipping || {}
  if (!sh.ghnOrderCode || PICKUP_FINAL.includes(sh.ghnStatus)) return request
  if (!force && sh.syncedAt && Date.now() - new Date(sh.syncedAt).getTime() < SYNC_GAP_MS) return request
  try {
    const data = await ghnRequest('/v2/shipping-order/detail', { body: { order_code: sh.ghnOrderCode } })
    const d = Array.isArray(data.data) ? data.data[0] : data.data
    const status = (d && d.status) || sh.ghnStatus
    const changed = status !== sh.ghnStatus
    const filter = { _id: request._id }
    if (status === 'delivered') filter['shipping.ghnStatus'] = { $ne: 'delivered' }
    const res = await ReturnRequest.updateOne(filter, { $set: { 'shipping.ghnStatus': status, 'shipping.syncedAt': new Date() } })
    request.shipping.ghnStatus = status
    request.shipping.syncedAt = new Date()
    if (status === 'delivered' && changed && res.modifiedCount) {
      await createNotification({ type: 'return_new', title: `Máy đổi trả ${request.code} đã đến cửa hàng`, message: 'Vui lòng đối chiếu và xác nhận đã nhận máy', link: '/admin/returns', order: request.order })
    }
  } catch (e) {
    console.error(`[Return GHN] Không đọc được ${sh.ghnOrderCode}: ${e.message}`)
  }
  return request
}

// Hủy vận đơn khi yêu cầu bị hủy, chỉ hủy được khi shipper chưa lấy hàng
export const cancelPickup = async (request) => {
  const sh = request.shipping || {}
  if (!sh.ghnOrderCode || PICKUP_FINAL.includes(sh.ghnStatus)) return
  try {
    await ghnRequest('/v2/switch-status/cancel', { body: { order_codes: [sh.ghnOrderCode] } })
    request.shipping.ghnStatus = 'cancel'
  } catch (e) {
    console.error(`[Return GHN] Không hủy được ${sh.ghnOrderCode}: ${e.message}`)
  }
}

// @route POST /api/returns/:id/pickup  (admin tạo vận đơn sau khi duyệt)
const createPickup = asyncHandler(async (req, res) => {
  const request = await ReturnRequest.findById(req.params.id)
  if (!request) fail(res, 404, 'Không tìm thấy yêu cầu')
  if (!['submitted', 'contacted'].includes(request.status)) fail(res, 400, 'Chỉ tạo vận đơn khi yêu cầu đang chờ xử lý hoặc đã liên hệ khách')
  if (request.shipping.method === 'in_store') fail(res, 400, 'Khách chọn mang máy đến cửa hàng, không cần vận đơn')
  if (request.shipping.toShopPaidBy !== 'shop') fail(res, 400, 'Trường hợp này khách tự chịu cước gửi về, khách tự gửi và nhập mã vận đơn')
  if (request.shipping.ghnOrderCode) fail(res, 400, 'Yêu cầu này đã có vận đơn')

  const order = await Order.findById(request.order).select('shippingAddress orderItems').lean()
  if (!order) fail(res, 404, 'Không tìm thấy đơn hàng gốc')
  const settings = await Settings.findOne({ key: 'global' }).lean().catch(() => null)
  const warehouse = (settings && settings.warehouseAddress) || {}
  const blockers = pickupBlockers({ request, order, warehouse })
  if (blockers.length) fail(res, 400, blockers.join('. '))

  let shift = null
  try {
    const sd = await ghnRequest('/v2/shift/date', { method: 'GET' })
    shift = pickShift(sd.data)
  } catch (e) {
    console.error(`[Return GHN] Không lấy được ca lấy hàng: ${e.message}`)
  }

  let created
  try {
    const out = await ghnRequest('/v2/shipping-order/create', { body: buildPickupPayload({ request, order, warehouse, shift }) })
    created = out.data
  } catch (e) {
    fail(res, 502, `GHN từ chối tạo vận đơn: ${e.message}`)
  }
  if (!created || !created.order_code) fail(res, 502, 'GHN không trả mã vận đơn')

  const sh = request.shipping
  sh.method = 'carrier'
  sh.carrier = 'GHN'
  sh.trackingCode = created.order_code
  sh.ghnOrderCode = created.order_code
  sh.ghnStatus = 'ready_to_pick'
  sh.ghnFee = Number(created.total_fee || 0)
  sh.pickupFrom = shift ? shift.from : undefined
  sh.pickupTo = shift ? shift.to : undefined
  sh.pickupAddress = pickupAddressText(order)
  sh.expectedArrival = created.expected_delivery_time ? new Date(created.expected_delivery_time) : undefined
  sh.createdByShop = true
  sh.syncedAt = new Date()

  if (request.status === 'submitted') pushHistory(request, 'contacted', req.user._id, 'Cửa hàng duyệt yêu cầu')
  const when = shift ? `, shipper dự kiến lấy ${pickupLabel(shift.from, shift.to)}` : ''
  pushHistory(request, 'awaiting_device', req.user._id, `Cửa hàng tạo vận đơn GHN ${created.order_code}${when}`)
  await request.save()
  await notifyCustomer(request, `Cửa hàng đã tạo vận đơn ${created.order_code}${when}`)
  res.json(request)
})

// @route PUT /api/returns/:id/cancel  (khách hủy)
const cancelMine = asyncHandler(async (req, res) => {
  const request = await ReturnRequest.findById(req.params.id)
  if (!request || String(request.user) !== String(req.user._id)) fail(res, 404, 'Không tìm thấy yêu cầu')
  if (!CUSTOMER_CANCELABLE.includes(request.status)) fail(res, 400, 'Yêu cầu đã nhận máy hoặc đã kết thúc, không thể hủy')
  await cancelPickup(request)
  pushHistory(request, 'cancelled', req.user._id, 'Khách hủy yêu cầu')
  await request.save()
  res.json(request)
})

// ── Admin ──

// @route GET /api/returns
const listReturns = asyncHandler(async (req, res) => {
  const { status, group, kind, overdue } = req.query
  const filter = {}
  if (status === 'open') filter.status = { $in: OPEN_STATUSES }
  else if (status) filter.status = status
  if (group) filter.prelimGroup = group
  if (kind) filter.kind = kind
  if (overdue === '1') {
    filter.status = { $in: OPEN_STATUSES }
    filter['sla.dueAt'] = { $lt: new Date() }
  }
  const list = await ReturnRequest.find(filter).populate('user', 'name email').populate('unit', 'code imei status').sort({ createdAt: -1 }).limit(200).lean()
  const now = new Date()
  res.json(list.map((r) => ({ ...r, slaInfo: slaState(r, now) })))
})

// @route GET /api/returns/:id  (chủ yêu cầu hoặc admin)
const getReturn = asyncHandler(async (req, res) => {
  const request = await ReturnRequest.findById(req.params.id)
    .populate('user', 'name email')
    .populate('unit', 'code imei status')
    .lean()
  if (!request) fail(res, 404, 'Không tìm thấy yêu cầu')
  const ownerId = request.user && request.user._id ? request.user._id : request.user
  if (String(ownerId) !== String(req.user._id) && !req.user.isAdmin) fail(res, 403, 'Bạn không có quyền xem yêu cầu này')
  if (request.status === 'awaiting_device' && request.shipping && request.shipping.ghnOrderCode) await syncPickupStatus(request)
  res.json({ ...withPickupView(request), slaInfo: slaState(request) })
})

// @route PUT /api/returns/:id/status
const updateStatus = asyncHandler(async (req, res) => {
  const { status, note = '' } = req.body
  const request = await ReturnRequest.findById(req.params.id)
  if (!request) fail(res, 404, 'Không tìm thấy yêu cầu')
  if (!ADMIN_TARGETS.includes(status)) fail(res, 400, 'Trạng thái không hợp lệ cho thao tác này')
  if (!canTransition(request.status, status)) fail(res, 400, `Không thể chuyển từ "${STATUS_LABELS[request.status]}" sang "${STATUS_LABELS[status]}"`)
  if (status === 'approved' && !request.inspection.done) fail(res, 400, 'Cần nhập kết quả kiểm tra trước khi chấp thuận')

  if (status === 'cancelled') await cancelPickup(request)
  pushHistory(request, status, req.user._id, String(note).slice(0, 300))
  await request.save()
  await notifyCustomer(request, STATUS_LABELS[status])
  res.json(request)
})

// @route PUT /api/returns/:id/inspection
const saveInspection = asyncHandler(async (req, res) => {
  const request = await ReturnRequest.findById(req.params.id)
  if (!request) fail(res, 404, 'Không tìm thấy yêu cầu')
  if (!['received', 'awaiting_manufacturer'].includes(request.status)) fail(res, 400, 'Chỉ nhập kiểm tra khi đã nhận máy hoặc đang chờ hãng')

  const b = req.body
  const unit = request.unit ? await StockUnit.findById(request.unit) : null
  const imei = String(b.imei || '').replace(/\s/g, '')
  if (imei && !/^\d{15}$/.test(imei)) fail(res, 400, 'IMEI phải gồm đúng 15 chữ số (bấm *#06# trên máy để xem)')
  if (imei && !isValidImei(imei)) fail(res, 400, 'IMEI sai chữ số kiểm tra, vui lòng gõ lại')
  if (unit && unit.imei && !imei) fail(res, 400, 'Cần nhập IMEI đọc từ máy trả về để đối chiếu')

  // Máy chưa có IMEI gốc thì lưu IMEI nhập lần đầu để các lần sau đối chiếu, kết quả khớp để trống
  const imeiMatches = unit ? compareImei(unit.imei, imei) : null
  if (unit && !unit.imei && imei) {
    unit.imei = imei
    unit.imeiSource = 'manual'
    await unit.save()
  }

  request.inspection = {
    done: true,
    imei,
    imeiMatches,
    sealed: !!b.sealed,
    boxComplete: !!b.boxComplete,
    accountSignedOut: !!b.accountSignedOut,
    appearance: ['perfect', 'light_scratch', 'dent_bent', 'water'].includes(b.appearance) ? b.appearance : 'perfect',
    missingAccessories: (Array.isArray(b.missingAccessories) ? b.missingAccessories : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 10),
    technicalResult: ['hardware_defect', 'software_defect', 'not_defect', 'needs_manufacturer', 'user_caused'].includes(b.technicalResult) ? b.technicalResult : '',
    note: String(b.note || '').slice(0, 500),
    by: req.user._id,
    at: new Date(),
  }

  const price = request.item.paidPrice || request.item.price || 0
  const s = computeSettlement({ kind: request.kind, reason: request.reason, inspection: request.inspection, price })
  request.set('settlement.outcome', s.outcome)
  request.set('settlement.reason', s.reason || '')
  request.set('settlement.feePercent', s.feePercent)
  request.set('settlement.feeAmount', s.feeAmount)
  request.set('settlement.refundAmount', s.refundAmount)
  request.set('disposition', suggestDisposition({ inspection: request.inspection, outcome: s.outcome }))

  if (request.status === 'received') pushHistory(request, 'inspected', req.user._id, `Kết quả: ${s.outcome}`)
  else request.history.push({ status: request.status, by: req.user._id, at: new Date(), note: 'Cập nhật kết quả kiểm tra' })
  await request.save()
  await notifyCustomer(request, 'Đã có kết quả kiểm tra')
  res.json(request)
})

// Hoàn lại lượt dùng voucher khi mọi sản phẩm của đơn đã được hoàn tiền
const revertVoucherIfFullyRefunded = async (order, justCompletedId) => {
  if (!order.voucherCode || order.voucherReverted) return
  const totalQty = (order.orderItems || []).reduce((n, i) => n + (Number(i.qty) || 0), 0)
  const refunded = await ReturnRequest.countDocuments({ order: order._id, status: 'completed', 'refund.amount': { $gt: 0 }, _id: { $ne: justCompletedId } })
  if (refunded + 1 < totalQty) return
  await Voucher.findOneAndUpdate({ code: order.voucherCode, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 }, $pull: { usedBy: { user: order.user } } })
  await Order.updateOne({ _id: order._id }, { $set: { voucherReverted: true } })
}

// @route PUT /api/returns/:id/complete
const completeReturn = asyncHandler(async (req, res) => {
  const request = await ReturnRequest.findById(req.params.id)
  if (!request) fail(res, 404, 'Không tìm thấy yêu cầu')
  if (!canTransition(request.status, 'completed')) fail(res, 400, 'Yêu cầu chưa được chấp thuận')

  const { note = '', replacementUnitCode = '', disposition = '' } = req.body
  const outcome = request.settlement.outcome
  const refundAmount = Number(request.settlement.refundAmount) || 0
  const exchanging = !!String(replacementUnitCode).trim()
  const refunding = isRefundOutcome(outcome) && !exchanging && refundAmount > 0

  if (refunding && !validBankAccount(request.refund)) fail(res, 400, 'Chưa có tài khoản nhận hoàn tiền của khách, hãy liên hệ khách bổ sung ở mục Yêu cầu của tôi')

  const finalDisposition = disposition || request.disposition || suggestDisposition({ inspection: request.inspection, outcome })
  if (finalDisposition && !Object.keys(DISPOSITIONS).includes(finalDisposition)) fail(res, 400, 'Cách xử lý máy không hợp lệ')

  let replacement = null
  if (exchanging) {
    replacement = await StockUnit.findOne({ code: String(replacementUnitCode).trim() })
    if (!replacement || replacement.status !== 'in_stock') fail(res, 400, 'Mã máy thay thế không tồn tại hoặc không còn trong kho')
    if (request.item.product && String(replacement.product) !== String(request.item.product)) fail(res, 400, 'Máy thay thế không cùng sản phẩm')
  }

  if (replacement) {
    replacement.status = 'sold'
    replacement.soldOrder = request.order
    replacement.soldAt = new Date()
    await replacement.save()
    await adjustProductStock(replacement.product, replacement.color, -1)
    request.settlement.replacementUnit = replacement._id
  }

  // Máy khách trả về không còn là hàng đã bán, xử lý theo cách đã chọn
  if (request.unit && isRefundOutcome(outcome)) {
    const unit = await StockUnit.findById(request.unit)
    if (unit) {
      unit.disposition = finalDisposition || 'openbox'
      if (unit.disposition === 'restock') {
        unit.status = 'in_stock'
        unit.soldOrder = undefined
        unit.soldAt = undefined
        await adjustProductStock(unit.product, unit.color, 1)
      } else if (unit.disposition === 'scrap') {
        unit.status = 'void'
        unit.voidReason = `Loại bỏ sau yêu cầu ${request.code}`
      } else {
        unit.status = 'returned'
      }
      await unit.save()
    }
  }
  request.disposition = finalDisposition || ''

  if (refunding) {
    request.set('refund.amount', refundAmount)
    request.set('refund.status', 'pending')
    const order = await Order.findById(request.order)
    if (order) {
      await Order.updateOne({ _id: order._id }, { $inc: { refundedAmount: refundAmount } })
      await revertVoucherIfFullyRefunded(order, request._id)
    }
  }

  pushHistory(request, 'completed', req.user._id, String(note).slice(0, 300))
  request.completedAt = new Date()
  await request.save()
  await notifyCustomer(request, refunding ? 'Hoàn tất, chờ chuyển hoàn tiền' : 'Hoàn tất')
  res.json(request)
})

// @route PUT /api/returns/:id/refund-paid  (admin xác nhận đã chuyển khoản hoàn tiền)
const markRefundPaid = asyncHandler(async (req, res) => {
  const request = await ReturnRequest.findById(req.params.id)
  if (!request) fail(res, 404, 'Không tìm thấy yêu cầu')
  if (request.status !== 'completed' || request.refund.status !== 'pending') fail(res, 400, 'Yêu cầu không có khoản hoàn tiền đang chờ chuyển')
  request.set('refund.status', 'paid')
  request.set('refund.paidAt', new Date())
  request.set('refund.paidBy', req.user._id)
  request.set('refund.reference', String(req.body.reference || '').trim().slice(0, 80))
  request.history.push({ status: 'completed', by: req.user._id, at: new Date(), note: `Đã chuyển hoàn tiền ${request.refund.amount.toLocaleString('vi-VN')}đ` })
  await request.save()
  await createNotification({ type: 'refund_completed', title: `Đã hoàn ${request.refund.amount.toLocaleString('vi-VN')}đ cho yêu cầu ${request.code}`, link: '/my-returns', order: request.order, user: request.user })
  sendReturnMail(request, `Đã chuyển hoàn tiền ${request.refund.amount.toLocaleString('vi-VN')}đ`)
  res.json(request)
})

const parseDate = (v) => {
  if (!v) return undefined
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? undefined : d
}

// @route PUT /api/returns/:id/manufacturer  (theo dõi máy gửi hãng bảo hành)
const saveManufacturer = asyncHandler(async (req, res) => {
  const request = await ReturnRequest.findById(req.params.id)
  if (!request) fail(res, 404, 'Không tìm thấy yêu cầu')
  if (!['received', 'inspected', 'awaiting_manufacturer'].includes(request.status)) fail(res, 400, 'Chỉ cập nhật thông tin hãng khi đã nhận máy')
  const b = req.body
  request.manufacturer = {
    name: String(b.name || '').trim().slice(0, 80),
    ticket: String(b.ticket || '').trim().slice(0, 60),
    sentAt: parseDate(b.sentAt),
    expectedAt: parseDate(b.expectedAt),
    receivedAt: parseDate(b.receivedAt),
    result: String(b.result || '').trim().slice(0, 300),
  }
  // Hạn của bước chờ hãng theo ngày hãng hẹn trả, cộng 1 ngày đệm
  if (request.status === 'awaiting_manufacturer' && request.manufacturer.expectedAt) {
    request.set('sla.dueAt', new Date(request.manufacturer.expectedAt.getTime() + 24 * 60 * 60 * 1000))
    request.set('sla.overdueNotified', false)
  }
  request.history.push({ status: request.status, by: req.user._id, at: new Date(), note: 'Cập nhật thông tin gửi hãng' })
  await request.save()
  res.json(request)
})

// @route GET /api/returns/stats?from=&to=  (admin)
const getReturnStats = asyncHandler(async (req, res) => {
  const to = parseDate(req.query.to) || new Date()
  const from = parseDate(req.query.from) || new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000)
  const match = { createdAt: { $gte: from, $lte: to } }

  const count = (field) => ReturnRequest.aggregate([{ $match: match }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }, { $sort: { n: -1 } }])
  const [total, byKind, byReason, byStatus, byGroup, byOutcome] = await Promise.all([
    ReturnRequest.countDocuments(match),
    count('kind'), count('reason'), count('status'), count('prelimGroup'), count('settlement.outcome'),
  ])

  const byProductRaw = await ReturnRequest.aggregate([
    { $match: match },
    { $group: { _id: '$item.product', name: { $first: '$item.name' }, n: { $sum: 1 }, refunded: { $sum: '$refund.amount' } } },
    { $sort: { n: -1 } },
    { $limit: 10 },
  ])
  const soldAgg = await StockUnit.aggregate([
    { $match: { product: { $in: byProductRaw.map((p) => p._id).filter(Boolean) }, soldAt: { $exists: true } } },
    { $group: { _id: '$product', sold: { $sum: 1 } } },
  ])
  const soldMap = new Map(soldAgg.map((x) => [String(x._id), x.sold]))
  const byProduct = byProductRaw.map((p) => ({
    productId: p._id, name: p.name, requests: p.n, refunded: p.refunded,
    sold: soldMap.get(String(p._id)) || 0,
    rate: soldMap.get(String(p._id)) ? Math.round((p.n / soldMap.get(String(p._id))) * 1000) / 10 : null,
  }))

  const byLotRaw = await ReturnRequest.aggregate([
    { $match: { ...match, unit: { $exists: true } } },
    { $lookup: { from: 'stockunits', localField: 'unit', foreignField: '_id', as: 'u' } },
    { $unwind: '$u' },
    { $match: { 'u.lotCode': { $ne: '' } } },
    { $group: { _id: '$u.lotCode', n: { $sum: 1 } } },
    { $sort: { n: -1 } },
    { $limit: 10 },
  ])
  const lotSizes = await StockUnit.aggregate([
    { $match: { lotCode: { $in: byLotRaw.map((l) => l._id) } } },
    { $group: { _id: '$lotCode', size: { $sum: 1 } } },
  ])
  const lotMap = new Map(lotSizes.map((x) => [x._id, x.size]))
  const byLot = byLotRaw.map((l) => ({
    lotCode: l._id, requests: l.n, size: lotMap.get(l._id) || 0,
    rate: lotMap.get(l._id) ? Math.round((l.n / lotMap.get(l._id)) * 1000) / 10 : null,
  }))

  const [money] = await ReturnRequest.aggregate([
    { $match: { ...match, status: 'completed' } },
    { $group: { _id: null, refunded: { $sum: '$refund.amount' }, fees: { $sum: '$settlement.feeAmount' }, completed: { $sum: 1 },
      avgMs: { $avg: { $subtract: ['$completedAt', '$createdAt'] } } } },
  ])
  const now = new Date()
  const overdue = await ReturnRequest.countDocuments({ status: { $in: OPEN_STATUSES }, 'sla.dueAt': { $lt: now } })
  const pendingRefunds = await ReturnRequest.aggregate([
    { $match: { 'refund.status': 'pending' } },
    { $group: { _id: null, n: { $sum: 1 }, amount: { $sum: '$refund.amount' } } },
  ])
  const toObj = (rows) => rows.map((r) => ({ key: r._id || '', count: r.n }))

  res.json({
    from, to, total,
    byKind: toObj(byKind), byReason: toObj(byReason), byStatus: toObj(byStatus), byGroup: toObj(byGroup), byOutcome: toObj(byOutcome),
    byProduct, byLot,
    completed: money?.completed || 0,
    totalRefunded: money?.refunded || 0,
    totalFees: money?.fees || 0,
    avgHandlingDays: money?.avgMs ? Math.round((money.avgMs / (24 * 60 * 60 * 1000)) * 10) / 10 : null,
    overdue,
    pendingRefunds: { count: pendingRefunds[0]?.n || 0, amount: pendingRefunds[0]?.amount || 0 },
  })
})

export {
  getPolicy, getEligibleUnits, getOrderImeis, createReturn, getMyReturns, setRefundAccount, setShipping, cancelMine, createPickup,
  listReturns, getReturn, updateStatus, saveInspection, completeReturn, markRefundPaid, saveManufacturer, getReturnStats,
}
