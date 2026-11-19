import crypto from 'crypto'

// Chữ số kiểm tra Luhn của chuỗi số (không gồm chữ số cuối)
const luhnCheckDigit = (digits) => {
  let sum = 0
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 0) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return String((10 - (sum % 10)) % 10)
}

export const isValidImei = (value) => {
  const s = String(value || '').trim()
  return /^\d{15}$/.test(s) && luhnCheckDigit(s.slice(0, 14)) === s[14]
}

// 8 số đầu (TAC) giả lập theo hãng, chỉ dùng cho dữ liệu demo
const TAC_PREFIX = { apple: '35', samsung: '35', xiaomi: '86', oppo: '86', realme: '86', vivo: '86' }

export const generateImei = (brand = '') => {
  const prefix = TAC_PREFIX[String(brand).trim().toLowerCase()] || '35'
  let body = prefix
  while (body.length < 14) body += String(crypto.randomInt(0, 10))
  return body + luhnCheckDigit(body)
}

// Sinh n IMEI không trùng nhau và không trùng với tập đã có
export const generateUniqueImeis = (count, brand, taken = new Set()) => {
  const out = []
  const seen = new Set(taken)
  while (out.length < count) {
    const imei = generateImei(brand)
    if (seen.has(imei)) continue
    seen.add(imei)
    out.push(imei)
  }
  return out
}

// So sánh IMEI đã lưu với IMEI nhập khi kiểm tra: null khi chưa đủ dữ liệu để so
export const compareImei = (stored, entered) => {
  const a = String(stored || '').trim()
  const b = String(entered || '').trim()
  if (!a || !b) return null
  return a === b
}
