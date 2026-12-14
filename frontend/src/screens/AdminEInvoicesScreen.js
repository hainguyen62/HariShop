import React, { useEffect, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { useSelector } from 'react-redux'
import Meta from '../components/Meta'
import Message from '../components/Message'
import Loader from '../components/Loader'
import { fetchEInvoices, issueEInvoice, cancelEInvoice, downloadEInvoicePdf, fetchTaxSettings, saveTaxSettings } from '../actions/eInvoiceActions'

const cardStyle = { background: '#1a1a2e', border: '1px solid rgba(133,201,203,0.15)', borderRadius: 16, padding: 20, marginBottom: 24 }
const th = { padding: '10px 8px', textAlign: 'left', whiteSpace: 'nowrap' }
const td = { padding: '10px 8px', verticalAlign: 'top' }
const money = (n) => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`

const STATUS = {
  requested: { label: 'Chờ phát hành', color: '#ffd166' },
  issuing: { label: 'Đang phát hành', color: '#5eb3f6' },
  issued: { label: 'Đã phát hành', color: '#4cdb80' },
  failed: { label: 'Lỗi', color: '#ff6b6b' },
  cancelled: { label: 'Đã hủy', color: '#8a8fa3' },
}

const todayVN = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
const fmtDate = (d) => (d ? d.split('-').reverse().join('/') : '')
const dayBefore = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)

// Mỗi dòng: active (đang áp dụng), past (đã hết hiệu lực), future (chưa tới ngày), invalid (chưa nhập ngày)
const classifyRates = (rates, today) => {
  const dates = rates.map((r) => r.from).filter(Boolean).sort()
  const activeFrom = [...dates].reverse().find((d) => d <= today) || dates[0]
  return rates.map((r) => {
    if (!r.from) return { state: 'invalid', until: '' }
    const next = dates.find((d) => d > r.from)
    const until = next ? dayBefore(next) : ''
    if (r.from === activeFrom) return { state: 'active', until }
    return { state: r.from < activeFrom ? 'past' : 'future', until }
  })
}

const POLICY_BADGE = {
  active: { label: 'Đang áp dụng', style: { background: '#85C9CB', color: '#0f0f23', boxShadow: '0 4px 12px rgba(133,201,203,0.3)' } },
  past: { label: 'Đã hết hiệu lực', style: { background: 'transparent', color: '#8a8fa3', border: '1px solid #4a4f63' } },
  future: { label: 'Sắp áp dụng', style: { background: 'transparent', color: '#ffd166', border: '1px dashed #ffd166' } },
  invalid: { label: 'Chưa nhập ngày', style: { background: 'transparent', color: '#ff9f6b', border: '1px solid #ff9f6b' } },
}

const inputStyle = { colorScheme: 'dark', background: '#0f0f23', color: '#eef0f7', border: '1px solid rgba(133,201,203,0.35)', borderRadius: 8, padding: '6px 10px' }

const TaxSettingsCard = ({ token }) => {
  const [mode, setMode] = useState('deduction')
  const [rates, setRates] = useState([])
  const [current, setCurrent] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')

  const apply = (d) => {
    setMode(d.mode)
    setRates(d.rates.map((r) => ({ from: r.from, ratePct: r.ratePct, note: r.note || '' })))
    setCurrent(d.currentRatePct)
  }

  useEffect(() => {
    fetchTaxSettings(token).then(apply).catch((e) => setError(e.message)).finally(() => setLoading(false))
  }, [token])

  const setRow = (i, key, value) => setRates(rates.map((r, idx) => (idx === i ? { ...r, [key]: value } : r)))

  const save = async () => {
    setSaving(true)
    setError('')
    setOk('')
    try {
      apply(await saveTaxSettings(token, { mode, rates: rates.map((r) => ({ ...r, ratePct: Number(r.ratePct) })) }))
      setOk('Đã lưu. Hóa đơn phát hành từ bây giờ sẽ dùng mức thuế mới.')
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div style={cardStyle}><Loader /></div>

  const today = todayVN()
  const rows = classifyRates(rates, today)
  const activeIdx = rows.findIndex((r) => r.state === 'active')
  const active = activeIdx >= 0 ? rates[activeIdx] : null

  return (
    <div style={cardStyle}>
      <h5 style={{ color: '#85C9CB' }}>Thuế GTGT áp dụng cho hóa đơn</h5>
      <p style={{ color: '#b8bcc8', fontSize: 13 }}>
        Giá bán trên HariShop được coi là đã gồm thuế. Mức thuế của hóa đơn lấy theo ngày giao hàng (nếu chưa có thì ngày thanh toán, rồi ngày tạo đơn), dòng có hiệu lực sau cùng không quá ngày đó được chọn.
      </p>
      {mode === 'deduction' && active && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', background: 'rgba(133,201,203,0.1)', border: '1px solid #85C9CB', borderRadius: 12, padding: '12px 16px', marginBottom: 16 }}>
          <div style={{ fontSize: 34, fontWeight: 800, color: '#85C9CB', lineHeight: 1 }}>{Number(active.ratePct)}%</div>
          <div>
            <div style={{ color: '#85C9CB', fontWeight: 700 }}>Chính sách đang áp dụng hôm nay ({fmtDate(today)})</div>
            <div style={{ color: '#b8bcc8', fontSize: 13 }}>
              Có hiệu lực từ {fmtDate(active.from)}{rows[activeIdx].until ? ` đến hết ${fmtDate(rows[activeIdx].until)}` : ', chưa có mốc kết thúc'}
              {current !== null && Number(current) !== Number(active.ratePct) && <span style={{ color: '#ffd166' }}> (bảng đang sửa, chưa lưu; mức đang lưu là {current}%)</span>}
            </div>
          </div>
        </div>
      )}
      <div style={{ marginBottom: 12 }}>
        <select value={mode} onChange={(e) => setMode(e.target.value)} style={inputStyle}>
          <option value='deduction'>Có tách thuế GTGT (phương pháp khấu trừ)</option>
          <option value='none'>Không tách thuế GTGT (hộ kinh doanh, nộp theo doanh thu)</option>
        </select>
      </div>
      {mode === 'deduction' && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', fontSize: 13 }}>
            <thead>
              <tr style={{ color: '#8a8fa3' }}><th style={th}>Trạng thái</th><th style={th}>Áp dụng từ ngày</th><th style={th}>Thuế suất (%)</th><th style={th}>Ghi chú in trên hóa đơn</th><th style={th}></th></tr>
            </thead>
            <tbody>
              {rates.map((r, i) => {
                const { state, until } = rows[i]
                const badge = POLICY_BADGE[state]
                const isActive = state === 'active'
                const rowStyle = {
                  borderLeft: isActive ? '4px solid #85C9CB' : '4px solid transparent',
                  background: isActive ? 'rgba(133,201,203,0.1)' : 'transparent',
                  opacity: state === 'past' ? 0.55 : 1,
                }
                return (
                <tr key={i} style={rowStyle}>
                  <td style={td}>
                    <span style={{ ...badge.style, display: 'inline-block', fontWeight: 700, fontSize: 12, padding: '4px 12px', borderRadius: 20, whiteSpace: 'nowrap' }}>{badge.label}</span>
                    {until && state !== 'invalid' && <div style={{ color: '#8a8fa3', fontSize: 11, marginTop: 4 }}>đến hết {fmtDate(until)}</div>}
                  </td>
                  <td style={td}><input type='date' value={r.from} onChange={(e) => setRow(i, 'from', e.target.value)} style={inputStyle} /></td>
                  <td style={td}><input type='number' min={0} max={20} step='0.5' value={r.ratePct} onChange={(e) => setRow(i, 'ratePct', e.target.value)} style={{ ...inputStyle, width: 90, ...(isActive ? { borderColor: '#85C9CB', color: '#85C9CB', fontWeight: 700 } : {}) }} /></td>
                  <td style={td}><input type='text' maxLength={200} value={r.note} onChange={(e) => setRow(i, 'note', e.target.value)} style={{ ...inputStyle, width: '100%', minWidth: 260 }} /></td>
                  <td style={td}><button type='button' className='btn btn-sm btn-outline-danger' disabled={rates.length <= 1} onClick={() => setRates(rates.filter((_, idx) => idx !== i))}>Xóa</button></td>
                </tr>
                )
              })}
            </tbody>
          </table>
          <button type='button' className='btn btn-sm btn-outline-info' onClick={() => setRates([...rates, { from: '', ratePct: 10, note: '' }])}>Thêm mốc thuế</button>
          <p style={{ color: '#ffd166', fontSize: 12, marginTop: 12 }}>
            Mức 8% theo Nghị quyết 204/2025/QH15 chỉ áp dụng đến hết 31/12/2026, từ 01/01/2027 hệ thống mặc định về 10%. Nếu Nhà nước gia hạn, hãy sửa mốc 2027 tại đây. Một số nhóm hàng không được giảm (viễn thông, tài chính, bất động sản, hàng chịu thuế tiêu thụ đặc biệt...), hãy đối chiếu với kế toán.
          </p>
        </div>
      )}
      {mode === 'none' && <p style={{ color: '#b8bcc8', fontSize: 13 }}>Hóa đơn in tiêu đề "Hóa đơn bán hàng", không có cột và dòng thuế GTGT.</p>}
      {error && <Message variant='danger'>{error}</Message>}
      {ok && <Message variant='success'>{ok}</Message>}
      <button type='button' className='btn btn-info mt-2' disabled={saving} onClick={save}>{saving ? 'Đang lưu...' : 'Lưu cấu hình thuế'}</button>
    </div>
  )
}

const AdminEInvoicesScreen = () => {
  const { userInfo } = useSelector((s) => s.userLogin)
  const token = userInfo && userInfo.token
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await fetchEInvoices(token, { status, page }))
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [token, status, page])

  useEffect(() => { load() }, [load])

  const act = async (id, fn) => {
    setBusyId(id)
    setError('')
    try {
      await fn()
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId('')
    }
  }

  const cancel = (inv) => {
    const reason = window.prompt('Lý do hủy hóa đơn (ví dụ: khách trả hàng, sai thông tin người mua):')
    if (reason && reason.trim()) act(inv._id, () => cancelEInvoice(token, inv._id, reason.trim()))
  }

  return (
    <>
      <Meta title='Hóa đơn điện tử' />
      <h2 style={{ color: '#85C9CB' }}>Hóa đơn điện tử</h2>
      <p style={{ color: '#b8bcc8', fontSize: 13 }}>
        Khách gửi yêu cầu từ trang chi tiết đơn hàng, cửa hàng bấm Phát hành để lập hóa đơn. Mặc định dùng nhà cung cấp mô phỏng, hóa đơn có ghi rõ không có giá trị pháp lý.
      </p>
      <TaxSettingsCard token={token} />
      <div style={cardStyle}>
        <div style={{ marginBottom: 12 }}>
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} style={{ background: '#0f0f23', color: '#eef0f7', border: '1px solid rgba(133,201,203,0.35)', borderRadius: 8, padding: '7px 10px' }}>
            <option value=''>Tất cả trạng thái</option>
            {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>
        {error && <Message variant='danger'>{error}</Message>}
        {loading ? <Loader /> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', fontSize: 13 }}>
              <thead>
                <tr style={{ color: '#8a8fa3' }}>
                  <th style={th}>Đơn hàng</th><th style={th}>Người mua</th><th style={th}>Tổng tiền</th><th style={th}>Trạng thái</th><th style={th}>Số hóa đơn</th><th style={th}></th>
                </tr>
              </thead>
              <tbody>
                {data && data.items.length === 0 && <tr><td colSpan={6} style={{ ...td, color: '#8a8fa3' }}>Chưa có yêu cầu nào.</td></tr>}
                {data && data.items.map((inv) => (
                  <tr key={inv._id} style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                    <td style={td}><Link to={`/order/${inv.orderId}`} style={{ color: '#85C9CB' }}>{inv.orderCode}</Link></td>
                    <td style={td}>
                      {inv.buyer.name}
                      {inv.buyer.taxCode && <div style={{ color: '#8a8fa3' }}>MST {inv.buyer.taxCode}</div>}
                    </td>
                    <td style={td}>{money(inv.totals && inv.totals.gross)}</td>
                    <td style={{ ...td, color: STATUS[inv.status].color }}>
                      {STATUS[inv.status].label}
                      {inv.isSimulated && <div style={{ color: '#ff9f6b', fontSize: 11 }}>mô phỏng</div>}
                      {inv.errorMessage && inv.status === 'failed' && <div style={{ color: '#ff6b6b', fontSize: 11 }}>{inv.errorMessage}</div>}
                      {inv.orderVoided && inv.status === 'issued' && <div style={{ color: '#ffd166', fontSize: 11 }}>Đơn đã hủy hoặc hoàn, cần hủy hóa đơn</div>}
                    </td>
                    <td style={td}>{inv.invoiceNo || '—'}</td>
                    <td style={td}>
                      {['requested', 'failed'].includes(inv.status) && (
                        <button type='button' className='btn btn-sm btn-info me-2' disabled={busyId === inv._id} onClick={() => act(inv._id, () => issueEInvoice(token, inv._id))}>Phát hành</button>
                      )}
                      {inv.status === 'issued' && (
                        <>
                          <button type='button' className='btn btn-sm btn-outline-info me-2' onClick={() => act(inv._id, () => downloadEInvoicePdf(token, inv))}>PDF</button>
                          <button type='button' className='btn btn-sm btn-outline-danger' disabled={busyId === inv._id} onClick={() => cancel(inv)}>Hủy</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.pages > 1 && (
          <div style={{ marginTop: 12 }}>
            <button type='button' className='btn btn-sm btn-outline-secondary me-2' disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</button>
            Trang {data.page}/{data.pages}
            <button type='button' className='btn btn-sm btn-outline-secondary ms-2' disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Sau</button>
          </div>
        )}
      </div>
    </>
  )
}

export default AdminEInvoicesScreen