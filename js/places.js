// ============================================================================
// Travel Studio v3 — Smart Place Search & Resilient Auto-Location
// Free Photon (photon.komoot.io) type-ahead biased to trip city/coordinates,
// optional Google Places API (New) support when configured in Settings,
// Google Maps URL / raw coordinates parser, and 1-tap Auto-find helper.
// ============================================================================

import { bi } from './i18n.js';

const PHOTON_ENDPOINT = 'https://photon.komoot.io/api/';
const NOMINATIM_SEARCH_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const GOOGLE_PLACES_TEXT_ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];

let activeController = null;
let stationSearchController = null;

export function abortPendingPlaceSearch() {
  if (activeController) {
    try {
      activeController.abort();
    } catch {}
    activeController = null;
  }
}

export function abortPendingStationSearch() {
  if (stationSearchController) {
    try {
      stationSearchController.abort();
    } catch {}
    stationSearchController = null;
  }
}

export function getTripBias(trip) {
  const dest = (trip && trip.destination) || {};
  const coords = dest.coordinates || {};
  const lat = typeof coords.lat === 'number' && Number.isFinite(coords.lat) ? coords.lat : null;
  const lng = typeof coords.lng === 'number' && Number.isFinite(coords.lng) ? coords.lng : null;
  const cityEn = bi(dest.city, 'en') || '';
  const cityTc = bi(dest.city, 'zh-Hant') || '';
  return { lat, lng, cityEn, cityTc };
}

export function buildGoogleMapsSearchUrl(query, trip) {
  const q = String(query || '').trim();
  const { cityEn, cityTc } = getTripBias(trip);
  const cityHint = cityEn || cityTc;
  let full = q;
  if (!full && cityHint) {
    full = cityHint;
  } else if (full && cityHint && !full.toLowerCase().includes(cityHint.toLowerCase().split('·')[0].split('&')[0].trim())) {
    const primaryCity = cityHint.split(/[·,&/]/)[0].trim();
    if (primaryCity && !full.toLowerCase().includes(primaryCity.toLowerCase())) {
      full = `${full} ${primaryCity}`;
    }
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(full || 'City Center')}`;
}

export function isValidLatLng(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

/**
 * Parse Google Maps URLs, Naver/Kakao URLs, or raw "lat, lng" strings.
 * Returns { ok: true, lat, lng } or { ok: false, reason: 'short_link' | 'invalid' }.
 */
export function parseLocationInput(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return { ok: false, reason: 'empty' };

  // Detect shortened links that cannot be resolved client-side due to CORS
  if (/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|naver\.me|kko\.to)\b/i.test(text)) {
    return { ok: false, reason: 'short_link' };
  }

  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {}

  // 1. Prefer exact place pin coordinates (!3dLAT!4dLNG) in Google Maps URLs over viewport @lat,lng
  const bangMatches = [...decoded.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)];
  if (bangMatches.length) {
    const last = bangMatches[bangMatches.length - 1];
    const lat = Number(last[1]);
    const lng = Number(last[2]);
    if (isValidLatLng(lat, lng)) return { ok: true, lat, lng };
  }

  // 2. Google Maps /@lat,lng,zoom
  const atMatch = decoded.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:[,/]|$)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidLatLng(lat, lng)) return { ok: true, lat, lng };
  }

  // 3. Query params: ?q=lat,lng, ?query=lat,lng, &ll=lat,lng, &destination=lat,lng, &center=lat,lng
  const paramMatch = decoded.match(/[?&](?:q|query|ll|destination|center|daddr)=(?:loc:)?(-?\d+(?:\.\d+)?)[,\s+]+(-?\d+(?:\.\d+)?)/i);
  if (paramMatch) {
    const lat = Number(paramMatch[1]);
    const lng = Number(paramMatch[2]);
    if (isValidLatLng(lat, lng)) return { ok: true, lat, lng };
  }

  // 4. Google Maps /place/lat,lng or /search/lat,lng
  const pathMatch = decoded.match(/\/(?:place|search|dir)\/(-?\d+(?:\.\d+)?)[,\s+]+(-?\d+(?:\.\d+)?)/i);
  if (pathMatch) {
    const lat = Number(pathMatch[1]);
    const lng = Number(pathMatch[2]);
    if (isValidLatLng(lat, lng)) return { ok: true, lat, lng };
  }

  // 5. Raw coordinate pairs: "35.1587, 129.1604" or "35.1587 129.1604" (with optional parentheses)
  const rawMatch = decoded.match(/^\(?(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\)?$/);
  if (rawMatch) {
    const lat = Number(rawMatch[1]);
    const lng = Number(rawMatch[2]);
    if (isValidLatLng(lat, lng)) return { ok: true, lat, lng };
  }

  return { ok: false, reason: 'invalid' };
}

function formatPhotonSubtitle(props) {
  const parts = [];
  const street = [props.street, props.housenumber].filter(Boolean).join(' ').trim();
  if (street && street !== props.name) parts.push(street);
  if (props.district && !parts.includes(props.district)) parts.push(props.district);
  if (props.locality && !parts.includes(props.locality)) parts.push(props.locality);
  if (props.city && !parts.includes(props.city)) parts.push(props.city);
  if (props.state && props.state !== props.city && !parts.includes(props.state)) parts.push(props.state);
  if (props.country && parts.length < 3) parts.push(props.country);
  return parts.join(', ');
}

function formatPhotonAddress(props) {
  const parts = [];
  if (props.housenumber && props.street) {
    parts.push(`${props.street} ${props.housenumber}`);
  } else if (props.street) {
    parts.push(props.street);
  }
  if (props.district) parts.push(props.district);
  if (props.city) parts.push(props.city);
  if (props.country) parts.push(props.country);
  return parts.join(', ');
}

function mapPhotonFeature(feat) {
  const coords = (feat && feat.geometry && feat.geometry.coordinates) || [];
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  const props = (feat && feat.properties) || {};
  const name = props.name || props.street || props.city || 'Place';
  const subtitle = formatPhotonSubtitle(props);
  const address = formatPhotonAddress(props) || subtitle;

  return {
    provider: 'photon',
    name,
    subtitle,
    address,
    lat: isValidLatLng(lat, lng) ? Number(lat.toFixed(6)) : null,
    lng: isValidLatLng(lat, lng) ? Number(lng.toFixed(6)) : null
  };
}

async function searchPhoton(query, trip, { limit = 6, signal } = {}) {
  const { lat, lng } = getTripBias(trip);
  const url = new URL(PHOTON_ENDPOINT);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', String(Math.min(15, limit * 2)));
  if (lat != null && lng != null) {
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
  }

  const resp = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal
  });
  if (!resp.ok) {
    throw new Error(`Photon HTTP ${resp.status}`);
  }
  const data = await resp.json();
  const features = Array.isArray(data && data.features) ? data.features : [];
  const seen = new Set();
  const deduped = [];
  for (const feat of features) {
    const item = mapPhotonFeature(feat);
    if (item.lat == null || item.lng == null) continue;
    const key = `${item.name.toLowerCase()}::${item.subtitle.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
    if (deduped.length >= limit) break;
  }
  return deduped;
}

async function searchGooglePlaces(query, trip, apiKey, { limit = 6, signal } = {}) {
  const { lat, lng } = getTripBias(trip);
  const body = {
    textQuery: query,
    maxResultCount: limit
  };
  if (lat != null && lng != null) {
    body.locationBias = {
      circle: {
        center: { latitude: lat, longitude: lng },
        radius: 35000.0
      }
    };
  }

  const resp = await fetch(GOOGLE_PLACES_TEXT_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location'
    },
    body: JSON.stringify(body),
    signal
  });

  if (!resp.ok) {
    throw new Error(`Google Places HTTP ${resp.status}`);
  }
  const data = await resp.json();
  const places = Array.isArray(data && data.places) ? data.places : [];
  return places
    .map((p) => {
      const pLat = p && p.location && typeof p.location.latitude === 'number' ? p.location.latitude : null;
      const pLng = p && p.location && typeof p.location.longitude === 'number' ? p.location.longitude : null;
      return {
        provider: 'google',
        name: (p.displayName && p.displayName.text) || query,
        subtitle: p.formattedAddress || '',
        address: p.formattedAddress || '',
        lat: isValidLatLng(pLat, pLng) ? Number(pLat.toFixed(6)) : null,
        lng: isValidLatLng(pLat, pLng) ? Number(pLng.toFixed(6)) : null
      };
    })
    .filter((c) => c.lat != null && c.lng != null);
}

/**
 * Type-ahead search cancelling any stale in-flight request.
 * Uses optional Google Places API if enabled with a key, otherwise free Photon.
 */
export async function searchPlaces(query, trip, placesSettings = {}, { limit = 6 } = {}) {
  const q = String(query || '').trim();
  if (!q) return { results: [], provider: 'photon', aborted: false };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('OFFLINE');
  }

  abortPendingPlaceSearch();
  const controller = new AbortController();
  activeController = controller;

  const useGoogle = Boolean(placesSettings && placesSettings.useGooglePlaces && placesSettings.googleApiKey);
  try {
    if (useGoogle) {
      try {
        const results = await searchGooglePlaces(q, trip, placesSettings.googleApiKey.trim(), {
          limit,
          signal: controller.signal
        });
        return { results, provider: 'google', aborted: false };
      } catch (err) {
        if (err && err.name === 'AbortError') return { results: [], provider: 'google', aborted: true };
        // Clean fallback to free Photon if Google Places request fails
        const fallbackResults = await searchPhoton(q, trip, { limit, signal: controller.signal });
        return { results: fallbackResults, provider: 'photon', aborted: false };
      }
    }

    const results = await searchPhoton(q, trip, { limit, signal: controller.signal });
    return { results, provider: 'photon', aborted: false };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { results: [], provider: 'photon', aborted: true };
    }
    throw err;
  } finally {
    if (activeController === controller) {
      activeController = null;
    }
  }
}

/**
 * 1-tap Auto-find location for an unpinned stop when back online.
 * Tries nativeAddress -> nativeName -> localized title (with city bias).
 */
export async function autoFindStopLocation(stop, trip, placesSettings = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('OFFLINE');
  }
  const { cityEn } = getTripBias(trip);
  const queries = [];
  if (stop.nativeAddress) queries.push(stop.nativeAddress);
  if (stop.nativeName) queries.push(cityEn ? `${stop.nativeName} ${cityEn.split(/[·,&/]/)[0].trim()}` : stop.nativeName);
  const titleEn = bi(stop.title, 'en');
  const titleTc = bi(stop.title, 'zh-Hant');
  if (titleEn) queries.push(cityEn ? `${titleEn} ${cityEn.split(/[·,&/]/)[0].trim()}` : titleEn);
  if (titleTc && titleTc !== titleEn) queries.push(titleTc);

  const uniqueQueries = [...new Set(queries.map((q) => String(q || '').trim()).filter((q) => q.length >= 2))];
  for (const q of uniqueQueries) {
    try {
      const { results } = await searchPlaces(q, trip, placesSettings, { limit: 3 });
      if (results && results.length > 0) {
        return results[0];
      }
    } catch (err) {
      if (err && err.message === 'OFFLINE') throw err;
    }
  }
  return null;
}

export function formatCoordsShort(lat, lng) {
  if (!isValidLatLng(lat, lng)) return '';
  return `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
}

// ============================================================================
// Phase 5C: Smart Station Autocomplete & 1-Tap Find Nearest Stations
// ============================================================================

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function isGenuineTransitFeature(propsOrTags = {}, osmClass = '', osmType = '') {
  const cls = String(osmClass || propsOrTags.osm_key || '').toLowerCase();
  const typ = String(osmType || propsOrTags.osm_value || '').toLowerCase();
  const highway = String(propsOrTags.highway || '').toLowerCase();
  const railway = String(propsOrTags.railway || '').toLowerCase();
  const pt = String(propsOrTags.public_transport || '').toLowerCase();
  const amenity = String(propsOrTags.amenity || '').toLowerCase();
  const stationTag = String(propsOrTags.station || '').toLowerCase();

  if (highway === 'bus_stop' || (cls === 'highway' && typ === 'bus_stop')) return true;
  if (amenity === 'bus_station' || amenity === 'ferry_terminal' || (cls === 'amenity' && (typ === 'bus_station' || typ === 'ferry_terminal'))) return true;
  if (pt === 'station' || pt === 'platform' || pt === 'stop_position' || pt === 'stop_area' || cls === 'public_transport') return true;
  if (
    ['station', 'subway_entrance', 'halt', 'tram_stop', 'light_rail', 'monorail', 'platform'].includes(railway) ||
    (cls === 'railway' && ['station', 'subway_entrance', 'halt', 'tram_stop', 'light_rail', 'monorail', 'platform'].includes(typ))
  ) {
    return true;
  }
  if (['subway', 'light_rail', 'train', 'monorail'].includes(stationTag)) return true;
  return false;
}

function inferStationType(propsOrTags = {}, nameStr = '', osmClass = '', osmType = '') {
  const cls = String(osmClass || propsOrTags.osm_key || '').toLowerCase();
  const typ = String(osmType || propsOrTags.osm_value || '').toLowerCase();
  const highway = String(propsOrTags.highway || '').toLowerCase();
  const railway = String(propsOrTags.railway || '').toLowerCase();
  const stationTag = String(propsOrTags.station || '').toLowerCase();
  const busTag = String(propsOrTags.bus || '').toLowerCase();
  const subwayTag = String(propsOrTags.subway || '').toLowerCase();
  const trainTag = String(propsOrTags.train || '').toLowerCase();
  const netOp = `${propsOrTags.network || ''} ${propsOrTags.operator || ''}`.toLowerCase();
  const lowerName = String(nameStr || '').toLowerCase();

  if (highway === 'bus_stop' || typ === 'bus_stop' || typ === 'bus_station' || busTag === 'yes' || propsOrTags.amenity === 'bus_station') {
    return 'bus';
  }
  if (
    subwayTag === 'yes' ||
    stationTag === 'subway' ||
    stationTag === 'light_rail' ||
    railway === 'subway_entrance' ||
    typ === 'subway' ||
    typ === 'subway_entrance' ||
    /metro|subway|地下鐵|地鐵|捷運|지하철|도시철도|地下鉄|メトロ/.test(`${lowerName} ${netOp}`)
  ) {
    return 'metro';
  }
  if (
    trainTag === 'yes' ||
    railway === 'halt' ||
    typ === 'halt' ||
    /\b(ktx|srt|jr|shinkansen|rail|train|korail)\b|高鐵|火車|新幹線|기차|열차|한국철도|jr東日本|jr西日本|jr東海|jr九州/.test(`${lowerName} ${netOp}`)
  ) {
    return 'train';
  }
  if (/\b(bus|stop)\b|巴士|公車|公車站|버스|정류장|バス/.test(lowerName)) {
    return 'bus';
  }
  if (railway === 'station' || railway === 'tram_stop' || cls === 'railway' || /역$|駅$|站$/.test(lowerName)) {
    return 'metro';
  }
  return 'bus';
}

function cleanStationPart(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function dedupeStationParts(parts) {
  const out = [];
  const seen = new Set();
  for (const raw of parts) {
    const clean = cleanStationPart(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/**
 * Extract Traditional Chinese, Local Language, and English station names cleanly
 * with strict deduplication so identical names (e.g. 東京 · 東京) never repeat.
 */
function buildMultilingualStationNames(tags = {}, lang = 'zh-Hant') {
  const rawName = cleanStationPart(tags.name || '');
  const tcName = cleanStationPart(
    tags['name:zh-Hant'] ||
    tags['name:zh-Hant-HK'] ||
    tags['name:zh-HK'] ||
    tags['name:zh-TW'] ||
    tags['name:zh_hant'] ||
    tags['name:zh'] ||
    ''
  );
  const enName = cleanStationPart(tags['name:en'] || tags.int_name || '');
  const localName = cleanStationPart(
    tags['name:ko'] ||
    tags['name:ja'] ||
    tags['name:th'] ||
    tags['name:vi'] ||
    rawName ||
    ''
  );

  // Fill name for the main display field (Traditional Chinese / English preferred by active UI lang)
  const name = lang === 'zh-Hant'
    ? (tcName || localName || enName || rawName)
    : (enName || tcName || localName || rawName);

  // Fill name for the local native field
  const nativeName = localName || (/[^\u0000-\u007F]/.test(rawName) ? rawName : '');

  // Rich multilingual label for dropdown display (Traditional Chinese + Local + English, deduplicated)
  const orderedLabelParts = lang === 'zh-Hant'
    ? dedupeStationParts([tcName, localName, enName, rawName])
    : dedupeStationParts([enName, tcName, localName, rawName]);

  const displayLabel = orderedLabelParts.join(' · ') || name || rawName;
  return { name: name || rawName, nativeName, displayLabel, tcName, localName, enName };
}

/**
 * Debounced station autocomplete biased to Stop A/B coordinates (falling back to trip center).
 * Combines Nominatim (multilingual namedetails=1) & Photon with strict transit-only filtering
 * so hotels, museums, and non-transit POIs are never included or mislabeled as bus stops.
 */
export async function searchStations(query, trip, { biasCoords = null, lang = 'zh-Hant', limit = 6 } = {}) {
  const q = String(query || '').trim();
  if (!q) return { results: [], provider: 'osm', aborted: false };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('OFFLINE');
  }

  abortPendingStationSearch();
  const controller = new AbortController();
  stationSearchController = controller;

  const tripBias = getTripBias(trip);
  const bLat = biasCoords && isValidLatLng(biasCoords.lat, biasCoords.lng) ? biasCoords.lat : tripBias.lat;
  const bLng = biasCoords && isValidLatLng(biasCoords.lat, biasCoords.lng) ? biasCoords.lng : tripBias.lng;

  const fetchNominatimStations = async () => {
    const url = new URL(NOMINATIM_SEARCH_ENDPOINT);
    const cityHint = tripBias.cityEn || tripBias.cityTc;
    const hasCity = cityHint && q.toLowerCase().includes(cityHint.toLowerCase().split(/[·,&/]/)[0].trim());
    url.searchParams.set('q', !hasCity && cityHint && q.length < 24 ? `${q} ${cityHint.split(/[·,&/]/)[0].trim()}` : q);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('namedetails', '1');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('extratags', '1');
    url.searchParams.set('accept-language', 'zh-Hant,en');
    url.searchParams.set('limit', String(Math.min(18, limit * 3)));
    if (bLat != null && bLng != null) {
      const d = 0.25;
      url.searchParams.set('viewbox', `${(bLng - d).toFixed(4)},${(bLat + d).toFixed(4)},${(bLng + d).toFixed(4)},${(bLat - d).toFixed(4)}`);
      url.searchParams.set('bounded', '0');
    }

    const resp = await fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!resp.ok) return [];
    const items = await resp.json();
    if (!Array.isArray(items)) return [];

    const out = [];
    for (const it of items) {
      const lat = Number(it && it.lat);
      const lng = Number(it && it.lon);
      if (!isValidLatLng(lat, lng)) continue;
      const cls = String((it && it.class) || '').toLowerCase();
      const typ = String((it && it.type) || '').toLowerCase();
      const extra = (it && it.extratags) || {};
      const nd = (it && it.namedetails) || {};
      const mergedTags = { ...extra, ...nd, name: nd.name || it.name || '' };

      if (!isGenuineTransitFeature(mergedTags, cls, typ)) continue;
      const names = buildMultilingualStationNames(mergedTags, lang);
      if (!names.name) continue;

      const type = inferStationType(mergedTags, `${names.name} ${names.nativeName} ${names.enName}`, cls, typ);
      const distM = bLat != null && bLng != null ? haversineMeters(bLat, bLng, lat, lng) : null;
      const addr = (it && it.address) || {};
      const areaBits = dedupeStationParts([
        extra.line || extra.route_ref || extra.network || '',
        addr.suburb || addr.borough || addr.city_district || addr.city || addr.town || ''
      ]);

      out.push({
        provider: 'nominatim',
        name: names.name,
        nativeName: names.nativeName,
        displayLabel: names.displayLabel,
        subtitle: areaBits.join(' · '),
        type,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        distanceM: distM,
        hasMultilingual: Boolean(names.tcName || names.enName)
      });
    }
    return out;
  };

  const fetchPhotonStations = async () => {
    const url = new URL(PHOTON_ENDPOINT);
    url.searchParams.set('q', q);
    url.searchParams.set('limit', String(Math.min(20, limit * 4)));
    if (bLat != null && bLng != null) {
      url.searchParams.set('lat', String(bLat));
      url.searchParams.set('lon', String(bLng));
    }
    const resp = await fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    const features = Array.isArray(data && data.features) ? data.features : [];
    const out = [];
    for (const feat of features) {
      const coords = (feat && feat.geometry && feat.geometry.coordinates) || [];
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      if (!isValidLatLng(lat, lng)) continue;
      const props = (feat && feat.properties) || {};
      if (!isGenuineTransitFeature(props)) continue;
      const rawName = cleanStationPart(props.name || '');
      if (!rawName) continue;
      const names = buildMultilingualStationNames(props, lang);
      const type = inferStationType(props, `${names.name} ${names.nativeName}`);
      const distM = bLat != null && bLng != null ? haversineMeters(bLat, bLng, lat, lng) : null;
      out.push({
        provider: 'photon',
        name: names.name,
        nativeName: names.nativeName,
        displayLabel: names.displayLabel,
        subtitle: formatPhotonSubtitle(props),
        type,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        distanceM: distM,
        hasMultilingual: false
      });
    }
    return out;
  };

  try {
    const [nomRes, phoRes] = await Promise.allSettled([fetchNominatimStations(), fetchPhotonStations()]);
    if (controller.signal.aborted) {
      return { results: [], provider: 'osm', aborted: true };
    }
    const nomItems = nomRes.status === 'fulfilled' ? nomRes.value : [];
    const phoItems = phoRes.status === 'fulfilled' ? phoRes.value : [];

    // Merge preferring Nominatim multilingual records when coordinates/names match closely
    const merged = [];
    const addCandidate = (cand) => {
      const existing = merged.find((m) => {
        const closeCoords = haversineMeters(m.lat, m.lng, cand.lat, cand.lng) < 120;
        const sameName =
          m.name.toLowerCase() === cand.name.toLowerCase() ||
          (m.nativeName && cand.nativeName && m.nativeName.toLowerCase() === cand.nativeName.toLowerCase());
        return closeCoords && (sameName || m.type === cand.type);
      });
      if (!existing) {
        merged.push(cand);
      } else if (cand.hasMultilingual && !existing.hasMultilingual) {
        const idx = merged.indexOf(existing);
        merged[idx] = cand;
      }
    };

    nomItems.forEach(addCandidate);
    phoItems.forEach(addCandidate);

    merged.sort((a, b) => {
      if (a.distanceM != null && b.distanceM != null) return a.distanceM - b.distanceM;
      return 0;
    });

    return { results: merged.slice(0, limit), provider: nomItems.length ? 'nominatim' : 'photon', aborted: false };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { results: [], provider: 'osm', aborted: true };
    }
    throw err;
  } finally {
    if (stationSearchController === controller) {
      stationSearchController = null;
    }
  }
}

/**
 * 1-tap "Find Nearest Bus / Subway / Train Stations" around Stop A or Stop B coordinates.
 * Uses free OSM Overpass API with a strict ~5s timeout, sorting by walking distance
 * and extracting Traditional Chinese, Local Language, and English names together cleanly.
 * Falls back gracefully to strict transit-only Photon search if Overpass is slow or throttled.
 */
export async function findNearestStations(lat, lng, trip, { lang = 'zh-Hant', limit = 8, timeoutMs = 5000 } = {}) {
  if (!isValidLatLng(lat, lng)) {
    return { results: [], provider: 'none', reason: 'no_coords' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { results: [], provider: 'none', reason: 'offline' };
  }

  const queryOverpass = async () => {
    const ql =
      '[out:json][timeout:4];(' +
        `node["highway"="bus_stop"]["name"](around:650,${lat.toFixed(6)},${lng.toFixed(6)});` +
        `node["railway"~"^(station|subway_entrance|halt|tram_stop)$"]["name"](around:950,${lat.toFixed(6)},${lng.toFixed(6)});` +
        `node["public_transport"~"^(station|platform|stop_position)$"]["name"](around:700,${lat.toFixed(6)},${lng.toFixed(6)});` +
        `way["railway"~"^(station|halt)$"]["name"](around:950,${lat.toFixed(6)},${lng.toFixed(6)});` +
      ');out center tags 45;';

    const deadline = Date.now() + timeoutMs;
    let data = null;
    for (const endpoint of OVERPASS_ENDPOINTS) {
      const remaining = deadline - Date.now();
      if (remaining < 900) break;
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), Math.min(remaining, 3200)) : null;
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(ql)}`,
          signal: ctrl ? ctrl.signal : undefined
        });
        if (resp.ok) {
          data = await resp.json();
          break;
        }
      } catch {
        // Try next mirror within budget
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    if (!data) throw new Error('Overpass unavailable');
    const elements = Array.isArray(data && data.elements) ? data.elements : [];

    const byKey = new Map();
    for (const el of elements) {
      const tags = (el && el.tags) || {};
      const rawLocal = cleanStationPart(tags.name || '');
      if (!rawLocal) continue;
      if (!isGenuineTransitFeature(tags)) continue;
      const eLat = typeof el.lat === 'number' ? el.lat : (el.center && typeof el.center.lat === 'number' ? el.center.lat : null);
      const eLng = typeof el.lon === 'number' ? el.lon : (el.center && typeof el.center.lon === 'number' ? el.center.lon : null);
      if (!isValidLatLng(eLat, eLng)) continue;

      const names = buildMultilingualStationNames(tags, lang);
      const type = inferStationType(tags, `${names.name} ${names.nativeName} ${names.enName}`);
      const distM = haversineMeters(lat, lng, eLat, eLng);

      const lineHint = cleanStationPart(tags.line || tags.route_ref || tags.ref || tags.network || '');
      const dedupeKey = `${type}::${rawLocal.toLowerCase()}`;
      const prev = byKey.get(dedupeKey);
      if (!prev || distM < prev.distanceM) {
        byKey.set(dedupeKey, {
          provider: 'overpass',
          name: names.name,
          nativeName: names.nativeName,
          displayLabel: names.displayLabel,
          subtitle: lineHint,
          type,
          lat: Number(eLat.toFixed(6)),
          lng: Number(eLng.toFixed(6)),
          distanceM: distM
        });
      }
    }

    return Array.from(byKey.values())
      .sort((a, b) => a.distanceM - b.distanceM)
      .slice(0, limit);
  };

  try {
    const overpassResults = await queryOverpass();
    if (overpassResults.length > 0) {
      return { results: overpassResults, provider: 'overpass', fallback: false };
    }
  } catch {
    // Graceful fallback to strict transit-only Photon lookup below
  }

  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 3800) : null;
  try {
    const queries = ['station', 'bus'];
    const merged = new Map();
    for (const qTerm of queries) {
      const url = new URL(PHOTON_ENDPOINT);
      url.searchParams.set('q', qTerm);
      url.searchParams.set('lat', String(lat));
      url.searchParams.set('lon', String(lng));
      url.searchParams.set('limit', '14');
      const resp = await fetch(url.toString(), {
        headers: { Accept: 'application/json' },
        signal: ctrl ? ctrl.signal : undefined
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const feats = Array.isArray(data && data.features) ? data.features : [];
      for (const feat of feats) {
        const coords = (feat && feat.geometry && feat.geometry.coordinates) || [];
        const fLng = Number(coords[0]);
        const fLat = Number(coords[1]);
        if (!isValidLatLng(fLat, fLng)) continue;
        const distM = haversineMeters(lat, lng, fLat, fLng);
        if (distM > 2500) continue;
        const props = (feat && feat.properties) || {};
        if (!isGenuineTransitFeature(props)) continue;
        const rawName = cleanStationPart(props.name || '');
        if (!rawName) continue;
        const names = buildMultilingualStationNames(props, lang);
        const type = inferStationType(props, `${names.name} ${names.nativeName}`);
        const key = `${type}::${rawName.toLowerCase()}`;
        if (!merged.has(key) || distM < merged.get(key).distanceM) {
          merged.set(key, {
            provider: 'photon',
            name: names.name,
            nativeName: names.nativeName,
            displayLabel: names.displayLabel,
            subtitle: formatPhotonSubtitle(props),
            type,
            lat: Number(fLat.toFixed(6)),
            lng: Number(fLng.toFixed(6)),
            distanceM: distM
          });
        }
      }
    }
    const list = Array.from(merged.values())
      .sort((a, b) => a.distanceM - b.distanceM)
      .slice(0, limit);
    return { results: list, provider: 'photon', fallback: true };
  } catch {
    return { results: [], provider: 'none', fallback: true, reason: 'timeout' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
