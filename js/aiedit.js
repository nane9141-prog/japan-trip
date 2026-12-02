// 일정 탭: 자연어로 일정 수정 → 미리보기 → 적용 / 되돌리기
import { getTrip, replaceTrip } from './store.js';
import { $, esc, uid, fmtDate, todayISO, toast, CATS } from './util.js';
import { askJSON, aiReady } from './ai.js';
import { hasGeo, searchPlaces } from './gmaps.js';

const UNDO_KEY = 'jt.trip.undo';
let proposal = null;
let ctl = null;
let getCurDay = () => null;

const EXAMPLES = [
  '이 날 일정 덜 빡빡하게 정리해줘',
  '비 오면 실내 위주로 바꿔줘',
  '점심을 근처 맛집으로 바꿔줘',
  '도착 09:40, 출국 19:20 항공편으로 시간 맞춰줘',
];

export function initAiEdit(opts) {
  getCurDay = opts.getCurDay;
  const dlg = $('#aiDialog');
  $('#aiExamples').innerHTML = EXAMPLES.map(t => `<button type="button" class="chip" data-ex="${esc(t)}">${esc(t)}</button>`).join('');
  $('#aiExamples').addEventListener('click', e => {
    const b = e.target.closest('[data-ex]'); if (!b) return;
    $('#aiPrompt').value = b.dataset.ex; $('#aiPrompt').focus();
  });
  $('#aiRun').addEventListener('click', run);
  $('#aiApply').addEventListener('click', apply);
  $('#aiCancel').addEventListener('click', () => { ctl?.abort(); dlg.close(); });
  dlg.addEventListener('close', () => { ctl?.abort(); });
  $('#undoBar').addEventListener('click', e => {
    if (e.target.closest('[data-undo]')) undo();
    else if (e.target.closest('[data-dismiss]')) hideUndo();
  });
  if (localStorage.getItem(UNDO_KEY)) showUndo();
}

export function openAiEdit(opts = {}) {
  if (!aiReady()) {
    toast('설정 탭에서 AI API 키를 먼저 입력해 주세요');
    document.querySelector('[data-tab="settings"]').click();
    return;
  }
  const day = getTrip().days.find(d => d.id === getCurDay());
  $('#aiScopeDayLabel').textContent = day ? `이 날만 (${fmtDate(day.date)})` : '이 날만';
  $('#aiScopeDay').disabled = !day;
  if (!day) $('#aiScopeAll').checked = true;
  if (opts.prompt) { $('#aiPrompt').value = opts.prompt; $('#aiScopeDay').checked = !!day; }
  setStage('input');
  $('#aiDialog').showModal();
}

function setStage(stage, msg = '') {
  $('#aiDialog').dataset.stage = stage;
  $('#aiStatus').textContent = msg;
  $('#aiRun').disabled = stage === 'busy';
  $('#aiApply').hidden = stage !== 'preview';
  $('#aiRun').textContent = stage === 'preview' ? '다시 요청' : '수정안 만들기';
  if (stage !== 'preview') $('#aiPreview').innerHTML = '';
}

/* ---------- 프롬프트 ---------- */
const SYSTEM = `당신은 여행 앱의 일정 편집기입니다. 사용자의 요청대로 여행 일정을 수정합니다.
규칙:
- 반드시 JSON 하나만 출력합니다. 형식:
  {"summary":["변경 내용 한국어 요약", ...], "days":[{"date":"YYYY-MM-DD","title":"제목","items":[{"id":"기존 항목 id(유지할 때만)","time":"HH:MM 또는 빈 문자열","name":"장소명(한국어)","cat":"sight|food|cafe|shop|stay|move|etc","memo":"메모","query":"새 장소일 때만: 지도 검색용 현지어/영어 이름 + 도시"}]}]}
- 요청과 관계없는 항목은 id·name·time·memo를 그대로 유지합니다. 기존 항목을 유지하거나 시간만 바꿀 때는 반드시 원래 id를 넣습니다.
- 새 장소는 id 없이 넣고 query를 꼭 채웁니다. 좌표는 넣지 않습니다(앱이 검색해서 채움).
- 실제로 존재하는 장소만 추천하고, 이동 시간과 영업시간을 고려해 현실적인 시간을 잡습니다.
- 숙소는 사용자가 요청하지 않으면 바꾸지 않습니다. 날짜(date)는 요청이 없으면 바꾸지 않습니다.
- 모든 일자(days)를 순서대로 전부 출력합니다.`;

function compactTrip(trip) {
  return {
    title: trip.title,
    days: trip.days.map(d => ({
      date: d.date, title: d.title,
      items: d.items.map(it => ({
        id: it.id, time: it.time || '', name: it.name, cat: it.cat, memo: it.memo || '',
        ...(it.done ? { done: true } : {}),
      })),
    })),
  };
}

async function run() {
  const prompt = $('#aiPrompt').value.trim();
  if (!prompt) return toast('요청 내용을 입력해 주세요');
  const trip = getTrip();
  const scopeDayId = $('#aiScopeDay').checked ? getCurDay() : null;
  const scopeDay = trip.days.find(d => d.id === scopeDayId);

  const user = [
    `오늘 날짜: ${todayISO()}`,
    scopeDay ? `수정 범위: ${scopeDay.date} 하루만 수정하고, 다른 날은 그대로 출력하세요.` : '수정 범위: 전체 일정',
    `요청: ${prompt}`,
    '현재 일정 JSON:',
    JSON.stringify(compactTrip(trip)),
  ].join('\n');

  ctl?.abort(); ctl = new AbortController();
  setStage('busy', 'AI가 수정안을 만드는 중… (10~30초)');
  try {
    const res = await askJSON(SYSTEM, user, ctl.signal);
    if (!Array.isArray(res.days)) throw new Error('AI 응답 형식이 올바르지 않아요');
    const next = merge(trip, res, scopeDayId);
    await geocodeNew(next);
    proposal = next;
    renderPreview(trip, next, res.summary);
    setStage('preview');
  } catch (e) {
    if (e.name === 'AbortError') return;
    setStage('input', `⚠︎ ${e.message}`);
  }
}

/* ---------- 결과 병합 ---------- */
function merge(old, res, scopeDayId) {
  const byId = new Map();
  old.days.forEach(d => d.items.forEach(it => byId.set(it.id, it)));
  const oldByDate = new Map(old.days.map(d => [d.date, d]));

  let days = res.days.filter(d => d && d.date).map(rd => {
    const od = oldByDate.get(rd.date);
    return {
      id: od?.id || uid(),
      date: rd.date,
      title: rd.title ?? od?.title ?? '',
      items: (rd.items || []).filter(ri => ri && ri.name).map(ri => {
        const o = ri.id ? byId.get(ri.id) : null;
        const same = o && o.name === ri.name;
        const it = same ? { ...o } : { id: uid(), lat: null, lng: null, _new: true, _query: ri.query || ri.name };
        it.name = ri.name;
        it.time = /^\d{1,2}:\d{2}$/.test(ri.time || '') ? ri.time.padStart(5, '0') : '';
        it.cat = CATS[ri.cat] ? ri.cat : (o?.cat || 'etc');
        it.memo = ri.memo ?? o?.memo ?? '';
        return it;
      }),
    };
  });

  if (scopeDayId) {
    const target = old.days.find(d => d.id === scopeDayId);
    const nd = days.find(d => d.date === target.date);
    days = old.days.map(d => (d.id === scopeDayId && nd ? { ...nd, id: d.id } : structuredClone(d)));
  }
  days.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  return { ...structuredClone(old), days };
}

async function geocodeNew(trip) {
  const pts = trip.days.flatMap(d => d.items);
  const known = pts.filter(hasGeo);
  const center = known.length
    ? { lat: known.reduce((a, p) => a + p.lat, 0) / known.length, lng: known.reduce((a, p) => a + p.lng, 0) / known.length }
    : { lat: 34.8, lng: 135.6 };
  const todo = pts.filter(it => it._new);
  for (let i = 0; i < todo.length; i++) {
    const it = todo[i];
    $('#aiStatus').textContent = `새 장소 위치 찾는 중… (${i + 1}/${todo.length})`;
    try {
      const { source, results } = await searchPlaces(it._query, center);
      const r = results[0];
      if (r) Object.assign(it, { lat: r.lat, lng: r.lng, address: r.address, pid: r.pid || '' });
      if (source === 'osm') await new Promise(res => setTimeout(res, 1100)); // OSM 이용정책
    } catch { /* 위치 미지정으로 둠 */ }
  }
}

/* ---------- 미리보기 ---------- */
function renderPreview(old, next, summary) {
  const oldIds = new Map(); old.days.forEach(d => d.items.forEach(it => oldIds.set(it.id, it)));
  const newIds = new Set(); next.days.forEach(d => d.items.forEach(it => newIds.add(it.id)));
  const rows = [];
  next.days.forEach((d, di) => {
    const lines = [];
    for (const it of d.items) {
      const o = oldIds.get(it.id);
      if (it._new) lines.push(`<li class="add">＋ ${esc(it.time)} ${esc(it.name)}${hasGeo(it) ? '' : ' <small>(위치 못 찾음)</small>'}</li>`);
      else if (o && ((o.time || '') !== (it.time || '') || (o.memo || '') !== (it.memo || ''))) lines.push(`<li class="mod">✎ ${esc(it.name)} <small>${esc(o.time || '-')} → ${esc(it.time || '-')}</small></li>`);
    }
    const od = old.days.find(x => x.id === d.id);
    od?.items.filter(it => !newIds.has(it.id)).forEach(it => lines.push(`<li class="del">－ ${esc(it.name)}</li>`));
    if (lines.length) rows.push(`<div class="diff__day"><b>Day ${di + 1} · ${esc(fmtDate(d.date))}</b><ul>${lines.join('')}</ul></div>`);
  });
  $('#aiPreview').innerHTML = `
    ${Array.isArray(summary) && summary.length ? `<ul class="diff__sum">${summary.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
    ${rows.join('') || '<p class="hint">바뀐 항목이 없어요.</p>'}`;
}

function apply() {
  if (!proposal) return;
  localStorage.setItem(UNDO_KEY, JSON.stringify(getTrip()));
  proposal.days.forEach(d => d.items.forEach(it => { delete it._new; delete it._query; }));
  replaceTrip(proposal);
  proposal = null;
  $('#aiDialog').close();
  $('#aiPrompt').value = '';
  showUndo();
  toast('일정을 수정했어요');
}

function undo() {
  const raw = localStorage.getItem(UNDO_KEY);
  if (!raw) return hideUndo();
  replaceTrip(JSON.parse(raw));
  hideUndo();
  toast('이전 일정으로 되돌렸어요');
}
function showUndo() { $('#undoBar').hidden = false; }
function hideUndo() { localStorage.removeItem(UNDO_KEY); $('#undoBar').hidden = true; }
