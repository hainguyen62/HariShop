import React, { useState } from 'react'

const W = 800
const H = 280
const PAD = { l: 64, r: 30, t: 16, b: 34 }

const compact = (n) => {
  if (n >= 1e9) return `${+(n / 1e9).toFixed(1)} tỷ`
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)} tr`
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`
  return String(n)
}

// Làm tròn trần trục tung lên mốc dễ đọc (1, 2, 4, 6, 8 nhân lũy thừa của 10)
const niceMax = (v) => {
  const p = 10 ** Math.floor(Math.log10(v))
  const m = v / p
  return ([1, 2, 4, 6, 8, 10].find((n) => m <= n) || 10) * p
}

// Biểu đồ đường gấp khúc SVG, mỗi điểm là doanh thu của một ngày hoặc một tháng trong kỳ
function RevenueLineChart({ points = [], unit = 'ngày' }) {
  const [hover, setHover] = useState(null)
  const data = Array.isArray(points) ? points : []

  if (data.length === 0 || data.every((p) => !Number(p.revenue))) {
    return (
      <div style={{ height: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7085', fontSize: 14 }}>
        Không có dữ liệu doanh thu trong khoảng thời gian này
      </div>
    )
  }

  const max = niceMax(Math.max(1, ...data.map((p) => Number(p.revenue) || 0)))
  const innerW = W - PAD.l - PAD.r
  const innerH = H - PAD.t - PAD.b
  const x = (i) => PAD.l + (data.length === 1 ? innerW / 2 : (i / (data.length - 1)) * innerW)
  const y = (v) => PAD.t + innerH - ((Number(v) || 0) / max) * innerH
  const line = data.map((p, i) => `${x(i)},${y(p.revenue)}`).join(' ')
  const area = `${x(0)},${PAD.t + innerH} ${line} ${x(data.length - 1)},${PAD.t + innerH}`
  const step = Math.max(1, Math.ceil(data.length / 8))
  const showDots = data.length <= 31
  const hp = hover === null ? null : data[hover]

  return (
    <div style={{ width: '100%', position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role='img' aria-label='Biểu đồ đường doanh thu'>
        <defs>
          <linearGradient id='revLineFill' x1='0' y1='0' x2='0' y2='1'>
            <stop offset='0%' stopColor='#33FFCC' stopOpacity='0.28' />
            <stop offset='100%' stopColor='#33FFCC' stopOpacity='0' />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={PAD.t + innerH * (1 - t)} y2={PAD.t + innerH * (1 - t)} stroke='rgba(255,255,255,0.08)' />
            <text x={PAD.l - 8} y={PAD.t + innerH * (1 - t) + 4} textAnchor='end' fontSize='11' fill='#8a8fa3'>{compact(Math.round(max * t))}</text>
          </g>
        ))}
        <polygon points={area} fill='url(#revLineFill)' />
        <polyline points={line} fill='none' stroke='#33FFCC' strokeWidth='2.5' strokeLinejoin='round' strokeLinecap='round' />
        {data.map((p, i) => (
          (showDots || hover === i) && <circle key={p.key || i} cx={x(i)} cy={y(p.revenue)} r={hover === i ? 5 : 3} fill='#0f0f23' stroke='#33FFCC' strokeWidth='2' />
        ))}
        {data.map((p, i) => (i % step === 0 || i === data.length - 1) && (
          <text key={`l${p.key || i}`} x={x(i)} y={H - 10} textAnchor='middle' fontSize='11' fill='#8a8fa3'>{p.label}</text>
        ))}
        {data.map((p, i) => (
          <rect
            key={`h${p.key || i}`}
            x={x(i) - innerW / Math.max(1, data.length - 1) / 2}
            y={PAD.t}
            width={Math.max(8, innerW / Math.max(1, data.length - 1))}
            height={innerH}
            fill='transparent'
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
      </svg>
      {hp && (
        <div style={{
          position: 'absolute', top: 0, left: `${Math.min(80, Math.max(0, (x(hover) / W) * 100 - 10))}%`,
          background: '#1a1a2e', border: '1px solid #33FFCC', borderRadius: 8, padding: '6px 10px',
          fontSize: 12, color: '#ffffff', whiteSpace: 'nowrap', pointerEvents: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
        }}>
          <div style={{ fontWeight: 700, color: '#33FFCC' }}>{(Number(hp.revenue) || 0).toLocaleString('vi-VN')}đ</div>
          <div style={{ color: '#b8bcc8' }}>{hp.orders || 0} đơn, {unit} {hp.label}</div>
        </div>
      )}
    </div>
  )
}

export default RevenueLineChart
