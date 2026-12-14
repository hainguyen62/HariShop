import mongoose from 'mongoose'

const lineSchema = mongoose.Schema(
  {
    name: String, qty: Number, unitGross: Number, vatRate: Number, net: Number, vat: Number, gross: Number,
  },
  { _id: false }
)

const eInvoiceSchema = mongoose.Schema(
  {
    order:  { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    buyer: {
      type:    { type: String, enum: ['personal', 'company'], default: 'personal' },
      name:    { type: String, default: '' },
      taxCode: { type: String, default: '' },
      address: { type: String, default: '' },
      email:   { type: String, default: '' },
    },
    status:        { type: String, enum: ['requested', 'issuing', 'issued', 'failed', 'cancelled'], default: 'requested', index: true },
    provider:      { type: String, default: '' },
    isSimulated:   { type: Boolean, default: false },
    templateCode:  { type: String, default: '' },
    series:        { type: String, default: '' },
    invoiceNo:     { type: String, default: '' },
    lookupCode:    { type: String, default: '' },
    providerRef:   { type: String, default: '' },
    issuedAt:      { type: Date },
    cancelledAt:   { type: Date },
    cancelReason:  { type: String, default: '' },
    errorMessage:  { type: String, default: '' },
    lines:         { type: [lineSchema], default: [] },
    totals:        { net: Number, vat: Number, gross: Number },
    vatMode:       { type: String, enum: ['deduction', 'none'], default: 'deduction' },
    vatRate:       { type: Number, default: 0 },
    vatNote:       { type: String, default: '' },
    taxDate:       { type: Date },
    requestedBy:   { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
)

const EInvoice = mongoose.model('EInvoice', eInvoiceSchema)
export default EInvoice
