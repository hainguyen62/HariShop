import { jest } from '@jest/globals'
import mongoose from 'mongoose'

jest.unstable_mockModule('../utils/unitStatus.js', () => ({
  buildOrderCode: async () => 'HSO-TEST-0001',
  assignUnitsForOrder: async () => [],
  releaseUnitsForOrder: async () => [],
}))
const quoteState = { quotes: [{ carrier: 'ghn', serviceCode: '2', fee: 30000 }] }
jest.unstable_mockModule('../services/shipping/ShippingService.js', () => ({
  default: { getQuotes: async () => quoteState.quotes },
}))
jest.unstable_mockModule('../controllers/notificationController.js', () => ({
  createNotification: async () => {},
}))

const { default: Order } = await import('../models/orderModel.js')
const { default: Product } = await import('../models/productModel.js')
const { addOrderItems, getOrderById, updateOrderStatus } = await import('../controllers/orderController.js')

const PID = 'b'.repeat(24)
const USER = { _id: new mongoose.Types.ObjectId(), name: 'Khách', isAdmin: false }
const dbProduct = { _id: PID, name: 'Máy A', price: 1000000, countInStock: 10, colors: [], warrantyMonths: 12 }

const address = { fullName: 'A', phone: '0900000000', province: 'HCM', ward: 'P1', detail: '1 Đường X' }
const body = (over = {}) => ({
  orderItems: [{ name: 'Máy A', qty: 2, image: '/a.png', price: 1000000, product: PID, color: '' }],
  shippingAddress: address,
  paymentMethod: 'online',
  itemsPrice: 2000000,
  deliveryFee: 30000,
  voucherDiscount: 0,
  totalPrice: 2030000,
  transferContent: 'TT123456',
  ...over,
})

const run = (handler, req) => new Promise((resolve) => {
  const res = {
    statusCode: 200,
    status(c) { this.statusCode = c; return this },
    json(d) { resolve({ status: this.statusCode, data: d }) },
    send(d) { resolve({ status: this.statusCode, data: d }) },
  }
  handler(req, res, (err) => resolve({ status: res.statusCode, error: err }))
})

let saved
let stockCalls
beforeEach(() => {
  saved = null
  stockCalls = []
  jest.spyOn(Product, 'find').mockReturnValue({ lean: async () => [dbProduct] })
  jest.spyOn(Product, 'findOneAndUpdate').mockImplementation(async (...a) => { stockCalls.push(a); return { ok: 1 } })
  jest.spyOn(Order, 'exists').mockResolvedValue(null)
  jest.spyOn(Order.prototype, 'save').mockImplementation(async function () { saved = this; return this })
  jest.spyOn(mongoose, 'startSession').mockResolvedValue({
    startTransaction() {}, async commitTransaction() {}, async abortTransaction() {}, endSession() {},
  })
})
afterEach(() => jest.restoreAllMocks())

describe('addOrderItems', () => {
  it('từ chối phí vận chuyển thấp hơn báo giá của máy chủ', async () => {
    const r = await run(addOrderItems, { body: body({ deliveryFee: 0, totalPrice: 2000000 }), user: USER })
    expect(r.status).toBe(409)
    expect(saved).toBeNull()
  })

  it('tạo đơn hợp lệ và lưu số tiền do server tính', async () => {
    const r = await run(addOrderItems, { body: body(), user: USER })
    expect(r.error).toBeUndefined()
    expect(r.status).toBe(201)
    expect(saved.totalPrice).toBe(2030000)
    expect(saved.itemsPrice).toBe(2000000)
    expect(saved.transferContent).toBe('TT123456')
    expect(stockCalls).toHaveLength(1)
  })

  it('từ chối totalPrice bị sửa nhỏ', async () => {
    const r = await run(addOrderItems, { body: body({ totalPrice: 1000 }), user: USER })
    expect(r.status).toBe(409)
    expect(saved).toBeNull()
    expect(stockCalls).toHaveLength(0)
  })

  it('từ chối itemsPrice bị sửa', async () => {
    const r = await run(addOrderItems, { body: body({ itemsPrice: 10, totalPrice: 30010 }), user: USER })
    expect(r.status).toBe(409)
    expect(saved).toBeNull()
  })

  it.each([-3, 0, 1.5])('từ chối qty = %p và không đụng tới tồn kho', async (qty) => {
    const items = [{ name: 'Máy A', qty, image: '/a.png', price: 1000000, product: PID, color: '' }]
    const r = await run(addOrderItems, { body: body({ orderItems: items }), user: USER })
    expect(r.status).toBe(400)
    expect(stockCalls).toHaveLength(0)
    expect(saved).toBeNull()
  })

  it('từ chối phí ship âm hoặc quá lớn', async () => {
    expect((await run(addOrderItems, { body: body({ deliveryFee: -500000, totalPrice: 1500000 }), user: USER })).status).toBe(400)
    expect((await run(addOrderItems, { body: body({ deliveryFee: 9999999, totalPrice: 11999999 }), user: USER })).status).toBe(400)
  })

  it('cấp mã chuyển khoản mới khi mã client đã trùng', async () => {
    Order.exists.mockImplementation(async (q) => (q.transferContent === 'TT123456' ? { _id: 1 } : null))
    const r = await run(addOrderItems, { body: body(), user: USER })
    expect(r.status).toBe(201)
    expect(saved.transferContent).toMatch(/^TT\d{6}$/)
    expect(saved.transferContent).not.toBe('TT123456')
  })
})

describe('getOrderById', () => {
  const orderOf = (owner) => ({ _id: 'o1', user: owner })
  const mockFind = (order) => jest.spyOn(Order, 'findById').mockReturnValue({ populate: async () => order })

  it('chủ đơn xem được', async () => {
    mockFind(orderOf({ _id: USER._id, name: 'Khách' }))
    const r = await run(getOrderById, { params: { id: 'o1' }, user: USER })
    expect(r.status).toBe(200)
    expect(r.data._id).toBe('o1')
  })

  it('người khác nhận 404, không lộ dữ liệu', async () => {
    mockFind(orderOf({ _id: new mongoose.Types.ObjectId(), name: 'Người khác', email: 'x@y.z' }))
    const r = await run(getOrderById, { params: { id: 'o1' }, user: USER })
    expect(r.status).toBe(404)
    expect(r.data).toBeUndefined()
  })

  it('admin xem được đơn của người khác', async () => {
    mockFind(orderOf({ _id: new mongoose.Types.ObjectId() }))
    const r = await run(getOrderById, { params: { id: 'o1' }, user: { _id: 'adm', isAdmin: true } })
    expect(r.status).toBe(200)
  })
})

describe('updateOrderStatus: codFailCount chỉ tăng khi trạng thái đổi', () => {
  it('đặt lại cùng delivery_failed không gọi lại xử lý COD', async () => {
    const User = (await import('../models/userModel.js')).default
    const user = { codFailCount: 0, codRestricted: false, save: jest.fn(async () => {}) }
    jest.spyOn(User, 'findById').mockResolvedValue(user)
    const order = {
      _id: 'o1', user: 'u1', status: 'delivery_failed', statusHistory: [], orderItems: [], paymentMethod: 'cod',
      save: async function () { return this },
    }
    jest.spyOn(Order, 'findById').mockResolvedValue(order)
    await run(updateOrderStatus, { params: { id: 'o1' }, body: { status: 'delivery_failed' }, user: { _id: 'adm', isAdmin: true } })
    expect(user.codFailCount).toBe(0)

    order.status = 'out_for_delivery'
    await run(updateOrderStatus, { params: { id: 'o1' }, body: { status: 'delivery_failed' }, user: { _id: 'adm', isAdmin: true } })
    expect(user.codFailCount).toBe(1)
  })
})
