import { jest } from '@jest/globals'

const sepay = await import('../services/einvoice/sepayProvider.js')

const invoice = {
  _id: 'abc123', vatMode: 'deduction',
  buyer: { type: 'company', name: 'Công ty A', taxCode: '0312345678', address: 'Q1', email: 'a@b.vn' },
  lines: [
    { name: 'Điện thoại A', qty: 2, gross: 21600000, net: 20000000, vat: 1600000, vatRate: 8 },
    { name: 'Giảm giá voucher', qty: 1, gross: -108000, net: -100000, vat: -8000, vatRate: 8 },
  ],
  totals: { net: 19900000, vat: 1592000, gross: 21492000 },
}
const json = (status, body) => ({ status, ok: status < 400, json: async () => body })

const setup = (routes) => {
  const calls = []
  global.fetch = jest.fn(async (url, opts = {}) => {
    const path = url.replace(/^https:\/\/[^/]+/, '')
    calls.push({ path, method: opts.method || 'GET', headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null, host: url.split('/')[2] })
    for (const [k, fn] of routes) if (k(path, opts)) return fn(path, opts)
    return json(404, { message: 'not found' })
  })
  return calls
}
const is = (m, p) => (path, o) => (o.method || 'GET') === m && path.startsWith(p)

beforeEach(() => {
  sepay.resetCache()
  Object.assign(process.env, { SEPAY_EINVOICE_CLIENT_ID: 'id', SEPAY_EINVOICE_CLIENT_SECRET: 'sec', SEPAY_POLL_INTERVAL_MS: '1', SEPAY_POLL_TIMEOUT_MS: '200' })
  delete process.env.SEPAY_EINVOICE_ENV
  delete process.env.SEPAY_EINVOICE_PROVIDER_ACCOUNT_ID
})

const base = (extra = []) => [
  [is('POST', '/v1/token'), () => json(200, { success: true, data: { access_token: 'T1', expires_in: 86400 } })],
  [is('GET', '/v1/provider-accounts'), () => json(200, { data: { items: [{ id: 'acc-1', active: true }] } })],
  ...extra,
]

describe('sepayProvider', () => {
  it('thiếu cấu hình thì báo lỗi rõ', async () => {
    delete process.env.SEPAY_EINVOICE_CLIENT_ID
    await expect(sepay.issue({ invoice, order: {} })).rejects.toThrow('SePay')
  })

  it('mapItems: giá chưa thuế, giảm giá là dòng line_type 3', () => {
    const items = sepay.mapItems(invoice.lines, false)
    expect(items[0]).toMatchObject({ line_type: 1, quantity: 2, unit_price: 10000000, tax_rate: 8, tax_amount: 1600000 })
    expect(items[1]).toMatchObject({ line_type: 3, before_discount_and_tax_amount: 100000 })
  })

  it('chế độ không tách thuế dùng giá gộp, không gửi thuế và dùng mẫu 2', () => {
    const body = sepay.buildPayload({ invoice: { ...invoice, vatMode: 'none' }, order: {}, referenceCode: 'r', accountId: 'a' })
    expect(body.template_code).toBe('2')
    expect(body.items[0]).toMatchObject({ unit_price: 10800000 })
    expect(body.items[0].tax_rate).toBeUndefined()
    expect(body.total_amount).toBe(21492000)
  })

  it('payload: ký hiệu theo năm, ngày giờ VN, is_draft boolean', () => {
    const b = sepay.buildPayload({ invoice, order: { paymentMethod: 'cod' }, referenceCode: 'r', accountId: 'a', now: new Date('2026-12-31T18:00:00Z') })
    expect(b.invoice_series).toBe('C27')
    expect(b.issued_date).toBe('2027-01-01 01:00:00')
    expect(b.is_draft).toBe(false)
    expect(b.payment_method).toBe('TM')
    expect(sepay.buildPayload({ invoice, order: { paymentMethod: 'online' }, referenceCode: 'r', accountId: 'a' }).payment_method).toBe('CK')
    expect(b.buyer).toMatchObject({ type: 'company', tax_code: '0312345678' })
  })

  it('phát hành: lấy token, tài khoản, tạo, poll Pending rồi Success; mặc định dùng sandbox', async () => {
    let polls = 0
    const calls = setup(base([
      [is('GET', '/v1/invoices/HS-abc123'), () => json(404, { message: 'x' })],
      [is('POST', '/v1/invoices/create'), () => json(200, { success: true, data: { tracking_code: 'trk-1' } })],
      [is('GET', '/v1/invoices/create/check/trk-1'), () => (++polls < 3
        ? json(200, { data: { status: 'Pending' } })
        : json(200, { data: { status: 'Success', invoice: { invoice_number: '123', issued_date: '2026-12-13 10:00:00' } } }))],
    ]))
    const r = await sepay.issue({ invoice, order: {} })
    expect(r).toMatchObject({ invoiceNo: '123', providerRef: 'trk-1', isSimulated: true, series: expect.stringMatching(/^C\d\d$/) })
    expect(calls[0].host).toBe('einvoice-api-sandbox.sepay.vn')
    expect(calls[0].headers.Authorization).toBe(`Basic ${Buffer.from('id:sec').toString('base64')}`)
    const create = calls.find((c) => c.path === '/v1/invoices/create')
    expect(create.headers.Authorization).toBe('Bearer T1')
    expect(create.body.reference_code).toBe('HS-abc123')
    expect(create.body.provider_account_id).toBe('acc-1')
    expect(polls).toBe(3)
  })

  it('production dùng host thật và không đánh dấu mô phỏng', async () => {
    process.env.SEPAY_EINVOICE_ENV = 'production'
    const calls = setup(base([
      [is('GET', '/v1/invoices/HS-'), () => json(404, {})],
      [is('POST', '/v1/invoices/create'), () => json(200, { data: { tracking_code: 't' } })],
      [is('GET', '/v1/invoices/create/check'), () => json(200, { data: { status: 'Success', invoice: { invoice_number: '9' } } })],
    ]))
    const r = await sepay.issue({ invoice, order: {} })
    expect(calls[0].host).toBe('einvoice-api.sepay.vn')
    expect(r.isSimulated).toBe(false)
  })

  it('đã có hóa đơn cùng reference_code thì dùng lại, không tạo trùng', async () => {
    const calls = setup(base([
      [is('GET', '/v1/invoices/HS-abc123'), () => json(200, { data: { status: 'issued', invoice_number: '55', issued_date: '2026-12-13 09:00:00' } })],
    ]))
    const r = await sepay.issue({ invoice, order: {} })
    expect(r.invoiceNo).toBe('55')
    expect(calls.some((c) => c.path === '/v1/invoices/create')).toBe(false)
  })

  it('Failed trả lỗi kèm lý do; Pending quá hạn báo thử lại sau', async () => {
    setup(base([
      [is('GET', '/v1/invoices/HS-'), () => json(404, {})],
      [is('POST', '/v1/invoices/create'), () => json(200, { data: { tracking_code: 't' } })],
      [is('GET', '/v1/invoices/create/check'), () => json(200, { data: { status: 'Failed', message: 'Sai mã số thuế' } })],
    ]))
    await expect(sepay.issue({ invoice, order: {} })).rejects.toThrow('Sai mã số thuế')
    sepay.resetCache()
    setup(base([
      [is('GET', '/v1/invoices/HS-'), () => json(404, {})],
      [is('POST', '/v1/invoices/create'), () => json(200, { data: { tracking_code: 't' } })],
      [is('GET', '/v1/invoices/create/check'), () => json(200, { data: { status: 'Pending' } })],
    ]))
    await expect(sepay.issue({ invoice, order: {} })).rejects.toThrow('đang xử lý')
  })

  it('lỗi API được chuyển thành thông báo', async () => {
    setup(base([
      [is('GET', '/v1/invoices/HS-'), () => json(404, {})],
      [is('POST', '/v1/invoices/create'), () => json(400, { message: 'INVALID_IS_DRAFT_TYPE' })],
    ]))
    await expect(sepay.issue({ invoice, order: {} })).rejects.toThrow('INVALID_IS_DRAFT_TYPE')
  })

  it('gặp 401 thì lấy token mới và gọi lại', async () => {
    let n = 0
    const calls = setup([
      [is('POST', '/v1/token'), () => json(200, { data: { access_token: `T${++n}`, expires_in: 86400 } })],
      [is('GET', '/v1/invoices/x/download'), (p, o) => (calls.at(-1).headers.Authorization === 'Bearer T1'
        ? json(401, { message: 'expired' }) : json(200, { data: { content: Buffer.from('%PDF-1.4').toString('base64') } }))],
    ])
    const buf = await sepay.downloadPdf('x')
    expect(buf.toString()).toBe('%PDF-1.4')
    expect(n).toBe(2)
  })

  it('hủy bị chặn mặc định, cho phép khi bật cờ cục bộ', async () => {
    await expect(sepay.cancel()).rejects.toThrow('SePay')
    process.env.SEPAY_EINVOICE_ALLOW_LOCAL_CANCEL = 'true'
    await expect(sepay.cancel()).resolves.toHaveProperty('cancelledAt')
    delete process.env.SEPAY_EINVOICE_ALLOW_LOCAL_CANCEL
  })
})
