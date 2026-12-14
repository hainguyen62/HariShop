import React, { useEffect, useState } from 'react'
import Loader from './Loader'
import Message from './Message'
import { fetchVatSummary, downloadVatReport } from '../actions/eInvoiceActions'

const box = { background: '#1a1a2e', border: '1px solid rgba(133,201,203,0.15)', borderRadius: 16, padding: 20, marginBottom: 20 }
const money = (n) => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`

const Stat = ({ label, value, color = '#eef0f7', hint }) => (
  <div style={{ flex: '1 1 170px' }}>
    <div style={{ color: '#8a8fa3', fontSize: 12 }}>{label}</div>
    <div style={{ color, fontSize: 20, fontWeight: 700 }}>{value}</div>
    {hint && <div style={{ color: '#6b7085', fontSize: 12 }}>{hint}</div>}
  </div>
)

// Nhãn thuế kèm mức thuế suất đang áp dụng trong kỳ, ví dụ Thuế GTGT (8%) hoặc Thuế GTGT (8% và 10%)
const vatLabel = (data) => {
  if (data.mode === 'none') return 'Thuế GTGT (không tách)'
  const rates = data.byRate.map((r) => `${r.ratePct}%`)
  return rates.length ? `Thuế GTGT (${rates.join(' và ')})` : 'Thuế GTGT'
}

// params là bộ lọc kỳ của trang thống kê doanh thu (period, month, year, quarter, startDate, endDate)
const VatSummaryCard = ({ token, params }) => {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const key = JSON.stringify(params)

  const exportReport = async (format = 'xlsx') => {
    setExporting(true)
    setError('')
    try {
      await downloadVatReport(token, params, data?.label, format)
    } catch (e) {
      setError(e.message)
    } finally {
      setExporting(false)
    }
  }

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchVatSummary(token, params)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, key])

  return (
    <div style={box}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
        <h5 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 4 }}>Thuế GTGT trên doanh thu{data ? ` — ${data.label}` : ''}</h5>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type='button' className='btn btn-sm btn-outline-info' disabled={exporting || loading} onClick={() => exportReport('xlsx')}>
          <i className='fas fa-file-excel me-2'></i>{exporting ? 'Đang xuất...' : 'Xuất Excel'}
        </button>
          <button type='button' className='btn btn-sm btn-outline-info' disabled={exporting || loading} onClick={() => exportReport('pdf')}>
            <i className='fas fa-file-pdf me-2'></i>{exporting ? 'Đang xuất...' : 'Xuất PDF'}
          </button>
        </div>
      </div>
      <div style={{ color: '#8a8fa3', fontSize: 12, marginBottom: 14 }}>
        Doanh thu thuần là đơn giao thành công trừ tiền đã hoàn cho khách qua đổi trả. Thuế tính từ giá bán đã gồm thuế, mỗi đơn theo mức thuế tại ngày giao hàng trong bảng thuế ở trang Hóa Đơn Điện Tử.
      </div>
      {error && <Message variant='danger'>{error}</Message>}
      {loading && <Loader />}
      {!loading && data && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 14 }}>
            <Stat label='Doanh thu thuần (đã gồm thuế)' value={money(data.netRevenue)} hint={data.refunded > 0 ? `${money(data.gross)} trừ hoàn ${money(data.refunded)}` : undefined} />
            <Stat label='Doanh thu chưa thuế' value={money(data.net)} color='#4cdb80' />
            <Stat label={vatLabel(data)} value={money(data.vat)} color='#ffd166' />
          </div>
          {data.byRate.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', fontSize: 13, color: '#e0e0e0' }}>
                <thead>
                  <tr style={{ color: '#8a8fa3', textAlign: 'left' }}><th>Thuế suất</th><th>Số đơn</th><th>Doanh thu</th><th>Đã hoàn</th><th>Chưa thuế</th><th>Thuế GTGT</th></tr>
                </thead>
                <tbody>
                  {data.byRate.map((r) => (
                    <tr key={r.ratePct} style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                      <td style={{ padding: '6px 0' }}>{data.mode === 'none' ? 'Không tách thuế' : `${r.ratePct}%`}</td>
                      <td>{r.orderCount}</td><td>{money(r.gross)}</td><td>{money(r.refunded)}</td><td>{money(r.net)}</td><td>{money(r.vat)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div style={{ color: '#6b7085', fontSize: 12, marginTop: 10 }}>Số ước tính để tham khảo, không thay thế tờ khai của kế toán.</div>
        </>
      )}
    </div>
  )
}

export default VatSummaryCard
