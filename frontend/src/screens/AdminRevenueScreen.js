import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'
import Meta from '../components/Meta'
import Message from '../components/Message'
import Loader from '../components/Loader'
import RevenueBarChart from '../components/RevenueBarChart'
import RevenueLineChart from '../components/RevenueLineChart'
import { getRevenueAnalytics, exportOrdersToExcel, exportRevenueToPdf } from '../actions/orderAdminActions'
import { exportImportsExcel } from '../actions/importActions'
import BackButton from '../components/BackButton'
import VatSummaryCard from '../components/VatSummaryCard'

const cardStyle = {
  background: '#1a1a2e',
  border: '1px solid rgba(133,201,203,0.15)',
  borderRadius: '16px',
  padding: '20px',
}

const statCardStyle = {
  ...cardStyle,
  padding: '18px 20px',
  flex: '1 1 200px',
  minWidth: '200px',
}

const inputStyle = {
  background: '#0f0f23',
  color: '#eef0f7',
  border: '1px solid rgba(133,201,203,0.35)',
  borderRadius: 8,
  padding: '8px 12px',
  fontSize: 13,
}

const now = new Date()
const MONTH_NAMES = Array.from({ length: 12 }, (_, i) => i + 1)
const YEAR_OPTIONS = Array.from({ length: 5 }, (_, i) => now.getFullYear() - i)

const AdminRevenueScreen = () => {
  const dispatch = useDispatch()

  const [period, setPeriod] = useState('month')
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [year, setYear] = useState(now.getFullYear())
  const [quarter, setQuarter] = useState(Math.floor(now.getMonth() / 3) + 1)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')

  const revenueAnalytics = useSelector((state) => state.revenueAnalytics)
  const { loading, error, data } = revenueAnalytics

  // MỚI: state loading riêng cho 2 nút export (không dùng chung loading của revenueAnalytics)
  const [exportingExcel, setExportingExcel] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [exportingImports, setExportingImports] = useState(false)
  const { userInfo } = useSelector((state) => state.userLogin)

  const vatParams = { period }
  if (period === 'month') { vatParams.month = month; vatParams.year = year }
  else if (period === 'quarter') { vatParams.quarter = quarter; vatParams.year = year }
  else if (period === 'year') { vatParams.year = year }
  else if (period === 'custom') { vatParams.startDate = startDate; vatParams.endDate = endDate }
  const vatReady = period !== 'custom' || (startDate && endDate)

  const fetchData = () => {
    const params = { period }
    if (period === 'month') { params.month = month; params.year = year }
    else if (period === 'quarter') { params.quarter = quarter; params.year = year }
    else if (period === 'year') { params.year = year }
    else if (period === 'custom') {
      if (!startDate || !endDate) return
      params.startDate = startDate
      params.endDate = endDate
    }
    dispatch(getRevenueAnalytics(params))
  }

  // MỚI: quy đổi bộ lọc hiện tại (tháng/quý/năm/tùy chọn) thành 1 khoảng
  // ngày cụ thể — dùng cho export Excel (backend chỉ nhận startDate/endDate).
  const getEffectiveDateRange = () => {
    if (period === 'custom') return { startDate, endDate }

    const pad = (n) => String(n).padStart(2, '0')
    const toStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

    if (period === 'year') {
      return { startDate: `${year}-01-01`, endDate: `${year}-12-31` }
    }
    if (period === 'quarter') {
      const startMonth = (quarter - 1) * 3
      const start = new Date(year, startMonth, 1)
      const end = new Date(year, startMonth + 3, 0)
      return { startDate: toStr(start), endDate: toStr(end) }
    }
    // 'month'
    const start = new Date(year, month - 1, 1)
    const end = new Date(year, month, 0)
    return { startDate: toStr(start), endDate: toStr(end) }
  }

  const handleExportExcel = async () => {
    const range = getEffectiveDateRange()
    if (!range.startDate || !range.endDate) return
    setExportingExcel(true)
    try {
      await dispatch(exportOrdersToExcel(range))
    } catch (e) {
      alert('Xuất Excel thất bại: ' + (e?.message || 'Lỗi không xác định'))
    } finally {
      setExportingExcel(false)
    }
  }

  const handleExportImports = async () => {
    const range = getEffectiveDateRange()
    if (!range.startDate || !range.endDate) return
    setExportingImports(true)
    try {
      await exportImportsExcel(userInfo.token, range)
    } catch (e) {
      alert('Xuất báo cáo nhập hàng thất bại: ' + (e?.message || 'Lỗi không xác định'))
    } finally {
      setExportingImports(false)
    }
  }

  const handleExportPdf = async () => {
    const params = { period }
    if (period === 'month') { params.month = month; params.year = year }
    else if (period === 'quarter') { params.quarter = quarter; params.year = year }
    else if (period === 'year') { params.year = year }
    else if (period === 'custom') {
      if (!startDate || !endDate) return
      params.startDate = startDate
      params.endDate = endDate
    }
    setExportingPdf(true)
    try {
      await dispatch(exportRevenueToPdf(params))
    } catch (e) {
      alert('Xuất PDF thất bại: ' + (e?.message || 'Lỗi không xác định'))
    } finally {
      setExportingPdf(false)
    }
  }

  useEffect(() => {
    fetchData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, month, year, quarter, startDate, endDate])

  const stats = data?.stats || {}
  const comparison = data?.comparison || {}
  const topProducts = Array.isArray(data?.topProducts) ? data.topProducts : []
  const dailyRevenue = Array.isArray(data?.dailyRevenue) ? data.dailyRevenue : []

  const profit = data?.profit || { revenue: 0, importCost: 0, profit: 0, margin: null, monthly: [] }
  const fmtMoney = (n) => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`

  const currentTotal = comparison.current?.total || 0
  const previousTotal = comparison.previous?.total || 0
  const diff = currentTotal - previousTotal
  const diffPct = previousTotal > 0 ? Math.round((diff / previousTotal) * 1000) / 10 : (currentTotal > 0 ? 100 : 0)
  const maxCompare = Math.max(currentTotal, previousTotal, 1)

  return (
    <>
      <Meta title='Thống kê doanh thu | Admin' />
      <BackButton fallback='/admin/productlist' />

      <h1 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 20 }}>
        <i className='fas fa-chart-line me-2' style={{ color: '#85C9CB' }}></i>
        Thống Kê Doanh Thu
      </h1>

      {/* ── Bộ lọc thời gian ── */}
      <div style={{ ...cardStyle, marginBottom: 20, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div>
          <div style={{ fontSize: 11, color: '#aaa', marginBottom: 4 }}>Xem theo</div>
          <select value={period} onChange={(e) => setPeriod(e.target.value)} style={inputStyle}>
            <option value='month'>Tháng</option>
            <option value='quarter'>Quý</option>
            <option value='year'>Năm</option>
            <option value='custom'>Tùy chọn khoảng ngày</option>
          </select>
        </div>

        {period === 'month' && (
          <>
            <div>
              <div style={{ fontSize: 11, color: '#aaa', marginBottom: 4 }}>Tháng</div>
              <select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={inputStyle}>
                {MONTH_NAMES.map((m) => <option key={m} value={m}>Tháng {m}</option>)}
              </select>
            </div>
            <div>
              <div style={{ fontSize: 11, color: '#aaa', marginBottom: 4 }}>Năm</div>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={inputStyle}>
                {YEAR_OPTIONS.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
          </>
        )}

        {period === 'quarter' && (
          <>
            <div>
              <div style={{ fontSize: 11, color: '#aaa', marginBottom: 4 }}>Quý</div>
              <select value={quarter} onChange={(e) => setQuarter(Number(e.target.value))} style={inputStyle}>
                {[1, 2, 3, 4].map((q) => <option key={q} value={q}>Quý {q}</option>)}
              </select>
            </div>
            <div>
              <div style={{ fontSize: 11, color: '#aaa', marginBottom: 4 }}>Năm</div>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={inputStyle}>
                {YEAR_OPTIONS.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
          </>
        )}

        {period === 'year' && (
          <div>
            <div style={{ fontSize: 11, color: '#aaa', marginBottom: 4 }}>Năm</div>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={inputStyle}>
              {YEAR_OPTIONS.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        )}

        {period === 'custom' && (
          <>
            <div>
              <div style={{ fontSize: 11, color: '#aaa', marginBottom: 4 }}>Từ ngày</div>
              <input type='date' value={startDate} onChange={(e) => setStartDate(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <div style={{ fontSize: 11, color: '#aaa', marginBottom: 4 }}>Đến ngày</div>
              <input type='date' value={endDate} onChange={(e) => setEndDate(e.target.value)} style={inputStyle} />
            </div>
          </>
        )}

        <button
          onClick={fetchData}
          style={{
            background: '#85C9CB', border: 'none', borderRadius: 8,
            padding: '9px 20px', color: '#0f0f23', fontWeight: 700,
            fontSize: 13, cursor: 'pointer', height: 'fit-content',
          }}
        >
          <i className='fas fa-sync-alt me-2'></i>Xem thống kê
        </button>

        {/* MỚI: Export báo cáo — Excel (danh sách đơn hàng) / PDF (báo cáo doanh thu) */}
        <button
          onClick={handleExportExcel}
          disabled={exportingExcel}
          style={{
            background: 'transparent', border: '1px solid #4cdb80', borderRadius: 8,
            padding: '9px 18px', color: '#4cdb80', fontWeight: 700,
            fontSize: 13, cursor: exportingExcel ? 'wait' : 'pointer', height: 'fit-content',
            opacity: exportingExcel ? 0.6 : 1,
          }}
        >
          <i className='fas fa-file-excel me-2'></i>
          {exportingExcel ? 'Đang xuất...' : 'Xuất Excel'}
        </button>

        <button
          onClick={handleExportPdf}
          disabled={exportingPdf}
          style={{
            background: 'transparent', border: '1px solid #ff6b6b', borderRadius: 8,
            padding: '9px 18px', color: '#ff6b6b', fontWeight: 700,
            fontSize: 13, cursor: exportingPdf ? 'wait' : 'pointer', height: 'fit-content',
            opacity: exportingPdf ? 0.6 : 1,
          }}
        >
          <i className='fas fa-file-pdf me-2'></i>
          {exportingPdf ? 'Đang xuất...' : 'Xuất PDF'}
        </button>

        <button
          onClick={handleExportImports}
          disabled={exportingImports}
          style={{
            background: 'transparent', border: '1px solid #ffd166', borderRadius: 8,
            padding: '9px 18px', color: '#ffd166', fontWeight: 700,
            fontSize: 13, cursor: exportingImports ? 'wait' : 'pointer', height: 'fit-content',
            opacity: exportingImports ? 0.6 : 1,
          }}
        >
          <i className='fas fa-dolly me-2'></i>
          {exportingImports ? 'Đang xuất...' : 'Xuất báo cáo nhập hàng'}
        </button>
      </div>

      {loading && <Loader />}
      {error && <Message variant='danger'>{error}</Message>}

      {data && (
        <>
          {/* ── Thẻ thống kê nhanh ── */}
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 20 }}>
            <div style={statCardStyle}>
              <div style={{ color: '#b8bcc8', fontSize: 13 }}>Tổng doanh thu</div>
              <div style={{ color: '#85C9CB', fontSize: 24, fontWeight: 800, marginTop: 4 }}>
                {stats.totalRevenue?.toLocaleString('vi-VN') || 0}đ
              </div>
              <div style={{ color: '#6b7085', fontSize: 12, marginTop: 2 }}>{data.label}</div>
            </div>

            {stats.totalRefunded > 0 && (
              <div style={statCardStyle}>
                <div style={{ color: '#b8bcc8', fontSize: 13 }}>Đã hoàn cho khách (đổi trả)</div>
                <div style={{ color: '#ffd166', fontSize: 24, fontWeight: 800, marginTop: 4 }}>
                  -{stats.totalRefunded.toLocaleString('vi-VN')}đ
                </div>
                <div style={{ color: '#6b7085', fontSize: 12, marginTop: 2 }}>
                  {stats.refundCount} yêu cầu · doanh thu thuần {stats.netRevenue?.toLocaleString('vi-VN') || 0}đ
                </div>
              </div>
            )}

            <div style={statCardStyle}>
              <div style={{ color: '#b8bcc8', fontSize: 13 }}>Số đơn thành công</div>
              <div style={{ color: '#4cdb80', fontSize: 24, fontWeight: 800, marginTop: 4 }}>
                {stats.successOrders || 0} <span style={{ fontSize: 14, color: '#6b7085' }}>/ {stats.totalOrders || 0} đơn</span>
              </div>
            </div>

            <div style={statCardStyle}>
              <div style={{ color: '#b8bcc8', fontSize: 13 }}>Tỷ lệ giao thành công</div>
              <div style={{ color: '#4cdb80', fontSize: 24, fontWeight: 800, marginTop: 4 }}>
                {stats.successRate || 0}%
              </div>
            </div>

            <div style={statCardStyle}>
              <div style={{ color: '#b8bcc8', fontSize: 13 }}>Tỷ lệ hủy đơn</div>
              <div style={{ color: '#ff6b6b', fontSize: 24, fontWeight: 800, marginTop: 4 }}>
                {stats.cancelRate || 0}%
              </div>
            </div>
          </div>

          {vatReady && <VatSummaryCard token={userInfo.token} params={vatParams} />}

          {/* ── Lợi nhuận = doanh thu − chi phí nhập hàng ── */}
          <div style={{ ...cardStyle, marginBottom: 20 }}>
            <h5 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 6 }}>
              Lợi nhuận — {data.label}
            </h5>
            <div style={{ color: '#8a8fa3', fontSize: 12, marginBottom: 14 }}>
              Doanh thu thuần (đơn giao thành công trừ tiền đã hoàn cho khách) trừ chi phí nhập hàng và chi phí vận chuyển (cước trả hãng, phí thu hộ COD, ước tính theo phí lúc đặt) trong cùng kỳ. <Link to='/admin/imports' style={{ color: '#85C9CB' }}>Quản lý nhập hàng</Link>
            </div>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
              <div style={statCardStyle}>
                <div style={{ color: '#b8bcc8', fontSize: 13 }}>Doanh thu thuần</div>
                <div style={{ color: '#85C9CB', fontSize: 22, fontWeight: 800, marginTop: 4 }}>{fmtMoney(profit.netRevenue ?? profit.revenue)}</div>
                {profit.refunded > 0 && (
                  <div style={{ color: '#6b7085', fontSize: 12, marginTop: 2 }}>{fmtMoney(profit.revenue)} trừ hoàn {fmtMoney(profit.refunded)}</div>
                )}
              </div>
              <div style={statCardStyle}>
                <div style={{ color: '#b8bcc8', fontSize: 13 }}>Chi phí nhập hàng</div>
                <div style={{ color: '#ffd166', fontSize: 22, fontWeight: 800, marginTop: 4 }}>− {fmtMoney(profit.importCost)}</div>
              </div>
              <div style={statCardStyle}>
                <div style={{ color: '#b8bcc8', fontSize: 13 }}>Chi phí vận chuyển</div>
                <div style={{ color: '#ffd166', fontSize: 22, fontWeight: 800, marginTop: 4 }}>− {fmtMoney(profit.shippingCost || 0)}</div>
              </div>
              <div style={statCardStyle}>
                <div style={{ color: '#b8bcc8', fontSize: 13 }}>Lợi nhuận</div>
                <div style={{ color: profit.profit >= 0 ? '#4cdb80' : '#ff6b6b', fontSize: 22, fontWeight: 800, marginTop: 4 }}>{fmtMoney(profit.profit)}</div>
              </div>
              <div style={statCardStyle}>
                <div style={{ color: '#b8bcc8', fontSize: 13 }}>Biên lợi nhuận</div>
                <div style={{ color: profit.margin !== null && profit.margin < 0 ? '#ff6b6b' : '#eef0f7', fontSize: 22, fontWeight: 800, marginTop: 4 }}>
                  {profit.margin === null ? '—' : `${profit.margin}%`}
                </div>
              </div>
            </div>

            {profit.monthly.length > 0 && (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e0e0e0' }}>
                  <thead>
                    <tr style={{ background: '#0f0f23', color: '#85C9CB' }}>
                      {['Tháng', 'Doanh thu thuần', 'Chi phí nhập', 'Vận chuyển', 'Lợi nhuận', 'Biên'].map((h, i) => (
                        <th key={h} style={{ padding: '10px 8px', textAlign: i === 0 ? 'left' : 'right' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {profit.monthly.map((m) => (
                      <tr key={m.key} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                        <td style={{ padding: '10px 8px' }}>{m.label}</td>
                        <td style={{ padding: '10px 8px', textAlign: 'right' }}>{fmtMoney(m.netRevenue ?? m.revenue)}</td>
                        <td style={{ padding: '10px 8px', textAlign: 'right' }}>{fmtMoney(m.importCost)}</td>
                        <td style={{ padding: '10px 8px', textAlign: 'right' }}>{fmtMoney(m.shippingCost || 0)}</td>
                        <td style={{ padding: '10px 8px', textAlign: 'right', color: m.profit >= 0 ? '#4cdb80' : '#ff6b6b', fontWeight: 700 }}>{fmtMoney(m.profit)}</td>
                        <td style={{ padding: '10px 8px', textAlign: 'right' }}>{m.margin === null ? '—' : `${m.margin}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div style={{ ...cardStyle, marginBottom: 20 }}>
            <h5 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 16 }}>
              Biến động doanh thu theo {data.trend?.granularity === 'month' ? 'tháng' : 'ngày'} — {data.label}
            </h5>
            <RevenueLineChart points={data.trend?.points || []} unit={data.trend?.granularity === 'month' ? 'tháng' : 'ngày'} />
          </div>

          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 20 }}>
            {/* ── Biểu đồ cột doanh thu theo ngày ── */}
            <div style={{ ...cardStyle, flex: '2 1 480px' }}>
              <h5 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 16 }}>
                Doanh thu theo ngày — {data.label}
              </h5>
              <RevenueBarChart data={dailyRevenue} />
            </div>

            {/* ── So sánh kỳ này vs kỳ trước ── */}
            <div style={{ ...cardStyle, flex: '1 1 280px' }}>
              <h5 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 16 }}>
                So sánh với kỳ trước
              </h5>

              <div style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#b8bcc8', marginBottom: 4 }}>
                  <span>{comparison.current?.label}</span>
                  <span style={{ color: '#85C9CB', fontWeight: 700 }}>{currentTotal.toLocaleString('vi-VN')}đ</span>
                </div>
                <div style={{ background: '#0f0f23', borderRadius: 6, height: 10, overflow: 'hidden' }}>
                  <div style={{
                    width: `${(currentTotal / maxCompare) * 100}%`, height: '100%',
                    background: 'linear-gradient(90deg, #85C9CB, #53B3B6)',
                  }} />
                </div>
              </div>

              <div style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#b8bcc8', marginBottom: 4 }}>
                  <span>{comparison.previous?.label}</span>
                  <span style={{ color: '#8a8fa3', fontWeight: 700 }}>{previousTotal.toLocaleString('vi-VN')}đ</span>
                </div>
                <div style={{ background: '#0f0f23', borderRadius: 6, height: 10, overflow: 'hidden' }}>
                  <div style={{
                    width: `${(previousTotal / maxCompare) * 100}%`, height: '100%',
                    background: '#3a3a55',
                  }} />
                </div>
              </div>

              <div style={{
                marginTop: 16, padding: '10px 14px', borderRadius: 8,
                background: diff >= 0 ? 'rgba(76,219,128,0.1)' : 'rgba(255,107,107,0.1)',
                border: `1px solid ${diff >= 0 ? '#4cdb80' : '#ff6b6b'}`,
                textAlign: 'center',
              }}>
                <span style={{ color: diff >= 0 ? '#4cdb80' : '#ff6b6b', fontWeight: 700, fontSize: 15 }}>
                  <i className={`fas fa-arrow-${diff >= 0 ? 'up' : 'down'} me-2`}></i>
                  {diff >= 0 ? '+' : ''}{diffPct}%
                </span>
                <span style={{ color: '#b8bcc8', fontSize: 12, marginLeft: 6 }}>so với kỳ trước</span>
              </div>
            </div>
          </div>

          {/* ── Top 5 sản phẩm bán chạy ── */}
          <div style={cardStyle}>
            <h5 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 16 }}>
              Top 5 Sản Phẩm Bán Chạy Nhất
            </h5>

            {topProducts.length === 0 ? (
              <div style={{ color: '#6b7085', fontSize: 14 }}>Chưa có dữ liệu trong khoảng thời gian này</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {topProducts.map((p, i) => (
                  <div key={p.productId || p.name} style={{
                    display: 'flex', alignItems: 'center', gap: 14,
                    background: 'rgba(255,255,255,0.03)', borderRadius: 10, padding: '10px 14px',
                  }}>
                    <div style={{
                      width: 28, height: 28, borderRadius: '50%',
                      background: i === 0 ? '#ffd166' : i === 1 ? '#c0c0c0' : i === 2 ? '#cd7f32' : '#3a3a55',
                      color: '#0f0f23', fontWeight: 800, fontSize: 13,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                    }}>
                      {i + 1}
                    </div>
                    {p.image && (
                      <img src={p.image} alt={p.name} style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }} />
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ color: '#ffffff', fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {p.name}
                      </div>
                      <div style={{ color: '#6b7085', fontSize: 12 }}>Đã bán: {p.qty} sản phẩm</div>
                    </div>
                    <div style={{ color: '#85C9CB', fontWeight: 700, fontSize: 15, whiteSpace: 'nowrap' }}>
                      {p.revenue.toLocaleString('vi-VN')}đ
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </>
  )
}

export default AdminRevenueScreen