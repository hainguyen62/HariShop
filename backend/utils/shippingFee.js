// Phí tối thiểu chấp nhận được: đúng gói khách chọn. Hãng đó đang lỗi thì chỉ giữ mức sàn để không chặn oan đơn hợp lệ
export const requiredShippingFee = (quotes, provider, serviceCode, floor = 15000) => {
  const list = (quotes || []).filter((q) => q.available !== false && Number.isFinite(Number(q.fee)))
  const picked = list.find((q) => !q.isFallback && q.carrier === provider && String(q.serviceCode) === String(serviceCode))
  if (picked) return Number(picked.fee)
  return Math.min(floor, ...list.map((q) => Number(q.fee)))
}

export const isShippingFeeAcceptable = (clientFee, requiredFee) => Number(clientFee || 0) >= requiredFee - 1
