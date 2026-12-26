import crypto from 'crypto'

const MAX_SKEW_SECONDS = 300

// Xác thực webhook SePay: chữ ký HMAC-SHA256 của `${timestamp}.${rawBody}`, chống replay trong 5 phút
// Thiếu SEPAY_SECRET chỉ được bỏ qua khi NODE_ENV là development hoặc test
export function verifySepaySignature({ headers = {}, rawBody = '', secret = '', nodeEnv = '', nowMs = Date.now() }) {
  const key = String(secret || '').trim()
  if (!key) {
    if (nodeEnv === 'development' || nodeEnv === 'test') return { ok: true, skipped: true }
    return { ok: false, reason: 'Server chưa cấu hình SEPAY_SECRET', misconfigured: true }
  }

  const signatureHeader = headers['x-sepay-signature'] || ''
  const timestampHeader = headers['x-sepay-timestamp'] || ''
  if (!signatureHeader || !timestampHeader) {
    return { ok: false, reason: 'Thiếu header X-SePay-Signature hoặc X-SePay-Timestamp' }
  }

  const timestamp = Number(timestampHeader)
  if (!Number.isFinite(timestamp) || Math.abs(nowMs / 1000 - timestamp) > MAX_SKEW_SECONDS) {
    return { ok: false, reason: 'Timestamp không hợp lệ hoặc đã hết hạn (lệch quá 5 phút)' }
  }

  const expected = 'sha256=' + crypto.createHmac('sha256', key).update(`${timestamp}.${rawBody}`).digest('hex')
  const sigBuf = Buffer.from(String(signatureHeader))
  const expBuf = Buffer.from(expected)
  const valid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)
  return valid ? { ok: true, skipped: false } : { ok: false, reason: 'Chữ ký không khớp' }
}
