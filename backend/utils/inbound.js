// Logic thuần cho hàng đã đặt chưa về
const DAY = 24 * 60 * 60 * 1000
export const OVERDUE_GRACE_DAYS = 30

export const remainingOf = (o) => Math.max(0, Number(o.quantity || 0) - Number(o.receivedQty || 0))

// Đơn đặt quá hạn dự kiến hơn 30 ngày coi như không về nữa, không tính vào hàng đang về
export const isActiveInbound = (o, now = new Date()) => {
  if (o.status && o.status !== 'open') return false
  if (remainingOf(o) <= 0) return false
  if (o.expectedAt && now.getTime() - new Date(o.expectedAt).getTime() > OVERDUE_GRACE_DAYS * DAY) return false
  return true
}

// Phiếu nhập về thì cấn trừ vào các đơn đặt cũ nhất trước (FIFO), trả về cập nhật cần ghi
export const allocateReceipt = (orders, qty) => {
  let left = Number(qty) || 0
  const updates = []
  const sorted = [...orders].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
  for (const o of sorted) {
    if (left <= 0) break
    const take = Math.min(left, remainingOf(o))
    if (take <= 0) continue
    const receivedQty = Number(o.receivedQty || 0) + take
    updates.push({ id: o._id, receivedQty, status: receivedQty >= o.quantity ? 'received' : 'open' })
    left -= take
  }
  return updates
}
