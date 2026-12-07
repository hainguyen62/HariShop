// Gọi API GHN dùng chung cho các luồng ngoài đơn hàng (đổi trả)
export const isGhnSandbox = () => (process.env.GHN_USE_SANDBOX || '').trim() === 'true'

const baseUrl = () => (isGhnSandbox()
  ? 'https://dev-online-gateway.ghn.vn/shiip/public-api'
  : 'https://online-gateway.ghn.vn/shiip/public-api')

const firstEnv = (keys) => {
  for (const k of keys) {
    const v = (process.env[k] || '').trim()
    if (v) return v
  }
  return ''
}

export const ghnCredentials = () => ({
  token: isGhnSandbox() ? firstEnv(['GHN_TOKEN_DEV']) : firstEnv(['GHN_TOKEN', 'TOKEN_GHN']),
  shopId: isGhnSandbox() ? firstEnv(['GHN_SHOP_ID_DEV']) : firstEnv(['GHN_SHOP_ID', 'ID_GHN']),
})

export async function ghnRequest(path, { method = 'POST', body } = {}) {
  const { token, shopId } = ghnCredentials()
  if (!token || !shopId) throw new Error('Chưa cấu hình tài khoản GHN')
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Token: token, ShopId: String(shopId) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || (data && data.code && Number(data.code) !== 200)) {
    throw new Error((data && data.message) || `GHN lỗi (${res.status})`)
  }
  return data
}
