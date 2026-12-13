// ============================================================================
// Travel Studio v3 — Trip Overview Tab Renderer (Full v1 Carryover, No Driver)
// ============================================================================

import { bi, biSecondary, esc, iconHtml, transportModeIcon, ui } from './i18n.js';
import {
  computeBudgetSummary,
  SHOW_BUDGET,
  fmtNumber,
  formatMoneyFromHome,
  homeCur,
  localCur,
  localToHome
} from './format.js';
import { getMapProviderById, getTripDefaultMapId, renderSplitMapButton } from './maps.js';
import { appState } from './state.js';

export function renderOverview(trip) {
  const lang = appState.prefs.lang;
  const flights = trip.flights || {};
  const hotel = trip.hotel || {};
  const passes = trip.passes || [];
  const budget = computeBudgetSummary(trip);
  const defaultMapProvider = getMapProviderById(getTripDefaultMapId(trip));
  const checklist = trip.checklist || [];
  const doneTodo = checklist.filter((c) => c.done).length;
  const todoPct = checklist.length ? Math.round((doneTodo / checklist.length) * 100) : 0;

  const tzDiff = Number((trip.destination && trip.destination.utcOffset) || 9) - Number((trip.home && trip.home.utcOffset) || 8);
  const tzText = `${(trip.destination && trip.destination.timezone) || 'Local'} (${(trip.home && trip.home.timezone) || 'HKT'}${tzDiff >= 0 ? ` +${tzDiff}h` : ` ${tzDiff}h`})`;

  // Top Meta Strip
  const destCity = bi(trip.destination && trip.destination.city, lang);
  const destCountry = bi(trip.destination && trip.destination.country, lang);
  const destLabel = [destCity, destCountry].filter(Boolean).join(' · ');

  let html =
    '<section class="card meta-strip-card">' +
      '<div class="pill-row">' +
        `<span class="pill">${esc(bi(trip.dateRange, lang))}</span>` +
        (destLabel ? `<span class="pill">${iconHtml('pin')} ${esc(destLabel)}</span>` : '') +
        (trip.pax ? `<span class="pill tabular">${esc(String(trip.pax))} ${esc(ui(lang, 'adultsUnit'))}</span>` : '') +
        `<span class="pill">${iconHtml('clock')} ${esc(tzText)}</span>` +
        `<span class="pill tabular">FX: ${fmtNumber(trip.fxRate)} ${esc(localCur(trip))} = 1 ${esc(homeCur(trip))}</span>` +
        `<span class="pill">${iconHtml('map')} ${esc(bi(defaultMapProvider.label, lang))}</span>` +
      '</div>' +
      '<div class="meta-strip-actions">' +
        `<button type="button" class="btn-icon-sq" data-action="open-edit-trip-info" data-trip-id="${esc(trip.id)}" title="${esc(ui(lang, 'editTripInfoBtn'))}" aria-label="${esc(ui(lang, 'editTripInfoBtn'))}">${iconHtml('edit')}</button>` +
        `<button type="button" class="btn-icon-sq" data-action="open-sheet" data-sheet="settings" title="${esc(ui(lang, 'navSettings'))}" aria-label="Settings">${iconHtml('settings')}</button>` +
      '</div>' +
    '</section>';

  // Main Arrival / Departure Transport Card (Configurable Icon: Plane / Train / Ferry / Car / Bus)
  const tripTransportMode = flights.transportMode || 'plane';
  const transportHeading = tripTransportMode === 'plane' ? ui(lang, 'flights') : ui(lang, 'overviewTransportTitle');

  html +=
    '<section class="card">' +
      '<div class="card-header-wrap">' +
        '<div class="card-title-group">' +
          `<span class="card-icon-badge">${transportModeIcon(tripTransportMode)}</span>` +
          `<div><h2 class="card-heading">${esc(transportHeading)}</h2></div>` +
        '</div>' +
        '<div class="pill-row">' +
          `<span class="pill pill-success tabular">${iconHtml('checkCircle')} ${esc(bi(flights.status, lang))}` +
            (flights.paidHome ? ` · ${esc(formatMoneyFromHome(trip, flights.paidHome))}` : '') +
          '</span>' +
          `<button type="button" class="stop-edit-icon-btn" data-action="open-edit-trip-info" data-trip-id="${esc(trip.id)}" data-focus-transport="1" title="${esc(ui(lang, 'editTransportBtn'))}" aria-label="${esc(ui(lang, 'editTransportBtn'))}">${iconHtml('edit')}</button>` +
        '</div>' +
      '</div>';

  (flights.legs || []).forEach((leg) => {
    if (!leg || typeof leg !== 'object') return;
    const legMode = leg.transportMode || tripTransportMode;
    html +=
      '<div class="flight-leg">' +
        '<div class="flight-leg-top">' +
          `<span>${esc(bi(leg.type, lang))}${leg.airline || leg.flightNo ? ` · ${esc(leg.airline || '')} <strong>${esc(leg.flightNo || '')}</strong>` : ''}</span>` +
          `<span>${esc(bi(leg.date, lang))}</span>` +
        '</div>' +
        '<div class="flight-route">' +
          `<div><div class="flight-time tabular">${esc(leg.departTime || '')}</div><div class="flight-airport">${esc(leg.departCode || '')}${leg.departTz ? ` · ${esc(leg.departTz)}` : ''}</div></div>` +
          `<div class="flight-line">${transportModeIcon(legMode)}</div>` +
          `<div style="text-align:right"><div class="flight-time tabular">${esc(leg.arriveTime || '')}</div><div class="flight-airport">${esc(leg.arriveCode || '')}${leg.arriveTz ? ` · ${esc(leg.arriveTz)}` : ''}</div></div>` +
        '</div>' +
        (leg.note ? `<div class="card-sub" style="margin-top:5px">${esc(bi(leg.note, lang))}</div>` : '') +
      '</div>';
  });

  if (flights.ref) {
    const refText = `Ref: ${flights.ref}${flights.pin ? ` · PIN: ${flights.pin}` : ''}`;
    html +=
      '<div class="ref-box">' +
        `<span class="tabular" style="font-size:13px;font-weight:600">${esc(refText)}</span>` +
        `<button type="button" class="btn btn-sm" data-action="copy" data-text="${esc(flights.ref)}">${iconHtml('copy')} ${esc(ui(lang, 'copy'))}</button>` +
      '</div>';
  }
  html += '</section>';

  // Hotel Base Card (NO Show to Driver — clean Copy + Map Links)
  html +=
    '<section class="card">' +
      '<div class="card-header-wrap">' +
        '<div class="card-title-group">' +
          `<span class="dir-cat-tile hotel">${iconHtml('hotel')}</span>` +
          '<div>' +
            `<h2 class="card-heading">${esc(bi(hotel.name, lang))}</h2>` +
            (biSecondary(hotel.name, lang) ? `<p class="card-sub">${esc(biSecondary(hotel.name, lang))}</p>` : '') +
            (hotel.roomType ? `<p class="card-sub">${esc(bi(hotel.roomType, lang))}${hotel.paidHome ? ` · ${esc(formatMoneyFromHome(trip, hotel.paidHome))}` : ''}</p>` : '') +
          '</div>' +
        '</div>' +
        `<span class="pill pill-success">${iconHtml('checkCircle')} ${esc(bi(hotel.status, lang))}</span>` +
      '</div>';

  if (hotel.nativeAddress || hotel.nativeName) {
    html +=
      '<div class="native-box">' +
        '<div style="min-width:0">' +
          `<div class="native-box-label">${esc(ui(lang, 'nativeAddressLabel'))} (${esc(bi(trip.destination && trip.destination.nativeLangLabel, lang))})</div>` +
          `<div class="native-box-text">${esc(hotel.nativeAddress || hotel.nativeName)}</div>` +
          (hotel.nativeName && hotel.nativeAddress ? `<div class="card-sub">${esc(hotel.nativeName)}</div>` : '') +
        '</div>' +
        `<button type="button" class="btn btn-sm" data-action="copy" data-text="${esc(hotel.nativeAddress || hotel.nativeName)}">${iconHtml('copy')} ${esc(ui(lang, 'copy'))}</button>` +
      '</div>';
  }

  if (hotel.mapQuery || hotel.nativeAddress || hotel.nativeName || (typeof hotel.lat === 'number' && typeof hotel.lng === 'number')) {
    html +=
      '<div class="map-cta-row">' +
        renderSplitMapButton({ trip, lang, stop: hotel, primaryTone: true, align: 'left' }) +
      '</div>';
  }
  html += '</section>';

  // Sightseeing Passes & Confirmed Tickets Card
  if (passes.length) {
    const mainPass = passes[0];
    const extraTickets = passes.slice(1);
    const passCostHome = mainPass.costLocal ? localToHome(trip, mainPass.costLocal) : Number(mainPass.costHome || 0);
    const passBadgeClass = mainPass.statusType === 'paid' ? 'pill-success' : 'pill-warning';

    html +=
      '<section class="card">' +
        '<div class="card-header-wrap">' +
          '<div class="card-title-group">' +
            `<span class="card-icon-badge warn">${iconHtml('ticket')}</span>` +
            `<div><h2 class="card-heading">${esc(bi(mainPass.name, lang))}</h2></div>` +
          '</div>' +
          `<span class="pill ${passBadgeClass} tabular">${esc(bi(mainPass.status, lang))}${passCostHome > 0 ? ` · ${esc(formatMoneyFromHome(trip, passCostHome))}` : ''}</span>` +
        '</div>' +
        '<div class="pass-window-box">' +
          '<div class="pass-window-grid">' +
            `<div><span style="color:var(--text-muted)">${esc(ui(lang, 'activateLabel'))}</span><strong>${esc(bi(mainPass.activationWindow, lang))}</strong></div>` +
            `<div style="text-align:right"><span style="color:var(--text-muted)">${esc(ui(lang, 'validUntilLabel'))}</span><strong>${esc(bi(mainPass.expiryWindow, lang))}</strong></div>` +
          '</div>' +
          (mainPass.valueSummary ? `<span class="pill pill-success" style="margin-top:2px">${esc(bi(mainPass.valueSummary, lang))}</span>` : '') +
          (mainPass.notes ? `<p class="card-sub" style="margin-top:6px">${esc(bi(mainPass.notes, lang))}</p>` : '') +
        '</div>';

    extraTickets.forEach((tk) => {
      html +=
        '<div class="ref-box">' +
          '<div style="flex:1;min-width:160px;font-size:13px">' +
            `<strong>${esc(bi(tk.name, lang))}</strong>` +
            `<div class="card-sub">${esc(bi(tk.activationWindow, lang))}${tk.ref ? ` · Ref ${esc(tk.ref)}` : ''}</div>` +
          '</div>' +
          (tk.ref ? `<button type="button" class="btn-icon-sq" data-action="copy" data-text="${esc(tk.ref)}" aria-label="Copy Ref">${iconHtml('copy')}</button>` : '') +
        '</div>';
    });
    html += '</section>';
  }

  // Pre-Trip To-Do Preview Card
  const previewItems = [...checklist]
    .sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const order = { urgent: 0, soon: 1, essential: 2 };
      return (order[a.priority] ?? 9) - (order[b.priority] ?? 9);
    })
    .slice(0, 3);

  html +=
    '<section class="card">' +
      '<div class="card-header-wrap">' +
        `<h2 class="card-heading" style="flex:1 1 150px">${esc(ui(lang, 'preTripTodo'))}</h2>` +
        '<div class="pill-row">' +
          `<span class="pill pill-tint tabular">${doneTodo} / ${checklist.length} ${esc(ui(lang, 'doneCount'))}</span>` +
          `<button type="button" style="font-size:13px;font-weight:700;color:var(--accent-primary)" data-action="open-sheet" data-sheet="todo">${esc(ui(lang, 'viewAll'))}</button>` +
        '</div>' +
      '</div>' +
      `<div class="progress-track" style="margin:9px 0 4px"><div class="progress-fill" style="width:${todoPct}%"></div></div>`;

  previewItems.forEach((item) => {
    const bCls = item.priority === 'urgent' ? 'pill-danger' : (item.priority === 'soon' ? 'pill-warning' : 'pill-outline');
    html +=
      '<div class="checklist-preview-item">' +
        `<button type="button" class="check-box-btn ${item.done ? 'checked' : ''}" data-action="toggle-todo" data-id="${esc(item.id)}" aria-label="Toggle item">${item.done ? iconHtml('check') : ''}</button>` +
        '<div class="checklist-item-body">' +
          `<div class="checklist-item-title ${item.done ? 'done' : ''}">${esc(bi(item.title, lang))}</div>` +
          `<div class="pill-row" style="margin-top:5px"><span class="pill ${bCls}">${esc(bi(item.badge, lang))}</span></div>` +
        '</div>' +
      '</div>';
  });
  html += '</section>';

  // Trip Budget Summary Card
  if (SHOW_BUDGET) html +=
    '<section class="card">' +
      '<div class="card-header-wrap">' +
        '<div>' +
          `<h2 class="card-heading">${esc(ui(lang, 'tripBudget'))}</h2>` +
          (trip.budget && trip.budget.note ? `<p class="card-sub">${esc(bi(trip.budget.note, lang))}</p>` : '') +
        '</div>' +
        `<span class="pill">${esc((trip.displayCurrency || 'home') === 'home' ? homeCur(trip) : localCur(trip))}</span>` +
      '</div>' +
      `<div class="progress-track" style="margin-top:10px"><div class="progress-fill" style="width:${budget.pct}%"></div></div>` +
      '<div class="budget-grid">' +
        `<div class="budget-stat"><div class="budget-stat-label">${esc(ui(lang, 'plannedCore'))}</div><div class="budget-stat-val tabular">${esc(formatMoneyFromHome(trip, budget.plannedHome))}</div></div>` +
        `<div class="budget-stat highlight"><div class="budget-stat-label">${esc(ui(lang, 'paidActual'))}</div><div class="budget-stat-val tabular">${esc(formatMoneyFromHome(trip, budget.paidHome))}</div></div>` +
        `<div class="budget-stat"><div class="budget-stat-label">${esc(ui(lang, 'remaining'))}</div><div class="budget-stat-val tabular">${esc(formatMoneyFromHome(trip, budget.remainingHome))}</div></div>` +
      '</div>' +
      (trip.budget && trip.budget.optionalAddOnNote
        ? `<div class="card-low" style="margin-top:10px;font-size:12.5px;color:var(--text-secondary)">${esc(bi(trip.budget.optionalAddOnNote, lang))}</div>`
        : '') +
    '</section>';

  return html;
}
