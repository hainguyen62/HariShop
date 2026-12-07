// Dữ liệu mẫu chạy trong bộ nhớ để xem trang dự báo khi chưa có số liệu thật, không ghi vào cơ sở dữ liệu.
// Mỗi sản phẩm mô phỏng tồn kho từng ngày nên tồn hiện tại khớp với lịch sử bán và nhập.
import { makeRng } from './demoData.js'

const DAY = 24 * 60 * 60 * 1000
const HISTORY_WEEKS = 16

const poisson = (rng, mean) => {
  if (mean <= 0) return 0
  const limit = Math.exp(-mean)
  let k = 0
  let p = 1
  do { k += 1; p *= rng() } while (p > limit)
  return k - 1
}

// weeklyMean(w): nhu cầu trung bình ở tuần thứ w (0 là tuần cũ nhất); imports: dayAgo là ngày hàng về
const SCENARIOS = [
  {
    key: 'steady', name: 'iPhone 18 Pro 256GB (bán đều)', brand: 'Apple', price: 31990000, cost: 27500000,
    colors: [['Titan đen', 0.5], ['Titan trắng', 0.3], ['Titan cam', 0.2]],
    startStock: [16, 10, 7], weeklyMean: () => 5,
    imports: [[84, 'Titan đen', 12], [84, 'Titan trắng', 8], [84, 'Titan cam', 5], [42, 'Titan đen', 12], [42, 'Titan trắng', 8], [42, 'Titan cam', 5]],
  },
  {
    key: 'rising', name: 'Galaxy S27 Ultra 512GB (đang tăng)', brand: 'Samsung', price: 33990000, cost: 29000000,
    colors: [['Xám', 0.6], ['Đen', 0.4]],
    startStock: [30, 20], weeklyMean: (w) => 2 + w * 0.4,
    imports: [[70, 'Xám', 12], [70, 'Đen', 8], [28, 'Xám', 10], [28, 'Đen', 8]],
  },
  {
    key: 'sparse', name: 'Xiaomi 16T 256GB (nhu cầu thưa)', brand: 'Xiaomi', price: 12990000, cost: 10800000,
    colors: [['Xanh', 0.5], ['Đen', 0.5]],
    startStock: [10, 10], weeklyMean: () => 0.7,
    imports: [],
  },
  {
    key: 'stockout', name: 'iPhone 17 Pro Max 256GB (bị hết hàng giữa chừng)', brand: 'Apple', price: 34990000, cost: 30200000,
    colors: [['Titan cam', 0.55], ['Titan đen', 0.45]],
    startStock: [6, 5], weeklyMean: () => 7,
    imports: [[75, 'Titan cam', 14], [75, 'Titan đen', 11], [24, 'Titan cam', 14], [24, 'Titan đen', 10]],
  },
  {
    key: 'overstock', name: 'OPPO Reno 15 128GB (tồn nhiều)', brand: 'Oppo', price: 10990000, cost: 8900000,
    colors: [['Tím', 0.5], ['Bạc', 0.5]],
    startStock: [20, 20], weeklyMean: () => 1,
    imports: [[30, 'Tím', 10], [30, 'Bạc', 10]],
  },
  {
    key: 'incoming', name: 'Realme GT 8 256GB (đã đặt hàng chưa về)', brand: 'Realme', price: 14990000, cost: 12400000,
    colors: [['Xanh', 0.5], ['Trắng', 0.5]],
    startStock: [24, 24], weeklyMean: () => 2.8,
    imports: [],
    inbound: [['Xanh', 12], ['Trắng', 12]],
  },
  {
    key: 'colorSkew', name: 'Vivo X300 256GB (lệch màu)', brand: 'Vivo', price: 18990000, cost: 15600000,
    colors: [['Đen', 0.65], ['Xanh', 0.2], ['Bạc', 0.15]],
    startStock: [30, 16, 16], weeklyMean: () => 4,
    imports: [[56, 'Xanh', 5], [56, 'Bạc', 5]],
  },
  {
    key: 'newItem', name: 'Pixel 11 Pro 256GB (mới bán, ít dữ liệu)', brand: 'Google', price: 28990000, cost: 24500000,
    colors: [['Đen', 1]],
    startStock: [16], weeklyMean: (w) => (w >= HISTORY_WEEKS - 4 ? 3 : 0),
    imports: [],
  },
]

export const buildDemoData = ({ now = new Date(), seed = 11 } = {}) => {
  const rng = makeRng(seed)
  const products = []
  const sales = new Map()
  const imports = new Map()
  const inbound = new Map()
  const totalDays = HISTORY_WEEKS * 7

  SCENARIOS.forEach((sc, idx) => {
    const id = `demo-${idx + 1}`
    const stock = new Map(sc.colors.map(([name], i) => [name, sc.startStock[i]]))
    const events = []
    const arrivals = new Map()
    for (const [dayAgo, color, qty] of sc.imports) {
      if (!arrivals.has(dayAgo)) arrivals.set(dayAgo, [])
      arrivals.get(dayAgo).push({ color, qty })
    }
    const importEvents = []

    for (let d = totalDays - 1; d >= 0; d -= 1) {
      for (const a of arrivals.get(d) || []) {
        stock.set(a.color, stock.get(a.color) + a.qty)
        importEvents.push({ date: new Date(now.getTime() - d * DAY - 0.5 * DAY), qty: a.qty, color: a.color, unitCost: sc.cost })
      }
      const week = Math.floor((totalDays - 1 - d) / 7)
      const orders = poisson(rng, sc.weeklyMean(week) / 7)
      for (let k = 0; k < orders; k += 1) {
        let pick = rng()
        let color = sc.colors[sc.colors.length - 1][0]
        for (const [name, weight] of sc.colors) {
          if (pick < weight) { color = name; break }
          pick -= weight
        }
        if (stock.get(color) <= 0) {
          const alt = sc.colors.map(([n]) => n).find((n) => stock.get(n) > 0)
          if (!alt) continue
          color = alt
        }
        stock.set(color, stock.get(color) - 1)
        events.push({ date: new Date(now.getTime() - d * DAY - rng() * 0.9 * DAY), qty: 1, color })
      }
    }

    const colors = sc.colors.map(([name]) => ({ name, countInStock: stock.get(name) }))
    products.push({
      _id: id,
      name: sc.name,
      brand: sc.brand,
      countInStock: colors.reduce((s, c) => s + c.countInStock, 0),
      colors,
    })
    sales.set(id, events)
    imports.set(id, importEvents)
    if (sc.inbound) {
      inbound.set(id, sc.inbound.map(([color, quantity]) => ({
        _id: `demo-in-${idx + 1}-${color}`, color, quantity, receivedQty: 0, remaining: quantity, supplier: 'Nhà cung cấp mẫu',
        expectedAt: new Date(now.getTime() + 3 * DAY), createdAt: new Date(now.getTime() - 2 * DAY),
      })))
    }
  })

  return { products, sales, imports, inbound }
}

export const demoCostPoints = (importEvents) =>
  (importEvents || []).map((e) => ({ date: e.date, price: e.unitCost }))
