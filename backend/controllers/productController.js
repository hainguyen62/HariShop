import asyncHandler from 'express-async-handler'
import Product from '../models/productModel.js'
import Order from '../models/orderModel.js'
import { callAI } from '../utils/aiProvider.js'
import { dateRange, numRange, escapeRegex } from '../utils/listQuery.js'
import { buildKeywordFilter } from '../utils/productSearch.js'
import { nextProductCode } from '../utils/orderCode.js'
import { attachFlashSale, attachFlashSaleToList, normalizeFlashSale } from '../utils/flashSale.js'

const normalizeImagePath = (value, fallback = '') => {
  if (typeof value !== 'string' || !value) return fallback
  if (/^https?:\/\//i.test(value)) return value
  if (value.startsWith('/uploads/')) return value
  if (value.startsWith('uploads/')) return `/${value}`
  if (value.startsWith('/')) return value
  return `/uploads/${value}`
}

// GET /api/products: tìm kiếm, lọc, sắp xếp, phân trang
const getProducts = asyncHandler(async (req, res) => {
  const pageSize = 10
  const page = Number(req.query.pageNumber) || 1
  if (isNaN(page) || page < 1) {
    res.status(400)
    throw new Error('Invalid page number')
  }

  const validSorts = ['priceAsc', 'priceDesc', 'latest']
  const sort = req.query.sort || 'latest'
  if (!validSorts.includes(sort)) {
    res.status(400)
    throw new Error('Invalid sort parameter')
  }

  const minPrice = req.query.minPrice ? Number(req.query.minPrice) : undefined
  const maxPrice = req.query.maxPrice ? Number(req.query.maxPrice) : undefined

  if (
    (minPrice !== undefined && isNaN(minPrice)) ||
    (maxPrice !== undefined && isNaN(maxPrice))
  ) {
    res.status(400)
    throw new Error('Invalid price filter values')
  }

  const keyword = buildKeywordFilter(req.query.keyword)

  const brandFilter = req.query.brand
    ? { brand: { $regex: `^${req.query.brand}$`, $options: 'i' } }
    : {}

  // Lọc theo danh mục khi khách bấm vào gợi ý tìm kiếm
  const categoryFilter = req.query.category
    ? { category: { $regex: `^${req.query.category}$`, $options: 'i' } }
    : {}

  const priceFilter = {}
  if (minPrice !== undefined || maxPrice !== undefined) {
    priceFilter.price = {}
    if (minPrice !== undefined) priceFilter.price.$gte = minPrice
    if (maxPrice !== undefined) priceFilter.price.$lte = maxPrice
  }

  let sortOption = { createdAt: -1 }
  switch (sort) {
    case 'priceAsc':  sortOption = { price: 1 };  break
    case 'priceDesc': sortOption = { price: -1 }; break
    case 'latest':    sortOption = { createdAt: -1 }; break
  }

  const filter = { ...keyword, ...brandFilter, ...categoryFilter, ...priceFilter }

  // Lọc tồn kho (hết / sắp hết 1-5 / còn nhiều) và ngày tạo, dùng cho trang admin
  const stockPresets = { out: [0, 0], low: [1, 5], in: [6, undefined] }
  const preset = stockPresets[req.query.stockStatus]
  const hasExplicitStock = req.query.minStock || req.query.maxStock
  const stockRange = hasExplicitStock
    ? numRange(req.query.minStock, req.query.maxStock)
    : preset
      ? numRange(preset[0], preset[1])
      : null
  if (stockRange) filter.countInStock = stockRange
  const createdRange = dateRange(req.query.startDate, req.query.endDate)
  if (createdRange) filter.createdAt = createdRange

  const SORTABLE_PRODUCT_FIELDS = {
    name: 'name',
    price: 'price',
    category: 'category',
    brand: 'brand',
    countInStock: 'countInStock',
    rating: 'rating',
    createdAt: 'createdAt',
  }
  const requestedSortBy = req.query.sortBy
  const requestedOrder = req.query.order === 'asc' ? 1 : req.query.order === 'desc' ? -1 : null
  const columnSortField = SORTABLE_PRODUCT_FIELDS[requestedSortBy]
  const hasColumnSort = Boolean(columnSortField) && requestedOrder !== null

  const now = new Date()
  const aggregateSort = hasColumnSort
    ? { [columnSortField]: requestedOrder, _id: 1 }
    : {
        isCurrentlyOnSale: -1, // 1 = đang sale → lên đầu, 0 = không sale → xuống dưới
        ...sortOption,
      }

  const [totalCount, products] = await Promise.all([
    Product.countDocuments(filter),
    Product.aggregate([
      { $match: filter },
      {
        $addFields: {
          isCurrentlyOnSale: {
            $cond: [
              {
                $and: [
                  { $eq: ['$flashSale.isActive', true] },
                  { $gt: ['$flashSale.discountPercent', 0] },
                  { $lte: ['$flashSale.startsAt', now] },
                  { $gte: ['$flashSale.endsAt', now] },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
      { $sort: aggregateSort },
      { $skip: pageSize * (page - 1) },
      { $limit: pageSize },
    ]),
  ])

  res.status(200).json({
    success: true,
    products: attachFlashSaleToList(products),
    page,
    pages: Math.ceil(totalCount / pageSize) || 1,
    totalCount: totalCount || 0,
  })
})

const getProductById = asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id)
  if (product) {
    res.json(attachFlashSale(product.toObject()))
  } else {
    res.status(404)
    throw new Error('Product not found')
  }
})

const deleteProduct = asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id)
  if (product) {
    await product.deleteOne()
    res.json({ message: 'Product removed' })
  } else {
    res.status(404)
    throw new Error('Product not found')
  }
})

const getRelatedProducts = asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id).select('brand category price').lean()
  if (!product) {
    res.status(404)
    throw new Error('Product not found')
  }

  const candidates = await Product.find({
    _id: { $ne: product._id },
    $or: [{ brand: product.brand }, { category: product.category }],
  }).lean()

  const scored = candidates.map((p) => {
    let score = 0
    if (p.brand === product.brand) score += 2
    if (p.category === product.category) score += 2
    const priceDiffRatio = product.price > 0 ? Math.abs(p.price - product.price) / product.price : 1
    if (priceDiffRatio <= 0.3) score += 2
    else if (priceDiffRatio <= 0.6) score += 1
    return { product: p, score }
  })

  const similar = scored
    .sort((a, b) => b.score - a.score || (b.product.rating || 0) - (a.product.rating || 0))
    .slice(0, 8)
    .map((s) => s.product)

  const frequentlyBoughtRaw = await Order.aggregate([
    { $match: { isCancelled: { $ne: true }, 'orderItems.product': product._id } },
    { $unwind: '$orderItems' },
    { $match: { 'orderItems.product': { $ne: product._id } } },
    { $group: { _id: '$orderItems.product', count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 8 },
  ])

  const frequentlyBoughtIds = frequentlyBoughtRaw.map((r) => r._id)
  const frequentlyBoughtProductsRaw = frequentlyBoughtIds.length > 0
    ? await Product.find({ _id: { $in: frequentlyBoughtIds } }).lean()
    : []

  // Giữ đúng thứ tự xếp hạng theo tần suất mua cùng
  const frequentlyBoughtTogether = frequentlyBoughtIds
    .map((id) => frequentlyBoughtProductsRaw.find((p) => p._id.toString() === id.toString()))
    .filter(Boolean)

  res.json({
    similar: attachFlashSaleToList(similar),
    frequentlyBoughtTogether: attachFlashSaleToList(frequentlyBoughtTogether),
  })
})

const getPersonalizedProducts = asyncHandler(async (req, res) => {
  const userOrders = await Order.find({ user: req.user._id, isCancelled: { $ne: true } })
    .select('orderItems.product')
    .lean()

  const purchasedProductIds = new Set()
  userOrders.forEach((o) => (o.orderItems || []).forEach((item) => {
    if (item.product) purchasedProductIds.add(item.product.toString())
  }))

  if (purchasedProductIds.size === 0) {
    return res.json({ products: [] })
  }

  const purchasedProducts = await Product.find({ _id: { $in: [...purchasedProductIds] } })
    .select('brand category')
    .lean()

  const brandCount = {}
  const categoryCount = {}
  purchasedProducts.forEach((p) => {
    if (p.brand) brandCount[p.brand] = (brandCount[p.brand] || 0) + 1
    if (p.category) categoryCount[p.category] = (categoryCount[p.category] || 0) + 1
  })

  const topBrands = Object.entries(brandCount).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([b]) => b)
  const topCategories = Object.entries(categoryCount).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c]) => c)

  if (topBrands.length === 0 && topCategories.length === 0) {
    return res.json({ products: [] })
  }

  const recommendations = await Product.find({
    _id: { $nin: [...purchasedProductIds] },
    $or: [
      ...(topBrands.length > 0 ? [{ brand: { $in: topBrands } }] : []),
      ...(topCategories.length > 0 ? [{ category: { $in: topCategories } }] : []),
    ],
  })
    .sort({ rating: -1 })
    .limit(10)
    .lean()

  res.json({ products: recommendations })
})

// ═══════════════════ B5: Tóm tắt & phân tích đánh giá bằng AI ═══════════════════

const MIN_REVIEWS_FOR_SUMMARY = 3 // cần ít nhất 3 đánh giá mới đủ dữ liệu để AI tổng hợp
const MAX_SAMPLE_PER_RATING = 12  // tối đa 12 đánh giá / mỗi mức sao (1-5⭐) đưa vào mẫu cho AI

const selectRepresentativeSample = (reviews) => {
  const byRating = { 1: [], 2: [], 3: [], 4: [], 5: [] }
  reviews.forEach((r) => {
    const bucket = byRating[Math.round(r.rating)]
    if (bucket) bucket.push(r)
  })

  const sample = []
  Object.values(byRating).forEach((bucket) => {
    // Ưu tiên bình luận dài/chi tiết hơn (thường mang nhiều thông tin hữu ích hơn "tốt", "ok")
    bucket.sort((a, b) => (b.comment?.length || 0) - (a.comment?.length || 0))
    sample.push(...bucket.slice(0, MAX_SAMPLE_PER_RATING))
  })

  return sample
}

const buildReviewSummaryPrompt = (productName, reviewsText, isSampled, totalReviewCount, sampleSize) => `
Bạn là bộ máy tổng hợp đánh giá sản phẩm cho website bán điện thoại HariShop.
Dưới đây là ${isSampled
    ? `một MẪU ĐẠI DIỆN gồm ${sampleSize} đánh giá (được chọn lọc cân bằng theo từng mức sao) trong tổng số ${totalReviewCount} đánh giá THẬT`
    : `toàn bộ ${sampleSize} đánh giá THẬT`
  } của khách hàng về sản phẩm "${productName}". Hãy đọc và tổng hợp
thành 1 object JSON DUY NHẤT, KHÔNG kèm giải thích, KHÔNG dùng markdown/code fence (không có \`\`\`),
đúng cấu trúc sau:

{
  "summary": string,
  "pros": [ { "text": string, "mentions": number } ],
  "cons": [ { "text": string, "mentions": number } ]
}

Giải thích:
- "summary": 1-2 câu tổng quan ngắn gọn về cảm nhận chung của khách hàng.
- "pros": tối đa 4 ưu điểm nổi bật nhất được nhiều khách nhắc đến.
- "cons": tối đa 3 hạn chế nổi bật nhất (mảng RỖNG [] nếu không có hạn chế đáng kể nào).
- "text" mỗi mục ngắn gọn (dưới 12 từ), tiếng Việt, nêu đúng 1 ý cụ thể
  (vd "Pin trâu, dùng cả ngày không lo hết pin", "Camera chụp đêm chưa nét").
- "mentions": SỐ LƯỢNG đánh giá (đếm thật trong danh sách bên dưới, KHÔNG suy rộng ra tổng số
  ${totalReviewCount} đánh giá) có nhắc đến ý đó — không bịa số.
- CHỈ tổng hợp từ nội dung đánh giá thật bên dưới, tuyệt đối không suy diễn thêm điều khách không nói.
- Sắp xếp "pros" và "cons" theo "mentions" giảm dần.

DANH SÁCH ĐÁNH GIÁ (kèm số sao, đánh số thứ tự):
${reviewsText}
`.trim()

// GET /api/products/:id/review-summary: tóm tắt đánh giá bằng AI, chỉ tạo lại khi có review mới
const getReviewSummary = asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id).select('name reviews aiReviewSummary')
  if (!product) {
    res.status(404)
    throw new Error('Product not found')
  }

  const reviewCount = product.reviews.length

  if (reviewCount < MIN_REVIEWS_FOR_SUMMARY) {
    return res.json({
      available: false,
      reason: 'not_enough_reviews',
      minRequired: MIN_REVIEWS_FOR_SUMMARY,
      currentCount: reviewCount,
    })
  }

  // ── Dùng cache nếu chưa có đánh giá mới nào kể từ lần tổng hợp trước ──
  if (product.aiReviewSummary?.generatedAt && product.aiReviewSummary.reviewCountAtGeneration === reviewCount) {
    return res.json({
      available: true,
      summary: product.aiReviewSummary.summary,
      pros: product.aiReviewSummary.pros,
      cons: product.aiReviewSummary.cons,
      isSampled: product.aiReviewSummary.isSampled,
      sampleSize: product.aiReviewSummary.sampleSize,
      reviewCount,
      cached: true,
    })
  }

  const sampledReviews = selectRepresentativeSample(product.reviews)
  const isSampled = sampledReviews.length < reviewCount

  const reviewsText = sampledReviews
    .map((r, i) => `${i + 1}. [${r.rating}/5 sao] ${r.comment}`)
    .join('\n')

  const systemPrompt = buildReviewSummaryPrompt(product.name, reviewsText, isSampled, reviewCount, sampledReviews.length)

  const callAndParse = async () => {
    const text = await callAI(
      systemPrompt,
      [{ role: 'user', content: 'Hãy tổng hợp các đánh giá trên thành JSON theo đúng cấu trúc đã yêu cầu.' }],
      { maxTokens: 1000, checkLeak: false }
    )
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    return JSON.parse(jsonMatch ? jsonMatch[0] : text) // ném lỗi nếu không parse được
  }

  // Cho thử lại tối đa 3 lần trước khi báo lỗi
  const MAX_ATTEMPTS = 3
  let parsed
  let lastErr
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      parsed = await callAndParse()
      lastErr = null
      break
    } catch (err) {
      lastErr = err
      if (err.statusCode && err.statusCode !== 502) break // lỗi cấu hình/rate-limit hẳn — dừng sớm, không cố thêm
      console.warn(`⚠️ Tóm tắt đánh giá thất bại (lần ${attempt}/${MAX_ATTEMPTS}), ${attempt < MAX_ATTEMPTS ? 'đang thử lại...' : 'dừng lại.'}`)
    }
  }

  if (lastErr) {
    if (lastErr.statusCode) {
      res.status(lastErr.statusCode)
      throw lastErr
    }
    console.error('❌ Không tổng hợp được đánh giá sau khi thử lại (B5):', lastErr.message)
    res.status(502)
    throw new Error('AI không tổng hợp được đánh giá lúc này, vui lòng thử lại sau.')
  }

  const pros = Array.isArray(parsed.pros)
    ? parsed.pros
        .filter((p) => p && p.text)
        .slice(0, 4)
        .map((p) => ({ text: String(p.text).slice(0, 150), mentions: Number(p.mentions) || 0 }))
    : []

  const cons = Array.isArray(parsed.cons)
    ? parsed.cons
        .filter((c) => c && c.text)
        .slice(0, 3)
        .map((c) => ({ text: String(c.text).slice(0, 150), mentions: Number(c.mentions) || 0 }))
    : []

  const summary = typeof parsed.summary === 'string' ? parsed.summary.slice(0, 300) : ''

  product.aiReviewSummary = {
    summary,
    pros,
    cons,
    reviewCountAtGeneration: reviewCount,
    isSampled,
    sampleSize: sampledReviews.length,
    generatedAt: new Date(),
  }
  await product.save()

  res.json({ available: true, summary, pros, cons, isSampled, sampleSize: sampledReviews.length, reviewCount, cached: false })
})

const normalizeSpecs = (specs) => {
  if (!specs || typeof specs !== 'object') return {}
  return {
    ram:          specs.ram          ? String(specs.ram).trim()          : '',
    storage:      specs.storage      ? String(specs.storage).trim()      : '',
    battery:      specs.battery      ? Number(specs.battery) || 0        : 0,
    screenSize:   specs.screenSize   ? String(specs.screenSize).trim()   : '',
    screenType:   specs.screenType   ? String(specs.screenType).trim()   : '',
    camera:       specs.camera       ? String(specs.camera).trim()       : '',
    cameraFront:  specs.cameraFront  ? String(specs.cameraFront).trim()  : '',
    chip:         specs.chip         ? String(specs.chip).trim()         : '',
    os:           specs.os           ? String(specs.os).trim()           : '',
    sim:          specs.sim          ? String(specs.sim).trim()          : '',
    connectivity: specs.connectivity ? String(specs.connectivity).trim() : '',
  }
}

const createProduct = asyncHandler(async (req, res) => {
  const {
    name, price, weight, image, bannerImage, brand,
    warrantyMonths,
    category, description,
    colors,
    specs,
    flashSale,
    countInStock // fallback nếu không có colors
  } = req.body

  const product = new Product({
    name:        name        || 'Sample name',
    price:       price       || 0,
    weight:      weight      || 0,
    warrantyMonths: Number(warrantyMonths) || 12,
    user:        req.user._id,
    image:       normalizeImagePath(image, '/images/sample.jpg'),
    bannerImage: normalizeImagePath(bannerImage, ''),
    brand:       brand       || 'Sample brand',
    category:    category    || 'Sample category',
    numReviews:  0,
    description: description || 'Sample description',
    // Có màu thì tồn kho tự tính theo màu khi lưu
    colors:       Array.isArray(colors) && colors.length > 0 ? colors : [],
    countInStock: Array.isArray(colors) && colors.length > 0 ? 0 : (countInStock || 0),
    specs: normalizeSpecs(specs),
    flashSale: normalizeFlashSale(flashSale),
  })

  product.productCode = await nextProductCode(product.name)
  const createdProduct = await product.save()
  res.status(201).json(createdProduct)
})

const updateProduct = asyncHandler(async (req, res) => {
  const {
    name, price, weight, description,
    warrantyMonths,
    image, bannerImage, brand, category,
    colors,
    specs,
    flashSale,
    countInStock // fallback
  } = req.body

  const product = await Product.findById(req.params.id)

  if (product) {
    product.name        = name
    product.price       = price
    product.weight      = weight
    product.warrantyMonths = Number(warrantyMonths) || 12
    product.description = description
    product.image = normalizeImagePath(image, product.image)
    product.bannerImage = normalizeImagePath(bannerImage, '')
    product.brand       = brand
    product.category    = category

    // Có gửi màu thì tồn kho tự tính lại khi lưu
    if (Array.isArray(colors) && colors.length > 0) {
      product.colors = colors
      // countInStock sẽ được tính tự động bởi pre('save')
    } else {
      // Không có colors → dùng countInStock nhập tay
      product.colors       = []
      product.countInStock = countInStock
    }

    product.specs = normalizeSpecs(specs)

    product.flashSale = normalizeFlashSale(flashSale)

    const updatedProduct = await product.save()

    res.json(attachFlashSale(updatedProduct.toObject()))
  } else {
    res.status(404)
    throw new Error('Không tìm thấy sản phẩm')
  }
})

const createProductReview = asyncHandler(async (req, res) => {
  const { rating, comment } = req.body
  const product = await Product.findById(req.params.id)

  if (product) {
    const hasPurchased = await Order.exists({
      user: req.user._id,
      'orderItems.product': product._id,
      $or: [{ status: 'delivered' }, { isDelivered: true }],
    })

    if (!hasPurchased) {
      res.status(403)
      throw new Error('Bạn cần mua và nhận hàng thành công sản phẩm này trước khi có thể đánh giá.')
    }

    const alreadyReviewed = product.reviews.find(
      (r) => r.user.toString() === req.user._id.toString()
    )
    if (alreadyReviewed) {
      res.status(400)
      throw new Error('Sản Phẩm Đã Được Đánh Giá')
    }

    const review = {
      name:    req.user.name,
      rating:  Number(rating),
      comment,
      user:    req.user._id,
    }

    product.reviews.push(review)
    product.numReviews = product.reviews.length
    product.rating =
      product.reviews.reduce((acc, item) => acc + item.rating, 0) /
      product.reviews.length

    await product.save()
    res.status(201).json({ message: 'Review added' })
  } else {
    res.status(404)
    throw new Error('Không tìm thấy sản phẩm')
  }
})

const getTopProducts = asyncHandler(async (req, res) => {
  const products = await Product.find({}).sort({ rating: -1 }).limit(3).lean()
  res.status(200).json(attachFlashSaleToList(products))
})

const deleteProductReview = asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id)
  if (!product) {
    res.status(404)
    throw new Error('Không tìm thấy sản phẩm')
  }

  product.reviews = product.reviews.filter(
    (r) => r._id.toString() !== req.params.reviewId
  )
  product.numReviews = product.reviews.length
  product.rating =
    product.reviews.length > 0
      ? product.reviews.reduce((acc, item) => acc + item.rating, 0) /
        product.reviews.length
      : 0

  await product.save()
  res.json({ message: 'Đã xóa đánh giá' })
})

// GET /api/products/filter-options: hãng và danh mục cho ô lọc ở trang admin
const getFilterOptions = asyncHandler(async (req, res) => {
  const [brands, categories] = await Promise.all([
    Product.distinct('brand'),
    Product.distinct('category'),
  ])
  const clean = (arr) => arr.filter(Boolean).sort((a, b) => String(a).localeCompare(String(b), 'vi'))
  res.json({ brands: clean(brands), categories: clean(categories) })
})

// GET /api/products/brands: hãng đang có sản phẩm kèm số lượng, gộp khác biệt hoa thường
const getBrands = asyncHandler(async (req, res) => {
  const rows = await Product.find({ brand: { $nin: ['', null] } }).select('brand').lean()
  const groups = new Map()
  for (const { brand } of rows) {
    const name = String(brand).trim()
    if (!name || /^sample brand$/i.test(name)) continue
    const key = name.toLowerCase()
    const g = groups.get(key) || { count: 0, spellings: new Map() }
    g.count += 1
    g.spellings.set(name, (g.spellings.get(name) || 0) + 1)
    groups.set(key, g)
  }
  const list = [...groups.values()].map((g) => ({
    name: [...g.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0],
    count: g.count,
  }))
  list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'))
  res.json(list)
})

// Danh mục luôn có sẵn dù chưa có sản phẩm
const DEFAULT_CATEGORIES = ['Điện thoại', 'Phụ kiện', 'Khác']

// GET /api/products/categories: danh mục kèm số lượng, luôn có các danh mục mặc định
const getCategories = asyncHandler(async (req, res) => {
  const rows = await Product.find({ category: { $nin: ['', null] } }).select('category').lean()
  const groups = new Map()
  for (const { category } of rows) {
    const name = String(category).trim()
    if (!name || /^sample category$/i.test(name)) continue
    const g = groups.get(name.toLowerCase()) || { count: 0, spellings: new Map() }
    g.count += 1
    g.spellings.set(name, (g.spellings.get(name) || 0) + 1)
    groups.set(name.toLowerCase(), g)
  }
  const list = [...groups.values()].map((g) => ({
    name: [...g.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0],
    count: g.count,
  }))
  for (const name of DEFAULT_CATEGORIES) {
    if (!groups.has(name.toLowerCase())) list.push({ name, count: 0 })
  }
  const rank = (n) => DEFAULT_CATEGORIES.findIndex((d) => d.toLowerCase() === n.toLowerCase())
  const other = DEFAULT_CATEGORIES[DEFAULT_CATEGORIES.length - 1].toLowerCase()
  list.sort((a, b) => (a.name.toLowerCase() === other) - (b.name.toLowerCase() === other) || b.count - a.count || (rank(a.name) - rank(b.name)) || a.name.localeCompare(b.name, 'vi'))
  res.json(list)
})

export {
  getCategories,
  getBrands,
  getFilterOptions,
  getProducts,
  getProductById,
  deleteProduct,
  createProduct,
  updateProduct,
  createProductReview,
  getTopProducts,
  deleteProductReview,
  getRelatedProducts,
  getPersonalizedProducts,
  getReviewSummary,
}