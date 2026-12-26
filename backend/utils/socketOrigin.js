// Chấp nhận kết nối cùng tên miền với web, tên miền khai báo trong CLIENT_URL, hoặc localhost khi phát triển
export const isAllowedOrigin = ({ origin, host, clientUrl = '', nodeEnv = '' }) => {
  if (!origin) return true
  let url
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (url.host === host) return true
  const listed = String(clientUrl).split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)
  if (listed.includes(url.origin)) return true
  if (nodeEnv === 'production') return false
  return ['localhost', '127.0.0.1', String(host || '').split(':')[0]].includes(url.hostname)
}
