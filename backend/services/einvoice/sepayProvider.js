// Nhà cung cấp hóa đơn điện tử SePay eInvoice (sandbox hoặc production)
export const name = 'sepay'
export const isSimulated = false

const BASE = { sandbox: 'https://einvoice-api-sandbox.sepay.vn', production: 'https://einvoice-api.sepay.vn' }
const isSandbox = () => (process.env.SEPAY_EINVOICE_ENV || 'sandbox').trim().toLowerCase() !== 'production'
const baseUrl = () => (process.env.SEPAY_EINVOICE_BASE_URL || BASE[isSandbox() ? 'sandbox' : 'production']).replace(/\/+$/, '')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let tokenCache = { value: '', expiresAt: 0 }
let accountCache = { id: '', at: 0 }
export const resetCache = () => { tokenCache = { value: '', expiresAt: 0 }; accountCache = { id: '', at: 0 }; pdfCache.clear() }

const credentials = () => {
  const id = process.env.SEPAY_EINVOICE_CLIENT_ID
  const secret = process.env.SEPAY_EINVOICE_CLIENT_SECRET
  if (!id || !secret) throw new Error('Chưa cấu hình SePay eInvoice (SEPAY_EINVOICE_CLIENT_ID, SEPAY_EINVOICE_CLIENT_SECRET)')
  return { id, secret }
}

const apiError = (res, body) => {
  console.error('SePay phản hồi lỗi:', res.status, JSON.stringify(body))
  const msg = body?.message || body?.error?.message || body?.error || body?.code || `HTTP ${res.status}`
  return Object.assign(new Error(`SePay: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`), { status: res.status })
}

const rawFetch = async (path, { method = 'GET', headers = {}, body, timeout } = {}) => {
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout || Number(process.env.SEPAY_EINVOICE_TIMEOUT_MS) || 20000),
  })
  const data = await res.json().catch(() => null)
  return { res, data }
}

const getToken = async (force = false) => {
  if (!force && tokenCache.value && Date.now() < tokenCache.expiresAt) return tokenCache.value
  const { id, secret } = credentials()
  const { res, data } = await rawFetch('/v1/token', { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` } })
  const token = data?.data?.access_token
  if (!res.ok || !token) throw apiError(res, data)
  const ttl = Number(data.data.expires_in) || 86400
  tokenCache = { value: token, expiresAt: Date.now() + Math.max(60, ttl - 300) * 1000 }
  return token
}

// Gọi API có Bearer token, gặp 401 thì lấy token mới và thử một lần nữa
const call = async (path, opts = {}) => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await getToken(attempt > 0)
    const { res, data } = await rawFetch(path, { ...opts, headers: { ...opts.headers, Authorization: `Bearer ${token}` } })
    if (res.status === 401 && attempt === 0) continue
    return { res, data }
  }
  throw new Error('SePay: không xác thực được')
}

const getAccountId = async () => {
  if (process.env.SEPAY_EINVOICE_PROVIDER_ACCOUNT_ID) return process.env.SEPAY_EINVOICE_PROVIDER_ACCOUNT_ID
  if (accountCache.id && Date.now() - accountCache.at < 3600e3) return accountCache.id
  const { res, data } = await call('/v1/provider-accounts?page=1&per_page=20')
  if (!res.ok) throw apiError(res, data)
  const items = data?.data?.items || []
  const acc = items.find((i) => i.active) || items[0]
  if (!acc) throw new Error('SePay: tài khoản chưa có nhà cung cấp hóa đơn nào, hãy tạo trong trang quản trị SePay')
  accountCache = { id: acc.id, at: Date.now() }
  return acc.id
}

const vnParts = (d) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((x) => [x.type, x.value]))
  return p
}
const vnDateTime = (d = new Date()) => { const p = vnParts(d); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}` }
const vnYY = (d = new Date()) => vnParts(d).year.slice(2)

const round2 = (n) => Math.round(n * 100) / 100

// Đổi dòng hóa đơn của HariShop sang định dạng SePay, giá gửi lên là giá chưa thuế
export const mapItems = (lines, plain) => {
  const items = []
  lines.forEach((l, i) => {
    const qty = Number(l.qty) || 1
    if (l.gross < 0) {
      items.push({ line_number: i + 1, line_type: 3, item_name: l.name, before_discount_and_tax_amount: plain ? Math.abs(l.gross) : Math.abs(l.net), tax_rate: plain ? undefined : l.vatRate, tax_amount: plain ? undefined : Math.abs(l.vat) })
      return
    }
    const base = plain ? l.gross : l.net
    items.push({
      line_number: i + 1, line_type: 1, item_code: l.code || `HH${String(i + 1).padStart(3, '0')}`, item_name: l.name, unit: 'Cái',
      quantity: qty, unit_price: round2(base / qty),
      ...(plain ? {} : { tax_rate: l.vatRate, tax_amount: l.vat }),
    })
  })
  return items
}

export const buildPayload = ({ invoice, order, referenceCode, accountId, now = new Date() }) => {
  const plain = invoice.vatMode === 'none'
  const b = invoice.buyer || {}
  const company = b.type === 'company'
  return {
    template_code: (plain ? process.env.SEPAY_EINVOICE_TEMPLATE_SALES : process.env.SEPAY_EINVOICE_TEMPLATE_VAT) || (plain ? '2' : '1'),
    invoice_series: process.env.SEPAY_EINVOICE_SERIES || `C${vnYY(now)}`,
    issued_date: vnDateTime(now),
    currency: 'VND',
    provider_account_id: accountId,
    is_draft: false,
    reference_code: referenceCode,
    ...(process.env.SEPAY_EINVOICE_SELLER_STORE_XID ? { seller_store_xid: process.env.SEPAY_EINVOICE_SELLER_STORE_XID } : {}),
    payment_method: String(order?.paymentMethod || '').toLowerCase() === 'cod' ? 'TM' : 'CK',
    buyer: {
      type: company ? 'company' : 'personal',
      name: b.name,
      ...(company ? { legal_name: b.name, tax_code: b.taxCode } : {}),
      address: b.address || '',
      email: b.email || '',
    },
    items: mapItems(invoice.lines || [], plain),
    total_amount: Math.round(invoice.totals?.gross || 0),
  }
}

const poll = async (trackingCode) => {
  const timeout = Number(process.env.SEPAY_POLL_TIMEOUT_MS) || 45000
  const every = Number(process.env.SEPAY_POLL_INTERVAL_MS) || 2500
  const until = Date.now() + timeout
  for (;;) {
    const { res, data } = await call(`/v1/invoices/create/check/${encodeURIComponent(trackingCode)}`)
    if (!res.ok) throw apiError(res, data)
    const st = String(data?.data?.status || '').toLowerCase()
    if (st === 'success') return data.data
    if (st === 'failed') throw new Error(`SePay từ chối hóa đơn: ${data.data.message || 'không rõ lý do'}`)
    if (Date.now() >= until) throw new Error('SePay vẫn đang xử lý hóa đơn, hãy bấm phát hành lại sau ít phút')
    await sleep(every)
  }
}

// Tra theo reference_code để lần phát hành lại không tạo hóa đơn trùng
const findExisting = async (referenceCode) => {
  const { res, data } = await call(`/v1/invoices/${encodeURIComponent(referenceCode)}`)
  if (res.status === 404 || !res.ok) return null
  return data?.data || null
}

// SePay có thể trả ngày không kèm giờ hoặc dạng dd/mm/yyyy, ngày không đọc được thì lấy thời điểm hiện tại
export const parseIssuedDate = (value) => {
  const text = String(value || '').trim().replace(/^(\d{2})\/(\d{2})\/(\d{4})/, '$3-$2-$1')
  const m = text.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?\s*(Z|[+-]\d{2}:?\d{2})?$/i)
  const d = m ? new Date(`${m[1]}T${m[2] || '00:00:00'}${m[3] || '+07:00'}`) : new Date(text || NaN)
  return Number.isNaN(d.getTime()) ? new Date() : d
}

const toResult = (inv, payload, ref) => ({
  templateCode: payload.template_code,
  series: payload.invoice_series,
  invoiceNo: String(inv.invoice_number || ''),
  lookupCode: inv.lookup_code || inv.reference_code || payload.reference_code,
  issuedAt: parseIssuedDate(inv.issued_date),
  providerRef: ref,
  isSimulated: isSandbox(),
})

export const issue = async ({ invoice, order }) => {
  credentials()
  const accountId = await getAccountId()
  const baseRef = `HS-${String(invoice._id)}`
  const found = await findExisting(baseRef)
  const reuse = found && String(found.status).toLowerCase() === 'issued' && found.invoice_number && found.invoice_number !== '0'
  const referenceCode = found && !reuse ? `${baseRef}-${Date.now().toString(36)}` : baseRef
  const payload = buildPayload({ invoice, order, referenceCode, accountId })
  if (reuse) return toResult(found, { ...payload, reference_code: baseRef }, baseRef)

  const { res, data } = await call('/v1/invoices/create', { method: 'POST', body: payload })
  const tracking = data?.data?.tracking_code
  if (!res.ok || !tracking) throw apiError(res, data)
  const done = await poll(tracking)
  return toResult(done.invoice || done, payload, tracking)
}

// SePay chưa có API hủy hóa đơn đã phát hành, nên mặc định chặn để tránh lệch với phía thuế
export const cancel = async () => {
  if (process.env.SEPAY_EINVOICE_ALLOW_LOCAL_CANCEL === 'true') return { cancelledAt: new Date() }
  throw new Error('SePay chưa có API hủy hóa đơn, hãy hủy hoặc lập hóa đơn thay thế trên trang quản trị SePay')
}

const pdfCache = new Map()
const isTimeout = (e) => e?.name === 'TimeoutError' || e?.name === 'AbortError'

const fetchPdf = async (providerRef, timeout) => {
  const { res, data } = await call(`/v1/invoices/${encodeURIComponent(providerRef)}/download?type=pdf`, { timeout })
  const content = data?.data?.content
  if (res.ok && content) return Buffer.from(content, 'base64')
  const url = (await findExisting(providerRef))?.pdf_url
  if (!url) throw apiError(res, data)
  const file = await fetch(url, { signal: AbortSignal.timeout(timeout) })
  if (!file.ok) throw apiError(file, null)
  return Buffer.from(await file.arrayBuffer())
}

// Tải file PDF do SePay tạo, thử lại một lần khi quá hạn và nhớ kết quả 1 giờ để lần mở sau không phải chờ
export const downloadPdf = async (providerRef) => {
  const hit = pdfCache.get(providerRef)
  if (hit && Date.now() - hit.at < 3600e3) return hit.buf
  const timeout = Number(process.env.SEPAY_DOWNLOAD_TIMEOUT_MS) || 60000
  let buf
  for (let attempt = 0; !buf; attempt += 1) {
    try {
      buf = await fetchPdf(providerRef, timeout)
    } catch (e) {
      if (!isTimeout(e)) throw e
      if (attempt >= 1) throw new Error(`SePay không phản hồi trong ${Math.round(timeout / 1000)} giây khi tải file hóa đơn, hãy thử lại sau`)
    }
  }
  if (pdfCache.size >= 50) pdfCache.delete(pdfCache.keys().next().value)
  pdfCache.set(providerRef, { buf, at: Date.now() })
  return buf
}