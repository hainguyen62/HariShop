const FLOW = ['pending', 'confirmed', 'packing', 'waiting_pickup', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered']
const WAITING_PICKUP = FLOW.indexOf('waiting_pickup')
const PICKED_UP = FLOW.indexOf('picked_up')

const BRANCH_NEXT = {
  delivery_failed: ['waiting_pickup', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'returning', 'returned', 'cancelled'],
  returning: ['returned', 'cancelled'],
  returned: ['cancelled'],
  cancelled: [],
}

// Đơn chỉ được đi tiếp, không lùi và không sống lại sau khi đã kết thúc
export const canTransition = (from, to) => {
  if (!from || from === to) return true
  if (BRANCH_NEXT[from]) return BRANCH_NEXT[from].includes(to)
  if (from === 'delivered') return to === 'returning' || to === 'returned'
  const at = FLOW.indexOf(from)
  if (to === 'cancelled') return true
  if (to === 'delivery_failed') return at >= WAITING_PICKUP
  if (to === 'returning' || to === 'returned') return at >= PICKED_UP
  return FLOW.indexOf(to) > at
}
