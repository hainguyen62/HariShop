import axios from 'axios'
import { getApiError, saveBlob, readBlobError } from './invoiceActions'

const authConfig = (token, extra = {}) => ({ headers: { Authorization: `Bearer ${token}` }, ...extra })

const MISSING_API = 'Máy chủ chưa có API hóa đơn điện tử. Kiểm tra server.js đã có app.use(\'/api/einvoices\', eInvoiceRoutes) và đã khởi động lại backend.'

const wrap = async (promise, isValid) => {
  let data
  try {
    data = (await promise).data
  } catch (error) {
    throw new Error(getApiError(error))
  }
  if (typeof data === 'string' || data === undefined) throw new Error(MISSING_API)
  if (isValid && (!data || !isValid(data))) throw new Error(MISSING_API)
  return data
}

export const fetchEInvoiceOfOrder = (token, orderId) => wrap(axios.get(`/api/einvoices/order/${orderId}`, authConfig(token)))

export const requestEInvoice = (token, orderId, buyer) => wrap(axios.post(`/api/einvoices/order/${orderId}/request`, buyer, authConfig(token)))

export const fetchEInvoices = (token, params) => wrap(axios.get('/api/einvoices', authConfig(token, { params })), (d) => Array.isArray(d.items))

export const issueEInvoice = (token, id) => wrap(axios.post(`/api/einvoices/${id}/issue`, {}, authConfig(token)))

export const cancelEInvoice = (token, id, reason) => wrap(axios.put(`/api/einvoices/${id}/cancel`, { reason }, authConfig(token)))

export const downloadEInvoicePdf = async (token, inv) => {
  try {
    const { data } = await axios.get(`/api/einvoices/${inv._id}/pdf`, authConfig(token, { responseType: 'blob' }))
    saveBlob(data, `hoa-don-${inv.invoiceNo}.pdf`)
  } catch (error) {
    throw new Error(await readBlobError(error))
  }
}

export const fetchTaxSettings = (token) => wrap(axios.get('/api/einvoices/tax-settings', authConfig(token)), (d) => Array.isArray(d.rates))

export const saveTaxSettings = (token, body) => wrap(axios.put('/api/einvoices/tax-settings', body, authConfig(token)))

export const fetchVatSummary = (token, params) => wrap(axios.get('/api/einvoices/vat-summary', authConfig(token, { params })), (d) => Array.isArray(d.byRate))

export const downloadVatReport = async (token, params, label = '', format = 'xlsx') => {
  const ext = format === 'pdf' ? 'pdf' : 'xlsx'
  let res
  try {
    res = await axios.get('/api/einvoices/vat-summary/export', authConfig(token, { params: ext === 'pdf' ? { ...params, format: 'pdf' } : params, responseType: 'blob' }))
  } catch (error) {
    throw new Error(getApiError(error))
  }
  const url = window.URL.createObjectURL(res.data)
  const link = document.createElement('a')
  link.href = url
  link.download = `bao-cao-thue-gtgt${label ? `-${label.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '')}` : ''}.${ext}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.URL.revokeObjectURL(url)
}
