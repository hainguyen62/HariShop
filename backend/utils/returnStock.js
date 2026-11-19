import Product from '../models/productModel.js'

// Cộng hoặc trừ tồn kho theo màu, trả về false khi không tìm thấy sản phẩm hoặc màu
export const adjustProductStock = async (productId, color, delta) => {
  const product = await Product.findById(productId)
  if (!product) return false
  if (product.colors && product.colors.length > 0 && color) {
    const c = product.colors.find((x) => x.name === color)
    if (!c) return false
    c.countInStock = Math.max(0, (c.countInStock || 0) + delta)
  } else {
    product.countInStock = Math.max(0, (product.countInStock || 0) + delta)
  }
  await product.save()
  return true
}
