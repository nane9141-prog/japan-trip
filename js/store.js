import { uid } from './util.js';

const TRIP_KEY = 'jt.trip.v1';
const SET_KEY = 'jt.settings.v1';

let trip = null;
const listeners = new Set();

export const onChange = fn => listeners.add(fn);
const emit = () => listeners.forEach(fn => fn(trip));
const persist = () => { try { localStorage.setItem(TRIP_KEY, JSON.stringify(trip)); } catch (e) { console.warn(e); } };

export const getTrip = () => trip;
export function replaceTrip(next) { trip = normalize(next); persist(); emit(); }
export function mutate(fn) { fn(trip); persist(); emit(); }

export async function loadTrip() {
  const raw = localStorage.getItem(TRIP_KEY);
  if (raw) {
    try { trip = normalize(JSON.parse(raw)); return trip; } catch { /* fallthrough */ }
  }
  try { trip = normalize(await fetchRepoTrip()); } catch { trip = normalize({}); }
  persist();
  return trip;
}

export async function fetchRepoTrip() {
  const res = await fetch('data/trip.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`trip.json ${res.status}`);
  return res.json();
}

export function normalize(t) {
  t = t && typeof t === 'object' ? t : {};
  t.title = t.title || '일본 여행';
  t.days = Array.isArray(t.days) ? t.days : [];
  for (const d of t.days) {
    d.id ||= uid();
    d.title ||= '';
    d.items = Array.isArray(d.items) ? d.items : [];
    for (const it of d.items) {
      it.id ||= uid();
      it.cat ||= 'sight';
      it.lat = it.lat == null || it.lat === '' ? null : Number(it.lat);
      it.lng = it.lng == null || it.lng === '' ? null : Number(it.lng);
    }
  }
  t.days.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  return t;
}

export function findItem(id) {
  for (const day of trip.days) {
    const index = day.items.findIndex(x => x.id === id);
    if (index > -1) return { day, index, item: day.items[index] };
  }
  return null;
}

/** 내보내기용: 내부 id 제거한 깔끔한 JSON */
export function exportJSON() {
  const clean = JSON.parse(JSON.stringify(trip));
  for (const d of clean.days) {
    delete d.id;
    for (const it of d.items) {
      delete it.id;
      for (const k of Object.keys(it)) if (it[k] === null || it[k] === '' || it[k] === false) delete it[k];
    }
  }
  return JSON.stringify(clean, null, 2);
}

const DEFAULT_SETTINGS = { provider: 'google-free', gcpKey: '', from: 'ja', to: 'ko', autoSpeak: false, earMode: false, saver: false, gmapsKey: '', aiProvider: 'gemini', aiKey: '', aiModel: '', forceOsm: false };
export function getSettings() {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SET_KEY) || '{}') }; }
  catch { return { ...DEFAULT_SETTINGS }; }
}
export function saveSettings(patch) {
  const s = { ...getSettings(), ...patch };
  localStorage.setItem(SET_KEY, JSON.stringify(s));
  return s;
}
