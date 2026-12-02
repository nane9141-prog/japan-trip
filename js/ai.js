// AI 호출 (Gemini 또는 Claude) — 키는 이 기기(localStorage)에만 저장
import { getSettings } from './store.js';

export const AI_DEFAULT_MODEL = { gemini: 'gemini-flash-latest', claude: 'claude-sonnet-5-5' };
export const aiReady = () => !!getSettings().aiKey?.trim();

/** images: [{ mime, data(base64) }] — 사진 번역 등에 사용 */
export async function askJSON(system, user, signal, images = []) {
  const s = getSettings();
  const provider = s.aiProvider || 'gemini';
  const key = s.aiKey.trim();
  const model = s.aiModel?.trim() || AI_DEFAULT_MODEL[provider];
  let text;

  if (provider === 'claude') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model, max_tokens: 12000, system,
        messages: [{
          role: 'user',
          content: [
            ...images.map(im => ({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data } })),
            { type: 'text', text: user },
          ],
        }],
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || `Claude ${r.status}`);
    text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  } else {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const r = await fetch(url, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [...images.map(im => ({ inlineData: { mimeType: im.mime, data: im.data } })), { text: user }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || `Gemini ${r.status}`);
    text = (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  }

  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI 응답을 해석하지 못했어요. 다시 시도해 주세요');
  return JSON.parse(m[0]);
}
