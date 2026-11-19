import { computeProfit, computeNetRevenue, computeShippingCost, COD_TRANSFER_FEE } from '../utils/reportData.js'

describe('computeProfit', () => {
  it('lợi nhuận = doanh thu - chi phí nhập, biên tính theo doanh thu', () => {
    expect(computeProfit(100000000, 60000000)).toEqual({ profit: 40000000, margin: 40 })
  })
  it('lỗ khi chi phí nhập lớn hơn doanh thu', () => {
    expect(computeProfit(50000000, 80000000)).toEqual({ profit: -30000000, margin: -60 })
  })
  it('doanh thu bằng 0 thì không có biên lợi nhuận', () => {
    expect(computeProfit(0, 5000000)).toEqual({ profit: -5000000, margin: null })
  })
  it('chịu được giá trị rỗng', () => {
    expect(computeProfit(undefined, undefined)).toEqual({ profit: 0, margin: null })
  })
  it('làm tròn biên 1 chữ số thập phân', () => {
    expect(computeProfit(3, 1).margin).toBe(66.7)
  })
})

describe('computeNetRevenue', () => {
  it('doanh thu thuần = doanh thu trừ tiền hoàn', () => {
    expect(computeNetRevenue(100000000, 20000000)).toBe(80000000)
  })
  it('lợi nhuận tính trên doanh thu thuần', () => {
    const net = computeNetRevenue(100000000, 20000000)
    expect(computeProfit(net, 60000000)).toEqual({ profit: 20000000, margin: 25 })
  })
  it('chịu được giá trị rỗng', () => {
    expect(computeNetRevenue(undefined, undefined)).toBe(0)
    expect(computeNetRevenue(5000000, undefined)).toBe(5000000)
  })
})

describe('computeShippingCost', () => {
  it('cộng cước đơn giao xong, đơn giao hỏng và phí chuyển khoản COD', () => {
    expect(computeShippingCost({ deliveredFee: 100000, codCount: 3, failedFee: 30000 })).toBe(130000 + 3 * COD_TRANSFER_FEE)
  })
  it('thiếu dữ liệu thì bằng 0', () => {
    expect(computeShippingCost({})).toBe(0)
  })
})
