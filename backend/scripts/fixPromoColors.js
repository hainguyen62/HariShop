// Gỡ các "màu" thực chất là khuyến mãi khỏi sản phẩm. Chạy từ backend/:  node scripts/fixPromoColors.js [--apply]
import 'colors'
import dotenv from 'dotenv'
import connectDB from '../config/db.js'
import Product from '../models/productModel.js'
import { NOT_COLOR } from '../utils/crawlParse.js'

dotenv.config()
const apply = process.argv.includes('--apply')

const run = async () => {
  await connectDB()
  const products = await Product.find({ 'colors.0': { $exists: true } })
  let changed = 0
  for (const p of products) {
    const bad = p.colors.filter((c) => NOT_COLOR.test(c.name || ''))
    if (!bad.length || bad.length === p.colors.length) continue
    changed++
    console.log(`${apply ? 'Gỡ' : 'Sẽ gỡ'} [${bad.map((c) => c.name).join(', ')}] khỏi ${p.name} | giá hiện ${p.price}`)
    if (apply) {
      p.colors = p.colors.filter((c) => !NOT_COLOR.test(c.name || ''))
      await p.save()
      console.log(`  giá mới ${p.price}`)
    }
  }
  console.log(`${apply ? 'Đã sửa' : 'Cần sửa'} ${changed} sản phẩm.${apply ? '' : ' Thêm --apply để ghi.'}`)
  process.exit(0)
}

run().catch((e) => { console.error(e); process.exit(1) })