import { UIStudioProject } from '@unity-ui-studio/schema';

const DB_NAME = 'unity-ui-studio-db';
const STORE_NAME = 'projects';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbSaveProject(project: UIStudioProject): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(project);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // IndexedDB unavailable in private mode; ignore gracefully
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
    });
    if (all.length === 0) return null;
    all.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    return all[0];
  } catch {
    return null;
  }
}
