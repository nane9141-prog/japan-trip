// 오프라인 지도: 일정 장소 주변의 기본 지도(OSM/CARTO) 타일을 미리 받아 둠
import { hasGeo } from './gmaps.js';

export const OFFLINE_CACHE = 'jt-tiles-offline';
const AVG_TILE_KB = 28;

const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

/** Leaflet 타일 URL과 정확히 같은 규칙 (서브도메인·레티나) */
export function tileUrl(z, x, y) {
  const s = 'abcd'[Math.abs(x + y) % 4];
  const r = (window.devicePixelRatio || 1) > 1 ? '@2x' : '';
  return `https://${s}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}${r}.png`;
}

function addBox(set, z, minLat, minLng, maxLat, maxLng) {
  const x0 = lon2x(minLng, z), x1 = lon2x(maxLng, z);
  const y0 = lat2y(maxLat, z), y1 = lat2y(minLat, z);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) set.add(tileUrl(z, x, y));
}

/** 장소 주변: z13~14 반경 2km, z15~16 반경 600m / 전체 범위: z10~12 */
export function planTiles(trip) {
  const pts = trip.days.flatMap(d => d.items).filter(hasGeo);
  const set = new Set();
  if (!pts.length) return [];
  for (const p of pts) {
    for (const [zs, r] of [[[13, 14], 2000], [[15, 16], 600]]) {
      const dLat = r / 111320, dLng = r / (111320 * Math.cos((p.lat * Math.PI) / 180));
      for (const z of zs) addBox(set, z, p.lat - dLat, p.lng - dLng, p.lat + dLat, p.lng + dLng);
    }
  }
  // 공항처럼 멀리 떨어진 곳은 전체 범위 계산에서 제외 (중앙값 기준 0.6도 이내)
  const med = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const mLat = med(pts.map(p => p.lat)), mLng = med(pts.map(p => p.lng));
  const core = pts.filter(p => Math.abs(p.lat - mLat) < 0.6 && Math.abs(p.lng - mLng) < 0.6);
  const lats = core.map(p => p.lat), lngs = core.map(p => p.lng);
  for (const z of [10, 11, 12]) addBox(set, z, Math.min(...lats) - 0.05, Math.min(...lngs) - 0.05, Math.max(...lats) + 0.05, Math.max(...lngs) + 0.05);
  return [...set];
}

export const estimateMB = n => Math.max(1, Math.round((n * AVG_TILE_KB) / 1024));

export async function downloadTiles(urls, onProgress, signal) {
  const c = await caches.open(OFFLINE_CACHE);
  const queue = [...urls];
  let done = 0, fail = 0;
  const worker = async () => {
    while (queue.length && !signal?.aborted) {
      const u = queue.shift();
      try {
        if (!(await c.match(u))) {
          const r = await fetch(u, { mode: 'cors' });
          if (r.ok) await c.put(u, r); else fail++;
        }
      } catch { fail++; }
      onProgress(++done, urls.length, fail);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { done, fail };
}

export async function offlineCount() {
  if (!('caches' in window)) return 0;
  const c = await caches.open(OFFLINE_CACHE);
  return (await c.keys()).length;
}
export const clearOffline = () => caches.delete(OFFLINE_CACHE);
