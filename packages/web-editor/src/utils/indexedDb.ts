import { UIStudioProject } from '@unity-ui-studio/schema';

const DB_NAME = 'unity-ui-studio-db';
const STORE_NAME = 'projects';
const DB_VERSION = 1;

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    try {
      if (typeof indexedDB === 'undefined') {
        cachedDbPromise = null;
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          if (cachedDbPromise === promise) cachedDbPromise = null;
        };
        db.onclose = () => {
          if (cachedDbPromise === promise) cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (cachedDbPromise === promise) cachedDbPromise = null;
        reject(req.error);
      };
      req.onblocked = () => {
        if (cachedDbPromise === promise) cachedDbPromise = null;
        reject(new Error('IndexedDB open blocked'));
      };
    } catch (err) {
      cachedDbPromise = null;
      reject(err);
    }
  });
  cachedDbPromise = promise;
  return promise;
}

export async function idbSaveProject(project: UIStudioProject): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(project);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } catch {
    cachedDbPromise = null;
    // IndexedDB unavailable in private mode or evicted; ignore gracefully
  }
}

export async function idbLoadLatestProject(): Promise<UIStudioProject | null> {
  try {
    const db = await openDb();
    const all = await new Promise<UIStudioProject[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as UIStudioProject[]) ?? []);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
    if (all.length === 0) return null;
    all.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    return all[0];
  } catch {
    cachedDbPromise = null;
    return null;
  }
}
