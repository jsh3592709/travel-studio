// ============================================================================
// Travel Studio v3 — Main Entry Point, Navigation, History Guard & Events
// Author: Wan (SealBoss)
// ============================================================================

import { bi, esc, iconHtml, ui } from './i18n.js';
import { requestPersistentStorage } from './db.js';
import {
  applyHomeProfileToTrip,
  COMMON_LINE_COLOR_SWATCHES,
  createBlankTrip,
  createOccurrenceFromHotel,
  createOccurrenceFromPlace,
  deepClone,
  END_ANCHOR_ID,
  findScheduledOccurrences,
  getStopPlaceKey,
  isVehicleTransitMode,
  normalizeAnchor,
  normalizeLineColor,
  normalizePhotoCrop,
  normalizePrevStation,
  normalizeRegion,
  normalizeStation,
  normalizeStop,
  normalizeStopCount,
  normalizeTransferType,
  normalizeTransit,
  normalizeTransitMode,
  normalizeTransitPlan,
  normalizeTransitSegment,
  normalizeTransportMode,
  normalizeWebsiteLink,
  reconcileDayTransits,
  redateTripDays,
  resolveDayAnchor,
  START_ANCHOR_ID,
  switchTransitPlan,
  syncSharedPlaceFields,
  syncTransitTopToActivePlan,
  updateBiText
} from './schema.js';
import {
  buildAutoTransitSummary,
  clockToMinutes,
  copyText,
  estimateGoogleTransitRoute,
  estimateOsrmTransit,
  formatDurationMins,
  formatFareHomePreview,
  getTransitPlanLetter,
  getTransitSegmentFrequency,
  getTransitSegmentLabel,
  getTransitSegmentTransferNote,
  homeToLocal,
  isMetroMode,
  localToHome,
  minutesToClock,
  shiftFollowingStopsOnDay
} from './format.js';
import {
  abortPendingPlaceSearch,
  abortPendingStationSearch,
  autoFindStopLocation,
  buildGoogleMapsSearchUrl,
  findNearestStations,
  formatCoordsShort,
  isValidLatLng,
  parseLocationInput,
  searchPlaces,
  searchStations
} from './places.js';
import { fetchLiveWeather } from './weather.js';
import { buildTransitAiPrompt, callGeminiAssistant, callGeminiTransitPlanner, parseTransitAiResponse } from './ai.js';
import {
  commitImportedBackup,
  exportFullBackup,
  exportPlanOnly,
  getBackupSizeAdvisory,
  inspectBackupText
} from './backup.js';
import {
  clearPrintDataUrlCache,
  ensureMediaUrl,
  extractImagesFromClipboardEvent,
  getMediaUrl as mediaUrlCacheLookup,
  hydrateCoverPhotoDataUrls,
  hydrateTripMedia,
  normalizeWebsiteUrl,
  openPdfAttachment,
  readImageFromClipboard,
  revokeTripMediaUrls,
  saveImageAttachment,
  savePdfAttachment
} from './media.js';
import { buildGoogleImagesUrl, closeAllSplitMapMenus } from './maps.js';
import { buildTripKmlString, exportTripKml, fetchMissingKmlRoadRoutes, loadRouteCacheMap } from './kml.js';
import {
  collectMapData,
  destroyMapInstance,
  fitMapToVisiblePins,
  getRouteCacheStats,
  getSensibleTripCenter,
  locateUserOnMap,
  mountOrUpdateMap,
  renderMapShellHtml,
  resolveDefaultStepDayId,
  retryOnlineMap
} from './map.js';
import {
  addOrReplaceTrip,
  appState,
  applyTheme,
  clearHistory,
  ensureNormalizedTripById,
  formatSavedClock,
  getActiveTrip,
  hasConfiguredHomeProfile,
  hideToast,
  loadInitialData,
  mutateActiveTrip,
  mutateTripById,
  redoEdit,
  removeTrip,
  saveActiveTripNow,
  saveAiState,
  saveHomeProfileState,
  savePlacesState,
  savePrefs,
  saveTransitAiState,
  setRenderCallback,
  showToast,
  undoEdit
} from './state.js';
import { renderHeader } from './render-header.js';
import { renderShelf } from './render-shelf.js';
import { renderOverview } from './render-overview.js';
import { renderDayTimeline } from './render-timetable.js';
import { renderDirectory } from './render-directory.js';
import { renderBottomNav, renderMediaOverlay, renderModal, renderSheet } from './render-sheets.js';
import { renderPrintDocument } from './render-print.js';

let pendingMediaTarget = null; // { kind: 'photo'|'pdf'|'qr'|'transit'|'transit-pdf'|'station-photo', containerId, stopId, dayId, fromId, toId, role }
let pendingImportInspection = null;
let waitingSwRegistration = null;
let lastPrintCoverMap = {};
let openTripGeneration = 0;

function scrollTopInstant() {
  try {
    window.scrollTo({ top: 0, behavior: 'instant' });
  } catch {
    window.scrollTo(0, 0);
  }
}

function clearPrintDom() {
  const root = document.getElementById('print-root');
  if (root) root.innerHTML = '';
  lastPrintCoverMap = {};
  clearPrintDataUrlCache();
}

function parseSegStationFromRow(row, which, segMode, lang) {
  const prefix = which === 'alight' ? '.te-seg-alight' : '.te-seg-board';
  const nameInp = row.querySelector(`${prefix}-name`);
  const rawName = nameInp?.value?.trim() || '';
  const otherName = nameInp?.getAttribute('data-other-name')?.trim() || '';
  const nativeName = row.querySelector(`${prefix}-native`)?.value?.trim() || '';
  const coordsRaw = row.querySelector(`${prefix}-coords`)?.value?.trim() || '';
  const photoAttachmentId = row.querySelector(`${prefix}-photo-id`)?.value?.trim() || '';
  const rawCrop = row.querySelector(`${prefix}-photo-crop`)?.value?.trim() || '';
  let photoCrop = null;
  if (rawCrop) {
    try {
      photoCrop = normalizePhotoCrop(JSON.parse(rawCrop));
    } catch {}
  }
  const parsed = coordsRaw ? parseLocationInput(coordsRaw) : { ok: false };
  if (!rawName && !nativeName && !parsed.ok) return null;
  const stType = segMode === 'bus' ? 'bus' : (segMode === 'train' ? 'train' : (segMode === 'ferry' ? 'ferry' : 'metro'));
  const nameZh = lang === 'en' ? (otherName || rawName || nativeName) : (rawName || nativeName || otherName);
  const nameEn = lang === 'en' ? rawName : otherName;
  return normalizeStation({
    name: nameZh,
    nameEn,
    nativeName,
    type: stType,
    lat: parsed.ok ? parsed.lat : null,
    lng: parsed.ok ? parsed.lng : null,
    photoAttachmentId,
    photoCrop
  });
}

function collectTransitSegmentRows(langOverride) {
  const list = document.getElementById('te-segments-list');
  if (!list) return [];
  const lang = langOverride || appState.prefs.lang;
  const rows = [];
  list.querySelectorAll('.te-seg-row').forEach((row) => {
    const mode = normalizeTransitMode(row.querySelector('.te-seg-mode')?.value, 'bus');
    const segId = row.getAttribute('data-seg-id') || '';
    const inputLabel = row.querySelector('.te-seg-label')?.value?.trim() || '';
    const prevZh = row.getAttribute('data-label-zh') || '';
    const prevEn = row.getAttribute('data-label-en') || '';
    let labelZh = prevZh;
    let labelEn = prevEn;
    if (lang === 'en') {
      labelEn = inputLabel;
      if (!labelZh) labelZh = inputLabel;
    } else {
      labelZh = inputLabel;
      if (!labelEn) labelEn = inputLabel;
    }
    const rawMin = row.querySelector('.te-seg-min')?.value;
    const durationMin = rawMin !== '' && Number(rawMin) > 0 ? Math.round(Number(rawMin)) : null;
    const freqInput = row.querySelector('.te-seg-freq')?.value?.trim() || '';
    const prevFreqRaw = row.getAttribute('data-freq-bi') || '';
    let prevFreq = '';
    if (prevFreqRaw) {
      try {
        prevFreq = JSON.parse(prevFreqRaw);
      } catch {}
    }
    const frequency = freqInput ? (prevFreq ? updateBiText(prevFreq, freqInput, lang) : freqInput) : '';
    const isVeh = isVehicleTransitMode(mode);
    const boardingStation = isVeh ? parseSegStationFromRow(row, 'board', mode, lang) : null;
    const alightingStation = isVeh ? parseSegStationFromRow(row, 'alight', mode, lang) : null;
    const stopCount = isVeh ? normalizeStopCount(row.querySelector('.te-seg-stop-count')?.value) : null;
    const prevNameEl = row.querySelector('.te-seg-prev-name');
    const prevNameRaw = prevNameEl?.value?.trim() || '';
    const prevOtherName = prevNameEl?.getAttribute('data-other-name')?.trim() || '';
    const prevNativeRaw = row.querySelector('.te-seg-prev-native')?.value?.trim() || '';
    const prevStation = isVeh && (prevNameRaw || prevNativeRaw)
      ? normalizePrevStation({
          name: lang === 'en' ? (prevOtherName || prevNameRaw || prevNativeRaw) : (prevNameRaw || prevNativeRaw || prevOtherName),
          nameEn: lang === 'en' ? prevNameRaw : prevOtherName,
          nativeName: prevNativeRaw
        })
      : null;
    const lineColor = isVeh ? normalizeLineColor(row.querySelector('.te-seg-line-color')?.value) : '';
    const transferType = isVeh ? normalizeTransferType(row.querySelector('.te-seg-transfer-type')?.value) : '';
    const trNoteInput = isVeh ? (row.querySelector('.te-seg-transfer-note')?.value?.trim() || '') : '';
    const prevTrNoteRaw = row.getAttribute('data-transfer-note-bi') || '';
    let prevTrNote = '';
    if (prevTrNoteRaw) {
      try {
        prevTrNote = JSON.parse(prevTrNoteRaw);
      } catch {}
    }
    const transferNote = trNoteInput ? (prevTrNote ? updateBiText(prevTrNote, trNoteInput, lang) : trNoteInput) : '';

    const norm = normalizeTransitSegment({
      id: segId || undefined,
      mode,
      label: labelZh || labelEn || inputLabel,
      labelZh,
      labelEn,
      durationMin,
      frequency,
      stopCount,
      prevStation,
      lineColor,
      transferType,
      transferNote,
      boardingStation,
      alightingStation
    });
    if (norm) rows.push(norm);
  });
  return rows;
}

function appendTransitSegmentRow(seg = { mode: 'walk', label: '', durationMin: '', frequency: '' }, { focus = true, expandStops = false } = {}) {
  const list = document.getElementById('te-segments-list');
  if (!list) return;
  const lang = appState.prefs.lang;
  const segMode = isMetroMode(seg.mode) ? 'metro' : (seg.mode || 'bus');
  const isVeh = isVehicleTransitMode(segMode);
  const dispLabel = getTransitSegmentLabel(seg, lang);
  const dispFreq = getTransitSegmentFrequency(seg, lang);
  const sBoard = seg.boardingStation || null;
  const sAlight = seg.alightingStation || null;
  const sBoardCoords = sBoard && isValidLatLng(sBoard.lat, sBoard.lng) ? `${sBoard.lat.toFixed(6)}, ${sBoard.lng.toFixed(6)}` : '';
  const sAlightCoords = sAlight && isValidLatLng(sAlight.lat, sAlight.lng) ? `${sAlight.lat.toFixed(6)}, ${sAlight.lng.toFixed(6)}` : '';
  const hasSegStops = Boolean(sBoard || sAlight);
  const openStops = Boolean(expandStops && isVeh && hasSegStops);
  const sBoardNameVal = lang === 'en' ? ((sBoard && (sBoard.nameEn || sBoard.name)) || '') : ((sBoard && sBoard.name) || '');
  const sAlightNameVal = lang === 'en' ? ((sAlight && (sAlight.nameEn || sAlight.name)) || '') : ((sAlight && sAlight.name) || '');
  const stopCountVal = seg.stopCount != null && Number(seg.stopCount) > 0 ? String(seg.stopCount) : '';
  const prevSt = seg.prevStation || null;
  const prevNameVal = lang === 'en'
    ? ((prevSt && (prevSt.nameEn || prevSt.name)) || '')
    : ((prevSt && prevSt.name) || '');
  const prevOtherName = lang === 'en' ? ((prevSt && prevSt.name) || '') : ((prevSt && prevSt.nameEn) || '');
  const prevNativeVal = (prevSt && prevSt.nativeName) || '';
  const lineColorVal = seg.lineColor || '';
  const trTypeVal = seg.transferType || '';
  const trNoteVal = getTransitSegmentTransferNote(seg, lang);
  const swatchesHtml = COMMON_LINE_COLOR_SWATCHES.map(
    (sw) =>
      `<button type="button" class="te-color-swatch${lineColorVal.toUpperCase() === sw.hex ? ' is-active' : ''}" data-action="te-seg-pick-color" data-color="${sw.hex}" style="background:${sw.hex}" title="${esc(sw.label)}" aria-label="${esc(sw.label)}"></button>`
  ).join('');
  const row = document.createElement('div');
  row.className = 'te-seg-row';
  row.setAttribute('data-seg-id', seg.id || '');
  row.setAttribute('data-label-zh', seg.labelZh || '');
  row.setAttribute('data-label-en', seg.labelEn || '');
  row.setAttribute('data-freq-bi', typeof seg.frequency === 'object' && seg.frequency ? JSON.stringify(seg.frequency) : '');
  row.setAttribute('data-transfer-note-bi', typeof seg.transferNote === 'object' && seg.transferNote ? JSON.stringify(seg.transferNote) : '');
  row.innerHTML =
    '<select class="text-input te-seg-mode">' +
      `<option value="walk"${segMode === 'walk' ? ' selected' : ''}>${esc(ui(lang, 'transitModeWalk'))}</option>` +
      `<option value="metro"${segMode === 'metro' ? ' selected' : ''}>${esc(ui(lang, 'transitModeMetro'))}</option>` +
      `<option value="train"${segMode === 'train' ? ' selected' : ''}>${esc(ui(lang, 'transitModeTrain'))}</option>` +
      `<option value="bus"${segMode === 'bus' ? ' selected' : ''}>${esc(ui(lang, 'transitModeBus'))}</option>` +
      `<option value="taxi"${segMode === 'taxi' ? ' selected' : ''}>${esc(ui(lang, 'transitModeTaxi'))}</option>` +
      `<option value="ferry"${segMode === 'ferry' ? ' selected' : ''}>${esc(ui(lang, 'transportModeFerry'))}</option>` +
      `<option value="other"${segMode === 'other' ? ' selected' : ''}>${esc(ui(lang, 'transitModeOther'))}</option>` +
    '</select>' +
    `<input type="text" class="text-input te-seg-label" value="${esc(dispLabel)}" placeholder="${esc(ui(lang, 'transitSegLabelPlaceholder'))}">` +
    `<input type="number" min="1" max="360" inputmode="numeric" class="text-input tabular te-seg-min" value="${esc(seg.durationMin || '')}" placeholder="${esc(ui(lang, 'transitSegMinPlaceholder'))}">` +
    '<div class="te-seg-btns">' +
      `<button type="button" class="btn-icon-sq te-seg-move" data-action="te-seg-up" aria-label="Up">${iconHtml('up')}</button>` +
      `<button type="button" class="btn-icon-sq te-seg-move" data-action="te-seg-down" aria-label="Down">${iconHtml('down')}</button>` +
      `<button type="button" class="btn-icon-sq ae-link-remove" data-action="te-seg-remove" aria-label="Remove">&times;</button>` +
    '</div>' +
    '<div class="te-seg-subrow">' +
      `<input type="text" class="text-input te-seg-freq" value="${esc(dispFreq)}" placeholder="${esc(ui(lang, 'transitSegFreqPlaceholder'))}">` +
      `<button type="button" class="btn btn-sm te-seg-stops-toggle${hasSegStops ? ' has-stops' : ''}${openStops ? ' is-open' : ''}" data-action="te-seg-toggle-stops"${isVeh ? '' : ' hidden'}>` +
        `${iconHtml('pin')} <span>${esc(hasSegStops ? ui(lang, 'transitSegStopsSet') : ui(lang, 'transitSegStopsBtn'))}</span>` +
      '</button>' +
    '</div>' +
    `<div class="te-seg-ride-panel"${isVeh ? '' : ' hidden'}>` +
      '<div class="te-seg-ride-grid">' +
        `<input type="number" min="1" max="120" inputmode="numeric" class="text-input tabular te-seg-stop-count" value="${esc(stopCountVal)}" placeholder="${esc(ui(lang, 'segStopCountPlaceholder'))}" title="${esc(ui(lang, 'segStopCountLabel'))}">` +
        `<input type="text" class="text-input te-seg-prev-name" value="${esc(prevNameVal)}" data-other-name="${esc(prevOtherName)}" placeholder="${esc(ui(lang, 'segPrevStationPlaceholder'))}" title="${esc(ui(lang, 'segPrevStationLabel'))}">` +
        `<input type="text" class="text-input te-seg-prev-native" value="${esc(prevNativeVal)}" placeholder="${esc(ui(lang, 'segPrevStationNativePlaceholder'))}">` +
      '</div>' +
      '<div class="te-seg-color-row">' +
        `<span class="te-seg-color-lbl">${esc(ui(lang, 'segLineColorLabel'))}</span>` +
        `<div class="te-seg-color-swatches">${swatchesHtml}</div>` +
        `<input type="text" maxlength="7" class="text-input te-seg-line-color" value="${esc(lineColorVal)}" placeholder="#007AC0">` +
        `<button type="button" class="te-color-clear-btn" data-action="te-seg-pick-color" data-color="">${esc(ui(lang, 'segLineColorClear'))}</button>` +
      '</div>' +
      '<div class="te-seg-transfer-grid">' +
        '<select class="text-input te-seg-transfer-type">' +
          `<option value=""${!trTypeVal ? ' selected' : ''}>${esc(ui(lang, 'segTransferNone'))}</option>` +
          `<option value="same-platform"${trTypeVal === 'same-platform' ? ' selected' : ''}>${esc(ui(lang, 'segTransferSamePlatform'))}</option>` +
          `<option value="different-platform"${trTypeVal === 'different-platform' ? ' selected' : ''}>${esc(ui(lang, 'segTransferDiffPlatform'))}</option>` +
          `<option value="walk-transfer"${trTypeVal === 'walk-transfer' ? ' selected' : ''}>${esc(ui(lang, 'segTransferWalk'))}</option>` +
        '</select>' +
        `<input type="text" class="text-input te-seg-transfer-note" value="${esc(trNoteVal)}" placeholder="${esc(ui(lang, 'segTransferNotePlaceholder'))}">` +
      '</div>' +
    '</div>' +
    `<div class="te-seg-stops-panel"${openStops ? '' : ' hidden'}>` +
      `<div class="te-seg-stops-hint">${esc(ui(lang, 'transitSegStationHint'))}</div>` +
      '<div class="te-seg-stop-group">' +
        `<div class="te-seg-stop-label">${esc(ui(lang, 'transitSegBoardLabel'))}</div>` +
        '<div class="te-seg-stop-grid">' +
          `<input type="text" class="text-input te-seg-board-name" value="${esc(sBoardNameVal)}" data-other-name="${esc(lang === 'en' ? ((sBoard && sBoard.name) || '') : ((sBoard && sBoard.nameEn) || ''))}" placeholder="${esc(ui(lang, 'stationSearchPlaceholder'))}">` +
          `<input type="text" class="text-input te-seg-board-native" value="${esc((sBoard && sBoard.nativeName) || '')}" placeholder="${esc(ui(lang, 'stationNativePlaceholder'))}">` +
        '</div>' +
        '<div class="station-coords-row">' +
          `<input type="text" class="text-input tabular te-seg-board-coords" value="${esc(sBoardCoords)}" placeholder="${esc(ui(lang, 'stationCoordsPlaceholder'))}">` +
          `<button type="button" class="btn btn-sm" data-action="te-seg-find-station" data-which="board">${iconHtml('search')} ${esc(ui(lang, 'stationFindBtn'))}</button>` +
        '</div>' +
        `<input type="hidden" class="te-seg-board-photo-id" value="${esc((sBoard && sBoard.photoAttachmentId) || '')}">` +
        `<input type="hidden" class="te-seg-board-photo-crop" value="${esc(sBoard && sBoard.photoCrop ? JSON.stringify(sBoard.photoCrop) : '')}">` +
      '</div>' +
      '<div class="te-seg-stop-group">' +
        `<div class="te-seg-stop-label">${esc(ui(lang, 'transitSegAlightLabel'))}</div>` +
        '<div class="te-seg-stop-grid">' +
          `<input type="text" class="text-input te-seg-alight-name" value="${esc(sAlightNameVal)}" data-other-name="${esc(lang === 'en' ? ((sAlight && sAlight.name) || '') : ((sAlight && sAlight.nameEn) || ''))}" placeholder="${esc(ui(lang, 'stationSearchPlaceholder'))}">` +
          `<input type="text" class="text-input te-seg-alight-native" value="${esc((sAlight && sAlight.nativeName) || '')}" placeholder="${esc(ui(lang, 'stationNativePlaceholder'))}">` +
        '</div>' +
        '<div class="station-coords-row">' +
          `<input type="text" class="text-input tabular te-seg-alight-coords" value="${esc(sAlightCoords)}" placeholder="${esc(ui(lang, 'stationCoordsPlaceholder'))}">` +
          `<button type="button" class="btn btn-sm" data-action="te-seg-find-station" data-which="alight">${iconHtml('search')} ${esc(ui(lang, 'stationFindBtn'))}</button>` +
        '</div>' +
        `<input type="hidden" class="te-seg-alight-photo-id" value="${esc((sAlight && sAlight.photoAttachmentId) || '')}">` +
        `<input type="hidden" class="te-seg-alight-photo-crop" value="${esc(sAlight && sAlight.photoCrop ? JSON.stringify(sAlight.photoCrop) : '')}">` +
      '</div>' +
    '</div>';
  list.appendChild(row);
  if (focus) {
    const labelInput = row.querySelector('.te-seg-label');
    if (labelInput) labelInput.focus();
  }
}

function captureCurrentTransitPlanFromForm(existingPlan, lang) {
  const base = existingPlan ? deepClone(existingPlan) : normalizeTransitPlan({ mode: 'bus' }, 0);
  const modeVal = normalizeTransitMode(document.getElementById('te-mode')?.value, 'bus');
  const sMin = clockToMinutes(document.getElementById('te-start')?.value || '');
  let eMin = clockToMinutes(document.getElementById('te-end')?.value || '');
  const durRaw = Number(document.getElementById('te-duration')?.value || 0);
  const fareRaw = document.getElementById('te-fare-local')?.value?.trim() ?? '';
  const fareLocal = fareRaw !== '' && Number.isFinite(Number(fareRaw)) && Number(fareRaw) >= 0 ? Number(fareRaw) : null;
  const fareNoteInput = document.getElementById('te-fare-note')?.value?.trim() || '';
  const textInput = document.getElementById('te-text')?.value?.trim() || '';
  const extraNotesInput = document.getElementById('te-extra-notes')?.value?.trim() || '';
  const freqInput = document.getElementById('te-frequency')?.value?.trim() || '';
  const firstLastInput = document.getElementById('te-first-last')?.value?.trim() || '';
  const schedDepInput = document.getElementById('te-scheduled-dep')?.value?.trim() || '';
  const nextBusInput = document.getElementById('te-next-bus')?.value?.trim() || '';
  const planLabelEl = document.getElementById('te-plan-label');
  const planLabelInput = planLabelEl ? planLabelEl.value.trim() : null;
  const segments = collectTransitSegmentRows(lang);
  const segTotal = segments.reduce((sum, s) => sum + (s.durationMin || 0), 0);

  const effectiveDurRaw = durRaw > 0 ? durRaw : segTotal;
  if (sMin != null && (eMin == null || eMin <= sMin) && effectiveDurRaw > 0) {
    eMin = Math.min(1439, sMin + Math.round(effectiveDurRaw));
  }
  const durationMin =
    effectiveDurRaw > 0
      ? Math.round(effectiveDurRaw)
      : sMin != null && eMin != null && eMin > sMin
        ? eMin - sMin
        : null;
  const timeSlot = sMin != null && eMin != null && eMin > sMin ? `${minutesToClock(sMin)}–${minutesToClock(eMin)}` : '';

  const parseTopStation = (prefix) => {
    const nameEl = document.getElementById(`${prefix}-name`);
    const rawName = nameEl?.value?.trim() || '';
    const otherName = nameEl?.getAttribute('data-other-name')?.trim() || '';
    const nativeName = document.getElementById(`${prefix}-native`)?.value?.trim() || '';
    const type = document.getElementById(`${prefix}-type`)?.value || 'metro';
    const coordsRaw = document.getElementById(`${prefix}-coords`)?.value?.trim() || '';
    const photoAttachmentId = document.getElementById(`${prefix}-photo-id`)?.value?.trim() || '';
    const rawCrop = document.getElementById(`${prefix}-photo-crop`)?.value?.trim() || '';
    let photoCrop = null;
    if (rawCrop) {
      try {
        photoCrop = normalizePhotoCrop(JSON.parse(rawCrop));
      } catch {}
    }
    const parsed = coordsRaw ? parseLocationInput(coordsRaw) : { ok: false };
    if (!rawName && !nativeName && !parsed.ok) return null;
    const nameZh = lang === 'en' ? (otherName || rawName || nativeName) : (rawName || nativeName || otherName);
    const nameEn = lang === 'en' ? rawName : otherName;
    return normalizeStation({
      name: nameZh,
      nameEn,
      nativeName,
      type,
      lat: parsed.ok ? parsed.lat : null,
      lng: parsed.ok ? parsed.lng : null,
      photoAttachmentId,
      photoCrop
    });
  };

  let boardingStation = parseTopStation('te-board');
  let alightingStation = parseTopStation('te-alight');
  // Keep top-level stations populated as fallback from per-segment stations if top-level left blank
  const segBoards = segments.map((s) => s.boardingStation).filter(Boolean);
  const segAlights = segments.map((s) => s.alightingStation).filter(Boolean);
  if (!boardingStation && segBoards.length) boardingStation = deepClone(segBoards[0]);
  if (!alightingStation && segAlights.length) alightingStation = deepClone(segAlights[segAlights.length - 1]);

  return normalizeTransitPlan({
    ...base,
    label: planLabelInput !== null ? (planLabelInput ? updateBiText(base.label, planLabelInput, lang) : null) : base.label,
    mode: modeVal,
    text: updateBiText(base.text, textInput, lang),
    extraNotes: extraNotesInput ? updateBiText(base.extraNotes, extraNotesInput, lang) : '',
    fareLocal,
    fareNote: fareNoteInput ? updateBiText(base.fareNote, fareNoteInput, lang) : '',
    frequency: freqInput ? updateBiText(base.frequency, freqInput, lang) : null,
    firstLastService: firstLastInput,
    scheduledDepartures: schedDepInput ? updateBiText(base.scheduledDepartures, schedDepInput, lang) : '',
    nextBusBackup: nextBusInput ? updateBiText(base.nextBusBackup, nextBusInput, lang) : '',
    durationMin,
    duration:
      durationMin != null
        ? {
            'zh-Hant': formatDurationMins(durationMin, 'zh-Hant'),
            en: formatDurationMins(durationMin, 'en')
          }
        : null,
    startMin: sMin,
    endMin: eMin,
    timeSlot,
    segments,
    boardingStation,
    alightingStation
  });
}

function refreshTransitStationGImagesLink(which) {
  const trip = getActiveTrip();
  if (!trip) return;
  const lang = appState.prefs.lang;
  const prefix = which === 'alight' ? 'te-alight' : 'te-board';
  const link = document.getElementById(`${prefix}-gimages-link`);
  if (!link) return;
  const nameVal = document.getElementById(`${prefix}-name`)?.value?.trim() || '';
  const nativeVal = document.getElementById(`${prefix}-native`)?.value?.trim() || '';
  if (nameVal || nativeVal) {
    link.href = buildGoogleImagesUrl({ title: nameVal || nativeVal, nativeName: nativeVal }, trip, lang);
  }
}

function updateTransitStationPhotoPreview(which, attachmentId, crop = null) {
  const prefix = which === 'alight' ? 'te-alight' : 'te-board';
  const idEl = document.getElementById(`${prefix}-photo-id`);
  const cropEl = document.getElementById(`${prefix}-photo-crop`);
  const previewEl = document.getElementById(`${prefix}-photo-preview`);
  const clearBtn = document.getElementById(`${prefix}-photo-clear-btn`);
  if (idEl) idEl.value = attachmentId || '';
  if (cropEl) cropEl.value = crop ? JSON.stringify(crop) : '';
  const url = attachmentId ? ensureMediaUrlSync(attachmentId) : '';
  if (previewEl) {
    if (url) {
      previewEl.innerHTML = `<img src="${esc(url)}" alt="">`;
    } else {
      previewEl.innerHTML = `<span class="te-station-photo-empty">${iconHtml('image')}</span>`;
    }
  }
  if (clearBtn) clearBtn.hidden = !attachmentId;
}

function ensureMediaUrlSync(attachmentId) {
  // Fast lookup via rendered cache or freshly saved URL
  const cached = mediaUrlCacheLookup(attachmentId);
  return cached || '';
}

function applyTransitAiDataToForm(data, trip, lang) {
  if (!data || typeof data !== 'object') return;
  const mode = normalizeTransitMode(data.mode, 'bus');
  const modeHidden = document.getElementById('te-mode');
  if (modeHidden) modeHidden.value = mode;
  document.querySelectorAll('.mode-picker-btn').forEach((btn) => {
    if (!btn.classList.contains('eti-mode-btn')) {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    }
  });

  if (typeof data.durationMin === 'number' && data.durationMin > 0) {
    const durEl = document.getElementById('te-duration');
    if (durEl) durEl.value = String(data.durationMin);
    syncClockDurationFields('te-start', 'te-end', 'te-duration', 'duration');
  }

  const fareEl = document.getElementById('te-fare-local');
  if (fareEl && data.fareLocal != null) {
    fareEl.value = String(data.fareLocal);
    const prev = document.getElementById('te-fare-home-preview');
    if (prev) prev.textContent = formatFareHomePreview(trip, data.fareLocal);
  }
  const fareNoteEl = document.getElementById('te-fare-note');
  const fareNoteDisp = data.fareNoteBi ? bi(data.fareNoteBi, lang) : data.fareNote;
  if (fareNoteEl && fareNoteDisp != null) {
    fareNoteEl.value = fareNoteDisp;
  }

  const textEl = document.getElementById('te-text');
  const summaryDisp = data.summaryBi ? bi(data.summaryBi, lang) : data.summary;
  if (textEl && summaryDisp) {
    textEl.value = summaryDisp;
    textEl.removeAttribute('data-autofilled');
  }
  const extraEl = document.getElementById('te-extra-notes');
  const extraDisp = data.extraNotesBi ? bi(data.extraNotesBi, lang) : data.extraNotes;
  if (extraEl && extraDisp != null) {
    extraEl.value = extraDisp;
  }
  const freqEl = document.getElementById('te-frequency');
  const freqDisp = data.frequencyBi ? bi(data.frequencyBi, lang) : data.frequency;
  if (freqEl && freqDisp != null) {
    freqEl.value = freqDisp;
  }
  const flEl = document.getElementById('te-first-last');
  if (flEl && data.firstLastService != null) {
    flEl.value = data.firstLastService;
  }
  const schedDepEl = document.getElementById('te-scheduled-dep');
  const schedDepDisp = data.scheduledDeparturesBi ? bi(data.scheduledDeparturesBi, lang) : data.scheduledDepartures;
  if (schedDepEl && schedDepDisp != null) {
    schedDepEl.value = schedDepDisp;
  }
  const nextBusEl = document.getElementById('te-next-bus');
  const nextBusDisp = data.nextBusBackupBi ? bi(data.nextBusBackupBi, lang) : data.nextBusBackup;
  if (nextBusEl && nextBusDisp != null) {
    nextBusEl.value = nextBusDisp;
  }

  const fillStation = (prefix, which, st) => {
    if (!st) return;
    const typeEl = document.getElementById(`${prefix}-type`);
    const nameEl = document.getElementById(`${prefix}-name`);
    const nativeEl = document.getElementById(`${prefix}-native`);
    const coordsEl = document.getElementById(`${prefix}-coords`);
    if (typeEl && ['metro', 'train', 'bus'].includes(st.type)) typeEl.value = st.type;
    if (nameEl) {
      const dispName = lang === 'en' ? (st.nameEn || st.name) : (st.name || st.nameEn);
      const otherName = lang === 'en' ? (st.name || '') : (st.nameEn || '');
      if (dispName) nameEl.value = dispName;
      nameEl.setAttribute('data-other-name', otherName);
    }
    if (nativeEl && st.nativeName) nativeEl.value = st.nativeName;
    if (coordsEl && isValidLatLng(st.lat, st.lng)) {
      coordsEl.value = `${st.lat.toFixed(6)}, ${st.lng.toFixed(6)}`;
    }
    refreshTransitStationGImagesLink(which);
  };
  fillStation('te-board', 'board', data.boardingStation);
  fillStation('te-alight', 'alight', data.alightingStation);

  // Safeguard #4 & #5: Immediately render all multi-leg transfer steps visibly in the Transit Editor
  // with bilingual labels and expanded per-segment boarding/alighting stops when populated
  const segList = document.getElementById('te-segments-list');
  if (segList && Array.isArray(data.segments)) {
    segList.innerHTML = '';
    data.segments.forEach((seg) => {
      const hasStops = Boolean(seg && (seg.boardingStation || seg.alightingStation));
      appendTransitSegmentRow(seg, { focus: false, expandStops: hasStops });
    });
    if (data.segments.length > 0) {
      recalcTransitSegmentsTotal();
      if (typeof data.durationMin === 'number' && data.durationMin > 0) {
        const durEl = document.getElementById('te-duration');
        if (durEl) durEl.value = String(data.durationMin);
        syncClockDurationFields('te-start', 'te-end', 'te-duration', 'duration');
      }
    } else {
      const totalEl = document.getElementById('te-segments-total');
      if (totalEl) totalEl.hidden = true;
    }
  }

  // Safeguard #5: Sync full bilingual AI payload strictly into the CURRENTLY SELECTED plan tab
  // without touching any other saved plans in plansDraft
  const p = appState.modal && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
  if (p && Array.isArray(p.plansDraft) && p.plansDraft.length) {
    const idx = Math.max(0, Math.min(p.plansDraft.length - 1, Number(p.editPlanIndex || 0)));
    const cur = p.plansDraft[idx] || normalizeTransitPlan({ mode }, idx);
    const updated = captureCurrentTransitPlanFromForm(cur, lang);
    if (data.summaryBi) updated.text = { ...data.summaryBi };
    if (data.extraNotesBi) updated.extraNotes = { ...data.extraNotesBi };
    if (data.fareNoteBi) updated.fareNote = { ...data.fareNoteBi };
    if (data.frequencyBi) updated.frequency = { ...data.frequencyBi };
    if (data.scheduledDeparturesBi) updated.scheduledDepartures = { ...data.scheduledDeparturesBi };
    if (data.nextBusBackupBi) updated.nextBusBackup = { ...data.nextBusBackupBi };
    p.plansDraft[idx] = updated;
  }

  updateShiftPreview('te');
}

function recalcTransitSegmentsTotal() {
  const list = document.getElementById('te-segments-list');
  const totalEl = document.getElementById('te-segments-total');
  const durEl = document.getElementById('te-duration');
  if (!list) return;
  let sum = 0;
  list.querySelectorAll('.te-seg-min').forEach((inp) => {
    const v = Number(inp.value || 0);
    if (Number.isFinite(v) && v > 0) sum += Math.round(v);
  });
  const lang = appState.prefs.lang;
  if (totalEl) {
    if (sum > 0) {
      totalEl.hidden = false;
      totalEl.textContent = `${ui(lang, 'transitTotalStepsLabel')}: ${sum} ${lang === 'zh-Hant' ? '分鐘' : 'min'}`;
    } else {
      totalEl.hidden = true;
    }
  }
  if (durEl && sum > 0) {
    durEl.value = String(sum);
    syncClockDurationFields('te-start', 'te-end', 'te-duration', 'duration');
  }
  updateShiftPreview('te');
}

function updateShiftPreview(prefix) {
  const lang = appState.prefs.lang;
  const box = document.getElementById(`${prefix}-shift-box`);
  const lbl = document.getElementById(`${prefix}-shift-label`);
  const warn = document.getElementById(`${prefix}-shift-fixed-warn`);
  if (!box || !lbl) return;

  let deltaMin = 0;
  if (prefix === 'ae') {
    const origRaw = box.getAttribute('data-orig-end');
    const origEnd = origRaw !== '' && origRaw != null ? Number(origRaw) : null;
    const curEnd = clockToMinutes(document.getElementById('ae-end')?.value || '');
    if (origEnd != null && Number.isFinite(origEnd) && curEnd != null) {
      deltaMin = curEnd - origEnd;
    }
  } else {
    const origDur = Number(box.getAttribute('data-orig-dur') || 0);
    const curDur = Number(document.getElementById('te-duration')?.value || 0);
    if (Number.isFinite(origDur) && Number.isFinite(curDur) && curDur > 0) {
      deltaMin = Math.round(curDur - origDur);
    }
  }

  const fixedNames = box.getAttribute('data-fixed-names') || '';
  if (deltaMin !== 0) {
    const sign = deltaMin > 0 ? '+' : '';
    const deltaStr = `${sign}${deltaMin}${lang === 'zh-Hant' ? ' 分鐘' : 'm'}`;
    lbl.textContent = ui(lang, 'shiftFollowingToggle', { delta: deltaStr });
    if (warn) {
      if (fixedNames) {
        warn.hidden = false;
        warn.textContent = ui(lang, 'shiftFollowingFixedWarn', { names: fixedNames });
      } else {
        warn.hidden = true;
      }
    }
  } else {
    lbl.textContent = ui(lang, 'shiftFollowingZeroHint');
    if (warn) warn.hidden = true;
  }
}

function resolveTransitEndpointForDay(trip, day, epId) {
  if (!trip || !day || !epId) return null;
  const allDays = trip.days || [];
  const dayIdx = allDays.findIndex((d) => d.id === day.id);
  if (epId === START_ANCHOR_ID) {
    return resolveDayAnchor(trip, day, Math.max(0, dayIdx), allDays.length, 'start');
  }
  if (epId === END_ANCHOR_ID) {
    return resolveDayAnchor(trip, day, Math.max(0, dayIdx), allDays.length, 'end');
  }
  return (day.stops || []).find((s) => s.id === epId) || null;
}

function findStopByLocation(trip, containerId, stopId) {
  if (!trip || !stopId) return null;
  if (containerId === 'unassigned') {
    return (trip.unassignedPlaces || []).find((s) => s.id === stopId) || null;
  }
  const day = (trip.days || []).find((d) => d.id === containerId);
  return day ? (day.stops || []).find((s) => s.id === stopId) || null : null;
}

function findOrEnsureTransit(trip, dayId, fromId, toId) {
  const day = (trip.days || []).find((d) => d.id === dayId);
  if (!day) return null;
  if (!Array.isArray(day.transitConnectors)) day.transitConnectors = [];
  let tc = day.transitConnectors.find((x) => x.fromId === fromId && x.toId === toId);
  if (!tc) {
    tc = normalizeTransit({ fromId, toId, mode: 'bus' });
    day.transitConnectors.push(tc);
  }
  return tc;
}

function collectEditorLinkRows() {
  const list = document.getElementById('ae-links-list');
  if (!list) return [];
  const rows = [];
  list.querySelectorAll('.ae-link-row').forEach((row) => {
    const label = row.querySelector('.ae-link-label')?.value?.trim() || '';
    const rawUrl = row.querySelector('.ae-link-url')?.value?.trim() || '';
    if (!rawUrl) return;
    const norm = normalizeWebsiteLink({ label, url: rawUrl });
    if (norm) rows.push(norm);
  });
  return rows;
}

function appendEditorLinkRow(label = '', url = '') {
  const list = document.getElementById('ae-links-list');
  if (!list) return;
  const lang = appState.prefs.lang;
  const row = document.createElement('div');
  row.className = 'ae-link-row';
  row.innerHTML =
    `<input type="text" class="text-input ae-link-label" value="${esc(label)}" placeholder="${esc(ui(lang, 'linkLabelPlaceholder'))}">` +
    `<input type="text" class="text-input ae-link-url" value="${esc(url)}" placeholder="${esc(ui(lang, 'linkUrlPlaceholder'))}">` +
    `<button type="button" class="btn-icon-sq ae-link-remove" data-action="ae-remove-link-row" aria-label="Remove">&times;</button>`;
  list.appendChild(row);
  const firstInput = row.querySelector('.ae-link-label');
  if (firstInput) firstInput.focus();
}

function captureActivityEditorDraftIfOpen() {
  if (!appState.modal.open || appState.modal.type !== 'activity-editor') return;
  const titleEl = document.getElementById('ae-title');
  if (!titleEl) return;
  const rawLat = document.getElementById('ae-lat')?.value;
  const rawLng = document.getElementById('ae-lng')?.value;
  const latNum = rawLat !== '' && rawLat != null ? Number(rawLat) : null;
  const lngNum = rawLng !== '' && rawLng != null ? Number(rawLng) : null;
  const validExisting = isValidLatLng(latNum, lngNum);
  appState.pendingActivityDraft = {
    title: titleEl.value || '',
    subtitle: document.getElementById('ae-subtitle')?.value || '',
    category: document.getElementById('ae-category')?.value || 'activity',
    containerId: document.getElementById('ae-container')?.value || 'unassigned',
    kind: document.getElementById('ae-kind')?.value || 'core',
    startClock: document.getElementById('ae-start')?.value || '',
    endClock: document.getElementById('ae-end')?.value || '',
    durVal: document.getElementById('ae-duration')?.value || '',
    nativeName: document.getElementById('ae-native-name')?.value || '',
    nativeAddress: document.getElementById('ae-native-addr')?.value || '',
    hours: document.getElementById('ae-hours')?.value || '',
    costNote: document.getElementById('ae-cost-note')?.value || '',
    feeType: document.getElementById('ae-fee-type')?.value || 'paid',
    bookable: document.getElementById('ae-bookable')?.value || 'no',
    bookingStatus: document.getElementById('ae-booking-status')?.value || 'none',
    paymentMethod: document.getElementById('ae-payment-method')?.value || 'any',
    bookingWhen: document.getElementById('ae-booking-when')?.value || '',
    bookingRef: document.getElementById('ae-booking-ref')?.value || '',
    links: collectEditorLinkRows(),
    notes: document.getElementById('ae-notes')?.value || '',
    userNotes: document.getElementById('ae-user-notes')?.value || '',
    lat: validExisting ? latNum : null,
    lng: validExisting ? lngNum : null
  };
}

async function addStopPhotosFromBlobs(containerId, stopId, blobs) {
  captureActivityEditorDraftIfOpen();
  const trip = getActiveTrip();
  if (!trip || !blobs || !blobs.length) return;
  const lang = appState.prefs.lang;
  const saved = [];
  for (const b of blobs) {
    try {
      const meta = await saveImageAttachment(trip.id, b, { kind: 'photo', name: b.name || '' });
      saved.push(meta);
    } catch (err) {
      console.error('[Travel Studio v3] Photo save failed:', err);
    }
  }
  if (!saved.length) {
    showToast(ui(lang, 'saveFailedToast'));
    return;
  }
  await mutateActiveTrip((t) => {
    const stop = containerId === 'hotel-base' ? t.hotel : findStopByLocation(t, containerId, stopId);
    if (!stop) return;
    if (!Array.isArray(stop.photos)) stop.photos = [];
    const hadCover = stop.photos.some((p) => p && p.isCover);
    saved.forEach((m, idx) => {
      stop.photos.push({
        id: m.id,
        attachmentId: m.attachmentId,
        caption: '',
        isCover: !hadCover && idx === 0
      });
    });
  });
  showToast(ui(lang, 'photoAddedToast'));
}

async function addStopQrsFromBlobs(containerId, stopId, blobs) {
  captureActivityEditorDraftIfOpen();
  const trip = getActiveTrip();
  if (!trip || !blobs || !blobs.length) return;
  const lang = appState.prefs.lang;
  const saved = [];
  for (const b of blobs) {
    try {
      const meta = await saveImageAttachment(trip.id, b, { kind: 'qr', name: b.name || '' });
      saved.push(meta);
    } catch (err) {
      console.error('[Travel Studio v3] QR save failed:', err);
    }
  }
  if (!saved.length) {
    showToast(ui(lang, 'saveFailedToast'));
    return;
  }
  await mutateActiveTrip((t) => {
    const stop = findStopByLocation(t, containerId, stopId);
    if (!stop) return;
    if (!Array.isArray(stop.qrCodes)) stop.qrCodes = [];
    saved.forEach((m) => {
      const num = stop.qrCodes.length + 1;
      stop.qrCodes.push({
        id: m.id,
        attachmentId: m.attachmentId,
        label: `QR #${num}`,
        rawText: ''
      });
    });
  });
  showToast(ui(lang, 'qrAddedToast'));
}

async function addStopPdfsFromFiles(containerId, stopId, files) {
  captureActivityEditorDraftIfOpen();
  const trip = getActiveTrip();
  if (!trip || !files || !files.length) return;
  const lang = appState.prefs.lang;
  const saved = [];
  for (const f of files) {
    try {
      const meta = await savePdfAttachment(trip.id, f);
      saved.push(meta);
    } catch (err) {
      console.error('[Travel Studio v3] PDF save failed:', err);
    }
  }
  if (!saved.length) {
    showToast(ui(lang, 'saveFailedToast'));
    return;
  }
  await mutateActiveTrip((t) => {
    const stop = findStopByLocation(t, containerId, stopId);
    if (!stop) return;
    if (!Array.isArray(stop.attachments)) stop.attachments = [];
    saved.forEach((m) => {
      stop.attachments.push({
        id: m.id,
        attachmentId: m.attachmentId,
        name: m.name,
        mimeType: m.mimeType,
        size: m.size,
        addedAt: m.addedAt
      });
    });
  });
  showToast(ui(lang, 'pdfAddedToast', { name: saved[0].name }));
}

async function addTransitImagesFromBlobs(dayId, fromId, toId, blobs) {
  const trip = getActiveTrip();
  if (!trip || !blobs || !blobs.length) return;
  const lang = appState.prefs.lang;
  const saved = [];
  for (const b of blobs) {
    try {
      const meta = await saveImageAttachment(trip.id, b, { kind: 'route', name: b.name || '' });
      saved.push(meta);
    } catch (err) {
      console.error('[Travel Studio v3] Transit route image save failed:', err);
    }
  }
  if (!saved.length) {
    showToast(ui(lang, 'saveFailedToast'));
    return;
  }
  await mutateActiveTrip((t) => {
    const tc = findOrEnsureTransit(t, dayId, fromId, toId);
    if (!tc) return;
    const p = appState.modal && appState.modal.open && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
    const editingDifferentPlan = Boolean(
      p && p.dayId === dayId && p.fromId === fromId && p.toId === toId &&
      Array.isArray(p.plansDraft) && p.plansDraft.length > 0
    );
    const itemsToAdd = saved.map((m) => ({
      id: m.id,
      attachmentId: m.attachmentId,
      caption: ''
    }));
    if (editingDifferentPlan) {
      const idx = Math.max(0, Math.min(p.plansDraft.length - 1, Number(p.editPlanIndex || 0)));
      if (!Array.isArray(p.plansDraft[idx].routeImages)) p.plansDraft[idx].routeImages = [];
      p.plansDraft[idx].routeImages.push(...itemsToAdd.map((x) => ({ ...x })));
    }
    if (!Array.isArray(tc.routeImages)) tc.routeImages = [];
    tc.routeImages.push(...itemsToAdd);
    syncTransitTopToActivePlan(tc);
  });
  showToast(ui(lang, 'routeImgAddedToast'));
}

async function addTransitPdfsFromFiles(dayId, fromId, toId, files) {
  const trip = getActiveTrip();
  if (!trip || !files || !files.length) return;
  const lang = appState.prefs.lang;
  const saved = [];
  for (const f of files) {
    try {
      const meta = await savePdfAttachment(trip.id, f);
      saved.push(meta);
    } catch (err) {
      console.error('[Travel Studio v3] Transit PDF save failed:', err);
    }
  }
  if (!saved.length) {
    showToast(ui(lang, 'saveFailedToast'));
    return;
  }
  await mutateActiveTrip((t) => {
    const tc = findOrEnsureTransit(t, dayId, fromId, toId);
    if (!tc) return;
    const p = appState.modal && appState.modal.open && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
    const editingPlan = Boolean(
      p && p.dayId === dayId && p.fromId === fromId && p.toId === toId &&
      Array.isArray(p.plansDraft) && p.plansDraft.length > 0
    );
    const pdfsToAdd = saved.map((m) => ({
      id: m.id,
      attachmentId: m.attachmentId,
      name: m.name,
      mimeType: m.mimeType,
      size: m.size,
      addedAt: m.addedAt
    }));
    if (editingPlan) {
      const idx = Math.max(0, Math.min(p.plansDraft.length - 1, Number(p.editPlanIndex || 0)));
      if (!Array.isArray(p.plansDraft[idx].attachments)) p.plansDraft[idx].attachments = [];
      p.plansDraft[idx].attachments.push(...pdfsToAdd.map((x) => ({ ...x })));
    }
    if (!Array.isArray(tc.attachments)) tc.attachments = [];
    tc.attachments.push(...pdfsToAdd);
    syncTransitTopToActivePlan(tc);
  });
  showToast(ui(lang, 'transitPdfAddedToast', { name: saved[0].name }));
}

function resolveStationObjOnTransit(tc, role, segIdx = null) {
  if (!tc) return null;
  const field = role === 'alighting' ? 'alightingStation' : 'boardingStation';
  if (segIdx != null && Number.isFinite(Number(segIdx)) && Number(segIdx) >= 0) {
    const seg = Array.isArray(tc.segments) ? tc.segments[Number(segIdx)] : null;
    return seg ? seg[field] : null;
  }
  return tc[field] || null;
}

async function setStationPhotoFromBlob(dayId, fromId, toId, role, blob, segIdx = null) {
  const trip = getActiveTrip();
  if (!trip || !blob) return;
  const lang = appState.prefs.lang;
  let meta = null;
  try {
    meta = await saveImageAttachment(trip.id, blob, { kind: 'photo', name: blob.name || '' });
  } catch (err) {
    console.error('[Travel Studio v3] Station photo save failed:', err);
  }
  if (!meta) {
    showToast(ui(lang, 'saveFailedToast'));
    return;
  }
  await mutateActiveTrip((t) => {
    const tc = findOrEnsureTransit(t, dayId, fromId, toId);
    if (!tc) return;
    const stObj = resolveStationObjOnTransit(tc, role, segIdx);
    if (!stObj) return;
    stObj.photoAttachmentId = meta.attachmentId;
    syncTransitTopToActivePlan(tc);
  });
  showToast(ui(lang, 'stationPhotoAddedToast'));
}

async function openMediaOverlay({ type, title, items, index = 0 }) {
  if (!items || !items.length) return;
  for (const it of items) {
    if (it && it.attachmentId) {
      await ensureMediaUrl(it.attachmentId).catch(() => {});
    }
  }
  appState.overlay = {
    open: true,
    type,
    title: title || '',
    items,
    index: Math.max(0, Math.min(items.length - 1, index)),
    zoom: 1
  };
  renderMediaOverlay();
}

async function triggerBrowserPrint() {
  const trip = getActiveTrip();
  if (!trip) return;
  lastPrintCoverMap = await hydrateCoverPhotoDataUrls(trip).catch(() => ({}));
  renderPrintDocument(trip, appState.prefs.lang, lastPrintCoverMap);
  const root = document.getElementById('print-root');
  const imgs = root ? Array.from(root.querySelectorAll('img')) : [];
  if (imgs.length) {
    await Promise.race([
      Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((res) => {
                img.onload = res;
                img.onerror = res;
              })
        )
      ),
      new Promise((res) => setTimeout(res, 1500))
    ]);
  }
  if (
    typeof window !== 'undefined' &&
    window.__TravelStudioNative &&
    typeof window.__TravelStudioNative.printCurrentGuide === 'function'
  ) {
    try {
      await window.__TravelStudioNative.printCurrentGuide({
        title: bi(trip.title || trip.shortTitle, appState.prefs.lang) || 'Travel Studio Guide',
        html: root ? root.innerHTML : ''
      });
    } finally {
      clearPrintDom();
    }
    return;
  }
  window.print();
}

// ============================================================================
// Core Render Cycle
// ============================================================================
function renderApp() {
  const shell = document.getElementById('app-shell');
  const main = document.getElementById('main-slot');
  if (!shell || !main) return;

  const isMapView = appState.view === 'trip' && appState.activeTab === 'map';
  shell.classList.toggle('is-shelf', appState.view === 'shelf');
  shell.classList.toggle('is-map-view', isMapView);
  main.classList.toggle('is-map-view', isMapView);
  renderHeader();
  renderIosSafariInstallBanner(isMapView);

  if (appState.view === 'shelf') {
    destroyMapInstance();
    main.innerHTML = renderShelf();
    renderBottomNav(null);
    renderSheet(null);
    renderModal();
    renderMediaOverlay();
    return;
  }

  const trip = getActiveTrip();
  if (!trip) {
    destroyMapInstance();
    appState.view = 'shelf';
    renderApp();
    return;
  }

  if (isMapView) {
    if (!main.querySelector('#map-screen-root')) {
      main.innerHTML = renderMapShellHtml();
    }
    try {
      mountOrUpdateMap(trip);
    } catch (err) {
      console.error('[Travel Studio v3] Map render error:', err);
      appState.activeTab = 'overview';
      main.innerHTML = renderOverview(trip);
    }
  } else {
    destroyMapInstance();
    try {
      if (appState.activeTab === 'overview') {
        main.innerHTML = renderOverview(trip);
      } else if (appState.activeTab === 'directory') {
        main.innerHTML = renderDirectory(trip);
      } else {
        const day = (trip.days || []).find((d) => d.id === appState.activeTab) || (trip.days && trip.days[0]);
        if (day) {
          appState.activeTab = day.id;
          main.innerHTML = renderDayTimeline(trip, day);
        } else {
          appState.activeTab = 'overview';
          main.innerHTML = renderOverview(trip);
        }
      }
    } catch (err) {
      console.error('[Travel Studio v3] View render error, falling back to overview:', err);
      appState.activeTab = 'overview';
      try {
        main.innerHTML = renderOverview(trip);
      } catch (err2) {
        console.error('[Travel Studio v3] Overview fallback error:', err2);
        main.innerHTML = `<section class="card" style="text-align:center;color:var(--status-danger)">${esc(ui(appState.prefs.lang, 'tripOpenErrorToast'))}</section>`;
      }
    }
  }

  renderBottomNav(trip);
  renderSheet(trip);
  renderModal();
  renderMediaOverlay();

  if (appState.sheet.open && appState.sheet.tab === 'settings' && appState.sheet.focusCalc) {
    appState.sheet.focusCalc = false;
    setTimeout(() => {
      const calcEl = document.getElementById('settings-calc-card');
      if (calcEl) calcEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  if (appState.reorderMode && !isMapView && appState.activeTab !== 'overview' && appState.activeTab !== 'directory') {
    bindReorderDragHandles();
  }
}

// ============================================================================
// Navigation & Hardware Back-Button Support (Self-Healing Trip Open)
// ============================================================================
async function openTripById(tripId, { pushHistory = true, tab = 'overview' } = {}) {
  const gen = ++openTripGeneration;
  const trip = await ensureNormalizedTripById(tripId);
  if (gen !== openTripGeneration) return;
  if (!trip) {
    showToast(ui(appState.prefs.lang, 'tripOpenErrorToast'));
    return;
  }

  const prevTripId = appState.activeTripId;
  destroyMapInstance();
  clearPrintDom();
  if (prevTripId && String(prevTripId) !== String(trip.id)) {
    revokeTripMediaUrls();
  }

  // Validate requested tab against existing days so stale / deleted day tabs self-heal cleanly
  const validDayIds = new Set((trip.days || []).map((d) => d.id));
  const safeTab =
    tab === 'overview' || tab === 'directory' || tab === 'map' || validDayIds.has(tab)
      ? tab
      : 'overview';

  appState.activeTripId = trip.id;
  appState.view = 'trip';
  appState.activeTab = safeTab;
  appState.lastItineraryTab = safeTab === 'map' ? 'overview' : safeTab;
  appState.highlightStopId = null;
  appState.highlightTransitKey = null;
  appState.dirCategory = 'all';
  appState.phraseCat = 'all';
  appState.reorderMode = false;
  appState.expandedStops = {};
  appState.expandedCollapsedStops = {};
  appState.expandedOptionalStops = {};
  appState.expandedDirItems = {};
  appState.expandedFallbacks = {};
  appState.expandedTransitPlans = {};
  lastPrintCoverMap = {};
  appState.saveState = { status: 'idle', lastSavedAt: trip.updatedAt || null };
  appState.map = {
    scope: 'destination',
    filterDay: 'all',
    selectedPinKey: null,
    selectedStationKey: null,
    stepMode: false,
    stepIndex: 0,
    stepSubIndex: null,
    gps: {
      status: 'idle',
      lat: null,
      lng: null,
      accuracy: null,
      following: false,
      error: ''
    },
    viewMode: 'auto',
    offline: false,
    dropPinMode: false,
    dropPinCoords: null,
    dropPinReturnModal: null
  };
  appState.pendingActivityDraft = null;
  appState.sheet.open = false;
  appState.modal = { open: false, type: null, payload: null };
  appState.overlay = { open: false, type: null, title: '', items: [], index: 0, zoom: 1 };
  clearHistory();

  if (pushHistory) {
    try {
      window.history.pushState({ view: 'trip', tripId: trip.id }, '', `#trip/${encodeURIComponent(trip.id)}`);
    } catch {}
  } else {
    try {
      window.history.replaceState({ view: 'trip', tripId: trip.id }, '', `#trip/${encodeURIComponent(trip.id)}`);
    } catch {}
  }

  renderApp();
  scrollTopInstant();

  // Safari/WebKit-safe media hydration: loads ONLY actively referenced image attachments
  // sequentially (skipping PDFs, orphans, and eager base64 print data URLs).
  hydrateTripMedia(trip, {
    isCancelled: () => gen !== openTripGeneration || String(appState.activeTripId) !== String(trip.id)
  })
    .then((count) => {
      if (gen !== openTripGeneration || String(appState.activeTripId) !== String(trip.id)) return;
      if (count > 0) renderApp();
    })
    .catch(() => {});
}

function exitToShelfNow({ fromPopstate = false } = {}) {
  destroyMapInstance();
  clearPrintDom();
  revokeTripMediaUrls();
  appState.view = 'shelf';
  appState.activeTripId = null;
  appState.reorderMode = false;
  appState.pendingActivityDraft = null;
  appState.sheet.open = false;
  appState.modal = { open: false, type: null, payload: null };
  clearHistory();

  if (!fromPopstate) {
    try {
      window.history.replaceState({ view: 'shelf' }, '', '#shelf');
    } catch {}
  }

  renderApp();
  scrollTopInstant();
}

function requestBackToShelf({ fromPopstate = false } = {}) {
  const trip = getActiveTrip();
  if (trip && trip.dirtySinceExport) {
    if (fromPopstate) {
      // Keep user in trip history state while confirmation modal is open
      try {
        window.history.pushState({ view: 'trip', tripId: trip.id }, '', `#trip/${encodeURIComponent(trip.id)}`);
      } catch {}
    }
    appState.modal = { open: true, type: 'unsaved-leave', payload: null };
    renderModal();
    return;
  }
  exitToShelfNow({ fromPopstate });
}

// Intercept hardware / browser back button cleanly
window.addEventListener('popstate', () => {
  if (appState.overlay && appState.overlay.open) {
    appState.overlay = { open: false, type: null, title: '', items: [], index: 0, zoom: 1 };
    const trip = getActiveTrip();
    if (trip) {
      try {
        window.history.pushState({ view: 'trip', tripId: trip.id }, '', `#trip/${encodeURIComponent(trip.id)}`);
      } catch {}
    }
    renderMediaOverlay();
    return;
  }
  if (appState.modal.open) {
    appState.modal = { open: false, type: null, payload: null };
    const trip = getActiveTrip();
    if (trip) {
      try {
        window.history.pushState({ view: 'trip', tripId: trip.id }, '', `#trip/${encodeURIComponent(trip.id)}`);
      } catch {}
    }
    renderModal();
    return;
  }
  if (appState.sheet.open) {
    appState.sheet.open = false;
    const trip = getActiveTrip();
    if (trip) {
      try {
        window.history.pushState({ view: 'trip', tripId: trip.id }, '', `#trip/${encodeURIComponent(trip.id)}`);
      } catch {}
    }
    renderApp();
    return;
  }
  if (appState.view === 'trip') {
    requestBackToShelf({ fromPopstate: true });
  }
});

// Standard browser unload guard fallback when unsaved-export edits exist
window.addEventListener('beforeunload', (ev) => {
  const trip = getActiveTrip();
  if (appState.view === 'trip' && trip && trip.dirtySinceExport) {
    ev.preventDefault();
    ev.returnValue = '';
  }
});

// ============================================================================
// Itinerary Mutations (All Auto-Save to IndexedDB + Push Undo Snapshot)
// ============================================================================
let placeSearchDebounceTimer = null;
let lastSearchCandidates = [];
let stationSearchDebounceTimer = null;
const stationSuggestCandidates = { board: [], alight: [] };

function resetPlaceSearchUi() {
  clearTimeout(placeSearchDebounceTimer);
  abortPendingPlaceSearch();
  lastSearchCandidates = [];
  clearTimeout(stationSearchDebounceTimer);
  abortPendingStationSearch();
  stationSuggestCandidates.board = [];
  stationSuggestCandidates.alight = [];
}

function formatStationDist(meters) {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return '';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function renderStationSuggestDropdown(which, state) {
  const dd = document.getElementById(which === 'alight' ? 'te-alight-suggest' : 'te-board-suggest');
  if (!dd) return;
  const lang = appState.prefs.lang;

  if (state.hidden) {
    dd.hidden = true;
    dd.innerHTML = '';
    return;
  }
  dd.hidden = false;

  if (state.loading) {
    dd.innerHTML = `<div class="place-search-empty">${esc(state.loadingText || ui(lang, 'placeSearchLoading'))}</div>`;
    return;
  }
  if (state.error === 'OFFLINE') {
    dd.innerHTML = `<div class="place-search-empty">${esc(ui(lang, 'stationNearestOffline'))}</div>`;
    return;
  }
  if (state.error) {
    dd.innerHTML = `<div class="place-search-empty">${esc(ui(lang, 'stationNearestNone'))}</div>`;
    return;
  }
  if (!state.results || !state.results.length) {
    dd.innerHTML = `<div class="place-search-empty">${esc(ui(lang, 'stationNearestNone'))}</div>`;
    return;
  }

  stationSuggestCandidates[which] = state.results;
  dd.innerHTML =
    state.results
      .map((st, idx) => {
        const em = st.type === 'bus' ? '🚌' : (st.type === 'train' ? '🚆' : '🚇');
        const dist = formatStationDist(st.distanceM);
        return (
          `<button type="button" class="station-suggest-item" data-action="pick-station-suggest" data-which="${esc(which)}" data-idx="${idx}">` +
            '<span class="station-suggest-left">' +
              `<span class="station-suggest-emoji">${em}</span>` +
              '<span class="station-suggest-text">' +
                `<span class="station-suggest-name">${esc(st.displayLabel || st.name)}</span>` +
                (st.subtitle ? `<span class="station-suggest-sub">${esc(st.subtitle)}</span>` : '') +
              '</span>' +
            '</span>' +
            (dist ? `<span class="station-dist-badge tabular">${esc(dist)}</span>` : '') +
          '</button>'
        );
      })
      .join('') +
    (state.fallbackNote
      ? `<div class="place-search-empty" style="font-size:11px;border-top:1px solid var(--border-subtle)">${esc(state.fallbackNote)}</div>`
      : '');
}

function getTransitModalEndpointCoords(which) {
  const trip = getActiveTrip();
  const p = appState.modal && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
  if (!trip || !p) return null;
  const day = (trip.days || []).find((d) => d.id === p.dayId);
  const ep = resolveTransitEndpointForDay(trip, day, which === 'alight' ? p.toId : p.fromId);
  if (ep && isValidLatLng(ep.lat, ep.lng)) {
    return { lat: ep.lat, lng: ep.lng };
  }
  return null;
}

function scheduleStationSearch(which, query) {
  clearTimeout(stationSearchDebounceTimer);
  const q = String(query || '').trim();
  if (q.length < 2) {
    abortPendingStationSearch();
    stationSuggestCandidates[which] = [];
    renderStationSuggestDropdown(which, { hidden: true });
    return;
  }

  renderStationSuggestDropdown(which, { loading: true });
  stationSearchDebounceTimer = setTimeout(async () => {
    const trip = getActiveTrip();
    if (!trip) return;
    const biasCoords = getTransitModalEndpointCoords(which);
    try {
      const res = await searchStations(q, trip, { biasCoords, lang: appState.prefs.lang, limit: 6 });
      if (res.aborted) return;
      renderStationSuggestDropdown(which, { results: res.results });
    } catch (err) {
      if (err && err.message === 'OFFLINE') {
        renderStationSuggestDropdown(which, { error: 'OFFLINE' });
      } else {
        renderStationSuggestDropdown(which, { error: 'FAILED' });
      }
    }
  }, 450);
}

function updateEditorPinDisplay(lat, lng, lang) {
  const latInput = document.getElementById('ae-lat');
  const lngInput = document.getElementById('ae-lng');
  const pill = document.getElementById('ae-pin-pill');
  const clearBtn = document.getElementById('ae-clear-pin-btn');
  const pinned = isValidLatLng(lat, lng);

  if (latInput) latInput.value = pinned ? String(Number(lat).toFixed(6)) : '';
  if (lngInput) lngInput.value = pinned ? String(Number(lng).toFixed(6)) : '';
  if (pill) {
    pill.className = `pill ${pinned ? 'pill-success' : 'pill-warning'} tabular`;
    pill.innerHTML = `${iconHtml('pin')} ${esc(
      pinned ? `${ui(lang, 'locationPinned')} · ${formatCoordsShort(lat, lng)}` : ui(lang, 'locationUnpinned')
    )}`;
  }
  if (clearBtn) {
    clearBtn.hidden = !pinned;
  }
}

function refreshEditorGoogleMapsLink() {
  const link = document.getElementById('ae-gmaps-link');
  const trip = getActiveTrip();
  if (!link || !trip) return;
  const searchVal = document.getElementById('ae-place-search')?.value?.trim() || '';
  const nativeVal = document.getElementById('ae-native-name')?.value?.trim() || '';
  const titleVal = document.getElementById('ae-title')?.value?.trim() || '';
  const addrVal = document.getElementById('ae-native-addr')?.value?.trim() || '';
  link.href = buildGoogleMapsSearchUrl(searchVal || nativeVal || titleVal || addrVal, trip);
}

function renderPlaceSearchDropdown(state) {
  const dd = document.getElementById('ae-search-dropdown');
  if (!dd) return;
  const lang = appState.prefs.lang;

  if (state.hidden) {
    dd.hidden = true;
    dd.innerHTML = '';
    return;
  }
  dd.hidden = false;

  if (state.loading) {
    dd.innerHTML = `<div class="place-search-empty">${esc(ui(lang, 'placeSearchLoading'))}</div>`;
    return;
  }
  if (state.error === 'OFFLINE') {
    dd.innerHTML = `<div class="place-search-empty">${esc(ui(lang, 'placeSearchOffline'))}</div>`;
    return;
  }
  if (state.error) {
    dd.innerHTML = `<div class="place-search-empty">${esc(ui(lang, 'placeSearchError'))}</div>`;
    return;
  }
  if (!state.results || !state.results.length) {
    dd.innerHTML = `<div class="place-search-empty">${esc(ui(lang, 'placeSearchNoResults'))}</div>`;
    return;
  }

  lastSearchCandidates = state.results;
  dd.innerHTML = state.results
    .map(
      (c, i) =>
        `<button type="button" class="place-search-item" data-action="pick-search-result" data-idx="${i}">` +
          `<span class="place-search-item-name">${esc(c.name)}</span>` +
          (c.subtitle ? `<span class="place-search-item-sub">${esc(c.subtitle)}</span>` : '') +
        '</button>'
    )
    .join('');
}

function schedulePlaceSearch(query) {
  clearTimeout(placeSearchDebounceTimer);
  const q = String(query || '').trim();
  if (q.length < 2) {
    abortPendingPlaceSearch();
    lastSearchCandidates = [];
    renderPlaceSearchDropdown({ hidden: true });
    return;
  }

  renderPlaceSearchDropdown({ loading: true });
  placeSearchDebounceTimer = setTimeout(async () => {
    const trip = getActiveTrip();
    if (!trip) return;
    try {
      const res = await searchPlaces(q, trip, appState.places, { limit: 6 });
      if (res.aborted) return;
      renderPlaceSearchDropdown({ results: res.results });
    } catch (err) {
      if (err && err.message === 'OFFLINE') {
        renderPlaceSearchDropdown({ error: 'OFFLINE' });
      } else {
        renderPlaceSearchDropdown({ error: 'FAILED' });
      }
    }
  }, 400);
}

function applyPasteCoordinates(rawText) {
  const lang = appState.prefs.lang;
  const fb = document.getElementById('ae-paste-feedback');
  const parsed = parseLocationInput(rawText);

  if (parsed.ok) {
    updateEditorPinDisplay(parsed.lat, parsed.lng, lang);
    if (fb) {
      fb.hidden = false;
      fb.className = 'place-paste-feedback ok';
      fb.textContent = `${ui(lang, 'pasteUrlApplied')} (${formatCoordsShort(parsed.lat, parsed.lng)})`;
    }
    return true;
  }

  if (fb) {
    fb.hidden = false;
    fb.className = 'place-paste-feedback warn';
    fb.textContent =
      parsed.reason === 'short_link'
        ? ui(lang, 'pasteUrlShortLinkHint')
        : ui(lang, 'pasteUrlInvalid');
  }
  return false;
}

function syncClockDurationFields(startId, endId, durId, changedField) {
  const sEl = document.getElementById(startId);
  const eEl = document.getElementById(endId);
  const dEl = document.getElementById(durId);
  if (!sEl || !eEl || !dEl) return;

  const sMin = clockToMinutes(sEl.value);
  const eMin = clockToMinutes(eEl.value);
  const dVal = Number(dEl.value);

  if (changedField === 'duration') {
    if (sMin != null && Number.isFinite(dVal) && dVal > 0) {
      const nextEnd = Math.min(1439, sMin + Math.round(dVal));
      eEl.value = minutesToClock(nextEnd);
    }
  } else if (changedField === 'start') {
    if (sMin != null && Number.isFinite(dVal) && dVal > 0) {
      eEl.value = minutesToClock(Math.min(1439, sMin + Math.round(dVal)));
    } else if (sMin != null && eMin != null && eMin > sMin) {
      dEl.value = String(eMin - sMin);
    }
  } else {
    if (sMin != null && eMin != null && eMin > sMin) {
      dEl.value = String(eMin - sMin);
    }
  }

  if (startId === 'ae-start') updateShiftPreview('ae');
  if (startId === 'te-start') updateShiftPreview('te');
}

function moveStopInDay(dayId, index, delta) {
  mutateActiveTrip((trip) => {
    const day = (trip.days || []).find((d) => d.id === dayId);
    if (!day) return;
    const target = index + delta;
    if (target < 0 || target >= day.stops.length) return;
    const [item] = day.stops.splice(index, 1);
    day.stops.splice(target, 0, item);
    reconcileDayTransits(day);
  });
}

function reorderStopToIndex(dayId, fromIdx, toIdx) {
  if (fromIdx === toIdx) return;
  mutateActiveTrip((trip) => {
    const day = (trip.days || []).find((d) => d.id === dayId);
    if (!day || toIdx < 0 || toIdx >= day.stops.length) return;
    const [item] = day.stops.splice(fromIdx, 1);
    day.stops.splice(toIdx, 0, item);
    reconcileDayTransits(day);
  });
}

function moveStopAcrossContainers(fromContainer, stopId, toContainer, insertIndex = null) {
  if (fromContainer === toContainer) return;
  const lang = appState.prefs.lang;
  let movedLabel = '';

  mutateActiveTrip((trip) => {
    let stop = null;
    if (fromContainer === 'unassigned') {
      const idx = (trip.unassignedPlaces || []).findIndex((s) => s.id === stopId);
      if (idx === -1) return;
      [stop] = trip.unassignedPlaces.splice(idx, 1);
    } else {
      const fDay = (trip.days || []).find((d) => d.id === fromContainer);
      if (!fDay) return;
      const idx = (fDay.stops || []).findIndex((s) => s.id === stopId);
      if (idx === -1) return;
      [stop] = fDay.stops.splice(idx, 1);
      reconcileDayTransits(fDay);
    }

    if (toContainer === 'unassigned') {
      // Edge case #2: Only add to unassignedPlaces if no other scheduled occurrences remain
      const otherOccs = findScheduledOccurrences(trip, getStopPlaceKey(stop)).filter((o) => o.stop.id !== stop.id);
      if (otherOccs.length === 0) {
        const alreadyInPool = (trip.unassignedPlaces || []).some((u) => getStopPlaceKey(u) === getStopPlaceKey(stop));
        if (!alreadyInPool) trip.unassignedPlaces.push(stop);
        movedLabel = ui(lang, 'directory');
      } else {
        const remainingDays = [...new Set(otherOccs.map((o) => `${ui(lang, 'dayPrefix')}${o.day.dayNumber}${ui(lang, 'daySuffix')}`))].join(', ');
        movedLabel = `__still_scheduled__::${remainingDays}`;
      }
    } else {
      const tDay = (trip.days || []).find((d) => d.id === toContainer);
      if (!tDay) return;
      if (fromContainer === 'unassigned' && stop.kind === 'optional') {
        stop.kind = stop.category === 'restaurant' ? 'meal' : (stop.category === 'other' ? 'logistics' : 'core');
      }
      if (typeof insertIndex === 'number' && insertIndex >= 0 && insertIndex <= tDay.stops.length) {
        tDay.stops.splice(insertIndex, 0, stop);
      } else {
        tDay.stops.push(stop);
      }
      reconcileDayTransits(tDay);
      movedLabel = `${ui(lang, 'dayPrefix')}${tDay.dayNumber}${ui(lang, 'daySuffix')}`;
    }
  });

  if (movedLabel.startsWith('__still_scheduled__::')) {
    const daysText = movedLabel.split('::')[1] || '';
    showToast(ui(lang, 'visitRemovedStillScheduled', { days: daysText }), {
      undoAction: true,
      undoLabel: ui(lang, 'undoInlineBtn')
    });
  } else if (movedLabel) {
    showToast(`${ui(lang, 'movedToast')} → ${movedLabel}`);
  }
}

function setStopStatus(dayId, stopId, status) {
  mutateActiveTrip((trip) => {
    const day = (trip.days || []).find((d) => d.id === dayId);
    if (!day) return;
    const stop = (day.stops || []).find((s) => s.id === stopId);
    if (!stop) return;
    stop.status = status;
    // Auto-collapse immediately into 1-line row when marked Done or Skipped
    if (status === 'done' || status === 'skipped') {
      delete appState.expandedCollapsedStops[stop.id];
      delete appState.expandedStops[stop.id];
    }
  });
}

function speakPhrase(text) {
  const trip = getActiveTrip();
  const lang = appState.prefs.lang;
  if (!text) return;
  if (!('speechSynthesis' in window)) {
    showToast(ui(lang, 'speakUnavailable'));
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = (trip && trip.destination && trip.destination.speechLocale) || 'ko-KR';
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
  } catch {
    showToast(ui(lang, 'speakUnavailable'));
  }
}

// ============================================================================
// Touch-Safe Reorder Drag Handles
// ============================================================================
function bindReorderDragHandles() {
  const list = document.getElementById('timeline-list');
  if (!list) return;
  const dayId = list.getAttribute('data-day-id');
  const handles = list.querySelectorAll('[data-drag-handle="1"]');

  handles.forEach((handle) => {
    handle.addEventListener('pointerdown', (ev) => {
      const card = handle.closest('.stop-card');
      if (!card) return;
      ev.preventDefault();
      const fromIdx = Number(card.getAttribute('data-stop-index'));
      let currentIdx = fromIdx;
      card.classList.add('is-dragging');

      const onMove = (moveEv) => {
        const cards = Array.from(list.querySelectorAll('.stop-card'));
        for (const c of cards) {
          const rect = c.getBoundingClientRect();
          if (moveEv.clientY >= rect.top && moveEv.clientY <= rect.bottom) {
            currentIdx = Number(c.getAttribute('data-stop-index'));
            break;
          }
        }
      };

      const onUp = () => {
        card.classList.remove('is-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (currentIdx !== fromIdx) {
          reorderStopToIndex(dayId, fromIdx, currentIdx);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  });
}

// ============================================================================
// Event Delegation (Click, Change, Input, Submit, Keyboard Shortcuts)
// ============================================================================
document.addEventListener('click', async (ev) => {
  const lang = appState.prefs.lang;

  // Close open Split Map dropdown menus when clicking outside or selecting a map link
  const insideSplit = ev.target.closest ? ev.target.closest('.split-map-wrap') : null;
  if (!insideSplit || (ev.target.closest && ev.target.closest('[data-split-link="1"]'))) {
    closeAllSplitMapMenus();
  }

  if (ev.target && ev.target.id === 'sheet-backdrop') {
    appState.sheet.open = false;
    renderApp();
    return;
  }
  if (ev.target && ev.target.id === 'modal-backdrop') {
    resetPlaceSearchUi();
    pendingImportInspection = null;
    appState.pendingActivityDraft = null;
    appState.modal = { open: false, type: null, payload: null };
    renderModal();
    return;
  }

  const el = ev.target.closest('[data-action]');
  if (!el) return;
  const act = el.getAttribute('data-action');

  if (act === 'toggle-split-map') {
    ev.stopPropagation();
    const wrap = el.closest('.split-map-wrap');
    if (!wrap) return;
    const menu = wrap.querySelector('.split-map-menu');
    const isOpen = wrap.classList.contains('open');
    closeAllSplitMapMenus(wrap);
    if (isOpen) {
      wrap.classList.remove('open', 'open-up');
      if (menu) menu.hidden = true;
      el.setAttribute('aria-expanded', 'false');
    } else {
      const rect = wrap.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      wrap.classList.toggle('open-up', spaceBelow < 230);
      wrap.classList.add('open');
      if (menu) menu.hidden = false;
      el.setAttribute('aria-expanded', 'true');
    }
    return;
  }

  // Stop click bubbling from trip menu button to trip card open
  if (act === 'open-trip-menu') {
    ev.stopPropagation();
    appState.modal = { open: true, type: 'trip-menu', payload: { tripId: el.getAttribute('data-trip-id') } };
    renderModal();
    return;
  }

  if (act === 'open-trip') {
    await openTripById(el.getAttribute('data-trip-id'));
  } else if (act === 'open-edit-trip-info') {
    const tid = el.getAttribute('data-trip-id') || (getActiveTrip() && getActiveTrip().id);
    if (!tid) return;
    const focusTransport = el.getAttribute('data-focus-transport') === '1';
    appState.sheet.open = false;
    appState.modal = { open: true, type: 'edit-trip-info', payload: { tripId: tid } };
    renderApp();
    if (focusTransport) {
      setTimeout(() => {
        const box = document.getElementById('eti-transport-box');
        if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    }
  } else if (act === 'eti-select-transport') {
    const mode = normalizeTransportMode(el.getAttribute('data-mode'), 'plane');
    const hidden = document.getElementById('eti-transport-mode');
    if (hidden) hidden.value = mode;
    document.querySelectorAll('.eti-mode-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });
  } else if (act === 'open-day-anchors') {
    const dayId = el.getAttribute('data-day');
    if (!dayId) return;
    appState.modal = { open: true, type: 'day-anchors', payload: { dayId } };
    renderModal();
  } else if (act === 'da-find-anchor') {
    const trip = getActiveTrip();
    const prefix = el.getAttribute('data-prefix') || 'da-start';
    const labelEl = document.getElementById(`${prefix}-label`);
    const coordsEl = document.getElementById(`${prefix}-coords`);
    const query = labelEl ? labelEl.value.trim() : '';
    if (!trip || !query) {
      showToast(ui(lang, 'stationNotFoundToast'));
      return;
    }
    el.disabled = true;
    const prevHtml = el.innerHTML;
    el.textContent = ui(lang, 'autoFindSearching');
    try {
      const res = await searchPlaces(query, trip, appState.places, { limit: 3 });
      const top = res && Array.isArray(res.results) ? res.results[0] : null;
      if (top && isValidLatLng(top.lat, top.lng)) {
        if (coordsEl) coordsEl.value = `${top.lat.toFixed(6)}, ${top.lng.toFixed(6)}`;
        showToast(ui(lang, 'stationFoundToast', { name: top.name }));
      } else {
        showToast(ui(lang, 'stationNotFoundToast'));
      }
    } catch {
      showToast(ui(lang, 'stationNotFoundToast'));
    } finally {
      el.disabled = false;
      el.innerHTML = prevHtml;
    }
  } else if (act === 'back-to-shelf') {
    requestBackToShelf();
  } else if (act === 'confirm-leave-shelf') {
    exitToShelfNow();
  } else if (act === 'leave-export-plan') {
    const trip = getActiveTrip();
    if (trip) {
      const res = await exportPlanOnly(trip);
      if (res && res.cancelled) return;
      showToast(ui(lang, res && res.method === 'share' ? 'exportSharedSuccess' : 'exportPlanSuccess'));
      exitToShelfNow();
    }
  } else if (act === 'leave-export-full') {
    const trip = getActiveTrip();
    if (trip) {
      const res = await runFullBackupExport(trip, lang);
      if (!res || res.cancelled) return;
      exitToShelfNow();
    }
  } else if (act === 'leave-print-pdf') {
    appState.modal = { open: false, type: null, payload: null };
    renderModal();
    await triggerBrowserPrint();
  } else if (act === 'set-shelf-sort') {
    appState.prefs.shelfSort = el.getAttribute('data-sort') || 'startDate';
    await savePrefs();
    renderApp();
  } else if (act === 'open-new-trip') {
    appState.modal = { open: true, type: 'new-trip', payload: null };
    renderModal();
  } else if (act === 'trigger-import') {
    const input = document.getElementById('global-import-input');
    if (input) {
      input.value = '';
      input.click();
    }
  } else if (act === 'import-conflict-update' || act === 'import-conflict-copy') {
    const inspection = pendingImportInspection;
    const mode = act === 'import-conflict-update' ? 'update' : 'copy';
    pendingImportInspection = null;
    appState.modal = { open: false, type: null, payload: null };
    renderModal();
    if (inspection) {
      try {
        const res = await commitImportedBackup(inspection, { mode });
        appState.sheet.open = false;
        if (inspection.largeBackupAdvisory && inspection.largeBackupAdvisory.isLarge) {
          showToast(ui(lang, 'backupLargeImportDoneAdvisory', { mb: inspection.largeBackupAdvisory.sizeMb }), { durationMs: 6500 });
        } else {
          showToast(ui(lang, mode === 'update' ? 'importUpdatedSuccess' : 'importCopiedSuccess'));
        }
        await openTripById(res.trip.id);
      } catch (err) {
        const msg = err && /media|attachment|verification/i.test(String(err.message || ''))
          ? ui(lang, 'importMediaVerifyError')
          : ui(lang, 'importError');
        showToast(msg, { durationMs: 4200 });
      }
    }
  } else if (act === 'sw-reload-now') {
    hideSwUpdateBanner();
    if (waitingSwRegistration && waitingSwRegistration.waiting) {
      waitingSwRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  } else if (act === 'sw-dismiss-banner') {
    hideSwUpdateBanner();
  } else if (act === 'dismiss-ios-install-banner') {
    dismissIosSafariInstallBanner();
  } else if (act === 'shelf-export-plan') {
    const t = appState.trips.find((x) => x.id === el.getAttribute('data-trip-id'));
    if (t) {
      const res = await exportPlanOnly(t);
      if (res && res.cancelled) return;
      appState.modal = { open: false, type: null, payload: null };
      renderApp();
      showToast(ui(lang, res && res.method === 'share' ? 'exportSharedSuccess' : 'exportPlanSuccess'));
    }
  } else if (act === 'shelf-export-full') {
    const t = appState.trips.find((x) => x.id === el.getAttribute('data-trip-id'));
    if (t) {
      const res = await runFullBackupExport(t, lang);
      if (!res || res.cancelled) return;
      appState.modal = { open: false, type: null, payload: null };
      renderApp();
    }
  } else if (act === 'shelf-export-kml') {
    const tid = el.getAttribute('data-trip-id');
    const routeCacheMap = await loadRouteCacheMap();
    appState.modal = { open: true, type: 'kml-export', payload: { tripId: tid, routeCacheMap, fetchingRoutes: false, includeHomeFolder: false } };
    renderModal();
  } else if (act === 'open-kml-modal') {
    const trip = getActiveTrip();
    if (trip) {
      const routeCacheMap = await loadRouteCacheMap();
      appState.sheet.open = false;
      appState.modal = { open: true, type: 'kml-export', payload: { tripId: trip.id, routeCacheMap, fetchingRoutes: false, includeHomeFolder: false } };
      renderApp();
    }
  } else if (act === 'kml-fetch-missing-routes') {
    const tid = el.getAttribute('data-trip-id');
    const targetTrip = appState.trips.find((x) => x.id === tid) || getActiveTrip();
    if (targetTrip && appState.modal.type === 'kml-export' && appState.modal.payload) {
      const includeHomeFolder = Boolean(appState.modal.payload.includeHomeFolder);
      appState.modal.payload.fetchingRoutes = true;
      renderModal();
      const res = await fetchMissingKmlRoadRoutes(targetTrip, appState.modal.payload.routeCacheMap, { includeHomeFolder });
      if (appState.modal.type === 'kml-export' && appState.modal.payload) {
        appState.modal.payload.routeCacheMap = res.cacheMap;
        appState.modal.payload.fetchingRoutes = false;
        renderModal();
      }
      if (res.offline) {
        showToast(ui(lang, 'kmlFetchOfflineToast'));
      } else {
        showToast(ui(lang, 'kmlFetchedRoutesToast', { n: res.fetched }));
      }
    }
  } else if (act === 'download-kml-now') {
    const tid = el.getAttribute('data-trip-id');
    const targetTrip = appState.trips.find((x) => x.id === tid) || getActiveTrip();
    if (targetTrip) {
      const existingMap = appState.modal.payload && appState.modal.payload.routeCacheMap instanceof Map
        ? appState.modal.payload.routeCacheMap
        : null;
      const includeHomeFolder = Boolean(appState.modal.payload && appState.modal.payload.includeHomeFolder);
      const res = await exportTripKml(targetTrip, lang, existingMap, { includeHomeFolder });
      if (res && res.cancelled) return;
      appState.modal = { open: false, type: null, payload: null };
      renderModal();
      showToast(res.totalPinned > 0 ? ui(lang, 'kmlExportSuccess') : ui(lang, 'kmlNoPinnedErr'));
    }
  } else if (act === 'open-calc-shortcut') {
    appState.sheet.open = true;
    appState.sheet.tab = 'settings';
    appState.sheet.focusCalc = true;
    renderApp();
  } else if (act === 'toggle-map-tab') {
    if (appState.activeTab === 'map' && !appState.sheet.open && !appState.map.dropPinMode) {
      appState.activeTab = appState.lastItineraryTab || 'overview';
    } else {
      if (appState.activeTab !== 'map') {
        appState.lastItineraryTab = appState.activeTab;
      }
      appState.sheet.open = false;
      appState.reorderMode = false;
      appState.activeTab = 'map';
    }
    renderApp();
  } else if (act === 'map-back-itinerary') {
    appState.map.dropPinMode = false;
    appState.map.dropPinReturnModal = null;
    appState.activeTab = appState.lastItineraryTab || 'overview';
    renderApp();
  } else if (act === 'map-set-scope') {
    const nextScope = el.getAttribute('data-scope') === 'home' ? 'home' : 'destination';
    if (appState.map.scope !== nextScope) {
      appState.map.scope = nextScope;
      appState.map.filterDay = 'all';
      appState.map.stepMode = false;
      appState.map.stepIndex = 0;
      appState.map.stepSubIndex = null;
      appState.map.stepMicroIndex = 0;
      appState.map.stepDetailsExpanded = false;
      appState.map.selectedPinKey = null;
      appState.map.selectedStationKey = null;
      renderApp();
    }
  } else if (act === 'map-filter-day') {
    const nextDay = el.getAttribute('data-day') || 'all';
    appState.map.filterDay = nextDay;
    appState.map.selectedPinKey = null;
    appState.map.selectedStationKey = null;
    appState.map.stepSubIndex = null;
    appState.map.stepMicroIndex = 0;
    appState.map.stepDetailsExpanded = false;
    if (nextDay === 'all' || nextDay === 'extras') {
      appState.map.stepMode = false;
    } else {
      appState.map.stepIndex = 0;
    }
    renderApp();
  } else if (act === 'map-toggle-step-mode') {
    const trip = getActiveTrip();
    if (!trip) return;
    if (appState.map.stepMode) {
      appState.map.stepMode = false;
      appState.map.stepSubIndex = null;
      appState.map.stepMicroIndex = 0;
      appState.map.stepDetailsExpanded = false;
      appState.map.selectedStationKey = null;
      renderApp();
    } else {
      const targetDayId = resolveDefaultStepDayId(trip);
      const data = collectMapData(trip);
      const scope = data.hasHomeRegion && appState.map.scope === 'home' ? 'home' : 'destination';
      const legsForDay = data.legs.filter((lg) => lg.dayId === targetDayId && (lg.region === 'home' ? 'home' : 'destination') === scope);
      if (!targetDayId || !legsForDay.length) {
        showToast(ui(lang, 'mapStepNoLegs'));
        return;
      }
      appState.map.filterDay = targetDayId;
      appState.map.stepMode = true;
      appState.map.stepIndex = 0;
      appState.map.stepSubIndex = null;
      appState.map.stepMicroIndex = 0;
      appState.map.stepDetailsExpanded = false;
      appState.map.selectedPinKey = null;
      appState.map.selectedStationKey = null;
      renderApp();
    }
  } else if (act === 'map-step-prev') {
    appState.map.stepMicroIndex = Math.max(0, Number(appState.map.stepMicroIndex || 0) - 1);
    appState.map.stepDetailsExpanded = false;
    appState.map.selectedPinKey = null;
    appState.map.selectedStationKey = null;
    renderApp();
  } else if (act === 'map-step-next') {
    appState.map.stepMicroIndex = Number(appState.map.stepMicroIndex || 0) + 1;
    appState.map.stepDetailsExpanded = false;
    appState.map.selectedPinKey = null;
    appState.map.selectedStationKey = null;
    renderApp();
  } else if (act === 'map-step-micro') {
    const rawMicro = Number(el.getAttribute('data-micro-index'));
    if (Number.isFinite(rawMicro) && rawMicro >= 0) {
      appState.map.stepMicroIndex = rawMicro;
      appState.map.stepDetailsExpanded = false;
      appState.map.selectedPinKey = null;
      appState.map.selectedStationKey = null;
      renderApp();
    }
  } else if (act === 'map-toggle-step-details') {
    appState.map.stepDetailsExpanded = !appState.map.stepDetailsExpanded;
    renderApp();
  } else if (act === 'map-step-sub') {
    const rawSub = el.getAttribute('data-sub-index');
    appState.map.stepSubIndex = rawSub === 'all' || rawSub == null || rawSub === '' ? null : Number(rawSub);
    appState.map.selectedPinKey = null;
    appState.map.selectedStationKey = null;
    renderApp();
  } else if (act === 'toggle-transit-details') {
    const tKey = el.getAttribute('data-transit-key') || '';
    if (tKey) {
      if (!appState.expandedTransitDetails) appState.expandedTransitDetails = {};
      appState.expandedTransitDetails[tKey] = !appState.expandedTransitDetails[tKey];
      renderApp();
    }
  } else if (act === 'toggle-transit-plan-picker') {
    const tKey = el.getAttribute('data-transit-key') || '';
    if (tKey) {
      if (!appState.expandedTransitPlans) appState.expandedTransitPlans = {};
      appState.expandedTransitPlans[tKey] = !appState.expandedTransitPlans[tKey];
      renderApp();
    }
  } else if (act === 'select-transit-plan') {
    const dayId = el.getAttribute('data-day');
    const fromId = el.getAttribute('data-from-id');
    const toId = el.getAttribute('data-to-id');
    const planIdx = Number(el.getAttribute('data-plan-index') || 0);
    const tKey = el.getAttribute('data-transit-key') || `${dayId}::${fromId}::${toId}`;
    let switched = false;
    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === dayId);
      const tc = day && (day.transitConnectors || []).find((x) => x.fromId === fromId && x.toId === toId);
      if (tc && switchTransitPlan(tc, planIdx)) {
        switched = true;
      }
    });
    if (appState.expandedTransitPlans) {
      delete appState.expandedTransitPlans[tKey];
    }
    renderApp();
    if (switched) {
      showToast(ui(lang, 'transitPlanSwitchedToast', { letter: getTransitPlanLetter(planIdx) }), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    }
  } else if (act === 'map-select-station') {
    const stKey = el.getAttribute('data-station-key');
    if (stKey) {
      appState.map.selectedPinKey = null;
      appState.map.selectedStationKey = stKey;
      renderApp();
    }
  } else if (act === 'map-locate-me') {
    locateUserOnMap();
  } else if (act === 'map-close-preview') {
    appState.map.selectedPinKey = null;
    appState.map.selectedStationKey = null;
    renderApp();
  } else if (act === 'map-fit-bounds') {
    const trip = getActiveTrip();
    if (trip) fitMapToVisiblePins(trip, { animate: true });
  } else if (act === 'map-jump-transit') {
    const targetDay = el.getAttribute('data-day') || 'overview';
    const fromId = el.getAttribute('data-from-id') || '';
    const toId = el.getAttribute('data-to-id') || '';
    const tKey = `${targetDay}::${fromId}::${toId}`;
    appState.activeTab = targetDay;
    appState.lastItineraryTab = targetDay;
    appState.highlightStopId = null;
    appState.highlightTransitKey = tKey;
    renderApp();
    setTimeout(() => {
      const row = document.querySelector(`[data-transit-key="${CSS.escape(tKey)}"]`);
      if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    setTimeout(() => {
      if (appState.highlightTransitKey === tKey) {
        appState.highlightTransitKey = null;
        document.querySelectorAll('.tl-transit-row.is-map-focus').forEach((n) => n.classList.remove('is-map-focus'));
      }
    }, 3000);
  } else if (act === 'map-toggle-view-mode') {
    if (appState.map.viewMode === 'list' || appState.map.offline) {
      appState.map.viewMode = 'auto';
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        appState.map.offline = false;
      }
    } else {
      appState.map.viewMode = 'list';
    }
    renderApp();
  } else if (act === 'map-retry-online') {
    retryOnlineMap();
  } else if (act === 'map-jump-stop') {
    const targetDay = el.getAttribute('data-day') || 'overview';
    const targetStopId = el.getAttribute('data-stop-id') || '';
    appState.activeTab = targetDay;
    appState.lastItineraryTab = targetDay;
    appState.highlightStopId = targetStopId || null;
    if (targetStopId) {
      appState.expandedStops[targetStopId] = true;
      appState.expandedCollapsedStops[targetStopId] = true;
      appState.expandedOptionalStops[targetStopId] = true;
      appState.expandedDirItems[targetStopId] = true;
    }
    renderApp();
    if (targetStopId) {
      setTimeout(() => {
        const card =
          document.querySelector(`[data-stop-id="${CSS.escape(targetStopId)}"]`) ||
          document.querySelector(`[data-stop-row="${CSS.escape(targetStopId)}"]`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
      setTimeout(() => {
        if (appState.highlightStopId === targetStopId) {
          appState.highlightStopId = null;
          document.querySelectorAll('.stop-card.is-map-focus').forEach((n) => n.classList.remove('is-map-focus'));
        }
      }, 2800);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  } else if (act === 'start-drop-pin-map') {
    const trip = getActiveTrip();
    if (!trip) return;
    appState.map.dropPinReturnModal = null;
    appState.map.dropPinMode = true;
    appState.map.selectedPinKey = null;
    appState.map.viewMode = 'auto';
    if (!appState.map.dropPinCoords || !isValidLatLng(appState.map.dropPinCoords.lat, appState.map.dropPinCoords.lng)) {
      const c = getSensibleTripCenter(trip);
      appState.map.dropPinCoords = { lat: c.lat, lng: c.lng };
    }
    renderApp();
  } else if (act === 'start-drop-pin-from-editor') {
    const trip = getActiveTrip();
    if (!trip) return;
    // Preserve all current Activity Editor inputs cleanly while user drops pin on map
    const rawLat = document.getElementById('ae-lat')?.value;
    const rawLng = document.getElementById('ae-lng')?.value;
    const latNum = rawLat !== '' && rawLat != null ? Number(rawLat) : null;
    const lngNum = rawLng !== '' && rawLng != null ? Number(rawLng) : null;
    const validExisting = isValidLatLng(latNum, lngNum);

    appState.pendingActivityDraft = {
      title: document.getElementById('ae-title')?.value || '',
      subtitle: document.getElementById('ae-subtitle')?.value || '',
      category: document.getElementById('ae-category')?.value || 'activity',
      containerId: document.getElementById('ae-container')?.value || 'unassigned',
      kind: document.getElementById('ae-kind')?.value || 'core',
      startClock: document.getElementById('ae-start')?.value || '',
      endClock: document.getElementById('ae-end')?.value || '',
      durVal: document.getElementById('ae-duration')?.value || '',
      nativeName: document.getElementById('ae-native-name')?.value || '',
      nativeAddress: document.getElementById('ae-native-addr')?.value || '',
      hours: document.getElementById('ae-hours')?.value || '',
      costNote: document.getElementById('ae-cost-note')?.value || '',
      feeType: document.getElementById('ae-fee-type')?.value || 'paid',
      bookable: document.getElementById('ae-bookable')?.value || 'no',
      bookingStatus: document.getElementById('ae-booking-status')?.value || 'none',
      paymentMethod: document.getElementById('ae-payment-method')?.value || 'any',
      bookingWhen: document.getElementById('ae-booking-when')?.value || '',
      bookingRef: document.getElementById('ae-booking-ref')?.value || '',
      links: collectEditorLinkRows(),
      notes: document.getElementById('ae-notes')?.value || '',
      userNotes: document.getElementById('ae-user-notes')?.value || '',
      lat: validExisting ? latNum : null,
      lng: validExisting ? lngNum : null
    };
    appState.map.dropPinReturnModal = deepClone(appState.modal.payload);
    if (appState.activeTab !== 'map') {
      appState.lastItineraryTab = appState.activeTab;
    }
    appState.modal = { open: false, type: null, payload: null };
    appState.activeTab = 'map';
    appState.map.dropPinMode = true;
    appState.map.selectedPinKey = null;
    appState.map.viewMode = 'auto';
    if (validExisting) {
      appState.map.dropPinCoords = { lat: latNum, lng: lngNum };
    } else {
      const c = getSensibleTripCenter(trip);
      appState.map.dropPinCoords = { lat: c.lat, lng: c.lng };
    }
    renderApp();
  } else if (act === 'cancel-drop-pin') {
    const ret = appState.map.dropPinReturnModal;
    appState.map.dropPinMode = false;
    appState.map.dropPinReturnModal = null;
    if (ret) {
      appState.activeTab = appState.lastItineraryTab || 'overview';
      appState.modal = { open: true, type: 'activity-editor', payload: ret };
    }
    renderApp();
  } else if (act === 'confirm-drop-pin') {
    const trip = getActiveTrip();
    const coords = appState.map.dropPinCoords || (trip ? getSensibleTripCenter(trip) : null);
    if (!coords || !isValidLatLng(coords.lat, coords.lng)) return;

    const ret = appState.map.dropPinReturnModal;
    appState.map.dropPinMode = false;
    appState.map.dropPinReturnModal = null;

    if (ret) {
      if (appState.pendingActivityDraft) {
        appState.pendingActivityDraft.lat = Number(coords.lat.toFixed(6));
        appState.pendingActivityDraft.lng = Number(coords.lng.toFixed(6));
      }
      appState.activeTab = appState.lastItineraryTab || 'overview';
      appState.modal = {
        open: true,
        type: 'activity-editor',
        payload: { ...ret, presetLat: Number(coords.lat.toFixed(6)), presetLng: Number(coords.lng.toFixed(6)) }
      };
      renderApp();
      showToast(`${ui(lang, 'dropPinAppliedToast')} (${formatCoordsShort(coords.lat, coords.lng)})`);
    } else {
      appState.modal = {
        open: true,
        type: 'drop-pin-assign',
        payload: { lat: Number(coords.lat.toFixed(6)), lng: Number(coords.lng.toFixed(6)) }
      };
      renderApp();
    }
  } else if (act === 'drop-pin-create-activity') {
    const p = appState.modal.payload;
    if (!p) return;
    const filterDay = appState.map.filterDay;
    const defaultDay = filterDay && filterDay !== 'all' && filterDay !== 'extras' ? filterDay : 'unassigned';
    appState.pendingActivityDraft = null;
    appState.modal = {
      open: true,
      type: 'activity-editor',
      payload: {
        mode: 'create',
        dayId: defaultDay,
        insertIndex: null,
        startMin: null,
        endMin: null,
        category: 'activity',
        presetLat: p.lat,
        presetLng: p.lng
      }
    };
    renderModal();
  } else if (act === 'drop-pin-apply-stop') {
    const p = appState.modal.payload;
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    if (!p || !containerId || !stopId) return;
    let updatedTitle = '';
    await mutateActiveTrip((trip) => {
      let target = null;
      if (containerId === 'unassigned') {
        target = (trip.unassignedPlaces || []).find((s) => s.id === stopId);
      } else {
        const d = (trip.days || []).find((x) => x.id === containerId);
        target = d ? (d.stops || []).find((s) => s.id === stopId) : null;
      }
      if (!target) return;
      target.lat = p.lat;
      target.lng = p.lng;
      target.locationStatus = 'pinned';
      updatedTitle = bi(target.title, lang);
    });
    appState.modal = { open: false, type: null, payload: null };
    appState.map.selectedPinKey = `${containerId}::${stopId}`;
    renderApp();
    if (updatedTitle) showToast(ui(lang, 'dropPinUpdatedStop', { title: updatedTitle }));
  } else if (act === 'shelf-duplicate') {
    const t = appState.trips.find((x) => x.id === el.getAttribute('data-trip-id'));
    if (t) {
      const copy = deepClone(t);
      copy.title = {
        'zh-Hant': `${bi(t.title, 'zh-Hant')}（副本）`,
        en: `${bi(t.title, 'en')} (Copy)`
      };
      copy.shortTitle = {
        'zh-Hant': `${bi(t.shortTitle || t.title, 'zh-Hant')}（副本）`,
        en: `${bi(t.shortTitle || t.title, 'en')} (Copy)`
      };
      await addOrReplaceTrip(copy, {
        forceNewId: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        dirtySinceExport: true
      });
      appState.modal = { open: false, type: null, payload: null };
      renderApp();
      showToast(ui(lang, 'tripDuplicated'));
    }
  } else if (act === 'shelf-delete') {
    const t = appState.trips.find((x) => x.id === el.getAttribute('data-trip-id'));
    if (t && window.confirm(ui(lang, 'tripDeleteConfirm', { title: bi(t.shortTitle || t.title, lang) }))) {
      appState.modal = { open: false, type: null, payload: null };
      await removeTrip(t.id);
      showToast(ui(lang, 'tripDeleted'));
    }
  } else if (act === 'toggle-lang') {
    appState.prefs.lang = appState.prefs.lang === 'zh-Hant' ? 'en' : 'zh-Hant';
    document.documentElement.setAttribute('lang', appState.prefs.lang);
    renderApp();
    savePrefs();
  } else if (act === 'set-theme') {
    applyTheme(el.getAttribute('data-theme'));
    renderApp();
    savePrefs();
  } else if (act === 'toggle-currency') {
    await mutateActiveTrip(
      (trip) => {
        trip.displayCurrency = trip.displayCurrency === 'home' ? 'local' : 'home';
      },
      { recordHistory: false, markDirty: false }
    );
  } else if (act === 'save-now') {
    const res = await saveActiveTripNow();
    if (res.ok) {
      showToast(ui(lang, 'savedToastAt', { time: formatSavedClock(res.savedAt) }));
    } else {
      showToast(ui(lang, 'saveFailedToast'));
    }
  } else if (act === 'undo' || act === 'toast-undo') {
    hideToast();
    if (await undoEdit()) showToast(ui(lang, 'undone'));
  } else if (act === 'redo') {
    if (await redoEdit()) showToast(ui(lang, 'redone'));
  } else if (act === 'select-tab') {
    appState.activeTab = el.getAttribute('data-tab');
    if (appState.activeTab !== 'map') {
      appState.lastItineraryTab = appState.activeTab;
    }
    if (appState.activeTab === 'overview' || appState.activeTab === 'directory' || appState.activeTab === 'map') {
      appState.reorderMode = false;
    }
    renderApp();
    scrollTopInstant();
  } else if (act === 'set-dir-cat') {
    appState.dirCategory = el.getAttribute('data-cat') || 'all';
    renderApp();
  } else if (act === 'open-add-activity') {
    resetPlaceSearchUi();
    appState.pendingActivityDraft = null;
    const dayId = el.getAttribute('data-day') || 'unassigned';
    const insertIndexAttr = el.getAttribute('data-insert-index');
    const startAttr = el.getAttribute('data-start-min');
    const endAttr = el.getAttribute('data-end-min');
    const category = el.getAttribute('data-category') || 'activity';
    appState.modal = {
      open: true,
      type: 'activity-editor',
      payload: {
        mode: 'create',
        dayId,
        insertIndex: insertIndexAttr != null ? Number(insertIndexAttr) : null,
        startMin: startAttr != null ? Number(startAttr) : null,
        endMin: endAttr != null ? Number(endAttr) : null,
        category
      }
    };
    renderModal();
  } else if (act === 'open-activity-editor') {
    resetPlaceSearchUi();
    appState.pendingActivityDraft = null;
    appState.modal = {
      open: true,
      type: 'activity-editor',
      payload: {
        mode: 'edit',
        containerId: el.getAttribute('data-container'),
        stopId: el.getAttribute('data-stop-id')
      }
    };
    renderModal();
  } else if (act === 'open-transit-editor') {
    appState.modal = {
      open: true,
      type: 'transit-editor',
      payload: {
        dayId: el.getAttribute('data-day'),
        fromId: el.getAttribute('data-from-id'),
        toId: el.getAttribute('data-to-id')
      }
    };
    renderModal();
  } else if (act === 'ae-select-kind') {
    const k = el.getAttribute('data-kind') === 'optional' ? 'optional' : 'core';
    const hidden = document.getElementById('ae-kind');
    if (hidden) hidden.value = k;
    document.querySelectorAll('.kind-seg-btn').forEach((btn) => {
      const btnKind = btn.getAttribute('data-kind');
      btn.classList.toggle('active', btnKind === k);
    });
  } else if (act === 'te-seg-pick-color') {
    const row = el.closest('.te-seg-row');
    if (row) {
      const col = normalizeLineColor(el.getAttribute('data-color') || '');
      const inp = row.querySelector('.te-seg-line-color');
      if (inp) inp.value = col;
      row.querySelectorAll('.te-color-swatch').forEach((sw) => {
        sw.classList.toggle('is-active', Boolean(col) && sw.getAttribute('data-color') === col);
      });
    }
  } else if (act === 'save-home-profile') {
    const homeCoordsRaw = document.getElementById('hp-home-coords')?.value?.trim() || '';
    const hubCoordsRaw = document.getElementById('hp-hub-coords')?.value?.trim() || '';
    const parsedHome = homeCoordsRaw ? parseLocationInput(homeCoordsRaw) : { ok: false };
    const parsedHub = hubCoordsRaw ? parseLocationInput(hubCoordsRaw) : { ok: false };
    appState.homeProfile = {
      homeName: document.getElementById('hp-home-name')?.value?.trim() || '',
      homeAddress: document.getElementById('hp-home-addr')?.value?.trim() || '',
      homeLat: parsedHome.ok ? parsedHome.lat : null,
      homeLng: parsedHome.ok ? parsedHome.lng : null,
      hubName: document.getElementById('hp-hub-name')?.value?.trim() || '',
      hubAddress: document.getElementById('hp-hub-addr')?.value?.trim() || '',
      hubLat: parsedHub.ok ? parsedHub.lat : null,
      hubLng: parsedHub.ok ? parsedHub.lng : null,
      preferredMode: document.getElementById('hp-pref-mode')?.value || 'bus',
      checkinBufferMin: Number(document.getElementById('hp-buffer-min')?.value || 150)
    };
    await saveHomeProfileState();
    showToast(ui(lang, 'homeProfileSavedToast'));
  } else if (act === 'hp-find-coords') {
    const which = el.getAttribute('data-which') === 'hub' ? 'hub' : 'home';
    const nameEl = document.getElementById(which === 'hub' ? 'hp-hub-name' : 'hp-home-name');
    const addrEl = document.getElementById(which === 'hub' ? 'hp-hub-addr' : 'hp-home-addr');
    const coordsEl = document.getElementById(which === 'hub' ? 'hp-hub-coords' : 'hp-home-coords');
    const query = [nameEl?.value?.trim(), addrEl?.value?.trim()].filter(Boolean).join(' ');
    if (!query) {
      showToast(ui(lang, 'stationNotFoundToast'));
      return;
    }
    el.disabled = true;
    const prevHtml = el.innerHTML;
    el.textContent = ui(lang, 'autoFindSearching');
    try {
      const hkBiasTrip = { destination: { city: { 'zh-Hant': '香港', en: 'Hong Kong' }, coordinates: { lat: 22.3193, lng: 114.1694 } } };
      const res = await searchPlaces(query, hkBiasTrip, appState.places, { limit: 3 });
      const top = res && Array.isArray(res.results) ? res.results[0] : null;
      if (top && isValidLatLng(top.lat, top.lng)) {
        if (coordsEl) coordsEl.value = `${top.lat.toFixed(6)}, ${top.lng.toFixed(6)}`;
        showToast(ui(lang, 'stationFoundToast', { name: top.name }));
      } else {
        showToast(ui(lang, 'stationNotFoundToast'));
      }
    } catch {
      showToast(ui(lang, 'stationNotFoundToast'));
    } finally {
      el.disabled = false;
      el.innerHTML = prevHtml;
    }
  } else if (act === 'apply-home-profile-active-trip' || act === 'da-apply-home-profile') {
    // If clicked from Settings, save any unsaved Home Profile inputs first
    if (act === 'apply-home-profile-active-trip' && document.getElementById('hp-home-name')) {
      const homeCoordsRaw = document.getElementById('hp-home-coords')?.value?.trim() || '';
      const hubCoordsRaw = document.getElementById('hp-hub-coords')?.value?.trim() || '';
      const parsedHome = homeCoordsRaw ? parseLocationInput(homeCoordsRaw) : { ok: false };
      const parsedHub = hubCoordsRaw ? parseLocationInput(hubCoordsRaw) : { ok: false };
      appState.homeProfile = {
        homeName: document.getElementById('hp-home-name')?.value?.trim() || '',
        homeAddress: document.getElementById('hp-home-addr')?.value?.trim() || '',
        homeLat: parsedHome.ok ? parsedHome.lat : null,
        homeLng: parsedHome.ok ? parsedHome.lng : null,
        hubName: document.getElementById('hp-hub-name')?.value?.trim() || '',
        hubAddress: document.getElementById('hp-hub-addr')?.value?.trim() || '',
        hubLat: parsedHub.ok ? parsedHub.lat : null,
        hubLng: parsedHub.ok ? parsedHub.lng : null,
        preferredMode: document.getElementById('hp-pref-mode')?.value || 'bus',
        checkinBufferMin: Number(document.getElementById('hp-buffer-min')?.value || 150)
      };
      await saveHomeProfileState();
    }
    if (!hasConfiguredHomeProfile()) {
      showToast(ui(lang, 'homeProfileNotSetHint'));
      return;
    }
    let applied = false;
    await mutateActiveTrip((trip) => {
      applied = applyHomeProfileToTrip(trip, appState.homeProfile, { applyOutbound: true, applyReturn: true });
    });
    if (act === 'da-apply-home-profile') {
      appState.modal = { open: false, type: null, payload: null };
      renderApp();
    }
    if (applied) {
      showToast(ui(lang, 'homeProfileAppliedToast'), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    }
  } else if (act === 'te-select-mode') {
    const mode = el.getAttribute('data-mode') || 'bus';
    const hidden = document.getElementById('te-mode');
    if (hidden) hidden.value = mode;
    document.querySelectorAll('.mode-picker-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });
  } else if (act === 'qi-select-cat') {
    if (appState.modal.type === 'quick-insert' && appState.modal.payload) {
      appState.modal.payload.selectedCat = el.getAttribute('data-cat') || 'activity';
      appState.modal.payload.showAll = false;
      renderModal();
    }
  } else if (act === 'qi-toggle-all') {
    if (appState.modal.type === 'quick-insert' && appState.modal.payload) {
      appState.modal.payload.showAll = !appState.modal.payload.showAll;
      renderModal();
    }
  } else if (act === 'qi-create-new') {
    const p = appState.modal.payload;
    if (p) {
      resetPlaceSearchUi();
      appState.pendingActivityDraft = null;
      appState.modal = {
        open: true,
        type: 'activity-editor',
        payload: {
          mode: 'create',
          dayId: p.dayId,
          insertIndex: p.insertIndex,
          startMin: p.startMin,
          endMin: p.endMin,
          category: p.selectedCat || 'activity'
        }
      };
      renderModal();
    }
  } else if (act === 'qi-edit-transit') {
    const p = appState.modal.payload;
    if (p && p.dayId && p.fromId && p.toId) {
      appState.modal = {
        open: true,
        type: 'transit-editor',
        payload: {
          dayId: p.dayId,
          fromId: p.fromId,
          toId: p.toId
        }
      };
      renderModal();
    }
  } else if (act === 'qi-create-transit-block') {
    const p = appState.modal.payload;
    if (p) {
      resetPlaceSearchUi();
      appState.pendingActivityDraft = null;
      appState.modal = {
        open: true,
        type: 'activity-editor',
        payload: {
          mode: 'create',
          dayId: p.dayId,
          insertIndex: p.insertIndex,
          startMin: p.startMin,
          endMin: p.endMin,
          category: 'other',
          presetTitle: ui(lang, 'standaloneTransitDefaultTitle')
        }
      };
      renderModal();
    }
  } else if (act === 'te-switch-plan') {
    const p = appState.modal && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
    if (!p || !Array.isArray(p.plansDraft) || !p.plansDraft.length) return;
    const nextIdx = Math.max(0, Math.min(p.plansDraft.length - 1, Number(el.getAttribute('data-plan-index') || 0)));
    const curIdx = Math.max(0, Math.min(p.plansDraft.length - 1, Number(p.editPlanIndex || 0)));
    if (nextIdx === curIdx) return;
    p.plansDraft[curIdx] = captureCurrentTransitPlanFromForm(p.plansDraft[curIdx], lang);
    p.editPlanIndex = nextIdx;
    renderModal();
  } else if (act === 'te-add-plan') {
    const p = appState.modal && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
    if (!p || !Array.isArray(p.plansDraft) || p.plansDraft.length >= 5) return;
    const curIdx = Math.max(0, Math.min(p.plansDraft.length - 1, Number(p.editPlanIndex || 0)));
    const savedCur = captureCurrentTransitPlanFromForm(p.plansDraft[curIdx], lang);
    p.plansDraft[curIdx] = savedCur;
    const newIdx = p.plansDraft.length;
    const newPlan = normalizeTransitPlan({
      mode: savedCur.mode || 'bus',
      startMin: savedCur.startMin != null ? savedCur.startMin : null
    }, newIdx);
    p.plansDraft.push(newPlan);
    p.editPlanIndex = newIdx;
    renderModal();
    showToast(ui(lang, 'transitPlanAddedToast', { letter: getTransitPlanLetter(newIdx) }));
  } else if (act === 'te-delete-plan') {
    const p = appState.modal && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
    if (!p || !Array.isArray(p.plansDraft) || p.plansDraft.length <= 1) return;
    const curIdx = Math.max(0, Math.min(p.plansDraft.length - 1, Number(p.editPlanIndex || 0)));
    const removedLetter = getTransitPlanLetter(curIdx);
    p.plansDraft.splice(curIdx, 1);
    p.editPlanIndex = Math.max(0, Math.min(p.plansDraft.length - 1, curIdx));
    renderModal();
    showToast(ui(lang, 'transitPlanDeletedToast', { letter: removedLetter }));
  } else if (act === 'te-add-segment') {
    appendTransitSegmentRow({ mode: 'walk', label: '', durationMin: '' });
  } else if (act === 'te-seg-toggle-stops') {
    const row = el.closest('.te-seg-row');
    const panel = row && row.querySelector('.te-seg-stops-panel');
    if (panel) {
      panel.hidden = !panel.hidden;
      el.classList.toggle('is-open', !panel.hidden);
    }
  } else if (act === 'te-seg-find-station') {
    const trip = getActiveTrip();
    const row = el.closest('.te-seg-row');
    const which = el.getAttribute('data-which') === 'alight' ? 'alight' : 'board';
    const prefix = which === 'alight' ? '.te-seg-alight' : '.te-seg-board';
    const nameEl = row && row.querySelector(`${prefix}-name`);
    const nativeEl = row && row.querySelector(`${prefix}-native`);
    const coordsEl = row && row.querySelector(`${prefix}-coords`);
    const query = (nameEl && nameEl.value.trim()) || (nativeEl && nativeEl.value.trim()) || '';
    if (!trip || !query) {
      showToast(ui(lang, 'stationNotFoundToast'));
      return;
    }
    el.disabled = true;
    const prevHtml = el.innerHTML;
    el.textContent = ui(lang, 'autoFindSearching');
    try {
      const res = await searchStations(query, trip, { lang, limit: 3 });
      const top = res && Array.isArray(res.results) ? res.results[0] : null;
      if (top && isValidLatLng(top.lat, top.lng)) {
        if (coordsEl) coordsEl.value = `${top.lat.toFixed(6)}, ${top.lng.toFixed(6)}`;
        if (nativeEl && !nativeEl.value.trim() && top.nativeName) nativeEl.value = top.nativeName;
        const toggleBtn = row.querySelector('.te-seg-stops-toggle');
        if (toggleBtn) toggleBtn.classList.add('has-stops');
        showToast(ui(lang, 'stationFoundToast', { name: top.name }));
      } else {
        const res2 = await searchPlaces(query, trip, appState.places, { limit: 3 });
        const top2 = res2 && Array.isArray(res2.results) ? res2.results[0] : null;
        if (top2 && isValidLatLng(top2.lat, top2.lng)) {
          if (coordsEl) coordsEl.value = `${top2.lat.toFixed(6)}, ${top2.lng.toFixed(6)}`;
          showToast(ui(lang, 'stationFoundToast', { name: top2.name }));
        } else {
          showToast(ui(lang, 'stationNotFoundToast'));
        }
      }
    } catch {
      showToast(ui(lang, 'stationNotFoundToast'));
    } finally {
      el.disabled = false;
      el.innerHTML = prevHtml;
    }
  } else if (act === 'te-seg-remove') {
    const row = el.closest('.te-seg-row');
    if (row) row.remove();
    recalcTransitSegmentsTotal();
  } else if (act === 'te-seg-up') {
    const row = el.closest('.te-seg-row');
    if (row && row.previousElementSibling) {
      row.parentElement.insertBefore(row, row.previousElementSibling);
    }
  } else if (act === 'te-seg-down') {
    const row = el.closest('.te-seg-row');
    if (row && row.nextElementSibling) {
      row.parentElement.insertBefore(row.nextElementSibling, row);
    }
  } else if (act === 'te-estimate-osrm') {
    const trip = getActiveTrip();
    const p = appState.modal.payload;
    if (!trip || !p) return;
    const day = (trip.days || []).find((d) => d.id === p.dayId);
    const fromEp = resolveTransitEndpointForDay(trip, day, p.fromId);
    const toEp = resolveTransitEndpointForDay(trip, day, p.toId);
    const out = document.getElementById('te-osrm-results');
    const btn = document.getElementById('te-estimate-btn');
    if (!fromEp || !toEp || !isValidLatLng(fromEp.lat, fromEp.lng) || !isValidLatLng(toEp.lat, toEp.lng)) {
      showToast(ui(lang, 'transitEstimateNoCoords'));
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = ui(lang, 'transitEstimating');
    }
    try {
      const est = await estimateOsrmTransit(fromEp, toEp);
      if (est.ok && out) {
        out.hidden = false;
        out.innerHTML =
          `<button type="button" class="btn btn-sm te-osrm-chip" data-action="te-apply-estimate" data-mode="walk" data-min="${est.walk.minutes}" data-km="${est.walk.km}">` +
            `${iconHtml('walk')} <span>${esc(ui(lang, 'transitEstimateWalkChip', { min: est.walk.minutes, km: est.walk.km }))}</span>` +
          '</button>' +
          `<button type="button" class="btn btn-sm te-osrm-chip" data-action="te-apply-estimate" data-mode="taxi" data-min="${est.drive.minutes}" data-km="${est.drive.km}">` +
            `${iconHtml('car')} <span>${esc(ui(lang, 'transitEstimateDriveChip', { min: est.drive.minutes, km: est.drive.km }))}</span>` +
          '</button>' +
          (est.fallback ? `<span class="card-sub" style="font-size:11px">${esc(ui(lang, 'transitEstimateFallbackNote'))}</span>` : '');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `${iconHtml('crosshair')} ${esc(ui(lang, 'transitEstimateOsrmBtn'))}`;
      }
    }
  } else if (act === 'te-estimate-google') {
    const trip = getActiveTrip();
    const p = appState.modal.payload;
    if (!trip || !p) return;
    const day = (trip.days || []).find((d) => d.id === p.dayId);
    const fromEp = resolveTransitEndpointForDay(trip, day, p.fromId);
    const toEp = resolveTransitEndpointForDay(trip, day, p.toId);
    const out = document.getElementById('te-osrm-results');
    const btn = document.getElementById('te-estimate-google-btn');
    const key = String(appState.places.googleRoutesApiKey || appState.places.googleApiKey || '').trim();
    if (!fromEp || !toEp || !isValidLatLng(fromEp.lat, fromEp.lng) || !isValidLatLng(toEp.lat, toEp.lng)) {
      showToast(ui(lang, 'transitEstimateNoCoords'));
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = ui(lang, 'transitEstimating');
    }
    try {
      const res = await estimateGoogleTransitRoute(fromEp, toEp, key);
      if (res.ok && out) {
        out.hidden = false;
        const linesStr = res.lines && res.lines.length ? ` · ${res.lines.join(' → ')}` : '';
        const kmStr = res.km != null ? ` (${res.km} km)` : '';
        const summary = res.lines && res.lines.length
          ? `${res.lines.join(' → ')} · ${buildAutoTransitSummary('bus', res.minutes, res.km, lang)}`
          : buildAutoTransitSummary('bus', res.minutes, res.km, lang);
        out.innerHTML =
          `<button type="button" class="btn btn-sm te-osrm-chip" data-action="te-apply-estimate" data-mode="bus" data-min="${res.minutes}" data-km="${res.km || ''}" data-summary="${esc(summary)}">` +
            `${iconHtml('train')} <span>${esc(ui(lang, 'transitEstimateTransitChip', { min: res.minutes, extra: `${linesStr}${kmStr}` }))}</span>` +
          '</button>';
      } else {
        showToast(ui(lang, 'transitEstimateGoogleUnavailable'));
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `${iconHtml('train')} ${esc(ui(lang, 'transitEstimateGoogleBtn'))}`;
      }
    }
  } else if (act === 'te-apply-estimate') {
    const mins = Number(el.getAttribute('data-min') || 0);
    const estMode = el.getAttribute('data-mode') || 'walk';
    const kmAttr = el.getAttribute('data-km');
    const kmVal = kmAttr !== '' && kmAttr != null ? Number(kmAttr) : null;
    const customSummary = el.getAttribute('data-summary') || '';
    if (mins > 0) {
      const durEl = document.getElementById('te-duration');
      if (durEl) durEl.value = String(mins);
      const hiddenMode = document.getElementById('te-mode');
      if (hiddenMode) hiddenMode.value = estMode;
      document.querySelectorAll('.mode-picker-btn').forEach((btn) => {
        if (!btn.classList.contains('eti-mode-btn')) {
          btn.classList.toggle('active', btn.getAttribute('data-mode') === estMode);
        }
      });
      syncClockDurationFields('te-start', 'te-end', 'te-duration', 'duration');
      const textEl = document.getElementById('te-text');
      if (textEl && (!textEl.value.trim() || textEl.getAttribute('data-autofilled') === '1')) {
        textEl.value = customSummary || buildAutoTransitSummary(estMode, mins, kmVal, lang);
        textEl.setAttribute('data-autofilled', '1');
      }
      showToast(ui(lang, 'transitEstimateApplied', { min: mins }));
    }
  } else if (act === 'te-nearest-stations') {
    const trip = getActiveTrip();
    const which = el.getAttribute('data-which') === 'alight' ? 'alight' : 'board';
    const coords = getTransitModalEndpointCoords(which);
    if (!trip || !coords) {
      showToast(ui(lang, 'stationNearestNoCoords'));
      return;
    }
    el.disabled = true;
    const prevHtml = el.innerHTML;
    el.textContent = ui(lang, 'stationNearestSearching');
    renderStationSuggestDropdown(which, { loading: true, loadingText: ui(lang, 'stationNearestSearching') });
    try {
      const res = await findNearestStations(coords.lat, coords.lng, trip, { lang, limit: 8, timeoutMs: 5000 });
      if (res.reason === 'offline') {
        renderStationSuggestDropdown(which, { error: 'OFFLINE' });
      } else if (res.results && res.results.length) {
        renderStationSuggestDropdown(which, {
          results: res.results,
          fallbackNote: res.fallback ? ui(lang, 'stationNearestFallbackNote') : ''
        });
      } else {
        renderStationSuggestDropdown(which, { results: [] });
      }
    } catch {
      renderStationSuggestDropdown(which, { error: 'FAILED' });
    } finally {
      el.disabled = false;
      el.innerHTML = prevHtml;
    }
  } else if (act === 'pick-station-suggest') {
    const which = el.getAttribute('data-which') === 'alight' ? 'alight' : 'board';
    const idx = Number(el.getAttribute('data-idx'));
    const st = (stationSuggestCandidates[which] || [])[idx];
    if (st) {
      const prefix = which === 'alight' ? 'te-alight' : 'te-board';
      const typeEl = document.getElementById(`${prefix}-type`);
      const nameEl = document.getElementById(`${prefix}-name`);
      const nativeEl = document.getElementById(`${prefix}-native`);
      const coordsEl = document.getElementById(`${prefix}-coords`);
      if (typeEl) typeEl.value = st.type === 'bus' ? 'bus' : (st.type === 'train' ? 'train' : 'metro');
      if (nameEl) nameEl.value = st.name || '';
      if (nativeEl) nativeEl.value = st.nativeName || '';
      if (coordsEl && isValidLatLng(st.lat, st.lng)) {
        coordsEl.value = `${st.lat.toFixed(6)}, ${st.lng.toFixed(6)}`;
      }
      refreshTransitStationGImagesLink(which);
      renderStationSuggestDropdown(which, { hidden: true });
      showToast(ui(lang, 'stationPickedToast', { name: st.name }));
    }
  } else if (act === 'te-ai-copy-prompt') {
    const trip = getActiveTrip();
    const p = appState.modal.payload;
    if (!trip || !p) return;
    const day = (trip.days || []).find((d) => d.id === p.dayId);
    const fromStop = resolveTransitEndpointForDay(trip, day, p.fromId);
    const toStop = resolveTransitEndpointForDay(trip, day, p.toId);
    const startClock = document.getElementById('te-start')?.value || '';
    const routePref = document.getElementById('te-ai-pref')?.value || 'fastest';
    const promptStr = buildTransitAiPrompt({ trip, day, fromStop, toStop, startClock, routePref, lang });
    copyText(
      promptStr,
      () => {
        const statusEl = document.getElementById('te-ai-status');
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'te-ai-status ok';
          statusEl.textContent = ui(lang, 'transitAiStep1Copied');
        }
        showToast(ui(lang, 'transitAiStep1Copied'));
      },
      () => showToast(ui(lang, 'copyFailed'))
    );
  } else if (act === 'te-ai-parse-paste') {
    const trip = getActiveTrip();
    const pasteEl = document.getElementById('te-ai-paste');
    const statusEl = document.getElementById('te-ai-status');
    const raw = pasteEl ? pasteEl.value.trim() : '';
    if (!raw) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = 'te-ai-status warn';
        statusEl.textContent = ui(lang, 'transitAiEmptyPasteErr');
      }
      showToast(ui(lang, 'transitAiEmptyPasteErr'));
      return;
    }
    const parsed = parseTransitAiResponse(raw);
    if (!parsed.ok) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = 'te-ai-status warn';
        statusEl.textContent = ui(lang, 'transitAiParseErr');
      }
      showToast(ui(lang, 'transitAiParseErr'));
      return;
    }
    applyTransitAiDataToForm(parsed.data, trip, lang);
    const segCount = (parsed.data.segments || []).length;
    const segSuffix = segCount > 0 ? ui(lang, 'transitAiFilledSegsSuffix', { n: segCount }) : '';
    const msg = ui(lang, 'transitAiFilledToast', { segs: segSuffix });
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.className = 'te-ai-status ok';
      statusEl.textContent = msg;
    }
    showToast(msg);
  } else if (act === 'te-ai-ask-gemini') {
    const trip = getActiveTrip();
    const p = appState.modal.payload;
    if (!trip || !p) return;
    const day = (trip.days || []).find((d) => d.id === p.dayId);
    const fromStop = resolveTransitEndpointForDay(trip, day, p.fromId);
    const toStop = resolveTransitEndpointForDay(trip, day, p.toId);
    const startClock = document.getElementById('te-start')?.value || '';
    const routePref = document.getElementById('te-ai-pref')?.value || 'fastest';
    const btn = document.getElementById('te-ai-ask-btn');
    const statusEl = document.getElementById('te-ai-status');

    if (btn) {
      btn.disabled = true;
      btn.textContent = ui(lang, 'transitAiAskingBtn');
    }
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.className = 'te-ai-status info';
      statusEl.textContent = ui(lang, 'transitAiAskingBtn');
    }
    try {
      const res = await callGeminiTransitPlanner({ trip, day, fromStop, toStop, startClock, routePref, lang });
      if (res.ok && res.data) {
        applyTransitAiDataToForm(res.data, trip, lang);
        const segCount = (res.data.segments || []).length;
        const segSuffix = segCount > 0 ? ui(lang, 'transitAiFilledSegsSuffix', { n: segCount }) : '';
        const msg = ui(lang, 'transitAiFilledToast', { segs: segSuffix });
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'te-ai-status ok';
          statusEl.textContent = msg;
        }
        showToast(msg);
      } else {
        const errText = res.message || ui(lang, 'transitAiParseErr');
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'te-ai-status warn';
          statusEl.textContent = errText;
        }
        showToast(errText);
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `${iconHtml('sparkles')} ${esc(ui(lang, 'transitAiAskBtn'))}`;
      }
    }
  } else if (act === 'te-station-photo-upload') {
    const which = el.getAttribute('data-which') === 'alight' ? 'alight' : 'board';
    pendingMediaTarget = {
      kind: 'station-editor-photo',
      which
    };
    const inp = document.getElementById('station-photo-input');
    if (inp) {
      inp.value = '';
      inp.click();
    }
  } else if (act === 'te-station-photo-paste') {
    const trip = getActiveTrip();
    const which = el.getAttribute('data-which') === 'alight' ? 'alight' : 'board';
    if (!trip) return;
    const res = await readImageFromClipboard();
    if (res.ok && res.blob) {
      try {
        const meta = await saveImageAttachment(trip.id, res.blob, { kind: 'photo', name: res.name || '' });
        updateTransitStationPhotoPreview(which, meta.attachmentId, null);
        showToast(ui(lang, 'stationPhotoAddedToast'));
      } catch {
        showToast(ui(lang, 'saveFailedToast'));
      }
    } else {
      showToast(
        ui(
          lang,
          res.reason === 'denied'
            ? 'clipboardDenied'
            : res.reason === 'no_image'
              ? 'clipboardNoImage'
              : 'clipboardUnsupported'
        )
      );
    }
  } else if (act === 'te-station-photo-clear') {
    const which = el.getAttribute('data-which') === 'alight' ? 'alight' : 'board';
    updateTransitStationPhotoPreview(which, '', null);
    showToast(ui(lang, 'stationPhotoRemovedToast'));
  } else if (act === 'pick-search-result') {
    const idx = Number(el.getAttribute('data-idx'));
    const cand = lastSearchCandidates[idx];
    if (cand) {
      updateEditorPinDisplay(cand.lat, cand.lng, lang);
      const titleEl = document.getElementById('ae-title');
      const addrEl = document.getElementById('ae-native-addr');
      const searchEl = document.getElementById('ae-place-search');
      if (titleEl && !titleEl.value.trim()) titleEl.value = cand.name;
      if (addrEl && cand.address) addrEl.value = cand.address;
      if (searchEl) searchEl.value = cand.name;
      renderPlaceSearchDropdown({ hidden: true });
      refreshEditorGoogleMapsLink();
      showToast(`${ui(lang, 'locationPinned')}: ${cand.name}`);
    }
  } else if (act === 'apply-paste-coords') {
    const pasteEl = document.getElementById('ae-url-paste');
    if (pasteEl) {
      applyPasteCoordinates(pasteEl.value);
    }
  } else if (act === 'editor-clear-pin') {
    updateEditorPinDisplay(null, null, lang);
    const fb = document.getElementById('ae-paste-feedback');
    if (fb) fb.hidden = true;
  } else if (act === 'editor-autofind') {
    const trip = getActiveTrip();
    if (!trip) return;
    const btn = document.getElementById('ae-autofind-btn');
    const titleVal = document.getElementById('ae-title')?.value?.trim() || '';
    const nativeName = document.getElementById('ae-native-name')?.value?.trim() || '';
    const nativeAddress = document.getElementById('ae-native-addr')?.value?.trim() || '';
    const searchVal = document.getElementById('ae-place-search')?.value?.trim() || '';
    if (!titleVal && !nativeName && !nativeAddress && !searchVal) {
      showToast(ui(lang, 'autoFindNotFound'));
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = ui(lang, 'autoFindSearching');
    }
    try {
      const found = await autoFindStopLocation(
        {
          title: { 'zh-Hant': titleVal || searchVal, en: titleVal || searchVal },
          nativeName,
          nativeAddress
        },
        trip,
        appState.places
      );
      if (found) {
        updateEditorPinDisplay(found.lat, found.lng, lang);
        const addrEl = document.getElementById('ae-native-addr');
        if (addrEl && !addrEl.value.trim() && found.address) addrEl.value = found.address;
        showToast(ui(lang, 'autoFindSuccess', { name: found.name }));
      } else {
        showToast(ui(lang, 'autoFindNotFound'));
      }
    } catch (err) {
      showToast(err && err.message === 'OFFLINE' ? ui(lang, 'autoFindOffline') : ui(lang, 'autoFindNotFound'));
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `${iconHtml('crosshair')} ${esc(ui(lang, 'autoFindLocationBtn'))}`;
      }
    }
  } else if (act === 'auto-find-stop') {
    const trip = getActiveTrip();
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    if (!trip || !containerId || !stopId) return;

    let targetStop = null;
    if (containerId === 'unassigned') {
      targetStop = (trip.unassignedPlaces || []).find((s) => s.id === stopId) || null;
    } else {
      const d = (trip.days || []).find((x) => x.id === containerId);
      targetStop = d ? (d.stops || []).find((s) => s.id === stopId) || null : null;
    }
    if (!targetStop) return;

    el.disabled = true;
    const prevHtml = el.innerHTML;
    el.textContent = ui(lang, 'autoFindSearching');
    try {
      const found = await autoFindStopLocation(targetStop, trip, appState.places);
      if (found) {
        await mutateActiveTrip((t) => {
          let st = null;
          if (containerId === 'unassigned') {
            st = (t.unassignedPlaces || []).find((s) => s.id === stopId);
          } else {
            const d = (t.days || []).find((x) => x.id === containerId);
            st = d ? (d.stops || []).find((s) => s.id === stopId) : null;
          }
          if (!st) return;
          st.lat = found.lat;
          st.lng = found.lng;
          st.locationStatus = 'pinned';
          if (!st.nativeAddress && found.address) {
            st.nativeAddress = found.address;
          }
        });
        showToast(ui(lang, 'autoFindSuccess', { name: found.name }));
      } else {
        el.disabled = false;
        el.innerHTML = prevHtml;
        showToast(ui(lang, 'autoFindNotFound'));
      }
    } catch (err) {
      el.disabled = false;
      el.innerHTML = prevHtml;
      showToast(err && err.message === 'OFFLINE' ? ui(lang, 'autoFindOffline') : ui(lang, 'autoFindNotFound'));
    }
  } else if (act === 'unassign-activity') {
    const p = appState.modal.payload;
    if (!p || p.mode !== 'edit' || p.containerId === 'unassigned') return;
    let movedTitle = '';
    let remainingDaysText = '';
    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === p.containerId);
      if (!day) return;
      const idx = (day.stops || []).findIndex((s) => s.id === p.stopId);
      if (idx === -1) return;
      const [stop] = day.stops.splice(idx, 1);
      movedTitle = bi(stop.title, lang);
      reconcileDayTransits(day);
      const otherOccs = findScheduledOccurrences(trip, getStopPlaceKey(stop));
      if (otherOccs.length === 0) {
        const alreadyInPool = (trip.unassignedPlaces || []).some((u) => getStopPlaceKey(u) === getStopPlaceKey(stop));
        if (!alreadyInPool) trip.unassignedPlaces.push(stop);
      } else {
        remainingDaysText = [...new Set(otherOccs.map((o) => `${ui(lang, 'dayPrefix')}${o.day.dayNumber}${ui(lang, 'daySuffix')}`))].join(', ');
      }
    });
    resetPlaceSearchUi();
    appState.pendingActivityDraft = null;
    appState.modal = { open: false, type: null, payload: null };
    renderApp();
    if (remainingDaysText) {
      showToast(ui(lang, 'visitRemovedStillScheduled', { days: remainingDaysText }), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    } else if (movedTitle) {
      showToast(ui(lang, 'movedToUnassignedToast', { title: movedTitle }), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    }
  } else if (act === 'unassign-stop') {
    const dayId = el.getAttribute('data-day');
    const stopId = el.getAttribute('data-stop-id');
    if (!dayId || !stopId) return;
    let movedTitle = '';
    let remainingDaysText = '';
    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === dayId);
      if (!day) return;
      const idx = (day.stops || []).findIndex((s) => s.id === stopId);
      if (idx === -1) return;
      const [stop] = day.stops.splice(idx, 1);
      movedTitle = bi(stop.title, lang);
      reconcileDayTransits(day);
      const otherOccs = findScheduledOccurrences(trip, getStopPlaceKey(stop));
      if (otherOccs.length === 0) {
        const alreadyInPool = (trip.unassignedPlaces || []).some((u) => getStopPlaceKey(u) === getStopPlaceKey(stop));
        if (!alreadyInPool) trip.unassignedPlaces.push(stop);
      } else {
        remainingDaysText = [...new Set(otherOccs.map((o) => `${ui(lang, 'dayPrefix')}${o.day.dayNumber}${ui(lang, 'daySuffix')}`))].join(', ');
      }
    });
    if (remainingDaysText) {
      showToast(ui(lang, 'visitRemovedStillScheduled', { days: remainingDaysText }), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    } else if (movedTitle) {
      showToast(ui(lang, 'movedToUnassignedToast', { title: movedTitle }), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    }
  } else if (act === 'confirm-optional-stop') {
    ev.stopPropagation();
    const dayId = el.getAttribute('data-day');
    const stopId = el.getAttribute('data-stop-id');
    if (!dayId || !stopId) return;
    let confirmedTitle = '';
    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === dayId);
      if (!day) return;
      const stop = (day.stops || []).find((s) => s.id === stopId);
      if (!stop) return;
      stop.kind = stop.category === 'restaurant' ? 'meal' : (stop.category === 'other' ? 'logistics' : 'core');
      delete appState.expandedOptionalStops[stop.id];
      confirmedTitle = bi(stop.title, lang);
    });
    if (confirmedTitle) {
      showToast(ui(lang, 'confirmedActivityToast', { title: confirmedTitle }), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    }
  } else if (act === 'delete-activity') {
    const p = appState.modal.payload;
    if (!p || p.mode !== 'edit') return;
    let deletedTitle = '';
    await mutateActiveTrip((trip) => {
      if (p.containerId === 'unassigned') {
        const idx = (trip.unassignedPlaces || []).findIndex((s) => s.id === p.stopId);
        if (idx !== -1) {
          deletedTitle = bi(trip.unassignedPlaces[idx].title, lang);
          trip.unassignedPlaces.splice(idx, 1);
        }
      } else {
        const day = (trip.days || []).find((d) => d.id === p.containerId);
        if (day) {
          const idx = (day.stops || []).findIndex((s) => s.id === p.stopId);
          if (idx !== -1) {
            deletedTitle = bi(day.stops[idx].title, lang);
            day.stops.splice(idx, 1);
            reconcileDayTransits(day);
          }
        }
      }
    });
    resetPlaceSearchUi();
    appState.modal = { open: false, type: null, payload: null };
    renderApp();
    if (deletedTitle) {
      showToast(ui(lang, 'deletedUndoToast', { title: deletedTitle }), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    }
  } else if (act === 'delete-transit') {
    const p = appState.modal.payload;
    if (!p) return;
    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === p.dayId);
      if (!day || !Array.isArray(day.transitConnectors)) return;
      day.transitConnectors = day.transitConnectors.filter(
        (tc) => !(tc.fromId === p.fromId && tc.toId === p.toId)
      );
    });
    appState.modal = { open: false, type: null, payload: null };
    renderApp();
    showToast(ui(lang, 'deletedTransitUndoToast'), {
      undoAction: true,
      undoLabel: ui(lang, 'undoInlineBtn')
    });
  } else if (act === 'toggle-reorder') {
    appState.reorderMode = !appState.reorderMode;
    renderApp();
  } else if (act === 'move-up') {
    moveStopInDay(el.getAttribute('data-day'), Number(el.getAttribute('data-index')), -1);
  } else if (act === 'move-down') {
    moveStopInDay(el.getAttribute('data-day'), Number(el.getAttribute('data-index')), 1);
  } else if (act === 'resolve-conflict') {
    moveStopAcrossContainers(el.getAttribute('data-from'), el.getAttribute('data-stop-id'), el.getAttribute('data-to'));
  } else if (act === 'toggle-expand') {
    const sid = el.getAttribute('data-stop-id');
    appState.expandedStops[sid] = !appState.expandedStops[sid];
    renderApp();
  } else if (act === 'toggle-collapsed-stop') {
    const sid = el.getAttribute('data-stop-id');
    appState.expandedCollapsedStops[sid] = !appState.expandedCollapsedStops[sid];
    renderApp();
  } else if (act === 'toggle-optional-stop') {
    const sid = el.getAttribute('data-stop-id');
    appState.expandedOptionalStops[sid] = !appState.expandedOptionalStops[sid];
    renderApp();
  } else if (act === 'toggle-dir-item') {
    const sid = el.getAttribute('data-stop-id');
    appState.expandedDirItems[sid] = !appState.expandedDirItems[sid];
    renderApp();
  } else if (act === 'toggle-fallback') {
    const did = el.getAttribute('data-day');
    appState.expandedFallbacks[did] = !appState.expandedFallbacks[did];
    renderApp();
  } else if (act === 'set-status') {
    setStopStatus(el.getAttribute('data-day'), el.getAttribute('data-stop-id'), el.getAttribute('data-status'));
  } else if (act === 'copy') {
    const txt = el.getAttribute('data-text') || '';
    copyText(
      txt,
      () => showToast(`${ui(lang, 'copied')}: ${txt.slice(0, 28)}`),
      () => showToast(ui(lang, 'copyFailed'))
    );
  } else if (act === 'open-quick-insert') {
    appState.modal = {
      open: true,
      type: 'quick-insert',
      payload: {
        dayId: el.getAttribute('data-day'),
        insertIndex: Number(el.getAttribute('data-insert-index') || 0),
        startMin: Number(el.getAttribute('data-start-min') || 600),
        endMin: Number(el.getAttribute('data-end-min') || 660),
        fromId: el.getAttribute('data-from-id') || null,
        toId: el.getAttribute('data-to-id') || null,
        selectedCat: 'activity',
        showAll: false,
        insertAsConfirmed: true
      }
    };
    renderModal();
  } else if (act === 'quick-pick-dir') {
    const p = appState.modal.payload;
    const sid = el.getAttribute('data-stop-id');
    const sourceContainer = el.getAttribute('data-source-container') || 'unassigned';
    if (p && sid) {
      const confirmToggle = document.getElementById('qi-confirm-toggle');
      const asConfirmed = confirmToggle ? Boolean(confirmToggle.checked) : p.insertAsConfirmed !== false;
      await mutateActiveTrip((trip) => {
        const day = (trip.days || []).find((d) => d.id === p.dayId);
        if (!day) return;
        let stopToInsert = null;

        if (sourceContainer === 'hotel-base') {
          stopToInsert = createOccurrenceFromHotel(trip.hotel, {
            startMin: p.startMin,
            endMin: p.endMin,
            asConfirmed
          });
        } else if (sourceContainer === 'unassigned') {
          const idx = (trip.unassignedPlaces || []).findIndex((s) => s.id === sid);
          if (idx === -1) return;
          const [stop] = trip.unassignedPlaces.splice(idx, 1);
          if (asConfirmed) {
            stop.kind = stop.category === 'restaurant' ? 'meal' : (stop.category === 'other' ? 'logistics' : 'core');
          } else {
            stop.kind = 'optional';
          }
          if (typeof p.startMin === 'number') {
            stop.startMin = p.startMin;
            stop.endMin = typeof p.endMin === 'number' && p.endMin > p.startMin ? p.endMin : p.startMin + 60;
            stop.timeSlot = `${minutesToClock(stop.startMin)}–${minutesToClock(stop.endMin)}`;
          }
          stopToInsert = stop;
        } else {
          // Repeatable place: clone as a new linked occurrence (placeId) without removing the original!
          const srcDay = (trip.days || []).find((d) => d.id === sourceContainer);
          const srcStop = srcDay ? (srcDay.stops || []).find((s) => s.id === sid) : null;
          if (!srcStop) return;
          stopToInsert = createOccurrenceFromPlace(srcStop, {
            startMin: p.startMin,
            endMin: p.endMin,
            asConfirmed
          });
        }

        if (!stopToInsert) return;
        const pos = Math.min(Math.max(0, p.insertIndex), day.stops.length);
        day.stops.splice(pos, 0, stopToInsert);
        reconcileDayTransits(day);
      });
      appState.modal = { open: false, type: null, payload: null };
      renderApp();
      showToast(ui(lang, 'quickInserted'));
    }
  } else if (act === 'open-price') {
    appState.modal = {
      open: true,
      type: 'price',
      payload: {
        containerId: el.getAttribute('data-container'),
        stopId: el.getAttribute('data-stop-id')
      }
    };
    renderModal();
  } else if (act === 'save-price') {
    const p = appState.modal.payload;
    if (p) {
      const pVal = document.getElementById('pm-planned')?.value ?? '';
      const aVal = document.getElementById('pm-actual')?.value ?? '';
      const stVal = document.getElementById('pm-status')?.value ?? 'pay_on_site';
      const refVal = document.getElementById('pm-ref')?.value?.trim() ?? '';
      const noteVal = document.getElementById('pm-notes')?.value?.trim() ?? '';

      await mutateActiveTrip((trip) => {
        const day = (trip.days || []).find((d) => d.id === p.containerId);
        const stop = day ? (day.stops || []).find((s) => s.id === p.stopId) : null;
        if (!stop) return;
        stop.plannedCostLocal = pVal !== '' ? Number(pVal) : 0;
        stop.plannedCostHome = localToHome(trip, stop.plannedCostLocal);
        stop.actualCostLocal = aVal !== '' ? Number(aVal) : null;
        stop.actualCostHome = aVal !== '' ? localToHome(trip, Number(aVal)) : null;
        stop.costStatus = stVal;
        stop.bookingRef = refVal;
        stop.userNotes = noteVal;
      });
      appState.modal = { open: false, type: null, payload: null };
      renderApp();
    }
  } else if (act === 'close-modal') {
    const curPayload = appState.modal && appState.modal.payload;
    if (appState.modal && appState.modal.type === 'photo-crop' && curPayload && curPayload.returnModal) {
      appState.modal = deepClone(curPayload.returnModal);
      renderModal();
      return;
    }
    resetPlaceSearchUi();
    pendingImportInspection = null;
    appState.pendingActivityDraft = null;
    appState.modal = { open: false, type: null, payload: null };
    renderModal();
  } else if (act === 'open-sheet') {
    const sheetId = el.getAttribute('data-sheet');
    if (appState.sheet.open && appState.sheet.tab === sheetId) {
      appState.sheet.open = false;
    } else {
      appState.sheet.open = true;
      appState.sheet.tab = sheetId;
    }
    renderApp();
  } else if (act === 'switch-sheet') {
    appState.sheet.tab = el.getAttribute('data-sheet');
    renderApp();
  } else if (act === 'close-sheet') {
    appState.sheet.open = false;
    renderApp();
  } else if (act === 'toggle-todo') {
    const tid = el.getAttribute('data-id');
    await mutateActiveTrip((trip) => {
      const item = (trip.checklist || []).find((c) => c.id === tid);
      if (item) item.done = !item.done;
    });
  } else if (act === 'calc-preset') {
    const val = Number(el.getAttribute('data-val') || 0);
    await mutateActiveTrip(
      (trip) => {
        trip.calcLocalVal = val;
      },
      { recordHistory: false, markDirty: false }
    );
  } else if (act === 'save-fx') {
    const fxIn = document.getElementById('fx-rate-input');
    const newFx = Number(fxIn && fxIn.value);
    if (newFx > 0) {
      await mutateActiveTrip((trip) => {
        trip.fxRate = newFx;
      });
      showToast(ui(lang, 'fxUpdated'));
    }
  } else if (act === 'fetch-weather') {
    fetchLiveWeather();
  } else if (act === 'phrase-cat') {
    appState.phraseCat = el.getAttribute('data-cat') || 'all';
    renderApp();
  } else if (act === 'speak-phrase') {
    speakPhrase(el.getAttribute('data-text'));
  } else if (act === 'export-plan') {
    const trip = getActiveTrip();
    if (trip) {
      const res = await exportPlanOnly(trip);
      if (res && res.cancelled) return;
      showToast(ui(lang, res && res.method === 'share' ? 'exportSharedSuccess' : 'exportPlanSuccess'));
    }
  } else if (act === 'export-full') {
    const trip = getActiveTrip();
    if (trip) {
      await runFullBackupExport(trip, lang);
    }
  } else if (act === 'print-guide') {
    appState.sheet.open = false;
    renderApp();
    await triggerBrowserPrint();
  } else if (act === 'set-view-mode') {
    const mode = el.getAttribute('data-mode') === 'photo' ? 'photo' : 'text';
    appState.prefs.viewMode = mode;
    renderApp();
    savePrefs();
  } else if (act === 'set-photo-size') {
    const sz = el.getAttribute('data-size');
    if (['compact', 'medium', 'large'].includes(sz)) {
      appState.prefs.photoSize = sz;
      renderApp();
      savePrefs();
    }
  } else if (act === 'set-map-photo-size') {
    const sz = el.getAttribute('data-size');
    if (['compact', 'medium', 'large'].includes(sz)) {
      appState.prefs.mapPhotoSize = sz;
      renderApp();
      savePrefs();
    }
  } else if (act === 'set-photo-fit') {
    const slot = el.getAttribute('data-slot');
    const fit = el.getAttribute('data-fit') === 'fit' ? 'fit' : 'crop';
    if (['compact', 'medium', 'large', 'map'].includes(slot)) {
      if (!appState.prefs.photoFit || typeof appState.prefs.photoFit !== 'object') {
        appState.prefs.photoFit = { compact: 'crop', medium: 'crop', large: 'fit', map: 'crop' };
      }
      appState.prefs.photoFit[slot] = fit;
      renderApp();
      savePrefs();
    }
  } else if (act === 'open-photo-crop') {
    const trip = getActiveTrip();
    if (!trip) return;
    const targetKind = el.getAttribute('data-target-kind') || 'stop';
    const returnModal = appState.modal && appState.modal.open ? deepClone(appState.modal) : null;
    if (returnModal && returnModal.type === 'activity-editor') {
      captureActivityEditorDraftIfOpen();
    }

    let attachmentId = '';
    let existingCrop = null;
    const payload = { targetKind, returnModal, aspect: 'card' };

    if (targetKind === 'stop') {
      const containerId = el.getAttribute('data-container');
      const stopId = el.getAttribute('data-stop-id');
      const photoId = el.getAttribute('data-photo-id');
      const stop = containerId === 'hotel-base' ? trip.hotel : findStopByLocation(trip, containerId, stopId);
      const ph = stop && Array.isArray(stop.photos) ? stop.photos.find((x) => x.id === photoId) : null;
      if (!ph || !ph.attachmentId) return;
      attachmentId = ph.attachmentId;
      existingCrop = ph.crop || null;
      payload.containerId = containerId;
      payload.stopId = stopId;
      payload.photoId = photoId;
    } else if (targetKind === 'station' || targetKind === 'station-editor') {
      const dayId = el.getAttribute('data-day');
      const fromId = el.getAttribute('data-from-id');
      const toId = el.getAttribute('data-to-id');
      const role = el.getAttribute('data-role') === 'alighting' ? 'alighting' : 'boarding';
      const segIdxAttr = el.getAttribute('data-seg-idx');
      const segIdx = segIdxAttr !== '' && segIdxAttr != null ? Number(segIdxAttr) : null;
      payload.dayId = dayId;
      payload.fromId = fromId;
      payload.toId = toId;
      payload.role = role;
      payload.segIdx = Number.isFinite(segIdx) ? segIdx : null;
      if (targetKind === 'station-editor') {
        const prefix = role === 'alighting' ? 'te-alight' : 'te-board';
        attachmentId = document.getElementById(`${prefix}-photo-id`)?.value?.trim() || '';
        const rawCrop = document.getElementById(`${prefix}-photo-crop`)?.value?.trim() || '';
        try {
          existingCrop = rawCrop ? JSON.parse(rawCrop) : null;
        } catch {
          existingCrop = null;
        }
      } else {
        const day = (trip.days || []).find((d) => d.id === dayId);
        const tc = day && (day.transitConnectors || []).find((x) => x.fromId === fromId && x.toId === toId);
        const st = resolveStationObjOnTransit(tc, role, payload.segIdx);
        if (!st || !st.photoAttachmentId) return;
        attachmentId = st.photoAttachmentId;
        existingCrop = st.photoCrop || null;
      }
      if (!attachmentId) return;
    }

    await ensureMediaUrl(attachmentId).catch(() => {});
    payload.attachmentId = attachmentId;
    payload.crop = existingCrop ? { ...existingCrop } : { x: 50, y: 50, zoom: 1 };
    appState.modal = { open: true, type: 'photo-crop', payload };
    renderModal();
  } else if (act === 'crop-set-aspect') {
    if (appState.modal && appState.modal.type === 'photo-crop' && appState.modal.payload) {
      const asp = el.getAttribute('data-aspect') || 'card';
      appState.modal.payload.aspect = ['square', 'card', 'banner'].includes(asp) ? asp : 'card';
      renderModal();
    }
  } else if (act === 'crop-reset-auto') {
    if (appState.modal && appState.modal.type === 'photo-crop' && appState.modal.payload) {
      appState.modal.payload.crop = { x: 50, y: 50, zoom: 1 };
      const img = document.getElementById('crop-preview-img');
      const slider = document.getElementById('crop-zoom-slider');
      const readout = document.getElementById('crop-zoom-readout');
      if (img) img.style.cssText = 'object-position:50% 50%;transform:scale(1.00);transform-origin:50% 50%';
      if (slider) slider.value = '1.00';
      if (readout) readout.textContent = '1.00×';
      showToast(ui(lang, 'cropResetToast'));
    }
  } else if (act === 'save-photo-crop') {
    const p = appState.modal && appState.modal.type === 'photo-crop' ? appState.modal.payload : null;
    if (!p) return;
    const normCrop = normalizePhotoCrop(p.crop);
    await mutateActiveTrip((trip) => {
      if (p.targetKind === 'stop') {
        const stop = p.containerId === 'hotel-base' ? trip.hotel : findStopByLocation(trip, p.containerId, p.stopId);
        const ph = stop && Array.isArray(stop.photos) ? stop.photos.find((x) => x.id === p.photoId) : null;
        if (ph) ph.crop = normCrop;
      } else if (p.targetKind === 'station' || p.targetKind === 'station-editor') {
        const day = (trip.days || []).find((d) => d.id === p.dayId);
        const tc = day && (day.transitConnectors || []).find((x) => x.fromId === p.fromId && x.toId === p.toId);
        const st = resolveStationObjOnTransit(tc, p.role, p.segIdx);
        if (st) {
          st.photoCrop = normCrop;
          syncTransitTopToActivePlan(tc);
        }
      }
    });
    if (p.returnModal) {
      appState.modal = deepClone(p.returnModal);
    } else {
      appState.modal = { open: false, type: null, payload: null };
    }
    renderApp();
    showToast(normCrop ? ui(lang, 'cropSavedToast') : ui(lang, 'cropResetToast'));
  } else if (act === 'open-add-link') {
    closeAllSplitMapMenus();
    const trip = getActiveTrip();
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    const stop = findStopByLocation(trip, containerId, stopId);
    if (!stop) return;
    appState.modal = {
      open: true,
      type: 'add-link',
      payload: { containerId, stopId, stopTitle: bi(stop.title, lang) }
    };
    renderModal();
  } else if (act === 'ae-add-link-row') {
    appendEditorLinkRow('', '');
  } else if (act === 'ae-remove-link-row') {
    const row = el.closest('.ae-link-row');
    if (row) row.remove();
  } else if (act === 'trigger-stop-photo-upload') {
    pendingMediaTarget = {
      kind: 'photo',
      containerId: el.getAttribute('data-container'),
      stopId: el.getAttribute('data-stop-id')
    };
    const inp = document.getElementById('stop-photo-input');
    if (inp) {
      inp.value = '';
      inp.click();
    }
  } else if (act === 'paste-stop-photo') {
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    const res = await readImageFromClipboard();
    if (res.ok && res.blob) {
      await addStopPhotosFromBlobs(containerId, stopId, [res.blob]);
    } else {
      showToast(
        ui(
          lang,
          res.reason === 'denied'
            ? 'clipboardDenied'
            : res.reason === 'no_image'
              ? 'clipboardNoImage'
              : 'clipboardUnsupported'
        )
      );
    }
  } else if (act === 'set-stop-cover') {
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    const photoId = el.getAttribute('data-photo-id');
    await mutateActiveTrip((trip) => {
      const stop = findStopByLocation(trip, containerId, stopId);
      if (!stop || !Array.isArray(stop.photos)) return;
      stop.photos.forEach((ph) => {
        ph.isCover = ph.id === photoId;
      });
    });
    showToast(ui(lang, 'coverUpdatedToast'));
  } else if (act === 'remove-stop-photo') {
    // Undo-safe: unlink photo reference only; keep blob in IndexedDB so Undo restores it
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    const photoId = el.getAttribute('data-photo-id');
    await mutateActiveTrip((trip) => {
      const stop = findStopByLocation(trip, containerId, stopId);
      if (!stop || !Array.isArray(stop.photos)) return;
      stop.photos = stop.photos.filter((ph) => ph.id !== photoId);
      if (stop.photos.length && !stop.photos.some((ph) => ph.isCover)) {
        stop.photos[0].isCover = true;
      }
    });
    showToast(ui(lang, 'photoRemovedToast'), { undoAction: true, undoLabel: ui(lang, 'undoInlineBtn') });
  } else if (act === 'open-stop-photo-viewer') {
    const trip = getActiveTrip();
    const containerId = el.getAttribute('data-container');
    const stop = containerId === 'hotel-base'
      ? (trip && trip.hotel)
      : findStopByLocation(trip, containerId, el.getAttribute('data-stop-id'));
    if (!stop || !Array.isArray(stop.photos) || !stop.photos.length) return;
    const attId = el.getAttribute('data-attachment-id');
    const idx = Math.max(0, stop.photos.findIndex((p) => p.attachmentId === attId));
    await openMediaOverlay({
      type: 'image',
      title: bi(stop.title || stop.name, lang),
      items: stop.photos.map((p, i) => ({
        attachmentId: p.attachmentId,
        label: p.caption || (p.isCover ? ui(lang, 'coverBadge') : `#${i + 1}`)
      })),
      index: idx
    });
  } else if (act === 'trigger-stop-pdf-upload') {
    pendingMediaTarget = {
      kind: 'pdf',
      containerId: el.getAttribute('data-container'),
      stopId: el.getAttribute('data-stop-id')
    };
    const inp = document.getElementById('stop-pdf-input');
    if (inp) {
      inp.value = '';
      inp.click();
    }
  } else if (act === 'open-pdf' || act === 'download-pdf') {
    const attId = el.getAttribute('data-attachment-id');
    const name = el.getAttribute('data-name') || 'document.pdf';
    const res = await openPdfAttachment(attId, name, { forceDownload: act === 'download-pdf' });
    if (!res.ok) showToast(ui(lang, 'pdfMissingToast'));
  } else if (act === 'rename-pdf') {
    const trip = getActiveTrip();
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    const pdfId = el.getAttribute('data-pdf-id');
    const stop = findStopByLocation(trip, containerId, stopId);
    const target = stop && (stop.attachments || []).find((a) => a.id === pdfId);
    if (!target) return;
    const nextName = window.prompt(ui(lang, 'renamePdfPrompt'), target.name || '');
    if (nextName && nextName.trim()) {
      await mutateActiveTrip((t) => {
        const s = findStopByLocation(t, containerId, stopId);
        const a = s && (s.attachments || []).find((x) => x.id === pdfId);
        if (a) a.name = nextName.trim();
      });
      showToast(ui(lang, 'pdfRenamedToast'));
    }
  } else if (act === 'remove-pdf') {
    // Undo-safe: unlink PDF reference only; keep IndexedDB blob intact for Undo
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    const pdfId = el.getAttribute('data-pdf-id');
    await mutateActiveTrip((trip) => {
      const stop = findStopByLocation(trip, containerId, stopId);
      if (!stop || !Array.isArray(stop.attachments)) return;
      stop.attachments = stop.attachments.filter((a) => a.id !== pdfId);
    });
    showToast(ui(lang, 'pdfRemovedToast'), { undoAction: true, undoLabel: ui(lang, 'undoInlineBtn') });
  } else if (act === 'trigger-stop-qr-upload') {
    pendingMediaTarget = {
      kind: 'qr',
      containerId: el.getAttribute('data-container'),
      stopId: el.getAttribute('data-stop-id')
    };
    const inp = document.getElementById('stop-qr-input');
    if (inp) {
      inp.value = '';
      inp.click();
    }
  } else if (act === 'paste-stop-qr') {
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    const res = await readImageFromClipboard();
    if (res.ok && res.blob) {
      await addStopQrsFromBlobs(containerId, stopId, [res.blob]);
    } else {
      showToast(
        ui(
          lang,
          res.reason === 'denied'
            ? 'clipboardDenied'
            : res.reason === 'no_image'
              ? 'clipboardNoImage'
              : 'clipboardUnsupported'
        )
      );
    }
  } else if (act === 'remove-stop-qr') {
    // Undo-safe: unlink QR reference only; keep IndexedDB blob intact for Undo
    const containerId = el.getAttribute('data-container');
    const stopId = el.getAttribute('data-stop-id');
    const qrId = el.getAttribute('data-qr-id');
    await mutateActiveTrip((trip) => {
      const stop = findStopByLocation(trip, containerId, stopId);
      if (!stop || !Array.isArray(stop.qrCodes)) return;
      stop.qrCodes = stop.qrCodes.filter((q) => q.id !== qrId);
    });
    showToast(ui(lang, 'qrRemovedToast'), { undoAction: true, undoLabel: ui(lang, 'undoInlineBtn') });
  } else if (act === 'open-qr-viewer') {
    const trip = getActiveTrip();
    const stop = findStopByLocation(trip, el.getAttribute('data-container'), el.getAttribute('data-stop-id'));
    if (!stop || !Array.isArray(stop.qrCodes) || !stop.qrCodes.length) return;
    const qrIdx = Number(el.getAttribute('data-qr-index') || 0);
    await openMediaOverlay({
      type: 'qr',
      title: bi(stop.title, lang),
      items: stop.qrCodes.map((q, i) => ({
        attachmentId: q.attachmentId,
        label: q.label || `QR #${i + 1}`
      })),
      index: qrIdx
    });
  } else if (act === 'trigger-transit-img-upload') {
    pendingMediaTarget = {
      kind: 'transit',
      dayId: el.getAttribute('data-day'),
      fromId: el.getAttribute('data-from-id'),
      toId: el.getAttribute('data-to-id')
    };
    const inp = document.getElementById('transit-img-input');
    if (inp) {
      inp.value = '';
      inp.click();
    }
  } else if (act === 'paste-transit-img') {
    const dayId = el.getAttribute('data-day');
    const fromId = el.getAttribute('data-from-id');
    const toId = el.getAttribute('data-to-id');
    const res = await readImageFromClipboard();
    if (res.ok && res.blob) {
      await addTransitImagesFromBlobs(dayId, fromId, toId, [res.blob]);
    } else {
      showToast(
        ui(
          lang,
          res.reason === 'denied'
            ? 'clipboardDenied'
            : res.reason === 'no_image'
              ? 'clipboardNoImage'
              : 'clipboardUnsupported'
        )
      );
    }
  } else if (act === 'remove-transit-image') {
    // Undo-safe: unlink transit route image reference only; keep IndexedDB blob intact for Undo
    const dayId = el.getAttribute('data-day');
    const fromId = el.getAttribute('data-from-id');
    const toId = el.getAttribute('data-to-id');
    const imgId = el.getAttribute('data-img-id');
    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === dayId);
      const tc = day && (day.transitConnectors || []).find((x) => x.fromId === fromId && x.toId === toId);
      if (tc && Array.isArray(tc.routeImages)) {
        tc.routeImages = tc.routeImages.filter((r) => r.id !== imgId);
        syncTransitTopToActivePlan(tc);
      }
      const p = appState.modal && appState.modal.open && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
      if (p && Array.isArray(p.plansDraft) && p.plansDraft.length) {
        const curPlan = p.plansDraft[p.editPlanIndex || 0];
        if (curPlan && Array.isArray(curPlan.routeImages)) {
          curPlan.routeImages = curPlan.routeImages.filter((r) => r.id !== imgId);
        }
      }
    });
    showToast(ui(lang, 'routeImgRemovedToast'), { undoAction: true, undoLabel: ui(lang, 'undoInlineBtn') });
  } else if (act === 'open-transit-image-viewer') {
    const trip = getActiveTrip();
    const dayId = el.getAttribute('data-day');
    const fromId = el.getAttribute('data-from-id');
    const toId = el.getAttribute('data-to-id');
    const idx = Number(el.getAttribute('data-index') || 0);
    const day = trip && (trip.days || []).find((d) => d.id === dayId);
    const tc = day && (day.transitConnectors || []).find((x) => x.fromId === fromId && x.toId === toId);
    if (!tc || !Array.isArray(tc.routeImages) || !tc.routeImages.length) return;
    await openMediaOverlay({
      type: 'image',
      title: bi(tc.text, lang) || ui(lang, 'transitRouteImgTitle'),
      items: tc.routeImages.map((r, i) => ({
        attachmentId: r.attachmentId,
        label: r.caption || `${ui(lang, 'viewRouteImgChip')} #${i + 1}`
      })),
      index: idx
    });
  } else if (act === 'trigger-transit-pdf-upload') {
    pendingMediaTarget = {
      kind: 'transit-pdf',
      dayId: el.getAttribute('data-day'),
      fromId: el.getAttribute('data-from-id'),
      toId: el.getAttribute('data-to-id')
    };
    const inp = document.getElementById('transit-pdf-input');
    if (inp) {
      inp.value = '';
      inp.click();
    }
  } else if (act === 'rename-transit-pdf') {
    const trip = getActiveTrip();
    const dayId = el.getAttribute('data-day');
    const fromId = el.getAttribute('data-from-id');
    const toId = el.getAttribute('data-to-id');
    const pdfId = el.getAttribute('data-pdf-id');
    const day = trip && (trip.days || []).find((d) => d.id === dayId);
    const tc = day && (day.transitConnectors || []).find((x) => x.fromId === fromId && x.toId === toId);
    const target = tc && (tc.attachments || []).find((a) => a.id === pdfId);
    if (!target) return;
    const nextName = window.prompt(ui(lang, 'renamePdfPrompt'), target.name || '');
    if (nextName && nextName.trim()) {
      await mutateActiveTrip((t) => {
        const d = (t.days || []).find((x) => x.id === dayId);
        const conn = d && (d.transitConnectors || []).find((x) => x.fromId === fromId && x.toId === toId);
        const att = conn && (conn.attachments || []).find((x) => x.id === pdfId);
        if (att) {
          att.name = nextName.trim();
          syncTransitTopToActivePlan(conn);
        }
        const p = appState.modal && appState.modal.open && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
        if (p && Array.isArray(p.plansDraft) && p.plansDraft.length) {
          const curPlan = p.plansDraft[p.editPlanIndex || 0];
          const pAtt = curPlan && (curPlan.attachments || []).find((x) => x.id === pdfId);
          if (pAtt) pAtt.name = nextName.trim();
        }
      });
      showToast(ui(lang, 'pdfRenamedToast'));
    }
  } else if (act === 'remove-transit-pdf') {
    // Undo-safe: unlink PDF reference only; keep IndexedDB blob intact for Undo
    const dayId = el.getAttribute('data-day');
    const fromId = el.getAttribute('data-from-id');
    const toId = el.getAttribute('data-to-id');
    const pdfId = el.getAttribute('data-pdf-id');
    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === dayId);
      const tc = day && (day.transitConnectors || []).find((x) => x.fromId === fromId && x.toId === toId);
      if (tc && Array.isArray(tc.attachments)) {
        tc.attachments = tc.attachments.filter((a) => a.id !== pdfId);
        syncTransitTopToActivePlan(tc);
      }
      const p = appState.modal && appState.modal.open && appState.modal.type === 'transit-editor' ? appState.modal.payload : null;
      if (p && Array.isArray(p.plansDraft) && p.plansDraft.length) {
        const curPlan = p.plansDraft[p.editPlanIndex || 0];
        if (curPlan && Array.isArray(curPlan.attachments)) {
          curPlan.attachments = curPlan.attachments.filter((a) => a.id !== pdfId);
        }
      }
    });
    showToast(ui(lang, 'transitPdfRemovedToast'), { undoAction: true, undoLabel: ui(lang, 'undoInlineBtn') });
  } else if (act === 'trigger-station-photo-upload') {
    const segIdxAttr = el.getAttribute('data-seg-idx');
    const segIdx = segIdxAttr !== '' && segIdxAttr != null ? Number(segIdxAttr) : null;
    pendingMediaTarget = {
      kind: 'station-photo',
      dayId: el.getAttribute('data-day'),
      fromId: el.getAttribute('data-from-id'),
      toId: el.getAttribute('data-to-id'),
      role: el.getAttribute('data-role') || 'boarding',
      segIdx: Number.isFinite(segIdx) ? segIdx : null
    };
    const inp = document.getElementById('station-photo-input');
    if (inp) {
      inp.value = '';
      inp.click();
    }
  } else if (act === 'paste-station-photo') {
    const dayId = el.getAttribute('data-day');
    const fromId = el.getAttribute('data-from-id');
    const toId = el.getAttribute('data-to-id');
    const role = el.getAttribute('data-role') === 'alighting' ? 'alighting' : 'boarding';
    const segIdxAttr = el.getAttribute('data-seg-idx');
    const segIdx = segIdxAttr !== '' && segIdxAttr != null ? Number(segIdxAttr) : null;
    const res = await readImageFromClipboard();
    if (res.ok && res.blob) {
      await setStationPhotoFromBlob(dayId, fromId, toId, role, res.blob, Number.isFinite(segIdx) ? segIdx : null);
    } else {
      showToast(
        ui(
          lang,
          res.reason === 'denied'
            ? 'clipboardDenied'
            : res.reason === 'no_image'
              ? 'clipboardNoImage'
              : 'clipboardUnsupported'
        )
      );
    }
  } else if (act === 'remove-station-photo') {
    // Undo-safe unlink: keep blob in IndexedDB so Undo restores it cleanly
    const dayId = el.getAttribute('data-day');
    const fromId = el.getAttribute('data-from-id');
    const toId = el.getAttribute('data-to-id');
    const role = el.getAttribute('data-role') === 'alighting' ? 'alighting' : 'boarding';
    const segIdxAttr = el.getAttribute('data-seg-idx');
    const segIdx = segIdxAttr !== '' && segIdxAttr != null ? Number(segIdxAttr) : null;
    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === dayId);
      const tc = day && (day.transitConnectors || []).find((x) => x.fromId === fromId && x.toId === toId);
      const st = resolveStationObjOnTransit(tc, role, Number.isFinite(segIdx) ? segIdx : null);
      if (st) {
        st.photoAttachmentId = '';
        syncTransitTopToActivePlan(tc);
      }
    });
    showToast(ui(lang, 'stationPhotoRemovedToast'), { undoAction: true, undoLabel: ui(lang, 'undoInlineBtn') });
  } else if (act === 'open-station-media-viewer') {
    const trip = getActiveTrip();
    const dayId = el.getAttribute('data-day');
    const fromId = el.getAttribute('data-from-id');
    const toId = el.getAttribute('data-to-id');
    const role = el.getAttribute('data-role') === 'alighting' ? 'alighting' : 'boarding';
    const segIdxAttr = el.getAttribute('data-seg-idx');
    const segIdx = segIdxAttr !== '' && segIdxAttr != null ? Number(segIdxAttr) : null;
    const idx = Number(el.getAttribute('data-index') || 0);
    const day = trip && (trip.days || []).find((d) => d.id === dayId);
    const tc = day && (day.transitConnectors || []).find((x) => x.fromId === fromId && x.toId === toId);
    if (!tc) return;
    const st = resolveStationObjOnTransit(tc, role, Number.isFinite(segIdx) ? segIdx : null);
    const items = [];
    if (st && st.photoAttachmentId) {
      items.push({
        attachmentId: st.photoAttachmentId,
        label: st.name ? `${st.name} · ${ui(lang, 'stationPhotoLabel')}` : ui(lang, 'stationPhotoLabel')
      });
    }
    (tc.routeImages || []).forEach((r, rIdx) => {
      if (r && r.attachmentId) {
        items.push({
          attachmentId: r.attachmentId,
          label: r.caption || `${ui(lang, 'stationRouteImgLabel')} #${rIdx + 1}`
        });
      }
    });
    if (!items.length) return;
    await openMediaOverlay({
      type: 'image',
      title: (st && st.name) || ui(lang, 'stationPhotoLabel'),
      items,
      index: idx
    });
  } else if (act === 'te-find-station') {
    const trip = getActiveTrip();
    const which = el.getAttribute('data-which') === 'alight' ? 'alight' : 'board';
    const nameEl = document.getElementById(which === 'board' ? 'te-board-name' : 'te-alight-name');
    const coordsEl = document.getElementById(which === 'board' ? 'te-board-coords' : 'te-alight-coords');
    const query = nameEl ? nameEl.value.trim() : '';
    if (!trip || !query) {
      showToast(ui(lang, 'stationNotFoundToast'));
      return;
    }
    el.disabled = true;
    const prevHtml = el.innerHTML;
    el.textContent = ui(lang, 'autoFindSearching');
    try {
      const res = await searchPlaces(query, trip, appState.places, { limit: 3 });
      const top = res && Array.isArray(res.results) ? res.results[0] : null;
      if (top && isValidLatLng(top.lat, top.lng)) {
        if (coordsEl) coordsEl.value = `${top.lat.toFixed(6)}, ${top.lng.toFixed(6)}`;
        showToast(ui(lang, 'stationFoundToast', { name: top.name }));
      } else {
        showToast(ui(lang, 'stationNotFoundToast'));
      }
    } catch {
      showToast(ui(lang, 'stationNotFoundToast'));
    } finally {
      el.disabled = false;
      el.innerHTML = prevHtml;
    }
  } else if (act === 'close-overlay') {
    appState.overlay = { open: false, type: null, title: '', items: [], index: 0, zoom: 1 };
    renderMediaOverlay();
  } else if (act === 'overlay-prev') {
    if (appState.overlay.open && appState.overlay.items.length > 1) {
      appState.overlay.index = (appState.overlay.index - 1 + appState.overlay.items.length) % appState.overlay.items.length;
      appState.overlay.zoom = 1;
      renderMediaOverlay();
    }
  } else if (act === 'overlay-next') {
    if (appState.overlay.open && appState.overlay.items.length > 1) {
      appState.overlay.index = (appState.overlay.index + 1) % appState.overlay.items.length;
      appState.overlay.zoom = 1;
      renderMediaOverlay();
    }
  } else if (act === 'overlay-zoom-in') {
    appState.overlay.zoom = Math.min(4, Number((appState.overlay.zoom + 0.35).toFixed(2)));
    renderMediaOverlay();
  } else if (act === 'overlay-zoom-out') {
    appState.overlay.zoom = Math.max(0.6, Number((appState.overlay.zoom - 0.35).toFixed(2)));
    renderMediaOverlay();
  } else if (act === 'overlay-zoom-reset') {
    appState.overlay.zoom = 1;
    renderMediaOverlay();
  } else if (act === 'ai-chip') {
    appState.sheet.aiPrompt = el.getAttribute('data-text') || '';
    const ta = document.getElementById('ai-prompt-input');
    if (ta) ta.value = appState.sheet.aiPrompt;
  } else if (act === 'ai-ask') {
    const keyEl = document.getElementById('ai-key-input');
    const capEl = document.getElementById('ai-cap-input');
    const promptEl = document.getElementById('ai-prompt-input');
    if (keyEl) appState.ai.apiKey = keyEl.value.trim();
    if (capEl && Number(capEl.value) > 0) appState.ai.spendCapHkd = Number(capEl.value);
    await saveAiState();
    callGeminiAssistant(promptEl ? promptEl.value : appState.sheet.aiPrompt);
  } else if (act === 'ai-reset-spend') {
    appState.ai.totalUsd = 0;
    appState.ai.sessionUsd = 0;
    appState.ai.calls = 0;
    await saveAiState();
    renderApp();
  }
});

document.addEventListener('change', async (ev) => {
  const t = ev.target;
  if (!t) return;
  const lang = appState.prefs.lang;

  if (t.getAttribute('data-action') === 'move-day-select') {
    const to = t.value;
    if (to) {
      moveStopAcrossContainers(t.getAttribute('data-from'), t.getAttribute('data-stop-id'), to);
    }
  } else if (t.getAttribute('data-action') === 'add-place-occurrence') {
    const targetDayId = t.value;
    const srcContainer = t.getAttribute('data-source-container');
    const stopId = t.getAttribute('data-stop-id');
    t.value = '';
    if (!targetDayId || !stopId) return;
    let addedDayLabel = '';
    await mutateActiveTrip((trip) => {
      const targetDay = (trip.days || []).find((d) => d.id === targetDayId);
      if (!targetDay) return;
      let occ = null;
      if (srcContainer === 'hotel-base') {
        occ = createOccurrenceFromHotel(trip.hotel, { asConfirmed: true });
      } else {
        const srcStop = findStopByLocation(trip, srcContainer, stopId);
        if (!srcStop) return;
        occ = createOccurrenceFromPlace(srcStop, { asConfirmed: true });
      }
      if (!occ) return;
      targetDay.stops.push(occ);
      reconcileDayTransits(targetDay);
      addedDayLabel = `${ui(lang, 'dayPrefix')}${targetDay.dayNumber}${ui(lang, 'daySuffix')}`;
    });
    if (addedDayLabel) {
      showToast(ui(lang, 'visitAddedToast', { day: addedDayLabel }), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    }
  } else if (t.classList && t.classList.contains('da-type-select')) {
    const prefix = t.getAttribute('data-prefix') || 'da-start';
    const val = t.value;
    const customWrap = document.getElementById(`${prefix}-custom-wrap`);
    const timeWrap = document.getElementById(`${prefix}-time-wrap`);
    if (customWrap) {
      customWrap.style.display = (val === 'home' || val === 'airport' || val === 'station' || val === 'custom') ? 'flex' : 'none';
    }
    if (timeWrap) {
      timeWrap.style.display = val === 'none' ? 'none' : 'flex';
    }
  } else if (t.name === 'kml-home-scope') {
    if (appState.modal.type === 'kml-export' && appState.modal.payload) {
      appState.modal.payload.includeHomeFolder = t.value === 'with-home';
      renderModal();
    }
  } else if (t.classList && t.classList.contains('te-seg-min')) {
    recalcTransitSegmentsTotal();
  } else if (t.classList && t.classList.contains('te-seg-mode')) {
    const row = t.closest('.te-seg-row');
    if (row) {
      const isVeh = isVehicleTransitMode(t.value);
      const toggleBtn = row.querySelector('.te-seg-stops-toggle');
      const panel = row.querySelector('.te-seg-stops-panel');
      const ridePanel = row.querySelector('.te-seg-ride-panel');
      if (toggleBtn) toggleBtn.hidden = !isVeh;
      if (ridePanel) ridePanel.hidden = !isVeh;
      if (panel && !isVeh) {
        panel.hidden = true;
        if (toggleBtn) toggleBtn.classList.remove('is-open');
      }
    }
  } else if (t.id === 'global-import-input' && t.files && t.files[0]) {
    const file = t.files[0];
    let showedLargeImportNotice = false;
    const preReadAdvisory = /\.tsbackup\.json$/i.test(String(file.name || ''))
      ? getBackupSizeAdvisory(file.size)
      : { isLarge: false, sizeMb: 0 };
    if (preReadAdvisory.isLarge) {
      showedLargeImportNotice = true;
      showToast(ui(lang, 'backupLargeImportAdvisory', { mb: preReadAdvisory.sizeMb }), { durationMs: 6500 });
    }
    const handleImportText = async (text) => {
      try {
        const inspected = inspectBackupText(String(text || ''), { fileSizeBytes: file.size });
        if (inspected.largeBackupAdvisory && inspected.largeBackupAdvisory.isLarge && !showedLargeImportNotice) {
          showedLargeImportNotice = true;
          showToast(ui(lang, 'backupLargeImportAdvisory', { mb: inspected.largeBackupAdvisory.sizeMb }), { durationMs: 6500 });
        }
        if (inspected.existingTrip) {
          pendingImportInspection = inspected;
          appState.modal = {
            open: true,
            type: 'import-conflict',
            payload: {
              kind: inspected.kind,
              targetTripId: inspected.targetTripId,
              existingTitle: bi(inspected.existingTrip.title, lang) || inspected.targetTripId,
              attachmentCount: inspected.bundledAttachments.length
            }
          };
          renderModal();
          return;
        }
        const res = await commitImportedBackup(inspected, { mode: 'new' });
        appState.sheet.open = false;
        if (inspected.largeBackupAdvisory && inspected.largeBackupAdvisory.isLarge) {
          showToast(ui(lang, 'backupLargeImportDoneAdvisory', { mb: inspected.largeBackupAdvisory.sizeMb }), { durationMs: 6500 });
        } else {
          showToast(ui(lang, 'importSuccess'));
        }
        await openTripById(res.trip.id);
      } catch (err) {
        const msg = err && /media|attachment|verification/i.test(String(err.message || ''))
          ? ui(lang, 'importMediaVerifyError')
          : ui(lang, 'importError');
        showToast(msg, { durationMs: 3600 });
      }
    };
    if (typeof file.text === 'function') {
      file.text().then(handleImportText).catch(() => showToast(ui(lang, 'importError')));
    } else {
      const reader = new FileReader();
      reader.onload = () => handleImportText(String(reader.result || ''));
      reader.onerror = () => showToast(ui(lang, 'importError'));
      reader.readAsText(file);
    }
  } else if (t.id === 'stop-photo-input' && t.files && t.files.length && pendingMediaTarget) {
    const files = Array.from(t.files);
    const { containerId, stopId } = pendingMediaTarget;
    pendingMediaTarget = null;
    await addStopPhotosFromBlobs(containerId, stopId, files);
  } else if (t.id === 'stop-pdf-input' && t.files && t.files.length && pendingMediaTarget) {
    const files = Array.from(t.files);
    const { containerId, stopId } = pendingMediaTarget;
    pendingMediaTarget = null;
    await addStopPdfsFromFiles(containerId, stopId, files);
  } else if (t.id === 'stop-qr-input' && t.files && t.files.length && pendingMediaTarget) {
    const files = Array.from(t.files);
    const { containerId, stopId } = pendingMediaTarget;
    pendingMediaTarget = null;
    await addStopQrsFromBlobs(containerId, stopId, files);
  } else if (t.id === 'transit-img-input' && t.files && t.files.length && pendingMediaTarget) {
    const files = Array.from(t.files);
    const { dayId, fromId, toId } = pendingMediaTarget;
    pendingMediaTarget = null;
    await addTransitImagesFromBlobs(dayId, fromId, toId, files);
  } else if (t.id === 'transit-pdf-input' && t.files && t.files.length && pendingMediaTarget) {
    const files = Array.from(t.files);
    const { dayId, fromId, toId } = pendingMediaTarget;
    pendingMediaTarget = null;
    await addTransitPdfsFromFiles(dayId, fromId, toId, files);
  } else if (t.id === 'station-photo-input' && t.files && t.files[0] && pendingMediaTarget) {
    const file = t.files[0];
    const target = pendingMediaTarget;
    pendingMediaTarget = null;
    if (target.kind === 'station-editor-photo') {
      const trip = getActiveTrip();
      if (trip) {
        try {
          const meta = await saveImageAttachment(trip.id, file, { kind: 'photo', name: file.name || '' });
          updateTransitStationPhotoPreview(target.which, meta.attachmentId, null);
          showToast(ui(lang, 'stationPhotoAddedToast'));
        } catch {
          showToast(ui(lang, 'saveFailedToast'));
        }
      }
    } else {
      await setStationPhotoFromBlob(target.dayId, target.fromId, target.toId, target.role, file, target.segIdx ?? null);
    }
  } else if (t.id === 'qi-confirm-toggle') {
    if (appState.modal.type === 'quick-insert' && appState.modal.payload) {
      appState.modal.payload.insertAsConfirmed = Boolean(t.checked);
    }
  } else if (t.id === 'default-map-select') {
    await mutateActiveTrip((trip) => {
      trip.defaultMapProvider = t.value;
    });
  } else if (t.id === 'pref-enable-manual-crop') {
    appState.prefs.enableManualCrop = Boolean(t.checked);
    appState.prefs.manualCropTouched = true;
    await savePrefs();
    renderApp();
  } else if (t.id === 'pref-show-header-photo-size') {
    appState.prefs.showHeaderPhotoSize = Boolean(t.checked);
    await savePrefs();
    renderApp();
  } else if (t.id === 'transit-ai-key') {
    appState.transitAi.apiKey = t.value.trim();
    await saveTransitAiState();
    showToast(ui(lang, 'transitAiSettingsSaved'));
  } else if (t.id === 'transit-ai-model') {
    appState.transitAi.model = t.value.trim() || 'gemini-3.5-flash-lite';
    await saveTransitAiState();
    showToast(ui(lang, 'transitAiSettingsSaved'));
  } else if (t.id === 'transit-ai-grounding') {
    appState.transitAi.useSearchGrounding = Boolean(t.checked);
    await saveTransitAiState();
    showToast(ui(lang, 'transitAiSettingsSaved'));
  } else if (t.id === 'te-ai-pref') {
    appState.transitAi.routePref = t.value || 'fastest';
    await saveTransitAiState();
  } else if (t.id === 'ai-key-input') {
    appState.ai.apiKey = t.value.trim();
    await saveAiState();
  } else if (t.id === 'ai-cap-input' && Number(t.value) > 0) {
    appState.ai.spendCapHkd = Number(t.value);
    await saveAiState();
    renderApp();
  } else if (t.id === 'places-use-google') {
    appState.places.useGooglePlaces = Boolean(t.checked);
    await savePlacesState();
    showToast(ui(lang, 'placesSettingsSaved'));
  } else if (t.id === 'places-google-key') {
    appState.places.googleApiKey = t.value.trim();
    await savePlacesState();
    showToast(ui(lang, 'placesSettingsSaved'));
  } else if (t.id === 'routes-use-google') {
    appState.places.useGoogleRoutes = Boolean(t.checked);
    await savePlacesState();
    showToast(ui(lang, 'placesSettingsSaved'));
  } else if (t.id === 'routes-google-key') {
    appState.places.googleRoutesApiKey = t.value.trim();
    await savePlacesState();
    showToast(ui(lang, 'placesSettingsSaved'));
  } else if (t.id === 'ae-start') {
    syncClockDurationFields('ae-start', 'ae-end', 'ae-duration', 'start');
  } else if (t.id === 'ae-end') {
    syncClockDurationFields('ae-start', 'ae-end', 'ae-duration', 'end');
  } else if (t.id === 'ae-duration') {
    syncClockDurationFields('ae-start', 'ae-end', 'ae-duration', 'duration');
  } else if (t.id === 'te-start') {
    syncClockDurationFields('te-start', 'te-end', 'te-duration', 'start');
  } else if (t.id === 'te-end') {
    syncClockDurationFields('te-start', 'te-end', 'te-duration', 'end');
  } else if (t.id === 'te-duration') {
    syncClockDurationFields('te-start', 'te-end', 'te-duration', 'duration');
  }
});

document.addEventListener('input', (ev) => {
  const t = ev.target;
  const trip = getActiveTrip();
  if (!t || !trip) return;

  if (t.id === 'calc-local-input') {
    const lv = Number(t.value || 0);
    trip.calcLocalVal = lv;
    const homeIn = document.getElementById('calc-home-input');
    if (homeIn) homeIn.value = localToHome(trip, lv).toFixed(2);
  } else if (t.id === 'calc-home-input') {
    const hv = Number(t.value || 0);
    const lv2 = homeToLocal(trip, hv);
    trip.calcLocalVal = lv2;
    const localIn = document.getElementById('calc-local-input');
    if (localIn) localIn.value = Math.round(lv2);
  } else if (t.id === 'ai-prompt-input') {
    appState.sheet.aiPrompt = t.value;
  } else if (t.id === 'ae-place-search') {
    refreshEditorGoogleMapsLink();
    schedulePlaceSearch(t.value);
  } else if (t.id === 'ae-title' || t.id === 'ae-native-name' || t.id === 'ae-native-addr') {
    refreshEditorGoogleMapsLink();
  } else if (t.id === 'ae-duration') {
    syncClockDurationFields('ae-start', 'ae-end', 'ae-duration', 'duration');
  } else if (t.id === 'te-duration') {
    syncClockDurationFields('te-start', 'te-end', 'te-duration', 'duration');
  } else if (t.id === 'te-text') {
    t.removeAttribute('data-autofilled');
  } else if (t.id === 'te-board-name') {
    refreshTransitStationGImagesLink('board');
    scheduleStationSearch('board', t.value);
  } else if (t.id === 'te-board-native') {
    refreshTransitStationGImagesLink('board');
  } else if (t.id === 'te-alight-name') {
    refreshTransitStationGImagesLink('alight');
    scheduleStationSearch('alight', t.value);
  } else if (t.id === 'te-alight-native') {
    refreshTransitStationGImagesLink('alight');
  } else if (t.id === 'te-fare-local') {
    const prev = document.getElementById('te-fare-home-preview');
    if (prev) prev.textContent = formatFareHomePreview(trip, t.value);
  } else if (t.id === 'crop-zoom-slider') {
    if (appState.modal && appState.modal.type === 'photo-crop' && appState.modal.payload) {
      const z = Math.max(1, Math.min(2.5, Number(t.value) || 1));
      const crop = appState.modal.payload.crop || { x: 50, y: 50, zoom: 1 };
      crop.zoom = Math.round(z * 100) / 100;
      appState.modal.payload.crop = crop;
      const img = document.getElementById('crop-preview-img');
      const readout = document.getElementById('crop-zoom-readout');
      if (img) img.style.cssText = `object-position:${crop.x}% ${crop.y}%;transform:scale(${crop.zoom.toFixed(2)});transform-origin:${crop.x}% ${crop.y}%`;
      if (readout) readout.textContent = `${crop.zoom.toFixed(2)}×`;
    }
  } else if (t.classList && t.classList.contains('te-seg-min')) {
    recalcTransitSegmentsTotal();
  } else if (t.classList && t.classList.contains('te-seg-mode')) {
    const row = t.closest('.te-seg-row');
    if (row) {
      const isVeh = isVehicleTransitMode(t.value);
      const toggleBtn = row.querySelector('.te-seg-stops-toggle');
      const panel = row.querySelector('.te-seg-stops-panel');
      if (toggleBtn) toggleBtn.hidden = !isVeh;
      if (panel && !isVeh) {
        panel.hidden = true;
        if (toggleBtn) toggleBtn.classList.remove('is-open');
      }
    }
  }
});

document.addEventListener('paste', async (ev) => {
  const t = ev.target;
  if (t && t.id === 'ae-url-paste') {
    setTimeout(() => {
      if (t.value && t.value.trim()) {
        applyPasteCoordinates(t.value);
      }
    }, 20);
    return;
  }

  // Desktop Cmd+V image paste support for Activity Editor, Transit Editor, and Expanded Stop panels
  const imgFiles = extractImagesFromClipboardEvent(ev.clipboardData);
  if (!imgFiles.length || appState.view !== 'trip') return;

  if (appState.modal.open && appState.modal.type === 'transit-editor' && appState.modal.payload) {
    ev.preventDefault();
    const p = appState.modal.payload;
    await addTransitImagesFromBlobs(p.dayId, p.fromId, p.toId, imgFiles);
    return;
  }

  if (appState.modal.open && appState.modal.type === 'activity-editor' && appState.modal.payload && appState.modal.payload.mode === 'edit') {
    ev.preventDefault();
    const p = appState.modal.payload;
    await addStopPhotosFromBlobs(p.containerId, p.stopId, imgFiles);
    return;
  }

  if (!appState.modal.open && !appState.sheet.open) {
    // Support Cmd+V photo paste directly onto an open Map Stop or Station Preview Card
    if (appState.activeTab === 'map') {
      const trip = getActiveTrip();
      if (trip) {
        const data = collectMapData(trip);
        if (appState.map.selectedStationKey) {
          const st = data.stations.find((x) => x.key === appState.map.selectedStationKey);
          if (st) {
            ev.preventDefault();
            await setStationPhotoFromBlob(st.dayId, st.fromId, st.toId, st.role, imgFiles[0], st.segmentIndex ?? null);
            return;
          }
        } else if (appState.map.selectedPinKey) {
          const pin = data.pins.find((x) => x.key === appState.map.selectedPinKey);
          if (pin) {
            ev.preventDefault();
            const containerAttr = pin.kind === 'hotel' ? 'hotel-base' : (pin.kind === 'unassigned' ? 'unassigned' : pin.dayId);
            const stopIdAttr = pin.kind === 'hotel' ? 'hotel-base' : (pin.stopId || '');
            await addStopPhotosFromBlobs(containerAttr, stopIdAttr, imgFiles);
            return;
          }
        }
      }
    }

    // If a stop detail drawer is currently expanded on the active Day tab, paste photo into it
    const activeDrop = document.querySelector('.stop-details[data-media-drop-stop]');
    if (activeDrop) {
      ev.preventDefault();
      await addStopPhotosFromBlobs(
        activeDrop.getAttribute('data-media-drop-container'),
        activeDrop.getAttribute('data-media-drop-stop'),
        imgFiles
      );
    }
  }
});

document.addEventListener('submit', async (ev) => {
  const form = ev.target;
  if (!form) return;
  const act = form.getAttribute('data-action');
  const lang = appState.prefs.lang;

  if (act === 'add-todo-form') {
    ev.preventDefault();
    const input = document.getElementById('new-todo-input');
    const txt = input ? input.value.trim() : '';
    if (!txt) return;
    await mutateActiveTrip((trip) => {
      trip.checklist.push({
        id: 'custom-' + Date.now(),
        priority: 'essential',
        badge: { 'zh-Hant': '自訂項目', en: 'Custom' },
        title: { 'zh-Hant': txt, en: txt },
        deadline: { 'zh-Hant': '出發前', en: 'Before Trip' },
        note: { 'zh-Hant': '', en: '' },
        done: false
      });
    });
  } else if (act === 'submit-activity-editor') {
    ev.preventDefault();
    const p = appState.modal.payload;
    if (!p) return;

    const titleVal = document.getElementById('ae-title')?.value?.trim() || '';
    if (!titleVal) return;
    const subVal = document.getElementById('ae-subtitle')?.value?.trim() || '';
    const catVal = document.getElementById('ae-category')?.value || 'activity';
    const targetContainer = document.getElementById('ae-container')?.value || 'unassigned';
    const kindInput = document.getElementById('ae-kind')?.value === 'optional' ? 'optional' : 'core';
    const resolvedKind =
      kindInput === 'optional'
        ? 'optional'
        : catVal === 'restaurant'
          ? 'meal'
          : catVal === 'other'
            ? 'logistics'
            : 'core';
    const sMin = clockToMinutes(document.getElementById('ae-start')?.value || '');
    let eMin = clockToMinutes(document.getElementById('ae-end')?.value || '');
    const durInput = Number(document.getElementById('ae-duration')?.value || 0);

    if (sMin != null && (eMin == null || eMin <= sMin) && durInput > 0) {
      eMin = Math.min(1439, sMin + Math.round(durInput));
    }
    const computedDurMin = sMin != null && eMin != null && eMin > sMin ? eMin - sMin : (durInput > 0 ? Math.round(durInput) : null);
    const timeSlot = sMin != null && eMin != null && eMin > sMin ? `${minutesToClock(sMin)}–${minutesToClock(eMin)}` : '';

    const nativeName = document.getElementById('ae-native-name')?.value?.trim() || '';
    const nativeAddress = document.getElementById('ae-native-addr')?.value?.trim() || '';
    const hoursVal = document.getElementById('ae-hours')?.value?.trim() || '';
    const costNoteVal = document.getElementById('ae-cost-note')?.value?.trim() || '';
    const feeTypeVal = document.getElementById('ae-fee-type')?.value === 'free' ? 'free' : 'paid';
    const bookableVal = document.getElementById('ae-bookable')?.value === 'yes' ? 'yes' : 'no';
    const bookingStatusVal = document.getElementById('ae-booking-status')?.value || 'none';
    const paymentMethodVal = document.getElementById('ae-payment-method')?.value || 'any';
    const bookingWhenVal = document.getElementById('ae-booking-when')?.value?.trim() || '';
    const bookingRefVal = document.getElementById('ae-booking-ref')?.value?.trim() || '';
    const collectedLinks = collectEditorLinkRows();
    const notesVal = document.getElementById('ae-notes')?.value?.trim() || '';
    const userNotesEl = document.getElementById('ae-user-notes');
    const userNotesVal = userNotesEl ? userNotesEl.value.trim() : '';

    const rawLat = document.getElementById('ae-lat')?.value;
    const rawLng = document.getElementById('ae-lng')?.value;
    const lat = rawLat !== '' && rawLat != null ? Number(rawLat) : null;
    const lng = rawLng !== '' && rawLng != null ? Number(rawLng) : null;
    const hasCoords = isValidLatLng(lat, lng);

    if (p.mode === 'edit') {
      const shouldShift = Boolean(document.getElementById('ae-shift-following')?.checked);
      const shouldSyncShared = Boolean(document.getElementById('ae-sync-shared')?.checked);
      let shiftedCount = 0;
      let shiftDelta = 0;

      await mutateActiveTrip((trip) => {
        let stop = null;
        let sourceDay = null;
        let sourceIdx = -1;

        if (p.containerId === 'unassigned') {
          sourceIdx = (trip.unassignedPlaces || []).findIndex((s) => s.id === p.stopId);
          if (sourceIdx !== -1) stop = trip.unassignedPlaces[sourceIdx];
        } else {
          sourceDay = (trip.days || []).find((d) => d.id === p.containerId) || null;
          if (sourceDay) {
            sourceIdx = (sourceDay.stops || []).findIndex((s) => s.id === p.stopId);
            if (sourceIdx !== -1) stop = sourceDay.stops[sourceIdx];
          }
        }
        if (!stop) return;

        const prevEndMin = typeof stop.endMin === 'number' ? stop.endMin : null;

        // Bilingual-safe updates: preserve other language on existing bilingual stops
        stop.title = updateBiText(stop.title, titleVal, lang);
        stop.subtitle = updateBiText(stop.subtitle, subVal, lang);
        stop.notes = updateBiText(stop.notes, notesVal, lang);
        stop.hours = hoursVal ? updateBiText(stop.hours, hoursVal, lang) : null;
        stop.costNote = costNoteVal ? updateBiText(stop.costNote, costNoteVal, lang) : null;
        stop.bookingWhen = bookingWhenVal ? updateBiText(stop.bookingWhen || stop.hktWindow, bookingWhenVal, lang) : null;
        stop.hktWindow = stop.bookingWhen;
        stop.feeType = feeTypeVal;
        stop.bookable = bookableVal;
        stop.bookingStatus = bookingStatusVal;
        stop.paymentMethod = paymentMethodVal;
        stop.bookingRef = bookingRefVal;
        stop.links = collectedLinks;
        stop.userNotes = userNotesVal;
        if (feeTypeVal === 'free' && stop.costStatus !== 'pass_covered') {
          stop.costStatus = 'free';
        } else if (feeTypeVal === 'paid' && stop.costStatus === 'free') {
          stop.costStatus = 'pay_on_site';
        }

        stop.category = catVal;
        stop.kind = resolvedKind;
        if (resolvedKind !== 'optional') {
          delete appState.expandedOptionalStops[stop.id];
        }

        stop.startMin = sMin;
        stop.endMin = eMin;
        stop.timeSlot = timeSlot;
        if (computedDurMin != null) {
          stop.duration = {
            'zh-Hant': formatDurationMins(computedDurMin, 'zh-Hant'),
            en: formatDurationMins(computedDurMin, 'en')
          };
        }
        stop.nativeName = nativeName;
        stop.nativeAddress = nativeAddress;
        stop.mapQuery = nativeAddress || nativeName || bi(stop.title, lang);

        stop.lat = hasCoords ? lat : null;
        stop.lng = hasCoords ? lng : null;
        stop.locationStatus = hasCoords ? 'pinned' : 'unpinned';

        if (shouldSyncShared && stop.placeId) {
          syncSharedPlaceFields(trip, stop);
        }

        // Handle container change (e.g., Day -> another Day or Directory)
        if (targetContainer !== p.containerId) {
          if (p.containerId === 'unassigned') {
            trip.unassignedPlaces.splice(sourceIdx, 1);
          } else if (sourceDay) {
            sourceDay.stops.splice(sourceIdx, 1);
            reconcileDayTransits(sourceDay);
          }
          if (targetContainer === 'unassigned') {
            const otherOccs = findScheduledOccurrences(trip, getStopPlaceKey(stop));
            if (otherOccs.length === 0) {
              const alreadyInPool = (trip.unassignedPlaces || []).some((u) => getStopPlaceKey(u) === getStopPlaceKey(stop));
              if (!alreadyInPool) trip.unassignedPlaces.push(stop);
            }
          } else {
            const destDay = (trip.days || []).find((d) => d.id === targetContainer);
            if (destDay) {
              destDay.stops.push(stop);
              reconcileDayTransits(destDay);
            }
          }
        } else if (shouldShift && sourceDay && prevEndMin != null && eMin != null && eMin !== prevEndMin) {
          shiftDelta = eMin - prevEndMin;
          shiftedCount = shiftFollowingStopsOnDay(sourceDay, sourceIdx, shiftDelta);
        }
      });
      resetPlaceSearchUi();
      appState.pendingActivityDraft = null;
      appState.modal = { open: false, type: null, payload: null };
      renderApp();
      if (shiftedCount > 0) {
        const dStr = `${shiftDelta > 0 ? '+' : ''}${shiftDelta}${lang === 'zh-Hant' ? ' 分鐘' : 'm'}`;
        showToast(ui(lang, 'shiftedStopsToast', { n: shiftedCount, delta: dStr }), {
          undoAction: true,
          undoLabel: ui(lang, 'undoInlineBtn')
        });
      } else {
        showToast(ui(lang, 'activitySaved'));
      }
    } else {
      const newStop = normalizeStop({
        id: 'stop-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
        title: updateBiText(null, titleVal, lang),
        subtitle: updateBiText(null, subVal, lang),
        category: catVal,
        kind: resolvedKind,
        startMin: sMin,
        endMin: eMin,
        timeSlot,
        duration:
          computedDurMin != null
            ? {
                'zh-Hant': formatDurationMins(computedDurMin, 'zh-Hant'),
                en: formatDurationMins(computedDurMin, 'en')
              }
            : null,
        nativeName,
        nativeAddress,
        mapQuery: nativeAddress || nativeName || titleVal,
        hours: hoursVal ? updateBiText(null, hoursVal, lang) : null,
        costNote: costNoteVal ? updateBiText(null, costNoteVal, lang) : null,
        feeType: feeTypeVal,
        bookable: bookableVal,
        bookingStatus: bookingStatusVal,
        bookingWhen: bookingWhenVal ? updateBiText(null, bookingWhenVal, lang) : null,
        hktWindow: bookingWhenVal ? updateBiText(null, bookingWhenVal, lang) : null,
        bookingRef: bookingRefVal,
        paymentMethod: paymentMethodVal,
        links: collectedLinks,
        notes: updateBiText(null, notesVal, lang),
        userNotes: userNotesVal,
        lat: hasCoords ? lat : null,
        lng: hasCoords ? lng : null,
        locationStatus: hasCoords ? 'pinned' : 'unpinned',
        costStatus: feeTypeVal === 'free' ? 'free' : 'pay_on_site',
        plannedCostLocal: 0,
        plannedCostHome: 0
      });

      await mutateActiveTrip((trip) => {
        if (targetContainer === 'unassigned') {
          trip.unassignedPlaces.push(newStop);
        } else {
          const day = (trip.days || []).find((d) => d.id === targetContainer);
          if (!day) return;
          if (typeof p.insertIndex === 'number' && p.dayId === targetContainer) {
            const pos = Math.min(Math.max(0, p.insertIndex), day.stops.length);
            day.stops.splice(pos, 0, newStop);
          } else {
            day.stops.push(newStop);
          }
          reconcileDayTransits(day);
        }
      });
      resetPlaceSearchUi();
      appState.pendingActivityDraft = null;
      appState.modal = { open: false, type: null, payload: null };
      renderApp();
      showToast(ui(lang, targetContainer === 'unassigned' ? 'placeAdded' : 'activityAdded'));
    }
  } else if (act === 'submit-transit-editor') {
    ev.preventDefault();
    const p = appState.modal.payload;
    if (!p) return;

    const plansDraft = Array.isArray(p.plansDraft) && p.plansDraft.length
      ? deepClone(p.plansDraft)
      : [normalizeTransitPlan({ mode: 'bus' }, 0)];
    const editIdx = Math.max(0, Math.min(plansDraft.length - 1, Number(p.editPlanIndex || 0)));
    const capturedPlan = captureCurrentTransitPlanFromForm(plansDraft[editIdx], lang);
    plansDraft[editIdx] = capturedPlan;
    const regionVal = normalizeRegion(document.getElementById('te-region')?.value, 'destination');

    const durationMin = capturedPlan.durationMin;
    const shouldShift = Boolean(document.getElementById('te-shift-following')?.checked);
    const origDurAttr = Number(document.getElementById('te-shift-box')?.getAttribute('data-orig-dur') || 0);
    const shiftDelta = durationMin != null ? Math.round(durationMin - origDurAttr) : 0;
    let shiftedCount = 0;

    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === p.dayId);
      if (!day) return;
      if (!Array.isArray(day.transitConnectors)) day.transitConnectors = [];
      const existingIdx = day.transitConnectors.findIndex(
        (x) => x.fromId === p.fromId && x.toId === p.toId
      );
      const existing = existingIdx >= 0 ? day.transitConnectors[existingIdx] : null;
      let updated;
      if (plansDraft.length >= 2) {
        updated = normalizeTransit({
          ...(existing || {}),
          fromId: p.fromId,
          toId: p.toId,
          region: regionVal,
          activePlanIndex: editIdx,
          plans: plansDraft
        });
      } else {
        updated = normalizeTransit({
          ...(existing || {}),
          ...capturedPlan,
          fromId: p.fromId,
          toId: p.toId,
          region: regionVal,
          activePlanIndex: 0,
          plans: []
        });
      }
      if (existingIdx >= 0) {
        day.transitConnectors[existingIdx] = updated;
      } else {
        day.transitConnectors.push(updated);
      }

      if (shouldShift && shiftDelta !== 0) {
        const toIdx = (day.stops || []).findIndex((s) => s.id === p.toId);
        if (toIdx >= 0) {
          shiftedCount = shiftFollowingStopsOnDay(day, toIdx - 1, shiftDelta, {
            excludeTransitPair: `${p.fromId}::${p.toId}`
          });
        }
      }
    });
    appState.modal = { open: false, type: null, payload: null };
    renderApp();
    if (shiftedCount > 0) {
      const dStr = `${shiftDelta > 0 ? '+' : ''}${shiftDelta}${lang === 'zh-Hant' ? ' 分鐘' : 'm'}`;
      showToast(ui(lang, 'shiftedStopsToast', { n: shiftedCount, delta: dStr }), {
        undoAction: true,
        undoLabel: ui(lang, 'undoInlineBtn')
      });
    } else {
      showToast(ui(lang, 'transitSaved'));
    }
  } else if (act === 'submit-edit-trip-info') {
    ev.preventDefault();
    const tid = form.getAttribute('data-trip-id') || (appState.modal.payload && appState.modal.payload.tripId);
    if (!tid) return;

    const titleVal = document.getElementById('eti-title')?.value?.trim() || '';
    if (!titleVal) return;
    const shortVal = document.getElementById('eti-short-title')?.value?.trim() || titleVal;
    const dateRangeVal = document.getElementById('eti-date-range')?.value?.trim() || '';
    const startIso = document.getElementById('eti-start')?.value?.trim() || '';
    const shouldRedate = Boolean(document.getElementById('eti-redate-days')?.checked);
    const cityVal = document.getElementById('eti-city')?.value?.trim() || '';
    const countryVal = document.getElementById('eti-country')?.value?.trim() || '';
    const paxVal = Math.max(1, Math.min(30, Number(document.getElementById('eti-pax')?.value || 2)));
    const homeCurVal = (document.getElementById('eti-home-cur')?.value?.trim() || 'HKD').toUpperCase().slice(0, 5);
    const homeSymVal = document.getElementById('eti-home-sym')?.value?.trim() || homeCurVal;
    const localCurVal = (document.getElementById('eti-local-cur')?.value?.trim() || 'KRW').toUpperCase().slice(0, 5);
    const localSymVal = document.getElementById('eti-local-sym')?.value?.trim() || localCurVal;
    const fxVal = Number(document.getElementById('eti-fx')?.value || 1);
    const transportModeVal = normalizeTransportMode(document.getElementById('eti-transport-mode')?.value, 'plane');

    const legModeOverrides = {};
    form.querySelectorAll('.eti-leg-mode-sel').forEach((sel) => {
      const idx = Number(sel.getAttribute('data-leg-index'));
      if (Number.isFinite(idx)) {
        legModeOverrides[idx] = sel.value ? normalizeTransportMode(sel.value, transportModeVal) : null;
      }
    });

    await mutateTripById(tid, (trip) => {
      trip.title = updateBiText(trip.title, titleVal, lang);
      trip.shortTitle = updateBiText(trip.shortTitle || trip.title, shortVal, lang);
      if (dateRangeVal) trip.dateRange = updateBiText(trip.dateRange, dateRangeVal, lang);
      if (startIso) {
        trip.startDateIso = startIso;
        if (shouldRedate) redateTripDays(trip, startIso);
      }
      trip.pax = paxVal;
      trip.home = Object.assign({ currency: 'HKD', symbol: 'HK$', timezone: 'HKT', utcOffset: 8 }, trip.home || {}, {
        currency: homeCurVal,
        symbol: homeSymVal
      });
      trip.destination = Object.assign({}, trip.destination || {}, {
        city: updateBiText(trip.destination && trip.destination.city, cityVal, lang),
        country: updateBiText(trip.destination && trip.destination.country, countryVal, lang),
        currency: localCurVal,
        symbol: localSymVal,
        fxLocalPerHome: fxVal > 0 ? fxVal : (trip.fxRate || 1)
      });
      if (fxVal > 0) trip.fxRate = fxVal;
      trip.flights = Object.assign({ transportMode: 'plane', legs: [] }, trip.flights || {});
      trip.flights.transportMode = transportModeVal;
      if (Array.isArray(trip.flights.legs)) {
        trip.flights.legs.forEach((lg, idx) => {
          if (lg && Object.prototype.hasOwnProperty.call(legModeOverrides, idx)) {
            lg.transportMode = legModeOverrides[idx];
          }
        });
      }
    });
    appState.modal = { open: false, type: null, payload: null };
    renderApp();
    showToast(ui(lang, 'tripInfoSaved'));
  } else if (act === 'submit-day-anchors') {
    ev.preventDefault();
    const dayId = form.getAttribute('data-day-id') || (appState.modal.payload && appState.modal.payload.dayId);
    if (!dayId) return;

    const readAnchorForm = (prefix, existing) => {
      const typeVal = document.getElementById(`${prefix}-type`)?.value || 'auto';
      if (typeVal === 'auto') return null;
      if (typeVal === 'none') return normalizeAnchor({ type: 'none' });
      const sameType = Boolean(existing && existing.type === typeVal);
      const labelTxt = document.getElementById(`${prefix}-label`)?.value?.trim() || '';
      const coordsTxt = document.getElementById(`${prefix}-coords`)?.value?.trim() || '';
      const parsedCoords = coordsTxt ? parseLocationInput(coordsTxt) : { ok: false };
      const timeMin = clockToMinutes(document.getElementById(`${prefix}-time`)?.value || '');
      return normalizeAnchor({
        type: typeVal,
        region: sameType ? existing.region : (typeVal === 'home' ? 'home' : 'destination'),
        label: labelTxt ? updateBiText(sameType ? existing.label : null, labelTxt, lang) : { 'zh-Hant': '', en: '' },
        nativeName: sameType ? (existing.nativeName || '') : '',
        nativeAddress: sameType ? (existing.nativeAddress || '') : '',
        lat: parsedCoords.ok ? parsedCoords.lat : null,
        lng: parsedCoords.ok ? parsedCoords.lng : null,
        timeMin
      });
    };

    await mutateActiveTrip((trip) => {
      const day = (trip.days || []).find((d) => d.id === dayId);
      if (!day) return;
      day.startAnchor = readAnchorForm('da-start', day.startAnchor);
      day.endAnchor = readAnchorForm('da-end', day.endAnchor);
      reconcileDayTransits(day);
    });
    appState.modal = { open: false, type: null, payload: null };
    renderApp();
    showToast(ui(lang, 'dayAnchorsSaved'));
  } else if (act === 'submit-add-link') {
    ev.preventDefault();
    const p = appState.modal.payload;
    if (!p) return;
    const label = document.getElementById('al-label')?.value?.trim() || '';
    const rawUrl = document.getElementById('al-url')?.value?.trim() || '';
    const url = normalizeWebsiteUrl(rawUrl);
    if (!url) return;
    const linkRec = normalizeWebsiteLink({ label, url });
    if (!linkRec) return;

    await mutateActiveTrip((trip) => {
      const stop = findStopByLocation(trip, p.containerId, p.stopId);
      if (!stop) return;
      if (!Array.isArray(stop.links)) stop.links = [];
      stop.links.push(linkRec);
    });
    appState.modal = { open: false, type: null, payload: null };
    renderApp();
    showToast(ui(lang, 'linkAddedToast'));
  } else if (act === 'submit-new-trip') {
    ev.preventDefault();
    const title = document.getElementById('nt-title')?.value?.trim();
    const city = document.getElementById('nt-city')?.value?.trim();
    const startDateIso = document.getElementById('nt-start')?.value;
    const numDays = Number(document.getElementById('nt-days')?.value || 5);
    const currency = document.getElementById('nt-cur')?.value?.trim() || 'JPY';
    const fxRate = Number(document.getElementById('nt-fx')?.value || 20);
    const pax = Number(document.getElementById('nt-pax')?.value || 2);
    if (!title) return;

    const created = createBlankTrip({ title, city, startDateIso, numDays, currency, fxRate, pax });
    const applyHome = Boolean(document.getElementById('nt-apply-home-profile')?.checked);
    if (applyHome && hasConfiguredHomeProfile()) {
      applyHomeProfileToTrip(created, appState.homeProfile, { applyOutbound: true, applyReturn: true });
    }
    await addOrReplaceTrip(created);
    appState.modal = { open: false, type: null, payload: null };
    showToast(ui(lang, 'tripCreated'));
    await openTripById(created.id);
  }
});

// Keyboard Undo/Redo, Save & Media Overlay Navigation
document.addEventListener('keydown', async (ev) => {
  if (appState.overlay && appState.overlay.open) {
    if (ev.key === 'Escape') {
      appState.overlay = { open: false, type: null, title: '', items: [], index: 0, zoom: 1 };
      renderMediaOverlay();
    } else if (ev.key === 'ArrowLeft' && appState.overlay.items.length > 1) {
      appState.overlay.index = (appState.overlay.index - 1 + appState.overlay.items.length) % appState.overlay.items.length;
      appState.overlay.zoom = 1;
      renderMediaOverlay();
    } else if (ev.key === 'ArrowRight' && appState.overlay.items.length > 1) {
      appState.overlay.index = (appState.overlay.index + 1) % appState.overlay.items.length;
      appState.overlay.zoom = 1;
      renderMediaOverlay();
    }
    return;
  }
  if (appState.view !== 'trip') return;
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 's') {
    ev.preventDefault();
    const res = await saveActiveTripNow();
    if (res.ok) {
      showToast(ui(appState.prefs.lang, 'savedToastAt', { time: formatSavedClock(res.savedAt) }));
    }
    return;
  }
  const tag = (ev.target && ev.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
    ev.preventDefault();
    if (ev.shiftKey) {
      if (await redoEdit()) showToast(ui(appState.prefs.lang, 'redone'));
    } else {
      if (await undoEdit()) showToast(ui(appState.prefs.lang, 'undone'));
    }
  }
});

function showSwUpdateBanner(registration) {
  waitingSwRegistration = registration || waitingSwRegistration;
  const el = document.getElementById('sw-update-banner');
  if (!el) return;
  const lang = appState.prefs.lang;
  el.innerHTML =
    `<span>${esc(ui(lang, 'swUpdateAvailable'))}</span>` +
    `<button type="button" class="sw-update-reload-btn" data-action="sw-reload-now">${esc(ui(lang, 'swUpdateReloadBtn'))}</button>` +
    `<button type="button" class="sw-update-dismiss-btn" data-action="sw-dismiss-banner" aria-label="${esc(ui(lang, 'swUpdateDismissLabel'))}">&times;</button>`;
  el.hidden = false;
}

function hideSwUpdateBanner() {
  const el = document.getElementById('sw-update-banner');
  if (!el) return;
  el.hidden = true;
  el.innerHTML = '';
}

const IOS_SAFARI_BANNER_DISMISS_KEY = 'ts_v3_ios_a2hs_dismissed';

function isCapacitorNativeRuntime() {
  try {
    return Boolean(
      typeof window !== 'undefined' &&
        window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform()
    );
  } catch {
    return false;
  }
}

function isRegularIosSafariTab() {
  try {
    if (isCapacitorNativeRuntime()) return false;
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    // Never show inside installed standalone Home Screen PWA
    if (window.navigator.standalone === true) return false;
    if (
      typeof window.matchMedia === 'function' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: fullscreen)').matches)
    ) {
      return false;
    }
    const ua = navigator.userAgent || '';
    const isIosDevice =
      /iPhone|iPad|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
    if (!isIosDevice) return false;
    // Regular iOS Safari browser tabs only (exclude third-party iOS browsers & embedded social WebViews)
    return /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|FBAN|FBAV|Instagram|Line\/|MicroMessenger/i.test(ua);
  } catch {
    return false;
  }
}

function isIosSafariBannerDismissed() {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(IOS_SAFARI_BANNER_DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

function dismissIosSafariInstallBanner() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(IOS_SAFARI_BANNER_DISMISS_KEY, '1');
    }
  } catch {}
  const el = document.getElementById('ios-safari-install-banner');
  if (el) {
    el.hidden = true;
    el.innerHTML = '';
  }
}

function renderIosSafariInstallBanner(isMapView = false) {
  const el = document.getElementById('ios-safari-install-banner');
  if (!el) return;
  if (isMapView || !isRegularIosSafariTab() || isIosSafariBannerDismissed()) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  const lang = appState.prefs.lang;
  el.innerHTML =
    `<span class="ios-install-banner-text">${esc(ui(lang, 'iosSafariBannerText'))}</span>` +
    `<button type="button" class="ios-install-banner-dismiss" data-action="dismiss-ios-install-banner" aria-label="${esc(ui(lang, 'iosSafariBannerDismiss'))}">&times;</button>`;
  el.hidden = false;
}

async function runFullBackupExport(trip, lang) {
  const res = await exportFullBackup(trip, {
    onLargeBackup: (adv) => {
      showToast(ui(lang, 'backupLargeExportAdvisory', { mb: adv.sizeMb }), { durationMs: 6500 });
    }
  });
  if (!res || res.cancelled) return res;
  if (res.largeBackupAdvisory && res.largeBackupAdvisory.isLarge) {
    showToast(ui(lang, 'backupLargeExportAdvisory', { mb: res.largeBackupAdvisory.sizeMb }), { durationMs: 6500 });
  } else {
    showToast(ui(lang, res.method === 'share' ? 'exportSharedSuccess' : 'exportFullSuccess'));
  }
  return res;
}

function initOfflinePwa() {
  // Quietly ask browser for persistent IndexedDB storage (best-effort, zero prompts/errors)
  requestPersistentStorage().catch(() => {});

  // Local Friend Kit: skip Service Worker registration so local edits on localhost:8789
  // always reflect immediately without stale caching, and clean up any previously registered SW.
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        regs.forEach((reg) => {
          reg.unregister().catch(() => {});
        });
      })
      .catch(() => {});
  }
}

// ============================================================================
// Boot Sequence & Automated QA Hooks
// ============================================================================
async function boot() {
  setRenderCallback(renderApp);
  await loadInitialData();
  initOfflinePwa();

  const params = new URLSearchParams(window.location.search || '');
  if (params.get('lang')) {
    appState.prefs.lang = params.get('lang');
    document.documentElement.setAttribute('lang', appState.prefs.lang);
  }
  if (params.get('theme')) {
    applyTheme(params.get('theme'));
  }

  const rawHash = String(window.location.hash || '');
  let hashTripId = '';
  if (rawHash.startsWith('#trip/')) {
    try {
      hashTripId = decodeURIComponent(rawHash.slice('#trip/'.length)).trim();
    } catch {
      hashTripId = rawHash.slice('#trip/'.length).trim();
    }
  }

  const openSlug = params.get('trip') || hashTripId;
  const openTab = params.get('tab') || 'overview';
  if (openSlug) {
    const match = appState.trips.find((t) => String(t.id) === openSlug || String(t.slug) === openSlug);
    if (match) {
      if (params.get('trip')) {
        try {
          window.history.replaceState({ view: 'shelf' }, '', '#shelf');
        } catch {}
        await openTripById(match.id, { pushHistory: true, tab: openTab });
      } else {
        await openTripById(match.id, { pushHistory: false, tab: openTab });
      }
      return;
    }
  }

  try {
    window.history.replaceState({ view: 'shelf' }, '', '#shelf');
  } catch {}

  renderApp();
}

// React cleanly to device online/offline transitions when viewing the Map tab
window.addEventListener('offline', () => {
  if (appState.view === 'trip' && appState.activeTab === 'map') {
    appState.map.offline = true;
    renderApp();
  }
});

window.addEventListener('online', () => {
  if (appState.view === 'trip' && appState.activeTab === 'map' && appState.map.offline) {
    retryOnlineMap();
  }
});

// Touch pinch-zoom & horizontal swipe inside full-screen QR / Image Overlay
(() => {
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let swipeStartX = 0;
  let swipeStartY = 0;
  let lastTapAt = 0;

  document.addEventListener(
    'touchstart',
    (ev) => {
      if (!appState.overlay || !appState.overlay.open) return;
      const stage = ev.target && ev.target.closest && ev.target.closest('#media-overlay-stage');
      if (!stage) return;
      if (ev.touches.length === 2) {
        const dx = ev.touches[0].clientX - ev.touches[1].clientX;
        const dy = ev.touches[0].clientY - ev.touches[1].clientY;
        pinchStartDist = Math.hypot(dx, dy);
        pinchStartZoom = appState.overlay.zoom || 1;
      } else if (ev.touches.length === 1) {
        swipeStartX = ev.touches[0].clientX;
        swipeStartY = ev.touches[0].clientY;
        const now = Date.now();
        if (now - lastTapAt < 280) {
          appState.overlay.zoom = appState.overlay.zoom > 1.2 ? 1 : 2;
          renderMediaOverlay();
        }
        lastTapAt = now;
      }
    },
    { passive: true }
  );

  document.addEventListener(
    'touchmove',
    (ev) => {
      if (!appState.overlay || !appState.overlay.open) return;
      if (ev.touches.length === 2 && pinchStartDist > 10) {
        const dx = ev.touches[0].clientX - ev.touches[1].clientX;
        const dy = ev.touches[0].clientY - ev.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const nextZoom = Math.max(0.6, Math.min(4, pinchStartZoom * (dist / pinchStartDist)));
        appState.overlay.zoom = Number(nextZoom.toFixed(2));
        const img = document.getElementById('media-overlay-img');
        if (img) img.style.transform = `scale(${appState.overlay.zoom})`;
      }
    },
    { passive: true }
  );

  document.addEventListener(
    'touchend',
    (ev) => {
      if (!appState.overlay || !appState.overlay.open) return;
      if (ev.touches.length === 0 && pinchStartDist > 0) {
        pinchStartDist = 0;
        renderMediaOverlay();
        return;
      }
      if (ev.changedTouches && ev.changedTouches.length === 1 && appState.overlay.items.length > 1 && appState.overlay.zoom <= 1.15) {
        const dx = ev.changedTouches[0].clientX - swipeStartX;
        const dy = Math.abs(ev.changedTouches[0].clientY - swipeStartY);
        if (Math.abs(dx) > 54 && dy < 70) {
          if (dx < 0) {
            appState.overlay.index = (appState.overlay.index + 1) % appState.overlay.items.length;
          } else {
            appState.overlay.index = (appState.overlay.index - 1 + appState.overlay.items.length) % appState.overlay.items.length;
          }
          appState.overlay.zoom = 1;
          renderMediaOverlay();
        }
      }
    },
    { passive: true }
  );
})();

// Touch & mouse pointer drag handler for interactive Manual Photo Crop modal
(() => {
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let baseX = 50;
  let baseY = 50;
  let stageRect = null;

  document.addEventListener('pointerdown', (ev) => {
    if (!appState.modal || !appState.modal.open || appState.modal.type !== 'photo-crop') return;
    const stage = ev.target && ev.target.closest && ev.target.closest('#crop-stage');
    if (!stage) return;
    ev.preventDefault();
    dragging = true;
    startX = ev.clientX;
    startY = ev.clientY;
    const crop = appState.modal.payload.crop || { x: 50, y: 50, zoom: 1 };
    baseX = Number.isFinite(Number(crop.x)) ? Number(crop.x) : 50;
    baseY = Number.isFinite(Number(crop.y)) ? Number(crop.y) : 50;
    stageRect = stage.getBoundingClientRect();
    try {
      stage.setPointerCapture(ev.pointerId);
    } catch {}
    stage.classList.add('is-dragging');
  });

  document.addEventListener('pointermove', (ev) => {
    if (!dragging || !stageRect || !appState.modal || appState.modal.type !== 'photo-crop') return;
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    const nextX = Math.max(0, Math.min(100, Math.round((baseX - (dx / Math.max(120, stageRect.width)) * 100) * 10) / 10));
    const nextY = Math.max(0, Math.min(100, Math.round((baseY - (dy / Math.max(120, stageRect.height)) * 100) * 10) / 10));
    const crop = appState.modal.payload.crop || { x: 50, y: 50, zoom: 1 };
    crop.x = nextX;
    crop.y = nextY;
    appState.modal.payload.crop = crop;
    const img = document.getElementById('crop-preview-img');
    if (img) {
      const z = Number(crop.zoom || 1);
      img.style.cssText = `object-position:${nextX}% ${nextY}%;transform:scale(${z.toFixed(2)});transform-origin:${nextX}% ${nextY}%`;
    }
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    stageRect = null;
    const stage = document.getElementById('crop-stage');
    if (stage) stage.classList.remove('is-dragging');
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
})();

window.addEventListener('beforeprint', () => {
  const trip = getActiveTrip();
  const root = document.getElementById('print-root');
  if (trip && root && !root.innerHTML.trim()) {
    renderPrintDocument(trip, appState.prefs.lang, lastPrintCoverMap);
  }
});

window.addEventListener('afterprint', () => {
  clearPrintDom();
});

function handleNativeBack() {
  // 1. Close any open split map/search dropdown menus
  if (document.querySelector('.split-map-wrap.open')) {
    closeAllSplitMapMenus();
    return true;
  }
  // 2. Close full-screen Media / QR overlay
  if (appState.overlay && appState.overlay.open) {
    appState.overlay = { open: false, type: null, title: '', items: [], index: 0, zoom: 1 };
    renderMediaOverlay();
    return true;
  }
  // 3. Close open modal (returning to parent modal from photo-crop)
  if (appState.modal && appState.modal.open) {
    const curPayload = appState.modal.payload;
    if (appState.modal.type === 'photo-crop' && curPayload && curPayload.returnModal) {
      appState.modal = deepClone(curPayload.returnModal);
    } else {
      if (appState.modal.type === 'import-conflict') {
        pendingImportInspection = null;
      }
      appState.modal = { open: false, type: null, payload: null };
    }
    renderModal();
    return true;
  }
  // 4. Close open bottom sheet
  if (appState.sheet && appState.sheet.open) {
    appState.sheet.open = false;
    renderApp();
    return true;
  }
  // 5. Map tab navigation stack (drop-pin -> stop/station preview -> step details -> step mode -> itinerary)
  if (appState.view === 'trip' && appState.activeTab === 'map') {
    if (appState.map.dropPinMode) {
      const ret = appState.map.dropPinReturnModal;
      appState.map.dropPinMode = false;
      appState.map.dropPinReturnModal = null;
      if (ret) {
        appState.activeTab = appState.lastItineraryTab || 'overview';
        appState.modal = { open: true, type: 'activity-editor', payload: ret };
      }
      renderApp();
      return true;
    }
    if (appState.map.selectedPinKey || appState.map.selectedStationKey) {
      // Closing a Stop or Station preview card preserves stepMode so Step-by-Step resumes cleanly
      appState.map.selectedPinKey = null;
      appState.map.selectedStationKey = null;
      renderApp();
      return true;
    }
    if (appState.map.stepMode && appState.map.stepDetailsExpanded) {
      appState.map.stepDetailsExpanded = false;
      renderApp();
      return true;
    }
    if (appState.map.stepMode) {
      appState.map.stepMode = false;
      appState.map.stepSubIndex = null;
      appState.map.stepMicroIndex = 0;
      appState.map.stepDetailsExpanded = false;
      appState.map.selectedStationKey = null;
      renderApp();
      return true;
    }
    appState.activeTab = appState.lastItineraryTab || 'overview';
    renderApp();
    return true;
  }
  // 6. Exit reorder mode if active
  if (appState.view === 'trip' && appState.reorderMode) {
    appState.reorderMode = false;
    renderApp();
    return true;
  }
  // 7. Return from Trip view to Trip Shelf (respects unsaved-export confirmation modal)
  if (appState.view === 'trip') {
    requestBackToShelf({ fromPopstate: false });
    return true;
  }
  // 8. On Trip Shelf: let native bridge minimize the app cleanly
  return false;
}

window.__TravelStudioV3 = {
  getState: () => appState,
  getThemeInfo: () => ({
    theme: appState.prefs.theme,
    themeColor:
      appState.prefs.theme === 'dark'
        ? '#0E1418'
        : appState.prefs.theme === 'pale-yellow'
          ? '#FBF6E9'
          : '#F7F9FB',
    isDark: appState.prefs.theme === 'dark'
  }),
  toast: (msg) => showToast(msg),
  handleNativeBack,
  openTrip: (id, tab = 'overview') => openTripById(id, { pushHistory: true, tab }),
  setTab: (tab) => {
    if (tab !== 'map') appState.lastItineraryTab = tab;
    appState.activeTab = tab;
    renderApp();
  },
  setTheme: (th) => {
    applyTheme(th);
    renderApp();
  },
  setLang: (l) => {
    appState.prefs.lang = l;
    document.documentElement.setAttribute('lang', l);
    renderApp();
  },
  setStopStatus,
  saveNow: saveActiveTripNow,
  getRouteCacheStats,
  undo: undoEdit,
  redo: redoEdit,
  openSheet: (tab) => {
    appState.sheet.open = true;
    appState.sheet.tab = tab;
    renderApp();
  },
  simulateOfflineMap: (flag) => {
    appState.map.offline = Boolean(flag);
    renderApp();
  },
  showSwUpdateBanner: () => showSwUpdateBanner(null),
  inspectBackupText,
  commitImportedBackup,
  buildKmlString: (tripOverride, opts) => buildTripKmlString(tripOverride || getActiveTrip(), appState.prefs.lang, null, opts),
  requestBack: () => requestBackToShelf()
};

boot();
