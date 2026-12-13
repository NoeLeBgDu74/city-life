// Sauvegarde automatique dans IndexedDB
const DB = 'citylife', STORE = 'saves';
function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
export async function saveGame(slot, state) {
  const db = await open();
  const data = JSON.parse(JSON.stringify(state, (k, v) => (k.startsWith('_') ? undefined : v)));
  data.savedAt = Date.now();
  return new Promise((res, rej) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(data, slot); tx.oncomplete = () => res(data.savedAt); tx.onerror = () => rej(tx.error); });
}
export async function loadGame(slot) {
  const db = await open();
  return new Promise((res, rej) => { const tx = db.transaction(STORE, 'readonly'); const r = tx.objectStore(STORE).get(slot); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error); });
}
export async function deleteGame(slot) {
  const db = await open();
  return new Promise((res) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(slot); tx.oncomplete = () => res(); });
}
