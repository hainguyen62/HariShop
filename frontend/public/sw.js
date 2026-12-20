const CACHE_NAME = 'harishop-cache-v2'
const isLocal = ['localhost', '127.0.0.1'].includes(self.location.hostname)

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  )
})

const cacheable = (url) => url.origin === self.location.origin && /^\/(static\/|images\/|uploads\/|fonts\/)/.test(url.pathname)

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)

  if (isLocal || request.method !== 'GET' || !/^https?:$/.test(url.protocol) || url.pathname.startsWith('/api/')) return
  if (!cacheable(url)) return

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request)
      const network = fetch(request)
        .then((res) => {
          if (res && res.ok) cache.put(request, res.clone())
          return res
        })
        .catch(() => cached || Response.error())
      return cached || network
    })
  )
})