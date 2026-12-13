// ============================================================================
// Travel Studio v3 — Central State, Undo/Redo Stack & Auto-Save to IndexedDB
// ============================================================================

import * as db from './db.js';
import * as cloud from './cloud.js';
import { deepClone, normalizeTrip } from './schema.js';

const MAX_HISTORY = 40;

export function defaultAiState() {
  return {
    apiKey: '',
    spendCapHkd: 50,
    usdToHkd: 7.8,
    inputPer1M: 1.25,
    outputPer1M: 5.0,
    totalUsd: 0,
    sessionUsd: 0,
    calls: 0,
    lastReply: ''
  };
}

export function defaultPlacesState() {
  return {
    googleApiKey: '',
    useGooglePlaces: false,
    googleRoutesApiKey: '',
    useGoogleRoutes: false
  };
}

export function defaultPhotoFit() {
  return {
    compact: 'crop',
    medium: 'crop',
    large: 'fit',
    map: 'crop'
  };
}

export function defaultTransitAiState() {
  return {
    apiKey: '',
    model: 'gemini-3.5-flash-lite',
    useSearchGrounding: false,
    routePref: 'fastest'
  };
}

export function defaultHomeProfileState() {
  return {
    homeName: '',
    homeAddress: '',
    homeLat: null,
    homeLng: null,
    hubName: '',
    hubAddress: '',
    hubLat: null,
    hubLng: null,
    preferredMode: 'bus', // 'bus' | 'train' | 'metro' | 'taxi'
    checkinBufferMin: 150
  };
}

export const appState = {
  prefs: {
    lang: 'zh-Hant',
    theme: 'bright',
    shelfSort: 'startDate', // 'startDate' | 'createdAt'
    viewMode: 'text', // 'text' | 'photo'
    photoSize: 'medium', // 'compact' | 'medium' | 'large' (Schedule & Directory)
    mapPhotoSize: 'compact', // 'compact' | 'medium' | 'large' (Map preview cards)
    photoFit: defaultPhotoFit(),
    enableManualCrop: true,
    manualCropTouched: false,
    showHeaderPhotoSize: false
  },
  trips: [],
  view: 'shelf', // 'shelf' | 'trip'
  activeTripId: null,
  activeTab: 'overview', // 'overview' | day.id | 'directory' | 'map'
  lastItineraryTab: 'overview',
  highlightStopId: null,
  highlightTransitKey: null,
  dirCategory: 'all', // 'all' | 'hotel' | 'restaurant' | 'activity' | 'other'
  reorderMode: false,
  expandedStops: {},
  expandedCollapsedStops: {},
  expandedOptionalStops: {},
  expandedDirItems: {},
  expandedFallbacks: {},
  expandedTransitPlans: {},
  expandedTransitDetails: {},
  saveState: {
    status: 'idle', // 'idle' | 'saving' | 'saved'
    lastSavedAt: null
  },
  phraseCat: 'all',
  weatherCache: {}, // tripId -> cached weather payload
  ai: defaultAiState(),
  transitAi: defaultTransitAiState(),
  places: defaultPlacesState(),
  homeProfile: defaultHomeProfileState(),
  undoStack: [],
  redoStack: [],
  map: {
    scope: 'destination', // 'destination' | 'home'
    filterDay: 'all', // 'all' | day.id | 'extras'
    selectedPinKey: null,
    selectedStationKey: null,
    stepMode: false,
    stepIndex: 0,
    stepSubIndex: null, // legacy sub-step index
    stepMicroIndex: 0, // flattened atomic micro-step index across active day
    stepDetailsExpanded: false, // collapsed by default for maximum visible map area
    gps: {
      status: 'idle', // 'idle' | 'locating' | 'active' | 'denied' | 'unavailable' | 'error'
      lat: null,
      lng: null,
      accuracy: null,
      following: false,
      error: ''
    },
    viewMode: 'auto', // 'auto' | 'list'
    offline: false,
    dropPinMode: false,
    dropPinCoords: null,
    dropPinReturnModal: null
  },
  pendingActivityDraft: null,
  sheet: {
    open: false,
    tab: 'todo',
    focusCalc: false,
    weatherLoading: false,
    weatherErr: '',
    aiLoading: false,
    aiErr: '',
    aiPrompt: ''
  },
  modal: {
    open: false,
    type: null, // 'price' | 'quick-insert' | 'activity-editor' | 'transit-editor' | 'new-trip' | 'unsaved-leave' | 'trip-menu' | 'kml-export' | 'drop-pin-assign' | 'add-link'
    payload: null
  },
  overlay: {
    open: false,
    type: null, // 'qr' | 'image'
    title: '',
    items: [], // [{ attachmentId, label }]
    index: 0,
    zoom: 1
  }
};

let renderCallback = null;
let toastTimer = null;
let saveBadgeTimer = null;

export function formatSavedClock(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function flashSavedBadge(durationMs = 2400) {
  appState.saveState.status = 'saved';
  appState.saveState.lastSavedAt = new Date().toISOString();
  clearTimeout(saveBadgeTimer);
  saveBadgeTimer = setTimeout(() => {
    appState.saveState.status = 'idle';
    const btn = document.getElementById('header-save-btn');
    if (btn) {
      btn.classList.remove('is-saved', 'is-saving');
      const lbl = btn.querySelector('.save-btn-label');
      const ico = btn.querySelector('.save-btn-icon');
      const idleLabel = btn.getAttribute('data-idle-label') || '';
      const idleIcon = btn.getAttribute('data-idle-icon') || '';
      if (lbl) lbl.textContent = idleLabel;
      if (ico && idleIcon) ico.innerHTML = idleIcon;
    }
  }, durationMs);
}

export async function saveActiveTripNow() {
  const trip = getActiveTrip();
  if (!trip) return { ok: false, savedAt: null };
  appState.saveState.status = 'saving';
  try {
    await db.saveTrip(trip);
    await db.saveSetting('prefs', appState.prefs).catch(() => {});
    flashSavedBadge(2800);
    triggerRender();
    return { ok: true, savedAt: appState.saveState.lastSavedAt };
  } catch {
    appState.saveState.status = 'idle';
    triggerRender();
    return { ok: false, savedAt: null };
  }
}

export function setRenderCallback(fn) {
  renderCallback = fn;
}

export function triggerRender() {
  if (renderCallback) renderCallback();
}

export function showToast(msg, opts = {}) {
  const el = document.getElementById('toast-el');
  if (!el) return;
  const { undoAction = false, undoLabel = 'Undo', durationMs = undoAction ? 4500 : 2400 } = opts;

  el.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = msg;
  el.appendChild(span);

  if (undoAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-undo-btn';
    btn.setAttribute('data-action', 'toast-undo');
    btn.textContent = undoLabel;
    el.appendChild(btn);
    el.classList.add('has-action');
  } else {
    el.classList.remove('has-action');
  }

  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    el.classList.remove('has-action');
  }, durationMs);
}

export function hideToast() {
  const el = document.getElementById('toast-el');
  if (!el) return;
  clearTimeout(toastTimer);
  el.classList.remove('show');
  el.classList.remove('has-action');
}

export function getActiveTrip() {
  if (!appState.activeTripId) return null;
  const target = String(appState.activeTripId);
  return appState.trips.find((t) => String(t.id) === target) || null;
}

export function isValidWeatherCache(wc) {
  return Boolean(
    wc &&
      typeof wc === 'object' &&
      wc.daily &&
      Array.isArray(wc.daily.time) &&
      Array.isArray(wc.daily.temperature_2m_max) &&
      Array.isArray(wc.daily.temperature_2m_min) &&
      Array.isArray(wc.daily.weathercode)
  );
}

export async function ensureNormalizedTripById(tripId) {
  const key = String(tripId || '').trim();
  if (!key) return null;
  let idx = appState.trips.findIndex((t) => String(t.id) === key);
  let raw = idx >= 0 ? appState.trips[idx] : null;
  if (!raw) {
    raw = await db.getTrip(key).catch(() => null);
  }
  if (!raw) return null;

  const healed = normalizeTrip(raw, {
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    lastExportedAt: raw.lastExportedAt,
    dirtySinceExport: raw.dirtySinceExport
  });
  // Preserve exact original key so existing media/weather associations remain linked
  healed.id = String(raw.id || healed.id);

  if (idx >= 0) {
    appState.trips[idx] = healed;
  } else {
    appState.trips.push(healed);
  }

  // Validate cached weather payload so corrupted cache entries never crash timetable rendering
  const cachedWc = appState.weatherCache[healed.id];
  if (cachedWc && !isValidWeatherCache(cachedWc)) {
    delete appState.weatherCache[healed.id];
  }

  return healed;
}

export function applyTheme(theme) {
  const valid = ['bright', 'pale-yellow', 'dark'];
  appState.prefs.theme = valid.includes(theme) ? theme : 'bright';
  document.documentElement.setAttribute('data-theme', appState.prefs.theme);
  const themeColor =
    appState.prefs.theme === 'dark'
      ? '#0E1418'
      : appState.prefs.theme === 'pale-yellow'
        ? '#FBF6E9'
        : '#F7F9FB';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', themeColor);
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent('travelstudio:themechange', {
          detail: {
            theme: appState.prefs.theme,
            themeColor,
            isDark: appState.prefs.theme === 'dark'
          }
        })
      );
    } catch {}
  }
}

export async function savePrefs() {
  await db.saveSetting('prefs', appState.prefs).catch(() => {});
}

export async function saveAiState() {
  const persist = { ...appState.ai, sessionUsd: 0 };
  await db.saveSetting('ai', persist).catch(() => {});
}

export async function savePlacesState() {
  await db.saveSetting('places', {
    googleApiKey: String(appState.places.googleApiKey || '').trim(),
    useGooglePlaces: Boolean(appState.places.useGooglePlaces),
    googleRoutesApiKey: String(appState.places.googleRoutesApiKey || '').trim(),
    useGoogleRoutes: Boolean(appState.places.useGoogleRoutes)
  }).catch(() => {});
}

export async function saveTransitAiState() {
  const model = String(appState.transitAi.model || '').trim() || 'gemini-3.5-flash-lite';
  await db.saveSetting('transitAi', {
    apiKey: String(appState.transitAi.apiKey || '').trim(),
    model,
    useSearchGrounding: Boolean(appState.transitAi.useSearchGrounding),
    routePref: String(appState.transitAi.routePref || 'fastest')
  }).catch(() => {});
}

export async function saveHomeProfileState() {
  const hp = appState.homeProfile || defaultHomeProfileState();
  const cleanCoord = (v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(6)) : null);
  const cleanBuf = Math.max(30, Math.min(300, Math.round(Number(hp.checkinBufferMin || 150))));
  const payload = {
    homeName: String(hp.homeName || '').trim(),
    homeAddress: String(hp.homeAddress || '').trim(),
    homeLat: cleanCoord(hp.homeLat),
    homeLng: cleanCoord(hp.homeLng),
    hubName: String(hp.hubName || '').trim(),
    hubAddress: String(hp.hubAddress || '').trim(),
    hubLat: cleanCoord(hp.hubLat),
    hubLng: cleanCoord(hp.hubLng),
    preferredMode: ['bus', 'train', 'metro', 'taxi'].includes(hp.preferredMode) ? hp.preferredMode : 'bus',
    checkinBufferMin: cleanBuf
  };
  appState.homeProfile = payload;
  await db.saveSetting('homeProfile', payload).catch(() => {});
}

export function hasConfiguredHomeProfile() {
  const hp = appState.homeProfile;
  return Boolean(hp && (String(hp.homeName || '').trim() || String(hp.hubName || '').trim()));
}

// Snapshot all trip-editable fields for crisp Undo/Redo
function captureTripSnapshot(trip) {
  return deepClone({
    title: trip.title,
    shortTitle: trip.shortTitle,
    dateRange: trip.dateRange,
    startDateIso: trip.startDateIso,
    pax: trip.pax,
    home: trip.home,
    destination: trip.destination,
    days: trip.days,
    unassignedPlaces: trip.unassignedPlaces,
    checklist: trip.checklist,
    fxRate: trip.fxRate,
    displayCurrency: trip.displayCurrency,
    defaultMapProvider: trip.defaultMapProvider,
    hotel: trip.hotel,
    flights: trip.flights,
    passes: trip.passes
  });
}

function restoreTripSnapshot(trip, snap) {
  const copy = deepClone(snap);
  if (copy.title !== undefined) trip.title = copy.title;
  if (copy.shortTitle !== undefined) trip.shortTitle = copy.shortTitle;
  if (copy.dateRange !== undefined) trip.dateRange = copy.dateRange;
  if (copy.startDateIso !== undefined) trip.startDateIso = copy.startDateIso;
  if (copy.pax !== undefined) trip.pax = copy.pax;
  if (copy.home !== undefined) trip.home = copy.home;
  if (copy.destination !== undefined) trip.destination = copy.destination;
  trip.days = copy.days;
  trip.unassignedPlaces = copy.unassignedPlaces;
  trip.checklist = copy.checklist;
  trip.fxRate = copy.fxRate;
  trip.displayCurrency = copy.displayCurrency;
  trip.defaultMapProvider = copy.defaultMapProvider;
  trip.hotel = copy.hotel;
  trip.flights = copy.flights;
  trip.passes = copy.passes;
}

export async function mutateTripById(tripId, mutatorFn, { recordHistory = true, markDirty = true } = {}) {
  const key = String(tripId || '');
  if (appState.activeTripId && String(appState.activeTripId) === key) {
    return mutateActiveTrip(mutatorFn, { recordHistory, markDirty });
  }
  const trip = appState.trips.find((t) => String(t.id) === key);
  if (!trip) return;
  mutatorFn(trip);
  trip.updatedAt = new Date().toISOString();
  if (markDirty) trip.dirtySinceExport = true;
  await db.saveTrip(trip).catch(() => {});
  triggerRender();
}

export function clearHistory() {
  appState.undoStack = [];
  appState.redoStack = [];
}

export async function mutateActiveTrip(mutatorFn, { recordHistory = true, markDirty = true } = {}) {
  const trip = getActiveTrip();
  if (!trip) return;

  if (recordHistory) {
    appState.undoStack.push(captureTripSnapshot(trip));
    if (appState.undoStack.length > MAX_HISTORY) appState.undoStack.shift();
    appState.redoStack = [];
  }

  mutatorFn(trip);
  trip.updatedAt = new Date().toISOString();
  if (markDirty) {
    trip.dirtySinceExport = true;
  }

  await db.saveTrip(trip).catch(() => {});
  flashSavedBadge(2200);
  triggerRender();
}

export async function undoEdit() {
  const trip = getActiveTrip();
  if (!trip || appState.undoStack.length === 0) return false;

  appState.redoStack.push(captureTripSnapshot(trip));
  const prev = appState.undoStack.pop();
  restoreTripSnapshot(trip, prev);
  trip.updatedAt = new Date().toISOString();
  trip.dirtySinceExport = true;

  await db.saveTrip(trip).catch(() => {});
  flashSavedBadge(2200);
  triggerRender();
  return true;
}

export async function redoEdit() {
  const trip = getActiveTrip();
  if (!trip || appState.redoStack.length === 0) return false;

  appState.undoStack.push(captureTripSnapshot(trip));
  const next = appState.redoStack.pop();
  restoreTripSnapshot(trip, next);
  trip.updatedAt = new Date().toISOString();
  trip.dirtySinceExport = true;

  await db.saveTrip(trip).catch(() => {});
  flashSavedBadge(2200);
  triggerRender();
  return true;
}

export async function markTripExported(tripId) {
  const trip = appState.trips.find((t) => t.id === tripId);
  if (!trip) return;
  trip.dirtySinceExport = false;
  trip.lastExportedAt = new Date().toISOString();
  await db.saveTrip(trip).catch(() => {});
  triggerRender();
}

export async function addOrReplaceTrip(rawTrip, opts = {}) {
  const normalized = normalizeTrip(rawTrip, opts);
  const idx = appState.trips.findIndex((t) => t.id === normalized.id);
  if (idx >= 0) {
    appState.trips[idx] = normalized;
  } else {
    appState.trips.push(normalized);
  }
  await db.saveTrip(normalized).catch(() => {});
  return normalized;
}

export async function removeTrip(tripId) {
  appState.trips = appState.trips.filter((t) => t.id !== tripId);
  delete appState.weatherCache[tripId];
  if (appState.activeTripId === tripId) {
    appState.activeTripId = null;
    appState.view = 'shelf';
    clearHistory();
  }
  await db.deleteTrip(tripId).catch(() => {});
  triggerRender();
}

export async function loadInitialData() {
  const [savedPrefs, savedAi, savedPlaces, savedTransitAi, savedHomeProfile] = await Promise.all([
    db.getSetting('prefs', null).catch(() => null),
    db.getSetting('ai', null).catch(() => null),
    db.getSetting('places', null).catch(() => null),
    db.getSetting('transitAi', null).catch(() => null),
    db.getSetting('homeProfile', null).catch(() => null)
  ]);
  if (savedPrefs && typeof savedPrefs === 'object') {
    appState.prefs = Object.assign(appState.prefs, savedPrefs);
  }
  if (!['compact', 'medium', 'large'].includes(appState.prefs.photoSize)) {
    appState.prefs.photoSize = 'medium';
  }
  if (!['compact', 'medium', 'large'].includes(appState.prefs.mapPhotoSize)) {
    appState.prefs.mapPhotoSize = 'compact';
  }
  const rawFit = savedPrefs && savedPrefs.photoFit && typeof savedPrefs.photoFit === 'object' ? savedPrefs.photoFit : {};
  const defaultsFit = defaultPhotoFit();
  appState.prefs.photoFit = {
    compact: rawFit.compact === 'fit' ? 'fit' : defaultsFit.compact,
    medium: rawFit.medium === 'fit' ? 'fit' : defaultsFit.medium,
    large: rawFit.large === 'crop' ? 'crop' : defaultsFit.large,
    map: rawFit.map === 'fit' ? 'fit' : defaultsFit.map
  };
  appState.prefs.manualCropTouched = Boolean(savedPrefs && savedPrefs.manualCropTouched);
  appState.prefs.enableManualCrop = appState.prefs.manualCropTouched
    ? Boolean(savedPrefs.enableManualCrop)
    : true;
  appState.prefs.showHeaderPhotoSize = Boolean(appState.prefs.showHeaderPhotoSize);
  if (savedAi && typeof savedAi === 'object') {
    appState.ai = Object.assign(defaultAiState(), savedAi, { sessionUsd: 0 });
  }
  if (savedPlaces && typeof savedPlaces === 'object') {
    appState.places = Object.assign(defaultPlacesState(), savedPlaces);
  }
  if (savedTransitAi && typeof savedTransitAi === 'object') {
    appState.transitAi = Object.assign(defaultTransitAiState(), savedTransitAi);
    if (!String(appState.transitAi.model || '').trim()) {
      appState.transitAi.model = 'gemini-3.5-flash-lite';
    }
  }
  if (savedHomeProfile && typeof savedHomeProfile === 'object') {
    appState.homeProfile = Object.assign(defaultHomeProfileState(), savedHomeProfile);
  }

  applyTheme(appState.prefs.theme);
  document.documentElement.setAttribute('lang', appState.prefs.lang);

  const storageRes = await db.readTripsWithStorageStatus().catch((err) => ({
    trips: [],
    idbOk: false,
    idbError: err
  }));
  let trips = Array.isArray(storageRes.trips) ? storageRes.trips : [];
  const firstRunSeeded = await db.getSetting('firstRunSeeded', false).catch(() => true);

  // Update-safe first-run seeding ONLY:
  // Never overwrite existing trips, never re-seed if IndexedDB read errored,
  // and never re-seed if this vault was already initialized or had trips deleted.
  if (storageRes.idbOk && !trips.length && !firstRunSeeded && !db.hasDeletedTripHistory()) {
    try {
      const resp = await fetch('./data/tokyo-sample-seed.json');
      if (resp.ok) {
        const seedJson = await resp.json();
        const rawSeed = seedJson && seedJson.trip ? seedJson.trip : seedJson;
        const seeded = normalizeTrip(rawSeed, {
          createdAt: '2026-12-13T00:00:00.000Z',
          updatedAt: '2026-12-13T00:00:00.000Z',
          lastExportedAt: '2026-12-13T00:00:00.000Z',
          dirtySinceExport: false
        });
        await db.saveTrip(seeded).catch(() => {});
        await db.saveSetting('firstRunSeeded', true).catch(() => {});
        trips = [seeded];
      }
    } catch {
      trips = [];
    }
  } else {
    trips = trips.map((t) => normalizeTrip(t));
    if (storageRes.idbOk && trips.length && !firstRunSeeded) {
      db.saveSetting('firstRunSeeded', true).catch(() => {});
    }
  }

  // Private family cloud sync (Supabase): sign in once per device, then trips merge both ways.
  if (storageRes.idbOk) {
    try {
      await cloud.initCloud();
      const cloudHelpers = {
        normalize: (raw) => normalizeTrip(raw),
        saveLocal: (t) => db.saveTrip(t),
        deleteLocal: (id) => db.deleteTrip(id),
        getKnown: () => db.getSetting('cloudKnownIds', []).catch(() => []),
        setKnown: (ids) => db.saveSetting('cloudKnownIds', ids).catch(() => {})
      };
      trips = await cloud.wipeIfNeeded(trips, cloudHelpers);
      if (!cloud.isSignedIn()) await cloud.showSignInGate();
      if (cloud.isSignedIn()) {
        trips = await cloud.wipeIfNeeded(trips, cloudHelpers);
        trips = await cloud.syncOnLoad(trips, cloudHelpers);
      }
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') cloud.checkForRemoteChanges(appState.trips);
      });
      window.addEventListener('hashchange', () => {});
    } catch {
      /* cloud unavailable: keep working offline */
    }
  }

  appState.trips = trips;

  // Preload cached weather for saved trips (validated)
  for (const t of appState.trips) {
    const wc = await db.getWeatherCache(t.id).catch(() => null);
    if (isValidWeatherCache(wc)) appState.weatherCache[t.id] = wc;
  }
}
