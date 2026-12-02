/* global L */
// 지도 탭: Google Maps API 키가 있으면 구글 지도, 없거나 오류면 Leaflet(OSM) 지도
import { getTrip, onChange } from './store.js';
import { $, esc, fmtDate, dayColor, toast } from './util.js';
import { hasGeo, placeUrl, dirUrl } from './gmaps.js';
import { gmapsKey, loadGoogle, onAuthFail } from './gmapsapi.js';
import { getSettings } from './store.js';

let provider = null;          // 'google' | 'leaflet'
let initPromise = null;
let filter = 'all';
let needsFit = true;
let watchId = null, firstFix = false, lastPos = null;

// Leaflet
let lmap, llayer, lme;
// Google
let gm, gmap, ginfo, gme, gitems = [];

const isActive = () => $('#view-map').classList.contains('is-active');

export async function showMap(dayId) {
  if (dayId) { filter = dayId; needsFit = true; }
  if (!initPromise) initPromise = init();
  await initPromise;
  if (provider === 'leaflet') requestAnimationFrame(() => { lmap.invalidateSize(); render(); });
  else render();
}

async function init() {
  $('#mapDays').addEventListener('click', e => {
    const b = e.target.closest('[data-day]');
    if (!b) return;
    filter = b.dataset.day; needsFit = true; render();
  });
  $('#btnLocate').addEventListener('click', toggleLocate);
  onChange(() => { if (isActive()) render(); });

  // 오프라인이거나 '항상 기본 지도'면 받아둔 지도(OSM)로
  if (gmapsKey() && !getSettings().forceOsm && navigator.onLine) {
    try {
      await initGoogle();
      provider = 'google';
      onAuthFail(fallbackToLeaflet);
      return;
    } catch (e) {
      console.warn(e);
      toast('구글 지도를 불러오지 못해 기본 지도로 표시합니다');
    }
  }
  initLeaflet();
  provider = 'leaflet';
}

function freshMapEl() {
  const old = $('#map');
  const el = document.createElement('div');
  el.id = 'map';
  old.replaceWith(el);
  return el;
}

function fallbackToLeaflet() {
  if (provider === 'leaflet') return;
  gitems = []; gmap = null; gme = null;
  freshMapEl();
  initLeaflet();
  provider = 'leaflet';
  needsFit = true;
  if (lastPos) drawMe(lastPos);
  render();
  toast('Google Maps API 키 오류 — 기본 지도로 전환했어요 (설정에서 키 확인)');
}

/* ---------- 초기화 ---------- */
function initLeaflet() {
  lmap = L.map('map', { zoomControl: false }).setView([34.68, 135.5], 11);
  L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    subdomains: 'abcd', maxZoom: 20, crossOrigin: true,   // CORS → 서비스워커가 캐시 가능
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>',
  }).addTo(lmap);
  llayer = L.layerGroup().addTo(lmap);
  if (isActive()) requestAnimationFrame(() => lmap.invalidateSize());
}

async function initGoogle() {
  gm = await loadGoogle();
  const [{ Map, InfoWindow, Polyline }, { Marker }, core] = await Promise.all([
    gm.importLibrary('maps'), gm.importLibrary('marker'), gm.importLibrary('core'),
  ]);
  gm = { ...core, Polyline, _Marker: Marker };
  gmap = new Map($('#map'), {
    center: { lat: 34.68, lng: 135.5 }, zoom: 11,
    disableDefaultUI: true, gestureHandling: 'greedy', clickableIcons: true,
  });
  ginfo = new InfoWindow();
}

/* ---------- 렌더 ---------- */
function collect() {
  const trip = getTrip();
  if (filter !== 'all' && !trip.days.some(d => d.id === filter)) filter = 'all';
  $('#mapDays').innerHTML =
    `<button class="chip ${filter === 'all' ? 'is-on' : ''}" data-day="all">전체</button>` +
    trip.days.map((d, i) => `<button class="chip ${filter === d.id ? 'is-on' : ''}" data-day="${d.id}" style="--c:${dayColor(i)}"><span class="sw"></span>Day ${i + 1}</button>`).join('');

  const groups = [];
  trip.days.forEach((d, di) => {
    if (filter !== 'all' && filter !== d.id) return;
    const pts = [];
    d.items.forEach((it, i) => { if (hasGeo(it)) pts.push({ it, n: i + 1 }); });
    groups.push({ day: d, di, color: dayColor(di), pts });
  });
  return groups;
}

const popupHTML = (g, it) => `
  <div class="pop__k">DAY ${g.di + 1} · ${esc(fmtDate(g.day.date))}${it.time ? ' · ' + esc(it.time) : ''}</div>
  <div class="pop__t">${esc(it.name)}</div>
  ${it.memo ? `<div class="pop__m">${esc(it.memo.split('\n')[0])}</div>` : ''}
  <div class="pop__a">
    <a href="${esc(placeUrl(it))}" target="_blank" rel="noopener">구글맵</a>
    <a href="${esc(dirUrl(it))}" target="_blank" rel="noopener">길찾기</a>
  </div>`;

function render() {
  if (!provider) return;
  const groups = collect();
  provider === 'google' ? renderGoogle(groups) : renderLeaflet(groups);
}

function renderLeaflet(groups) {
  llayer.clearLayers();
  const bounds = [];
  for (const g of groups) {
    const line = [];
    for (const { it, n } of g.pts) {
      const ll = [it.lat, it.lng];
      line.push(ll); bounds.push(ll);
      const icon = L.divIcon({ className: `pin ${it.done ? 'is-done' : ''}`, html: `<span style="--c:${g.color}">${n}</span>`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
      L.marker(ll, { icon }).addTo(llayer).bindPopup(popupHTML(g, it));
    }
    if (line.length > 1) L.polyline(line, { color: g.color, weight: 3, opacity: .75, dashArray: '6 8' }).addTo(llayer);
  }
  if (needsFit && bounds.length) { lmap.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 }); needsFit = false; }
}

function renderGoogle(groups) {
  gitems.forEach(o => o.setMap(null));
  gitems = [];
  const bounds = new gm.LatLngBounds();
  let count = 0;
  for (const g of groups) {
    const path = [];
    for (const { it, n } of g.pts) {
      const pos = { lat: it.lat, lng: it.lng };
      path.push(pos); bounds.extend(pos); count++;
      const m = new gm._Marker({
        position: pos, map: gmap, zIndex: 100 + n, title: it.name,
        label: { text: String(n), color: '#fff', fontSize: '12px', fontWeight: '800' },
        icon: { path: gm.SymbolPath.CIRCLE, scale: 13, fillColor: g.color, fillOpacity: it.done ? .45 : 1, strokeColor: '#fff', strokeWeight: 2.5 },
      });
      m.addListener('click', () => { ginfo.setContent(popupHTML(g, it)); ginfo.open({ anchor: m, map: gmap }); });
      gitems.push(m);
    }
    if (path.length > 1) {
      gitems.push(new gm.Polyline({
        path, map: gmap, strokeOpacity: 0,
        icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: .8, strokeColor: g.color, scale: 3 }, offset: '0', repeat: '12px' }],
      }));
    }
  }
  if (needsFit && count) {
    gmap.fitBounds(bounds, 60);
    gm.event.addListenerOnce(gmap, 'idle', () => { if (gmap.getZoom() > 15) gmap.setZoom(15); });
    needsFit = false;
  }
}

/* ---------- 내 위치 ---------- */
function drawMe(ll) {
  if (provider === 'google') {
    const pos = { lat: ll[0], lng: ll[1] };
    if (!gme) gme = new gm._Marker({ position: pos, map: gmap, zIndex: 9999, clickable: false, icon: { path: gm.SymbolPath.CIRCLE, scale: 8, fillColor: '#2B6CB0', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 3 } });
    else gme.setPosition(pos);
  } else {
    if (!lme) lme = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), zIndexOffset: 1000 }).addTo(lmap);
    else lme.setLatLng(ll);
  }
}
function panTo(ll) {
  if (provider === 'google') { gmap.panTo({ lat: ll[0], lng: ll[1] }); if (gmap.getZoom() < 15) gmap.setZoom(15); }
  else lmap.setView(ll, Math.max(lmap.getZoom(), 15));
}
function clearMe() {
  gme?.setMap(null); gme = null;
  lme?.remove(); lme = null;
}

function toggleLocate() {
  const btn = $('#btnLocate');
  if (watchId != null) {
    navigator.geolocation.clearWatch(watchId); watchId = null; lastPos = null;
    clearMe(); btn.classList.remove('is-on');
    return;
  }
  if (!('geolocation' in navigator)) return toast('위치 기능을 지원하지 않는 브라우저예요');
  btn.classList.add('is-on'); firstFix = true;
  watchId = navigator.geolocation.watchPosition(pos => {
    lastPos = [pos.coords.latitude, pos.coords.longitude];
    drawMe(lastPos);
    if (firstFix) { panTo(lastPos); firstFix = false; }
  }, err => {
    toast(err.code === 1 ? '위치 권한을 허용해 주세요' : '현재 위치를 가져오지 못했어요');
    btn.classList.remove('is-on'); watchId = null;
  }, { enableHighAccuracy: true, maximumAge: 10000 });
}
