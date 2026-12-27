/* =====================================================================
 * 먼지시료채취 (반자동식) - KXD-502 정식 설치형 PWA Service Worker
 * Version: Ver. 2-17
 * - HTML 문서: Network-First (온라인 시 최신 버전 즉시 반영 · 오프라인 시 캐시 폴백)
 * - 정적 아이콘 & 외부 라이브러리(Tailwind, SheetJS, JSZip): Stale-While-Revalidate 오프라인 캐싱
 * - 실시간 통신(Firebase 공용 DB · 기상/역지오코딩 API): 캐시 우회(Network-Only)
 * ===================================================================== */
const CACHE_NAME = 'ktl-kxd502-pwa-v2-17';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png'
];

const CDN_ASSETS = [
  'https://cdn.tailwindcss.com',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'
];

const LIVE_API_HOSTS = [
  'firebasedatabase.app',
  'firebaseio.com',
  'open-meteo.com',
  'bigdatacloud.net',
  'openstreetmap.org'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(
      CORE_ASSETS.map(async (url) => {
        try {
          const res = await fetch(new Request(url, { cache: 'reload' }));
          if (res && res.ok) await cache.put(url, res);
        } catch (err) {
          // 오프라인 또는 일부 파일 누락 시 설치 중단 방지
        }
      })
    );
    await Promise.all(
      CDN_ASSETS.map(async (url) => {
        try {
          const req = new Request(url, { mode: 'no-cors' });
          const res = await fetch(req);
          if (res) await cache.put(req, res);
        } catch (err) {}
      })
    );
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.map((key) => {
        if (key.startsWith('ktl-kxd502-pwa-') && key !== CACHE_NAME) {
          return caches.delete(key);
        }
      })
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function fetchWithTimeout(request, timeoutMs = 3800) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SW_NET_TIMEOUT')), timeoutMs);
    fetch(request).then(
      (res) => { clearTimeout(timer); resolve(res); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // 실시간 Firebase DB(SSE 스트림 포함) 및 기상/주소 API는 캐시 가로채기 없이 직결
  if (LIVE_API_HOSTS.some((host) => url.hostname.includes(host))) {
    return;
  }

  // 1) 앱 메인 HTML 탐색 요청: 온라인 시 최신본 우선 확인(캐시 고착 방지), 오프라인/지연 시 즉시 캐시 반환
  const isHtmlNav = req.mode === 'navigate' ||
    (url.origin === self.location.origin && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')));

  if (isHtmlNav) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const freshRes = await fetchWithTimeout(new Request(req.url, { cache: 'no-cache' }), 3800);
        if (freshRes && freshRes.ok) {
          cache.put('./index.html', freshRes.clone());
          return freshRes;
        }
      } catch (err) {
        // 오프라인 현장 음영구역 폴백
      }
      return (await cache.match(req)) ||
             (await cache.match('./index.html')) ||
             (await cache.match('./')) ||
             new Response('오프라인 상태이며 캐시된 앱 데이터를 찾을 수 없습니다. 온라인에서 1회 접속해 주세요.', {
               status: 503,
               headers: { 'Content-Type': 'text/plain; charset=utf-8' }
             });
    })());
    return;
  }

  // 2) 아이콘, manifest.json, CDN 스크립트(Tailwind / SheetJS / JSZip): 캐시 즉시 응답 + 백그라운드 최신화
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: url.origin === self.location.origin });
    const networkFetch = fetch(req).then((res) => {
      if (res && (res.ok || res.type === 'opaque')) {
        cache.put(req, res.clone());
      }
      return res;
    }).catch(() => null);

    if (cached) {
      event.waitUntil(networkFetch);
      return cached;
    }
    const netRes = await networkFetch;
    return netRes || Response.error();
  })());
});
