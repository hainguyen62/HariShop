// Vá các file hiện có: biểu đồ đường, tự tải lại theo kỳ, PDF báo cáo thuế, thông báo yêu cầu hóa đơn VAT
// Chạy từ thư mục gốc dự án: node scripts/apply-dec14.mjs
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rel = (p) => path.join(ROOT, p)

const jobs = [
  {
    file: 'backend/controllers/orderController.js',
    steps: [
      { done: 'buildTrendPoints', find: "import { resolvePeriodRange } from '../utils/reportPeriod.js'", replace: "import { resolvePeriodRange } from '../utils/reportPeriod.js'\nimport { pickGranularity, buildTrendPoints } from '../utils/revenueTrend.js'" },
      {
        done: 'const trendAgg',
        find: "  const dailyRevenue = dailyAgg.map((d) => ({ date: d._id, revenue: d.revenue, orders: d.orders }))\n",
        replace: `  const dailyRevenue = dailyAgg.map((d) => ({ date: d._id, revenue: d.revenue, orders: d.orders }))

  // Biến động doanh thu: tháng gom theo ngày, quý và năm gom theo tháng
  const granularity = pickGranularity(period, start, end)
  const trendAgg = await Order.aggregate([
    { $match: { ...deliveredMatch, deliveredAt: { $gte: start, $lte: end } } },
    {
      $group: {
        _id: { $dateToString: { format: granularity === 'month' ? '%Y-%m' : '%Y-%m-%d', date: '$deliveredAt', timezone: 'Asia/Ho_Chi_Minh' } },
        revenue: { $sum: '$totalPrice' },
        orders: { $sum: 1 },
      },
    },
  ])
  const trend = { granularity, points: buildTrendPoints({ start, end, granularity, rows: trendAgg }) }
`,
      },
      { done: '    trend,\n', find: '    dailyRevenue,\n    comparison: {', replace: '    dailyRevenue,\n    trend,\n    comparison: {' },
    ],
  },
  {
    file: 'backend/controllers/eInvoiceController.js',
    steps: [
      {
        done: "import { buildVatReportPdf }",
        find: "import { buildVatReportRows, buildVatReportWorkbook } from '../utils/vatReport.js'",
        replace: "import { buildVatReportRows, buildVatReportWorkbook } from '../utils/vatReport.js'\nimport { buildVatReportPdf } from '../utils/vatReportPdf.js'\nimport { createNotification } from './notificationController.js'",
      },
      {
        done: "format === 'pdf'",
        find: '  const { orderRows, refundRows } = buildVatReportRows({ orders, refunds, settings })\n',
        replace: `  const { orderRows, refundRows } = buildVatReportRows({ orders, refunds, settings })
  const day = new Date().toISOString().slice(0, 10)
  if (req.query.format === 'pdf') {
    const pdf = await buildVatReportPdf({ label, summary, orderRows, refundRows, invoices })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', \`attachment; filename="bao-cao-thue-gtgt-\${day}.pdf"\`)
    return res.end(pdf)
  }
`,
      },
      { done: null, find: "  const day = new Date().toISOString().slice(0, 10)\n  res.setHeader('Content-Type', 'application/vnd.openxml", replace: "  res.setHeader('Content-Type', 'application/vnd.openxml", optional: true },
      {
        done: "type: 'invoice_request'",
        find: '  res.status(201).json(view(inv, order))\n',
        replace: `  if (!req.user.isAdmin) {
    const code = order.orderCode || \`#\${String(order._id).slice(-6).toUpperCase()}\`
    await createNotification({
      type: 'invoice_request',
      title: \`Khách yêu cầu xuất hóa đơn VAT cho đơn \${code}\`,
      message: \`\${check.value.name}\${check.value.taxCode ? \` - MST \${check.value.taxCode}\` : ''}\`,
      link: '/admin/einvoices',
      order: order._id,
    })
  }
  res.status(201).json(view(inv, order))
`,
      },
    ],
  },
  {
    file: 'backend/__tests__/eInvoiceFlow.test.js',
    steps: [{ done: 'notificationController', optional: true, find: "jest.unstable_mockModule('../models/orderModel.js'", replace: "jest.unstable_mockModule('../controllers/notificationController.js', () => ({ createNotification: async () => {} }))\njest.unstable_mockModule('../models/orderModel.js'" }],
  },
  {
    file: 'backend/models/notificationModel.js',
    steps: [{ done: "'invoice_request'", find: "        'stock_aging',", replace: "        'invoice_request',  // Khách yêu cầu xuất hóa đơn VAT\n        'stock_aging'," }],
  },
  {
    file: 'frontend/src/components/NotificationBell.js',
    steps: [{ done: 'invoice_request', find: '  stock_aging:       { icon:', replace: "  invoice_request:   { icon: 'fas fa-file-invoice',        color: '#5eb3f6' },\n  stock_aging:       { icon:" }],
  },
  {
    file: 'frontend/src/actions/eInvoiceActions.js',
    steps: [
      { done: "format = 'xlsx'", find: "export const downloadVatReport = async (token, params, label = '') => {", replace: "export const downloadVatReport = async (token, params, label = '', format = 'xlsx') => {\n  const ext = format === 'pdf' ? 'pdf' : 'xlsx'" },
      { done: "ext === 'pdf'", find: "authConfig(token, { params, responseType: 'blob' })", replace: "authConfig(token, { params: ext === 'pdf' ? { ...params, format: 'pdf' } : params, responseType: 'blob' })" },
      { done: '.${ext}`', find: ".xlsx`", replace: ".${ext}`" },
    ],
  },
  {
    file: 'frontend/src/components/VatSummaryCard.js',
    steps: [
      { done: "format = 'xlsx'", find: 'const exportReport = async () => {', replace: "const exportReport = async (format = 'xlsx') => {" },
      { done: "data?.label, format", find: 'await downloadVatReport(token, params, data?.label)', replace: 'await downloadVatReport(token, params, data?.label, format)' },
      {
        done: "exportReport('pdf')",
        find: /<button type='button' className='btn btn-sm btn-outline-info'[^>]*onClick=\{exportReport\}>([\s\S]*?)<\/button>/,
        replace: (m, inner) => `<div style={{ display: 'flex', gap: 8 }}>
          <button type='button' className='btn btn-sm btn-outline-info' disabled={exporting || loading} onClick={() => exportReport('xlsx')}>${inner.replace(/Xuất báo cáo thuế/, 'Xuất Excel')}</button>
          <button type='button' className='btn btn-sm btn-outline-info' disabled={exporting || loading} onClick={() => exportReport('pdf')}>
            <i className='fas fa-file-pdf me-2'></i>{exporting ? 'Đang xuất...' : 'Xuất PDF'}
          </button>
        </div>`,
      },
    ],
  },
  {
    file: 'frontend/src/screens/AdminRevenueScreen.js',
    steps: [
      { done: 'RevenueLineChart', find: "import RevenueBarChart from '../components/RevenueBarChart'", replace: "import RevenueBarChart from '../components/RevenueBarChart'\nimport RevenueLineChart from '../components/RevenueLineChart'" },
      {
        done: '[period, month, year, quarter, startDate, endDate]',
        find: /useEffect\(\(\) => \{\s*fetchData\(\)\s*\/\/ eslint-disable-next-line react-hooks\/exhaustive-deps\s*\}, \[\]\)/,
        replace: 'useEffect(() => {\n    fetchData()\n    // eslint-disable-next-line react-hooks/exhaustive-deps\n  }, [period, month, year, quarter, startDate, endDate])',
      },
      {
        done: '<RevenueLineChart',
        find: /( *)<div style=\{\{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 20 \}\}>(\s*\{\/\* ── Biểu đồ cột doanh thu theo ngày)/,
        replace: (m, sp, tail) => `${sp}<div style={{ ...cardStyle, marginBottom: 20 }}>
${sp}  <h5 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 16 }}>
${sp}    Biến động doanh thu theo {data.trend?.granularity === 'month' ? 'tháng' : 'ngày'} — {data.label}
${sp}  </h5>
${sp}  <RevenueLineChart points={data.trend?.points || []} unit={data.trend?.granularity === 'month' ? 'tháng' : 'ngày'} />
${sp}</div>

${sp}<div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 20 }}>${tail}`,
      },
    ],
  },
]

const plan = []
let bad = 0
for (const job of jobs) {
  const full = rel(job.file)
  if (!fs.existsSync(full)) { console.log(`THIEU FILE  ${job.file}`); bad += 1; continue }
  const raw = fs.readFileSync(full, 'utf8')
  const crlf = raw.includes('\r\n')
  let text = raw.replace(/\r\n/g, '\n')
  for (const [i, s] of job.steps.entries()) {
    if (s.done && text.includes(s.done)) { console.log(`DA CO       ${job.file} (buoc ${i + 1})`); continue }
    const hit = typeof s.find === 'string' ? text.includes(s.find) : s.find.test(text)
    if (!hit) {
      if (s.optional) continue
      console.log(`KHONG THAY  ${job.file} (buoc ${i + 1})`)
      bad += 1
      continue
    }
    text = typeof s.find === 'string' ? text.replace(s.find, () => s.replace) : text.replace(s.find, s.replace)
    console.log(`VA          ${job.file} (buoc ${i + 1})`)
  }
  plan.push({ full, out: crlf ? text.replace(/\n/g, '\r\n') : text, changed: text !== raw.replace(/\r\n/g, '\n') })
}

if (bad) {
  console.log(`\nCo ${bad} cho khong khop, chua ghi file nao. Gui lai thong bao nay de duoc chinh script.`)
  process.exit(1)
}
for (const p of plan) if (p.changed) fs.writeFileSync(p.full, p.out)
console.log('\nXong.')
