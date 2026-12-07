import axios from 'axios'
import { getApiError, saveBlob, readBlobError } from './invoiceActions'

const authConfig = (token, extra = {}) => ({ headers: { Authorization: `Bearer ${token}` }, ...extra })

const wrap = async (promise) => {
  try {
    return (await promise).data
  } catch (error) {
    throw new Error(getApiError(error))
  }
}

export const fetchEInvoiceOfOrder = (token, orderId) => wrap(axios.get(`/api/einvoices/order/${orderId}`, authConfig(token)))

export const requestEInvoice = (token, orderId, buyer) => wrap(axios.post(`/api/einvoices/order/${orderId}/request`, buyer, authConfig(token)))

export const fetchEInvoices = (token, params) => wrap(axios.get('/api/einvoices', authConfig(token, { params })))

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

export const fetchTaxSettings = (token) => wrap(axios.get('/api/einvoices/tax-settings', authConfig(token)))

export const saveTaxSettings = (token, body) => wrap(axios.put('/api/einvoices/tax-settings', body, authConfig(token)))
