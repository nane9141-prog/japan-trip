// 지갑: 예약 정보(항공·숙소·렌터카 등) + 지출 기록 — 모두 이 기기에만 저장
import { getTrip } from './store.js';
import { $, $$, esc, uid, fmtDate, todayISO, toast } from './util.js';
import { putFile, getFile, delFile } from './idb.js';

const KEY = 'jt.wallet.v1';
const BTYPES = {
  flight: { icon: '✈️', label: '항공' },
  hotel: { icon: '🏨', label: '숙소' },
  car: { icon: '🚗', label: '렌터카' },
  ticket: { icon: '🎫', label: '티켓·입장권' },
  etc: { icon: '📄', label: '기타' },
};
const ECATS = {
  food: { icon: '🍜', label: '식비' },
  cafe: { icon: '☕', label: '카페·간식' },
  move: { icon: '🚃', label: '교통' },
  shop: { icon: '🛍️', label: '쇼핑' },
  sight: { icon: '⛩️', label: '관광' },
  stay: { icon: '🏨', label: '숙박' },
  etc: { icon: '💴', label: '기타' },
};

let w = load();
let seg = 'book';
let editingB = null;   // { id, files: [] }
let editingE = null;
const urlCache = new Map();

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { bookings: v.bookings || [], expenses: v.expenses || [], rate: v.rate || null };
  } catch { return { bookings: [], expenses: [], rate: null }; }
}
const save = () => localStorage.setItem(KEY, JSON.stringify(w));

export const walletSummary = () => {
  const t = todayISO();
  const today = w.expenses.filter(e => e.date === t);
  return { bookings: w.bookings.length, todayJPY: sumJPY(today), todayKRW: Math.round(sumJPY(today) * rate()) };
};

/* ---------- 환율 ---------- */
const rate = () => w.rate?.manual || w.rate?.krw || 8.3;
async function refreshRate(force = false) {
  if (!force && w.rate?.at && Date.now() - w.rate.at < 12 * 3600 * 1000) return;
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/JPY');
    const j = await r.json();
    if (j.result === 'success' && j.rates?.KRW) {
      w.rate = { ...(w.rate || {}), krw: j.rates.KRW, at: Date.now() };
      save(); render();
    }
  } catch { /* 오프라인이면 마지막 환율 사용 */ }
}
const toJPY = e => (e.cur === 'KRW' ? e.amount / rate() : e.amount);
const sumJPY = list => list.reduce((a, e) => a + toJPY(e), 0);
const yen = n => `¥${Math.round(n).toLocaleString('ko-KR')}`;
const won = n => `₩${Math.round(n).toLocaleString('ko-KR')}`;

/* ---------- 초기화 ---------- */
export function initWallet() {
  const v = $('#view-wallet');
  v.addEventListener('click', onClick);

  $('#expCats').innerHTML = Object.entries(ECATS).map(([k, c], i) =>
    `<label class="pill"><input type="radio" name="ecat" value="${k}" ${i === 0 ? 'checked' : ''}><span>${c.icon} ${c.label}</span></label>`).join('');
  $('#expForm').addEventListener('submit', addExpense);
  $('#expCur').addEventListener('click', () => {
    const b = $('#expCur'); b.dataset.cur = b.dataset.cur === 'KRW' ? 'JPY' : 'KRW';
    b.textContent = b.dataset.cur === 'KRW' ? '₩' : '¥';
  });

  const bf = $('#bookForm');
  bf.type.innerHTML = Object.entries(BTYPES).map(([k, t]) => `<option value="${k}">${t.icon} ${t.label}</option>`).join('');
  bf.addEventListener('submit', saveBooking);
  $('#bookDialog').addEventListener('close', async () => {
    if (editingB && !editingB.saved) for (const k of editingB.added) await delFile(k);
  });
  bf.files.addEventListener('change', addBookingFiles);
  $('#bookDelete').addEventListener('click', deleteBooking);
  $('#bookFilesList').addEventListener('click', e => {
    const b = e.target.closest('[data-rm]'); if (!b) return;
    editingB.files = editingB.files.filter(k => k !== b.dataset.rm);
    editingB.removed.push(b.dataset.rm);
    renderBookFiles();
  });

  const ef = $('#expEditForm');
  ef.cat.innerHTML = Object.entries(ECATS).map(([k, c]) => `<option value="${k}">${c.icon} ${c.label}</option>`).join('');
  ef.addEventListener('submit', saveExpense);
  $('#expDelete').addEventListener('click', deleteExpense);

  $('#imgView').addEventListener('click', () => { $('#imgView').hidden = true; });
  for (const d of [$('#bookDialog'), $('#expDialog')]) d.addEventListener('click', e => { if (e.target === d) d.close(); });

  refreshRate();
}

export function renderWallet() { render(); refreshRate(); }
export function showWalletSeg(s) { if (s) seg = s; render(); }

function onClick(e) {
  const b = e.target.closest('[data-w]');
  if (!b) return;
  const { w: act, id } = b.dataset;
  if (act === 'seg') { seg = id; render(); }
  if (act === 'add-book') openBooking(null);
  if (act === 'book') openBooking(id);
  if (act === 'copy') { navigator.clipboard?.writeText(b.dataset.code).then(() => toast('예약번호를 복사했어요')); }
  if (act === 'file') openFile(b.dataset.key);
  if (act === 'exp') openExpense(id);
  if (act === 'rate') {
    const v = prompt(`1엔 = 몇 원? (비우면 자동 환율 ${w.rate?.krw?.toFixed(2) ?? '-'}원)`, w.rate?.manual || '');
    if (v === null) return;
    w.rate = { ...(w.rate || {}), manual: parseFloat(v) || null };
    save(); render();
  }
}

/* ---------- 렌더 ---------- */
function render() {
  $$('#walletSeg [data-w="seg"]').forEach(b => b.classList.toggle('is-on', b.dataset.id === seg));
  $('#walletBook').hidden = seg !== 'book';
  $('#walletExp').hidden = seg !== 'exp';
  seg === 'book' ? renderBookings() : renderExpenses();
}

function renderBookings() {
  const list = [...w.bookings].sort((a, b) => `${a.date || '9'}${a.time || ''}`.localeCompare(`${b.date || '9'}${b.time || ''}`));
  $('#bookList').innerHTML = list.length ? list.map(b => {
    const t = BTYPES[b.type] || BTYPES.etc;
    return `
      <li class="bcard">
        <button class="bcard__main" data-w="book" data-id="${b.id}">
          <span class="bcard__icon">${t.icon}</span>
          <span class="bcard__body">
            <b>${esc(b.title || t.label)}</b>
            <small>${esc([fmtDate(b.date), b.time].filter(Boolean).join(' '))}</small>
          </span>
        </button>
        ${b.code ? `<button class="bcard__code" data-w="copy" data-code="${esc(b.code)}"><small>예약번호 · 눌러서 복사</small>${esc(b.code)}</button>` : ''}
        ${b.memo ? `<div class="bcard__memo">${esc(b.memo)}</div>` : ''}
        ${b.files?.length ? `<div class="thumbs">${b.files.map(k => `<button class="thumb" data-w="file" data-key="${k}" data-thumb="${k}"></button>`).join('')}</div>` : ''}
      </li>`;
  }).join('') : '<li class="empty">항공권, 호텔, 렌터카 예약번호와 바우처 사진을 넣어 두세요.<br>이 기기에만 저장돼요.</li>';
  hydrateThumbs();
}

async function hydrateThumbs() {
  for (const el of $$('[data-thumb]')) {
    const key = el.dataset.thumb;
    const url = await fileUrl(key);
    if (!url) { el.textContent = '?'; continue; }
    const f = await getFile(key);
    if (f?.type === 'application/pdf') { el.textContent = 'PDF'; el.classList.add('thumb--pdf'); }
    else el.style.backgroundImage = `url("${url}")`;
  }
}

async function fileUrl(key) {
  if (urlCache.has(key)) return urlCache.get(key);
  const f = await getFile(key);
  if (!f) return null;
  const u = URL.createObjectURL(f);
  urlCache.set(key, u);
  return u;
}

async function openFile(key) {
  const f = await getFile(key);
  if (!f) return toast('파일을 찾을 수 없어요');
  const url = await fileUrl(key);
  if (f.type === 'application/pdf') { window.open(url, '_blank'); return; }
  $('#imgViewImg').src = url;
  $('#imgView').hidden = false;
}

function renderExpenses() {
  const total = sumJPY(w.expenses);
  $('#expTotal').innerHTML = `
    <div><small>총 지출</small><b>${yen(total)}</b><span>≈ ${won(total * rate())}</span></div>
    <button class="btn btn--sm" data-w="rate">1엔 = ${rate().toFixed(2)}원${w.rate?.manual ? ' (직접 입력)' : ''}</button>`;

  const trip = getTrip();
  const byDate = new Map();
  for (const e of w.expenses) { if (!byDate.has(e.date)) byDate.set(e.date, []); byDate.get(e.date).push(e); }
  const dates = [...byDate.keys()].sort().reverse();
  $('#expList').innerHTML = dates.length ? dates.map(d => {
    const items = byDate.get(d).sort((a, b) => b.at - a.at);
    const di = trip.days.findIndex(x => x.date === d);
    const sum = sumJPY(items);
    const byCat = Object.entries(ECATS).map(([k, c]) => [c, sumJPY(items.filter(e => e.cat === k))]).filter(([, v]) => v > 0);
    return `
      <li class="eday">
        <div class="eday__head"><b>${di > -1 ? `Day ${di + 1} · ` : ''}${esc(fmtDate(d))}</b><span>${yen(sum)} <small>≈ ${won(sum * rate())}</small></span></div>
        <div class="eday__cats">${byCat.map(([c, v]) => `<span>${c.icon} ${yen(v)}</span>`).join('')}</div>
        <ul>${items.map(e => `
          <li><button class="erow" data-w="exp" data-id="${e.id}">
            <span>${ECATS[e.cat]?.icon || '💴'}</span>
            <span class="erow__m">${esc(e.memo || ECATS[e.cat]?.label || '')}${e.pay === 'cash' ? ' <small>현금</small>' : ''}</span>
            <b>${e.cur === 'KRW' ? won(e.amount) : yen(e.amount)}</b>
          </button></li>`).join('')}</ul>
      </li>`;
  }).join('') : '<li class="empty">금액을 입력하면 원화로 바로 환산해서 보여줘요.</li>';
}

/* ---------- 지출 ---------- */
function addExpense(ev) {
  ev.preventDefault();
  const f = $('#expForm');
  const amount = parseFloat(f.amount.value.replace(/[^\d.]/g, ''));
  if (!amount) return toast('금액을 입력하세요');
  w.expenses.push({
    id: uid(), date: todayISO(), at: Date.now(),
    amount, cur: $('#expCur').dataset.cur || 'JPY',
    cat: f.querySelector('input[name="ecat"]:checked')?.value || 'etc',
    memo: f.memo.value.trim(), pay: f.pay.checked ? 'cash' : 'card',
  });
  save();
  f.amount.value = ''; f.memo.value = '';
  f.amount.blur(); f.memo.blur();
  render();
  toast('기록했어요');
}

function openExpense(id) {
  const e = w.expenses.find(x => x.id === id); if (!e) return;
  editingE = id;
  const f = $('#expEditForm');
  f.amount.value = e.amount; f.cur.value = e.cur; f.cat.value = e.cat;
  f.memo.value = e.memo || ''; f.date.value = e.date; f.pay.value = e.pay || 'card';
  $('#expDialog').showModal();
}
function saveExpense(ev) {
  if (ev.submitter?.value !== 'save') return;
  const f = $('#expEditForm');
  const e = w.expenses.find(x => x.id === editingE); if (!e) return;
  Object.assign(e, { amount: parseFloat(f.amount.value) || e.amount, cur: f.cur.value, cat: f.cat.value, memo: f.memo.value.trim(), date: f.date.value || e.date, pay: f.pay.value });
  save(); render();
}
function deleteExpense() {
  w.expenses = w.expenses.filter(x => x.id !== editingE);
  save(); render(); $('#expDialog').close();
}

/* ---------- 예약 ---------- */
function openBooking(id) {
  const b = id ? w.bookings.find(x => x.id === id) : null;
  editingB = { id, files: [...(b?.files || [])], added: [], removed: [] };
  const f = $('#bookForm');
  f.type.value = b?.type || 'flight';
  f.title.value = b?.title || '';
  f.date.value = b?.date || '';
  f.time.value = b?.time || '';
  f.code.value = b?.code || '';
  f.memo.value = b?.memo || '';
  f.files.value = '';
  $('#bookDelete').hidden = !id;
  renderBookFiles();
  $('#bookDialog').showModal();
}

async function addBookingFiles(e) {
  for (const file of e.target.files) {
    const key = `bk_${uid()}`;
    await putFile(key, file);
    editingB.files.push(key); editingB.added.push(key);
  }
  e.target.value = '';
  renderBookFiles();
}

async function renderBookFiles() {
  const el = $('#bookFilesList');
  el.innerHTML = editingB.files.map(k => `<span class="thumb" data-thumb="${k}"><button type="button" data-rm="${k}" aria-label="삭제">✕</button></span>`).join('');
  for (const t of $$('[data-thumb]', el)) {
    const f = await getFile(t.dataset.thumb);
    if (f?.type === 'application/pdf') { t.classList.add('thumb--pdf'); t.insertAdjacentText('afterbegin', 'PDF'); }
    else if (f) t.style.backgroundImage = `url("${await fileUrl(t.dataset.thumb)}")`;
  }
}

async function saveBooking(ev) {
  const f = $('#bookForm');
  if (ev.submitter?.value !== 'save') return;   // 취소 → close 이벤트에서 정리
  editingB.saved = true;
  const data = {
    id: editingB.id || uid(),
    type: f.type.value, title: f.title.value.trim(), date: f.date.value, time: f.time.value,
    code: f.code.value.trim(), memo: f.memo.value.trim(), files: editingB.files,
  };
  const i = w.bookings.findIndex(x => x.id === data.id);
  i > -1 ? (w.bookings[i] = data) : w.bookings.push(data);
  for (const k of editingB.removed) await delFile(k);
  save(); render();
  toast('저장했어요');
}

async function deleteBooking() {
  const b = w.bookings.find(x => x.id === editingB.id);
  if (!b || !confirm('이 예약 정보를 삭제할까요?')) return;
  for (const k of [...(b.files || []), ...editingB.added]) await delFile(k);
  w.bookings = w.bookings.filter(x => x.id !== b.id);
  save(); render();
  $('#bookDialog').close();
}
