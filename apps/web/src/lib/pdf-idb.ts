/**
 * 浏览器端 IndexedDB v2 无损持久化层（scholar_weave_pdfs_v1, version 2）：
 * - 'binaries' store: 原始 PDF ArrayBuffer（供 PDF.js Canvas 原生渲染）
 * - 'documents' store: 完整 WorkspacePaper 文档（text/pages/outline/captions/chunks，零截断）
 * 在无 IndexedDB 环境（如 jsdom 单测）下自动降级为内存 Map，并保持单例连接避免频繁开关。
 */

const DB_NAME = 'scholar_weave_pdfs_v1';
const DB_VERSION = 2;
const BINARIES_STORE = 'binaries';
const DOCUMENTS_STORE = 'documents';

const binaryMemoryFallback = new Map<string, ArrayBuffer>();
const documentMemoryFallback = new Map<string, unknown>();

let dbPromise: Promise<IDBDatabase> | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BINARIES_STORE)) {
        db.createObjectStore(BINARIES_STORE);
      }
      if (!db.objectStoreNames.contains(DOCUMENTS_STORE)) {
        db.createObjectStore(DOCUMENTS_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };
  });
  return dbPromise;
}

export async function savePdfBinary(paperId: string, data: ArrayBuffer): Promise<void> {
  const copy = data.slice(0);
  binaryMemoryFallback.set(paperId, copy);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BINARIES_STORE, 'readwrite');
      tx.objectStore(BINARIES_STORE).put(copy, paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB binary put failed'));
    });
  } catch {
    // Fallback to memory cache silently
  }
}

export async function loadPdfBinary(paperId: string): Promise<ArrayBuffer | null> {
  const mem = binaryMemoryFallback.get(paperId);
  if (mem) return mem.slice(0);
  if (!hasIndexedDb()) return null;
  try {
    const db = await openDb();
    const result = await new Promise<ArrayBuffer | null>((resolve, reject) => {
      const tx = db.transaction(BINARIES_STORE, 'readonly');
      const req = tx.objectStore(BINARIES_STORE).get(paperId);
      req.onsuccess = () => {
        const val = req.result;
        resolve(val instanceof ArrayBuffer ? val : null);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB binary get failed'));
    });
    if (result) {
      binaryMemoryFallback.set(paperId, result.slice(0));
      return result.slice(0);
    }
    return null;
  } catch {
    return null;
  }
}

export async function deletePdfBinary(paperId: string): Promise<void> {
  binaryMemoryFallback.delete(paperId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BINARIES_STORE, 'readwrite');
      tx.objectStore(BINARIES_STORE).delete(paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB binary delete failed'));
    });
  } catch {
    // Ignore cleanup errors
  }
}

export async function savePaperDocument<T>(paperId: string, doc: T): Promise<void> {
  documentMemoryFallback.set(paperId, doc);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DOCUMENTS_STORE, 'readwrite');
      tx.objectStore(DOCUMENTS_STORE).put(doc, paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB document put failed'));
    });
  } catch {
    // Fallback to memory cache silently
  }
}

export async function loadAllPaperDocuments<T>(): Promise<T[]> {
  if (!hasIndexedDb()) {
    return Array.from(documentMemoryFallback.values()) as T[];
  }
  try {
    const db = await openDb();
    const rows = await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(DOCUMENTS_STORE, 'readonly');
      const req = tx.objectStore(DOCUMENTS_STORE).getAll();
      req.onsuccess = () => {
        resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB documents getAll failed'));
    });
    if (rows.length > 0) return rows;
    return Array.from(documentMemoryFallback.values()) as T[];
  } catch {
    return Array.from(documentMemoryFallback.values()) as T[];
  }
}

export async function deletePaperDocument(paperId: string): Promise<void> {
  documentMemoryFallback.delete(paperId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DOCUMENTS_STORE, 'readwrite');
      tx.objectStore(DOCUMENTS_STORE).delete(paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB document delete failed'));
    });
  } catch {
    // Ignore cleanup errors
  }
}

export function clearMemoryIdbFallback(): void {
  binaryMemoryFallback.clear();
  documentMemoryFallback.clear();
}
