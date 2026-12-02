// 오프라인 지원: 앱 화면은 캐시, 일정 데이터는 네트워크 우선, 지도 타일은 본 영역만 캐시
const VERSION = 'jt-v6';
const SHELL = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest',
  'js/app.js', 'js/store.js', 'js/util.js', 'js/plan.js', 'js/mapview.js', 'js/gmaps.js', 'js/translate.js', 'js/talk.js', 'js/config.js', 'js/gmapsapi.js', 'js/ai.js', 'js/aiedit.js', 'js/today.js', 'js/weather.js', 'js/wallet.js', 'js/idb.js', 'js/camera.js', 'js/offline.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'icons/icon.svg', 'icons/icon-192.png', 'data/trip.json',
];
const TILE_CACHE = 'jt-tiles';
const OFFLINE_CACHE = 'jt-tiles-offline';   // 설정에서 미리 받은 지도 (자동 삭제 안 함)
const TILE_MAX = 1500;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== TILE_CACHE && k !== OFFLINE_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 지도 타일: 캐시 우선
  if (url.hostname.endsWith('basemaps.cartocdn.com')) {
    e.respondWith(caches.open(TILE_CACHE).then(async c => {
      const hit = (await caches.match(req.url)) || null;   // 미리 받은 지도 + 본 지역
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) { c.put(req, res.clone()); trimTiles(c); }
      return res;
    }));
    return;
  }

  // 일정 데이터: 네트워크 우선
  if (url.pathname.endsWith('/data/trip.json')) {
    e.respondWith(fetch(req).then(res => {
      const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res;
    }).catch(() => caches.match(req, { ignoreSearch: true })));
    return;
  }

  // 앱 파일 + 폰트 CDN: stale-while-revalidate
  if (url.origin === location.origin || url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(caches.open(VERSION).then(async c => {
      const hit = await c.match(req, { ignoreSearch: true });
      const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    }));
  }
  // 그 외(번역·검색 API)는 네트워크 그대로
});

let trimming = false;
async function trimTiles(c) {
  if (trimming) return;
  trimming = true;
  const keys = await c.keys();
  if (keys.length > TILE_MAX) await Promise.all(keys.slice(0, keys.length - TILE_MAX).map(k => c.delete(k)));
  trimming = false;
}
