import { jest } from '@jest/globals'

const notify = jest.fn(async () => {})
jest.unstable_mockModule('../controllers/notificationController.js', () => ({ createNotification: notify }))
jest.unstable_mockModule('../utils/unitStatus.js', () => ({
  buildOrderCode: async () => '', assignUnitsForOrder: async () => [], releaseUnitsForOrder: async () => [],
}))

const { default: Order } = await import('../models/orderModel.js')
const { sepayWebhook } = await import('../controllers/orderController.js')

let db
const makeOrder = (over = {}) => ({
  _id: 'a'.repeat(24), user: 'u1', totalPrice: 10000000, paymentReceivedAmount: 0, sepayTransactionIds: [],
  isPaid: false, status: 'pending', statusHistory: [], overpaidAmount: 0, overpaidRefundStatus: 'none', ...over,
})
const copy = () => ({
  ...structuredClone(db),
  async save() {
    const { save, ...data } = this
    Object.assign(db, structuredClone(data))
    return this
  },
})

beforeEach(() => {
  process.env.NODE_ENV = 'test'
  delete process.env.SEPAY_SECRET
  notify.mockClear()
  jest.spyOn(Order, 'find').mockReturnValue({ limit: async () => [copy()] })
  jest.spyOn(Order, 'findOneAndUpdate').mockImplementation(async (filter, update) => {
    const id = filter.sepayTransactionIds?.$ne
    if (id && db.sepayTransactionIds.includes(id)) return null
    db.paymentReceivedAmount += update.$inc.paymentReceivedAmount
    if (id) db.sepayTransactionIds.push(id)
    return copy()
  })
})
afterEach(() => jest.restoreAllMocks())

const send = (id, amount) => new Promise((resolve) => {
  const res = { status() { return this }, json: resolve }
  sepayWebhook({ headers: {}, body: { id, transferAmount: amount, transferType: 'in', content: 'TT123456' } }, res)
})

describe('webhook SePay', () => {
  test('chuyển thêm vào đơn đã thanh toán được ghi là tiền chờ hoàn', async () => {
    db = makeOrder({ isPaid: true, paymentReceivedAmount: 10000000 })
    await send(1, 2000000)
    expect(db.overpaidAmount).toBe(2000000)
    expect(db.overpaidRefundStatus).toBe('pending')
    expect(notify).toHaveBeenCalledTimes(2)
    await send(2, 500000)
    expect(db.overpaidAmount).toBe(2500000)
  })

  test('đã hoàn xong mà lại có tiền mới thì chỉ chờ hoàn khoản mới', async () => {
    db = makeOrder({ isPaid: true, overpaidAmount: 2000000, overpaidRefundStatus: 'completed' })
    await send(3, 300000)
    expect(db.overpaidAmount).toBe(300000)
    expect(db.overpaidRefundStatus).toBe('pending')
  })

  test('cùng một giao dịch gửi hai lần cùng lúc chỉ cộng một lần', async () => {
    db = makeOrder()
    await Promise.all([send(4, 4000000), send(4, 4000000)])
    expect(db.paymentReceivedAmount).toBe(4000000)
    expect(db.sepayTransactionIds).toEqual(['4'])
  })

  test('tiền về sau khi đơn đã hủy', async () => {
    db = makeOrder({ status: 'cancelled', isCancelled: true })
    await send(5, 700000)
    expect(db.isPaid).toBe(false)
    expect(db.overpaidAmount).toBe(700000)
  })
})
