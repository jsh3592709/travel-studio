// ============================================================================
// Travel Studio v3 — Bottom Nav, Utility Sheets & Modals Renderer
// ============================================================================

import { bi, biSecondary, CATEGORIES, categoryIcon, categoryLabel, esc, I18N, iconHtml, transportModeIcon, ui } from './i18n.js';
import {
  analyzeTransitAndBuffer,
  buildCropImgStyle,
  findFixedFollowingStops,
  fmtNumber,
  formatFareHomePreview,
  formatTransitSegmentsSummary,
  getTransitNextBusBackup,
  getTransitPlanLetter,
  getTransitScheduledDepartures,
  getTransitSegmentFrequency,
  getTransitSegmentLabel,
  getTransitSegmentTransferNote,
  homeCur,
  homeToLocal,
  isMetroMode,
  localCur,
  localToHome,
  minutesToClock,
  parseTransitDurationMins
} from './format.js';
import {
  COMMON_LINE_COLOR_SWATCHES,
  deepClone,
  END_ANCHOR_ID,
  findScheduledOccurrences,
  getStopPlaceKey,
  isVehicleTransitMode,
  normalizeTransitPlan,
  resolveDayAnchor,
  START_ANCHOR_ID,
  TRANSPORT_MODES
} from './schema.js';
import { collectDirectoryEntries } from './render-directory.js';
import { buildGoogleMapsSearchUrl, formatCoordsShort, isValidLatLng } from './places.js';
import { buildGoogleImagesUrl, buildGoogleMultiStopDayRoutes, buildTransitMapUrl, getTripDefaultMapId, STANDARD_MAP_PROVIDERS } from './maps.js';
import { formatFileSize, getMediaUrl } from './media.js';
import { analyzeKmlExport } from './kml.js';
import { checkStopOnDay } from './conflicts.js';
import { weatherCodeText } from './weather.js';
import { computeAiSpend, TRANSIT_ROUTE_PREFS } from './ai.js';
import { appState, defaultHomeProfileState, getActiveTrip, hasConfiguredHomeProfile } from './state.js';

export function renderBottomNav(trip) {
  const nav = document.getElementById('bottom-nav-slot');
  if (!nav) return;

  if (appState.view !== 'trip' || !trip) {
    nav.classList.add('hidden');
    nav.innerHTML = '';
    return;
  }

  nav.classList.remove('hidden');
  const lang = appState.prefs.lang;
  const urgentPending = (trip.checklist || []).filter((c) => !c.done && c.priority === 'urgent').length;
  const items = [
    { id: 'todo', icon: 'todo', label: ui(lang, 'navTodo'), badge: urgentPending, action: 'open-sheet' },
    { id: 'map', icon: 'pin', label: ui(lang, 'navMap'), action: 'toggle-map-tab' },
    { id: 'weather', icon: 'weather', label: ui(lang, 'navWeather'), action: 'open-sheet' },
    { id: 'phrases', icon: 'phrases', label: ui(lang, 'navPhrases'), action: 'open-sheet' },
    { id: 'settings', icon: 'settings', label: ui(lang, 'navSettings'), action: 'open-sheet' }
  ];

  nav.innerHTML = items
    .map((it) => {
      const active =
        it.id === 'map'
          ? appState.activeTab === 'map' && !appState.sheet.open
          : appState.sheet.open && appState.sheet.tab === it.id;
      const extraAttr = it.action === 'open-sheet' ? ` data-sheet="${it.id}"` : '';
      return (
        `<button type="button" class="bottom-nav-btn ${active ? 'active' : ''}" data-action="${it.action}"${extraAttr}>` +
          iconHtml(it.icon) +
          `<span>${esc(it.label)}</span>` +
          (it.badge ? `<span class="nav-badge-count">${it.badge}</span>` : '') +
        '</button>'
      );
    })
    .join('');
}

function renderTodoSheet(trip, lang) {
  const checklist = trip.checklist || [];
  const doneCount = checklist.filter((c) => c.done).length;
  const pct = checklist.length ? Math.round((doneCount / checklist.length) * 100) : 0;

  let html =
    '<div class="card-low">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
        `<strong>${esc(ui(lang, 'preTripTodo'))}</strong>` +
        `<span class="pill pill-tint tabular">${doneCount} / ${checklist.length}</span>` +
      '</div>' +
      `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` +
    '</div>';

  checklist.forEach((item) => {
    const bCls = item.priority === 'urgent' ? 'pill-danger' : (item.priority === 'soon' ? 'pill-warning' : 'pill-outline');
    html +=
      '<div class="checklist-preview-item" style="margin-top:0">' +
        `<button type="button" class="check-box-btn ${item.done ? 'checked' : ''}" data-action="toggle-todo" data-id="${esc(item.id)}">${item.done ? iconHtml('check') : ''}</button>` +
        '<div class="checklist-item-body">' +
          `<div class="checklist-item-title ${item.done ? 'done' : ''}">${esc(bi(item.title, lang))}</div>` +
          '<div class="pill-row" style="margin-top:5px">' +
            `<span class="pill ${bCls}">${esc(bi(item.badge, lang))}</span>` +
            (item.deadline ? `<span class="pill">${esc(bi(item.deadline, lang))}</span>` : '') +
          '</div>' +
          (item.note && bi(item.note, lang) ? `<p class="card-sub" style="margin-top:5px">${esc(bi(item.note, lang))}</p>` : '') +
        '</div>' +
      '</div>';
  });

  html +=
    '<form data-action="add-todo-form" style="display:flex;gap:8px;margin-top:4px">' +
      `<input type="text" class="text-input" id="new-todo-input" placeholder="${esc(ui(lang, 'addTodoPlaceholder'))}">` +
      `<button type="submit" class="btn btn-primary btn-sm" style="white-space:nowrap">${esc(ui(lang, 'addBtn'))}</button>` +
    '</form>';
  return html;
}

function renderCalcCard(trip, lang) {
  const presets = (trip.destination && trip.destination.quickCalcPresets) || [1000, 5000, 10000, 50000];
  const localVal = Number(trip.calcLocalVal || 0);
  const homeVal = localToHome(trip, localVal);

  return (
    '<div class="card" id="settings-calc-card">' +
      `<h3 class="card-heading" style="font-size:15px;margin-bottom:10px">${iconHtml('calc')} ${esc(ui(lang, 'settingsCalcTitle'))}</h3>` +
      '<div class="calc-grid">' +
        '<div class="calc-box">' +
          `<div class="calc-label">${esc(ui(lang, 'localLabel'))}</div>` +
          '<div class="calc-input-row">' +
            `<span class="calc-cur">${esc(localCur(trip))}</span>` +
            `<input type="number" inputmode="decimal" class="calc-input tabular" id="calc-local-input" value="${esc(Math.round(localVal))}">` +
          '</div>' +
        '</div>' +
        `<div style="color:var(--text-muted)">${iconHtml('swap')}</div>` +
        '<div class="calc-box">' +
          `<div class="calc-label">${esc(ui(lang, 'homeLabel'))}</div>` +
          '<div class="calc-input-row">' +
            `<span class="calc-cur">${esc(homeCur(trip))}</span>` +
            `<input type="number" inputmode="decimal" class="calc-input tabular" id="calc-home-input" value="${esc(homeVal.toFixed(2))}">` +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="preset-row" style="margin-top:10px">' +
        presets
          .map(
            (p) =>
              `<button type="button" class="preset-btn tabular ${Math.round(localVal) === p ? 'active' : ''}" data-action="calc-preset" data-val="${p}">${fmtNumber(p)}</button>`
          )
          .join('') +
      '</div>' +
      '<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        `<span style="font-size:12.5px;color:var(--text-secondary)" class="tabular">${esc(ui(lang, 'indicativeFx'))} <strong>${fmtNumber(trip.fxRate, 2)} ${esc(localCur(trip))} = 1 ${esc(homeCur(trip))}</strong></span>` +
        '<div style="display:flex;gap:6px;align-items:center">' +
          `<input type="number" step="0.01" inputmode="decimal" class="text-input tabular" id="fx-rate-input" style="width:92px;padding:6px 8px;font-size:13px" value="${esc(trip.fxRate)}">` +
          `<button type="button" class="btn btn-primary btn-sm" data-action="save-fx">${esc(ui(lang, 'saveRate'))}</button>` +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

function renderWeatherSheet(trip, lang) {
  const w = trip.weather || {};
  const cache = appState.weatherCache[trip.id] || null;

  let html =
    '<div class="card">' +
      '<div class="card-header-wrap">' +
        `<h3 class="card-heading" style="font-size:15px">${esc(ui(lang, 'weatherLiveTitle'))}</h3>` +
        `<button type="button" class="btn btn-primary btn-sm" data-action="fetch-weather"${appState.sheet.weatherLoading ? ' disabled' : ''}>` +
          esc(appState.sheet.weatherLoading ? ui(lang, 'weatherFetching') : ui(lang, 'weatherFetchBtn')) +
        '</button>' +
      '</div>';

  if (appState.sheet.weatherErr) {
    html += `<div class="stop-advisory" style="margin-top:10px">${esc(appState.sheet.weatherErr)}</div>`;
  }

  if (cache && cache.daily && cache.daily.time) {
    html += `<div class="card-sub" style="margin-top:6px">${esc(ui(lang, 'weatherCachedAt'))} ${esc(cache.fetchedAt)}</div>`;
    html += '<div style="display:flex;flex-direction:column;gap:6px;margin-top:10px">';
    cache.daily.time.forEach((dt, i) => {
      html +=
        '<div class="card-low" style="display:flex;justify-content:space-between;align-items:center;padding:8px 11px">' +
          `<strong class="tabular" style="font-size:13px">${esc(dt)}</strong>` +
          `<span style="font-size:12.5px;color:var(--text-secondary)">${esc(weatherCodeText(cache.daily.weathercode[i], lang))}</span>` +
          `<span class="tabular" style="font-size:13px;font-weight:700">${Math.round(cache.daily.temperature_2m_max[i])}° / ${Math.round(cache.daily.temperature_2m_min[i])}°C</span>` +
        '</div>';
    });
    html += '</div>';
  }
  html += '</div>';

  html +=
    '<div class="card">' +
      `<h3 class="card-heading" style="font-size:15px">${esc(ui(lang, 'weatherSeasonalTitle'))}</h3>` +
      '<div class="pill-row" style="margin-top:8px">' +
        `<span class="pill pill-tint tabular">${esc(w.seasonalTempHighC)}° / ${esc(w.seasonalTempLowC)}°C</span>` +
        (w.windchillRange && bi(w.windchillRange, lang) ? `<span class="pill pill-warning">${esc(ui(lang, 'windchillLabel'))}: ${esc(bi(w.windchillRange, lang))}</span>` : '') +
        `<span class="pill">${esc(ui(lang, 'daylightLabel'))}: ${esc(w.sunrise)} / ${esc(w.sunset)}</span>` +
      '</div>' +
      `<p class="detail-note-text" style="margin-top:10px">${esc(bi(w.summary, lang))}</p>` +
      (w.packingCues && w.packingCues.length
        ? '<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border-subtle)">' +
            `<strong style="font-size:13px">${esc(ui(lang, 'packingTitle'))}</strong>` +
            '<ul style="margin:6px 0 0;padding-left:18px;font-size:13px;color:var(--text-secondary)">' +
              w.packingCues.map((c) => `<li style="margin-bottom:4px">${esc(bi(c, lang))}</li>`).join('') +
            '</ul>' +
          '</div>'
        : '') +
    '</div>';
  return html;
}

function renderPhrasesSheet(trip, lang) {
  const phrases = trip.phrasebook || [];
  const cats = [];
  const seen = {};
  phrases.forEach((p) => {
    if (!seen[p.categoryId]) {
      seen[p.categoryId] = true;
      cats.push({ id: p.categoryId, label: bi(p.categoryLabel, lang) });
    }
  });

  const filtered = appState.phraseCat === 'all' ? phrases : phrases.filter((p) => p.categoryId === appState.phraseCat);

  let html =
    '<div class="sheet-tabs" style="padding:0 0 8px;border:none">' +
      `<button type="button" class="sheet-tab-btn ${appState.phraseCat === 'all' ? 'active' : ''}" data-action="phrase-cat" data-cat="all">${esc(ui(lang, 'allCat'))}</button>` +
      cats
        .map(
          (c) =>
            `<button type="button" class="sheet-tab-btn ${appState.phraseCat === c.id ? 'active' : ''}" data-action="phrase-cat" data-cat="${esc(c.id)}">${esc(c.label)}</button>`
        )
        .join('') +
    '</div>';

  filtered.forEach((p) => {
    html +=
      '<div class="phrase-card">' +
        `<span class="pill pill-tint">${esc(bi(p.categoryLabel, lang))}</span>` +
        `<div class="phrase-native">${esc(p.native)}</div>` +
        `<div class="phrase-pron">${esc(p.pronunciation)}</div>` +
        '<div class="phrase-trans">' +
          `<div style="font-weight:600">${esc(lang === 'zh-Hant' ? p.zhHant : p.en)}</div>` +
          `<div style="color:var(--text-secondary);font-size:12.5px">${esc(lang === 'zh-Hant' ? p.en : p.zhHant)}</div>` +
        '</div>' +
        '<div class="phrase-actions">' +
          `<button type="button" class="btn btn-sm" data-action="copy" data-text="${esc(p.native)}">${iconHtml('copy')} ${esc(ui(lang, 'copy'))}</button>` +
          `<button type="button" class="btn btn-primary btn-sm" data-action="speak-phrase" data-text="${esc(p.native)}">${iconHtml('volume')} ${esc(ui(lang, 'speak'))}</button>` +
        '</div>' +
      '</div>';
  });

  return html;
}

function renderSettingsSheet(trip, lang) {
  const spend = computeAiSpend();
  const barClass = spend.exceeded ? 'danger' : (spend.pct >= 75 ? 'warn' : 'success');
  const activeMapId = getTripDefaultMapId(trip);
  const photoSize = appState.prefs.photoSize || 'medium';
  const mapPhotoSize = appState.prefs.mapPhotoSize || 'compact';
  const photoFit = appState.prefs.photoFit || { compact: 'crop', medium: 'crop', large: 'fit', map: 'crop' };
  const enableManualCrop = Boolean(appState.prefs.enableManualCrop);
  const showHeaderPhotoSize = Boolean(appState.prefs.showHeaderPhotoSize);
  const transitAi = appState.transitAi || { apiKey: '', model: 'gemini-3.5-flash-lite', useSearchGrounding: false };
  const hp = appState.homeProfile || defaultHomeProfileState();
  const hpHomeCoords = isValidLatLng(hp.homeLat, hp.homeLng) ? `${hp.homeLat.toFixed(6)}, ${hp.homeLng.toFixed(6)}` : '';
  const hpHubCoords = isValidLatLng(hp.hubLat, hp.hubLng) ? `${hp.hubLat.toFixed(6)}, ${hp.hubLng.toFixed(6)}` : '';

  const renderFitRow = (slotKey, labelKey, fitLabelKey) => {
    const val = photoFit[slotKey] === 'fit' ? 'fit' : 'crop';
    return (
      '<div class="photo-fit-row">' +
        `<span class="photo-fit-label">${esc(ui(lang, labelKey))}</span>` +
        '<div class="photo-fit-seg" role="group">' +
          `<button type="button" class="photo-fit-btn${val === 'crop' ? ' active' : ''}" data-action="set-photo-fit" data-slot="${slotKey}" data-fit="crop">${esc(ui(lang, 'photoFitCrop'))}</button>` +
          `<button type="button" class="photo-fit-btn${val === 'fit' ? ' active' : ''}" data-action="set-photo-fit" data-slot="${slotKey}" data-fit="fit">${esc(ui(lang, fitLabelKey))}</button>` +
        '</div>' +
      '</div>'
    );
  };

  return (
    renderCalcCard(trip, lang) +

    '<div class="card">' +
      '<div class="card-header-wrap">' +
        `<h3 class="card-heading" style="font-size:15px">${esc(ui(lang, 'backupSectionTitle'))}</h3>` +
        `<button type="button" class="btn btn-sm" data-action="open-edit-trip-info" data-trip-id="${esc(trip.id)}">${iconHtml('edit')} ${esc(ui(lang, 'editTripInfoBtn'))}</button>` +
      '</div>' +
      '<div class="pill-row" style="margin-top:10px">' +
        `<button type="button" class="btn btn-primary btn-sm" data-action="export-plan">${iconHtml('download')} ${esc(ui(lang, 'exportPlanOnly'))}</button>` +
        `<button type="button" class="btn btn-sm" data-action="export-full">${iconHtml('download')} ${esc(ui(lang, 'exportFullBackup'))}</button>` +
        `<button type="button" class="btn btn-sm" data-action="open-kml-modal">${iconHtml('map')} ${esc(ui(lang, 'exportKmlBtn'))}</button>` +
        `<button type="button" class="btn btn-sm" data-action="trigger-import">${iconHtml('upload')} ${esc(ui(lang, 'importJson'))}</button>` +
        `<button type="button" class="btn btn-sm" data-action="print-guide">${iconHtml('printer')} ${esc(ui(lang, 'printGuide'))}</button>` +
      '</div>' +
      '<div class="field-group" style="margin-top:12px">' +
        `<label class="field-label" for="default-map-select">${esc(ui(lang, 'defaultMapLabel'))}</label>` +
        '<select class="text-input" id="default-map-select">' +
          STANDARD_MAP_PROVIDERS.map(
            (mp) =>
              `<option value="${esc(mp.id)}"${activeMapId === mp.id ? ' selected' : ''}>${esc(bi(mp.label, lang))}</option>`
          ).join('') +
        '</select>' +
        `<div class="card-sub" style="font-size:11.5px;margin-top:2px">${esc(ui(lang, 'defaultMapHint'))}</div>` +
      '</div>' +
    '</div>' +

    '<div class="card home-profile-card">' +
      `<h3 class="card-heading" style="font-size:15px">${iconHtml('home')} ${esc(ui(lang, 'homeProfileTitle'))}</h3>` +
      `<p class="card-sub" style="margin-top:4px">${esc(ui(lang, 'homeProfileSub'))}</p>` +
      '<div class="field-group">' +
        `<label class="field-label" for="hp-home-name">${esc(ui(lang, 'homeProfileHomeNameLabel'))}</label>` +
        `<input type="text" class="text-input" id="hp-home-name" value="${esc(hp.homeName || '')}" placeholder="${esc(ui(lang, 'homeProfileHomeNamePlaceholder'))}">` +
      '</div>' +
      '<div class="field-group">' +
        `<label class="field-label" for="hp-home-addr">${esc(ui(lang, 'homeProfileHomeAddrLabel'))}</label>` +
        `<input type="text" class="text-input" id="hp-home-addr" value="${esc(hp.homeAddress || '')}" placeholder="${esc(ui(lang, 'homeProfileHomeAddrPlaceholder'))}">` +
      '</div>' +
      '<div class="station-coords-row" style="margin-top:6px">' +
        `<input type="text" class="text-input tabular" id="hp-home-coords" value="${esc(hpHomeCoords)}" placeholder="${esc(ui(lang, 'homeProfileCoordsPlaceholder'))}">` +
        `<button type="button" class="btn btn-sm" data-action="hp-find-coords" data-which="home">${iconHtml('search')} ${esc(ui(lang, 'stationFindBtn'))}</button>` +
      '</div>' +
      '<div class="field-group" style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border-subtle)">' +
        `<label class="field-label" for="hp-hub-name">${esc(ui(lang, 'homeProfileHubNameLabel'))}</label>` +
        `<input type="text" class="text-input" id="hp-hub-name" value="${esc(hp.hubName || '')}" placeholder="${esc(ui(lang, 'homeProfileHubNamePlaceholder'))}">` +
      '</div>' +
      '<div class="field-group">' +
        `<label class="field-label" for="hp-hub-addr">${esc(ui(lang, 'homeProfileHubAddrLabel'))}</label>` +
        `<input type="text" class="text-input" id="hp-hub-addr" value="${esc(hp.hubAddress || '')}" placeholder="${esc(ui(lang, 'homeProfileHubAddrPlaceholder'))}">` +
      '</div>' +
      '<div class="station-coords-row" style="margin-top:6px">' +
        `<input type="text" class="text-input tabular" id="hp-hub-coords" value="${esc(hpHubCoords)}" placeholder="${esc(ui(lang, 'homeProfileCoordsPlaceholder'))}">` +
        `<button type="button" class="btn btn-sm" data-action="hp-find-coords" data-which="hub">${iconHtml('search')} ${esc(ui(lang, 'stationFindBtn'))}</button>` +
      '</div>' +
      '<div class="field-row-2" style="margin-top:8px">' +
        '<div class="field-group" style="margin-top:0">' +
          `<label class="field-label" for="hp-pref-mode">${esc(ui(lang, 'homeProfilePrefModeLabel'))}</label>` +
          '<select class="text-input" id="hp-pref-mode">' +
            `<option value="bus"${hp.preferredMode === 'bus' ? ' selected' : ''}>${esc(ui(lang, 'transitModeBus'))}</option>` +
            `<option value="train"${hp.preferredMode === 'train' ? ' selected' : ''}>${esc(ui(lang, 'transitModeTrain'))}</option>` +
            `<option value="metro"${hp.preferredMode === 'metro' ? ' selected' : ''}>${esc(ui(lang, 'transitModeMetro'))}</option>` +
            `<option value="taxi"${hp.preferredMode === 'taxi' ? ' selected' : ''}>${esc(ui(lang, 'transitModeTaxi'))}</option>` +
          '</select>' +
        '</div>' +
        '<div class="field-group" style="margin-top:0">' +
          `<label class="field-label" for="hp-buffer-min">${esc(ui(lang, 'homeProfileBufferLabel'))}</label>` +
          `<input type="number" min="30" max="300" step="5" inputmode="numeric" class="text-input tabular" id="hp-buffer-min" value="${esc(hp.checkinBufferMin || 150)}">` +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">' +
        `<button type="button" class="btn btn-primary btn-sm" data-action="save-home-profile">${iconHtml('save')} ${esc(ui(lang, 'homeProfileSaveBtn'))}</button>` +
        `<button type="button" class="btn btn-sm" data-action="apply-home-profile-active-trip">${iconHtml('home')} ${esc(ui(lang, 'homeProfileApplyDayBtn'))}</button>` +
      '</div>' +
    '</div>' +

    '<div class="card">' +
      `<h3 class="card-heading" style="font-size:15px">${iconHtml('image')} ${esc(ui(lang, 'photoSettingsTitle'))}</h3>` +
      '<div class="field-group" style="margin-top:9px">' +
        `<span class="field-label">${esc(ui(lang, 'photoScheduleSizeLabel'))}</span>` +
        '<div class="photo-size-seg-grid" role="group" aria-label="Schedule Photo Size">' +
          `<button type="button" class="photo-size-seg-btn${photoSize === 'compact' ? ' active' : ''}" data-action="set-photo-size" data-size="compact">${esc(ui(lang, 'photoSizeCompact'))}</button>` +
          `<button type="button" class="photo-size-seg-btn${photoSize === 'medium' ? ' active' : ''}" data-action="set-photo-size" data-size="medium">${esc(ui(lang, 'photoSizeMedium'))}</button>` +
          `<button type="button" class="photo-size-seg-btn${photoSize === 'large' ? ' active' : ''}" data-action="set-photo-size" data-size="large">${esc(ui(lang, 'photoSizeLarge'))}</button>` +
        '</div>' +
      '</div>' +
      '<div class="field-group" style="margin-top:10px">' +
        `<span class="field-label">${esc(ui(lang, 'photoMapSizeLabel'))}</span>` +
        '<div class="photo-size-seg-grid" role="group" aria-label="Map Photo Size">' +
          `<button type="button" class="photo-size-seg-btn${mapPhotoSize === 'compact' ? ' active' : ''}" data-action="set-map-photo-size" data-size="compact">${esc(ui(lang, 'photoSizeCompact'))}</button>` +
          `<button type="button" class="photo-size-seg-btn${mapPhotoSize === 'medium' ? ' active' : ''}" data-action="set-map-photo-size" data-size="medium">${esc(ui(lang, 'photoSizeMedium'))}</button>` +
          `<button type="button" class="photo-size-seg-btn${mapPhotoSize === 'large' ? ' active' : ''}" data-action="set-map-photo-size" data-size="large">${esc(ui(lang, 'photoSizeLarge'))}</button>` +
        '</div>' +
      '</div>' +
      '<div class="photo-fit-box" style="margin-top:10px">' +
        `<div class="field-label" style="margin-bottom:4px">${esc(ui(lang, 'photoFitSectionLabel'))}</div>` +
        renderFitRow('compact', 'photoFitRowCompact', 'photoFitContain') +
        renderFitRow('medium', 'photoFitRowMedium', 'photoFitContain') +
        renderFitRow('large', 'photoFitRowLarge', 'photoFitSmartFit') +
        renderFitRow('map', 'photoFitRowMap', 'photoFitContain') +
      '</div>' +
      '<label class="toggle-row" style="margin-top:10px">' +
        `<input type="checkbox" id="pref-enable-manual-crop"${enableManualCrop ? ' checked' : ''}>` +
        `<span>${esc(ui(lang, 'manualCropToggleLabel'))}</span>` +
      '</label>' +
      `<div class="card-sub" style="font-size:11.5px;margin-top:3px">${esc(ui(lang, 'manualCropToggleHint'))}</div>` +
      '<label class="toggle-row" style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border-subtle)">' +
        `<input type="checkbox" id="pref-show-header-photo-size"${showHeaderPhotoSize ? ' checked' : ''}>` +
        `<span>${esc(ui(lang, 'photoShowHeaderSizeToggle'))}</span>` +
      '</label>' +
      `<div class="card-sub" style="font-size:11.5px;margin-top:4px">${esc(ui(lang, 'photoSettingsHint'))}</div>` +
    '</div>' +

    '<div class="card">' +
      `<h3 class="card-heading" style="font-size:15px">${iconHtml('sparkles')} ${esc(ui(lang, 'transitAiSettingsTitle'))}</h3>` +
      `<p class="card-sub" style="margin-top:5px">${esc(ui(lang, 'transitAiSettingsSub'))}</p>` +
      '<div class="field-group" style="margin-top:8px">' +
        `<label class="field-label" for="transit-ai-key">${esc(ui(lang, 'transitAiKeyLabel'))}</label>` +
        `<input type="password" class="text-input" id="transit-ai-key" value="${esc(transitAi.apiKey || '')}" placeholder="Paste API key...">` +
      '</div>' +
      '<div class="field-group" style="margin-top:8px">' +
        `<label class="field-label" for="transit-ai-model">${esc(ui(lang, 'transitAiModelLabel'))}</label>` +
        `<input type="text" class="text-input tabular" id="transit-ai-model" value="${esc(transitAi.model || 'gemini-3.5-flash-lite')}" placeholder="gemini-3.5-flash-lite">` +
      '</div>' +
      '<label class="toggle-row" style="margin-top:10px">' +
        `<input type="checkbox" id="transit-ai-grounding"${transitAi.useSearchGrounding ? ' checked' : ''}>` +
        `<span>${esc(ui(lang, 'transitAiGroundingToggle'))}</span>` +
      '</label>' +
    '</div>' +

    '<div class="card">' +
      `<h3 class="card-heading" style="font-size:15px">${iconHtml('search')} ${esc(ui(lang, 'placesSettingsTitle'))}</h3>` +
      `<p class="card-sub" style="margin-top:5px">${esc(ui(lang, 'placesSettingsSub'))}</p>` +
      '<label class="toggle-row" style="margin-top:10px">' +
        `<input type="checkbox" id="places-use-google"${appState.places.useGooglePlaces ? ' checked' : ''}>` +
        `<span>${esc(ui(lang, 'placesUseGoogleToggle'))}</span>` +
      '</label>' +
      '<div class="field-group" style="margin-top:8px">' +
        `<label class="field-label" for="places-google-key">${esc(ui(lang, 'placesGoogleKeyLabel'))}</label>` +
        `<input type="password" class="text-input" id="places-google-key" value="${esc(appState.places.googleApiKey || '')}" placeholder="Paste API key...">` +
      '</div>' +
      '<label class="toggle-row" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border-subtle)">' +
        `<input type="checkbox" id="routes-use-google"${appState.places.useGoogleRoutes ? ' checked' : ''}>` +
        `<span>${esc(ui(lang, 'routesUseGoogleToggle'))}</span>` +
      '</label>' +
      '<div class="field-group" style="margin-top:8px">' +
        `<label class="field-label" for="routes-google-key">${esc(ui(lang, 'routesGoogleKeyLabel'))}</label>` +
        `<input type="password" class="text-input" id="routes-google-key" value="${esc(appState.places.googleRoutesApiKey || '')}" placeholder="Paste API key...">` +
      '</div>' +
    '</div>' +

    '<div class="card">' +
      '<div class="card-header-wrap">' +
        `<h3 class="card-heading" style="font-size:15px">${iconHtml('sparkles')} ${esc(ui(lang, 'aiSectionTitle'))}</h3>` +
      '</div>' +
      `<div style="margin-top:6px"><span class="pill pill-tint">${esc(ui(lang, 'aiModelBadge'))}</span></div>` +
      '<div class="card-low" style="margin-top:10px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;margin-bottom:6px">' +
          `<strong>${esc(ui(lang, 'aiSpendMeter'))}</strong>` +
          `<span class="tabular"><strong>HK$ ${spend.totalHkd.toFixed(2)}</strong> / HK$ ${spend.capHkd.toFixed(0)}</span>` +
        '</div>' +
        `<div class="progress-track"><div class="progress-fill ${barClass}" style="width:${spend.pct}%"></div></div>` +
        '<div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--text-muted);margin-top:6px" class="tabular">' +
          `<span>${esc(ui(lang, 'aiSessionSpend'))}: HK$ ${spend.sessionHkd.toFixed(3)}</span>` +
          `<button type="button" style="color:var(--accent-primary);font-weight:600" data-action="ai-reset-spend">${esc(ui(lang, 'aiResetSpend'))}</button>` +
        '</div>' +
      '</div>' +
      (spend.exceeded ? `<div class="conflict-banner" style="margin-top:10px;font-size:12.5px">${esc(ui(lang, 'aiCapExceeded'))}</div>` : '') +
      '<div class="field-group" style="margin-top:10px">' +
        `<label class="field-label" for="ai-key-input">${esc(ui(lang, 'aiApiKeyLabel'))}</label>` +
        `<input type="password" class="text-input" id="ai-key-input" value="${esc(appState.ai.apiKey)}" placeholder="Paste API key...">` +
      '</div>' +
      '<div class="field-group" style="margin-top:8px">' +
        `<label class="field-label" for="ai-cap-input">${esc(ui(lang, 'aiSpendCapLabel'))}</label>` +
        `<input type="number" min="1" step="5" class="text-input tabular" id="ai-cap-input" value="${esc(appState.ai.spendCapHkd)}">` +
      '</div>' +
      '<div class="pill-row" style="margin-top:10px">' +
        `<button type="button" class="pill pill-outline" data-action="ai-chip" data-text="${esc(ui(lang, 'aiChipRain'))}">${esc(ui(lang, 'aiChipRain'))}</button>` +
        `<button type="button" class="pill pill-outline" data-action="ai-chip" data-text="${esc(ui(lang, 'aiChipTransit'))}">${esc(ui(lang, 'aiChipTransit'))}</button>` +
        `<button type="button" class="pill pill-outline" data-action="ai-chip" data-text="${esc(ui(lang, 'aiChipFood'))}">${esc(ui(lang, 'aiChipFood'))}</button>` +
      '</div>' +
      '<div class="field-group" style="margin-top:8px">' +
        `<label class="field-label" for="ai-prompt-input">${esc(ui(lang, 'aiPromptLabel'))}</label>` +
        `<textarea class="text-area" id="ai-prompt-input" placeholder="${esc(ui(lang, 'aiPromptPlaceholder'))}">${esc(appState.sheet.aiPrompt)}</textarea>` +
      '</div>' +
      (appState.sheet.aiErr ? `<div class="stop-advisory" style="margin-top:8px">${esc(appState.sheet.aiErr)}</div>` : '') +
      `<button type="button" class="btn btn-primary btn-block" style="margin-top:10px" data-action="ai-ask"${appState.sheet.aiLoading || spend.exceeded ? ' disabled' : ''}>` +
        `${iconHtml('sparkles')} ${esc(appState.sheet.aiLoading ? ui(lang, 'aiAsking') : ui(lang, 'aiAskBtn'))}` +
      '</button>' +
      (appState.ai.lastReply ? `<div class="ai-reply-box" style="margin-top:10px">${esc(appState.ai.lastReply)}</div>` : '') +
    '</div>' +

    `<div class="settings-author-credit">${esc(ui(lang, 'settingsAuthorCredit'))}</div>`
  );
}

export function renderSheet(trip) {
  const backdrop = document.getElementById('sheet-backdrop');
  if (!backdrop) return;
  const open = appState.sheet.open && appState.view === 'trip' && Boolean(trip);
  backdrop.classList.toggle('open', open);
  backdrop.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (!open) return;

  const lang = appState.prefs.lang;
  const tabs = [
    { id: 'todo', label: ui(lang, 'tabTodo') },
    { id: 'weather', label: ui(lang, 'tabWeather') },
    { id: 'phrases', label: ui(lang, 'tabPhrases') },
    { id: 'settings', label: ui(lang, 'tabSettings') }
  ];

  // Backward-safe redirect if anything requested 'calc'
  if (appState.sheet.tab === 'calc') {
    appState.sheet.tab = 'settings';
  }

  let bodyHtml = '';
  if (appState.sheet.tab === 'todo') bodyHtml = renderTodoSheet(trip, lang);
  else if (appState.sheet.tab === 'weather') bodyHtml = renderWeatherSheet(trip, lang);
  else if (appState.sheet.tab === 'phrases') bodyHtml = renderPhrasesSheet(trip, lang);
  else if (appState.sheet.tab === 'settings') bodyHtml = renderSettingsSheet(trip, lang);

  backdrop.innerHTML =
    '<div class="sheet-panel" role="dialog" aria-modal="true">' +
      '<div class="sheet-handle"></div>' +
      '<div class="sheet-header">' +
        '<div class="sheet-title-wrap">' +
          `<h2 class="sheet-title">${esc(ui(lang, 'sheetTitle'))}</h2>` +
          `<span class="pill pill-success">● ${esc(ui(lang, 'offlineReady'))}</span>` +
        '</div>' +
        `<button type="button" class="btn-icon-sq" data-action="close-sheet" aria-label="Close">${iconHtml('close')}</button>` +
      '</div>' +
      '<div class="sheet-tabs">' +
        tabs
          .map(
            (tb) =>
              `<button type="button" class="sheet-tab-btn ${appState.sheet.tab === tb.id ? 'active' : ''}" data-action="switch-sheet" data-sheet="${tb.id}">${esc(tb.label)}</button>`
          )
          .join('') +
      '</div>' +
      `<div class="sheet-body">${bodyHtml}</div>` +
      `<div class="sheet-footer">${esc(ui(lang, 'savedIndexedDb'))}</div>` +
    '</div>';
}

export function renderModal() {
  const el = document.getElementById('modal-backdrop');
  if (!el) return;
  const { open, type, payload } = appState.modal;
  el.classList.toggle('open', open);
  el.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (!open) {
    el.innerHTML = '';
    return;
  }

  const lang = appState.prefs.lang;
  const trip = getActiveTrip();
  let inner = '';

  if (type === 'price' && trip && payload) {
    const day = (trip.days || []).find((d) => d.id === payload.containerId);
    const stop = day ? (day.stops || []).find((s) => s.id === payload.stopId) : null;
    if (!stop) return;
    const statuses = (I18N[lang] || I18N['zh-Hant']).costStatusLabels;
    const plannedLocal = stop.plannedCostLocal != null ? stop.plannedCostLocal : Math.round(homeToLocal(trip, stop.plannedCostHome || 0));

    inner =
      `<h3 class="card-heading">${esc(ui(lang, 'priceModalTitle'))}</h3>` +
      `<div class="card-sub">${esc(bi(stop.title, lang))}</div>` +
      '<div class="field-row-2">' +
        '<div class="field-group">' +
          `<label class="field-label" for="pm-planned">${esc(ui(lang, 'plannedLocalLabel'))} (${esc(localCur(trip))})</label>` +
          `<input type="number" inputmode="decimal" class="text-input tabular" id="pm-planned" value="${esc(plannedLocal)}">` +
        '</div>' +
        '<div class="field-group">' +
          `<label class="field-label" for="pm-actual">${esc(ui(lang, 'actualLocalLabel'))} (${esc(localCur(trip))})</label>` +
          `<input type="number" inputmode="decimal" class="text-input tabular" id="pm-actual" value="${esc(stop.actualCostLocal != null ? stop.actualCostLocal : '')}" placeholder="0">` +
        '</div>' +
      '</div>' +
      '<div class="field-group">' +
        `<label class="field-label" for="pm-status">${esc(ui(lang, 'costStatusLabel'))}</label>` +
        '<select class="text-input" id="pm-status">' +
          Object.keys(statuses)
            .map((k) => `<option value="${k}"${stop.costStatus === k ? ' selected' : ''}>${esc(statuses[k])}</option>`)
            .join('') +
        '</select>' +
      '</div>' +
      '<div class="field-group">' +
        `<label class="field-label" for="pm-ref">${esc(ui(lang, 'bookingRefLabel'))}</label>` +
        `<input type="text" class="text-input tabular" id="pm-ref" value="${esc(stop.bookingRef || '')}">` +
      '</div>' +
      '<div class="field-group">' +
        `<label class="field-label" for="pm-notes">${esc(ui(lang, 'userNotesLabel'))}</label>` +
        `<textarea class="text-area" id="pm-notes">${esc(stop.userNotes || '')}</textarea>` +
      '</div>' +
      '<div class="modal-actions">' +
        `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
        `<button type="button" class="btn btn-primary btn-sm" data-action="save-price">${esc(ui(lang, 'saveBtn'))}</button>` +
      '</div>';
  } else if (type === 'quick-insert' && trip && payload) {
    const day = (trip.days || []).find((d) => d.id === payload.dayId);
    const selectedCat = payload.selectedCat || 'activity';
    const showAll = Boolean(payload.showAll);
    const insertAsConfirmed = payload.insertAsConfirmed !== false;
    const allDirPlaces = collectDirectoryEntries(trip, lang);
    const filteredDir = showAll
      ? allDirPlaces
      : allDirPlaces.filter((entry) => (entry.category || 'activity') === selectedCat);
    const startClock = minutesToClock(payload.startMin ?? 600);
    const endClock = minutesToClock(payload.endMin ?? 660);
    const hasTransitContext = Boolean(payload.fromId && payload.toId);

    inner =
      `<h3 class="card-heading">${esc(ui(lang, 'quickInsertTitle'))}</h3>` +
      `<div class="card-sub">${esc(ui(lang, 'quickInsertSub'))}${day ? ` · ${esc(ui(lang, 'dayPrefix') + day.dayNumber + ui(lang, 'daySuffix'))} (${esc(startClock)}–${esc(endClock)})` : ''}</div>` +
      `<div class="field-label" style="margin-top:4px">${esc(ui(lang, 'quickInsertChooseCat'))}</div>` +
      '<div class="cat-picker-grid">' +
        CATEGORIES.map(
          (c) =>
            `<button type="button" class="cat-picker-btn cat-${c}${selectedCat === c && !showAll ? ' active' : ''}" data-action="qi-select-cat" data-cat="${c}">` +
              `<span class="cat-picker-icon">${categoryIcon(c)}</span>` +
              `<span>${esc(categoryLabel(lang, c))}</span>` +
            '</button>'
        ).join('') +
      '</div>' +
      `<button type="button" class="btn btn-primary btn-block" data-action="qi-create-new" style="margin-top:4px">${iconHtml('plus')} ${esc(ui(lang, 'quickInsertCreateNew'))} (${esc(categoryLabel(lang, selectedCat))})</button>` +
      '<div class="qi-transit-actions">' +
        (hasTransitContext
          ? `<button type="button" class="btn btn-sm btn-block" data-action="qi-edit-transit">${iconHtml('route')} ${esc(ui(lang, 'quickInsertTransitBtn'))}</button>`
          : '') +
        `<button type="button" class="btn btn-sm btn-block" data-action="qi-create-transit-block">${iconHtml('train')} ${esc(ui(lang, 'quickInsertStandaloneTransitBtn'))}</button>` +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;padding-top:8px;border-top:1px solid var(--border-subtle)">' +
        `<div class="field-label">${esc(ui(lang, 'quickInsertAllSaved'))} (${filteredDir.length})</div>` +
        (allDirPlaces.length > 0
          ? `<button type="button" class="pill ${showAll ? 'pill-primary' : 'pill-outline'}" data-action="qi-toggle-all">${esc(ui(lang, 'dirAll'))} (${allDirPlaces.length})</button>`
          : '') +
      '</div>' +
      (allDirPlaces.length > 0
        ? `<div class="card-sub" style="font-size:11.5px;margin-top:0">${esc(ui(lang, 'quickInsertRepeatHint'))}</div>` +
          '<label class="toggle-row quick-insert-confirm-toggle">' +
            `<input type="checkbox" id="qi-confirm-toggle"${insertAsConfirmed ? ' checked' : ''}>` +
            `<span>${esc(ui(lang, 'quickInsertAsConfirmed'))}</span>` +
          '</label>'
        : '') +
      (filteredDir.length
        ? '<div class="quick-pick-list">' +
            filteredDir
              .map((entry) => {
                const sp = entry.stop || entry.unassignedStop;
                const isScheduled = entry.isHotelBase || (entry.occurrences && entry.occurrences.length > 0);
                const srcContainer = entry.isHotelBase
                  ? 'hotel-base'
                  : entry.occurrences && entry.occurrences.length > 0
                    ? entry.occurrences[0].dayId
                    : 'unassigned';
                const pickId = entry.isHotelBase ? 'hotel-base' : (sp ? sp.id : entry.id);
                const issues = day && sp ? checkStopOnDay(sp, day, lang).filter((x) => x.severity === 'danger') : [];
                return (
                  `<button type="button" class="quick-pick-item" data-action="quick-pick-dir" data-source-container="${esc(srcContainer)}" data-stop-id="${esc(pickId)}">` +
                    '<div style="display:flex;align-items:center;gap:8px;min-width:0">' +
                      `<span class="dir-cat-tile ${esc(entry.category || 'activity')}" style="width:30px;height:30px;border-radius:8px">${categoryIcon(entry.category || 'activity')}</span>` +
                      '<div style="min-width:0">' +
                        `<div style="font-size:13px;font-weight:700;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(bi(entry.title, lang))}</div>` +
                        `<div style="font-size:11px;color:${isScheduled ? 'var(--accent-primary)' : 'var(--text-muted)'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(entry.isHotelBase ? ui(lang, 'quickInsertHotelBase') : entry.assignmentLabel)}</div>` +
                        (issues.length ? `<div style="font-size:11px;color:var(--status-danger)">⚠ ${esc(issues[0].message.slice(0, 44))}</div>` : '') +
                      '</div>' +
                    '</div>' +
                    `<span class="pill ${isScheduled ? 'pill-tint' : 'pill-primary'}" style="flex-shrink:0">+</span>` +
                  '</button>'
                );
              })
              .join('') +
          '</div>'
        : `<div class="card-low" style="font-size:12.5px;color:var(--text-muted)">${esc(ui(lang, 'quickInsertNone'))}</div>`) +
      '<div class="modal-actions" style="margin-top:4px">' +
        `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
      '</div>';
  } else if (type === 'activity-editor' && trip && payload) {
    const isEdit = payload.mode === 'edit';
    let stop = null;
    if (isEdit) {
      if (payload.containerId === 'unassigned') {
        stop = (trip.unassignedPlaces || []).find((s) => s.id === payload.stopId) || null;
      } else {
        const d = (trip.days || []).find((x) => x.id === payload.containerId);
        stop = d ? (d.stops || []).find((s) => s.id === payload.stopId) || null : null;
      }
      if (!stop) return;
    }

    const draft = appState.pendingActivityDraft || null;
    const cat = draft ? draft.category : (isEdit ? (stop.category || 'activity') : (payload.category || 'activity'));
    const containerId = draft ? draft.containerId : (isEdit ? payload.containerId : (payload.dayId || 'unassigned'));
    const kindVal = draft
      ? (draft.kind === 'optional' ? 'optional' : 'core')
      : isEdit
        ? (stop.kind === 'optional' ? 'optional' : 'core')
        : (containerId === 'unassigned' ? 'optional' : 'core');
    const startMin = isEdit ? stop.startMin : (typeof payload.startMin === 'number' ? payload.startMin : null);
    const endMin = isEdit ? stop.endMin : (typeof payload.endMin === 'number' ? payload.endMin : null);
    const startClock = draft ? draft.startClock : (startMin != null ? minutesToClock(startMin) : '');
    const endClock = draft ? draft.endClock : (endMin != null ? minutesToClock(endMin) : '');
    const durVal = draft ? draft.durVal : (startMin != null && endMin != null && endMin > startMin ? endMin - startMin : '');
    const titleVal = draft ? draft.title : (isEdit ? bi(stop.title, lang) : (payload.presetTitle || ''));
    const subVal = draft ? draft.subtitle : (isEdit ? bi(stop.subtitle, lang) : '');
    const nativeNameVal = draft ? draft.nativeName : (isEdit ? (stop.nativeName || '') : '');
    const nativeAddrVal = draft ? draft.nativeAddress : (isEdit ? (stop.nativeAddress || '') : '');
    const hoursVal = draft ? draft.hours : (isEdit ? bi(stop.hours, lang) : '');
    const costNoteVal = draft ? draft.costNote : (isEdit ? bi(stop.costNote, lang) : '');
    const feeTypeVal = draft ? draft.feeType : (isEdit ? (stop.feeType || 'paid') : 'paid');
    const bookableVal = draft ? draft.bookable : (isEdit ? (stop.bookable || 'no') : 'no');
    const bookingStatusVal = draft ? draft.bookingStatus : (isEdit ? (stop.bookingStatus || 'none') : 'none');
    const bookingWhenVal = draft ? draft.bookingWhen : (isEdit ? bi(stop.bookingWhen || stop.hktWindow, lang) : '');
    const bookingRefVal = draft ? draft.bookingRef : (isEdit ? (stop.bookingRef || '') : '');
    const payMethodVal = draft ? draft.paymentMethod : (isEdit ? (stop.paymentMethod || 'any') : 'any');
    const notesVal = draft ? draft.notes : (isEdit ? bi(stop.notes, lang) : '');
    const userNotesVal = draft ? draft.userNotes : (isEdit ? (stop.userNotes || '') : '');
    const draftLinks = draft && Array.isArray(draft.links)
      ? draft.links
      : isEdit && Array.isArray(stop.links)
        ? stop.links
        : [];
    const candLat =
      typeof payload.presetLat === 'number'
        ? payload.presetLat
        : draft && typeof draft.lat === 'number'
          ? draft.lat
          : isEdit && isValidLatLng(stop.lat, stop.lng)
            ? stop.lat
            : null;
    const candLng =
      typeof payload.presetLng === 'number'
        ? payload.presetLng
        : draft && typeof draft.lng === 'number'
          ? draft.lng
          : isEdit && isValidLatLng(stop.lat, stop.lng)
            ? stop.lng
            : null;
    const isPinned = isValidLatLng(candLat, candLng);
    const latVal = isPinned ? candLat : null;
    const lngVal = isPinned ? candLng : null;
    const hasDistinctBi = isEdit && Boolean(biSecondary(stop.title, lang));
    const gmapsUrl = buildGoogleMapsSearchUrl(nativeNameVal || titleVal, trip);
    const gImagesUrl = buildGoogleImagesUrl(isEdit ? stop : { title: titleVal, nativeName: nativeNameVal }, trip, lang);
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

    const linksEditorRows = draftLinks
      .map(
        (lnk) =>
          '<div class="ae-link-row">' +
            `<input type="text" class="text-input ae-link-label" value="${esc(lnk.label || '')}" placeholder="${esc(ui(lang, 'linkLabelPlaceholder'))}">` +
            `<input type="text" class="text-input ae-link-url" value="${esc(lnk.url || '')}" placeholder="${esc(ui(lang, 'linkUrlPlaceholder'))}">` +
            `<button type="button" class="btn-icon-sq ae-link-remove" data-action="ae-remove-link-row" aria-label="Remove">&times;</button>` +
          '</div>'
      )
      .join('');

    inner =
      `<h3 class="card-heading">${esc(ui(lang, isEdit ? 'activityEditTitle' : 'activityCreateTitle'))}</h3>` +
      (hasDistinctBi ? `<div class="card-sub" style="font-size:11.5px">${esc(ui(lang, 'bilingualPreserveHint'))}</div>` : '') +
      '<form data-action="submit-activity-editor">' +
        // Smart Place Search & Location Section
        '<div class="place-search-box">' +
          `<div class="place-search-head">` +
            `<span class="field-label" style="color:var(--text-primary)">${iconHtml('search')} ${esc(ui(lang, 'placeSearchTitle'))}</span>` +
            `<span id="ae-pin-pill" class="pill ${isPinned ? 'pill-success' : 'pill-warning'} tabular">${iconHtml('pin')} ${esc(isPinned ? `${ui(lang, 'locationPinned')} · ${formatCoordsShort(latVal, lngVal)}` : ui(lang, 'locationUnpinned'))}</span>` +
          '</div>' +
          '<div class="place-search-input-wrap">' +
            `<input type="search" class="text-input" id="ae-place-search" autocomplete="off" placeholder="${esc(ui(lang, 'placeSearchPlaceholder'))}" value="">` +
          '</div>' +
          `<div id="ae-search-dropdown" class="place-search-dropdown" hidden></div>` +
          (isOffline ? `<div class="place-search-hint">${esc(ui(lang, 'placeSearchOffline'))}</div>` : '') +
          // Prominent Manual Fallbacks: 1-Click Google Maps + Interactive Drop Pin on Map + Paste URL/Coords
          '<div class="place-fallback-actions">' +
            `<button type="button" class="btn btn-primary btn-sm" data-action="start-drop-pin-from-editor">${iconHtml('crosshair')} ${esc(ui(lang, 'dropPinMapBtn'))}</button>` +
            `<a id="ae-gmaps-link" class="btn btn-sm place-gmaps-btn" href="${esc(gmapsUrl)}" target="_blank" rel="noopener noreferrer">${iconHtml('externalLink')} ${esc(ui(lang, 'searchOnGoogleMaps'))}</a>` +
          '</div>' +
          '<div class="place-paste-row">' +
            `<input type="text" class="text-input" id="ae-url-paste" placeholder="${esc(ui(lang, 'pasteUrlPlaceholder'))}">` +
            `<button type="button" class="btn btn-sm" data-action="apply-paste-coords">${esc(ui(lang, 'pasteUrlApplyBtn'))}</button>` +
          '</div>' +
          '<div id="ae-paste-feedback" class="place-paste-feedback" hidden></div>' +
          '<div class="place-pin-tools">' +
            `<button type="button" class="btn btn-sm" id="ae-autofind-btn" data-action="editor-autofind">${iconHtml('crosshair')} ${esc(ui(lang, 'autoFindLocationBtn'))}</button>` +
            `<button type="button" class="btn btn-sm" id="ae-clear-pin-btn" data-action="editor-clear-pin"${isPinned ? '' : ' hidden'}>${esc(ui(lang, 'clearPinBtn'))}</button>` +
          '</div>' +
          `<input type="hidden" id="ae-lat" value="${isPinned ? esc(latVal) : ''}">` +
          `<input type="hidden" id="ae-lng" value="${isPinned ? esc(lngVal) : ''}">` +
        '</div>' +

        // Core Fields
        '<div class="field-group" style="margin-top:10px">' +
          `<label class="field-label" for="ae-title">${esc(ui(lang, 'activityTitleLabel'))} *</label>` +
          `<input type="text" class="text-input" id="ae-title" value="${esc(titleVal)}" placeholder="${esc(ui(lang, 'activityTitlePlaceholder'))}" required>` +
        '</div>' +
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="ae-subtitle">${esc(ui(lang, 'activitySubtitleLabel'))}</label>` +
          `<input type="text" class="text-input" id="ae-subtitle" value="${esc(subVal)}" placeholder="${esc(ui(lang, 'activitySubtitlePlaceholder'))}">` +
        '</div>' +
        '<div class="field-row-2" style="margin-top:8px">' +
          '<div class="field-group">' +
            `<label class="field-label" for="ae-category">${esc(ui(lang, 'quickInsertCategoryLabel'))}</label>` +
            '<select class="text-input" id="ae-category">' +
              CATEGORIES.map((c) => `<option value="${c}"${cat === c ? ' selected' : ''}>${esc(categoryLabel(lang, c))}</option>`).join('') +
            '</select>' +
          '</div>' +
          '<div class="field-group">' +
            `<label class="field-label" for="ae-container">${esc(ui(lang, 'activityAssignDayLabel'))}</label>` +
            '<select class="text-input" id="ae-container">' +
              `<option value="unassigned"${containerId === 'unassigned' ? ' selected' : ''}>${esc(ui(lang, 'activityUnassignedOption'))}</option>` +
              (trip.days || [])
                .map(
                  (d) =>
                    `<option value="${esc(d.id)}"${containerId === d.id ? ' selected' : ''}>${esc(ui(lang, 'dayPrefix') + d.dayNumber + ui(lang, 'daySuffix') + ' · ' + bi(d.dateLabel, lang))}</option>`
                )
                .join('') +
            '</select>' +
          '</div>' +
        '</div>' +

        // Confirmed (Solid) vs Optional (Dotted) Schedule Status Toggle
        '<div class="field-group" style="margin-top:8px">' +
          `<span class="field-label">${esc(ui(lang, 'activityKindLabel'))}</span>` +
          `<input type="hidden" id="ae-kind" value="${esc(kindVal)}">` +
          '<div class="kind-seg-grid" role="group" aria-label="Schedule Status">' +
            `<button type="button" class="kind-seg-btn is-core${kindVal !== 'optional' ? ' active' : ''}" data-action="ae-select-kind" data-kind="core">${iconHtml('check')} <span>${esc(ui(lang, 'kindConfirmed'))}</span></button>` +
            `<button type="button" class="kind-seg-btn is-optional${kindVal === 'optional' ? ' active' : ''}" data-action="ae-select-kind" data-kind="optional"><span>${esc(ui(lang, 'kindOptional'))}</span></button>` +
          '</div>' +
        '</div>' +

        // Start, End & Duration (Two-Way Auto-Synced + Optional Shift Following Stops)
        '<div class="field-row-3" style="margin-top:8px">' +
          '<div class="field-group">' +
            `<label class="field-label" for="ae-start">${esc(ui(lang, 'quickInsertStartLabel'))}</label>` +
            `<input type="time" class="text-input tabular" id="ae-start" value="${esc(startClock)}">` +
          '</div>' +
          '<div class="field-group">' +
            `<label class="field-label" for="ae-end">${esc(ui(lang, 'quickInsertEndLabel'))}</label>` +
            `<input type="time" class="text-input tabular" id="ae-end" value="${esc(endClock)}">` +
          '</div>' +
          '<div class="field-group">' +
            `<label class="field-label" for="ae-duration">${esc(ui(lang, 'activityDurationLabel'))}</label>` +
            `<input type="number" min="5" max="1440" step="5" inputmode="numeric" class="text-input tabular" id="ae-duration" value="${esc(durVal)}" placeholder="60">` +
          '</div>' +
        '</div>' +
        (() => {
          if (!isEdit || payload.containerId === 'unassigned') return '';
          const dayObj = (trip.days || []).find((d) => d.id === payload.containerId);
          const stopIdx = dayObj ? (dayObj.stops || []).findIndex((s) => s.id === stop.id) : -1;
          if (!dayObj || stopIdx < 0 || stopIdx >= dayObj.stops.length - 1) return '';
          const fixedLater = findFixedFollowingStops(dayObj, stopIdx);
          const fixedNames = fixedLater.map((s) => bi(s.title, lang)).slice(0, 3).join(', ');
          const origEnd = typeof stop.endMin === 'number' ? stop.endMin : '';
          return (
            `<div class="shift-assist-box" id="ae-shift-box" data-orig-end="${esc(origEnd)}" data-fixed-names="${esc(fixedNames)}">` +
              '<label class="toggle-row" style="font-size:12.5px">' +
                '<input type="checkbox" id="ae-shift-following">' +
                `<span id="ae-shift-label">${esc(ui(lang, 'shiftFollowingZeroHint'))}</span>` +
              '</label>' +
              `<div id="ae-shift-fixed-warn" class="shift-fixed-warn" hidden></div>` +
            '</div>'
          );
        })() +
        (() => {
          if (!isEdit || !stop) return '';
          const occs = findScheduledOccurrences(trip, getStopPlaceKey(stop));
          if (occs.length <= 1) return '';
          return (
            '<div class="shift-assist-box">' +
              '<label class="toggle-row" style="font-size:12px">' +
                '<input type="checkbox" id="ae-sync-shared" checked>' +
                `<span>${esc(ui(lang, 'syncSharedPlaceToggle'))}</span>` +
              '</label>' +
            '</div>'
          );
        })() +

        // Local Native Name & Address
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="ae-native-name">${esc(ui(lang, 'placeNativeLabel'))}</label>` +
          `<input type="text" class="text-input" id="ae-native-name" value="${esc(nativeNameVal)}">` +
        '</div>' +
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="ae-native-addr">${esc(ui(lang, 'placeAddressLabel'))}</label>` +
          `<input type="text" class="text-input" id="ae-native-addr" value="${esc(nativeAddrVal)}">` +
        '</div>' +

        // Phase 4: Structured Booking & Fee + Hours & Cost Plan
        '<div class="editor-subbox" style="margin-top:10px">' +
          `<div class="editor-subbox-title">${iconHtml('ticket')} ${esc(ui(lang, 'bookingFeeSectionTitle'))}</div>` +
          '<div class="field-group" style="margin-top:6px">' +
            `<label class="field-label" for="ae-hours">${esc(ui(lang, 'hoursFieldLabel'))}</label>` +
            `<input type="text" class="text-input" id="ae-hours" value="${esc(hoursVal)}" placeholder="${esc(ui(lang, 'hoursPlaceholder'))}">` +
          '</div>' +
          '<div class="field-group" style="margin-top:6px">' +
            `<label class="field-label" for="ae-cost-note">${esc(ui(lang, 'costPlanLabel'))}</label>` +
            `<input type="text" class="text-input" id="ae-cost-note" value="${esc(costNoteVal)}" placeholder="${esc(ui(lang, 'costPlanPlaceholder'))}">` +
          '</div>' +
          '<div class="field-row-2" style="margin-top:6px">' +
            '<div class="field-group">' +
              `<label class="field-label" for="ae-fee-type">${esc(ui(lang, 'feeTypeLabel'))}</label>` +
              '<select class="text-input" id="ae-fee-type">' +
                `<option value="paid"${feeTypeVal === 'paid' ? ' selected' : ''}>${esc(ui(lang, 'feePaid'))}</option>` +
                `<option value="free"${feeTypeVal === 'free' ? ' selected' : ''}>${esc(ui(lang, 'feeFree'))}</option>` +
              '</select>' +
            '</div>' +
            '<div class="field-group">' +
              `<label class="field-label" for="ae-bookable">${esc(ui(lang, 'bookableLabel'))}</label>` +
              '<select class="text-input" id="ae-bookable">' +
                `<option value="no"${bookableVal !== 'yes' ? ' selected' : ''}>${esc(ui(lang, 'bookableNo'))}</option>` +
                `<option value="yes"${bookableVal === 'yes' ? ' selected' : ''}>${esc(ui(lang, 'bookableYes'))}</option>` +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="field-row-2" style="margin-top:6px">' +
            '<div class="field-group">' +
              `<label class="field-label" for="ae-booking-status">${esc(ui(lang, 'bookingStatusLabel'))}</label>` +
              '<select class="text-input" id="ae-booking-status">' +
                `<option value="none"${bookingStatusVal === 'none' ? ' selected' : ''}>${esc(ui(lang, 'bookingStatusNone'))}</option>` +
                `<option value="to_book"${bookingStatusVal === 'to_book' ? ' selected' : ''}>${esc(ui(lang, 'bookingStatusToBook'))}</option>` +
                `<option value="confirmed"${bookingStatusVal === 'confirmed' ? ' selected' : ''}>${esc(ui(lang, 'bookingStatusConfirmed'))}</option>` +
              '</select>' +
            '</div>' +
            '<div class="field-group">' +
              `<label class="field-label" for="ae-payment-method">${esc(ui(lang, 'paymentMethodLabel'))}</label>` +
              '<select class="text-input" id="ae-payment-method">' +
                `<option value="any"${payMethodVal === 'any' ? ' selected' : ''}>${esc(ui(lang, 'payAny'))}</option>` +
                `<option value="card"${payMethodVal === 'card' ? ' selected' : ''}>${esc(ui(lang, 'payCard'))}</option>` +
                `<option value="cash_only"${payMethodVal === 'cash_only' ? ' selected' : ''}>${esc(ui(lang, 'payCashOnly'))}</option>` +
                `<option value="prepaid"${payMethodVal === 'prepaid' ? ' selected' : ''}>${esc(ui(lang, 'payPrepaid'))}</option>` +
                `<option value="pass"${payMethodVal === 'pass' ? ' selected' : ''}>${esc(ui(lang, 'payPass'))}</option>` +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="field-row-2" style="margin-top:6px">' +
            '<div class="field-group">' +
              `<label class="field-label" for="ae-booking-when">${esc(ui(lang, 'bookingWhenLabel'))}</label>` +
              `<input type="text" class="text-input" id="ae-booking-when" value="${esc(bookingWhenVal)}" placeholder="${esc(ui(lang, 'bookingWhenPlaceholder'))}">` +
            '</div>' +
            '<div class="field-group">' +
              `<label class="field-label" for="ae-booking-ref">${esc(ui(lang, 'bookingRefLabel'))}</label>` +
              `<input type="text" class="text-input tabular" id="ae-booking-ref" value="${esc(bookingRefVal)}">` +
            '</div>' +
          '</div>' +
        '</div>' +

        // Phase 4: Saved Website Links Editor
        '<div class="editor-subbox" style="margin-top:10px">' +
          '<div class="editor-subbox-head">' +
            `<span class="editor-subbox-title">${iconHtml('globe')} ${esc(ui(lang, 'websiteLinksSection'))}</span>` +
            `<button type="button" class="btn btn-sm" data-action="ae-add-link-row">${esc(ui(lang, 'addWebsiteLinkBtn'))}</button>` +
          '</div>' +
          `<div id="ae-links-list" class="ae-links-list">${linksEditorRows}</div>` +
        '</div>' +

        // Quick Media Bar on Edit (Photos, PDFs, QR Codes + Optional Manual Crop strip)
        (isEdit
          ? '<div class="editor-subbox" style="margin-top:10px">' +
              `<div class="editor-subbox-title">${iconHtml('image')} ${esc(ui(lang, 'photoSectionTitle'))} · PDF · QR</div>` +
              `<div class="card-sub" style="font-size:11.5px;margin-top:2px">${esc(ui(lang, 'pasteShortcutHint'))}</div>` +
              ((stop.photos || []).length
                ? '<div class="media-photo-strip" style="margin-top:6px">' +
                    stop.photos
                      .map((ph) => {
                        const url = getMediaUrl(ph.attachmentId);
                        const phStyle = buildCropImgStyle(ph.crop, true);
                        return (
                          `<div class="media-photo-item is-mini${ph.isCover ? ' is-cover' : ''}">` +
                            `<button type="button" class="media-photo-open" data-action="open-stop-photo-viewer" data-container="${esc(payload.containerId)}" data-stop-id="${esc(stop.id)}" data-attachment-id="${esc(ph.attachmentId)}">` +
                              (url ? `<img src="${esc(url)}" alt=""${phStyle ? ` style="${esc(phStyle)}"` : ''}>` : `<span class="media-missing">${iconHtml('image')}</span>`) +
                            '</button>' +
                            (appState.prefs.enableManualCrop && url
                              ? `<button type="button" class="media-crop-btn" data-action="open-photo-crop" data-target-kind="stop" data-container="${esc(payload.containerId)}" data-stop-id="${esc(stop.id)}" data-photo-id="${esc(ph.id)}" title="${esc(ui(lang, 'adjustCropBtn'))}" aria-label="${esc(ui(lang, 'adjustCropBtn'))}">${iconHtml('crop')}</button>`
                              : '') +
                            `<button type="button" class="media-remove-x" data-action="remove-stop-photo" data-container="${esc(payload.containerId)}" data-stop-id="${esc(stop.id)}" data-photo-id="${esc(ph.id)}" aria-label="Remove">&times;</button>` +
                          '</div>'
                        );
                      })
                      .join('') +
                  '</div>'
                : '') +
              '<div class="media-action-row" style="margin-top:6px">' +
                `<button type="button" class="btn btn-sm" data-action="trigger-stop-photo-upload" data-container="${esc(payload.containerId)}" data-stop-id="${esc(stop.id)}">${iconHtml('upload')} ${esc(ui(lang, 'uploadPhotoBtn'))} (${(stop.photos || []).length})</button>` +
                `<button type="button" class="btn btn-sm" data-action="paste-stop-photo" data-container="${esc(payload.containerId)}" data-stop-id="${esc(stop.id)}">${iconHtml('clipboard')} ${esc(ui(lang, 'pastePhotoBtn'))}</button>` +
                `<a class="btn btn-sm" href="${esc(gImagesUrl)}" target="_blank" rel="noopener noreferrer">${iconHtml('search')} Google Images</a>` +
              '</div>' +
              '<div class="media-action-row" style="margin-top:6px">' +
                `<button type="button" class="btn btn-sm" data-action="trigger-stop-pdf-upload" data-container="${esc(payload.containerId)}" data-stop-id="${esc(stop.id)}">${iconHtml('filePdf')} PDF (${(stop.attachments || []).length})</button>` +
                `<button type="button" class="btn btn-sm" data-action="trigger-stop-qr-upload" data-container="${esc(payload.containerId)}" data-stop-id="${esc(stop.id)}">${iconHtml('qr')} ${esc(ui(lang, 'uploadQrBtn'))} (${(stop.qrCodes || []).length})</button>` +
                `<button type="button" class="btn btn-sm" data-action="paste-stop-qr" data-container="${esc(payload.containerId)}" data-stop-id="${esc(stop.id)}">${iconHtml('clipboard')} ${esc(ui(lang, 'pasteQrBtn'))}</button>` +
              '</div>' +
            '</div>'
          : '') +

        // Notes & Extra Notes
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="ae-notes">${esc(ui(lang, 'activityNotesLabel'))}</label>` +
          `<textarea class="text-area" id="ae-notes" style="min-height:60px">${esc(notesVal)}</textarea>` +
        '</div>' +
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="ae-user-notes">${esc(ui(lang, 'extraNotesLabel'))}</label>` +
          `<textarea class="text-area" id="ae-user-notes" style="min-height:54px" placeholder="${esc(ui(lang, 'extraNotesPlaceholder'))}">${esc(userNotesVal)}</textarea>` +
        '</div>' +

        (isEdit
          ? '<div class="editor-danger-row" style="margin-top:12px">' +
              (payload.containerId !== 'unassigned'
                ? `<button type="button" class="btn btn-sm editor-unassign-btn" data-action="unassign-activity">${iconHtml('inbox')} ${esc(ui(lang, 'moveBackUnassignedBtn'))}</button>`
                : '') +
              `<button type="button" class="btn btn-sm btn-danger-outline" data-action="delete-activity">${iconHtml('trash')} ${esc(ui(lang, 'deletePermanentlyBtn'))}</button>` +
            '</div>'
          : '') +
        '<div class="modal-actions" style="margin-top:10px">' +
          `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
          `<button type="submit" class="btn btn-primary btn-sm">${esc(ui(lang, isEdit ? 'saveBtn' : 'addBtn'))}</button>` +
        '</div>' +
      '</form>';
  } else if (type === 'transit-editor' && trip && payload) {
    const allDays = trip.days || [];
    const dayIdx = allDays.findIndex((d) => d.id === payload.dayId);
    const day = dayIdx >= 0 ? allDays[dayIdx] : null;
    if (!day) return;

    const resolveEndpoint = (epId) => {
      if (epId === START_ANCHOR_ID) {
        const a = resolveDayAnchor(trip, day, dayIdx, allDays.length, 'start');
        return a ? { ...a, endMin: typeof a.timeMin === 'number' ? a.timeMin : null, status: 'pending' } : null;
      }
      if (epId === END_ANCHOR_ID) {
        const a = resolveDayAnchor(trip, day, dayIdx, allDays.length, 'end');
        return a ? { ...a, startMin: typeof a.timeMin === 'number' ? a.timeMin : null, status: 'pending' } : null;
      }
      return (day.stops || []).find((s) => s.id === epId) || null;
    };

    const fromStop = resolveEndpoint(payload.fromId);
    const toStop = resolveEndpoint(payload.toId);
    if (!fromStop || !toStop) return;
    const tc = (day.transitConnectors || []).find((x) => x.fromId === fromStop.id && x.toId === toStop.id) || null;

    // Initialize multi-plan draft state on modal payload (Plan A / B / C editable independently)
    if (!Array.isArray(payload.plansDraft) || !payload.plansDraft.length) {
      if (tc && Array.isArray(tc.plans) && tc.plans.length >= 2) {
        payload.plansDraft = deepClone(tc.plans);
        payload.editPlanIndex = Math.max(0, Math.min(payload.plansDraft.length - 1, Number(tc.activePlanIndex || 0)));
      } else {
        payload.plansDraft = [normalizeTransitPlan(tc || { mode: 'bus' }, 0)];
        payload.editPlanIndex = 0;
      }
    }
    const plansDraft = payload.plansDraft;
    const editPlanIdx = Math.max(0, Math.min(plansDraft.length - 1, Number(payload.editPlanIndex || 0)));
    payload.editPlanIndex = editPlanIdx;
    const activePlan = plansDraft[editPlanIdx] || normalizeTransitPlan({ mode: 'bus' }, 0);
    const activePlanLetter = getTransitPlanLetter(editPlanIdx);
    const hasMultiPlans = plansDraft.length > 1;
    const analysis = analyzeTransitAndBuffer(fromStop, toStop, activePlan, lang);

    const rawMode = (activePlan && activePlan.mode) || 'bus';
    const mode = isMetroMode(rawMode) ? 'metro' : rawMode;
    const modes = [
      { id: 'walk', icon: 'walk', label: ui(lang, 'transitModeWalk') },
      { id: 'metro', icon: 'metro', label: ui(lang, 'transitModeMetro') },
      { id: 'train', icon: 'train', label: ui(lang, 'transitModeTrain') },
      { id: 'bus', icon: 'bus', label: ui(lang, 'transitModeBus') },
      { id: 'taxi', icon: 'car', label: ui(lang, 'transitModeTaxi') },
      { id: 'other', icon: 'map', label: ui(lang, 'transitModeOther') }
    ];
    if (mode === 'ferry') {
      modes.splice(5, 0, { id: 'ferry', icon: 'ferry', label: ui(lang, 'transportModeFerry') });
    }

    const startVal =
      activePlan && typeof activePlan.startMin === 'number'
        ? minutesToClock(activePlan.startMin)
        : analysis.transitStartMin != null
          ? minutesToClock(analysis.transitStartMin)
          : '';
    const endVal =
      activePlan && typeof activePlan.endMin === 'number'
        ? minutesToClock(activePlan.endMin)
        : analysis.transitEndMin != null
          ? minutesToClock(analysis.transitEndMin)
          : '';
    const durMin = activePlan && parseTransitDurationMins(activePlan) > 0
      ? parseTransitDurationMins(activePlan)
      : (tc ? parseTransitDurationMins(tc) : (analysis.gapMin > 0 && analysis.gapMin <= 60 ? analysis.gapMin : 15));
    const planLabelVal = activePlan && activePlan.label ? bi(activePlan.label, lang) : '';
    const textVal = activePlan ? bi(activePlan.text, lang) : '';
    const extraNotesVal = activePlan && activePlan.extraNotes ? bi(activePlan.extraNotes, lang) : '';
    const fareLocalVal = activePlan && typeof activePlan.fareLocal === 'number' && Number.isFinite(activePlan.fareLocal) ? String(activePlan.fareLocal) : '';
    const fareNoteVal = activePlan && activePlan.fareNote ? bi(activePlan.fareNote, lang) : '';
    const fareHomePreview = formatFareHomePreview(trip, fareLocalVal);
    const freqVal = activePlan && activePlan.frequency ? bi(activePlan.frequency, lang) : '';
    const firstLastVal = (activePlan && activePlan.firstLastService) || '';
    const schedDepVal = getTransitScheduledDepartures(activePlan, lang);
    const nextBusVal = getTransitNextBusBackup(activePlan, lang);
    const tcRegionVal = (tc && tc.region === 'home') || (fromStop && fromStop.region === 'home') || (toStop && toStop.region === 'home')
      ? 'home'
      : 'destination';
    const segments = activePlan && Array.isArray(activePlan.segments) ? activePlan.segments : [];
    const segSum = segments.reduce((sum, s) => sum + (Number(s.durationMin) || 0), 0);
    const hasPerSegStations = segments.some((s) => s && (s.boardingStation || s.alightingStation));
    const routeImgs = (activePlan && Array.isArray(activePlan.routeImages)) ? activePlan.routeImages : [];
    const transitPdfs = (activePlan && Array.isArray(activePlan.attachments)) ? activePlan.attachments : [];
    const bs = (activePlan && activePlan.boardingStation) || null;
    const as = (activePlan && activePlan.alightingStation) || null;
    const bsCoords = bs && isValidLatLng(bs.lat, bs.lng) ? `${bs.lat.toFixed(6)}, ${bs.lng.toFixed(6)}` : '';
    const asCoords = as && isValidLatLng(as.lat, as.lng) ? `${as.lat.toFixed(6)}, ${as.lng.toFixed(6)}` : '';
    const bsType = bs ? (isMetroMode(bs.type) ? 'metro' : bs.type) : (mode === 'bus' ? 'bus' : (mode === 'train' ? 'train' : 'metro'));
    const asType = as ? (isMetroMode(as.type) ? 'metro' : as.type) : (mode === 'bus' ? 'bus' : (mode === 'train' ? 'train' : 'metro'));
    const bsPhotoId = (bs && bs.photoAttachmentId) || '';
    const asPhotoId = (as && as.photoAttachmentId) || '';
    const bsPhotoUrl = bsPhotoId ? getMediaUrl(bsPhotoId) : '';
    const asPhotoUrl = asPhotoId ? getMediaUrl(asPhotoId) : '';
    const bsCropStyle = bsPhotoUrl ? buildCropImgStyle(bs && bs.photoCrop, true) : '';
    const asCropStyle = asPhotoUrl ? buildCropImgStyle(as && as.photoCrop, true) : '';
    const bsGImagesUrl = buildGoogleImagesUrl({ title: (bs && bs.name) || bi(fromStop.title, lang), nativeName: (bs && bs.nativeName) || '' }, trip, lang);
    const asGImagesUrl = buildGoogleImagesUrl({ title: (as && as.name) || bi(toStop.title, lang), nativeName: (as && as.nativeName) || '' }, trip, lang);
    const manualCropOn = Boolean(appState.prefs.enableManualCrop);
    const activeTransitPref = (appState.transitAi && appState.transitAi.routePref) || 'fastest';
    const hasTransitAiKey = Boolean(String((appState.transitAi && appState.transitAi.apiKey) || (appState.ai && appState.ai.apiKey) || '').trim());

    const hasFromCoords = isValidLatLng(fromStop.lat, fromStop.lng);
    const hasToCoords = isValidLatLng(toStop.lat, toStop.lng);
    const hasBothCoords = hasFromCoords && hasToCoords;
    const hasGoogleRoutesKey = Boolean(
      appState.places &&
      appState.places.useGoogleRoutes &&
      String(appState.places.googleRoutesApiKey || appState.places.googleApiKey || '').trim()
    );
    const liveGoogleUrl = buildTransitMapUrl('google', fromStop, toStop, mode, lang, trip);
    const liveNaverUrl = buildTransitMapUrl('naver', fromStop, toStop, mode, lang, trip);
    const liveCityUrl = buildTransitMapUrl('citymapper', fromStop, toStop, mode, lang, trip);

    const toStopIdx = (day.stops || []).findIndex((s) => s.id === toStop.id);
    const canShiftLater = toStopIdx >= 0;
    const fixedLater = canShiftLater ? findFixedFollowingStops(day, toStopIdx - 1) : [];
    const fixedNames = fixedLater.map((s) => bi(s.title, lang)).slice(0, 3).join(', ');
    const origDur = durMin || 0;

    const renderSegRow = (seg) => {
      const segMode = isMetroMode(seg.mode) ? 'metro' : (seg.mode || 'bus');
      const isVeh = isVehicleTransitMode(segMode);
      const dispLabel = getTransitSegmentLabel(seg, lang);
      const dispFreq = getTransitSegmentFrequency(seg, lang);
      const sBoard = seg.boardingStation || null;
      const sAlight = seg.alightingStation || null;
      const sBoardCoords = sBoard && isValidLatLng(sBoard.lat, sBoard.lng) ? `${sBoard.lat.toFixed(6)}, ${sBoard.lng.toFixed(6)}` : '';
      const sAlightCoords = sAlight && isValidLatLng(sAlight.lat, sAlight.lng) ? `${sAlight.lat.toFixed(6)}, ${sAlight.lng.toFixed(6)}` : '';
      const hasSegStops = Boolean(sBoard || sAlight);
      const stopsOpen = Boolean(seg._expandStops);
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
      return (
        `<div class="te-seg-row" data-seg-id="${esc(seg.id || '')}" data-label-zh="${esc(seg.labelZh || '')}" data-label-en="${esc(seg.labelEn || '')}" data-freq-bi="${esc(typeof seg.frequency === 'object' && seg.frequency ? JSON.stringify(seg.frequency) : '')}" data-transfer-note-bi="${esc(typeof seg.transferNote === 'object' && seg.transferNote ? JSON.stringify(seg.transferNote) : '')}">` +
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
            `<button type="button" class="btn btn-sm te-seg-stops-toggle${hasSegStops ? ' has-stops' : ''}${stopsOpen ? ' is-open' : ''}" data-action="te-seg-toggle-stops"${isVeh ? '' : ' hidden'}>` +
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
          `<div class="te-seg-stops-panel"${stopsOpen && isVeh ? '' : ' hidden'}>` +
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
          '</div>' +
        '</div>'
      );
    };

    const renderStationPhotoRow = ({ prefix, role, photoId, photoUrl, cropStyle, gUrl }) =>
      '<div class="te-station-photo-row">' +
        `<div class="te-station-photo-thumb-slot" id="${prefix}-photo-preview">` +
          (photoUrl
            ? `<img src="${esc(photoUrl)}" alt=""${cropStyle ? ` style="${esc(cropStyle)}"` : ''}>`
            : `<span class="te-station-photo-empty">${iconHtml('image')}</span>`) +
        '</div>' +
        '<div class="te-station-photo-actions">' +
          `<button type="button" class="btn btn-sm" data-action="te-station-photo-upload" data-which="${role === 'alighting' ? 'alight' : 'board'}">${iconHtml('upload')} ${esc(ui(lang, 'uploadPhotoBtn'))}</button>` +
          `<button type="button" class="btn btn-sm" data-action="te-station-photo-paste" data-which="${role === 'alighting' ? 'alight' : 'board'}">${iconHtml('clipboard')} ${esc(ui(lang, 'stationPhotoPasteBtn'))}</button>` +
          `<a class="btn btn-sm" id="${prefix}-gimages-link" href="${esc(gUrl)}" target="_blank" rel="noopener noreferrer">${iconHtml('search')} ${esc(ui(lang, 'findPhotoGoogleBtn'))}</a>` +
          (manualCropOn && photoId
            ? `<button type="button" class="btn btn-sm" id="${prefix}-crop-btn" data-action="open-photo-crop" data-target-kind="station-editor" data-which="${role === 'alighting' ? 'alight' : 'board'}" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" data-role="${esc(role)}">${iconHtml('crop')} ${esc(ui(lang, 'adjustCropBtn'))}</button>`
            : '') +
          `<button type="button" class="btn btn-sm" id="${prefix}-photo-clear-btn" data-action="te-station-photo-clear" data-which="${role === 'alighting' ? 'alight' : 'board'}"${photoId ? '' : ' hidden'}>&times;</button>` +
        '</div>' +
      '</div>';

    const planTabsBarHtml =
      '<div class="te-plan-bar-wrap">' +
        '<div class="te-plan-tabs" role="tablist" aria-label="Transit Plans">' +
          plansDraft
            .map((pl, idx) => {
              const letter = getTransitPlanLetter(idx);
              const isCur = idx === editPlanIdx;
              const customLbl = pl && pl.label ? bi(pl.label, lang) : '';
              return (
                `<button type="button" class="te-plan-tab${isCur ? ' active' : ''}" role="tab" aria-selected="${isCur ? 'true' : 'false'}" data-action="te-switch-plan" data-plan-index="${idx}">` +
                  `<span>${esc(ui(lang, 'transitPlanTab', { letter }))}</span>` +
                  (customLbl ? `<span class="te-plan-tab-sub">· ${esc(customLbl)}</span>` : '') +
                '</button>'
              );
            })
            .join('') +
          (plansDraft.length < 5
            ? `<button type="button" class="te-plan-add-btn" data-action="te-add-plan">${esc(ui(lang, 'transitPlanAddBtn'))}</button>`
            : '') +
        '</div>' +
        (hasMultiPlans
          ? '<div class="te-plan-meta-row">' +
              `<input type="text" class="text-input te-plan-label-input" id="te-plan-label" value="${esc(planLabelVal)}" placeholder="${esc(ui(lang, 'transitPlanNamePlaceholder'))}" aria-label="${esc(ui(lang, 'transitPlanNameLabel'))}">` +
              `<button type="button" class="btn btn-sm btn-danger-outline te-plan-del-btn" data-action="te-delete-plan">${esc(ui(lang, 'transitPlanDeleteBtn'))}</button>` +
            '</div>'
          : '') +
      '</div>';

    inner =
      `<h3 class="card-heading">${esc(ui(lang, 'transitEditTitle'))}</h3>` +
      `<div class="card-sub">${esc(bi(fromStop.title, lang))} → ${esc(bi(toStop.title, lang))}</div>` +
      '<form data-action="submit-transit-editor">' +
        planTabsBarHtml +
        // Dual-Mode AI Transit Planner Panel (Mode A: 1-Tap Gemini API + Mode B: Zero-Key Step 1->2->3)
        '<div class="editor-subbox te-ai-box">' +
          `<div class="editor-subbox-title">${iconHtml('sparkles')} ${esc(ui(lang, 'transitAiTitle'))}</div>` +
          (hasMultiPlans
            ? `<div class="te-ai-plan-scope">${esc(ui(lang, 'transitAiFillingPlanHint', { letter: activePlanLetter }))}</div>`
            : '') +
          '<div class="te-ai-pref-row" style="margin-top:7px">' +
            `<label class="field-label" for="te-ai-pref">${esc(ui(lang, 'transitAiPrefLabel'))}</label>` +
            '<select class="text-input te-ai-pref-sel" id="te-ai-pref">' +
              TRANSIT_ROUTE_PREFS.map(
                (pr) => `<option value="${pr.id}"${activeTransitPref === pr.id ? ' selected' : ''}>${esc(ui(lang, pr.i18nKey))}</option>`
              ).join('') +
            '</select>' +
          '</div>' +
          '<div class="te-ai-mode-a">' +
            `<button type="button" class="btn btn-primary btn-sm te-ai-ask-btn" id="te-ai-ask-btn" data-action="te-ai-ask-gemini">${iconHtml('sparkles')} ${esc(ui(lang, 'transitAiAskBtn'))}</button>` +
            (!hasTransitAiKey ? `<span class="te-ai-hint-inline">${esc(ui(lang, 'transitAiModeANoKey'))}</span>` : '') +
          '</div>' +
          '<div id="te-ai-status" class="te-ai-status" hidden></div>' +
          '<div class="te-ai-mode-b">' +
            `<div class="te-ai-mode-b-head">${esc(ui(lang, 'transitAiModeBTitle'))}</div>` +
            '<div class="te-ai-step-row">' +
              `<button type="button" class="btn btn-sm" data-action="te-ai-copy-prompt">${iconHtml('copy')} ${esc(ui(lang, 'transitAiStep1Btn'))}</button>` +
              `<button type="button" class="btn btn-sm btn-primary" data-action="te-ai-parse-paste">${iconHtml('sparkles')} ${esc(ui(lang, 'transitAiStep3Btn'))}</button>` +
            '</div>' +
            `<textarea class="text-area te-ai-paste-area" id="te-ai-paste" placeholder="${esc(ui(lang, 'transitAiStep2Placeholder'))}"></textarea>` +
          '</div>' +
        '</div>' +

        `<div class="field-label" style="margin-top:10px">${esc(ui(lang, 'transitModeLabel'))}</div>` +
        `<input type="hidden" id="te-mode" value="${esc(mode)}">` +
        '<div class="mode-picker-row">' +
          modes
            .map(
              (m) =>
                `<button type="button" class="mode-picker-btn${mode === m.id ? ' active' : ''}" data-action="te-select-mode" data-mode="${m.id}">` +
                  `${iconHtml(m.icon)} <span>${esc(m.label)}</span>` +
                '</button>'
            )
            .join('') +
        '</div>' +
        '<div class="field-row-3" style="margin-top:10px">' +
          '<div class="field-group">' +
            `<label class="field-label" for="te-start">${esc(ui(lang, 'quickInsertStartLabel'))}</label>` +
            `<input type="time" class="text-input tabular" id="te-start" value="${esc(startVal)}">` +
          '</div>' +
          '<div class="field-group">' +
            `<label class="field-label" for="te-end">${esc(ui(lang, 'quickInsertEndLabel'))}</label>` +
            `<input type="time" class="text-input tabular" id="te-end" value="${esc(endVal)}">` +
          '</div>' +
          '<div class="field-group">' +
            `<label class="field-label" for="te-duration">${esc(ui(lang, 'transitDurationMinLabel'))}</label>` +
            `<input type="number" min="1" max="600" step="1" inputmode="numeric" class="text-input tabular" id="te-duration" value="${esc(durMin || '')}" placeholder="15">` +
          '</div>' +
        '</div>' +

        // Dedicated Transit Fare / Price (Local + Auto HKD Preview) & Fare Note
        '<div class="te-service-highlight-row">' +
          '<div class="field-row-2">' +
            '<div class="field-group">' +
              `<div class="te-fare-label-row"><label class="field-label" for="te-fare-local">${esc(ui(lang, 'transitFareLabel'))} (${esc(localCur(trip))})</label><span class="te-fare-home-preview tabular" id="te-fare-home-preview">${esc(fareHomePreview)}</span></div>` +
              `<input type="number" min="0" step="any" inputmode="decimal" class="text-input tabular" id="te-fare-local" value="${esc(fareLocalVal)}" placeholder="${esc(ui(lang, 'transitFarePlaceholder'))}">` +
            '</div>' +
            '<div class="field-group">' +
              `<label class="field-label" for="te-fare-note">${esc(ui(lang, 'transitFareNoteLabel'))}</label>` +
              `<input type="text" class="text-input" id="te-fare-note" value="${esc(fareNoteVal)}" placeholder="${esc(ui(lang, 'transitFareNotePlaceholder'))}">` +
            '</div>' +
          '</div>' +
          '<div class="field-row-2" style="margin-top:8px">' +
            '<div class="field-group">' +
              `<label class="field-label" for="te-frequency">${iconHtml('clock')} ${esc(ui(lang, 'transitFreqLabel'))}</label>` +
              `<input type="text" class="text-input" id="te-frequency" value="${esc(freqVal)}" placeholder="${esc(ui(lang, 'transitFreqPlaceholder'))}">` +
            '</div>' +
            '<div class="field-group">' +
              `<label class="field-label" for="te-first-last">${esc(ui(lang, 'transitFirstLastLabel'))}</label>` +
              `<input type="text" class="text-input tabular" id="te-first-last" value="${esc(firstLastVal)}" placeholder="${esc(ui(lang, 'transitFirstLastPlaceholder'))}">` +
            '</div>' +
          '</div>' +
          '<div class="field-row-2" style="margin-top:8px">' +
            '<div class="field-group">' +
              `<label class="field-label" for="te-scheduled-dep">${esc(ui(lang, 'transitScheduledDepLabel'))}</label>` +
              `<input type="text" class="text-input tabular" id="te-scheduled-dep" value="${esc(schedDepVal)}" placeholder="${esc(ui(lang, 'transitScheduledDepPlaceholder'))}">` +
            '</div>' +
            '<div class="field-group">' +
              `<label class="field-label" for="te-next-bus">${esc(ui(lang, 'transitNextBusLabel'))}</label>` +
              `<input type="text" class="text-input" id="te-next-bus" value="${esc(nextBusVal)}" placeholder="${esc(ui(lang, 'transitNextBusPlaceholder'))}">` +
            '</div>' +
          '</div>' +
          '<div class="field-group" style="margin-top:8px">' +
            `<label class="field-label" for="te-region">${esc(ui(lang, 'transitRegionLabel'))}</label>` +
            '<select class="text-input" id="te-region">' +
              `<option value="destination"${tcRegionVal !== 'home' ? ' selected' : ''}>${esc(ui(lang, 'regionDestination'))}</option>` +
              `<option value="home"${tcRegionVal === 'home' ? ' selected' : ''}>${esc(ui(lang, 'regionHome'))}</option>` +
            '</select>' +
          '</div>' +
        '</div>' +

        // Optional Shift Following Stops on This Day
        (canShiftLater
          ? `<div class="shift-assist-box" id="te-shift-box" data-orig-dur="${esc(origDur)}" data-fixed-names="${esc(fixedNames)}">` +
              '<label class="toggle-row" style="font-size:12.5px">' +
                '<input type="checkbox" id="te-shift-following">' +
                `<span id="te-shift-label">${esc(ui(lang, 'shiftFollowingZeroHint'))}</span>` +
              '</label>' +
              `<div id="te-shift-fixed-warn" class="shift-fixed-warn" hidden></div>` +
            '</div>'
          : '') +

        // Suggest / Estimate Transit Helper (Free Walk/Drive + Optional Google Routes + Check Live Transit Shortcuts)
        '<div class="editor-subbox" style="margin-top:10px">' +
          `<div class="editor-subbox-title">${iconHtml('route')} ${esc(ui(lang, 'transitEstimateTitle'))}</div>` +
          `<div class="te-estimate-note">${esc(ui(lang, 'transitEstimateScopeNote'))}</div>` +
          '<div class="media-action-row" style="margin-top:6px">' +
            `<button type="button" class="btn btn-sm btn-primary" id="te-estimate-btn" data-action="te-estimate-osrm"${hasBothCoords ? '' : ' disabled'}>${iconHtml('crosshair')} ${esc(ui(lang, 'transitEstimateOsrmBtn'))}</button>` +
            (hasGoogleRoutesKey
              ? `<button type="button" class="btn btn-sm" id="te-estimate-google-btn" data-action="te-estimate-google"${hasBothCoords ? '' : ' disabled'}>${iconHtml('train')} ${esc(ui(lang, 'transitEstimateGoogleBtn'))}</button>`
              : '') +
          '</div>' +
          (!hasBothCoords ? `<div class="card-sub" style="font-size:11.5px;margin-top:4px">${esc(ui(lang, 'transitEstimateNoCoords'))}</div>` : '') +
          '<div id="te-osrm-results" class="te-osrm-results" hidden></div>' +
          '<div class="te-live-links-row">' +
            `<span class="field-label" style="margin-right:2px">${esc(ui(lang, 'transitLiveCheckLabel'))}</span>` +
            `<a class="pill pill-outline" href="${esc(liveGoogleUrl)}" target="_blank" rel="noopener noreferrer">${iconHtml('externalLink')} ${esc(ui(lang, 'transitLiveGoogle'))}</a>` +
            `<a class="pill pill-outline" href="${esc(liveNaverUrl)}" target="_blank" rel="noopener noreferrer">${iconHtml('externalLink')} ${esc(ui(lang, 'transitLiveNaver'))}</a>` +
            `<a class="pill pill-outline" href="${esc(liveCityUrl)}" target="_blank" rel="noopener noreferrer">${iconHtml('externalLink')} ${esc(ui(lang, 'transitLiveCitymapper'))}</a>` +
          '</div>' +
        '</div>' +

        // Multi-Leg / Transfer Steps (Optional + Per-Segment Stations)
        '<div class="editor-subbox" style="margin-top:10px">' +
          '<div class="editor-subbox-head">' +
            `<span class="editor-subbox-title">${iconHtml('swap')} ${esc(ui(lang, 'transitSegmentsTitle'))}</span>` +
            `<button type="button" class="btn btn-sm" data-action="te-add-segment">${esc(ui(lang, 'transitAddSegmentBtn'))}</button>` +
          '</div>' +
          `<div class="card-sub" style="font-size:11.5px;margin-top:3px">${esc(ui(lang, 'transitSegmentsHint'))}</div>` +
          `<div id="te-segments-list" class="te-segments-list">${segments.map(renderSegRow).join('')}</div>` +
          `<div id="te-segments-total" class="te-segments-total tabular"${segSum > 0 ? '' : ' hidden'}>${esc(ui(lang, 'transitTotalStepsLabel'))}: ${segSum} ${lang === 'zh-Hant' ? '分鐘' : 'min'}</div>` +
        '</div>' +

        '<div class="field-group" style="margin-top:10px">' +
          `<label class="field-label" for="te-text">${esc(ui(lang, 'transitNotesLabel'))}</label>` +
          `<textarea class="text-area" id="te-text" style="min-height:56px" placeholder="${esc(ui(lang, 'transitNotesPlaceholder'))}">${esc(textVal)}</textarea>` +
        '</div>' +
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="te-extra-notes">${esc(ui(lang, 'transitExtraNotesLabel'))}</label>` +
          `<textarea class="text-area" id="te-extra-notes" style="min-height:52px" placeholder="${esc(ui(lang, 'transitExtraNotesPlaceholder'))}">${esc(extraNotesVal)}</textarea>` +
        '</div>' +

        // Optional Boarding & Alighting Stations (Multilingual Autocomplete + Nearest Stations + Station Photos & Google Images)
        '<div class="editor-subbox" style="margin-top:10px">' +
          `<div class="editor-subbox-title">${iconHtml('train')} ${esc(ui(lang, 'stationsSectionTitle'))}</div>` +
          `<div class="card-sub" style="font-size:11.5px;margin-top:2px">${esc(hasPerSegStations ? ui(lang, 'transitLegacyStationsNote') : ui(lang, 'stationsOptionalHint'))}</div>` +
          '<div class="station-edit-block" style="margin-top:7px">' +
            '<div class="station-block-head">' +
              `<div class="field-label">${esc(ui(lang, 'boardingStationLabel'))}</div>` +
              `<button type="button" class="btn btn-sm station-nearest-btn" id="te-nearest-board-btn" data-action="te-nearest-stations" data-which="board"${hasFromCoords ? '' : ' disabled'} title="${esc(hasFromCoords ? ui(lang, 'stationNearestBtnV6') : ui(lang, 'stationNearestNoCoords'))}">${iconHtml('crosshair')} ${esc(ui(lang, 'stationNearestBtnV6'))}</button>` +
            '</div>' +
            '<div class="station-input-row">' +
              '<select class="text-input station-type-sel" id="te-board-type">' +
                `<option value="metro"${bsType === 'metro' ? ' selected' : ''}>🚇 ${esc(ui(lang, 'stationTypeSubway'))}</option>` +
                `<option value="train"${bsType === 'train' ? ' selected' : ''}>🚆 ${esc(ui(lang, 'stationTypeTrain'))}</option>` +
                `<option value="bus"${bsType === 'bus' ? ' selected' : ''}>🚌 ${esc(ui(lang, 'stationTypeBus'))}</option>` +
              '</select>' +
              `<input type="text" class="text-input" id="te-board-name" autocomplete="off" value="${esc(lang === 'en' ? ((bs && (bs.nameEn || bs.name)) || '') : ((bs && bs.name) || ''))}" data-other-name="${esc(lang === 'en' ? ((bs && bs.name) || '') : ((bs && bs.nameEn) || ''))}" placeholder="${esc(ui(lang, 'stationSearchPlaceholder'))}">` +
            '</div>' +
            '<div id="te-board-suggest" class="station-suggest-dd" hidden></div>' +
            `<input type="text" class="text-input" id="te-board-native" style="font-size:12px;padding:7px 9px" value="${esc((bs && bs.nativeName) || '')}" placeholder="${esc(ui(lang, 'stationNativePlaceholder'))}">` +
            `<input type="hidden" id="te-board-photo-id" value="${esc(bsPhotoId)}">` +
            `<input type="hidden" id="te-board-photo-crop" value="${esc(bs && bs.photoCrop ? JSON.stringify(bs.photoCrop) : '')}">` +
            '<div class="station-coords-row">' +
              `<input type="text" class="text-input tabular" id="te-board-coords" value="${esc(bsCoords)}" placeholder="${esc(ui(lang, 'stationCoordsPlaceholder'))}">` +
              `<button type="button" class="btn btn-sm" data-action="te-find-station" data-which="board">${iconHtml('search')} ${esc(ui(lang, 'stationFindBtn'))}</button>` +
            '</div>' +
            renderStationPhotoRow({ prefix: 'te-board', role: 'boarding', photoId: bsPhotoId, photoUrl: bsPhotoUrl, cropStyle: bsCropStyle, gUrl: bsGImagesUrl }) +
          '</div>' +
          '<div class="station-edit-block" style="margin-top:9px;padding-top:8px;border-top:1px solid var(--border-subtle)">' +
            '<div class="station-block-head">' +
              `<div class="field-label">${esc(ui(lang, 'alightingStationLabel'))}</div>` +
              `<button type="button" class="btn btn-sm station-nearest-btn" id="te-nearest-alight-btn" data-action="te-nearest-stations" data-which="alight"${hasToCoords ? '' : ' disabled'} title="${esc(hasToCoords ? ui(lang, 'stationNearestBtnV6') : ui(lang, 'stationNearestNoCoords'))}">${iconHtml('crosshair')} ${esc(ui(lang, 'stationNearestBtnV6'))}</button>` +
            '</div>' +
            '<div class="station-input-row">' +
              '<select class="text-input station-type-sel" id="te-alight-type">' +
                `<option value="metro"${asType === 'metro' ? ' selected' : ''}>🚇 ${esc(ui(lang, 'stationTypeSubway'))}</option>` +
                `<option value="train"${asType === 'train' ? ' selected' : ''}>🚆 ${esc(ui(lang, 'stationTypeTrain'))}</option>` +
                `<option value="bus"${asType === 'bus' ? ' selected' : ''}>🚌 ${esc(ui(lang, 'stationTypeBus'))}</option>` +
              '</select>' +
              `<input type="text" class="text-input" id="te-alight-name" autocomplete="off" value="${esc(lang === 'en' ? ((as && (as.nameEn || as.name)) || '') : ((as && as.name) || ''))}" data-other-name="${esc(lang === 'en' ? ((as && as.name) || '') : ((as && as.nameEn) || ''))}" placeholder="${esc(ui(lang, 'stationSearchPlaceholder'))}">` +
            '</div>' +
            '<div id="te-alight-suggest" class="station-suggest-dd" hidden></div>' +
            `<input type="text" class="text-input" id="te-alight-native" style="font-size:12px;padding:7px 9px" value="${esc((as && as.nativeName) || '')}" placeholder="${esc(ui(lang, 'stationNativePlaceholder'))}">` +
            `<input type="hidden" id="te-alight-photo-id" value="${esc(asPhotoId)}">` +
            `<input type="hidden" id="te-alight-photo-crop" value="${esc(as && as.photoCrop ? JSON.stringify(as.photoCrop) : '')}">` +
            '<div class="station-coords-row">' +
              `<input type="text" class="text-input tabular" id="te-alight-coords" value="${esc(asCoords)}" placeholder="${esc(ui(lang, 'stationCoordsPlaceholder'))}">` +
              `<button type="button" class="btn btn-sm" data-action="te-find-station" data-which="alight">${iconHtml('search')} ${esc(ui(lang, 'stationFindBtn'))}</button>` +
            '</div>' +
            renderStationPhotoRow({ prefix: 'te-alight', role: 'alighting', photoId: asPhotoId, photoUrl: asPhotoUrl, cropStyle: asCropStyle, gUrl: asGImagesUrl }) +
          '</div>' +
        '</div>' +

        // Transit Route Screenshot(s) — Upload + Paste (Offline IndexedDB)
        '<div class="editor-subbox" style="margin-top:10px">' +
          `<div class="editor-subbox-title">${iconHtml('image')} ${esc(ui(lang, 'transitRouteImgTitle'))} (${routeImgs.length})</div>` +
          (routeImgs.length
            ? '<div class="media-photo-strip" style="margin-top:6px">' +
                routeImgs
                  .map((ri, rIdx) => {
                    const url = getMediaUrl(ri.attachmentId);
                    return (
                      '<div class="media-photo-item">' +
                        `<button type="button" class="media-photo-open" data-action="open-transit-image-viewer" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" data-index="${rIdx}">` +
                          (url ? `<img src="${esc(url)}" alt="Route">` : `<span class="media-missing">${iconHtml('image')}</span>`) +
                        '</button>' +
                        `<button type="button" class="media-remove-x" data-action="remove-transit-image" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" data-img-id="${esc(ri.id)}" aria-label="Remove">&times;</button>` +
                      '</div>'
                    );
                  })
                  .join('') +
              '</div>'
            : '') +
          '<div class="media-action-row" style="margin-top:6px">' +
            `<button type="button" class="btn btn-sm" data-action="trigger-transit-img-upload" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}">${iconHtml('upload')} ${esc(ui(lang, 'uploadRouteImgBtn'))}</button>` +
            `<button type="button" class="btn btn-sm" data-action="paste-transit-img" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}">${iconHtml('clipboard')} ${esc(ui(lang, 'pasteRouteImgBtn'))}</button>` +
          '</div>' +
        '</div>' +

        // Multi-PDF Attachments (Train/Bus Tickets, Timetables — Android-Safe IndexedDB Vault)
        '<div class="editor-subbox" style="margin-top:10px">' +
          `<div class="editor-subbox-title">${iconHtml('filePdf')} ${esc(ui(lang, 'transitPdfTitle'))} (${transitPdfs.length})</div>` +
          '<div class="pdf-chip-list" style="margin-top:6px">' +
            transitPdfs
              .map((pdf) => {
                const sizeStr = formatFileSize(pdf.size);
                return (
                  '<div class="pdf-chip">' +
                    `<button type="button" class="pdf-chip-main" data-action="open-pdf" data-attachment-id="${esc(pdf.attachmentId || pdf.id)}" data-name="${esc(pdf.name)}">` +
                      '<span class="pdf-chip-icon">PDF</span>' +
                      `<span class="pdf-chip-name">${esc(pdf.name)}</span>` +
                      (sizeStr ? `<span class="pdf-chip-size tabular">${esc(sizeStr)}</span>` : '') +
                    '</button>' +
                    '<div class="pdf-chip-tools">' +
                      `<button type="button" class="pdf-chip-tool" data-action="rename-transit-pdf" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" data-pdf-id="${esc(pdf.id)}" title="${esc(ui(lang, 'renamePdfBtn'))}" aria-label="${esc(ui(lang, 'renamePdfBtn'))}">${iconHtml('edit')}</button>` +
                      `<button type="button" class="pdf-chip-tool" data-action="download-pdf" data-attachment-id="${esc(pdf.attachmentId || pdf.id)}" data-name="${esc(pdf.name)}" title="${esc(ui(lang, 'downloadPdfBtn'))}" aria-label="${esc(ui(lang, 'downloadPdfBtn'))}">${iconHtml('download')}</button>` +
                      `<button type="button" class="pdf-chip-tool is-danger" data-action="remove-transit-pdf" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" data-pdf-id="${esc(pdf.id)}" aria-label="Remove">&times;</button>` +
                    '</div>' +
                  '</div>'
                );
              })
              .join('') +
            `<button type="button" class="pdf-upload-dashed-btn" data-action="trigger-transit-pdf-upload" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}">${esc(ui(lang, 'transitUploadPdfBtn'))}</button>` +
          '</div>' +
        '</div>' +

        '<div class="modal-actions-between" style="margin-top:12px">' +
          (tc
            ? `<button type="button" class="btn btn-sm btn-danger-outline" data-action="delete-transit">${iconHtml('trash')} ${esc(ui(lang, 'transitDeleteBtn'))}</button>`
            : '<span></span>') +
          '<div class="modal-actions" style="margin-top:0">' +
            `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
            `<button type="submit" class="btn btn-primary btn-sm">${esc(ui(lang, 'saveBtn'))}</button>` +
          '</div>' +
        '</div>' +
      '</form>';
  } else if (type === 'add-link' && trip && payload) {
    inner =
      `<h3 class="card-heading">${iconHtml('globe')} ${esc(ui(lang, 'addWebsiteLinkTitle'))}</h3>` +
      (payload.stopTitle ? `<div class="card-sub">${esc(payload.stopTitle)}</div>` : '') +
      '<form data-action="submit-add-link">' +
        '<div class="field-group">' +
          `<label class="field-label" for="al-label">${esc(ui(lang, 'linkLabelInput'))}</label>` +
          `<input type="text" class="text-input" id="al-label" placeholder="${esc(ui(lang, 'linkLabelPlaceholder'))}" required>` +
        '</div>' +
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="al-url">${esc(ui(lang, 'linkUrlInput'))}</label>` +
          `<input type="text" class="text-input" id="al-url" placeholder="${esc(ui(lang, 'linkUrlPlaceholder'))}" required>` +
        '</div>' +
        '<div class="modal-actions" style="margin-top:10px">' +
          `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
          `<button type="submit" class="btn btn-primary btn-sm">${esc(ui(lang, 'saveBtn'))}</button>` +
        '</div>' +
      '</form>';
  } else if (type === 'new-trip') {
    const todayIso = new Date().toISOString().slice(0, 10);
    inner =
      `<h3 class="card-heading">${esc(ui(lang, 'newTripModalTitle'))}</h3>` +
      '<form data-action="submit-new-trip">' +
        '<div class="field-group">' +
          `<label class="field-label" for="nt-title">${esc(ui(lang, 'tripTitleLabel'))}</label>` +
          `<input type="text" class="text-input" id="nt-title" placeholder="${esc(ui(lang, 'tripTitlePlaceholder'))}" required>` +
        '</div>' +
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="nt-city">${esc(ui(lang, 'tripCityLabel'))}</label>` +
          `<input type="text" class="text-input" id="nt-city" placeholder="${esc(ui(lang, 'tripCityPlaceholder'))}" required>` +
        '</div>' +
        '<div class="field-row-2" style="margin-top:8px">' +
          '<div class="field-group">' +
            `<label class="field-label" for="nt-start">${esc(ui(lang, 'tripStartLabel'))}</label>` +
            `<input type="date" class="text-input tabular" id="nt-start" value="${todayIso}" required>` +
          '</div>' +
          '<div class="field-group">' +
            `<label class="field-label" for="nt-days">${esc(ui(lang, 'tripDaysLabel'))}</label>` +
            '<input type="number" min="1" max="30" class="text-input tabular" id="nt-days" value="5" required>' +
          '</div>' +
        '</div>' +
        '<div class="field-row-2" style="margin-top:8px">' +
          '<div class="field-group">' +
            `<label class="field-label" for="nt-cur">${esc(ui(lang, 'tripCurrencyLabel'))}</label>` +
            '<input type="text" maxlength="5" class="text-input" id="nt-cur" value="JPY" required>' +
          '</div>' +
          '<div class="field-group">' +
            `<label class="field-label" for="nt-fx">${esc(ui(lang, 'tripFxLabel'))}</label>` +
            '<input type="number" step="0.01" min="0.01" class="text-input tabular" id="nt-fx" value="20" required>' +
          '</div>' +
        '</div>' +
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="nt-pax">${esc(ui(lang, 'tripPaxLabel'))}</label>` +
          '<input type="number" min="1" max="20" class="text-input tabular" id="nt-pax" value="2">' +
        '</div>' +
        (hasConfiguredHomeProfile()
          ? '<div class="home-profile-apply-banner">' +
              '<label class="toggle-row" style="font-size:12.5px">' +
                '<input type="checkbox" id="nt-apply-home-profile" checked>' +
                `<span>${esc(ui(lang, 'homeProfileApplyNewTripToggle'))}</span>` +
              '</label>' +
              `<div style="font-size:11.5px;opacity:0.88">${esc([appState.homeProfile.homeName, appState.homeProfile.hubName].filter(Boolean).join(' ⇄ '))}</div>` +
            '</div>'
          : '') +
        '<div class="modal-actions" style="margin-top:10px">' +
          `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
          `<button type="submit" class="btn btn-primary btn-sm">${esc(ui(lang, 'createTripBtn'))}</button>` +
        '</div>' +
      '</form>';
  } else if (type === 'trip-menu' && payload) {
    const targetTrip = appState.trips.find((t) => String(t.id) === String(payload.tripId));
    if (!targetTrip) return;
    inner =
      `<h3 class="card-heading">${esc(bi(targetTrip.shortTitle || targetTrip.title, lang))}</h3>` +
      `<div class="card-sub">${esc(bi(targetTrip.dateRange, lang))}</div>` +
      '<div class="modal-actions-stack">' +
        `<button type="button" class="btn btn-primary btn-block" data-action="open-edit-trip-info" data-trip-id="${esc(targetTrip.id)}">${iconHtml('edit')} ${esc(ui(lang, 'editTripInfoBtn'))}</button>` +
        `<button type="button" class="btn btn-block" data-action="shelf-export-plan" data-trip-id="${esc(targetTrip.id)}">${iconHtml('download')} ${esc(ui(lang, 'tripMenuExportPlan'))}</button>` +
        `<button type="button" class="btn btn-block" data-action="shelf-export-full" data-trip-id="${esc(targetTrip.id)}">${iconHtml('download')} ${esc(ui(lang, 'tripMenuExportFull'))}</button>` +
        `<button type="button" class="btn btn-block" data-action="shelf-export-kml" data-trip-id="${esc(targetTrip.id)}">${iconHtml('map')} ${esc(ui(lang, 'tripMenuExportKml'))}</button>` +
        `<button type="button" class="btn btn-block" data-action="shelf-duplicate" data-trip-id="${esc(targetTrip.id)}">${iconHtml('copy')} ${esc(ui(lang, 'tripMenuDuplicate'))}</button>` +
        `<button type="button" class="btn btn-block" style="color:var(--status-danger)" data-action="shelf-delete" data-trip-id="${esc(targetTrip.id)}">${esc(ui(lang, 'tripMenuDelete'))}</button>` +
        `<button type="button" class="btn btn-block" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
      '</div>';
  } else if (type === 'edit-trip-info' && payload) {
    const targetTrip = appState.trips.find((t) => String(t.id) === String(payload.tripId)) || trip;
    if (!targetTrip) return;
    const tMode = (targetTrip.flights && targetTrip.flights.transportMode) || 'plane';
    const modeChoices = [
      { id: 'plane', label: ui(lang, 'transportModePlane') },
      { id: 'train', label: ui(lang, 'transportModeTrain') },
      { id: 'ferry', label: ui(lang, 'transportModeFerry') },
      { id: 'car', label: ui(lang, 'transportModeCar') },
      { id: 'bus', label: ui(lang, 'transportModeBus') }
    ];
    const legs = (targetTrip.flights && Array.isArray(targetTrip.flights.legs)) ? targetTrip.flights.legs : [];

    inner =
      `<h3 class="card-heading">${iconHtml('edit')} ${esc(ui(lang, 'editTripInfoTitle'))}</h3>` +
      `<form data-action="submit-edit-trip-info" data-trip-id="${esc(targetTrip.id)}">` +
        '<div class="field-group">' +
          `<label class="field-label" for="eti-title">${esc(ui(lang, 'tripTitleLabel'))} *</label>` +
          `<input type="text" class="text-input" id="eti-title" value="${esc(bi(targetTrip.title, lang))}" required>` +
        '</div>' +
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="eti-short-title">${esc(ui(lang, 'tripShortTitleLabel'))}</label>` +
          `<input type="text" class="text-input" id="eti-short-title" value="${esc(bi(targetTrip.shortTitle || targetTrip.title, lang))}">` +
        '</div>' +
        '<div class="field-row-2" style="margin-top:8px">' +
          '<div class="field-group">' +
            `<label class="field-label" for="eti-start">${esc(ui(lang, 'tripStartLabel'))}</label>` +
            `<input type="date" class="text-input tabular" id="eti-start" value="${esc(targetTrip.startDateIso || '')}">` +
          '</div>' +
          '<div class="field-group">' +
            `<label class="field-label" for="eti-pax">${esc(ui(lang, 'tripPaxLabel'))}</label>` +
            `<input type="number" min="1" max="30" class="text-input tabular" id="eti-pax" value="${esc(targetTrip.pax || 2)}">` +
          '</div>' +
        '</div>' +
        '<label class="toggle-row" style="margin-top:6px;font-size:12px">' +
          '<input type="checkbox" id="eti-redate-days">' +
          `<span>${esc(ui(lang, 'tripRedateDaysToggle'))}</span>` +
        '</label>' +
        '<div class="field-group" style="margin-top:8px">' +
          `<label class="field-label" for="eti-date-range">${esc(ui(lang, 'tripDateRangeLabel'))}</label>` +
          `<input type="text" class="text-input" id="eti-date-range" value="${esc(bi(targetTrip.dateRange, lang))}">` +
        '</div>' +
        '<div class="field-row-2" style="margin-top:8px">' +
          '<div class="field-group">' +
            `<label class="field-label" for="eti-city">${esc(ui(lang, 'tripCityLabel'))}</label>` +
            `<input type="text" class="text-input" id="eti-city" value="${esc(bi(targetTrip.destination && targetTrip.destination.city, lang))}">` +
          '</div>' +
          '<div class="field-group">' +
            `<label class="field-label" for="eti-country">${esc(ui(lang, 'tripCountryLabel'))}</label>` +
            `<input type="text" class="text-input" id="eti-country" value="${esc(bi(targetTrip.destination && targetTrip.destination.country, lang))}">` +
          '</div>' +
        '</div>' +
        '<div class="editor-subbox" style="margin-top:10px">' +
          `<div class="editor-subbox-title">${iconHtml('calc')} ${esc(ui(lang, 'homeLabel'))} / ${esc(ui(lang, 'localLabel'))}</div>` +
          '<div class="field-row-2" style="margin-top:6px">' +
            '<div class="field-group">' +
              `<label class="field-label" for="eti-home-cur">${esc(ui(lang, 'tripHomeCurLabel'))}</label>` +
              `<input type="text" maxlength="5" class="text-input" id="eti-home-cur" value="${esc((targetTrip.home && targetTrip.home.currency) || 'HKD')}">` +
            '</div>' +
            '<div class="field-group">' +
              `<label class="field-label" for="eti-home-sym">${esc(ui(lang, 'tripHomeSymLabel'))}</label>` +
              `<input type="text" maxlength="6" class="text-input" id="eti-home-sym" value="${esc((targetTrip.home && targetTrip.home.symbol) || 'HK$')}">` +
            '</div>' +
          '</div>' +
          '<div class="field-row-3" style="margin-top:6px">' +
            '<div class="field-group">' +
              `<label class="field-label" for="eti-local-cur">${esc(ui(lang, 'tripCurrencyLabel'))}</label>` +
              `<input type="text" maxlength="5" class="text-input" id="eti-local-cur" value="${esc((targetTrip.destination && targetTrip.destination.currency) || 'USD')}">` +
            '</div>' +
            '<div class="field-group">' +
              `<label class="field-label" for="eti-local-sym">${esc(ui(lang, 'tripLocalSymLabel'))}</label>` +
              `<input type="text" maxlength="6" class="text-input" id="eti-local-sym" value="${esc((targetTrip.destination && targetTrip.destination.symbol) || '$')}">` +
            '</div>' +
            '<div class="field-group">' +
              `<label class="field-label" for="eti-fx">${esc(ui(lang, 'tripFxLabel'))}</label>` +
              `<input type="number" step="0.01" min="0.01" class="text-input tabular" id="eti-fx" value="${esc(targetTrip.fxRate || 1)}">` +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="editor-subbox" style="margin-top:10px" id="eti-transport-box">' +
          `<div class="editor-subbox-title">${transportModeIcon(tMode)} ${esc(ui(lang, 'transportModeLabel'))}</div>` +
          `<input type="hidden" id="eti-transport-mode" value="${esc(tMode)}">` +
          '<div class="mode-picker-row" style="margin-top:6px">' +
            modeChoices
              .map(
                (mc) =>
                  `<button type="button" class="mode-picker-btn eti-mode-btn${tMode === mc.id ? ' active' : ''}" data-action="eti-select-transport" data-mode="${mc.id}">` +
                    `${transportModeIcon(mc.id)} <span>${esc(mc.label)}</span>` +
                  '</button>'
              )
              .join('') +
          '</div>' +
          (legs.length
            ? '<div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">' +
                `<div class="field-label">${esc(ui(lang, 'legTransportModeLabel'))}</div>` +
                legs
                  .map((lg, li) => {
                    const lgLabel = `${bi(lg.type, lang) || `#${li + 1}`} ${lg.flightNo ? `(${lg.flightNo})` : ''}`.trim();
                    const curLegMode = lg.transportMode || '';
                    return (
                      '<div class="eti-leg-mode-row">' +
                        `<span style="font-size:12px;font-weight:600;color:var(--text-primary)">${esc(lgLabel)}</span>` +
                        `<select class="text-input eti-leg-mode-sel" data-leg-index="${li}">` +
                          `<option value=""${!curLegMode ? ' selected' : ''}>${esc(ui(lang, 'legTransportDefault'))}</option>` +
                          modeChoices
                            .map((mc) => `<option value="${mc.id}"${curLegMode === mc.id ? ' selected' : ''}>${esc(mc.label)}</option>`)
                            .join('') +
                        '</select>' +
                      '</div>'
                    );
                  })
                  .join('') +
              '</div>'
            : '') +
        '</div>' +
        '<div class="modal-actions" style="margin-top:12px">' +
          `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
          `<button type="submit" class="btn btn-primary btn-sm">${esc(ui(lang, 'saveBtn'))}</button>` +
        '</div>' +
      '</form>';
  } else if (type === 'day-anchors' && trip && payload) {
    const day = (trip.days || []).find((d) => d.id === payload.dayId);
    if (!day) return;
    const allDays = trip.days || [];
    const dayIdx = allDays.findIndex((d) => d.id === day.id);
    const isFirstOrLastDay = dayIdx === 0 || dayIdx === allDays.length - 1;
    const hasHomeProf = hasConfiguredHomeProfile();

    const renderAnchorBlock = (prefix, titleKey, rawAnchor) => {
      const curType = rawAnchor ? rawAnchor.type : 'auto';
      const labelVal = rawAnchor ? bi(rawAnchor.label, lang) : '';
      const coordsVal = rawAnchor && isValidLatLng(rawAnchor.lat, rawAnchor.lng)
        ? `${rawAnchor.lat.toFixed(6)}, ${rawAnchor.lng.toFixed(6)}`
        : '';
      const timeVal = rawAnchor && typeof rawAnchor.timeMin === 'number' ? minutesToClock(rawAnchor.timeMin) : '';
      const showDetails = curType === 'home' || curType === 'airport' || curType === 'station' || curType === 'custom';

      return (
        '<div class="editor-subbox" style="margin-top:8px">' +
          `<div class="editor-subbox-title">${iconHtml('anchorPin')} ${esc(ui(lang, titleKey))}</div>` +
          '<div class="field-group" style="margin-top:6px">' +
            `<select class="text-input da-type-select" id="${prefix}-type" data-prefix="${prefix}">` +
              `<option value="auto"${curType === 'auto' ? ' selected' : ''}>${esc(ui(lang, 'anchorTypeAuto'))}</option>` +
              `<option value="hotel"${curType === 'hotel' ? ' selected' : ''}>${esc(ui(lang, 'anchorTypeHotel'))}</option>` +
              `<option value="home"${curType === 'home' ? ' selected' : ''}>${esc(ui(lang, 'anchorTypeHome'))}</option>` +
              `<option value="airport"${curType === 'airport' ? ' selected' : ''}>${esc(ui(lang, 'anchorTypeAirport'))}</option>` +
              `<option value="station"${curType === 'station' ? ' selected' : ''}>${esc(ui(lang, 'anchorTypeStation'))}</option>` +
              `<option value="custom"${curType === 'custom' ? ' selected' : ''}>${esc(ui(lang, 'anchorTypeCustom'))}</option>` +
              `<option value="none"${curType === 'none' ? ' selected' : ''}>${esc(ui(lang, 'anchorTypeNone'))}</option>` +
            '</select>' +
          '</div>' +
          `<div id="${prefix}-custom-wrap" style="margin-top:6px;display:${showDetails ? 'flex' : 'none'};flex-direction:column;gap:6px">` +
            `<input type="text" class="text-input" id="${prefix}-label" value="${esc(labelVal)}" placeholder="${esc(ui(lang, 'anchorCustomNamePlaceholder'))}">` +
            '<div class="station-coords-row">' +
              `<input type="text" class="text-input tabular" id="${prefix}-coords" value="${esc(coordsVal)}" placeholder="${esc(ui(lang, 'anchorCoordsPlaceholder'))}">` +
              `<button type="button" class="btn btn-sm" data-action="da-find-anchor" data-prefix="${prefix}">${iconHtml('search')} ${esc(ui(lang, 'stationFindBtn'))}</button>` +
            '</div>' +
          '</div>' +
          `<div id="${prefix}-time-wrap" class="field-group" style="margin-top:6px;display:${curType === 'none' ? 'none' : 'flex'}">` +
            `<label class="field-label" for="${prefix}-time">${esc(ui(lang, 'anchorTimeLabel'))}</label>` +
            `<input type="time" class="text-input tabular" id="${prefix}-time" value="${esc(timeVal)}">` +
          '</div>' +
        '</div>'
      );
    };

    inner =
      `<h3 class="card-heading">${iconHtml('anchorPin')} ${esc(ui(lang, 'dayAnchorsModalTitle'))}</h3>` +
      `<div class="card-sub">${esc(ui(lang, 'dayPrefix') + day.dayNumber + ui(lang, 'daySuffix') + ' · ' + bi(day.dateLabel, lang))}</div>` +
      (isFirstOrLastDay
        ? (hasHomeProf
            ? '<div class="home-profile-apply-banner">' +
                `<div style="font-size:12px;font-weight:700">${esc([appState.homeProfile.homeName, appState.homeProfile.hubName].filter(Boolean).join(' ⇄ '))}</div>` +
                `<button type="button" class="btn btn-primary btn-sm" data-action="da-apply-home-profile" data-day-id="${esc(day.id)}">${iconHtml('home')} ${esc(ui(lang, 'homeProfileApplyDayBtn'))}</button>` +
              '</div>'
            : `<div class="card-sub" style="font-size:11.5px;margin-top:4px">${esc(ui(lang, 'homeProfileNotSetHint'))}</div>`)
        : '') +
      `<form data-action="submit-day-anchors" data-day-id="${esc(day.id)}">` +
        renderAnchorBlock('da-start', 'dayStartAnchorLabel', day.startAnchor) +
        renderAnchorBlock('da-end', 'dayEndAnchorLabel', day.endAnchor) +
        '<div class="modal-actions" style="margin-top:12px">' +
          `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
          `<button type="submit" class="btn btn-primary btn-sm">${esc(ui(lang, 'saveBtn'))}</button>` +
        '</div>' +
      '</form>';
  } else if (type === 'kml-export') {
    const targetTrip = (payload && payload.tripId ? appState.trips.find((t) => t.id === payload.tripId) : null) || trip;
    if (!targetTrip) return;
    const routeCacheMap = payload && payload.routeCacheMap instanceof Map ? payload.routeCacheMap : null;
    const includeHomeFolder = Boolean(payload && payload.includeHomeFolder);
    const stats = analyzeKmlExport(targetTrip, lang, routeCacheMap, { includeHomeFolder });
    const fetchingRoutes = Boolean(payload && payload.fetchingRoutes);

    const dayRouteRows = (targetTrip.days || [])
      .map((d, idx) => {
        const routes = buildGoogleMultiStopDayRoutes(targetTrip, d, idx, lang);
        if (!routes.length) return '';
        const dayLbl = `${ui(lang, 'dayPrefix')}${d.dayNumber}${ui(lang, 'daySuffix')}`;
        return (
          '<div class="kml-day-route-row">' +
            `<span class="kml-day-route-label">${esc(dayLbl)} <span class="card-sub" style="font-size:11px">(${esc(bi(d.dateLabel, lang))})</span></span>` +
            '<div class="kml-day-route-links">' +
              routes
                .map((r) => {
                  const btnTxt = routes.length > 1
                    ? `${lang === 'zh-Hant' ? `第 ${r.part}/${r.totalParts} 段` : `Part ${r.part}/${r.totalParts}`}`
                    : ui(lang, 'openDayRouteGmapsShort');
                  return `<a class="btn btn-sm day-gmaps-route-btn" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${iconHtml('navigation')} ${esc(btnTxt)}</a>`;
                })
                .join('') +
            '</div>' +
          '</div>'
        );
      })
      .filter(Boolean)
      .join('');

    inner =
      `<h3 class="card-heading">${iconHtml('map')} ${esc(ui(lang, 'kmlModalTitle'))}</h3>` +
      `<div class="card-sub">${esc(bi(targetTrip.shortTitle || targetTrip.title, lang))}</div>` +
      (stats.hasHomeData
        ? '<div class="kml-scope-box">' +
            '<label class="kml-scope-opt">' +
              `<input type="radio" name="kml-home-scope" value="dest"${!includeHomeFolder ? ' checked' : ''}>` +
              `<span>${esc(ui(lang, 'kmlRegionDestOnly'))}</span>` +
            '</label>' +
            '<label class="kml-scope-opt">' +
              `<input type="radio" name="kml-home-scope" value="with-home"${includeHomeFolder ? ' checked' : ''}>` +
              `<span>${esc(ui(lang, 'kmlRegionIncludeHome'))}</span>` +
            '</label>' +
          '</div>'
        : '') +
      `<p class="detail-note-text">${esc(ui(lang, 'kmlSummaryStats', { pinned: stats.totalPinned, folders: stats.folderCount }))}</p>` +
      (stats.totalRoadLegs > 0
        ? (stats.missingRoadLegs === 0
            ? `<div class="pill pill-success">${iconHtml('checkCircle')} ${esc(ui(lang, 'kmlRoadCacheAllReady', { total: stats.totalRoadLegs }))}</div>`
            : '<div class="kml-cache-box">' +
                `<div class="kml-cache-msg">${esc(ui(lang, 'kmlRoadCacheSummary', { cached: stats.cachedRoadLegs, total: stats.totalRoadLegs }))}</div>` +
                `<button type="button" class="btn btn-sm" data-action="kml-fetch-missing-routes" data-trip-id="${esc(targetTrip.id)}"${fetchingRoutes ? ' disabled' : ''}>` +
                  `${iconHtml('route')} ${esc(fetchingRoutes ? ui(lang, 'kmlFetchingRoutesBtn') : ui(lang, 'kmlFetchMissingRoutesBtn', { n: stats.uniqueMissingRoadLegs }))}` +
                '</button>' +
              '</div>')
        : '') +
      (stats.totalUnpinned > 0
        ? `<div class="pill pill-warning">${iconHtml('alert')} ${esc(ui(lang, 'kmlUnpinnedNote', { n: stats.totalUnpinned }))}</div>`
        : '') +
      (stats.groupedForLimit
        ? `<div class="pill pill-tint">${esc(ui(lang, 'kmlGroupedNote'))}</div>`
        : '') +
      (dayRouteRows
        ? '<div class="editor-subbox">' +
            `<div class="editor-subbox-title">${iconHtml('navigation')} ${esc(ui(lang, 'kmlDayRoutesSectionTitle'))}</div>` +
            `<div class="card-sub" style="font-size:11.5px;margin-top:2px">${esc(ui(lang, 'kmlDayRoutesSectionSub'))}</div>` +
            `<div class="kml-day-routes-list">${dayRouteRows}</div>` +
          '</div>'
        : '') +
      '<div class="kml-steps-box">' +
        `<strong style="color:var(--text-primary);font-size:12.5px">${esc(ui(lang, 'kmlInstructionsTitle'))}</strong>` +
        '<div class="kml-step-row">' +
          '<span class="kml-step-num">1</span>' +
          `<span>${esc(ui(lang, 'kmlStep1'))}</span>` +
        '</div>' +
        '<div class="kml-step-row">' +
          '<span class="kml-step-num">2</span>' +
          `<span>${esc(ui(lang, 'kmlStep2'))}</span>` +
        '</div>' +
      '</div>' +
      '<div class="modal-actions">' +
        `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
        `<button type="button" class="btn btn-primary btn-sm" data-action="download-kml-now" data-trip-id="${esc(targetTrip.id)}"${stats.totalPinned === 0 ? ' disabled' : ''}>${iconHtml('download')} ${esc(ui(lang, 'kmlDownloadBtn'))}</button>` +
      '</div>';
  } else if (type === 'drop-pin-assign' && trip && payload) {
    const coordsText = formatCoordsShort(payload.lat, payload.lng);
    const unpinnedList = [];
    (trip.days || []).forEach((d) => {
      (d.stops || []).forEach((s) => {
        if (!isValidLatLng(s.lat, s.lng)) {
          unpinnedList.push({
            containerId: d.id,
            dayLabel: `${ui(lang, 'dayPrefix')}${d.dayNumber}${ui(lang, 'daySuffix')}`,
            stop: s
          });
        }
      });
    });
    (trip.unassignedPlaces || []).forEach((s) => {
      if (!isValidLatLng(s.lat, s.lng)) {
        unpinnedList.push({
          containerId: 'unassigned',
          dayLabel: ui(lang, 'unassigned'),
          stop: s
        });
      }
    });

    inner =
      `<h3 class="card-heading">${iconHtml('pin')} ${esc(ui(lang, 'dropPinAssignTitle'))}</h3>` +
      `<div class="pill pill-success tabular" style="align-self:flex-start">${iconHtml('crosshair')} ${esc(coordsText)}</div>` +
      `<button type="button" class="btn btn-primary btn-block" data-action="drop-pin-create-activity">${iconHtml('plus')} ${esc(ui(lang, 'dropPinAssignCreateBtn'))}</button>` +
      `<div class="field-label" style="margin-top:4px">${esc(ui(lang, 'dropPinAssignExistingTitle'))}</div>` +
      (unpinnedList.length
        ? '<div class="quick-pick-list">' +
            unpinnedList
              .map(
                (item) =>
                  `<button type="button" class="quick-pick-item" data-action="drop-pin-apply-stop" data-container="${esc(item.containerId)}" data-stop-id="${esc(item.stop.id)}">` +
                    '<div style="min-width:0">' +
                      `<div style="font-size:13px;font-weight:700;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(bi(item.stop.title, lang))}</div>` +
                      `<div style="font-size:11px;color:var(--text-muted)">${esc(item.dayLabel)}</div>` +
                    '</div>' +
                    `<span class="pill pill-primary" style="flex-shrink:0">${iconHtml('pin')}</span>` +
                  '</button>'
              )
              .join('') +
          '</div>'
        : `<div class="card-low" style="font-size:12.5px;color:var(--text-muted)">${esc(ui(lang, 'dropPinAssignNoneUnpinned'))}</div>`) +
      '<div class="modal-actions">' +
        `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
      '</div>';
  } else if (type === 'photo-crop' && trip && payload) {
    const imgUrl = payload.attachmentId ? getMediaUrl(payload.attachmentId) : '';
    const crop = payload.crop || { x: 50, y: 50, zoom: 1 };
    const x = Number.isFinite(Number(crop.x)) ? Number(crop.x) : 50;
    const y = Number.isFinite(Number(crop.y)) ? Number(crop.y) : 50;
    const zoom = Number.isFinite(Number(crop.zoom)) ? Number(crop.zoom) : 1;
    const previewStyle = `object-position:${x}% ${y}%;transform:scale(${zoom.toFixed(2)});transform-origin:${x}% ${y}%`;

    inner =
      `<h3 class="card-heading">${iconHtml('crop')} ${esc(ui(lang, 'cropModalTitle'))}</h3>` +
      `<div class="card-sub">${esc(ui(lang, 'cropModalHint'))}</div>` +
      '<div class="crop-aspect-tabs" role="group">' +
        `<button type="button" class="pill ${payload.aspect === 'square' ? 'pill-primary' : 'pill-outline'}" data-action="crop-set-aspect" data-aspect="square">1:1</button>` +
        `<button type="button" class="pill ${!payload.aspect || payload.aspect === 'card' ? 'pill-primary' : 'pill-outline'}" data-action="crop-set-aspect" data-aspect="card">4:3</button>` +
        `<button type="button" class="pill ${payload.aspect === 'banner' ? 'pill-primary' : 'pill-outline'}" data-action="crop-set-aspect" data-aspect="banner">16:9</button>` +
      '</div>' +
      `<div class="crop-stage-wrap">` +
        `<div id="crop-stage" class="crop-stage is-aspect-${esc(payload.aspect || 'card')}">` +
          (imgUrl
            ? `<img id="crop-preview-img" src="${esc(imgUrl)}" alt="" draggable="false" style="${esc(previewStyle)}">`
            : `<div class="media-missing">${iconHtml('image')}</div>`) +
          '<div class="crop-grid-overlay" aria-hidden="true"></div>' +
        '</div>' +
      '</div>' +
      '<div class="crop-slider-row">' +
        `<label class="field-label" for="crop-zoom-slider">${esc(ui(lang, 'cropZoomLabel'))}</label>` +
        `<input type="range" id="crop-zoom-slider" min="1" max="2.5" step="0.05" value="${esc(zoom.toFixed(2))}">` +
        `<span id="crop-zoom-readout" class="pill tabular">${zoom.toFixed(2)}×</span>` +
      '</div>' +
      '<div class="modal-actions-between" style="margin-top:8px">' +
        `<button type="button" class="btn btn-sm" data-action="crop-reset-auto">${esc(ui(lang, 'cropResetAutoBtn'))}</button>` +
        '<div class="modal-actions" style="margin-top:0">' +
          `<button type="button" class="btn btn-sm" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
          `<button type="button" class="btn btn-primary btn-sm" data-action="save-photo-crop">${esc(ui(lang, 'saveBtn'))}</button>` +
        '</div>' +
      '</div>';
  } else if (type === 'unsaved-leave') {
    inner =
      `<div style="display:flex;align-items:center;gap:8px;color:var(--status-warning)">${iconHtml('alert')} <h3 class="card-heading" style="color:var(--text-primary)">${esc(ui(lang, 'unsavedModalTitle'))}</h3></div>` +
      `<p class="detail-note-text">${esc(ui(lang, 'unsavedModalBody'))}</p>` +
      '<div class="modal-actions-stack">' +
        `<button type="button" class="btn btn-primary btn-block" data-action="leave-export-plan">${iconHtml('download')} ${esc(ui(lang, 'exportPlanOnly'))}</button>` +
        `<button type="button" class="btn btn-block" data-action="leave-export-full">${iconHtml('download')} ${esc(ui(lang, 'exportFullBackup'))}</button>` +
        `<button type="button" class="btn btn-block" data-action="leave-print-pdf">${iconHtml('printer')} ${esc(ui(lang, 'printGuide'))}</button>` +
        `<button type="button" class="btn btn-block" style="color:var(--status-danger)" data-action="confirm-leave-shelf">${esc(ui(lang, 'leaveAnywayBtn'))}</button>` +
        `<button type="button" class="btn btn-block" data-action="close-modal">${esc(ui(lang, 'stayBtn'))}</button>` +
      '</div>';
  } else if (type === 'import-conflict' && payload) {
    const isFull = payload.kind === 'full';
    const badgeText = isFull
      ? ui(lang, 'importConflictBadgeFull', { n: Number(payload.attachmentCount || 0) })
      : ui(lang, 'importConflictBadgePlan');
    const updateHint = isFull
      ? ui(lang, 'importConflictUpdateHintFull')
      : ui(lang, 'importConflictUpdateHintPlan');
    inner =
      `<h3 class="modal-title">${esc(ui(lang, 'importConflictTitle'))}</h3>` +
      `<div style="margin-top:6px"><span class="pill ${isFull ? 'pill-tint' : 'pill-outline'}">${esc(badgeText)}</span></div>` +
      `<p class="modal-sub" style="margin-top:8px">${esc(ui(lang, 'importConflictSub', { name: payload.existingTitle || '', id: payload.targetTripId || '' }))}</p>` +
      '<div style="display:flex;flex-direction:column;gap:8px;margin-top:14px">' +
        `<button type="button" class="btn btn-primary btn-block" data-action="import-conflict-update">${iconHtml('upload')} ${esc(ui(lang, 'importConflictUpdateBtn'))}</button>` +
        `<div class="card-sub" style="font-size:11.5px;margin:-2px 4px 4px">${esc(updateHint)}</div>` +
        `<button type="button" class="btn btn-block" data-action="import-conflict-copy">${iconHtml('copy')} ${esc(ui(lang, 'importConflictCopyBtn'))}</button>` +
        `<div class="card-sub" style="font-size:11.5px;margin:-2px 4px 4px">${esc(ui(lang, 'importConflictCopyHint'))}</div>` +
        `<button type="button" class="btn btn-block" data-action="close-modal">${esc(ui(lang, 'cancelBtn'))}</button>` +
      '</div>';
  }

  el.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true">${inner}</div>`;
}

export function renderMediaOverlay() {
  const el = document.getElementById('media-overlay');
  if (!el) return;
  const ov = appState.overlay;
  const open = Boolean(ov && ov.open && Array.isArray(ov.items) && ov.items.length > 0);
  el.classList.toggle('open', open);
  el.classList.toggle('is-qr', open && ov.type === 'qr');
  el.classList.toggle('is-image', open && ov.type !== 'qr');
  el.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (!open) {
    el.innerHTML = '';
    return;
  }

  const lang = appState.prefs.lang;
  const idx = Math.max(0, Math.min(ov.items.length - 1, Number(ov.index || 0)));
  const item = ov.items[idx];
  const imgUrl = getMediaUrl(item.attachmentId);
  const zoom = Number(ov.zoom || 1);
  const multi = ov.items.length > 1;
  const isQr = ov.type === 'qr';

  el.innerHTML =
    '<div class="media-overlay-bar">' +
      '<div class="media-overlay-titles">' +
        `<div class="media-overlay-title">${esc(ov.title || (isQr ? ui(lang, 'showQrBtn') : ''))}</div>` +
        `<div class="media-overlay-sub tabular">${esc(item.label || '')}${multi ? `${item.label ? ' · ' : ''}${idx + 1} / ${ov.items.length}` : ''}</div>` +
      '</div>' +
      '<div class="media-overlay-controls">' +
        `<button type="button" class="media-ov-btn" data-action="overlay-zoom-out" aria-label="Zoom out">${iconHtml('zoomOut')}</button>` +
        `<button type="button" class="media-ov-btn tabular" data-action="overlay-zoom-reset">${Math.round(zoom * 100)}%</button>` +
        `<button type="button" class="media-ov-btn" data-action="overlay-zoom-in" aria-label="Zoom in">${iconHtml('zoomIn')}</button>` +
        `<button type="button" class="media-ov-btn is-close" data-action="close-overlay" aria-label="Close">${iconHtml('close')}</button>` +
      '</div>' +
    '</div>' +
    '<div class="media-overlay-stage" id="media-overlay-stage">' +
      (multi
        ? `<button type="button" class="media-ov-nav is-prev" data-action="overlay-prev" aria-label="Previous">${iconHtml('chevronLeft')}</button>`
        : '') +
      '<div class="media-overlay-img-wrap">' +
        (imgUrl
          ? `<img id="media-overlay-img" class="media-overlay-img${isQr ? ' is-qr-img' : ''}" src="${esc(imgUrl)}" alt="${esc(item.label || ov.title || '')}" style="transform:scale(${zoom.toFixed(2)})">`
          : `<div class="media-overlay-missing">${iconHtml('image')}</div>`) +
      '</div>' +
      (multi
        ? `<button type="button" class="media-ov-nav is-next" data-action="overlay-next" aria-label="Next">${iconHtml('chevronRight')}</button>`
        : '') +
    '</div>' +
    (isQr
      ? `<div class="media-overlay-foot">${esc(ui(lang, 'qrViewerHint'))}</div>`
      : multi
        ? '<div class="media-overlay-dots">' +
            ov.items.map((_, i) => `<span class="media-ov-dot${i === idx ? ' active' : ''}"></span>`).join('') +
          '</div>'
        : '');
}
