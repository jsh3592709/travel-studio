// ============================================================================
// Travel Studio v3 — Dual Backup, Atomic Restore & Mobile Share Delivery
// Author: Wan (SealBoss)
// Supports Plan Only (.json) & Full Backup (.tsbackup.json) with:
//   - Duplicate-ID detection (Update Existing Trip vs. Import as New Copy)
//   - Atomic media-first staging & IndexedDB verification on Full Backup updates
//   - Full local IndexedDB media preservation on Plan-Only updates (including
//     per-segment station photos and alternate transit plans Plan A/B/C)
//   - Mobile-only Web Share API (1-tap WhatsApp/Files) + fast desktop download
// ============================================================================

import * as db from './db.js';
import { deepClone, normalizeTrip, SCHEMA_VERSION, syncActivePlanToTransit } from './schema.js';
import { collectTripReferencedAttachmentIds, hydrateTripMedia, revokeTripMediaUrls } from './media.js';
import { addOrReplaceTrip, appState, markTripExported } from './state.js';

export const LARGE_BACKUP_ADVISORY_BYTES = 40 * 1024 * 1024; // 40 MB

function measureTextBytes(text) {
  const str = String(text || '');
  if (typeof Blob === 'function') {
    return new Blob([str]).size;
  }
  if (typeof TextEncoder === 'function') {
    return new TextEncoder().encode(str).byteLength;
  }
  return str.length;
}

export function getBackupSizeAdvisory(byteLength) {
  const bytes = Number(byteLength || 0);
  if (!Number.isFinite(bytes) || bytes <= LARGE_BACKUP_ADVISORY_BYTES) {
    return { isLarge: false, bytes: Math.max(0, Number.isFinite(bytes) ? bytes : 0), sizeMb: 0 };
  }
  const sizeMb = Math.round((bytes / (1024 * 1024)) * 10) / 10;
  return { isLarge: true, bytes, sizeMb };
}

function isMobileTouchDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1) return true;
  return false;
}

function triggerBlobDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Deliver an exported JSON/TSBackup file:
 * - On mobile/touch devices (iOS/Android), uses Web Share API with File support
 *   for 1-tap WhatsApp / AirDrop / Files sharing, falling back to Blob download.
 * - On desktop macOS/Windows, uses instant direct Blob file download.
 */
async function deliverExportFile(filename, jsonObj, { shareTitle = filename, onPrepared = null } = {}) {
  const jsonText = JSON.stringify(jsonObj, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const sizeBytes = blob.size;

  if (typeof onPrepared === 'function') {
    try {
      onPrepared(sizeBytes);
    } catch {}
  }

  // Native Capacitor Android APK bridge (Filesystem CACHE + native Share Sheet -> WhatsApp/Files)
  if (
    typeof window !== 'undefined' &&
    window.__TravelStudioNative &&
    typeof window.__TravelStudioNative.shareFile === 'function'
  ) {
    const nativeRes = await window.__TravelStudioNative.shareFile({
      filename,
      content: jsonText,
      mimeType: 'application/json',
      shareTitle
    });
    return { ...(nativeRes || { ok: true, cancelled: false, method: 'share' }), sizeBytes };
  }

  if (
    isMobileTouchDevice() &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof File === 'function'
  ) {
    try {
      const file = new File([blob], filename, { type: 'application/json' });
      const canShareFiles =
        typeof navigator.canShare === 'function'
          ? navigator.canShare({ files: [file] })
          : false;
      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: shareTitle
        });
        return { ok: true, cancelled: false, method: 'share', sizeBytes };
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: false, cancelled: true, method: 'share', sizeBytes };
      }
      // Fall through cleanly to standard Blob download if share failed
    }
  }

  triggerBlobDownload(filename, blob);
  return { ok: true, cancelled: false, method: 'download', sizeBytes };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function base64ToBlob(dataUrl, fallbackMime = 'application/octet-stream') {
  try {
    const res = await fetch(dataUrl);
    const b = await res.blob();
    if (fallbackMime && b.type !== fallbackMime) {
      return new Blob([b], { type: fallbackMime });
    }
    return b;
  } catch {
    const parts = String(dataUrl || '').split(',');
    const meta = parts[0] || '';
    const b64 = parts[1] || '';
    const mimeMatch = meta.match(/data:([^;]+);base64/i);
    const mime = (mimeMatch && mimeMatch[1]) || fallbackMime;
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }
}

function remapTripAttachmentIds(trip, idMap) {
  if (!trip || !idMap || !idMap.size) return;
  const remapList = (list) => {
    if (!Array.isArray(list)) return;
    list.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      if (item.attachmentId && idMap.has(item.attachmentId)) {
        const next = idMap.get(item.attachmentId);
        if (item.id === item.attachmentId) item.id = next;
        item.attachmentId = next;
      } else if (item.id && idMap.has(item.id)) {
        item.id = idMap.get(item.id);
      }
    });
  };
  const scan = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    remapList(obj.attachments);
    remapList(obj.qrCodes);
    remapList(obj.photos);
    remapList(obj.routeImages);
    if (obj.boardingStation && obj.boardingStation.photoAttachmentId && idMap.has(obj.boardingStation.photoAttachmentId)) {
      obj.boardingStation.photoAttachmentId = idMap.get(obj.boardingStation.photoAttachmentId);
    }
    if (obj.alightingStation && obj.alightingStation.photoAttachmentId && idMap.has(obj.alightingStation.photoAttachmentId)) {
      obj.alightingStation.photoAttachmentId = idMap.get(obj.alightingStation.photoAttachmentId);
    }
    if (Array.isArray(obj.segments)) {
      obj.segments.forEach((seg) => {
        if (!seg || typeof seg !== 'object') return;
        if (seg.boardingStation && seg.boardingStation.photoAttachmentId && idMap.has(seg.boardingStation.photoAttachmentId)) {
          seg.boardingStation.photoAttachmentId = idMap.get(seg.boardingStation.photoAttachmentId);
        }
        if (seg.alightingStation && seg.alightingStation.photoAttachmentId && idMap.has(seg.alightingStation.photoAttachmentId)) {
          seg.alightingStation.photoAttachmentId = idMap.get(seg.alightingStation.photoAttachmentId);
        }
      });
    }
    if (Array.isArray(obj.plans)) {
      obj.plans.forEach(scan);
    }
  };
  scan(trip);
  scan(trip.hotel);
  scan(trip.flights);
  (trip.passes || []).forEach(scan);
  (trip.unassignedPlaces || []).forEach(scan);
  (trip.days || []).forEach((d) => {
    (d.stops || []).forEach(scan);
    (d.transitConnectors || []).forEach(scan);
  });
}

// --- Plan-Only Update: Preserve Existing Local Media References ---
function mergeMediaArray(incomingList, existingList, { isPhotos = false } = {}) {
  const inc = Array.isArray(incomingList) ? deepClone(incomingList) : [];
  const ext = Array.isArray(existingList) ? existingList : [];
  if (!ext.length) return inc;

  const seen = new Set();
  inc.forEach((item) => {
    const key = item && (item.attachmentId || item.id);
    if (key) seen.add(String(key));
  });

  ext.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const key = item.attachmentId || item.id;
    if (!key) return;
    const sKey = String(key);
    if (!seen.has(sKey)) {
      seen.add(sKey);
      const cloned = deepClone(item);
      if (isPhotos && inc.some((p) => p && p.isCover)) {
        cloned.isCover = false;
      }
      inc.push(cloned);
    }
  });

  if (isPhotos && inc.length && !inc.some((p) => p && p.isCover)) {
    inc[0].isCover = true;
  }
  return inc;
}

function preserveStationPhoto(incStation, extStation) {
  if (!incStation || !extStation) return;
  if (!incStation.photoAttachmentId && extStation.photoAttachmentId) {
    incStation.photoAttachmentId = extStation.photoAttachmentId;
    if (!incStation.photoCrop && extStation.photoCrop) {
      incStation.photoCrop = deepClone(extStation.photoCrop);
    }
  }
}

function stationFingerprint(st) {
  if (!st || typeof st !== 'object') return '';
  return `${String(st.nativeName || '').trim()}|${String(st.name || '').trim()}|${String(st.nameEn || '').trim()}`.toLowerCase();
}

function preserveSegmentListMedia(incSegments, extSegments) {
  if (!Array.isArray(incSegments) || !Array.isArray(extSegments) || !extSegments.length) return;
  const extById = new Map();
  extSegments.forEach((seg) => {
    if (seg && seg.id) extById.set(String(seg.id), seg);
  });

  incSegments.forEach((seg, idx) => {
    if (!seg || typeof seg !== 'object') return;
    let match = (seg.id && extById.get(String(seg.id))) || null;
    if (!match) {
      const candidate = extSegments[idx];
      if (candidate && candidate.mode === seg.mode) {
        match = candidate;
      }
    }
    if (!match) {
      const bFp = stationFingerprint(seg.boardingStation);
      const aFp = stationFingerprint(seg.alightingStation);
      match = extSegments.find((cand) => {
        if (!cand || cand.mode !== seg.mode) return false;
        const cb = stationFingerprint(cand.boardingStation);
        const ca = stationFingerprint(cand.alightingStation);
        return (bFp && bFp === cb) || (aFp && aFp === ca);
      }) || null;
    }
    if (!match) return;
    preserveStationPhoto(seg.boardingStation, match.boardingStation);
    preserveStationPhoto(seg.alightingStation, match.alightingStation);
  });
}

function preserveTransitLikeMedia(incObj, extObj) {
  if (!incObj || !extObj) return;
  incObj.routeImages = mergeMediaArray(incObj.routeImages, extObj.routeImages);
  incObj.attachments = mergeMediaArray(incObj.attachments, extObj.attachments);
  preserveStationPhoto(incObj.boardingStation, extObj.boardingStation);
  preserveStationPhoto(incObj.alightingStation, extObj.alightingStation);
  preserveSegmentListMedia(incObj.segments, extObj.segments);
}

function preserveTransitConnectorMedia(incTc, extTc) {
  if (!incTc || !extTc) return;
  const incHasPlans = Array.isArray(incTc.plans) && incTc.plans.length >= 2;
  const extHasPlans = Array.isArray(extTc.plans) && extTc.plans.length >= 2;

  if (incHasPlans) {
    const extPlans = extHasPlans ? extTc.plans : [extTc];
    const extById = new Map();
    extPlans.forEach((p) => {
      if (p && p.id) extById.set(String(p.id), p);
    });
    incTc.plans.forEach((incPlan, idx) => {
      const extPlan = (incPlan && incPlan.id && extById.get(String(incPlan.id))) || extPlans[idx] || null;
      if (extPlan) {
        preserveTransitLikeMedia(incPlan, extPlan);
      }
    });
    syncActivePlanToTransit(incTc);
  } else {
    const extSource = extHasPlans
      ? (extTc.plans[Math.max(0, Math.min(extTc.plans.length - 1, Number(extTc.activePlanIndex || 0)))] || extTc)
      : extTc;
    preserveTransitLikeMedia(incTc, extSource);
  }
}

function preserveStopHolderMedia(incObj, extObj) {
  if (!incObj || !extObj) return;
  incObj.attachments = mergeMediaArray(incObj.attachments, extObj.attachments);
  incObj.qrCodes = mergeMediaArray(incObj.qrCodes, extObj.qrCodes);
  incObj.photos = mergeMediaArray(incObj.photos, extObj.photos, { isPhotos: true });
}

/**
 * Preserve all locally attached media references from `existingTrip` onto `incomingTrip`
 * during a Plan-Only (.json) update so updating itinerary text/times never wipes local
 * photos, QR codes, PDFs, transit route images, per-segment station photos, or
 * alternate transit plans (Plan A/B/C).
 */
export function mergePreservedLocalMedia(incomingTrip, existingTrip) {
  if (!incomingTrip || !existingTrip) return incomingTrip;

  // Trip-level attachments, hotel, flights, passes
  incomingTrip.attachments = mergeMediaArray(incomingTrip.attachments, existingTrip.attachments);
  preserveStopHolderMedia(incomingTrip.hotel, existingTrip.hotel);
  if (incomingTrip.flights && existingTrip.flights) {
    incomingTrip.flights.attachments = mergeMediaArray(incomingTrip.flights.attachments, existingTrip.flights.attachments);
    incomingTrip.flights.qrCodes = mergeMediaArray(incomingTrip.flights.qrCodes, existingTrip.flights.qrCodes);
  }
  if (Array.isArray(incomingTrip.passes) && Array.isArray(existingTrip.passes)) {
    const extPassById = new Map();
    existingTrip.passes.forEach((p) => {
      if (p && p.id) extPassById.set(String(p.id), p);
    });
    incomingTrip.passes.forEach((p, idx) => {
      const match = (p && p.id && extPassById.get(String(p.id))) || existingTrip.passes[idx] || null;
      if (match) {
        p.attachments = mergeMediaArray(p.attachments, match.attachments);
        p.qrCodes = mergeMediaArray(p.qrCodes, match.qrCodes);
      }
    });
  }

  // Index existing stops across all days & unassignedPlaces by stop.id (and unique placeId fallback)
  const extStopById = new Map();
  const extStopByPlaceId = new Map();
  const registerStop = (st) => {
    if (!st || typeof st !== 'object') return;
    if (st.id) extStopById.set(String(st.id), st);
    if (st.placeId && !extStopByPlaceId.has(String(st.placeId))) {
      extStopByPlaceId.set(String(st.placeId), st);
    }
  };
  (existingTrip.days || []).forEach((d) => (d.stops || []).forEach(registerStop));
  (existingTrip.unassignedPlaces || []).forEach(registerStop);

  const applyStopPreserve = (st) => {
    if (!st || typeof st !== 'object') return;
    const match =
      (st.id && extStopById.get(String(st.id))) ||
      (st.placeId && extStopByPlaceId.get(String(st.placeId))) ||
      null;
    if (match) preserveStopHolderMedia(st, match);
  };
  (incomingTrip.days || []).forEach((d) => (d.stops || []).forEach(applyStopPreserve));
  (incomingTrip.unassignedPlaces || []).forEach(applyStopPreserve);

  // Index existing transit connectors by dayId+edge and global edge fallback
  const extTcByDayEdge = new Map();
  const extTcByEdge = new Map();
  (existingTrip.days || []).forEach((d) => {
    const dId = String(d.id || '');
    (d.transitConnectors || []).forEach((tc) => {
      if (!tc) return;
      const edge = `${tc.fromId || ''}::${tc.toId || ''}`;
      extTcByDayEdge.set(`${dId}::${edge}`, tc);
      if (!extTcByEdge.has(edge)) extTcByEdge.set(edge, tc);
    });
  });

  (incomingTrip.days || []).forEach((d) => {
    const dId = String(d.id || '');
    (d.transitConnectors || []).forEach((tc) => {
      if (!tc) return;
      const edge = `${tc.fromId || ''}::${tc.toId || ''}`;
      const match = extTcByDayEdge.get(`${dId}::${edge}`) || extTcByEdge.get(edge) || null;
      if (match) preserveTransitConnectorMedia(tc, match);
    });
  });

  return incomingTrip;
}

export async function exportPlanOnly(trip) {
  if (!trip) return { ok: false, cancelled: false, method: 'none' };
  const now = new Date().toISOString();
  const cleanTrip = deepClone(trip);
  cleanTrip.dirtySinceExport = false;
  cleanTrip.lastExportedAt = now;

  const envelope = {
    format: 'travel-studio-plan-v3',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now,
    trip: cleanTrip
  };

  const fname = `${trip.slug || 'trip'}-plan-${now.slice(0, 10)}.json`;
  const delivery = await deliverExportFile(fname, envelope, { shareTitle: fname });
  if (delivery.ok && !delivery.cancelled) {
    await markTripExported(trip.id);
  }
  return delivery;
}

export async function exportFullBackup(trip, { onLargeBackup = null } = {}) {
  if (!trip) return { ok: false, cancelled: false, method: 'none', sizeBytes: 0, largeBackupAdvisory: getBackupSizeAdvisory(0) };
  const now = new Date().toISOString();
  const cleanTrip = deepClone(trip);
  cleanTrip.dirtySinceExport = false;
  cleanTrip.lastExportedAt = now;

  // Safari-safe sequential, referenced-ID-only Blob export (never runs bulk IDBIndex.getAll on Blobs)
  const referencedIds = collectTripReferencedAttachmentIds(cleanTrip);
  const serializedAttachments = [];
  const seenIds = new Set();

  for (const refId of referencedIds) {
    if (!refId || seenIds.has(refId)) continue;
    const att = await db.getAttachment(refId).catch(() => null);
    if (!att) continue;
    seenIds.add(refId);
    const rec = { ...att, tripId: trip.id };
    if (rec.blob instanceof Blob) {
      rec.dataUrl = await blobToBase64(rec.blob);
      delete rec.blob;
    }
    serializedAttachments.push(rec);
  }

  const weatherCache = appState.weatherCache[trip.id] || (await db.getWeatherCache(trip.id).catch(() => null));

  const envelope = {
    format: 'travel-studio-full-backup-v3',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now,
    trip: cleanTrip,
    attachments: serializedAttachments,
    weatherCache: weatherCache || null
  };

  const fname = `${trip.slug || 'trip'}-full-backup-${now.slice(0, 10)}.tsbackup.json`;
  const delivery = await deliverExportFile(fname, envelope, {
    shareTitle: fname,
    onPrepared: (byteLength) => {
      const advisory = getBackupSizeAdvisory(byteLength);
      if (advisory.isLarge && typeof onLargeBackup === 'function') {
        onLargeBackup(advisory);
      }
    }
  });
  const largeBackupAdvisory = getBackupSizeAdvisory(delivery.sizeBytes);
  if (delivery.ok && !delivery.cancelled) {
    await markTripExported(trip.id);
  }
  return { ...delivery, largeBackupAdvisory };
}

/**
 * Parse and inspect an imported .json or .tsbackup.json text before committing,
 * detecting whether a trip with the same ID already exists locally.
 */
export function inspectBackupText(jsonText, { fileSizeBytes = null } = {}) {
  const rawStr = String(jsonText || '');
  const parsed = JSON.parse(rawStr);
  let rawTrip = null;
  let bundledAttachments = [];
  let bundledWeather = null;
  let kind = 'plan';
  let format = 'raw-trip';
  let exportedAt = (parsed && parsed.exportedAt) || null;

  if (
    parsed &&
    (parsed.format === 'travel-studio-full-backup-v3' || parsed.format === 'travel-studio-full-backup-v2') &&
    parsed.trip
  ) {
    rawTrip = parsed.trip;
    bundledAttachments = Array.isArray(parsed.attachments) ? parsed.attachments : [];
    bundledWeather = parsed.weatherCache || null;
    kind = 'full';
    format = parsed.format;
  } else if (
    parsed &&
    (parsed.format === 'travel-studio-plan-v3' || parsed.format === 'travel-studio-plan-v2') &&
    parsed.trip
  ) {
    rawTrip = parsed.trip;
    kind = 'plan';
    format = parsed.format;
  } else if (parsed && (Array.isArray(parsed.days) || (parsed.state && Array.isArray(parsed.state.days)))) {
    rawTrip = parsed;
    kind = 'plan';
    format = 'raw-trip';
  } else {
    throw new Error('Unrecognized backup format');
  }

  const targetTripId = String(rawTrip.id || rawTrip.slug || '').trim();
  const existingTrip = targetTripId
    ? appState.trips.find((t) => String(t.id) === targetTripId) || null
    : null;
  const sizeBytes =
    typeof fileSizeBytes === 'number' && Number.isFinite(fileSizeBytes) && fileSizeBytes > 0
      ? fileSizeBytes
      : measureTextBytes(rawStr);
  const largeBackupAdvisory =
    kind === 'full'
      ? getBackupSizeAdvisory(sizeBytes)
      : { isLarge: false, bytes: sizeBytes, sizeMb: 0 };

  return {
    kind,
    format,
    exportedAt,
    rawTrip,
    bundledAttachments,
    bundledWeather,
    targetTripId,
    existingTrip,
    sizeBytes,
    largeBackupAdvisory
  };
}

/**
 * Commit an inspected backup cleanly according to `mode`:
 * - 'new': fresh import (no duplicate ID locally); keeps the incoming trip ID.
 * - 'update': replaces the existing local trip with the same ID:
 *     * Full Backup (.tsbackup.json): decodes, writes & verifies every incoming blob
 *       into IndexedDB under collision-safe IDs BEFORE replacing the trip record so an
 *       interrupted import can never wipe prior data or media.
 *     * Plan Only (.json): preserves all existing local IndexedDB media & metadata
 *       (stops, hotel, flights, passes, transit screenshots/PDFs, per-segment station
 *       photos, and alternate transit plans Plan A/B/C).
 * - 'copy': imports alongside the existing trip with a new trip ID and remapped media IDs.
 */
export async function commitImportedBackup(inspection, { mode = 'auto' } = {}) {
  if (!inspection || !inspection.rawTrip) {
    throw new Error('Invalid backup inspection');
  }
  const { kind, bundledAttachments, bundledWeather, existingTrip } = inspection;
  const resolvedMode =
    mode === 'update' && existingTrip
      ? 'update'
      : mode === 'copy'
        ? 'copy'
        : existingTrip
          ? 'copy'
          : 'new';

  const workingTrip = deepClone(inspection.rawTrip);
  const isCopy = resolvedMode === 'copy';
  const isUpdate = resolvedMode === 'update' && Boolean(existingTrip);
  const nowIso = new Date().toISOString();

  // Compute the final normalized trip object up front (before touching IDB trip store)
  const preparedTrip = normalizeTrip(workingTrip, {
    forceNewId: isCopy,
    createdAt: isUpdate && existingTrip.createdAt ? existingTrip.createdAt : workingTrip.createdAt,
    updatedAt: nowIso,
    dirtySinceExport: false,
    lastExportedAt: nowIso
  });
  if (isUpdate && existingTrip && existingTrip.id) {
    preparedTrip.id = String(existingTrip.id);
  }

  // --- Full Backup (.tsbackup.json): Atomic Media-First Write & Verification ---
  if (kind === 'full' && bundledAttachments.length > 0) {
    // 1. Decode every incoming attachment into a valid Blob in memory first
    const decoded = [];
    const suffix = `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 5)}`;
    const idMap = new Map();

    for (let idx = 0; idx < bundledAttachments.length; idx++) {
      const att = bundledAttachments[idx];
      if (!att || !att.id) continue;
      let blob = att.blob instanceof Blob ? att.blob : null;
      if (!blob && att.dataUrl) {
        blob = await base64ToBlob(att.dataUrl, att.mimeType || 'application/octet-stream');
      }
      if (!(blob instanceof Blob) || blob.size === 0) {
        throw new Error(`Backup media decode failed for ${att.id}`);
      }
      // On both Update and Copy, stage under collision-safe IDs so an interrupted write
      // never overwrites or corrupts any existing local IndexedDB attachment.
      const finalAttId = isCopy || isUpdate ? `${att.id}-imp-${suffix}-${idx}` : String(att.id);
      if (finalAttId !== att.id) {
        idMap.set(att.id, finalAttId);
      }
      const rec = { ...att, id: finalAttId, tripId: preparedTrip.id, blob };
      delete rec.dataUrl;
      decoded.push(rec);
    }

    if (idMap.size) {
      remapTripAttachmentIds(preparedTrip, idMap);
    }

    // 2. Write & verify EVERY staged attachment in IndexedDB BEFORE replacing the trip record
    const stagedWrittenIds = [];
    try {
      for (const rec of decoded) {
        await db.saveAndVerifyAttachment(rec);
        stagedWrittenIds.push(rec.id);
      }
    } catch (err) {
      // Roll back only newly staged blobs; prior trip record & prior blobs remain 100% intact
      for (const stagedId of stagedWrittenIds) {
        await db.deleteAttachment(stagedId).catch(() => {});
      }
      throw err;
    }

    // 3. All incoming blobs verified in IndexedDB — now safely commit the trip record
    const savedTrip = await addOrReplaceTrip(preparedTrip, {
      forceNewId: false,
      createdAt: preparedTrip.createdAt,
      updatedAt: nowIso,
      dirtySinceExport: false,
      lastExportedAt: nowIso
    });

    // 4. Clean up superseded unreferenced blobs from the prior version ONLY after commit
    if (isUpdate) {
      const activeIds = collectTripReferencedAttachmentIds(savedTrip);
      await db.purgeOrphanAttachments(savedTrip.id, activeIds).catch(() => {});
      if (appState.activeTripId && String(appState.activeTripId) === String(savedTrip.id)) {
        revokeTripMediaUrls();
      }
    }

    await hydrateTripMedia(savedTrip).catch(() => {});

    if (bundledWeather && bundledWeather.daily) {
      appState.weatherCache[savedTrip.id] = bundledWeather;
      await db.saveWeatherCache(savedTrip.id, bundledWeather).catch(() => {});
    }

    return { trip: savedTrip, mode: resolvedMode, kind, attachmentsRestored: decoded.length };
  }

  // --- Plan-Only (.json) Update: Preserve All Local IndexedDB Media ---
  if (kind === 'plan' && isUpdate && existingTrip) {
    mergePreservedLocalMedia(preparedTrip, existingTrip);
  }

  const savedTrip = await addOrReplaceTrip(preparedTrip, {
    forceNewId: false,
    createdAt: preparedTrip.createdAt,
    updatedAt: nowIso,
    dirtySinceExport: false,
    lastExportedAt: nowIso
  });

  if (bundledWeather && bundledWeather.daily) {
    appState.weatherCache[savedTrip.id] = bundledWeather;
    await db.saveWeatherCache(savedTrip.id, bundledWeather).catch(() => {});
  }

  // Hydrate any preserved local media references immediately
  await hydrateTripMedia(savedTrip).catch(() => {});

  return { trip: savedTrip, mode: resolvedMode, kind, attachmentsRestored: 0 };
}

export async function importBackupText(jsonText, opts = {}) {
  const inspection = inspectBackupText(jsonText);
  const res = await commitImportedBackup(inspection, opts);
  return res.trip;
}
