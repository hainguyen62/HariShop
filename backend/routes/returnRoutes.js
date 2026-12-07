import express from 'express'
import multer from 'multer'
import { CloudinaryStorage } from 'multer-storage-cloudinary'
import cloudinary from '../config/cloudinary.js'
import { protect, admin } from '../middleware/authMiddleware.js'
import { checkRateLimit } from '../utils/rateLimit.js'
import {
  getPolicy, getEligibleUnits, getOrderImeis, createReturn, getMyReturns, setRefundAccount, setShipping, cancelMine, createPickup,
  listReturns, getReturn, updateStatus, saveInspection, completeReturn, markRefundPaid, saveManufacturer, getReturnStats,
} from '../controllers/returnController.js'

const router = express.Router()

const storage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder: 'harishop/returns',
    allowed_formats: ['jpg', 'jpeg', 'png'],
    transformation: [{ width: 1600, height: 1600, crop: 'limit', quality: 'auto' }],
    public_id: (req, file) => `return-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
  },
})

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/jpg|jpeg|png/.test(file.mimetype)) return cb(null, true)
    cb(new Error('Chỉ nhận ảnh jpg hoặc png'))
  },
})

router.get('/policy', getPolicy)
router.get('/my', protect, getMyReturns)
router.get('/eligible-units/:orderId', protect, getEligibleUnits)
router.get('/order-imeis/:orderId', protect, getOrderImeis)
router.get('/stats', protect, admin, getReturnStats)

router.post('/upload', protect, (req, res, next) => {
  if (!checkRateLimit(`return_upload_${req.user._id}`, 30, 60 * 60 * 1000)) {
    res.status(429)
    return next(new Error('Bạn tải ảnh quá nhanh, vui lòng thử lại sau ít phút.'))
  }
  next()
}, upload.single('image'), (req, res) => {
  if (!req.file) {
    res.status(400)
    throw new Error('Không có ảnh nào được tải lên.')
  }
  res.send(req.file.path)
})

router.route('/').post(protect, createReturn).get(protect, admin, listReturns)
router.put('/:id/shipping', protect, setShipping)
router.put('/:id/cancel', protect, cancelMine)
router.post('/:id/pickup', protect, admin, createPickup)
router.put('/:id/status', protect, admin, updateStatus)
router.put('/:id/inspection', protect, admin, saveInspection)
router.put('/:id/complete', protect, admin, completeReturn)
router.put('/:id/refund-paid', protect, admin, markRefundPaid)
router.put('/:id/manufacturer', protect, admin, saveManufacturer)
router.put('/:id/refund-account', protect, setRefundAccount)
router.get('/:id', protect, getReturn)

export default router
