// ============================================================================
// Travel Studio v3 — Unified Map Launchers (Single-Stop & A->B Transit)
// Universal default: Google Maps, with per-trip override in Settings for
// Naver Map, KakaoMap, and Citymapper. Strictly single-line split button UI.
// ============================================================================

import { bi, esc, iconHtml, ui } from './i18n.js';
import { isValidLatLng } from './places.js';
import { resolveDayAnchor } from './schema.js';

export const STANDARD_MAP_PROVIDERS = [
  {
    id: 'google',
    label: { 'zh-Hant': 'Google 地圖', en: 'Google Maps' },
    shortLabel: { 'zh-Hant': 'Google 地圖', en: 'Google Maps' },
    miniLabel: { 'zh-Hant': 'Google', en: 'Google' }
  },
  {
    id: 'naver',
    label: { 'zh-Hant': 'Naver 地圖', en: 'Naver Map' },
    shortLabel: { 'zh-Hant': 'Naver 地圖', en: 'Naver Map' },
    miniLabel: { 'zh-Hant': 'Naver', en: 'Naver' }
  },
  {
    id: 'kakao',
    label: { 'zh-Hant': 'KakaoMap', en: 'KakaoMap' },
    shortLabel: { 'zh-Hant': 'KakaoMap', en: 'KakaoMap' },
    miniLabel: { 'zh-Hant': 'Kakao', en: 'Kakao' }
  },
  {
    id: 'citymapper',
    label: { 'zh-Hant': 'Citymapper', en: 'Citymapper' },
    shortLabel: { 'zh-Hant': 'Citymapper', en: 'Citymapper' },
    miniLabel: { 'zh-Hant': 'Citymapper', en: 'Citymapper' }
  }
];

export const VALID_MAP_PROVIDER_IDS = STANDARD_MAP_PROVIDERS.map((p) => p.id);

export function getTripDefaultMapId(trip) {
  const id = trip && trip.defaultMapProvider;
  return VALID_MAP_PROVIDER_IDS.includes(id) ? id : 'google';
}

export function getMapProviderList(trip) {
  const defId = getTripDefaultMapId(trip);
  return [...STANDARD_MAP_PROVIDERS].sort((a, b) => (a.id === defId ? -1 : b.id === defId ? 1 : 0));
}

export function getMapProviderById(id) {
  return STANDARD_MAP_PROVIDERS.find((p) => p.id === id) || STANDARD_MAP_PROVIDERS[0];
}

function sanitizeKakaoName(raw) {
  return String(raw || 'Place')
    .replace(/[,/\\?#%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'Place';
}

function isRawCoordText(raw) {
  return /^\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/.test(String(raw || ''));
}

function cleanQueryText(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

function getTripCityHint(trip, lang = 'zh-Hant') {
  const dest = trip && trip.destination;
  if (!dest) return '';
  return cleanQueryText(bi(dest.city, lang) || bi(dest.city, 'en') || '');
}

function extractPlaceInfo(target, lang = 'zh-Hant') {
  if (!target) {
    return { lat: null, lng: null, pinned: false, name: '', titleText: '', nativeName: '', address: '', mapQuery: '', query: '' };
  }
  const lat = typeof target.lat === 'number' ? target.lat : null;
  const lng = typeof target.lng === 'number' ? target.lng : null;
  const pinned = isValidLatLng(lat, lng);
  const titleText = cleanQueryText(bi(target.title || target.name, lang) || bi(target.title || target.name, 'en') || '');
  const titleEn = cleanQueryText(bi(target.title || target.name, 'en') || '');
  const nativeName = cleanQueryText(target.nativeName || '');
  const address = cleanQueryText(target.nativeAddress || target.addressEn || '');
  const mapQuery = cleanQueryText(target.mapQuery || '');
  const query = cleanQueryText(mapQuery || address || nativeName || titleText);
  const displayName = nativeName || titleText || address || (pinned ? `${lat.toFixed(5)}, ${lng.toFixed(5)}` : 'Place');

  return { lat, lng, pinned, name: displayName, titleText, titleEn, nativeName, address, mapQuery, query };
}

/**
 * Build a human-readable Google Maps place search query (name + address/city)
 * so Google Maps opens the rich Place Card (photos, hours, reviews) instead of
 * a raw coordinate pin. Falls back to raw coordinates only when no name/address exists.
 */
export function buildGooglePlaceQuery(target, trip = null, lang = 'zh-Hant') {
  const p = extractPlaceInfo(target, lang);
  const coordStr = p.pinned ? `${p.lat.toFixed(6)},${p.lng.toFixed(6)}` : '';

  const validMapQuery = p.mapQuery && !isRawCoordText(p.mapQuery) ? p.mapQuery : '';
  const validNative = p.nativeName && !isRawCoordText(p.nativeName) ? p.nativeName : '';
  const validAddr = p.address && !isRawCoordText(p.address) ? p.address : '';
  const validTitle = p.titleText && !isRawCoordText(p.titleText) ? p.titleText : (p.titleEn && !isRawCoordText(p.titleEn) ? p.titleEn : '');

  // If mapQuery is just the raw street address while we also have a place name, prefer the place name first
  let primaryName = validMapQuery;
  if (!primaryName || (validAddr && primaryName === validAddr && (validNative || validTitle))) {
    primaryName = validNative || validTitle || validMapQuery;
  }

  // Strip slash-separated secondary hints from nativeName if we fell back to nativeName
  if (primaryName && primaryName === validNative && primaryName.includes(' / ')) {
    primaryName = primaryName.split(' / ')[0].trim();
  }

  if (primaryName && validAddr) {
    const pLower = primaryName.toLowerCase();
    const aLower = validAddr.toLowerCase();
    if (pLower.includes(aLower)) return primaryName;
    if (aLower.includes(pLower)) return validAddr;
    return `${primaryName} ${validAddr}`;
  }

  if (primaryName) {
    const city = getTripCityHint(trip, lang) || getTripCityHint(trip, 'en');
    if (city && !primaryName.toLowerCase().includes(city.toLowerCase())) {
      // Avoid mixing English city onto already-localized Korean/Japanese queries if it already contains city prefix
      const cityAlt = getTripCityHint(trip, 'zh-Hant');
      const alreadyHasCity =
        (cityAlt && primaryName.includes(cityAlt)) ||
        /부산|경주|서울|제주|도쿄|교토|오사카|東京|京都|大阪|釜山|慶州|首爾/.test(primaryName);
      if (!alreadyHasCity) {
        return `${primaryName}, ${city}`;
      }
    }
    return primaryName;
  }

  if (validAddr) return validAddr;
  return coordStr;
}

/**
 * Verified mobile-browser & Android-friendly HTTPS URL for a single stop/place.
 */
export function buildStopMapUrl(providerId, target, lang = 'zh-Hant', trip = null) {
  const p = extractPlaceInfo(target, lang);
  const coordStr = p.pinned ? `${p.lat.toFixed(6)},${p.lng.toFixed(6)}` : '';
  const fallbackQuery = p.query || p.name || coordStr || 'City Center';

  if (providerId === 'naver') {
    const q = p.nativeName || p.address || p.query || coordStr || p.name;
    return `https://m.map.naver.com/search2/search.naver?query=${encodeURIComponent(q)}`;
  }

  if (providerId === 'kakao') {
    if (p.pinned) {
      const safeName = sanitizeKakaoName(p.nativeName || p.name);
      return `https://map.kakao.com/link/map/${encodeURIComponent(safeName)},${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
    }
    return `https://m.map.kakao.com/actions/searchView?q=${encodeURIComponent(fallbackQuery)}`;
  }

  if (providerId === 'citymapper') {
    const params = new URLSearchParams();
    if (p.pinned) {
      params.set('endcoord', `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`);
    }
    if (p.name) params.set('endname', p.name);
    if (p.address) params.set('endaddress', p.address);
    return `https://citymapper.com/directions?${params.toString()}`;
  }

  // Universal default: Google Maps official HTTPS Search API
  // Prefers readable place name + address/city so Google Maps opens the full Place Card (photos, hours, reviews).
  const gQuery = buildGooglePlaceQuery(target, trip, lang) || coordStr || fallbackQuery;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(gQuery)}`;
}

/**
 * Verified mobile-browser & Android-friendly HTTPS A -> B directions URL.
 */
export function buildTransitMapUrl(providerId, fromStop, toStop, mode = 'bus', lang = 'zh-Hant', trip = null) {
  const origin = extractPlaceInfo(fromStop, lang);
  const dest = extractPlaceInfo(toStop, lang);

  const originCoord = origin.pinned ? `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}` : '';
  const destCoord = dest.pinned ? `${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}` : '';

  if (providerId === 'naver') {
    if (origin.pinned && dest.pinned) {
      // pathType: 1 = public transit, 0 = car, 3 = walk
      const pathType = mode === 'walk' ? '3' : (mode === 'taxi' || mode === 'car' ? '0' : '1');
      const params = new URLSearchParams({
        menu: 'route',
        sname: origin.nativeName || origin.name,
        sx: origin.lng.toFixed(6),
        sy: origin.lat.toFixed(6),
        ename: dest.nativeName || dest.name,
        ex: dest.lng.toFixed(6),
        ey: dest.lat.toFixed(6),
        pathType,
        showMap: 'true'
      });
      return `https://m.map.naver.com/route.nhn?${params.toString()}`;
    }
    return buildStopMapUrl('naver', toStop, lang, trip);
  }

  if (providerId === 'kakao') {
    if (origin.pinned && dest.pinned) {
      const fromName = sanitizeKakaoName(origin.nativeName || origin.name);
      const toName = sanitizeKakaoName(dest.nativeName || dest.name);
      return `https://map.kakao.com/link/from/${encodeURIComponent(fromName)},${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}/to/${encodeURIComponent(toName)},${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}`;
    }
    if (dest.pinned) {
      const toName = sanitizeKakaoName(dest.nativeName || dest.name);
      return `https://map.kakao.com/link/to/${encodeURIComponent(toName)},${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}`;
    }
    return buildStopMapUrl('kakao', toStop, lang, trip);
  }

  if (providerId === 'citymapper') {
    const params = new URLSearchParams();
    if (origin.pinned) params.set('startcoord', `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`);
    if (origin.name) params.set('startname', origin.name);
    if (dest.pinned) params.set('endcoord', `${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}`);
    if (dest.name) params.set('endname', dest.name);
    if (dest.address) params.set('endaddress', dest.address);
    return `https://citymapper.com/directions?${params.toString()}`;
  }

  // Universal default: Google Maps official HTTPS Directions API (prefers readable place names over raw coordinates)
  const originText = buildGooglePlaceQuery(fromStop, trip, lang) || originCoord || origin.name;
  const destText = buildGooglePlaceQuery(toStop, trip, lang) || destCoord || dest.name;
  const travelmode = mode === 'walk' ? 'walking' : (mode === 'taxi' || mode === 'car' ? 'driving' : 'transit');
  const params = new URLSearchParams({
    api: '1',
    origin: originText || '',
    destination: destText || '',
    travelmode
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Render a compact, strictly single-line Split Map Launcher button (`Default Map | v`).
 * Works for both single-stop navigation and A->B transit directions.
 */
export function renderSplitMapButton({
  trip,
  lang = 'zh-Hant',
  stop = null,
  fromStop = null,
  toStop = null,
  mode = 'bus',
  compact = false,
  miniLabel = false,
  openUp = false,
  align = 'left',
  primaryTone = false
}) {
  const isTransit = Boolean(fromStop && toStop);
  const providers = getMapProviderList(trip);
  const defaultProvider = providers[0];
  const defaultUrl = isTransit
    ? buildTransitMapUrl(defaultProvider.id, fromStop, toStop, mode, lang, trip)
    : buildStopMapUrl(defaultProvider.id, stop, lang, trip);

  const btnIcon = isTransit ? iconHtml('route') : iconHtml('map');
  const classes = ['split-map-wrap'];
  if (compact) classes.push('is-compact');
  if (align === 'right') classes.push('align-right');
  if (openUp) classes.push('open-up');
  if (primaryTone) classes.push('is-primary');

  const btnLabelText = bi(miniLabel ? (defaultProvider.miniLabel || defaultProvider.shortLabel) : defaultProvider.shortLabel, lang);

  const menuItemsHtml = providers
    .map((mp, idx) => {
      const url = isTransit
        ? buildTransitMapUrl(mp.id, fromStop, toStop, mode, lang, trip)
        : buildStopMapUrl(mp.id, stop, lang, trip);
      return (
        `<a class="split-map-option${idx === 0 ? ' is-default' : ''}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-split-link="1">` +
          `<span class="split-map-option-name">${esc(bi(mp.label, lang))}</span>` +
          (idx === 0 ? `<span class="split-map-default-tag">${esc(ui(lang, 'defaultTag'))}</span>` : iconHtml('externalLink')) +
        '</a>'
      );
    })
    .join('');

  return (
    `<div class="${classes.join(' ')}">` +
      '<div class="split-map-pill">' +
        `<a class="split-map-main" href="${esc(defaultUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(bi(defaultProvider.label, lang))}">` +
          btnIcon +
          `<span class="split-map-label">${esc(btnLabelText)}</span>` +
        '</a>' +
        `<button type="button" class="split-map-caret" data-action="toggle-split-map" aria-haspopup="true" aria-expanded="false" aria-label="${esc(ui(lang, 'switchMapAppAria'))}">` +
          iconHtml('chevronDown') +
        '</button>' +
      '</div>' +
      `<div class="split-map-menu" role="menu" hidden>` +
        (isTransit ? `<div class="split-map-menu-head">${esc(ui(lang, 'transitDirectionsMenuTitle'))}</div>` : '') +
        menuItemsHtml +
      '</div>' +
    '</div>'
  );
}

export function buildGoogleSearchQuery(target, trip = null, lang = 'zh-Hant') {
  const p = extractPlaceInfo(target, lang);
  const name = p.titleText || p.nativeName || p.titleEn || p.address || '';
  const city = getTripCityHint(trip, lang) || getTripCityHint(trip, 'en');
  if (name && city && !name.toLowerCase().includes(city.toLowerCase())) {
    const cityAlt = getTripCityHint(trip, lang === 'en' ? 'zh-Hant' : 'en');
    if (!cityAlt || !name.includes(cityAlt)) {
      return `${name} ${city}`.trim();
    }
  }
  return name || city || 'travel';
}

export function buildGoogleSearchUrl(target, trip = null, lang = 'zh-Hant') {
  const q = buildGoogleSearchQuery(target, trip, lang);
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}

export function buildGoogleImagesUrl(target, trip = null, lang = 'zh-Hant') {
  const p = extractPlaceInfo(target, lang);
  const parts = [];
  const pushUnique = (val) => {
    const clean = cleanQueryText(val);
    if (!clean) return;
    const low = clean.toLowerCase();
    if (parts.some((x) => x.toLowerCase() === low || x.toLowerCase().includes(low))) return;
    parts.push(clean);
  };
  pushUnique(p.titleText || p.titleEn);
  pushUnique(p.nativeName);
  const city = getTripCityHint(trip, lang) || getTripCityHint(trip, 'en');
  if (city) {
    const cityAlt = getTripCityHint(trip, lang === 'en' ? 'zh-Hant' : 'en');
    const joined = parts.join(' ');
    const hasCity =
      joined.toLowerCase().includes(city.toLowerCase()) ||
      (cityAlt && joined.includes(cityAlt));
    if (!hasCity) pushUnique(city);
  }
  const q = parts.join(' ').trim() || buildGoogleSearchQuery(target, trip, lang);
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
}

/**
 * Compact single-line Google Search + Saved Website Links Split Button (`Google | v`).
 * Main tap launches Google Search pre-filled with stop name + city.
 * Caret opens saved custom website links + quick "+ Add Website Link" action.
 */
export function renderSplitSearchButton({
  trip,
  lang = 'zh-Hant',
  stop = null,
  containerId = '',
  compact = false,
  align = 'left'
}) {
  if (!stop) return '';
  const searchUrl = buildGoogleSearchUrl(stop, trip, lang);
  const links = Array.isArray(stop.links) ? stop.links : [];
  const classes = ['split-map-wrap', 'split-search-wrap'];
  if (compact) classes.push('is-compact');
  if (align === 'right') classes.push('align-right');

  const linkItemsHtml = links.length
    ? links
        .map((lnk) => {
          const safeHost = String(lnk.url || '').replace(/^https?:\/\/(www\.)?/i, '').split('/')[0];
          return (
            `<a class="split-map-option" href="${esc(lnk.url)}" target="_blank" rel="noopener noreferrer" data-split-link="1">` +
              '<span class="split-link-text">' +
                `<span class="split-map-option-name">${esc(lnk.label)}</span>` +
                `<span class="split-link-host">${esc(safeHost)}</span>` +
              '</span>' +
              iconHtml('externalLink') +
            '</a>'
          );
        })
        .join('')
    : `<div class="split-map-empty-hint">${esc(ui(lang, 'noSavedLinksHint'))}</div>`;

  const addLinkBtn =
    stop.id && containerId
      ? `<button type="button" class="split-map-option split-link-add-btn" data-action="open-add-link" data-container="${esc(containerId)}" data-stop-id="${esc(stop.id)}">` +
          `<span>${esc(ui(lang, 'addWebsiteLinkBtn'))}</span>` +
        '</button>'
      : '';

  return (
    `<div class="${classes.join(' ')}">` +
      '<div class="split-map-pill">' +
        `<a class="split-map-main" href="${esc(searchUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(ui(lang, 'googleSearchAria'))}">` +
          iconHtml('search') +
          `<span class="split-map-label">${esc(ui(lang, 'googleSearchLabel'))}</span>` +
          (links.length ? `<span class="split-link-count tabular">${links.length}</span>` : '') +
        '</a>' +
        `<button type="button" class="split-map-caret" data-action="toggle-split-map" aria-haspopup="true" aria-expanded="false" aria-label="${esc(ui(lang, 'savedLinksMenuTitle'))}">` +
          iconHtml('chevronDown') +
        '</button>' +
      '</div>' +
      `<div class="split-map-menu split-links-menu" role="menu" hidden>` +
        `<div class="split-map-menu-head">${esc(ui(lang, 'savedLinksMenuTitle'))}</div>` +
        linkItemsHtml +
        addLinkBtn +
      '</div>' +
    '</div>'
  );
}

export function closeAllSplitMapMenus(exceptWrap = null) {
  document.querySelectorAll('.split-map-wrap.open').forEach((wrap) => {
    if (wrap === exceptWrap) return;
    wrap.classList.remove('open');
    const menu = wrap.querySelector('.split-map-menu');
    const caret = wrap.querySelector('.split-map-caret');
    if (menu) menu.hidden = true;
    if (caret) caret.setAttribute('aria-expanded', 'false');
  });
}

// Google Maps mobile directions URL safely supports up to 10 total stops (origin + 8 waypoints + destination)
export const MAX_GMAPS_ROUTE_STOPS = 10;

/**
 * Collect ordered navigable route endpoints for a Day (including non-redundant
 * Start/End anchors and excluding skipped stops), formatted using readable place
 * names + addresses (matching Phase 3.5) with raw coordinates only as fallback.
 */
export function buildGoogleMultiStopDayRoutes(trip, day, dayIndex = 0, lang = 'zh-Hant', { region = 'destination' } = {}) {
  if (!trip || !day) return [];
  const allDays = trip.days || [];
  const resolvedIdx = dayIndex >= 0 ? dayIndex : Math.max(0, allDays.findIndex((d) => d.id === day.id));
  const targetRegion = region === 'home' ? 'home' : 'destination';
  const matchRegion = (ep) => {
    const r = (ep && ep.region === 'home') || (ep && ep.anchorType === 'home') ? 'home' : 'destination';
    return r === targetRegion;
  };

  const rawEndpoints = [];
  const startAnchor = resolveDayAnchor(trip, day, resolvedIdx, allDays.length, 'start');
  if (startAnchor && !startAnchor.redundantWithAdjacent && matchRegion(startAnchor)) {
    rawEndpoints.push(startAnchor);
  }
  (day.stops || []).forEach((s) => {
    if (!s || s.status === 'skipped') return;
    if (!matchRegion(s)) return;
    rawEndpoints.push(s);
  });
  const endAnchor = resolveDayAnchor(trip, day, resolvedIdx, allDays.length, 'end');
  if (endAnchor && !endAnchor.redundantWithAdjacent && matchRegion(endAnchor)) {
    rawEndpoints.push(endAnchor);
  }

  const endpoints = [];
  rawEndpoints.forEach((ep) => {
    const coordStr = isValidLatLng(ep.lat, ep.lng) ? `${ep.lat.toFixed(6)},${ep.lng.toFixed(6)}` : '';
    const query = buildGooglePlaceQuery(ep, trip, lang) || coordStr;
    if (!query) return;
    const prev = endpoints[endpoints.length - 1];
    if (prev && prev.query.toLowerCase() === query.toLowerCase()) return;
    endpoints.push({
      query,
      label: bi(ep.title || ep.name, lang) || query
    });
  });

  if (endpoints.length < 2) return [];

  // Infer travel mode cleanly (note: Google Maps drops intermediate waypoints if travelmode=transit)
  const modes = (day.transitConnectors || []).map((tc) => (tc && tc.mode) || '').filter(Boolean);
  const allWalk = modes.length > 0 && modes.every((m) => m === 'walk');
  const allDrive = modes.length > 0 && modes.every((m) => m === 'taxi' || m === 'car');

  const chunks = [];
  if (endpoints.length <= MAX_GMAPS_ROUTE_STOPS) {
    chunks.push(endpoints);
  } else {
    let start = 0;
    while (start < endpoints.length - 1) {
      const end = Math.min(endpoints.length, start + MAX_GMAPS_ROUTE_STOPS);
      chunks.push(endpoints.slice(start, end));
      if (end >= endpoints.length) break;
      start = end - 1; // Overlap boundary stop so Part 1 -> Part 2 has zero gap
    }
  }

  const totalParts = chunks.length;
  return chunks.map((chunk, idx) => {
    const origin = chunk[0].query;
    const destination = chunk[chunk.length - 1].query;
    const waypoints = chunk.slice(1, -1).map((c) => c.query);
    const params = new URLSearchParams({
      api: '1',
      origin,
      destination
    });
    if (waypoints.length > 0) {
      params.set('waypoints', waypoints.join('|'));
      if (allWalk) params.set('travelmode', 'walking');
      else if (allDrive) params.set('travelmode', 'driving');
    } else {
      const firstMode = modes[0] || 'bus';
      params.set('travelmode', firstMode === 'walk' ? 'walking' : (firstMode === 'taxi' || firstMode === 'car' ? 'driving' : 'transit'));
    }
    return {
      part: idx + 1,
      totalParts,
      stopCount: chunk.length,
      fromLabel: chunk[0].label,
      toLabel: chunk[chunk.length - 1].label,
      url: `https://www.google.com/maps/dir/?${params.toString()}`
    };
  });
}

export function renderDayGoogleRouteButtons(trip, day, dayIndex, lang = 'zh-Hant', { compact = false, shortLabel = false, primary = false } = {}) {
  const routes = buildGoogleMultiStopDayRoutes(trip, day, dayIndex, lang);
  if (!routes.length) return '';
  const cls = `btn ${primary ? 'btn-primary ' : ''}${compact ? 'btn-sm ' : ''}day-gmaps-route-btn`;
  if (routes.length === 1) {
    const lbl = shortLabel ? ui(lang, 'openDayRouteGmapsShort') : ui(lang, 'openDayRouteGmapsBtn');
    return (
      `<a class="${cls}" href="${esc(routes[0].url)}" target="_blank" rel="noopener noreferrer" title="${esc(ui(lang, 'openDayRouteGmapsBtn'))}">` +
        `${iconHtml('navigation')} <span>${esc(lbl)}</span>` +
      '</a>'
    );
  }
  return routes
    .map((r) => {
      const lbl = ui(lang, 'openDayRoutePartBtn', { part: r.part, total: r.totalParts });
      return (
        `<a class="${cls}" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" title="${esc(`${r.fromLabel} → ${r.toLabel}`)}">` +
          `${iconHtml('navigation')} <span>${esc(lbl)}</span>` +
        '</a>'
      );
    })
    .join('');
}
