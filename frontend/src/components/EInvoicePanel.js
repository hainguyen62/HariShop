import React, { useEffect, useState, useCallback } from 'react'
import Message from './Message'
import { fetchEInvoiceOfOrder, requestEInvoice, downloadEInvoicePdf } from '../actions/eInvoiceActions'

const box = { background: '#1a1a2e', border: '1px solid rgba(133,201,203,0.15)', borderRadius: 14, padding: 16, marginTop: 16 }
const input = { width: '100%', background: '#0f0f23', color: '#eef0f7', border: '1px solid rgba(133,201,203,0.3)', borderRadius: 8, padding: '7px 10px', fontSize: 13, marginBottom: 8 }

const STATUS_TEXT = {
  requested: 'Đã gửi yêu cầu, chờ cửa hàng phát hành',
  issuing: 'Đang phát hành',
  issued: 'Đã phát hành',
  failed: 'Phát hành chưa thành công, cửa hàng sẽ thử lại',
  cancelled: 'Hóa đơn đã bị hủy',
}

// Khối xuất hóa đơn VAT trong trang chi tiết đơn hàng; canIssue là điều kiện đơn đủ để xuất hóa đơn
const EInvoicePanel = ({ orderId, token, canIssue }) => {
  const [inv, setInv] = useState(null)
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({ type: 'personal', name: '', taxCode: '', address: '', email: '' })

  const load = useCallback(async () => {
    try {
      setInv(await fetchEInvoiceOfOrder(token, orderId))
    } catch (e) {
      setError(e.message)
    } finally {
      setLoaded(true)
    }
  }, [token, orderId])

  useEffect(() => { load() }, [load])

  if (!loaded || (!inv && !canIssue)) return null

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      setInv(await requestEInvoice(token, orderId, form))
      setOpen(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const download = async () => {
    setError('')
    try {
      await downloadEInvoicePdf(token, inv)
    } catch (err) {
      setError(err.message)
    }
  }

  const company = form.type === 'company'
  const canRequest = !inv || inv.status === 'cancelled'

  return (
    <div style={box}>
      <h5 style={{ color: '#85C9CB', marginBottom: 10 }}>Hóa đơn VAT</h5>
      {error && <Message variant='danger'>{error}</Message>}
      {inv && (
        <div style={{ fontSize: 14 }}>
          <div>Trạng thái: <b>{STATUS_TEXT[inv.status]}</b></div>
          <div>Người mua: {inv.buyer.name}{inv.buyer.taxCode ? `, MST ${inv.buyer.taxCode}` : ''}</div>
          {inv.status === 'issued' && (
            <>
              <div>Số hóa đơn: {inv.invoiceNo}, ký hiệu {inv.series}, mã tra cứu {inv.lookupCode}</div>
              {inv.isSimulated && <div style={{ color: '#ff9f6b' }}>Đây là hóa đơn mô phỏng dùng để thử nghiệm, không có giá trị pháp lý.</div>}
              <button type='button' className='btn btn-sm btn-outline-info mt-2' onClick={download}>Tải hóa đơn PDF</button>
            </>
          )}
          {inv.status === 'cancelled' && inv.cancelReason && <div>Lý do hủy: {inv.cancelReason}</div>}
        </div>
      )}
      {canRequest && !open && (
        <button type='button' className='btn btn-sm btn-outline-info' onClick={() => setOpen(true)}>Yêu cầu xuất hóa đơn VAT</button>
      )}
      {canRequest && open && (
        <form onSubmit={submit}>
          <select style={input} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            <option value='personal'>Cá nhân</option>
            <option value='company'>Công ty</option>
          </select>
          <input style={input} placeholder={company ? 'Tên công ty' : 'Họ tên người mua'} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          {company && <input style={input} placeholder='Mã số thuế (10 số)' value={form.taxCode} onChange={(e) => setForm({ ...form, taxCode: e.target.value })} required />}
          {company && <input style={input} placeholder='Địa chỉ công ty' value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} required />}
          <input style={input} type='email' placeholder='Email nhận hóa đơn (không bắt buộc)' value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <button type='submit' className='btn btn-sm btn-info me-2' disabled={busy}>Gửi yêu cầu</button>
          <button type='button' className='btn btn-sm btn-outline-secondary' onClick={() => setOpen(false)}>Đóng</button>
        </form>
      )}
    </div>
  )
}

export default EInvoicePanel
