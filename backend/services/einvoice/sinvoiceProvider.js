// Khung nối Viettel S-Invoice. Chưa gọi API thật vì cần tài khoản dịch vụ và tài liệu API chính thức của Viettel.
export const name = 'sinvoice'
export const isSimulated = false

const notReady = () => {
  const { SINVOICE_USERNAME, SINVOICE_PASSWORD, SINVOICE_ENDPOINT } = process.env
  if (!SINVOICE_USERNAME || !SINVOICE_PASSWORD || !SINVOICE_ENDPOINT) {
    throw new Error('Chưa cấu hình tài khoản Viettel S-Invoice (SINVOICE_USERNAME, SINVOICE_PASSWORD, SINVOICE_ENDPOINT)')
  }
  throw new Error('Chưa cài đặt lệnh gọi API S-Invoice, cần bổ sung theo tài liệu của Viettel')
}

export const issue = async () => notReady()
export const cancel = async () => notReady()
