// 여행 기간 시간대별 예보 변경 감시 (GitHub Actions에서 3시간마다 실행, Node 20+, 의존성 없음)
// - data/trip.json 의 일자별 장소 중심 좌표로 Open-Meteo 시간대별 예보를 받음
// - 직전 예보(latest)와 비교해 바뀐 점을 data/weather-log.json 에 기록
// - 바뀐 점이 있으면 GITHUB_OUTPUT 에 changed=true, 알림 본문을 WEATHER_MSG 파일로 출력
import fs from 'node:fs';

const TRIP_PATH = 'data/trip.json';
const LOG_PATH = 'data/weather-log.json';
const MSG_PATH = process.env.WEATHER_MSG || '/tmp/weather-msg.md';
const MAX_CHANGES = 200;

const isWet = hr => !!hr && hr[1] >= 0.3;
const isMaybe = hr => !!hr && hr[1] < 0.3 && hr[0] >= 60;
const isRainy = hr => isWet(hr) || isMaybe(hr);
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const fmt = iso => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)} ${WD[new Date(`${iso}T12:00:00Z`).getUTCDay()]}`;
const kstNow = () => new Date(Date.now() + 9 * 3600e3);
const kstDate = () => kstNow().toISOString().slice(0, 10);
const kstStamp = iso => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(5, 16).replace('T', ' ').replace('-', '/');

function windows(hours, test) {
  const out = [];
  let s = null;
  for (let h = 6; h <= 23; h++) {
    const r = test(hours[h]);
    if (r && s === null) s = h;
    if ((!r || h === 23) && s !== null) { out.push(`${String(s).padStart(2, '0')}–${String(r ? 24 : h).padStart(2, '0')}시`); s = null; }
  }
  return out.join(', ') || '없음';
}

function dayPoints(trip) {
  return trip.days.filter(d => d.date).map((d, i) => {
    const geo = d.items.filter(it => Number.isFinite(it.lat) && Number.isFinite(it.lng));
    const use = geo.filter(it => it.cat !== 'move').length ? geo.filter(it => it.cat !== 'move') : geo;
    const lat = use.length ? use.reduce((a, p) => a + p.lat, 0) / use.length : 34.69;
    const lng = use.length ? use.reduce((a, p) => a + p.lng, 0) / use.length : 135.5;
    return { n: i + 1, date: d.date, title: d.title || '', lat: +lat.toFixed(2), lng: +lng.toFixed(2), items: d.items.filter(it => it.time).map(it => ({ time: it.time, name: it.name })) };
  });
}

async function forecast(days) {
  const p = new URLSearchParams({
    latitude: days.map(d => d.lat).join(','),
    longitude: days.map(d => d.lng).join(','),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    hourly: 'precipitation_probability,precipitation',
    timezone: 'Asia/Tokyo',
    start_date: days[0].date,
    end_date: days.at(-1).date,
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${p}`);
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}: ${await r.text()}`);
  const j = await r.json();
  const arr = Array.isArray(j) ? j : [j];
  return days.map((d, i) => {
    const dd = arr[i].daily, hh = arr[i].hourly;
    const k = dd.time.indexOf(d.date);
    if (k < 0) return null;
    const hours = [];
    hh.time.forEach((t, x) => { if (t.startsWith(d.date)) hours.push([hh.precipitation_probability[x] ?? 0, +(hh.precipitation[x] ?? 0).toFixed(1)]); });
    return {
      n: d.n, date: d.date, title: d.title, lat: d.lat, lng: d.lng,
      code: dd.weather_code[k], max: Math.round(dd.temperature_2m_max[k]), min: Math.round(dd.temperature_2m_min[k]),
      pop: dd.precipitation_probability_max[k] ?? 0, hours, items: d.items,
    };
  }).filter(Boolean);
}

function compare(prev, cur) {
  const lines = [];
  for (const c of cur) {
    const p = prev.find(x => x.date === c.date);
    if (!p) continue;
    const label = `Day ${c.n} (${fmt(c.date)}) ${c.title}`;
    const out = [];
    const pw = windows(p.hours, isWet), cw = windows(c.hours, isWet);
    if (pw !== cw) out.push(`비 시간대: ${pw} → **${cw}**`);
    const pm = windows(p.hours, isMaybe), cm = windows(c.hours, isMaybe);
    if (pm !== cm) out.push(`비 가능성: ${pm} → ${cm}`);
    if (Math.abs(c.pop - p.pop) >= 15) out.push(`최고 강수확률 ${p.pop}% → **${c.pop}%**`);
    if (Math.abs(c.max - p.max) >= 3 || Math.abs(c.min - p.min) >= 3) out.push(`기온 ${p.min}~${p.max}° → ${c.min}~${c.max}°`);
    for (const it of c.items) {
      const h = parseInt(it.time, 10);
      const a = isRainy(p.hours[h]), b = isRainy(c.hours[h]);
      if (a !== b) out.push(`${it.time} ${it.name}: ${b ? `☔ 비 예보 생김 (${c.hours[h][0]}%, ${c.hours[h][1]}mm)` : '☀️ 비 예보 사라짐'}`);
    }
    if (out.length) lines.push({ date: c.date, label, out });
  }
  return lines;
}

const trip = JSON.parse(fs.readFileSync(TRIP_PATH, 'utf8'));
const log = fs.existsSync(LOG_PATH) ? JSON.parse(fs.readFileSync(LOG_PATH, 'utf8')) : { baseline: null, latest: null, changes: [] };
const all = dayPoints(trip);
const today = kstDate();
const active = all.filter(d => d.date >= today);
const setOut = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };

if (!active.length) { console.log('여행이 끝나 감시를 멈춥니다'); setOut('changed', 'false'); process.exit(0); }
// Open-Meteo 예보는 16일까지: 그보다 먼 일정은 아직 확인 불가
const horizon = new Date(kstNow().getTime() + 15 * 86400e3).toISOString().slice(0, 10);
const days = active.filter(d => d.date <= horizon);
if (!days.length) { console.log('아직 예보 범위 밖'); setOut('changed', 'false'); process.exit(0); }

const snap = { at: new Date().toISOString(), days: await forecast(days) };

if (!log.latest) {
  log.baseline = snap; log.latest = snap;
  fs.writeFileSync(LOG_PATH, JSON.stringify(log));
  console.log('기준 예보를 저장했어요');
  setOut('changed', 'false'); setOut('baseline', 'true');
  process.exit(0);
}

const diff = compare(log.latest.days, snap.days);
const prevAt = log.latest.at;
log.latest = snap;
if (!diff.length) { console.log('변경 없음'); setOut('changed', 'false'); process.exit(0); }

log.changes.unshift({ at: snap.at, prevAt, days: diff });
log.changes = log.changes.slice(0, MAX_CHANGES);
fs.writeFileSync(LOG_PATH, JSON.stringify(log));

const owner = process.env.GITHUB_REPOSITORY_OWNER ? `@${process.env.GITHUB_REPOSITORY_OWNER} ` : '';
const msg = [`${owner}☔ **여행 날씨 예보가 바뀌었어요** (${kstStamp(snap.at)} KST 기준)`, '',
  ...diff.flatMap(d => [`**${d.label}**`, ...d.out.map(o => `- ${o}`), '']),
  '앱의 **오늘** 탭 → 날씨 변경 기록에서 전체 내역을 볼 수 있어요.'].join('\n');
fs.writeFileSync(MSG_PATH, msg);
console.log(msg);
setOut('changed', 'true');
