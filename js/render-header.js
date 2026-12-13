// ============================================================================
// Travel Studio v3 — Header Renderer (Shelf 1-Row & Trip Slim 2-Row + Tabs)
// ============================================================================

import { bi, esc, iconHtml, ui } from './i18n.js';
import { homeCur, localCur } from './format.js';
import { detectDayConflicts } from './conflicts.js';
import { getStopPlaceKey } from './schema.js';
import { appState, formatSavedClock, getActiveTrip } from './state.js';

function renderThemeSwitcher(theme) {
  return (
    '<div class="theme-switcher" role="group" aria-label="Lighting Theme">' +
      `<button type="button" class="theme-btn ${theme === 'bright' ? 'active' : ''}" data-action="set-theme" data-theme="bright" title="Bright">${iconHtml('sun')}</button>` +
      `<button type="button" class="theme-btn ${theme === 'pale-yellow' ? 'active' : ''}" data-action="set-theme" data-theme="pale-yellow" title="Pale Yellow">${iconHtml('book')}</button>` +
      `<button type="button" class="theme-btn ${theme === 'dark' ? 'active' : ''}" data-action="set-theme" data-theme="dark" title="Dark">${iconHtml('moon')}</button>` +
    '</div>'
  );
}

function countDirectoryTotal(trip) {
  const keys = new Set();
  if (trip.hotel && trip.hotel.name) keys.add('hotel-base');
  (trip.days || []).forEach((d) => {
    (d.stops || []).forEach((s) => {
      const k = getStopPlaceKey(s);
      if (k) keys.add(k);
    });
  });
  (trip.unassignedPlaces || []).forEach((s) => {
    const k = getStopPlaceKey(s);
    if (k) keys.add(k);
  });
  return keys.size;
}

export function renderHeader() {
  const headerEl = document.getElementById('app-header');
  if (!headerEl) return;

  const lang = appState.prefs.lang;
  const theme = appState.prefs.theme;
  const langLabel = lang === 'zh-Hant' ? '繁 / EN' : 'EN / 繁';

  if (appState.view === 'shelf') {
    headerEl.innerHTML =
      '<div class="shelf-header-bar">' +
        '<div class="shelf-brand">' +
          `<h1 class="shelf-brand-title">${esc(ui(lang, 'appTitle'))}</h1>` +
          `<div class="shelf-brand-sub">${esc(ui(lang, 'appSub'))}</div>` +
        '</div>' +
        '<div class="top-controls">' +
          `<button type="button" class="lang-pill" data-action="toggle-lang" aria-label="Switch Language">${langLabel}</button>` +
          renderThemeSwitcher(theme) +
        '</div>' +
      '</div>';
    return;
  }

  const trip = getActiveTrip();
  if (!trip) return;

  const curHomeActive = (trip.displayCurrency || 'home') === 'home';
  const canUndo = appState.undoStack.length > 0;
  const canRedo = appState.redoStack.length > 0;
  const dirCount = countDirectoryTotal(trip);

  let tabsHtml =
    `<button type="button" class="tab-pill ${appState.activeTab === 'overview' ? 'active' : ''}" data-action="select-tab" data-tab="overview">${esc(ui(lang, 'overview'))}</button>`;

  (trip.days || []).forEach((d) => {
    const det = detectDayConflicts(d, lang);
    const hasConflict = det.conflicts.length > 0;
    tabsHtml +=
      `<button type="button" class="tab-pill ${appState.activeTab === d.id ? 'active' : ''}${hasConflict ? ' has-conflict' : ''}" data-action="select-tab" data-tab="${esc(d.id)}">` +
        `${esc(ui(lang, 'dayPrefix') + d.dayNumber + ui(lang, 'daySuffix'))}` +
        (hasConflict ? '<span class="conflict-dot" aria-label="Conflict"></span>' : '') +
      '</button>';
  });

  tabsHtml +=
    `<button type="button" class="tab-pill ${appState.activeTab === 'directory' ? 'active' : ''}" data-action="select-tab" data-tab="directory">` +
      `${esc(ui(lang, 'directory'))} <span class="tab-badge">${dirCount}</span>` +
    '</button>';

  const isMapTab = appState.activeTab === 'map';
  const saveStatus = appState.saveState.status;
  const isSavedFlash = saveStatus === 'saved';
  const savedTime = formatSavedClock(appState.saveState.lastSavedAt || trip.updatedAt);
  const saveTooltip = savedTime
    ? ui(lang, 'savedAtTooltip', { time: savedTime })
    : ui(lang, 'saveNowTooltip');
  const saveIdleLabel = ui(lang, 'saveNowBtn');
  const saveActiveLabel = isSavedFlash ? ui(lang, 'savedShort') : saveIdleLabel;
  const saveIcon = isSavedFlash ? iconHtml('check') : iconHtml('save');

  // Slim 2-Row Trip Header:
  // Row 1: ← Back + Full Trip Title (never clipped) + Ultra-compact Save + Undo/Redo
  // Row 2: 繁/EN + 3-Icon Theme Switcher + Paired HKD ⇄ Local & Calc Shortcut
  headerEl.innerHTML =
    '<div class="trip-header-row1">' +
      '<div class="trip-header-left">' +
        `<button type="button" class="back-btn" data-action="back-to-shelf" aria-label="${esc(ui(lang, 'backToShelf'))}" title="${esc(ui(lang, 'backToShelf'))}">` +
          iconHtml('back') +
          (trip.dirtySinceExport ? '<span class="unsaved-dot" title="Unexported edits"></span>' : '') +
        '</button>' +
        `<h1 class="brand-title">${esc(bi(trip.shortTitle || trip.title, lang))}</h1>` +
      '</div>' +
      '<div class="undo-redo-group">' +
        `<button type="button" id="header-save-btn" class="header-save-btn${isSavedFlash ? ' is-saved' : ''}" data-action="save-now" data-idle-label="${esc(saveIdleLabel)}" data-idle-icon="${esc(iconHtml('save'))}" title="${esc(saveTooltip)}" aria-label="${esc(saveTooltip)}">` +
          `<span class="save-btn-icon">${saveIcon}</span>` +
          `<span class="save-btn-label">${esc(saveActiveLabel)}</span>` +
        '</button>' +
        `<button type="button" class="header-icon-btn" data-action="undo" ${canUndo ? '' : 'disabled'} title="${esc(ui(lang, 'undoTitle'))}" aria-label="${esc(ui(lang, 'undoTitle'))}">${iconHtml('undo')}</button>` +
        `<button type="button" class="header-icon-btn" data-action="redo" ${canRedo ? '' : 'disabled'} title="${esc(ui(lang, 'redoTitle'))}" aria-label="${esc(ui(lang, 'redoTitle'))}">${iconHtml('redo')}</button>` +
      '</div>' +
    '</div>' +
    '<div class="trip-header-row2">' +
      '<div class="top-controls">' +
        `<button type="button" class="lang-pill" data-action="toggle-lang" aria-label="Switch Language">${langLabel}</button>` +
        renderThemeSwitcher(theme) +
      '</div>' +
      '<div class="currency-group">' +
        `<button type="button" class="currency-pill" data-action="toggle-currency" aria-label="Switch Currency">` +
          `<span class="${curHomeActive ? 'cur-active' : ''}">${esc(homeCur(trip))}</span>` +
          '<span>⇄</span>' +
          `<span class="${!curHomeActive ? 'cur-active' : ''}">${esc(localCur(trip))}</span>` +
        '</button>' +
        `<button type="button" class="calc-shortcut-btn" data-action="open-calc-shortcut" title="${esc(ui(lang, 'calcShortcutAria'))}" aria-label="${esc(ui(lang, 'calcShortcutAria'))}">${iconHtml('calc')}</button>` +
      '</div>' +
    '</div>' +
    (isMapTab ? '' : `<nav id="tab-strip-slot" class="tab-strip" aria-label="Trip Sections">${tabsHtml}</nav>`);
}
