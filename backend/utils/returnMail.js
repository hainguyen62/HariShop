import createTransporter from '../config/emailConfig.js'
import User from '../models/userModel.js'
import { STATUS_LABELS } from '../config/returnPolicy.js'

const NEXT_STEP = {
  contacted: 'Cửa hàng đã liên hệ. Bạn vào mục Yêu cầu của tôi để nhập mã vận đơn hoặc mang máy đến cửa hàng.',
  awaiting_device: 'Cửa hàng đang chờ nhận máy từ bạn.',
  received: 'Cửa hàng đã nhận máy và sẽ kiểm tra trong 1 đến 3 ngày.',
  inspected: 'Đã có kết quả kiểm tra, bạn xem chi tiết trong mục Yêu cầu của tôi.',
  awaiting_manufacturer: 'Máy đang chờ hãng thẩm định, cửa hàng sẽ báo khi có kết quả.',
  approved: 'Yêu cầu đã được chấp thuận. Nếu có hoàn tiền, hãy kiểm tra thông tin tài khoản nhận tiền.',
  completed: 'Yêu cầu đã hoàn tất.',
  rejected: 'Yêu cầu không được chấp thuận, xem lý do trong mục Yêu cầu của tôi.',
  cancelled: 'Yêu cầu đã được hủy.',
}

export const buildReturnMail = (request, title) => {
  const status = STATUS_LABELS[request.status] || request.status
  const step = NEXT_STEP[request.status] || ''
  const text = [
    `Xin chào ${request.contact?.name || 'bạn'},`,
    '',
    `Yêu cầu ${request.code} (${request.item?.name || ''}) vừa cập nhật: ${title}.`,
    `Trạng thái hiện tại: ${status}.`,
    step,
    '',
    'Bạn xem chi tiết tại mục Đổi trả và bảo hành trên HariShop.',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n')
  const html = text.split('\n').map((l) => (l ? `<p style="margin:0 0 8px">${l}</p>` : '')).join('')
  return { subject: `[HariShop] Yêu cầu ${request.code}: ${title}`, text, html }
}

// Gửi email cho khách, bỏ qua khi chưa cấu hình Gmail; lỗi gửi không làm hỏng luồng xử lý
export const sendReturnMail = async (request, title) => {
  try {
    if (!(process.env.GMAIL_USER || '').trim() || !(process.env.GMAIL_APP_PASSWORD || '').trim()) return false
    let to = request.contact?.email
    if (!to) {
      const user = await User.findById(request.user).select('email').lean()
      to = user?.email
    }
    if (!to) return false
    const { subject, text, html } = buildReturnMail(request, title)
    await createTransporter().sendMail({ from: `HariShop <${process.env.GMAIL_USER.trim()}>`, to, subject, text, html })
    return true
  } catch (err) {
    console.error('⚠️ Lỗi gửi email đổi trả:', err.message)
    return false
  }
}
