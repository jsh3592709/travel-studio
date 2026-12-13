// ============================================================================
// Travel Studio v3 — Locally Bundled, Offline-Safe Interactive Map Tab
// Powered by local ./vendor/maplibre-gl.js + free OpenFreeMap vector tiles.
// Keeps the WebGL canvas mounted across pin taps & day-filter switches for
// zero-flicker interactions, with automatic Offline / Airplane Mode fallback.
// ============================================================================

import { bi, biSecondary, categoryIcon, categoryLabel, esc, iconHtml, ui } from './i18n.js';
import {
  buildCropImgStyle,
  buildTransitAtomicSteps,
  formatDurationMins,
  formatPrevStationName,
  formatStationDisplayName,
  formatTransitFare,
  formatTransitSegmentsSummary,
  getCircledNum,
  getContrastTextColor,
  getScheduledDepartureHint,
  getStopClockRange,
  getTransitModeShortLabel,
  getTransitNextBusBackup,
  getTransitScheduledDepartures,
  getTransitSegmentFrequency,
  getTransitSegmentLabel,
  isMetroMode,
  parseTransitDurationMins,
  resolveTransferBetweenVehicles
} from './format.js';
import { formatCoordsShort, isValidLatLng } from './places.js';
import { DAY_PALETTE_HEX, getDayColorHex, routePairKey } from './kml.js';
import { END_ANCHOR_ID, isVehicleTransitMode, resolveDayAnchor, START_ANCHOR_ID } from './schema.js';
import { buildGoogleImagesUrl, buildGoogleMultiStopDayRoutes, renderSplitMapButton } from './maps.js';
import { getMediaUrl, getStopCoverPhoto } from './media.js';
import { getAllRouteCache, saveRouteCache } from './db.js';
import { appState, getActiveTrip, showToast, triggerRender } from './state.js';

const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const OSRM_DRIVING_URL = 'https://router.project-osrm.org/route/v1/driving';
const OSRM_FOOT_URL = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';
const ROUTE_SOURCE_ID = 'ts-day-routes-src';
const ROUTE_ROAD_CASING_LAYER_ID = 'ts-day-routes-road-casing';
const ROUTE_ROAD_LINE_LAYER_ID = 'ts-day-routes-road-line';
const ROUTE_WALK_CASING_LAYER_ID = 'ts-day-routes-walk-casing';
const ROUTE_WALK_LINE_LAYER_ID = 'ts-day-routes-walk-line';
const ROUTE_RAIL_CASING_LAYER_ID = 'ts-day-routes-rail-casing';
const ROUTE_RAIL_LINE_LAYER_ID = 'ts-day-routes-rail-line';
const ROUTE_RAIL_TIES_LAYER_ID = 'ts-day-routes-rail-ties';
const USER_ACC_SOURCE_ID = 'ts-user-gps-acc-src';
const USER_ACC_FILL_LAYER_ID = 'ts-user-gps-acc-fill';
const USER_ACC_STROKE_LAYER_ID = 'ts-user-gps-acc-stroke';

const routeSegmentCache = new Map();
const inFlightRouteKeys = new Set();
const failedRouteAt = new Map();
let routeCacheHydrated = false;
let routeCacheHydratePromise = null;
let routeFetchQueue = [];
let routeQueueRunning = false;
const ROUTE_FAIL_COOLDOWN_MS = 60000;
const OSRM_TIMEOUT_MS = 5000;
const OSRM_BATCH_SIZE = 2;
const OSRM_BATCH_DELAY_MS = 180;

const CITY_FALLBACK_COORDS = [
  { keys: ['busan', '釜山'], lat: 35.1796, lng: 129.0756 },
  { keys: ['gyeongju', '慶州'], lat: 35.8562, lng: 129.2247 },
  { keys: ['seoul', '首爾'], lat: 37.5665, lng: 126.978 },
  { keys: ['jeju', '濟州'], lat: 33.4996, lng: 126.5312 },
  { keys: ['tokyo', '東京'], lat: 35.6762, lng: 139.6503 },
  { keys: ['kyoto', '京都'], lat: 35.0116, lng: 135.7681 },
  { keys: ['osaka', '大阪'], lat: 34.6937, lng: 135.5023 },
  { keys: ['sapporo', 'hokkaido', '札幌', '北海道'], lat: 43.0618, lng: 141.3545 },
  { keys: ['fukuoka', '福岡'], lat: 33.5902, lng: 130.4017 },
  { keys: ['taipei', '台北', '臺北'], lat: 25.033, lng: 121.5654 },
  { keys: ['taichung', '台中', '臺中'], lat: 24.1477, lng: 120.6736 },
  { keys: ['kaohsiung', '高雄'], lat: 22.6273, lng: 120.3014 },
  { keys: ['bangkok', '曼谷'], lat: 13.7563, lng: 100.5018 },
  { keys: ['chiang mai', '清邁'], lat: 18.7883, lng: 98.9853 },
  { keys: ['singapore', '新加坡'], lat: 1.3521, lng: 103.8198 },
  { keys: ['hong kong', '香港'], lat: 22.3193, lng: 114.1694 },
  { keys: ['macau', '澳門'], lat: 22.1987, lng: 113.5439 },
  { keys: ['london', '倫敦'], lat: 51.5074, lng: -0.1278 },
  { keys: ['paris', '巴黎'], lat: 48.8566, lng: 2.3522 },
  { keys: ['rome', '羅馬'], lat: 41.9028, lng: 12.4964 },
  { keys: ['zurich', '蘇黎世'], lat: 47.3769, lng: 8.5417 },
  { keys: ['sydney', '雪梨', '悉尼'], lat: -33.8688, lng: 151.2093 },
  { keys: ['melbourne', '墨爾本'], lat: -37.8136, lng: 144.9631 },
  { keys: ['new york', '紐約'], lat: 40.7128, lng: -74.006 },
  { keys: ['san francisco', '三藩市', '舊金山'], lat: 37.7749, lng: -122.4194 },
  { keys: ['vancouver', '溫哥華'], lat: 49.2827, lng: -123.1207 }
];

let mapInstance = null;
let mapLoaded = false;
let mapMarkers = [];
let stationMarkers = [];
let userLocationMarker = null;
let gpsWatchId = null;
let gpsProgrammaticMove = false;
let styleLoadTimer = null;
let activeTripSignature = '';
let lastFittedFilterKey = '';

function approxMetersBetweenPts(lat1, lng1, lat2, lng2) {
  if (!isValidLatLng(lat1, lng1) || !isValidLatLng(lat2, lng2)) return Infinity;
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function areSameTransferStation(stA, stB) {
  if (!stA || !stB) return false;
  const dist = approxMetersBetweenPts(stA.lat, stA.lng, stB.lat, stB.lng);
  if (dist <= 95) return true;
  if (dist <= 260) {
    const norm = (s) => String(s || '').replace(/[\s（）()·・\-_/／駅站]/g, '').toLowerCase();
    const nA = norm(stA.nativeName || stA.name);
    const nB = norm(stB.nativeName || stB.name);
    if (nA && nB && (nA === nB || nA.includes(nB) || nB.includes(nA))) return true;
  }
  return false;
}

function resolveEndpointRegion(ep) {
  if (!ep || typeof ep !== 'object') return 'destination';
  if (ep.region === 'home' || ep.anchorType === 'home' || ep.type === 'home') return 'home';
  return 'destination';
}

export function getSensibleTripCenter(trip, scope = 'destination') {
  if (scope === 'home' && trip) {
    // Center on first pinned home anchor/stop when viewing Home ↔ Hub map scope
    const days = trip.days || [];
    for (let i = 0; i < days.length; i += 1) {
      const d = days[i];
      const sa = resolveDayAnchor(trip, d, i, days.length, 'start');
      if (sa && resolveEndpointRegion(sa) === 'home' && isValidLatLng(sa.lat, sa.lng)) {
        return { lat: sa.lat, lng: sa.lng, zoom: 11.4 };
      }
      const hs = (d.stops || []).find((s) => resolveEndpointRegion(s) === 'home' && isValidLatLng(s.lat, s.lng));
      if (hs) return { lat: hs.lat, lng: hs.lng, zoom: 11.4 };
      const ea = resolveDayAnchor(trip, d, i, days.length, 'end');
      if (ea && resolveEndpointRegion(ea) === 'home' && isValidLatLng(ea.lat, ea.lng)) {
        return { lat: ea.lat, lng: ea.lng, zoom: 11.4 };
      }
    }
    return { lat: 22.3193, lng: 114.1694, zoom: 11.2 };
  }
  const dest = (trip && trip.destination) || {};
  const coords = dest.coordinates || {};
  if (isValidLatLng(coords.lat, coords.lng)) {
    return { lat: coords.lat, lng: coords.lng, zoom: 11.8 };
  }
  const searchStr = `${bi(dest.city, 'en')} ${bi(dest.city, 'zh-Hant')} ${bi(trip && trip.title, 'en')} ${bi(trip && trip.title, 'zh-Hant')}`.toLowerCase();
  for (const c of CITY_FALLBACK_COORDS) {
    if (c.keys.some((k) => searchStr.includes(k))) {
      return { lat: c.lat, lng: c.lng, zoom: 11.8 };
    }
  }
  return { lat: 22.3193, lng: 114.1694, zoom: 11 };
}

function modeToStyleKind(mode) {
  if (mode === 'walk') return 'walk';
  if (isMetroMode(mode) || mode === 'train') return 'rail';
  return 'road';
}

export function collectMapData(trip) {
  const pins = [];
  const unpinned = [];
  const segments = [];
  const stations = [];
  const legs = [];
  let hasHomeRegion = false;

  if (trip.hotel && trip.hotel.name) {
    const h = trip.hotel;
    const pinned = isValidLatLng(h.lat, h.lng);
    const entry = {
      key: 'hotel-base',
      kind: 'hotel',
      region: 'destination',
      dayId: 'overview',
      dayNumber: null,
      dayIndex: -1,
      dayColor: '#003747',
      seq: 0,
      category: 'hotel',
      title: h.name,
      subtitle: h.roomType,
      nativeName: h.nativeName || '',
      nativeAddress: h.nativeAddress || '',
      clock: '',
      lat: pinned ? h.lat : null,
      lng: pinned ? h.lng : null,
      pinned,
      stop: h
    };
    if (pinned) pins.push(entry);
    else unpinned.push(entry);
  }

  (trip.days || []).forEach((day, dayIndex) => {
    const dayColor = getDayColorHex(dayIndex);
    const pinnedDayStops = [];
    const allDays = trip.days || [];
    let seqDest = 0;
    let seqHome = 0;

    const startAnchor = resolveDayAnchor(trip, day, dayIndex, allDays.length, 'start');
    const endAnchor = resolveDayAnchor(trip, day, dayIndex, allDays.length, 'end');

    // Add pinned Home Start Anchor as a visible Home pin in the `home` scope
    let startHomePinKey = null;
    if (startAnchor && !startAnchor.redundantWithAdjacent && resolveEndpointRegion(startAnchor) === 'home') {
      hasHomeRegion = true;
      if (isValidLatLng(startAnchor.lat, startAnchor.lng)) {
        startHomePinKey = `${day.id}::${START_ANCHOR_ID}`;
        pins.push({
          key: startHomePinKey,
          kind: 'home-anchor',
          region: 'home',
          stopId: START_ANCHOR_ID,
          dayId: day.id,
          dayNumber: day.dayNumber,
          dayDateIso: day.dateIso || '',
          dayDateLabel: day.dateLabel,
          dayIndex,
          dayColor: '#D97706',
          seq: 0,
          category: 'other',
          title: startAnchor.title,
          subtitle: { 'zh-Hant': '出發起點（屋企／出發地）', en: 'Departure Home Base' },
          nativeName: startAnchor.nativeName || '',
          nativeAddress: startAnchor.nativeAddress || '',
          clock: '',
          status: 'pending',
          lat: startAnchor.lat,
          lng: startAnchor.lng,
          pinned: true,
          stop: startAnchor
        });
      }
    }

    (day.stops || []).forEach((stop) => {
      const pinned = isValidLatLng(stop.lat, stop.lng);
      const region = resolveEndpointRegion(stop);
      if (region === 'home') hasHomeRegion = true;
      const seq = region === 'home' ? (seqHome += 1) : (seqDest += 1);
      const entry = {
        key: `${day.id}::${stop.id}`,
        kind: 'day',
        region,
        stopId: stop.id,
        dayId: day.id,
        dayNumber: day.dayNumber,
        dayDateIso: day.dateIso || '',
        dayDateLabel: day.dateLabel,
        dayIndex,
        dayColor,
        seq,
        category: stop.category || 'activity',
        title: stop.title,
        subtitle: stop.subtitle,
        nativeName: stop.nativeName || '',
        nativeAddress: stop.nativeAddress || '',
        clock: getStopClockRange(stop),
        status: stop.status || 'pending',
        lat: pinned ? stop.lat : null,
        lng: pinned ? stop.lng : null,
        pinned,
        stop
      };
      if (pinned) {
        pins.push(entry);
        pinnedDayStops.push(entry);
      } else {
        unpinned.push(entry);
      }
    });

    // Add pinned Home End Anchor as a visible Home pin in the `home` scope
    let endHomePinKey = null;
    if (endAnchor && !endAnchor.redundantWithAdjacent && resolveEndpointRegion(endAnchor) === 'home') {
      hasHomeRegion = true;
      if (isValidLatLng(endAnchor.lat, endAnchor.lng)) {
        endHomePinKey = `${day.id}::${END_ANCHOR_ID}`;
        pins.push({
          key: endHomePinKey,
          kind: 'home-anchor',
          region: 'home',
          stopId: END_ANCHOR_ID,
          dayId: day.id,
          dayNumber: day.dayNumber,
          dayDateIso: day.dateIso || '',
          dayDateLabel: day.dateLabel,
          dayIndex,
          dayColor: '#D97706',
          seq: 0,
          category: 'other',
          title: endAnchor.title,
          subtitle: { 'zh-Hant': '返回終點（屋企／返抵地）', en: 'Return Home Base' },
          nativeName: endAnchor.nativeName || '',
          nativeAddress: endAnchor.nativeAddress || '',
          clock: '',
          status: 'pending',
          lat: endAnchor.lat,
          lng: endAnchor.lng,
          pinned: true,
          stop: endAnchor
        });
      }
    }

    const tcs = Array.isArray(day.transitConnectors) ? day.transitConnectors : [];
    if (tcs.some((tc) => tc && tc.region === 'home')) hasHomeRegion = true;

    const resolveConnectorStyle = (tc) => {
      if (tc && Array.isArray(tc.segments) && tc.segments.length) {
        const nonWalk = tc.segments.find((s) => s && s.mode && s.mode !== 'walk');
        return modeToStyleKind((nonWalk && nonWalk.mode) || tc.segments[0].mode || tc.mode || 'bus');
      }
      return modeToStyleKind((tc && tc.mode) || 'bus');
    };

    const pushLegWithStations = ({
      fromId,
      toId,
      fromLabel,
      toLabel,
      fromTitle,
      toTitle,
      fromStopObj,
      toStopObj,
      fromPinKey,
      toPinKey,
      fromPt,
      toPt,
      tc,
      region = 'destination'
    }) => {
      const legKey = `${day.id}::${fromId}::${toId}`;
      const mode = (tc && tc.mode) || 'bus';
      const mainStyle = resolveConnectorStyle(tc);
      const legStations = [];
      const subSteps = [];

      const makeStationMarkerObj = ({
        rawSt,
        role,
        stKey,
        stMode,
        segmentIndex = null,
        subStepIndex = null,
        subStepNumber = null,
        segObj = null,
        lineColor = ''
      }) => ({
        key: stKey,
        legKey,
        region,
        dayId: day.id,
        dayNumber: day.dayNumber,
        dayColor,
        lineColor: lineColor || (segObj && segObj.lineColor) || '',
        fromId,
        toId,
        fromTitle,
        toTitle,
        name: rawSt.name || 'Station',
        nameEn: rawSt.nameEn || '',
        nativeName: rawSt.nativeName || '',
        type: rawSt.type || (stMode === 'bus' ? 'bus' : (stMode === 'train' ? 'train' : (stMode === 'ferry' ? 'ferry' : 'metro'))),
        lat: rawSt.lat,
        lng: rawSt.lng,
        photoAttachmentId: rawSt.photoAttachmentId || '',
        photoCrop: rawSt.photoCrop || null,
        role,
        mode: stMode,
        segmentIndex,
        subStepIndex,
        subStepNumber,
        subStepIndices: subStepIndex != null ? [subStepIndex] : [],
        isTransfer: false,
        nextSubStepNumber: null,
        fromSeg: null,
        toSeg: null,
        lineColorA: '',
        lineColorB: '',
        segObj,
        tc
      });

      // Safeguard #1: Prefer per-segment vehicle stations when populated (zero duplicate legacy pins!)
      const rawSegs = tc && Array.isArray(tc.segments) ? tc.segments : [];
      const segsWithStations = [];
      rawSegs.forEach((seg, segIdx) => {
        if (!seg || typeof seg !== 'object') return;
        const sBoard = seg.boardingStation && isValidLatLng(seg.boardingStation.lat, seg.boardingStation.lng) ? seg.boardingStation : null;
        const sAlight = seg.alightingStation && isValidLatLng(seg.alightingStation.lat, seg.alightingStation.lng) ? seg.alightingStation : null;
        if (sBoard || sAlight) {
          segsWithStations.push({ seg, segIdx, sBoard, sAlight });
        }
      });

      if (segsWithStations.length > 0) {
        const isMultiSub = segsWithStations.length >= 2;
        let cursorPt = fromPt;
        let prevAlightMarker = null;
        let prevSegObj = null;

        segsWithStations.forEach((item, subIdx) => {
          const { seg, segIdx, sBoard, sAlight } = item;
          const segMode = seg.mode || mode || 'bus';
          const segStyle = modeToStyleKind(segMode);
          const segColor = seg.lineColor || dayColor;
          const subNum = isMultiSub ? subIdx + 1 : null;
          const subStations = [];
          let bMarker = null;
          let aMarker = null;

          if (sBoard) {
            // Unified ①⇄② Transfer Station merge when previous segment's alighting & this boarding share the same station/coords!
            const canMergeTransfer = Boolean(
              isMultiSub &&
                prevAlightMarker &&
                prevSegObj &&
                areSameTransferStation(prevAlightMarker, sBoard)
            );
            if (canMergeTransfer) {
              prevAlightMarker.isTransfer = true;
              prevAlightMarker.role = 'transfer';
              prevAlightMarker.nextSubStepNumber = subNum;
              prevAlightMarker.subStepIndices = [prevAlightMarker.subStepIndex, subIdx];
              prevAlightMarker.fromSeg = prevSegObj;
              prevAlightMarker.toSeg = seg;
              prevAlightMarker.lineColorA = prevSegObj.lineColor || dayColor;
              prevAlightMarker.lineColorB = seg.lineColor || dayColor;
              if (!prevAlightMarker.photoAttachmentId && sBoard.photoAttachmentId) {
                prevAlightMarker.photoAttachmentId = sBoard.photoAttachmentId;
                prevAlightMarker.photoCrop = sBoard.photoCrop || null;
              }
              bMarker = prevAlightMarker;
              subStations.push(prevAlightMarker);
              // Keep cursorPt at the shared transfer station (no redundant walk segment)
              cursorPt = [prevAlightMarker.lng, prevAlightMarker.lat];
            } else {
              bMarker = makeStationMarkerObj({
                rawSt: sBoard,
                role: 'boarding',
                stKey: `st-${day.id}-${fromId}-${toId}-seg${segIdx}-b`,
                stMode: segMode,
                segmentIndex: segIdx,
                subStepIndex: isMultiSub ? subIdx : null,
                subStepNumber: subNum,
                segObj: seg,
                lineColor: seg.lineColor || ''
              });
              stations.push(bMarker);
              legStations.push(bMarker);
              subStations.push(bMarker);

              const bPt = [sBoard.lng, sBoard.lat];
              segments.push({
                dayId: day.id,
                region,
                legKey,
                subStepIndex: isMultiSub ? subIdx : null,
                isConnectorWalk: true,
                color: dayColor,
                styleKind: 'walk',
                from: cursorPt,
                to: bPt
              });
              cursorPt = bPt;
            }
          }

          if (sAlight) {
            aMarker = makeStationMarkerObj({
              rawSt: sAlight,
              role: 'alighting',
              stKey: `st-${day.id}-${fromId}-${toId}-seg${segIdx}-a`,
              stMode: segMode,
              segmentIndex: segIdx,
              subStepIndex: isMultiSub ? subIdx : null,
              subStepNumber: subNum,
              segObj: seg,
              lineColor: seg.lineColor || ''
            });
            stations.push(aMarker);
            legStations.push(aMarker);
            subStations.push(aMarker);

            const aPt = [sAlight.lng, sAlight.lat];
            segments.push({
              dayId: day.id,
              region,
              legKey,
              subStepIndex: isMultiSub ? subIdx : null,
              isConnectorWalk: false,
              color: segColor,
              styleKind: segStyle === 'walk' ? 'rail' : segStyle,
              from: cursorPt,
              to: aPt
            });
            cursorPt = aPt;
          }

          prevAlightMarker = aMarker;
          prevSegObj = seg;

          subSteps.push({
            subIndex: subIdx,
            subNumber: subIdx + 1,
            segmentIndex: segIdx,
            mode: segMode,
            styleKind: segStyle,
            lineColor: seg.lineColor || '',
            seg,
            boardingStation: bMarker,
            alightingStation: aMarker,
            stations: subStations
          });
        });

        // Final link from last station to destination stop
        const lastItem = segsWithStations[segsWithStations.length - 1];
        const finalStyle = lastItem && !lastItem.sAlight
          ? modeToStyleKind(lastItem.seg.mode || mode)
          : 'walk';
        const finalColor = lastItem && !lastItem.sAlight
          ? (lastItem.seg.lineColor || dayColor)
          : dayColor;
        segments.push({
          dayId: day.id,
          region,
          legKey,
          subStepIndex: isMultiSub ? segsWithStations.length - 1 : null,
          isConnectorWalk: finalStyle === 'walk',
          color: finalColor,
          styleKind: finalStyle,
          from: cursorPt,
          to: toPt
        });
      } else {
        // Legacy single-leg top-level boardingStation / alightingStation fallback
        const bs = tc && tc.boardingStation && isValidLatLng(tc.boardingStation.lat, tc.boardingStation.lng) ? tc.boardingStation : null;
        const as = tc && tc.alightingStation && isValidLatLng(tc.alightingStation.lat, tc.alightingStation.lng) ? tc.alightingStation : null;
        const firstVehSeg = rawSegs.find((s) => s && isVehicleTransitMode(s.mode) && s.lineColor) || null;
        const mainColor = (firstVehSeg && firstVehSeg.lineColor) || dayColor;

        if (bs) {
          const stObj = makeStationMarkerObj({
            rawSt: bs,
            role: 'boarding',
            stKey: `st-${day.id}-${fromId}-${toId}-b`,
            stMode: mode,
            segObj: firstVehSeg,
            lineColor: (firstVehSeg && firstVehSeg.lineColor) || ''
          });
          stations.push(stObj);
          legStations.push(stObj);
        }
        if (as) {
          const stObj = makeStationMarkerObj({
            rawSt: as,
            role: 'alighting',
            stKey: `st-${day.id}-${fromId}-${toId}-a`,
            stMode: mode,
            segObj: firstVehSeg,
            lineColor: (firstVehSeg && firstVehSeg.lineColor) || ''
          });
          stations.push(stObj);
          legStations.push(stObj);
        }

        if (bs && as) {
          const bsPt = [bs.lng, bs.lat];
          const asPt = [as.lng, as.lat];
          segments.push({ dayId: day.id, region, legKey, subStepIndex: null, color: dayColor, styleKind: 'walk', from: fromPt, to: bsPt });
          segments.push({ dayId: day.id, region, legKey, subStepIndex: null, color: mainColor, styleKind: mainStyle === 'walk' ? 'rail' : mainStyle, from: bsPt, to: asPt });
          segments.push({ dayId: day.id, region, legKey, subStepIndex: null, color: dayColor, styleKind: 'walk', from: asPt, to: toPt });
        } else if (bs) {
          const bsPt = [bs.lng, bs.lat];
          segments.push({ dayId: day.id, region, legKey, subStepIndex: null, color: dayColor, styleKind: 'walk', from: fromPt, to: bsPt });
          segments.push({ dayId: day.id, region, legKey, subStepIndex: null, color: mainColor, styleKind: mainStyle, from: bsPt, to: toPt });
        } else if (as) {
          const asPt = [as.lng, as.lat];
          segments.push({ dayId: day.id, region, legKey, subStepIndex: null, color: mainColor, styleKind: mainStyle, from: fromPt, to: asPt });
          segments.push({ dayId: day.id, region, legKey, subStepIndex: null, color: dayColor, styleKind: 'walk', from: asPt, to: toPt });
        } else {
          segments.push({ dayId: day.id, region, legKey, subStepIndex: null, color: mainColor, styleKind: mainStyle, from: fromPt, to: toPt });
        }
      }

      legs.push({
        legKey,
        region,
        dayId: day.id,
        dayNumber: day.dayNumber,
        dayIndex,
        dayColor,
        fromId,
        toId,
        fromLabel,
        toLabel,
        fromTitle,
        toTitle,
        fromStop: fromStopObj,
        toStop: toStopObj,
        fromPinKey,
        toPinKey,
        fromCoord: fromPt,
        toCoord: toPt,
        mode,
        styleKind: mainStyle,
        tc,
        stations: legStations,
        subSteps
      });
    };

    // Include Start Anchor -> First Stop connector ONLY when both share the same region (never cross-ocean!)
    if (startAnchor && !startAnchor.redundantWithAdjacent && isValidLatLng(startAnchor.lat, startAnchor.lng) && pinnedDayStops.length > 0) {
      const firstStop = pinnedDayStops[0];
      const startReg = resolveEndpointRegion(startAnchor);
      if (startReg === firstStop.region) {
        const tcStart = tcs.find((x) => x.fromId === START_ANCHOR_ID && x.toId === firstStop.stopId) || null;
        pushLegWithStations({
          fromId: START_ANCHOR_ID,
          toId: firstStop.stopId,
          fromLabel: 'start',
          toLabel: `#${firstStop.seq}`,
          fromTitle: startAnchor.title,
          toTitle: firstStop.title,
          fromStopObj: startAnchor,
          toStopObj: firstStop.stop,
          fromPinKey: startAnchor.anchorType === 'hotel' ? 'hotel-base' : startHomePinKey,
          toPinKey: firstStop.key,
          fromPt: [startAnchor.lng, startAnchor.lat],
          toPt: [firstStop.lng, firstStop.lat],
          tc: tcStart,
          region: startReg
        });
      }
    }

    for (let i = 0; i < pinnedDayStops.length - 1; i += 1) {
      const a = pinnedDayStops[i];
      const b = pinnedDayStops[i + 1];
      // Never draw a cross-ocean line between a Home-side stop and a Destination-side stop!
      if (a.region !== b.region) continue;
      const tc = tcs.find((x) => x.fromId === a.stopId && x.toId === b.stopId) || null;
      pushLegWithStations({
        fromId: a.stopId,
        toId: b.stopId,
        fromLabel: `#${a.seq}`,
        toLabel: `#${b.seq}`,
        fromTitle: a.title,
        toTitle: b.title,
        fromStopObj: a.stop,
        toStopObj: b.stop,
        fromPinKey: a.key,
        toPinKey: b.key,
        fromPt: [a.lng, a.lat],
        toPt: [b.lng, b.lat],
        tc,
        region: a.region
      });
    }

    // Include Last Stop -> End Anchor connector ONLY when both share the same region
    if (endAnchor && !endAnchor.redundantWithAdjacent && isValidLatLng(endAnchor.lat, endAnchor.lng) && pinnedDayStops.length > 0) {
      const lastStop = pinnedDayStops[pinnedDayStops.length - 1];
      const endReg = resolveEndpointRegion(endAnchor);
      if (endReg === lastStop.region) {
        const tcEnd = tcs.find((x) => x.fromId === lastStop.stopId && x.toId === END_ANCHOR_ID) || null;
        pushLegWithStations({
          fromId: lastStop.stopId,
          toId: END_ANCHOR_ID,
          fromLabel: `#${lastStop.seq}`,
          toLabel: 'end',
          fromTitle: lastStop.title,
          toTitle: endAnchor.title,
          fromStopObj: lastStop.stop,
          toStopObj: endAnchor,
          fromPinKey: lastStop.key,
          toPinKey: endAnchor.anchorType === 'hotel' ? 'hotel-base' : endHomePinKey,
          fromPt: [lastStop.lng, lastStop.lat],
          toPt: [endAnchor.lng, endAnchor.lat],
          tc: tcEnd,
          region: endReg
        });
      }
    }
  });

  (trip.unassignedPlaces || []).forEach((stop) => {
    const pinned = isValidLatLng(stop.lat, stop.lng);
    const region = resolveEndpointRegion(stop);
    if (region === 'home') hasHomeRegion = true;
    const entry = {
      key: `unassigned::${stop.id}`,
      kind: 'unassigned',
      region,
      stopId: stop.id,
      dayId: 'unassigned',
      dayNumber: null,
      dayIndex: -1,
      dayColor: '#475569',
      seq: 0,
      category: stop.category || 'activity',
      title: stop.title,
      subtitle: stop.subtitle,
      nativeName: stop.nativeName || '',
      nativeAddress: stop.nativeAddress || '',
      clock: '',
      lat: pinned ? stop.lat : null,
      lng: pinned ? stop.lng : null,
      pinned,
      stop
    };
    if (pinned) pins.push(entry);
    else unpinned.push(entry);
  });

  return { pins, unpinned, segments, stations, legs, hasHomeRegion };
}

function getEffectiveMapScope(fullData) {
  if (!fullData || !fullData.hasHomeRegion) return 'destination';
  return appState.map.scope === 'home' ? 'home' : 'destination';
}

function filterMapData(data, filterDay, scopeOverride = null) {
  const scope = scopeOverride || getEffectiveMapScope(data);
  const inScope = (item) => ((item && item.region === 'home') ? 'home' : 'destination') === scope;
  const sPins = data.pins.filter(inScope);
  const sSegs = data.segments.filter(inScope);
  const sStations = data.stations.filter(inScope);
  const sLegs = data.legs.filter(inScope);
  const sUnpinned = data.unpinned.filter(inScope);

  if (!filterDay || filterDay === 'all') {
    return {
      pins: sPins,
      segments: sSegs,
      stations: sStations,
      legs: sLegs,
      unpinned: sUnpinned
    };
  }
  if (filterDay === 'extras') {
    return {
      pins: sPins.filter((p) => p.kind === 'hotel' || p.kind === 'unassigned'),
      segments: [],
      stations: [],
      legs: [],
      unpinned: sUnpinned.filter((p) => p.kind === 'hotel' || p.kind === 'unassigned')
    };
  }
  return {
    pins: sPins.filter((p) => (scope === 'destination' && p.kind === 'hotel') || p.dayId === filterDay),
    segments: sSegs.filter((s) => s.dayId === filterDay),
    stations: sStations.filter((st) => st.dayId === filterDay),
    legs: sLegs.filter((lg) => lg.dayId === filterDay),
    unpinned: sUnpinned.filter((p) => p.dayId === filterDay)
  };
}

export function resolveDefaultStepDayId(trip) {
  if (!trip) return null;
  const fullData = collectMapData(trip);
  const scope = getEffectiveMapScope(fullData);
  const scopedLegs = fullData.legs.filter((l) => (l.region === 'home' ? 'home' : 'destination') === scope);
  const days = trip.days || [];
  const curFilter = appState.map.filterDay;
  if (curFilter && curFilter !== 'all' && curFilter !== 'extras') {
    if (scopedLegs.some((l) => l.dayId === curFilter)) return curFilter;
  }
  const lastTab = appState.lastItineraryTab;
  if (lastTab && days.some((d) => d.id === lastTab) && scopedLegs.some((l) => l.dayId === lastTab)) {
    return lastTab;
  }
  const firstWithLegs = days.find((d) => scopedLegs.some((l) => l.dayId === d.id));
  return firstWithLegs ? firstWithLegs.id : (days[0] ? days[0].id : null);
}

function stationToMapTarget(rawSt) {
  if (!rawSt) return null;
  return {
    title: { 'zh-Hant': rawSt.name || rawSt.nativeName || '', en: rawSt.nameEn || rawSt.name || rawSt.nativeName || '' },
    nativeName: rawSt.nativeName || '',
    lat: typeof rawSt.lat === 'number' ? rawSt.lat : null,
    lng: typeof rawSt.lng === 'number' ? rawSt.lng : null
  };
}

function findMatchingLegStationKey(leg, rawSt) {
  if (!leg || !Array.isArray(leg.stations) || !rawSt) return null;
  if (isValidLatLng(rawSt.lat, rawSt.lng)) {
    let best = null;
    let bestDist = 110;
    leg.stations.forEach((st) => {
      const d = approxMetersBetweenPts(st.lat, st.lng, rawSt.lat, rawSt.lng);
      if (d < bestDist) {
        bestDist = d;
        best = st.key;
      }
    });
    if (best) return best;
  }
  const norm = (s) => String(s || '').replace(/[\s（）()·・\-_/／]/g, '').toLowerCase();
  const target = norm(rawSt.nativeName || rawSt.name);
  if (!target) return null;
  const matched = leg.stations.find((st) => {
    const k = norm(st.nativeName || st.name);
    return k && (k === target || k.includes(target) || target.includes(k));
  });
  return matched ? matched.key : null;
}

function buildDayMicroSteps(dayLegs, lang) {
  const flat = [];
  (dayLegs || []).forEach((leg, legIdx) => {
    const legNum = legIdx + 1;
    const rawSteps = buildTransitAtomicSteps(leg.tc, lang, {
      fromTitle: bi(leg.fromTitle, lang),
      toTitle: bi(leg.toTitle, lang)
    });
    const hasMulti = rawSteps.length > 1;
    const legMicros = [];

    rawSteps.forEach((st, idxInLeg) => {
      const code = hasMulti ? `${legNum}${String.fromCharCode(97 + idxInLeg)}` : `${legNum}`;
      const focusStationKeys = [];
      const focusPinKeys = [];
      const pushUnique = (arr, val) => {
        if (val && !arr.includes(val)) arr.push(val);
      };

      const validCoord = (obj) => (obj && isValidLatLng(obj.lat, obj.lng) ? [obj.lng, obj.lat] : null);
      let fromCoord = leg.fromCoord;
      let toCoord = leg.toCoord;
      let navFromStop = leg.fromStop;
      let navToStop = leg.toStop;
      let navStopOnly = null;
      let navMode = st.mode === 'transfer' ? 'walk' : (st.mode || leg.mode || 'bus');
      let routeSegments = [];

      if (st.kind === 'vehicle') {
        const bPt = validCoord(st.boardingStation);
        const aPt = validCoord(st.alightingStation);
        fromCoord = bPt || leg.fromCoord;
        toCoord = aPt || leg.toCoord;

        if (bPt) {
          pushUnique(focusStationKeys, findMatchingLegStationKey(leg, st.boardingStation));
          navFromStop = stationToMapTarget(st.boardingStation);
        } else {
          pushUnique(focusPinKeys, leg.fromPinKey);
        }
        if (aPt) {
          pushUnique(focusStationKeys, findMatchingLegStationKey(leg, st.alightingStation));
          navToStop = stationToMapTarget(st.alightingStation);
        } else {
          pushUnique(focusPinKeys, leg.toPinKey);
        }

        const styleKind = modeToStyleKind(st.mode);
        routeSegments.push({
          dayId: leg.dayId,
          region: leg.region,
          legKey: leg.legKey,
          color: st.lineColor || leg.dayColor,
          styleKind: styleKind === 'walk' ? 'rail' : styleKind,
          from: fromCoord,
          to: toCoord
        });
      } else if (st.kind === 'transfer') {
        const bPt = validCoord(st.boardingStation);
        const aPt = validCoord(st.alightingStation);
        fromCoord = bPt || aPt || leg.fromCoord;
        toCoord = aPt || bPt || fromCoord;

        if (bPt) pushUnique(focusStationKeys, findMatchingLegStationKey(leg, st.boardingStation));
        if (aPt) pushUnique(focusStationKeys, findMatchingLegStationKey(leg, st.alightingStation));

        const distM = approxMetersBetweenPts(fromCoord[1], fromCoord[0], toCoord[1], toCoord[0]);
        if (distM >= 20) {
          routeSegments.push({
            dayId: leg.dayId,
            region: leg.region,
            legKey: leg.legKey,
            color: leg.dayColor,
            styleKind: 'walk',
            from: fromCoord,
            to: toCoord
          });
        }
        if (bPt && aPt && distM >= 35) {
          navFromStop = stationToMapTarget(st.boardingStation);
          navToStop = stationToMapTarget(st.alightingStation);
          navMode = 'walk';
        } else {
          // Identical or very close interchange: target the boarding/transfer station cleanly
          navStopOnly = stationToMapTarget(st.alightingStation || st.boardingStation) || leg.toStop;
          navFromStop = null;
          navToStop = null;
        }
      } else {
        // Atomic walk step (start walk, middle walk, end walk, or entire single-leg walk)
        const isFirst = idxInLeg === 0;
        const isLast = idxInLeg === rawSteps.length - 1;
        const prevStep = idxInLeg > 0 ? rawSteps[idxInLeg - 1] : null;
        const nextStep = idxInLeg < rawSteps.length - 1 ? rawSteps[idxInLeg + 1] : null;

        const prevSt = st.boardingStation || (prevStep && (prevStep.alightingStation || prevStep.boardingStation)) || null;
        const nextSt = st.alightingStation || (nextStep && (nextStep.boardingStation || nextStep.alightingStation)) || null;
        const prevPt = validCoord(prevSt);
        const nextPt = validCoord(nextSt);

        if (isFirst && isLast) {
          fromCoord = leg.fromCoord;
          toCoord = leg.toCoord;
          pushUnique(focusPinKeys, leg.fromPinKey);
          pushUnique(focusPinKeys, leg.toPinKey);
          navFromStop = leg.fromStop;
          navToStop = leg.toStop;
        } else if (isFirst) {
          fromCoord = leg.fromCoord;
          toCoord = nextPt || leg.toCoord;
          pushUnique(focusPinKeys, leg.fromPinKey);
          if (nextPt) {
            pushUnique(focusStationKeys, findMatchingLegStationKey(leg, nextSt));
            navToStop = stationToMapTarget(nextSt);
          } else {
            pushUnique(focusPinKeys, leg.toPinKey);
          }
          navFromStop = leg.fromStop;
        } else if (isLast) {
          fromCoord = prevPt || leg.fromCoord;
          toCoord = leg.toCoord;
          if (prevPt) {
            pushUnique(focusStationKeys, findMatchingLegStationKey(leg, prevSt));
            navFromStop = stationToMapTarget(prevSt);
          } else {
            pushUnique(focusPinKeys, leg.fromPinKey);
          }
          pushUnique(focusPinKeys, leg.toPinKey);
          navToStop = leg.toStop;
        } else {
          fromCoord = prevPt || leg.fromCoord;
          toCoord = nextPt || leg.toCoord;
          if (prevPt) {
            pushUnique(focusStationKeys, findMatchingLegStationKey(leg, prevSt));
            navFromStop = stationToMapTarget(prevSt);
          }
          if (nextPt) {
            pushUnique(focusStationKeys, findMatchingLegStationKey(leg, nextSt));
            navToStop = stationToMapTarget(nextSt);
          }
        }

        routeSegments.push({
          dayId: leg.dayId,
          region: leg.region,
          legKey: leg.legKey,
          color: leg.dayColor,
          styleKind: 'walk',
          from: fromCoord,
          to: toCoord
        });
        navMode = 'walk';
      }

      const microObj = {
        ...st,
        flatIndex: flat.length,
        code,
        legIndex: legIdx,
        legNumber: legNum,
        idxInLeg,
        legMicroCount: rawSteps.length,
        leg,
        fromCoord,
        toCoord,
        routeSegments,
        focusStationKeys,
        focusPinKeys,
        navFromStop,
        navToStop,
        navStopOnly,
        navMode
      };
      flat.push(microObj);
      legMicros.push(microObj);
    });

    // Back-reference sibling micro-steps for mini progress strip (1a · 1b · 1c)
    legMicros.forEach((m) => {
      m.legMicroSteps = legMicros;
    });
  });
  return flat;
}

export function getActiveStepContext(trip, filtered) {
  if (!appState.map.stepMode || appState.map.dropPinMode) return null;
  const dayLegs = (filtered && filtered.legs) || [];
  if (!dayLegs.length) return null;
  const lang = appState.prefs.lang;
  const microSteps = buildDayMicroSteps(dayLegs, lang);
  if (!microSteps.length) return null;

  const microIdx = Math.max(0, Math.min(microSteps.length - 1, Number(appState.map.stepMicroIndex || 0)));
  appState.map.stepMicroIndex = microIdx;
  const activeMicro = microSteps[microIdx];
  appState.map.stepIndex = activeMicro.legIndex;

  return {
    microIndex: microIdx,
    totalMicros: microSteps.length,
    microSteps,
    activeMicro,
    legMicroSteps: activeMicro.legMicroSteps || [activeMicro],
    index: activeMicro.legIndex,
    total: dayLegs.length,
    leg: activeMicro.leg,
    dayLegs,
    detailsExpanded: Boolean(appState.map.stepDetailsExpanded)
  };
}

export function isMapOfflineMode() {
  if (appState.map.viewMode === 'list') return true;
  if (appState.map.offline) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (typeof window === 'undefined' || !window.maplibregl) return true;
  return false;
}

export function stopUserLocationWatch({ resetStatus = false } = {}) {
  if (gpsWatchId != null && typeof navigator !== 'undefined' && navigator.geolocation) {
    try {
      navigator.geolocation.clearWatch(gpsWatchId);
    } catch {}
    gpsWatchId = null;
  }
  if (appState.map && appState.map.gps) {
    appState.map.gps.following = false;
    if (resetStatus) {
      appState.map.gps.status = 'idle';
      appState.map.gps.error = '';
    }
  }
}

function buildAccuracyCircleGeoJson(lng, lat, radiusMeters) {
  const clamped = Math.max(12, Math.min(2500, Number(radiusMeters) || 35));
  const steps = 48;
  const coords = [];
  const earthR = 6378137;
  const latRad = (lat * Math.PI) / 180;
  const dLat = (clamped / earthR) * (180 / Math.PI);
  const dLng = dLat / Math.max(0.15, Math.cos(latRad));

  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    coords.push([lng + dLng * Math.cos(theta), lat + dLat * Math.sin(theta)]);
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [coords]
        }
      }
    ]
  };
}

function clearUserLocationVisuals() {
  if (userLocationMarker) {
    try {
      userLocationMarker.remove();
    } catch {}
    userLocationMarker = null;
  }
  if (mapInstance && mapLoaded) {
    const src = mapInstance.getSource(USER_ACC_SOURCE_ID);
    if (src) {
      src.setData({ type: 'FeatureCollection', features: [] });
    }
  }
}

function syncUserLocationLayer() {
  if (!mapInstance || !mapLoaded || !window.maplibregl) return;
  const gps = appState.map.gps;
  if (!gps || gps.status !== 'active' || !isValidLatLng(gps.lat, gps.lng)) {
    clearUserLocationVisuals();
    return;
  }

  const accGeoJson = buildAccuracyCircleGeoJson(gps.lng, gps.lat, gps.accuracy || 35);
  const existingSrc = mapInstance.getSource(USER_ACC_SOURCE_ID);
  if (existingSrc) {
    existingSrc.setData(accGeoJson);
  } else {
    mapInstance.addSource(USER_ACC_SOURCE_ID, {
      type: 'geojson',
      data: accGeoJson
    });
    mapInstance.addLayer({
      id: USER_ACC_FILL_LAYER_ID,
      type: 'fill',
      source: USER_ACC_SOURCE_ID,
      paint: {
        'fill-color': '#2563EB',
        'fill-opacity': 0.14
      }
    });
    mapInstance.addLayer({
      id: USER_ACC_STROKE_LAYER_ID,
      type: 'line',
      source: USER_ACC_SOURCE_ID,
      paint: {
        'line-color': '#2563EB',
        'line-width': 1.5,
        'line-opacity': 0.42
      }
    });
  }

  if (!userLocationMarker) {
    const host = document.createElement('div');
    host.className = 'wl-user-gps-host';
    host.innerHTML = '<span class="wl-user-gps-pulse"></span><span class="wl-user-gps-dot"></span>';
    userLocationMarker = new window.maplibregl.Marker({ element: host, anchor: 'center' })
      .setLngLat([gps.lng, gps.lat])
      .addTo(mapInstance);
  } else {
    userLocationMarker.setLngLat([gps.lng, gps.lat]);
  }
}

function centerMapOnUserGps({ animate = true } = {}) {
  const gps = appState.map.gps;
  if (!mapInstance || !gps || !isValidLatLng(gps.lat, gps.lng)) return;
  gpsProgrammaticMove = true;
  mapInstance.easeTo({
    center: [gps.lng, gps.lat],
    zoom: Math.max(mapInstance.getZoom(), 15),
    duration: animate ? 420 : 0
  });
  setTimeout(() => {
    gpsProgrammaticMove = false;
  }, animate ? 480 : 60);
}

export function locateUserOnMap() {
  const lang = appState.prefs.lang;
  const gps = appState.map.gps;
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    gps.status = 'unavailable';
    gps.following = false;
    gps.error = ui(lang, 'mapGpsUnsupported');
    showToast(gps.error);
    triggerRender();
    return;
  }

  // If already locked and active, immediately re-center smoothly without restarting watch
  if (gps.status === 'active' && isValidLatLng(gps.lat, gps.lng)) {
    gps.following = true;
    syncUserLocationLayer();
    centerMapOnUserGps({ animate: true });
    showToast(ui(lang, 'mapGpsCentered', { acc: Math.max(5, Math.round(gps.accuracy || 20)) }));
    if (gpsWatchId != null) {
      triggerRender();
      return;
    }
  }

  gps.status = 'locating';
  gps.following = true;
  gps.error = '';
  showToast(ui(lang, 'mapGpsLocating'));
  triggerRender();

  let announcedFirstFix = false;

  const onPosition = (pos) => {
    if (!pos || !pos.coords) return;
    const { latitude, longitude, accuracy } = pos.coords;
    if (!isValidLatLng(latitude, longitude)) return;
    const wasFollowing = Boolean(appState.map.gps.following);
    appState.map.gps.lat = Number(latitude.toFixed(6));
    appState.map.gps.lng = Number(longitude.toFixed(6));
    appState.map.gps.accuracy = Number.isFinite(accuracy) ? Math.round(accuracy) : 30;
    appState.map.gps.status = 'active';
    appState.map.gps.error = '';

    if (appState.activeTab === 'map') {
      syncUserLocationLayer();
      if (wasFollowing) {
        centerMapOnUserGps({ animate: true });
      }
      if (!announcedFirstFix) {
        announcedFirstFix = true;
        showToast(ui(appState.prefs.lang, 'mapGpsCentered', { acc: Math.max(5, appState.map.gps.accuracy) }));
      }
      const btn = document.getElementById('map-locate-btn');
      if (btn) {
        btn.classList.remove('is-locating');
        btn.classList.add('is-gps-active');
        btn.classList.toggle('is-gps-following', Boolean(appState.map.gps.following));
      }
    }
  };

  const onError = (err) => {
    const code = err && err.code;
    const L = appState.prefs.lang;
    if (code === 1) {
      appState.map.gps.status = 'denied';
      appState.map.gps.error = ui(L, 'mapGpsDenied');
      stopUserLocationWatch();
    } else if (code === 2) {
      appState.map.gps.status = 'unavailable';
      appState.map.gps.error = ui(L, 'mapGpsUnavailable');
      stopUserLocationWatch();
    } else {
      appState.map.gps.status = 'error';
      appState.map.gps.error = ui(L, 'mapGpsTimeout');
      appState.map.gps.following = false;
    }
    showToast(appState.map.gps.error);
    if (appState.activeTab === 'map') triggerRender();
  };

  try {
    if (gpsWatchId != null) {
      navigator.geolocation.clearWatch(gpsWatchId);
      gpsWatchId = null;
    }
    gpsWatchId = navigator.geolocation.watchPosition(onPosition, onError, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 15000
    });
  } catch {
    appState.map.gps.status = 'unavailable';
    appState.map.gps.following = false;
    appState.map.gps.error = ui(lang, 'mapGpsUnsupported');
    showToast(appState.map.gps.error);
    triggerRender();
  }
}

export function destroyMapInstance() {
  stopUserLocationWatch();
  clearTimeout(styleLoadTimer);
  styleLoadTimer = null;
  routeFetchQueue = [];
  inFlightRouteKeys.clear();
  if (userLocationMarker) {
    try {
      userLocationMarker.remove();
    } catch {}
    userLocationMarker = null;
  }
  mapMarkers.forEach((m) => {
    try {
      m.remove();
    } catch {}
  });
  mapMarkers = [];
  stationMarkers.forEach((m) => {
    try {
      m.remove();
    } catch {}
  });
  stationMarkers = [];
  if (mapInstance) {
    try {
      mapInstance.remove();
    } catch {}
    mapInstance = null;
  }
  mapLoaded = false;
  activeTripSignature = '';
  lastFittedFilterKey = '';
}

function renderSelectedPreviewCard(trip, pin, lang) {
  if (!pin) return '';
  const secTitle = biSecondary(pin.title, lang);
  const badgeText =
    pin.kind === 'hotel'
      ? ui(lang, 'hotelBaseTag')
      : pin.kind === 'home-anchor'
        ? `${ui(lang, 'dayPrefix')}${pin.dayNumber}${ui(lang, 'daySuffix')} · ${ui(lang, 'regionHome')}`
        : pin.kind === 'unassigned'
          ? ui(lang, 'unassigned')
          : `${ui(lang, 'dayPrefix')}${pin.dayNumber}${ui(lang, 'daySuffix')} · #${pin.seq}`;

  const jumpAttrs =
    pin.kind === 'hotel'
      ? `data-action="map-jump-stop" data-day="overview" data-stop-id=""`
      : pin.kind === 'home-anchor'
        ? `data-action="map-jump-stop" data-day="${esc(pin.dayId)}" data-stop-id=""`
        : pin.kind === 'unassigned'
          ? `data-action="map-jump-stop" data-day="directory" data-stop-id="${esc(pin.stopId)}"`
          : `data-action="map-jump-stop" data-day="${esc(pin.dayId)}" data-stop-id="${esc(pin.stopId)}"`;

  const isPhotoMode = appState.prefs.viewMode === 'photo';
  const mapPhotoSize = appState.prefs.mapPhotoSize || 'compact';
  const mapPhotoFit = (appState.prefs.photoFit && appState.prefs.photoFit.map) || 'crop';
  const manualCropOn = Boolean(appState.prefs.enableManualCrop);
  const coverPhoto = isPhotoMode ? getStopCoverPhoto(pin.stop) : null;
  const coverUrl = coverPhoto ? getMediaUrl(coverPhoto.attachmentId) : '';
  const coverStyle = coverPhoto ? buildCropImgStyle(coverPhoto.crop, mapPhotoFit === 'crop') : '';
  const photoCount = pin.stop && Array.isArray(pin.stop.photos) ? pin.stop.photos.length : 0;
  const containerAttr = pin.kind === 'hotel' ? 'hotel-base' : (pin.kind === 'unassigned' ? 'unassigned' : pin.dayId);
  const stopIdAttr = pin.kind === 'hotel' ? 'hotel-base' : (pin.stopId || '');
  const gImagesUrl = isPhotoMode ? buildGoogleImagesUrl(pin.stop || pin, trip, lang) : '';

  const photoHtml = isPhotoMode
    ? coverUrl
      ? `<div class="map-preview-photo-wrap is-size-${esc(mapPhotoSize)}">` +
          `<button type="button" class="map-preview-photo is-size-${esc(mapPhotoSize)} is-fit-${esc(mapPhotoFit)}" data-action="open-stop-photo-viewer" data-container="${esc(containerAttr)}" data-stop-id="${esc(stopIdAttr)}" data-attachment-id="${esc(coverPhoto.attachmentId)}" aria-label="${esc(bi(pin.title, lang))}">` +
            `<img src="${esc(coverUrl)}" alt="${esc(bi(pin.title, lang))}" loading="lazy"${coverStyle ? ` style="${esc(coverStyle)}"` : ''}>` +
            (photoCount > 1 ? `<span class="photo-thumb-count tabular">${photoCount}</span>` : '') +
          '</button>' +
          (manualCropOn
            ? `<button type="button" class="map-thumb-mini-act is-crop" data-action="open-photo-crop" data-target-kind="stop" data-container="${esc(containerAttr)}" data-stop-id="${esc(stopIdAttr)}" data-photo-id="${esc(coverPhoto.id)}" title="${esc(ui(lang, 'adjustCropBtn'))}" aria-label="${esc(ui(lang, 'adjustCropBtn'))}">${iconHtml('crop')}</button>`
            : '') +
        '</div>'
      : `<button type="button" class="map-preview-photo-empty is-size-${esc(mapPhotoSize)}" data-action="trigger-stop-photo-upload" data-container="${esc(containerAttr)}" data-stop-id="${esc(stopIdAttr)}" title="${esc(ui(lang, 'uploadPhotoBtn'))}">` +
          iconHtml('camera') +
          `<span>${esc(ui(lang, 'mapAddPhotoBtn'))}</span>` +
        '</button>'
    : '';

  const textBodyHtml =
    `<h3 class="map-preview-title">${esc(bi(pin.title, lang))}</h3>` +
    (secTitle || (pin.subtitle && bi(pin.subtitle, lang))
      ? `<div class="map-preview-sub">${esc([bi(pin.subtitle, lang), secTitle].filter(Boolean).join(' · '))}</div>`
      : '') +
    '<div class="map-preview-meta-row">' +
      (pin.nativeName || pin.nativeAddress
        ? `<span class="map-preview-native">${esc(pin.nativeName || pin.nativeAddress)}</span>`
        : '<span></span>') +
      (pin.pinned ? `<span class="map-preview-coords tabular">${esc(formatCoordsShort(pin.lat, pin.lng))}</span>` : '') +
    '</div>';

  return (
    `<div class="map-preview-card${isPhotoMode ? ` has-photo is-photo-${esc(mapPhotoSize)}` : ''}" role="region" aria-label="Selected Stop Preview">` +
      '<div class="map-preview-top">' +
        '<div class="map-preview-badges">' +
          `<span class="map-day-pill-solid tabular" style="background:${esc(pin.dayColor)}">${esc(badgeText)}</span>` +
          (pin.clock ? `<span class="pill tabular">${esc(pin.clock)}</span>` : '') +
          `<span class="pill cat-badge-${esc(pin.category)}">${categoryIcon(pin.category)} ${esc(categoryLabel(lang, pin.category))}</span>` +
        '</div>' +
        `<button type="button" class="map-preview-close" data-action="map-close-preview" aria-label="Close">${iconHtml('close')}</button>` +
      '</div>' +
      (isPhotoMode && mapPhotoSize === 'large'
        ? photoHtml + textBodyHtml
        : isPhotoMode
          ? `<div class="map-preview-photo-row">${photoHtml}<div class="map-preview-photo-body">${textBodyHtml}</div></div>`
          : textBodyHtml) +
      `<div class="map-preview-actions${isPhotoMode ? ' is-photo-actions' : ''}">` +
        renderSplitMapButton({ trip, lang, stop: pin.stop, compact: isPhotoMode, align: 'left' }) +
        (isPhotoMode
          ? `<a class="btn btn-sm map-gimages-btn" href="${esc(gImagesUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(ui(lang, 'findPhotoGoogleBtn'))}" aria-label="${esc(ui(lang, 'findPhotoGoogleBtn'))}">${iconHtml('search')} ${esc(ui(lang, 'findPhotoGoogleShort'))}</a>` +
            `<button type="button" class="btn btn-sm map-paste-photo-btn" data-action="paste-stop-photo" data-container="${esc(containerAttr)}" data-stop-id="${esc(stopIdAttr)}" title="${esc(ui(lang, 'pastePhotoBtn'))}" aria-label="${esc(ui(lang, 'pastePhotoBtn'))}">${iconHtml('clipboard')} ${esc(ui(lang, 'mapPastePhotoShort'))}</button>`
          : '') +
        `<button type="button" class="btn btn-primary map-preview-jump${isPhotoMode ? ' is-compact-jump' : ''}" ${jumpAttrs} title="${esc(ui(lang, 'mapJumpToStop'))}" aria-label="${esc(ui(lang, 'mapJumpToStop'))}">${esc(isPhotoMode ? ui(lang, 'mapJumpStopShort') : ui(lang, 'mapJumpToStop'))} →</button>` +
      '</div>' +
    '</div>'
  );
}

function renderSelectedStationCard(trip, station, lang) {
  if (!station) return '';
  const isTransfer = Boolean(station.isTransfer && station.fromSeg && station.toSeg);
  const emoji = isTransfer ? '⇄' : (station.type === 'bus' ? '🚌' : (station.type === 'train' ? '🚆' : (station.type === 'ferry' ? '⛴️' : '🚇')));
  const typeLbl = isTransfer
    ? ui(lang, 'mapTransferStationRole')
    : station.type === 'bus'
      ? ui(lang, 'stationTypeBus')
      : station.type === 'train'
        ? ui(lang, 'stationTypeTrain')
        : ui(lang, 'stationTypeSubway');
  const roleLbl = isTransfer
    ? ui(lang, 'mapTransferStationRole')
    : (station.role === 'alighting' ? ui(lang, 'stationRoleAlighting') : ui(lang, 'stationRoleBoarding'));
  const roleBadgeText = isTransfer
    ? ui(lang, 'mapTransferStationTitle', { a: getCircledNum(station.subStepNumber || 1), b: getCircledNum(station.nextSubStepNumber || 2) })
    : station.subStepNumber != null
      ? `${getCircledNum(station.subStepNumber)} ${ui(lang, 'mapStationSubStepBadge', { n: station.subStepNumber, role: roleLbl })}`
      : roleLbl;
  const dayBadge = `${ui(lang, 'dayPrefix')}${station.dayNumber}${ui(lang, 'daySuffix')}`;
  const tc = station.tc || null;
  const freqStr = tc && tc.frequency ? bi(tc.frequency, lang) : '';
  const firstLastStr = (tc && tc.firstLastService) || '';
  const fareStr = formatTransitFare(trip, tc, lang);
  const segSummary = formatTransitSegmentsSummary(tc, lang);
  const tcNote = tc && tc.text ? bi(tc.text, lang) : '';
  const durMin = parseTransitDurationMins(tc);
  const durLabel = tc && tc.duration && bi(tc.duration, lang)
    ? bi(tc.duration, lang)
    : (durMin > 0 ? formatDurationMins(durMin, lang) : '');
  const segIdxAttr = station.segmentIndex != null ? ` data-seg-idx="${esc(station.segmentIndex)}"` : '';
  const stationDisplayTitle = formatStationDisplayName(station, lang) || station.name;

  // Build rich ride / transfer info block (stopCount, prevStation, official lineColor, transfer platform note)
  const renderLinePillHtml = (seg) => {
    if (!seg) return '';
    const lbl = getTransitSegmentLabel(seg, lang) || getTransitModeShortLabel(seg.mode, lang);
    const col = seg.lineColor || '';
    const ink = col ? getContrastTextColor(col) : '';
    const stCount = seg.stopCount ? ui(lang, 'segStopCountBadge', { n: seg.stopCount }) : '';
    const prevNm = seg.prevStation ? formatPrevStationName(seg.prevStation, lang) : '';
    const prevTxt = prevNm ? ui(lang, 'segPrevStationBadge', { name: prevNm }) : '';
    return (
      '<div class="map-station-line-row">' +
        `<span class="map-line-color-pill"${col ? ` style="background:${esc(col)};color:${esc(ink)}"` : ''}>${esc(lbl)}</span>` +
        (stCount ? `<span class="pill tabular">${esc(stCount)}</span>` : '') +
        (prevTxt ? `<span class="pill pill-outline map-prev-stop-pill">${esc(prevTxt)}</span>` : '') +
      '</div>'
    );
  };

  let richRideBoxHtml = '';
  if (isTransfer) {
    const tr = resolveTransferBetweenVehicles(station.fromSeg, station.toSeg, lang);
    richRideBoxHtml =
      '<div class="map-transfer-detail-box">' +
        (tr && tr.text
          ? `<div class="map-transfer-banner">⇄ ${esc(tr.text)}</div>`
          : '') +
        `<div class="map-transfer-leg-item"><span class="map-transfer-dir">${esc(ui(lang, 'mapTransferArriveLine'))}</span>${renderLinePillHtml(station.fromSeg)}</div>` +
        `<div class="map-transfer-leg-item"><span class="map-transfer-dir">${esc(ui(lang, 'mapTransferDepartLine'))}</span>${renderLinePillHtml(station.toSeg)}</div>` +
      '</div>';
  } else if (station.segObj && (station.segObj.lineColor || station.segObj.stopCount || station.segObj.prevStation)) {
    const seg = station.segObj;
    const stCount = seg.stopCount ? ui(lang, 'segStopCountBadge', { n: seg.stopCount }) : '';
    const prevNm = seg.prevStation ? formatPrevStationName(seg.prevStation, lang) : '';
    const prevTxt = prevNm ? ui(lang, 'segPrevStationBadge', { name: prevNm }) : '';
    const showPrev = station.role === 'alighting' && prevTxt;
    const col = seg.lineColor || '';
    const ink = col ? getContrastTextColor(col) : '';
    richRideBoxHtml =
      '<div class="map-station-ride-meta">' +
        (col ? `<span class="map-line-color-pill" style="background:${esc(col)};color:${esc(ink)}">${esc(getTransitSegmentLabel(seg, lang) || getTransitModeShortLabel(seg.mode, lang))}</span>` : '') +
        (stCount ? `<span class="pill tabular">${esc(stCount)}</span>` : '') +
        (showPrev ? `<span class="pill pill-warning map-prev-stop-pill">${esc(prevTxt)}</span>` : '') +
      '</div>';
  }

  const isPhotoMode = appState.prefs.viewMode === 'photo';
  const mapPhotoSize = appState.prefs.mapPhotoSize || 'compact';
  const mapPhotoFit = (appState.prefs.photoFit && appState.prefs.photoFit.map) || 'crop';
  const manualCropOn = Boolean(appState.prefs.enableManualCrop);
  const stationPhotoId = station.photoAttachmentId || '';
  const stationPhotoUrl = stationPhotoId ? getMediaUrl(stationPhotoId) : '';
  const stationCropStyle = stationPhotoUrl ? buildCropImgStyle(station.photoCrop, mapPhotoFit === 'crop') : '';
  const routeImgs = (tc && Array.isArray(tc.routeImages)) ? tc.routeImages : [];
  const firstRouteUrl = routeImgs.length ? getMediaUrl(routeImgs[0].attachmentId) : '';
  const primaryThumbUrl = stationPhotoUrl || firstRouteUrl;
  const primaryThumbIsStation = Boolean(stationPhotoUrl);
  const totalMediaCount = (stationPhotoUrl ? 1 : 0) + routeImgs.filter((r) => r && r.attachmentId && getMediaUrl(r.attachmentId)).length;

  const stationMapTarget = {
    title: { 'zh-Hant': station.name, en: station.nameEn || station.name },
    nativeName: station.nativeName || station.name,
    lat: station.lat,
    lng: station.lng
  };
  const gImagesUrl = isPhotoMode ? buildGoogleImagesUrl(stationMapTarget, trip, lang) : '';

  const stationThumbHtml = isPhotoMode
    ? primaryThumbUrl
      ? `<div class="map-preview-photo-wrap is-size-${esc(mapPhotoSize)}">` +
          `<button type="button" class="map-preview-photo is-size-${esc(mapPhotoSize)} is-fit-${esc(mapPhotoFit)}" data-action="open-station-media-viewer" data-day="${esc(station.dayId)}" data-from-id="${esc(station.fromId)}" data-to-id="${esc(station.toId)}" data-role="${esc(station.role)}"${segIdxAttr} data-index="0" aria-label="${esc(stationDisplayTitle)}">` +
            `<img src="${esc(primaryThumbUrl)}" alt="${esc(stationDisplayTitle)}" loading="lazy"${primaryThumbIsStation && stationCropStyle ? ` style="${esc(stationCropStyle)}"` : ''}>` +
            (totalMediaCount > 1 ? `<span class="photo-thumb-count tabular">${totalMediaCount}</span>` : '') +
          '</button>' +
          '<div class="map-station-thumb-tools">' +
            `<button type="button" class="map-thumb-mini-act" data-action="trigger-station-photo-upload" data-day="${esc(station.dayId)}" data-from-id="${esc(station.fromId)}" data-to-id="${esc(station.toId)}" data-role="${esc(station.role)}"${segIdxAttr} title="${esc(stationPhotoId ? ui(lang, 'mapReplaceStationPhotoBtn') : ui(lang, 'mapAddStationPhotoBtn'))}" aria-label="${esc(ui(lang, 'mapReplaceStationPhotoBtn'))}">${iconHtml('camera')}</button>` +
            (manualCropOn && primaryThumbIsStation
              ? `<button type="button" class="map-thumb-mini-act" data-action="open-photo-crop" data-target-kind="station" data-day="${esc(station.dayId)}" data-from-id="${esc(station.fromId)}" data-to-id="${esc(station.toId)}" data-role="${esc(station.role)}"${segIdxAttr} title="${esc(ui(lang, 'adjustCropBtn'))}" aria-label="${esc(ui(lang, 'adjustCropBtn'))}">${iconHtml('crop')}</button>`
              : '') +
            (stationPhotoId
              ? `<button type="button" class="map-thumb-mini-act is-danger" data-action="remove-station-photo" data-day="${esc(station.dayId)}" data-from-id="${esc(station.fromId)}" data-to-id="${esc(station.toId)}" data-role="${esc(station.role)}"${segIdxAttr} title="${esc(ui(lang, 'mapRemoveStationPhotoBtn'))}" aria-label="${esc(ui(lang, 'mapRemoveStationPhotoBtn'))}">&times;</button>`
              : '') +
          '</div>' +
        '</div>'
      : `<button type="button" class="map-preview-photo-empty is-size-${esc(mapPhotoSize)}" data-action="trigger-station-photo-upload" data-day="${esc(station.dayId)}" data-from-id="${esc(station.fromId)}" data-to-id="${esc(station.toId)}" data-role="${esc(station.role)}"${segIdxAttr} title="${esc(ui(lang, 'mapAddStationPhotoBtn'))}">` +
          iconHtml('camera') +
          `<span>${esc(ui(lang, 'mapAddPhotoBtn'))}</span>` +
        '</button>'
    : '';

  const segLabelLine = station.segObj ? getTransitSegmentLabel(station.segObj, lang) : '';
  const stationTextBodyHtml =
    `<h3 class="map-preview-title">${esc(stationDisplayTitle)}</h3>` +
    (segLabelLine
      ? `<div class="map-preview-sub">${esc(segLabelLine)}</div>`
      : '') +
    '<div class="map-preview-meta-row">' +
      `<button type="button" class="btn btn-sm map-station-copy-mini" data-action="copy" data-text="${esc(station.nativeName || station.name)}">${iconHtml('copy')} ${esc(ui(lang, 'stationCopyNameBtn'))}</button>` +
      `<span class="map-preview-coords tabular">${esc(formatCoordsShort(station.lat, station.lng))}</span>` +
    '</div>';

  return (
    `<div class="map-preview-card map-station-card${isPhotoMode ? ` has-photo is-photo-${esc(mapPhotoSize)}` : ''}" role="region" aria-label="Selected Station Preview">` +
      '<div class="map-preview-top">' +
        '<div class="map-preview-badges">' +
          `<span class="map-day-pill-solid tabular" style="background:${esc(station.dayColor)}">${esc(dayBadge)}</span>` +
          `<span class="pill ${station.role === 'boarding' ? 'pill-primary' : 'pill-tint'}">${emoji} ${esc(roleBadgeText)}</span>` +
          `<span class="pill">${esc(typeLbl)}</span>` +
        '</div>' +
        `<button type="button" class="map-preview-close" data-action="map-close-preview" aria-label="Close">${iconHtml('close')}</button>` +
      '</div>' +
      (isPhotoMode && mapPhotoSize === 'large'
        ? stationThumbHtml + stationTextBodyHtml
        : isPhotoMode
          ? `<div class="map-preview-photo-row">${stationThumbHtml}<div class="map-preview-photo-body">${stationTextBodyHtml}</div></div>`
          : stationTextBodyHtml) +
      richRideBoxHtml +
      '<div class="map-station-leg-box">' +
        `<div class="map-station-leg-label">${esc(ui(lang, 'stationBelongsToLeg'))}: <strong>${esc(bi(station.fromTitle, lang))} → ${esc(bi(station.toTitle, lang))}</strong></div>` +
        (segSummary || tcNote || durLabel
          ? `<div class="map-station-leg-detail">${esc([segSummary || tcNote, durLabel].filter(Boolean).join(' · '))}</div>`
          : '') +
        (fareStr || freqStr || firstLastStr
          ? '<div class="pill-row" style="margin-top:4px">' +
              (fareStr ? `<span class="pill pill-primary tabular">${esc(ui(lang, 'transitFareShort'))}: ${esc(fareStr)}</span>` : '') +
              (freqStr ? `<span class="pill pill-tint">${iconHtml('clock')} ${esc(ui(lang, 'transitFreqShort'))}: ${esc(freqStr)}</span>` : '') +
              (firstLastStr ? `<span class="pill tabular">${esc(ui(lang, 'transitFirstLastShort'))}: ${esc(firstLastStr)}</span>` : '') +
            '</div>'
          : '') +
      '</div>' +
      `<div class="map-preview-actions${isPhotoMode ? ' is-photo-actions' : ''}">` +
        renderSplitMapButton({ trip, lang, stop: stationMapTarget, compact: isPhotoMode, align: 'left' }) +
        (isPhotoMode
          ? `<a class="btn btn-sm map-gimages-btn" href="${esc(gImagesUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(ui(lang, 'findPhotoGoogleBtn'))}" aria-label="${esc(ui(lang, 'findPhotoGoogleBtn'))}">${iconHtml('search')} ${esc(ui(lang, 'findPhotoGoogleShort'))}</a>` +
            `<button type="button" class="btn btn-sm map-paste-photo-btn" data-action="paste-station-photo" data-day="${esc(station.dayId)}" data-from-id="${esc(station.fromId)}" data-to-id="${esc(station.toId)}" data-role="${esc(station.role)}"${segIdxAttr} title="${esc(ui(lang, 'pastePhotoBtn'))}" aria-label="${esc(ui(lang, 'pastePhotoBtn'))}">${iconHtml('clipboard')} ${esc(ui(lang, 'mapPastePhotoShort'))}</button>`
          : '') +
        `<button type="button" class="btn btn-primary map-preview-jump${isPhotoMode ? ' is-compact-jump' : ''}" data-action="map-jump-transit" data-day="${esc(station.dayId)}" data-from-id="${esc(station.fromId)}" data-to-id="${esc(station.toId)}" title="${esc(ui(lang, 'stationJumpTransitBtn'))}" aria-label="${esc(ui(lang, 'stationJumpTransitBtn'))}">${esc(isPhotoMode ? ui(lang, 'mapJumpTransitShort') : ui(lang, 'stationJumpTransitBtn'))} →</button>` +
      '</div>' +
    '</div>'
  );
}

function stepModeIconHtml(mode) {
  if (mode === 'transfer') return '<span class="map-step-transfer-sym" aria-hidden="true">⇄</span>';
  if (mode === 'walk') return iconHtml('walk');
  if (isMetroMode(mode)) return iconHtml('metro');
  if (mode === 'train') return iconHtml('train');
  if (mode === 'taxi' || mode === 'car') return iconHtml('car');
  if (mode === 'ferry') return iconHtml('ferry');
  if (mode === 'other') return iconHtml('map');
  return iconHtml('bus');
}

function renderStepGuideCard(trip, stepCtx, lang) {
  if (!stepCtx || !stepCtx.leg || !stepCtx.activeMicro) return '';
  const { microIndex, totalMicros, activeMicro, legMicroSteps, leg, detailsExpanded } = stepCtx;
  const tc = leg.tc || null;
  const dayTag = `${ui(lang, 'dayPrefix')}${leg.dayNumber}${ui(lang, 'daySuffix')}`;
  const isFirst = microIndex <= 0;
  const isLast = microIndex >= totalMicros - 1;

  // Core Action Hero Line: Mode Icon + Official Line Color + Line Name + From → To + Duration
  const isVehicle = activeMicro.kind === 'vehicle';
  const isTransfer = activeMicro.kind === 'transfer';
  const lineColor = isVehicle && activeMicro.lineColor ? activeMicro.lineColor : '';
  const lineInk = lineColor ? getContrastTextColor(lineColor) : '';
  const badgeStyle = lineColor
    ? ` style="background:${esc(lineColor)};color:${esc(lineInk)};border-color:${esc(lineColor)}"`
    : '';
  const heroBorderStyle = lineColor
    ? ` style="--step-accent:${esc(lineColor)}"`
    : (isTransfer ? ' style="--step-accent:var(--status-warning)"' : '');

  // Collapsible Details content (kept strictly hidden until tapped)
  const legDurMin = parseTransitDurationMins(tc);
  const legDurLabel = tc && tc.duration && bi(tc.duration, lang)
    ? bi(tc.duration, lang)
    : (legDurMin > 0 ? formatDurationMins(legDurMin, lang) : '');
  const fareStr = formatTransitFare(trip, tc, lang);
  const freqStr = tc && tc.frequency ? bi(tc.frequency, lang) : '';
  const firstLastStr = (tc && tc.firstLastService) || '';
  const schedDepStr = getTransitScheduledDepartures(tc, lang);
  const schedDepHint = getScheduledDepartureHint(tc, lang);
  const nextBusStr = getTransitNextBusBackup(tc, lang);
  const extraNotesStr = tc && tc.extraNotes ? bi(tc.extraNotes, lang) : '';

  const activeSeg = activeMicro.seg || null;
  const segStopCount = activeSeg && activeSeg.stopCount ? ui(lang, 'segStopCountBadge', { n: activeSeg.stopCount }) : '';
  const segPrevName = activeSeg && activeSeg.prevStation ? formatPrevStationName(activeSeg.prevStation, lang) : '';
  const segPrevBadge = segPrevName ? ui(lang, 'segPrevStationBadge', { name: segPrevName }) : '';
  const segFreq = activeSeg ? getTransitSegmentFrequency(activeSeg, lang) : '';

  const detailsBtnLabel = detailsExpanded
    ? ui(lang, 'mapStepDetailsCollapse')
    : schedDepHint
      ? ui(lang, 'transitDetailsToggle', { tags: ui(lang, 'transitDetailsTagDep', { hint: schedDepHint }) })
      : ui(lang, 'mapStepDetailsToggle');

  // Build Google compact button targeting JUST this micro-step (or single station for same-station transfer)
  const googleBtnHtml = activeMicro.navStopOnly
    ? renderSplitMapButton({
        trip,
        lang,
        stop: activeMicro.navStopOnly,
        compact: true,
        miniLabel: true,
        openUp: true,
        align: 'right',
        primaryTone: true
      })
    : renderSplitMapButton({
        trip,
        lang,
        fromStop: activeMicro.navFromStop || leg.fromStop,
        toStop: activeMicro.navToStop || leg.toStop,
        mode: activeMicro.navMode || leg.mode || 'bus',
        compact: true,
        miniLabel: true,
        openUp: true,
        align: 'right',
        primaryTone: true
      });

  // Mini progress pills (1a · 1b · 1c) inside the current leg
  const miniProgressHtml = legMicroSteps.length > 1
    ? '<div class="map-micro-dots" role="tablist" aria-label="Micro-steps">' +
        legMicroSteps
          .map((ms) => {
            const isAct = ms.flatIndex === microIndex;
            const dotCol = ms.lineColor ? ` style="--ms-dot:${esc(ms.lineColor)}"` : '';
            return (
              `<button type="button" class="map-micro-dot${isAct ? ' active' : ''}${ms.lineColor ? ' has-color' : ''}" role="tab" aria-selected="${isAct ? 'true' : 'false'}" data-action="map-step-micro" data-micro-index="${ms.flatIndex}"${dotCol}>` +
                `${esc(ms.code)}` +
              '</button>'
            );
          })
          .join('') +
      '</div>'
    : `<span class="map-micro-total tabular">${microIndex + 1}/${totalMicros}</span>`;

  // Expanded Details Drawer HTML (hidden by default)
  let drawerHtml = '';
  if (detailsExpanded) {
    const ridePills = [];
    if (segStopCount) {
      ridePills.push(
        `<span class="pill tabular">${lineColor ? `<span class="map-step-line-dot" style="background:${esc(lineColor)}"></span>` : ''}${esc(segStopCount)}</span>`
      );
    }
    if (segPrevBadge) {
      ridePills.push(`<span class="pill pill-warning">${esc(segPrevBadge)}</span>`);
    }
    if (activeMicro.transferInfo && activeMicro.transferInfo.text) {
      ridePills.push(`<span class="pill pill-tint">⇄ ${esc(activeMicro.transferInfo.text)}</span>`);
    }
    if (fareStr) {
      ridePills.push(`<span class="pill pill-primary tabular">${esc(ui(lang, 'transitFareShort'))}: ${esc(fareStr)}</span>`);
    }
    if (segFreq || freqStr) {
      ridePills.push(`<span class="pill pill-tint">${iconHtml('clock')} ${esc(segFreq || freqStr)}</span>`);
    }
    if (firstLastStr) {
      ridePills.push(`<span class="pill tabular">${esc(ui(lang, 'transitFirstLastShort'))}: ${esc(firstLastStr)}</span>`);
    }

    const legStations = leg.stations || [];
    const stationsHtml = legStations.length
      ? '<div class="map-step-drawer-section">' +
          `<div class="map-step-drawer-label">${esc(ui(lang, 'mapStepStationsTitle'))}</div>` +
          '<div class="pill-row">' +
            legStations
              .map((st) => {
                const em = st.isTransfer ? '⇄' : (st.type === 'bus' ? '🚌' : (st.type === 'train' ? '🚆' : (st.type === 'ferry' ? '⛴️' : '🚇')));
                const dispSt = formatStationDisplayName(st, lang) || st.name;
                return `<button type="button" class="pill pill-outline map-step-station-chip" data-action="map-select-station" data-station-key="${esc(st.key)}">${em} ${esc(dispSt)}</button>`;
              })
              .join('') +
          '</div>' +
        '</div>'
      : '';

    drawerHtml =
      '<div class="map-step-drawer">' +
        '<div class="map-step-drawer-leg">' +
          `<strong>${esc(bi(leg.fromTitle, lang))} → ${esc(bi(leg.toTitle, lang))}</strong>` +
          (legDurLabel ? `<span class="tabular"> · ${esc(legDurLabel)}</span>` : '') +
        '</div>' +
        (ridePills.length ? `<div class="pill-row">${ridePills.join('')}</div>` : '') +
        (schedDepStr || nextBusStr
          ? '<div class="map-step-fixed-box tabular">' +
              (schedDepStr ? `<div><strong>${esc(ui(lang, 'transitScheduledDepShort'))}:</strong> ${esc(schedDepStr)}</div>` : '') +
              (nextBusStr ? `<div class="is-backup"><strong>${esc(ui(lang, 'transitNextBusShort'))}:</strong> ${esc(nextBusStr)}</div>` : '') +
            '</div>'
          : '') +
        (extraNotesStr ? `<div class="map-step-drawer-note">${esc(extraNotesStr)}</div>` : '') +
        stationsHtml +
        '<div class="map-step-drawer-foot">' +
          `<button type="button" class="btn btn-sm" data-action="map-jump-transit" data-day="${esc(leg.dayId)}" data-from-id="${esc(leg.fromId)}" data-to-id="${esc(leg.toId)}">${esc(ui(lang, 'mapStepJumpTimetable'))} →</button>` +
        '</div>' +
      '</div>';
  }

  return (
    `<div class="map-preview-card map-step-card${detailsExpanded ? ' is-expanded' : ' is-collapsed'}" role="region" aria-label="Step-by-Step Navigation Guide">` +
      '<div class="map-step-head">' +
        '<div class="map-step-head-left">' +
          `<span class="map-day-pill-solid map-step-code-pill tabular" style="background:${esc(leg.dayColor)}">${esc(`${dayTag} · ${activeMicro.code}`)}</span>` +
          miniProgressHtml +
        '</div>' +
        '<div class="map-step-nav-btns">' +
          `<button type="button" class="btn btn-sm map-step-nav-btn" data-action="map-step-prev"${isFirst ? ' disabled' : ''}>${iconHtml('chevronLeft')}<span>${esc(ui(lang, 'mapStepPrev'))}</span></button>` +
          `<button type="button" class="btn btn-sm map-step-nav-btn" data-action="map-step-next"${isLast ? ' disabled' : ''}><span>${esc(ui(lang, 'mapStepNext'))}</span>${iconHtml('chevronRight')}</button>` +
        '</div>' +
      '</div>' +
      `<div class="map-step-hero${lineColor ? ' has-line-color' : ''}${isTransfer ? ' is-transfer' : ''}"${heroBorderStyle}>` +
        `<span class="map-step-mode-pill${lineColor ? ' is-colored' : ''}${isTransfer ? ' is-transfer' : ''}"${badgeStyle}>` +
          `${stepModeIconHtml(activeMicro.mode)}<span>${esc(activeMicro.actionTitle)}</span>` +
        '</span>' +
        (activeMicro.routeText
          ? `<span class="map-step-hero-route">${esc(activeMicro.routeText)}</span>`
          : '') +
        (activeMicro.durationLabel
          ? `<span class="map-step-hero-dur tabular">· ${esc(activeMicro.durationLabel)}</span>`
          : '') +
      '</div>' +
      '<div class="map-step-compact-actions">' +
        `<button type="button" class="map-step-details-toggle${detailsExpanded ? ' is-open' : ''}" data-action="map-toggle-step-details" aria-expanded="${detailsExpanded ? 'true' : 'false'}">` +
          `<span>${esc(detailsBtnLabel)}</span>` +
          `<span class="map-step-caret" aria-hidden="true">${detailsExpanded ? '▴' : '▾'}</span>` +
        '</button>' +
        googleBtnHtml +
      '</div>' +
      drawerHtml +
    '</div>'
  );
}

function renderOfflineFallbackList(trip, fullData, lang, scope = 'destination') {
  const isActuallyOffline =
    appState.map.offline ||
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    !window.maplibregl;

  let html = '<div class="map-fallback-scroll">';

  if (isActuallyOffline) {
    html +=
      '<div class="map-offline-banner" role="status">' +
        '<div class="map-offline-banner-head">' +
          `<span style="display:inline-flex;align-items:center;gap:6px">${iconHtml('alert')} ${esc(ui(lang, 'mapOfflineTitle'))}</span>` +
          `<button type="button" class="btn btn-sm" data-action="map-retry-online">${esc(ui(lang, 'mapRetryBtn'))}</button>` +
        '</div>' +
        `<div class="map-offline-banner-sub">${esc(ui(lang, 'mapOfflineSub'))}</div>` +
      '</div>';
  }

  const filterDay = appState.map.filterDay || 'all';
  const scopedItems = [...fullData.pins, ...fullData.unpinned].filter((p) => (p.region || 'destination') === scope);
  const groups = [];

  if (scope === 'destination' && (filterDay === 'all' || filterDay === 'extras')) {
    const hotelEntries = scopedItems.filter((p) => p.kind === 'hotel');
    if (hotelEntries.length) {
      groups.push({
        id: 'hotel',
        title: ui(lang, 'hotel'),
        color: '#003747',
        items: hotelEntries
      });
    }
  }

  (trip.days || []).forEach((day, idx) => {
    if (filterDay !== 'all' && filterDay !== day.id) return;
    const dayItems = scopedItems
      .filter((p) => p.dayId === day.id)
      .sort((a, b) => (a.seq || 0) - (b.seq || 0));
    if (!dayItems.length) return;
    groups.push({
      id: day.id,
      title: `${ui(lang, 'dayPrefix')}${day.dayNumber}${ui(lang, 'daySuffix')} · ${bi(day.dateLabel, lang)}`,
      color: getDayColorHex(idx),
      items: dayItems
    });
  });

  if (scope === 'destination' && (filterDay === 'all' || filterDay === 'extras')) {
    const unassignedItems = scopedItems.filter((p) => p.kind === 'unassigned');
    if (unassignedItems.length) {
      groups.push({
        id: 'unassigned',
        title: ui(lang, 'unassigned'),
        color: '#475569',
        items: unassignedItems
      });
    }
  }

  if (!groups.length) {
    html += `<div class="card" style="text-align:center;color:var(--text-muted)">${esc(ui(lang, 'mapNoStopsYet'))}</div>`;
  } else {
    groups.forEach((grp) => {
      html +=
        '<div class="map-fallback-day-head">' +
          `<div class="map-fallback-day-title"><span class="map-day-dot" style="background:${esc(grp.color)};width:11px;height:11px"></span> ${esc(grp.title)}</div>` +
          `<span class="pill tabular">${grp.items.length}</span>` +
        '</div>';

      grp.items.forEach((item) => {
        const coordsText = item.pinned ? formatCoordsShort(item.lat, item.lng) : '';
        const badgeContent = item.kind === 'hotel'
          ? iconHtml('hotel')
          : item.kind === 'home-anchor'
            ? iconHtml('home')
            : (item.seq ? String(item.seq) : '•');
        const jumpAttrs =
          item.kind === 'hotel'
            ? `data-action="map-jump-stop" data-day="overview" data-stop-id=""`
            : item.kind === 'home-anchor'
              ? `data-action="map-jump-stop" data-day="${esc(item.dayId)}" data-stop-id=""`
              : item.kind === 'unassigned'
                ? `data-action="map-jump-stop" data-day="directory" data-stop-id="${esc(item.stopId)}"`
                : `data-action="map-jump-stop" data-day="${esc(item.dayId)}" data-stop-id="${esc(item.stopId)}"`;

        html +=
          '<article class="map-fallback-card">' +
            '<div class="map-fallback-card-top">' +
              `<span class="map-order-badge tabular" style="background:${esc(item.dayColor)}">${badgeContent}</span>` +
              '<div style="flex:1;min-width:0">' +
                `<div style="font-size:14px;font-weight:700;color:var(--text-primary);line-height:1.3">${esc(bi(item.title, lang))}</div>` +
                (item.nativeName || item.nativeAddress
                  ? `<div style="font-size:12px;color:var(--text-secondary);margin-top:2px">${esc(item.nativeName || item.nativeAddress)}</div>`
                  : '') +
                '<div class="pill-row" style="margin-top:5px">' +
                  (item.clock ? `<span class="pill tabular">${esc(item.clock)}</span>` : '') +
                  `<span class="pill cat-badge-${esc(item.category)}">${categoryIcon(item.category)} ${esc(categoryLabel(lang, item.category))}</span>` +
                  (item.pinned
                    ? `<span class="pill pill-success tabular">${iconHtml('pin')} ${esc(coordsText)}</span>`
                    : `<span class="pill pill-warning">${iconHtml('pin')} ${esc(ui(lang, 'locationUnpinned'))}</span>`) +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="map-fallback-card-actions">' +
              '<div class="pill-row">' +
                renderSplitMapButton({ trip, lang, stop: item.stop, compact: true }) +
                (item.pinned
                  ? `<button type="button" class="btn btn-sm" data-action="copy" data-text="${esc(`${item.lat.toFixed(6)}, ${item.lng.toFixed(6)}`)}">${iconHtml('copy')} ${esc(ui(lang, 'copyCoordsBtn'))}</button>`
                  : item.kind !== 'hotel'
                    ? `<button type="button" class="btn btn-sm" data-action="open-activity-editor" data-container="${esc(item.kind === 'unassigned' ? 'unassigned' : item.dayId)}" data-stop-id="${esc(item.stopId)}">${iconHtml('edit')} ${esc(ui(lang, 'editBtn'))}</button>`
                    : '') +
              '</div>' +
              `<button type="button" class="btn btn-sm" ${jumpAttrs}>${esc(ui(lang, 'jumpToDay'))}</button>` +
            '</div>' +
          '</article>';
      });
    });
  }

  html += '</div>';
  return html;
}

function buildMapOverlayHtml(trip) {
  const lang = appState.prefs.lang;
  const fullData = collectMapData(trip);
  const scope = getEffectiveMapScope(fullData);
  const filterDay = appState.map.filterDay || 'all';
  const filtered = filterMapData(fullData, filterDay, scope);
  const dropMode = Boolean(appState.map.dropPinMode);
  const offlineMode = isMapOfflineMode();
  const stepCtx = !offlineMode && !dropMode ? getActiveStepContext(trip, filtered) : null;

  const selectedStation = !dropMode && appState.map.selectedStationKey
    ? filtered.stations.find((st) => st.key === appState.map.selectedStationKey) || null
    : null;
  const selectedPin = !dropMode && !selectedStation && appState.map.selectedPinKey
    ? filtered.pins.find((p) => p.key === appState.map.selectedPinKey) || null
    : null;

  const activeDayIndex = (trip.days || []).findIndex((d) => d.id === filterDay);
  const activeDayObj = activeDayIndex >= 0 ? trip.days[activeDayIndex] : null;
  const activeDayGoogleRoutes = activeDayObj ? buildGoogleMultiStopDayRoutes(trip, activeDayObj, activeDayIndex, lang, { region: scope }) : [];

  const scopeDayIds = scope === 'home'
    ? new Set([
        ...fullData.pins.filter((p) => p.region === 'home').map((p) => p.dayId),
        ...fullData.legs.filter((l) => l.region === 'home').map((l) => l.dayId)
      ])
    : null;

  const scopeSwitchHtml = fullData.hasHomeRegion
    ? '<div class="map-scope-switch" role="tablist" aria-label="Map Region Scope">' +
        `<button type="button" class="map-scope-btn${scope === 'destination' ? ' active' : ''}" role="tab" aria-selected="${scope === 'destination' ? 'true' : 'false'}" data-action="map-set-scope" data-scope="destination">${esc(ui(lang, 'mapScopeDestination'))}</button>` +
        `<button type="button" class="map-scope-btn${scope === 'home' ? ' active' : ''}" role="tab" aria-selected="${scope === 'home' ? 'true' : 'false'}" data-action="map-set-scope" data-scope="home">${esc(ui(lang, 'mapScopeHome'))}</button>` +
      '</div>'
    : '';

  const dayPillsHtml =
    `<button type="button" class="map-filter-pill ${filterDay === 'all' && !appState.map.stepMode ? 'active' : ''}" data-action="map-filter-day" data-day="all">${esc(ui(lang, 'mapAllDays'))}</button>` +
    `<button type="button" class="map-filter-pill map-step-pill ${appState.map.stepMode ? 'active' : ''}" data-action="map-toggle-step-mode">${iconHtml('navigation')} ${esc(appState.map.stepMode ? ui(lang, 'mapStepModeExit') : ui(lang, 'mapStepModeBtn'))}</button>` +
    (trip.days || [])
      .map((d, idx) => {
        if (scopeDayIds && !scopeDayIds.has(d.id)) return '';
        const color = getDayColorHex(idx);
        const active = filterDay === d.id;
        return (
          `<button type="button" class="map-filter-pill ${active ? 'active' : ''}" data-action="map-filter-day" data-day="${esc(d.id)}"${active ? ` style="background:${esc(color)}"` : ''}>` +
            `<span class="map-day-dot" style="background:${esc(color)}"></span>` +
            `${esc(ui(lang, 'dayPrefix') + d.dayNumber + ui(lang, 'daySuffix'))}` +
          '</button>'
        );
      })
      .join('') +
    (scope === 'destination'
      ? `<button type="button" class="map-filter-pill ${filterDay === 'extras' ? 'active' : ''}" data-action="map-filter-day" data-day="extras">${esc(ui(lang, 'mapExtrasFilter'))}</button>`
      : '');

  const liveCoords = appState.map.dropPinCoords || getSensibleTripCenter(trip, scope);

  const isPhotoMode = appState.prefs.viewMode === 'photo';
  const isCompactStepTop = Boolean(stepCtx && !dropMode && !offlineMode);
  let topHtml = `<div class="map-top-overlay${isCompactStepTop ? ' is-step-slim' : ''}">`;
  if (dropMode) {
    topHtml +=
      '<div class="drop-pin-banner" role="status">' +
        `<div class="drop-pin-banner-text">${iconHtml('crosshair')} ${esc(ui(lang, 'dropPinBannerText'))}</div>` +
        `<button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.2);color:#fff;border-color:rgba(255,255,255,0.35);white-space:nowrap;flex-shrink:0" data-action="cancel-drop-pin">${esc(ui(lang, 'cancelBtn'))}</button>` +
      '</div>';
  } else if (isCompactStepTop) {
    // Compact single-row top bar in Step-by-Step mode to maximize visible map height
    const slimDayPills =
      `<button type="button" class="map-filter-pill map-step-pill active" data-action="map-toggle-step-mode">${iconHtml('navigation')} ${esc(ui(lang, 'mapStepModeExit'))}</button>` +
      (trip.days || [])
        .map((d, idx) => {
          if (scopeDayIds && !scopeDayIds.has(d.id)) return '';
          const color = getDayColorHex(idx);
          const active = filterDay === d.id;
          return (
            `<button type="button" class="map-filter-pill ${active ? 'active' : ''}" data-action="map-filter-day" data-day="${esc(d.id)}"${active ? ` style="background:${esc(color)}"` : ''}>` +
              `<span class="map-day-dot" style="background:${esc(color)}"></span>` +
              `${esc(ui(lang, 'dayPrefix') + d.dayNumber + ui(lang, 'daySuffix'))}` +
            '</button>'
          );
        })
        .join('');
    topHtml += `<div class="map-day-filter-strip is-step-slim" role="tablist" aria-label="Step Mode Day Filter">${slimDayPills}</div>`;
  } else {
    topHtml +=
      scopeSwitchHtml +
      `<div class="map-day-filter-strip" role="tablist" aria-label="Map Day Filter">${dayPillsHtml}</div>` +
      '<div class="map-action-bar">' +
        '<div class="map-action-group">' +
          `<button type="button" class="map-float-btn" data-action="map-back-itinerary">${iconHtml('back')} ${esc(ui(lang, 'mapBackItinerary'))}</button>` +
          `<button type="button" class="map-float-btn" data-action="map-toggle-view-mode">${offlineMode ? `${iconHtml('map')} ${esc(ui(lang, 'mapSwitchCanvas'))}` : `${iconHtml('list')} ${esc(ui(lang, 'mapSwitchList'))}`}</button>` +
          '<div class="map-view-mode-toggle" role="group" aria-label="View Mode">' +
            `<button type="button" class="map-view-mode-btn${!isPhotoMode ? ' active' : ''}" data-action="set-view-mode" data-mode="text">${esc(ui(lang, 'viewModeText'))}</button>` +
            `<button type="button" class="map-view-mode-btn${isPhotoMode ? ' active' : ''}" data-action="set-view-mode" data-mode="photo">${iconHtml('image')} ${esc(ui(lang, 'viewModePhoto'))}</button>` +
          '</div>' +
        '</div>' +
        '<div class="map-action-group">' +
          (activeDayGoogleRoutes.length === 1
            ? `<a class="map-float-btn is-gmaps-day" href="${esc(activeDayGoogleRoutes[0].url)}" target="_blank" rel="noopener noreferrer">${iconHtml('navigation')} ${esc(ui(lang, 'openDayRouteGmapsShort'))}</a>`
            : activeDayGoogleRoutes.length > 1
              ? activeDayGoogleRoutes
                  .map(
                    (r) =>
                      `<a class="map-float-btn is-gmaps-day" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${iconHtml('navigation')} ${esc(ui(lang, 'openDayRoutePartBtn', { part: r.part, total: r.totalParts }))}</a>`
                  )
                  .join('')
              : '') +
          (!offlineMode
            ? `<button type="button" class="map-float-btn is-accent" data-action="start-drop-pin-map">${iconHtml('crosshair')} ${esc(ui(lang, 'dropPinBtnShort'))}</button>`
            : '') +
          `<button type="button" class="map-float-btn" data-action="open-kml-modal">${iconHtml('download')} ${esc(ui(lang, 'kmlBtnShort'))}</button>` +
        '</div>' +
      '</div>';
  }
  topHtml += '</div>';

  const hasBottomCard = Boolean(selectedStation || selectedPin || stepCtx);
  const gps = appState.map.gps || {};
  const gpsBtnClasses = ['map-round-ctrl'];
  if (gps.status === 'locating') gpsBtnClasses.push('is-locating');
  if (gps.status === 'active') gpsBtnClasses.push('is-gps-active');
  if (gps.following) gpsBtnClasses.push('is-gps-following');

  let bodyHtml = '';
  if (offlineMode) {
    bodyHtml = renderOfflineFallbackList(trip, fullData, lang, scope);
  } else if (dropMode) {
    bodyHtml =
      '<div class="drop-pin-crosshair" aria-hidden="true">' +
        '<div class="drop-pin-marker-head"><span class="drop-pin-marker-dot"></span></div>' +
        '<div class="drop-pin-target-ring"></div>' +
      '</div>' +
      '<div class="drop-pin-confirm-bar">' +
        '<div class="drop-pin-coords-row">' +
          `<span>${esc(ui(lang, 'dropPinSelectedCoords'))}</span>` +
          `<strong id="drop-pin-live-coords" class="tabular">${esc(formatCoordsShort(liveCoords.lat, liveCoords.lng))}</strong>` +
        '</div>' +
        '<div class="drop-pin-btn-row">' +
          `<button type="button" class="btn btn-sm" data-action="cancel-drop-pin">${esc(ui(lang, 'cancelBtn'))}</button>` +
          `<button type="button" class="btn btn-primary btn-sm" data-action="confirm-drop-pin">${iconHtml('pin')} ${esc(ui(lang, 'dropPinConfirmBtn'))}</button>` +
        '</div>' +
      '</div>';
  } else {
    const hasSegments = filtered.segments && filtered.segments.length > 0;
    bodyHtml =
      '<div class="map-right-controls">' +
        `<button type="button" id="map-locate-btn" class="${gpsBtnClasses.join(' ')}" data-action="map-locate-me" title="${esc(ui(lang, 'mapLocateMeTitle'))}" aria-label="${esc(ui(lang, 'mapLocateMeTitle'))}">${iconHtml('locate')}</button>` +
        `<button type="button" class="map-round-ctrl" data-action="map-fit-bounds" title="${esc(ui(lang, 'mapRecenterTitle'))}" aria-label="${esc(ui(lang, 'mapRecenterTitle'))}">${iconHtml('crosshair')}</button>` +
      '</div>' +
      (hasSegments && !hasBottomCard
        ? '<div class="map-mode-legend" aria-label="Route Legend">' +
            `<span class="map-legend-item"><span class="map-legend-swatch is-road"></span>${esc(ui(lang, 'mapLegendRoad'))}</span>` +
            `<span class="map-legend-item"><span class="map-legend-swatch is-rail"></span>${esc(ui(lang, 'mapLegendRail'))}</span>` +
            `<span class="map-legend-item"><span class="map-legend-swatch is-walk"></span>${esc(ui(lang, 'mapLegendWalk'))}</span>` +
          '</div>'
        : '');

    if (selectedStation) {
      bodyHtml += renderSelectedStationCard(trip, selectedStation, lang);
    } else if (selectedPin) {
      bodyHtml += renderSelectedPreviewCard(trip, selectedPin, lang);
    } else if (stepCtx) {
      bodyHtml += renderStepGuideCard(trip, stepCtx, lang);
    } else if (filtered.pins.length === 0) {
      bodyHtml +=
        '<div class="map-empty-hint">' +
          `<div style="font-size:12.5px;color:var(--text-secondary);line-height:1.4">${esc(ui(lang, 'mapEmptyHint'))}</div>` +
          `<button type="button" class="btn btn-primary btn-sm" style="flex-shrink:0" data-action="start-drop-pin-map">${iconHtml('crosshair')} ${esc(ui(lang, 'dropPinBtnShort'))}</button>` +
        '</div>';
    }
  }

  return {
    topHtml,
    bodyHtml,
    hasPreview: hasBottomCard,
    offlineMode,
    filtered,
    stepCtx,
    scope
  };
}

/**
 * Initial shell markup for #main-slot when switching onto the Map tab.
 */
export function renderMapShellHtml() {
  return (
    '<section class="map-screen" id="map-screen-root">' +
      '<div id="map-canvas-host" class="map-canvas-host" aria-label="Interactive Trip Map"></div>' +
      '<div id="map-ui-top"></div>' +
      '<div id="map-ui-body" style="display:contents"></div>' +
    '</section>'
  );
}

function updateDropPinLiveReadout() {
  if (!mapInstance || !appState.map.dropPinMode) return;
  const c = mapInstance.getCenter();
  if (!c || !isValidLatLng(c.lat, c.lng)) return;
  appState.map.dropPinCoords = {
    lat: Number(c.lat.toFixed(6)),
    lng: Number(c.lng.toFixed(6))
  };
  const el = document.getElementById('drop-pin-live-coords');
  if (el) {
    el.textContent = formatCoordsShort(appState.map.dropPinCoords.lat, appState.map.dropPinCoords.lng);
  }
}

function hydrateRouteCache() {
  if (routeCacheHydrated) return Promise.resolve();
  if (routeCacheHydratePromise) return routeCacheHydratePromise;
  routeCacheHydratePromise = getAllRouteCache()
    .then((records) => {
      records.forEach((rec) => {
        if (rec && rec.key && Array.isArray(rec.coordinates) && rec.coordinates.length >= 2) {
          routeSegmentCache.set(rec.key, rec.coordinates);
        }
      });
      routeCacheHydrated = true;
    })
    .catch(() => {
      routeCacheHydrated = true;
    });
  return routeCacheHydratePromise;
}

async function fetchOsrmSegment(pair) {
  const baseUrl = pair.profile === 'foot' ? OSRM_FOOT_URL : OSRM_DRIVING_URL;
  const url =
    `${baseUrl}/${pair.from[0].toFixed(6)},${pair.from[1].toFixed(6)};` +
    `${pair.to[0].toFixed(6)},${pair.to[1].toFixed(6)}?overview=full&geometries=geojson`;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), OSRM_TIMEOUT_MS) : null;
  try {
    const resp = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const coords = data && data.routes && data.routes[0] && data.routes[0].geometry && data.routes[0].geometry.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) {
      throw new Error('Empty route geometry');
    }
    routeSegmentCache.set(pair.key, coords);
    failedRouteAt.delete(pair.key);
    await saveRouteCache(pair.key, coords).catch(() => {});
    return true;
  } catch {
    failedRouteAt.set(pair.key, Date.now());
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function selectVisibleRouteSegments(filteredSegs, stepCtx) {
  if (!stepCtx || !stepCtx.leg) return filteredSegs;
  const legSegs = filteredSegs.filter((s) => s.legKey === stepCtx.leg.legKey);
  const micro = stepCtx.activeMicro;
  if (micro) {
    const activeSegs = Array.isArray(micro.routeSegments) ? micro.routeSegments : [];
    const mutedContext = legSegs.map((s) => ({ ...s, muted: true }));
    const activeHighlighted = activeSegs.map((s) => ({ ...s, muted: false }));
    return [...mutedContext, ...activeHighlighted];
  }
  return legSegs;
}

function refreshVisibleRouteLayers() {
  if (!mapInstance || !mapLoaded || appState.activeTab !== 'map') return;
  const currentTrip = getActiveTrip();
  if (!currentTrip) return;
  const d = collectMapData(currentTrip);
  const filterDay = appState.map.filterDay || 'all';
  const f = filterMapData(d, filterDay);
  const stepCtx = getActiveStepContext(currentTrip, f);
  const visibleSegs = selectVisibleRouteSegments(f.segments, stepCtx);
  syncRouteLayers(visibleSegs, filterDay === 'all' && !stepCtx, { triggerFetch: false });
}

async function processRouteQueue() {
  if (routeQueueRunning) return;
  routeQueueRunning = true;
  try {
    while (routeFetchQueue.length > 0) {
      if (isMapOfflineMode() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        routeFetchQueue = [];
        break;
      }
      const batch = routeFetchQueue.splice(0, OSRM_BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (pair) => {
          try {
            return await fetchOsrmSegment(pair);
          } finally {
            inFlightRouteKeys.delete(pair.key);
          }
        })
      );
      if (results.some(Boolean)) {
        refreshVisibleRouteLayers();
      }
      if (routeFetchQueue.length > 0) {
        await new Promise((r) => setTimeout(r, OSRM_BATCH_DELAY_MS));
      }
    }
  } finally {
    routeQueueRunning = false;
  }
}

function enqueueMissingRoutePairs(pairs) {
  if (!pairs || !pairs.length) return;
  if (isMapOfflineMode() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  const now = Date.now();
  let added = false;

  for (const pair of pairs) {
    if (routeSegmentCache.has(pair.key) || inFlightRouteKeys.has(pair.key)) continue;
    const failedTs = failedRouteAt.get(pair.key);
    if (failedTs && now - failedTs < ROUTE_FAIL_COOLDOWN_MS) continue;
    inFlightRouteKeys.add(pair.key);
    routeFetchQueue.push(pair);
    added = true;
  }

  if (added) {
    processRouteQueue();
  }
}

function buildRouteGeoJson(segments) {
  const missingPairs = [];
  const features = (segments || []).map((seg) => {
    let coords = [seg.from, seg.to];
    if (seg.styleKind === 'road' || seg.styleKind === 'walk') {
      const profile = seg.styleKind === 'walk' ? 'foot' : 'driving';
      const key = routePairKey(seg.from, seg.to, profile);
      const cached = routeSegmentCache.get(key);
      if (Array.isArray(cached) && cached.length >= 2) {
        coords = cached;
      } else {
        const approxDegDiff = Math.abs(seg.from[0] - seg.to[0]) + Math.abs(seg.from[1] - seg.to[1]);
        if (approxDegDiff > 0.00015) {
          missingPairs.push({ key, from: seg.from, to: seg.to, profile });
        }
      }
    }
    return {
      type: 'Feature',
      properties: {
        dayId: seg.dayId,
        color: seg.color,
        styleKind: seg.styleKind,
        muted: Boolean(seg.muted)
      },
      geometry: {
        type: 'LineString',
        coordinates: coords
      }
    };
  });

  return {
    geojson: {
      type: 'FeatureCollection',
      features
    },
    missingPairs
  };
}

function syncRouteLayers(segments, isAllDays, { triggerFetch = true } = {}) {
  if (!mapInstance || !mapLoaded) return;
  const { geojson, missingPairs } = buildRouteGeoJson(segments);

  const existing = mapInstance.getSource(ROUTE_SOURCE_ID);
  if (existing) {
    existing.setData(geojson);
  } else {
    mapInstance.addSource(ROUTE_SOURCE_ID, {
      type: 'geojson',
      data: geojson
    });

    // 1. Road segments (taxi / car / bus / other) — crisp white casing + road-following line
    mapInstance.addLayer({
      id: ROUTE_ROAD_CASING_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'styleKind'], 'road'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': ['case', ['boolean', ['get', 'muted'], false], 4.5, 6.8],
        'line-opacity': ['case', ['boolean', ['get', 'muted'], false], 0.35, 0.94]
      }
    });
    mapInstance.addLayer({
      id: ROUTE_ROAD_LINE_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'styleKind'], 'road'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['case', ['boolean', ['get', 'muted'], false], 2.5, 4.0],
        'line-opacity': ['case', ['boolean', ['get', 'muted'], false], 0.28, 0.98]
      }
    });

    // 2. Walk segments — lighter dotted footpath line
    mapInstance.addLayer({
      id: ROUTE_WALK_CASING_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'styleKind'], 'walk'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': ['case', ['boolean', ['get', 'muted'], false], 3.5, 5.2],
        'line-opacity': ['case', ['boolean', ['get', 'muted'], false], 0.3, 0.88]
      }
    });
    mapInstance.addLayer({
      id: ROUTE_WALK_LINE_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'styleKind'], 'walk'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['case', ['boolean', ['get', 'muted'], false], 2.0, 3.1],
        'line-opacity': ['case', ['boolean', ['get', 'muted'], false], 0.28, 0.92],
        'line-dasharray': [0.6, 1.7]
      }
    });

    // 3. Rail / Subway / Train segments — distinct double-layered rail corridor with ties
    mapInstance.addLayer({
      id: ROUTE_RAIL_CASING_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'styleKind'], 'rail'],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': ['case', ['boolean', ['get', 'muted'], false], 5.2, 8.2],
        'line-opacity': ['case', ['boolean', ['get', 'muted'], false], 0.35, 0.96]
      }
    });
    mapInstance.addLayer({
      id: ROUTE_RAIL_LINE_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'styleKind'], 'rail'],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['case', ['boolean', ['get', 'muted'], false], 3.0, 5.2],
        'line-opacity': ['case', ['boolean', ['get', 'muted'], false], 0.28, 0.98]
      }
    });
    mapInstance.addLayer({
      id: ROUTE_RAIL_TIES_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'styleKind'], 'rail'],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': ['case', ['boolean', ['get', 'muted'], false], 1.5, 2.3],
        'line-opacity': ['case', ['boolean', ['get', 'muted'], false], 0.35, 0.96],
        'line-dasharray': [1.6, 1.6]
      }
    });
  }

  try {
    if (isAllDays) {
      mapInstance.setPaintProperty(ROUTE_ROAD_LINE_LAYER_ID, 'line-opacity', ['case', ['boolean', ['get', 'muted'], false], 0.28, 0.82]);
    } else {
      mapInstance.setPaintProperty(ROUTE_ROAD_LINE_LAYER_ID, 'line-opacity', ['case', ['boolean', ['get', 'muted'], false], 0.28, 0.98]);
    }
  } catch {}

  if (triggerFetch) {
    if (!routeCacheHydrated) {
      hydrateRouteCache().then(() => {
        refreshVisibleRouteLayers();
        const currentTrip = getActiveTrip();
        if (!currentTrip || appState.activeTab !== 'map') return;
        const d = collectMapData(currentTrip);
        const f = filterMapData(d, appState.map.filterDay || 'all');
        const next = buildRouteGeoJson(f.segments);
        enqueueMissingRoutePairs(next.missingPairs);
      });
    } else if (missingPairs.length) {
      enqueueMissingRoutePairs(missingPairs);
    }
  }
}

export function getRouteCacheStats() {
  return {
    hydrated: routeCacheHydrated,
    cachedSegments: routeSegmentCache.size,
    inFlight: inFlightRouteKeys.size,
    queued: routeFetchQueue.length
  };
}

function syncPinMarkers(pins, stepCtx = null) {
  if (!mapInstance || !window.maplibregl) return;

  mapMarkers.forEach((m) => {
    try {
      m.remove();
    } catch {}
  });
  mapMarkers = [];

  const selectedKey = appState.map.selectedPinKey;
  const dropMode = Boolean(appState.map.dropPinMode);
  const micro = stepCtx && stepCtx.activeMicro ? stepCtx.activeMicro : null;
  const microPinKeys = micro && Array.isArray(micro.focusPinKeys) && micro.focusPinKeys.length
    ? new Set(micro.focusPinKeys)
    : null;
  const stepKeys = stepCtx && stepCtx.leg
    ? new Set([stepCtx.leg.fromPinKey, stepCtx.leg.toPinKey].filter(Boolean))
    : null;

  pins.forEach((pin) => {
    // Outer host is owned exclusively by MapLibre (position: absolute + transform: translate).
    // Inner .wl-pin handles visual circle, pointer triangle, and selected scale cleanly!
    const host = document.createElement('div');
    host.className = 'wl-pin-host';
    const isStepEnd = Boolean(microPinKeys ? microPinKeys.has(pin.key) : (stepKeys && stepKeys.has(pin.key)));
    const isDimmed = Boolean(stepKeys && !isStepEnd && pin.key !== selectedKey);
    if (!dropMode && (pin.key === selectedKey || isStepEnd)) host.classList.add('is-selected-host');

    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'wl-pin';
    if (pin.kind === 'hotel') el.classList.add('is-hotel');
    if (pin.kind === 'home-anchor') el.classList.add('is-home-anchor');
    if (pin.kind === 'unassigned') el.classList.add('is-unassigned');
    if (!dropMode && pin.key === selectedKey) el.classList.add('is-selected');
    if (!dropMode && isStepEnd) el.classList.add('is-step-endpoint');
    if (!dropMode && isDimmed) el.classList.add('is-dimmed');
    el.style.setProperty('--pin-color', pin.dayColor);
    el.setAttribute('aria-label', bi(pin.title, appState.prefs.lang));

    if (pin.kind === 'hotel') {
      el.innerHTML = iconHtml('hotel');
    } else if (pin.kind === 'home-anchor') {
      el.innerHTML = iconHtml('home');
    } else if (pin.kind === 'unassigned') {
      el.innerHTML = '•';
    } else {
      el.textContent = String(pin.seq);
    }

    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (appState.map.dropPinMode) {
        mapInstance.easeTo({ center: [pin.lng, pin.lat], duration: 280 });
        return;
      }
      appState.map.selectedStationKey = null;
      appState.map.selectedPinKey = pin.key;
      triggerRender();
      if (mapInstance) {
        mapInstance.easeTo({
          center: [pin.lng, pin.lat],
          duration: 320,
          offset: [0, -76]
        });
      }
    });

    host.appendChild(el);
    const marker = new window.maplibregl.Marker({ element: host, anchor: 'bottom' })
      .setLngLat([pin.lng, pin.lat])
      .addTo(mapInstance);
    mapMarkers.push(marker);
  });
}

function syncStationMarkers(stations, stepCtx = null) {
  if (!mapInstance || !window.maplibregl) return;
  stationMarkers.forEach((m) => {
    try {
      m.remove();
    } catch {}
  });
  stationMarkers = [];

  const lang = appState.prefs.lang;
  const selectedStationKey = appState.map.selectedStationKey;
  const micro = stepCtx && stepCtx.activeMicro ? stepCtx.activeMicro : null;
  const focusStationSet = micro && Array.isArray(micro.focusStationKeys)
    ? new Set(micro.focusStationKeys)
    : null;

  (stations || []).forEach((st) => {
    const isSelected = st.key === selectedStationKey;
    const isSubActive = Boolean(focusStationSet && focusStationSet.has(st.key));
    const isSubDimmed = Boolean(focusStationSet && !isSubActive && !isSelected);

    const host = document.createElement('div');
    host.className = 'wl-station-host';
    if (st.isTransfer) host.classList.add('is-transfer-host');
    if (isSelected) host.classList.add('is-selected-host');
    // Safeguard #2: Elevate active sub-step markers above nearby transfer markers
    if (isSubActive) host.classList.add('is-sub-active-host');
    if (isSubDimmed) host.classList.add('is-sub-dimmed-host');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wl-station-pin';
    if (st.isTransfer) btn.classList.add('is-transfer');
    if (st.subStepNumber != null || st.isTransfer) btn.classList.add('has-substep');
    if (st.role === 'alighting') btn.classList.add('is-alighting');
    if (isSelected) btn.classList.add('is-selected');
    if (isSubActive) btn.classList.add('is-sub-active');
    if (isSubDimmed) btn.classList.add('is-sub-dimmed');
    btn.style.setProperty('--st-color', st.lineColor || st.dayColor || '#003747');
    if (st.isTransfer) {
      btn.style.setProperty('--st-color-a', st.lineColorA || st.dayColor || '#007AC0');
      btn.style.setProperty('--st-color-b', st.lineColorB || st.dayColor || '#D97706');
    }
    const emoji = st.type === 'bus' ? '🚌' : (st.type === 'train' ? '🚆' : (st.type === 'ferry' ? '⛴️' : '🚇'));
    const dispName = formatStationDisplayName(st, lang) || st.name;

    if (st.isTransfer) {
      const tagText = `${getCircledNum(st.subStepNumber || 1)}⇄${getCircledNum(st.nextSubStepNumber || 2)}`;
      btn.innerHTML = `<span class="wl-transfer-split-dots"><i style="background:${esc(st.lineColorA || st.dayColor || '#007AC0')}"></i><i style="background:${esc(st.lineColorB || st.dayColor || '#D97706')}"></i></span><span class="wl-station-subtag">${esc(tagText)}</span>`;
      btn.title = `${tagText} ${ui(lang, 'mapTransferStationRole')} · ${dispName}`;
      btn.setAttribute('aria-label', `${tagText} ${dispName}`);
    } else if (st.subStepNumber != null) {
      const roleShort = st.role === 'alighting' ? ui(lang, 'mapStationSubAlightShort') : ui(lang, 'mapStationSubBoardShort');
      const tagText = `${getCircledNum(st.subStepNumber)}${roleShort}`;
      btn.innerHTML = `<span class="wl-station-em">${emoji}</span><span class="wl-station-subtag">${esc(tagText)}</span>`;
      btn.title = `${tagText} · ${dispName}`;
      btn.setAttribute('aria-label', `${tagText} ${dispName}`);
    } else {
      btn.textContent = emoji;
      btn.title = dispName;
      btn.setAttribute('aria-label', dispName);
    }

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (appState.map.dropPinMode) return;
      appState.map.selectedPinKey = null;
      appState.map.selectedStationKey = st.key;
      triggerRender();
      if (mapInstance) {
        mapInstance.easeTo({
          center: [st.lng, st.lat],
          duration: 320,
          offset: [0, -76]
        });
      }
    });

    host.appendChild(btn);
    const marker = new window.maplibregl.Marker({ element: host, anchor: 'center' })
      .setLngLat([st.lng, st.lat])
      .addTo(mapInstance);
    stationMarkers.push(marker);
  });
}

export function fitMapToVisiblePins(trip, { animate = true } = {}) {
  if (!mapInstance || !window.maplibregl || !trip) return;
  const fullData = collectMapData(trip);
  const scope = getEffectiveMapScope(fullData);
  const filtered = filterMapData(fullData, appState.map.filterDay || 'all', scope);
  const stepCtx = getActiveStepContext(trip, filtered);

  if (appState.map.dropPinMode && appState.map.dropPinCoords && isValidLatLng(appState.map.dropPinCoords.lat, appState.map.dropPinCoords.lng)) {
    mapInstance.easeTo({
      center: [appState.map.dropPinCoords.lng, appState.map.dropPinCoords.lat],
      zoom: Math.max(mapInstance.getZoom(), 14.5),
      duration: animate ? 350 : 0
    });
    return;
  }

  if (stepCtx && stepCtx.leg) {
    const leg = stepCtx.leg;
    const micro = stepCtx.activeMicro;
    const bottomPad = stepCtx.detailsExpanded ? 305 : 172;
    const topPad = 68;

    if (micro && micro.fromCoord && micro.toCoord) {
      const distM = approxMetersBetweenPts(
        micro.fromCoord[1],
        micro.fromCoord[0],
        micro.toCoord[1],
        micro.toCoord[0]
      );
      if (distM < 120) {
        const midLng = (micro.fromCoord[0] + micro.toCoord[0]) / 2;
        const midLat = (micro.fromCoord[1] + micro.toCoord[1]) / 2;
        mapInstance.easeTo({
          center: [midLng, midLat],
          zoom: 16.6,
          offset: [0, -(bottomPad - topPad) / 2],
          duration: animate ? 400 : 0
        });
        return;
      }
      const bounds = new window.maplibregl.LngLatBounds();
      bounds.extend(micro.fromCoord);
      bounds.extend(micro.toCoord);
      mapInstance.fitBounds(bounds, {
        padding: {
          top: topPad,
          right: 48,
          bottom: bottomPad,
          left: 48
        },
        maxZoom: 16.6,
        duration: animate ? 420 : 0
      });
      return;
    }

    const bounds = new window.maplibregl.LngLatBounds();
    bounds.extend(leg.fromCoord);
    bounds.extend(leg.toCoord);
    (leg.stations || []).forEach((st) => bounds.extend([st.lng, st.lat]));
    mapInstance.fitBounds(bounds, {
      padding: {
        top: topPad,
        right: 48,
        bottom: bottomPad,
        left: 48
      },
      maxZoom: 16.0,
      duration: animate ? 420 : 0
    });
    return;
  }

  if (filtered.pins.length === 0) {
    const center = getSensibleTripCenter(trip, scope);
    mapInstance.easeTo({
      center: [center.lng, center.lat],
      zoom: center.zoom,
      duration: animate ? 350 : 0
    });
    return;
  }

  if (filtered.pins.length === 1) {
    const p = filtered.pins[0];
    mapInstance.easeTo({
      center: [p.lng, p.lat],
      zoom: 14,
      duration: animate ? 350 : 0
    });
    return;
  }

  const bounds = new window.maplibregl.LngLatBounds();
  filtered.pins.forEach((p) => bounds.extend([p.lng, p.lat]));
  mapInstance.fitBounds(bounds, {
    padding: {
      top: 112,
      right: 44,
      bottom: (appState.map.selectedPinKey || appState.map.selectedStationKey) ? 226 : 64,
      left: 44
    },
    maxZoom: 15,
    duration: animate ? 420 : 0
  });
}

/**
 * Updates UI overlays in-place and mounts/synchronizes MapLibre without flickering.
 */
export function mountOrUpdateMap(trip) {
  if (!trip || appState.activeTab !== 'map') {
    destroyMapInstance();
    return;
  }

  const root = document.getElementById('map-screen-root');
  const topSlot = document.getElementById('map-ui-top');
  const bodySlot = document.getElementById('map-ui-body');
  const host = document.getElementById('map-canvas-host');
  if (!root || !topSlot || !bodySlot || !host) return;

  const overlay = buildMapOverlayHtml(trip);
  root.classList.toggle('has-preview', overlay.hasPreview);
  const isStepCardShown = Boolean(overlay.stepCtx && !appState.map.selectedPinKey && !appState.map.selectedStationKey);
  root.classList.toggle('is-step-mode', Boolean(overlay.stepCtx));
  root.classList.toggle('is-step-compact', Boolean(isStepCardShown && !overlay.stepCtx.detailsExpanded));
  root.classList.toggle('is-step-expanded', Boolean(isStepCardShown && overlay.stepCtx.detailsExpanded));
  topSlot.innerHTML = overlay.topHtml;
  bodySlot.innerHTML = overlay.bodyHtml;
  host.style.display = overlay.offlineMode ? 'none' : 'block';

  if (overlay.offlineMode) {
    destroyMapInstance();
    return;
  }

  const filterDay = appState.map.filterDay || 'all';
  const needsInit = !mapInstance || !host.contains(mapInstance.getContainer()) || activeTripSignature !== trip.id;

  if (needsInit) {
    destroyMapInstance();
    activeTripSignature = trip.id;

    const fallbackCenter = getSensibleTripCenter(trip);
    const hasDropStart =
      appState.map.dropPinMode &&
      appState.map.dropPinCoords &&
      isValidLatLng(appState.map.dropPinCoords.lat, appState.map.dropPinCoords.lng);

    const initialCenter = hasDropStart
      ? [appState.map.dropPinCoords.lng, appState.map.dropPinCoords.lat]
      : [fallbackCenter.lng, fallbackCenter.lat];
    const initialZoom = hasDropStart ? 14.5 : fallbackCenter.zoom;

    try {
      mapInstance = new window.maplibregl.Map({
        container: host,
        style: OPENFREEMAP_STYLE_URL,
        center: initialCenter,
        zoom: initialZoom,
        attributionControl: { compact: true }
      });
    } catch {
      appState.map.offline = true;
      destroyMapInstance();
      triggerRender();
      return;
    }

    clearTimeout(styleLoadTimer);
    styleLoadTimer = setTimeout(() => {
      if (!mapLoaded && appState.activeTab === 'map' && !appState.map.offline) {
        appState.map.offline = true;
        destroyMapInstance();
        triggerRender();
      }
    }, 8000);

    mapInstance.on('load', () => {
      mapLoaded = true;
      clearTimeout(styleLoadTimer);
      const currentTrip = getActiveTrip();
      if (!currentTrip || appState.activeTab !== 'map') return;
      const d = collectMapData(currentTrip);
      const scScope = getEffectiveMapScope(d);
      const f = filterMapData(d, appState.map.filterDay || 'all', scScope);
      const sc = getActiveStepContext(currentTrip, f);
      const visibleSegs = selectVisibleRouteSegments(f.segments, sc);
      const visibleStations = sc ? sc.leg.stations : f.stations;
      syncRouteLayers(visibleSegs, (appState.map.filterDay || 'all') === 'all' && !sc);
      syncStationMarkers(visibleStations, sc);
      syncPinMarkers(f.pins, sc);
      syncUserLocationLayer();

      const filterKey = `${currentTrip.id}::${scScope}::${appState.map.filterDay || 'all'}::${sc ? `micro-${sc.microIndex}` : 'normal'}`;
      if (!appState.map.dropPinMode) {
        fitMapToVisiblePins(currentTrip, { animate: false });
        lastFittedFilterKey = filterKey;
      } else {
        updateDropPinLiveReadout();
      }
    });

    mapInstance.on('error', (ev) => {
      if (!mapLoaded && appState.activeTab === 'map') {
        const msg = String((ev && ev.error && ev.error.message) || '');
        if (!msg || /fetch|network|style|tile|failed|load/i.test(msg)) {
          appState.map.offline = true;
          destroyMapInstance();
          triggerRender();
        }
      }
    });

    // Stop auto-recentering GPS as soon as the user pans or zooms manually
    const onUserInteractStart = (ev) => {
      if (gpsProgrammaticMove) return;
      if (ev && ev.originalEvent && appState.map.gps && appState.map.gps.following) {
        appState.map.gps.following = false;
        const btn = document.getElementById('map-locate-btn');
        if (btn) btn.classList.remove('is-gps-following');
      }
    };
    mapInstance.on('dragstart', onUserInteractStart);
    mapInstance.on('zoomstart', onUserInteractStart);

    mapInstance.on('move', () => {
      if (appState.map.dropPinMode) {
        updateDropPinLiveReadout();
      }
    });

    mapInstance.on('click', (ev) => {
      if (appState.map.dropPinMode && ev && ev.lngLat) {
        mapInstance.easeTo({ center: [ev.lngLat.lng, ev.lngLat.lat], duration: 240 });
        appState.map.dropPinCoords = {
          lat: Number(ev.lngLat.lat.toFixed(6)),
          lng: Number(ev.lngLat.lng.toFixed(6))
        };
        const el = document.getElementById('drop-pin-live-coords');
        if (el) {
          el.textContent = formatCoordsShort(appState.map.dropPinCoords.lat, appState.map.dropPinCoords.lng);
        }
      } else if (appState.map.selectedPinKey || appState.map.selectedStationKey) {
        appState.map.selectedPinKey = null;
        appState.map.selectedStationKey = null;
        triggerRender();
      }
    });
  } else {
    mapInstance.resize();
    const sc = overlay.stepCtx;
    const visibleSegs = selectVisibleRouteSegments(overlay.filtered.segments, sc);
    const visibleStations = sc ? sc.leg.stations : overlay.filtered.stations;
    syncRouteLayers(visibleSegs, filterDay === 'all' && !sc);
    syncStationMarkers(visibleStations, sc);
    syncPinMarkers(overlay.filtered.pins, sc);
    syncUserLocationLayer();
    const filterKey = `${trip.id}::${overlay.scope || 'destination'}::${filterDay}::${sc ? `micro-${sc.microIndex}` : 'normal'}`;
    if (lastFittedFilterKey !== filterKey && !appState.map.dropPinMode) {
      fitMapToVisiblePins(trip, { animate: true });
      lastFittedFilterKey = filterKey;
    }
    if (appState.map.dropPinMode) {
      updateDropPinLiveReadout();
    }
  }
}

export function retryOnlineMap() {
  appState.map.offline = false;
  appState.map.viewMode = 'auto';
  destroyMapInstance();
  triggerRender();
}

export { DAY_PALETTE_HEX };
