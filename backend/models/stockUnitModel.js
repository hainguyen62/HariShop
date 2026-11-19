import mongoose from 'mongoose'

// Mỗi bản ghi là một chiếc máy có tem QR riêng
const stockUnitSchema = mongoose.Schema(
  {
    code:          { type: String, required: true, unique: true },
    product:       { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    productCode:   { type: String, required: true },
    color:         { type: String, default: '' },
    colorCode:     { type: String, default: '' },
    lotCode:       { type: String, default: '' },
    importRecord:  { type: mongoose.Schema.Types.ObjectId, ref: 'StockImport' },
    // in_stock: còn trong kho, sold: đã bán, void: hủy hoặc hỏng, mã không đổi
    status:        { type: String, enum: ['in_stock', 'sold', 'void', 'returned'], default: 'in_stock' },
    // IMEI hoặc serial của máy, dùng đối chiếu khi đổi trả và bảo hành
    imei:          { type: String, default: '', index: true },
    // demo: IMEI sinh cho dữ liệu mẫu, scan: quét khi nhập kho, manual: nhập tay khi kiểm tra
    imeiSource:    { type: String, enum: ['', 'demo', 'scan', 'manual'], default: '' },
    // Cách xử lý máy sau khi nhận lại từ khách
    disposition:   { type: String, enum: ['', 'restock', 'openbox', 'refurbish', 'return_supplier', 'scrap'], default: '' },
    soldOrder:     { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    soldAt:        { type: Date },
    note:          { type: String, default: '' },
    voidReason:    { type: String, default: '' },
  },
  { timestamps: true }
)

stockUnitSchema.index({ product: 1, color: 1, status: 1 })
stockUnitSchema.index({ lotCode: 1 })

const StockUnit = mongoose.model('StockUnit', stockUnitSchema)
export default StockUnit
