// ============================================================================
// Travel Studio v3 — Google Maps (.kml) Exporter for Google My Maps
// Respects Google My Maps' 10-layer (Folder) cap gracefully for 10+ day trips,
// uses distinct category icons/colors (Hotel, Restaurant, Play/Activities,
// Other), includes day route paths, clock times, addresses, and notes.
// ============================================================================

import { bi, categoryLabel, ui } from './i18n.js';
import { getStopClockRange } from './format.js';
import { isValidLatLng } from './places.js';
import { END_ANCHOR_ID, resolveDayAnchor, START_ANCHOR_ID } from './schema.js';
import { getAllRouteCache, saveRouteCache } from './db.js';

export const MAX_MY_MAPS_LAYERS = 10;
const OSRM_DRIVING_URL = 'https://router.project-osrm.org/route/v1/driving';
const OSRM_FOOT_URL = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';

export function routePairKey(fromCoord, toCoord, profile = 'driving') {
  return `osrm:${profile}:${fromCoord[0].toFixed(5)},${fromCoord[1].toFixed(5)}->${toCoord[0].toFixed(5)},${toCoord[1].toFixed(5)}`;
}

function modeToStyleKind(mode) {
  if (mode === 'walk') return 'walk';
  if (mode === 'metro' || mode === 'subway' || mode === 'train') return 'rail';
  return 'road';
}

function resolveConnectorStyleKind(tc) {
  if (tc && Array.isArray(tc.segments) && tc.segments.length) {
    const nonWalk = tc.segments.find((s) => s && s.mode && s.mode !== 'walk');
    return modeToStyleKind((nonWalk && nonWalk.mode) || tc.segments[0].mode || tc.mode || 'bus');
  }
  return modeToStyleKind((tc && tc.mode) || 'bus');
}

export function collectDayRouteSegments(trip, day, dayIndex, { region = 'destination' } = {}) {
  const allDays = (trip && trip.days) || [];
  const tcs = Array.isArray(day && day.transitConnectors) ? day.transitConnectors : [];
  const targetRegion = region === 'home' ? 'home' : 'destination';
  const epRegion = (ep) => ((ep && (ep.region === 'home' || ep.anchorType === 'home')) ? 'home' : 'destination');
  const pinnedStops = ((day && day.stops) || []).filter((s) => isValidLatLng(s.lat, s.lng) && epRegion(s) === targetRegion);
  const out = [];

  const pushSeg = (styleKind, from, to) => {
    const profile = styleKind === 'walk' ? 'foot' : (styleKind === 'road' ? 'driving' : null);
    const key = profile ? routePairKey(from, to, profile) : null;
    out.push({ dayId: day.id, dayIndex, styleKind, profile, key, from, to });
  };

  if (!pinnedStops.length) return out;

  const pushConnectorRoute = (tc, fromPt, toPt) => {
    const mainStyle = resolveConnectorStyleKind(tc);
    const rawSegs = tc && Array.isArray(tc.segments) ? tc.segments : [];
    const segsWithSt = [];
    rawSegs.forEach((seg) => {
      if (!seg || typeof seg !== 'object') return;
      const sb = seg.boardingStation && isValidLatLng(seg.boardingStation.lat, seg.boardingStation.lng) ? seg.boardingStation : null;
      const sa = seg.alightingStation && isValidLatLng(seg.alightingStation.lat, seg.alightingStation.lng) ? seg.alightingStation : null;
      if (sb || sa) segsWithSt.push({ seg, sb, sa });
    });

    if (segsWithSt.length > 0) {
      let cursorPt = fromPt;
      segsWithSt.forEach(({ seg, sb, sa }) => {
        const segStyle = modeToStyleKind(seg.mode || (tc && tc.mode) || 'bus');
        if (sb) {
          const bPt = [sb.lng, sb.lat];
          pushSeg('walk', cursorPt, bPt);
          cursorPt = bPt;
        }
        if (sa) {
          const aPt = [sa.lng, sa.lat];
          pushSeg(segStyle === 'walk' ? 'rail' : segStyle, cursorPt, aPt);
          cursorPt = aPt;
        }
      });
      const last = segsWithSt[segsWithSt.length - 1];
      pushSeg(last && !last.sa ? modeToStyleKind(last.seg.mode || 'bus') : 'walk', cursorPt, toPt);
      return;
    }

    const bs = tc && tc.boardingStation && isValidLatLng(tc.boardingStation.lat, tc.boardingStation.lng) ? tc.boardingStation : null;
    const as = tc && tc.alightingStation && isValidLatLng(tc.alightingStation.lat, tc.alightingStation.lng) ? tc.alightingStation : null;
    if (bs && as) {
      const bsPt = [bs.lng, bs.lat];
      const asPt = [as.lng, as.lat];
      pushSeg('walk', fromPt, bsPt);
      pushSeg(mainStyle === 'walk' ? 'rail' : mainStyle, bsPt, asPt);
      pushSeg('walk', asPt, toPt);
    } else if (bs) {
      const bsPt = [bs.lng, bs.lat];
      pushSeg('walk', fromPt, bsPt);
      pushSeg(mainStyle, bsPt, toPt);
    } else if (as) {
      const asPt = [as.lng, as.lat];
      pushSeg(mainStyle, fromPt, asPt);
      pushSeg('walk', asPt, toPt);
    } else {
      pushSeg(mainStyle, fromPt, toPt);
    }
  };

  const startAnchor = resolveDayAnchor(trip, day, dayIndex, allDays.length, 'start');
  if (
    startAnchor &&
    !startAnchor.redundantWithAdjacent &&
    isValidLatLng(startAnchor.lat, startAnchor.lng) &&
    epRegion(startAnchor) === targetRegion
  ) {
    const tcStart = tcs.find((x) => x.fromId === START_ANCHOR_ID && x.toId === pinnedStops[0].id) || null;
    pushConnectorRoute(tcStart, [startAnchor.lng, startAnchor.lat], [pinnedStops[0].lng, pinnedStops[0].lat]);
  }

  for (let i = 0; i < pinnedStops.length - 1; i += 1) {
    const a = pinnedStops[i];
    const b = pinnedStops[i + 1];
    const tc = tcs.find((x) => x.fromId === a.id && x.toId === b.id) || null;
    pushConnectorRoute(tc, [a.lng, a.lat], [b.lng, b.lat]);
  }

  const endAnchor = resolveDayAnchor(trip, day, dayIndex, allDays.length, 'end');
  if (
    endAnchor &&
    !endAnchor.redundantWithAdjacent &&
    isValidLatLng(endAnchor.lat, endAnchor.lng) &&
    epRegion(endAnchor) === targetRegion
  ) {
    const lastStop = pinnedStops[pinnedStops.length - 1];
    const tcEnd = tcs.find((x) => x.fromId === lastStop.id && x.toId === END_ANCHOR_ID) || null;
    pushConnectorRoute(tcEnd, [lastStop.lng, lastStop.lat], [endAnchor.lng, endAnchor.lat]);
  }

  return out;
}

export async function loadRouteCacheMap() {
  const map = new Map();
  try {
    const records = await getAllRouteCache();
    records.forEach((rec) => {
      if (rec && rec.key && Array.isArray(rec.coordinates) && rec.coordinates.length >= 2) {
        map.set(rec.key, rec.coordinates);
      }
    });
  } catch {}
  return map;
}

export async function fetchMissingKmlRoadRoutes(trip, existingMap = null, { includeHomeFolder = false } = {}) {
  const cacheMap = existingMap instanceof Map ? existingMap : await loadRouteCacheMap();
  const seen = new Set();
  const missing = [];
  const regions = includeHomeFolder ? ['destination', 'home'] : ['destination'];

  ((trip && trip.days) || []).forEach((day, idx) => {
    regions.forEach((reg) => {
      collectDayRouteSegments(trip, day, idx, { region: reg }).forEach((seg) => {
        if (!seg.key || !seg.profile) return;
        if (cacheMap.has(seg.key) || seen.has(seg.key)) return;
        const diff = Math.abs(seg.from[0] - seg.to[0]) + Math.abs(seg.from[1] - seg.to[1]);
        if (diff <= 0.00015) return;
        seen.add(seg.key);
        missing.push(seg);
      });
    });
  });

  if (!missing.length) return { fetched: 0, totalMissing: 0, cacheMap };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { fetched: 0, totalMissing: missing.length, offline: true, cacheMap };
  }

  let fetched = 0;
  for (let i = 0; i < missing.length; i += 2) {
    const batch = missing.slice(i, i + 2);
    await Promise.all(
      batch.map(async (seg) => {
        const base = seg.profile === 'foot' ? OSRM_FOOT_URL : OSRM_DRIVING_URL;
        const url = `${base}/${seg.from[0].toFixed(6)},${seg.from[1].toFixed(6)};${seg.to[0].toFixed(6)},${seg.to[1].toFixed(6)}?overview=full&geometries=geojson`;
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
        try {
          const resp = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
          if (!resp.ok) return;
          const data = await resp.json();
          const coords = data && data.routes && data.routes[0] && data.routes[0].geometry && data.routes[0].geometry.coordinates;
          if (Array.isArray(coords) && coords.length >= 2) {
            cacheMap.set(seg.key, coords);
            await saveRouteCache(seg.key, coords).catch(() => {});
            fetched += 1;
          }
        } catch {
          // Graceful straight-line fallback
        } finally {
          if (timer) clearTimeout(timer);
        }
      })
    );
    if (i + 2 < missing.length) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  return { fetched, totalMissing: missing.length, cacheMap };
}

// Wanderlog-style vibrant day hex palette (shared with js/map.js)
export const DAY_PALETTE_HEX = [
  '#0D9488', // Day 1: Coastal Teal
  '#2563EB', // Day 2: Royal Cobalt
  '#D97706', // Day 3: Warm Amber
  '#7C3AED', // Day 4: Deep Violet
  '#E11D48', // Day 5: Editorial Rose
  '#059669', // Day 6: Emerald Green
  '#0284C7', // Day 7: Sky Cerulean
  '#C026D3'  // Day 8: Magenta Berry
];

export function getDayColorHex(dayIndex) {
  return DAY_PALETTE_HEX[((dayIndex % DAY_PALETTE_HEX.length) + DAY_PALETTE_HEX.length) % DAY_PALETTE_HEX.length];
}

// Convert #RRGGBB to KML aabbggrr format
function hexToKmlColor(hex, alphaHex = 'ff') {
  const clean = String(hex || '#003747').replace('#', '');
  if (clean.length !== 6) return `${alphaHex}473700`;
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `${alphaHex}${b}${g}${r}`.toLowerCase();
}

function xmlEsc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cdataSafe(str) {
  return String(str == null ? '' : str).replace(/\]\]>/g, ']]]]><![CDATA[>');
}

function buildStopDescription(stop, day, lang) {
  const lines = [];
  const clock = getStopClockRange(stop);
  const cat = categoryLabel(lang, stop.category || 'activity');
  if (day) {
    lines.push(`${ui(lang, 'dayPrefix')}${day.dayNumber}${ui(lang, 'daySuffix')}${day.dateIso ? ` (${day.dateIso})` : ''}`);
  }
  if (clock) lines.push(`${lang === 'zh-Hant' ? '時間' : 'Time'}: ${clock}`);
  lines.push(`${lang === 'zh-Hant' ? '分類' : 'Category'}: ${cat}`);
  if (stop.nativeName) lines.push(`${lang === 'zh-Hant' ? '當地名稱' : 'Native Name'}: ${stop.nativeName}`);
  if (stop.nativeAddress) lines.push(`${lang === 'zh-Hant' ? '地址' : 'Address'}: ${stop.nativeAddress}`);
  if (stop.bookingRef) lines.push(`Ref: ${stop.bookingRef}`);
  if (stop.hours && bi(stop.hours, lang)) {
    lines.push(`${ui(lang, 'hoursLabel')} ${bi(stop.hours, lang)}`);
  }
  if (stop.notes && bi(stop.notes, lang)) {
    lines.push('');
    lines.push(bi(stop.notes, lang));
  }
  if (stop.userNotes) {
    lines.push('');
    lines.push(`${ui(lang, 'userNotesLabel')}: ${stop.userNotes}`);
  }
  return lines.join('\n');
}

function buildCategoryStylesXml() {
  const styles = [
    {
      id: 'cat-hotel',
      color: hexToKmlColor('#0F4C75'),
      icon: 'https://maps.google.com/mapfiles/kml/shapes/lodging.png'
    },
    {
      id: 'cat-restaurant',
      color: hexToKmlColor('#D97706'),
      icon: 'https://maps.google.com/mapfiles/kml/shapes/dining.png'
    },
    {
      id: 'cat-activity',
      color: hexToKmlColor('#059669'),
      icon: 'https://maps.google.com/mapfiles/kml/shapes/star.png'
    },
    {
      id: 'cat-other',
      color: hexToKmlColor('#475569'),
      icon: 'https://maps.google.com/mapfiles/kml/shapes/placemark_circle.png'
    }
  ];

  const catXml = styles
    .map(
      (s) =>
        `  <Style id="${s.id}">\n` +
        `    <IconStyle>\n` +
        `      <color>${s.color}</color>\n` +
        `      <scale>1.1</scale>\n` +
        `      <Icon><href>${s.icon}</href></Icon>\n` +
        `    </IconStyle>\n` +
        `    <LabelStyle><scale>0.85</scale></LabelStyle>\n` +
        `  </Style>`
    )
    .join('\n');

  const routeXml = DAY_PALETTE_HEX.map(
    (hex, idx) =>
      `  <Style id="route-day-${idx}">\n` +
      `    <LineStyle>\n` +
      `      <color>${hexToKmlColor(hex, 'dd')}</color>\n` +
      `      <width>4</width>\n` +
      `    </LineStyle>\n` +
      `  </Style>`
  ).join('\n');

  return `${catXml}\n${routeXml}`;
}

/**
 * Partition trip days + hotel/unassigned into <= 10 Google My Maps folders.
 * For 1–9 day trips: 1 folder per day (+ 1 Hotel & Unassigned folder if needed).
 * For 10+ day trips: evenly groups consecutive days into balanced multi-day folders
 * so total layers never exceed Google My Maps' strict 10-layer import limit.
 */
function collectHomeKmlItems(trip) {
  const days = (trip && trip.days) || [];
  const points = [];
  const seenKey = new Set();
  const routeDayIndices = [];

  days.forEach((day, idx) => {
    const startA = resolveDayAnchor(trip, day, idx, days.length, 'start');
    const endA = resolveDayAnchor(trip, day, idx, days.length, 'end');
    const homeStops = (day.stops || []).filter((s) => s && s.region === 'home' && isValidLatLng(s.lat, s.lng));
    const hasHomeStart = Boolean(startA && !startA.redundantWithAdjacent && (startA.region === 'home' || startA.anchorType === 'home') && isValidLatLng(startA.lat, startA.lng));
    const hasHomeEnd = Boolean(endA && !endA.redundantWithAdjacent && (endA.region === 'home' || endA.anchorType === 'home') && isValidLatLng(endA.lat, endA.lng));

    const addPt = (pt, dayObj) => {
      const k = `${Number(pt.lat).toFixed(4)},${Number(pt.lng).toFixed(4)}::${String(pt.nativeName || '')}`;
      if (seenKey.has(k)) return;
      seenKey.add(k);
      points.push({ item: pt, day: dayObj });
    };
    if (hasHomeStart) addPt(startA, day);
    homeStops.forEach((s) => addPt(s, day));
    if (hasHomeEnd) addPt(endA, day);
    if (homeStops.length || hasHomeStart || hasHomeEnd) {
      routeDayIndices.push({ day, dayIndex: idx });
    }
  });

  return { points, routeDayIndices, hasHomeData: points.length > 0 };
}

function buildKmlFolderPlan(trip, lang, { includeHomeFolder = false } = {}) {
  const days = trip.days || [];
  const hotel = trip.hotel && isValidLatLng(trip.hotel.lat, trip.hotel.lng) ? trip.hotel : null;
  const pinnedUnassigned = (trip.unassignedPlaces || []).filter((s) => isValidLatLng(s.lat, s.lng) && s.region !== 'home');
  const hasExtras = Boolean(hotel || pinnedUnassigned.length);
  const homeInfo = collectHomeKmlItems(trip);
  const addHomeFolder = Boolean(includeHomeFolder && homeInfo.hasHomeData);

  const dayEntries = days.map((day, idx) => {
    const destStops = (day.stops || []).filter((s) => s && s.region !== 'home');
    return {
      day,
      dayIndex: idx,
      pinnedStops: destStops.filter((s) => isValidLatLng(s.lat, s.lng)),
      unpinnedCount: destStops.filter((s) => !isValidLatLng(s.lat, s.lng)).length
    };
  });

  const reservedFolders = (hasExtras ? 1 : 0) + (addHomeFolder ? 1 : 0);
  const maxDayFolders = Math.max(1, MAX_MY_MAPS_LAYERS - reservedFolders);
  const folders = [];
  let groupedForLimit = false;

  if (dayEntries.length <= maxDayFolders) {
    dayEntries.forEach((entry) => {
      const d = entry.day;
      const datePart = d.dateIso ? ` (${d.dateIso})` : '';
      const name = `${ui(lang, 'dayPrefix')}${d.dayNumber}${ui(lang, 'daySuffix')}${datePart}`;
      folders.push({
        type: 'days',
        name,
        dayEntries: [entry]
      });
    });
  } else {
    groupedForLimit = true;
    // Evenly distribute N days across maxDayFolders consecutive groups
    const total = dayEntries.length;
    const baseSize = Math.floor(total / maxDayFolders);
    const remainder = total % maxDayFolders;
    let cursor = 0;
    for (let f = 0; f < maxDayFolders; f++) {
      const size = baseSize + (f < remainder ? 1 : 0);
      if (size <= 0) continue;
      const slice = dayEntries.slice(cursor, cursor + size);
      cursor += size;
      const first = slice[0].day;
      const last = slice[slice.length - 1].day;
      const name =
        slice.length === 1
          ? `${ui(lang, 'dayPrefix')}${first.dayNumber}${ui(lang, 'daySuffix')}${first.dateIso ? ` (${first.dateIso})` : ''}`
          : `${ui(lang, 'dayPrefix')}${first.dayNumber}–${last.dayNumber}${ui(lang, 'daySuffix')}${first.dateIso && last.dateIso ? ` (${first.dateIso} ~ ${last.dateIso})` : ''}`;
      folders.push({
        type: 'days',
        name,
        dayEntries: slice
      });
    }
  }

  if (hasExtras) {
    folders.push({
      type: 'extras',
      name: ui(lang, 'kmlExtrasFolder'),
      hotel,
      unassigned: pinnedUnassigned
    });
  }

  if (addHomeFolder) {
    folders.push({
      type: 'home',
      name: ui(lang, 'kmlHomeFolder'),
      homePoints: homeInfo.points,
      routeDayIndices: homeInfo.routeDayIndices
    });
  }

  let totalPinned = (hotel ? 1 : 0) + pinnedUnassigned.length + (addHomeFolder ? homeInfo.points.length : 0);
  let totalUnpinned = (trip.unassignedPlaces || []).filter((s) => s && s.region !== 'home').length - pinnedUnassigned.length;
  dayEntries.forEach((e) => {
    totalPinned += e.pinnedStops.length;
    totalUnpinned += e.unpinnedCount;
  });

  return {
    folders,
    totalPinned,
    totalUnpinned,
    folderCount: folders.length,
    groupedForLimit,
    hasHomeData: homeInfo.hasHomeData
  };
}

export function analyzeKmlExport(trip, lang = 'zh-Hant', routeCacheMap = null, { includeHomeFolder = false } = {}) {
  const plan = buildKmlFolderPlan(trip, lang, { includeHomeFolder });
  let totalRoadLegs = 0;
  let cachedRoadLegs = 0;
  const seenKeys = new Set();
  const regions = includeHomeFolder ? ['destination', 'home'] : ['destination'];

  ((trip && trip.days) || []).forEach((day, idx) => {
    regions.forEach((reg) => {
      collectDayRouteSegments(trip, day, idx, { region: reg }).forEach((seg) => {
        if (!seg.key || !seg.profile) return;
        const diff = Math.abs(seg.from[0] - seg.to[0]) + Math.abs(seg.from[1] - seg.to[1]);
        if (diff <= 0.00015) return;
        totalRoadLegs += 1;
        if (routeCacheMap && routeCacheMap.has(seg.key)) {
          cachedRoadLegs += 1;
        } else {
          seenKeys.add(seg.key);
        }
      });
    });
  });

  return {
    totalPinned: plan.totalPinned,
    totalUnpinned: plan.totalUnpinned,
    folderCount: plan.folderCount,
    groupedForLimit: plan.groupedForLimit,
    hasHomeData: plan.hasHomeData,
    totalRoadLegs,
    cachedRoadLegs,
    missingRoadLegs: Math.max(0, totalRoadLegs - cachedRoadLegs),
    uniqueMissingRoadLegs: seenKeys.size
  };
}

function buildDayKmlRouteCoords(trip, day, dayIndex, routeCacheMap, { region = 'destination' } = {}) {
  const segs = collectDayRouteSegments(trip, day, dayIndex, { region });
  if (!segs.length) return [];
  const merged = [];
  const appendCoord = (pt) => {
    if (!Array.isArray(pt) || pt.length < 2) return;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev[0] - lng) < 1e-6 && Math.abs(prev[1] - lat) < 1e-6) return;
    merged.push([lng, lat]);
  };

  segs.forEach((seg) => {
    const cached = seg.key && routeCacheMap ? routeCacheMap.get(seg.key) : null;
    const pts = Array.isArray(cached) && cached.length >= 2 ? cached : [seg.from, seg.to];
    pts.forEach(appendCoord);
  });

  return merged.map((pt) => `${pt[0].toFixed(6)},${pt[1].toFixed(6)},0`);
}

export function buildTripKmlString(trip, lang = 'zh-Hant', routeCacheMap = null, { includeHomeFolder = false } = {}) {
  const plan = buildKmlFolderPlan(trip, lang, { includeHomeFolder });
  const docTitle = bi(trip.title || trip.shortTitle, lang) || 'Travel Studio Trip';
  const docDesc = `${bi(trip.dateRange, lang) || ''} · Travel Studio v3`;

  const foldersXml = plan.folders
    .map((folder) => {
      const placemarks = [];

      if (folder.type === 'home') {
        (folder.homePoints || []).forEach(({ item, day }) => {
          const title = bi(item.title || item.label, lang) || 'Home';
          const enTitle = bi(item.title || item.label, 'en');
          const label = enTitle && enTitle !== title ? `${title} (${enTitle})` : title;
          placemarks.push(
            `    <Placemark>\n` +
            `      <name>${xmlEsc(label)}</name>\n` +
            `      <description><![CDATA[${cdataSafe(buildStopDescription(item, day, lang))}]]></description>\n` +
            `      <styleUrl>#cat-other</styleUrl>\n` +
            `      <Point><coordinates>${item.lng.toFixed(6)},${item.lat.toFixed(6)},0</coordinates></Point>\n` +
            `    </Placemark>`
          );
        });
        (folder.routeDayIndices || []).forEach(({ day, dayIndex }) => {
          const routeCoords = buildDayKmlRouteCoords(trip, day, dayIndex, routeCacheMap, { region: 'home' });
          if (routeCoords.length >= 2) {
            const routeName = `${ui(lang, 'dayPrefix')}${day.dayNumber}${ui(lang, 'daySuffix')} ${lang === 'zh-Hant' ? '屋企往返路線' : 'Home Route'}`;
            placemarks.push(
              `    <Placemark>\n` +
              `      <name>${xmlEsc(routeName)}</name>\n` +
              `      <styleUrl>#route-day-2</styleUrl>\n` +
              `      <LineString>\n` +
              `        <tessellate>1</tessellate>\n` +
              `        <coordinates>${routeCoords.join(' ')}</coordinates>\n` +
              `      </LineString>\n` +
              `    </Placemark>`
            );
          }
        });
      } else if (folder.type === 'extras') {
        if (folder.hotel) {
          const h = folder.hotel;
          const hName = bi(h.name, lang) || 'Hotel';
          const hDescLines = [
            ui(lang, 'hotelBaseTag'),
            h.nativeName ? `${lang === 'zh-Hant' ? '當地名稱' : 'Native Name'}: ${h.nativeName}` : '',
            h.nativeAddress ? `${lang === 'zh-Hant' ? '地址' : 'Address'}: ${h.nativeAddress}` : '',
            h.bookingRef ? `Ref: ${h.bookingRef}` : ''
          ].filter(Boolean);

          placemarks.push(
            `    <Placemark>\n` +
            `      <name>${xmlEsc(`[Hotel] ${hName}`)}</name>\n` +
            `      <description><![CDATA[${cdataSafe(hDescLines.join('\n'))}]]></description>\n` +
            `      <styleUrl>#cat-hotel</styleUrl>\n` +
            `      <Point><coordinates>${h.lng.toFixed(6)},${h.lat.toFixed(6)},0</coordinates></Point>\n` +
            `    </Placemark>`
          );
        }

        (folder.unassigned || []).forEach((stop) => {
          const cat = ['hotel', 'restaurant', 'activity', 'other'].includes(stop.category) ? stop.category : 'other';
          const title = bi(stop.title, lang);
          const enTitle = bi(stop.title, 'en');
          const label = enTitle && enTitle !== title ? `${title} (${enTitle})` : title;
          placemarks.push(
            `    <Placemark>\n` +
            `      <name>${xmlEsc(label)}</name>\n` +
            `      <description><![CDATA[${cdataSafe(buildStopDescription(stop, null, lang))}]]></description>\n` +
            `      <styleUrl>#cat-${cat}</styleUrl>\n` +
            `      <Point><coordinates>${stop.lng.toFixed(6)},${stop.lat.toFixed(6)},0</coordinates></Point>\n` +
            `    </Placemark>`
          );
        });
      } else {
        folder.dayEntries.forEach((entry) => {
          const d = entry.day;
          const multiDayFolder = folder.dayEntries.length > 1;

          entry.pinnedStops.forEach((stop, stopIdx) => {
            const cat = ['hotel', 'restaurant', 'activity', 'other'].includes(stop.category) ? stop.category : 'activity';
            const title = bi(stop.title, lang);
            const enTitle = bi(stop.title, 'en');
            const prefix = multiDayFolder ? `D${d.dayNumber}-${stopIdx + 1}. ` : `${stopIdx + 1}. `;
            const label = enTitle && enTitle !== title ? `${prefix}${title} (${enTitle})` : `${prefix}${title}`;

            placemarks.push(
              `    <Placemark>\n` +
              `      <name>${xmlEsc(label)}</name>\n` +
              `      <description><![CDATA[${cdataSafe(buildStopDescription(stop, d, lang))}]]></description>\n` +
              `      <styleUrl>#cat-${cat}</styleUrl>\n` +
              `      <Point><coordinates>${stop.lng.toFixed(6)},${stop.lat.toFixed(6)},0</coordinates></Point>\n` +
              `    </Placemark>`
            );
          });

          // Day route LineString path using cached road-following geometry (straight-line fallback if uncached)
          const routeCoords = buildDayKmlRouteCoords(trip, d, entry.dayIndex, routeCacheMap);
          if (routeCoords.length >= 2) {
            const styleIdx = entry.dayIndex % DAY_PALETTE_HEX.length;
            const routeName = `${ui(lang, 'dayPrefix')}${d.dayNumber}${ui(lang, 'daySuffix')} ${lang === 'zh-Hant' ? '路線' : 'Route'}`;
            placemarks.push(
              `    <Placemark>\n` +
              `      <name>${xmlEsc(routeName)}</name>\n` +
              `      <styleUrl>#route-day-${styleIdx}</styleUrl>\n` +
              `      <LineString>\n` +
              `        <tessellate>1</tessellate>\n` +
              `        <coordinates>${routeCoords.join(' ')}</coordinates>\n` +
              `      </LineString>\n` +
              `    </Placemark>`
            );
          }
        });
      }

      return (
        `  <Folder>\n` +
        `    <name>${xmlEsc(folder.name)}</name>\n` +
        `${placemarks.join('\n')}\n` +
        `  </Folder>`
      );
    })
    .join('\n');

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<kml xmlns="http://www.opengis.net/kml/2.2">\n` +
    `<Document>\n` +
    `  <name>${xmlEsc(docTitle)}</name>\n` +
    `  <description>${xmlEsc(docDesc)}</description>\n` +
    `${buildCategoryStylesXml()}\n` +
    `${foldersXml}\n` +
    `</Document>\n` +
    `</kml>\n`
  );
}

export async function exportTripKml(trip, lang = 'zh-Hant', routeCacheMap = null, { includeHomeFolder = false } = {}) {
  if (!trip) return { ok: false, count: 0 };
  const cacheMap = routeCacheMap instanceof Map ? routeCacheMap : await loadRouteCacheMap();
  const stats = analyzeKmlExport(trip, lang, cacheMap, { includeHomeFolder });
  const kmlStr = buildTripKmlString(trip, lang, cacheMap, { includeHomeFolder });
  const filename = `${trip.slug || 'trip'}-google-mymaps.kml`;

  // Native Capacitor Android APK bridge (Filesystem CACHE + native Share Sheet)
  if (
    typeof window !== 'undefined' &&
    window.__TravelStudioNative &&
    typeof window.__TravelStudioNative.shareFile === 'function'
  ) {
    const res = await window.__TravelStudioNative.shareFile({
      filename,
      content: kmlStr,
      mimeType: 'application/vnd.google-earth.kml+xml',
      shareTitle: filename
    });
    return {
      ok: !res || res.ok !== false,
      cancelled: Boolean(res && res.cancelled),
      method: (res && res.method) || 'share',
      ...stats
    };
  }

  const blob = new Blob([kmlStr], { type: 'application/vnd.google-earth.kml+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { ok: true, ...stats };
}
