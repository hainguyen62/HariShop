// Logic thuần cho vận đơn GHN lấy máy đổi trả từ khách về cửa hàng
const DAY_SEC = 86400
const VN_OFFSET_MS = 7 * 60 * 60 * 1000
export const MAX_INSURANCE = 5000000
const DEFAULT_WEIGHT = 700

export const PICKUP_STATUS_LABELS = {
  ready_to_pick: 'Đã tạo vận đơn, chờ lấy hàng',
  picking: 'Shipper đang đến lấy hàng',
  money_collect_picking: 'Shipper đang đến lấy hàng',
  picked: 'Shipper đã lấy hàng',
  storing: 'Đang vận chuyển về cửa hàng',
  transporting: 'Đang vận chuyển về cửa hàng',
  sorting: 'Đang vận chuyển về cửa hàng',
  delivering: 'Đang giao đến cửa hàng',
  money_collect_delivering: 'Đang giao đến cửa hàng',
  delivered: 'Đã giao đến cửa hàng',
  delivery_fail: 'Giao đến cửa hàng chưa thành công',
  waiting_to_return: 'Đang hoàn lại cho bạn',
  return: 'Đang hoàn lại cho bạn',
  returned: 'Đã hoàn lại cho bạn',
  cancel: 'Đã hủy vận đơn',
}

export const PICKUP_FINAL = ['delivered', 'returned', 'cancel']

export const trackingUrlOf = (code) => (code ? `https://donhang.ghn.vn/?order_code=${encodeURIComponent(code)}` : '')

// Mốc 0 giờ hôm nay theo giờ Việt Nam, trả về timestamp ms
export const vnMidnight = (now = new Date()) => Math.floor((now.getTime() + VN_OFFSET_MS) / (DAY_SEC * 1000)) * DAY_SEC * 1000 - VN_OFFSET_MS

// Chọn ca lấy hàng sớm nhất còn cách hiện tại ít nhất leadMinutes
export const pickShift = (shifts, now = new Date(), leadMinutes = 60) => {
  const midnight = vnMidnight(now)
  const limit = (now.getTime() - midnight) / 1000 + leadMinutes * 60
  const list = (Array.isArray(shifts) ? shifts : [])
    .filter((s) => s && Number.isFinite(Number(s.from_time)) && Number(s.from_time) > limit)
    .sort((a, b) => Number(a.from_time) - Number(b.from_time))
  const s = list[0]
  if (!s) return null
  return {
    id: Number(s.id),
    from: new Date(midnight + Number(s.from_time) * 1000),
    to: new Date(midnight + Number(s.to_time) * 1000),
  }
}

const two = (n) => String(n).padStart(2, '0')
const vnParts = (d) => {
  const t = new Date(d.getTime() + VN_OFFSET_MS)
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), min: t.getUTCMinutes() }
}

// Ví dụ: "08:00 - 12:00, 05/12/2026"
export const pickupLabel = (from, to) => {
  if (!from) return ''
  const f = vnParts(new Date(from))
  const t = to ? vnParts(new Date(to)) : null
  const range = t ? `${two(f.h)}:${two(f.min)} - ${two(t.h)}:${two(t.min)}` : `${two(f.h)}:${two(f.min)}`
  return `${range}, ${two(f.d)}/${two(f.m)}/${f.y}`
}

const cut = (v, n) => String(v || '').trim().slice(0, n)

// Địa chỉ lấy hàng lấy theo địa chỉ giao của đơn gốc
export const pickupAddressText = (order) => {
  const a = (order && order.shippingAddress) || {}
  return [a.detail, a.ward, a.district, a.province].filter(Boolean).join(', ')
}

// Cửa hàng chịu cước (payment_type_id 1), không thu hộ
export const buildPickupPayload = ({ request, order, warehouse, shift }) => {
  const a = order.shippingAddress || {}
  const w = warehouse || {}
  const item = request.item || {}
  const paid = Number(item.paidPrice || item.price || 0)
  const orderItem = (order.orderItems || []).find((i) => String(i.product) === String(item.product))
  const weight = Math.max(1, Number((orderItem && orderItem.weight) || DEFAULT_WEIGHT))
  const payload = {
    payment_type_id: 1,
    client_order_code: request.code,
    note: cut(`Đổi trả ${request.code}, lấy máy khách gửi về cửa hàng`, 200),
    required_note: 'KHONGCHOXEMHANG',
    from_name: cut(request.contact.name, 100),
    from_phone: cut(request.contact.phone, 20),
    from_address: cut(a.detail, 200),
    from_ward_name: cut(a.ward, 100),
    from_district_name: cut(a.district, 100),
    from_province_name: cut(a.province, 100),
    to_name: cut(w.fullName || 'HariShop', 100),
    to_phone: cut(w.phone, 20),
    to_address: cut(w.detail, 200),
    to_ward_code: cut(w.ghnWardCode, 20),
    to_district_id: Number(w.ghnDistrictId || 0),
    cod_amount: 0,
    weight,
    length: 20,
    width: 20,
    height: 10,
    insurance_value: Math.min(paid, MAX_INSURANCE),
    service_type_id: 2,
    items: [{ name: cut(item.name || 'Điện thoại đổi trả', 100), quantity: 1, price: paid, weight }],
  }
  if (shift && shift.id) payload.pick_shift = [shift.id]
  return payload
}

// Thiếu gì thì báo cho admin biết trước khi gọi GHN
export const pickupBlockers = ({ request, order, warehouse }) => {
  const out = []
  const a = (order && order.shippingAddress) || {}
  const w = warehouse || {}
  if (!a.detail || !a.ward || !a.district || !a.province) out.push('Địa chỉ giao của đơn gốc thiếu phường, quận hoặc tỉnh')
  if (!w.ghnDistrictId || !w.ghnWardCode) out.push('Kho hàng chưa có mã quận và phường GHN trong Cài đặt')
  if (!w.phone) out.push('Kho hàng chưa có số điện thoại trong Cài đặt')
  if (!request.contact || !request.contact.phone) out.push('Yêu cầu thiếu số điện thoại khách')
  return out
}
