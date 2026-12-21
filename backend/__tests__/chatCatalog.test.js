import { parseBudget, parseGB, prepareCatalog, selectCatalog, buildCatalogText, buildQueryContext, formatCompactProduct } from '../utils/chatCatalog.js'

const mk = (i, o = {}) => ({
  _id: `64b0000000000000000${String(i).padStart(5, '0')}`,
  name: `Phone ${i}`, brand: 'Generic', category: 'Điện thoại', price: 5e6 + i * 1e5,
  countInStock: 5, colors: [], specs: {}, rating: 0, numReviews: 0, ...o,
})

describe('parseBudget', () => {
  it('đọc các cách viết ngân sách thường gặp', () => {
    expect(parseBudget('tầm 10 triệu')).toMatchObject({ min: 7.5e6, max: 12.5e6 })
    expect(parseBudget('máy 10tr pin trâu')).toMatchObject({ min: 7.5e6, max: 12.5e6 })
    expect(parseBudget('dưới 8 triệu')).toMatchObject({ min: 0, max: 8e6 })
    expect(parseBudget('trên 20 triệu')).toMatchObject({ min: 20e6, max: 0 })
    expect(parseBudget('3tr5')).toMatchObject({ min: 3.5e6 * 0.75, max: 3.5e6 * 1.25 })
    expect(parseBudget('từ 5 đến 8 triệu').min).toBeCloseTo(4.75e6)
    expect(parseBudget('từ 5 đến 8 triệu').max).toBeCloseTo(8.4e6)
    expect(parseBudget('khoảng 10.000.000đ')).toMatchObject({ min: 7.5e6, max: 12.5e6 })
  })
  it('không có ngân sách thì trả 0 và bỏ phần số khỏi từ khóa', () => {
    expect(parseBudget('camera đẹp nhất shop')).toMatchObject({ min: 0, max: 0 })
    expect(parseBudget('dưới 8 triệu samsung').rest).toBe('duoi samsung')
  })
  it('lấy ngân sách nhắc sau cùng', () => {
    expect(parseBudget('tầm 5 triệu . thôi tầm 10 triệu').max).toBe(12.5e6)
  })
})

describe('parseGB', () => {
  it('đổi TB sang GB', () => {
    expect(parseGB('1TB')).toBe(1024)
    expect(parseGB('512 GB')).toBe(512)
    expect(parseGB('')).toBe(0)
  })
})

describe('selectCatalog', () => {
  const products = Array.from({ length: 200 }, (_, i) => mk(i + 1))
  products[0] = mk(1, { name: 'Galaxy Old', brand: 'Samsung', price: 9.8e6 })
  products[1] = mk(2, { name: 'Pixel Pin Khủng', brand: 'Google', price: 4e6, specs: { battery: 7000 } })
  products[2] = mk(3, { name: 'Hết hàng X', brand: 'Samsung', price: 9.9e6, countInStock: 0 })
  const prepared = prepareCatalog(products)

  it('đưa tối đa 40 máy vào chi tiết, còn lại vào danh sách rút gọn, tổng đủ 200', () => {
    const sel = selectCatalog(prepared, { userText: 'tư vấn giúp mình', contextText: 'tư vấn giúp mình' })
    expect(sel.detailed.length).toBe(40)
    expect(sel.detailed.length + sel.compact.length + sel.omitted).toBe(200)
  })

  it('tìm được máy cũ nhất khi khách nêu tên máy', () => {
    const sel = selectCatalog(prepared, { userText: 'Galaxy Old', contextText: 'Galaxy Old' })
    expect(String(sel.detailed[0]._id)).toBe(products[0]._id)
  })

  it('lọc theo hãng và ngân sách', () => {
    const sel = selectCatalog(prepared, { userText: 'samsung tầm 10 triệu', contextText: 'samsung tầm 10 triệu' })
    expect(sel.detailed[0].name).toBe('Galaxy Old')
  })

  it('ưu tiên pin lớn khi khách hỏi pin trâu', () => {
    const sel = selectCatalog(prepared, { userText: 'pin trâu', contextText: 'pin trâu' })
    expect(sel.detailed[0].name).toBe('Pixel Pin Khủng')
  })

  it('máy hết hàng chỉ nằm trong danh sách rút gọn', () => {
    const sel = selectCatalog(prepared, { userText: 'Hết hàng X samsung', contextText: 'Hết hàng X samsung' })
    expect(sel.detailed.some((p) => p.name === 'Hết hàng X')).toBe(false)
    expect(sel.compact.some((p) => p.name === 'Hết hàng X')).toBe(true)
  })

  it('cắt danh sách rút gọn theo giới hạn và báo số máy bị bỏ', () => {
    const sel = selectCatalog(prepared, {}, 10, 50)
    expect(sel.detailed.length).toBe(10)
    expect(sel.compact.length).toBe(50)
    expect(sel.omitted).toBe(140)
  })
})

describe('buildCatalogText', () => {
  it('có tổng quan theo hãng, mục chi tiết và mục rút gọn', () => {
    const prepared = prepareCatalog(Array.from({ length: 60 }, (_, i) => mk(i + 1, { brand: i % 2 ? 'Apple' : 'Samsung' })))
    const text = buildCatalogText(selectCatalog(prepared, {}), prepared)
    expect(text).toContain('Tổng cộng 60 sản phẩm')
    expect(text).toContain('Apple: 30 sản phẩm')
    expect(text).toContain('SẢN PHẨM CHI TIẾT')
    expect(text).toContain('SẢN PHẨM KHÁC')
  })
  it('danh mục rỗng có thông báo riêng', () => {
    expect(buildCatalogText({ detailed: [], compact: [], omitted: 0 }, [])).toContain('chưa có sản phẩm')
  })
  it('dòng rút gọn ghi tình trạng hàng', () => {
    expect(formatCompactProduct(mk(1, { countInStock: 0 }))).toContain('hết hàng')
  })
})

describe('buildQueryContext', () => {
  it('lấy 3 tin gần nhất của khách và câu trả lời gần nhất của trợ lý, bỏ dòng SUGGEST', () => {
    const h = [
      { role: 'user', content: 'a' }, { role: 'assistant', content: 'Galaxy S25 hợp với bạn\n///SUGGEST:abc123///' },
      { role: 'user', content: 'máy đó có màu gì' },
    ]
    const ctx = buildQueryContext(h)
    expect(ctx.contextText).toContain('Galaxy S25')
    expect(ctx.contextText).not.toContain('SUGGEST')
    expect(ctx.userText).toBe('a . máy đó có màu gì')
  })
})
