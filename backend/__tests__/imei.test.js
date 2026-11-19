import { isValidImei, generateImei, generateUniqueImeis, compareImei } from '../utils/imei.js'

describe('IMEI', () => {
  it('chấp nhận IMEI mẫu hợp lệ theo Luhn', () => {
    expect(isValidImei('490154203237518')).toBe(true)
    expect(isValidImei('356938035643809')).toBe(true)
  })
  it('từ chối IMEI sai chữ số kiểm tra, sai độ dài hoặc có chữ', () => {
    expect(isValidImei('490154203237519')).toBe(false)
    expect(isValidImei('49015420323751')).toBe(false)
    expect(isValidImei('49015420323751a')).toBe(false)
    expect(isValidImei('')).toBe(false)
  })
  it('IMEI sinh ra luôn hợp lệ', () => {
    for (let i = 0; i < 200; i += 1) expect(isValidImei(generateImei('Apple'))).toBe(true)
  })
  it('sinh nhiều IMEI không trùng nhau và không trùng tập đã có', () => {
    const taken = new Set(['350000000000008'])
    const list = generateUniqueImeis(500, 'Samsung', taken)
    expect(new Set(list).size).toBe(500)
    expect(list.includes('350000000000008')).toBe(false)
  })
  it('so sánh IMEI', () => {
    expect(compareImei('490154203237518', '490154203237518')).toBe(true)
    expect(compareImei('490154203237518', '356938035643809')).toBe(false)
    expect(compareImei('', '356938035643809')).toBe(null)
    expect(compareImei('490154203237518', '')).toBe(null)
  })
})
