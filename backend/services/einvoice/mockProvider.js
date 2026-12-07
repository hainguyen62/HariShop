// Nhà cung cấp mô phỏng để chạy thử, hóa đơn không có giá trị pháp lý
import crypto from 'crypto'
import { mockInvoiceNo } from '../../utils/eInvoice.js'

export const name = 'mock'
export const isSimulated = true

export const issue = async ({ seq }) => ({
  templateCode: '1/MOCK',
  series: 'MK26E',
  invoiceNo: mockInvoiceNo(seq),
  lookupCode: crypto.randomBytes(6).toString('hex').toUpperCase(),
  issuedAt: new Date(),
})

export const cancel = async () => ({ cancelledAt: new Date() })
