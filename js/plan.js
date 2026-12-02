import { getTrip, mutate, onChange, findItem } from './store.js';
import { $, esc, uid, fmtDate, todayISO, addDays, toast, dayColor, CATS } from './util.js';
import { openAiEdit } from './aiedit.js';
import { tripWeather, onWeather, cachedWeather, wmo, rainBar, rainSummary, isRainy } from './weather.js';
import { hasGeo, placeUrl, dirUrl, routeUrl, parseLocation, searchPlaces } from './gmaps.js';

let cur = null;          // 선택된 일자 id
let editing = null;      // 편집 중 장소의 위치 정보
let onShowMap = () => {};

const ICON = {
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 15 6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/></svg>',
};

export const currentDayId = () => cur;
export function setCurrentDay(id) { cur = id; render(); }

export function initPlan(opts) {
  onShowMap = opts.onShowMap;
  const catSel = $('#itemForm').cat;
  catSel.innerHTML = Object.entries(CATS).map(([k, c]) => `<option value="${k}">${c.icon} ${c.label}</option>`).join('');

  $('#view-plan').addEventListener('click', onClick);
  $('#itemForm').addEventListener('submit', saveItem);
  $('#itemForm').loc.addEventListener('input', onLocInput);
  $('#itemDelete').addEventListener('click', deleteItem);
  $('#btnSearch').addEventListener('click', doSearch);
  $('#searchQ').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
  $('#searchResults').addEventListener('click', pickResult);
  $('#dayForm').addEventListener('submit', saveDay);
  $('#dayDelete').addEventListener('click', deleteDay);
  for (const d of [$('#itemDialog'), $('#dayDialog')]) {
    d.addEventListener('click', e => { if (e.target === d) d.close(); }); // 배경 탭으로 닫기
  }

  onChange(render);
  onWeather(render);
  render();
  tripWeather(getTrip()).catch(() => {});
  onChange(() => tripWeather(getTrip()).catch(() => {}));
}

function pickInitialDay(trip) {
  const t = todayISO();
  return (trip.days.find(d => d.date === t) || trip.days[0])?.id ?? null;
}

export function render() {
  const trip = getTrip();
  if (!trip.days.some(d => d.id === cur)) cur = pickInitialDay(trip);

  $('#dayChips').innerHTML = trip.days.map((d, i) => `
    <button class="chip ${d.id === cur ? 'is-on' : ''}" data-act="day" data-id="${d.id}" style="--c:${dayColor(i)}">
      <span class="sw"></span>Day ${i + 1} <small>${esc(fmtDate(d.date))}</small>
    </button>`).join('') +
    `<button class="chip chip--add" data-act="add-day">＋ 일자</button>`;

  const di = trip.days.findIndex(d => d.id === cur);
  const day = trip.days[di];
  const body = $('#dayBody');
  if (!day) {
    body.innerHTML = `<div class="empty">아직 일정이 없어요.<br><br><button class="btn btn--primary" data-act="add-day">첫 일자 추가</button></div>`;
    return;
  }
  const color = dayColor(di);
  const items = day.items;
  const wx = cachedWeather()[day.id];
  const route = routeUrl(items);

  body.innerHTML = `
    <div class="dayhead">
      <div>
        <div class="dayhead__k">DAY ${di + 1} · ${esc(fmtDate(day.date, true))}</div>
        <div class="dayhead__t">${esc(day.title || '제목 없음')}</div>
      </div>
      <button class="btn btn--sm" data-act="edit-day">편집</button>
    </div>
    ${wx ? `
    <div class="daywx">
      <div class="daywx__top"><span>${wmo(wx.code)[0]} ${wmo(wx.code)[1]} · ${wx.min}°~${wx.max}° · 강수확률 ${wx.pop}%</span><b class="${wx.pop >= 50 ? 'is-rain' : ''}">${esc(rainSummary(wx))}</b></div>
      ${rainBar(wx.hours)}
    </div>` : ''}
    <div class="dayactions">
      <button class="btn btn--sm" data-act="map">🗺 지도에서 보기</button>
      ${route ? `<a class="btn btn--sm" href="${esc(route)}" target="_blank" rel="noopener">구글맵 하루 동선</a>` : ''}
      <button class="btn btn--sm" data-act="add-item">＋ 장소</button>
    </div>
    ${items.length ? `<ol class="tl">${items.map((it, i) => itemHTML(it, i, items[i + 1], color, i === 0, i === items.length - 1, wx)).join('')}</ol>`
      : `<div class="empty">이 날의 장소를 추가해 보세요.</div>`}
    <div class="addrow"><button class="btn btn--block" data-act="add-item">＋ 장소 추가</button></div>`;
}

function itemHTML(it, i, next, color, first, last, wx) {
  const cat = CATS[it.cat] || CATS.etc;
  const hr = it.time && wx?.hours ? wx.hours[parseInt(it.time, 10)] : null;
  const rain = isRainy(hr) ? `<span class="tag tag--rain${hr[1] < 0.3 ? ' tag--maybe' : ''}">☔ ${hr[0]}%${hr[1] >= 0.3 ? ` · ${hr[1]}mm` : ''}</span>` : '';
  const leg = next ? `
    <li class="tl__row"><div></div>
      <div class="leg"><span>다음</span>
        <a href="${esc(dirUrl(next, it, 'transit'))}" target="_blank" rel="noopener">🚇 대중교통</a>
        <a href="${esc(dirUrl(next, it, 'walking'))}" target="_blank" rel="noopener">🚶 도보</a>
      </div>
    </li>` : '';
  return `
    <li class="tl__row ${it.done ? 'is-done' : ''}">
      <div class="tl__time">${esc(it.time || '')}</div>
      <div class="card">
        <div class="card__head">
          <button class="num" style="--c:${color}" data-act="toggle" data-id="${it.id}" aria-label="방문 체크">${it.done ? '✓' : i + 1}</button>
          <div class="card__main">
            <div class="card__name">${esc(it.name)}</div>
            <div class="card__meta"><span class="tag">${cat.icon} ${cat.label}</span>${rain}${hasGeo(it) || it.gmaps ? '' : '<span>위치 미지정</span>'}</div>
            ${it.memo ? `<div class="card__memo">${esc(it.memo)}</div>` : ''}
          </div>
        </div>
        <div class="card__actions">
          <a class="btn btn--sm" href="${esc(placeUrl(it))}" target="_blank" rel="noopener">구글맵</a>
          <a class="btn btn--sm" href="${esc(dirUrl(it))}" target="_blank" rel="noopener">여기로 길찾기</a>
          <span class="spacer"></span>
          ${first ? '' : `<button class="mini" data-act="up" data-id="${it.id}" aria-label="위로">${ICON.up}</button>`}
          ${last ? '' : `<button class="mini" data-act="down" data-id="${it.id}" aria-label="아래로">${ICON.down}</button>`}
          <button class="mini" data-act="edit" data-id="${it.id}" aria-label="편집">${ICON.edit}</button>
        </div>
      </div>
    </li>${leg}<li class="tl__gap"></li>`;
}

function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act, id } = b.dataset;
  switch (act) {
    case 'day': cur = id; render(); break;
    case 'add-day': addDay(); break;
    case 'edit-day': openDay(); break;
    case 'add-item': openItem(null); break;
    case 'edit': openItem(id); break;
    case 'map': onShowMap(cur); break;
    case 'ai': openAiEdit(); break;
    case 'toggle': mutate(() => { const f = findItem(id); f.item.done = !f.item.done; }); break;
    case 'up': case 'down': mutate(() => {
      const f = findItem(id); const j = f.index + (act === 'up' ? -1 : 1);
      [f.day.items[f.index], f.day.items[j]] = [f.day.items[j], f.day.items[f.index]];
    }); break;
  }
}

/* ---------- 일자 ---------- */
function addDay() {
  const trip = getTrip();
  const last = trip.days.at(-1);
  const date = last?.date ? addDays(last.date, 1) : todayISO();
  const day = { id: uid(), date, title: '', items: [] };
  cur = day.id;
  mutate(t => t.days.push(day));
  openDay();
}

function openDay() {
  const day = getTrip().days.find(d => d.id === cur);
  if (!day) return;
  const f = $('#dayForm');
  f.date.value = day.date || '';
  f.title.value = day.title || '';
  $('#dayDialog').showModal();
}

function saveDay(e) {
  if (e.submitter?.value !== 'save') return;
  const f = $('#dayForm');
  mutate(t => {
    const d = t.days.find(x => x.id === cur);
    d.date = f.date.value; d.title = f.title.value.trim();
    t.days.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  });
}

function deleteDay() {
  const day = getTrip().days.find(d => d.id === cur);
  if (!day) return;
  if (day.items.length && !confirm(`이 일자와 장소 ${day.items.length}곳을 삭제할까요?`)) return;
  mutate(t => { t.days = t.days.filter(d => d.id !== cur); });
  $('#dayDialog').close();
}

/* ---------- 장소 ---------- */
function openItem(id) {
  const trip = getTrip();
  if (!trip.days.length) { addDay(); return; }
  const found = id ? findItem(id) : null;
  const it = found?.item || { name: '', time: '', cat: 'sight', memo: '' };
  editing = { id, lat: it.lat ?? null, lng: it.lng ?? null, gmaps: it.gmaps || '', address: it.address || '', pid: it.pid || '' };

  const f = $('#itemForm');
  f.name.value = it.name || '';
  f.time.value = it.time || '';
  f.cat.value = it.cat || 'sight';
  f.memo.value = it.memo || '';
  f.loc.value = it.gmaps || (hasGeo(it) ? `${it.lat}, ${it.lng}` : '');
  f.day.innerHTML = trip.days.map((d, i) =>
    `<option value="${d.id}">Day ${i + 1} · ${esc(fmtDate(d.date))}${d.title ? ' · ' + esc(d.title) : ''}</option>`).join('');
  f.day.value = found?.day.id || cur;

  $('#itemDialogTitle').textContent = id ? '장소 편집' : '장소 추가';
  $('#itemDelete').hidden = !id;
  $('#searchQ').value = '';
  $('#searchResults').innerHTML = '';
  updateLocInfo();
  $('#itemDialog').showModal();
}

function updateLocInfo() {
  const el = $('#locInfo');
  if (Number.isFinite(editing.lat)) el.innerHTML = `<span class="ok">● 위치 지정됨${editing.pid ? ' · Google 장소 연결' : ''}</span> ${editing.lat.toFixed(5)}, ${editing.lng.toFixed(5)}${editing.address ? ' · ' + esc(editing.address.split(',').slice(0, 3).join(',')) : ''}`;
  else if (editing.gmaps) el.innerHTML = `<span class="ok">● 구글맵 링크 연결됨</span> (좌표가 없어 앱 지도에는 표시되지 않아요)`;
  else el.textContent = '위치가 없으면 구글맵에서 이름으로 검색합니다.';
}

function onLocInput(e) {
  const v = e.target.value.trim();
  const p = parseLocation(v);
  editing.gmaps = p?.url || '';
  editing.pid = '';
  editing.lat = p?.lat ?? null;
  editing.lng = p?.lng ?? null;
  editing.address = '';
  if (p?.name && !$('#itemForm').name.value) $('#itemForm').name.value = p.name;
  if (p?.url && /goo\.gl|maps\.app/.test(p.url) && p.lat == null) {
    $('#locInfo').innerHTML = '단축 링크는 좌표를 읽을 수 없어요. 구글맵에서 장소를 연 뒤 <b>브라우저 주소창 URL</b>을 붙여넣으면 지도에도 표시됩니다.';
    return;
  }
  updateLocInfo();
}

let lastSearch = 0;
async function doSearch() {
  const qv = $('#searchQ').value.trim() || $('#itemForm').name.value.trim();
  if (!qv) return toast('검색어를 입력하세요');
  if (Date.now() - lastSearch < 1100) return; // Nominatim 이용정책: 초당 1회
  lastSearch = Date.now();
  const ul = $('#searchResults');
  ul.innerHTML = '<li class="hint">검색 중…</li>';
  try {
    const { source, results: rs } = await searchPlaces(qv, tripCenter());
    ul.innerHTML = rs.length
      ? rs.map((r, i) => `<li><button type="button" data-i="${i}"><b>${esc(r.name)}</b><small>${esc(r.address)}</small></button></li>`).join('')
      : '<li class="hint">결과 없음 — 일본어/영어 이름으로 검색하거나 구글맵 링크를 붙여넣으세요.</li>';
    if (rs.length) ul.insertAdjacentHTML('beforeend', `<li class="hint">${source === 'google' ? 'Google 장소 검색' : 'OpenStreetMap 검색'}</li>`);
    ul._results = rs;
  } catch (err) {
    ul.innerHTML = `<li class="hint">검색 실패: ${esc(err.message)}</li>`;
  }
}

function pickResult(e) {
  const b = e.target.closest('button[data-i]');
  if (!b) return;
  const r = $('#searchResults')._results[+b.dataset.i];
  Object.assign(editing, { lat: r.lat, lng: r.lng, address: r.address, gmaps: '', pid: r.pid || '' });
  const f = $('#itemForm');
  if (!f.name.value.trim()) f.name.value = r.name;
  f.loc.value = `${r.lat}, ${r.lng}`;
  $('#searchResults').innerHTML = '';
  updateLocInfo();
}

function tripCenter() {
  const pts = getTrip().days.flatMap(d => d.items).filter(hasGeo);
  if (!pts.length) return { lat: 34.8, lng: 135.6 };
  return { lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng: pts.reduce((a, p) => a + p.lng, 0) / pts.length };
}

function insertByTime(items, it) {
  if (!it.time) { items.push(it); return; }
  const i = items.findIndex(x => x.time && x.time > it.time);
  i === -1 ? items.push(it) : items.splice(i, 0, it);
}

function saveItem(e) {
  if (e.submitter?.value !== 'save') return;
  const f = $('#itemForm');
  const prev = editing.id ? findItem(editing.id) : null;
  const it = {
    ...(prev?.item || {}),
    id: editing.id || uid(),
    name: f.name.value.trim(),
    time: f.time.value,
    cat: f.cat.value,
    memo: f.memo.value.trim(),
    lat: Number.isFinite(editing.lat) ? editing.lat : null,
    lng: Number.isFinite(editing.lng) ? editing.lng : null,
    gmaps: editing.gmaps || '',
    pid: editing.pid || '',
    address: editing.address || '',
  };
  const targetId = f.day.value;
  mutate(t => {
    const target = t.days.find(d => d.id === targetId);
    if (prev && prev.day.id === targetId && prev.item.time === it.time) {
      prev.day.items[prev.index] = it;           // 같은 날·같은 시간 → 제자리 수정
    } else {
      if (prev) prev.day.items.splice(prev.index, 1);
      insertByTime(target.items, it);
    }
  });
  if (targetId !== cur) { cur = targetId; render(); }
  toast(prev ? '수정했어요' : '추가했어요');
}

function deleteItem() {
  if (!editing.id || !confirm('이 장소를 삭제할까요?')) return;
  mutate(() => { const f = findItem(editing.id); f.day.items.splice(f.index, 1); });
  $('#itemDialog').close();
}
