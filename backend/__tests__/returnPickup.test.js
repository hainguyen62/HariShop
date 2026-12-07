import { pickShift, pickupLabel, vnMidnight, buildPickupPayload, pickupBlockers, pickupAddressText, trackingUrlOf, MAX_INSURANCE } from '../utils/returnPickup.js'

// 05/12/2026 09:00 giờ Việt Nam = 02:00 UTC
const now = new Date('2026-12-05T02:00:00Z')

describe('returnPickup', () => {
  it('mốc nửa đêm theo giờ Việt Nam', () => {
    expect(new Date(vnMidnight(now)).toISOString()).toBe('2026-12-04T17:00:00.000Z')
  })

  it('chọn ca sớm nhất còn cách ít nhất 1 giờ', () => {
    const shifts = [
      { id: 1, from_time: 8 * 3600, to_time: 12 * 3600 },
      { id: 2, from_time: 12 * 3600, to_time: 18 * 3600 },
      { id: 3, from_time: 86400 + 8 * 3600, to_time: 86400 + 12 * 3600 },
    ]
    expect(pickShift(shifts, now).id).toBe(2)
    expect(pickShift(shifts, new Date('2026-12-05T08:00:00Z')).id).toBe(3)
  })

  it('không có ca hợp lệ thì trả null', () => {
    expect(pickShift([], now)).toBeNull()
    expect(pickShift(null, now)).toBeNull()
  })

  it('nhãn ngày giờ lấy hàng', () => {
    const s = pickShift([{ id: 2, from_time: 12 * 3600, to_time: 18 * 3600 }], now)
    expect(pickupLabel(s.from, s.to)).toBe('12:00 - 18:00, 05/12/2026')
    expect(pickupLabel(null)).toBe('')
  })

  const request = { code: 'RT-1', contact: { name: 'An', phone: '0901234567' }, item: { product: 'p1', name: 'iPhone', paidPrice: 30000000 } }
  const order = {
    shippingAddress: { detail: '1 Lê Lợi', ward: 'Bến Nghé', district: 'Quận 1', province: 'Hồ Chí Minh' },
    orderItems: [{ product: 'p1', weight: 500 }],
  }
  const warehouse = { fullName: 'HariShop', phone: '0988888888', detail: '2 Võ Văn Ngân', ghnDistrictId: 3695, ghnWardCode: '90737' }

  it('payload do cửa hàng chịu cước, không thu hộ, bảo hiểm tối đa 5 triệu', () => {
    const p = buildPickupPayload({ request, order, warehouse, shift: { id: 2 } })
    expect(p.payment_type_id).toBe(1)
    expect(p.cod_amount).toBe(0)
    expect(p.insurance_value).toBe(MAX_INSURANCE)
    expect(p.pick_shift).toEqual([2])
    expect(p.from_ward_name).toBe('Bến Nghé')
    expect(p.to_district_id).toBe(3695)
    expect(p.weight).toBe(500)
    expect(p.client_order_code).toBe('RT-1')
  })

  it('không có ca thì bỏ pick_shift', () => {
    expect(buildPickupPayload({ request, order, warehouse, shift: null }).pick_shift).toBeUndefined()
  })

  it('báo thiếu thông tin trước khi gọi GHN', () => {
    expect(pickupBlockers({ request, order, warehouse })).toEqual([])
    expect(pickupBlockers({ request, order, warehouse: {} }).length).toBe(2)
    expect(pickupBlockers({ request, order: { shippingAddress: { detail: 'x' } }, warehouse }).length).toBe(1)
  })

  it('địa chỉ và link tra cứu', () => {
    expect(pickupAddressText(order)).toBe('1 Lê Lợi, Bến Nghé, Quận 1, Hồ Chí Minh')
    expect(trackingUrlOf('ABC')).toBe('https://donhang.ghn.vn/?order_code=ABC')
    expect(trackingUrlOf('')).toBe('')
  })
})
