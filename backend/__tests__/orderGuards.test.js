import { canTransition } from '../utils/orderTransition.js'
import { requiredShippingFee, isShippingFeeAcceptable } from '../utils/shippingFee.js'
import { isAllowedOrigin } from '../utils/socketOrigin.js'
import { taxDateOf } from '../utils/vat.js'

test('trạng thái đơn chỉ đi tiếp', () => {
  expect(canTransition('pending', 'confirmed')).toBe(true)
  expect(canTransition('confirmed', 'in_transit')).toBe(true)
  expect(canTransition('delivery_failed', 'out_for_delivery')).toBe(true)
  expect(canTransition('delivery_failed', 'waiting_pickup')).toBe(true)
  expect(canTransition('delivered', 'returned')).toBe(true)
  expect(canTransition('delivered', 'pending')).toBe(false)
  expect(canTransition('delivered', 'cancelled')).toBe(false)
  expect(canTransition('cancelled', 'confirmed')).toBe(false)
  expect(canTransition('pending', 'returned')).toBe(false)
})

test('phí vận chuyển', () => {
  const quotes = [{ carrier: 'ghn', serviceCode: 2, fee: 40000 }, { carrier: 'ghtk', serviceCode: 'ghtk', fee: 25000 }]
  expect(requiredShippingFee(quotes, 'ghn', '2')).toBe(40000)
  expect(requiredShippingFee(quotes, 'fallback', 'fallback')).toBe(15000)
  expect(requiredShippingFee([{ carrier: 'fallback', serviceCode: 'fallback', fee: 30000, isFallback: true }], 'ghn', '2')).toBe(15000)
  expect(isShippingFeeAcceptable(0, 25000)).toBe(false)
  expect(isShippingFeeAcceptable(30000, 25000)).toBe(true)
})

test('nguồn kết nối Socket.IO', () => {
  const env = { host: 'shop.example.com', nodeEnv: 'production' }
  expect(isAllowedOrigin({ ...env, origin: 'https://shop.example.com' })).toBe(true)
  expect(isAllowedOrigin({ ...env, origin: 'https://evil.example' })).toBe(false)
  expect(isAllowedOrigin({ ...env, origin: 'http://localhost:3000' })).toBe(false)
  expect(isAllowedOrigin({ ...env, origin: 'http://localhost:3000', nodeEnv: 'development' })).toBe(true)
})

test('đơn chưa giao lấy ngày lập hóa đơn để tính thuế', () => {
  const now = new Date('2027-01-05')
  expect(taxDateOf({ paidAt: '2026-12-31', createdAt: '2026-12-30' }, now)).toBe(now)
  expect(taxDateOf({ deliveredAt: '2026-12-31' }, now)).toBe('2026-12-31')
  expect(taxDateOf({ status: 'delivered', paidAt: '2026-12-31' }, now)).toBe('2026-12-31')
})
