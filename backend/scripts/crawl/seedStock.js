// Nhập kho mẫu cho các sản phẩm đang tồn 0: tạo phiếu nhập, tem đơn vị và cộng tồn như màn hình nhập hàng
// Dùng: node backend/scripts/crawl/seedStock.js [--qty=5-20] [--cost-ratio=0.85] [--apply]
import path from 'path'
import dotenv from 'dotenv'
import { fileURLToPath } from 'url'
import mongoose from 'mongoose'
import 'colors'
import connectDB from '../../config/db.js'
import Product from '../../models/productModel.js'
import StockImport from '../../models/stockImportModel.js'
import { nextLotCode } from '../../utils/orderCode.js'
import { ensureProductCode, createUnits } from '../../utils/units.js'
import { MAX_UNITS_PER_IMPORT } from '../../utils/unitCode.js'

const here = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(here, '../../../.env') })

const arg = (name, def) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] || def
const apply = process.argv.includes('--apply')
const [minQty, maxQty = minQty] = String(arg('qty', '5-20')).split('-').map(Number)
const ratio = Number(arg('cost-ratio', '0.85'))
const rand = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1))

const run = async () => {
  if (!(minQty >= 1) || !(maxQty >= minQty) || maxQty > MAX_UNITS_PER_IMPORT) throw new Error(`--qty không hợp lệ (1 đến ${MAX_UNITS_PER_IMPORT}, ví dụ 5-20)`)
  if (!(ratio > 0 && ratio <= 1.5)) throw new Error('--cost-ratio không hợp lệ (ví dụ 0.85)')
  await connectDB()

  const importedAt = new Date()
  const lotCode = apply ? await nextLotCode(importedAt) : '(lô mới)'
  const products = await Product.find({}).select('_id')
  let imports = 0
  let units = 0
  let skipped = 0

  for (const { _id } of products) {
    const pre = await Product.findById(_id).select('name productCode')
    if (apply) await ensureProductCode(pre)
    const p = await Product.findById(_id)
    const targets = p.colors.length ? p.colors.map((c) => ({ color: c.name, stock: c.countInStock, price: c.price > 0 ? c.price : p.price })) : [{ color: '', stock: p.countInStock, price: p.price }]

    for (const t of targets) {
      if (t.stock > 0 || (await StockImport.exists({ product: p._id, color: t.color }))) { skipped++; continue }
      const qty = rand(minQty, maxQty)
      const unitCost = Math.round((t.price * ratio) / 1000) * 1000
      console.log(`${apply ? 'Nhập' : 'Sẽ nhập'}: ${p.name} ${t.color} +${qty} giá nhập ${unitCost}`)
      if (!apply) { imports++; units += qty; continue }

      const session = await mongoose.startSession()
      session.startTransaction()
      try {
        const update = t.color ? { $inc: { 'colors.$[c].countInStock': qty, countInStock: qty } } : { $inc: { countInStock: qty } }
        const options = t.color ? { session, arrayFilters: [{ 'c.name': t.color }] } : { session }
        const res = await Product.updateOne({ _id: p._id }, update, options)
        if (res.modifiedCount !== 1) throw new Error('Không cập nhật được tồn kho')
        const [record] = await StockImport.create([{
          lotCode, product: p._id, productName: p.name, color: t.color, quantity: qty, unitCost, totalCost: qty * unitCost,
          supplier: 'Nhà cung cấp mẫu', note: 'Nhập kho mẫu sau khi crawl', importedAt, stockBefore: 0, stockAfter: qty,
        }], { session })
        await createUnits({ product: p, color: t.color, quantity: qty, lotCode, importRecord: record._id, importedAt, session })
        record.unitsGenerated = qty
        await record.save({ session })
        await session.commitTransaction()
        imports++
        units += qty
      } catch (e) {
        await session.abortTransaction()
        console.log(`  Lỗi ${p.name} ${t.color}: ${e.message}`)
      } finally {
        session.endSession()
      }
    }
  }
  console.log(`${apply ? 'Đã nhập' : 'Có thể nhập'} ${imports} phiếu, ${units} máy, bỏ qua ${skipped} màu đã có tồn hoặc đã có phiếu nhập`)
  await mongoose.disconnect()
}

run().catch((e) => {
  console.error(e.message)
  process.exit(1)
})