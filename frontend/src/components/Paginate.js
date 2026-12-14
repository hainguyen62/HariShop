import React, { useState } from 'react'
import { useHistory } from 'react-router-dom'
import { Pagination } from 'react-bootstrap'
import { LinkContainer } from 'react-router-bootstrap'

const Paginate = ({ pages, page, isAdmin = false, keyword = '', onPageChange }) => {
  const history = useHistory()
  const [jump, setJump] = useState('')

  const goTo = (e) => {
    e.preventDefault()
    const target = Math.min(Math.max(parseInt(jump, 10) || 0, 1), pages)
    setJump('')
    if (target === page) return
    if (onPageChange) onPageChange(target)
    else history.push(buildPath(target))
  }

  // Trang đầu, trang cuối và 2 trang liền kề trang hiện tại, phần còn lại thu gọn thành "..."
  const visiblePages = () => {
    const keep = new Set([1, pages])
    for (let i = page - 2; i <= page + 2; i++) if (i >= 1 && i <= pages) keep.add(i)
    const sorted = [...keep].sort((a, b) => a - b)
    const out = []
    sorted.forEach((n, idx) => {
      if (idx > 0) {
        const gap = n - sorted[idx - 1]
        if (gap === 2) out.push(n - 1)
        else if (gap > 2) out.push(`gap-${n}`)
      }
      out.push(n)
    })
    return out
  }

  const buildPath = (p) => {
    if (isAdmin) return `/admin/productlist/${p}`
    return keyword ? `/search/${keyword}/page/${p}` : `/page/${p}`
  }

  // Có onPageChange thì chuyển trang bằng state (trang không dùng route), không thì dùng link
  const Nav = ({ to, children }) =>
    onPageChange ? children(() => onPageChange(to)) : <LinkContainer to={buildPath(to)}>{children()}</LinkContainer>

  return (
    pages > 1 && (
      <>
        <style>{`
          .harishop-pagination .page-link {
            background-color: #1a1a2e;
            border: 1px solid rgba(133,201,203,0.25);
            color: #b8bcc8;
            margin: 0 4px;
            border-radius: 8px;
            min-width: 38px;
            text-align: center;
          }
          .harishop-pagination .page-link:hover {
            background-color: rgba(133,201,203,0.12);
            border-color: #85C9CB;
            color: #85C9CB;
          }
          .harishop-pagination .page-item.active .page-link {
            background-color: #85C9CB;
            border-color: #85C9CB;
            color: #0f0f23;
            font-weight: 700;
          }
          .harishop-pagination .page-item.disabled .page-link {
            background-color: #14142a;
            border-color: rgba(255,255,255,0.08);
            color: #4a4f63;
          }
        `}</style>
        <Pagination className='harishop-pagination'>
          <Nav to={1}>
            {(onClick) => (
              <Pagination.First disabled={page <= 1} onClick={onClick}>
                <i className='fas fa-angle-double-left'></i>
              </Pagination.First>
            )}
          </Nav>

          <Nav to={Math.max(page - 1, 1)}>
            {(onClick) => (
              <Pagination.Prev disabled={page <= 1} onClick={onClick}>
                <i className='fas fa-chevron-left'></i>
              </Pagination.Prev>
            )}
          </Nav>

          {visiblePages().map((n) =>
            typeof n === 'string' ? (
              <Pagination.Ellipsis key={n} disabled />
            ) : (
              <Nav key={n} to={n}>
                {(onClick) => <Pagination.Item active={n === page} onClick={onClick}>{n}</Pagination.Item>}
              </Nav>
            )
          )}

          <Nav to={Math.min(page + 1, pages)}>
            {(onClick) => (
              <Pagination.Next disabled={page >= pages} onClick={onClick}>
                <i className='fas fa-chevron-right'></i>
              </Pagination.Next>
            )}
          </Nav>

          <Nav to={pages}>
            {(onClick) => (
              <Pagination.Last disabled={page >= pages} onClick={onClick}>
                <i className='fas fa-angle-double-right'></i>
              </Pagination.Last>
            )}
          </Nav>
        </Pagination>
        <form onSubmit={goTo} className='d-flex align-items-center mb-3' style={{ gap: 8, color: '#b8bcc8', fontSize: 13 }}>
          <span>Đến trang</span>
          <input
            type='number'
            min={1}
            max={pages}
            value={jump}
            onChange={(e) => setJump(e.target.value)}
            placeholder={`${page}`}
            aria-label='Nhập số trang'
            style={{ colorScheme: 'dark', width: 70, background: '#0f0f23', color: '#eef0f7', border: '1px solid rgba(133,201,203,0.35)', borderRadius: 8, padding: '4px 8px' }}
          />
          <span>/ {pages}</span>
          <button type='submit' className='btn btn-sm btn-outline-info'>Đi</button>
        </form>
      </>
    )
  )
}

export default Paginate
