import React, { useEffect, useState } from 'react'
import Loader from './Loader'
import Message from './Message'
import { fetchVatSummary } from '../actions/eInvoiceActions'

const box = { background: '#1a1a2e', border: '1px solid rgba(51,255,204,0.15)', borderRadius: 16, padding: 20, marginBottom: 24 }
const money = (n) => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`
const PERIODS = [[1, '1 tháng'], [3, '3 tháng'], [6, '6 tháng'], [12, '12 tháng']]

const Stat = ({ label, value, color = '#eef0f7' }) => (
  <div style={{ flex: '1 1 160px' }}>
    <div style={{ color: '#8a8fa3', fontSize: 12 }}>{label}</div>
    <div style={{ color, fontSize: 20, fontWeight: 700 }}>{value}</div>
  </div>
)

const VatSummaryCard = ({ token }) => {
  const [months, setMonths] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchVatSummary(token, months)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [token, months])

  return (
    <div style={box}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <h5 style={{ color: '#33FFCC', margin: 0 }}>Doanh thu và thuế GTGT</h5>
        <select value={months} onChange={(e) => setMonths(Number(e.target.value))} style={{ background: '#0f0f23', color: '#eef0f7', border: '1px solid rgba(51,255,204,0.35)', borderRadius: 8, padding: '5px 10px' }}>
          {PERIODS.map(([v, l]) => <option key={v} value={v}>{l} gần đây</option>)}
        </select>
      </div>
      {error && <Message variant='danger'>{error}</Message>}
      {loading && <Loader />}
      {!loading && data && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 14 }}>
            <Stat label='Doanh thu (đã gồm thuế)' value={money(data.gross)} />
            <Stat label='Doanh thu chưa thuế' value={money(data.net)} color='#4cdb80' />
            <Stat label='Thuế GTGT' value={money(data.vat)} color='#ffd166' />
            <Stat label='Đơn đã giao' value={data.orderCount} />
          </div>
          {data.byRate.length > 0 && (
            <table style={{ width: '100%', fontSize: 13 }}>
              <thead>
                <tr style={{ color: '#8a8fa3', textAlign: 'left' }}><th>Thuế suất</th><th>Số đơn</th><th>Doanh thu</th><th>Chưa thuế</th><th>Thuế GTGT</th></tr>
              </thead>
              <tbody>
                {data.byRate.map((r) => (
                  <tr key={r.ratePct} style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                    <td style={{ padding: '6px 0' }}>{data.mode === 'none' ? 'Không tách thuế' : `${r.ratePct}%`}</td>
                    <td>{r.orderCount}</td><td>{money(r.gross)}</td><td>{money(r.net)}</td><td>{money(r.vat)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div style={{ color: '#8a8fa3', fontSize: 12, marginTop: 10 }}>
            Tính trên các đơn đã giao thành công, mỗi đơn theo mức thuế tại ngày giao hàng trong bảng thuế đang cấu hình. Đây là số ước tính từ giá bán đã gồm thuế, để tham khảo, không thay thế tờ khai của kế toán.
          </div>
        </>
      )}
    </div>
  )
}

export default VatSummaryCard
