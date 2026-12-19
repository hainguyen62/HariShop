// Dò ảnh theo màu trong HTML đã crawl (data/crawled/raw), không gửi request, dùng: node backend/scripts/crawl/probeColorImages.js iphone-16-pro-max
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import * as cheerio from 'cheerio'
import { parseColorLines } from '../../utils/crawlParse.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const RAW = path.join(here, '..', '..', 'data', 'crawled', 'raw')
const key = process.argv[2] || ''
const file = fs.readdirSync(RAW).find((f) => !f.startsWith('list_') && f.includes(key.replace(/[^a-z0-9]+/gi, '_')))
if (!file) throw new Error(`Không thấy file HTML khớp "${key}" trong ${RAW}`)
console.log('File:', file)

const $ = cheerio.load(fs.readFileSync(path.join(RAW, file), 'utf8'))
const imgSrc = (el) => $(el).attr('data-src') || $(el).attr('src') || ''
const names = parseColorLines($('li,a,div,span,label').map((_, el) => ($(el).children().length <= 4 ? $(el).text() : '')).get()).map((c) => c.name)
console.log('Màu parse được:', names.join(' | '))

for (const name of names) {
  const hits = []
  $('li,a,div,span,label').each((_, el) => {
    if ($(el).children().length > 4) return
    const t = $(el).text().replace(/\s+/g, ' ')
    if (!t.includes(name) || t.length > 120) return
    $(el).find('img').each((__, im) => hits.push(`${$(im).attr('alt') || ''} => ${imgSrc(im)}`))
  })
  console.log(`\n[${name}]`)
  console.log([...new Set(hits)].slice(0, 4).join('\n') || '  (không có img trong phần tử chứa tên màu)')
}

const gallery = $('img').map((_, im) => imgSrc(im)).get().filter((s) => /catalog\/product/.test(s))
console.log(`\nẢnh catalog/product trên trang: ${new Set(gallery).size}`)
console.log([...new Set(gallery)].slice(0, 15).join('\n'))

$('script').each((_, s) => {
  const t = $(s).html() || ''
  if (/color|mau_sac|variant/i.test(t) && /catalog\/product/.test(t)) console.log(`\nScript có dữ liệu biến thể (${t.length} ký tự, ${$(s).attr('type') || 'js'}): ${t.slice(0, 300).replace(/\s+/g, ' ')}`)
})