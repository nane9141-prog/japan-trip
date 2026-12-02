import { translate, LANGS } from './translate.js';
import { getSettings, saveSettings } from './store.js';
import { $, esc, uid, toast } from './util.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const isAndroid = /Android/i.test(navigator.userAgent);
const HKEY = 'jt.talk.v1';
const HANGUL = /[가-힣]/;

let rec = null;
let active = false;     // 사용자가 듣기를 켠 상태
let running = false;    // 엔진이 실제로 동작 중
let paused = false;     // TTS 재생 중 일시정지
let pending = '';       // 확정 전 문장 (침묵 감지용)
let netErrors = 0;
let restartTimer, silenceTimer, interimTimer, lastInterimAt = 0, interimCtl = null;
let lastFinal = { t: '', at: 0 };
let live = { src: '', dst: '', to: 'ko' };
let history = [];
let voices = [];
let wakeLock = null;
let ttsQueue = 0;

const PHRASES = [
  ['이거 주세요', 'これをください', '코레오 쿠다사이'],
  ['얼마예요?', 'いくらですか？', '이쿠라 데스카'],
  ['카드 되나요?', 'カードは使えますか？', '카-도와 츠카에마스카'],
  ['계산해 주세요', 'お会計お願いします', '오카이케- 오네가이시마스'],
  ['두 명이에요', '二人です', '후타리 데스'],
  ['추천 메뉴는 뭐예요?', 'おすすめは何ですか？', '오스스메와 난데스카'],
  ['한국어 메뉴 있나요?', '韓国語のメニューはありますか？', '칸코쿠고노 메뉴-와 아리마스카'],
  ['화장실은 어디예요?', 'トイレはどこですか？', '토이레와 도코데스카'],
  ['이 주소로 가 주세요', 'この住所までお願いします', '코노 쥬-쇼마데 오네가이시마스'],
  ['면세 되나요?', '免税できますか？', '멘제- 데키마스카'],
  ['봉투는 필요 없어요', '袋はいりません', '후쿠로와 이리마셍'],
  ['사진 좀 찍어 주실래요?', '写真を撮ってもらえますか？', '샤신오 톳테 모라에마스카'],
  ['천천히 말해 주세요', 'ゆっくり話してください', '윳쿠리 하나시테 쿠다사이'],
  ['알레르기가 있어요', 'アレルギーがあります', '아레루기-가 아리마스'],
];

export function initTalk() {
  const s = getSettings();
  const opts = Object.entries(LANGS).map(([k, l]) => `<option value="${k}">${l.label}</option>`).join('');
  $('#langFrom').innerHTML = opts; $('#langTo').innerHTML = opts;
  $('#langFrom').value = s.from; $('#langTo').value = s.to;
  $('#autoSpeak').checked = !!s.autoSpeak;
  $('#earMode').checked = !!s.earMode;
  live.to = s.to;

  $('#langFrom').addEventListener('change', onLangChange);
  $('#langTo').addEventListener('change', onLangChange);
  $('#btnSwap').addEventListener('click', () => {
    const { from, to } = getSettings();
    $('#langFrom').value = to; $('#langTo').value = from;
    onLangChange();
  });
  $('#autoSpeak').addEventListener('change', e => saveSettings({ autoSpeak: e.target.checked }));
  $('#earMode').addEventListener('change', e => {
    const on = e.target.checked;
    saveSettings(on ? { earMode: true, autoSpeak: true } : { earMode: false });
    if (on) { $('#autoSpeak').checked = true; toast('이어폰을 연결하세요. 번역 음성을 들으면서 계속 통역합니다'); }
  });
  $('#btnMic').addEventListener('click', () => (active ? stop() : start()));
  $('#typeForm').addEventListener('submit', onType);
  $('#live').addEventListener('click', e => {
    const a = e.target.closest('[data-live]')?.dataset.live;
    if (!a || !live.dst) return;
    a === 'speak' ? speak(live.dst, live.to) : openShow(live.dst, live.src, live.to);
  });
  $('#history').addEventListener('click', onHistoryClick);
  $('#btnClearHistory').addEventListener('click', () => {
    if (history.length && confirm('번역 기록을 모두 지울까요?')) { history = []; saveHistory(); renderHistory(); }
  });

  $('#phraseList').innerHTML = PHRASES.map(([ko, ja, rd], i) =>
    `<li><button class="phrase" data-i="${i}"><b>${esc(ja)}</b><small>${esc(ko)} · ${esc(rd)}</small></button></li>`).join('');
  $('#phraseList').addEventListener('click', e => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    const [ko, ja, rd] = PHRASES[+b.dataset.i];
    openShow(ja, `${ko} · ${rd}`, 'ja'); speak(ja, 'ja');
  });

  $('#showClose').addEventListener('click', () => { $('#show').hidden = true; });
  $('#showSpeak').addEventListener('click', () => speak($('#showDst').textContent, $('#show').dataset.lang));

  if ('speechSynthesis' in window) {
    const load = () => { voices = speechSynthesis.getVoices(); };
    load(); speechSynthesis.addEventListener?.('voiceschanged', load);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && active) { requestWakeLock(); if (!running) restartSoon(); }
  });

  if (!SR) {
    const n = $('#srNotice');
    n.hidden = false;
    n.textContent = '이 브라우저는 음성 인식을 지원하지 않아요. Android는 Chrome, iPhone은 Safari(iOS 14.5+)에서 열어 주세요. 직접 입력 번역은 사용할 수 있어요.';
    $('#btnMic').disabled = true;
  }

  try { history = JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch { history = []; }
  renderHistory();
}

function onLangChange() {
  const from = $('#langFrom').value, to = $('#langTo').value;
  saveSettings({ from, to });
  live.to = to;
  if (active) { stop(true); start(); }
  toast(`${LANGS[from].label} → ${LANGS[to].label}`);
}

/* ---------- 음성 인식 ---------- */
function createRec() {
  const r = new SR();
  r.lang = LANGS[getSettings().from].stt;
  r.interimResults = true;
  r.continuous = !isAndroid;   // Android Chrome은 continuous 모드에서 결과가 중복됨 → 문장 단위 재시작
  r.maxAlternatives = 1;
  r.onstart = () => { if (r !== rec) return; running = true; setStatus(`듣는 중 · ${LANGS[getSettings().from].label}`); };
  r.onresult = onResult;
  r.onerror = onError;
  r.onend = () => {
    if (r !== rec) return; // 언어 변경 등으로 교체된 이전 인스턴스
    running = false;
    if (pending) commit(pending);
    if (active && !paused) restartSoon();
  };
  return r;
}

function start() {
  if (!SR) return;
  if (!window.isSecureContext) return toast('마이크는 HTTPS 주소에서만 동작해요');
  active = true; paused = false; netErrors = 0;
  rec = createRec();
  try { rec.start(); } catch (e) { console.warn(e); }
  setUI(true);
  requestWakeLock();
}

function stop(silent = false) {
  active = false; paused = false;
  clearTimeout(restartTimer); clearTimeout(silenceTimer);
  try { rec?.stop(); } catch { /* ignore */ }
  setUI(false);
  if (!silent) setStatus('대기 중');
  wakeLock?.release?.().catch(() => {}); wakeLock = null;
}

function restartSoon() {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    if (!active || paused || running) return;
    try { rec.start(); } catch (e) { console.warn(e); }
  }, 250);
}

function onError(e) {
  switch (e.error) {
    case 'no-speech': case 'aborted': return;
    case 'not-allowed': case 'service-not-allowed':
      stop(); toast('마이크 권한을 허용해 주세요 (iPhone은 설정 > 일반 > 키보드 > 받아쓰기도 켜야 해요)'); return;
    case 'audio-capture': stop(); toast('마이크를 찾을 수 없어요'); return;
    case 'language-not-supported': stop(); toast('이 언어는 음성 인식을 지원하지 않아요'); return;
    case 'network':
      if (++netErrors >= 3) { stop(); toast('음성 인식 서버에 연결할 수 없어요. 네트워크를 확인하세요'); }
      return;
    default: console.warn('SR error', e.error);
  }
}

function onResult(e) {
  netErrors = 0;
  let interim = '';
  for (let i = e.resultIndex; i < e.results.length; i++) {
    const r = e.results[i];
    if (r.isFinal) commit(r[0].transcript);
    else interim += r[0].transcript;
  }
  if (interim.trim()) showInterim(interim.trim());
}

function showInterim(text) {
  pending = text;
  live.src = text;
  $('#liveSrc').textContent = text;
  // 1.3초간 새 결과가 없으면 문장 확정 (iOS는 isFinal이 늦게 오는 경우가 많음)
  clearTimeout(silenceTimer);
  silenceTimer = setTimeout(() => { try { rec?.stop(); } catch { /* onend에서 commit */ } }, 1300);
  // 말하는 도중에도 실시간 번역 (0.6초 간격)
  clearTimeout(interimTimer);
  const wait = Math.max(0, 600 - (Date.now() - lastInterimAt));
  interimTimer = setTimeout(() => { lastInterimAt = Date.now(); liveTranslate(text); }, wait);
}

async function liveTranslate(text) {
  if (getSettings().saver) return;           // 데이터 절약: 문장 확정 후에만 번역
  interimCtl?.abort();
  interimCtl = new AbortController();
  const { from, to } = getSettings();
  try {
    const out = await translate(text, from, to, interimCtl.signal);
    if (live.src === text) { live.dst = out; setDst(out, true); }
  } catch { /* 무시: 확정 시 다시 번역 */ }
}

function commit(raw) {
  const text = (raw || '').trim();
  pending = '';
  clearTimeout(silenceTimer); clearTimeout(interimTimer);
  if (!text) return;
  const now = Date.now();
  if (text === lastFinal.t && now - lastFinal.at < 5000) return;
  lastFinal = { t: text, at: now };
  const { from, to } = getSettings();
  addEntry(text, from, to, getSettings().autoSpeak);
}

/* ---------- 번역 기록 ---------- */
async function addEntry(src, from, to, autoSpeak = false) {
  interimCtl?.abort();
  const e = { id: uid(), src, dst: '', from, to, at: Date.now() };
  history.unshift(e);
  if (history.length > 150) history.length = 150;
  const prevDst = live.src && src.startsWith(live.src.slice(0, 4)) ? live.dst : '';
  live = { src, dst: prevDst || '…', to };
  $('#liveSrc').textContent = src; setDst(live.dst, true);
  renderHistory();
  try { e.dst = await translate(src, from, to); }
  catch (err) { e.dst = `⚠︎ 번역 실패 (${err.message})`; }
  if (live.src === src) { live.dst = e.dst; setDst(e.dst, false); }
  saveHistory(); renderHistory();
  if (autoSpeak && !e.dst.startsWith('⚠')) speak(e.dst, to);
}

function onType(ev) {
  ev.preventDefault();
  const input = $('#typeInput');
  const text = input.value.trim();
  if (!text) return;
  const s = getSettings();
  // 한글을 입력하면 상대 언어로 (예: 일→한 듣기 중에도 한→일 번역)
  let from = s.from, to = s.to;
  if (HANGUL.test(text)) { from = 'ko'; to = s.from !== 'ko' ? s.from : s.to; }
  if (from === to) to = from === 'ko' ? 'ja' : 'ko';
  input.value = ''; input.blur();
  addEntry(text, from, to);
}

function onHistoryClick(ev) {
  const b = ev.target.closest('[data-h]'); if (!b) return;
  const e = history.find(x => x.id === b.closest('[data-id]').dataset.id); if (!e) return;
  if (b.dataset.h === 'speak') speak(e.dst, e.to);
  if (b.dataset.h === 'show') openShow(e.dst, e.src, e.to);
  if (b.dataset.h === 'copy') navigator.clipboard?.writeText(e.dst).then(() => toast('복사했어요'));
}

function renderHistory() {
  const fmt = t => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  $('#history').innerHTML = history.length ? history.map(e => `
    <li class="hist" data-id="${e.id}">
      <div class="hist__src">${esc(e.src)}</div>
      <div class="hist__dst">${esc(e.dst || '…')}</div>
      <div class="hist__foot">
        <span>${esc(LANGS[e.from]?.label)} → ${esc(LANGS[e.to]?.label)} · ${fmt(e.at)}</span>
        <span class="spacer"></span>
        <button data-h="speak">🔊</button><button data-h="show">크게</button><button data-h="copy">복사</button>
      </div>
    </li>`).join('') : '<li class="hint">번역한 문장이 여기에 쌓여요.</li>';
}
const saveHistory = () => { try { localStorage.setItem(HKEY, JSON.stringify(history)); } catch { /* ignore */ } };

/* ---------- 음성 출력 / 크게 보기 ---------- */
export function speak(text, lang) {
  if (!('speechSynthesis' in window) || !text) return;
  const tag = LANGS[lang]?.stt || lang;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = tag; u.rate = 0.95;
  const v = voices.find(v => v.lang.replace('_', '-') === tag) || voices.find(v => v.lang.startsWith(tag.slice(0, 2)));
  if (v) u.voice = v;
  if (getSettings().earMode) {
    // 이어폰 모드: 마이크를 멈추지 않고 문장을 순서대로 읽음 (밀리면 최신 문장만)
    u.rate = 1.1;
    if (ttsQueue >= 2) { speechSynthesis.cancel(); ttsQueue = 0; }
    ttsQueue++;
    u.onend = u.onerror = () => { ttsQueue = Math.max(0, ttsQueue - 1); };
    speechSynthesis.speak(u);
    return;
  }
  // 스피커 모드: 번역 음성을 다시 인식하지 않도록 재생 중엔 마이크 일시정지
  if (active) { paused = true; clearTimeout(silenceTimer); try { rec?.abort(); } catch { /* ignore */ } }
  const resume = () => { if (paused) { paused = false; if (active) restartSoon(); } };
  u.onend = resume; u.onerror = resume;
  speechSynthesis.cancel(); ttsQueue = 0;
  speechSynthesis.speak(u);
}

export function openShow(dst, src, lang) {
  $('#showDst').textContent = dst;
  $('#showSrc').textContent = src || '';
  $('#show').dataset.lang = lang;
  $('#show').hidden = false;
}

/* ---------- UI ---------- */
function setUI(on) {
  $('#btnMic').classList.toggle('is-on', on);
  $('#btnMic').setAttribute('aria-label', on ? '듣기 중지' : '듣기 시작');
  $('#live').classList.toggle('is-listening', on);
}
function setDst(text, interim) {
  const el = $('#liveDst');
  el.textContent = text;
  el.classList.toggle('is-interim', interim);
}
const setStatus = t => { $('#liveStatus').textContent = t; };

async function requestWakeLock() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } }
  catch { /* 미지원 */ }
}
