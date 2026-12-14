import * as mock from './mockProvider.js'
import * as sepay from './sepayProvider.js'

// Chọn nhà cung cấp bằng biến môi trường EINVOICE_PROVIDER (mock hoặc sepay), mặc định mock
const providers = { mock, sepay }
export const getProviderByName = (n) => providers[n] || null
export const getProvider = () => providers[(process.env.EINVOICE_PROVIDER || 'mock').trim()] || mock
