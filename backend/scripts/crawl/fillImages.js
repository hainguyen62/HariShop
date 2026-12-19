// Tải ảnh sản phẩm đã crawl lên Cloudinary và gắn vào sản phẩm, mặc định chỉ liệt kê, thêm --apply mới ghi thật
import fs from 'fs'
import path from 'path'
import dotenv from 'dotenv'
import { fileURLToPath } from 'url'
import mongoose from 'mongoose'
import 'colors'
import connectDB from '../../config/db.js'
import cloudinary, { configureCloudinary } from '../../config/cloudinary.js'
import Product from '../../models/productModel.js'
import { normalizeForSearch } from '../../utils/vietnameseNormalize.js'

const here = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(here, '../../../.env') })

const FILE = path.join(here, '..', '..', 'data', 'crawled', 'products.json')
const PLACEHOLDER = '/images/placeholder.svg'
const apply = process.argv.includes('--apply')
const force = process.argv.includes('--force')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const slugify = (t) => normalizeForSearch(t).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

const candidates = (raw) => {
  if (!raw || /no_selection/i.test(raw) || !/\.(jpe?g|png|webp)(\?|$)/i.test(raw)) return []
  const fixed = raw.replace('/media//', '/media/catalog/product/')
  const full = fixed.replace(/\/\d+x\//, '/x/')
  return [...new Set([full, fixed])]
}

const run = async () => {
  if (!fs.existsSync(FILE)) throw new Error(`Chưa có ${FILE}, hãy chạy crawl trước`)
  const bySource = new Map(JSON.parse(fs.readFileSync(FILE, 'utf8')).map((i) => [normalizeForSearch(i.name), i]))
  if (apply) configureCloudinary()
  await connectDB()

  const products = await Product.find({}).select('name image colors')
  const cache = new Map()
  let colorDone = 0
  let done = 0
  let missing = 0
  let failed = 0
  for (const p of products) {
    const item = bySource.get(normalizeForSearch(p.name))
    const colorSrc = new Map((item?.colors || []).filter((c) => c.image).map((c) => [normalizeForSearch(c.name), c.image]))
    const needs = force || !p.image || p.image === PLACEHOLDER
    if (apply && colorSrc.size) {
      for (const c of p.colors) {
        const src = colorSrc.get(normalizeForSearch(c.name))
        const own = !c.image || c.image === p.image || /\/harishop\/(products|colors)\//.test(c.image)
        if (!src || !own) continue
        try {
          if (!cache.has(src)) {
            const id = `harishop/colors/${slugify(path.basename(src).replace(/\.[a-z]+$/i, ''))}`
            const r = await cloudinary.uploader.upload(src, { public_id: id, overwrite: true, invalidate: true, transformation: [{ width: 1200, height: 1200, crop: 'limit' }] })
            cache.set(src, r.secure_url)
            await sleep(300)
          }
          await Product.updateOne(
            { _id: p._id },
            { $set: { 'colors.$[c].image': cache.get(src) } },
            { arrayFilters: [{ 'c.name': c.name }] }
          )
          colorDone++
        } catch (e) {
          console.log(`  Lỗi ảnh màu ${p.name} / ${c.name}: ${e.message}`)
        }
      }
    }
    if (!needs) continue
    const firstColor = [...colorSrc.values()][0]
    const urls = candidates(item?.sourceImage).length ? candidates(item.sourceImage) : firstColor ? [firstColor] : []
    if (!urls.length) {
      console.log(`Không có link ảnh hợp lệ: ${p.name}`)
      missing++
      continue
    }
    console.log(`${apply ? 'Tải' : 'Sẽ tải'}: ${p.name} <- ${urls[0]}`)
    if (!apply) continue
    let up = null
    for (const src of urls) {
      try {
        up = await cloudinary.uploader.upload(src, {
          public_id: `harishop/products/${slugify(p.name)}`,
          overwrite: true,
          invalidate: true,
          allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
          transformation: [{ width: 1200, height: 1200, crop: 'limit' }],
        })
        if (src !== urls[0]) console.log('  Dùng link dự phòng')
        break
      } catch (e) {
        console.log(`  Lỗi (${src}): ${e.message}`)
      }
    }
    if (!up) {
      failed++
      continue
    }
    const set = { image: up.secure_url }
    const opts = {}
    if (p.colors.length) {
      set['colors.$[c].image'] = up.secure_url
      opts.arrayFilters = [{ 'c.image': { $in: ['', null, p.image] } }]
    }
    await Product.updateOne({ _id: p._id }, { $set: set }, opts)
    done++
    await sleep(300)
  }
  console.log(`${apply ? 'Đã gắn ảnh' : 'Có thể gắn ảnh'}: ${apply ? done : products.length - missing}, ảnh theo màu ${colorDone}, thiếu link ${missing}, lỗi ${failed}`)
  await mongoose.disconnect()
}

run().catch((e) => {
  console.error(e.message)
  process.exit(1)
})