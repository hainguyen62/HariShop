import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Link } from 'react-router-dom'
import { useSelector } from 'react-redux'
import Loader from '../components/Loader'
import Message from '../components/Message'
import { KIND_LABELS, REASON_LABELS, money } from '../utils/returnLabels'

const box = { background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 14, padding: 20, marginBottom: 18 }
const input = { width: '100%', background: '#0f0f23', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 10, padding: '10px 14px', color: '#fff', fontSize: 14, outline: 'none' }
const label = { color: '#b8bcc8', fontSize: 13, marginBottom: 4, display: 'block' }
const h5 = { color: '#33FFCC', fontWeight: 700, marginBottom: 12, fontSize: 16 }

const ReturnRequestScreen = ({ match, history, location }) => {
  const orderId = match.params.id
  const itemParam = new URLSearchParams(location.search).get('item')
  const itemFilter = itemParam === null || itemParam === '' ? null : Number(itemParam)
  const { userInfo } = useSelector((state) => state.userLogin)
  const auth = { headers: { Authorization: `Bearer ${userInfo?.token}` } }

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [units, setUnits] = useState([])
  const [policy, setPolicy] = useState(null)
  const [selected, setSelected] = useState(null)
  const [kind, setKind] = useState('')
  const [reason, setReason] = useState('defect')
  const [conditions, setConditions] = useState([])
  const [description, setDescription] = useState('')
  const [media, setMedia] = useState([])
  const [uploading, setUploading] = useState(false)
  const [contact, setContact] = useState({ name: '', phone: '', email: '', address: '', bestTime: '' })
  const [method, setMethod] = useState('carrier')
  const [payment, setPayment] = useState('')
  const [account, setAccount] = useState({ bankName: '', accountNumber: '', accountHolder: '' })
  const [agree, setAgree] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const load = async () => {
      try {
        const [u, p, o] = await Promise.all([
          axios.get(`/api/returns/eligible-units/${orderId}`, auth),
          axios.get('/api/returns/policy'),
          axios.get(`/api/orders/${orderId}`, auth),
        ])
        setUnits(u.data)
        if (itemFilter !== null) {
          const usable = u.data.filter((x) => x.itemIndex === itemFilter && (x.returnOk || x.warrantyOk) && !x.openRequest)
          if (usable.length === 1) {
            setSelected(usable[0])
            setKind(usable[0].returnOk ? 'return' : 'warranty')
          }
        }
        setPolicy(p.data)
        setPayment(o.data.paymentMethod || '')
        const a = o.data.shippingAddress || {}
        setContact({
          name: a.fullName || userInfo?.name || '',
          phone: a.phone || '',
          email: userInfo?.email || '',
          address: [a.detail, a.ward, a.district, a.province].filter(Boolean).join(', '),
          bestTime: '',
        })
      } catch (e) {
        setError(e.response?.data?.message || 'Không tải được dữ liệu đơn hàng')
      } finally {
        setLoading(false)
      }
    }
    load()
    // eslint-disable-next-line
  }, [orderId])

  const pick = (u) => {
    setSelected(u)
    setKind(u.returnOk ? 'return' : u.warrantyOk ? 'warranty' : '')
  }

  const toggleCondition = (code) =>
    setConditions((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]))

  const uploadHandler = async (e) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    setUploading(true)
    setError('')
    try {
      for (const f of files) {
        if (media.length >= 6) break
        const fd = new FormData()
        fd.append('image', f)
        const { data } = await axios.post('/api/returns/upload', fd, {
          headers: { ...auth.headers, 'Content-Type': 'multipart/form-data' },
        })
        setMedia((prev) => [...prev, data])
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Tải ảnh thất bại, ảnh chỉ nhận jpg hoặc png dưới 5MB')
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (!selected) return setError('Vui lòng chọn máy cần yêu cầu')
    if (!kind) return setError('Máy này hiện không đủ điều kiện đổi trả hoặc bảo hành')
    if (description.trim().length < 10) return setError('Vui lòng mô tả tình trạng máy (ít nhất 10 ký tự)')
    const needAccount = kind === 'return' && reason === 'changed_mind'
    const hasAccount = account.bankName.trim() && /^\d{6,20}$/.test(account.accountNumber.replace(/\s/g, '')) && account.accountHolder.trim()
    if (needAccount && !hasAccount) return setError('Vui lòng nhập đủ tài khoản nhận hoàn tiền (ngân hàng, số tài khoản 6 đến 20 chữ số, tên chủ tài khoản)')
    if (media.length === 0) return setError('Vui lòng đính kèm ít nhất một ảnh minh họa')
    if (!agree) return setError('Bạn cần đồng ý với chính sách bảo hành và đổi trả')

    setSubmitting(true)
    try {
      await axios.post('/api/returns', {
        orderId, unitId: selected.unitId, itemIndex: selected.itemIndex,
        kind, reason: kind === 'warranty' ? 'defect' : reason,
        conditions, description, media, contact, shipping: { method },
        refundAccount: account.accountNumber ? account : undefined,
      }, auth)
      history.push('/my-returns')
    } catch (err) {
      setError(err.response?.data?.message || 'Gửi yêu cầu thất bại, vui lòng thử lại')
      setSubmitting(false)
    }
  }

  if (loading) return <Loader />

  const shownUnits = itemFilter === null ? units : units.filter((u) => u.itemIndex === itemFilter)

  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }}>
      <Link to={`/order/${orderId}`} style={{ color: '#33FFCC', fontSize: 14 }}>
        <i className='fas fa-arrow-left me-2'></i>Quay lại đơn hàng
      </Link>
      <h2 style={{ color: '#fff', fontWeight: 700, margin: '12px 0 6px' }}>Yêu cầu đổi trả hoặc bảo hành</h2>
      <p style={{ color: '#8a8fa3', fontSize: 14, marginBottom: 20 }}>
        Xem <Link to='/chinh-sach-bao-hanh' style={{ color: '#33FFCC' }}>chính sách bảo hành và đổi trả</Link> trước khi gửi yêu cầu.
      </p>
      {error && <Message variant='danger'>{error}</Message>}

      <form onSubmit={submit}>
        <div style={box}>
          <div style={h5}>1. Chọn máy</div>
          {shownUnits.length === 0 && <div style={{ color: '#b8bcc8' }}>Đơn hàng này chưa có sản phẩm nào có thể yêu cầu.</div>}
          {shownUnits.map((u, i) => {
            const open = !!u.openRequest
            const usable = (u.returnOk || u.warrantyOk) && !open
            return (
              <label key={u.unitId || `${u.itemIndex}-${i}`} style={{
                display: 'flex', gap: 12, alignItems: 'center', padding: 10, marginBottom: 8, borderRadius: 10, cursor: usable ? 'pointer' : 'not-allowed',
                opacity: usable ? 1 : 0.55,
                border: `1px solid ${selected === u ? '#33FFCC' : 'rgba(255,255,255,0.1)'}`,
              }}>
                <input type='radio' name='unit' disabled={!usable} checked={selected === u} onChange={() => pick(u)} />
                <img src={u.image} alt='' style={{ width: 48, height: 48, objectFit: 'contain', background: '#0f0f23', borderRadius: 8 }} />
                <div style={{ flex: 1, color: '#fff', fontSize: 14 }}>
                  {u.name}{u.color ? ` (${u.color})` : ''}
                  <div style={{ color: '#8a8fa3', fontSize: 12 }}>
                    {u.unitCode ? `Mã máy ${u.unitCode} · ` : ''}{u.imei ? `IMEI ${u.imei} · ` : ''}{money(u.price)}
                  </div>
                  {open && <div style={{ color: '#ffd166', fontSize: 12 }}>Đã có yêu cầu {u.openRequest.code} đang xử lý</div>}
                  {!open && !usable && <div style={{ color: '#ff6b6b', fontSize: 12 }}>{u.warrantyReason || u.returnReason}</div>}
                </div>
              </label>
            )
          })}
        </div>

        {selected && (
          <>
            <div style={box}>
              <div style={h5}>2. Loại yêu cầu</div>
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 10 }}>
                {['return', 'warranty'].map((k) => {
                  const ok = k === 'return' ? selected.returnOk : selected.warrantyOk
                  return (
                    <label key={k} style={{ color: ok ? '#fff' : '#6b6f80' }}>
                      <input type='radio' name='kind' disabled={!ok} checked={kind === k} onChange={() => setKind(k)} className='me-2' />
                      {KIND_LABELS[k]}
                      {!ok && <span style={{ fontSize: 12 }}> ({k === 'return' ? selected.returnReason : selected.warrantyReason})</span>}
                    </label>
                  )
                })}
              </div>
              {kind === 'return' && (
                <>
                  <span style={label}>Lý do</span>
                  <select style={input} value={reason} onChange={(e) => setReason(e.target.value)}>
                    {Object.keys(REASON_LABELS).filter((r) => r !== 'other').map((r) => <option key={r} value={r}>{REASON_LABELS[r]}</option>)}
                  </select>
                  {reason === 'changed_mind' && policy && (
                    <div style={{ color: '#ffd166', fontSize: 13, marginTop: 8 }}>
                      Đổi ý có thể bị trừ phí từ {policy.policy.feeSealedPercent}% đến {policy.policy.feeOpenedPercent}% giá máy tùy tình trạng, cộng các khoản trừ nếu trầy xước hoặc thiếu phụ kiện. Khách chịu cước vận chuyển hai chiều.
                    </div>
                  )}
                </>
              )}
            </div>

            <div style={box}>
              <div style={h5}>3. Tình trạng máy</div>
              <div style={{ color: '#8a8fa3', fontSize: 13, marginBottom: 10 }}>
                Tick các tình trạng đang gặp. Các mục này chỉ để cửa hàng phân loại ban đầu, kết quả cuối cùng dựa trên kiểm tra thực tế.
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 6 }}>
                {(policy?.conditions || []).map((c) => (
                  <label key={c.code} style={{ color: '#d0d3dd', fontSize: 14 }}>
                    <input type='checkbox' className='me-2' checked={conditions.includes(c.code)} onChange={() => toggleCondition(c.code)} />
                    {c.label}
                  </label>
                ))}
              </div>
              <span style={{ ...label, marginTop: 14 }}>Mô tả chi tiết tình trạng (bắt buộc)</span>
              <textarea style={{ ...input, minHeight: 100 }} value={description} onChange={(e) => setDescription(e.target.value)}
                placeholder='Lỗi xuất hiện từ khi nào, trong hoàn cảnh nào, đã thử cách xử lý nào...' />
              <span style={{ ...label, marginTop: 14 }}>Ảnh minh họa (tối đa 6 ảnh jpg hoặc png, mỗi ảnh dưới 5MB)</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {media.map((url) => (
                  <div key={url} style={{ position: 'relative' }}>
                    <img src={url} alt='' style={{ width: 70, height: 70, objectFit: 'cover', borderRadius: 8 }} />
                    <button type='button' onClick={() => setMedia(media.filter((m) => m !== url))}
                      style={{ position: 'absolute', top: -6, right: -6, border: 'none', borderRadius: '50%', width: 20, height: 20, background: '#ff6b6b', color: '#fff', fontSize: 12, lineHeight: '20px', padding: 0 }}>×</button>
                  </div>
                ))}
                {media.length < 6 && <input type='file' accept='image/png,image/jpeg' multiple onChange={uploadHandler} disabled={uploading} style={{ color: '#b8bcc8' }} />}
                {uploading && <span style={{ color: '#b8bcc8', fontSize: 13 }}>Đang tải ảnh...</span>}
              </div>
            </div>

            <div style={box}>
              <div style={h5}>4. Thông tin liên hệ</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
                <div><span style={label}>Họ tên</span><input style={input} value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} /></div>
                <div><span style={label}>Số điện thoại</span><input style={input} value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} /></div>
                <div><span style={label}>Email</span><input style={input} value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} /></div>
                <div><span style={label}>Khung giờ tiện liên hệ</span><input style={input} placeholder='VD: sau 18h' value={contact.bestTime} onChange={(e) => setContact({ ...contact, bestTime: e.target.value })} /></div>
              </div>
              <span style={{ ...label, marginTop: 12 }}>Địa chỉ nhận máy sau khi xử lý</span>
              <input style={input} value={contact.address} onChange={(e) => setContact({ ...contact, address: e.target.value })} />
            </div>

            {kind === 'return' && (
              <div style={box}>
                <div style={h5}>Tài khoản nhận hoàn tiền{reason === 'changed_mind' ? '' : ' (không bắt buộc)'}</div>
                <div style={{ color: '#8a8fa3', fontSize: 13, marginBottom: 10 }}>
                  Tiền hoàn được chuyển khoản sau khi cửa hàng kiểm tra máy{payment === 'cod' ? ', đơn COD không có kênh hoàn tự động' : ''}. Tên chủ tài khoản phải trùng tên bạn đăng ký.
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                  <div><span style={label}>Ngân hàng</span><input style={input} value={account.bankName} onChange={(e) => setAccount({ ...account, bankName: e.target.value })} /></div>
                  <div><span style={label}>Số tài khoản</span><input style={input} inputMode='numeric' value={account.accountNumber} onChange={(e) => setAccount({ ...account, accountNumber: e.target.value.replace(/[^\d\s]/g, '') })} /></div>
                  <div><span style={label}>Tên chủ tài khoản</span><input style={input} value={account.accountHolder} onChange={(e) => setAccount({ ...account, accountHolder: e.target.value })} /></div>
                </div>
              </div>
            )}

            <div style={box}>
              <div style={h5}>5. Cách gửi máy</div>
              <label className='me-4' style={{ color: '#fff' }}>
                <input type='radio' className='me-2' checked={method === 'in_store'} onChange={() => setMethod('in_store')} />Mang đến cửa hàng
              </label>
              <label style={{ color: '#fff' }}>
                <input type='radio' className='me-2' checked={method === 'carrier'} onChange={() => setMethod('carrier')} />Gửi qua đơn vị vận chuyển
              </label>
              <div style={{ color: '#8a8fa3', fontSize: 13, marginTop: 8 }}>
                Với yêu cầu đổi trả do lỗi, sau khi cửa hàng duyệt, HariShop tạo vận đơn GHN và shipper đến lấy máy tại địa chỉ giao đơn gốc. Bạn xem mã vận đơn và ngày dự kiến lấy hàng tại trang "Yêu cầu của tôi". Với đổi ý hoặc bảo hành tính phí, bạn tự gửi và nhập mã vận đơn tại đó.
              </div>
              <div style={{ color: '#ffd166', fontSize: 13, marginTop: 8 }}>
                Nhớ quay video toàn bộ lúc đóng gói máy (thấy rõ máy, IMEI, phụ kiện và lúc dán kín thùng) để có bằng chứng nếu hàng hỏng hoặc thất lạc khi vận chuyển.
              </div>
            </div>

            <label style={{ color: '#d0d3dd', fontSize: 14, display: 'block', marginBottom: 14 }}>
              <input type='checkbox' className='me-2' checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              Tôi đã đọc và đồng ý với chính sách bảo hành và đổi trả của HariShop
            </label>
            <button type='submit' disabled={submitting} className='btn btn-primary' style={{ padding: '10px 28px', fontWeight: 600 }}>
              {submitting ? 'Đang gửi...' : 'Gửi yêu cầu'}
            </button>
          </>
        )}
      </form>
    </div>
  )
}

export default ReturnRequestScreen
