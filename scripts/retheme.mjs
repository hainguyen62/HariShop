// Đổi màu chủ đạo #33FFCC sang #85C9CB và bo tròn nút. Chạy thử: node scripts/retheme.mjs, áp dụng: node scripts/retheme.mjs --apply
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const apply = process.argv.includes('--apply')
const dirs = ['frontend/src', 'frontend/public']
const exts = new Set(['.js', '.jsx', '.css', '.html', '.svg', '.json'])
const skip = new Set(['node_modules', 'build', 'bootstrap.min.css'])

const rules = [
  [/#33ffcc/gi, '#85C9CB'],
  [/#00d4aa/gi, '#53B3B6'],
  [/#66ffe6/gi, '#B7DFE1'],
  [/rgba\(51,255,204/g, 'rgba(133,201,203'],
  [/rgba\(51, 255, 204/g, 'rgba(133, 201, 203'],
  [/rgb\(51,255,204\)/g, 'rgb(133,201,203)'],
  [/rgb\(51, 255, 204\)/g, 'rgb(133, 201, 203)'],
]

const walk = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out
  for (const name of fs.readdirSync(dir)) {
    if (skip.has(name)) continue
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) walk(full, out)
    else if (exts.has(path.extname(name))) out.push(full)
  }
  return out
}

let files = 0
let hits = 0
for (const d of dirs) {
  for (const file of walk(path.join(root, d))) {
    const before = fs.readFileSync(file, 'utf8')
    let after = before
    let n = 0
    for (const [re, to] of rules) after = after.replace(re, () => { n += 1; return to })
    if (n === 0) continue
    files += 1
    hits += n
    console.log(`${String(n).padStart(4)}  ${path.relative(root, file)}`)
    if (apply) fs.writeFileSync(file, after)
  }
}
console.log(`\nĐổi màu: ${hits} chỗ trong ${files} file${apply ? '' : ' (chạy thử, chưa ghi)'}`)

// File CSS bo tròn nút, tạo mới nếu chưa có
const roundedPath = path.join(root, 'frontend/src/theme/rounded.css')
const rounded = `/* Bootstrap theme đặt border-radius: 0 cho nút, ghi đè ở đây */
body .btn { border-radius: 10px; }
body .btn-sm, body .btn-group-sm > .btn { border-radius: 8px; }
body .btn-lg, body .btn-group-lg > .btn { border-radius: 12px; }
`
const indexCss = path.join(root, 'frontend/src/index.css')
const importLine = "@import './theme/rounded.css';"
if (fs.existsSync(indexCss)) {
  const css = fs.readFileSync(indexCss, 'utf8')
  const eol = css.includes('\r\n') ? '\r\n' : '\n'
  if (!fs.existsSync(roundedPath)) {
    console.log('Tạo frontend/src/theme/rounded.css')
    if (apply) fs.writeFileSync(roundedPath, rounded.replace(/\n/g, eol))
  }
  if (!css.includes('theme/rounded.css')) {
    const next = css.replace(/(@import '\.\/theme\/themeFixes\.css';\r?\n)/, `$1${importLine}${eol}`)
    if (next === css) console.log('Không tìm thấy dòng import themeFixes.css, hãy tự thêm: ' + importLine)
    else {
      console.log('Thêm dòng import rounded.css vào frontend/src/index.css')
      if (apply) fs.writeFileSync(indexCss, next)
    }
  }
}
if (!apply) console.log('Chưa ghi gì. Thêm --apply để áp dụng.')
