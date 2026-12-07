import mongoose from 'mongoose'

// Đơn đặt hàng với nhà cung cấp, đã đặt nhưng chưa nhập kho. Dự báo trừ số này khỏi lượng cần nhập thêm.
const inboundOrderSchema = mongoose.Schema(
  {
    product:     { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    productName: { type: String, required: true },
    color:       { type: String, default: '' },
    quantity:    { type: Number, required: true, min: 1 },
    receivedQty: { type: Number, default: 0, min: 0 },
    expectedAt:  { type: Date },
    supplier:    { type: String, default: '' },
    note:        { type: String, default: '' },
    status:      { type: String, enum: ['open', 'received', 'cancelled'], default: 'open', index: true },
    createdBy:   { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
)

inboundOrderSchema.index({ product: 1, status: 1 })

const InboundOrder = mongoose.model('InboundOrder', inboundOrderSchema)
export default InboundOrder
