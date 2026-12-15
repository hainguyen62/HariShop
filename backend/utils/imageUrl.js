import net from 'net'

// Kiểm tra link ảnh admin dán vào trước khi nhờ Cloudinary tải về, trả { ok, url, message }
export function validateImageUrl(input) {
  const raw = String(input || '').trim()
  if (!raw || raw.length > 2000) return { ok: false, message: 'Link ảnh không hợp lệ' }

  let u
  try {
    u = new URL(raw)
  } catch {
    return { ok: false, message: 'Link ảnh không hợp lệ' }
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, message: 'Chỉ nhận link http hoặc https' }
  if (u.username || u.password) return { ok: false, message: 'Link không được chứa tài khoản' }

  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.') && !net.isIP(host)) {
    return { ok: false, message: 'Không nhận link nội bộ' }
  }
  if (net.isIP(host)) return { ok: false, message: 'Hãy dùng link có tên miền, không dùng địa chỉ IP' }
  return { ok: true, url: u.toString() }
}
