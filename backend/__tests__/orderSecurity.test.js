import crypto from 'crypto'
import {
  validateOrderItems, computeItemsPrice, isValidDeliveryFee, expectedTotal, totalMatches,
  allocateTransferCode, TRANSFER_CODE_RE, MAX_ITEM_QTY, MAX_DELIVERY_FEE,
} from '../utils/checkoutValidation.js'
import { canViewOrder } from '../utils/orderAccess.js'
import { verifySepaySignature } from '../utils/sepaySignature.js'
import { validateImageUrl } from '../utils/imageUrl.js'
import { checkChatRateLimit } from '../controllers/chatController.js'

const pid = 'a'.repeat(24)

describe('validateOrderItems', () => {
  it('chấp nhận dòng hàng hợp lệ', () => {
    expect(validateOrderItems([{ product: pid, qty: 2 }]).valid).toBe(true)
  })
  it.each([-1, 0, 1.5, MAX_ITEM_QTY + 1, '2', null, undefined])('từ chối qty = %p', (qty) => {
    expect(validateOrderItems([{ product: pid, qty }]).valid).toBe(false)
  })
  it('từ chối mã sản phẩm sai định dạng', () => {
    expect(validateOrderItems([{ product: 'abc', qty: 1 }]).valid).toBe(false)
    expect(validateOrderItems([{ qty: 1 }]).valid).toBe(false)
  })
})

describe('tổng tiền do server tính', () => {
  const items = [{ price: 1000000, qty: 2 }, { price: 500000, qty: 1 }]
  it('tính tạm tính từ giá và số lượng', () => {
    expect(computeItemsPrice(items)).toBe(2500000)
  })
  it('tổng = tạm tính + phí ship - giảm giá', () => {
    expect(expectedTotal({ itemsPrice: 2500000, deliveryFee: 30000, discountAmount: 100000 })).toBe(2430000)
    expect(expectedTotal({ itemsPrice: 2500000 })).toBe(2500000)
  })
  it('totalMatches cho lệch tối đa 1đ', () => {
    expect(totalMatches(2430000, 2430000)).toBe(true)
    expect(totalMatches(2430001, 2430000)).toBe(true)
    expect(totalMatches(1000, 2430000)).toBe(false)
    expect(totalMatches('abc', 2430000)).toBe(false)
  })
  it('giới hạn phí ship', () => {
    expect(isValidDeliveryFee(0)).toBe(true)
    expect(isValidDeliveryFee(35000)).toBe(true)
    expect(isValidDeliveryFee(-1)).toBe(false)
    expect(isValidDeliveryFee(MAX_DELIVERY_FEE + 1)).toBe(false)
    expect(isValidDeliveryFee(NaN)).toBe(false)
    expect(isValidDeliveryFee(1.5)).toBe(false)
  })
})

describe('allocateTransferCode', () => {
  it('giữ mã client nếu đúng dạng và chưa dùng', async () => {
    expect(await allocateTransferCode('tt123456', async () => false)).toBe('TT123456')
  })
  it('cấp mã mới khi mã client đã bị dùng', async () => {
    const taken = new Set(['TT123456'])
    const code = await allocateTransferCode('TT123456', async (c) => taken.has(c))
    expect(code).not.toBe('TT123456')
    expect(code).toMatch(TRANSFER_CODE_RE)
  })
  it('cấp mã mới khi mã client sai dạng', async () => {
    expect(await allocateTransferCode('<script>', async () => false)).toMatch(TRANSFER_CODE_RE)
    expect(await allocateTransferCode('', async () => false)).toMatch(TRANSFER_CODE_RE)
  })
  it('báo lỗi nếu không tìm được mã trống', async () => {
    await expect(allocateTransferCode('', async () => true, 3)).rejects.toThrow()
  })
})

describe('canViewOrder', () => {
  const owner = { _id: 'u1', isAdmin: false }
  it('chủ đơn xem được, kể cả khi user đã populate', () => {
    expect(canViewOrder({ user: 'u1' }, owner)).toBe(true)
    expect(canViewOrder({ user: { _id: 'u1', name: 'A' } }, owner)).toBe(true)
  })
  it('người khác không xem được', () => {
    expect(canViewOrder({ user: 'u2' }, owner)).toBe(false)
    expect(canViewOrder({ user: { _id: 'u2' } }, owner)).toBe(false)
  })
  it('admin xem được mọi đơn, đơn không có chủ chỉ admin xem', () => {
    expect(canViewOrder({ user: 'u2' }, { _id: 'a', isAdmin: true })).toBe(true)
    expect(canViewOrder({ user: null }, owner)).toBe(false)
    expect(canViewOrder({ user: 'u1' }, null)).toBe(false)
  })
})

describe('verifySepaySignature', () => {
  const secret = 'topsecret'
  const rawBody = '{"id":1,"content":"TT123456"}'
  const now = 1_800_000_000_000
  const sign = (ts, body = rawBody, key = secret) =>
    'sha256=' + crypto.createHmac('sha256', key).update(`${ts}.${body}`).digest('hex')
  const ts = Math.floor(now / 1000)
  const headers = (t = ts, sig = sign(t)) => ({ 'x-sepay-signature': sig, 'x-sepay-timestamp': String(t) })

  it('chấp nhận chữ ký đúng', () => {
    expect(verifySepaySignature({ headers: headers(), rawBody, secret, nodeEnv: 'production', nowMs: now }).ok).toBe(true)
  })
  it('từ chối chữ ký sai, thiếu header, timestamp quá hạn', () => {
    expect(verifySepaySignature({ headers: headers(ts, sign(ts, rawBody, 'khac')), rawBody, secret, nowMs: now }).ok).toBe(false)
    expect(verifySepaySignature({ headers: {}, rawBody, secret, nowMs: now }).ok).toBe(false)
    expect(verifySepaySignature({ headers: headers(ts - 400), rawBody, secret, nowMs: now }).ok).toBe(false)
  })
  it('từ chối body bị sửa', () => {
    expect(verifySepaySignature({ headers: headers(), rawBody: rawBody + ' ', secret, nowMs: now }).ok).toBe(false)
  })
  it('production thiếu secret thì từ chối', () => {
    const r = verifySepaySignature({ headers: {}, rawBody, secret: '', nodeEnv: 'production' })
    expect(r.ok).toBe(false)
    expect(r.misconfigured).toBe(true)
  })
  it('môi trường dev thiếu secret thì cho qua', () => {
    expect(verifySepaySignature({ headers: {}, rawBody, secret: '', nodeEnv: 'development' })).toEqual({ ok: true, skipped: true })
  })
})

describe('validateImageUrl', () => {
  it('nhận link https có tên miền', () => {
    expect(validateImageUrl('https://cdn.example.com/a/b.jpg?x=1').ok).toBe(true)
  })
  it.each([
    '', 'abc', 'ftp://example.com/a.jpg', 'javascript:alert(1)', 'file:///etc/passwd',
    'http://localhost/a.png', 'http://127.0.0.1/a.png', 'http://169.254.169.254/latest', 'http://[::1]/a.png',
    'https://user:pw@example.com/a.png', 'http://intranet/a.png', 'http://db.internal/a.png',
  ])('từ chối %p', (u) => {
    expect(validateImageUrl(u).ok).toBe(false)
  })
})

describe('checkChatRateLimit', () => {
  it('chặn một IP sau 20 tin trong 10 phút, IP khác vẫn dùng được', () => {
    let allowed = 0
    for (let i = 0; i < 30; i += 1) if (checkChatRateLimit('9.9.9.9')) allowed += 1
    expect(allowed).toBe(20)
    expect(checkChatRateLimit('8.8.8.8')).toBe(true)
  })
})
