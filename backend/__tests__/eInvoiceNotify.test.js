import { jest } from '@jest/globals'
import mongoose from 'mongoose'

const oid = () => new mongoose.Types.ObjectId()
const OWNER = oid()
const ORDER_ID = oid()
const order = { _id: ORDER_ID, orderCode: 'HS-100', user: OWNER, isPaid: true, status: 'delivered', totalPrice: 1080000, deliveryFee: 0, deliveredAt: new Date('2026-08-01T10:00:00+07:00'), orderItems: [{ name: 'A', qty: 1, price: 1080000 }] }
const store = []
const notify = jest.fn(async () => {})

jest.unstable_mockModule('../models/eInvoiceModel.js', () => ({
  default: { findOne: async () => null, create: async (d) => { const x = { _id: oid(), ...d }; store.push(x); return x } },
}))
jest.unstable_mockModule('../models/taxSettingModel.js', () => ({ default: { findOne: () => ({ lean: async () => null }) } }))
jest.unstable_mockModule('../models/orderModel.js', () => ({ default: { findById: async () => order } }))
jest.unstable_mockModule('../controllers/notificationController.js', () => ({ createNotification: notify }))

const { requestInvoice } = await import('../controllers/eInvoiceController.js')
const call = async (user, body) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } }
  await requestInvoice({ params: { orderId: ORDER_ID }, body, user }, res, () => {})
  return res
}
const buyer = { type: 'company', name: 'Công ty A', taxCode: '0312345678', address: 'Q1' }

describe('thông báo khi khách yêu cầu hóa đơn VAT', () => {
  beforeEach(() => { notify.mockClear(); store.length = 0 })

  it('báo cho admin kèm mã đơn và người mua', async () => {
    const res = await call({ _id: OWNER, isAdmin: false }, buyer)
    expect(res.statusCode).toBe(201)
    expect(notify).toHaveBeenCalledTimes(1)
    const arg = notify.mock.calls[0][0]
    expect(arg).toMatchObject({ type: 'invoice_request', link: '/admin/einvoices', order: ORDER_ID })
    expect(arg.title).toContain('HS-100')
    expect(arg.message).toContain('Công ty A')
    expect(arg.user).toBeUndefined()
  })

  it('admin tự tạo yêu cầu thì không tự báo cho mình', async () => {
    await call({ _id: oid(), isAdmin: true }, buyer)
    expect(notify).not.toHaveBeenCalled()
  })

  it('yêu cầu bị từ chối thì không có thông báo', async () => {
    const res = await call({ _id: OWNER, isAdmin: false }, { type: 'company', name: 'A' })
    expect(res.statusCode).toBe(400)
    expect(notify).not.toHaveBeenCalled()
  })
})
