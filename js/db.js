import { queuePush as cloudQueuePush, deleteRemote as cloudDeleteRemote } from './cloud.js';
// ============================================================================
// Travel Studio v3 — IndexedDB Offline Storage Vault (Update-Safe Contract)
// Author: Wan (SealBoss)
//
// PERMANENTLY LOCKED DATABASES & OBJECT STORES (never rename, delete, or recreate):
//   - Primary DB (`travel_studio_v3`): trips, attachments, weatherCache, appSettings
//   - Media DB   (`travel_studio_v3_media`): attachments (index: tripId)
//   - Route DB   (`travel_studio_v3_routes`): routeCache (OSRM road polylines)
// Using separate sibling DBs prevents version-upgrade blocking across open tabs.
// All future schema changes MUST be strictly additive (`!contains` checks only).
// ============================================================================

export const LOCKED_DB_CONTRACT = Object.freeze({
  mainDb: 'travel_studio_v3',
  mainStores: Object.freeze(['trips', 'attachments', 'weatherCache', 'appSettings']),
  mediaDb: 'travel_studio_v3_media',
  mediaStores: Object.freeze(['attachments']),
  routeDb: 'travel_studio_v3_routes',
  routeStores: Object.freeze(['routeCache'])
});

const DB_NAME = LOCKED_DB_CONTRACT.mainDb;
const ROUTE_DB_NAME = LOCKED_DB_CONTRACT.routeDb;
const ROUTE_DB_VERSION = 1;
const MEDIA_DB_NAME = LOCKED_DB_CONTRACT.mediaDb;
const MEDIA_DB_VERSION = 1;
const DB_OPEN_TIMEOUT_MS = 4000;
const IDB_RETRY_COOLDOWN_MS = 3000;
const FB_TRIPS_KEY = 'ts_v3_fb_trips';
const FB_DELETED_KEY = 'ts_v3_fb_deleted';
const FB_SETTINGS_KEY = 'ts_v3_fb_settings';

let dbPromise = null;
let routeDbPromise = null;
let mediaDbPromise = null;
let activeMainDb = null;
let activeRouteDb = null;
let activeMediaDb = null;
let mainIdbBlockedUntil = 0;
const memoryAttachments = new Map(); // Safe session fallback if IDB is restricted

function closeOpenDbs() {
  try {
    if (activeMainDb) activeMainDb.close();
  } catch {}
  try {
    if (activeRouteDb) activeRouteDb.close();
  } catch {}
  try {
    if (activeMediaDb) activeMediaDb.close();
  } catch {}
  activeMainDb = null;
  activeRouteDb = null;
  activeMediaDb = null;
  dbPromise = null;
  routeDbPromise = null;
  mediaDbPromise = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', closeOpenDbs);
}

function readLocalJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJson(key, val) {
  try {
    window.localStorage.setItem(key, JSON.stringify(val));
    return true;
  } catch {
    return false;
  }
}

function openDb() {
  if (Date.now() < mainIdbBlockedUntil) {
    return Promise.reject(new Error('IndexedDB temporarily unavailable'));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let settled = false;
    const finishOk = (db) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeMainDb = db;
      mainIdbBlockedUntil = 0;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {}
        activeMainDb = null;
        dbPromise = null;
      };
      db.onclose = () => {
        activeMainDb = null;
        dbPromise = null;
      };
      resolve(db);
    };
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeMainDb = null;
      dbPromise = null;
      mainIdbBlockedUntil = Date.now() + IDB_RETRY_COOLDOWN_MS;
      reject(err);
    };

    const timer = setTimeout(() => {
      finishErr(new Error('IndexedDB open timed out'));
    }, DB_OPEN_TIMEOUT_MS);

    // Open without forcing a higher schema version so existing v1/v2 tabs never block each other
    const req = window.indexedDB.open(DB_NAME);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains('trips')) {
        db.createObjectStore('trips', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('attachments')) {
        const store = db.createObjectStore('attachments', { keyPath: 'id' });
        store.createIndex('tripId', 'tripId', { unique: false });
      }
      if (!db.objectStoreNames.contains('weatherCache')) {
        db.createObjectStore('weatherCache', { keyPath: 'tripId' });
      }
      if (!db.objectStoreNames.contains('appSettings')) {
        db.createObjectStore('appSettings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => finishOk(req.result);
    req.onerror = () => finishErr(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => finishErr(new Error('IndexedDB open blocked by another tab'));
  });
  return dbPromise;
}

function openRouteDb() {
  if (routeDbPromise) return routeDbPromise;
  routeDbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let settled = false;
    const finishOk = (db) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeRouteDb = db;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {}
        activeRouteDb = null;
        routeDbPromise = null;
      };
      db.onclose = () => {
        activeRouteDb = null;
        routeDbPromise = null;
      };
      resolve(db);
    };
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeRouteDb = null;
      routeDbPromise = null;
      reject(err);
    };

    const timer = setTimeout(() => {
      finishErr(new Error('Route IndexedDB open timed out'));
    }, DB_OPEN_TIMEOUT_MS);

    const req = window.indexedDB.open(ROUTE_DB_NAME, ROUTE_DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains('routeCache')) {
        db.createObjectStore('routeCache', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => finishOk(req.result);
    req.onerror = () => finishErr(req.error || new Error('Route IndexedDB open failed'));
    req.onblocked = () => finishErr(new Error('Route IndexedDB open blocked'));
  });
  return routeDbPromise;
}

function openMediaDb() {
  if (mediaDbPromise) return mediaDbPromise;
  mediaDbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let settled = false;
    const finishOk = (db) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeMediaDb = db;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {}
        activeMediaDb = null;
        mediaDbPromise = null;
      };
      db.onclose = () => {
        activeMediaDb = null;
        mediaDbPromise = null;
      };
      resolve(db);
    };
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeMediaDb = null;
      mediaDbPromise = null;
      reject(err);
    };

    const timer = setTimeout(() => {
      finishErr(new Error('Media IndexedDB open timed out'));
    }, DB_OPEN_TIMEOUT_MS);

    const req = window.indexedDB.open(MEDIA_DB_NAME, MEDIA_DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains('attachments')) {
        const store = db.createObjectStore('attachments', { keyPath: 'id' });
        store.createIndex('tripId', 'tripId', { unique: false });
      }
    };
    req.onsuccess = () => finishOk(req.result);
    req.onerror = () => finishErr(req.error || new Error('Media IndexedDB open failed'));
    req.onblocked = () => finishErr(new Error('Media IndexedDB open blocked'));
  });
  return mediaDbPromise;
}

function runMediaTx(mode, operation) {
  return openMediaDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction('attachments', mode);
        const store = tx.objectStore('attachments');
        const req = operation(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

function runTx(storeName, mode, operation) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = operation(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

function runRouteTx(mode, operation) {
  return openRouteDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction('routeCache', mode);
        const store = tx.objectStore('routeCache');
        const req = operation(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

// --- Trips (IndexedDB primary, with safe localStorage merge & delete tombstones) ---
function readDeletedMap() {
  const m = readLocalJson(FB_DELETED_KEY, {});
  return m && typeof m === 'object' ? m : {};
}

function writeDeletedMap(map) {
  writeLocalJson(FB_DELETED_KEY, map || {});
}

function recordTripDeleted(id) {
  const key = String(id || '');
  if (!key) return;
  const map = readDeletedMap();
  map[key] = new Date().toISOString();
  writeDeletedMap(map);
}

function clearTripDeleted(id) {
  const key = String(id || '');
  if (!key) return;
  const map = readDeletedMap();
  if (map[key]) {
    delete map[key];
    writeDeletedMap(map);
  }
}

function tripTimestamp(trip) {
  const raw = (trip && (trip.updatedAt || trip.createdAt)) || '';
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

export function hasDeletedTripHistory() {
  const map = readDeletedMap();
  return Boolean(map && Object.keys(map).length > 0);
}

/**
 * Quietly request persistent storage on supported browsers/PWAs (iOS Safari 17+,
 * Chrome, Edge) so OS storage pressure is less likely to evict local trips/media.
 */
export async function requestPersistentStorage() {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.persist !== 'function') {
      return { supported: false, persisted: false };
    }
    if (typeof navigator.storage.persisted === 'function') {
      const already = await navigator.storage.persisted().catch(() => false);
      if (already) return { supported: true, persisted: true };
    }
    const granted = await navigator.storage.persist().catch(() => false);
    return { supported: true, persisted: Boolean(granted) };
  } catch {
    return { supported: false, persisted: false };
  }
}

export async function readTripsWithStorageStatus() {
  const deletedMap = readDeletedMap();
  const fb = readLocalJson(FB_TRIPS_KEY, {});
  const fbTrips = fb && typeof fb === 'object' ? Object.values(fb) : [];

  let idbTrips = [];
  let idbOk = false;
  let idbError = null;
  try {
    const list = await runTx('trips', 'readonly', (s) => s.getAll());
    if (Array.isArray(list)) {
      idbTrips = list;
      idbOk = true;
    }
  } catch (err) {
    idbError = err || new Error('IndexedDB read failed');
  }

  const merged = new Map();
  const staleIdbIdsToDelete = [];

  const consider = (rec, fromIdb) => {
    if (!rec || rec.id == null || String(rec.id).trim() === '') return;
    const key = String(rec.id);
    const delIso = deletedMap[key];
    if (delIso) {
      const delTs = Date.parse(delIso) || 0;
      const recTs = tripTimestamp(rec);
      if (recTs <= delTs) {
        if (fromIdb) staleIdbIdsToDelete.push(rec.id);
        return;
      }
      clearTripDeleted(key);
    }
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, rec);
    } else if (tripTimestamp(rec) > tripTimestamp(existing)) {
      merged.set(key, rec);
    }
  };

  idbTrips.forEach((r) => consider(r, true));
  fbTrips.forEach((r) => consider(r, false));

  // Lazily purge any tombstoned records left behind in IDB when IDB was offline during delete
  if (idbOk && staleIdbIdsToDelete.length) {
    for (const staleId of staleIdbIdsToDelete) {
      runTx('trips', 'readwrite', (s) => s.delete(staleId)).catch(() => {});
    }
  }

  return {
    trips: Array.from(merged.values()),
    idbOk,
    idbError
  };
}

export async function getAllTrips() {
  const res = await readTripsWithStorageStatus();
  return res.trips;
}

export async function getTrip(id) {
  const key = String(id || '');
  if (!key) return null;
  const deletedMap = readDeletedMap();
  const delTs = deletedMap[key] ? (Date.parse(deletedMap[key]) || 0) : 0;

  let idbRec = null;
  try {
    idbRec = await runTx('trips', 'readonly', (s) => s.get(key));
  } catch {}
  const fb = readLocalJson(FB_TRIPS_KEY, {});
  const fbRec = (fb && fb[key]) || null;

  const candidates = [idbRec, fbRec].filter((r) => {
    if (!r) return false;
    if (delTs && tripTimestamp(r) <= delTs) return false;
    return true;
  });
  if (!candidates.length) return null;
  candidates.sort((a, b) => tripTimestamp(b) - tripTimestamp(a));
  return candidates[0];
}

export async function saveTrip(trip) {
  if (!trip || trip.id == null || String(trip.id).trim() === '') {
    throw new Error('Invalid trip id');
  }
  trip.id = String(trip.id);
  clearTripDeleted(trip.id);

  let idbOk = false;
  try {
    await runTx('trips', 'readwrite', (s) => s.put(trip));
    idbOk = true;
  } catch {}

  if (idbOk) {
    // Keep localStorage lean: prune any stale fallback copy for this trip when IndexedDB succeeds
    try {
      const raw = window.localStorage.getItem(FB_TRIPS_KEY);
      if (raw) {
        const fb = JSON.parse(raw);
        if (fb && typeof fb === 'object' && Object.prototype.hasOwnProperty.call(fb, trip.id)) {
          delete fb[trip.id];
          if (Object.keys(fb).length === 0) {
            window.localStorage.removeItem(FB_TRIPS_KEY);
          } else {
            writeLocalJson(FB_TRIPS_KEY, fb);
          }
        }
      }
    } catch {}
    cloudQueuePush(trip);
    return;
  }

  // IndexedDB unavailable: fall back to localStorage mirror
  const fb = readLocalJson(FB_TRIPS_KEY, {});
  fb[trip.id] = trip;
  const fbOk = writeLocalJson(FB_TRIPS_KEY, fb);
  if (!fbOk) {
    throw new Error('Failed to persist trip');
  }
  cloudQueuePush(trip);
}

export async function deleteTrip(id) {
  const key = String(id || '');
  if (!key) return;
  recordTripDeleted(key);
  cloudDeleteRemote(key);
  try {
    await runTx('trips', 'readwrite', (s) => s.delete(key));
    await runTx('weatherCache', 'readwrite', (s) => s.delete(key)).catch(() => {});
  } catch {}
  const attIds = await getAttachmentIdsByTrip(key).catch(() => []);
  for (const attId of attIds) {
    await deleteAttachment(attId).catch(() => {});
  }
  const fb = readLocalJson(FB_TRIPS_KEY, {});
  if (fb && fb[key]) {
    delete fb[key];
    writeLocalJson(FB_TRIPS_KEY, fb);
  }
}

// --- Attachments (Dedicated `travel_studio_v3_media` DB + Legacy Read + Session-Only Memory Fallback) ---
// Safari/WebKit safety: NEVER use IDBIndex.getAll() on Blob stores (triggers WebContent IPC/RAM crashes)
// and NEVER pin persisted IndexedDB Blobs permanently in JS RAM.
export async function getAttachment(id) {
  if (!id) return null;
  if (memoryAttachments.has(id)) return memoryAttachments.get(id);
  try {
    const rec = await runMediaTx('readonly', (s) => s.get(id));
    if (rec) return rec;
  } catch {}
  try {
    const mainDb = await openDb();
    if (mainDb.objectStoreNames.contains('attachments')) {
      const legacy = await runTx('attachments', 'readonly', (s) => s.get(id));
      if (legacy) return legacy;
    }
  } catch {}
  return null;
}

export async function getAttachmentIdsByTrip(tripId) {
  const ids = new Set();
  if (!tripId) return [];

  // 1. Dedicated Phase 4 media DB (keys only — zero Blob IPC overhead)
  try {
    const mediaKeys = await openMediaDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction('attachments', 'readonly');
          const idx = tx.objectStore('attachments').index('tripId');
          const req = idx.getAllKeys(tripId);
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => reject(req.error);
        })
    );
    mediaKeys.forEach((k) => {
      if (k) ids.add(String(k));
    });
  } catch {}

  // 2. Main `travel_studio_v3` attachments store fallback (keys only)
  try {
    const mainDb = await openDb();
    if (mainDb.objectStoreNames.contains('attachments')) {
      const legacyKeys = await new Promise((resolve, reject) => {
        const tx = mainDb.transaction('attachments', 'readonly');
        const idx = tx.objectStore('attachments').index('tripId');
        const req = idx.getAllKeys(tripId);
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      legacyKeys.forEach((k) => {
        if (k) ids.add(String(k));
      });
    }
  } catch {}

  // 3. Session memory fallback (only populated if IndexedDB writes failed)
  memoryAttachments.forEach((rec) => {
    if (rec && rec.id && rec.tripId === tripId) {
      ids.add(String(rec.id));
    }
  });

  return Array.from(ids);
}

export async function getAttachmentsByTrip(tripId) {
  // Sequential key-first read so Safari WebKit never deserializes a bulk Blob array in one IPC call
  const ids = await getAttachmentIdsByTrip(tripId);
  const out = [];
  for (const id of ids) {
    const rec = await getAttachment(id).catch(() => null);
    if (rec) out.push(rec);
  }
  return out;
}

export async function saveAttachment(record) {
  if (!record || !record.id) throw new Error('Invalid attachment record');
  try {
    await runMediaTx('readwrite', (s) => s.put(record));
    memoryAttachments.delete(record.id);
    return record.id;
  } catch (err) {
    // Fallback to main DB if available; only hold in session RAM if both IndexedDB stores fail
    try {
      const mainDb = await openDb();
      if (mainDb.objectStoreNames.contains('attachments')) {
        await runTx('attachments', 'readwrite', (s) => s.put(record));
        memoryAttachments.delete(record.id);
        return record.id;
      }
    } catch {
      console.warn('[Travel Studio v3] IndexedDB media save fallback to session memory:', err);
    }
    memoryAttachments.set(record.id, record);
  }
  return record.id;
}

export async function verifyAttachment(id) {
  if (!id) return false;
  const rec = await getAttachment(id).catch(() => null);
  return Boolean(rec && rec.blob instanceof Blob && rec.blob.size > 0);
}

/**
 * Atomic-safe write for Full Backup restores: persists the attachment into IndexedDB
 * and verifies it can be read back as a valid non-empty Blob before returning.
 */
export async function saveAndVerifyAttachment(record) {
  if (!record || !record.id || !(record.blob instanceof Blob)) {
    throw new Error('Invalid attachment record');
  }
  let persisted = false;
  try {
    await runMediaTx('readwrite', (s) => s.put(record));
    memoryAttachments.delete(record.id);
    persisted = true;
  } catch {
    const mainDb = await openDb();
    if (mainDb.objectStoreNames.contains('attachments')) {
      await runTx('attachments', 'readwrite', (s) => s.put(record));
      memoryAttachments.delete(record.id);
      persisted = true;
    }
  }
  if (!persisted) {
    throw new Error(`Could not persist attachment ${record.id}`);
  }
  const verified = await verifyAttachment(record.id);
  if (!verified) {
    throw new Error(`Attachment verification failed for ${record.id}`);
  }
  return record.id;
}

export async function deleteAttachment(id) {
  if (!id) return;
  memoryAttachments.delete(id);
  await runMediaTx('readwrite', (s) => s.delete(id)).catch(() => {});
  try {
    const mainDb = await openDb();
    if (mainDb.objectStoreNames.contains('attachments')) {
      await runTx('attachments', 'readwrite', (s) => s.delete(id)).catch(() => {});
    }
  } catch {}
}

export async function purgeOrphanAttachments(tripId, referencedIdsSet) {
  const allIds = await getAttachmentIdsByTrip(tripId).catch(() => []);
  let removed = 0;
  for (const attId of allIds) {
    if (attId && !referencedIdsSet.has(attId)) {
      await deleteAttachment(attId).catch(() => {});
      removed += 1;
    }
  }
  return removed;
}

// --- Weather Cache ---
export async function getWeatherCache(tripId) {
  return runTx('weatherCache', 'readonly', (s) => s.get(tripId));
}

export async function saveWeatherCache(tripId, payload) {
  return runTx('weatherCache', 'readwrite', (s) => s.put({ tripId, ...payload }));
}

// --- App Settings (theme, lang, shelfSort, Gemini AI key + spend ledger) ---
export async function getSetting(key, fallback = null) {
  try {
    const rec = await runTx('appSettings', 'readonly', (s) => s.get(key));
    if (rec && rec.value !== undefined) return rec.value;
  } catch {}
  const fb = readLocalJson(FB_SETTINGS_KEY, {});
  return fb && fb[key] !== undefined ? fb[key] : fallback;
}

export async function saveSetting(key, value) {
  try {
    await runTx('appSettings', 'readwrite', (s) => s.put({ key, value }));
  } catch {}
  const fb = readLocalJson(FB_SETTINGS_KEY, {});
  fb[key] = value;
  writeLocalJson(FB_SETTINGS_KEY, fb);
}

// --- Road Route Cache (OSRM GeoJSON polylines keyed by rounded start/end coords) ---
export async function getRouteCache(key) {
  return runRouteTx('readonly', (s) => s.get(key));
}

export async function getAllRouteCache() {
  const list = await runRouteTx('readonly', (s) => s.getAll());
  return Array.isArray(list) ? list : [];
}

export async function saveRouteCache(key, coordinates) {
  return runRouteTx('readwrite', (s) =>
    s.put({
      key,
      coordinates,
      updatedAt: new Date().toISOString()
    })
  );
}
