import asyncHandler from 'express-async-handler'
import mongoose from 'mongoose'
import Product from '../models/productModel.js'
import InboundOrder from '../models/inboundOrderModel.js'
import { allocateReceipt, isActiveInbound, remainingOf } from '../utils/inbound.js'

const toView = (o) => ({
  _id: o._id,
  productId: String(o.product),
  color: o.color,
  quantity: o.quantity,
  receivedQty: o.receivedQty,
  remaining: remainingOf(o),
  expectedAt: o.expectedAt,
  supplier: o.supplier,
  note: o.note,
  createdAt: o.createdAt,
})

// Phiếu nhập kho vừa tạo thì cấn trừ vào đơn đặt hàng đang mở của đúng sản phẩm và màu
export const consumeInbound = async (productId, color, qty) => {
  const open = await InboundOrder.find({ product: productId, color: color || '', status: 'open' }).lean()
  const updates = allocateReceipt(open, qty)
  for (const u of updates) {
    await InboundOrder.updateOne({ _id: u.id }, { $set: { receivedQty: u.receivedQty, status: u.status } })
  }
}

// @desc    Ghi nhận đã đặt hàng với nhà cung cấp (chưa nhập kho)
// @route   POST /api/forecast/inbound
// @access  Private/Admin
const createInbound = asyncHandler(async (req, res) => {
  const { productId, color = '', quantity, expectedAt, supplier = '', note = '' } = req.body
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    res.status(400)
    throw new Error('Mã sản phẩm không hợp lệ')
  }
  const qty = Number(quantity)
  if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
    res.status(400)
    throw new Error('Số lượng đặt phải là số nguyên từ 1 đến 10000')
  }
  const product = await Product.findById(productId).select('name colors')
  if (!product) {
    res.status(404)
    throw new Error('Không tìm thấy sản phẩm')
  }
  const hasColors = product.colors && product.colors.length > 0
  const name = String(color || '').trim()
  if (hasColors && !product.colors.some((c) => c.name === name)) {
    res.status(400)
    throw new Error('Sản phẩm có nhiều màu, hãy chọn đúng màu cần đặt')
  }
  let expected
  if (expectedAt) {
    expected = new Date(expectedAt)
    if (Number.isNaN(expected.getTime())) {
      res.status(400)
      throw new Error('Ngày dự kiến hàng về không hợp lệ')
    }
  }
  const doc = await InboundOrder.create({
    product: product._id,
    productName: product.name,
    color: hasColors ? name : '',
    quantity: qty,
    expectedAt: expected,
    supplier: String(supplier).trim().slice(0, 120),
    note: String(note).trim().slice(0, 300),
    createdBy: req.user._id,
  })
  res.status(201).json(toView(doc))
})

// @desc    Các đơn đặt hàng đang mở của một sản phẩm
// @route   GET /api/forecast/inbound?productId=
// @access  Private/Admin
const listInbound = asyncHandler(async (req, res) => {
  const filter = { status: 'open' }
  if (req.query.productId) {
    if (!mongoose.Types.ObjectId.isValid(req.query.productId)) {
      res.status(400)
      throw new Error('Mã sản phẩm không hợp lệ')
    }
    filter.product = req.query.productId
  }
  const rows = await InboundOrder.find(filter).sort({ createdAt: -1 }).limit(200).lean()
  const now = new Date()
  res.json(rows.filter((o) => isActiveInbound(o, now)).map(toView))
})

// @desc    Huỷ đơn đặt hàng đang mở (đặt nhầm hoặc nhà cung cấp không giao)
// @route   PUT /api/forecast/inbound/:id/cancel
// @access  Private/Admin
const cancelInbound = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    res.status(400)
    throw new Error('Mã đơn đặt hàng không hợp lệ')
  }
  const result = await InboundOrder.updateOne({ _id: req.params.id, status: 'open' }, { $set: { status: 'cancelled' } })
  if (result.matchedCount !== 1) {
    res.status(404)
    throw new Error('Không tìm thấy đơn đặt hàng đang mở')
  }
  res.json({ ok: true })
})

export { createInbound, listInbound, cancelInbound }
