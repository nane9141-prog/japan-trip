// 사진·PDF 같은 큰 파일 저장 (IndexedDB, 이 기기에만)
const DB = 'jt-db', STORE = 'files';
let dbp;

function db() {
  dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result);
    t.onerror = () => rej(t.error);
  });
}

export const putFile = (key, blob) => tx('readwrite', s => s.put(blob, key));
export const getFile = key => tx('readonly', s => s.get(key));
export const delFile = key => tx('readwrite', s => s.delete(key));
