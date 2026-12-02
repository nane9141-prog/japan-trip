import { loadTrip, getTrip, onChange, mutate, replaceTrip, fetchRepoTrip, exportJSON, getSettings, saveSettings } from './store.js';
import { $, $$, fmtDate, todayISO, diffDays, toast } from './util.js';
import { initPlan, currentDayId, setCurrentDay } from './plan.js';
import { initAiEdit, openAiEdit } from './aiedit.js';
import { initToday, renderToday } from './today.js';
import { initWallet, renderWallet, showWalletSeg } from './wallet.js';
import { initCamera } from './camera.js';
import { planTiles, estimateMB, downloadTiles, offlineCount, clearOffline } from './offline.js';
import { AI_DEFAULT_MODEL } from './ai.js';
import { showMap } from './mapview.js';
import { initTalk } from './talk.js';
import { GMAPS_KEY } from './config.js';

const VIEWS = ['today', 'plan', 'map', 'talk', 'wallet', 'settings'];

function go(name, opts = {}) {
  if (!VIEWS.includes(name)) name = 'today';
  for (const v of $$('.view')) v.classList.toggle('is-active', v.dataset.view === name);
  for (const t of $$('.tab')) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  document.body.classList.toggle('on-map', name === 'map');
  document.body.classList.toggle('on-talk', name === 'talk');
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  if (name === 'map') showMap(opts.day);
  if (name === 'settings') renderSettings();
  if (name === 'today') renderToday();
  if (name === 'wallet') renderWallet();
  $('main .view.is-active')?.scrollTo(0, 0);
}

function renderHeader() {
  const t = getTrip();
  $('#tripTitle').textContent = t.title;
  document.title = t.title;
  const dates = t.days.map(d => d.date).filter(Boolean);
  if (!dates.length) { $('#tripSub').textContent = ''; return; }
  const first = dates[0], last = dates.at(-1), today = todayISO();
  const n = diffDays(first, last) + 1;
  let badge = '';
  if (today < first) badge = ` · D-${diffDays(today, first)}`;
  else if (today <= last) badge = ` · 여행 ${diffDays(first, today) + 1}일차`;
  $('#tripSub').textContent = `${fmtDate(first)} – ${fmtDate(last)} · ${n}일${badge}`;
}

/* ---------- 설정 ---------- */
function initSettings() {
  $('#setTitle').addEventListener('change', e => mutate(t => { t.title = e.target.value.trim() || '일본 여행'; }));
  $('#setProvider').addEventListener('change', e => { saveSettings({ provider: e.target.value }); renderSettings(); });
  $('#setAiProvider').addEventListener('change', e => { saveSettings({ aiProvider: e.target.value, aiModel: '' }); renderSettings(); });
  $('#setAiKey').addEventListener('change', e => { saveSettings({ aiKey: e.target.value.trim() }); toast('저장했어요'); });
  $('#setAiModel').addEventListener('change', e => saveSettings({ aiModel: e.target.value.trim() }));
  $('#setGmapsKey').addEventListener('change', e => {
    saveSettings({ gmapsKey: e.target.value.trim() });
    toast('지도 설정을 적용하려고 다시 불러옵니다');
    setTimeout(() => location.reload(), 700);
  });
  $('#setSaver').addEventListener('change', e => { saveSettings({ saver: e.target.checked }); toast(e.target.checked ? '데이터 절약 켜짐' : '데이터 절약 꺼짐'); });
  $('#setKey').addEventListener('change', e => { saveSettings({ gcpKey: e.target.value.trim() }); toast('저장했어요'); });
  $('#setForceOsm').addEventListener('change', e => {
    saveSettings({ forceOsm: e.target.checked });
    toast('지도 설정을 적용하려고 다시 불러옵니다');
    setTimeout(() => location.reload(), 700);
  });

  // 오프라인 지도
  let offCtl = null;
  $('#btnOffDl').addEventListener('click', async () => {
    if (offCtl) { offCtl.abort(); return; }
    const urls = planTiles(getTrip());
    if (!urls.length) return toast('위치가 지정된 장소가 없어요');
    if (!confirm(`지도 타일 ${urls.length.toLocaleString()}장 (약 ${estimateMB(urls.length)}MB)을 받을까요?\nWi-Fi 연결을 권장해요.`)) return;
    offCtl = new AbortController();
    const bar = $('#offProgress'); bar.hidden = false;
    $('#btnOffDl').textContent = '중지';
    const { fail } = await downloadTiles(urls, (d, n, f) => {
      bar.firstElementChild.style.width = `${(d / n) * 100}%`;
      $('#offState').textContent = `받는 중… ${d.toLocaleString()} / ${n.toLocaleString()}${f ? ` (실패 ${f})` : ''}`;
    }, offCtl.signal);
    const stopped = offCtl.signal.aborted;
    offCtl = null; bar.hidden = true;
    $('#btnOffDl').textContent = '일정 지역 지도 받기';
    await renderOffline();
    toast(stopped ? '중지했어요' : fail ? `완료 (실패 ${fail}장 — 다시 받으면 이어서 받아요)` : '오프라인 지도 준비 완료');
  });
  $('#btnUpdate').addEventListener('click', async () => {
    toast('최신 버전을 받는 중…');
    // 앱 파일 캐시만 지우고(오프라인 지도·데이터는 유지) 새로 받기
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('jt-v')).map(k => caches.delete(k)));
    const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
    await Promise.all(regs.map(r => r.unregister()));
    location.reload();
  });
  $('#btnOffClear').addEventListener('click', async () => {
    if (!confirm('받아둔 오프라인 지도를 삭제할까요?')) return;
    await clearOffline(); renderOffline(); toast('삭제했어요');
  });

  $('#btnExport').addEventListener('click', async () => {
    const json = exportJSON();
    const file = new File([json], 'trip.json', { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {          // 모바일: 공유 시트
      try { await navigator.share({ files: [file], title: 'trip.json' }); return; } catch { /* 취소 */ }
    }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: 'trip.json' });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#btnImport').addEventListener('click', () => $('#fileImport').click());
  $('#fileImport').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!confirm('현재 일정을 불러온 파일로 바꿀까요?')) return;
      replaceTrip(data); toast('불러왔어요');
    } catch { toast('JSON 형식이 올바르지 않아요'); }
    e.target.value = '';
  });
  $('#btnRepo').addEventListener('click', async () => {
    if (!confirm('이 기기의 일정을 저장소의 data/trip.json으로 바꿀까요?\n(이 기기에서 수정한 내용은 사라집니다)')) return;
    try { replaceTrip(await fetchRepoTrip()); toast('저장소 버전을 불러왔어요'); }
    catch { toast('불러오지 못했어요. 네트워크를 확인하세요'); }
  });
}

function renderSettings() {
  const s = getSettings();
  $('#setTitle').value = getTrip().title;
  $('#setProvider').value = s.provider;
  $('#setKey').value = s.gcpKey;
  $('#setSaver').checked = !!s.saver;
  $('#setGmapsKey').value = s.gmapsKey;
  $('#setAiProvider').value = s.aiProvider;
  $('#setAiKey').value = s.aiKey;
  $('#setAiModel').value = s.aiModel;
  $('#setAiModel').placeholder = AI_DEFAULT_MODEL[s.aiProvider];
  $('#gmapsState').innerHTML = s.gmapsKey ? '<b class="ok">●</b> 이 기기에 입력한 키 사용 중'
    : GMAPS_KEY ? '<b class="ok">●</b> 저장소(config.js)에 등록된 키 사용 중 — 여기에 입력하면 이 기기에서만 덮어씀'
    : '키 없음 — OpenStreetMap 기본 지도 사용 중';
  $('#keyField').hidden = s.provider !== 'google-cloud';
  $('#setForceOsm').checked = !!s.forceOsm;
  renderOffline();

  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const checks = [
    ['HTTPS 연결', window.isSecureContext],
    ['음성 인식 (실시간 번역)', !!(window.SpeechRecognition || window.webkitSpeechRecognition)],
    ['음성 출력 (읽어주기)', 'speechSynthesis' in window],
    ['위치 (지도 내 위치)', 'geolocation' in navigator],
    ['화면 꺼짐 방지', 'wakeLock' in navigator],
    ['홈 화면 앱으로 실행 중', !!standalone],
  ];
  $('#envChecks').innerHTML = checks.map(([k, ok]) => `<li><b class="${ok ? 'ok' : 'ng'}">${ok ? '✓' : '✕'}</b> ${k}</li>`).join('');
}

async function renderOffline() {
  const n = await offlineCount();
  const need = planTiles(getTrip()).length;
  $('#offState').innerHTML = n
    ? `<b class="ok">●</b> 저장된 지도 ${n.toLocaleString()}장 (약 ${estimateMB(n)}MB) · 현재 일정 기준 ${need.toLocaleString()}장`
    : `받아둔 지도 없음 · 현재 일정 기준 ${need.toLocaleString()}장 (약 ${estimateMB(need)}MB)`;
}

/* ---------- 시작 ---------- */
async function boot() {
  await loadTrip();
  renderHeader();
  onChange(renderHeader);

  initPlan({ onShowMap: day => go('map', { day }) });
  initAiEdit({ getCurDay: currentDayId });
  initTalk();
  initWallet();
  initCamera({ goSettings: () => go('settings') });
  initToday({
    plan: day => { if (day) setCurrentDay(day); go('plan'); },
    ai: (day, prompt) => { setCurrentDay(day); go('plan'); openAiEdit({ prompt }); },
    wallet: seg => { showWalletSeg(seg); go('wallet'); },
    cam: () => { go('talk'); $('#btnCam').click(); },
  });
  initSettings();
  $('#btnSettings').addEventListener('click', () => go('settings'));

  for (const t of $$('.tab')) t.addEventListener('click', () => go(t.dataset.tab, t.dataset.tab === 'map' ? { day: currentDayId() } : {}));
  go(location.hash.slice(1) || 'today');

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // 새 버전이 설치되면 자동으로 한 번 새로고침
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then(reg => { reg.update(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update(); }); })
      .catch(err => console.warn('SW', err));
  }
}

boot();
