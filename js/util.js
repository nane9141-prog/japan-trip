export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const uid = () => Math.random().toString(36).slice(2, 10);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const parse = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };

export function fmtDate(iso, long = false) {
  if (!iso) return '';
  const dt = parse(iso);
  return long
    ? `${dt.getMonth() + 1}월 ${dt.getDate()}일 (${WD[dt.getDay()]})`
    : `${dt.getMonth() + 1}/${dt.getDate()} ${WD[dt.getDay()]}`;
}
export function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export function addDays(iso, n) {
  const dt = parse(iso); dt.setDate(dt.getDate() + n);
  return new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);

let toastTimer;
export function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 2400);
}

export const DAY_COLORS = ['#E2462B', '#2B6CB0', '#2F855A', '#B7791F', '#6B46C1', '#00838F', '#D53F8C', '#4A5568'];
export const dayColor = i => DAY_COLORS[i % DAY_COLORS.length];

export const CATS = {
  sight: { label: '관광', icon: '⛩️' },
  food: { label: '식사', icon: '🍜' },
  cafe: { label: '카페', icon: '☕' },
  shop: { label: '쇼핑', icon: '🛍️' },
  stay: { label: '숙소', icon: '🏨' },
  move: { label: '이동', icon: '🚆' },
  etc: { label: '기타', icon: '📍' },
};
