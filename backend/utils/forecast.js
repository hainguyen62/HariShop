// Dự báo nhu cầu và gợi ý nhập hàng bằng phương pháp thống kê cổ điển.
// Mỗi phương pháp được chấm bằng backtest (dự đoán 1 bước rồi so với thực tế), chọn phương pháp có sai số nhỏ nhất.

export const mean = (arr) => (arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0)

export const stddev = (arr) => {
  if (arr.length < 2) return 0
  const m = mean(arr)
  return Math.sqrt(arr.reduce((s, x) => s + (x - m) ** 2, 0) / (arr.length - 1))
}

const DAY = 24 * 60 * 60 * 1000

// Gom sự kiện bán hàng thành chuỗi theo tuần, tuần cũ nhất đứng đầu, tuần cuối kết thúc tại `now`
export const bucketWeekly = (events, now, weeks) => {
  const series = new Array(weeks).fill(0)
  const end = now.getTime()
  for (const ev of events) {
    const t = new Date(ev.date).getTime()
    const ago = end - t
    if (ago < 0 || ago >= weeks * 7 * DAY) continue
    const idx = weeks - 1 - Math.floor(ago / (7 * DAY))
    series[idx] += Number(ev.qty) || 0
  }
  return series
}

const movingAverage = (k) => (history) => mean(history.slice(-k))

const expSmoothing = (alpha) => (history) => {
  let level = history[0]
  for (let i = 1; i < history.length; i += 1) level = alpha * history[i] + (1 - alpha) * level
  return level
}

// Holt: làm mịn mũ có xu hướng, trả về hàm dự đoán h bước phía trước
const holtState = (alpha, beta, history) => {
  let level = history[0]
  let trend = history.length > 1 ? history[1] - history[0] : 0
  for (let i = 1; i < history.length; i += 1) {
    const prev = level
    level = alpha * history[i] + (1 - alpha) * (level + trend)
    trend = beta * (level - prev) + (1 - beta) * trend
  }
  return { level, trend }
}

const holt = (alpha, beta) => (history, h = 1) => {
  const { level, trend } = holtState(alpha, beta, history)
  return level + h * trend
}

// Croston-SBA cho nhu cầu thưa: làm mịn riêng cỡ đơn và khoảng cách giữa các lần bán, có hiệu chỉnh lệch (Syntetos-Boylan)
const crostonSba = (alpha) => (history) => {
  let size = null
  let gap = null
  let since = 1
  for (const x of history) {
    if (x > 0) {
      if (size === null) { size = x; gap = since } else { size += alpha * (x - size); gap += alpha * (since - gap) }
      since = 1
    } else since += 1
  }
  return size === null ? 0 : ((1 - alpha / 2) * size) / gap
}

// ADI là số tuần trung bình giữa hai lần có bán; từ 1,32 trở lên coi là nhu cầu thưa
export const demandPattern = (series) => {
  const nz = series.filter((x) => x > 0)
  const adi = nz.length ? series.length / nz.length : null
  return { adi: adi === null ? null : Math.round(adi * 100) / 100, intermittent: adi !== null && adi >= 1.32 }
}

export const METHODS = [
  { id: 'ma3', label: 'Trung bình trượt 3 tuần', fn: movingAverage(3) },
  { id: 'ma4', label: 'Trung bình trượt 4 tuần', fn: movingAverage(4) },
  { id: 'ses02', label: 'Làm mịn mũ (α=0,2)', fn: expSmoothing(0.2) },
  { id: 'ses04', label: 'Làm mịn mũ (α=0,4)', fn: expSmoothing(0.4) },
  { id: 'ses06', label: 'Làm mịn mũ (α=0,6)', fn: expSmoothing(0.6) },
  { id: 'holt', label: 'Holt có xu hướng (α=0,4, β=0,2)', fn: holt(0.4, 0.2) },
  { id: 'croston', label: 'Croston-SBA cho nhu cầu thưa (α=0,2)', fn: crostonSba(0.2), sparseOnly: true },
]

const SPARSE_IDS = ['croston', 'ses02', 'ma4']
const TIE_MARGIN = 1.05

const MIN_TRAIN = 3

export const backtestErrors = (series, fn) => {
  if (series.length <= MIN_TRAIN) return []
  const errs = []
  for (let t = MIN_TRAIN; t < series.length; t += 1) errs.push(series[t] - Math.max(0, fn(series.slice(0, t))))
  return errs
}

export const backtestMae = (series, fn) => {
  const errs = backtestErrors(series, fn)
  return errs.length ? mean(errs.map(Math.abs)) : null
}

const rmseOf = (errs) => (errs.length ? Math.sqrt(mean(errs.map((e) => e * e))) : null)

export const forecastDemand = (series, horizon = 4) => {
  const n = series.length
  const total = series.reduce((s, x) => s + x, 0)
  if (n === 0 || total === 0) {
    return { method: 'none', methodLabel: 'Chưa có dữ liệu bán', mae: null, rmse: null, weekly: new Array(horizon).fill(0), nextWeek: 0, confidence: 'thấp', pattern: { adi: null, intermittent: false }, candidates: [] }
  }

  const pattern = demandPattern(series)
  const pool = pattern.intermittent
    ? METHODS.filter((m) => SPARSE_IDS.includes(m.id))
    : METHODS.filter((m) => !m.sparseOnly)

  const candidates = pool.map((m) => ({ id: m.id, label: m.label, mae: backtestMae(series, m.fn) }))
  const scored = candidates.filter((c) => c.mae !== null)
  let best
  if (scored.length === 0) {
    best = { id: 'mean', label: 'Trung bình toàn kỳ (dữ liệu quá ít để so sánh)', mae: null }
  } else {
    // Sai số chênh dưới 5% thì chọn phương pháp đứng trước (đơn giản hơn), tránh chọn theo nhiễu
    const minMae = Math.min(...scored.map((c) => c.mae))
    best = scored.find((c) => c.mae <= minMae * TIE_MARGIN + 1e-9)
  }

  const bestFn = best.id === 'mean' ? null : METHODS.find((m) => m.id === best.id).fn
  const weekly = []
  for (let h = 1; h <= horizon; h += 1) {
    let value
    if (best.id === 'mean') value = mean(series)
    else if (best.id === 'holt') value = bestFn(series, h)
    else value = bestFn(series)
    weekly.push(Math.max(0, Math.round(value * 10) / 10))
  }

  const rmse = bestFn ? rmseOf(backtestErrors(series, bestFn)) : null
  const avg = mean(series)
  let confidence = 'thấp'
  if (scored.length > 0 && n >= 8 && avg > 0 && best.mae / avg < 0.4) confidence = 'cao'
  else if (n >= 5 && total >= 5) confidence = 'trung bình'

  return {
    method: best.id,
    methodLabel: best.label,
    mae: best.mae === null ? null : Math.round(best.mae * 100) / 100,
    rmse: rmse === null ? null : Math.round(rmse * 100) / 100,
    weekly,
    nextWeek: weekly[0],
    confidence,
    pattern,
    candidates: candidates.map((c) => ({ ...c, mae: c.mae === null ? null : Math.round(c.mae * 100) / 100 })),
  }
}

// Dựng ngược tồn cuối mỗi tuần từ tồn hiện tại: tồn tuần trước = tồn tuần sau + đã bán - đã nhập
export const reconstructStock = ({ currentStock, sales, imports, now, weeks }) => {
  const sold = bucketWeekly(sales || [], now, weeks)
  const got = bucketWeekly(imports || [], now, weeks)
  const end = new Array(weeks).fill(0)
  const start = new Array(weeks).fill(0)
  let level = Number(currentStock) || 0
  for (let i = weeks - 1; i >= 0; i -= 1) {
    end[i] = level
    level = level + sold[i] - got[i]
    start[i] = level
  }
  return { end, start }
}

// Tuần có tồn chạm 0 thì doanh số bị cắt cụt, thay bằng mức bán trung bình của các tuần còn hàng.
// Tồn dựng ngược bị âm nghĩa là sổ sách không khớp (kiểm kho, hoàn hàng...), khi đó không hiệu chỉnh vì không tin được tuần nào hết hàng.
export const correctStockouts = (series, stock) => {
  const consistent = stock.start.every((x) => x >= 0) && stock.end.every((x) => x >= 0)
  const flags = series.map((_, i) => consistent && Math.min(stock.start[i], stock.end[i]) <= 0)
  const flagged = flags.filter(Boolean).length
  if (!consistent) return { series: [...series], flags, corrected: 0, reliable: false }
  const clean = series.filter((_, i) => !flags[i])
  if (flagged === 0) return { series: [...series], flags, corrected: 0, reliable: true }
  if (clean.filter((x) => x > 0).length < 3) return { series: [...series], flags, corrected: 0, reliable: false }
  const fill = mean(clean)
  let corrected = 0
  const out = series.map((x, i) => {
    if (!flags[i] || x >= fill) return x
    corrected += 1
    return Math.round(fill * 10) / 10
  })
  return { series: out, flags, corrected, reliable: true }
}

export const statusOf = ({ stock, onOrder = 0, daily, reorderPoint, daysOfCover, overstockDays, hadSales = false }) => {
  if (daily === 0) return hadSales && stock <= 0 && onOrder <= 0 ? 'out' : 'no_demand'
  const covered = stock + onOrder > reorderPoint
  if (stock <= 0) return covered ? 'on_order' : 'out'
  if (stock <= reorderPoint) return covered ? 'on_order' : 'reorder'
  if (daysOfCover !== null && daysOfCover > overstockDays) return 'overstock'
  return 'ok'
}

// Điểm đặt hàng và số lượng gợi ý: nhu cầu trong thời gian chờ hàng cộng tồn an toàn (mức phục vụ 95%).
// Tồn an toàn lấy từ sai số dự báo (errorSigma) và độ lệch thời gian giao hàng (leadSigmaDays); hàng đã đặt chưa về (onOrder) được trừ vào số cần nhập.
export const reorderAdvice = ({ stock, weeklyForecast, series, leadDays, coverDays, z = 1.65, errorSigma = null, onOrder = 0, leadSigmaDays = 0, overstockDays = 90, hadSales = false }) => {
  const daily = weeklyForecast / 7
  const sigmaWeekly = errorSigma !== null && errorSigma !== undefined ? errorSigma : stddev(series)
  const sigmaDaily = sigmaWeekly / Math.sqrt(7)
  const variance = leadDays * sigmaDaily ** 2 + (daily * leadSigmaDays) ** 2
  const safety = Math.ceil(z * Math.sqrt(variance))
  const reorderPoint = Math.ceil(daily * leadDays + safety)
  const target = Math.ceil(daily * (leadDays + coverDays) + safety)
  const suggestedQty = Math.max(0, target - stock - onOrder)
  const daysOfCover = daily > 0 ? Math.round((stock / daily) * 10) / 10 : null
  const status = statusOf({ stock, onOrder, daily, reorderPoint, daysOfCover, overstockDays, hadSales })

  return { dailyDemand: Math.round(daily * 100) / 100, safetyStock: safety, reorderPoint, target, suggestedQty, daysOfCover, onOrder, status }
}

// Chia nhu cầu của sản phẩm cho từng màu theo tỷ trọng đã bán (làm trơn +0,5 để màu ít bán vẫn có phần nhỏ)
export const variantAdvice = ({ colors, soldByColor, onOrderByColor, productAdvice, leadDays, coverDays, overstockDays = 90, hadSales = false }) => {
  const list = colors || []
  if (list.length === 0) return []
  const totalSold = list.reduce((s, c) => s + (soldByColor.get(c.name) || 0), 0)
  return list.map((c) => {
    const sold = soldByColor.get(c.name) || 0
    const share = (sold + 0.5) / (totalSold + 0.5 * list.length)
    const daily = productAdvice.dailyDemand * share
    const safety = Math.ceil(productAdvice.safetyStock * Math.sqrt(share))
    const reorderPoint = Math.ceil(daily * leadDays + safety)
    const target = Math.ceil(daily * (leadDays + coverDays) + safety)
    const onOrder = onOrderByColor.get(c.name) || 0
    const stock = c.countInStock || 0
    const suggestedQty = Math.max(0, target - stock - onOrder)
    const daysOfCover = daily > 0 ? Math.round((stock / daily) * 10) / 10 : null
    return {
      color: c.name,
      stock,
      sold,
      share: Math.round(share * 100),
      reorderPoint,
      onOrder,
      suggestedQty,
      status: statusOf({ stock, onOrder, daily, reorderPoint, daysOfCover, overstockDays, hadSales: hadSales && sold > 0 }),
    }
  })
}

// Xu hướng giá theo hồi quy tuyến tính trên các mốc (ngày, giá)
export const priceTrend = (points, flatThreshold = 0.02) => {
  const clean = (points || [])
    .map((p) => ({ t: new Date(p.date).getTime(), price: Number(p.price) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.price))
    .sort((a, b) => a.t - b.t)

  if (clean.length < 3) {
    return { direction: 'unknown', points: clean.length, lastPrice: clean.length ? clean[clean.length - 1].price : null, changePerMonthPct: null, nextMonthEstimate: null, r2: null }
  }

  const t0 = clean[0].t
  const xs = clean.map((p) => (p.t - t0) / DAY)
  const ys = clean.map((p) => p.price)
  const mx = mean(xs)
  const my = mean(ys)
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0)
  const sxy = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0)
  const slope = sxx === 0 ? 0 : sxy / sxx
  const intercept = my - slope * mx
  const ssTot = ys.reduce((s, y) => s + (y - my) ** 2, 0)
  const ssRes = ys.reduce((s, y, i) => s + (y - (intercept + slope * xs[i])) ** 2, 0)
  const r2 = ssTot === 0 ? 0 : 1 - ssRes / ssTot

  const lastX = xs[xs.length - 1]
  const lastFit = intercept + slope * lastX
  const changePerMonthPct = my > 0 ? (slope * 30) / my : 0
  const direction = Math.abs(changePerMonthPct) < flatThreshold ? 'flat' : changePerMonthPct > 0 ? 'up' : 'down'

  return {
    direction,
    points: clean.length,
    lastPrice: ys[ys.length - 1],
    changePerMonthPct: Math.round(changePerMonthPct * 1000) / 10,
    nextMonthEstimate: Math.max(0, Math.round(intercept + slope * (lastX + 30))),
    fittedLast: Math.round(lastFit),
    r2: Math.round(r2 * 100) / 100,
  }
}
