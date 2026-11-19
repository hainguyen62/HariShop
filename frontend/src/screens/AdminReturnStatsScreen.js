import React, { useEffect, useState, useCallback } from 'react'
import axios from 'axios'
import { Link } from 'react-router-dom'
import { useSelector } from 'react-redux'
import Loader from '../components/Loader'
import Message from '../components/Message'
import {
  STATUS_LABELS, KIND_LABELS, REASON_LABELS, GROUP_LABELS, OUTCOME_LABELS, money, dateInput,
} from '../utils/returnLabels'

const card = { background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 14, padding: 16 }
const input = { background: '#0f0f23', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 8, padding: '6px 10px', color: '#fff', fontSize: 14, outline: 'none' }
const th = { padding: '6px 8px', color: '#33FFCC', textAlign: 'left', fontSize: 13, borderBottom: '1px solid rgba(255,255,255,0.12)' }
const td = { padding: '6px 8px', color: '#d0d3dd', fontSize: 13, borderBottom: '1px solid rgba(255,255,255,0.06)' }

const Bars = ({ title, rows, labels }) => {
  const max = Math.max(1, ...rows.map((r) => r.count))
  return (
    <div style={card}>
      <div style={{ color: '#33FFCC', fontWeight: 600, marginBottom: 10 }}>{title}</div>
      {rows.length === 0 && <div style={{ color: '#8a8fa3', fontSize: 13 }}>Chưa có dữ liệu</div>}
      {rows.map((r) => (
        <div key={r.key || 'none'} style={{ marginBottom: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#d0d3dd', fontSize: 13 }}>
            <span>{labels[r.key] || r.key || 'Chưa xác định'}</span><b>{r.count}</b>
          </div>
          <div style={{ height: 6, borderRadius: 4, background: 'rgba(255,255,255,0.08)' }}>
            <div style={{ height: 6, borderRadius: 4, width: `${(r.count / max) * 100}%`, background: '#33FFCC' }} />
          </div>
        </div>
      ))}
    </div>
  )
}

const Tile = ({ label, value, sub, color = '#33FFCC' }) => (
  <div style={{ ...card, flex: '1 1 180px' }}>
    <div style={{ color: '#b8bcc8', fontSize: 13 }}>{label}</div>
    <div style={{ color, fontSize: 22, fontWeight: 800, marginTop: 4 }}>{value}</div>
    {sub && <div style={{ color: '#6b7085', fontSize: 12, marginTop: 2 }}>{sub}</div>}
  </div>
)

const AdminReturnStatsScreen = () => {
  const { userInfo } = useSelector((state) => state.userLogin)
  const [range, setRange] = useState({ from: dateInput(new Date(Date.now() - 90 * 86400000)), to: dateInput(new Date()) })
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data: d } = await axios.get(`/api/returns/stats?from=${range.from}&to=${range.to}T23:59:59`, { headers: { Authorization: `Bearer ${userInfo?.token}` } })
      setData(d)
    } catch (e) {
      setError(e.response?.data?.message || 'Không tải được thống kê')
    } finally {
      setLoading(false)
    }
  }, [range, userInfo])

  useEffect(() => { load() }, [load])

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
        <h2 style={{ color: '#fff', fontWeight: 700, margin: 0 }}>Thống kê đổi trả và bảo hành</h2>
        <Link to='/admin/returns' className='btn btn-sm btn-outline-info'><i className='fas fa-arrow-left me-2'></i>Danh sách yêu cầu</Link>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16, color: '#d0d3dd', fontSize: 14 }}>
        Từ <input type='date' style={input} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        đến <input type='date' style={input} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
      </div>
      {error && <Message variant='danger'>{error}</Message>}
      {loading || !data ? <Loader /> : (
        <>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
            <Tile label='Tổng yêu cầu' value={data.total} sub={`${data.completed} đã hoàn tất`} />
            <Tile label='Đang quá hạn xử lý' value={data.overdue} color={data.overdue ? '#ff6b6b' : '#4cdb80'} sub='Tính trên mọi yêu cầu đang mở' />
            <Tile label='Thời gian xử lý trung bình' value={data.avgHandlingDays === null ? 'Chưa có' : `${data.avgHandlingDays} ngày`} sub='Từ lúc gửi đến hoàn tất' />
            <Tile label='Đã hoàn cho khách' value={money(data.totalRefunded)} color='#ffd166' sub={`Phí thu được ${money(data.totalFees)}`} />
            <Tile label='Chờ chuyển khoản hoàn tiền' value={money(data.pendingRefunds.amount)} color={data.pendingRefunds.count ? '#ffd166' : '#4cdb80'} sub={`${data.pendingRefunds.count} yêu cầu`} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, marginBottom: 16 }}>
            <Bars title='Theo loại' rows={data.byKind} labels={KIND_LABELS} />
            <Bars title='Theo lý do' rows={data.byReason} labels={REASON_LABELS} />
            <Bars title='Theo trạng thái' rows={data.byStatus} labels={STATUS_LABELS} />
            <Bars title='Nhóm sơ bộ ban đầu' rows={data.byGroup} labels={GROUP_LABELS} />
            <Bars title='Kết quả xử lý' rows={data.byOutcome} labels={OUTCOME_LABELS} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
            <div style={card}>
              <div style={{ color: '#33FFCC', fontWeight: 600, marginBottom: 8 }}>Sản phẩm bị đổi trả nhiều nhất</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={th}>Sản phẩm</th><th style={th}>Yêu cầu</th><th style={th}>Đã bán</th><th style={th}>Tỷ lệ</th></tr></thead>
                <tbody>
                  {data.byProduct.length === 0 && <tr><td style={td} colSpan={4}>Chưa có dữ liệu</td></tr>}
                  {data.byProduct.map((p) => (
                    <tr key={p.productId || p.name}>
                      <td style={td}>{p.name}</td><td style={td}>{p.requests}</td><td style={td}>{p.sold}</td>
                      <td style={{ ...td, color: p.rate > 5 ? '#ff6b6b' : '#d0d3dd' }}>{p.rate === null ? 'Chưa có' : `${p.rate}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={card}>
              <div style={{ color: '#33FFCC', fontWeight: 600, marginBottom: 8 }}>Lô nhập có nhiều yêu cầu nhất</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={th}>Lô</th><th style={th}>Yêu cầu</th><th style={th}>Số máy</th><th style={th}>Tỷ lệ</th></tr></thead>
                <tbody>
                  {data.byLot.length === 0 && <tr><td style={td} colSpan={4}>Chưa có dữ liệu</td></tr>}
                  {data.byLot.map((l) => (
                    <tr key={l.lotCode}>
                      <td style={td}>{l.lotCode}</td><td style={td}>{l.requests}</td><td style={td}>{l.size}</td>
                      <td style={{ ...td, color: l.rate > 5 ? '#ff6b6b' : '#d0d3dd' }}>{l.rate === null ? 'Chưa có' : `${l.rate}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ color: '#6b7085', fontSize: 12, marginTop: 8 }}>Tỷ lệ đỏ khi trên 5%, dấu hiệu lô hàng có vấn đề cần làm việc với nhà cung cấp.</div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export default AdminReturnStatsScreen
