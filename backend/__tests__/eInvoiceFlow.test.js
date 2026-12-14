import { jest } from '@jest/globals'
import mongoose from 'mongoose'

// Bộ nhớ giả thay cho MongoDB để chạy thử toàn bộ luồng yêu cầu, phát hành, hủy
const store = { invoices: [], seq: 0 }
const oid = () => new mongoose.Types.ObjectId()
const OWNER = oid()
const ORDER_ID = oid()
const order = {
  _id: ORDER_ID, user: OWNER, isPaid: true, status: 'delivered', totalPrice: 10800000, deliveryFee: 0, deliveredAt: new Date('2026-08-01T10:00:00+07:00'),
  orderItems: [{ name: 'Điện thoại A', qty: 1, price: 10800000 }],
}

const matches = (doc, q) => Object.entries(q).every(([k, v]) => {
  if (v && typeof v === 'object' && v.$in) return v.$in.includes(doc[k])
  return String(doc[k]) === String(v)
})
const wrap = (doc) => doc && { ...doc, save: async () => doc }

const EInvoice = {
  findOne: async (q) => wrap(store.invoices.find((d) => matches(d, q))),
  create: async (data) => { const d = { _id: oid(), createdAt: new Date(), ...data }; store.invoices.push(d); return d },
  findById: async (id) => store.invoices.find((d) => String(d._id) === String(id)) || null,
  findOneAndUpdate: async (q, upd) => {
    const d = store.invoices.find((x) => matches(x, q))
    if (!d) return null
    Object.assign(d, upd.$set)
    return d
  },
  findByIdAndUpdate: async (id, upd) => { const d = store.invoices.find((x) => String(x._id) === String(id)); Object.assign(d, upd.$set); return d },
  updateOne: async (q, upd) => { const d = store.invoices.find((x) => matches(x, q)); if (d) Object.assign(d, upd.$set) },
}

jest.unstable_mockModule('../models/eInvoiceModel.js', () => ({ default: EInvoice }))
const taxState = { doc: null }
jest.unstable_mockModule('../models/taxSettingModel.js', () => ({ default: { findOne: () => ({ lean: async () => taxState.doc }), findOneAndUpdate: async () => ({}) } }))
jest.unstable_mockModule('../controllers/notificationController.js', () => ({ createNotification: async () => {} }))
jest.unstable_mockModule('../models/orderModel.js', () => ({ default: { findById: async () => order } }))

mongoose.connection.collection = () => ({ findOneAndUpdate: async () => ({ seq: ++store.seq }) })

const { requestInvoice, issueInvoice, cancelInvoice, getInvoiceOfOrder, getTaxSettings, updateTaxSettings } = await import('../controllers/eInvoiceController.js')

const call = async (fn, { params = {}, body = {}, user = { _id: OWNER, isAdmin: false } } = {}) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } }
  let error = null
  await fn({ params, body, user, query: {} }, res, (e) => { error = e })
  return { res, error }
}
const ADMIN = { _id: oid(), isAdmin: true }
const buyer = { type: 'company', name: 'Công ty A', taxCode: '0312345678', address: 'Quận 1, HCM' }

describe('luồng hóa đơn điện tử', () => {
  beforeEach(() => { taxState.doc = null; order.deliveredAt = new Date('2026-08-01T10:00:00+07:00'); store.invoices.length = 0; store.seq = 0; order.status = 'delivered'; order.isPaid = true; delete process.env.EINVOICE_PROVIDER })

  it('khách yêu cầu, admin phát hành bằng nhà cung cấp mô phỏng', async () => {
    const r1 = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    expect(r1.res.statusCode).toBe(201)
    expect(r1.res.body.status).toBe('requested')
    expect(r1.res.body.totals.gross).toBe(10800000)
    expect(r1.res.body.vatRate).toBe(8)
    expect(r1.res.body.totals.vat).toBe(800000)

    const r2 = await call(issueInvoice, { params: { id: r1.res.body._id }, user: ADMIN })
    expect(r2.res.body.status).toBe('issued')
    expect(r2.res.body.isSimulated).toBe(true)
    expect(r2.res.body.invoiceNo).toBe('0000001')
    expect(r2.res.body.lookupCode).toHaveLength(12)
  })

  it('không tạo hai yêu cầu cho cùng một đơn', async () => {
    await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    const again = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    expect(again.res.statusCode).toBe(409)
  })

  it('không phát hành hai lần', async () => {
    const r1 = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    await call(issueInvoice, { params: { id: r1.res.body._id }, user: ADMIN })
    const twice = await call(issueInvoice, { params: { id: r1.res.body._id }, user: ADMIN })
    expect(twice.res.statusCode).toBe(409)
    expect(store.seq).toBe(1)
  })

  it('đơn chưa thanh toán và chưa giao thì không được yêu cầu', async () => {
    order.isPaid = false
    order.status = 'processing'
    const r = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    expect(r.res.statusCode).toBe(400)
  })

  it('thông tin công ty thiếu mã số thuế bị từ chối', async () => {
    const r = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: { type: 'company', name: 'A', address: 'x' } })
    expect(r.res.statusCode).toBe(400)
  })

  it('người khác không được yêu cầu cho đơn của chủ đơn', async () => {
    const r = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer, user: { _id: oid(), isAdmin: false } })
    expect(r.res.statusCode).toBe(403)
  })

  it('phát hành lỗi thì chuyển failed và cho phép thử lại', async () => {
    const r1 = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    process.env.EINVOICE_PROVIDER = 'sepay'
    const bad = await call(issueInvoice, { params: { id: r1.res.body._id }, user: ADMIN })
    expect(bad.res.statusCode).toBe(502)
    expect(store.invoices[0].status).toBe('failed')
    expect(store.invoices[0].errorMessage).toContain('SePay')

    process.env.EINVOICE_PROVIDER = 'mock'
    const retry = await call(issueInvoice, { params: { id: r1.res.body._id }, user: ADMIN })
    expect(retry.res.body.status).toBe('issued')
  })

  it('hủy cần lý do, chỉ hủy hóa đơn đã phát hành, rồi được lập lại', async () => {
    const r1 = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    const early = await call(cancelInvoice, { params: { id: r1.res.body._id }, body: { reason: 'sai' }, user: ADMIN })
    expect(early.res.statusCode).toBe(409)

    await call(issueInvoice, { params: { id: r1.res.body._id }, user: ADMIN })
    const noReason = await call(cancelInvoice, { params: { id: r1.res.body._id }, body: {}, user: ADMIN })
    expect(noReason.res.statusCode).toBe(400)

    const ok = await call(cancelInvoice, { params: { id: r1.res.body._id }, body: { reason: 'Khách trả hàng' }, user: ADMIN })
    expect(ok.res.body.status).toBe('cancelled')

    const again = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    expect(again.res.statusCode).toBe(201)
    expect(again.res.body.status).toBe('requested')
  })

  it('chủ đơn xem được hóa đơn của mình, chưa có thì trả null', async () => {
    const none = await call(getInvoiceOfOrder, { params: { orderId: ORDER_ID } })
    expect(none.res.body).toBeNull()
    await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    const got = await call(getInvoiceOfOrder, { params: { orderId: ORDER_ID } })
    expect(got.res.body.status).toBe('requested')
  })

  it('đơn giao từ 2027 tính 10% theo bảng mặc định', async () => {
    order.deliveredAt = new Date('2027-02-01T10:00:00+07:00')
    const r = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    expect(r.res.body.vatRate).toBe(10)
  })

  it('admin đổi mức thuế thì hóa đơn chờ phát hành được tính lại lúc phát hành', async () => {
    const r1 = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    expect(r1.res.body.vatRate).toBe(8)
    taxState.doc = { mode: 'deduction', rates: [{ from: '2000-01-01', ratePct: 5, note: 'thử' }] }
    const r2 = await call(issueInvoice, { params: { id: r1.res.body._id }, user: ADMIN })
    expect(r2.res.body.vatRate).toBe(5)
    expect(r2.res.body.totals.gross).toBe(10800000)
  })

  it('chế độ không tách VAT cho thuế bằng 0', async () => {
    taxState.doc = { mode: 'none', rates: [{ from: '2000-01-01', ratePct: 10, note: '' }] }
    const r = await call(requestInvoice, { params: { orderId: ORDER_ID }, body: buyer })
    expect(r.res.body.vatMode).toBe('none')
    expect(r.res.body.totals.vat).toBe(0)
  })

  it('xem và lưu cài đặt thuế, giá trị sai bị từ chối', async () => {
    const got = await call(getTaxSettings, { user: ADMIN })
    expect(got.res.body.rates.length).toBeGreaterThan(1)
    expect(typeof got.res.body.currentRatePct).toBe('number')
    const bad = await call(updateTaxSettings, { body: { rates: [{ from: 'x', ratePct: 8 }] }, user: ADMIN })
    expect(bad.res.statusCode).toBe(400)
    const ok = await call(updateTaxSettings, { body: { mode: 'deduction', rates: [{ from: '2000-01-01', ratePct: 8 }] }, user: ADMIN })
    expect(ok.res.body.currentRatePct).toBe(8)
  })
})
