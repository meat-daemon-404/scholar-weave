/**
 * 浏览器端 IndexedDB v3 冷热分离无损持久化层（scholar_weave_pdfs_v1, version 3）：
 * - 'binaries' store: 原始 PDF ArrayBuffer（供 PDF.js Canvas 按需渲染）
 * - 'paper_meta' store (HOT): 轻量元数据 + fingerprint + chunks + outline + captions + 600字摘要预览（冷启动毫秒级加载）
 * - 'paper_pages' store (COLD): 重型全文 text + pages[] 行坐标（仅打开精读/去重详情时按需懒加载，内置容量=3 的 LRU 缓存）
 * - 自动平滑迁移 v2 'documents' 数据并清空旧表释放空间。
 * - 根除 RAM 泄漏：仅在 !hasIndexedDb()（如 jsdom 单测）时启用内存 Map，真实浏览器绝不向全局 Map 驻留副本。
 */

import {
  computePaperFingerprint,
  type PaperFingerprint,
  type PdfPage,
} from '@scholarweave/research-engine';

const DB_NAME = 'scholar_weave_pdfs_v1';
const DB_VERSION = 3;
const BINARIES_STORE = 'binaries';
const META_STORE = 'paper_meta';
const PAGES_STORE = 'paper_pages';
const LEGACY_DOCUMENTS_STORE = 'documents';
const PAGES_LRU_CAPACITY = 3;

export interface PaperColdPages {
  id: string;
  text: string;
  pages: PdfPage[];
}

interface StoredMetaEnvelope {
  id: string;
  text?: string;
  pages?: undefined;
  fingerprint?: PaperFingerprint;
  [key: string]: unknown;
}

// Only used when typeof indexedDB === 'undefined' (e.g. Vitest / Node / jsdom)
const binaryMemoryFallback = new Map<string, ArrayBuffer>();
const metaMemoryFallback = new Map<string, StoredMetaEnvelope>();
const pagesMemoryFallback = new Map<string, PaperColdPages>();

// Bounded capacity-3 LRU cache for active paper pages
const pagesLruCache = new Map<string, PaperColdPages>();

let dbPromise: Promise<IDBDatabase> | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function touchPagesLru(id: string, entry: PaperColdPages): void {
  if (pagesLruCache.has(id)) {
    pagesLruCache.delete(id);
  } else if (pagesLruCache.size >= PAGES_LRU_CAPACITY) {
    const oldestKey = pagesLruCache.keys().next().value;
    if (typeof oldestKey === 'string') {
      pagesLruCache.delete(oldestKey);
    }
  }
  pagesLruCache.set(id, entry);
}

function splitColdHotRecord(
  paperId: string,
  rawDoc: Record<string, unknown>,
): { meta: StoredMetaEnvelope; cold: PaperColdPages } {
  const id = typeof rawDoc.id === 'string' && rawDoc.id ? rawDoc.id : paperId;
  const fullText = typeof rawDoc.text === 'string' ? rawDoc.text : '';
  const pages = Array.isArray(rawDoc.pages) ? (rawDoc.pages as PdfPage[]) : [];
  const title = typeof rawDoc.title === 'string' ? rawDoc.title : '';
  const arxivId = typeof rawDoc.arxivId === 'string' ? rawDoc.arxivId : undefined;
  const existingFp = rawDoc.fingerprint as PaperFingerprint | undefined;
  const fingerprint =
    existingFp && typeof existingFp.simhashHex === 'string'
      ? existingFp
      : computePaperFingerprint(title, fullText, arxivId);

  const meta: StoredMetaEnvelope = {
    ...rawDoc,
    id,
    text: fullText.slice(0, 600),
    pages: undefined,
    fingerprint,
  };
  delete (meta as Record<string, unknown>).pages;

  return {
    meta,
    cold: {
      id,
      text: fullText,
      pages,
    },
  };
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
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
      if (!db.objectStoreNames.contains(PAGES_STORE)) {
        db.createObjectStore(PAGES_STORE);
      }

      // Smoothly migrate v2 'documents' records into v3 'paper_meta' + 'paper_pages'
      const upgradeTx = req.transaction;
      if (upgradeTx && db.objectStoreNames.contains(LEGACY_DOCUMENTS_STORE)) {
        const legacyStore = upgradeTx.objectStore(LEGACY_DOCUMENTS_STORE);
        const metaStore = upgradeTx.objectStore(META_STORE);
        const pagesStore = upgradeTx.objectStore(PAGES_STORE);
        const allReq = legacyStore.getAll();
        allReq.onsuccess = () => {
          const rows = Array.isArray(allReq.result) ? allReq.result : [];
          for (const row of rows) {
            if (row && typeof row === 'object' && 'id' in row) {
              const docObj = row as Record<string, unknown>;
              const docId = String(docObj.id ?? '');
              if (!docId) continue;
              const { meta, cold } = splitColdHotRecord(docId, docObj);
              metaStore.put(meta, docId);
              pagesStore.put(cold, docId);
            }
          }
          legacyStore.clear();
        };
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
      reject(req.error ?? new Error('Failed to open IndexedDB v3'));
    };
  });
  return dbPromise;
}

export async function pdfDigest(binary: ArrayBuffer) {
  if (!globalThis.crypto?.subtle) return undefined;
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', binary));
  return Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('');
}

// Repair only the binary. Never reimport the paper or replace a newer OCR pass.
// The identity check and write share one transaction, even across browser tabs.
export async function restorePdfBinary(
  paper: { id: string; sha256?: string; addedAt: string },
  file: File,
) {
  const data = await file.arrayBuffer();
  if (!paper.sha256 || (await pdfDigest(data)) !== paper.sha256) return 'mismatch';
  const db = await openDb();
  return new Promise<'changed' | 'restored'>((resolve, reject) => {
    const tx = db.transaction([META_STORE, BINARIES_STORE], 'readwrite');
    const request = tx.objectStore(META_STORE).get(paper.id);
    let matched = false;
    request.onsuccess = () => {
      const meta: StoredMetaEnvelope | undefined = request.result;
      if (
        !meta?.hasBinary ||
        meta.archived ||
        meta.addedAt !== paper.addedAt ||
        meta.sha256 !== paper.sha256
      )
        return;
      tx.objectStore(BINARIES_STORE).put(data, paper.id);
      matched = true;
    };
    tx.oncomplete = () => resolve(matched ? 'restored' : 'changed');
    tx.onabort = () => reject(tx.error ?? new Error('PDF restore aborted'));
  });
}

export async function savePdfBinary(paperId: string, data: ArrayBuffer): Promise<void> {
  if (!hasIndexedDb()) {
    binaryMemoryFallback.set(paperId, data.slice(0));
    return;
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BINARIES_STORE, 'readwrite');
      tx.objectStore(BINARIES_STORE).put(data, paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB binary put failed'));
    });
  } catch {
    // Ignore IDB quota/transient write errors without pinning global RAM
  }
}

export async function loadPdfBinary(paperId: string): Promise<ArrayBuffer | null> {
  if (!hasIndexedDb()) {
    const mem = binaryMemoryFallback.get(paperId);
    return mem ? mem.slice(0) : null;
  }
  try {
    const db = await openDb();
    return await new Promise<ArrayBuffer | null>((resolve, reject) => {
      const tx = db.transaction(BINARIES_STORE, 'readonly');
      const req = tx.objectStore(BINARIES_STORE).get(paperId);
      req.onsuccess = () => {
        const val = req.result;
        resolve(val instanceof ArrayBuffer ? val : null);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB binary get failed'));
    });
  } catch {
    return null;
  }
}

export async function deletePdfBinary(paperId: string): Promise<void> {
  if (!hasIndexedDb()) {
    binaryMemoryFallback.delete(paperId);
    return;
  }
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

export const savePaperBinary = savePdfBinary;
export const loadPaperBinary = loadPdfBinary;
export const deletePaperBinary = deletePdfBinary;

/** 冷热分离写入：同时持久化轻量 paper_meta、重型 paper_pages（及可选 PDF 二进制原件） */
export async function savePaperColdHot<T extends { id: string }>(
  paper: T,
  binary?: ArrayBuffer,
  ifCurrent?: { addedAt: string },
): Promise<void> {
  const { meta, cold } = splitColdHotRecord(paper.id, paper as unknown as Record<string, unknown>);
  const writable = (stored?: StoredMetaEnvelope) =>
    !ifCurrent || (stored?.addedAt === ifCurrent.addedAt && !stored.archived);

  if (!hasIndexedDb()) {
    if (!writable(metaMemoryFallback.get(paper.id))) return;
    touchPagesLru(paper.id, cold);
    metaMemoryFallback.set(paper.id, meta);
    pagesMemoryFallback.set(paper.id, cold);
    if (binary) {
      binaryMemoryFallback.set(paper.id, binary.slice(0));
    }
    return;
  }

  try {
    const db = await openDb();
    const storeNames = binary
      ? [META_STORE, PAGES_STORE, BINARIES_STORE]
      : [META_STORE, PAGES_STORE];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      let saved = false;
      const put = () => {
        saved = true;
        tx.objectStore(META_STORE).put(meta, paper.id);
        tx.objectStore(PAGES_STORE).put(cold, paper.id);
        if (binary) tx.objectStore(BINARIES_STORE).put(binary, paper.id);
      };
      if (ifCurrent) {
        // A background scan must never resurrect a deleted or superseded import.
        const request = tx.objectStore(META_STORE).get(paper.id);
        request.onsuccess = () => {
          if (writable(request.result)) put();
        };
      } else {
        put();
      }
      tx.oncomplete = () => {
        if (saved) touchPagesLru(paper.id, cold);
        resolve();
      };
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB cold/hot put failed'));
      // Quota can run out at commit, after every put succeeded and without an error event.
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB cold/hot commit aborted'));
    });
  } catch {
    pagesLruCache.delete(paper.id);
    throw new Error('无法保存文献，请检查浏览器存储空间与站点权限后重试。');
  }
}

/** Archive only the catalog entry. The original and its page map stay recoverable. */
export async function setArchived(id: string, archived: boolean): Promise<void> {
  if (!hasIndexedDb()) {
    const meta = metaMemoryFallback.get(id);
    if (meta) Object.assign(meta, { archived });
    return;
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readwrite');
    const store = tx.objectStore(META_STORE);
    const req = store.get(id);
    req.onsuccess = () => {
      if (req.result) store.put({ ...req.result, archived }, id);
      else tx.abort();
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('文献状态更新失败'));
  });
}

/** 冷启动毫秒级加载：仅读取全部文献的轻量元数据、指纹、目录与切片（不加载百万字全文与行坐标） */
export async function loadPaperMetaList<T>(): Promise<T[]> {
  if (!hasIndexedDb()) {
    return Array.from(metaMemoryFallback.values()).map((m) => ({ ...m }) as unknown as T);
  }
  try {
    const db = await openDb();
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).getAll();
      req.onsuccess = () => {
        resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB paper_meta getAll failed'));
    });
  } catch {
    return [];
  }
}

/** 按需懒加载单篇文献的重型全文与分页行坐标（内置容量=3 的 LRU 缓存） */
export async function loadPaperPages(paperId: string): Promise<PaperColdPages | null> {
  const cached = pagesLruCache.get(paperId);
  if (cached) {
    touchPagesLru(paperId, cached);
    return cached;
  }

  if (!hasIndexedDb()) {
    const mem = pagesMemoryFallback.get(paperId) ?? null;
    if (mem) touchPagesLru(paperId, mem);
    return mem;
  }

  try {
    const db = await openDb();
    const loaded = await new Promise<PaperColdPages | null>((resolve, reject) => {
      const tx = db.transaction(PAGES_STORE, 'readonly');
      const req = tx.objectStore(PAGES_STORE).get(paperId);
      req.onsuccess = () => {
        const val = req.result as PaperColdPages | undefined;
        resolve(val && typeof val === 'object' && 'text' in val ? val : null);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB paper_pages get failed'));
    });
    if (loaded) {
      touchPagesLru(paperId, loaded);
    }
    return loaded;
  } catch {
    return null;
  }
}

/** 一键清理单篇文献的元数据、重型分页、PDF 二进制与 LRU 缓存 */
export async function deletePaperAll(paperId: string): Promise<void> {
  pagesLruCache.delete(paperId);
  if (!hasIndexedDb()) {
    binaryMemoryFallback.delete(paperId);
    metaMemoryFallback.delete(paperId);
    pagesMemoryFallback.delete(paperId);
    return;
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([BINARIES_STORE, META_STORE, PAGES_STORE], 'readwrite');
      tx.objectStore(BINARIES_STORE).delete(paperId);
      tx.objectStore(META_STORE).delete(paperId);
      tx.objectStore(PAGES_STORE).delete(paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB deletePaperAll failed'));
    });
  } catch {
    // Ignore cleanup errors
  }
}

/** 向后兼容保存接口（内部自动走 v3 冷热分离存储） */
export async function savePaperDocument<T>(paperId: string, doc: T): Promise<void> {
  const record =
    doc && typeof doc === 'object'
      ? ({ ...(doc as Record<string, unknown>), id: paperId } as { id: string })
      : { id: paperId };
  await savePaperColdHot(record);
}

/** 向后兼容全量加载接口（合并 paper_meta 与 paper_pages 还原完整无损文档） */
export async function loadAllPaperDocuments<T>(): Promise<T[]> {
  if (!hasIndexedDb()) {
    const out: T[] = [];
    for (const [id, meta] of metaMemoryFallback.entries()) {
      const cold = pagesMemoryFallback.get(id);
      out.push({
        ...meta,
        text: cold ? cold.text : (meta.text ?? ''),
        pages: cold ? cold.pages : [],
      } as unknown as T);
    }
    return out;
  }

  try {
    const db = await openDb();
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction([META_STORE, PAGES_STORE], 'readonly');
      const metasReq = tx.objectStore(META_STORE).getAll();
      const pagesReq = tx.objectStore(PAGES_STORE).getAll();
      let metas: StoredMetaEnvelope[] = [];
      let pagesList: PaperColdPages[] = [];

      metasReq.onsuccess = () => {
        metas = Array.isArray(metasReq.result) ? (metasReq.result as StoredMetaEnvelope[]) : [];
      };
      pagesReq.onsuccess = () => {
        pagesList = Array.isArray(pagesReq.result) ? (pagesReq.result as PaperColdPages[]) : [];
      };
      tx.oncomplete = () => {
        const coldById = new Map(pagesList.map((p) => [p.id, p]));
        const merged = metas.map((m) => {
          const cold = coldById.get(m.id);
          return {
            ...m,
            text: cold ? cold.text : (m.text ?? ''),
            pages: cold ? cold.pages : [],
          } as unknown as T;
        });
        resolve(merged);
      };
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB loadAllPaperDocuments failed'));
    });
  } catch {
    return [];
  }
}

export async function deletePaperDocument(paperId: string): Promise<void> {
  pagesLruCache.delete(paperId);
  if (!hasIndexedDb()) {
    metaMemoryFallback.delete(paperId);
    pagesMemoryFallback.delete(paperId);
    return;
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META_STORE, PAGES_STORE], 'readwrite');
      tx.objectStore(META_STORE).delete(paperId);
      tx.objectStore(PAGES_STORE).delete(paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB document delete failed'));
    });
  } catch {
    // Ignore cleanup errors
  }
}

export function clearMemoryIdbFallback(): void {
  binaryMemoryFallback.clear();
  metaMemoryFallback.clear();
  pagesMemoryFallback.clear();
  pagesLruCache.clear();
}

export function getIdbMemoryStats(): {
  binaryFallbackSize: number;
  metaFallbackSize: number;
  pagesFallbackSize: number;
  pagesLruIds: string[];
} {
  return {
    binaryFallbackSize: binaryMemoryFallback.size,
    metaFallbackSize: metaMemoryFallback.size,
    pagesFallbackSize: pagesMemoryFallback.size,
    pagesLruIds: Array.from(pagesLruCache.keys()),
  };
}
