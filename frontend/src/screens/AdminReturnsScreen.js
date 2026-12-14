import React, { useEffect, useState, useCallback } from 'react'
import axios from 'axios'
import { Link } from 'react-router-dom'
import { Modal } from 'react-bootstrap'
import { useSelector } from 'react-redux'
import Loader from '../components/Loader'
import Message from '../components/Message'
import {
  STATUS_LABELS, STATUS_COLORS, KIND_LABELS, REASON_LABELS, GROUP_LABELS, OUTCOME_LABELS,
  APPEARANCE_LABELS, TECH_LABELS, PAYER_LABELS, DISPOSITION_LABELS, REFUND_STATUS_LABELS, SLA_OWNER_LABELS, hoursText, dateInput, money, dateTime,
} from '../utils/returnLabels'

const input = { background: '#0f0f23', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 8, padding: '7px 10px', color: '#fff', fontSize: 14, outline: 'none', width: '100%' }
const th = { padding: '8px 10px', color: '#85C9CB', textAlign: 'left', fontSize: 13, borderBottom: '1px solid rgba(255,255,255,0.12)' }
const td = { padding: '8px 10px', color: '#d0d3dd', fontSize: 13, borderBottom: '1px solid rgba(255,255,255,0.06)', verticalAlign: 'top' }
const sec = { marginTop: 14, color: '#d0d3dd', fontSize: 14 }
const secTitle = { color: '#85C9CB', fontWeight: 600, marginBottom: 6 }

const EMPTY_INSPECTION = { imei: '', sealed: false, boxComplete: true, accountSignedOut: true, appearance: 'perfect', missing: '', technicalResult: '', note: '' }

const SlaBadge = ({ info }) => {
  if (!info || info.hoursLeft === null) return <span style={{ color: '#8a8fa3' }}>Không có</span>
  const owner = SLA_OWNER_LABELS[info.owner] || ''
  if (info.overdue) return <span style={{ color: '#ff6b6b', fontWeight: 600 }}>Quá {hoursText(info.hoursLeft)}{owner ? ` (${owner})` : ''}</span>
  return <span style={{ color: info.hoursLeft <= 6 ? '#ffd166' : '#8a8fa3' }}>Còn {hoursText(info.hoursLeft)}{owner ? ` (${owner})` : ''}</span>
}

const AdminReturnsScreen = () => {
  const { userInfo } = useSelector((state) => state.userLogin)
  const auth = { headers: { Authorization: `Bearer ${userInfo?.token}` } }
  const [list, setList] = useState([])
  const [labels, setLabels] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState({ status: 'open', group: '', kind: '', overdue: '' })
  const [detail, setDetail] = useState(null)
  const [note, setNote] = useState('')
  const [insp, setInsp] = useState(EMPTY_INSPECTION)
  const [replacement, setReplacement] = useState('')
  const [disp, setDisp] = useState('')
  const [payRef, setPayRef] = useState('')
  const [manuf, setManuf] = useState({ name: '', ticket: '', sentAt: '', expectedAt: '', receivedAt: '', result: '' })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      Object.entries(filter).forEach(([k, v]) => v && params.append(k, v))
      const { data } = await axios.get(`/api/returns?${params.toString()}`, { headers: { Authorization: `Bearer ${userInfo?.token}` } })
      setList(data)
    } catch (e) {
      setError(e.response?.data?.message || 'Không tải được danh sách')
    } finally {
      setLoading(false)
    }
  }, [filter, userInfo])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    axios.get('/api/returns/policy').then(({ data }) => {
      const m = {}
      data.conditions.forEach((c) => { m[c.code] = c.label })
      setLabels(m)
    }).catch(() => {})
  }, [])

  const openDetail = async (id) => {
    setError('')
    try {
      const { data } = await axios.get(`/api/returns/${id}`, auth)
      setDetail(data)
      setNote('')
      setReplacement('')
      setDisp(data.disposition || '')
      setPayRef('')
      const m = data.manufacturer || {}
      setManuf({ name: m.name || '', ticket: m.ticket || '', sentAt: dateInput(m.sentAt), expectedAt: dateInput(m.expectedAt), receivedAt: dateInput(m.receivedAt), result: m.result || '' })
      const i = data.inspection || {}
      setInsp(i.done ? {
        imei: i.imei || '', sealed: !!i.sealed, boxComplete: !!i.boxComplete, accountSignedOut: !!i.accountSignedOut,
        appearance: i.appearance || 'perfect', missing: (i.missingAccessories || []).join(', '),
        technicalResult: i.technicalResult || '', note: i.note || '',
      } : EMPTY_INSPECTION)
    } catch (e) {
      setError(e.response?.data?.message || 'Không mở được yêu cầu')
    }
  }

  const run = async (fn) => {
    setError('')
    try {
      const { data } = await fn()
      setDetail((d) => ({ ...d, ...data, user: d.user, unit: d.unit }))
      await load()
      await openDetail(data._id)
    } catch (e) {
      setError(e.response?.data?.message || 'Thao tác thất bại')
    }
  }

  const setStatus = (status) => run(() => axios.put(`/api/returns/${detail._id}/status`, { status, note }, auth))
  const saveInspection = () => run(() => axios.put(`/api/returns/${detail._id}/inspection`, {
    ...insp, missingAccessories: insp.missing.split(',').map((s) => s.trim()).filter(Boolean),
  }, auth))
  const complete = () => run(() => axios.put(`/api/returns/${detail._id}/complete`, { note, replacementUnitCode: replacement, disposition: disp }, auth))
  const createPickup = () => window.confirm('Tạo vận đơn GHN lấy máy tại nhà khách? HariShop sẽ chịu cước.') && run(() => axios.post(`/api/returns/${detail._id}/pickup`, {}, auth))
  const saveManuf = () => run(() => axios.put(`/api/returns/${detail._id}/manufacturer`, manuf, auth))
  const markPaid = () => run(() => axios.put(`/api/returns/${detail._id}/refund-paid`, { reference: payRef }, auth))

  const s = detail?.settlement || {}
  const st = detail?.status

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
        <h2 style={{ color: '#fff', fontWeight: 700, margin: 0 }}>Đổi trả và bảo hành</h2>
        <Link to='/admin/return-stats' className='btn btn-sm btn-outline-info'><i className='fas fa-chart-bar me-2'></i>Thống kê đổi trả</Link>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14, maxWidth: 640 }}>
        <select style={{ ...input, width: 190 }} value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
          <option value='open'>Đang xử lý</option>
          <option value=''>Tất cả</option>
          {Object.keys(STATUS_LABELS).map((k) => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
        </select>
        <select style={{ ...input, width: 190 }} value={filter.group} onChange={(e) => setFilter({ ...filter, group: e.target.value })}>
          <option value=''>Mọi nhóm sơ bộ</option>
          {Object.keys(GROUP_LABELS).map((k) => <option key={k} value={k}>{GROUP_LABELS[k]}</option>)}
        </select>
        <select style={{ ...input, width: 150 }} value={filter.kind} onChange={(e) => setFilter({ ...filter, kind: e.target.value })}>
          <option value=''>Mọi loại</option>
          <option value='return'>Đổi trả</option>
          <option value='warranty'>Bảo hành</option>
        </select>
        <label style={{ color: '#d0d3dd', fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type='checkbox' checked={filter.overdue === '1'} onChange={(e) => setFilter({ ...filter, overdue: e.target.checked ? '1' : '' })} />
          Chỉ yêu cầu quá hạn
        </label>
      </div>
      {error && !detail && <Message variant='danger'>{error}</Message>}
      {loading ? <Loader /> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              <th style={th}>Mã</th><th style={th}>Khách</th><th style={th}>Sản phẩm</th><th style={th}>Loại</th>
              <th style={th}>Nhóm sơ bộ</th><th style={th}>Trạng thái</th><th style={th}>Hạn xử lý</th><th style={th}>Ngày gửi</th><th style={th}></th>
            </tr></thead>
            <tbody>
              {list.length === 0 && <tr><td style={td} colSpan={9}>Không có yêu cầu nào.</td></tr>}
              {list.map((r) => (
                <tr key={r._id}>
                  <td style={td}>{r.code}</td>
                  <td style={td}>{r.contact.name}<div style={{ color: '#8a8fa3' }}>{r.contact.phone}</div></td>
                  <td style={td}>{r.item.name}{r.item.color ? ` (${r.item.color})` : ''}</td>
                  <td style={td}>{KIND_LABELS[r.kind]}</td>
                  <td style={td}>{GROUP_LABELS[r.prelimGroup]}</td>
                  <td style={{ ...td, color: STATUS_COLORS[r.status] }}>{STATUS_LABELS[r.status]}</td>
                  <td style={td}><SlaBadge info={r.slaInfo} /></td>
                  <td style={td}>{dateTime(r.createdAt)}</td>
                  <td style={td}><button className='btn btn-sm btn-outline-info' onClick={() => openDetail(r._id)}>Chi tiết</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal show={!!detail} onHide={() => setDetail(null)} size='lg' scrollable>
        {detail && (
          <>
            <Modal.Header closeButton style={{ background: '#16162b', color: '#fff', borderColor: 'rgba(255,255,255,0.1)' }}>
              <Modal.Title style={{ fontSize: 18 }}>{detail.code} · {KIND_LABELS[detail.kind]} · <span style={{ color: STATUS_COLORS[st] }}>{STATUS_LABELS[st]}</span></Modal.Title>
            </Modal.Header>
            <Modal.Body style={{ background: '#16162b' }}>
              {error && <Message variant='danger'>{error}</Message>}

              <div style={sec}>
                <div style={secTitle}>Sản phẩm và khách hàng</div>
                <div>{detail.item.name}{detail.item.color ? ` (${detail.item.color})` : ''} · giá đã trả {money(detail.item.paidPrice)}</div>
                <div>Mã máy: {detail.unit ? detail.unit.code : 'Đơn chưa có tem'} · IMEI gốc: {detail.unit?.imei || 'chưa có'}</div>
                <div>Giao thành công cách đây {detail.daysSinceDelivery} ngày · Lý do: {REASON_LABELS[detail.reason]}</div>
                <div>Liên hệ: {detail.contact.name} · {detail.contact.phone}{detail.contact.email ? ` · ${detail.contact.email}` : ''}</div>
                {detail.contact.address && <div>Địa chỉ: {detail.contact.address}</div>}
                {detail.contact.bestTime && <div>Khung giờ liên hệ: {detail.contact.bestTime}</div>}
                <div>Hạn xử lý bước này: <SlaBadge info={detail.slaInfo} /></div>
              </div>

              <div style={sec}>
                <div style={secTitle}>Tình trạng khách khai ({GROUP_LABELS[detail.prelimGroup]})</div>
                <div>{detail.conditions.length ? detail.conditions.map((c) => labels[c] || c).join('; ') : 'Không tick mục nào'}</div>
                <div style={{ marginTop: 4 }}>Mô tả: {detail.description}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                  {detail.media.map((m) => (
                    <a key={m.url} href={m.url} target='_blank' rel='noopener noreferrer'><img src={m.url} alt='' style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 8 }} /></a>
                  ))}
                </div>
              </div>

              <div style={sec}>
                <div style={secTitle}>Vận chuyển</div>
                <div>{detail.shipping.method === 'in_store' ? 'Khách mang đến cửa hàng' : `Gửi qua ${detail.shipping.carrier || 'đơn vị vận chuyển'}, mã vận đơn: ${detail.shipping.trackingCode || 'chưa có'}`}</div>
                <div>Cước về cửa hàng: {PAYER_LABELS[detail.shipping.toShopPaidBy]} · Cước trả về khách: {PAYER_LABELS[detail.shipping.toCustomerPaidBy]}</div>
                {detail.shipping.ghnOrderCode && (
                  <div>
                    Vận đơn GHN {detail.shipping.ghnOrderCode}{detail.shipping.ghnStatusLabel ? ` · ${detail.shipping.ghnStatusLabel}` : ''}
                    {detail.shipping.ghnFee > 0 ? ` · cước ${money(detail.shipping.ghnFee)}` : ''}
                    {detail.shipping.pickupFrom ? ` · dự kiến lấy ${dateTime(detail.shipping.pickupFrom)}` : ''}
                    {detail.shipping.trackingUrl && <> · <a href={detail.shipping.trackingUrl} target='_blank' rel='noopener noreferrer'>Tra cứu</a></>}
                  </div>
                )}
              </div>

              {['received', 'awaiting_manufacturer', 'inspected', 'approved', 'completed'].includes(st) && (
                <div style={sec}>
                  <div style={secTitle}>Kiểm tra khi nhận máy</div>
                  {['received', 'awaiting_manufacturer'].includes(st) ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10 }}>
                      <div><div>IMEI đọc từ máy nhận (bấm *#06#)</div><input style={input} inputMode='numeric' maxLength={15} placeholder='15 chữ số' value={insp.imei} onChange={(e) => setInsp({ ...insp, imei: e.target.value.replace(/\D/g, '') })} /></div>
                      <div><div>Ngoại hình</div>
                        <select style={input} value={insp.appearance} onChange={(e) => setInsp({ ...insp, appearance: e.target.value })}>
                          {Object.keys(APPEARANCE_LABELS).map((k) => <option key={k} value={k}>{APPEARANCE_LABELS[k]}</option>)}
                        </select></div>
                      <div><div>Kết quả kỹ thuật</div>
                        <select style={input} value={insp.technicalResult} onChange={(e) => setInsp({ ...insp, technicalResult: e.target.value })}>
                          <option value=''>Chưa xác định</option>
                          {Object.keys(TECH_LABELS).map((k) => <option key={k} value={k}>{TECH_LABELS[k]}</option>)}
                        </select></div>
                      <div><div>Phụ kiện thiếu (cách nhau dấu phẩy)</div><input style={input} value={insp.missing} onChange={(e) => setInsp({ ...insp, missing: e.target.value })} /></div>
                      <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                        <label><input type='checkbox' className='me-2' checked={insp.sealed} onChange={(e) => setInsp({ ...insp, sealed: e.target.checked })} />Còn nguyên seal, chưa kích hoạt</label>
                        <label><input type='checkbox' className='me-2' checked={insp.boxComplete} onChange={(e) => setInsp({ ...insp, boxComplete: e.target.checked })} />Hộp và phụ kiện đủ</label>
                        <label><input type='checkbox' className='me-2' checked={insp.accountSignedOut} onChange={(e) => setInsp({ ...insp, accountSignedOut: e.target.checked })} />Đã đăng xuất tài khoản</label>
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}><div>Ghi chú</div><textarea style={{ ...input, minHeight: 60 }} value={insp.note} onChange={(e) => setInsp({ ...insp, note: e.target.value })} /></div>
                      <div><button className='btn btn-primary' onClick={saveInspection}>Lưu kết quả và tính phí</button></div>
                    </div>
                  ) : (
                    <div>
                      <div>IMEI: {detail.inspection.imei || 'không nhập'} · {detail.inspection.imeiMatches === null ? 'chưa có IMEI gốc để đối chiếu' : detail.inspection.imeiMatches ? 'khớp IMEI đã bán' : 'KHÔNG KHỚP IMEI đã bán, có thể bị tráo máy'}</div>
                      <div>Ngoại hình: {APPEARANCE_LABELS[detail.inspection.appearance]} · Kỹ thuật: {TECH_LABELS[detail.inspection.technicalResult] || 'chưa xác định'}</div>
                      <div>Seal: {detail.inspection.sealed ? 'còn' : 'đã khui'} · Hộp: {detail.inspection.boxComplete ? 'đủ' : 'thiếu'} · Đăng xuất tài khoản: {detail.inspection.accountSignedOut ? 'rồi' : 'chưa'}</div>
                      {detail.inspection.missingAccessories.length > 0 && <div>Thiếu: {detail.inspection.missingAccessories.join(', ')}</div>}
                      {detail.inspection.note && <div>Ghi chú: {detail.inspection.note}</div>}
                    </div>
                  )}
                  {s.outcome && (
                    <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: 'rgba(133,201,203,0.06)', border: '1px solid rgba(133,201,203,0.2)' }}>
                      <b>Đề xuất xử lý: {OUTCOME_LABELS[s.outcome] || s.outcome}</b>
                      {s.reason && <div>{s.reason}</div>}
                      {s.outcome === 'refund' && <div>Phí {s.feePercent}% = {money(s.feeAmount)} · Hoàn {money(s.refundAmount)}</div>}
                      {s.outcome === 'exchange_or_refund' && <div>Hoàn tối đa {money(s.refundAmount)}</div>}
                    </div>
                  )}
                </div>
              )}

              {['received', 'inspected', 'awaiting_manufacturer'].includes(st) && (
                <div style={sec}>
                  <div style={secTitle}>Gửi hãng bảo hành hoặc thẩm định</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
                    <div><div>Hãng hoặc trung tâm</div><input style={input} value={manuf.name} onChange={(e) => setManuf({ ...manuf, name: e.target.value })} /></div>
                    <div><div>Mã phiếu của hãng</div><input style={input} value={manuf.ticket} onChange={(e) => setManuf({ ...manuf, ticket: e.target.value })} /></div>
                    <div><div>Ngày gửi</div><input type='date' style={input} value={manuf.sentAt} onChange={(e) => setManuf({ ...manuf, sentAt: e.target.value })} /></div>
                    <div><div>Hãng hẹn trả</div><input type='date' style={input} value={manuf.expectedAt} onChange={(e) => setManuf({ ...manuf, expectedAt: e.target.value })} /></div>
                    <div><div>Ngày nhận lại</div><input type='date' style={input} value={manuf.receivedAt} onChange={(e) => setManuf({ ...manuf, receivedAt: e.target.value })} /></div>
                    <div style={{ gridColumn: '1 / -1' }}><div>Kết luận của hãng</div><input style={input} value={manuf.result} onChange={(e) => setManuf({ ...manuf, result: e.target.value })} /></div>
                  </div>
                  <button className='btn btn-sm btn-outline-info mt-2' onClick={saveManuf}>Lưu thông tin gửi hãng</button>
                </div>
              )}

              {(detail.refund?.accountNumber || s.refundAmount > 0) && (
                <div style={sec}>
                  <div style={secTitle}>Hoàn tiền</div>
                  <div>Số tiền: {money(detail.refund?.amount || s.refundAmount)} · {REFUND_STATUS_LABELS[detail.refund?.status || 'none']}</div>
                  {detail.refund?.accountNumber
                    ? <div>Tài khoản nhận: {detail.refund.accountHolder} · {detail.refund.bankName} · {detail.refund.accountNumber}</div>
                    : <div style={{ color: '#ffd166' }}>Khách chưa cung cấp tài khoản nhận tiền, cần liên hệ trước khi hoàn tất.</div>}
                  {detail.refund?.status === 'paid' && <div>Đã chuyển lúc {dateTime(detail.refund.paidAt)}{detail.refund.reference ? ` · mã giao dịch ${detail.refund.reference}` : ''}</div>}
                  {detail.refund?.status === 'pending' && (
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <input style={input} placeholder='Mã giao dịch chuyển khoản (nếu có)' value={payRef} onChange={(e) => setPayRef(e.target.value)} />
                      <button className='btn btn-success' style={{ whiteSpace: 'nowrap' }} onClick={markPaid}>Đã chuyển khoản</button>
                    </div>
                  )}
                </div>
              )}

              {detail.disposition && st === 'completed' && (
                <div style={sec}><div style={secTitle}>Xử lý máy nhận về</div><div>{DISPOSITION_LABELS[detail.disposition]}</div></div>
              )}

              <div style={sec}>
                <div style={secTitle}>Tiến trình</div>
                {detail.history.map((h, i) => (
                  <div key={i} style={{ fontSize: 13, color: '#b8bcc8' }}>{dateTime(h.at)} · {STATUS_LABELS[h.status]}{h.note ? ` · ${h.note}` : ''}</div>
                ))}
              </div>

              {!['completed', 'rejected', 'cancelled'].includes(st) && (
                <div style={sec}>
                  <div style={secTitle}>Thao tác</div>
                  <input style={{ ...input, marginBottom: 10 }} placeholder='Ghi chú gửi kèm (khách thấy trong tiến trình)' value={note} onChange={(e) => setNote(e.target.value)} />
                  {st === 'approved' && ['refund', 'exchange_or_refund'].includes(s.outcome) && (
                    <div style={{ marginBottom: 10 }}>
                      <div>Xử lý máy nhận về (đã gợi ý theo kết quả kiểm tra)</div>
                      <select style={input} value={disp} onChange={(e) => setDisp(e.target.value)}>
                        {Object.keys(DISPOSITION_LABELS).map((k) => <option key={k} value={k}>{DISPOSITION_LABELS[k]}</option>)}
                      </select>
                    </div>
                  )}
                  {st === 'approved' && (
                    <input style={{ ...input, marginBottom: 10 }} placeholder='Mã máy thay thế (nếu đổi máy mới, để trống nếu hoàn tiền hoặc sửa)' value={replacement} onChange={(e) => setReplacement(e.target.value)} />
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {['submitted', 'contacted'].includes(st) && detail.shipping.method === 'carrier' && detail.shipping.toShopPaidBy === 'shop' && !detail.shipping.ghnOrderCode && (
                      <button className='btn btn-primary' onClick={createPickup}>Duyệt và tạo vận đơn GHN</button>
                    )}
                    {st === 'submitted' && <button className='btn btn-info' onClick={() => setStatus('contacted')}>Đã liên hệ khách</button>}
                    {st === 'contacted' && <button className='btn btn-info' onClick={() => setStatus('awaiting_device')}>Chờ nhận máy</button>}
                    {st === 'awaiting_device' && <button className='btn btn-info' onClick={() => setStatus('received')}>Đã nhận máy</button>}
                    {['inspected'].includes(st) && <button className='btn btn-outline-info' onClick={() => setStatus('awaiting_manufacturer')}>Chuyển hãng thẩm định</button>}
                    {['inspected', 'awaiting_manufacturer'].includes(st) && <button className='btn btn-success' onClick={() => setStatus('approved')}>Chấp thuận</button>}
                    {['submitted', 'contacted', 'inspected', 'awaiting_manufacturer'].includes(st) && <button className='btn btn-danger' onClick={() => setStatus('rejected')}>Từ chối</button>}
                    {st === 'approved' && <button className='btn btn-success' onClick={complete}>Hoàn tất (đã sửa, đổi máy hoặc hoàn tiền)</button>}
                    {['submitted', 'contacted', 'awaiting_device'].includes(st) && <button className='btn btn-outline-secondary' onClick={() => setStatus('cancelled')}>Hủy yêu cầu</button>}
                  </div>
                </div>
              )}
            </Modal.Body>
          </>
        )}
      </Modal>
    </div>
  )
}

export default AdminReturnsScreen
