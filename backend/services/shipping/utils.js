export function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Hãng vận chuyển phản hồi quá lâu')), ms)
  })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer))
}

export function formatEtaLabel(etaDate) {
  try {
    const d = new Date(etaDate)
    if (Number.isNaN(d.getTime())) return null
    // Use Vietnamese locale label like: "Nhận hàng vào Thứ 5, ngày 20/04"
    const weekday = d.toLocaleDateString('vi-VN', { weekday: 'long' })
    const dayMonth = d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })
    return `Nhận hàng vào ${capitalizeFirst(weekday)}, ngày ${dayMonth}`
  } catch {
    return null
  }
}

function capitalizeFirst(str) {
  if (!str) return str
  return str.charAt(0).toUpperCase() + str.slice(1)
}
