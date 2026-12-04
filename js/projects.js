// 作品自动保存：存在这台设备的浏览器里（IndexedDB），不上传
// projects：每个作品的设置和缩略图；files：照片、原图、歌这些大文件，只在变了的时候才写
const DB = 'vinyl-maker';
let dbp = null;

function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbp;
}

function run(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const st = tx.objectStore(store);
    let out;
    const req = fn(st);
    if (req) req.onsuccess = () => { out = req.result; };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const putProject = (p) => run('projects', 'readwrite', (st) => st.put(p));
export const getProject = (id) => run('projects', 'readonly', (st) => st.get(id));
export async function listProjects() {
  const all = (await run('projects', 'readonly', (st) => st.getAll())) || [];
  return all.sort((a, b) => b.updated - a.updated);
}
export const putFile = (key, blob) => run('files', 'readwrite', (st) => (blob ? st.put(blob, key) : st.delete(key)));
export const getFile = (key) => run('files', 'readonly', (st) => st.get(key));
export async function deleteProject(id) {
  await run('projects', 'readwrite', (st) => st.delete(id));
  await run('files', 'readwrite', (st) => st.delete(IDBKeyRange.bound(`${id}:`, `${id}:￿`)));
}

// 存储不可用（无痕模式、浏览器禁了）时，整个保存功能安静地关掉，不影响编辑
export async function available() {
  try { await open(); return true; } catch { return false; }
}

const LAST = 'vinyl.lastProject';
export function getLast() { try { return localStorage.getItem(LAST); } catch { return null; } }
export function setLast(id) { try { if (id) localStorage.setItem(LAST, id); else localStorage.removeItem(LAST); } catch { /* 忽略 */ } }
