import { normalizeForSearch } from './vietnameseNormalize.js'

export const DETAIL_LIMIT = 40
export const COMPACT_LIMIT = 300

const fmtPrice = (n) => `${Number(n).toLocaleString('vi-VN')}đ`
const inStock = (p) => Number(p.countInStock) > 0

export const normalizeUnitHint = (str) => {
  if (!str) return ''
  const match = String(str).match(/([\d.]+)\s*TB/i)
  if (!match) return ''
  return ` (~${Math.round(parseFloat(match[1]) * 1024)}GB)`
}

export const formatProductForPrompt = (p) => {
  const lines = [`- id:${p._id} | ${p.name} | ${p.brand} | ${p.category} | Giá: ${fmtPrice(p.price)}`]

  if (Array.isArray(p.colors) && p.colors.length > 0) {
    const stockText = p.colors
      .map((c) => `${c.name} (${c.countInStock > 0 ? `còn ${c.countInStock}` : 'hết hàng'})`)
      .join(', ')
    lines.push(`  Màu/Tồn kho: ${stockText}`)
  } else {
    lines.push(`  Tồn kho: ${p.countInStock > 0 ? `còn ${p.countInStock}` : 'hết hàng'}`)
  }

  const s = p.specs || {}
  const parts = []
  if (s.ram) parts.push(`RAM ${s.ram}${normalizeUnitHint(s.ram)}`)
  if (s.storage) parts.push(`Bộ nhớ ${s.storage}${normalizeUnitHint(s.storage)}`)
  if (s.battery) parts.push(`Pin ${s.battery}mAh`)
  if (s.screenSize || s.screenType) parts.push(`Màn hình ${[s.screenSize, s.screenType].filter(Boolean).join(' ')}`)
  if (s.camera) parts.push(`Camera sau ${s.camera}`)
  if (s.cameraFront) parts.push(`Camera trước ${s.cameraFront}`)
  if (s.chip) parts.push(`Chip ${s.chip}`)
  if (s.os) parts.push(`HĐH ${s.os}`)
  if (parts.length > 0) lines.push(`  Thông số: ${parts.join(' | ')}`)

  if (p.rating > 0) lines.push(`  Đánh giá: ${p.rating}/5 (${p.numReviews} lượt)`)
  return lines.join('\n')
}

export const formatCompactProduct = (p) =>
  `- id:${p._id} | ${p.name} | ${fmtPrice(p.price)} | ${inStock(p) ? 'còn hàng' : 'hết hàng'}`

// "512GB" -> 512, "1TB" -> 1024, "12 GB" -> 12
export const parseGB = (str) => {
  const m = String(str || '').match(/([\d.]+)\s*(TB|GB)/i)
  if (!m) return 0
  return parseFloat(m[1]) * (m[2].toUpperCase() === 'TB' ? 1024 : 1)
}

const firstNumber = (str) => {
  const m = String(str || '').match(/\d+(\.\d+)?/)
  return m ? parseFloat(m[0]) : 0
}

const toNumber = (s) => parseFloat(String(s).replace(',', '.'))
const UNIT = '(?:trieu|tr|cu|m)'
const MAX_WORDS = /(duoi|toi da|khong qua|re hon|nho hon|max)\s*$/
const MIN_WORDS = /(tren|tu|toi thieu|hon|lon hon)\s*$/

// Đọc ngân sách từ câu hỏi: "10 triệu", "10tr", "3tr5", "5-8 triệu", "dưới 8 củ", "10.000.000đ"
// Trả { min, max, rest }, rest là câu đã bỏ phần ngân sách để không lẫn vào từ khóa tên máy
export const parseBudget = (rawText) => {
  const text = normalizeForSearch(rawText)
  const found = []
  let rest = text

  const take = (re, build) => {
    rest = rest.replace(re, (...args) => {
      const offset = args[args.length - 2]
      const before = text.slice(Math.max(0, offset - 14), offset)
      const range = build(args)
      if (range) found.push({ offset, range, before })
      return ' '
    })
  }

  take(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(?:-|den|toi|~)\\s*(\\d+(?:[.,]\\d+)?)\\s*${UNIT}\\b`, 'g'),
    (a) => ({ min: toNumber(a[1]) * 1e6 * 0.95, max: toNumber(a[2]) * 1e6 * 1.05, exact: true }))
  take(new RegExp('(\\d+)\\s*(?:trieu|tr|cu)(\\d{1,2})\\b', 'g'),
    (a) => ({ v: toNumber(`${a[1]}.${a[2]}`) * 1e6 }))
  take(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*${UNIT}\\b`, 'g'),
    (a) => ({ v: toNumber(a[1]) * 1e6 }))
  take(/(\d{1,3}(?:[.,]\d{3}){2,}|\d{7,9})\s*(?:d|dong|vnd)?\b/g,
    (a) => ({ v: Number(a[1].replace(/[.,]/g, '')) }))

  if (found.length === 0) return { min: 0, max: 0, rest: text }
  found.sort((a, b) => a.offset - b.offset)
  const { range, before } = found[found.length - 1]
  const cleaned = rest.replace(/\s+/g, ' ').trim()
  if (range.exact) return { min: range.min, max: range.max, rest: cleaned }
  if (MAX_WORDS.test(before)) return { min: 0, max: range.v, rest: cleaned }
  if (MIN_WORDS.test(before)) return { min: range.v, max: 0, rest: cleaned }
  return { min: range.v * 0.75, max: range.v * 1.25, rest: cleaned }
}

const STOP_WORDS = new Set([
  'dien', 'thoai', 'may', 'nao', 'tam', 'khoang', 'cho', 'toi', 'minh', 'shop', 'ban', 'co', 'khong',
  'la', 'va', 'hay', 'nhu', 'the', 'nay', 'kia', 'gi', 'duoc', 'mua', 'can', 'muon', 'tu', 'van',
  'cua', 'nhat', 'tot', 'dep', 'con', 'het', 'hang', 'gia', 'bao', 'nhieu', 'tren', 'duoi',
])

export const tokenize = (text) =>
  [...new Set(String(text).split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP_WORDS.has(t)))]

// Gắn sẵn bản không dấu để không phải tính lại mỗi câu hỏi
export const prepareCatalog = (products) =>
  products.map((p) => ({
    ...p,
    _n: normalizeForSearch(`${p.name} ${p.brand}`),
    _brand: normalizeForSearch(p.brand),
  }))

const INTENTS = [
  { re: /\b(pin|trau|lau het)\b/, value: (p) => Number(p.specs?.battery) || 0 },
  { re: /\b(camera|chup|selfie|quay phim|anh)\b/, value: (p) => firstNumber(p.specs?.camera) + firstNumber(p.specs?.cameraFront) * 0.5 },
  { re: /\b(game|gaming|hieu nang|manh|nhanh|cau hinh|ram)\b/, value: (p) => parseGB(p.specs?.ram) },
  { re: /\b(bo nho|dung luong|luu tru)\b/, value: (p) => parseGB(p.specs?.storage) },
  { re: /\b(tot nhat|ban chay|uy tin|danh gia|duoc yeu thich)\b/, value: (p) => (Number(p.rating) || 0) * Math.log2(2 + (Number(p.numReviews) || 0)) },
  { re: /\b(re nhat|gia re|tiet kiem|sinh vien|binh dan)\b/, value: (p) => (p.price > 0 ? 1e9 / p.price : 0) },
  { re: /\b(cao cap|flagship|dat nhat|xin|sang)\b/, value: (p) => Number(p.price) || 0 },
]

// Chọn các máy chi tiết (khớp câu hỏi nhất), phần còn lại rút gọn. Sản phẩm hết hàng chỉ nằm ở danh sách rút gọn.
export const selectCatalog = (prepared, { userText = '', contextText = '' } = {}, detailLimit = DETAIL_LIMIT, compactLimit = COMPACT_LIMIT) => {
  const budget = parseBudget(userText)
  const queryText = normalizeForSearch(`${budget.rest} ${normalizeForSearch(contextText)}`)
  const tokens = tokenize(queryText)
  const intents = INTENTS.map((i) => ({ ...i, active: i.re.test(queryText) })).filter((i) => i.active)
  const hasBudget = budget.min > 0 || budget.max > 0

  const maxOf = intents.map((i) => Math.max(1, ...prepared.map(i.value)))

  const scored = prepared.map((p) => {
    let score = 0
    if (p._brand && queryText.includes(p._brand)) score += 5
    for (const t of tokens) {
      if (new RegExp(`(^| )${t}( |$)`).test(p._n)) score += 3
    }
    if (hasBudget) {
      const ok = (budget.min === 0 || p.price >= budget.min) && (budget.max === 0 || p.price <= budget.max)
      if (ok) score += 4
    }
    intents.forEach((i, k) => { score += (i.value(p) / maxOf[k]) * 3 })
    score += (Number(p.rating) || 0) * 0.2
    return { p, score }
  })

  const available = scored.filter((s) => inStock(s.p)).sort((a, b) => b.score - a.score)
  const detailed = available.slice(0, detailLimit).map((s) => s.p)
  const detailedIds = new Set(detailed.map((p) => String(p._id)))

  const compactAll = scored
    .filter((s) => !detailedIds.has(String(s.p._id)))
    .sort((a, b) => Number(inStock(b.p)) - Number(inStock(a.p)) || b.score - a.score)
    .map((s) => s.p)
  const compact = compactAll.slice(0, compactLimit)

  return { detailed, compact, omitted: compactAll.length - compact.length, total: prepared.length }
}

// Tóm tắt từng hãng để AI biết quy mô cửa hàng dù chỉ thấy một phần chi tiết
export const buildStoreSummary = (prepared) => {
  const byBrand = new Map()
  for (const p of prepared) {
    const key = p.brand || 'Khác'
    const g = byBrand.get(key) || { n: 0, stock: 0, min: Infinity, max: 0 }
    g.n += 1
    if (inStock(p)) g.stock += 1
    if (p.price > 0) { g.min = Math.min(g.min, p.price); g.max = Math.max(g.max, p.price) }
    byBrand.set(key, g)
  }
  const lines = [...byBrand.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .map(([brand, g]) => `- ${brand}: ${g.n} sản phẩm (${g.stock} còn hàng), giá ${g.min === Infinity ? 0 : fmtPrice(g.min)} đến ${fmtPrice(g.max)}`)
  return `Tổng cộng ${prepared.length} sản phẩm.\n${lines.join('\n')}`
}

export const buildCatalogText = (selection, prepared) => {
  if (prepared.length === 0) return '(Hiện shop chưa có sản phẩm nào trong hệ thống)'
  const parts = [
    `TỔNG QUAN CỬA HÀNG:\n${buildStoreSummary(prepared)}`,
    `SẢN PHẨM CHI TIẾT (đã chọn theo câu hỏi, chỉ gồm máy còn hàng):\n${selection.detailed.map(formatProductForPrompt).join('\n') || '(không có)'}`,
  ]
  if (selection.compact.length > 0) {
    let block = `SẢN PHẨM KHÁC (chỉ có tên, giá và tình trạng hàng):\n${selection.compact.map(formatCompactProduct).join('\n')}`
    if (selection.omitted > 0) block += `\n(Còn ${selection.omitted} sản phẩm khác không liệt kê ở đây)`
    parts.push(block)
  }
  return parts.join('\n\n')
}

// Lấy nội dung cần phân tích từ lịch sử: 3 tin gần nhất của khách (ngân sách) và thêm câu trả lời gần nhất của trợ lý (tên máy đang nói tới)
export const buildQueryContext = (history) => {
  const users = history.filter((m) => m.role === 'user').slice(-3).map((m) => m.content)
  const lastAssistant = [...history].reverse().find((m) => m.role === 'assistant')
  return {
    userText: users.join(' . '),
    contextText: `${users.join(' ')} ${lastAssistant ? lastAssistant.content.replace(/\/\/\/SUGGEST:[^/]*\/\/\//g, '') : ''}`,
  }
}
