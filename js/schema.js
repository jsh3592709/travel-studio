// ============================================================================
// Travel Studio v3 — Additive & Backward-Compatible Schema Normalization
// Author: Wan (SealBoss)
// Strictly additive across v1 / v2 / v3 trip files without destructive migrations:
//   - 4 categories: hotel | restaurant | activity | other
//   - Optional GPS: lat, lng, locationStatus ("pinned" | "unpinned")
//   - Per-trip defaultMapProvider & region ("destination" | "home")
//   - Editable booking/payment/notes fields & multi-plan transit connectors
//   - Multi-PDF attachments, QR codes, activity/station photos, transit route images
// ============================================================================

import { CATEGORIES } from './i18n.js';

export const SCHEMA_VERSION = 3;
export const START_ANCHOR_ID = '__start_anchor__';
export const END_ANCHOR_ID = '__end_anchor__';
export const TRANSPORT_MODES = ['plane', 'train', 'ferry', 'car', 'bus'];
export const ANCHOR_TYPES = ['hotel', 'home', 'airport', 'station', 'custom', 'none'];
export const REGION_TYPES = ['destination', 'home'];
export const TRANSFER_TYPES = ['same-platform', 'different-platform', 'walk-transfer'];

export const COMMON_LINE_COLOR_SWATCHES = [
  { hex: '#00A650', label: 'JR Green' },
  { hex: '#FFD400', label: 'JR Sobu Yellow' },
  { hex: '#F15A22', label: 'JR Chuo Orange' },
  { hex: '#007AC0', label: 'JR Rapid Blue' },
  { hex: '#FF9500', label: 'Metro Ginza' },
  { hex: '#F62E36', label: 'Metro Red' },
  { hex: '#009BBF', label: 'Metro Tozai' },
  { hex: '#B6007A', label: 'Toei Oedo' },
  { hex: '#7C3AED', label: 'Private Purple' },
  { hex: '#D97706', label: 'Citybus Amber' },
  { hex: '#0D9488', label: 'Express Teal' }
];

export function normalizeRegion(raw, fallback = 'destination') {
  const r = String(raw || '').toLowerCase().trim();
  if (r === 'home') return 'home';
  if (r === 'destination' || r === 'dest') return 'destination';
  return fallback === 'home' ? 'home' : 'destination';
}

export function normalizeTransferType(raw) {
  const s = String(raw || '').toLowerCase().trim().replace(/[\s_]+/g, '-');
  if (!s) return '';
  if (s === 'same-platform' || s === 'sameplatform' || /同月台|同站台|跨月台/.test(s)) return 'same-platform';
  if (s === 'different-platform' || s === 'diff-platform' || s === 'change-platform' || /換月台|换月台|不同月台/.test(s)) return 'different-platform';
  if (s === 'walk-transfer' || s === 'walk' || s === 'walking' || /步行轉乘|站外轉乘|徒步/.test(s)) return 'walk-transfer';
  return '';
}

export function normalizeLineColor(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const withHash = /^[0-9a-fA-F]{6}$/.test(s) ? `#${s}` : s;
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) return withHash.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
    const [, r, g, b] = withHash;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return '';
}

export function normalizeStopCount(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.max(1, Math.min(200, Math.round(raw)));
  }
  if (typeof raw === 'string' && raw.trim()) {
    const m = raw.trim().match(/(\d+)/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0) return Math.max(1, Math.min(200, Math.round(n)));
    }
  }
  return null;
}

export function normalizePrevStation(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return null;
    // Allow inline "吉祥寺站（吉祥寺駅）" or "Kichijoji Sta. (吉祥寺駅)"
    const m = s.match(/^(.*?)\s*[（(]([^）)]+)[）)]\s*$/);
    if (m && m[1].trim() && m[2].trim()) {
      return { name: m[1].trim(), nameEn: '', nativeName: m[2].trim() };
    }
    return { name: s, nameEn: '', nativeName: '' };
  }
  if (typeof raw === 'object') {
    const name = String(raw.name || raw['zh-Hant'] || raw.nameZh || '').trim();
    const nameEn = String(raw.nameEn || raw.en || '').trim();
    const nativeName = String(raw.nativeName || raw.localName || '').trim();
    if (!name && !nameEn && !nativeName) return null;
    return {
      name: name || nativeName || nameEn,
      nameEn,
      nativeName
    };
  }
  return null;
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function normalizeTransportMode(mode, fallback = 'plane') {
  const m = String(mode || '').toLowerCase();
  return TRANSPORT_MODES.includes(m) ? m : fallback;
}

export function normalizeAnchor(rawAnchor) {
  if (rawAnchor == null) return null;
  if (typeof rawAnchor !== 'object') return null;
  const rawType = String(rawAnchor.type || '').toLowerCase();
  const type = ANCHOR_TYPES.includes(rawType) ? rawType : 'custom';
  if (type === 'none') {
    return {
      type: 'none',
      region: 'destination',
      label: { 'zh-Hant': '', en: '' },
      nativeName: '',
      nativeAddress: '',
      lat: null,
      lng: null,
      timeMin: null
    };
  }
  const hasCoords =
    typeof rawAnchor.lat === 'number' &&
    typeof rawAnchor.lng === 'number' &&
    Number.isFinite(rawAnchor.lat) &&
    Number.isFinite(rawAnchor.lng) &&
    !(rawAnchor.lat === 0 && rawAnchor.lng === 0);
  const timeMin =
    typeof rawAnchor.timeMin === 'number' && Number.isFinite(rawAnchor.timeMin) && rawAnchor.timeMin >= 0 && rawAnchor.timeMin < 1440
      ? Math.round(rawAnchor.timeMin)
      : null;
  const region = normalizeRegion(rawAnchor.region, type === 'home' ? 'home' : 'destination');
  return {
    type,
    region,
    label: rawAnchor.label || { 'zh-Hant': '', en: '' },
    nativeName: String(rawAnchor.nativeName || ''),
    nativeAddress: String(rawAnchor.nativeAddress || ''),
    lat: hasCoords ? Number(rawAnchor.lat) : null,
    lng: hasCoords ? Number(rawAnchor.lng) : null,
    timeMin
  };
}

function approxMetersBetween(lat1, lng1, lat2, lng2) {
  if (
    typeof lat1 !== 'number' || typeof lng1 !== 'number' ||
    typeof lat2 !== 'number' || typeof lng2 !== 'number' ||
    !Number.isFinite(lat1) || !Number.isFinite(lng1) ||
    !Number.isFinite(lat2) || !Number.isFinite(lng2)
  ) {
    return Infinity;
  }
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function textLowerBlob(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.toLowerCase();
  if (typeof val === 'object') return `${val['zh-Hant'] || ''} ${val.en || ''}`.toLowerCase();
  return '';
}

/**
 * Detect if an anchor (Hotel / Airport / Station / Custom) is already the same
 * physical place as an adjacent stop so we never render redundant Hotel -> Hotel
 * or Airport -> Airport transit legs.
 */
export function isSamePlaceAsStop(anchorObj, stop) {
  if (!anchorObj || !stop) return false;
  const aType = anchorObj.anchorType || anchorObj.type || '';
  const stopTitleBlob = `${textLowerBlob(stop.title)} ${String(stop.nativeName || '').toLowerCase()} ${String(stop.id || '').toLowerCase()}`;
  const anchorTitleBlob = `${textLowerBlob(anchorObj.title || anchorObj.label)} ${String(anchorObj.nativeName || '').toLowerCase()}`;

  if (
    typeof anchorObj.lat === 'number' && typeof anchorObj.lng === 'number' &&
    typeof stop.lat === 'number' && typeof stop.lng === 'number' &&
    approxMetersBetween(anchorObj.lat, anchorObj.lng, stop.lat, stop.lng) < 120
  ) {
    return true;
  }

  if (aType === 'hotel') {
    if (stop.category === 'hotel') return true;
    const hName = String(anchorObj.nativeName || '').trim().toLowerCase();
    if (hName && stopTitleBlob.includes(hName)) return true;
    const aEn = String((anchorObj.title && anchorObj.title.en) || '').trim().toLowerCase();
    const aTc = String((anchorObj.title && anchorObj.title['zh-Hant']) || '').trim().toLowerCase();
    if (aEn.length >= 4 && stopTitleBlob.includes(aEn)) return true;
    if (aTc.length >= 2 && stopTitleBlob.includes(aTc)) return true;
  }

  if (aType === 'airport') {
    if (/airport|機場|공항/.test(stopTitleBlob)) return true;
  }

  if (aType === 'station') {
    const aEn = String((anchorObj.title && anchorObj.title.en) || '').trim().toLowerCase();
    const aTc = String((anchorObj.title && anchorObj.title['zh-Hant']) || '').trim().toLowerCase();
    if (aEn.length >= 4 && stopTitleBlob.includes(aEn)) return true;
    if (aTc.length >= 2 && stopTitleBlob.includes(aTc)) return true;
  }

  if (anchorTitleBlob.trim().length >= 4 && stopTitleBlob.includes(anchorTitleBlob.trim())) {
    return true;
  }
  return false;
}

/**
 * Resolve a day's effective Start or End Anchor (never included in day.stops[] or budget).
 * Middle days default cleanly to the trip's Hotel when unset, unless the first/last stop
 * is already that Hotel/Airport/Station.
 */
export function resolveDayAnchor(trip, day, dayIndex, totalDays, position) {
  if (!trip || !day) return null;
  const raw = position === 'start' ? day.startAnchor : day.endAnchor;
  if (raw && raw.type === 'none') return null;

  const stops = Array.isArray(day.stops) ? day.stops : [];
  const adjacentStop = position === 'start' ? stops[0] : stops[stops.length - 1];
  const hotel = trip.hotel || null;
  const hasHotel = Boolean(hotel && hotel.name && (typeof hotel.name === 'string' ? hotel.name.trim() : (hotel.name['zh-Hant'] || hotel.name.en)));

  let effective = raw;
  let isAutoDefault = false;

  if (!effective) {
    // Smart default: middle days depart from Hotel (dayIndex > 0) and return to Hotel (dayIndex < totalDays - 1)
    const isMiddleEdge = position === 'start' ? dayIndex > 0 : dayIndex < totalDays - 1;
    if (!isMiddleEdge || !hasHotel) return null;
    effective = { type: 'hotel', label: hotel.name, nativeName: hotel.nativeName || '', nativeAddress: hotel.nativeAddress || '', lat: hotel.lat, lng: hotel.lng, timeMin: null };
    isAutoDefault = true;
  }

  let title = effective.label;
  let nativeName = effective.nativeName || '';
  let nativeAddress = effective.nativeAddress || '';
  let lat = typeof effective.lat === 'number' && Number.isFinite(effective.lat) ? effective.lat : null;
  let lng = typeof effective.lng === 'number' && Number.isFinite(effective.lng) ? effective.lng : null;

  if (effective.type === 'hotel' && hasHotel) {
    const customLabelEmpty = !title || (typeof title === 'object' ? (!title['zh-Hant'] && !title.en) : !String(title).trim());
    if (customLabelEmpty) title = hotel.name;
    if (!nativeName) nativeName = hotel.nativeName || '';
    if (!nativeAddress) nativeAddress = hotel.nativeAddress || '';
    if (lat == null && typeof hotel.lat === 'number') lat = hotel.lat;
    if (lng == null && typeof hotel.lng === 'number') lng = hotel.lng;
  } else if (effective.type === 'home') {
    const empty = !title || (typeof title === 'object' ? (!title['zh-Hant'] && !title.en) : !String(title).trim());
    if (empty) title = { 'zh-Hant': '我的屋企', en: 'Home' };
  } else if (effective.type === 'airport') {
    const empty = !title || (typeof title === 'object' ? (!title['zh-Hant'] && !title.en) : !String(title).trim());
    if (empty) title = { 'zh-Hant': '機場', en: 'Airport' };
  } else if (effective.type === 'station') {
    const empty = !title || (typeof title === 'object' ? (!title['zh-Hant'] && !title.en) : !String(title).trim());
    if (empty) title = { 'zh-Hant': '車站', en: 'Station' };
  } else {
    const empty = !title || (typeof title === 'object' ? (!title['zh-Hant'] && !title.en) : !String(title).trim());
    if (empty) title = { 'zh-Hant': '自訂起終點', en: 'Custom Anchor' };
  }

  const region = normalizeRegion(effective.region, effective.type === 'home' ? 'home' : 'destination');
  const resolved = {
    id: position === 'start' ? START_ANCHOR_ID : END_ANCHOR_ID,
    anchorType: effective.type,
    region,
    position,
    isAutoDefault,
    title,
    nativeName,
    nativeAddress,
    mapQuery: nativeAddress || nativeName || (typeof title === 'object' ? (title.en || title['zh-Hant'] || '') : String(title || '')),
    lat,
    lng,
    timeMin: typeof effective.timeMin === 'number' ? effective.timeMin : null,
    redundantWithAdjacent: Boolean(adjacentStop && isSamePlaceAsStop({ anchorType: effective.type, title, nativeName, lat, lng }, adjacentStop))
  };

  // Suppress auto-default anchor completely if the day already starts/ends at that same place
  if (isAutoDefault && resolved.redundantWithAdjacent) {
    return null;
  }
  return resolved;
}

export function inferCategory(stop) {
  if (stop && CATEGORIES.includes(stop.category)) return stop.category;
  const kind = String((stop && stop.kind) || '').toLowerCase();
  const id = String((stop && stop.id) || '').toLowerCase();
  const titleStr = JSON.stringify((stop && stop.title) || '').toLowerCase();

  if (kind === 'meal') return 'restaurant';
  if (kind === 'logistics' || id.includes('airport') || titleStr.includes('airport') || titleStr.includes('機場')) {
    return 'other';
  }
  if (kind === 'hotel' || id.includes('hotel') || titleStr.includes('hotel') || titleStr.includes('酒店')) {
    return 'hotel';
  }
  return 'activity';
}

export function normalizePhotoCrop(rawCrop) {
  if (!rawCrop || typeof rawCrop !== 'object') return null;
  const x = Number(rawCrop.x);
  const y = Number(rawCrop.y);
  const zoom = Number(rawCrop.zoom);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom)) return null;
  const cx = Math.max(0, Math.min(100, Math.round(x * 10) / 10));
  const cy = Math.max(0, Math.min(100, Math.round(y * 10) / 10));
  const cz = Math.max(1, Math.min(2.5, Math.round(zoom * 100) / 100));
  if (Math.abs(cx - 50) < 0.2 && Math.abs(cy - 50) < 0.2 && cz <= 1.01) return null;
  return { x: cx, y: cy, zoom: cz };
}

export function normalizeStation(rawSt) {
  if (!rawSt || typeof rawSt !== 'object') return null;
  const name = String(rawSt.name || '').trim();
  const nameEn = String(rawSt.nameEn || '').trim();
  const hasCoords =
    typeof rawSt.lat === 'number' &&
    typeof rawSt.lng === 'number' &&
    Number.isFinite(rawSt.lat) &&
    Number.isFinite(rawSt.lng) &&
    !(rawSt.lat === 0 && rawSt.lng === 0);
  const nativeName = String(rawSt.nativeName || '').trim();
  if (!name && !nameEn && !nativeName && !hasCoords) return null;
  const rawType = String(rawSt.type || '').toLowerCase();
  const type = rawType === 'bus'
    ? 'bus'
    : rawType === 'train'
      ? 'train'
      : rawType === 'ferry'
        ? 'ferry'
        : (rawType === 'metro' || rawType === 'subway' ? 'metro' : 'metro');
  const photoAttachmentId = String(rawSt.photoAttachmentId || '').trim();
  const photoCrop = normalizePhotoCrop(rawSt.photoCrop);
  return {
    name: name || nativeName || nameEn,
    nameEn,
    nativeName,
    lat: hasCoords ? Number(rawSt.lat) : null,
    lng: hasCoords ? Number(rawSt.lng) : null,
    type,
    photoAttachmentId,
    photoCrop
  };
}

export function normalizeWebsiteLink(rawLink) {
  if (!rawLink || typeof rawLink !== 'object') return null;
  const rawUrl = String(rawLink.url || '').trim();
  if (!rawUrl) return null;
  const url = /^(https?:|mailto:|tel:)/i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  const label = String(rawLink.label || '').trim() || url.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0];
  return {
    id: rawLink.id || ('lnk-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
    label,
    url
  };
}

export function normalizeStop(rawStop) {
  const s = deepClone(rawStop || {});
  const category = inferCategory(s);
  const hasGps = typeof s.lat === 'number' && typeof s.lng === 'number';
  const costStatus = s.costStatus || 'pay_on_site';
  const feeType =
    s.feeType === 'free' || s.feeType === 'paid'
      ? s.feeType
      : costStatus === 'free'
        ? 'free'
        : 'paid';
  const bookable =
    s.bookable === 'yes' || s.bookable === 'no'
      ? s.bookable
      : s.bookingStatus === 'confirmed' || s.bookingRef || s.hktWindow || s.bookingWhen || costStatus === 'paid' || costStatus === 'to_buy'
        ? 'yes'
        : 'no';
  const validPay = ['any', 'card', 'cash_only', 'prepaid', 'pass'];
  const paymentMethod = validPay.includes(s.paymentMethod)
    ? s.paymentMethod
    : costStatus === 'paid'
      ? 'prepaid'
      : costStatus === 'pass_covered'
        ? 'pass'
        : 'any';

  const photos = Array.isArray(s.photos)
    ? s.photos
        .filter((p) => p && (p.attachmentId || p.id))
        .map((p) => ({
          id: p.id || p.attachmentId,
          attachmentId: p.attachmentId || p.id,
          caption: p.caption || '',
          isCover: Boolean(p.isCover),
          crop: normalizePhotoCrop(p.crop)
        }))
    : [];
  if (photos.length && !photos.some((p) => p.isCover)) {
    photos[0].isCover = true;
  }

  const qrCodes = Array.isArray(s.qrCodes)
    ? s.qrCodes
        .filter((q) => q && (q.attachmentId || q.id))
        .map((q) => ({
          id: q.id || q.attachmentId,
          attachmentId: q.attachmentId || q.id,
          label: q.label || '',
          rawText: q.rawText || ''
        }))
    : [];

  const attachments = Array.isArray(s.attachments)
    ? s.attachments
        .filter((a) => a && (a.attachmentId || a.id))
        .map((a) => ({
          id: a.id || a.attachmentId,
          attachmentId: a.attachmentId || a.id,
          name: a.name || 'document.pdf',
          mimeType: a.mimeType || 'application/pdf',
          size: Number(a.size || 0),
          addedAt: a.addedAt || ''
        }))
    : [];

  const links = Array.isArray(s.links) ? s.links.map(normalizeWebsiteLink).filter(Boolean) : [];

  return {
    id: s.id ? String(s.id) : ('stop-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
    placeId: s.placeId ? String(s.placeId) : null,
    title: s.title || { 'zh-Hant': '未命名項目', en: 'Untitled Stop' },
    subtitle: s.subtitle || { 'zh-Hant': '', en: '' },
    nativeName: s.nativeName || '',
    nativeAddress: s.nativeAddress || '',
    mapQuery: s.mapQuery || s.nativeAddress || s.nativeName || '',
    category,
    kind: s.kind || (category === 'restaurant' ? 'meal' : (category === 'other' ? 'logistics' : 'core')),
    choiceRole: s.choiceRole ?? null,
    timeSlot: s.timeSlot || '',
    startMin: typeof s.startMin === 'number' ? s.startMin : null,
    endMin: typeof s.endMin === 'number' ? s.endMin : null,
    duration: s.duration || null,
    feeType,
    bookable,
    bookingWhen: s.bookingWhen || s.hktWindow || null,
    paymentMethod,
    costStatus,
    plannedCostLocal: s.plannedCostLocal != null ? Number(s.plannedCostLocal) : 0,
    actualCostLocal: s.actualCostLocal != null && s.actualCostLocal !== '' ? Number(s.actualCostLocal) : null,
    plannedCostHome: s.plannedCostHome != null ? Number(s.plannedCostHome) : 0,
    actualCostHome: s.actualCostHome != null && s.actualCostHome !== '' ? Number(s.actualCostHome) : null,
    costNote: s.costNote || null,
    includeInTripBudget: s.includeInTripBudget !== undefined ? Boolean(s.includeInTripBudget) : true,
    bookingStatus: s.bookingStatus || (costStatus === 'paid' ? 'confirmed' : 'none'),
    bookingFlag: s.bookingFlag || null,
    bookingRef: s.bookingRef || '',
    hktWindow: s.hktWindow || null,
    passLabel: s.passLabel || null,
    advisory: s.advisory || null,
    hours: s.hours || null,
    notes: s.notes || { 'zh-Hant': '', en: '' },
    userNotes: s.userNotes || '',
    backupOption: s.backupOption || null,
    status: s.status || 'pending',
    // Phase 3 GPS fields + Run 2 region tagging ("home" | "destination")
    region: normalizeRegion(s.region, 'destination'),
    lat: hasGps ? s.lat : null,
    lng: hasGps ? s.lng : null,
    locationStatus: s.locationStatus || (hasGps ? 'pinned' : 'unpinned'),
    // Phase 4 website links, PDFs, QR codes & activity photos
    links,
    attachments,
    qrCodes,
    photos,
    rules: s.rules || {}
  };
}

export function normalizeTransitMode(mode, fallback = 'bus') {
  const m = String(mode || '').toLowerCase().trim();
  if (m === 'metro' || m === 'subway') return 'metro';
  if (m === 'train' || m === 'rail' || m === 'jr' || m === 'ktx') return 'train';
  if (['walk', 'bus', 'taxi', 'car', 'ferry', 'other'].includes(m)) return m;
  return fallback;
}

export const TRANSIT_PLAN_LETTERS = ['A', 'B', 'C', 'D', 'E'];

export function isVehicleTransitMode(mode) {
  const m = String(mode || '').toLowerCase().trim();
  return m === 'metro' || m === 'subway' || m === 'train' || m === 'bus' || m === 'ferry';
}

export function normalizeBiOptional(rawVal) {
  if (rawVal == null) return '';
  if (typeof rawVal === 'object') {
    const zh = String(rawVal['zh-Hant'] || '').trim();
    const en = String(rawVal.en || '').trim();
    if (!zh && !en) return '';
    return { 'zh-Hant': zh || en, en: en || zh };
  }
  return String(rawVal).trim();
}

export function normalizeTransitSegment(rawSeg) {
  if (!rawSeg || typeof rawSeg !== 'object') return null;
  const mode = normalizeTransitMode(rawSeg.mode, 'bus');
  const rawLabel = typeof rawSeg.label === 'object' && rawSeg.label
    ? String(rawSeg.label['zh-Hant'] || rawSeg.label.en || '').trim()
    : String(rawSeg.label || '').trim();
  const labelZh = String(
    rawSeg.labelZh ||
    (rawSeg.label && typeof rawSeg.label === 'object' ? rawSeg.label['zh-Hant'] : '') ||
    ''
  ).trim();
  const labelEn = String(
    rawSeg.labelEn ||
    (rawSeg.label && typeof rawSeg.label === 'object' ? rawSeg.label.en : '') ||
    ''
  ).trim();
  const label = rawLabel || labelZh || labelEn;
  const durationMin =
    typeof rawSeg.durationMin === 'number' && Number.isFinite(rawSeg.durationMin) && rawSeg.durationMin > 0
      ? Math.round(rawSeg.durationMin)
      : (rawSeg.durationMin != null && Number(rawSeg.durationMin) > 0 ? Math.round(Number(rawSeg.durationMin)) : null);
  const frequency = normalizeBiOptional(rawSeg.frequency);
  const firstLastService = String(rawSeg.firstLastService || '').trim();
  const boardingStation = normalizeStation(rawSeg.boardingStation);
  const alightingStation = normalizeStation(rawSeg.alightingStation);
  const stopCount = normalizeStopCount(rawSeg.stopCount);
  const prevStation = normalizePrevStation(rawSeg.prevStation);
  const lineColor = normalizeLineColor(rawSeg.lineColor);
  const transferType = normalizeTransferType(rawSeg.transferType);
  const transferNote = normalizeBiOptional(rawSeg.transferNote);
  if (!label && !labelZh && !labelEn && durationMin == null && !boardingStation && !alightingStation) return null;
  return {
    id: rawSeg.id ? String(rawSeg.id) : ('seg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
    mode,
    label,
    labelZh,
    labelEn,
    durationMin,
    frequency,
    firstLastService,
    stopCount,
    prevStation,
    lineColor,
    transferType,
    transferNote,
    boardingStation,
    alightingStation
  };
}

function normalizeRouteImagesList(raw) {
  return Array.isArray(raw)
    ? raw
        .filter((r) => r && (r.attachmentId || r.id))
        .map((r) => ({
          id: r.id || r.attachmentId,
          attachmentId: r.attachmentId || r.id,
          caption: r.caption || ''
        }))
    : [];
}

function normalizeTransitAttachmentsList(raw) {
  return Array.isArray(raw)
    ? raw
        .filter((a) => a && (a.attachmentId || a.id))
        .map((a) => ({
          id: a.id || a.attachmentId,
          attachmentId: a.attachmentId || a.id,
          name: a.name || 'document.pdf',
          mimeType: a.mimeType || 'application/pdf',
          size: Number(a.size || 0),
          addedAt: a.addedAt || ''
        }))
    : [];
}

export function normalizeTransitPlan(rawPlan, index = 0) {
  const p = deepClone(rawPlan || {});
  const startMin = typeof p.startMin === 'number' && Number.isFinite(p.startMin) ? p.startMin : null;
  const endMin = typeof p.endMin === 'number' && Number.isFinite(p.endMin) ? p.endMin : null;
  const segments = Array.isArray(p.segments) ? p.segments.map(normalizeTransitSegment).filter(Boolean) : [];
  const segTotal = segments.reduce((sum, seg) => sum + (seg.durationMin || 0), 0);

  let durationMin =
    typeof p.durationMin === 'number' && Number.isFinite(p.durationMin) && p.durationMin >= 0
      ? Math.round(p.durationMin)
      : null;
  if (durationMin == null && segTotal > 0) {
    durationMin = segTotal;
  }
  if (durationMin == null && startMin != null && endMin != null && endMin > startMin) {
    durationMin = endMin - startMin;
  }

  let mode = p.mode ? normalizeTransitMode(p.mode, 'bus') : 'bus';
  if (!p.mode && segments.length) {
    const nonWalk = segments.find((s) => s.mode !== 'walk');
    mode = normalizeTransitMode((nonWalk && nonWalk.mode) || segments[0].mode || 'bus', 'bus');
  }

  let frequency = null;
  if (p.frequency && typeof p.frequency === 'object') {
    const zh = String(p.frequency['zh-Hant'] || '').trim();
    const en = String(p.frequency.en || '').trim();
    if (zh || en) frequency = { 'zh-Hant': zh || en, en: en || zh };
  } else if (typeof p.frequency === 'string' && p.frequency.trim()) {
    const f = p.frequency.trim();
    frequency = { 'zh-Hant': f, en: f };
  }
  const firstLastService = String(p.firstLastService || '').trim();

  const rawFare = p.fareLocal;
  const fareNum = rawFare !== '' && rawFare != null ? Number(rawFare) : NaN;
  const fareLocal = Number.isFinite(fareNum) && fareNum >= 0 ? Math.round(fareNum * 100) / 100 : null;
  const fareNote = normalizeBiOptional(p.fareNote);
  const extraNotes = normalizeBiOptional(p.extraNotes != null ? p.extraNotes : p.notes);
  const label = p.label ? normalizeBiOptional(p.label) : null;
  const scheduledDepartures = normalizeBiOptional(p.scheduledDepartures);
  const nextBusBackup = normalizeBiOptional(p.nextBusBackup);

  return {
    id: p.id ? String(p.id) : `plan-${(TRANSIT_PLAN_LETTERS[index] || String(index + 1)).toLowerCase()}`,
    label,
    mode,
    text: p.text || { 'zh-Hant': '', en: '' },
    extraNotes,
    duration: p.duration || null,
    durationMin,
    startMin,
    endMin,
    timeSlot: p.timeSlot || '',
    fareLocal,
    fareNote,
    frequency,
    firstLastService,
    scheduledDepartures,
    nextBusBackup,
    segments,
    boardingStation: normalizeStation(p.boardingStation),
    alightingStation: normalizeStation(p.alightingStation),
    routeImages: normalizeRouteImagesList(p.routeImages),
    attachments: normalizeTransitAttachmentsList(p.attachments)
  };
}

const TRANSIT_PLAN_MIRROR_KEYS = [
  'mode',
  'text',
  'extraNotes',
  'duration',
  'durationMin',
  'startMin',
  'endMin',
  'timeSlot',
  'fareLocal',
  'fareNote',
  'frequency',
  'firstLastService',
  'scheduledDepartures',
  'nextBusBackup',
  'segments',
  'boardingStation',
  'alightingStation',
  'routeImages',
  'attachments'
];

export function syncActivePlanToTransit(tc) {
  if (!tc || !Array.isArray(tc.plans) || tc.plans.length === 0) return tc;
  const idx = Math.max(0, Math.min(tc.plans.length - 1, Number(tc.activePlanIndex || 0)));
  tc.activePlanIndex = idx;
  const active = tc.plans[idx];
  if (!active) return tc;
  TRANSIT_PLAN_MIRROR_KEYS.forEach((k) => {
    tc[k] = deepClone(active[k]);
  });
  return tc;
}

export function syncTransitTopToActivePlan(tc) {
  if (!tc || !Array.isArray(tc.plans) || tc.plans.length < 2) return tc;
  const idx = Math.max(0, Math.min(tc.plans.length - 1, Number(tc.activePlanIndex || 0)));
  tc.activePlanIndex = idx;
  const active = tc.plans[idx];
  if (!active) return tc;
  TRANSIT_PLAN_MIRROR_KEYS.forEach((k) => {
    active[k] = deepClone(tc[k]);
  });
  return tc;
}

/**
 * Safely switch a multi-plan transit connector to another plan (A / B / C)
 * without touching any other stops' clocks and while preserving all routeImages,
 * station photos, and PDFs stored on every plan.
 */
export function switchTransitPlan(tc, nextIndex) {
  if (!tc || !Array.isArray(tc.plans) || tc.plans.length < 2) return false;
  const targetIdx = Math.max(0, Math.min(tc.plans.length - 1, Number(nextIndex || 0)));
  if (targetIdx === Number(tc.activePlanIndex || 0)) return false;
  // First save any top-level edits/media back into the current plan before switching away
  syncTransitTopToActivePlan(tc);
  const prevPlan = tc.plans[tc.activePlanIndex];
  const nextPlan = tc.plans[targetIdx];
  // If target plan has a durationMin and an explicit startMin (or inherits no startMin), keep its clock clean
  if (nextPlan && typeof nextPlan.startMin === 'number' && typeof nextPlan.durationMin === 'number' && nextPlan.durationMin > 0) {
    if (typeof nextPlan.endMin !== 'number' || nextPlan.endMin <= nextPlan.startMin) {
      nextPlan.endMin = Math.min(1439, nextPlan.startMin + nextPlan.durationMin);
      const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      nextPlan.timeSlot = `${fmt(nextPlan.startMin)}–${fmt(nextPlan.endMin)}`;
    }
  } else if (
    nextPlan &&
    nextPlan.startMin == null &&
    nextPlan.endMin == null &&
    prevPlan &&
    typeof prevPlan.startMin === 'number' &&
    typeof nextPlan.durationMin === 'number' &&
    nextPlan.durationMin > 0
  ) {
    // Keep nextPlan.startMin/endMin null so analyzeTransitAndBuffer computes cleanly from the stop gap
    nextPlan.timeSlot = '';
  }
  tc.activePlanIndex = targetIdx;
  syncActivePlanToTransit(tc);
  return true;
}

export function normalizeTransit(rawTc) {
  const tc = deepClone(rawTc || {});
  const region = normalizeRegion(tc.region, 'destination');
  const rawPlans = Array.isArray(tc.plans)
    ? tc.plans.filter((p) => p && typeof p === 'object').map((p, idx) => normalizeTransitPlan(p, idx))
    : [];

  if (rawPlans.length >= 2) {
    const activePlanIndex = Math.max(0, Math.min(rawPlans.length - 1, Number(tc.activePlanIndex || 0)));
    const result = {
      fromId: tc.fromId || '',
      toId: tc.toId || '',
      region,
      activePlanIndex,
      plans: rawPlans
    };
    return syncActivePlanToTransit(result);
  }

  // Single-plan connector: keep lean top-level structure (`plans: []`)
  const single = rawPlans.length === 1 ? rawPlans[0] : normalizeTransitPlan(tc, 0);
  return {
    fromId: tc.fromId || '',
    toId: tc.toId || '',
    region,
    activePlanIndex: 0,
    plans: [],
    mode: single.mode,
    text: single.text,
    extraNotes: single.extraNotes,
    duration: single.duration,
    durationMin: single.durationMin,
    startMin: single.startMin,
    endMin: single.endMin,
    timeSlot: single.timeSlot,
    fareLocal: single.fareLocal,
    fareNote: single.fareNote,
    frequency: single.frequency,
    firstLastService: single.firstLastService,
    scheduledDepartures: single.scheduledDepartures,
    nextBusBackup: single.nextBusBackup,
    segments: single.segments,
    boardingStation: single.boardingStation,
    alightingStation: single.alightingStation,
    routeImages: single.routeImages,
    attachments: single.attachments
  };
}

/**
 * Apply the user's locally persisted Saved Home Profile onto Day 1 (Home -> Hub + Check-in Buffer)
 * and Final Day (Hub -> Home) with clean `region: "home"` tagging so the Destination Map stays zoomed.
 */
export function applyHomeProfileToTrip(trip, homeProfile, { applyOutbound = true, applyReturn = true } = {}) {
  if (!trip || !homeProfile || !Array.isArray(trip.days) || !trip.days.length) return false;
  const homeName = String(homeProfile.homeName || '').trim();
  const homeAddress = String(homeProfile.homeAddress || '').trim();
  const homeLat = typeof homeProfile.homeLat === 'number' && Number.isFinite(homeProfile.homeLat) ? homeProfile.homeLat : null;
  const homeLng = typeof homeProfile.homeLng === 'number' && Number.isFinite(homeProfile.homeLng) ? homeProfile.homeLng : null;
  const hubName = String(homeProfile.hubName || '').trim();
  const hubAddress = String(homeProfile.hubAddress || '').trim();
  const hubLat = typeof homeProfile.hubLat === 'number' && Number.isFinite(homeProfile.hubLat) ? homeProfile.hubLat : null;
  const hubLng = typeof homeProfile.hubLng === 'number' && Number.isFinite(homeProfile.hubLng) ? homeProfile.hubLng : null;
  const prefMode = normalizeTransitMode(homeProfile.preferredMode || 'bus', 'bus');
  const bufferMin = Math.max(30, Math.min(300, Math.round(Number(homeProfile.checkinBufferMin || 150))));

  if (!homeName && !hubName) return false;

  const homeAnchorObj = normalizeAnchor({
    type: 'home',
    region: 'home',
    label: { 'zh-Hant': homeName || '我的屋企', en: homeName || 'Home' },
    nativeName: homeName || '',
    nativeAddress: homeAddress || '',
    lat: homeLat,
    lng: homeLng,
    timeMin: null
  });

  const modeTitleZh = prefMode === 'train' ? '機場快線／鐵路' : (prefMode === 'metro' ? '地鐵' : (prefMode === 'taxi' ? '的士／專車' : '機場巴士'));
  const modeTitleEn = prefMode === 'train' ? 'Airport Express / Rail' : (prefMode === 'metro' ? 'Metro' : (prefMode === 'taxi' ? 'Taxi / Private Car' : 'Airport Bus'));
  let changed = false;

  if (applyOutbound) {
    const day1 = trip.days[0];
    if (day1) {
      day1.startAnchor = deepClone(homeAnchorObj);
      if (hubName) {
        const hasHomeHubStop = (day1.stops || []).some((s) => s && s.region === 'home');
        let hubStopId = hasHomeHubStop ? day1.stops.find((s) => s && s.region === 'home').id : '';
        if (!hasHomeHubStop) {
          hubStopId = 'd1-home-hub-checkin';
          const checkinStop = normalizeStop({
            id: hubStopId,
            region: 'home',
            title: {
              'zh-Hant': `${hubName}（報到與登機緩衝 ${bufferMin} 分鐘）`,
              en: `${hubName} (Check-In Buffer ${bufferMin} min)`
            },
            subtitle: {
              'zh-Hant': `由「${homeName || '屋企'}」出發・預留 ${bufferMin} 分鐘辦理登機手續`,
              en: `From ${homeName || 'Home'} · ${bufferMin} min check-in & security buffer`
            },
            nativeName: hubName,
            nativeAddress: hubAddress,
            category: 'other',
            kind: 'logistics',
            feeType: 'free',
            costStatus: 'free',
            includeInTripBudget: false,
            duration: {
              'zh-Hant': `約 ${bufferMin} 分鐘`,
              en: `~${bufferMin} min`
            },
            lat: hubLat,
            lng: hubLng,
            locationStatus: hubLat != null && hubLng != null ? 'pinned' : 'unpinned'
          });
          if (!Array.isArray(day1.stops)) day1.stops = [];
          day1.stops.unshift(checkinStop);
        }
        if (!Array.isArray(day1.transitConnectors)) day1.transitConnectors = [];
        day1.transitConnectors = day1.transitConnectors.filter(
          (tc) => !(tc.fromId === START_ANCHOR_ID && tc.toId === hubStopId)
        );
        day1.transitConnectors.unshift(
          normalizeTransit({
            fromId: START_ANCHOR_ID,
            toId: hubStopId,
            region: 'home',
            mode: prefMode,
            text: {
              'zh-Hant': `${modeTitleZh}（${homeName || '屋企'} → ${hubName}）`,
              en: `${modeTitleEn} (${homeName || 'Home'} → ${hubName})`
            },
            extraNotes: {
              'zh-Hant': '已套用「我的屋企」設定（建議核對當日頭尾班次與行李時間）。',
              en: 'Applied from Saved Home Profile — verify live departures & luggage buffer.'
            },
            duration: { 'zh-Hant': '約 60 分鐘', en: '~60 min' },
            durationMin: 60
          })
        );
      }
      reconcileDayTransits(day1);
      changed = true;
    }
  }

  if (applyReturn) {
    const lastDay = trip.days[trip.days.length - 1];
    if (lastDay) {
      lastDay.endAnchor = deepClone(homeAnchorObj);
      if (hubName) {
        const hasHomeReturnStop = (lastDay.stops || []).some((s) => s && s.region === 'home');
        let retStopId = hasHomeReturnStop
          ? lastDay.stops.filter((s) => s && s.region === 'home').slice(-1)[0].id
          : '';
        if (!hasHomeReturnStop) {
          retStopId = `d${lastDay.dayNumber}-home-hub-return`;
          const retStop = normalizeStop({
            id: retStopId,
            region: 'home',
            title: {
              'zh-Hant': `返抵 ${hubName}（入境取行李）`,
              en: `Arrive ${hubName} (Immigration & Baggage)`
            },
            subtitle: {
              'zh-Hant': `轉乘${modeTitleZh}返回「${homeName || '屋企'}」`,
              en: `Transfer via ${modeTitleEn} back to ${homeName || 'Home'}`
            },
            nativeName: hubName,
            nativeAddress: hubAddress,
            category: 'other',
            kind: 'logistics',
            feeType: 'free',
            costStatus: 'free',
            includeInTripBudget: false,
            duration: { 'zh-Hant': '約 45 分鐘', en: '~45 min' },
            lat: hubLat,
            lng: hubLng,
            locationStatus: hubLat != null && hubLng != null ? 'pinned' : 'unpinned'
          });
          if (!Array.isArray(lastDay.stops)) lastDay.stops = [];
          lastDay.stops.push(retStop);
        }
        if (!Array.isArray(lastDay.transitConnectors)) lastDay.transitConnectors = [];
        lastDay.transitConnectors = lastDay.transitConnectors.filter(
          (tc) => !(tc.fromId === retStopId && tc.toId === END_ANCHOR_ID)
        );
        lastDay.transitConnectors.push(
          normalizeTransit({
            fromId: retStopId,
            toId: END_ANCHOR_ID,
            region: 'home',
            mode: prefMode,
            text: {
              'zh-Hant': `${modeTitleZh}（${hubName} → ${homeName || '屋企'}）`,
              en: `${modeTitleEn} (${hubName} → ${homeName || 'Home'})`
            },
            extraNotes: {
              'zh-Hant': '已套用「我的屋企」設定返家路線。',
              en: 'Applied from Saved Home Profile return route.'
            },
            duration: { 'zh-Hant': '約 65 分鐘', en: '~65 min' },
            durationMin: 65
          })
        );
      }
      reconcileDayTransits(lastDay);
      changed = true;
    }
  }

  return changed;
}

/**
 * Update a bilingual text field cleanly:
 * - For newly created items (or when both languages were identical), keep both languages synced
 *   so manual entries render cleanly in both zh-Hant and en.
 * - For existing bilingual items with distinct translations, update only the active language
 *   without wiping out the other language.
 */
export function updateBiText(existing, newValue, activeLang) {
  const val = String(newValue == null ? '' : newValue).trim();
  const lang = activeLang === 'en' ? 'en' : 'zh-Hant';
  const other = lang === 'en' ? 'zh-Hant' : 'en';

  if (existing == null || existing === '') {
    return { 'zh-Hant': val, en: val };
  }
  if (typeof existing === 'string') {
    return { 'zh-Hant': val, en: val };
  }
  const curActive = String(existing[lang] || '').trim();
  const curOther = String(existing[other] || '').trim();
  if (!curOther || curActive === curOther) {
    return { 'zh-Hant': val, en: val };
  }
  return {
    ...existing,
    [lang]: val
  };
}

/**
 * Remove stale transitConnectors whose (fromId, toId) no longer match any adjacent
 * pair of stops in day.stops (e.g., after inserting, deleting, reordering, or moving a stop).
 */
export function reconcileDayTransits(day) {
  if (!day || !Array.isArray(day.transitConnectors)) return;
  const stops = Array.isArray(day.stops) ? day.stops : [];
  const validPairs = new Set();
  for (let i = 0; i < stops.length - 1; i++) {
    validPairs.add(`${stops[i].id}::${stops[i + 1].id}`);
  }
  if (stops.length > 0) {
    validPairs.add(`${START_ANCHOR_ID}::${stops[0].id}`);
    validPairs.add(`${stops[stops.length - 1].id}::${END_ANCHOR_ID}`);
  }
  day.transitConnectors = day.transitConnectors.filter(
    (tc) => tc && validPairs.has(`${tc.fromId}::${tc.toId}`)
  );
}

/**
 * Repeatable / Reusable Places helpers:
 * Stops sharing the same `placeId` represent multiple visits to the same Directory place.
 */
export function getStopPlaceKey(stop) {
  if (!stop) return '';
  return String(stop.placeId || stop.id || '');
}

export function findScheduledOccurrences(trip, placeKey) {
  if (!trip || !placeKey) return [];
  const out = [];
  (trip.days || []).forEach((day) => {
    (day.stops || []).forEach((stop, index) => {
      if (getStopPlaceKey(stop) === placeKey) {
        out.push({ day, stop, index });
      }
    });
  });
  return out;
}

export function createOccurrenceFromPlace(sourceStop, { startMin = null, endMin = null, asConfirmed = true } = {}) {
  const placeKey = getStopPlaceKey(sourceStop) || ('place-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));
  if (sourceStop && !sourceStop.placeId) {
    sourceStop.placeId = placeKey;
  }
  const copy = deepClone(sourceStop || {});
  copy.id = 'stop-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  copy.placeId = placeKey;
  copy.status = 'pending';
  copy.kind = asConfirmed
    ? (copy.category === 'restaurant' ? 'meal' : (copy.category === 'other' ? 'logistics' : 'core'))
    : 'optional';
  copy.startMin = typeof startMin === 'number' && Number.isFinite(startMin) ? startMin : null;
  copy.endMin = typeof endMin === 'number' && Number.isFinite(endMin) && (copy.startMin == null || endMin > copy.startMin)
    ? endMin
    : (copy.startMin != null ? Math.min(1439, copy.startMin + 60) : null);
  copy.timeSlot = '';
  if (copy.startMin != null && copy.endMin != null && copy.endMin > copy.startMin) {
    const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    copy.timeSlot = `${fmt(copy.startMin)}–${fmt(copy.endMin)}`;
  }
  // Keep shared place details (title, subtitle, category, nativeName, nativeAddress, lat/lng, hours, links, photos, notes)
  // Reset visit-specific actual spend so repeating a place doesn't double-count an already-paid ticket accidentally
  copy.actualCostLocal = null;
  copy.actualCostHome = null;
  return normalizeStop(copy);
}

export function createOccurrenceFromHotel(hotel, { startMin = null, endMin = null, asConfirmed = true } = {}) {
  const h = hotel || {};
  const base = normalizeStop({
    id: 'hotel-base',
    placeId: 'hotel-base',
    title: h.name || { 'zh-Hant': '住宿酒店', en: 'Hotel' },
    subtitle: h.roomType || { 'zh-Hant': '', en: '' },
    nativeName: h.nativeName || '',
    nativeAddress: h.nativeAddress || '',
    mapQuery: h.mapQuery || h.nativeAddress || h.nativeName || '',
    category: 'hotel',
    kind: asConfirmed ? 'core' : 'optional',
    feeType: 'free',
    costStatus: 'free',
    includeInTripBudget: false,
    lat: typeof h.lat === 'number' ? h.lat : null,
    lng: typeof h.lng === 'number' ? h.lng : null,
    locationStatus: typeof h.lat === 'number' && typeof h.lng === 'number' ? 'pinned' : 'unpinned',
    photos: Array.isArray(h.photos) ? deepClone(h.photos) : []
  });
  return createOccurrenceFromPlace(base, { startMin, endMin, asConfirmed });
}

export function syncSharedPlaceFields(trip, sourceStop) {
  if (!trip || !sourceStop || !sourceStop.placeId) return 0;
  const key = String(sourceStop.placeId);
  let synced = 0;
  const applyShared = (target) => {
    if (!target || target.id === sourceStop.id) return;
    if (getStopPlaceKey(target) !== key) return;
    target.placeId = key;
    target.title = deepClone(sourceStop.title);
    target.subtitle = deepClone(sourceStop.subtitle);
    target.category = sourceStop.category;
    target.nativeName = sourceStop.nativeName;
    target.nativeAddress = sourceStop.nativeAddress;
    target.mapQuery = sourceStop.mapQuery;
    target.lat = sourceStop.lat;
    target.lng = sourceStop.lng;
    target.locationStatus = sourceStop.locationStatus;
    target.hours = sourceStop.hours ? deepClone(sourceStop.hours) : null;
    target.links = Array.isArray(sourceStop.links) ? deepClone(sourceStop.links) : [];
    target.photos = Array.isArray(sourceStop.photos) ? deepClone(sourceStop.photos) : [];
    synced += 1;
  };
  (trip.days || []).forEach((d) => (d.stops || []).forEach(applyShared));
  (trip.unassignedPlaces || []).forEach(applyShared);
  return synced;
}

export function redateTripDays(trip, newStartDateIso) {
  if (!trip || !newStartDateIso || !/^\d{4}-\d{2}-\d{2}$/.test(newStartDateIso)) return;
  const startDt = new Date(newStartDateIso + 'T00:00:00Z');
  if (Number.isNaN(startDt.getTime())) return;
  const wdEn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const wdTc = ['日', '一', '二', '三', '四', '五', '六'];
  const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  (trip.days || []).forEach((d, i) => {
    const dt = new Date(startDt.getTime() + i * 86400000);
    const m = dt.getUTCMonth();
    const dayNum = dt.getUTCDate();
    const w = dt.getUTCDay();
    d.dateIso = dt.toISOString().slice(0, 10);
    d.dateLabel = {
      'zh-Hant': `${m + 1}月${dayNum}日（${wdTc[w]}）`,
      en: `${wdEn[w]} ${dayNum} ${monthsEn[m]}`
    };
  });
}

export function normalizeTrip(rawTrip, opts = {}) {
  const nowIso = new Date().toISOString();
  const src = deepClone(rawTrip || {});

  // Unwrap v1 state backup if someone imports a v1 backup file directly
  if (src.state && Array.isArray(src.state.days) && !Array.isArray(src.days)) {
    src.days = src.state.days;
    src.candidatePool = src.state.candidatePool || [];
    src.checklist = src.state.checklist || [];
    if (src.state.fxRate) {
      src.destination = src.destination || {};
      src.destination.fxLocalPerHome = src.state.fxRate;
    }
  }

  const days = Array.isArray(src.days)
    ? src.days
        .filter((d) => d && typeof d === 'object')
        .map((d, idx) => ({
          id: d.id ? String(d.id) : `day-${idx + 1}`,
          dayNumber: Number(d.dayNumber || idx + 1),
          dateIso: typeof d.dateIso === 'string' ? d.dateIso : '',
          dateLabel: d.dateLabel || { 'zh-Hant': `第 ${idx + 1} 天`, en: `Day ${idx + 1}` },
          zone: d.zone || { 'zh-Hant': '', en: '' },
          theme: d.theme || { 'zh-Hant': '', en: '' },
          passBadge: d.passBadge || null,
          fallback: d.fallback || null,
          startAnchor: normalizeAnchor(d.startAnchor),
          endAnchor: normalizeAnchor(d.endAnchor),
          stops: Array.isArray(d.stops) ? d.stops.filter((s) => s && typeof s === 'object').map(normalizeStop) : [],
          transitConnectors: Array.isArray(d.transitConnectors)
            ? d.transitConnectors.filter((tc) => tc && typeof tc === 'object').map(normalizeTransit)
            : []
        }))
    : [];

  const poolSource = Array.isArray(src.unassignedPlaces)
    ? src.unassignedPlaces
    : (Array.isArray(src.candidatePool) ? src.candidatePool : []);

  const mapProviders = Array.isArray(src.mapProviders) && src.mapProviders.length
    ? src.mapProviders
    : [
        {
          id: 'google',
          label: { 'zh-Hant': 'Google 地圖', en: 'Google Maps' },
          urlTemplate: 'https://www.google.com/maps/search/?api=1&query={query}'
        }
      ];

  const hotel = src.hotel || {
    name: { 'zh-Hant': '待定酒店', en: 'Hotel TBD' },
    nativeName: '',
    nativeAddress: '',
    addressEn: '',
    roomType: { 'zh-Hant': '', en: '' },
    nights: Math.max(1, days.length - 1),
    status: { 'zh-Hant': '待確認', en: 'Pending' },
    paidHome: 0,
    mapQuery: ''
  };
  const hotelHasGps = typeof hotel.lat === 'number' && typeof hotel.lng === 'number';
  hotel.lat = hotelHasGps ? hotel.lat : null;
  hotel.lng = hotelHasGps ? hotel.lng : null;
  hotel.locationStatus = hotel.locationStatus || (hotelHasGps ? 'pinned' : 'unpinned');
  hotel.bookingRef = hotel.bookingRef || '';
  hotel.attachments = Array.isArray(hotel.attachments) ? hotel.attachments : [];
  hotel.qrCodes = Array.isArray(hotel.qrCodes) ? hotel.qrCodes : [];
  hotel.photos = Array.isArray(hotel.photos)
    ? hotel.photos
        .filter((p) => p && (p.attachmentId || p.id))
        .map((p) => ({
          id: p.id || p.attachmentId,
          attachmentId: p.attachmentId || p.id,
          caption: p.caption || '',
          isCover: Boolean(p.isCover),
          crop: normalizePhotoCrop(p.crop)
        }))
    : [];

  const startDateIso = src.startDateIso || (days[0] && days[0].dateIso) || nowIso.slice(0, 10);
  const slug = String(src.slug || ('trip-' + Date.now())).trim() || ('trip-' + Date.now());
  const id = opts.forceNewId
    ? ('trip-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6))
    : (String(src.id || slug).trim() || slug);

  const rawFlights = src.flights && typeof src.flights === 'object' ? src.flights : {};
  const normalizedFlights = Object.assign(
    {
      transportMode: 'plane',
      status: { 'zh-Hant': '待預訂', en: 'Pending' },
      paidHome: 0,
      ref: '',
      pin: '',
      legs: [],
      attachments: [],
      qrCodes: []
    },
    rawFlights
  );
  normalizedFlights.transportMode = normalizeTransportMode(normalizedFlights.transportMode, 'plane');
  normalizedFlights.legs = Array.isArray(normalizedFlights.legs)
    ? normalizedFlights.legs
        .filter((lg) => lg && typeof lg === 'object')
        .map((lg) => ({
          ...lg,
          transportMode: lg.transportMode ? normalizeTransportMode(lg.transportMode, normalizedFlights.transportMode) : null
        }))
    : [];

  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    slug,
    filePrefix: src.filePrefix || slug,
    defaultLang: src.defaultLang || 'zh-Hant',
    createdAt: opts.createdAt || src.createdAt || nowIso,
    updatedAt: opts.updatedAt || src.updatedAt || nowIso,
    lastExportedAt: opts.lastExportedAt !== undefined ? opts.lastExportedAt : (src.lastExportedAt || null),
    dirtySinceExport: opts.dirtySinceExport !== undefined ? opts.dirtySinceExport : Boolean(src.dirtySinceExport),
    startDateIso,
    title: src.title || { 'zh-Hant': '新旅程', en: 'New Trip' },
    shortTitle: src.shortTitle || src.title || { 'zh-Hant': '新旅程', en: 'New Trip' },
    dateRange: src.dateRange || { 'zh-Hant': startDateIso, en: startDateIso },
    pax: Number(src.pax || 2),
    home: Object.assign({ currency: 'HKD', symbol: 'HK$', timezone: 'HKT', utcOffset: 8 }, src.home || {}),
    destination: Object.assign(
      {
        city: { 'zh-Hant': '', en: '' },
        country: { 'zh-Hant': '', en: '' },
        currency: 'JPY',
        symbol: '¥',
        fxLocalPerHome: 20,
        quickCalcPresets: [1000, 3000, 5000, 10000],
        timezone: 'Local',
        utcOffset: 9,
        nativeLangLabel: { 'zh-Hant': '當地語言', en: 'Local' },
        speechLocale: 'en-US',
        coordinates: { lat: 35.6762, lng: 139.6503 }
      },
      src.destination || {}
    ),
    fxRate: Number(src.fxRate || (src.destination && src.destination.fxLocalPerHome) || 1),
    displayCurrency: src.displayCurrency || 'home',
    defaultMapProvider: src.defaultMapProvider || 'google',
    mapProviders,
    flights: normalizedFlights,
    hotel,
    passes: Array.isArray(src.passes)
      ? src.passes.filter((p) => p && typeof p === 'object').map((p) => Object.assign({ attachments: [], qrCodes: [] }, p))
      : [],
    budget: Object.assign({ coreTargetHome: 0, note: { 'zh-Hant': '', en: '' }, optionalAddOnNote: null, fixedItems: [] }, src.budget || {}),
    weather: Object.assign(
      {
        seasonalTempHighC: 20,
        seasonalTempLowC: 12,
        windchillRange: { 'zh-Hant': '', en: '' },
        sunrise: '06:30',
        sunset: '18:00',
        summary: { 'zh-Hant': '尚未填寫季節氣候參考，可連線更新即時預報。', en: 'No seasonal notes yet — refresh live forecast when online.' },
        packingCues: []
      },
      src.weather || {}
    ),
    days,
    unassignedPlaces: poolSource.filter((s) => s && typeof s === 'object').map(normalizeStop),
    checklist: Array.isArray(src.checklist) ? src.checklist.filter((c) => c && typeof c === 'object') : [],
    phrasebook: Array.isArray(src.phrasebook) ? src.phrasebook.filter((p) => p && typeof p === 'object') : [],
    attachments: Array.isArray(src.attachments) ? src.attachments : [],
    calcLocalVal: Number(src.calcLocalVal || ((src.destination && src.destination.quickCalcPresets && src.destination.quickCalcPresets[1]) || 10000))
  };
}

export function createBlankTrip({ title, city, startDateIso, numDays, currency, fxRate, pax }) {
  const count = Math.max(1, Math.min(30, Number(numDays || 4)));
  const start = startDateIso || new Date().toISOString().slice(0, 10);
  const startDt = new Date(start + 'T00:00:00Z');
  const wdEn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const wdTc = ['日', '一', '二', '三', '四', '五', '六'];
  const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const days = [];
  for (let i = 0; i < count; i++) {
    const dt = new Date(startDt.getTime() + i * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    const m = dt.getUTCMonth();
    const d = dt.getUTCDate();
    const w = dt.getUTCDay();
    days.push({
      id: `day-${i + 1}`,
      dayNumber: i + 1,
      dateIso: iso,
      dateLabel: {
        'zh-Hant': `${m + 1}月${d}日（${wdTc[w]}）`,
        en: `${wdEn[w]} ${d} ${monthsEn[m]}`
      },
      zone: { 'zh-Hant': city || '市區探索', en: city || 'City Exploration' },
      theme: { 'zh-Hant': '自由安排行程', en: 'Open Itinerary Day' },
      passBadge: null,
      fallback: null,
      stops: [],
      transitConnectors: []
    });
  }

  const endDt = new Date(startDt.getTime() + (count - 1) * 86400000);
  const dateRangeEn = `${startDt.getUTCDate()} ${monthsEn[startDt.getUTCMonth()]} – ${endDt.getUTCDate()} ${monthsEn[endDt.getUTCMonth()]} ${endDt.getUTCFullYear()} · ${pax || 2} Adults`;
  const dateRangeTc = `${startDt.getUTCMonth() + 1}月${startDt.getUTCDate()}日 – ${endDt.getUTCMonth() + 1}月${endDt.getUTCDate()}日 · ${pax || 2}位成人`;

  const slugBase = String(city || title || 'trip')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'trip';

  const cur = String(currency || 'JPY').toUpperCase().slice(0, 5);
  const fx = Number(fxRate || 20) > 0 ? Number(fxRate || 20) : 20;

  // Pick sensible initial city coordinates so a brand-new trip with 0 pins never centers on (0, 0)
  const cityLookup = [
    { keys: ['busan', '釜山'], lat: 35.1796, lng: 129.0756 },
    { keys: ['seoul', '首爾'], lat: 37.5665, lng: 126.978 },
    { keys: ['jeju', '濟州'], lat: 33.4996, lng: 126.5312 },
    { keys: ['kyoto', '京都'], lat: 35.0116, lng: 135.7681 },
    { keys: ['osaka', '大阪'], lat: 34.6937, lng: 135.5023 },
    { keys: ['tokyo', '東京'], lat: 35.6762, lng: 139.6503 },
    { keys: ['sapporo', 'hokkaido', '札幌', '北海道'], lat: 43.0618, lng: 141.3545 },
    { keys: ['fukuoka', '福岡'], lat: 33.5902, lng: 130.4017 },
    { keys: ['taipei', '台北', '臺北'], lat: 25.033, lng: 121.5654 },
    { keys: ['bangkok', '曼谷'], lat: 13.7563, lng: 100.5018 },
    { keys: ['singapore', '新加坡'], lat: 1.3521, lng: 103.8198 },
    { keys: ['hong kong', '香港'], lat: 22.3193, lng: 114.1694 },
    { keys: ['london', '倫敦'], lat: 51.5074, lng: -0.1278 },
    { keys: ['paris', '巴黎'], lat: 48.8566, lng: 2.3522 },
    { keys: ['sydney', '雪梨', '悉尼'], lat: -33.8688, lng: 151.2093 }
  ];
  const citySearch = `${city || ''} ${title || ''}`.toLowerCase();
  const matchedCity = cityLookup.find((c) => c.keys.some((k) => citySearch.includes(k)));
  const initialCoords = matchedCity ? { lat: matchedCity.lat, lng: matchedCity.lng } : { lat: 22.3193, lng: 114.1694 };

  return normalizeTrip(
    {
      id: `trip-${slugBase}-${Date.now()}`,
      slug: `${slugBase}-${start.slice(0, 4)}`,
      title: { 'zh-Hant': title || '新旅程', en: title || 'New Trip' },
      shortTitle: { 'zh-Hant': title || city || '新旅程', en: title || city || 'New Trip' },
      dateRange: { 'zh-Hant': dateRangeTc, en: dateRangeEn },
      startDateIso: start,
      pax: Number(pax || 2),
      defaultMapProvider: 'google',
      destination: {
        city: { 'zh-Hant': city || '', en: city || '' },
        country: { 'zh-Hant': '', en: '' },
        currency: cur,
        symbol: cur,
        fxLocalPerHome: fx,
        quickCalcPresets: fx >= 50 ? [10000, 30000, 50000, 100000] : [500, 1000, 3000, 10000],
        timezone: 'Local',
        utcOffset: 8,
        nativeLangLabel: { 'zh-Hant': '當地語言', en: 'Local' },
        speechLocale: 'en-US',
        coordinates: initialCoords
      },
      fxRate: fx,
      days,
      unassignedPlaces: [],
      checklist: [],
      phrasebook: [],
      dirtySinceExport: true
    },
    { dirtySinceExport: true }
  );
}
