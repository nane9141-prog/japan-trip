// 오늘 화면: 다음 일정, 날씨, 비 예보 시 일정 바꾸기, 오늘 지출
import { getTrip, onChange, mutate, findItem } from './store.js';
import { $, esc, fmtDate, todayISO, diffDays, dayColor, CATS } from './util.js';
import { placeUrl, dirUrl } from './gmaps.js';
import { tripWeather, wmo } from './weather.js';
import { walletSummary } from './wallet.js';

let weather = {};
let nav = {};
const RAIN = 60;

export function initToday(opts) {
  nav = opts;
  $('#view-today').addEventListener('click', onClick);
  onChange(() => { if (isActive()) renderToday(); });
  setInterval(() => { if (isActive() && document.visibilityState === 'visible') renderToday(); }, 60000);
}
const isActive = () => $('#view-today').classList.contains('is-active');

export async function renderToday() {
  draw();
  try {
    weather = await tripWeather(getTrip());
    draw();
  } catch { /* 오프라인: 마지막 예보 또는 없음 */ }
}

const nowHM = () => new Date().toTimeString().slice(0, 5);
const toMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
function until(hm) {
  const d = toMin(hm) - toMin(nowHM());
  if (d < 0) return '진행 중';
  if (d < 60) return `${d}분 후`;
  return `${Math.floor(d / 60)}시간 ${d % 60 ? (d % 60) + '분 ' : ''}후`;
}

function draw() {
  const trip = getTrip();
  const el = $('#todayBody');
  const days = trip.days.filter(d => d.date);
  if (!days.length) {
    el.innerHTML = `<div class="empty">아직 일정이 없어요.<br><br><button class="btn btn--primary" data-t="plan">일정 만들기</button></div>`;
    return;
  }
  const t = todayISO();
  const first = days[0].date, last = days.at(-1).date;
  const di = trip.days.findIndex(d => d.date === t);
  let html = '';

  if (di > -1) html += nowCard(trip.days[di], di);
  else if (t < first) html += beforeCard(trip, diffDays(t, first));
  else html += `<div class="tcard"><div class="tcard__k">여행 끝</div><div class="tcard__t">즐거운 여행이었길 바라요 🙌</div></div>`;

  html += rainCard(trip, t);
  html += weatherStrip(trip, t);
  html += walletCard();
  el.innerHTML = html;
}

function nowCard(day, di) {
  const items = day.items;
  const now = nowHM();
  const pending = items.filter(it => !it.done);
  // 시간이 지난 항목은 30분까지 '진행 중'으로 보고, 그 이후는 다음 항목으로
  const next = pending.find(it => it.time && toMin(it.time) >= toMin(now) - 30) || pending.find(it => !it.time) || null;
  const rest = next ? pending.slice(pending.indexOf(next) + 1) : [];
  const doneN = items.filter(it => it.done).length;
  const color = dayColor(di);

  if (!next) return `
    <div class="tcard">
      <div class="tcard__k" style="color:${color}">DAY ${di + 1} · ${esc(day.title || fmtDate(day.date, true))}</div>
      <div class="tcard__t">오늘 일정을 모두 마쳤어요 ✨</div>
      <button class="btn btn--sm" data-t="plan" data-day="${day.id}">오늘 일정 보기</button>
    </div>`;

  const cat = CATS[next.cat] || CATS.etc;
  return `
    <div class="tcard tcard--now" style="--c:${color}">
      <div class="tcard__k">DAY ${di + 1} · ${esc(day.title || '')} · ${doneN}/${items.length} 완료</div>
      <div class="tnext">
        <div class="tnext__time">${next.time ? `${esc(next.time)} <small>${until(next.time)}</small>` : '다음 일정'}</div>
        <div class="tnext__name">${cat.icon} ${esc(next.name)}</div>
        ${next.memo ? `<div class="tnext__memo">${esc(next.memo.split('\n')[0])}</div>` : ''}
        <div class="tnext__actions">
          <a class="btn btn--primary" href="${esc(dirUrl(next))}" target="_blank" rel="noopener">길찾기</a>
          <a class="btn" href="${esc(placeUrl(next))}" target="_blank" rel="noopener">구글맵</a>
          <button class="btn" data-t="done" data-id="${next.id}">✓ 완료</button>
        </div>
      </div>
      ${rest.length ? `<ul class="tlist">${rest.slice(0, 5).map(it => `<li><span>${esc(it.time || '')}</span>${esc(it.name)}</li>`).join('')}${rest.length > 5 ? `<li class="hint">외 ${rest.length - 5}곳</li>` : ''}</ul>` : ''}
      <button class="btn btn--sm btn--ghost" data-t="plan" data-day="${day.id}">전체 일정 →</button>
    </div>`;
}

function beforeCard(trip, dday) {
  const d1 = trip.days[0];
  return `
    <div class="tcard">
      <div class="tcard__k">출발까지</div>
      <div class="tcard__dday">D-${dday}</div>
      <div class="tcard__sub">Day 1 · ${esc(fmtDate(d1.date, true))} · ${esc(d1.title || '')}</div>
      <ul class="tlist">${d1.items.slice(0, 5).map(it => `<li><span>${esc(it.time || '')}</span>${esc(it.name)}</li>`).join('')}</ul>
      <button class="btn btn--sm btn--ghost" data-t="plan" data-day="${d1.id}">일정 보기 →</button>
    </div>`;
}

function rainCard(trip, t) {
  // 오늘 또는 앞으로 남은 일자 중 비 예보가 있는 가장 가까운 날
  const day = trip.days.find(d => d.date >= t && weather[d.id]?.pop >= RAIN);
  if (!day) return '';
  const di = trip.days.indexOf(day);
  const wx = weather[day.id];
  return `
    <div class="tcard tcard--rain">
      <div class="tcard__t">☔ Day ${di + 1} (${esc(fmtDate(day.date))}) 강수확률 ${wx.pop}%</div>
      <div class="tcard__sub">${esc(day.title || '')} — 실외 일정이 있다면 미리 바꿔 둘까요?</div>
      <button class="btn btn--sm" data-t="rain" data-day="${day.id}">✨ 실내 위주로 바꾸기</button>
    </div>`;
}

function weatherStrip(trip, t) {
  const cells = trip.days.filter(d => d.date).map((d, i) => {
    const wx = weather[d.id];
    const [icon, label] = wx ? wmo(wx.code) : ['·', '예보 전'];
    return `
      <li class="wx ${d.date === t ? 'is-today' : ''} ${wx?.pop >= RAIN ? 'is-rain' : ''}">
        <small>Day ${i + 1}</small>
        <small>${esc(fmtDate(d.date))}</small>
        <span class="wx__icon" title="${esc(label)}">${icon}</span>
        ${wx ? `<b>${wx.max}° <i>${wx.min}°</i></b><small>☔ ${wx.pop}%</small>` : `<small>${esc(label)}</small>`}
      </li>`;
  }).join('');
  return `<div class="section-head"><h3>날씨</h3><small class="hint">Open-Meteo · 여행 16일 전부터 표시</small></div><ul class="wxs">${cells}</ul>`;
}

function walletCard() {
  const s = walletSummary();
  return `
    <div class="tquick">
      <button class="tquick__b" data-t="wallet" data-seg="exp"><small>오늘 지출</small><b>¥${s.todayJPY.toLocaleString('ko-KR', { maximumFractionDigits: 0 })}</b><span>≈ ₩${s.todayKRW.toLocaleString('ko-KR')}</span></button>
      <button class="tquick__b" data-t="wallet" data-seg="book"><small>예약 정보</small><b>${s.bookings}건</b><span>항공·숙소·렌터카</span></button>
      <button class="tquick__b" data-t="cam"><small>메뉴판 번역</small><b>📷</b><span>사진 찍어 번역</span></button>
    </div>`;
}

function onClick(e) {
  const b = e.target.closest('[data-t]');
  if (!b) return;
  const { t, day, id, seg } = b.dataset;
  if (t === 'plan') nav.plan(day);
  if (t === 'done') mutate(() => { const f = findItem(id); if (f) f.item.done = true; });
  if (t === 'rain') nav.ai(day, '비 예보가 있어요. 이 날 일정을 실내 위주로 바꿔줘. 실외 장소는 가까운 실내 장소(미술관, 쇼핑몰, 실내 명소, 카페 등)로 대체하고 식사 장소는 유지해줘.');
  if (t === 'wallet') nav.wallet(seg);
  if (t === 'cam') nav.cam();
}
