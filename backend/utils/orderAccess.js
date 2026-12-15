// Chủ đơn là người đặt hoặc tài khoản admin, order.user có thể là ObjectId hoặc document đã populate
export const canViewOrder = (order, user) => {
  if (!user) return false
  if (user.isAdmin) return true
  const ownerId = order?.user?._id ?? order?.user
  return Boolean(ownerId) && String(ownerId) === String(user._id)
}
