const pad = (n) => String(n).padStart(2, '0')

// Quý và năm gom theo tháng, tháng gom theo ngày, khoảng tùy chọn dài trên 62 ngày gom theo tháng
export const pickGranularity = (period, start, end) => {
  if (period === 'quarter' || period === 'year') return 'month'
  if (period === 'custom') return (end - start) / 86400000 > 62 ? 'month' : 'day'
  return 'day'
}

// Tạo đủ các mốc của kỳ, mốc không có đơn có doanh thu 0 để đường biểu đồ liền mạch
export const buildTrendPoints = ({ start, end, granularity, rows }) => {
  const byKey = new Map(rows.map((r) => [r._id, r]))
  const monthly = granularity === 'month'
  const cur = new Date(start.getFullYear(), start.getMonth(), monthly ? 1 : start.getDate())
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate())
  const points = []
  while (cur <= last) {
    const y = cur.getFullYear()
    const m = cur.getMonth() + 1
    const d = cur.getDate()
    const key = monthly ? `${y}-${pad(m)}` : `${y}-${pad(m)}-${pad(d)}`
    const row = byKey.get(key)
    points.push({ key, label: monthly ? `${pad(m)}/${y}` : `${pad(d)}/${pad(m)}`, revenue: row?.revenue || 0, orders: row?.orders || 0 })
    if (monthly) cur.setMonth(cur.getMonth() + 1)
    else cur.setDate(cur.getDate() + 1)
  }
  return points
}
