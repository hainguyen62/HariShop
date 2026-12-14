import React, { useEffect, useState, useCallback } from 'react'
import axios from 'axios'
import { Link } from 'react-router-dom'
import { useSelector } from 'react-redux'
import Loader from '../components/Loader'
import Message from '../components/Message'
import {
  STATUS_LABELS, STATUS_COLORS, KIND_LABELS, REASON_LABELS, OUTCOME_LABELS, PAYER_LABELS, REFUND_STATUS_LABELS, money, dateTime,
} from '../utils/returnLabels'

const box = { background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 14, padding: 18, marginBottom: 14 }
const input = { background: '#0f0f23', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 8, padding: '8px 12px', color: '#fff', fontSize: 14, outline: 'none' }

// Ví dụ: 12:00 - 18:00, 05/12/2026
const pickupText = (from, to) => {
  const f = new Date(from)
  const hm = (d) => d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' })
  const day = f.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
  return `${hm(f)}${to ? ` - ${hm(new Date(to))}` : ''}, ${day}`
}

const MyReturnsScreen = () => {
  const { userInfo } = useSelector((state) => state.userLogin)
  const auth = { headers: { Authorization: `Bearer ${userInfo?.token}` } }
  const [list, setList] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState('')
  const [ship, setShip] = useState({})
  const [acc, setAcc] = useState({})
  const [orders, setOrders] = useState([])

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get('/api/returns/my', { headers: { Authorization: `Bearer ${userInfo?.token}` } })
      setList(data)
    } catch (e) {
      setError(e.response?.data?.message || 'Không tải được danh sách yêu cầu')
    } finally {
      setLoading(false)
    }
  }, [userInfo])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    axios.get('/api/orders/myorders', { headers: { Authorization: `Bearer ${userInfo?.token}` } })
      .then(({ data }) => setOrders(data.filter((o) => o.isDelivered && !o.isCancelled)))
      .catch(() => {})
  }, [userInfo])

  const act = async (fn) => {
    setError('')
    try {
      await fn()
      await load()
    } catch (e) {
      setError(e.response?.data?.message || 'Thao tác thất bại')
    }
  }

  const saveShipping = (r) => act(() => axios.put(`/api/returns/${r._id}/shipping`, ship[r._id] || {}, auth))
  const saveAccount = (r) => act(() => axios.put(`/api/returns/${r._id}/refund-account`, acc[r._id] || {}, auth))
  const cancel = (r) => window.confirm('Hủy yêu cầu này?') && act(() => axios.put(`/api/returns/${r._id}/cancel`, {}, auth))

  return (
    <div style={{ maxWidth: 800, margin: '0 auto' }}>
      <h2 style={{ color: '#fff', fontWeight: 700, marginBottom: 6 }}>Yêu cầu đổi trả và bảo hành của tôi</h2>
      <p style={{ color: '#8a8fa3', fontSize: 14, marginBottom: 18 }}>
        Chọn đơn đã giao để tạo yêu cầu mới. Xem điều kiện tại <Link to='/chinh-sach-bao-hanh' style={{ color: '#85C9CB' }}>chính sách bảo hành và đổi trả</Link>.
      </p>

      <h5 style={{ color: '#85C9CB', fontWeight: 700, marginBottom: 10 }}>Tạo yêu cầu mới</h5>
      {orders.length === 0 ? (
        <div style={{ color: '#b8bcc8', fontSize: 14, marginBottom: 22 }}>Chưa có đơn hàng nào đã giao để tạo yêu cầu.</div>
      ) : (
        <div style={{ marginBottom: 22 }}>
          {orders.map((o) => (
            <div key={o._id} style={{ ...box, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 6 }}>
                {o.orderItems.slice(0, 3).map((it, i) => (
                  <img key={i} src={it.image} alt='' style={{ width: 44, height: 44, objectFit: 'contain', background: '#0f0f23', borderRadius: 8 }} />
                ))}
              </div>
              <div style={{ flex: 1, minWidth: 180, color: '#fff', fontSize: 14 }}>
                {o.orderItems.map((it) => it.name).join(', ')}
                <div style={{ color: '#b8bcc8', fontSize: 13 }}>Đơn {o._id.slice(-8).toUpperCase()} · đặt {o.createdAt?.substring(0, 10)}</div>
              </div>
              <Link to={`/doi-tra/${o._id}`} style={{ background: '#85C9CB', color: '#0f0f23', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' }}>
                <i className='fas fa-undo me-2'></i>Tạo yêu cầu
              </Link>
            </div>
          ))}
        </div>
      )}

      <h5 style={{ color: '#85C9CB', fontWeight: 700, marginBottom: 10 }}>Yêu cầu đã gửi</h5>
      {error && <Message variant='danger'>{error}</Message>}
      {loading ? <Loader /> : list.length === 0 ? (
        <div style={{ color: '#b8bcc8' }}>Bạn chưa có yêu cầu nào.</div>
      ) : list.map((r) => {
        const open = openId === r._id
        const s = r.settlement || {}
        const showShip = ['contacted', 'awaiting_device'].includes(r.status) && r.shipping.method === 'carrier' && !r.shipping.createdByShop && r.shipping.toShopPaidBy !== 'shop'
        return (
          <div key={r._id} style={box}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', cursor: 'pointer' }} onClick={() => setOpenId(open ? '' : r._id)}>
              <img src={r.item.image} alt='' style={{ width: 52, height: 52, objectFit: 'contain', background: '#0f0f23', borderRadius: 8 }} />
              <div style={{ flex: 1, color: '#fff', fontSize: 14 }}>
                <b>{r.code}</b> · {KIND_LABELS[r.kind]}
                <div style={{ color: '#b8bcc8', fontSize: 13 }}>{r.item.name}{r.item.color ? ` (${r.item.color})` : ''} · {dateTime(r.createdAt)}</div>
              </div>
              <span style={{ color: STATUS_COLORS[r.status], border: `1px solid ${STATUS_COLORS[r.status]}`, borderRadius: 20, padding: '3px 12px', fontSize: 12 }}>
                {STATUS_LABELS[r.status]}
              </span>
            </div>

            {open && (
              <div style={{ marginTop: 14, color: '#d0d3dd', fontSize: 14 }}>
                <div>Lý do: {REASON_LABELS[r.reason]}</div>
                <div>Mô tả: {r.description}</div>
                <div style={{ marginTop: 8 }}>
                  Cước gửi về cửa hàng: {PAYER_LABELS[r.shipping.toShopPaidBy] || ''}. Cước trả máy về khách: {PAYER_LABELS[r.shipping.toCustomerPaidBy] || ''}.
                </div>

                {r.inspection?.done && s.outcome && (
                  <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: 'rgba(133,201,203,0.06)', border: '1px solid rgba(133,201,203,0.2)' }}>
                    <div style={{ color: '#85C9CB', fontWeight: 600 }}>Kết quả kiểm tra: {OUTCOME_LABELS[s.outcome] || s.outcome}</div>
                    {s.reason && <div>{s.reason}</div>}
                    {s.outcome === 'refund' && (
                      <div>
                        Phí đổi ý {s.feePercent}%: {money(s.feeAmount)} · Số tiền hoàn: <b>{money(s.refundAmount)}</b>
                      </div>
                    )}
                    {s.outcome === 'exchange_or_refund' && <div>Số tiền hoàn nếu không đổi máy: <b>{money(s.refundAmount)}</b></div>}
                    {r.inspection.note && <div>Ghi chú của cửa hàng: {r.inspection.note}</div>}
                  </div>
                )}

                {r.shipping.ghnOrderCode && (
                  <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: 'rgba(133,201,203,0.06)', border: '1px solid rgba(133,201,203,0.2)' }}>
                    <div style={{ color: '#85C9CB', fontWeight: 600 }}>Vận đơn GHN: {r.shipping.ghnOrderCode}</div>
                    {r.shipping.ghnStatusLabel && <div>Trạng thái: {r.shipping.ghnStatusLabel}</div>}
                    {r.shipping.pickupFrom ? (
                      <div>Dự kiến shipper lấy hàng: <b>{pickupText(r.shipping.pickupFrom, r.shipping.pickupTo)}</b></div>
                    ) : (
                      <div>Shipper sẽ gọi cho bạn để hẹn giờ lấy hàng.</div>
                    )}
                    {r.shipping.pickupAddress && <div>Địa chỉ lấy hàng: {r.shipping.pickupAddress}</div>}
                    {r.shipping.expectedArrival && <div>Dự kiến máy về đến cửa hàng: {new Date(r.shipping.expectedArrival).toLocaleDateString('vi-VN')}</div>}
                    <div>Cước vận chuyển do HariShop chịu. Bạn đóng gói máy cùng phụ kiện, ghi mã vận đơn lên gói hàng và giữ điện thoại để shipper liên hệ.</div>
                    {r.shipping.trackingUrl && <a href={r.shipping.trackingUrl} target='_blank' rel='noopener noreferrer'>Tra cứu hành trình trên GHN</a>}
                  </div>
                )}

                {['contacted', 'awaiting_device'].includes(r.status) && (
                  <div style={{ marginTop: 12, color: '#ffd166', fontSize: 13 }}>
                    Nhớ quay video toàn bộ lúc đóng gói máy (thấy rõ máy, IMEI, phụ kiện và lúc dán kín thùng). Đây là bằng chứng để giải quyết nếu hàng hỏng hoặc thất lạc khi vận chuyển.
                  </div>
                )}

                {showShip && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ marginBottom: 6 }}>Nếu đã gửi máy, nhập thông tin vận chuyển:</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <input style={input} placeholder='Đơn vị vận chuyển' value={(ship[r._id] || {}).carrier ?? r.shipping.carrier}
                        onChange={(e) => setShip({ ...ship, [r._id]: { ...(ship[r._id] || {}), carrier: e.target.value } })} />
                      <input style={input} placeholder='Mã vận đơn' value={(ship[r._id] || {}).trackingCode ?? r.shipping.trackingCode}
                        onChange={(e) => setShip({ ...ship, [r._id]: { ...(ship[r._id] || {}), trackingCode: e.target.value } })} />
                      <button className='btn btn-sm btn-primary' onClick={() => saveShipping(r)}>Lưu</button>
                    </div>
                  </div>
                )}

                {r.manufacturer?.name && (
                  <div style={{ marginTop: 12 }}>
                    Máy đang ở {r.manufacturer.name}{r.manufacturer.expectedAt ? `, hãng hẹn trả ${new Date(r.manufacturer.expectedAt).toLocaleDateString('vi-VN')}` : ''}.
                    {r.manufacturer.result && <div>Kết luận của hãng: {r.manufacturer.result}</div>}
                  </div>
                )}

                {(r.refund?.amount > 0 || (r.kind === 'return' && !['rejected', 'cancelled'].includes(r.status))) && (
                  <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                    <div style={{ color: '#85C9CB', fontWeight: 600, marginBottom: 4 }}>Hoàn tiền</div>
                    {r.refund?.amount > 0 && <div>{money(r.refund.amount)} · {REFUND_STATUS_LABELS[r.refund.status]}{r.refund.paidAt ? ` lúc ${dateTime(r.refund.paidAt)}` : ''}</div>}
                    {r.refund?.accountNumber ? (
                      <div>Tài khoản nhận: {r.refund.accountHolder} · {r.refund.bankName} · {r.refund.accountNumber}</div>
                    ) : (
                      <div style={{ color: '#ffd166' }}>Bạn chưa cung cấp tài khoản nhận tiền.</div>
                    )}
                    {!['completed'].includes(r.status) && (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                        <input style={input} placeholder='Ngân hàng' value={(acc[r._id] || {}).bankName ?? r.refund?.bankName ?? ''}
                          onChange={(e) => setAcc({ ...acc, [r._id]: { ...(acc[r._id] || {}), bankName: e.target.value } })} />
                        <input style={input} placeholder='Số tài khoản' value={(acc[r._id] || {}).accountNumber ?? r.refund?.accountNumber ?? ''}
                          onChange={(e) => setAcc({ ...acc, [r._id]: { ...(acc[r._id] || {}), accountNumber: e.target.value } })} />
                        <input style={input} placeholder='Tên chủ tài khoản' value={(acc[r._id] || {}).accountHolder ?? r.refund?.accountHolder ?? ''}
                          onChange={(e) => setAcc({ ...acc, [r._id]: { ...(acc[r._id] || {}), accountHolder: e.target.value } })} />
                        <button className='btn btn-sm btn-primary' onClick={() => saveAccount(r)}>Lưu tài khoản</button>
                      </div>
                    )}
                  </div>
                )}

                <div style={{ marginTop: 14 }}>
                  <div style={{ color: '#85C9CB', fontWeight: 600, marginBottom: 6 }}>Tiến trình</div>
                  {r.history.map((h, i) => (
                    <div key={i} style={{ fontSize: 13, color: '#b8bcc8' }}>
                      {dateTime(h.at)} · {STATUS_LABELS[h.status]}{h.note ? ` · ${h.note}` : ''}
                    </div>
                  ))}
                </div>

                {['submitted', 'contacted', 'awaiting_device'].includes(r.status) && (
                  <button className='btn btn-sm btn-outline-danger mt-3' onClick={() => cancel(r)}>Hủy yêu cầu</button>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export default MyReturnsScreen
