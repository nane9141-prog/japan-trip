// 메뉴판·간판 사진 번역 (Gemini / Claude 비전)
import { askJSON, aiReady } from './ai.js';
import { openShow, speak } from './talk.js';
import { $, esc, toast } from './util.js';

const SYSTEM = `일본을 여행 중인 한국인을 돕는 번역가입니다. 사진 속 글자(메뉴판, 간판, 안내문, 상품 라벨, 영수증 등)를 읽고 한국어로 번역합니다.
반드시 JSON 하나만 출력합니다:
{"kind":"menu|sign|label|receipt|other","title":"사진 내용 한 줄 요약(한국어)","items":[{"original":"원문 그대로","reading":"한글로 쓴 일본어 발음","ko":"자연스러운 한국어 번역","desc":"메뉴면 어떤 음식인지(재료·조리법·맛·양)를 짧게, 메뉴가 아니면 필요한 보충 설명만","price":"가격이 보이면 예: ¥980, 없으면 빈 문자열"}],"notes":["주문 방법, 세금 포함 여부, 알레르기·주의사항 등 알아두면 좋은 점 (없으면 빈 배열)"]}
- 메뉴판은 메뉴 하나당 item 하나로, 위에서 아래 순서대로 씁니다.
- 읽을 수 없는 글자는 추측하지 말고 생략합니다.`;

let ctl = null;
let lastItems = [];

export function initCamera({ goSettings }) {
  $('#btnCam').addEventListener('click', () => {
    if (!aiReady()) { toast('설정 → AI 일정 수정에서 API 키를 먼저 입력해 주세요'); goSettings(); return; }
    $('#camInput').click();
  });
  $('#camInput').addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) run(f);
  });
  $('#camClose').addEventListener('click', () => { ctl?.abort(); $('#camDialog').close(); });
  $('#camRetake').addEventListener('click', () => $('#camInput').click());
  $('#camResult').addEventListener('click', e => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    const it = lastItems[+b.dataset.i];
    if (e.target.closest('[data-speak]')) return speak(it.original, 'ja');
    // 직원에게 보여주기: 원문 + "이거 주세요"
    openShow(`${it.original}\nこれをください`, `${it.ko}${it.price ? ' · ' + it.price : ''} — 이거 주세요`, 'ja');
  });
}

export async function toJpeg(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
  const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(blob); });
  return { blob, data, mime: 'image/jpeg' };
}

async function run(file) {
  const dlg = $('#camDialog');
  if (!dlg.open) dlg.showModal();
  $('#camResult').innerHTML = '';
  $('#camTitle').textContent = '';
  $('#camStatus').textContent = '사진을 읽는 중… (5~20초)';
  $('#camDialog').dataset.stage = 'busy';
  ctl?.abort(); ctl = new AbortController();
  try {
    const img = await toJpeg(file);
    const prev = $('#camPreview');
    if (prev.src) URL.revokeObjectURL(prev.src);
    prev.src = URL.createObjectURL(img.blob);
    const res = await askJSON(SYSTEM, '이 사진의 일본어를 한국어로 번역해 주세요.', ctl.signal, [img]);
    render(res);
  } catch (e) {
    if (e.name === 'AbortError') return;
    $('#camStatus').textContent = `⚠︎ ${e.message}`;
  } finally {
    $('#camDialog').dataset.stage = '';
  }
}

function render(res) {
  lastItems = Array.isArray(res.items) ? res.items : [];
  $('#camTitle').textContent = res.title || '';
  $('#camStatus').textContent = lastItems.length
    ? (res.kind === 'menu' ? '메뉴를 누르면 직원에게 보여줄 화면이 떠요' : '항목을 누르면 크게 볼 수 있어요')
    : '읽을 수 있는 글자를 찾지 못했어요. 더 가까이, 밝게 찍어 보세요.';
  $('#camResult').innerHTML = lastItems.map((it, i) => `
    <li class="cam__item" data-i="${i}">
      <div class="cam__row"><b>${esc(it.ko)}</b>${it.price ? `<span class="cam__price">${esc(it.price)}</span>` : ''}</div>
      <div class="cam__orig">${esc(it.original)}${it.reading ? ` · ${esc(it.reading)}` : ''}
        <button class="mini" data-speak aria-label="일본어로 듣기">🔊</button></div>
      ${it.desc ? `<div class="cam__desc">${esc(it.desc)}</div>` : ''}
    </li>`).join('') +
    (Array.isArray(res.notes) && res.notes.length ? `<li class="cam__notes">${res.notes.map(n => `<div>💡 ${esc(n)}</div>`).join('')}</li>` : '');
}
