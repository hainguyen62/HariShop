import asyncHandler from 'express-async-handler'
import mongoose from 'mongoose'
import Product from '../models/productModel.js'
import Order from '../models/orderModel.js'
import StockImport from '../models/stockImportModel.js'
import InboundOrder from '../models/inboundOrderModel.js'
import { getInventorySettings } from '../models/inventorySettingModel.js'
import { callAI } from '../utils/aiProvider.js'
import { loadPriceSeries } from '../utils/marketData.js'
import { bucketWeekly, forecastDemand, reorderAdvice, priceTrend, reconstructStock, correctStockouts, variantAdvice } from '../utils/forecast.js'
import { isActiveInbound, remainingOf } from '../utils/inbound.js'
import { buildDemoData, demoCostPoints } from '../utils/forecastDemo.js'
import logger from '../utils/logger.js'

const clampInt = (value, min, max, fallback) => {
  const n = parseInt(value, 10)
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(n, min), max)
}

const isDemo = (src) => ['1', 'true', true, 1].includes(src && src.demo)

const readParams = async (query) => {
  const settings = await getInventorySettings()
  return {
    leadDays: clampInt(query.leadDays, 1, 90, settings.leadTimeDays),
    coverDays: clampInt(query.coverDays, 1, 180, settings.coverDays),
    weeks: clampInt(query.weeks, 4, 26, 12),
    overstockDays: clampInt(query.overstockDays, 7, 365, settings.overstockDays ?? 60),
    leadSigmaDays: clampInt(query.leadSigmaDays, 0, 30, settings.leadTimeSigmaDays ?? 2),
    boostPct: clampInt(query.boostPct, -50, 300, 0),
  }
}

const groupBy = (rows, keyOf, mapOf) => {
  const map = new Map()
  for (const r of rows) {
    const key = keyOf(r)
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(mapOf(r))
  }
  return map
}

const loadSalesEvents = async (weeks, now) => {
  const start = new Date(now.getTime() - weeks * 7 * 24 * 60 * 60 * 1000)
  const rows = await Order.aggregate([
    { $match: { createdAt: { $gte: start }, isCancelled: { $ne: true }, status: { $nin: ['cancelled', 'returned'] } } },
    { $unwind: '$orderItems' },
    { $project: { _id: 0, product: '$orderItems.product', date: '$createdAt', qty: '$orderItems.qty', color: '$orderItems.color' } },
  ])
  return groupBy(rows, (r) => String(r.product), (r) => ({ date: r.date, qty: r.qty, color: r.color || '' }))
}

const loadImportEvents = async (weeks, now) => {
  const start = new Date(now.getTime() - weeks * 7 * 24 * 60 * 60 * 1000)
  const rows = await StockImport.find({ importedAt: { $gte: start } }).select('product color quantity importedAt').lean()
  return groupBy(rows, (r) => String(r.product), (r) => ({ date: r.importedAt, qty: r.quantity, color: r.color || '' }))
}

const loadInbound = async (now) => {
  const rows = await InboundOrder.find({ status: 'open' }).lean()
  return groupBy(rows.filter((o) => isActiveInbound(o, now)), (o) => String(o.product), (o) => ({ ...o, remaining: remainingOf(o) }))
}

// Gom dữ liệu đầu vào: thật từ cơ sở dữ liệu, hoặc dữ liệu mẫu trong bộ nhớ
const loadInputs = async (params, now, demo, onlyProductId = null) => {
  if (demo) {
    const d = buildDemoData({ now })
    const products = onlyProductId ? d.products.filter((p) => p._id === onlyProductId) : d.products
    const cost = new Map()
    d.imports.forEach((evs, id) => cost.set(id, demoCostPoints(evs)))
    return { products, data: { sales: d.sales, imports: d.imports, inbound: d.inbound }, prices: { cost, market: new Map() } }
  }
  const query = onlyProductId ? { _id: onlyProductId } : {}
  const products = await Product.find(query).select('name brand countInStock colors.name colors.countInStock').lean()
  const [sales, imports, inbound, prices] = await Promise.all([
    loadSalesEvents(params.weeks, now),
    loadImportEvents(params.weeks, now),
    loadInbound(now),
    loadPriceSeries(products),
  ])
  return { products, data: { sales, imports, inbound }, prices }
}

const sumBy = (list, keyOf, valueOf) => {
  const map = new Map()
  for (const x of list) map.set(keyOf(x), (map.get(keyOf(x)) || 0) + valueOf(x))
  return map
}

const buildRow = (product, data, prices, params, now) => {
  const id = String(product._id)
  const sales = data.sales.get(id) || []
  const imports = data.imports.get(id) || []
  const open = data.inbound.get(id) || []
  const stock = product.countInStock || 0

  const raw = bucketWeekly(sales, now, params.weeks)
  const stockWeeks = reconstructStock({ currentStock: stock, sales, imports, now, weeks: params.weeks })
  const fix = correctStockouts(raw, stockWeeks)
  const demand = forecastDemand(fix.series, 4)
  const weeklyForecast = Math.round(demand.nextWeek * (1 + params.boostPct / 100) * 10) / 10

  const onOrder = open.reduce((sum, o) => sum + o.remaining, 0)
  const advice = reorderAdvice({
    stock,
    onOrder,
    weeklyForecast,
    series: fix.series,
    errorSigma: demand.rmse,
    leadDays: params.leadDays,
    coverDays: params.coverDays,
    leadSigmaDays: params.leadSigmaDays,
    overstockDays: params.overstockDays,
    hadSales: raw.some((x) => x > 0),
  })

  const variants = variantAdvice({
    colors: product.colors || [],
    soldByColor: sumBy(sales, (e) => e.color || '', (e) => Number(e.qty) || 0),
    onOrderByColor: sumBy(open, (o) => o.color || '', (o) => o.remaining),
    productAdvice: advice,
    leadDays: params.leadDays,
    coverDays: params.coverDays,
    overstockDays: params.overstockDays,
    hadSales: raw.some((x) => x > 0),
  })
  const hasVariants = variants.length > 0
  const variantNeeds = variants.filter((v) => (v.status === 'out' || v.status === 'reorder') && v.suggestedQty > 0)
  const variantAlert = hasVariants && variantNeeds.length > 0 && (advice.status === 'ok' || advice.status === 'overstock')
  const suggestedQty = hasVariants ? variants.reduce((sum, v) => sum + v.suggestedQty, 0) : advice.suggestedQty
  const costTrend = priceTrend(prices.cost.get(id))
  const unitCost = costTrend.lastPrice || 0

  return {
    productId: id,
    name: product.name,
    brand: product.brand,
    stock,
    soldInPeriod: raw.reduce((sum, x) => sum + x, 0),
    weeklyForecast,
    method: demand.method,
    methodLabel: demand.methodLabel,
    mae: demand.mae,
    rmse: demand.rmse,
    confidence: demand.confidence,
    pattern: demand.pattern,
    stockoutWeeks: fix.flags.filter(Boolean).length,
    correctedWeeks: fix.corrected,
    ...advice,
    status: variantAlert ? 'reorder' : advice.status,
    variantAlert,
    productSuggestedQty: advice.suggestedQty,
    suggestedQty,
    suggestedCost: suggestedQty * unitCost,
    variants,
    costTrend,
    marketTrend: priceTrend(prices.market.get(id)),
    _series: raw,
    _fixed: fix,
    _demand: demand,
  }
}

const URGENCY = { out: 0, reorder: 1, on_order: 2, ok: 3, overstock: 4, no_demand: 5 }
const byUrgency = (a, b) => URGENCY[a.status] - URGENCY[b.status] || b.suggestedQty - a.suggestedQty

// @desc    Dự báo nhu cầu và gợi ý nhập hàng cho toàn bộ sản phẩm
// @route   GET /api/forecast/overview?leadDays=&coverDays=&weeks=&boostPct=&demo=1
// @access  Private/Admin
const getForecastOverview = asyncHandler(async (req, res) => {
  const params = await readParams(req.query)
  const demo = isDemo(req.query)
  const now = new Date()
  const { products, data, prices } = await loadInputs(params, now, demo)

  const rows = products
    .map((p) => buildRow(p, data, prices, params, now))
    .sort(byUrgency)
    .map(({ _series, _fixed, _demand, ...rest }) => rest)

  const summary = {
    totalSuggestedQty: rows.reduce((sum, r) => sum + r.suggestedQty, 0),
    totalSuggestedCost: rows.reduce((sum, r) => sum + r.suggestedCost, 0),
    totalOnOrder: rows.reduce((sum, r) => sum + r.onOrder, 0),
  }
  res.json({ params, demo, summary, generatedAt: now, rows })
})

// @desc    Chi tiết dự báo một sản phẩm: chuỗi bán theo tuần, so sánh phương pháp, giá nhập và giá thị trường
// @route   GET /api/forecast/product/:id
// @access  Private/Admin
const getProductForecast = asyncHandler(async (req, res) => {
  const demo = isDemo(req.query)
  if (!demo && !mongoose.Types.ObjectId.isValid(req.params.id)) {
    res.status(400)
    throw new Error('Mã sản phẩm không hợp lệ')
  }
  const params = await readParams(req.query)
  const now = new Date()
  const { products, data, prices } = await loadInputs(params, now, demo, req.params.id)
  const product = products[0]
  if (!product) {
    res.status(404)
    throw new Error('Không tìm thấy sản phẩm')
  }
  const row = buildRow(product, data, prices, params, now)

  const history = row._series.map((qty, i) => ({
    weekStart: new Date(now.getTime() - (params.weeks - i) * 7 * 24 * 60 * 60 * 1000),
    qty,
    adjustedQty: row._fixed.series[i],
    stockout: row._fixed.flags[i],
  }))
  const id = String(product._id)
  const { _series, _fixed, _demand, ...summary } = row
  res.json({
    ...summary,
    params,
    demo,
    history,
    forecast: _demand.weekly,
    candidates: _demand.candidates,
    costPoints: prices.cost.get(id) || [],
    marketPoints: prices.market.get(id) || [],
    inbound: (data.inbound.get(id) || []).map((o) => ({ _id: o._id, color: o.color, quantity: o.quantity, remaining: o.remaining, expectedAt: o.expectedAt, supplier: o.supplier })),
  })
})

const STATUS_TEXT = {
  out: 'đã hết hàng',
  reorder: 'xuống dưới điểm đặt hàng',
  on_order: 'sắp hết nhưng đã có hàng đặt đang về',
  overstock: 'tồn nhiều so với nhu cầu',
  ok: 'ổn',
  no_demand: 'chưa có nhu cầu',
}
const TREND_TEXT = { up: 'đang tăng', down: 'đang giảm', flat: 'ổn định', unknown: 'chưa đủ dữ liệu' }

// Nhận xét dựng thẳng từ số liệu, dùng khi AI không phản hồi
const rulesAdvice = (rows) => {
  const urgent = rows.filter((r) => r.status === 'out' || r.status === 'reorder').slice(0, 5)
  const incoming = rows.filter((r) => r.status === 'on_order').slice(0, 3)
  const over = rows.filter((r) => r.status === 'overstock').slice(0, 3)
  const lines = []
  if (urgent.length === 0) lines.push('Hiện chưa có sản phẩm nào chạm điểm đặt hàng.')
  for (const r of urgent) {
    const colorNote = r.variants.filter((v) => v.suggestedQty > 0).map((v) => `${v.color} ${v.suggestedQty}`).join(', ')
    lines.push(`${r.name}: ${STATUS_TEXT[r.status]}, tồn ${r.stock}, bán khoảng ${r.weeklyForecast} máy/tuần, nên nhập khoảng ${r.suggestedQty}${colorNote ? ` (${colorNote})` : ''}. Giá nhập ${TREND_TEXT[r.costTrend.direction]}.`)
  }
  for (const r of incoming) {
    lines.push(`${r.name}: ${STATUS_TEXT[r.status]}, tồn ${r.stock}, đang về ${r.onOrder}, chưa cần đặt thêm.`)
  }
  for (const r of over) {
    lines.push(`${r.name}: ${STATUS_TEXT[r.status]} (đủ bán ${r.daysOfCover} ngày), chưa cần nhập thêm.`)
  }
  return lines.join('\n')
}

// @desc    Nhận xét về kế hoạch nhập hàng, AI diễn giải từ số liệu đã tính
// @route   POST /api/forecast/advice
// @access  Private/Admin
const getForecastAdvice = asyncHandler(async (req, res) => {
  const params = await readParams(req.body || {})
  const now = new Date()
  const { products, data, prices } = await loadInputs(params, now, isDemo(req.body || {}))
  const rows = products
    .map((p) => buildRow(p, data, prices, params, now))
    .sort(byUrgency)

  const focus = rows.filter((r) => r.status !== 'no_demand').slice(0, 8).map((r) => ({
    san_pham: r.name,
    ton: r.stock,
    du_bao_moi_tuan: r.weeklyForecast,
    du_ban_ngay: r.daysOfCover,
    diem_dat_hang: r.reorderPoint,
    goi_y_nhap: r.suggestedQty,
    dang_ve: r.onOrder,
    so_tuan_het_hang_da_bu: r.correctedWeeks,
    mau_can_nhap: r.variants.filter((v) => v.suggestedQty > 0).map((v) => `${v.color}: ${v.suggestedQty}`).join(', '),
    trang_thai: STATUS_TEXT[r.status],
    do_tin_cay: r.confidence,
    xu_huong_gia_nhap: TREND_TEXT[r.costTrend.direction],
    thay_doi_gia_nhap_moi_thang_pct: r.costTrend.changePerMonthPct,
  }))

  if (focus.length === 0) {
    return res.json({ source: 'rules', text: 'Chưa có dữ liệu bán hàng để đưa ra nhận xét.' })
  }

  const systemPrompt = [
    'Bạn là trợ lý quản lý kho của một cửa hàng điện thoại. Viết nhận xét ngắn bằng tiếng Việt cho chủ shop dựa trên số liệu được cung cấp.',
    'Quy tắc: chỉ dùng số liệu có trong dữ liệu, không bịa giá thị trường hay sự kiện bên ngoài. Nêu trước các sản phẩm cần nhập gấp và số lượng nên nhập, sau đó cảnh báo sản phẩm tồn nhiều và xu hướng giá nhập.',
    'Văn phong tự nhiên, câu ngắn, tối đa 8 câu. Không mở đầu bằng lời chào hay câu sáo rỗng, không dùng gạch ngang dài, không in đậm, không dùng gạch đầu dòng. Nếu độ tin cậy thấp thì nói rõ dữ liệu còn ít.',
  ].join('\n')

  try {
    const text = await callAI(
      systemPrompt,
      [{ role: 'user', content: `Thời gian chờ hàng ${params.leadDays} ngày, muốn đủ hàng thêm ${params.coverDays} ngày. Số liệu:\n${JSON.stringify(focus)}` }],
      { maxTokens: 700 }
    )
    res.json({ source: 'ai', text: text.trim() })
  } catch (e) {
    logger.warn(`[Forecast] AI không phản hồi, dùng nhận xét theo quy tắc: ${e.message}`)
    res.json({ source: 'rules', text: rulesAdvice(rows) })
  }
})

export { getForecastOverview, getProductForecast, getForecastAdvice, buildRow }
