import express from 'express'
import { protect, admin } from '../middleware/authMiddleware.js'
import { createInbound, listInbound, cancelInbound } from '../controllers/inboundController.js'
import { getForecastOverview, getProductForecast, getForecastAdvice } from '../controllers/forecastController.js'

const router = express.Router()

router.get('/overview', protect, admin, getForecastOverview)
router.get('/product/:id', protect, admin, getProductForecast)
router.post('/advice', protect, admin, getForecastAdvice)
router.get('/inbound', protect, admin, listInbound)
router.post('/inbound', protect, admin, createInbound)
router.put('/inbound/:id/cancel', protect, admin, cancelInbound)

export default router
