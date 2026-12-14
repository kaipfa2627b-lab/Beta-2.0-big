import type {
  BookPageRecord,
  BookRecord,
  DeviceMode,
  HomeworkItem,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
  ThemeMode,
} from '../types/os';

const DB_NAME = 'lernos_persistent_db';
const DB_VERSION = 5;

const STORE_BOOKS = 'books';
const STORE_BOOK_FILES = 'bookFiles';
const STORE_BOOK_PAGES = 'bookPages';
const STORE_BOOK_TEXT_INDEX = 'bookTextIndex';
const STORE_NOTEBOOKS = 'notebooks';
const STORE_NOTEBOOK_PAGES = 'notebookPages';
const STORE_TIMETABLE = 'timetable';
const STORE_MAPPEN = 'ordnerMappen';
const STORE_SCANNED_DOCS = 'scannedDocs';
const STORE_HOMEWORKS = 'homeworks';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BOOK_FILES)) {
        db.createObjectStore(STORE_BOOK_FILES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BOOK_PAGES)) {
        const pageStore = db.createObjectStore(STORE_BOOK_PAGES, { keyPath: 'id' });
        pageStore.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BOOK_TEXT_INDEX)) {
        db.createObjectStore(STORE_BOOK_TEXT_INDEX, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_NOTEBOOKS)) {
        db.createObjectStore(STORE_NOTEBOOKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_NOTEBOOK_PAGES)) {
        const npStore = db.createObjectStore(STORE_NOTEBOOK_PAGES, { keyPath: 'id' });
        npStore.createIndex('notebookId', 'notebookId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_TIMETABLE)) {
        db.createObjectStore(STORE_TIMETABLE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MAPPEN)) {
        db.createObjectStore(STORE_MAPPEN, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SCANNED_DOCS)) {
        db.createObjectStore(STORE_SCANNED_DOCS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_HOMEWORKS)) {
        db.createObjectStore(STORE_HOMEWORKS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// ==========================================
// FACHBUCH (PDF Books & Rendered Page Images)
// ==========================================

export async function getAllBooks(): Promise<BookRecord[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOKS, 'readonly');
  const books = await reqToPromise(tx.objectStore(STORE_BOOKS).getAll());
  return (books as BookRecord[]).sort((a, b) => b.uploadedAt - a.uploadedAt);
}

export async function saveBookRecord(book: BookRecord): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOKS, 'readwrite');
  tx.objectStore(STORE_BOOKS).put(book);
  await txDone(tx);
}

export async function saveBookPdfBinary(bookId: string, buffer: ArrayBuffer): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_FILES, 'readwrite');
  tx.objectStore(STORE_BOOK_FILES).put({ id: bookId, buffer });
  await txDone(tx);
}

export async function getBookPdfBinary(bookId: string): Promise<ArrayBuffer | null> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_FILES, 'readonly');
  const rec = await reqToPromise<{ id: string; buffer: ArrayBuffer } | undefined>(
    tx.objectStore(STORE_BOOK_FILES).get(bookId)
  );
  return rec ? rec.buffer : null;
}

export async function saveBookPageImage(
  bookId: string,
  pageNumber: number,
  imageBlob: Blob
): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_PAGES, 'readwrite');
  const record: BookPageRecord = {
    id: `${bookId}_p_${pageNumber}`,
    bookId,
    pageNumber,
    imageBlob,
  };
  tx.objectStore(STORE_BOOK_PAGES).put(record);
  await txDone(tx);
}

export async function getBookPageImage(
  bookId: string,
  pageNumber: number
): Promise<Blob | null> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_PAGES, 'readonly');
  const rec = await reqToPromise<BookPageRecord | undefined>(
    tx.objectStore(STORE_BOOK_PAGES).get(`${bookId}_p_${pageNumber}`)
  );
  return rec ? rec.imageBlob : null;
}

export interface BookTextPage {
  page: number;
  text: string;
}

export async function saveBookTextIndex(
  bookId: string,
  pages: BookTextPage[]
): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_TEXT_INDEX, 'readwrite');
  tx.objectStore(STORE_BOOK_TEXT_INDEX).put({ id: bookId, pages, updatedAt: Date.now() });
  await txDone(tx);
}

export async function getBookTextIndex(bookId: string): Promise<BookTextPage[] | null> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_TEXT_INDEX, 'readonly');
  const rec = await reqToPromise<{ id: string; pages: BookTextPage[] } | undefined>(
    tx.objectStore(STORE_BOOK_TEXT_INDEX).get(bookId)
  );
  return rec && Array.isArray(rec.pages) ? rec.pages : null;
}

export async function deleteBook(bookId: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(
    [STORE_BOOKS, STORE_BOOK_FILES, STORE_BOOK_PAGES, STORE_BOOK_TEXT_INDEX],
    'readwrite'
  );
  tx.objectStore(STORE_BOOKS).delete(bookId);
  tx.objectStore(STORE_BOOK_FILES).delete(bookId);
  tx.objectStore(STORE_BOOK_TEXT_INDEX).delete(bookId);

  const pageStore = tx.objectStore(STORE_BOOK_PAGES);
  const idx = pageStore.index('bookId');
  const keys = await reqToPromise(idx.getAllKeys(bookId));
  for (const key of keys) {
    pageStore.delete(key);
  }
  await txDone(tx);
}

// ==========================================
// COLLEGEBLOCK (Notebooks & Lined Pages)
// ==========================================

export async function getAllNotebooks(): Promise<Notebook[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOKS, 'readonly');
  const list = (await reqToPromise(tx.objectStore(STORE_NOTEBOOKS).getAll())) as Notebook[];
  if (list.length === 0) {
    const starter: Notebook = {
      id: 'nb_allgemein',
      name: 'Allgemeiner Collegeblock',
      color: '#0284C7',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveNotebook(starter);
    return [starter];
  }
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveNotebook(notebook: Notebook): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOKS, 'readwrite');
  tx.objectStore(STORE_NOTEBOOKS).put(notebook);
  await txDone(tx);
}

export async function deleteNotebook(notebookId: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction([STORE_NOTEBOOKS, STORE_NOTEBOOK_PAGES], 'readwrite');
  tx.objectStore(STORE_NOTEBOOKS).delete(notebookId);
  const store = tx.objectStore(STORE_NOTEBOOK_PAGES);
  const keys = await reqToPromise(store.index('notebookId').getAllKeys(notebookId));
  for (const key of keys) {
    store.delete(key);
  }
  await txDone(tx);
}

export async function getNotebookPages(notebookId: string): Promise<NotebookPage[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOK_PAGES, 'readonly');
  const pages = (await reqToPromise(
    tx.objectStore(STORE_NOTEBOOK_PAGES).index('notebookId').getAll(notebookId)
  )) as NotebookPage[];
  return pages.sort((a, b) => a.pageNumber - b.pageNumber);
}

export async function getAllNotebookPages(): Promise<NotebookPage[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOK_PAGES, 'readonly');
  const pages = (await reqToPromise(
    tx.objectStore(STORE_NOTEBOOK_PAGES).getAll()
  )) as NotebookPage[];
  return pages.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveNotebookPage(page: NotebookPage): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOK_PAGES, 'readwrite');
  tx.objectStore(STORE_NOTEBOOK_PAGES).put(page);
  await txDone(tx);
}

export async function deleteNotebookPage(pageId: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOK_PAGES, 'readwrite');
  tx.objectStore(STORE_NOTEBOOK_PAGES).delete(pageId);
  await txDone(tx);
}

import { DEFAULT_TIMETABLE_PFA_26_27B } from './defaultTimetable';

// ==========================================
// STUNDENPLAN (Timetable)
// ==========================================

const TIMETABLE_INIT_KEY = 'lernos_timetable_initialized_v1';
const TIMETABLE_PFA_SEEDED_KEY = 'lernos_pfa_26_27b_seeded_v1';

export async function loadDefaultPfaTimetable(): Promise<ScheduleEntry[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  const store = tx.objectStore(STORE_TIMETABLE);
  store.clear();
  for (const entry of DEFAULT_TIMETABLE_PFA_26_27B) {
    store.put(entry);
  }
  await txDone(tx);
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
  return [...DEFAULT_TIMETABLE_PFA_26_27B].sort(
    (a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime)
  );
}

export async function replaceTimetableEntries(list: ScheduleEntry[]): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  const store = tx.objectStore(STORE_TIMETABLE);
  store.clear();
  for (const entry of list) {
    store.put(entry);
  }
  await txDone(tx);
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
}

export async function getTimetable(): Promise<ScheduleEntry[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readonly');
  const entries = (await reqToPromise(tx.objectStore(STORE_TIMETABLE).getAll())) as ScheduleEntry[];

  let alreadySeeded = false;
  try {
    alreadySeeded = localStorage.getItem(TIMETABLE_PFA_SEEDED_KEY) === '1';
  } catch {
    alreadySeeded = false;
  }

  if (entries.length === 0 && !alreadySeeded) {
    return loadDefaultPfaTimetable();
  }

  if (!localStorage.getItem(TIMETABLE_INIT_KEY)) {
    try {
      localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    } catch {
      // ignore
    }
  }

  return entries.sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime));
}

export async function saveTimetableEntry(entry: ScheduleEntry): Promise<void> {
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  tx.objectStore(STORE_TIMETABLE).put(entry);
  await txDone(tx);
}

export async function deleteTimetableEntry(id: string): Promise<void> {
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  tx.objectStore(STORE_TIMETABLE).delete(id);
  await txDone(tx);
}

export async function clearTimetable(): Promise<void> {
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  tx.objectStore(STORE_TIMETABLE).clear();
  await txDone(tx);
}

// ==========================================
// MEIN ORDNER (CE-Fächer Mappen)
// ==========================================

export async function getAllMappen(): Promise<OrdnerMappe[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_MAPPEN, 'readonly');
  const list = (await reqToPromise(tx.objectStore(STORE_MAPPEN).getAll())) as OrdnerMappe[];
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveMappe(mappe: OrdnerMappe): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_MAPPEN, 'readwrite');
  tx.objectStore(STORE_MAPPEN).put(mappe);
  await txDone(tx);
}

export async function deleteMappe(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_MAPPEN, 'readwrite');
  tx.objectStore(STORE_MAPPEN).delete(id);
  await txDone(tx);
}

const DISMISSED_SUGGESTIONS_KEY = 'lernos_dismissed_mappe_suggestions_v1';

export function getDismissedMappeSuggestions(): string[] {
  try {
    const raw = localStorage.getItem(DISMISSED_SUGGESTIONS_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function dismissMappeSuggestion(key: string): void {
  const list = getDismissedMappeSuggestions();
  if (!list.includes(key)) {
    try {
      localStorage.setItem(DISMISSED_SUGGESTIONS_KEY, JSON.stringify([...list, key]));
    } catch {
      // ignore
    }
  }
}

// ==========================================
// ARBEITSBLATT SCANNER & DOCS MIRROR
// ==========================================

export async function getAllScannedDocs(): Promise<ScannedDocRecord[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_SCANNED_DOCS, 'readonly');
  const list = (await reqToPromise(tx.objectStore(STORE_SCANNED_DOCS).getAll())) as ScannedDocRecord[];
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveScannedDoc(doc: ScannedDocRecord): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_SCANNED_DOCS, 'readwrite');
  tx.objectStore(STORE_SCANNED_DOCS).put(doc);
  await txDone(tx);
}

export async function deleteScannedDoc(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_SCANNED_DOCS, 'readwrite');
  tx.objectStore(STORE_SCANNED_DOCS).delete(id);
  await txDone(tx);
}

// ==========================================
// HAUSAUFGABEN (Homework Tasks)
// ==========================================

export async function getAllHomeworks(): Promise<HomeworkItem[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_HOMEWORKS, 'readonly');
  const list = (await reqToPromise(tx.objectStore(STORE_HOMEWORKS).getAll())) as HomeworkItem[];
  return list.sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    return b.updatedAt - a.updatedAt;
  });
}

export async function saveHomework(item: HomeworkItem): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_HOMEWORKS, 'readwrite');
  tx.objectStore(STORE_HOMEWORKS).put(item);
  await txDone(tx);
}

export async function deleteHomework(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_HOMEWORKS, 'readwrite');
  tx.objectStore(STORE_HOMEWORKS).delete(id);
  await txDone(tx);
}

const SYNC_CHANNEL_KEY = 'lernos_sync_channel_v1';
const SYNC_CHANNEL_CUSTOM_KEY = 'lernos_sync_channel_custom_v1';
export const DEFAULT_PERMANENT_SYNC_CHANNEL = 'PFA-26-27B';

export function getSyncChannelCode(): string {
  try {
    if (typeof window !== 'undefined') {
      const urlParam = new URLSearchParams(window.location.search).get('channel');
      if (urlParam && urlParam.trim()) {
        const cleanParam = urlParam.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
        if (cleanParam) {
          return setSyncChannelCode(cleanParam);
        }
      }
    }
    const isCustom = localStorage.getItem(SYNC_CHANNEL_CUSTOM_KEY) === '1';
    const existing = localStorage.getItem(SYNC_CHANNEL_KEY);
    if (isCustom && existing && existing.trim()) {
      return existing.trim().toUpperCase();
    }
    localStorage.setItem(SYNC_CHANNEL_KEY, DEFAULT_PERMANENT_SYNC_CHANNEL);
    return DEFAULT_PERMANENT_SYNC_CHANNEL;
  } catch {
    return DEFAULT_PERMANENT_SYNC_CHANNEL;
  }
}

export function setSyncChannelCode(code: string): string {
  const clean =
    code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') ||
    DEFAULT_PERMANENT_SYNC_CHANNEL;
  try {
    localStorage.setItem(SYNC_CHANNEL_KEY, clean);
    if (clean === DEFAULT_PERMANENT_SYNC_CHANNEL) {
      localStorage.removeItem(SYNC_CHANNEL_CUSTOM_KEY);
    } else {
      localStorage.setItem(SYNC_CHANNEL_CUSTOM_KEY, '1');
    }
  } catch {
    // ignore
  }
  return clean;
}

// ==========================================
// OS PREFERENCES (localStorage)
// ==========================================

const SETTINGS_KEY = 'lernos_settings_v1';

export interface OsSettings {
  theme: ThemeMode;
  deviceMode: DeviceMode;
  activeBookId: string | null;
  activeNotebookId: string | null;
}

export function loadOsSettings(): OsSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      return {
        theme: 'light',
        deviceMode: 'auto',
        activeBookId: null,
        activeNotebookId: null,
        ...JSON.parse(raw),
      };
    }
  } catch {
    // ignore
  }
  return {
    theme: 'light',
    deviceMode: 'auto',
    activeBookId: null,
    activeNotebookId: null,
  };
}

export function saveOsSettings(partial: Partial<OsSettings>): OsSettings {
  const next = { ...loadOsSettings(), ...partial };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

const CLEAN_ZERO_RESET_KEY = 'lernos_clean_zero_reset_20261214';

export async function resetAllLernOsStorage(): Promise<void> {
  const db = await openDB();
  const allStores = [
    STORE_BOOKS,
    STORE_BOOK_FILES,
    STORE_BOOK_PAGES,
    STORE_BOOK_TEXT_INDEX,
    STORE_NOTEBOOKS,
    STORE_NOTEBOOK_PAGES,
    STORE_TIMETABLE,
    STORE_MAPPEN,
    STORE_SCANNED_DOCS,
    STORE_HOMEWORKS,
  ];
  const tx = db.transaction(allStores, 'readwrite');
  for (const storeName of allStores) {
    tx.objectStore(storeName).clear();
  }
  await txDone(tx);

  try {
    localStorage.removeItem(DISMISSED_SUGGESTIONS_KEY);
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
    localStorage.setItem(CLEAN_ZERO_RESET_KEY, '1');
    saveOsSettings({ activeBookId: null, activeNotebookId: null });
  } catch {
    // ignore
  }
}

export async function ensureCleanZeroStateMigration(): Promise<void> {
  try {
    if (localStorage.getItem(CLEAN_ZERO_RESET_KEY) === '1') {
      return;
    }
  } catch {
    return;
  }
  await resetAllLernOsStorage();
  try {
    localStorage.removeItem(TIMETABLE_PFA_SEEDED_KEY);
  } catch {
    // ignore
  }
}

export interface LernPaketBackup {
  format: 'lernos-backup-v1';
  appVersion: string;
  exportedAt: number;
  syncChannel: string;
  settings: OsSettings;
  timetable: ScheduleEntry[];
  mappen: OrdnerMappe[];
  notebooks: Notebook[];
  notebookPages: NotebookPage[];
  scannedDocs: ScannedDocRecord[];
  homeworks?: HomeworkItem[];
}

export async function exportLernPaketBackup(): Promise<LernPaketBackup> {
  const [timetable, mappen, notebooks, notebookPages, scannedDocs, homeworks] = await Promise.all([
    getTimetable(),
    getAllMappen(),
    getAllNotebooks(),
    getAllNotebookPages(),
    getAllScannedDocs(),
    getAllHomeworks(),
  ]);

  return {
    format: 'lernos-backup-v1',
    appVersion: '1.0.9',
    exportedAt: Date.now(),
    syncChannel: getSyncChannelCode(),
    settings: loadOsSettings(),
    timetable,
    mappen,
    notebooks,
    notebookPages,
    scannedDocs,
    homeworks,
  };
}

export interface BackupImportSummary {
  timetableCount: number;
  mappenCount: number;
  notebooksCount: number;
  pagesCount: number;
  docsCount: number;
  homeworksCount?: number;
}

export async function importLernPaketBackup(rawJson: string): Promise<BackupImportSummary> {
  const parsed = JSON.parse(rawJson) as Partial<LernPaketBackup>;
  if (!parsed || parsed.format !== 'lernos-backup-v1') {
    throw new Error('Ungültiges Backup-Format (erwartet .lernos-backup.json).');
  }

  const timetable = Array.isArray(parsed.timetable) ? parsed.timetable : [];
  const mappen = Array.isArray(parsed.mappen) ? parsed.mappen : [];
  const notebooks = Array.isArray(parsed.notebooks) ? parsed.notebooks : [];
  const notebookPages = Array.isArray(parsed.notebookPages) ? parsed.notebookPages : [];
  const scannedDocs = Array.isArray(parsed.scannedDocs) ? parsed.scannedDocs : [];
  const homeworks = Array.isArray(parsed.homeworks) ? parsed.homeworks : [];

  const db = await openDB();
  const tx = db.transaction(
    [
      STORE_TIMETABLE,
      STORE_MAPPEN,
      STORE_NOTEBOOKS,
      STORE_NOTEBOOK_PAGES,
      STORE_SCANNED_DOCS,
      STORE_HOMEWORKS,
    ],
    'readwrite'
  );

  if (timetable.length > 0) {
    const ttStore = tx.objectStore(STORE_TIMETABLE);
    ttStore.clear();
    for (const entry of timetable) {
      if (entry && entry.id && entry.subject) ttStore.put(entry);
    }
  }

  const mappenStore = tx.objectStore(STORE_MAPPEN);
  for (const m of mappen) {
    if (m && m.id && Array.isArray(m.notes)) mappenStore.put(m);
  }

  const nbStore = tx.objectStore(STORE_NOTEBOOKS);
  for (const nb of notebooks) {
    if (nb && nb.id && nb.name) nbStore.put(nb);
  }

  const npStore = tx.objectStore(STORE_NOTEBOOK_PAGES);
  for (const p of notebookPages) {
    if (p && p.id && p.notebookId) npStore.put(p);
  }

  const docStore = tx.objectStore(STORE_SCANNED_DOCS);
  for (const d of scannedDocs) {
    if (d && d.id && d.title) docStore.put(d);
  }

  const hwStore = tx.objectStore(STORE_HOMEWORKS);
  for (const hw of homeworks) {
    if (hw && hw.id && hw.title) hwStore.put(hw);
  }

  await txDone(tx);

  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
    if (typeof parsed.syncChannel === 'string' && parsed.syncChannel.trim()) {
      setSyncChannelCode(parsed.syncChannel);
    }
    if (parsed.settings && typeof parsed.settings === 'object') {
      saveOsSettings({
        theme: parsed.settings.theme === 'dark' ? 'dark' : 'light',
        deviceMode: parsed.settings.deviceMode || 'auto',
      });
    }
  } catch {
    // ignore localStorage errors
  }

  return {
    timetableCount: timetable.length,
    mappenCount: mappen.length,
    notebooksCount: notebooks.length,
    pagesCount: notebookPages.length,
    docsCount: scannedDocs.length,
    homeworksCount: homeworks.length,
  };
}

