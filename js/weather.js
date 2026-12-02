// 날씨 예보 (Open-Meteo, 무료·키 불필요) — 일자별로 그날 장소들의 중심 좌표 기준
import { hasGeo } from './gmaps.js';

const CACHE_KEY = 'jt.weather.v1';
const TTL = 3 * 3600 * 1000;

const WMO = {
  0: ['☀️', '맑음'], 1: ['🌤️', '대체로 맑음'], 2: ['⛅', '구름 조금'], 3: ['☁️', '흐림'],
  45: ['🌫️', '안개'], 48: ['🌫️', '안개'],
  51: ['🌦️', '이슬비'], 53: ['🌦️', '이슬비'], 55: ['🌦️', '이슬비'], 56: ['🌧️', '어는 이슬비'], 57: ['🌧️', '어는 이슬비'],
  61: ['🌧️', '약한 비'], 63: ['🌧️', '비'], 65: ['🌧️', '강한 비'], 66: ['🌧️', '어는 비'], 67: ['🌧️', '어는 비'],
  71: ['🌨️', '약한 눈'], 73: ['🌨️', '눈'], 75: ['❄️', '많은 눈'], 77: ['🌨️', '싸락눈'],
  80: ['🌦️', '소나기'], 81: ['🌧️', '소나기'], 82: ['⛈️', '강한 소나기'], 85: ['🌨️', '눈 소나기'], 86: ['🌨️', '눈 소나기'],
  95: ['⛈️', '뇌우'], 96: ['⛈️', '뇌우'], 99: ['⛈️', '뇌우'],
};
export const wmo = code => WMO[code] || ['🌡️', '-'];

function dayPoints(trip) {
  return trip.days.filter(d => d.date).map(d => {
    // 공항·이동 항목은 제외하고 그날 머무는 곳 기준
    const pts = d.items.filter(it => hasGeo(it) && it.cat !== 'move');
    const use = pts.length ? pts : d.items.filter(hasGeo);
    const lat = use.length ? use.reduce((a, p) => a + p.lat, 0) / use.length : 34.69;
    const lng = use.length ? use.reduce((a, p) => a + p.lng, 0) / use.length : 135.5;
    return { id: d.id, date: d.date, lat: +lat.toFixed(2), lng: +lng.toFixed(2) };
  });
}

/** { [dayId]: { code, max, min, pop } } — 예보 범위(16일) 밖이면 해당 일자 없음 */
export async function tripWeather(trip, force = false) {
  const days = dayPoints(trip);
  if (!days.length) return {};
  const sig = JSON.stringify(days.map(d => [d.date, d.lat, d.lng]));
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (!force && c && c.sig === sig && Date.now() - c.at < TTL) return c.data;
  } catch { /* ignore */ }

  const p = new URLSearchParams({
    latitude: days.map(d => d.lat).join(','),
    longitude: days.map(d => d.lng).join(','),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'Asia/Tokyo',
    forecast_days: '16',
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${p}`);
  if (!r.ok) throw new Error('날씨 정보를 가져오지 못했어요');
  const j = await r.json();
  const arr = Array.isArray(j) ? j : [j];
  const data = {};
  days.forEach((d, i) => {
    const dd = arr[i]?.daily;
    const k = dd ? dd.time.indexOf(d.date) : -1;
    if (k > -1) data[d.id] = {
      code: dd.weather_code[k],
      max: Math.round(dd.temperature_2m_max[k]),
      min: Math.round(dd.temperature_2m_min[k]),
      pop: dd.precipitation_probability_max[k] ?? 0,
    };
  });
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ sig, at: Date.now(), data })); } catch { /* ignore */ }
  return data;
}
