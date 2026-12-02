// 구글맵 연동: API 키 없이 공식 Maps URL 스킴 사용 (모바일에선 구글맵 앱으로 열림)
// https://developers.google.com/maps/documentation/urls/get-started

import { gmapsKey, googleTextSearch } from './gmapsapi.js';

export const hasGeo = it => Number.isFinite(it?.lat) && Number.isFinite(it?.lng);
const q = it => (hasGeo(it) ? `${it.lat},${it.lng}` : it.name);

export function placeUrl(it) {
  if (it.gmaps) return it.gmaps;
  // place id가 있으면 구글맵의 정확한 장소 페이지(리뷰·영업시간)로 열림
  const p = new URLSearchParams({ api: '1', query: it.pid ? it.name : (hasGeo(it) ? `${it.lat},${it.lng}` : it.name) });
  if (it.pid) p.set('query_place_id', it.pid);
  return `https://www.google.com/maps/search/?${p}`;
}

/** origin 생략 시 구글맵이 현재 위치에서 출발 */
export function dirUrl(dest, origin = null, mode = 'transit') {
  const p = new URLSearchParams({ api: '1', destination: q(dest), travelmode: mode });
  if (dest.pid) p.set('destination_place_id', dest.pid);
  if (origin) { p.set('origin', q(origin)); if (origin.pid) p.set('origin_place_id', origin.pid); }
  return `https://www.google.com/maps/dir/?${p}`;
}

/** 하루 전체 동선 (구글맵 URL은 경유지 최대 9곳, 대중교통 모드는 경유지 미지원) */
export function routeUrl(items, mode = 'walking') {
  const pts = items.filter(i => hasGeo(i) || i.name);
  if (!pts.length) return null;
  if (pts.length === 1) return dirUrl(pts[0], null, mode);
  const p = new URLSearchParams({ api: '1', origin: q(pts[0]), destination: q(pts.at(-1)), travelmode: mode });
  const mid = pts.slice(1, -1).slice(0, 9).map(q);
  if (mid.length) p.set('waypoints', mid.join('|'));
  return `https://www.google.com/maps/dir/?${p}`;
}

/** 구글맵 URL / 좌표 문자열에서 위치·이름 추출 */
export function parseLocation(text) {
  const s = (text || '').trim();
  if (!s) return null;
  const out = {};
  const pats = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,                                 // 장소 핀 좌표 (가장 정확)
    /[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i,
    /@(-?\d+\.\d+),(-?\d+\.\d+)/,                                      // 화면 중심 좌표
    /^(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/,                       // "35.71, 139.79"
  ];
  for (const re of pats) {
    const m = s.match(re);
    if (m) { out.lat = +m[1]; out.lng = +m[2]; break; }
  }
  const name = s.match(/\/place\/([^/@?]+)/);
  if (name) { try { out.name = decodeURIComponent(name[1].replace(/\+/g, ' ')); } catch { /* ignore */ } }
  if (/^https?:\/\//i.test(s)) out.url = s;
  return Object.keys(out).length ? out : null;
}

/** 장소 검색: Google 키가 있으면 Google Places, 없거나 실패하면 OpenStreetMap */
export async function searchPlaces(query, bias) {
  if (gmapsKey()) {
    try { return { source: 'google', results: await googleTextSearch(query, bias) }; }
    catch (e) { console.warn('Places 검색 실패 → OSM', e); }
  }
  return { source: 'osm', results: await searchOSM(query) };
}

async function searchOSM(query) {
  const p = new URLSearchParams({ format: 'jsonv2', q: query, countrycodes: 'jp', 'accept-language': 'ko,ja,en', limit: '8' });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${p}`);
  if (!res.ok) throw new Error('검색 서버 응답 오류');
  const arr = await res.json();
  return arr.map(x => ({
    name: x.name || x.display_name.split(',')[0],
    address: x.display_name,
    lat: +(+x.lat).toFixed(6),
    lng: +(+x.lon).toFixed(6),
  }));
}
