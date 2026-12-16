import asyncHandler from 'express-async-handler'
import mongoose from 'mongoose'
import Order from '../models/orderModel.js'
import Product from '../models/productModel.js'
import Settings from '../models/settingsModel.js'
import Voucher from '../models/voucherModel.js'
import ReturnRequest from '../models/returnRequestModel.js'
import { applyVoucherLogic } from './voucherController.js'
import { resolvePeriodRange } from '../utils/reportPeriod.js'
import { pickGranularity, buildTrendPoints } from '../utils/revenueTrend.js'
import { getProfitData } from '../utils/reportData.js'
import { createNotification } from './notificationController.js'
import { canViewOrder } from '../utils/orderAccess.js'
import { verifySepaySignature } from '../utils/sepaySignature.js'
import { validateOrderInput, validateOrderItems, computeItemsPrice, isValidDeliveryFee, expectedTotal, totalMatches, allocateTransferCode, findPriceMismatches, computeTotalWeight, voucherDiscountMatches } from '../utils/checkoutValidation.js'
import { computeWarrantyStatus } from '../utils/warranty.js'
import ghtkProvider from '../services/shipping/providers/ghtk.js'
import logger from '../utils/logger.js'
import { codAmountOf, isCodShipment, isReadyToShip } from '../utils/orderPayment.js'
import { getCurrentOrderStatus } from '../config/orderStatusConfig.js'
import { buildOrderCode, assignUnitsForOrder, releaseUnitsForOrder } from '../utils/unitStatus.js'
import { resolveOrderId } from '../utils/orderLookup.js'
import StockUnit from '../models/stockUnitModel.js'
import { parseUnitCode } from '../utils/unitCode.js'
import { planLines, checkScan, availKey, unitColorOf, EXPORT_STATUSES, EXPORT_GATED_STATUSES } from '../utils/orderExport.js'
import { escapeRegex, dateRange, numRange, sortDirection, pageParams, pagesOf } from '../utils/listQuery.js'

function isSandbox() {
  return (process.env.GHN_USE_SANDBOX || '').trim() === 'true'
}
function getGhnBaseUrl() {
  return isSandbox()
    ? 'https://dev-online-gateway.ghn.vn/shiip/public-api'
    : 'https://online-gateway.ghn.vn/shiip/public-api'
}

function ghnCredentials() {
  const trim = (keys) => {
    for (const k of keys) {
      const v = (process.env[k] || '').trim()
      if (v) return v
    }
    return ''
  }
  const token = isSandbox()
    ? trim(['GHN_TOKEN_DEV'])
    : trim(['GHN_TOKEN', 'TOKEN_GHN'])
  const shopId = isSandbox()
    ? trim(['GHN_SHOP_ID_DEV'])
    : trim(['GHN_SHOP_ID', 'ID_GHN'])
  return { token, shopId }
}

async function ghnFetchJson(path, { token, shopId, method = 'POST', body } = {}) {
  const headers = { 'Content-Type': 'application/json', Token: token }
  if (shopId) headers.ShopId = String(shopId)
  const res = await fetch(`${getGhnBaseUrl()}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || (data?.code && Number(data.code) !== 200)) {
    throw new Error(data?.message || `GHN error (${res.status})`)
  }
  return data
}

async function createGHNOrder(order, warehouseAddress) {
  const { token, shopId } = ghnCredentials()
  if (!token || !shopId) {
    console.warn('⚠️ GHN credentials missing — bỏ qua tạo vận đơn')
    return null
  }

  const addr = order.shippingAddress
  const toDistrictId = Number(addr.ghnDistrictId || 0)
  const toWardCode = String(addr.ghnWardCode || '').trim()

  if (!toDistrictId || !toWardCode) {
    console.warn('⚠️ Thiếu ghnDistrictId/ghnWardCode — bỏ qua tạo vận đơn GHN')
    return null
  }

  const fromDistrictId = Number(warehouseAddress?.ghnDistrictId || 0)
  const fromWardCode = String(warehouseAddress?.ghnWardCode || '').trim()

  const totalWeight = Math.max(1, Number(order.totalWeight || 0))
  const rawCodAmount = codAmountOf(order)
  const codAmount = Math.min(rawCodAmount, 300000)

  const payload = {
    payment_type_id: 1,
    note: order.shopMessage || '',
    required_note: 'KHONGCHOXEMHANG',
    to_name: addr.fullName || '',
    to_phone: addr.phone || '',
    to_address: addr.detail || '',
    to_ward_code: toWardCode,
    to_district_id: toDistrictId,
    cod_amount: codAmount,
    weight: totalWeight,
    length: 20,
    width: 20,
    height: 10,
    insurance_value: Math.min(Number(order.itemsPrice || 0), 5000000),
    service_type_id: 2,
    items: order.orderItems.map((item) => ({
      name: String(item.name || 'Sản phẩm'),
      code: String(item.product || ''),
      quantity: Number(item.qty || 1),
      price: Number(item.price || 0),
      weight: Number(item.weight || 200),
      length: 10,
      width: 10,
      height: 10,
    })),
  }

  if (fromDistrictId) payload.from_district_id = fromDistrictId
  if (fromWardCode) payload.from_ward_code = fromWardCode

  try {
    const res = await ghnFetchJson('/v2/shipping-order/create', { token, shopId, body: payload })
    console.log('✅ GHN order created:', res?.data?.order_code)
    return res?.data || null
  } catch (e) {
    console.error('❌ GHN create order failed:', e.message)
    return null
  }
}

// MỚI: Tạo đơn thật lên GHTK (giống createGHNOrder nhưng theo đúng API GHTK).
// Khác GHN: GHTK dùng TÊN Tỉnh/Huyện/Xã dạng chữ, không dùng mã số.
async function createGHTKOrder(order, warehouseAddress) {
  const token = (process.env.GHTK_TOKEN || '').trim()
  if (!token) {
    console.warn('⚠️ GHTK_TOKEN chưa cấu hình — bỏ qua tạo vận đơn GHTK')
    return null
  }

  const addr = order.shippingAddress
  const pickProvince = warehouseAddress?.province || ''
  const pickDistrict = warehouseAddress?.district || ''

  if (!pickProvince || !pickDistrict || !addr?.province || !addr?.district) {
    console.warn('⚠️ Thiếu tên Tỉnh/Huyện (kho hàng hoặc địa chỉ giao) — bỏ qua tạo vận đơn GHTK')
    return null
  }

  // GHTK dùng KG cho trọng lượng sản phẩm trong payload đơn hàng (khác API tính
  // phí dùng gram) — order.totalWeight của bạn đang lưu theo gram nên đổi lại.
  const rawCodAmount = codAmountOf(order)
  // GHTK quy định COD tối đa 50 triệu/đơn (khác giới hạn 300k tự đặt cho GHN ở trên)
  const codAmount = Math.min(rawCodAmount, 50000000)

  // Mã đơn nội bộ gửi cho GHTK — phải DUY NHẤT, dùng luôn _id đơn hàng của mình
  const partnerOrderId = `HS-${order._id}`

  const payload = {
    products: (order.orderItems || []).map((item) => ({
      name: String(item.name || 'Sản phẩm'),
      weight: Math.max(0.001, Number(item.weight || 200) / 1000), // gram → kg
      quantity: Number(item.qty || 1),
      product_code: String(item.product || ''),
    })),
    order: {
      id: partnerOrderId,
      pick_name: warehouseAddress?.fullName || 'HariShop',
      pick_address: warehouseAddress?.detail || '',
      pick_province: pickProvince,
      pick_district: pickDistrict,
      pick_ward: warehouseAddress?.ward || '',
      pick_tel: warehouseAddress?.phone || '',
      tel: addr.phone || '',
      name: addr.fullName || '',
      address: addr.detail || '',
      province: addr.province,
      district: addr.district,
      ward: addr.ward || '',
      hamlet: 'Khác',
      is_freeship: '1', // phí ship đã tính riêng trong đơn của mình, GHTK chỉ thu đúng pick_money
      pick_money: codAmount,
      note: order.shopMessage || '',
      value: Math.min(Number(order.itemsPrice || 0), 50000000),
      transport: 'road',
    },
  }

  const headers = { 'Content-Type': 'application/json', Token: token }
  // ⚠️ Một số tài khoản GHTK (đối tác chính thức) bắt buộc thêm header này khi
  // TẠO ĐƠN thật (khác API tính phí không cần). Nếu GHTK báo lỗi thiếu thông
  // tin đối tác, cần xin mã X-Client-Source từ GHTK rồi điền GHTK_PARTNER_CODE.
  const partnerCode = (process.env.GHTK_PARTNER_CODE || '').trim()
  if (partnerCode) headers['X-Client-Source'] = partnerCode

  try {
    const res = await fetch('https://services.giaohangtietkiem.vn/services/shipment/order/?ver=1.5', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data?.success) {
      throw new Error(data?.message || `GHTK error (HTTP ${res.status})`)
    }
    console.log('✅ GHTK order created:', data?.order?.label)
    return { ...data?.order, partnerOrderId } || null
  } catch (e) {
    console.error('❌ GHTK create order failed:', e.message)
    return null
  }
}

// Trừ tồn kho nguyên tử trong transaction, thiếu hàng ở bất kỳ sản phẩm nào thì hủy cả đơn
async function deductStockAtomic(orderItems, productMap, session) {
  for (const item of orderItems) {
    const product = productMap[item.product?.toString()]
    const productName = product?.name || item.name || 'Sản phẩm'
    const hasColors = product?.colors && product.colors.length > 0

    let updated
    if (hasColors && item.color) {
      updated = await Product.findOneAndUpdate(
        {
          _id: item.product,
          colors: { $elemMatch: { name: item.color, countInStock: { $gte: item.qty } } },
        },
        { $inc: { 'colors.$.countInStock': -item.qty, countInStock: -item.qty } },
        { session, new: true }
      )
    } else {
      updated = await Product.findOneAndUpdate(
        { _id: item.product, countInStock: { $gte: item.qty } },
        { $inc: { countInStock: -item.qty } },
        { session, new: true }
      )
    }

    if (!updated) {
      const err = new Error(
        item.color
          ? `"${productName}" (màu ${item.color}) vừa hết hàng hoặc không đủ số lượng. Vui lòng quay lại giỏ hàng để cập nhật.`
          : `"${productName}" vừa hết hàng hoặc không đủ số lượng. Vui lòng quay lại giỏ hàng để cập nhật.`
      )
      err.statusCode = 409
      throw err
    }

    console.log(`✅ Trừ stock (atomic): ${productName}${item.color ? ` [${item.color}]` : ''} -${item.qty}`)
  }
}

// ── MỚI (A3): danh sách 12 trạng thái hợp lệ + helper ────────────
const ORDER_STATUSES = [
  'pending', 'confirmed', 'packing', 'waiting_pickup', 'picked_up',
  'in_transit', 'out_for_delivery', 'delivered', 'delivery_failed',
  'returning', 'returned', 'cancelled',
]

const pushStatusHistory = (order, status, note = '', changedBy = null) => {
  order.status = status
  order.statusHistory.push({
    status,
    note: note || '',
    changedAt: new Date(),
    changedBy: changedBy || undefined,
  })
}

// Tạo vận đơn GHN/GHTK theo hãng khách chọn; không tạo lại nếu đã có mã vận đơn
async function dispatchShipment(order) {
  if (!isReadyToShip(order)) return false
  // Đơn mới chỉ giao cho đơn vị vận chuyển sau khi đã quét tem đóng gói
  if (order.exportRequired && !order.exportedAt) return false
  const provider = order.shippingProvider
  if (provider !== 'ghn' && provider !== 'ghtk') return false
  if ((provider === 'ghn' && order.ghnOrderCode) || (provider === 'ghtk' && order.ghtkLabelCode)) return false
  try {
    const settings = await Settings.findOne({ key: 'global' }).lean().catch(() => null)
    const warehouseAddress = settings?.warehouseAddress || null
    if (provider === 'ghn') {
      const ghnData = await createGHNOrder(order, warehouseAddress)
      if (!ghnData?.order_code) return false
      order.ghnOrderCode   = ghnData.order_code
      order.ghnSortCode    = ghnData.sort_code || ''
      order.ghnTrackingUrl = `https://tracking.ghn.dev/?order_code=${ghnData.order_code}`
    } else {
      const ghtkData = await createGHTKOrder(order, warehouseAddress)
      if (!ghtkData?.label) return false
      order.ghtkLabelCode = ghtkData.label
      order.ghtkPartnerId = ghtkData.partnerOrderId || ''
    }
    await order.save()
    return true
  } catch (e) {
    console.error(`❌ Lỗi tạo vận đơn ${provider} (non-fatal):`, e.message)
    return false
  }
}

// Thanh toán xong (đủ tiền hoặc chốt COD phần còn lại): xác nhận đơn rồi mới chuyển sang đơn vị vận chuyển
const confirmOrderAndShip = async (order, note) => {
  if (order.status === 'pending') {
    pushStatusHistory(order, 'confirmed', note, null)
    await order.save()
    await notifyCustomerOrderStatus(order, 'confirmed')
  }
  await dispatchShipment(order)
}

// Các trạng thái từ "đã xác nhận" trở đi chỉ hợp lệ khi đơn đã rõ cách thu tiền
const SHIPPING_STAGE_STATUSES = ['confirmed', 'packing', 'waiting_pickup', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered']
const assertPaymentSettled = (order, res, status) => {
  if (SHIPPING_STAGE_STATUSES.includes(status) && !isReadyToShip(order)) {
    res.status(400)
    throw new Error('Đơn thanh toán online chưa đủ tiền, chưa thể xác nhận hay giao hàng. Chờ khách chuyển đủ hoặc chuyển phần còn lại sang COD.')
  }
}

const assertExported = (order, res, status) => {
  if (order.exportRequired && !order.exportedAt && EXPORT_GATED_STATUSES.includes(status)) {
    res.status(400)
    throw new Error('Đơn chưa đóng gói. Hãy quét tem các máy và hoàn tất đóng gói trước khi chuyển sang bước giao hàng.')
  }
}

// ── MỚI: nhãn tiếng Việt cho từng trạng thái — dùng để soạn nội dung
// thông báo gửi cho khách hàng khi trạng thái đơn hàng thay đổi ────
const ORDER_STATUS_LABELS_VI = {
  pending:          'Đơn hàng đã được đặt thành công',
  confirmed:        'Đơn hàng đã được xác nhận',
  packing:          'Đơn hàng đã được đóng gói, đang chờ đơn vị vận chuyển lấy hàng',
  waiting_pickup:   'Đơn hàng đang chờ đơn vị vận chuyển lấy hàng',
  picked_up:        'Đơn vị vận chuyển đã lấy hàng',
  in_transit:       'Đơn hàng đang được vận chuyển',
  out_for_delivery: 'Đơn hàng đang được giao đến bạn',
  delivered:        'Đơn hàng đã giao thành công',
  delivery_failed:  'Giao hàng không thành công',
  returning:        'Đơn hàng đang được hoàn về kho',
  returned:         'Đơn hàng đã hoàn về kho',
  cancelled:        'Đơn hàng đã bị hủy',
}

// Helper: bắn thông báo trạng thái đơn hàng cho KHÁCH HÀNG (chủ đơn)
const notifyCustomerOrderStatus = async (order, status) => {
  await createNotification({
    type: 'order_status',
    title: `Đơn #${order._id.toString().slice(-6).toUpperCase()}: ${ORDER_STATUS_LABELS_VI[status] || status}`,
    message: '',
    link: `/order/${order._id}`,
    order: order._id,
    user: order.user,
  })
}

// ═══════════════ B1: Hạn chế COD với tài khoản giao hàng thất bại ═══════════════

const COD_FAIL_THRESHOLD = 2 // ngưỡng số lần giao thất bại để khóa COD

// Gửi email thông báo cho khách khi bị hạn chế / được mở lại COD
const sendCodStatusEmail = async (user, { restricted }) => {
  try {
    const gmailUser = (process.env.GMAIL_USER || '').trim()
    const gmailAppPassword = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '')
    if (!gmailUser || !gmailAppPassword) return

    const createTransporter = (await import('../config/emailConfig.js')).default
    const transporter = createTransporter()

    const subject = restricted
      ? 'HariShop - Tài khoản của bạn đã bị hạn chế thanh toán COD'
      : 'HariShop - Tài khoản của bạn đã được mở lại COD'

    const html = restricted
      ? `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #ff6b6b;">Chào ${user.name || 'Khách hàng'},</h2>
          <p>Tài khoản của bạn tại HariShop đã có <strong>${user.codFailCount} lần giao hàng thất bại</strong>
          (COD), nên hiện tại <strong>không thể chọn thanh toán khi nhận hàng (COD)</strong> cho các đơn hàng tiếp theo.</p>
          <p>Bạn vẫn có thể tiếp tục mua sắm bình thường bằng hình thức <strong>chuyển khoản / QR Code</strong>.</p>
          <p>Nếu đơn hàng kế tiếp được giao thành công, hệ thống sẽ <strong>tự động mở lại COD</strong> cho bạn.
          Nếu bạn cho rằng đây là nhầm lẫn, vui lòng liên hệ shop để được hỗ trợ.</p>
          <hr style="border: none; border-top: 1px solid #333; margin: 24px 0;">
          <p style="color: #666; font-size: 12px;">Trân trọng,<br>HariShop Team</p>
        </div>
      `
      : `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #33FFCC;">Chào ${user.name || 'Khách hàng'},</h2>
          <p>HariShop xác nhận tài khoản của bạn đã được <strong>mở lại quyền thanh toán khi nhận hàng (COD)</strong>.</p>
          <p>Bạn có thể tiếp tục sử dụng COD bình thường cho các đơn hàng tiếp theo. Cảm ơn bạn đã đồng hành cùng HariShop!</p>
          <hr style="border: none; border-top: 1px solid #333; margin: 24px 0;">
          <p style="color: #666; font-size: 12px;">Trân trọng,<br>HariShop Team</p>
        </div>
      `

    await transporter.sendMail({ from: `"HariShop" <${gmailUser}>`, to: user.email, subject, html })
  } catch (e) {
    console.warn('⚠️ Không gửi được email thông báo COD (non-fatal):', e.message)
  }
}

// Gọi mỗi khi trạng thái đơn hàng đổi sang 'delivery_failed' hoặc 'delivered'
// để tăng/khôi phục codFailCount và bật/tắt codRestricted cho user tương ứng.
const handleCodRestrictionOnStatusChange = async (order, status) => {
  try {
    if (status !== 'delivery_failed' && status !== 'delivered') return

    const User = (await import('../models/userModel.js')).default
    const user = await User.findById(order.user)
    if (!user) return

    if (status === 'delivery_failed') {
      user.codFailCount = (user.codFailCount || 0) + 1

      if (user.codFailCount >= COD_FAIL_THRESHOLD && !user.codRestricted) {
        user.codRestricted = true
        user.codRestrictedAt = new Date()
        await user.save()

        await sendCodStatusEmail(user, { restricted: true })

        // Báo Admin
        await createNotification({
          type: 'cod_restricted',
          title: `Khách "${user.name}" bị hạn chế COD (${user.codFailCount} lần giao thất bại)`,
          message: `Đơn #${order._id.toString().slice(-6).toUpperCase()}`,
          link: `/admin/user/${user._id}/edit`,
        })
        // Báo khách
        await createNotification({
          type: 'cod_restricted_customer',
          title: 'Tài khoản của bạn đã bị hạn chế thanh toán COD',
          message: `Do có ${user.codFailCount} đơn giao hàng không thành công, bạn chỉ có thể thanh toán trước qua QR cho các đơn tiếp theo.`,
          link: `/profile`,
          user: user._id,
        })
      } else {
        await user.save()
      }
    }

    if (status === 'delivered' && user.codRestricted) {
      user.codRestricted = false
      user.codFailCount = 0
      user.codUnlockedAt = new Date()
      await user.save()

      await sendCodStatusEmail(user, { restricted: false })

      await createNotification({
        type: 'cod_unlocked',
        title: 'Tài khoản của bạn đã được mở lại thanh toán COD',
        message: 'Đơn hàng gần nhất của bạn đã giao thành công.',
        link: `/profile`,
        user: user._id,
      })
    }
  } catch (e) {
    console.error('❌ Lỗi xử lý hạn chế COD (non-fatal, B1):', e.message)
  }
}

const addOrderItems = asyncHandler(async (req, res) => {
  const {
    orderItems,
    shippingAddress,
    paymentMethod,
    deliveryMethod,
    shippingProvider,
    shippingServiceCode,
    shippingServiceName,
    shippingEtaDate,
    voucherCode,
    shopMessage,
    totalWeight: frontendTotalWeight,
    itemsPrice,
    deliveryFee,
    voucherDiscount,
    taxPrice,
    shippingPrice,
    totalPrice,
    transferContent,
  } = req.body

  const inputCheck = validateOrderInput({ orderItems, shippingAddress, paymentMethod })
  if (!inputCheck.valid) {
    res.status(inputCheck.status)
    throw new Error(inputCheck.message)
  }

  // ── MỚI (B1): chặn ở backend nếu tài khoản đang bị hạn chế COD (tránh bypass frontend) ──
  if (paymentMethod === 'cod') {
    const User = (await import('../models/userModel.js')).default
    const currentUser = await User.findById(req.user._id).select('codRestricted codFailCount')
    if (currentUser?.codRestricted) {
      res.status(400)
      throw new Error('Tài khoản của bạn đang bị hạn chế thanh toán khi nhận hàng (COD) do có nhiều lần giao hàng thất bại. Vui lòng chọn thanh toán trước qua QR Code.')
    }
  }

  const itemsCheck = validateOrderItems(orderItems)
  if (!itemsCheck.valid) { res.status(itemsCheck.status); throw new Error(itemsCheck.message) }
  if (!isValidDeliveryFee(deliveryFee || 0)) { res.status(400); throw new Error('Phí vận chuyển không hợp lệ') }

  // ── MỚI (B8): kiểm tra lại GIÁ THẬT của từng sản phẩm ngay trước khi tạo đơn ──
  // Phòng trường hợp Flash Sale đã hết hạn (hoặc giá đổi) trong lúc khách đang thanh
  // toán mà chưa quay lại giỏ hàng để đồng bộ giá, hoặc dữ liệu gửi lên bị chỉnh sửa.
  // Nếu có bất kỳ sản phẩm nào lệch giá → từ chối tạo đơn, yêu cầu khách xem lại giỏ hàng
  // (an toàn hơn nhiều so với việc âm thầm tự tính lại tổng tiền).
  const productIds = [...new Set(orderItems.map((item) => item.product))]
  const currentProducts = await Product.find({ _id: { $in: productIds } }).lean()
  const productMap = {}
  currentProducts.forEach((p) => { productMap[p._id.toString()] = p })

  const priceMismatches = findPriceMismatches(orderItems, productMap)

  if (priceMismatches.length > 0) {
    res.status(409)
    const detail = priceMismatches.map((m) => `${m.name}: ${m.oldPrice.toLocaleString('vi-VN')}đ → ${m.newPrice.toLocaleString('vi-VN')}đ`).join('; ')
    throw new Error(`Giá của ${priceMismatches.length} sản phẩm đã thay đổi (có thể do khuyến mãi vừa kết thúc): ${detail}. Vui lòng quay lại giỏ hàng để cập nhật giá mới nhất trước khi đặt hàng.`)
  }

  // Tạm tính do server tính lại từ giá đã đối chiếu, số client gửi chỉ để so khớp
  const serverItemsPrice = computeItemsPrice(orderItems)
  if (Number(itemsPrice) !== serverItemsPrice) {
    res.status(409)
    throw new Error('Tạm tính không khớp với giá hiện tại, vui lòng quay lại giỏ hàng và thử lại.')
  }

  const totalWeight = computeTotalWeight(orderItems, frontendTotalWeight)

  // ── MỚI: validate voucher TRƯỚC KHI tạo đơn (fail-fast). Trước đây
  // việc kiểm tra voucher chạy SAU khi đơn đã được lưu — nếu voucher hoá
  // ra không hợp lệ (hết lượt/hết hạn/vượt giới hạn user) thì đơn vẫn
  // được tạo với giảm giá đã tính sẵn, chỉ là usedCount không tăng. Giờ
  // nếu voucher không hợp lệ, từ chối tạo đơn ngay — đúng yêu cầu "Nếu
  // không hợp lệ → Không tạo đơn, trả lỗi tương ứng".
  let voucherDoc = null
  let discountAmount = 0
  const normalizedVoucherCode = String(voucherCode || '').trim().toUpperCase()
  if (normalizedVoucherCode) {
    voucherDoc = await Voucher.findOne({ code: normalizedVoucherCode })
    if (!voucherDoc) {
      res.status(400)
      throw new Error('Mã voucher không tồn tại')
    }
    const categories = [...new Set(
      orderItems.map((item) => productMap[item.product?.toString()]?.category).filter(Boolean)
    )]
    const check = applyVoucherLogic({
      voucher: voucherDoc,
      orderAmount: serverItemsPrice,
      userId: req.user._id,
      shippingFee: deliveryFee || 0,
      categories,
    })
    if (!check.ok) {
      res.status(400)
      throw new Error(check.message)
    }
    // Số tiền giảm phải khớp với những gì backend tự tính — không tin số
    // frontend gửi lên (tránh gian lận sửa voucherDiscount trực tiếp).
    if (!voucherDiscountMatches(voucherDiscount, check.discountAmount)) {
      res.status(409)
      throw new Error('Số tiền giảm giá không khớp, vui lòng thử lại từ giỏ hàng.')
    }
    discountAmount = check.discountAmount
  }

  const serverTotal = expectedTotal({ itemsPrice: serverItemsPrice, deliveryFee, discountAmount })
  if (!(serverTotal > 0) || !totalMatches(totalPrice, serverTotal)) {
    res.status(409)
    throw new Error('Tổng tiền không khớp, vui lòng quay lại giỏ hàng và thử lại.')
  }

  // Mã chuyển khoản do server cấp, mã client gửi chỉ được dùng khi hợp lệ và chưa trùng
  const safeTransferContent = await allocateTransferCode(transferContent, async (code) => Boolean(await Order.exists({ transferContent: code })))

  // ── MỚI: gộp tạo đơn + trừ kho + tăng lượt voucher vào 1 transaction
  // MongoDB duy nhất — "tất cả hoặc không gì cả". Nếu bất kỳ sản phẩm nào
  // không đủ hàng (kể cả khi 1 trong nhiều sản phẩm của đơn hết hàng giữa
  // chừng), hoặc voucher vừa hết lượt đúng lúc này, TOÀN BỘ transaction
  // được rollback — không để lại đơn hàng "ma" hay tồn kho bị trừ nhầm.
  // Yêu cầu MongoDB chạy dạng replica set (MongoDB Atlas mặc định đã vậy).
  // Cấp mã đơn trước khi mở transaction để lỗi ở bước này không để lại phiên mở
  const orderCode = await buildOrderCode(orderItems[0], productMap[orderItems[0]?.product?.toString()])

  const session = await mongoose.startSession()
  session.startTransaction()

  const order = new Order({
    ...(orderCode ? { orderCode } : {}),
    orderItems: orderItems.map((item) => ({

      name:    item.name,
      qty:     item.qty,
      image:   item.image,
      price:   item.price,
      weight:  item.weight || 0,
      color:   item.color || '',
      // MỚI: snapshot số tháng bảo hành của sản phẩm TẠI THỜI ĐIỂM mua —
      // dùng productMap đã fetch ở trên (không tin số frontend gửi lên).
      warrantyMonths: productMap[item.product?.toString()]?.warrantyMonths ?? 12,

      product: item.product,
    })),
    user: req.user._id,
    shippingAddress,
    paymentMethod,
    deliveryMethod:      deliveryMethod || 'nhanh',
    shippingProvider:    shippingProvider || '',
    shippingServiceCode: shippingServiceCode || '',
    shippingServiceName: shippingServiceName || '',
    shippingEtaDate:     shippingEtaDate ? new Date(shippingEtaDate) : undefined,
    voucherCode:         voucherDoc ? voucherDoc.code : '',
    voucherId:           voucherDoc ? voucherDoc._id : undefined,
    voucherName:         voucherDoc ? voucherDoc.name : '',
    discountType:        voucherDoc ? voucherDoc.type : '',
    discountValue:       voucherDoc ? voucherDoc.value : 0,
    shopMessage:         shopMessage || '',
    totalWeight,
    itemsPrice:          serverItemsPrice,
    deliveryFee:         deliveryFee || 0,
    voucherDiscount:     voucherDoc ? discountAmount : 0,
    taxPrice:            taxPrice || 0,
    shippingPrice:       shippingPrice || 0,
    totalPrice:          serverTotal,
    transferContent:     safeTransferContent,
    exportRequired:      true,
    // ── MỚI (A3): khởi tạo trạng thái timeline ──────────────────
    status: 'pending',
    statusHistory: [
      { status: 'pending', note: 'Đơn hàng đã được đặt thành công', changedAt: new Date() },
    ],
  })

  let createdOrder
  try {
    await order.save({ session })

    // Trừ tồn kho ATOMIC — throw ngay nếu bất kỳ sản phẩm nào không đủ hàng
    await deductStockAtomic(orderItems, productMap, session)

    // Tăng lượt dùng voucher TRONG CÙNG transaction — nếu vừa hết lượt
    // đúng lúc này (2 khách cùng dùng 1 voucher sắp hết lượt), rollback
    // toàn bộ thay vì tạo đơn với voucher không còn hợp lệ.
    if (voucherDoc) {
      const condition = { code: voucherDoc.code, isActive: true }
      if (Number(voucherDoc.usageLimit || 0) > 0) {
        condition.usedCount = { $lt: voucherDoc.usageLimit }
      }
      const voucherUpdateResult = await Voucher.findOneAndUpdate(
        condition,
        {
          $inc: { usedCount: 1 },
          $push: { usedBy: { user: req.user._id, usedAt: new Date() } },
        },
        { session, new: false }
      )
      if (!voucherUpdateResult) {
        const err = new Error('Mã voucher vừa hết lượt sử dụng, vui lòng quay lại giỏ hàng để cập nhật.')
        err.statusCode = 409
        throw err
      }
    }

    await session.commitTransaction()
    createdOrder = order
  } catch (e) {
    await session.abortTransaction()
    res.status(e.statusCode || 500)
    throw new Error(e.message || 'Không thể tạo đơn hàng, vui lòng thử lại.')
  } finally {
    session.endSession()
  }

  // Từ đây trở đi, đơn đã được tạo + trừ kho + trừ lượt voucher thành công
  // (transaction đã commit). Các bước còn lại (tạo vận đơn GHN/GHTK, gửi
  // thông báo) vẫn giữ nguyên kiểu best-effort/non-fatal như trước — vì đây
  // là các lệnh gọi API bên ngoài, không thể tham gia transaction MongoDB.
  // Đơn COD tạo vận đơn ngay, đơn online chờ thanh toán đủ rồi mới chuyển sang đơn vị vận chuyển
  await dispatchShipment(createdOrder)

  // ── MỚI: thông báo Admin có đơn hàng mới ──────────────────────
  await createNotification({
    type: 'new_order',
    title: `Đơn hàng mới #${createdOrder._id.toString().slice(-6).toUpperCase()}`,
    message: `${req.user.name} vừa đặt đơn trị giá ${Number(createdOrder.totalPrice).toLocaleString('vi-VN')}đ`,
    link: `/order/${createdOrder._id}`,
    order: createdOrder._id,
  })

  // ── MỚI: thông báo cho KHÁCH HÀNG đặt hàng thành công ──────────
  await createNotification({
    type: 'order_placed',
    title: `Đơn #${createdOrder._id.toString().slice(-6).toUpperCase()} đã được đặt thành công`,
    message: `Tổng tiền: ${Number(createdOrder.totalPrice).toLocaleString('vi-VN')}đ`,
    link: `/order/${createdOrder._id}`,
    order: createdOrder._id,
    user: createdOrder.user,
  })

  res.status(201).json(createdOrder)
})

// @desc    Get order by ID
// @route   GET /api/orders/:id
// @access  Private
const getOrderById = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id).populate('user', 'name email codRestricted codFailCount')
  if (!order) {
    res.status(404); throw new Error('Order not found')
  }
  // Chỉ chủ đơn hoặc admin được xem, trả 404 cho người khác để không lộ việc đơn có tồn tại
  if (!canViewOrder(order, req.user)) {
    res.status(404); throw new Error('Order not found')
  }
  res.json(order)
})

// MỚI: tra cứu bảo hành công khai — không cần đăng nhập, khách vãng lai chỉ
// cần nhập mã đơn hàng + số điện thoại đặt hàng để xác minh (2 yếu tố, chống
// dò mã đơn hàng ngẫu nhiên để xem thông tin đơn của người khác).
// @route   POST /api/orders/warranty-check
// @access  Public
const checkWarranty = asyncHandler(async (req, res) => {
  const { orderId, phone } = req.body

  if (!orderId || !phone) {
    res.status(400)
    throw new Error('Vui lòng nhập đầy đủ mã đơn hàng và số điện thoại')
  }

  const resolvedId = await resolveOrderId(orderId)
  if (!resolvedId) {
    res.status(400)
    throw new Error('Mã đơn hàng không hợp lệ, vui lòng kiểm tra lại (VD: HS-261005-IP15-0001)')
  }

  const order = await Order.findById(resolvedId)

  // So khớp số điện thoại sau khi chuẩn hoá (bỏ khoảng trắng/dấu gạch) —
  // tránh false-negative do khách gõ "090 123 4567" thay vì "0901234567".
  const normalize = (s) => String(s || '').replace(/\D/g, '')
  const phoneMatches = order && normalize(order.shippingAddress?.phone) === normalize(phone)

  if (!order || !phoneMatches) {
    // MỚI: cố tình dùng chung 1 thông báo lỗi cho cả 2 trường hợp "không
    // tìm thấy đơn" và "sai số điện thoại" — không tiết lộ trường hợp nào
    // đúng/sai để tránh kẻ xấu dò mã đơn hàng ngẫu nhiên rồi thử phone.
    res.status(404)
    throw new Error('Không tìm thấy đơn hàng khớp với số điện thoại đã nhập')
  }

  const items = order.orderItems.map((item) => ({
    name:    item.name,
    image:   item.image,
    color:   item.color,
    qty:     item.qty,
    warrantyMonths: item.warrantyMonths,
    ...computeWarrantyStatus(item, order),
  }))

  res.json({
    orderId:     order.orderCode || order._id,
    isCancelled: order.isCancelled,
    isDelivered: order.isDelivered,
    deliveredAt: order.deliveredAt,
    items,
  })
})

// @desc    Update order to paid
// @route   PUT /api/orders/:id/pay
// @access  Private
const updateOrderToPaid = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (order) {
    order.isPaid = true
    order.paidAt = Date.now()
    order.paymentResult = {
      id:            req.body.id,
      status:        req.body.status,
      update_time:   req.body.update_time,
      email_address: req.body.payer.email_address,
    }
    const updatedOrder = await order.save()
    await confirmOrderAndShip(order, 'Đơn đã thanh toán, tự động xác nhận')
    res.json(updatedOrder)
  } else {
    res.status(404); throw new Error('Order not found')
  }
})

// ═══════════════ Xuất kho bằng quét tem QR ═══════════════

const loadExportContext = async (order) => {
  const ids = [...new Set((order.orderItems || []).map((i) => String(i.product)))]
  const products = await Product.find({ _id: { $in: ids } }).select('colors.name').lean()
  const hasColors = new Map(products.map((p) => [String(p._id), Array.isArray(p.colors) && p.colors.length > 0]))
  const grouped = await StockUnit.aggregate([
    { $match: { product: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) }, status: 'in_stock' } },
    { $group: { _id: { product: '$product', color: '$color' }, n: { $sum: 1 } } },
  ])
  const available = new Map(grouped.map((g) => [availKey(g._id.product, g._id.color), g.n]))
  return { hasColors, available }
}

const exportProgress = async (order) => {
  const { hasColors, available } = await loadExportContext(order)
  const scans = (order.exportScans || []).map((s) => ({ code: s.code, itemIndex: s.itemIndex, scannedAt: s.scannedAt }))
  const lines = planLines({ orderItems: order.orderItems, scans, available, hasColors })
  const manualTotal = lines.reduce((sum, l) => sum + l.manual, 0)
  const exported = Boolean(order.exportedAt)
  const paymentOk = isReadyToShip(order)
  const statusOk = EXPORT_STATUSES.includes(order.status)
  let blocked = ''
  if (!order.exportRequired) blocked = 'Đơn này tạo trước khi có bước đóng gói bằng quét tem nên không cần quét tem.'
  else if (order.isCancelled || order.status === 'cancelled') blocked = 'Đơn đã hủy.'
  else if (!exported && !paymentOk) blocked = 'Đơn online chưa đủ tiền, chờ khách chuyển đủ hoặc chuyển phần còn lại sang COD.'
  else if (!exported && !statusOk) blocked = 'Cần xác nhận đơn trước khi đóng gói.'
  return {
    exportRequired: Boolean(order.exportRequired),
    exported,
    exportedAt: order.exportedAt || null,
    unitCodes: order.unitCodes || [],
    exportManualQty: order.exportManualQty || 0,
    blocked,
    lines,
    scans,
    manualTotal,
    canComplete: !exported && !blocked && lines.every((l) => l.done) && lines.some((l) => l.qty > 0),
  }
}

const exportPrecondition = (order, res) => {
  if (!order.exportRequired) { res.status(400); throw new Error('Đơn này tạo trước khi có bước đóng gói bằng quét tem nên không cần quét tem') }
  if (order.exportedAt) { res.status(400); throw new Error('Đơn đã đóng gói') }
  if (order.isCancelled || order.status === 'cancelled') { res.status(400); throw new Error('Đơn đã hủy') }
  if (!isReadyToShip(order)) { res.status(400); throw new Error('Đơn online chưa đủ tiền, chưa thể đóng gói') }
  if (!EXPORT_STATUSES.includes(order.status)) { res.status(400); throw new Error('Cần xác nhận đơn trước khi đóng gói') }
}

// @desc    Tiến độ đóng gói của đơn
// @route   GET /api/orders/:id/export
// @access  Private/Admin
const getOrderExport = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  res.json(await exportProgress(order))
})

// @desc    Quét một tem vào đơn
// @route   POST /api/orders/:id/export/scan
// @access  Private/Admin
const scanOrderExport = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  exportPrecondition(order, res)

  const code = parseUnitCode(req.body.code)
  if (!code) { res.status(400); throw new Error('Mã quét không phải mã tem hợp lệ') }

  const unit = await StockUnit.findOne({ code }).lean()
  const { hasColors } = await loadExportContext(order)
  const verdict = checkScan({ unit, orderItems: order.orderItems, scans: order.exportScans, hasColors })
  if (!verdict.ok) { res.status(400); throw new Error(verdict.error) }

  const other = await Order.exists({ _id: { $ne: order._id }, exportedAt: null, 'exportScans.code': code })
  if (other) { res.status(400); throw new Error('Tem này đang được quét cho một đơn khác chưa hoàn tất') }

  const pushed = await Order.updateOne(
    { _id: order._id, 'exportScans.code': { $ne: code } },
    { $push: { exportScans: { code, itemIndex: verdict.itemIndex, scannedAt: new Date(), scannedBy: req.user?._id } } }
  )
  if (pushed.modifiedCount === 0) { res.status(400); throw new Error('Tem này đã quét cho đơn này rồi') }

  const fresh = await Order.findById(order._id)
  res.status(201).json({ code, ...(await exportProgress(fresh)) })
})

// @desc    Bỏ một tem đã quét nhầm
// @route   DELETE /api/orders/:id/export/scan/:code
// @access  Private/Admin
const removeOrderExportScan = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  if (order.exportedAt) { res.status(400); throw new Error('Đơn đã đóng gói, không bỏ tem được') }
  await Order.updateOne({ _id: order._id }, { $pull: { exportScans: { code: String(req.params.code).toUpperCase() } } })
  const fresh = await Order.findById(order._id)
  res.json(await exportProgress(fresh))
})

// @desc    Hoàn tất đóng gói: tem đã quét chuyển sang đã bán, đơn sang "Đã đóng gói", rồi tạo vận đơn
// @route   PUT /api/orders/:id/export/complete
// @access  Private/Admin
const completeOrderExport = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  exportPrecondition(order, res)

  const progress = await exportProgress(order)
  const pending = progress.lines.filter((l) => !l.done)
  if (pending.length > 0) {
    res.status(400)
    throw new Error(`Còn thiếu tem: ${pending.map((l) => `${l.name}${l.color ? ` (${l.color})` : ''} ${l.scanned}/${l.needScan}`).join(', ')}`)
  }
  if (progress.manualTotal > 0 && !req.body.confirmManual) {
    res.status(400)
    throw new Error(`Có ${progress.manualTotal} máy chưa có tem trong kho. Xác nhận xuất thủ công để tiếp tục.`)
  }

  const codes = (order.exportScans || []).map((s) => s.code)
  if (codes.length > 0) {
    const now = new Date()
    const r = await StockUnit.updateMany(
      { code: { $in: codes }, status: 'in_stock' },
      { $set: { status: 'sold', soldOrder: order._id, soldAt: now } }
    )
    if ((r.modifiedCount || 0) !== codes.length) {
      await StockUnit.updateMany(
        { code: { $in: codes }, soldOrder: order._id, status: 'sold' },
        { $set: { status: 'in_stock' }, $unset: { soldOrder: '', soldAt: '' } }
      )
      res.status(409)
      throw new Error('Có tem vừa được bán ở đơn khác, vui lòng quét lại các tem của đơn này')
    }
  }

  order.unitCodes = codes
  order.exportedAt = new Date()
  order.exportedBy = req.user?._id
  order.exportManualQty = progress.manualTotal
  const manualNote = progress.manualTotal > 0 ? `, ${progress.manualTotal} máy xuất thủ công` : ''
  pushStatusHistory(order, 'packing', `Đã đóng gói ${codes.length} máy quét tem${manualNote}, chờ đơn vị vận chuyển lấy hàng`, req.user?._id)
  await order.save()

  await dispatchShipment(order)
  await notifyCustomerOrderStatus(order, 'packing')

  res.json(await exportProgress(order))
})

// @desc    Admin chuyển đơn online chuyển thiếu sang thu phần còn lại khi nhận hàng (COD)
// @route   PUT /api/orders/:id/cod-remainder
// @access  Private/Admin
const enableCodRemainder = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }

  const received = order.paymentReceivedAmount || 0
  if (order.paymentMethod === 'cod' || order.isPaid || order.isCancelled || order.status === 'cancelled') {
    res.status(400); throw new Error('Chỉ áp dụng cho đơn online đang chờ thanh toán và chưa hủy')
  }
  if (order.partialCod) { res.status(400); throw new Error('Đơn đã được chuyển sang thu phần còn lại khi nhận hàng') }
  if (received <= 0 || received >= order.totalPrice) {
    res.status(400); throw new Error('Đơn phải đã nhận một phần tiền và còn thiếu mới chuyển được')
  }

  order.partialCod = true
  order.partialCodAt = new Date()
  order.codRemainderAmount = order.totalPrice - received
  const remain = order.codRemainderAmount.toLocaleString('vi-VN')
  pushStatusHistory(order, order.status || 'pending', `Đã nhận ${received.toLocaleString('vi-VN')}đ, phần còn lại ${remain}đ thu khi nhận hàng`, req.user?._id)
  await order.save()

  await createNotification({
    type: 'payment_underpaid',
    title: `Đơn #${order._id.toString().slice(-6).toUpperCase()}: thanh toán ${remain}đ khi nhận hàng`,
    message: `Shop đã nhận ${received.toLocaleString('vi-VN')}đ. Phần còn lại ${remain}đ bạn trả cho shipper khi nhận hàng.`,
    link: `/order/${order._id}`,
    order: order._id,
    user: order.user,
  })

  await confirmOrderAndShip(order, 'Chốt thu phần còn lại khi nhận hàng, xác nhận đơn')
  res.json(order)
})

// @desc    Admin đánh dấu đã thu tiền / chưa thu tiền cho đơn hàng thanh toán COD
// @route   PUT /api/orders/:id/cod-payment
// @access  Private/Admin
const updateCodPaymentStatus = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) {
    res.status(404)
    throw new Error('Order not found')
  }

  if (order.paymentMethod !== 'cod' && !order.partialCod) {
    res.status(400)
    throw new Error('Chức năng này chỉ áp dụng cho đơn hàng thanh toán khi nhận hàng (COD).')
  }

  const { isPaid } = req.body
  if (typeof isPaid !== 'boolean') {
    res.status(400)
    throw new Error('Thiếu hoặc sai định dạng trạng thái thanh toán (isPaid phải là true/false).')
  }

  order.isPaid = isPaid
  order.paidAt = isPaid ? (order.paidAt || new Date()) : null
  // Đơn COD phần còn lại: thu xong thì tổng đã nhận bằng giá trị đơn
  if (order.partialCod && isPaid) order.paymentReceivedAmount = order.totalPrice

  const updatedOrder = await order.save()
  res.json(updatedOrder)
})

// @desc    Update order to delivered
// @route   PUT /api/orders/:id/deliver
// @access  Private/Admin
const updateOrderToDelivered = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (order) {
    assertPaymentSettled(order, res, 'delivered')
    assertExported(order, res, 'delivered')
    order.isDelivered = true
    order.deliveredAt = Date.now()
    // ── MỚI (A3): đồng bộ với timeline trạng thái ─────────────
    pushStatusHistory(order, 'delivered', 'Giao hàng thành công', req.user?._id)
    await assignUnitsForOrder(order)
    const updatedOrder = await order.save()

    // ── MỚI: thông báo giao hàng thành công (Admin) ────────────
    await createNotification({
      type: 'order_delivered',
      title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} đã giao thành công`,
      message: `Doanh thu: ${Number(order.totalPrice).toLocaleString('vi-VN')}đ`,
      link: `/order/${order._id}`,
      order: order._id,
    })

    // ── MỚI: thông báo cho KHÁCH HÀNG ──────────────────────────
    await notifyCustomerOrderStatus(order, 'delivered')

    // ── MỚI (B1): reset hạn chế COD nếu giao thành công ────────
    await handleCodRestrictionOnStatusChange(order, 'delivered')

    res.json(updatedOrder)
  } else {
    res.status(404); throw new Error('Order not found')
  }
})

// Hủy vận đơn GHN nếu có, không ném lỗi: GHN từ chối khi hàng đã được lấy, khi đó admin xử lý tay
async function cancelGHNShipment(order) {
  if (!order.ghnOrderCode) return { attempted: false, ok: true }
  try {
    const { token, shopId } = ghnCredentials()
    await ghnFetchJson('/v2/switch-status/cancel', { token, shopId, body: { order_codes: [order.ghnOrderCode] } })
    logger.info(`[Cancel] Đã hủy vận đơn GHN ${order.ghnOrderCode}`)
    return { attempted: true, ok: true }
  } catch (e) {
    logger.warn(`[Cancel] Không hủy được vận đơn GHN ${order.ghnOrderCode}: ${e.message}`)
    return { attempted: true, ok: false, message: String(e.message || 'lỗi không rõ').slice(0, 120) }
  }
}

// @desc    Admin cập nhật trạng thái đơn hàng chi tiết (timeline)
// @route   PUT /api/orders/:id/status
// @access  Private/Admin
const updateOrderStatus = asyncHandler(async (req, res) => {
  const { status, note } = req.body

  if (!status || !ORDER_STATUSES.includes(status)) {
    res.status(400)
    throw new Error(`Trạng thái không hợp lệ. Phải là một trong: ${ORDER_STATUSES.join(', ')}`)
  }

  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }

  assertPaymentSettled(order, res, status)
  assertExported(order, res, status)

  const previousStatus = order.status
  const statusChanged = previousStatus !== status

  // Admin hủy đơn thì hủy luôn vận đơn GHN, tránh shipper vẫn đến lấy hàng
  let historyNote = note
  if (status === 'cancelled' && statusChanged) {
    const carrier = await cancelGHNShipment(order)
    if (carrier.attempted && !carrier.ok) {
      historyNote = `${note ? `${note}. ` : ''}Chưa hủy được vận đơn GHN ${order.ghnOrderCode} (${carrier.message}), cần hủy tay trên GHN`
    }
  }

  pushStatusHistory(order, status, historyNote, req.user?._id)

  // ── Đồng bộ các cờ cũ (isDelivered/isCancelled) để tương thích
  // ngược với các phần code khác đang dùng isDelivered/isCancelled ──
  if (status === 'delivered') {
    order.isDelivered = true
    order.deliveredAt = order.deliveredAt || new Date()
    await assignUnitsForOrder(order)
  }
  if (status === 'cancelled') {
    order.isCancelled = true
    order.cancelledAt = order.cancelledAt || new Date()
  }

  // ── MỚI: hoàn tồn kho khi đơn kết thúc hẳn ở trạng thái 'cancelled'
  // hoặc 'returned' (khách trả hàng sau khi đã nhận). Không hoàn ở
  // 'delivery_failed' vì đơn còn có thể giao lại — chỉ hoàn khi đã
  // chắc chắn không đến tay khách. Có cờ stockRestored chống hoàn 2 lần
  // (ví dụ đơn từng được hoàn qua approveCancelOrder trước đó).
  if (status === 'cancelled' || status === 'returned') {
    await restoreStockForOrder(order)
    await revertVoucherForOrder(order)
    await flagRefundForCancelledUnpaid(order)
  }

  const updatedOrder = await order.save()

  // Admin xác nhận đơn đã đủ điều kiện thu tiền thì tạo vận đơn nếu chưa có
  if (SHIPPING_STAGE_STATUSES.includes(status)) await dispatchShipment(order)

  // ── MỚI: thông báo Admin khi trạng thái chuyển sang giao thành công ──
  if (status === 'delivered') {
    await createNotification({
      type: 'order_delivered',
      title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} đã giao thành công`,
      message: `Doanh thu: ${Number(order.totalPrice).toLocaleString('vi-VN')}đ`,
      link: `/order/${order._id}`,
      order: order._id,
    })
  }

  // ── MỚI: thông báo cho KHÁCH HÀNG ở MỌI lần thay đổi trạng thái ──
  await notifyCustomerOrderStatus(order, status)

  // ── MỚI (B1): tăng codFailCount / khóa COD khi giao thất bại, reset khi giao thành công ──
  // Chỉ tính khi trạng thái thật sự đổi, đặt lại cùng trạng thái không cộng thêm lần nữa
  if (statusChanged) await handleCodRestrictionOnStatusChange(order, status)

  res.json(updatedOrder)
})

// @desc    Get logged in user orders
// @route   GET /api/orders/myorders
// @access  Private
const getMyOrders = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.user._id)) {
    res.status(400); throw new Error('Invalid user ID')
  }
  const orders = await Order.find({ user: req.user._id })
  res.json(orders)
})

// @desc    Get all orders
// @route   GET /api/orders
// @access  Private/Admin
// ── MỚI: sort theo cột kiểu FC Online (click header) cho trang admin
// quản lý đơn hàng. Vì "Tên khách" nằm ở collection User (ref populate)
// và "Trạng thái thanh toán"/"Trạng thái giao hàng" là dữ liệu có Ý
// NGHĨA NGHIỆP VỤ theo thứ tự riêng (không phải chuỗi để sort a-z),
// nên không thể dùng Order.find().sort() đơn thuần — phải dùng
// aggregation pipeline:
//  - $lookup + $unwind để join sang User (thay cho .populate())
//  - $addFields tính "rank" số cho paymentStatus/deliveryStatus theo
//    đúng thứ tự tiến trình nghiệp vụ, rồi sort theo rank đó.
const getOrders = asyncHandler(async (req, res) => {
  const requestedOrder = sortDirection(req.query.order)
  const sortBy = req.query.sortBy
  const hasColumnSort = Boolean(sortBy) && requestedOrder !== null

  // Rank "Trạng thái giao hàng" theo đúng thứ tự tiến trình vận chuyển
  // (không sort chuỗi a-z, ví dụ "cancelled" không được đứng trước "confirmed").
  const deliveryStatusRankSwitch = {
    $switch: {
      branches: ORDER_STATUSES.map((status, index) => ({
        case: { $eq: ['$status', status] },
        then: index,
      })),
      // Đơn cũ chưa có field `status` (trước khi có timeline 12 trạng thái):
      // suy ra rank tạm từ isDelivered/isCancelled để không bị lỗi/loại khỏi sort.
      default: {
        $cond: [
          { $eq: ['$isCancelled', true] },
          ORDER_STATUSES.indexOf('cancelled'),
          {
            $cond: [
              { $eq: ['$isDelivered', true] },
              ORDER_STATUSES.indexOf('delivered'),
              ORDER_STATUSES.indexOf('pending'),
            ],
          },
        ],
      },
    },
  }

  // Rank "Trạng thái thanh toán" theo đúng ý nghĩa hiển thị ở
  // OrderListScreen (renderPaymentStatus): chưa thanh toán < yêu cầu
  // hoàn tiền < từ chối hoàn tiền < đã thanh toán < đã hoàn tiền.
  const paymentStatusRankSwitch = {
    $switch: {
      branches: [
        { case: { $eq: ['$refundStatus', 'completed'] }, then: 4 },
        { case: { $eq: ['$refundStatus', 'rejected'] }, then: 2 },
        { case: { $eq: ['$refundStatus', 'requested'] }, then: 1 },
        { case: { $eq: ['$isPaid', true] }, then: 3 },
      ],
      default: 0,
    },
  }

  const match = {}
  const created = dateRange(req.query.startDate, req.query.endDate)
  if (created) match.createdAt = created
  const total = numRange(req.query.minTotal, req.query.maxTotal)
  if (total) match.totalPrice = total
  if (req.query.paymentMethod === 'cod') match.paymentMethod = 'cod'
  if (req.query.paymentMethod === 'online') match.paymentMethod = { $ne: 'cod' }
  if (ORDER_STATUSES.includes(req.query.status)) match.deliveryStatusKey = req.query.status

  const paymentRanks = { unpaid: 0, refund_requested: 1, refund_rejected: 2, paid: 3, refunded: 4 }
  if (Object.prototype.hasOwnProperty.call(paymentRanks, req.query.paymentState)) match.paymentStatusRank = paymentRanks[req.query.paymentState]
  if (req.query.paymentState === 'overpaid') match.overpaidRefundStatus = 'pending'

  const keyword = String(req.query.keyword || '').trim()
  if (keyword) {
    const rx = new RegExp(escapeRegex(keyword), 'i')
    match.$or = [
      { orderCode: rx },
      { $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: escapeRegex(keyword), options: 'i' } } },
      { '_userDoc.name': rx },
      { '_userDoc.email': rx },
      { 'shippingAddress.fullName': rx },
      { 'shippingAddress.phone': rx },
    ]
  }

  let sortStage = { createdAt: -1, _id: 1 } // mặc định: đơn mới nhất lên đầu
  if (hasColumnSort) {
    const sortFields = {
      orderId: '_id',
      customerName: '_userDoc.name',
      totalPrice: 'totalPrice',
      paymentStatus: 'paymentStatusRank',
      deliveryStatus: 'deliveryStatusRank',
      createdAt: 'createdAt',
    }
    if (Object.prototype.hasOwnProperty.call(sortFields, sortBy)) sortStage = { [sortFields[sortBy]]: requestedOrder, _id: 1 }
  }

  const stages = [
    { $lookup: { from: 'users', localField: 'user', foreignField: '_id', as: '_userDoc' } },
    { $unwind: { path: '$_userDoc', preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        deliveryStatusRank: deliveryStatusRankSwitch,
        paymentStatusRank: paymentStatusRankSwitch,
      },
    },
    {
      $addFields: {
        deliveryStatusKey: {
          $arrayElemAt: [ORDER_STATUSES, '$deliveryStatusRank'],
        },
      },
    },
    { $match: match },
  ]

  // Không có pageNumber thì giữ kiểu trả về cũ (mảng) cho nơi khác đang gọi
  const projectUser = { $addFields: { user: { _id: '$_userDoc._id', name: '$_userDoc.name' } } }
  if (req.query.pageNumber === undefined) {
    const all = await Order.aggregate([...stages, { $sort: sortStage }, projectUser, { $project: { _userDoc: 0 } }])
    return res.json(all)
  }

  const { page, pageSize, skip } = pageParams(req.query.pageNumber)
  const [result] = await Order.aggregate([
    ...stages,
    {
      $facet: {
        rows: [
          { $sort: sortStage },
          { $skip: skip },
          { $limit: pageSize },
          projectUser,
          { $project: { _userDoc: 0 } },
        ],
        count: [{ $count: 'n' }],
      },
    },
  ])
  const count = result?.count?.[0]?.n || 0
  res.json({ orders: result?.rows || [], page, pages: pagesOf(count, pageSize), total: count })
})

// ── MỚI (A3): map trạng thái GHN sang 12 trạng thái nội bộ ───────
const GHN_TO_ORDER_STATUS = {
  ready_to_pick: 'waiting_pickup',
  picking:       'waiting_pickup',
  money_collect_picking: 'waiting_pickup',
  picked:        'picked_up',
  storing:       'in_transit',
  transporting:  'in_transit',
  sorting:       'in_transit',
  delivering:    'out_for_delivery',
  money_collect_delivering: 'out_for_delivery',
  delivered:     'delivered',
  delivery_fail: 'delivery_failed',
  waiting_to_return: 'returning',
  return:        'returning',
  returned:      'returned',
  cancel:        'cancelled',
}

// ⚠️ MỚI: mapping mã trạng thái GHTK (1-12, theo tài liệu công khai của GHTK)
// sang 12 trạng thái nội bộ. GIỐNG GHI CHÚ trong services/shipping/providers/
// ghtk.js: hàm track() gọi API này CHƯA từng được đối chiếu với 1 đơn GHTK
// THẬT — nếu bạn dùng GHTK thật, nên tạo 1 đơn test, gọi thử endpoint
// /api/orders/:id/track, so sánh currentStatusCode trả về với bảng mã dưới
// đây trước khi tin tưởng hoàn toàn vào auto-sync này.
const GHTK_TO_ORDER_STATUS = {
  '1':  'pending',           // Chưa tiếp nhận
  '2':  'confirmed',         // Đã tiếp nhận
  '3':  'picked_up',         // Đã lấy hàng / đã nhập kho
  '4':  'out_for_delivery',  // Đã điều phối giao hàng / đang giao
  '5':  'delivered',         // Đã giao hàng (chưa đối soát)
  '6':  'delivered',         // Đã đối soát (giao thành công, đã chốt tiền COD)
  '7':  'delivery_failed',   // Không lấy được hàng
  '8':  'waiting_pickup',    // Hoãn lấy hàng
  '9':  'delivery_failed',   // Không giao được hàng
  '10': 'out_for_delivery',  // Delay giao hàng (vẫn đang giao, chỉ trễ)
  '11': 'cancelled',         // Hủy đơn hàng
  '12': 'returned',          // Bồi hoàn (trả hàng về, đã hoàn tiền COD)
  '13': 'in_transit',        // Delay đơn hàng (trễ chung chung)
  '20': 'pending',           // Chờ xác nhận hủy
}

// MỚI: bản GHTK của syncOrderStatusFromGHN — cấu trúc giống hệt để dễ đối
// chiếu, dùng chung các helper hoàn kho/hoàn voucher/thông báo đã có sẵn.
async function syncOrderStatusFromGHTK(order) {
  const trackingId = order.ghtkLabelCode
  if (!trackingId) {
    return { available: false, reason: 'Đơn hàng chưa có mã vận đơn GHTK' }
  }

  const { events, currentStatusCode } = await ghtkProvider.track(trackingId)

  const mappedStatus = GHTK_TO_ORDER_STATUS[currentStatusCode]
  let statusChanged = false
  const regress = order.exportedAt && (mappedStatus === 'pending' || mappedStatus === 'confirmed')
  if (mappedStatus && !regress && mappedStatus !== order.status && !order.isCancelled) {
    pushStatusHistory(order, mappedStatus, `Tự động cập nhật từ GHTK (mã ${currentStatusCode})`)
    if (mappedStatus === 'cancelled') {
      order.isCancelled = true
      order.cancelledAt = order.cancelledAt || new Date()
    }
    if (mappedStatus === 'delivered') {
      order.isDelivered = true
      order.deliveredAt = order.deliveredAt || new Date()
      await assignUnitsForOrder(order)
    }
    if (mappedStatus === 'cancelled' || mappedStatus === 'returned') {
      await restoreStockForOrder(order)
      await revertVoucherForOrder(order)
      await flagRefundForCancelledUnpaid(order)
    }
    await order.save()
    await notifyCustomerOrderStatus(order, mappedStatus)
    await handleCodRestrictionOnStatusChange(order, mappedStatus)
    statusChanged = true
  }

  return {
    available: true,
    orderCode: trackingId,
    currentStatus: currentStatusCode,
    events,
    estimatedDelivery: order.shippingEtaDate || null,
    statusChanged,
  }
}

// MỚI: Tách phần "gọi GHN lấy trạng thái mới nhất + tự cập nhật đơn hàng nội
// bộ" ra hàm riêng — dùng chung cho cả 2 luồng:
//  1) trackOrder (thủ công — khách/admin bấm nút "Theo dõi vận chuyển")
//  2) autoSyncPendingGHNOrders (tự động — chạy định kỳ nền, xem cuối file)
// Hàm này KHÔNG đụng tới req/res, chỉ nhận vào 1 document Order và trả về
// dữ liệu tracking để nơi gọi tự quyết định làm gì tiếp (render JSON, log...).
async function syncOrderStatusFromGHN(order) {
  const orderCode = order.ghnOrderCode
  if (!orderCode) {
    return { available: false, reason: 'Đơn hàng chưa có mã vận đơn GHN' }
  }

  const { token } = ghnCredentials()
  const data = await ghnFetchJson('/v2/shipping-order/detail', {
    token, method: 'POST', body: { order_code: orderCode },
  })
  const ghnOrder = Array.isArray(data?.data) ? data.data[0] : data?.data
  const log = Array.isArray(ghnOrder?.log) ? ghnOrder.log : []
  const events = log.map((l) => ({
    status:      l?.status || '',
    description: l?.status || '',
    location:    '',
    time:        l?.updated_date ? new Date(l.updated_date).toISOString() : null,
  }))

  // Tự động cập nhật status nội bộ theo GHN nếu khác
  const mappedStatus = GHN_TO_ORDER_STATUS[ghnOrder?.status]
  let statusChanged = false
  if (mappedStatus && mappedStatus !== order.status && !order.isCancelled) {
    pushStatusHistory(order, mappedStatus, `Tự động cập nhật từ GHN (${ghnOrder?.status})`)
    if (mappedStatus === 'cancelled') {
      order.isCancelled = true
      order.cancelledAt = order.cancelledAt || new Date()
    }
    // SỬA: cùng loại lỗi vừa phát hiện ở nhánh 'cancelled' — trước đây khi
    // GHN tự báo "đã giao" qua auto-sync (không phải admin bấm tay), cờ
    // isDelivered không hề được set true dù status đã là 'delivered'.
    if (mappedStatus === 'delivered') {
      order.isDelivered = true
      order.deliveredAt = order.deliveredAt || new Date()
      await assignUnitsForOrder(order)
    }
    // ── MỚI: hoàn tồn kho khi GHN báo đơn đã hủy/hoàn về — đây là
    // đường dẫn thứ 3 (ngoài approveCancelOrder và updateOrderStatus)
    // trước đây bị bỏ sót, khiến đơn bị hủy TRÊN GHN rồi đồng bộ về
    // hệ thống nội bộ không hề hoàn kho.
    if (mappedStatus === 'cancelled' || mappedStatus === 'returned') {
      await restoreStockForOrder(order)
      await revertVoucherForOrder(order)
      await flagRefundForCancelledUnpaid(order)
    }
    await order.save()
    await notifyCustomerOrderStatus(order, mappedStatus)
    await handleCodRestrictionOnStatusChange(order, mappedStatus)
    statusChanged = true
  }

  return {
    available: true,
    orderCode,
    trackingUrl: order.ghnTrackingUrl || `https://tracking.ghn.dev/?order_code=${orderCode}`,
    currentStatus: ghnOrder?.status || '',
    events,
    estimatedDelivery: order.shippingEtaDate || null,
    statusChanged,
  }
}

// @desc    Track GHN shipment for an order
// @route   GET /api/orders/:id/track
// @access  Private
const trackOrder = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  if (order.user.toString() !== req.user._id.toString() && !req.user.isAdmin) {
    res.status(401); throw new Error('Không có quyền xem đơn hàng này')
  }

  if (!order.ghnOrderCode) {
    return res.json({
      available: false,
      reason: 'Đơn hàng chưa có mã vận đơn GHN',
      order: {
        _id: order._id,
        status: order.isCancelled ? 'cancelled'
          : order.isDelivered ? 'delivered'
          : order.isPaid ? 'paid'
          : 'pending',
      },
    })
  }

  try {
    const result = await syncOrderStatusFromGHN(order)
    res.json(result)
  } catch (e) {
    console.error('❌ GHN track error:', e.message)
    res.status(500); throw new Error(`Không thể theo dõi đơn hàng: ${e.message}`)
  }
})

// MỚI: khóa đơn giản chống chạy chồng lệnh — nếu lần chạy trước (do số đơn
// quá nhiều, mỗi đơn lại gọi API GHN thật) chưa xong mà đã tới giờ chạy lần
// tiếp theo (mỗi 10 phút, xem server.js), sẽ BỎ QUA lần trigger mới thay vì
// chạy chồng lên — tránh gọi trùng GHN cho cùng 1 đơn và tránh 2 lần chạy
// cùng ghi đè trạng thái lộn xộn.
let isSyncingGHN = false

// MỚI: Tự động đồng bộ trạng thái cho TẤT CẢ đơn đang giao qua GHN, chạy định
// kỳ nền (xem lịch chạy trong server.js). Chỉ xử lý đơn:
//  - có ghnOrderCode (đã tạo vận đơn GHN thật)
//  - chưa huỷ, chưa giao xong (không cần theo dõi nữa)
// Xử lý theo LÔ song song (SYNC_BATCH_SIZE đơn/lô, có delay nhẹ giữa các lô)
// thay vì tuần tự từng đơn — giảm đáng kể tổng thời gian 1 chu kỳ khi số đơn
// tăng lên, mà vẫn không dồn dập toàn bộ request lên GHN cùng lúc. Lỗi ở 1
// đơn không làm dừng các đơn còn lại.
const SYNC_BATCH_SIZE = 5
const SYNC_BATCH_DELAY_MS = 500 // nghỉ giữa mỗi lô (không phải giữa mỗi đơn)

async function autoSyncPendingGHNOrders() {
  // ── Khóa chống chồng lệnh ─────────────────────────────────────────
  if (isSyncingGHN) {
    logger.info('[Auto-sync GHN] Lần chạy trước chưa xong — bỏ qua lần này.')
    return
  }
  isSyncingGHN = true

  try {
    // SỬA LỖI: điều kiện cũ chỉ kiểm tra 2 cờ boolean isCancelled/isDelivered —
    // nếu vì lý do gì đó status đã là 'cancelled'/'delivered'/'returned' nhưng
    // 2 cờ này chưa/không được cập nhật theo (dữ liệu cũ trước khi có field
    // status, hoặc bị lệch do sửa tay), đơn đó sẽ bị đồng bộ MÃI MÃI vì điều
    // kiện chưa từng nhìn vào status. Giờ kiểm tra CẢ status lẫn 2 cờ cũ —
    // chỉ cần 1 trong 2 nguồn báo "đã kết thúc" là dừng, không chờ cả 2 khớp.
    const pendingOrders = await Order.find({
      // MỚI: thêm $exists: true — $ne: '' một mình sẽ khớp NHẦM cả các đơn
      // hàng cũ (tạo trước khi field ghnOrderCode tồn tại trong schema),
      // vì với MongoDB, field không tồn tại cũng được coi là "khác rỗng".
      ghnOrderCode: { $exists: true, $ne: '' },
      isCancelled: { $ne: true },
      isDelivered: { $ne: true },
      $or: [
        { status: { $exists: false } },
        { status: { $nin: ['cancelled', 'delivered', 'returned'] } },
      ],
    })

    if (pendingOrders.length === 0) return

    logger.info(`[Auto-sync GHN] Đang kiểm tra ${pendingOrders.length} đơn hàng (lô ${SYNC_BATCH_SIZE} đơn/lần)...`)
    let updatedCount = 0

    // Chia thành các lô SYNC_BATCH_SIZE đơn, xử lý SONG SONG trong từng lô,
    // nghỉ SYNC_BATCH_DELAY_MS giữa các lô để không dồn dập GHN cùng lúc.
    for (let i = 0; i < pendingOrders.length; i += SYNC_BATCH_SIZE) {
      const batch = pendingOrders.slice(i, i + SYNC_BATCH_SIZE)

      const results = await Promise.allSettled(
        batch.map((order) => syncOrderStatusFromGHN(order))
      )

      results.forEach((result, idx) => {
        const order = batch[idx]
        if (result.status === 'fulfilled') {
          if (result.value?.statusChanged) {
            updatedCount++
            logger.info(`[Auto-sync GHN] Đơn #${order._id.toString().slice(-6)} → ${order.status}`)
          }
        } else {
          logger.error(`[Auto-sync GHN] Lỗi đơn #${order._id.toString().slice(-6)}: ${result.reason?.message}`)
        }
      })

      // Còn lô tiếp theo thì mới nghỉ (lô cuối không cần)
      if (i + SYNC_BATCH_SIZE < pendingOrders.length) {
        await new Promise((resolve) => setTimeout(resolve, SYNC_BATCH_DELAY_MS))
      }
    }

    if (updatedCount > 0) {
      logger.info(`[Auto-sync GHN] Hoàn tất — đã cập nhật ${updatedCount}/${pendingOrders.length} đơn.`)
    }
  } finally {
    // Luôn mở khóa dù có lỗi giữa chừng — nếu không, 1 lần lỗi sẽ khóa cứng
    // chức năng này mãi mãi cho tới khi restart server.
    isSyncingGHN = false
  }
}

// MỚI: bản GHTK của autoSyncPendingGHNOrders — cùng cấu trúc khóa chống
// chồng lệnh + xử lý theo lô song song, chỉ khác nguồn dữ liệu (ghtkLabelCode
// thay vì ghnOrderCode, gọi syncOrderStatusFromGHTK thay vì …FromGHN).
let isSyncingGHTK = false

async function autoSyncPendingGHTKOrders() {
  if (isSyncingGHTK) {
    logger.info('[Auto-sync GHTK] Lần chạy trước chưa xong — bỏ qua lần này.')
    return
  }
  isSyncingGHTK = true

  try {
    const pendingOrders = await Order.find({
      // MỚI: thêm $exists: true — lý do xem chú thích ở autoSyncPendingGHNOrders.
      ghtkLabelCode: { $exists: true, $ne: '' },
      isCancelled: { $ne: true },
      isDelivered: { $ne: true },
      $or: [
        { status: { $exists: false } },
        { status: { $nin: ['cancelled', 'delivered', 'returned'] } },
      ],
    })

    if (pendingOrders.length === 0) return

    logger.info(`[Auto-sync GHTK] Đang kiểm tra ${pendingOrders.length} đơn hàng (lô ${SYNC_BATCH_SIZE} đơn/lần)...`)
    let updatedCount = 0

    for (let i = 0; i < pendingOrders.length; i += SYNC_BATCH_SIZE) {
      const batch = pendingOrders.slice(i, i + SYNC_BATCH_SIZE)

      const results = await Promise.allSettled(
        batch.map((order) => syncOrderStatusFromGHTK(order))
      )

      results.forEach((result, idx) => {
        const order = batch[idx]
        if (result.status === 'fulfilled') {
          if (result.value?.statusChanged) {
            updatedCount++
            logger.info(`[Auto-sync GHTK] Đơn #${order._id.toString().slice(-6)} → ${order.status}`)
          }
        } else {
          logger.error(`[Auto-sync GHTK] Lỗi đơn #${order._id.toString().slice(-6)}: ${result.reason?.message}`)
        }
      })

      if (i + SYNC_BATCH_SIZE < pendingOrders.length) {
        await new Promise((resolve) => setTimeout(resolve, SYNC_BATCH_DELAY_MS))
      }
    }

    if (updatedCount > 0) {
      logger.info(`[Auto-sync GHTK] Hoàn tất — đã cập nhật ${updatedCount}/${pendingOrders.length} đơn.`)
    }
  } finally {
    isSyncingGHTK = false
  }
}

// @desc    Customer requests order cancellation
// @route   PUT /api/orders/:id/cancel-request
// @access  Private
const cancelOrderRequest = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  if (order.user.toString() !== req.user._id.toString()) { res.status(401); throw new Error('Không có quyền') }
  if (order.isDelivered) { res.status(400); throw new Error('Đơn hàng đã giao, không thể hủy') }
  if (order.isCancelled) { res.status(400); throw new Error('Đơn hàng đã bị hủy') }
  // ── MỚI: trước đây chặn cứng mọi đơn ĐÃ THANH TOÁN (order.isPaid), khiến
  // khách chuyển khoản QR trước không có cách nào tự yêu cầu hủy trong hệ
  // thống (chỉ COD mới hủy được). Giờ cho phép hủy cả đơn đã thanh toán,
  // miễn là ĐƠN VỊ VẬN CHUYỂN CHƯA LẤY HÀNG — sau khi Admin duyệt hủy, đơn
  // chuyển sang trạng thái 'cancelled' và khách có thể dùng ngay chức năng
  // yêu cầu hoàn tiền hiện có (requestRefund) vì điều kiện của nó đã khớp
  // (isPaid + status cancelled).
  const currentStatus = getCurrentOrderStatus(order)
  const NOT_YET_PICKED_UP = ['pending', 'confirmed', 'packing', 'waiting_pickup']
  if (!NOT_YET_PICKED_UP.includes(currentStatus)) {
    res.status(400)
    throw new Error('Đơn hàng đã được đơn vị vận chuyển lấy hàng, không thể tự hủy. Vui lòng chờ nhận hàng và dùng chức năng yêu cầu hoàn tiền nếu cần.')
  }
  // ── MỚI: chặn gửi yêu cầu hủy trùng lặp khi đã có 1 yêu cầu đang chờ xử lý ──
  if (order.cancelRequest?.requested) {
    res.status(400); throw new Error('Bạn đã gửi yêu cầu hủy đơn này trước đó, vui lòng chờ Admin xử lý')
  }

  order.cancelRequest = {
    requested: true,
    reason: req.body.reason || '',
    requestedAt: Date.now(),
  }
  const updatedOrder = await order.save()

  // ── MỚI: thông báo Admin có yêu cầu huỷ đơn ─────────────────
  await createNotification({
    type: 'cancel_request',
    title: `Yêu cầu huỷ đơn #${order._id.toString().slice(-6).toUpperCase()}`,
    message: req.body.reason ? `Lý do: ${req.body.reason}` : 'Khách hàng yêu cầu huỷ đơn',
    link: `/order/${order._id}`,
    order: order._id,
  })

  res.json(updatedOrder)
})

// ── MỚI: hàm dùng chung hoàn tồn kho cho 1 đơn hàng — dùng ở cả
// approveCancelOrder (khách yêu cầu hủy được duyệt) VÀ updateOrderStatus
// (admin/GHN đẩy trạng thái sang 'cancelled' hoặc 'returned'). Có cờ
// order.stockRestored để đảm bảo CHỈ hoàn kho ĐÚNG 1 LẦN dù đơn có đi
// qua nhiều đường dẫn khác nhau tới cùng kết cục "không giao được".
const restoreStockForOrder = async (order) => {
  if (order.stockRestored) {
    console.log(`ℹ️ Đơn #${order._id} đã hoàn kho trước đó, bỏ qua.`)
    return
  }
  // Giành quyền hoàn kho bằng một lệnh nguyên tử, hai tiến trình cùng hoàn một đơn thì chỉ một bên được cộng
  const claim = await Order.updateOne({ _id: order._id, stockRestored: { $ne: true } }, { $set: { stockRestored: true } })
  if (claim.modifiedCount === 0) {
    order.stockRestored = true
    return
  }
  await releaseUnitsForOrder(order)

  try {
    const Product = (await import('../models/productModel.js')).default
    for (const item of order.orderItems) {
      const product = await Product.findById(item.product)
      if (!product) continue

      if (product.colors && product.colors.length > 0 && item.color) {
        const colorIndex = product.colors.findIndex((c) => c.name === item.color)
        if (colorIndex !== -1) {
          product.colors[colorIndex].countInStock += item.qty
          await product.save()
          console.log(`✅ Hoàn stock: ${product.name} [${item.color}] +${item.qty}`)
        }
      } else {
        product.countInStock += item.qty
        await product.save()
      }
    }
    order.stockRestored = true
  } catch (e) {
    console.error('❌ Lỗi hoàn stock (non-fatal):', e.message)
    await Order.updateOne({ _id: order._id }, { $set: { stockRestored: false } })
  }
}

// ── MỚI: hàm dùng chung hoàn usedCount + gỡ usedBy của voucher cho 1 đơn
// — dùng ở approveCancelOrder, updateOrderStatus, syncOrderStatusFromGHN,
// deleteOrder. Có cờ order.voucherReverted để chỉ hoàn ĐÚNG 1 LẦN.
const revertVoucherForOrder = async (order) => {
  if (!order.voucherCode || order.voucherReverted) return
  try {
    await Voucher.findOneAndUpdate(
      { code: order.voucherCode, usedCount: { $gt: 0 } },
      {
        $inc: { usedCount: -1 },
        $pull: { usedBy: { user: order.user } },
      }
    )
    order.voucherReverted = true
    console.log(`✅ Hoàn usedCount voucher: ${order.voucherCode}`)
  } catch (e) {
    console.error('❌ Lỗi hoàn usedCount voucher (non-fatal):', e.message)
  }
}

// Đơn chưa đủ tiền mà bị hủy: đưa số tiền đã nhận vào quy trình hoàn tiền thừa
const flagRefundForCancelledUnpaid = async (order) => {
  const received = order.paymentReceivedAmount || 0
  if (order.isPaid || received <= 0 || order.overpaidRefundStatus !== 'none') return
  order.overpaidAmount = received
  order.overpaidRefundStatus = 'pending'
  const shortId = order._id.toString().slice(-6).toUpperCase()
  const money = received.toLocaleString('vi-VN')
  pushStatusHistory(order, order.status || 'cancelled', `Đơn hủy khi mới nhận ${money}đ, cần hoàn lại cho khách`, null)
  await createNotification({
    type: 'payment_overpaid',
    title: `Đơn #${shortId} cần hoàn ${money}đ`,
    message: 'Đơn đã hủy khi khách chuyển chưa đủ, admin chuyển khoản hoàn lại thủ công.',
    link: `/order/${order._id}`,
    order: order._id,
    user: null,
  })
  await createNotification({
    type: 'payment_overpaid',
    title: `Đơn #${shortId} đã hủy, hoàn lại ${money}đ`,
    message: 'Vui lòng vào đơn hàng, nhập thông tin ngân hàng để nhận lại tiền đã chuyển.',
    link: `/order/${order._id}`,
    order: order._id,
    user: order.user,
  })
}

// ── MỚI: tự động hủy đơn thanh toán online (SePay QR) nếu quá 24 giờ vẫn
// chưa thanh toán. Không áp dụng cho đơn COD (khách trả tiền lúc nhận hàng,
// không có khái niệm "hết hạn thanh toán trước"). Dùng lại đúng 2 helper
// hoàn kho/hoàn voucher đã có (restoreStockForOrder, revertVoucherForOrder)
// để không viết trùng logic — đơn tự hủy được xử lý giống hệt đơn admin
// duyệt hủy, chỉ khác người thực hiện (hệ thống, không phải admin).
let isCancellingUnpaid = false

const AUTO_CANCEL_UNPAID_HOURS = 24

async function autoCancelUnpaidOnlineOrders() {
  if (isCancellingUnpaid) {
    logger.info('[Auto-cancel] Lần chạy trước chưa xong — bỏ qua lần này.')
    return
  }
  isCancellingUnpaid = true

  try {
    const deadline = new Date(Date.now() - AUTO_CANCEL_UNPAID_HOURS * 60 * 60 * 1000)

    const overdueOrders = await Order.find({
      paymentMethod: 'online',
      isPaid: false,
      partialCod: { $ne: true },
      isCancelled: { $ne: true },
      status: { $ne: 'cancelled' },
      createdAt: { $lte: deadline },
    })

    if (overdueOrders.length === 0) return

    logger.info(`[Auto-cancel] Tự động hủy ${overdueOrders.length} đơn quá ${AUTO_CANCEL_UNPAID_HOURS}h chưa thanh toán...`)

    for (const order of overdueOrders) {
      try {
        // Đơn cũ đã lỡ có vận đơn GHN thì hủy vận đơn trước, tránh shipper vẫn đi lấy hàng
        if (order.ghnOrderCode) {
          try {
            const { token, shopId } = ghnCredentials()
            await ghnFetchJson('/v2/switch-status/cancel', { token, shopId, body: { order_codes: [order.ghnOrderCode] } })
          } catch (e) {
            logger.warn(`[Auto-cancel] Không hủy được vận đơn GHN ${order.ghnOrderCode}: ${e.message}`)
          }
        }
        await restoreStockForOrder(order)
        await revertVoucherForOrder(order)
        await flagRefundForCancelledUnpaid(order)

        order.isCancelled  = true
        order.cancelledAt  = Date.now()
        order.cancelReason = `Tự động hủy — quá ${AUTO_CANCEL_UNPAID_HOURS} giờ chưa thanh toán`
        pushStatusHistory(order, 'cancelled', order.cancelReason, null)

        await order.save()

        await createNotification({
          type: 'cancel_approved',
          title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} đã tự động bị hủy`,
          message: `Đơn quá ${AUTO_CANCEL_UNPAID_HOURS} giờ chưa thanh toán nên đã được tự động hủy.`,
          link: `/order/${order._id}`,
          order: order._id,
          user: order.user,
        })

        logger.info(`[Auto-cancel] Đã hủy đơn #${order._id.toString().slice(-6)}`)
      } catch (e) {
        logger.error(`[Auto-cancel] Lỗi khi hủy đơn #${order._id.toString().slice(-6)}: ${e.message}`)
      }
    }
  } finally {
    isCancellingUnpaid = false
  }
}

// @desc    Admin approves order cancellation → hoàn lại tồn kho theo màu
// @route   PUT /api/orders/:id/approve-cancel
// @access  Private/Admin
const approveCancelOrder = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }

  if (order.ghnOrderCode) {
    try {
      const { token, shopId } = ghnCredentials()
      await ghnFetchJson('/v2/switch-status/cancel', {
        token, shopId, body: { order_codes: [order.ghnOrderCode] },
      })
      console.log('✅ Đã hủy vận đơn GHN:', order.ghnOrderCode)
    } catch (e) {
      console.warn('⚠️ Không thể hủy vận đơn GHN (non-fatal):', e.message)
    }
  }

  // ── Hoàn lại tồn kho theo màu khi Admin chấp thuận hủy ────
  await restoreStockForOrder(order)

  // ── Hoàn lại usedCount voucher khi Admin chấp thuận hủy ────────
  await revertVoucherForOrder(order)
  await flagRefundForCancelledUnpaid(order)

  order.isCancelled  = true
  order.cancelledAt  = Date.now()
  order.cancelReason = order.cancelRequest?.reason || ''
  order.cancelRequest = { requested: false, reason: '', requestedAt: null }
  // ── MỚI (A3): đồng bộ với timeline trạng thái ─────────────────
  pushStatusHistory(order, 'cancelled', order.cancelReason || 'Đơn hàng đã bị hủy', req.user?._id)

  const updatedOrder = await order.save()

  // ── MỚI: thông báo cho KHÁCH HÀNG đơn đã được huỷ ──────────────
  await createNotification({
    type: 'cancel_approved',
    title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} đã được hủy`,
    message: order.cancelReason ? `Lý do: ${order.cancelReason}` : '',
    link: `/order/${order._id}`,
    order: order._id,
    user: order.user,
  })

  res.json(updatedOrder)
})

const rejectCancelOrder = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  const reason = req.body?.reason || ''
  order.cancelRequest = { requested: false, reason: '', requestedAt: null }
  const updatedOrder = await order.save()

  // ── MỚI: thông báo cho KHÁCH HÀNG yêu cầu huỷ bị từ chối ────────
  await createNotification({
    type: 'cancel_rejected',
    title: `Yêu cầu hủy đơn #${order._id.toString().slice(-6).toUpperCase()} đã bị từ chối`,
    message: reason ? `Lý do: ${reason}` : 'Đơn hàng của bạn vẫn đang được xử lý bình thường.',
    link: `/order/${order._id}`,
    order: order._id,
    user: order.user,
  })

  res.json(updatedOrder)
})

// ═══════════════ A5: Hoàn tiền khi giao hàng thất bại ═══════════════

// @desc    Khách gửi yêu cầu hoàn tiền (đơn đã thanh toán nhưng giao thất bại/hoàn hàng)
// @route   PUT /api/orders/:id/refund-request
// @access  Private
const requestRefund = asyncHandler(async (req, res) => {
  const { bankName, accountNumber, accountHolder, reason } = req.body

  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  if (order.user.toString() !== req.user._id.toString()) {
    res.status(401); throw new Error('Không có quyền')
  }
  if (!order.isPaid) {
    res.status(400); throw new Error('Đơn hàng chưa thanh toán, không thể yêu cầu hoàn tiền')
  }
  // MỚI: cho phép yêu cầu hoàn tiền cả khi đơn ở trạng thái "cancelled" —
  // trước đây chỉ áp dụng cho giao hàng thất bại/hàng hoàn về kho, nhưng
  // đơn đã thanh toán mà bị hủy (VD hủy trước khi giao) cũng cần hoàn tiền.
  if (!['delivery_failed', 'returned', 'cancelled'].includes(order.status)) {
    res.status(400)
    throw new Error('Chỉ có thể yêu cầu hoàn tiền khi đơn bị hủy, giao hàng thất bại, hoặc hàng đã hoàn về kho')
  }
  if (order.refundStatus === 'requested' || order.refundStatus === 'completed') {
    res.status(400); throw new Error('Đơn hàng đã có yêu cầu hoàn tiền trước đó')
  }
  if (!bankName || !accountNumber || !accountHolder) {
    res.status(400); throw new Error('Vui lòng nhập đầy đủ thông tin tài khoản ngân hàng')
  }

  order.refundStatus = 'requested'
  order.refundRequestedAt = new Date()
  order.refundReason = reason || ''
  order.refundBankInfo = { bankName, accountNumber, accountHolder }
  const updatedOrder = await order.save()

  // ── Thông báo cho Admin ─────────────────────────────────────
  await createNotification({
    type: 'refund_request',
    title: `Yêu cầu hoàn tiền đơn #${order._id.toString().slice(-6).toUpperCase()}`,
    message: `Số tiền: ${Number(order.totalPrice).toLocaleString('vi-VN')}đ — STK: ${accountNumber} (${bankName})`,
    link: `/order/${order._id}`,
    order: order._id,
  })

  res.json(updatedOrder)
})

// @desc    Admin đánh dấu đã hoàn tiền cho khách
// @route   PUT /api/orders/:id/refund-complete
// @access  Private/Admin
const completeRefund = asyncHandler(async (req, res) => {
  const { note } = req.body

  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  if (order.refundStatus !== 'requested') {
    res.status(400); throw new Error('Đơn hàng không có yêu cầu hoàn tiền đang chờ xử lý')
  }

  // MỚI: hoàn luôn bằng totalPrice, không cho admin tự nhập số tiền
  order.refundStatus = 'completed'
  order.refundAmount = order.totalPrice
  order.refundAt = new Date()
  order.refundNote = note || ''
  const updatedOrder = await order.save()

  // ── Gửi email xác nhận hoàn tiền cho khách ──────────────────
  try {
    const gmailUser = (process.env.GMAIL_USER || '').trim()
    const gmailAppPassword = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '')
    if (gmailUser && gmailAppPassword) {
      const populatedOrder = await Order.findById(order._id).populate('user', 'name email')
      const createTransporter = (await import('../config/emailConfig.js')).default
      const transporter = createTransporter()
      await transporter.sendMail({
        from: `"HariShop" <${gmailUser}>`,
        to: populatedOrder.user.email,
        subject: `HariShop - Xác nhận hoàn tiền đơn hàng #${order._id.toString().slice(-6).toUpperCase()}`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #33FFCC;">Chào ${populatedOrder.user.name},</h2>
            <p>HariShop xác nhận đã hoàn tiền cho đơn hàng <strong>#${order._id.toString().slice(-6).toUpperCase()}</strong> của bạn.</p>
            <div style="background: #1a1a2e; color: #33FFCC; padding: 16px 20px; border-radius: 12px;
                        font-size: 20px; font-weight: bold; margin: 16px 0;">
              Số tiền hoàn: ${order.refundAmount.toLocaleString('vi-VN')}đ
            </div>
            <p><strong>Thời gian hoàn tiền:</strong> ${order.refundAt.toLocaleString('vi-VN')}</p>
            <p>Số tiền sẽ được chuyển vào tài khoản ngân hàng bạn đã cung cấp trong vòng 1-3 ngày làm việc (tuỳ ngân hàng).</p>
            ${note ? `<p><strong>Ghi chú:</strong> ${note}</p>` : ''}
            <hr style="border: none; border-top: 1px solid #333; margin: 24px 0;">
            <p style="color: #666; font-size: 12px;">Trân trọng,<br>HariShop Team</p>
          </div>
        `,
      })
    }
  } catch (e) {
    console.warn('⚠️ Không gửi được email xác nhận hoàn tiền (non-fatal):', e.message)
  }

  // ── MỚI: thông báo cho KHÁCH HÀNG đã hoàn tiền ─────────────────
  await createNotification({
    type: 'refund_completed',
    title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} đã được hoàn tiền`,
    message: `Số tiền: ${order.refundAmount.toLocaleString('vi-VN')}đ`,
    link: `/order/${order._id}`,
    order: order._id,
    user: order.user,
  })

  res.json(updatedOrder)
})

// @desc    Admin điều chỉnh lại số tiền hoàn cho đơn đã xác nhận trước đó
// @route   PUT /api/orders/:id/refund-adjust
// @access  Private/Admin
const adjustRefundAmount = asyncHandler(async (req, res) => {
  const { newAmount, note } = req.body

  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  if (order.refundStatus !== 'completed') {
    res.status(400); throw new Error('Chỉ có thể điều chỉnh khi đơn đã được xác nhận hoàn tiền')
  }

  const amount = Number(newAmount)
  if (!Number.isFinite(amount) || amount <= 0) {
    res.status(400); throw new Error('Số tiền điều chỉnh không hợp lệ')
  }
  if (amount === order.refundAmount) {
    res.status(400); throw new Error('Số tiền mới trùng với số tiền hiện tại, không có gì để điều chỉnh')
  }

  order.refundAdjustments.push({
    previousAmount: order.refundAmount,
    newAmount: amount,
    note: note || '',
    adjustedBy: req.user?._id,
  })
  order.refundAmount = amount
  const updatedOrder = await order.save()

  await createNotification({
    type: 'refund_completed',
    title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} — số tiền hoàn đã được điều chỉnh`,
    message: `Số tiền hoàn mới: ${amount.toLocaleString('vi-VN')}đ`,
    link: `/order/${order._id}`,
    order: order._id,
    user: order.user,
  })

  res.json(updatedOrder)
})

// @desc    Khách gửi thông tin ngân hàng để nhận lại tiền chuyển thừa
// @route   PUT /api/orders/:id/overpaid-refund-bank-info
// @access  Private (chủ đơn hàng)
const submitOverpaidRefundBankInfo = asyncHandler(async (req, res) => {
  const { bankName, accountNumber, accountHolder } = req.body

  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  if (order.user.toString() !== req.user._id.toString()) {
    res.status(401); throw new Error('Không có quyền')
  }
  if (order.overpaidRefundStatus !== 'pending') {
    res.status(400); throw new Error('Đơn hàng không có khoản tiền thừa đang chờ hoàn')
  }
  if (!bankName || !accountNumber || !accountHolder) {
    res.status(400); throw new Error('Vui lòng nhập đầy đủ thông tin tài khoản ngân hàng')
  }

  order.overpaidRefundBankInfo = { bankName, accountNumber, accountHolder }
  const updatedOrder = await order.save()

  await createNotification({
    type: 'payment_overpaid',
    title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} — đã có thông tin ngân hàng hoàn tiền thừa`,
    message: `${order.overpaidAmount.toLocaleString('vi-VN')}đ — STK: ${accountNumber} (${bankName})`,
    link: `/order/${order._id}`,
    order: order._id,
  })

  res.json(updatedOrder)
})

// MỚI: Admin xác nhận đã chuyển khoản thủ công hoàn tiền thừa (SePay không có API chuyển tiền tự động)
const completeOverpaidRefund = asyncHandler(async (req, res) => {
  const { note } = req.body

  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Không tìm thấy đơn hàng') }
  if (order.overpaidRefundStatus !== 'pending') {
    res.status(400); throw new Error('Đơn hàng không có khoản tiền thừa nào đang chờ hoàn')
  }

  order.overpaidRefundStatus = 'completed'
  order.overpaidRefundedAt = new Date()
  order.overpaidRefundNote = note || ''
  pushStatusHistory(
    order,
    order.status,
    `Đã hoàn ${order.overpaidAmount.toLocaleString('vi-VN')}đ tiền thừa cho khách${note ? ` — ${note}` : ''}`,
    req.user?._id
  )

  const updatedOrder = await order.save()

  await createNotification({
    type: 'refund_completed',
    title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} đã được hoàn tiền thừa`,
    message: `Số tiền: ${order.overpaidAmount.toLocaleString('vi-VN')}đ`,
    link: `/order/${order._id}`,
    order: order._id,
    user: order.user,
  })

  res.json(updatedOrder)
})

// MỚI: xác thực webhook SePay bằng HMAC-SHA256, đúng theo tài liệu chính
// thức của SePay (developer.sepay.vn/en/sepay-webhooks/xac-thuc):
//   - Header 'X-SePay-Signature': dạng 'sha256={hex_hash}'
//   - Header 'X-SePay-Timestamp': Unix giây lúc SePay ký
//   - Chuỗi được ký: `${timestamp}.${raw_body}` (dùng byte thô, KHÔNG phải
//     req.body đã parse rồi JSON.stringify lại — 2 cái có thể lệch nhau do
//     thứ tự key/khoảng trắng khác bản gốc, khiến chữ ký luôn sai)
// Đồng thời chống replay: từ chối nếu timestamp lệch giờ server quá 5 phút.
function verifySepay(req) {
  const result = verifySepaySignature({
    headers: req.headers,
    rawBody: req.rawBody ? req.rawBody.toString('utf8') : '',
    secret: process.env.SEPAY_SECRET,
    nodeEnv: process.env.NODE_ENV,
  })
  if (result.skipped) logger.warn('[SePay Webhook] SEPAY_SECRET chưa được cấu hình, đang chạy KHÔNG xác thực chữ ký. Chỉ chấp nhận khi test nội bộ.')
  if (result.misconfigured) logger.error('[SePay Webhook] Production nhưng thiếu SEPAY_SECRET, từ chối mọi webhook.')
  return result
}

const sepayWebhook = async (req, res) => {
  try {
    const verification = verifySepay(req)
    if (!verification.ok) {
      logger.warn(`[SePay Webhook] Từ chối — ${verification.reason}`)
      return res.status(401).json({ success: false, message: 'Invalid signature' })
    }

    const data = req.body
    console.log('[SePay Webhook] Nhận dữ liệu:', JSON.stringify(data, null, 2))

    // MỚI: chỉ xử lý giao dịch TIỀN VÀO — bỏ qua tiền ra (chuyển khoản đi),
    // dù dashboard SePay có lỡ để "Tất cả" thay vì chỉ "Tiền vào".
    if (data.transferType && data.transferType !== 'in') {
      return res.status(200).json({ success: true, message: 'Bỏ qua giao dịch tiền ra' })
    }

    const content = (data.content || '').toUpperCase()
    const match = content.match(/TT\d{6}/)
    if (!match) {
      return res.status(200).json({ success: true, message: 'Không khớp mã đơn hàng' })
    }

    const transferCode = match[0]
    // Mã trùng giữa nhiều đơn (dữ liệu cũ) thì ưu tiên đơn chưa trả tiền, còn mơ hồ thì không tự cộng tiền
    const candidates = await Order.find({ transferContent: transferCode }).limit(5)
    const open = candidates.filter((o) => !o.isPaid)
    if (candidates.length > 1 && open.length !== 1) {
      logger.warn(`[SePay Webhook] Mã ${transferCode} trùng ${candidates.length} đơn, cần admin đối soát thủ công`)
      return res.status(200).json({ success: true, message: 'Mã chuyển khoản trùng nhiều đơn, cần đối soát thủ công' })
    }
    const order = candidates.length > 1 ? open[0] : candidates[0]

    if (!order) {
      return res.status(200).json({ success: true, message: 'Không tìm thấy đơn hàng' })
    }
    if (order.isPaid) {
      return res.status(200).json({ success: true, message: 'Đơn hàng đã thanh toán trước đó' })
    }

    // MỚI: chống đếm trùng nếu SePay gửi lại (retry) đúng 1 giao dịch đã xử
    // lý — theo đúng khuyến nghị chính thức của SePay (dùng trường `id`).
    const sepayTxId = String(data.id ?? '')
    if (sepayTxId && order.sepayTransactionIds.includes(sepayTxId)) {
      return res.status(200).json({ success: true, message: 'Giao dịch này đã được xử lý trước đó (trùng lặp do gửi lại)' })
    }

    // Đơn đã hủy mà tiền vẫn về: không đánh dấu thanh toán, chuyển vào quy trình hoàn tiền
    if (order.isCancelled || order.status === 'cancelled') {
      const lateAmount = Number(data.transferAmount || 0)
      order.paymentReceivedAmount = (order.paymentReceivedAmount || 0) + lateAmount
      if (sepayTxId) order.sepayTransactionIds.push(sepayTxId)
      // chờ hoàn thì cộng thêm, đã hoàn rồi thì chỉ tính khoản mới, chưa có thì tính toàn bộ đã nhận
      if (order.overpaidRefundStatus === 'pending') order.overpaidAmount = (order.overpaidAmount || 0) + lateAmount
      else if (order.overpaidRefundStatus === 'completed') order.overpaidAmount = lateAmount
      else order.overpaidAmount = order.paymentReceivedAmount
      order.overpaidRefundStatus = 'pending'
      const lateNote = `Nhận ${lateAmount.toLocaleString('vi-VN')}đ sau khi đơn đã hủy, cần hoàn lại cho khách`
      pushStatusHistory(order, order.status, lateNote, null)
      await order.save()
      const lateId = order._id.toString().slice(-6).toUpperCase()
      await createNotification({
        type: 'payment_overpaid',
        title: `Đơn #${lateId} đã hủy nhưng nhận thêm ${lateAmount.toLocaleString('vi-VN')}đ`,
        message: 'Cần hoàn lại cho khách. Tổng chờ hoàn: ' + order.overpaidAmount.toLocaleString('vi-VN') + 'đ.',
        link: `/order/${order._id}`,
        order: order._id,
        user: null,
      })
      await createNotification({
        type: 'payment_overpaid',
        title: `Đơn #${lateId} đã hủy, hoàn lại ${order.overpaidAmount.toLocaleString('vi-VN')}đ`,
        message: 'Vui lòng vào đơn hàng, nhập thông tin ngân hàng để nhận lại tiền đã chuyển.',
        link: `/order/${order._id}`,
        order: order._id,
        user: order.user,
      })
      return res.status(200).json({ success: true, message: lateNote })
    }

    // MỚI: kiểm tra số tiền chuyển khoản thật (transferAmount), CỘNG DỒN với
    // các lần chuyển trước đó cho cùng đơn — hỗ trợ trường hợp khách chuyển
    // thiếu ở lần đầu rồi chuyển bù phần còn lại ở lần sau. So sánh tổng cộng
    // dồn với tổng đơn, KHÔNG so từng lần chuyển riêng lẻ (nếu so riêng lẻ,
    // lần chuyển bù—vốn nhỏ hơn tổng đơn—sẽ lại bị báo "thiếu tiền" sai).
    const transferAmount = Number(data.transferAmount || 0)
    order.paymentReceivedAmount = (order.paymentReceivedAmount || 0) + transferAmount
    if (sepayTxId) order.sepayTransactionIds.push(sepayTxId)

    if (order.partialCod && order.paymentReceivedAmount < order.totalPrice) {
      // Đơn đã chuyển sang COD phần còn lại: tiền chuyển thêm làm giảm số shipper phải thu
      order.codRemainderAmount = order.totalPrice - order.paymentReceivedAmount
      pushStatusHistory(order, order.status || 'pending', `Nhận thêm ${transferAmount.toLocaleString('vi-VN')}đ, phần thu khi nhận hàng còn ${order.codRemainderAmount.toLocaleString('vi-VN')}đ`, null)
      await order.save()
      return res.status(200).json({ success: true, message: 'Đã cập nhật phần COD còn lại' })
    }

    if (order.paymentReceivedAmount < order.totalPrice) {
      // Vẫn chưa đủ dù đã cộng dồn — KHÔNG đánh dấu đã thanh toán. Ghi lại
      // vào statusHistory để admin biết và khách có thể chuyển bù tiếp.
      const remaining = order.totalPrice - order.paymentReceivedAmount
      const note = `Đã nhận cộng dồn ${order.paymentReceivedAmount.toLocaleString('vi-VN')}đ / ${order.totalPrice.toLocaleString('vi-VN')}đ — còn thiếu ${remaining.toLocaleString('vi-VN')}đ`
      pushStatusHistory(order, order.status || 'pending', note, null)
      await order.save()

      logger.warn(`[SePay Webhook] Đơn #${order._id.toString().slice(-6)} chuyển thiếu tiền — ${note}`)

      await createNotification({
        type: 'payment_underpaid',
        title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} chuyển thiếu tiền`,
        message: note,
        link: `/order/${order._id}`,
        order: order._id,
        user: null, // thông báo cho admin, không phải khách
      })

      // Báo cho khách để chuyển bù phần còn thiếu
      await createNotification({
        type: 'payment_underpaid',
        title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} cần chuyển bù ${remaining.toLocaleString('vi-VN')}đ`,
        message: `Đã nhận ${order.paymentReceivedAmount.toLocaleString('vi-VN')}đ / ${order.totalPrice.toLocaleString('vi-VN')}đ. Vui lòng chuyển bù phần còn thiếu với cùng nội dung chuyển khoản.`,
        link: `/order/${order._id}`,
        order: order._id,
        user: order.user,
      })

      // Vẫn trả 200 + success:true — đây không phải lỗi kỹ thuật, chỉ là
      // chưa đủ điều kiện đánh dấu thanh toán. Trả success:false sẽ khiến
      // SePay hiểu nhầm là webhook thất bại rồi tự động gửi lại không cần
      // thiết (xem ghi chú ở verifySepaySignature).
      return res.status(200).json({ success: true, message: note })
    }

    order.isPaid = true
    order.paidAt = new Date()
    order.paymentResult = {
      id:            data.id || data.referenceCode || transferCode,
      status:        'COMPLETED',
      update_time:   new Date().toISOString(),
      email_address: '',
    }

    // MỚI: nếu tổng cộng dồn vượt quá giá trị đơn (chuyển thừa — kể cả
    // thừa do 1 lần hay do cộng dồn nhiều lần), vẫn đánh dấu đã thanh toán
    // nhưng đánh dấu cần hoàn tiền để admin xử lý (xem completeOverpaidRefund).
    if (order.paymentReceivedAmount > order.totalPrice) {
      const overpaid = order.paymentReceivedAmount - order.totalPrice
      order.overpaidAmount = overpaid
      order.overpaidRefundStatus = 'pending'
      pushStatusHistory(
        order,
        'confirmed',
        `Khách chuyển thừa ${overpaid.toLocaleString('vi-VN')}đ so với giá trị đơn hàng (tính cộng dồn nếu có nhiều lần chuyển) — cần hoàn tiền`,
        null
      )

      await createNotification({
        type: 'payment_overpaid',
        title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} cần hoàn tiền thừa`,
        message: `Khách chuyển thừa ${overpaid.toLocaleString('vi-VN')}đ, cần admin chuyển khoản hoàn lại thủ công.`,
        link: `/order/${order._id}`,
        order: order._id,
        user: null, // thông báo cho admin
      })

      // Báo cho khách để nhập thông tin ngân hàng nhận lại tiền thừa
      await createNotification({
        type: 'payment_overpaid',
        title: `Đơn #${order._id.toString().slice(-6).toUpperCase()} bạn đã chuyển thừa ${overpaid.toLocaleString('vi-VN')}đ`,
        message: 'Vui lòng vào đơn hàng, nhập thông tin ngân hàng để nhận lại tiền thừa.',
        link: `/order/${order._id}`,
        order: order._id,
        user: order.user,
      })
    }

    await order.save()
    console.log('[SePay Webhook] ✅ Đã cập nhật isPaid cho order:', order._id)
    await confirmOrderAndShip(order, 'Đã nhận đủ tiền, tự động xác nhận đơn')
    return res.status(200).json({ success: true, message: 'Cập nhật thanh toán thành công' })
  } catch (error) {
    console.error('[SePay Webhook] Lỗi:', error)
    return res.status(200).json({ success: false, message: 'Lỗi server' })
  }
}

// ═══════════════ A4: Thống kê doanh thu nâng cao ═══════════════
// @desc    Thống kê doanh thu chi tiết theo tháng/quý/năm/tùy chọn
// @route   GET /api/orders/admin/analytics/revenue
// @access  Private/Admin
const getRevenueAnalytics = asyncHandler(async (req, res) => {
  const { start, end, prevStart, prevEnd, label, prevLabel } = resolvePeriodRange(req.query)
  const { period = 'month' } = req.query

  // "Thành công" = status delivered — dùng chung hằng số DELIVERED_MATCH
  const deliveredMatch = DELIVERED_MATCH

  // 1) Doanh thu theo từng ngày trong kỳ hiện tại (chỉ tính đơn delivered)
  const dailyAgg = await Order.aggregate([
    { $match: { ...deliveredMatch, deliveredAt: { $gte: start, $lte: end } } },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$deliveredAt' } },
        revenue: { $sum: '$totalPrice' },
        orders: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
  ])
  const dailyRevenue = dailyAgg.map((d) => ({ date: d._id, revenue: d.revenue, orders: d.orders }))

  // Biến động doanh thu: tháng gom theo ngày, quý và năm gom theo tháng
  const granularity = pickGranularity(period, start, end)
  const trendAgg = await Order.aggregate([
    { $match: { ...deliveredMatch, deliveredAt: { $gte: start, $lte: end } } },
    {
      $group: {
        _id: { $dateToString: { format: granularity === 'month' ? '%Y-%m' : '%Y-%m-%d', date: '$deliveredAt', timezone: 'Asia/Ho_Chi_Minh' } },
        revenue: { $sum: '$totalPrice' },
        orders: { $sum: 1 },
      },
    },
  ])
  const trend = { granularity, points: buildTrendPoints({ start, end, granularity, rows: trendAgg }) }

  // Tiền đã hoàn cho khách qua đổi trả trong kỳ, tính theo ngày hoàn tất yêu cầu
  const [refundAgg] = await ReturnRequest.aggregate([
    { $match: { status: 'completed', 'refund.amount': { $gt: 0 }, completedAt: { $gte: start, $lte: end } } },
    { $group: { _id: null, total: { $sum: '$refund.amount' }, count: { $sum: 1 } } },
  ])

  // 2) So sánh doanh thu kỳ này vs kỳ trước
  const [currentAgg] = await Order.aggregate([
    { $match: { ...deliveredMatch, deliveredAt: { $gte: start, $lte: end } } },
    { $group: { _id: null, total: { $sum: '$totalPrice' }, count: { $sum: 1 } } },
  ])
  const [prevAgg] = await Order.aggregate([
    { $match: { ...deliveredMatch, deliveredAt: { $gte: prevStart, $lte: prevEnd } } },
    { $group: { _id: null, total: { $sum: '$totalPrice' }, count: { $sum: 1 } } },
  ])

  // 3) Thẻ thống kê nhanh — tính trên toàn bộ đơn ĐƯỢC TẠO trong kỳ
  //    (không chỉ delivered) để ra tỷ lệ thành công / tỷ lệ hủy chính xác
  const allOrdersInPeriod = await Order.find({ createdAt: { $gte: start, $lte: end } })
    .select('status isDelivered isCancelled totalPrice')
    .lean()

  const totalOrders = allOrdersInPeriod.length
  const successOrders = allOrdersInPeriod.filter(
    (o) => o.status === 'delivered' || (!o.status && o.isDelivered)
  ).length
  const cancelledOrders = allOrdersInPeriod.filter(
    (o) => o.status === 'cancelled' || (!o.status && o.isCancelled)
  ).length

  const successRate = totalOrders > 0 ? (successOrders / totalOrders) * 100 : 0
  const cancelRate = totalOrders > 0 ? (cancelledOrders / totalOrders) * 100 : 0

  // 4) Top 5 sản phẩm bán chạy nhất theo doanh thu (chỉ tính đơn delivered)
  const deliveredOrders = await Order.find({
    ...deliveredMatch,
    deliveredAt: { $gte: start, $lte: end },
  }).select('orderItems').lean()

  const productMap = new Map()
  for (const o of deliveredOrders) {
    for (const it of o.orderItems || []) {
      const pid = it.product ? String(it.product) : it.name
      const existing = productMap.get(pid) || {
        productId: it.product ? String(it.product) : null,
        name: it.name,
        image: it.image,
        qty: 0,
        revenue: 0,
      }
      existing.qty += Number(it.qty) || 0
      existing.revenue += (Number(it.price) || 0) * (Number(it.qty) || 0)
      productMap.set(pid, existing)
    }
  }
  const topProducts = [...productMap.values()]
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)

  const profit = await getProfitData({ start, end })

  res.json({
    period,
    label,
    profit,
    dailyRevenue,
    trend,
    comparison: {
      current:  { label,     total: currentAgg?.total || 0, count: currentAgg?.count || 0 },
      previous: { label: prevLabel, total: prevAgg?.total || 0, count: prevAgg?.count || 0 },
    },
    stats: {
      totalRevenue: currentAgg?.total || 0,
      totalRefunded: refundAgg?.total || 0,
      refundCount: refundAgg?.count || 0,
      netRevenue: (currentAgg?.total || 0) - (refundAgg?.total || 0),
      successOrders,
      totalOrders,
      cancelledOrders,
      successRate: Math.round(successRate * 10) / 10,
      cancelRate: Math.round(cancelRate * 10) / 10,
    },
    topProducts,
  })
})

// "Thành công" = status delivered — fallback isDelivered cho đơn cũ chưa có field status
// Dùng chung cho revenue-summary, brand-breakdown và analytics/revenue
const DELIVERED_MATCH = {
  $or: [
    { status: 'delivered' },
    { status: { $exists: false }, isDelivered: true },
  ],
}

// Admin: revenue summary — CHỈ tính đơn hàng đã giao thành công (status = delivered)
const getAdminRevenueSummary = asyncHandler(async (req, res) => {
  const months = Number(req.query.months || 1)
  const safeMonths = !isNaN(months) && months > 0 ? months : 1
  const now = new Date()
  const fromDate = new Date(now)
  fromDate.setMonth(fromDate.getMonth() - safeMonths)

  const [agg] = await Order.aggregate([
    { $match: { ...DELIVERED_MATCH, deliveredAt: { $gte: fromDate } } },
    { $group: { _id: null, totalRevenue: { $sum: '$totalPrice' }, paidCount: { $sum: 1 } } },
  ])

  res.json({
    months: safeMonths,
    fromDate: fromDate.toISOString(),
    totalRevenue: agg?.totalRevenue || 0,
    paidCount: agg?.paidCount || 0,
  })
})

const normalizeBrand = (brand) => {
  if (!brand) return ''
  return String(brand).trim().toLowerCase()
}

const getAdminBrandBreakdown = asyncHandler(async (req, res) => {
  const months = Number(req.query.months || 1)
  const safeMonths = !isNaN(months) && months > 0 ? months : 1
  const now = new Date()
  const fromDate = new Date(now)
  fromDate.setMonth(fromDate.getMonth() - safeMonths)

  const topBrands = ['apple', 'samsung', 'xiaomi', 'oppo', 'realme']
  const buckets = { apple: 0, samsung: 0, xiaomi: 0, oppo: 0, realme: 0, khác: 0 }

  const orders = await Order.find({
    ...DELIVERED_MATCH, deliveredAt: { $gte: fromDate },
  }).select('orderItems')

  const productIds = []
  for (const o of orders) {
    for (const it of o.orderItems || []) {
      if (it.product) productIds.push(it.product)
    }
  }

  const uniqueProductIds = [...new Set(productIds.map((id) => String(id)))]
  const products = uniqueProductIds.length
    ? await (await import('../models/productModel.js')).default
        .find({ _id: { $in: uniqueProductIds } })
        .select('_id brand')
        .lean()
    : []

  const productBrandMap = new Map(
    (products || []).map((p) => [String(p._id), normalizeBrand(p.brand)])
  )

  let totalRevenue = 0
  for (const o of orders) {
    for (const it of o.orderItems || []) {
      const pid = it.product ? String(it.product) : ''
      const brand = productBrandMap.get(pid) || ''
      const itemRevenue = (Number(it.price) || 0) * (Number(it.qty) || 0)
      totalRevenue += itemRevenue
      if (topBrands.includes(brand)) {
        buckets[brand] += itemRevenue
      } else {
        buckets['khác'] += itemRevenue
      }
    }
  }

  const labels = [...topBrands, 'khác']
  const values = labels.map((b) => buckets[b] || 0)
  const total = totalRevenue || 0
  const percentages = total ? values.map((v) => (v / total) * 100) : values.map(() => 0)

  res.json({ months: safeMonths, fromDate: fromDate.toISOString(), labels, values, percentages, totalRevenue: total })
})

// @desc    Admin xóa đơn: chỉ xóa được đơn đã hủy và không còn khoản tiền chờ hoàn
// @route   DELETE /api/orders/admin/:id
// @access  Private/Admin
const deleteOrderByAdmin = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
  if (!order) { res.status(404); throw new Error('Order not found') }
  if (!order.isCancelled && order.status !== 'cancelled') {
    res.status(400); throw new Error('Chỉ xóa được đơn đã hủy, vui lòng hủy đơn trước')
  }
  const owesMoney = order.overpaidRefundStatus === 'pending'
    || order.refundStatus === 'requested'
    || (order.isPaid && order.refundStatus !== 'completed')
  if (owesMoney) {
    res.status(400); throw new Error('Đơn còn khoản tiền chờ hoàn cho khách, hoàn tiền xong mới xóa được')
  }

  // Đơn hủy từ trước đã hoàn kho thì bỏ qua nhờ cờ đánh dấu, đơn chưa hoàn thì hoàn nốt trước khi xóa
  await restoreStockForOrder(order)
  await revertVoucherForOrder(order)

  await Order.findByIdAndDelete(req.params.id)
  res.json({ message: 'Order deleted', orderId: req.params.id })
})

export {
  addOrderItems,
  getOrderById,
  updateOrderToPaid,
  updateCodPaymentStatus,
  enableCodRemainder,
  getOrderExport,
  scanOrderExport,
  removeOrderExportScan,
  completeOrderExport,
  updateOrderToDelivered,
  updateOrderStatus,
  getMyOrders,
  getOrders,
  trackOrder,
  autoSyncPendingGHNOrders,
  autoSyncPendingGHTKOrders,
  autoCancelUnpaidOnlineOrders,
  cancelOrderRequest,
  approveCancelOrder,
  rejectCancelOrder,
  requestRefund,
  completeRefund,
  adjustRefundAmount,
  submitOverpaidRefundBankInfo,
  completeOverpaidRefund,
  checkWarranty,
  sepayWebhook,
  getAdminRevenueSummary,
  getAdminBrandBreakdown,
  getRevenueAnalytics,
  deleteOrderByAdmin,
}