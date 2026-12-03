/**
 * 浏览器端 IndexedDB PDF 二进制缓存层（供 PDF.js Canvas 原生渲染与刷新恢复）。
 * 在无 IndexedDB 环境（如 jsdom 单测）下自动安全降级为内存 Map。
 */

const DB_NAME = 'scholar_weave_pdfs_v1';
const STORE_NAME = 'binaries';
const memoryFallback = new Map<string, ArrayBuffer>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function savePdfBinary(paperId: string, data: ArrayBuffer): Promise<void> {
  const copy = data.slice(0);
  memoryFallback.set(paperId, copy);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(copy, paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB put failed'));
    });
    db.close();
  } catch {
    // Fallback to memory cache silently
  }
}

export async function loadPdfBinary(paperId: string): Promise<ArrayBuffer | null> {
  const mem = memoryFallback.get(paperId);
  if (mem) return mem.slice(0);
  if (!hasIndexedDb()) return null;
  try {
    const db = await openDb();
    const result = await new Promise<ArrayBuffer | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(paperId);
      req.onsuccess = () => {
        const val = req.result;
        resolve(val instanceof ArrayBuffer ? val : null);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
    });
    db.close();
    if (result) {
      memoryFallback.set(paperId, result.slice(0));
      return result.slice(0);
    }
    return null;
  } catch {
    return null;
  }
}

export async function deletePdfBinary(paperId: string): Promise<void> {
  memoryFallback.delete(paperId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
    });
    db.close();
  } catch {
    // Ignore cleanup errors
  }
}
