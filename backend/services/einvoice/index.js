import * as mock from './mockProvider.js'
import * as sinvoice from './sinvoiceProvider.js'

// Chọn nhà cung cấp bằng biến môi trường EINVOICE_PROVIDER (mock hoặc sinvoice), mặc định mock
export const getProvider = () => ((process.env.EINVOICE_PROVIDER || 'mock').trim() === 'sinvoice' ? sinvoice : mock)
