// 날씨 예보 (Open-Meteo, 무료·키 불필요) — 일자별로 그날 장소들의 중심 좌표 기준
import { hasGeo } from './gmaps.js';

const CACHE_KEY = 'jt.weather.v2';
let last = {};
const listeners = new Set();
export const onWeather = fn => listeners.add(fn);
export const cachedWeather = () => last;
const publish = data => { last = data; listeners.forEach(fn => fn(data)); return data; };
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
    if (c && c.sig === sig && !Object.keys(last).length) publish(c.data);   // 오프라인 대비: 마지막 예보 먼저
    if (!force && c && c.sig === sig && Date.now() - c.at < TTL) return publish(c.data);
  } catch { /* ignore */ }

  const p = new URLSearchParams({
    latitude: days.map(d => d.lat).join(','),
    longitude: days.map(d => d.lng).join(','),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    hourly: 'precipitation_probability,precipitation',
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
      // 0~23시: [강수확률 %, 강수량 mm]
      hours: hourlyFor(arr[i]?.hourly, d.date),
    };
  });
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ sig, at: Date.now(), data })); } catch { /* ignore */ }
  return publish(data);
}

function hourlyFor(h, date) {
  if (!h) return [];
  const out = [];
  h.time.forEach((t, i) => { if (t.startsWith(date)) out.push([h.precipitation_probability[i] ?? 0, h.precipitation[i] ?? 0]); });
  return out;
}

/** 판단 기준 (scripts/weather-watch.mjs와 동일): 비 = 강수량 0.3mm↑, 비 가능성 = 강수량은 적지만 확률 60%↑ */
export const isWet = hr => !!hr && hr[1] >= 0.3;
export const isMaybe = hr => !!hr && hr[1] < 0.3 && hr[0] >= 60;
export const isRainy = hr => isWet(hr) || isMaybe(hr);

/** "06–09시, 19–23시" 형태 (06~23시 범위) */
export function rainWindows(hours = [], test = isWet) {
  const wins = [];
  let s = null;
  for (let h = 6; h <= 23; h++) {
    const r = test(hours[h]);
    if (r && s === null) s = h;
    if ((!r || h === 23) && s !== null) { const e = r ? 24 : h; wins.push(`${String(s).padStart(2, '0')}–${String(e).padStart(2, '0')}시`); s = null; }
  }
  const early = [0, 1, 2, 3, 4, 5].some(h => isWet(hours[h]));
  return { early, wins };
}

/** 시간대별 비 막대 (06~23시). compact=true면 라벨 없이 작게 */
export function rainBar(hours = [], compact = false) {
  if (!hours.length) return '';
  const cols = [];
  for (let h = 6; h <= 23; h++) {
    const [pop, mm] = hours[h] || [0, 0];
    const lvl = mm >= 2 ? 3 : mm >= 0.3 ? 2 : pop >= 60 ? 1 : 0;
    cols.push(`<i class="rb__c rb__l${lvl}" style="--p:${Math.max(6, pop)}%" title="${h}시 · ${pop}% · ${mm}mm"></i>`);
  }
  const labels = compact ? '' : `<div class="rb__x">${[6, 9, 12, 15, 18, 21].map(h => `<span>${h}</span>`).join('')}</div>`;
  return `<div class="rb ${compact ? 'rb--sm' : ''}"><div class="rb__bars">${cols.join('')}</div>${labels}</div>`;
}

export function rainSummary(wx) {
  if (!wx) return '';
  const { early, wins } = rainWindows(wx.hours, isWet);
  const maybe = rainWindows(wx.hours, isMaybe).wins;
  const parts = [];
  if (early) parts.push('새벽 비');
  if (wins.length) parts.push(`${wins.join(', ')} 비`);
  if (maybe.length) parts.push(`${maybe.join(', ')} 비 가능성`);
  return parts.length ? parts.join(' · ') : '비 소식 없음';
}
