import mongoose from 'mongoose'
import { DEFAULT_RATES } from '../utils/vat.js'

// Cài đặt thuế GTGT dùng cho hóa đơn, mỗi hệ thống một bản ghi key = 'vat'
const taxSettingSchema = mongoose.Schema(
  {
    key:  { type: String, default: 'vat', unique: true },
    mode: { type: String, enum: ['deduction', 'none'], default: 'deduction' },
    rates: {
      type: [{ _id: false, from: String, ratePct: Number, note: { type: String, default: '' } }],
      default: () => DEFAULT_RATES.map((r) => ({ ...r })),
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
)

const TaxSetting = mongoose.model('TaxSetting', taxSettingSchema)
export default TaxSetting
