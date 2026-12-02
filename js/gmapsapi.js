// Google Maps JavaScript API 로더 (키가 있을 때만 사용)
import { getSettings } from './store.js';
import { GMAPS_KEY } from './config.js';

let loading = null;
let authFailed = false;
const authListeners = new Set();

export const gmapsKey = () => (authFailed ? '' : (getSettings().gmapsKey || GMAPS_KEY || '').trim());
export const onAuthFail = fn => authListeners.add(fn);

/** google.maps 네임스페이스를 반환 (실패 시 reject) */
export function loadGoogle() {
  const key = gmapsKey();
  if (!key) return Promise.reject(new Error('no key'));
  if (loading) return loading;

  // 키가 잘못됐거나 리퍼러 제한에 걸리면 Google이 이 함수를 호출함
  window.gm_authFailure = () => {
    authFailed = true;
    authListeners.forEach(fn => fn());
  };

  loading = new Promise((resolve, reject) => {
    window.__gmReady = () => resolve(window.google.maps);
    const p = new URLSearchParams({ key, v: 'weekly', language: 'ko', region: 'JP', loading: 'async', callback: '__gmReady' });
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?${p}`;
    s.async = true;
    s.onerror = () => { loading = null; reject(new Error('Google Maps 스크립트를 불러오지 못했어요')); };
    document.head.append(s);
    setTimeout(() => reject(new Error('timeout')), 15000);
  });
  return loading;
}

/** Places API (New) 텍스트 검색 */
export async function googleTextSearch(query, bias) {
  const maps = await loadGoogle();
  const { Place } = await maps.importLibrary('places');
  const req = {
    textQuery: query,
    fields: ['id', 'displayName', 'formattedAddress', 'location'],
    language: 'ko',
    region: 'jp',
    maxResultCount: 8,
  };
  if (bias) req.locationBias = { center: bias, radius: 50000 };
  const { places } = await Place.searchByText(req);
  return places.map(p => ({
    name: p.displayName,
    address: p.formattedAddress || '',
    lat: +p.location.lat().toFixed(6),
    lng: +p.location.lng().toFixed(6),
    pid: p.id,
  }));
}
