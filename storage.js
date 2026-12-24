/**
 * Local browser storage layer for Senpai Videos.
 * - localStorage holds ordered history metadata, UI preferences, and prompt drafts.
 * - IndexedDB stores full binary video Blobs reliably beyond localStorage size limits.
 */

const DB_NAME = 'SenpaiVideosDB';
const DB_VERSION = 1;
const BLOB_STORE = 'videoBlobs';

const HISTORY_KEY = 'senpai_videos_history_v1';
const PREFS_KEY = 'senpai_videos_prefs_v1';
const DRAFT_KEY = 'senpai_videos_draft_v1';

// In-memory fallback when IndexedDB is unavailable (e.g. restricted private mode)
const memoryBlobs = new Map();

let dbPromise = null;

function openDatabase() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(BLOB_STORE)) {
          db.createObjectStore(BLOB_STORE, { keyPath: 'id' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function readLocalJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function getHistoryMetadata() {
  const list = readLocalJson(HISTORY_KEY, []);
  return Array.isArray(list) ? list : [];
}

function setHistoryMetadata(records) {
  return writeLocalJson(HISTORY_KEY, records);
}

export async function saveVideoRecord(metadata, videoBlob) {
  const db = await openDatabase();

  if (db) {
    await new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(BLOB_STORE, 'readwrite');
        tx.objectStore(BLOB_STORE).put({
          id: metadata.id,
          blob: videoBlob,
          savedAt: Date.now()
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      } catch (err) {
        reject(err);
      }
    }).catch(() => {
      memoryBlobs.set(metadata.id, videoBlob);
    });
  } else {
    memoryBlobs.set(metadata.id, videoBlob);
  }

  const current = getHistoryMetadata().filter((item) => item.id !== metadata.id);
  const updated = [metadata, ...current];
  setHistoryMetadata(updated);
  return updated;
}

export async function getVideoBlob(id) {
  if (memoryBlobs.has(id)) {
    return memoryBlobs.get(id);
  }

  const db = await openDatabase();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BLOB_STORE, 'readonly');
      const request = tx.objectStore(BLOB_STORE).get(id);
      request.onsuccess = () => {
        resolve(request.result ? request.result.blob : null);
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteVideoRecord(id) {
  memoryBlobs.delete(id);

  const db = await openDatabase();
  if (db) {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(BLOB_STORE, 'readwrite');
        tx.objectStore(BLOB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  const updated = getHistoryMetadata().filter((item) => item.id !== id);
  setHistoryMetadata(updated);
  return updated;
}

export async function clearAllVideos() {
  memoryBlobs.clear();

  const db = await openDatabase();
  if (db) {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(BLOB_STORE, 'readwrite');
        tx.objectStore(BLOB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  setHistoryMetadata([]);
  return [];
}

export function getPreferences() {
  return readLocalJson(PREFS_KEY, {
    aspect: '16:9',
    duration: 4,
    theme: 'auto'
  });
}

export function savePreferences(partial) {
  const next = { ...getPreferences(), ...partial };
  writeLocalJson(PREFS_KEY, next);
  return next;
}

export function getDraftPrompt() {
  try {
    return window.localStorage.getItem(DRAFT_KEY) || '';
  } catch {
    return '';
  }
}

export function saveDraftPrompt(text) {
  try {
    if (text) {
      window.localStorage.setItem(DRAFT_KEY, text);
    } else {
      window.localStorage.removeItem(DRAFT_KEY);
    }
  } catch {
    // Ignore quota or storage restriction errors for draft autosave
  }
}

export function getTotalStorageBytes(records) {
  return records.reduce((total, item) => total + (Number(item.size) || 0), 0);
}
