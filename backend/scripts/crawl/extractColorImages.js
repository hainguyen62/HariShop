// Đọc HTML đã crawl (data/crawled/raw) để lấy ảnh từng màu, ghi vào colors[].image trong products.json, không gửi request
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import * as cheerio from 'cheerio'
import { normalizeForSearch } from '../../utils/vietnameseNormalize.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const DIR = path.join(here, '..', '..', 'data', 'crawled')
const FILE = path.join(DIR, 'products.json')
const RAW = path.join(DIR, 'raw')

const norm = (s) => normalizeForSearch(String(s || '')).replace(/[^a-z0-9]+/g, ' ').trim()
const original = (src) => (src.match(/\/plain\/(https?:\/\/.+)$/) || [])[1] || src

const pageImages = (html) => {
  const $ = cheerio.load(html)
  const out = []
  $('img').each((_, im) => {
    const alt = $(im).attr('alt') || ''
    const src = $(im).attr('data-src') || $(im).attr('src') || ''
    if (alt && /\/media\/catalog\/product\//.test(src)) out.push({ alt, url: original(src) })
  })
  return out
}

const pick = (imgs, colorName) => {
  const want = norm(colorName)
  if (!want) return ''
  const exact = imgs.find((i) => norm(i.alt.slice(i.alt.lastIndexOf('-') + 1)) === want)
  const tail = imgs.find((i) => norm(i.alt).endsWith(want))
  return (exact || tail || {}).url || ''
}

const items = JSON.parse(fs.readFileSync(FILE, 'utf8'))
let found = 0
let total = 0
let noRaw = 0
for (const it of items) {
  const name = `${new URL(it.sourceUrl).pathname.replace(/[^a-z0-9]+/gi, '_')}.html`
  const file = path.join(RAW, name)
  if (!fs.existsSync(file)) {
    noRaw++
    continue
  }
  const imgs = pageImages(fs.readFileSync(file, 'utf8'))
  for (const c of it.colors) {
    total++
    const url = pick(imgs, c.name)
    if (url) {
      c.image = url
      found++
    } else {
      console.log(`Không thấy ảnh màu: ${it.name} / ${c.name}`)
    }
  }
}
fs.copyFileSync(FILE, `${FILE}.bak`)
fs.writeFileSync(FILE, JSON.stringify(items, null, 2))
console.log(`Có ảnh cho ${found}/${total} màu, ${noRaw} sản phẩm không có file HTML gốc. Bản cũ lưu ở products.json.bak`)