// ============================================================================
// Travel Studio v3 — Offline Media & Attachments Vault (Phase 4)
// Handles IndexedDB blob storage, lightweight photo compression, crisp QR &
// transit route screenshots, Android-safe PDF opening, clipboard image paste,
// and print data-URL resolution (Undo-safe: never purges blobs on unlink).
// ============================================================================

import * as db from './db.js';

const objectUrlCache = new Map(); // attachmentId -> blob: URL
const dataUrlCache = new Map();   // attachmentId -> data: URL (for Print / PDF parity)

export function generateAttachmentId(prefix = 'att') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeWebsiteUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^(https?:|mailto:|tel:)/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function getStopCoverPhoto(stop) {
  if (!stop || !Array.isArray(stop.photos) || !stop.photos.length) return null;
  return stop.photos.find((p) => p && p.isCover && p.attachmentId) || stop.photos.find((p) => p && p.attachmentId) || null;
}

export function getMediaUrl(attachmentId) {
  if (!attachmentId) return '';
  return objectUrlCache.get(attachmentId) || '';
}

export function getCachedDataUrl(attachmentId) {
  if (!attachmentId) return '';
  return dataUrlCache.get(attachmentId) || '';
}

export function registerBlobUrl(attachmentId, blob) {
  if (!attachmentId || !(blob instanceof Blob)) return '';
  const prev = objectUrlCache.get(attachmentId);
  if (prev) return prev;
  try {
    const url = URL.createObjectURL(blob);
    objectUrlCache.set(attachmentId, url);
    return url;
  } catch {
    return '';
  }
}

export function clearPrintDataUrlCache() {
  dataUrlCache.clear();
}

export function revokeTripMediaUrls() {
  objectUrlCache.forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  });
  objectUrlCache.clear();
  dataUrlCache.clear();
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Safari/WebKit-safe media hydration:
 * Loads ONLY actively referenced image attachments (skipping PDFs and unlinked orphans)
 * in tiny sequential batches of 2 via single-key `get(id)` calls so WebKit never hits
 * bulk `IDBIndex.getAll()` Blob deserialization crashes.
 */
export async function hydrateTripMedia(tripOrId, { isCancelled = null } = {}) {
  if (!tripOrId) return 0;

  let candidateIds = [];
  if (typeof tripOrId === 'object') {
    candidateIds = Array.from(collectTripReferencedAttachmentIds(tripOrId, { imagesOnly: true }));
  } else {
    const allKeys = await db.getAttachmentIdsByTrip(String(tripOrId)).catch(() => []);
    candidateIds = allKeys.filter((id) => !String(id).startsWith('pdf-'));
  }

  const missingIds = candidateIds.filter((id) => id && !objectUrlCache.has(id));
  if (!missingIds.length) return 0;

  let loaded = 0;
  const BATCH = 2;
  for (let i = 0; i < missingIds.length; i += BATCH) {
    if (isCancelled && isCancelled()) break;
    const slice = missingIds.slice(i, i + BATCH);
    const records = await Promise.all(slice.map((id) => db.getAttachment(id).catch(() => null)));
    if (isCancelled && isCancelled()) break;
    for (const rec of records) {
      if (!rec || !rec.id || !(rec.blob instanceof Blob)) continue;
      if (String(rec.mimeType || rec.blob.type || '').startsWith('image/')) {
        registerBlobUrl(rec.id, rec.blob);
        loaded += 1;
      }
    }
  }
  return loaded;
}

/**
 * Resolve all cover photo attachment IDs for a trip into base64 data URLs so
 * browser Print / Save PDF renders capped thumbnails with 100% reliability.
 */
export async function hydrateCoverPhotoDataUrls(trip) {
  if (!trip) return {};
  const ids = new Set();
  const collect = (stop) => {
    const cover = getStopCoverPhoto(stop);
    if (cover && cover.attachmentId) ids.add(cover.attachmentId);
  };
  (trip.days || []).forEach((d) => (d.stops || []).forEach(collect));
  (trip.unassignedPlaces || []).forEach(collect);

  const map = {};
  for (const id of ids) {
    if (dataUrlCache.has(id)) {
      map[id] = dataUrlCache.get(id);
      continue;
    }
    const rec = await db.getAttachment(id).catch(() => null);
    if (rec && rec.blob instanceof Blob) {
      try {
        const du = await blobToDataUrl(rec.blob);
        if (du) {
          dataUrlCache.set(id, du);
          map[id] = du;
        }
      } catch {}
    }
  }
  return map;
}

export async function ensureMediaUrl(attachmentId) {
  if (!attachmentId) return '';
  if (objectUrlCache.has(attachmentId)) return objectUrlCache.get(attachmentId);
  const rec = await db.getAttachment(attachmentId).catch(() => null);
  if (rec && rec.blob instanceof Blob) {
    return registerBlobUrl(attachmentId, rec.blob);
  }
  return '';
}

function loadImageElement(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err || new Error('Image decode failed'));
    };
    img.src = url;
  });
}

/**
 * Auto-compress images into crisp lightweight offline blobs:
 * - 'photo': max 960px edge, JPEG 0.84 (crisp Large wide-banner & mobile Photo Mode)
 * - 'route': max 1400px edge, JPEG 0.86 (crisp transit map text)
 * - 'qr': max 1200px edge, lossless PNG (razor-sharp scanner contrast)
 */
export async function compressImageBlob(fileOrBlob, kind = 'photo') {
  if (!(fileOrBlob instanceof Blob)) {
    throw new Error('Invalid image blob');
  }
  const origType = fileOrBlob.type || 'image/png';
  const maxEdge = kind === 'route' ? 1400 : kind === 'qr' ? 1200 : 960;
  const targetMime = kind === 'qr' ? 'image/png' : 'image/jpeg';
  const quality = kind === 'route' ? 0.86 : 0.84;

  try {
    const img = await loadImageElement(fileOrBlob);
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (!w || !h) return { blob: fileOrBlob, mimeType: origType, width: 0, height: 0 };

    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));

    // If QR is already PNG and within size limits, preserve original untouched
    if (kind === 'qr' && scale === 1 && origType === 'image/png') {
      return { blob: fileOrBlob, mimeType: origType, width: w, height: h };
    }

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: fileOrBlob, mimeType: origType, width: w, height: h };

    // White canvas background for JPEG / QR so transparent PNGs never turn black
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);

    const outBlob = await new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b), targetMime, targetMime === 'image/jpeg' ? quality : undefined);
    });

    if (!outBlob) {
      return { blob: fileOrBlob, mimeType: origType, width: w, height: h };
    }

    // If compressed JPEG somehow grew larger than tiny original and wasn't downscaled, keep original
    if (scale === 1 && targetMime !== 'image/png' && outBlob.size > fileOrBlob.size * 1.1) {
      return { blob: fileOrBlob, mimeType: origType, width: w, height: h };
    }

    return { blob: outBlob, mimeType: outBlob.type || targetMime, width: outW, height: outH };
  } catch {
    return { blob: fileOrBlob, mimeType: origType, width: 0, height: 0 };
  }
}

export async function saveImageAttachment(tripId, fileOrBlob, { kind = 'photo', name = '' } = {}) {
  const { blob, mimeType, width, height } = await compressImageBlob(fileOrBlob, kind);
  const id = generateAttachmentId(kind);
  const safeName =
    String(name || (fileOrBlob && fileOrBlob.name) || '').trim() ||
    `${kind}-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${mimeType === 'image/png' ? 'png' : 'jpg'}`;

  const record = {
    id,
    tripId,
    kind,
    name: safeName,
    mimeType,
    size: blob.size,
    width,
    height,
    addedAt: new Date().toISOString(),
    blob
  };

  await db.saveAttachment(record);
  const url = registerBlobUrl(id, blob);
  return {
    id,
    attachmentId: id,
    name: safeName,
    mimeType,
    size: blob.size,
    width,
    height,
    url
  };
}

export async function savePdfAttachment(tripId, file) {
  if (!(file instanceof Blob)) throw new Error('Invalid PDF file');
  const id = generateAttachmentId('pdf');
  const rawName = String((file && file.name) || 'document.pdf').trim();
  const safeName = rawName || 'document.pdf';
  const pdfBlob = file.type === 'application/pdf' ? file : new Blob([file], { type: 'application/pdf' });
  const addedAt = new Date().toISOString();

  await db.saveAttachment({
    id,
    tripId,
    kind: 'pdf',
    name: safeName,
    mimeType: 'application/pdf',
    size: pdfBlob.size,
    addedAt,
    blob: pdfBlob
  });

  return {
    id,
    attachmentId: id,
    name: safeName,
    mimeType: 'application/pdf',
    size: pdfBlob.size,
    addedAt
  };
}

function isIosStandalonePwa() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
  if (!isIos) return false;
  return Boolean(
    window.navigator.standalone === true ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches)
  );
}

/**
 * Mobile & PWA-safe PDF open/download trigger:
 * - Never uses inline <iframe> (which breaks on Android Chrome / WebViews).
 * - On iOS standalone Home Screen PWA, prefers native Share / Quick Look via
 *   `navigator.share({ files })` so the user can view/save the PDF and return
 *   cleanly without getting trapped in a back-button-less blob page.
 * - On Android Chrome / Capacitor WebView, triggers a clean typed download.
 * - On desktop & regular Safari tabs, opens the PDF Blob URL in a new tab.
 */
export async function openPdfAttachment(attachmentId, fallbackName = 'document.pdf', { forceDownload = false } = {}) {
  const rec = await db.getAttachment(attachmentId).catch(() => null);
  if (!rec || !(rec.blob instanceof Blob)) {
    return { ok: false, reason: 'missing' };
  }
  const filename = String(fallbackName || rec.name || 'document.pdf').trim() || 'document.pdf';
  const safeFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  const pdfBlob = rec.blob.type === 'application/pdf'
    ? rec.blob
    : new Blob([rec.blob], { type: 'application/pdf' });

  // Native Capacitor Android APK bridge (FileReader -> Filesystem CACHE -> native PDF Viewer or Share Sheet)
  if (
    typeof window !== 'undefined' &&
    window.__TravelStudioNative &&
    typeof window.__TravelStudioNative.openPdf === 'function'
  ) {
    return await window.__TravelStudioNative.openPdf({
      filename: safeFilename,
      blob: pdfBlob,
      forceShare: Boolean(forceDownload)
    });
  }

  // iOS Home Screen standalone PWA: use native Share / Quick Look sheet when supported
  if (
    isIosStandalonePwa() &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof File === 'function'
  ) {
    try {
      const pdfFile = new File([pdfBlob], safeFilename, { type: 'application/pdf' });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [pdfFile] })) {
        await navigator.share({ files: [pdfFile], title: safeFilename });
        return { ok: true, mode: 'share' };
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: true, mode: 'cancelled' };
      }
      // Fall through cleanly to Blob anchor below
    }
  }

  const blobUrl = URL.createObjectURL(pdfBlob);
  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');

  if (forceDownload || isAndroid || isIosStandalonePwa()) {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = safeFilename;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    return { ok: true, mode: 'download' };
  }

  const win = window.open(blobUrl, '_blank', 'noopener,noreferrer');
  if (!win) {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = safeFilename;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    return { ok: true, mode: 'download' };
  }

  setTimeout(() => URL.revokeObjectURL(blobUrl), 120000);
  return { ok: true, mode: 'tab' };
}

/**
 * Read an image from the system clipboard (desktop & supported mobile browsers).
 * Gracefully reports unsupported/denied states so users can tap Upload instead.
 */
export async function readImageFromClipboard() {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    return { ok: false, reason: 'unsupported' };
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = (item.types || []).find((t) => t.startsWith('image/'));
      if (imgType) {
        const blob = await item.getType(imgType);
        if (blob && blob.size > 0) {
          const ext = imgType.includes('png') ? 'png' : 'jpg';
          return { ok: true, blob, name: `clipboard-${Date.now()}.${ext}` };
        }
      }
    }
    return { ok: false, reason: 'no_image' };
  } catch (err) {
    const name = (err && err.name) || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return { ok: false, reason: 'denied' };
    }
    return { ok: false, reason: 'error' };
  }
}

export function extractImagesFromClipboardEvent(clipboardData) {
  if (!clipboardData) return [];
  const files = [];
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item && item.kind === 'file' && String(item.type || '').startsWith('image/')) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
  }
  if (!files.length && clipboardData.files) {
    for (const f of Array.from(clipboardData.files)) {
      if (f && String(f.type || '').startsWith('image/')) {
        files.push(f);
      }
    }
  }
  return files;
}

/**
 * Collect every attachmentId currently referenced anywhere in a trip object.
 * Used for clean Full Backup serialization and explicit orphan cleanup.
 */
export function collectTripReferencedAttachmentIds(trip, { imagesOnly = false } = {}) {
  const ids = new Set();
  if (!trip) return ids;

  const scanHolder = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (!imagesOnly) {
      (obj.attachments || []).forEach((a) => {
        if (a && (a.attachmentId || a.id)) ids.add(a.attachmentId || a.id);
      });
    }
    (obj.qrCodes || []).forEach((q) => {
      if (q && q.attachmentId) ids.add(q.attachmentId);
    });
    (obj.photos || []).forEach((p) => {
      if (p && p.attachmentId) ids.add(p.attachmentId);
    });
    (obj.routeImages || []).forEach((r) => {
      if (r && r.attachmentId) ids.add(r.attachmentId);
    });
    if (obj.boardingStation && obj.boardingStation.photoAttachmentId) {
      ids.add(obj.boardingStation.photoAttachmentId);
    }
    if (obj.alightingStation && obj.alightingStation.photoAttachmentId) {
      ids.add(obj.alightingStation.photoAttachmentId);
    }
    if (Array.isArray(obj.segments)) {
      obj.segments.forEach((seg) => {
        if (!seg || typeof seg !== 'object') return;
        if (seg.boardingStation && seg.boardingStation.photoAttachmentId) {
          ids.add(seg.boardingStation.photoAttachmentId);
        }
        if (seg.alightingStation && seg.alightingStation.photoAttachmentId) {
          ids.add(seg.alightingStation.photoAttachmentId);
        }
      });
    }
    if (Array.isArray(obj.plans)) {
      obj.plans.forEach(scanHolder);
    }
  };

  scanHolder(trip);
  scanHolder(trip.hotel);
  scanHolder(trip.flights);
  (trip.passes || []).forEach(scanHolder);
  (trip.unassignedPlaces || []).forEach(scanHolder);
  (trip.days || []).forEach((d) => {
    (d.stops || []).forEach(scanHolder);
    (d.transitConnectors || []).forEach(scanHolder);
  });

  return ids;
}
