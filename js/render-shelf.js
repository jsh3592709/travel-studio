// ============================================================================
// Travel Studio v3 — Trip Shelf Start Page Renderer
// ============================================================================

import { bi, biSecondary, esc, iconHtml, ui } from './i18n.js';
import { computeBudgetSummary, formatMoneyFromHome, localCur, SHOW_BUDGET } from './format.js';
import { getStopPlaceKey } from './schema.js';
import { appState } from './state.js';

function countTripPlaces(trip) {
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

export function renderShelf() {
  const lang = appState.prefs.lang;
  const sortMode = appState.prefs.shelfSort || 'startDate';

  const sorted = [...appState.trips].sort((a, b) => {
    if (sortMode === 'createdAt') {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    }
    return String(a.startDateIso || '9999-12-31').localeCompare(String(b.startDateIso || '9999-12-31'));
  });

  let html =
    '<div class="shelf-actions-row">' +
      `<button type="button" class="btn btn-primary" data-action="open-new-trip">${iconHtml('plus')} ${esc(ui(lang, 'newTrip'))}</button>` +
      `<button type="button" class="btn" data-action="trigger-import">${iconHtml('upload')} ${esc(ui(lang, 'importBackup'))}</button>` +
    '</div>' +
    '<div class="shelf-sort-bar">' +
      `<span class="shelf-sort-label">${esc(ui(lang, 'sortBy'))}</span>` +
      '<div class="segmented-toggle" role="group" aria-label="Sort Trips">' +
        `<button type="button" class="segmented-btn ${sortMode === 'startDate' ? 'active' : ''}" data-action="set-shelf-sort" data-sort="startDate">${esc(ui(lang, 'sortStartDate'))}</button>` +
        `<button type="button" class="segmented-btn ${sortMode === 'createdAt' ? 'active' : ''}" data-action="set-shelf-sort" data-sort="createdAt">${esc(ui(lang, 'sortCreatedDate'))}</button>` +
      '</div>' +
    '</div>';

  if (!sorted.length) {
    html += `<section class="card" style="text-align:center;color:var(--text-muted);padding:26px 16px">${esc(ui(lang, 'shelfEmpty'))}</section>`;
  } else {
    sorted.forEach((trip) => {
      const budget = computeBudgetSummary(trip);
      const urgentPending = (trip.checklist || []).filter((c) => !c.done && c.priority === 'urgent').length;
      const allTodoDone = (trip.checklist || []).length > 0 && (trip.checklist || []).every((c) => c.done);
      const placesTotal = countTripPlaces(trip);
      const secTitle = biSecondary(trip.shortTitle || trip.title, lang);
      const tz = (trip.destination && trip.destination.timezone) || 'Local';

      html +=
        `<article class="trip-shelf-card" data-action="open-trip" data-trip-id="${esc(trip.id)}">` +
          '<div class="trip-shelf-card-top">' +
            '<div style="min-width:0;flex:1">' +
              `<h2 class="trip-shelf-title">${esc(bi(trip.shortTitle || trip.title, lang))}` +
                (secTitle ? ` <span class="trip-shelf-title-sec">· ${esc(secTitle)}</span>` : '') +
              '</h2>' +
              `<p class="trip-shelf-dates">${esc(bi(trip.dateRange, lang))} · ${(trip.days || []).length} ${esc(ui(lang, 'daysUnit'))}</p>` +
            '</div>' +
            `<button type="button" class="shelf-menu-btn" data-action="open-trip-menu" data-trip-id="${esc(trip.id)}" aria-label="Trip Options">${iconHtml('more')}</button>` +
          '</div>' +
          '<div class="pill-row" style="margin-top:9px">' +
            `<span class="pill pill-outline tabular">${esc(localCur(trip))} · ${esc(tz)}</span>` +
            `<span class="pill pill-success">${iconHtml('checkCircle')} ${esc(ui(lang, 'offlineReady'))}</span>` +
            (urgentPending > 0
              ? `<span class="pill pill-warning">${iconHtml('alert')} ${esc(ui(lang, 'urgentTodos', { n: urgentPending }))}</span>`
              : (allTodoDone
                  ? `<span class="pill pill-success">${iconHtml('checkCircle')} ${esc(ui(lang, 'allBooked'))}</span>`
                  : `<span class="pill pill-tint">${iconHtml('pin')} ${esc(ui(lang, 'placesSaved', { n: placesTotal }))}</span>`)) +
            (trip.dirtySinceExport
              ? `<span class="pill pill-warning">${iconHtml('alert')} ${esc(ui(lang, 'unsavedExportBadge'))}</span>`
              : '') +
          '</div>' +
          (SHOW_BUDGET && budget.plannedHome > 0
            ? '<div class="trip-shelf-budget">' +
                '<div class="trip-shelf-budget-row tabular">' +
                  `<span>${esc(ui(lang, 'tripBudget'))}</span>` +
                  `<strong>${esc(formatMoneyFromHome(trip, budget.paidHome, 'home'))} / ${esc(formatMoneyFromHome(trip, budget.plannedHome, 'home'))}</strong>` +
                '</div>' +
                `<div class="progress-track"><div class="progress-fill" style="width:${budget.pct}%"></div></div>` +
              '</div>'
            : '') +
        '</article>';
    });
  }

  html += `<div class="shelf-footer-note">${esc(ui(lang, 'shelfFooter'))}</div>`;
  return html;
}
