/* global L */
import { getTrip, onChange } from './store.js';
import { $, esc, fmtDate, dayColor, toast } from './util.js';
import { hasGeo, placeUrl, dirUrl } from './gmaps.js';

let map, layer, meMarker, watchId = null, firstFix = false;
let filter = 'all';
let needsFit = true;

export function showMap(dayId) {
  if (dayId) { filter = dayId; needsFit = true; }
  if (!map) init();
  requestAnimationFrame(() => { map.invalidateSize(); render(); });
}

function init() {
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView([35.681, 139.767], 12);
  L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    subdomains: 'abcd', maxZoom: 20,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>',
  }).addTo(map);
  layer = L.layerGroup().addTo(map);

  $('#mapDays').addEventListener('click', e => {
    const b = e.target.closest('[data-day]');
    if (!b) return;
    filter = b.dataset.day; needsFit = true; render();
  });
  $('#btnLocate').addEventListener('click', toggleLocate);
  onChange(() => { if ($('#view-map').classList.contains('is-active')) render(); });
}

function render() {
  const trip = getTrip();
  if (filter !== 'all' && !trip.days.some(d => d.id === filter)) filter = 'all';

  $('#mapDays').innerHTML =
    `<button class="chip ${filter === 'all' ? 'is-on' : ''}" data-day="all">전체</button>` +
    trip.days.map((d, i) => `<button class="chip ${filter === d.id ? 'is-on' : ''}" data-day="${d.id}" style="--c:${dayColor(i)}"><span class="sw"></span>Day ${i + 1}</button>`).join('');

  layer.clearLayers();
  const bounds = [];
  trip.days.forEach((d, di) => {
    if (filter !== 'all' && filter !== d.id) return;
    const color = dayColor(di);
    const pts = [];
    d.items.forEach((it, i) => {
      if (!hasGeo(it)) return;
      const ll = [it.lat, it.lng];
      pts.push(ll); bounds.push(ll);
      const icon = L.divIcon({ className: `pin ${it.done ? 'is-done' : ''}`, html: `<span style="--c:${color}">${i + 1}</span>`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
      L.marker(ll, { icon }).addTo(layer).bindPopup(`
        <div class="pop__k">DAY ${di + 1} · ${esc(fmtDate(d.date))}${it.time ? ' · ' + esc(it.time) : ''}</div>
        <div class="pop__t">${esc(it.name)}</div>
        <div class="pop__a">
          <a href="${esc(placeUrl(it))}" target="_blank" rel="noopener">구글맵</a>
          <a href="${esc(dirUrl(it))}" target="_blank" rel="noopener">길찾기</a>
        </div>`);
    });
    if (pts.length > 1) L.polyline(pts, { color, weight: 3, opacity: .75, dashArray: '6 8' }).addTo(layer);
  });

  if (needsFit && bounds.length) {
    map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
    needsFit = false;
  }
}

function toggleLocate() {
  const btn = $('#btnLocate');
  if (watchId != null) {
    navigator.geolocation.clearWatch(watchId); watchId = null;
    meMarker?.remove(); meMarker = null; btn.classList.remove('is-on');
    return;
  }
  if (!('geolocation' in navigator)) return toast('위치 기능을 지원하지 않는 브라우저예요');
  btn.classList.add('is-on'); firstFix = true;
  watchId = navigator.geolocation.watchPosition(pos => {
    const ll = [pos.coords.latitude, pos.coords.longitude];
    if (!meMarker) meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), zIndexOffset: 1000 }).addTo(map);
    else meMarker.setLatLng(ll);
    if (firstFix) { map.setView(ll, Math.max(map.getZoom(), 15)); firstFix = false; }
  }, err => {
    toast(err.code === 1 ? '위치 권한을 허용해 주세요' : '현재 위치를 가져오지 못했어요');
    btn.classList.remove('is-on'); watchId = null;
  }, { enableHighAccuracy: true, maximumAge: 10000 });
}
