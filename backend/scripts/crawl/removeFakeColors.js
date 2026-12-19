// Xóa các "màu" giả do crawl nhầm (khuyến mãi, tên máy) khỏi sản phẩm, mặc định chỉ liệt kê, thêm --apply mới ghi thật
// Sản phẩm mà mọi màu đều giả (máy ngừng bán) chỉ bị xóa khi thêm --delete-empty và chưa có đơn hàng nào
import path from 'path'
import dotenv from 'dotenv'
import { fileURLToPath } from 'url'
import mongoose from 'mongoose'
import 'colors'
import connectDB from '../../config/db.js'
import Product from '../../models/productModel.js'
import Order from '../../models/orderModel.js'
import StockImport from '../../models/stockImportModel.js'
import StockUnit from '../../models/stockUnitModel.js'

const here = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(here, '../../../.env') })

const BOGUS = /tặng|phiếu|pmh|voucher|gói cước|lên đời|chỉ từ|đến$|^(oppo|samsung|xiaomi|realme|iphone|apple|vivo|tecno|sony|nubia)\b/i
const apply = process.argv.includes('--apply')
const delEmpty = process.argv.includes('--delete-empty')

const run = async () => {
  await connectDB()
  let removed = 0
  for (const p of await Product.find({}).select('name colors')) {
    const fake = p.colors.filter((c) => BOGUS.test(c.name))
    if (!fake.length) continue
    if (fake.length === p.colors.length) {
      const ordered = await Order.exists({ 'orderItems.product': p._id })
      const tag = !delEmpty ? 'Máy ngừng bán, thêm --delete-empty để xóa' : ordered ? 'Đã có đơn hàng, giữ lại' : `${apply ? 'Xóa sản phẩm' : 'Sẽ xóa sản phẩm'}`
      console.log(`${tag}: ${p.name} | ${fake.map((c) => c.name).join(' ; ')}`)
      if (delEmpty && !ordered && apply) {
        await StockUnit.deleteMany({ product: p._id })
        await StockImport.deleteMany({ product: p._id })
        await Product.deleteOne({ _id: p._id })
      }
      continue
    }
    const used = fake.filter((c) => c.countInStock > 0)
    if (used.length) {
      console.log(`Bỏ qua (màu giả đang có tồn kho): ${p.name} | ${used.map((c) => c.name).join(' ; ')}`)
      continue
    }
    console.log(`${apply ? 'Xóa' : 'Sẽ xóa'}: ${p.name} | ${fake.map((c) => c.name).join(' ; ')}`)
    if (apply) await Product.updateOne({ _id: p._id }, { $pull: { colors: { _id: { $in: fake.map((c) => c._id) } } } })
    removed += fake.length
  }
  console.log(`${apply ? 'Đã xóa' : 'Có thể xóa'} ${removed} màu giả`)
  await mongoose.disconnect()
}

run().catch((e) => {
  console.error(e.message)
  process.exit(1)
})