import express from 'express'
import { protect, admin } from '../middleware/authMiddleware.js'
import { requestInvoice, getInvoiceOfOrder, issueInvoice, cancelInvoice, listInvoices, downloadPdf, getTaxSettings, updateTaxSettings, getVatSummary } from '../controllers/eInvoiceController.js'

const router = express.Router()

router.get('/', protect, admin, listInvoices)
router.get('/vat-summary', protect, admin, getVatSummary)
router.get('/tax-settings', protect, admin, getTaxSettings)
router.put('/tax-settings', protect, admin, updateTaxSettings)
router.get('/order/:orderId', protect, getInvoiceOfOrder)
router.post('/order/:orderId/request', protect, requestInvoice)
router.post('/:id/issue', protect, admin, issueInvoice)
router.put('/:id/cancel', protect, admin, cancelInvoice)
router.get('/:id/pdf', protect, downloadPdf)

export default router
