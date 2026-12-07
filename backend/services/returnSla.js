import ReturnRequest from '../models/returnRequestModel.js'
import { OPEN_STATUSES } from '../utils/returnLogic.js'
import { SLA_OWNER_LABELS, STATUS_LABELS } from '../config/returnPolicy.js'
import { syncPickupStatus } from '../controllers/returnController.js'
import { createNotification } from '../controllers/notificationController.js'

// Báo admin một lần cho mỗi yêu cầu quá hạn, chỉ với bước thuộc về cửa hàng
export const checkOverdueReturns = async () => {
  const list = await ReturnRequest.find({
    status: { $in: OPEN_STATUSES },
    'sla.dueAt': { $lt: new Date() },
    'sla.owner': 'shop',
    'sla.overdueNotified': { $ne: true },
  }).select('code status sla item order')
  for (const r of list) {
    await createNotification({
      type: 'return_new',
      title: `Yêu cầu ${r.code} quá hạn xử lý`,
      message: `${STATUS_LABELS[r.status]} (${SLA_OWNER_LABELS[r.sla.owner]}): ${r.item?.name || ''}`,
      link: '/admin/returns',
      order: r.order,
    })
    r.sla.overdueNotified = true
    await r.save()
  }
  return list.length
}

// Đọc lại trạng thái các vận đơn GHN đang chờ lấy hoặc đang chạy
export const syncOpenPickups = async () => {
  const list = await ReturnRequest.find({ status: 'awaiting_device', 'shipping.ghnOrderCode': { $ne: '' }, 'shipping.ghnStatus': { $nin: ['delivered', 'returned', 'cancel'] } }).limit(100)
  for (const r of list) await syncPickupStatus(r, { force: true })
  return list.length
}

// Quét mỗi 30 phút, lần đầu sau 2 phút
export const startReturnSlaWatcher = (logger = console) => {
  const run = () => Promise.all([checkOverdueReturns(), syncOpenPickups()]).catch((e) => (logger.error || logger.log)(`[Return SLA] Lỗi: ${e.message}`))
  setTimeout(() => {
    run()
    setInterval(run, 30 * 60 * 1000)
  }, 2 * 60 * 1000)
}
