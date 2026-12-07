import mongoose from 'mongoose'

const returnRequestSchema = mongoose.Schema(
  {
    code:   { type: String, required: true, unique: true },
    user:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    order:  { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    unit:   { type: mongoose.Schema.Types.ObjectId, ref: 'StockUnit' },
    item: {
      product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
      name:    String,
      color:   { type: String, default: '' },
      image:   { type: String, default: '' },
      price:   Number,
      paidPrice: Number,
    },
    kind:   { type: String, enum: ['return', 'warranty'], required: true },
    reason: { type: String, enum: ['defect', 'wrong_item', 'transit_damage', 'changed_mind', 'other'], default: 'defect' },
    conditions:  [{ type: String }],
    prelimGroup: { type: String, default: 'check' },
    description: { type: String, required: true },
    media:       [{ url: String }],
    daysSinceDelivery: { type: Number, default: 0 },
    contact: {
      name:     { type: String, required: true },
      phone:    { type: String, required: true },
      email:    { type: String, default: '' },
      address:  { type: String, default: '' },
      bestTime: { type: String, default: '' },
    },
    shipping: {
      method:       { type: String, enum: ['in_store', 'carrier'], default: 'carrier' },
      carrier:      { type: String, default: '' },
      trackingCode: { type: String, default: '' },
      toShopPaidBy:     { type: String, default: '' },
      toCustomerPaidBy: { type: String, default: '' },
      ghnOrderCode:   { type: String, default: '' },
      ghnStatus:      { type: String, default: '' },
      ghnFee:         { type: Number, default: 0 },
      pickupFrom:     { type: Date },
      pickupTo:       { type: Date },
      pickupAddress:  { type: String, default: '' },
      expectedArrival: { type: Date },
      createdByShop:  { type: Boolean, default: false },
      syncedAt:       { type: Date },
    },
    status: { type: String, default: 'submitted' },
    sla: {
      dueAt:           { type: Date },
      owner:           { type: String, default: '' },
      overdueNotified: { type: Boolean, default: false },
    },
    completedAt: { type: Date },
    history: [
      {
        status: String,
        by:     { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        at:     { type: Date, default: Date.now },
        note:   { type: String, default: '' },
      },
    ],
    inspection: {
      done:             { type: Boolean, default: false },
      imei:             { type: String, default: '' },
      imeiMatches:      { type: Boolean, default: null },
      sealed:           { type: Boolean, default: false },
      boxComplete:      { type: Boolean, default: false },
      accountSignedOut: { type: Boolean, default: false },
      appearance:       { type: String, enum: ['perfect', 'light_scratch', 'dent_bent', 'water'], default: 'perfect' },
      missingAccessories: [{ type: String }],
      technicalResult:  { type: String, enum: ['hardware_defect', 'software_defect', 'not_defect', 'needs_manufacturer', 'user_caused', ''], default: '' },
      note:             { type: String, default: '' },
      by:               { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      at:               { type: Date },
    },
    refund: {
      bankName:      { type: String, default: '' },
      accountNumber: { type: String, default: '' },
      accountHolder: { type: String, default: '' },
      amount:        { type: Number, default: 0 },
      status:        { type: String, enum: ['none', 'pending', 'paid'], default: 'none' },
      paidAt:        { type: Date },
      paidBy:        { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      reference:     { type: String, default: '' },
    },
    disposition: { type: String, default: '' },
    manufacturer: {
      name:       { type: String, default: '' },
      ticket:     { type: String, default: '' },
      sentAt:     { type: Date },
      expectedAt: { type: Date },
      receivedAt: { type: Date },
      result:     { type: String, default: '' },
    },
    settlement: {
      outcome:      { type: String, default: '' },
      reason:       { type: String, default: '' },
      feePercent:   { type: Number, default: 0 },
      feeAmount:    { type: Number, default: 0 },
      refundAmount: { type: Number, default: 0 },
      replacementUnit: { type: mongoose.Schema.Types.ObjectId, ref: 'StockUnit' },
    },
  },
  { timestamps: true }
)

returnRequestSchema.index({ user: 1, createdAt: -1 })
returnRequestSchema.index({ status: 1, createdAt: -1 })
returnRequestSchema.index({ unit: 1, status: 1 })

const ReturnRequest = mongoose.model('ReturnRequest', returnRequestSchema)
export default ReturnRequest
