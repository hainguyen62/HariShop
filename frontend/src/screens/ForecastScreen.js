import React, { useEffect, useMemo, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { Modal } from 'react-bootstrap'
import { useSelector } from 'react-redux'
import Meta from '../components/Meta'
import Message from '../components/Message'
import Loader from '../components/Loader'
import Paginate from '../components/Paginate'
import ListFilterBar from '../components/ListFilterBar'
import { fetchForecastOverview, fetchProductForecast, fetchForecastAdvice, updateInventorySettings, createInboundOrder, cancelInboundOrder } from '../actions/forecastActions'

const cardStyle = { background: '#1a1a2e', border: '1px solid rgba(133,201,203,0.15)', borderRadius: 16, padding: 20, marginBottom: 24 }
const inputStyle = { width: 90, background: '#0f0f23', color: '#eef0f7', border: '1px solid rgba(133,201,203,0.35)', borderRadius: 8, padding: '7px 10px', fontSize: 13 }
const th = { padding: '10px 8px', textAlign: 'left', whiteSpace: 'nowrap', userSelect: 'none' }
const td = { padding: '10px 8px' }
const badge = (color) => ({ border: `1px solid ${color}`, color, borderRadius: 10, padding: '0 7px', fontSize: 11, whiteSpace: 'nowrap' })
const PAGE_SIZE = 10
const DEMO_PAGE_SIZE = 5
const money = (n) => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`

const STATUS = {
  out: { label: 'Hết hàng', color: '#ff6b6b' },
  reorder: { label: 'Cần nhập', color: '#ffd166' },
  on_order: { label: 'Hàng đang về', color: '#b794f6' },
  ok: { label: 'Ổn định', color: '#4cdb80' },
  overstock: { label: 'Tồn nhiều', color: '#5eb3f6' },
  no_demand: { label: 'Chưa có nhu cầu', color: '#8a8fa3' },
}
const TREND = {
  up: { label: 'Đang tăng', color: '#ff6b6b', icon: 'fa-arrow-up' },
  down: { label: 'Đang giảm', color: '#4cdb80', icon: 'fa-arrow-down' },
  flat: { label: 'Ổn định', color: '#b8bcc8', icon: 'fa-minus' },
  unknown: { label: 'Chưa đủ dữ liệu', color: '#8a8fa3', icon: 'fa-question' },
}

const DEFAULT_FILTERS = { keyword: '', status: '', trend: '', minSuggest: '', maxSuggest: '' }
const FILTER_FIELDS = [
  { key: 'keyword', label: 'Tìm kiếm', type: 'text', placeholder: 'Tên sản phẩm' },
  {
    key: 'status', label: 'Trạng thái', type: 'select', advanced: true,
    options: [{ value: '', label: 'Tất cả' }, ...Object.entries(STATUS).map(([value, v]) => ({ value, label: v.label }))],
  },
  {
    key: 'trend', label: 'Xu hướng giá nhập', type: 'select', advanced: true,
    options: [{ value: '', label: 'Tất cả' }, ...Object.entries(TREND).map(([value, v]) => ({ value, label: v.label }))],
  },
  { key: 'minSuggest', label: 'Gợi ý nhập từ', type: 'number', advanced: true },
  { key: 'maxSuggest', label: 'Gợi ý nhập đến', type: 'number', advanced: true },
]

const COLUMNS = [
  { label: 'Sản phẩm', key: 'name' },
  { label: 'Tồn', key: 'stock' },
  { label: 'Đang về', key: 'onOrder' },
  { label: 'Dự báo/tuần', key: 'weeklyForecast' },
  { label: 'Đủ bán (ngày)', key: 'daysOfCover' },
  { label: 'Điểm đặt hàng', key: 'reorderPoint' },
  { label: 'Gợi ý nhập', key: 'suggestedQty' },
  { label: 'Giá nhập' },
  { label: 'Trạng thái' },
  { label: '' },
]

// Biểu đồ đường đơn giản: giá trị thực nét liền, dự báo nét đứt
const LineChart = ({ values, forecast = [], height = 170 }) => {
  const width = 560
  const pad = 28
  const all = [...values, ...forecast]
  const max = Math.max(...all, 1)
  const maxLabel = Math.round(max).toLocaleString('vi-VN')
  const padL = Math.max(pad, maxLabel.length * 6 + 16)
  const n = all.length
  const x = (i) => padL + (n <= 1 ? 0 : (i * (width - padL - pad)) / (n - 1))
  const y = (v) => height - pad - (v / max) * (height - pad * 2)
  const line = (arr, offset) => arr.map((v, i) => `${x(i + offset)},${y(v)}`).join(' ')
  const bridge = forecast.length && values.length ? [values[values.length - 1], ...forecast] : forecast
  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto' }}>
      <line x1={padL} y1={height - pad} x2={width - pad} y2={height - pad} stroke='rgba(255,255,255,0.2)' />
      <text x={4} y={y(max) + 4} fill='#8a8fa3' fontSize='10'>{maxLabel}</text>
      <text x={4} y={height - pad + 4} fill='#8a8fa3' fontSize='10'>0</text>
      {values.length > 0 && <polyline points={line(values, 0)} fill='none' stroke='#85C9CB' strokeWidth='2' />}
      {forecast.length > 0 && <polyline points={line(bridge, values.length - 1)} fill='none' stroke='#ffd166' strokeWidth='2' strokeDasharray='5 4' />}
      {values.map((v, i) => <circle key={`v${i}`} cx={x(i)} cy={y(v)} r='2.5' fill='#85C9CB' />)}
      {forecast.map((v, i) => <circle key={`f${i}`} cx={x(values.length + i)} cy={y(v)} r='2.5' fill='#ffd166' />)}
    </svg>
  )
}

const ForecastScreen = () => {
  const { userInfo } = useSelector((state) => state.userLogin)
  const token = userInfo?.token

  const [params, setParams] = useState({ leadDays: '', coverDays: '', boostPct: '0' })
  const [demo, setDemo] = useState(false)
  const [inboundForm, setInboundForm] = useState({ color: '', quantity: '', expectedAt: '', supplier: '' })
  const [inboundBusy, setInboundBusy] = useState(false)
  const [data, setData] = useState({ rows: [], params: null })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [filters, setFilters] = useState(DEFAULT_FILTERS)
  const [sort, setSort] = useState({ key: null, dir: 'desc' })
  const [page, setPage] = useState(1)

  const [advice, setAdvice] = useState(null)
  const [adviceLoading, setAdviceLoading] = useState(false)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const queryOf = (p = params, useDemo = demo) => ({ leadDays: p.leadDays, coverDays: p.coverDays, boostPct: p.boostPct, demo: useDemo ? 1 : '' })

  const load = useCallback(async (p) => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchForecastOverview(token, p)
      setData(res)
      setParams({ leadDays: String(res.params.leadDays), coverDays: String(res.params.coverDays), boostPct: String(res.params.boostPct) })
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => { load({}) }, [load])

  const counts = useMemo(() => {
    const c = {}
    data.rows.forEach((r) => { c[r.status] = (c[r.status] || 0) + 1 })
    return c
  }, [data.rows])

  const shown = useMemo(() => {
    const kw = filters.keyword.trim().toLowerCase()
    const min = filters.minSuggest === '' ? null : Number(filters.minSuggest)
    const max = filters.maxSuggest === '' ? null : Number(filters.maxSuggest)
    const list = data.rows.filter((r) => {
      if (kw && !r.name.toLowerCase().includes(kw)) return false
      if (filters.status && r.status !== filters.status) return false
      if (filters.trend && r.costTrend.direction !== filters.trend) return false
      if (min !== null && r.suggestedQty < min) return false
      if (max !== null && r.suggestedQty > max) return false
      return true
    })
    if (!sort.key) return list
    const mul = sort.dir === 'asc' ? 1 : -1
    return [...list].sort((a, b) => {
      const x = a[sort.key] ?? Infinity
      const y = b[sort.key] ?? Infinity
      return (typeof x === 'string' ? x.localeCompare(y, 'vi') : x - y) * mul
    })
  }, [data.rows, filters, sort])

  const pageSize = data.demo ? DEMO_PAGE_SIZE : PAGE_SIZE
  const pages = Math.max(Math.ceil(shown.length / pageSize), 1)
  const pageRows = shown.slice((page - 1) * pageSize, page * pageSize)

  const onSort = (key) => {
    setSort((s) => (s.key !== key ? { key, dir: 'desc' } : s.dir === 'desc' ? { key, dir: 'asc' } : { key: null, dir: 'desc' }))
    setPage(1)
  }

  const recalc = (e) => {
    e.preventDefault()
    setAdvice(null)
    load(queryOf())
  }

  const toggleDemo = (checked) => {
    setDemo(checked)
    setAdvice(null)
    setDetail(null)
    load(queryOf(params, checked))
  }

  const saveDefaults = async () => {
    setError('')
    try {
      await updateInventorySettings(token, { leadTimeDays: Number(params.leadDays), coverDays: Number(params.coverDays) })
    } catch (e) {
      setError(e.message)
    }
  }

  const askAdvice = async () => {
    setAdviceLoading(true)
    setAdvice(null)
    try {
      setAdvice(await fetchForecastAdvice(token, queryOf()))
    } catch (e) {
      setError(e.message)
    } finally {
      setAdviceLoading(false)
    }
  }

  const openDetail = async (row) => {
    setDetail({ name: row.name })
    setDetailLoading(true)
    try {
      setDetail(await fetchProductForecast(token, row.productId, queryOf()))
    } catch (e) {
      setError(e.message)
      setDetail(null)
    } finally {
      setDetailLoading(false)
    }
  }

  const refreshDetail = async (productId) => {
    setDetail(await fetchProductForecast(token, productId, queryOf()))
    load(queryOf())
  }

  const submitInbound = async (e) => {
    e.preventDefault()
    setInboundBusy(true)
    setError('')
    try {
      await createInboundOrder(token, {
        productId: detail.productId,
        color: inboundForm.color || (detail.variants.length === 1 ? detail.variants[0].color : ''),
        quantity: Number(inboundForm.quantity),
        expectedAt: inboundForm.expectedAt || undefined,
        supplier: inboundForm.supplier,
      })
      setInboundForm({ color: '', quantity: '', expectedAt: '', supplier: '' })
      await refreshDetail(detail.productId)
    } catch (err) {
      setError(err.message)
    } finally {
      setInboundBusy(false)
    }
  }

  const removeInbound = async (id) => {
    setInboundBusy(true)
    try {
      await cancelInboundOrder(token, id)
      await refreshDetail(detail.productId)
    } catch (err) {
      setError(err.message)
    } finally {
      setInboundBusy(false)
    }
  }

  return (
    <>
      <Meta title='Dự báo nhập hàng' />
      <h2 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 6 }}>
        <i className='fas fa-chart-line me-2' style={{ color: '#85C9CB' }}></i>Dự báo và gợi ý nhập hàng
      </h2>
      <p style={{ color: '#b8bcc8', fontSize: 13, marginBottom: 20 }}>
        Dự báo từ lịch sử đơn hàng của shop, mỗi sản phẩm tự chọn phương pháp có sai số backtest nhỏ nhất (trung bình trượt, làm mịn mũ, Holt, hoặc Croston-SBA khi nhu cầu thưa).
        Đơn bị huỷ hoặc hoàn không được tính. Tuần bị hết hàng được bù lại, hàng đã đặt chưa về được trừ khỏi số cần nhập, và gợi ý được chia theo từng màu.
      </p>
      {data.demo && <Message variant='warning'>Đang xem bằng dữ liệu mẫu trong bộ nhớ, không phải số liệu thật của shop và không ghi vào cơ sở dữ liệu.</Message>}

      {error && <Message variant='danger'>{error}</Message>}

      <div style={cardStyle}>
        <form onSubmit={recalc} style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label style={{ color: '#b8bcc8', fontSize: 12, display: 'block', marginBottom: 3 }}>Thời gian chờ hàng (ngày)</label>
            <input type='number' min='1' max='90' value={params.leadDays} onChange={(e) => setParams({ ...params, leadDays: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={{ color: '#b8bcc8', fontSize: 12, display: 'block', marginBottom: 3 }}>Muốn đủ hàng thêm (ngày)</label>
            <input type='number' min='1' max='180' value={params.coverDays} onChange={(e) => setParams({ ...params, coverDays: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={{ color: '#b8bcc8', fontSize: 12, display: 'block', marginBottom: 3 }} title='Cộng thêm hoặc trừ bớt nhu cầu dự báo cho dịp đặc biệt, ví dụ +30 cho Tết'>Điều chỉnh nhu cầu (%)</label>
            <input type='number' min='-50' max='300' value={params.boostPct} onChange={(e) => setParams({ ...params, boostPct: e.target.value })} style={inputStyle} />
          </div>
          <label style={{ color: '#b8bcc8', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, margin: '0 4px 8px' }}>
            <input type='checkbox' checked={demo} onChange={(e) => toggleDemo(e.target.checked)} />Dùng dữ liệu mẫu
          </label>
          <button type='submit' style={{ background: '#85C9CB', border: 'none', borderRadius: 8, padding: '8px 18px', color: '#0f0f23', fontWeight: 700 }}>Tính lại</button>
          <button type='button' onClick={saveDefaults}
            style={{ background: 'transparent', border: '1px solid rgba(133,201,203,0.4)', borderRadius: 8, padding: '8px 18px', color: '#85C9CB', fontWeight: 700 }}>
            Lưu làm mặc định
          </button>
          <button type='button' onClick={askAdvice} disabled={adviceLoading}
            style={{ background: 'transparent', border: '1px solid #ffd166', borderRadius: 8, padding: '8px 18px', color: '#ffd166', fontWeight: 700, opacity: adviceLoading ? 0.6 : 1 }}>
            <i className='fas fa-robot me-2'></i>{adviceLoading ? 'Đang phân tích...' : 'Nhận xét của AI'}
          </button>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
            {Object.entries(STATUS).map(([k, v]) => (
              <span key={k} style={{ border: `1px solid ${v.color}`, color: v.color, borderRadius: 14, padding: '3px 10px', fontSize: 12 }}>
                {v.label}: {counts[k] || 0}
              </span>
            ))}
          </div>
        </form>
        {data.summary && (
          <div style={{ marginTop: 14, color: '#b8bcc8', fontSize: 13 }}>
            Tổng gợi ý nhập: <b style={{ color: '#ffd166' }}>{data.summary.totalSuggestedQty}</b> máy, vốn ước tính <b style={{ color: '#ffd166' }}>{money(data.summary.totalSuggestedCost)}</b>
            {data.summary.totalOnOrder > 0 && <>, đang về {data.summary.totalOnOrder} máy</>}
          </div>
        )}
        {advice && (
          <div style={{ marginTop: 16, padding: 14, background: '#0f0f23', borderRadius: 10, color: '#e0e0e0', fontSize: 14, whiteSpace: 'pre-line' }}>
            {advice.text}
            <div style={{ color: '#8a8fa3', fontSize: 11, marginTop: 8 }}>
              {advice.source === 'ai' ? 'AI diễn giải từ số liệu thống kê ở bảng dưới' : 'AI chưa phản hồi, nhận xét được dựng trực tiếp từ số liệu'}
            </div>
          </div>
        )}
      </div>

      <div style={cardStyle}>
        <ListFilterBar
          fields={FILTER_FIELDS}
          values={filters}
          defaults={DEFAULT_FILTERS}
          onApply={(v) => { setFilters(v); setPage(1) }}
          pairs={[['minSuggest', 'maxSuggest']]}
        />

        {loading ? <Loader /> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', color: '#e0e0e0', fontSize: 13 }}>
              <thead>
                <tr style={{ background: '#0f0f23', color: '#85C9CB' }}>
                  {COLUMNS.map((c) => {
                    const active = c.key && sort.key === c.key
                    const arrow = active ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : c.key ? ' ⇅' : ''
                    return (
                      <th key={c.label || 'act'} style={{ ...th, cursor: c.key ? 'pointer' : 'default', color: active ? '#ffd166' : undefined }}
                        onClick={c.key ? () => onSort(c.key) : undefined}>
                        {c.label}<span style={{ opacity: active ? 1 : 0.4, fontSize: 11 }}>{arrow}</span>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 && (
                  <tr><td colSpan={10} style={{ ...td, textAlign: 'center', color: '#8a8fa3' }}>Không có sản phẩm phù hợp</td></tr>
                )}
                {pageRows.map((r) => {
                  const st = STATUS[r.status]
                  const tr = TREND[r.costTrend.direction]
                  return (
                    <tr key={r.productId} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                      <td style={td}>
                        {r.name}
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 3 }}>
                          {r.pattern?.intermittent && <span style={badge('#5eb3f6')} title='Bán thưa, dùng phương pháp Croston-SBA'>nhu cầu thưa</span>}
                          {r.correctedWeeks > 0 && <span style={badge('#ffd166')} title='Số bán những tuần hết hàng đã được bù lại'>bù {r.correctedWeeks} tuần hết hàng</span>}
                          {r.variantAlert && <span style={badge('#ff9f6b')} title='Tổng tồn còn nhưng có màu sắp hết'>lệch màu</span>}
                        </div>
                        {r.variants.length > 1 && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                            {r.variants.map((v) => (
                              <span key={v.color} style={badge(v.suggestedQty > 0 ? '#ffd166' : '#4cdb80')} title={`${v.color}: tồn ${v.stock}, điểm đặt hàng ${v.reorderPoint}`}>
                                {v.suggestedQty > 0 ? `${v.color}: nhập ${v.suggestedQty}` : `${v.color}: còn ${v.stock}`}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={td}>{r.stock}</td>
                      <td style={{ ...td, color: r.onOrder > 0 ? '#b794f6' : '#8a8fa3' }}>{r.onOrder || '—'}</td>
                      <td style={td} title={`${r.methodLabel}, độ tin cậy ${r.confidence}`}>{r.weeklyForecast}</td>
                      <td style={td}>{r.daysOfCover === null ? '—' : r.daysOfCover}</td>
                      <td style={td}>{r.reorderPoint}</td>
                      <td style={{ ...td, fontWeight: 700, color: r.suggestedQty > 0 ? '#ffd166' : '#8a8fa3' }}>{r.suggestedQty}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap', color: tr.color }}>
                        <i className={`fas ${tr.icon} me-1`}></i>{tr.label}
                        {r.costTrend.changePerMonthPct !== null && ` (${r.costTrend.changePerMonthPct > 0 ? '+' : ''}${r.costTrend.changePerMonthPct}%/tháng)`}
                      </td>
                      <td style={{ ...td, color: st.color, fontWeight: 700, whiteSpace: 'nowrap' }}>{st.label}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>
                        <button type='button' onClick={() => openDetail(r)} style={{ background: 'none', border: 'none', color: '#85C9CB', padding: 0, marginRight: 12 }}>Chi tiết</button>
                        <Link to={`/admin/imports?productId=${r.productId}${r.suggestedQty > 0 ? `&qty=${r.suggestedQty}` : ''}`} style={{ color: '#ffd166' }}>Nhập hàng</Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <Paginate pages={pages} page={page} onPageChange={setPage} />
      </div>

      <Modal show={Boolean(detail)} onHide={() => setDetail(null)} size='lg' centered>
        <Modal.Header closeButton style={{ background: '#1a1a2e', color: '#fff', borderColor: 'rgba(133,201,203,0.2)' }}>
          <Modal.Title style={{ fontSize: 18 }}>{detail?.name}</Modal.Title>
        </Modal.Header>
        <Modal.Body style={{ background: '#14142a', color: '#e0e0e0' }}>
          {detailLoading || !detail?.history ? <Loader /> : (
            <>
              <div style={{ background: 'rgba(255,209,102,0.08)', border: '1px solid rgba(255,209,102,0.35)', borderRadius: 10, padding: '10px 14px', marginBottom: 16, fontSize: 14 }}>
                <div style={{ fontWeight: 700, color: detail.suggestedQty > 0 ? '#ffd166' : '#4cdb80' }}>
                  {detail.suggestedQty > 0
                    ? `Nên nhập ${detail.suggestedQty} máy${detail.variants.length > 1 ? `: ${detail.variants.filter((v) => v.suggestedQty > 0).map((v) => `${v.color} ${v.suggestedQty}`).join(', ')}` : ''}.`
                    : 'Chưa cần nhập thêm.'}
                </div>
                <div style={{ color: '#b8bcc8', fontSize: 13, marginTop: 4 }}>
                  Mỗi tuần bán khoảng {detail.weeklyForecast} máy. Kho còn {detail.stock} máy{detail.daysOfCover !== null ? `, đủ bán khoảng ${detail.daysOfCover} ngày` : ''}
                  {detail.onOrder > 0 ? `, đang về thêm ${detail.onOrder} máy` : ''}. Đặt hàng xong phải chờ khoảng {data.params?.leadDays} ngày hàng mới về.
                </div>
              </div>

              {detail.variants.length > 0 && (
                <>
                  <h6 style={{ color: '#85C9CB' }}>Từng màu</h6>
                  <table style={{ width: '100%', fontSize: 13, marginBottom: 16 }}>
                    <thead>
                      <tr style={{ color: '#8a8fa3' }}><th>Màu</th><th>Còn trong kho</th><th>Đang về</th><th>Bán mỗi tuần</th><th>Đủ bán (ngày)</th><th>Nên nhập</th><th>Tình trạng</th></tr>
                    </thead>
                    <tbody>
                      {detail.variants.map((v) => {
                        const weekly = (detail.weeklyForecast * v.share) / 100
                        return (
                          <tr key={v.color} style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                            <td style={{ padding: '5px 0' }}>{v.color}</td>
                            <td>{v.stock}</td>
                            <td>{v.onOrder || '—'}</td>
                            <td>{weekly.toFixed(1)}</td>
                            <td>{weekly > 0 ? Math.round((v.stock / weekly) * 7) : '—'}</td>
                            <td style={{ fontWeight: 700, color: v.suggestedQty > 0 ? '#ffd166' : '#8a8fa3' }}>{v.suggestedQty}</td>
                            <td style={{ color: STATUS[v.status].color }}>{STATUS[v.status].label}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </>
              )}

              <h6 style={{ color: '#85C9CB' }}>Số máy bán mỗi tuần ({detail.history.length} tuần gần nhất) và dự báo 4 tuần tới</h6>
              <LineChart values={detail.history.map((h) => h.adjustedQty)} forecast={detail.forecast} />
              <div style={{ fontSize: 12, color: '#8a8fa3', marginBottom: 14 }}>
                Đường liền là số đã bán, đường đứt là dự báo.
                {detail.correctedWeeks > 0 && ` Có ${detail.stockoutWeeks} tuần hết hàng nên số bán những tuần đó đã được cộng bù cho sát nhu cầu thật (số bán ghi nhận ban đầu: ${detail.history.filter((h) => h.stockout).map((h) => h.qty).join(', ')}).`}
                {detail.pattern?.intermittent && ` Sản phẩm này bán thưa, trung bình ${detail.pattern.adi} tuần mới có một lần bán.`}
              </div>

              <h6 style={{ color: '#85C9CB' }}>Hàng đã đặt chưa về</h6>
              {detail.inbound.length === 0 && <div style={{ color: '#8a8fa3', fontSize: 13, marginBottom: 8 }}>Chưa có đơn đặt hàng nào đang mở.</div>}
              {detail.inbound.map((o) => (
                <div key={o._id} style={{ fontSize: 13, display: 'flex', gap: 10, alignItems: 'center', marginBottom: 4 }}>
                  <span>{o.color || 'Mọi màu'}: còn {o.remaining}/{o.quantity} máy{o.expectedAt ? `, dự kiến ${new Date(o.expectedAt).toLocaleDateString('vi-VN')}` : ''}{o.supplier ? `, ${o.supplier}` : ''}</span>
                  {!detail.demo && <button type='button' disabled={inboundBusy} onClick={() => removeInbound(o._id)} style={{ background: 'none', border: 'none', color: '#ff6b6b', padding: 0 }}>Huỷ</button>}
                </div>
              ))}
              {detail.demo ? (
                <div style={{ color: '#8a8fa3', fontSize: 12, marginBottom: 16 }}>Đang xem dữ liệu mẫu nên không ghi nhận đơn đặt hàng.</div>
              ) : (
                <form onSubmit={submitInbound} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', margin: '8px 0 16px' }}>
                  {detail.variants.length > 1 && (
                    <select value={inboundForm.color} onChange={(e) => setInboundForm({ ...inboundForm, color: e.target.value })} style={{ ...inputStyle, width: 130 }} required>
                      <option value=''>Chọn màu</option>
                      {detail.variants.map((v) => <option key={v.color} value={v.color}>{v.color}</option>)}
                    </select>
                  )}
                  <input type='number' min='1' placeholder='Số lượng' value={inboundForm.quantity} onChange={(e) => setInboundForm({ ...inboundForm, quantity: e.target.value })} style={{ ...inputStyle, width: 100 }} required />
                  <input type='date' title='Ngày dự kiến hàng về' value={inboundForm.expectedAt} onChange={(e) => setInboundForm({ ...inboundForm, expectedAt: e.target.value })} style={{ ...inputStyle, width: 150 }} />
                  <input type='text' placeholder='Nhà cung cấp' value={inboundForm.supplier} onChange={(e) => setInboundForm({ ...inboundForm, supplier: e.target.value })} style={{ ...inputStyle, width: 150 }} />
                  <button type='submit' disabled={inboundBusy} style={{ background: '#b794f6', border: 'none', borderRadius: 8, padding: '7px 14px', color: '#0f0f23', fontWeight: 700 }}>Ghi nhận đã đặt</button>
                </form>
              )}

              <details style={{ marginBottom: 16 }}>
                <summary style={{ color: '#85C9CB', cursor: 'pointer', fontWeight: 600 }}>Xem cách tính</summary>
                <div style={{ fontSize: 13, color: '#b8bcc8', marginTop: 8 }}>
                  {detail.rmse !== null && (
                    <p>Dự báo thường lệch khoảng {detail.rmse} máy mỗi tuần so với thực tế, nên hệ thống giữ thêm {detail.safetyStock} máy dự phòng (gọi là tồn an toàn) để không bị hết hàng khi bán nhanh hơn dự báo.</p>
                  )}
                  <p>Khi tồn kho xuống dưới {detail.reorderPoint} máy (điểm đặt hàng) thì nên đặt thêm, vì lúc đó chỉ đủ bán trong thời gian chờ hàng về cộng phần dự phòng.</p>
                  {detail.variants.length > 1 && (
                    <p>Số lượng chia theo màu dựa trên tỷ lệ bán gần đây: {detail.variants.map((v) => `${v.color} ${v.share}%`).join(', ')}. Điểm đặt hàng từng màu: {detail.variants.map((v) => `${v.color} ${v.reorderPoint}`).join(', ')}.</p>
                  )}
                  <p style={{ marginBottom: 6 }}>Hệ thống thử nhiều cách dự báo trên số bán cũ rồi chọn cách ít lệch nhất. Con số bên phải là độ lệch trung bình (máy/tuần), càng nhỏ càng chính xác.</p>
                  <table style={{ width: '100%', fontSize: 13 }}>
                    <tbody>
                      {detail.candidates.map((c) => (
                        <tr key={c.id} style={{ color: c.id === detail.method ? '#ffd166' : undefined, fontWeight: c.id === detail.method ? 700 : 400 }}>
                          <td style={{ padding: '4px 0' }}>{c.label}{c.id === detail.method ? ' (được chọn)' : ''}</td>
                          <td style={{ textAlign: 'right' }}>{c.mae === null ? 'chưa đủ dữ liệu' : c.mae}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>

              <h6 style={{ color: '#85C9CB' }}>Giá nhập</h6>
              {detail.costPoints.length === 0 ? (
                <div style={{ color: '#8a8fa3', fontSize: 13 }}>Chưa có phiếu nhập cho sản phẩm này.</div>
              ) : (
                <>
                  <LineChart values={detail.costPoints.map((p) => p.price)} forecast={detail.costTrend.nextMonthEstimate ? [detail.costTrend.nextMonthEstimate] : []} />
                  <div style={{ fontSize: 13 }}>
                    Lần nhập gần nhất {money(detail.costTrend.lastPrice)}
                    {detail.costTrend.changePerMonthPct !== null && <>, giá {TREND[detail.costTrend.direction].label.toLowerCase()} khoảng {detail.costTrend.changePerMonthPct > 0 ? '+' : ''}{detail.costTrend.changePerMonthPct}% mỗi tháng</>}
                    {detail.costTrend.nextMonthEstimate !== null && <>. Ước tính tháng tới khoảng {money(detail.costTrend.nextMonthEstimate)}, tính từ {detail.costTrend.points} lần nhập gần đây</>}
                  </div>
                </>
              )}

              <h6 style={{ color: '#85C9CB', marginTop: 16 }}>Giá thị trường (nguồn ngoài)</h6>
              {detail.marketPoints.length === 0 ? (
                <div style={{ color: '#8a8fa3', fontSize: 13 }}>
                  Chưa có dữ liệu. Thêm file backend/data/market_prices.csv (cột product,date,price) để đưa giá thị trường vào.
                </div>
              ) : (
                <>
                  <LineChart values={detail.marketPoints.map((p) => p.price)} forecast={detail.marketTrend.nextMonthEstimate ? [detail.marketTrend.nextMonthEstimate] : []} />
                  <div style={{ fontSize: 13 }}>
                    Giá gần nhất {money(detail.marketTrend.lastPrice)}
                    {detail.marketTrend.changePerMonthPct !== null && <>, xu hướng {detail.marketTrend.changePerMonthPct > 0 ? '+' : ''}{detail.marketTrend.changePerMonthPct}%/tháng</>}
                  </div>
                </>
              )}
            </>
          )}
        </Modal.Body>
      </Modal>
    </>
  )
}

export default ForecastScreen
