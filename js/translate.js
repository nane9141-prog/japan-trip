import { getSettings } from './store.js';

export const LANGS = {
  ja: { label: '일본어', stt: 'ja-JP', code: 'ja' },
  ko: { label: '한국어', stt: 'ko-KR', code: 'ko' },
  en: { label: '영어', stt: 'en-US', code: 'en' },
  zh: { label: '중국어', stt: 'zh-CN', code: 'zh-CN' },
};

const cache = new Map();

export async function translate(text, from, to, signal) {
  text = text.trim();
  if (!text || from === to) return text;
  const key = `${from}|${to}|${text}`;
  if (cache.has(key)) return cache.get(key);

  const s = getSettings();
  const sl = LANGS[from].code, tl = LANGS[to].code;
  const chain =
    s.provider === 'google-cloud' && s.gcpKey ? [gcloud, gfree, mymemory]
    : s.provider === 'mymemory' ? [mymemory, gfree]
    : [gfree, mymemory];

  let lastErr;
  for (const fn of chain) {
    try {
      const out = await fn(text, sl, tl, signal, s);
      if (out) {
        cache.set(key, out);
        if (cache.size > 400) cache.delete(cache.keys().next().value);
        return out;
      }
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('번역 실패');
}

// Google 번역 공개 엔드포인트 (키 불필요, 비공식)
async function gfree(text, sl, tl, signal) {
  const p = new URLSearchParams({ client: 'gtx', sl, tl, dt: 't', q: text });
  const r = await fetch(`https://translate.googleapis.com/translate_a/single?${p}`, { signal });
  if (!r.ok) throw new Error(`Google ${r.status}`);
  const j = await r.json();
  return (j?.[0] || []).map(seg => seg?.[0] || '').join('');
}

// Google Cloud Translation v2 (API 키, 월 50만 자 무료)
async function gcloud(text, sl, tl, signal, s) {
  const r = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(s.gcpKey)}`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: text, source: sl, target: tl, format: 'text' }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `Cloud ${r.status}`);
  return j.data.translations[0].translatedText;
}

// MyMemory (무료, 익명 일 5,000자)
async function mymemory(text, sl, tl, signal) {
  const p = new URLSearchParams({ q: text.slice(0, 480), langpair: `${sl}|${tl}` });
  const r = await fetch(`https://api.mymemory.translated.net/get?${p}`, { signal });
  const j = await r.json();
  if (j.responseStatus !== 200) throw new Error(j.responseDetails || 'MyMemory 오류');
  return j.responseData.translatedText;
}
