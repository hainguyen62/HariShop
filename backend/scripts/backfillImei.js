// Gán IMEI demo cho các máy chưa có IMEI. Chạy từ thư mục backend/:  node scripts/backfillImei.js
import 'colors'
import dotenv from 'dotenv'
import connectDB from '../config/db.js'
import StockUnit from '../models/stockUnitModel.js'
import Product from '../models/productModel.js'
import { generateUniqueImeis } from '../utils/imei.js'

dotenv.config()

const run = async () => {
  await connectDB()
  const taken = new Set((await StockUnit.find({ imei: { $ne: '' } }).select('imei').lean()).map((u) => u.imei))
  const units = await StockUnit.find({ $or: [{ imei: '' }, { imei: { $exists: false } }] }).select('_id product').lean()
  const brands = new Map((await Product.find({ _id: { $in: [...new Set(units.map((u) => String(u.product)))] } }).select('brand').lean()).map((p) => [String(p._id), p.brand]))
  const ops = units.map((u) => {
    const [imei] = generateUniqueImeis(1, brands.get(String(u.product)), taken)
    taken.add(imei)
    return { updateOne: { filter: { _id: u._id }, update: { $set: { imei, imeiSource: 'demo' } } } }
  })
  if (ops.length) await StockUnit.bulkWrite(ops)
  console.log(`Đã gán IMEI demo cho ${ops.length} máy.`)
  process.exit(0)
}

run().catch((e) => { console.error(e); process.exit(1) })